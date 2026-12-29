import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { createMeeting } from './meeting.mjs'
import { mkdirSync } from 'node:fs'
import { createServer } from 'node:net'

test('签到、审核、锁定、正式开奖、手机通知和工作人员核销', { timeout: 120000 }, async t => {
  const probe = createServer()
  await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise(resolve => probe.close(resolve))
  const origin = 'http://127.0.0.1:' + port
  const admin = 'test-admin-secret'
  const staff = 'test-staff-secret'
  const { app, close } = createMeeting({ file: ':memory:', origin, admin, staff })
  const server = app.listen(port, '127.0.0.1')
  t.after(() => { server.close(); close() })
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const desktop = await browser.newContext({ reducedMotion: 'reduce' })
  const page = await desktop.newPage()
  const phone = await browser.newPage({ viewport: { width: 390, height: 844 } })
  const worker = await browser.newPage({ viewport: { width: 360, height: 740 } })
  const wall = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = []
  mkdirSync('.playwright/meeting', { recursive: true })
  for (const tab of [page, phone, worker, wall]) {
    tab.setDefaultTimeout(12000)
    tab.on('pageerror', error => { errors.push(error.message); console.error(error) })
    tab.on('console', msg => { if (msg.type() === 'error') console.log(msg.text().slice(0,120)) })
  }
  async function capture(tab, name) {
    if (tab === wall || name.startsWith('globe')) {
      await tab.waitForFunction(() => {
        const canvas = document.querySelector('.sky canvas')
        if (!canvas || Math.abs(canvas.width - canvas.clientWidth * devicePixelRatio) > 1) return false
        const ctx = canvas.getContext('2d')
        return ctx.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data[3] > 0
      })
    }
    await tab.screenshot({ path: '.playwright/meeting/' + name + '.png', animations: 'disabled', fullPage: true })
    expect(await tab.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toEqual(true)
  }
  async function separate(tab, first, second) {
    const a = await tab.locator(first).boundingBox()
    const b = await tab.locator(second).boundingBox()
    expect(a.x + a.width <= b.x || a.y + a.height <= b.y || b.x + b.width <= a.x || b.y + b.height <= a.y, JSON.stringify({first,second,a,b})).toBeTruthy()
  }
  async function login(tab, password) {
    await tab.locator('[name=password]').fill(password)
    await tab.getByText('登录', { exact: true }).click()
  }
  try {
    await page.goto(origin)
    await page.locator('.config-btn').click()
    const upload = page.locator('input[accept=".txt,.csv,.xlsx"]')
    await upload.setInputFiles({ name: '名单.csv', mimeType: 'text/csv', buffer: Buffer.from('姓名,工号\n测试,123') })
    await expect(page.locator('.lottery-config-panel textarea')).toHaveValue(/测试/)
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 800 })
      const file = page.getByText('从文件导入名单', { exact: false })
      await file.scrollIntoViewIfNeeded()
      await capture(page, 'import-' + width)
      await separate(page, 'button:has-text("从文件导入名单")', 'button:has-text("微信签到管理")')
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.goto(origin + '/?meet=admin')
    await login(page, admin)
    await page.locator('[name=title]').fill('星光之夜')
    await page.getByText('生成签到二维码').click()
    const url = await page.getByText('预览手机页', { exact: false }).getAttribute('href')
    await wall.goto(origin + '/?meet=wall')
    await login(wall, admin)
    await expect(wall.locator('.empty-globe')).toBeVisible()
    await capture(wall, 'empty')
    await separate(wall, '.empty-globe', '.qr')
    await phone.goto(url)
    await phone.locator('[name=name]').fill('林晓')
    await capture(phone, 'join')
    await phone.locator('summary').click()
    await phone.locator('[name=avatar]').setInputFiles('public/pwa-192.png')
    await phone.locator('[name=wish]').fill('新年快乐！')
    await phone.locator('[name=department]').fill('技术部')
    await phone.getByText('签到并领取幸运号').click()
    await expect(phone.locator('.stub strong')).toHaveText('0001')
    await expect(wall.locator('.entrance')).toContainText('林晓')
    await wall.waitForTimeout(530)
    await capture(wall, 'arrival')
    await expect(wall.locator('.entrance')).toBeEmpty()
    await phone.reload()
    await expect(phone.locator('.stub strong')).toHaveText('0001')
    await page.getByText('允许上墙').click()
    await expect(page.getByText('撤下祝福')).toBeVisible()
    await expect(wall.locator('.marquee')).toContainText('新年快乐')
    await expect(wall.locator('.sky canvas')).toHaveAttribute('data-count', '1')
    for (const width of [1280, 390]) {
      for (const tab of [wall, page]) await tab.setViewportSize({ width, height: 800 })
      await capture(page, 'admin-' + width)
      await capture(wall, 'wall-' + width)
      await separate(page, '.summary', 'aside')
      await separate(page, '.actions', '.list')
      await separate(wall, '.stage', 'aside')
      await separate(wall, '.invitation', '.marquee')
    }
    await wall.setViewportSize({ width: 1280, height: 800 })
    await page.setViewportSize({ width: 1280, height: 820 })
    page.once('dialog', dialog => dialog.accept())
    await page.getByText('截止签到并锁定').click()
    await expect(wall.locator('.closing')).toBeVisible()
    await expect(wall.locator('#primaryCta')).toBeEnabled({ timeout: 20000 })
    const config = await wall.evaluate(() => JSON.parse(localStorage.getItem('___lottery_config___')))
    expect(config.roster[0].name).toBe('林晓 · 0001')
    expect(config.roster[0].avatar).toMatch(/^idb:/)
    expect(config.headerTitle).toBe('星光之夜')
    await wall.close()
    await page.getByText('进入抽奖舞台', { exact: false }).click()
    await expect(page.getByText('微信签到 · 已载入 1 人')).toBeVisible({ timeout: 12000 })
    await capture(page, 'settings')
    await page.setViewportSize({ width: 420, height: 760 })
    await capture(page, 'settings-narrow')
    await separate(page, '.config-header', '.panel-actions')
    await page.setViewportSize({ width: 1280, height: 820 })
    await page.locator('.panel-actions .primary').click()
    await page.locator('.confirm-btns .primary').click()
    await expect(page.locator('#primaryCta')).toBeEnabled({ timeout: 20000 })
    await page.locator('#primaryCta').click()
    await expect(page.locator('#primaryCta')).toHaveText('停 !', { timeout: 15000 })
    await page.locator('#primaryCta').click()
    await expect(phone.getByText('恭喜获得 幸运奖')).toBeVisible({ timeout: 25000 })
    await capture(phone, 'won')
    const response = await phone.request.get(origin + '/api/me?id=' + new URL(url).searchParams.get('id'))
    const { guest } = await response.json()
    await worker.goto(origin + '/?meet=redeem#' + guest.claim)
    await login(worker, staff)
    await worker.getByText('确认发放并核销').click()
    await expect(worker.getByText(/已核销/)).toBeVisible()
    await expect(phone.getByText('奖品已领取')).toBeVisible({ timeout: 8000 })
    await page.goto(origin + '/?meet=wall&demo=1')
    await expect(page.locator('.sky canvas')).toHaveAttribute('data-count', '60', { timeout: 12000 })
    await page.waitForTimeout(500)
    await capture(page, 'globe')
    await page.setViewportSize({ width: 390, height: 800 })
    await capture(page, 'globe-narrow')
    await separate(page, '.stage', 'aside')
    expect(errors).toEqual([])
  } catch (err) {
    for (const tab of [page, phone, worker]) console.log((await tab.locator('body').innerText()).slice(0, 360))
    throw err
  }
})
