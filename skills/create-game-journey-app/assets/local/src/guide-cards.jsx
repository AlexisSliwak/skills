import React, { useMemo, useState } from 'react'
import { creditWitness } from '../server/progress'
import { optionLabel, historyModel } from '../server/contexts'
import { priorityOptions } from './guidance.js'
import { Before } from './deadlines.jsx'
import { helpFor, setPanel } from './disclosure.js'

export function Inspection({ question, propose }) {
  const { id, label, cue, options, evidence } = question
  const answer = (value) => propose({ [id]: value })
  return (
    <section className="inspection" data-question={id} aria-labelledby="inspect-title">
      <small className="eyebrow">
        <svg viewBox="0 0 24 24" aria-hidden="true" width="18" height="18">
          <circle cx="10" cy="10" r="6.5" />
          <path d="m15 15 6 6M8 10h4m-2-2v4" />
        </svg>
        Check before you act
      </small>
      <h1 id="inspect-title">{label}</h1>
      <p>{cue}</p>
      {options.length <= 4 ? (
        <div role="group" className="answers" aria-label={label}>
          {options.map(([key, name]) => (
            <button type="button" key={key} data-answer={key} onClick={() => answer(key)}>
              {name}
            </button>
          ))}
        </div>
      ) : (
        <select aria-label={label} value="" onChange={(e) => answer(e.target.value)}>
          <option disabled value="">
            Choose what you see
          </option>
          {options.map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      )}
      <small>
        {evidence
          ? 'Only record what you can confirm. You’ll review any new checks before saving.'
          : 'Your answer updates this route. If you’re unsure, leave it open.'}
      </small>
    </section>
  )
}

export function CreditNote({ total, known, original, label, guarded }) {
  const [open, setOpen] = useState(false)
  const proof = useMemo(() => open && creditWitness(known, total.credits, total.count), [open, known, total])
  const { identified, unnamed } = total
  return (
    <details className="credit-note" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <b>{identified} matched by name</b>
        <span>{unnamed} unnamed</span>
      </summary>
      <p>
        {total.finished
          ? 'Your records already prove this goal. Matching the remaining names is optional.'
          : 'These records prove a minimum. Compare the individual entries with your game before repeating anything.'}
      </p>
      {proof && (
        <>
          <small>What proves the count</small>
          <ul>
            {proof.sources.map((id) => (
              <li key={id}>
                <a href={'#fact-' + id}>{label(id)}</a>
              </li>
            ))}
            {Object.entries(proof.context).map(([axis, value]) => {
              const id = historyModel(original).axes[axis].key
              return (
                <li key={axis}>
                  {label(id)} · {optionLabel(original, id, value, label, guarded)}
                </li>
              )
            })}
          </ul>
        </>
      )}
      <small>Unknown entries stay unchecked until there’s evidence for a specific one.</small>
    </details>
  )
}

export function PlanButton({ step, status, edit, next }) {
  const saved = status === 'later' || status === 'pin'
  const name = status === 'later' ? 'Saved for later' : saved ? 'Priority' : 'Plan'
  return (
    <button
      type="button"
      className="plan-button"
      data-plan={next ? undefined : step.id}
      data-intent={status}
      aria-label={name + ' · ' + step.title}
      title={name}
      onClick={() => edit(step.id)}
    >
      <svg viewBox="0 0 24 24" aria-hidden="true" width="19" height="19">
        {status === 'later' ? (
          <>
            <circle cx="12" cy="12" r="9" />
            <path d="M12 7v5l3 2" />
          </>
        ) : (
          <path fill={saved ? 'currentColor' : 'none'} d="M6 4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v17l-6-4-6 4Z" />
        )}
      </svg>
      {next && name}
    </button>
  )
}

export function PriorityPanel({ entry, catalog, guide, progress, direct, goal, label, stale, apply, close }) {
  const options = useMemo(
    () => (stale ? [] : priorityOptions(catalog, progress, direct, goal, entry.id)),
    [catalog, progress, direct, goal, entry.id, stale],
  )
  const resume = direct[entry.id]?.status === 'later'
  const labels = {
    pin: 'Make priority',
    later: 'Save for later',
    todo: resume ? 'Resume step' : 'Clear priority',
  }
  return (
    <div className="priority-options">
      <h3>{entry.title}</h3>
      {!options.length ? (
        <p role="status">This entry changed. Close and review the latest version.</p>
      ) : (
        <>
          <p>Priorities move up when safe. Save for later pauses suggestions for this step.</p>
          <Before step={entry} guide={guide} progress={progress} />
          {entry.window && (
            <p className="warning">
              <b>{entry.window.advisory ? 'Suggested pause' : 'Deadline still applies'}</b> ·{' '}
              {entry.window.landmark}
            </p>
          )}
          {options.map(({ status, next }) => (
            <button type="button" key={status} onClick={() => apply(status)} aria-label={labels[status]}>
              <strong>{labels[status]}</strong>
              <small>{next ? 'Up next · ' + label(next) : 'No immediate step'}</small>
            </button>
          ))}
          <small>This tracker shares your plan across devices. Checks stay the same.</small>
        </>
      )}
      <button type="button" onClick={close}>
        Close
      </button>
    </div>
  )
}

export function Priorities({ entries, direct, edit }) {
  if (!entries.length) return null
  const pinned = entries.filter((s) => direct[s.id].status === 'pin').length
  return (
    <details className="priorities">
      <summary>
        Your plan ·{' '}
        {[pinned && pinned + ' pinned', entries.length > pinned && entries.length - pinned + ' later']
          .filter(Boolean)
          .join(' · ')}
      </summary>
      {entries.map((s) => (
        <button type="button" key={s.id} onClick={() => edit(s.id)}>
          <span>{s.title}</span>
          <small>{direct[s.id].status === 'pin' ? 'Priority' : 'Saved for later'}</small>
        </button>
      ))}
    </details>
  )
}

// A situation is a request for help. Opening the answer records only which
// text to disclose, even if the instructions describe a checkable outcome.
export function StepHelp({ step, label, prefs, setProtection, close, standalone = false }) {
  const cards = helpFor(step, prefs)
  const [expanded, expand] = useState(
    () => standalone || (prefs.mode !== 'off' && cards.some((card) => card.steps)),
  )
  if (!cards.length) return null
  return (
    <details className="step-help" open={expanded} onToggle={(e) => expand(e.currentTarget.open)}>
      <summary>Need a hand?</summary>
      {cards.map(({ key, cue, steps, link }) => (
        <div key={key} className="help-card">
          {prefs.mode === 'off' ? (
            <b>{cue}</b>
          ) : (
            <button
              type="button"
              aria-expanded={!!steps}
              onClick={() => setProtection(setPanel(prefs, key, !steps))}
            >
              {cue}
              <span aria-hidden="true">{steps ? '−' : '+'}</span>
            </button>
          )}
          {steps && (
            <ol>
              {steps.map(({ action, expect }, index) => (
                <li key={index}>
                  {action}
                  <small>{expect}</small>
                </li>
              ))}
            </ol>
          )}
          {link && (
            <a href={'#fact-' + link} onClick={close}>
              See also · {label(link)}
            </a>
          )}
        </div>
      ))}
      {prefs.mode !== 'off' && <small>Only the hints you open stay visible on this tracker.</small>}
    </details>
  )
}
