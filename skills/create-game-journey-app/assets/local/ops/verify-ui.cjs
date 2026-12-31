const scenario = require('./browser.cjs')
const data = require('../data/guide.json')
const walks = require('../data/planning.json').walkthroughs || []

// Searching every row for a status can consume the entire Undo window.
const waitForRevision = (p, revision) =>
  p
    .locator('main > .status-bar')
    .getByText('Saved · ' + revision, { exact: true })
    .waitFor()

// HTML titles and rendered text collapse runs of ASCII whitespace.
const rendered = (value) => value.replace(/[\t\n\f\r ]+/g, ' ').replace(/^ | $/g, '')

async function checkLineBreaks(root, assert) {
  const collapsed = await root
    .locator('p[dir="auto"], .finish bdi, .finish[dir="auto"]')
    .evaluateAll((nodes) =>
      nodes.some((node) => {
        if (node.children.length || !node.getClientRects().length) return false
        const lines = (s) => s.trim().split(/\r\n?|\n/).length
        return lines(node.innerText) < lines(node.textContent)
      }),
    )
  assert.equal(collapsed, false, 'Printed instructions lost a line break')
}

async function checkPrimaryAccess(p, assert) {
  const actions = p.locator('section[data-next] .next-actions .primary')
  if (!(await actions.count())) return
  const hits = await actions.evaluate((button) => {
    button.scrollIntoView({ block: 'center', behavior: 'instant' })
    const { left, right, top, bottom } = button.getBoundingClientRect()
    const inside = (x, y) => button.contains(document.elementFromPoint(x, y))
    return [
      inside((left + right) / 2, (top + bottom) / 2),
      inside(left + 6, top + 6),
      inside(right - 6, top + 6),
      inside(left + 6, bottom - 6),
      inside(right - 6, bottom - 6),
    ]
  })
  assert.deepEqual(hits, [true, true, true, true, true], 'Another panel intercepts the primary action')
}

scenario(
  'Resolving the tracker name keeps the controls under the same finger',
  async ({ p, url, id, get, events, assert, checkWidth }) => {
    const name = 'Winter expedition · Last set of cards'
    const run = { id, name, player: 'Tester', mode: Object.keys(data.runLabels || { campaign: 1 })[0] }
    const hold = Promise.withResolvers()
    await p.route(
      '**/api/runs',
      async (route) => {
        await hold.promise
        await route.fulfill({ json: [{ ...run, id: 'main', name: 'Main' }, run] })
      },
      { times: 1 },
    )
    const bar = p.locator('main > .status-bar')
    const measure = () =>
      bar.evaluate((el) =>
        [el, ...el.children].map((child) => {
          const { left, top, width, height } = child.getBoundingClientRect()
          return [left, top, width, height]
        }),
      )
    let before
    try {
      await p.goto(url, { waitUntil: 'domcontentloaded' })
      await bar.locator('.active-run').waitFor()
      assert.equal(await bar.locator('.active-run b').textContent(), 'Trackers')
      before = await measure()
    } finally {
      hold.resolve()
    }
    await p.waitForFunction((n) => document.querySelector('.active-run b')?.textContent === n, name)
    assert.deepEqual(await measure(), before)
    await checkWidth()
    assert.equal((await get()).revision, 0)
    assert.deepEqual(events, [])
  },
  { width: 511, height: 720 },
)

scenario(
  'A slow first read cannot present the previous save as current or expose a missing run',
  async ({ p, goto, assert, events }) => {
    await goto()
    const read = Promise.withResolvers()
    await p.route(
      '**/api/save?**',
      async (route) => {
        await read.promise
        await route.fulfill({ status: 404, json: { error: 'Run unavailable.' } })
      },
      { times: 1 },
    )
    const pending = p.waitForRequest((r) => r.url().includes('/api/save?') && r.method() === 'GET')
    try {
      await p.reload({ waitUntil: 'domcontentloaded' })
      await pending
      assert.equal(await p.locator('main > header').count(), 0)
      await p.getByText('Opening local journey…', { exact: true }).waitFor()
    } finally {
      read.resolve()
    }
    await p.locator('main.save-gate[role="alert"]').waitFor()
    assert.equal(await p.locator('main > header').count(), 0)
    assert.equal(events.filter(([path]) => path === 'save').length, 0)
  },
)

async function focus(p, id) {
  if ((await p.locator('.focus-menu').getAttribute('data-active')) === id) return
  await p.locator('.focus-menu > summary').click()
  await p.locator('[data-goal=' + JSON.stringify(id) + ']').click()
}

// Jumping straight to a control must not move it out from under the next press.
async function checkScrollTarget(control, assert) {
  const result = await control.evaluate(async (el) => {
    el.scrollIntoView({ block: 'center', behavior: 'instant' })
    const start = el.getBoundingClientRect()
    const x = start.left + start.width / 2
    const y = start.top + start.height / 2
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return {
      moved: Math.abs(el.getBoundingClientRect().top - start.top) > 1,
      reachable: el.contains(document.elementFromPoint(x, y)),
    }
  })
  assert.deepEqual(result, { moved: false, reachable: true }, 'Keep the original tap target after scrolling')
}

// Page width alone misses a single letter stranded below a narrow action.
async function checkListActions(p, assert) {
  const problems = await p.locator('.line-actions button').evaluateAll((buttons) => {
    const start = [window.scrollX, window.scrollY]
    const roots = [document.documentElement, document.body]
    const before = roots.map((el) => el.style.fontSize)
    const issues = new Set()
    try {
      for (const size of [16, 20, 32]) {
        for (const el of roots) el.style.fontSize = size + 'px'
        for (const button of buttons) {
          let box = button.getBoundingClientRect()
          if (!box.width && !box.height) continue
          const label = button.textContent.trim()
          const key = (label || 'Icon') + ' at ' + size + 'px'
          // A distant offscreen edge can round down by a fraction of a pixel.
          // Measure any undersized target again where the player can tap it.
          if ((box.width < 44 || box.height < 44) && (box.top >= innerHeight || box.bottom <= 0)) {
            button.scrollIntoView({ block: 'center', behavior: 'instant' })
            box = button.getBoundingClientRect()
          }
          if (box.width < 44 || box.height < 44) issues.add('Small target · ' + key)
          const row = button.closest('.check-line').getBoundingClientRect()
          if (box.left < row.left - 1 || box.right > row.right + 1) issues.add('Outside row · ' + key)
          if (!/^\S{1,7}$/u.test(label)) continue
          const text = document.createRange()
          text.selectNodeContents(button)
          if (text.getBoundingClientRect().height > 1.5 * parseFloat(getComputedStyle(button).lineHeight))
            issues.add('Split word · ' + key)
        }
      }
    } finally {
      roots.forEach((el, i) => (el.style.fontSize = before[i]))
      window.scrollTo(...start)
    }
    return [...issues]
  })
  assert.deepEqual(problems, [], 'Checklist action layout · ' + problems.join(', '))
}

// Walk the same authored observation through the mobile UI. No hypothetical
// answer may be persisted by simply displaying or reloading the question.
const ask = walks.find(
  ({ checkpoints: [before, after] }) =>
    !before.set && before.question && after.set?.[before.question] && Object.keys(after.set).length === 1,
)
if (ask)
  scenario(
    'One inspection changes the real route, survives reload and can be withdrawn',
    async ({ p, get, goto, btn, assert, checkWidth }) => {
      const { examine } = await import('../server/events.js')
      const [before, after] = ask.checkpoints
      const edit = examine(data, {}, after.set, 1)
      await goto()
      await focus(p, ask.goal)
      const panel = p.locator('[data-question=' + JSON.stringify(before.question) + ']')
      await panel.waitFor()
      await checkWidth()
      assert.equal((await get()).revision, 0)
      const select = async () => {
        const option = after.set[before.question]
        if (await panel.locator('select').count()) await panel.locator('select').selectOption(option)
        else await panel.locator('[data-answer=' + JSON.stringify(option) + ']').click()
      }
      await select()
      if (edit.needsReview) {
        await btn('Cancel', p.locator('dialog[open]')).click()
        assert.equal((await get()).revision, 0)
        await select()
        await btn('Confirm changes', p.locator('dialog[open]')).click()
      }
      await waitForRevision(p, 1)
      assert.deepEqual(Object.keys((await get()).items), [before.question])
      if (after.next) await p.locator('[data-next=' + JSON.stringify(after.next) + ']').waitFor()
      await checkWidth()
      const undo = await import('../server/events.js')
      const changes = undo.reversal(edit.entries)
      await btn('Undo', p.locator('.undo-note')).click()
      if (examine(data, edit.next, changes, 2).needsReview)
        await btn('Confirm changes', p.locator('dialog[open]')).click()
      await waitForRevision(p, 2)
      await panel.waitFor()
      assert.deepEqual((await get()).items, {})
      await select()
      if (edit.needsReview) await btn('Confirm changes', p.locator('dialog[open]')).click()
      await waitForRevision(p, 3)
      await p.reload({ waitUntil: 'networkidle' })
      assert.equal(await panel.count(), 0)
      assert.equal((await get()).items[before.question].status, after.set[before.question])
    },
    { width: 320, height: 720 },
  )

const aggregate = walks.find(
  ({ checkpoints: [before, after] }) =>
    !before.set && after.set && after.unnamed > 0 && after.verifyCredit && after.unknown?.length,
)
if (aggregate)
  scenario(
    'A proved minimum never fills in unchecked names or bills a repeat',
    async ({ p, get, goto, patch, btn, assert, checkWidth }) => {
      const { examine } = await import('../server/events.js')
      const [, step] = aggregate.checkpoints
      const edit = examine(data, {}, step.set, 1)
      await patch(step.set, { confirmed: edit.effects })
      await goto()
      await focus(p, aggregate.goal)
      const note = p.locator('.credit-note')
      await note.locator('summary').click()
      await note.getByText('What proves the count').waitFor()
      assert((await note.innerText()).includes(step.unnamed + ' unnamed'))
      for (const id of step.unknown) {
        const row = p.locator('[id=' + JSON.stringify('fact-' + id) + ']')
        assert.equal(await row.getAttribute('aria-pressed'), 'false')
      }
      const main = p.locator('[data-next]')
      const id = await main.getAttribute('data-next')
      assert.match(await main.innerText(), /CHECK YOUR RECORD/)
      assert.doesNotMatch(await main.innerText(), /\d+ min\b/)
      await checkWidth()
      await p.locator('.fieldwork > summary').click()
      await p.locator('.fieldwork-part').first().waitFor()
      await checkWidth()
      assert.equal((await get()).revision, 1)
      const match = btn('I found this entry')
      if (await match.count()) {
        const record = examine(data, edit.next, { [id]: 'done' }, 2)
        await match.click()
        if (record.needsReview) await btn('Confirm changes', p.locator('dialog[open]')).click()
        await waitForRevision(p, 2)
        const direct = (await get()).items
        assert.deepEqual(Object.keys(direct).sort(), [...Object.keys(edit.next), id].sort())
      }
    },
    { width: 320, height: 720 },
  )

scenario(
  'Changing a priority survives reload, can be undone and never changes a check',
  async ({ p, get, goto, patch, btn, assert, checkWidth }) => {
    const { testSetup } = await import('../server/catalog.js')
    const { examine } = await import('../server/events.js')
    const { projectGuide } = await import('../server/contexts.js')
    const { availability, risks } = await import('../src/planner.js')
    const { canPlan } = await import('../src/guidance.js')
    const { resolveProgress } = await import('../server/progress.js')
    const setup = testSetup(data)
    if (Object.keys(setup).length) await patch(setup, { confirmed: examine(data, {}, setup, 1).effects })
    const { items, revision } = await get()
    await goto()
    const view = projectGuide(data, items)
    const progress = resolveProgress(data, items)
    const { known } = progress
    const ids = view.steps
      .filter((s) => view.steps.length > 1 && canPlan(availability(view, known, s), items[s.id]?.status))
      .map((s) => s.id)
    const plans = p.locator('[data-plan]')
    assert.deepEqual(
      (await plans.evaluateAll((nodes) => nodes.map((el) => el.dataset.plan))).sort(),
      [...ids].sort(),
    )
    assert.equal(await btn('Trackers', p.locator('main > .status-bar')).count(), 1)
    if (!ids.length) return
    const id = ids[0]
    const edit = p.locator('[data-plan=' + JSON.stringify(id) + ']')
    const row = p.locator('[id=' + JSON.stringify('fact-' + id) + ']')
    const check = async (delta, state) => {
      await waitForRevision(p, revision + delta)
      const saved = (await get()).items
      assert.equal(saved[id]?.status, state)
      assert.deepEqual(Object.keys(saved).sort(), [...Object.keys(items), ...(state ? [id] : [])].sort())
      assert.equal(await row.getAttribute('aria-pressed'), 'false')
      assert.equal(await edit.getAttribute('data-intent'), state ?? null)
      await checkWidth()
    }
    const panel = p.getByRole('dialog', { name: 'Plan this step' })
    const exit = view.steps
      .map((s) => s.window?.until)
      .find((key) => key && ids.includes(key) && risks(view, progress, key).length)
    if (exit) {
      await p.locator('[data-plan=' + JSON.stringify(exit) + ']').click()
      const tipsOnly = risks(view, progress, exit).every((s) => s.window.advisory)
      await panel
        .locator('.warning > strong')
        .filter({ hasText: tipsOnly ? /^Suggested pause$/ : /^At risk if you continue$/ })
        .waitFor()
      await checkWidth()
      await btn('Close', panel).click()
      assert.equal((await get()).revision, revision)
    }
    const readRow = async () => {
      await edit.focus()
      const text = await row.innerText()
      assert.ok(text.trim(), 'A focused plan must show its checklist entry')
      return text
    }
    const original = await readRow()
    await edit.click()
    await btn('Make priority', panel).waitFor()
    await checkWidth()
    await btn('Close', panel).click()
    assert.equal(await readRow(), original)
    await check(0)
    await edit.click()
    await btn('Make priority', panel).click()
    await check(1, 'pin')
    await p.reload({ waitUntil: 'networkidle' })
    await check(1, 'pin')
    await p.locator('.priorities > summary').click()
    const planned = p.locator('.priorities button')
    await planned.click()
    await btn('Save for later', panel).click()
    await check(2, 'later')
    assert.equal(await p.locator('[data-next=' + JSON.stringify(id) + ']').count(), 0)
    await p.locator('.undo-note').filter({ hasText: 'Plan updated' }).waitFor()
    if (data.fixture) {
      await btn('Undo', p.locator('.undo-note')).focus()
      await p.evaluate(() => new Promise((resolve) => setTimeout(resolve, 6200)))
      assert.ok(
        await btn('Undo', p.locator('.undo-note')).evaluate((button) => button === document.activeElement),
      )
    }
    await btn('Undo', p.locator('.undo-note')).click()
    await check(3, 'pin')
    await edit.click()
    await btn('Save for later', panel).click()
    await check(4, 'later')
    await p.reload({ waitUntil: 'networkidle' })
    await check(4, 'later')
    await edit.click()
    await btn('Resume step', panel).click()
    await check(5)
    assert.equal(await readRow(), original)
    assert.equal(await p.locator('.priorities').count(), 0)
    assert.deepEqual((await get()).items, items)
  },
  { width: 320, height: 720 },
)

// Exercise the actual generated app even when the author's game has no
// hardware choices, awards, geography, upgrades, clock or exclusive branches.
scenario(
  'Only the installed game supplies goals, labels, settings and rows',
  async ({ p, get, goto, events, assert, checkWidth, btn }) => {
    await goto()
    const guide = await get('guide')
    assert.equal(await p.title(), rendered(data.title))
    if (guide.scope.kind !== 'finite') {
      const details = await p.locator('aside.scope-note[aria-label="Coverage"]').innerText()
      assert.ok(details.includes(rendered(guide.scope.detail)))
      if (guide.scope.asOf) assert.ok(details.includes(guide.scope.asOf))
    }
    assert.equal(guide.title, data.title)
    assert.equal(await p.locator('header strong').innerText(), rendered(data.title))
    await checkPrimaryAccess(p, assert)
    const pickers = Number(guide.platforms.length > 1 || !!guide.shareAwards)
    assert.equal(await p.locator('[aria-label="Game platform"]').count(), pickers)
    assert.equal(await p.locator('main > .status-bar').getByLabel('Game platform').count(), pickers)
    assert.equal(
      await p.locator('details.fork').count(),
      Number(!!(guide.settings?.length || guide.decisions?.length)),
    )
    assert.equal(await p.locator('.comparison').count(), guide.decisions?.length || 0)
    const ids = await p.locator('button[id^=fact-]').evaluateAll((nodes) => nodes.map((el) => el.id.slice(5)))
    assert.deepEqual(ids.sort(), [...guide.steps, ...guide.awards].map((s) => s.id).sort())
    await checkWidth()
    await checkScrollTarget(p.locator('.fieldwork > summary'), assert)
    await checkScrollTarget(p.locator('.check-line .row').nth(Math.floor(ids.length / 2)), assert)
    await checkLineBreaks(p, assert)
    await checkListActions(p, assert)
    // Fractional layout at large scroll offsets varies with the line wrapping.
    if (ids.length >= 1000) {
      await p.setViewportSize({ width: 390, height: 844 })
      await checkListActions(p, assert)
      await p.setViewportSize({ width: 320, height: 720 })
    }
    await p.locator('.focus-menu > summary').click()
    await checkWidth()
    await p.locator('.focus-menu > summary').click()
    if (guide.settings?.length || guide.decisions?.length) {
      await p.locator('.fork > summary').click()
      await checkWidth()
    }
    assert.equal(await p.locator('.fieldwork-part').count(), 0)
    await p.locator('.fieldwork > summary').click()
    await p.locator('.fieldwork-part').first().waitFor()
    const { projectPlan } = await import('../src/fieldwork.js')
    const forecast = projectPlan(guide, {}, await p.locator('.focus-menu').getAttribute('data-active'), [], {
      feasible: true,
    })
    const canPlan = guide.steps.length && (forecast.choices.length || forecast.candidates.length)
    assert.equal(
      await p.locator('.fieldwork').getByText('What if?', { exact: true }).count(),
      Number(!!canPlan),
    )
    await checkWidth()
    await btn('Trackers', p.locator('main > .status-bar')).click()
    await p.locator('.run-list').waitFor()
    await checkWidth()
    await p.keyboard.press('Escape')
    assert.equal(events.filter(([kind]) => kind === 'save').length, 0)
    assert.equal((await get()).revision, 0)
  },
  { width: 320, height: 720 },
)

scenario(
  'A saved version can undo just its recorded check while keeping its setup intact',
  async ({ p, btn, get, patch, goto, events, assert, checkWidth }) => {
    const { testEntry, testSetup } = await import('../server/catalog.js')
    const { examine } = await import('../server/events.js')
    const key = testEntry(data)
    const changes = { [key]: 'done', ...testSetup(data) }
    const edit = examine(data, {}, changes, 1)
    assert.equal(edit.blocked, false)
    const before = await patch(changes, { confirmed: edit.effects })
    const saved = await get('history/' + before.revision)
    const index = saved.entries.findIndex(([id]) => id === key)
    assert.ok(index >= 0)
    await goto()
    await btn('History', p.locator('main > header')).click()
    const historyQuery = p.getByLabel('Find a saved entry')
    await historyQuery.fill('private search')
    for (const [from, to] of [
      ['Guided', 'Strict'],
      ['Strict', 'Guided'],
    ]) {
      await btn('Spoilers · ' + from, p.locator('main > header')).click()
      await btn(to).click()
      await btn('Done', p.locator('dialog[open]')).click()
      assert.equal(await historyQuery.inputValue(), '', 'A search survived a change in visible names')
    }
    const version = p.getByRole('dialog', { name: 'Version ' + before.revision, exact: true })
    const open = async () => {
      await p.locator('.records-version').first().click()
      await btn('Choose entries to undo', version).click()
      const entries = version.locator('.records-version-entry')
      while (index >= (await entries.count())) await btn(/^More entries/, version).click()
      await entries.nth(index).getByRole('checkbox').check()
      await checkWidth()
      await btn('Review undo (1)', version).click()
    }
    await open()
    const prompt = p.getByRole('dialog', { name: 'Review changes' })
    await btn('Cancel', prompt).click()
    assert.equal((await get()).revision, before.revision)
    assert.equal(events.filter(([path]) => path === 'save').length, 0)
    await open()
    await btn('Confirm changes', prompt).click()
    await waitForRevision(p, before.revision + 1)
    const expected = { ...before.items }
    delete expected[key]
    assert.deepEqual((await get()).items, expected)
    assert.equal(events.filter(([path]) => path === 'save').length, 1)
    await p.reload({ waitUntil: 'networkidle' })
    assert.deepEqual((await get()).items, expected)
  },
  { width: 320, height: 720 },
)

scenario(
  'History can branch from an exact revision when the original has advanced',
  async ({ p, btn, id, get, goto, patch, assert, checkWidth }) => {
    const { testSetup, testEntry } = await import('../server/catalog.js')
    const { examine } = await import('../server/events.js')
    const key = testEntry(data)
    const record = async (changes) => {
      const edit = examine(data, (await get()).items, changes, 1)
      assert.equal(edit.blocked, false)
      return patch(changes, { confirmed: edit.effects })
    }
    // Retain the original two-platform check for the calibration game.
    // An authored game may have no platform or character concept at all.
    const first = await record(
      data.fixture ? { 'ctx-platform': data.platforms[0].id } : { ...testSetup(data), [key]: 'done' },
    )
    const latest = await record(data.fixture ? { 'ctx-platform': data.platforms[1].id } : { [key]: 'todo' })
    assert.notDeepEqual(first.items, latest.items)
    await goto()
    await btn('History', p.locator('main > header')).click()
    await btn('Find by version number').click()
    await p.getByLabel('Version number').fill(String(first.revision))
    await btn('Open version').click()
    await btn('Copy as new tracker').click()
    const types = Object.keys(data.runLabels ?? {})
    if (types.length > 1)
      assert.equal(
        await p.getByRole('combobox', { name: 'Tracker type', exact: true }).inputValue(),
        types[0],
      )
    await p.getByLabel('Tracker name', { exact: true }).fill('History copy ' + id.slice(0, 10))
    await checkWidth()
    await btn('Copy and open').click()
    await p.waitForURL((url) => url.searchParams.get('run') !== id && url.hash === '#journey')
    const branch = new URL(p.url()).searchParams.get('run')
    const cloned = await get('save?view=direct', branch)
    assert.equal(cloned.revision, 0)
    assert.deepEqual(cloned.items, first.items)
    const unchanged = await get()
    assert.equal(unchanged.revision, latest.revision)
    assert.deepEqual(unchanged.items, latest.items)
    // The copy may be on a different platform than its source. Compare each
    // row with that tracker’s own stored platform, even without an award list.
    await btn('Trackers', p.locator('main > .status-bar')).click()
    const list = p.locator('.run-list')
    await list.waitFor()
    // The basic list arrives before each tracker's platform and award summary.
    await p
      .locator('.run-hub')
      .getByText('Loading tracker details…', { exact: true })
      .waitFor({ state: 'hidden' })
    const own = list.locator('button[aria-current=true]')
    const legacy = list.getByText('Original tracker', { exact: true })
    assert.equal(await legacy.count(), 1)
    if (types.length && !types.includes('campaign'))
      assert.ok((await legacy.locator('..').locator('small').first().innerText()).includes(' · Tracker'))
    const sourceName = 'Fixture ' + id.slice(0, 12)
    // After branching, the source stays beside its copy even beyond the first 30 results.
    assert.equal(await list.locator('button b').nth(1).innerText(), sourceName)
    const query = p.locator('.run-hub').getByLabel('Find a tracker')
    await query.fill('No such tracker ' + id.slice(0, 10))
    assert.equal(await list.locator('button').count(), 1)
    await query.fill(sourceName)
    const source = list
      .locator('button:not([aria-current])')
      .filter({ has: p.getByText(sourceName, { exact: true }) })
    for (const [line, snapshot] of [
      [source, latest],
      [own, first],
    ]) {
      const key = snapshot.items['ctx-platform']?.status
      const platform =
        data.platforms?.find((item) => item.id === key) ??
        (!key && data.platforms?.length === 1 && !data.shareAwards ? data.platforms[0] : undefined)
      const detail = await line.locator('small').first().innerText()
      if (data.platforms?.length) assert.ok(detail.endsWith(platform?.label ?? 'Platform not set'), detail)
      const summary = await line.locator('small').last().innerText()
      const comparable =
        (!data.platforms?.length || platform) &&
        data.awards?.some((a) => !a.platforms || a.platforms.includes(platform?.id))
      if (comparable) assert.ok(summary.startsWith((platform?.award || 'Awards') + ' '), summary)
      else assert.match(summary, /^Version /)
    }
    await checkWidth()
  },
  { width: 360, height: 740 },
)

scenario(
  'A pending check transfers once and the first device cannot revive it after correction',
  async ({ newDevice, p, btn, goto, get, patch, events, assert, checkWidth }) => {
    const { testEntry, testSetup } = await import('../server/catalog.js')
    const { examine } = await import('../server/events.js')
    const key = testEntry(data)
    const setup = testSetup(data)
    if (Object.keys(setup).length) await patch(setup, { confirmed: examine(data, {}, setup, 1).effects })
    const baseline = await get()
    const source = await newDevice()
    await source.goto()
    const row = (page) => page.locator('[id=' + JSON.stringify('fact-' + key) + ']')
    const check = async (device) => {
      await row(device.p).click()
      const review = device.p.getByRole('dialog', { name: 'Review changes' })
      if (await review.isVisible()) await device.btn('Confirm changes', review).click()
    }
    await row(source.p).waitFor()
    await source.context.setOffline(true)
    await check(source)
    const file = await source.downloadPending()
    await source.checkWidth()
    assert.equal(file.edits.length, 1)
    const [edit] = file.edits
    assert.equal(edit.changes[key], 'done')
    assert.equal((await get()).revision, baseline.revision)
    await goto()
    const target = row(p)
    assert.equal(await target.getAttribute('aria-pressed'), 'false')
    const open = async () => {
      await btn('Trackers', p.locator('main > .status-bar')).click()
      const panel = p.locator('.recovery-panel')
      await panel.locator('input[type=file]').setInputFiles({
        name: 'transfer.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(file)),
      })
      await btn('Review pending changes', panel).click()
    }
    await open()
    const preview = p.getByRole('dialog', { name: 'Save needs review' })
    await preview.waitFor()
    await checkWidth()
    assert.equal((await get()).revision, baseline.revision)
    assert.equal(events.filter(([path]) => path === 'save').length, 0)
    await btn('Confirm changes', preview).click()
    await p
      .locator('.recovery-notice')
      .filter({ hasText: /File reviewed .* 1 saved/ })
      .waitFor()
    const applied = await get()
    assert.equal(applied.revision, baseline.revision + 1)
    assert.equal(applied.items[key].status, 'done')
    assert.equal(applied.versions[key], edit.request)
    assert.equal(applied.items[key].at, edit.times?.[key] ?? edit.at)
    assert.equal(await target.getAttribute('aria-pressed'), 'true')

    // The destination corrects the check before the original sender retries.
    await check({ p, btn })
    const revision = baseline.revision + 2
    await waitForRevision(p, revision)
    const corrected = await get()
    assert.equal(corrected.revision, revision)
    assert.deepEqual(corrected.items, baseline.items)
    const writes = events.filter(([path]) => path === 'save').length
    await open()
    await p
      .locator('.recovery-notice')
      .filter({ hasText: /File reviewed .* 0 saved .* 1 already saved/ })
      .waitFor()
    assert.equal(events.filter(([path]) => path === 'save').length, writes)
    await source.reconnect(file)
    await waitForRevision(source.p, revision)
    assert.equal(await row(source.p).getAttribute('aria-pressed'), 'false')
    assert.deepEqual(await get(), corrected)
    await checkWidth()
  },
  { width: 360, height: 760 },
)

if (data.fixture) require('./verify-example.cjs')
else {
  scenario(
    'An actual check survives disclosure, refresh and an independent reversal',
    async ({ p, btn, get, goto, assert, checkWidth, patch }) => {
      const { testEntry, testSetup } = await import('../server/catalog.js')
      const key = testEntry(data)
      const setup = testSetup(data)
      if (Object.keys(setup).length) {
        const { examine } = await import('../server/events.js')
        await patch(setup, { confirmed: examine(data, {}, setup, 1).effects })
      }
      const baseline = (await get()).revision
      await goto()
      const row = p.locator('[id=' + JSON.stringify('fact-' + key) + ']')
      const commit = async () => {
        const sent = p.waitForResponse(
          (r) => r.request().method() === 'PATCH' && r.url().includes('/api/save') && r.ok(),
        )
        await row.click()
        const review = p.getByRole('dialog', { name: 'Review changes' })
        if (await review.isVisible()) {
          await checkWidth()
          await btn('Confirm changes', review).click()
        }
        await sent
      }
      await commit()
      assert.equal((await get()).items[key].status, 'done')
      await p.reload({ waitUntil: 'networkidle' })
      assert.equal(await row.getAttribute('aria-pressed'), 'true')
      await commit()
      assert.equal((await get()).items[key], undefined)
      assert.equal((await get()).revision, baseline + 2)
      await checkWidth()
    },
    { width: 375, height: 800 },
  )
}

// Replay the same authored predictions against a disposable server and the
// visible phone UI. Only the player-facing controls choose the active goal.
for (const walk of require('../data/planning.json').walkthroughs || []) {
  scenario(
    'Journey · ' + walk.name,
    async ({ p, goto, get, patch, assert, checkWidth, btn }) => {
      const { examine } = await import('../server/events.js')
      for (const c of walk.checkpoints) {
        if (c.play) {
          const before = await get()
          const edit = examine(data, before.items, { [c.play]: 'done' }, 1)
          assert(!edit.blocked && edit.entries.length)
          const card = p.locator('section[data-next]')
          assert.equal(await card.getAttribute('data-next'), c.play)
          const complete = card.getByRole('button', { name: 'Mark done', exact: true })
          await complete.click()
          if (edit.needsReview) {
            const { reviewEffects } = await import('../server/progress.js')
            const modal = p.getByRole('dialog', { name: 'Review changes' })
            const rows = modal.locator('[data-review-effect]')
            await rows.first().waitFor()
            const actual = await rows.evaluateAll((nodes) =>
              nodes.map((el) => [el.dataset.reviewEffect, el.dataset.reviewId]),
            )
            const expected = Object.entries(reviewEffects(edit.effects)).flatMap(([kind, ids]) =>
              ids.map((id) => [kind, id]),
            )
            const canonical = (entries) => entries.map((row) => JSON.stringify(row)).sort()
            assert.deepEqual(canonical(actual), canonical(expected))
            assert.equal(
              await btn('Cancel', modal).evaluate((el) => {
                const text = document.createRange()
                text.selectNodeContents(el)
                return text.getClientRects().length
              }),
              1,
              'Keep Cancel on one line',
            )
            await checkWidth()
            await btn('Cancel', modal).click()
            assert.equal((await get()).revision, before.revision)
            await complete.click()
            await btn('Confirm changes', modal).click()
          }
          await waitForRevision(p, before.revision + 1)
          const after = await get()
          assert.equal(after.revision, before.revision + 1)
          assert.equal(after.items[c.play]?.status, 'done')
          for (const id of edit.effects.gained)
            assert(!after.items[id]?.status || after.items[id].status !== 'done')
        } else if (c.set) {
          const before = await get()
          const edit = examine(data, before.items, c.set, 1)
          assert.equal(edit.blocked, c.blocked ?? false)
          if (
            edit.effects.order?.length &&
            !edit.blocked &&
            Object.keys(c.set).length === 1 &&
            Object.values(c.set)[0] === 'done'
          ) {
            await goto()
            const key = Object.keys(c.set)[0]
            await p.locator('[id=' + JSON.stringify('fact-' + key) + ']').click()
            const modal = p.getByRole('dialog', { name: 'Review changes' })
            await modal.getByText('Verify the order before continuing', { exact: true }).waitFor()
            const row = data.steps.find((s) => s.id === key)
            if (row?.safe?.display === 'protected' && !row.adapt && row.safe.title !== row.title)
              assert(
                !(await modal.innerText()).includes(row.title),
                'Unrevealed event leaked into order review',
              )
            await checkWidth()
            await btn('Cancel', modal).click()
            assert.deepEqual((await get()).items, before.items)
          }
          await patch(c.set, { confirmed: edit.effects }, c.blocked ? 409 : 200)
          if (c.blocked) assert.deepEqual((await get()).items, before.items)
        }
        await goto()
        const menu = p.locator('.focus-menu')
        if ((await menu.getAttribute('data-active')) !== walk.goal) {
          await menu.locator(':scope > summary').click()
          const choice = menu.locator('[data-goal=' + JSON.stringify(walk.goal) + ']')
          await choice.click()
          assert.equal(await menu.getAttribute('data-active'), walk.goal)
        }
        await checkPrimaryAccess(p, assert)
        if (c.count && !c.pending) {
          if (c.count[1]) assert.ok((await menu.innerText()).includes(c.count.join(' / ')))
          else {
            assert.match(await menu.innerText(), /No applicable checks/)
            assert.doesNotMatch(
              await p.locator('main').innerText(),
              /\b0\s*\/\s*0\b|\b0 left\b|Goal complete/,
            )
            assert.equal(await menu.locator('progress').count(), 0)
          }
        }
        if (c.accessCounts) {
          const { items } = await get()
          const active = require('../server/contexts.js').projectGuide(data, items)
          const { guide } = require('../src/spoilers.js').protectCatalog(
            active,
            items,
            (await get('visibility')).value,
          )
          for (const [id, expected] of Object.entries(c.accessCounts)) {
            const row = factFor(p, id)
            const badge = row.locator('.access-progress')
            const hidden = guide.steps.find((step) => step.id === id).covered
            if (!expected || hidden || (await row.getAttribute('aria-pressed')) === 'true')
              assert.equal(await badge.count(), 0)
            else
              assert.equal(
                await badge.innerText(),
                expected.confirmed + ' confirmed · ' + expected.minimum + ' required',
              )
          }
        }
        if (c.next && c.minutes?.[c.next] && !data.travelMinutes && !c.verifyCredit) {
          const seconds = c.minutes[c.next] * 60
          if (Number.isInteger(seconds) && seconds % 60) {
            const prefix = seconds >= 60 ? Math.floor(seconds / 60) + ' min ' : ''
            const expected = 'Typically ' + prefix + (seconds % 60) + ' sec'
            assert.ok((await p.locator('section[data-next] .why-now').innerText()).includes(expected))
          }
        }
        if ('next' in c)
          assert.equal(
            await p.locator('section[data-next]').evaluateAll((els) => els[0]?.dataset.next ?? null),
            c.next,
          )
        if ('toward' in c) {
          const link = p.locator('section[data-next] .why-now a')
          assert.equal(await link.count(), c.toward ? 1 : 0)
          if (c.toward) {
            const before = await get()
            assert.equal(await link.getAttribute('href'), '#fact-' + c.toward)
            await link.click()
            await p.waitForFunction((id) => document.activeElement.id === 'fact-' + id, c.toward)
            assert.equal((await get()).revision, before.revision)
          }
        }
        if ('order' in c) {
          const hint = p.locator('[data-order]')
          assert.equal(await hint.count(), c.order ? 1 : 0)
          if (c.order) {
            assert.equal(await hint.getAttribute('data-order'), c.order.id)
            assert.equal(await hint.getAttribute('data-status'), c.order.status)
          }
        }
        if (c.decision) {
          await btn('Compare options').click()
          const d = data.decisions.find((d) => d.id === c.decision)
          assert.equal(await p.locator('.comparison:focus').getAttribute('id'), 'choice:' + (d.panel ?? d.id))
          await p.locator('.fork > summary').click()
        }
        for (const k of ['known', 'unknown'])
          for (const id of c[k] || []) {
            const row = p.locator('[id=' + JSON.stringify('fact-' + id) + ']')
            assert.equal(await row.getAttribute('aria-pressed'), String(k === 'known'))
          }
        await checkWidth()
      }
    },
    walk.checkpoints.some((c) => c.play) ? { width: 320, height: 720 } : undefined,
  )
}

if (data.decisions?.length > 1)
  scenario(
    'A single comparison reveal persists independently of the other panels',
    async ({ p, goto, btn, get, events, checkWidth, assert }) => {
      await goto()
      await btn(/Spoilers ·/, p.locator('main > header')).click()
      await btn('Strict', p.locator('dialog[open]')).click()
      await p.keyboard.press('Escape')
      await p.locator('.fork > summary').click()
      const panels = p.locator('.comparison')
      const first = data.decisions[0]
      const key = 'choice:' + (first.panel ?? first.id)
      const reveal = p.waitForResponse(
        (r) =>
          r.url().includes('/api/visibility') &&
          r.request().method() === 'PATCH' &&
          r.ok() &&
          r.request().postDataJSON()?.value?.shown?.includes(key),
      )
      await btn('Show decision details', panels.first()).click()
      await reveal
      await p.reload({ waitUntil: 'networkidle' })
      await p.locator('.fork > summary').click()
      await btn('Hide decision details', panels.first()).waitFor()
      assert.equal(await btn('Show decision details').count(), data.decisions.length - 1)
      assert.equal(events.filter(([kind]) => kind === 'save').length, 0)
      assert.equal((await get()).revision, 0)
      await checkWidth()
    },
    { width: 340, height: 760 },
  )

const rows = [...data.steps, ...(data.awards || [])]
const factFor = (p, id) => p.locator('[id=' + JSON.stringify('fact-' + id) + ']')
const fresh = require('../server/contexts.js').projectGuide(data, {})
const initialCheck = (changes) => require('../server/events.js').examine(data, {}, changes, 1)

// A current play condition does not identify a permanent mark already on a card.
const oldMark = fresh.steps.find(
  (s) =>
    !s.outside &&
    s.safe?.display === 'open' &&
    s.unresolved?.length === 1 &&
    s.unresolved[0] === 'hold' &&
    !initialCheck({ [s.id]: 'done' }).blocked,
)
if (oldMark)
  scenario(
    'An unknown current condition leaves the past check available without recommending the action',
    async ({ p, btn, assert, get, goto, checkWidth }) => {
      await goto()
      const mark = factFor(p, oldMark.id)
      assert.equal(await mark.isEnabled(), true)
      assert.equal(await p.locator('[data-next=' + JSON.stringify(oldMark.id) + ']').count(), 0)
      await mark.click()
      if (initialCheck({ [oldMark.id]: 'done' }).needsReview)
        await btn('Confirm changes', p.locator('dialog[open]')).click()
      await waitForRevision(p, 1)
      assert.equal((await get()).items[oldMark.id].status, 'done')
      await checkWidth()
      await btn('Undo', p.locator('.undo-note')).click()
      await waitForRevision(p, 2)
      assert.deepEqual((await get()).items, {})
    },
    { width: 320, height: 700 },
  )

if (
  rows.length === 1 &&
  data.steps.length &&
  rows[0].safe?.display === 'open' &&
  !data.platforms?.length &&
  !data.goals?.length &&
  !data.settings?.length &&
  !data.decisions?.length &&
  walks.some(({ checkpoints }) => checkpoints[1]?.play === rows[0].id && !checkpoints[0].set)
)
  scenario(
    'A single-action guide keeps keyboard focus through completion, Undo and goal review',
    async ({ p, btn, goto, get, assert, checkWidth }) => {
      await goto()
      const card = p.locator('section[data-next]')
      const action = btn('Mark done', card)
      await checkPrimaryAccess(p, assert)
      const body = card.getByText(rows[0].description, { exact: true })
      assert.equal(await body.getAttribute('dir'), 'auto')
      if (/^[\p{Script=Arabic}\p{Script=Hebrew}]/u.test(rows[0].description)) {
        assert.equal(await body.evaluate((node) => getComputedStyle(node).direction), 'rtl')
      }
      await action.focus()
      await p.keyboard.press('Enter')
      await waitForRevision(p, 1)
      await p.locator('.route-status:focus').waitFor()
      await btn('Undo', p.locator('.undo-note')).focus()
      await p.keyboard.press('Enter')
      await waitForRevision(p, 2)
      await card.locator('.primary:focus').waitFor()
      assert.deepEqual((await get()).items, {})
      await p.keyboard.press('Enter')
      await waitForRevision(p, 3)
      await p.locator('.fieldwork > summary').click()
      await p.locator('.fieldwork-status.reached').waitFor()
      assert.equal(await p.getByText('What if?', { exact: true }).count(), 0)
      assert.doesNotMatch(await p.locator('.fieldwork').innerText(), /Cleanup · 0 left/)
      await btn('Review goal checks').click()
      await p.locator('.focus-menu[open] > summary:focus').waitFor()
      await checkWidth()
      assert.equal((await get()).revision, 3)
    },
    { width: 320, height: 720 },
  )

function repeatedNames() {
  const names = new Map()
  for (const row of fresh.steps) {
    if (row.outside || row.safe?.display !== 'open' || !row.safe.finish || row.adapt?.title) continue
    const first = names.get(row.title)
    if (first) {
      const changes = { [first.id]: 'done', [row.id]: 'done' }
      const edit = initialCheck(changes)
      if (!edit.blocked && edit.entries.length === 2) return { first, second: row, changes, edit }
    }
    names.set(row.title, row)
  }
}
const pair = repeatedNames()
if (pair)
  scenario(
    'A duplicate title can be corrected using its list number and visible completion cue',
    async ({ p, btn, patch, get, goto, assert, checkWidth }) => {
      const { first, second, changes, edit } = pair
      const before = await patch(changes, { confirmed: edit.effects })
      await goto()
      await btn('Spoilers · Guided', p.locator('main > header')).click()
      await p.getByRole('switch', { name: 'Hide spoilers' }).click()
      await btn('Done', p.locator('dialog[open]')).click()
      await btn('Find in guide', p.locator('main > header')).click()
      const lookup = p.locator('.lookup')
      await lookup.getByRole('combobox').fill(first.safe.finish)
      await lookup
        .getByRole('option')
        .filter({ hasText: rendered(first.safe.finish) })
        .first()
        .waitFor()
      await p.keyboard.press('Escape')
      await btn('History', p.locator('main > header')).click()
      await p.getByLabel('Find a saved entry').fill(first.title)
      const results = p.locator('.entry-result span')
      await results.nth(1).waitFor()
      assert.equal(new Set(await results.allInnerTexts()).size, 2)
      await p.locator('.records-version').first().click()
      await btn('Choose entries to undo').click()
      // One completion cue may be a prefix of the other.
      const name = [first.title, '#' + (fresh.steps.indexOf(first) + 1), first.safe.finish].join(' · ')
      await p.getByRole('checkbox', { name, exact: true }).check()
      await checkWidth()
      await btn('Review undo (1)').click()
      await btn('Confirm changes', p.locator('dialog[open]')).click()
      await waitForRevision(p, 2)
      const after = await get()
      assert.equal(after.items[first.id], undefined)
      assert.equal(after.items[second.id].status, 'done')
      assert.deepEqual(after.items[second.id], before.items[second.id])
      assert.equal(after.versions[second.id], before.versions[second.id])
    },
    { width: 320, height: 700 },
  )

// When a simple, independently checkable implication exists, prove that
// correcting its source preserves a player's later personal observation.
function supportedEntry() {
  const { testSetup } = require('../server/catalog.js')
  const { projectGuide } = require('../server/contexts.js')
  const { examine } = require('../server/events.js')
  const { resolveProgress } = require('../server/progress.js')
  const setup = testSetup(data)
  for (const rule of data.rules || []) {
    if (rule.from?.length !== 1) continue
    const source = rule.from[0]
    const id = rule.target
    if (source === id || !rows.some((row) => row.id === source)) continue
    const changes = { ...setup, [source]: 'done' }
    const { next, blocked } = examine(data, {}, changes, 1)
    const progress = !blocked && resolveProgress(data, next)
    if (!progress || !progress.proofs[id]) continue
    const guide = projectGuide(data, next)
    const target = [...guide.steps, ...guide.awards].find((row) => row.id === id)
    if (
      !target?.safe?.finish ||
      !require('../src/planner.js').canRecordEvidence(guide, progress.known, target)
    )
      continue
    const own = examine(data, next, { [id]: 'done' }, 2)
    if (!own.blocked && own.entries.length) return { id, source, changes }
  }
}
const implied = supportedEntry()
if (implied)
  scenario(
    'A personal check can outlive the record that originally proved it',
    async ({ p, goto, patch, get, btn, assert, checkWidth }) => {
      const { examine } = await import('../server/events.js')
      const { id, source, changes } = implied
      await patch(changes, { confirmed: examine(data, {}, changes).effects })
      const before = await get()
      assert.equal(before.items[id], undefined)
      await goto()
      const row = p.locator('[id=' + JSON.stringify('fact-' + id) + ']')
      assert.equal(await row.getAttribute('aria-pressed'), 'true')
      await row.click()
      const record = btn('Record my own check')
      await record.waitFor()
      await checkWidth()
      await record.tap()
      if (examine(data, before.items, { [id]: 'done' }).needsReview)
        await btn('Confirm changes', p.locator('dialog[open]')).click()
      await waitForRevision(p, before.revision + 1)
      const saved = await get()
      assert.equal(saved.items[id].status, 'done')
      const undo = { [source]: 'todo' }
      await patch(undo, { confirmed: examine(data, saved.items, undo).effects })
      await p.reload({ waitUntil: 'networkidle' })
      const corrected = await get()
      assert.deepEqual(corrected.items[id], saved.items[id])
      assert.equal(corrected.versions[id], saved.versions[id])
      assert.equal(corrected.items[source], undefined)
      assert.equal(await row.getAttribute('aria-pressed'), 'true')
    },
    { width: 320, height: 720 },
  )
const emptyEdition = data.platforms?.find(
  (edition) => rows.length && rows.every((row) => row.platforms && !row.platforms.includes(edition.id)),
)
if (emptyEdition)
  scenario(
    'An edition without checks shows its actual scope and hides empty goals and award comparisons',
    async ({ p, get, goto, patch, btn, events, checkWidth, assert }) => {
      const { examine } = await import('../server/events.js')
      const changes = { 'ctx-platform': emptyEdition.id }
      const edit = examine(data, {}, changes, 1)
      assert.equal(edit.blocked, false)
      await patch(changes, { confirmed: edit.effects })
      await goto()
      await p.getByText('No listed checks apply under these rules', { exact: true }).waitFor()
      assert.doesNotMatch(await p.locator('main').innerText(), /\b0\s*\/\s*0\b|\b0 left\b|Goal complete/)
      assert.equal(await p.locator('.focus-menu progress, .fieldwork, section[data-next]').count(), 0)
      await btn('Trackers', p.locator('main > .status-bar')).click()
      const current = p.locator('.run-list button[aria-current=true]')
      await current.waitFor()
      await p
        .locator('.run-hub')
        .getByText('Loading tracker details…', { exact: true })
        .waitFor({ state: 'hidden' })
      assert.match(await current.locator('small').last().innerText(), /^Version /)
      assert.doesNotMatch(await p.getByRole('dialog').innerText(), /0 across \d+ tracker/)
      await checkWidth()
      assert.equal(events.filter(([name]) => name === 'save').length, 0)
      assert.equal((await get()).revision, 1)
    },
    { width: 320, height: 690 },
  )
const aided = rows.find(
  (r) => r.help?.length >= 2 && r.safe?.display === 'protected' && !r.platforms && !r.adapt && !r.outside,
)
if (aided)
  scenario(
    'A nudge opens without the answer, gallery or entry. Only this hint survives reload.',
    async ({ p, goto, btn, get, events, assert, checkWidth }) => {
      const { helpKey } = await import('../server/visibility.js')
      const key = helpKey(aided.id, aided.help[0])
      const open = async () => {
        const row = p.locator('[id=' + JSON.stringify('fact-' + aided.id) + ']')
        await btn(/^Help · /, row.locator('..')).click()
        await p.locator('dialog[open] .step-help .help-card').first().waitFor()
      }
      const commit = (contains) =>
        p.waitForResponse(
          (r) =>
            r.url().includes('/api/visibility') &&
            r.request().method() === 'PATCH' &&
            r.ok() &&
            (r.request().postDataJSON().value.shown ?? []).includes(key) === contains,
        )
      const panel = p.locator('dialog[open]')
      const hidden = async (visible = false) => {
        assert.equal(await panel.locator('.help-card ol').count(), Number(visible))
        assert.equal(await panel.locator('img,video').count(), 0)
        assert.equal(await panel.locator('.help-card').nth(1).locator('li').count(), 0)
        assert.equal(
          await panel.locator('.help-card button').first().getAttribute('aria-expanded'),
          String(visible),
        )
        await checkWidth()
      }
      await goto()
      await open()
      await hidden()
      const saved = commit(true)
      await panel.locator('.help-card button').first().click()
      await saved
      await hidden(true)
      await p.reload({ waitUntil: 'networkidle' })
      await open()
      await hidden(true)
      await btn('Close', panel).click()
      await btn(/Spoilers ·/, p.locator('main > header')).click()
      const cleared = commit(false)
      await btn('Hide all again', panel).click()
      await cleared
      await btn('Done', panel).click()
      await p.reload({ waitUntil: 'networkidle' })
      await open()
      await hidden()
      assert.equal(events.filter(([name]) => name === 'save').length, 0)
      assert.equal((await get()).revision, 0)
    },
    { width: 320, height: 720 },
  )

const safeMovie = rows.find(
  (r) =>
    r.safe?.display === 'open' &&
    !r.platforms &&
    !r.adapt &&
    !r.outside &&
    r.media?.some((m) => m.kind === 'video' && m.safe),
)
const hiddenImage = rows.find(
  (r) =>
    r.safe?.display === 'protected' &&
    !r.platforms &&
    !r.adapt &&
    !r.outside &&
    r.media?.some((m) => m.kind === 'image' && !m.safe && !m.src.endsWith('.gif')),
)
if (safeMovie)
  scenario(
    'A local demonstration plays only on request',
    async ({ p, btn, goto, get, checkWidth, assert, events }) => {
      const subject = safeMovie.media.find((m) => m.kind === 'video' && m.safe)
      const requests = []
      p.on('request', (request) => {
        if (new URL(request.url()).pathname === subject.src) requests.push(request.method())
      })
      await goto()
      const open = btn(/^Details · /, factFor(p, safeMovie.id).locator('..'))
      await open.click()
      const figure = p.locator('dialog[open] figure[data-media=' + JSON.stringify(subject.src) + ']')
      const movie = figure.locator('video')
      const paused = async () => {
        await movie.waitFor()
        assert.equal(await movie.getAttribute('src'), subject.src)
        assert.equal(await movie.getAttribute('aria-label'), subject.alt)
        assert.ok(await movie.evaluate((v) => v.paused && !v.autoplay && v.preload === 'none'))
      }
      const play = btn(/^Play video · /, figure)
      await play.waitFor()
      if (subject.transcript) {
        await btn(/^Read steps/, figure).click()
        assert.deepEqual(await figure.locator('ol li').allTextContents(), subject.transcript)
      }
      assert.equal(await movie.count(), 0)
      assert.deepEqual(requests, [], 'Reading the steps must not fetch the clip')
      await p.route('**' + subject.src, (route) => route.fulfill({ status: 503 }), { times: 1 })
      await play.press('Enter')
      const retry = btn('Retry media', figure)
      await retry.waitFor()
      assert.equal(await figure.getByRole('status').textContent(), 'Media unavailable · ' + subject.alt)
      assert.ok(await retry.evaluate((el) => el === document.activeElement), 'Keep focus on Retry media')
      if (subject.transcript)
        assert.deepEqual(await figure.locator('ol li').allTextContents(), subject.transcript)
      await checkWidth()
      await p.keyboard.press('Enter')
      await paused()
      assert.ok(await movie.evaluate((el) => el === document.activeElement), 'Return focus to the video')
      if (subject.transcript) {
        await btn(/^Hide steps/, figure).click()
        assert.equal(await figure.locator('ol').count(), 0)
      }
      const decoded = await movie.evaluate(async (v) => {
        v.muted = true
        await v.play()
        v.pause()
        return v.videoWidth > 0 && v.videoHeight > 0
      })
      assert.equal(decoded, true)
      assert.ok(requests.length >= 2, 'Playback should request the unavailable file again after retry')
      await btn('Close', p.locator('dialog[open]')).click()
      await open.click()
      await play.waitFor()
      assert.equal(await movie.count(), 0)
      assert.equal(await figure.locator('ol').count(), 0)
      await play.tap()
      await p.waitForFunction(
        (src) =>
          Array.from(document.querySelectorAll('dialog[open] video')).some(
            (el) => el.getAttribute('src') === src && el.currentTime > 0 && el.videoWidth > 0,
          ),
        subject.src,
      )
      await checkWidth()
      assert.equal((await get()).revision, 0)
      assert.deepEqual(events, [])
    },
    { width: 340, height: 780 },
  )

if (hiddenImage)
  scenario(
    'A protected still is absent until disclosed, survives reload and can be hidden without a progress edit',
    async ({ p, goto, btn, assert, get, checkWidth }) => {
      const subject = hiddenImage.media.find((m) => m.kind === 'image' && !m.safe && !m.src.endsWith('.gif'))
      const seen = []
      p.on('request', (r) => {
        if (new URL(r.url()).pathname === subject.src) seen.push(subject.src)
      })
      const open = async () => {
        const row = p.locator('[id=' + JSON.stringify('fact-' + hiddenImage.id) + ']')
        await row
          .locator('..')
          .getByRole('button', { name: /^Reveal / })
          .click()
      }
      const toggle = async (visible) => {
        const result = p.waitForResponse(
          (r) => r.url().includes('/api/visibility') && r.request().method() === 'PATCH' && r.ok(),
        )
        await btn(visible ? 'Reveal protected media' : 'Hide protected media').click()
        await result
      }
      const image = p.locator('dialog[open] img')
      await goto()
      await open()
      assert.deepEqual(seen, [])
      assert.equal(await p.locator('img[src=' + JSON.stringify(subject.src) + ']').count(), 0)
      await p.route('**' + subject.src, (route) => route.fulfill({ status: 503 }), { times: 1 })
      await toggle(true)
      const gallery = p.locator('dialog[open] .media-gallery')
      await gallery.evaluate((el) => {
        el.scrollIntoView({ block: 'center' })
      })
      const retry = btn('Retry media', gallery)
      await retry.waitFor()
      assert.ok((await gallery.innerText()).includes(subject.alt))
      await checkWidth()
      assert.equal((await get()).revision, 0)
      await retry.click()
      await image.first().waitFor()
      const target = p.locator('img[src=' + JSON.stringify(subject.src) + ']').first()
      await target.evaluate((img) => img.decode())
      assert.ok(seen.length >= 2)
      assert.equal(await target.getAttribute('alt'), subject.alt)
      await checkWidth()
      await p.reload({ waitUntil: 'networkidle' })
      await open()
      await target.waitFor()
      await toggle(false)
      assert.equal(await target.count(), 0)
      assert.equal((await get()).revision, 0)
    },
    { width: 320, height: 720 },
  )

scenario(
  'Find a visible checklist entry, inspect it and return without changing progress',
  async ({ p, btn, goto, get, assert, events, checkWidth }) => {
    await goto()
    const trigger = btn('Find in guide', p.locator('main > header'))
    const before = await get()
    const visibility = await get('visibility')
    const count = await p.locator('.check-line .row').count()
    if (count < 2) {
      assert.equal(await trigger.count(), 0)
      return
    }
    await trigger.click()
    const dialog = p.getByRole('dialog', { name: 'Find in guide' })
    const query = dialog.getByRole('combobox')
    const results = dialog.getByRole('option')
    await query.waitFor()
    assert.equal(await query.evaluate((el) => el === document.activeElement), true)
    assert.equal(await results.count(), Math.min(count, 16))
    await checkWidth()
    const mark = async () => query.getAttribute('aria-activedescendant')
    const first = await mark()
    await query.press('PageDown')
    assert.equal(await mark(), await results.nth(Math.min(count - 1, 8)).getAttribute('id'))
    await query.press('PageUp')
    assert.equal(await mark(), first)
    await query.press('ArrowDown')
    assert.notEqual(await mark(), first)
    const projected = require('../src/spoilers.js').protectCatalog(fresh, {}, visibility.value).guide
    if (count > 16) {
      await btn(/^Show more/, dialog).click()
      assert.equal(await results.count(), Math.min(32, count))
      assert.equal(await mark(), await results.nth(16).getAttribute('id'))

      // Go well beyond the first screen and return to the same result.
      await query.fill('#' + count)
      await query.press('Enter')
      const last = p.locator('.check-line.lookup-hit')
      await last.waitFor()
      const finalEntry = [...projected.steps, ...projected.awards].at(-1)
      assert.equal(await last.locator('.row').getAttribute('id'), 'fact-' + finalEntry.id)
      await last.locator('.row').evaluate(async (button) => {
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const box = button.getBoundingClientRect()
        if (box.bottom <= 0 || box.top >= innerHeight) throw new Error('Lookup left the entry offscreen')
      })
      await btn('← Back to results', last).click()
      assert.equal(await query.inputValue(), '#' + count)
    }
    await query.fill('unmatched_probe_795432109')
    await dialog.getByText('No matches here').waitFor()
    assert.equal(await results.count(), 0)
    await btn('Reset search', dialog).click()
    await query.fill('#2')
    const numbered = [...projected.steps, ...projected.awards].filter(
      (row, i) => i === 1 || row.title.normalize('NFKC').trim() === '#2',
    ).length
    assert.equal(await results.count(), Math.min(numbered, 16))
    assert.equal(await mark(), 'lookup-2')
    const label = await results.first().locator('strong').innerText()
    await query.press('Enter')
    const row = p.locator('.check-line.lookup-hit')
    await row.waitFor()
    assert.ok((await row.innerText()).includes(label))
    assert.ok(await row.evaluate((el) => el === document.activeElement))
    await checkWidth()
    await btn('← Back to results', row).click()
    assert.equal(await query.inputValue(), '#2')
    await btn(/^Done\b/, dialog).click()
    await btn(/^All\b/, dialog).click()
    assert.equal(await results.count(), Math.min(numbered, 16))
    await btn('Clear', dialog).click()
    const sibling = await results.nth(1).locator('strong').innerText()
    await query.press('Enter')
    const neighbors = row.getByRole('group', { name: 'Browse matches' })
    assert.ok(await btn('Previous', neighbors).isDisabled())
    await btn('Next', neighbors).click()
    await neighbors.getByText('2 of ' + count, { exact: true }).waitFor()
    assert.ok((await row.innerText()).includes(sibling))
    assert.ok(await row.evaluate((el) => el === document.activeElement))
    await btn('← Back to results', row).click()
    assert.equal(await mark(), await results.nth(1).getAttribute('id'))
    await checkWidth()
    await query.press('Escape')
    await dialog.waitFor({ state: 'hidden' })
    await btn('Dismiss', row).click()
    await p.keyboard.press('/')
    await query.waitFor()
    assert.equal(await query.inputValue(), '')
    for (const width of [320, 390, 430, 920]) {
      await p.setViewportSize({ width, height: 720 })
      const sizes = await dialog.locator('.lookup-filters button').evaluateAll((buttons) =>
        buttons.map((button) => ({
          top: button.offsetTop,
          height: button.offsetHeight,
          fits: button.scrollWidth <= button.clientWidth,
        })),
      )
      const rows = new Set(sizes.map(({ top }) => top))
      assert.equal(sizes.length, 4)
      assert.ok(
        sizes.every(({ height, fits }) => height >= 44 && fits),
        'Readable filters at ' + width,
      )
      assert.deepEqual(
        [...rows].map((top) => sizes.filter((item) => item.top === top).length),
        width === 920 ? [4] : [2, 2],
        'Balanced filter buttons at ' + width,
      )
      await checkWidth()
    }
    await query.fill('#1')
    for (const [width, height, font] of [
      [320, 480, 32],
      [320, 300, 32],
      [568, 192, 16],
    ]) {
      await p.setViewportSize({ width, height })
      const hit = await results.first().evaluate((el, size) => {
        const roots = [document.body, document.documentElement]
        const old = roots.map((root) => root.style.fontSize)
        try {
          for (const root of roots) root.style.fontSize = size + 'px'
          const box = el.getBoundingClientRect()
          const x = box.left + box.width / 2
          let pixels = 0
          for (let y = 0; y < innerHeight; y++) {
            if (el.contains(document.elementFromPoint(x, y))) pixels++
          }
          return pixels
        } finally {
          roots.forEach((root, i) => {
            root.style.fontSize = old[i]
          })
        }
      }, font)
      assert.ok(hit >= 44, 'First result has only ' + hit + ' tappable pixels at ' + width + '×' + height)
    }
    await btn('Close', dialog).click()
    assert.equal(events.filter(([name]) => name === 'save').length, 0)
    assert.deepEqual(await get(), before)
    assert.deepEqual(await get('visibility'), visibility)
  },
  { width: 320, height: 690 },
)

if (
  rows.length > 1 &&
  rows.some((r) => r.safe?.display === 'protected' && !r.adapt && !r.platforms && !r.outside)
)
  scenario(
    'Hiding a kept entry on another device also clears its open lookup and one-time details',
    async ({ p, context, base, id, get, goto, btn, assert, checkWidth }) => {
      const i = rows.findIndex(
        (r) => r.safe?.display === 'protected' && !r.adapt && !r.platforms && !r.outside,
      )
      const source = rows[i]
      const change = async (kept) => {
        const current = await get('visibility')
        const response = await context.request.patch(base + '/api/visibility?run=' + id, {
          data: { base: current.revision, value: { mode: 'strict', kept } },
        })
        assert.equal(response.status(), 200)
        await p.evaluate(() => window.dispatchEvent(new Event('focus')))
      }
      await change([source.id])
      await goto()
      const target = p.locator('[id=' + JSON.stringify('fact-' + source.id) + ']').locator('..')
      const details = btn(/^Details ·/, target)
      await details.click()
      const peek = p.getByRole('dialog', { name: source.title, exact: true })
      await peek.waitFor()
      await change([])
      await peek.waitFor({ state: 'hidden' })
      await change([source.id])
      await details.waitFor()
      assert.equal(await peek.count(), 0)
      await btn('Find in guide', p.locator('main > header')).click()
      const dialog = p.locator('.lookup')
      const query = dialog.getByRole('combobox')
      await query.fill(source.title)
      const results = dialog.getByRole('option')
      assert.ok(await results.count())
      await change([])
      await p.waitForFunction(() => document.querySelector('.lookup input')?.value === '')
      await query.fill('#' + (i + 1))
      const row = results.first()
      assert.equal(
        await row.locator('strong').innerText(),
        (i < data.steps.length ? 'Step ' : 'Award ') +
          String(i < data.steps.length ? i + 1 : i - data.steps.length + 1).padStart(2, '0'),
      )
      await checkWidth()
      assert.equal((await get()).revision, 0)
    },
    { width: 360, height: 780 },
  )

// Some guides share a screen with other players. A check can be public
// even when its name requires a separate, revocable reveal.
const sealed = rows.find(
  (r) => r.safe?.explicitReveal && r.safe.title && r.safe.finish && !r.platforms && !r.adapt && !r.outside,
)
if (sealed)
  scenario(
    'A sealed name stays hidden after a personal check and leaves History when hidden again',
    async ({ p, btn, goto, get, patch, assert, events, checkWidth }) => {
      const { testSetup } = await import('../server/catalog.js')
      const { examine } = await import('../server/events.js')
      const changes = { ...testSetup(data), [sealed.id]: 'done' }
      const edit = examine(data, {}, changes, 1)
      assert.equal(edit.blocked, false)
      await patch(changes, { confirmed: edit.effects })
      const before = await get()
      await goto()
      const fact = p.locator('[id=' + JSON.stringify('fact-' + sealed.id) + ']')
      assert.equal(await fact.getAttribute('aria-pressed'), 'true')
      const line = fact.locator('..')
      await btn(/^Reveal /, line).click()
      await btn('Keep visible', p.locator('dialog[open]')).click()
      await btn(/^Details · /, line).waitFor()
      await btn('History', p.locator('main > header')).click()
      const query = p.getByLabel('Find a saved entry')
      await query.fill(sealed.title)
      const match = p.locator('.entry-result').filter({ hasText: rendered(sealed.title) })
      await match.first().waitFor()
      await btn('Spoilers · Guided', p.locator('main > header')).click()
      await btn('Hide all again', p.locator('dialog[open]')).click()
      await btn('Done', p.locator('dialog[open]')).click()
      assert.equal(await query.inputValue(), '')
      assert.equal(await match.count(), 0)
      await btn('Journey', p.locator('main > header')).click()
      await btn(/^Reveal /, line).waitFor()
      await checkWidth()
      assert.equal(events.filter(([name]) => name === 'save').length, 0)
      assert.deepEqual(await get(), before)
    },
    { width: 320, height: 720 },
  )

const counted = fresh.steps.find(
  (s) => s.accessCount && s.safe?.display === 'open' && !s.pending && !s.outside,
)
if (counted)
  scenario(
    'A separate action explains its required checks without granting it or exposing them in strict mode',
    async ({ p, btn, goto, get, assert, events, checkWidth }) => {
      await goto()
      const before = await get()
      const row = factFor(p, counted.id)
      const eligible = new Set([...fresh.steps, ...fresh.awards].filter((s) => !s.outside).map((s) => s.id))
      const { known } = require('../server/progress.js').resolveProgress(data, before.items)
      const choices = counted.accessCount.from.filter((id) => eligible.has(id))
      const confirmed = choices.filter((id) => known.has(id)).length
      const progress = row.locator('.access-progress')
      await checkScrollTarget(row, assert)
      await progress.waitFor()
      assert.equal(
        await progress.innerText(),
        confirmed + ' confirmed · ' + counted.accessCount.minimum + ' required',
      )
      await btn(/^Details · /, row.locator('..')).tap()
      const panel = p.getByRole('dialog', { name: counted.title, exact: true })
      const group = panel.locator('.required-checks').last()
      const summary = group.locator('summary')
      await summary.tap()
      assert.ok((await summary.boundingBox()).height >= 44)
      assert.equal(await group.locator('li:visible').count(), choices.length)
      await checkWidth()
      await btn('Close', panel).tap()
      await btn('Spoilers · Guided', p.locator('main > header')).click()
      await btn('Strict', p.locator('dialog[open]')).click()
      await btn('Done', p.locator('dialog[open]')).click()
      await btn('Spoilers · Strict', p.locator('main > header')).waitFor()
      assert.equal(await progress.count(), 0)
      assert.deepEqual(await get(), before)
      assert.equal(events.filter(([name]) => name === 'save').length, 0)
    },
    { width: 320, height: 640 },
  )

const ordinary = rows.find((r) => r.safe?.display === 'open' && !r.platforms && !r.adapt && !r.outside)
if (ordinary)
  scenario(
    'Ordinary details have a touch exit without recording a check',
    async ({ p, btn, goto, get, assert, events, checkWidth }) => {
      await goto()
      const before = await get()
      const open = btn(/^Details · /, factFor(p, ordinary.id).locator('..'))
      await open.click()
      const panel = p.getByRole('dialog', { name: ordinary.title, exact: true })
      await panel.waitFor()
      await checkLineBreaks(panel, assert)
      const close = btn('Close', panel)
      assert.equal(await close.count(), 1)
      const box = await close.boundingBox()
      assert.ok(box.width >= 44 && box.height >= 44)
      await checkWidth()
      await close.tap()
      await panel.waitFor({ state: 'detached' })
      assert.equal(await open.evaluate((node) => node === document.activeElement), true)
      assert.deepEqual(await get(), before)
      assert.deepEqual(events, [])
    },
    { width: 320, height: 640 },
  )

scenario(
  'An open version keeps Close under the same finger when delayed entries arrive',
  async ({ p, btn, get, patch, goto, events, assert, checkWidth }) => {
    const { testSetup, testEntry } = await import('../server/catalog.js')
    const { examine } = await import('../server/events.js')
    const changes = { ...testSetup(data), [testEntry(data)]: 'done' }
    await patch(changes, { confirmed: examine(data, {}, changes).effects })
    const before = await get()
    await goto()
    await btn('History', p.locator('main > header')).click()
    const detail = await get('history/' + before.revision)
    const hold = Promise.withResolvers()
    const version = p.getByRole('dialog', { name: 'Version ' + before.revision, exact: true })
    await p.route(
      '**/api/history/' + before.revision + '*',
      async (route) => {
        await hold.promise
        await route.fulfill({ json: detail })
      },
      { times: 1 },
    )
    const close = btn('Close', version)
    let point
    try {
      await p.locator('.records-version').first().click()
      await version.getByText('Loading entries…', { exact: true }).waitFor()
      point = await close.evaluate((el) => {
        const box = el.getBoundingClientRect()
        return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
      })
    } finally {
      hold.resolve()
    }
    await version.locator('.records-version-entry').first().waitFor()
    await checkWidth()
    // A locator click would follow the button if it moved during the load.
    const underFinger = ({ x, y }) => document.elementFromPoint(x, y)?.closest('button')?.textContent.trim()
    assert.equal(await p.evaluate(underFinger, point), 'Close')
    await p.touchscreen.tap(point.x, point.y)
    await version.waitFor({ state: 'detached' })
    await btn('Journey', p.locator('main > header')).click()
    assert.deepEqual(await get(), before)
    assert.equal(events.filter(([path]) => path === 'save' || path === 'runs').length, 0)
  },
  { width: 320, height: 640 },
)

scenario(
  'A pending spoiler change protects tracker switches and historical copies without browser storage',
  async ({ p, btn, get, goto, patch, assert, events, id, base, context, checkWidth }) => {
    const { testSetup, testEntry } = await import('../server/catalog.js')
    const { examine } = await import('../server/events.js')
    const changes = { ...testSetup(data), [testEntry(data)]: 'done' }
    await patch(changes, { confirmed: examine(data, {}, changes).effects })
    const before = await get()
    const result = await context.request.patch(base + '/api/visibility?run=' + id, {
      data: { base: 0, value: { mode: 'off', kept: [] } },
    })
    assert.ok(result.ok())
    await p.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new Error('Storage unavailable')
        },
      })
    })
    await goto()
    // Check the in-flight state on History first. Rebuilding a long checklist
    // between clicks can outlast the real network timeout on slow devices.
    const history = btn('History', p.locator('main > header'))
    const journey = btn('Journey', p.locator('main > header'))
    await history.click()
    const delayed = Promise.withResolvers()
    let held = false
    await p.route('**/api/visibility?*', async (route) => {
      if (held || route.request().method() !== 'PATCH') return route.continue()
      held = true
      await delayed.promise
      await route.abort()
    })
    await btn('Spoilers · Off', p.locator('main > header')).click()
    await p.getByRole('switch', { name: 'Hide spoilers' }).click()
    await btn('Strict', p.locator('dialog[open]')).click()
    await btn('Done', p.locator('dialog[open]')).click()
    const checkTrackers = async () => {
      await btn('Trackers', p.locator('main > .status-bar')).click()
      const hub = p.locator('.run-hub')
      const other = hub.locator('.run-list button:not([aria-current])').first()
      await other.waitFor()
      for (const button of [other, btn('New tracker', hub), btn('Duplicate current', hub)])
        assert.equal(await button.isDisabled(), true)
      await checkWidth()
      await btn('Close', p.getByRole('dialog', { name: 'Trackers' })).click()
    }
    const checkHistory = async () => {
      await btn('Find by version number').click()
      await p.getByLabel('Version number').fill(String(before.revision))
      await btn('Open version').click()
      assert.equal(await btn('Copy as new tracker').isDisabled(), true)
      await btn('Close', p.getByRole('dialog', { name: 'Version ' + before.revision })).click()
    }
    const alert = p.getByRole('alert').filter({ hasText: 'Display choices' })
    try {
      await checkTrackers()
      await checkHistory()
      assert.equal(held, true)
      assert.equal(await alert.count(), 0)
    } finally {
      delayed.resolve()
    }
    await alert.waitFor()
    await journey.click()
    await checkTrackers()
    await history.click()
    await checkHistory()
    await journey.click()
    await btn('Retry', alert).click()
    await alert.waitFor({ state: 'detached' })
    await btn('Trackers', p.locator('main > .status-bar')).click()
    await btn('New tracker', p.locator('.run-hub')).waitFor()
    await p.waitForFunction(() => !document.querySelector('.run-actions .primary')?.disabled)
    await p.reload({ waitUntil: 'networkidle' })
    await btn('Spoilers · Strict', p.locator('main > header')).waitFor()
    assert.equal((await get('visibility')).value.mode, 'strict')
    assert.equal(events.filter(([route]) => route === 'save' || route === 'runs').length, 0)
    assert.deepEqual(await get(), before)
  },
  { width: 320, height: 720 },
)

// Exercise the generated client against two versions of a single subject.
// Use real tracker updates, with a synthetic catalog and read-only grant.
if (data.fixture)
  scenario(
    'A board variant closes an open reveal and never inherits a protected solution',
    async ({ p, btn, get, goto, patch, assert, events, checkWidth }) => {
      const { projectGuide, panelKey } = await import('../server/contexts.js')
      const { entryKey, mediaKey, validVisibility, visibilityScope } = await import('../server/visibility.js')
      const game = await get('guide')
      const [first, second] = game.platforms
      const step = game.steps[0]
      const image = (id) => [{ kind: 'image', src: '/media/' + id + '.webp', alt: 'Answer ' + id }]
      game.variants.push({
        id: 'boards',
        axes: ['platform'],
        base: { board: 'one' },
        layers: [{ when: { platform: second.id }, set: { board: 'two' }, basis: 'Mirrored board.' }],
      })
      step.adapt = {
        title: { by: 'board', cases: { one: 'First solution', two: 'Second solution' } },
        media: { by: 'board', cases: { one: image('left'), two: image('right') } },
      }
      const choice = game.decisions[0]
      const [changing, fixed] = choice.options.map((option) => game.steps.find((s) => s.id === option.id))
      changing.adapt = { title: { by: 'board', cases: { one: 'First option', two: 'Second option' } } }
      const initial = await patch({ 'ctx-platform': first.id })
      const view = projectGuide(game, initial.items)
      const value = {
        mode: 'strict',
        kept: [entryKey(view.steps.find((s) => s.id === changing.id))],
        shown: [mediaKey(view.steps[0]), panelKey(choice)],
      }
      assert.ok(validVisibility({ base: 0, value }, visibilityScope(game)))
      await p.route('**/api/guide*', (r) => r.fulfill({ json: game }))
      await p.route('**/api/visibility*', (r) => r.fulfill({ json: { revision: 1, value } }))
      const requested = []
      await p.route('**/media/*.webp', (r) => {
        requested.push(new URL(r.request().url()).pathname)
        return r.abort()
      })
      await goto()
      const next = p.locator('section[data-next]')
      const reveal = btn('Reveal this step', next)
      assert.equal(await next.getAttribute('data-next'), step.id)
      assert.deepEqual(requested, [])
      assert.equal(await next.locator('img').count(), 0)
      const labels = p.locator('.choice-heading strong')
      assert.ok((await labels.allTextContents()).includes('First option'))
      await reveal.click()
      const panel = p.getByRole('dialog')
      await panel.getByText('First solution', { exact: true }).waitFor()
      await btn('Retry media', panel).waitFor()
      const changed = await patch({ 'ctx-platform': second.id })
      await p.evaluate(() => window.dispatchEvent(new Event('focus')))
      await panel.waitFor({ state: 'detached' })
      assert.doesNotMatch(await p.content(), /First solution|Second solution|Answer right|right\.webp/)
      assert.ok((await labels.allTextContents()).includes(fixed.title))
      await btn('Spoilers · Strict', p.locator('main > header')).click()
      assert.doesNotMatch(await p.content(), /First option|Second option/)
      await btn('Done', panel).click()
      await reveal.click()
      await panel.getByText('Second solution', { exact: true }).waitFor()
      await btn('Reveal protected media', panel).waitFor()
      await checkWidth()
      assert.deepEqual(requested, [image('left')[0].src])
      assert.deepEqual(events, [])
      assert.deepEqual(await get(), changed)
    },
    { width: 320, height: 720 },
  )
