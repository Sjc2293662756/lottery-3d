import {test} from 'node:test'
import {chromium,expect} from '@playwright/test'
import {mkdirSync} from 'node:fs'
import {fixture} from './event-fixture.mjs'

test('三端联调：建场、配对、签到、名单过滤、开奖、核销、导入与活动隔离',{timeout:180000},async t=>{
  const {origin,username,password,ids,admin}=await fixture(t)
  const browser=await chromium.launch()
  t.after(()=>browser.close())
  mkdirSync('.playwright/events',{recursive:true})
  const errors=[]
  const make=async(width=1366)=>{
    const p=await browser.newPage({viewport:{width,height:840},reducedMotion:'reduce'})
    p.setDefaultTimeout(13000)
    p.on('pageerror',e=>{console.error(e.message);errors.push(e.message)})
    p.on('dialog',d=>d.accept('现场核对完成'))
    return p
  }
  const page=await make()
  const wall=await make()
  const mobile=await make(390)
  const worker=await make(390)
  const shot=async(p,name)=>{
    await p.screenshot({path:'.playwright/events/'+name+'.png',fullPage:true})
    expect(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
  }
  const separate=async(p,first,second)=>{
    const a=await p.locator(first).first().boundingBox()
    const b=await p.locator(second).first().boundingBox()
    expect(a.x+a.width<=b.x+.5 || a.y+a.height<=b.y+.5 || b.x+b.width<=a.x+.5 || b.y+b.height<=a.y+.5).toBeTruthy()
  }
  const login=async p=>{
    await p.locator('[name=username]').fill(username)
    await p.locator('[name=password]').fill(password)
    await p.getByRole('button',{name:'登录'}).click()
  }
  const press=(p,name)=>p.getByRole('button',{name,exact:true}).first().click()
  const both=async(name)=>{
    for(const width of [1366,390]){
      await page.setViewportSize({width,height:840})
      await shot(page,name+width)
      if(await page.locator('.rail').count()) await separate(page,'.rail','.surface')
    }
    await page.setViewportSize({width:1366,height:840})
  }
  try {
    await page.goto(origin+'/admin')
    await expect(page.locator('.login-panel')).toBeVisible()
    await both('login')
    await login(page)
    await expect(page.locator('.banner')).toBeVisible()
    await both('list')
    await press(page,'新建活动')
    await page.locator('[name=title]').fill('星光之夜 · 迎新年会')
    await press(page,'创建活动')
    await page.waitForURL('**/overview')
    const id=page.url().split('/')[4]
    ids.add(id)
    const info=async()=>admin('events/'+id)
    const e=(await info()).event
    await page.goto(origin+'/admin/'+id+'/prizes')
    await page.getByLabel('总数').fill('3')
    await page.getByLabel('每轮人数').fill('3')
    await both('prizes')
    await press(page,'保存奖项')
    await expect(page.locator('.notice')).toHaveText('已保存')
    await press(page,'开放活动')
    await expect(page.locator('.status.open')).toBeVisible()
    const lock=page.getByRole('button',{name:'截止并锁定名单'})
    await expect(lock).toBeDisabled()
    await page.goto(origin+'/admin/'+id+'/screen')
    await press(page,'生成配对码')
    const pair=await page.locator('.paircode').innerText()
    await wall.goto(origin+'/screen')
    await wall.locator('[name=code]').fill(pair)
    await press(wall,'连接大屏')
    await expect(wall.locator('.empty-globe')).toBeVisible()
    await shot(wall,'wall')
    const people=[mobile,await make(390),await make(390),await make(390)]
    for(const [n,p] of people.entries()){
      await p.goto(origin+'/h5/'+e.code)
      await p.locator('[name=name]').fill(['林晓','测试重复','林晓','沈月'][n])
      if(n===0)await shot(p,'phone')
      if(n===2){
        await p.locator('summary').click()
        await p.locator('[name=department]').fill('技术部')
        await p.locator('[name=wish]').fill('新年快乐！')
        await p.locator('[name=avatar]').setInputFiles('public/pwa-192.png')
      }
      await press(p,'签到并领取幸运号')
      await expect(p.locator('.stub strong')).toHaveText('000'+(n+1))
    }
    await page.goto(origin+'/admin/'+id+'/people')
    await page.locator('tbody tr').nth(1).getByText('编辑').click()
    await page.locator('[name=eligible]').selectOption('no')
    await page.locator('[name=reason]').fill('重复报名')
    await press(page,'保存人员')
    await expect(page.getByText('重复报名')).toBeVisible()
    await both('people')
    await page.goto(origin+'/admin/'+id+'/checkin')
    await press(page,'允许上墙')
    await expect(wall.locator('.marquee')).toContainText('新年快乐')
    await page.goto(origin+'/admin/'+id+'/overview')
    await expect(page.locator('.metrics')).toBeVisible()
    await both('overview')
    await separate(page,'.stack','.invite')
    // 详情请求中断时仍保留旧统计，关闭提示和网络恢复事件都不能提前解除只读。
    await expect(lock).toBeEnabled()
    const details='**/api/v1/events/'+id
    const warning=page.locator('.sync-warning')
    let writes=0
    page.on('request',req=>{if(req.method()==='POST')writes++})
    await page.route(details,route=>route.abort('connectionclosed'))
    await expect(warning.getByRole('alert')).toBeVisible({timeout:9000})
    await expect(warning.getByRole('status')).toContainText(/上次同步 \d+:\d+:\d+/)
    await expect(page.getByText('状态待确认')).toBeVisible()
    await expect(lock).toBeDisabled()
    await expect(page.locator('.metrics strong').first()).toHaveText('4')
    for(const width of [1366,390]){
      await page.setViewportSize({width,height:840})
      await shot(page,'offline'+width)
      await separate(page,'.sync-warning','.section-title')
      await separate(page,'.sync-warning > div:first-child','.sync-warning .actions')
    }
    await press(page,'关闭连接提示')
    await expect(warning.getByRole('alert')).toHaveCount(0)
    await expect(warning.getByRole('status')).toBeVisible()
    await expect(lock).toBeDisabled()
    await page.unroute(details)
    await press(page,'立即重试')
    await expect(warning).toHaveCount(0)
    await expect(lock).toBeEnabled()
    await page.context().setOffline(true)
    await expect(lock).toBeDisabled()
    await page.route(details,route=>route.abort('connectionclosed'))
    await page.context().setOffline(false)
    await expect(warning.getByRole('alert')).toContainText('无法连接')
    await expect(lock).toBeDisabled()
    await page.unroute(details)
    await expect(warning).toHaveCount(0,{timeout:9000})
    await expect(lock).toBeEnabled()
    expect(writes).toBe(0)
    await page.setViewportSize({width:1366,height:840})
    await press(page,'截止并锁定名单')
    await expect(wall.locator('#primaryCta')).toBeEnabled({timeout:30000})
    const cfg=await wall.evaluate(id=>JSON.parse(localStorage.getItem('___lottery_config___:'+id)),id)
    expect(cfg.roster.map(p=>p.name)).toEqual(['林晓 · 0001','林晓 · 0003','沈月 · 0004'])
    expect(cfg.roster[1].avatar).toMatch(/^idb:/)
    await wall.context().setOffline(true)
    await wall.locator('#primaryCta').click()
    await expect(wall.locator('#primaryCta')).toHaveText('停 !',{timeout:14000})
    await wall.locator('#primaryCta').click()
    await expect(wall.locator('.lottery-wrap')).toHaveAttribute('data-stage-phase','presenting',{timeout:20000})
    expect((await info()).awards.length).toBe(0)
    await wall.context().setOffline(false)
    await expect(people[2].getByText(/恭喜获得/)).toBeVisible({timeout:25000})
    await expect(people[1].getByText(/未列入/)).toBeVisible()
    await shot(people[2],'winner')
    const {guest}=await (await people[2].request.get(origin+'/api/v1/public/'+e.code)).json()
    await worker.goto(origin+'/h5/redeem#'+guest.claim)
    await login(worker)
    await press(worker,'确认发放并核销')
    await expect(people[2].getByText('奖品已领取')).toBeVisible({timeout:10000})
    expect((await info()).awards.filter(a=>a.state==='redeemed').length).toBe(1)
    await wall.getByText('回到待机',{exact:true}).click()
    await wall.locator('.more-btn').click()
    await wall.locator('.fairness-btn').click()
    const download=wall.waitForEvent('download')
    await press(wall,'下载验证文件')
    const file=await download
    const backup='.playwright/events/restore.json'
    await file.saveAs(backup)
    await wall.close()
    await admin('events/'+id+'/revoke',{})
    const next=await admin('events/'+id+'/pair',{})
    const replacement=await make()
    await replacement.goto(origin+'/screen')
    await replacement.locator('[name=code]').fill(next.code)
    await press(replacement,'连接大屏')
    await replacement.locator('input[type=file]').setInputFiles(backup)
    await expect(replacement.locator('#primaryCta')).toBeVisible({timeout:20000})
    expect(await replacement.evaluate(id=>JSON.parse(localStorage.getItem('___lottery___:'+id)).cardListWinAll.length,id)).toBe(3)
    await page.goto(origin+'/admin')
    await press(page,'新建活动')
    await page.locator('[name=title]').fill('全员活动')
    await page.locator('[name=mode]').selectOption('import')
    await press(page,'创建活动')
    await page.waitForURL('**/overview')
    const id2=page.url().split('/')[4]
    ids.add(id2)
    await page.goto(origin+'/admin/'+id2+'/people')
    await page.locator('input[type=file]').setInputFiles({name:'名单.csv',mimeType:'text/csv',buffer:Buffer.from('姓名,工号,部门\n李明,001,财务\n李明,002,行政')})
    await press(page,'确认导入')
    await expect(page.locator('tbody tr')).toHaveCount(2)
    expect((await info()).people.length).toBe(4)
    expect(errors).toEqual([])
  }catch(error){
    for(const tab of [page,wall,mobile,worker].filter(tab=>!tab.isClosed())){
      console.log(tab.url().split('#')[0],(await tab.locator('body').innerText()).slice(0,350))
    }
    throw error
  }
})
