import { example } from './example.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createStore } from '../src/outbox.js'
import { versionsFor, undoable, stillCurrent } from '../server/changes.js'
import { readTimeline, timelinePage, scopeKey, runURL } from '../src/scope.js'
import { compareBackup, selectedChanges, backupTimes } from '../src/recovery.js'
import { readRevision } from '../server/backend.js'
import { validRun, createRunList } from '../server/playthroughs.js'

test('tracker summaries share only revision-bound award counts, cap concurrent reads and retry failures', async () => {
  const rows = Array.from({ length: 19 }, (_, i) => ({ id: i ? 'run' + i : 'main', revision: 0 }))
  let reads = 0,
    active = 0,
    peak = 0,
    fail = false
  const list = createRunList((items) => [items.earned.status], new Set(['one']), {
    call: async (name) => {
      assert.equal(name, 'runs')
      return structuredClone(rows)
    },
    readSave: async (_request, id = 'main') => {
      reads++
      peak = Math.max(peak, ++active)
      await new Promise((resolve) => setImmediate(resolve))
      active--
      if (fail) throw Error('offline')
      const { revision } = rows.find((row) => row.id === id)
      const items = {
        earned: { status: id + '/' + revision },
        private: { status: 'hidden' },
        'ctx-platform': { status: 'one' },
      }
      return { items, revision }
    },
  })
  assert.deepEqual(await list(false), rows)
  assert.equal(reads, 0)
  const [first, second] = await Promise.all([list(true), list(true)])
  assert.deepEqual(first, second)
  assert.equal(reads, rows.length)
  assert.ok(peak > 1 && peak <= 4)
  assert.deepEqual(
    first.map((r) => r.id),
    rows.map((r) => r.id),
  )
  assert.deepEqual(first[0], { ...rows[0], platform: 'one', awards: ['main/0'] })
  assert.doesNotMatch(JSON.stringify(first), /hidden/)
  rows[5].revision++
  fail = true
  await assert.rejects(list(true), /offline/)
  fail = false
  assert.deepEqual((await list(true))[5].awards, ['run5/1'])
  assert.equal(reads, rows.length + 2)
  assert.deepEqual(await list(false), rows)
})

const empty = { revision: 0, items: {}, versions: {}, rules: 'current-rules-v3' }
const storage = () => {
  const memory = {}
  Object.defineProperties(memory, {
    getItem: { value: (k) => memory[k] ?? null },
    setItem: { value: (k, v) => (memory[k] = v) },
    removeItem: { value: (k) => delete memory[k] },
  })
  return memory
}
const make = (cache, request, extra = {}) =>
  createStore({
    key: 'test',
    request,
    storage: cache,
    createId: () => 'receipt-12345678',
    rules: empty.rules,
    now: () => 1000,
    ...extra,
  })
const settle = () => new Promise((resolve) => setImmediate(resolve))
test('opening checks the current save before rendering and leaves queued writes for the mounted tab', async () => {
  const cache = storage()
  const cached = { ...empty, revision: 1, items: { a: { status: 'done', at: 1 } } }
  const calls = []
  Object.assign(globalThis, { document: new EventTarget(), window: new EventTarget() })
  try {
    for (const outcome of ['restored', 'offline', 'missing']) {
      cache.setItem('test-last', JSON.stringify(cached))
      const box = make(cache, async (method, _, since) => {
        calls.push([method, since])
        if (outcome === 'offline') throw Error('offline')
        if (outcome === 'missing') return { missing: true }
        return { ...empty, revision: 1 }
      })
      await box.preload()
      const stop = box.start()
      try {
        await settle()
        assert.deepEqual(calls.splice(0), [['GET', null]])
        const view = box.snapshot()
        assert.equal(view.unavailable, outcome === 'missing')
        assert.equal(view.error, outcome === 'offline')
        if (!view.unavailable) assert.deepEqual(view.items, outcome === 'offline' ? cached.items : {})
      } finally {
        stop()
      }
    }
    cache.setItem('test-last', JSON.stringify(empty))
    const queued = make(cache, async () => {
      throw Error('offline')
    })
    const id = queued.apply({ a: 'done' }, { expected: { a: null } })
    await settle()
    const retry = make(cache, async (method, edit) => {
      calls.push([method, edit.request])
      return { ...cached, versions: { a: id } }
    })
    await retry.preload()
    assert.deepEqual(calls, [])
    const stop = retry.start()
    try {
      await settle()
      assert.deepEqual(calls, [['PATCH', id]])
      assert.equal(retry.snapshot().waiting, 0)
    } finally {
      stop()
    }
  } finally {
    delete globalThis.window
    delete globalThis.document
  }
})
test('first load failure is unavailable, a cached outage is readable and recovery keeps a pending request', async () => {
  const cache = storage()
  const down = async () => {
    throw Error('offline')
  }
  const first = make(cache, down)
  await first.sync()
  assert.equal(first.snapshot().unavailable, true)
  assert.equal(first.apply({ a: 'done' }, { expected: { a: null } }), null)
  const live = make(cache, async () => empty)
  await live.sync()
  const stale = make(cache, down)
  await stale.sync()
  assert.equal(stale.snapshot().unavailable, false)
  const id = stale.apply({ a: 'done' }, { expected: { a: null } })
  await settle()
  assert.equal(stale.versions().a, id)
  const resumed = make(cache, async (method, edit) => {
    assert.equal(method, 'PATCH')
    assert.equal(edit.request, id)
    assert.equal(edit.at, 1000)
    assert.equal(edit.rules, empty.rules)
    return { ...empty, revision: 1, items: { a: { status: 'done', at: 1000 } }, versions: { a: id } }
  })
  await resumed.sync()
  assert.equal(resumed.snapshot().waiting, 0)
  assert.equal(resumed.latest().a.at, 1000)
})
test('a rule update stops the queue, reload re-reviews, then commits the original receipt once', async () => {
  const cache = storage(),
    next = { ...empty, rules: 'updated-rules-v4' }
  const first = make(cache, async (method) =>
    method === 'GET' ? empty : { ...next, conflict: true, outdated: true },
  )
  await first.sync()
  first.apply({ a: 'done' }, { expected: { a: null } })
  await settle()
  assert.equal(first.snapshot().outdated, true)
  assert.equal(first.snapshot().waiting, 1)
  let applied = 0
  const reopened = make(
    cache,
    async (_, edit) => {
      if (edit.rules !== next.rules) return { ...next, conflict: true, outdated: true }
      applied++
      assert.equal(edit.request, 'receipt-12345678')
      return { ...next, revision: 1, items: { a: { status: 'done', at: 1000 } } }
    },
    { rules: next.rules },
  )
  await reopened.sync()
  assert.equal(reopened.snapshot().conflict.revised, true)
  reopened.resolveConflict({ changes: { a: 'done' }, expected: { a: null } })
  await settle()
  assert.equal(reopened.snapshot().waiting, 0)
  assert.equal(applied, 1)
})
test('partial review filters timestamps and retains unblocked fields', async () => {
  const cache = storage()
  let applied = 0
  const s = make(cache, async (_, edit) => {
    if (!edit) return empty
    if (edit.changes.a) return { ...empty, conflict: true, blocked: ['a'] }
    assert.deepEqual(edit.times, { b: 25 })
    assert.deepEqual(edit.versions, { b: null })
    applied++
    return { ...empty, revision: 1, items: { b: { status: 'done', at: 25 } } }
  })
  await s.sync()
  s.apply({ a: 'later', b: 'done' }, { expected: { a: null, b: null }, times: { a: 12, b: 25 } })
  await settle()
  s.resolveConflict({ changes: { b: 'done' }, expected: { b: null } })
  await settle()
  assert.equal(applied, 1)
})
test('equal values, recreated deletes and restored times cannot fool Undo', () => {
  const v = { status: 'done', at: 1900 },
    entries = [
      ['a', null, v],
      ['b', v, null],
    ]
  assert.deepEqual(undoable(entries, { a: v }, { a: 'later', b: 'later' }, 'first'), [])
  assert.equal(stillCurrent(entries[1], {}, { b: 'later' }, 'first'), false)
  assert.equal(stillCurrent(entries[0], { a: v }, { a: 'later' }, 'first'), false)
  assert.equal(stillCurrent(entries[0], { a: v }, { a: 'first' }, 'first'), true)
  assert.deepEqual(versionsFor({ a: 'done', b: null }, { a: 'later', b: 'later', x: 'other' }), {
    a: 'later',
    b: 'later',
  })
})
test('run scope leaves original URLs and keys intact and isolates forks', () => {
  const id = '9'.repeat(32)
  assert.equal(scopeKey('base', 'main'), 'base')
  assert.equal(runURL('/api/save?view=direct', id), '/api/save?view=direct&run=' + id)
  assert.notEqual(scopeKey('base', id), scopeKey('base', 'main'))
  const draft = { player: 'P', mode: 'branch', name: 'Second save', id, parent: 'main', parentRevision: 5 }
  assert.ok(validRun(draft))
  for (const invalid of [
    { id: 'main' },
    { name: '   ' },
    { parentRevision: -1 },
    { mode: 'unknown' },
    { player: 'a\n' },
  ])
    assert.ok(!validRun({ ...draft, ...invalid }))
})
test('recovery keeps existing completions, ignores exact matches and makes replacements explicit', () => {
  const before = { a: 'done', b: 'later', c: 'done', d: 'old' }
  const incoming = { a: 'pin', b: 'done', c: 'done', d: 'new', e: 'done' }
  const diff = compareBackup(before, incoming)
  assert.equal(diff.identical, 1)
  assert.deepEqual(selectedChanges(before, diff.rows, diff.selected).changes, { b: 'done', e: 'done' })
  assert.deepEqual(selectedChanges(before, diff.rows, new Set(['a', 'd'])).changes, { d: 'new' })
  assert.deepEqual(backupTimes({ times: { b: 99 } }, incoming), { b: 99 })
  for (const times of [{ x: 1 }, null, [], { b: -1 }]) assert.throws(() => backupTimes({ times }, incoming))
})
test('a fresh History head keeps the second page, including the exact row under a finger', () => {
  const shown = Array.from({ length: 33 }, (_, i) => ({ revision: 32 - i }))
  const events = Array.from({ length: 30 }, (_, i) => ({ revision: 33 - i }))
  const refreshed = timelinePage(shown, { events, more: true })
  assert.equal(refreshed.length, 34)
  assert.equal(refreshed[31], shown[30])
  assert.deepEqual(
    refreshed.map((row) => row.revision),
    [33, ...shown.map((row) => row.revision)],
  )
})

function historyRange(head, last, more = last > 0) {
  const events = Array.from({ length: head - last + 1 }, (_, i) => ({
    revision: head - i,
    time: 100 + head - i,
  }))
  return { events, more }
}
const historyView = (head, last) => ({
  rows: historyRange(head, last).events,
  more: last > 0,
  newer: 0,
  revision: head,
})

test('a delayed head cannot cancel Load older or reopen an exhausted cursor', async () => {
  const pending = { before: 3 }
  const seen = []
  const page = async (before) => {
    seen.push(before)
    return before == null ? historyRange(33, 4) : historyRange(2, 0)
  }
  const view = await readTimeline(historyView(32, 3), 33, pending, page)
  assert.deepEqual(view, historyView(33, 0))
  assert.deepEqual(seen, [undefined, 3])
  assert.deepEqual(await readTimeline(view, 33, null, page), view)
  assert.deepEqual(seen, [undefined, 3, undefined])
  assert.deepEqual(await readTimeline(view, 34, null, () => historyRange(34, 5)), historyView(34, 0))
})

test('a busy journal keeps the current window until an explicit jump across a gap', async () => {
  const current = historyView(32, 3)
  const recent = () => historyRange(86, 57)
  const waiting = await readTimeline(current, 86, null, recent)
  assert.deepEqual(waiting, { ...current, newer: 54, revision: 86 })
  const expanded = await readTimeline(waiting, 86, { before: 3 }, (before) => {
    assert.equal(before, 3)
    return historyRange(2, 0)
  })
  assert.deepEqual(expanded, { ...historyView(32, 0), newer: 54, revision: 86 })
  const jumped = await readTimeline(expanded, 86, { latest: true }, recent)
  assert.deepEqual(jumped, historyView(86, 57))
  const adjacent = await readTimeline(current, 62, null, () => historyRange(62, 33))
  assert.deepEqual(adjacent, historyView(62, 3))
})

test('failed or broken pages leave the previous window intact and retryable', async () => {
  const current = historyView(32, 3)
  for (const page of [
    null,
    { events: [], more: true },
    historyRange(1, 0),
    { events: [{ revision: 2 }, { revision: 0 }], more: false },
  ]) {
    await assert.rejects(
      readTimeline(current, 32, { before: 3 }, () => page),
      /Incomplete history/,
    )
    assert.deepEqual(current, historyView(32, 3))
  }
  const retried = await readTimeline(current, 32, { before: 3 }, () => historyRange(2, 0))
  assert.deepEqual(retried, historyView(32, 0))
  assert.deepEqual(await readTimeline(retried, 0, null, () => historyRange(0, 0)), historyView(0, 0))
  const replacement = historyRange(32, 3)
  replacement.events[0].time++
  const replaced = await readTimeline(retried, 32, null, () => replacement)
  assert.deepEqual(replaced.rows, replacement.events)
  assert.equal(replaced.more, true)
})

test('history pagination deduplicates, old versions replay in both directions in bounded pages', async () => {
  const first = [{ revision: 5 }, { revision: 4 }]
  const page = { events: [{ revision: 4 }, { revision: 3 }] }
  assert.deepEqual(
    timelinePage(first, page).map((e) => e.revision),
    [5, 4, 3],
  )
  for (const target of [1, 49, 50, 51, 75, 100, 3499, 3500]) {
    const anchor = Math.round(target / 50) * 50
    let calls = 0
    const result = await readRevision(target, undefined, async (name, args) => {
      calls++
      if (name === 'anchor') return { revision: anchor, items: JSON.stringify({ a: { at: anchor } }) }
      return Array.from({ length: args.count }, (_, i) => {
        const k = args.forward ? args.cursor + i + 1 : args.cursor - i
        return JSON.stringify({ entries: [['a', { at: k - 1 }, { at: k }]] })
      })
    })
    assert.equal(result.items.a.at, target)
    assert.ok(calls <= 2)
  }
  await assert.rejects(
    readRevision(2, undefined, async (n) => (n === 'anchor' ? { revision: 0, items: '{}' } : [])),
    /Incomplete/,
  )
})

test('an invalid recovered queue with no cached save loads the database before offering a review', async () => {
  const cache = storage()
  cache.setItem(
    'test-edit-receipt-12345678',
    JSON.stringify({
      request: 'receipt-12345678',
      rules: empty.rules,
      changes: { retired: 'done' },
      expected: { retired: null },
      versions: { retired: null },
      at: 1000,
    }),
  )
  const methods = []
  const live = { ...empty, revision: 5, items: { other: { status: 'done', at: 600 } } }
  const s = make(cache, async (method) => {
    methods.push(method)
    return method === 'GET' ? live : { conflict: true, invalid: true }
  })
  await s.sync()
  assert.deepEqual(methods, ['GET', 'PATCH'])
  assert.equal(s.snapshot().loading, false)
  assert.equal(s.snapshot().revision, 5)
  assert.equal(s.snapshot().conflict.invalid, true)
  assert.deepEqual(s.latest(), live.items)
})
test('a request queued during an idle read is sent even when the response is unchanged', async () => {
  const cache = storage()
  let unblock,
    calls = 0
  const s = make(cache, async (method, edit) => {
    if (!calls++) return empty
    if (method === 'GET')
      return await new Promise((resolve) => {
        unblock = resolve
      })
    return {
      ...empty,
      revision: 1,
      items: { q: { status: 'done', at: 1000 } },
      versions: { q: edit.request },
    }
  })
  await s.sync()
  const pending = s.sync()
  const id = s.apply({ q: 'done' }, { expected: { q: null } })
  unblock(null)
  await pending
  assert.equal(s.snapshot().waiting, 0)
  assert.equal(s.versions().q, id)
})

import { requestedRun } from '../src/scope.js'
test('a broken or ambiguous run link is quarantined and never falls back to the original save', () => {
  const saved = '6'.repeat(32)
  assert.equal(requestedRun('', saved), saved)
  assert.equal(requestedRun('', ''), 'main')
  assert.equal(requestedRun('?run=main', saved), 'main')
  for (const query of ['?run=', '?run=%20', '?run=main&run=' + saved, '?run=bad'])
    assert.equal(requestedRun(query, saved), 'invalid')
})
test('a missing playthrough stops writes even when an older copy was cached', async () => {
  const cache = storage()
  const live = make(cache, async () => empty)
  await live.sync()
  const offline = make(cache, async () => ({ missing: true }))
  await offline.sync()
  assert.equal(offline.snapshot().missing, true)
  assert.equal(offline.snapshot().unavailable, true)
  assert.equal(offline.apply({ a: 'done' }, { expected: { a: null } }), null)
})

test('retired fields never enter the live projection while a queue is reconciled under new rules', async () => {
  const cache = storage()
  const prior = { ...empty, rules: 'old-rules-001' }
  cache.setItem('test-last', JSON.stringify(prior))
  const edit = {
    request: 'receipt-12345678',
    at: 900,
    changes: { a: 'done', gone: 'done' },
    expected: { a: null, gone: null },
    versions: { a: null, gone: null },
    rules: prior.rules,
  }
  cache.setItem('test-edit-' + edit.request, JSON.stringify(edit))
  const s = make(
    cache,
    async (method, body) => {
      if (method === 'GET') return empty
      if (body.rules === prior.rules) return { ...empty, conflict: true, outdated: true }
      assert.deepEqual(body.changes, { a: 'done' })
      return {
        ...empty,
        revision: 1,
        items: { a: { at: 900, status: 'done' } },
        versions: { a: edit.request },
      }
    },
    { supported: (_, id) => id !== 'gone' },
  )
  assert.deepEqual(s.latest(), {})
  await s.sync()
  const c = s.snapshot().conflict
  assert.deepEqual(c.unsupported, ['gone'])
  assert.equal(c.invalid, false)
  assert.deepEqual(s.exportQueue().edits[0], edit)
  s.resolveConflict({ changes: { a: 'done' }, expected: { a: null } })
  await settle()
  assert.equal(s.snapshot().waiting, 0)
  assert.equal(s.latest().a.at, 900)
})

test('undo version checks survive an old rules response or a legacy queue even when values match', async () => {
  for (const old of [true, false]) {
    const cache = storage()
    cache.setItem('test-last', JSON.stringify(empty))
    const edit = {
      request: 'receipt-12345678',
      kind: 'undo',
      at: 900,
      changes: { a: 'todo', b: 'todo' },
      expected: { a: 'done', b: 'done' },
      ...(old ? {} : { versions: { a: 'original-0001', b: 'original-0001' }, rules: 'prior-rules-001' }),
    }
    cache.setItem('test-edit-' + edit.request, JSON.stringify(edit))
    const live = {
      ...empty,
      revision: 5,
      items: { a: { status: 'done', at: 70 }, b: { status: 'done', at: 60 } },
      versions: { a: 'rechecked-002', b: 'original-0001' },
    }
    const s = make(cache, async (method) =>
      method === 'GET' ? live : { ...live, conflict: true, outdated: true },
    )
    await s.sync()
    assert.deepEqual(s.snapshot().conflict.stale, old ? ['a', 'b'] : ['a'])
    assert.deepEqual(s.latest(), live.items)
  }
})

test('a mismatched guide must never flash queued data or apply a new edit before review', async () => {
  const cache = storage()
  cache.setItem('test-last', JSON.stringify(empty))
  const old = {
    request: 'receipt-12345678',
    at: 900,
    changes: { a: 'done' },
    expected: { a: null },
    rules: 'earlier-version',
    versions: { a: null },
  }
  cache.setItem('test-edit-' + old.request, JSON.stringify(old))
  const s = make(cache, async () => {
    throw Error('offline')
  })
  assert.equal(s.latest().a, undefined)
  await s.sync()
  assert.equal(s.snapshot().waiting, 1)
  assert.equal(s.apply({ b: 'done' }, { expected: { b: null } }), null)
  assert.deepEqual(s.exportQueue().edits, [old])
})

test('an already open tab keeps its original playthrough across a reload', async () => {
  const { activeRun } = await import('../src/scope.js')
  const start = new URL('http://localhost:4173/?view=recent#journey')
  const cache = storage()
  const history = {
    state: { scroll: 123 },
    replaceState(state, title, href) {
      assert.deepEqual(state, this.state)
      start.href = new URL(href, start).href
    },
  }
  const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.assign(globalThis, { location: start, history })
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: cache })
  try {
    assert.equal(activeRun('test'), 'main')
    cache.setItem('test-active', '9'.repeat(32))
    assert.equal(activeRun('test'), 'main')
    assert.equal(start.searchParams.get('run'), 'main')
    assert.equal(start.searchParams.get('view'), 'recent')
    assert.equal(start.hash, '#journey')
    start.search = '?invalid=1'
    assert.equal(activeRun('test'), '9'.repeat(32))
    assert.equal(start.searchParams.get('run'), '9'.repeat(32))
    start.search = '?run=bad'
    assert.equal(activeRun('test'), 'invalid')
    assert.equal(start.search, '?run=bad')
  } finally {
    delete globalThis.location
    if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor)
    else delete globalThis.localStorage
    delete globalThis.history
  }
})

test('a removal in a second tab beats a failed or conflicting in-flight request, without dropping later edits', async () => {
  const w = new EventTarget()
  Object.assign(globalThis, { document: new EventTarget(), window: w })
  try {
    for (const result of ['error', 'conflict', 'success']) {
      const cache = storage()
      cache.setItem('test-last', JSON.stringify(empty))
      let finish
      const sent = []
      let i = 0
      const box = make(
        cache,
        async (method, edit) => {
          if (method !== 'PATCH') return empty
          const id = Object.keys(edit.changes)[0]
          sent.push(id)
          if (id === 'a' && sent.length === 1) {
            await new Promise((resolve) => {
              finish = resolve
            })
            if (result === 'error') throw Error('offline')
            if (result === 'conflict') return { ...empty, conflict: true }
          }
          return { ...empty, revision: sent.length, items: { [id]: { status: 'done' } } }
        },
        { createId: () => 'receipt-remove-' + ++i },
      )
      const stop = box.start()
      try {
        await settle()
        const receipt = box.apply({ a: 'done' }, { expected: { a: null } })
        box.apply({ b: 'done' }, { expected: { b: null } })
        const key = 'test-edit-' + receipt
        cache.removeItem(key)
        w.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: null }))
        finish()
        await settle()
        await box.sync()
        assert.equal(box.snapshot().conflict, null, result)
        assert.equal(box.snapshot().waiting, 0, result)
        assert.deepEqual(sent, ['a', 'b'], result)
      } finally {
        stop()
      }
    }
  } finally {
    delete globalThis.window
    delete globalThis.document
  }
})

test('restoring or importing an older guide keeps retired entries intact while reviewing the rest', async () => {
  const { splitRecovery, readRecovery } = await import('../src/recovery.js')
  const { restoreChanges } = await import('../server/events.js')
  const { validEdit, profileOptions, allowedIds, merge } = await import('../server/store.js')
  const { readFileSync } = await import('node:fs')
  const g = JSON.parse(readFileSync(example('guide')))
  const field = 'ctx-platform',
    replacement = g.platforms?.[0].id || 'ps5'
  const id = g.steps[0].id,
    live = merge({}, { retired: 'done', [id]: 'done', [field]: 'old-platform' }, 10)
  const before = restoreChanges(live, {})
  const { changes, skipped } = splitRecovery(g, before, live)
  assert.deepEqual(changes, { [id]: 'todo' })
  assert.deepEqual(skipped.sort(), [field, 'retired'].sort())
  assert.equal(merge(live, changes, 20).retired.status, 'done')
  const full = {
    format: 'example',
    items: { retired: 'done', [id]: 'done', [field]: 'old-platform' },
    times: { retired: 20, [id]: 5 },
  }
  const compared = readRecovery(g, full, 'example')
  assert.deepEqual(compared.items, { [id]: 'done' })
  assert.deepEqual(compared.times, { [id]: 5 })
  assert.deepEqual(compared.skipped.sort(), [field, 'retired'].sort())
  for (const bad of [
    { ...full, format: 'other' },
    { ...full, items: { [id]: 'todo' } },
    { ...full, items: JSON.parse('{"__proto__":"done"}') },
    { ...full, times: { other: 5 } },
    { ...full, times: { retired: -5 } },
  ])
    assert.throws(() => readRecovery(g, bad, 'example'))
  const guarded = {
    request: 'guard-recovery-001',
    changes: { [field]: replacement },
    expected: { [field]: 'old-platform' },
    versions: { [field]: null },
  }
  assert.equal(validEdit(guarded, allowedIds(g), profileOptions(g)), true)
  assert.equal(
    validEdit({ ...guarded, changes: { [field]: 'old-platform' } }, allowedIds(g), profileOptions(g)),
    false,
  )
})

test('account summaries require the same confirmed platform and player', async () => {
  const { accountRuns } = await import('../src/scope.js')
  const current = { id: 'main', player: 'A', platform: null },
    other = { ...current, id: 'b' }
  const first = { ...current, id: 'c', platform: 'steam' },
    second = { ...other, id: 'd', platform: 'steam' }
  const rows = [
    first,
    other,
    current,
    second,
    { ...first, id: 'e', player: 'B' },
    { ...first, id: 'f', platform: 'ps5' },
  ]
  assert.deepEqual(accountRuns(rows, current), [current])
  assert.deepEqual(accountRuns(rows, other), [other])
  assert.deepEqual(accountRuns(rows, first), [first, second])
  assert.deepEqual(accountRuns(rows, null), [])
})

test('a mixed quick Undo only sends supported values and their original timestamps', async () => {
  const { readFileSync } = await import('node:fs')
  const { undoPatch } = await import('../src/recovery.js')
  const { validChangeSet, allowedIds, profileOptions, merge } = await import('../server/store.js')
  const guide = JSON.parse(readFileSync(example('guide')))
  const id = guide.steps[0].id
  const current = merge({}, { [id]: 'done', 'ctx-platform': guide.platforms?.[0].id || 'ps5' }, 100)
  const entries = [
    [id, { status: 'pin', at: 12 }, current[id]],
    ['ctx-platform', { status: 'retired-target', at: 13 }, current['ctx-platform']],
  ]
  const { changes, times, skipped } = undoPatch(guide, entries, 100, current)
  assert.deepEqual(
    { changes, times, skipped },
    { changes: { [id]: 'pin' }, times: { [id]: 12 }, skipped: ['ctx-platform'] },
  )
  assert.ok(
    validChangeSet(
      { request: 'reverse-receipt', kind: 'undo', changes, times },
      allowedIds(guide),
      profileOptions(guide),
    ),
  )
  assert.deepEqual(undoPatch(guide, entries.slice(1), 100, current), {
    changes: {},
    times: {},
    skipped: ['ctx-platform'],
  })
})

const transferred = (request = 'lost-receipt-101', changes = { a: 'done' }, extra = {}) => ({
  request,
  at: 613,
  order: 614,
  rules: empty.rules,
  kind: 'change',
  changes,
  expected: { a: null },
  versions: { a: null },
  ...extra,
})
const transfer = (...edits) => ({ key: 'test', rules: empty.rules, edits })
test('a transferred file is inspected without writes, skips received taps and rechecks every other edit', async () => {
  const seen = transferred('saved-counter-123', { 'tries:boss': '+1' }, { expected: {}, versions: {} })
  const pending = transferred(
    'lost-receipt-102',
    { a: 'done' },
    { confirmed: { gained: ['forged'] }, evil: 1 },
  )
  const sent = []
  const cache = storage()
  const live = { ...empty, revision: 2, items: { 'tries:boss': { status: '1', at: 610 } } }
  const s = make(cache, async (method, edit, since, receipt) => {
    if (method === 'GET') {
      if (!receipt) return live
      assert.equal(since, null)
      sent.push(receipt)
      return { ...live, received: receipt === seen.request }
    }
    sent.push(edit)
    return { ...live, revision: 3, items: { ...live.items, a: { status: 'done', at: edit.at } } }
  })
  await s.sync()
  const file = transfer(seen, pending)
  assert.ok(s.recover(file))
  assert.equal(s.recover(file), false)
  await settle()
  assert.deepEqual(sent, [seen.request, pending.request])
  assert.equal(s.snapshot().conflict.fromFile, true)
  assert.equal(s.snapshot().checking, false)
  assert.deepEqual(s.latest(), live.items)
  assert.equal(cache.getItem('test-edit-' + pending.request), null)
  assert.ok(!s.snapshot().conflict.edit.confirmed)
  assert.ok(!s.snapshot().conflict.edit.evil)
  assert.equal(s.snapshot().recovery.received, 1)
  assert.equal(s.apply({ a: 'done' }, { expected: { a: null } }), null)
  s.resolveConflict({ changes: { a: 'done' }, expected: { a: null }, confirmed: { gained: [] } })
  await settle()
  assert.equal(sent.length, 3)
  assert.equal(sent[2].at, 613)
  assert.equal(sent[2].request, pending.request)
  assert.deepEqual(sent[2].confirmed, { gained: [] })
  assert.equal(s.snapshot().waiting, 0)
  assert.equal(s.snapshot().recovery.applied, 1)
  assert.equal(s.latest()['tries:boss'].status, '1')
  assert.equal(s.latest().a.at, 613)
})
test('transfer rejects wrong saves, duplicate receipts, empty or malformed files before any edit', async () => {
  const s = make(storage(), async () => empty)
  await s.sync()
  const e = transferred()
  for (const file of [
    undefined,
    {},
    transfer(),
    { ...transfer(e), key: 'another-run' },
    { ...transfer(e), format: 'progress' },
    transfer(e, e),
    transfer({ ...e, request: '?' }),
    transfer({ ...e, changes: {} }),
    transfer({ ...e, expected: [] }),
    transfer({ ...e, times: { other: 10 } }),
    transfer({ ...e, at: -1 }),
    transfer({ ...e, changes: JSON.parse('{"__proto__":"done"}') }),
    transfer({ ...e, kind: 'unknown' }),
    transfer({ ...e, versions: { a: 'invalid' } }),
  ]) {
    assert.equal(s.recover(file), false)
    assert.equal(s.snapshot().waiting, 0)
  }
  s.apply({ a: 'done' }, { expected: { a: null } })
  assert.equal(s.recover(transfer(e)), false)
  await settle()
})
test('recovery covers retired fields and stale undo, supports stopping without discarding another tab’s work', async () => {
  const cache = storage()
  const s = make(
    cache,
    async (method) => {
      assert.equal(method, 'GET')
      return { ...empty, received: false, versions: { a: 'a-later-write-121' } }
    },
    { supported: (_, id) => id !== 'gone' },
  )
  await s.sync()
  const e = transferred(
    'older-version-434',
    { a: 'todo', gone: 'done' },
    {
      kind: 'undo',
      rules: 'a-legacy-version',
      expected: { a: 'done', gone: null },
      versions: { a: 'an-old-write-131', gone: null },
    },
  )
  const other = transferred()
  assert.ok(s.recover(transfer(e, other)))
  await settle()
  assert.deepEqual(s.snapshot().conflict.stale, ['a'])
  assert.deepEqual(s.snapshot().conflict.unsupported, ['gone'])
  s.resolveConflict(null)
  await settle()
  assert.equal(s.snapshot().recovery.skipped, 1)
  assert.equal(s.snapshot().conflict.edit.request, other.request)
  s.endRecovery()
  assert.equal(s.snapshot().waiting, 0)
  assert.equal(s.snapshot().conflict, null)
  cache.setItem('test-edit-' + other.request, JSON.stringify(other))
  assert.equal(s.recover(transfer(other)), false)
  assert.equal(JSON.parse(cache.getItem('test-edit-' + other.request)).request, other.request)
})
test('lost connection during receipt lookup makes no optimistic writes and protects the remaining file', async () => {
  let online = true
  const s = make(storage(), async (method) => {
    assert.equal(method, 'GET')
    if (!online) throw Error('offline')
    return { ...empty, received: false }
  })
  await s.sync()
  const file = transfer(transferred())
  online = false
  assert.ok(s.recover(file))
  await settle()
  assert.ok(s.snapshot().error)
  assert.deepEqual(s.latest(), {})
  assert.equal(s.exportQueue().edits.length, 1)
  online = true
  await s.sync()
  assert.ok(s.snapshot().conflict.fromFile)
  assert.equal(s.snapshot().error, false)
  s.resolveConflict(null)
  await settle()
  assert.equal(s.snapshot().waiting, 0)
})

test('stale deletions and reductions are opt-in while disjoint and commutative updates remain selected', async () => {
  const { keepNewer } = await import('../src/recovery.js')
  const direct = {
    a: { status: 'done' },
    n: { status: '8' },
    p: { status: 'done' },
    x: { status: 'later' },
    'tries:boss': { status: '3' },
  }
  const versions = { a: 'current-value-1', n: 'current-value-2', p: 'current-value-3', x: 'current-value-4' }
  const edit = {
    changes: { a: 'todo', n: '4', p: 'later', x: 'todo', 'tries:boss': '-1' },
    expected: { a: 'done', n: '5', p: null, x: 'later' },
    versions: { p: null, a: 'earlier-value-1', x: versions.x },
  }
  const defaults = keepNewer({ edit }, direct, versions, {
    compare: (id, a, b) => (id === 'n' ? Math.sign(Number(b) - Number(a)) : 0),
  })
  assert.deepEqual([...defaults], ['a', 'n', 'p'])
})
test('historical copy is explicit, limited to a specific source and cannot bypass latest-copy checks', () => {
  const row = {
    id: '9'.repeat(32),
    mode: 'branch',
    name: 'Version 0',
    player: 'A',
    parent: 'main',
    parentRevision: 0,
    fromHistory: true,
  }
  assert.ok(validRun(row))
  for (const invalid of [
    { parent: undefined, parentRevision: undefined },
    { fromHistory: 'true' },
    { fromHistory: 1 },
    { parentRevision: 4.3 },
    { parentRevision: undefined },
    { parent: row.id },
  ])
    assert.equal(validRun({ ...row, ...invalid }), false)
})

test('a draft waits for its own safe copy across failed writes, retries, review and discard', async () => {
  for (const result of ['commit', 'persist', 'discard']) {
    let count = 0,
      online = false,
      quota = false
    const cache = storage()
    const store = make(
      {
        getItem: cache.getItem,
        removeItem: cache.removeItem,
        setItem(k, v) {
          if (!quota && k.includes('-edit-')) throw Error('full')
          cache.setItem(k, v)
        },
      },
      async (method, edit) => {
        if (method === 'GET') return empty
        if (!online) throw Error('offline')
        if (result !== 'commit') return { ...empty, conflict: true }
        return {
          ...empty,
          revision: 1,
          items: { a: { status: 'done', at: 1000 } },
          versions: { a: edit.request },
        }
      },
      { createId: () => 'recoverable-draft-' + ++count },
    )
    await store.sync()
    const safe = []
    const first = store.apply({ a: 'done' }, { expected: { a: null } })
    store.whenSafe(first, () => safe.push('first'))
    await settle()
    quota = true
    const second = store.apply({ b: 'done' }, { expected: { b: null } })
    store.whenSafe(second, () => safe.push('second'))
    await settle()
    assert.deepEqual(safe, ['second'])
    online = true
    await store.sync()
    if (result !== 'commit') {
      assert.deepEqual(safe, ['second'])
      store.resolveConflict(result === 'discard' ? null : { changes: { a: 'done' }, expected: { a: null } })
    }
    await settle()
    assert.deepEqual(safe, ['second', 'first'])
    store.whenSafe(first, () => safe.push('safe already'))
    await store.sync()
    assert.deepEqual(safe, ['second', 'first', 'safe already'])
  }
})

test('only unsaved memory-only requests guard a tab close, including a revised conflict', async () => {
  const w = new EventTarget()
  Object.assign(globalThis, { document: new EventTarget(), window: w })
  const leaving = () => !w.dispatchEvent(new Event('beforeunload', { cancelable: true }))
  let quota = 'last',
    reply = 'offline'
  const data = storage()
  const cache = new Proxy(
    {},
    {
      get(_, key) {
        if (key === 'setItem')
          return (k, v) => {
            if (k.includes(quota)) throw Error('storage full')
            data.setItem(k, v)
          }
        return data[key]
      },
    },
  )
  let i = 0
  const store = make(
    cache,
    async (method, edit) => {
      if (method === 'GET') return empty
      if (reply === 'offline') throw Error('offline')
      if (reply === 'conflict') return { ...empty, conflict: true }
      return {
        ...empty,
        revision: 1,
        items: { x: { status: 'done', at: 1000 } },
        versions: { x: edit.request },
      }
    },
    { createId: () => 'receipt-pressure-' + ++i },
  )
  const stop = store.start()
  try {
    await settle()
    assert.equal(leaving(), false)
    store.apply({ a: 'done' }, { expected: { a: null } })
    await settle()
    // The big cache failed but this small edit really did persist.
    assert.equal(leaving(), false)
    quota = '-edit-'
    store.apply({ b: 'done' }, { expected: { b: null } })
    await settle()
    assert.equal(leaving(), true)
    assert.equal(store.snapshot().atRisk, 1)
    assert.equal(store.exportQueue().edits.length, 2)
    reply = 'conflict'
    await store.sync()
    store.resolveConflict({ changes: { a: 'done' }, expected: { a: null } })
    await settle()
    assert.equal(store.snapshot().atRisk, 2)
    assert.equal(leaving(), true)
    store.resolveConflict(null)
    await settle()
    assert.equal(store.snapshot().atRisk, 1)
    reply = 'ok'
    store.resolveConflict({ changes: { b: 'done' }, expected: { b: null } })
    await settle()
    assert.equal(store.snapshot().atRisk, 0)
    assert.equal(leaving(), false)
    reply = 'offline'
    store.apply({ x: 'done' }, { expected: { x: null } })
    await settle()
    assert.equal(leaving(), true)
  } finally {
    stop()
    delete globalThis.window
    delete globalThis.document
  }
  assert.equal(leaving(), false)
})

test('pending replacements keep contested settings, a newer absence and higher disputed counts until explicitly selected', async () => {
  const { keepNewer } = await import('../src/recovery.js')
  const current = {
    note: { status: 'from phone' },
    balance: { status: '900' },
    uses: { status: '11' },
    ledger: { status: [{ started: 8 }] },
  }
  const versions = {
    note: 'write-current',
    balance: 'write-changed',
    deleted: 'write-removal',
    uses: 'write-log',
    ledger: 'write-new-row',
  }
  const edit = {
    changes: {
      note: 'from console',
      balance: '700',
      deleted: 'done',
      new: 'done',
      uses: '12',
      ledger: [{ started: 9 }],
    },
    expected: { note: 'older', balance: '900', deleted: null, new: null, uses: '10', ledger: null },
    versions: {
      note: 'write-base',
      balance: 'write-older',
      deleted: null,
      new: null,
      uses: 'write-base-uses',
      ledger: null,
    },
  }
  assert.deepEqual(
    [...keepNewer({ edit }, current, versions, { journal: 'ledger' })],
    ['note', 'balance', 'deleted', 'uses'],
  )
  assert.ok(
    keepNewer({ edit: { ...edit, kind: 'restore' } }, current, versions, { journal: 'ledger' }).has('ledger'),
  )
})

test('entry lookup searches safe labels only, handles accents, tombstones and multi-field revisions', async () => {
  const { historyMatches } = await import('../src/scope.js')
  const labels = {
    a: 'Svípdagr',
    b: 'Last note',
    c: 'Gold · Training',
    d: 'Gold',
    secret: 'Covered entry',
    internal: '',
  }
  const versions = {
    a: 'first-version',
    b: 'next-version',
    c: 'next-version',
    d: 'next-version',
    secret: 'private-value',
    internal: 'last-version',
  }
  const find = (query) => historyMatches(versions, (id) => labels[id], query).map((r) => r.id)
  assert.deepEqual(find(' SVIPDAGR '), ['a'])
  assert.deepEqual(find('Gold'), ['d', 'c'])
  assert.deepEqual(find('training gold'), ['c'])
  assert.deepEqual(find('last'), ['b'])
  for (const q of ['private-value', 'secret', 'last-version', ' ']) assert.deepEqual(find(q), [])
})

test('history folds Latin accents and keeps meaningful kana marks', async () => {
  const { historyMatches } = await import('../src/scope.js')
  const labels = { a: 'は', b: 'ば', c: 'Café' }
  const find = (q) => historyMatches({ a: 1, b: 2, c: 3 }, (id) => labels[id], q).map((r) => r.id)
  assert.deepEqual(find('は'), ['a'])
  assert.deepEqual(find('ば'.normalize('NFD')), ['b'])
  assert.deepEqual(find('ぱ'), [])
  assert.deepEqual(find('ＣＡＦＥ'), ['c'])
})

test('an empty acknowledgement pauses delivery and receipt lookup without retrying in a loop', async () => {
  for (const staged of [true, false]) {
    let attempts = 0
    const s = make(storage(), async (method, edit, since, receipt) => {
      if (!edit && !receipt) return empty
      if (++attempts > 1) throw Error('would loop')
      return null
    })
    await s.sync()
    if (staged) assert.ok(s.recover(transfer(transferred())))
    else s.apply({ a: 'done' }, { expected: { a: null } })
    await settle()
    assert.equal(s.snapshot().error, true)
    assert.equal(s.snapshot().waiting, 1)
    assert.equal(attempts, 1)
  }
})

test('a scoped journal index reads details only for batches and never exports their values', async () => {
  const { entryIndex } = await import('../server/playthroughs.js')
  const time = Date.now()
  const timeline = [
    { revision: 41, count: 1, first: 'cleared' },
    { revision: 40, count: 1, first: 'second' },
    { revision: 39, count: 2, first: 'first' },
    { revision: 38, count: 1, first: 'original', kind: 'migration' },
  ]
  const details = []
  const query = async (name, args) => {
    assert.equal(args.run, 'case-1')
    if (name === 'health') return 41
    if (name === 'timeline') {
      const rows = timeline.filter((row) => row.revision < args.before)
      return { events: rows.slice(0, 2), more: rows.length > 2 }
    }
    assert.equal(name, 'entry')
    details.push(args.revision)
    return JSON.stringify({
      entries: [
        ['first', null, { status: 'private-text', at: time }],
        ['second', null, null],
      ],
    })
  }
  assert.deepEqual(await entryIndex('case-1', query), { cleared: 41, second: 40, first: 39, original: 38 })
  assert.deepEqual(details, [39])
  assert.equal(await entryIndex('missing', async () => -1), null)
  const broken = (target, value) => (key, args) => (key === target ? value : query(key, args))
  await assert.rejects(entryIndex('case-1', broken('entry', null)), /Missing journal detail/)
  await assert.rejects(
    entryIndex('case-1', broken('timeline', { events: [timeline[1]] })),
    /Incomplete journal/,
  )
  await assert.rejects(
    entryIndex('case-1', broken('timeline', { events: [], more: true })),
    /Incomplete journal/,
  )
  await assert.rejects(
    entryIndex('case-1', broken('timeline', { events: timeline.slice(0, 2), more: false })),
    /Incomplete journal/,
  )
  assert.deepEqual(
    await entryIndex('case-1', (key) => (key === 'health' ? 0 : { events: [], more: false })),
    {},
  )
})

test('search combines current receipts with earlier revisions without inferring a write or permitting a stale reversal', async () => {
  const { historyMatches } = await import('../src/scope.js')
  const { historyCurrent } = await import('../src/recovery.js')
  const earlier = { gone: 5, x: 9, note: 0 }
  const versions = { x: 'after-receipts' }
  const matches = historyMatches(versions, (id) => 'Entry ' + id, 'Entry', earlier)
  assert.equal(matches.length, 3)
  assert.equal(matches.find((r) => r.id === 'gone').revision, 5)
  assert.equal(matches.find((r) => r.id === 'x').request, 'after-receipts')
  assert.equal(matches.find((r) => r.id === 'note').revision, 0)
  const row = ['gone', { status: 'done', at: 7 }, null]
  const log = { revision: 5, kind: 'change' }
  assert.ok(historyCurrent(row, log, {}, versions, earlier))
  assert.ok(!historyCurrent(row, log, {}, versions, null))
  assert.ok(!historyCurrent(row, log, {}, versions, { ...earlier, gone: 7 }))
  assert.ok(!historyCurrent(row, log, { gone: { status: 'done' } }, versions, earlier))
  assert.ok(!historyCurrent(row, log, {}, { ...versions, gone: 'newest-version' }, earlier))
  assert.ok(!historyCurrent(row, { ...log, kind: 'migration' }, {}, versions, earlier))
  assert.ok(historyCurrent(row, { ...log, request: 'current' }, {}, { gone: 'current' }, null))
})
