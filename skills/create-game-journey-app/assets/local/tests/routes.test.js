import { example } from './example.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyScenario, conditions } from '../server/contexts.js'
import { allowedIds, profileOptions, validChangeSet, merge } from '../server/store.js'
import { resolveProgress } from '../server/progress.js'
import { examine, compensate } from '../server/events.js'
import { checklist, compareFork, recommend } from '../src/planner.js'
import { protectCatalog, protectNext } from '../src/spoilers.js'
const original = JSON.parse(readFileSync(example('guide')))
const get = (guide, id) => guide.steps.find((s) => s.id === id)
const mark = (...ids) => merge({}, Object.fromEntries(ids.map((id) => [id, 'done'])), 10)
const active = (direct) => applyScenario(original, conditions(original, direct))
const picks = (items, goal = 'everything') =>
  recommend(active(items), resolveProgress(original, items), items, goal)
const valid = (changes) =>
  validChangeSet({ request: 'fixture-plan-01', changes }, allowedIds(original), profileOptions(original))

test('all rule combinations change their documented facts and keep cross-context evidence intact', () => {
  const history = mark('calibrate', 'courier', 'pass')
  const baseline = resolveProgress(original, history)
  const previous = JSON.stringify(original)
  for (const [difficulty, water, travel, price, area] of [
    ['normal', 'dry', 6, 2, 'Shore'],
    ['normal', 'flooded', 7, 2, 'Ridge'],
    ['expert', 'dry', 9, 4, 'Shore'],
    ['expert', 'flooded', 11, null, 'Ridge'],
  ]) {
    const changes = { 'ctx-water': water, 'ctx-difficulty': difficulty }
    assert.ok(valid(changes))
    const update = examine(original, history, changes, 30)
    assert.equal(update.needsReview, false)
    const guide = active(update.next)
    const resolved = resolveProgress(guide, update.next)
    assert.deepEqual(resolved.known, baseline.known)
    assert.equal(get(guide, 'west').area, area)
    assert.equal(get(guide, 'west').minutes, travel)
    assert.equal(get(guide, 'compass').ranks?.recipes['2'][0][1] ?? null, price)
    assert.equal(get(guide, 'compass').method.place, water === 'dry' ? 'Ridge shop' : 'Gate stall')
    assert.equal(guide.scenario.strength, difficulty === 'normal' ? 3 : 5)
    const ok = checklist(guide, resolved.known, 'everything')
    assert.equal(
      ok.rows.some((r) => r.id === 'calibrate'),
      price !== null,
    )
    assert.ok(resolved.known.has('calibrate'))
    const raw = merge(mark('compass'), changes, 15)
    assert.equal(
      picks(raw).some((r) => r.id === 'calibrate'),
      price !== null,
    )
    const undo = compensate(update.entries, 40)
    assert.deepEqual(merge(update.next, undo.changes, 40, undo.times), history)
  }
  assert.equal(JSON.stringify(original), previous)
  assert.throws(() => applyScenario(original, { difficulty: 'expert', water: 'unknown' }))
  assert.equal(valid({ 'ctx-path': 'unknown' }), false)
  assert.equal(valid({ 'ctx-difficulty': 'impossible' }), false)
})

test('a plan can rank and schedule a decision but only a real irreversible action crosses a deadline', () => {
  const base = mark('courier', 'pass')
  const proposal = examine(original, base, { 'ctx-path': 'trade', 'ctx-weight': 'coins' }, 20)
  assert.ok(!proposal.needsReview)
  const s = proposal.next,
    guide = active(s),
    progress = resolveProgress(guide, s)
  assert.deepEqual(progress.known, resolveProgress(guide, base).known)
  const byGoal = compareFork(guide, progress.known, 'everything')
  const byFunds = compareFork(guide, progress.known, 'everything', 'coins')
  assert.equal(byGoal.rows[0].id, 'delivery')
  assert.equal(byFunds.rows[0].id, 'trade')
  assert.equal(byFunds.rows[0].ranks.awards, 2)
  const strict = protectCatalog(guide, s, { mode: 'strict', kept: [] }).guide
  const trade = picks(s).find((x) => x.id === 'trade')
  assert.equal(trade.decision, true)
  const masked = protectNext(trade, strict, progress.known)
  assert.deepEqual(masked.timing, trade.timing)
  assert.doesNotMatch(JSON.stringify(masked), /Mira|red seal|8 coins/)
  assert.ok(!picks(s).find((x) => x.id === 'delivery'))
  assert.ok(picks(s, 'awards').find((x) => x.id === 'delivery'))
  const alternate = compareFork(guide, progress.known, 'awards', 'coins').rows.find((r) => r.id === 'trade')
  assert.equal(alternate.rank, null)
  assert.equal(checklist(guide, progress.known, 'awards', 'trade').total, 4)
  const sale = examine(original, s, { trade: 'done' }, 30)
  assert.ok(sale.needsReview && sale.effects.closing.includes('delivery'))
  const after = merge(sale.next, { 'ctx-path': 'delivery' }, 40)
  assert.ok(!picks(after).some((r) => r.id === 'delivery' || r.id === 'signal'))
  assert.equal(compareFork(guide, resolveProgress(guide, after).known, 'everything').recorded, 'trade')
  const unsure = mark('courier', 'award:pair')
  assert.equal(
    compareFork(guide, resolveProgress(guide, unsure).known, 'everything').rows.find(
      (r) => r.id === 'delivery',
    ).rank,
    null,
  )
})
test('timing uses one inbound leg for a unique recent location and ranks comparable actions from one gate', () => {
  const s = merge(mark('pass'), { east: 'done' }, 20)
  const wet = merge(s, { 'ctx-water': 'flooded', 'ctx-difficulty': 'expert' }, 30)
  const west = (items) => picks(items, 'world').find((r) => r.id === 'west')
  assert.equal(west(s).timing.transit, 2)
  assert.equal(west(wet).timing.transit, 0)
  assert.equal(west(wet).timing.typical, 11)
  const atFork = (items) => compareFork(active(items), new Set(), 'everything', 'awards', 'time').rows
  assert.equal(atFork(s)[0].id, 'trade')
  assert.equal(atFork(s)[1].timing.typical, 4)
  assert.equal(atFork(wet)[1].timing.typical, 8)
  assert.equal(atFork(wet)[0].values.coins, 12)
})
test('authored context predictions and route criteria agree with actual runtime outputs', () => {
  const ledger = JSON.parse(readFileSync(example('planning')))
  const decision = ledger.decisions[0]
  const rows = ledger.components.find((c) => c.id === 'valley').cases
  for (const { at, expect } of rows) {
    const catalog = applyScenario(original, at)
    assert.deepEqual(catalog.scenario, expect)
    const results = compareFork(catalog, new Set(), 'everything')
    assert.deepEqual(new Set(results.rows.map((r) => r.id)), new Set(decision.options))
    assert.deepEqual(Object.keys(results.weights), Object.keys(decision.criteria))
    for (const r of results.rows)
      for (const [key, [min, max]] of Object.entries(decision.criteria))
        assert.ok(r.values[key] >= min && r.values[key] <= max)
  }
})
