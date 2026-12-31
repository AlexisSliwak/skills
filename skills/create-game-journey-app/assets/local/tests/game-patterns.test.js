// Fictional adapters test how the contracts compose. Each edit goes through
// both the UI preview and the server transaction boundary, including reversal.
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { applyEdit } from '../server/backend.js'
import { allowedIds, profileOptions, validEdit } from '../server/store.js'
import { compensate, examine } from '../server/events.js'
import { versionsFor } from '../server/changes.js'
import { resolveProgress } from '../server/progress.js'

const reason = 'Fixture requirement'
const rule = (target, from, extra = {}) => ({ target, from: [from].flat(), reason, ...extra })
const fork = (when, members) => ({ when, members, min: 1, max: 1, reason })
function scenario(steps, awards, config) {
  const guide = {
    steps: steps.map((v) => (typeof v === 'string' ? { id: v } : v)),
    awards: awards.map((id) => ({ id })),
    platforms: [{ id: 'console' }, { id: 'pc' }],
    rulesVersion: 'fixture-rules-1',
    rules: [],
    ...config,
  }
  let current = { items: {}, versions: {}, revision: 0 }
  const requests = new Set()
  const history = new Map()
  const io = {
    readSave: async (request) => ({ ...current, received: requests.has(request) }),
    call: async (name, args, write) => {
      if (name === 'byChange') return history.get(args.request) ?? null
      assert.equal(name, 'commit')
      assert.equal(write, true)
      assert.equal(args.base, current.revision)
      if (requests.has(args.request)) return 'duplicate'
      requests.add(args.request)
      if (!JSON.parse(args.log).entries.length) return 'unchanged'
      history.set(args.request, { text: args.log })
      current = {
        items: JSON.parse(args.items),
        versions: JSON.parse(args.versions),
        revision: current.revision + 1,
      }
      return 'applied'
    },
  }
  const progress = () => resolveProgress(guide, current.items)
  const preview = (changes) => examine(guide, current.items, changes, 17)
  async function submit(changes, { kind = 'change', times, conflict = false } = {}) {
    const before = current
    const p = examine(guide, before.items, changes, 17, false, times)
    const edit = {
      kind,
      times,
      changes,
      rules: guide.rulesVersion,
      request: randomUUID(),
      at: 17,
      versions: versionsFor(p.expected, before.versions),
      expected: p.expected,
    }
    assert.ok(validEdit(edit, allowedIds(guide), profileOptions(guide)))
    if (p.needsReview) {
      assert.equal((await applyEdit(guide, edit, io)).conflict, true)
      assert.equal(current, before)
    }
    edit.confirmed = p.effects
    const reply = await applyEdit(guide, edit, io)
    assert.equal(!!reply.conflict, conflict)
    if (conflict) {
      assert.equal(current, before)
      return p
    }
    assert.deepEqual(current.items, p.next)
    const replay = await applyEdit(guide, edit, io)
    assert.equal(replay.revision, current.revision)
    return p
  }
  async function undo(p) {
    const inverse = compensate(p.entries, 17)
    return submit(inverse.changes, { kind: 'undo', times: inverse.times })
  }
  return { submit, undo, preview, progress }
}
test('a queued Undo cannot erase an intervening priority if the original edit needed review', async () => {
  const s = scenario(['door'], [], {})
  await s.submit({ door: 'pin' })
  const accepted = await s.submit({ door: 'done' })
  await s.submit({ door: 'todo' }, { kind: 'undo', conflict: true })
  assert.ok(s.progress().known.has('door'))
  await s.undo(accepted)
  assert.equal(s.progress().items.door.status, 'pin')
})
test('branching quest proves the common opening, locks an alternate ending and reopens it after undo', async () => {
  const s = scenario(['meet', 'trust', 'report'], ['award:end'], {
    rules: [
      rule('meet', 'trust'),
      rule('meet', 'report'),
      rule('award:end', ['trust', 'report'], { minimum: 1 }),
    ],
    constraints: [fork('award:end', ['trust', 'report'])],
  })
  const result = await s.submit({ 'award:end': 'done' })
  assert.deepEqual(result.effects.gained, ['meet'])
  assert.ok(!s.progress().known.has('trust'))
  const branch = await s.submit({ trust: 'done' })
  await s.submit({ report: 'done' }, { conflict: true })
  await s.undo(branch)
  assert.ok(!s.progress().known.has('report'))
  await s.submit({ report: 'done' })
  assert.equal(s.progress().proofs['award:end'].manual, true)
})
test('co-op reward leaves player roles unknown and a separate run cannot borrow the other player’s clear', async () => {
  const setup = () =>
    scenario(['lobby', 'host', 'guest'], ['award:clear'], {
      rules: [
        rule('lobby', 'host'),
        rule('lobby', 'guest'),
        rule('award:clear', ['guest', 'host'], { minimum: 1 }),
      ],
      constraints: [fork('award:clear', ['host', 'guest'])],
    })
  const a = setup(),
    b = setup()
  await a.submit({ 'award:clear': 'done' })
  await b.submit({ guest: 'done' })
  assert.deepEqual([...a.progress().known.keys()].sort(), ['award:clear', 'lobby'])
  assert.ok(b.progress().awards['award:clear'].earned)
  const first = await a.submit({ host: 'done' })
  await a.undo(first)
  assert.ok(a.progress().awards['award:clear'].earned)
  assert.ok(!a.progress().known.has('guest'))
})
test('sandbox count uses distinct objectives and an account award never guesses which worlds contributed', async () => {
  const s = scenario(['cave', 'desert', 'ocean'], ['award:explore'], {
    rules: [rule('award:explore', ['cave', 'desert', 'ocean'], { minimum: 2 })],
  })
  await s.submit({ cave: 'done' })
  await s.submit({ cave: 'done' })
  assert.equal(s.progress().awards['award:explore'].earned, false)
  const ocean = await s.submit({ ocean: 'done' })
  assert.deepEqual(ocean.effects.gained, ['award:explore'])
  await s.submit({ 'award:explore': 'done' })
  await s.undo(ocean)
  assert.equal(s.progress().awards['award:explore'].earned, true)
  assert.ok(!s.progress().known.has('ocean') && !s.progress().known.has('desert'))
})
test('a random reward proves only common history until the acquisition rules are observed', async () => {
  const s = scenario(['encounter', 'chest', 'vendor', 'drop'], [], {
    settings: [{ id: 'difficulty', label: 'Difficulty', values: { normal: 'Normal', expert: 'Expert' } }],
    context: { axes: { release: { values: ['early', 'late'], key: 'history:release' } } },
    rules: [
      rule('chest', 'drop', { context: { release: 'early' } }),
      rule('vendor', 'drop', { context: { release: 'late' } }),
      rule('encounter', 'chest'),
      rule('encounter', 'vendor'),
    ],
  })
  await s.submit({ drop: 'done' })
  await s.submit({ 'ctx-difficulty': 'expert' })
  assert.ok(s.progress().known.has('encounter'))
  assert.ok(!s.progress().known.has('chest') && !s.progress().known.has('vendor'))
  const observation = await s.submit({ 'history:release': 'early' })
  assert.deepEqual(observation.effects.gained, ['chest'])
  await s.undo(observation)
  assert.ok(!s.progress().known.has('chest'))
  assert.ok(s.progress().known.has('encounter'))
})
test('an irreversible exit issues the same preview and server warning, and rollback restores availability', async () => {
  const s = scenario(
    [
      {
        id: 'scene',
        window: { until: 'exit', landmark: 'Leave the room', recovery: 'Verify an earlier save.' },
      },
      'exit',
    ],
    ['award:final'],
    {
      rules: [rule('exit', 'award:final')],
    },
  )
  const change = { 'award:final': 'done' }
  assert.deepEqual(s.preview(change).effects.closing, ['scene'])
  const p = await s.submit(change)
  assert.ok(!s.progress().known.has('scene'))
  assert.deepEqual((await s.undo(p)).effects.reopening, ['scene'])
  assert.ok(!s.progress().known.has('exit'))
})

test('a real quest order can be verified out of entry order, changed and corrected without using the clock', async () => {
  const s = scenario(['speak', 'bell', 'toll', 'receipt', 'ledger', 'ring', 'farewell', 'any'], [], {
    rules: [rule('any', 'ring'), rule('any', 'farewell')],
    sequences: [
      { events: ['speak', 'bell'], grants: ['ring'], provenBy: ['receipt'], reason },
      { events: ['bell', 'speak'], grants: ['farewell'], reason },
      { events: ['bell', 'toll'], provenBy: ['ledger'], reason },
      { events: ['toll', 'speak'], provenBy: ['farewell'], reason },
    ],
  })
  await s.submit({ bell: 'done' })
  await s.submit({ speak: 'done' })
  assert.ok(!s.progress().known.has('ring') && !s.progress().known.has('farewell'))
  assert.ok(s.progress().known.has('any'))
  const first = await s.submit({ receipt: 'done' })
  assert.ok(first.effects.gained.includes('ring'))
  assert.equal(s.progress().proofs.ring.sources.includes('receipt'), true)
  await s.submit({ ledger: 'done' })
  await s.submit({ farewell: 'done' }, { conflict: true })
  await s.undo(first)
  assert.ok(!s.progress().known.has('ring'))
  await s.submit({ farewell: 'done' })
  assert.ok(s.progress().known.has('toll'))
})

test('transitivity proves outcomes while impossible cycles are refused, even across three distinct records', async () => {
  const s = scenario(['a', 'b', 'c', 'ab', 'bc', 'ca', 'outcome'], [], {
    sequences: [
      { events: ['a', 'b'], provenBy: ['ab'], reason },
      { events: ['b', 'c'], provenBy: ['bc'], reason },
      { events: ['c', 'a'], provenBy: ['ca'], reason },
      { events: ['a', 'c'], grants: ['outcome'], reason },
    ],
  })
  const start = await s.submit({ bc: 'done' })
  const finish = await s.submit({ ab: 'done' })
  assert.ok(finish.effects.gained.includes('outcome'))
  assert.deepEqual(new Set(s.progress().proofs.outcome.sources), new Set(['ab', 'bc']))
  await s.submit({ ca: 'done' }, { conflict: true })
  await s.undo(start)
  assert.ok(!s.progress().known.has('outcome'))
  await s.submit({ ca: 'done' })
})

test('an ordered chain needs every event and the correct historical context', async () => {
  const s = scenario(['a', 'b', 'c', 'letter', 'reward'], [], {
    context: { axes: { patch: { values: ['one', 'two'], key: 'history:patch' } } },
    sequences: [
      {
        events: ['a', 'b', 'c'],
        provenBy: ['letter'],
        grants: ['reward'],
        context: { patch: 'one' },
        reason,
      },
    ],
  })
  await s.submit({ letter: 'done' })
  assert.equal(s.progress().known.size, 1)
  const learned = await s.submit({ 'history:patch': 'one' })
  assert.deepEqual(new Set(learned.effects.gained), new Set(['a', 'b', 'c', 'reward']))
  await s.undo(learned)
  assert.equal(s.progress().known.size, 1)
})

test('invalid, repeated or ambiguous event slots fail authoring validation', () => {
  for (const row of [
    { events: ['a', 'a'], grants: ['c'] },
    { events: ['a', 'b'], provenBy: ['missing'] },
    { events: ['a', 'c'] },
    { events: ['a'], grants: ['c'] },
  ]) {
    const s = scenario(['a', 'b', 'c'], [], { sequences: [{ ...row, reason }] })
    assert.throws(s.progress, /sequence/i)
  }
})
