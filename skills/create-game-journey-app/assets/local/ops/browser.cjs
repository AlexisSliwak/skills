// Dev-only integration checks. verify-local.sh supplies a fresh Compose stack on
// a random port. Never accept the user's tracker URL or operate on its main slot.
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { test } = require('node:test')
assert.equal(process.env.JOURNEY_TEST, 'isolated', 'Run with JOURNEY_BROWSER=1 bash ops/verify-local.sh')
const base = process.env.JOURNEY_TEST_URL
assert.match(base, /^http:\/\/127\.0\.0\.1:[0-9]{5}$/)
const { engines, deviceOptions, launch } = require('./browser-engines.cjs')
const selected = engines(process.env.JOURNEY_BROWSER)
const mode = Object.keys(require('../data/guide.json').runLabels || { campaign: 'Playthrough' })[0]
const uuid = () => randomUUID().replaceAll('-', '')

module.exports = function scenario(name, run, options) {
  for (const engine of selected) register(engine, name, run, options)
}

function register(engine, name, run, { width = 390, height = 844 } = {}) {
  const title = selected.length > 1 ? name + ' [' + engine + ']' : name
  test(title, { timeout: 90000 }, async () => {
    const id = uuid()
    const browser = await launch(engine)
    const errors = []
    const url = base + '/?run=' + id
    // Two tabs share storage. Use a separate context for another device
    // so the sender can stay offline with its original queue intact.
    const newDevice = async () => {
      const events = []
      const context = await browser.newContext(deviceOptions(engine, width, height))
      // WebKit loads its native playback icons from blobs created by this origin.
      await context.route('**/*', (route) =>
        new URL(route.request().url()).origin === base ? route.continue() : route.abort(),
      )
      context.setDefaultTimeout(12000)
      const p = await context.newPage()
      p.on('pageerror', (err) => errors.push(err.message))
      p.on('request', (r) => {
        if (r.method() !== 'GET') events.push([new URL(r.url()).pathname.slice(5), r.postDataJSON()])
      })
      const btn = (name, root = p) => root.getByRole('button', { name, exact: typeof name === 'string' })
      const goto = async (extra = '') => {
        await p.goto(url + extra, { waitUntil: 'networkidle', timeout: 24000 })
        // The network can go quiet while a large guide is still being decoded.
        await p.locator('main > header, main.save-gate[role="alert"]').waitFor()
      }
      const checkWidth = async () =>
        assert.ok(
          await p.evaluate(() =>
            [document.documentElement, ...document.querySelectorAll('dialog[open] .scroll-content')].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ),
          ),
          'Unexpected horizontal overflow',
        )
      const downloadPending = async () => {
        const button = btn('Download pending changes', p.locator('.recovery-notice, main.save-gate'))
        await button.waitFor()
        const download = p.waitForEvent('download')
        await button.click()
        const file = await (await download).path()
        return JSON.parse(await require('node:fs/promises').readFile(file, 'utf8'))
      }
      const reconnect = async (bundle) => {
        const { request } = bundle.edits[0]
        const key = bundle.key + '-edit-' + request
        assert(await p.evaluate((k) => localStorage.getItem(k) !== null, key))
        const [ack] = await Promise.all([
          p.waitForResponse(
            (r) =>
              r.url().includes('/api/save?') &&
              r.request().method() === 'PATCH' &&
              r.request().postDataJSON().request === request,
          ),
          context.setOffline(false),
        ])
        assert.equal(ack.status(), 200)
        await p.waitForFunction((k) => localStorage.getItem(k) === null, key)
      }
      return { p, btn, context, events, goto, checkWidth, downloadPending, reconnect }
    }
    try {
      const primary = await newDevice()
      const { context } = primary
      const response = await context.request.post(base + '/api/runs', {
        data: { id, name: 'Fixture ' + id.slice(0, 12), player: 'Tester', mode },
      })
      assert.equal(response.status(), 200)
      const get = async (path = 'save?view=direct', run = id) => {
        // A long interaction can leave the test client's socket closed.
        // Retry one reset on fixture reads only. Keep writes single-shot.
        const res = await context.request.get(
          base + '/api/' + path + (path.includes('?') ? '&' : '?') + 'run=' + encodeURIComponent(run),
          { maxRetries: 1 },
        )
        assert.equal(res.status(), 200)
        return res.json()
      }
      const patch = async (changes, extra = {}, status = 200) => {
        const { items, versions, rules } = await get()
        const expected = {},
          stamps = {}
        for (const key in changes) {
          expected[key] = items[key]?.status ?? null
          stamps[key] = versions[key] ?? null
        }
        const r = await context.request.patch(base + '/api/save?view=direct&run=' + id, {
          data: { request: uuid(), at: Date.now(), rules, changes, expected, versions: stamps, ...extra },
        })
        assert.equal(r.status(), status)
        return r.json()
      }
      await run({ ...primary, newDevice, url, base, id, get, patch, assert })
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  })
}

module.exports(
  'A second tab choosing a different playthrough cannot redirect a reload',
  async ({ context, p, id, goto, base, assert }) => {
    await goto()
    await p.waitForFunction(
      (run) => Object.keys(localStorage).some((k) => k.endsWith('-run-' + run + '-last')),
      id,
    )
    const pref = await p.evaluate((run) => {
      const suffix = '-run-' + run + '-last'
      const key =
        Object.keys(localStorage)
          .find((k) => k.endsWith(suffix))
          .slice(0, -suffix.length) + '-active'
      localStorage.setItem(key, run)
      return key
    }, id)
    await p.goto(base + '/?tab=one#journey', { waitUntil: 'networkidle' })
    const other = await context.newPage()
    const second = uuid()
    assert.equal(
      (
        await context.request.post(base + '/api/runs', {
          data: { id: second, name: 'Other tab ' + second.slice(0, 10), player: 'Tester', mode },
        })
      ).status(),
      200,
    )
    await other.goto(base + '/?run=' + second, { waitUntil: 'networkidle' })
    await other.evaluate(([key, next]) => localStorage.setItem(key, next), [pref, second])
    const read = p.waitForRequest((r) => new URL(r.url()).pathname === '/api/save')
    await p.reload({ waitUntil: 'networkidle' })
    assert.equal(new URL((await read).url()).searchParams.get('run'), id)
    const current = new URL(p.url())
    assert.equal(current.searchParams.get('tab'), 'one')
    assert.equal(current.searchParams.get('run'), id)
    assert.equal(current.hash, '#journey')
  },
)
