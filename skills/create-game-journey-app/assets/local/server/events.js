import { merge } from './store.js'
import { conditions, observedHistory, historyModel } from './contexts.js'
import {
  changesInKnowledge,
  directItems,
  reviewEffects,
  requiresReview,
  resolveProgress,
} from './progress.js'
import { same, commutes } from './changes.js'
export { same }
export const kinds = ['change', 'catchup', 'import', 'undo', 'restore', 'setup', 'review', 'correction']

// An older save may contain several contradictions after a catalog update.
// Removing evidence can only remove constraints. When adding evidence, test
// whether any minimal contradiction needs a new assertion. An old conflict
// can hide another, so try removing each of its witnesses independently.
function introducesConflict(guide, before, after, problems) {
  if (!problems.length) return false
  if (!resolveProgress(guide, before).conflicts.length) return true
  if (problems.some((p) => p.settings) && !same(conditions(guide, before), conditions(guide, after)))
    return true
  const previous = observedHistory(guide, before)
  const added = new Set(
    Object.keys(after).filter((id) => after[id].status === 'done' && before[id]?.status !== 'done'),
  )
  for (const [axis, value] of Object.entries(observedHistory(guide, after)))
    if (previous[axis] !== value) added.add(historyModel(guide).axes[axis].key)
  if (!added.size) return false
  const pending = [new Set()]
  const seen = new Set()
  while (pending.length) {
    const omitted = pending.pop()
    const key = JSON.stringify([...omitted].sort())
    if (seen.has(key)) continue
    // Bound repairs of unusually inconsistent legacy files. Pure corrections
    // take the fast path above and always remain available.
    if (seen.size >= 256) return true
    seen.add(key)
    const issues = omitted.size
      ? resolveProgress(guide, Object.fromEntries(Object.entries(after).filter(([id]) => !omitted.has(id))))
          .conflictDetails
      : problems
    let smallest
    for (const problem of issues) {
      if (problem.settings) continue
      const fields = [
        ...problem.assertions,
        ...Object.keys(problem.context).map((axis) => historyModel(guide).axes[axis].key),
      ]
      if (!fields.length || fields.some((id) => added.has(id))) return true
      if (!smallest || fields.length < smallest.length) smallest = fields
    }
    for (const id of smallest || []) pending.push(new Set([...omitted, id]))
  }
  return false
}

// These are review details, not the source of truth. The server constructs
// them again from the direct records at the current revision before writing.
export function examine(guide, current, changes, at = Date.now(), initialReview = false, times) {
  const direct = directItems(current)
  const next = merge(direct, changes, at, times)
  const entries = Object.keys(changes)
    .filter((id) => !same(direct[id], next[id]))
    .map((id) => [id, direct[id] ?? null, next[id] ?? null])
  const effects = changesInKnowledge(guide, initialReview ? {} : direct, next)
  const { conflicts, conflictDetails } = resolveProgress(guide, next)
  const blocked = introducesConflict(guide, direct, next, conflictDetails)
  // Increments commute and are deduplicated in the transaction.
  const expected = Object.fromEntries(
    Object.keys(changes)
      .filter((id) => !commutes(id, changes[id]))
      .map((id) => [id, direct[id]?.status ?? null]),
  )
  return {
    entries,
    next,
    effects,
    expected,
    conflicts,
    conflictDetails,
    blocked,
    needsReview: blocked || requiresReview(effects),
  }
}
export function reversal(entries) {
  return Object.fromEntries(entries.map(([id, before]) => [id, before?.status ?? 'todo']))
}
export function restoreChanges(items, snapshot) {
  const changes = {}
  for (const id of new Set([...Object.keys(items), ...Object.keys(snapshot)]))
    if (id !== 'ctx-reviewed' && !same(items[id], snapshot[id])) changes[id] = snapshot[id]?.status ?? 'todo'
  return changes
}
// Restoring an old running timer must not bill the days since that save.
export function frozenSnapshot(items, at) {
  const snapshot = { ...items }
  for (const [key, limit] of [
    ['ctx-session', 31536000000],
    ['ctx-watch', 604800000],
  ]) {
    const entry = snapshot[key],
      timer = entry?.status
    if (timer?.since == null) continue
    const elapsed = Math.min(limit, timer.elapsed + Math.max(0, at - timer.since))
    snapshot[key] = { ...entry, status: { ...timer, elapsed, since: null } }
  }
  return snapshot
}
export function replayTimes(changes, snapshot) {
  return Object.fromEntries(
    Object.keys(changes)
      .filter((id) => snapshot[id]?.at != null)
      .map((id) => [id, snapshot[id].at]),
  )
}
export function compensate(entries, at) {
  const before = frozenSnapshot(Object.fromEntries(entries.map(([id, old]) => [id, old])), at)
  const changes = Object.fromEntries(entries.map(([id]) => [id, before[id]?.status ?? 'todo']))
  return { changes, times: replayTimes(changes, before) }
}
export function matches(edit, proposal) {
  if (proposal.blocked) return false
  if (!same(edit.expected ?? {}, proposal.expected)) return false
  return edit.confirmed
    ? same(reviewEffects(edit.confirmed), reviewEffects(proposal.effects))
    : !proposal.needsReview
}
