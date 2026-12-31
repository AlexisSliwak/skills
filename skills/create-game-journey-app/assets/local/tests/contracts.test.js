import { example } from './example.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { merge, validChangeSet, profileOptions, allowedIds } from '../server/store.js'
import { resolveProgress } from '../server/progress.js'
import { examine, matches, compensate } from '../server/events.js'
import { checklist, recommend } from '../src/planner.js'
const guide = JSON.parse(readFileSync(example('guide')))
test('each ID has one meaning and every access reference exists', () => {
  const ids = allowedIds(guide)
  assert.equal(ids.size, guide.steps.length + guide.awards.length)
  for (const row of guide.steps) {
    assert.ok(row.title && row.description && row.minutes > 0)
    for (const k of row.access || []) assert.ok(ids.has(k), k)
  }
  for (const a of guide.awards) assert.ok(a.id.startsWith('award:'))
  assert.ok(
    !validChangeSet(
      { request: 'test_fixture_123', changes: { unknown: 'done' } },
      ids,
      profileOptions(guide),
    ),
  )
})
test('unsupported cycles stay open and a route has an eligible first step', () => {
  const p = resolveProgress(guide, {})
  assert.equal(p.known.size, 0)
  assert.ok(recommend(guide, p, {}).length)
})
test('manual and implied assertions survive independent correction', () => {
  const first = examine(guide, {}, { summit: 'done' }, 1)
  assert.ok(first.needsReview)
  assert.ok(first.effects.gained.includes('award:pair'))
  for (const id of ['east', 'north', 'west']) assert.ok(!first.effects.gained.includes(id))
  const other = examine(guide, first.next, { 'award:all': 'done' }, 2)
  assert.ok(other.effects.gained.includes('east'))
  const undo = compensate(other.entries, 3)
  const back = merge(other.next, undo.changes, 4, undo.times)
  assert.deepEqual(back, first.next)
  assert.equal(resolveProgress(guide, back).proofs.summit, undefined)
})
test('a pin cannot override a requirement', () => {
  const items = merge({}, { summit: 'pin' }, 1)
  assert.ok(!recommend(guide, resolveProgress(guide, items), items).find((s) => s.id === 'summit'))
})

test('a visit grants an item and its upgrade never chooses a source', () => {
  const visit = examine(guide, {}, { case: 'done' }, 1)
  assert.ok(visit.effects.gained.includes('compass'))
  assert.ok(!visit.effects.gained.includes('calibrate'))
  const receipt = examine(guide, {}, { calibrate: 'done' }, 1)
  const p = resolveProgress(guide, receipt.next)
  assert.ok(p.known.has('compass') && p.known.has('start'))
  assert.ok(!p.known.has('case') && !p.known.has('pass'))
  const two = examine(guide, visit.next, { compass: 'done' }, 2)
  const corrected = examine(guide, two.next, { case: 'todo' }, 3)
  assert.ok(corrected.effects.unlocked.includes('compass'))
  assert.ok(resolveProgress(guide, corrected.next).known.has('compass'))
})
test('every path over a cutoff previews unconfirmed visits and excludes expired pins', () => {
  const before = merge({}, { start: 'done', case: 'pin' }, 1)
  const p = resolveProgress(guide, before)
  assert.equal(recommend(guide, p, before, 'everything')[0].id, 'case')
  const change = examine(guide, before, { pass: 'done' }, 2)
  assert.ok(change.needsReview)
  assert.deepEqual(change.effects.closing, ['case', 'courier'])
  const catchup = examine(guide, {}, { 'award:peak': 'done' }, 2)
  assert.deepEqual(catchup.effects.closing, ['case', 'courier', 'lookout', 'delivery', 'signal'])
  assert.deepEqual(examine(guide, before, { case: 'done', pass: 'done' }, 2).effects.closing, ['courier'])
  assert.ok(
    !Object.hasOwn(
      examine(guide, before, { case: 'done', courier: 'done', pass: 'done' }, 2).effects,
      'closing',
    ),
  )
  const after = resolveProgress(guide, change.next)
  assert.ok(!after.known.has('case') && !after.known.has('compass'))
  const picks = recommend(guide, after, change.next, 'everything')
  assert.ok(!picks.some((s) => s.id === 'case'))
  assert.equal(picks.find((s) => s.id === 'compass')?.area, 'Ridge shop')
  assert.ok(!recommend(guide, after, change.next, 'world').some((s) => s.id === 'compass'))
  const undo = compensate(change.entries, 3)
  const restored = merge(change.next, undo.changes, 4, undo.times)
  assert.deepEqual(restored, before)
})
test('the three totals remain independent and a recorded shop reward leaves the visit open', () => {
  const s = merge({}, { pass: 'done', compass: 'done' }, 1)
  const p = resolveProgress(guide, s)
  assert.equal(guide.steps.filter((s) => s.world).length, 3)
  assert.equal(Object.values(p.awards).filter((a) => a.earned).length, 0)
  assert.ok(!p.known.has('case'))
  assert.ok(recommend(guide, p, s, 'everything').some((r) => r.id === 'calibrate'))
})

test('the second source changes evidence only, including through a chain, undo and correction', () => {
  const original = merge({}, { start: 'done', compass: 'done' }, 1)
  const opened = examine(guide, original, { case: 'done' }, 2)
  assert.deepEqual(opened.effects.locked, ['compass'])
  assert.equal(opened.needsReview, false)
  const undo = examine(guide, opened.next, { case: 'todo' }, 3)
  assert.deepEqual(undo.next, original)
  assert.deepEqual(undo.effects.unlocked, ['compass'])
  assert.equal(undo.needsReview, false)
  const first = examine(guide, {}, { case: 'done' }, 1)
  assert.ok(first.needsReview)
  assert.ok(first.effects.gained.includes('compass'))
  assert.equal(examine(guide, first.next, { case: 'todo' }, 2).needsReview, false)
  const gate = merge({}, { 'award:pair': 'done', east: 'done' }, 2)
  const second = examine(guide, gate, { west: 'done' }, 3)
  assert.ok(second.effects.locked.includes('award:pair'))
  assert.equal(second.needsReview, false)
})

test('withdrawing an old pickup keeps the past window closed without a second warning', () => {
  const owned = merge({}, { start: 'done', pass: 'done', compass: 'done', case: 'done' }, 1)
  const revised = examine(guide, owned, { case: 'todo' }, 2)
  assert.ok(revised.effects.unlocked.includes('compass'))
  assert.equal(revised.effects.closing, undefined)
  assert.equal(revised.needsReview, false)
  const after = resolveProgress(guide, revised.next)
  assert.ok(after.known.has('compass'))
  assert.ok(!recommend(guide, after, revised.next, 'everything').some((s) => s.id === 'case'))
})

test('sync ignores witness metadata only and still requires approval when the facts change', () => {
  const owned = merge({}, { start: 'done', compass: 'done' }, 1)
  const open = { case: 'done' }
  const proposal = examine(guide, owned, open)
  const earlier = { expected: proposal.expected, confirmed: { ...proposal.effects, locked: [] } }
  assert.ok(matches(earlier, proposal))
  assert.ok(!matches(earlier, examine(guide, {}, open)))
  assert.ok(!matches(earlier, examine(guide, proposal.next, open)))
})

test('focus scopes show all awards, world counters or every compatible action including manual choices', () => {
  const all = (ids, goal) => checklist(guide, new Set(ids), goal)
  const full = all([], 'everything')
  assert.equal(full.total, 17)
  assert.deepEqual(
    full.otherPath.map((s) => s.id),
    ['trade'],
  )
  assert.equal(full.count, 0)
  assert.equal(all([], 'world').total, 3)
  assert.equal(all([], 'awards').total, 4)
  const direct = merge({}, { trade: 'done' }, 10)
  const { known } = resolveProgress(guide, direct)
  const copy = structuredClone(direct)
  const switched = checklist(guide, known, 'everything')
  assert.equal(switched.count, 4)
  assert.equal(switched.total, 15)
  assert.deepEqual(
    switched.otherPath.map((s) => s.id),
    ['delivery', 'signal', 'award:rescue'],
  )
  const awards = checklist(guide, known, 'awards')
  assert.equal(awards.total, 4)
  assert.deepEqual(
    awards.otherPath.map((s) => s.id),
    ['award:rescue'],
  )
  assert.equal(checklist(guide, known, 'world').otherPath.length, 0)
  assert.deepEqual(direct, copy)
  const noSplit = { ...guide, exclusive: [] }
  assert.equal(checklist(noSplit, new Set(), 'everything').total, 18)
})
test('a finished goal stops suggestions for that goal only', () => {
  const state = merge({}, { 'award:all': 'done' }, 10)
  const resolved = resolveProgress(guide, state)
  assert.equal(checklist(guide, resolved.known, 'world').finished, true)
  assert.equal(checklist(guide, resolved.known, 'awards').count, 2)
  assert.deepEqual(recommend(guide, resolved, state, 'world'), [])
  assert.ok(recommend(guide, resolved, state, 'awards').some((s) => s.id === 'summit'))
  assert.ok(recommend(guide, resolved, state, 'everything').some((s) => s.id === 'compass'))
  assert.equal(checklist({ ...guide, awards: [] }, resolved.known, 'awards').finished, false)
})
