import { visibilityScope, validVisibility } from './visibility.js'
import express from 'express'
import { resolveProgress } from './progress.js'
import { validateCatalog } from './catalog.js'
import {
  validRun,
  runId,
  phoneAddress,
  ruleVersion,
  newRun,
  createRunList,
  revisionInfo,
  entryIndex,
} from './playthroughs.js'
import { applyEdit, readSave, historyEntry, readRevision, call, dataFor } from './backend.js'
import { gzipSync } from 'node:zlib'
import QRCode from 'qrcode'
import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { validEdit, profileOptions, allowedIds } from './store.js'
import { receiptId } from './changes.js'

const catalog = {
  awards: [],
  rules: [],
  platforms: [],
  ...JSON.parse(await readFile(new URL('../data/guide.json', import.meta.url), 'utf8')),
}
catalog.rulesVersion = await ruleVersion(catalog)
const profile = profileOptions(catalog)
const visibilityIds = visibilityScope(catalog)
const ids = allowedIds(catalog)
if (new Set(catalog.steps.map((x) => x.id)).size !== catalog.steps.length) throw Error('Duplicate step IDs')

// Reject invalid rule components before reporting a healthy deployment.
validateCatalog(catalog)
const app = express()
const dist = fileURLToPath(new URL('../dist/', import.meta.url))
app.disable('x-powered-by')
app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy':
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src https://www.youtube-nocookie.com; base-uri 'self'; frame-ancestors 'none'; object-src 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=()',
  })
  next()
})
app.get('/api/health', async (req, res) => {
  await call('health')
  res.json({ ok: true, database: 'convex', local: true })
})
// Precompute once. Only hashed files from the local Vite build can use
// immutable caching. The HTML and guide always revalidate across upgrades.
function encoded(body, type, cache) {
  const gzip = gzipSync(body)
  return (req, res) => {
    res.vary('Accept-Encoding').type(type).set('Cache-Control', cache)
    const encoding = req.get('Accept-Encoding') ? req.acceptsEncodings('gzip', 'identity') : 'identity'
    if (!encoding) return res.status(406).end()
    if (encoding === 'gzip') return res.set('Content-Encoding', 'gzip').send(gzip)
    res.send(body)
  }
}
app.get('/api/guide', encoded(Buffer.from(JSON.stringify(catalog)), 'application/json', 'no-cache'))
const assets = new URL('../dist/assets/', import.meta.url)
for (const name of await readdir(assets)) {
  if (!/^[\w-]+-[\w-]{8}\.(js|css)$/.test(name)) continue
  const content = await readFile(new URL(name, assets))
  app.get(
    '/assets/' + name,
    encoded(
      content,
      name.endsWith('.css') ? 'text/css' : 'text/javascript',
      'public, max-age=31536000, immutable',
    ),
  )
}
app.use(['/api/save', '/api/visibility', '/api/history', '/api/runs', '/api/phone'], (req, res, next) => {
  const id = req.query.run
  if (id !== undefined && id !== 'main' && !runId(id))
    return res.status(400).json({ error: 'Invalid playthrough.' })
  req.run = id && id !== 'main' ? id : undefined
  res.set('Cache-Control', 'no-store')
  if (req.method !== 'GET') {
    const origin = req.get('Origin')
    if (
      (origin && origin !== 'http://' + req.get('host') && origin !== 'https://' + req.get('host')) ||
      req.get('Sec-Fetch-Site') === 'cross-site' ||
      !req.is('application/json')
    ) {
      return res.status(403).json({ error: 'Open the tracker directly to save progress.' })
    }
  }
  next()
})
app.get('/api/phone', async (req, res) => {
  const url = phoneAddress(process.env.LAN_HOST, process.env.APP_PORT, req.run)
  const qr = url ? await QRCode.toDataURL(url, { width: 320, margin: 3 }) : null
  res.json({ url, qr })
})
const awardIds = catalog.awards.map((row) => row.id)
const listRuns = createRunList(
  (items) => {
    if (!awardIds.length) return []
    const progress = resolveProgress(catalog, items)
    return awardIds.filter((id) => progress.known.has(id))
  },
  profile.get('ctx-platform') ?? new Set(),
)
app.get('/api/runs', async (req, res) => {
  res.json(await listRuns(req.query.summary === '1'))
})
app.post('/api/runs', express.json({ limit: '8kb' }), async (req, res) => {
  if (!validRun(req.body, catalog.runLabels || { campaign: 'Playthrough' }))
    return res.status(400).json({ error: 'Invalid playthrough.' })
  const result = await newRun(req.body)
  if (!result) return res.status(409).json({ error: 'Source changed. Refresh before duplicating.' })
  res.json(result)
})
function sendVisibility(res, { revision, value, conflict }) {
  res.status(conflict ? 409 : 200).json({ revision, value: value === null ? null : JSON.parse(value) })
}
app.get('/api/visibility', async (req, res) => {
  sendVisibility(res, await call('visibility', { run: req.run }))
})
app.patch('/api/visibility', express.json({ limit: '512kb' }), async (req, res) => {
  if (!validVisibility(req.body, visibilityIds))
    return res.status(400).json({ error: 'Unrecognized display choices.' })
  const { base, value } = req.body
  sendVisibility(res, await call('setVisibility', { run: req.run, base, value: JSON.stringify(value) }, true))
})
const view = ({ items, revision, versions = {}, conflict, legacy, blocked, outdated, stale }, direct) => {
  const fields = {
    items,
    revision,
    versions,
    rules: catalog.rulesVersion,
    outdated,
    stale,
    legacy: !!legacy,
    ...(conflict ? { conflict } : {}),
    ...(blocked ? { blocked } : {}),
  }
  if (direct) return fields
  const { awards, proofs } = resolveProgress(catalog, items)
  return { ...fields, awards, implied: proofs }
}
app.get('/api/save', async (req, res) => {
  // Check a transferred request against this run without attempting a write.
  if (req.query.receipt !== undefined) {
    if (!receiptId(req.query.receipt)) return res.status(400).json({ error: 'Invalid receipt.' })
    const current = await readSave(req.query.receipt, req.run)
    return res.json({ ...view(current, true), received: current.received })
  }
  if (
    req.query.since !== undefined &&
    (!req.query.rules || req.query.rules === catalog.rulesVersion) &&
    req.query.since === String(await call('health', { run: req.run }))
  )
    return res.status(204).end()
  res.json(view(await readSave(undefined, req.run), req.query.view === 'direct'))
})
app.patch('/api/save', express.json({ limit: '5mb' }), async (req, res) => {
  if (receiptId(req.body?.request) && receiptId(req.body?.rules) && req.body.rules !== catalog.rulesVersion) {
    const current = await readSave(req.body.request, req.run)
    return res
      .status(current.received ? 200 : 409)
      .json(view({ ...current, conflict: !current.received, outdated: true }, true))
  }
  if (!validEdit(req.body, ids, profile))
    return res.status(400).json({ error: 'Unrecognized checklist items.' })
  const next = await applyEdit(catalog, req.body, dataFor(req.run))
  const result = view(next, req.query.view === 'direct')
  // Only the submitting tab needs Undo metadata. Never cache a second copy
  // of its history in the save or expose another run's receipt.
  if (req.query.ack === '1' && !next.conflict) {
    if (next.applied) result.applied = next.applied
    else if (next.received) {
      const logged = await call('byChange', { request: req.body.request, run: req.run })
      if (logged?.text) {
        const { request, at, entries } = JSON.parse(logged.text)
        result.applied = { request, at, entries }
      }
    }
  }
  res.status(next.conflict ? 409 : 200).json(result)
})
app.use('/api/history', (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  next()
})
const revisionNumber = (value) => /^\d{1,12}$/.test(value)
app.get('/api/history', async (req, res) => {
  const { before } = req.query
  if (before !== undefined && !revisionNumber(before)) return res.sendStatus(400)
  res.json(
    await call('timeline', { run: req.run, before: before !== undefined ? Number(before) : undefined }),
  )
})
app.get('/api/history/entries', async (req, res) => {
  const entries = await entryIndex(req.run)
  if (!entries) return res.status(404).json({ error: 'Playthrough unavailable.' })
  res.json(entries)
})
app.get('/api/history/change/:request', async (req, res) => {
  const { request } = req.params
  if (!receiptId(request)) return res.status(400).json({ error: 'Invalid change reference.' })
  const found = await call('byChange', { run: req.run, request })
  if (!found) return res.status(404).json({ error: 'That change is unavailable in this playthrough.' })
  res.json({ ...JSON.parse(found.text), ...found.event })
})
app.get('/api/history/:id', async (req, res) => {
  if (!revisionNumber(req.params.id)) return res.sendStatus(400)
  const id = Number(req.params.id)
  if (req.query.summary === '1') {
    const event = await revisionInfo(id, req.run)
    if (!event) return res.status(404).json({ error: 'This version is not recorded for this playthrough.' })
    return res.json(event)
  }
  const result =
    req.query.snapshot === '1' ? await readRevision(id, req.run) : await historyEntry(id, req.run)
  if (!result) return res.sendStatus(404)
  res.json(result)
})
app.use('/api', (req, res) => res.status(404).json({ error: 'Unknown endpoint' }))
app.use(
  express.static(dist, {
    setHeaders(res, file) {
      res.set('Cache-Control', file.endsWith('.html') ? 'no-cache' : 'public, max-age=86400')
    },
  }),
)
app.use((err, req, res, next) => {
  if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: 'Invalid request.' })
  console.error('Request failed', err.message)
  res.status(503).json({ error: 'Local Convex is unavailable. Your edits will retry.' })
})
const server = app.listen(Number(process.env.PORT || 4173), '0.0.0.0', () =>
  console.log('Local tracker is ready'),
)
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close())
