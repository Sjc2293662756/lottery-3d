import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:net'
import { poolFor, prepare, queries, hash, token, secret } from './db.mjs'
import { createEvents } from './events.mjs'

export async function fixture(t,options={}) {
  const directory=mkdtempSync(join(tmpdir(),'lottery-test-'))
  const pool=poolFor('test')
  const db=queries(pool)
  const username='case_'+token(6)
  const password=token()
  const ids=new Set()
  let server
  t.after(async()=>{
    server?.close()
    try {
      for(const id of Array.from(ids).reverse()) {
        for(const table of ['additional_draws','ticket_recovery','old_links','claim_reviews','awards','publications','runs','participants','receipts','event_roles','audit_log']) await db.run('DELETE FROM '+table+' WHERE event_id=?',id)
        await db.run('DELETE FROM events WHERE id=?',id)
      }
      await db.run('DELETE FROM sessions WHERE username=?',username)
      await db.run('DELETE FROM accounts WHERE username=?',username)
    }finally{await pool.end()}
  })
  // 测试库按用例分账号与活动，禁止访问业务库。
  await prepare(pool,directory,true)
  await db.run('INSERT INTO accounts(username,secret,is_admin) VALUES(?,?,1)',username,await secret(password))
  const probe=createServer()
  await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve))
  const port=probe.address().port
  await new Promise(resolve=>probe.close(resolve))
  const origin='http://127.0.0.1:'+port
  const app=createEvents({pool,directory,origin,signingKey:hash(password),...options})
  server=app.listen(port,'127.0.0.1',2048)
  await new Promise(resolve=>server.once('listening',resolve))
  function client(){
    const jar=new Map()
    return async(path,body,expected=200)=>{
      const headers={origin,'content-type':'application/json',cookie:Array.from(jar.values()).join('; ')}
      const response=await fetch(origin+'/api/v1/'+path,{method:body?'POST':'GET',headers,body:body?JSON.stringify(body):undefined})
      for(const c of response.headers.getSetCookie()) jar.set(c.split('=')[0],c.split(';')[0])
      const data=await response.json()
      if(expected===null) return response.status
      if(response.status!==expected) throw new Error(path+' '+response.status+' '+data.error)
      if((path==='events'||path.endsWith('/bonus')) && body && data.id) ids.add(data.id)
      return data
    }
  }
  const admin=client()
  await admin('sessions',{username,password})
  return {directory,pool,db,username,password,ids,origin,client,admin}
}
