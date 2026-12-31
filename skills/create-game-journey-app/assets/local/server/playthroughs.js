import { journalIndex } from './journal.js'
import { call, readSave, readRevision } from './backend.js'
import { frozenSnapshot } from './events.js'
import { createHash } from 'node:crypto'
import { isIPv4 } from 'node:net'
import { readFile, readdir } from 'node:fs/promises'

export const runId = (id) => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id)
// The receiving browser may already remember a different playthrough.
export function phoneAddress(host, port = 4173, id = 'main') {
  if (!isIPv4(host) || !/^(10\.|172\.(1[6-9]|2[0-9]|3[01])\.|192\.168\.)/.test(host)) return null
  if (id !== 'main' && !runId(id)) return null
  const value = Number(port)
  if (!Number.isInteger(value) || value < 1 || value > 65535) return null
  return 'http://' + host + ':' + value + '/?run=' + id
}

const label = (s) =>
  typeof s === 'string' &&
  s.trim() === s &&
  s.length > 0 &&
  s.length <= 48 &&
  !/[\u0000-\u001f\u007f]/u.test(s)
export function validRun(input, modes) {
  return (
    input &&
    runId(input.id) &&
    label(input.name) &&
    label(input.player) &&
    (modes
      ? typeof input.mode === 'string' && Object.hasOwn(modes, input.mode)
      : ['campaign', 'replay', 'challenge', 'branch'].includes(input.mode)) &&
    (input.parent === undefined
      ? input.parentRevision === undefined && input.fromHistory === undefined
      : (input.parent === 'main' || runId(input.parent)) &&
        input.parent !== input.id &&
        (input.fromHistory === undefined || input.fromHistory === true) &&
        Number.isSafeInteger(input.parentRevision) &&
        input.parentRevision >= 0 &&
        input.parentRevision < 1e12)
  )
}

// Hash the actual deployed catalog and server modules together. A tab opened
// before a deployment can distinguish a model update from another device.
export async function ruleVersion(catalog) {
  const dir = new URL('./', import.meta.url)
  const hash = createHash('sha256').update(JSON.stringify(catalog))
  for (const file of (await readdir(dir)).filter((name) => name.endsWith('.js')).sort())
    hash.update(file).update(await readFile(new URL(file, dir)))
  return hash.digest('hex')
}
// The journal owns the timestamp. A device cannot request a different
// clock cutoff or supply a snapshot to be trusted as another run's history.
export async function revisionInfo(revision, run, query = call) {
  const { events } = await query('timeline', { run, before: revision + 1 })
  return events[0]?.revision === revision ? events[0] : null
}
export async function newRun(input) {
  const { id: run, name, mode, player, parent, parentRevision, fromHistory } = input
  let items = {}
  const existing = await call('runs')
  const duplicate = existing.find((row) => row.id === run)
  if (duplicate)
    return duplicate.player === player &&
      duplicate.mode === mode &&
      duplicate.name === name &&
      duplicate.parent === (parent ?? null) &&
      duplicate.parentRevision === (parentRevision ?? null)
      ? duplicate
      : null
  if (parent) {
    const source = existing.find((row) => row.id === parent)
    if (!source || source.player !== player || parentRevision > source.revision) return null
    const scope = parent === 'main' ? undefined : parent
    if (fromHistory) {
      const event = await revisionInfo(parentRevision, scope)
      const at = event?.observed ?? event?.time
      if (!Number.isSafeInteger(at)) return null
      const snapshot = await readRevision(parentRevision, scope)
      if (!snapshot) return null
      items = frozenSnapshot(snapshot.items, at)
    } else {
      if (source.revision !== parentRevision) return null
      const save = await readSave(undefined, scope)
      if (save.revision !== parentRevision) return null
      items = frozenSnapshot(save.items, Date.now())
    }
  }
  return call(
    'createRun',
    { run, name, mode, player, parent, parentRevision, fromHistory, items: JSON.stringify(items) },
    true,
  )
}

// Only earned identifiers cross a playthrough boundary and only for display.
// Inference, readiness, completion totals and Undo always use one run.
export function createRunList(earned, platforms, io = { call, readSave }) {
  // Cache one small projection per tracker. A new revision, including a
  // deletion, invalidates the result. Never cache the player's full save.
  const summaries = new Map()
  async function project(id) {
    const { items, revision } = await io.readSave(undefined, id === 'main' ? undefined : id)
    const platform = items['ctx-platform']?.status
    const details = { revision, platform: platforms.has(platform) ? platform : null, awards: earned(items) }
    if (platform !== undefined && !details.platform) details.earlierPlatform = true
    return details
  }
  async function enrich(row) {
    let cached = summaries.get(row.id)
    if (cached?.revision !== row.revision) {
      cached = { revision: row.revision, promise: project(row.id) }
      summaries.set(row.id, cached)
    }
    try {
      const details = await cached.promise
      cached.revision = details.revision
      Object.assign(row, details)
    } catch (error) {
      if (summaries.get(row.id) === cached) summaries.delete(row.id)
      throw error
    }
  }
  return async (summary) => {
    const rows = await io.call('runs')
    if (!summary) return rows
    // Avoid serial round trips without flooding the local backend on a cold load.
    const pending = rows.values()
    const worker = async () => {
      for (const row of pending) await enrich(row)
    }
    await Promise.all(Array.from({ length: Math.min(4, rows.length) }, worker))
    return rows
  }
}

// Older journals predate per-field receipts. Keep a read-only address
// for the latest edit, including removals. Singletons need no detail read.
export async function entryIndex(run, query = call) {
  const head = await query('health', { run })
  return journalIndex(head, (name, args) => query(name, { run, ...args }))
}
