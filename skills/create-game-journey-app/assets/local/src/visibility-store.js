import { runURL } from './scope.js'
import { spoilerPreference } from './disclosure.js'

// A choice belongs to the local tracker. It never shares the save outbox,
// timestamps or undo history. Rebase independent switches after a stale write.
export function rebase(base, wanted, latest, sent) {
  // A mode switch invalidates grants in the old mode. A stale panel change
  // is not itself a request to switch modes. Concurrent switches favour privacy.
  if (base.mode !== latest.mode) {
    const order = ['off', 'guided', 'strict']
    if (sent?.mode === latest.mode && wanted.mode !== sent.mode) return wanted
    if (wanted.mode === base.mode) return latest
    if (wanted.mode !== latest.mode)
      return order.indexOf(wanted.mode) > order.indexOf(latest.mode) ? wanted : latest
    base = { mode: latest.mode, kept: [] }
  }
  if (wanted.mode !== base.mode) return wanted
  function merge(key) {
    const prior = new Set(base[key])
    const submitted = new Set(sent?.mode === base.mode ? sent[key] : prior)
    const next = new Set(wanted[key])
    const result = new Set(latest[key])
    // Include explicit reversals even if another device edited a different key
    // between the lost response and the read. Never replay the whole snapshot.
    for (const id of new Set([...prior, ...submitted, ...next])) {
      if (!next.has(id)) result.delete(id)
      else if (!prior.has(id) || !submitted.has(id)) result.add(id)
    }
    return [...result]
  }
  const shown = merge('shown')
  return { mode: wanted.mode, kept: merge('kept'), ...(shown.length ? { shown } : {}) }
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
async function transport(body, run) {
  const response = await fetch(runURL('/api/visibility', run), {
    method: body ? 'PATCH' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(8500),
  })
  if (!response.ok && response.status !== 409) throw Error('Display settings unavailable')
  return response.json()
}

export async function createVisibilityStore({ initial, valid, request = transport, load, save }) {
  const clean = (value) => spoilerPreference(value, valid)
  const cached = load()
  let server = { revision: 0, value: clean(initial) }
  let prefs = server.value
  let sent
  if (cached && Number.isSafeInteger(cached.revision) && cached.revision >= 0) {
    server = { revision: cached.revision, value: clean(cached.value) }
    prefs = cached.pending ? clean(cached.pending) : server.value
    if (cached.sent) sent = clean(cached.sent)
  }
  let state, busy, notice
  const listeners = new Set()
  const dirty = () => !!sent || !same(prefs, server.value)
  function persist() {
    save({ ...server, ...(dirty() ? { pending: prefs } : {}), ...(sent ? { sent } : {}) })
  }
  function publish(error = false) {
    const pending = dirty()
    if (state && same(prefs, state.prefs)) {
      prefs = state.prefs
      if (state.error === error && state.pending === pending && state.notice === notice) return
    }
    state = { prefs, error, pending, notice }
    for (const fn of listeners) fn()
  }
  function receive(remote) {
    const latest = clean(remote.value ?? initial)
    const requested = dirty() && prefs.mode !== server.value.mode ? prefs.mode : null
    prefs = dirty() ? rebase(server.value, prefs, latest, sent) : latest
    if (requested && prefs.mode !== requested) {
      const retained = prefs.mode === 'strict' ? 'Strict' : 'Guided'
      notice =
        'Another device changed spoiler settings. ' +
        retained +
        ' protection stayed on. Choose your preferred mode again to change it.'
    } else if (!requested && latest.mode !== server.value.mode) notice = undefined
    const changed = !state || sent || server.revision !== remote.revision || !same(server.value, latest)
    server = { revision: remote.revision, value: latest }
    sent = undefined
    if (changed) persist()
    publish()
  }
  async function flush(read) {
    try {
      if (read || sent) receive(await request())
      for (let attempts = 0; dirty(); attempts++) {
        if (attempts >= 8) throw Error('Busy display settings')
        sent = prefs
        persist()
        receive(await request({ base: server.revision, value: sent }))
      }
      if (state?.error) publish()
    } catch {
      publish(true)
    }
  }
  function run(read = false) {
    if (!busy)
      busy = flush(read).finally(() => {
        busy = null
      })
    return busy
  }
  await run(true)
  return {
    current: () => state,
    subscribe(fn) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    change(value) {
      notice = undefined
      prefs = clean(value)
      persist()
      publish()
      return run()
    },
    refresh: () => run(true),
  }
}

export function openVisibility(key, valid, initial, run) {
  const cacheKey = key + '-visibility'
  return createVisibilityStore({
    initial,
    valid,
    request: (body) => transport(body, run),
    load() {
      try {
        return JSON.parse(localStorage.getItem(cacheKey))
      } catch {
        return null
      }
    },
    save(value) {
      try {
        localStorage.setItem(cacheKey, JSON.stringify(value))
      } catch {
        /* The database still works without browser storage. */
      }
    },
  })
}
