// The calibration tests remain runnable after the real catalog is installed.
// Only test code can load these fixtures. The app image never includes tests.
import { existsSync } from 'node:fs'
export function example(name) {
  const path = new URL('./fictional/' + name + '.json', import.meta.url)
  return existsSync(path) ? path : new URL('../data/' + name + '.json', import.meta.url)
}
