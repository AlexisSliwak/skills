import { example } from './example.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { baseline, conditions, historyFields, projectGuide } from '../server/contexts.js'
import { compileRules } from '../server/logic.js'
import { changesInKnowledge, creditMinimum, deadlineEffects, resolveProgress } from '../server/progress.js'
import { merge } from '../server/store.js'

const starter = JSON.parse(readFileSync(example('guide')))
const reason = 'Fixture rule'
const rule = (target, from, more) => ({ target, from: [from].flat(), reason, ...more })
const book = (ids, more = {}) => ({ steps: ids.map((id) => ({ id })), awards: [], rules: [], ...more })
const mark = (...ids) => merge({}, Object.fromEntries(ids.map((id) => [id, 'done'])), 1)
const known = (guide, items) => [...resolveProgress(guide, items).known.keys()].sort()
const forks = book(['branch-A', 'branch-B', 'key', 'reward', 'zone'], {
  rules: [
    rule('key', 'branch-A'),
    rule('key', 'branch-B'),
    rule('zone', 'key'),
    rule('reward', ['branch-A', 'branch-B'], { minimum: 1 }),
  ],
  constraints: [
    { when: 'reward', members: ['branch-A', 'branch-B'], min: 1, max: 1, reason: 'One branch gives it.' },
  ],
})

test('a reward proves the common key of both branches and names neither branch', () => {
  assert.deepEqual(known(forks, {}), [])
  const { proofs } = resolveProgress(forks, mark('reward'))
  assert.deepEqual(known(forks, mark('reward')), ['key', 'reward', 'zone'])
  assert.deepEqual(proofs.key, {
    sources: ['reward'],
    reason: 'One branch gives it.',
    cases: true,
    manual: false,
  })
  assert.deepEqual(proofs.zone.sources, ['key'])
  assert.equal(proofs.reward, undefined)
  const change = changesInKnowledge(forks, {}, mark('reward'))
  assert.deepEqual(change.gained, ['key', 'zone'])
  const both = changesInKnowledge(forks, mark('key', 'zone'), mark('key', 'zone', 'reward'))
  assert.deepEqual([both.gained, both.locked], [[], ['key']])
  assert.deepEqual(changesInKnowledge(forks, mark('key', 'reward'), mark('key')).unlocked, ['key'])
  assert.deepEqual(changesInKnowledge(forks, mark('reward'), {}).lost, ['key', 'zone'])
})

test('a contradiction names the mistake and never proves unrelated facts', () => {
  const guide = { ...forks, steps: [...forks.steps, { id: 'elsewhere' }] }
  const p = resolveProgress(guide, mark('branch-A', 'branch-B', 'elsewhere'))
  assert.deepEqual(p.conflicts, [['branch-A', 'branch-B']])
  assert.deepEqual(p.conflictDetails[0].assertions, ['branch-A', 'branch-B'])
  assert.deepEqual([...p.known.keys()].sort(), ['branch-A', 'branch-B', 'elsewhere', 'key', 'reward', 'zone'])
  const sale = resolveProgress(starter, mark('trade', 'award:rescue', 'east'))
  assert.deepEqual(sale.conflicts, [['delivery', 'trade']])
  assert.deepEqual(sale.conflictDetails[0].assertions, ['award:rescue', 'trade'])
  // No single limit is broken here. Only the case analysis finds the conflict.
  const closed = {
    ...forks,
    steps: [...forks.steps, { id: 'no-A' }, { id: 'no-B' }],
    constraints: [
      ...forks.constraints,
      { members: ['branch-A', 'no-A'], max: 1, reason },
      { members: ['branch-B', 'no-B'], max: 1, reason },
    ],
  }
  assert.ok(known(closed, mark('reward', 'no-A')).includes('branch-B'))
  const none = resolveProgress(closed, mark('reward', 'no-A', 'no-B', 'zone'))
  assert.deepEqual(none.conflicts, [['no-A', 'no-B', 'reward']])
  assert.ok(!none.known.has('key'))
})

const history = book(['receipt', 'shop', 'chest', 'visit', 'badge'], {
  rules: [
    rule('shop', 'receipt', { context: { period: 'before' } }),
    rule('chest', 'receipt', { context: { period: 'after' } }),
    rule('visit', 'shop'),
    rule('visit', 'chest'),
  ],
  context: {
    axes: { period: { values: ['before', 'after'], key: 'history:period' } },
    evidence: [{ from: ['badge'], proves: { period: 'before' }, reason }],
  },
})
test('the period of an old event scopes its rules, while current settings and dates prove nothing', () => {
  const receipt = mark('receipt')
  assert.deepEqual(known(history, receipt), ['receipt', 'visit'])
  for (const at of [0, 1, 8e15])
    assert.deepEqual(known(history, merge({}, { receipt: 'done' }, at)), ['receipt', 'visit'])
  const settings = merge(receipt, { 'ctx-difficulty': 'expert', 'ctx-water': 'flooded' }, 2)
  assert.deepEqual(resolveProgress(history, settings).known, resolveProgress(history, receipt).known)
  const observed = merge(receipt, { 'history:period': 'after' }, 2)
  const change = changesInKnowledge(history, receipt, observed)
  assert.deepEqual(change.gained, ['chest'])
  const { proofs, context } = resolveProgress(history, observed)
  assert.deepEqual(proofs.chest.sources, ['receipt'])
  assert.deepEqual(proofs.chest.context, { period: 'after' })
  assert.deepEqual(context, { period: 'after' })
  // Undo and a restored snapshot carry the same observation with the save.
  assert.deepEqual(changesInKnowledge(history, observed, receipt).lost, ['chest'])
  assert.deepEqual(known(history, structuredClone(observed)), ['chest', 'receipt', 'visit'])
  const badge = resolveProgress(history, mark('receipt', 'badge'))
  assert.deepEqual(badge.proofs.shop.sources, ['receipt', 'badge'])
  const wrong = resolveProgress(history, merge(mark('badge'), { 'history:period': 'after' }, 2))
  assert.deepEqual(wrong.conflicts, [['badge']])
  assert.deepEqual(wrong.conflictDetails[0].context, { period: 'after' })
  assert.deepEqual(known(history, merge(receipt, { 'history:period': 'retired' }, 2)), ['receipt', 'visit'])
  assert.deepEqual(historyFields(history), [['history:period', new Set(['before', 'after'])]])
  assert.deepEqual(historyFields(starter), [])
})

test('private steps and the run platform scope a proof without becoming checks', () => {
  const guide = book(['gem', 'bridge', 'cave', 'map'], {
    facts: ['tunnel'],
    rules: [
      rule('tunnel', 'cave'),
      rule('map', 'tunnel'),
      rule('map', 'bridge'),
      rule('cave', 'gem', { context: { platform: 'pc' } }),
    ],
    constraints: [{ when: 'gem', members: ['bridge', 'cave'], min: 1, reason }],
    context: { axes: { platform: { values: ['console', 'pc'], key: 'ctx-platform' } } },
  })
  const pc = resolveProgress(guide, merge(mark('gem'), { 'ctx-platform': 'pc' }, 2))
  assert.deepEqual([...pc.known.keys()].sort(), ['cave', 'gem', 'map'])
  assert.deepEqual(pc.proofs.map.sources, ['cave'])
  assert.ok(!pc.items.tunnel && !pc.proofs.tunnel)
  assert.deepEqual(known(guide, merge(mark('gem'), { 'ctx-platform': 'console' }, 2)), ['gem', 'map'])
  assert.deepEqual(historyFields(guide), [])
})

test('one stable projection starts from the original guide for every caller', () => {
  const at = (difficulty, water) => ({
    'ctx-difficulty': { status: difficulty },
    'ctx-water': { status: water },
  })
  const dry = projectGuide(starter, {})
  assert.equal(projectGuide(starter, at('normal', 'dry')), dry)
  const flood = projectGuide(dry, at('expert', 'flooded'))
  assert.equal(flood, projectGuide(starter, at('expert', 'flooded')))
  assert.equal(projectGuide(flood, {}), dry)
  assert.equal(baseline(flood), starter)
  const trade = (guide) => guide.steps.find((s) => s.id === 'trade').description
  assert.equal(trade(flood).match(/The offer is/g).length, 1)
  const items = mark('delivery', 'award:pair')
  assert.deepEqual(resolveProgress(flood, items), resolveProgress(starter, items))
  assert.deepEqual(changesInKnowledge(flood, items, {}), changesInKnowledge(starter, items, {}))
  assert.deepEqual(conditions(starter, {}), { difficulty: 'normal', water: 'dry' })
  assert.throws(() => projectGuide(starter, at('unknown', 'dry')), /context/)
  const unsupported = resolveProgress(starter, { ...items, ...at('unknown', 'dry') })
  assert.equal(unsupported.conflicts.length, 1)
  assert.doesNotThrow(() => changesInKnowledge(starter, { ...items, ...at('unknown', 'dry') }, items))
})

test('a setting that moves a cutoff is judged by the guide on each side, including Undo', () => {
  const window = (until, more) => ({ window: { until, landmark: 'Before it', recovery: 'None', ...more } })
  const plan = (more) => ({ steps: [{ id: 'visit', ...more }, { id: 'gate' }, { id: 'tower' }], awards: [] })
  const early = plan(window('gate')),
    late = plan(window('tower')),
    open = plan({}),
    pause = plan(window('tower', { passes: { gate: 'Before the gate', tower: 'Before the tower' } }))
  const state = (...ids) => ({ known: new Set(ids), items: {} })
  const gate = state('gate')
  assert.deepEqual(deadlineEffects(late, early, gate, gate), { closing: ['visit'] })
  assert.deepEqual(deadlineEffects(early, late, gate, gate), { reopening: ['visit'] })
  assert.deepEqual(deadlineEffects(early, open, gate, gate), { reopening: ['visit'] })
  assert.deepEqual(deadlineEffects(open, pause, gate, gate), { pausing: ['visit'] })
  assert.deepEqual(deadlineEffects(pause, open, gate, gate), { reopening: ['visit'] })
  assert.deepEqual(deadlineEffects(late, early, state(), gate), { closing: ['visit'] })
  assert.deepEqual(deadlineEffects(late, early, gate, state('gate', 'visit')), {})
  assert.deepEqual(deadlineEffects(early, early, state(), gate), { closing: ['visit'] })
})

test('invalid rules fail before a save can use them', () => {
  const ids = ['a', 'b', 'c']
  const fails = (more, message) => assert.throws(() => resolveProgress(book(ids, more), {}), message)
  const choice = { members: ['a', 'b'], min: 1, reason }
  fails({ constraints: [choice] }, /needs “when”/)
  fails({ constraints: [{ ...choice, when: 'typo' }] }, /Unknown constraint ID/)
  fails({ constraints: [{ ...choice, when: 'c', max: 3 }] }, /Invalid constraint/)
  fails({ constraints: [{ ...choice, when: 'c', reason: '' }] }, /Invalid constraint/)
  fails({ facts: ['a'] }, /private facts/)
  fails({ rules: [rule('a', 'b', { context: { mode: 'x' } })] }, /Unknown history condition/)
  const axes = (key, values = ['x', 'y']) => ({ context: { axes: { mode: { key, values } } } })
  fails(axes('ctx-difficulty'), /current setting cannot prove history/)
  fails(axes('note'), /current setting cannot prove history/)
  fails(axes('history:mode', ['x', 'x']), /Invalid history axis/)
  fails({ context: { ...axes('history:mode').context, exclude: [{ mode: 'x' }] } }, /Unreachable history/)
})

test('independent branches under one completion award stay fast, and an oversized choice is explained', () => {
  const steps = [],
    awards = [],
    rules = [],
    constraints = []
  for (let i = 0; i < 60; i++) {
    const [a, b, key, reward] = ['a', 'b', 'key', 'award:'].map((name) => name + i)
    steps.push(a, b, key)
    awards.push({ id: reward })
    rules.push(rule(key, a), rule(key, b), rule('start', key), rule(reward, 'all'))
    constraints.push({ when: reward, members: [a, b], min: 1, max: 1, reason })
  }
  steps.push('start')
  awards.push({ id: 'all' })
  rules.push(
    rule(
      'all',
      awards.slice(0, 60).map((a) => a.id),
    ),
  )
  const guide = { ...book(steps), awards, rules, constraints }
  const p = resolveProgress(guide, mark('all'))
  assert.equal(p.known.size, 1 + 60 + 60 + 1)
  assert.ok(!p.known.has('a0') && p.known.has('key59'))
  const every = resolveProgress(guide, mark(...awards.slice(0, 60).map((a) => a.id)))
  assert.deepEqual(every.known.size, 122)
  const many = Array.from({ length: 30 }, (_, i) => 'find' + i)
  const large = book([...many, 'award'], {
    constraints: [{ when: 'award', members: many, min: 12, reason }],
  })
  assert.throws(() => resolveProgress(large, {}), /Choice component too large for find0.*sourced rules/s)
})

test('cached results cannot be changed by a caller', () => {
  const close = compileRules(forks.rules, { constraints: forks.constraints })
  close(['reward']).known.clear()
  close(['reward']).supports.clear()
  assert.deepEqual([...close(['reward']).known.keys()].sort(), ['key', 'reward', 'zone'])
  assert.deepEqual(close(['reward']), close(['reward', 'reward']))
})

// A second implementation. It lists whole worlds and shares no engine code.
test('random small components agree with every enumerated legal world', () => {
  let seed = 20240
  const next = (n) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
    return Math.floor((seed / 4294967296) * n)
  }
  const ids = ['a', 'b', 'c', 'd', 'e', 'f']
  const some = (n) => {
    const rest = [...ids]
    return Array.from({ length: n }, () => rest.splice(next(rest.length), 1)[0])
  }
  let widened = 0
  for (let round = 0; round < 150; round++) {
    const eras = ['x', 'y']
    const scope = () => (next(3) ? {} : { context: { era: eras[next(2)] } })
    const rules = Array.from({ length: 2 + next(6) }, () => {
      const from = some(1 + next(3))
      return rule(ids[next(6)], from, { minimum: 1 + next(from.length), ...scope() })
    })
    const constraints = Array.from({ length: 1 + next(3) }, () => {
      const members = some(2 + next(2))
      const min = 1 + next(members.length - 1)
      return {
        when: ids[next(6)],
        members,
        min,
        max: min + next(members.length - min + 1),
        reason,
        ...scope(),
      }
    })
    const size = (list, world) => list.filter((id) => world.has(id)).length
    const worlds = []
    for (const era of eras)
      for (let bits = 0; bits < 64; bits++) {
        const world = new Set(ids.filter((_, i) => bits & (1 << i)))
        const applies = (row) => !row.context || row.context.era === era
        if (rules.some((r) => applies(r) && size(r.from, world) >= r.minimum && !world.has(r.target)))
          continue
        const broken = (c) =>
          applies(c) &&
          world.has(c.when) &&
          (size(c.members, world) < c.min || size(c.members, world) > c.max)
        if (!constraints.some(broken)) worlds.push({ era, world })
      }
    const entailed = (facts, era) => {
      const possible = worlds.filter((w) => (!era || w.era === era) && facts.every((id) => w.world.has(id)))
      return possible.length ? ids.filter((id) => possible.every((w) => w.world.has(id))) : null
    }
    const close = compileRules(rules, { constraints, axes: { era: eras } })
    const positive = compileRules(rules.filter((r) => !r.context))
    for (let bits = 0; bits < 64; bits++) {
      const facts = ids.filter((_, i) => bits & (1 << i))
      const era = [undefined, 'x', 'y'][next(3)]
      const expected = entailed(facts, era)
      const actual = close(facts, era ? { era } : {})
      const label = JSON.stringify({ round, rules, constraints, facts, era })
      assert.equal(actual.conflicts.length > 0, expected === null, label)
      if (!expected) continue
      assert.deepEqual([...actual.known.keys()].sort(), expected, label)
      if (expected.length > positive(facts).known.size) widened++
      const locked = expected.filter((id) =>
        entailed(
          facts.filter((k) => k !== id),
          era,
        ).includes(id),
      )
      assert.deepEqual([...actual.supports.keys()].sort(), locked, label)
    }
  }
  assert.ok(widened > 100, 'The sample must exercise more than positive rules')
})

test('the exporter reports the real resolver for a fixture and for the shipped catalog', () => {
  const run = (input, ...args) =>
    spawnSync(
      process.execPath,
      [fileURLToPath(new URL('../ops/export-evidence.mjs', import.meta.url)), '-', ...args],
      { input: JSON.stringify(input), encoding: 'utf8' },
    )
  const { rules, constraints } = forks
  const facts = forks.steps.map((s) => s.id)
  const first = run({ facts, rules, constraints, cases: [{ checked: ['reward'] }] })
  assert.equal(first.status, 0, first.stderr)
  const [row] = JSON.parse(first.stdout).fixtures[0].cases
  assert.deepEqual(row.result.sort(), ['key', 'reward', 'zone'])
  assert.deepEqual(row.locked.sort(), ['key', 'zone'])
  const path = fileURLToPath(example('guide'))
  const component = { facts: ['courier', 'delivery', 'signal', 'trade', 'award:rescue'] }
  const app = run(
    { ...component, cases: [{ checked: ['award:rescue'] }, { checked: ['signal', 'trade'] }] },
    '--guide',
    path,
  )
  assert.equal(app.status, 0, app.stderr)
  const { cases } = JSON.parse(app.stdout).fixtures[0]
  assert.deepEqual(cases[0].result.sort(), ['award:rescue', 'courier', 'delivery', 'signal'])
  assert.ok(cases[1].conflict)
  // The full guide proves this through a real intermediary (the pass).
  // The small independent component only needs the end points.
  const compact = run({ facts: ['start', 'east'], cases: [{ checked: ['east'] }] }, '--guide', path)
  assert.equal(compact.status, 0, compact.stderr)
  const [slice] = JSON.parse(compact.stdout).fixtures[0].cases
  assert.deepEqual(slice.proofs.start, { sources: ['east'], context: {} })
  const bad = run({ facts: ['typo'], cases: [] }, '--guide', path)
  assert.equal(bad.status, 1)
  assert.match(bad.stderr, /missing from the app catalog: typo/)
})

test('older contradictions can be fixed one by one without permitting a replacement conflict', async () => {
  const { examine, matches } = await import('../server/events.js')
  const guide = book(['a', 'b', 'c', 'd', 'e', 'f', 'g'], {
    constraints: [
      { members: ['a', 'b'], max: 1, reason },
      { members: ['c', 'd'], max: 1, reason },
      { members: ['e', 'f'], max: 1, reason },
    ],
  })
  const current = mark('a', 'b', 'c', 'd', 'e')
  function possible(items, changes) {
    const proposal = examine(guide, items, changes)
    const allowed = matches({ expected: proposal.expected, confirmed: proposal.effects }, proposal)
    return { allowed, ...proposal }
  }
  assert.equal(resolveProgress(guide, current).conflicts.length, 2)
  const corrected = possible(current, { a: 'todo' })
  assert.equal(corrected.allowed, true)
  assert.deepEqual(resolveProgress(guide, corrected.next).conflicts, [['c', 'd']])
  assert.equal(possible(corrected.next, { d: 'todo' }).allowed, true)
  assert.equal(possible(current, { 'ctx-platform': 'ps5' }).allowed, true)
  assert.equal(possible(current, { g: 'done' }).allowed, true)
  assert.equal(possible(current, { a: 'todo', f: 'done' }).allowed, false)
  assert.equal(possible(current, { f: 'done' }).allowed, false)
  assert.equal(possible(current, { b: 'todo', c: 'todo', f: 'done' }).allowed, false)
})

test('retired checks stay in the direct save but cannot impersonate internal facts or historical conditions', () => {
  const guide = book(['prize', 'return'], { facts: ['old-token'], rules: [rule('prize', 'old-token')] })
  const direct = mark('old-token', 'retired', 'return')
  const result = resolveProgress(guide, direct)
  assert.deepEqual([...result.known.keys()], ['return'])
  assert.deepEqual([...result.seeds], ['return'])
  assert.equal(result.items['old-token'].status, 'done')
  assert.equal(result.items.retired.status, 'done')
})

test('mutating a review’s proof, condition or conflict cannot poison the next review', () => {
  const solve = compileRules([rule('key', 'reward', { context: { era: 'past' } })], {
    axes: { era: ['past', 'future'] },
    constraints: [{ members: ['key', 'locked'], max: 1, reason }],
  })
  const read = () => solve(['reward', 'locked'], { era: 'past' })
  const original = read()
  const expected = structuredClone(original)
  original.supports.get('key').sources.push('extra')
  original.supports.get('key').context.era = 'future'
  original.known.get('key').sources.push('other')
  original.conflicts[0].assertions.pop()
  original.conflicts[0].context.era = 'future'
  assert.deepEqual(read(), expected)
})

test('one receipt can force two independent checks without borrowing the other explanation', () => {
  const constraints = [
    { when: 'invoice', members: ['ink', 'chalk'], min: 1, reason: 'The board needs a mark.' },
    { when: 'invoice', members: ['boat', 'cart'], min: 1, reason: 'A carrier delivered the parcel.' },
  ]
  const rules = [
    rule('board', 'ink'),
    rule('board', 'chalk'),
    rule('delivered', 'boat'),
    rule('delivered', 'cart'),
  ]
  const ids = ['invoice', 'ink', 'chalk', 'board', 'boat', 'cart', 'delivered']
  const limit = { members: ['ink', 'boat'], max: 1, reason: 'No ink on the river.' }
  for (const order of [
    constraints,
    [...constraints].reverse(),
    [...constraints, limit],
    [limit, ...constraints].reverse(),
  ]) {
    const guide = book(ids, { constraints: order, rules })
    for (const direct of [mark('invoice'), mark('invoice', 'board', 'delivered')]) {
      const { proofs } = resolveProgress(guide, direct)
      assert.equal(proofs.board.reason, constraints[0].reason)
      assert.equal(proofs.delivered.reason, constraints[1].reason)
      for (const id of ['board', 'delivered']) assert.deepEqual(proofs[id].sources, ['invoice'])
    }
  }
})

test('a shared ordered receipt earns only the grants available on the run platform', () => {
  const guide = book(['serve', 'return', 'log'], {
    platforms: [{ id: 'arcade' }, { id: 'home' }],
    awards: [{ id: 'medal', platforms: ['home'] }, { id: 'score' }],
    sequences: [{ events: ['serve', 'return'], provenBy: ['log'], grants: ['medal', 'score'], reason }],
  })
  const log = mark('log')
  const home = merge(log, { 'ctx-platform': 'home' }, 2)
  const arcade = merge(home, { 'ctx-platform': 'arcade' }, 3)
  assert.deepEqual(resolveProgress(guide, log).context, {})
  assert.deepEqual(known(guide, log), ['log', 'return', 'score', 'serve'])
  assert.deepEqual(changesInKnowledge(guide, log, home).gained, ['medal'])
  assert.deepEqual(resolveProgress(guide, home).proofs.medal.context, { platform: 'home' })
  assert.deepEqual(changesInKnowledge(guide, home, arcade).lost, ['medal'])
  assert.deepEqual(resolveProgress(guide, arcade).conflicts, [])
  assert.deepEqual(known(guide, arcade), known(guide, log))
  assert.deepEqual(changesInKnowledge(guide, arcade, home).gained, ['medal'])
  const disputed = merge(arcade, { medal: 'done' }, 4)
  assert.deepEqual(resolveProgress(guide, disputed).conflictDetails[0].assertions, ['medal'])
  const restricted = (platform) => ({
    ...guide,
    sequences: [{ ...guide.sequences[0], context: { platform } }],
  })
  assert.throws(() => resolveProgress(restricted('arcade'), {}), /cannot exist on this platform/)
  assert.throws(() => resolveProgress(restricted(''), {}), /platform/)
})

// Describe a two-switch cabinet by its five possible plays, independently
// of how the catalog translates order, exclusive receipts and scoped grants.
test('every partial cabinet record matches legal plays, including corrections and renamed IDs', () => {
  const ports = ['wire', 'pad', 'desk']
  const releases = ['old', 'new']
  for (const ids of [
    ['left', 'right', 'forward', 'back', 'both', 'star', 'stripe', 'seal'],
    ['12', '7', '0', 'award:tap', '19', 'phase-2', '04', 'z'],
  ]) {
    const [left, right, forward, back, both, star, stripe, seal] = ids
    const guide = book([left, right, forward, back, both], {
      platforms: ports.map((id) => ({ id })),
      awards: [
        { id: star, platforms: ['wire', 'desk'] },
        { id: stripe, platforms: ['pad'] },
        { id: seal, platforms: ['pad'] },
      ],
      context: {
        axes: {
          system: { values: ports, key: 'ctx-platform' },
          release: { values: releases, key: 'history:release' },
        },
        exclude: [{ system: 'desk', release: 'old' }],
        evidence: [{ from: [seal], proves: { release: 'old' }, reason }],
      },
      sequences: [
        { events: [left, right], grants: [forward, star, stripe], provenBy: [forward, star, stripe], reason },
        { events: [right, left], grants: [back], provenBy: [back], reason },
        { events: [left, right], grants: [seal], provenBy: [seal], context: { release: 'old' }, reason },
      ],
      rules: [rule(both, [forward, back], { minimum: 1 })],
      constraints: [{ when: both, members: [forward, back], min: 1, max: 1, reason }],
    })
    const histories = []
    for (const system of ports) {
      for (const release of releases) {
        if (system === 'desk' && release === 'old') continue
        for (const play of [[], [left], [right], [left, right], [right, left]]) {
          const earned = new Set(play)
          if (play.length === 2) {
            earned.add(both)
            if (play[0] === right) earned.add(back)
            else {
              earned.add(forward)
              earned.add(system === 'pad' ? stripe : star)
              if (system === 'pad' && release === 'old') earned.add(seal)
            }
          }
          histories.push({ system, release, earned })
        }
      }
    }
    for (const system of [undefined, ...ports]) {
      for (const release of [undefined, ...releases]) {
        const compatible = histories.filter(
          (h) => (!system || h.system === system) && (!release || h.release === release),
        )
        const matching = (records) => compatible.filter((h) => records.every((id) => h.earned.has(id)))
        for (let mask = 0; mask < 2 ** ids.length; mask++) {
          const records = ids.filter((_, i) => mask & (1 << i))
          const direct = mark(...records.reverse())
          if (system) direct['ctx-platform'] = { status: system }
          if (release) direct['history:release'] = { status: release }
          const progress = resolveProgress(guide, direct)
          const plays = matching(records)
          const label = JSON.stringify({ system, release, records })
          assert.equal(!!progress.conflicts.length, !plays.length, label)
          if (!plays.length) continue
          const expected = ids.filter((id) => plays.every((h) => h.earned.has(id)))
          assert.deepEqual([...progress.known.keys()].sort(), expected.sort(), label)
          const locked = expected.filter((id) =>
            matching(records.filter((k) => k !== id)).every((h) => h.earned.has(id)),
          )
          assert.deepEqual(Object.keys(progress.proofs).sort(), locked, label)
          for (const targets of [[star, stripe], [star, seal], [forward, back], ids]) {
            const count = (facts) => targets.filter((id) => facts.has(id)).length
            const floor = Math.min(...plays.map((h) => count(h.earned)))
            const credit = creditMinimum(progress.known, targets)
            assert.ok(credit.exact, label)
            assert.equal(count(progress.known) + credit.unnamed, floor, label)
          }
          for (const axis of ['system', 'release']) {
            const first = plays[0][axis]
            const certain = plays.every((h) => h[axis] === first)
            assert.equal(progress.context[axis], certain ? first : undefined, label)
          }
        }
      }
    }
  }
})

test('a captain who counts toward the squad needs only the remaining partners in the search', () => {
  const squad = (size, min) => {
    const members = ['captain', ...Array.from({ length: size }, (_, i) => 'player-' + i)]
    return book([...members, 'team'], {
      rules: [rule('team', members, { minimum: min })],
      constraints: [{ when: 'captain', members, min, max: min, reason }],
    })
  }
  const game = squad(100, 2)
  const { known: facts } = resolveProgress(game, mark('captain'))
  assert.deepEqual([...facts.keys()].sort(), ['captain', 'team'])
  assert.equal(creditMinimum(facts, game.constraints[0].members).unnamed, 1)
  assert.deepEqual(known(game, mark('captain', 'player-99')), ['captain', 'player-99', 'team'])
  const pair = mark('player-0', 'player-99')
  assert.equal(resolveProgress(game, merge(pair, { captain: 'done' }, 2)).conflicts.length, 1)
  assert.deepEqual(resolveProgress(game, pair).conflicts, [])
  // Empty, one and two partners give 1 + 90 + 4,005 = 4,096 states.
  assert.doesNotThrow(() => resolveProgress(squad(90, 3), {}))
  assert.throws(() => resolveProgress(squad(91, 3), {}), /Choice component too large.*4096/)
})
