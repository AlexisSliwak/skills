// A sequence refers to specific, distinct, non-simultaneous occurrences in
// one run. Entry dates and the order of checklist clicks have no role here.
export function compileSequences(sequences = [], known, scopeGrant = (rule) => [rule]) {
  const hidden = new Set(),
    rules = [],
    constraints = []
  const nodes = new Map(),
    pairs = new Map()
  function internal(kind, ...ids) {
    const key = 'sequence:' + JSON.stringify([kind, ...ids])
    if (known.has(key)) throw Error('Reserved sequence fact ' + key)
    hidden.add(key)
    return key
  }
  const before = (a, b) => internal('before', a, b)
  function connect(a, b) {
    if (!nodes.has(a)) nodes.set(a, new Set())
    nodes.get(a).add(b)
  }
  for (const { events, grants = [], provenBy = [], reason, context } of sequences) {
    if (
      !Array.isArray(events) ||
      events.length < 2 ||
      new Set(events).size !== events.length ||
      !Array.isArray(grants) ||
      !Array.isArray(provenBy) ||
      (!grants.length && !provenBy.length) ||
      ![...events, ...grants, ...provenBy].every((id) => known.has(id)) ||
      !reason?.trim()
    )
      throw Error('Invalid sequence. Name distinct occurrences, a consequence or witness, and a reason.')
    const edges = []
    for (let i = 1; i < events.length; i++) {
      const a = events[i - 1],
        b = events[i]
      connect(a, b)
      connect(b, a)
      edges.push(before(a, b))
      if (grants.length) {
        const pair = [a, b].sort()
        pairs.set(JSON.stringify(pair), pair)
      }
      // The record establishes both endpoints and the order. Giving the
      // endpoints separately keeps the public witness easy to follow.
      for (const source of provenBy) {
        for (const target of [a, b, before(a, b)]) rules.push({ target, from: [source], context, reason })
      }
    }
    for (const target of grants) rules.push(...scopeGrant({ target, from: edges, context, reason }))
  }
  for (const [a, b] of pairs.values()) {
    const when = internal('observed', a, b)
    rules.push({ target: when, from: [a, b], reason: 'Both events happened.' })
    constraints.push({
      when,
      members: [before(a, b), before(b, a)],
      min: 1,
      max: 1,
      reason: 'This result follows in every possible order of the recorded events.',
    })
  }
  // Acyclic partial orders always have a linear extension. Search only the
  // comparisons that can affect a consequence, and reject cycles everywhere.
  const seen = new Set()
  for (const start of nodes.keys()) {
    if (seen.has(start)) continue
    const group = new Set([start])
    for (const id of group) {
      seen.add(id)
      for (const neighbor of nodes.get(id)) group.add(neighbor)
    }
    if (group.size > 32)
      throw Error('Sequence group too large. Split independent timelines or use a dedicated order solver.')
    for (const a of group)
      for (const b of group) {
        if (a === b) continue
        if (a < b)
          constraints.push({
            members: [before(a, b), before(b, a)],
            max: 1,
            reason: 'These events would have to happen in contradictory orders.',
          })
        for (const c of group)
          if (c !== a && c !== b)
            rules.push({
              target: before(a, c),
              from: [before(a, b), before(b, c)],
              reason: 'The recorded event order fixes the intervening sequence.',
            })
      }
  }
  return { hidden: [...hidden], rules, constraints }
}

// An award can require an exact order without the player's timestamps
// establishing it. Use exposed, authored actions only. A sufficient route
// alone never forbids another way of earning the same award.
export function orderedAwards(guide, progress) {
  const result = new Map()
  if (!guide.sequences?.length || !guide.awards?.length) return result
  const awards = new Map(guide.awards.map((a) => [a.id, a]))
  const steps = new Set(guide.steps.map((s) => s.id))
  const known = (id) => progress.known.has(id)
  for (const rule of guide.sequences) {
    const { events, context = {}, provenBy = [], grants = [] } = rule
    if (!events.every((k) => steps.has(k))) continue
    const conditions = Object.entries(context)
    if (conditions.some(([k, v]) => progress.context?.[k] != null && progress.context[k] !== v)) continue
    const pending = conditions.some(([k]) => progress.context?.[k] == null)
    for (const id of provenBy) {
      const award = awards.get(id)
      if (!award || known(id) || award.outside || award.hold || award.pending) continue
      if (!grants.includes(id) && !events.every((k) => award.support?.includes(k))) continue
      if (!result.has(id))
        result.set(id, { id, paths: [], next: new Set(), later: new Set(), gaps: new Set(), status: 'ready' })
      const plan = result.get(id)
      if (pending) plan.status = 'conditions'
      plan.paths.push(events)
      const first = events.findIndex((k) => !known(k))
      if (first < 0) continue
      plan.next.add(events[first])
      for (const key of events.slice(first + 1)) {
        if (known(key)) plan.gaps.add(key)
        else plan.later.add(key)
      }
    }
  }
  for (const plan of result.values()) {
    for (const key of plan.later) plan.next.delete(key)
    if (plan.status === 'ready' && (plan.gaps.size || !plan.next.size)) plan.status = 'verify'
    if (plan.status !== 'ready') plan.next.clear()
  }
  return result
}
