// Resolve a small *interacting* component. Unrelated axes belong in separate
// components. A rule overrides a broader one only by refining its conditions.
const own = (o, k) => Object.hasOwn(o, k)
const matches = (context, when) => Object.entries(when).every(([key, v]) => context[key] === v)
function requireThat(valid, label) {
  if (!valid) throw new Error('Invalid ' + label)
}
const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const named = (key) => typeof key === 'string' && key.trim().length > 0 && key !== '__proto__'
const distinct = (a) => Array.isArray(a) && new Set(a).size === a.length
export const same = (a, b) =>
  a === b ||
  (record(a) &&
    record(b) &&
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([key, v]) => own(b, key) && same(b[key], v))) ||
  (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => same(v, b[i])))

// Keep returned alternatives independent of later authoring edits and UI
// branches. Only plain, finite catalog data can enter a rule component.
function snapshot(value) {
  if (Array.isArray(value)) return Object.freeze(value.map(snapshot))
  if (record(value)) {
    requireThat(
      Object.getPrototypeOf(value) === Object.prototype && Object.keys(value).every(named),
      'catalog record',
    )
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([k, v]) => [k, snapshot(v)])))
  }
  requireThat(
    value === null || ['boolean', 'string'].includes(typeof value) || Number.isFinite(value),
    'catalog value',
  )
  return value
}
export function compileVariants(specification) {
  const { axes, base, layers, exclude = [] } = snapshot(specification)
  requireThat(
    record(axes) &&
      record(base) &&
      Array.isArray(layers) &&
      Array.isArray(exclude) &&
      Object.keys(base).length,
    'component',
  )
  const names = Object.keys(axes)
  requireThat(names.length, 'axes')
  const valid = (when) =>
    record(when) && Object.entries(when).every(([k, v]) => own(axes, k) && axes[k].includes(v))
  for (const list of Object.values(axes))
    requireThat(distinct(list) && list.length && list.every(named), 'axis')
  const width = Object.values(axes).reduce((n, vs) => n * vs.length, 1)
  requireThat(width <= 4096, 'interaction size. Split independent components')
  for (const skip of exclude) requireThat(valid(skip) && Object.keys(skip).length, 'exclusion')
  for (const rule of layers) {
    requireThat(valid(rule.when) && Object.keys(rule.when).length, 'condition')
    requireThat(
      record(rule.set) && Object.keys(rule.set).length && Object.keys(rule.set).every((k) => own(base, k)),
      'output',
    )
    requireThat(typeof rule.basis === 'string' && rule.basis.trim(), 'basis')
  }
  const refine = (a, b) =>
    a !== b && Object.keys(a.when).length > Object.keys(b.when).length && matches(a.when, b.when)
  const resolved = [],
    used = new Set()
  function visit(context, i) {
    if (i < names.length) {
      const k = names[i]
      for (const v of axes[k]) visit({ ...context, [k]: v }, i + 1)
      return
    }
    if (exclude.some((x) => matches(context, x))) return
    const relevant = layers.filter((row) => matches(context, row.when))
    const values = { ...base },
      basis = {}
    for (const key of Object.keys(base)) {
      const rules = relevant.filter((row) => own(row.set, key))
      const winners = rules.filter((b) => !rules.some((a) => refine(a, b)))
      if (!winners.length) continue
      const output = winners[0].set[key]
      requireThat(
        winners.every((row) => same(row.set[key], output)),
        'ambiguous ' + key + ' for ' + JSON.stringify(context),
      )
      values[key] = output
      basis[key] = Object.freeze(winners.map((row) => row.basis))
      for (const rule of winners) used.add(rule)
    }
    resolved.push(
      Object.freeze({
        context: Object.freeze(context),
        values: Object.freeze(values),
        basis: Object.freeze(basis),
      }),
    )
  }
  visit({}, 0)
  requireThat(resolved.length > 0 && layers.every((row) => used.has(row)), 'unreachable variant')
  function inspect(partial = {}) {
    requireThat(valid(partial), 'context')
    const possible = resolved.filter((row) => matches(row.context, partial))
    requireThat(possible.length, 'unsupported combination')
    const common = {},
      unresolved = []
    for (const [key, value] of Object.entries(possible[0].values)) {
      if (possible.every((row) => same(row.values[key], value))) common[key] = value
      else unresolved.push(key)
    }
    return { common, unresolved, possible }
  }
  function resolve(context) {
    requireThat(valid(context) && names.every((k) => own(context, k)), 'incomplete context')
    const scenario = resolved.find((x) => matches(context, x.context))
    requireThat(!!scenario, 'unsupported combination')
    return scenario
  }
  return { resolve, inspect }
}

// Anchor scales in the question itself. Adding a worse alternative cannot
// change the relative values of existing ones. Missing never means zero.
export function compareOptions(criteria, options, { favor = [], sort = 'fit' } = {}) {
  const keys = criteria.map((c) => c.key)
  requireThat(
    distinct(keys) &&
      keys.length &&
      keys.every((k) => named(k) && k !== 'fit') &&
      distinct(options.map((o) => o.id)) &&
      options.every((o) => named(o.id) && record(o.values)),
    'comparison keys',
  )
  requireThat(
    distinct(favor) && favor.every((k) => keys.includes(k)) && (sort === 'fit' || keys.includes(sort)),
    'comparison preferences',
  )
  for (const c of criteria) {
    requireThat(
      Number.isFinite(c.min) &&
        Number.isFinite(c.max) &&
        Number.isFinite(c.max - c.min) &&
        c.max > c.min &&
        (c.direction === 'min' || c.direction === 'max') &&
        Number.isFinite(c.weight) &&
        c.weight > 0,
      'criterion ' + c.key,
    )
  }
  const rows = options.map((o) => ({ ...o, ranks: {}, contributions: {}, score: null, rank: null }))
  const weights = Object.fromEntries(criteria.map((c) => [c.key, c.weight * (favor.includes(c.key) ? 3 : 1)]))
  const total = Object.values(weights).reduce((a, b) => a + b, 0)
  requireThat(Number.isFinite(total), 'weight total')
  for (const row of rows) {
    let score = 0,
      complete = true
    for (const { key, min, max, direction } of criteria) {
      const value = row.values[key]
      if (value == null) {
        complete = false
        continue
      }
      requireThat(Number.isFinite(value) && value >= min && value <= max, 'rating ' + key)
      const fraction = direction === 'max' ? (value - min) / (max - min) : (max - value) / (max - min)
      const contribution = (fraction * weights[key]) / total
      row.contributions[key] = contribution
      score += contribution
    }
    // A slider may still show the known values of an excluded option.
    if (complete && !row.blocked) row.score = Math.round(score * 100)
  }
  const eligible = rows.filter((row) => !row.blocked)
  for (const row of eligible) {
    for (const { key } of criteria) {
      if (row.values[key] != null)
        row.ranks[key] =
          1 + eligible.filter((other) => other.contributions[key] > row.contributions[key]).length
    }
    if (row.score !== null)
      row.rank = 1 + eligible.filter((other) => other.score !== null && other.score > row.score).length
  }
  const place = (row) => (sort === 'fit' ? row.rank : row.ranks[sort]) ?? Infinity
  rows.sort((a, b) => Number(!!a.blocked) - Number(!!b.blocked) || place(a) - place(b) || 0)
  return { rows, weights }
}

// Optimistic, planning and cautious scenarios, in minutes. They are not
// independent probability estimates. Travel is one inbound leg per action.
export function timeWindow({ minutes, factor = 1, transit = 0, retry = 0, spread = 0.35 }) {
  requireThat(
    [minutes, factor].every((v) => Number.isFinite(v) && v > 0) &&
      [transit, retry, spread].every((v) => Number.isFinite(v) && v >= 0),
    'time input',
  )
  const task = minutes * factor
  const typical = task + transit + retry
  // Keep the author's precision. Round the bounds outwards, to seconds for short work.
  const units = [task, transit, retry].every(Number.isInteger) ? 1 : 60
  const earliest = task * (1 - Math.min(spread, 0.45)) + 0.6 * transit
  const latest = task * (1 + spread) + transit * 1.5 + retry * 1.5
  const low = Math.max(Math.min(task, 1 / units), Math.floor(earliest * units) / units)
  const bound = Math.ceil(latest * units)
  requireThat(task > 0 && Number.isSafeInteger(bound), 'time bound')
  const high = Math.max(typical, bound / units)
  return { low, typical, high, task, transit, repeat: retry }
}
