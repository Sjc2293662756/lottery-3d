import { useEffect, useState } from 'react'
import Lottery from '../views/lottery/components/Lottery'
import RemoteStage,{ lastBackup, useRoundBackup } from './RemoteStage'
import { toast } from '../views/lottery/components/feedback'
import { bus } from '../views/lottery/core/event-bus'
import lottery, { isActivityStale } from '../views/lottery/core/lottery-config'
import { gate, progressKey, scoped, screenId } from '../views/lottery/core/scope'
import { ensureSeedCommit } from '../views/lottery/core/lottery-fairness'
import { makeConfigApplication } from '../views/lottery/core/config-apply'
import { planProgressRestore } from '../views/lottery/core/progress-restore'
import { loadUserConfig, type PrizeConfig } from '../views/lottery/core/config-store'
import { applyEventAppearance } from './event-appearance'
import { clearMusic,putMusic } from '../views/lottery/core/lottery-music-store'
import { refreshMusicSource } from '../views/lottery/core/lottery-music'
import type { Look } from './client'
import status from '../views/lottery/core/lottery-status'
import { media, displayName, request, RequestError } from '../meeting/api'

interface Run {
  id:string; epoch:number; revision:number; binding:string|null
  snapshot:{title:string;members:{id:string;num:number;name:string;avatar?:string}[];prizes:(PrizeConfig & {id:string})[]}
  appearance:Look; correction:{id:string}|null
  published:{pid:string;prizeId:string;drawIndex:number}[]
  logLength:number
}
const cacheKey=scoped('eventBinding')
const revealed=scoped('eventRevealed')
const post=<T,>(op:string,data={})=>request<T>('v1/screen/'+screenId+'/'+op,data)
const saved=()=>JSON.parse(localStorage.getItem(progressKey)||'null')
const explain=(e:unknown)=>e instanceof Error?e.message:'服务连接失败'

async function loadSoundtrack(look:Look){
  const key=scoped('event-soundtrack')
  const previous=localStorage.getItem(key)
  if(!look.soundtrack && !previous)return
  if(look.soundtrack===previous)return
  const url=await asset(look.soundtrack)
  if(url)await putMusic(url)
  else await clearMusic()
  localStorage.setItem(key,look.soundtrack||'')
  await refreshMusicSource()
}

async function asset(id?:string) {
  if(!id) return undefined
  const response=await fetch(media(screenId!,id),{cache:'no-store'})
  if(!response.ok) throw new Error('素材未能载入，请检查授权和图片')
  const blob=await response.blob()
  return new Promise<string>((resolve,reject)=>{
    const reader=new FileReader()
    reader.onload=()=>resolve(String(reader.result))
    reader.onerror=()=>reject(new Error('图片加载失败'))
    reader.readAsDataURL(blob)
  })
}

async function prepare(active:()=>boolean) {
  let run:Run
  let offline=false
  try {run=await post<Run>('snapshot')} catch(e) {
    if(e instanceof RequestError || !localStorage.getItem(cacheKey)) throw e
    run=JSON.parse(localStorage.getItem(cacheKey)!)
    offline=true
  }
  if(!active()) return
  const {members,prizes,title}=run.snapshot
  if(!loadUserConfig()){
    if(saved() || offline) throw new Error('本机配置缺失，请先核对存档')
    // 媒体先写入本场 IndexedDB，只有图片和配置均成功后才重新载入。
    const roster=[]
    for(const p of members){
      if(!active())return
      roster.push({name:displayName(p),avatar:await asset(p.avatar)})
    }
    const mapped=await Promise.all(prizes.map(async p=>({name:p.name,count:p.count,everyTimeGet:p.everyTimeGet,presentation:p.presentation,img:await asset(p.img)})))
    if(active()) await makeConfigApplication(async()=>active())({version:1,headerTitle:title,prizes:mapped,roster})
    return
  }
  if(title!==lottery.headerTitle || members.length!==lottery.cardList.length || members.some((p,i)=>lottery.cardList[i].name!==displayName(p)) ||
    prizes.length!==lottery.prizeList.length || prizes.some((p,i)=>{
      const local=lottery.prizeList[i]
      return local.name!==p.name || local.count!==p.count || local.everyTimeGet!==p.everyTimeGet
    })) throw new Error('本机与冻结名单或奖项不一致，已停止加载')
  if(run.binding && (run.binding!==lottery.seedCommit || (saved()?.revision??0)<run.revision)) throw new Error('本机没有原抽奖进度，请用对应的验证文件恢复')
  if(isActivityStale()) throw new Error('另一窗口已更新进度，请刷新')
  await ensureSeedCommit()
  const record=saved()
  if(!record || record.seedCommit!==lottery.seedCommit || record.revision<run.revision) throw new Error('本机进度落后或无法保存，请核对原始记录')
  if(!active())return
  run.binding=lottery.seedCommit
  if(!offline) await post('bind',{runId:run.id,epoch:run.epoch,binding:run.binding,revision:record.revision})
  if(!active())return
  applyEventAppearance(run.appearance, prizes)
  if(!offline)await loadSoundtrack(run.appearance).catch(()=>toast('自定义音乐未载入，保留原音源'))
  localStorage.setItem(cacheKey,JSON.stringify(run))
  return run
}

function connect(run:Run) {
  let closed=false, sending=false, correcting=false, warned=false
  let revision=run.revision
  const key={runId:run.id,epoch:run.epoch,binding:run.binding}
  const lookup=new Map(lottery.cardList.map((c,i)=>[c.id,run.snapshot.members[i].id]))
  const fail=(reason:string)=>{
    gate.blocked=reason
    toast(reason,10000)
  }
  function mark(){
    try {
      const r=saved()
      if(!r || r.drawLog.length!==lottery.drawLog.length) throw new Error()
      localStorage.setItem(revealed,String(r.revision))
    }catch{fail('本机进度写入失败，请先核对并导出记录')}
  }
  async function send(){
    if(isActivityStale()) throw new Error('进度已过期')
    const r=saved()
    if(!r || r.drawLog.length!==lottery.drawLog.length || r.seedCommit!==key.binding) return fail('本机保存异常，已暂停发布')
    if(!r.drawLog.length || r.revision<=revision || Number(localStorage.getItem(revealed))!==r.revision) return
    const winners=lottery.prizeList.flatMap((prize,index)=>prize.cardListWin.map(card=>({
      pid:lookup.get(card.id),prizeId:run.snapshot.prizes[index].id,
      drawIndex:lottery.drawLog.findLastIndex(entry=>entry.type==='draw' && !entry.undone && entry.prizeId===prize.id && entry.winnerIds.includes(card.id)),
    })))
    const receipt=await post<{revision:number}>('results',{...key,base:revision,revision:r.revision,winners,logLength:lottery.drawLog.length,correctionId:run.correction?.id})
    revision=receipt.revision
    run.revision=revision
    run.correction=null
    localStorage.setItem(cacheKey,JSON.stringify(run))
  }
  async function tick(){
    if(closed || sending || correcting || isActivityStale()) return
    sending=true
    try {
      const state=await post<Pick<Run,'revision'|'correction'|'appearance'>>('heartbeat',{...key,revision:lottery.drawLog.length?saved()?.revision:0})
      if(closed)return
      if(state.revision>(saved()?.revision??0))return fail('远端结果版本更高，请核对原设备')
      revision=state.revision
      run.correction=state.correction
      if(status.isWait()){
        if(JSON.stringify(run.appearance)!==JSON.stringify(state.appearance)){
          applyEventAppearance(state.appearance,run.snapshot.prizes)
          void loadSoundtrack(state.appearance).catch(()=>toast('自定义音乐未载入，保留原音源'))
          run.appearance=state.appearance
          window.dispatchEvent(new CustomEvent('event-appearance',{detail:state.appearance}))
          // 即使没有新中奖也要更新离线副本，断网刷新不能回到旧场景。
          try { localStorage.setItem(cacheKey, JSON.stringify(run)) }
          catch { toast('场景已切换，但未能缓存，请检查本机存储空间') }
        }
        await send()
      }
      if(!run.correction && gate.blocked==='更正待确认') gate.blocked=''
      if(warned)toast('已恢复连接')
      warned=false
    }catch(e){
      if(!warned && !closed){
        if(e instanceof RequestError && e.status<500 && e.status!==429) fail(explain(e))
        else toast('暂时离线，本机结果保留，手机端待同步',8000)
      }
      warned=true
    }finally{sending=false}
  }
  gate.correct=async(ids,apply,remoteReason)=>{
    if(!status.isWait() || sending || correcting || gate.blocked){toast(gate.blocked||'正在同步，请稍后再试');return false}
    const reason=remoteReason ?? window.prompt('请填写作废或撤销原因')
    if(!reason?.trim()) return false
    correcting=true
    gate.blocked='更正待确认'
    try{
      await send()
      if(ids.length) run.correction=await post<{id:string}>('hold',{...key,base:revision,targets:ids.map(id=>lookup.get(id)),reason})
      if(!status.isWait() || isActivityStale() || !apply()){
        if(run.correction) await post('cancel',{...key,correctionId:run.correction.id,revision})
        run.correction=null
        return false
      }
      mark()
      try {await send()}catch(e){toast('更正待同步，暂不发奖。'+explain(e))}
      return true
    }catch(e){toast(explain(e));return false}
    finally{correcting=false;if(!run.correction && gate.blocked==='更正待确认') gate.blocked=''}
  }
  const storageFail=()=>fail('存储异常，请立即备份，暂停新一轮抽奖')
  bus.on('storage-error',storageFail)
  bus.on('lottery-win-reveal',mark)
  const timer=window.setInterval(tick,2000)
  const initial=saved()
  if(run.correction)gate.blocked='更正待确认'
  if(run.correction && initial?.revision===revision && window.confirm('上一次更正未落盘，确认取消冻结并保留原中奖记录？')){
    void post('cancel',{...key,correctionId:run.correction.id,revision}).catch(e=>fail(explain(e)))
  }
  if(initial?.drawLog.length && initial.revision>revision && Number(localStorage.getItem(revealed))!==initial.revision){
    const names=initial.drawLog.at(-1).winnerNames.join('、')
    if(window.confirm('发现已保存但未确认公布的记录。请核对后确认发布，涉及 '+names)) mark()
    else gate.blocked='请刷新核对待发布结果'
  }
  void tick()
  return ()=>{
    closed=true
    clearInterval(timer)
    bus.off('storage-error',storageFail)
    bus.off('lottery-win-reveal',mark)
  }
}

export default function EventStage(){
  useRoundBackup()
  const [run,setRun]=useState<Run>()
  const [error,setError]=useState('')
  useEffect(()=>{
    let alive=true
    prepare(()=>alive).then(r=>{if(alive && r)setRun(r)}).catch(e=>{if(alive)setError(explain(e))})
    return ()=>{alive=false}
  },[])
  useEffect(()=>{if(run)return connect(run)},[run])
  if(run)return <><Lottery/><RemoteStage look={run.appearance}/></>
  async function recover(file:File){
    try{
      const record=await post<Run>('snapshot')
      if(record.correction)throw new Error('有待处理的更正，请先在原设备核对')
      const plan=await planProgressRestore(JSON.parse(await file.text()),lottery)
      if(!plan.ok)throw new Error(plan.reason)
      const restored=plan.saved
      const log=restored.drawLog ?? []
      if(record.binding!==restored.seedCommit || log.length!==record.logLength)throw new Error('备份和已公布场次或流水长度不同')
      const current=restored.prizeList!.flatMap((prize,i)=>prize.cardListWin.map(card=>{
        const id=typeof card==='string'?card:card.id
        const pid=record.snapshot.members[lottery.getUserById(id)!.index].id
        const drawIndex=log.findLastIndex(entry=>entry.type==='draw' && !entry.undone && entry.winnerIds.includes(id))
        return {pid,prizeId:record.snapshot.prizes[i].id,drawIndex}
      }))
      if(current.length!==record.published.length || current.some(w=>!record.published.some(p=>p.pid===w.pid && p.prizeId===w.prizeId && p.drawIndex===w.drawIndex)))throw new Error('备份与已发奖记录不符')
      if(!confirm('备份已复算通过，有效中奖 '+current.length+' 人。确认原设备已经停止，使用此进度？'))return
      const written=lottery.replaceProgress(restored,record.revision)
      if(!written.ok) throw new Error(written.reason)
      localStorage.setItem(revealed,String(saved().revision))
      location.reload()
    }catch(e){setError(explain(e))}
  }
  return <main style={{background:'#241329',color:'#ffdea9',minHeight:'100vh',padding:'40vh 8vw',textAlign:'center'}}>
    <h2>{error || '正在核对名单与奖项…'}</h2>
    {error && loadUserConfig() && <p><label>从验证文件恢复 <input type="file" accept=".json" onChange={e=>{
      const file=e.target.files?.[0];e.target.value='';if(file)void recover(file)
    }}/></label></p>}
    {error && loadUserConfig() && <button onClick={async()=>{
      try{
        const pkg=await lastBackup()
        if(!pkg)throw new Error('本机没有可用副本，请导入验证文件')
        await recover(new File([JSON.stringify(pkg)],'本机备份.json'))
      }catch(err){setError(explain(err))}
    }}>核对上次本机备份</button>}
    {error && <a style={{color:'inherit'}} href="/screen">返回大屏配对</a>}
  </main>
}
