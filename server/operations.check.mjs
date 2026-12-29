import {test} from 'node:test'
import assert from 'node:assert/strict'
import {fixture} from './event-fixture.mjs'
import {token,hash} from './db.mjs'
import {readBackup,restore} from './backup.mjs'
import {join} from 'node:path'

test('备份加密、完整性校验、非空库保护和换密撤销会话',async t=>{
  const {admin,client,username,password,pool,directory}=await fixture(t)
  const {id}=await admin('events',{title:'备份验证'})
  const report=await admin('backup',{})
  const path=join(directory,'backups',report.latest)
  const items=await readBackup(path,hash(password))
  assert.ok(items.some(i=>i.table==='events'&&i.row.id===id))
  assert.ok(!items.some(i=>i.table==='sessions'))
  await assert.rejects(()=>readBackup(path,token()))
  await assert.rejects(()=>restore(pool,directory,items),/空库/)
  const newPassword=token()
  await admin('password',{currentPassword:'错误',newPassword},403)
  await admin('password',{currentPassword:password,newPassword})
  await admin('events',null,401)
  await client()('sessions',{username,password:newPassword})
})

test('补领一次性、换码、动态领奖、分批加奖和双人复核',async t=>{
  let time=1800000000000
  const {admin,client,db}=await fixture(t,{now:()=>time})
  const {id}=await admin('events',{title:'测试场'})
  const path='events/'+id
  const e=(await admin(path)).event
  await admin(path+'/open',e)
  const old='public/'+e.code
  const one=client(),two=client(),newPhone=client()
  await one(old+'/checkins',{requestId:token(24),name:'小明',department:'研发'})
  const opened=(await admin(path)).event
  await admin(path+'/rotate',opened)
  const current='public/'+(await admin(path)).event.code
  assert.notEqual(current,old)
  await two(old,null,410)
  assert.equal((await one(old)).guest.num,1)
  await two(current+'/checkins',{requestId:token(24),name:'小明'})
  const data=await admin(path)
  const pid=data.people[0].id
  await admin(path+'/lock',{...data.event,count:2})
  const screen='screen/'+id+'/'
  const device=client()
  await device('pair',await admin(path+'/pair',{}))
  const snapshot=await device(screen+'snapshot',{})
  const base={epoch:snapshot.epoch,runId:snapshot.id,binding:token(),revision:1}
  await device(screen+'bind',base)
  await device(screen+'results',{...base,base:0,revision:2,logLength:1,winners:[{pid,prizeId:e.prizes[0].id,drawIndex:0}]})
  const expired=(await one(current)).guest.claim
  time+=31000
  await admin('claims',{code:expired},410)
  const first=(await one(current)).guest.claim
  const recovery=await admin(path+'/recover',{pid,reason:'已核对证件'})
  await newPhone(current+'/recover',recovery)
  await client()(current+'/recover',recovery,410)
  assert.equal((await one(current)).guest,undefined)
  await admin('claims',{code:first},410)
  const code=(await newPhone(current)).guest.claim
  const win=await admin('claims',{code})
  assert.equal(win.department,'研发')
  const confirmation={confirm:true,awardId:win.id,code,requestId:token()}
  await admin('claims',confirmation)
  await admin(path+'/review',{awardId:win.id,decision:'request',reason:'误触未发放'})
  await admin(path+'/review',{awardId:win.id,decision:'approve'},409)
  const worker='owner_'+token(5),password=token()
  try {
    await admin('accounts',{username:worker,password})
    await admin(path+'/role',{username:worker,permission:'owner'})
    const owner=client()
    await owner('sessions',{username:worker,password})
    await owner(path+'/review',{awardId:win.id,decision:'approve'})
    await admin('claims',confirmation,409)
    assert.equal((await admin('claims',{code})).state,'issued')
  }finally{
    await db.run('DELETE FROM sessions WHERE username=?',worker)
    await db.run('DELETE FROM event_roles WHERE username=?',worker)
    await db.run('DELETE FROM accounts WHERE username=?',worker)
  }
  const bonus=await admin(path+'/bonus',{title:'加奖一',scope:'remaining',revision:2,prize:{name:'追加',count:1,everyTimeGet:1}})
  const child=await admin('events/'+bonus.id)
  assert.deepEqual(child.people.map(p=>p.num),[2])
  const next=client()
  await next('pair',await admin('events/'+bonus.id+'/pair',{}))
  const url='screen/'+bonus.id+'/'
  const run=await next(url+'snapshot',{})
  const binding={epoch:run.epoch,runId:run.id,binding:token(),revision:1}
  await next(url+'bind',binding)
  await next(url+'results',{...binding,base:0,revision:2,logLength:1,winners:[{pid:child.people[0].id,prizeId:child.event.prizes[0].id,drawIndex:0}]})
  const extra=(await two(current)).guest
  assert.equal(extra.prize,'追加')
  assert.equal((await admin('claims',{code:extra.claim})).num,2)
  assert.equal((await admin(path)).event.revision,2)
})
