import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkStrategy, solveStrategy } from '../ops/strategy.mjs'

const model = (states, expected, start = ['s']) => ({
  name: 'Trial',
  basis: 'Pilot card, both orientations',
  states,
  expected,
  start,
})
const action = (...actions) => ({ finished: false, actions })
const win = { won: true, see: 'star' }
const advice = (answers) => (see) => (see === 'star' ? { actions: [], finished: true } : answers[see])
const trial = model(
  {
    left: { see: 'dark', moves: { scan: ['a'], west: ['w'], east: ['trap'] } },
    right: { see: 'dark', moves: { scan: ['b'], west: ['trap'], east: ['w'] } },
    a: { see: 'stripe', moves: { west: ['w'] } },
    b: { see: 'spots', moves: { east: ['w'] } },
    trap: { see: 'broken' },
    w: win,
  },
  2,
  ['left', 'right'],
)
const good = { dark: action('scan'), stripe: action('west'), spots: action('east') }

test('an action in every world is weaker than one safe action across all worlds', () => {
  const heard = []
  const result = checkStrategy({ ...trial, shortest: true }, (...inputs) => {
    assert.equal(inputs.length, 1)
    heard.push(...inputs)
    return advice(good)(...inputs)
  })
  assert.deepEqual(heard, ['dark', 'stripe', 'spots', 'star'])
  assert.equal(result.worst, 2)
  for (const guess of ['east', 'west']) {
    assert.throws(
      () => checkStrategy(trial, advice({ ...good, dark: action('scan', guess) })),
      /lose the guarantee.*dark.*broken/,
    )
    const bad = structuredClone(trial)
    delete bad.states.right.moves[guess]
    assert.throws(() => checkStrategy(bad, advice({ ...good, dark: action(guess) })), /indistinguishable/)
  }
  assert.throws(() => checkStrategy(trial, advice({ dark: action() })), /safe strategy exists/)
  assert.throws(() => checkStrategy(trial, () => ({ finished: true, actions: [] })), /completion/)
})

test('a two-player plan can use only the signals delivered before the controls lock', () => {
  // Every instruction assigns a button to each of the two local lamp states.
  // The right player needs a rule for silence as well as for both messages.
  const rules = ['00', '01', '10', '11']
  const plans = []
  for (const left of rules)
    for (const blank of rules)
      for (const off of rules)
        for (const on of rules)
          plans.push({ id: [left, blank, off, on].join('/'), left, right: { '?': blank, 0: off, 1: on } })

  function briefing(delivery) {
    const states = { open: win, jam: { see: 'jammed' } }
    const start = []
    for (const a of [0, 1]) {
      const messages = delivery === 'late' ? ['?'] : delivery === 'reliable' ? [a] : ['?', a]
      for (const b of [0, 1]) {
        for (const message of messages) {
          const id = [a, b, message].join('/')
          start.push(id)
          const moves = {}
          for (const plan of plans) {
            // The buttons must differ exactly when both lamps are lit.
            const different = plan.left[a] !== plan.right[message][b]
            moves[plan.id] = [different === Boolean(a && b) ? 'open' : 'jam']
          }
          states[id] = { see: 'briefing', moves }
        }
      }
    }
    return model(states, delivery === 'reliable' ? 1 : 'conditional', start)
  }

  // Left always presses zero. Right presses one only on a lit message
  // and a lit local lamp. Agree on these instructions before the draw.
  const plan = advice({ briefing: { ...action('00/00/00/01'), guarantee: 1 } })
  assert.equal(checkStrategy(briefing('reliable'), plan).worst, 1)
  for (const arrival of ['late', 'uncertain']) {
    const spec = briefing(arrival)
    // Each draw has a solution. No pair of local instructions covers them all.
    for (const id of spec.start)
      assert(Object.values(spec.states[id].moves).some(([outcome]) => outcome === 'open'))
    assert.equal(solveStrategy(spec).result, 'conditional')
    assert.throws(() => checkStrategy(spec, plan), /Unsupported guarantee/)
  }
})

test('no guide may exploit a hidden result of an observation', () => {
  const blind = structuredClone(trial)
  blind.states.b.see = 'stripe'
  assert.equal(solveStrategy(blind).result, 'conditional')
  assert.throws(() => checkStrategy(blind, advice(good)), /reference outcome/)
  const indistinguishable = model(
    {
      l: { see: 'blank', moves: { left: ['end'] } },
      r: { see: 'blank', moves: { right: ['end'] } },
      end: win,
    },
    'no-policy',
    ['l', 'r'],
  )
  assert.equal(checkStrategy(indistinguishable, advice({ blank: action() })).worst, null)
  assert.throws(
    () => checkStrategy(indistinguishable, advice({ blank: action('left') })),
    /indistinguishable/,
  )
})

test('the actual first recommendations must terminate under every response, even when individually safe', () => {
  const turn = model(
    {
      s: { see: 'start', moves: { detour: ['b'], exit: ['end'] } },
      b: { see: 'crossing', moves: { back: ['s'], exit: ['end'] } },
      end: win,
    },
    1,
  )
  const longer = advice({ start: action('detour', 'exit'), crossing: action('exit') })
  assert.equal(checkStrategy(turn, longer).worst, 2)
  assert.throws(() => checkStrategy({ ...turn, shortest: true }, longer), /Longer/)
  assert.throws(
    () =>
      checkStrategy(
        turn,
        advice({
          start: action('detour', 'exit'),
          crossing: action('back', 'exit'),
        }),
      ),
    /loop/,
  )
  assert.throws(
    () =>
      checkStrategy(
        turn,
        advice({
          start: { ...action('detour'), guarantee: 1 },
          crossing: action('exit'),
        }),
      ),
    /move bound/,
  )
})

test('an unlucky roll may repeat forever and is neither a guaranteed win nor a known loss', () => {
  const chance = model(
    {
      s: { see: 'table', moves: { roll: ['end', 's'], quit: ['gone'], wait: ['s'] } },
      gone: { see: 'over' },
      end: win,
    },
    'conditional',
  )
  const result = checkStrategy(chance, advice({ table: action('roll') }))
  assert.equal(result.worst, null)
  assert.throws(() => checkStrategy(chance, advice({ table: action() })), /retry.*stops.*table/i)
  assert.throws(
    () => checkStrategy(chance, advice({ table: { ...action('roll'), guarantee: 99 } })),
    /guarantee/,
  )
  assert.throws(() => checkStrategy(chance, advice({ table: action('quit') })), /only chance/)
  assert.throws(() => checkStrategy(chance, advice({ table: action('wait', 'roll') })), /never reach/)
  const exhausted = model({ s: { see: 'over' } }, 'no-policy')
  assert.equal(solveStrategy(exhausted).result, 'no-policy')
  const trap = model({ s: { see: 'lost', moves: { spend: ['s'] } } }, 'no-policy')
  assert.throws(() => checkStrategy(trap, advice({ lost: action('spend') })), /no path/i)
})

test('every recoverable outcome keeps a route to an observable win, including multi-step retries', () => {
  const chance = model(
    {
      s: { see: 'ready', moves: { try: ['end', 'j'], bet: ['end', 'dead'] } },
      j: { see: 'jam', moves: { clear: ['s', 'j'], wait: ['j'] } },
      dead: { see: 'broken' },
      end: win,
    },
    'conditional',
  )
  const answers = { ready: action('try'), jam: action('clear'), broken: action() }
  assert.equal(checkStrategy(chance, advice(answers)).followed, 3)
  assert.throws(() => checkStrategy(chance, advice({ ...answers, jam: action() })), /retry.*stops.*jam/i)
  assert.throws(
    () => checkStrategy(chance, advice({ ...answers, jam: action('wait', 'clear') })),
    /never reach/,
  )
  assert.throws(
    () => checkStrategy(chance, advice({ ...answers, ready: action('bet', 'try') })),
    /retry.*broken/i,
  )
})

test('a possible hidden win or an unavoidable risk does not force advice', () => {
  const risk = model(
    {
      s: { see: 'ready', moves: { begin: ['r'] } },
      r: { see: 'draw', moves: { bet: ['end', 'dead'], reset: ['s'] } },
      dead: { see: 'broken' },
      end: win,
    },
    'conditional',
  )
  assert.equal(checkStrategy(risk, advice({ ready: action() })).followed, 1)
  const wager = { ready: action('begin'), draw: action('bet'), broken: action() }
  assert.equal(checkStrategy(risk, advice(wager)).worst, null)
  const unknown = model({ a: { see: 'blank', won: true }, b: { see: 'blank' } }, 'conditional', ['a', 'b'])
  assert.equal(checkStrategy(unknown, advice({ blank: action() })).followed, 1)
  // A real win in only one hidden history cannot excuse an endless wait
  // when the player can still earn a receipt in both.
  for (const state of Object.values(unknown.states))
    state.moves = { wait: ['a', 'b'], retry: ['a', 'b', 'end'] }
  unknown.states.end = win
  assert.equal(checkStrategy(unknown, advice({ blank: action('retry') })).followed, 2)
  assert.throws(() => checkStrategy(unknown, advice({ blank: action('wait') })), /never reach/)
})

test('independent realities check names and aggregate credit at each public observation', () => {
  const ticket = {
    ...model(
      {
        a: { see: 'torn', real: ['stamp', 'red'], moves: { seal: ['a1'] } },
        b: { see: 'torn', real: ['stamp', 'blue'], moves: { seal: ['b1'] } },
        a1: { see: 'sealed', real: ['seal', 'stamp', 'red'], won: true },
        b1: { see: 'sealed', real: ['seal', 'stamp', 'blue'], won: true },
      },
      1,
      ['a', 'b'],
    ),
    projection: {
      facts: ['red', 'blue', 'stamp', 'seal'],
      creditSets: [
        ['red', 'blue'],
        ['stamp', 'red', 'seal'],
      ],
    },
  }
  const guide = {
    torn: { ...action('seal'), known: ['stamp'], creditFloors: [1, 1] },
    sealed: { actions: [], finished: true, known: ['seal', 'stamp'], creditFloors: [1, 2] },
  }
  assert.equal(checkStrategy(ticket, advice(guide)).followed, 2)
  for (const key of Object.keys(guide)) {
    const replace = (changes) =>
      checkStrategy(ticket, advice({ ...guide, [key]: { ...guide[key], ...changes } }))
    assert.throws(() => replace({ known: [...guide[key].known, 'blue'] }), /implied checks/i)
    assert.throws(() => replace({ known: [] }), /implied checks/i)
    assert.throws(() => replace({ creditFloors: [0, 1] }), /guaranteed counts/i)
  }
  for (const alter of [
    (m) => {
      delete m.states.b1.real
    },
    (m) => {
      m.states.a.real.push('blue', 'blue')
    },
    (m) => {
      m.states.b.real.push('ghost')
    },
    (m) => {
      m.projection.facts.push('stamp')
    },
    (m) => {
      m.projection.creditSets[0].push('green')
    },
    (m) => {
      m.projection.creditSets.push(['blue', 'red'])
    },
    (m) => {
      delete m.projection
    },
  ]) {
    const data = structuredClone(ticket)
    alter(data)
    assert.throws(() => solveStrategy(data))
  }
})

test('the same recorded view may conceal distinct histories but cannot yield different proofs', () => {
  const paths = {
    ...model(
      {
        s: { see: 'origin', real: [], moves: { east: ['e'], west: ['w'] } },
        e: { see: 'identity lost', real: ['east'], won: true },
        w: { see: 'identity lost', real: ['west'], won: true },
      },
      1,
    ),
    projection: { facts: ['east', 'west'] },
  }
  assert.throws(
    () =>
      checkStrategy(
        paths,
        advice({
          origin: { ...action('east', 'west'), known: [] },
          'identity lost': { actions: [], finished: true, known: ['east'] },
        }),
      ),
    /implied checks.*west/i,
  )
})

test('a failed outcome without a usable observation cannot be assumed to identify the true state', () => {
  const noisy = model(
    {
      s: { see: 'ring', moves: { jump: ['a', 'b'] } },
      a: { see: 'ring', moves: { jump: ['w'] } },
      b: { see: 'ring', moves: { jump: ['w'] } },
      w: win,
    },
    2,
  )
  assert.equal(checkStrategy(noisy, advice({ ring: action('jump') })).worst, 2)
  const stuck = structuredClone(noisy)
  stuck.states.b.moves.jump = ['b']
  assert.equal(solveStrategy(stuck).result, 'conditional')
})

const tide = {
  ...model(
    {
      high: { see: 'quay', moves: { ferry: ['out'], express: ['end'] } },
      low: { see: 'quay', moves: { ferry: ['in'], express: ['end'] } },
      out: { see: 'island', moves: { return: ['end'], wait: ['out'] } },
      in: { see: 'island', moves: { return: ['end'], wait: ['in'] } },
      end: win,
    },
    1,
    ['high', 'low'],
  ),
  budget: {
    unit: 'ticks',
    basis: 'One leg is upstream and one downstream. The starting tide is hidden.',
    limit: 9,
    optimal: true,
    charges: {
      high: { ferry: 8, express: 10 },
      low: { ferry: 1, express: 10 },
      out: { return: 1, wait: 0 },
      in: { return: 8, wait: 0 },
    },
  },
}
const roundTrip = { quay: action('ferry'), island: action('return') }

test('one trip costs 8 + 1 or 1 + 8, never 8 + 8, and the one-move express costs more', () => {
  const result = checkStrategy(tide, advice(roundTrip))
  assert.deepEqual(result.budget, { fits: true, optimal: true })
  assert.equal(result.worst, 2)
  assert.throws(() => checkStrategy({ ...tide, shortest: true }, advice(roundTrip)), /longer/i)
  for (const limit of [0, 8, 10, 16]) {
    const claim = { ...tide, budget: { ...tide.budget, limit } }
    assert.throws(() => checkStrategy(claim, advice(roundTrip)), limit < 9 ? /budget/i : /cheaper/i)
  }
  for (const other of [
    { quay: action('ferry', 'express') },
    { quay: action('express') },
    { island: action('return', 'wait') },
  ])
    assert.throws(() => checkStrategy(tide, advice({ ...roundTrip, ...other })), /budget/i)
  const relaxed = { ...tide, budget: { ...tide.budget, limit: 10, optimal: false } }
  assert.deepEqual(checkStrategy(relaxed, advice({ quay: action('express') })).budget, { fits: true })
})

const turns = (limit, optimal = false) => ({
  unit: 'turns',
  basis: 'Each action takes one turn.',
  limit,
  perMove: 1,
  optimal,
})

test('the fastest and cheapest routes need not be the same route', () => {
  const { budget, ...base } = tide
  const trip = (n, ticks) => ({
    ...base,
    budgets: [turns(n, true), { ...budget, limit: ticks }],
  })
  const express = advice({ quay: action('express') })
  assert(checkStrategy({ ...base, budget: turns(1) }, express).budget.fits)
  assert(checkStrategy(tide, advice(roundTrip)).budget.fits)
  assert.equal(solveStrategy(trip(1, 9)).budget.fits, false)
  assert.throws(() => checkStrategy(trip(1, 9), express), /within the budget/)
  assert.deepEqual(checkStrategy(trip(1, 10), express).budget, { fits: true, optimal: true })
  assert.deepEqual(checkStrategy(trip(2, 9), advice(roundTrip)).budget, { fits: true, optimal: true })
  assert.throws(() => checkStrategy(trip(2, 10), express), /cheaper/)
  assert.throws(() => checkStrategy(trip(2, 9), express), /Offered actions/)
  const mixed = advice({ ...roundTrip, quay: action('express', 'ferry') })
  assert.throws(() => checkStrategy(trip(1, 10), mixed), /Offered actions/)
  const reversed = trip(2, 9)
  reversed.budgets.reverse()
  assert(checkStrategy(reversed, advice(roundTrip)).budget.optimal)
})

test('one genuine minimum cannot vouch for a second, inflated claim', () => {
  const { budget, ...base } = tide
  // One move is best for the express, but it costs 10. Nine ticks is
  // best for the ferry, but it takes only two moves.
  for (const [moves, ticks, inflated, pick] of [
    [1, 11, 1, advice({ quay: action('express') })],
    [3, 9, 0, advice(roundTrip)],
  ]) {
    const spec = { ...base, budgets: [turns(moves, true), { ...budget, limit: ticks }] }
    assert.deepEqual(solveStrategy(spec).budget, { fits: true, optimal: false })
    assert.throws(() => checkStrategy(spec, pick), /cheaper/)
    spec.budgets[inflated].optimal = false
    assert(checkStrategy(spec, pick).budget.optimal)
    spec.budgets[inflated].optimal = true
    spec.budgets[1 - inflated].optimal = false
    assert.throws(() => checkStrategy(spec, pick), /cheaper/)
  }
})

test('a compromise can be the only feasible route even if no weighted sum puts it first', () => {
  const moves = { fast: ['end'], middle: ['end'], cheap: ['end'] }
  const plan = {
    ...model({ s: { see: 'pick', moves }, end: win }, 1),
    budgets: [
      {
        unit: 'minutes',
        basis: 'Clock',
        limit: 4,
        optimal: true,
        charges: { s: { fast: 1, middle: 4, cheap: 5 } },
      },
      {
        unit: 'cells',
        basis: 'Meter',
        limit: 4,
        optimal: true,
        charges: { s: { fast: 5, middle: 4, cheap: 1 } },
      },
    ],
  }
  // The two extremes average (3,3), strictly below (4,4). At least one
  // always ranks ahead of the middle under any positive linear weighting.
  const choose = (...ids) => advice({ pick: action(...ids) })
  assert(checkStrategy(plan, choose('middle')).budget.optimal)
  for (const id of ['fast', 'cheap']) {
    assert.throws(() => checkStrategy(plan, choose(id)), /Offered actions/)
    assert.throws(() => checkStrategy(plan, choose('middle', id)), /Offered actions/)
  }
  for (const slot of [0, 1]) {
    const change = structuredClone(plan)
    change.budgets[slot].limit = 3
    assert.equal(solveStrategy(change).budget.fits, false)
    change.budgets[slot].limit = 5
    assert.equal(solveStrategy(change).budget.optimal, false)
    change.budgets[1 - slot].limit = 1
    assert(checkStrategy(change, choose(slot === 0 ? 'cheap' : 'fast')).budget.optimal)
  }
})

test('the original deadline can leave time to save a ticket after a favorable observation', () => {
  const station = {
    ...model(
      {
        s: { see: 'start', moves: { look: ['open', 'shut'] } },
        open: { see: 'open', moves: { lift: ['w'], walk: ['stairs'] } },
        shut: { see: 'shut', moves: { walk: ['stairs'] } },
        stairs: { see: 'stairs', moves: { climb: ['w'] } },
        w: win,
      },
      3,
    ),
    budgets: [
      turns(3, true),
      {
        unit: 'tickets',
        basis: 'Only the lift needs a ticket.',
        limit: 0,
        optimal: true,
        charges: { s: { look: 0 }, open: { lift: 1, walk: 0 }, shut: { walk: 0 }, stairs: { climb: 0 } },
      },
    ],
  }
  const answers = {
    start: action('look'),
    open: action('walk'),
    shut: action('walk'),
    stairs: action('climb'),
  }
  const walk = advice(answers)
  assert.equal(checkStrategy(station, walk).worst, 3)
  assert.throws(() => checkStrategy({ ...station, shortest: true }, walk), /Longer.*start/)
  const lift = advice({ ...answers, open: action('lift') })
  assert.throws(() => checkStrategy(station, lift), /Offered actions/)
  const { budgets, ...base } = station
  assert.equal(checkStrategy({ ...base, budget: budgets[0], shortest: true }, lift).worst, 3)
})

test('each possible bill needs a common continuation, even when three limits interact', () => {
  const gate = {
    ...model(
      {
        s: { see: 'start', moves: { enter: ['a', 'b'] } },
        a: { see: 'gate', moves: { pay: ['w'], pedal: ['w'] } },
        b: { see: 'gate', moves: { pay: ['w'], pedal: ['w'] } },
        w: win,
      },
      2,
    ),
    budgets: [
      turns(2, true),
      {
        unit: 'coins',
        basis: 'Price is hidden.',
        limit: 2,
        charges: { s: { enter: { a: 2, b: 0 } }, a: { pay: 1, pedal: 0 }, b: { pay: 1, pedal: 0 } },
      },
      {
        unit: 'stamina',
        basis: 'Pedaling costs one point.',
        limit: 2,
        charges: { s: { enter: { a: 0, b: 2 } }, a: { pay: 0, pedal: 1 }, b: { pay: 0, pedal: 1 } },
      },
    ],
  }
  const { budgets, ...base } = gate
  for (const budget of budgets) assert(solveStrategy({ ...base, budget }).budget.fits)
  assert.equal(solveStrategy(gate).budget.fits, false)
  const merged = structuredClone(gate)
  // These histories reach the same state with different tight limits.
  merged.states.s.moves.enter = ['x', 'y']
  merged.states.x = { see: 'hall', moves: { continue: ['a'] } }
  merged.states.y = { see: 'hall', moves: { continue: ['a'] } }
  delete merged.states.b
  merged.budgets[0] = turns(3)
  for (const { charges } of merged.budgets.slice(1)) {
    const { a, b } = charges.s.enter
    charges.s.enter = { x: a, y: b }
    charges.x = charges.y = { continue: 0 }
    delete charges.b
  }
  assert.equal(solveStrategy(merged).budget.fits, false)

  const visible = structuredClone(gate)
  visible.states.b.see = 'two coins left'
  const read = advice({ start: action('enter'), gate: action('pedal'), 'two coins left': action('pay') })
  assert(checkStrategy(visible, read).budget.fits)
})

test('only explicit and unambiguous simultaneous limits support a claim', () => {
  const { budget, ...base } = tide
  const t = turns(2)
  for (const invalid of [
    { budget, budgets: [t] },
    { budgets: [] },
    { budgets: null },
    { budgets: [budget, null] },
    { budgets: [t, { ...t, unit: ' turns ' }] },
    { budget: { ...t, charges: budget.charges } },
    { budget: { ...t, perMove: true } },
    { budget: { ...t, perMove: -1 } },
    { budget: { ...t, perMove: 1.5 } },
    { budgets: [budget, { ...t, limit: Number.MAX_SAFE_INTEGER + 1 }] },
  ])
    assert.throws(() => solveStrategy({ ...base, ...invalid }), /budget|charge/i)
  assert.equal(solveStrategy({ ...base, budgets: [t, { ...budget, optimal: false }] }).budget.fits, true)
  assert.equal(solveStrategy({ ...base, budget: { ...t, perMove: 3, limit: 2 } }).budget.fits, false)
  assert.equal(solveStrategy({ ...base, budget: { ...t, perMove: 3, limit: 3 } }).budget.fits, true)
  assert.equal(solveStrategy({ ...base, budget: turns(0) }).budget.fits, false)
  const done = model({ s: win }, 0)
  assert(checkStrategy({ ...done, budget: turns(0, true) }, advice({})).budget.optimal)
})

test('a hidden bill cannot choose the next move, but an observable meter can', () => {
  const toll = {
    ...model(
      {
        s: { see: 'start', moves: { enter: ['a', 'b'] } },
        a: { see: 'gate', moves: { left: ['w'], right: ['w'] } },
        b: { see: 'gate', moves: { left: ['w'], right: ['w'] } },
        w: win,
      },
      2,
    ),
    budget: {
      unit: 'coins',
      basis: 'The chosen gate determines which exit is free.',
      limit: 4,
      optimal: true,
      charges: { s: { enter: { a: 4, b: 3 } }, a: { left: 0, right: 4 }, b: { left: 4, right: 0 } },
    },
  }
  assert.equal(solveStrategy(toll).budget.fits, false)
  const visible = structuredClone(toll)
  visible.states.b.see = 'three coins spent'
  const moves = advice({ start: action('enter'), gate: action('left'), 'three coins spent': action('right') })
  assert.equal(checkStrategy(visible, moves).budget.optimal, true)
  const merged = structuredClone(toll)
  merged.states.a.moves = merged.states.b.moves = { follow: ['tunnel'] }
  merged.budget.charges.a = merged.budget.charges.b = { follow: 0 }
  merged.states.tunnel = { see: 'tunnel', moves: { leave: ['w'] } }
  merged.budget.charges.tunnel = { leave: 1 }
  assert.equal(solveStrategy(merged).budget.fits, false)
  merged.states.s.moves.enter.reverse()
  assert.equal(solveStrategy(merged).budget.fits, false)
  merged.budget.limit = 5
  assert.equal(solveStrategy(merged).budget.optimal, true)
})

test('two alternatives that each fit once can exceed the promise when taken together', () => {
  const pair = {
    ...model(
      {
        s: { see: 'start', moves: { free: ['next'], upgrade: ['next'] } },
        next: { see: 'bridge', moves: { walk: ['end'], ride: ['end'] } },
        end: win,
      },
      2,
    ),
    budget: {
      unit: 'tokens',
      basis: 'Each convenience consumes one token.',
      limit: 1,
      charges: { s: { free: 0, upgrade: 1 }, next: { walk: 0, ride: 1 } },
    },
  }
  const both = { start: action('free', 'upgrade'), bridge: action('walk', 'ride') }
  assert.throws(() => checkStrategy(pair, advice(both)), /budget/)
  for (const onlyOne of [{ start: action('free') }, { bridge: action('walk') }])
    assert(checkStrategy(pair, advice({ ...both, ...onlyOne })).budget.fits)
})

test('only a fully priced closed game supports a hard cost guarantee', () => {
  const zero = model({ s: { see: 'free', moves: { finish: ['end'] } }, end: win }, 1)
  zero.budget = { ...tide.budget, limit: 0, charges: { s: { finish: 0 } } }
  assert.equal(checkStrategy(zero, advice({ free: action('finish') })).budget.optimal, true)
  for (const mutate of [
    (b) => (b.limit = -1),
    (b) => (b.limit = 1.2),
    (b) => (b.unit = ''),
    (b) => (b.optimal = 'true'),
    (b) => (b.charges.high.ferry = true),
    (b) => (b.charges.high.ferry = { out: 8, other: 2 }),
    (b) => (b.charges.high.ferry = {}),
    (b) => (b.charges.out.wait = -1),
    (b) => (b.charges.extra = {}),
    (b) => (b.charges.low.ferry = Number.MAX_SAFE_INTEGER + 1),
    (b) => delete b.charges.in,
    (b) => delete b.charges.out.wait,
  ]) {
    const spec = structuredClone(tide)
    mutate(spec.budget)
    assert.throws(() => solveStrategy(spec), /budget|charge/i)
  }
})

// Enumerate complete histories and retain every bill, including different
// charges on paths that reach the same state. No graph or balance merging.
test('the cheapest guaranteed budget agrees with unabridged histories', () => {
  let seed = 94721
  const pick = (n) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed / 2 ** 32) * n)
  }
  const actions = ['cross', 'climb']
  for (let trial = 0; trial < 120; trial++) {
    const states = { end: win }
    const charges = {}
    let start = ['end']
    for (let layer = 2; layer >= 0; layer--) {
      const here = ['a' + layer, 'b' + layer]
      for (const id of here) {
        const moves = {}
        states[id] = { see: layer && pick(2) ? id : 'same' + layer, moves }
        charges[id] = {}
        for (const action of actions) {
          const coversLayer = id === here[0] && action === 'cross'
          const next = coversLayer || pick(2) ? start : [start[pick(start.length)]]
          moves[action] = next
          charges[id][action] = Object.fromEntries(next.map((key) => [key, pick(6)]))
        }
      }
      start = here
    }
    function best(histories) {
      if (histories.every(({ id }) => states[id].won)) return Math.max(...histories.map((h) => h.spent))
      const cost = (action) => {
        const groups = new Map()
        for (const { id, spent } of histories)
          for (const to of states[id].moves[action]) {
            const key = states[to].see
            if (!groups.has(key)) groups.set(key, [])
            groups.get(key).push({ id: to, spent: spent + charges[id][action][to] })
          }
        return Math.max(...[...groups.values()].map(best))
      }
      return Math.min(...actions.map(cost))
    }
    const limit = best(start.map((id) => ({ id, spent: 0 })))
    const game = { ...model(states, 3, start), budget: { ...tide.budget, charges, limit } }
    assert.deepEqual(solveStrategy(game).budget, { fits: true, optimal: true }, 'trial ' + trial)
    game.budget.limit++
    assert.deepEqual(solveStrategy(game).budget, { fits: true, optimal: false }, 'trial ' + trial)
  }
})

// The day number can grow without bound. Only its parity changes the bay.
// A renewable leg must deliver a new parcel AND return with a charged cart.
test('every seal pair fits in one run, yet the largest haul costs another playthrough', () => {
  // These complete runs start on equal terms. Only the account album
  // keeps earned seals. The single-run challenge must use one result.
  const runs = {
    fair: ['ABCDE', 1],
    north: ['ABFG', 8],
    south: ['CDEH', 8],
    mine: ['CDFG', 3],
    grove: ['AEFH', 3],
    bay: ['BEGH', 3],
  }
  const all = 'ABCDEFGH'
  for (const a of all)
    for (const b of all) assert(Object.values(runs).some(([ink]) => ink.includes(a) && ink.includes(b)))

  function album(carry, count, minutes) {
    const states = {}
    const charges = {}
    const pages = new Set([''])
    for (const owned of pages) {
      const id = owned || 'empty'
      if (owned === all) {
        states[id] = win
        continue
      }
      const moves = {}
      charges[id] = {}
      for (const [key, [ink, time]] of Object.entries(runs)) {
        const after = [...new Set((carry ? owned : '') + ink)].sort().join('')
        pages.add(after)
        moves[key] = [after]
        charges[id][key] = time
      }
      states[id] = { see: id, moves }
    }
    return {
      ...model(states, carry ? 2 : 'no-policy', ['empty']),
      basis: 'One fixed itinerary per new start, timed through the final seal.',
      budgets: [
        { unit: 'starts', basis: 'One start per itinerary', perMove: 1, limit: count, optimal: true },
        { unit: 'minutes', basis: 'Total itinerary time', charges, limit: minutes, optimal: true },
      ],
    }
  }

  const fewest = advice({ empty: action('north'), ABFG: action('south') })
  const fastest = advice({ empty: action('fair'), ABCDE: action('mine'), ABCDEFG: action('grove') })
  assert.equal(solveStrategy(album(false, 3, 16)).result, 'no-policy')
  assert.equal(solveStrategy(album(true, 2, 7)).budget.fits, false)
  assert.equal(checkStrategy(album(true, 2, 16), fewest).worst, 2)
  assert.equal(checkStrategy(album(true, 3, 7), fastest).worst, 3)
  assert.throws(() => checkStrategy(album(true, 2, 16), fastest), /Offered actions break/)
})

test('the last replay needs a receipt even when four old seals are certain', () => {
  // One pass remains. It covers North or South. A free inspection tells
  // which of the two runs was completed earlier, without using the pass.
  function lastPass(canRead) {
    const states = { full: { ...win, real: [...'ABCDEFGH'] } }
    for (const [name, ink] of [
      ['north', 'ABFG'],
      ['south', 'CDEH'],
    ]) {
      const missing = name === 'north' ? 'south' : 'north'
      const real = [...ink]
      const moves = { [name]: ['spent-' + name], [missing]: ['full'] }
      states['spent-' + name] = { see: 'spent', real }
      states[name] = { see: 'four', real, moves: { ...moves } }
      if (canRead) {
        states[name].moves.inspect = ['page-' + name]
        states['page-' + name] = { see: ink, real, moves }
      }
    }
    const facts = [...'ABCDEFGH']
    return {
      ...model(states, canRead ? 2 : 'conditional', ['north', 'south']),
      basis: 'The account keeps every seal but a second copy earns nothing.',
      projection: { facts, creditSets: [facts] },
    }
  }

  const visit = (page) => ({
    four: { ...action(page), known: [], creditFloors: [4] },
    ABFG: { ...action('south'), known: [...'ABFG'], creditFloors: [4] },
    CDEH: { ...action('north'), known: [...'CDEH'], creditFloors: [4] },
    star: { actions: [], finished: true, known: [...'ABCDEFGH'], creditFloors: [8] },
  })
  assert.equal(solveStrategy(lastPass(false)).result, 'conditional')
  const game = lastPass(true)
  assert.equal(checkStrategy(game, (key) => visit('inspect')[key]).worst, 2)
  for (const guess of ['north', 'south'])
    assert.throws(() => checkStrategy(game, (key) => visit(guess)[key]), /lose the guarantee.*spent/)
})

test('the same album needs a repeat or a direct finish depending on the last permit', () => {
  // Each clear grants its own seal and replaces the active permit.
  const seals = ['A', 'B']
  const facts = [...seals, 'C']
  const states = {
    a: { see: 'A', real: seals, moves: { repeatB: ['b'] } },
    b: { see: 'B', real: seals, moves: { repeatA: ['a'], earnC: ['c'] } },
    c: { see: 'C', real: facts, won: true },
  }
  const guide = {
    A: { ...action('repeatB'), known: seals },
    B: { ...action('earnC'), known: seals },
    C: { ...action(), finished: true, known: facts },
  }
  for (const start of ['a', 'b']) {
    const count = start === 'a' ? 2 : 1
    const claim = {
      ...model(states, count, [start]),
      basis: 'Only the B permit allows the final run.',
      projection: { facts },
      budget: { unit: 'starts', basis: 'One per clear', limit: count, perMove: 1, optimal: true },
    }
    assert.equal(checkStrategy(claim, advice(guide)).worst, count)
    claim.budget.limit = 1
    assert.equal(solveStrategy(claim).budget.fits, start === 'b')
  }
})

test('a single win can spend the resource needed to keep an endless route going', () => {
  const bay = (day) => (day % 2 ? 'east' : 'west')
  function shift(day, repeat, service = 'open') {
    const refill = service === 'open' ? ['ready'] : service === 'delayed' ? ['ready', 'dock'] : ['flat']
    const states = {
      s: { see: bay(day), moves: { [bay(day)]: ['dock'], express: ['flat'], wait: ['s'] } },
      flat: { see: 'Receipt, no charge', won: !repeat },
      dock: { see: 'Receipt at charger', moves: { recharge: refill }, won: !repeat },
    }
    if (refill.includes('ready')) states.ready = { see: bay(day + 1) + ' tomorrow', won: true }
    return {
      ...model(states, repeat ? 2 : 1),
      basis: 'Express skips the only charger. The marked bay leads to it. Each action uses one turn.',
      budget: {
        basis: 'At most two turns between fresh dispatches.',
        unit: 'turns',
        limit: 2,
        charges: { s: { [bay(day)]: 1, express: 1, wait: 1 }, dock: { recharge: 1 } },
      },
    }
  }
  for (let day = 0; day < 2; day++) {
    const route = shift(day, true)
    const next = shift(day + 1, true)
    assert.equal(route.states.ready.see, next.states.s.see + ' tomorrow')
    assert.deepEqual(shift(day + 2, true), route)
    const plan = (first) => (see) => {
      if (see === bay(day)) return first
      if (see === 'Receipt at charger') return action('recharge')
      return { actions: [], finished: true }
    }
    assert.equal(checkStrategy(shift(day, false), plan(action('express'))).worst, 1)
    assert.throws(() => checkStrategy(route, plan(action('express'))), /lose the guarantee/)
    assert.equal(checkStrategy(route, plan(action(bay(day)))).worst, 2)
    assert.throws(() => checkStrategy(route, plan(action(bay(day), 'wait'))), /break the budget/)
    // An occasional closure invalidates parity as the sole state variable.
    assert.equal(solveStrategy(shift(day + 100, true, 'closed')).result, 'no-policy')
    assert.equal(solveStrategy(shift(day, true, 'delayed')).result, 'conditional')
  }
})

test('reference graphs reject omissions, unknown transitions, dangling states and duplicate outcomes', () => {
  for (const change of [
    (g) => {
      g.goalCondition = 'pretend'
    },
    (g) => {
      g.states.left.moves.scan = []
    },
    (g) => {
      g.states.left.moves.scan = ['a', 'a']
    },
    (g) => {
      g.states.left.moves.scan = ['absent']
    },
    (g) => {
      g.states.left.observation = 'reveal'
    },
    (g) => {
      g.states.leftover = { see: 'unused' }
    },
    (g) => {
      g.start = ['left', 'a']
    },
  ]) {
    const edited = structuredClone(trial)
    change(edited)
    assert.throws(() => solveStrategy(edited))
  }
})

// Independent finite-horizon search uses recursive case splitting rather
// than the shipped reverse graph or caches. Replays a fixed seed.
test('small arbitrary games agree with a separate forward search for each horizon', () => {
  let seed = 92531
  const pick = (n) => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) % n
  for (let i = 0; i < 120; i++) {
    const states = { win }
    const labels = ['a', 'b', 'c', 'd', 'win']
    for (let k = 0; k < 4; k++) {
      const choices = () => [...new Set([labels[pick(5)], labels[pick(5)]])]
      states[labels[k]] = {
        see: 'start',
        moves: { push: choices(), lift: choices(), stall: ['win', labels[k]] },
      }
    }
    const start = labels.slice(0, 4)
    const solved = solveStrategy(model(states, undefined, start))
    const can = (ids, left) => {
      if (ids.every((id) => states[id].won)) return true
      if (!left) return false
      return ['push', 'lift', 'stall'].some((action) => {
        const next = [...new Set(ids.flatMap((id) => states[id].moves[action]))]
        // A winning state is always visible. Every other state looks alike.
        return can(
          next.filter((id) => !states[id].won),
          left - 1,
        )
      })
    }
    for (let horizon = 0; horizon <= 4; horizon++)
      assert.equal(solved.result <= horizon, can(start, horizon), 'trial ' + i + ', horizon ' + horizon)
  }
})
