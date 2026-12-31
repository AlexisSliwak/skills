import { receiptId, same } from '../server/changes.js'
import { historyMatches } from './scope.js'
import { rankLabels } from './lookup.js'
import { historyCurrent, undoPatch } from './recovery.js'

export function matchesLabel(text) {
  const rank = rankLabels(text)
  return (label) => rank(label) !== null
}

function dayKey(time) {
  const d = new Date(time)
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-')
}

export const versionGroups = {
  all: 'All versions',
  batch: 'Multiple entries',
  corrections: 'Undo, corrections & restores',
  imports: 'Imports',
  gained: 'Added linked checks',
  lost: 'Removed linked checks',
  baseline: 'Starting version',
}

// Filter only the summaries already in memory. The paging cursor always
// belongs to the unfiltered journal, even if the filter finds nothing.
export function visibleVersions(events, kind, day) {
  return events.filter((event) => {
    if (day && dayKey(event.observed ?? event.time) !== day) return false
    switch (kind) {
      case 'batch':
        return event.count > 1
      case 'corrections':
        return ['undo', 'correction', 'restore'].includes(event.kind)
      case 'imports':
        return ['import', 'catchup'].includes(event.kind)
      case 'gained':
      case 'lost':
        return event[kind] > 0
      case 'baseline':
        return ['fork', 'start', 'migration'].includes(event.kind)
      default:
        return true
    }
  })
}

export function findEdits({ versions, items }, label, text, earlier, state) {
  const matches = (id) => state === 'all' || (state === 'saved') === Object.hasOwn(items, id)
  if (text.trim()) return historyMatches(versions, label, text, earlier).filter(({ id }) => matches(id))
  if (state === 'all') return []
  const results = []
  for (const [id, address] of Object.entries({ ...earlier, ...versions })) {
    if (!matches(id)) continue
    const legacy = Number.isSafeInteger(address) && address >= 0
    if (!legacy && !receiptId(address)) continue
    const name = label(id)
    if (name) results.push({ id, name, ...(legacy ? { revision: address } : { request: address }) })
  }
  return results.sort((a, b) => a.name.localeCompare(b.name))
}

export function backupScope(visible, selected) {
  const add = []
  const remove = []
  for (const { key, kind } of visible) {
    if (kind === 'protected') continue
    if (selected.has(key)) remove.push(key)
    else if (kind === 'new' || kind === 'advance') add.push(key)
  }
  return { add, remove }
}

// A recomparison of the same file is never permission to add more rows.
// A removal has no live value, but still has a receipt.
export function retainedPicks(previous, rows, save) {
  const before = new Map(previous.rows.map((row) => [row.key, row]))
  const selected = new Set()
  let changed = 0
  for (const { id, key, kind, before: old } of rows) {
    const prior = before.get(key)
    if (
      !prior ||
      prior.kind !== kind ||
      previous.versions[id] !== save.versions[id] ||
      previous.source[id]?.at !== save.items[id]?.at ||
      !same(prior.before, old)
    )
      changed++
    else if (kind !== 'protected' && previous.selected.has(key)) selected.add(key)
  }
  return { selected, changed }
}

// The finite starter stores independently reversible observations. A title
// with linked transactions must check their membership before filtering.
export function reversibleEntries(catalog, event, items, versions, earlier) {
  const current = event.entries.filter((entry) => historyCurrent(entry, event, items, versions, earlier))
  if (!current.length) return []
  const { changes } = undoPatch(catalog, current, event.observed ?? event.time, items)
  return current.filter(([id]) => Object.hasOwn(changes, id))
}

// An empty roster differs from a confirmed zero or a comparison still loading.
export function trackerAwards(row, { awards, platforms = [], shareAwards }) {
  if (!awards?.length) return 'none'
  if (row.earlierPlatform) return 'unknown'
  const platform = row.platform || (!shareAwards && platforms.length === 1 ? platforms[0].id : null)
  if (platforms.length && !platforms.some((p) => p.id === platform)) return 'unknown'
  if (!awards.some((a) => !a.platforms || a.platforms.includes(platform))) return 'none'
  return Array.isArray(row.awards) ? 'ready' : 'unknown'
}

// Put the source beside a copy only when it matches the current filters.
// It counts toward the page size so More still reports the correct remainder.
export function runPage(active, matches, limit) {
  const source = active.parent && matches.find((row) => row.id === active.parent)
  if (!source || limit < 1) return [active, ...matches.slice(0, limit)]
  return [active, source, ...matches.filter((row) => row !== source).slice(0, limit - 1)]
}

export function inRunGroup(row, active, group, catalog) {
  if (group === 'related') return row.parent === active.id || row.id === active.parent
  if (group === 'player') return row.player === active.player
  if (group === 'compare')
    return !!(
      catalog.shareAwards &&
      row.player === active.player &&
      active.platform &&
      row.platform === active.platform &&
      catalog.platforms?.some((p) => p.id === active.platform) &&
      trackerAwards(active, catalog) === 'ready' &&
      trackerAwards(row, catalog) === 'ready'
    )
  return true
}

export function awardOverlap(row, active, catalog) {
  if (!inRunGroup(row, active, 'compare', catalog)) return null
  const base = new Set(active.awards)
  const other = new Set(row.awards)
  const shared = [...other].filter((award) => base.has(award)).length
  return { shared, here: other.size - shared, active: base.size - shared }
}
