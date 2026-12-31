import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { protectCatalog, protectNext } from './spoilers'
import { setDisclosure, setSpoilerMode, visibleFinish } from './disclosure'
import { detailKey, entryKey } from '../server/visibility'
import { Media } from './media'
import { useLookup } from './lookup.jsx'
import { recordLabels } from './lookup.js'
import { focusOptions } from './focus'
import { BackupPanel } from './backup-panel'
import { VersionList, VersionEntries } from './records-ui.jsx'
import { allowedIds, profileOptions } from '../server/store'
import { duration, durationRange } from './duration'
import { Fieldwork } from './fieldwork.jsx'
import { splitRecovery, undoPatch, keepNewer, historyCurrent } from './recovery'
import { Playthroughs, RunLabel } from './playthroughs'
import {
  SkippedFields,
  RetiredFields,
  ConflictOptions,
  SaveGate,
  PendingNotice,
  HistoryFinder,
  useEarlierEntries,
  RecoveryStatus,
  conflictFields,
  useSelections,
  useHistoryPages,
  downloadJSON,
} from './sync-ui'
import { onlyFields, undoable, versionsFor } from '../server/changes'
import { apiPath, usePref, useSave, connectJourney, useVisibility } from './save'
import { Decisions } from './decisions'
import {
  projectGuide,
  supportedScenario,
  historyFields,
  scenarioFields,
  optionNames,
  optionLabel,
  platformOf,
  panelKey,
} from '../server/contexts'
import {
  Decision,
  Before,
  Opportunity,
  OrderNotice,
  Requirements,
  decisionDetail,
  decisionLabels,
} from './deadlines'
import { muted } from '../server/deadlines'
import { accessProgress, availability, canRecordEvidence } from './planner'
import { guidance, guideReading, canPlan, priorityChange } from './guidance.js'
import { Inspection, CreditNote, PlanButton, Priorities, PriorityPanel, StepHelp } from './guide-cards.jsx'
import { resolveProgress, reviewEffects } from '../server/progress'
import { examine, frozenSnapshot, restoreChanges, replayTimes } from '../server/events'
import './style.css'

const effectOrder = (kind) => (kind === 'crossing' ? 0 : decisionLabels[kind] ? 1 : 2)

async function read(path) {
  const r = await fetch(apiPath('/api/' + path))
  if (!r.ok) throw Error('Could not read ' + path)
  return r.json()
}
function Dialog({ title, children, cancel, className }) {
  const ref = useRef()
  useEffect(() => {
    const node = ref.current
    const opener = document.activeElement
    node.showModal()
    return () => {
      node.close()
      if (opener?.isConnected && document.activeElement === document.body)
        opener.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      className={className}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        e.stopPropagation()
        cancel()
      }}
    >
      <h2 dir="auto">{title}</h2>
      {children}
    </dialog>
  )
}

function Focus({ targets, goals, goal, choose, label, known }) {
  const selected = targets[goal]
  const current = goals.find((g) => g.id === goal)
  const several = goals.length > 1
  const count = (group) =>
    group.countLimited
      ? 'Check records'
      : group.pending
        ? 'Check conditions'
        : !group.total
          ? 'No applicable checks'
          : (group.unnamed && !group.finished ? '≥ ' : '') + group.count + ' / ' + group.total
  return (
    <details className="focus-menu" data-active={goal}>
      <summary>
        <span>
          {several ? 'Focus · ' : ''}
          <bdi>{current.label}</bdi>
        </span>
        <strong>{count(selected)}</strong>
        {!selected.pending && selected.total > 0 && (
          <progress
            aria-label={current.label}
            value={selected.count}
            max={selected.total}
            className={selected.unnamed ? 'partly-named' : undefined}
            aria-valuetext={
              selected.unnamed
                ? selected.count + ' confirmed, ' + selected.identified + ' matched by name'
                : undefined
            }
            style={
              selected.unnamed
                ? { '--matched': (100 * selected.identified) / selected.count + '%' }
                : undefined
            }
          />
        )}
      </summary>
      {several && (
        <>
          <div className="focus" role="group" aria-label="Journey focus">
            {goals.map(({ id, label, detail }) => (
              <button
                key={id}
                type="button"
                data-goal={id}
                aria-pressed={goal === id}
                onClick={(event) => {
                  choose(id)
                  event.currentTarget.closest('details').open = false
                }}
              >
                <span>
                  {label} <b>{count(targets[id])}</b>
                </span>
                <small>{detail}</small>
              </button>
            ))}
          </div>
          <small>Changing focus on this device keeps every check.</small>
        </>
      )}
      <div className="targets">
        <h3>What counts · {current.label}</h3>
        <p>{current.detail}</p>
        {current.minimum && <p>Any {current.minimum} distinct entries in this list count.</p>}
        {selected.rows.map((s) => (
          <a key={s.id} href={'#fact-' + s.id}>
            {known.has(s.id) ? '✓ ' : '○ '}
            {label(s.id)}
          </a>
        ))}
      </div>
      {selected.otherPath.length > 0 && (
        <div className="other-path">
          <b>Other path · {selected.otherPath.length}</b>
          <p>
            {current.perPath
              ? 'Counted separately on the selected path.'
              : 'These remain in this goal. Another path may be needed.'}
          </p>
          {selected.otherPath.map((s) => (
            <a key={s.id} href={'#fact-' + s.id}>
              {label(s.id)}
            </a>
          ))}
        </div>
      )}
    </details>
  )
}

function ProtectedText({ label, children, cover }) {
  const [visible, set] = useState(false)
  if (!cover) return children
  return (
    <span className="protected-text">
      {visible ? children : cover}{' '}
      <button type="button" className="reveal" aria-expanded={visible} onClick={() => set(!visible)}>
        {visible ? 'Hide' : 'Reveal'} {label}
      </button>
    </span>
  )
}

const names = { guided: 'Guided', strict: 'Strict', off: 'Off' }
function Protection({ preferences, notice, save, entries, close }) {
  const { mode, kept } = preferences
  const grants = new Set(kept)
  const active = [...entries.values()].filter((row) => grants.has(entryKey(row)))
  return (
    <Dialog title="Spoiler protection" cancel={close}>
      {notice && <p role="status">{notice}</p>}
      <button
        type="button"
        role="switch"
        aria-checked={mode !== 'off'}
        aria-label="Hide spoilers"
        className="protection-switch"
        onClick={() => save(setSpoilerMode(preferences, mode === 'off' ? 'guided' : 'off'))}
      >
        Hide spoilers <b>{mode === 'off' ? 'Off' : 'On'}</b>
      </button>
      {mode !== 'off' && (
        <>
          <div className="tools">
            {['guided', 'strict'].map((k) => (
              <button
                type="button"
                key={k}
                aria-pressed={mode === k}
                onClick={() => save(setSpoilerMode(preferences, k))}
              >
                {names[k]}
              </button>
            ))}
          </div>
          <p>
            {mode === 'strict'
              ? 'Names stay hidden even when checked. Ask for individual hints.'
              : 'Ordinary steps stay visible. Use the finish cue to recognize a protected event.'}
          </p>
          <p>
            Reveal one entry at a time. Close it to hide it again, or keep it visible on your devices. Timing
            warnings always stay on.
          </p>
          {(kept.length > 0 || !!preferences.shown?.length) && (
            <>
              <h3>Kept visible · {kept.length + (preferences.shown?.length ?? 0)}</h3>
              {active.map((row) => (
                <div className="tools" key={row.id}>
                  <b>{row.title}</b>
                  <button type="button" onClick={() => save(setDisclosure(preferences, row, false))}>
                    Hide
                  </button>
                </div>
              ))}
              {kept.length > active.length && <p>Some entries are visible only with other settings.</p>}
              {!!preferences.shown?.length && (
                <p>
                  Includes {preferences.shown.length} individually opened hints, comparisons or galleries.
                </p>
              )}
              <button type="button" onClick={() => save({ mode, kept: [] })}>
                Hide all again
              </button>
              <p>Changing protection level clears these exceptions.</p>
            </>
          )}
        </>
      )}
      {mode === 'off' && <p>All guide details are visible.</p>}
      <p>Devices using this tracker share these choices. Your progress stays the same.</p>
      <button type="button" className="primary" onClick={close}>
        Done
      </button>
    </Dialog>
  )
}

function UndoNotice({ undo, remember, children }) {
  const ref = useRef()
  useEffect(() => {
    const node = ref.current
    let timer
    const schedule = () => {
      clearTimeout(timer)
      if (
        document.hidden ||
        node.matches(':focus-within') ||
        (window.matchMedia('(hover:hover)').matches && node.matches(':hover'))
      )
        return
      timer = setTimeout(() => remember(null), 6000)
    }
    const events = ['pointerenter', 'pointerleave', 'focusin', 'focusout']
    for (const event of events) node.addEventListener(event, schedule)
    document.addEventListener('visibilitychange', schedule)
    schedule()
    return () => {
      clearTimeout(timer)
      for (const event of events) node.removeEventListener(event, schedule)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [undo, remember])
  return (
    <aside className="undo-note" role="status" ref={ref}>
      {children}
    </aside>
  )
}

function Journey({ guide: original, visibility }) {
  const save = useSave(),
    direct = save.items
  const catalog = useMemo(
    () => projectGuide(original, supportedScenario(original, direct) ? direct : {}),
    [original, direct],
  )
  const progress = useMemo(() => resolveProgress(original, direct), [original, direct])
  const viewing = useVisibility(visibility)
  const savedProtection = viewing.prefs,
    setProtection = visibility.change
  const { guide, prefs } = useMemo(
    () => protectCatalog(catalog, direct, savedProtection),
    [catalog, direct, savedProtection],
  )
  const [settings, configure] = useState(false)
  const [preview, selectPreview] = useState(null)
  const guarded = prefs.mode !== 'off'
  const catalogRows = useMemo(
    () => new Map([...catalog.steps, ...catalog.awards].map((s) => [s.id, s])),
    [catalog],
  )
  const find = (id) => catalogRows.get(id)
  const access = (row) => JSON.stringify([prefs.mode, prefs.kept.includes(entryKey(row)), detailKey(row)])
  const inspect = (id) => selectPreview(id ? { id, access: access(find(id)) } : null)
  // Recheck the actual subject before rendering. A remote setting change may
  // replace its title or solution without changing the progress ID.
  const peek = preview && preview.access === access(find(preview.id)) ? preview.id : ''
  useEffect(() => {
    if (preview && !peek) selectPreview(null)
  }, [preview, peek])
  const current = find(peek)
  const currentView = guide.steps.find((r) => r.id === peek) || guide.awards.find((r) => r.id === peek)
  const keep = (id, visible) => setProtection(setDisclosure(prefs, find(id), visible))
  const [pending, ask] = useState(null)
  const [undo, remember] = useState(null)
  const [proof, explain] = useState(null)
  const [runDialog, setRunDialog] = useState(false)
  const [planning, setPlanning] = useState(null)
  const [helpId, setHelp] = useState(null)
  const editPlan = (id) => setPlanning({ id, stamp: save.versions[id] })
  const planned = planning && guide.steps.find((s) => s.id === planning.id)
  const help = helpId && find(helpId)
  const [history, show] = useState(false)
  const [inspectVersion, selectVersion] = useState(null)
  const earlier = useEarlierEntries(save, inspectVersion)
  const [copying, copy] = useState(false)
  const {
    rows: log,
    more,
    newer,
    latest,
    load,
    busy,
    error: historyError,
    retry,
  } = useHistoryPages(save.revision, history)
  const [error, fail] = useState('')
  const [phone, setPhone] = useState(null)
  const rows = [...guide.steps, ...guide.awards]
  const options = optionNames(original)
  const namesById = useMemo(() => recordLabels(guide), [guide])
  const steps = new Set(guide.steps.map((s) => s.id))
  const priorities = guide.steps.filter(
    (s) => !progress.known.has(s.id) && ['later', 'pin'].includes(direct[s.id]?.status),
  )
  const label = (id) =>
    id.startsWith('reminder:')
      ? 'Reminder · ' + label(id.slice(9))
      : namesById.get(id) ||
        options[id] ||
        (id.startsWith('history:') && (guarded ? 'Historical observation' : id.slice(8))) ||
        (id === 'ctx-platform' ? 'Game platform' : guarded ? 'Other setting' : id)
  const recordIds = useMemo(
    () => new Set([...allowedIds(original).keys(), ...profileOptions(original).keys()]),
    [original],
  )
  const recordLabel = (id) => (recordIds.has(id) ? label(id) : 'Archived entry')
  const platform = platformOf(original, direct)
  const awardLabel = platform?.award || 'Awards'
  const primary = guide.steps.filter((s) => !s.window && !s.extra && !s.outside)
  const extras = guide.steps.filter((s) => s.extra && !s.window && !s.outside)
  const inactive = rows.filter((s) => s.outside)
  const activeAwards = guide.awards.filter((s) => !s.outside)
  const [preference, choose] = usePref('focus', original.defaultGoal || 'everything')
  const { goals, targets } = useMemo(
    () => focusOptions(catalog, progress.known, direct),
    [catalog, progress, direct],
  )
  const goal = goals.some((g) => g.id === preference)
    ? preference
    : goals.some((g) => g.id === 'everything')
      ? 'everything'
      : goals[0].id
  const stats = targets[goal]
  const reading = useMemo(() => guideReading(guide, progress.known, stats), [guide, progress.known, stats])
  const opened = current && reading(current)
  const { queue, order, decision, question, limited } = useMemo(
    () => guidance(catalog, progress, direct, goal, stats),
    [catalog, progress, direct, goal, stats],
  )
  const lookup = useLookup({ guide, prefs, known: progress.known, queue, awardLabel, history })
  const compare = () => {
    const element = document.getElementById(panelKey(decision))
    const container = element?.closest('details')
    if (!container) return
    container.open = true
    element.focus({ preventScroll: true })
    element.scrollIntoView({ block: 'start' })
  }
  const visits = guide.steps.filter((s) => s.window && !s.outside)
  const open = visits.filter((s) => !progress.known.has(s.id))
  const urgent = (s) =>
    !muted(s, direct) && ['verify', 'soon'].includes(availability(guide, progress.known, s))
  const opportunities = open
    .filter(urgent)
    .sort((a, b) => Number(b.window.priority === 'critical') - Number(a.window.priority === 'critical'))
  const other = open.filter((s) => !urgent(s))
  const warning = (s) => (
    <Opportunity key={s.id} {...{ guide, progress, s, label, check, propose, inspect }} />
  )
  const next = protectNext(queue[0], guide, progress.known)
  const upcoming = next && reading(next)
  const nextFinish = visibleFinish(next)
  const fact = (id) => {
    const k = id.startsWith('reminder:') ? id.slice(9) : id
    const row = find(k)
    const shown = rows.find((s) => s.id === k)
    if (!row || !guarded || !shown?.covered) return label(id)
    return (
      <ProtectedText
        key={access(row)}
        label="name"
        cover={
          <>
            {label(id)} {namesById.get(k) === shown.title && shown.finish}
          </>
        }
      >
        {k !== id ? 'Reminder · ' : ''}
        {row.title}
      </ProtectedText>
    )
  }
  const reason = (text) =>
    guarded && text && !guide.safeReasons.includes(text) ? (
      <ProtectedText key={prefs.mode} label="reason" cover="Confirmed by progress.">
        {text}
      </ProtectedText>
    ) : (
      text
    )
  const conflict = save.conflict
  const initialSkipped = useMemo(
    () => keepNewer(conflict, direct, save.versions),
    [conflict, direct, save.versions],
  )
  const choices = useSelections(conflict, initialSkipped)
  const eligible = conflict ? conflictFields(conflict, direct) : []
  const changes = Object.fromEntries(
    eligible.filter((k) => !choices.skipped.has(k)).map((id) => [id, conflict.edit.changes[id]]),
  )
  const times = onlyFields(conflict?.edit.times, changes)
  const review = conflict
    ? {
        edit: { ...conflict.edit, changes, times },
        proposal: conflict.invalid ? null : examine(original, direct, changes, Date.now(), false, times),
      }
    : pending
  const projected = review?.proposal && resolveProgress(original, review.proposal.next)
  const projectedGuide =
    projected && supportedScenario(original, review.proposal.next)
      ? protectCatalog(projectGuide(original, review.proposal.next), direct, prefs).guide
      : guide
  const scope = original.scope
  const notice =
    undo &&
    !review &&
    !lookup.panel &&
    !settings &&
    !runDialog &&
    !peek &&
    !proof &&
    !planned &&
    !help &&
    !inspectVersion
  useEffect(() => {
    read('phone')
      .then(setPhone)
      .catch(() => {})
  }, [])
  function commit({ edit, proposal }) {
    if (proposal.blocked) return
    const trigger = document.activeElement
    const follow =
      trigger?.matches(':focus-visible') &&
      (trigger.closest('.next-actions, .undo-note') ||
        (trigger.closest('dialog') && (edit.kind === 'undo' || (next && edit.changes[next.id] === 'done'))))
    const meta = {
      expected: proposal.expected,
      confirmed: proposal.effects,
      kind: edit.kind,
      times: edit.times,
      undoSource: edit.undoSource,
      at: conflict?.edit.at ?? Date.now(),
    }
    meta.versions = edit.stamps ?? versionsFor(proposal.expected, save.latestVersions())
    const receipt = conflict ? conflict.edit.request : save.apply(edit.changes, meta)
    if (conflict) save.resolveConflict({ ...meta, changes: edit.changes })
    else ask(null)
    const cleared = proposal.effects.lost.length
    const entries = edit.kind === 'undo' ? [] : proposal.entries
    const planOnly =
      entries.length > 0 &&
      entries.every(([id, from, to]) => steps.has(id) && from?.status !== 'done' && to?.status !== 'done')
    remember(entries.length || cleared ? { entries, at: meta.at, cleared, receipt, planOnly } : null)
    // A keyboard check can remove its own button. Keep the next Tab in the
    // guide, without taking focus from another control or an open review.
    if (follow)
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body || document.querySelector('dialog[open]')) return
        const action =
          document.querySelector('section[data-next] .next-actions .primary, .route-status') ||
          document.querySelector('.focus-menu > summary')
        action?.focus()
      })
  }
  function propose(changes, kind = 'change', times, skipped = [], partial = false, undoSource) {
    const proposal = examine(original, save.latest(), changes, Date.now(), false, times)
    if (!proposal.entries.length) return
    const update = {
      edit: {
        changes,
        kind,
        times,
        skipped,
        undoSource,
        stamps: versionsFor(proposal.expected, save.latestVersions()),
      },
      proposal,
    }
    if (proposal.needsReview || partial || skipped.length || ['restore', 'import'].includes(kind)) ask(update)
    else commit(update)
  }
  function reverse() {
    const { entries, at } = save.applied(undo.receipt) ?? undo
    const fresh = undoable(entries, save.latest(), save.latestVersions(), undo.receipt)
    const { changes, times, skipped } = undoPatch(original, fresh, at, save.latest())
    if (!Object.keys(changes).length) {
      show(true)
      remember(null)
      if (skipped.length) fail('These earlier values are archived. No changes were sent.')
      return
    }
    propose(changes, 'undo', times, skipped, fresh.length !== entries.length)
  }
  async function restore(row) {
    try {
      const data = await read('history/' + row.revision + '?snapshot=1')
      const snapshot = frozenSnapshot(data.items, row.observed ?? row.time)
      const current = save.latest()
      const { changes, skipped } = splitRecovery(original, restoreChanges(current, snapshot), current)
      if (!Object.keys(changes).length) {
        fail(
          skipped.length
            ? 'Only unsupported fields differ. This save is unchanged.'
            : 'This version already matches your save.',
        )
        return
      }
      propose(changes, 'restore', replayTimes(changes, snapshot), skipped)
    } catch (e) {
      fail(e.message)
    }
  }
  function canRecord(step) {
    return canRecordEvidence(catalog, progress.known, step)
  }
  function check(id, seen = false) {
    const selected = rows.find((s) => s.id === id)
    if (!seen && selected?.covered && !selected.finish) {
      inspect(id)
      return
    }
    if (progress.proofs[id]) explain(id)
    else propose({ [id]: progress.known.has(id) ? 'todo' : 'done' })
  }
  function applyPriority(status) {
    const change = priorityChange(original, planning, status, save.latest(), save.latestVersions())
    setPlanning(null)
    if (!change) {
      fail('This entry changed. Review its current state and try again.')
      return
    }
    fail('')
    propose(change)
  }
  function row(s) {
    const state = availability(guide, progress.known, s)
    const finish = visibleFinish(s)
    const recordable = canRecord(find(s.id))
    const done = progress.known.has(s.id)
    const requirement =
      !done &&
      !s.covered &&
      !s.pending &&
      !s.outside &&
      s.accessCount &&
      accessProgress(guide, progress.known, s.accessCount)
    const prior = direct[s.id]?.status
    const plan = steps.has(s.id) && canPlan(state, prior) && (steps.size > 1 || prior)
    const hasHelp = s.covered && !s.outside && !s.pending && catalogRows.get(s.id)?.help?.length
    return (
      <div
        key={s.id}
        tabIndex={-1}
        className={lookup.active === s.id ? 'check-line lookup-hit' : 'check-line'}
      >
        {lookup.active === s.id && lookup.back}
        <button
          disabled={!done && !recordable}
          id={'fact-' + s.id}
          className="row"
          aria-pressed={done}
          onClick={() => check(s.id)}
        >
          <span>{done ? '✓' : '○'}</span>
          <span>
            <bdi>{s.title}</bdi>
            {requirement && (
              <span className="access-progress">
                {requirement.confirmed} confirmed · {requirement.minimum} required
              </span>
            )}
            {finish && (
              <span className="finish" dir="auto">
                {finish}
              </span>
            )}
          </span>
          <small>
            {s.covered && !s.finish ? 'Reveal · ' : ''}
            {done
              ? 'Checked'
              : prior === 'pin'
                ? 'Priority'
                : prior === 'later'
                  ? 'Saved for later'
                  : s.pending && recordable
                    ? 'Check past result'
                    : state === 'hold'
                      ? s.hold || 'Check conditions'
                      : stats.verify.has(s.id) && !s.outside
                        ? 'Check record'
                        : state === 'outside'
                          ? 'Outside this scope'
                          : state === 'verify'
                            ? 'Verify earlier steps'
                            : state === 'return'
                              ? 'Next visit'
                              : state === 'excluded'
                                ? 'Other path chosen'
                                : state === 'choice'
                                  ? 'Your choice'
                                  : state === 'past'
                                    ? 'Visit unconfirmed'
                                    : state === 'recover'
                                      ? s.method.place
                                      : state === 'later'
                                        ? 'Later'
                                        : s.area || ''}
          </small>
        </button>
        <div className="line-actions">
          {plan && <PlanButton step={s} status={prior} edit={editPlan} />}
          {!!hasHelp && (
            <button
              type="button"
              className="reveal"
              aria-label={'Help · ' + s.title}
              onClick={() => setHelp(s.id)}
            >
              Help
            </button>
          )}
          {recordable && s.covered && finish && (
            <button
              type="button"
              className="reveal"
              onClick={() => inspect(s.id)}
              aria-label={'Reveal ' + label(s.id)}
            >
              Reveal
            </button>
          )}
          {recordable && !s.covered && (
            <button
              type="button"
              className="reveal"
              aria-label={'Details · ' + label(s.id)}
              onClick={() => inspect(s.id)}
            >
              Details
            </button>
          )}
          {s.disclosed && (
            <button className="reveal" onClick={() => keep(s.id, false)}>
              Hide
            </button>
          )}
        </div>
      </div>
    )
  }
  if (save.outdated || save.unavailable) return <SaveGate save={save} />
  if (save.loading)
    return <main>{save.staged ? <RecoveryStatus save={save} /> : 'Opening local journey…'}</main>
  return (
    <main>
      <header>
        <strong dir="auto">{guide.title}</strong>
        {lookup.trigger}
        <button
          className="protection-open"
          onClick={() => configure(true)}
          title="Spoiler protection"
          aria-label={'Spoilers · ' + names[prefs.mode]}
        >
          <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M2 12Q12-3 22 12 12 27 2 12Z" />
            <circle cx="12" cy="12" r="3" />
            {prefs.mode === 'strict' && <path d="M3 3l18 18" />}
          </svg>
          <span>{names[prefs.mode]}</span>
        </button>
        <button
          className="history-open"
          onClick={() => show(!history)}
          title={history ? 'Journey' : 'History'}
          aria-label={history ? 'Journey' : 'History'}
        >
          <svg width="21" height="21" viewBox="0 0 24 24" aria-hidden="true">
            {history ? (
              <path d="M19 12H5m6-6-6 6 6 6" />
            ) : (
              <path d="M3 11a9 9 0 1 1 1.4 6M3 5v6h6m3-4v6l3 2" />
            )}
          </svg>
          <span>{history ? 'Journey' : 'History'}</span>
        </button>
      </header>
      {lookup.panel}
      {runDialog && (
        <Dialog title="Trackers" cancel={() => setRunDialog(false)}>
          <Playthroughs save={save} catalog={original} viewing={viewing} />
          <h3>Save &amp; backup</h3>
          <BackupPanel
            labelScope={lookup.labelScope}
            disclosure={prefs}
            save={save}
            format={original.slug + '-v1'}
            onRecover={() => setRunDialog(false)}
            allowed={() => true}
            maxBytes={2 * 1024 * 1024}
            label={(key) => label(key)}
            describe={(id, val, reveal) =>
              val == null ? 'Not recorded' : optionLabel(original, id, val, label, guarded && !reveal)
            }
            catalog={original}
            apply={(changes, times, skipped) => {
              setRunDialog(false)
              propose(changes, 'import', times, skipped)
            }}
          />
          <button onClick={() => setRunDialog(false)}>Close</button>
        </Dialog>
      )}
      {guide.fixture && <p>Sample data for testing. Replace the fixture before delivery.</p>}
      <div className="tools status-bar">
        <RunLabel labels={original.runLabels} open={() => setRunDialog(true)} />
        {guide.platforms.length === 1 && !original.shareAwards && <small>{platform?.label}</small>}
        {(guide.platforms.length > 1 || original.shareAwards) && (
          <select
            aria-label="Game platform"
            value={direct['ctx-platform']?.status ?? ''}
            onChange={(e) => propose({ 'ctx-platform': e.target.value || 'todo' })}
          >
            <option value="">Choose platform</option>
            {guide.platforms.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        )}
        <small role="status">
          {conflict
            ? 'Review needed'
            : save.error
              ? 'Offline · retry pending'
              : save.waiting
                ? 'Saving…'
                : 'Saved · ' + save.revision}
        </small>
      </div>
      <PendingNotice save={save} />
      {save.error && <button onClick={save.retry}>Retry</button>}
      {error && <p role="alert">{error}</p>}
      {history ? (
        <>
          <h1>History</h1>
          <HistoryFinder
            earlier={earlier}
            save={save}
            label={recordLabel}
            labelScope={lookup.labelScope}
            onOpen={selectVersion}
          />
          {inspectVersion && (
            <Dialog
              title={'Version ' + inspectVersion.revision}
              className={copying ? undefined : 'version-panel'}
              cancel={() => {
                copy(false)
                selectVersion(null)
              }}
            >
              {copying ? (
                <Playthroughs
                  save={save}
                  viewing={viewing}
                  sourceRevision={inspectVersion.revision}
                  catalog={original}
                  cancelCopy={() => copy(false)}
                />
              ) : (
                <>
                  <button onClick={() => selectVersion(null)}>Close</button>
                  <div className="version-body" role="region" aria-label="Version details" tabIndex={0}>
                    <p>
                      {new Date(inspectVersion.observed ?? inspectVersion.time).toLocaleString()} ·{' '}
                      {inspectVersion.count} recorded {inspectVersion.count === 1 ? 'change' : 'changes'}
                    </p>
                    <div className="version-actions">
                      <button
                        disabled={!!save.waiting || save.error || viewing.pending}
                        onClick={() => copy(true)}
                      >
                        Copy as new tracker
                      </button>
                      <button
                        disabled={!!save.waiting || save.error || inspectVersion.revision === save.revision}
                        onClick={() => {
                          selectVersion(null)
                          restore(inspectVersion)
                        }}
                      >
                        Restore version
                      </button>
                    </div>
                    {viewing.pending && (
                      <p role="status">Sync spoiler choices before copying this tracker.</p>
                    )}
                    {inspectVersion.match && (
                      <div className="found-edit">
                        <p>Matched · {recordLabel(inspectVersion.match)}</p>
                        <button
                          disabled={
                            !!save.waiting ||
                            save.error ||
                            !inspectVersion.entries.some(
                              (entry) =>
                                entry[0] === inspectVersion.match &&
                                historyCurrent(
                                  entry,
                                  inspectVersion,
                                  save.items,
                                  save.versions,
                                  earlier.entries,
                                ),
                            )
                          }
                          onClick={() => {
                            const { entries, match, observed, time } = inspectVersion
                            const current = save.latest()
                            const rows = entries.filter(
                              (entry) =>
                                entry[0] === match &&
                                historyCurrent(
                                  entry,
                                  inspectVersion,
                                  current,
                                  save.latestVersions(),
                                  earlier.entries,
                                ),
                            )
                            selectVersion(null)
                            const { changes, times, skipped } = undoPatch(
                              original,
                              rows,
                              observed ?? time,
                              current,
                            )
                            if (!Object.keys(changes).length) {
                              fail('That entry changed again or is no longer editable.')
                              return
                            }
                            const source = inspectVersion.request
                              ? undefined
                              : { revision: inspectVersion.revision, time }
                            propose(changes, 'undo', times, skipped, true, source)
                          }}
                        >
                          Undo just this entry
                        </button>
                      </div>
                    )}
                    <VersionEntries
                      event={inspectVersion}
                      save={save}
                      catalog={original}
                      earlier={earlier}
                      label={recordLabel}
                      labelScope={lookup.labelScope}
                      disclosure={prefs}
                      describe={(id, v, open) =>
                        v == null ? 'Not recorded' : optionLabel(original, id, v, label, guarded && !open)
                      }
                      onUndo={(changes, times, skipped, source) => {
                        selectVersion(null)
                        propose(changes, 'undo', times, skipped, true, source)
                      }}
                    />
                  </div>
                </>
              )}
            </Dialog>
          )}
          {historyError && <button onClick={retry}>Retry history</button>}
          {!log.length && !historyError && (
            <p>{busy ? 'Loading history…' : 'Recorded changes appear here.'}</p>
          )}
          {newer > 0 && (
            <button disabled={busy} onClick={latest}>
              Jump to latest · {newer} newer changes
            </button>
          )}
          <VersionList log={log} more={more} label={recordLabel} onOpen={selectVersion} />
          {more && (
            <button disabled={busy} onClick={load}>
              Load older
            </button>
          )}
        </>
      ) : (
        <>
          {progress.conflictDetails.map((problem, i) => (
            <p role="alert" key={i}>
              {reason(problem.reason)} {problem.ids.map(label).join(' · ')}
            </p>
          ))}
          {historyFields(original)
            .filter(([id]) => id !== question?.id)
            .map(([id, values]) => (
              <label key={id} className="history-condition">
                <span>{label(id)}</span>
                <select
                  value={direct[id]?.status ?? 'todo'}
                  onChange={(e) => propose({ [id]: e.target.value })}
                >
                  <option value="todo">Unknown</option>
                  {[...values].map((value) => (
                    <option value={value} key={value}>
                      {optionLabel(original, id, value, label, guarded)}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          <Focus {...{ targets, goals, goal, choose, label, known: progress.known }} />
          {!stats.pending && stats.ceiling < stats.total && (
            <p className="warning">
              At most {stats.ceiling} of the required {stats.total} credits fit together under these rules.
              {goals.length > 1 && ' Choose a different focus to plan one path.'}
            </p>
          )}
          {stats.unnamed > 0 && !stats.pending && (
            <CreditNote key={goal} total={stats} known={progress.known} {...{ original, label, guarded }} />
          )}
          {question && <Inspection key={question.id} {...{ question, propose }} />}
          <OrderNotice plan={order} label={label} rows={rows} />
          {opportunities.length > 0 && (
            <a className="opportunity-count" href="#opportunities">
              {opportunities.length} {opportunities.length === 1 ? 'timing notice' : 'timing notices'} ·
              Review
            </a>
          )}
          {next ? (
            <section data-next={next.id}>
              <small className="eyebrow">
                {next.verifyCredit ? 'CHECK YOUR RECORD' : 'UP NEXT'}
                {next.area ? ' · ' + next.area : ''}
                {next.timing ? ' · ' + durationRange(next.timing) : ''}
              </small>
              <h1 dir="auto">{next.title}</h1>
              <Media row={find(next.id)} prefs={prefs} preview />
              {next.disclosed && (
                <button className="reveal" onClick={() => keep(next.id, false)}>
                  Hide again
                </button>
              )}
              <Before guide={guide} progress={progress} step={next} />
              <Decision step={next} />
              {!next.verifyCredit && upcoming.note && (
                <p className="reading-note" dir="auto">
                  {upcoming.note}
                </p>
              )}
              <p dir="auto">
                {next.verifyCredit ? (
                  'This entry may already count. Compare it with your record before making another trip.'
                ) : next.covered && prefs.mode === 'strict' ? (
                  <ProtectedText key={detailKey(find(next.id))} label="hint" cover="Details hidden.">
                    {find(next.id).safe?.hint || 'Open the entry for directions.'}
                  </ProtectedText>
                ) : (
                  upcoming.directions
                )}
              </p>
              {!next.verifyCredit && (next.cause !== 'route' || next.timing || queue.length > 1) && (
                <p className="why-now">
                  {next.whyLink ? <a href={'#fact-' + next.whyLink}>{next.why}</a> : next.why}
                  {next.timing ? ' · Typically ' + duration(next.timing.typical) : ''}
                  {next.timing?.transit > 0 ? ' including travel' : ''}
                </p>
              )}
              {nextFinish && (
                <p className="finish">
                  <b>Check when</b> · <bdi>{nextFinish}</bdi>
                </p>
              )}
              <div className="next-actions">
                <button className="primary" onClick={() => check(next.id)}>
                  {next.covered && !next.finish
                    ? 'Reveal this step'
                    : next.verifyCredit
                      ? 'I found this entry'
                      : next.decision
                        ? 'I already chose this'
                        : 'Mark done'}
                </button>
                {steps.size > 1 && (
                  <PlanButton step={next} status={direct[next.id]?.status} edit={editPlan} next />
                )}
              </div>
              {next.covered && next.finish && (
                <button className="reveal" onClick={() => inspect(next.id)}>
                  Reveal this step
                </button>
              )}
              <StepHelp
                key={detailKey(find(next.id))}
                step={find(next.id)}
                {...{ label, prefs, setProtection }}
              />
            </section>
          ) : decision ? (
            <section>
              <small>UP NEXT · CHOICE</small>
              <h1 dir="auto">{decision.label}</h1>
              <p dir="auto">{decision.safe}</p>
              <button type="button" className="primary" onClick={compare}>
                Compare options
              </button>
            </section>
          ) : question || (order && order.status !== 'ready') ? null : (
            <h2 tabIndex={-1} className="route-status">
              {stats.countLimited || limited
                ? 'Some combinations are unresolved. Compare the remaining entries with your records.'
                : stats.pending
                  ? rows.some((s) => s.platformNeeded)
                    ? 'Choose the platform for this tracker'
                    : 'Choose the missing conditions to continue'
                  : !stats.total
                    ? 'No listed checks apply under these rules'
                    : stats.finished
                      ? stats.otherPath.length
                        ? 'This path is complete'
                        : 'Goal complete'
                      : !guide.steps.length
                        ? 'Compare the listed ' + awardLabel.toLowerCase() + ' with your records'
                        : 'No steps ready · review the remaining checks'}
            </h2>
          )}
          {scope && scope.kind !== 'finite' && (
            <aside className="scope-note" aria-label="Coverage">
              <b>
                {scope.kind === 'partial' ? 'Partial coverage' : 'Selected scope'}
                {scope.asOf && ' · ' + scope.asOf}
              </b>
              <span dir="auto">{scope.detail}</span>
            </aside>
          )}
          <Priorities entries={priorities} direct={direct} edit={editPlan} />
          <Decisions
            key={JSON.stringify([
              direct['ctx-platform'],
              ...scenarioFields(original).map(([k]) => direct[k]),
            ])}
            {...{ original, direct, progress, prefs, goal, propose, inspect, setProtection }}
          />
          {open.length > 0 && (
            <div className="safeguards" id="opportunities">
              <div className="tools">
                <strong>
                  {open.every((s) => s.window.advisory) ? 'Timing tips' : 'Deadlines & decisions'}
                </strong>
                <a href="#windows">All checks · {visits.length}</a>
              </div>
              <p>Check what can be recovered before continuing. Undo only changes this tracker.</p>
              {opportunities.map(warning)}
              {other.length > 0 && (
                <details>
                  <summary>Later, other paths or muted · {other.length}</summary>
                  {other.map(warning)}
                </details>
              )}
            </div>
          )}
          {primary.length > 0 && (
            <>
              <h2 dir="auto">{original.routeLabel || 'Steps'}</h2>
              {primary.map(row)}
            </>
          )}
          {extras.length > 0 && <h2 dir="auto">{original.extraLabel || 'Optional'}</h2>}
          {extras.map((s) => {
            const copy = reading(s)
            return (
              <div key={s.id}>
                {!copy.reference && <Decision step={s} />}
                {row(s)}
                {copy.note && (
                  <p className="reading-note" dir="auto">
                    {copy.note}
                  </p>
                )}
                <p dir="auto">{copy.directions}</p>
                {s.ranks?.costs.map(([level, cost]) => (
                  <p key={level}>
                    Rank {level} · {cost}
                  </p>
                ))}
              </div>
            )
          })}
          {inactive.length > 0 && (
            <>
              <h2>Outside the selected rules</h2>
              <p>
                Saved checks stay in history. Choose the conditions in which you played to add a new record.
              </p>
              {inactive.map(row)}
            </>
          )}
          {visits.length > 0 && (
            <>
              <h2 id="windows">
                {visits.some((s) => s.window.advisory) ? 'When to stop' : 'Limited opportunities'}
              </h2>
              {visits.map(row)}
              {visits
                .filter((s) => availability(guide, progress.known, s) === 'past')
                .map((s) => (
                  <p key={s.id}>{s.window.recovery}</p>
                ))}
            </>
          )}
          {activeAwards.length > 0 && (
            <>
              <h2>{awardLabel}</h2>
              {activeAwards.map(row)}
            </>
          )}
          <Fieldwork
            {...{ original, direct, progress, goal, guide, label, inspect, prefs, platform, stats }}
          />
        </>
      )}
      {viewing.error && (
        <p role="alert">
          Display choices are waiting to sync. <button onClick={visibility.refresh}>Retry</button>
        </p>
      )}
      {settings && (
        <Protection
          notice={viewing.notice}
          preferences={prefs}
          save={setProtection}
          entries={catalogRows}
          close={() => configure(false)}
        />
      )}
      {help && !help.pending && !help.outside && (
        <Dialog title={label(help.id)} cancel={() => setHelp(null)}>
          <StepHelp
            key={detailKey(help)}
            step={help}
            {...{ label, prefs, setProtection }}
            close={() => setHelp(null)}
            standalone
          />
          <button type="button" onClick={() => setHelp(null)}>
            Close
          </button>
        </Dialog>
      )}
      {planned && (
        <Dialog title="Plan this step" cancel={() => setPlanning(null)}>
          <PriorityPanel
            entry={planned}
            {...{ catalog, guide, progress, direct, goal, label }}
            stale={planning.stamp !== save.versions[planned.id]}
            apply={applyPriority}
            close={() => setPlanning(null)}
          />
        </Dialog>
      )}
      {current && (
        <Dialog title={current.title} cancel={() => inspect('')}>
          {!currentView?.covered && (
            <button type="button" onClick={() => inspect('')}>
              Close
            </button>
          )}
          {currentView?.covered && <small>Revealed once · Only this entry</small>}
          <Media row={current} prefs={prefs} save={setProtection} />
          <StepHelp
            key={current.id}
            step={current}
            {...{ label, prefs, setProtection }}
            close={() => inspect('')}
          />
          {!opened.reference && <Decision step={current} />}
          {!opened.reference && <Before guide={guide} progress={progress} step={current} />}
          <Requirements step={current} guide={guide} known={progress.known} label={label} />
          {opened.note && (
            <p className="reading-note" dir="auto">
              {opened.note}
            </p>
          )}
          <p dir="auto">{opened.directions}</p>
          {current.ranks?.costs.map(([level, cost]) => (
            <p key={level}>
              Rank {level} · {cost}
            </p>
          ))}
          {current.window && (
            <>
              {opened.reference ? (
                <b>Original visit</b>
              ) : (
                current.window.advisory && <b>Suggested pause · Later availability is uncertain</b>
              )}
              <p>
                {current.window.when} · {current.window.landmark}
              </p>
              {!opened.reference && <p>{current.window.impact}</p>}
              {!opened.recorded && <p>{current.window.recovery}</p>}
            </>
          )}
          {current.safe?.finish && (
            <p>
              <b>{opened.recorded ? 'Recorded check' : 'Check when'}</b> · <bdi>{current.safe.finish}</bdi>
            </p>
          )}
          {currentView?.covered && (
            <div className="tools">
              <button
                onClick={() => {
                  keep(peek, true)
                  inspect('')
                }}
              >
                Keep visible
              </button>
              <button onClick={() => inspect('')}>Hide again</button>
            </div>
          )}
          <button
            disabled={!progress.known.has(peek) && !canRecord(current)}
            className="primary"
            onClick={() => {
              inspect('')
              check(peek, true)
            }}
          >
            {progress.proofs[peek]
              ? 'Why this is checked'
              : progress.known.has(peek)
                ? 'Mark unfinished'
                : 'Mark done'}
          </button>
        </Dialog>
      )}
      {phone?.url && (
        <details>
          <summary>Open this playthrough on a trusted network</summary>
          <p>
            Wait for saved changes, then scan on the same Wi-Fi. Anyone with access can edit every
            playthrough.
          </p>
          <img width="155" alt="QR code for this playthrough" src={phone.qr} />
          <p>
            <a href={phone.url} style={{ overflowWrap: 'anywhere' }}>
              {phone.url}
            </a>
          </p>
        </details>
      )}
      {notice && (
        <UndoNotice undo={undo} remember={remember}>
          {undo.planOnly ? 'Plan updated' : 'Progress updated'}
          {undo.cleared > 0 &&
            ' · ' +
              undo.cleared +
              (undo.cleared === 1 ? ' related check cleared' : ' related checks cleared')}{' '}
          {undo.entries.length > 0 && <button onClick={reverse}>Undo</button>}
        </UndoNotice>
      )}
      {proof && progress.proofs[proof] && (
        <Dialog title={label(proof)} cancel={() => explain(null)}>
          <p>{fact(proof)}</p>
          <p>{reason(progress.proofs[proof].reason)}</p>
          <p>From {progress.proofs[proof].sources.map(label).join(' + ')}</p>
          {progress.proofs[proof].context && (
            <p>
              {reason(
                'Recorded conditions · ' +
                  Object.entries(progress.proofs[proof].context)
                    .map(([k, v]) => k + ' ' + v)
                    .join(', '),
              )}
            </p>
          )}
          {progress.proofs[proof].manual ? (
            <button
              onClick={() => {
                propose({ [proof]: 'todo' }, 'correction')
                explain(null)
              }}
            >
              Withdraw my separate check
            </button>
          ) : (
            canRecord(find(proof)) && (
              <>
                <p>Verified it yourself? Your own check will stay if you correct the supporting entries.</p>
                <button
                  onClick={() => {
                    propose({ [proof]: 'done' }, 'correction')
                    explain(null)
                  }}
                >
                  Record my own check
                </button>
              </>
            )
          )}
          <button onClick={() => explain(null)}>Close</button>
        </Dialog>
      )}
      {review && (
        <Dialog
          title={conflict ? 'Save needs review' : 'Review changes'}
          cancel={() => {
            if (!conflict) ask(null)
          }}
        >
          {conflict && <RecoveryStatus save={save} />}
          {conflict && !!save.atRisk && <PendingNotice save={save} />}
          {conflict && initialSkipped.size > 0 && (
            <p>Newer progress is kept by default. Select a change to replace it.</p>
          )}
          {conflict && <RetiredFields save={save} />}
          <SkippedFields ids={review.edit?.skipped} disclosure={prefs} />
          {conflict?.revised && <p>The guide changed. Review the updated consequences.</p>}
          {conflict?.edit.kind === 'undo' && !!conflict.stale?.length && (
            <p>
              Some entries no longer match this Undo. They stay saved. Check History to review the original
              change.
            </p>
          )}
          {conflict?.invalid && (
            <button onClick={() => downloadJSON('queued-changes', save.exportQueue())}>
              Download queued changes
            </button>
          )}
          {conflict?.blocked && <p>Already proved. Skipping {conflict.blocked.map(label).join(', ')}.</p>}
          {conflict && !conflict.invalid && (
            <ConflictOptions
              labelScope={lookup.labelScope}
              disclosure={prefs}
              choices={choices}
              ids={eligible}
              label={label}
              disputed={initialSkipped}
              edit={conflict.edit}
              current={direct}
              describe={(id, v, open) =>
                v == null || v === 'todo'
                  ? 'Not recorded'
                  : optionLabel(original, id, v, label, guarded && !open)
              }
            />
          )}
          {conflict?.invalid && (
            <p>
              {conflict.oversized ? 'This edit is too large.' : 'The queued edit no longer applies.'} Your
              server save is unchanged.
            </p>
          )}
          {review.proposal && (
            <>
              {review.proposal.conflictDetails.map(({ ids, reason: message }, i) => (
                <p role="alert" className="warning" key={i}>
                  {reason(message)} {ids.map(label).join(' + ')}.{' '}
                  {review.proposal.blocked
                    ? 'Correct the conflicting records before retrying.'
                    : 'This earlier conflict still needs attention. You can fix it separately.'}
                </p>
              ))}
              {review.proposal.entries.map(([id, old, value]) => (
                <p key={id}>
                  {fact(id)} · {optionLabel(original, id, old?.status, label, guarded)} →{' '}
                  {optionLabel(original, id, value?.status, label, guarded)}
                </p>
              ))}
              {Object.entries(reviewEffects(review.proposal.effects))
                .sort(([a], [b]) => effectOrder(a) - effectOrder(b))
                .map(([kind, ids]) =>
                  ids.length ? (
                    <div key={kind}>
                      <h3>
                        {
                          {
                            gained: 'New checks',
                            lost: 'No longer confirmed',
                            ...decisionLabels,
                          }[kind]
                        }
                      </h3>
                      {ids.map((id) => (
                        <p key={id} data-review-effect={kind} data-review-id={id}>
                          {guide.awards.some((a) => a.id === id) ? awardLabel + ' · ' : ''}
                          {fact(id)}
                          <br />
                          <small>
                            {decisionLabels[kind]
                              ? decisionDetail(
                                  (kind === 'reopening' ? guide : projectedGuide).steps.find(
                                    (s) => s.id === id,
                                  ),
                                  kind,
                                  projected.known,
                                )
                              : reason(projected.proofs[id]?.reason || progress.proofs[id]?.reason)}
                          </small>
                        </p>
                      ))}
                    </div>
                  ) : null,
                )}
            </>
          )}
          <footer>
            <button
              onClick={() => {
                if (!conflict) return ask(null)
                remember(null)
                save.resolveConflict(null)
              }}
            >
              {conflict?.fromFile ? 'Skip this edit' : conflict ? 'Discard queued edit' : 'Cancel'}
            </button>
            {!review.proposal?.blocked && !conflict?.invalid && review.proposal?.entries.length > 0 && (
              <button className="primary" onClick={() => commit(review)}>
                Confirm changes
              </button>
            )}
          </footer>
        </Dialog>
      )}
    </main>
  )
}

const app = createRoot(document.getElementById('root'))
app.render(<main role="status">Opening local journey…</main>)
read('guide')
  .then(async (guide) => {
    document.title = guide.title
    const visibility = await connectJourney(guide)
    app.render(<Journey guide={guide} visibility={visibility} />)
  })
  .catch((e) => app.render(<main role="alert">{e.message}</main>))
