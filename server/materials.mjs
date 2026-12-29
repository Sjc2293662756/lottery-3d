import {mkdir,statfs,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {hash} from './db.mjs'
import {check,text} from './domain.mjs'

export async function material(tx,e,body,directory){
  const library=e.appearance.library||[]
  const slots=['background','video','warmup','soundtrack','finale']
  const style={...e.appearance}
  if(body.remove){
    check(!slots.some(s=>style[s]===body.remove),'请先在展示大屏中取消素材引用',409)
    style.library=library.filter(m=>m.key!==body.remove)
  }else{
    check(library.length<24,'每场最多保存 24 份素材')
    const name=text(body.name,90,true)
    const input=body.content
    check(typeof input==='string' && input.length<7100000,'文件不能超过 5 MB')
    const bytes=Buffer.from(input,'base64')
    const type=bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':
      bytes.toString('ascii',4,8)==='ftyp'?'video/mp4':
      bytes.toString('ascii',0,3)==='ID3'||(bytes[0]===255&&(bytes[1]&224)===224)?'audio/mpeg':null
    check(type && bytes.length<=5*1024*1024,'请选择 JPEG、MP3 或 MP4 文件')
    const key=hash(bytes)
    check(!library.some(m=>m.key===key),'已存在相同素材',409)
    const dir=join(directory,'media')
    await mkdir(dir,{recursive:true})
    const fs=await statfs(dir)
    check(fs.bavail*fs.bsize>bytes.length+67108864,'存储空间不足',409)
    try{await writeFile(join(dir,key),bytes,{flag:'wx',mode:0o600})}
    catch(err){if(err.code!=='EEXIST')throw err}
    style.library=[...library,{key,type,name,size:bytes.length}]
  }
  await tx.run('UPDATE events SET appearance=?,style_version=style_version+1 WHERE id=?',JSON.stringify(style),e.id)
}

