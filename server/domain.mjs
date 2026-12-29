import { mkdirSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { hash, token } from './db.mjs'

export function check(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), { status, safe:true })
}
export function text(value, limit, required = false) {
  check(typeof value === 'string' && value.length <= limit && !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(value), '内容过长或包含控制字符')
  check(!required || value.trim(), '请填写必填项')
  return value.trim()
}
export function image(directory, value) {
  if (!value) return null
  check(typeof value === 'string' && value.length <= 500000 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+$/.test(value), '请使用压缩后的 JPEG 图片')
  const bytes = Buffer.from(value.split(',')[1], 'base64')
  const id = hash(bytes)
  const dir = join(directory,'media')
  mkdirSync(dir,{recursive:true,mode:0o700})
  const path = join(dir,id)
  if (!existsSync(path)) writeFileSync(path,bytes,{flag:'wx',mode:0o600})
  return id
}
export function validatePrizes(prizes, directory, previous = []) {
  check(Array.isArray(prizes) && prizes.length > 0 && prizes.length <= 100, '请设置 1 至 100 个奖项')
  const list = prizes.map(p => {
    check(Number.isSafeInteger(p.count) && p.count > 0 && p.count <= 100000 && Number.isSafeInteger(p.everyTimeGet) &&
      p.everyTimeGet > 0 && p.everyTimeGet <= p.count, '每轮人数与总数应为正整数，每轮人数不能超过总数')
    const prior = previous.find(item => item.id === p.id)
    const img = p.img === prior?.img ? prior?.img : image(directory,p.img)
    return { id:prior?.id || token(),name:text(p.name,64,true),count:p.count,everyTimeGet:p.everyTimeGet,
      presentation:p.presentation === 'ceremonial' ? 'ceremonial':'standard', img:img ?? null }
  })
  check(new Set(list.map(p => p.id)).size === list.length,'奖项编号重复')
  return list
}
export function person(p) {
  return {name:text(p.name,64,true), employeeId:text(p.employeeId ?? '',64) || null, department:text(p.department ?? '',64), wish:text(p.wish ?? '',120)}
}
export async function insertGuest(db,e,p,ticket=null,avatar=null) {
  const id = token()
  const num = e.next_num++
  await db.run('INSERT INTO participants(event_id,id,num,name,employee_id,department,avatar,wish,ticket,created_at) VALUES(?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(3))',
    e.id,id,num,p.name,p.employeeId,p.department,avatar,p.wish,ticket)
  return { id,num }
}
export async function rosterChanged(db,e) {
  await db.run('UPDATE events SET next_num=?,roster_version=roster_version+1 WHERE id=?',e.next_num,e.id)
}
export async function lockSnapshot(db,e) {
  const members = await db.run('SELECT id,num,name,avatar FROM participants WHERE event_id=? AND eligible=1 ORDER BY num',e.id)
  check(members.length,'还没有有效参与者')
  check(e.prizes.reduce((sum,p) => sum+p.count,0) <= members.length,'奖项总数超过有效人数，请先调整')
  const snapshot = { title:e.title, members, prizes:e.prizes }
  const id = token()
  await db.run('INSERT INTO runs(event_id,id,snapshot) VALUES(?,?,?)',e.id,id,JSON.stringify(snapshot))
  await db.run("UPDATE events SET status='locked',version=version+1 WHERE id=?",e.id)
  return { id, count:members.length }
}
export const publicEvent = e => ({
  id:e.id, title:e.title, mode:e.mode, status:e.status, code:e.code,
  version:e.version, rosterVersion:e.roster_version, styleVersion:e.style_version,
  appearance:e.appearance, locked:Number(!['draft','open'].includes(e.status)),
})
// 奖品在结果发布事务中创建。后续轮次的待同步标记和大屏心跳不影响已提交的奖品。
export function claimBlockReason(event, award) {
  if (!award) return '尚无已同步的中奖记录，请核对幸运号或等待结果同步'
  if (award.state === 'redeemed') return '该奖品已核销，请勿重复发放'
  if (award.state === 'void') return '中奖记录已作废，领奖码已失效'
  if (award.state === 'held') return '该奖品已冻结，请等待工作人员完成更正'
  if (award.state !== 'issued') return '该奖品尚未确认，请等待结果同步'
  if (event.status === 'archived') return '活动已归档，不能再核销'
  if (event.status !== 'live' && event.status !== 'finished') return '活动尚未开始抽奖'
  if (event.claim_until && event.claim_until.getTime() <= Date.now()) return '领取期限已过，请联系活动负责人'
  if (event.paused) return '管理员已暂停发奖，请在恢复发奖后重新查验'
  return null
}

export async function publish(db,e,run,body) {
  const {revision,binding,winners,correctionId} = body
  check(Array.isArray(winners) && Number.isSafeInteger(revision) && revision>0,'无效的结果版本')
  check(text(binding,128,true) === run.binding,'本机与正式场次不符',409)
  const fingerprint = hash(JSON.stringify(winners))
  if (revision === run.revision) {
    const prev = await db.one('SELECT content_hash FROM publications WHERE event_id=? AND revision=?',e.id,revision)
    check(prev?.content_hash === fingerprint,'结果版本冲突',409)
    return {revision}
  }
  check(revision>run.revision && run.revision === body.base,'结果已过期，请核对',409)
  check((correctionId || null)===(run.correction?.id || null),'请先处理待确认更正',409)
  const before = await db.run("SELECT id,pid,prize_id,draw_index,state FROM awards WHERE event_id=? AND state<>'void' FOR UPDATE",e.id)
  const remaining = new Map(before.map(item=>[item.pid,item]))
  const people = new Set(run.snapshot.members.map(p=>p.id))
  const prizes = new Map(run.snapshot.prizes.map(p=>[p.id,{ ...p }]))
  for (const w of winners) {
    const p = prizes.get(w.prizeId)
    check(p && people.delete(w.pid) && --p.count>=0 && Number.isSafeInteger(w.drawIndex) && w.drawIndex>=0,'名单、奖项或名额与快照不符',409)
    const old = remaining.get(w.pid)
    if (old) {
      check(old.prize_id===p.id && old.draw_index===w.drawIndex && old.state!=='held','中奖记录不允许直接替换',409)
      remaining.delete(w.pid)
    } else {
      check(!run.correction,'更正期间不能新增中奖',409)
      await db.run('INSERT INTO awards(id,event_id,pid,prize_id,prize,draw_index,issued) VALUES(?,?,?,?,?,?,UTC_TIMESTAMP(3))',token(),e.id,w.pid,p.id,p.name,w.drawIndex)
    }
  }
  for (const old of remaining.values()) {
    check(run.correction && old.state==='held' && run.correction.targets.includes(old.pid),'不能移除已领取或未申请更正的中奖',409)
    await db.run("UPDATE awards SET state='void' WHERE id=?",old.id)
  }
  check(Number.isSafeInteger(body.logLength) && body.logLength>0 && winners.every(w=>w.drawIndex<body.logLength),'抽奖流水长度不符')
  const previous=await db.one('SELECT log_length FROM publications WHERE event_id=? AND revision=?',e.id,run.revision)
  check(!previous || body.logLength>=previous.log_length,'不能回退已发布的流水',409)
  await db.run('INSERT INTO publications(event_id,revision,content_hash,log_length) VALUES(?,?,?,?)',e.id,revision,fingerprint,body.logLength)
  await db.run('UPDATE runs SET revision=?,correction=NULL WHERE event_id=?',revision,e.id)
  await db.run('UPDATE events SET pending=0,last_seen=UTC_TIMESTAMP(3) WHERE id=?',e.id)
  return {revision}
}
