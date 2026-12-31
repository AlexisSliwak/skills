// Work in projected CSS pixels. Move only the buttons. Their anchors and the
// points used for route lines and check-ins always stay on the original map.
export const pinMode = (value) => (value === 'merge' ? 'merge' : 'auto')

// Count the same distinct, filtered stops that the player can inspect.
// A route position, a check-in or an unnamed counter credit identifies no stop.
export function pinProgress(items, isChecked) {
  let checked = 0
  for (const { id } of items) if (isChecked(id)) checked++
  const total = items.length
  return { total, checked, left: total - checked, complete: total > 0 && checked === total }
}

// Groups may interleave. Restore list order from each projected pin's index i.
// Return the actual visible pin so selection cannot borrow a concealed row.
export function uncheckedInView(markers, selected, checked) {
  const pins = markers.flatMap((marker) => marker.items)
  if (pins.every((p) => Number.isFinite(p.i))) pins.sort((a, b) => a.i - b.i)
  const current = pins.findIndex((p) => p.id === selected)
  let count = 0
  let next = null
  for (let step = 1; step <= pins.length; step++) {
    const pin = pins[(current + step) % pins.length]
    if (checked(pin.id)) continue
    count++
    if (!next && pin.id !== selected) next = pin
  }
  return { count, next }
}

// Fit depends on both dimensions. A taller map can otherwise zoom in enough
// to cut off the sides of the area the player just chose. Keep the original
// camera unchanged so restoring the prior layout restores its exact zoom.
export function mapZoom(cam, size, fit, limit) {
  const horizontal = size.w / (cam.width * fit)
  const vertical = size.h / (cam.height * fit)
  return Math.max(1, Math.min(limit, cam.z, horizontal, vertical))
}

// An atlas crop may predate later additions to the guide. Include the
// permitted sites in world coordinates before projecting or clipping pins.
export function mapBounds([left, top, right, bottom], points) {
  for (const [x, y] of points) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return [left, top, right, bottom]
}

const distance2 = (a, b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2

function groupPoints(points, radius) {
  const groups = []
  const sites = new Map()
  for (const item of points) {
    const key = item.x + ',' + item.y
    const group = sites.get(key) || (radius > 0 && groups.find((g) => distance2(g, item) < radius * radius))
    if (!group) {
      const next = { x: item.x, y: item.y, items: [item] }
      groups.push(next)
      sites.set(key, next)
      continue
    }
    sites.set(key, group)
    group.items.push(item)
    group.x += (item.x - group.x) / group.items.length
    group.y += (item.y - group.y) / group.items.length
  }
  return groups
}

function freeSpace({ width, height, avoid = [] }, spacing) {
  const r = spacing / 2
  return ({ x, y }) =>
    x >= r &&
    x <= width - r &&
    y >= r &&
    y <= height - r &&
    !avoid.some(([l, t, right, bottom]) => x + r > l && y + r > t && x - r < right && y - r < bottom)
}

// Try a symmetric fan first. Opposite pins leave a visible site in the middle.
// The fallback searches outward when a fan would intersect an edge or control.
const tau = 2 * Math.PI
const offsets = [{ radius: 0, x: 0, y: 0 }]
function searchOffsets(maxRadius) {
  for (let ring = offsets.at(-1).radius * 2 + 1; ring <= maxRadius * 2; ring++) {
    const n = ring * 5
    for (let i = 0; i < n; i++) {
      const angle = (tau * (i + (ring % 2) / 2)) / n
      offsets.push({ radius: ring / 2, x: (Math.cos(angle) * ring) / 2, y: (Math.sin(angle) * ring) / 2 })
    }
  }
  return offsets
}
const marker = (g, p) => ({ ...p, items: g.items, anchorX: g.x, anchorY: g.y })

function spread(groups, box, spacing) {
  if (groups.length * spacing * spacing > box.width * box.height) return
  const within = freeSpace(box, spacing)
  const placed = new Map()
  // Index each pin in the nine cells where another pin could touch it.
  // Each candidate only has to check a handful of neighbours, even mid-pan.
  const columns = Math.ceil(box.width / spacing) + 2
  const nearby = []
  const cell = (p) => Math.floor(p.x / spacing) + 1 + (Math.floor(p.y / spacing) + 1) * columns
  const fits = (p) => within(p) && !nearby[cell(p)]?.some((m) => distance2(m, p) < spacing * spacing - 0.001)
  function place(p) {
    placed.set(p.items, p)
    const index = cell(p)
    for (let row = index - columns; row <= index + columns; row += columns) {
      for (let i = row - 1; i <= row + 1; i++) (nearby[i] ??= []).push(p)
    }
  }
  // Give real shared locations first choice of a centred ring. A nearby
  // singleton should not break up a ring or masquerade as one of its stops.
  const exact = groupPoints(groups, 0)
  const shared = exact.filter((s) => s.items.length > 1)
  const rest = exact.filter((s) => s.items.length === 1).map((s) => s.items[0])
  const sites = shared.concat(groupPoints(rest, spacing))
  // Cap full-size leaders at three standard target widths. Only a very
  // crowded dot view may need a wider search in units of target spacing.
  const maxRadius = spacing >= 28 ? 132 / spacing : spacing > 8 ? 12 : Math.ceil(2 * Math.sqrt(groups.length))
  const candidates = searchOffsets(maxRadius)
  for (const site of sites) {
    const n = site.items.length
    if (n > 1 && n <= 8) {
      const r = Math.max(spacing * 0.63, spacing / (2 * Math.sin(Math.PI / n)) + 1)
      const first = site.items[0]
      const start =
        distance2(first, site) < 0.01 ? -Math.PI / 2 : Math.atan2(first.y - site.y, first.x - site.x)
      let found = false
      for (const rotation of [0, Math.PI / 2, Math.PI / 4, -Math.PI / 4]) {
        const fan = site.items.map((g, i) => {
          const angle = start + rotation + (i * tau) / n
          return marker(g, { x: site.x + r * Math.cos(angle), y: site.y + r * Math.sin(angle) })
        })
        if (fan.every(fits)) {
          fan.forEach(place)
          found = true
          break
        }
      }
      if (found) continue
    }
    for (const g of site.items) {
      let slot
      for (const off of candidates) {
        if (off.radius > maxRadius) break
        const p = { x: g.x + off.x * spacing, y: g.y + off.y * spacing }
        if (fits(p)) {
          slot = p
          break
        }
      }
      if (!slot) return
      place(marker(g, slot))
    }
  }
  // Keep keyboard order aligned with the filtered list or plotted route.
  return groups.map((g) => placed.get(g.items))
}

export function layoutPins(points, box) {
  const { width, height, closeUp = false, expanded = [] } = box
  const mode = pinMode(box.mode)
  const visible = points.filter((p) => p.x >= 0 && p.x <= width && p.y >= 0 && p.y <= height)
  if (!visible.length || !width || !height) return { markers: [], spacing: 44 }
  const split = mode === 'auto' && closeUp
  const open = new Set(expanded)
  const individual = (p) => ({ x: p.x, y: p.y, items: [p] })
  const groups = split
    ? visible.map(individual)
    : [
        ...visible.filter((p) => open.has(p.id)).map(individual),
        ...groupPoints(
          visible.filter((p) => !open.has(p.id)),
          width < 560 ? 40 : 36,
        ),
      ]
  for (const spacing of [44, 36, 28, 22, 18, 14, 12, 10, 9, 8, 7, 6, 5, 4]) {
    const markers = spread(groups, box, spacing)
    if (!markers) continue
    if (
      split &&
      spacing < 28 &&
      spacing > 8 &&
      markers.some((m) => Math.hypot(m.x - m.anchorX, m.y - m.anchorY) > 60)
    )
      continue
    return { markers, spacing }
  }
  return { markers: [], spacing: 0 }
}
