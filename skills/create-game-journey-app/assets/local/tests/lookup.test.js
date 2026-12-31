import assert from 'node:assert/strict'
import test from 'node:test'
import { lookupRows, lookup, searchLabel } from '../src/lookup.js'
import { protectCatalog } from '../src/spoilers.js'
import { setDisclosure } from '../src/disclosure.js'

const row = {
  id: 'private-villain',
  title: 'Step 02',
  finish: 'Ring the second bell',
  description: 'secret voice',
  media: [{ src: 'ending.jpg' }],
  safe: { hint: 'behind throne' },
}
const view = {
  steps: [
    { id: 'a', title: 'Bells of the valley', area: 'São Miguel' },
    row,
    { id: 'b', title: 'Bell', outside: true },
    { id: 'c', title: 'A checkpoint', pending: true },
    { id: 'd', title: 'Valley puzzle' },
  ],
  awards: [{ id: 'x', title: 'First bell' }],
}
const rows = lookupRows(
  view,
  new Set(['x', 'd']),
  [
    { id: 'private-villain', title: 'Unprojected solution', verifyCredit: true },
    { id: 'b' },
    { id: 'c' },
    { id: 'd' },
    { id: 'outside' },
    { id: 'a' },
  ],
  'Medals',
)
const find = (q, scope = 'all') => lookup(rows, q, scope).results.map((r) => r.number)

const card = {
  steps: ['left', 'right'].map((side) => ({
    id: side + '-punch',
    title: 'Fold',
    description: 'Unpublished solution',
    safe: { display: 'open', finish: 'Check the ' + side + ' square.' },
  })),
  awards: [
    {
      id: 'hinge',
      title: 'Polished medal',
      safe: { display: 'protected', title: 'Covered hinge', finish: 'The top numeral is gold.' },
    },
  ],
}

test('A visible completion clue remains searchable after disclosure and with protection off', () => {
  const guided = { mode: 'guided', kept: [] }
  const kept = setDisclosure(guided, card.awards[0], true)
  function ids(prefs, text) {
    const { guide } = protectCatalog(card, {}, prefs)
    return lookup(lookupRows(guide, new Set(), [], 'Medals'), text, 'all').results.map((r) => r.id)
  }
  for (const prefs of [guided, kept, { mode: 'off' }]) {
    assert.deepEqual(ids(prefs, 'left'), ['left-punch'])
    assert.deepEqual(ids(prefs, 'gold'), ['hinge'])
    assert.deepEqual(ids(prefs, 'unpublished'), [])
  }
  assert.deepEqual(ids(guided, 'polished'), [])
  assert.deepEqual(ids(kept, 'polished'), ['hinge'])
  assert.deepEqual(ids({ mode: 'strict' }, 'gold'), [])
})

test('Repeated names have distinct record labels using only visible cues and guide positions', async () => {
  const { recordLabels } = await import('../src/lookup.js')
  const projected = (mode) => protectCatalog(card, {}, { mode }).guide
  for (const mode of ['guided', 'off']) {
    const names = recordLabels(projected(mode))
    assert.match(names.get('left-punch'), /Fold.*left/)
    assert.match(names.get('right-punch'), /Fold.*right/)
    assert.equal(names.get('hinge'), mode === 'off' ? 'Polished medal' : 'Covered hinge')
  }
  assert.deepEqual([...recordLabels(projected('strict')).values()], ['Step 01', 'Step 02', 'Award 01'])
  const identical = {
    steps: [{ id: 'secret', title: 'Fold' }],
    awards: [{ id: 'private', title: 'Fold' }],
  }
  assert.deepEqual([...recordLabels(identical).values()], ['Fold · #1', 'Fold · #2'])
})

test('Lookup ranks exact visible names ahead of suggestions and counts known facts once', () => {
  assert.deepEqual(find('bell'), [3, 1, 6, 2])
  assert.deepEqual(find('bell', 'left'), [3, 1, 2])
  assert.deepEqual(find('', 'next'), [2, 1])
  assert.deepEqual(find('', 'done'), [5, 6])
  assert.deepEqual(lookup(rows, '', 'all').counts, { all: 6, done: 2, next: 2, left: 4 })
  assert.equal(rows[1].status, 'Check record')
  assert.equal(rows[2].status, 'Outside scope')
  assert.equal(rows[3].status, 'Check conditions')
  assert.equal(rows[5].kind, 'Medals')
  assert.deepEqual(find('sao valley'), [1])
  assert.deepEqual(find('second ring'), [2])
  assert.deepEqual(find('#02'), [2])
  assert.deepEqual(find('#0'), [])
  assert.deepEqual(find('#９'), [])
  assert.deepEqual(find('#２'), [2])
})

test('Hidden names, keys, private hints, raw route titles and media are absent from matching', () => {
  for (const term of ['private', 'villain', 'secret', 'throne', 'solution', 'ending', '???'])
    assert.deepEqual(find(term), [])
  const visible = lookupRows({ ...view, steps: [{ ...row, title: 'Named act' }] }, new Set(), [], 'Medals')
  assert.equal(lookup(visible, 'named', 'all').results.length, 1)
  assert.deepEqual(find('named'), [])
  assert.deepEqual(lookup([], '', 'all').results, [])
})

test('Lookups respect meaningful Unicode marks and full-width text', () => {
  assert.equal(searchLabel('Épée d’or'), searchLabel("Ｅｐｅｅ d'or"))
  assert.equal(searchLabel('雷の門'), '雷の門')
  assert.notEqual(searchLabel('は'), searchLabel('ば'))
  assert.notEqual(searchLabel('दिन'), searchLabel('दीन'))
  assert.equal(searchLabel('한글'), '한글')
  assert.equal(searchLabel('🔥'), '🔥')
})

test('A literal title can be punctuation, an ordinal or a word with a context-sensitive final letter', () => {
  const titles = ['!?…', '#4', 'ΕΦΕΣΟΣ', 'Quay']
  const printed = lookupRows(
    {
      steps: titles.map((title, i) => ({ id: String(i), title, finish: 'See the stamp.' })),
      awards: [],
    },
    new Set(),
    [],
    'Medals',
  )
  const matches = (q) => lookup(printed, q, 'all').results.map((r) => r.title)
  assert.deepEqual(matches('!?…'), ['!?…'])
  assert.deepEqual(matches('???'), [])
  assert.deepEqual(matches('ΕΦΕΣ'), ['ΕΦΕΣΟΣ'])
  assert.deepEqual(matches('εφες'), ['ΕΦΕΣΟΣ'])
  assert.deepEqual(matches('＃４'), ['Quay', '#4'])
  assert.deepEqual(matches('#1'), ['!?…'])
  assert.deepEqual(matches('#44'), [])
})

test('Printed marks and numbered clues are searchable alongside neutral position shortcuts', () => {
  const game = {
    steps: ['Opening', 'A B', 'A&B', 'A-B', '#01 | 海 < 2 & 回!', '#010 | 号', 'Strip', 'B&Q #01'].map(
      (title, i) => ({
        id: 'mark' + i,
        title,
        safe:
          i === 7
            ? { display: 'protected', explicitReveal: true }
            : { display: 'open', ...(i === 6 && { finish: 'Look for the ＃０１ mark.' }) },
      }),
    ),
    awards: [],
  }
  const mode = { mode: 'guided', kept: [] }
  const direct = { mark7: { status: 'done', at: 1 } }
  const search = (prefs) => {
    const { guide } = protectCatalog(game, direct, prefs)
    const rows = lookupRows(guide, new Set(['mark7']), [], 'Awards')
    return (q) => lookup(rows, q, 'all').results.map((row) => row.number)
  }
  const find = search(mode)
  assert.deepEqual(find('＃０１'), [1, 5, 7])
  assert.deepEqual(find('#010'), [6])
  assert.deepEqual(find('＆'), [3, 5])
  assert.deepEqual(find('!'), [5])
  assert.deepEqual(find('a&b'), [3, 2, 4])
  assert.deepEqual(search({ mode: 'strict' })('#01'), [1])
  const revealed = search(setDisclosure(mode, game.steps[7], true))
  assert.deepEqual(revealed('#01'), [1, 5, 7, 8])
  assert.deepEqual(revealed('&'), [3, 5, 8])
})
