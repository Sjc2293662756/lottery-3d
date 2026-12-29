import { useState } from 'react'
import type { Activity,Change } from './client'
import { media } from '../meeting/api'
import type {Run} from './Operations'
import {compress} from './client'

export function Materials({e,change,run}:{e:Activity;change:Change;run:Run}){
  const [file,setFile]=useState<File>()
  const library=e.appearance.library||[]
  return <section className="box materials">
    <h2>活动素材库 · {library.length} / 24</h2>
    <p>上传有权使用的背景图、MP3 音频或 MP4 短片。单份最多 5 MB。在展示大屏选择素材并发布。</p>
    <form onSubmit={ev=>{
      ev.preventDefault()
      const input=ev.currentTarget
      if(file)void run(async()=>{
        if(file.size>5*1024*1024)throw new Error('素材不能超过 5 MB')
        const url=file.type.startsWith('image/')?await compress(file,1600):await new Promise<string>((resolve,reject)=>{
          const reader=new FileReader()
          reader.onload=()=>resolve(String(reader.result))
          reader.onerror=()=>reject(new Error('文件读取失败'))
          reader.readAsDataURL(file)
        })
        await change('material',{name:file.name,content:url.split(',')[1]})
        setFile(undefined)
        input.reset()
      },'已上传')
    }}>
      <label>选择素材<input type="file" accept="image/*,audio/mpeg,video/mp4" onChange={ev=>setFile(ev.target.files?.[0])}/></label>
      <button disabled={!file||e.status==='archived'} className="primary">上传到本场</button>
    </form>
    {library.map(item=><div className="record" key={item.key}>
      <div><b>{item.name}</b><p>{Math.ceil(item.size/1024)} KB</p>
        {item.type==='image/jpeg'?<img src={media(e.id,item.key)} alt={item.name}/>:
          item.type==='audio/mpeg'?<audio controls preload="none" src={media(e.id,item.key)}/>:<video controls preload="metadata" src={media(e.id,item.key)}/>}
      </div>
      <button disabled={e.status==='archived'} onClick={()=>{if(confirm('确定从本场素材库移除？'))void run(()=>change('material',{remove:item.key}))}}>移除</button>
    </div>)}
  </section>
}

