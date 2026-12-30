import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { fixture } from './event-fixture.mjs'
import { token } from './db.mjs'

test('模拟预览与正式签到隔离，后台切换签到墙保留名单、签到码和独立抽奖场景', {timeout:150000}, async t => {
  const {origin, username, password, admin, client} = await fixture(t)
  const title = '聚光同行 · 品牌十周年庆典暨伙伴答谢之夜'
  const {id} = await admin('events', {title})
  const path = 'events/'+id
  const read = async () => (await admin(path)).event
  await admin(path+'/configure', {title, version:1, prizes:[{name:'幸运奖',count:1,everyTimeGet:1}]})
  const event = await read()
  await admin(path+'/open', event)
  const pair = await admin(path+'/pair', {})
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const wall = await browser.newPage()
  const demo = await browser.newPage()
  const errors = []
  const shots = '.playwright/events/'
  mkdirSync(shots, {recursive:true})
  for(const tab of [page,wall,demo]) tab.on('pageerror', err => errors.push(err.message))
  const select = id => page.locator('[data-wall-id="'+id+'"]')
  const publish = async id => {
    await select(id).click()
    await page.getByRole('button',{name:'发布全部设置'}).click()
    await expect(page.getByText('尚未发布')).toHaveCount(0,{timeout:10000})
    await expect(wall.locator('.wall')).toHaveAttribute('data-wall',id,{timeout:10000})
    await expect(wall.locator('.stage h1')).toHaveText(title)
    await expect(wall.locator('.wall-caption')).toContainText('2032')
    await expect(wall.locator('.qr svg')).toBeVisible()
    await expect(wall.locator('select,[data-wall-id]')).toHaveCount(0)
  }
  const inspect = async (scene,width,height) => {
    await wall.setViewportSize({width,height})
    await wall.waitForTimeout(550)
    expect(await wall.evaluate(() => {
      const box = selector => document.querySelector(selector).getBoundingClientRect()
      const stage = box('.stage'), ticket = box('aside'), qr = box('.qr svg'), tally = box('.tally')
      return (stage.right <= ticket.left + 1 || stage.bottom <= ticket.top + 1) &&
        ticket.right <= innerWidth + 1 && ticket.bottom <= innerHeight && ticket.top >= 0 &&
        qr.width >= 126 && qr.bottom < tally.top && document.documentElement.scrollWidth <= innerWidth
    })).toBeTruthy()
    await wall.screenshot({path:shots+'wall-'+scene+'-'+width+'.png'})
  }
  await wall.goto(origin+'/screen')
  await wall.locator('[name=code]').fill(pair.code)
  await wall.getByRole('button',{name:'连接大屏'}).click()
  await expect(wall.locator('.wall')).toHaveAttribute('data-wall','globe')
  const code = await wall.locator('.qr svg path').last().getAttribute('d')
  await page.goto(origin+'/admin/'+id+'/screen')
  await page.locator('[name=username]').fill(username)
  await page.locator('[name=password]').fill(password)
  await page.getByRole('button',{name:'登录'}).click()
  await expect(page.locator('.wall-gallery canvas')).toHaveCount(5)
  await page.locator('[name=wallYear]').fill('2032')
  await page.locator('[name=wallSpeed]').selectOption('fast')
  await page.locator('[name=wallRotate]').check()
  await select('film').click()
  const url = await page.locator('.wall-settings a.btn').getAttribute('href')
  const requests = []
  demo.on('request',r => { if(r.url().includes('/api/')) requests.push(r.url()) })
  await demo.clock.install()
  await demo.goto(origin+url)
  await expect(demo.locator('.wall')).toHaveAttribute('data-wall','film')
  await expect(demo.locator('h1')).toHaveText(title)
  await expect(demo.locator('.qr svg')).toHaveCount(0)
  await demo.clock.fastForward(31000)
  await expect(demo.locator('.wall')).toHaveAttribute('data-wall','lantern',{timeout:10000})
  expect(requests).toEqual([])
  await demo.close()
  await expect(wall.locator('.wall')).toHaveAttribute('data-wall','globe')
  await page.locator('[name=wallRotate]').uncheck()
  await publish('film')
  await expect(wall.locator('.tally strong')).toHaveText('0')
  const phone = await browser.newPage()
  await phone.goto(origin+'/h5/'+event.code)
  await phone.locator('[name=name]').fill('蓝晓')
  await phone.locator('summary').click()
  await phone.locator('[name=avatar]').setInputFiles('public/pwa-192.png')
  await phone.getByRole('button',{name:'签到并领取幸运号'}).click()
  await expect(phone.locator('.stub strong')).toHaveText('0001')
  await expect(wall.locator('.entrance')).toContainText('蓝晓',{timeout:10000})
  await inspect('film',1280,720)
  await phone.close()
  for (const name of ['周宁','宋月','赵一','杨帆']) {
    await client()('public/'+event.code+'/checkins',{name,requestId:token(24)})
  }
  await expect(wall.locator('.tally strong')).toHaveText('5')
  await expect(wall.locator('.entrance')).toContainText('杨帆',{timeout:12000})
  await expect(wall.locator('.entrance')).toBeEmpty({timeout:10000})
  for (const id of ['lantern','galaxy','photo']) {
    await publish(id)
    await expect(wall.locator('.tally strong')).toHaveText('5')
    await expect(wall.locator('.qr svg path').last()).toHaveAttribute('d',code)
    await inspect(id,1280,720)
  }
  await inspect('photo',390,844)
  await page.reload()
  await expect(select('photo')).toHaveAttribute('aria-pressed','true')
  await expect(page.locator('[name=wallYear]')).toHaveValue('2032')
  await expect(page.locator('[name=wallSpeed]')).toHaveValue('fast')
  for(const width of [1366,390]) {
    await page.setViewportSize({width,height:850})
    await page.locator('.wall-settings').screenshot({path:shots+'wall-settings-'+width+'.png'})
    expect(await page.evaluate(() => {
      const cards = [...document.querySelectorAll('.wall-gallery button')].map(btn=>btn.getBoundingClientRect())
      const options = document.querySelector('.wall-options').getBoundingClientRect()
      return document.documentElement.scrollWidth <= innerWidth && cards.every((a,i) =>
        a.bottom <= options.top && cards.slice(i+1).every(b => a.right<=b.left || a.bottom<=b.top))
    })).toBeTruthy()
  }
  await wall.setViewportSize({width:1280,height:720})
  await admin(path+'/lock',{...await read(),count:5})
  await expect(wall.locator('#primaryCta')).toBeEnabled({timeout:25000})
  await expect(wall.locator('#container')).toHaveAttribute('data-scene','corona')
  expect(errors).toEqual([])
})
