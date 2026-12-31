import React, { useState } from 'react'
import { durationRange } from './duration'
import { setPanel, visibleFinish } from './disclosure'
import {
  projectGuide,
  conditions,
  supportedScenario,
  panelKey,
  planKey,
  weightKey,
  settingKey,
} from '../server/contexts'
import { compareDecision, recommend } from './planner'
import { protectCatalog, protectNext } from './spoilers'

const entry = (guide, id) => guide.steps.find((s) => s.id === id)
function Comparison({
  decision: d,
  result,
  data,
  guide,
  prefs,
  setProtection,
  pick,
  change,
  priority,
  by,
  sort,
  inspect,
}) {
  const { recorded, unidentified, rows, weights } = result
  const panel = panelKey(d)
  const revealed = prefs.shown?.includes(panel)
  const protectedChoice = prefs.mode === 'strict' || (prefs.mode === 'guided' && d.protected)
  const hidden = protectedChoice && !revealed
  const label = (id) => {
    // A comparison grant is shared across settings. A changing name needs its own grant.
    const option = entry(data, id)
    return revealed && !option.adapt?.title ? option.title : entry(guide, id).title
  }
  const select = rows.find((r) => r.id === pick)
  const disclosure = protectedChoice && (
    <button
      type="button"
      className="reveal"
      aria-pressed={!!revealed}
      onClick={() => setProtection(setPanel(prefs, panel, !revealed))}
    >
      {revealed ? 'Hide decision details' : 'Show decision details'}
    </button>
  )
  if (recorded || unidentified) {
    const records = rows.filter((r) => (recorded ? r.id === recorded : r.phase === 'verify'))
    return (
      <div className="comparison" tabIndex={-1} id={panel}>
        <h3>{d.label}</h3>
        <p role="status">
          {recorded
            ? 'Your record confirms this choice. Review the entry below or check History to correct it.'
            : 'You already made this choice. Check your in-game record and mark only the option you used. Current settings can’t tell you which one it was.'}
        </p>
        {disclosure}
        <div className="targets">
          {records.map(({ id }) => {
            const finish = visibleFinish(entry(guide, id))
            return (
              <div key={id}>
                <a href={'#fact-' + id}>{label(id)}</a>
                {finish && <span className="finish">{finish}</span>}
              </div>
            )
          })}
        </div>
      </div>
    )
  }
  return (
    <div className="comparison" tabIndex={-1} id={panel}>
      <h3>{hidden ? d.label : d.title}</h3>
      <p dir="auto">{hidden ? d.safe : d.description}</p>
      {disclosure}
      {d.criteria.length > 1 && (
        <label>
          Top priority
          <select value={priority ?? ''} onChange={(e) => change(weightKey(d), e.target.value)}>
            {!d.priority && <option value="">Default weights</option>}
            {d.criteria.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="sort-options" role="group" aria-label="Rank options by">
        {[{ key: 'fit', label: 'Fit' }, ...d.criteria].map((c) => (
          <button key={c.key} type="button" aria-pressed={by === c.key} onClick={() => sort(c.key)}>
            {c.label}
          </button>
        ))}
      </div>
      {rows.map((r) => (
        <div className="fork-option" key={r.id}>
          <button
            type="button"
            className="choice-card"
            aria-pressed={pick === r.id}
            disabled={!!r.blocked}
            onClick={() => change(planKey(d), r.id)}
          >
            <span className="choice-heading">
              <strong>{label(r.id)}</strong>
              <small>
                {r.blocked || (r.rank == null ? 'Not enough data' : '#' + r.rank + ' · ' + r.score + ' fit')}
              </small>
            </span>
            <span className="choice-metrics">
              {d.criteria.map((c) => (
                <span key={c.key}>
                  <small>{c.label}</small>
                  {r.values[c.key] == null ? '—' : r.values[c.key] + (c.unit ? ' ' + c.unit : '')}
                  {r.ranks[c.key] != null && <small> #{r.ranks[c.key]}</small>}
                </span>
              ))}
            </span>
          </button>
          <p>
            {hidden ? r.safe : r.detail}
            {r.timing && !r.blocked && ' ' + durationRange(r.timing) + '.'}
            {r.phase === 'later' && !r.blocked && ' Plan ahead. Check the prerequisites first.'}{' '}
            <button type="button" className="reveal" onClick={() => inspect(r.id)}>
              Details
            </button>
          </p>
        </div>
      ))}
      <details className="weights">
        <summary>How fit is calculated</summary>
        <p>
          Each rating uses a fixed scale. The weighted average gives a score out of 100. Unknown ratings stay
          unranked.
        </p>
        {d.criteria.map((c) => (
          <p key={c.key}>
            <b>{c.label}</b> · {c.min}–{c.max} {c.unit} · {c.direction === 'min' ? 'lower' : 'higher'} is
            better · ×{weights[c.key]}
          </p>
        ))}
      </details>
      {select?.blocked && <p role="status">This plan cannot guide this goal. {select.blocked}.</p>}
      {pick && (
        <button type="button" onClick={() => change(planKey(d), '')}>
          Clear choice
        </button>
      )}
    </div>
  )
}

export function Decisions({ original, direct, progress, prefs, goal, propose, inspect, setProtection }) {
  const [draft, setDraft] = useState({})
  const [sort, sortBy] = useState({})
  const { settings = [], decisions = [] } = original
  if (!settings.length && !decisions.length) return null
  const saved = conditions(original, direct)
  const changes = {}
  const value = (key, fallback) => draft[key] ?? direct[key]?.status ?? fallback
  const change = (key, v) => setDraft({ ...draft, [key]: v })
  const set = (key, v, previous) => {
    if (v !== previous && (v || previous)) changes[key] = v || 'todo'
  }
  for (const s of settings) set(settingKey(s), value(settingKey(s), s.default), saved[s.id])
  const project = () => {
    if (!Object.keys(changes).length) return direct
    const result = { ...direct }
    for (const [key, v] of Object.entries(changes)) {
      if (v === 'todo') delete result[key]
      else result[key] = { status: v }
    }
    return result
  }
  const valid = supportedScenario(original, project())
  const data = valid ? projectGuide(original, project()) : null
  const guide = data && protectCatalog(data, direct, prefs).guide
  const comparisons = valid
    ? decisions.map((d) => {
        const key = planKey(d),
          weight = weightKey(d)
        const priority = value(weight, d.priority)
        const by = sort[d.id] || 'fit'
        const result = compareDecision(data, progress.known, goal, d, priority, by, project())
        const pick = result.recorded || value(key)
        const selected = result.rows.find((r) => r.id === pick)
        if (!result.recorded && !result.unidentified) {
          if (!selected?.blocked) set(key, pick, direct[key]?.status)
          set(weight, priority, direct[weight]?.status ?? d.priority)
        }
        return { decision: d, result, pick, priority, by }
      })
    : []
  const next = valid && protectNext(recommend(data, progress, project(), goal)[0], guide, progress.known)
  const labels = settings.flatMap(
    (s) => s.values[saved[s.id]] || (s.inspect ? [] : ['Choose ' + s.label.toLowerCase()]),
  )
  const review =
    comparisons.length > 0 && comparisons.every((c) => c.result.recorded || c.result.unidentified)
  const topic = decisions.length === 1 ? 'Review earlier choice' : 'Review earlier choices'
  return (
    <details className="fork">
      <summary>
        {review ? topic : decisions.length ? 'Compare routes' : 'Play conditions'}
        {labels.length > 0 && ' · ' + labels.join(' · ')}
      </summary>
      {settings.length > 0 && (
        <>
          <h3>Preview the rules</h3>
          <div className="fork-controls">
            {settings.map((s) => (
              <label key={s.id}>
                {s.label}
                <select
                  value={value(settingKey(s), s.default) ?? ''}
                  onChange={(e) => change(settingKey(s), e.target.value)}
                >
                  {!s.default && <option value="">Unknown</option>}
                  {Object.entries(s.values).map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          {valid && prefs.mode !== 'strict' && original.metrics?.length > 0 && (
            <p>
              {original.metrics
                .map(
                  (m) =>
                    m.label +
                    ' · ' +
                    (Object.hasOwn(data.scenario, m.by) ? (data.scenario[m.by] ?? 'Unavailable') : 'Unknown'),
                )
                .join(' · ')}
            </p>
          )}
        </>
      )}
      {!valid && <p role="alert">These conditions cannot be combined. Choose another combination.</p>}
      {comparisons.map((c) => (
        <Comparison
          key={c.decision.id}
          {...c}
          {...{ data, guide, prefs, setProtection, change, inspect }}
          sort={(key) => sortBy({ ...sort, [c.decision.id]: key })}
        />
      ))}
      {next && (
        <p className="fork-next">
          Preview · {next.title}
          {next.timing && ' · ' + durationRange(next.timing)}
        </p>
      )}
      {(!review || settings.length > 0) && (
        <>
          <p>
            {review
              ? 'These settings affect future recommendations. Your earlier checks stay the same.'
              : 'A plan changes recommendations. Only record what you actually do. History can restore these settings.'}
          </p>
          <div className="tools">
            <button
              type="button"
              className="primary"
              disabled={!valid || !Object.keys(changes).length}
              onClick={() => propose(changes)}
            >
              {review ? 'Save settings' : 'Save plan'}
            </button>
            <button
              type="button"
              onClick={() => {
                setDraft({})
                sortBy({})
              }}
            >
              Reset preview
            </button>
          </div>
        </>
      )}
    </details>
  )
}
