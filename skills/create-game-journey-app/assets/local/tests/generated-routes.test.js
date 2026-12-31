import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveProgress } from '../server/progress.js'
import { projectGuide } from '../server/contexts.js'
import { recommend } from '../src/planner.js'

// Independent game rules. Re-enumerate all reachable positions including
// off-route starts. The finished set suffices only because none of these
// games consults past order. Optional badges always come from steps.
function positions({ steps, rules = [], constraints, goals: [{ targets, minimum }] }) {
  const bit = Object.fromEntries(steps.map((s, i) => [s.id, 1 << i]))
  const states = new Map()
  function visit(mask) {
    if (states.has(mask)) return states.get(mask).canWin
    const done = (id) => !!(mask & bit[id])
    const awards = new Set(rules.filter((r) => r.from.filter(done).length >= r.minimum).map((r) => r.target))
    const has = (id) => done(id) || awards.has(id)
    if (constraints.some((c) => (!c.when || has(c.when)) && c.members.filter(has).length > c.max))
      return undefined
    const finished = targets.filter(has).length >= minimum
    const available = [],
      winning = []
    for (const { id, window, access, accessAny, accessCount } of steps) {
      if (done(id) || (access && !access.every(has)) || (accessAny && !accessAny.some(has))) continue
      if (accessCount && accessCount.from.filter(has).length < accessCount.minimum) continue
      if (window && (has(window.until) || window.stops?.some((s) => s.all.every(has)))) continue
      if (window?.pause && has(window.pause.from) && !has(window.pause.until)) continue
      const outcome = visit(mask | bit[id])
      if (outcome === undefined) continue
      available.push(id)
      if (outcome) winning.push(id)
    }
    const canWin = finished || winning.length > 0
    states.set(mask, { available, winning, finished, canWin, has })
    return canWin
  }
  visit(0)
  return states.values()
}

function problem(pick) {
  const steps = Array.from({ length: 4 + pick(4) }, (_, i) => ({ id: String.fromCharCode(97 + i) }))
  const constraints = []
  for (const [i, step] of steps.entries()) {
    if (i && pick(3)) {
      const depends = steps
        .slice(0, i)
        .filter(() => !pick(3))
        .map((s) => s.id)
      if (depends.length) step[pick(2) ? 'accessAny' : 'access'] = depends
    }
    if (!pick(4)) {
      const until = steps[pick(steps.length)].id
      if (until !== step.id)
        step.window = { until, priority: 'critical', landmark: 'Before exit', recovery: 'Earlier save' }
    }
    if (!pick(10)) {
      const members = steps.filter(() => !pick(2)).map((s) => s.id)
      if (members.length > 1)
        constraints.push({ members, max: 1 + pick(members.length - 1), reason: 'Capacity' })
    }
  }
  const targets = steps.filter(() => !pick(2)).map((s) => s.id)
  if (!targets.length) targets.push(steps.at(-1).id)
  const minimum = pick(2) ? targets.length : 1 + pick(targets.length)
  return { steps, constraints, goals: [{ id: 'target', targets, minimum }] }
}

// A reward that requires a collection is still a separate action. Its
// qualifying checks can overlap other requirements or use up limited slots.
function countedProblem(pick) {
  const game = problem(pick)
  const { steps } = game
  for (let i = 3; i < steps.length; i++) {
    if (i < steps.length - 1 && pick(3)) continue
    const earlier = steps.slice(0, i).map((s) => s.id)
    const subset = earlier.filter(() => pick(3))
    const from = subset.length >= 3 ? subset : earlier
    steps[i].accessCount = { from, minimum: 2 + pick(from.length - 2) }
  }
  if (pick(2)) game.goals = [{ id: 'target', targets: [steps.at(-1).id], minimum: 1 }]
  return game
}

function mixedProblem(pick) {
  const one = (xs) => xs[pick(xs.length)]
  const ids = Array.from({ length: 4 + pick(4) }, (_, i) => String.fromCharCode(97 + i))
  const steps = ids.map((id) => ({ id }))
  const awards = Array.from({ length: 1 + pick(2) }, (_, i) => ({ id: 'medal' + i }))
  const rules = awards.map(({ id }) => {
    const from = ids.filter(() => pick(2))
    if (!from.length) from.push(one(ids))
    return { target: id, from, minimum: 1 + pick(from.length), reason: 'Award' }
  })
  const badges = awards.map((s) => s.id)
  const units = [...ids, ...badges]
  const constraints = []
  for (const [i, s] of steps.entries()) {
    if (i && pick(3)) {
      const needs = ids.slice(0, i).filter(() => !pick(3))
      if (needs.length) s[pick(2) ? 'accessAny' : 'access'] = needs
    }
    if (!pick(3)) {
      const until = one(ids.filter((k) => k !== s.id))
      s.window = { until, priority: 'critical', landmark: 'Before exit', recovery: 'Earlier save' }
      const all = units.filter((id) => id !== s.id && id !== until && !pick(3))
      if (all.length && pick(2)) s.window.stops = [{ all, label: 'Closing' }]
    }
    if (!pick(7)) {
      const members = ids.filter(() => pick(2))
      if (members.length > 1) {
        const bound = { members, max: 1 + pick(members.length - 1), reason: 'Capacity' }
        if (pick(2)) bound.when = one(units.filter((id) => !members.includes(id)))
        constraints.push(bound)
      }
    }
  }
  const targets = units.filter(() => !pick(3))
  if (!targets.length) targets.push(one(badges))
  const minimum = pick(2) ? targets.length : 1 + pick(targets.length)
  return { steps, awards, rules, constraints, goals: [{ id: 'target', targets, minimum }] }
}

// A title can have several sources, unlock a later route, and itself
// consume a slot. Keep all ways of earning it earlier than that route.
function multiGoal(pick) {
  const game = mixedProblem(pick)
  const ids = game.steps.map((s) => s.id)
  const awards = game.awards.map((s) => s.id)
  for (const row of [...game.rules]) {
    const from = ids.filter(() => !pick(3))
    if (from.length) game.rules.push({ ...row, from, minimum: 1 + pick(from.length) })
  }
  for (const id of awards) {
    const inputs = game.rules.filter((r) => r.target === id).flatMap((r) => r.from)
    const after = 1 + Math.max(...inputs.map((k) => ids.indexOf(k)))
    for (const gate of game.steps.slice(after))
      if (!pick(3)) (gate[pick(2) ? 'accessAny' : 'access'] ??= []).push(id)
  }
  if (pick(2)) {
    const members = [...ids, ...awards].filter(() => !pick(3))
    if (members.length > 1 && members.some((k) => awards.includes(k)))
      game.constraints.push({ members, max: 1 + pick(members.length - 1), reason: 'Shared seat' })
  }
  return game
}

// A later visit can depend on a permit that disappears at departure.
// Shuffle the access graph independently of the ordering of visit events.
function returnTrip(pick) {
  const n = 4 + pick(4)
  const ids = Array.from({ length: n }, (_, i) => String.fromCharCode(97 + i))
  const group = (xs, chance = 2) => xs.filter(() => !pick(chance))
  const steps = ids.map((id) => ({ id }))
  const constraints = []
  const order = [...ids]
  for (let i = n; i > 1; i--) {
    const j = pick(i)
    ;[order[j], order[i - 1]] = [order[i - 1], order[j]]
  }
  const deadline = (until) => ({
    until,
    priority: pick(2) ? 'optional' : 'critical',
    landmark: 'Keep access',
    recovery: 'Replay',
    when: 'Here',
    impact: 'One turn',
  })
  for (const [i, s] of steps.entries()) {
    const needs = group(order.slice(0, order.indexOf(s.id)), 3)
    if (needs.length) s[pick(2) ? 'accessAny' : 'access'] = needs
    if (!pick(5)) {
      const members = group(ids)
      if (members.length > 1)
        constraints.push({ members, max: 1 + pick(members.length - 1), reason: 'Limit.' })
    }
    if (i + 3 < n && pick(3)) {
      const start = i + 1 + pick(n - i - 3)
      const resume = start + 1 + pick(n - start - 2)
      const from = ids[start],
        until = ids[resume + 1 + pick(n - resume - 1)]
      s.window = { ...deadline(until), pause: { from, until: ids[resume], reason: 'Wait for reopening' } }
      if (pick(2)) s.window.passes = { [from]: 'First stop', [until]: 'Final exit' }
    } else if (i + 1 < n && !pick(4)) s.window = deadline(ids[i + 1 + pick(n - i - 1)])
  }
  for (const s of steps) {
    if (!s.window || pick(3)) continue
    const all = group(
      ids.filter((id) => id !== s.id && id !== s.window.until && !s.access?.includes(id)),
      3,
    )
    if (all.length) s.window.stops = [{ all, label: 'Also closes' }]
  }
  const targets = group(ids)
  if (!targets.length) targets.push(ids[pick(n)])
  const minimum = pick(2) ? targets.length : 1 + pick(targets.length)
  return { steps, constraints, goals: [{ id: 'target', targets, minimum }] }
}

function rehearse(t, build, seeds, countName) {
  const samples = Number(process.env[countName] ?? 40)
  assert(Number.isSafeInteger(samples) && samples >= 40 && samples <= 100000)
  const count = { games: 0, positions: 0, winnable: 0, suggestions: 0 }
  for (const start of seeds) {
    let seed = start
    const pick = (n) => {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
      return Math.floor((seed / 2 ** 32) * n)
    }
    for (let i = 0; i < samples; i++) {
      const game = build(pick)
      count.games++
      for (const { available, winning, finished, has } of positions(game)) {
        count.positions++
        if (finished || !winning.length) continue
        count.winnable++
        const direct = Object.fromEntries(
          game.steps.filter((s) => has(s.id)).map((s) => [s.id, { status: 'done', at: 1 }]),
        )
        if (pick(3) === 0) direct[available[pick(available.length)]] = { status: 'pin', at: 2 }
        const view = projectGuide(game, direct)
        const queue = recommend(view, resolveProgress(game, direct), direct, 'target').map((s) => s.id)
        count.suggestions += queue.length
        if (!queue.length || queue.some((id) => !winning.includes(id)))
          assert.fail(JSON.stringify({ start, i, game, direct, queue, winning }))
      }
    }
  }
  t.diagnostic(JSON.stringify(count))
}

test('every suggestion leaves a winning route in short branching games', (t) =>
  rehearse(t, problem, [1109, 33289, 515115, 633839, 4294967295, 88297], 'JOURNEY_ROUTE_TRIALS'))

test('compound closures and limits activated by awards preserve a route to the goal', (t) =>
  rehearse(t, mixedProblem, [314159, 594837], 'JOURNEY_MIXED_TRIALS'))

test('alternative sources of a reward that opens routes or consumes space remain safe', (t) =>
  rehearse(t, multiGoal, [271828, 98741], 'JOURNEY_COMBO_TRIALS'))

test('an optional window can matter to a smaller goal before or after a return', (t) =>
  rehearse(t, returnTrip, [83901, 602639], 'JOURNEY_RETURN_TRIALS'))

test('a separate action requiring several named checks stays reachable after every suggestion', (t) =>
  rehearse(t, countedProblem, [8237, 700011], 'JOURNEY_COUNT_TRIALS'))
