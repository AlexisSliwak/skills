import { passed, uncertainty } from '../server/deadlines.js'
import { historyModel } from '../server/contexts.js'
import { creditMinimum, proofContext, proves } from '../server/progress.js'

// Derive ways to reach an objective. A route proves nothing about past play.
// Keep one node per distinct set of irreversible commitments, merging the
// supporting actions of equal alternatives. Long linear chains stay linear.
const limit = 4096
const token = (choices) => JSON.stringify([...choices].sort())

const applies = (row, context) => Object.entries(row.context || {}).every(([k, v]) => context?.[k] === v)

// A conditional cap also limits an unrecorded future award if crossing
// the cap would itself prove that award on exactly this population.
function binding(game, bound, has, context) {
  if (!bound.when || has(bound.when)) return true
  return game.rules?.some(
    (rule) =>
      rule.target === bound.when &&
      (rule.minimum ?? rule.from.length) <= bound.max + 1 &&
      applies(rule, context) &&
      token(rule.from) === token(bound.members),
  )
}

// Each individual cap supplies an upper bound. Take the tightest single
// proof. Overlapping limits cannot safely be subtracted from one another.
export function creditCeiling(game, ids, has, context, total) {
  let ceiling = Math.min(ids.length, total)
  if (!game.exclusive?.length && !game.constraints?.length) return ceiling
  const selected = new Set(ids)
  function apply(members, max) {
    let requested = 0
    for (const id of members) {
      if (selected.has(id)) requested++
      else if (has(id)) max--
    }
    ceiling = Math.min(ceiling, ids.length - requested + Math.max(0, max))
  }
  for (const group of game.exclusive || []) apply(group, 1)
  for (const bound of game.constraints || [])
    if (bound.max !== undefined && applies(bound, context) && binding(game, bound, has, context))
      apply(bound.members, bound.max)
  return ceiling
}

// A receipt need only fit one history. A play instruction has to fit all
// of them. A conditional limit therefore matters even before its role is
// known. These extra limits affect planning only, never a proved ceiling.
const historyLimits = new WeakMap()
const none = { bounds: [], held: new Set() }
function pendingLimits(game, known) {
  // The detail view may have hidden the rules after planning this save.
  // Reuse the result for its evidence. Never cache a redacted rule book.
  if (historyLimits.has(known)) return historyLimits.get(known)
  if (!game.context && (!game.platforms?.length || !game.constraints?.length)) return none
  const context = proofContext(known) ?? {}
  const { axes } = historyModel(game)
  const bounds = []
  const held = new Set()
  // Exactly one value per axis. A joint condition is possible iff all
  // competing history literals from compileRules can be absent together.
  // This also handles private axes with no editable key.
  const possible = (condition) => {
    const others = []
    for (const [axis, value] of Object.entries(condition)) {
      if (context[axis] !== undefined) {
        if (context[axis] !== value) return false
      } else
        for (const v of axes[axis].values)
          if (v !== value) others.push('context:' + JSON.stringify([axis, v]))
    }
    return !others.length || !creditMinimum(known, others).unnamed
  }
  for (const c of game.constraints || []) {
    if (c.max !== undefined && !applies(c, context) && possible(c.context)) bounds.push(c)
  }
  for (const rule of game.context?.evidence || []) {
    const ambiguous = Object.entries(rule.proves).some(([axis, required]) =>
      axes[axis].values.some(
        (v) =>
          v !== required &&
          (rule.context?.[axis] === undefined || rule.context[axis] === v) &&
          possible({ ...rule.context, [axis]: v }),
      ),
    )
    if (ambiguous) bounds.push({ members: rule.from, max: (rule.minimum ?? rule.from.length) - 1 })
  }
  for (const { members, max, when } of bounds) {
    const used = members.filter((k) => proves(known, k)).length
    if (when && !proves(known, when)) {
      if (used + Number(members.includes(when)) > max) held.add(when)
    } else if (used >= max) for (const id of members) held.add(id)
  }
  const result = { bounds, held }
  historyLimits.set(known, result)
  return result
}

export const needsHistory = (game, known, id) => pendingLimits(game, known).held.has(id)

// Compile irreversible restrictions into the remaining capacity of each
// group. Include a conditional limit's trigger in the commitment set, even
// when only a later move (such as submitting a team) activates it.
function restrictions(game, progress, has) {
  const byId = new Map()
  const index = (ids, max, when) => {
    const members = ids.filter((id) => !has(id))
    const room = max - (ids.length - members.length)
    if (room >= members.length) return
    const guard = when && !has(when) ? when : null
    const bound = { members: new Set(members), room, guard }
    for (const id of guard ? [...members, guard] : members) {
      if (!byId.has(id)) byId.set(id, [])
      byId.get(id).push(bound)
    }
  }
  for (const ids of game.exclusive || []) index(ids, 1)
  for (const bound of game.constraints || []) {
    if (bound.max === undefined || !applies(bound, progress.context)) continue
    index(bound.members, bound.max, binding(game, bound, has, progress.context) ? null : bound.when)
  }
  for (const bound of pendingLimits(game, progress.known).bounds)
    index(bound.members, bound.max, binding(game, bound, has, progress.context) ? null : bound.when)
  function compatible(a, b) {
    if (!a.size || !b.size) return true
    const active = new Set()
    for (const id of a) for (const rule of byId.get(id) || []) active.add(rule)
    for (const { guard, members, room } of active) {
      if (guard && !a.has(guard) && !b.has(guard)) continue
      let left = room
      for (const id of a) if (members.has(id)) left--
      for (const id of b) if (!a.has(id) && members.has(id)) left--
      if (left < 0) return false
    }
    return true
  }
  return { byId, compatible }
}

// Choose enough distinct members. Never combine two ways to earn the same
// member. Collapse equivalent footprints before considering the next member.
function combine(pools, need, initial, compatible, overflow) {
  if (pools.length < need) return []
  if (need === 0) return [{ choices: initial, via: new Set() }]
  if (pools.every((pool) => pool.size === 1 && pool.has('[]'))) {
    return [{ choices: initial, via: new Set(pools.map((pool) => pool.get('[]'))) }]
  }
  const counts = [new Map([[token(initial), { choices: initial, via: new Set() }]])]
  let size = 1
  for (const [index, pool] of pools.entries()) {
    // Descending update prevents a member being spent twice.
    for (let n = Math.min(need, index + 1); n >= Math.max(1, need - pools.length + index + 1); n--) {
      const next = (counts[n] ??= new Map())
      for (const path of counts[n - 1].values())
        for (const child of pool.values()) {
          if (!compatible(child.choices, path.choices)) continue
          const choices = new Set([...path.choices, ...child.choices])
          const key = token(choices)
          if (!next.has(key)) {
            if (++size > limit) return overflow()
            next.set(key, { choices, via: new Set() })
          }
          const joined = next.get(key)
          for (const previous of path.via) joined.via.add(previous)
          joined.via.add(child)
        }
    }
  }
  return counts[need]?.values() || []
}

// A threshold over a complete pool of interchangeable, independent leaves
// can reuse any named members selected later. No particular subset becomes
// a commitment. Check the actual path footprints as well as the population.
function pooled(pools, gate, byId, deadlines) {
  if (gate.window || gate.choices.size || pools.length !== gate.inputs.length || pools.length < 2) return
  const entries = []
  for (const pool of pools) {
    if (pool.size !== 1) return
    const path = pool.values().next().value
    if (path.choices.size !== 1 || !path.choices.has(path.id) || deadlines.has(path.id)) return
    entries.push(path)
  }
  const bounds = byId.get(entries[0].id)
  if (!bounds?.length || bounds.some((b) => b.guard || b.members.size !== entries.length)) return
  if (
    entries.some(
      ({ id }) => byId.get(id)?.length !== bounds.length || !bounds.every((b) => b.members.has(id)),
    )
  )
    return
  if (bounds.some((b) => b.room < gate.need)) return []
  return [{ choices: new Set(), via: new Set(entries) }]
}

// Only carry a cutoff event through ancestors of the step it can close.
// Otherwise independent windows multiply into a product at every later join.
function temporalInputs(gates) {
  const inputs = new Map()
  const required = new Map()
  for (const { id, inputs: from } of gates) {
    if (!inputs.has(id)) inputs.set(id, new Set())
    for (const key of from) inputs.get(id).add(key)
  }
  for (const { window, inputs: from } of gates) {
    if (!window || !from.length) continue
    const keys = [
      window.until,
      ...(window.reached?.[window.until] || []),
      ...[...(window.stops || []), ...(window.verify || [])].flatMap((w) => w.all),
    ]
    const ancestors = new Set(from)
    for (const id of ancestors) {
      if (!required.has(id)) required.set(id, new Set())
      const remembered = required.get(id)
      if (keys.every((key) => remembered.has(key))) continue
      for (const key of keys) remembered.add(key)
      for (const previous of inputs.get(id) || []) ancestors.add(previous)
    }
  }
  return required
}

export function routeIndex(game, progress, gates, has) {
  const { byId, compatible } = restrictions(game, progress, has)
  const deadlines = temporalInputs(gates)
  const paths = new Map()
  const watch = new Map()
  const pending = []
  const schedule = (gate) => {
    if (!gate.queued) pending.push(gate)
    gate.queued = true
  }
  const unresolved = new Set()
  const routes = (id) => paths.get(id) ?? new Map()
  const overflow = (id) => {
    unresolved.add(id)
    return []
  }
  for (const rule of gates) {
    const choices = new Set(rule.choices.filter((id) => byId.has(id) || deadlines.get(rule.id)?.has(id)))
    if (!compatible(choices, choices)) continue
    const gate = { ...rule, choices }
    for (const input of gate.inputs) {
      if (!watch.has(input)) watch.set(input, [])
      watch.get(input).push(gate)
    }
    if (!gate.need) schedule(gate)
  }
  // Only newly reachable commitments wake dependents. A cycle needs an
  // actual entry. Adding another way to a known node updates it in place.
  for (const gate of pending) {
    gate.queued = false
    const { id, choices, need, inputs } = gate
    if (unresolved.has(id)) continue
    const pools = inputs.map(routes).filter((pool) => pool.size)
    const initial = gate.window ? new Set() : choices
    const results =
      pooled(pools, gate, byId, deadlines) ?? combine(pools, need, initial, compatible, () => overflow(id))
    for (const path of results) {
      // Check after prerequisites but before the action itself. The action
      // may also take the player out of the area, with the credit in hand.
      if (gate.window) {
        const before = (k) => has(k) || path.choices.has(k)
        if (
          passed(gate.window, before) ||
          uncertainty(gate.window, before) ||
          !compatible(choices, path.choices)
        )
          continue
        for (const key of choices) path.choices.add(key)
      }
      for (const key of path.choices)
        if (!byId.has(key) && !deadlines.get(id)?.has(key)) path.choices.delete(key)
      if (!paths.has(id)) paths.set(id, new Map())
      const options = paths.get(id)
      const key = token(path.choices)
      const existing = options.get(key)
      if (existing) {
        for (const edge of path.via) existing.via.add(edge)
      } else {
        if (options.size >= limit) {
          overflow(id)
          break
        }
        options.set(key, { ...path, id })
        for (const target of watch.get(id) || []) schedule(target)
      }
    }
  }
  // A bounded adapter may have too many interacting choices. Never treat an
  // incomplete search as proof of a loss, or suggest crossing that boundary.
  for (const id of unresolved) for (const edge of watch.get(id) || []) unresolved.add(edge.id)
  const options = (id) => (unresolved.has(id) ? [] : [...routes(id).values()])
  return { options, paths, byId, compatible, unresolved }
}

// Solve the connected groups separately. The test for a detour is whether
// one compatible continuation can still earn enough credits *together*.
// Seeing a different possible continuation for each credit is insufficient.
function capacity(graph, targets, need) {
  const rows = targets.map(graph.options).filter((choices) => choices.length)
  const limited = rows.filter((paths) =>
    paths.every((path) => [...path.choices].some((id) => graph.byId.has(id))),
  )
  const required = need - (rows.length - limited.length)
  const users = new Map()
  const links = new Map()
  for (const row of limited) {
    const bounds = new Set()
    for (const path of row)
      for (const id of path.choices) for (const bound of graph.byId.get(id) || []) bounds.add(bound)
    links.set(row, bounds)
    for (const bound of bounds) {
      if (!users.has(bound)) users.set(bound, [])
      users.get(bound).push(row)
    }
  }
  const todo = new Set(limited)
  const components = new Map()
  const uncertain = new Set()
  let total = 0
  for (const row of limited) {
    if (!todo.delete(row)) continue
    const related = new Set([row])
    const bounds = new Set()
    for (const current of related) {
      for (const bound of links.get(current)) {
        if (bounds.has(bound)) continue
        bounds.add(bound)
        for (const other of users.get(bound)) if (todo.delete(other)) related.add(other)
      }
    }
    // A distinct named target per seat needs only the number of seats
    // spent outside the goal, even with a conditional cap.
    const names = new Set(
      [...related].flatMap((paths) =>
        paths.length === 1 && paths[0].choices.size === 1 && paths[0].choices.has(paths[0].id)
          ? [paths[0].id]
          : [],
      ),
    )
    if (
      names.size === related.size &&
      [...bounds].every((b) => !names.has(b.guard) && [...names].every((id) => b.members.has(id)))
    ) {
      const withChoices = (choices) => {
        let n = names.size
        for (const { guard, room, members } of bounds) {
          if (guard && !choices.has(guard)) continue
          let left = room
          for (const id of choices) if (!names.has(id) && members.has(id)) left--
          n = Math.min(n, left)
        }
        return n
      }
      const part = { withChoices, best: withChoices(new Set()) }
      total += part.best
      for (const bound of bounds) components.set(bound, part)
      continue
    }
    let frontier = new Map([['[]', { choices: new Set(), n: 0 }]])
    let exhausted = false
    for (const paths of related) {
      const next = new Map(frontier)
      if (frontier.size * paths.length > limit * 64) exhausted = true
      if (exhausted) break
      outer: for (const { choices, n } of frontier.values()) {
        for (const p of paths) {
          if (!graph.compatible(choices, p.choices)) continue
          const joint = new Set([...choices, ...p.choices])
          const key = token(joint)
          if ((next.get(key)?.n ?? -1) < n + 1) next.set(key, { choices: joint, n: n + 1 })
          if (next.size > limit) {
            exhausted = true
            break outer
          }
        }
      }
      frontier = next
    }
    if (exhausted) {
      for (const b of bounds) uncertain.add(b)
      continue
    }
    const options = [...frontier.values()].sort((a, b) => b.n - a.n)
    const part = {
      best: options[0].n,
      withChoices: (choices) => options.find((p) => graph.compatible(choices, p.choices)).n,
    }
    total += part.best
    for (const bound of bounds) components.set(bound, part)
  }
  const memo = new Map()
  const accepts = ({ choices }) => {
    if (!choices.size) return true
    const key = token(choices)
    if (memo.has(key)) return memo.get(key)
    const active = new Set()
    for (const id of choices) {
      for (const bound of graph.byId.get(id) || []) {
        if (uncertain.has(bound)) return false
        if (components.has(bound)) active.add(components.get(bound))
      }
    }
    let remaining = total
    for (const { withChoices, best } of active) remaining -= best - withChoices(choices)
    const ok = remaining >= Math.min(total, required)
    memo.set(key, ok)
    return ok
  }
  return { accepts, limited: !!uncertain.size }
}

export function forGoal(graph, targets, need) {
  const { accepts, limited } = capacity(graph, targets, need)
  const roots = (id) => graph.options(id).filter(accepts)
  // One backward pass gives every enabler a real destination to link to.
  // Breadth first keeps the nearest explanation on overlapping routes.
  function trace(ids, stop = () => false) {
    const todo = new Map()
    const found = new Map()
    for (const id of ids) for (const path of roots(id)) todo.set(path, id)
    for (const [entry, target] of todo) {
      if (stop(entry.id)) continue
      if (!found.has(entry.id)) found.set(entry.id, target)
      for (const previous of entry.via) if (!todo.has(previous)) todo.set(previous, target)
    }
    return found
  }
  // Propagate each startable action once towards the goals it serves.
  // An exit inherits the first action of what must be done before it.
  // A circular set with no entry therefore has no suggestion.
  function firstStops(deferred, ready, free, protectedBy) {
    const parents = new Map()
    const reached = new Map()
    const add = (parent, child) => {
      if (!parents.has(child)) parents.set(child, [])
      parents.get(child).push(parent)
    }
    for (const [id] of graph.paths) {
      if (deferred(id)) continue
      for (const path of roots(id)) {
        if (ready(id) && free(id)) reached.set(path, id)
        else if (ready(id)) {
          for (const target of protectedBy.get(id) || []) for (const child of roots(target)) add(path, child)
        } else for (const child of path.via) add(path, child)
      }
    }
    const first = new Map()
    for (const [path, key] of reached) {
      if (!first.has(path.id)) first.set(path.id, key)
      for (const parent of parents.get(path) || []) if (!reached.has(parent)) reached.set(parent, key)
    }
    return first
  }
  return { trace, firstStops, limited, allowed: (id) => roots(id).length > 0 }
}
