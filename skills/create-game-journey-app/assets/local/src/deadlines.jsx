import React from 'react'
import { cutoffAt, muted, reminderKey, uncertainty } from '../server/deadlines'
import { accessProgress, availability, canRecordEvidence, cueFor, risks } from './planner'
import { visibleFinish } from './disclosure'

const states = {
  hold: 'Check conditions',
  choice: 'Review choice',
  soon: 'During this visit',
  later: 'Requirements',
  past: 'Past · verify',
  return: 'Later visit',
  verify: 'Verify first',
  excluded: 'Different path',
  done: 'Recorded',
}

export function Decision({ step }) {
  const c = step.consequence
  return c ? (
    <div className="warning">
      <strong>{c.title}</strong>
      <p>
        {c.cue}. {c.effect}
      </p>
      <p dir="auto">{c.action}</p>
    </div>
  ) : null
}

export function Before({ guide, progress, step }) {
  const stops = risks(guide, progress, step.id)
  if (!stops.length) return null
  return (
    <div className="warning">
      <strong>{stops.every((s) => s.window.advisory) ? 'Suggested pause' : 'At risk if you continue'}</strong>
      {stops.map((s) => (
        <p key={s.id}>
          {s.title} · {cutoffAt(s.window, step.id, (k) => progress.known.has(k)) || s.window.landmark}
          <br />
          <small>
            {s.window.advisory && 'Timing tip. Availability later is uncertain. '}
            {s.window.impact}
          </small>
        </p>
      ))}
    </div>
  )
}

export function Requirements({ step, guide, known, label }) {
  function group(rule) {
    const { choices, confirmed, minimum } = accessProgress(guide, known, rule)
    const title =
      choices.length < minimum
        ? 'Check the current edition'
        : choices.length === minimum
          ? minimum === 1
            ? 'Required step'
            : 'All ' + minimum + ' required'
          : 'Any ' + minimum + ' of ' + choices.length
    return (
      <details className="required-checks">
        <summary>
          {title} · {confirmed} confirmed
        </summary>
        <ul>
          {choices.map((id) => (
            <li key={id}>
              <bdi>{label(id)}</bdi> · {known.has(id) ? 'Confirmed' : 'Unchecked'}
            </li>
          ))}
        </ul>
      </details>
    )
  }
  return (
    <>
      {!!step.access?.length && group({ from: step.access, minimum: step.access.length })}
      {!!step.accessAny?.length && group({ from: step.accessAny, minimum: 1 })}
      {step.accessCount && group(step.accessCount)}
    </>
  )
}

export function Opportunity({ guide, progress, s, label, check, propose, inspect }) {
  const w = s.window
  const has = (id) => progress.known.has(id)
  const status = availability(guide, progress.known, s)
  if (status === 'excluded')
    return (
      <details className="window">
        <summary>
          <span>{s.title}</span>
          <small>{states.excluded}</small>
        </summary>
        <p>
          Your recorded choice rules out this path in the current tracker. If the choice is wrong, correct it
          in History.
        </p>
        <p>{w.recovery}</p>
      </details>
    )
  const quiet = muted(s, progress.items)
  const finish = visibleFinish(s)
  const critical = w.priority === 'critical'
  const next = cueFor(s, progress.known)
  const question = uncertainty(w, has)
  return (
    <details className={'window ' + (critical ? 'critical' : '')}>
      <summary>
        <span>{s.title}</span>
        <small>
          {quiet ? 'Muted' : states[status]} ·{' '}
          {status === 'past'
            ? 'Check history'
            : critical
              ? 'At risk'
              : w.advisory
                ? 'Timing tip'
                : 'Limited visit'}
        </small>
        {status !== 'past' && (
          <b>
            {status === 'verify'
              ? w.advisory
                ? 'Check whether this is still available'
                : 'Confirm your earlier progress before continuing'
              : status === 'return'
                ? w.pause.reason
                : next}
          </b>
        )}
        {status !== 'past' && w.stops?.map(({ all, label: cue }) => <b key={all.join(' ')}>Or · {cue}</b>)}
      </summary>
      <p>
        <b>When</b> · {w.when}
      </p>
      <p dir="auto">{s.description}</p>
      {!s.covered && <Requirements step={s} guide={guide} known={progress.known} label={label} />}
      <p>
        <b>
          {status === 'past'
            ? 'Original cutoff'
            : w.advisory
              ? 'Suggested pause'
              : w.stops
                ? 'First of these cutoffs'
                : 'Last chance'}
        </b>
      </p>
      <ul>
        <li>{w.landmark}</li>
        {w.stops?.map(({ all, label: cue }) => (
          <li key={all.join(' ')}>
            {cue}
            {all.length > 1 && (
              <small>
                {' '}
                · {all.filter(has).length} of {all.length} confirmed
              </small>
            )}
          </li>
        ))}
      </ul>
      {w.advisory && <p>You may still be able to do this later. Check in the game if you’ve moved on.</p>}
      {status !== 'past' && <p>{w.impact}</p>}
      {w.affects?.length > 0 && (
        <p>
          <b>Depends on this</b> · {w.affects.map(label).join(' → ')}
        </p>
      )}
      {status !== 'past' && w.pause && (
        <p>
          <b>Return</b> · {w.pause.reason}
        </p>
      )}
      {status === 'verify' && (
        <p className="caution">
          {question?.label ||
            'Check the earlier encounter first. An unrecorded step may already have happened.'}
        </p>
      )}
      {status === 'past' && (
        <p className="caution">
          Only record this if you already did it. Crossing a deadline never proves you missed it.
        </p>
      )}
      <p>
        <b>Recovery</b> · {w.recovery}
      </p>
      <div className="tools">
        {finish && (
          <span className="finish">
            <b>Check when</b> · {finish}
          </span>
        )}
        <button disabled={!canRecordEvidence(guide, progress.known, s)} onClick={() => check(s.id)}>
          {s.covered && !finish ? 'Reveal visit' : 'Confirm original visit'}
        </button>
        {s.covered && finish && <button onClick={() => inspect(s.id)}>Reveal visit</button>}
        {!critical && (
          <button onClick={() => propose({ [reminderKey(s.id)]: quiet ? 'todo' : 'off' })}>
            {quiet ? 'Restore reminder' : 'Mute reminder'}
          </button>
        )}
      </div>
    </details>
  )
}

export function OrderNotice({ plan, label, rows }) {
  if (!plan) return null
  const { id, status, paths } = plan
  const revealed = (key) => !rows.find((row) => row.id === key)?.covered
  const canList = status !== 'conditions' && revealed(id) && paths.every((path) => path.every(revealed))
  return (
    <aside className="scope-note" data-order={id} data-status={status}>
      <b>
        {status === 'conditions'
          ? 'Check the rules for '
          : status === 'verify'
            ? 'Verify the order for '
            : 'Order matters for '}
        {label(id)}
      </b>
      {canList && paths.map((path, i) => <span key={i}>{path.map(label).join(' → ')}</span>)}
      <span>
        {status === 'conditions'
          ? 'Confirm which rules applied when you played. The required order may differ.'
          : status === 'verify'
            ? 'Check the result in the game. The order of your taps here can’t prove which action happened first.'
            : canList
              ? 'Complete these actions in order. Check the result in the game.'
              : 'Follow the order in the guide. Check the result in the game.'}
      </span>
      <a href={'#fact-' + id}>Find this check</a>
    </aside>
  )
}

export const decisionLabels = {
  order: 'Verify the order before continuing',
  closing: 'Past this point · stays unconfirmed',
  pausing: 'Check the return path',
  reopening: 'Window restored on the tracker',
  crossing: 'Irreversible choice',
  verify: 'Check the game before continuing',
}
export function decisionDetail(step, kind, known) {
  if (kind === 'order')
    return 'An earlier action is unconfirmed. Check whether it happened before this one. Recording it later is fine.'
  const w = step?.window
  const has = (id) => known.has(id)
  if (kind === 'crossing' && step?.consequence) {
    const { cue, effect, action } = step.consequence
    return cue + '. ' + effect + ' ' + action
  }
  if (!w)
    return kind === 'verify'
      ? 'This may close under some rules. Check your conditions before continuing.'
      : ''
  if (kind === 'verify') return uncertainty(w, has)?.label || w.impact
  if (kind === 'pausing') return w.pause?.reason || 'Return before the final visit.'
  if (kind === 'reopening') return 'Check the conditions again. Only the tracker changed.'
  if (kind === 'closing') {
    const stop = w.stops?.find(({ all }) => all.every(has))
    return [stop?.label || w.landmark, w.impact, w.recovery].join(' · ')
  }
  return ''
}
