import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

// An absent run is the original playthrough. Upgrading never rewrites its rows.
const run = v.optional(v.string())
export default defineSchema({
  visibility: defineTable({ run, revision: v.number(), value: v.string() }).index('by_run', ['run']),
  saves: defineTable({
    run,
    revision: v.number(),
    baseline: v.number(),
    source: v.string(),
    name: v.optional(v.string()),
    mode: v.optional(v.string()),
    player: v.optional(v.string()),
    parent: v.optional(v.string()),
    parentRevision: v.optional(v.number()),
  }).index('by_run', ['run']),
  chunks: defineTable({ key: v.string(), position: v.number(), data: v.string() }).index('by_key', [
    'key',
    'position',
  ]),
  history: defineTable({
    run,
    revision: v.number(),
    time: v.number(),
    kind: v.string(),
    count: v.number(),
    first: v.string(),
    gained: v.number(),
    lost: v.number(),
    observed: v.optional(v.number()),
    size: v.optional(v.number()),
  })
    .index('by_revision', ['revision'])
    .index('by_run_revision', ['run', 'revision']),
  checkpoints: defineTable({ run, revision: v.number() }).index('by_run_revision', ['run', 'revision']),
  requests: defineTable({ request: v.string(), received: v.string(), revision: v.number() }).index(
    'by_request',
    ['request'],
  ),
})
