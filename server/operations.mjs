import {hash, token} from './db.mjs'
import {check, text, lockSnapshot, validatePrizes} from './domain.mjs'

const DAY=86400000
export function setTicket(res,options,event,ticket) {
  // 未结束的活动使用滚动会话，活动结束后与本场领取截止时间一致。
  const maxAge=event.claim_until ? event.claim_until.getTime()-Date.now() : 90*DAY
  if(maxAge>0)res.cookie('ticket_'+event.id,ticket,{...options,maxAge})
}

export function issueCode(sign,id,ticket,now) {
  const until=(Math.floor(now/30000)+1)*30000
  return {claim:id+'.'+until+'.'+sign(id+':'+until+':'+ticket),validFor:until-now}
}

export async function recover(tx,event,body) {
  check(event && event.status!=='archived' && (!event.claim_until || event.claim_until>Date.now()),'活动已结束或链接无效',410)
  const item=await tx.one('SELECT pid FROM ticket_recovery WHERE event_id=? AND digest=? AND expires_at>UTC_TIMESTAMP(3) FOR UPDATE',event.id,hash(text(body.key,64,true)))
  check(item,'补领链接已失效，请联系负责人重新核对',410)
  const ticket=token(32)
  await tx.run('UPDATE participants SET ticket=? WHERE event_id=? AND id=?',hash(ticket),event.id,item.pid)
  await tx.run('DELETE FROM ticket_recovery WHERE event_id=? AND pid=?',event.id,item.pid)
  await tx.audit(event.id,'guest','完成凭证找回',item.pid)
  return ticket
}

export async function recoveryLink(tx,e,b,username) {
  const reason=text(b.reason,120,true)
  check(e.mode==='scan' && (!e.claim_until || e.claim_until>Date.now()),'当前不支持补领',409)
  const p=await tx.one('SELECT num FROM participants WHERE event_id=? AND id=? AND ticket IS NOT NULL',e.id,b.pid)
  check(p,'未找到原始个人票',404)
  const key=token(24)
  await tx.run('DELETE FROM ticket_recovery WHERE event_id=? AND pid=?',e.id,b.pid)
  await tx.run('INSERT INTO ticket_recovery VALUES(?,?,?,DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 5 MINUTE))',e.id,b.pid,hash(key))
  await tx.audit(e.id,username,'签发一次性补领码',p.num+' '+reason)
  return {key,code:e.code}
}

export async function bonus(tx,e,b,username,directory) {
  check(['live','finished'].includes(e.status) && !e.pending,'请先完成主场开奖并核对结果',409)
  check(!await tx.one('SELECT event_id FROM additional_draws WHERE event_id=?',e.id),'请从主场发起加奖',409)
  const source=await tx.one('SELECT revision,correction FROM runs WHERE event_id=?',e.id)
  check(source && !source.correction && source.revision===b.revision,'主场有更正或版本变化，请重新核对',409)
  const prior=await tx.run('SELECT e.status FROM events e JOIN additional_draws d ON e.id=d.event_id WHERE d.parent_id=?',e.id)
  check(prior.every(a=>['finished','archived'].includes(a.status)),'请先结束上一批加奖',409)
  check(['remaining','all'].includes(b.scope),'请选择加奖范围')
  const prize=validatePrizes([b.prize],directory)[0]
  const id=token(), title=text(b.title,50,true)
  const appearance={...e.appearance,sceneByPrize:{}}
  await tx.run("INSERT INTO events(id,code,title,mode,status,prizes,appearance,created_at) VALUES(?,?,?,?,'open',?,?,UTC_TIMESTAMP(3))",
    id,token(),title,e.mode,JSON.stringify([prize]),JSON.stringify(appearance))
  await tx.run('INSERT INTO additional_draws VALUES(?,?,?,?)',id,e.id,b.scope,source.revision)
  // 沿用原参与者标识与幸运号。子场没有签到入口，手机凭证仍由原活动持有。
  const filtered=b.scope==='remaining' ? ' AND NOT EXISTS (SELECT 1 FROM awards w LEFT JOIN additional_draws d ON d.event_id=w.event_id WHERE w.active_pid=p.id AND (w.event_id=p.event_id OR d.parent_id=p.event_id))' : ''
  await tx.run('INSERT INTO participants(event_id,id,num,name,employee_id,department,avatar,created_at) SELECT ?,p.id,p.num,p.name,p.employee_id,p.department,p.avatar,p.created_at FROM participants p WHERE p.event_id=? AND p.eligible=1'+filtered,id,e.id)
  const snapshot=await lockSnapshot(tx,{id,title,prizes:[prize]})
  await tx.run('INSERT INTO event_roles SELECT ?,username,permission FROM event_roles WHERE event_id=?',id,e.id)
  await tx.audit(id,username,'独立加奖批次',e.id+' · '+b.scope+' · '+snapshot.count+' 人')
  return {id}
}

export async function review(tx,e,b,username) {
  const a=await tx.one('SELECT id,state FROM awards WHERE event_id=? AND id=? FOR UPDATE',e.id,b.awardId)
  check(a?.state==='redeemed','仅能复核已核销记录',409)
  if(b.decision==='request'){
    const reason=text(b.reason,160,true)
    await tx.run('INSERT INTO claim_reviews VALUES(?,?,?,?,UTC_TIMESTAMP(3),NULL,NULL)',a.id,e.id,username,reason)
    return '申请复核 '+a.id+' '+reason
  }
  check(['reject','approve'].includes(b.decision),'无效的复核决定')
  const item=await tx.one('SELECT * FROM claim_reviews WHERE award_id=? FOR UPDATE',a.id)
  check(item && !item.decision && item.requested_by!==username,'请由其他负责人审批未处理的申请',409)
  if(b.decision==='approve'){
    // 仅纠正误操作，不撤销中奖、不回收奖池。清除旧请求回执，防止复用原请求再次核销。
    await tx.run("UPDATE awards SET state='issued',redeemed=NULL,redeemed_by=NULL WHERE id=?",a.id)
    await tx.run("UPDATE receipts SET response=JSON_OBJECT('revoked',true) WHERE event_id=? AND fingerprint=?",e.id,hash(a.id))
  }
  await tx.run('UPDATE claim_reviews SET decision=?,reviewer=? WHERE award_id=?',b.decision,username,a.id)
  return (b.decision==='approve'?'确认未发实物并恢复待领 ':'驳回复核 ')+a.id
}
