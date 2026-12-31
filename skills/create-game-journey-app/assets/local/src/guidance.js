import { availability, checklist, orderHint, pendingDecision, recommend, routeAnalysis } from './planner.js'
import { baseline, projectGuide, settingKey, variantsOf, optionalDetail } from '../server/contexts.js'
import { proofContext, proves, resolveProgress } from '../server/progress.js'
import { creditCeiling } from './routes.js'
import { merge } from '../server/store.js'

// A question must have a player-readable source. Neither a hidden value nor
// a preference is something the app can discover by optimizing a route.
function observations(view, progress, direct) {
  const fields = []
  const { parts } = variantsOf(view)
  const affected = new Set()
  for (const row of [...view.steps, ...(view.awards || [])]) {
    if (row.outside) continue
    for (const field of row.unresolved || []) {
      if (!optionalDetail(field)) affected.add(row.adapt[field].by)
    }
  }
  // A shared component may also change a cosmetic field. Keep inputs to
  // active outputs and exclusions, since even an indirect restriction matters.
  const inputs = new Set()
  for (const { spec } of parts) {
    if (!Object.keys(spec.base).some((key) => affected.has(key))) continue
    for (const { when, set } of spec.layers)
      if (Object.keys(set).some((key) => affected.has(key)))
        for (const key of Object.keys(when)) inputs.add(key)
    for (const when of spec.exclude || []) for (const key of Object.keys(when)) inputs.add(key)
  }
  for (const axis of view.settings || []) {
    const id = settingKey(axis)
    if (axis.inspect && !direct[id] && axis.default === undefined && inputs.has(axis.id))
      fields.push({
        id,
        label: axis.label,
        cue: axis.inspect,
        options: Object.entries(axis.values),
        evidence: false,
      })
  }
  for (const [name, axis] of Object.entries(view.context?.axes || {})) {
    const id = axis.key
    if (axis.inspect && id && !direct[id] && !progress.context[name])
      fields.push({
        id,
        label: axis.label,
        cue: axis.inspect,
        options: axis.values.map((k) => [k, axis.labels[k]]),
        evidence: true,
      })
  }
  return fields
}

// Try answers only in memory. Minimize the worst remaining number of
// inspections, then the size of the tree. Ties imply no probability model.
// For a wide problem look for a concrete useful question within the same cap.
function clarify(guide, progress, direct, goal) {
  const fields = observations(guide, progress, direct)
  if (!fields.length) return null
  const game = baseline(guide)
  const budget = 96
  const shallow = fields.reduce((n, f) => n * (f.options.length + 1), 1) > budget
  const supported = []
  if (shallow) fields.sort((a, b) => a.id.localeCompare(b.id))
  const memo = new Map()
  const solved = { depth: 0, nodes: 0, useful: true, certain: true }
  const stuck = { ...solved, useful: false, certain: false }
  function inspect(items) {
    const key = JSON.stringify(fields.map(({ id }) => items[id]?.status ?? null))
    if (memo.has(key)) return memo.get(key)
    const state = resolveProgress(game, items)
    let result = null
    if (!state.conflicts.length) {
      const view = projectGuide(game, items)
      const total = checklist(view, state.known, goal, items)
      const ready =
        total.finished ||
        recommend(view, state, items, goal).length ||
        pendingDecision(view, state, items, goal)
      result = ready ? solved : shallow ? stuck : choose(items)
    }
    memo.set(key, result)
    return result
  }
  function choose(items) {
    const candidates = []
    for (const field of fields) {
      if (items[field.id] || (shallow && memo.size + field.options.length > budget)) continue
      const answers = []
      const options = []
      for (const option of field.options) {
        const child = inspect(merge(items, { [field.id]: option[0] }, 0))
        if (child) {
          answers.push(child)
          options.push(option)
        }
      }
      if (shallow && options.length > 1) supported.push({ ...field, options, depth: null })
      if (!answers.some((child) => child.useful)) continue
      const depth = 1 + Math.max(...answers.map((x) => x.depth))
      const certain = answers.every((x) => x.certain)
      const nodes = 1 + answers.reduce((n, x) => n + x.nodes, 0)
      candidates.push({
        depth,
        nodes,
        certain,
        useful: true,
        field: {
          ...field,
          options,
          depth: !shallow && certain ? depth : null,
        },
      })
    }
    return (
      candidates.sort(
        (a, b) =>
          Number(b.certain) - Number(a.certain) ||
          a.depth - b.depth ||
          a.nodes - b.nodes ||
          a.field.options.length - b.field.options.length ||
          a.field.id.localeCompare(b.field.id),
      )[0] ?? stuck
    )
  }
  const immediate = choose(direct).field
  if (immediate || !shallow) return immediate ?? null

  // Sometimes no single reading is enough. Find a partial record where
  // one more answer changes an idle guide into a useful one. Ask only for
  // that reading, with ALL its real options, never the simulated answers.
  function witness(items, index) {
    if (index < 0) return null
    const field = supported[index]
    for (const [value] of field.options) {
      if (memo.size >= budget) break
      const trial = merge(items, { [field.id]: value }, 0)
      const answer = inspect(trial)
      if (!answer) continue
      if (answer.useful) return field
      const cue = witness(trial, index - 1)
      if (cue) return cue
    }
    return null
  }
  return witness(direct, supported.length - 1)
}

// Build the reading from the same scoped snapshot as the route. A selected
// goal can end before its roster does. Neither order nor anonymous credit
// identifies the entry the player is looking at.
export function guideReading(view, known, total) {
  const targets = new Set(total.credits)
  const groups = new Map()
  if (view.discoveryGroups?.length) {
    const rows = new Map([...view.steps, ...(view.awards || [])].map((s) => [s.id, s]))
    const context = proofContext(known)
    const has = (id) => proves(known, id)
    for (const group of view.discoveryGroups) {
      const active = group.ids.map((id) => rows.get(id)).filter((s) => s && !s.outside)
      if (!group.label || active.some((s) => s.pending || s.platformNeeded)) continue
      // A collection can span rival endings or their dependent stops. Do
      // not turn all variants into a target for a single playthrough.
      const members = active.filter((s) => availability(view, known, s) !== 'excluded')
      if (members.length < 2) continue
      const paths = new Set(members.map((s) => s.path || s.id))
      if (view.exclusive?.some((options) => options.filter((id) => paths.has(id)).length > 1)) continue
      const ids = members.map((s) => s.id)
      if (creditCeiling(view, ids, has, context, ids.length) < ids.length) continue
      const n = ids.filter((id) => known.has(id)).length
      const label = group.label + ' · ' + n + '/' + ids.length + ' checked'
      for (const id of ids) {
        if (!groups.has(id)) groups.set(id, [])
        groups.get(id).push(label)
      }
    }
  }
  function cue(s, state) {
    if (s.outside) return 'Outside the current rules. Previous checks stay in history.'
    if (state === 'done') return 'Recorded · Directions for reference'
    if (state === 'past') return 'The visit has passed. Verify what happened before recording it.'
    if (state === 'excluded') return 'Another path is recorded. These directions are for reference.'
    if (state === 'hold') return 'Check the current conditions before attempting this.'
    if (state === 'return') return 'Wait for the next visit or verify an earlier one.'
    if (total.verify.has(s.id)) return 'This entry may already count. Compare it with your record.'
    if (state === 'verify') return 'Check the earlier visit before continuing.'
    if (state === 'recover') return 'Alternate source · The original visit is a separate check.'
    if (state === 'later') return 'Check the requirements before starting this step.'
    if (s.covered || !targets.has(s.id) || !total.total || total.pending || total.ceiling < total.total)
      return ''
    if (total.finished) return 'The selected goal is met. This entry is still unchecked.'
    if (total.unnamed || total.total < 2 || total.total - total.count !== 1) return ''
    if (targets.size > total.total) return 'One more credit would meet the selected goal.'
    if (!total.otherPath.length) return 'Only this entry is unchecked for the selected goal.'
    return ''
  }
  return (s) => {
    const state = availability(view, known, s)
    return {
      note: [...(groups.get(s.id) || []), cue(s, state)].filter(Boolean).join(' · '),
      directions: state === 'recover' ? s.method.detail : s.description,
      recorded: known.has(s.id),
      reference: s.outside || ['done', 'past', 'excluded'].includes(state),
    }
  }
}

export function guidance(
  guide,
  progress,
  direct,
  goal,
  total = checklist(guide, progress.known, goal, direct),
) {
  const queue = recommend(guide, progress, direct, goal)
  const order = orderHint(guide, progress, total, queue[0]?.id)
  const decision = !queue.length && pendingDecision(guide, progress, direct, goal)
  const idle = !queue.length && !decision && !progress.conflicts.length && !total.finished
  const question = idle ? clarify(guide, progress, direct, goal) : null
  const limited = idle && !question && routeAnalysis(guide, progress, goal, total).limited
  return { queue, order, decision, question, limited }
}

// Only unfinished steps accept a preference. A previously saved preference
// remains removable even after a context change takes the step out of play.
const available = new Set(['ready', 'soon', 'later', 'return', 'choice', 'recover', 'original'])
export function canPlan(state, prior) {
  return state !== 'done' && (available.has(state) || prior === 'pin' || prior === 'later')
}
function statuses(view, progress, direct, id) {
  const step = view.steps.find((s) => s.id === id)
  if (!step || progress.conflicts.length || progress.known.has(id)) return []
  const state = availability(view, progress.known, step)
  const prior = direct[id]?.status
  if (!canPlan(state, prior)) return []
  const choices = prior ? ['todo'] : []
  if (available.has(state)) for (const value of ['pin', 'later']) if (value !== prior) choices.push(value)
  return choices
}
export function priorityOptions(view, progress, direct, goal, id) {
  return statuses(view, progress, direct, id).map((status) => {
    const draft = merge(direct, { [id]: status }, 0)
    return { status, next: recommend(view, progress, draft, goal)[0]?.id ?? null }
  })
}
export function priorityChange(game, { id, stamp }, status, direct, versions) {
  if (stamp !== versions[id] || direct[id]?.status === 'done') return null
  const progress = resolveProgress(game, direct)
  if (
    progress.conflicts.length ||
    !statuses(projectGuide(game, direct), progress, direct, id).includes(status)
  )
    return null
  return { [id]: status }
}
