import { compileVariants, same } from './scenarios.js'

// Current rules and route preferences belong to this catalog. A matching name
// in another game has no meaning here. Keys are stable across reordering.
export const settingKey = (axis) => 'ctx-' + axis.id
export const planKey = (d) => d.planKey ?? 'ctx-plan:' + d.id
export const weightKey = (d) => d.weightKey ?? 'ctx-weight:' + d.id
export const panelKey = (d) => 'choice:' + (d.panel ?? d.id)
export const decisionFor = (game, key) => game.decisions?.find((d) => planKey(d) === key)
// A native checklist earns its own focus only when it can finish at a
// different point from the whole compatible list.
export const separateWorld = (guide) =>
  guide.steps.some((s) => s.world) &&
  !!(guide.awards?.length || guide.exclusive?.length || guide.steps.some((s) => !s.world))

export function scenarioFields(game, priorities = true) {
  return [
    ...(game.settings || []).map((axis) => [settingKey(axis), new Set(Object.keys(axis.values))]),
    ...(game.decisions || []).flatMap((d) => [
      [planKey(d), new Set(d.options.map((o) => o.id))],
      ...(priorities ? [[weightKey(d), new Set(d.criteria.map((c) => c.key))]] : []),
    ]),
  ]
}
export function optionNames(game) {
  return Object.fromEntries([
    ...Object.values(game.context?.axes || {})
      .filter((a) => a.key && a.label)
      .map((a) => [a.key, a.label]),
    ...(game.settings || []).map((axis) => [settingKey(axis), axis.label]),
    ...(game.decisions || []).flatMap((d) => [
      [planKey(d), d.label],
      [weightKey(d), d.label + ' · Priority'],
    ]),
  ])
}
export function optionLabel(game, id, value, label, guarded) {
  if (value == null || value === 'todo') return 'Not recorded'
  const axis = game.settings?.find((a) => settingKey(a) === id)
  const priority = game.decisions?.find((d) => weightKey(d) === id)
  const historical = Object.values(game.context?.axes || {}).find((a) => a.key === id)
  if (historical?.labels && Object.hasOwn(historical.labels, value)) return historical.labels[value]
  if (decisionFor(game, id)) return label(value)
  if (axis) return axis.values[value] || 'Earlier setting'
  if (priority) return priority.criteria.find((c) => c.key === value)?.label || 'Earlier priority'
  if (id === 'ctx-platform') return game.platforms?.find((p) => p.id === value)?.label || 'Earlier platform'
  if (guarded && (id.startsWith('ctx-') || id.startsWith('history:'))) return 'Saved setting'
  if (value === 'pin') return 'Priority'
  if (value === 'later') return 'Saved for later'
  return String(value)
}

// An edition-specific fact cannot belong to an incompatible run. A game with
// shared progress across platforms needs separately authored transfer evidence.
const histories = new WeakMap()
export function historyModel(guide) {
  const game = baseline(guide)
  if (histories.has(game)) return histories.get(game)
  const rows = [...game.steps, ...(game.awards || [])].filter((s) => s.platforms)
  const axes = { ...game.context?.axes }
  const inputs = game.rules || []
  const result = { axes, rules: inputs, limits: [] }
  if (rows.length) {
    const ids = (game.platforms || []).map((p) => p.id)
    const existing = Object.entries(axes).find(([, v]) => v.key === 'ctx-platform')
    const axis = existing?.[0] ?? 'platform'
    if (
      axes[axis] &&
      (axes[axis].key !== 'ctx-platform' ||
        axes[axis].values.length !== ids.length ||
        !ids.every((id) => axes[axis].values.includes(id)))
    )
      throw Error('Platform history must match the roster')
    axes[axis] = { ...axes[axis], key: 'ctx-platform', values: ids }
    const byId = new Map(rows.map((r) => [r.id, r.platforms]))
    for (const row of rows) {
      if (
        !Array.isArray(row.platforms) ||
        !row.platforms.length ||
        row.platforms.some((id) => !ids.includes(id))
      )
        throw Error('Unknown platform on ' + row.id)
      for (const platform of ids)
        if (!row.platforms.includes(platform))
          result.limits.push({
            members: [row.id],
            max: 0,
            context: { [axis]: platform },
            reason:
              'This check belongs to a different platform. Review the platform or use a separate playthrough.',
          })
    }
    // Scope the consequence, including each individual grant of an ordered
    // sequence. A shared receipt can establish the order on any platform.
    result.scopeGrant = (r) => {
      const roster = byId.get(r.target)
      if (!roster) return [r]
      if (
        r.context !== undefined &&
        (!r.context || typeof r.context !== 'object' || Array.isArray(r.context))
      )
        throw Error('Invalid history condition')
      if (r.context && Object.hasOwn(r.context, axis)) {
        if (!roster.includes(r.context[axis]))
          throw Error('Award or step cannot exist on this platform: ' + r.target)
        return [r]
      }
      return roster.map((id) => ({ ...r, context: { ...r.context, [axis]: id } }))
    }
    result.rules = inputs.flatMap(result.scopeGrant)
  }
  histories.set(game, result)
  return result
}
export function observedHistory(guide, direct) {
  return Object.fromEntries(
    Object.entries(historyModel(guide).axes).flatMap(([axis, { key, values }]) =>
      key && values.includes(direct[key]?.status) ? [[axis, direct[key].status]] : [],
    ),
  )
}
export const historyFields = (guide) =>
  Object.values(guide.context?.axes || {})
    .filter(({ key }) => key && key !== 'ctx-platform')
    .map(({ key, values }) => [key, new Set(values)])

export function conditions(guide, direct) {
  return Object.fromEntries(
    (guide.settings || []).flatMap((axis) => {
      const value = direct[settingKey(axis)]?.status ?? axis.default
      return value === undefined ? [] : [[axis.id, value]]
    }),
  )
}
export function platformOf(guide, direct) {
  const options = guide.platforms ?? []
  const active = direct['ctx-platform']?.status
  return (
    options.find((p) => p.id === active) ??
    (active === undefined && options.length === 1 ? options[0] : undefined)
  )
}

// Keep one projection per recent context, always from the immutable baseline.
// Components are independent, so a dozen unrelated axes do not create an
// exponential table. Use one component for attributes that actually interact.
const origins = new WeakMap()
const projectedRows = new WeakMap()
export const rowCatalog = (row) => projectedRows.get(row)
export const baseline = (guide) => origins.get(guide) || guide
const compiled = new WeakMap()
const take = (record, ids) =>
  Object.fromEntries(ids.filter((id) => Object.hasOwn(record, id)).map((id) => [id, record[id]]))
export function variantsOf(guide) {
  const game = baseline(guide)
  if (!compiled.has(game)) {
    const settings = Object.fromEntries((game.settings || []).map((s) => [s.id, Object.keys(s.values)]))
    if (game.platforms?.length) settings.platform = game.platforms.map((p) => p.id)
    const outputs = new Map()
    const parts = (game.variants || []).map((spec) => {
      const axes = take(settings, spec.axes)
      if (Object.keys(axes).length !== spec.axes.length) throw Error('Invalid axes in ' + spec.id)
      const engine = compileVariants({ ...spec, axes })
      for (const field of Object.keys(spec.base)) {
        if (outputs.has(field)) throw Error('Repeated variant output ' + field)
        outputs.set(field, spec.id)
      }
      return { spec, engine }
    })
    compiled.set(game, { settings, parts, outputs, views: new Map() })
  }
  return compiled.get(game)
}

export function canMute(guide, step) {
  const binding = step.adapt?.window
  if (!binding) return !!step.window && step.window.priority !== 'critical'
  const { parts, outputs } = variantsOf(guide)
  const part = parts.find(({ spec }) => spec.id === outputs.get(binding.by))
  if (!part) return false
  return part.engine.inspect().possible.some(({ values }) => {
    const value = values[binding.by]
    const window = binding.cases ? binding.cases[String(value)] : value
    return !!window && window.priority !== 'critical'
  })
}

// Bind only named, predeclared values. No expressions or code in game data.
// When an input is unknown, keep what is invariant and pause affected steps.
// A missing estimate is harmless. An unknown location, rule or deadline
// can make a suggestion wrong. Keep a neutral authored cue in either case.
export const optionalDetail = (field) => ['minutes', 'media', 'payout', 'help'].includes(field)
function adapt(row, values, platform, candidates) {
  let result = row
  if (row.adapt) {
    result = { ...row }
    const unresolved = []
    for (const [field, { by, cases }] of Object.entries(row.adapt)) {
      const convert = (key) => {
        if (cases && !Object.hasOwn(cases, String(key)))
          throw Error('Missing case for ' + row.id + '.' + field)
        return cases ? cases[String(key)] : key
      }
      const variants = Object.hasOwn(values, by) ? [convert(values[by])] : candidates.get(by)?.map(convert)
      if (!variants?.length) throw Error('Unbound output ' + by)
      const [value] = variants
      if (!variants.every((v) => same(v, value))) {
        if (!['title', 'description', 'safe'].includes(field)) delete result[field]
        unresolved.push(field)
        if (field === 'window') result.possibleWindows = variants.filter(Boolean)
        continue
      }
      if (value === null) delete result[field]
      else result[field] = value
    }
    if (unresolved.length) {
      result.unresolved = unresolved
      result.pending = unresolved.some((k) => !optionalDetail(k))
    }
  }
  if (row.platforms && !row.platforms.includes(platform)) {
    result = { ...result, outside: true, platformNeeded: !platform }
  }
  return result
}
export function applyScenario(guide, context = {}) {
  const original = baseline(guide)
  const { settings, parts, views } = variantsOf(original)
  for (const [axis, value] of Object.entries(context))
    if (!Object.hasOwn(settings, axis) || !settings[axis].includes(value))
      throw Error('Invalid context for ' + axis)
  const key = JSON.stringify(Object.keys(settings).map((id) => context[id] ?? null))
  if (views.has(key)) return views.get(key)
  const values = {},
    candidates = new Map()
  for (const { spec, engine } of parts) {
    const part = engine.inspect(take(context, spec.axes))
    Object.assign(values, part.common)
    for (const field of part.unresolved)
      candidates.set(
        field,
        part.possible.map((row) => row.values[field]),
      )
  }
  const project = (row) => {
    const result = adapt(row, values, context.platform, candidates)
    if (row.adapt) projectedRows.set(result, original)
    return result
  }
  const view = Object.freeze({
    ...original,
    steps: Object.freeze(original.steps.map(project)),
    awards: Object.freeze((original.awards || []).map(project)),
    platform: context.platform,
    scenario: Object.freeze(values),
  })
  origins.set(view, original)
  if (views.size >= 32) views.delete(views.keys().next().value)
  views.set(key, view)
  return view
}
export function projectGuide(guide, direct) {
  const context = conditions(guide, direct)
  const platform = platformOf(guide, direct)
  if (
    platform &&
    ((guide.variants || []).some((c) => c.axes.includes('platform')) ||
      guide.steps.some((s) => s.platforms) ||
      guide.awards?.some((s) => s.platforms))
  )
    context.platform = platform.id
  return applyScenario(guide, context)
}
export function supportedScenario(guide, direct) {
  try {
    projectGuide(guide, direct)
    return true
  } catch {
    return false
  }
}
