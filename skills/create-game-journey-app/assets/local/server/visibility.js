// Display preferences for this tracker are separate from every playthrough fact.
export const displayModes = ['guided', 'strict', 'off']
import { baseline, panelKey, rowCatalog, variantsOf } from './contexts.js'
import { same } from './scenarios.js'
// A newly added feature never inherits consent from a different, previously
// unsupported panel. Extensions supply their own exact IDs on both ends.
const panels = new WeakMap()
export const helpKey = (id, card) => 'help-' + card.id + ':' + id

// Only variations in disclosed content need a new grant. A change to the
// time estimate or to a separate hint must not cover an unchanged name.
const content = new Set([
  'title',
  'description',
  'safe',
  'access',
  'accessAny',
  'accessCount',
  'area',
  'method',
  'window',
  'consequence',
  'ranks',
  'hold',
])
const scopes = new WeakMap()
function scopeFor(game, row) {
  if (!row.adapt) return
  if (!scopes.has(game)) scopes.set(game, new WeakMap())
  const cache = scopes.get(game)
  if (cache.has(row.adapt)) return cache.get(row.adapt)
  const { parts, outputs } = variantsOf(game)
  const fields = Object.keys(row.adapt)
  // Group related outputs together. Independent components never need a
  // Cartesian product and equivalent projections use the same slot.
  function slots(keys) {
    return parts.flatMap(({ spec, engine }) => {
      const selected = keys.filter((field) => outputs.get(row.adapt[field].by) === spec.id)
      if (!selected.length) return []
      const options = engine.inspect().possible.map(({ values }) =>
        selected.map((field) => {
          const { by, cases } = row.adapt[field]
          return cases ? cases[String(values[by])] : values[by]
        }),
      )
      return [{ selected, options }]
    })
  }
  const result = {
    version: game.rulesVersion || 'draft',
    entries: slots(fields.filter((key) => content.has(key))),
    galleries: slots(fields.filter((key) => key === 'media')),
  }
  cache.set(row.adapt, result)
  return result
}

// '#' is reserved outside catalog IDs. Use only the server's catalog version
// and component slots here, never names, directions, captions or file paths.
function scopedKey(row, group) {
  const game = rowCatalog(row)
  const scope = game && scopeFor(game, row)
  if (!scope?.[group].length) {
    const bound =
      group === 'galleries'
        ? row.adapt?.media
        : row.adapt && Object.keys(row.adapt).some((key) => content.has(key))
    return bound ? row.id + '#unresolved' : row.id
  }
  const codes = scope[group].map(({ selected, options }) => {
    if (selected.some((field) => row.unresolved?.includes(field))) return -1
    const value = selected.map((field) => row[field] ?? null)
    return options.findIndex((option) => same(option, value))
  })
  return [row.id, scope.version, ...codes].join('#')
}
export const entryKey = (row) => scopedKey(row, 'entries')
export const mediaKey = (row) => 'media:' + scopedKey(row, 'galleries')
export const detailKey = (row) =>
  JSON.stringify([entryKey(row), mediaKey(row), row.help?.map((card) => card.id), row.pending, row.outside])

export function visibilityScope(catalog, extraAwards = [], extensions = []) {
  const game = baseline(catalog)
  const rows = [...game.steps, ...(game.awards || game.trophies || []), ...extraAwards]
  const ids = new Set()
  const available = new Set([...extensions, ...(game.decisions || []).map(panelKey)])
  const variants = new Map()
  for (const s of rows) {
    const scope = scopeFor(game, s)
    if (scope?.entries.length) variants.set(s.id, scope)
    else ids.add(s.id)
    if (s.adapt?.media) {
      const group = scope.galleries[0]
      group?.options.forEach(([media], i) => {
        if (media?.length) available.add('media:' + [s.id, scope.version, i].join('#'))
      })
    } else if (s.media?.length) available.add('media:' + s.id)
    for (const list of [s.help, ...Object.values(s.adapt?.help?.cases || {})])
      for (const card of list || []) available.add(helpKey(s.id, card))
  }
  panels.set(ids, { available, variants })
  return ids
}

export function validEntry(key, ids) {
  if (typeof key !== 'string') return false
  if (ids.has(key)) return true
  const [id, version, ...codes] = key.split('#')
  const scope = panels.get(ids)?.variants.get(id)
  return (
    !!scope &&
    scope.version === version &&
    codes.length === scope.entries.length &&
    codes.every((code, i) => /^(0|[1-9][0-9]*)$/.test(code) && Number(code) < scope.entries[i].options.length)
  )
}
export function validPanel(key, ids) {
  return (
    typeof key === 'string' &&
    (panels.get(ids)?.available.has(key) === true ||
      (key.startsWith('guide:') && validEntry(key.slice(6), ids)))
  )
}

const exact = (obj, keys) =>
  !!obj && typeof obj === 'object' && !Array.isArray(obj) && Object.keys(obj).every((k) => keys.includes(k))
const distinct = (a, check) => Array.isArray(a) && a.length === new Set(a).size && a.every(check)

export function validVisibility(body, ids) {
  if (!exact(body, ['base', 'value']) || !Number.isSafeInteger(body.base) || body.base < 0) return false
  const { value } = body
  if (!exact(value, ['mode', 'kept', 'shown'])) return false
  const { mode, kept, shown = [] } = value
  return (
    displayModes.includes(mode) &&
    distinct(kept, (k) => validEntry(k, ids)) &&
    distinct(shown, (k) => validPanel(k, ids)) &&
    (mode !== 'off' || (!kept.length && !shown.length))
  )
}
