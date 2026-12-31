// Values can cycle A → B → A. Receipts also survive deletion, so a late Undo
// cannot mistake the last write for the one it intended to reverse.
export const receiptId = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{12,80}$/.test(value)
const record = (o) => !!o && typeof o === 'object' && !Array.isArray(o)
export const commutes = (id, value) => id.startsWith('tries:') && ['+1', '-1'].includes(value)
export function versionsFor(expected, versions = {}) {
  return Object.fromEntries(Object.keys(expected).map((id) => [id, versions[id] ?? null]))
}
export const validUndoSource = (source) =>
  record(source) &&
  Object.keys(source).length === 2 &&
  Number.isSafeInteger(source.revision) &&
  source.revision > 0 &&
  source.revision < 1e12 &&
  Number.isSafeInteger(source.time) &&
  source.time >= 0 &&
  source.time <= 8640000000000000

export function guardsValid({ expected, versions, changes, at, rules, kind, undoSource }) {
  if (undoSource !== undefined && (kind !== 'undo' || !validUndoSource(undoSource))) return false
  if (at != null && (!Number.isSafeInteger(at) || at < 0 || at > 8640000000000000)) return false
  if (rules != null && !receiptId(rules)) return false
  const ids = Object.keys(changes).filter((id) => !commutes(id, changes[id]))
  if (!ids.length && expected === undefined && versions === undefined) return true
  return (
    record(expected) &&
    record(versions) &&
    [expected, versions].every(
      (fields) => Object.keys(fields).length === ids.length && ids.every((id) => Object.hasOwn(fields, id)),
    ) &&
    ids.every((id) => versions[id] === null || receiptId(versions[id]))
  )
}
export function same(a, b) {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b))
    return false
  const fields = Object.keys(a)
  return (
    fields.length === Object.keys(b).length && fields.every((k) => Object.hasOwn(b, k) && same(a[k], b[k]))
  )
}
export function versionConflicts(edit, versions) {
  return Object.keys(edit.expected || {}).filter(
    (id) => (edit.versions?.[id] ?? null) !== (versions?.[id] ?? null),
  )
}
export const observedAt = (at, now) => (Number.isSafeInteger(at) && at >= 0 ? Math.min(at, now) : now)

export function stillCurrent([id, , after], items, versions, request) {
  return same(items[id] ?? null, after) && (versions[id] ?? null) === (request ?? null)
}

// A receipt identifies a direct edit, never evidence for an inferred check.
export function undoable(entries, items, versions, receipt) {
  return entries.filter(
    ([id, , after]) => versions[id] === receipt && !!receipt && same(items[id]?.status, after?.status),
  )
}
export function onlyFields(obj, changes) {
  return obj && Object.fromEntries(Object.entries(obj).filter(([id]) => Object.hasOwn(changes, id)))
}
