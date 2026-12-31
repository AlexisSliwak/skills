import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateCatalog, testEntry, testSetup } from '../server/catalog.js'
import { cueFor } from '../src/planner.js'
import { protectCatalog } from '../src/spoilers.js'
import { checkStrategies, checkWalkthroughs, verifyGame } from '../ops/check-catalog.mjs'

const step = (id, overrides) => ({
  id,
  title: id,
  description: 'Place this tile in its socket.',
  safe: { display: 'open', finish: 'The rim turns green.' },
  ...overrides,
})
const board = (overrides) => ({
  title: 'Board',
  scope: { kind: 'finite', label: 'Complete tray', detail: 'The three sockets.' },
  steps: ['x', 'y', 'z'].map((k) => step(k)),
  ...overrides,
})
const reason = 'Board rules.'
const moves = ['x', 'y']
const axis = { values: ['left', 'right'] }
const cutoff = { until: 'z', landmark: 'Before closing', recovery: 'Start a new board.' }

test('a missing mechanic may be omitted but an invalid declaration cannot silently disable it', () => {
  const empty = board({
    awards: [],
    facts: [],
    goals: [],
    settings: [],
    decisions: [],
    platforms: [],
    variants: [],
    metrics: [],
    rules: [],
    constraints: [],
    sequences: [],
    exclusive: [],
    discoveryGroups: [],
    context: { axes: {}, evidence: [], exclude: [] },
  })
  assert.ok(validateCatalog(empty))
  for (const [field, value] of Object.entries({
    awards: false,
    fixture: 'false',
    rules: '',
    constraints: null,
    facts: null,
    metrics: 0,
    exclusive: '',
    resources: [],
    context: { evidence: '' },
    safeReasons: 'Anything goes',
    routeLabel: { en: 'Moves' },
    extraLabel: true,
    worldGoal: { label: 4 },
    defaultGoal: '',
    runLabels: false,
  })) {
    assert.throws(() => validateCatalog(board({ [field]: value })), /invalid|expected|unknown/i, field)
  }
  for (const bad of [
    { adapt: false },
    { grants: '' },
    { path: 0 },
    { platforms: false },
    { counts: ['one'] },
    { counts: { world: true } },
    { counts: { medals: false } },
    { counts: { medals: 0 } },
    { window: { ...cutoff, type: {}, priority: '' } },
    { window: { ...cutoff, stops: '' } },
    { window: { ...cutoff, reached: [] } },
    { window: { ...cutoff, passes: ['a', 'b'] } },
  ]) {
    assert.throws(
      () => validateCatalog(board({ steps: [step('x', bad), step('z')] })),
      /invalid|unknown|counter/i,
      JSON.stringify(bad),
    )
  }
})

test('incomplete scope needs a real date and explanations, independent of title or alphabet', () => {
  const partial = { kind: 'partial', label: '発表分', detail: '第三版の公表分のみ。', asOf: '2024-02-29' }
  assert.ok(validateCatalog(board({ title: 'TODO', scope: partial })))
  assert.ok(
    validateCatalog(board({ scope: { kind: 'bounded', label: 'One hand', detail: 'A repeatable round.' } })),
  )
  for (const change of [
    { asOf: undefined },
    { asOf: '2025-02-29' },
    { asOf: '0000-12-20' },
    { label: '１００％' },
    { detail: ' TODO ' },
  ])
    assert.throws(() => validateCatalog(board({ scope: { ...partial, ...change } })), /scope|date|bounded/i)
  for (const placeholder of ['TBD', 'TODO:', ' … '])
    assert.throws(
      () => validateCatalog(board({ rules: [{ from: ['x'], target: 'z', reason: placeholder }] })),
      /reason/i,
    )
})

test('award checks accept support but reject step mechanics, including edition overrides', () => {
  const prize = { id: '賞', title: 'Award', safe: step('a').safe }
  assert.ok(validateCatalog(board({ awards: [{ ...prize, support: ['x'], hold: 'Check the next event.' }] })))
  for (const [field, value] of Object.entries({
    ranks: { base: 0, costs: [[1, 'One stamp']], recipes: { 1: [['x', 1]] } },
    method: { site: 'x', after: 'y', place: 'Desk', detail: 'Collect the issued slip.' },
    portable: true,
    manual: true,
    extra: true,
    accessCount: { from: ['x', 'y', 'z'], minimum: 2 },
    world: true,
    worldSupport: true,
    counts: { seals: 'One' },
    minutes: 0.25,
    spend: [['x', 2]],
    payout: [['y', 2]],
    upgrade: { item: 'y', rank: 1 },
    window: cutoff,
    consequence: { title: 'End', action: 'Look', cue: 'Stop', effect: 'Exit' },
  })) {
    const { game } = variantBoard(1)
    const invalid = { message: 'Step field ' + field + ' on award ' + prize.id }
    game.awards = [{ ...prize, [field]: value }]
    assert.throws(() => validateCatalog(game), invalid)
    game.awards = [{ ...prize, adapt: { [field]: { by: 'key0', cases: { on: value, off: null } } } }]
    assert.throws(() => validateCatalog(game), invalid)
  }
})

test('a walkthrough checks each eligible name and the confirmed count after a correction', () => {
  const choices = ['x', 'y', 'z']
  const game = board({
    platforms: [
      { id: 'full', label: 'Full' },
      { id: 'small', label: 'Small' },
    ],
    steps: [
      step('x'),
      step('y'),
      step('z', { platforms: ['full'] }),
      step('claim', { accessCount: { from: choices, minimum: 2 } }),
    ],
  })
  assert.ok(validateCatalog(game))
  const expected = (confirmed) => ({ claim: { choices: ['y', 'x'], minimum: 2, confirmed } })
  const run = (prediction) =>
    checkWalkthroughs(game, [
      {
        name: 'Two stamps on the smaller card',
        goal: 'everything',
        checkpoints: [
          { set: { 'ctx-platform': 'small' }, count: [0, 3], accessCounts: { ...expected(0), x: null } },
          { set: { x: 'done', y: 'done' }, next: 'claim', accessCounts: expected(2) },
          { set: { x: 'todo' }, count: [1, 3], next: 'x', accessCounts: prediction },
        ],
      },
    ])
  assert.equal(run(expected(1)), 3)
  for (const change of [
    { minimum: 1 },
    { confirmed: 0 },
    { choices: ['x', 'z'] },
    { choices: ['y', 'y'] },
    { choices },
    { choices: false },
    { ignored: true },
  ])
    assert.throws(() => run({ claim: { ...expected(1).claim, ...change } }), /access count/i)
  for (const invalid of [null, {}, { absent: null }, { z: null }, { claim: null }])
    assert.throws(() => run(invalid), /access count/i)
})

test('collection IDs may overlap across families without accepting mistaken references', () => {
  const shelf = { key: '種', mode: 'garden', ids: ['x', 'y'] }
  const validate = (...discoveryGroups) => validateCatalog(board({ discoveryGroups }))
  assert.ok(validate(shelf, { ...shelf, key: 'garden', ids: ['y', 'z'] }))
  for (const change of [
    { ids: ['y', 'y'] },
    { ids: ['Y'] },
    { ids: 'xy' },
    { mode: '' },
    { labell: 'Seeds' },
  ])
    assert.throws(() => validate({ ...shelf, ...change }), /group|family|collection/i)
  assert.throws(() => validate(shelf, shelf), /duplicate/i)
})

test('a rank projection must describe the exact prices it exposes', () => {
  const ranks = { base: 0, costs: [[1, 'One token']], recipes: { 1: [['y', 1]] } }
  for (const replacement of [
    { costs: [[1, 'One token', 'ignored']] },
    { recipes: { ...ranks.recipes, 2: [['x', 1]] } },
    { recipes: { 1: [['x', 1]] } },
    { recipes: { 1: [['y', 0]] } },
    { recipes: { 1: [['y', null]] } },
  ]) {
    const { game } = variantBoard(1)
    game.steps[0].adapt = { ranks: { by: 'key0', cases: { on: ranks, off: { ...ranks, ...replacement } } } }
    assert.throws(() => validateCatalog(game), /ranks|price|ingredient/i)
  }
})

test('fields from other adapters cannot imply an implemented counter, ordering or repeat rule', () => {
  const rank = { base: 1, costs: [[2, 'One tile']], recipes: { 2: [['y', 1]] } }
  const pack = (change) => board({ steps: [step('x', change), step('y')] })
  for (const change of [
    { counter: { goal: 99, sources: ['y'], consecutive: true, reset: 'dry-feed' } },
    { counter: { goal: 2 } },
    { before: ['y'] },
    { after: 'y' },
    { related: 'y' },
    { replay: 'y' },
    { checklist: ['y'] },
    { options: ['y'] },
    { ranks: { ...rank, requires: { y: 2 } } },
    { ranks: { ...rank, upgrade: 'y' } },
    { ranks: { ...rank, previous: 'y' } },
  ]) {
    assert.throws(() => validateCatalog(pack(change)), /unsupported field/i)
    assert.ok(validateCatalog(pack({ metadata: change })))
  }
  assert.ok(validateCatalog(pack({ access: ['y'], ranks: rank })))
})

test('an all-active list and a fixed threshold can differ on a smaller edition', () => {
  const game = board({
    steps: [step('x'), step('y', { platforms: ['full'] })],
    platforms: [
      { id: 'full', label: 'Complete' },
      { id: 'lite', label: 'Compact' },
    ],
    goals: [
      { id: 'both', label: 'Both marks', detail: 'Requires the full edition.', targets: moves, minimum: 2 },
    ],
  })
  assert.ok(validateCatalog(game))
  const duplicate = structuredClone(game)
  delete duplicate.goals[0].minimum
  assert.throws(() => validateCatalog(duplicate), /duplicate finish/i)
  delete duplicate.steps[1].platforms
  duplicate.goals[0].minimum = 2
  assert.throws(() => validateCatalog(duplicate), /duplicate finish/i)
})

test('smoke checks honor the selected edition and actual observed history', () => {
  const game = board({
    steps: [
      step('retired', { outside: true }),
      step('秋', { platforms: ['a'] }),
      step('春', { platforms: ['b'] }),
    ],
    platforms: [
      { id: 'a', label: 'First' },
      { id: 'b', label: 'Second' },
    ],
    context: {
      axes: {
        print: { values: ['1', '2'], key: 'history:印刷', label: 'Printing', labels: { 1: 'Old', 2: 'New' } },
      },
    },
    testSetup: { 'ctx-platform': 'b', 'history:印刷': '1' },
  })
  assert.equal(testEntry(game), '春')
  assert.deepEqual(testSetup(game), game.testSetup)
  assert.equal(testEntry({ ...game, testSetup: undefined }), '秋')
  for (const testEntry of ['', 'missing'])
    assert.throws(() => validateCatalog({ ...game, testEntry }), /testEntry/i)
  for (const testSetupValue of [null, { 'history:印刷': '3' }, { 秋: 'done' }])
    assert.throws(() => testSetup({ ...game, testSetup: testSetupValue, testEntry: '春' }), /testSetup/i)
})

test('numeric exit IDs and JSON key order cannot reorder real visits or their safe cues', () => {
  const trip = (visitOrder) =>
    board({
      steps: [
        step('visit', {
          window: {
            until: '2',
            landmark: 'Final stop',
            recovery: 'Check the log.',
            passes: { 2: 'After arrival', 10: 'Before departure' },
            visitOrder,
          },
          safe: {
            display: 'open',
            finish: 'An entry appears.',
            passes: { 10: 'Safe first stop', 2: 'Safe final stop' },
          },
        }),
        step('2'),
        step('10'),
      ],
    })
  for (const bad of [undefined, ['2', '10'], ['10', '10', '2'], ['10', 'unknown', '2'], ['2']])
    assert.throws(() => validateCatalog(trip(bad)), /visitOrder|window/i)
  const game = trip(['10', '2'])
  validateCatalog(game)
  const at = (s, seen = []) => cueFor(s, new Set(seen))
  assert.equal(at(game.steps[0]), 'Before departure')
  assert.equal(at(game.steps[0], ['10']), 'After arrival')
  for (const mode of ['strict', 'guided']) {
    const [visit] = protectCatalog(game, {}, { mode, kept: [] }).guide.steps
    assert.equal(at(visit), 'Safe first stop')
    assert.equal(at(visit, ['10']), 'Safe final stop')
  }
})

test('a supported timing tip cannot silently acquire a claim of a hard cutoff', () => {
  const e = (w) =>
    board({
      steps: [
        step('visit', {
          window: { until: 'end', recovery: 'Look by the gate.', landmark: 'Before ringing the bell', ...w },
        }),
        step('end'),
      ],
    })
  validateCatalog(e({ advisory: true }))
  for (const change of [
    { advisory: 'yes' },
    { advisory: true, priority: 'critical', impact: 'Lost.', when: 'At noon' },
  ])
    assert.throws(() => validateCatalog(e(change)), /advisory|window/i)
})

test('a played move must be the advertised action, while catch-up may be in any order', () => {
  const walk = (steps, game = board()) =>
    verifyGame(game, {
      components: [],
      decisions: [],
      walkthroughs: [{ name: 'Tap the primary button', goal: 'everything', checkpoints: steps }],
    })
  const start = { next: 'x', count: [0, 3] }
  const first = { play: 'x', count: [1, 3], next: 'y' }
  const second = { play: 'y', count: [2, 3], next: 'z' }
  assert.equal(walk([start, first, second]).played, 2)
  assert.equal(walk([start, { set: { z: 'done' }, next: 'x' }]).played, 0)
  assert.throws(() => walk([start, { play: 'z', next: 'x' }]), /primary action/)
  assert.throws(() => walk([start, { ...first, set: { x: 'done' } }]), /primary action/)
  assert.throws(() => walk([{ count: [0, 3] }, first]), /primary action/)
  assert.throws(() => walk([start, { ...first, toward: 'z' }]), /destination/)
  assert.throws(() => walk([start, { play: 'x' }]), /prediction/)
  const game = board({
    awards: [{ id: 'badge', title: 'Badge', safe: { display: 'open', finish: 'Printed badge' } }],
    constraints: [{ when: 'badge', members: moves, min: 1, reason }],
  })
  assert.throws(
    () =>
      walk(
        [
          { set: { badge: 'done', z: 'done' }, next: 'x', count: [3, 4] },
          { play: 'x', next: 'y' },
        ],
        game,
      ),
    /verification/,
  )
})

test('release requires a genuine primary play across routes, from a fresh record when offered', () => {
  const game = board({ steps: moves.map((id) => step(id)) })
  const check = (walkthroughs, release = true) =>
    verifyGame(game, { components: [], decisions: [], walkthroughs }, { release })
  const returning = {
    name: 'Finish a partly filled tray',
    goal: 'everything',
    checkpoints: [
      { set: { x: 'done' }, next: 'y', count: [1, 2] },
      { play: 'y', next: null, count: [2, 2], finished: true },
      { set: { y: 'todo' }, next: 'y', count: [1, 2], finished: false },
    ],
  }
  const start = { next: 'x', count: [0, 2] }
  const fresh = {
    name: 'Place the first tile',
    goal: 'everything',
    checkpoints: [start, { play: 'x', next: 'y', count: [1, 2] }],
  }
  assert.equal(check([returning], false).openPlay, 'fresh')
  assert.throws(() => check([returning]), /primary play.*fresh/i)
  for (const walks of [
    [returning, fresh],
    [fresh, returning],
  ]) {
    const result = check(walks)
    assert.equal(result.openPlay, null)
    assert.equal(result.played, 2)
  }
  // Undoing a previous receipt is a correction, even at an empty tray.
  const corrected = structuredClone(fresh)
  corrected.checkpoints.unshift(
    { set: { y: 'done' }, next: 'x', count: [1, 2] },
    { set: { y: 'todo' }, ...start },
  )
  assert.throws(() => check([returning, corrected]), /primary play.*fresh/i)
})

test('setup can expose a fresh primary action without awarding progress', () => {
  const game = board({
    platforms: ['desk', 'pad'].map((id) => ({ id, label: id })),
    steps: [step('x', { platforms: ['desk'] })],
  })
  const checkpoints = [
    { next: null, pending: true },
    { set: { 'ctx-platform': 'desk' }, next: 'x', count: [0, 1] },
    { play: 'x', next: null, count: [1, 1], finished: true },
    { set: { x: 'todo' }, next: 'x', count: [0, 1], finished: false },
  ]
  const walkthroughs = [{ name: 'Select edition', goal: 'everything', checkpoints }]
  const check = () => verifyGame(game, { components: [], decisions: [], walkthroughs }, { release: true })
  assert.equal(check().played, 1)
  checkpoints[2] = { set: { x: 'done' }, next: null, count: [1, 1], finished: true }
  assert.throws(check, /primary play.*fresh/i)
})

test('the release checks a delayed primary offer after an earlier receipt', () => {
  const game = board({
    steps: [step('x', { hold: 'Check an older receipt.' }), step('y', { access: ['x'] })],
  })
  const checkpoints = [
    { next: null, count: [0, 2] },
    { set: { x: 'done' }, next: 'y', count: [1, 2] },
    { play: 'y', next: null, count: [2, 2], finished: true },
    { set: { y: 'todo' }, next: 'y', count: [1, 2], finished: false },
  ]
  const walkthroughs = [{ name: 'After a delayed receipt', goal: 'everything', checkpoints }]
  const check = (release = true) =>
    verifyGame(game, { components: [], decisions: [], walkthroughs }, { release })
  assert.equal(check().played, 1)
  checkpoints[2] = { set: { y: 'done' }, next: null, count: [2, 2], finished: true }
  assert.equal(check(false).openPlay, 'primary')
  assert.throws(() => check(), /primary play/i)
})

test('record-only goals and verification alone need no invented play', () => {
  function release(game, goal, checkpoints) {
    const walkthroughs = [{ name: 'Read stamps', goal, checkpoints }]
    const result = verifyGame(game, { components: [], decisions: [], walkthroughs }, { release: true })
    assert.equal(result.played, 0)
    assert.equal(result.openPlay, null)
  }
  release(board({ steps: [], awards: [step('z')] }), 'awards', [
    { next: null, count: [0, 1] },
    { set: { z: 'done' }, next: null, count: [1, 1], finished: true },
    { set: { z: 'todo' }, next: null, count: [0, 1], finished: false },
  ])
  const game = board({
    steps: [
      ...moves.map((id) => step(id, { access: ['z'] })),
      step('z', { hold: 'Read yesterday’s stamp.' }),
    ],
    constraints: [{ when: 'z', members: moves, min: 1, reason }],
  })
  release(game, 'everything', [
    { next: null, count: [0, 3] },
    { set: { z: 'done' }, next: 'x', verifyCredit: true, count: [2, 3] },
    { set: { x: 'done', y: 'done' }, next: null, count: [3, 3], finished: true },
    { set: { x: 'todo', y: 'todo' }, next: 'x', verifyCredit: true, count: [2, 3], finished: false },
  ])
})

test('choosing a side and committing to it are deliberate actions, never routine plays', () => {
  const choice = {
    id: 'press',
    label: 'Side',
    title: 'Choose one side',
    description: 'Printing one side seals the other.',
    safe: 'Choose one side.',
    criteria: [{ key: 'ink', label: 'Ink', min: 1, max: 2, direction: 'min', weight: 1 }],
    options: moves.map((id, i) => ({ id, detail: 'Print here.', safe: 'Pick one.', values: { ink: i + 1 } })),
  }
  const game = board({
    steps: moves.map((id) => step(id, { manual: true })),
    exclusive: [moves],
    decisions: [choice],
  })
  const decisions = [{ id: 'press', options: moves, criteria: { ink: [1, 2, 'min'] } }]
  const checkpoints = [
    { next: null, decision: 'press', count: [0, 1] },
    { set: { 'ctx-plan:press': 'x' }, next: 'x', count: [0, 1] },
    { set: { x: 'done' }, next: null, count: [1, 1], finished: true },
    { set: { x: 'todo' }, next: 'x', count: [0, 1], finished: false },
  ]
  const walkthroughs = [{ name: 'Choose a side', goal: 'everything', checkpoints }]
  const check = () => verifyGame(game, { components: [], decisions, walkthroughs }, { release: true })
  assert.equal(check().played, 0)
  checkpoints[2] = { play: 'x', next: null, count: [1, 1], finished: true }
  assert.throws(check, /deliberate commitment/)
})

test('each hidden history must fit its public receipt even when the aggregate checks and floors match', () => {
  const game = board({
    goals: [{ id: 'one', label: 'One tile', detail: 'Either tile.', targets: moves, minimum: 1 }],
    constraints: [{ when: 'z', members: moves, min: 1, max: 1, reason }],
  })
  const spec = {
    name: 'Read a receipt for exactly one tile',
    basis: reason,
    goal: 'one',
    expected: 0,
    start: ['left', 'right'],
    views: { receipt: [{ z: 'done' }] },
    states: {
      left: { see: 'receipt', won: true, real: ['x'] },
      right: { see: 'receipt', won: true, real: ['y'] },
    },
    projection: { facts: moves, creditSets: [moves] },
  }
  const check = () => checkStrategies(game, [spec])
  assert.equal(check()[0].worst, 0)
  spec.start.push('extra')
  spec.states.extra = { see: 'receipt', won: true, real: ['x', 'y'] }
  assert.throws(check, /Impossible projected history.*extra/)
  // There is no guaranteed name, yet excluding both together is impossible.
  spec.projection.creditSets = []
  spec.states.extra.real = []
  assert.throws(check, /Impossible projected history.*extra/)
  const pool = { ...game, constraints: [{ ...game.constraints[0], symmetric: true }] }
  assert.throws(() => checkStrategies(pool, [spec]), /Impossible projected history.*extra/)
  // An unprojected tile remains possible, even in a row with no named tile.
  spec.projection.facts = ['x']
  spec.states.right.real = []
  assert.equal(check()[0].worst, 0)
})

test('unchosen branches must also admit the exact projected facts, even with no supplied view', () => {
  const game = board({
    exclusive: [moves],
    platforms: ['desk', 'pad'].map((id) => ({ id, label: id })),
    steps: [step('x', { platforms: ['desk'] }), step('y'), step('z')],
    goals: [{ id: 'finish', label: 'Last tile', detail: 'Only z.', targets: ['z'] }],
  })
  const spec = {
    name: 'Go straight to the last tile',
    basis: reason,
    goal: 'finish',
    start: ['s'],
    expected: 1,
    views: { start: [], done: [{ z: 'done' }] },
    states: {
      s: { see: 'start', real: [], moves: { z: ['f'], detour: ['b'] } },
      f: { see: 'done', won: true, real: ['z'] },
      b: { see: 'unseen', real: ['x'] },
    },
    projection: { facts: ['x', 'y', 'z'] },
  }
  const check = () => checkStrategies(game, [spec])
  assert.equal(check()[0].worst, 1)
  spec.states.b.real = ['x', 'y']
  assert.throws(check, /Impossible projected history.*unseen/)
  spec.states.b.real = ['x']
  spec.views.unseen = [{ z: 'done' }, { x: 'done' }]
  assert.throws(check, /Impossible projected history.*unseen/)
  spec.views.unseen = [{ 'ctx-platform': 'pad' }]
  assert.throws(check, /Impossible projected history.*unseen/)
  spec.views.unseen = [{ 'ctx-platform': 'desk' }]
  assert.equal(check()[0].worst, 1)
})

test('shipping requires each focus to end and reopen in a verified journey', () => {
  const game = board({ goals: [{ id: 'first', label: 'First tile', detail: 'Just x', targets: ['x'] }] })
  const finish = (goal, ids) => ({
    name: goal,
    goal,
    checkpoints: [
      { next: 'x', count: [0, ids.length] },
      {
        set: Object.fromEntries(ids.map((id) => [id, 'done'])),
        count: [ids.length, ids.length],
        next: null,
        finished: true,
      },
      { set: { x: 'todo' }, count: [ids.length - 1, ids.length], next: 'x', finished: false },
    ],
  })
  const complete = finish('everything', ['x', 'y', 'z'])
  const first = finish('first', ['x'])
  const check = (walkthroughs, release = true) =>
    verifyGame(game, { components: [], decisions: [], walkthroughs }, { release })
  assert.deepEqual(check([complete, first], false).openRehearsals, [])
  assert.throws(() => check([complete, first]), /primary play.*fresh/i)
  const played = structuredClone(first)
  played.name = 'Fill the first socket'
  played.checkpoints[1] = { play: 'x', count: [1, 1], next: null, finished: true }
  assert.deepEqual(check([complete, played]).openRehearsals, [])
  assert.deepEqual(check([complete], false).openRehearsals, ['first'])
  assert.throws(() => check([complete]), /rehearsal.*first/i)
  for (const missing of [0, 1, 2]) {
    const partial = { ...first, checkpoints: first.checkpoints.filter((_, i) => i !== missing) }
    assert.throws(() => check([complete, partial]))
  }
  const falseStart = structuredClone(first)
  delete falseStart.checkpoints[0].count
  assert.throws(() => check([complete, falseStart]), /rehearsal/i)
  const wrongCount = structuredClone(first)
  wrongCount.checkpoints[0].ceiling = 0
  assert.throws(() => check([complete, wrongCount]), /ceiling/)
  const silentFinish = structuredClone(first)
  silentFinish.checkpoints.splice(1, 0, { set: { x: 'done' }, known: ['x'] })
  silentFinish.checkpoints[2].set = { y: 'later' }
  assert.throws(() => check([complete, silentFinish]), /rehearsal/i)
  const silentReversal = structuredClone(first)
  silentReversal.checkpoints.splice(2, 0, { set: { x: 'todo' }, unknown: ['x'] })
  assert.throws(() => check([complete, silentReversal]), /rehearsal/i)
  assert.throws(() => check([complete, { ...first, variant: 'restricted' }]), /walkthrough field/i)
  assert.throws(
    () =>
      verifyGame(
        { ...game, fixture: true },
        {
          components: [],
          decisions: [],
          walkthroughs: [complete, first],
        },
        { release: true },
      ),
    /calibration/,
  )
})

test('a proven shared limit needs a refused attempt in place of a fabricated complete run', () => {
  const game = board({ constraints: [{ members: ['x', 'y', 'z'], max: 2, reason: 'Two seats total.' }] })
  const checkpoints = [
    { next: 'x', count: [0, 3], ceiling: 2, pending: false, finished: false },
    { play: 'x', count: [1, 3], next: 'y', finished: false },
    { play: 'y', count: [2, 3], next: null, finished: false },
    {
      set: { z: 'done' },
      count: [2, 3],
      next: null,
      ceiling: 2,
      blocked: true,
      finished: false,
      known: ['x', 'y'],
      unknown: ['z'],
    },
  ]
  const check = () =>
    verifyGame(
      game,
      {
        components: [],
        decisions: [],
        walkthroughs: [{ name: 'Cannot take three seats', goal: 'everything', checkpoints }],
      },
      { release: true },
    )
  assert.deepEqual(check().openRehearsals, [])
  checkpoints.pop()
  assert.throws(check, /rehearsal/)
})

test('a verified historical rule alone can change an unnamed credit without adding a named member', () => {
  const game = board({
    goals: [{ id: 'one', label: 'Claim any tile', detail: 'x or y', targets: ['x', 'y'], minimum: 1 }],
    context: {
      axes: {
        season: {
          key: 'history:season',
          label: 'Season',
          values: ['new', 'old'],
          labels: { new: 'Current', old: 'Prior' },
        },
      },
    },
    constraints: [{ members: ['x', 'y'], min: 1, when: 'z', context: { season: 'new' }, reason }],
  })
  const checkpoints = [
    { set: { z: 'done' }, count: [0, 1], next: 'x', unknown: ['x', 'y'] },
    { set: { 'history:season': 'new' }, count: [1, 1], next: null, finished: true, unnamed: 1, gained: [] },
    { set: { 'history:season': 'todo' }, count: [0, 1], next: 'x', finished: false, lost: [] },
  ]
  const result = verifyGame(game, {
    components: [],
    decisions: [],
    walkthroughs: [{ name: 'One by policy', goal: 'one', checkpoints }],
  })
  assert.deepEqual(result.openRehearsals, ['everything'])
  const platformGame = {
    ...game,
    context: { axes: { season: { values: ['new', 'old'], key: 'ctx-platform' } } },
    platforms: [
      { id: 'new', label: 'Current' },
      { id: 'old', label: 'Prior' },
    ],
  }
  const edition = structuredClone(checkpoints)
  edition[1].set = { 'ctx-platform': 'new' }
  edition[2].set = { 'ctx-platform': 'old' }
  assert.deepEqual(
    verifyGame(platformGame, {
      components: [],
      decisions: [],
      walkthroughs: [{ name: 'One by platform', goal: 'one', checkpoints: edition }],
    }).openRehearsals,
    ['everything'],
  )
})

test('a receipt can witness an earlier departure without claiming the cutoff or the visit', () => {
  const game = board({
    steps: [step('x', { window: { ...cutoff, reached: { z: ['印'] } } }), step('z')],
    awards: [step('印')],
  })
  const unknown = ['x', 'z']
  assert.equal(
    verifyGame(game, {
      components: [],
      decisions: [],
      walkthroughs: [
        {
          name: 'Stamped at departure',
          goal: 'everything',
          checkpoints: [
            { count: [0, 3], next: 'x' },
            { set: { 印: 'done' }, unknown, warnings: { closing: ['x'] }, review: true },
            { set: { 印: 'todo' }, unknown, warnings: { reopening: ['x'] }, review: false, next: 'x' },
          ],
        },
      ],
    }).checkpoints,
    3,
  )
})

const editions = ['full', 'basic'].map((id) => ({ id, label: id }))

test('every checkpoint needs an available focus after the effective platform edit', () => {
  const game = board({
    platforms: editions,
    steps: [step('x')],
    awards: [step('z', { platforms: ['full'] })],
  })
  const full = { set: { 'ctx-platform': 'full' }, count: [0, 1], next: null }
  const empty = {
    set: { 'ctx-platform': 'basic' },
    count: [0, 0],
    next: null,
    pending: false,
    finished: false,
  }
  const walkthroughs = [
    {
      name: 'Plain edition',
      goal: 'everything',
      checkpoints: [
        { set: { 'ctx-platform': 'basic' }, count: [0, 1], next: 'x' },
        { play: 'x', count: [1, 1], next: null, finished: true },
        { set: { x: 'todo' }, count: [0, 1], next: 'x', finished: false },
      ],
    },
    {
      name: 'Full edition',
      goal: 'awards',
      checkpoints: [
        { count: [0, 0], next: null, pending: true },
        full,
        { set: { z: 'done' }, count: [1, 1], next: null, finished: true },
        { set: { 'ctx-platform': 'basic' }, count: [1, 1], next: null, blocked: true },
        { set: { z: 'todo' }, count: [0, 1], next: null, finished: false },
      ],
    },
  ]
  const check = (release) => verifyGame(game, { components: [], decisions: [], walkthroughs }, { release })
  assert.deepEqual(check(true).openRehearsals, [])
  // The extra route matches every raw count, but the menu drops awards on basic.
  walkthroughs.push({ name: 'Remove awards', goal: 'awards', checkpoints: [full, empty, full] })
  for (const release of [false, true])
    assert.throws(() => check(release), /Unavailable goal.*awards.*Remove awards · 2.*basic.*everything/)
})

test('empty and pending rosters follow the same focus choices as the player', () => {
  const limited = step('x', { platforms: ['full'] })
  const game = board({
    platforms: editions,
    steps: [limited, step('y', { platforms: ['full'] })],
    goals: [{ id: 'bonus', label: 'Bonus', detail: 'Full edition only.', targets: ['x'] }],
  })
  const pending = { count: [0, 0], next: null, pending: true, finished: false }
  const full = { set: { 'ctx-platform': 'full' }, count: [0, 1], next: 'x', pending: false }
  const basic = {
    set: { 'ctx-platform': 'basic' },
    count: [0, 0],
    next: null,
    pending: false,
    finished: false,
  }
  const check = (guide, goal, checkpoints) =>
    verifyGame(guide, {
      components: [],
      decisions: [],
      walkthroughs: [{ name: 'Edition menu', goal, checkpoints }],
    })
  assert.equal(check(game, 'bonus', [pending, full]).checkpoints, 2)
  assert.throws(
    () => check(game, 'bonus', [full, basic]),
    /Unavailable goal.*bonus.*Edition menu · 2.*basic.*everything/,
  )
  assert.equal(check(game, 'everything', [pending, { ...full, count: [0, 2] }, basic]).checkpoints, 3)
  const awards = board({ platforms: editions, steps: [], awards: [limited] })
  assert.equal(check(awards, 'awards', [pending, { ...full, next: null }, basic]).checkpoints, 3)
})

test('the real queue must still offer a retry when a failed attempt leaves the receipt unchanged', () => {
  const game = board({ steps: [step('x'), step('y', { access: ['x'] })] })
  const spec = {
    name: 'Last socket',
    basis: 'The tile may bounce out. Try again without resetting the board.',
    goal: 'everything',
    expected: 'conditional',
    start: ['s'],
    states: { s: { see: 'ready', moves: { y: ['s', 'end'] } }, end: { see: 'lit', won: true } },
    views: { ready: [{ x: 'done' }], lit: [{ x: 'done' }, { y: 'done' }] },
  }
  assert.equal(checkStrategies(game, [spec])[0].followed, 2)
  game.steps[1].hold = 'A mistaken permanent hold.'
  assert.throws(() => checkStrategies(game, [spec]), /retry.*stops.*Last socket.*ready/i)
})

test('a strategy cannot infer advice from an unavailable focus in a public observation', () => {
  const game = board({
    platforms: editions,
    steps: [step('x')],
    awards: [step('z', { platforms: ['full'] })],
  })
  const spec = {
    name: 'Read plaque',
    basis: reason,
    goal: 'awards',
    start: ['s'],
    views: { plain: [{ 'ctx-platform': 'basic' }] },
    states: { s: { see: 'plain' } },
    expected: 'no-policy',
  }
  assert.throws(
    () => checkStrategies(game, [spec]),
    /Unavailable goal.*awards.*Read plaque · plain.*basic.*everything/,
  )
})

test('a platform switch can both reveal a roster and prove a credit, or just reveal it', () => {
  const platforms = ['old', 'new'].map((id) => ({ id, label: id }))
  const checkpoints = [
    { set: { z: 'done', 'ctx-platform': 'old' }, count: [0, 1], next: null, finished: false },
    { set: { 'ctx-platform': 'new' }, count: [1, 1], next: null, finished: true, unnamed: 1 },
    { set: { 'ctx-platform': 'old' }, count: [0, 1], next: null, finished: false, unnamed: 0 },
  ]
  const game = board({
    platforms,
    goals: [{ id: 'one', label: 'One stamp', detail: 'Either stamp', targets: moves, minimum: 1 }],
    context: { axes: { edition: { values: ['old', 'new'], key: 'ctx-platform' } } },
  })
  const ledger = {
    components: [],
    decisions: [],
    walkthroughs: [{ name: 'Switch editions', goal: 'one', checkpoints }],
  }
  const stamp = { members: moves, min: 1, when: 'z', reason }
  const withMembers = (fields) => [...moves.map((id) => step(id, fields)), step('z')]
  const ruling = {
    ...game,
    steps: withMembers({ platforms: ['new'] }),
    constraints: [{ ...stamp, context: { edition: 'new' } }],
  }
  assert.deepEqual(verifyGame(ruling, ledger).openRehearsals, ['everything'])

  const display = {
    ...game,
    steps: withMembers({ adapt: { outside: { by: 'hidden' } } }),
    constraints: [stamp],
    variants: [
      {
        id: 'status',
        axes: ['platform'],
        base: { hidden: true },
        layers: [{ when: { platform: 'new' }, set: { hidden: false }, basis: reason }],
      },
    ],
  }
  ledger.components.push({
    id: 'status',
    axes: { platform: ['old', 'new'] },
    cases: [
      { at: { platform: 'new' }, expect: { hidden: false } },
      { at: { platform: 'old' }, expect: { hidden: true } },
    ],
  })
  assert.deepEqual(verifyGame(display, ledger).openRehearsals, ['one', 'everything'])
})

test('a contradiction in an unrelated set cannot stand in for an incompatible goal', () => {
  const game = board({
    steps: ['x', 'y', 'z', 'w', 'v'].map((id) => step(id, { world: !['w', 'v'].includes(id) })),
    constraints: [
      { members: ['x', 'y', 'z'], max: 2, reason: 'Two seats total.' },
      { members: ['w', 'v'], max: 1, reason: 'One bonus.' },
    ],
  })
  const walk = {
    name: 'All seats',
    goal: 'world',
    checkpoints: [
      { next: 'x', count: [0, 3], ceiling: 2, pending: false, finished: false },
      { set: { x: 'done', y: 'done', w: 'done' }, count: [2, 3], next: null, finished: false },
      { set: { v: 'done' }, count: [2, 3], next: null, ceiling: 2, blocked: true, finished: false },
    ],
  }
  const missing = () =>
    verifyGame(game, { components: [], decisions: [], walkthroughs: [walk] }).openRehearsals
  assert(missing().includes('world'))
  walk.checkpoints[2].set = { z: 'done' }
  assert(!missing().includes('world'))
})

test('an unknown nested condition must never silently broaden a proof or a lock', () => {
  const cases = [
    { rules: [{ target: 'z', from: moves, min: 1, reason }] },
    { rules: [{ target: 'z', from: moves, when: 'played', reason }] },
    { rules: [{ target: 'z', from: moves, minimum: null, reason }] },
    { rules: [{ target: 'z', from: ['x', 'x'], reason }] },
    { constraints: [{ members: moves, when: 'z', min: 1, maximum: 1, reason }] },
    { constraints: [{ members: moves, when: 'z', min: 1, reason, except: 'private' }] },
    { sequences: [{ events: moves, grants: ['z'], reason, simultaneous: true }] },
    { context: { axes: { side: axis }, exclusions: [{ side: 'left' }] } },
    { context: { axes: { side: { ...axis, mutable: true } } } },
    {
      context: {
        axes: { side: axis },
        evidence: [{ from: ['x'], proves: { side: 'left' }, until: 'y', reason }],
      },
    },
    { facts: ['context:["side","left"]'], context: { axes: { side: axis } } },
    { rules: [{ target: 'z', from: ['x'], reason: '  ' }] },
  ]
  for (const broken of cases)
    assert.throws(
      () => validateCatalog(board(broken)),
      /unsupported|invalid|duplicate|private/i,
      JSON.stringify(broken),
    )
  assert.ok(validateCatalog(board({ rules: [{ target: 'z', from: moves, minimum: 1, reason }] })))
})

test('validate nested presentation, recovery and variant cases as carefully as base fields', () => {
  const image = (source) =>
    board({
      steps: [
        step('x', {
          media: [{ kind: 'image', src: '/media/x.png', alt: 'Socket', source }],
        }),
      ],
    })
  assert.ok(validateCatalog(image('https://例え.テスト/出典')))
  for (const bad of ['https://?', 'https:///title', 'https://example.org:abc'])
    assert.throws(() => validateCatalog(image(bad)), /media/i)
  for (const mistake of [
    { window: { ...cutoff, condition: 'y' } },
    { window: { ...cutoff, stops: [{ all: ['y'], label: 'Turn over', repeat: true }] } },
    { window: { ...cutoff, pause: { from: 'z', until: 'y', reason, perDay: true } } },
    { safe: { display: 'open', finish: 'Placed.', spoiler: true } },
    { media: [{ kind: 'image', src: '/media/x.png', alt: 'Socket', unlockAt: 'y' }] },
    { upgrade: { item: 'y', rank: 2, quantity: 3 } },
    { method: { site: 'y', after: 'z', place: 'Board', detail: 'Use the spare.', charges: 2 } },
  ]) {
    const data = { steps: [step('x', mistake), step('y', { window: cutoff }), step('z')] }
    assert.throws(() => validateCatalog(board(data)), /unsupported/i, JSON.stringify(mistake))
  }
  const game = variantBoard(1).game
  game.steps[0].adapt = { window: { by: 'key0', cases: { on: { ...cutoff, after: 'y' }, off: null } } }
  assert.throws(() => validateCatalog(game), /unsupported/i)
})

function variantBoard(n) {
  const game = board({ fixture: true, settings: [], variants: [], metrics: [] })
  const ledger = { components: [], decisions: [] }
  for (let i = 0; i < n; i++) {
    const axis = 'switch' + i,
      by = 'key' + i,
      id = 'lamp' + i
    game.settings.push({ id: axis, label: axis, values: { a: 'Off', b: 'On' } })
    game.variants.push({
      id,
      axes: [axis],
      base: { [by]: 'off' },
      layers: [{ when: { [axis]: 'b' }, set: { [by]: 'on' }, basis: reason }],
    })
    ledger.components.push({
      id,
      axes: { [axis]: ['a', 'b'] },
      cases: ['a', 'b'].map((v) => ({ at: { [axis]: v }, expect: { [by]: v === 'a' ? 'off' : 'on' } })),
    })
    game.metrics.push({ label: by, by })
  }
  return { game, ledger }
}

const clock = {
  id: 'round',
  unit: 'minutes',
  start: 'First touch',
  end: 'Mark on the board',
  included: 'Playing a tile',
  excluded: 'Setup',
  basis: 'Printed timer',
  validation: 'Time each side.',
}

function timedBoard() {
  const { game, ledger } = variantBoard(1)
  game.fixture = false
  game.steps = [step('x', { adapt: { minutes: { by: 'key0', cases: { off: 0.25, on: 1.25 } } } })]
  ledger.clocks = [clock]
  const checkpoints = [
    { set: { 'ctx-switch0': 'a' }, next: 'x', count: [0, 1], minutes: { x: 0.25 } },
    { play: 'x', next: null, count: [1, 1], finished: true },
    {
      set: { x: 'todo', 'ctx-switch0': 'b' },
      next: 'x',
      count: [0, 1],
      finished: false,
      minutes: { x: 1.25 },
    },
  ]
  ledger.walkthroughs = [{ name: 'Seconds per side', goal: 'everything', checkpoints }]
  return { game, ledger, checkpoints }
}

test('a release checks each distinct active base duration for the right step and context', () => {
  const { game, ledger, checkpoints } = timedBoard()
  const release = () => verifyGame(game, ledger, { release: true })
  assert.deepEqual(release().openMinutes, [])
  delete checkpoints[2].minutes
  assert.deepEqual(verifyGame(game, ledger).openMinutes, [{ id: 'x', minutes: [1.25] }])
  assert.throws(release, /minutes.*x/i)
  checkpoints[2].minutes = { x: 1.25 }
  for (const minutes of [{ x: 1.25 }, { x: null }, { x: true }, { x: '0.25' }, {}, [], { missing: 0.25 }]) {
    checkpoints[0].minutes = minutes
    assert.throws(release, /minutes/i)
  }
  checkpoints[0].minutes = { x: 0.25 }
  const changed = structuredClone(game)
  changed.steps[0].adapt.minutes.cases.off = 120
  assert.throws(() => verifyGame(changed, ledger), /minutes/i)
  ledger.clocks = []
  assert.throws(() => verifyGame(game, ledger), /clock/i)
})

test('untimed, unresolved, outside and zero are different timing claims', () => {
  const { game, ledger, checkpoints } = timedBoard()
  game.steps[0].adapt.minutes.cases.off = null
  checkpoints[0].minutes = { x: null }
  const release = () => verifyGame(structuredClone(game), ledger, { release: true })
  assert.deepEqual(release().openMinutes, [])
  checkpoints.unshift({ next: 'x', minutes: { x: null } })
  assert.throws(release, /minutes/i)
  checkpoints.shift()
  game.steps.push(step('retired', { outside: true, minutes: 4 }))
  checkpoints[0].minutes.retired = 4
  assert.throws(release, /minutes/i)
  delete checkpoints[0].minutes.retired
  game.steps[0] = step('x')
  checkpoints[2].minutes = { x: null }
  ledger.clocks = []
  assert.deepEqual(release().openMinutes, [])
  checkpoints[2].minutes.x = 0
  assert.throws(release, /minutes/i)
})

test('timing coverage follows platform and presence even beyond the whole matrix limit', () => {
  const { game, ledger } = variantBoard(18)
  game.fixture = false
  game.platforms = [
    { id: '1', label: 'Compact' },
    { id: '2', label: 'Complete' },
  ]
  game.steps = [
    step('x'),
    step('観', {
      platforms: ['2'],
      adapt: {
        outside: { by: 'key0', cases: { off: true, on: false } },
        minutes: { by: 'key1', cases: { off: 1, on: 0.25 } },
      },
    }),
  ]
  ledger.clocks = [clock]
  const checkpoints = [
    { set: { 'ctx-platform': '1' }, next: 'x', count: [0, 1], pending: false },
    { play: 'x', next: null, count: [1, 1], finished: true },
    { set: { x: 'todo' }, next: 'x', count: [0, 1], finished: false },
  ]
  ledger.walkthroughs = [{ name: 'Compact and complete editions', goal: 'everything', checkpoints }]
  assert.deepEqual(verifyGame(game, ledger).openMinutes, [{ id: '観', minutes: [0.25, 1] }])
  const release = () => verifyGame(game, ledger, { release: true })
  assert.throws(release, /minutes.*観/i)
  checkpoints.push({ set: { 'ctx-platform': '2', 'ctx-switch1': 'b' }, minutes: { 観: 0.25 } })
  assert.throws(release, /unresolved.*minutes/i)
  checkpoints.pop()
  checkpoints.push(
    { set: { 'ctx-platform': '2', 'ctx-switch0': 'b', 'ctx-switch1': 'a' }, minutes: { 観: 1 } },
    { set: { 'ctx-switch1': 'b' }, minutes: { 観: 0.25 } },
  )
  assert.deepEqual(release().openMinutes, [])
})

test('the runtime requires one independent prediction per setting combination, in any order', () => {
  const { game, ledger } = variantBoard(1)
  ledger.components[0].cases.reverse()
  assert.equal(verifyGame(game, ledger).cases, 2)
  for (const change of [
    (c) => c.cases.pop(),
    (c) => (c.cases[1] = c.cases[0]),
    (c) => c.axes.switch0.push('a'),
    (c) => (c.cases[0].excluded = false),
    (c) => (c.cases[0].ignores = 'switch0'),
    (c, data) => data.components.push(c),
  ]) {
    const altered = structuredClone(ledger)
    change(altered.components[0], altered)
    assert.throws(() => verifyGame(game, altered), /case|combination|duplicate|options|component/i)
  }
})

test('invalid edits and placeholder predictions cannot pass as a walkthrough checkpoint', () => {
  const checkpoints = [
    { count: [0, 3], next: 'x' },
    { play: 'x', next: 'y' },
  ]
  assert.throws(
    () =>
      verifyGame(board(), {
        components: [],
        decisions: [],
        walkthroughs: [
          {
            name: 'Practice round',
            goal: 'everything',
            checkpoints: [checkpoints[0], { play: 'x', knownn: ['x'] }],
          },
        ],
      }),
    /knownn.*Practice round · 2/,
  )
  for (const c of [
    { set: null, next: 'y' },
    { set: { x: 'todo' }, blocked: null },
    { unknown: [] },
    { avoid: [] },
  ]) {
    assert.throws(
      () =>
        verifyGame(board(), {
          components: [],
          decisions: [],
          walkthroughs: [{ name: 'One move', goal: 'everything', checkpoints: [...checkpoints, c] }],
        }),
      /invalid|prediction|edit|eligibility/i,
    )
  }
})

test('different axis values with the same JSON property name cannot select a case by accident', () => {
  const { game } = variantBoard(1)
  game.variants[0].base.key0 = 1
  game.variants[0].layers[0].set.key0 = '1'
  game.steps[0].adapt = { access: { by: 'key0', cases: { 1: ['y'] } } }
  assert.throws(() => validateCatalog(game), /ambiguous|collision/i)
})

test('settings checked separately can jointly trap the player in a three-way cycle', () => {
  for (const n of [3, 30]) {
    const { game, ledger } = variantBoard(n)
    game.steps.forEach((s, i) => {
      const next = game.steps[(i + 1) % 3].id
      s.adapt = { access: { by: 'key' + i, cases: { on: [next], off: null } } }
    })
    game.steps.push(step('starter'))
    assert.throws(() => verifyGame(game, ledger), /cycle/i)
    game.steps[0].adapt = { accessAny: { by: 'key0', cases: { on: ['y', 'starter'], off: null } } }
    assert.ok(verifyGame(structuredClone(game), ledger))
  }
})

test('guaranteed rewards need evidence from the named receipt in each applicable edition', () => {
  const ledger = { components: [], decisions: [] }
  const verify = (rules, options) =>
    verifyGame(
      board({
        fixture: true,
        steps: [step('x', { grants: ['y'] }), step('y'), step('z')],
        rules,
        ...options,
      }),
      ledger,
    )
  const reward = { from: ['x'], target: 'y', reason }
  assert.ok(verify([reward]))
  assert.ok(
    verify(
      [
        { ...reward, target: 'seen' },
        { ...reward, from: ['seen'] },
      ],
      { facts: ['seen'] },
    ),
  )
  for (const rules of [[], [{ ...reward, from: ['y'], target: 'x' }], [{ ...reward, from: ['x', 'z'] }]])
    assert.throws(() => verify(rules), /grant.*x.*y/i)
  const platforms = [
    { id: 'a', label: 'First' },
    { id: 'b', label: 'Second' },
  ]
  const context = { axes: { edition: { values: ['a', 'b'], key: 'ctx-platform' } } }
  const first = { ...reward, context: { edition: 'a' } }
  assert.throws(() => verify([first], { platforms, context }), /grant.*x.*y/i)
  assert.ok(
    verify([first], {
      platforms,
      context,
      steps: [step('x', { grants: ['y'] }), step('y', { platforms: ['a'] }), step('z')],
    }),
  )
})

test('a recovery cannot require its own receipt or use it as the original site', () => {
  const method = { site: 'y', after: 'z', place: 'Board', detail: 'Use the spare.' }
  for (const wrong of [{ site: 'x' }, { after: 'x' }])
    assert.throws(
      () =>
        validateCatalog(
          board({
            steps: [
              step('x', { method: { ...method, ...wrong }, window: cutoff }),
              step('y', { window: cutoff }),
              step('z'),
            ],
          }),
        ),
      /method/i,
    )
})

test('a recovery method and its original site must agree under joint settings', () => {
  const { game, ledger } = variantBoard(28)
  const alt = { site: 'y', after: 'z', place: 'Board', detail: 'Use the spare.' }
  game.steps[0].adapt = { method: { by: 'key0', cases: { on: alt, off: null } } }
  game.steps[1].adapt = { window: { by: 'key1', cases: { on: null, off: cutoff } } }
  assert.throws(() => verifyGame(game, ledger), /recovery window/i)
  game.steps[1].adapt.window.by = 'key0'
  game.steps[1].adapt.window.cases = { on: cutoff, off: null }
  assert.ok(verifyGame(structuredClone(game), ledger))
})

test('a setup may make a fresh smoke edit illegal despite a valid unscoped edit', () => {
  const game = board({
    fixture: true,
    platforms: [
      { id: 'pc', label: 'Desktop' },
      { id: 'hand', label: 'Handheld' },
    ],
    testEntry: 'x',
    testSetup: { 'ctx-platform': 'hand' },
    context: { axes: { edition: { values: ['pc', 'hand'], key: 'ctx-platform' } } },
    constraints: [{ members: ['x'], context: { edition: 'hand' }, max: 0, reason }],
  })
  const ledger = { components: [], decisions: [] }
  assert.throws(() => verifyGame(game, ledger), /testEntry/i)
  assert.ok(verifyGame({ ...game, testSetup: { 'ctx-platform': 'pc' } }, ledger))
})
