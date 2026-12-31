// A recorded threshold can prove a number without identifying its members.
// The ordinary solver handles small overlapping sets. An author can opt a
// large interchangeable pool into an exact count representation.
const signature = (ids) => JSON.stringify([...ids].sort())
const overlaps = (set, ids) => ids.some((id) => set.has(id))
const count = (ids, has) => ids.reduce((n, id) => n + Number(has(id)), 0)

export function compilePools(rules, constraints, addRule) {
  const pools = new Map()
  for (const c of constraints) {
    if (!c.symmetric) continue
    const key = signature(c.members)
    if (!pools.has(key)) pools.set(key, { members: new Set(c.members), bounds: [] })
    pools.get(key).bounds.push({ ...c })
  }
  for (const [key, { members, bounds }] of pools) {
    // Named receipts may force particular members. No rule can *distinguish*
    // the anonymous ones. Check the fully compiled graph, including exclusions,
    // platform restrictions, private intermediates and generated chronology.
    const reject = () => {
      throw Error('Non-interchangeable members of symmetric counter ' + [...members][0])
    }
    for (const c of constraints) {
      if (overlaps(members, c.guards)) reject()
      if (overlaps(members, c.members) && (signature(c.members) !== key || (c.min && !c.symmetric))) reject()
    }
    const tests = rules.filter((r) => overlaps(members, r.from))
    for (const rule of tests) if (signature(rule.from) !== key) reject()
    for (const lower of bounds) {
      // A guaranteed minimum fires every covered threshold with the same
      // historical conditions. Multiple receipts overlap by maximum, not sum.
      for (const r of tests) {
        if (r.need > lower.min) continue
        const from = [...new Set([...lower.guards, ...r.guards])]
        if (!from.includes(r.target)) addRule(r.target, from, undefined, r.reason)
      }
      // Keep upper bounds on named members. Two active receipts can also
      // contradict one another without identifying any single member.
      for (const upper of [...constraints]) {
        if (upper.max >= lower.min || signature(upper.members) !== key) continue
        const guards = [...new Set([...lower.guards, ...upper.guards])]
        constraints.push({
          members: guards,
          guards: [],
          min: 0,
          max: guards.length - 1,
          reason: 'These records require incompatible counts for the same list.',
        })
      }
    }
  }
  for (const c of constraints) if (c.symmetric) c.min = 0
  return [...pools.values()]
}

const incomplete = () => ({ exact: false, unnamed: 0, possible: [] })

// Minimize the number of *different* additional credits. An ordinary term
// costs one if all its inputs hold. A certified pool can first allocate its
// unnamed credit outside this particular query, including to known members.
export function creditQuery(known, alternatives, summaries, pools, limit) {
  const last = new Map()
  alternatives.forEach((group, i) => {
    for (const option of group) for (const id of option) last.set(id, i)
  })
  const pooled = new Set(pools.flatMap((c) => [...c.members]))
  return (targets) => {
    const missing = new Set(targets.filter((id) => !known.has(id)))
    const possible = new Set()
    const finish = new Map()
    const through = new Map()
    const term = (inputs, cost) => {
      const at = inputs.reduce((a, k) => Math.max(a, last.get(k) ?? -1), -1)
      if (!finish.has(at)) finish.set(at, [])
      finish.get(at).push(cost)
      for (const k of inputs) through.set(k, Math.max(at, through.get(k) ?? -1))
    }
    for (const id of missing) {
      if (pooled.has(id)) continue
      const inputs = (summaries.get(id) || [id]).filter((key) => !known.has(key))
      if (inputs.every((k) => last.has(k)))
        term(inputs, (has) => {
          if (!inputs.every(has)) return 0
          possible.add(id)
          return 1
        })
    }
    for (const { members, bounds } of pools) {
      const population = [...members]
      const subset = population.filter((id) => missing.has(id))
      if (!subset.length) continue
      const outside = members.size - subset.length
      term([...population, ...bounds.flatMap((b) => b.guards)], (has) => {
        let floor = 0
        for (const b of bounds) if (b.guards.every(has)) floor = Math.max(floor, b.min)
        const n = Math.max(count(subset, has), floor - outside)
        // A branch can identify particular members without using the counter.
        // Only an unallocated place makes every other member a candidate.
        if (n) {
          const open = floor > 0 && floor > count(population, has)
          for (const id of subset) if (open || has(id)) possible.add(id)
        }
        return n
      })
    }
    const score = (i, facts) =>
      (finish.get(i) || []).reduce((n, cost) => n + cost((k) => known.has(k) || facts.has(k)), 0)
    const start = new Set()
    let frontier = [{ facts: start, n: score(-1, start) }]
    // Finalize a term as soon as its last contributor is known. Equivalent
    // futures need only the cheapest prefix. Independent pairs never multiply.
    for (const [i, options] of alternatives.entries()) {
      const distinct = new Map()
      for (const option of options) {
        const keys = [...option].filter((k) => through.has(k))
        distinct.set(signature(keys), keys)
      }
      if (distinct.size === 1 && distinct.has('[]')) continue
      const next = new Map()
      if (frontier.length * distinct.size > limit * 64) return incomplete()
      for (const state of frontier) {
        for (const add of distinct.values()) {
          const combined = new Set([...state.facts, ...add])
          const n = state.n + score(i, combined)
          const keep = [...combined].filter((k) => through.get(k) > i)
          const key = signature(keep)
          if (!next.has(key) || n < next.get(key).n) next.set(key, { facts: new Set(keep), n })
          if (next.size > limit) return incomplete()
        }
      }
      frontier = [...next.values()]
    }
    const unnamed = Math.min(...frontier.map((state) => state.n))
    return { exact: true, unnamed, possible: unnamed ? [...possible] : [] }
  }
}
