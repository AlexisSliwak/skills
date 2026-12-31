import assert from 'node:assert/strict'
import test from 'node:test'
import { recordLabels } from '../src/lookup.js'
import { compareBackup, selectedChanges } from '../src/recovery.js'
import {
  awardOverlap,
  backupScope,
  findEdits,
  inRunGroup,
  runPage,
  matchesLabel,
  retainedPicks,
  reversibleEntries,
  trackerAwards,
  visibleVersions,
} from '../src/records-view.js'

test('Edit history and review agree on printed clues inside a longer label', () => {
  const labels = ['A-B', 'A&B', '#01 | 海 < 2 & 回!', '#010', 'Ink · #10 · Print']
  const save = { items: {}, versions: Object.fromEntries(labels.map((_, i) => [i, i + 1])) }
  const find = (query) => findEdits(save, (id) => labels[id], query, {}, 'all').map((row) => row.name)
  assert.deepEqual(find('＃０１'), [labels[2]])
  assert.deepEqual(find('!'), [labels[2]])
  assert.deepEqual(find('＆').sort(), [labels[2], labels[1]])
  assert.deepEqual(find('A&B'), [labels[1], labels[0]])
  assert.deepEqual(find('·'), [])
  const ambiguous = recordLabels({
    steps: ['A B', 'A&B', 'A-B', 'A · B'].map((title, i) => ({ id: String(i), title })),
  })
  const names = (q) => findEdits(save, (id) => ambiguous.get(id), q, {}, 'all').map(({ name }) => name)
  assert.equal(names('A&B')[0], 'A&B · #2')
  assert.deepEqual(names('·'), ['A · B · #4'])
})

test('Review search uses only projected names and distinguishes text in non-Latin scripts', () => {
  assert.ok(matchesLabel('cafe north')('North · Café'))
  assert.ok(matchesLabel('北 階')('階段 北口'))
  assert.ok(!matchesLabel('か')('が'))
  assert.ok(!matchesLabel('...')('Any name'))
  assert.ok(matchesLabel('!?…')('!?…'))
  assert.ok(matchesLabel('ΕΦΕΣ')('ΕΦΕΣΟΣ'))
  assert.ok(matchesLabel('  ')('Any name'))
  assert.ok(matchesLabel('＆')('海 < 2 & 回!'))
  assert.ok(matchesLabel('!')('Ink!'))
  assert.ok(matchesLabel('＃０１')('Look for the #01 mark.'))
  assert.ok(!matchesLabel('#01')('#010 | 号'))
  assert.ok(!matchesLabel('#1')('Ink · #10 · Print'))
  assert.ok(!matchesLabel('·')('Ink · #10 · Print'))
})

test('A repeated printed symbol remains searchable in History, corrections and restore', () => {
  const labels = recordLabels({
    steps: [
      { id: 'first', title: '!?…', finish: 'Two stars' },
      { id: 'second', title: '!?…', finish: 'Two stars in the top row' },
      { id: 'third', title: 'Dial', finish: 'Set it to 2.' },
    ],
  })
  const save = { items: {}, versions: { first: 1, second: 1, third: 2 } }
  function find(query) {
    const hits = findEdits(save, (id) => labels.get(id), query, {}, 'all').map(({ id }) => id)
    const matches = matchesLabel(query)
    const picked = [...labels.keys()].filter((id) => matches(labels.get(id)))
    assert.deepEqual(picked, hits)
    return hits
  }
  assert.deepEqual(find('!?…'), ['first', 'second'])
  assert.deepEqual(find('！？...'), ['first', 'second'])
  assert.deepEqual(find(labels.get('second')), ['second'])
  assert.deepEqual(find('·'), [])
  assert.deepEqual(find('???'), [])
  assert.deepEqual(find('top row'), ['second'])
})

test('An empty edition has no award comparison, while an eligible zero and a pending summary are distinct', () => {
  const guide = {
    platforms: [{ id: 'hall' }, { id: 'school' }],
    shareAwards: true,
    awards: [{ id: 'stamp', platforms: ['hall'] }],
  }
  const active = { id: 'active', player: 'A', platform: 'school', awards: [] }
  assert.equal(trackerAwards(active, guide), 'none')
  assert.equal(awardOverlap({ ...active, id: 'other' }, active, guide), null)
  assert.equal(trackerAwards({ ...active, platform: 'hall' }, guide), 'ready')
  assert.equal(trackerAwards({ ...active, platform: 'hall', awards: undefined }, guide), 'unknown')
  assert.equal(trackerAwards({ ...active, platform: null }, guide), 'unknown')
  assert.equal(trackerAwards({ ...active, platform: 'retired' }, guide), 'unknown')
  assert.equal(trackerAwards({ ...active, earlierPlatform: true }, guide), 'unknown')
  assert.equal(trackerAwards(active, { ...guide, awards: [{ id: 'common' }] }), 'ready')
  assert.equal(trackerAwards({ awards: [] }, { platforms: [], awards: [{ id: 'common' }] }), 'ready')
  assert.equal(trackerAwards(active, { ...guide, awards: [] }), 'none')
})

test('Local date and operation filters use the displayed edit time without moving the journal cursor', () => {
  const at = new Date(2025, 4, 2).getTime()
  const events = [
    { revision: 3, time: at, observed: at - 1, kind: 'undo', count: 2, lost: 3 },
    { revision: 2, time: at, kind: 'import', count: 1, gained: 2 },
    { revision: 1, time: at, kind: 'restore', count: 3 },
    { revision: 0, time: at - 1, kind: 'fork', count: 0 },
  ]
  const source = structuredClone(events)
  const versions = (kind, day) => visibleVersions(events, kind, day).map((row) => row.revision)
  assert.deepEqual(versions('all'), [3, 2, 1, 0])
  assert.deepEqual(versions('batch'), [3, 1])
  assert.deepEqual(versions('lost', '2025-05-01'), [3])
  assert.deepEqual(versions('gained', '2025-05-02'), [2])
  assert.deepEqual(versions('corrections'), [3, 1])
  assert.deepEqual(versions('imports'), [2])
  assert.deepEqual(versions('baseline'), [0])
  assert.deepEqual(versions('all', '2025-05-03'), [])
  assert.deepEqual(events, source)
})

test('A later deletion replaces an older address and never indexes the raw key or the receipt', () => {
  const names = { first: 'Old gate', second: 'Covered entry' }
  const save = { items: { first: { status: 'done' } }, versions: { second: 'deleted-receipt' } }
  const results = (state, text = '') =>
    findEdits(save, (id) => names[id], text, { first: 1, second: 0, missing: 2 }, state)
  assert.deepEqual(results('all'), [])
  assert.deepEqual(
    results('cleared').map((r) => r.request),
    ['deleted-receipt'],
  )
  assert.deepEqual(
    results('saved').map((r) => r.revision),
    [1],
  )
  assert.deepEqual(
    results('cleared', 'covered').map((r) => r.id),
    ['second'],
  )
  for (const text of ['second', 'deleted', 'old gate']) assert.deepEqual(results('cleared', text), [])
})

test('The visible backup page cannot replace a disputed setting or a protected check in bulk', () => {
  const previous = { choice: 'blue', lamp: 'done', gate: 'pin' }
  const incoming = { choice: 'green', lamp: 'later', gate: 'done', map: 'done', pageTwo: 'done' }
  const { rows } = compareBackup(previous, incoming)
  const selected = new Set(['choice', 'pageTwo'])
  const scope = backupScope(rows.slice(0, 4), selected)
  assert.deepEqual(scope, { add: ['gate', 'map'], remove: ['choice'] })
  assert.deepEqual(selectedChanges(previous, rows, new Set(scope.add)).changes, { gate: 'done', map: 'done' })
  assert.deepEqual([...selected], ['choice', 'pageTwo'])
})

test('Recomparison keeps a chosen value, drops a cycled absence and never adds a suggestion silently', () => {
  const incoming = { first: 'done', second: 'done', third: 'done', choice: 'blue' }
  const { rows } = compareBackup({ choice: 'green' }, incoming)
  const before = {
    rows,
    source: { choice: { status: 'green', at: 12 } },
    selected: new Set(['first', 'choice']),
    versions: { first: 'old' },
  }
  const live = { items: before.source, versions: { first: 'new' } }
  const kept = retainedPicks(before, rows, live)
  assert.deepEqual([...kept.selected], ['choice'])
  assert.equal(kept.changed, 1)
  live.items = { choice: { status: 'green', at: 13 } }
  assert.equal(retainedPicks(before, rows, live).selected.size, 0)
})

test('Only current, compatible edits qualify for a selected correction, including a stamped absence', () => {
  const guide = { steps: [{ id: 'door' }, { id: 'lamp' }, { id: 'hall' }] }
  const completed = { status: 'done', at: 2 }
  const entries = [
    ['door', null, completed],
    ['lamp', completed, null],
    ['hall', { status: 'gone', at: 1 }, completed],
    ['retired', null, completed],
  ]
  const event = { kind: 'import', request: 'batch-receipt', entries, revision: 9, time: 2 }
  const items = { door: completed, hall: completed, retired: completed }
  const versions = Object.fromEntries(entries.map(([key]) => [key, event.request]))
  const current = (row, stamps, earlier) =>
    reversibleEntries(guide, row, items, stamps, earlier).map(([key]) => key)
  assert.deepEqual(current(event, versions), ['door', 'lamp'])
  assert.deepEqual(current(event, { ...versions, lamp: 'newer-receipt' }), ['door'])
  assert.deepEqual(current({ ...event, kind: 'migration' }, versions), [])
  const legacy = { ...event, request: undefined }
  assert.deepEqual(current(legacy, {}), [])
  assert.deepEqual(current(legacy, {}, { door: 9, lamp: 10 }), ['door'])
  assert.deepEqual(current(legacy, versions, { door: 9 }), [])
})

test('Award comparison requires supported sharing and the same player and confirmed platform', () => {
  const active = { id: 'base', player: 'A', platform: 'first', awards: ['one', 'both'], parent: 'old' }
  const row = { id: 'copy', player: 'A', platform: 'first', awards: ['both'], parent: 'base' }
  const catalog = { shareAwards: true, platforms: [{ id: 'first' }], awards: [{ id: 'both' }] }
  assert.ok(inRunGroup(row, active, 'related', catalog))
  assert.ok(inRunGroup({ ...row, id: 'old', parent: null }, active, 'related', catalog))
  assert.ok(inRunGroup({ ...row, platform: 'second' }, active, 'player', catalog))
  assert.deepEqual(awardOverlap(row, active, catalog), { shared: 1, here: 0, active: 1 })
  for (const changes of [{ shareAwards: false }, { platforms: [] }, { awards: [] }])
    assert.equal(awardOverlap(row, active, { ...catalog, ...changes }), null)
  for (const changes of [{ player: 'B' }, { platform: null }, { platform: 'second' }, { awards: undefined }])
    assert.equal(awardOverlap({ ...row, ...changes }, active, catalog), null)
  assert.equal(awardOverlap({ ...row, platform: null }, { ...active, platform: null }, catalog), null)
})

test('a copy keeps its source on the first page without changing search, order or counts', () => {
  const source = { id: 'start' }
  const active = { id: 'copy', parent: source.id }
  const others = Array.from({ length: 35 }, (_, id) => ({ id: String(id) }))
  const rows = Object.freeze([...others, source])
  assert.deepEqual(runPage(active, rows, 30), [active, source, ...others.slice(0, 29)])
  assert.deepEqual(runPage(active, rows, 60), [active, source, ...others])
  assert.deepEqual(runPage(active, others, 30), [active, ...others.slice(0, 30)])
  assert.deepEqual(runPage(active, [source], 1), [active, source])
  assert.deepEqual(runPage(active, [], 30), [active])
  assert.deepEqual(runPage(source, others, 30), [source, ...others.slice(0, 30)])
})
