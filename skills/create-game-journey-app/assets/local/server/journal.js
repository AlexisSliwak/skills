import { same, validUndoSource } from './changes.js'
import { compensate } from './events.js'

// Walk backwards from the same revision the commit will compare. A singleton's
// field name is already in the summary. Fetch values only for a batch or the
// exact event being undone.
async function* journal(head, query, target) {
  let before = head + 1
  for (;;) {
    const { events, more } = await query('timeline', { before })
    if (!events.length && (more || before > 1)) throw Error('Incomplete journal')
    for (const event of events) {
      const { revision, count, first } = event
      if (revision !== before - 1) throw Error('Incomplete journal')
      before = revision
      if (!count) continue
      if (count === 1 && first && revision !== target) {
        yield { event, ids: [first] }
        continue
      }
      const text = await query('entry', { revision })
      const detail = text && JSON.parse(text)
      if (!Array.isArray(detail?.entries) || detail.entries.length !== count)
        throw Error('Missing journal detail')
      yield { event, detail, ids: detail.entries.map(([id]) => id) }
    }
    if (!more) {
      if (before > 1 && events.at(-1)?.kind !== 'migration') throw Error('Incomplete journal')
      return
    }
  }
}

export async function journalIndex(head, query) {
  if (head < 0) return null
  const latest = new Map()
  for await (const { event, ids } of journal(head, query)) {
    for (const id of ids) {
      if (typeof id !== 'string' || !id || Object.hasOwn(Object.prototype, id))
        throw Error('Invalid journal key')
      if (!latest.has(id)) latest.set(id, event.revision)
    }
  }
  return Object.fromEntries(latest)
}

async function legacyEvent(source, ids, head, query) {
  if (!validUndoSource(source) || source.revision > head) return
  const fields = new Set(ids)
  for await (const { event, detail, ids: affected } of journal(head, query, source.revision)) {
    if (event.revision < source.revision) return
    if (event.revision === source.revision) {
      if (
        event.time !== source.time ||
        detail.request ||
        ['migration', 'start', 'fork', 'review'].includes(event.kind)
      )
        return
      return { ...detail, at: event.observed ?? event.time }
    }
    // A later write wins even if a deletion or a change back looks identical.
    if (affected.some((id) => fields.has(id))) return
  }
}

// Replaying a disputed edit keeps its receipt but can change its inverse.
// Reconstruct the previous values and dates only from the immutable event.
export async function checkInverse(edit, entries, current, query, checkLinks) {
  const ids = entries.map(([id]) => id)
  if (!ids.length) return []
  const requests = new Set(ids.map((id) => edit.versions?.[id]))
  if (requests.size !== 1 || requests.has(undefined)) return ids
  const [request] = requests
  let event
  if (request) {
    const found = await query('byChange', { request })
    event = found?.text && JSON.parse(found.text)
    if (event?.request !== request) return ids
  } else {
    event = await legacyEvent(edit.undoSource, Object.keys(edit.changes), current.revision, query)
    if (!event) return ids
  }
  const after = new Map(event.entries.map(([id, , value]) => [id, value]))
  const inverse = compensate(event.entries, event.at)
  const stale = new Set()
  for (const id of ids) {
    if (
      !after.has(id) ||
      !same(current.items[id] ?? null, after.get(id)) ||
      !same(edit.changes[id], inverse.changes[id]) ||
      edit.times?.[id] !== inverse.times[id]
    )
      stale.add(id)
  }
  if (checkLinks) checkLinks(edit, after, new Set(ids), request, stale)
  return ids.filter((id) => stale.has(id))
}
