// Compare the actual game adapter with a separately authored planning ledger.
// The input directory contains only data. Never import its executable code.
import { readFileSync, lstatSync, readSync, openSync, closeSync } from 'node:fs'
import assert from 'node:assert/strict'
import { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateCatalog, testEntry, testSetup, mediaPaths, checkAccess } from '../server/catalog.js'
import { variantsOf, projectGuide, planKey, conditions, platformOf } from '../server/contexts.js'
import { checkInteractions } from './interactions.mjs'
import { checkStrategy } from './strategy.mjs'
import { guidance } from '../src/guidance.js'
import { allowedIds, profileOptions, validChangeSet } from '../server/store.js'
import { accessProgress, compareDecision, goalsFor, recommend } from '../src/planner.js'
import { focusOptions } from '../src/focus.js'
import { protectCatalog, protectNext } from '../src/spoilers.js'
import { creditMinimum, resolveProgress } from '../server/progress.js'
import { examine } from '../server/events.js'

const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value)

// A successful play can exercise just one qualifying subset. Check the full
// active roster independently, even when the next suggestion would be the same.
function checkAccessCounts(guide, known, expected, at) {
  assert(record(expected) && Object.keys(expected).length, 'Invalid access count map at ' + at)
  const steps = new Map(guide.steps.map((step) => [step.id, step]))
  for (const [id, prediction] of Object.entries(expected)) {
    const step = steps.get(id)
    const where = 'access count on ' + id + ' at ' + at
    assert(step && !step.outside && !step.pending, 'Unknown or unresolved step for ' + where)
    if (prediction === null) {
      assert(!step.accessCount, 'Unexpected ' + where)
      continue
    }
    assert(
      step.accessCount &&
        Array.isArray(prediction?.choices) &&
        prediction.choices.every((id) => typeof id === 'string'),
      'Missing or invalid ' + where,
    )
    const actual = accessProgress(guide, known, step.accessCount)
    assert.deepEqual(
      { ...actual, choices: [...actual.choices].sort() },
      { ...prediction, choices: [...prediction.choices].sort() },
      'Wrong ' + where,
    )
  }
}

// Compare the active step, not its neutral fallback, travel or rounded UI.
// Unknown duration and out-of-scope work are not verified untimed steps.
function checkMinutes(guide, expected, at, untested) {
  assert(record(expected) && Object.keys(expected).length, 'Invalid minutes map at ' + at)
  const steps = new Map(guide.steps.map((s) => [s.id, s]))
  for (const [id, minutes] of Object.entries(expected)) {
    const step = steps.get(id)
    assert(
      step && !step.outside && !step.unresolved?.some((k) => k === 'minutes' || k === 'outside'),
      'Unknown or unresolved step for minutes on ' + id + ' at ' + at,
    )
    assert.equal(step.minutes ?? null, minutes, 'Wrong minutes on ' + id + ' at ' + at)
    untested.get(id)?.delete(minutes)
  }
}

const playable = (step) => step && !step.verifyCredit && !step.decision && !step.tradeoff

// Track ordinary actions across all independent routes. Setup and inspections
// can precede the first play. A correction cannot make a used record fresh.
function playCoverage() {
  let offered = false,
    freshOffer = false,
    freshPlay = false,
    played = 0
  return {
    offer(step, fresh) {
      if (!playable(step)) return
      offered = true
      freshOffer ||= fresh
    },
    play(fresh) {
      played++
      freshPlay ||= fresh
    },
    report() {
      const openPlay = freshOffer && !freshPlay ? 'fresh' : offered && !played ? 'primary' : null
      return { played, openPlay }
    },
  }
}

// The menu may drop a goal after an edit. A matching 0/0 prediction
// for a hidden goal cannot be replayed on the player's screen.
function selectedChecklist(guide, known, direct, goal, at) {
  const { goals, targets } = focusOptions(guide, known, direct)
  if (goals.some(({ id }) => id === goal)) return targets[goal]
  const settings = { ...conditions(guide, direct), platform: platformOf(guide, direct)?.id }
  const available = goals.map(({ id }) => id)
  assert.fail(
    'Unavailable goal ' +
      JSON.stringify(goal) +
      ' at ' +
      at +
      ' with settings ' +
      JSON.stringify(settings) +
      '. Choose a goal from ' +
      JSON.stringify(available) +
      ' or rehearse this context separately.',
  )
}

// Expected traces come from an independent route review, including detours
// and failed writes. Exercise both the proposed edit and the effective state.
export function checkWalkthroughs(
  game,
  walks,
  untested = new Set(),
  untestedMinutes = new Map(),
  plays = playCoverage(),
) {
  const ids = allowedIds(game),
    options = profileOptions(game)
  const goals = new Set(goalsFor(game).map((g) => g.id))
  const allowed = [
    'set',
    'play',
    'toward',
    'blocked',
    'gained',
    'lost',
    'review',
    'warnings',
    'minutes',
    'accessCounts',
    'next',
    'decision',
    'question',
    'verifyCredit',
    'identified',
    'unnamed',
    'ceiling',
    'count',
    'pending',
    'finished',
    'known',
    'unknown',
    'avoid',
    'order',
  ]
  const titles = new Set()
  let checked = 0
  assert(Array.isArray(walks) && walks.length, 'Include an independent route in planning.walkthroughs')
  for (const walk of walks) {
    const { name, goal, checkpoints } = walk
    for (const key of Object.keys(walk))
      assert(['name', 'goal', 'checkpoints'].includes(key), 'Unsupported walkthrough field ' + key)
    assert(
      typeof name === 'string' && name.trim() && !titles.has(name) && goals.has(goal),
      'Invalid or repeated walkthrough or goal: ' + name,
    )
    titles.add(name)
    assert(
      Array.isArray(checkpoints) &&
        checkpoints.length >= 2 &&
        checkpoints.some((c) => c.set || c.play) &&
        checkpoints.some((c) => 'next' in c) &&
        checkpoints.some((c) => 'count' in c),
      'Check an edit, a count and the next suggestion in ' + name,
    )
    let direct = {}
    let fresh = true
    let previous
    const observe = rehearsal()
    for (const [i, c] of checkpoints.entries()) {
      const at = name + ' · ' + (i + 1)
      assert(record(c), 'Expected a checkpoint object at ' + at)
      const unexpected = Object.keys(c).filter((key) => !allowed.includes(key))
      assert(
        !unexpected.length,
        'Unrecognized prediction ' + unexpected.map((key) => JSON.stringify(key)).join(', ') + ' at ' + at,
      )
      assert(
        Object.keys(c).some(
          (k) => !['set', 'play'].includes(k) && (!['known', 'unknown', 'avoid'].includes(k) || c[k]?.length),
        ),
        'Empty prediction at ' + at + '. Predict the result of this edit.',
      )
      for (const key of ['known', 'unknown', 'avoid', 'gained', 'lost'])
        if (key in c) {
          assert(
            Array.isArray(c[key]) &&
              c[key].every((id) => ids.has(id)) &&
              new Set(c[key]).size === c[key].length,
            'Unknown or repeated check in ' + key + ' at ' + at,
          )
        }
      let proposal
      let change = c.set
      if ('play' in c) {
        assert(
          !('set' in c) && previous && previous.id === c.play && checkpoints[i - 1].next === c.play,
          'Play the previous primary action at ' + at,
        )
        assert(playable(previous), 'Model verification or a deliberate commitment separately at ' + at)
        change = { [c.play]: 'done' }
      }
      if ('set' in c || 'play' in c) {
        assert(
          validChangeSet({ request: 'catalog-walkthrough', changes: change }, ids, options),
          'Invalid edit at ' + at,
        )
        proposal = examine(game, direct, change, i + 1)
        if ('play' in c) {
          assert(!proposal.blocked && proposal.entries.length, 'Unplayable move at ' + at)
          plays.play(fresh)
        }
        assert.equal(
          proposal.blocked,
          'blocked' in c ? c.blocked : false,
          'Unexpected save eligibility at ' + at,
        )
        if ('review' in c) assert.equal(proposal.needsReview, c.review, 'Unexpected review at ' + at)
        if ('warnings' in c) {
          const expected = c.warnings
          assert(
            expected && typeof expected === 'object' && !Array.isArray(expected),
            'Invalid warnings at ' + at,
          )
          const kinds = ['closing', 'pausing', 'reopening', 'crossing', 'verify', 'order']
          const actual = {}
          for (const kind of kinds) {
            const keys = proposal.effects[kind]
            if (keys?.length) actual[kind] = [...keys].sort()
          }
          const wanted = {}
          for (const [kind, keys] of Object.entries(expected)) {
            assert(
              kinds.includes(kind) &&
                Array.isArray(keys) &&
                keys.length &&
                keys.every((id) => ids.has(id)) &&
                new Set(keys).size === keys.length,
              'Invalid warning group at ' + at,
            )
            wanted[kind] = [...keys].sort()
          }
          assert.deepEqual(actual, wanted, 'Wrong warning groups at ' + at)
        }
        for (const key of ['gained', 'lost'])
          if (key in c) assert.deepEqual(proposal.effects[key], [...c[key]].sort(), key + ' at ' + at)
        if (!proposal.blocked) direct = proposal.next
      } else
        assert(
          !['gained', 'lost', 'review', 'warnings', 'blocked'].some((k) => k in c),
          'Prediction needs an edit at ' + at,
        )
      const guide = projectGuide(game, direct)
      if ('minutes' in c) checkMinutes(guide, c.minutes, at, untestedMinutes)
      const progress = resolveProgress(game, direct)
      assert(!progress.conflicts.length, 'Conflicting saved history at ' + at)
      if ('accessCounts' in c) checkAccessCounts(guide, progress.known, c.accessCounts, at)
      const totals = selectedChecklist(guide, progress.known, direct, goal, at)
      if ('count' in c) assert.deepEqual([totals.count, totals.total], c.count, 'Wrong count at ' + at)
      for (const key of ['pending', 'finished', 'identified', 'unnamed', 'ceiling'])
        if (key in c) assert.equal(totals[key], c[key], key + ' at ' + at)
      for (const id of c.known || []) assert(progress.known.has(id), 'Missing ' + id + ' at ' + at)
      for (const id of c.unknown || []) assert(!progress.known.has(id), 'Unproven ' + id + ' at ' + at)
      const { queue, order: hint, decision, question } = guidance(guide, progress, direct, goal, totals)
      previous = queue[0]
      if (progress.known.size) fresh = false
      plays.offer(previous, fresh)
      if ('toward' in c) {
        for (const mode of ['guided', 'strict', 'off']) {
          const protectedView = protectCatalog(guide, direct, { mode, kept: [] }).guide
          const card = protectNext(previous, protectedView, progress.known)
          assert.equal(card?.whyLink ?? null, c.toward, 'Wrong destination at ' + at)
        }
      }
      if ('question' in c) assert.equal(question?.id ?? null, c.question, 'Wrong question at ' + at)
      if ('verifyCredit' in c)
        assert.equal(!!queue[0]?.verifyCredit, c.verifyCredit, 'Wrong verification advice at ' + at)
      if ('order' in c) {
        assert.deepEqual(
          hint ? { id: hint.id, status: hint.status } : null,
          c.order,
          'Wrong order advice at ' + at,
        )
      }
      if ('next' in c) assert.equal(queue[0]?.id ?? null, c.next, 'Wrong next action at ' + at)
      if ('decision' in c) assert.equal(decision?.id ?? null, c.decision, 'Wrong decision at ' + at)
      for (const id of c.avoid || [])
        assert(!queue.some((r) => r.id === id), 'Ineligible suggestion ' + id + ' at ' + at)
      if (observe(c, proposal, totals, progress)) untested.delete(goal)
      checked++
    }
  }
  return checked
}

// The reference transition table never enters the planner. Reconstruct each
// observation through the real write path and verify continuity between them.
export function checkStrategies(game, specs) {
  if (specs === undefined) return []
  const ids = allowedIds(game),
    options = profileOptions(game)
  const goals = new Set(goalsFor(game).map((g) => g.id))
  assert(
    Array.isArray(specs) && specs.length && new Set(specs.map((s) => s.name)).size === specs.length,
    'Supply distinct strategy tests',
  )
  return specs.map((spec) => {
    const { goal, views, name } = spec
    assert(
      goals.has(goal) && views && typeof views === 'object' && !Array.isArray(views),
      'A strategy needs its goal and observation records',
    )
    const names = new Set(Object.values(spec.states).map((s) => s.see))
    const records = new Map()
    const unique = new Set()
    const read = (key) => {
      assert(records.has(key), 'Missing public record for ' + key + ' in ' + name)
      return records.get(key)
    }
    for (const [key, edits] of Object.entries(views)) {
      assert(names.has(key) && Array.isArray(edits), 'Invalid observation in ' + name + ' · ' + key)
      let items = {}
      for (const [i, changes] of edits.entries()) {
        assert(
          validChangeSet({ request: 'reference-observation', changes }, ids, options),
          'Invalid observation edit at ' + key,
        )
        const edit = examine(game, items, changes, i + 1)
        assert(!edit.blocked && edit.entries.length, 'Conflicting or empty observation edit at ' + key)
        items = edit.next
      }
      const signature = JSON.stringify(Object.entries(items).sort(([a], [b]) => a.localeCompare(b)))
      assert(!unique.has(signature), 'Identical public records split by hidden information in ' + name)
      unique.add(signature)
      records.set(key, items)
    }
    const answers = new Map()
    const decide = (key) => {
      const direct = read(key)
      const guide = projectGuide(game, direct)
      const progress = resolveProgress(game, direct)
      const total = selectedChecklist(guide, progress.known, direct, goal, name + ' · ' + key)
      const { queue, decision, question } = guidance(guide, progress, direct, goal, total)
      const actions = queue.map((s) => (s.verifyCredit ? '?' + s.id : s.id))
      if (question) {
        actions.push('?' + question.id)
        answers.set(
          key,
          question.options.map(([value]) => value),
        )
      } else if (decision) {
        actions.push('?' + planKey(decision))
        const { rows } = compareDecision(guide, progress.known, goal, decision, undefined, 'fit', direct)
        answers.set(
          key,
          rows.filter((o) => !o.blocked).map((o) => o.id),
        )
      }
      const report = { actions, finished: total.finished }
      if (spec.projection) {
        const { facts, creditSets = [] } = spec.projection
        assert(
          facts.every((id) => ids.has(id)),
          'Unknown public fact in projection of ' + name,
        )
        const named = (id) => progress.known.has(id)
        report.known = facts.filter(named)
        report.creditFloors = creditSets.map((group) => {
          const credit = creditMinimum(progress.known, group)
          assert(credit.exact, 'Uncertified count in ' + name)
          return group.filter(named).length + credit.unnamed
        })
      }
      return report
    }
    const transition = (from, action, outcomes) => {
      const current = read(from)
      const key = action.startsWith('?') ? action.slice(1) : action
      if (answers.has(from)) {
        const values = outcomes.map((to) => read(to)[key]?.status)
        assert.deepEqual(
          values.sort(),
          [...answers.get(from)].sort(),
          'Incomplete answer coverage at ' + from,
        )
      }
      for (const to of outcomes) {
        if (from === to) continue // an attempt without a receipt
        const outcome = read(to)
        const value = options.has(key) ? outcome[key]?.status : 'done'
        const next = examine(game, current, { [key]: value }, views[from].length + 1)
        assert(value && !next.blocked, 'Inconsistent transition at ' + from)
        assert.deepEqual(next.next, outcome, 'Unobserved change on ' + from + ' → ' + action + ' → ' + to)
      }
    }
    const result = checkStrategy(spec, decide, transition)
    if (spec.projection) checkHistories(game, spec, records)
    return result
  })
}

// Equal intersections and minimum counts can hide an impossible row. Pin
// its positives in a private copy, then ask if all omitted facts can be
// absent *together*. Facts outside the projection remain unconstrained.
function checkHistories(game, { name, states, projection }, records) {
  for (const [id, { see, real }] of Object.entries(states)) {
    const where = name + ' · ' + see + ' [' + id + ']'
    const present = new Set(real)
    const absent = projection.facts.filter((key) => !present.has(key))
    const positives = Object.fromEntries(real.map((key) => [key, { status: 'done' }]))
    // Unchosen branches can lack a public record. The rules still apply.
    const { known, conflicts } = resolveProgress(game, { ...records.get(see), ...positives })
    const impossible = 'Impossible projected history at ' + where
    assert(!conflicts.length && !absent.some((key) => known.has(key)), impossible)
    if (!absent.length) continue
    const floor = creditMinimum(known, absent)
    assert(floor.exact, 'Uncertified projected history at ' + where)
    assert.equal(floor.unnamed, 0, impossible)
  }
}

// Scan only declared public media. Avoid walking the author's directory or
// importing data as executable code. Decode and inspect each actual asset too.
const signatures = {
  png: (b) => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')),
  jpg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  gif: (b) => ['GIF87a', 'GIF89a'].includes(b.toString('ascii', 0, 6)),
  webp: (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP',
  avif: (b) => ['ftypavif', 'ftypavis'].includes(b.toString('ascii', 4, 12)),
  mp4: (b) => b.toString('ascii', 4, 8) === 'ftyp' && !signatures.avif(b),
  webm: (b) => b.subarray(0, 4).equals(Buffer.from('1a45dfa3', 'hex')),
}
export function checkMedia(game, base) {
  const paths = mediaPaths(game)
  for (const src of paths) {
    let file = resolve(base)
    for (const part of src.slice(1).split('/')) {
      file = resolve(file, part)
      assert(!lstatSync(file).isSymbolicLink(), 'Unexpected media link ' + src)
    }
    assert(lstatSync(file).isFile(), 'Missing media file ' + src)
    const header = Buffer.alloc(32)
    const fd = openSync(file, 'r')
    try {
      readSync(fd, header, 0, header.length, 0)
    } finally {
      closeSync(fd)
    }
    const ext = src.split('.').pop()
    assert(signatures[ext === 'jpeg' ? 'jpg' : ext]?.(header), 'Wrong media format ' + src)
  }
  return paths
}

// A prediction is useful only at the actual transition. A later pin,
// duplicate receipt or scope-only change cannot stand in for a finish.
function rehearsal() {
  let started = false,
    finished = false,
    cap = null
  let previous
  return (checkpoint, proposal, totals, { known }) => {
    const before = previous
    previous = {
      known,
      count: totals.count,
      finished: totals.finished,
      credits: totals.credits,
      unnamed: totals.unnamed,
    }
    const predicted = checkpoint.count && 'next' in checkpoint && totals.total > 0
    const incomplete = totals.count < totals.total
    const changed = proposal && !proposal.blocked && proposal.entries.length > 0
    const transition = changed && predicted && before && before.finished !== totals.finished
    if (transition && started) {
      const a = totals.finished ? before : previous
      const b = totals.finished ? previous : before
      const added = b.credits.some((id) => b.known.has(id) && !a.known.has(id))
      // A platform can change the roster and the proof together. Ask what
      // the earlier evidence already proved about the finished roster.
      const prior = b.unnamed && !added ? creditMinimum(a.known, b.credits) : null
      const numeric =
        prior?.exact &&
        b.count > prior.unnamed + b.credits.filter((id) => a.known.has(id)).length &&
        proposal.entries.some(
          ([id, old, next]) =>
            id.startsWith('history:') ||
            id === 'ctx-platform' ||
            old?.status === 'done' ||
            next?.status === 'done',
        )
      if (b.count > a.count && (added || numeric)) {
        if (totals.finished && checkpoint.finished === true && checkpoint.next === null) finished = true
        if (finished && incomplete && checkpoint.finished === false) return true
      }
    }
    if (!totals.finished) finished = false
    if (!predicted || !incomplete) return false
    started = true

    // An inherently incompatible list needs a demonstrated limit and a
    // refused excess credit in this very list, never an unrelated conflict.
    if (
      checkpoint.finished !== false ||
      totals.pending ||
      checkpoint.ceiling !== totals.ceiling ||
      totals.ceiling >= totals.total
    )
      return false
    if (!known.size && checkpoint.pending === false && !proposal?.blocked)
      cap = { count: totals.ceiling, credits: new Set(totals.credits) }
    if (
      !cap ||
      !proposal?.blocked ||
      proposal.entries.length !== 1 ||
      totals.count !== cap.count ||
      totals.ceiling !== cap.count ||
      totals.credits.length !== cap.credits.size ||
      totals.credits.some((id) => !cap.credits.has(id))
    )
      return false
    const [id, , after] = proposal.entries[0]
    return (
      after?.status === 'done' &&
      cap.credits.has(id) &&
      !known.has(id) &&
      proposal.conflictDetails.some((p) => p.assertions.includes(id))
    )
  }
}

function indexLedger(rows, name) {
  assert(Array.isArray(rows), 'Missing planning ' + name + ' list')
  const result = new Map()
  for (const row of rows) {
    assert(record(row) && typeof row.id === 'string' && row.id.trim(), 'Invalid planning ' + name)
    assert(!result.has(row.id), 'Duplicate planning ' + name + ' ' + row.id)
    result.set(row.id, row)
  }
  return result
}

// The standalone release command also has to notice a lost case, even when
// all remaining predictions match. Count excluded combinations exactly once.
function checkComponent({ spec, engine }, component, settings) {
  assert(component, 'Missing context component: ' + spec.id)
  assert(record(component.axes), 'Invalid axes at ' + spec.id)
  assert.deepEqual(new Set(Object.keys(component.axes)), new Set(spec.axes), 'Different axes at ' + spec.id)
  let width = 1
  for (const key of spec.axes) {
    const values = component.axes[key]
    assert(Array.isArray(values) && values.length === settings[key].length, 'Different options for ' + key)
    assert.deepEqual(new Set(values), new Set(settings[key]), 'Different options for ' + key)
    width *= values.length
  }
  assert(
    Array.isArray(component.cases) && component.cases.length === width,
    'Missing or extra context case at ' + spec.id,
  )
  const seen = new Set()
  for (const row of component.cases) {
    assert(
      record(row) &&
        record(row.at) &&
        Object.keys(row).every((key) => ['at', 'expect', 'excluded', 'metadata'].includes(key)) &&
        Object.hasOwn(row, 'excluded') !== Object.hasOwn(row, 'expect'),
      'Invalid context case at ' + spec.id,
    )
    const key = JSON.stringify(spec.axes.map((axis) => row.at[axis]))
    assert(!seen.has(key), 'Duplicate context case at ' + spec.id + ' ' + key)
    seen.add(key)
    if ('excluded' in row) {
      assert(typeof row.excluded === 'string' && row.excluded.trim(), 'Explain excluded case at ' + spec.id)
      assert.throws(() => engine.resolve(row.at), /unsupported combination/)
    } else {
      assert.deepEqual(
        engine.resolve(row.at).values,
        row.expect,
        'Runtime context mismatch for ' + JSON.stringify(row.at),
      )
    }
  }
  return seen.size
}

// A declared grant is a claim to test against the rules. It must never
// supply its own proof. Scope an edition-specific reward to its own roster.
function checkGrants(game, rows) {
  const steps = new Map(game.steps.map((step) => [step.id, step]))
  for (const row of rows) {
    if (!row.grants?.length) continue
    const results = new Map()
    const receipt = (platform) => {
      if (!results.has(platform)) {
        const direct = { [row.id]: { status: 'done' } }
        if (platform) direct['ctx-platform'] = { status: platform }
        results.set(platform, resolveProgress(game, direct))
      }
      return results.get(platform)
    }
    for (const id of row.grants) {
      const platforms = steps.get(id).platforms ?? [null]
      const legal = platforms.map(receipt).filter((result) => !result.conflicts.length)
      assert(
        legal.length && legal.every((result) => result.known.has(id)),
        'Unproven grant from ' + row.id + ' to ' + id,
      )
    }
  }
}

export function verifyGame(game, ledger, { release = false } = {}) {
  validateCatalog(game)
  const { parts, settings } = variantsOf(game)
  const components = indexLedger(ledger.components, 'component')
  const comparisons = indexLedger(ledger.decisions, 'decision')
  const actors = new Map((game.decisions || []).map((d) => [d.id, d]))
  for (const decision of actors.values()) {
    const recorded = comparisons.get(decision.id)
    assert(recorded, 'Missing decision in planning ledger: ' + decision.id)
    assert.deepEqual(
      recorded.options.slice().sort(),
      decision.options.map((o) => o.id).sort(),
      'Different decision alternatives for ' + decision.id,
    )
    const criteria = Object.fromEntries(decision.criteria.map((c) => [c.key, [c.min, c.max, c.direction]]))
    assert.deepEqual(recorded.criteria, criteria, 'Different criteria for ' + decision.id)
  }
  for (const d of comparisons.values()) assert(actors.has(d.id), 'Unimplemented comparison: ' + d.id)
  let tested = 0
  const durations = new Map()
  const verifyView = (view) => {
    checkAccess(view)
    for (const d of actors.values()) compareDecision(view, new Set(), 'everything', d)
    for (const s of view.steps) {
      if (!s.outside && !s.unresolved?.includes('outside') && s.minutes != null) {
        if (!durations.has(s.id)) durations.set(s.id, new Set())
        durations.get(s.id).add(s.minutes)
      }
      if (s.pending || s.outside) continue
      if (s.method)
        assert(
          view.steps.some((x) => x.id === s.method.site && (x.window || x.possibleWindows?.length)),
          'Missing recovery window on ' + s.id,
        )
      if (s.upgrade) {
        const item = view.steps.find((x) => x.id === s.upgrade.item)
        assert(item?.pending || item?.ranks?.recipes?.[s.upgrade.rank], 'Unpriced rank on ' + s.id)
      }
    }
  }
  verifyView(projectGuide(game, {}))
  for (const part of parts) tested += checkComponent(part, components.get(part.spec.id), settings)
  for (const component of components.values())
    assert(
      parts.some((p) => p.spec.id === component.id),
      'Unimplemented component: ' + component.id,
    )
  const views = checkInteractions(game, verifyView)
  if (!game.fixture && (durations.size || game.travelMinutes > 0))
    assert(indexLedger(ledger.clocks, 'clock').size, 'Timed actions need a planning clock')
  const fresh = resolveProgress(game, {})
  const view = projectGuide(game, {})
  assert.equal(fresh.known.size, 0)
  const rows = [...game.steps, ...(game.awards || [])]
  checkGrants(game, rows)
  const testId = testEntry(game)
  const setup = examine(game, {}, testSetup(game), 0)
  assert(!setup.blocked, 'Choose legal testSetup conditions')
  assert(
    rows.some((s) => s.id === testId),
    'Missing test entry',
  )
  const edit = examine(game, setup.next, { [testId]: 'done' }, 1)
  assert(!edit.blocked, 'Choose a legal testEntry for the isolated check')
  const reverse = examine(game, edit.next, { [testId]: 'todo' }, 2)
  assert(!reverse.blocked, 'Cannot reverse test entry')
  assert.deepEqual(reverse.next, setup.next, 'Reversal changed the original test settings')
  const plays = playCoverage()
  for (const { id } of goalsFor(view)) {
    const queue = recommend(view, fresh, {}, id)
    plays.offer(queue[0], true)
    for (const mode of ['off', 'strict', 'guided']) {
      const { guide } = protectCatalog(view, {}, { mode, kept: [] })
      assert.equal(
        protectNext(queue[0], guide, fresh.known)?.id,
        queue[0]?.id,
        'Disclosure changed the route',
      )
    }
  }
  const untested = new Set(goalsFor(game).map((g) => g.id))
  const checkpoints =
    game.fixture && !ledger.walkthroughs
      ? 0
      : checkWalkthroughs(game, ledger.walkthroughs, untested, durations, plays)
  const { played, openPlay } = plays.report()
  const strategies = checkStrategies(game, ledger.strategies)
  const openRehearsals = [...untested]
  const openMinutes = [...durations]
    .filter(([, times]) => times.size)
    .map(([id, times]) => ({ id, minutes: [...times].sort((a, b) => a - b) }))
  if (release) {
    assert(!game.fixture, 'A calibration app cannot be released as a real guide.')
    assert(!openRehearsals.length, 'Missing finish and correction rehearsal for ' + openRehearsals.join(', '))
    assert(!openMinutes.length, 'Missing checkpoint minutes for ' + JSON.stringify(openMinutes.slice(0, 10)))
    assert(
      !openPlay,
      'Missing primary play' +
        (openPlay === 'fresh' ? ' from a fresh start' : '') +
        '. Predict next and follow it with a play checkpoint.',
    )
  }
  return {
    testId,
    checkpoints,
    played,
    openPlay,
    cases: tested,
    views,
    strategies,
    openRehearsals,
    openMinutes,
    decisions: actors.size,
    entries: rows.length,
  }
}

function checkInstalledGame() {
  const release = process.argv[2] === '--release'
  const dir = (!release && process.argv[2]) || resolve(dirname(fileURLToPath(import.meta.url)), '../data')
  if (release) assert.equal(process.argv.length, 3, 'Run --release against the installed application.')
  const read = (name) => JSON.parse(readFileSync(resolve(dir, name + '.json'), 'utf8'))
  const game = read('guide')
  const checked = verifyGame(game, read('planning'), { release })
  const media = checkMedia(game, process.argv[3] || resolve(dir, '../public'))
  if (process.argv[4] === '--list-media') console.log(JSON.stringify(media))
  else console.log('Runtime catalog and planning ledger agree.', { ...checked, media: media.length })
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    checkInstalledGame()
  } catch (error) {
    if (!(error instanceof assert.AssertionError || error instanceof SyntaxError)) throw error
    console.error('Catalog check failed. ' + error.message)
    process.exitCode = 1
  }
}
