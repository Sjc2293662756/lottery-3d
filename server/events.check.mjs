import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './event-fixture.mjs'
import { token } from './db.mjs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { migrate } from './migrate.mjs'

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
