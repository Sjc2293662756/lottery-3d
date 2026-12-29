import { useEffect,useState } from 'react'
import { connectDisplay } from './remote'
import { gate, screenId,scoped } from '../views/lottery/core/scope'
import lottery,{ isActivityStale } from '../views/lottery/core/lottery-config'
import status from '../views/lottery/core/lottery-status'
import { dispatchLotteryCommand,canReplayReveal } from '../views/lottery/core/lottery-controller'
import { isShowcaseActive, stopShowcase } from '../views/lottery/core/lottery-showcase'
import { bus } from '../views/lottery/core/event-bus'
import { toast } from '../views/lottery/components/feedback'
import { createKeyValueStore } from '../views/lottery/core/idb-kv'
import { createVerificationPackage } from '../views/lottery/core/lottery-fairness'
import { stopMusic } from '../views/lottery/core/lottery-music'
import { media } from '../meeting/api'
import type { Look } from './client'
import './control.scss'

const backups=createKeyValueStore(scoped('event-round-backups'),'rounds')
export async function lastBackup(){
  return backups('readonly',store=>store.get('latest'))
}
async function saveRound(){
  const pkg=createVerificationPackage()
  try{
    await backups.transaction('readwrite',store=>{
      store.put(pkg,'latest')
      store.put(pkg,pkg.drawLog.length%5)
    })
  }catch{toast('本轮备用副本未写入，请手动下载验证文件')}
}
export function useRoundBackup(){
  useEffect(()=>{
    const backup=()=>{if(!isActivityStale())void saveRound()}
    bus.on('lottery-win-reveal',backup)
    return ()=>bus.off('lottery-win-reveal',backup)
  },[])
}

export default function RemoteStage({look}:{look:Look}){
  const [style,setStyle]=useState(look)
  useEffect(()=>{
    const update=(event:Event)=>setStyle((event as CustomEvent<Look>).detail)
    window.addEventListener('event-appearance',update)
    return ()=>window.removeEventListener('event-appearance',update)
  },[])
  const [overlay,setOverlay]=useState('')
  const [step,setStep]=useState(0)
  useEffect(()=>{
    let paused=false, visible='', serial=0
    const show=(name:string)=>{
      visible=name
      setStep(0);setOverlay(name)
      gate.paused=paused||!!visible
      serial++
    }
    const clear=()=>show('')
    window.addEventListener('dismiss-show',clear)
    const state=()=>{
      const active=lottery.getCurrentPrize()
      const prizeId=active?.id??lottery.prizeList.at(-1)?.id
      const phase=status.getPhase()
      const last=lottery.drawLog.findLast(item=>item.type==='draw' && !item.undone)
      return {
        phase,stamp:[phase,prizeId,lottery.drawLog.length,serial].join('/'),title:lottery.headerTitle,
        prizes:lottery.prizeList.map(p=>({id:p.id,name:p.name,count:p.count,countRemain:p.countRemain})),prizeId,
        people:lottery.cardList.length,remaining:lottery.cardListRemainAll.length,winners:lottery.cardListWinAll.length,
        paused,overlay:visible,blocked:gate.blocked,replay:canReplayReveal(),
        last:phase==='presenting'?last?.winnerNames.slice(0,30):[],
      }
    }
    const off=connectDisplay(screenId!,state,async cmd=>{
      if(isActivityStale())return false
      const {action}=cmd
      if(action==='dismiss'){clear();return true}
      if(action==='stop'){
        if(status.getPhase()!=='spinning')return false
        void dispatchLotteryCommand({action})
        return true
      }
      if(action==='skipReveal')return dispatchLotteryCommand({action})
      if(!status.isWait() && !isShowcaseActive())return false
      if(action==='pause'||action==='resume'){
        paused=action==='pause'
        gate.paused=paused||!!visible
        serial++
        return true
      }
      if(['gift','ranking','closing','countdown'].includes(action)){
        if(action==='closing')stopMusic()
        stopShowcase({finish:true});show(action);return true
      }
      if(visible)return false
      if(action==='void' && cmd.winner && cmd.reason)return dispatchLotteryCommand({action:'voidLatest',winner:cmd.winner,reason:cmd.reason})
      if(action==='selectPrize' && cmd.prizeId)return dispatchLotteryCommand({action,prizeId:cmd.prizeId})
      if(action==='start'||action==='replayReveal'||action==='winnerOverview'||action==='winnerNextGroup'||action==='winnerPreviousGroup')return dispatchLotteryCommand({action})
      return false
    },()=>{gate.blocked='抽奖已结束'})
    return ()=>{off();gate.paused=false;window.removeEventListener('dismiss-show',clear)}
  },[])
  useEffect(()=>{
    if(!overlay)return
    const close=()=>window.dispatchEvent(new Event('dismiss-show'))
    const key=(ev:KeyboardEvent)=>{if(ev.key==='Escape')close()}
    window.addEventListener('keydown',key)
    const timer=setInterval(()=>setStep(n=>n+1),overlay==='countdown'?1000:5000)
    const dismiss=overlay==='countdown'?setTimeout(close,3000):0
    return ()=>{clearInterval(timer);clearTimeout(dismiss);window.removeEventListener('keydown',key)}
  },[overlay])
  if(!overlay)return null
  const prize=lottery.getCurrentPrize()
  const winners=lottery.prizeList.flatMap(p=>p.cardListWin.map(c=>({name:c.name,prize:p.name})))
  const offset=(step%Math.max(1,Math.ceil(winners.length/9)))*9
  return <section className="show-overlay" role="dialog" aria-modal="true" aria-label="舞台展示">
    <p>{lottery.headerTitle}</p>
    {overlay==='countdown'?<h2>{Math.max(1,3-step)}</h2>:overlay==='closing'?<>
      <h2>{style.closingText||'感谢参与，明年再见'}</h2>
      {style.finale && <audio controls autoPlay src={media(screenId!,style.finale)}/>}
    </>:
      overlay==='gift'?<>{prize?.img && <img src={prize.img} alt="奖品"/>}<h2>{prize?.name}</h2><p>共 {prize?.count} 份</p></>:
      <><h2>幸运榜</h2><div className="roll">{winners.slice(offset,offset+9).map(w=><strong key={w.name}>{w.name}<small>{w.prize}</small></strong>)}</div>{!winners.length&&<p>敬请期待</p>}</>}
    <button onClick={()=>window.dispatchEvent(new Event('dismiss-show'))}>关闭展示</button>
  </section>
}
