import { example } from './example.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolveProgress } from '../server/progress.js'
import { examine, matches } from '../server/events.js'
import { allowedIds, merge, profileOptions, validChangeSet } from '../server/store.js'
import { availability, recommend, risks, cueFor } from '../src/planner.js'

const guide = JSON.parse(readFileSync(example('guide')))
const mark = (...ids) => merge({}, Object.fromEntries(ids.map((id) => [id, 'done'])), 1)
const get = (id) => guide.steps.find((s) => s.id === id)
const know = (...ids) => resolveProgress(guide, mark(...ids))
const status = (id, ...ids) => availability(guide, know(...ids).known, get(id))
const picks = (state) => recommend(guide, resolveProgress(guide, state), state).map((s) => s.id)

test('a warning cannot manufacture a quest failure or a visit', () => {
  const after = examine(guide, mark('start'), { pass: 'done' })
  assert.deepEqual(after.effects.closing, ['case', 'courier'])
  assert.deepEqual(after.effects.pausing, ['lookout'])
  assert.ok(!know('pass').known.has('courier'))
  assert.equal(status('delivery', 'pass'), 'verify')
  assert.ok(!picks(merge(after.next, { delivery: 'pin' }, 5)).includes('delivery'))
  assert.ok(picks(mark('pass', 'courier')).includes('delivery'))
  assert.equal(status('lookout', 'start'), 'soon')
  assert.equal(status('lookout', 'pass'), 'return')
  assert.equal(status('lookout', 'east'), 'soon')
  assert.equal(status('lookout', 'summit'), 'past')
  assert.equal(status('lookout', 'lookout', 'summit'), 'done')
})

test('a pair can close a chain in either order, while an unidentified pair cannot', () => {
  for (const [one, two] of [
    ['east', 'north'],
    ['north', 'east'],
  ]) {
    const state = mark('courier', one)
    assert.equal(status('delivery', 'courier', one), 'soon')
    assert.ok(risks(guide, know('courier', one), two).some((s) => s.id === 'delivery'))
    const last = examine(guide, state, { [two]: 'done' })
    assert.deepEqual(last.effects.closing, ['delivery'])
    assert.equal(status('signal', 'east', 'north'), 'verify')
    assert.equal(status('signal', 'delivery', 'east', 'north'), 'soon')
    const reported = examine(guide, state, { [two]: 'done', delivery: 'done' })
    assert.ok(!reported.effects.closing)
    assert.equal(matches({ confirmed: last.effects }, reported), false)
  }
  const unknown = know('courier', 'award:pair')
  assert.equal(availability(guide, unknown.known, get('delivery')), 'verify')
  assert.deepEqual(examine(guide, mark('courier'), { 'award:pair': 'done' }).effects.verify, ['delivery'])
  assert.ok(!picks(mark('courier', 'award:pair')).includes('delivery'))
  assert.ok(!unknown.known.has('east'))
  assert.ok(!unknown.known.has('north'))
})

test('mutually exclusive uses forbid contradictory evidence, including through awards', () => {
  const sold = examine(guide, mark('courier', 'pass'), { trade: 'done' })
  assert.deepEqual(sold.effects.crossing, ['trade'])
  assert.ok(sold.effects.closing.includes('delivery'))
  assert.ok(!picks(mark('pass', 'courier')).includes('trade'))
  assert.ok(!picks(mark('trade')).includes('delivery'))
  const bad = examine(guide, sold.next, { 'award:rescue': 'done' })
  assert.deepEqual(bad.conflicts, [['delivery', 'trade']])
  assert.ok(!matches({ confirmed: bad.effects }, bad))
  const correction = examine(guide, sold.next, { trade: 'todo', 'award:rescue': 'done' })
  assert.equal(correction.conflicts.length, 0)
  assert.ok(correction.effects.gained.includes('delivery'))
  assert.ok(correction.effects.gained.includes('signal'))
  assert.ok(correction.needsReview)
  const restored = examine(guide, sold.next, { trade: 'todo' })
  assert.ok(restored.effects.reopening.includes('delivery'))
  assert.ok(!examine(guide, mark('trade', 'summit'), { trade: 'todo' }).effects.reopening)
})

test('a path that is already ruled out stops warning, while every open or new loss still warns', () => {
  assert.equal(status('signal', 'trade'), 'excluded')
  assert.equal(status('signal', 'trade', 'summit'), 'excluded')
  const lift = { summit: 'done' }
  const closing = (state, changes) => examine(guide, state, changes).effects.closing
  assert.deepEqual(closing(mark('trade', 'east', 'north'), lift), ['lookout'])
  assert.deepEqual(
    risks(guide, know('trade', 'east', 'north'), 'summit').map((s) => s.id),
    ['lookout'],
  )
  // An open handoff and a finished handoff both still need the lamp.
  assert.deepEqual(closing(mark('courier', 'east'), lift), ['lookout', 'delivery', 'signal'])
  assert.deepEqual(closing(mark('delivery', 'east', 'north'), lift), ['lookout', 'signal'])
  // The edit that makes the choice reports what it costs, even past the lift.
  assert.deepEqual(closing(mark('courier', 'pass'), { trade: 'done' }), ['delivery'])
  assert.deepEqual(closing(mark('courier', 'pass'), { trade: 'done', ...lift }), [
    'lookout',
    'delivery',
    'signal',
  ])
  // Withdrawing the sale in the same edit makes the missed signal possible again.
  assert.ok(closing(mark('trade', 'east', 'north'), { trade: 'todo', ...lift }).includes('signal'))
})

test('a pin cannot promote the action that skips a ready critical quest', () => {
  const pinned = merge(mark('start'), { pass: 'pin' }, 2)
  const queue = (state, goal) => recommend(guide, resolveProgress(guide, state), state, goal).map((s) => s.id)
  for (const goal of ['awards', 'everything']) {
    assert.ok(queue(pinned, goal).includes('courier'), goal)
    assert.ok(!queue(pinned, goal).includes('pass'), goal)
  }
  assert.equal(queue(pinned, 'awards')[0], 'courier')
  // The pin works again once the quest is recorded, or when the goal ignores it.
  assert.equal(queue(merge(pinned, { courier: 'done' }, 3), 'awards')[0], 'pass')
  assert.equal(queue(pinned, 'world')[0], 'pass')
})

test('muting an optional reminder cannot mute a protected quest, hide a reward or create evidence', () => {
  const valid = (changes) =>
    validChangeSet({ request: 'optional-test-1', changes }, allowedIds(guide), profileOptions(guide))
  assert.ok(valid({ 'reminder:case': 'off' }))
  assert.ok(!valid({ 'reminder:delivery': 'off' }))
  assert.ok(!valid({ 'reminder:start': 'off' }))
  const state = merge(mark('start'), { 'reminder:case': 'off' }, 2)
  assert.ok(!picks(state).includes('case'))
  assert.ok(!resolveProgress(guide, state).known.has('case'))
  const result = examine(guide, state, { pass: 'done' })
  assert.deepEqual(result.effects.closing, ['courier'])
  assert.ok(picks(result.next).includes('compass'))
  assert.ok(picks(merge(state, { 'reminder:case': 'todo' }, 3)).includes('case'))
})

test('unique evidence beyond a gate can suspend a visit without checking an entire checkpoint', () => {
  const example = structuredClone(guide)
  const lookout = example.steps.find((s) => s.id === 'lookout')
  example.steps.splice(example.steps.indexOf(lookout) + 1, 0, {
    id: 'stair',
    title: 'Read the sign on the far stair',
    area: 'Ridge',
  })
  lookout.window.reached = { pass: ['stair'] }
  const before = mark('start')
  const after = examine(example, before, { stair: 'done' })
  assert.deepEqual(after.effects.pausing, ['lookout'])
  const result = resolveProgress(example, after.next)
  assert.equal(availability(example, result.known, lookout), 'return')
  assert.equal(cueFor(lookout, result.known), lookout.window.landmark)
  assert.ok(!result.known.has('pass'))
  assert.ok(!risks(example, result, 'pass').includes(lookout))
  assert.deepEqual(examine(example, after.next, { stair: 'todo' }).effects.reopening, ['lookout'])
  const invalid = structuredClone(example)
  invalid.steps.find((s) => s.id === 'lookout').window.reached = { unknown: ['stair'] }
  assert.throws(() => resolveProgress(invalid, before), /departure evidence/)
})
