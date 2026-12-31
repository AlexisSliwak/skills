import React, { useEffect, useMemo, useState } from 'react'
import { apiPath } from './save'
import { EarlierStatus, useRecordSearch } from './sync-ui'
import { undoPatch } from './recovery'
import { allowedIds, profileOptions } from '../server/store'
import { matchesLabel, reversibleEntries, versionGroups, visibleVersions } from './records-view.js'
import './records.css'

export function SelectionButtons({ scope, selected, onSelect, addLabel = 'Select shown' }) {
  const { add, remove } = scope
  if (!add.length && !remove.length) return null
  return (
    <div className="records-scope-actions">
      <button
        type="button"
        className="text-btn"
        disabled={!add.length}
        onClick={() => onSelect(new Set([...selected, ...add]))}
      >
        {addLabel} ({add.length})
      </button>
      <button
        type="button"
        className="text-btn"
        disabled={!remove.length}
        onClick={() => {
          const next = new Set(selected)
          for (const key of remove) next.delete(key)
          onSelect(next)
        }}
      >
        Clear shown ({remove.length})
      </button>
    </div>
  )
}

export function VersionList({ log, more, label, onOpen }) {
  const [kind, setKind] = useState('all')
  const [day, setDay] = useState('')
  const [open, expand] = useState(false)
  const visible = visibleVersions(log, kind, day)
  const filtered = kind !== 'all' || !!day
  return (
    <>
      {(log.length > 1 || more || filtered) && (
        <div className="records-timeline" role="group" aria-label="Version filters">
          <div className="records-toolbar">
            <button type="button" className="text-btn" aria-expanded={open} onClick={() => expand(!open)}>
              {open ? 'Hide filters' : 'Filter versions'}
            </button>
            <small role="status">
              {filtered ? visible.length + ' of ' : ''}
              {log.length} loaded
            </small>
            {filtered && (
              <button
                type="button"
                className="text-btn"
                onClick={() => {
                  setKind('all')
                  setDay('')
                }}
              >
                Clear filters
              </button>
            )}
          </div>
          {open ? (
            <div className="records-filters">
              <label>
                Version type
                <select value={kind} onChange={(e) => setKind(e.target.value)}>
                  {Object.entries(versionGroups).map(([key, title]) => (
                    <option key={key} value={key}>
                      {title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Edit date
                <input type="date" value={day} onChange={(e) => setDay(e.target.value)} />
              </label>
            </div>
          ) : (
            filtered && (
              <small>{[kind !== 'all' && versionGroups[kind], day].filter(Boolean).join(' · ')}</small>
            )
          )}
          {filtered && !visible.length && (
            <p role="status">
              No matches in the loaded versions.{more && ' Load older changes to keep looking.'}
            </p>
          )}
        </div>
      )}
      {visible.map((row) => (
        <button key={row.revision} className="row records-version" onClick={() => onOpen(row)}>
          <span>
            {row.revision} · {row.first ? label(row.first) : 'Start'}
            {row.count > 1 && ' · ' + row.count + ' entries'}
          </span>
          <small>{new Date(row.observed ?? row.time).toLocaleString()}</small>
        </button>
      ))}
    </>
  )
}

// The finder already verified the complete event. A timeline row or exact
// version lookup holds only a summary, so fetch just that revision on open.
export function VersionEntries({ event, ...props }) {
  const [result, setResult] = useState(null)
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (event.entries || !event.count) return
    const controller = new AbortController()
    const { signal } = controller
    fetch(apiPath('/api/history/' + event.revision), { cache: 'no-store', signal })
      .then((response) => {
        if (!response.ok) throw Error()
        return response.json()
      })
      .then((data) => {
        if (
          !Array.isArray(data.entries) ||
          data.entries.length !== event.count ||
          data.entries[0]?.[0] !== event.first ||
          data.entries.some(
            (entry) => !Array.isArray(entry) || entry.length !== 3 || typeof entry[0] !== 'string',
          )
        )
          throw Error()
        if (!signal.aborted) setResult({ event, detail: { ...data, ...event } })
      })
      .catch(() => {
        if (!signal.aborted) setResult({ event, failed: true })
      })
    return () => controller.abort()
  }, [event, attempt])
  const detail = event.entries ? event : result?.event === event ? result.detail : null
  if (!event.count) return null
  if (result?.event === event && result.failed)
    return (
      <p role="alert">
        Couldn’t load the entries for this version.{' '}
        <button
          type="button"
          onClick={() => {
            setResult(null)
            retry((n) => n + 1)
          }}
        >
          Retry entries
        </button>
      </p>
    )
  if (!detail) return <p role="status">Loading entries…</p>
  return <EntryChoices key={detail.revision} event={detail} {...props} />
}

function EntryChoices({ event, save, catalog, earlier, label, labelScope, describe, disclosure, onUndo }) {
  const [picks, setPicks] = useState(null)
  const controls = React.useRef(null)
  const [query, search] = useRecordSearch(labelScope)
  const [limit, more] = useState(20)
  const [peek, reveal] = useState(null)
  const [error, fail] = useState(false)
  const baseline = ['start', 'fork', 'migration', 'review'].includes(event.kind)
  const legacy = !baseline && !event.request
  useEffect(() => {
    if (legacy) earlier.begin()
  }, [legacy])
  const known = useMemo(
    () => new Set([...allowedIds(catalog).keys(), ...profileOptions(catalog).keys()]),
    [catalog],
  )
  const available = useMemo(
    () => reversibleEntries(catalog, event, save.items, save.versions, earlier.entries),
    [catalog, event, save.items, save.versions, earlier.entries],
  )
  const eligible = new Set(available.map(([id]) => id))
  const name = (id) => (known.has(id) ? label(id) : 'Archived entry')
  const matches = matchesLabel(query)
  const rows = event.entries.filter(([id]) => matches(name(id)))
  const visible = rows.slice(0, limit)
  const selected = new Set([...eligible].filter((id) => picks?.has(id)))
  const keys = visible.map(([id]) => id).filter((id) => eligible.has(id))
  const scope = { add: keys.filter((id) => !selected.has(id)), remove: keys.filter((id) => selected.has(id)) }
  const outside = selected.size - scope.remove.length
  const disabled = !!save.waiting || save.error
  function choose(next) {
    setPicks(next)
    reveal(null)
    fail(false)
  }
  function review() {
    const current = save.latest()
    const fresh = reversibleEntries(catalog, event, current, save.latestVersions(), earlier.entries).filter(
      ([id]) => selected.has(id),
    )
    if (!fresh.length || fresh.length !== selected.size) return fail(true)
    const { changes, times, skipped } = undoPatch(catalog, fresh, event.observed ?? event.time, current)
    const source = event.request ? undefined : { revision: event.revision, time: event.time }
    onUndo(changes, times, skipped, source)
  }
  return (
    <div className="records-entries">
      {legacy && <EarlierStatus earlier={earlier} />}
      {event.entries.length > 5 && (
        <div className="records-filters">
          <input
            type="search"
            aria-label="Find in these changes"
            autoComplete="off"
            placeholder="Find a visible name…"
            value={query}
            onChange={(e) => {
              search(e.target.value)
              more(20)
              reveal(null)
            }}
          />
          {query && (
            <button
              type="button"
              className="text-btn"
              onClick={() => {
                search('')
                more(20)
                reveal(null)
              }}
            >
              Show all changes
            </button>
          )}
        </div>
      )}
      {picks ? (
        <div className="records-selection" ref={controls} tabIndex={-1}>
          <small role="status">
            {selected.size} selected{outside > 0 && ' · ' + outside + ' outside this view'}
          </small>
          {picks.size !== selected.size && <small>Newer edits stay saved.</small>}
          {error && <small role="alert">The save changed. Check the current entries before retrying.</small>}
          <SelectionButtons scope={scope} selected={selected} onSelect={choose} />
          <div className="run-actions">
            <button type="button" onClick={() => choose(null)}>
              Cancel selection
            </button>
            <button type="button" className="primary" disabled={disabled || !selected.size} onClick={review}>
              Review undo ({selected.size})
            </button>
          </div>
        </div>
      ) : eligible.size > 0 && (!event.match || event.entries.length > 1) ? (
        <button type="button" disabled={disabled} onClick={() => choose(new Set())}>
          Choose entries to undo
        </button>
      ) : null}
      {!baseline && !eligible.size && !earlier.loading && !earlier.failed && (
        <small>Newer edits and archived entries cannot be undone here.</small>
      )}
      {!visible.length && <p role="status">No matching changes.</p>}
      {visible.map(([id, before, after]) => {
        const open = peek?.id === id && peek.disclosure === disclosure
        const value = (entry, show) =>
          known.has(id) ? describe(id, entry?.status, show) : entry ? 'Archived value' : 'Not recorded'
        const hidden = [before, after].some((v) => value(v, false) !== value(v, true))
        return (
          <div key={id} className="records-version-entry">
            {picks ? (
              <label>
                <input
                  type="checkbox"
                  checked={selected.has(id)}
                  disabled={!eligible.has(id)}
                  onChange={() => {
                    const next = new Set(selected)
                    if (!next.delete(id)) next.add(id)
                    choose(next)
                  }}
                />
                <b>{name(id)}</b>
              </label>
            ) : (
              <b>{name(id)}</b>
            )}
            <small>
              {value(before, open)} → {value(after, open)}
            </small>
            {hidden && (
              <button
                className="text-btn"
                aria-pressed={open}
                onClick={() => reveal(open ? null : { id, disclosure })}
              >
                {open ? 'Hide values' : 'Compare values'}
              </button>
            )}
          </div>
        )
      })}
      {rows.length > limit && (
        <button type="button" onClick={() => more(limit + 20)}>
          More entries ({rows.length - limit} left)
        </button>
      )}
      {picks && visible.length > 5 && (
        <button
          type="button"
          onClick={() => {
            controls.current.focus({ preventScroll: true })
            controls.current.scrollIntoView({ block: 'start' })
          }}
        >
          Back to undo selection ({selected.size})
        </button>
      )}
      {(picks || query || rows.length > limit) && (
        <small>Copy and restore use the full version, including entries outside this view.</small>
      )}
    </div>
  )
}
