import { test } from 'node:test'
import { chromium,expect } from '@playwright/test'
import { mkdirSync } from 'node:fs'
import { fixture } from './event-fixture.mjs'
import { token } from './db.mjs'

test('补领、同名筛选、手机主持台、加奖与统计', {timeout:130000}, async t=>{
  const {origin,username,password,admin,ids,client}=await fixture(t)
  const {id}=await admin('events',{title:'迎春晚会'})
  const path='events/'+id
  const read=async()=>admin(path)
  const e=(await read()).event
  await admin(path+'/open',e)
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  mkdirSync('.playwright/events',{recursive:true})
  const desk=await browser.newContext({reducedMotion:'reduce'})
  const page=await desk.newPage()
  const host=await desk.newPage()
  const screen=await browser.newPage({reducedMotion:'reduce'})
  const phone=await browser.newPage({viewport:{width:390,height:840}})
  const errors=[]
  const shot=async(tab,name)=>{
    for(const width of [1366,390]){
      await tab.setViewportSize({width,height:840})
      await tab.screenshot({path:'.playwright/events/'+name+width+'.png',fullPage:true})
      expect(await tab.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
      const buttons=await tab.locator('button:visible').evaluateAll(nodes=>nodes.filter(n=>!n.closest('.notice,.shade,.top,.rail')).map(n=>n.getBoundingClientRect().toJSON()))
      expect(buttons.every((a,i)=>buttons.slice(i+1).every(b=>a.right<=b.left+1||a.bottom<=b.top+1||b.right<=a.left+1||b.bottom<=a.top+1))).toBeTruthy()
    }
    await tab.setViewportSize({width:1366,height:840})
  }
  for(const tab of [page,host,screen,phone]){
    tab.setDefaultTimeout(15000)
    tab.on('pageerror',err=>errors.push(err.message))
    tab.on('dialog',d=>d.accept('现场核对'))
  }
  const button=(tab,name)=>tab.getByRole('button',{name,exact:true}).first()
  const open=section=>page.goto(origin+'/admin/'+id+'/'+section)
  try{
    await open('people')
    await page.locator('[name=username]').fill(username)
    await page.locator('[name=password]').fill(password)
    await button(page,'登录').click()
    await expect(page.locator('.metrics, .table')).toBeVisible()
    await screen.goto(origin+'/screen')
    await screen.locator('[name=code]').fill((await admin(path+'/pair',{})).code)
    await button(screen,'连接大屏').click()
    await expect(screen.locator('.wall')).toBeVisible()
    for(const name of ['王青','王青','秦岭'])await client()('public/'+e.code+'/checkins',{name,requestId:token(24)})
    await page.reload()
    await button(page,'筛选同名 · 2').click()
    await expect(page.locator('tbody tr')).toHaveCount(2)
    await shot(page,'duplicates')
    await button(page,'补领凭证').click()
    await expect(page.locator('.recovery svg')).toBeVisible()
    await shot(page,'recovery')
    await button(page,'关闭补领码').click()
    const p=(await read()).people[0]
    const recovery=await admin(path+'/recover',{pid:p.id,reason:'核对完成'})
    await phone.goto(origin+'/h5/'+e.code+'#recover='+recovery.key)
    await button(phone,'确认在本机领取').click()
    await expect(phone.locator('.stub strong')).toHaveText('0001')
    await host.goto(origin+'/control/'+id)
    await expect(button(host,'跳过排队动画，全部上墙')).toBeEnabled({timeout:16000})
    await button(host,'跳过排队动画，全部上墙').click()
    await admin(path+'/lock',{...(await read()).event,count:3})
    await expect(screen.locator('#primaryCta')).toBeEnabled({timeout:24000})
    await expect(button(host,'开始抽奖')).toBeEnabled({timeout:18000})
    await shot(host,'host')
    await button(host,'展示奖品').click()
    await expect(screen.locator('.show-overlay')).toContainText('幸运奖')
    await button(host,'关闭展示').click()
    await expect(screen.locator('.show-overlay')).toHaveCount(0)
    await button(host,'暂停开抽').click()
    await button(host,'恢复开抽').click()
    await button(host,'开始抽奖').click()
    await expect(screen.locator('#primaryCta')).toHaveText('停 !',{timeout:20000})
    await button(host,'停止并开奖').click()
    await expect.poll(async()=>(await read()).awards.length,{timeout:24000}).toBe(1)
    await button(host,'幸运榜').click()
    await expect(screen.locator('.roll strong')).toHaveCount(1)
    await shot(screen,'ranking')
    await button(host,'关闭展示').click()
    await open('awards')
    await expect(page.locator('.report')).toBeVisible()
    await shot(page,'awards')
    await open('overview')
    await page.locator('.extra summary').click()
    await page.locator('.extra [name=name]').fill('特别奖')
    await button(page,'创建加奖场次').click()
    await page.waitForURL('**/screen')
    const bonusId=page.url().split('/')[4]
    ids.add(bonusId)
    expect((await admin('events/'+bonusId)).people.length).toBe(2)
    await open('settings')
    await button(page,'立即备份').click()
    await expect(page.getByText('加密备份完成')).toBeVisible()
    expect(errors).toEqual([])
  }catch(error){
    for(const p of [page,host,screen,phone])console.log((await p.locator('body').innerText()).slice(0,350))
    throw error
  }
})
