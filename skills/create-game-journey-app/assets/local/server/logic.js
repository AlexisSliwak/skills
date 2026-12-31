import { compileChoices, minimalSubset, remember, violates, STATE_LIMIT } from './possible-worlds.js'
import { compilePools, creditQuery } from './credits.js'

const literal = (axis, value) => 'context:' + JSON.stringify([axis, value])
const plain = (o) => !!o && typeof o === 'object' && !Array.isArray(o)

// Definite clauses with distinct-count thresholds, plus small finite choices.
// Unknowns never supply negative premises. A support records its proof, not an
// acquisition time. Conditions on `axes` describe history, never a preference.
export function compileRules(input, { constraints: bounds = [], axes = {}, exclude = [], hidden = [] } = {}) {
  const incoming = new Map(),
    watches = new Map(),
    literals = new Map(),
    rules = [],
    constraints = []
  for (const [axis, values] of Object.entries(axes)) {
    if (!Array.isArray(values) || !values.length || new Set(values).size !== values.length)
      throw Error('Invalid history axis ' + axis)
    for (const value of values) literals.set(literal(axis, value), [axis, value])
  }
  const conditions = (context = {}) => {
    if (!plain(context)) throw Error('Invalid history condition')
    return Object.entries(context).map(([axis, value]) => {
      const id = literal(axis, value)
      if (!literals.has(id)) throw Error('Unknown history condition ' + axis + ' = ' + value)
      return id
    })
  }
  function addRule(target, from, minimum, reason, guards = []) {
    const facts = [...new Set(from)]
    const need = minimum ?? facts.length
    if (!target || !facts.length || !Number.isInteger(need) || need < 1 || need > facts.length || !reason)
      throw Error('Invalid implication for ' + target)
    const rule = { target, from: facts, need, guards, reason, index: rules.length }
    rules.push(rule)
    if (!incoming.has(target)) incoming.set(target, [])
    incoming.get(target).push(rule)
    const watch = (fact, guard) => {
      if (!watches.has(fact)) watches.set(fact, [])
      watches.get(fact).push([rule, guard])
    }
    for (const fact of facts) watch(fact, false)
    for (const fact of guards) watch(fact, true)
  }
  for (const { target, proves, from, minimum, reason, context } of input) {
    const targets = proves ? conditions(proves) : [target]
    if (!targets.length || (proves && target)) throw Error('Invalid implication for ' + target)
    for (const id of targets) addRule(id, from, minimum, reason, conditions(context))
  }
  for (const { members, min = 0, max, when, context, reason, symmetric } of bounds) {
    const facts = [...new Set(members)]
    const most = max ?? facts.length
    if (symmetric !== undefined && (symmetric !== true || !when || min < 1 || min >= facts.length))
      throw Error('A symmetric counter needs a witnessed, partial minimum')
    if (
      !facts.length ||
      ![min, most].every(Number.isInteger) ||
      min < 0 ||
      min > most ||
      most > facts.length ||
      (min === 0 && most === facts.length) ||
      !reason
    )
      throw Error('Invalid constraint for ' + facts.join(', '))
    const guards = [...(when === undefined ? [] : [when]), ...conditions(context)]
    // Requiring every member is a definite rule and needs no search.
    const definite = min === facts.length && guards.length > 0
    if (definite) for (const id of facts) addRule(id, guards, undefined, reason)
    else constraints.push({ members: facts, min, max: most, guards, reason, symmetric })
  }
  for (const [axis, values] of Object.entries(axes)) {
    constraints.push({
      members: values.map((value) => literal(axis, value)),
      min: 1,
      max: 1,
      guards: [],
      axis,
      reason: 'Every supported history leads to the same result.',
    })
  }
  for (const context of exclude) {
    const members = conditions(context)
    if (!members.length) throw Error('Invalid history exclusion')
    constraints.push({
      members,
      min: 0,
      max: members.length - 1,
      guards: [],
      reason: 'These history conditions cannot occur together.',
    })
  }
  const pools = compilePools(rules, constraints, addRule)
  const limits = constraints.filter((c) => c.max < c.members.length)
  const choices = compileChoices(rules, constraints)
  const priv = new Set(hidden)
  const visible = (id) => !priv.has(id) && !literals.has(id)

  function add(state, facts, except) {
    const { proofs, counts, guards } = state
    const queue = []
    for (const [id, proof] of facts)
      if (id !== except && !proofs.has(id)) {
        proofs.set(id, proof)
        queue.push(id)
      }
    for (const id of queue) {
      for (const [rule, guard] of watches.get(id) || []) {
        if (guard) guards[rule.index]++
        else counts[rule.index]++
        if (proofs.has(rule.target) || counts[rule.index] < rule.need) continue
        if (guards[rule.index] < rule.guards.length) continue
        const sources = rule.from.filter((k) => proofs.has(k)).slice(0, rule.need)
        proofs.set(rule.target, { sources: [...sources, ...rule.guards], reason: rule.reason })
        if (rule.target === except) return state
        queue.push(rule.target)
      }
    }
    return state
  }
  const run = (base, except) =>
    add(
      { proofs: new Map(), counts: new Uint32Array(rules.length), guards: new Uint32Array(rules.length) },
      [...base].map((id) => [id, null]),
      except,
    ).proofs
  // Null means that no legal history contains every assertion.
  function solve(base) {
    const state = {
      proofs: new Map(),
      counts: new Uint32Array(rules.length),
      guards: new Uint32Array(rules.length),
    }
    const { proofs } = add(
      state,
      [...base].map((id) => [id, null]),
    )
    const has = (id) => proofs.has(id)
    if (limits.some((c) => violates(c, has))) return null
    for (const group of choices.groups) {
      const result = choices.search(group, proofs)
      if (!result) return null
      for (const [id, reason] of result) if (!proofs.has(id)) add(state, [[id, { cases: true, reason }]])
    }
    return proofs
  }
  function casesProof(id, base) {
    const sources = minimalSubset(base, (subset) => !!solve(subset)?.has(id))
    // The same records can settle unrelated choices for different reasons.
    const reason = solve(sources).get(id)?.reason
    return { sources, reason: reason || 'Every legal history requires this.', cases: true }
  }

  function close(evidence, observed) {
    const seeds = new Set(evidence)
    const base = [...evidence, ...observed]
    const settled = solve(base)
    // A contradiction has no closure. Keep only consequences of definite rules,
    // each traceable to an assertion, so the player can find the mistake.
    const known = settled || run(base)
    for (const [id, proof] of known) if (proof?.cases) known.set(id, casesProof(id, base))
    const supports = new Map()
    for (const [id, proof] of known) {
      if (!visible(id)) continue
      if (proof) {
        supports.set(id, proof)
        continue
      }
      // Test independent support with this assertion removed. In particular,
      // a manual trophy may imply goals which then imply that trophy again.
      // The cycle must never lock the sole assertion.
      const possible = incoming
        .get(id)
        ?.filter(
          (rule) =>
            rule.from.filter((k) => known.has(k)).length >= rule.need &&
            rule.guards.every((k) => known.has(k)),
        )
      if (possible?.length) {
        const direct = possible.find(
          (rule) =>
            !rule.guards.length && rule.from.filter((x) => x !== id && seeds.has(x)).length >= rule.need,
        )
        if (direct) {
          supports.set(id, {
            reason: direct.reason,
            sources: direct.from.filter((x) => x !== id && seeds.has(x)).slice(0, direct.need),
          })
          continue
        }
        // Follow this independent derivation to actual records. The normal
        // closure can lead back to the very check we removed for this test.
        const independent = run(base, id)
        const other = independent.get(id)
        if (other) {
          const seen = new Set(other.sources),
            sources = []
          for (const fact of seen) {
            const support = independent.get(fact)
            if (support) for (const source of support.sources) seen.add(source)
            else sources.push(fact)
          }
          supports.set(id, { reason: other.reason, sources })
          continue
        }
      }
      if (!settled || !choices.reach.has(id)) continue
      const rest = base.filter((k) => k !== id)
      if (solve(rest)?.has(id)) supports.set(id, casesProof(id, rest))
    }
    // Private intermediates and history conditions have no checklist entry.
    // Follow them to the records that established them.
    for (const [id, proof] of supports) {
      const seen = new Set(proof.sources),
        sources = [],
        context = {}
      for (const fact of seen) {
        const support = visible(fact) ? null : known.get(fact)
        if (support) for (const source of support.sources) seen.add(source)
        else if (literals.has(fact)) {
          const [axis, value] = literals.get(fact)
          context[axis] = value
        } else sources.push(fact)
      }
      supports.set(id, { ...proof, sources, ...(Object.keys(context).length ? { context } : {}) })
    }
    const describe = (ids, core, reason) => {
      const context = Object.fromEntries(core.flatMap((id) => (literals.has(id) ? [literals.get(id)] : [])))
      const assertions = core.filter((id) => !literals.has(id))
      const shown = ids.filter(visible)
      return { ids: shown.length ? shown : assertions, assertions, context, reason }
    }
    let conflicts = []
    if (!settled) {
      const has = (id) => known.has(id)
      conflicts = limits
        .filter((c) => violates(c, has))
        .map((c) => {
          const core = minimalSubset(base, (subset) => {
            const facts = run(subset)
            return violates(c, (id) => facts.has(id))
          })
          return describe(c.members.filter(has), core, c.reason)
        })
      if (!conflicts.length) {
        const core = minimalSubset(base, (subset) => !solve(subset))
        conflicts = [describe([], core, 'These records cannot share one legal history.')]
      }
    }
    return {
      facts: known,
      known: new Map([...known].filter(([id]) => visible(id))),
      supports,
      seeds,
      conflicts,
      context: Object.fromEntries(
        [...known.keys()].flatMap((id) => (literals.has(id) ? [literals.get(id)] : [])),
      ),
    }
  }
  const cache = new Map()
  const countsFor = (facts) =>
    creditQuery(facts, choices.leaves(facts), choices.summaries, pools, STATE_LIMIT)

  // Optional, on-demand proof for a numeric minimum. Reduce against original
  // records, never the inferred names. An expensive explanation may be
  // omitted. It must never be assembled from an incomplete calculation.
  function witness(base, ids, minimum) {
    let remaining = 128
    function sufficient(subset) {
      if (--remaining < 0) return false
      const facts = solve(subset)
      const named = ids.filter((key) => facts.has(key)).length
      if (named >= minimum) return true
      const { exact, unnamed } = countsFor(facts)(ids)
      return exact && named + unnamed >= minimum
    }
    if (!sufficient(base)) return null
    const core = minimalSubset(base, sufficient)
    if (!sufficient(core)) return null
    return {
      sources: core.filter(visible),
      context: Object.fromEntries(core.filter((k) => literals.has(k)).map((k) => literals.get(k))),
    }
  }
  return function resolve(evidence, context = {}, observe) {
    const facts = [...new Set(evidence)].sort()
    const observed = conditions(context).sort()
    const result = remember(cache, JSON.stringify([facts, observed]), 32, () => close(facts, observed))
    // Internal queries stay out of public results and their serialized copies.
    if (!result.conflicts.length)
      observe?.({
        settled: (id) => result.facts.has(id),
        credits(ids) {
          if (!pools.length && !choices.groups.length) return { exact: true, unnamed: 0, possible: [] }
          result.credits ??= countsFor(result.facts)
          return result.credits(ids)
        },
        witness: (ids, minimum) => witness([...facts, ...observed], ids, minimum),
      })
    // Callers own their collections. The shared entry stays unchanged.
    const copyProofs = (rows) =>
      new Map(
        [...rows].map(([id, proof]) => [
          id,
          proof && {
            ...proof,
            sources: [...proof.sources],
            ...(proof.context && { context: { ...proof.context } }),
          },
        ]),
      )
    return {
      known: copyProofs(result.known),
      supports: copyProofs(result.supports),
      seeds: new Set(result.seeds),
      conflicts: result.conflicts.map((c) => ({
        ...c,
        ids: [...c.ids],
        assertions: [...c.assertions],
        context: { ...c.context },
      })),
      context: { ...result.context },
    }
  }
}
