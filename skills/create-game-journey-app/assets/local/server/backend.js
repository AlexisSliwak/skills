import { readQuery } from './paged-reads.js'

export function call(name, args = {}, write = false) {
  return write ? invoke(name, args, true) : readQuery(invoke, name, args)
}

// The browser never receives the backend URL, deploy key or a generic proxy.
async function invoke(name, args, write = false) {
  const base = process.env.BACKEND_URL
  if (base !== 'http://backend:3210') throw new Error('Expected the local Docker backend')
  const body = JSON.stringify({ path: 'journey:' + name, args, format: 'json' })
  const signal = AbortSignal.timeout(10000)
  // A rapid undo after a large import can exhaust the local write budget.
  // Keep the original receipt and revision so a retry cannot apply twice.
  const backoff = [350, 950, 1800]
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(base + '/api/' + (write ? 'mutation' : 'query'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal,
    })
    if (!res.ok) {
      await res.body?.cancel()
      if (res.status !== 429 || attempt >= backoff.length)
        throw new Error('Local Convex ' + name + ' failed (' + res.status + ')')
      await new Promise((resolve) => setTimeout(resolve, backoff[attempt]))
      continue
    }
    const msg = await res.json()
    if (msg.status !== 'success') throw new Error('Local Convex ' + name + ' failed')
    return msg.value
  }
}
export function dataFor(run) {
  return {
    call: (name, args, write) => call(name, { ...args, run }, write),
    readSave: (request) => readSave(request, run),
  }
}
export async function readSave(request, run) {
  const result = await call('current', { request, run })
  if (!result) throw Object.assign(Error('Unknown playthrough'), { status: 404 })
  const { revision, items, received, legacy, versions } = result
  return { revision, items: JSON.parse(items), versions: JSON.parse(versions || '{}'), received, legacy }
}
export async function historyEntry(revision, run) {
  const body = await call('entry', { revision, run })
  return body ? JSON.parse(body) : null
}

import { versionConflicts, observedAt } from './changes.js'
import { examine, kinds, matches } from './events.js'
import { resolveProgress } from './progress.js'

import { checkInverse } from './journal.js'

export async function applyEdit(catalog, submitted, io = { readSave, call }) {
  for (let attempt = 0; attempt < 12; attempt++) {
    const current = await io.readSave(submitted.request)
    if (current.received) return current
    if (catalog.rulesVersion && submitted.rules !== catalog.rulesVersion)
      return { ...current, conflict: true, outdated: true }
    const edit = submitted
    const at = observedAt(edit.at, Date.now())
    const proposal = examine(catalog, current.items, edit.changes, at, edit.kind === 'review', edit.times)
    // A stale client cannot hide a proven check with a pin or deferral.
    const { proofs } = resolveProgress(catalog, current.items)
    const blocked = Object.keys(edit.changes).filter(
      (id) =>
        proofs[id] &&
        ['pin', 'later'].includes(edit.changes[id]) &&
        !['restore', 'undo', 'import'].includes(edit.kind),
    )
    if (blocked.length) return { ...current, conflict: true, blocked }
    const stale = versionConflicts(edit, current.versions)
    if (stale.length || !matches(edit, proposal)) return { ...current, conflict: true, stale }
    const { entries, effects, next } = proposal
    if (edit.kind === 'undo') {
      const mismatched = await checkInverse(edit, entries, current, io.call)
      if (mismatched.length) return { ...current, conflict: true, stale: mismatched }
    }
    const versions = { ...current.versions }
    for (const [id] of entries) versions[id] = edit.request
    const result = await io.call(
      'commit',
      {
        request: edit.request,
        base: current.revision,
        versions: JSON.stringify(versions),
        items: JSON.stringify(next),
        kind: kinds.includes(edit.kind) ? edit.kind : 'change',
        log: JSON.stringify({
          entries,
          effects,
          rules: catalog.rulesVersion || 'local',
          request: edit.request,
          at,
        }),
      },
      true,
    )
    if (result === 'unchanged') return current
    if (result === 'applied')
      return {
        revision: current.revision + 1,
        items: next,
        versions,
        legacy: current.legacy,
        applied: { request: edit.request, at, entries },
      }
    if (result === 'duplicate') return io.readSave(edit.request)
  }
  throw Error('Busy save. Will retry using the same receipt.')
}

// Periodic immutable snapshots bound work for new revisions. Older installations
// can still replay their original journal, with bounded pages and no backfill.
export async function readRevision(revision, run, query = call) {
  const anchor = await query('anchor', { run, revision })
  if (!anchor) return null
  const items = JSON.parse(anchor.items)
  let cursor = anchor.revision
  const forward = cursor < revision
  while (cursor !== revision) {
    const distance = Math.abs(revision - cursor)
    const events = await query('eventPage', { run, cursor, forward, count: Math.min(distance, 50) })
    if (!events?.length || events.length > distance) throw Error('Incomplete history')
    for (const log of events) {
      for (const [id, before, after] of JSON.parse(log).entries) {
        const value = forward ? after : before
        if (value == null) delete items[id]
        else items[id] = value
      }
      cursor += forward ? 1 : -1
    }
  }
  return { revision, items }
}
