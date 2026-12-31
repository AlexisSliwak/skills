import { test } from 'node:test'
import assert from 'node:assert/strict'
import { projectGuide } from '../server/contexts.js'
import { examine } from '../server/events.js'
import { creditMinimum, resolveProgress } from '../server/progress.js'
import { merge } from '../server/store.js'
import { fieldReport, projectPlan } from '../src/fieldwork.js'
import { guidance, priorityOptions } from '../src/guidance.js'
import { availability, canRecordEvidence, checklist, compareDecision, verifyEntries } from '../src/planner.js'
import { protectCatalog } from '../src/spoilers.js'

// A stamped sheet certifies one ink. The current stock can change after printing.
const inks = ['black', 'red']
const option = (id) => ({ id, values: { time: { minutes: [id] }, cost: 1 } })
const decision = {
  id: 'ink',
  options: inks.map(option),
  criteria: [
    { key: 'time', min: 1, max: 10, direction: 'min', weight: 1 },
    { key: 'cost', min: 0, max: 2, direction: 'min', weight: 2 },
  ],
}
const press = {
  steps: [
    { id: 'black', manual: true, minutes: 2, adapt: { hold: { by: 'empty' } } },
    { id: 'red', manual: true, minutes: 4, adapt: { minutes: { by: 'delay' } } },
    { id: 'stamp', accessAny: inks },
    { id: 'file', access: ['stamp'], minutes: 1 },
  ],
  awards: [],
  settings: [{ id: 'stock', values: { full: 'Full', low: 'Low' }, inspect: 'Check the ink level.' }],
  variants: [
    {
      id: 'supply',
      axes: ['stock'],
      base: { empty: null, delay: 4 },
      layers: [
        {
          when: { stock: 'low' },
          set: { empty: 'No black ink left.', delay: 8 },
          basis: 'Only a slower red cartridge is available.',
        },
      ],
    },
  ],
  goals: [{ id: 'archive', targets: ['stamp', 'file'], support: inks }],
  decisions: [decision],
  exclusive: [inks],
  constraints: [{ when: 'stamp', members: inks, min: 1, reason: 'A stamp used one ink.' }],
  rules: [
    { target: 'stamp', from: inks, minimum: 1, reason: 'Both inks stamp the sheet.' },
    { target: 'stamp', from: ['file'], reason: 'Only stamped sheets can be filed.' },
  ],
}
const plan = 'ctx-plan:ink'
const context = (id, value) => ({ type: 'context', id, value })
function view(game, direct, goal = 'everything') {
  const guide = projectGuide(game, direct)
  const progress = resolveProgress(game, direct)
  const { known } = progress
  const totals = checklist(guide, known, goal, direct)
  const comparison = compareDecision(guide, known, goal, game.decisions[0], 'cost', 'time', direct)
  const advice = guidance(guide, progress, direct, goal, totals)
  return { guide, progress, known, totals, comparison, advice }
}

test('an unnamed exclusive outcome needs identification, never a new choice or timing', () => {
  for (const stock of ['full', 'low', 'todo']) {
    for (const saved of ['todo', ...inks]) {
      const direct = merge({}, { file: 'done', 'ctx-stock': stock, [plan]: saved }, 1)
      const { guide, known, totals, comparison, advice, progress } = view(press, direct)
      assert.equal(creditMinimum(known, inks).unnamed, 1)
      assert.deepEqual([totals.count, totals.total, totals.finished], [2, 3, false])
      assert.equal(advice.decision, undefined)
      assert.equal(advice.question, null)
      assert.deepEqual(advice.queue, [])
      assert.equal(comparison.recorded, undefined)
      assert.ok(comparison.unidentified)
      for (const row of comparison.rows) {
        assert.equal(row.phase, 'verify')
        assert.ok(row.blocked)
        assert.deepEqual([row.rank, row.score, row.timing], [null, null, null])
        assert.deepEqual(row.ranks, {})
        assert.deepEqual(row.values, { time: null, cost: null })
        assert.deepEqual(priorityOptions(guide, progress, direct, 'everything', row.id), [])
      }
      for (const mode of ['guided', 'strict', 'off']) {
        const safe = protectCatalog(guide, direct, { mode }).guide
        for (const step of safe.steps.slice(0, 2)) assert.equal(availability(safe, known, step), 'verify')
      }
      const report = fieldReport(press, direct)
      assert.equal(report.status, 'verify')
      assert.equal(report.remaining.length, 1)
      assert.ok(report.remaining[0].verifyCredit)
      for (const id of inks) assert.equal(report.look(id).status, 'verify')
    }
  }
})

test('a saved plan cannot displace another goal or rewrite the past in a trial', () => {
  for (const saved of inks) {
    const direct = merge({}, { stamp: 'done', [plan]: saved, 'ctx-stock': 'full', [saved]: 'pin' }, 1)
    const before = structuredClone(direct)
    const { advice } = view(press, direct, 'archive')
    assert.deepEqual(
      advice.queue.map((s) => s.id),
      ['file'],
    )
    const other = inks.find((id) => id !== saved)
    const actions = [context(plan, other), context(plan, saved), ...inks, context('ctx-stock', 'low'), 'file']
    const trial = projectPlan(press, direct, 'archive', actions, { feasible: true })
    assert.ok(trial.actions.slice(0, 4).every((a) => a.status === 'barrier' && a.state === 'verifyCredit'))
    assert.deepEqual(trial.actions[4].impacts, [])
    assert.equal(trial.actions[5].status, 'applied')
    assert.equal(trial.time.estimated, 1)
    assert.deepEqual([...trial.known.keys()].sort(), ['file', 'stamp'])
    assert.ok(!trial.choices.some((c) => c.id === plan))
    assert.ok(!trial.candidates.some((c) => inks.includes(c.id)))
    assert.deepEqual(trial.branches, [])
    assert.deepEqual(direct, before)
  }
})

// A print stays on the sheet when the ink runs out. No choice or receipt
// is needed to see the print, even if the press is no longer accessible.
const print = {
  steps: [
    {
      id: 'print',
      title: 'Black print',
      description: 'Press the black key.',
      safe: { display: 'protected', finish: 'Check the square on the sheet.', explicitReveal: true },
      adapt: { hold: { by: 'empty' } },
    },
  ],
  awards: [],
  settings: press.settings,
  variants: press.variants,
}

test('an observed result can be recorded and withdrawn while the current action stays on hold', () => {
  for (const stock of ['full', 'low', 'todo']) {
    const direct = merge({}, { 'ctx-stock': stock }, 1)
    const guide = projectGuide(print, direct)
    const progress = resolveProgress(print, direct)
    const advice = guidance(guide, progress, direct, 'everything')
    assert.equal(advice.question?.id, stock === 'todo' ? 'ctx-stock' : undefined)
    assert.deepEqual(
      advice.queue.map((s) => s.id),
      stock === 'full' ? ['print'] : [],
    )
    const trial = projectPlan(print, direct, 'everything', ['print'], { feasible: true })
    assert.equal(trial.actions[0].status, stock === 'full' ? 'applied' : 'barrier')
    assert.ok(canRecordEvidence(guide, progress.known, guide.steps[0]))
    const saved = examine(print, direct, { print: 'done' }, 2)
    assert.ok(!saved.blocked)
    assert.deepEqual(saved.next, { ...direct, print: { status: 'done', at: 2 } })
    assert.deepEqual(examine(print, saved.next, { print: 'todo' }, 3).next, direct)
  }
})

test('a separate observation survives withdrawal of its witness without revealing the subject', () => {
  const game = {
    ...print,
    awards: [{ id: 'plaque' }],
    rules: [{ target: 'print', from: ['plaque'], reason: 'Only a printed sheet earns a plaque.' }],
  }
  const direct = merge({}, { plaque: 'done' }, 1)
  const progress = resolveProgress(game, direct)
  assert.equal(progress.proofs.print.manual, false)
  const guide = projectGuide(game, direct)
  assert.ok(canRecordEvidence(guide, progress.known, guide.steps[0]))
  const saved = examine(game, direct, { print: 'done' }, 2)
  assert.ok(!saved.blocked && !saved.needsReview)
  assert.equal(resolveProgress(game, saved.next).proofs.print.manual, true)
  const corrected = examine(game, saved.next, { plaque: 'todo' }, 3).next
  assert.deepEqual(corrected, { print: { status: 'done', at: 2 } })
  for (const items of [direct, saved.next, corrected]) {
    const strict = protectCatalog(guide, items, { mode: 'strict' }).guide.steps[0]
    assert.ok(strict.covered)
    assert.equal(strict.title, 'Step 01')
    assert.equal(strict.finish, undefined)
    const guided = protectCatalog(guide, items, { mode: 'guided' }).guide.steps[0]
    assert.ok(guided.covered)
    assert.equal(guided.title, 'Step 01')
    assert.equal(guided.finish, print.steps[0].safe.finish)
  }
})

test('unknown identity, disclosure and membership still block even when a hold is also unresolved', () => {
  for (const [field, other] of [
    ['title', 'Another print'],
    ['safe', { display: 'open' }],
    ['outside', true],
  ]) {
    const step = print.steps[0]
    const adapt = { ...step.adapt, [field]: { by: 'delay', cases: { 4: step[field] ?? false, 8: other } } }
    const game = { ...print, steps: [{ ...step, adapt }] }
    const guide = projectGuide(game, {})
    assert.deepEqual(guide.steps[0].unresolved, ['hold', field])
    const { known } = resolveProgress(game, {})
    for (const mode of ['strict', 'guided', 'off']) {
      const safe = protectCatalog(guide, {}, { mode }).guide
      assert.ok(!canRecordEvidence(safe, known, safe.steps[0]))
    }
  }
})

test('an unknown hold permits reporting a compatible option with or without a receipt', () => {
  const direct = merge({}, { file: 'done' }, 1)
  const { known, guide } = view(press, direct)
  for (const mode of ['strict', 'guided', 'off']) {
    const safe = protectCatalog(guide, direct, { mode }).guide
    const [ink, other, sheet] = safe.steps
    assert.ok(ink.pending)
    const allowed = (step) => canRecordEvidence(safe, known, step)
    assert.ok(allowed(ink))
    assert.ok(allowed(other))
    for (const field of ['minutes', 'media', 'help', 'payout']) {
      assert.ok(allowed({ ...ink, unresolved: ['hold', field] }))
    }
    assert.ok(allowed(sheet))
    assert.ok(!allowed(undefined))
    assert.ok(!allowed({ ...ink, platformNeeded: true }))
    assert.ok(!allowed({ ...ink, outside: true }))
    assert.ok(!allowed({ ...ink, unresolved: undefined }))
    assert.ok(!allowed({ ...ink, unresolved: [] }))
    for (const field of ['outside', 'title', 'description', 'safe', 'window', 'access', 'area']) {
      assert.ok(!allowed({ ...ink, unresolved: ['hold', field] }))
    }
    assert.ok(canRecordEvidence(safe, resolveProgress(press, {}).known, ink))
    assert.ok(!canRecordEvidence(safe, view(press, merge(direct, { red: 'done' }, 2)).known, ink))
  }
})

test('a late receipt confirms the actual method and removing the last proof reopens the choice', () => {
  const start = merge({}, { file: 'done', 'ctx-stock': 'low', [plan]: 'red' }, 1)
  const named = examine(press, start, { black: 'done' }, 2)
  assert.ok(!named.blocked)
  const saved = view(press, named.next)
  assert.equal(saved.comparison.recorded, 'black')
  assert.ok(saved.comparison.rows.every((row) => row.blocked && !row.rank && !row.timing))
  assert.ok(saved.totals.finished)
  assert.ok(examine(press, named.next, { red: 'done' }, 3).blocked)
  const corrected = examine(press, named.next, { black: 'todo' }, 4).next
  assert.ok(view(press, corrected).comparison.unidentified)
  const reopened = examine(press, corrected, { file: 'todo' }, 5).next
  const { comparison, advice } = view(press, reopened)
  assert.ok(!comparison.unidentified)
  assert.deepEqual(
    advice.queue.map((s) => s.id),
    ['red'],
  )
  assert.equal(comparison.rows[0].timing.typical, 8)
  assert.equal(comparison.rows[1].phase, 'hold')
  const cleared = merge(reopened, { [plan]: 'todo', 'ctx-stock': 'full' }, 6)
  assert.equal(view(press, cleared).advice.decision.id, 'ink')
})

test('a wider receipt can include one option without proving the exclusive choice elapsed', () => {
  const broader = {
    ...press,
    steps: [...press.steps, { id: 'sample' }, { id: 'receipt' }],
    constraints: [
      ...press.constraints,
      { when: 'receipt', members: ['sample', 'black'], min: 1, reason: 'Samples also count.' },
    ],
  }
  const direct = merge({}, { receipt: 'done', 'ctx-stock': 'full' }, 1)
  const { guide, known, comparison } = view(broader, direct)
  assert.ok(verifyEntries(guide, known).has('black'))
  assert.equal(creditMinimum(known, inks).unnamed, 0)
  assert.ok(!comparison.unidentified)
  assert.ok(comparison.rows.find((r) => r.id === 'red').rank)
  assert.ok(projectPlan(broader, direct).choices.some((c) => c.id === plan && c.value === 'red'))
})

test('an unnamed credit does not retire a reversible preference or settle an independent choice', () => {
  const pair = ['brush', 'roller']
  const game = {
    ...press,
    steps: [...press.steps, ...pair.map((id) => ({ id, manual: true, minutes: 3 }))],
    decisions: [
      { ...decision, id: 'style', preference: true, options: inks.map(option) },
      { ...decision, id: 'tool', options: pair.map(option) },
    ],
    exclusive: [pair],
  }
  const direct = merge({}, { file: 'done', 'ctx-stock': 'full' }, 1)
  const { guide, known, comparison } = view(game, direct)
  assert.equal(creditMinimum(known, inks).unnamed, 1)
  assert.ok(!comparison.unidentified)
  assert.ok(comparison.rows.every((row) => row.rank))
  const other = compareDecision(guide, known, 'everything', game.decisions[1])
  assert.ok(!other.unidentified)
  assert.ok(other.rows.every((row) => row.rank))
  assert.ok(projectPlan(game, direct).choices.some((c) => c.id === 'ctx-plan:tool'))
})

test('only compatible past methods can represent a missing named check', () => {
  const three = ['silver', ...inks]
  const game = {
    ...press,
    steps: [{ id: 'silver', minutes: 1, adapt: { hold: { by: 'empty' } } }, ...press.steps],
    decisions: [{ ...decision, options: three.map(option) }],
    exclusive: [three],
  }
  const direct = merge({}, { file: 'done', [plan]: 'silver' }, 1)
  const { guide, known, comparison, totals } = view(game, direct)
  assert.ok(!canRecordEvidence(guide, known, guide.steps[0]))
  assert.deepEqual(
    comparison.rows.filter((r) => r.phase === 'verify').map((r) => r.id),
    inks,
  )
  assert.ok(comparison.rows.every((r) => r.blocked && r.timing === null))
  assert.ok(!totals.credits.includes('silver'))
  assert.equal(fieldReport(game, direct).status, 'verify')
})
