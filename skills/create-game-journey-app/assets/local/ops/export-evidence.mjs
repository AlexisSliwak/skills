// Run authored evidence cases through the app's real resolver and print what it
// concluded. check_evidence.py compares that output with separate legal worlds.
//   node ops/export-evidence.mjs cases.json
//   node ops/export-evidence.mjs component.json --guide data/guide.json
// Without --guide the fixture's own rules enter the engine. With it the shipped
// catalog answers and the fixture supplies only facts, observations and cases.
// Use - to read standard input. No save, server or network is involved.
import { readFileSync } from 'node:fs'
import { historyModel } from '../server/contexts.js'
import { creditMinimum, creditWitness, resolveProgress } from '../server/progress.js'

const args = process.argv.slice(2)
const at = args.indexOf('--guide')
const guidePath = at < 0 ? null : args.splice(at, 2)[1]
const read = (path) => JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8'))

function fixtureGuide({
  facts,
  private: hidden = [],
  rules = [],
  constraints = [],
  sequences = [],
  context = {},
}) {
  const reason = 'Fixture rule'
  const explain = (rows = []) => rows.map((row) => ({ reason, ...row }))
  return {
    steps: facts.filter((id) => !hidden.includes(id)).map((id) => ({ id })),
    awards: [],
    facts: hidden,
    rules: explain(rules),
    constraints: explain(constraints),
    sequences: explain(sequences),
    context: {
      axes: Object.fromEntries(
        Object.entries(context.axes || {}).map(([axis, values]) => [
          axis,
          context.latent?.includes(axis) ? { values } : { values, key: 'history:' + axis },
        ]),
      ),
      exclude: context.exclude,
      evidence: explain(context.evidence),
    },
  }
}

function solve(fixture, guide, { checked, observed = {} }) {
  const catalog = new Set([...guide.steps, ...(guide.awards || [])].map((row) => row.id))
  const items = {}
  for (const id of checked) {
    if (!catalog.has(id)) throw Error('The app has no check named ' + id)
    items[id] = { status: 'done', at: 1 }
  }
  for (const [axis, value] of Object.entries(observed)) {
    const field = historyModel(guide).axes[axis]
    if (!field?.key || !field.values.includes(value))
      throw Error('The app cannot record the observation ' + axis + ' = ' + value)
    items[field.key] = { status: value, at: 1 }
  }
  const { known, proofs, conflictDetails } = resolveProgress(guide, items)
  const facts = new Set(fixture.facts)
  const row = { checked, observed, conflict: conflictDetails.length > 0 }
  if (row.conflict)
    return { ...row, conflicts: conflictDetails.map(({ assertions, context }) => ({ assertions, context })) }
  // The published graph can contain intermediate facts outside a
  // small reference component. Trace them through the actual resolver.
  const witness = (target) => {
    const sources = new Set(),
      context = {}
    function expand(id, path) {
      const proof = proofs[id]
      if (!proof || path.has(id)) throw Error('Untraceable explanation for ' + target)
      const trail = new Set(path).add(id)
      for (const [key, value] of Object.entries(proof.context || {})) {
        if (Object.hasOwn(context, key) && context[key] !== value)
          throw Error('Conflicting conditions for ' + target)
        context[key] = value
      }
      for (const fact of proof.sources) {
        if (facts.has(fact)) sources.add(fact)
        else expand(fact, trail)
      }
    }
    expand(target, new Set())
    return { sources: [...sources], context }
  }
  const creditProofs = {}
  const creditFloors = fixture.creditSets?.map((ids, i) => {
    const { exact, unnamed } = creditMinimum(known, ids)
    if (!exact) throw Error('Unresolved count for ' + ids.join(', '))
    const floor = ids.filter((id) => known.has(id)).length + unnamed
    if (unnamed) creditProofs[i] = creditWitness(known, ids, floor)
    return floor
  })
  return {
    ...row,
    creditFloors,
    creditProofs,
    result: [...known.keys()].filter((id) => facts.has(id)),
    locked: Object.keys(proofs).filter((id) => facts.has(id)),
    proofs: Object.fromEntries(
      Object.entries(proofs)
        .filter(([id]) => facts.has(id))
        .map(([id]) => [id, witness(id)]),
    ),
  }
}

try {
  if (args.length !== 1 || (at >= 0 && !guidePath))
    throw Error('Usage: node ops/export-evidence.mjs cases.json|- [--guide data/guide.json]')
  const input = read(args[0])
  const app = guidePath && read(guidePath)
  const fixtures = (input.fixtures || [input]).map((fixture, i) => {
    const label = fixture.name || 'fixture ' + (i + 1)
    try {
      const guide = app || fixtureGuide(fixture)
      for (const [axis, values] of Object.entries(fixture.context?.axes || {})) {
        const field = historyModel(guide).axes[axis]
        if (!field || field.values.length !== values.length || values.some((k) => !field.values.includes(k)))
          throw Error('Different history options for ' + axis)
        if (!!field.key === !!fixture.context.latent?.includes(axis))
          throw Error('Check whether ' + axis + ' is latent or observable')
      }
      const missing = app
        ? fixture.facts.filter(
            (id) =>
              !(guide.facts || []).includes(id) &&
              ![...guide.steps, ...(guide.awards || [])].some((s) => s.id === id),
          )
        : []
      if (missing.length) throw Error('Facts missing from the app catalog: ' + missing.join(', '))
      return { cases: (fixture.cases || []).map((row) => solve(fixture, guide, row)) }
    } catch (error) {
      throw Error(label + '. ' + error.message)
    }
  })
  process.stdout.write(JSON.stringify({ resolver: 'resolveProgress', fixtures }) + '\n')
} catch (error) {
  console.error('Evidence export failed. ' + error.message)
  process.exitCode = 1
}
