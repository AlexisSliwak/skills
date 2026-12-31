import React, { useState, useEffect, useRef } from 'react'
import { runId, switchRun } from './save'
import { accountRuns, randomId, trackerDisplay, trackerMode } from './scope'
import { awardOverlap, inRunGroup, matchesLabel, trackerAwards, runPage } from './records-view.js'
import './sync.css'

const kinds = { campaign: 'Tracker' }

export function RunLabel({ open, labels = kinds }) {
  const [current, setCurrent] = useState(null)
  useEffect(() => {
    let live = true
    fetch('/api/runs', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((rows) => {
        if (live && rows?.length > 1) setCurrent(rows.find((row) => row.id === runId))
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [])
  const caption = current && trackerDisplay(current, { runLabels: labels })
  return (
    <button
      className="active-run"
      onClick={open}
      aria-label="Trackers"
      aria-description={caption ? caption.kind + ' · ' + caption.name : undefined}
      title={caption ? caption.kind + ' · ' + caption.name : 'Trackers'}
    >
      <b>{caption?.name ?? 'Trackers'}</b>
      <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
        <path d="m6 9 6 6 6-6" />
      </svg>
    </button>
  )
}

export function Playthroughs({ save, catalog, viewing, setup, sourceRevision, cancelCopy }) {
  const { runLabels: labels = kinds, platforms, shareAwards } = catalog
  const types = Object.keys(labels)
  const hasAwards = !!catalog.awards.length
  const describe = (row) => trackerDisplay(row, catalog)
  const withSummary = hasAwards || !!platforms.length
  const historical = Number.isSafeInteger(sourceRevision)
  const [pinnedRevision, pinRevision] = useState(sourceRevision)
  const [rows, setRows] = useState(null)
  const [listError, setListError] = useState('')
  const [query, setQuery] = useState('')
  const [group, setGroup] = useState('all')
  const [limit, setLimit] = useState(30)
  const [creating, setCreating] = useState(historical ? 'copy' : '')
  const [name, setName] = useState('')
  const [player, setPlayer] = useState('Player 1')
  const [selection, setMode] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [attempt, refresh] = useState(0)
  const pending = useRef(null)
  const active = rows?.find((r) => r.id === runId)
  const copy = creating === 'copy'
  const mode = selection ?? trackerMode(labels, copy ? active : undefined)
  const owner = copy ? active?.player || '' : player.trim()
  const changed =
    copy && !historical && active && (active.revision !== pinnedRevision || save.revision !== pinnedRevision)
  const disabled = busy || !!save.waiting || save.error || save.outdated || viewing.pending
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    setListError('')
    async function load() {
      const paths = historical || !withSummary ? ['/api/runs'] : ['/api/runs', '/api/runs?summary=1']
      for (const path of paths) {
        try {
          const response = await fetch(path, { cache: 'no-store', signal })
          if (!response.ok) throw Error()
          const value = await response.json()
          if (signal.aborted) return
          if (!Array.isArray(value) || !value.some((row) => row.id === runId)) throw Error()
          setRows(value)
        } catch {
          if (!signal.aborted)
            setListError(
              path === '/api/runs'
                ? 'Could not load trackers. Check your connection and retry.'
                : 'Could not load platforms and awards. You can still switch trackers.',
            )
          break
        }
      }
    }
    load()
    return () => controller.abort()
  }, [attempt, save.revision, historical, withSummary])

  const start = (type) => {
    pinRevision(active?.revision)
    setCreating(type)
    setMode(null)
    setPlayer(active?.player || 'Player 1')
    setName('')
    setError('')
    pending.current = null
  }
  async function create(e) {
    e.preventDefault()
    if (!name.trim() || !owner || disabled || !active || changed) return
    if (
      rows.some(
        (r) =>
          r.player === owner &&
          [r.name, describe(r).name].some((existing) => existing.toLowerCase() === name.trim().toLowerCase()),
      )
    ) {
      setError('Choose a different name so you can tell these trackers apart.')
      return
    }
    setError('')
    setBusy(true)
    const params = {
      name: name.trim(),
      player: owner,
      mode,
      ...(copy ? { parent: runId, parentRevision: pinnedRevision } : {}),
      ...(historical ? { fromHistory: true } : {}),
    }
    const key = JSON.stringify(params)
    if (pending.current?.key !== key) pending.current = { id: randomId(), key }
    try {
      const response = await fetch('/api/runs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...params, id: pending.current.id }),
      })
      if (response.status === 409)
        throw Error('The source changed or this name is in use. Refresh the list and check the name.')
      if (!response.ok) throw Error('This tracker could not be created. Your current save is unchanged.')
      const created = await response.json()
      switchRun(created.id)
    } catch (err) {
      setError(
        err instanceof TypeError ? 'Connection interrupted. Check the list or retry safely.' : err.message,
      )
      setBusy(false)
    }
  }
  const caption = active && describe(active)
  const roster = active && trackerAwards(active, catalog)
  const inScope = accountRuns(rows, active)
  const awards = new Set(inScope.flatMap((r) => r.awards || []))
  const accountOnly = awards.size - (active?.awards?.length || 0)
  const names = new Map(rows?.map((row) => [row.id, describe(row).name]))
  const find = matchesLabel(query)
  const matches = rows?.filter((row) => {
    if (row === active || !inRunGroup(row, active, group, catalog)) return false
    const { name, kind, platform } = describe(row)
    return find(
      [name, row.player, kind, row.awards && platform, names.get(row.parent)].filter(Boolean).join(' '),
    )
  })
  const comparing = group === 'compare'
  const canCompare = shareAwards && roster === 'ready' && inScope.length > 1
  const related = active && rows.some((row) => inRunGroup(row, active, 'related', catalog))
  const filtered = group !== 'all' || !!query.trim()
  const loaded = !withSummary || !!active?.awards
  function narrow(next, text) {
    setGroup(next)
    setQuery(text)
    setLimit(30)
  }
  return (
    <section className="run-hub">
      {!historical && (
        <p>
          Use a separate tracker for each independent record. Switching affects this device only. Each tracker
          keeps its own evidence, history and spoiler choices.
        </p>
      )}
      {(error || listError) && (
        <div role="alert">
          {error || listError}{' '}
          <button
            onClick={() => {
              setError('')
              refresh((n) => n + 1)
            }}
          >
            Refresh list
          </button>
        </div>
      )}
      {!rows && !error && !listError && <p role="status">Loading trackers…</p>}
      {disabled && !busy && (
        <p role="status">
          {viewing.pending && viewing.error
            ? 'Spoiler choices haven’t synced. Close this panel and use Retry before switching.'
            : 'Wait for pending changes to sync before switching.'}
        </p>
      )}
      {active && !creating && (
        <>
          {withSummary && !active.awards && !listError && <p role="status">Loading tracker details…</p>}
          {active.awards && shareAwards && roster !== 'none' && (
            <div className="run-metrics">
              <span>
                {active.player}
                {caption.platform && ' · ' + caption.platform}
              </span>
              {roster === 'ready' && (
                <strong>
                  {caption.award} · {awards.size} across {inScope.length}{' '}
                  {inScope.length === 1 ? 'tracker' : 'trackers'}
                </strong>
              )}
              <span>
                {roster !== 'ready'
                  ? 'Choose your game platform to compare awards across trackers.'
                  : accountOnly
                    ? accountOnly + ' earned elsewhere. These do not check anything in this tracker.'
                    : 'Shared awards count once. Individual checks stay in their own tracker.'}
              </span>
            </div>
          )}
          {active.awards && platforms.length > 0 && !active.platform && setup && (
            <button className="pale-btn" onClick={setup}>
              Choose platform
            </button>
          )}
          {(rows.length > 2 || filtered || canCompare) && (
            <div className="records-run-filters">
              <label>
                Find a tracker
                <input
                  type="search"
                  autoComplete="off"
                  value={query}
                  onChange={(event) => narrow(group, event.target.value)}
                />
              </label>
              <label>
                Show
                <select
                  aria-label="Tracker group"
                  value={group}
                  onChange={(event) => narrow(event.target.value, query)}
                >
                  <option value="all">All trackers</option>
                  <option value="player">Same player</option>
                  {(canCompare || comparing) && (
                    <option value="compare" disabled={!canCompare}>
                      Compare {caption.award}
                    </option>
                  )}
                  {(related || group === 'related') && (
                    <option value="related">Source &amp; direct copies</option>
                  )}
                </select>
              </label>
            </div>
          )}
          <div className="records-toolbar">
            <small role="status">
              {loaded || (!query && !comparing)
                ? Math.min(limit, matches.length) +
                  ' of ' +
                  matches.length +
                  ' other ' +
                  (matches.length === 1 ? 'tracker' : 'trackers') +
                  (filtered ? ' matching' : '')
                : listError
                  ? 'Platform matches unavailable'
                  : 'Showing available names'}
            </small>
            {filtered && (
              <button className="text-btn" type="button" onClick={() => narrow('all', '')}>
                Clear filters
              </button>
            )}
            {loaded && !listError && (
              <button className="text-btn" type="button" onClick={() => refresh((n) => n + 1)}>
                Refresh trackers
              </button>
            )}
          </div>
          {comparing && canCompare && (
            <p>
              Comparing each tracker with the active one for this player and platform. Checks stay separate.
            </p>
          )}
          <div className="run-list">
            {runPage(active, matches, limit).map((row) => {
              const info = describe(row)
              const counts = comparing && row !== active && awardOverlap(row, active, catalog)
              return (
                <button
                  key={row.id}
                  aria-current={row === active ? 'true' : undefined}
                  disabled={disabled || row === active}
                  onClick={() => switchRun(row.id)}
                >
                  <i aria-hidden="true">{row === active ? '✓' : '›'}</i>
                  <span>
                    <b>{info.name}</b>
                    <small>
                      {row.player} · {info.kind}
                      {active.awards && info.platform && ' · ' + info.platform}
                    </small>
                    <small>
                      {trackerAwards(row, catalog) === 'ready' &&
                        info.award + ' ' + row.awards.length + ' · '}
                      Version {row.revision}
                      {row.parent
                        ? ' · Copy of ' +
                          (names.get(row.parent) || 'another tracker') +
                          ' v' +
                          row.parentRevision
                        : ''}
                    </small>
                    {counts && (
                      <small className="records-overlap">
                        {counts.shared} in both · {counts.here} only here · {counts.active} only in active
                      </small>
                    )}
                  </span>
                  <em>{row === active ? 'Active' : 'Open'}</em>
                </button>
              )
            })}
          </div>
          {matches.length > limit && (
            <button className="pale-btn" onClick={() => setLimit((n) => n + 30)}>
              More trackers ({matches.length - limit} left)
            </button>
          )}
          {filtered && !matches.length && loaded && <p role="status">No other tracker matches.</p>}
          <div className="run-actions">
            <button className="primary" disabled={disabled} onClick={() => start('new')}>
              New tracker
            </button>
            <button
              className="pale-btn"
              disabled={disabled || active.revision !== save.revision}
              onClick={() => start('copy')}
            >
              Duplicate current
            </button>
          </div>
        </>
      )}
      {active && creating && (
        <form onSubmit={create}>
          <strong>{copy ? caption.name + ' · Version ' + pinnedRevision : 'Start a new tracker'}</strong>
          {copy && (
            <small>This copy belongs to {owner}. The original tracker and the game stay unchanged.</small>
          )}
          {changed && (
            <div role="alert">
              <p>
                The original advanced while this form was open. Use the latest version, or open version{' '}
                {pinnedRevision} in History to copy that one.
              </p>
              <button
                type="button"
                className="pale-btn"
                disabled={active.revision !== save.revision || disabled}
                onClick={() => pinRevision(active.revision)}
              >
                Use version {active.revision}
              </button>
            </div>
          )}
          <label>
            Tracker name
            <input
              autoFocus
              required
              maxLength={48}
              value={name}
              placeholder={copy ? 'Earlier version' : 'My second tracker'}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          {!copy && (
            <label>
              Player profile
              <input
                required
                maxLength={48}
                value={player}
                onChange={(e) => setPlayer(e.target.value)}
                list="run-player-list"
              />
              <datalist id="run-player-list">
                {[...new Set(rows.map((row) => row.player))].map((p) => (
                  <option key={p} value={p} />
                ))}
              </datalist>
            </label>
          )}
          {types.length > 1 && (
            <label>
              Tracker type
              <select aria-label="Tracker type" value={mode} onChange={(e) => setMode(e.target.value)}>
                {Object.entries(labels).map(([id, title]) => (
                  <option key={id} value={id}>
                    {title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <p>
            {copy
              ? 'The copy starts with its own history and default spoiler protection.'
              : 'Starts empty. Verify any carried progress in your game before recording it.'}
          </p>
          <div className="run-actions">
            <button
              type="button"
              className="pale-btn"
              disabled={busy}
              onClick={() => (historical ? cancelCopy() : start(''))}
            >
              Cancel
            </button>
            <button className="primary" disabled={disabled || changed || !owner || !name.trim()}>
              {busy
                ? 'Creating…'
                : historical
                  ? 'Copy and open'
                  : copy
                    ? 'Duplicate and open'
                    : 'Create and open'}
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
