import React, { useState, useRef } from 'react'
import { pendingFile } from './outbox'
import { runId, version } from './save'
import { onlyFields } from '../server/changes'
import { compareBackup, selectedChanges, readRecovery } from './recovery'
import { SelectionButtons } from './records-ui.jsx'
import { backupScope, matchesLabel, retainedPicks } from './records-view.js'
import { downloadJSON, SkippedFields, useRecordSearch } from './sync-ui'

const reason = {
  new: 'New',
  protected: 'Keep higher progress',
  advance: 'Higher progress',
  different: 'Choose a value',
}
export function BackupPanel({
  save,
  format,
  catalog,
  allowed,
  apply,
  label,
  describe,
  describeSession,
  policy,
  maxBytes,
  onRecover,
  disclosure,
  labelScope,
}) {
  const file = useRef()
  const controls = useRef()
  const reading = useRef(0)
  const [fileReview, setFileReview] = useState(null)
  const [candidate, setCandidate] = useState(null)
  const [message, setMessage] = useState('')
  const [limit, showMore] = useState(20)
  const [consent, confirmRun] = useState(false)
  const [peek, uncover] = useState(null)
  const [filter, filterBy] = useState('all')
  const [query, search] = useRecordSearch(labelScope)
  const entries = Object.entries(save.items).filter(([id]) => allowed(id))
  const current = Object.fromEntries(entries.map(([id, v]) => [id, v.status]))
  function download() {
    downloadJSON('journey-' + runId.slice(0, 8) + '-' + new Date().toISOString().slice(0, 10), {
      format,
      run: runId,
      savedAt: new Date().toISOString(),
      items: current,
      times: Object.fromEntries(
        entries.filter(([, v]) => Number.isSafeInteger(v.at)).map(([id, v]) => [id, v.at]),
      ),
    })
  }
  function beginRecovery() {
    if (!save.recover(fileReview.bundle)) {
      setMessage('Finish syncing pending changes in all tabs, then try again.')
      return
    }
    setFileReview(null)
    setMessage('')
    onRecover?.()
  }
  function review(bundle, previous) {
    const { items, times, skipped } = readRecovery(catalog, bundle, format, allowed, save.items)
    const diff = compareBackup(current, items, policy)
    const canCompare = diff.rows.length || skipped.length
    setMessage(canCompare ? '' : 'Every recorded value in this file already matches.')
    setCandidate(
      canCompare
        ? {
            bundle,
            skipped,
            times,
            revision: save.revision,
            source: save.items,
            versions: save.versions,
            ...diff,
            suggested: diff.selected,
            ...(previous && retainedPicks(previous, diff.rows, save)),
          }
        : null,
    )
    showMore(20)
    filterBy('all')
    search('')
    confirmRun(false)
    uncover(null)
  }
  async function restore(e) {
    const f = e.target.files[0]
    if (!f) return
    e.target.value = ''
    const token = ++reading.current
    setCandidate(null)
    setFileReview(null)
    setMessage('')
    const pendingLimit = Math.max(32 * 1024 * 1024, maxBytes * 4)
    if (f.size > pendingLimit) {
      setMessage(
        'File too large. Use a backup up to ' +
          maxBytes / 1024 / 1024 +
          ' MiB or pending changes up to ' +
          pendingLimit / 1024 / 1024 +
          ' MiB.',
      )
      return
    }
    try {
      const text = await f.text()
      if (token !== reading.current) return
      const bundle = JSON.parse(text)
      if (Array.isArray(bundle?.edits)) {
        try {
          const edits = pendingFile(bundle, version)
          setFileReview({ bundle, count: edits.length })
        } catch (error) {
          setMessage(error.message)
        }
        return
      }
      if (f.size > maxBytes) {
        setMessage('File too large. Choose a backup up to ' + maxBytes / 1024 / 1024 + ' MiB.')
        return
      }
      review(bundle)
    } catch {
      if (token !== reading.current) return
      setMessage('Choose a valid progress backup for this game. Your save is unchanged.')
    }
  }
  const { rows = [], selected = new Set(), identical } = candidate || {}
  const { changes, overflow } = selectedChanges(current, rows, selected, policy)
  const other = candidate?.bundle.run !== runId
  const stale = candidate?.revision !== save.revision
  const disabled = save.waiting > 0 || save.error
  const matches = matchesLabel(query)
  const narrowed = filter !== 'all' || !!query.trim()
  const name = (row, show = false) =>
    row.session != null ? new Date(row.session).toLocaleString() : label(row.id, show)
  const filtered = rows.filter(
    (row) =>
      (filter === 'all' || row.kind === filter || (filter === 'selected' && selected.has(row.key))) &&
      (!query.trim() || matches(name(row))),
  )
  const visible = filtered.slice(0, limit)
  const scope = backupScope(visible, selected)
  const hidden = selected.size - scope.remove.length
  const suggested = candidate?.suggested
  const defaults =
    suggested && selected.size === suggested.size && [...selected].every((key) => suggested.has(key))
  const display = (row, value, show = false) => {
    return row.session != null ? describeSession(value, show) : describe(row.id, value, show)
  }
  function narrow(group, text = '') {
    filterBy(group)
    search(text)
    showMore(20)
    uncover(null)
  }
  function jump(group) {
    narrow(group)
    controls.current?.focus({ preventScroll: true })
    controls.current?.scrollIntoView({ block: 'start' })
  }
  function choose(next) {
    setCandidate({ ...candidate, selected: next })
    uncover(null)
  }
  function toggle(key) {
    const copy = new Set(selected)
    if (!copy.delete(key)) copy.add(key)
    choose(copy)
  }
  const date = candidate?.bundle.savedAt
  const exported = typeof date === 'string' && Number.isFinite(Date.parse(date)) && new Date(date)
  return (
    <div className="recovery-panel">
      <div className="run-actions">
        <button className="pale-btn" onClick={download}>
          Download
        </button>
        <button className="pale-btn" disabled={disabled} onClick={() => file.current.click()}>
          Import
        </button>
      </div>
      {disabled ? (
        <p>
          Sync before importing. Download pending changes separately to preserve edits and their original
          dates.
        </p>
      ) : (
        <p>Import a progress backup or a pending changes file to review it first.</p>
      )}
      {!!save.waiting && (
        <button className="text-btn" onClick={() => downloadJSON('queued-changes', save.exportQueue())}>
          Download pending changes
        </button>
      )}
      <input type="file" ref={file} accept=".json" hidden onChange={restore} />
      {message && <p role="status">{message}</p>}
      {fileReview && (
        <section className="sync-fields">
          <h3>Recover pending changes</h3>
          <p>
            {fileReview.count} {fileReview.count === 1 ? 'edit' : 'edits'} for this tracker. Already saved
            edits are skipped, even if the value has changed since.
          </p>
          <p>Review each remaining edit before saving it. Keep the file to resume later.</p>
          <div className="run-actions">
            <button className="primary" disabled={disabled} onClick={beginRecovery}>
              Review pending changes
            </button>
            <button className="pale-btn" onClick={() => setFileReview(null)}>
              Cancel
            </button>
          </div>
        </section>
      )}
      {candidate && (
        <section>
          <h3>Compare backup</h3>
          <small>
            {exported && 'File saved ' + exported.toLocaleString() + ' · '}
            Comparing with version {candidate.revision}
          </small>
          <SkippedFields ids={candidate.skipped} disclosure={disclosure} />
          <p>
            {rows.length} different · {identical} matching
          </p>
          {candidate.changed != null && !stale && (
            <p role="status">
              Kept your choices for unchanged entries.
              {candidate.changed > 0 &&
                ' Left ' +
                  candidate.changed +
                  (candidate.changed === 1 ? ' changed entry' : ' changed entries') +
                  ' unchecked for review.'}
            </p>
          )}
          <p>Suggestions add new entries and higher progress. Unchecked rows keep this save.</p>
          {other && (
            <label className="recovery-consent">
              <input
                type="checkbox"
                disabled={stale}
                checked={consent && !stale}
                onChange={(e) => confirmRun(e.target.checked)}
              />
              {candidate.bundle.run
                ? 'This file comes from another tracker.'
                : 'This older file has no tracker ID.'}{' '}
              I verified these observations for this tracker.
            </label>
          )}
          {!!rows.length && (
            <div className="records-filters" ref={controls} tabIndex={-1}>
              <input
                type="search"
                aria-label="Find a backup entry"
                placeholder="Find a visible name…"
                autoComplete="off"
                value={query}
                onChange={(e) => narrow(filter, e.target.value)}
              />
              <select
                aria-label="Filter differences"
                value={filter}
                onChange={(e) => narrow(e.target.value, query)}
              >
                <option value="all">All differences</option>
                <option value="selected">Selected ({selected.size})</option>
                {Object.keys(reason).map((k) => (
                  <option key={k} value={k}>
                    {reason[k]} ({rows.filter((row) => row.kind === k).length})
                  </option>
                ))}
              </select>
            </div>
          )}
          {!!rows.length && (
            <div className="run-actions records-suggestions">
              <small>Whole file</small>
              <button
                className="text-btn"
                disabled={stale || !selected.size}
                onClick={() => choose(new Set())}
              >
                Clear selection
              </button>
              {!narrowed && (
                <button className="text-btn" disabled={stale || defaults} onClick={() => choose(suggested)}>
                  Use suggested ({suggested.size})
                </button>
              )}
            </div>
          )}
          {!stale && visible.length > 0 && (narrowed || visible.length < rows.length) && (
            <div className="records-selection">
              <small>
                {visible.length} shown · {filtered.length} matching · {rows.length} total
              </small>
              <SelectionButtons
                scope={scope}
                selected={selected}
                onSelect={choose}
                addLabel="Select shown suggestions"
              />
            </div>
          )}
          {overflow > 0 && (
            <p role="alert">
              The journal would overflow. Deselect {overflow} new sessions to continue. No sessions will be
              dropped.
            </p>
          )}
          <div className="records-merge">
            <div className="records-toolbar">
              <span role="status">
                {selected.size} selected{hidden > 0 && ' · ' + hidden + ' outside this view'}
              </span>
              {hidden > 0 && (filter !== 'selected' || query) && (
                <button type="button" className="text-btn" onClick={() => jump('selected')}>
                  Show selected
                </button>
              )}
            </div>
            <div className="run-actions">
              {stale ? (
                <button
                  className="primary"
                  disabled={disabled}
                  onClick={() => review(candidate.bundle, candidate)}
                >
                  Save changed · Compare again
                </button>
              ) : (
                <button
                  className="primary"
                  disabled={disabled || !Object.keys(changes).length || !!overflow || (other && !consent)}
                  onClick={() => {
                    uncover(null)
                    apply(changes, onlyFields(candidate.times, changes), candidate.skipped)
                  }}
                >
                  Review merge
                </button>
              )}
              <button className="pale-btn" onClick={() => setCandidate(null)}>
                Cancel
              </button>
            </div>
          </div>
          {(filter !== 'all' || query) && (
            <button className="text-btn" onClick={() => jump('all')}>
              Show all differences
            </button>
          )}
          {rows.length > 0 && !filtered.length && <p>No matching differences.</p>}
          <div className="recovery-list">
            {visible.map((row) => {
              const open = !stale && peek?.row === row && peek.disclosure === disclosure
              const privateDetails =
                name(row) !== name(row, true) ||
                [row.before, row.after].some((v) => display(row, v) !== display(row, v, true))
              return (
                <div key={row.key} className="records-difference">
                  <label>
                    <input
                      type="checkbox"
                      disabled={stale || row.kind === 'protected'}
                      checked={selected.has(row.key)}
                      onChange={() => toggle(row.key)}
                    />
                    <span>
                      <small>{reason[row.kind]}</small>
                      <b>{name(row, open)}</b>
                      <span>
                        Saved · {display(row, row.before, open)} → File · {display(row, row.after, open)}
                      </span>
                    </span>
                  </label>
                  {privateDetails && (
                    <button
                      type="button"
                      className="text-btn"
                      aria-pressed={open}
                      disabled={stale}
                      onClick={() => uncover(open ? null : { row, disclosure })}
                    >
                      {open ? 'Protect values' : 'Reveal details · spoilers possible'}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          {filtered.length > limit && (
            <button className="text-btn" onClick={() => showMore(limit + 30)}>
              More differences
            </button>
          )}
        </section>
      )}
    </div>
  )
}
