import { useEffect, useSyncExternalStore, useState } from 'react'
import { allowedIds, profileOptions, priorValue, validChangeSet } from '../server/store.js'
import { createStore } from './outbox.js'
import { runURL, scopeKey, activeRun, selectRun } from './scope.js'
import { openVisibility } from './visibility-store.js'
import { visibilityScope } from '../server/visibility.js'
const prefix = 'journey-starter-v1'
export const runId = activeRun(prefix)
export const apiPath = (path) => runURL(path, runId)
export const switchRun = (id) => selectRun(prefix, id)
export const version = scopeKey(prefix, runId)
let store, rules
export async function connectJourney(catalog, extraAwards) {
  rules = catalog.rulesVersion
  let storage
  try {
    storage = localStorage
  } catch {
    /* mark the outbox as memory-only */
  }
  const allowed = allowedIds(catalog)
  const profile = profileOptions(catalog)
  const supported = (edit, id) =>
    (edit.expected?.[id] == null || priorValue(id, edit.expected[id], profile)) &&
    validChangeSet(
      {
        request: edit.request,
        changes: { [id]: edit.changes[id] },
        kind: edit.kind,
        times: edit.times && Object.hasOwn(edit.times, id) ? { [id]: edit.times[id] } : undefined,
      },
      allowed,
      profile,
    )
  store = createStore({ key: version, request, storage, rules, supported })
  const fallback = stored(version + '-spoilers', stored(version + '-guard', true))
  const [visibility] = await Promise.all([
    openVisibility(version, visibilityScope(catalog, extraAwards), fallback, runId),
    store.preload(),
  ])
  return visibility
}
export function useVisibility(store) {
  const current = useSyncExternalStore(store.subscribe, store.current)
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) store.refresh()
    }
    window.addEventListener('online', refresh)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      window.removeEventListener('online', refresh)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [store])
  return current
}

export function stored(key, initial) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? initial
  } catch {
    return initial
  }
}
function put(key, val) {
  try {
    localStorage.setItem(key, JSON.stringify(val))
    return true
  } catch {
    return false
  }
}
export function usePref(key, fallback) {
  const k = version + '-' + key
  const [v, set] = useState(() => stored(k, fallback))
  useEffect(() => {
    put(k, v)
  }, [k, v])
  return [v, set]
}
async function request(method = 'GET', body, since, receipt) {
  const ctrl = new AbortController()
  const timeout = setTimeout(() => ctrl.abort(), method === 'PATCH' ? 22000 : 12000)
  try {
    const url = apiPath(
      '/api/save?view=direct&rules=' +
        rules +
        (method === 'PATCH' ? '&ack=1' : '') +
        (receipt ? '&receipt=' + receipt : since != null ? '&since=' + since : ''),
    )
    const res = await fetch(url, {
      method,
      signal: ctrl.signal,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body && JSON.stringify(body),
    })
    if (res.status === 204) return null
    if (res.status === 409) return await res.json()
    if (res.status === 404 || (method === 'GET' && res.status === 400)) return { missing: true }
    if (res.status === 400 || res.status === 413)
      return { conflict: true, invalid: true, oversized: res.status === 413 }
    if (!res.ok) throw new Error('Save failed (' + res.status + ')')
    return await res.json()
  } finally {
    clearTimeout(timeout)
  }
}
export function useSave() {
  const status = useSyncExternalStore(store.subscribe, store.snapshot)
  useEffect(() => store.start(), [])
  return {
    ...status,
    latest: store.latest,
    applied: store.applied,
    latestVersions: store.versions,
    whenSafe: store.whenSafe,
    exportQueue: store.exportQueue,
    recover: store.recover,
    endRecovery: store.endRecovery,
    apply: store.apply,
    retry: store.sync,
    resolveConflict: store.resolveConflict,
  }
}
