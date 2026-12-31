import test from 'node:test'
import assert from 'node:assert/strict'
import { createStore, pendingFile } from '../src/outbox.js'
import { applyEdit } from '../server/backend.js'
import { examine } from '../server/events.js'
import { guardsValid } from '../server/changes.js'
const id = 'find'
const guide = { steps: [{ id }], awards: [], rules: [] }
const value = { status: 'done', at: 230 }
const base = { items: { [id]: value }, versions: {}, revision: 3 }
const source = { revision: 3, time: 300 }
const proposed = {
  kind: 'undo',
  at: 500,
  request: 'reset-an-older-mark',
  rules: 'current-rules-v3',
  changes: { [id]: 'todo' },
  versions: { [id]: null },
  expected: { [id]: 'done' },
  confirmed: examine(guide, base.items, { [id]: 'todo' }, 500).effects,
}
const edit = { ...proposed, undoSource: source }
const bundle = (command) => ({ key: 'lab', rules: proposed.rules, edits: [command] })

async function send(
  command,
  { current = base, kind = 'change', after = value, before = null, extra = {} } = {},
) {
  let writes = 0
  const data = await applyEdit(guide, command, {
    readSave: async () => current,
    call: async (name, args) => {
      if (name === 'commit') {
        writes++
        return 'applied'
      }
      if (name === 'timeline') {
        const events = [
          { revision: 4, count: 1, first: id, kind: 'change', time: 400 },
          { ...source, count: 1, first: id, kind },
          { revision: 2, count: 0, kind: 'migration', time: 20 },
        ].filter((row) => row.revision <= current.revision && row.revision < args.before)
        return { events: events.slice(0, 1), more: events.length > 1 }
      }
      assert.equal(name, 'entry')
      assert.equal(args.revision, 3)
      return JSON.stringify({ at: 230, entries: [[id, before, after]], ...extra })
    },
  })
  assert.equal(writes, data.conflict ? 0 : 1)
  return data
}

test('a legacy Undo needs the exact latest journal event even when two versions look identical', async () => {
  for (const [command, options] of [
    [proposed],
    [edit, { current: { ...base, revision: 1 } }],
    [edit, { current: { ...base, revision: 4 } }],
    [edit, { kind: 'migration' }],
    [edit, { kind: 'fork' }],
    [edit, { after: { ...value, at: value.at + 1 } }],
    [edit, { before: { status: 'later', at: 50 } }],
    [edit, { extra: { request: 'an-actual-receipt' } }],
    [{ ...edit, undoSource: { ...source, time: 200 } }],
  ]) {
    const data = await send(command, options)
    assert.deepEqual(data.stale, [id])
    assert.deepEqual(data.items, base.items)
  }
  const ok = await send(edit)
  assert.deepEqual(ok.items, {})
  assert.equal(ok.versions[id], edit.request)
})

test('a pending file preserves a validated legacy address and never supplies its own history', async () => {
  assert.deepEqual(pendingFile(bundle(edit), 'lab')[0].undoSource, source)
  for (const patch of [
    { undoSource: { revision: -1, time: 0 } },
    { undoSource: null },
    { undoSource: { ...source, entries: [] } },
    { kind: 'change' },
  ]) {
    const bad = { ...edit, ...patch }
    assert.equal(guardsValid(bad), false)
    assert.throws(() => pendingFile(bundle(bad), 'lab'), /valid pending/)
  }
  const store = createStore({
    key: 'lab',
    rules: proposed.rules,
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    request: async () => ({ ...base, received: false }),
  })
  await store.sync()
  assert.ok(store.recover(bundle(proposed)))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(store.snapshot().conflict.stale, [id])
  assert.deepEqual(store.latest(), base.items)
})

test('a revised acknowledgement reaches immediate Undo but never enters the offline snapshot', async () => {
  const cache = new Map()
  const request = 'committed-journal-01'
  const applied = { request, at: 230, entries: [[id, null, value]] }
  const store = createStore({
    key: 'lab',
    rules: proposed.rules,
    storage: {
      getItem: (k) => cache.get(k),
      setItem: (k, v) => cache.set(k, v),
      removeItem: (k) => cache.delete(k),
    },
    request: async (method) =>
      method === 'GET'
        ? { items: {}, versions: {}, revision: 0 }
        : { ...base, applied, versions: { [id]: request } },
    createId: () => request,
  })
  await store.sync()
  const receipt = store.apply({ [id]: 'done' }, { expected: { [id]: null }, at: 340 })
  assert.equal(store.applied(receipt), undefined)
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(store.applied(receipt), applied)
  assert.equal(store.applied('another-acknowledgement'), undefined)
  assert.equal(JSON.parse(cache.get('lab-last')).applied, undefined)
  assert.equal(store.latest()[id].at, 230)
})
