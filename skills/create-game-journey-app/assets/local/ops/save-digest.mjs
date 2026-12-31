// Private, read-only integrity check for backup and recovery. The output omits
// names, IDs, note contents, individual timestamps and achievement details.
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const args = process.argv.slice(2)
const legacy = args.includes('--legacy-single')
const port = Number(args.find((a) => /^\d+$/.test(a)) || 4173)
assert.ok(args.every((a) => /^\d+$/.test(a) || a === '--legacy-single') && port > 0 && port <= 65535)
const base = 'http://127.0.0.1:' + port + '/api/'
async function read(path, run) {
  const url = new URL(path, base)
  if (run && run !== 'main') url.searchParams.set('run', run)
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) })
  if (!res.ok) throw Error('The local tracker returned ' + res.status + ' while reading ' + url.pathname)
  return res.json()
}
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, canonical(value[k])]),
    )
  return value
}
const digest = (value) =>
  createHash('sha256')
    .update(JSON.stringify(canonical(value)))
    .digest('hex')
const message =
  'The save changed during verification. Wait for other devices to finish and repeat the comparison.'
async function list() {
  if (legacy)
    return [
      {
        id: 'main',
        mode: 'campaign',
        player: 'Player 1',
        name: 'Original playthrough',
        parent: null,
        parentRevision: null,
      },
    ]
  const rows = await read('runs')
  assert.ok(
    Array.isArray(rows) &&
      rows.some((row) => row.id === 'main') &&
      new Set(rows.map((r) => r.id)).size === rows.length,
  )
  return rows.sort((a, b) => a.id.localeCompare(b.id))
}
async function inspect({ id, revision: head, ...meta }) {
  const snapshot = await read('save?view=direct', id)
  const { items, revision, versions = {}, legacy: imported } = snapshot
  assert.ok(Number.isSafeInteger(revision) && revision >= 0 && items && typeof items === 'object')
  if (head != null) assert.ok(revision === head, message)
  const visibility = await read('visibility', id)
  const history = createHash('sha256')
  let count = 0,
    cursor = revision + 1,
    earliest
  for (;;) {
    const page = await read('history?before=' + cursor, id)
    if (!page.events.length && page.more) throw Error('Empty history page')
    for (const event of page.events) {
      if (event.revision !== cursor - 1) throw Error('Unexpected gap in History')
      cursor = event.revision
      earliest = event.kind
      const log = await read('history/' + cursor, id)
      assert.ok(Array.isArray(log.entries) && log.entries.length === event.count, 'History detail mismatch')
      history.update(digest([event, log]))
      count++
    }
    if (!page.more) break
  }
  assert.ok(cursor <= 1 || (imported && earliest === 'migration'), 'Incomplete History')
  assert.ok(digest(snapshot) === digest(await read('save?view=direct', id)), message)
  assert.ok(digest(visibility) === digest(await read('visibility', id)), message)
  return {
    scope: digest({ id, ...meta }),
    revision,
    fields: Object.keys(items).length,
    records: count,
    evidence: digest({ items, versions, imported: !!imported }),
    visibility: digest(visibility),
    history: history.digest('hex'),
  }
}
const roster = await list()
const result = []
for (const run of roster) result.push(await inspect(run))
assert.ok(digest(roster) === digest(await list()), message)
console.log(JSON.stringify(result, null, 2))
