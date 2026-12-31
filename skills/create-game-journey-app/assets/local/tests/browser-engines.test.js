import test from 'node:test'
import assert from 'node:assert/strict'
import { engines, deviceOptions } from '../ops/browser-engines.cjs'

test('browser verification defaults to Chromium and can cover each engine once', () => {
  assert.deepEqual(engines(), ['chromium'])
  assert.deepEqual(engines('1'), ['chromium'])
  assert.deepEqual(engines('all'), ['chromium', 'webkit', 'firefox'])
  for (const name of engines('all')) assert.deepEqual(engines(name), [name])
})

test('an invalid engine cannot silently skip a requested browser run', () => {
  for (const name of ['safari', 'Chrome', 'chromium,webkit', 'constructor', '0', '']) {
    assert.throws(() => engines(name), /JOURNEY_BROWSER/)
  }
})

test('every engine checks touch at phone widths and a regular desktop context at 768px', () => {
  for (const name of engines('all')) {
    for (const width of [320, 767, 768, 1280]) {
      const phone = width < 768
      const options = deviceOptions(name, width, 720)
      assert.deepEqual(options.viewport, { width, height: 720 })
      assert.equal(options.hasTouch, phone)
      if (name === 'firefox') assert.ok(!('isMobile' in options))
      else assert.equal(options.isMobile, phone)
    }
  }
})
