// Keep pagination inside the private transport. Public endpoints, history
// replay and Undo consume only complete values from one playthrough.
const paged = new Set(['current', 'anchor', 'entry', 'eventPage', 'byChange'])
const changed = Symbol('save advanced')

async function join(query, run, source, revision, part) {
  if (typeof part === 'string') return part
  const parts = []
  let position = 0
  while (typeof part !== 'string') {
    if (
      typeof part?.text !== 'string' ||
      !part.text ||
      !Number.isSafeInteger(part.next) ||
      part.next <= position ||
      parts.length >= 128
    )
      throw Error('Incomplete save data')
    parts.push(part.text)
    position = part.next
    part = await query('readMore', { run, source, revision, position })
    if (part?.advanced && (source === 'live' || source === 'versions')) throw changed
  }
  if (!part) throw Error('Incomplete save data')
  parts.push(part)
  return parts.join('')
}

async function assemble(query, name, args, value) {
  if (value === null) return null
  const { run, cursor, forward } = args
  const { revision } = value
  switch (name) {
    case 'current':
      return {
        ...value,
        items: await join(query, run, 'live', revision, value.items),
        versions: await join(query, run, 'versions', revision, value.versions),
      }
    case 'anchor':
      return { revision, items: await join(query, run, value.source, revision, value.items) }
    case 'entry':
      return join(query, run, 'event', args.revision, value)
    case 'eventPage': {
      const records = []
      for (const [i, record] of value.entries()) {
        const event = forward ? cursor + i + 1 : cursor - i
        records.push(await join(query, run, 'event', event, record))
      }
      return records
    }
    case 'byChange': {
      // A no-op receipt can point at a different request's journal entry.
      // Convex checks inline entries. Only we can check a fragmented one.
      if (typeof value.text === 'string') return value
      const text = await join(query, run, 'event', value.event.revision, value.text)
      return JSON.parse(text).request === args.request ? { ...value, text } : null
    }
  }
}

export async function readQuery(query, name, args) {
  if (!paged.has(name)) return query(name, args)
  for (let attempt = 0; attempt < 3; attempt++) {
    const value = await query(name, { ...args, paged: true })
    try {
      return await assemble(query, name, args, value)
    } catch (error) {
      // Restart the whole snapshot, including its receipt and write stamps.
      if (error !== changed) throw error
    }
  }
  throw Error('Save changed repeatedly during read')
}
