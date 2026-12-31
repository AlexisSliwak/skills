// A reference game, independent of the app's rules, planner and records.
// One state is a possible real situation. The guide sees only its observation.
// This checks bounded, closed slices. It cannot prove that a source listed
// every outcome of a real game.
import assert from 'node:assert/strict'

const named = (v) => typeof v === 'string' && v.trim().length > 0
const record = (o) => o && typeof o === 'object' && !Array.isArray(o)
function fields(value, allowed, where) {
  assert(record(value), 'Invalid ' + where)
  for (const key of Object.keys(value)) assert(allowed.includes(key), 'Unknown ' + where + ' field ' + key)
}
const distinct = (values) => Array.isArray(values) && new Set(values).size === values.length
const maxNodes = 4096
const maxEdges = 65536

function projectionFacts(projection) {
  if (projection === undefined) return null
  fields(projection, ['facts', 'creditSets'], 'projection')
  const { facts, creditSets = [] } = projection
  assert(
    distinct(facts) && facts.length && facts.every(named),
    'Name distinct public facts in the projection',
  )
  const scope = new Set(facts)
  assert(
    Array.isArray(creditSets) &&
      creditSets.every((group) => distinct(group) && group.length && group.every((id) => scope.has(id))) &&
      distinct(creditSets.map((group) => JSON.stringify([...group].sort()))),
    'Invalid credit sets in projection',
  )
  return scope
}

// The observations used to choose an action must also suffice to justify
// its checks and counts. Compare against hidden truth only after deciding.
function checkProjection({ projection, states }, node, advice, where) {
  const { facts, creditSets = [] } = projection
  const realities = node.ids.map((id) => new Set(states[id].real))
  const known = facts.filter((k) => realities.every((real) => real.has(k)))
  assert(distinct(advice.known), 'Missing or repeated check in projection at ' + where)
  assert.deepEqual([...advice.known].sort(), known.sort(), 'Incorrect implied checks at ' + where)
  const floors = creditSets.map((group) =>
    realities.reduce((min, real) => Math.min(min, group.filter((k) => real.has(k)).length), group.length),
  )
  assert.deepEqual(advice.creditFloors ?? [], floors, 'Incorrect guaranteed counts at ' + where)
}

// Retrograde search. The player chooses one action. Every possible outcome
// of that action must finish. Processing back edges in distance order makes
// the last child the worst case. A bare cycle never seeds a finite bound.
function ranks(nodes, selectable = () => true) {
  const result = new Map()
  const pending = new Map()
  for (const node of nodes) if (node.won) result.set(node, 0)
  for (const [node, length] of result) {
    for (const move of node.parents) {
      if (result.has(move.from) || !selectable(move)) continue
      const left = (pending.get(move) ?? move.outcomes.length) - 1
      pending.set(move, left)
      if (left === 0) result.set(move.from, length + 1)
    }
  }
  return result
}

// A retry can keep a path to an observable win after every outcome without
// a finite move bound. Remove actions that can strand the player, then
// look for paths again. A cycle with no remaining exit is not a retry.
function retryRegion(nodes, guaranteed) {
  let viable = new Set(nodes)
  const unsafe = new Set()
  while (viable.size > guaranteed.size) {
    const live = new Set(guaranteed.keys())
    for (const node of live) for (const move of node.parents) if (!unsafe.has(move)) live.add(move.from)
    if (live.size === viable.size) break
    for (const node of viable) if (!live.has(node)) for (const move of node.parents) unsafe.add(move)
    viable = live
  }
  return viable
}

function budgetRows({ budget, budgets }) {
  if (budgets === undefined) return budget === undefined ? [] : [budget]
  assert(budget === undefined, 'Specify budget or budgets, never both')
  assert(Array.isArray(budgets) && budgets.length, 'Expected a nonempty list of budgets')
  return budgets
}

// Price the unchosen moves too. Only a public meter can reveal a hidden bill.
function checkCharges(states, budget) {
  fields(budget, ['unit', 'basis', 'limit', 'optimal', 'charges', 'perMove'], 'budget')
  const { unit, basis, limit, optimal, charges, perMove } = budget
  const valid = (n) => Number.isSafeInteger(n) && n >= 0
  assert(named(unit) && named(basis) && valid(limit), 'Invalid budget')
  assert(optimal === undefined || typeof optimal === 'boolean', 'Invalid budget objective')
  if (perMove !== undefined) {
    assert(valid(perMove) && charges === undefined, 'Use a fixed perMove charge or a full budget table')
    return
  }
  function exact(row, ids) {
    assert(record(row), 'Missing charges')
    assert.deepEqual(Object.keys(row).sort(), [...ids].sort(), 'Incomplete or extra charges')
  }
  const active = Object.keys(states).filter((id) => Object.keys(states[id].moves ?? {}).length)
  exact(charges, active)
  for (const id of active) {
    const { moves } = states[id]
    exact(charges[id], Object.keys(moves))
    for (const [action, outcomes] of Object.entries(moves)) {
      const charge = charges[id][action]
      if (valid(charge)) continue
      exact(charge, outcomes)
      assert(
        outcomes.every((to) => valid(charge[to])),
        'Invalid charge at ' + id + ' · ' + action,
      )
    }
  }
}

// Choose one move for every hidden state and every limit. At a common
// destination a violation of any one limit defeats the claim, so keep each
// minimum separately. This assumes no transfers or refunds between limits.
function fitsBudget({ states }, root, budgets, limits, offered) {
  const graph = new Map()
  let edges = 0
  const enter = (view, funds) => {
    const key = JSON.stringify([view.ids, funds])
    if (!graph.has(key)) {
      assert(graph.size < maxNodes, 'Budget search exceeded its state limit. Reduce the slice.')
      graph.set(key, { view, funds, won: view.won, parents: [] })
    }
    return graph.get(key)
  }
  const start = enter(
    root,
    root.ids.map(() => limits),
  )
  for (const from of graph.values()) {
    if (from.won) continue
    const { view, funds } = from
    const required = []
    const link = (outcomes) => {
      const move = { from, outcomes }
      for (const child of outcomes) child.parents.push(move)
    }
    const actions = offered ? offered.get(view.see).actions : view.moves.keys()
    next: for (const action of actions) {
      const remaining = new Map()
      for (const [i, id] of view.ids.entries()) {
        for (const to of states[id].moves[action]) {
          const balances = remaining.get(to) ?? []
          for (const [k, budget] of budgets.entries()) {
            const price = budget.perMove ?? budget.charges[id][action]
            const left = funds[i][k] - (typeof price === 'number' ? price : price[to])
            if (left < 0) {
              if (offered) return false
              continue next
            }
            balances[k] = Math.min(left, balances[k] ?? Infinity)
          }
          remaining.set(to, balances)
        }
      }
      const { outcomes } = view.moves.get(action)
      // An adversary can repeat a return to the very same uncertainty
      // with no extra funds. No finite guarantee needs this move.
      if (
        !offered &&
        outcomes.includes(view) &&
        view.ids.every((id, i) => remaining.get(id).every((left, k) => left <= funds[i][k]))
      )
        continue
      edges += outcomes.length
      assert(edges <= maxEdges, 'Budget search exceeded its transition limit. Reduce the slice.')
      const children = outcomes.map((child) =>
        enter(
          child,
          child.ids.map((id) => remaining.get(id)),
        ),
      )
      if (offered) required.push(...children)
      else link(children)
    }
    // A budget promise covers every displayed alternative, including
    // taking several in succession. Even zero-cost loops must terminate.
    if (required.length) link(required)
  }
  return ranks(graph.values()).has(start)
}

export function solveStrategy(spec) {
  fields(
    spec,
    [
      'name',
      'basis',
      'goal',
      'start',
      'states',
      'expected',
      'shortest',
      'views',
      'projection',
      'budget',
      'budgets',
    ],
    'strategy',
  )
  const facts = projectionFacts(spec.projection)
  const { states, start, name } = spec
  assert(named(name) && named(spec.basis) && record(states), 'Name the strategy and its independent rules')
  assert(spec.shortest === undefined || typeof spec.shortest === 'boolean', 'Invalid shortest in ' + name)
  const valid = (ids) =>
    distinct(ids) && ids.length && ids.every((id) => named(id) && Object.hasOwn(states, id))
  assert(valid(start), 'Invalid starting states in ' + name)
  const raw = new Set(start)
  for (const id of raw) {
    const state = states[id]
    fields(state, facts ? ['see', 'won', 'moves', 'real'] : ['see', 'won', 'moves'], 'state ' + id)
    if (facts)
      assert(
        distinct(state.real) && state.real.every((key) => facts.has(key)),
        'Specify exact reality within the projection at ' + id,
      )
    assert(
      named(state.see) && (state.won === undefined || typeof state.won === 'boolean'),
      'Invalid state ' + id,
    )
    assert(state.moves === undefined || record(state.moves), 'Invalid moves at ' + id)
    for (const [key, outcomes] of Object.entries(state.moves ?? {})) {
      assert(named(key) && valid(outcomes), 'Invalid outcomes at ' + id + ' · ' + key)
      for (const child of outcomes) raw.add(child)
    }
  }
  assert.equal(raw.size, Object.keys(states).length, 'Detached states in ' + name)
  const nodes = new Map()
  function split(ids) {
    const views = new Map()
    for (const id of ids) {
      const { see } = states[id]
      if (!views.has(see)) views.set(see, new Set())
      views.get(see).add(id)
    }
    const groups = []
    for (const [see, group] of views) {
      const ids = [...group].sort()
      const key = JSON.stringify(ids)
      if (!nodes.has(key)) {
        assert(
          nodes.size < maxNodes,
          'Strategy exceeds 4096 information sets. Split or prove a smaller abstraction.',
        )
        nodes.set(key, {
          ids,
          see,
          won: ids.every((id) => states[id].won),
          parents: [],
          moves: new Map(),
        })
      }
      groups.push(nodes.get(key))
    }
    return groups
  }
  const roots = split(start)
  assert.equal(roots.length, 1, 'A strategy must begin with a single public observation')
  let edges = 0
  for (const node of nodes.values()) {
    if (node.won) continue
    const rows = node.ids.map((id) => states[id].moves ?? {})
    for (const action of Object.keys(rows[0])) {
      if (!rows.every((row) => Object.hasOwn(row, action))) continue
      const outcomes = split(rows.flatMap((row) => row[action]))
      edges += outcomes.length
      assert(edges <= maxEdges, 'Too many strategy outcomes. Reduce this reference slice.')
      const move = { from: node, action, outcomes }
      node.moves.set(action, move)
      for (const child of outcomes) child.parents.push(move)
    }
  }
  const all = [...nodes.values()]
  const guaranteed = ranks(all)
  // A possible result is not a guarantee. An uncertain retry can have a
  // successful play without any finite worst-case bound.
  const possible = new Set(all.filter((b) => b.ids.some((id) => states[id].won)))
  for (const node of possible) for (const move of node.parents) possible.add(move.from)
  const root = roots[0]
  const result = guaranteed.get(root) ?? (possible.has(root) ? 'conditional' : 'no-policy')
  const answer = { root, nodes: all, result, guaranteed, possible }
  const budgets = budgetRows(spec)
  if (budgets.length) {
    for (const row of budgets) checkCharges(states, row)
    assert(distinct(budgets.map((row) => row.unit.trim().normalize())), 'Use distinct budget units')
    const limits = budgets.map((row) => row.limit)
    const fits = guaranteed.has(root) && fitsBudget(spec, root, budgets, limits)
    answer.budget = { fits }
    // Lower just one bound at a time. Saving on one currency by exceeding
    // another is a different offer, never a cheaper way to meet this one.
    if (budgets.some((row) => row.optimal)) {
      answer.budget.optimal =
        fits &&
        budgets.every(({ optimal, limit }, i) => {
          if (!optimal || !limit) return true
          const reduced = limits.slice()
          reduced[i]--
          return !fitsBudget(spec, root, budgets, reduced)
        })
    }
  }
  return answer
}

// Decide receives the public observation, never the hidden state IDs. Test
// every offered continuation. Check the actual first choices as a policy too,
// since individually reversible recommendations can loop forever.
export function checkStrategy(spec, decide, transition = () => {}) {
  const { name } = spec
  const { root, nodes, result, guaranteed, possible, budget } = solveStrategy(spec)
  assert.equal(result, spec.expected, 'Wrong reference outcome for ' + name)
  if (spec.shortest) assert(guaranteed.has(root), 'No guaranteed shortest strategy in ' + name)
  const recoverable = retryRegion(nodes, guaranteed)
  const observed = new Map()
  const chosen = new Map()
  const reached = new Map([[root, name]])
  for (const [node, path] of reached) {
    const where = path + ' · ' + node.see + ' [' + node.ids.join(', ') + ']'
    if (!observed.has(node.see)) observed.set(node.see, decide(node.see))
    const advice = observed.get(node.see)
    const allowed = ['actions', 'finished', 'guarantee']
    if (spec.projection) allowed.push('known', 'creditFloors')
    fields(advice, allowed, 'advice')
    if (spec.projection) checkProjection(spec, node, advice, where)
    const { actions, finished, guarantee } = advice
    assert(distinct(actions) && actions.every(named), 'Invalid advice at ' + where)
    assert.equal(finished, node.won, 'Wrong completion at ' + where)
    if (node.won) assert(!actions.length, 'Advice continues after completion at ' + where)
    else if (guaranteed.has(node))
      assert(actions.length, 'A safe strategy exists but advice stops at ' + where)
    else if (recoverable.has(node))
      assert(actions.length, 'A retry is available but advice stops at ' + where)
    if (guarantee !== undefined) {
      assert(
        Number.isSafeInteger(guarantee) && guarantee >= 0 && guaranteed.has(node),
        'Unsupported guarantee at ' + where,
      )
    }
    for (const action of actions) {
      const step = where + ' → ' + action
      const move = node.moves.get(action)
      assert(move, 'Action is not legal in every indistinguishable situation at ' + step)
      assert(possible.has(node), 'Advice with no path to this goal at ' + step)
      if (guaranteed.has(node)) {
        const unsafe = move.outcomes.find((child) => !guaranteed.has(child))
        assert(!unsafe, 'Advice can lose the guarantee at ' + step + ' → ' + unsafe?.see)
      } else if (possible.has(node)) {
        assert(
          move.outcomes.some((child) => possible.has(child)),
          'Advice abandons the only chance at ' + step,
        )
        if (!chosen.has(node) && recoverable.has(node)) {
          const lost = move.outcomes.find((child) => !recoverable.has(child))
          assert(!lost, 'First recommendation can lose a retry at ' + step + ' → ' + lost?.see)
        }
      }
      transition(
        node.see,
        action,
        move.outcomes.map((child) => child.see),
      )
      for (const child of move.outcomes) {
        if (!reached.has(child)) reached.set(child, path + ' · ' + node.see + ' → ' + action)
      }
      if (!chosen.has(node)) chosen.set(node, move)
    }
  }
  const actual = ranks(nodes, (move) => chosen.get(move.from) === move)
  const chance = new Set(
    nodes.filter(
      (node) => node.won || (!recoverable.has(node) && node.ids.some((id) => spec.states[id].won)),
    ),
  )
  for (const node of chance)
    for (const move of node.parents) if (chosen.get(move.from) === move) chance.add(move.from)
  for (const [node, path] of reached) {
    if (!guaranteed.has(node)) {
      if (possible.has(node) && chosen.has(node))
        assert(chance.has(node), 'First recommendations can never reach the goal at ' + path)
      continue
    }
    assert(actual.has(node), 'Following the first recommendation can loop at ' + path + ' · ' + node.see)
    const bound = observed.get(node.see).guarantee
    if (bound !== undefined) assert(actual.get(node) <= bound, 'False promised move bound at ' + path)
    if (spec.shortest)
      assert.equal(
        actual.get(node),
        guaranteed.get(node),
        'Longer than the safest shortest strategy at ' + path,
      )
  }
  const report = { result, worst: actual.get(root) ?? null, examined: nodes.length, followed: reached.size }
  if (budget) {
    const rows = budgetRows(spec)
    const limits = rows.map((row) => row.limit)
    const claim =
      rows.length === 1 ? name : name + ' (' + rows.map((row) => row.limit + ' ' + row.unit).join(', ') + ')'
    assert(budget.fits, 'No guaranteed route within the budget in ' + claim)
    assert(budget.optimal !== false, 'A cheaper guarantee exists in ' + claim)
    assert(fitsBudget(spec, root, rows, limits, observed), 'Offered actions break the budget in ' + claim)
    report.budget = budget
  }
  return report
}
