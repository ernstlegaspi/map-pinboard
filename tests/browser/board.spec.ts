import { test as base, expect, type Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { hash } from 'argon2'
import { readConfig } from '../../server/config.js'
import { connectDatabase } from '../../server/db.js'

const db = connectDatabase(readConfig().DATABASE_URL)

const test = base.extend<{ account: { email: string; password: string; id: string } }>({
  account: async ({ page }, use) => {
    const password = randomUUID()
    const { email, id } = await db.prisma.user.create({
      data: { email: randomUUID() + '@example.test', passwordHash: await hash(password) },
    })
    const errors: Error[] = []
    page.on('pageerror', error => errors.push(error))
    // No public tile requests in automated tests.
    await page.context().route('https://tile.openstreetmap.org/**', route => route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="#eef3f6"/></svg>',
    }))
    try {
      await use({ email, password, id })
      expect(errors).toEqual([])
    } finally {
      await page.request.post('/api/auth/logout', { headers: { 'X-Pinboard': '1' } })
      await db.prisma.user.delete({ where: { id } })
    }
  },
})

test.afterAll(async () => db.close())

async function login(page: Page, account: { email: string; password: string }) {
  await page.goto('/')
  await page.getByLabel('Email', { exact: true }).fill(account.email)
  await page.getByLabel('Password', { exact: true }).fill(account.password)
  await page.getByRole('button', { name: 'Log in' }).click()
  await expect(page.locator('#pin-rows')).toHaveAttribute('aria-busy', 'false')
}

test('a slow startup explains the wait and retries the session without user input', async ({ page }) => {
  let attempts = 0
  const ready = Promise.withResolvers<void>()
  await page.route('**/api/auth/me', async route => {
    if (++attempts === 1) return route.fulfill({ status: 503 })
    await ready.promise
    await route.continue()
  })
  try {
    await page.goto('/')
    const status = page.getByRole('status')
    await expect(status).toHaveText('Just a moment...')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(status).toContainText('The server may be waking up')
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(page.getByLabel('Email', { exact: true })).toBeHidden()
    expect(attempts).toBe(2)
  } finally {
    ready.resolve()
  }
  await expect(page.getByText('Account Login')).toBeVisible()
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(attempts).toBe(2)
})

test('login matches the desktop frame and validates both fields', async ({ page, account }) => {
  await page.goto('/')
  const card = page.locator('.login-card')
  const email = page.getByLabel('Email', { exact: true })
  const password = page.getByLabel('Password', { exact: true })
  const submit = page.getByRole('button', { name: 'Log in' })
  const errors = page.getByRole('alert')
  const errorBorder = 'rgb(247, 59, 59)'
  await expect(card).toHaveCSS('width', '400px')
  await expect(card).toHaveCSS('height', '494px')
  await submit.click()
  await expect(errors).toHaveText(['Please enter a valid email address', 'Please enter your password'])
  await expect(card).toHaveCSS('height', '542px')
  await expect(email).toBeFocused()
  await expect(email).toHaveCSS('border-color', errorBorder)
  await expect(password).toHaveCSS('border-color', errorBorder)
  await expect(email).toHaveCSS('box-shadow', /3px/)
  await expect(errors.first()).toHaveCSS('color', 'rgb(218, 41, 45)')

  await email.fill(account.email)
  await password.fill('incorrect')
  await expect(errors).toHaveCount(0)
  const response = page.waitForResponse('**/api/auth/login')
  await submit.click()
  expect((await response).status()).toBe(401)
  await expect(errors).toHaveText(['Incorrect email or password. Please try again.'])
  await expect(email).toHaveValue(account.email)
  await expect(email).toHaveAttribute('aria-invalid', 'false')
  await expect(password).toBeFocused()
  await expect(password).toHaveCSS('border-color', errorBorder)
  await expect(password).toHaveCSS('box-shadow', /3px/)
  expect(await (await page.request.get('/api/auth/me')).json()).toEqual({ user: null })

  await password.fill(account.password)
  await expect(errors).toHaveCount(0)
  await page.keyboard.press('Enter')
  await expect(page.getByText('No Result Found')).toBeVisible()
  await expect(page.locator('.pin-panel')).toHaveCSS('height', '800px')
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page.getByText('Account Login')).toBeVisible()
  await page.reload()
  await expect(page.getByText('Account Login')).toBeVisible()
})

test('the empty board reuses the Roboto Semibold preload', async ({ page, account }) => {
  const { email, password } = account
  const response = await page.request.post('/api/auth/login', {
    headers: { 'X-Pinboard': '1' }, data: { email, password },
  })
  expect(response.ok()).toBe(true)

  const requests: string[] = []
  page.on('request', request => {
    if (request.url().includes('roboto-latin-600')) requests.push(request.url())
  })
  await page.goto('/')
  const preload = page.locator('link[rel="preload"][as="font"][href*="roboto-latin-600"]')
  await expect(preload).toHaveAttribute('crossorigin', /^(anonymous)?$/)
  const heading = page.getByText('No Result Found')
  await expect(heading).toHaveCSS('font-weight', '600')
  const stable = await heading.evaluate(async element => {
    const width = element.getBoundingClientRect().width
    await document.fonts.ready
    return document.fonts.check('600 16px Roboto') && element.getBoundingClientRect().width === width
  })
  expect(stable).toBe(true)
  expect(requests).toEqual([await preload.evaluate((link: HTMLLinkElement) => link.href)])
})

test('login and logout update other tabs sharing the session', async ({ page, account }) => {
  const other = await page.context().newPage()
  await other.goto('/')
  await expect(other.getByText('Account Login')).toBeVisible()
  await login(page, account)
  await expect(other.getByText('No Result Found')).toBeVisible()
  await other.getByRole('button', { name: 'Log out' }).click()
  await expect(page.getByText('Account Login')).toBeVisible()
  await expect(page.locator('#pin-rows')).toHaveCount(0)
  await other.close()
})

test('an expired session clears the pin list in idle tabs and removes only pinboard data', async ({ page, account }) => {
  await login(page, account)
  await page.mouse.click(710, 390)
  await expect(page.locator('.pin-row')).toContainText('100 Flinders Street')
  await page.locator('.map-marker').click()
  await expect(page.getByRole('tooltip')).toBeVisible()
  const other = await page.context().newPage()
  await other.goto('/')
  await expect(other.locator('.pin-row')).toContainText('100 Flinders Street')
  await page.evaluate(id => {
    sessionStorage.setItem('pinboard.v1.' + id + '.lookups', '["old"]')
    localStorage.setItem('unrelated', 'keep')
    sessionStorage.setItem('unrelated', 'keep')
  }, account.id)

  // Simulate the server expiring this session without a browser logout event.
  await db.prisma.session.deleteMany({ where: { sess: { path: ['user', 'id'], equals: account.id } } })
  await other.reload()
  for (const tab of [other, page]) {
    await expect(tab.getByText('Account Login')).toBeVisible()
    await expect(tab.locator('.pin-row, .map-marker, [role="tooltip"]')).toHaveCount(0)
  }
  expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)]))
    .toEqual([['unrelated'], ['unrelated']])
  await other.close()
  await login(page, account)
  await expect(page.locator('.pin-row')).toContainText('100 Flinders Street')
})

test('returning to the board protects pins during a failed session check and supports retry', async ({ page, account }) => {
  await login(page, account)
  await page.mouse.click(710, 390)
  await expect(page.locator('.pin-row')).toContainText('100 Flinders Street')
  await page.locator('.map-marker').click()
  const tooltip = page.getByRole('tooltip')
  await expect(tooltip).toContainText('100 Flinders Street')
  const original = await page.locator('.map-marker').boundingBox()
  const hold = Promise.withResolvers<void>()
  await page.route('**/api/auth/me', async route => {
    await hold.promise
    await route.fulfill({ status: 500, json: { message: 'Session check failed.' } })
  }, { times: 1 })
  try {
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(page.getByText('Just a moment...')).toBeVisible()
    await expect(page.locator('.pin-row')).toBeHidden()
    await expect(page.locator('.map-card')).toBeHidden()
  } finally {
    hold.resolve()
  }
  await expect(page.getByRole('alert')).toContainText('Session check failed.')
  await expect(page.locator('.pin-row')).toBeHidden()
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(tooltip).toContainText('100 Flinders Street')
  await expect(page.locator('.pin-row')).toBeVisible()
  expect(await page.locator('.map-marker').boundingBox()).toEqual(original)

  await db.prisma.session.deleteMany({ where: { sess: { path: ['user', 'id'], equals: account.id } } })
  // A transient disconnect must keep the old board hidden until the retry
  // discovers the session has expired.
  let attempts = 0
  await page.route('**/api/auth/me', route => ++attempts === 1 ? route.abort() : route.continue())
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(page.locator('.pin-row')).toBeHidden()
  await expect(page.getByText('Account Login')).toBeVisible()
  expect(attempts).toBe(2)
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual([])
})

test('restoring a tab after an account switch keeps only the current account’s pins', async ({ page, account }) => {
  await login(page, account)
  await page.mouse.click(710, 390)
  await expect(page.locator('.pin-row')).toContainText('100 Flinders Street')
  const email = randomUUID() + '@example.test'
  const password = randomUUID()
  const user = await db.prisma.user.create({
    data: { email, passwordHash: await hash(password),
      pins: { create: { lat: -37.82, lng: 144.96, address: 'Second account' } } },
  })
  try {
    // The session cookie changed while the suspended page missed the notification.
    const response = await page.request.post('/api/auth/login', {
      headers: { 'X-Pinboard': '1' }, data: { email, password },
    })
    expect(response.status()).toBe(200)
    await page.evaluate(id => {
      sessionStorage.setItem('pinboard.v1.' + id + '.lookups', '["old"]')
      window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))
    }, account.id)
    await expect(page.locator('.pin-row')).toHaveCount(1)
    await expect(page.locator('.pin-row')).toContainText('Second account')
    await expect(page.locator('.map-marker')).toHaveCount(1)
    expect(await page.evaluate(() => [Object.keys(localStorage), Object.keys(sessionStorage)]))
      .toEqual([['pinboard.v1.' + user.id], []])
    await page.getByRole('button', { name: 'Log out' }).click()
    await expect(page.getByText('Account Login')).toBeVisible()
    await login(page, account)
    await expect(page.locator('.pin-row')).toContainText('100 Flinders Street')
  } finally {
    await db.prisma.user.delete({ where: { id: user.id } })
  }
})

test('loading and empty pin lists match the three Figma layouts', async ({ page, account }) => {
  const frames = [
    { width: 1440, height: 900, loadingY: 236, titleY: 244, captionY: 270 },
    { width: 414, height: 800, loadingY: 692, titleY: 690, captionY: 714 },
    { width: 896, height: 414, loadingY: 198, titleY: 196, captionY: 220 },
  ]
  const list = page.locator('#pin-rows')
  const loading = list.getByText('Just a moment...')
  const title = list.getByText('No Result Found')
  const caption = list.getByText('Your map pin list will show in here.')
  const muted = 'rgb(115, 116, 120)'
  await login(page, account)

  // Hold a real list request so even a fast local response exposes the loading frame.
  const pending = Promise.withResolvers<void>()
  await page.route('**/api/pins', async route => {
    await pending.promise
    await route.continue()
  }, { times: 1 })
  try {
    await page.reload()
    await expect(loading).toHaveCSS('color', muted)
    await expect(list.locator('svg')).toHaveCSS('color', 'rgb(44, 113, 246)')
    for (const { width, height, loadingY } of frames) {
      await page.setViewportSize({ width, height })
      await expect.poll(async () => (await loading.boundingBox())?.y).toBe(loadingY)
    }
  } finally {
    pending.resolve()
  }
  await expect(loading).toHaveCount(0)
  await expect(title).toHaveCSS('color', muted)
  await expect(caption).toHaveCSS('color', muted)
  for (const { width, height, titleY, captionY } of frames) {
    await page.setViewportSize({ width, height })
    await expect.poll(async () => (await title.boundingBox())?.y).toBe(titleY)
    await expect.poll(async () => (await caption.boundingBox())?.y).toBe(captionY)
    await expect(list.locator('svg')).toHaveCSS('color', 'rgb(137, 137, 138)')
  }
})

test('hover follows the six demo pins without covering another marker', async ({ page, account }) => {
  await login(page, account)
  const rows = page.locator('.pin-row')
  const markers = page.locator('.map-marker')
  const tooltip = page.getByRole('tooltip')
  const points = [[712, 296], [818, 401], [842, 509], [1025, 488], [949, 569], [949, 373]]
  for (const [i, [x, y]] of points.entries()) {
    await page.mouse.click(x, y)
    await expect(rows.nth(i)).toContainText('100 Flinders Street')
  }
  const markerPositions = () => markers.evaluateAll(els => els.map(el => {
    const { x, y } = el.getBoundingClientRect()
    return [x, y]
  }))
  const initial = await markerPositions()
  const overlaps = () => tooltip.evaluate(card => {
    const a = card.getBoundingClientRect()
    return [...document.querySelectorAll('.map-marker, .zoom-buttons, .pin-panel')].filter(el => {
      const b = el.getBoundingClientRect()
      return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    }).map(el => el.getAttribute('aria-label') || el.className)
  })
  for (const number of [1, 2, 3, 4, 5, 6, 4, 3, 2, 1]) {
    const row = rows.nth(number - 1)
    await row.hover()
    await expect(tooltip).toHaveCount(1)
    await expect(tooltip).toContainText('Pin #' + number)
    await expect(row).toHaveCSS('background-color', 'rgb(248, 249, 251)')
    await expect(tooltip).toHaveCSS('height', '66px')
    await expect(tooltip).toBeInViewport({ ratio: 1 })
    expect(await overlaps()).toEqual([])
    if (number === 3) expect((await tooltip.boundingBox())!.x).toBeLessThan(points[2][0])
  }
  await expect(tooltip.locator('span')).toHaveCSS('color', 'rgb(115, 116, 120)')
  await expect(tooltip).toHaveCSS('padding', '8px 12px 12px')
  await expect(rows.first()).toHaveCSS('transition-duration', '0.05s')
  expect(await tooltip.boundingBox()).toMatchObject({ x: 741, y: 231 })
  expect(await markerPositions()).toEqual(initial)
  await page.mouse.move(530, 200)
  await expect(tooltip).toHaveCount(0)
  await markers.nth(2).hover()
  await expect(tooltip).toContainText('Pin #3')
  await rows.nth(2).getByRole('button', { name: 'Show Pin #3 on map' }).click()
  await expect(tooltip).toContainText('100 Flinders Street, Melbourne, Victoria, Australia')
  await expect(rows.nth(2).locator('.pin-address')).toHaveText('100 Flinders Street, Melbourne', { useInnerText: true })
  expect(await overlaps()).toEqual([])
})

test('map and list stay aligned through drop, hover, drag, reload and deletion', async ({ page, account }) => {
  await login(page, account)
  const rows = page.locator('.pin-row')
  const markers = page.locator('.map-marker')
  await page.mouse.click(720, 310)
  await expect(rows.first()).toContainText('100 Flinders Street')
  await page.mouse.click(920, 410)
  await expect(markers).toHaveCount(2)
  await expect(rows.last()).toContainText('100 Flinders Street')
  await markers.last().hover()
  await expect(page.getByRole('tooltip')).toContainText('Pin #2')
  await rows.first().hover()
  await expect(page.getByRole('tooltip').filter({ hasText: 'Pin #1' })).toBeVisible()
  await rows.last().hover()
  await expect(page.getByRole('tooltip').filter({ hasText: 'Pin #2' })).toBeVisible()
  await expect(page.getByRole('tooltip')).toHaveCount(1)
  await page.mouse.move(605, 305)
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  const initial = await rows.first().innerText()
  const savedCache = () => page.evaluate(id =>
    JSON.parse(localStorage.getItem('pinboard.v1.' + id) || '[]'), account.id)
  const before = await savedCache()
  expect(before).toHaveLength(2)
  await page.mouse.move(720, 285)
  await page.mouse.down()
  await page.mouse.move(855, 235, { steps: 14 })
  await page.mouse.up()
  await expect.poll(async () => (await savedCache())[0].lat).not.toBe(before[0].lat)
  await expect(rows.first()).toContainText('100 Flinders Street')
  const moved = await rows.first().innerText()
  expect(initial).not.toBe(moved)
  await page.reload()
  await expect(page.locator('#pin-rows')).toHaveAttribute('aria-busy', 'false')
  await expect(rows).toHaveCount(2)
  expect(await rows.first().innerText()).toBe(moved)
  await page.getByRole('button', { name: 'Delete Pin #1' }).click()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await expect(markers).toHaveCount(2)
  for (const n of [1, 0]) {
    await page.getByRole('button', { name: 'Delete Pin #1' }).click()
    await page.getByRole('button', { name: 'Delete', exact: true }).click()
    await expect(markers).toHaveCount(n)
    await expect(rows).toHaveCount(n)
    await expect.poll(savedCache).toHaveLength(n)
  }
  await expect(page.getByText('No Result Found')).toBeVisible()
  await page.getByRole('button', { name: 'Log out' }).click()
  await expect(page.getByText('Account Login')).toBeVisible()
  expect(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('pinboard.')))).toEqual([])
})

test('the last portrait pin, row, sheet and empty state share the Figma spring', async ({ page, account }) => {
  await login(page, account)
  const list = page.locator('#pin-rows')
  const title = list.getByText('No Result Found')
  const icon = list.locator('.placeholder svg path')
  await expect(list.getByText('Just a moment...')).toHaveCount(0)
  const search = await icon.getAttribute('d')
  await page.setViewportSize({ width: 414, height: 800 })
  await expect.poll(async () => (await title.boundingBox())?.y).toBe(690)
  const initialIcon = await icon.getAttribute('d')
  expect(initialIcon).not.toBe(search)

  await page.mouse.click(200, 240)
  const row = list.locator('.pin-row')
  await expect(row).toContainText('100 Flinders Street')
  await expect(page.locator('.pin-panel')).toHaveCSS('height', '320px')
  await page.getByRole('button', { name: 'Delete Pin #1' }).click()
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()

  // Inspect the running animations instead of relying on wall-clock frame timing.
  const [exit] = await Promise.all([
    page.evaluate(async () => {
      const row = document.querySelector('.pin-row')!
      const image = document.querySelector('.map-marker img')!
      const panel = document.querySelector('.pin-panel')!
      const startX = row.getBoundingClientRect().x
      const fade = (el: Element, end: string) => el.getAnimations().find(({ effect }) =>
        effect instanceof KeyframeEffect && effect.getKeyframes().at(-1)?.opacity === end)
      while (row.isConnected && image.isConnected) {
        await new Promise(requestAnimationFrame)
        const empty = panel.querySelector('.placeholder')?.parentElement
        const rowFade = fade(row, '0')
        const pinFade = fade(image, '0')
        const emptyFade = empty && fade(empty, '1')
        const sheet = panel.getAnimations().find(a => a instanceof CSSTransition && a.transitionProperty === 'height')
        if (!rowFade || !pinFade || !emptyFade || !sheet) continue
        const timings = [rowFade, pinFade, emptyFade, sheet].map(a => a.effect!.getComputedTiming())
        const opacity = Number(getComputedStyle(row).opacity)
        if (opacity < 0.9) return {
          durations: timings.map(t => Number(t.duration)),
          easing: timings.map(t => t.easing),
          offset: row.getBoundingClientRect().x - startX,
          opacityGap: Math.abs(opacity - Number(getComputedStyle(image).opacity)),
        }
      }
    }),
    page.getByRole('button', { name: 'Delete', exact: true }).click(),
  ])
  expect(exit).toBeDefined()
  for (const duration of exit!.durations) expect(duration).toBeCloseTo(416.708, 0)
  expect(new Set(exit!.easing).size).toBe(1)
  expect(exit!.easing[0]).toMatch(/^linear\(/)
  expect(exit?.offset).toBe(0)
  expect(exit?.opacityGap).toBeLessThan(0.02)
  await expect(row).toHaveCount(0)
  await expect(page.locator('.map-marker')).toHaveCount(0)
  await expect(page.locator('.pin-panel')).toHaveCSS('height', '240px')
  await expect(icon).toHaveAttribute('d', search!)
  await expect(title).toHaveCSS('color', 'rgb(115, 116, 120)')
  expect((await title.boundingBox())?.y).toBe(700)
  expect((await list.getByText('Your map pin list will show in here.').boundingBox())?.y).toBe(726)

  await page.reload()
  await expect(list).toHaveAttribute('aria-busy', 'false')
  await expect(list.getByText('Just a moment...')).toHaveCount(0)
  await expect(page.locator('.map-marker')).toHaveCount(0)
  await expect(row).toHaveCount(0)
  await expect(icon).toHaveAttribute('d', initialIcon!)
})

async function interruptLookups(page: Page, count: number, beforeRefresh: () => Promise<void>) {
  const pending = Promise.withResolvers<void>()
  await page.route('**/api/pins/*/address', async route => {
    await pending.promise
    await route.abort()
  }, { times: count })
  try {
    await beforeRefresh()
    await page.reload()
  } finally {
    pending.resolve()
  }
}

test('a refresh resumes only interrupted lookups whose pin has not moved elsewhere', async ({ page, account }) => {
  await login(page, account)
  const rows = page.locator('.pin-row')
  await interruptLookups(page, 2, async () => {
    await page.mouse.click(710, 390)
    await expect(rows.first()).toContainText('Finding address…')
    await page.mouse.click(810, 475)
    await expect(rows.nth(1)).toContainText('Finding address…')
    // Another tab moves the second pin while the original lookup is still pending.
    const second = await db.prisma.pin.findFirstOrThrow({
      where: { userId: account.id }, orderBy: { createdAt: 'desc' },
    })
    await db.prisma.pin.update({ where: { id: second.id }, data: { lat: -37.82 } })
  })
  await expect(rows.first()).toContainText('100 Flinders Street')
  await expect(rows.nth(1).getByRole('button', { name: /Retry address/ })).toBeEnabled()
})

test('server failures preserve saved pins, support address retry and restore failed deletes', async ({ page, account }) => {
  await login(page, account)
  await page.route('**/api/pins/*/address', route => route.abort(), { times: 1 })
  await page.mouse.click(710, 390)
  await expect(page.getByRole('button', { name: /Retry address/ })).toBeVisible()
  await page.reload()
  await expect(page.locator('#pin-rows')).toHaveAttribute('aria-busy', 'false')
  await page.getByRole('button', { name: /Retry address/ }).click()
  await expect(page.locator('.pin-row')).toContainText('100 Flinders Street')
  await page.route('**/api/pins/*', route => route.abort(), { times: 1 })
  await page.getByRole('button', { name: 'Delete Pin #1' }).click()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.locator('.map-marker')).toHaveCount(1)
  await expect(page.locator('.map-marker img')).toHaveCSS('opacity', '1')
  await expect(page.locator('.map-marker')).not.toHaveAttribute('inert')
  await expect(page.locator('.pin-row')).toHaveCSS('opacity', '1')
  await expect(page.getByRole('button', { name: 'Delete Pin #1' })).toBeEnabled()
  await expect(page.getByText('No Result Found')).toHaveCount(0)
  await page.route('**/api/pins', route => route.abort(), { times: 1 })
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('Showing saved pins')
  await expect(page.locator('.pin-row')).toContainText('100 Flinders Street')
  await expect(page.getByRole('button', { name: 'Delete Pin #1' })).toBeDisabled()
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.getByRole('alert')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Delete Pin #1' })).toBeEnabled()
})

test('restores a distant pin, supports keyboard controls and ignores blocked local storage', async ({ page, account }) => {
  await db.prisma.pin.create({ data: { userId: account.id, lat: 14.5995, lng: 120.9842, address: 'Manila' } })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Storage blocked', 'SecurityError') } })
  })
  await login(page, account)
  const pin = page.locator('.map-marker')
  await expect(pin).toBeInViewport({ ratio: 1 })
  expect((await pin.boundingBox())!.x).toBeGreaterThan(384)
  await pin.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('tooltip')).toContainText('Manila')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  const trash = page.getByRole('button', { name: 'Delete Pin #1' })
  await trash.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(trash).toBeFocused()
  await page.locator('.pin-map').focus()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(page.locator('.pin-row').last()).toContainText('100 Flinders Street')
  await expect(pin).toHaveCount(2)
  await page.reload()
  await expect(page.locator('#pin-rows')).toHaveAttribute('aria-busy', 'false')
  await expect(pin).toHaveCount(2)
})

test('a failed tile layer offers a working retry without changing pins', async ({ page, account }) => {
  await page.route('https://tile.openstreetmap.org/**', route => route.abort())
  await login(page, account)
  const retry = page.getByRole('button', { name: /Map unavailable/ })
  await expect(retry).toBeVisible()
  await page.route('https://tile.openstreetmap.org/**', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>',
  }))
  await retry.click()
  await expect(page.locator('.leaflet-tile-loaded').first()).toBeAttached()
  await expect(retry).toHaveCount(0)
  await expect(page.getByText('No Result Found')).toBeVisible()
})

test.describe('phone layouts', () => {
  test.skip(({ browserName }) => browserName === 'firefox', 'Firefox does not provide mobile viewport emulation.')
  test.use({ viewport: { width: 414, height: 800 }, isMobile: true, hasTouch: true })

  for (const [width, height] of [[414, 800], [896, 414]]) {
    test(`a second tap on the trash target cancels deletion at ${width} × ${height}`, async ({ page, account }) => {
      const address = '100 Flinders Street, Melbourne City Centre, City of Melbourne, Greater Melbourne, Victoria, 3000, Australia'
      const original = await db.prisma.pin.create({ data: { userId: account.id, lat: -37.82, lng: 144.96, address } })
      await page.setViewportSize({ width, height })
      await login(page, account)
      let deletes = 0
      page.on('request', request => { if (request.method() === 'DELETE') deletes++ })
      await page.locator('.map-marker').tap()
      await expect(page.locator('.pin-address')).toHaveText(address, { useInnerText: true })
      const trash = page.getByRole('button', { name: 'Delete Pin #1' })
      const cancel = page.getByRole('button', { name: 'Cancel' })
      await trash.tap({ trial: true })
      const target = (await trash.boundingBox())!
      const tap = () => page.touchscreen.tap(target.x + target.width / 2, target.y + target.height / 2)
      await tap()
      await expect(cancel).toBeFocused()
      const safe = (await cancel.boundingBox())!
      const remove = (await page.getByRole('button', { name: 'Delete', exact: true }).boundingBox())!
      expect(remove.x + remove.width).toBeLessThan(safe.x)
      expect(safe.x).toBeLessThanOrEqual(target.x)
      expect(safe.y).toBeLessThanOrEqual(target.y)
      expect(safe.x + safe.width).toBeGreaterThanOrEqual(target.x + target.width)
      expect(safe.y + safe.height).toBeGreaterThanOrEqual(target.y + target.height)
      await tap()
      await expect(trash).toBeFocused()
      await expect(page.locator('.pin-address')).toHaveText(address, { useInnerText: true })
      expect(deletes).toBe(0)
      expect(await db.prisma.pin.findUnique({ where: { id: original.id } })).toEqual(original)
    })
  }

  test('portrait demo pins stay tappable near controls and keep their full address in the selected row', async ({ page, account }) => {
    await login(page, account)
    const points = [[89, 196], [195, 301], [326, 273], [219, 409], [402, 388], [326, 469]]
    const markers = page.locator('.map-marker')
    const map = page.locator('.pin-map')
    const buttons = page.locator('.zoom-buttons')
    const credits = page.locator('.credits')
    const card = page.getByRole('tooltip')
    const address = '100 Flinders Street, Melbourne, Victoria, Australia'
    const selected = page.locator('.pin-row[data-selected="true"] .pin-address')

    // Start one keyboard pan above the demo points so the last two taps land on the map.
    for (const [i, [x, y]] of points.entries()) {
      await page.touchscreen.tap(x, y - 80)
      await expect(page.locator('.pin-address').nth(i)).toHaveAttribute('title', address)
    }
    await expect.poll(async () => (await buttons.boundingBox())?.y).toBe(378)
    const initial = await credits.boundingBox()
    await map.press('ArrowUp')
    await expect.poll(async () => (await buttons.boundingBox())?.y).toBe(273)
    await expect.poll(() => page.evaluate(positions => positions.map(([x, y]) =>
      document.elementFromPoint(x, y - 2)?.closest('.map-marker')?.getAttribute('aria-label')?.split('.')[0]
    ), points)).toEqual(points.map((_, i) => 'Pin #' + (i + 1)))
    await expect(credits.getByRole('link')).toBeInViewport({ ratio: 1 })

    await markers.first().tap()
    await expect(card.locator('p')).toHaveText(address)
    await expect(selected).toHaveText(address, { useInnerText: true })
    await expect(markers.nth(3)).toHaveCSS('opacity', '0.25')
    await markers.nth(3).tap()
    await expect(markers.nth(3)).toHaveCSS('opacity', '1')
    await expect(markers.first()).toHaveCSS('opacity', '0.25')
    await expect(card).toContainText('Pin #4')
    await expect(card).toHaveCSS('height', '66px')
    const box = (await card.boundingBox())!
    expect(box.x + box.width).toBeCloseTo(195, 0)
    expect(box.y).toBe(357)
    await expect(selected).toHaveText(address, { useInnerText: true })
    await expect(selected).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: 'Expand Pin Lists' }).tap()
    await expect(card).toHaveCount(0)
    await expect(selected).toHaveText(address, { useInnerText: true })
    await page.getByRole('button', { name: 'Show Pin #4 on map' }).tap()
    await expect(card).toHaveCSS('height', '66px')
    await markers.nth(3).tap()
    await expect(card).toHaveCount(0)
    await expect(markers.first()).toHaveCSS('opacity', '1')
    await map.press('ArrowDown')
    await expect.poll(() => credits.boundingBox()).toEqual(initial)
    await expect.poll(async () => (await buttons.boundingBox())?.y).toBe(378)
    await expect(markers).toHaveCount(6)

    // On a narrower phone, the compact card fits in the gap between #3 and #5.
    await page.setViewportSize({ width: 390, height: 844 })
    await page.reload()
    await expect(page.locator('#pin-rows')).toHaveAttribute('aria-busy', 'false')
    await markers.nth(4).tap()
    await expect(card).toContainText('Pin #5')
    await expect(card).toHaveCSS('height', '66px')
    const between = (await card.boundingBox())!
    const above = (await markers.nth(2).boundingBox())!
    const below = (await markers.nth(4).boundingBox())!
    expect(between.y).toBeGreaterThanOrEqual(above.y + above.height)
    expect(between.y + between.height).toBeLessThanOrEqual(below.y)
    expect(between.x + between.width).toBeGreaterThan(below.x)
    await expect(selected).toHaveText(address, { useInnerText: true })
  })

  test('a late address wraps into view on a small phone and stays visible after rotation', async ({ page, account }) => {
    await page.setViewportSize({ width: 320, height: 568 })
    await login(page, account)
    const addresses = page.locator('.pin-address')
    await page.touchscreen.tap(82, 125)
    await expect(addresses.first()).toContainText('100 Flinders Street')
    await page.touchscreen.tap(135, 177)
    await expect(addresses.nth(1)).toContainText('100 Flinders Street')

    const address = '100 Flinders Street, Melbourne City Centre, City of Melbourne, Greater Melbourne, Victoria, 3000, Australia'
    const pending = Promise.withResolvers<void>()
    await page.route('**/api/pins/*/address', async route => {
      const response = await route.fetch()
      const { pin } = await response.json()
      await pending.promise
      await route.fulfill({ response, json: { pin: { ...pin, address } } })
    }, { times: 1 })
    try {
      await page.touchscreen.tap(201, 261)
      await expect(addresses.nth(2)).toHaveText('Finding address…')
      await page.locator('.map-marker').nth(2).tap()
      await expect(page.getByRole('tooltip')).toContainText('Pin #3')
    } finally {
      pending.resolve()
    }
    await expect(addresses.nth(2)).toHaveText(address, { useInnerText: true })
    await expect(addresses.nth(2)).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('tooltip')).toHaveCSS('height', '66px')
    // The sheet uses 44dvh, so its edge can fall between CSS pixels.
    await expect.poll(() => page.locator('#pin-rows').evaluate(list =>
      list.scrollHeight - list.clientHeight - list.scrollTop)).toBeLessThan(1)
    await page.setViewportSize({ width: 844, height: 390 })
    await expect(page.locator('.board')).toHaveAttribute('data-layout', 'landscape')
    await expect(addresses.nth(2)).toHaveText(address, { useInnerText: true })
    await expect(addresses.nth(2)).toBeInViewport({ ratio: 1 })
    await expect(page.locator('.pin-row').nth(2)).toHaveCSS('height', '103px')
  })

  test('landscape keeps the full address in the selected row even when the map widens', async ({ page, account }) => {
    await page.setViewportSize({ width: 568, height: 320 })
    await login(page, account)
    await page.touchscreen.tap(430, 178)
    await expect(page.locator('.pin-row')).toContainText('100 Flinders Street')
    await page.getByRole('button', { name: 'Show Pin #1 on map' }).tap()
    const card = page.getByRole('tooltip')
    const address = page.locator('.pin-address')
    for (const [width, height] of [[568, 320], [896, 414]]) {
      await page.setViewportSize({ width, height })
      await expect(card).toBeInViewport({ ratio: 1 })
      await expect(card).toHaveCSS('width', '186px')
      await expect(card).toHaveCSS('height', '66px')
      await expect(card).not.toContainText('Flinders')
      await expect(address).toHaveText('100 Flinders Street, Melbourne, Victoria, Australia', { useInnerText: true })
      await expect(address).toHaveCSS('white-space', 'normal')
      await expect(address).toBeInViewport({ ratio: 1 })
      await expect(page.locator('.pin-row')).toHaveCSS('height', '86px')
    }
  })

  test('tapping a tooltip or dismissing a selection never saves an extra pin', async ({ page, account }) => {
    await page.setViewportSize({ width: 844, height: 390 })
    await login(page, account)
    const rows = page.locator('.pin-row')
    const markers = page.locator('.map-marker')
    const card = page.getByRole('tooltip')
    await page.touchscreen.tap(574, 160)
    await expect(rows.first()).toContainText('100 Flinders Street')
    await rows.first().locator('.row-target').tap()
    await expect(card).toContainText('Pin #1')
    await card.tap()
    await expect(rows).toHaveCount(1)
    await expect(rows.first()).toHaveAttribute('data-selected', 'true')
    await page.touchscreen.tap(595, 280)
    await expect(card).toHaveCount(0)
    await expect(rows.first()).toHaveAttribute('data-selected', 'false')
    await expect(markers).toHaveCount(1)
    await page.reload()
    await expect(page.locator('#pin-rows')).toHaveAttribute('aria-busy', 'false')
    await expect(markers).toHaveCount(1)

    // Once the selection is clear, a single tap can still add a pin.
    await markers.first().tap()
    await expect(card).toContainText('Pin #1')
    await page.touchscreen.tap(595, 280)
    await expect(card).toHaveCount(0)
    await page.touchscreen.tap(595, 280)
    await expect(rows.nth(1)).toContainText('100 Flinders Street')
    await expect(markers).toHaveCount(2)
  })

  test('the landscape sidebar follows marker taps from last to first without shifting rows', async ({ page, account }) => {
    await page.setViewportSize({ width: 896, height: 414 })
    await login(page, account)
    const rows = page.locator('.pin-row')
    const markers = page.locator('.map-marker')
    const card = page.getByRole('tooltip')
    const points = [[574, 160], [637, 222], [714, 206], [651, 286], [759, 274], [714, 322]]
    for (const [i, [x, y]] of points.entries()) {
      await page.touchscreen.tap(x, y)
      await expect(rows.nth(i)).toContainText('100 Flinders Street')
    }
    await page.reload()
    await expect(page.locator('#pin-rows')).toHaveAttribute('aria-busy', 'false')
    for (const i of [5, 0, 2, 3]) {
      await markers.nth(i).tap()
      const row = rows.nth(i)
      await expect(row).toHaveAttribute('data-selected', 'true')
      await expect(row).toBeInViewport({ ratio: 1 })
      await expect(row.locator('.pin-address')).toHaveText('100 Flinders Street, Melbourne, Victoria, Australia',
        { useInnerText: true })
      await expect(card).toContainText('Pin #' + (i + 1))
      await expect(card.locator('span')).toHaveText(await row.locator('.row-target span').last().innerText())
      await expect(card).toHaveCSS('width', '186px')
      await expect(card).toHaveCSS('height', '66px')
      await expect(card).toBeInViewport({ ratio: 1 })
      expect(await rows.evaluateAll(items => items.map(item => item.getBoundingClientRect().height))).toEqual(Array(6).fill(86))
    }
    // A narrower viewport can move a selected pin beyond the right edge of the map.
    await markers.nth(4).tap()
    await expect(card).toContainText('Pin #5')
    await page.setViewportSize({ width: 568, height: 320 })
    await expect(markers.nth(4)).toBeInViewport({ ratio: 1 })
    await expect(card).toBeInViewport({ ratio: 1 })
    await expect(rows.nth(4)).toBeInViewport({ ratio: 1 })
  })

  test('short landscape login fits, and the first pin stays above the growing sheet', async ({ page, account }) => {
    await page.setViewportSize({ width: 568, height: 320 })
    await page.goto('/')
    await expect(page.getByRole('button', { name: 'Log in' })).toBeInViewport({ ratio: 1 })
    await page.setViewportSize({ width: 320, height: 568 })
    await login(page, account)
    const top = (await page.locator('.pin-panel').boundingBox())!.y
    await page.touchscreen.tap(120, Math.floor(top - 9))
    await expect(page.locator('.pin-row')).toContainText('100 Flinders Street')
    const pin = (await page.locator('.map-marker').boundingBox())!
    expect(pin.y + pin.height).toBeLessThan((await page.locator('.pin-panel').boundingBox())!.y)
    await page.setViewportSize({ width: 568, height: 320 })
    await page.getByRole('button', { name: 'Show Pin #1 on map' }).tap()
    await expect(page.getByRole('tooltip')).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: 'Delete Pin #1' }).tap()
    await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: 'Cancel' }).tap()
    await expect(page.locator('.map-marker')).toHaveCount(1)
  })

  test('portrait sheet scrolls, expands and collapses on row tap, then survives rotation', async ({ page, account }) => {
    await login(page, account)
    const panel = page.locator('.pin-panel')
    const handle = page.locator('.sheet-handle')
    const rows = page.locator('.pin-row')
    await expect(panel).toHaveCSS('height', '240px')
    const points = [[100, 180], [205, 220], [285, 265], [145, 350], [313, 362], [212, 395]]
    for (const [i, [x, y]] of points.entries()) {
      await page.touchscreen.tap(x, y)
      await expect(rows).toHaveCount(i + 1)
      await expect(rows.last()).toContainText('100 Flinders Street')
    }
    await expect(panel).toHaveCSS('height', '320px')
    await expect.poll(() => page.locator('#pin-rows').evaluate(el => el.scrollTop)).toBeGreaterThan(0)
    await handle.tap()
    await expect(panel).toHaveCSS('height', '730px')
    await page.getByRole('button', { name: 'Show Pin #5 on map' }).tap()
    await expect(panel).toHaveCSS('height', '320px')
    await expect(page.getByRole('tooltip')).toContainText('Pin #5')
    await expect(page.getByRole('tooltip')).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('button', { name: 'Show Pin #5 on map' })).toHaveAttribute('aria-pressed', 'true')
    await page.setViewportSize({ width: 896, height: 414 })
    await expect(panel).toHaveCSS('width', '360px')
    await expect(panel).toHaveCSS('height', '344px')
    await page.getByRole('button', { name: 'Show Pin #2 on map' }).tap()
    await expect(page.getByRole('tooltip').filter({ hasText: 'Pin #2' })).toBeVisible()
    await expect(page.getByRole('tooltip')).toHaveCount(1)
    await expect(page.getByRole('tooltip')).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: 'Delete Pin #2' }).tap()
    await page.getByRole('button', { name: 'Delete', exact: true }).tap()
    await expect(page.locator('.map-marker')).toHaveCount(5)
    await expect(rows).toHaveCount(5)
  })

  async function dragPin(page: Page, from: number[], to: number[]) {
    const cdp = await page.context().newCDPSession(page)
    const [x, y] = from
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
    for (let i = 1; i <= 15; i++) {
      const point = { x: x + (to[0] - x) * i / 15, y: y + (to[1] - y) * i / 15 }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [point] })
    }
    await expect.poll(() => clearOfList(page)).toBe(true)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await cdp.detach()
  }

  function clearOfList(page: Page) {
    return page.locator('.map-marker').evaluate(el => {
      const marker = el.getBoundingClientRect()
      const panel = document.querySelector('.pin-panel')!.getBoundingClientRect()
      return marker.bottom <= panel.top || marker.left >= panel.right
    })
  }

  test('touch dragging a marker persists one updated pin', async ({ page, account, browserName }) => {
    test.skip(browserName !== 'chromium', 'Continuous touch events require Chromium.')
    await login(page, account)
    await page.touchscreen.tap(130, 220)
    const row = page.locator('.pin-row')
    await expect(row).toContainText('100 Flinders Street')
    const coords = row.locator('.row-target span').last()
    const before = await coords.innerText()
    await dragPin(page, [130, 196], [250, 256])
    await expect(coords).not.toHaveText(before)
    await expect(row).toContainText('100 Flinders Street')
    const after = await coords.innerText()
    await page.reload()
    await expect(page.locator('#pin-rows')).toHaveAttribute('aria-busy', 'false')
    await expect(page.locator('.map-marker')).toHaveCount(1)
    await expect(coords).toHaveText(after)
  })

  // Expected coordinates are the original map points under the pin tip, before any pan.
  for (const { layout, width, height, start, grip, end, lat, lng } of [
    { layout: 'portrait', width: 414, height: 800, start: [146, 272], grip: 24, end: [180, 546],
      lat: -37.9685607583, lng: 145.0064849854 },
    { layout: 'landscape', width: 896, height: 414, start: [618, 192], grip: 15, end: [350, 235],
      lat: -37.8661807853, lng: 144.6157836914 },
  ]) {
    test(`${layout} keeps a dragged pin clear of the list and resumes its lookup on reload`, async ({ page, account, browserName }) => {
      test.skip(browserName !== 'chromium', 'Continuous touch events require Chromium.')
      await page.setViewportSize({ width, height })
      await login(page, account)
      await page.touchscreen.tap(start[0], start[1])
      const address = page.locator('.pin-address')
      await expect(address).toContainText('100 Flinders Street')
      const saved = () => db.prisma.pin.findMany({ where: { userId: account.id } })
      const [original] = await saved()
      await interruptLookups(page, 1, async () => {
        await dragPin(page, [start[0], start[1] - grip], [end[0], end[1] - grip])
        await expect(address).toHaveText('Finding address…')
        expect(await clearOfList(page)).toBe(true)
        const [moved] = await saved()
        expect(moved.id).toBe(original.id)
        expect(moved.lat).toBeCloseTo(lat, 8)
        expect(moved.lng).toBeCloseTo(lng, 8)
        expect(moved.address).toBeNull()
      })
      await expect(address).toContainText('100 Flinders Street')
      await expect(page.locator('.map-marker')).toHaveCount(1)
      expect(await clearOfList(page)).toBe(true)
      expect(await saved()).toMatchObject([{
        id: original.id, lat: expect.closeTo(lat, 8), lng: expect.closeTo(lng, 8),
        address: expect.stringContaining('100 Flinders Street'),
      }])
      await page.locator('.map-marker').tap()
      await expect(page.getByRole('tooltip')).toContainText('Pin #1')
    })
  }

  test('touch dragging the sheet never creates a marker, and zoom controls do not drop pins', async ({ page, account, browserName }) => {
    test.skip(browserName !== 'chromium', 'Continuous touch events require Chromium.')
    await login(page, account)
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 207, y: 574 }] })
    for (const y of [550, 485, 410, 355, 290, 230, 175, 125]) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 207, y }] })
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await expect(page.locator('.sheet-handle')).toHaveAttribute('aria-expanded', 'true')
    await page.locator('.sheet-handle').tap()
    await expect(page.locator('.pin-panel')).toHaveCSS('height', '240px')
    await page.getByRole('button', { name: 'Zoom in' }).tap()
    await expect(page.locator('.map-marker')).toHaveCount(0)
    await expect(page.getByText('No Result Found')).toBeVisible()
  })
})
