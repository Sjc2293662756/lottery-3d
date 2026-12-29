// 旧 SQLite 始终只读。正式迁移只对已停写的完整备份执行。
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { resolve, join } from 'node:path'
import { homedir } from 'node:os'
import { poolFor, transaction, folder, hash, token } from './db.mjs'
import { image, check } from './domain.mjs'

export async function migrate(pool,directory,file,apply=false) {
  const src=new DatabaseSync(file,{readOnly:true})
  let rows,events
  try {
    src.exec('BEGIN')
    check(src.prepare('PRAGMA quick_check').get().quick_check==='ok','旧库完整性检查失败')
    events=src.prepare('SELECT * FROM event').all()
    rows=src.prepare('SELECT * FROM guest ORDER BY num').all()
  }finally{src.close()}
  check(events.length<=1 && (events.length || !rows.length),'源数据库活动归属不明')
  if(!events.length) return {result:'空库'}
  const [event]=events
  check(/^[a-f0-9]{48}$/.test(event.id),'无效活动标识')
  const digest=hash(JSON.stringify([event,rows]))
  const summary={count:rows.length,winners:rows.filter(p=>p.prize).length,redeemed:rows.filter(p=>p.redeemed).length}
  const ids=new Set()
  for(const p of rows){
    check(Number.isSafeInteger(p.num) && p.num>0 && p.name && p.ticket && (!p.redeemed || p.prize),'请核对旧名单或中奖数据')
    if(p.employeeId) {
      check(!ids.has(p.employeeId),'存在重复工号')
      ids.add(p.employeeId)
    }
  }
  return transaction(pool,async tx=>{
    const exists=await tx.one('SELECT legacy_hash FROM events WHERE id=? FOR UPDATE',event.id)
    if(exists){
      check(exists.legacy_hash===digest,'目标活动已存在且源数据不一致，停止迁移')
      return {...summary,result:'已迁移，未重复写入'}
    }
    if(!apply) return {...summary,result:'只读预检通过'}
    // 旧库没有完整奖项映射与随机流水，有历史结果的活动只用于查账与发奖。
    const historical=event.locked || event.revision || summary.winners
    await tx.run('INSERT INTO events(id,code,title,mode,status,next_num,roster_version,prizes,appearance,legacy_hash) VALUES(?,?,?,?,?,?,?,?,?,?)',
      event.id,event.id,event.title,'scan',historical?'finished':'draft',(rows.at(-1)?.num||0)+1,rows.length,
      JSON.stringify(historical?[]:[{id:token(),name:'幸运奖',count:1,everyTimeGet:1,presentation:'standard'}]),'{}',digest)
    for(const p of rows){
      const pid=token()
      await tx.run('INSERT INTO participants(event_id,id,num,name,employee_id,department,avatar,wish,approved,ticket,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
        event.id,pid,p.num,p.name,p.employeeId||null,p.department||'',image(directory,p.avatar),p.wish||'',p.approved,hash(p.ticket),new Date(p.created))
      if(p.prize) await tx.run('INSERT INTO awards(id,event_id,pid,prize_id,prize,draw_index,state,legacy_claim,redeemed) VALUES(?,?,?,?,?,?,?,?,?)',
        token(),event.id,pid,'legacy',p.prize,0,p.redeemed?'redeemed':'issued',p.claim?hash(p.claim):null,p.redeemed?new Date(p.redeemed):null)
    }
    const saved=await tx.run('SELECT p.num,p.name,p.employee_id,p.ticket,a.prize,a.redeemed FROM participants p LEFT JOIN awards a ON p.event_id=a.event_id AND p.id=a.pid WHERE p.event_id=? ORDER BY p.num',event.id)
    check(saved.length===rows.length && saved.every((s,i)=>{
      const p=rows[i]
      return s.num===p.num && s.name===p.name && s.employee_id===(p.employeeId||null) && s.ticket===hash(p.ticket) && s.prize===p.prize && (s.redeemed?.getTime()??null)===p.redeemed
    }),'目标对账失败，已回滚')
    await tx.audit(event.id,'migration','迁入旧库','旧版本 '+event.revision+'，已领 '+summary.redeemed+'，人员 '+summary.count)
    return {...summary,result:historical?'已迁为历史活动':'已迁为草稿，请核对奖项后开放'}
  })
}
if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const apply=process.argv.includes('--apply')
  check(!apply || process.env.EVENTS_SQLITE_BACKUP,'写入前请设置 EVENTS_SQLITE_BACKUP 指向停写的备份')
  const pool=poolFor()
  try {console.log(await migrate(pool,folder,process.env.EVENTS_SQLITE_BACKUP || join(homedir(),'.lottery-3d','meeting','meeting.sqlite'),apply))}
  finally {await pool.end()}
}
