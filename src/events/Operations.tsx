import {useEffect,useState} from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { api,awardNames,download,errorOf,localTime } from './client'
import type { Activity, Change, Dashboard, Person } from './client'
import { numberOf } from '../meeting/api'
import './operations.scss'
export type Run=(fn:()=>Promise<unknown>,notice?:string)=>void

export function TicketRecovery({p,change,run}:{p:Person;change:Change;run:Run}){
  const [ticket,setTicket]=useState('')
  useEffect(()=>{
    if(!ticket)return
    const timer=setTimeout(()=>setTicket(''),300000)
    return ()=>clearTimeout(timer)
  },[ticket])
  return <>
    <button onClick={()=>{
      const reason=prompt('请先当面核对 '+p.name+' · '+numberOf(p.num)+'，填写核验方式。请勿填写个人证件号码。')
      if(reason?.trim()) void run(async()=>{
        const res=await change<{code:string;key:string}>('recover',{pid:p.id,reason})
        setTicket(location.origin+'/h5/'+res.code+'#recover='+res.key)
      },'')
    }}>补领凭证</button>
    {ticket && <div className="shade"><section role="dialog" aria-modal="true" className="box modal recovery">
      <h2>补领签到凭证</h2><strong>{p.name} · {numberOf(p.num)}</strong>
      <QRCodeSVG value={ticket} size={210} marginSize={4}/>
      <p>请本人现场扫码。5 分钟有效，只能使用一次。领取后原设备凭证失效。</p>
      <button onClick={()=>setTicket('')}>关闭补领码</button>
    </section></div>}
  </>
}

export function ExtraDraw({event:e,change,run}:{event:Activity;change:Change;run:Run}){
  return <details className="box extra"><summary>临时加奖</summary>
    <p>以此刻的有效人员建立独立场次，原名单、结果和验证文件保持不变。请先完成原场对账，确认范围后另行配对。</p>
    <form onSubmit={ev=>{
      ev.preventDefault()
      const b=Object.fromEntries(new FormData(ev.currentTarget))
      if(!confirm('确认新建独立加奖场次？'+(b.scope==='all'?'原中奖人也可参与。':'仅限尚未中奖者。')))return
      void run(async()=>{
        const res=await change<{id:string}>('bonus',{title:b.title,scope:b.scope,revision:e.revision,prize:{name:b.name,count:Number(b.count),everyTimeGet:Number(b.every)}})
        location.assign('/admin/'+res.id+'/screen')
      })
    }}>
      <label>加奖场次名称<input required maxLength={50} name="title" defaultValue={e.title.slice(0,42)+' · 加奖'}/></label>
      <label>参与范围<select name="scope"><option value="remaining">未中奖人员</option><option value="all">全员特别奖</option></select></label>
      <label>奖品名称<input name="name" required maxLength={64}/></label>
      <div className="actions"><label>名额<input required type="number" min={1} name="count" defaultValue={1}/></label><label>每轮<input required type="number" min={1} name="every" defaultValue={1}/></label></div>
      <button className="primary" disabled={e.pending || e.correcting}>创建加奖场次</button>
    </form>
  </details>
}
function Countdown({until}:{until:string}){
  const [time,setTime]=useState(()=>Date.now())
  useEffect(()=>{const timer=setInterval(()=>setTime(Date.now()),1000);return ()=>clearInterval(timer)},[])
  const seconds=Math.max(0,Math.ceil((Date.parse(until)-time)/1000))
  return <p>{seconds?'距领取截止 '+Math.floor(seconds/3600)+' 小时 '+Math.floor(seconds/60)%60+' 分 '+seconds%60+' 秒':'领取时间已截止'}</p>
}
export function AwardReport({data,run,change}:{data:Dashboard;run:Run;change:Change}){
  const [filter,setFilter]=useState('')
  const [state,setState]=useState('')
  const [prize,setPrize]=useState('')
  const {awards,event:e}=data
  const list=awards.filter(a=>(!state||a.state===state)&&(!prize||a.prizeId===prize)&&[a.name,a.department,numberOf(a.num),a.prize].some(v=>v?.includes(filter.trim())))
  const inventory=e.prizes.map(p=>{
    const wins=awards.filter(a=>a.prizeId===p.id&&a.state!=='void')
    return [p.name,p.count,wins.length,wins.filter(w=>w.state==='redeemed').length,p.count-wins.length]
  })
  return <section className="box report">
    <div className="row"><h2>中奖明细 · {list.length} 条</h2>
      {data.role==='owner' && <button onClick={()=>void run(async()=>{
        await change('export',{kind:'统计报表'})
        download(e.title+'-发奖统计',[
          ['活动','登记人数','有效人数','待领取','已领取','冻结','作废'],
          [e.title,data.people.length,data.people.filter(p=>p.eligible).length,...['issued','redeemed','held','void'].map(k=>awards.filter(a=>a.state===k).length)],
          [],['奖品','总数','中奖','已领','剩余名额'],...inventory,[],
          ['姓名','幸运号','部门','奖项','状态','核销人','核销时间'],...list.map(a=>[a.name,numberOf(a.num),a.department,a.prize,awardNames[a.state],a.worker,localTime(a.redeemed)])])
      },'已生成筛选报表')}>导出统计报表</button>}
    </div>
    {e.claimUntil && <Countdown until={e.claimUntil}/>}
    <div className="table"><table><thead><tr>{['奖品','总数','中奖','已领','剩余名额'].map(s=><th key={s}>{s}</th>)}</tr></thead><tbody>{inventory.map((line,i)=><tr key={i}>{line.map((cell,k)=><td key={k}>{cell}</td>)}</tr>)}</tbody></table></div>
    <div className="actions">
      <input type="search" placeholder="姓名、部门或幸运号" value={filter} onChange={ev=>setFilter(ev.target.value)}/>
      <select aria-label="核销状态" value={state} onChange={ev=>setState(ev.target.value)}><option value="">全部状态</option>{Object.entries(awardNames).map(([k,name])=><option key={k} value={k}>{name}</option>)}</select>
      <select aria-label="筛选奖项" value={prize} onChange={ev=>setPrize(ev.target.value)}><option value="">所有奖项</option>{e.prizes.map(p=><option value={p.id} key={p.id}>{p.name}</option>)}</select>
    </div>
    {list.map(w=><div key={w.id} className="record"><div><b>{w.name} · {numberOf(w.num)}</b><p>{w.prize}　{w.department}　{w.worker && w.worker+' · '+localTime(w.redeemed)}</p>
      {w.reviewReason && <p>复核 · {w.reviewerRequest} · {w.reviewReason} · {w.decision==='approve'?'已更正':w.decision==='reject'?'已驳回':'待审批'}</p>}</div>
      <div className="actions"><span className={'status '+w.state}>{awardNames[w.state]}</span>
        {w.state==='redeemed' && data.role==='owner' && e.status!=='archived' && !w.decision && (w.reviewerRequest?
          <><button onClick={()=>void run(()=>change('review',{decision:'reject',awardId:w.id}))}>驳回</button>
          <button onClick={()=>{if(confirm('确认未发放实物？将恢复待领取状态。'))void run(()=>change('review',{decision:'approve',awardId:w.id}))}}>确认更正</button></>:
          <button onClick={()=>{const reason=prompt('填写误核销原因，需另一名负责人审批');if(reason?.trim())void run(()=>change('review',{decision:'request',awardId:w.id,reason}))}}>申请复核</button>)}
      </div>
    </div>)}
    {!list.length && <p className="empty">暂无匹配的中奖记录</p>}
  </section>
}

export function Password({username,close}:{username:string;close:()=>void}){
  const [failure,setFailure]=useState('')
  return <div className="shade"><section className="box modal" role="dialog" aria-modal="true">
    <h2>更新口令 · {username}</h2><form onSubmit={async ev=>{
      ev.preventDefault()
      const body=Object.fromEntries(new FormData(ev.currentTarget))
      if(body.newPassword!==body.repeat){setFailure('两次输入不一致');return}
      try{await api('password',{username,...body});alert('已更新，请使用新口令登录');location.reload()}catch(e){setFailure(errorOf(e))}
    }}>
      <label>本人当前口令<input name="currentPassword" type="password" required autoComplete="current-password"/></label>
      <label>新口令<input name="newPassword" type="password" minLength={12} required autoComplete="new-password"/></label>
      <label>再次输入新口令<input name="repeat" type="password" minLength={12} required autoComplete="new-password"/></label>
      {failure&&<p role="alert">{failure}</p>}
      <div className="actions"><button className="primary">确认更新</button><button type="button" onClick={close}>取消</button></div>
    </form>
  </section></div>
}

type Report={count:number;latest:string;failure:string;running:boolean;uptime:number}
export function Backup({run}:{run:Run}){
  const [data,setData]=useState<Report>()
  useEffect(()=>{
    let done=false
    const load=()=>api<Report>('backup').then(v=>{if(!done)setData(v)}).catch(()=>{})
    void load()
    const timer=setInterval(load,30000)
    return ()=>{done=true;clearInterval(timer)}
  },[])
  return <section className="box"><div className="row"><h2>服务与备份</h2><button disabled={data?.running} onClick={()=>void run(async()=>setData(await api<Report>('backup',{})),'加密备份完成')}>立即备份</button></div>
    <p>业务库和媒体每 24 小时自动备份，保留最近 14 份。换机前请另存本场抽奖验证文件。</p>
    {data && <p>运行 {Math.floor(data.uptime/60)} 分钟 · 共 {data.count} 份 · {data.latest?new Date(Number(data.latest.slice(7,20))).toLocaleString():'暂无备份'} {data.failure}</p>}
  </section>
}
