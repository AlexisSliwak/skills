// Exact case analysis for small choices. Every legal world contains a minimal
// one, so a fact holds in all of them only if it is in every minimal world.
// Branches therefore add positive members and never assume that anything failed.
export const STATE_LIMIT = 4096
const CACHE_LIMIT = 256

const count = (members, has) => members.reduce((n, id) => n + (has(id) ? 1 : 0), 0)
export const active = (constraint, has) => constraint.guards.every(has)
export const violates = (constraint, has) =>
  active(constraint, has) && count(constraint.members, has) > constraint.max
const premises = ({ from, members, guards }) => [...(from || members), ...guards]

export function remember(cache, key, limit, make) {
  if (cache.has(key)) {
    const value = cache.get(key)
    cache.delete(key)
    cache.set(key, value)
    return value
  }
  const value = make()
  cache.set(key, value)
  if (cache.size > limit) cache.delete(cache.keys().next().value)
  return value
}

// A minimal witness for a monotone property. Every member is necessary, although
// another independent witness can exist.
export function minimalSubset(items, holds) {
  const reduce = (base, changed, rest) => {
    if (changed && holds(base)) return []
    if (rest.length === 1) return rest
    const half = rest.length >> 1
    const left = rest.slice(0, half),
      right = rest.slice(half)
    const b = reduce([...base, ...left], true, right)
    const a = reduce([...base, ...b], b.length > 0, left)
    return [...a, ...b]
  }
  return items.length ? reduce([], true, items) : []
}

// Saturating sum of the member choices a branch can make for one constraint.
function choices({ members, min, guards }) {
  // A guard that is itself a member is present before this choice can
  // branch. Only the remaining members can add states to this search.
  const fixed = count(members, (id) => guards.includes(id))
  let sum = 1,
    combinations = 1
  for (let k = 1; k <= min - fixed; k++) {
    combinations = (combinations * (members.length - fixed - k + 1)) / k
    sum += combinations
    if (sum > STATE_LIMIT) return Infinity
  }
  return sum
}

export function compileChoices(rules, constraints) {
  const open = constraints.filter((c) => c.min > 0)
  if (!open.length)
    return { groups: [], reach: new Set(), search: null, leaves: () => [], summaries: new Map() }
  const incoming = new Map(),
    watches = new Map(),
    limits = new Map()
  const index = (map, id, row) => (map.has(id) ? map.get(id).push(row) : map.set(id, [row]))
  for (const rule of rules) {
    index(incoming, rule.target, rule)
    for (const id of new Set(premises(rule))) index(watches, id, rule)
  }
  for (const c of constraints) for (const id of new Set(premises(c))) index(limits, id, c)

  // “Every award” and its reverse rules do not make unrelated choices interact.
  // The total is certain exactly when all of its members are certain.
  const summary = (rule) =>
    rule.need === rule.from.length &&
    !rule.guards.length &&
    incoming.get(rule.target).length === 1 &&
    !limits.has(rule.target) &&
    (watches.get(rule.target) || []).every(
      (r) => r.need === 1 && !r.guards.length && rule.from.includes(r.target),
    )
  const summaries = new Set(rules.filter(summary))

  const cones = open.map((choice) => {
    const cone = new Set(choice.members)
    for (const id of cone) {
      for (const rule of watches.get(id) || []) if (!summaries.has(rule)) cone.add(rule.target)
      for (const c of limits.get(id) || [])
        if (c.min > 0 && c.guards.includes(id)) for (const member of c.members) cone.add(member)
    }
    return cone
  })

  // Two choices need a joint search only when some condition can combine their
  // consequences. A single premise fires alike in either branch.
  const parent = open.map((_, i) => i)
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const join = (ids) => ids.slice(1).forEach((i) => (parent[find(i)] = find(ids[0])))
  const touched = (row) => {
    const ids = premises(row)
    return cones.flatMap((cone, i) => (ids.some((id) => cone.has(id)) ? [i] : []))
  }
  for (const rule of rules)
    if (!summaries.has(rule) && rule.need + rule.guards.length > 1) join(touched(rule))
  for (const c of constraints) {
    const own = open.indexOf(c)
    if (own >= 0) join([own, ...touched(c)])
    else if (c.max + c.guards.length > 0) join(touched(c))
  }

  const groups = [...new Set(parent.map((_, i) => find(i)))].map((root) => {
    const members = open.filter((_, i) => find(i) === root)
    const cone = new Set(cones.flatMap((facts, i) => (find(i) === root ? [...facts] : [])))
    // Overlapping choices share members, so their subsets are another bound.
    const product = (rows) => rows.reduce((n, c) => n * choices(c), 1)
    const facts = members.filter((c) => !c.axis)
    const size = Math.min(
      product(members),
      2 ** new Set(facts.flatMap((c) => c.members)).size * product(members.filter((c) => c.axis)),
    )
    if (size > STATE_LIMIT)
      throw Error(
        'Choice component too large for ' +
          [...new Set(members.flatMap((c) => c.axis || c.members))].slice(0, 8).join(', ') +
          '. Split proven independent choices, or replace an anonymous threshold with sourced rules for its common consequences. Limit ' +
          STATE_LIMIT +
          ' states',
      )
    const relevant = new Set(cone)
    for (const id of cone) {
      for (const rule of watches.get(id) || []) for (const k of premises(rule)) relevant.add(k)
      for (const c of limits.get(id) || []) for (const k of premises(c)) relevant.add(k)
    }
    for (const c of members) for (const id of premises(c)) relevant.add(id)
    return { choices: members, cone, relevant: [...relevant], cache: new Map() }
  })
  const reachable = new Map(open.map((choice, i) => [choice, cones[i]]))
  const reach = new Set(groups.flatMap((g) => [...g.cone]))
  for (const { target } of summaries) reach.add(target)

  function extend(base, delta, added) {
    const next = new Set(delta).add(added)
    const has = (id) => base.has(id) || next.has(id)
    const queue = [added]
    for (const id of queue) {
      if ((limits.get(id) || []).some((c) => violates(c, has))) return null
      for (const rule of watches.get(id) || []) {
        if (summaries.has(rule) || has(rule.target)) continue
        if (!rule.guards.every(has) || count(rule.from, has) < rule.need) continue
        next.add(rule.target)
        queue.push(rule.target)
      }
    }
    return next
  }

  function analyze(group, base, collect) {
    const visited = new Set()
    const used = new Set()
    let common = null
    const visit = (delta) => {
      // No descendant can remove a fact that this partial world already has.
      if (!collect && common && [...common].every((id) => delta.has(id))) return
      const key = JSON.stringify([...delta].sort())
      if (visited.has(key)) return
      visited.add(key)
      const has = (id) => base.has(id) || delta.has(id)
      let choice, options
      for (const c of group.choices) {
        if (!active(c, has)) continue
        const missing = c.members.filter((id) => !has(id))
        if (c.members.length - missing.length >= c.min) continue
        if (!options || missing.length < options.length) [choice, options] = [c, missing]
      }
      if (!choice) {
        if (collect) {
          collect.push(delta)
          return
        }
        common = common ? new Set([...common].filter((id) => delta.has(id))) : delta
        return
      }
      if (!collect) used.add(choice)
      for (const id of options) {
        const next = extend(base, delta, id)
        if (next) visit(next)
      }
    }
    visit(new Set())
    // Joined choices can explain different checks. Use an authored reason
    // only when all explored choices that can reach this fact agree.
    return (
      common &&
      [...common].map((id) => {
        const reasons = new Set()
        for (const c of used) if (reachable.get(c).has(id)) reasons.add(c.reason)
        return [id, reasons.size === 1 ? [...reasons][0] : undefined]
      })
    )
  }
  // Facts outside this component cannot change its cached result.
  const search = (group, base) =>
    remember(group.cache, group.relevant.map((id) => (base.has(id) ? 1 : 0)).join(''), CACHE_LIMIT, () =>
      analyze(group, base),
    )
  const leaves = (base) => {
    const options = []
    const has = (id) => base.has(id)
    for (const group of groups) {
      if (!group.choices.some((c) => active(c, has) && count(c.members, has) < c.min)) continue
      const sets = []
      analyze(group, base, sets)
      options.push(sets)
    }
    return options
  }
  return { groups, reach, search, leaves, summaries: new Map([...summaries].map((r) => [r.target, r.from])) }
}
