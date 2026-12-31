import { confirmedName, spoilerPreference } from './disclosure.js'
import { visibilityScope, entryKey } from '../server/visibility.js'
import { availability, routeReason } from './planner.js'

// Preserve every trigger and numeric threshold. Only reviewed text may be
// shown on a covered row. Unknown content gets the generic fallback.
function protectWindow(w, cue) {
  if (!w) return
  const { until, reached, type, priority, affects, advisory } = w
  const fallback = 'Pause before continuing the current objective.'
  const conditions = (entries, kind) =>
    entries?.map(({ all }) => ({
      all,
      label: cue[kind]?.[all.join('+')] || 'Check the requirements before continuing.',
    }))
  return {
    until,
    reached,
    type,
    priority,
    advisory,
    visitOrder: w.visitOrder,
    affects,
    when: cue.when || 'During this visit',
    landmark: cue.stop || fallback,
    impact: cue.impact || (advisory ? 'This is a suggested pause.' : 'A limited opportunity may close.'),
    recovery:
      cue.recovery ||
      (advisory
        ? 'Check whether this is still available in the game.'
        : 'Check the game before recording this. You may need an earlier save.'),
    stops: conditions(w.stops, 'stops'),
    verify: conditions(w.verify, 'verify'),
    passes:
      w.passes && Object.fromEntries(Object.keys(w.passes).map((id) => [id, cue.passes?.[id] || fallback])),
    pause: w.pause && {
      from: w.pause.from,
      until: w.pause.until,
      reason: cue.pause || 'Wait for the next visit.',
    },
  }
}

export function protectCatalog(catalog, direct, saved) {
  const valid = visibilityScope(catalog)
  const prefs = spoilerPreference(saved, valid)
  const { mode } = prefs
  if (mode === 'off') return { guide: catalog, prefs }
  const kept = new Set(prefs.kept)
  function project(s, i, award) {
    if (kept.has(entryKey(s))) {
      // Only the current instructions belong here. Help and media have their
      // own selectors, and the unprojected cases can contain other answers.
      const { adapt, media, help, ...visible } = s
      return { ...visible, disclosed: true }
    }
    const { id, extra, manual, path, world, worldSupport, access, minutes, portable } = s
    const hint = s.safe || {}
    const name = (award ? 'Award ' : 'Step ') + String(i + 1).padStart(2, '0')
    // A receipt on a shared screen may still have a sealed name. Also,
    // direct evidence doesn't identify which variant title the player saw.
    const known = !hint.explicitReveal && !s.adapt?.title && confirmedName(mode, direct[id])
    const guided = mode === 'guided'
    // Approval covers only the named fields. Even a safe pickup can have
    // sensitive recovery text, walkthroughs or linked rewards.
    const open = guided && hint.display === 'open'
    const readable = open || (guided && hint.display === 'partial')
    return {
      id,
      outside: s.outside,
      pending: s.pending,
      unresolved: s.unresolved,
      platformNeeded: s.platformNeeded,
      hold: s.hold && (hint.hold || (open ? s.hold : 'Check availability before attempting.')),
      accessAny: s.accessAny,
      accessCount: s.accessCount,
      extra,
      manual,
      path,
      world,
      worldSupport,
      access,
      minutes,
      portable,
      title: known || readable ? s.title : (guided && hint.title) || name,
      covered: !open,
      finish: guided ? hint.finish : undefined,
      known,
      description:
        open && s.description
          ? s.description
          : guided
            ? hint.hint || 'Review this entry before checking it.'
            : 'Details hidden.',
      area: open ? s.area : (guided && hint.area) || (s.area ? 'Protected' : undefined),
      window: protectWindow(s.window, hint),
      consequence: s.consequence && {
        title: 'Irreversible choice',
        cue: hint.stop || 'Pause before this choice',
        effect: hint.impact || 'One choice may exclude another path.',
        action: 'Keep a separate game save before choosing.',
      },
      method: s.method && {
        site: s.method.site,
        after: s.method.after,
        place: 'Alternate source',
        detail: hint.alternative || 'Check for another source. Verify the original visit separately.',
      },
    }
  }
  const { platforms, fixture, title, exclusive } = catalog
  return {
    prefs,
    guide: {
      platforms: platforms || [],
      fixture,
      title,
      exclusive,
      safeReasons: mode === 'guided' && Array.isArray(catalog.safeReasons) ? catalog.safeReasons : [],
      steps: catalog.steps.map((s, i) => project(s, i, false)),
      awards: (catalog.awards || []).map((s, i) => project(s, i, true)),
    },
  }
}

// Calculate score, feasibility and order on the original catalog first.
export function protectNext(target, view, known) {
  if (!target) return
  const s = view.steps.find((row) => row.id === target.id)
  if (!s) return
  const status = availability(view, known, s)
  // Resolve both ends through the same disclosure policy. An open tool
  // can be the prerequisite of a still-hidden encounter.
  const destination =
    !target.verifyCredit && target.toward && target.toward !== s.id
      ? view.steps.find((row) => row.id === target.toward)
      : undefined
  return {
    ...s,
    score: target.score,
    timing: target.timing,
    decision: target.decision,
    verifyCredit: target.verifyCredit,
    tradeoff: target.tradeoff,
    whyLink: destination?.id,
    description: status === 'recover' ? s.method.detail : s.description,
    cause: target.cause,
    why: routeReason(target.cause, s, known, destination),
  }
}
