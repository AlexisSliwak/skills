import { test } from 'node:test'
import assert from 'node:assert/strict'
import { call, readRevision, readSave } from '../server/backend.js'

test('a throttled write retries the same request and revision without replaying validation failures', async () => {
  const previous = process.env.BACKEND_URL
  const fetcher = globalThis.fetch
  process.env.BACKEND_URL = 'http://backend:3210'
  const bodies = []
  let failure = 429
  try {
    globalThis.fetch = async (url, options) => {
      assert.equal(url, 'http://backend:3210/api/mutation')
      bodies.push(options.body)
      if (bodies.length === 2) return new Response(JSON.stringify({ status: 'success', value: 'duplicate' }))
      return new Response(null, { status: failure })
    }
    const edit = { base: 17, request: 'same-receipt-id' }
    assert.equal(await call('commit', edit, true), 'duplicate')
    assert.deepEqual(bodies, [bodies[0], bodies[0]])
    assert.deepEqual(JSON.parse(bodies[0]).args, edit)
    failure = 400
    await assert.rejects(call('commit', edit, true), /400/)
    assert.equal(bodies.length, 3)
    failure = 429
    await assert.rejects(call('commit', edit, true), /429/)
    assert.equal(bodies.length, 7)
  } finally {
    globalThis.fetch = fetcher
    if (previous === undefined) delete process.env.BACKEND_URL
    else process.env.BACKEND_URL = previous
  }
})

// Exercise the transport itself. No test can reach the player's backend.
function backend(t, answer) {
  const previous = process.env.BACKEND_URL
  process.env.BACKEND_URL = 'http://backend:3210'
  t.after(() => {
    if (previous === undefined) delete process.env.BACKEND_URL
    else process.env.BACKEND_URL = previous
  })
  t.mock.method(globalThis, 'fetch', async (url, { body }) => {
    assert.equal(url, 'http://backend:3210/api/query')
    const { path, args } = JSON.parse(body)
    assert.equal(args.run, 'second')
    const value = answer(path.slice('journey:'.length), args)
    return Response.json({ status: 'success', value })
  })
}
const fragment = (text, next = 2) => ({ text, next })

test('a new revision during a multi-part save discards both old evidence and old write stamps', async (t) => {
  let attempt = 0
  const seen = []
  backend(t, (name, args) => {
    if (name === 'current') {
      assert.equal(args.paged, true)
      assert.equal(args.request, 'receipt')
      attempt++
      return {
        revision: attempt,
        received: attempt === 2,
        legacy: false,
        items: fragment('{"note":"旅' + attempt),
        versions: fragment('{"note":"v' + attempt),
      }
    }
    assert.equal(name, 'readMore')
    assert.equal(args.revision, attempt)
    assert.equal(args.position, 2)
    seen.push(args.source)
    if (attempt === 1 && args.source === 'versions') return { advanced: true }
    return '🧭"}'
  })
  assert.deepEqual(await readSave('receipt', 'second'), {
    revision: 2,
    items: { note: '旅2🧭' },
    versions: { note: 'v2🧭' },
    received: true,
    legacy: false,
  })
  assert.deepEqual(seen, ['live', 'versions', 'live', 'versions'])
})

test('a read cannot spin on a busy save or accept missing and stalled journal fragments', async (t) => {
  let attempts = 0
  backend(t, (name, { revision }) => {
    if (name === 'current') {
      assert.ok(++attempts <= 3)
      return { revision: 10, items: fragment('{'), versions: '{}' }
    }
    if (name === 'entry') return fragment('{')
    return revision === 10 ? { advanced: true } : revision === 20 ? null : fragment('}')
  })
  await assert.rejects(readSave(undefined, 'second'), /changed/i)
  assert.equal(attempts, 3)
  for (const revision of [20, 30]) {
    await assert.rejects(call('entry', { revision, run: 'second' }), /incomplete/i)
  }
})

test('a receipt sharing the revision of a large edit cannot claim its event', async (t) => {
  const event = { revision: 5 }
  backend(t, (name, args) => {
    if (name === 'byChange') return { event, text: fragment('{"request":"') }
    assert.equal(name, 'readMore')
    assert.equal(args.source, 'event')
    assert.equal(args.revision, event.revision)
    return args.position === 2 ? fragment('original', 4) : '"}'
  })
  assert.equal(await call('byChange', { request: 'noop', run: 'second' }), null)
  assert.deepEqual(await call('byChange', { request: 'original', run: 'second' }), {
    event,
    text: '{"request":"original"}',
  })
})

test('reconstruction uses the correct event revisions in both directions after a moving anchor', async (t) => {
  let anchors = 0
  const reads = []
  backend(t, (name, args) => {
    if (name === 'anchor') {
      anchors++
      const live = anchors !== 2
      return { revision: live ? 8 : 3, source: live ? 'live' : 'checkpoint', items: fragment('{"a":') }
    }
    if (name === 'eventPage') {
      const small = '{"entries":[["a",4,5]]}'
      return args.forward ? [small, fragment('{"entries":')] : [fragment('{"entries":'), small]
    }
    assert.equal(name, 'readMore')
    reads.push([args.source, args.revision])
    if (anchors === 1) return { advanced: true }
    if (args.source === 'event') return '[["a",5,6]]}'
    return '0}'
  })
  assert.deepEqual(await readRevision(5, 'second'), { revision: 5, items: { a: 6 } })
  assert.deepEqual(await readRevision(6, 'second'), { revision: 6, items: { a: 4 } })
  assert.deepEqual(reads, [
    ['live', 8],
    ['checkpoint', 3],
    ['event', 5],
    ['live', 8],
    ['event', 8],
  ])
})

test('ordinary values, missing entries and metadata need only one request each', async (t) => {
  let requests = 0
  backend(t, (name, args) => {
    requests++
    if (name === 'timeline') {
      assert.equal(args.paged, undefined)
      return { events: [] }
    }
    return args.revision ? '{}' : null
  })
  assert.equal(await call('entry', { revision: 1, run: 'second' }), '{}')
  assert.equal(await call('entry', { revision: 0, run: 'second' }), null)
  assert.deepEqual(await call('timeline', { run: 'second' }), { events: [] })
  assert.equal(requests, 3)
})
