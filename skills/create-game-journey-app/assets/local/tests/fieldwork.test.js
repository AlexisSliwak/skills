import { example } from './example.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { merge } from '../server/store.js'
import { projectGuide } from '../server/contexts.js'
import { resolveProgress } from '../server/progress.js'
import { checklist, recommend, goalsFor } from '../src/planner.js'
import { fieldReport, planLimit, projectPlan } from '../src/fieldwork.js'

const freeze = (o) => {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o)
    Object.values(o).forEach(freeze)
  }
  return o
}
const load = () => JSON.parse(readFileSync(example('guide')))
const guide = freeze(load())
const mark = (...ids) => freeze(merge({}, Object.fromEntries(ids.map((id) => [id, 'done'])), 1))
const find = (report, id) => report.remaining.find((r) => r.id === id)
const statuses = (plan) => plan.actions.map((a) => a.status)

test('groups partition the exact remaining credits for every goal and path', () => {
  const histories = [
    [],
    ['start'],
    ['pass'],
    ['courier', 'pass'],
    ['courier', 'award:pair'],
    ['trade', 'summit'],
    ['delivery', 'trade'],
    ['award:all', 'award:peak', 'award:rescue'],
  ]
  for (const ids of histories)
    for (const { id: goal } of goalsFor(guide))
      for (const path of [undefined, 'trade']) {
        const state = path ? merge(mark(...ids), { 'ctx-path': path }, 2) : mark(...ids)
        const report = fieldReport(guide, state, goal)
        const totals = checklist(guide, resolveProgress(guide, state).known, goal, path)
        const rows = report.groups.flatMap((g) => g.rows.map((r) => r.id))
        assert.equal(rows.length, totals.total - totals.count)
        assert.equal(new Set(rows).size, rows.length)
        assert.deepEqual([report.count, report.total], [totals.count, totals.total])
        assert.ok(report.otherPath.every((r) => !rows.includes(r.id)))
      }
})

test('only contradictory evidence is a lockout. A passed or uncertain window needs verification', () => {
  const past = fieldReport(guide, mark('pass'), 'awards')
  assert.equal(past.status, 'verify')
  assert.deepEqual([find(past, 'award:rescue').status, find(past, 'award:rescue').via], ['verify', 'courier'])
  const unsure = fieldReport(guide, mark('courier', 'award:pair'), 'awards')
  assert.equal(find(unsure, 'award:rescue').via, 'delivery')
  assert.equal(unsure.status, 'verify')
  const sold = fieldReport(guide, mark('trade'), 'awards')
  assert.equal(sold.status, 'blocked')
  assert.deepEqual(find(sold, 'award:rescue').causes, ['trade'])
  assert.notEqual(find(sold, 'award:all').status, 'blocked')
  // The world goal is unaffected by the same decision.
  assert.equal(fieldReport(guide, mark('trade'), 'world').status, 'open')
})

test('withdrawing the responsible check reopens the path', () => {
  const corrected = merge(mark('courier', 'pass', 'trade'), { trade: 'todo' }, 3)
  const report = fieldReport(guide, corrected, 'awards')
  assert.equal(report.status, 'window')
  assert.equal(find(report, 'award:rescue').action, 'delivery')
})

test('health covers fresh, paused, reached and conflicting saves', () => {
  assert.equal(fieldReport(guide, {}, 'awards').status, 'open')
  const paused = fieldReport(guide, mark('pass'), 'everything')
  assert.deepEqual([find(paused, 'lookout').status, find(paused, 'lookout').action], ['waiting', 'east'])
  const done = fieldReport(guide, mark('award:all'), 'world')
  assert.deepEqual([done.status, done.groups.length, done.stops.length], ['reached', 0, 0])
  const conflict = fieldReport(guide, mark('delivery', 'trade'), 'awards')
  assert.equal(conflict.status, 'conflict')
  assert.ok(conflict.remaining.length && conflict.remaining.every((r) => r.status === 'unknown'))
  assert.deepEqual(projectPlan(guide, mark('delivery', 'trade'), 'awards', ['east']).candidates, [])
})

test('cleanup respects critical cutoffs, alternate sources, deferrals and unavailable content', () => {
  const start = fieldReport(guide, mark('start'), 'awards')
  assert.equal(find(start, 'award:pair').action, 'courier')
  assert.equal(start.stops[0].id, 'courier')
  assert.equal(find(fieldReport(guide, mark('start'), 'world'), 'east').action, 'pass')
  assert.equal(find(fieldReport(guide, mark('pass')), 'compass').status, 'alternate')
  const later = merge(mark('pass'), { west: 'later' }, 2)
  assert.equal(find(fieldReport(guide, later, 'world'), 'west').status, 'deferred')
  const outside = merge(mark('pass'), { 'ctx-difficulty': 'expert', 'ctx-water': 'flooded' }, 2)
  const report = fieldReport(guide, outside)
  assert.ok(!find(report, 'calibrate'))
  assert.deepEqual(statuses(projectPlan(guide, outside, 'everything', ['calibrate'])), ['unsupported'])
})

test('a preview applies actions in order and explains barriers without assuming their prerequisites', () => {
  const plan = projectPlan(guide, mark('start'), 'awards', ['pass', 'delivery', 'east', 'north', 'summit'])
  assert.deepEqual(statuses(plan), ['applied', 'barrier', 'applied', 'applied', 'applied'])
  assert.deepEqual(plan.actions[0].effects.closing, ['case', 'courier'])
  assert.equal(plan.actions[1].state, 'verify')
  assert.ok(!plan.known.has('courier'))
  assert.deepEqual(plan.implied, ['award:pair', 'award:peak'])
  assert.deepEqual(plan.totals.find((t) => t.goal === 'awards').after, [2, 4])
  assert.deepEqual(statuses(projectPlan(guide, mark('start'), 'awards', ['case', 'compass', 'nope'])), [
    'applied',
    'done',
    'unsupported',
  ])
  const many = projectPlan(guide, {}, 'world', Array(planLimit + 3).fill('start'))
  assert.equal(many.actions.length, planLimit)
})

test('both branches show their own consequences and a second branch is refused', () => {
  const state = mark('courier', 'pass')
  const [options] = projectPlan(guide, state, 'awards', []).branches
  const [delivery, trade] = options
  assert.deepEqual([delivery.id, trade.id], ['delivery', 'trade'])
  assert.deepEqual(delivery.ruledOut, ['trade'])
  assert.deepEqual(trade.ruledOut, ['delivery', 'signal', 'award:rescue'])
  assert.equal(trade.status.after, 'blocked')
  assert.equal(delivery.next.id, 'signal')
  const both = projectPlan(guide, state, 'awards', ['trade', 'delivery'])
  assert.deepEqual(statuses(both), ['applied', 'conflict'])
  assert.deepEqual(both.actions[1].causes, ['trade'])
  assert.equal(both.branches.length, 0)
})

test('time matches the planner and a missing estimate stays missing', () => {
  for (const ids of [['start'], ['pass'], ['courier', 'pass']])
    for (const context of ['normal', 'expert']) {
      const state = merge(mark(...ids), { 'ctx-difficulty': context }, 1)
      const queue = recommend(projectGuide(guide, state), resolveProgress(guide, state), state)
      for (const s of queue)
        assert.deepEqual(projectPlan(guide, state, 'everything', [s.id]).actions[0].timing, s.timing, s.id)
    }
  const partial = load()
  delete partial.steps.find((s) => s.id === 'east').minutes
  const plan = projectPlan(partial, mark('pass'), 'world', ['east', 'north'])
  assert.deepEqual([plan.time.estimated, plan.time.unestimated], [1, 1])
  assert.equal(plan.actions[0].timing, null)
  const stop = fieldReport(partial, mark('pass'), 'world').stops.find((s) => s.id === 'east')
  assert.equal(stop.timing, null)
})

test('saving a critical quest for later keeps its cutoff and every dependent warning', () => {
  const later = merge(mark('start'), { courier: 'later' }, 2)
  const report = fieldReport(guide, later, 'awards')
  assert.equal(report.status, 'window')
  assert.deepEqual(
    report.windows.filter((r) => r.inGoal).map((r) => [r.id, r.status, r.via, r.critical, r.deferred]),
    ['courier', 'delivery', 'signal'].map((id) => [id, 'window', 'courier', true, true]),
  )
  // Cleanup still respects the deferral.
  assert.equal(find(report, 'award:rescue').status, 'deferred')
  assert.deepEqual(find(report, 'award:rescue').alert, { status: 'window', via: 'courier' })
  const handoff = merge(mark('courier', 'pass'), { delivery: 'later' }, 2)
  assert.equal(fieldReport(guide, handoff, 'awards').status, 'window')
  // An unrelated goal keeps the warning outside its own list.
  const world = fieldReport(guide, later, 'world')
  assert.equal(world.status, 'open')
  assert.ok(world.windows.some((r) => r.id === 'courier' && !r.inGoal && r.status === 'window'))
  // A saved return visit stays visible, and a step without a cutoff adds no alarm.
  const story = fieldReport(guide, merge(mark('pass'), { lookout: 'later' }, 2))
  const visit = story.windows.find((r) => r.id === 'lookout')
  assert.deepEqual([visit.status, visit.deferred], ['waiting', true])
  const west = fieldReport(guide, merge(mark('pass'), { west: 'later' }, 2), 'world')
  assert.deepEqual([west.status, find(west, 'west').alert], ['open', null])
})

const set = (id, value) => ({ type: 'context', id: 'ctx-' + id, value })
const account = (plan, key) => plan.money.find((m) => m.key === key)

test('an upgrade charges its price for the active rules exactly once', () => {
  const owned = mark('compass')
  const up = { type: 'upgrade', id: 'calibrate' }
  for (const [state, price] of [
    [owned, 2],
    [merge(owned, { 'ctx-difficulty': 'expert' }, 2), 4],
  ])
    for (const entry of ['calibrate', { type: 'step', id: 'calibrate' }, up]) {
      const plan = projectPlan(guide, state, 'everything', [entry, up])
      assert.deepEqual(statuses(plan), ['applied', 'done'])
      assert.deepEqual(plan.actions[0].cost, { spend: [['tokens', price]], earn: [], unknown: false })
      assert.deepEqual(plan.money, [
        { key: 'tokens', start: null, spent: price, earned: 0, required: price, net: -price, end: null },
      ])
      assert.equal(plan.actions[0].affordable, 'unknown')
    }
  const paid = projectPlan(guide, mark('calibrate'), 'everything', [up])
  assert.deepEqual([statuses(paid), paid.money], [['done'], []])
})

test('conditions, upgrades and payouts apply in the order of the plan', () => {
  const state = freeze(merge(mark('courier', 'pass', 'compass'), { 'ctx-difficulty': 'normal' }, 1))
  const expert = set('difficulty', 'expert')
  const after = projectPlan(guide, state, 'everything', [expert, 'calibrate', 'trade'])
  assert.deepEqual(statuses(after), ['applied', 'applied', 'applied'])
  assert.deepEqual([account(after, 'tokens').spent, account(after, 'coins').earned], [4, 12])
  const before = projectPlan(guide, state, 'everything', ['calibrate', 'trade', expert])
  assert.deepEqual([account(before, 'tokens').spent, account(before, 'coins').earned], [2, 8])
  // A condition is no step. It adds neither time nor a missing estimate.
  assert.deepEqual([before.time.estimated, before.time.unestimated], [2, 0])
  assert.ok(!before.known.has('ctx-difficulty'))
  // Going back restores the first price.
  const back = projectPlan(guide, state, 'everything', [expert, set('difficulty', 'normal'), 'calibrate'])
  assert.equal(account(back, 'tokens').spent, 2)
  assert.equal(
    projectPlan(guide, state, 'everything', [set('difficulty', 'normal')]).actions[0].status,
    'done',
  )
})

test('a changed condition lists its effects and the work it removes', () => {
  const state = mark('compass')
  const wet = projectPlan(guide, state, 'everything', [set('water', 'flooded')])
  assert.deepEqual(wet.actions[0].impacts, [
    { id: 'west', kind: 'moved' },
    { id: 'west', kind: 'time', before: 6, after: 7 },
  ])
  const hard = projectPlan(guide, state, 'everything', [set('difficulty', 'expert')]).actions[0].impacts
  assert.deepEqual(hard, [
    { id: 'calibrate', kind: 'price', before: [['tokens', 2]], after: [['tokens', 4]] },
    { id: 'signal', kind: 'time', before: 2, after: 6 },
    { id: 'trade', kind: 'payout', before: [['coins', 8]], after: [['coins', 12]] },
    { id: 'west', kind: 'time', before: 6, after: 9 },
  ])
  const both = projectPlan(guide, state, 'everything', [
    set('difficulty', 'expert'),
    set('water', 'flooded'),
    'calibrate',
  ])
  assert.deepEqual(statuses(both), ['applied', 'applied', 'unsupported'])
  assert.ok(both.actions[1].impacts.some((r) => r.id === 'calibrate' && r.kind === 'removed'))
  const totals = both.totals.find((t) => t.goal === 'everything')
  assert.equal(totals.after[1], totals.before[1] - 1)
  assert.deepEqual(both.money, [])
})

test('a known balance decides what the plan can pay, and an unknown one is never zero', () => {
  const state = mark('compass')
  const pay = (tokens, plan = ['calibrate']) =>
    projectPlan(guide, state, 'everything', plan, { balance: { tokens } })
  const enough = pay(2)
  assert.equal(enough.actions[0].affordable, 'yes')
  assert.equal(account(enough, 'tokens').end, 0)
  const poor = pay(1)
  assert.deepEqual([poor.actions[0].status, poor.actions[0].state], ['barrier', 'funds'])
  assert.deepEqual(poor.actions[0].short, [['tokens', 1]])
  assert.ok(!poor.known.has('calibrate'))
  assert.deepEqual([account(poor, 'tokens').spent, account(poor, 'tokens').end], [0, 1])
  assert.equal(pay(0).actions[0].state, 'funds')
  assert.equal(pay(3, [set('difficulty', 'expert'), 'calibrate']).actions[1].state, 'funds')
  for (const bad of [-1, NaN, Infinity, '2', null, undefined])
    assert.equal(pay(bad).actions[0].affordable, 'unknown')
  const offer = pay(1, []).candidates.find((c) => c.id === 'calibrate')
  assert.deepEqual([offer.type, offer.short], ['upgrade', [['tokens', 1]]])
  // The shop price has no source, so a later purchase can't be promised.
  const shop = projectPlan(guide, mark('pass'), 'everything', ['compass', 'calibrate'], {
    balance: { tokens: 5 },
  })
  assert.equal(shop.unpriced, 1)
  assert.deepEqual(
    shop.actions.map((a) => a.affordable),
    ['unknown', 'unsure'],
  )
})

test('each path shows its own payout under the previewed rules', () => {
  const state = mark('courier', 'pass')
  const coins = (plan) =>
    projectPlan(guide, state, 'everything', plan).branches[0].map((o) => account(o, 'coins')?.earned ?? 0)
  assert.deepEqual(coins([]), [0, 8])
  assert.deepEqual(coins([set('difficulty', 'expert')]), [0, 12])
})

test('typed entries reject unknown values, and a recorded choice settles the route plan', () => {
  const state = mark('courier', 'pass')
  const bad = [
    set('water', 'lava'),
    set('weight', 'coins'),
    { type: 'upgrade', id: 'east' },
    { type: 'gift', id: 'east' },
    null,
  ]
  const plan = projectPlan(guide, state, 'everything', bad)
  assert.ok(statuses(plan).every((s) => s === 'unsupported'))
  assert.deepEqual(plan.totals, projectPlan(guide, state).totals)
  const route = projectPlan(guide, state, 'everything', [set('path', 'trade')])
  assert.equal(route.next.id, 'trade')
  assert.ok(!route.known.has('trade'))
  const sold = projectPlan(guide, state, 'everything', ['trade', set('path', 'delivery')])
  assert.deepEqual([sold.actions[1].status, sold.actions[1].state], ['barrier', 'excluded'])
  assert.ok(!sold.choices.some((c) => c.id === 'ctx-path'))
  const offered = projectPlan(guide, state).choices.map((c) => c.id + ' ' + c.value)
  assert.deepEqual(offered, [
    'ctx-difficulty expert',
    'ctx-water flooded',
    'ctx-path delivery',
    'ctx-path trade',
  ])
})

test('a typed preview with a balance writes nothing', () => {
  const state = freeze(mark('courier', 'pass', 'compass'))
  const copy = structuredClone(state)
  const plan = freeze([set('water', 'flooded'), { type: 'upgrade', id: 'calibrate' }, 'trade'])
  const options = freeze({ balance: { tokens: 3 } })
  const first = projectPlan(guide, state, 'everything', plan, options)
  assert.deepEqual(projectPlan(guide, state, 'everything', plan, options), first)
  assert.deepEqual(state, copy)
  assert.deepEqual([account(first, 'tokens').end, account(first, 'coins').net], [1, 8])
})

test('repeated previews leave direct records, settings and the live result unchanged', () => {
  const state = freeze(merge(mark('courier', 'pass'), { 'ctx-path': 'delivery', west: 'pin' }, 4))
  const copy = structuredClone(state)
  const before = fieldReport(guide, state)
  const first = projectPlan(guide, state, 'everything', ['trade', 'east'])
  assert.deepEqual(projectPlan(guide, state, 'everything', ['trade', 'east']), first)
  assert.deepEqual(state, copy)
  assert.ok(!resolveProgress(guide, state).known.has('trade'))
  const { look, ...after } = fieldReport(guide, state)
  const { look: ignored, ...original } = before
  assert.deepEqual(after, original)
  // Accept the expanded view that the app may pass, without treating it as evidence.
  const { look: unused, ...expanded } = fieldReport(guide, resolveProgress(guide, state).items)
  assert.deepEqual(expanded, original)
})

test('the reachable projection cannot finance an upgrade with unknown funds or an unpriced shop stop', () => {
  const state = mark('compass')
  const plan = [set('difficulty', 'expert'), 'calibrate']
  const reach = (list, tokens) =>
    projectPlan(guide, state, 'everything', list, { feasible: true, balance: { tokens } })
  const unknown = reach(plan)
  assert.deepEqual(statuses(unknown), ['applied', 'barrier'])
  assert.equal(unknown.actions[1].state, 'balance')
  assert.equal(account(unknown, 'tokens').spent, 0)
  assert.equal(account(unknown, 'tokens').start, null)
  assert.ok(!unknown.known.has('calibrate'))
  assert.deepEqual(statuses(reach(plan, 3)), ['applied', 'barrier'])
  assert.deepEqual(statuses(reach([...plan].reverse(), 3)), ['applied', 'applied'])
  assert.equal(account(reach([...plan].reverse(), 3), 'tokens').end, 1)
  const shop = projectPlan(guide, mark('pass'), 'world', ['compass', 'calibrate'], {
    feasible: true,
    balance: { tokens: 10 },
  })
  assert.deepEqual(statuses(shop), ['barrier', 'barrier'])
  assert.equal(shop.actions[0].state, 'unpriced')
  assert.ok(!shop.known.has('compass'))
  assert.equal(
    projectPlan(guide, state, 'everything', plan, { feasible: false }).actions[1].affordable,
    'unknown',
  )
  assert.deepEqual(state, mark('compass'))
})
