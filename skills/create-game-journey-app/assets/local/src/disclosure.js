import {
  displayModes as spoilerModes,
  validPanel,
  validEntry,
  entryKey,
  mediaKey,
  helpKey,
} from '../server/visibility.js'
export { spoilerModes }

// The full entry retains the authored cue under safe. A covered row
// exposes only the fields approved for the current protection level.
export function visibleFinish(row) {
  return row?.finish ?? (row?.covered ? undefined : row?.safe?.finish)
}

export function spoilerPreference(saved, valid) {
  // Earlier versions wrote a boolean for "hide future steps".
  if (saved === false) return { mode: 'off', kept: [] }
  const mode = spoilerModes.includes(saved?.mode) ? saved.mode : 'guided'
  const ids = mode === saved?.mode && mode !== 'off' && Array.isArray(saved?.kept) ? saved.kept : []
  const shown =
    mode === saved?.mode && mode !== 'off' && Array.isArray(saved?.shown)
      ? [...new Set(saved.shown.filter((k) => validPanel(k, valid)))]
      : []
  return withPanels({ mode, kept: [...new Set(ids.filter((id) => validEntry(id, valid)))] }, shown)
}

function withPanels({ mode, kept }, shown) {
  return shown.length ? { mode, kept, shown } : { mode, kept }
}

export function setPanel(prefs, key, visible) {
  if (prefs.mode === 'off') return prefs
  const shown = new Set(prefs.shown)
  if (visible) shown.add(key)
  else shown.delete(key)
  return withPanels(prefs, [...shown])
}

export function setSpoilerMode(prefs, mode) {
  if (mode === prefs.mode || !spoilerModes.includes(mode)) return prefs
  // A more restrictive choice must protect the whole guide immediately.
  return { mode, kept: [] }
}

export function setDisclosure(prefs, entry, visible) {
  if (prefs.mode === 'off') return prefs
  const row = typeof entry === 'string' ? { id: entry } : entry
  const key = entryKey(row)
  const kept = new Set(prefs.kept)
  if (visible) kept.add(key)
  else kept.delete(key)
  const panels = prefs.shown || []
  // Do not withdraw consent for other entries, decisions or alternate galleries.
  function retain(panel) {
    if (panel.startsWith('choice:') || !panel.includes(':')) return true
    if (panel.startsWith('media:')) return panel !== mediaKey(row)
    if (panel.startsWith('guide:')) return panel !== 'guide:' + key
    if (panel.startsWith('help-') && row.adapt?.help)
      return !row.help?.some((card) => helpKey(row.id, card) === panel)
    return panel.slice(panel.indexOf(':') + 1) !== row.id
  }
  return withPanels({ ...prefs, kept: [...kept] }, visible ? panels : panels.filter(retain))
}

// A personal check can identify the thing the player just encountered.
// A derived fact or a route checkpoint is never a license to reveal a title.
export function confirmedName(mode, item) {
  return mode === 'guided' && item?.status === 'done' && !item.implied
}

// Remember this specific gallery separately from the name and description.
// Never send covered URLs, alt text or captions to a rendered element.
export function mediaFor(row, prefs, preview = false) {
  const media = row.media || []
  if (prefs.mode === 'off') return media
  const subject =
    prefs.kept?.includes(entryKey(row)) || (prefs.mode === 'guided' && row.safe?.display === 'open')
  if ((!preview || subject) && prefs.shown?.includes(mediaKey(row))) return media
  return prefs.mode === 'guided' ? media.filter((m) => m.safe === true) : []
}

// Keeping a title or a gallery grants no hint. A card key belongs to
// exactly one entry, including when a different ruleset changes its help.
export function helpFor(row, prefs) {
  const names = { hint: 'Hint', method: 'Walkthrough', problem: 'Troubleshooting' }
  return (row.help || []).map((card, i) => {
    const key = helpKey(row.id, card)
    const open = prefs.mode === 'off' || prefs.shown?.includes(key)
    const cue = prefs.mode === 'strict' && !open ? names[card.kind] + ' ' + (i + 1) : card.cue
    return { key, cue, ...(open ? { steps: card.steps, link: card.link } : {}) }
  })
}
