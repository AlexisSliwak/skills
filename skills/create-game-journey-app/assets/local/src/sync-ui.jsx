import React, { useEffect, useState } from 'react'
import { apiPath, runId, switchRun } from './save'
import { readTimeline } from './scope'
import { findEdits, matchesLabel } from './records-view.js'
import { same } from '../server/changes.js'

export function downloadJSON(name, value) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name + '.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}
export function RecoveryStatus({ save }) {
  const summary = save.recovery
  if (!summary) return null
  if (save.staged)
    return (
      <div className="recovery-notice" role="status">
        <span>
          File · Edit {summary.total - save.staged + 1} of {summary.total}
          {summary.applied > 0 && ' · ' + summary.applied + ' saved'}
          {summary.received > 0 && ' · ' + summary.received + ' already saved'}
          {summary.skipped > 0 && ' · ' + summary.skipped + ' skipped'}
        </span>
        <button type="button" onClick={save.endRecovery}>
          Stop review
        </button>
      </div>
    )
  if (save.waiting) return null
  return (
    <div className="recovery-notice" role="status">
      <span>
        File reviewed · {summary.applied} saved · {summary.received} already saved · {summary.skipped} skipped
      </span>
      <button type="button" onClick={save.endRecovery}>
        Dismiss
      </button>
    </div>
  )
}
export function PendingNotice({ save }) {
  return (
    <>
      {!save.conflict && <RecoveryStatus save={save} />}
      {save.waiting > save.staged && (!!save.atRisk || save.error) && (
        <div className="recovery-notice" role="alert">
          <span>
            {save.atRisk
              ? 'Keep this tab open. ' +
                save.atRisk +
                (save.atRisk === 1 ? ' edit is' : ' edits are') +
                ' only in memory.'
              : 'Queued on this device · ' + (save.waiting - save.staged)}
          </span>
          <button type="button" onClick={() => downloadJSON('queued-changes', save.exportQueue())}>
            Download pending changes
          </button>
        </div>
      )}
    </>
  )
}
export function SaveGate({ save }) {
  const update = save.outdated
  return (
    <main className="save-gate" role="alert">
      <div className="eyebrow">Local tracker</div>
      <RecoveryStatus save={save} />
      <h2>{update ? 'Guide update available' : 'Save not loaded'}</h2>
      <p>
        {save.missing
          ? 'This tracker link is invalid or the save is unavailable. No changes will be sent to another tracker.'
          : update
            ? 'The rules have changed. Reload to review pending edits under the new guide.'
            : save.checking
              ? 'Reconnect to review pending edits against the current guide. Your queued changes are still here.'
              : 'There is no saved copy on this device yet. Reconnect to the local database to see your progress.'}
      </p>
      {!!save.waiting && (
        <p>
          {save.waiting} queued {save.waiting === 1 ? 'change' : 'changes'} ·{' '}
          {save.atRisk
            ? 'Download a copy before leaving this page'
            : save.staged
              ? 'Keep the original file to resume later'
              : 'Kept on this device'}
        </p>
      )}
      {save.waiting > 0 && (
        <button onClick={() => downloadJSON('queued-changes', save.exportQueue())}>
          Download pending changes
        </button>
      )}
      <button className="primary" onClick={update ? () => location.reload() : save.retry}>
        {update ? 'Reload and review' : 'Retry'}
      </button>
      {runId !== 'main' && <button onClick={() => switchRun('main')}>Open original tracker</button>}
    </main>
  )
}

// Search older journals only on demand. A run's later writes always
// have receipts, which take precedence over any historical addresses.
export function useEarlierEntries(save, selected) {
  const [requested, request] = useState(false)
  const [entries, setEntries] = useState(null)
  const [failed, fail] = useState(false)
  const [attempt, retry] = useState(0)
  const needed = !!(
    selected?.entries?.length &&
    !selected.request &&
    !['migration', 'start', 'fork', 'review'].includes(selected.kind)
  )
  const load = needed || (requested && (save.legacy || runId === 'main'))
  const loading = load && !entries && !failed
  useEffect(() => {
    if (!load || entries) return
    const ctrl = new AbortController()
    fail(false)
    fetch(apiPath('/api/history/entries'), { cache: 'no-store', signal: ctrl.signal })
      .then((r) => {
        if (!r.ok) throw Error()
        return r.json()
      })
      .then((map) => {
        if (
          !map ||
          typeof map !== 'object' ||
          Array.isArray(map) ||
          Object.values(map).some((n) => !Number.isSafeInteger(n) || n < 0)
        )
          throw Error()
        if (!ctrl.signal.aborted) setEntries(map)
      })
      .catch(() => {
        if (!ctrl.signal.aborted) fail(true)
      })
    return () => ctrl.abort()
  }, [load, entries, attempt])
  return { entries, loading, failed, retry: () => retry((n) => n + 1), begin: () => request(true) }
}

export function EarlierStatus({ earlier }) {
  if (earlier.failed)
    return (
      <small role="alert">
        Couldn’t check the older journal.{' '}
        <button className="text-btn" onClick={earlier.retry}>
          Retry older entries
        </button>
      </small>
    )
  return earlier.loading ? <small role="status">Checking older entries…</small> : null
}

// Keep the inspected version, file and selected changes when a name is hidden.
export function useRecordSearch(labelScope) {
  const [entry, set] = useState(null)
  if (entry && entry.scope !== labelScope) set(null)
  return [entry?.scope === labelScope ? entry?.text || '' : '', (text) => set({ scope: labelScope, text })]
}

export function HistoryFinder({ save, label, labelScope, onOpen, earlier, disabled = false }) {
  const [mode, setMode] = useState('name')
  const [text, change] = useRecordSearch(labelScope)
  const [state, setState] = useState('all')
  const field = React.useRef(null)
  const [limit, more] = useState(6)
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const results = save.waiting ? [] : findEdits(save, label, text, earlier.entries, state)
  const waiting = busy || disabled || !!save.waiting
  if (!save.revision && !save.legacy) return null
  async function open({ id, request, revision }) {
    if (waiting) return
    fail('')
    setBusy(true)
    try {
      async function read(path) {
        const response = await fetch(apiPath('/api/history/' + path), { cache: 'no-store' })
        if (!response.ok) throw Error()
        return response.json()
      }
      let data
      if (request) {
        data = await read('change/' + encodeURIComponent(request))
        if (data.request !== request) throw Error()
      } else {
        const [summary, entry] = await Promise.all([read(revision + '?summary=1'), read(revision)])
        if (summary.revision !== revision) throw Error()
        data = { ...entry, ...summary }
      }
      const matched = data.entries?.find(([key]) => key === id)
      if (!matched) throw Error()
      if (
        (save.latestVersions()[id] ?? null) !== (request ?? null) ||
        !same(matched[2], save.latest()[id] ?? null)
      ) {
        fail('This entry just changed. Open the latest result.')
        return
      }
      await onOpen({ ...data, match: id })
    } catch {
      fail('Couldn’t open the saved change. Check the connection and retry.')
    } finally {
      setBusy(false)
    }
  }
  if (mode === 'version')
    return (
      <div className="history-version">
        <button type="button" className="back-to-entries" onClick={() => setMode('name')}>
          ← Find an entry
        </button>
        <HistoryJump latest={save.revision} onOpen={onOpen} disabled={disabled} />
      </div>
    )
  const active = text.trim() !== '' || state !== 'all'
  function search(next, status) {
    change(next)
    setState(status)
    if (next.trim() || status !== 'all') earlier.begin()
    more(6)
    fail('')
  }
  return (
    <section className="history-finder" aria-label="Find a saved change">
      <form
        className="version-jump"
        onSubmit={(e) => {
          e.preventDefault()
          if (!earlier.loading && !earlier.failed && results.length === 1) open(results[0])
        }}
      >
        <input
          ref={field}
          type="search"
          autoComplete="off"
          aria-label="Find a saved entry"
          placeholder="Find an entry…"
          value={text}
          disabled={busy}
          onChange={(e) => search(e.target.value, state)}
        />
        <select
          aria-label="Saved entry status"
          disabled={busy}
          value={state}
          onChange={(e) => search(text, e.target.value)}
        >
          <option value="all">All entries</option>
          <option value="cleared">Cleared entries</option>
          <option value="saved">Still saved</option>
        </select>
        <button
          type="button"
          disabled={busy}
          aria-label="Find by version number"
          onClick={() => setMode('version')}
        >
          Version #
        </button>
      </form>
      {active && (
        <div className="entry-results">
          <EarlierStatus earlier={earlier} />
          <small role="status">
            {save.waiting
              ? 'Sync to open saved changes.'
              : results.length
                ? 'Latest edit per entry · ' + results.length + (results.length === 1 ? ' match' : ' matches')
                : earlier.failed || earlier.loading
                  ? null
                  : 'No matching edits. Try another visible name or status. For linked checks, look up the entry that proved them.'}
          </small>
          {results.slice(0, limit).map((row) => (
            <button
              key={row.id}
              type="button"
              className="entry-result"
              disabled={waiting}
              onClick={() => open(row)}
            >
              <span>{row.name}</span>
              <small>{!save.items[row.id] ? 'Cleared · ' : ''}Open →</small>
            </button>
          ))}
          {error && <small role="alert">{error}</small>}
          {results.length > limit && (
            <button type="button" className="more-matches" onClick={() => more(limit + 12)}>
              Show more matches
            </button>
          )}
          <button
            type="button"
            className="more-matches"
            onClick={() => {
              search('', 'all')
              field.current?.focus()
            }}
          >
            Clear search
          </button>
          <h3>Version history</h3>
        </div>
      )}
    </section>
  )
}

function HistoryJump({ latest, onOpen, disabled }) {
  const [text, change] = useState('')
  const [error, fail] = useState('')
  const [busy, setBusy] = useState(false)
  const valid = /^\d{1,12}$/.test(text) && Number(text) <= latest
  async function jump(e) {
    e.preventDefault()
    if (!valid || disabled || busy) return
    setBusy(true)
    fail('')
    try {
      const r = await fetch(apiPath('/api/history/' + Number(text) + '?summary=1'), { cache: 'no-store' })
      if (r.status === 404) {
        fail('That version isn’t in this tracker’s history.')
        return
      }
      if (!r.ok) throw Error()
      const entry = await r.json()
      if (entry.revision !== Number(text)) throw Error()
      await onOpen(entry)
    } catch {
      fail('Couldn’t open this version. Check your connection and try again.')
    } finally {
      setBusy(false)
    }
  }
  if (latest === 0) return null
  return (
    <form className="version-jump" onSubmit={jump}>
      <label>
        Version
        <input
          aria-label="Version number"
          inputMode="numeric"
          pattern="[0-9]*"
          placeholder={'Up to ' + latest}
          aria-invalid={!!text && !valid}
          value={text}
          disabled={busy}
          onChange={(e) => {
            change(e.target.value)
            fail('')
          }}
        />
      </label>
      <button type="submit" disabled={!valid || busy || disabled}>
        {busy ? 'Opening…' : 'Open version'}
      </button>
      {error && <small role="alert">{error}</small>}
      {!!text && !valid && <small role="status">Use a version number up to {latest}.</small>}
    </form>
  )
}

export function useHistoryPages(revision, visible = true) {
  const committed = React.useRef({ rows: [], more: false, newer: 0 })
  const [state, set] = useState({ ...committed.current, busy: false, error: false })
  const [request, seek] = useState(null)
  const [attempt, repeat] = useState(0)
  useEffect(() => {
    if (!visible) return
    const controller = new AbortController()
    const { signal } = controller
    const previous = committed.current
    const pending = previous.request === request ? null : request
    set((s) => ({ ...s, busy: true, error: false }))
    readTimeline(previous, revision, pending, async (before) => {
      const path = '/api/history' + (before == null ? '' : '?before=' + before)
      const response = await fetch(apiPath(path), { cache: 'no-store', signal })
      if (!response.ok) throw Error('History unavailable')
      return response.json()
    })
      .then((next) => {
        if (signal.aborted) return
        committed.current = { ...next, request }
        set({ ...next, busy: false, error: false })
      })
      .catch(() => {
        if (!signal.aborted) set((s) => ({ ...s, busy: false, error: true }))
      })
    return () => controller.abort()
  }, [request, revision, visible, attempt])
  return {
    ...state,
    load: () => seek({ before: state.rows.at(-1)?.revision }),
    latest: () => seek({ latest: true }),
    retry: () => repeat((n) => n + 1),
  }
}

const noSelections = new Set()
export function useSelections(conflict, initial = noSelections, groups = []) {
  const [selected, set] = useState(null)
  const skipped = selected?.conflict === conflict ? selected.skipped : initial
  const toggle = (id) =>
    set((old) => {
      const next = new Set(old?.conflict === conflict ? old.skipped : initial)
      const group = groups.find((keys) => keys.includes(id)) || [id]
      const skip = !next.has(id)
      for (const key of group) {
        if (skip) next.add(key)
        else next.delete(key)
      }
      return { conflict, skipped: next }
    })
  return { skipped, toggle }
}
export function conflictFields(conflict, state) {
  const { edit, blocked = [], stale = [], unsupported = [] } = conflict
  // A stale undo must never revert the later author's write, even after reload.
  return Object.keys(edit.changes).filter(
    (id) =>
      !blocked.includes(id) &&
      !unsupported.includes(id) &&
      (edit.kind !== 'undo' || (!stale.includes(id) && same(edit.expected?.[id], state[id]?.status ?? null))),
  )
}

function DisputedValues({ id, edit, current, describe, proposed, open, show }) {
  const values = [
    ...(Object.hasOwn(edit.expected || {}, id) ? [['Original', edit.expected[id]]] : []),
    ['Saved', current[id]?.status],
    ['Mine', proposed ?? edit.changes[id]],
  ]
  const hidden = values.some(([, v]) => describe(id, v, false) !== describe(id, v, true))
  return (
    <div className="disputed-values">
      {values.map(([name, v]) => (
        <small key={name}>
          <span>{name}</span>
          <span>{describe(id, v, open)}</span>
        </small>
      ))}
      {hidden && (
        <button type="button" aria-pressed={open} onClick={() => show(!open)}>
          {open ? 'Hide values' : 'Compare values'}
        </button>
      )}
    </div>
  )
}

export function ConflictOptions({
  choices,
  ids,
  label,
  disputed,
  edit,
  current,
  describe,
  replacement,
  disclosure,
  labelScope,
}) {
  const [group, filter] = useState('all')
  const [text, search] = useRecordSearch(labelScope)
  const [peek, reveal] = useState(null)
  if (!ids.length) return null
  const differences = ids.filter((id) => disputed.has(id))
  const narrowed = group !== 'all' || !!text
  const chosen = (id) => !choices.skipped.has(id)
  const selected = ids.filter(chosen).length
  const matches = matchesLabel(text)
  const visible = ids.filter(
    (id) =>
      (group === 'all' || (group === 'selected' ? chosen(id) : disputed.has(id))) &&
      (!text.trim() || matches(label(id))),
  )
  const outside = selected - visible.filter(chosen).length
  function change(next, query) {
    filter(next)
    search(query)
    reveal(null)
  }
  return (
    <fieldset className="sync-fields">
      <legend>Choose changes to apply</legend>
      <small>Unchecked entries keep the saved value. The preview updates as you choose.</small>
      {(ids.length >= 8 || narrowed) && (
        <div className="records-disputes">
          <input
            type="search"
            aria-label="Find a pending entry"
            placeholder="Find a visible name…"
            autoComplete="off"
            value={text}
            onChange={(e) => change(group, e.target.value)}
          />
          <small role="status">
            {selected} of {ids.length} selected across all entries
            {outside > 0 && ' · ' + outside + ' outside this view'}
          </small>
          <div className="records-scope-actions">
            {narrowed && (
              <button type="button" className="text-btn" onClick={() => change('all', '')}>
                Show all entries
              </button>
            )}
            {group === 'all' && differences.length > 0 && differences.length < ids.length && (
              <button type="button" className="text-btn" onClick={() => change('disputed', text)}>
                Compare disputed values ({differences.length})
              </button>
            )}
            {group === 'all' && selected > 0 && selected < ids.length && (
              <button type="button" className="text-btn" onClick={() => change('selected', text)}>
                Selected only ({selected})
              </button>
            )}
          </div>
          {narrowed && (
            <small>
              {group === 'disputed'
                ? 'Disputed entries'
                : group === 'selected'
                  ? 'Selected entries'
                  : 'Matches'}
              {' · '}
              {visible.length} shown. The preview includes all selected changes.
            </small>
          )}
        </div>
      )}
      {visible.map((id) => (
        <div key={id} className="sync-option">
          <label>
            <input type="checkbox" checked={!choices.skipped.has(id)} onChange={() => choices.toggle(id)} />
            {label(id)}
          </label>
          {disputed.has(id) && (
            <DisputedValues
              id={id}
              edit={edit}
              current={current}
              describe={describe}
              proposed={replacement?.[id]}
              open={
                peek?.id === id &&
                peek.edit === edit &&
                peek.disclosure === disclosure &&
                peek.record === current[id]
              }
              show={(open) => reveal(open ? { id, edit, disclosure, record: current[id] } : null)}
            />
          )}
        </div>
      ))}
    </fieldset>
  )
}

export function RetiredFields({ save }) {
  const count = save.conflict?.unsupported?.length
  if (!count || save.conflict.invalid) return null
  return (
    <div className="sync-fields" role="alert">
      <p>
        {count} {count === 1 ? 'change is' : 'changes are'} no longer supported by this guide. Only the
        compatible changes below can be applied. Download a copy to keep the others before continuing.
      </p>
      <button
        type="button"
        className="text-btn"
        onClick={() => downloadJSON('queued-changes', save.exportQueue())}
      >
        Download all queued changes
      </button>
    </div>
  )
}

export function SkippedFields({ ids, disclosure }) {
  const [revealed, reveal] = useState(null)
  if (!ids?.length) return null
  const visible = revealed?.ids === ids && revealed.disclosure === disclosure
  return (
    <div className="sync-fields" role="status">
      <p>
        {ids.length} {ids.length === 1 ? 'entry uses' : 'entries use'} fields or values this guide no longer
        restores. They stay untouched in the original file or history.
      </p>
      <details open={visible}>
        <summary
          onClick={(e) => {
            e.preventDefault()
            reveal(visible ? null : { ids, disclosure })
          }}
        >
          {visible ? 'Hide skipped identifiers' : 'Show skipped identifiers · possible spoilers'}
        </summary>
        {visible && (
          <ul>
            {ids.map((id) => (
              <li key={id} style={{ overflowWrap: 'anywhere' }}>
                {id}
              </li>
            ))}
          </ul>
        )}
      </details>
    </div>
  )
}
