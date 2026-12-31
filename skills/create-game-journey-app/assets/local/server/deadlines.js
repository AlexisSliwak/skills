// A cutoff changes what to recommend, never what the player is known to have done.
// Each alternative is sufficient. Every fact inside one alternative is required.
// A unique receipt beyond an exit can establish departure between checkpoints.
// It does not by itself establish the whole checkpoint or an earlier pickup.
export function departed(window, exit, has) {
  return has(exit) || !!window.reached?.[exit]?.some(has)
}

function crossed(window, has) {
  return (
    !!window && (departed(window, window.until, has) || !!window.stops?.some(({ all }) => all.every(has)))
  )
}

export const passed = (w, has) => !w?.advisory && crossed(w, has)
export const paused = (w, has) => !!w?.pause && departed(w, w.pause.from, has) && !has(w.pause.until)
export const visitOrder = (w) => w.visitOrder ?? Object.keys(w.passes || {})

export function cutoffAt(window, id, has) {
  if (!window || !id) return
  const matches = (exit) =>
    (exit === id || window.reached?.[exit]?.includes(id)) && !departed(window, exit, has)
  if (matches(window.until)) return window.landmark
  const group = window.stops?.find(({ all }) => all.includes(id) && all.every((k) => k === id || has(k)))
  if (group) return group.label
  for (const exit of visitOrder(window)) if (matches(exit)) return window.passes[exit]
}

export function uncertainty(window, has) {
  const question = window?.verify?.find(({ all }) => all.every(has))
  if (question) return question
  // A good time to stop may be known even when the last opportunity is not.
  if (window?.advisory && crossed(window, has)) return { label: window.recovery }
}

// A recorded return can restore access without retracting the departure.
// Calculate the net change, even across a batch or a different ruleset.
export function windowShift(old, current, was, now) {
  if (passed(current, now)) return !passed(old, was) ? 'closing' : null
  if (uncertainty(current, now) && !uncertainty(old, was)) return 'verify'
  if (passed(old, was)) return 'reopening'
  const visits = (w, has) => {
    const away = new Set(
      Object.keys(w?.passes || {}).filter((k) => k !== w.pause?.from && departed(w, k, has)),
    )
    if (paused(w, has)) away.add(w.pause.from)
    return away
  }
  const before = visits(old, was),
    after = visits(current, now)
  for (const k of after) if (!before.has(k)) return 'pausing'
  for (const k of before) if (!after.has(k)) return 'reopening'
  if (old?.advisory && uncertainty(old, was) && !uncertainty(current, now)) return 'reopening'
}
// A recorded alternative rules out its rivals and the steps on their paths.
// A missing prerequisite is only unknown, so it never counts here.
export function excluded(guide, step, has) {
  const path = step.path || step.id
  return !has(path) && !!guide.exclusive?.some((group) => group.includes(path) && group.some(has))
}
export const reminderKey = (id) => 'reminder:' + id
export const muted = (step, items) =>
  !!step.window && step.window.priority !== 'critical' && items[reminderKey(step.id)]?.status === 'off'

export function deadlineChanges(guide, before, after, enabled = () => true) {
  const was = (id) => before.known.has(id),
    now = (id) => after.known.has(id)
  const changes = {}
  const add = (name, id) => (changes[name] ??= []).push(id)
  for (const s of guide.steps) {
    const { id, window } = s
    if (s.outside || s.possibleWindows) continue
    if (s.consequence && !was(id) && now(id)) add('crossing', id)
    if (!window || now(id) || muted(s, after.items) || !enabled(s, after.items)) continue
    // Nothing is left to lose. The edit that makes the choice still warns.
    if (excluded(guide, s, was) && excluded(guide, s, now)) continue
    const shift = windowShift(window, window, was, now)
    if (shift) add(shift, id)
  }
  return changes
}
