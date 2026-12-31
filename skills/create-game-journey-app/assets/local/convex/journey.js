import { mutationGeneric as mutation, queryGeneric as query } from 'convex/server'
import { v } from 'convex/values'

const scope = v.optional(v.string())
const byRun = (ctx, table, run) =>
  ctx.db
    .query(table)
    .withIndex('by_run', (q) => q.eq('run', run))
    .unique()
const head = (ctx, run) => byRun(ctx, 'saves', run)
const key = (run, name) => (run ? run + ':' + name : name)
const metaFields = (meta) => ({
  id: meta?.run ?? 'main',
  name: meta?.name ?? 'Original playthrough',
  mode: meta?.mode ?? 'campaign',
  player: meta?.player ?? 'Player 1',
  revision: meta?.revision ?? 0,
  parent: meta?.parent ?? null,
  parentRevision: meta?.parentRevision ?? null,
})
const receipt = (ctx, id) =>
  ctx.db
    .query('requests')
    .withIndex('by_request', (q) => q.eq('request', id))
    .unique()
const parts = (ctx, key) =>
  ctx.db
    .query('chunks')
    .withIndex('by_key', (q) => q.eq('key', key))
    .collect()
const pagedRead = v.optional(v.boolean())
async function read(ctx, key, paged, position = 0) {
  // Keep the original response available to the previous app during a rollout.
  if (!paged) {
    const rows = await parts(ctx, key)
    return rows.length ? rows.map((row) => row.data).join('') : null
  }
  // Read two chunks and one lookahead. Even a single journal entry can be
  // much larger than the time budget of one query on a busy local machine.
  const rows = await ctx.db
    .query('chunks')
    .withIndex('by_key', (q) => q.eq('key', key).gte('position', position))
    .take(3)
  if (!rows.length) return null
  if (rows.some((row, i) => row.position !== position + i || !row.data)) throw Error('Missing save chunk')
  const text = rows[0].data + (rows[1]?.data ?? '')
  return rows.length === 3 ? { text, next: position + 2 } : text
}
async function write(ctx, key, text, replace = false) {
  if (replace) for (const row of await parts(ctx, key)) await ctx.db.delete(row._id)
  let position = 0
  for (let i = 0; i < text.length;) {
    let end = Math.min(text.length, i + 180000)
    if (/[\uD800-\uDBFF]/.test(text[end - 1])) end--
    await ctx.db.insert('chunks', { key, position: position++, data: text.slice(i, end) })
    i = end
  }
}
const eventKey = (n, run) => key(run, 'event:' + n)
export const readMore = query({
  args: {
    run: scope,
    revision: v.number(),
    position: v.number(),
    source: v.union(v.literal('event'), v.literal('checkpoint'), v.literal('live'), v.literal('versions')),
  },
  handler: async (ctx, { run, revision, position, source }) => {
    if (!Number.isSafeInteger(position) || position < 1 || !Number.isSafeInteger(revision) || revision < 0)
      throw Error('Invalid continuation')
    // An immutable event or checkpoint stays valid as the playthrough moves on.
    // For a mutable row the revision check and slice must share one transaction.
    const mutable = source === 'live' || source === 'versions'
    if (mutable && (await head(ctx, run))?.revision !== revision) return { advanced: true }
    const name = mutable ? source : source + ':' + revision
    return read(ctx, key(run, name), true, position)
  },
})

async function record(ctx, revision, kind, log, run) {
  const delta = JSON.parse(log)
  await ctx.db.insert('history', {
    revision,
    run,
    size: log.length,
    observed: delta.at,
    kind,
    time: Date.now(),
    count: delta.entries.length,
    first: delta.entries[0]?.[0] || '',
    gained: delta.effects.gained.length,
    lost: delta.effects.lost.length,
  })
  await write(ctx, eventKey(revision, run), log)
}

// Display choices use their own revision. Opening a map never advances the save.
const display = (ctx, run) => byRun(ctx, 'visibility', run)
const preference = (row) => ({ revision: row?.revision ?? 0, value: row?.value ?? null })
export const visibility = query({
  args: { run: scope },
  handler: async (ctx, { run }) => preference(await display(ctx, run)),
})
export const setVisibility = mutation({
  args: { base: v.number(), value: v.string(), run: scope },
  handler: async (ctx, { base, value, run }) => {
    if (run && !(await head(ctx, run))) throw Error('Unknown playthrough')
    const row = await display(ctx, run)
    const current = preference(row)
    if (base !== current.revision) return { ...current, conflict: true }
    if (value === current.value) return current
    const next = { revision: base + 1, value }
    if (row) await ctx.db.patch(row._id, next)
    else await ctx.db.insert('visibility', { ...next, run })
    return next
  },
})

export const health = query({
  args: { run: scope },
  handler: async (ctx, { run }) => (await head(ctx, run))?.revision ?? (run ? -1 : 0),
})
export const runs = query({
  args: {},
  handler: async (ctx) => {
    const saves = await ctx.db.query('saves').collect()
    return [metaFields(saves.find((s) => !s.run)), ...saves.filter((s) => s.run).map(metaFields)]
  },
})
export const current = query({
  args: { request: v.optional(v.string()), run: scope, paged: pagedRead },
  handler: async (ctx, { request, run, paged }) => {
    const meta = await head(ctx, run)
    if (run && !meta) return null
    return {
      legacy: !!meta && meta.source !== 'new',
      revision: meta?.revision ?? 0,
      items: (await read(ctx, key(run, 'live'), paged)) ?? '{}',
      versions: (await read(ctx, key(run, 'versions'), paged)) ?? '{}',
      received: request ? !!(await receipt(ctx, key(run, request))) : false,
    }
  },
})

async function checkpoint(ctx, run, revision, items) {
  await ctx.db.insert('checkpoints', { run, revision })
  await write(ctx, key(run, 'checkpoint:' + revision), items)
}

export const createRun = mutation({
  args: {
    run: v.string(),
    name: v.string(),
    mode: v.string(),
    player: v.string(),
    items: v.string(),
    parent: v.optional(v.string()),
    parentRevision: v.optional(v.number()),
    fromHistory: v.optional(v.boolean()),
  },
  handler: async (ctx, { run, name, mode, player, items, parent, parentRevision, fromHistory }) => {
    const existing = await head(ctx, run)
    if (existing) {
      const fields = metaFields(existing)
      return fields.name === name &&
        fields.player === player &&
        fields.mode === mode &&
        fields.parent === (parent ?? null) &&
        fields.parentRevision === (parentRevision ?? null)
        ? fields
        : null
    }
    const peers = (await ctx.db.query('saves').collect()).map(metaFields)
    if (!peers.some((row) => row.id === 'main')) peers.push(metaFields())
    if (peers.some((row) => row.player === player && row.name.toLowerCase() === name.toLowerCase()))
      return null
    if (parent) {
      const origin = parent === 'main' ? undefined : parent
      const source = await head(ctx, origin)
      if ((!source && parent !== 'main') || metaFields(source).player !== player) return null
      if (fromHistory) {
        if (
          !source ||
          !Number.isSafeInteger(parentRevision) ||
          parentRevision < source.baseline ||
          parentRevision > source.revision
        )
          return null
        const event = await ctx.db
          .query('history')
          .withIndex('by_run_revision', (q) => q.eq('run', origin).eq('revision', parentRevision))
          .unique()
        if (!event) return null
      } else if ((source?.revision ?? 0) !== parentRevision) return null
    }
    const row = { run, name, mode, player, revision: 0, baseline: 0, source: 'new', parent, parentRevision }
    await ctx.db.insert('saves', row)
    await write(ctx, key(run, 'live'), items)
    // A fork starts a new journal. Its source journal and running timers stay intact.
    await checkpoint(ctx, run, 0, items)
    await record(
      ctx,
      0,
      parent ? 'fork' : 'start',
      JSON.stringify({ entries: [], effects: { gained: [], lost: [] } }),
      run,
    )
    return metaFields(row)
  },
})

// Save the assertions, including tombstone versions, together with the receipt
// and immutable journal. A repeat with an already-applied receipt is harmless.
export const commit = mutation({
  args: {
    run: scope,
    base: v.number(),
    request: v.string(),
    items: v.string(),
    versions: v.string(),
    kind: v.string(),
    log: v.string(),
  },
  handler: async (ctx, { run, base, request, items, versions, kind, log }) => {
    const id = key(run, request)
    if (await receipt(ctx, id)) return 'duplicate'
    const meta = await head(ctx, run)
    if (run && !meta) throw Error('Unknown playthrough')
    if ((meta?.revision ?? 0) !== base) return 'retry'
    const changed = JSON.parse(log).entries.length > 0
    const revision = base + Number(changed)
    await ctx.db.insert('requests', { request: id, revision, received: new Date().toISOString() })
    if (!changed) return 'unchanged'
    if (meta) await ctx.db.patch(meta._id, { revision })
    else {
      await ctx.db.insert('saves', { revision, baseline: 0, source: 'new' })
      await record(ctx, 0, 'start', JSON.stringify({ entries: [], effects: { gained: [], lost: [] } }))
    }
    await write(ctx, key(run, 'live'), items, true)
    await write(ctx, key(run, 'versions'), versions, true)
    await record(ctx, revision, kind, log, run)
    // Defer a checkpoint on an exceptionally large bulk import.
    if (revision % 50 === 0 && log.length + items.length * 2 < 4000000)
      await checkpoint(ctx, run, revision, items)
    return 'applied'
  },
})
const summary = ({ _id, _creationTime, size, run, ...row }) => row

// A no-op has a receipt at the current revision but does not own that
// journal event. Verify the logged request before returning an entry.
export const byChange = query({
  args: { run: scope, request: v.string(), paged: pagedRead },
  handler: async (ctx, { run, request, paged }) => {
    const saved = await receipt(ctx, key(run, request))
    if (!saved) return null
    const event = await ctx.db
      .query('history')
      .withIndex('by_run_revision', (q) => q.eq('run', run).eq('revision', saved.revision))
      .unique()
    if (!event) return null
    const text = await read(ctx, eventKey(saved.revision, run), paged)
    // Fragmented events are verified in the app server after reassembly.
    if (!text || (typeof text === 'string' && JSON.parse(text).request !== request)) return null
    return { event: summary(event), text }
  },
})

export const timeline = query({
  args: { before: v.optional(v.number()), run: scope },
  handler: async (ctx, { before, run }) => {
    const events = await ctx.db
      .query('history')
      .withIndex('by_run_revision', (q) => q.eq('run', run).lt('revision', before ?? Number.MAX_SAFE_INTEGER))
      .order('desc')
      .take(31)
    return {
      events: events.slice(0, 30).map(summary),
      more: events.length > 30,
    }
  },
})
export const entry = query({
  args: { revision: v.number(), run: scope, paged: pagedRead },
  handler: async (ctx, { revision, run, paged }) => read(ctx, eventKey(revision, run), paged),
})

// Choose the nearest immutable checkpoint, live head, or pre-journey state.
// The latter lets uncheckpointed legacy saves replay forward from migration.
export const anchor = query({
  args: { revision: v.number(), run: scope, paged: pagedRead },
  handler: async (ctx, { revision, run, paged }) => {
    const meta = await head(ctx, run)
    if (!meta || revision < meta.baseline || revision > meta.revision) return null
    const before = await ctx.db
      .query('checkpoints')
      .withIndex('by_run_revision', (q) => q.eq('run', run).lte('revision', revision))
      .order('desc')
      .first()
    const after = await ctx.db
      .query('checkpoints')
      .withIndex('by_run_revision', (q) => q.eq('run', run).gt('revision', revision))
      .first()
    const candidates = [{ revision: meta.revision, key: 'live' }]
    for (const c of [before, after])
      if (c) candidates.push({ revision: c.revision, key: 'checkpoint:' + c.revision })
    if (!run) candidates.push({ revision: meta.baseline - 1, key: null })
    const closest = candidates.sort(
      (a, b) => Math.abs(a.revision - revision) - Math.abs(b.revision - revision),
    )[0]
    const items = closest.key ? await read(ctx, key(run, closest.key), paged) : '{}'
    if (!items) throw Error('Missing checkpoint')
    if (typeof items !== 'string')
      return { revision: closest.revision, items, source: closest.key === 'live' ? 'live' : 'checkpoint' }
    return { revision: closest.revision, items }
  },
})
export const eventPage = query({
  args: { run: scope, cursor: v.number(), forward: v.boolean(), count: v.number(), paged: pagedRead },
  handler: async (ctx, { run, cursor, forward, count, paged }) => {
    const events = await ctx.db
      .query('history')
      .withIndex('by_run_revision', (q) => {
        const records = q.eq('run', run)
        return forward ? records.gt('revision', cursor) : records.lte('revision', cursor)
      })
      .order(forward ? 'asc' : 'desc')
      .take(Math.min(paged ? 20 : 50, count))
    const result = []
    const limit = paged ? 180000 : 1000000
    let length = 0
    for (const e of events) {
      if (result.length && length + (e.size ?? 0) > limit) break
      if (e.revision !== (forward ? cursor + 1 + result.length : cursor - result.length))
        throw Error('Journal gap')
      const log = await read(ctx, eventKey(e.revision, run), paged)
      if (!log) throw Error('Missing journal record')
      if (typeof log !== 'string') return result.length ? result : [log]
      // Older journal rows have no stored size. Measure the loaded log before adding it.
      if (result.length && length + log.length > limit) break
      result.push(log)
      length += log.length
    }
    return result
  },
})
