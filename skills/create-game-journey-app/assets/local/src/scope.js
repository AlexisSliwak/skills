import { rankLabels } from './lookup.js'

export const validId = (id) => id === 'main' || /^[0-9a-f]{32}$/.test(id)
// A mistyped shared link must never direct edits into the original playthrough.
export function requestedRun(search, saved) {
  const values = new URLSearchParams(search).getAll('run')
  const candidate = values.length === 0 ? saved || 'main' : values[0]
  return values.length <= 1 && validId(candidate) ? candidate : 'invalid'
}
export function activeRun(prefix) {
  let saved
  try {
    saved = localStorage.getItem(prefix + '-active')
  } catch {
    /* the URL is enough */
  }
  const id = requestedRun(location.search, saved)
  // Storage is a default for new visits. Reloading an open tab must always
  // return to the playthrough that owns its drafts, including the first run.
  if (validId(id) && !new URLSearchParams(location.search).has('run')) {
    const url = new URL(location.href)
    url.searchParams.set('run', id)
    history.replaceState(history.state, '', url)
  }
  return id
}
export function runURL(path, id) {
  return !id || id === 'main' ? path : path + (path.includes('?') ? '&' : '?') + 'run=' + id
}
export function randomId() {
  return Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16).padStart(8, '0')).join(
    '',
  )
}
export function scopeKey(prefix, run) {
  return run === 'main' ? prefix : prefix + '-run-' + run
}
export function selectRun(prefix, id) {
  if (!validId(id)) return
  try {
    localStorage.setItem(prefix + '-active', id)
  } catch {
    /* URL still selects this playthrough */
  }
  location.assign('?run=' + id + '#journey')
}
// A copy can keep an available tracker type. No identifier has special
// meaning across games, including a type called "branch".
export function trackerMode(types, source) {
  return source && Object.hasOwn(types, source.mode) ? source.mode : Object.keys(types)[0]
}

// Use the owner's evidence for each line. A lone edition can label its
// own list, but cannot authorize shared account credit.
export function trackerDisplay(row, { platforms = [], runLabels, shareAwards }) {
  const selected = platforms.find((p) => p.id === row.platform)
  const retired = row.earlierPlatform || (row.platform && !selected)
  const edition = selected || (!retired && platforms.length === 1 && !shareAwards ? platforms[0] : null)
  return {
    name: row.id === 'main' && row.name === 'Original playthrough' ? 'Original tracker' : row.name,
    kind: runLabels && Object.hasOwn(runLabels, row.mode) ? runLabels[row.mode] : 'Tracker',
    platform: !platforms.length
      ? null
      : retired
        ? 'Earlier platform'
        : (edition?.label ?? 'Platform not set'),
    award: edition?.award || 'Awards',
  }
}

// A UI default is not evidence of an account's platform.
export function accountRuns(rows, active) {
  if (!active) return []
  if (!active.platform) return [active]
  return rows.filter((row) => row.player === active.player && row.platform === active.platform)
}
export function timelinePage(rows, page) {
  const merged = new Map(rows.map((row) => [row.revision, row]))
  for (const event of page.events) merged.set(event.revision, event)
  return [...merged.values()].sort((a, b) => b.revision - a.revision)
}

async function historyPage(read, before) {
  const page = await read(before)
  const events = page?.events
  if (
    !Array.isArray(events) ||
    typeof page.more !== 'boolean' ||
    (!events.length && (page.more || before != null)) ||
    events.some(
      ({ revision }, index) =>
        !Number.isSafeInteger(revision) ||
        revision < 0 ||
        revision !== (before == null ? events[0].revision : before - 1) - index,
    )
  )
    throw Error('Incomplete history page')
  return page
}

// The device's save can catch up after History has already read the new
// head. Keep the visible tail and its cursor, including a pending Load older.
export async function readTimeline(previous, revision, request, read) {
  let { rows, more, newer } = previous
  const before = request?.before
  if (before == null || previous.revision !== revision) {
    const page = await historyPage(read)
    const first = rows[0]
    const head = page.events[0]?.revision
    const overlap = first && page.events.find((row) => row.revision === first.revision)
    newer = 0
    if (
      request?.latest ||
      !first ||
      !page.more ||
      head < first.revision ||
      (overlap && overlap.time !== first.time)
    ) {
      rows = page.events
      more = page.more
    } else if (page.events.at(-1).revision > first.revision + 1) {
      // Avoid mixing two disjoint ranges or draining an entire older journal.
      newer = head - first.revision
    } else {
      if (page.events.at(-1).revision < rows.at(-1).revision) more = page.more
      rows = timelinePage(rows, page)
    }
  }
  if (more && before != null && rows.at(-1)?.revision === before) {
    const page = await historyPage(read, before)
    rows = timelinePage(rows, page)
    more = page.more
  }
  return { rows, more, newer, revision }
}

// The label callback owns disclosure. Never index raw IDs, old note text,
// field values or filenames. A tombstone's last receipt still has a label.
export function historyMatches(versions, label, text, earlier) {
  if (!text?.trim()) return []
  const rank = rankLabels(text)
  return Object.entries({ ...earlier, ...versions })
    .flatMap(([id, address]) => {
      const legacy = Number.isSafeInteger(address) && address >= 0
      if (!legacy && !address) return []
      const name = label(id)
      if (!name) return []
      const priority = rank(name)
      if (priority === null) return []
      return [
        {
          id,
          name,
          ...(legacy ? { revision: address } : { request: address }),
          priority,
        },
      ]
    })
    .sort((a, b) => a.priority - b.priority || a.name.localeCompare(b.name))
}
