import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileRules } from '../server/logic.js'
import { compareOptions, compileVariants, timeWindow } from '../server/scenarios.js'

const book = {
  axes: { rules: ['base', 'expert'], weather: ['dry', 'wet'] },
  base: { exists: true, stats: { power: 4 }, sources: ['quay'], minutes: 4, award: 'A' },
  layers: [
    { when: { rules: 'expert' }, set: { stats: { power: 8 }, minutes: 6 }, basis: 'fixture expert' },
    { when: { weather: 'wet' }, set: { sources: ['cave'], minutes: 7 }, basis: 'fixture wet' },
    {
      when: { rules: 'expert', weather: 'wet' },
      set: { exists: false, sources: [], minutes: null, stats: null },
      basis: 'fixture exception',
    },
  ],
}
test('unknown context only supports invariants, and a conjunction beats independent rules', () => {
  const rules = compileVariants(book)
  assert.deepEqual(rules.inspect().common, { award: 'A' })
  assert.deepEqual(rules.inspect({ weather: 'dry' }).common, { award: 'A', exists: true, sources: ['quay'] })
  assert.equal(rules.resolve({ rules: 'expert', weather: 'dry' }).values.stats.power, 8)
  assert.deepEqual(rules.resolve({ rules: 'expert', weather: 'wet' }).values, {
    exists: false,
    sources: [],
    stats: null,
    minutes: null,
    award: 'A',
  })
  assert.equal(rules.resolve({ rules: 'base', weather: 'wet' }).values.minutes, 7)
  assert.throws(() => rules.resolve({ rules: 'base' }), /context/)
  assert.throws(() => rules.inspect({ weather: 'storm' }), /context/)
  assert.throws(() => compileVariants({ ...book, layers: book.layers.slice(0, 2) }), /ambiguous/)
  const allowed = compileVariants({
    ...book,
    layers: book.layers.slice(0, 2),
    exclude: [book.layers[2].when],
  })
  assert.throws(() => allowed.inspect(book.layers[2].when), /unsupported/)
  assert.equal(allowed.inspect().possible.length, 3)
  assert.throws(() => compileVariants({ ...book, exclude: [book.layers[2].when] }), /unreachable/)
  assert.throws(() =>
    compileVariants({ ...book, layers: [{ when: { rules: 'expert' }, set: { typo: 42 }, basis: 'test' }] }),
  )
  assert.deepEqual(
    compileVariants({ ...book, layers: [...book.layers].reverse() }).inspect().common,
    rules.inspect().common,
  )
})
test('lower cost, ties, partial knowledge, exclusion, weighting and order have separate meanings', () => {
  const criteria = [
    { key: 'power', direction: 'max', weight: 1, min: 0, max: 10 },
    { key: 'cost', direction: 'min', weight: 1, min: 0, max: 100 },
  ]
  const options = [
    ['amber', 7, 10],
    ['red', 10, 60],
    ['blue', 7, 10],
    ['missing', null, 70],
    ['past', 10, 0],
  ].map(([id, power, cost]) => ({ id, values: { power, cost }, blocked: id === 'past' }))
  const byId = (a, id) => a.rows.find((s) => s.id === id)
  const base = compareOptions(criteria, options)
  assert.deepEqual(
    base.rows.map((r) => r.rank),
    [1, 1, 3, null, null],
  )
  assert.deepEqual(byId(base, 'amber').ranks, { power: 2, cost: 1 })
  assert.equal(byId(base, 'missing').score, null)
  assert.deepEqual(byId(base, 'past').ranks, {})
  assert.equal(compareOptions(criteria, options, { favor: ['power'] }).rows[0].id, 'red')
  const reordered = compareOptions(criteria, options, { sort: 'power' }).rows[0]
  assert.equal(reordered.id, 'red')
  assert.equal(reordered.rank, 3)
  assert.equal(byId(compareOptions(criteria, options.slice(0, 2)), 'amber').score, 80)
  assert.throws(() => compareOptions(criteria, [{ id: 'bad', values: { power: 11, cost: 0 } }]))
  assert.throws(() => compareOptions(criteria, options, { favor: ['power', 'power'] }))
})
import { duration, durationRange } from '../src/duration.js'

test('duration labels use seconds only when the estimates need them', () => {
  assert.equal(duration(0.25), '15 sec')
  assert.equal(duration(1.25), '1 min 15 sec')
  assert.equal(durationRange(timeWindow({ minutes: 0.25 })), '9–21 sec')
  assert.equal(durationRange(timeWindow({ minutes: 1.25 })), '48 sec–1 min 42 sec')
  assert.equal(durationRange({ low: 4, high: 7 }), '4–7 min')
  assert.equal(durationRange({ low: 0.001, high: 0.002 }), '<1 sec')
  assert.equal(durationRange({ low: 0.55, high: 0.999 }), '33 sec–1 min')
})

test('short tasks preserve their authored durations, even after travel or retries', () => {
  const short = timeWindow({ minutes: 0.25 })
  assert.equal(short.typical, 0.25)
  assert.ok(short.low > 0 && short.high < 1)
  assert.equal(timeWindow({ minutes: 1.25 }).typical, 1.25)
  const visit = timeWindow({ minutes: 0.25, factor: 2, transit: 0.125, retry: 0.25 })
  assert.equal(visit.task, 0.5)
  assert.equal(visit.typical, 0.875)
  assert.ok(visit.low <= 0.875 && visit.high >= 0.875)
})

test('time separates effort, one travel leg, retries and cautious bounds', () => {
  assert.deepEqual(timeWindow({ minutes: 6, factor: 2, transit: 2, retry: 3, spread: 0.5 }), {
    task: 12,
    transit: 2,
    repeat: 3,
    low: 7,
    typical: 17,
    high: 26,
  })
  for (const minutes of [1, 0.1, 4, 6, 30, 400]) {
    const w = timeWindow({ minutes })
    assert.ok(0 < w.low && w.low <= w.typical && w.typical <= w.high)
  }
  for (const minutes of [-1, 0, Infinity, NaN]) assert.throws(() => timeWindow({ minutes }))
})
test('compiled variants are independent snapshots and comparison scales reject invalid contracts', () => {
  const source = JSON.parse(JSON.stringify(book))
  const cases = compileVariants(source)
  const ctx = { rules: 'base', weather: 'dry' }
  source.base.stats.power = 777
  assert.equal(cases.resolve(ctx).values.stats.power, 4)
  assert.throws(() => {
    cases.inspect().possible[0].values.sources.push('side channel')
  }, TypeError)
  assert.throws(() => compileVariants({ axes: {}, base: { minutes: 4 }, layers: [] }))
  assert.throws(() => compileVariants({ ...book, base: { ...book.base, minutes: NaN } }))
  assert.throws(
    () => compileVariants({ ...book, axes: { large: Array.from({ length: 4097 }, (_, i) => String(i)) } }),
    /size/,
  )
  const option = [{ id: 'A', values: { time: 3 } }]
  const criterion = { key: 'time', min: 1, max: 10, weight: 1, direction: 'min' }
  for (const problem of [
    { key: 'fit' },
    { direction: 'ascending' },
    { max: 1 },
    { weight: 0 },
    { key: '' },
  ]) {
    assert.throws(() => compareOptions([{ ...criterion, ...problem }], option))
  }
  assert.throws(() => compareOptions([criterion], [{ values: { time: 2 } }]))
})
test('the same receipt can require a shared visit via different witnesses in each context', () => {
  const via = (source) => [
    { target: source, from: ['receipt'], reason: 'Only available source on this ruleset' },
    { target: 'visit', from: [source], reason: 'Both sources require the visit' },
  ]
  const catalog = compileVariants({
    axes: { rulesAtAcquisition: ['base', 'expert'] },
    base: { proofs: via('shop') },
    layers: [
      {
        when: { rulesAtAcquisition: 'expert' },
        set: { proofs: via('chest') },
        basis: 'fictional alternate source',
      },
    ],
  })
  const solve = (evidence, history) => {
    const closures = catalog
      .inspect(history)
      .possible.map(({ values }) => compileRules(values.proofs)(evidence))
    return new Set([...closures[0].known.keys()].filter((id) => closures.every((c) => c.known.has(id))))
  }
  assert.deepEqual(solve(['receipt'], {}), new Set(['receipt', 'visit']))
  assert.deepEqual(
    solve(['receipt'], { rulesAtAcquisition: 'expert' }),
    new Set(['receipt', 'chest', 'visit']),
  )
  assert.deepEqual(solve([], {}), new Set())
  assert.throws(() => solve(['receipt'], { plannedDifficulty: 'expert' }))
})
