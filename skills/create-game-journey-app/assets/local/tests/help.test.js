import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateCatalog } from '../server/catalog.js'
import { projectGuide } from '../server/contexts.js'
import { visibilityScope, validVisibility, mediaKey, detailKey } from '../server/visibility.js'
import { resolveProgress } from '../server/progress.js'
import { protectCatalog } from '../src/spoilers.js'
import { guidance } from '../src/guidance.js'
import * as disclosure from '../src/disclosure.js'

const base = { mode: 'guided', kept: [] }
const step = (id) => ({
  id,
  title: 'Secret position',
  description: 'Drop a green token.',
  safe: { display: 'protected', title: 'Place a token', hint: 'Find the slot.', finish: 'A chime sounds.' },
})
const hint = {
  id: 'angle',
  kind: 'hint',
  cue: 'A small hint',
  steps: [{ action: 'Compare the heights of the two sides.', expect: 'One has a raised rim.' }],
}
const answer = {
  id: 'tilt',
  kind: 'problem',
  cue: 'The token falls out',
  steps: [{ action: 'Tilt to the right.', expect: 'The notch holds the token.' }],
  link: 'seal',
}
const row = { ...step('drop:2'), help: [hint, answer] }
const pack = (entry) => ({
  title: 'Counters',
  steps: [entry, step('seal')],
  scope: { kind: 'finite', label: 'One board', detail: 'Place both tokens.' },
})

test('a nudge, an answer, the protected entry and the gallery all have distinct permission', () => {
  const game = pack(row)
  const ids = visibilityScope(game)
  const read = (prefs) => disclosure.helpFor(row, prefs)
  const original = read(base)
  assert.equal(original.length, 2)
  assert.equal(original[1].cue, answer.cue)
  const shown = disclosure.setPanel(base, original[0].key, true)
  assert(validVisibility({ base: 1, value: shown }, ids))
  assert.deepEqual(read(shown)[0].steps, hint.steps)
  assert.doesNotMatch(JSON.stringify(read(shown)), /notch|Tilt to|seal|green token/)
  assert.doesNotMatch(JSON.stringify(protectCatalog(game, {}, shown).guide), /raised rim|Tilt to|green token/)
  const open = disclosure.setDisclosure(base, row.id, true)
  assert.deepEqual(read(open), original)
  assert.deepEqual(disclosure.setDisclosure(shown, row.id, false), base)
  assert.deepEqual(read({ ...base, shown: ['guide:drop:2', 'media:drop:2'] }), original)
  assert(!validVisibility({ base: 2, value: { ...base, shown: [original[0].key + ':wrong'] } }, ids))
  assert.equal(read({ mode: 'off' })[1].link, 'seal')
  const strict = disclosure.setSpoilerMode(shown, 'strict')
  assert.doesNotMatch(JSON.stringify(read(strict)), /token falls|raised rim|notch|green token/)
  const direct = {}
  const state = resolveProgress(game, direct)
  const before = guidance(projectGuide(game, direct), state, direct, 'everything')
  for (const prefs of [base, strict, open, shown]) protectCatalog(game, direct, prefs)
  assert.deepEqual(guidance(projectGuide(game, direct), state, direct, 'everything'), before)
  assert.deepEqual([...state.known], [])
})

test('hints survive reordering but consent cannot move between variants, entries or retired panels', () => {
  const alternate = { ...answer, id: 'mirror', steps: [{ action: 'Turn left.', expect: 'An orange light.' }] }
  const game = {
    ...pack({ ...step('x'), adapt: { help: { by: 'face', cases: { a: [hint, answer], b: [alternate] } } } }),
    settings: [{ id: 'board', label: 'Board', values: { big: 'Big', small: 'Small' } }],
    variants: [
      {
        id: 'boards',
        axes: ['board'],
        base: { face: 'a' },
        layers: [{ when: { board: 'small' }, set: { face: 'b' }, basis: 'Reverse side.' }],
      },
    ],
  }
  validateCatalog(game)
  const view = (value) => projectGuide(game, value ? { 'ctx-board': { status: value } } : {}).steps[0]
  assert.equal(view().pending, false)
  assert.deepEqual(disclosure.helpFor(view(), base), [])
  const key = disclosure.helpFor(view('big'), base)[1].key
  const prefs = disclosure.setPanel(base, key, true)
  assert(validVisibility({ base: 0, value: prefs }, visibilityScope(game)))
  assert.deepEqual(disclosure.helpFor({ ...view('big'), help: [answer, hint] }, prefs)[0].steps, answer.steps)
  assert.doesNotMatch(JSON.stringify(disclosure.helpFor(view('small'), prefs)), /orange light/)
  assert.doesNotMatch(JSON.stringify(disclosure.helpFor(row, prefs)), /Tilt to/)
  assert.deepEqual(disclosure.spoilerPreference(prefs, visibilityScope(pack(row))), base)
  const cloned = structuredClone(game)
  cloned.steps[0].adapt.help.cases.b[0].id = answer.id
  assert.throws(() => validateCatalog(cloned), /reused/i)
})

test('structured help needs safe labels, named outcomes, unique IDs and real links', () => {
  assert.ok(validateCatalog(pack(row)))
  for (const help of [
    [],
    [hint, hint],
    [{ ...hint, id: 'a:b' }],
    [{ ...hint, cue: '' }],
    [{ ...hint, kind: 'hidden' }],
    [{ ...hint, steps: [] }],
    [{ ...hint, link: 'missing' }],
    [{ ...hint, link: row.id }],
    [{ ...hint, steps: [{ action: 'Throw' }] }],
    [{ ...hint, steps: [{ ...hint.steps[0], grants: 'seal' }] }],
    [{ ...hint, reveal: true }],
    [{ ...hint, video: 'https://invalid.invalid/' }],
  ])
    assert.throws(() => validateCatalog(pack({ ...row, help })))
})

const photo = (name) => [{ kind: 'image', src: '/media/' + name + '.webp', alt: name }]
const boards = {
  ...pack({
    ...step('drop:2'),
    help: [hint],
    adapt: {
      title: { by: 'face', cases: { a: 'Face west', b: 'Face east' } },
      media: { by: 'photo', cases: { front: photo('west'), back: photo('east') } },
    },
  }),
  settings: [
    { id: 'board', label: 'Board', values: { big: 'Big', small: 'Small' } },
    { id: 'art', label: 'Art', values: { first: 'First', second: 'Second' } },
  ],
  variants: [
    {
      id: 'boards',
      axes: ['board'],
      base: { face: 'a' },
      layers: [{ when: { board: 'small' }, set: { face: 'b' }, basis: 'Reverse side.' }],
    },
    {
      id: 'images',
      axes: ['art'],
      base: { photo: 'front' },
      layers: [{ when: { art: 'second' }, set: { photo: 'back' }, basis: 'Alternate art.' }],
    },
  ],
}
const board = (size, art, game = boards) =>
  projectGuide(game, {
    'ctx-board': { status: size },
    'ctx-art': { status: art },
  })

test('A reveal follows the displayed prerequisites only while their contents still match', () => {
  const from = ['seal', 'paper', 'ink']
  for (const field of ['access', 'accessAny', 'accessCount']) {
    const cases =
      field === 'accessCount'
        ? { a: { from, minimum: 2 }, b: { from, minimum: 3 } }
        : { a: ['seal'], b: ['paper'] }
    const game = structuredClone(boards)
    const row = game.steps[0]
    game.steps.push(step('paper'), step('ink'))
    delete row.adapt.title
    row.adapt[field] = { by: 'face', cases }
    validateCatalog(game)
    const first = board('big', 'first', game)
    const other = board('small', 'first', game)
    const changedArt = board('big', 'second', game)
    const saved = disclosure.setDisclosure(base, first.steps[0], true)
    assert.equal(protectCatalog(first, {}, saved).guide.steps[0].disclosed, true)
    assert.equal(protectCatalog(changedArt, {}, saved).guide.steps[0].disclosed, true)
    assert.equal(protectCatalog(other, {}, saved).guide.steps[0].covered, true, field)
    assert.notEqual(detailKey(first.steps[0]), detailKey(other.steps[0]), field)
    assert.doesNotMatch(JSON.stringify(saved), /seal|paper|ink/)
  }
})

test('a remembered gallery stays out of a Strict preview until its subject is also visible', () => {
  const row = { ...step('x'), media: photo('solution') }
  const gallery = { mode: 'strict', kept: [], shown: ['media:x'] }
  assert.deepEqual(disclosure.mediaFor(row, gallery), row.media)
  assert.deepEqual(disclosure.mediaFor(row, gallery, true), [])
  assert.deepEqual(disclosure.mediaFor(row, { ...gallery, kept: ['x'] }, true), row.media)
  assert.deepEqual(disclosure.mediaFor(row, { mode: 'strict', kept: ['x'] }, true), [])
})

test('variant consent cannot migrate through an old name or media panel, including on a direct check', () => {
  validateCatalog(boards)
  const scope = visibilityScope(boards)
  const legacy = {
    mode: 'guided',
    kept: ['drop:2', 'seal'],
    shown: ['guide:drop:2', 'media:drop:2', 'help-angle:drop:2'],
  }
  assert.equal(validVisibility({ base: 0, value: legacy }, scope), false)
  const cleaned = { mode: 'guided', kept: ['seal'], shown: ['help-angle:drop:2'] }
  assert.deepEqual(disclosure.spoilerPreference(legacy, scope), cleaned)
  for (const view of [board('big', 'first'), board('small', 'second'), projectGuide(boards, {})]) {
    const result = protectCatalog(view, { 'drop:2': { status: 'done' } }, legacy)
    assert.deepEqual(result.prefs, cleaned)
    assert.equal(result.guide.steps[0].title, 'Place a token')
    assert.deepEqual(disclosure.mediaFor(view.steps[0], legacy), [])
  }
})

test('switching boards only withdraws the affected disclosure and closes one-time detail access', () => {
  const west = board('big', 'first')
  const east = board('small', 'second')
  const changedArt = board('big', 'second')
  const row = west.steps[0]
  const keep = disclosure.setDisclosure(base, row, true)
  const both = disclosure.setPanel(keep, mediaKey(row), true)
  const saved = disclosure.setPanel(both, disclosure.helpFor(row, base)[0].key, true)
  assert.ok(validVisibility({ base: 0, value: saved }, visibilityScope(boards)))
  assert.doesNotMatch(JSON.stringify(saved), /Face|west|east|webp/)
  for (const view of [west, board('big', 'first', structuredClone(boards)), changedArt, east]) {
    const { guide, prefs } = protectCatalog(view, {}, saved)
    assert.equal(guide.steps[0].title, view === east ? 'Place a token' : 'Face west')
    assert.deepEqual(disclosure.helpFor(view.steps[0], prefs)[0].steps, hint.steps)
    assert.deepEqual(
      disclosure.mediaFor(view.steps[0], prefs),
      [east, changedArt].includes(view) ? [] : row.media,
    )
    assert.equal(detailKey(view.steps[0]) === detailKey(row), ![east, changedArt].includes(view))
    assert.deepEqual(prefs, saved)
  }
  assert.deepEqual(disclosure.setDisclosure(saved, row, false), base)
})

test('an unresolved face cannot match a reveal through a coincidentally identical fallback', () => {
  const game = structuredClone(boards)
  game.steps[0].title = 'Face west'
  const entry = board('big', 'first', game).steps[0]
  const prefs = disclosure.setDisclosure(base, entry, true)
  const unknown = projectGuide(game, {})
  assert.ok(unknown.steps[0].pending)
  assert.equal(protectCatalog(unknown, {}, prefs).guide.steps[0].title, 'Place a token')
  const kept = protectCatalog(board('big', 'first', game), {}, prefs).guide.steps[0]
  assert.equal(kept.title, 'Face west')
  assert.doesNotMatch(JSON.stringify(kept), /Face east|\.webp|raised rim/)
})

test('a directly bound gallery validates exact choices and rejects stale or malformed variants', () => {
  const game = structuredClone(boards)
  game.steps[0].adapt.media = { by: 'photo' }
  game.variants[1].base.photo = photo('west')
  game.variants[1].layers[0].set.photo = photo('east')
  validateCatalog(game)
  const active = board('big', 'first', game).steps[0]
  const changed = board('big', 'second', game).steps[0]
  const prefs = disclosure.setPanel(disclosure.setDisclosure(base, active, true), mediaKey(active), true)
  const accepts = (value) => validVisibility({ base: 0, value }, visibilityScope(game))
  assert.ok(accepts(prefs))
  assert.ok(accepts({ ...prefs, shown: ['guide:' + prefs.kept[0]] }))
  assert.deepEqual(disclosure.mediaFor(active, prefs), photo('west'))
  assert.deepEqual(disclosure.mediaFor(changed, prefs), [])
  for (const suffix of ['#1', '0', 'x']) {
    assert.equal(accepts({ ...prefs, kept: [prefs.kept[0] + suffix] }), false)
    assert.equal(accepts({ ...prefs, shown: [prefs.shown[0] + suffix] }), false)
  }
  const newer = visibilityScope({ ...game, rulesVersion: 'newer' })
  assert.deepEqual(disclosure.spoilerPreference(prefs, newer), base)
  const unscoped = { ...base, shown: ['media:drop:2'] }
  assert.deepEqual(disclosure.mediaFor({ ...active }, unscoped), [])
})
