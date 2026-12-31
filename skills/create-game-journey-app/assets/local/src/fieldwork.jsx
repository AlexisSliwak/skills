import React, { useMemo, useRef, useState } from 'react'
import { durationRange } from './duration'
import { decisionDetail, decisionLabels } from './deadlines'
import { fieldReport, planLimit, projectPlan } from './fieldwork.js'
import { cueFor, goalsFor, pastOption } from './planner'
import { optionLabel } from '../server/contexts'
import { protectCatalog, protectNext } from './spoilers'
import './fieldwork.css'

const healthNames = {
  conditions: 'Check conditions',
  conflict: 'Records disagree',
  empty: 'Nothing to track',
  reached: 'Goal reached',
  blocked: 'Blocked on this run',
  verify: 'Verify earlier progress',
  window: 'Time-sensitive steps open now',
  waiting: 'Waiting for another visit',
  open: 'No known blocker',
}
const healthText = {
  conditions: 'Select the missing conditions to confirm which checks count. Your recorded progress is safe.',
  conflict: 'Correct the conflicting checks first. Nothing can be judged as lost until they agree.',
  empty: 'This goal has no checks under the current rules.',
  reached: 'Your records meet the requirements for this goal.',
  blocked: 'Your confirmed checks rule out part of this goal. The remaining checks are listed below.',
  verify: 'Check the event order or cutoff in the game. A blank check doesn’t prove a miss.',
  window: 'Check the timing of these visits before moving on.',
  waiting: 'The remaining checks need a later visit or different conditions.',
  open: 'Review the remaining checks below. Mark only what you can confirm.',
}
const groupNames = {
  window: 'Time-sensitive',
  ready: 'Can progress now',
  alternate: 'Alternate source',
  choice: 'Your decision',
  later: 'Needs earlier steps',
  waiting: 'Next visit',
  verify: 'Verify in the game',
  deferred: 'You saved for later',
  conditions: 'Needs different conditions',
  blocked: 'Ruled out on this run',
  unknown: 'Waiting for corrected records',
}
const barrierNames = {
  hold: 'Check whether this is available before continuing',
  later: 'Needs an earlier step',
  return: 'Closed until a later visit',
  original: 'Use the original source first',
  past: 'The cutoff has passed. Verify it in the game',
  verify: 'Verify earlier progress first',
  verifyCredit: 'Match this entry to your record before planning a repeat',
  excluded: 'Another path is recorded',
  funds: 'Not enough to pay',
  balance: 'Check the starting balance first',
  unpriced: 'Confirm the missing price or payout in game',
}
const skippedNames = {
  done: 'Already confirmed by this point',
  unsupported: 'Unavailable under the current rules',
  conflict: 'Conflicts with a recorded or planned check',
}
const impactNames = {
  removed: 'No longer available',
  restored: 'Available again',
  moved: 'Location or source changes',
  time: 'Minutes',
  price: 'Price',
  payout: 'Payout',
}
const affordNames = {
  yes: 'You can pay',
  unsure: 'Depends on an earlier price that isn’t listed',
  unknown: 'Balance or price unknown',
}
// Reviewed names only. A resource missing here stays generic while spoilers are hidden.
const band = (t) => (t ? durationRange(t) : 'Time not estimated')
const plural = (n, one) => n + ' ' + one + (n === 1 ? '' : 's')
const hasPrice = ({ cost }) => cost && (cost.spend.length || cost.earn.length || cost.unknown)

function reviewChecks() {
  const menu = document.querySelector('.focus-menu')
  if (!menu) return
  menu.open = true
  const summary = menu.querySelector('summary')
  summary.focus({ preventScroll: true })
  summary.scrollIntoView({ block: 'center' })
}

// The full reachability report and branch simulations are expensive on a
// large catalog. Compute them only while requested. Closing drops all drafts.
export function Fieldwork({ stats, ...props }) {
  const [open, setOpen] = useState(false)
  if (!stats.total && !stats.pending && !stats.countLimited) return null
  const summary = stats.countLimited
    ? 'Review records'
    : stats.pending
      ? 'Check conditions'
      : stats.finished
        ? 'Goal reached'
        : (stats.unnamed ? 'Up to ' : '') + (stats.total - stats.count) + ' left'
  return (
    <details
      className="fieldwork"
      onToggle={(e) => {
        if (e.target === e.currentTarget) setOpen(e.currentTarget.open)
      }}
    >
      <summary>
        Field tools <small>{summary}</small>
      </summary>
      {open && <FieldContent {...props} />}
    </details>
  )
}

function FieldContent({ original, direct, progress, goal, guide, label, inspect, prefs, platform }) {
  const goalNames = Object.fromEntries(goalsFor(original, platform).map((g) => [g.id, g.label]))
  const [plan, setPlan] = useState([])
  const [funds, setFunds] = useState({})
  const [feasible, setFeasible] = useState(true)
  const sequence = useRef(null)
  function move(i, delta) {
    const destination = i + delta
    const next = [...plan]
    next.splice(destination, 0, ...next.splice(i, 1))
    setPlan(next)
    requestAnimationFrame(() => sequence.current?.children[destination]?.focus())
  }
  const health = useRef(null)
  const whatIf = useRef(null)
  function remove(next) {
    setPlan(next)
    requestAnimationFrame(() => (whatIf.current ?? health.current)?.focus())
  }
  const report = useMemo(() => fieldReport(original, direct, goal), [original, direct, goal])
  const preview = useMemo(() => {
    if (!original.steps.length) return null
    // A blank field is unknown, never zero.
    const typed = Object.entries(funds).filter(([, text]) => text.trim() !== '')
    const balance = Object.fromEntries(typed.map(([key, text]) => [key, Number(text)]))
    return projectPlan(original, direct, goal, plan, { balance, feasible })
  }, [original, direct, goal, plan, funds, feasible])
  const showPreview =
    preview && (preview.actions.length > 0 || preview.candidates.length > 0 || preview.choices.length > 0)
  const priced = preview && (preview.actions.some(hasPrice) || preview.candidates.some(hasPrice))
  const candidates = preview?.candidates.filter(
    (c) => !preview.branches.some((group) => group.some((o) => o.id === c.id)),
  )
  const row = (id) => [...guide.steps, ...guide.awards].find((s) => s.id === id)
  // Re-adding a skipped step moves it to the end instead of repeating it. A
  // condition can change back later in the same plan. The pressed button often
  // disappears, so keep keyboard focus here without scrolling a phone.
  function add({ type, id, value }) {
    const kept = type === 'context' ? plan : plan.filter((k) => k.id !== id)
    setPlan([...kept, type === 'context' ? { type, id, value } : { type, id }])
    requestAnimationFrame(() => whatIf.current?.focus({ preventScroll: true }))
  }
  const names = (ids) => ids.map(label).join(' · ')
  const valueName = (id, value) => optionLabel(original, id, value, label, prefs.mode !== 'off')
  const nameOf = (entry) =>
    entry.type === 'context' ? label(entry.id) + ' · ' + valueName(entry.id, entry.value) : label(entry.id)
  const resource = (key, n = 2) => {
    const unit = original.resources?.[key]
    return (
      (n === 1 ? unit?.one : unit?.many) || (prefs.mode === 'off' ? key : n === 1 ? 'resource' : 'resources')
    )
  }
  const amounts = (list) => list.map(([key, n]) => n + ' ' + resource(key, n)).join(' + ') || 'Not listed'
  const shortage = (list) => list.map(([key, n]) => n + ' more ' + resource(key, n)).join(' + ')
  const price = ({ spend, earn, unknown }) =>
    [
      spend.length > 0 && 'Costs ' + amounts(spend),
      earn.length > 0 && 'Pays ' + amounts(earn),
      unknown && 'Price not listed',
    ]
      .filter(Boolean)
      .join(' · ')
  const impact = ({ id, kind, before, after }, i) => {
    const show = kind === 'time' ? (n) => n ?? 'unknown' : amounts
    return (
      <p key={id + kind + i} className={kind === 'removed' ? 'fieldwork-risk' : ''}>
        <b>{impactNames[kind]}</b> · {label(id)}
        {before !== undefined && ' · ' + show(before) + ' → ' + show(after)}
      </p>
    )
  }
  // Projected facts never reach the disclosure layer. Only reviewed reasons show.
  const reason = (text) =>
    prefs.mode === 'off' || guide.safeReasons?.includes(text) ? text : 'These checks can’t happen together.'
  const link = (id) => (
    <span className="fieldwork-link">
      <a href={'#fact-' + id}>{label(id)}</a>
      <button
        type="button"
        className="reveal"
        aria-label={(row(id)?.covered ? 'Reveal ' : 'Details for ') + label(id)}
        onClick={() => inspect(id)}
      >
        {row(id)?.covered ? 'Reveal' : 'Details'}
      </button>
    </span>
  )
  const recovery = (r) => {
    // A step saved for later still shows the cutoff or return visit behind it.
    const { status, via } = r.alert || r
    const w = row(via)?.window
    if (status === 'blocked')
      return (
        <>
          Ruled out by {names(r.causes) || 'the recorded conditions'}. If that check is a mistake, correct it
          here. If it happened, use a separate earlier game save or a new run.
        </>
      )
    if (r.verifyCredit) return 'Check for a matching entry first. It may already count.'
    if (r.ordered)
      return status === 'conditions'
        ? 'Confirm which rules applied when you played.'
        : 'Check whether you completed the required actions in order. Recording them separately leaves the order unknown.'
    if (status === 'verify') return w?.recovery || 'Check your log and inventory in the game.'
    if (status === 'waiting') return w?.pause?.reason
    if (status === 'window')
      return w && (w.advisory ? 'Timing tip · ' : '') + cueFor(row(via), progress.known)
    if (status === 'conditions') return 'Not available under the rules you selected. Saved checks stay.'
    return null
  }
  const credit = (r) => {
    const detail = recovery(r)
    return (
      <li key={r.id}>
        {link(r.id)}
        {detail && <p>{detail}</p>}
        {r.quiet && <small>Reminder muted</small>}
        {r.action && r.action !== r.id && (
          <p>
            {r.status === 'blocked' ? 'Review' : r.status === 'verify' ? 'Check first' : 'Start with'}{' '}
            <a href={'#fact-' + r.action}>{label(r.action)}</a>
          </p>
        )}
      </li>
    )
  }
  const goalWindows = report.windows.filter((r) => r.inGoal && r.status !== 'blocked')
  const otherWindows = report.windows.filter((r) => !r.inGoal && r.status !== 'blocked')
  const blocked = report.remaining.filter((r) => r.status === 'blocked')
  const verifyChoice =
    report.status === 'verify' &&
    report.remaining.some((r) => pastOption(original, progress.known, r.alert?.via ?? r.via) === 'verify')
  const left = report.total - report.count
  const hasCleanup = report.groups.length > 0 || report.stops.length > 0 || report.otherPath.length > 0
  const warnings = (list) => (
    <ul>
      {list.map((r) => (
        <li key={r.id}>
          <small>
            {groupNames[r.status]} ·{' '}
            {r.critical ? 'At risk' : row(r.id)?.window?.advisory ? 'Timing tip' : 'Limited visit'}
            {r.deferred && ' · ' + groupNames.deferred}
          </small>
          {link(r.id)}
          <p>{recovery(r)}</p>
          {r.via !== r.id && (
            <p>
              Depends on <a href={'#fact-' + r.via}>{label(r.via)}</a>
            </p>
          )}
        </li>
      ))}
    </ul>
  )
  const projected = preview && protectCatalog(preview.view, direct, prefs).guide
  const next = preview?.next && protectNext(preview.next, projected, preview.known)
  const time = preview?.time
  const applied = preview?.actions.filter((a) => a.status === 'applied') || []
  const changed = applied.filter((a) => a.type === 'context').length

  const consequence = (action) =>
    ['crossing', 'order', 'closing', 'verify', 'pausing', 'reopening'].flatMap((kind) =>
      (action.effects[kind] || []).map((id) => (
        <p key={kind + id} className={kind === 'closing' || kind === 'crossing' ? 'fieldwork-risk' : ''}>
          <b>{decisionLabels[kind]}</b> · {label(id)}
          <br />
          <small>{decisionDetail(row(id), kind, preview.known)}</small>
        </p>
      )),
    )

  return (
    <>
      <div className="fieldwork-part">
        <h3 ref={health} tabIndex={-1}>
          Can I still finish?
        </h3>
        <p className={'fieldwork-status ' + report.status}>
          <b>{healthNames[report.status]}</b>
          <span>
            <bdi>{goalNames[goal]}</bdi>
            {report.total > 0 && ' · ' + report.count + ' / ' + report.total}
          </span>
        </p>
        <p>
          {report.status === 'blocked' && report.ceiling < report.total
            ? 'The rules allow at most ' +
              report.ceiling +
              ' of these ' +
              report.total +
              ' credits together. Check the focus or use a separate tracker for the other path.'
            : report.routeLimited || report.countLimited
              ? 'The remaining combinations exceed this guide’s search limit. Verify the entries in the game before committing.'
              : verifyChoice
                ? 'A past choice is confirmed. Check which option you chose in the game before recording it.'
                : report.unnamed && report.status === 'verify'
                  ? 'Part of the count is certain even though the names are unclear. Verify each match before planning a repeat.'
                  : healthText[report.status]}
        </p>
        {report.total > 0 && (report.status === 'reached' || !showPreview) && (
          <button type="button" onClick={reviewChecks}>
            Review goal checks
          </button>
        )}
        {report.status === 'conflict' &&
          progress.conflictDetails.map((c, i) => (
            <p key={i} role="alert">
              {reason(c.reason)} {names(c.assertions)}
            </p>
          ))}
        {blocked.length > 0 && (
          <>
            <h4>Ruled out · {blocked.length}</h4>
            <ul>{blocked.map(credit)}</ul>
            <p>This covers the current run only. Correcting a check here doesn’t change your game save.</p>
          </>
        )}
        {goalWindows.length > 0 && (
          <>
            <h4>Affects this goal · {goalWindows.length}</h4>
            {warnings(goalWindows)}
          </>
        )}
        {otherWindows.length > 0 && (
          <details>
            <summary>Outside this goal · {otherWindows.length}</summary>
            {warnings(otherWindows)}
          </details>
        )}
      </div>

      {showPreview && (
        <div className="fieldwork-part">
          <h3 ref={whatIf} tabIndex={-1}>
            What if?
          </h3>
          <p>Try changes without editing your tracker. Closing Field tools clears the preview.</p>
          {priced && (
            <>
              <div className="fieldwork-modes" role="group" aria-label="Plan assumptions">
                <button type="button" aria-pressed={feasible} onClick={() => setFeasible(true)}>
                  Within reach
                </button>
                <button type="button" aria-pressed={!feasible} onClick={() => setFeasible(false)}>
                  Assume funds
                </button>
              </div>
              <p>
                <small>
                  {feasible
                    ? 'Skip purchases until prices and funds are confirmed.'
                    : 'Assume missing funds or prices. Known shortfalls and closed paths still block a step.'}
                </small>
              </p>
            </>
          )}
          {preview?.conflicted && <p>Correct the conflicting checks before trying a plan.</p>}
          {preview?.actions.length > 0 && (
            <>
              <ol ref={sequence} className="fieldwork-plan">
                {preview.actions.map((action, i) => (
                  <li tabIndex={-1} key={i + action.id}>
                    <div className="fieldwork-link">
                      <b>{nameOf(action)}</b>
                      <button
                        type="button"
                        aria-label={'Remove ' + nameOf(action) + ' from preview'}
                        onClick={() => remove(plan.filter((_, n) => n !== i))}
                      >
                        Remove
                      </button>
                    </div>
                    {plan.length > 1 && (
                      <div className="fieldwork-order">
                        <span>
                          {i + 1} of {plan.length}
                        </span>
                        <button
                          type="button"
                          disabled={!i}
                          onClick={() => move(i, -1)}
                          aria-label={'Move ' + nameOf(action) + ' earlier'}
                        >
                          Earlier
                        </button>
                        <button
                          type="button"
                          disabled={i === plan.length - 1}
                          onClick={() => move(i, 1)}
                          aria-label={'Move ' + nameOf(action) + ' later'}
                        >
                          Later
                        </button>
                      </div>
                    )}
                    {action.status === 'applied' ? (
                      <>
                        {action.type !== 'context' && <small>{band(action.timing)}</small>}
                        {action.cost && price(action.cost) && (
                          <p>
                            {price(action.cost)}
                            {action.affordable && (
                              <>
                                <br />
                                <small>{affordNames[action.affordable]}</small>
                              </>
                            )}
                          </p>
                        )}
                        {action.impacts?.map(impact)}
                        {consequence(action)}
                      </>
                    ) : (
                      <p className="fieldwork-risk">
                        Skipped ·{' '}
                        {barrierNames[action.state] ||
                          (action.type === 'context' && action.status === 'done'
                            ? 'Already set by this point'
                            : skippedNames[action.status])}
                        .{action.cost && !action.short && ' ' + price(action.cost)}
                        {action.short &&
                          ' ' + price(action.cost) + '. You need ' + shortage(action.short) + '.'}
                        {action.details?.map((c, n) => (
                          <span key={n}> {reason(c.reason)}</span>
                        ))}
                        {action.causes.length > 0 && ' See ' + names(action.causes) + '.'}
                        {action.first &&
                          action.first !== action.id &&
                          ' Start with ' + label(action.first) + '.'}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
              <button type="button" onClick={() => remove([])}>
                Clear preview
              </button>
              <h4>Now compared with this plan</h4>
              <table>
                <thead>
                  <tr>
                    <th scope="col">Goal</th>
                    <th scope="col">Now</th>
                    <th scope="col">Plan</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.totals.map((t) => (
                    <tr key={t.goal}>
                      <th scope="row">{goalNames[t.goal]}</th>
                      <td>{t.before.join(' / ')}</td>
                      <td>{t.after.join(' / ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p>
                {healthNames[preview.status.before]} → {healthNames[preview.status.after]}
              </p>
              {preview.implied.length > 0 && (
                <p>
                  <b>Would also be confirmed</b> · {names(preview.implied)}
                </p>
              )}
              {preview.ruledOut.length > 0 && (
                <p className="fieldwork-risk">
                  <b>Would be ruled out on this run</b> · {names(preview.ruledOut)}
                </p>
              )}
              {(preview.money.length > 0 || preview.unpriced > 0) && <h4>Costs and rewards</h4>}
              {preview.money.map((m) => (
                <div className="fieldwork-money" key={m.key}>
                  <p>
                    <b>
                      Spend {m.spent} · Receive {m.earned}
                    </b>{' '}
                    · {resource(m.key)}
                    <br />
                    <small>
                      {m.end !== null
                        ? (preview.unpriced > 0 ? 'At most ' : '') + m.end + ' left after this plan'
                        : m.required > 0
                          ? 'Have at least ' + m.required + ' before you start'
                          : m.refused
                            ? 'Check your starting balance'
                            : 'Balance not needed'}
                    </small>
                  </p>
                  {(m.spent > 0 || m.refused || m.start !== null) && (
                    <label>
                      Starting balance · {resource(m.key)}
                      <input
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="any"
                        placeholder="Unknown"
                        value={funds[m.key] ?? ''}
                        onChange={(e) => setFunds({ ...funds, [m.key]: e.target.value })}
                      />
                    </label>
                  )}
                </div>
              ))}
              {preview.unpriced > 0 && (
                <p className="fieldwork-risk">
                  {plural(preview.unpriced, 'step')} without a listed price or payout. Check in the game
                  before you pay.
                </p>
              )}
              <p role="status">
                {plural(applied.length - changed, 'step')} previewed.{' '}
                {changed > 0 && plural(changed, 'condition') + ' changed. '}
                {time.estimated > 0 && durationRange(time) + '.'}
                {time.unestimated > 0 && ' ' + plural(time.unestimated, 'step') + ' without an estimate.'}
              </p>
              <p>
                {next ? (
                  <>
                    <b>Then</b> · {next.title} · {band(preview.next.timing)}
                    <br />
                    <small>{next.why}</small>
                  </>
                ) : preview.status.after === 'reached' ? (
                  preview.status.before === 'reached' ? (
                    'Your goal would stay complete.'
                  ) : (
                    'This plan would meet your goal.'
                  )
                ) : (
                  'No recommended step after this plan.'
                )}
              </p>
            </>
          )}
          {preview?.branches.map((options) => (
            <div key={options.map((o) => o.id).join()}>
              <h4>Choose one path</h4>
              <div className="fieldwork-branches">
                {options.map((option) => {
                  const last = option.actions.at(-1)
                  const total = option.totals.find((t) => t.goal === goal)
                  return (
                    <div key={option.id}>
                      <b>{label(option.id)}</b>
                      {last.status === 'applied' ? (
                        <>
                          <p>
                            {total && goalNames[goal] + ' · ' + total.after.join(' / ')}
                            <br />
                            {band(last.timing)}
                            {price(last.cost) && (
                              <>
                                <br />
                                {price(last.cost)}
                              </>
                            )}
                          </p>
                          <p className={option.ruledOut.length ? 'fieldwork-risk' : ''}>
                            {option.ruledOut.length
                              ? 'Rules out ' + names(option.ruledOut)
                              : 'Rules out nothing tracked'}
                          </p>
                          <button type="button" onClick={() => add(last)}>
                            Try this path
                          </button>
                        </>
                      ) : (
                        <p>{barrierNames[last.state] || skippedNames[last.status]}</p>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
          {candidates.length > 0 && (
            <>
              <h4>Add the next step</h4>
              <div className="fieldwork-add">
                {candidates.map((c) => (
                  <button type="button" key={c.id} onClick={() => add(c)}>
                    + {label(c.id)}
                    {price(c.cost) && <small>{price(c.cost)}</small>}
                    {c.short.length > 0 && <small>You need {shortage(c.short)}</small>}
                    {c.closing.length > 0 && <small>Passes {plural(c.closing.length, 'cutoff')}</small>}
                    {c.order.length > 0 && <small>Verify play order</small>}
                    {c.verify.length > 0 && <small>Check {plural(c.verify.length, 'possible cutoff')}</small>}
                  </button>
                ))}
              </div>
            </>
          )}
          {preview?.choices.length > 0 && (
            <>
              <h4>Change the conditions</h4>
              <div className="fieldwork-add">
                {preview.choices.map((c) => (
                  <button type="button" key={JSON.stringify([c.id, c.value])} onClick={() => add(c)}>
                    {nameOf(c)}
                  </button>
                ))}
              </div>
            </>
          )}
          {plan.length >= planLimit && <p>A preview holds {planLimit} entries. Remove one to add another.</p>}
          {priced && (
            <p>
              <small>
                Only listed prices and payouts are counted. Random drops aren’t. A balance you enter stays in
                this preview.
              </small>
            </p>
          )}
        </div>
      )}

      {hasCleanup && (
        <div className="fieldwork-part">
          <h3>
            Cleanup
            {left > 0 && ' · ' + (report.unnamed > 0 ? 'Up to ' : '') + left + ' left'}
          </h3>
          {left > 0 && report.unnamed > 0 ? (
            <p>
              {report.unnamed} already counted among {report.remaining.length} unmatched entries.
            </p>
          ) : (
            left > 0 &&
            report.remaining.length > left && (
              <p>
                Choose {left} more from these {report.remaining.length} possibilities.
              </p>
            )
          )}
          {report.stops.length > 0 && (
            <>
              <h4>Best next stops</h4>
              <ol>
                {report.stops.slice(0, 3).map((s) => (
                  <li key={s.id}>
                    {link(s.id)}
                    <small>
                      {s.verifyCredit ? 'Compare your record' : band(s.timing)}
                      {s.serves > 0 && ' · Helps ' + plural(s.serves, 'remaining check')}
                    </small>
                  </li>
                ))}
              </ol>
            </>
          )}
          {report.groups.map((group) => (
            <details key={group.status}>
              <summary>
                {groupNames[group.status]} · {group.rows.length}
              </summary>
              <ul>{group.rows.map(credit)}</ul>
            </details>
          ))}
          {report.otherPath.length > 0 && (
            <details>
              <summary>Other path · {report.otherPath.length} not counted</summary>
              <p>These depend on another path. Check the recovery options before committing.</p>
              <ul>{report.otherPath.map(credit)}</ul>
            </details>
          )}
        </div>
      )}
    </>
  )
}
