import {createCipheriv,createDecipheriv,randomBytes,createHmac} from 'node:crypto'
import {createWriteStream} from 'node:fs'
import {readFile,writeFile,readdir,mkdir,rename,unlink,statfs} from 'node:fs/promises'
import {pipeline} from 'node:stream/promises'
import {createGzip,gunzipSync} from 'node:zlib'
import {join,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {folder,hash,poolFor,transaction} from './db.mjs'

const tables=['accounts','events','event_roles','participants','runs','publications','awards','claim_reviews','receipts','audit_log','old_links','additional_draws']
const objects=['prizes','appearance','snapshot','correction','response']
const secretKey=key=>createHmac('sha256',key).update('events-backup-v1').digest()
const pattern=/^events-\d{13}\.gz\.enc$/
const list=async dir=>(await readdir(dir)).filter(s=>pattern.test(s)).sort().reverse()

// 只在数据目录创建加密副本。登录会话、设备授权和找回码不进入备份。
export async function backup(pool,directory,signingKey) {
  const dir=join(directory,'backups')
  await mkdir(dir,{recursive:true,mode:0o700})
  const disk=await statfs(dir)
  if(disk.bavail*disk.bsize<64*1024*1024)throw new Error('备份目录空间不足')
  const name='events-'+Date.now()+'.gz.enc'
  const target=join(dir,name)
  const temp=target+'.partial'
  const nonce=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',secretKey(signingKey),nonce)
  const conn=await pool.getConnection()
  try{
    await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
    await conn.query('START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY')
    async function* entries(){
      yield JSON.stringify({format:1})+'\n'
      const media=new Set()
      for(const table of tables){
        const [rows]=await conn.query('SELECT * FROM '+table)
        for(const row of rows){
          if(table==='events'){
            Object.assign(row,{device:null,pair_digest:null,pair_until:null,last_seen:null})
            if(row.appearance.logo)media.add(row.appearance.logo)
            for(const item of row.appearance.library||[])media.add(item.key)
            for(const p of row.prizes)if(p.img)media.add(p.img)
          }
          if(table==='participants' && row.avatar)media.add(row.avatar)
          if(table==='awards')delete row.active_pid
          yield JSON.stringify({table,row})+'\n'
        }
      }
      for(const id of media){
        if(!/^[a-f0-9]{64}$/.test(id))throw new Error('素材标识异常')
        const bytes=await readFile(join(directory,'media',id))
        if(hash(bytes)!==id)throw new Error('素材校验失败')
        yield JSON.stringify({id,data:bytes.toString('base64')})+'\n'
      }
    }
    await pipeline(entries(),createGzip(),cipher,createWriteStream(temp,{flags:'wx',mode:0o600}))
    await conn.commit()
    await writeFile(temp,Buffer.concat([nonce,cipher.getAuthTag()]),{flag:'a'})
    await rename(temp,target)
    // 仅轮换本工具生成的副本。
    for(const old of (await list(dir)).slice(14))await unlink(join(dir,old))
    return name
  }catch(error){
    await conn.rollback()
    await unlink(temp).catch(()=>{})
    throw error
  }finally{conn.release()}
}

export async function readBackup(path,signingKey){
  const bytes=await readFile(path)
  const decipher=createDecipheriv('aes-256-gcm',secretKey(signingKey),bytes.subarray(-28,-16))
  decipher.setAuthTag(bytes.subarray(-16))
  const text=gunzipSync(Buffer.concat([decipher.update(bytes.subarray(0,-28)),decipher.final()])).toString()
  const [meta,...items]=text.trim().split('\n').map(s=>JSON.parse(s))
  if(meta.format!==1)throw new Error('未知备份格式')
  for(const item of items){
    if(item.table ? !tables.includes(item.table) : hash(Buffer.from(item.data,'base64'))!==item.id)throw new Error('备份明细无效')
  }
  return items
}

export async function restore(pool,directory,items){
  await transaction(pool,async tx=>{
    for(const name of tables){
      if(await tx.one('SELECT 1 FROM '+name+' LIMIT 1'))throw new Error('只允许还原到空库')
    }
    await mkdir(join(directory,'media'),{recursive:true})
    for(const {table,row,id,data} of items){
      if(!table){
        await writeFile(join(directory,'media',id),Buffer.from(data,'base64'),{flag:'wx',mode:0o600}).catch(async err=>{
          if(err.code!=='EEXIST'||hash(await readFile(join(directory,'media',id)))!==id)throw err
        })
        continue
      }
      const keys=Object.keys(row)
      if(!tables.includes(table)||keys.some(s=>!/^[a-z_]+$/.test(s)))throw new Error('表字段无效')
      const values=keys.map(k=>{
        const v=row[k]
        if(v==null)return null
        if(objects.includes(k))return JSON.stringify(v)
        if(['redeemed','issued','last_seen','claim_until','pair_until','created_at','requested_at'].includes(k))return new Date(v)
        return v
      })
      await tx.run('INSERT INTO '+table+' ('+keys.join(',')+') VALUES ('+keys.map(()=>'?').join(',')+')',...values)
    }
  })
}

export function backupService(pool,directory,signingKey){
  let pending, failure=''
  const create=()=>{
    if(!pending)pending=backup(pool,directory,signingKey).then(name=>{failure='';return name})
      .catch(err=>{failure='备份失败，请检查存储空间及权限';throw err}).finally(()=>{pending=null})
    return pending
  }
  async function report(){
    const names=await list(join(directory,'backups')).catch(()=>[])
    return {latest:names[0]||null,count:names.length,running:!!pending,failure,uptime:Math.floor(process.uptime())}
  }
  async function schedule(){
    const {latest}=await report()
    if(!latest || Date.now()-Number(latest.slice(7,20))>=86400000)await create().catch(()=>console.error(failure))
  }
  return {create,report,schedule}
}

if(process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const {signingKey}=JSON.parse(await readFile(join(folder,'access.json'),'utf8'))
  const [op,file]=process.argv.slice(2)
  if(op==='verify'||op==='restore'){
    const items=await readBackup(file,signingKey)
    console.log('副本校验通过，记录及素材合计',items.length)
    if(op==='restore'){
      if(!process.env.EVENTS_MYSQL_APP)throw new Error('请显式指定隔离的空目标库连接')
      const pool=poolFor()
      try{await restore(pool,folder,items);console.log('恢复完成')}finally{await pool.end()}
    }
  }else{
    const pool=poolFor()
    try{console.log(await backup(pool,folder,signingKey))}finally{await pool.end()}
  }
}
