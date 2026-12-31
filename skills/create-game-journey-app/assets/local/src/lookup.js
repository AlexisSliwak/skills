import { visibleFinish } from './disclosure.js'

const separator = ' · '

function searchablePart(text) {
  const words = text
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\p{S}]+/gu, ' ')
    .trim()
  return words || text
}

// Search only the labels the player can read in the current checklist.
// Fold Latin accents without erasing meaningful marks from other scripts.
function foldLabel(value) {
  // A prefix can end in final sigma even when the whole word does not.
  return (value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replaceAll('ς', 'σ')
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .trim()
}

export function searchLabel(value) {
  // Adding a number or cue must not erase a punctuation-only title.
  return foldLabel(value).split(separator).map(searchablePart).join(' ')
}

// A numbered clue can be part of a sentence, but #01 must not pick up #010.
function printedClue(query) {
  const mark = query.normalize('NFKC').trim()
  if (/^#[0-9]+$/.test(mark)) {
    return {
      number: Number(mark.slice(1)),
      matches: (label) =>
        label
          .normalize('NFKC')
          .match(/#\p{N}+/gu)
          ?.includes(mark),
    }
  }
  if (mark && !/[\p{L}\p{M}\p{N}\p{S}]/u.test(mark)) {
    return { matches: (label) => label.normalize('NFKC').includes(mark) }
  }
}

// Use the same match and ordering in the finder, History and restore review.
// Only the finder has neutral position shortcuts and separately visible cues.
export function rankLabels(query) {
  const clue = printedClue(query)
  const exact = foldLabel(query)
  const text = searchLabel(query)
  const words = text.split(' ').filter(Boolean)
  return (title, row) => {
    if (!exact) return 0
    if (clue?.number !== undefined && row?.number === clue.number) return 0
    if (!title) return null
    // Only the numbered suffix is ours. A printed title can itself contain ·.
    const parts = !row && title.includes(separator) ? title.split(/ · (#[0-9]+)(?: · |$)/) : null
    if (clue) {
      const labels = row ? [title, row.area, row.finish] : (parts ?? [title])
      if (!labels.some((label) => label && clue.matches(label))) return null
      if (clue.number !== undefined) return 1
    }
    const name = row?.name ?? searchLabel(title)
    const match = row?.match ?? name
    if (!clue && (!words.length || !words.every((word) => match.includes(word)))) return null
    if (parts && foldLabel(parts[0]) === exact) return 0
    if (name === text) return Number(foldLabel(title) !== exact)
    return name.startsWith(text) ? 2 : name.includes(text) ? 3 : 4
  }
}

// Lists and correction dialogs need to identify one of several checks
// even when their names and values are identical. Match the finder numbers.
export function recordLabels(view) {
  const rows = [...view.steps, ...(view.awards || [])]
  const names = rows.map(({ title }) => searchLabel(title))
  const seen = new Set()
  const repeated = new Set()
  for (const name of names) {
    if (seen.has(name)) repeated.add(name)
    seen.add(name)
  }
  return new Map(
    rows.map((row, i) => {
      const label = repeated.has(names[i])
        ? [row.title, '#' + (i + 1), visibleFinish(row) || row.area].filter(Boolean).join(separator)
        : row.title
      return [row.id, label]
    }),
  )
}

export function lookupRows(view, known, queue, awardLabel) {
  const order = new Map(queue.map(({ id, verifyCredit }, i) => [id, { rank: i, verify: !!verifyCredit }]))
  return [...view.steps, ...view.awards].map((row, i) => {
    const { id, title, area, outside, pending } = row
    const finish = visibleFinish(row)
    const done = known.has(id)
    const next = !done && !outside && !pending && order.get(id)
    const scope = done ? 'done' : next ? 'next' : 'left'
    return {
      id,
      title,
      area,
      finish,
      number: i + 1,
      kind: i < view.steps.length ? 'Step' : awardLabel,
      scope,
      rank: next ? next.rank : Infinity,
      status: done
        ? 'Done'
        : outside
          ? 'Outside scope'
          : pending
            ? 'Check conditions'
            : next
              ? next.verify
                ? 'Check record'
                : 'Up next'
              : 'Unchecked',
      name: searchLabel(title),
      match: [title, area, finish].filter(Boolean).map(searchLabel).join(' '),
    }
  })
}

export const filters = [
  ['all', 'All'],
  ['next', 'Up next'],
  ['left', 'Unchecked'],
  ['done', 'Done'],
]

export function lookup(rows, query, scope) {
  const rank = rankLabels(query)
  const counts = { all: 0, next: 0, left: 0, done: 0 }
  const hits = []
  for (const row of rows) {
    const score = rank(row.title, row)
    if (score === null) continue
    counts.all++
    counts[row.scope]++
    if (row.scope === 'next') counts.left++
    if (scope !== 'all' && scope !== row.scope && !(scope === 'left' && row.scope === 'next')) continue
    hits.push({ row, score })
  }
  hits.sort((a, b) => a.score - b.score || a.row.rank - b.row.rank || a.row.number - b.row.number)
  return { counts, results: hits.map((hit) => hit.row) }
}
