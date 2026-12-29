import { test } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { fixture } from './event-fixture.mjs'
import { token } from './db.mjs'

test('场景由后台发布，正式展示和独立彩排只读，换场不改变抽奖结果', { timeout: 100000 }, async t => {
  const { origin, username, password, admin, client } = await fixture(t)
  const title = '星光之夜 · 年度盛典'
  const { id } = await admin('events', { title })
  const path = 'events/'+id
  const read = async () => (await admin(path)).event
  const prizes = ['特等奖','幸运奖'].map(name => ({name, count: 1, everyTimeGet: 1}))
  await admin(path+'/configure', {title, prizes, version: 1})
  const e = await read()
  await admin(path+'/open', e)
  for (const name of ['林晓','孙宇','李娜']) {
    await client()('public/'+e.code+'/checkins', {name, requestId:token(24)})
  }
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const desk = await browser.newContext({reducedMotion:'reduce'})
  const page = await desk.newPage()
  const wall = await browser.newPage({reducedMotion:'reduce'})
  const shots = '.playwright/events/'
  mkdirSync(shots, {recursive:true})
  const checkScene = async (tab, scene) => {
    await expect(tab.locator('#container')).toHaveAttribute('data-scene',scene,{timeout:18000})
    await expect(tab.locator('#primaryCta')).toBeEnabled({timeout:10000})
    await expect(tab.locator('.appearance-btn, .appearance-drawer')).toHaveCount(0)
    await expect(tab.getByText(/切换场景|轮播展示|停止轮播/)).toHaveCount(0)
  }
  const choose = scene => page.locator('[data-scene-id="'+scene+'"]').click()
  const publish = async () => {
    await page.getByRole('button',{name:'发布到大屏'}).click()
    await expect(page.getByText('尚未发布')).toHaveCount(0,{timeout:8000})
  }
  await page.goto(origin+'/admin/'+id+'/screen')
  await page.locator('[name=username]').fill(username)
  await page.locator('[name=password]').fill(password)
  await page.getByRole('button',{name:'登录'}).click()
  await expect(page.locator('.scene-gallery canvas')).toHaveCount(12)
  await choose('lantern')
  const scope = page.getByLabel('设置范围')
  await scope.selectOption(e.prizes[0].id)
  await choose('fireworks')
  await publish()
  expect((await read()).appearance.sceneByPrize[e.prizes[0].id]).toBe('fireworks')
  await page.reload()
  await expect(page.locator('[data-scene-id="lantern"]')).toHaveAttribute('aria-pressed','true')
  for (const width of [1366,390]) {
    await page.setViewportSize({width,height:850})
    await page.screenshot({path:shots+'scenes-'+width+'.png',fullPage:true})
    expect(await page.evaluate(() => {
      const buttons = [...document.querySelectorAll('.scene-gallery button')].map(btn => btn.getBoundingClientRect())
      const settings = document.querySelector('.appearance-settings .box:last-child').getBoundingClientRect()
      const gallery = document.querySelector('.scene-gallery').getBoundingClientRect()
      return document.documentElement.scrollWidth <= innerWidth &&
        (gallery.right<=settings.left || gallery.bottom<=settings.top) &&
        buttons.every((a,i) => a.width>0 && buttons.slice(i+1).every(b => a.right<=b.left || a.bottom<=b.top))
    })).toBeTruthy()
  }
  const rehearsal = await desk.newPage()
  await rehearsal.goto(origin+'/screen/'+id+'?mode=rehearsal')
  await checkScene(rehearsal,'lantern')
  await rehearsal.locator('.prize-item').first().click()
  await checkScene(rehearsal,'fireworks')
  expect(await rehearsal.evaluate(id=>localStorage.getItem('___lottery___:'+id),id)).toBeNull()
  await rehearsal.close()

  const pair = await admin(path+'/pair',{})
  await wall.goto(origin+'/screen')
  await wall.locator('[name=code]').fill(pair.code)
  await wall.getByRole('button',{name:'连接大屏'}).click()
  await expect(wall.locator('.wall')).toBeVisible()
  await wall.evaluate(id=>localStorage.setItem('___lottery_appearance___:'+id,
    JSON.stringify({sceneId:'original',sceneByPrize:{'幸运奖':'newspaper'}})),id)
  await admin(path+'/lock',{...await read(),count:3})
  await checkScene(wall,'lantern')
  await wall.locator('.prize-item').first().click()
  await checkScene(wall,'fireworks')
  await wall.screenshot({path:shots+'screen-readonly.png'})
  await page.setViewportSize({width:1366,height:840})
  await scope.selectOption(e.prizes[0].id)
  await page.getByText('恢复跟随全场').click()
  await publish()
  await checkScene(wall,'lantern')
  await wall.locator('#primaryCta').click()
  await expect(wall.locator('#primaryCta')).toHaveText('停 !',{timeout:15000})
  await choose('evolution')
  await publish()
  await wall.waitForResponse(response=>response.url().endsWith('/heartbeat'))
  await expect(wall.locator('#container')).toHaveAttribute('data-scene','lantern')
  await wall.locator('#primaryCta').click()
  await checkScene(wall,'evolution')
  await expect(wall.locator('.lottery-wrap')).toHaveAttribute('data-stage-phase','presenting')
  const progress = () => wall.evaluate(id=>localStorage.getItem('___lottery___:'+id),id)
  const result = await progress()
  expect(JSON.parse(result).drawLog).toHaveLength(1)
  await choose('landscape')
  await publish()
  await checkScene(wall,'landscape')
  expect(await progress()).toEqual(result)
  await choose('original')
  await page.locator('.appearance-settings summary').click()
  await page.getByLabel('待机形态').selectOption('grid')
  await page.getByLabel('待机自动轮播').uncheck()
  await publish()
  await checkScene(wall,'original')
  if (await wall.locator('.lottery-win-banner').isVisible()) await wall.locator('.lottery-win-banner').click()
  await wall.getByText('回到待机',{exact:true}).click()
  await expect(wall.locator('.lottery-wrap')).toHaveAttribute('data-stage-phase','idle')
  await expect(wall.getByText('展示全部',{exact:true})).toHaveCount(0)
  const look = await wall.evaluate(id=>JSON.parse(localStorage.getItem('___lottery_appearance___:'+id)),id)
  expect(look.idleLayout).toBe('grid')
  expect(look.autoShowcase).toBe(false)
  await wall.reload()
  await checkScene(wall,'original')
  expect(await progress()).toEqual(result)
})
