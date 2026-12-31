import { test } from 'node:test'
import assert from 'node:assert/strict'
import { merge } from '../server/store.js'
import * as progressApi from '../server/progress.js'
import { resolveProgress } from '../server/progress.js'
import { protectCatalog, protectNext } from '../src/spoilers.js'
import { examine } from '../server/events.js'
import { checklist, recommend } from '../src/planner.js'
import { fieldReport, projectPlan } from '../src/fieldwork.js'

const mark = (...ids) => merge({}, Object.fromEntries(ids.map((id) => [id, 'done'])), 1)
const entries = (ids) => ids.map((id) => ({ id, title: id }))
const bound = (when, members, min = 1, more) => ({ when, members, min, reason: 'Scoreboard entry.', ...more })
const rule = (target, from, minimum) => ({ target, from, minimum, reason: 'Qualifying result.' })
const read = (game, direct, goal = 'world') =>
  checklist(game, resolveProgress(game, direct).known, goal, direct)
const picks = (game, direct, goal = 'world') => recommend(game, resolveProgress(game, direct), direct, goal)
const game = {
  steps: entries(['a', 'b', 'c', 'd']).map((s) => ({ ...s, world: true })),
  awards: entries(['early', 'late']),
  constraints: [bound('early', ['a', 'b']), bound('late', ['b', 'c'])],
  goals: [{ id: 'bronze', minimum: 1, targets: ['a', 'b', 'c'] }],
}

test('one unnamed score can finish a target without forging any of its members', () => {
  const direct = mark('early')
  const record = resolveProgress(game, direct)
  assert.deepEqual([...record.known.keys()], ['early'])
  const bronze = checklist(game, record.known, 'bronze', direct)
  assert.equal(bronze.count, 1)
  assert.equal(bronze.identified, 0)
  assert.equal(bronze.unnamed, 1)
  assert.equal(bronze.finished, true)
  assert.deepEqual(picks(game, direct, 'bronze'), [])
  assert.equal(fieldReport(game, direct, 'bronze').status, 'reached')
  const plan = projectPlan(game, {}, 'bronze', ['b'])
  assert.deepEqual(plan.totals.find((s) => s.goal === 'bronze').after, [1, 1])
  assert.equal(read(game, direct, 'everything').count, 2)
  assert.deepEqual(Object.keys(direct), ['early'])
  const undone = examine(game, direct, { early: 'todo' })
  assert.equal(read(game, undone.next, 'bronze').finished, false)
})

test('a deferred name can be matched later without losing anonymous credit or disclosing a new check', () => {
  const direct = mark('early')
  const later = examine(game, direct, { a: 'later' }, 2)
  assert(!later.needsReview)
  assert.equal(read(game, later.next).count, 1)
  assert.equal(fieldReport(game, later.next, 'world').look('a').status, 'deferred')
  assert(!picks(game, later.next).some((s) => s.id === 'a'))
  const pin = examine(game, later.next, { a: 'pin' }, 3)
  assert(!pin.needsReview)
  assert.deepEqual([...resolveProgress(game, pin.next).known.keys()], ['early'])
  assert.equal(picks(game, pin.next)[0].id, 'a')
  assert.equal(picks(game, pin.next)[0].verifyCredit, true)
  const found = examine(game, pin.next, { a: 'done' }, 4)
  assert.equal(read(game, found.next).unnamed, 0)
})

test('overlapping counts are minimized jointly and named evidence is never billed twice', () => {
  const both = mark('early', 'late')
  const score = read(game, both)
  assert.equal(score.count, 1)
  assert.equal(score.unnamed, 1)
  assert.equal(read(game, mark('b', 'early', 'late')).count, 1)
  assert.equal(read(game, mark('a', 'early', 'late')).count, 2)
  assert.equal(read(game, mark('d', 'early', 'late')).count, 2)
  assert.equal(read(game, mark('a', 'c', 'early', 'late')).unnamed, 0)
  assert.equal(fieldReport(game, both, 'world').count, 1)
  const queue = picks(game, both)
  assert.equal(queue[0].id, 'd')
  assert(queue.filter((s) => s.id !== 'd').every((s) => s.verifyCredit && !s.timing))
  assert.equal(fieldReport(game, both, 'world').look('a').status, 'verify')
})

test('summary rules and correlated history choices still count without identifying an entry', () => {
  const summary = {
    steps: entries(['seed', 'left', 'right', 'finish-a', 'finish-b']).map((s) => ({
      ...s,
      world: s.id.startsWith('finish'),
    })),
    context: { axes: { region: { key: 'history:place', values: ['first', 'second'] } } },
    rules: [
      { ...rule('left', ['seed']), context: { region: 'first' } },
      { ...rule('right', ['seed']), context: { region: 'second' } },
      rule('finish-a', ['left', 'seed']),
      rule('finish-b', ['right', 'seed']),
    ],
  }
  assert.equal(read(summary, mark('seed')).count, 1)
  assert.equal(read(summary, mark('seed')).identified, 0)
  const known = merge(mark('seed'), { 'history:place': 'first' }, 2)
  assert.equal(read(summary, known).identified, 1)
  assert.equal(read(summary, known).unnamed, 0)
})

test('separate hidden choices cannot both take credit for the same consequence', () => {
  const hidden = {
    steps: entries(['x', 'y', 'z']).map((s) => ({ ...s, world: true })),
    awards: entries(['won']),
    facts: ['m', 'n', 'o', 'p'],
    constraints: [bound('won', ['m', 'n']), bound('won', ['o', 'p'])],
    rules: [rule('x', ['m']), rule('y', ['n']), rule('y', ['o']), rule('z', ['p'])],
  }
  assert.equal(read(hidden, mark('won')).count, 1)
  assert.equal(read(hidden, mark('won', 'x')).count, 2)
  const disjoint = { ...hidden, rules: [...hidden.rules.slice(0, 2), rule('z', ['o', 'p'], 1)] }
  assert.equal(read(disjoint, mark('won')).count, 2)
  assert.equal(read(disjoint, mark('won')).identified, 1)
})

test('independent choices factor instead of enumerating every global combination', () => {
  const pairs = Array.from({ length: 80 }, (_, i) => ['a' + i, 'b' + i])
  const many = {
    steps: entries(pairs.flat()).map((s) => ({ ...s, world: true })),
    awards: entries(['sealed']),
    constraints: pairs.map((members) => bound('sealed', members, 1, { max: 1 })),
  }
  const result = read(many, mark('sealed'))
  assert.equal(result.count, 80)
  assert.equal(result.identified, 0)
  assert.equal(result.pending, false)
})

const ids = Array.from({ length: 35 }, (_, i) => 'tile' + i)
const large = {
  steps: entries(ids).map((s) => ({ ...s, world: true })),
  awards: entries(['bronze', 'gold', 'receipt', 'old']),
  constraints: [
    bound('gold', ids, 30, { symmetric: true }),
    bound('receipt', [...ids].reverse(), 30, { symmetric: true, max: 30 }),
    bound('old', ids, 10, { symmetric: true, max: 10 }),
  ],
  rules: [rule('bronze', ids, 10), rule('gold', ids, 30)],
  goals: [{ id: 'first', targets: ids.slice(0, 10) }],
}

const capped = {
  ...large,
  awards: entries(['gold']),
  constraints: [bound('gold', ids, 30, { symmetric: true, max: 30 })],
  rules: [rule('gold', ids, 30)],
  goals: [...large.goals, { id: 'any', targets: ids, minimum: 30 }],
}
test('a large capped group is playable up to the last credit without enumerating subsets', () => {
  for (const n of [0, 1, 19, 27, 28, 29, 30]) {
    const done = mark(...ids.slice(0, n))
    for (const goal of ['awards', 'any']) {
      const report = fieldReport(capped, done, goal)
      assert.equal(report.routeLimited, false)
      assert.equal(report.status, n === 30 ? 'reached' : 'open')
      assert.deepEqual(
        report.stops.map((s) => s.id),
        n === 30 ? [] : ids.slice(n),
      )
    }
    const verified = fieldReport(capped, mark('gold', ...ids.slice(0, n)), 'first')
    assert.equal(verified.routeLimited, false)
    if (n < 10) {
      assert(verified.stops.length)
      assert(verified.stops.every((s) => s.verifyCredit))
    }
  }
})

test('a near-full cohort protects a named goal while keeping interchangeable routes available', () => {
  const direct = { ...mark(...ids.slice(10)), tile10: { status: 'pin', at: 3 } }
  const v = fieldReport(capped, direct, 'first')
  assert.equal(v.routeLimited, false)
  assert(!v.stops.some((s) => s.id === 'tile10'))
  const near = { ...mark(...ids.slice(10, 30)), tile34: { status: 'pin', at: 3 } }
  assert.deepEqual(
    picks(capped, near, 'first').map((s) => s.id),
    ids.slice(0, 10),
  )
  const enough = { ...mark(...ids.slice(10, 29)), tile34: { status: 'pin', at: 3 } }
  assert.equal(picks(capped, enough, 'first')[0].id, 'tile34')
})

test('a partial group can be certain without making all members mutually attainable', () => {
  assert.equal(read(capped, {}).ceiling, 30)
  assert.equal(read(capped, {}, 'any').ceiling, 30)
  assert.equal(read(capped, {}, 'first').ceiling, 10)
  assert.equal(fieldReport(capped, {}, 'world').status, 'blocked')
  const optional = { ...capped, rules: [] }
  assert.equal(read(optional, {}).ceiling, 35)
  assert.equal(read(optional, mark('gold')).ceiling, 30)
  assert.equal(fieldReport(optional, mark('gold'), 'world').status, 'blocked')
  assert.equal(fieldReport(optional, {}, 'world').status, 'open')
})

test('a certified large counter proves smaller milestones, even for a partial sublist', () => {
  const direct = mark('gold')
  const summary = read(large, direct)
  assert.equal(summary.count, 30)
  assert.equal(summary.identified, 0)
  assert.equal(read(large, direct, 'first').count, 5)
  assert.equal(read(large, mark('gold', 'tile0', 'tile1'), 'first').count, 5)
  assert.equal(read(large, mark('gold', ...ids.slice(0, 7)), 'first').count, 7)
  assert.deepEqual([...resolveProgress(large, direct).known.keys()].sort(), ['bronze', 'gold'])
  const proposed = examine(large, {}, { receipt: 'done' })
  assert.deepEqual(proposed.effects.gained, ['bronze', 'gold'])
  assert(!resolveProgress(large, proposed.next).known.has('tile7'))
  assert(examine(large, proposed.next, { old: 'done' }).blocked)
  assert(examine(large, mark('receipt', ...ids.slice(0, 30)), { tile30: 'done' }).blocked)
  assert(!examine(large, mark('gold', ...ids.slice(0, 30)), { tile30: 'done' }).blocked)
  const later = examine(large, mark('gold', 'bronze', 'tile2'), { gold: 'todo' })
  assert.deepEqual([...resolveProgress(large, later.next).known.keys()].sort(), ['bronze', 'tile2'])
  assert.equal(read(large, later.next).count, 1)
})

test('a symmetry assertion must be verified against every downstream rule and restriction', () => {
  for (const bad of [
    { rules: [...large.rules, rule('old', ['tile0', 'tile1'], 1)] },
    { exclusive: [['tile0', 'tile1']] },
    { constraints: [...large.constraints, bound('bronze', ['tile1', 'tile2'], 1)] },
    { constraints: [...large.constraints, bound('tile1', ids, 21, { symmetric: true })] },
  ])
    assert.throws(() => read({ ...large, ...bad }, mark('receipt')), /symmetr|interchangeable/i)
})

test('a count explains itself through direct records, with no invented member or private name', () => {
  const proof = progressApi.creditWitness
  assert.equal(typeof proof, 'function')
  const record = resolveProgress(large, mark('receipt', 'tile4'))
  assert.deepEqual(proof(record.known, ids, 30), { sources: ['receipt'], context: {} })
  assert.equal(proof(record.known, ids, 31), null)
  assert.equal(proof(record.known, ['tile4', 'tile4'], 2), null)
  assert.equal(proof(record.known, ['absent'], 1), null)
  assert.equal(proof(record.known, ids, 0), null)
  const named = resolveProgress(game, mark('d', 'a', 'late'))
  const own = proof(named.known, ['a', 'b', 'c'], 2)
  assert.deepEqual(own.sources.sort(), ['a', 'late'])
  const conflict = resolveProgress(large, mark('old', 'gold'))
  assert.equal(proof(conflict.known, ids, 10), null)
  const conditional = {
    ...game,
    context: { axes: { club: { values: ['junior', 'senior'], key: 'history:club' } } },
    constraints: [{ ...game.constraints[0], context: { club: 'junior' } }],
  }
  const club = resolveProgress(conditional, merge(mark('early', 'd'), { 'history:club': 'junior' }, 2))
  assert.deepEqual(proof(club.known, ['a', 'b'], 1), { sources: ['early'], context: { club: 'junior' } })
})

test('switching to a narrow goal cannot turn uncertain credit into a timed repeat or a funded purchase', () => {
  const cards = {
    ...game,
    steps: game.steps.map((s) => ({ ...s, minutes: 7, payout: [['chips', 1]] })),
    goals: [{ id: 'small', targets: ['a'] }],
  }
  const current = mark('early')
  const record = resolveProgress(cards, current)
  const choice = picks(cards, current, 'small')[0]
  assert.equal(choice.verifyCredit, true)
  assert.equal(choice.timing, null)
  for (const mode of ['guided', 'strict', 'off']) {
    const safe = protectCatalog(cards, current, { mode, kept: [] }).guide
    const next = protectNext(choice, safe, record.known)
    assert(next.verifyCredit)
    assert.match(next.why, /verify/i)
  }
  const plan = projectPlan(cards, current, 'small', ['a'])
  assert.equal(plan.actions[0].state, 'verifyCredit')
  assert.equal(plan.actions[0].status, 'barrier')
  assert.equal(plan.time.estimated, 0)
  assert.deepEqual(plan.money, [])
  assert(!plan.known.has('a'))
  assert(!plan.candidates.some((s) => s.id === 'a'))
  assert.equal(picks(cards, mark('early', 'b'), 'small')[0].timing.typical, 7)
})

test('an inactive or already satisfied counter cannot turn unrelated trips into verifications', () => {
  const sites = ['orchard', 'field', 'plantation', 'quarry']
  const farms = sites.slice(0, 2)
  const survey = {
    steps: entries(sites).map((s) => ({ ...s, world: true, minutes: 3 })),
    awards: entries(['ticket', 'permit', 'report']),
    facts: ['east', 'west'],
    constraints: [
      bound('permit', sites, 1, { symmetric: true }),
      bound('report', sites, 2, { symmetric: true }),
      bound('ticket', ['east', 'west'], 1, { max: 1 }),
    ],
    rules: [rule('orchard', ['east']), rule('field', ['west'])],
  }
  const ticket = mark('ticket')
  for (const direct of [ticket, mark('ticket', 'permit')]) {
    const { known } = resolveProgress(survey, direct)
    const credit = progressApi.creditMinimum(known, sites)
    assert.equal(credit.unnamed, 1)
    assert.deepEqual(credit.possible.sort(), [...farms].sort())
    const queue = picks(survey, direct)
    for (const { id, verifyCredit, timing } of queue) {
      assert.equal(!!verifyCredit, farms.includes(id), id)
      assert.equal(timing?.typical, farms.includes(id) ? undefined : 3, id)
    }
    assert.equal(queue.length, sites.length)
  }
  const extra = examine(survey, ticket, { report: 'done' })
  const score = read(survey, extra.next)
  assert.equal(score.unnamed, 2)
  assert.deepEqual(score.verify, new Set(sites))
  const corrected = examine(survey, extra.next, { report: 'todo' })
  assert.deepEqual(read(survey, corrected.next).verify, new Set(farms))
})
