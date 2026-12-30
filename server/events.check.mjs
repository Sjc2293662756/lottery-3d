import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './event-fixture.mjs'
import { token } from './db.mjs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { migrate } from './migrate.mjs'

test('后台场景按活动和奖项 ID 隔离，支持复制、重排、移除及版本冲突保护', async t => {
  const { admin, client } = await fixture(t)
  const { id } = await admin('events', { title: '场景配置测试' })
  const path = 'events/' + id
  const read = async () => (await admin(path)).event
  const prize = { name: '同名奖', count: 1, everyTimeGet: 1 }
  await admin(path+'/configure', { version: 1, title: '场景配置测试', prizes: [prize, prize] })
  const e = await read()
  const [a, b] = e.prizes
  const body = { styleVersion: e.styleVersion, theme: 'festive', music: 'auto', sceneId: 'lantern', sceneByPrize: { [b.id]: 'newspaper' } }
  await client()(path+'/appearance', body, 401)
  const wall = {wallScene:'photo', wallYear:'2031', wallSpeed:'fast', wallRotate:true}
  for (const invalid of [{wallScene:'unknown'}, {wallYear:2027}, {wallYear:'27'}, {wallSpeed:'rush'}, {wallRotate:'0'}]) {
    await admin(path+'/appearance', {...body,...invalid}, 400)
  }
  await admin(path+'/appearance', { ...body, sceneId: 'missing' }, 400)
  await admin(path+'/appearance', { ...body, sceneByPrize: { [b.id]: 'missing' } }, 400)
  await admin(path+'/appearance', { ...body, sceneByPrize: { unknown: 'lantern' } }, 409)
  await admin(path+'/appearance', {...body,...wall})
  await admin(path+'/appearance', body, 409)
  const saved = await read()
  assert.equal(saved.version, e.version)
  assert.equal(saved.rosterVersion, e.rosterVersion)
  assert.equal(saved.appearance.sceneId, 'lantern')
  for(const [key,value] of Object.entries(wall)) assert.equal(saved.appearance[key], value)
  assert.deepEqual(saved.appearance.sceneByPrize, body.sceneByPrize)
  await admin(path+'/configure', { version: saved.version, title: e.title, prizes: [b, a] })
  const ordered = await read()
  assert.deepEqual(ordered.appearance.sceneByPrize, body.sceneByPrize)
  const copy = await admin('events', { title: '复制测试', source: id })
  const other = (await admin('events/'+copy.id)).event
  assert.notEqual(other.prizes[0].id, b.id)
  assert.equal(other.appearance.wallScene, 'photo')
  assert.deepEqual(other.appearance.sceneByPrize, { [other.prizes[0].id]: 'newspaper' })
  await admin(path+'/configure', { version: ordered.version, title: e.title, prizes: [a] })
  assert.deepEqual((await read()).appearance.sceneByPrize, {})
})

test('旧库迁移、旧中奖码、重复导入和已领奖保护',async t=>{
  const {pool,directory,admin,ids}=await fixture(t)
  const file=join(directory,'old.sqlite')
  const db=new DatabaseSync(file)
  const id=token(24)
  ids.add(id)
  const stamp=Date.now()
  const claim=token(24)
  db.exec('CREATE TABLE event(id,title,locked,revision); CREATE TABLE guest(num,name,employeeId,department,avatar,wish,approved,ticket,prize,claim,redeemed,created)')
  db.prepare('INSERT INTO event VALUES(?,?,1,2)').run(id,'旧年会')
  db.prepare('INSERT INTO guest VALUES(3,?,NULL,NULL,NULL,NULL,0,?,?,?,?,?)').run('林晓',token(24),'幸运奖',claim,stamp,stamp)
  db.close()
  assert.equal((await migrate(pool,directory,file)).count,1)
  await admin('events/'+id,null,404)
  assert.equal((await migrate(pool,directory,file,true)).redeemed,1)
  assert.match((await migrate(pool,directory,file,true)).result,/未重复/)
  const item=await admin('claims',{code:claim})
  assert.equal(item.num,3)
  assert.equal(item.state,'redeemed')
})

test('跨活动隔离、并发发号、排除后按冻结映射开奖、核销与更正互斥',async t=>{
  const {admin,client}=await fixture(t)
  const phone=client()
  const devices=[]
  for(const title of ['晚会甲🌟','晚会乙']){
    const {id}=await admin('events',{title})
    const event='events/'+id
    const e=(await admin(event)).event
    await admin(event+'/open',e)
    const device=client()
    const pair=await admin(event+'/pair',{})
    await device('pair',pair)
    await client()('pair',pair,409)
    await client()('screen/'+id,null,403)
    const path='public/'+e.code
    const join=path+'/checkins'
    const body={name:'李明',employeeId:'001',requestId:token(24)}
    await phone(join,body)
    await phone(join,body)
    await client()(join,{...body,requestId:token(24)},409)
    await client()(join,{name:'同名',requestId:token(24)})
    const target=client()
    await target(join,{name:'李明',requestId:token(24)})
    const old=await admin(event)
    await Promise.all(Array.from({length:20},(_,i)=>client()(join,{name:'嘉宾'+i,requestId:token(24)})))
    await admin(event+'/lock',{...old.event,count:3},409)
    const fresh=await admin(event)
    assert.deepEqual(fresh.people.map(p=>p.num),Array.from({length:23},(_,i)=>i+1))
    await admin(event+'/participant',{...fresh.event,...fresh.people[1],pid:fresh.people[1].id,eligible:false,reason:'重复'})
    const ready=await admin(event)
    await admin(event+'/lock',{...ready.event,count:22})
    await client()(join,{name:'迟到',requestId:token(24)},409)
    const screen='screen/'+id+'/'
    const run=await device(screen+'snapshot',{})
    assert.equal(run.snapshot.members[1].num,3)
    const base={runId:run.id,binding:token(),epoch:run.epoch,revision:1}
    await device(screen+'bind',base)
    const pid=run.snapshot.members[1].id
    const winners=[{pid,prizeId:e.prizes[0].id,drawIndex:0}]
    const publication={...base,base:0,revision:2,winners,logLength:1}
    await device(screen+'results',publication)
    await device(screen+'results',publication)
    await device(screen+'results',{...publication,winners:[]},409)
    assert.equal((await phone(path)).guest.prize,undefined)
    const code=(await target(path)).guest.claim
    const award=await admin('claims',{code})
    assert.equal(award.num,3)
    const hold=await device(screen+'hold',{...base,base:2,targets:[pid],reason:'复核'})
    await admin('claims',{code,awardId:award.id,requestId:token(),confirm:true},409)
    await device(screen+'cancel',{...base,revision:2,correctionId:hold.id})
    const results=await Promise.all([1,2].map(()=>admin('claims',{code,awardId:award.id,requestId:token(),confirm:true},null)))
    assert.deepEqual(results.sort(),[200,409])
    await device(screen+'hold',{...base,base:2,targets:[pid],reason:'作废'},409)
    devices.push({device,id,path})
  }
  await devices[0].device('screen/'+devices[1].id,null,403)
  assert.equal((await phone(devices[0].path)).guest.num,1)
})

test('角色隔离、导入批次复用、人工发放与结束归档',async t=>{
  const {admin,client,db}=await fixture(t)
  const username='staff_'+token(6)
  const password=token()
  await admin('accounts',{username,password})
  const staff=client()
  try{
    const {id}=await admin('events',{title:'领奖权限测试',mode:'import'})
    const path='events/'+id
    await staff('sessions',{username,password})
    await staff(path,null,403)
    await admin(path+'/role',{username,permission:'staff'})
    assert.equal((await staff(path)).people,undefined)
    await staff(path+'/open',{},403)
    const e=(await admin(path)).event
    const rows=[{name:'同名',employeeId:'001'},{name:'同名',employeeId:'002'}]
    const preview=await admin(path+'/preview',{...e,rows})
    const input={...e,rows,batch:preview.batch,requestId:token()}
    await admin(path+'/import',input)
    await admin(path+'/import',input)
    const loaded=await admin(path)
    assert.equal(loaded.people.length,2)
    await admin(path+'/open',loaded.event)
    await admin(path+'/lock',{...(await admin(path)).event,count:2})
    const device=client()
    await device('pair',await admin(path+'/pair',{}))
    const screen='screen/'+id+'/'
    const stage=await device(screen+'snapshot',{})
    const base={epoch:stage.epoch,runId:stage.id,revision:1,binding:token()}
    await device(screen+'bind',base)
    const result={...base,base:0,revision:2,logLength:1,winners:[{drawIndex:0,pid:loaded.people[1].id,prizeId:e.prizes[0].id}]}
    await device(screen+'results',result)
    const lookup={eventId:id,manual:true,num:2}
    await db.run('UPDATE events SET last_seen=NULL, pending=1 WHERE id=?', id)
    assert.match((await staff('claims',{...lookup,num:1},404)).error,/尚无已同步/)
    const award=await staff('claims',lookup)
    const claim={...lookup,confirm:true,requestId:token(),awardId:award.id}
    await admin(path+'/pause',{paused:true})
    assert.match((await staff('claims',lookup)).blocked,/暂停发奖/)
    assert.match((await staff('claims',claim,409)).error,/暂停发奖/)
    await admin(path+'/pause',{paused:false})
    await staff('claims',claim)
    await staff('claims',claim)
    await device(screen+'heartbeat',{...base,revision:2})
    await admin(path+'/finish',{...(await admin(path)).event,reason:'已完成'})
    await admin(path+'/archive',{...(await admin(path)).event,reason:'已对账'})
    await admin(path+'/participant',{name:'迟到'},409)
    const cleanup='archive/'+id+'/clear'
    await staff(cleanup,{title:e.title},403)
    await admin(cleanup,{title:'其他活动'},409)
    assert.ok((await admin(cleanup,{title:e.title})).backup)
    await admin(path,null,404)
    await admin('accounts',{username,enabled:false})
    await staff(path,null,401)
  }finally{
    await db.run('DELETE FROM sessions WHERE username=?',username)
    await db.run('DELETE FROM event_roles WHERE username=?',username)
    await db.run('DELETE FROM accounts WHERE username=?',username)
  }
})

test('核销以服务器已发布的单笔奖品为准，离线或其他轮次待同步不影响已确认记录', async t => {
  const {admin,client,db}=await fixture(t)
  const {id}=await admin('events',{title:'发奖隔离测试'})
  const path='events/'+id
  const read=async()=> (await admin(path)).event
  const e=await read()
  await admin(path+'/configure',{...e,prizes:[{...e.prizes[0],count:3}]})
  await admin(path+'/open',await read())
  const phones=[client(),client(),client()]
  const mobile='public/'+e.code
  for(const [i,p] of phones.entries()) await p(mobile+'/checkins',{name:'嘉宾'+i,requestId:token(24)})
  await admin(path+'/lock',{...await read(),count:3})
  const screen='screen/'+id+'/'
  const device=client()
  await device('pair',await admin(path+'/pair',{}))
  const run=await device(screen+'snapshot',{})
  const base={runId:run.id,binding:token(),epoch:run.epoch,revision:1}
  await device(screen+'bind',base)
  const winners=run.snapshot.members.map((p,i)=>({pid:p.id,prizeId:e.prizes[0].id,drawIndex:i}))
  const publish=(from,to,rows,correctionId)=>device(screen+'results',{
    ...base,base:from,revision:to,winners:rows,logLength:to-1,correctionId,
  })
  await publish(0,3,winners.slice(0,2))
  const ticket=async i=>(await phones[i](mobile)).guest
  const inspect=async i=>{
    const {claim:code}=await ticket(i)
    const award=await admin('claims',{code})
    return {code,awardId:award.id,requestId:token(),confirm:true}
  }
  const first=await inspect(0)
  const second=await inspect(1)
  await device(screen+'heartbeat',{...base,revision:4})
  await db.run('UPDATE events SET last_seen=DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 3 MINUTE) WHERE id=?',id)
  assert.equal((await read()).pending,true)
  assert.equal((await ticket(2)).claim,undefined)
  assert.match((await admin('claims',{code:'invalid'},404)).error,/领奖码无效/)
  await admin(path+'/pause',{paused:true})
  assert.equal((await ticket(0)).claim,null)
  assert.match((await ticket(0)).blocked,/暂停发奖/)
  assert.match((await admin('claims',first,409)).error,/暂停发奖/)
  await admin(path+'/pause',{paused:false})
  assert.equal((await admin('claims',first)).state,'redeemed')
  assert.match((await admin('claims',{...first,requestId:token()},409)).error,/已核销/)
  await publish(3,4,winners)
  const third=await inspect(2)
  const hold=await device(screen+'hold',{...base,base:4,targets:[winners[1].pid],reason:'复核'})
  assert.match((await ticket(1)).blocked,/冻结/)
  assert.match((await admin('claims',second,409)).error,/冻结/)
  await publish(4,5,[winners[0],winners[2]],hold.id)
  assert.match((await admin('claims',second,409)).error,/作废/)
  await admin(path+'/finish',{...await read(),reason:'对账完成'})
  await db.run('UPDATE events SET claim_until=DATE_SUB(UTC_TIMESTAMP(3), INTERVAL 1 DAY) WHERE id=?',id)
  assert.match((await admin('claims',third,409)).error,/期限已过/)
  await admin(path+'/archive',{...await read(),reason:'停止领取'})
  assert.match((await admin('claims',third,409)).error,/已归档/)
  assert.equal((await admin(path)).awards.filter(w=>w.state==='redeemed').length,1)
})
