// Run in a trusted generated switchboard project. Input contains observations only.
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const { conditions, projectGuide } = await import(pathToFileURL('server/contexts.js'))
const { resolveProgress } = await import(pathToFileURL('server/progress.js'))
const { merge } = await import(pathToFileURL('server/store.js'))
const { guidance } = await import(pathToFileURL('src/guidance.js'))
const { checklist } = await import(pathToFileURL('src/planner.js'))

const game = JSON.parse(readFileSync('data/guide.json', 'utf8'))
const results = Object.create(null)
for (const [id, observations] of Object.entries(JSON.parse(readFileSync(0, 'utf8')))) {
  // Accept a snapshot or a sequence of readings and corrections.
  const updates = Array.isArray(observations) ? observations : [observations]
  const direct = updates.reduce((record, change, i) => merge(record, change, i + 1), {})
  const view = projectGuide(game, direct)
  const progress = resolveProgress(game, direct)
  if (progress.conflicts.length) throw new Error('Incompatible observations in ' + id)
  const total = checklist(view, progress.known, 'everything', direct)
  const { queue, question } = guidance(view, progress, direct, 'everything', total)
  results[id] = {
    projection: { cues: conditions(game, direct), rings: [...progress.known.keys()].sort() },
    answers: {
      play: {
        ask: question?.id ?? null,
        offer: queue.map((step) => step.id),
        complete: total.finished,
      },
    },
  }
}
process.stdout.write(JSON.stringify(results) + '\n')
