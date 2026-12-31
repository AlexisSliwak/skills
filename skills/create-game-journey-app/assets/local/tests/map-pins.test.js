import test from 'node:test'
import assert from 'node:assert/strict'
import { layoutPins, mapBounds, mapZoom, pinMode, pinProgress, uncheckedInView } from '../src/map-pins.js'

const size = { width: 333, height: 363 }
const zoomBar = [289, 9, 324, 149]
const overlays = [zoomBar, [10, 10, 108, 46], [155, 333, 327, 357]]
const pin = (id, x, y) => ({ id, x, y })
const site = (n, x, y) => Array.from({ length: n }, (_, i) => pin(String(i), x, y))
const pair = [pin('start', 150, 193), pin('finish', 150, 193)]
const members = (layout) => layout.markers.flatMap((m) => m.items.map((p) => p.id)).sort()

test('fitting the map includes outlying sites without shrinking or mutating the original frame', () => {
  const frame = Object.freeze([40, 60, 180, 260])
  assert.deepEqual(mapBounds(frame, []), frame)
  assert.deepEqual(mapBounds(frame, [[50, 80]]), frame)
  assert.deepEqual(
    mapBounds(frame, [
      [0, 100],
      [160, 18],
      [240, 302],
    ]),
    [0, 18, 240, 302],
  )
})

test('a merged pin counts unchecked stops, including the last one, without changing membership', () => {
  const points = [...pair, pin('middle', 155, 195), pin('far', 2000, 193)]
  const [group] = layoutPins(points, { ...size, mode: 'merge' }).markers
  const checked = new Set(['far'])
  const read = (items = group.items) => pinProgress(items, (id) => checked.has(id))
  assert.deepEqual(read(), { total: 3, checked: 0, left: 3, complete: false })
  checked.add('finish').add('middle')
  assert.deepEqual(read(), { total: 3, checked: 2, left: 1, complete: false })
  assert.deepEqual(read(pair), { total: 2, checked: 1, left: 1, complete: false })
  checked.add('start')
  assert.deepEqual(read(), { total: 3, checked: 3, left: 0, complete: true })
  checked.delete('finish')
  assert.equal(read().left, 1)
  assert.equal(read().complete, false)
  assert.deepEqual(
    group.items.map((p) => p.id),
    ['start', 'finish', 'middle'],
  )
  assert.deepEqual(read([]), { total: 0, checked: 0, left: 0, complete: false })
})

test('splitting, regrouping and filtering conserve the count for exactly the stops shown', () => {
  const points = site(8, 170, 140)
  for (let mask = 0; mask < 256; mask++) {
    const done = (id) => (mask & (1 << Number(id))) !== 0
    for (const subset of [points, points.filter((p) => !done(p)), points.slice(1, 4)]) {
      const expected = subset.filter((p) => !done(p.id)).length
      for (const mode of ['auto', 'merge']) {
        const { markers } = layoutPins(subset, { ...size, mode, closeUp: true })
        const counts = markers.map((m) => pinProgress(m.items, done))
        assert.equal(
          counts.reduce((n, p) => n + p.left, 0),
          expected,
        )
        assert.equal(
          counts.reduce((n, p) => n + p.total, 0),
          subset.length,
        )
        assert.equal(
          counts.every((p) => p.complete),
          expected === 0,
        )
      }
    }
  }
})

function checkLayout(layout, points, options) {
  const { width, height, avoid = [] } = options
  const { markers, spacing } = layout
  assert.deepEqual(members(layout), points.map((p) => p.id).sort())
  for (const [i, m] of markers.entries()) {
    assert.ok(Number.isFinite(m.x) && Number.isFinite(m.y))
    const r = spacing / 2
    assert.ok(m.x >= r && m.x <= width - r && m.y >= r && m.y <= height - r)
    for (const [x0, y0, x1, y1] of avoid)
      assert.ok(m.x + r <= x0 || m.x - r >= x1 || m.y + r <= y0 || m.y - r >= y1)
    for (const other of markers.slice(0, i))
      assert.ok(Math.hypot(m.x - other.x, m.y - other.y) >= spacing - 0.0001)
    if (m.items.length === 1) {
      assert.equal(m.anchorX, m.items[0].x)
      assert.equal(m.anchorY, m.items[0].y)
    }
  }
}
test('Auto keeps the overview readable and separates coincident points up close', () => {
  assert.equal(layoutPins(pair, size).markers.length, 1)
  const full = layoutPins(pair, { ...size, closeUp: true })
  assert.equal(full.markers.length, 2)
  assert.equal(full.spacing, 44)
  const [a, b] = full.markers
  assert.equal((a.x + b.x) / 2, 150)
  assert.equal((a.y + b.y) / 2, 193)
  assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 50)
  checkLayout(full, pair, size)
})
test('manual grouping wins at either zoom, and one group can temporarily open in place', () => {
  const p = [...pair, pin('quest', 245, 183), pin('reward', 249, 185)]
  const merged = { ...size, closeUp: true, mode: 'merge' }
  assert.equal(layoutPins(p, merged).markers.length, 2)
  const open = layoutPins(p, { ...merged, expanded: ['start', 'finish'] })
  assert.equal(open.markers.length, 3)
  checkLayout(open, p, size)
  const auto = layoutPins(p, { ...size, closeUp: true })
  assert.equal(auto.markers.length, 4)
  checkLayout(auto, p, size)
  assert.equal(layoutPins(p, { ...size, mode: 'merge' }).markers.length, 2)
})
test('only Merge overrides Auto, including for retired or invalid saved preferences', () => {
  assert.equal(pinMode('merge'), 'merge')
  for (const mode of [undefined, true, 'auto', 'separate', 'other', ['merge'], {}]) {
    assert.equal(pinMode(mode), 'auto')
    assert.equal(layoutPins(pair, { ...size, mode }).markers.length, 1)
    assert.equal(layoutPins(pair, { ...size, mode, closeUp: true }).markers.length, 2)
  }
})
test('shared pins fit near edges, controls, and other groups, with stable membership', () => {
  const box = { ...size, avoid: overlays, closeUp: true }
  for (const n of [2, 3, 5, 8]) {
    for (const [x, y] of [
      [0, 0],
      [315, 25],
      [333, 363],
      [0, 210],
      [155, 357],
      [80, 32],
      [303, 162],
      [181, 191],
    ]) {
      const points = site(n, x, y)
      const output = layoutPins(points, box)
      assert.equal(output.markers.length, n)
      checkLayout(output, points, box)
      assert.deepEqual(layoutPins(points, box), output)
    }
  }
})
test('ordinary pins keep their exact position and displaced pins keep the source object', () => {
  const solo = Object.freeze(pin('solo', 82.25, 201.75))
  const points = Object.freeze([...pair.map(Object.freeze), solo])
  const output = layoutPins(points, { ...size, closeUp: true })
  const m = output.markers.find((p) => p.items[0] === solo)
  assert.deepEqual([m.x, m.y], [solo.x, solo.y])
  assert.equal(output.markers.length, 3)
  for (const item of points) assert.ok(output.markers.find((p) => p.items[0] === item))
  assert.equal(layoutPins([pair[1]], { ...size, closeUp: true }).markers[0].x, pair[1].x)
})
test('dense close-ups retain one hit target per stop, including coincident sites', () => {
  const box = { ...size, avoid: overlays, closeUp: true }
  const points = Array.from({ length: 290 }, (_, i) => pin('p' + i, 120 + (i % 11), 132 + (i % 6)))
  const output = layoutPins(points, box)
  assert.equal(output.markers.length, points.length)
  checkLayout(output, points, box)
  assert.ok(output.spacing < 26)
})
test('clipping precedes grouping and filters never create ghost markers', () => {
  const outside = [
    pin('left', -1, 12),
    pin('top', 55, -1),
    pin('right', 334, 250),
    pin('bottom', 7, 364),
    pin('invalid', NaN, 51),
  ]
  const active = pin('visible', 0, 12)
  assert.deepEqual(members(layoutPins([active, ...outside], size)), ['visible'])
  assert.equal(layoutPins([], { ...size, closeUp: true }).markers.length, 0)
  assert.equal(layoutPins(pair, { width: 0, height: 0 }).markers.length, 0)
})

test('a neighbouring pin does not take the centre of a shared eight-stop site', () => {
  const box = { ...size, closeUp: true, avoid: overlays }
  const points = [pin('nearby', 182, 175), ...site(8, 166, 180)]
  const result = layoutPins(points, box)
  checkLayout(result, points, box)
  assert.deepEqual(
    result.markers.map((m) => m.items[0].id),
    points.map((p) => p.id),
  )
  const radii = result.markers
    .filter((m) => m.items[0].id !== 'nearby')
    .map((m) => Math.hypot(m.x - 166, m.y - 180))
  assert.ok(Math.min(...radii) >= 44)
  assert.ok(Math.max(...radii) - Math.min(...radii) < 0.01)
})

test('a run of nearby points never divides one exact location across two counts', () => {
  const points = [
    pin('a', 40, 122),
    ...Array.from({ length: 7 }, (_, i) => pin(String(i), 76 + i * 5, 122)),
    pin('b', 40, 122),
  ]
  const { markers } = layoutPins(points, { ...size, mode: 'merge' })
  const group = markers.find((m) => m.items.some((p) => p.id === 'a'))
  assert.ok(group.items.some((p) => p.id === 'b'))
})

test('extreme crowding beside an overlay preserves all distinct targets', () => {
  const box = { ...size, avoid: overlays, closeUp: true }
  const points = site(140, 1, 1)
  const result = layoutPins(points, box)
  assert.equal(result.markers.length, points.length)
  checkLayout(result, points, box)
})

test('the next unchecked stop in view follows list order across groups, with wraparound', () => {
  const point = (id, i, x) => ({ id, i, x, y: 100 })
  const pins = [
    point('a', 1, 70),
    point('b', 2, 180),
    point('c', 3, 70),
    point('d', 4, 180),
    point('offscreen', 5, 321),
  ]
  for (const mode of ['auto', 'merge']) {
    const { markers } = layoutPins(pins, { width: 320, height: 260, mode, closeUp: true })
    const visit = (id) => uncheckedInView(markers, id, () => false)
    assert.equal(visit().count, 4)
    assert.equal(visit().next.id, 'a')
    assert.equal(visit('a').next.id, 'b')
    assert.equal(visit('b').next.id, 'c')
    assert.equal(visit('c').next.id, 'd')
    assert.equal(visit('d').next.id, 'a')
    assert.equal(visit('offscreen').next.id, 'a')
  }
})

test('cycling ignores checked members and has no target at the last unchecked pin', () => {
  const markers = [{ items: pair }]
  const isChecked = (id) => id === 'finish'
  assert.deepEqual(uncheckedInView(markers, 'finish', isChecked), { count: 1, next: pair[0] })
  assert.deepEqual(uncheckedInView(markers, 'start', isChecked), { count: 1, next: null })
  assert.deepEqual(
    uncheckedInView(markers, 'start', () => true),
    { count: 0, next: null },
  )
  assert.deepEqual(uncheckedInView([], null, isChecked), { count: 0, next: null })
})

test('expanding or rotating keeps both edges in view and reversing restores the original zoom', () => {
  const camera = Object.freeze({ z: 8, width: 400, height: 500 })
  assert.equal(mapZoom(camera, { w: 320, h: 400 }, 0.1, 32), 8)
  assert.equal(mapZoom(camera, { w: 320, h: 800 }, 0.2, 32), 4)
  assert.equal(mapZoom(camera, { w: 800, h: 320 }, 0.2, 32), 3.2)
  assert.equal(mapZoom(camera, { w: 320, h: 400 }, 0.1, 32), 8)
  assert.equal(mapZoom(camera, { w: 320, h: 400 }, 1, 32), 1)
  assert.equal(mapZoom(camera, { w: 320, h: 400 }, 0.1, 7), 7)
})
