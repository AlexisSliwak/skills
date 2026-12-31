import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { example } from './example.js'
import { resolveProgress } from '../server/progress.js'
import { projectGuide } from '../server/contexts.js'
import { merge } from '../server/store.js'
import { examine } from '../server/events.js'
import { guidance, guideReading, priorityOptions, priorityChange } from '../src/guidance.js'
import { checkStrategies } from '../ops/check-catalog.mjs'
import { fieldReport, projectPlan } from '../src/fieldwork.js'
import { availability, checklist } from '../src/planner.js'
import { protectCatalog } from '../src/spoilers.js'

const next = (game, direct = {}, goal = 'everything') => {
  const frozen = structuredClone(direct)
  const view = projectGuide(game, direct)
  const state = resolveProgress(game, direct)
  const answer = guidance(view, state, direct, goal)
  assert.deepEqual(direct, frozen)
  assert.equal(resolveProgress(game, direct).known.size, state.known.size)
  return answer
}
const mark = (edits) => merge({}, edits, 1)
test('the ridge can be started at any marker and from either layout', () => {
  const guide = JSON.parse(readFileSync(example('guide')))
  const ridge = guide.discoveryGroups.find((g) => g.key === 'ridge')
  for (const id of ridge.ids) {
    const step = guide.steps.find((s) => s.id === id)
    assert.deepEqual(step.access, ['pass'])
    assert.doesNotMatch(JSON.stringify(step), /(?:first|second|third|last|remaining) marker/i)
    const others = ridge.ids.filter((key) => key !== id)
    for (const water of ['dry', 'flooded'])
      for (const ids of [[], [id], others, ridge.ids]) {
        const data = mark({
          'ctx-platform': 'console',
          'ctx-water': water,
          pass: 'done',
          ...Object.fromEntries(ids.map((key) => [key, 'done'])),
        })
        const view = projectGuide(guide, data)
        const { known } = resolveProgress(guide, data)
        const total = checklist(view, known, 'world', data)
        const selected = view.steps.find((s) => s.id === id)
        const result = guideReading(view, known, total)(selected)
        if (id === 'west') {
          const location = [result.directions, selected.safe.title, selected.safe.hint, selected.safe.finish]
          for (const line of location) assert.doesNotMatch(line, water === 'dry' ? /tower/i : /jetty|shore/i)
        }
        assert.equal(result.note.includes('Only this entry'), ids === others)
        assert.equal(result.recorded, ids.includes(id))
        assert.ok(result.note.includes(ids.length + '/3 checked'))
      }
  }
})

test('group counts never require two endings, their separate follow-ups, or an excluded result', () => {
  const game = {
    steps: [
      { id: 'join' },
      { id: 'leave' },
      { id: 'key', path: 'join' },
      { id: 'fare', path: 'leave' },
      { id: 'note' },
    ],
    exclusive: [['join', 'leave']],
    discoveryGroups: [
      { label: 'Endings', ids: ['join', 'leave'] },
      { label: 'Extras', ids: ['key', 'fare', 'note'] },
    ],
  }
  const read = (values) => {
    const direct = mark(values)
    const { known } = resolveProgress(game, direct)
    const total = checklist(game, known, 'everything', direct)
    const cue = guideReading(game, known, total)
    return game.steps.map((s) => cue(s).note)
  }
  const undecided = read({ note: 'done' })
  for (const note of undecided) assert.doesNotMatch(note, /Endings|Extras|only this entry/i)
  const chosen = read({ join: 'done', note: 'done' })
  assert.match(chosen[1], /another path/i)
  assert.match(chosen[2], /Extras · 1\/2 checked/)
  assert.doesNotMatch(chosen[3], /Extras/)
  assert.match(chosen[3], /another path/i)
  assert.deepEqual(read({ join: 'todo', note: 'done' }), undecided)
})

test('a hard cap or unknown membership cannot turn a list into an impossible checklist', () => {
  const ids = ['steam', 'water', 'ice']
  const steps = ids.map((id) => ({ id }))
  const discoveryGroups = [{ label: 'Phase', ids }]
  for (const game of [
    { steps, discoveryGroups, constraints: [{ members: ids, max: 1, reason: 'One sample.' }] },
    { steps: [{ id: 'steam', platformNeeded: true }, ...steps.slice(1)], discoveryGroups },
  ]) {
    const { known } = resolveProgress(game, {})
    const reading = guideReading(game, known, checklist(game, known))
    for (const row of game.steps) assert.doesNotMatch(reading(row).note, /Phase|checked|only this entry/i)
  }
})

test('goal credit, unknown names and scope remain separate when reading an arbitrary entry', () => {
  const ids = ['cirrus', 'cumulus', 'stratus']
  const game = {
    steps: ids.map((id) => ({ id, title: id, description: 'Look for ' + id })),
    awards: [{ id: 'pair', title: 'Two confirmed' }],
    goals: [{ id: 'any', targets: ids, minimum: 2 }],
    discoveryGroups: [{ key: 'sky', mode: 'observation', label: 'Cloud forms', ids }],
    constraints: [{ when: 'pair', members: ids, min: 2, reason: 'Fieldbook tally' }],
  }
  const read = (values, mode = 'off') => {
    const direct = mark(values)
    const { known } = resolveProgress(game, direct)
    const total = checklist(game, known, 'any', direct)
    const view = protectCatalog(game, direct, { mode, kept: [] }).guide
    return guideReading(view, known, total)(view.steps[2])
  }
  assert.match(read({ cirrus: 'done' }).note, /One more credit/)
  assert.doesNotMatch(read({ cirrus: 'done' }).note, /Only this entry/)
  const uncertain = read({ pair: 'done' })
  assert.match(uncertain.note, /0\/3 checked.*may already count/)
  assert.equal(uncertain.recorded, false)
  assert.match(read({ cirrus: 'done', cumulus: 'done' }).note, /goal is met.*still unchecked/)
  for (const mode of ['strict', 'guided'])
    assert.doesNotMatch(
      JSON.stringify(read({ pair: 'done' }, mode)),
      /Cloud forms|stratus|Look for|3 checked/,
    )
})

test('readers distinguish a closed window, recovered reward and recorded source after correction', () => {
  const g = JSON.parse(readFileSync(example('guide')))
  const read = (changes, id) => {
    const direct = mark({ 'ctx-platform': 'console', start: 'done', ...changes })
    const { known } = resolveProgress(g, direct)
    const view = projectGuide(g, direct)
    return guideReading(
      view,
      known,
      checklist(view, known, 'everything', direct),
    )(view.steps.find((s) => s.id === id))
  }
  const original = read({}, 'compass')
  const recovered = read({ pass: 'done' }, 'compass')
  assert.match(read({ pass: 'done' }, 'case').note, /visit has passed/i)
  assert.match(recovered.note, /alternate source/i)
  assert.notEqual(original.directions, recovered.directions)
  assert.match(read({ case: 'done', pass: 'done' }, 'case').note, /directions for reference/i)
  assert.deepEqual(read({ pass: 'todo' }, 'compass'), original)
})

const inspect = (id) => ({
  id,
  label: id.toUpperCase(),
  inspect: 'Read the ' + id + ' indicator.',
  values: { yes: 'Lit', no: 'Dark' },
})
// A lit centre signal bypasses the outer dial. With a dark centre, either
// side of the dial may be safe. The extra timing switch cannot change a move.
const game = {
  settings: ['clock', 'edge', 'centre'].map(inspect),
  variants: [
    {
      id: 'speed',
      axes: ['clock'],
      base: { pace: 1 },
      layers: [{ when: { clock: 'yes' }, set: { pace: 3 }, basis: 'Tide' }],
    },
    {
      id: 'circuit',
      axes: ['edge', 'centre'],
      base: { path: 'left' },
      layers: [
        { when: { centre: 'yes' }, set: { path: 'central' }, basis: 'Direct connection.' },
        { when: { centre: 'no', edge: 'yes' }, set: { path: 'right' }, basis: 'Side wire.' },
      ],
    },
  ],
  steps: ['central', 'left', 'right'].map((id) => ({
    id,
    title: 'Hidden ' + id,
    adapt: {
      outside: {
        by: 'path',
        cases: { left: id !== 'left', right: id !== 'right', central: id !== 'central' },
      },
      minutes: { by: 'pace' },
    },
  })),
}

test('ask the observable question with the shortest worst-case path, breaking ties by further questions', () => {
  const { queue, question } = next(game)
  assert.equal(queue.length, 0)
  assert.equal(question.id, 'ctx-centre')
  assert.equal(question.depth, 2)
  assert.equal(question.cue, 'Read the centre indicator.')
  assert.equal(question.evidence, false)
  assert.deepEqual(question.options, [
    ['yes', 'Lit'],
    ['no', 'Dark'],
  ])
  assert.doesNotMatch(JSON.stringify(question), /hidden|left|right|central/i)
  const bypass = next(game, mark({ 'ctx-centre': 'yes' }))
  assert.equal(bypass.queue[0].id, 'central')
  assert.equal(bypass.queue[0].timing, null)
  assert.equal(bypass.question, null)
  assert.equal(next(game, mark({ 'ctx-centre': 'no' })).question.id, 'ctx-edge')
  assert.equal(next(game, mark({ 'ctx-centre': 'no', 'ctx-edge': 'no' })).queue[0].id, 'left')
  assert.equal(next(game, mark({ 'ctx-centre': 'no', 'ctx-edge': 'yes' })).queue[0].id, 'right')
  assert.equal(next({ ...game, settings: [...game.settings].reverse() }).question.id, 'ctx-centre')
})

test('a useful action, an unrelated uncertainty or an already completed goal suppresses questioning', () => {
  const safeFirst = { ...game, steps: [{ id: 'prepare' }, ...game.steps] }
  assert.equal(next(safeFirst).question, null)
  assert.equal(next(safeFirst, mark({ prepare: 'done' })).question.id, 'ctx-centre')
  const pending = { ...safeFirst, goals: [{ id: 'small', targets: ['prepare'] }] }
  assert.equal(next(pending, mark({ prepare: 'done' }), 'small').question, null)
  assert.equal(next(pending, mark({ prepare: 'later' }), 'small').question, null)
  const unobservable = { ...game, settings: game.settings.map(({ inspect, ...s }) => s) }
  assert.equal(next(unobservable).question, null)
})

test('a closed strategy cannot omit a possible answer just to promise a shorter route', () => {
  const optimistic = {
    name: 'Misleading shortcut',
    basis: 'Only tested with the light on',
    goal: 'everything',
    start: ['s'],
    expected: 2,
    shortest: true,
    states: {
      s: { see: 'start', moves: { '?ctx-centre': ['lit'] } },
      lit: { see: 'lit', moves: { central: ['exit'] } },
      exit: { see: 'end', won: true },
    },
    views: {
      start: [],
      lit: [{ 'ctx-centre': 'yes' }],
      end: [{ 'ctx-centre': 'yes' }, { central: 'done' }],
    },
  }
  assert.throws(() => checkStrategies(game, [optimistic]), /answer coverage/)
})

test('priority controls show their real next step without revealing or editing any record', () => {
  const game = {
    steps: [
      { id: 'base' },
      { id: 'gear', access: ['key'] },
      { id: 'key' },
      { id: 'gone', hold: 'Unavailable' },
    ],
    awards: [{ id: 'trophy' }],
    rules: [{ from: ['trophy'], target: 'gear', reason: 'Only in the locker.' }],
  }
  const direct = Object.freeze({})
  const offer = (id, items = direct) =>
    priorityOptions(projectGuide(game, items), resolveProgress(game, items), items, 'everything', id)
  assert.deepEqual(offer('gear'), [
    { status: 'pin', next: 'key' },
    { status: 'later', next: 'base' },
  ])
  for (const id of ['trophy', 'gone', 'unexpected']) assert.deepEqual(offer(id), [])
  for (const id of ['gear', 'trophy']) assert.deepEqual(offer(id, mark({ trophy: 'done' })), [])
  assert.deepEqual(offer('base', mark({ base: 'later' })), [
    { status: 'todo', next: 'base' },
    { status: 'pin', next: 'base' },
  ])
  assert.deepEqual(offer('gone', mark({ gone: 'pin' })), [{ status: 'todo', next: 'base' }])
  assert.deepEqual(direct, {})
})

test('pin and later cannot overwrite a check or a newer preference in an open dialog', () => {
  const game = {
    steps: [{ id: 'left' }, { id: 'right' }],
    rules: [{ target: 'left', from: ['right'], reason: 'Both.' }],
  }
  const request = { id: 'left', stamp: 'A' }
  const make = (items, stamp, status = 'later') =>
    priorityChange(game, request, status, items, { left: stamp })
  assert.deepEqual(make({}, 'A'), { left: 'later' })
  assert.equal(make({}, 'B'), null)
  assert.equal(make(mark({ left: 'done' }), 'A'), null)
  assert.equal(make(mark({ right: 'done' }), 'A'), null)
  assert.equal(make({}, 'A', 'done'), null)
})

test('a historical inspection uses only neutral cues, reviews new facts and can be withdrawn', () => {
  const track = {
    steps: [{ id: 'seed' }, { id: 'first' }, { id: 'second' }],
    awards: [{ id: 'stamp' }],
    context: {
      axes: {
        side: {
          label: 'Printed side',
          key: 'history:side',
          inspect: 'Read the original sheet.',
          values: ['a', 'b'],
          labels: { a: 'One line', b: 'Two lines' },
        },
      },
    },
    rules: [
      { target: 'stamp', from: ['seed'], context: { side: 'a' }, reason: 'Already marked.' },
      { target: 'stamp', from: ['second'], context: { side: 'b' }, reason: 'Mark required.' },
    ],
  }
  const before = mark({ seed: 'done' })
  const answer = next(track, before, 'awards')
  assert(answer.question.evidence)
  assert.equal(answer.question.id, 'history:side')
  assert.deepEqual(Object.keys(before), ['seed'])
  const edit = examine(track, before, { 'history:side': 'a' }, 2)
  assert(edit.needsReview)
  assert.deepEqual(edit.effects.gained, ['stamp'])
  const after = next(track, edit.next, 'awards')
  assert.equal(after.question, null)
  assert.equal(after.queue.length, 0)
  const undone = examine(track, edit.next, { 'history:side': 'todo' }, 3)
  assert.deepEqual(undone.effects.lost, ['stamp'])
  assert.deepEqual(next(track, undone.next, 'awards').question, answer.question)
  const other = examine(track, before, { 'history:side': 'b' }, 4)
  assert.equal(next(track, other.next, 'awards').queue[0].id, 'second')
})

test('contraindicated observations are never offered as guesses', () => {
  const matrix = structuredClone(game)
  matrix.variants[1].exclude = [{ edge: 'no', centre: 'yes' }]
  const direct = mark({ 'ctx-edge': 'no' })
  const start = next(matrix, direct)
  assert.equal(start.queue[0].id, 'left')
  assert.equal(start.question, null)
  assert.equal(next(matrix, mark({ 'ctx-centre': 'yes', central: 'done' })).question, null)
})

test('an unrelated field and the outside of a bounded question search leave no misleading prompt', () => {
  const big = structuredClone(game)
  for (let i = 0; i < 200; i++) {
    const id = 'lighting' + i
    big.settings.unshift(inspect(id))
    big.variants.push({
      id,
      axes: [id],
      base: { [id]: 'off' },
      layers: [{ when: { [id]: 'yes' }, set: { [id]: 'on' }, basis: 'Colour only.' }],
    })
  }
  assert.equal(next(big).question.id, 'ctx-centre')
})

// Each of the five lamps can change the door. Ink only affects appearance.
// The 32 wirings produce 243 partially observed records including blanks.
function lampBoard() {
  const lamps = ['a', 'b', 'c', 'd', 'e']
  const layers = [{ when: { ink: 'yes' }, set: { color: 'blue' }, basis: 'Print only' }]
  for (let code = 0; code < 32; code++) {
    const when = Object.fromEntries(lamps.map((key, i) => [key, code & (1 << i) ? 'yes' : 'no']))
    if (Object.values(when).filter((v) => v === 'yes').length % 2)
      layers.push({ when, set: { door: 'odd' }, basis: 'Odd parity' })
  }
  return {
    settings: ['ink', ...lamps].map(inspect),
    variants: [{ id: 'wiring', axes: [...lamps, 'ink'], base: { door: 'even', color: 'black' }, layers }],
    steps: ['even', 'odd'].map((id) => ({
      id,
      adapt: { outside: { by: 'door', cases: { even: id !== 'even', odd: id !== 'odd' } } },
    })),
  }
}

test('wide inspections can need several answers before a single move is justified', () => {
  const panel = lampBoard()
  for (const lights of ['a', 'bd']) {
    let items = {}
    for (let i = 0; i < 5; i++) {
      const { queue, question } = next(panel, items)
      assert.equal(queue.length, 0)
      assert.match(question?.id ?? '', /^ctx-[a-e]$/)
      assert.equal(items[question.id], undefined)
      assert.equal(question.depth, i ? 5 - i : null)
      assert.deepEqual(
        question.options.map(([k]) => k),
        ['yes', 'no'],
      )
      items = merge(items, { [question.id]: lights.includes(question.id.slice(4)) ? 'yes' : 'no' }, i + 1)
    }
    assert.equal(next(panel, items).queue[0]?.id, lights.length % 2 ? 'odd' : 'even')
  }
  const initial = next(panel).question
  panel.settings.reverse()
  assert.deepEqual(next(panel).question, initial)
})

test('a witness can narrow a private trial without narrowing the answers the player sees', () => {
  const panel = lampBoard()
  const [wiring] = panel.variants
  const label = panel.settings.find((field) => field.id === 'a')
  label.values.double = 'Double light'
  label.values.retired = 'Old model'
  for (const layer of [...wiring.layers])
    if (layer.when.a === 'yes' && layer.when.e === 'no')
      wiring.layers.push({ ...layer, when: { ...layer.when, a: 'double' } })
  wiring.exclude = [{ e: 'yes', a: 'double' }, { a: 'retired' }]
  const { question } = next(panel)
  assert.equal(question.id, 'ctx-a')
  assert.deepEqual(
    question.options.map(([k]) => k),
    ['yes', 'no', 'double'],
  )
  // The hypothetical first e answer was Lit. The player's actual reading
  // rules that out, so the other three signals are enough.
  let direct = mark({ 'ctx-a': 'double' })
  for (let i = 0; i < 3; i++) {
    const cue = next(panel, direct).question
    assert.match(cue.id, /^ctx-[b-d]$/)
    direct = merge(direct, { [cue.id]: 'no' }, i + 2)
  }
  assert.equal(next(panel, direct).queue[0]?.id, 'odd')
  assert.equal(direct['ctx-e'], undefined)
})

test('a partial search cannot invent a question or a hidden observation', () => {
  const panel = lampBoard()
  delete panel.settings.find((field) => field.id === 'b').inspect
  const { question, queue } = next(panel)
  assert.equal(question, null)
  assert.deepEqual(queue, [])
})

test('a compatible recording of a radio cue does not authorize it for an unknown crew role', () => {
  // Each desk can send two cues. A past send rules out just one of three
  // roles, so checking whether the send would identify the role is insufficient.
  const desks = ['sound', 'camera', 'lights']
  const cues = ['alpha', 'bravo', 'charlie']
  const key = 'history:desk'
  const radio = {
    steps: [...cues.map((id) => ({ id })), { id: 'air', accessAny: cues }],
    goals: [{ id: 'show', targets: ['air'] }],
    context: {
      axes: {
        desk: {
          key,
          label: 'Crew desk',
          values: desks,
          inspect: 'Read the badge on your headset.',
          labels: { sound: 'Sound', camera: 'Camera', lights: 'Lights' },
        },
      },
    },
    constraints: desks.map((desk, i) => ({
      members: [cues[i]],
      max: 0,
      context: { desk },
      reason: 'That cue is on a different headset.',
    })),
  }
  for (const pin of [null, ...cues]) {
    const direct = pin ? mark({ [pin]: 'pin' }) : {}
    const unknown = next(radio, direct, 'show')
    assert.deepEqual(unknown.queue, [])
    assert.equal(unknown.question?.id, key)
    assert.deepEqual(
      unknown.question.options.map(([k]) => k),
      desks,
    )
    assert.equal(fieldReport(radio, direct, 'show').look('air').action, null)
    assert.deepEqual(projectPlan(radio, direct, 'show').candidates, [])
    for (const [i, desk] of desks.entries()) {
      const answer = merge(direct, { [key]: desk }, 2)
      const allowed = cues.filter((_, j) => i !== j)
      const { queue, question } = next(radio, answer, 'show')
      assert.deepEqual(new Set(queue.map((s) => s.id)), new Set(allowed))
      assert.equal(question, null)
      for (const cue of cues) {
        const receipt = examine(radio, answer, { [cue]: 'done' }, 3)
        assert.equal(receipt.blocked, !allowed.includes(cue))
        if (receipt.blocked) continue
        const after = next(radio, receipt.next, 'show').queue.map((s) => s.id)
        assert.deepEqual(after, pin !== cue && allowed.includes(pin) ? [pin, 'air'] : ['air'])
      }
      assert.deepEqual(next(radio, merge(answer, { [key]: 'todo' }, 4), 'show').question, unknown.question)
    }
  }
  const state = resolveProgress(radio, {})
  const view = projectGuide(radio, {})
  guidance(view, state, {}, 'show')
  for (const mode of ['off', 'guided', 'strict']) {
    const { guide } = protectCatalog(view, {}, { mode })
    assert.equal(availability(guide, state.known, guide.steps[0]), 'hold', mode)
  }
  // Uncertain permission to send cannot hide an established cutoff.
  const timed = structuredClone(radio)
  timed.steps[0].window = {
    until: 'air',
    priority: 'critical',
    landmark: 'Before going live',
    recovery: 'Retry at the next broadcast.',
  }
  const afterAir = resolveProgress(timed, mark({ air: 'done' }))
  assert.equal(availability(timed, afterAir.known, timed.steps[0]), 'past')
  const receipt = examine(radio, {}, { alpha: 'done' }, 1)
  assert.equal(receipt.blocked, false)
  assert.equal(resolveProgress(radio, receipt.next).context.desk, undefined)
  assert.equal(next(radio, receipt.next, 'show').queue[0]?.id, 'air')
  const shared = { ...radio, steps: [...radio.steps, { id: 'warmup' }] }
  assert.deepEqual(
    next(shared).queue.map((s) => s.id),
    ['warmup'],
  )
  const blind = structuredClone(radio)
  delete blind.context.axes.desk.key
  delete blind.context.axes.desk.inspect
  assert.deepEqual(next(blind, {}, 'show').queue, [])
  assert.equal(next(blind, {}, 'show').question, null)
})

test('a compact board finishes without inspecting a switch on a different platform', () => {
  const board = {
    platforms: [
      { id: '1', label: 'Compact' },
      { id: '2', label: 'Complete' },
    ],
    settings: [inspect('extension')],
    variants: [
      {
        id: 'tray',
        axes: ['extension'],
        base: { extra: false },
        layers: [{ when: { extension: 'yes' }, set: { extra: true }, basis: 'Second tray fitted.' }],
      },
    ],
    steps: [
      { id: 'x' },
      {
        id: '観',
        platforms: ['2'],
        adapt: { outside: { by: 'extra', cases: { false: true, true: false } } },
      },
    ],
  }
  const compact = mark({ 'ctx-platform': '1' })
  const played = examine(board, compact, { x: 'done' }, 2).next
  const report = (items) => fieldReport(board, items)
  assert.equal(report(played).status, 'reached')
  assert.equal(report(played).total, 1)
  assert.equal(next(board, played).question, null)
  assert.equal(report(merge(played, { x: 'todo' }, 3)).status, 'open')
  const expanded = merge(played, { 'ctx-platform': '2' }, 4)
  assert.equal(report(expanded).status, 'conditions')
  assert.equal(next(board, expanded).question?.id, 'ctx-extension')
  assert.equal(report(merge(expanded, { 'ctx-extension': 'no' }, 5)).status, 'reached')
  assert.equal(next(board, merge(expanded, { 'ctx-extension': 'yes' }, 5)).queue[0]?.id, '観')
  assert.equal(report(merge(played, { 'ctx-platform': 'todo' }, 6)).status, 'conditions')
  assert.equal(projectPlan(board, compact, 'everything', ['x']).status.after, 'reached')
})

test('only compatible shifts can reserve a shared studio slot or require a role check', () => {
  const desks = ['live', 'mix', 'edit']
  const studio = {
    steps: ['mix', 'logo', 'proof', 'slate', 'review'].map((id) => ({ id })),
    goals: [
      { id: 'release', targets: ['proof'] },
      { id: 'pair', targets: ['proof', 'logo'] },
    ],
    context: {
      axes: {
        desk: { values: desks, key: 'history:desk' },
        shift: { values: ['am', 'pm'] },
      },
      exclude: [{ desk: 'live', shift: 'pm' }],
      evidence: [{ from: ['mix'], proves: { desk: 'mix' }, reason: 'Only the mixer can sign.' }],
    },
    constraints: [
      { context: { desk: 'live' }, members: ['logo', 'proof'], max: 1, reason: 'One live slot.' },
      { context: { desk: 'live' }, members: ['review'], max: 0, reason: 'Recorded shows only.' },
      { context: { desk: 'live', shift: 'pm' }, members: ['slate'], max: 0, reason: 'No late live entry.' },
    ],
  }
  for (const desk of [null, ...desks])
    for (const review of [false, true]) {
      const possible = desks.filter((d) => (!desk || d === desk) && (!review || d !== 'live'))
      if (!possible.length) continue
      const direct = mark({
        logo: 'pin',
        ...(desk && { 'history:desk': desk }),
        ...(review && { review: 'done' }),
      })
      const { queue } = next(studio, direct, 'release')
      const canSpend = possible.every((d) => d !== 'live')
      assert.deepEqual(
        queue.map((s) => s.id),
        canSpend ? ['logo', 'proof'] : ['proof'],
      )
      // Reserving a slot for safety cannot prove a loss in this save.
      assert.equal(fieldReport(studio, direct, 'pair').ceiling, desk === 'live' ? 1 : 2)
      const all = next(studio, direct).queue.map((s) => s.id)
      assert.equal(
        all.includes('mix'),
        possible.every((d) => d === 'mix'),
      )
      assert(all.includes('slate'))
      if (!desk && review) assert.equal(resolveProgress(studio, direct).context.desk, undefined)
    }
  const old = examine(studio, {}, { mix: 'done' }, 1)
  assert.equal(old.blocked, false)
  assert.equal(resolveProgress(studio, old.next).context.desk, 'mix')
})

test('the role restriction follows the receipt through an internal cue or a conditional check', () => {
  const steps = [{ id: 'send' }, { id: 'wait' }]
  const axes = {
    role: { values: ['judge', 'timing', 'runner'], key: 'history:role' },
    shift: { values: ['day', 'night'], key: 'history:shift' },
  }
  const cap = { members: ['send'], max: 0, context: { role: 'runner' }, reason: 'No headset.' }
  const base = { steps, context: { axes } }
  for (const game of [
    { ...base, constraints: [{ ...cap, when: 'send' }] },
    {
      ...base,
      facts: ['signal'],
      rules: [{ from: ['send'], target: 'signal', reason: 'A send always keys the transmitter.' }],
      constraints: [{ ...cap, members: ['signal'] }],
    },
    {
      ...base,
      context: {
        axes,
        evidence: [
          {
            from: ['send'],
            context: { shift: 'day' },
            proves: { role: 'judge' },
            reason: 'Only the judge can send during the day.',
          },
        ],
      },
    },
  ]) {
    const conditional = !!game.context.evidence
    for (const role of [null, ...axes.role.values])
      for (const shift of [null, ...axes.shift.values]) {
        const direct = mark({
          ...(role && { 'history:role': role }),
          ...(shift && { 'history:shift': shift }),
        })
        const legal = conditional ? shift === 'night' || role === 'judge' : role && role !== 'runner'
        const offered = next(game, direct).queue.map((s) => s.id)
        assert.deepEqual(
          offered,
          legal ? ['send', 'wait'] : ['wait'],
          JSON.stringify({ role, shift, conditional }),
        )
      }
    assert.equal(examine(game, {}, { send: 'done' }, 1).blocked, false)
  }
})

test('a private sign-off and a public check must reserve the same remaining seat', () => {
  const game = {
    steps: [{ id: 'side' }, { id: 'finish' }],
    facts: ['stamp'],
    context: { axes: { phase: { values: ['heat', 'final'], key: 'history:phase' } } },
    rules: [{ from: ['side'], target: 'stamp', reason: 'A guest entry creates a stamp.' }],
    constraints: [{ members: ['stamp', 'finish'], max: 1, context: { phase: 'final' }, reason: 'One seat.' }],
    goals: [{ id: 'qualify', targets: ['finish'] }],
  }
  for (const phase of [null, 'final', 'heat']) {
    const direct = mark({ side: 'pin', ...(phase && { 'history:phase': phase }) })
    const ids = next(game, direct, 'qualify').queue.map((s) => s.id)
    assert.deepEqual(ids, phase === 'heat' ? ['side', 'finish'] : ['finish'])
    assert.doesNotMatch(JSON.stringify(fieldReport(game, direct, 'qualify')), /stamp/)
  }
})
