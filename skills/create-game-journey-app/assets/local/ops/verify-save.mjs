// Run through verify-local.sh. The fictional scenarios run only on the calibration catalog.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { testEntry, testSetup } from './server/catalog.js'
import { projectGuide } from './server/contexts.js'
import { merge } from './server/store.js'
import { examine } from './server/events.js'
import { entryKey, validPanel, visibilityScope } from './server/visibility.js'

assert.equal(process.env.JOURNEY_TEST, 'isolated')
const root = 'http://127.0.0.1:4173/api/'
async function read(path) {
  const response = await fetch(root + path)
  assert.equal(response.status, 200, path)
  return response.json()
}
const guide = await read('guide')
const probe = testEntry(guide)
const setup = testSetup(guide)
const view = projectGuide(guide, merge({}, setup, 1))
// Display grants belong to a projected variant. Progress uses the stable entry ID.
const visible = entryKey([...view.steps, ...view.awards].find((s) => s.id === probe))
const original = await read('save')
function edit(state, changes, kind = 'change') {
  const { expected, effects } = examine(guide, state.items, changes)
  return {
    request: randomUUID(),
    rules: guide.rulesVersion,
    versions: Object.fromEntries(Object.keys(expected).map((id) => [id, state.versions?.[id] ?? null])),
    changes,
    expected,
    confirmed: effects,
    kind,
  }
}
async function patch(body, status = 200) {
  const response = await fetch(root + 'save', {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  assert.equal(response.status, status)
  return response.json()
}
const display = { mode: 'guided', kept: [visible], shown: ['guide:' + visible] }
const savedDisplay = { revision: 1, value: display }
if (process.env.RESTART_TEST !== 'yes') {
  const prefs = async (body, status, origin = {}) => {
    const r = await fetch(root + 'visibility', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', ...origin },
      body: JSON.stringify(body),
    })
    assert.equal(r.status, status, 'display choices')
    return r.json()
  }
  const historyBefore = await read('history')
  const edit = { base: 0, value: display }
  assert.deepEqual(await read('visibility'), { revision: 0, value: null })
  await prefs(edit, 403, { Origin: 'https://invalid.example' })
  await prefs({ ...edit, value: { ...display, kept: ['#'] } }, 400)
  if (visible !== probe) {
    await prefs({ ...edit, value: { ...display, kept: [probe] } }, 400)
    await prefs({ ...edit, value: { ...display, shown: ['guide:' + probe] } }, 400)
  }
  await prefs({ ...edit, value: { ...display, shown: ['invalid'] } }, 400)
  if (!validPanel('map', visibilityScope(guide)))
    await prefs({ ...edit, value: { ...display, shown: ['map'] } }, 400)
  assert.deepEqual(await prefs(edit, 200), savedDisplay)
  assert.deepEqual(await prefs({ ...edit, value: { ...display, shown: [] } }, 409), savedDisplay)
  assert.deepEqual(await prefs({ ...edit, base: 1 }, 200), savedDisplay)
  assert.deepEqual(await read('history'), historyBefore)
  assert.deepEqual(await read('save'), original)
}
assert.deepEqual(await read('visibility'), savedDisplay)
if (!guide.fixture) {
  if (process.env.RESTART_TEST === 'yes') {
    assert.equal(original.revision, 3)
    assert.equal(original.items[probe].status, 'done')
    assert.deepEqual((await read('history/3?snapshot=1')).items, original.items)
    console.log('Catalog-specific evidence, preferences and journal survived restart.')
    process.exit(0)
  }
  assert.deepEqual(original.items, {})
  const first = edit(original, { ...setup, [probe]: 'done' })
  const changed = { ...first.confirmed, gained: [...first.confirmed.gained, probe] }
  await patch({ ...first, confirmed: changed }, 409)
  assert.equal((await read('save')).revision, 0)
  const applied = await patch(first)
  assert.equal(applied.items[probe].status, 'done')
  assert.equal((await patch(first)).revision, 1)
  assert.deepEqual((await read('history/1')).effects, first.confirmed)
  const incorrect = edit(applied, { [probe]: 'todo' }, 'undo')
  incorrect.times = { [probe]: 1 }
  assert.deepEqual((await patch(incorrect, 409)).stale, [probe])
  assert.deepEqual((await read('save')).items, applied.items)
  const blank = await patch(edit(applied, { [probe]: 'todo' }, 'undo'))
  assert.deepEqual(blank.items, merge({}, setup, applied.items[probe].at))
  const resumed = await patch(edit(blank, { [probe]: 'done' }))
  assert.equal(resumed.items[probe].status, 'done')
  assert.equal(resumed.revision, 3)
  assert.deepEqual((await read('history/1?snapshot=1')).items, applied.items)
  console.log(
    'Verified the authored catalog, rejected a false implication, deduplicated and reversed a real check.',
  )
  process.exit(0)
}
if (process.env.RESTART_TEST === 'yes') {
  assert.equal(original.items['award:rescue'].status, 'done')
  assert.equal(original.items['ctx-difficulty'].status, 'expert')
  assert.equal(original.items['ctx-water'].status, 'flooded')
  assert.equal(original.items['ctx-path'].status, 'trade')
  assert.ok(original.implied.delivery && original.implied.signal)
  assert.deepEqual((await read('history/' + original.revision + '?snapshot=1')).items, original.items)
  console.log('Progress, independent evidence and history survived restart.')
  process.exit(0)
}
assert.equal(original.revision, 0)
await patch({ request: randomUUID(), changes: { 'ctx-path': 'not-a-path' } }, 400)
assert.deepEqual(original.items, {})
const first = edit(original, { pass: 'done' })
assert.deepEqual(first.confirmed.closing, ['case', 'courier'])
assert.deepEqual(first.confirmed.pausing, ['lookout'])
await patch({ ...first, confirmed: { ...first.confirmed, pausing: [] } }, 409)
assert.deepEqual((await read('save')).items, {})
const entered = await patch(first)
assert.deepEqual((await patch(first)).revision, entered.revision)
assert.ok(!entered.implied.courier)
const offer = edit(entered, { trade: 'done' })
const received = await patch(edit(entered, { courier: 'done' }))
await patch(offer, 409)
const sold = await patch(edit(received, { trade: 'done' }))
const conflict = edit(sold, { 'award:rescue': 'done' })
await patch(conflict, 409)
assert.deepEqual((await read('save')).items, sold.items)
const undo = edit(sold, { trade: 'todo' }, 'undo')
assert.deepEqual(undo.confirmed.reopening, ['delivery'])
const earlier = await patch(undo)
const fork = await patch(edit(earlier, { east: 'done' }))
const locked = edit(fork, { north: 'done' })
assert.deepEqual(locked.confirmed.closing, ['delivery'])
const gate = await patch(locked)
assert.deepEqual((await read('history/' + gate.revision)).effects, locked.confirmed)
const confirmed = await patch(edit(gate, { 'award:rescue': 'done' }))
assert.ok(confirmed.implied.delivery && confirmed.implied.signal)
assert.ok(!confirmed.implied.case)
assert.deepEqual((await read('history/' + sold.revision + '?snapshot=1')).items, sold.items)
const plan = await patch(
  edit(confirmed, {
    'ctx-difficulty': 'expert',
    'ctx-water': 'flooded',
    'ctx-path': 'trade',
    'ctx-weight': 'time',
  }),
)
assert.deepEqual(plan.implied, confirmed.implied)
assert.equal(plan.items['award:rescue'].status, 'done')
assert.deepEqual((await read('history/' + plan.revision)).effects.gained, [])
console.log('Checked deadlines, stale previews, conflicting paths, undo, late evidence and history.')
