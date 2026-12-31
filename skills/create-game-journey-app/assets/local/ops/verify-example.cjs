const scenario = require('./browser.cjs')

scenario(
  'A detour can make the east marker the sole unchecked one and a correction updates the open guide',
  async ({ p, get, patch, btn, assert, goto, checkWidth, events }) => {
    const { examine } = await import('../server/events.js')
    const game = await get('guide')
    const edit = async (changes) => {
      const { effects } = examine(game, (await get()).items, changes)
      return patch(changes, { confirmed: effects })
    }
    await edit({ pass: 'done', 'ctx-platform': 'console', north: 'done', west: 'done' })
    await goto()
    const focus = p.locator('.focus-menu')
    if ((await focus.getAttribute('data-active')) !== 'world') {
      await focus.locator('summary').first().click()
      await p.locator('[data-goal="world"]').click()
    }
    const next = p.locator('section[data-next="east"]')
    await next.getByText(/Only this entry is unchecked/).waitFor()
    await btn('Details · East marker').click()
    const guide = p.getByRole('dialog', { name: 'East marker' })
    await guide.getByText(/Only this entry is unchecked/).waitFor()
    assert.doesNotMatch(await guide.innerText(), /first marker/)
    await edit({ north: 'todo' })
    await p.evaluate(() => window.dispatchEvent(new Event('focus')))
    await guide.getByText(/Only this entry is unchecked/).waitFor({ state: 'detached' })
    await guide.getByText(/eastern path/).waitFor()
    const saved = await edit({ east: 'done' })
    await p.evaluate(() => window.dispatchEvent(new Event('focus')))
    await guide.getByText(/Directions for reference/).waitFor()
    await checkWidth()
    assert.equal((await get()).revision, saved.revision)
    assert.equal(events.filter(([path]) => path === 'save').length, 0)
  },
  { width: 320, height: 700 },
)

scenario(
  'History keeps the focused change through a refresh and offers a jump for disjoint pages',
  async ({ p, goto, btn, patch, assert, checkWidth }) => {
    await patch({ start: 'pin' })
    await goto()
    await btn('History').first().click()
    const rows = p.locator('button.row')
    const first = rows.filter({ hasText: /^1 ·/ })
    await first.focus()
    await patch({ start: 'todo' })
    const refresh = () => p.evaluate(() => window.dispatchEvent(new Event('focus')))
    await refresh()
    await rows.filter({ hasText: /^2 ·/ }).waitFor()
    assert.ok(await first.evaluate((row) => row === document.activeElement))
    const hold = (route) => route.fulfill({ status: 204 })
    await p.route('**/api/save?*', hold)
    for (let i = 0; i < 32; i++) await patch({ start: i % 2 ? 'todo' : 'pin' })
    await p.unroute('**/api/save?*', hold)
    await refresh()
    const jump = btn('Jump to latest · 32 newer changes')
    await jump.waitFor()
    assert.equal(await rows.count(), 3)
    await checkWidth()
    await jump.click()
    await rows.filter({ hasText: /^34 ·/ }).waitFor()
    await btn('Load older').click()
    await rows.filter({ hasText: /^0 ·/ }).waitFor()
    assert.equal(await rows.count(), 35)
  },
  { width: 320, height: 680 },
)

scenario(
  'Tracker lookup works before award totals arrive and keeps the active tracker in view',
  async ({ p, goto, btn, get, id, assert, checkWidth }) => {
    await goto()
    const before = await get()
    const ready = Promise.withResolvers()
    await p.route('**/api/runs?summary=1', async (route) => {
      await ready.promise
      return route.continue()
    })
    await btn('Trackers').first().click()
    const list = p.locator('.run-hub')
    try {
      await btn('Duplicate current', list).waitFor()
      const field = list.getByLabel('Find a tracker')
      await field.fill('Original tracker')
      assert.equal(await list.locator('.run-list button').count(), 2)
      assert.match(await list.locator('[aria-current]').innerText(), new RegExp(id.slice(0, 12)))
      assert.equal(await list.locator('.run-metrics').count(), 0)
      await checkWidth()
    } finally {
      ready.resolve()
    }
    await list.locator('.run-metrics').waitFor()
    assert.equal(await list.getByLabel('Find a tracker').inputValue(), 'Original tracker')
    assert.deepEqual(await get(), before)
  },
  { width: 320, height: 720 },
)

scenario(
  'A private plan can be removed and a single Strict decision disclosure persists',
  async ({ p, goto, get, events, assert, checkWidth }) => {
    await goto()
    await checkWidth()
    const tools = p.locator('summary').filter({ hasText: 'Field tools' }).first()
    await tools.click()
    const view = tools.locator('..')
    await view.getByRole('button', { name: /^\+/ }).first().click()
    await checkWidth()
    const remove = view.getByRole('button', { name: /^Remove / }).first()
    await remove.focus()
    await remove.press('Enter')
    await view.locator('h3:focus').waitFor()
    await view.getByRole('button', { name: /^\+/ }).first().click()
    await tools.click()
    await tools.click()
    assert.equal(await view.getByRole('button', { name: /^Remove / }).count(), 0)
    assert.equal(events.filter(([r]) => r === 'save').length, 0)
    await view.locator('a[href^="#fact-"]').first().click()
    assert.ok(p.url().includes('#fact-'))
    await p.getByRole('button', { name: /Spoilers ·/ }).click()
    await p.getByRole('button', { name: 'Strict', exact: true }).click()
    await p.keyboard.press('Escape')
    await p.locator('details.fork > summary').click()
    const text = () => p.locator('details.fork').innerText()
    await p.getByText('How fit is calculated', { exact: true }).click()
    assert.match(await text(), /weighted average/i)
    await checkWidth()
    assert.ok(!(await text()).includes('Accepting payment'))
    assert.ok(!(await text()).includes('One item, two paths'))
    const saved = p.waitForResponse(
      (r) =>
        r.url().includes('/api/visibility') &&
        r.request().method() === 'PATCH' &&
        r.status() === 200 &&
        r.request().postData().includes('choice:fork'),
    )
    await p.getByRole('button', { name: 'Show decision details', exact: true }).click()
    await p.getByRole('button', { name: 'Hide decision details', exact: true }).waitFor()
    await checkWidth()
    await saved
    await p.reload({ waitUntil: 'networkidle' })
    await p.locator('details.fork > summary').click()
    assert.ok((await text()).includes('One item, two paths'))
    await p.getByRole('button', { name: 'Hide decision details', exact: true }).click()
    assert.equal((await get()).revision, 0)
  },
  { width: 320, height: 700 },
)

scenario(
  'Hypothetical costs react to changing difficulty and an edited balance without a save',
  async ({ p, btn, events, goto, assert, get, checkWidth }) => {
    await goto()
    const panel = p.locator('summary').filter({ hasText: 'Field tools' }).first()
    await panel.click()
    const view = panel.locator('..')
    const add = async (name) => btn(name, view).first().click()
    await add(/^\+ Enter the valley/)
    await add('Difficulty · Expert')
    await add(/^\+ Open the bronze case/)
    await add(/^\+ Calibrate the compass/)
    const ledger = view.locator('ol.fieldwork-plan')
    await ledger.getByText(/Costs 4 training tokens/).waitFor()
    await ledger.getByText(/Check the starting balance first/).waitFor()
    await add('Assume funds')
    await ledger.getByText(/Balance or price unknown/).waitFor()
    await add('Within reach')
    const balance = view.getByRole('spinbutton').first()
    await balance.fill('1')
    await ledger.getByText(/Not enough to pay/).waitFor()
    assert.match(await ledger.innerText(), /3 more training tokens/)
    await checkWidth()
    await balance.fill('4')
    await view.getByText(/0 left after this plan/).waitFor()
    await add(/Move Difficulty .* later/)
    await add(/Move Difficulty .* later/)
    await view.getByText(/2 left after this plan/).waitFor()
    await add(/Move Difficulty .* earlier/)
    await view.getByText(/0 left after this plan/).waitFor()
    await add(/Remove Difficulty/)
    await ledger.getByText(/Costs 2 training tokens/).waitFor()
    await view.getByText(/2 left after this plan/).waitFor()
    await checkWidth()
    await panel.click()
    await panel.click()
    assert.equal(await view.getByRole('spinbutton').count(), 0)
    assert.equal(events.filter(([route]) => route === 'save').length, 0)
    assert.equal((await get()).revision, 0)
  },
  { width: 320, height: 708 },
)

scenario(
  'A queued conflict and a later review each need a separate decision',
  async ({ p, goto, btn, patch, get, assert }) => {
    await goto()
    let resume
    const held = new Promise((resolve) => {
      resume = resolve
    })
    await p.route('**/api/save**', async (route) => {
      if (route.request().method() === 'PATCH') await held
      await route.continue()
    })
    const started = p.waitForRequest((r) => r.url().includes('/api/save') && r.method() === 'PATCH')
    const press = async (id) => p.locator('#fact-' + id).click()
    const saveDialog = p.getByRole('dialog', { name: 'Save needs review' })
    const pending = p.getByRole('dialog', { name: 'Review changes' })
    try {
      await press('start')
      await started
      await press('case')
      await pending.waitFor()
      await patch({ start: 'pin' })
    } finally {
      resume()
    }
    await saveDialog.waitFor()
    const commit = (dialog) =>
      Promise.all([
        p.waitForResponse((r) => r.url().includes('/api/save') && r.request().method() === 'PATCH' && r.ok()),
        btn('Confirm changes', dialog).click(),
      ])
    const pendingCheck = saveDialog.getByRole('checkbox').first()
    assert.equal(await pendingCheck.isChecked(), false)
    assert.equal(await btn('Confirm changes', saveDialog).count(), 0)
    await pendingCheck.check()
    await commit(saveDialog)
    await pending.waitFor()
    const first = await get()
    assert.equal(first.items.start.status, 'done')
    assert.equal(first.items.case, undefined)
    assert.match(await pending.innerText(), /bronze case/i)
    await commit(pending)
    assert.equal((await get()).items.case.status, 'done')
    await pending.waitFor({ state: 'detached' })
  },
)

scenario(
  'Pending changes are reviewed once and duplicate imports do not replay a prior action',
  async ({ p, btn, get, goto, id, assert, events, checkWidth }) => {
    const { rules } = await get()
    const guide = await get('guide')
    const field = 'ctx-platform'
    const change = { [field]: guide.platforms[0].id }
    const edit = {
      rules,
      at: 6194,
      request: 'pending-platform-choice',
      changes: change,
      versions: { [field]: null },
      expected: { [field]: null },
    }
    const file = { key: guide.slug + '-v1-run-' + id, rules, edits: [edit] }
    await goto()
    const recover = async () => {
      await btn('Trackers').first().click()
      const panel = p.locator('.recovery-panel')
      await panel.locator('input[type=file]').setInputFiles({
        name: 'queued-changes.json',
        mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify(file)),
      })
      await btn('Review pending changes', panel).click()
    }
    await recover()
    const review = p.getByRole('dialog', { name: 'Save needs review' })
    await review.getByText(/Edit 1 of 1/).waitFor()
    assert.equal(events.filter(([r]) => r === 'save').length, 0)
    await checkWidth()
    await btn('Confirm changes', review).click()
    await p.getByText(/File reviewed .* 1 saved/).waitFor()
    await recover()
    await p.getByText(/File reviewed .* 0 saved .* 1 already saved/).waitFor()
    const saved = await get()
    assert.equal(saved.revision, 1)
    assert.equal(saved.items[field].at, edit.at)
    assert.equal(saved.versions[field], edit.request)
    assert.equal(events.filter(([r]) => r === 'save').length, 1)
  },
)

scenario(
  'Look up one entry by name and review a correction without touching a second field',
  async ({ p, btn, patch, get, goto, assert, checkWidth }) => {
    const original = await patch({ start: 'done', 'ctx-platform': (await get('guide')).platforms[0].id })
    await goto()
    await btn('History').first().click()
    await p.getByLabel('Find a saved entry').fill('platform')
    await p.locator('.entry-result').first().click()
    await btn('Undo just this entry').click()
    await checkWidth()
    const send = p.waitForResponse(
      (r) => r.url().includes('/api/save') && r.request().method() === 'PATCH' && r.ok(),
    )
    await btn('Confirm changes').click()
    await send
    const after = await get()
    assert.deepEqual(after.items.start, original.items.start)
    assert.equal(after.items['ctx-platform'], undefined)
    assert.equal(after.revision, 2)
  },
  { width: 320, height: 704 },
)
