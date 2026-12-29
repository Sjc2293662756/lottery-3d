import { hash, token, transaction } from './db.mjs'
import { check, image, person, rosterChanged } from './domain.mjs'
import { setTicket } from './operations.mjs'

// 同一活动短时间内到达的请求合并写入，单个无效工号不影响同批其他嘉宾。
// 截止与发号共用活动行锁。只在事务提交后返回个人票。
export function signupHandler({pool, directory, sign, presented, options}) {
  const queues=new Map()
  async function flush(code) {
    const queue=queues.get(code)
    const batch=queue.splice(0,64)
    try {
      const results=await transaction(pool,async tx=>{
        const e=await tx.one('SELECT * FROM events WHERE code=? FOR UPDATE',code)
        check(e,'签到码已更换或无效，请重新扫码',404)
        const items=batch.map(({req,input})=>{
          const key=sign(e.id+':'+req.body.requestId)
          const old=presented(req,e)
          return {input,key,old,stamp:hash(key),prior:old?hash(old):null,avatar:req.body.avatar}
        })
        const stamps=items.flatMap(item=>item.prior?[item.prior,item.stamp]:[item.stamp])
        const marks=values=>values.map(()=>'?').join(',')
        const tickets=new Set((await tx.run('SELECT ticket FROM participants WHERE event_id=? AND ticket IN ('+marks(stamps)+')',e.id,...stamps)).map(p=>p.ticket))
        const ids=items.map(item=>item.input.employeeId).filter(Boolean)
        const used=new Set(ids.length?(await tx.run('SELECT employee_id FROM participants WHERE event_id=? AND employee_id IN ('+marks(ids)+')',e.id,...ids)).map(p=>p.employee_id):[])
        const rows=[]
        const responses=items.map(({old,key,stamp,prior,input:p,avatar})=>{
          if(prior && tickets.has(prior))return {key:old}
          if(tickets.has(stamp))return {key}
          if(e.status!=='open'||e.mode!=='scan')return {error:'本场未开放扫码签到'}
          if(p.employeeId && used.has(p.employeeId))return {error:'该工号已签到，请在原设备查看或联系负责人'}
          if(p.employeeId)used.add(p.employeeId)
          tickets.add(stamp)
          rows.push([e.id,token(),e.next_num++,p.name,p.employeeId,p.department,image(directory,avatar),p.wish,stamp])
          return {key}
        })
        if(rows.length){
          const values=rows.map(()=>'(?,?,?,?,?,?,?,?,?,UTC_TIMESTAMP(3))').join(',')
          await tx.run('INSERT INTO participants(event_id,id,num,name,employee_id,department,avatar,wish,ticket,created_at) VALUES '+values,...rows.flat())
          await rosterChanged(tx,e)
        }
        return {responses,e}
      })
      for(const [i,item] of batch.entries()){
        const {key,error}=results.responses[i]
        if(error)item.res.status(409).json({error})
        else{
          setTicket(item.res,options,results.e,key)
          item.res.json({ok:true})
        }
        item.resolve()
      }
    }catch(error){for(const item of batch)item.reject(error)}
    if(queue.length)setImmediate(flush,code)
    else queues.delete(code)
  }
  return async (req,res)=>{
    const input=person(req.body)
    const code=req.params.code
    check(/^[a-f0-9]{32,48}$/.test(code),'签到码无效',404)
    check(typeof req.body.requestId==='string' && /^[a-f0-9]{48}$/.test(req.body.requestId),'请刷新签到页重试')
    const avatar=req.body.avatar
    check(avatar==null || avatar==='' || (typeof avatar==='string' && avatar.length<=32000 && /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+$/.test(avatar)),'请重新选择头像')
    if(!queues.has(code)){
      queues.set(code,[])
      setTimeout(flush,12,code)
    }
    const queue=queues.get(code)
    check(queue.length<1500,'排队人数较多，请稍后重试',429)
    return new Promise((resolve,reject)=>queue.push({req,res,input,resolve,reject}))
  }
}
