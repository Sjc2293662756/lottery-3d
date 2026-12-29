import { useEffect, useState } from 'react'
import { api,errorOf } from './client'
import type { LiveState } from './remote'
import './control.scss'

interface Room {title:string;status:string;online:boolean;busy:boolean;feedback:string;state?:LiveState;pending:boolean;paused:boolean}

export default function Control({id}:{id:string}){
  const [room,setRoom]=useState<Room>()
  const [error,setError]=useState('')
  const [busy,setBusy]=useState(false)
  const path='control/'+id
  useEffect(()=>{
    let closed=false, timer=0
    const poll=async()=>{
      try{
        const data=await api<Room>(path)
        if(!closed){setRoom(data);setError('')}
      }catch(e){if(!closed)setError(errorOf(e))}
      finally{if(!closed)timer=window.setTimeout(poll,950)}
    }
    void poll()
    return ()=>{closed=true;clearTimeout(timer)}
  },[path])
  const state=room?.state
  const prize=state?.prizes?.find(item=>item.id===state.prizeId) || state?.prizes?.at(-1)
  const wait=state && ['idle','presenting'].includes(state.phase)
  const spinning=state?.phase==='spinning'
  const send=async(action:string,prizeId?:string,winner?:string)=>{
    if(!state || busy)return
    const reason=winner?prompt('作废 '+winner+' 的中奖，归还名额且本人不再参与。请填写原因后确认。'):undefined
    if(winner&&!reason?.trim())return
    setBusy(true)
    try{setRoom(await api<Room>(path,{action,prizeId,stamp:state.stamp,winner,reason}))}
    catch(e){setError(errorOf(e))}
    finally{setBusy(false)}
  }
  return <main className="host-console"><header><a href={'/admin/'+id+'/overview'}>← 活动后台</a><span>{!error && room?.online?'● 展示设备在线':'○ 展示设备离线'}</span></header>
    <h1>{room?.title} · 主持台</h1>
    <div role="status">{error || (!room?.online?'请先在投影电脑配对并打开大屏':room.busy?'等待大屏执行…':room.feedback||'已连接正式展示窗')}</div>
    {state && <fieldset disabled={busy||room?.busy||!!error}>
      <div className="host-stats"><span>参与 <b>{state.people}</b></span><span>剩余 <b>{state.remaining}</b></span><span>中奖 <b>{state.winners}</b></span></div>
      {state.phase==='wall'?<><h2>签到墙 · 待入场 {state.queue||0} 人</h2>
        <button onClick={()=>send('skipQueue')}>跳过排队动画，全部上墙</button></>:<>
        <label>当前奖项<select value={prize?.id} disabled={!wait || !!state.overlay} onChange={ev=>send('selectPrize',ev.target.value)}>
          {state.prizes?.map(p=><option key={p.id} value={p.id}>{p.name}　剩余 {p.countRemain} / {p.count}</option>)}
        </select></label>
        {state.blocked && <p>{state.blocked}</p>}
        <button className="primary" disabled={!spinning && (!wait || !!state.paused || !!state.overlay || !prize?.countRemain || !state.remaining || !!state.blocked)}
          onClick={()=>send(spinning?'stop':'start')}>{spinning?'停止并开奖':state.paused?'已暂停开抽':'开始抽奖'}</button>
        {state.phase==='revealing' && <button onClick={()=>send('skipReveal')}>跳过动画</button>}
        <div className="host-grid">
          <button disabled={!wait} onClick={()=>send(state.paused?'resume':'pause')}>{state.paused?'恢复开抽':'暂停开抽'}</button>
          <button disabled={!wait||!state.replay} onClick={()=>send('replayReveal')}>重放揭晓</button>
          <button disabled={!wait} onClick={()=>send('gift')}>展示奖品</button>
          <button disabled={!wait} onClick={()=>send('countdown')}>开场倒计时</button>
          <button disabled={!wait} onClick={()=>send('ranking')}>幸运榜</button>
          <button disabled={!wait} onClick={()=>send('closing')}>结束画面</button>
        </div>
        {state.overlay && <button onClick={()=>send('dismiss')}>关闭展示</button>}
        {state.last?.length ? <details><summary>本轮中奖及补抽</summary>{state.last.map(name=><div className="record" key={name}>{name}
          <button disabled={!!state.overlay||!!room?.pending||!state.replay} onClick={()=>send('void',undefined,name)}>作废并归还名额</button>
        </div>)}<p>作废后重新点击开始抽奖即可补抽。超过 30 人请在原设备查看。</p></details>:null}
        <small>{room?.pending?'有结果待同步':'请以大屏实际画面为准'} · 整轮撤销请在原展示设备核对操作</small>
      </>}
    </fieldset>}
  </main>
}
