import { setTicket, issueCode, recover, recoveryLink, bonus, review } from './operations.mjs'
import { signupHandler } from './signups.mjs'
import { backupService } from './backup.mjs'
import { controlRoom } from './control.mjs'
import { material } from './materials.mjs'
import express from 'express'
import { remapScenes, validateAppearance } from './appearance.mjs'
import { rateLimit } from 'express-rate-limit'
import { readFileSync } from 'node:fs'
import { join,resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHmac } from 'node:crypto'
import { folder, root, hash, token, transaction, poolFor, queries, matches, secret } from './db.mjs'
import { check, text, person, insertGuest, rosterChanged, validatePrizes, publicEvent, lockSnapshot, publish, claimBlockReason } from './domain.mjs'

const cookie = (req,key) => req.headers.cookie?.split(/;\s*/).find(c => c.startsWith(key+'='))?.slice(key.length+1) || ''
const roles = ['owner','operator','host','staff']
const only = (role,...allowed) => check(role==='owner' || allowed.includes(role),'当前账号没有该操作权限',403)
const checkVersion = (e,b) => check(b.version===e.version && b.rosterVersion===e.roster_version,'活动或名单已更新，请刷新核对',409)
const editable = e => check(['draft','open'].includes(e.status),'活动已锁定，不能再修改名单和规则',409)
const guestFields = 'id,num,name,employee_id AS employeeId,department,eligible,reason,wish,approved,created_at AS created'
const current = (db,id) => db.one('SELECT * FROM events WHERE id=? FOR UPDATE',id)
const nextStatus = { open:['draft','open'], finish:['live','finished'], archive:['finished','archived'] }


export function createEvents({pool, directory=folder, origin, signingKey, now=Date.now}) {
  check(signingKey?.length>=32,'缺少服务密钥')
  const sign = x => createHmac('sha256',signingKey).update(x).digest('hex')
  const url = new URL(origin)
  check(url.origin===origin && (url.protocol==='https:' || ['localhost','127.0.0.1'].includes(url.hostname)),'请配置 HTTPS 站点根地址')
  const app = express()
  const api = express.Router()
  const db = queries(pool)
  const backups=backupService(pool,directory,signingKey)
  app.locals.backups=backups
  const options = {httpOnly:true,secure:url.protocol==='https:',sameSite:'lax',path:'/api',maxAge:86400000}
  const limit = max => rateLimit({windowMs:60000,limit:max,message:{error:'请求频繁，请稍后重试'}})
  app.disable('x-powered-by')
  app.use((_req,res,next)=>{
    res.set({'X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY','Referrer-Policy':'no-referrer'})
    next()
  })
  app.use('/api/v1',api)
  api.use((req,res,next)=>{
    res.set('Cache-Control','no-store')
    check(req.headers.host===url.host,'请使用配置的访问地址',403)
    if(req.method!=='GET') check(req.headers.origin===origin && req.is('application/json'),'无效请求来源',403)
    next()
  })
  api.use('/sessions',limit(50))
  api.use('/pair',limit(30))
  api.use(express.json({limit:'8mb'}))
  async function actor(req){
    return db.one('SELECT a.username,a.is_admin FROM accounts a JOIN sessions s ON a.username=s.username WHERE s.digest=? AND s.expires_at>UTC_TIMESTAMP(3) AND a.enabled=1',hash(cookie(req,'events_session')))
  }
  async function roleFor(store,user,id) {
    if(user?.is_admin) return 'owner'
    const row = user && await store.one('SELECT permission FROM event_roles WHERE event_id=? AND username=?',id,user.username)
    check(row,'无本场活动权限',403)
    return row.permission
  }
  api.post('/sessions',async(req,res)=>{
    const username=text(req.body.username,48,true)
    const account=await db.one('SELECT * FROM accounts WHERE username=? AND enabled=1',username)
    check(account && await matches(text(req.body.password,128,true),account.secret),'账号或口令错误',401)
    const key=token(24)
    await db.run('INSERT INTO sessions(digest,username,expires_at) VALUES(?,?,DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 1 DAY))',hash(key),username)
    res.cookie('events_session',key,options).json({username})
  })
  api.post('/logout',async(req,res)=>{
    await db.run('DELETE FROM sessions WHERE digest=?',hash(cookie(req,'events_session')))
    res.clearCookie('events_session',{path:'/api'}).json({})
  })

  // 手机端只接受本人的随机凭证，旧版个人票可在对应活动继续使用。
  const ticketKey = id => 'ticket_'+id
  const presented = (req,e) => cookie(req,ticketKey(e.id)) || (e.legacy_hash ? cookie(req,'ticket') : '')
  const lookup = (store,e,raw) => store.one('SELECT id,num,name,eligible FROM participants WHERE event_id=? AND ticket=?',e.id,hash(raw))
  api.get('/public/:code',async(req,res)=>{
    const e=await db.one('SELECT id,title,mode,status,code,legacy_hash,paused,claim_until FROM events WHERE code=? OR id=(SELECT event_id FROM old_links WHERE code=?)',req.params.code,req.params.code)
    check(e,'活动链接无效，请重新扫码',404)
    check(e.status!=='archived','活动已归档，领取已结束',410)
    const p=await lookup(db,e,presented(req,e))
    const guest=p && {name:p.name,num:p.num,eligible:p.eligible}
    if(p){
      const ticket=presented(req,e)
      if(!cookie(req,'renew_'+e.id)){
        setTicket(res,options,e,ticket)
        res.cookie('renew_'+e.id,'1',{...options,maxAge:86400000})
      }
      const wins=await db.run("SELECT a.id,a.prize,a.state,a.redeemed,x.title,x.status,x.claim_until,x.paused FROM awards a JOIN events x ON x.id=a.event_id LEFT JOIN additional_draws d ON a.event_id=d.event_id WHERE a.active_pid=? AND (a.event_id=? OR d.parent_id=?) ORDER BY a.issued DESC",p.id,e.id,e.id)
      const awards=wins.map(win=>{
        const blocked=claimBlockReason(win,win)
        return {id:win.id,title:win.title,prize:win.prize,redeemed:win.redeemed,state:win.state,blocked,
          ...(blocked ? {claim:null} : issueCode(sign,win.id,hash(ticket),now()))}
      })
      Object.assign(guest,awards[0],{awards})
    }
    if(e.code!==req.params.code && !p)check(false,'签到码已更换，请扫描最新的大屏二维码',410)
    res.json({title:e.title,status:e.status,mode:e.mode,locked:Number(e.status!=='open'),guest})
  })
  api.post('/public/:code/recover',limit(60),async(req,res)=>{
    const result=await transaction(pool,async tx=>{
      const e=await tx.one('SELECT * FROM events WHERE code=? FOR UPDATE',req.params.code)
      return {e,ticket:await recover(tx,e,req.body)}
    })
    setTicket(res,options,result.e,result.ticket)
    res.json({ok:true})
  })
  api.post('/public/:code/checkins',limit(1800),signupHandler({pool,directory,sign,presented,options}))

  // 大屏与后台登录分离，配对码只用一次。
  const deviceKey=id=>'display_'+id
  function isDevice(req,e) {
    return e.device && hash(cookie(req,deviceKey(e.id)))===e.device
  }
  controlRoom(api,db,actor,roleFor,isDevice)
  // 后台独立彩排只读已发布的奖项和外观，不需要绑定正式设备，不返回人员及进度。
  api.get('/screen/:id/preview',async(req,res)=>{
    const e=await db.one('SELECT * FROM events WHERE id=?',req.params.id)
    check(e && e.prizes.length,'活动不存在或未设置奖项',404)
    if(!isDevice(req,e)) only(await roleFor(db,await actor(req),e.id),'host')
    res.json({title:e.title,prizes:e.prizes,appearance:e.appearance})
  })
  api.post('/pair',async(req,res)=>{
    const code=text(req.body.code,16,true).toUpperCase()
    const key=token(24)
    const id=await transaction(pool,async tx=>{
      const e=await tx.one('SELECT * FROM events WHERE pair_digest=? AND pair_until>UTC_TIMESTAMP(3) FOR UPDATE',hash(code))
      check(e && !e.device && ['draft','open','locked','live'].includes(e.status),'配对码无效、已使用或已过期',409)
      await tx.run('UPDATE events SET device=?,epoch=epoch+1,pair_digest=NULL,pair_until=NULL,last_seen=UTC_TIMESTAMP(3) WHERE id=?',hash(key),e.id)
      await tx.audit(e.id,'display','大屏配对')
      return e.id
    })
    res.cookie(deviceKey(id),key,options).json({id})
  })
  api.get('/screen/:id',async(req,res)=>{
    const e=await db.one('SELECT * FROM events WHERE id=?',req.params.id)
    check(e && isDevice(req,e),'请重新配对展示设备',403)
    const after=Number(req.query.after || 0)
    check(Number.isSafeInteger(after) && after>=0,'签到游标无效')
    const reset=Number(req.query.version)!==e.version
    const people=await db.run('SELECT num,name,avatar FROM participants WHERE event_id=? AND eligible=1 AND num>? ORDER BY num',e.id,reset?0:after)
    const {count}=await db.one('SELECT COUNT(*) AS count FROM participants WHERE event_id=? AND eligible=1',e.id)
    const wishes=await db.run("SELECT num,name,wish FROM participants WHERE event_id=? AND eligible=1 AND approved=1 AND wish<>'' ORDER BY num DESC LIMIT 16",e.id)
    await db.run("UPDATE events SET last_seen=UTC_TIMESTAMP(3) WHERE id=? AND device=? AND status IN ('draft','open')",e.id,e.device)
    res.json({event:publicEvent(e),reset,people,count,wishes})
  })
  api.get('/media/:id/:key',async(req,res)=>{
    const e=await db.one('SELECT * FROM events WHERE id=?',req.params.id)
    const key=req.params.key
    check(e && /^[a-f0-9]{64}$/.test(key),'素材不存在',404)
    if(!isDevice(req,e)) await roleFor(db,await actor(req),e.id)
    const item=e.appearance.library?.find(m=>m.key===key)
    check(item || e.prizes.some(p=>p.img===key) || e.appearance.logo===key || await db.one('SELECT id FROM participants WHERE event_id=? AND avatar=?',e.id,key),'没有本场素材',404)
    res.type(item?.type || 'jpeg').sendFile(key,{root:join(directory,'media')})
  })
  api.post('/screen/:id/:op',async(req,res)=>{
    const b=req.body
    const result=await transaction(pool,async tx=>{
      const e=await current(tx,req.params.id)
      check(e && isDevice(req,e),'展示设备已过期',403)
      const op=req.params.op
      const run=await tx.one('SELECT * FROM runs WHERE event_id=? FOR UPDATE',e.id)
      check(run && ['locked','live'].includes(e.status),'活动尚未锁定或已结束',409)
      if(op==='snapshot') {
        const published=await tx.run("SELECT pid,prize_id AS prizeId,draw_index AS drawIndex FROM awards WHERE event_id=? AND state<>'void'",e.id)
        const last=await tx.one('SELECT log_length FROM publications WHERE event_id=? AND revision=?',e.id,run.revision)
        return {id:run.id,snapshot:run.snapshot,revision:run.revision,epoch:e.epoch,binding:run.binding,appearance:e.appearance,correction:run.correction,published,logLength:last?.log_length||0}
      }
      check(b.runId===run.id && b.epoch===e.epoch,'请重新载入正式设备',409)
      if(op==='bind'){
        check(text(b.binding,128,true) && (!run.binding || run.binding===b.binding),'已有另一份抽奖进度，请恢复原存档',409)
        check(b.revision>=run.revision,'本机进度落后，请先恢复存档',409)
        await tx.run('UPDATE runs SET binding=? WHERE event_id=?',b.binding,e.id)
        await tx.run("UPDATE events SET status='live',last_seen=UTC_TIMESTAMP(3) WHERE id=?",e.id)
      } else {
        check(run.binding && b.binding===run.binding && e.status==='live','设备绑定不符',409)
        if(op==='heartbeat'){
          await tx.run('UPDATE events SET last_seen=UTC_TIMESTAMP(3),pending=? WHERE id=?',Number(b.revision>run.revision),e.id)
          return {revision:run.revision,correction:run.correction,appearance:e.appearance,styleVersion:e.style_version}
        }
        if(op==='results'){
          const receipt=await publish(tx,e,run,b)
          if(run.revision!==receipt.revision) await tx.audit(e.id,'display','同步中奖','进度 '+receipt.revision+'，有效 '+b.winners.length+' 人')
          return receipt
        }
        if(op==='hold'){
          check(!run.correction && run.revision===b.base && b.targets?.length,'有待同步结果或其他更正',409)
          const reason=text(b.reason,120,true)
          const targets=[...new Set(b.targets)]
          for(const pid of targets){
            const r=await tx.run("UPDATE awards SET state='held' WHERE event_id=? AND active_pid=? AND state='issued'",e.id,pid)
            check(r.affectedRows===1,'有奖品已领取或不能更正',409)
          }
          const correction={id:token(),targets}
          await tx.run('UPDATE runs SET correction=? WHERE event_id=?',JSON.stringify(correction),e.id)
          await tx.audit(e.id,'display','冻结更正',reason)
          return correction
        }
        check(op==='cancel' && run.correction?.id===b.correctionId && run.correction && b.revision===run.revision,'更正状态有变化',409)
        await tx.run("UPDATE awards SET state='issued' WHERE event_id=? AND state='held'",e.id)
        await tx.run('UPDATE runs SET correction=NULL WHERE event_id=?',e.id)
      }
      await tx.audit(e.id,'display',op==='bind'?'绑定正式舞台':'取消冻结')
      return {revision:run.revision}
    })
    res.json(result)
  })

  api.use(async (req,res,next)=>{
    req.staff=await actor(req)
    check(req.staff,'请登录',401)
    next()
  })
  api.get('/events',async(req,res)=>{
    const list=await db.run('SELECT e.id,e.title,e.status,e.mode,e.created_at AS created,r.permission,(SELECT COUNT(*) FROM participants p WHERE p.event_id=e.id AND eligible=1) AS total FROM events e LEFT JOIN event_roles r ON r.event_id=e.id AND r.username=? WHERE ?=1 OR r.permission IS NOT NULL ORDER BY created_at DESC',req.staff.username,req.staff.is_admin)
    res.json({user:req.staff,events:list})
  })
  api.get('/backup',async(req,res)=>{
    check(req.staff.is_admin,'需要系统管理员',403)
    res.json(await backups.report())
  })
  api.post('/backup',limit(4),async(req,res)=>{
    check(req.staff.is_admin,'需要系统管理员',403)
    await backups.create()
    res.json(await backups.report())
  })
  api.post('/archive/:id/clear',limit(3),async(req,res)=>{
    check(req.staff.is_admin,'仅系统管理员可清理归档',403)
    const id=req.params.id
    const before=await db.one("SELECT title FROM events WHERE id=? AND status='archived'",id)
    check(before && before.title===req.body.title,'活动未归档或确认名称不匹配',409)
    const backup=await backups.create()
    await transaction(pool,async tx=>{
      const e=await current(tx,id)
      check(e?.status==='archived' && e.title===req.body.title,'活动状态有变化',409)
      check(!await tx.one('SELECT 1 FROM additional_draws WHERE parent_id=?',id),'请先清理关联的加奖场次',409)
      for(const table of ['additional_draws','claim_reviews','ticket_recovery','awards','publications','runs','participants','receipts','event_roles','old_links','audit_log']){
        await tx.run('DELETE FROM '+table+' WHERE event_id=?',id)
      }
      await tx.run('DELETE FROM events WHERE id=?',id)
      await tx.audit(id,req.staff.username,'清理归档记录',backup)
    })
    res.json({backup})
  })
  api.post('/password',limit(12),async(req,res)=>{
    const {currentPassword,newPassword,username=req.staff.username}=req.body
    check(req.staff.is_admin || username===req.staff.username,'无权重置其他账号',403)
    const value=text(newPassword,128,true)
    check(value.length>=12,'口令至少 12 位')
    const user=await db.one('SELECT secret FROM accounts WHERE username=?',req.staff.username)
    check(await matches(text(currentPassword,128,true),user.secret),'当前口令不正确',403)
    const digest=await secret(value)
    await transaction(pool,async tx=>{
      const updated=await tx.run('UPDATE accounts SET secret=? WHERE username=?',digest,username)
      check(updated.affectedRows,'账号不存在',404)
      await tx.run('DELETE FROM sessions WHERE username=?',username)
    })
    res.json({ok:true})
  })
  api.post('/accounts',async(req,res)=>{
    const {username,password,enabled}=req.body
    check(req.staff.is_admin,'需要系统管理员',403)
    check(/^[A-Za-z0-9_-]{2,48}$/.test(text(username,48,true)) && username!==req.staff.username,'账号名不正确或与本人相同')
    if(password){
      check(text(password,128,true).length>=12,'口令至少 12 位')
      await db.run('INSERT INTO accounts(username,secret) VALUES(?,?)',username,await secret(password))
    } else {
      check(typeof enabled==='boolean','需指定启停状态')
      await db.run('UPDATE accounts SET enabled=? WHERE username=? AND is_admin=0',Number(enabled),username)
      if(!enabled) await db.run('DELETE FROM sessions WHERE username=?',username)
    }
    res.json({})
  })
  api.post('/events',async(req,res)=>{
    const b=req.body
    check(req.staff.is_admin,'需要系统管理员',403)
    const source=b.source && await db.one('SELECT * FROM events WHERE id=?',b.source)
    const id=token()
    const title=text(b.title,50,true)
    const prizes=(source?.prizes || [{name:'幸运奖',count:1,everyTimeGet:1,presentation:'standard'}]).map(p=>({...p,id:token()}))
    const appearance=source ? remapScenes(source.appearance,prizes,source.prizes) : {theme:'festive',sceneId:'corona',music:'auto'}
    await transaction(pool,async tx=>{
      await tx.run("INSERT INTO events(id,code,title,mode,status,prizes,appearance,created_at) VALUES(?,?,?,?,'draft',?,?,UTC_TIMESTAMP(3))",
        id,token(),title,source?.mode || (b.mode==='import'?'import':'scan'),JSON.stringify(prizes),JSON.stringify(appearance))
      await tx.audit(id,req.staff.username,'创建活动',title)
    })
    res.json({id})
  })
  api.get('/events/:id',async(req,res)=>{
    const id=req.params.id
    const role=await roleFor(db,req.staff,id)
    const e=await db.one('SELECT * FROM events WHERE id=?',id)
    check(e,'活动不存在',404)
    if(role==='staff') return res.json({role,event:publicEvent(e)})
    const people=await db.run('SELECT '+guestFields+' FROM participants WHERE event_id=? ORDER BY num',id)
    const awards=await db.run('SELECT a.id,a.pid,p.name,p.num,p.department,a.prize,a.prize_id AS prizeId,a.state,a.redeemed,a.redeemed_by AS worker,a.draw_index AS drawIndex,r.requested_by AS reviewerRequest,r.reason AS reviewReason,r.decision FROM awards a JOIN participants p ON a.pid=p.id AND a.event_id=p.event_id LEFT JOIN claim_reviews r ON r.award_id=a.id WHERE a.event_id=? ORDER BY a.issued DESC',id)
    const logs=role==='owner'?await db.run('SELECT action,actor,detail,created_at AS time FROM audit_log WHERE event_id=? ORDER BY seq DESC LIMIT 100',id):[]
    const accounts=req.staff.is_admin?await db.run('SELECT a.username,a.enabled,r.permission FROM accounts a LEFT JOIN event_roles r ON a.username=r.username AND r.event_id=? WHERE a.is_admin=0',id):[]
    const run=await db.one('SELECT revision,correction FROM runs WHERE event_id=?',id)
    const link=await db.one('SELECT parent_id FROM additional_draws WHERE event_id=?',id)
    res.json({role,event:{...publicEvent(e),parentId:link?.parent_id,claimUntil:e.claim_until,prizes:e.prizes,lastSeen:e.last_seen,paired:!!e.device,paused:!!e.paused,pending:!!e.pending,revision:run?.revision??0,correcting:!!run?.correction},people,awards,logs,accounts})
  })
  api.post('/events/:id/:op',async(req,res)=>{
    const {id,op}=req.params
    const b=req.body
    const username=req.staff.username
    const output=await transaction(pool,async tx=>{
      const e=await current(tx,id)
      check(e,'活动不存在',404)
      const role=await roleFor(tx,req.staff,id)
      only(role,...(['approve','participant','import','preview'].includes(op)?['operator']:op==='pair'?['host']:op==='review' && b.decision==='request'?['staff']:[]))
      const prior=b.requestId && await tx.one('SELECT fingerprint,response FROM receipts WHERE event_id=? AND actor=? AND request_id=?',id,username,b.requestId)
      const fp=hash(op+JSON.stringify(b))
      if(prior){
        check(prior.fingerprint===fp,'请求内容已变化',409)
        return prior.response
      }
      check(e.status!=='archived' || ['export','role'].includes(op),'活动已归档',409)
      let response={ok:true}
      let detail=''
      if(op==='recover'){
        return recoveryLink(tx,e,b,username)
      } else if(op==='material'){
        check(b.styleVersion===e.style_version,'素材已变化，请刷新',409)
        await material(tx,e,b,directory)
        detail=b.remove?'从活动素材库移除':b.name
      } else if(op==='rotate'){
        check(e.mode==='scan' && e.status==='open' && b.version===e.version,'只能更换正在开放的签到码',409)
        await tx.run('INSERT INTO old_links VALUES(?,?)',e.code,id)
        await tx.run('UPDATE events SET code=?,version=version+1 WHERE id=?',token(),id)
      } else if(op==='bonus'){
        response=await bonus(tx,e,b,username,directory)
        detail=response.id
      } else if(op==='review'){
        detail=await review(tx,e,b,username)
      } else if(op==='configure'){
        editable(e)
        check(b.version===e.version,'规则已被更新',409)
        const prizes=validatePrizes(b.prizes,directory,e.prizes)
        const style=remapScenes(e.appearance,prizes)
        const removed=Object.keys(style.sceneByPrize).length!==Object.keys(e.appearance.sceneByPrize || {}).length
        await tx.run('UPDATE events SET title=?,prizes=?,version=version+1,appearance=?,style_version=style_version+? WHERE id=?',
          text(b.title,50,true),JSON.stringify(prizes),JSON.stringify(style),Number(removed),id)
      } else if(op==='appearance'){
        check(b.styleVersion===e.style_version,'舞台主题已更新',409)
        const style=validateAppearance(b,e,directory)
        detail='全场 '+style.sceneId+'，独立场景 '+Object.keys(style.sceneByPrize).length+' 个'
        await tx.run('UPDATE events SET appearance=?,style_version=style_version+1 WHERE id=?',JSON.stringify(style),id)
      } else if(op==='role'){
        check(req.staff.is_admin,'需要系统管理员',403)
        await tx.run('DELETE FROM event_roles WHERE event_id=? AND username=?',id,b.username)
        if(b.permission){
          check(roles.includes(b.permission),'角色无效')
          await tx.run('INSERT INTO event_roles VALUES(?,?,?)',id,b.username,b.permission)
        }
        detail=b.username+' '+(b.permission||'取消授权')
      } else if(op==='pair'){
        check(!e.device && e.status!=='finished','请先撤销旧设备',409)
        const code=token(5).toUpperCase()
        await tx.run('UPDATE events SET pair_digest=?,pair_until=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 5 MINUTE) WHERE id=?',hash(code),id)
        response={code}
      } else if(op==='revoke'){
        check(!e.pending,'原设备仍有结果待同步',409)
        await tx.run('UPDATE events SET device=NULL,pair_digest=NULL,last_seen=NULL,epoch=epoch+1 WHERE id=?',id)
      } else if(op==='pause'){
        await tx.run('UPDATE events SET paused=? WHERE id=?',Number(!!b.paused),id)
        detail=b.paused?'暂停':'恢复'
      } else if(op==='lock'){
        checkVersion(e,b)
        check(e.status==='open','当前不能锁定',409)
        response=await lockSnapshot(tx,e)
        check(response.count===b.count,'有效人数已变化',409)
        detail=response.count+' 人'
      } else if(op==='approve'){
        const r=await tx.run('UPDATE participants SET approved=? WHERE event_id=? AND id=?',Number(b.approved===true),id,b.pid)
        check(r.affectedRows,'记录不存在')
        detail=b.pid+(b.approved?' 通过':' 撤下')
      } else if(op==='participant'){
        editable(e)
        checkVersion(e,b)
        if(b.pid){
          const p=person(b)
          const excluded=b.eligible===false
          const reason=excluded?text(b.reason,160,true):null
          const r=await tx.run('UPDATE participants SET name=?,employee_id=?,department=?,eligible=?,reason=?,avatar=IF(?,NULL,avatar) WHERE event_id=? AND id=?',
            p.name,p.employeeId,p.department,Number(!excluded),reason,!!b.hideAvatar,id,b.pid)
          check(r.affectedRows,'记录不存在')
          detail=b.pid+' '+(reason||'更新')
          await tx.run('UPDATE events SET version=version+1 WHERE id=?',id)
        } else {
          check(e.mode==='import','扫码活动请使用手机录入')
          await insertGuest(tx,e,person(b))
        }
        await rosterChanged(tx,e)
      } else if(op==='preview'||op==='import'){
        editable(e)
        checkVersion(e,b)
        check(e.mode==='import' && Array.isArray(b.rows) && b.rows.length>0 && b.rows.length<=5000,'请导入 1 至 5000 行')
        const known=new Set((await tx.run('SELECT employee_id FROM participants WHERE event_id=? AND employee_id IS NOT NULL',id)).map(p=>p.employee_id))
        const problems=[]
        const rows=[]
        for(const [index,item] of b.rows.entries()){
          try{
            const p=person(item)
            check(!p.employeeId || !known.has(p.employeeId),'工号重复')
            if(p.employeeId) known.add(p.employeeId)
            rows.push(p)
          }catch(err){problems.push('第 '+(index+1)+' 条记录 '+err.message)}
        }
        const batch=sign(JSON.stringify([id,e.version,e.roster_version,b.rows]))
        if(op==='preview') return {batch,problems,count:rows.length}
        check(b.batch===batch && !problems.length,'预览不一致，请重新核对',409)
        for(const p of rows) await insertGuest(tx,e,p)
        await rosterChanged(tx,e)
        detail=rows.length+' 人'
      } else if(op==='delete'){
        check(e.status==='draft' && e.next_num===1,'只允许删除空草稿',409)
        await tx.run('DELETE FROM events WHERE id=?',id)
      } else if(op==='export'){
        detail=text(b.kind,30,true)
      } else {
        check(Object.hasOwn(nextStatus,op) && nextStatus[op][0]===e.status,'该操作不适用于当前状态',409)
        checkVersion(e,b)
        if(op==='finish'){
          const run=await tx.one('SELECT correction,revision FROM runs WHERE event_id=?',id)
          check(run && !run.correction && !e.pending && run.revision===b.revision && e.last_seen && Date.now()-e.last_seen.getTime()<30000,'设备离线或结果尚未对账',409)
          detail=text(b.reason,160,true)
          await tx.run('UPDATE events SET claim_until=DATE_ADD(UTC_TIMESTAMP(3),INTERVAL 7 DAY) WHERE id=?',id)
        }
        if(op==='archive') {
          check(!await tx.one("SELECT e.id FROM additional_draws d JOIN events e ON d.event_id=e.id WHERE d.parent_id=? AND e.status<>'archived'",id),'请先处理并归档加奖活动',409)
          detail=text(b.reason,160,true)
        }
        await tx.run('UPDATE events SET status=?,version=version+1 WHERE id=?',nextStatus[op][1],id)
      }
      await tx.audit(id,username,op,detail)
      if(b.requestId && !['pair','delete'].includes(op)){
        await tx.run('INSERT INTO receipts VALUES(?,?,?,?,?)',id,username,text(b.requestId,96,true),fp,JSON.stringify(response))
      }
      return response
    })
    res.json(output)
  })
  api.post('/claims',limit(240),async(req,res)=>{
    const b=req.body
    const result=await transaction(pool,async tx=>{
      let award, ticketCode
      if(b.manual){
        const role=await roleFor(tx,req.staff,b.eventId)
        only(role,'staff')
        const e=await tx.one("SELECT id FROM events WHERE id=? AND mode='import'",b.eventId)
        check(e,'仅限导入活动')
        check(Number.isSafeInteger(b.num) && b.num > 0,'请输入有效的幸运号')
        // 优先查当前奖品，已作废且未再中奖时仍能提示具体原因。
        award=await tx.one("SELECT a.id,a.event_id FROM participants p JOIN awards a ON a.pid=p.id AND a.event_id=p.event_id WHERE p.event_id=? AND p.num=? ORDER BY a.state='void',a.issued DESC LIMIT 1",b.eventId,b.num)
      } else {
        const code=text(b.code,128,true)
        const [key]=code.split('.')
        if(/^[a-f0-9]{32}\.\d{13}\.[a-f0-9]{64}$/.test(code)){
          ticketCode=code
          award=await tx.one('SELECT id,event_id FROM awards WHERE id=?',key)
        }else{
          check(code!==key+'.'+sign(key),'旧领奖码已失效，请刷新个人签到页',410)
          award=await tx.one("SELECT id,event_id FROM awards WHERE legacy_claim=? AND state='redeemed'",hash(code))
        }
      }
      check(award,b.manual ? '尚无已同步的中奖记录，请核对幸运号或等待结果同步' : '领奖码无效，请从本人签到页重新出示',404)
      const e=await current(tx,award.event_id)
      only(await roleFor(tx,req.staff,e.id),'staff')
      const info=await tx.one('SELECT a.id,p.name,p.num,p.department,p.avatar,a.prize,a.redeemed,a.state FROM awards a JOIN participants p ON a.pid=p.id AND p.event_id=a.event_id WHERE a.id=? FOR UPDATE',award.id)
      let expired=false
      if(ticketCode){
        const [key,until]=ticketCode.split('.')
        const owner=await tx.one('SELECT p.ticket FROM awards a LEFT JOIN additional_draws d ON d.event_id=a.event_id JOIN participants p ON p.event_id=COALESCE(d.parent_id,a.event_id) AND p.id=a.pid WHERE a.id=? FOR UPDATE',key)
        check(owner?.ticket && ticketCode===key+'.'+until+'.'+sign(key+':'+until+':'+owner.ticket),'凭证已更换，请重新扫码',410)
        expired=Number(until)<=now()
      }
      info.eventId=e.id
      if(expired && !b.confirm) check(false,'领奖码已过期，请扫描最新二维码',410)
      const blocked = claimBlockReason(e,info)
      check(info && info.state!=='void',blocked,409)
      if(b.confirm){
        const requestId=text(b.requestId,96,true)
        const prev=await tx.one('SELECT fingerprint,response FROM receipts WHERE event_id=? AND actor=? AND request_id=?',e.id,req.staff.username,requestId)
        check(info.id===b.awardId,'请重新查验',409)
        if(prev){
          check(prev.fingerprint===hash(info.id),'请求已被使用',409)
          check(!prev.response.revoked,'原核销已更正，请重新查验',409)
          return prev.response
        }
        check(!expired,'领奖码已过期，请扫描最新二维码',410)
        // 查验后可能暂停、冻结或已被他人领取，必须在活动与奖品行锁内再次校验。
        check(!blocked,blocked,409)
        const changed=await tx.run("UPDATE awards SET state='redeemed',redeemed=UTC_TIMESTAMP(3),redeemed_by=? WHERE id=? AND state='issued'",req.staff.username,info.id)
        check(changed.affectedRows===1,'已核销',409)
        await tx.audit(e.id,req.staff.username,'领奖核销',info.id+(b.manual?' 人工核对':' 扫码'))
        info.state='redeemed'
        info.redeemed=new Date()
        await tx.run('INSERT INTO receipts VALUES(?,?,?,?,?)',e.id,req.staff.username,requestId,hash(info.id),JSON.stringify(info))
      } else if (blocked) {
        info.blocked = blocked
      }
      return info
    })
    res.json(result)
  })
  app.use('/api',(_req,res)=>res.status(404).json({error:'接口不存在'}))
  const dist=join(root,'dist-events')
  app.use(express.static(dist))
  app.get(/^\/(admin|screen|h5|control)(\/[a-zA-Z0-9_-]+)*\/?$/,(_req,res)=>res.sendFile(join(dist,'index.html')))
  app.use((err,_req,res,_next)=>{
    if(err.code==='ER_DUP_ENTRY') return res.status(409).json({error:'工号、账号或记录重复，请核对'})
    if(err.safe) return res.status(err.status).json({error:err.message})
    if(err.type) return res.status(err.status||400).json({error:'提交内容无效或文件过大'})
    console.error('服务异常',err.code||err.name)
    res.status(503).json({error:'服务暂不可用，请检查数据库连接和回执'})
  })
  return app
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const pool=poolFor()
  check(await queries(pool).one('SELECT version FROM schema_history WHERE version=3'),'请先执行 pnpm db:prepare')
  const port=Number(process.env.EVENTS_PORT || 18184)
  const origin=process.env.EVENTS_ORIGIN || 'http://127.0.0.1:'+port
  const {signingKey}=JSON.parse(readFileSync(join(folder,'access.json'),'utf8'))
  const app=createEvents({pool,origin,signingKey})
  void app.locals.backups.schedule()
  setInterval(()=>void app.locals.backups.schedule(),3600000).unref()
  app.listen(port,'127.0.0.1',2048,()=>console.log('活动管理 '+origin+'/admin'))
}
