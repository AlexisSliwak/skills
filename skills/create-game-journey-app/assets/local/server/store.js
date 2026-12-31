import { historyFields, scenarioFields, canMute } from './contexts.js'
// Award status is catalog metadata. No prefix guesses at the meaning of a check.
export const allowedIds = (guide) =>
  new Map([
    ...guide.steps.map(({ id }) => [id, 'step']),
    ...(guide.awards || []).map(({ id }) => [id, 'award']),
  ])
export const profileOptions = (guide) =>
  new Map([
    ...scenarioFields(guide),
    ...historyFields(guide),
    ...(guide.platforms?.length ? [['ctx-platform', new Set(guide.platforms.map((p) => p.id))]] : []),
    ...guide.steps.filter((s) => canMute(guide, s)).map((s) => ['reminder:' + s.id, new Set(['off'])]),
  ])

import { guardsValid, receiptId, same } from './changes.js'

// Legacy migration and file validation use the same value checks without
// pretending an offline file was read from the current server revision.
export function validEdit(input, allowed, profile = new Map()) {
  if (!validChangeSet(input, allowed, profile) || !guardsValid(input)) return false
  // The previous value may belong to a retired option. It is compared with
  // the stored observation and can never be used as the proposed value.
  return Object.entries(input.expected ?? {}).every(
    ([id, value]) => value === null || priorValue(id, value, profile),
  )
}
export function priorValue(id, value, profile) {
  if (id === 'ctx-recaps') return profile.get(id)?.has(value) === true
  if (typeof value === 'string')
    return value.length > 0 && value.length <= 4096 && !['todo', '+1', '-1'].includes(value)
  return profile.get(id)?.has(value) === true
}
export function validChangeSet(input, allowed, profile = new Map()) {
  if (!input || !receiptId(input.request)) return false
  if (!input.changes || typeof input.changes !== 'object' || Array.isArray(input.changes)) return false
  if (input.times !== undefined) {
    if (
      !['undo', 'restore', 'import'].includes(input.kind) ||
      !input.times ||
      typeof input.times !== 'object' ||
      Array.isArray(input.times)
    )
      return false
    if (
      Object.entries(input.times).some(
        ([id, at]) =>
          !Object.hasOwn(input.changes, id) || !Number.isSafeInteger(at) || at < 0 || at > 8640000000000000,
      )
    )
      return false
  }
  const entries = Object.entries(input.changes)
  return (
    entries.length > 0 &&
    entries.length <= allowed.size + profile.size &&
    entries.every(([id, state]) =>
      profile.has(id)
        ? state === 'todo' ||
          profile.get(id).has(state) ||
          (id.startsWith('tries:') && (state === '+1' || state === '-1'))
        : allowed.has(id) &&
          (allowed.get(id) === 'award' ? ['todo', 'done'] : ['todo', 'done', 'pin', 'later']).includes(state),
    )
  )
}

export function merge(current, changes, at, times = {}) {
  const next = { ...current }
  for (const [id, status] of Object.entries(changes)) {
    // Apply taps after locking the row. Replaying a receipt won't increase
    // a boss counter twice, and simultaneous taps from two devices both count.
    if (id.startsWith('tries:') && (status === '+1' || status === '-1')) {
      const count = Math.min(9999, Math.max(0, Number(next[id]?.status || 0) + Number(status)))
      if (count) next[id] = { status: String(count), at }
      else delete next[id]
      continue
    }
    if (status === 'todo') delete next[id]
    else if (!same(next[id]?.status, status) || id === 'ctx-location' || Object.hasOwn(times, id))
      next[id] = { status, at: times[id] ?? at }
  }
  return next
}
