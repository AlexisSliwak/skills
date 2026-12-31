// Run from the app image only with an isolated Compose database.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { testEntry, testSetup } from './server/catalog.js'
import { examine } from './server/events.js'
import { versionsFor } from './server/changes.js'

assert.equal(process.env.JOURNEY_TEST, 'isolated')
const api = 'http://127.0.0.1:4173/api/'
// Fetch only build-owned files referenced by the app shell. Node fetch
// decompresses the negotiated response but keeps the on-wire length.
const shell = await (await fetch(new URL('/', api))).text()
const assets = [...shell.matchAll(/(?:src|href)="(\/assets\/[-\w]+\.(?:css|js))"/g)].map((match) => match[1])
assert.ok(assets.some((path) => path.endsWith('.js')) && assets.some((path) => path.endsWith('.css')))
for (const path of new Set(assets)) {
  const load = (encoding) => fetch(new URL(path, api), { headers: { 'Accept-Encoding': encoding } })
  const plain = await load('gzip;q=0, identity')
  const zipped = await load('gzip, identity')
  assert.equal(plain.status, 200)
  assert.equal(zipped.status, 200)
  assert.equal(plain.headers.get('content-encoding'), null)
  assert.equal(zipped.headers.get('content-encoding'), 'gzip')
  assert.match(plain.headers.get('vary'), /Accept-Encoding/i)
  assert.match(zipped.headers.get('cache-control'), /immutable/)
  assert.equal(plain.headers.get('content-type'), zipped.headers.get('content-type'))
  assert.match(zipped.headers.get('content-type'), path.endsWith('.css') ? /css/ : /javascript/)
  const code = await plain.text()
  assert.ok(code.length > 0)
  assert.equal(await zipped.text(), code)
  assert.ok(Number(zipped.headers.get('content-length')) < Number(plain.headers.get('content-length')))
  assert.equal((await load('identity;q=0, gzip;q=0')).status, 406)
}
console.log('Verified ' + assets.length + ' cacheable scripts and styles with and without gzip.')

const one = '0'.repeat(31) + 'a',
  two = '0'.repeat(31) + 'b',
  historyId = '0'.repeat(31) + 'c'
const read = async (path, run = 'main', body, method = 'PATCH', status = 200) => {
  const url = new URL(path, api)
  url.searchParams.set('run', run)
  const r = await fetch(url, {
    method: body ? method : 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  assert.equal(r.status, status, path + ' ' + r.status + ' vs ' + status)
  return r.json()
}
const list = () => read('runs?summary=1')
// The isolated project has no LAN host. Invalid links still fail closed.
assert.deepEqual(await read('phone', one), { url: null, qr: null })
await read('phone', 'invalid', undefined, 'GET', 400)
assert.equal((await fetch(api + 'phone?run=main&run=' + one)).status, 400)
const rows = await list()
const guide = await read('guide')
const field = testEntry(guide)
const setup = testSetup(guide)
const types = Object.keys(guide.runLabels || { campaign: 'Playthrough' })
const freshMode = types.includes('challenge') ? 'challenge' : types[0]
const copyMode = types.includes('branch') ? 'branch' : types[0]
const original = await read('save')
const create = (body) => read('runs', 'main', body, 'POST')
const make = (state, changes, kind = 'change') => {
  const { expected, effects } = examine(guide, state.items, changes)
  return {
    kind,
    request: randomUUID(),
    changes,
    expected,
    confirmed: effects,
    versions: versionsFor(expected, state.versions),
    rules: guide.rulesVersion,
  }
}
if (process.env.RESTART_TEST === 'yes') {
  assert.ok(rows.find((row) => row.id === one && row.mode === freshMode))
  assert.equal((await read('save', two)).items[field].status, 'done')
  assert.equal((await read('visibility', one)).value.mode, 'strict')
  assert.equal((await read('history/50?snapshot=1', one)).revision, 50)
  const first = await read('history/1', one)
  assert.equal((await read('history/change/' + first.request, one)).revision, 1)
  assert.equal((await read('save', historyId)).items[field].status, 'done')
  assert.equal((await read('history/0?summary=1', historyId)).kind, 'fork')
  console.log('Playthroughs, display settings, fork and checkpoint survived a restart.')
  process.exit(0)
}
await read('save', 'a'.repeat(32), null, 'GET', 404)
await read('save', 'bad', null, 'GET', 400)
const fresh = { id: one, name: 'Independent test', player: 'Test player', mode: freshMode }
await create(fresh)
assert.equal((await create(fresh)).id, fresh.id)
await read('runs', 'main', { ...fresh, name: 'Wrong owner' }, 'POST', 409)
await read('runs', 'main', { ...fresh, id: '7'.repeat(32) }, 'POST', 409)
const target = await read('save', one)
assert.deepEqual(target.items, {})
assert.equal((await list()).find((row) => row.id === one).platform, null)
const write = make(target, { ...setup, [field]: 'done' })
const mismatch = { ...write, rules: 'outdated-rulebook-1' }
assert.ok((await read('save', one, mismatch, 'PATCH', 409)).outdated)
for (const invalid of [{ expected: undefined }, { versions: {} }, { expected: [] }])
  await read('save', one, { ...write, ...invalid }, 'PATCH', 400)
const applied = await read('save?view=direct&ack=1', one, { ...write, at: 1250 })
const acknowledgement = { request: write.request, at: 1250, entries: (await read('history/1', one)).entries }
assert.deepEqual(applied.applied, acknowledgement)
assert.equal((await read('save?view=direct', one)).applied, undefined)
assert.equal(applied.items[field].at, 1250)
assert.equal((await read('history/1', one)).request, write.request)
assert.equal((await read('history', one)).events[0].observed, 1250)
const undo = make(applied, { [field]: 'todo' }, 'undo')
const clear = await read('save', one, make(applied, { [field]: 'todo' }))
const again = await read('save', one, make(clear, { [field]: 'done' }))
await read('save', one, undo, 'PATCH', 409)
const unchanged = make(again, { [field]: 'done' })
const noop = await read('save', one, unchanged)
assert.equal(noop.revision, again.revision)
const replay = await read('save?view=direct&ack=1', one, write)
assert.deepEqual(replay.applied, acknowledgement)
assert.deepEqual(replay.items, again.items)
assert.equal(replay.revision, again.revision)
assert.equal((await read('save?view=direct&ack=1', one, unchanged)).applied, undefined)
assert.equal((await read('save?receipt=' + write.request + '&since=' + again.revision, one)).received, true)
await read('save?receipt=bad', one, null, 'GET', 400)
const byChange = await read('history/change/' + write.request, one)
assert.equal(byChange.request, write.request)
assert.equal(byChange.revision, 1)
assert.equal(byChange.observed, 1250)
assert.deepEqual(byChange.entries, (await read('history/1', one)).entries)
assert.ok(!Object.hasOwn(byChange, '_id'))
await read('history/change/bad', one, null, 'GET', 400)
await read('history/change/' + unchanged.request, one, null, 'GET', 404)
await read('history/change/' + write.request, 'main', null, 'GET', 404)
const copy = { ...fresh, id: two, name: 'Copy', parent: one, parentRevision: again.revision, mode: copyMode }
await read('runs', 'main', { ...copy, parentRevision: 1 }, 'POST', 409)
await create(copy)
await read('history/change/' + write.request, two, null, 'GET', 404)
const fork = await read('save', two)
assert.deepEqual(fork.items, again.items)
assert.equal(fork.revision, 0)
// A matching value in a copy has no receipt for the original playthrough.
// An old pending Undo cannot claim this baseline, even with the parent's date.
const unowned = make(fork, { [field]: 'todo' }, 'undo')
assert.equal(unowned.versions[field], null)
for (const undoSource of [undefined, { revision: 1, time: byChange.time }]) {
  const held = await read('save', two, { ...unowned, undoSource }, 'PATCH', 409)
  assert.deepEqual(held.stale, [field])
  assert.deepEqual(held.items, fork.items)
  assert.equal(held.revision, 0)
}
assert.equal((await read('save?receipt=' + unowned.request, two)).received, false)
assert.deepEqual((await read('history/0?snapshot=1', two)).items, fork.items)
await read('visibility', one, { base: 0, value: { mode: 'strict', kept: [] } })
assert.equal((await read('visibility', two)).value, null)
let state = again
const snapshots = new Map()
for (let rev = 4; rev <= 52; rev++) {
  state = await read('save', one, make(state, { [field]: rev % 2 ? 'done' : 'todo' }))
  assert.equal(state.revision, rev)
  if ([4, 25, 49, 50, 51, 52].includes(rev)) snapshots.set(rev, state.items)
}
for (const [revision, expected] of snapshots)
  assert.deepEqual((await read('history/' + revision + '?snapshot=1', one)).items, expected)
assert.deepEqual((await read('save', two)).items, fork.items)
assert.deepEqual((await read('save')).items, original.items)
assert.equal((await read('save')).revision, original.revision)
assert.equal((await list()).filter((row) => row.player === 'Test player').length, 2)
const index = await read('history/entries', one)
const conditions = Object.fromEntries(Object.keys(applied.items).map((id) => [id, 1]))
assert.deepEqual(index, { ...conditions, [field]: 52 })
assert.deepEqual(await read('history/entries', two), {})
await read('history/entries', 'a'.repeat(32), null, 'GET', 404)
assert.deepEqual(await read('save', one), state)
const archived = { ...copy, id: historyId, name: 'At the checkpoint', fromHistory: true, parentRevision: 25 }
await read('runs', 'main', { ...archived, player: 'Wrong player' }, 'POST', 409)
await read('runs', 'main', { ...archived, fromHistory: 'yes' }, 'POST', 400)
await read('runs', 'main', { ...archived, parentRevision: 53 }, 'POST', 409)
await read('history/53?summary=1', one, null, 'GET', 404)
assert.equal((await read('history/25?summary=1', one)).revision, 25)
assert.equal((await create(archived)).parentRevision, 25)
assert.equal((await create(archived)).id, historyId)
assert.deepEqual((await read('save', historyId)).items, snapshots.get(25))
assert.equal((await read('save?receipt=' + write.request, historyId)).received, false)
assert.deepEqual((await read('history/0?snapshot=1', historyId)).items, snapshots.get(25))
assert.equal((await read('save', one)).revision, 52)
assert.equal((await read('visibility', historyId)).value, null)
assert.equal((await list()).filter((r) => r.player === 'Test player').length, 3)
console.log(
  'Checked rules, receipt ownership, absent fields, delayed sync, new runs, forks and bidirectional checkpoints.',
)
