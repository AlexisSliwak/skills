import { merge } from '../server/store.js'
import {
  onlyFields,
  versionsFor,
  same,
  commutes,
  observedAt,
  receiptId,
  validUndoSource,
} from '../server/changes.js'
import { randomId } from './scope.js'
import { kinds } from '../server/events.js'

const format = 'journey-pending-v1'
const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const field = (id) =>
  id && id.length <= 512 && !Object.hasOwn(Object.prototype, id) && !/[\u0000-\u001f]/.test(id)
const timestamp = (value) => Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000
const badFile = () => {
  throw Error('Choose a valid pending changes file. Your save is unchanged.')
}

// Old downloads have no format tag. A file carries intentions only. Never
// accept its approvals, cached effects, derived facts or internal flags.
export function pendingFile(bundle, key, now = Date.now()) {
  if (
    !record(bundle) ||
    (bundle.format !== undefined && bundle.format !== format) ||
    !receiptId(bundle.rules) ||
    !Array.isArray(bundle.edits) ||
    !bundle.edits.length
  )
    badFile()
  if (bundle.key !== key)
    throw Error('Open the original game and playthrough to recover these changes. Your save is unchanged.')
  const seen = new Set()
  return bundle.edits.map((raw, i) => {
    if (!record(raw)) badFile()
    const { request, changes, expected, versions, times, kind = 'change', rules, at } = raw
    if (
      !receiptId(request) ||
      seen.has(request) ||
      (rules !== undefined && !receiptId(rules)) ||
      !record(changes) ||
      !Object.keys(changes).length ||
      Object.keys(changes).some((id) => !field(id)) ||
      !kinds.includes(kind) ||
      !timestamp(at)
    )
      badFile()
    const { undoSource } = raw
    if (undoSource !== undefined && (kind !== 'undo' || !validUndoSource(undoSource))) badFile()
    seen.add(request)
    for (const map of [expected, versions, times]) {
      if (map !== undefined && (!record(map) || Object.keys(map).some((id) => !Object.hasOwn(changes, id))))
        badFile()
    }
    if (
      versions !== undefined &&
      (Object.values(versions).some((v) => v !== null && !receiptId(v)) ||
        Object.keys(changes).some(
          (id) =>
            !commutes(id, changes[id]) &&
            (!Object.hasOwn(versions, id) || !Object.hasOwn(expected || {}, id)),
        ))
    )
      badFile()
    if (
      times !== undefined &&
      (!['undo', 'import', 'restore'].includes(kind) || !Object.values(times).every(timestamp))
    )
      badFile()
    const observed = observedAt(at, now)
    return {
      request,
      changes,
      kind: kind === 'review' ? 'change' : kind,
      ...(undoSource && { undoSource }),
      at: observed,
      order: now + i,
      expected,
      versions,
      rules,
      times: times && Object.fromEntries(Object.entries(times).map(([id, t]) => [id, observedAt(t, now)])),
    }
  })
}

// One outbox per playthrough, one key per intent. A second tab can acknowledge
// an edit, but cannot roll back a newer value merely because it looks identical.
export function createStore({
  key,
  rules,
  request,
  storage,
  createId = randomId,
  now = Date.now,
  supported = () => true,
}) {
  const staged = new Set()
  // A large cached snapshot can fail even when every edit fits. Only warn
  // about a tab closing when the current version of an edit has no copy.
  const volatile = new Set()
  let recovery = null
  const listeners = new Set(),
    prefix = key + '-edit-',
    savedKey = key + '-last'
  let persistent = true,
    checked = false,
    failed = false,
    conflict = null,
    busy = false,
    refreshNeeded = false
  // Undo needs the actual event after a clock clamp or concurrent merge.
  // Keep only the latest acknowledged edit, outside the persistent snapshot.
  let lastApplied
  let committed = null,
    edits = [],
    view,
    outdated = false,
    missing = false
  function write(k, v) {
    try {
      if (v == null) storage.removeItem(k)
      else storage.setItem(k, JSON.stringify(v))
      return true
    } catch {
      persistent = false
      return false
    }
  }
  function storeEdit(edit) {
    if (write(prefix + edit.request, edit)) volatile.delete(edit.request)
    else volatile.add(edit.request)
  }
  function removeEdit(edit) {
    write(prefix + edit.request, null)
    volatile.delete(edit.request)
  }
  function read(k) {
    try {
      return JSON.parse(storage.getItem(k))
    } catch {
      persistent = false
      return null
    }
  }
  committed = read(savedKey)
  if (!committed?.items || !Number.isSafeInteger(committed.revision)) committed = null
  try {
    edits = Object.keys(storage)
      .filter((k) => k.startsWith(prefix))
      .map(read)
      .filter((e) => e?.request && e?.changes)
      .sort((a, b) => (a.order ?? a.at) - (b.order ?? b.at))
  } catch {
    persistent = false
  }
  // Never project an unreviewed change through a different catalog. Keep the
  // original payload intact for export, even when only a subset is still valid.
  const unreviewed = new Set(
    edits.filter(
      (e) => e.rules !== rules || !e.versions || Object.keys(e.changes).some((id) => !supported(e, id)),
    ),
  )
  function emit() {
    let items = committed?.items || {}
    const versions = { ...committed?.versions }
    const checking = !conflict && edits.some((e) => unreviewed.has(e))
    if (!conflict && !outdated && !checking)
      for (const edit of edits) {
        const next = merge(items, edit.changes, edit.at, edit.times)
        for (const id of Object.keys(edit.changes))
          if (!same(items[id], next[id])) versions[id] = edit.request
        items = next
      }
    view = {
      items,
      versions,
      legacy: !!committed?.legacy,
      revision: committed?.revision || 0,
      conflict,
      recovery,
      staged: staged.size,
      waiting: edits.length,
      atRisk: volatile.size,
      error: failed,
      loading: (!committed || checking) && !failed && !outdated,
      checking,
      missing,
      unavailable: missing || ((!committed || checking) && failed),
      persistent,
      outdated,
    }
    listeners.forEach((fn) => fn())
  }
  function apply(changes, meta) {
    if (staged.size || conflict || outdated || missing || !committed || view.checking) return null
    recovery = null
    const at = meta.at ?? now()
    const edit = {
      request: createId(),
      changes,
      ...meta,
      rules,
      at,
      order: Math.max(at, (edits.at(-1)?.order ?? edits.at(-1)?.at ?? 0) + 1),
      versions: meta.versions ?? versionsFor(meta.expected, view.versions),
    }
    edits.push(edit)
    storeEdit(edit)
    emit()
    sync()
    return edit.request
  }
  // A transferred file stays in memory. Only an explicitly approved edit
  // enters durable retry storage. Reopening the file checks receipts again.
  function recover(bundle) {
    if (edits.length || !committed || failed || outdated || missing) return false
    let incoming
    try {
      incoming = pendingFile(bundle, key, now())
      if (storage && Object.keys(storage).some((k) => k.startsWith(prefix))) return false
    } catch {
      return false
    }
    recovery = { total: incoming.length, received: 0, applied: 0, skipped: 0 }
    edits = incoming
    for (const edit of incoming) {
      staged.add(edit)
      unreviewed.add(edit)
    }
    emit()
    sync()
    return true
  }
  function endRecovery() {
    if (!recovery) return
    if (staged.has(conflict?.edit)) conflict = null
    edits = edits.filter((e) => !staged.has(e))
    for (const edit of staged) unreviewed.delete(edit)
    staged.clear()
    recovery = null
    emit()
    sync()
  }
  function accept(next) {
    const { items, versions, revision, legacy } = next
    if (!items || !Number.isSafeInteger(revision)) throw Error('Missing save')
    committed = { items, versions: versions || {}, revision, legacy: !!legacy, rules: next.rules }
    write(savedKey, committed)
    checked = true
  }
  async function sync() {
    if (busy || conflict || outdated) return
    busy = true
    try {
      do {
        refreshNeeded = false
        const queued = edits[0]
        // An older queue must be evaluated against a fresh snapshot, with its
        // original request id intact in case the previous response was lost.
        const fromFile = staged.has(queued)
        const legacy =
          fromFile ||
          (queued &&
            (!queued.rules || !queued.versions || (queued.rules === rules && unreviewed.has(queued))))
        const edit = !missing && committed && queued && !legacy ? queued : null
        const next = edit
          ? await request('PATCH', edit)
          : await request(
              'GET',
              undefined,
              !missing && !legacy && checked && !failed ? committed?.revision : null,
              legacy ? queued.request : undefined,
            )
        // Another tab can finish or discard the same request while it's in
        // flight. Never resurrect its conflict or remove the following edit.
        if (queued && queued !== edits[0]) continue
        // Only an idle conditional read can return an empty response.
        if (!next && queued) throw Error('Missing acknowledgement')
        if (!next) continue
        missing = !!next.missing
        if (missing) {
          emit()
          break
        }
        if (next.rules && next.rules !== rules) {
          outdated = true
          emit()
          break
        }
        if (fromFile && typeof next.received !== 'boolean') throw Error('Receipt check unavailable')
        failed = false
        if (legacy && next.received) {
          accept(next)
          if (staged.delete(queued)) recovery = { ...recovery, received: recovery.received + 1 }
          else removeEdit(queued)
          unreviewed.delete(queued)
          edits.shift()
          emit()
          continue
        }
        if (legacy || next.conflict) {
          if (!next.invalid) accept(next)
          const ids = Object.keys(queued.changes)
          const unsupported = ids.filter((id) => !supported(queued, id))
          // A response to an old rules version may precede server CAS checks.
          // Never refresh an undo's stamp unless it still names the same write.
          const stale =
            queued.kind === 'undo'
              ? ids.filter(
                  (id) =>
                    next.stale?.includes(id) ||
                    !Object.hasOwn(queued.versions || {}, id) ||
                    (queued.versions[id] === null &&
                      !unsupported.includes(id) &&
                      (!validUndoSource(queued.undoSource) ||
                        queued.undoSource.revision > committed.revision)) ||
                    queued.versions[id] !== (committed.versions?.[id] ?? null),
                )
              : next.stale
          conflict = {
            edit: queued,
            invalid: !!next.invalid || unsupported.length === ids.length,
            unsupported,
            oversized: next.oversized,
            blocked: next.blocked,
            stale,
            fromFile,
            revised: !!(next.outdated || (legacy && (!fromFile || queued.rules !== rules))),
          }
          emit()
          break
        }
        accept(next)
        if (edit) {
          lastApplied = next.applied?.request === edit.request ? next.applied : undefined
          if (recovery && !staged.has(edit)) recovery = { ...recovery, applied: recovery.applied + 1 }
          unreviewed.delete(edit)
          edits.shift()
          removeEdit(edit)
        }
        emit()
      } while (edits.length || refreshNeeded)
    } catch {
      failed = true
      emit()
    } finally {
      busy = false
    }
  }
  function resolveConflict(meta) {
    if (!conflict) return
    const edit = edits[0]
    const fromFile = staged.delete(edit)
    unreviewed.delete(edit)
    if (meta && Object.keys(meta.changes).length) {
      const times = onlyFields(edit.times, meta.changes)
      // A no-op deletion may guard a related correction. Never give it
      // the timestamp of the obsolete value the player chose to omit.
      if (edit.kind === 'undo' && times)
        for (const id of Object.keys(times)) if (meta.changes[id] === 'todo') delete times[id]
      edits[0] = {
        ...edit,
        ...meta,
        rules,
        times,
        versions: meta.versions ?? versionsFor(meta.expected, committed.versions),
      }
      storeEdit(edits[0])
    } else {
      if (fromFile) recovery = { ...recovery, skipped: recovery.skipped + 1 }
      else removeEdit(edit)
      edits.shift()
    }
    conflict = null
    emit()
    sync()
  }
  function subscribe(fn) {
    listeners.add(fn)
    return () => listeners.delete(fn)
  }
  // A smaller draft can survive a quota failure that prevents queueing
  // the whole edit. Keep that copy until this exact request is safe.
  function whenSafe(request, release) {
    if (!volatile.has(request)) return release()
    const detach = subscribe(() => {
      if (volatile.has(request)) return
      detach()
      release()
    })
  }
  // Read alongside spoiler preferences so a restored save cannot flash the
  // previous contents. A pending queue must wait for the mounted tab.
  let preloaded = false
  function preload() {
    if (edits.length) return
    preloaded = true
    return sync()
  }
  function start() {
    if (!preloaded || edits.length) sync()
    preloaded = false
    const refresh = () => {
      if (!document.hidden || edits.length) sync()
    }
    const acknowledged = (event) => {
      if (!event.key?.startsWith(prefix) || event.newValue != null) return
      const index = edits.findIndex((e) => prefix + e.request === event.key)
      if (index < 0 || staged.has(edits[index])) return
      if (recovery) recovery = { ...recovery, received: recovery.received + 1 }
      volatile.delete(edits[index].request)
      unreviewed.delete(edits[index])
      edits.splice(index, 1)
      refreshNeeded = true
      if (prefix + conflict?.edit.request === event.key) conflict = null
      checked = false
      emit()
      sync()
    }
    const protect = (event) => event.preventDefault()
    const guard = () => {
      if (volatile.size) window.addEventListener('beforeunload', protect)
      else window.removeEventListener('beforeunload', protect)
    }
    guard()
    const detach = subscribe(guard)
    const timer = setInterval(refresh, 6500)
    window.addEventListener('storage', acknowledged)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('online', sync)
    window.addEventListener('focus', refresh)
    return () => {
      clearInterval(timer)
      detach()
      window.removeEventListener('beforeunload', protect)
      window.removeEventListener('storage', acknowledged)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('online', sync)
      window.removeEventListener('focus', refresh)
    }
  }
  emit()
  return {
    snapshot: () => view,
    exportQueue: () => ({ format, key, rules, edits: [...edits] }),
    recover,
    endRecovery,
    latest: () => view.items,
    applied: (request) => (lastApplied?.request === request ? lastApplied : undefined),
    versions: () => view.versions,
    whenSafe,
    subscribe,
    apply,
    preload,
    sync,
    start,
    resolveConflict,
  }
}
