// 只使用测试账号、临时服务和随机活动；按整批同时到达的最坏情况测量排队时间。
import { fixture } from './event-fixture.mjs'
import { token } from './db.mjs'
import { Agent, request } from 'node:http'
import assert from 'node:assert/strict'

function visitor(origin,clean){
  let cookie=''
  const agent=new Agent({keepAlive:true,maxSockets:1})
  clean.push(()=>agent.destroy())
  return (path,body)=>new Promise((resolve,reject)=>{
    const req=request(origin+'/api/v1/'+path,{agent,method:body?'POST':'GET',headers:{cookie,origin,'Content-Type':'application/json'}},res=>{
      let text=''
      if(res.headers['set-cookie'])cookie=res.headers['set-cookie'].map(c=>c.split(';')[0]).join('; ')
      res.setEncoding('utf8')
      res.on('data',s=>{text+=s})
      res.on('end',()=>{
        try{
          assert.equal(res.statusCode,200)
          resolve(JSON.parse(text))
        }catch(e){reject(e)}
      })
    })
    req.on('error',reject)
    req.setTimeout(15000,()=>req.destroy(new Error('超时')))
    req.end(body?JSON.stringify(body):undefined)
  })
}
const cold=process.argv.includes('--cold')
for(const size of [500,1000]){
  const clean=[]
  const {admin,origin}=await fixture({after:fn=>clean.push(fn)})
  try {
    const {id}=await admin('events',{title:'并发演练 '+size})
    const path='events/'+id
    const e=(await admin(path)).event
    await admin(path+'/open',e)
    const users=Array.from({length:size},()=>visitor(origin,clean))
    // 模拟已在签到页等待的用户，分批打开连接，随后所有用户同时发起请求。
    if(!cold)for(let i=0;i<size;i+=60)await Promise.all(users.slice(i,i+60).map(user=>user('public/'+e.code)))
    for(const step of ['签到','查询个人票']){
      const start=performance.now()
      let retries=0
      const records=await Promise.allSettled(users.map(async(user,i)=>{
        const body=step==='签到'?{name:'嘉宾'+i,employeeId:'T'+i,department:'部门'+i%12,requestId:token(24)}:undefined
        let answer
        for(let n=0;n<4;n++){
          try {
            answer=await user('public/'+e.code+(body?'/checkins':''),body)
            break
          } catch(error) {
            if(!['ECONNREFUSED','ECONNRESET'].includes(error.code)||n===3)throw error
            if(!n)retries++
            await new Promise(resolve=>setTimeout(resolve,200*(n+1)+Math.random()*800))
          }
        }
        if(!body) assert.equal(answer.guest.name,'嘉宾'+i)
        return performance.now()-start
      }))
      const durations=records.filter(r=>r.status==='fulfilled').map(r=>r.value).sort((a,b)=>a-b)
      const error=records.find(r=>r.status==='rejected')
      if(error) console.error(error.reason)
      const seconds=(performance.now()-start)/1000
      const row={cold,size,step,retries,ok:durations.length,failed:size-durations.length,seconds:+seconds.toFixed(2),rps:Math.round(durations.length/seconds),p95ms:Math.round(durations[Math.ceil(durations.length*.95)-1])}
      
      console.log(JSON.stringify(row))
      if(row.failed)process.exitCode=1
    }
    const {people}=await admin(path)
    const ids=new Set(people.map(p=>p.num))
    assert.equal(people.length,ids.size)
    if(people.length!==size)process.exitCode=1
    assert.deepEqual(people.map(p=>p.num),people.map((_,i)=>i+1))
  } finally {for(const fn of clean) await fn()}
}

