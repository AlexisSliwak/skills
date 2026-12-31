import { platformOf } from '../server/contexts.js'
import { checklist, goalsFor } from './planner.js'

// The full list (or awards on an awards-only guide) stays visible even
// with no applicable entries. Pending rosters still need a way to be seen.
export function focusOptions(catalog, known, direct) {
  const all = goalsFor(catalog, platformOf(catalog, direct))
  const targets = Object.fromEntries(all.map(({ id }) => [id, checklist(catalog, known, id, direct)]))
  const goals = all.filter(
    ({ id }) =>
      id === 'everything' ||
      (!catalog.steps.length && id === 'awards') ||
      targets[id].total > 0 ||
      targets[id].pending,
  )
  return { goals, targets }
}
