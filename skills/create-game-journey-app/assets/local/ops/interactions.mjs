// Find settings that can interact through the *consumer* of two outputs.
// Partial projections can hide a dependency cycle or a missing recipe. Use
// complete legal contexts, varying only the inputs to each obligation when
// the full product is too large. The independent planning ledger still tests
// each component's actual values, including its excluded combinations.
import { applyScenario, variantsOf } from '../server/contexts.js'

const limit = 4096

// Strong components of the union of all possible prerequisite edges. A cycle
// in any one projection must lie wholly in one of these components.
function* knots(edges) {
  const incoming = new Map([...edges.keys()].map((k) => [k, []]))
  for (const [k, deps] of edges) for (const id of deps) incoming.get(id)?.push(k)
  const seen = new Set()
  const order = []
  for (const start of edges.keys()) {
    if (seen.has(start)) continue
    const stack = [[start, false]]
    while (stack.length) {
      const [id, done] = stack.pop()
      if (done) order.push(id)
      else if (!seen.has(id)) {
        seen.add(id)
        stack.push([id, true])
        for (const k of edges.get(id)) if (edges.has(k)) stack.push([k, false])
      }
    }
  }
  for (const start of order.reverse()) {
    if (!seen.delete(start)) continue
    const group = new Set([start])
    for (const id of group) for (const k of incoming.get(id)) if (seen.delete(k)) group.add(k)
    if (group.size > 1) yield group
  }
}

export function checkInteractions(game, checkView) {
  const { parts, outputs } = variantsOf(game)
  const fields = new Map()
  const factors = parts.map(({ engine, spec }) => {
    const rows = engine.inspect().possible
    for (const by of Object.keys(spec.base))
      fields.set(
        by,
        rows.map((row) => row.values[by]),
      )
    return { id: spec.id, contexts: rows.map((row) => row.context) }
  })
  if (game.platforms?.length && !parts.some(({ spec }) => spec.axes.includes('platform')))
    factors.push({ id: Symbol('platform'), contexts: game.platforms.map(({ id }) => ({ platform: id })) })
  const platform = factors.find((f) => f.contexts[0].platform)?.id
  const baseline = Object.assign({}, ...factors.map((f) => f.contexts[0]))
  const tested = new Set()
  const size = (rows) => rows.reduce((n, f) => n * f.contexts.length, 1)
  function verify(group, where) {
    const vary = factors.filter((f) => group.has(f.id) && f.contexts.length > 1)
    if (size(vary) > limit)
      throw Error('Too many interacting settings for ' + where + '. Decompose or prove this case separately.')
    function visit(at, n) {
      if (n < vary.length) {
        for (const row of vary[n].contexts) visit({ ...at, ...row }, n + 1)
        return
      }
      const key = JSON.stringify(at)
      if (tested.has(key)) return
      try {
        checkView(applyScenario(game, at))
      } catch (error) {
        throw Error(error.message + ' in ' + key, { cause: error })
      }
      tested.add(key)
    }
    visit(baseline, 0)
  }
  if (size(factors) <= limit) {
    verify(new Set(factors.map((f) => f.id)), 'whole game')
    return tested.size
  }

  const steps = new Map(game.steps.map((s) => [s.id, s]))
  const variants = (s, field) => {
    const binding = s.adapt?.[field]
    if (!binding) return [s[field]]
    return fields.get(binding.by).map((v) => (binding.cases ? binding.cases[String(v)] : v))
  }
  function consumers(ids, keys) {
    const group = new Set()
    for (const id of ids) {
      const s = steps.get(id)
      if (s.platforms) group.add(platform)
      for (const field of keys) if (s.adapt?.[field]) group.add(outputs.get(s.adapt[field].by))
    }
    return group
  }
  for (const f of factors) verify(new Set([f.id]), 'component')
  const edges = new Map()
  for (const row of game.steps) {
    // An estimate can be visible only on one platform, with two independent
    // settings controlling its duration and the membership of this step.
    if (row.adapt?.minutes || row.minutes != null) {
      const timing = consumers([row.id], ['minutes', 'outside'])
      if (timing.size > 1) verify(timing, 'timing ' + row.id)
    }
    const links = ['access', 'accessAny'].flatMap((k) => variants(row, k).flatMap((v) => v || []))
    for (const group of variants(row, 'accessCount')) if (group) links.push(...group.from)
    edges.set(row.id, new Set(links))
    for (const [field, reference, required] of [
      ['method', 'site', 'window'],
      ['upgrade', 'item', 'ranks'],
    ]) {
      const targets = new Set(
        variants(row, field)
          .filter(Boolean)
          .map((v) => v[reference]),
      )
      for (const id of targets) {
        const group = consumers([row.id], [field, 'outside'])
        for (const part of consumers([id], [required, 'outside'])) group.add(part)
        verify(group, row.id + ' and ' + id)
      }
    }
  }
  for (const group of knots(edges))
    verify(
      consumers(group, ['access', 'accessAny', 'accessCount', 'outside']),
      [...group].slice(0, 5).join(', '),
    )
  for (const d of game.decisions || [])
    for (const option of d.options)
      for (const value of Object.values(option.values))
        if (value?.minutes)
          verify(consumers(value.minutes, ['minutes', 'hold', 'outside']), 'comparison ' + option.id)
  return tested.size
}
