// Shared authoring boundary. Reject a malformed adapter before reporting a
// healthy service or writing a project. This verifies structure, not game facts.
import {
  separateWorld,
  planKey,
  weightKey,
  panelKey,
  variantsOf,
  projectGuide,
  scenarioFields,
  historyFields,
} from './contexts.js'
import { compareOptions, same, timeWindow } from './scenarios.js'
import { merge, allowedIds, profileOptions, validChangeSet } from './store.js'
import { remainingAccess, resolveProgress } from './progress.js'

const check = (ok, message) => {
  if (!ok) throw Error(message)
}
const text = (value) => typeof value === 'string' && !!value.trim() && !/\p{Cs}/u.test(value)
// Limit placeholder checks to explanations. Names, codes and IDs may be literal.
const explained = (value) => text(value) && !/^(?:todo|tbd|fixme|\.{3}|…|\?+)[.:]?$/i.test(value.trim())
const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value)
const clean = (id) =>
  text(id) &&
  id === id.trim() &&
  id.length <= 256 &&
  !/[\u0000-\u0020\u007f#%?/]/u.test(id) &&
  !Object.hasOwn(Object.prototype, id)
const option = (id) => clean(id) && !['todo', '+1', '-1'].includes(id)
const factName = (id) => clean(id) && !/^(ctx-|history:|context:|reminder:|tries:|sequence:)/.test(id)

// An ignored qualifier can turn a conditional fact into an unconditional one.
// Apply the same check to a variant value as to the default it replaces.
function only(row, name, fields) {
  check(record(row), 'Invalid ' + name)
  const allowed = fields.split(' ')
  for (const key of Object.keys(row))
    check(key === 'metadata' || allowed.includes(key), 'Unsupported field ' + name + '.' + key)
}

function shapes(row, name, fields, valid) {
  for (const key of fields.split(' '))
    check(row[key] === undefined || valid(row[key]), 'Invalid ' + name + '.' + key)
}

function distinct(ids, where, valid = clean) {
  check(
    Array.isArray(ids) && ids.every(valid) && new Set(ids).size === ids.length,
    'Invalid or duplicate ' + where,
  )
  return new Set(ids)
}
const editable = new Set([
  'title',
  'description',
  'area',
  'minutes',
  'safe',
  'method',
  'window',
  'consequence',
  'access',
  'accessAny',
  'accessCount',
  'support',
  'outside',
  'hold',
  'manual',
  'ranks',
  'upgrade',
  'spend',
  'payout',
  'portable',
  'media',
  'help',
])
// Unknown behavior needs an implementation. Put passive annotations under
// metadata so the app cannot appear to support an ignored game mechanic.
const guideFields = new Set([
  'version',
  'rulesVersion',
  'slug',
  'title',
  'fixture',
  'testEntry',
  'testSetup',
  'metadata',
  'scope',
  'steps',
  'awards',
  'platforms',
  'shareAwards',
  'runLabels',
  'safeReasons',
  'routeLabel',
  'extraLabel',
  'discoveryGroups',
  'worldGoal',
  'goals',
  'defaultGoal',
  'resources',
  'travelMinutes',
  'metrics',
  'decisions',
  'settings',
  'variants',
  'facts',
  'rules',
  'context',
  'sequences',
  'constraints',
  'exclusive',
])
const goalFields = new Set(['id', 'label', 'detail', 'support', 'targets', 'minimum', 'perPath', 'metadata'])
function proofFields(guide) {
  distinct(guide.facts ?? [], 'private fact', factName)
  if (guide.context !== undefined) {
    only(guide.context, 'context', 'axes evidence exclude')
    shapes(guide.context, 'context', 'axes', record)
    shapes(guide.context, 'context', 'evidence exclude', Array.isArray)
  }
  for (const [name, list, output] of [
    ['rule', guide.rules, 'target'],
    ['history evidence', guide.context?.evidence, 'proves'],
    ['constraint', guide.constraints, ''],
    ['sequence', guide.sequences, ''],
  ]) {
    for (const row of list ?? []) {
      const common = 'context reason'
      if (output) {
        only(row, name, common + ' from minimum ' + output)
        distinct(row.from, name + ' inputs', factName)
        check(row.minimum === undefined || Number.isSafeInteger(row.minimum), 'Invalid minimum on ' + name)
      } else if (name === 'constraint') {
        only(row, name, common + ' members when min max symmetric')
        distinct(row.members, 'constraint members', factName)
        for (const key of ['min', 'max'])
          check(row[key] === undefined || Number.isSafeInteger(row[key]), 'Invalid bound on ' + name)
      } else {
        only(row, name, common + ' events grants provenBy')
        for (const key of ['events', 'grants', 'provenBy'])
          if (key in row) distinct(row[key], name + ' ' + key, factName)
      }
      check(explained(row.reason), 'Invalid reason on ' + name)
    }
  }
}
function declarations(guide) {
  check(record(guide), 'Invalid catalog')
  for (const key of Object.keys(guide))
    check(
      guideFields.has(key),
      'Unsupported catalog field ' + key + ' · implement its adapter or use metadata for annotations',
    )
  const { settings = [], platforms = [], decisions = [], variants = [], goals = [], scope } = guide
  shapes(
    guide,
    'catalog',
    'steps awards platforms settings decisions variants goals metrics discoveryGroups facts rules sequences constraints exclusive safeReasons',
    Array.isArray,
  )
  shapes(guide, 'catalog', 'resources runLabels', record)
  shapes(guide, 'catalog', 'fixture', (value) => typeof value === 'boolean')
  shapes(guide, 'catalog', 'routeLabel extraLabel', text)
  check(!guide.safeReasons || guide.safeReasons.every(explained), 'Invalid safeReasons')
  proofFields(guide)
  only(scope, 'scope', 'label kind detail asOf')
  if (guide.worldGoal !== undefined) {
    only(guide.worldGoal, 'world goal', 'label detail')
    shapes(guide.worldGoal, 'world goal', 'label detail', text)
  }
  check(
    text(guide.title) && guide.steps && (guide.steps.length || guide.awards?.length),
    'Name the game and at least one observable check',
  )
  check(
    ['finite', 'bounded', 'partial'].includes(scope.kind) && text(scope.label) && explained(scope.detail),
    'Name a finite, bounded or partial scope and its limits',
  )
  if (scope.kind !== 'finite')
    check(
      !/^(everything|100\s*%|all\s+content)$/i.test(scope.label.normalize('NFKC').trim()),
      'Name the bounded goal honestly',
    )
  if (scope.kind === 'partial' || scope.asOf !== undefined)
    check(
      text(scope.asOf) &&
        /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(scope.asOf) &&
        Number.isFinite(Date.parse(scope.asOf)) &&
        new Date(scope.asOf).toISOString().slice(0, 10) === scope.asOf,
      'Invalid coverage date',
    )
  const platformsById = distinct(
    platforms.map((p) => p.id),
    'platform',
    option,
  )
  for (const p of platforms) {
    only(p, 'platform', 'id label award action')
    check(
      text(p.label) && (p.award === undefined || text(p.award)) && (p.action === undefined || text(p.action)),
      'Name each platform and its applicable award label',
    )
  }
  if (guide.shareAwards !== undefined)
    check(
      typeof guide.shareAwards === 'boolean' &&
        (!guide.shareAwards || (platforms.length && guide.awards?.length)),
      'Award summaries need a player and platform scope',
    )
  if (guide.runLabels)
    check(
      record(guide.runLabels) &&
        Object.keys(guide.runLabels).length &&
        Object.entries(guide.runLabels).every(([key, label]) => option(key) && text(label)),
      'Invalid tracker labels',
    )
  if (guide.travelMinutes !== undefined)
    check(Number.isFinite(guide.travelMinutes) && guide.travelMinutes >= 0, 'Invalid travel time')
  for (const [unit, value] of Object.entries(guide.resources || {})) {
    only(value, 'resource ' + unit, 'one many')
    check(clean(unit) && text(value.one) && text(value.many), 'Missing resource names for ' + unit)
  }
  for (const [id, a] of Object.entries(guide.context?.axes || {})) {
    only(a, 'history axis ' + id, 'values key label labels inspect')
    if (a.inspect !== undefined)
      check(text(a.inspect) && a.key?.startsWith('history:'), 'Invalid inspection for ' + id)
    check(clean(id) && a.values?.length, 'Invalid history axis ' + id)
    distinct(a.values, 'values for ' + id, option)
    if (a.key && a.key !== 'ctx-platform')
      check(
        text(a.label) &&
          record(a.labels) &&
          Object.keys(a.labels).length === a.values.length &&
          a.values.every((v) => text(a.labels[v])),
        'A recorded history condition needs safe labels for each value on ' + id,
      )
    if (a.key === 'ctx-platform')
      check(
        a.values.length === platformsById.size && a.values.every((v) => platformsById.has(v)),
        'Platform history must match the roster',
      )
  }
  const settingIds = distinct(
    settings.map((s) => s.id),
    'setting',
  )
  for (const s of settings) {
    only(s, 'setting ' + s.id, 'id label values default inspect')
    if (s.inspect !== undefined)
      check(text(s.inspect) && s.default === undefined, 'Invalid inspection for ' + s.id)
    check(
      s.id !== 'platform' &&
        text(s.label) &&
        record(s.values) &&
        Object.keys(s.values).length > 1 &&
        Object.entries(s.values).every(([k, v]) => option(k) && text(v)),
      'Invalid setting ' + s.id,
    )
    if (s.default !== undefined)
      check(option(s.default) && Object.hasOwn(s.values, s.default), 'Unknown default for ' + s.id)
  }
  distinct(
    variants.map((v) => v.id),
    'variant component',
  )
  for (const v of variants) {
    only(v, 'variant ' + v.id, 'id axes base layers exclude')
    check(record(v.base) && Array.isArray(v.layers), 'Invalid variant ' + v.id)
    for (const row of v.layers) {
      only(row, 'variant layer ' + v.id, 'when set basis')
      check(explained(row.basis), 'Invalid basis for ' + v.id)
    }
    distinct(
      v.axes,
      'axes of ' + v.id,
      (id) => settingIds.has(id) || (id === 'platform' && platformsById.size > 0),
    )
    check(Object.keys(v.base).every(clean), 'Invalid output names in ' + v.id)
  }
  // Shared inputs require a single legal table. Otherwise compatible-looking
  // partial assignments can describe disjoint sets of possible worlds.
  const boundAxes = distinct(
    variants.flatMap((v) => v.axes),
    'axes shared by multiple components',
  )
  for (const axis of settingIds) check(boundAxes.has(axis), 'Unused setting ' + axis)
  const { parts, outputs } = variantsOf(guide)
  const values = new Map()
  for (const { engine, spec } of parts) {
    const rows = engine.inspect().possible
    for (const key of Object.keys(spec.base))
      values.set(
        key,
        rows.map((row) => row.values[key]),
      )
  }
  for (const metric of guide.metrics || []) {
    only(metric, 'metric', 'by label')
    check(
      outputs.has(metric.by) &&
        text(metric.label) &&
        values.get(metric.by).every((x) => x === null || ['number', 'string'].includes(typeof x)),
      'Unknown or malformed metric ' + metric.by,
    )
  }
  const keys = scenarioFields(guide).map(([id]) => id)
  distinct(
    [...keys, ...historyFields(guide).map(([id]) => id), 'ctx-platform'],
    'save setting',
    (key) =>
      clean(key) && !['ctx-session', 'ctx-watch', 'ctx-location', 'ctx-reviewed', 'ctx-recaps'].includes(key),
  )
  for (const d of decisions)
    check(/^ctx-/.test(planKey(d)) && /^ctx-/.test(weightKey(d)), 'Decision keys must be scoped settings')
  distinct(
    decisions.map((d) => d.id),
    'decision',
  )
  distinct(decisions.map(panelKey), 'decision reveal')
  const names = distinct(['awards', 'world', 'everything', ...goals.map((g) => g.id)], 'goal')
  const focus = new Set(names)
  if (!guide.steps.length) focus.delete('everything')
  if (!guide.awards?.length) focus.delete('awards')
  if (!separateWorld(guide)) focus.delete('world')
  if (guide.defaultGoal !== undefined) check(focus.has(guide.defaultGoal), 'Unknown default goal')
  return { focus, values, platformsById }
}

const nested = {
  accessCount: 'from minimum',
  safe: 'display explicitReveal title hint finish hold area when stop impact recovery stops verify passes pause alternative',
  method: 'site after place detail',
  upgrade: 'item rank',
  ranks: 'base costs recipes',
  window:
    'until landmark recovery priority advisory passes visitOrder reached pause stops verify affects when impact type',
  consequence: 'title action cue effect',
}

function validateField(field, value, id, ids, stepIds, units) {
  const what = 'Invalid ' + field + ' on ' + id
  if (Object.hasOwn(nested, field)) only(value, id + '.' + field, nested[field])
  if (['access', 'accessAny', 'support'].includes(field))
    distinct(value, field + ' on ' + id, (k) => ids.has(k) && k !== id)
  if (field === 'accessAny') check(value.length, what)
  if (field === 'accessCount') {
    const choices = distinct(value.from, 'accessCount on ' + id, (k) => ids.has(k) && k !== id)
    check(Number.isSafeInteger(value.minimum) && value.minimum > 0 && value.minimum <= choices.size, what)
  }
  if (field === 'minutes') timeWindow({ minutes: value })
  if (field === 'help') {
    check(Array.isArray(value) && value.length, what)
    distinct(
      value.map((card) => card?.id),
      'help on ' + id,
      // A colon separates the exact card ID from its entry in a saved panel.
      (key) => clean(key) && /^[\p{L}\p{N}_-][\p{L}\p{M}\p{N}_-]{0,63}$/u.test(key),
    )
    for (const card of value) {
      only(card, id + '.help', 'id kind cue steps link')
      check(['hint', 'method', 'problem'].includes(card.kind) && text(card.cue), what)
      if (card.link !== undefined) check(ids.has(card.link) && card.link !== id, what)
      check(Array.isArray(card.steps) && card.steps.length, what)
      for (const instruction of card.steps) {
        only(instruction, id + '.help.steps', 'action expect')
        check(text(instruction.action) && text(instruction.expect), what)
      }
    }
  }
  if (field === 'media') {
    check(Array.isArray(value) && value.length, what)
    distinct(
      value.map((m) => m.src),
      'media path on ' + id,
      (path) =>
        typeof path === 'string' && /^\/media\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.[a-z0-9]+$/.test(path),
    )
    for (const m of value) {
      only(m, id + '.media', 'kind src alt safe caption credit source transcript')
      const valid =
        m.kind === 'image' ? /\.(?:avif|png|jpe?g|webp|gif)$/ : m.kind === 'video' ? /\.(?:mp4|webm)$/ : null
      check(
        valid?.test(m.src) &&
          text(m.alt) &&
          (m.safe === undefined || typeof m.safe === 'boolean') &&
          (m.caption === undefined || text(m.caption)) &&
          (m.transcript === undefined ||
            ((m.kind === 'video' || m.src.endsWith('.gif')) &&
              Array.isArray(m.transcript) &&
              m.transcript.length &&
              m.transcript.every(text))) &&
          (m.credit === undefined || text(m.credit)),
        what,
      )
      if (m.source !== undefined)
        check(text(m.source) && /^https:\/\/[^\s/][^\s]*$/i.test(m.source) && URL.canParse(m.source), what)
    }
  }
  if (['outside', 'portable', 'manual'].includes(field)) check(typeof value === 'boolean', what)
  if (['area', 'description', 'title', 'hold'].includes(field)) check(text(value), what)
  if (field === 'safe') {
    for (const [key, v] of Object.entries(value)) {
      if (key === 'metadata') continue
      if (key === 'explicitReveal')
        check(typeof v === 'boolean' && (!v || value.display === 'protected'), what + ' · explicitReveal')
      else if (['passes', 'stops', 'verify'].includes(key))
        check(record(v) && Object.values(v).every(text), what)
      else check(text(v), what)
    }
    check(
      record(value) &&
        ['open', 'partial', 'protected'].includes(value.display) &&
        text(value.finish) &&
        (value.display === 'open' || (text(value.hint) && text(value.title))),
      what + ' · supply a safe completion cue',
    )
  }
  if (field === 'method')
    check(
      stepIds.has(value.site) &&
        value.site !== id &&
        stepIds.has(value.after) &&
        value.after !== id &&
        text(value.place) &&
        text(value.detail),
      what,
    )
  if (field === 'upgrade')
    check(
      stepIds.has(value.item) && value.item !== id && Number.isSafeInteger(value.rank) && value.rank > 0,
      what,
    )
  if (field === 'spend' || field === 'payout') {
    check(Array.isArray(value), what)
    distinct(
      value.map(([key]) => key),
      field + ' resource on ' + id,
      (k) => units.has(k) || stepIds.has(k),
    )
    for (const pair of value)
      check(
        Array.isArray(pair) &&
          pair.length === 2 &&
          (pair[1] === null || (Number.isFinite(pair[1]) && pair[1] >= 0)),
        what,
      )
  }
  if (field === 'ranks') {
    check(
      Number.isSafeInteger(value.base) &&
        value.base >= 0 &&
        Array.isArray(value.costs) &&
        value.costs.length &&
        record(value.recipes) &&
        Object.keys(value.recipes).length === value.costs.length,
      what,
    )
    for (const [i, price] of value.costs.entries()) {
      check(Array.isArray(price) && price.length === 2, what)
      const [k, caption] = price
      check(
        Number.isSafeInteger(k) && k === value.base + i + 1 && text(caption) && value.recipes[k]?.length,
        what + ' · use consecutive numbered ranks or adapt the price model',
      )
      validateField('spend', value.recipes[k], id, ids, stepIds, units)
      check(
        value.recipes[k].every(([unit, n]) => unit !== id && n > 0),
        what + ' · invalid ingredient',
      )
    }
  }
  if (field === 'window') {
    check(
      stepIds.has(value.until) && value.until !== id && text(value.landmark) && text(value.recovery),
      what,
    )
    shapes(value, id + '.window', 'type when impact', text)
    shapes(value, id + '.window', 'passes reached pause', record)
    shapes(value, id + '.window', 'stops verify affects', Array.isArray)
    check(value.priority === undefined || ['optional', 'critical'].includes(value.priority), what)
    check(value.advisory === undefined || typeof value.advisory === 'boolean', what)
    check(!(value.advisory && value.priority === 'critical'), 'A critical window cannot be advisory')
    for (const [exit, label] of Object.entries(value.passes || {}))
      check(stepIds.has(exit) && exit !== id && text(label), what)
    if (value.visitOrder !== undefined) {
      const exits = distinct(value.visitOrder, what, (k) => Object.hasOwn(value.passes || {}, k))
      check(
        exits.size >= 2 &&
          exits.size === Object.keys(value.passes).length &&
          value.visitOrder.at(-1) === value.until,
        what,
      )
    } else if (value.passes) {
      const exits = Object.keys(value.passes)
      check(exits.length >= 2 && exits.at(-1) === value.until, what)
      check(
        !exits.some((k) => /^(0|[1-9][0-9]*)$/.test(k) && Number(k) < 4294967295),
        'Declare visitOrder for numeric exits on ' + id,
      )
    }
    for (const [exit, witnesses] of Object.entries(value.reached || {})) {
      check((exit === value.until || Object.hasOwn(value.passes || {}, exit)) && witnesses?.length, what)
      distinct(witnesses, what, (k) => ids.has(k) && k !== id && k !== exit)
    }
    if (value.pause) {
      only(value.pause, id + '.window.pause', 'from until reason area')
      shapes(value.pause, id + '.window.pause', 'area', text)
      check(
        stepIds.has(value.pause.from) &&
          stepIds.has(value.pause.until) &&
          value.pause.from !== value.pause.until &&
          text(value.pause.reason),
        what,
      )
    }
    distinct(value.affects || [], what, (k) => ids.has(k) && k !== id)
    for (const trigger of [...(value.stops || []), ...(value.verify || [])]) {
      only(trigger, id + '.window trigger', 'all label')
      check(text(trigger.label) && trigger.all?.length, what)
      distinct(trigger.all, what, (k) => ids.has(k) && k !== id)
    }
    if (value.priority === 'critical') check(text(value.when) && text(value.impact), what)
  }
  if (field === 'consequence')
    check(
      ['title', 'action', 'cue', 'effect'].every((k) => text(value[k])),
      what,
    )
}
// Reject hard dependency cycles, but allow a branch join to have a real
// independent starting point. Awards can be recorded from a platform list.
export function checkAccess(guide) {
  const open = new Set((guide.awards || []).map((a) => a.id))
  const left = new Map(guide.steps.map((s) => [s.id, s]))
  while (left.size) {
    const size = left.size
    for (const [id, s] of left) {
      if (
        !s.pending &&
        !s.outside &&
        ((s.access || []).some((k) => !open.has(k)) || remainingAccess(s, (k) => open.has(k)).length)
      )
        continue
      open.add(id)
      left.delete(id)
    }
    check(left.size < size, 'Unreachable prerequisite cycle: ' + [...left.keys()].slice(0, 6).join(', '))
  }
}
const rowFields = new Set([
  ...editable,
  'id',
  'extra',
  'path',
  'world',
  'worldSupport',
  'grants',
  'adapt',
  'platforms',
  'source',
  'sources',
  'counts',
  'notes',
  'basis',
  'metadata',
])
export function validateCatalog(guide) {
  const { focus, values, platformsById } = declarations(guide)
  const rows = [...guide.steps, ...(guide.awards || [])]
  const ids = distinct(
    rows.map((r) => r.id),
    'check ID',
    factName,
  )
  const stepIds = new Set(guide.steps.map((r) => r.id))
  if (guide.testEntry !== undefined) check(ids.has(guide.testEntry), 'Invalid testEntry')
  const groups = guide.discoveryGroups || []
  distinct(
    groups.map((g) => g?.key),
    'collection group',
  )
  for (const group of groups) {
    only(group, 'collection group ' + group.key, 'key label mode ids note')
    check(text(group.mode) && group.ids?.length, 'Invalid collection group ' + group.key)
    shapes(group, 'collection group ' + group.key, 'label note', text)
    distinct(group.ids, 'collection group ' + group.key, (id) => stepIds.has(id))
  }
  const units = new Set(Object.keys(guide.resources || {}))
  for (const unit of units) check(!ids.has(unit), 'Resource names and checks must be distinct: ' + unit)
  const used = new Set(guide.metrics?.map((m) => m.by))
  for (const row of rows) {
    const { id } = row
    for (const key of Object.keys(row))
      check(
        rowFields.has(key),
        'Unsupported field ' + id + '.' + key + ' · implement its adapter or use metadata for annotations',
      )
    for (const key of ['extra', 'world', 'worldSupport'])
      if (key in row) check(typeof row[key] === 'boolean', 'Invalid flag on ' + id)
    shapes(row, id, 'adapt counts', record)
    if (!stepIds.has(id)) {
      // Only actions have a place in the queue, budget and deadline engine.
      for (const field of [
        'accessCount',
        'extra',
        'manual',
        'ranks',
        'method',
        'portable',
        'world',
        'worldSupport',
        'counts',
        'window',
        'consequence',
        'minutes',
        'spend',
        'payout',
        'upgrade',
      ])
        check(
          !(field in row) && !Object.hasOwn(row.adapt || {}, field),
          'Step field ' + field + ' on award ' + id,
        )
    }
    for (const [name, credit] of Object.entries(row.counts || {}))
      check(
        text(name) && name !== 'world' && (credit === true || credit === 1 || text(credit)),
        'Invalid counter ' + name + ' on ' + id,
      )
    if (row.grants !== undefined)
      distinct(row.grants, 'grants on ' + id, (key) => stepIds.has(key) && key !== id)
    check(
      text(row.title) && row.safe && (text(row.description) || !stepIds.has(id)),
      'Missing instructions or cue on ' + id,
    )
    if (row.path !== undefined)
      check(
        (guide.exclusive || []).some((group) => group.includes(row.path)),
        'Unknown path on ' + id,
      )
    if (row.platforms !== undefined)
      distinct(row.platforms, 'platform restriction on ' + id, (key) => platformsById.has(key))
    for (const field of editable)
      if (row[field] != null) validateField(field, row[field], id, ids, stepIds, units)
    for (const [field, binding] of Object.entries(row.adapt || {})) {
      check(
        editable.has(field) && record(binding) && values.has(binding.by),
        'Invalid binding on ' + id + '.' + field,
      )
      used.add(binding.by)
      only(binding, id + '.adapt.' + field, 'by cases')
      const cases = binding.cases
      if (field === 'help') check(record(cases), 'Use explicit help cases for ' + id)
      const possibilities = values.get(binding.by)
      if (cases !== undefined) {
        check(record(cases), 'Invalid cases on ' + id + '.' + field)
        const aliases = new Map()
        for (const value of possibilities) {
          const key = String(value)
          check(
            (value === null || ['string', 'number', 'boolean'].includes(typeof value)) &&
              (!aliases.has(key) || aliases.get(key) === value),
            'Ambiguous case key on ' + id + '.' + field,
          )
          aliases.set(key, value)
        }
        check(
          Object.keys(cases).every((k) => possibilities.some((v) => String(v) === k)),
          'Unknown case on ' + id + '.' + field,
        )
      }
      for (const output of possibilities) {
        if (cases) check(Object.hasOwn(cases, String(output)), 'Missing case on ' + id + '.' + field)
        const v = cases ? cases[String(output)] : output
        if (v !== null) validateField(field, v, id, ids, stepIds, units)
        else check(!['title', 'description', 'safe'].includes(field), 'Missing projected content on ' + id)
      }
    }
    if (row.adapt?.help) {
      const keys = new Map()
      for (const list of [row.help, ...Object.values(row.adapt.help.cases)]) {
        for (const card of list || []) {
          check(
            !keys.has(card.id) || same(keys.get(card.id), card),
            'Reused help ID for a different hint on ' + id,
          )
          keys.set(card.id, card)
        }
      }
    }
  }
  const finishes = new Map()
  // A fixed target of N is different from "all applicable" if a smaller
  // edition or a branch can leave fewer than N records in the list.
  const scoped = new Set(rows.filter((r) => r.platforms || r.outside || r.adapt?.outside).map((r) => r.id))
  const finish = (id, targets, minimum, perPath) => {
    if (!targets.length) return
    const branch = !!(perPath && guide.exclusive?.length)
    const signature = JSON.stringify([
      [...targets].sort(),
      minimum ?? (branch || targets.some((key) => scoped.has(key)) ? 'active' : targets.length),
      branch,
    ])
    check(!finishes.has(signature), 'Duplicate finish for ' + id + ' and ' + finishes.get(signature))
    finishes.set(signature, id)
  }
  if (focus.has('everything')) finish('everything', [...ids], undefined, true)
  if (focus.has('world'))
    finish(
      'world',
      guide.steps.filter((s) => s.world).map((s) => s.id),
    )
  if (focus.has('awards'))
    finish(
      'awards',
      guide.awards.map((s) => s.id),
    )
  for (const g of guide.goals || []) {
    for (const field of Object.keys(g))
      check(goalFields.has(field), 'Unsupported goal field ' + field + ' on ' + g.id)
    check(g.perPath === undefined || typeof g.perPath === 'boolean', 'Invalid perPath on ' + g.id)
    check(text(g.label) && text(g.detail) && g.targets?.length, 'Empty goal ' + g.id)
    distinct(g.targets, 'targets of ' + g.id, (id) => ids.has(id))
    distinct(g.support || [], 'support of ' + g.id, (id) => stepIds.has(id))
    if (g.minimum !== undefined)
      check(
        Number.isSafeInteger(g.minimum) && g.minimum > 0 && g.minimum <= g.targets.length,
        'Impossible threshold for ' + g.id,
      )
    finish(g.id, g.targets, g.minimum, g.perPath)
  }
  for (const d of guide.decisions || []) {
    only(
      d,
      'decision ' + d.id,
      'id label title description safe options criteria priority preference protected panel planKey weightKey',
    )
    for (const key of ['preference', 'protected'])
      check(d[key] === undefined || typeof d[key] === 'boolean', 'Invalid ' + key + ' on ' + d.id)
    for (const criterion of d.criteria)
      only(criterion, 'criterion ' + criterion.key, 'key label min max direction weight unit')
    check(
      text(d.label) && text(d.title) && text(d.description) && text(d.safe) && d.options.length >= 2,
      'Incomplete decision ' + d.id,
    )
    const options = distinct(
      d.options.map((o) => o.id),
      'alternatives for ' + d.id,
      (id) => option(id) && stepIds.has(id),
    )
    check(
      d.preference === true ||
        (guide.exclusive || []).some((g) => g.length === options.size && g.every((k) => options.has(k))),
      'Declare an exclusive decision or a reversible preference for ' + d.id,
    )
    const keys = distinct(
      d.criteria.map((c) => c.key),
      'criteria of ' + d.id,
      option,
    )
    check(
      d.criteria.every((c) => text(c.label)),
      'Name every criterion in ' + d.id,
    )
    compareOptions(d.criteria, [], { favor: d.priority ? [d.priority] : [] })
    for (const o of d.options) {
      only(o, 'option ' + o.id, 'id detail safe values blocks')
      check(
        text(o.detail) && text(o.safe) && record(o.values) && Object.keys(o.values).length === keys.size,
        'Missing consequences or ratings for ' + o.id,
      )
      distinct(o.blocks || [], 'goals blocked by ' + o.id, (id) => focus.has(id))
      for (const c of d.criteria) {
        const v = o.values[c.key]
        const bound = (n) => n === null || (Number.isFinite(n) && n >= c.min && n <= c.max)
        if (v?.by) {
          only(v, 'rating on ' + o.id, 'by')
          used.add(v.by)
          check(
            values.has(v.by) && values.get(v.by).every(bound),
            'Unknown or out-of-range rating for ' + o.id,
          )
        } else if (v?.minutes) {
          only(v, 'rating on ' + o.id, 'minutes')
          check(v.minutes.length > 0, 'No timed actions for ' + o.id)
          distinct(v.minutes, 'timing path of ' + o.id, (id) => stepIds.has(id))
        } else check(bound(v), 'Invalid rating for ' + o.id + '.' + c.key)
      }
    }
  }
  for (const field of values.keys()) check(used.has(field), 'Unused variant output ' + field)
  resolveProgress(guide, {})
  checkAccess(projectGuide(guide, {}))
  return guide
}

export function testEntry(guide) {
  if (guide.testEntry !== undefined) return guide.testEntry
  const rows = [...guide.steps, ...(guide.awards || [])]
  const shared = rows.find((s) => !s.outside && !s.platforms && !s.adapt)
  if (shared) return shared.id
  const view = projectGuide(guide, merge({}, guide.testSetup ?? {}, 1))
  const active = [...view.steps, ...view.awards].find((s) => !s.pending && !s.outside)
  return active?.id ?? rows.find((s) => !s.outside && s.platforms)?.id ?? rows[0].id
}

// A disposable test may need an explicit platform or other conditions. These
// fields are never defaults and are never applied to a player's playthrough.
export function testSetup(guide) {
  const id = testEntry(guide)
  const row = [...guide.steps, ...(guide.awards || [])].find((s) => s.id === id)
  check(row, 'Missing test entry')
  const setup =
    guide.testSetup === undefined
      ? row.platforms
        ? { 'ctx-platform': row.platforms[0] }
        : {}
      : guide.testSetup
  check(record(setup), 'Invalid testSetup')
  if (Object.keys(setup).length) {
    const fields = profileOptions(guide)
    check(
      Object.keys(setup).every((k) => fields.has(k) && (k.startsWith('ctx-') || k.startsWith('history:'))) &&
        validChangeSet({ request: 'setup-case-01', changes: setup }, allowedIds(guide), fields),
      'Invalid testSetup conditions',
    )
  }
  const projected = projectGuide(guide, merge({}, setup, 1))
  const checkable = [...projected.steps, ...projected.awards].find((s) => s.id === id)
  check(!checkable.pending && !checkable.outside, 'Provide a reachable testEntry or its testSetup conditions')
  return setup
}

export function mediaPaths(guide) {
  const paths = new Set()
  const include = (rows) => {
    for (const row of rows || []) paths.add(row.src)
  }
  const { parts, outputs } = variantsOf(guide)
  for (const row of [...guide.steps, ...(guide.awards || [])]) {
    include(row.media)
    const b = row.adapt?.media
    if (!b) continue
    const group = parts.find((p) => p.spec.id === outputs.get(b.by))
    for (const { values } of group.engine.inspect().possible) {
      const content = values[b.by]
      include(b.cases ? b.cases[String(content)] : content)
    }
  }
  check(new Set([...paths].map((p) => p.toLowerCase())).size === paths.size, 'Ambiguous media filenames')
  return [...paths].sort()
}
