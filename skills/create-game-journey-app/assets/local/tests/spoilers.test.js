import { example } from './example.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { merge } from '../server/store.js'
import { validateCatalog } from '../server/catalog.js'
import { resolveProgress } from '../server/progress.js'
import { availability, checklist, recommend, risks } from '../src/planner.js'
import { protectCatalog, protectNext } from '../src/spoilers.js'
import { setDisclosure, setSpoilerMode } from '../src/disclosure.js'

const catalog = JSON.parse(readFileSync(example('guide')))
const sample = (...ids) => merge({}, Object.fromEntries(ids.map((id) => [id, 'done'])), 1)

test('a shared screen can keep a directly checked name covered until the player discloses it', () => {
  const entry = {
    id: 'secret',
    title: 'Inside the sealed envelope',
    safe: {
      display: 'protected',
      explicitReveal: true,
      title: 'Sealed envelope',
      hint: 'Keep it face down.',
      finish: 'You have the envelope.',
    },
  }
  const game = { steps: [entry], awards: [] }
  const direct = sample('secret')
  const projected = (prefs) => protectCatalog(game, direct, prefs).guide.steps[0]
  const initial = { mode: 'guided', kept: [] }
  const consent = setDisclosure(initial, entry.id, true)
  assert.equal(projected(initial).title, entry.safe.title)
  assert.equal(projected(consent).title, entry.title)
  assert.equal(projected(setDisclosure(consent, entry.id, false)).title, entry.safe.title)
  assert.equal(projected({ mode: 'off' }).title, entry.title)
  assert.equal(projected({ mode: 'strict' }).title, 'Step 01')
  assert.equal(direct.secret.status, 'done')
  delete entry.safe.explicitReveal
  assert.equal(projected(initial).title, entry.title)
})

test('explicit title disclosure cannot be enabled on public names or by string coercion', () => {
  const game = {
    title: 'Team sheet',
    scope: { kind: 'finite', label: 'One deal', detail: 'Collect one slip.' },
    steps: [
      {
        id: 'slip',
        title: 'Secret role',
        description: 'Take the slip.',
        safe: {
          display: 'protected',
          explicitReveal: true,
          title: 'Folded slip',
          hint: 'Check the back.',
          finish: 'You have it.',
        },
      },
    ],
  }
  assert.doesNotThrow(() => validateCatalog(game))
  for (const [display, value] of [
    ['open', true],
    ['partial', true],
    ['protected', 'true'],
    ['protected', 1],
  ]) {
    const changed = structuredClone(game)
    Object.assign(changed.steps[0].safe, { display, explicitReveal: value })
    assert.throws(() => validateCatalog(changed), /explicitReveal/)
  }
})
const find = (view, id) => [...view.steps, ...view.awards].find((row) => row.id === id)
const forbidden =
  /Mira|brass compass|sealed letter|safe passage|rescue signal|lookout.s story|bridge collapses|reach the summit/i

test('unknown data defaults to covered, even in the presence of a saved exception', () => {
  const data = structuredClone(catalog)
  data.steps.push({
    id: 'unknown',
    title: 'Surprise',
    description: 'Surprise',
    media: ['Surprise'],
    window: { landmark: 'Surprise', when: 'Surprise' },
  })
  const { guide, prefs } = protectCatalog(data, {}, { mode: 'invalid', kept: ['bad', 1, null] })
  assert.deepEqual(prefs, { mode: 'guided', kept: [] })
  assert.doesNotMatch(JSON.stringify(guide), forbidden)
  assert.doesNotMatch(JSON.stringify(guide), /Surprise/)
  assert.equal(protectCatalog(data, {}, false).guide, data)
  for (const row of [...catalog.steps, ...catalog.awards]) {
    assert.ok(row.safe?.title && row.safe.hint, row.id)
    if (row.window) {
      for (const field of ['stop', 'when', 'impact', 'recovery'])
        assert.ok(row.safe[field], row.id + ' ' + field)
      for (const kind of ['verify', 'stops'])
        for (const c of row.window[kind] || []) assert.ok(row.safe[kind]?.[c.all.join('+')], row.id)
      for (const key of Object.keys(row.window.passes || {})) assert.ok(row.safe.passes[key])
    }
  }
})
test('showing one entry never changes the next reveal, progress, timing or another device', () => {
  const direct = sample('start')
  const b = structuredClone(direct)
  const { prefs } = protectCatalog(catalog, direct, true)
  const kept = setDisclosure(prefs, 'courier', true)
  const view = protectCatalog(catalog, direct, kept).guide
  assert.equal(find(view, 'courier').title, find(catalog, 'courier').title)
  assert.ok(find(view, 'delivery').covered)
  assert.ok(find(view, 'award:rescue').covered)
  assert.ok(find(protectCatalog(catalog, direct, true).guide, 'courier').covered)
  assert.deepEqual(setDisclosure(kept, 'courier', false), prefs)
  assert.deepEqual(setSpoilerMode(kept, 'strict').kept, [])
  assert.deepEqual(b, direct)
  assert.equal(find(view, 'start').title, find(catalog, 'start').title)
  assert.notEqual(
    find(protectCatalog(catalog, direct, { mode: 'strict' }).guide, 'start').title,
    find(catalog, 'start').title,
  )
})
test('the projection preserves exclusive paths, progress, recommendations, deadlines and proof uncertainty', () => {
  for (const ids of [
    [],
    ['start'],
    ['pass'],
    ['courier', 'pass'],
    ['award:pair'],
    ['east', 'north'],
    ['trade'],
    ['award:rescue'],
  ]) {
    const direct = sample(...ids)
    const p = resolveProgress(catalog, direct)
    for (const mode of ['guided', 'strict']) {
      const view = protectCatalog(catalog, direct, { mode }).guide
      for (const s of catalog.steps) {
        const safe = find(view, s.id)
        assert.equal(availability(view, p.known, safe), availability(catalog, p.known, s), s.id)
        assert.deepEqual(
          risks(view, p, s.id).map((v) => v.id),
          risks(catalog, p, s.id).map((v) => v.id),
        )
        if (!direct[s.id] || mode === 'strict') assert.doesNotMatch(JSON.stringify(safe), forbidden)
      }
      for (const goal of ['awards', 'world', 'everything']) {
        const totals = (g) => {
          const t = checklist(g, p.known, goal)
          return [t.count, t.total, t.rows.map((s) => s.id), t.otherPath.map((s) => s.id)]
        }
        assert.deepEqual(totals(view), totals(catalog))
        const queue = recommend(catalog, p, direct, goal)
        for (const s of queue) {
          const result = protectNext(s, view, p.known)
          assert.deepEqual([result.id, result.score, result.minutes], [s.id, s.score, s.minutes])
          assert.doesNotMatch(JSON.stringify(result), forbidden)
        }
      }
    }
  }
})

test('Guided shows reviewed facts and a usable completion test, including protected names and timed checks', () => {
  const guided = protectCatalog(catalog, {}, true).guide
  for (const row of [...guided.steps, ...guided.awards]) {
    assert.ok(row.finish?.length >= 12, row.id)
    assert.doesNotMatch(row.finish, forbidden)
  }
  for (const id of ['start', 'case', 'east', 'north', 'west', 'award:pair', 'award:all']) {
    const row = find(guided, id)
    assert.equal(row.title, find(catalog, id).title)
    assert.ok(!row.covered)
  }
  const original = find(guided, 'case'),
    reward = find(guided, 'compass')
  assert.match(original.finish, /case/i)
  assert.doesNotMatch(JSON.stringify(original), forbidden)
  assert.match(reward.finish, /Tools/i)
  assert.ok(reward.covered)
  assert.match(find(guided, 'courier').finish, /bag/)
  assert.ok(find(guided, 'courier').covered)
  assert.match(find(guided, 'award:rescue').finish, /flash/)
  const strict = protectCatalog(catalog, {}, { mode: 'strict' }).guide
  assert.ok([...strict.steps, ...strict.awards].every((s) => s.covered && !s.finish))
})

test('only exact reviewed proof explanations are readable by default', () => {
  const { guide } = protectCatalog(catalog, {}, { mode: 'guided' })
  const plain = catalog.rules.find((r) => r.target === 'award:pair').reason
  const secret = catalog.rules.find((r) => r.from.includes('courier')).reason
  assert.ok(guide.safeReasons.includes(plain))
  assert.ok(!guide.safeReasons.includes(secret))
  assert.ok(!guide.safeReasons.includes(plain + ' Changed'))
  assert.deepEqual(protectCatalog(catalog, {}, { mode: 'strict' }).guide.safeReasons, [])
  assert.deepEqual(
    protectCatalog({ ...catalog, safeReasons: null }, {}, { mode: 'guided' }).guide.safeReasons,
    [],
  )
})
