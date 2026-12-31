import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkStrategy } from '../ops/strategy.mjs'

// Two switches, two buttons on each, and two terminal outcomes. Each
// button can lead to any subset of these four states. An empty subset
// means the button is unavailable. Include a voluntary stop on every card.
const names = ['first', 'second', 'win', 'loss']
const buttons = ['push', 'pull']
const levels = ['dead', 'risk', 'retry', 'guaranteed']

function board(code) {
  const states = {}
  const reached = new Set(['first'])
  for (const see of reached) {
    const moves = {}
    if (see === 'first' || see === 'second') {
      for (const button of buttons) {
        const outcomes = names.filter((_, index) => code & (1 << index))
        code >>>= 4
        if (outcomes.length) moves[button] = outcomes
        for (const name of outcomes) reached.add(name)
      }
    }
    states[see] = { see, moves, won: see === 'win' }
  }
  // Unreachable second switches describe the same game. Keep just one.
  if (code === 0) return states
}

// Replay a complete instruction card. A cycle allows infinite delay.
// A retry is useful if a win remains possible from every reachable state.
function replay(states, card) {
  const next = (id) => states[id].moves[card[id]] ?? []
  function reach(start) {
    const seen = new Set([start])
    for (const id of seen) for (const child of next(id)) seen.add(child)
    return seen
  }
  function worst(id, path = []) {
    if (id === 'win') return 0
    if (path.includes(id) || !next(id).length) return Infinity
    return 1 + Math.max(...next(id).map((child) => worst(child, [...path, id])))
  }
  const level = {}
  for (const id of Object.keys(states)) {
    const seen = reach(id)
    if (Number.isFinite(worst(id))) level[id] = 3
    else if (!seen.has('win')) level[id] = 0
    else level[id] = [...seen].every((child) => reach(child).has('win')) ? 2 : 1
  }
  return { card, level, seen: [...reach('first')], cost: worst('first') }
}

test('retry advice agrees with enumerating complete instruction cards', (t) => {
  const samples = Number(process.env.JOURNEY_RETRY_TRIALS ?? 256)
  assert(Number.isSafeInteger(samples) && samples >= 256 && samples <= 65536)
  const count = { graphs: 0, policies: 0, accepted: 0, refused: 0, dead: 0, risk: 0, retry: 0, guaranteed: 0 }
  for (let i = 0; i < samples; i++) {
    // An odd stride visits every 16-bit table once, mixing all four buttons from the start.
    const code = (i * 40503) & 65535
    const states = board(code)
    if (!states) continue
    const options = (id) => [null, ...Object.keys(states[id]?.moves ?? {})]
    const trials = []
    for (const first of options('first'))
      for (const second of options('second')) trials.push(replay(states, { first, second }))
    const best = {}
    for (const id of Object.keys(states)) best[id] = Math.max(...trials.map((trial) => trial.level[id]))
    const bound = Math.min(...trials.map((trial) => trial.cost))
    const expected = Number.isFinite(bound) ? bound : best.first ? 'conditional' : 'no-policy'
    const spec = { states, expected, start: ['first'], basis: 'Two public switches', name: 'Table ' + code }
    count.graphs++
    count[levels[best.first]]++
    for (const { card, level, seen, cost } of trials) {
      const valid = seen.every((id) => {
        if (best[id] >= 2) return level[id] === best[id]
        return !card[id] || level[id] > 0
      })
      const check = () =>
        checkStrategy(spec, (id) => ({ actions: card[id] ? [card[id]] : [], finished: id === 'win' }))
      const why = JSON.stringify({ code, card })
      if (valid) {
        const result = check()
        assert.equal(result.followed, seen.length, why)
        assert.equal(result.worst, Number.isFinite(cost) ? cost : null, why)
        count.accepted++
      } else {
        assert.throws(check, /stops|no path|lose|abandons|never reach|can loop/, why)
        count.refused++
      }
      count.policies++
    }
  }
  for (const value of Object.values(count)) assert(value > 0)
  if (samples === 65536) {
    assert.equal(count.graphs, 49216)
    assert.equal(count.policies, 412336)
  }
  t.diagnostic(JSON.stringify(count))
})
