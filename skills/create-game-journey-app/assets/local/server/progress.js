import { deadlineChanges, excluded, muted, windowShift } from './deadlines.js'
import {
  baseline,
  conditions,
  observedHistory,
  historyModel,
  projectGuide,
  scenarioFields,
  supportedScenario,
} from './contexts.js'
import { compileSequences, orderedAwards } from './chronology.js'
import { compileRules } from './logic.js'
import { same } from './scenarios.js'
import { allowedIds } from './store.js'
const cache = new WeakMap()
const valid = new WeakSet()
const roots = new WeakMap()
// Planning can ask whether an internal prerequisite is already satisfied.
// Private propositions never become editable entries or public evidence.
const evidence = new WeakMap()
export const proves = (known, id) => known.has(id) || (evidence.get(known)?.settled(id) ?? false)
export const proofContext = (known) => evidence.get(known)?.context

// Eligibility counts identified predecessors only. An unnamed credit can
// advance a goal without telling the player which actions have been taken.
export function remainingAccess(step, has, outside) {
  const groups = []
  function add(from, minimum) {
    const active = outside?.size ? from.filter((id) => !outside.has(id)) : from
    const inputs = active.filter((id) => !has(id))
    const need = minimum - (active.length - inputs.length)
    if (need > 0) groups.push({ inputs, need })
  }
  if (step.accessAny) add(step.accessAny, 1)
  if (step.accessCount) add(step.accessCount.from, step.accessCount.minimum)
  return groups
}

export function creditMinimum(known, targets) {
  if (evidence.get(known) === null) return { exact: false, possible: [], unnamed: 0, conflict: true }
  return evidence.get(known)?.credits(targets) ?? { exact: true, possible: [], unnamed: 0 }
}
export function creditWitness(known, targets, minimum) {
  if (!Number.isSafeInteger(minimum) || minimum < 1) return null
  return evidence.get(known)?.witness([...new Set(targets)], minimum) ?? null
}
// Risk previews may be rendered through a redacted catalog. Always forecast
// with the same rules that resolved this evidence, then look up safe labels.
const ruleBooks = new WeakMap()
export const rulesFor = (progress) => ruleBooks.get(progress.items)
export const directItems = (items) => roots.get(items) || items

function checkCatalog(guide) {
  if (valid.has(guide)) return
  const ids = allowedIds(guide)
  if (ids.size !== guide.steps.length + (guide.awards?.length ?? 0)) throw Error('Duplicate catalog IDs')
  const steps = new Map(guide.steps.map((s) => [s.id, s]))
  for (const step of guide.steps) {
    const w = step.window
    if (w) {
      for (const { all, label } of [...(w.stops || []), ...(w.verify || [])]) {
        if (!label?.trim() || !all?.length || all.some((k) => !ids.has(k) || k === step.id))
          throw Error('Invalid cutoff condition')
      }
      for (const [exit, witnesses] of Object.entries(w.reached || {})) {
        if (
          (exit !== w.until && !Object.hasOwn(w.passes || {}, exit)) ||
          !Array.isArray(witnesses) ||
          !witnesses.length ||
          witnesses.some((k) => !ids.has(k) || k === exit || k === step.id)
        )
          throw Error('Invalid departure evidence')
      }
      if (w.until === step.id || !w.landmark?.trim() || !w.recovery?.trim()) throw Error('Invalid deadline')
    }
    const site = step.method && steps.get(step.method.site)
    if (step.method && ((!site?.window && !site?.possibleWindows?.length) || !ids.has(step.method.after)))
      throw Error('Unknown recovery source')
    for (const id of [
      ...(step.access || []),
      ...(step.accessAny || []),
      ...(step.accessCount?.from || []),
      ...(step.support || []),
      ...(step.grants || []),
      ...(w ? [w.until, ...Object.keys(w.passes || {}), ...(w.affects || [])] : []),
      ...(w?.pause ? [w.pause.from, w.pause.until] : []),
    ])
      if (!ids.has(id)) throw Error('Unknown access or reward ID ' + id)
  }
  valid.add(guide)
}

// Rules, constraints and history come from the baseline catalog. A current
// setting can change the displayed guide. It cannot change what is proven.
function compileGuide(guide) {
  checkCatalog(guide)
  const ids = allowedIds(guide)
  const { facts = [], constraints = [], exclusive = [], context = {} } = guide
  if (
    new Set(facts).size !== facts.length ||
    facts.some((id) => typeof id !== 'string' || !id || ids.has(id))
  )
    throw Error('Invalid private facts')
  const known = new Set([...ids.keys(), ...facts])
  const { exclude = [], evidence = [] } = context
  const { axes, rules, limits, scopeGrant } = historyModel(guide)
  for (const r of [...rules, ...evidence])
    for (const id of [...(r.proves ? [] : [r.target]), ...r.from])
      if (!known.has(id)) throw Error('Unknown rule ID ' + id)
  if (evidence.some((r) => !r.proves)) throw Error('Invalid history evidence')
  for (const group of exclusive) {
    if (group.length < 2 || new Set(group).size !== group.length || !group.every((id) => ids.has(id)))
      throw Error('Invalid exclusive alternatives')
  }
  for (const c of constraints) {
    for (const id of [...c.members, ...(c.when === undefined ? [] : [c.when])])
      if (!known.has(id)) throw Error('Unknown constraint ID ' + id)
    if (c.min > 0 && c.when === undefined)
      throw Error('A constraint needs “when” with the fact that requires ' + c.members.join(', '))
  }
  const settings = new Set(scenarioFields(guide).map(([key]) => key))
  const keys = Object.values(axes).flatMap(({ key }) => (key === undefined ? [] : [key]))
  if (new Set(keys).size !== keys.length) throw Error('Duplicate history key')
  for (const key of keys)
    if (settings.has(key) || (key !== 'ctx-platform' && !/^history:.+/.test(key)))
      throw Error('A current setting cannot prove history. Use a history: key instead of ' + key)
  const order = compileSequences(guide.sequences, known, scopeGrant)
  const implications = [...rules, ...evidence, ...order.rules]
  const restrictions = [
    ...exclusive.map((members) => ({
      members,
      max: 1,
      reason: 'Only one of these choices can happen on this playthrough.',
    })),
    ...constraints,
    ...limits,
    ...order.constraints,
  ]
  // This index is built from the very clauses passed to the resolver,
  // including generated context exclusions and ordered events.
  const inputs = new Set(implications.flatMap((r) => r.from))
  for (const rule of restrictions) {
    for (const id of rule.members) inputs.add(id)
    if (rule.when !== undefined) inputs.add(rule.when)
  }
  const close = compileRules(implications, {
    constraints: restrictions,
    axes: Object.fromEntries(Object.entries(axes).map(([axis, { values }]) => [axis, values])),
    exclude,
    hidden: [...facts, ...order.hidden],
  })
  // An untouched save must be possible and must not already contain a check.
  const fresh = close([])
  if (fresh.conflicts.length || fresh.known.size) throw Error('Rules cannot check a fact without evidence')
  for (const [axis, { values }] of Object.entries(axes))
    for (const value of values)
      if (close([], { [axis]: value }).conflicts.length)
        throw Error('Unreachable history ' + axis + ' = ' + value)
  return { close, ids, inputs }
}

function graph(guide) {
  const game = baseline(guide)
  if (!cache.has(game)) cache.set(game, compileGuide(game))
  return cache.get(game)
}
export const affectsProof = (guide, id) => graph(guide).inputs.has(id)

export function resolveProgress(guide, state) {
  const direct = directItems(state)
  const original = baseline(guide)
  const { close, ids } = graph(original)
  // Keep unrecognized records for recovery, outside the private rule graph.
  const recorded = Object.entries(direct)
    .filter(([id, entry]) => ids.has(id) && entry.status === 'done')
    .map(([id]) => id)
  let queries
  const result = close(recorded, observedHistory(original, direct), (internal) => {
    queries = {
      ...internal,
      witness: (targets, minimum) =>
        targets.every((key) => ids.has(key)) ? internal.witness(targets, minimum) : null,
    }
  })
  const { known, supports, seeds, context } = result
  const conflictDetails = [...result.conflicts]
  if (!supportedScenario(original, direct))
    conflictDetails.push({
      ids: [],
      assertions: [],
      settings: conditions(original, direct),
      reason: 'The guide does not support this combination of settings.',
    })
  evidence.set(known, conflictDetails.length ? null : { ...queries, context: Object.freeze({ ...context }) })
  const items = { ...direct },
    proofs = {},
    awards = {}
  for (const [id, proof] of supports) {
    proofs[id] = { ...proof, manual: seeds.has(id) }
    if (!seeds.has(id)) items[id] = { status: 'done', implied: true }
  }
  for (const { id } of original.awards || [])
    awards[id] = { earned: known.has(id), automatic: supports.has(id), manual: seeds.has(id) }
  roots.set(items, direct)
  ruleBooks.set(items, original)
  return {
    items,
    proofs,
    known,
    seeds,
    awards,
    context,
    conflicts: conflictDetails.map((c) => c.ids),
    conflictDetails,
  }
}

const viewOf = (guide, direct) => {
  const view = supportedScenario(guide, direct) ? projectGuide(guide, direct) : baseline(guide)
  checkCatalog(view)
  return view
}
// A setting can move a cutoff. Judge the old state by its own guide and the new
// state by the new one, so that neither a move nor its Undo is missed.
export function deadlineEffects(from, to, a, b) {
  const effects = knownDeadlines(from, to, a, b)
  // A later event without an earlier record warrants a check, never an
  // inferred failure. Silence unrelated updates and a correction of a gap.
  for (const plan of orderedAwards(to, b).values()) {
    if ([...plan.gaps].some((id) => !a.known.has(id))) (effects.order ??= []).push(plan.id)
  }
  // Before choosing the rules, a possible cutoff warrants verification.
  // Never report a definite loss or a restored opportunity from that alone.
  const was = (id) => a.known.has(id),
    now = (id) => b.known.has(id)
  for (const s of to.steps) {
    if (!s.possibleWindows || s.outside || now(s.id) || excluded(to, s, now)) continue
    if (
      s.possibleWindows.some((w) => {
        const shift = windowShift(w, w, was, now)
        return shift && shift !== 'reopening'
      })
    ) {
      ;(effects.verify ??= []).push(s.id)
    }
  }
  return effects
}

function knownDeadlines(from, to, a, b) {
  const earlier = new Map(from.steps.map((s) => [s.id, s.outside ? undefined : s.window]))
  if (from === to || to.steps.every((s) => same(earlier.get(s.id), s.outside ? undefined : s.window)))
    return deadlineChanges(to, a, b)
  const was = (id) => a.known.has(id),
    now = (id) => b.known.has(id)
  const changes = {}
  const add = (name, id) => (changes[name] ??= []).push(id)
  for (const step of to.steps) {
    const { id, window } = step
    const old = earlier.get(id)
    if (step.outside || step.possibleWindows) continue
    if (excluded(from, step, was) && excluded(to, step, now)) continue
    if (same(old, window)) {
      for (const [name, ids] of Object.entries(
        deadlineChanges({ steps: [step], exclusive: to.exclusive }, a, b),
      ))
        for (const k of ids) add(name, k)
      continue
    }
    if (step.consequence && !was(id) && now(id)) add('crossing', id)
    if (now(id) || step.outside || (window && muted(step, b.items))) continue
    const shift = windowShift(old, window, was, now)
    if (shift) add(shift, id)
  }
  return changes
}
export function changesInKnowledge(guide, before, after) {
  const a = resolveProgress(guide, before),
    b = resolveProgress(guide, after)
  const gained = [],
    lost = [],
    locked = [],
    unlocked = []
  for (const id of new Set([...Object.keys(a.proofs), ...Object.keys(b.proofs)])) {
    if (!a.known.has(id) && b.known.has(id) && !b.seeds.has(id)) gained.push(id)
    else if (!a.known.has(id) && b.seeds.has(id) && b.proofs[id]) locked.push(id)
    else if (a.known.has(id) && !b.known.has(id) && !a.seeds.has(id)) lost.push(id)
    else if (a.known.has(id) && b.known.has(id)) {
      if (!a.proofs[id] && b.proofs[id]) locked.push(id)
      if (a.proofs[id] && !b.proofs[id]) unlocked.push(id)
    }
  }
  const effects = {
    gained: gained.sort(),
    lost: lost.sort(),
    locked: locked.sort(),
    unlocked: unlocked.sort(),
  }
  const from = viewOf(guide, directItems(before)),
    to = viewOf(guide, directItems(after))
  return { ...effects, ...deadlineEffects(from, to, a, b) }
}
// A second witness changes the explanation, never the checked state.
// Preserve that metadata in history without turning it into a save conflict.
export function reviewEffects({ locked, unlocked, ...effects }) {
  return effects
}
export const requiresReview = (effects) =>
  Object.entries(reviewEffects(effects)).some(
    ([key, ids]) => ids.length && key !== 'lost' && key !== 'reopening',
  )
