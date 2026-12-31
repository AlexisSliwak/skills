import React, { useEffect, useMemo, useRef, useState } from 'react'
import { filters, lookup, lookupRows } from './lookup.js'
import { visibleFinish } from './disclosure.js'
import './lookup.css'

const pageSize = 16

export function useLookup({ guide, prefs, known, queue, awardLabel, history }) {
  const [open, display] = useState(false)
  const [saved, save] = useState(null)
  const enabled = !history && guide.steps.length + guide.awards.length > 1
  // A remote hide, a different edition or a correction may remove a visible
  // label without changing the selected protection mode. Drop the old query.
  const projection = useMemo(
    () =>
      JSON.stringify([
        prefs.mode,
        prefs.kept,
        ...[...guide.steps, ...guide.awards].map((row) => [row.id, row.title, row.area, visibleFinish(row)]),
      ]),
    [guide, prefs],
  )
  const selected = enabled && saved?.projection === projection ? saved : null
  const position = selected ? selected.trail.indexOf(selected.id) : -1
  useEffect(() => {
    if (!enabled || (saved && !selected)) {
      display(false)
      save(null)
    }
  }, [enabled, saved, selected])
  useEffect(() => {
    if (!enabled) return
    const key = (e) => {
      if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey || e.repeat) return
      if (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return
      if (document.querySelector('dialog[open]')) return
      if (e.metaKey || e.ctrlKey ? e.key.toLowerCase() !== 'k' : e.key !== '/') return
      if (!document.querySelector('.lookup-open')) return
      e.preventDefault()
      display(true)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [enabled])
  useEffect(() => {
    if (!selected || open) return
    const row = document.getElementById('fact-' + selected.id)?.closest('.check-line')
    row?.focus({ preventScroll: true })
    row?.scrollIntoView({ block: 'center' })
  }, [selected, open])
  function leave() {
    display(false)
    if (!selected) document.querySelector('.lookup-open')?.focus({ preventScroll: true })
  }
  return {
    labelScope: projection,
    active: selected?.id,
    back: selected && (
      <div className="lookup-return">
        {selected.trail.length > 1 && (
          <div className="lookup-neighbors" role="group" aria-label="Browse matches">
            <button
              type="button"
              disabled={position === 0}
              onClick={() => save({ ...selected, id: selected.trail[position - 1] })}
            >
              Previous
            </button>
            <span role="status">
              {position + 1} of {selected.trail.length}
            </span>
            <button
              type="button"
              disabled={position === selected.trail.length - 1}
              onClick={() => save({ ...selected, id: selected.trail[position + 1] })}
            >
              Next
            </button>
          </div>
        )}
        <button type="button" onClick={() => display(true)}>
          ← Back to results
        </button>
        <button
          type="button"
          onClick={() => {
            document
              .getElementById('fact-' + selected.id)
              ?.closest('.check-line')
              ?.focus({ preventScroll: true })
            save(null)
          }}
        >
          Dismiss
        </button>
      </div>
    ),
    trigger: enabled && (
      <button
        type="button"
        aria-label="Find in guide"
        title="Find in guide (/)"
        className="lookup-open"
        onClick={() => display(true)}
      >
        <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
          <circle cx="10" cy="10" r="7" />
          <path d="m15 15 6 6" />
        </svg>
        <span>Find</span>
      </button>
    ),
    panel: enabled && open && (
      <Lookup
        key={projection}
        {...{ guide, known, queue, awardLabel, selected, leave }}
        jump={(value) => {
          save({ ...value, projection })
          display(false)
        }}
      />
    ),
  }
}

function Lookup({ guide, known, queue, awardLabel, selected, leave, jump }) {
  const dialog = useRef()
  const input = useRef()
  const [text, setText] = useState(selected?.text ?? '')
  const [scope, setScope] = useState(selected?.scope ?? 'all')
  const [cursor, setCursor] = useState(selected?.id)
  const [limit, show] = useState(selected?.limit ?? pageSize)
  const entries = useMemo(
    () => lookupRows(guide, known, queue, awardLabel),
    [guide, known, queue, awardLabel],
  )
  const { results, counts } = useMemo(() => lookup(entries, text, scope), [entries, text, scope])
  const index = Math.max(
    0,
    results.findIndex((row) => row.id === cursor),
  )
  const visible = results.slice(0, Math.max(index + 1, limit))
  const active = visible[index]
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    input.current.focus()
    return () => node.close()
  }, [])
  useEffect(() => {
    dialog.current.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active?.id, index])
  function change(query, filter) {
    setText(query)
    setScope(filter)
    setCursor(null)
    show(pageSize)
  }
  function choose(id) {
    jump({ id, text, scope, limit: visible.length, trail: results.map((row) => row.id) })
  }
  function keys(e) {
    if (!active || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'Enter') {
      e.preventDefault()
      choose(active.id)
    } else if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown'].includes(e.key)) {
      e.preventDefault()
      const offset = e.key.startsWith('Page') ? 8 : 1
      const next = Math.max(
        0,
        Math.min(results.length - 1, index + (e.key.endsWith('Down') ? offset : -offset)),
      )
      setCursor(results[next].id)
      if (next >= limit) show(next + pageSize)
    }
  }
  return (
    <dialog
      aria-label="Find in guide"
      className="lookup"
      ref={dialog}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        leave()
      }}
    >
      <div className="lookup-top">
        <h2>Find in guide</h2>
        <button type="button" onClick={leave}>
          Close
        </button>
      </div>
      <div className="lookup-search">
        <input
          ref={input}
          type="text"
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-label="Search the guide"
          aria-expanded="true"
          aria-controls="lookup-results"
          aria-autocomplete="list"
          aria-activedescendant={active ? 'lookup-' + active.number : undefined}
          placeholder="Name, clue or #number"
          value={text}
          onChange={(e) => change(e.target.value, scope)}
          onKeyDown={keys}
        />
        {text && (
          <button
            type="button"
            onClick={() => {
              change('', scope)
              input.current.focus()
            }}
          >
            Clear
          </button>
        )}
      </div>
      <div className="lookup-filters" role="group" aria-label="Search filters">
        {filters.map(([id, name]) => (
          <button
            type="button"
            key={id}
            aria-pressed={scope === id}
            onClick={() => {
              change(text, id)
              input.current.focus()
            }}
          >
            {name} <span>{counts[id]}</span>
          </button>
        ))}
      </div>
      <div className="lookup-body">
        <span className="lookup-count" role="status">
          {results.length} {results.length === 1 ? 'result' : 'results'}
        </span>
        <div id="lookup-results" role="listbox" aria-label="Guide matches">
          {visible.map((row) => (
            <button
              type="button"
              key={row.id}
              role="option"
              id={'lookup-' + row.number}
              aria-selected={row === active}
              tabIndex={-1}
              onClick={() => choose(row.id)}
            >
              <small>
                #{row.number} · {row.kind} · {row.status}
              </small>
              <strong dir="auto">{row.title}</strong>
              {(row.finish || row.area) && <span>{[row.area, row.finish].filter(Boolean).join(' · ')}</span>}
            </button>
          ))}
        </div>
        {!active && (
          <div className="lookup-empty">
            <strong>No matches here</strong>
            <p>Try a shorter clue or a visible name. Protected names stay hidden.</p>
            <button
              type="button"
              onClick={() => {
                change('', 'all')
                input.current.focus()
              }}
            >
              Reset search
            </button>
          </div>
        )}
        {visible.length < results.length && (
          <button
            type="button"
            className="lookup-more"
            onClick={() => {
              show(visible.length + pageSize)
              setCursor(results[visible.length].id)
              input.current.focus({ preventScroll: true })
            }}
          >
            Show more · {results.length - visible.length} left
          </button>
        )}
      </div>
    </dialog>
  )
}
