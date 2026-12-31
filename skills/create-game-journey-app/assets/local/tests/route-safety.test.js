import { test } from 'node:test'
import assert from 'node:assert/strict'
import { merge } from '../server/store.js'
import { checkStrategies } from '../ops/check-catalog.mjs'
import { examine } from '../server/events.js'
import { resolveProgress } from '../server/progress.js'
import { projectGuide } from '../server/contexts.js'
import { checklist, compareDecision, pendingDecision, recommend } from '../src/planner.js'
import { protectCatalog, protectNext } from '../src/spoilers.js'
import { fieldReport, projectPlan } from '../src/fieldwork.js'

const step = (id, more) => ({ id, title: id, description: id, ...more })
const close = (until) => ({
  until,
  priority: 'critical',
  landmark: 'Before leaving',
  recovery: 'Try next round',
})
const state = (entries) => merge({}, entries, 1)
const view = (game, data = {}, goal = 'everything') => {
  const direct = state(data)
  const guide = projectGuide(game, direct)
  const progress = resolveProgress(game, direct)
  const queue = recommend(guide, progress, direct, goal)
  const report = fieldReport(game, direct, goal)
  assert.deepEqual(
    report.stops.map((s) => s.id),
    queue.map((s) => s.id),
  )
  return { direct, guide, progress, queue, ids: queue.map((s) => s.id), report }
}
const round = {
  steps: [
    step('latch'),
    step('bell', { world: true }),
    step('lamp', { world: true, access: ['fuse'], window: close('latch') }),
    step('fuse'),
  ],
  rules: [{ from: ['lamp'], target: 'fuse', reason: 'A lamp can only light after the fuse.' }],
}

test('a critical task still behind a gate protects its complete path, even against a pin', () => {
  for (const goal of ['everything', 'world']) {
    for (const data of [{}, { latch: 'pin' }, { latch: 'pin', bell: 'done' }]) {
      const { ids, report } = view(round, data, goal)
      assert.equal(ids[0], 'fuse')
      assert(!ids.includes('latch'))
      assert.equal(report.look('latch').action, 'fuse')
      assert.equal(report.look('lamp').action, 'fuse')
    }
    assert.deepEqual(view(round, { latch: 'pin', fuse: 'later', bell: 'done' }, goal).ids, [])
    assert.equal(view(round, { latch: 'pin', fuse: 'done' }, goal).ids[0], 'lamp')
    assert.equal(view(round, { latch: 'pin', lamp: 'done' }, goal).ids[0], 'latch')
  }
  const edit = examine(round, {}, { latch: 'done' }, 1)
  assert(edit.needsReview)
  assert.deepEqual(edit.effects.closing, ['lamp'])
  assert(!resolveProgress(round, edit.next).known.has('lamp'))
  assert.deepEqual(projectPlan(round, {}, 'world', ['latch']).actions[0].effects.closing, ['lamp'])
})

test('a real deadline matters to the active goal even if the game labels it optional', () => {
  const game = {
    steps: [
      step('ferry'),
      step('ink'),
      step('stamp', { world: true, access: ['ink'], window: { ...close('ferry'), priority: 'optional' } }),
    ],
    goals: [{ id: 'sail', targets: ['ferry'] }],
  }
  const pin = { ferry: 'pin' }
  for (const goal of ['world', 'everything']) {
    const first = view(game, pin, goal)
    assert.deepEqual(first.ids, ['ink'])
    assert.equal(first.report.look('ferry').action, 'ink')
    assert.deepEqual(view(game, { ...pin, ink: 'done' }, goal).ids, ['stamp'])
    assert.deepEqual(view(game, { ...pin, stamp: 'later' }, goal).ids, goal === 'world' ? [] : ['ink'])
    assert.deepEqual(view(game, { ...pin, ink: 'done', stamp: 'later' }, goal).ids, [])
    const finished = view(game, { ...pin, ink: 'done', stamp: 'done' }, goal)
    assert.deepEqual(finished.ids, goal === 'world' ? [] : ['ferry'])
  }
  assert.deepEqual(view(game, pin, 'sail').ids, ['ferry'])
  assert.deepEqual(examine(game, {}, { ferry: 'done' }).effects.closing, ['stamp'])
  const quiet = view(game, { ...pin, 'reminder:stamp': 'off' })
  assert.equal(quiet.ids[0], 'ferry')
  assert(!quiet.progress.known.has('stamp'))
})

const crossing = (options = {}) => {
  const { open = false, via = ['depart', 'stamp'], passes = true } = options
  return {
    steps: [
      step('ink', { access: open ? ['depart'] : [] }),
      step('stamp', {
        world: true,
        access: ['ink'],
        window: {
          ...close('close'),
          ...(passes ? { passes: { depart: 'Before boarding', close: 'Before closing' } } : {}),
          pause: { from: 'depart', until: 'return', reason: 'Check the return boat.' },
        },
      }),
      step('ticket'),
      step('depart'),
      step('return', { access: via, accessAny: ['ticket', 'stamp'] }),
      step('close'),
    ],
  }
}

test('a temporary exit can strand its own return, even with no separate list of visits', () => {
  for (const passes of [true, false]) {
    const game = crossing({ passes })
    const first = view(game, { depart: 'pin' }, 'world')
    assert.deepEqual(first.ids, ['ink'])
    assert.equal(first.report.look('depart').action, 'ink')
    assert.equal(first.queue[0].toward, 'stamp')
    const leave = examine(game, {}, { depart: 'done' })
    assert.deepEqual(leave.effects.pausing, ['stamp'])
    assert(leave.needsReview)
    assert(!leave.effects.closing)
    assert.deepEqual(view(game, { depart: 'done' }, 'world').ids, [])
    assert.deepEqual(examine(game, leave.next, { depart: 'todo' }).effects.reopening, ['stamp'])
    assert.deepEqual(examine(game, leave.next, { return: 'done' }).effects.reopening, ['stamp'])
    const both = examine(game, {}, { depart: 'done', return: 'done' })
    assert(!both.effects.pausing)
    assert(!both.needsReview)
    assert.deepEqual(view(game, { depart: 'done', return: 'done' }, 'world').ids, ['ink'])
  }
})

test('a return permit can be necessary before leaving, even if the permit itself adds no credit', () => {
  const game = {
    steps: [
      step('stamp', {
        world: true,
        access: ['board'],
        window: {
          ...close('last'),
          pause: { from: 'board', until: 'permit', reason: 'Return requires the permit.' },
        },
      }),
      step('permit', { window: close('board') }),
      step('board', { world: true }),
      step('last'),
    ],
  }
  for (const data of [{}, { board: 'pin' }]) {
    const first = view(game, data, 'world')
    assert.deepEqual(first.ids, ['permit'])
    assert.equal(first.report.look('board').action, 'permit')
    assert.equal(first.report.look('stamp').action, 'permit')
    assert.equal(first.report.count, 0)
    assert.equal(first.report.total, 2)
  }
  assert.deepEqual(view(game, { permit: 'done' }, 'world').ids, ['board'])
  assert.deepEqual(view(game, { permit: 'done', board: 'done' }, 'world').ids, ['stamp'])
  assert.deepEqual(view(game, { permit: 'later' }, 'world').ids, [])
})

test('reserving a return can itself pause a second visit that reopens later', () => {
  const game = {
    steps: [
      step('stamp', {
        world: true,
        access: ['board'],
        window: {
          ...close('last'),
          pause: { from: 'board', until: 'permit', reason: 'Reserve the return.' },
        },
      }),
      step('parcel', {
        world: true,
        access: ['board'],
        window: {
          ...close('last'),
          pause: { from: 'permit', until: 'land', reason: 'Collect after landing.' },
        },
      }),
      step('board'),
      step('permit', { window: close('board') }),
      step('land', { access: ['board'] }),
      step('last'),
    ],
  }
  for (const entries of [{}, { board: 'pin' }]) {
    const first = view(game, entries, 'world')
    assert.deepEqual(first.ids, ['permit'])
    assert.equal(first.queue[0].toward, 'stamp')
    assert(!first.queue[0].tradeoff)
    for (const key of ['stamp', 'board', 'parcel']) assert.equal(first.report.look(key).action, 'permit')
    const edit = examine(game, first.direct, { permit: 'done' })
    assert(edit.needsReview)
    assert.deepEqual(edit.effects.pausing, ['parcel'])
    assert(!edit.effects.closing)
  }
  const reserved = { permit: 'done' }
  assert.deepEqual(view(game, reserved, 'world').ids, ['board'])
  const boarded = { ...reserved, board: 'done' }
  assert.deepEqual(view(game, boarded, 'world').ids.sort(), ['land', 'stamp'])
  assert.deepEqual(view(game, { ...boarded, land: 'done', stamp: 'done' }, 'world').ids, ['parcel'])
  assert.deepEqual(view(game, { permit: 'later' }, 'world').ids, [])
  const noReturn = {
    ...game,
    steps: game.steps.map((s) => (s.id === 'land' ? { ...s, access: ['parcel'] } : s)),
  }
  assert.deepEqual(view(noReturn, { board: 'pin' }, 'world').ids, [])
})

test('a detour cannot close the only later return before the first departure', () => {
  const game = {
    steps: [
      step('stamp', {
        world: true,
        access: ['board'],
        window: {
          ...close('close'),
          pause: { from: 'board', until: 'back', reason: 'Return by the ferry.' },
        },
      }),
      step('board'),
      step('back', { window: close('bridge'), access: ['board'] }),
      step('bridge', { world: true }),
      step('close'),
    ],
  }
  const pin = { bridge: 'pin' }
  assert.deepEqual(view(game, pin, 'world').ids, ['board'])
  assert.deepEqual(view(game, { ...pin, board: 'done' }, 'world').ids, ['back'])
  assert.equal(view(game, { ...pin, board: 'done', back: 'done' }, 'world').ids[0], 'bridge')
  const both = { ...game, rules: [{ from: ['bridge'], target: 'stamp', reason: 'Bridge includes stamp.' }] }
  assert.equal(view(both, pin, 'world').ids[0], 'bridge')
})

test('a real round trip can be essential, even when the return ticket is outside the goal', () => {
  const game = crossing({ open: true, via: ['depart'] })
  const first = view(game, {}, 'world')
  assert.deepEqual(first.ids, ['depart'])
  assert(!first.queue[0].tradeoff)
  assert.deepEqual(view(game, { depart: 'done' }, 'world').ids.sort(), ['ink', 'ticket'])
  const paid = { depart: 'done', ticket: 'done', ink: 'done' }
  assert.deepEqual(view(game, paid, 'world').ids, ['return'])
  assert.deepEqual(view(game, { ...paid, return: 'done' }, 'world').ids, ['stamp'])
  assert.deepEqual(view(game, { ticket: 'later' }, 'world').ids, [])
  const scarce = { ...game, constraints: [{ members: ['ticket', 'ink'], max: 1, reason: 'One slot.' }] }
  assert.deepEqual(view(scarce, {}, 'world').ids, [])
})

test('a recommended stopping point has its own wording and never becomes a proved missed visit', () => {
  const game = {
    steps: [
      step('exit'),
      step('visit', { world: true, window: { ...close('exit'), advisory: true, priority: 'optional' } }),
    ],
  }
  const v = view(game, { exit: 'pin' }, 'world')
  assert.deepEqual(v.ids, ['visit'])
  const change = examine(game, {}, { exit: 'done' })
  assert.deepEqual(change.effects.verify, ['visit'])
  assert(!change.effects.closing)
  assert(change.needsReview)
  const after = view(game, { exit: 'done' }, 'world')
  assert.deepEqual(after.ids, [])
  assert.equal(after.report.look('visit').status, 'verify')
  assert.equal(checklist(after.guide, after.progress.known, 'world', after.direct).past.length, 0)
  for (const mode of ['guided', 'strict', 'off']) {
    const cut = protectCatalog(after.guide, after.direct, { mode, kept: [] }).guide
    assert.equal(cut.steps.find((s) => s.id === 'visit').window.advisory, true)
  }
  assert.deepEqual(examine(game, change.next, { exit: 'todo' }).effects.reopening, ['visit'])
  assert(!examine(game, {}, { exit: 'done', visit: 'done' }).needsReview)
})

test('a passed window does not send a returning player to work that can no longer help', () => {
  const after = { latch: 'done', bell: 'done' }
  const { ids, report } = view(round, after, 'world')
  assert.deepEqual(ids, [])
  assert.equal(report.status, 'verify')
  assert.equal(report.look('lamp').via, 'lamp')
  assert.deepEqual(view(round, after).ids, ['fuse'])
  assert.equal(view(round, { ...after, latch: 'todo' }, 'world').ids[0], 'fuse')
})

test('an indirect exit, deep prerequisites, unavailable routes and neutral spoiler cues agree', () => {
  const game = {
    ...round,
    steps: [
      step('tram'),
      ...round.steps.slice(0, 3),
      step('fuse', { accessAny: ['retired', 'gate'] }),
      step('retired', { hold: 'Closed.', access: ['wasted'] }),
      step('wasted'),
      step('gate', { access: ['key'] }),
      step('key'),
    ],
    rules: [...round.rules, { target: 'latch', from: ['tram'], reason: 'Also leaves the room.' }],
  }
  const anchor = { tram: 'pin' }
  const { ids, report, progress, direct, queue, guide } = view(game, anchor, 'world')
  assert.deepEqual(ids, ['key', 'bell'])
  assert.equal(report.look('tram').action, 'key')
  assert.equal(report.look('lamp').action, 'key')
  for (const mode of ['guided', 'strict', 'off']) {
    const cut = protectCatalog(guide, direct, { mode, kept: [] }).guide
    const safe = protectNext(queue[0], cut, progress.known)
    assert.equal(safe.id, 'key')
    assert.equal(safe.score, queue[0].score)
    assert.equal(safe.whyLink, 'lamp')
    assert(safe.why.includes(cut.steps.find((s) => s.id === 'lamp').title))
    assert(safe.why.includes(cut.steps.find((s) => s.id === 'lamp').window.landmark))
    if (mode !== 'off') assert.doesNotMatch(safe.why, /lamp|latch|tram/i)
  }
  const together = {
    ...game,
    rules: [...game.rules, { target: 'lamp', from: ['tram'], reason: 'The trip includes the lamp.' }],
  }
  assert.equal(view(together, anchor, 'world').ids[0], 'tram')
})

test('an unmet pin brings forward its first useful prerequisite even outside the chosen goal', () => {
  const game = {
    steps: [step('score', { world: true }), step('optional', { access: ['tool'] }), step('tool')],
  }
  assert.deepEqual(view(game, {}, 'world').ids, ['score'])
  assert.deepEqual(view(game, { optional: 'pin' }, 'world').ids, ['tool', 'score'])
  const { guide, queue, progress, direct } = view(game, { optional: 'pin' }, 'world')
  for (const mode of ['guided', 'strict', 'off']) {
    const cut = protectCatalog(guide, direct, { mode, kept: [] }).guide
    const safe = protectNext(queue[0], cut, progress.known)
    assert.equal(safe.whyLink, 'optional')
    assert(safe.why.includes(cut.steps.find((s) => s.id === 'optional').title))
    if (mode !== 'off') assert.doesNotMatch(safe.why, /optional/i)
  }
  assert.deepEqual(view(game, { optional: 'pin', tool: 'later' }, 'world').ids, ['score'])
  assert.deepEqual(view(game, { optional: 'pin', tool: 'done' }, 'world').ids, ['optional', 'score'])
})

test('the reason for a detour survives masking without relying on a score or exposing a raw row', () => {
  const game = {
    steps: [
      step('door', { area: 'Secret district' }),
      step('far', { area: 'Other' }),
      step('key', { area: 'Secret district' }),
    ],
  }
  const { guide, progress, direct, queue } = view(game, { door: 'done' })
  assert.equal(queue[0].id, 'key')
  for (const mode of ['guided', 'strict', 'off']) {
    const projection = protectCatalog(guide, direct, { mode, kept: [] }).guide
    const next = protectNext({ ...queue[0], score: 100, why: 'Secret district' }, projection, progress.known)
    assert.match(next.why, /area.*last check/i)
    assert.doesNotMatch(next.why, /secret|priority/i)
    assert.equal(protectNext(queue[0], { steps: [] }, progress.known), undefined)
  }
})

test('a draft route uses its own deadlines even before the settings are committed', () => {
  const game = {
    settings: [{ id: 'pass', values: { repeat: 'Repeat', single: 'Single' }, default: 'repeat' }],
    variants: [
      {
        id: 'visits',
        axes: ['pass'],
        base: { closes: false },
        layers: [{ when: { pass: 'single' }, set: { closes: true }, basis: 'One trip' }],
      },
    ],
    steps: [
      step('boat'),
      step('lamp', {
        access: ['fuse'],
        adapt: { window: { by: 'closes', cases: { true: close('boat'), false: null } } },
      }),
      step('fuse'),
    ],
  }
  const direct = state({ boat: 'pin' })
  const preview = state({ boat: 'pin', 'ctx-pass': 'single' })
  const saved = resolveProgress(game, direct)
  const draft = recommend(projectGuide(game, preview), saved, preview)
  assert.deepEqual(
    draft.map((s) => s.id),
    ['fuse'],
  )
  assert.deepEqual(
    recommend(projectGuide(game, direct), saved, direct).map((s) => s.id),
    ['boat', 'fuse'],
  )
  assert.deepEqual([...saved.known], [])
})

test('saving every option for later holds the comparison prompt as well as the queue', () => {
  const game = {
    steps: ['red', 'blue'].map((id) => step(id, { manual: true })),
    decisions: [
      {
        id: 'style',
        criteria: [{ key: 'cost', min: 0, max: 2, direction: 'min', weight: 1 }],
        options: ['red', 'blue'].map((id) => ({ id, values: { cost: 0 } })),
      },
    ],
  }
  const held = view(game, { red: 'later', blue: 'later' })
  assert.deepEqual(held.ids, [])
  assert.equal(pendingDecision(held.guide, held.progress, held.direct, 'everything'), undefined)
  const back = view(game, { red: 'later' })
  assert.equal(pendingDecision(back.guide, back.progress, back.direct, 'everything').id, 'style')
})

test('a critical enabler cannot recommend itself through a circular deadline', () => {
  const game = {
    steps: [step('last'), step('pre', { window: close('last'), access: ['last'] })],
  }
  const { ids, report } = view(game)
  assert.deepEqual(ids, [])
  assert.equal(report.look('last').action, null)
  assert.equal(report.look('pre').action, null)
})

test('an already satisfied OR gate cannot promote its unused alternative in cleanup', () => {
  const game = {
    steps: [
      step('left'),
      step('right'),
      step('charge'),
      step('fire', { world: true, accessAny: ['left', 'right'], access: ['charge'] }),
    ],
  }
  const { ids, report } = view(game, { left: 'done', charge: 'later' }, 'world')
  assert.deepEqual(ids, [])
  assert.notEqual(report.look('fire').action, 'right')
})

test('qualification with an impossible leg cannot send the player on its leftover errands', () => {
  const game = {
    steps: [
      step('errand'),
      step('retired', { hold: 'Season closed' }),
      step('quick'),
      step('qualify', { access: ['errand', 'retired'] }),
      step('final', { world: true, accessAny: ['qualify', 'quick'] }),
    ],
  }
  const { ids, report } = view(game, {}, 'world')
  assert.deepEqual(ids, ['quick'])
  assert.equal(report.look('final').action, 'quick')
  assert.equal(report.look('qualify').action, null)
})

test('a medal with mutually exclusive prerequisites must not consume a chance at the real source', () => {
  const game = {
    steps: [step('left'), step('right'), step('final', { access: ['left', 'right'] }), step('other')],
    awards: [{ id: 'cup' }],
    exclusive: [['left', 'right']],
    rules: [{ target: 'cup', from: ['other', 'final'], minimum: 1, reason: 'Two ways to earn it.' }],
  }
  const { ids, report } = view(game, {}, 'awards')
  assert.deepEqual(ids, ['other'])
  assert.equal(report.look('cup').action, 'other')
})

test('a ready choice which would invalidate a later mandatory branch cannot lead its goal', () => {
  const game = {
    steps: [
      step('trap'),
      step('viable'),
      step('prize', { world: true, accessAny: ['trap', 'viable'] }),
      step('permit', { world: true, access: ['viable'] }),
    ],
    exclusive: [['trap', 'viable']],
  }
  assert.deepEqual(view(game, { trap: 'pin' }, 'world').ids, ['viable'])
  assert.deepEqual(view(game, { viable: 'done' }, 'world').ids, ['prize', 'permit'])
  assert.deepEqual(view(game, { trap: 'done' }, 'world').ids, ['prize'])
})

test('two remaining credits must still be attainable together after a detour', () => {
  // After spending the pass, each credit has an apparent source. Those two
  // sources then compete for the one remaining seat.
  const game = {
    steps: [
      step('spend'),
      step('keep'),
      step('red'),
      step('blue'),
      step('a', { world: true, accessAny: ['keep', 'red'] }),
      step('b', { world: true, accessAny: ['keep', 'blue'] }),
    ],
    exclusive: [
      ['keep', 'spend'],
      ['red', 'blue'],
    ],
    goals: [{ id: 'either', targets: ['a', 'b'], minimum: 1 }],
  }
  const both = view(game, { spend: 'pin' }, 'world')
  assert(!both.ids.includes('spend'))
  assert.equal(both.report.look('spend').action, null)
  assert.equal(view(game, { spend: 'pin' }, 'either').ids[0], 'spend')
  assert.deepEqual(view(game, { red: 'done', spend: 'pin' }, 'world').ids, ['keep', 'a'])
})

test('a seat limit of two protects two necessary seats even when none has been used', () => {
  const game = {
    steps: [
      step('extra'),
      step('driver'),
      step('pilot'),
      step('finish', { world: true, access: ['driver', 'pilot'] }),
    ],
    constraints: [{ members: ['driver', 'pilot', 'extra'], max: 2, reason: 'Two seats.' }],
  }
  assert.deepEqual(view(game, { extra: 'pin' }, 'world').ids, ['driver', 'pilot'])
  assert.deepEqual(view(game, { driver: 'done', extra: 'pin' }, 'world').ids, ['pilot'])
  assert.deepEqual(view(game, { extra: 'done' }, 'world').ids, [])
  const replay = { ...game, constraints: [{ ...game.constraints[0], when: 'finish' }] }
  assert.deepEqual(view(replay, { extra: 'pin' }, 'world').ids, ['driver', 'pilot'])
})

test('a hidden branch restriction must also constrain ranking and cleanup before confirmation', () => {
  const d = {
    id: 'pace',
    criteria: [{ key: 'cost', min: 0, max: 2, direction: 'min', weight: 1 }],
    options: [
      { id: 'fast', values: { cost: 0 }, blocks: ['world'] },
      { id: 'scenic', values: { cost: 2 } },
    ],
  }
  const game = {
    steps: [step('fast'), step('scenic'), step('prize', { world: true, accessAny: ['fast', 'scenic'] })],
    exclusive: [['fast', 'scenic']],
    decisions: [d],
  }
  const blocked = { fast: 'pin', 'ctx-plan:pace': 'fast' }
  const { ids, report } = view(game, blocked, 'world')
  assert.deepEqual(ids, ['scenic'])
  assert.equal(report.look('prize').action, 'scenic')
  assert.equal(projectPlan(game, blocked, 'world', ['prize']).actions[0].first, 'scenic')
  const manual = { ...game, steps: game.steps.map((s) => (s.world ? s : { ...s, manual: true })) }
  const v = view(manual, blocked, 'world')
  assert.equal(pendingDecision(v.guide, v.progress, v.direct, 'world').id, d.id)
  assert.ok(compareDecision(v.guide, v.progress.known, 'world', d).rows.find((o) => o.id === 'fast').blocked)
})

test('a cheaper option cannot win the comparison by consuming the only required path', () => {
  const division = {
    id: 'division',
    criteria: [{ key: 'cost', min: 0, max: 2, weight: 1, direction: 'min' }],
    options: ['cheap', 'qualify'].map((id, cost) => ({ id, values: { cost } })),
  }
  const game = {
    steps: [
      step('cheap', { manual: true }),
      step('qualify', { manual: true }),
      step('badge', { world: true, path: 'qualify', access: ['qualify'] }),
    ],
    rules: [{ from: ['badge'], target: 'qualify', reason: 'Only the qualifier wins the badge.' }],
    exclusive: [['cheap', 'qualify']],
    decisions: [division],
  }
  const goal = 'world'
  for (const data of [{}, { 'ctx-plan:division': 'cheap' }]) {
    const { guide, progress, direct } = view(game, data, goal)
    const compare = (id) => compareDecision(guide, progress.known, id, division, 'cost', 'fit', direct).rows
    const rows = compare(goal)
    assert.equal(rows[0].id, 'qualify')
    assert.match(rows.find((o) => o.id === 'cheap').blocked, /path|goal/)
    assert.equal(rows.find((o) => o.id === 'cheap').rank, null)
    assert.equal(pendingDecision(guide, progress, direct, goal)?.id, 'division')
    // A different focus really can count either branch. The same intent
    // remains available there, without converting a plan to an observation.
    assert(!compare('everything').some((o) => o.blocked))
    assert.equal(progress.known.size, 0)
  }
  assert.deepEqual(view(game, { 'ctx-plan:division': 'qualify' }, goal).ids, ['qualify'])
})

test('an old plan for a deferred choice cannot hide every other actionable alternative', () => {
  const decision = {
    id: 'room',
    criteria: [{ key: 'turns', min: 1, max: 3, weight: 1, direction: 'min' }],
    options: ['quick', 'slow'].map((id, i) => ({ id, values: { turns: 1 + i } })),
  }
  const game = {
    steps: [
      step('quick', { manual: true }),
      step('slow', { manual: true }),
      step('key', { world: true, accessAny: ['quick', 'slow'] }),
    ],
    exclusive: [['quick', 'slow']],
    decisions: [decision],
  }
  const { guide, progress, direct } = view(game, { 'ctx-plan:room': 'quick', quick: 'later' }, 'world')
  const rows = compareDecision(guide, progress.known, 'world', decision, undefined, 'fit', direct).rows
  assert.equal(rows[0].id, 'slow')
  assert.match(rows[1].blocked, /later/i)
  assert.equal(pendingDecision(guide, progress, direct, 'world')?.id, 'room')
})

test('separate scarce decisions do not multiply into one worldwide choice table', () => {
  const pairs = Array.from({ length: 70 }, (_, i) => ['blue' + i, 'red' + i])
  const game = {
    steps: pairs.flatMap((members, i) => [
      ...members.map((id) => step(id)),
      step('exit' + i, { world: true, accessAny: members }),
    ]),
    exclusive: pairs,
  }
  const { ids, report } = view(game, {}, 'world')
  assert.equal(ids.length, 140)
  assert.equal(report.look('exit69').action, 'blue69')
})

test('a large reversed chain still has one safe starting point for every cleanup row', () => {
  const steps = Array.from({ length: 2200 }, (_, i) =>
    step('pass' + i, i ? { access: ['pass' + (i - 1)] } : {}),
  )
  const { ids, report } = view({ steps: steps.reverse() })
  assert.deepEqual(ids, ['pass0'])
  assert.equal(report.remaining.length, steps.length)
  assert(report.remaining.every((r) => r.action === 'pass0'))
})

test('a goal that requires a real trade-off gets an explained way out with the cutoff still visible', () => {
  const game = {
    steps: [
      step('exhibit', { window: close('express') }),
      step('express', { window: close('exhibit'), world: true }),
      step('arrival', { world: true, access: ['express'] }),
    ],
  }
  const v = view(game, { exhibit: 'pin' }, 'world')
  assert.deepEqual(v.ids, ['express'])
  assert.match(v.queue[0].why, /cutoff|closes/i)
  assert.equal(v.report.look('arrival').action, 'express')
  assert.equal(v.report.look('exhibit').action, null)
  const cut = protectCatalog(v.guide, v.direct, { mode: 'strict' }).guide
  const safe = protectNext(v.queue[0], cut, v.progress.known)
  assert.match(safe.why, /cutoff|closes/i)
  assert.doesNotMatch(safe.why, /express|exhibit/)
  const risk = examine(game, v.direct, { express: 'done' })
  assert(risk.needsReview)
  assert.deepEqual(risk.effects.closing, ['exhibit'])
  assert.deepEqual(view(game, { exhibit: 'later' }, 'everything').ids, [])
})

test('one of two opposite cutoffs can still finish a threshold but not a promise to do both', () => {
  const game = {
    steps: [step('pink', { window: close('blue') }), step('blue', { window: close('pink') })],
    goals: [{ id: 'pick', targets: ['pink', 'blue'], minimum: 1 }],
  }
  assert.deepEqual(view(game, {}, 'pick').ids, ['pink', 'blue'])
  assert.deepEqual(view(game).ids, [])
  assert.deepEqual(view(game, { pink: 'later' }, 'pick').ids, [])
})

test('never spend a scarce token on a path whose own prerequisite closes it', () => {
  // The free gate takes you past the event. Only the paid gate leaves time
  // to qualify. Spending the token elsewhere kills the remaining route.
  const game = {
    steps: [
      step('paid'),
      step('free'),
      step('detour'),
      step('event', { accessAny: ['paid', 'free'], window: close('free') }),
      step('final', { access: ['event', 'detour'] }),
    ],
    constraints: [{ members: ['paid', 'detour'], max: 1, reason: 'One token.' }],
    goals: [{ id: 'either', targets: ['paid', 'final'], minimum: 1 }],
  }
  const v = view(game, { detour: 'pin' }, 'either')
  assert.deepEqual(v.ids, ['paid'])
  assert.equal(v.report.look('detour').action, null)
  assert.equal(v.report.look('final').action, null)
  const indirect = {
    ...game,
    steps: [...game.steps, step('exit')],
    rules: [{ from: ['free'], target: 'exit', reason: 'Free admission includes departure.' }],
  }
  indirect.steps = indirect.steps.map((s) => (s.id === 'event' ? { ...s, window: close('exit') } : s))
  assert.deepEqual(view(indirect, { detour: 'pin' }, 'either').ids, ['paid'])
})

test('two simultaneous prerequisites can jointly end a window even when either alone is harmless', () => {
  const game = {
    steps: [
      step('paid'),
      step('pass'),
      step('inspect'),
      step('detour'),
      step('leave'),
      step('event', {
        access: ['inspect'],
        accessAny: ['paid', 'pass'],
        window: { ...close('leave'), stops: [{ all: ['pass', 'inspect'], label: 'Gates sealed.' }] },
      }),
      step('final', { access: ['event', 'detour'] }),
    ],
    exclusive: [['paid', 'detour']],
    goals: [{ id: 'either', targets: ['paid', 'final'], minimum: 1 }],
  }
  assert.deepEqual(view(game, { detour: 'pin' }, 'either').ids, ['paid'])
})

test('a bounded search never promotes a competing shortcut after an unresolved join', () => {
  const pairs = Array.from({ length: 13 }, (_, i) => ['a' + i, 'b' + i])
  const gates = pairs.map((accessAny, i) => step('gate' + i, { accessAny }))
  const game = {
    steps: [
      ...pairs.flat().map((id) => step(id)),
      ...gates,
      step('spend'),
      step('finish', { world: true, access: gates.map((s) => s.id) }),
    ],
    constraints: [{ members: ['a0', 'b0', 'spend'], max: 1, reason: 'One seat.' }],
    exclusive: pairs,
  }
  // The closed pairs can be solved by counting one seat per gate.
  const solved = view(game, { spend: 'pin' }, 'world')
  assert.equal(solved.report.routeLimited, false)
  assert.equal(solved.ids.length, 26)
  assert(!solved.ids.includes('spend'))
  // A third way to spend each seat cannot unlock the gate. The full
  // product now exceeds the adapter's search bound.
  const open = {
    ...game,
    steps: [...game.steps, ...pairs.map((_, i) => step('c' + i))],
    exclusive: pairs.map((pair, i) => [...pair, 'c' + i]),
  }
  const { ids, report } = view(open, { spend: 'pin' }, 'world')
  assert(report.routeLimited)
  assert.deepEqual(ids, [])
  assert.equal(report.look('spend').action, null)
})

test('an early detour can seal a deadline only when the player later meets a mandatory prerequisite', () => {
  const game = {
    steps: [
      step('stroll', { world: true }),
      step('unlock'),
      step('meet', {
        world: true,
        access: ['unlock'],
        window: {
          ...close('last'),
          stops: [{ all: ['unlock', 'stroll'], label: 'Both doors are staffed.' }],
        },
      }),
      step('last', { world: true, access: ['stroll'] }),
    ],
  }
  for (const data of [{}, { stroll: 'pin' }]) {
    const { ids, report } = view(game, data, 'world')
    assert.deepEqual(ids, ['unlock'])
    assert.notEqual(report.look('stroll').action, 'stroll')
  }
  assert.deepEqual(view(game, { unlock: 'done', stroll: 'pin' }, 'world').ids, ['meet'])
  assert.equal(view(game, { unlock: 'done', meet: 'done', stroll: 'pin' }, 'world').ids[0], 'stroll')
  // The original cutoff is harmless once the last input itself gives the credit.
  const sameTime = {
    ...game,
    rules: [{ from: ['unlock', 'stroll'], target: 'meet', reason: 'Met at the desk.' }],
  }
  assert.equal(view(sameTime, { stroll: 'pin' }, 'world').ids[0], 'stroll')
})

test('a later automatic award can activate a limit that makes a priority fatal', () => {
  const game = {
    steps: [step('first'), step('side'), step('last', { world: true })],
    awards: [{ id: 'badge' }],
    rules: [{ target: 'badge', from: ['first', 'side', 'last'], reason: 'All three.' }],
    constraints: [
      { when: 'badge', members: ['first', 'side'], max: 1, reason: 'The badge needs a free slot.' },
    ],
  }
  const { ids, report } = view(game, { first: 'done', side: 'pin' }, 'world')
  assert.deepEqual(ids, ['last'])
  assert.notEqual(report.look('side').action, 'side')
  assert.deepEqual(view(game, { side: 'pin' }, 'world').ids, ['side', 'last'])
})

test('compound hazards remain local when there are many unrelated tasks', () => {
  const game = {
    steps: [
      step('a'),
      step('b'),
      step('c', {
        access: ['b'],
        window: {
          ...close('end'),
          stops: [{ all: ['a', 'b'], label: 'Lock.' }],
        },
      }),
      step('end', { access: ['a'] }),
      ...Array.from({ length: 50 }, (_, i) => step('side-' + i)),
    ],
  }
  const { ids, report } = view(game, { a: 'pin' })
  assert.equal(ids.length, 51)
  assert(!ids.includes('a'))
  assert(!report.routeLimited)
})

test('a harmless start can be the only route to a late award even when the other move is pinned', () => {
  const game = {
    steps: [step('take'), step('open'), step('win', { world: true, access: ['open'] }), step('bonus')],
    awards: [{ id: 'both' }],
    rules: [{ target: 'both', from: ['take', 'win', 'bonus'], minimum: 2, reason: 'Any two entries.' }],
    constraints: [{ when: 'both', members: ['take', 'win'], max: 1, reason: 'Only one slot.' }],
  }
  assert.deepEqual(view(game, { take: 'pin' }, 'world').ids, ['open'])
})

test('long chains with no adverse effects do not exhaust the budget for a small irreversible fork', () => {
  const neutral = (prefix, first) =>
    Array.from({ length: 45 }, (_, i) =>
      step(prefix + i, i ? { access: [prefix + (i - 1)] } : first),
    ).reverse()
  const game = {
    steps: [
      step('leave'),
      step('unlock'),
      step('meet', {
        access: ['unlock', 'before44'],
        window: { ...close('end'), stops: [{ all: ['unlock', 'leave'], label: 'Lock' }] },
      }),
      step('end', { access: ['leave'] }),
      ...neutral('before'),
      ...neutral('after', { access: ['end'] }),
    ],
  }
  const { ids, report, direct, progress } = view(game, { leave: 'pin' })
  assert(!report.routeLimited)
  assert.deepEqual(new Set(ids), new Set(['unlock', 'before0']))
  assert.equal(progress.known.size, 0)
  assert.deepEqual(Object.keys(direct), ['leave'])
  assert.notEqual(report.look('after44').action, 'leave')
})

test('a medal requiring both divisions stops sending the player to a division already cleared', () => {
  const groups = [
    ['hill', 'lake'],
    ['reef', 'dock'],
  ]
  const game = {
    steps: groups.flat().map((id) => step(id)),
    awards: [{ id: 'medal' }],
    rules: groups[0].flatMap((a) =>
      groups[1].map((b) => ({
        target: 'medal',
        from: [a, b],
        reason: 'Win in both divisions.',
      })),
    ),
    constraints: groups.map((members) => ({
      when: 'medal',
      members,
      min: 1,
      reason: 'At least one win here.',
    })),
  }
  for (const rules of [game.rules, [...game.rules].reverse()]) {
    const play = { ...game, rules }
    assert.deepEqual(view(play, {}, 'awards').ids, groups.flat())
    for (const [i, group] of groups.entries())
      for (const winner of group) {
        const direct = { [winner]: 'done' }
        const remaining = groups[1 - i]
        assert.deepEqual(view(play, direct, 'awards').ids, remaining)
        const extra = group.find((id) => id !== winner)
        assert(view(play, direct, 'everything').ids.includes(extra))
        assert.equal(view(play, { ...direct, [extra]: 'pin' }, 'awards').ids[0], extra)
      }
  }
  // The second venue still matters when it unlocks a required opponent.
  const gates = game.steps.map((s) => (groups[1].includes(s.id) ? { ...s, access: ['lake'] } : s))
  assert.deepEqual(view({ ...game, steps: gates }, { hill: 'done' }, 'awards').ids, ['lake'])
})

test('threshold alternatives remove redundant chores only if every qualifying subset already works', () => {
  const game = {
    steps: ['red', 'blue', 'spare', 'wild'].map((k) => step(k)),
    awards: [{ id: 'badge' }],
    rules: [
      { from: ['red', 'blue', 'spare'], minimum: 2, target: 'badge', reason: 'Any pair.' },
      { from: ['red', 'blue'], minimum: 1, target: 'badge', reason: 'A primary key.' },
    ],
  }
  assert.deepEqual(view(game, {}, 'awards').ids, ['red', 'blue'])
  game.rules[0].from.push('wild')
  assert.deepEqual(view({ ...game }, {}, 'awards').ids, ['red', 'blue', 'spare', 'wild'])
})

test('a shared limit must preserve the order of two cutoffs even with an alternate entrance', () => {
  // Opening the pass is one way to the tower. The pass also closes the
  // ferry, which closes the tower. Only the key works for all three.
  const base = {
    steps: [
      step('spare'),
      step('pass', { world: true }),
      step('key'),
      step('tower', { world: true, accessAny: ['pass', 'key'], window: close('ferry') }),
      step('ferry', { world: true, window: close('pass') }),
    ],
  }
  for (const when of [undefined, 'pass']) {
    const game = {
      ...base,
      constraints: [
        { members: ['key', 'spare', 'ferry'], max: 2, reason: 'Two tickets.', ...(when ? { when } : {}) },
      ],
    }
    const first = view(game, { spare: 'pin' }, 'world')
    assert.deepEqual(first.ids, ['key'])
    assert.notEqual(first.report.look('spare').action, 'spare')
    assert.deepEqual(view(game, { key: 'done' }, 'world').ids, ['tower'])
    assert.deepEqual(view(game, { key: 'done', tower: 'done' }, 'world').ids, ['ferry'])
    assert.deepEqual(view(game, { key: 'done', tower: 'done', ferry: 'done' }, 'world').ids, ['pass'])
  }
  const exclusive = { ...base, exclusive: [['key', 'spare']] }
  assert.deepEqual(view(exclusive, { spare: 'pin' }, 'world').ids, ['key'])
})

const printChoice = (ids) => ({
  id: 'press',
  criteria: [{ key: 'ink', min: 1, max: 2, weight: 1, direction: 'min' }],
  options: ids.map((id, i) => ({ id, values: { ink: i + 1 } })),
})

test('a one-sided print still needs the player to choose when pressing either side seals the other', () => {
  const sides = ['front', 'back']
  const game = {
    steps: sides.map((id, i) => step(id, { manual: true, window: close(sides[1 - i]) })),
    decisions: [printChoice(sides)],
    exclusive: [sides],
    goals: [{ id: 'proof', targets: sides, minimum: 1 }],
  }
  const key = 'ctx-plan:press'
  const states = { blank: { see: 'blank', moves: { ['?' + key]: sides } } }
  const views = { blank: [] }
  const charges = { blank: { ['?' + key]: 0 } }
  for (const [i, side] of sides.entries()) {
    const done = side + '-printed'
    states[side] = { see: side, moves: { [side]: [done] } }
    states[done] = { see: done, won: true }
    views[side] = [{ [key]: side }]
    views[done] = [...views[side], { [side]: 'done' }]
    charges[side] = { [side]: i + 1 }
  }
  const rehearsal = {
    name: 'Postcard',
    basis: 'An unprinted card accepts either side exactly once.',
    goal: 'proof',
    start: ['blank'],
    states,
    views,
    expected: 2,
    budgets: [
      { unit: 'inputs', perMove: 1, limit: 2, optimal: true, basis: 'Select then press.' },
      { unit: 'ink', charges, limit: 2, basis: 'The back uses two drops.' },
    ],
  }
  assert.equal(checkStrategies(game, [rehearsal])[0].followed, 5)
  assert.throws(
    () =>
      checkStrategies(game, [
        { ...rehearsal, budgets: [rehearsal.budgets[0], { ...rehearsal.budgets[1], limit: 1 }] },
      ]),
    /budget/i,
  )
  for (const [i, side] of sides.entries()) {
    const chosen = view(game, { [key]: side }, 'proof')
    assert.deepEqual(chosen.ids, [side])
    assert(chosen.queue[0].decision && chosen.queue[0].tradeoff)
    assert.equal(chosen.progress.known.size, 0)
    assert.deepEqual(examine(game, chosen.direct, { [side]: 'done' }).effects.closing, [sides[1 - i]])
  }
})

test('a cheap print cannot outrank the only playable finish or hide a replacement choice', () => {
  // Each job uses one press, one overlay and one embossing. Independently
  // permute these operations before translating the two lockouts into data.
  const presses = ['fast', 'slow']
  const permutations = (ids) =>
    ids.length
      ? ids.flatMap((id) => permutations(ids.filter((x) => x !== id)).map((tail) => [id, ...tail]))
      : [[]]
  for (const seal of [true, false])
    for (const lock of [true, false]) {
      const plays = presses.flatMap((press) =>
        permutations([press, 'overlay', 'emboss']).filter((play) => {
          const before = (a, b) => play.indexOf(a) < play.indexOf(b)
          return (
            before(press, 'overlay') &&
            (!seal || before('overlay', 'emboss')) &&
            (!lock || press !== 'fast' || before('emboss', 'fast'))
          )
        }),
      )
      const possible = presses.filter((id) => plays.some((play) => play.includes(id)))
      for (const manual of [true, false])
        for (const order of [presses, [...presses].reverse()]) {
          const decision = printChoice(order)
          const game = {
            steps: [
              ...order.map((id) => step(id, { manual })),
              step('overlay', { accessAny: order, ...(seal && { window: close('emboss') }) }),
              step('emboss', lock && { window: close('fast') }),
            ],
            exclusive: [order],
            decisions: [decision],
            goals: [{ id: 'job', targets: ['overlay', 'emboss'] }],
          }
          for (const choice of [null, ...order]) {
            const entries = choice ? { 'ctx-plan:press': choice } : {}
            const { guide, progress, direct, ids } = view(game, entries, 'job')
            const { rows } = compareDecision(guide, progress.known, 'job', decision, 'ink', 'fit', direct)
            assert.deepEqual(
              rows
                .filter((r) => !r.blocked)
                .map((r) => r.id)
                .sort(),
              possible,
            )
            assert(rows.every((r) => (r.rank !== null) === possible.includes(r.id)))
            assert(ids.every((id) => plays.some(([first]) => first === id)))
            if (!ids.length) assert.equal(pendingDecision(guide, progress, direct, 'job')?.id, 'press')
            assert.equal(progress.known.size, 0)
          }
        }
    }
})

test('a postponed alternative cannot pay for a pinned detour with the last playable ticket', () => {
  // A cabinet has two scoring lanes and a souvenir slot. The east lane
  // needs a free practice lap. The west lane shares tickets with the slot.
  for (const tickets of [1, 2])
    for (const later of [null, 'practice', 'east']) {
      const game = {
        steps: [step('souvenir'), step('west'), step('practice'), step('east', { access: ['practice'] })],
        goals: [{ id: 'point', targets: ['east', 'west'], minimum: 1 }],
        ...(tickets === 1 && {
          constraints: [{ members: ['souvenir', 'west'], max: 1, reason: 'One ticket.' }],
        }),
      }
      const changes = { souvenir: 'pin', ...(later && { [later]: 'later' }) }
      const { ids, report } = view(game, changes, 'point')
      const spend = tickets === 2 || !later
      assert.equal(ids[0], spend ? 'souvenir' : 'west')
      assert.equal(ids.includes('souvenir'), spend)
      assert.equal(ids.includes('practice'), !later)
      assert.equal(report.look('souvenir').action, spend ? 'souvenir' : null)
      assert.equal(report.look('west').action, 'west')
      if (later) assert.equal(view(game, { ...changes, [later]: 'todo' }, 'point').ids[0], 'souvenir')
    }
})

test('an unrelated later score cannot veto a separate playable trade-off', () => {
  const game = {
    steps: [
      step('inside', { window: close('outside') }),
      step('outside', { window: close('inside') }),
      step('bonus'),
    ],
    goals: [{ id: 'one', targets: ['inside', 'outside', 'bonus'], minimum: 1 }],
  }
  assert.deepEqual(view(game, { bonus: 'later' }, 'one').ids, ['inside', 'outside'])
  assert.deepEqual(view(game, { bonus: 'later', inside: 'later' }, 'one').ids, [])
})

test('reserving a lane can protect a postponed event without playing it or spending its ticket', () => {
  const game = {
    steps: [
      step('doubles', {
        window: {
          ...close('shutdown'),
          pause: { from: 'singles', until: 'reserve', reason: 'Reserve a lane to keep doubles available.' },
        },
      }),
      step('singles'),
      step('reserve'),
      step('shutdown'),
    ],
    goals: [{ id: 'bowl', targets: ['singles', 'doubles'], minimum: 1 }],
  }
  const later = { doubles: 'later', singles: 'pin' }
  const start = view(game, later, 'bowl')
  assert.deepEqual(start.ids, ['reserve'])
  assert.equal(start.report.look('singles').action, 'reserve')
  assert.equal(start.queue[0].toward, 'doubles')
  assert.equal(start.report.count, 0)
  assert.deepEqual(examine(game, start.direct, { singles: 'done' }).effects.pausing, ['doubles'])
  const reserved = view(game, { ...later, reserve: 'done' }, 'bowl')
  assert.deepEqual(reserved.ids, ['singles'])
  assert.equal(examine(game, reserved.direct, { singles: 'done' }).effects.pausing, undefined)
  assert.deepEqual(view(game, { ...later, reserve: 'later' }, 'bowl').ids, [])
  const shared = {
    ...game,
    constraints: [{ members: ['reserve', 'singles'], max: 1, reason: 'One ticket.' }],
  }
  assert.deepEqual(view(shared, later, 'bowl').ids, [])
  assert.deepEqual(view(game, { ...later, doubles: 'done' }, 'bowl').ids, [])
})

test('postponing an enabler keeps its visit and ticket protected for the goal that needs it', () => {
  const game = {
    steps: [
      step('train'),
      step('heat', { access: ['train'], window: close('final') }),
      step('final'),
      step('exhibition'),
      step('score', { access: ['heat'] }),
    ],
    constraints: [{ members: ['heat', 'exhibition'], max: 1, reason: 'One paid entry.' }],
    goals: [
      { id: 'meet', targets: ['score', 'final'] },
      { id: 'sprint', targets: ['final'] },
    ],
  }
  for (const later of ['heat', 'train']) {
    const entries = { [later]: 'later', final: 'pin', exhibition: 'pin' }
    const meet = view(game, entries, 'meet')
    assert.deepEqual(meet.ids, [])
    assert.equal(meet.report.look('final').action, null)
    assert.equal(meet.report.look('exhibition').action, null)
    assert.deepEqual(view(game, entries, 'sprint').ids, ['final', 'exhibition'])
    assert.deepEqual(view(game, { ...entries, [later]: 'todo' }, 'meet').ids, ['train'])
    assert.deepEqual(examine(game, meet.direct, { final: 'done' }).effects.closing, ['heat'])
  }
})

test('an unavailable provisional branch cannot force a dead end while another path is playable', () => {
  for (const ids of [
    ['matte', 'gloss'],
    ['gloss', 'matte'],
  ]) {
    const [first, other] = ids
    for (const manual of [true, false]) {
      const game = {
        steps: ids.map((id) => step(id, { manual })),
        exclusive: [ids],
        decisions: [printChoice(ids)],
        context: { axes: { stock: { key: 'history:stock', values: ['plain', 'premium'] } } },
        constraints: [
          { members: [first], max: 0, context: { stock: 'plain' }, reason: 'Premium stock only.' },
        ],
      }
      const plan = 'ctx-plan:press'
      for (const entries of [
        { 'history:stock': 'plain' },
        { 'history:stock': 'premium', [first]: 'later' },
      ]) {
        const v = view(game, { ...entries, [plan]: first })
        assert.deepEqual(
          v.report.remaining.map((r) => r.id),
          [other],
        )
        assert.deepEqual(v.ids, manual ? [] : [other])
        if (manual) assert.equal(pendingDecision(v.guide, v.progress, v.direct, 'everything')?.id, 'press')
        assert.deepEqual(view(game, { ...entries, [plan]: other }).ids, [other])
        assert.deepEqual(view(game, { ...entries, [other]: 'done', [plan]: first }).ids, [])
        assert.equal(v.progress.known.size, 0)
      }
      assert.deepEqual(view(game, { [plan]: first, 'history:stock': 'premium' }).ids, [first])
    }
  }
})

test('an unused entrance cannot hold the only active path for a fixed goal', () => {
  const game = {
    steps: [
      step('dock', { window: close('ramp') }),
      step('ramp'),
      step('race', { accessAny: ['dock', 'ramp'] }),
    ],
    goals: [{ id: 'lap', targets: ['race'] }],
  }
  assert.deepEqual(view(game, { dock: 'later' }, 'lap').ids, ['ramp'])
  assert.deepEqual(view(game, { dock: 'later' }, 'everything').ids, [])
  assert.deepEqual(examine(game, state({ dock: 'later' }), { ramp: 'done' }).effects.closing, ['dock'])
})
