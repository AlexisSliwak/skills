import { allowedIds, profileOptions, validChangeSet } from '../server/store.js'
import { compensate } from '../server/events.js'
import { commutes, onlyFields, same, stillCurrent } from '../server/changes.js'

// Compare observations, not truthiness. Counters only advance when the
// game's adapter classifies them as cumulative. A balance can go down.
export function compareBackup(current, incoming, policy = {}) {
  const rows = []
  let identical = 0
  function add(id, before, after, session) {
    if (same(before, after)) {
      identical++
      return
    }
    const key = session == null ? id : 'record:' + session
    const direction = policy.compare?.(id, before, after)
    const higher = after === 'done' || direction === 1
    const protectedValue = before === 'done' || direction === -1
    const kind = before == null ? 'new' : protectedValue ? 'protected' : higher ? 'advance' : 'different'
    rows.push({ id, key, kind, session, before, after })
  }
  for (const [id, after] of Object.entries(incoming)) {
    const before = current[id]
    if (policy.journal === id) {
      const existing = new Map((before ?? []).map((s) => [s.started, s]))
      for (const record of after) add(id, existing.get(record.started), record, record.started)
    } else add(id, before, after)
  }
  return {
    rows,
    identical,
    selected: new Set(rows.filter((row) => ['new', 'advance'].includes(row.kind)).map((row) => row.key)),
  }
}

export function selectedChanges(current, rows, selected, policy = {}) {
  const changes = {}
  let history
  for (const row of rows) {
    if (!selected.has(row.key) || row.kind === 'protected') continue
    if (row.session != null) {
      history ??= new Map((current[row.id] || []).map((item) => [item.started, item]))
      history.set(row.session, row.after)
    } else changes[row.id] = row.after
  }
  if (history && history.size > policy.limit) return { overflow: history.size - policy.limit, changes: {} }
  if (history) changes[policy.journal] = [...history.values()].sort((a, b) => b.started - a.started)
  return { changes, overflow: 0 }
}
export function backupTimes(bundle, items) {
  if (bundle.times === undefined) return {}
  if (!bundle.times || typeof bundle.times !== 'object' || Array.isArray(bundle.times))
    throw Error('Invalid dates')
  const result = {}
  for (const [k, t] of Object.entries(bundle.times)) {
    if (!Object.hasOwn(items, k) || !Number.isSafeInteger(t) || t < 0 || t > 8640000000000000)
      throw Error('Invalid date')
    result[k] = Math.min(t, Date.now())
  }
  return result
}

// A snapshot can cross a guide update. Neither an unknown target nor a
// missing record in an old snapshot authorizes deleting a retired field.
export function splitRecovery(guide, requested, current = {}) {
  const allowed = allowedIds(guide),
    profile = profileOptions(guide)
  const supported = (id, status) =>
    validChangeSet({ request: 'snapshot-check', changes: { [id]: status } }, allowed, profile)
  const changes = {},
    skipped = []
  for (const [id, status] of Object.entries(requested)) {
    if (!id || id.length > 512 || Object.hasOwn(Object.prototype, id) || /[\u0000-\u001f]/.test(id))
      throw Error('Invalid field name')
    if (!supported(id, status) || (current[id] && !supported(id, current[id].status))) skipped.push(id)
    else changes[id] = status
  }
  return { changes, skipped }
}

// Toast Undo and History must filter the inverse as carefully as a
// restore. A supported edit may have replaced a now-retired observation.
export function undoPatch(guide, entries, at, current) {
  const inverse = compensate(entries, at)
  const { changes, skipped } = splitRecovery(guide, inverse.changes, current)
  return { changes, skipped, times: onlyFields(inverse.times, changes) }
}

export function readRecovery(guide, bundle, format, allowed = () => true, current = {}) {
  const values = bundle?.items
  if (bundle?.format !== format || !values || typeof values !== 'object' || Array.isArray(values))
    throw Error('Invalid backup')
  // Validate dates against the complete file before discarding any legacy keys.
  const times = backupTimes(bundle, values)
  for (const status of Object.values(values))
    if (status == null || ['todo', '+1', '-1'].includes(status)) throw Error('Invalid backup observation')
  const { changes, skipped } = splitRecovery(guide, values, current)
  const items = Object.fromEntries(Object.entries(changes).filter(([id]) => allowed(id)))
  for (const id of Object.keys(changes)) if (!allowed(id)) skipped.push(id)
  return { items, times: onlyFields(times, items), skipped }
}

// Earlier journal rows lack field receipts. A value alone cannot prove
// recency, particularly for a deletion. Require the exact latest address.
export function historyCurrent(entry, event, items, versions, earlier) {
  if (!event || ['migration', 'start', 'fork', 'review'].includes(event.kind)) return false
  if (!event.request && (!Number.isSafeInteger(event.revision) || earlier?.[entry[0]] !== event.revision))
    return false
  return stillCurrent(entry, items, versions, event.request)
}

// A missing or cycled write stamp counts as a change. File recovery and
// upgraded catalogs can reach review before the server reports stale fields.
export function changedSince(edit, id, items, versions) {
  return (
    !Object.hasOwn(edit.expected || {}, id) ||
    !Object.hasOwn(edit.versions || {}, id) ||
    !same(edit.expected[id], items[id]?.status ?? null) ||
    edit.versions[id] !== (versions[id] ?? null)
  )
}
export function keepNewer(conflict, items, versions, policy = {}) {
  const off = new Set()
  if (!conflict) return off
  const { edit } = conflict
  for (const [id, value] of Object.entries(edit.changes)) {
    // Merge ledgers per record. A restore replaces the whole ledger instead.
    if (id === policy.journal && !['restore', 'undo'].includes(edit.kind)) continue
    if (commutes(id, value) || !changedSince(edit, id, items, versions)) continue
    const live = items[id]
    const desired = value === 'todo' ? null : value
    if (same(live?.status ?? null, desired) && (edit.times?.[id] == null || live?.at === edit.times[id]))
      continue
    // Legacy files may lack guards. A never-written field is still safe to add.
    // A deletion has a write identity, even though the field is now absent.
    if (live || versions[id] != null || edit.expected?.[id] != null || edit.versions?.[id] != null)
      off.add(id)
  }
  return off
}
