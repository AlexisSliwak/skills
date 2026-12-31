import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { verifyGame, checkMedia } from '../ops/check-catalog.mjs'
test('the active catalog matches its own planning ledger, smoke check and disclosure views', () => {
  const read = (key) => JSON.parse(readFileSync(new URL('../data/' + key + '.json', import.meta.url)))
  const game = read('guide')
  verifyGame(game, read('planning'))
  checkMedia(game, fileURLToPath(new URL('../public/', import.meta.url)))
})
