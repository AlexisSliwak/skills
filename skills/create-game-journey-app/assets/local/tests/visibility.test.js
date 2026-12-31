import test from 'node:test'
import assert from 'node:assert/strict'
import { visibilityScope, validVisibility } from '../server/visibility.js'
import { createVisibilityStore } from '../src/visibility-store.js'
import { spoilerPreference, setSpoilerMode, setDisclosure, setPanel } from '../src/disclosure.js'

const scope = visibilityScope(
  {
    steps: [{ id: 'a', media: [{ kind: 'image', src: '/media/a.webp' }] }, { id: 'b' }],
    awards: [{ id: 'award-1' }],
  },
  [],
  ['map', 'location:a', 'location:b', 'sources', 'skill:a'],
)
const initial = { mode: 'guided', kept: [] }
test('a display request cannot carry save fields or unknown, repeated or malformed choices', () => {
  assert.ok(validVisibility({ base: 0, value: initial }, scope))
  assert.ok(
    validVisibility(
      { base: 3, value: { mode: 'strict', kept: ['a'], shown: ['map', 'location:b', 'sources', 'skill:a'] } },
      scope,
    ),
  )
  for (const bad of [
    null,
    {},
    false,
    { mode: 'off', kept: ['a'] },
    { ...initial, items: {} },
    { mode: 'typo', kept: [] },
    { ...initial, kept: ['missing'] },
    { ...initial, kept: ['a', 'a'] },
    { ...initial, shown: ['location:fake'] },
    { ...initial, shown: ['guide:a', 'guide:a'] },
    { ...initial, shown: ['__proto__'] },
    { ...initial, shown: [42] },
    { ...initial, kept: 'a' },
  ])
    assert.equal(validVisibility({ base: 5, value: bad }, scope), false)
  for (const bad of [
    null,
    { base: -1, value: initial },
    { base: 1.2, value: initial },
    { base: 0, value: initial, extra: 'a' },
  ])
    assert.equal(validVisibility(bad, scope), false)
})
test('remembering a map, hiding one item and switching mode are independent of completion', () => {
  const prefs = setPanel(setPanel(setDisclosure(initial, 'a', true), 'map', true), 'media:a', true)
  assert.deepEqual(spoilerPreference(prefs, scope), prefs)
  assert.deepEqual(setDisclosure(prefs, 'a', false), { ...initial, shown: ['map'] })
  assert.deepEqual(setSpoilerMode(prefs, 'strict'), { mode: 'strict', kept: [] })
  assert.deepEqual(setPanel(setPanel(initial, 'map', true), 'map', false), initial)
})
function remote() {
  let data = { revision: 0, value: null }
  let calls = 0
  const io = async (body) => {
    if (body && body.base === data.revision) {
      calls++
      data = { revision: data.revision + 1, value: body.value }
    }
    return data
  }
  return { io, read: () => data, writes: () => calls }
}
const open = (request, cache = new Map()) =>
  createVisibilityStore({
    initial,
    valid: scope,
    request,
    load: () => cache.get('state'),
    save: (x) => cache.set('state', x),
  })
test('fresh readers inherit explicit choices from the database without posting defaults or writing progress', async () => {
  const db = remote()
  const store = await open(db.io)
  assert.equal(db.writes(), 0)
  const chosen = setPanel(setDisclosure(initial, 'a', true), 'map', true)
  await store.change(chosen)
  const phone = await open(db.io)
  assert.deepEqual(phone.current().prefs, chosen)
  await phone.change(setPanel(chosen, 'map', false))
  await store.refresh()
  assert.deepEqual(store.current().prefs, setDisclosure(initial, 'a', true))
  assert.equal(db.writes(), 2)
})
test('overlapping changes are serialized, unrelated edits merge and a stale reader cannot reopen a stricter view', async () => {
  const db = remote()
  const a = await open(db.io),
    b = await open(db.io)
  const first = a.change(setPanel(initial, 'map', true))
  const second = a.change(setDisclosure(a.current().prefs, 'a', true))
  await Promise.all([first, second])
  await b.change(setDisclosure(initial, 'b', true))
  assert.deepEqual(db.read().value, { mode: 'guided', kept: ['a', 'b'], shown: ['map'] })
  await b.change(setSpoilerMode(b.current().prefs, 'strict'))
  await a.change(setPanel(a.current().prefs, 'location:a', true))
  assert.deepEqual(db.read().value, { mode: 'strict', kept: [] })
  assert.equal(a.current().prefs.mode, 'strict')
})
test('pending visibility survives network failure, a reload and a lost acknowledgement', async () => {
  const db = remote(),
    cache = new Map()
  let offline = false
  const flaky = async (body) => {
    if (offline) throw Error()
    return db.io(body)
  }
  const store = await open(flaky, cache)
  offline = true
  await store.change(setPanel(initial, 'map', true))
  assert.equal(store.current().error, true)
  const reload = await open(flaky, cache)
  assert.deepEqual(reload.current().prefs.shown, ['map'])
  offline = false
  await reload.refresh()
  assert.deepEqual(db.read().value, setPanel(initial, 'map', true))
  await (
    await open(async (body) => {
      const result = await db.io(body)
      if (body) throw Error()
      return result
    }, cache)
  ).change(initial)
  assert.equal(db.writes(), 2)
  const recovered = await open(db.io, cache)
  assert.deepEqual(recovered.current().prefs, initial)
  assert.equal(db.writes(), 2)
  assert.equal(recovered.current().error, false)
})
test('a focus refresh without changes preserves the projection and does not notify subscribers', async () => {
  const db = remote()
  const store = await open(db.io)
  let events = 0
  const stop = store.subscribe(() => events++)
  const before = store.current()
  await store.refresh()
  assert.equal(events, 0)
  assert.equal(store.current(), before)
  await store.change(setPanel(initial, 'map', true))
  const after = store.current()
  await store.refresh()
  assert.equal(store.current(), after)
  assert.equal(db.writes(), 1)
  stop()
})
test('a quick hide after an uncertain show must still win on reconnect and reload', async () => {
  const db = remote(),
    cache = new Map()
  let ack
  const first = await open(async (body) => {
    if (!body) return db.io()
    await db.io(body)
    return new Promise((resolve, reject) => {
      ack = reject
    })
  }, cache)
  const writing = first.change(setPanel(initial, 'map', true))
  await Promise.resolve()
  const hiding = first.change(initial)
  ack(Error('disconnected after the write'))
  await Promise.all([writing, hiding])
  assert.equal(first.current().pending, true)
  const second = await open(db.io, cache)
  assert.deepEqual(second.current().prefs, initial)
  assert.deepEqual(db.read().value, initial)
})

test('a submitted show followed by a hide wins after a lost reply plus an unrelated device change', async () => {
  const db = remote(),
    cache = new Map()
  let online = true
  const one = await open(async (patch) => {
    if (!online) throw Error('offline')
    const result = await db.io(patch)
    if (patch) {
      online = false
      throw Error('lost acknowledgement')
    }
    return result
  }, cache)
  await one.change(setPanel(initial, 'map', true))
  await one.change(setPanel(one.current().prefs, 'map', false))
  const other = await open(db.io)
  await other.change(setDisclosure(other.current().prefs, 'a', true))
  const again = await open(db.io, cache)
  assert.deepEqual(again.current().prefs, { mode: 'guided', kept: ['a'] })
  assert.deepEqual(db.read().value, again.current().prefs)
  assert.equal(again.current().pending, false)
})

test('a stale Strict panel edit cannot change an explicitly chosen mode', async () => {
  const db = remote()
  const first = await open(db.io)
  await first.change(setSpoilerMode(initial, 'strict'))
  const second = await open(db.io)
  await first.change(setSpoilerMode(first.current().prefs, 'off'))
  await second.change(setPanel(second.current().prefs, 'map', true))
  assert.deepEqual(db.read().value, { mode: 'off', kept: [] })
})

test('a stale request to show spoilers explains the retained mode and can be deliberately retried', async () => {
  const db = remote()
  const phone = await open(db.io)
  await phone.change(setSpoilerMode(phone.current().prefs, 'strict'))
  const desktop = await open(db.io)
  await desktop.change(setSpoilerMode(desktop.current().prefs, 'guided'))
  await phone.change(setSpoilerMode(phone.current().prefs, 'off'))
  assert.equal(phone.current().prefs.mode, 'guided')
  assert.match(phone.current().notice, /Guided/)
  assert.equal(phone.current().pending, false)
  await phone.refresh()
  assert.match(phone.current().notice, /Guided/)
  await phone.change(setSpoilerMode(phone.current().prefs, 'off'))
  assert.equal(phone.current().prefs.mode, 'off')
  assert.ok(!phone.current().notice)
  assert.equal(db.read().value.mode, 'off')
})

test('only declared panels can be saved or restored and extensions register exact keys', () => {
  const pack = {
    steps: [{ id: 'x' }, { id: 'x:code', media: [{ kind: 'image', src: '/media/answer.webp' }] }],
    awards: [{ id: 'pin', adapt: { media: { by: 'editionArt' } } }],
    decisions: [{ id: 'lane' }],
  }
  const panelSet = visibilityScope(pack)
  const accepts = (key, valid = panelSet) =>
    validVisibility({ base: 0, value: { mode: 'guided', kept: [], shown: [key] } }, valid)
  for (const name of [
    'map',
    'sources',
    'skills',
    'location:x',
    'media:x',
    'media:pin',
    'skill:x:code',
    'origin:pin',
    'choice:fork',
  ])
    assert.equal(accepts(name), false, name)
  for (const name of ['choice:lane', 'guide:x', 'media:x:code']) assert.equal(accepts(name), true, name)
  const expanded = visibilityScope(pack, [], ['map', 'strategy:x'])
  assert.equal(accepts('map', expanded), true)
  assert.equal(accepts('strategy:x', expanded), true)
  assert.equal(accepts('strategy:x:code', expanded), false)
  const old = { mode: 'strict', kept: ['x'], shown: ['map', 'strategy:x', 'media:x:code', 'choice:lane'] }
  assert.deepEqual(spoilerPreference(old, panelSet), { ...old, shown: ['media:x:code', 'choice:lane'] })
  const retired = visibilityScope({ steps: [{ id: 'x' }, { id: 'x:code' }] })
  assert.deepEqual(spoilerPreference(old, retired), { mode: 'strict', kept: ['x'] })
})
