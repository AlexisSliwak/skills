// These games deliberately reuse IDs from other catalogs with different meanings.
import test from 'node:test'
import assert from 'node:assert/strict'
import { allowedIds, profileOptions, validChangeSet, merge } from '../server/store.js'
import { resolveProgress } from '../server/progress.js'
import { projectGuide } from '../server/contexts.js'
import { examine } from '../server/events.js'
import { availability, checklist, recommend, compareFork } from '../src/planner.js'
import { fieldReport, projectPlan } from '../src/fieldwork.js'
import { protectCatalog, protectNext } from '../src/spoilers.js'
import { splitRecovery } from '../src/recovery.js'

const step = (id, data) => ({
  id,
  title: id,
  description: 'Move one tile.',
  safe: { display: 'open' },
  ...data,
})
const puzzle = {
  title: 'Tile study',
  platforms: [{ id: 'desk', label: 'Desktop' }],
  steps: [step('trade'), step('west', { access: ['trade'] })],
  rules: [],
  awards: [],
}
const race = {
  steps: [step('sandbox'), step('licence'), step('ranked', { extra: true, access: ['licence'] })],
  awards: [{ id: 'medal', title: 'Finish a lap' }],
  rules: [{ target: 'medal', from: ['ranked'], reason: 'Finish the race' }],
  platforms: [],
}
const save = (changes) => merge({}, changes, 1)
const picks = (g, data = {}, goal) => recommend(projectGuide(g, data), resolveProgress(g, data), data, goal)
const valid = (g, changes) =>
  validChangeSet({ request: 'portable-test-request', changes }, allowedIds(g), profileOptions(g))
test('a puzzle without branches, resources, difficulty, times or maps inherits no demo behavior', () => {
  const guide = projectGuide(puzzle, {})
  assert.deepEqual(guide.steps, puzzle.steps)
  assert.equal(picks(guide)[0].timing, null)
  assert.equal(compareFork(guide, new Set(), 'everything'), null)
  assert.deepEqual(projectPlan(puzzle, {}).choices, [])
  assert.deepEqual(projectPlan(puzzle, {}, 'everything', ['trade']).money, [])
  assert.deepEqual([...profileOptions(puzzle).keys()], ['ctx-platform'])
  assert.equal(valid(puzzle, { 'ctx-water': 'dry' }), false)
  assert.deepEqual(splitRecovery(puzzle, { 'ctx-path': 'delivery', trade: 'done' }), {
    skipped: ['ctx-path'],
    changes: { trade: 'done' },
  })
})
test('a single goal with no awards, profile, rule graph or region works end to end', () => {
  const game = { title: 'Solo', steps: [step('entry')] }
  assert.equal(profileOptions(game).size, 0)
  assert.ok(valid(game, { entry: 'done' }))
  const next = picks(game)[0]
  assert.equal(next.id, 'entry')
  const { guide } = protectCatalog(game, {}, { mode: 'guided' })
  assert.equal(protectNext(next, guide, new Set()).title, 'entry')
  const update = examine(game, {}, { entry: 'done' }, 1)
  assert.equal(update.needsReview, false)
  assert.equal(fieldReport(game, update.next).status, 'reached')
  assert.deepEqual(projectPlan(game, {}, 'everything', ['entry']).totals, [
    { goal: 'everything', before: [0, 1], after: [1, 1] },
  ])
})
test('spatial hints and travel are never invented for abstract or uncalibrated steps', () => {
  const history = save({ trade: 'done' })
  assert.doesNotMatch(picks(puzzle, history)[0].why, /area/i)
  const untimed = {
    ...puzzle,
    steps: [step('trade', { area: 'Garden' }), step('next', { area: 'Bay', minutes: 4 })],
  }
  assert.equal(picks(untimed, history)[0].timing.transit, 0)
  assert.equal(projectPlan(untimed, history, 'everything', ['next']).actions[0].timing.transit, 0)
})
test('a nonstandard award ID is an award in validation, corrections and recovery', () => {
  assert.equal(valid(race, { medal: 'pin' }), false)
  assert.equal(valid(race, { medal: 'later' }), false)
  assert.equal(valid(race, { medal: 'done' }), true)
  assert.equal(valid(race, { medal: 'todo' }), true)
  assert.deepEqual(splitRecovery(race, { medal: 'pin', ranked: 'later' }).skipped, ['medal'])
  const item = { ...race, steps: [step('award:stand')], awards: [], rules: [] }
  assert.equal(valid(item, { 'award:stand': 'pin' }), true)
})
test('a medal goal follows the actual qualifying race and its prerequisite, never free practice', () => {
  assert.deepEqual(
    picks(race, {}, 'awards').map((x) => x.id),
    ['licence'],
  )
  const state = save({ licence: 'done' })
  assert.deepEqual(
    picks(race, state, 'awards').map((x) => x.id),
    ['ranked'],
  )
  const finish = projectPlan(race, state, 'awards', ['ranked'])
  assert.equal(finish.next, null)
  assert.deepEqual(finish.implied, ['medal'])
  assert.deepEqual(resolveProgress(race, save({ medal: 'done' })).seeds, new Set(['medal']))
})
test('a bounded challenge counts distinct outcomes and can finish before its optional alternatives', () => {
  const game = {
    ...race,
    goals: [
      {
        id: 'practice',
        label: 'Two drills',
        detail: 'Any two drills',
        targets: ['sandbox', 'licence', 'ranked'],
        minimum: 2,
      },
    ],
  }
  const state = save({ licence: 'done', ranked: 'done' })
  const result = checklist(game, resolveProgress(game, state).known, 'practice')
  assert.equal(result.total, 2)
  assert.equal(result.count, 2)
  assert.ok(result.finished)
  assert.deepEqual(picks(game, state, 'practice'), [])
  assert.equal(picks(game, state, 'everything')[0].id, 'sandbox')
  assert.equal(fieldReport(game, state, 'practice').remaining.length, 0)
})

import { helpFor, setDisclosure, setPanel, spoilerPreference } from '../src/disclosure.js'
import { visibilityScope, validPanel, validVisibility } from '../server/visibility.js'
import { optionLabel, optionNames, conditions, supportedScenario } from '../server/contexts.js'
import { compareDecision, goalsFor } from '../src/planner.js'
import { validateCatalog } from '../server/catalog.js'

const club = {
  ...race,
  platforms: [
    { id: 'online', label: 'Network' },
    { id: 'hall', label: 'Cabinet' },
  ],
  awards: [
    { id: 'medal', platforms: ['hall'] },
    { id: 'patch', platforms: ['online'] },
  ],
  rules: ['medal', 'patch'].map((target) => ({
    from: ['ranked'],
    target,
    reason: 'Certifies the ranked run.',
  })),
}
test('one finish, distinct award rosters, no inference from a default and no transfer on a correction', () => {
  const ranked = save({ ranked: 'done' })
  assert.deepEqual([...resolveProgress(club, ranked).known.keys()], ['ranked'])
  assert.equal(checklist(projectGuide(club, ranked), new Set(['ranked'])).pending, true)
  const change = examine(club, ranked, { 'ctx-platform': 'hall' }, 2)
  assert.deepEqual(change.effects.gained, ['medal'])
  assert.equal(change.needsReview, true)
  const swap = examine(club, change.next, { 'ctx-platform': 'online' }, 3)
  assert.deepEqual(swap.effects.lost, ['medal'])
  assert.deepEqual(swap.effects.gained, ['patch'])
  assert.equal(swap.needsReview, true)
  assert.equal(swap.next.ranked.status, 'done')
  const conflict = examine(
    club,
    save({ 'ctx-platform': 'hall', medal: 'done' }),
    { 'ctx-platform': 'online' },
    4,
  )
  assert.equal(conflict.blocked, true)
  assert.equal(valid(club, { 'ctx-platform': 'tablet' }), false)
})

const shift = {
  settings: [{ id: 'crew', label: 'Participants', values: { solo: 'Solo', duo: 'Team' } }],
  variants: [
    {
      id: 'seats',
      axes: ['crew'],
      base: { wait: 'A team is required.', caption: 'Solo lap', duration: 10 },
      layers: [
        {
          when: { crew: 'duo' },
          set: { wait: null, caption: 'Team lap', duration: 18 },
          basis: 'The second seat enables relays.',
        },
      ],
    },
  ],
}
const drills = {
  ...shift,
  steps: [
    step('ready'),
    step('relay', { adapt: { hold: { by: 'wait' } } }),
    step('timed', { adapt: { minutes: { by: 'duration' } } }),
  ],
  goals: [{ id: 'once', targets: ['ready', 'relay'], minimum: 1 }],
}
test('pending settings do not erase known progress or add an unnecessary step after a threshold', () => {
  const state = save({ ready: 'done' })
  const guide = projectGuide(drills, state)
  assert.equal(checklist(guide, new Set(['ready']), 'once').finished, true)
  assert.equal(fieldReport(drills, state, 'once').status, 'reached')
  assert.deepEqual(picks(drills, state, 'once'), [])
  assert.deepEqual(
    picks(drills, state).map((s) => s.id),
    ['timed'],
  )
  assert.equal(picks(drills, state)[0].timing, null)
  assert.equal(checklist(guide, new Set(['ready', 'relay', 'timed'])).finished, true)
  assert.equal(valid(drills, { 'ctx-crew': 'solo' }), true)
  assert.equal(valid(drills, { 'ctx-plan:crew': 'duo' }), false)
  assert.deepEqual(
    picks(drills, save({ 'ctx-crew': 'solo', ready: 'done' })).map((s) => s.id),
    ['timed'],
  )
  assert.deepEqual(
    picks(drills, save({ 'ctx-crew': 'duo', ready: 'done' })).map((s) => s.id),
    ['relay', 'timed'],
  )
})
test('a change to membership with unresolved input cannot produce a false finished total', () => {
  const game = {
    ...shift,
    steps: [
      step('ready'),
      step('relay', {
        adapt: { outside: { by: 'wait', cases: { 'A team is required.': true, null: false } } },
      }),
    ],
  }
  const state = save({ ready: 'done', relay: 'done' })
  const view = projectGuide(game, state)
  const count = checklist(view, resolveProgress(game, state).known)
  assert.equal(count.pending, true)
  assert.equal(count.finished, false)
  assert.equal(
    checklist(projectGuide(game, { ...state, ...save({ 'ctx-crew': 'solo' }) }), new Set(['ready'])).total,
    1,
  )
})
test('unknown text keeps an authored neutral fallback, and preview uses the simulated setting', () => {
  const game = {
    ...shift,
    steps: [step('lap', { title: 'Verify the lap type', adapt: { title: { by: 'caption' } } })],
  }
  const unchosen = projectGuide(game, {}).steps[0]
  assert.equal(unchosen.title, 'Verify the lap type')
  assert.equal(unchosen.pending, true)
  const projected = projectPlan(game, save({ 'ctx-crew': 'solo' }), 'everything', [
    { type: 'context', id: 'ctx-crew', value: 'duo' },
  ])
  assert.equal(projected.next.title, 'Team lap')
  const masked = protectCatalog(projected.view, {}, { mode: 'guided' }).guide
  assert.equal(protectNext(projected.next, masked, new Set()).title, 'Team lap')
  assert.equal(projected.known.size, 0)
})
test('one reveal cannot revoke an unrelated decision or a longer colon-delimited ID', () => {
  const ids = visibilityScope({
    steps: [step('plan'), step('card:plan')],
    decisions: [{ id: 'plan' }, { id: 'sort' }],
  })
  assert.equal(validPanel('choice:plan', ids), true)
  assert.equal(validPanel('choice:fork', ids), false)
  let prefs = { mode: 'guided', kept: ['plan'] }
  for (const panel of ['choice:plan', 'choice:sort', 'media:plan', 'guide:card:plan'])
    prefs = setPanel(prefs, panel, true)
  assert.deepEqual(setDisclosure(prefs, 'plan', false).shown, [
    'choice:plan',
    'choice:sort',
    'guide:card:plan',
  ])
})
test('a historical observation is intelligible under protection and distinct from a current preference', () => {
  const game = {
    ...drills,
    context: {
      axes: {
        started: {
          key: 'history:start',
          label: 'Starting format',
          values: ['a', 'b'],
          labels: { a: 'Solo start', b: 'Team start' },
        },
      },
    },
  }
  assert.equal(optionNames(game)['history:start'], 'Starting format')
  assert.equal(optionLabel(game, 'history:start', 'b', String, true), 'Team start')
  assert.equal(optionLabel(game, 'history:start', 'unlisted', String, true), 'Saved setting')
  const state = save({ 'ctx-crew': 'duo', 'history:start': 'a' })
  assert.deepEqual(conditions(game, state), { crew: 'duo' })
  assert.deepEqual(resolveProgress(game, state).context, { started: 'a' })
  assert.equal(valid(game, { 'history:start': 'duo' }), false)
})
test('goal-specific navigation can reach a non-first alternative before any path is chosen', () => {
  const game = {
    steps: [step('casual'), step('pro'), step('results', { access: ['pro'], path: 'pro' })],
    exclusive: [['casual', 'pro']],
    goals: [{ id: 'ranked', targets: ['results'] }],
  }
  assert.deepEqual(
    picks(game, {}, 'ranked').map((s) => s.id),
    ['pro'],
  )
  assert.equal(picks(game, save({ casual: 'done' }), 'ranked').length, 0)
})
test('the same guard controls eligibility of both cleanup suggestions and the primary queue', () => {
  const game = {
    ...race,
    steps: [step('wrong'), step('right')],
    rules: [
      { target: 'medal', from: ['wrong'], context: { season: 'one' }, reason: 'First.' },
      { target: 'medal', from: ['right'], context: { season: 'two' }, reason: 'Second.' },
    ],
    context: { axes: { season: { key: 'history:season', values: ['one', 'two'] } } },
  }
  const state = save({ 'history:season': 'two' })
  assert.deepEqual(
    picks(game, state, 'awards').map((s) => s.id),
    ['right'],
  )
  assert.equal(fieldReport(game, state, 'awards').remaining[0].action, 'right')
  assert.deepEqual(picks(game, {}, 'awards'), [])
})
test('an impossible sibling or unavailable default cannot mask a legal path', () => {
  const game = {
    steps: [step('inactive', { hold: 'Event is closed' }), step('available')],
    exclusive: [['inactive', 'available']],
  }
  assert.deepEqual(
    picks(game).map((s) => s.id),
    ['available'],
  )
})

const optional = {
  until: 'boundary',
  landmark: 'Before the next round',
  priority: 'optional',
  when: 'Round one',
  impact: 'Opportunity ends',
  recovery: 'Next round',
}
const rotating = {
  ...shift,
  steps: [
    step('bonus', {
      adapt: { window: { by: 'wait', cases: { 'A team is required.': null, null: optional } } },
    }),
    step('boundary'),
  ],
}
test('a conditional deadline cannot disappear when the player has not selected the rules', () => {
  assert.equal(valid(rotating, { 'reminder:bonus': 'off' }), true)
  const preview = examine(rotating, {}, { boundary: 'done' }, 1)
  assert.equal(preview.needsReview, true)
  assert.deepEqual(preview.effects.verify, ['bonus'])
  assert.equal(preview.effects.closing, undefined)
  assert.equal(resolveProgress(rotating, preview.next).known.has('bonus'), false)
  assert.deepEqual(picks(rotating), [])
  const active = save({ 'ctx-crew': 'duo' })
  assert.deepEqual(examine(rotating, active, { boundary: 'done' }, 2).effects.closing, ['bonus'])
  const inactive = save({ 'ctx-crew': 'solo' })
  assert.equal(examine(rotating, inactive, { boundary: 'done' }, 2).needsReview, false)
  assert.equal(examine(rotating, preview.next, { 'ctx-crew': 'duo' }, 2).needsReview, true)
})
test('a retired platform or unavailable edition does not produce a deadline alert', () => {
  const game = {
    ...club,
    steps: [...club.steps, step('bonus', { platforms: ['hall'], window: { ...optional, until: 'ranked' } })],
  }
  const change = examine(game, save({ 'ctx-platform': 'online' }), { ranked: 'done' }, 2)
  assert.equal(change.effects.closing, undefined)
  assert.deepEqual(change.effects.gained, ['patch'])
})
const decision = {
  id: 'class',
  label: 'Class',
  title: 'Choose a class',
  description: 'Locks in this season',
  safe: 'Locks in this season',
  criteria: [
    { key: 'length', label: 'Laps', weight: 1, min: 1, max: 5, direction: 'min' },
    { key: 'score', label: 'Points', weight: 1, min: 2, max: 6, direction: 'max' },
  ],
  options: ['red', 'blue', 'green'].map((id, i) => ({
    id,
    values: { length: i + 1, score: i === 2 ? null : 2 + i * 3 },
    detail: 'Once',
    safe: 'Once',
  })),
}
const races = {
  steps: [
    step('permit'),
    ...decision.options.map((o) => step(o.id, { manual: true, access: ['permit'] })),
    step('finish', { accessAny: ['red', 'blue', 'green'] }),
  ],
  awards: [{ id: 'cup' }],
  rules: [{ target: 'cup', from: ['finish'], reason: 'The season is over.' }],
  exclusive: [['red', 'blue', 'green']],
  decisions: [decision],
}
test('a waiting decision is actionable but no arbitrary plan or check is created', async () => {
  const { pendingDecision } = await import('../src/planner.js')
  const decide = (state) =>
    pendingDecision(projectGuide(races, state), resolveProgress(races, state), state, 'awards')
  assert.equal(decide({}), undefined)
  const qualified = save({ permit: 'done' })
  assert.equal(decide(qualified)?.id, 'class')
  assert.deepEqual(picks(races, qualified, 'awards'), [])
  const plan = examine(races, qualified, { 'ctx-plan:class': 'blue', 'ctx-weight:class': 'length' }, 2)
  assert.deepEqual([...resolveProgress(races, plan.next).known.keys()], ['permit'])
  assert.equal(decide(plan.next), undefined)
  assert.deepEqual(
    picks(races, plan.next, 'awards').map((s) => s.id),
    ['blue'],
  )
  const done = merge(plan.next, { red: 'done' }, 3)
  assert.equal(decide(done), undefined)
  assert.deepEqual(
    picks(races, done, 'awards').map((s) => s.id),
    ['finish'],
  )
  const projected = projectGuide(races, qualified)
  const result = compareDecision(projected, new Set(['permit']), 'awards', decision, 'length', 'length')
  assert.equal(result.rows[0].id, 'red')
  assert.equal(result.rows[2].rank, null)
  assert.equal(result.rows[2].ranks.length, 3)
  assert.equal(
    compareDecision(projected, new Set(['permit']), 'awards', decision, 'score').rows[0].id,
    'blue',
  )
})
test('the preferred path cannot override a separate restriction on that option', () => {
  const game = {
    ...races,
    steps: [...races.steps, step('past')],
    constraints: [{ members: ['past', 'blue'], max: 1, reason: 'Prior wins cannot enter blue.' }],
  }
  const done = save({ past: 'done', permit: 'done', 'ctx-plan:class': 'blue' })
  const state = resolveProgress(game, done)
  const result = compareDecision(
    projectGuide(game, done),
    state.known,
    'awards',
    decision,
    undefined,
    'fit',
    done,
  )
  assert.ok(result.rows.find((x) => x.id === 'blue').blocked)
  assert.equal(
    picks(game, done, 'awards').some((s) => s.id === 'blue'),
    false,
  )
})

const authored = (overrides = {}) => ({
  title: 'Board',
  scope: { kind: 'finite', label: 'Both tiles', detail: 'Two board spaces.' },
  steps: ['one', 'two'].map((id) => step(id, { safe: { display: 'open', finish: 'The tile is turned.' } })),
  ...overrides,
})
function edits(mutator, expected) {
  const game = authored()
  mutator(game)
  assert.throws(() => validateCatalog(game), expected)
}

test('Access can require several named checks and a separate prerequisite without granting the action', () => {
  const claim = step('claim', {
    access: ['send'],
    accessCount: { from: ['brass', 'indigo', 'scarlet'], minimum: 2 },
  })
  const guide = {
    steps: [
      step('send'),
      step('brass', { window: { ...optional, until: 'send' } }),
      step('indigo', { window: { ...optional, until: 'send' } }),
      step('scarlet', { access: ['send'] }),
      claim,
    ],
    goals: [{ id: 'claim-only', targets: ['claim'] }],
  }
  const scenarios = [
    [[], 'later', ['brass', 'indigo']],
    [['brass', 'indigo'], 'later', ['send']],
    [['send'], 'verify', []],
    [['send', 'scarlet'], 'verify', []],
    [['send', 'brass'], 'later', ['scarlet']],
    [['send', 'scarlet', 'indigo'], 'ready', ['claim']],
    [['send', 'brass', 'indigo'], 'ready', ['claim']],
    [['send', 'brass', 'indigo', 'claim'], 'done', []],
  ]
  for (const [done, expected, reachable] of scenarios) {
    const direct = save(Object.fromEntries(done.map((id) => [id, 'done'])))
    const { known } = resolveProgress(guide, direct)
    assert.equal(availability(guide, known, claim), expected, done.join(','))
    assert.equal(known.has('claim'), done.includes('claim'))
    const ids = picks(guide, direct, 'claim-only').map((s) => s.id)
    assert.deepEqual(ids.sort(), reachable, done.join(','))
    const covered = protectCatalog(guide, direct, { mode: 'strict' }).guide
    assert.equal(availability(covered, known, covered.steps.at(-1)), expected)
  }
  const reported = save({ send: 'done', brass: 'done', indigo: 'done', claim: 'done' })
  const corrected = examine(guide, reported, { claim: 'todo', indigo: 'todo' }, 2)
  assert.deepEqual(
    picks(guide, corrected.next, 'claim-only').map((s) => s.id),
    ['scarlet'],
  )
})

test('A goal keeps its qualifying windows separate from unrelated pins and unavailable editions', () => {
  const early = { window: { ...optional, until: 'send' } }
  const game = {
    platforms: [
      { id: 'short', label: 'Short' },
      { id: 'standard', label: 'Standard' },
    ],
    steps: [
      step('send'),
      step('brass', early),
      step('indigo', early),
      step('scarlet', { access: ['send'], platforms: ['standard'] }),
      step('other', early),
      step('claim', { access: ['send'], accessCount: { from: ['brass', 'indigo', 'scarlet'], minimum: 2 } }),
    ],
    goals: [{ id: 'claim-only', targets: ['claim'] }],
  }
  const check = (platform, changes) => {
    const data = save({ 'ctx-platform': platform, ...changes })
    const view = projectGuide(game, data)
    const known = resolveProgress(game, data).known
    const report = fieldReport(game, data, 'claim-only')
    return [
      availability(view, known, view.steps.at(-1)),
      report.windows.filter((w) => w.inGoal).map((w) => w.id),
    ]
  }
  assert.deepEqual(check('standard', { other: 'pin' }), ['later', ['brass', 'indigo']])
  assert.deepEqual(check('standard', { send: 'done' }), ['verify', ['brass', 'indigo']])
  const progress = { send: 'done', brass: 'done' }
  assert.deepEqual(check('standard', progress), ['later', []])
  assert.deepEqual(check('short', progress), ['verify', ['indigo']])
  const conflict = save({ 'ctx-platform': 'short', ...progress, scarlet: 'done' })
  assert.equal(fieldReport(game, conflict, 'claim-only').status, 'conflict')
  assert.deepEqual(picks(game, conflict, 'claim-only'), [])
  assert.deepEqual(check('standard', { ...progress, scarlet: 'done' }), ['ready', []])
  assert.deepEqual(check('standard', { ...progress, claim: 'done' }), ['done', []])
})

test('An alternative that has closed calls for verification only after every option closes', () => {
  const older = step('old', { window: { ...optional, until: 'sent' } })
  const later = step('later', { window: { ...optional, until: 'printed' } })
  const claim = step('claim', { accessAny: ['old', 'later'] })
  const game = { steps: [older, later, claim, step('sent'), step('printed')] }
  const known = new Set(['sent'])
  assert.equal(availability(game, known, claim), 'later')
  known.add('printed')
  assert.equal(availability(game, known, claim), 'verify')
  known.add('old')
  assert.equal(availability(game, known, claim), 'ready')
})

test('An access count rejects impossible thresholds, private or repeated inputs and dependency cycles', () => {
  const gated = (minimum, from = ['one', 'two']) => {
    const g = authored()
    g.steps.push({ ...g.steps[0], id: 'claim', title: 'Claim', accessCount: { from, minimum } })
    return g
  }
  assert.ok(validateCatalog(gated(2)))
  for (const invalid of [0, -1, true, 1.5, '2', 3, undefined])
    assert.throws(() => validateCatalog(gated(invalid)), /accessCount/i)
  for (const ids of [[], ['one', 'one'], ['one', 'unknown'], ['one', 'claim']])
    assert.throws(() => validateCatalog(gated(2, ids)), /accessCount/i)
  const g = gated(2)
  g.steps[1].access = ['claim']
  assert.throws(() => validateCatalog(g), /unreachable|cycle/i)
  g.steps[2].accessCount.minimum = 1
  assert.ok(validateCatalog(g))
  g.steps[2].accessCount.maximum = 2
  assert.throws(() => validateCatalog(g), /accessCount/i)
})
test('localized hint IDs survive disclosure, reordering and withdrawal without sharing answers', () => {
  const help = ['手掛かり', 'संकेत', 'e\u0301', 'é', '𐐀'.repeat(64)].map((id, i) => ({
    id,
    kind: 'hint',
    cue: 'Look at symbol ' + (i + 1),
    steps: [{ action: 'Find ' + id, expect: 'The panel glows.' }],
  }))
  const game = authored()
  const [row, other] = game.steps
  row.id = '洞窟:1'
  row.help = help
  other.help = help
  validateCatalog(game)
  const ids = visibilityScope(game)
  const hidden = { mode: 'strict', kept: [] }
  for (const [i, card] of helpFor(row, hidden).entries()) {
    assert.equal(card.steps, undefined)
    const shown = setPanel(hidden, card.key, true)
    assert(validVisibility({ base: 0, value: shown }, ids))
    const restored = spoilerPreference(JSON.parse(JSON.stringify(shown)), ids)
    const answers = (entry) =>
      helpFor(entry, restored)
        .filter((c) => c.steps)
        .map((c) => c.steps)
    assert.deepEqual(answers({ ...row, help: [...help].reverse() }), [help[i].steps])
    assert.deepEqual(answers(other), [])
    assert.deepEqual(setDisclosure(restored, row, false), hidden)
  }
  for (const id of ['分:割', '𐐀'.repeat(65), 'न म', '\u0301'])
    edits((g) => (g.steps[0].help = [{ ...help[0], id }]), /help/i)
})
test('the authoring contract rejects unusable controls, missing proof descriptions and impossible routes', () => {
  assert.ok(validateCatalog(authored()))
  edits((g) => (g.settings = shift.settings), /unused|unbound/i)
  edits((g) => (g.defaultGoal = 'awards'), /goal/i)
  edits((g) => (g.steps[0].id = 'ctx-platform'), /check ID/i)
  edits((g) => (g.context = { axes: { role: { key: 'history:role', values: ['a', 'b'] } } }), /label/i)
  edits((g) => (g.scope.asOf = '2026-02-31'), /date/i)
  edits((g) => (g.steps[0].access = ['one']), /access/i)
  edits((g) => {
    g.steps[0].access = ['two']
    g.steps[1].accessAny = ['one']
  }, /cycle|unreachable/i)
  edits((g) => (g.steps[0].hold = false), /hold/i)
  edits(
    (g) => (g.goals = [{ id: 'pair', targets: ['one', 'two'], label: 'Pair', detail: 'One', minimum: 3 }]),
    /threshold/i,
  )
  edits((g) => (g.steps[0].safe.finish = ''), /safe|cue/i)
  edits((g) => (g.steps[0].payout = [['coins', 3]]), /resource/i)
  edits((g) => (g.steps[0].accessAny = []), /access/i)
  edits((g) => (g.runLabels = { '': 'Slot' }), /tracker/i)
  edits(
    (g) => (g.steps[0].window = { ...optional, until: 'two', passes: { fake: 'Step out' } }),
    /window|ID/i,
  )
  edits((g) => (g.steps[0].adapt = { id: { by: 'title' } }), /binding/i)
  edits((g) => (g.steps[0].rules = [{ from: ['two'], target: 'one' }]), /unsupported|unknown/i)
})
test('branch joins, valid alternatives to cycles and isolated settings work without linear numbering', () => {
  const g = authored()
  g.steps[0].accessAny = ['two', 'entry']
  g.steps[1].access = ['one']
  g.steps.push({ ...g.steps[1], id: 'entry', access: [] })
  assert.ok(validateCatalog(g))
  assert.deepEqual(
    picks(g).map((s) => s.id),
    ['entry'],
  )
  assert.deepEqual(
    picks(g, save({ entry: 'done' })).map((s) => s.id),
    ['one'],
  )
})
test('an award-only checklist needs neither fabricated mission steps nor platform names', () => {
  const list = authored({
    steps: [],
    awards: [
      {
        id: 'perfect',
        title: 'Perfect',
        safe: { display: 'open', finish: 'Your list shows a perfect result.' },
      },
    ],
  })
  assert.ok(validateCatalog(list))
  const view = projectGuide(list, {})
  assert.deepEqual(
    goalsFor(view).map((g) => g.id),
    ['awards'],
  )
  const result = examine(list, {}, { perfect: 'done' }, 1)
  assert.equal(checklist(view, resolveProgress(list, result.next).known, 'awards').finished, true)
  assert.deepEqual(picks(list, result.next, 'awards'), [])
})
test('distinct context components cannot silently disagree on a shared missing input', () => {
  const game = authored({
    ...shift,
    metrics: [
      { label: 'Wait', by: 'wait' },
      { label: 'Caption', by: 'caption' },
      { label: 'Duration', by: 'duration' },
    ],
  })
  assert.ok(validateCatalog(game))
  const broken = {
    ...game,
    variants: [...game.variants, { id: 'second', axes: ['crew'], base: { x: false }, layers: [] }],
  }
  assert.throws(() => validateCatalog(broken), /shared|component|independent|overlap/i)
})
test('a former guild selection does not silently revert to the default after the rules change', () => {
  const game = { ...drills, settings: [{ ...shift.settings[0], default: 'duo' }] }
  const obsolete = save({ 'ctx-crew': 'retired' })
  assert.equal(supportedScenario(game, obsolete), false)
  assert.equal(resolveProgress(game, obsolete).conflictDetails.length, 1)
  assert.deepEqual(
    picks(game, {}).map((s) => s.id),
    ['ready', 'relay', 'timed'],
  )
})

test('a different save vocabulary applies to new trackers and copies without turning a label into proof', async () => {
  const { validRun } = await import('../server/playthroughs.js')
  const types = {
    world: 'World',
    trial: 'Attempt',
    archive: 'Archive',
    practice: 'Practice',
    session: 'Session',
  }
  const game = authored({ runLabels: types })
  assert.ok(validateCatalog(game))
  const profile = { id: 'ab'.repeat(16), player: 'Member', name: 'Tuesday' }
  for (const mode of Object.keys(types)) {
    assert.ok(validRun({ ...profile, mode }, types))
    assert.ok(validRun({ ...profile, mode, parent: 'main', parentRevision: 0 }, types))
  }
  assert.equal(validRun({ ...profile, mode: 'campaign' }, types), false)
  assert.equal(validRun({ ...profile, mode: 'constructor' }, types), false)
  assert.equal(resolveProgress(game, {}).known.size, 0)
})

test('renaming a complete small graph preserves totals, force, ordering and reverse effects', () => {
  for (const names of [
    ['a', 'b', 'c', 'd'],
    ['north', 'west', 'trade', 'delivery'],
    ['award:task', '日曜', 'πεδίο', 'local:result'],
  ]) {
    const [unrelated, first, last, award] = names
    const game = authored({
      steps: [unrelated, first, last].map((id) =>
        step(id, {
          safe: { display: 'open', finish: 'The board marks this step.' },
          ...(id === last ? { access: [first] } : {}),
        }),
      ),
      awards: [{ id: award, title: 'Recorded', safe: { display: 'open', finish: 'Look for the seal.' } }],
      rules: [{ from: [last], target: award, reason: 'The board seals this row.' }],
    })
    assert.ok(validateCatalog(game))
    assert.deepEqual(
      picks(game, {}, 'awards').map((r) => r.id),
      [first],
    )
    const state = save({ [first]: 'done' })
    assert.deepEqual(
      picks(game, state, 'awards').map((r) => r.id),
      [last],
    )
    const result = examine(game, state, { [last]: 'done' }, 2)
    assert.deepEqual(result.effects.gained, [award])
    assert.equal(checklist(game, resolveProgress(game, result.next).known, 'awards').finished, true)
    assert.deepEqual(examine(game, result.next, { [last]: 'todo' }, 3).effects.lost, [award])
    assert.deepEqual(
      picks(game, result.next).map((r) => r.id),
      [unrelated],
    )
  }
})

test('the candidate shortcut agrees with full save proposals for every role, cutoff and limited option', async () => {
  const { affectsProof } = await import('../server/progress.js')
  const { planningImpact } = await import('../src/planner.js')
  const g = {
    ...races,
    steps: [
      ...races.steps,
      step('unrelated'),
      step('dependent'),
      step('receipt'),
      step('gate'),
      step('visit', { window: { ...optional, until: 'gate' } }),
    ],
    constraints: [{ members: ['red', 'dependent'], max: 1, reason: 'One per season.' }],
    sequences: [
      { events: ['permit', 'gate'], grants: ['dependent'], provenBy: ['receipt'], reason: 'Permit first' },
    ],
  }
  for (const [game, groups] of [
    [g, [{}, { permit: 'done' }, { permit: 'done', red: 'done' }, { receipt: 'done' }]],
    [club, [{}, { 'ctx-platform': 'online' }, { medal: 'done' }]],
    [rotating, [{}, { 'ctx-crew': 'duo' }, { 'ctx-crew': 'solo' }]],
  ]) {
    for (const changes of groups) {
      const direct = save(changes)
      const guide = projectGuide(game, direct)
      for (const { id } of [...guide.steps, ...guide.awards]) {
        const full = examine(game, direct, { [id]: 'done' }, 0)
        const preview = planningImpact(guide, direct, id)
        assert.deepEqual(preview.conflicts, full.conflicts, id)
        assert.deepEqual(preview.effects.gained, full.effects.gained, id)
        assert.deepEqual(preview.effects.closing || [], full.effects.closing || [], id)
      }
    }
  }
  assert.equal(affectsProof(g, 'unrelated'), false)
  assert.equal(affectsProof(g, 'receipt'), true)
  assert.equal(affectsProof(g, 'finish'), true)
  assert.equal(affectsProof(g, 'blue'), true)
  assert.equal(affectsProof(club, 'medal'), true)
  assert.equal(affectsProof(g, 'gate'), true)
})

test('a wide checklist with one gated award inspects only checks that can change another fact', async () => {
  const { affectsProof } = await import('../server/progress.js')
  const n = 1200
  const game = { ...club, steps: [...club.steps, ...Array.from({ length: n }, (_, i) => step('row-' + i))] }
  const state = save({ 'ctx-platform': 'hall', licence: 'done' })
  const view = projectGuide(game, state)
  assert.deepEqual(
    view.steps.filter((s) => affectsProof(view, s.id)).map((s) => s.id),
    ['ranked'],
  )
  const queue = picks(game, state)
  assert.equal(queue.length, n + 2)
  assert.equal(queue[queue.length - 1].id, 'row-1199')
  const projection = projectPlan(game, state, 'awards', ['ranked'])
  assert.deepEqual(projection.implied, ['medal'])
  assert.equal(projection.candidates.length, n + 1)
})

test('an edition-specific roster with no common row asks for a platform and has a legal disposable starting record', async () => {
  const { testSetup } = await import('../server/catalog.js')
  const registry = authored({
    ...club,
    steps: [],
    rules: [],
    awards: club.awards.map((s) => ({
      ...s,
      title: s.id,
      safe: { display: 'open', finish: 'Check the award list.' },
    })),
  })
  const view = projectGuide(registry, {})
  assert.deepEqual(
    goalsFor(view).map((g) => g.id),
    ['awards'],
  )
  const focus = checklist(view, new Set(), 'awards')
  assert.equal(focus.pending, true)
  assert.equal(focus.finished, false)
  assert.deepEqual(testSetup(registry), { 'ctx-platform': 'hall' })
  const active = projectGuide(registry, save(testSetup(registry)))
  assert.deepEqual(
    checklist(active, new Set(), 'awards').rows.map((s) => s.id),
    ['medal'],
  )
  const same = authored({ platforms: [{ id: 'desk', label: 'Computer' }] })
  assert.deepEqual(testSetup(same), {})
})
test('verified media entries reject unsafe paths, unsupported kinds and missing identity cues', async () => {
  const { mediaFor } = await import('../src/disclosure.js')
  const row = {
    id: 'one',
    safe: { display: 'open' },
    media: [
      { src: '/media/neutral.png', kind: 'image', alt: 'The starting board', safe: true },
      { src: '/media/end.webm', kind: 'video', alt: 'Sequence of moves' },
    ],
  }
  const visible = (mode) => mediaFor(row, { mode, kept: [] }).map((x) => x.alt)
  assert.deepEqual(visible('guided'), ['The starting board'])
  assert.deepEqual(visible('strict'), [])
  assert.equal(visible('off').length, 2)
  assert.equal(mediaFor(row, { mode: 'strict', kept: ['one'] }).length, 0)
  assert.equal(mediaFor(row, { mode: 'strict', shown: ['media:one'] }).length, 2)
  assert.equal(mediaFor(row, { mode: 'guided', shown: ['media:other'] }).length, 1)
  for (const src of [
    'https://example.com/end.webm',
    '/public/media/test.webm',
    '/media/../file.png',
    '/media/x.svg',
    '/media/x.png?v=1',
    '/media/folder%2fsecret.png',
  ]) {
    edits((g) => (g.steps[0].media = [{ ...row.media[0], src }]), /media/i)
  }
  edits((g) => (g.steps[0].media = [{ ...row.media[0], alt: ' ' }]), /media/i)
  edits((g) => (g.steps[0].media = [{ ...row.media[0], kind: 'video' }]), /media/i)
  edits((g) => (g.steps[0].media = [row.media[0], row.media[0]]), /media/i)
  const recipe = authored()
  recipe.steps[0].media = row.media
  assert.ok(validateCatalog(recipe))
})

test('written steps belong to their video or animation and respect its disclosure', async () => {
  const { mediaFor } = await import('../src/disclosure.js')
  const transcript = ['Turn the brass key.', 'Wait for both marks to align.']
  const video = { kind: 'video', src: '/media/key.webm', alt: 'Key turning', transcript }
  const animation = { ...video, kind: 'image', src: '/media/key.gif', safe: true }
  const guide = authored()
  const row = guide.steps[0]
  row.media = [video, animation]
  assert.ok(validateCatalog(guide))
  const shown = ['media:' + row.id]
  assert.deepEqual(mediaFor(row, { mode: 'guided' }), [animation])
  assert.deepEqual(mediaFor(row, { mode: 'strict', kept: [row.id] }), [])
  assert.deepEqual(mediaFor(row, { mode: 'strict', shown }), [video, animation])
  assert.deepEqual(mediaFor(row, { mode: 'strict', shown: [] }), [])
  for (const bad of [null, 'One move', [], [''], ['1', '  '], [false], [{ action: 'turn' }]]) {
    edits((g) => (g.steps[0].media = [{ ...video, transcript: bad }]), /media/i)
  }
  edits((g) => (g.steps[0].media = [{ ...animation, src: '/media/key.png' }]), /media/i)
})

test('an explicit goal is never shadowed by the first exclusive branch in a file', () => {
  for (const paths of [
    ['casual', 'pro'],
    ['pro', 'casual'],
  ]) {
    for (const perPath of [false, true]) {
      const game = {
        steps: [step('casual'), step('pro')],
        exclusive: [paths],
        goals: [{ id: 'profession', targets: ['pro'], perPath }],
      }
      assert.deepEqual(
        picks(game, {}, 'profession').map((s) => s.id),
        ['pro'],
      )
      assert.equal(checklist(game, new Set(), 'profession').total, 1)
      assert.equal(fieldReport(game, {}, 'profession').stops[0].id, 'pro')
      assert.deepEqual(picks(game, save({ casual: 'done' }), 'profession'), [])
      assert.equal(checklist(game, new Set(['casual']), 'profession').finished, false)
    }
  }
})
test('an any-one goal accepts either uncommitted activity and stops when satisfied', () => {
  const game = {
    steps: [step('a'), step('b')],
    exclusive: [['a', 'b']],
    goals: [{ id: 'either', minimum: 1, targets: ['a', 'b'] }],
  }
  assert.deepEqual(
    picks(game, {}, 'either').map((s) => s.id),
    ['a', 'b'],
  )
  assert.deepEqual(checklist(game, new Set(), 'either').otherPath, [])
  assert.deepEqual(picks(game, save({ b: 'done' }), 'either'), [])
})
test('an unavailable award cannot route a player into its unmet supporting work', () => {
  const game = { ...race, awards: [{ ...race.awards[0], hold: 'This event has ended.' }] }
  assert.deepEqual(picks(game, {}, 'awards'), [])
  const [credit] = fieldReport(game, {}, 'awards').remaining
  assert.equal(credit.action, null)
  assert.equal(credit.status, 'conditions')
  assert.equal(examine(game, {}, { medal: 'done' }, 1).blocked, false)
})
test('an inferred departure counts before recommending a direct or pinned action', async () => {
  const { risks } = await import('../src/planner.js')
  const game = {
    steps: [
      step('shortcut'),
      step('boundary'),
      step('bonus', { window: { ...optional, priority: 'critical' } }),
    ],
    rules: [{ from: ['shortcut'], target: 'boundary', reason: 'The shortcut always exits the round.' }],
  }
  const state = save({ shortcut: 'pin' })
  assert.deepEqual(examine(game, state, { shortcut: 'done' }, 1).effects.closing, ['bonus'])
  assert.deepEqual(
    picks(game, state).map((s) => s.id),
    ['bonus'],
  )
  assert.equal(fieldReport(game, state).look('shortcut').action, 'bonus')
  assert.deepEqual(
    risks(game, resolveProgress(game, state), 'shortcut').map((s) => s.id),
    ['bonus'],
  )
  assert.equal(picks(game, save({ bonus: 'done', shortcut: 'pin' }))[0].id, 'shortcut')
  const together = {
    ...game,
    rules: [
      ...game.rules,
      { from: ['shortcut'], target: 'bonus', reason: 'The bonus comes with this exit.' },
    ],
  }
  assert.deepEqual(risks(together, resolveProgress(together, state), 'shortcut'), [])
  assert.equal(picks(together, state)[0].id, 'shortcut')
})
test('an unresolved cutoff is guarded through implication, cleanup and the preview picker', async () => {
  const game = {
    ...rotating,
    steps: [...rotating.steps, step('exit')],
    rules: [{ from: ['exit'], target: 'boundary', reason: 'End this round.' }],
  }
  const { planningImpact } = await import('../src/planner.js')
  assert.deepEqual(planningImpact(projectGuide(game, {}), {}, 'boundary').effects.verify, ['bonus'])
  assert.deepEqual(picks(game), [])
  for (const id of ['exit', 'boundary']) {
    assert.equal(fieldReport(game, {}).look(id).action, null)
    assert.deepEqual(projectPlan(game, {}).candidates.find((s) => s.id === id).verify, ['bonus'])
    assert.deepEqual(projectPlan(game, {}, 'everything', [id]).actions[0].effects.verify, ['bonus'])
  }
  const noDeadline = save({ 'ctx-crew': 'solo' })
  assert.equal(
    picks(game, noDeadline).some((s) => s.id === 'exit'),
    true,
  )
})
test('a hidden contradiction never becomes the suggested first stop in a secondary goal', () => {
  const game = {
    steps: [
      step('skip'),
      step('unavailable'),
      step('alternate'),
      step('reward', { accessAny: ['unavailable', 'alternate'] }),
    ],
    constraints: [{ members: ['skip', 'unavailable'], max: 1, reason: 'Past this stop.' }],
    goals: [{ id: 'prize', targets: ['reward'] }],
  }
  const state = save({ skip: 'done' })
  assert.equal(picks(game, state, 'prize')[0].id, 'alternate')
  assert.equal(fieldReport(game, state, 'prize').look('reward').action, 'alternate')
})

test('a guide cannot silently discard unsupported rules or spell a field two ways', () => {
  edits((g) => (g.achivements = []), /unsupported catalog field.*achivements/i)
  edits(
    (g) =>
      (g.goals = [{ id: 'demo', targets: ['one'], label: 'First', detail: 'Get the first tile', any: 1 }]),
    /unsupported goal field/i,
  )
  edits(
    (g) =>
      (g.goals = [
        { id: 'demo', targets: ['one'], label: 'First', detail: 'Get the first tile', perPath: 'false' },
      ]),
    /perPath/i,
  )
  assert.ok(validateCatalog(authored({ metadata: { research: 'private design note' } })))
})
test('equivalent finishes have a single control and a genuinely different threshold survives', () => {
  const game = authored()
  game.steps.forEach((s) => (s.world = true))
  assert.deepEqual(
    goalsFor(game).map((g) => g.id),
    ['everything'],
  )
  edits(
    (g) =>
      (g.goals = [{ id: 'repeat', label: 'Both', detail: 'Two tiles', targets: ['two', 'one'], minimum: 2 }]),
    /duplicate finish/i,
  )
  const either = {
    ...game,
    goals: [{ id: 'first', label: 'Either', detail: 'One tile', targets: ['one', 'two'], minimum: 1 }],
  }
  assert.ok(validateCatalog(either))
  assert.deepEqual(
    goalsFor(either).map((g) => g.id),
    ['first', 'everything'],
  )
  const collection = { ...game, steps: [...game.steps, step('side-quest')] }
  assert.deepEqual(
    goalsFor(collection).map((g) => g.id),
    ['world', 'everything'],
  )
})
test('an edition with no active award retains its scoped, empty list', () => {
  const game = {
    steps: [],
    awards: [{ id: 'star', outside: true }],
    goals: [{ id: 'bonus', targets: ['star'] }],
  }
  assert.equal(goalsFor(game)[0].id, 'awards')
  const t = checklist(game, new Set(), 'awards')
  assert.equal(t.total, 0)
  assert.equal(t.finished, false)
})

const card = {
  steps: [step('right'), step('left')],
  awards: [{ id: 'star', title: 'Mark', support: ['left', 'right'] }],
  sequences: [
    {
      events: ['left', 'right'],
      grants: ['star'],
      provenBy: ['star'],
      reason: 'A star requires the left stamp before the right.',
    },
  ],
  goals: [{ id: 'marks', targets: ['left', 'right'] }],
}
test('a required play order can shape the route but recording order never grants the award', () => {
  for (const direct of [{}, save({ right: 'pin' })]) {
    assert.deepEqual(
      picks(card, direct, 'awards').map((x) => x.id),
      ['left'],
    )
    assert.equal(fieldReport(card, direct, 'awards').look('star').action, 'left')
    assert.deepEqual(
      picks(card, direct, 'everything').map((x) => x.id),
      ['left'],
    )
  }
  const left = save({ left: 'done' })
  assert.deepEqual(
    picks(card, left, 'awards').map((x) => x.id),
    ['right'],
  )
  const both = merge(left, { right: 'done' }, 2)
  assert.ok(!resolveProgress(card, both).known.has('star'))
  assert.equal(fieldReport(card, both, 'awards').look('star').status, 'verify')
  assert.deepEqual(picks(card, both, 'awards'), [])
  const receipt = examine(card, {}, { star: 'done' }, 3)
  assert.deepEqual(receipt.effects.gained, ['left', 'right'])
  assert.deepEqual(picks(card, receipt.next, 'awards'), [])
})
test('a gap in a mandatory sequence calls for verification without declaring failure or removing independent credit', () => {
  const right = save({ right: 'done' })
  assert.deepEqual(picks(card, right, 'awards'), [])
  assert.deepEqual(picks(card, { ...right, ...save({ left: 'pin' }) }, 'awards'), [])
  assert.equal(fieldReport(card, right, 'awards').look('star').status, 'verify')
  assert.equal(fieldReport(card, right, 'awards').look('star').action, null)
  assert.deepEqual(
    picks(card, right, 'marks').map((x) => x.id),
    ['left'],
  )
  assert.deepEqual(
    picks(card, right, 'everything').map((x) => x.id),
    ['left'],
  )
  const restored = examine(card, right, { right: 'todo' }, 2)
  assert.deepEqual(
    picks(card, restored.next, 'awards').map((x) => x.id),
    ['left'],
  )
  assert.equal(examine(card, right, { star: 'done' }, 3).blocked, false)
  assert.equal(projectPlan(card, {}, 'awards', ['right']).next, null)
})
test('order guards respect history conditions and leave alternative sufficient orders available', () => {
  const guarded = {
    ...card,
    context: { axes: { printing: { key: 'history:printing', values: ['strict', 'open'] } } },
    sequences: [{ ...card.sequences[0], context: { printing: 'strict' } }],
  }
  const unknown = save({ right: 'done' })
  assert.deepEqual(picks(guarded, unknown, 'awards'), [])
  const open = save({ right: 'done', 'history:printing': 'open' })
  assert.equal(picks(guarded, open, 'awards')[0].id, 'left')
  const strict = save({ right: 'done', 'history:printing': 'strict' })
  assert.deepEqual(picks(guarded, strict, 'awards'), [])
  const either = {
    ...card,
    sequences: [
      ['left', 'right'],
      ['right', 'left'],
    ].map((events) => ({ events, grants: ['star'], reason: 'Either order.' })),
  }
  assert.deepEqual(
    picks(either, unknown, 'awards').map((x) => x.id),
    ['left'],
  )
  assert.equal(resolveProgress(either, save({ left: 'done', right: 'done' })).known.has('star'), true)
})

test('order review appears only for a new gap and a receipt immediately settles it', async () => {
  const { planningImpact, orderHint } = await import('../src/planner.js')
  const game = {
    ...card,
    steps: [...card.steps, step('report'), step('coupon')],
    rules: [{ from: ['coupon'], target: 'right', reason: 'The coupon requires a right stamp.' }],
  }
  const edit = examine(game, {}, { coupon: 'done' }, 4)
  assert.deepEqual(edit.effects.order, ['star'])
  assert.deepEqual(edit.effects.gained, ['right'])
  assert.deepEqual(planningImpact(projectGuide(game, {}), {}, 'coupon').effects.order, ['star'])
  assert.equal(
    picks(game, {}, 'everything').some((s) => s.id === 'coupon'),
    false,
  )
  const unrelated = examine(game, edit.next, { report: 'done' }, 5)
  assert.equal(unrelated.needsReview, false)
  assert.equal(unrelated.effects.order, undefined)
  const verify = (state) => {
    const progress = resolveProgress(game, state)
    return orderHint(projectGuide(game, state), progress, checklist(game, progress.known, 'awards'))?.status
  }
  assert.equal(verify(unrelated.next), 'verify')
  const settled = examine(game, unrelated.next, { star: 'done' }, 6)
  assert.equal(settled.effects.order, undefined)
  assert.deepEqual(settled.effects.gained, ['left'])
  assert.equal(verify(settled.next), undefined)
  const restored = examine(game, settled.next, { star: 'todo' }, 7)
  assert.equal(restored.effects.order, undefined)
  assert.equal(verify(restored.next), 'verify')
  assert.equal(restored.next.coupon.status, 'done')
  const sameBatch = examine(game, {}, { left: 'done', right: 'done' }, 8)
  assert.equal(sameBatch.needsReview, false)
  assert.equal(verify(sameBatch.next), 'verify')
})
test('a required order with no public route endpoints never invents an action or reveals an internal ID', () => {
  const game = {
    ...card,
    facts: ['private'],
    awards: [{ id: 'star', title: 'Mark' }],
    sequences: [
      { events: ['private', 'right'], grants: ['star'], provenBy: ['star'], reason: 'A hidden trigger.' },
    ],
  }
  assert.deepEqual(picks(game, {}, 'awards'), [])
  const edit = examine(game, {}, { star: 'done' }, 1)
  assert.deepEqual(edit.effects.gained, ['right'])
  assert.ok(!resolveProgress(game, edit.next).known.has('private'))
  assert.equal(fieldReport(game, {}, 'awards').look('star').action, null)
})

test('each saved tracker uses its own edition and terms even with no awards', async () => {
  const { trackerDisplay } = await import('../src/scope.js')
  const guide = {
    platforms: [
      { id: 'cabinet', label: 'Arcade', award: 'Stars' },
      { id: 'home', label: 'Living room', award: 'Stamps' },
    ],
    runLabels: { cup: 'Cup', week: 'Weekly contest' },
  }
  const first = { id: 'main', name: 'Original playthrough', mode: 'campaign', platform: 'cabinet' }
  const other = { id: 'old', name: 'Original playthrough', mode: 'week', platform: 'home' }
  assert.deepEqual(trackerDisplay(first, guide), {
    name: 'Original tracker',
    kind: 'Tracker',
    platform: 'Arcade',
    award: 'Stars',
  })
  assert.deepEqual(trackerDisplay(other, guide), {
    name: other.name,
    kind: 'Weekly contest',
    platform: 'Living room',
    award: 'Stamps',
  })
  const blank = { ...first, mode: 'toString', platform: null }
  assert.equal(trackerDisplay(blank, guide).platform, 'Platform not set')
  assert.equal(trackerDisplay(blank, guide).kind, 'Tracker')
  assert.equal(trackerDisplay(blank, guide).award, 'Awards')
  assert.equal(trackerDisplay(first, {}).platform, null)
  const solo = { ...guide, platforms: guide.platforms.slice(0, 1), awards: [] }
  assert.equal(trackerDisplay(blank, solo).platform, 'Arcade')
  assert.equal(trackerDisplay(blank, { ...solo, shareAwards: true }).platform, 'Platform not set')
  assert.equal(trackerDisplay(other, solo).platform, 'Earlier platform')
  assert.equal(trackerDisplay({ ...blank, earlierPlatform: true }, solo).platform, 'Earlier platform')
  assert.equal(trackerDisplay({ ...blank, earlierPlatform: true }, solo).award, 'Awards')
  assert.equal(blank.platform, null)
})

test('a history copy carries its supported type without giving special meaning to a branch ID', async () => {
  const { trackerMode } = await import('../src/scope.js')
  const types = { season: 'Season', branch: 'Tree study', world: 'World' }
  assert.equal(trackerMode(types, { mode: 'world' }), 'world')
  assert.equal(trackerMode(types, { mode: 'branch' }), 'branch')
  assert.equal(trackerMode(types, { mode: 'retired' }), 'season')
  assert.equal(trackerMode(types, { mode: 'constructor' }), 'season')
  assert.equal(trackerMode(types), 'season')
})
