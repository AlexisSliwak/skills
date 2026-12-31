import { compareOptions, timeWindow } from '../server/scenarios.js'
import { planKey, baseline, optionalDetail, projectGuide, separateWorld } from '../server/contexts.js'
import { routeIndex, forGoal, creditCeiling, needsHistory } from './routes.js'
import {
  resolveProgress,
  affectsProof,
  directItems,
  rulesFor,
  proves,
  proofContext,
  remainingAccess,
  creditMinimum,
} from '../server/progress.js'
import { examine } from '../server/events.js'
import { orderedAwards } from '../server/chronology.js'
import { departed, excluded, muted, passed, paused, uncertainty, visitOrder } from '../server/deadlines.js'

// The index includes hidden and unresolved triggers. A preview can skip the
// solver only when the check changes neither proof nor a warning.
const indices = new WeakMap()
function indexOf(guide) {
  if (indices.has(guide)) return indices.get(guide)
  const triggers = new Set((guide.sequences || []).flatMap((s) => s.events))
  const possible = new Set()
  const rows = new Map(guide.steps.map((s) => [s.id, s]))
  for (const row of guide.steps) {
    if (row.consequence) triggers.add(row.id)
    if (row.possibleWindows?.length) possible.add(row.id)
    for (const w of [row.window, ...(row.possibleWindows || [])].filter(Boolean)) {
      triggers.add(w.until)
      if (w.pause) {
        triggers.add(w.pause.from)
        triggers.add(w.pause.until)
      }
      for (const id of Object.keys(w.passes || {})) triggers.add(id)
      for (const ids of Object.values(w.reached || {})) for (const id of ids) triggers.add(id)
      for (const t of [...(w.stops || []), ...(w.verify || [])]) for (const id of t.all) triggers.add(id)
    }
  }
  const vetoes = new Map()
  for (const d of guide.decisions || [])
    for (const option of d.options)
      for (const goal of option.blocks || []) {
        if (!vetoes.has(goal)) vetoes.set(goal, new Set())
        vetoes.get(goal).add(option.id)
      }
  const result = {
    triggers,
    rows,
    outside: new Set([...guide.steps, ...(guide.awards || [])].filter((s) => s.outside).map((s) => s.id)),
    possible,
    vetoes,
    guarded: !!(triggers.size || vetoes.size || constrained(guide)),
  }
  indices.set(guide, result)
  return result
}

// Only for an additive hypothetical check on a consistent state. Field
// tools read conflicts, new checks and warnings. All writes use examine.
export function planningImpact(guide, direct, id) {
  if (affectsProof(guide, id) || indexOf(guide).triggers.has(id))
    return examine(baseline(guide), direct, { [id]: 'done' }, 0)
  return { conflicts: [], conflictDetails: [], effects: { gained: [] } }
}

// Keep only consequences, never a copy of the entire save for every row.
// An implied end of a visit matters just as much as a direct one.
const forecasts = new WeakMap()
const clear = { blocked: false, uncertain: false, stops: [], closing: [], order: [], gained: [] }
export function routeGuard(guide, progress, id) {
  if (progress.conflicts?.length) return { ...clear, blocked: true }
  const direct = directItems(progress.items)
  if (!forecasts.has(progress)) {
    const rules = rulesFor(progress)
    forecasts.set(progress, { memo: new Map(), view: rules ? projectGuide(rules, direct) : guide })
  }
  const { memo, view } = forecasts.get(progress)
  const { guarded, possible, triggers } = indexOf(view)
  if (!guarded || progress.known.has(id) || (!triggers.has(id) && !affectsProof(view, id))) return clear
  if (!memo.has(id)) {
    const { conflicts, effects } = planningImpact(view, direct, id)
    memo.set(id, {
      blocked: conflicts.length > 0,
      uncertain: !!effects.verify?.some((key) => possible.has(key)),
      order: effects.order || [],
      gained: effects.gained || [],
      closing: effects.closing || [],
      stops: [...(effects.closing || []), ...(effects.pausing || []), ...(effects.verify || [])],
    })
  }
  return memo.get(id)
}

export function risks(guide, progress, id) {
  const { stops } = routeGuard(guide, progress, id)
  if (!stops.length) return []
  const { rows } = indexOf(guide)
  return stops.map((k) => rows.get(k)).filter((s) => s?.window && !s.pending && !s.outside)
}

export function cueFor(step, known) {
  const w = step.window
  for (const id of visitOrder(w)) if (!departed(w, id, (k) => known.has(k))) return w.passes[id]
  return w.landmark
}

// Only the player-facing scope defines a finish. A versioned selection of
// milestones in an endless game is never advertised as universal completion.
export function goalsFor(guide, platform) {
  const goals = []
  const award = platform?.award || 'Awards'
  const limited = guide.scope && guide.scope.kind !== 'finite'
  if (guide.awards?.some((s) => !guide.steps.length || !s.outside || s.platformNeeded))
    goals.push({
      id: 'awards',
      label:
        !guide.steps.length && guide.scope
          ? guide.scope.label
          : (limited ? 'Listed ' : 'All ') + award.toLowerCase(),
      detail: guide.steps.length
        ? 'Only the listed ' + award.toLowerCase() + ' count. Follow the linked steps to unlock them.'
        : guide.scope?.detail || 'Check the award list in your game.',
      targets: guide.awards.map((s) => s.id),
    })
  if (separateWorld(guide) && guide.steps.some((s) => s.world && !s.outside))
    goals.push({
      id: 'world',
      label: guide.worldGoal?.label || 'World checklist',
      detail: guide.worldGoal?.detail || 'Only the listed in-game credits count.',
      targets: guide.steps.filter((s) => s.world).map((s) => s.id),
      support: guide.steps.filter((s) => s.worldSupport).map((s) => s.id),
    })
  goals.push(...(guide.goals || []))
  const scope = guide.scope
  if (guide.steps.length || !goals.length)
    goals.push({
      id: 'everything',
      label: scope?.label || 'Tracked list',
      detail: scope?.detail || 'All compatible checks in this guide.',
      targets: [...guide.steps, ...(guide.awards || [])].map((s) => s.id),
      perPath: true,
    })
  return goals
}
export function preferredPaths(guide, direct, goal) {
  const plans = new Set()
  for (const d of guide.decisions || []) {
    const key = typeof direct === 'string' ? direct : direct?.[planKey(d)]?.status
    const option = d.options.find((o) => o.id === key)
    if (option && !option.blocks?.includes(goal)) plans.add(key)
  }
  return plans
}
const reviews = new WeakMap()
// A narrow goal can have a zero guaranteed minimum while a wider receipt
// still calls for checking these names before recommending a repeat.
export function verifyEntries(guide, known) {
  if (!reviews.has(known)) {
    const game = baseline(guide)
    const ids = [...game.steps, ...(game.awards || [])].map((s) => s.id)
    reviews.set(known, new Set(creditMinimum(known, ids).possible))
  }
  return reviews.get(known)
}

// A broader receipt can include a member without using up this choice.
// Only a guaranteed credit inside the exclusive group closes the decision.
const priorChoices = new WeakMap()
function unidentifiedOptions(known, group) {
  if (!priorChoices.has(known)) priorChoices.set(known, new WeakMap())
  const groups = priorChoices.get(known)
  if (!groups.has(group)) {
    const credit = creditMinimum(known, group)
    groups.set(group, credit.unnamed ? new Set(credit.possible) : null)
  }
  return groups.get(group)
}
export function pastOption(guide, known, id) {
  for (const group of guide.exclusive || []) {
    if (!group.includes(id)) continue
    const prior = unidentifiedOptions(known, group)
    if (prior) return prior.has(id) ? 'verify' : 'excluded'
  }
}

// A hold only governs playing now. The player can still identify a past
// result without a prior receipt. Disclosure and conflict review still apply.
export function canRecordEvidence(guide, known, step) {
  if (!step?.id || step.outside || step.platformNeeded) return false
  if (!step.pending) return true
  const fields = step.unresolved
  if (!fields?.includes('hold') || fields.some((key) => key !== 'hold' && !optionalDetail(key))) return false
  return (
    !excluded(guide, step, (id) => known.has(id)) &&
    pastOption(guide, known, step.path || step.id) !== 'excluded'
  )
}

export function checklist(guide, known, goal = 'everything', direct) {
  const availableGoals = goalsFor(guide)
  const def =
    availableGoals.find((g) => g.id === goal) ||
    (!guide.steps.length && goal === 'everything' ? availableGoals.find((g) => g.id === 'awards') : undefined)
  const plans = preferredPaths(guide, direct, goal)
  const alternatives = new Set()
  const byId = new Map([...guide.steps, ...(guide.awards || [])].map((s) => [s.id, s]))
  const wanted = new Set((def?.targets || []).map((id) => byId.get(id)?.path || id))
  for (const group of guide.exclusive || []) {
    // Only a per-path denominator needs a provisional branch. A recorded
    // outcome always wins over an old plan or a changed preference.
    const recorded = group.find((id) => known.has(id))
    if (!recorded && !def?.perPath) continue
    const prior = !recorded && unidentifiedOptions(known, group)
    const available = group.filter((id) => !byId.get(id)?.outside)
    const candidates = new Set([
      ...available.filter((id) => plans.has(id)),
      ...available.filter((id) => wanted.has(id)),
      ...available,
    ])
    const viable = (id) => {
      const row = byId.get(id)
      if (['past', 'hold', 'excluded', 'verify'].includes(availability(guide, known, row))) return false
      if (indexOf(guide).vetoes.get(goal)?.has(id)) return false
      return (
        !direct || typeof direct === 'string' || (!postponed(row, direct) && !contradicts(guide, direct, id))
      )
    }
    // A named checklist still has one open slot. A saved plan and today's
    // conditions cannot decide which historical method fills that slot.
    const selected =
      recorded ??
      (prior
        ? (available.find((id) => prior.has(id) && wanted.has(id)) ?? available.find((id) => prior.has(id)))
        : ([...candidates].find(viable) ?? available[0]))
    for (const id of group) if (id !== selected) alternatives.add(id)
  }
  const targets = (def?.targets || []).map((id) => byId.get(id)).filter((s) => s && !s.outside)
  const separate = (s) => !known.has(s.id) && alternatives.has(s.path || s.id)
  const otherPath = targets.filter(separate)
  const rows = def?.perPath ? targets.filter((s) => !separate(s)) : targets
  const visits = guide.steps.filter((s) => s.window && !s.outside)
  const total = def?.minimum ?? rows.length
  // An unresolved location or time changes logistics, never membership.
  // A threshold is settled as soon as enough certain members are known.
  // A known platform can already exclude a row whose own switch is unset.
  const ambiguous = (s) => s?.platformNeeded || (!s?.outside && s?.unresolved?.includes('outside'))
  const members = rows.filter((s) => !ambiguous(s))
  const identified = members.filter((s) => known.has(s.id)).length
  const credits = members.map((s) => s.id)
  const credit = creditMinimum(known, credits)
  const count = Math.min(total, identified + credit.unnamed)
  const pending =
    !credit.exact ||
    (!(def?.minimum && count >= def.minimum) && !!def?.targets.some((id) => ambiguous(byId.get(id))))
  return {
    total,
    count,
    ceiling: creditCeiling(guide, credits, (id) => proves(known, id), proofContext(known), total),
    identified,
    unnamed: Math.max(0, count - identified),
    credits,
    verify: new Set([...verifyEntries(guide, known), ...credit.possible]),
    countLimited: !credit.exact && !credit.conflict,
    rows,
    otherPath,
    pending,
    finished: total > 0 && count >= total && !pending,
    visits,
    past: visits.filter((s) => availability(guide, known, s) === 'past'),
  }
}

export function accessProgress(guide, known, { from, minimum }) {
  const { outside } = indexOf(guide)
  const choices = from.filter((id) => !outside.has(id))
  return { choices, minimum, confirmed: choices.filter((id) => known.has(id)).length }
}

// The same earlier visits need to be checked in the queue and the goal report.
export function accessStatus(guide, known, s) {
  const { rows, outside } = indexOf(guide)
  const has = (id) => known.has(id)
  const closed = (id) => passed(rows.get(id)?.window, has)
  const missing = s.access?.filter((id) => !has(id)) || []
  const verify = missing.filter(closed)
  const groups = remainingAccess(s, has, outside)
  for (const { inputs, need } of groups) {
    if (inputs.length < need) return { state: 'hold', verify: [] }
    const past = inputs.filter(closed)
    if (inputs.length - past.length < need) verify.push(...past)
  }
  const state = verify.length ? 'verify' : missing.length || groups.length ? 'later' : null
  return { state, verify }
}

export function availability(guide, known, s) {
  if (known.has(s.id)) return 'done'
  const past = pastOption(guide, known, s.id)
  if (past) return past
  if (s.outside) return 'outside'
  if (s.pending || s.hold) return 'hold'
  const has = (id) => known.has(id)
  const w = s.window
  if (excluded(guide, s, has)) return 'excluded'
  if (passed(w, has)) return 'past'
  if (uncertainty(w, has)) return 'verify'
  if (needsHistory(guide, known, s.id)) return 'hold'
  if (paused(w, has)) return 'return'
  if (s.access || s.accessAny || s.accessCount) {
    const { state } = accessStatus(guide, known, s)
    if (state) return state
  }
  if (s.manual) return 'choice'
  if (s.method) {
    const site = indexOf(guide).rows.get(s.method.site)
    if (!site || site.pending || site.outside) return 'hold'
    if (!passed(site.window, has)) return 'original'
    return known.has(s.method.after) ? 'recover' : 'later'
  }
  return s.window ? 'soon' : 'ready'
}

// Reachability and ranking share one graph. A prerequisite is useful only
// when it belongs to a viable route to an unfinished target. No path in
// this graph can establish a check, a real choice, or a missed opportunity.
const indexes = new WeakMap()

// If every way of meeting a threshold also meets a smaller requirement
// for the very same credit, its extra inputs have no value on this route.
// Two equal-size alternatives cannot add a redundant input this way.
function usefulRequirements(options) {
  if (options.length < 2 || options.every((gate) => gate.need === options[0].need)) return options
  const smaller = []
  const useful = []
  let added = 0
  for (const gate of options.sort((a, b) => a.need - b.need)) {
    while (added < useful.length && useful[added].need < gate.need) {
      const prior = useful[added++]
      smaller.push({ inputs: new Set(prior.inputs), need: prior.need })
    }
    const covered = smaller.some((prior) => {
      const other = gate.inputs.filter((id) => !prior.inputs.has(id)).length
      return gate.need - other >= prior.need
    })
    if (!covered) useful.push(gate)
  }
  return useful
}

const postponed = (s, items) => items[s.id]?.status === 'later' || muted(s, items)

function buildRoutes(guide, progress, forbidden) {
  const { known } = progress
  const has = (key) => proves(known, key)
  const orders = orderedAwards(guide, progress)
  const states = new Map()
  const postponedIds = new Set()
  const inactive = new Set()
  const gates = []
  const hidden = new Set(guide.facts)
  const privateLimits = new Set()
  if (hidden.size) {
    for (const rule of [...(guide.constraints || []), ...(guide.context?.evidence || [])]) {
      for (const id of rule.members || rule.from) if (hidden.has(id) && !has(id)) privateLimits.add(id)
      if (hidden.has(rule.when) && !has(rule.when)) privateLimits.add(rule.when)
    }
  }
  const claims = (id, row, guard) => {
    const keys = [id, ...(row?.path ? [row.path] : []), ...(guard?.gained || [])]
    // Public previews intentionally omit private facts. Their slot use
    // still belongs in the internal route, even for a pinned detour.
    if (guard && privateLimits.size && affectsProof(guide, id)) {
      const next = resolveProgress(guide, { ...directItems(progress.items), [id]: { status: 'done' } })
      for (const key of privateLimits) if (proves(next.known, key)) keys.push(key)
    }
    return keys
  }
  for (const row of guide.steps) {
    const { id } = row
    const state = availability(guide, known, row)
    states.set(id, state)
    if (
      muted(row, progress.items) ||
      ['done', 'past', 'hold', 'verify', 'outside', 'excluded'].includes(state)
    )
      continue
    if (progress.items[id]?.status === 'later') postponedIds.add(id)
    const guard = routeGuard(guide, progress, id)
    if (guard.blocked || guard.uncertain) continue
    const needs = new Set((row.access || []).filter((k) => !has(k)))
    if (state === 'return') needs.add(row.window.pause.until)
    if (row.method) {
      const site = indexOf(guide).rows.get(row.method.site)
      if (site?.pending || site?.outside) continue
      const source = passed(site?.window, has) ? row.method.after : row.method.site
      if (!has(source)) needs.add(source)
    }
    for (const { inputs, need } of remainingAccess(row, has, indexOf(guide).outside)) {
      const group = Symbol()
      gates.push({ id: group, inputs, choices: [], need })
      needs.add(group)
    }
    const choices = claims(id, row, guard)
    if (!forbidden || !choices.some((k) => forbidden.has(k)))
      gates.push({ id, inputs: [...needs], choices, need: needs.size, window: row.window })
  }
  const awards = new Map((guide.awards || []).map((a) => [a.id, a]))
  for (const a of awards.values()) {
    if (has(a.id) || a.pending || a.outside || a.hold || routeGuard(guide, progress, a.id).blocked)
      inactive.add(a.id)
  }
  const requirements = new Map()
  const source = (id, from, minimum, into = gates) => {
    if (inactive.has(id) || has(id)) return
    const inputs = [...new Set(from)].filter((k) => !has(k))
    const need = minimum - (from.length - inputs.length)
    if (need > 0) into.push({ id, inputs, need, choices: claims(id, awards.get(id)) })
  }
  for (const rule of guide.rules || []) {
    if (!awards.has(rule.target) && !hidden.has(rule.target)) continue
    if (orders.has(rule.target)) continue
    if (Object.entries(rule.context || {}).some(([k, v]) => progress.context?.[k] !== v)) continue
    if (!requirements.has(rule.target)) requirements.set(rule.target, [])
    source(rule.target, rule.from, rule.minimum ?? rule.from.length, requirements.get(rule.target))
  }
  for (const options of requirements.values())
    for (const gate of usefulRequirements(options)) gates.push(gate)
  for (const { id, support } of awards.values()) {
    const order = orders.get(id)
    // An observed pair does not prove its play order. After a gap only
    // verification can settle this award.
    if (order) source(id, [...order.next], order.next.size)
    else if (support?.length)
      source(
        id,
        support.filter((k) => !has(k)),
        1,
      )
  }
  // Deferred gates cannot fund an active path. Their deadlines and scarce
  // prerequisites still matter when checking what a detour would destroy.
  const active = postponedIds.size ? gates.filter((g) => !postponedIds.has(g.id)) : gates
  const graph = routeIndex(guide, progress, active, has)
  const reserved = active !== gates && indexOf(guide).guarded ? routeIndex(guide, progress, gates, has) : null
  return { graph, reserved, states, orders, continuations: new Map() }
}

// A candidate can be safe at this instant but combine with a later required
// action to destroy the only route. Check joint triggers and derived limits
// through the real transition rules. Even one-input exits can form a
// required order that rules out the cheap entrance to another task.
function coupledRisks(guide, work, states, known, ordinary, graph) {
  const effects = new Set()
  const missing = (id) => !proves(known, id)
  let joint = false
  for (const { id, window } of guide.steps) {
    if (
      !window ||
      !work.has(id) ||
      ['done', 'past', 'outside', 'excluded', 'hold', 'verify'].includes(states.get(id))
    )
      continue
    effects.add(window.until)
    for (const id of window.reached?.[window.until] || []) effects.add(id)
    for (const trigger of [...(window.stops || []), ...(window.verify || [])]) {
      const absent = trigger.all.filter(missing)
      if (absent.length > 1) joint = true
      for (const k of absent) effects.add(k)
    }
  }
  if (
    effects.size &&
    graph.byId.size &&
    ordinary.some((id) => graph.options(id).some((p) => [...p.choices].some((k) => graph.byId.has(k))))
  )
    return true
  for (const group of guide.exclusive || []) for (const id of group) effects.add(id)
  for (const c of guide.constraints || []) {
    if (c.max === undefined || c.symmetric) continue
    if (c.when && missing(c.when)) effects.add(c.when)
    for (const id of c.members) effects.add(id)
  }
  if (!effects.size) return false
  const dependencies = new Map()
  for (const r of guide.rules || []) {
    if (!dependencies.has(r.target)) dependencies.set(r.target, [])
    dependencies.get(r.target).push(r)
  }
  for (const id of effects)
    for (const rule of dependencies.get(id) || []) {
      const rest = rule.from.filter(missing)
      if ((rule.minimum ?? rule.from.length) - (rule.from.length - rest.length) > 1) joint = true
      for (const k of rest) effects.add(k)
    }
  return joint && ordinary.some((id) => effects.has(id))
}

// A shared continuation test for compound effects and deadlines that protect
// each other. A step with only positive access effects can always go first
// once ready. Close those chains after each choice, outside the branch cap.
function continuationCosts(guide, progress, goal, total, work, candidates, tradeoffs) {
  const { triggers, vetoes } = indexOf(guide)
  const game = baseline(guide)
  const steps = [],
    harmless = [],
    followers = new Map()
  for (const s of guide.steps) {
    if (
      !work.has(s.id) ||
      progress.known.has(s.id) ||
      vetoes.get(goal)?.has(s.id) ||
      postponed(s, progress.items)
    )
      continue
    if (
      !triggers.has(s.id) &&
      !affectsProof(game, s.id) &&
      !s.window &&
      !s.method &&
      !s.path &&
      !total.verify.has(s.id) &&
      !s.manual &&
      !s.pending &&
      !s.hold &&
      !s.outside
    ) {
      harmless.push(s)
      for (const id of [...(s.access || []), ...(s.accessAny || []), ...(s.accessCount?.from || [])]) {
        if (!followers.has(id)) followers.set(id, [])
        followers.get(id).push(s)
      }
    } else steps.push(s)
  }
  const first = new Map()
  // A postponed visit can still be protected by a reservation. Never use
  // the postponed visit itself, or its loss, to make a continuation fit.
  const skipsVisit = (guard) => guard.stops.some((k) => work.has(k) && progress.items[k]?.status === 'later')
  const selected = steps.filter((s) => candidates.has(s.id))
  if (!selected.length) return { first }
  const unresolved = () => ({ first, limited: true, pending: selected.map((s) => s.id) })
  if (steps.length > 12) return unresolved()
  const initial = directItems(progress.items)
  const memo = new Map()
  let budget = Math.min(1024, Math.floor(24000 / (guide.steps.length + (guide.awards?.length ?? 0))))
  let limited = false
  const cost = (mask, direct) => {
    if (memo.has(mask)) return memo.get(mask)
    if (budget-- <= 0) {
      limited = true
      return Infinity
    }
    let state = resolveProgress(game, direct)
    if (state.conflicts.length) return Infinity
    if (harmless.length) {
      const known = new Set(state.known.keys())
      const queue = [...harmless]
      const extra = {}
      for (const s of queue) {
        if (availability(guide, known, s) !== 'ready') continue
        known.add(s.id)
        extra[s.id] = { status: 'done', at: 0 }
        for (const next of followers.get(s.id) || []) queue.push(next)
      }
      if (known.size > state.known.size) {
        direct = { ...direct, ...extra }
        state = resolveProgress(game, direct)
        if (state.conflicts.length) return Infinity
      }
    }
    const summary = checklist(guide, state.known, goal, direct)
    if (summary.finished) return 0
    if (summary.pending) return Infinity
    let best = Infinity
    for (const [i, s] of steps.entries()) {
      if (limited || !best) break
      if (summary.verify.has(s.id) || summary.otherPath.some((row) => row.id === s.id)) continue
      if (!['ready', 'soon', 'recover', 'choice'].includes(availability(guide, state.known, s))) continue
      const at = routeGuard(guide, state, s.id)
      if (
        at.blocked ||
        at.uncertain ||
        at.order.length ||
        at.gained.some((k) => vetoes.get(goal)?.has(k)) ||
        skipsVisit(at)
      )
        continue
      const loss = tradeoffs ? at.closing.length : 0
      best = Math.min(best, loss + cost(mask | (1 << i), { ...direct, [s.id]: { status: 'done', at: 0 } }))
    }
    memo.set(mask, best)
    return best
  }
  for (const { id } of selected) {
    const guard = routeGuard(guide, progress, id)
    if (skipsVisit(guard)) {
      first.set(id, Infinity)
      continue
    }
    const mask = 1 << steps.findIndex((s) => s.id === id)
    const value = cost(mask, { ...initial, [id]: { status: 'done', at: 0 } })
    if (limited) return unresolved()
    first.set(id, guard.closing.length + value)
  }
  // All harmless starts lead to the same saturated state. This path can
  // win even when every move which makes a commitment would lose.
  const neutral = harmless.find((s) => candidates.has(s.id))
  if (neutral && ![...first.values()].some(Number.isFinite)) {
    first.set(neutral.id, cost(0, initial))
    if (limited) return unresolved()
  }
  return { first }
}

export function routeAnalysis(guide, progress, goal, total) {
  if (!indexes.has(progress)) indexes.set(progress, new WeakMap())
  const views = indexes.get(progress)
  const { rows, vetoes } = indexOf(guide)
  const forbidden = vetoes.get(goal)
  const key = forbidden || guide
  if (!views.has(key)) views.set(key, buildRoutes(guide, progress, forbidden))
  const { graph, reserved, states, orders, continuations } = views.get(key)
  const { known, items } = progress
  const selected = goalsFor(guide).find((g) => g.id === goal)
  const others = new Set(total.otherPath.map((s) => s.id))
  const targets = total.rows.filter((s) => !known.has(s.id) && !others.has(s.id)).map((s) => s.id)
  const need = total.total - total.identified
  const routes = forGoal(graph, targets, need)
  const later = reserved && forGoal(reserved, targets, need)
  const allowed = (id) => routes.allowed(id) && (!later || later.allowed(id))
  const pins = guide.steps.filter((s) => items[s.id]?.status === 'pin' && !known.has(s.id)).map((s) => s.id)
  const deferred = (id) => items[id]?.status === 'later' || (rows.has(id) && muted(rows.get(id), items))
  const useful = (ids) => routes.trace(ids, deferred)
  const roots = [...targets, ...(selected?.support || [])]
  const work = new Set([...targets, ...useful(roots).keys()])
  for (const id of work) {
    if (deferred(id)) continue
    const support = rows.get(id)?.support
    if (support && allowed(id)) for (const k of useful(support).keys()) work.add(k)
  }
  const held = new Set()
  for (const plan of orders.values()) {
    if (work.has(plan.id) && plan.status !== 'ready')
      for (const path of plan.paths) for (const k of path) if (!work.has(k)) held.add(k)
  }
  const pinned = useful(pins.filter((id) => !others.has(id) && !held.has(id)))
  // If the active sources suffice, an unused entrance is not required.
  // Explicit targets remain protected in work, including postponed ones.
  const protectedLater =
    later && targets.filter(routes.allowed).length < need
      ? later.trace(targets.filter((id) => !routes.allowed(id)))
      : null
  // A pinned detour can influence the queue without becoming part of the goal.
  const goalWork = pinned.size ? new Set(work) : work
  for (const id of pinned.keys()) work.add(id)
  const ready = (id) => ['ready', 'soon', 'recover'].includes(states.get(id))
  const startable = (id) => ready(id) || states.get(id) === 'choice'
  const blocks = (id) => {
    const guard = routeGuard(guide, progress, id)
    if (guard.blocked || guard.uncertain || held.has(id) || guard.order.some((key) => work.has(key)))
      return null
    return guard.stops.filter((key) => {
      if (others.has(key) || (!work.has(key) && !protectedLater?.has(key))) return false
      // Optional in the game can be essential to this goal. Even a temporary
      // exit can strand a task behind the very thing needed to return.
      const window = rows.get(key)?.window
      return (
        window &&
        (guard.closing.includes(key) ||
          window.pause ||
          window.advisory ||
          window.verify?.length ||
          states.get(key) === 'soon')
      )
    })
  }
  const protectedBy = new Map()
  const endangered = new Set()
  for (const step of guide.steps) {
    const { id } = step
    if (!startable(id)) continue
    const stops = blocks(id)
    protectedBy.set(id, stops)
    for (const k of stops || []) endangered.add(k)
  }
  const help = useful(endangered)
  const incomplete =
    total.countLimited || roots.some((id) => graph.unresolved.has(id) || reserved?.unresolved.has(id))
  const free = (id) => !incomplete && protectedBy.get(id)?.length === 0 && allowed(id) && !others.has(id)
  let limited = routes.limited || !!later?.limited || incomplete
  let tradeoffs
  if (!total.pending && !total.finished && !limited) {
    const ordinary = [...work].filter((id) => free(id) && !deferred(id) && startable(id))
    // A detour can spend the return ticket even before the player leaves.
    // Include the route back in simulations. A preparation outside the goal
    // only joins the live queue when no ordinary action preserves the goal.
    const future = new Set(work)
    if (protectedLater) for (const key of protectedLater.keys()) if (rows.get(key)?.window) future.add(key)
    const preparation = new Map()
    for (const key of future) {
      const pause = rows.get(key)?.window?.pause
      if (!pause || known.has(pause.until) || (!allowed(key) && items[key]?.status !== 'later')) continue
      for (const k of useful([pause.until]).keys()) {
        if (future.has(k)) continue
        future.add(k)
        preparation.set(k, preparation.get(key) ?? key)
      }
    }
    // Reserving one return can interrupt another visit. Evaluate such
    // preparations under the same continuation test as a regular exit.
    // A null guard is a veto and must never enter that test.
    const candidate = (id) =>
      startable(id) &&
      !others.has(id) &&
      !total.verify.has(id) &&
      !deferred(id) &&
      allowed(id) &&
      protectedBy.get(id) != null
    const tied = [...work].filter((id) => candidate(id) && !free(id))
    const needed = [...preparation.keys()].filter(candidate)
    const check =
      ordinary.length &&
      (coupledRisks(guide, future, states, known, ordinary, graph) ||
        (preparation.size &&
          ordinary.some((id) => routeGuard(guide, progress, id).stops.some((k) => preparation.has(k)))))
    const relax = tied.length > 0 || needed.some((id) => !free(id))
    if (check || (!ordinary.length && relax)) {
      // The queue, cleanup and previews often ask about the same immutable
      // position. Keep only the costs, scoped to this revision and plan.
      const cacheKey = JSON.stringify([goal, [...others], ordinary, tied, needed])
      if (!continuations.has(cacheKey)) {
        const candidates = new Set([...ordinary, ...needed, ...tied])
        continuations.set(
          cacheKey,
          continuationCosts(guide, progress, goal, total, future, candidates, relax),
        )
      }
      const { first, limited: stopped, pending } = continuations.get(cacheKey)
      if (stopped) {
        limited = true
        for (const id of pending) protectedBy.set(id, null)
      } else if ([...first.values()].some(Number.isFinite)) {
        // Keep the dependency on an endangered step for cleanup links.
        // Only newly unsafe, previously free actions need a veto here.
        for (const [id, n] of first) if (!Number.isFinite(n) && free(id)) protectedBy.set(id, null)
        if (!ordinary.some(free)) {
          const best = Math.min(...first.values())
          const choices = new Set([...tied, ...needed].filter((id) => first.get(id) === best))
          if (best > 0) tradeoffs = choices
          const prep = needed.filter((id) => choices.has(id))
          for (const id of prep) {
            work.add(id)
            protectedBy.set(id, [])
            help.set(id, preparation.get(id))
          }
          for (const id of tied) {
            const links = prep.filter((k) => protectedBy.get(id).includes(preparation.get(k)))
            protectedBy.set(id, choices.has(id) ? [] : links.length ? links : null)
          }
        }
      }
    }
  }
  let starts
  const first = (id) => {
    starts ??= routes.firstStops(deferred, ready, free, protectedBy)
    return starts.get(id) ?? null
  }
  // A choice can wait for a protected visit, provided the route to the
  // visit does not already commit the player to this choice or its rival.
  const preparations = new Map()
  const canPlan = (id, decision) => {
    if (!allowed(id)) return false
    if (!startable(id) || free(id)) return true
    const stops = protectedBy.get(id)
    if (!stops?.length) return false
    if (!preparations.has(decision)) {
      const choices = new Set(decision.options.map((o) => o.id))
      const skip = (key) => choices.has(key) || deferred(key)
      preparations.set(decision, routes.firstStops(skip, startable, free, protectedBy))
    }
    return stops.every((key) => preparations.get(decision).has(key))
  }
  return { states, work, goalWork, free, help, first, pinned, limited, tradeoffs, canPlan, allowed }
}

export function goalWork(guide, progress, goal, total) {
  return routeAnalysis(guide, progress, goal, total).work
}

// Surface a single relevant order. Never convert the order of tracker edits
// into an observation of play order.
export function orderHint(guide, progress, totals, nextId) {
  if (!guide.sequences?.length || totals.finished || progress.conflicts.length) return
  const targets = new Set(totals.rows.map((s) => s.id))
  const active = [...orderedAwards(guide, progress).values()].filter((plan) => targets.has(plan.id))
  return (
    active.find((plan) => plan.next.has(nextId)) ??
    active.find((plan) => plan.status !== 'ready') ??
    (!nextId ? active[0] : undefined)
  )
}

export function locationAnchor(guide, explicit) {
  const recent = guide.steps
    .filter((s) => !s.outside && explicit[s.id]?.status === 'done' && Number.isFinite(explicit[s.id].at))
    .sort((a, b) => explicit[b.id].at - explicit[a.id].at)
  const first = recent[0]
  if (!first?.area || first.portable || (recent[1] && explicit[recent[1].id].at === explicit[first.id].at))
    return
  return first
}
export function timingFor(guide, step, anchor) {
  if (!Number.isFinite(step.minutes) || step.minutes <= 0) return null
  const travel = anchor && step.area && !step.portable && anchor.area !== step.area
  return timeWindow({ minutes: step.minutes, transit: travel ? (guide.travelMinutes ?? 0) : 0 })
}

function constrained(guide) {
  const game = baseline(guide)
  return (
    game.constraints?.length ||
    game.sequences?.length ||
    game.context ||
    game.exclusive?.length ||
    game.steps.some((s) => s.platforms) ||
    game.awards?.some((s) => s.platforms)
  )
}
const contradicts = (guide, direct, id) =>
  affectsProof(guide, id) &&
  resolveProgress(baseline(guide), { ...direct, [id]: { status: 'done' } }).conflicts.length > 0

// The score can change without changing the explanation. Resolve all
// player-visible text from the actual view, including the destination.
export function routeReason(cause, step, known, destination) {
  switch (cause) {
    case 'verify':
      return 'Verify this entry before repeating it'
    case 'tradeoff':
      return 'A route to this goal crosses a cutoff. Review the trade-off first.'
    case 'pin':
      return 'Your priority'
    case 'choice':
      return 'Review the planned choice before acting'
    case 'visit':
      return cueFor(step, known) + (destination ? ' · ' + destination.title : '')
    case 'cutoff':
      return destination?.window
        ? cueFor(destination, known) + ' · ' + destination.title
        : 'Opens a step before its cutoff'
    case 'priority':
      return destination ? 'For your priority · ' + destination.title : 'Helps reach your priority'
    case 'plan':
      return 'Fits your plan'
    case 'nearby':
      return 'Same area as your last check'
    case 'recovery':
      return 'Alternate source'
    default:
      return 'Ready on your route'
  }
}

export function recommend(guide, progress, explicit = directItems(progress.items), goal = 'everything') {
  // The comparison panel can preview a different ruleset. Forecast its
  // deadlines, evidence and commitments from the draft together.
  if (explicit !== directItems(progress.items)) progress = resolveProgress(baseline(guide), explicit)
  if (progress.conflicts?.length) return []
  const { known, items } = progress
  const anchor = locationAnchor(guide, explicit)
  const plans = preferredPaths(guide, explicit, goal)
  const total = checklist(guide, known, goal, explicit)
  if (total.finished || !total.total) return []
  const route = routeAnalysis(guide, progress, goal, total)
  const { work, states } = route
  const eligible = []
  for (const s of guide.steps) {
    const pinned = items[s.id]?.status === 'pin'
    if (!work.has(s.id) || !route.free(s.id) || muted(s, items) || items[s.id]?.status === 'later') continue
    const state = states.get(s.id)
    const decision = state === 'choice' && plans.has(s.id)
    if (!decision && !['ready', 'soon', 'recover'].includes(state)) continue
    const pause = s.window?.pause
    const target =
      state === 'recover'
        ? { ...s, area: s.method.place, description: s.method.detail }
        : pause?.area && known.has(pause.from) && known.has(pause.until)
          ? { ...s, area: pause.area }
          : s
    const local = anchor && !target.portable && anchor.area === target.area
    const tradeoff = route.tradeoffs?.has(s.id)
    const [score, reason, toward] = tradeoff
      ? [76, 'tradeoff']
      : pinned
        ? [100, 'pin']
        : decision
          ? [99, 'choice']
          : state === 'soon'
            ? [99, 'visit', route.help.get(s.id)]
            : route.help.has(s.id)
              ? [98, 'cutoff', route.help.get(s.id)]
              : route.pinned.has(s.id)
                ? [97, 'priority', route.pinned.get(s.id)]
                : plans.has(s.id)
                  ? [96, 'plan']
                  : local
                    ? [92, 'nearby']
                    : state === 'recover'
                      ? [88, 'recovery']
                      : [78, 'route']
    const verifyCredit = total.verify.has(s.id)
    const cause = verifyCredit ? 'verify' : reason
    eligible.push({
      ...target,
      score: verifyCredit && score < 97 ? Math.min(score, 75) : score,
      why: routeReason(cause, target, known),
      cause,
      toward: verifyCredit ? undefined : toward,
      verifyCredit,
      tradeoff,
      timing: verifyCredit ? null : timingFor(guide, target, anchor),
      decision,
    })
  }
  return eligible.sort((a, b) => b.score - a.score)
}

// Each decision has its own options, unit scales, preferences and horizon.
export function compareDecision(guide, known, goal, d, priority = d.priority, sort = 'fit', direct) {
  const byId = new Map(guide.steps.map((s) => [s.id, s]))
  const recorded = d.preference ? undefined : d.options.find((o) => known.has(o.id))?.id
  const ids = new Set(d.options.map((o) => o.id))
  const unidentified =
    !d.preference &&
    !recorded &&
    !!guide.exclusive?.some(
      (group) =>
        group.length === ids.size && group.every((id) => ids.has(id)) && unidentifiedOptions(known, group),
    )
  // A projected per-path total can legitimately change with the option.
  // A fixed goal must survive the commitment, even when no author wrote a veto.
  let paths
  if (
    direct &&
    !recorded &&
    !unidentified &&
    !d.preference &&
    !goalsFor(guide).find((g) => g.id === goal)?.perPath
  ) {
    const state = resolveProgress(baseline(guide), direct)
    const target = checklist(guide, state.known, goal, direct)
    if (target.total && !target.pending && !target.finished && !state.conflicts.length)
      paths = routeAnalysis(guide, state, goal, target)
  }
  const options = d.options.map((option) => {
    const { id } = option
    const phase = availability(guide, known, byId.get(id))
    const blocked = recorded
      ? recorded === id
        ? 'Already recorded'
        : 'Other path recorded'
      : phase === 'done'
        ? 'Already recorded'
        : ['verify', 'return'].includes(phase)
          ? 'Check earlier progress'
          : ['past', 'excluded'].includes(phase)
            ? 'Past the decision'
            : ['outside', 'hold'].includes(phase)
              ? 'Unavailable under these rules'
              : option.blocks?.includes(goal)
                ? 'Conflicts with the selected goal'
                : direct && contradicts(guide, direct, id)
                  ? 'Conflicts with recorded progress'
                  : direct?.[id]?.status === 'later'
                    ? 'Saved for later'
                    : paths && !paths.canPlan(id, d)
                      ? 'No compatible path to this goal'
                      : ''
    let timing = null
    const values = Object.fromEntries(
      d.criteria.map(({ key }) => {
        if (recorded || unidentified) return [key, null]
        const input = option.values[key]
        let value = input
        if (input?.by) value = guide.scenario?.[input.by] ?? null
        if (input?.minutes) {
          const steps = input.minutes.map((id) => byId.get(id))
          value = steps.every(
            (s) => s && !s.outside && !s.pending && !s.hold && Number.isFinite(s.minutes) && s.minutes > 0,
          )
            ? steps.reduce((n, s) => n + s.minutes, 0)
            : null
          if (value != null) timing = timeWindow({ minutes: value })
        }
        return [key, value]
      }),
    )
    return { ...option, phase, blocked, values, timing }
  })
  return {
    recorded,
    unidentified,
    ...compareOptions(d.criteria, options, { favor: priority ? [priority] : [], sort }),
  }
}
// When all useful next actions require a choice, ask the player. The order
// of the catalog is never a choice made on the player's behalf.
export function pendingDecision(guide, progress, direct, goal) {
  if (progress.conflicts?.length || !guide.decisions?.length) return
  const totals = checklist(guide, progress.known, goal, direct)
  if (!totals.total || totals.finished) return
  const { work, free } = routeAnalysis(guide, progress, goal, totals)
  const planned = preferredPaths(guide, direct, goal)
  return guide.decisions.find((d) => {
    if (d.preference) return false
    const options = compareDecision(guide, progress.known, goal, d, undefined, 'fit', direct).rows
    return (
      options.some(
        (o) =>
          !o.blocked &&
          o.phase === 'choice' &&
          work.has(o.id) &&
          free(o.id) &&
          direct[o.id]?.status !== 'later',
      ) && !options.some((o) => !o.blocked && planned.has(o.id))
    )
  })
}

export function compareFork(guide, known, goal, priority, sort) {
  const first = guide.decisions?.[0]
  return first ? compareDecision(guide, known, goal, first, priority, sort) : null
}
