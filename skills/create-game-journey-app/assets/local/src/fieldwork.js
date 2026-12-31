import { examine } from '../server/events.js'
import { orderedAwards } from '../server/chronology.js'
import { directItems, resolveProgress } from '../server/progress.js'
import {
  decisionFor,
  settingKey,
  projectGuide,
  scenarioFields,
  supportedScenario,
} from '../server/contexts.js'
import { same } from '../server/scenarios.js'
import { excluded, muted } from '../server/deadlines.js'
import {
  accessStatus,
  availability,
  pastOption,
  checklist,
  verifyEntries,
  recommend,
  planningImpact,
  routeGuard,
  goalsFor,
  routeAnalysis,
  locationAnchor,
  timingFor,
} from './planner.js'

// Read-only health, cleanup and what-if. Every result is recomputed from the
// direct records with the same contracts that review and save a real edit.
export const planLimit = 10
const goalKeys = (guide) => goalsFor(guide).map((g) => g.id)
// Each remaining credit gets exactly one status. This is also the cleanup order.
export const fieldGroups = [
  'window',
  'ready',
  'alternate',
  'choice',
  'later',
  'waiting',
  'verify',
  'deferred',
  'conditions',
  'blocked',
  'unknown',
]
const startable = ['ready', 'soon', 'recover']
// The top priority only sorts the route comparison. It changes nothing here.
const settings = (game) => new Map(scenarioFields(game, false))
const estimated = (s) => Number.isFinite(s.minutes) && s.minutes > 0

function open(original, state) {
  const direct = directItems(state)
  const progress = resolveProgress(original, direct)
  const guide = projectGuide(original, supportedScenario(original, direct) ? direct : {})
  const orders = orderedAwards(guide, progress)
  return {
    original,
    direct,
    progress,
    guide,
    steps: new Map(guide.steps.map((s) => [s.id, s])),
    awards: new Map(guide.awards.map((s) => [s.id, s])),
    orders,
    order: new Map(guide.steps.map((s, i) => [s.id, i])),
    conflicted: progress.conflicts.length > 0,
  }
}
const totalsFor = ({ guide, progress, direct }, goal) => checklist(guide, progress.known, goal, direct)
const stateOf = ({ guide, progress }, step) => availability(guide, progress.known, step)
const causesOf = (details, id) => [...new Set(details.flatMap((c) => c.assertions))].filter((k) => k !== id)

// A step without a sourced estimate still ranks, but never shows a made-up time.
function queueFor({ guide, progress, direct, conflicted }, goal) {
  return conflicted ? [] : recommend(guide, progress, direct, goal)
}

function firstStop(view, id, goal) {
  const { guide, progress } = view
  const route = view.route ?? routeAnalysis(guide, progress, goal, totalsFor(view, goal))
  return route.first(id)
}

function assess(view, id) {
  const { direct, guide, progress, steps, conflicted } = view
  const row = {
    id,
    status: 'unknown',
    via: null,
    action: null,
    causes: [],
    needs: [],
    quiet: false,
    alert: null,
  }
  // Inconsistent records make every later test fail. That proves no lockout.
  if (conflicted) return row
  const proposal = planningImpact(guide, direct, id)
  if (proposal.conflicts.length) {
    const causes = causesOf(proposal.conflictDetails, id)
    return { ...row, status: 'blocked', causes, via: causes[0] ?? null, action: causes[0] ?? null }
  }
  row.needs = proposal.effects.gained
  const step = steps.get(id)
  row.quiet = !!step && muted(step, direct)
  const chain = [id, ...row.needs]
    .filter((k) => steps.has(k))
    .sort((a, b) => view.order.get(a) - view.order.get(b))
    .map((k) => ({ id: k, state: stateOf(view, steps.get(k)) }))
  const at = (state) => chain.find((s) => s.state === state)?.id
  const settle = (status, via, action = via) => ({ ...row, status, via, action })
  if (view.totals.verify.has(id)) {
    const held = direct[id]?.status === 'later'
    return {
      ...settle(held ? 'deferred' : 'verify', id, null),
      verifyCredit: true,
      alert: held ? { status: 'verify', via: id } : null,
    }
  }
  const ordered = view.orders.get(id)
  if (ordered && ordered.status !== 'ready') return { ...settle(ordered.status, id, null), ordered: true }
  const award = view.awards.get(id)
  if (award && (award.hold || award.pending || award.outside)) return settle('conditions', id, null)
  if (routeGuard(guide, progress, id).uncertain) return settle('conditions', id, null)
  if (at('outside') || at('hold')) return settle('conditions', at('outside') || at('hold'), null)
  const unsure = at('past') ?? at('verify')
  if (unsure) return settle('verify', unsure)
  const action = firstStop(view, id)
  const deferred = chain.find((s) => direct[s.id]?.status === 'later')?.id
  const alert = at('return')
    ? { status: 'waiting', via: at('return') }
    : at('soon')
      ? { status: 'window', via: at('soon') }
      : null
  // Saving a step for later moves it in cleanup. Its cutoff stays where it is.
  if (deferred) return { ...settle('deferred', deferred), alert }
  if (alert) return settle(alert.status, alert.via, action)
  const own = step && stateOf(view, step)
  if (own === 'choice') return settle('choice', id)
  if (own === 'recover') return settle('alternate', id, action)
  const ready = !step || startable.includes(own) || own === 'original'
  return settle(ready && action ? 'ready' : 'later', action)
}

function report(view, goal) {
  const { guide, progress, conflicted } = view
  const totals = totalsFor(view, goal)
  view = { ...view, totals, route: routeAnalysis(guide, progress, goal, totals) }
  const cache = new Map()
  const look = (id) => {
    if (!cache.has(id)) cache.set(id, assess(view, id))
    return cache.get(id)
  }
  const remaining = totals.finished
    ? []
    : totals.rows.filter((s) => !progress.known.has(s.id)).map((s) => look(s.id))
  const counted = new Set(remaining.map((r) => r.id))
  const urgency = (r) => r.alert?.status ?? r.status
  const has = (status) => remaining.some((r) => urgency(r) === status)
  const available = remaining.filter((r) => r.status !== 'blocked').length
  const status = conflicted
    ? 'conflict'
    : totals.pending
      ? 'conditions'
      : !totals.total
        ? 'empty'
        : totals.finished
          ? 'reached'
          : totals.ceiling < totals.total || available < totals.total - totals.count
            ? 'blocked'
            : has('verify')
              ? 'verify'
              : has('window')
                ? 'window'
                : remaining.every((r) => ['waiting', 'conditions'].includes(urgency(r)))
                  ? 'waiting'
                  : 'open'
  const relevant = new Set(remaining.flatMap((r) => [r.id, ...r.needs]))
  if (!totals.finished) {
    // Qualifying alternatives are useful even when a receipt cannot identify
    // which one was taken. Keep those opportunities out of the evidence diff.
    for (const id of view.route.goalWork) relevant.add(id)
    for (const id of relevant) {
      const step = view.steps.get(id)
      if (!step || view.route.states.get(id) !== 'verify') continue
      for (const earlier of accessStatus(guide, progress.known, step).verify) relevant.add(earlier)
    }
  }
  const windows = conflicted
    ? []
    : guide.steps
        .filter((s) => s.window && !s.outside && !progress.known.has(s.id))
        .map((s) => {
          const r = look(s.id)
          return {
            ...r,
            status: urgency(r),
            via: r.alert?.via ?? r.via,
            deferred: r.status === 'deferred',
            critical: s.window.priority === 'critical',
            inGoal: relevant.has(s.id),
          }
        })
        .filter((r) => ['window', 'verify', 'waiting', 'blocked'].includes(r.status))
        .sort((a, b) => Number(b.inGoal) - Number(a.inGoal) || Number(b.critical) - Number(a.critical))
  const queue = queueFor(view, goal)
  const positions = new Map(queue.map((s, i) => [s.id, i]))
  const serves = new Map()
  for (const r of remaining) if (r.action) serves.set(r.action, (serves.get(r.action) || 0) + 1)
  const place = (r) => positions.get(r.action) ?? queue.length
  return {
    status,
    count: totals.count,
    ceiling: totals.ceiling,
    total: totals.total,
    identified: totals.identified,
    unnamed: totals.unnamed,
    countLimited: totals.countLimited,
    routeLimited: view.route.limited,
    remaining,
    windows,
    look,
    otherPath: totals.otherPath.filter((s) => !counted.has(s.id)).map((s) => look(s.id)),
    groups: fieldGroups
      .map((key) => ({
        status: key,
        rows: remaining.filter((r) => r.status === key).sort((a, b) => place(a) - place(b)),
      }))
      .filter((g) => g.rows.length),
    // One physical stop can help several credits. Count its trip once.
    stops: queue.map((s) => ({
      id: s.id,
      timing: s.timing,
      ...(s.verifyCredit ? { verifyCredit: true } : {}),
      serves: serves.get(s.id) || 0,
    })),
  }
}

export const fieldReport = (original, state, goal = 'everything') => report(open(original, state), goal)

// Matches the planner's visible estimate, including its one inbound trip.
export function estimate({ guide, direct }, step, state, known) {
  if (!estimated(step)) return null
  const anchor = locationAnchor(guide, direct)
  const pause = step.window?.pause
  const area =
    state === 'recover'
      ? step.method.place
      : pause?.area && known.has(pause.from) && known.has(pause.until)
        ? pause.area
        : step.area
  return timingFor(guide, { ...step, area }, anchor)
}

// A plan entry is a step ID or one of these.
//   { type: 'step', id }
//   { type: 'upgrade', id }         a step that pays for a rank
//   { type: 'context', id, value }  a difficulty, world state or route plan
function entryOf(raw, view) {
  const { type, id, value } = raw && typeof raw === 'object' ? raw : { type: 'step', id: raw }
  if (type === 'context') return { type, id, value }
  return { type: type === 'step' && view.steps.get(id)?.upgrade ? 'upgrade' : type, id }
}

// What one action spends and pays under the rules at that point of the plan.
// An amount without a source is unknown. It is never shown as free.
function ledger({ guide, steps, progress }, step, state) {
  const spend = new Map(),
    earn = new Map()
  // The guide names the alternate source, never its price.
  let unknown = state === 'recover'
  const add = (book, key, n) => {
    if (Number.isFinite(n) && n >= 0) book.set(key, (book.get(key) ?? 0) + n)
    else unknown = true
  }
  const upgrade = step.upgrade
  if (upgrade) {
    const ranks = steps.get(upgrade.item)?.ranks
    const owned = guide.steps
      .filter((s) => s.upgrade?.item === upgrade.item && progress.known.has(s.id))
      .map((s) => s.upgrade.rank)
    // Charge each missing rank once, including the ones in between.
    for (let rank = Math.max(ranks?.base ?? 0, ...owned) + 1; rank <= upgrade.rank; rank++) {
      const recipe = ranks?.recipes?.[rank]
      if (!recipe) unknown = true
      else for (const [key, n] of recipe) add(spend, key, n)
    }
  }
  for (const [resource, amount] of step.spend || []) add(spend, resource, amount)
  for (const [resource, amount] of step.payout || []) add(earn, resource, amount)
  return { spend: [...spend], earn: [...earn], unknown }
}

// Balances are what the player typed for this preview. A missing one is unknown
// and gives the amount to bring instead. Order matters, so a later payout
// can't cover an earlier price.
function wallet(balance) {
  const accounts = new Map()
  let certain = true
  const at = (key) => {
    const start = balance?.[key]
    return (
      accounts.get(key) ?? {
        key,
        start: Number.isFinite(start) && start >= 0 ? start : null,
        spent: 0,
        earned: 0,
        required: 0,
      }
    )
  }
  return {
    short: ({ spend }) =>
      spend.flatMap(([key, n]) => {
        const { start, earned, spent } = at(key)
        const missing = n - (start + earned - spent)
        return start !== null && missing > 0 ? [[key, missing]] : []
      }),
    unverified: ({ spend }) =>
      spend.filter(([key, n]) => {
        const { start, spent, earned } = at(key)
        // Even an unknown starting balance is nonnegative. Earlier payouts
        // can cover a later price when no intervening cost is unknown.
        return start === null && (!certain || earned - spent < n)
      }),
    // Keep a refused price in view so that its balance can still be corrected.
    refuse: (short) => short.forEach(([key]) => accounts.set(key, { ...at(key), refused: true })),
    pay({ spend, earn, unknown }) {
      if (unknown) certain = false
      for (const [key, n] of spend) {
        const a = at(key)
        const spent = a.spent + n
        accounts.set(key, { ...a, spent, required: Math.max(a.required, spent - a.earned) })
      }
      for (const [key, n] of earn) {
        const a = at(key)
        accounts.set(key, { ...a, earned: a.earned + n })
      }
      if (!spend.length) return unknown ? 'unknown' : null
      if (spend.some(([key]) => at(key).start === null && at(key).required > 0)) return 'unknown'
      return certain ? 'yes' : 'unsure'
    },
    rows: () =>
      [...accounts.values()].map((a) => ({
        ...a,
        net: a.earned - a.spent,
        end: a.start === null ? null : a.start + a.earned - a.spent,
      })),
  }
}

const settingOf = (game, direct, id) =>
  direct[id]?.status ?? game.settings?.find((s) => settingKey(s) === id)?.default
function checkSetting({ original, direct, progress }, id, value) {
  if (!settings(original).get(id)?.has(value)) return 'unsupported'
  // A recorded choice settles the route. A plan can no longer change it.
  if (decisionFor(original, id)) {
    const past = pastOption(original, progress.known, value)
    if (past === 'verify') return 'verifyCredit'
    if (past || original.exclusive?.some((g) => g.includes(value) && g.some((k) => progress.known.has(k))))
      return 'excluded'
  }
  if (settingOf(original, direct, id) === value) return 'done'
  return supportedScenario(original, { ...direct, [id]: { status: value } }) ? 'open' : 'unsupported'
}

// Name what a rule change does to the work that is left.
function impactsOf(before, after) {
  const { guide, progress } = after
  const has = (id) => progress.known.has(id)
  return guide.steps.flatMap((s) => {
    const { id } = s
    const old = before.steps.get(id)
    if (old === s || has(id) || excluded(guide, s, has) || pastOption(guide, progress.known, id)) return []
    if (!!old.outside !== !!s.outside) return [{ id, kind: s.outside ? 'removed' : 'restored' }]
    if (s.outside) return []
    const [was, now] = [ledger(before, old), ledger(after, s)]
    return [
      ['moved', [old.area, old.method?.place ?? null], [s.area, s.method?.place ?? null]],
      ['time', old.minutes ?? null, s.minutes ?? null],
      ['price', was.spend, now.spend],
      ['payout', was.earn, now.earn],
    ].flatMap(([kind, a, b]) =>
      same(a, b) ? [] : [kind === 'moved' ? { id, kind } : { id, kind, before: a, after: b }],
    )
  })
}

function apply(original, state, plan, balance, feasible, goal) {
  let view = open(original, state)
  const actions = []
  const purse = wallet(balance)
  const at = 1 + Math.max(0, ...Object.values(view.direct).map((e) => (Number.isFinite(e?.at) ? e.at : 0)))
  for (const [i, raw] of plan.slice(0, planLimit).entries()) {
    const entry = entryOf(raw, view)
    const { type, id, value } = entry
    const step = view.steps.get(id)
    const skip = (status, extra) => actions.push({ ...entry, status, causes: [], timing: null, ...extra })
    if (view.conflicted) skip('conflict')
    else if (type === 'context') {
      const status = checkSetting(view, id, value)
      if (status === 'excluded' || status === 'verifyCredit') skip('barrier', { state: status })
      else if (status !== 'open') skip(status)
      else {
        const before = view
        const { next, effects } = examine(original, view.direct, { [id]: value }, at + i)
        view = open(original, next)
        const impacts = impactsOf(before, view)
        actions.push({ ...entry, status: 'applied', causes: [], timing: null, effects, impacts })
      }
    } else if (type !== 'step' && !(type === 'upgrade' && step?.upgrade)) skip('unsupported')
    else if (view.progress.known.has(id)) skip('done')
    else if (!step || step.outside) skip('unsupported')
    else {
      const proposal = examine(original, view.direct, { [id]: 'done' }, at + i)
      const state = stateOf(view, step)
      if (proposal.conflicts.length)
        skip('conflict', {
          causes: causesOf(proposal.conflictDetails, id),
          details: proposal.conflictDetails,
        })
      else if (verifyEntries(view.guide, view.progress.known).has(id))
        skip('barrier', { state: 'verifyCredit' })
      // Catch-up evidence may be legal here. A forward plan still needs access.
      else if (state !== 'choice' && !startable.includes(state))
        skip('barrier', { state, first: firstStop(view, id, goal) })
      else {
        const cost = ledger(view, step, state)
        const short = purse.short(cost)
        const missing = purse.unverified(cost)
        if (feasible && (cost.unknown || missing.length)) {
          purse.refuse(cost.spend)
          skip('barrier', { state: cost.unknown ? 'unpriced' : 'balance', cost })
          continue
        }
        if (short.length) {
          purse.refuse(cost.spend)
          skip('barrier', { state: 'funds', cost, short })
          continue
        }
        const timing = estimate(view, step, state, view.progress.known)
        const affordable = purse.pay(cost)
        const { effects } = proposal
        view = open(original, proposal.next)
        actions.push({ ...entry, status: 'applied', state, causes: [], timing, effects, cost, affordable })
      }
    }
  }
  return { view, actions, purse }
}

function summarize(before, { view: after, actions, purse }, goal) {
  const applied = actions.filter((a) => a.status === 'applied' && a.type !== 'context')
  const timed = applied.filter((a) => a.timing)
  const from = report(before, goal),
    to = report(after, goal)
  const chosen = new Set(applied.map((a) => a.id))
  const rows = [...after.guide.steps, ...after.guide.awards]
  return {
    actions,
    known: after.progress.known,
    conflicted: after.conflicted,
    status: { before: from.status, after: to.status },
    totals: [...new Set([...goalKeys(before.guide), ...goalKeys(after.guide)])].flatMap((key) => {
      const [a, b] = [totalsFor(before, key), totalsFor(after, key)]
      return a.total || b.total ? [{ goal: key, before: [a.count, a.total], after: [b.count, b.total] }] : []
    }),
    implied: rows
      .map((s) => s.id)
      .filter((id) => after.progress.known.has(id) && !before.progress.known.has(id) && !chosen.has(id)),
    ruledOut:
      before.direct === after.direct
        ? []
        : rows
            .map((s) => s.id)
            .filter((id) => to.look(id).status === 'blocked' && from.look(id).status !== 'blocked'),
    next: queueFor(after, goal)[0] ?? null,
    time: {
      low: timed.reduce((n, a) => n + a.timing.low, 0),
      high: timed.reduce((n, a) => n + a.timing.high, 0),
      estimated: timed.length,
      unestimated: applied.length - timed.length,
    },
    money: purse.rows(),
    unpriced: applied.filter((a) => a.cost.unknown).length,
  }
}

export function projectPlan(
  original,
  state,
  goal = 'everything',
  plan = [],
  { balance, feasible = false } = {},
) {
  const before = open(original, state)
  const projection = apply(original, state, plan, balance, feasible, goal)
  const { view, purse } = projection
  const result = summarize(before, projection, goal)
  const full = plan.length >= planLimit || view.conflicted
  const candidates = full
    ? []
    : view.guide.steps.flatMap((s) => {
        if (verifyEntries(view.guide, view.progress.known).has(s.id)) return []
        const state = stateOf(view, s)
        if (state !== 'choice' && !startable.includes(state)) return []
        const { conflicts, effects } = planningImpact(view.guide, view.direct, s.id)
        if (conflicts.length) return []
        const { type } = entryOf(s.id, view)
        const cost = ledger(view, s, state)
        return [
          {
            type,
            id: s.id,
            state,
            closing: effects.closing || [],
            verify: effects.verify || [],
            order: effects.order || [],
            cost,
            short: purse.short(cost),
          },
        ]
      })
  const choices = full
    ? []
    : [...settings(original)].flatMap(([id, values]) =>
        [...values]
          .filter((value) => checkSetting(view, id, value) === 'open')
          .map((value) => ({ type: 'context', id, value })),
      )
  const branches = full
    ? []
    : (original.exclusive || [])
        .filter(
          (group) =>
            !group.some((id) => view.progress.known.has(id)) &&
            group.every((id) => view.steps.has(id)) &&
            candidates.some((c) => group.includes(c.id)),
        )
        .map((group) =>
          group.map((id) => {
            const option = apply(original, state, [...plan, id], balance, feasible, goal)
            return { id, ...summarize(before, option, goal) }
          }),
        )
  return { ...result, view: view.guide, candidates, choices, branches }
}
