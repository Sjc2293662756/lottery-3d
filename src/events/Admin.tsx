import { createRoot } from 'react-dom/client'
import { useState,useEffect,useRef } from 'react'
import type { FormEvent,ReactNode } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Activity as Pulse, ArrowLeft, ArrowRight, CalendarDays, ChartNoAxesCombined, CircleCheck, ClipboardList, Copy, ExternalLink, Gift, LayoutDashboard, LogOut, MonitorPlay, Plus, QrCode, Settings, ShieldCheck, Sparkles, Ticket, Trash2, Trophy, Upload, Users, X } from 'lucide-react'
import { ConnectionError,media,numberOf,RequestError,requestId } from '../meeting/api'
import {AwardReport,Backup,ExtraDraw,Password,TicketRecovery} from './Operations'
import Control from './Control'
import {Materials} from './Materials'
import Appearance from './Appearance'
import { previewWall } from '../meeting/wall-scenes'
import { api,changeFor,statusNames,awardNames,roleNames,localTime,errorOf,parseFile,download,compress } from './client'
import type { Activity, Award, Dashboard,Listing, Person,Prize } from './client'
import './admin.scss'

const [, ,eventId,section='overview']=location.pathname.split('/')
const tabs=[
  ['overview','工作台',LayoutDashboard],['people','人员管理',Users],['checkin','签到管理',QrCode],['prizes','奖项配置',Gift],
  ['screen','展示大屏',MonitorPlay],['materials','活动素材',Sparkles],['awards','中奖与核销',Trophy],['audit','操作记录',ClipboardList],['settings','系统管理',Settings],
] as const
const names:Record<string,string>={material:'素材管理',bonus:'临时加奖',review:'核销复核',rotate:'更换签到码',open:'开放活动',configure:'修改奖项',appearance:'发布外观',pair:'生成配对码',revoke:'撤销设备',pause:'发奖设置',approve:'祝福审核',participant:'更新人员',import:'批量导入',lock:'锁定名单',role:'账号权限',finish:'结束抽奖',archive:'归档',export:'导出数据'}
const label=(e:Activity)=>e.mode==='scan'?'微信签到':'导入名单'
const draft=(e:Activity)=>['draft','open'].includes(e.status)
const online=(e:Activity)=>e.paired && e.lastSeen && Date.now()-new Date(e.lastSeen).getTime()<30000
const pathOf=(id:string,tab='overview')=>'/admin/'+id+'/'+tab
const hub=(tab:string)=>pathOf(eventId,tab)
const form=(event:FormEvent<HTMLFormElement>)=>{event.preventDefault();return Object.fromEntries(new FormData(event.currentTarget))}
const Brand=()=> <div className="brand"><span><Sparkles size={21}/></span>年会抽奖</div>
const Status=({state}:{state:string})=><span className={'status '+state}>{statusNames[state] || awardNames[state]}</span>
const External=({href,children}:{href:string;children:ReactNode})=><a className="btn" target="_blank" rel="noreferrer" href={href}>{children}<ExternalLink size={14}/></a>

function Login(){
  const [error,setError]=useState('')
  return <main className="entrance-login"><div className="login-cover"><Brand/><div><small>ANNUAL GALA　 /　 EVENT DESK</small><h1>欢聚一堂<br/>共赴好时光</h1><p>签到 · 抽奖 · 领奖</p></div><div className="orb-art" aria-hidden="true"><i/><i/><i/><i/></div></div>
    <form className="login-panel" onSubmit={async ev=>{
      const input=form(ev)
      try{await api('sessions',input);location.reload()}catch(e){setError(errorOf(e))}
    }}><span className="stamp"><ShieldCheck/></span><h2>登录管理后台</h2><p>使用工作人员账号进入活动工作台</p>
      <label>账号<input name="username" autoComplete="username" required placeholder="请输入账号" /></label>
      <label>口令<input type="password" name="password" autoComplete="current-password" required placeholder="请输入口令" /></label>
      {error && <p className="failure" role="alert">{error}</p>}<button className="primary">登录 <ArrowRight/></button>
      <div className="links"><a href="/screen">大屏配对 ↗</a><a href="/">本机抽奖 ↗</a></div></form>
  </main>
}

function DashboardApp(){
  const [listing,setListing]=useState<Listing>()
  const [data,setData]=useState<Dashboard>()
  const [login,setLogin]=useState(false)
  const [message,setMessage]=useState('')
  const [failure,setFailure]=useState('')
  const [network,setNetwork]=useState('')
  const [dismissed,setDismissed]=useState(false)
  const [lastSync,setLastSync]=useState('')
  const [refreshing,setRefreshing]=useState(false)
  const [revision,setRevision]=useState(0)
  const [busy,setBusy]=useState(false)
  const [pair,setPair]=useState('')
  const [preview,setPreview]=useState<{batch:string;rows:object[];count:number;problems:string[]}>()
  const [edit,setEdit]=useState<Partial<Person>>()
  const [filter,setFilter]=useState('')
  const [account,setAccount]=useState(false)
  const [passwordUser,setPasswordUser]=useState('')
  const [duplicatesOnly,setDuplicatesOnly]=useState(false)
  const [cloning,setCloning]=useState<string>()
  const timer=useRef(0)
  const retry=()=>setRevision(v=>v+1)
  useEffect(()=>{
    let stopped=false, next=0, current:AbortController|undefined
    function offline(){
      current?.abort()
      clearTimeout(next)
      setRefreshing(false)
      setNetwork('网络已断开')
    }
    async function pull(){
      clearTimeout(next)
      if(!navigator.onLine){offline();return}
      current?.abort()
      const controller=new AbortController()
      current=controller
      const options={signal:controller.signal,timeout:8000}
      setRefreshing(true)
      try{
        // 只在两份数据都成功返回后解除只读，旧请求不能覆盖重连后的结果。
        const [list,info]=await Promise.all([
          api<Listing>('events',undefined,options),
          eventId?api<Dashboard>('events/'+eventId,undefined,options):undefined,
        ])
        if(stopped||controller.signal.aborted)return
        setListing(list);setData(info);setNetwork('');setDismissed(false)
        setLastSync(new Date().toLocaleTimeString('zh-CN',{hour12:false}))
      }catch(err){
        if(stopped||controller.signal.aborted)return
        controller.abort()
        if(err instanceof RequestError && err.status===401){setLogin(true);return}
        if(err instanceof RequestError && [403,404].includes(err.status)){setData(undefined);setListing(undefined)}
        setNetwork(errorOf(err))
      }finally{
        if(!stopped && current===controller)setRefreshing(false)
      }
      if(!stopped)next=window.setTimeout(pull,eventId?4000:12000)
    }
    window.addEventListener('offline',offline)
    window.addEventListener('online',pull)
    void pull()
    return ()=>{
      stopped=true;clearTimeout(next);current?.abort()
      window.removeEventListener('offline',offline)
      window.removeEventListener('online',pull)
    }
  },[revision])
  async function run(fn:()=>Promise<unknown>,notice='已保存'){
    if(busy)return
    if(network||!navigator.onLine){setFailure('数据尚未同步，请在恢复连接后再操作');return}
    setBusy(true);setFailure('');setMessage('')
    try{
      await fn()
      setRevision(v=>v+1);setMessage(notice)
      clearTimeout(timer.current)
      timer.current=window.setTimeout(()=>setMessage(''),3500)
    }catch(err){
      if(err instanceof ConnectionError){
        setNetwork(errorOf(err))
        setFailure('操作结果尚未确认，请在同步后核对，避免重复提交')
        retry()
      }else setFailure(errorOf(err))
    }
    finally{setBusy(false)}
  }
  if(login)return <Login/>
  const reconnect=<button type="button" onClick={retry} disabled={refreshing}>{refreshing?'正在重试…':'立即重试'}</button>
  if(!listing) return <div className="wait">{network||'正在载入…'} {network && <>{reconnect} <a href="/admin">返回活动列表</a></>}</div>
  if(location.pathname.startsWith('/control/') && eventId)return <Control id={eventId}/>
  if(location.pathname==='/control' || location.pathname==='/control/')return <main className="host-console"><h1>请选择主持场次</h1><div className="stack">
    {listing.events.filter(e=>!['archived'].includes(e.status)&&(!('permission' in e) || listing.user.is_admin || ['owner','host'].includes(String(e.permission)))).map(e=><a key={e.id} className="btn" href={'/control/'+e.id}>{e.title} · {statusNames[e.status]}</a>)}
    <a href="/admin">返回活动后台</a></div></main>
  const e=data?.event
  const role=data?.role
  const owner=role==='owner'
  const manage=owner||role==='operator'
  const staff=role==='staff'
  const change=e?changeFor(e):null
  const people=data?.people||[]
  const eligible=people.filter(p=>p.eligible)
  const winners=(data?.awards||[]).filter(w=>w.state!=='void')
  const pending=people.filter(p=>p.wish && !p.approved)
  const total=e?.prizes?.reduce((sum,p)=>sum+p.count,0)||0
  const tabsShown=tabs.filter(([key])=>staff?key==='awards':owner?key!=='settings'||listing.user.is_admin:
    ['overview','awards'].includes(key)||(role==='operator'?['people','checkin'].includes(key):key==='screen'))
  const active=staff?'awards':tabsShown.some(([key])=>key===section)?section:'overview'
  const title=e?tabs.find(([key])=>key===active)![1]:'我的活动'
  const reward=(p:Person)=>winners.find(w=>w.pid===p.id)
  const namesSeen=new Map<string,number>()
  const normalizeName=(p:Person)=>p.name.normalize('NFKC').replace(/\s/g,'').toLowerCase()
  for(const p of eligible){const k=normalizeName(p);namesSeen.set(k,(namesSeen.get(k)||0)+1)}
  const duplicate=(p:Person)=>!!p.eligible && (namesSeen.get(normalizeName(p))||0)>1
  const suspected=people.filter(duplicate).length
  const rows=people.filter(p=>!duplicatesOnly||duplicate(p)).filter(p=>[p.name,p.department,p.employeeId,numberOf(p.num)].some(v=>v?.includes(filter.trim())))
  function editPerson(ev:FormEvent<HTMLFormElement>){
    const b=form(ev)
    void run(async()=>{
      await change!('participant',{...b,pid:edit?.id,eligible:b.eligible!=='no',hideAvatar:b.hide==='on'})
      setEdit(undefined)
    })
  }
  function transition(op:string,description:string){
    const reason=['archive','finish'].includes(op)?prompt(description+'。请输入对账说明'):confirm(description)?'已确认':''
    if(reason?.trim())void run(()=>change!(op,{count:eligible.length,revision:e?.revision,reason}),names[op]+'成功')
  }
  function exportRows(awards:boolean){
    const kind=awards?'中奖核销':'活动名单'
    void run(async()=>{
      await change!('export',{kind})
      download(e!.title+'-'+kind,awards?[
        ['幸运号','姓名','奖项','状态','流水序号','核销人','核销时间'],
        ...data!.awards.map(w=>[numberOf(w.num),w.name,w.prize,awardNames[w.state],w.drawIndex+1,w.worker,localTime(w.redeemed)])
      ]:[['姓名','工号','部门','幸运号','参抽资格','排除原因'],...people.map(p=>[p.name,p.employeeId,p.department,numberOf(p.num),p.eligible?'有效':'排除',p.reason])])
    },'已生成 CSV')
  }

  return <main className="workspace">
    <aside className="rail"><Brand/><a className="back" href="/admin"><CalendarDays/>全部活动</a>
      {e && <><div className="current"><small>当前活动</small><b>{e.title}</b></div><nav>
        {tabsShown.map(([id,name,Icon])=><a key={id} href={hub(id)} className={active===id?'active':''}><Icon/>{name}</a>)}
      </nav></>}
      <div className="bottom"><small>快捷入口</small><External href="/screen">连接大屏</External><External href="/">本机抽奖</External></div>
    </aside>
    <div className="surface">
      <header className="top"><div>{e && <a href="/admin"><ArrowLeft/>活动列表</a>} {e && <span> / </span>} {title}</div>
        <div className="actions"><button className="bare" onClick={()=>setPasswordUser(listing.user.username)}>修改口令</button>
        <button className="bare" aria-label="退出登录" title="退出登录" onClick={()=>void run(async()=>{await api('logout',{});location.assign('/admin')})}>{listing.user.username}<LogOut/></button></div>
      </header>
      <div className="page" aria-busy={busy}>
        {(failure||message) && <button className={'notice '+(failure?'failure':'')} role="alert" onClick={()=>{setFailure('');setMessage('')}}>{failure||message}<X/></button>}
        {network && <div className="sync-warning">
          <div>
            {!dismissed && <strong role="alert">{network}。连接恢复后将自动同步。</strong>}
            <span role="status">只读模式 · 上次同步 {lastSync}，数据可能已过期</span>
          </div>
          <div className="actions">{reconnect}
            {!dismissed && <button className="bare" aria-label="关闭连接提示" onClick={()=>setDismissed(true)}><X/></button>}
          </div>
        </div>}
        <fieldset className="dashboard-content" disabled={!!network}>
        {!e && <><div className="banner"><div><small>EVENTS　/　活动中心</small><h1>我的活动</h1><p>共 {listing.events.length} 场活动　·　{listing.events.filter(c=>c.status==='live'||c.status==='open').length} 场进行中</p></div>
          <div className="orb-art"><i/><i/><i/><i/></div>
          {listing.user.is_admin===1 && <button onClick={()=>setCloning('')}><Plus/>新建活动</button>}</div>
          <div className="section-title"><h2>活动列表</h2><External href="/screen/demo">预览签到墙</External></div>
          {!listing.events.length && <section className="box empty"><CalendarDays size={36}/><h3>暂无活动</h3><p>{listing.user.is_admin?'新建活动后即可配置奖品、邀请嘉宾并连接大屏。':'请联系管理员分配活动权限。'}</p></section>}
          <div className="events">{listing.events.map(c=><article className="box" key={c.id}>
            <div className="row"><Status state={c.status}/><small>{label(c)}</small></div><h2>{c.title}</h2>
            <p>{localTime(c.created)} 创建</p><div className="row"><span><Users/> {c.total} 人</span>
            {listing.user.is_admin===1 && <button aria-label={'复制'+c.title} onClick={()=>setCloning(c.id)}><Copy/>复制</button>}
            <a className="btn primary" href={pathOf(c.id)}>进入活动 <ArrowRight/></a></div>
          </article>)}</div></>}
        {e && data && change && <>
          <div className="section-title"><div><h1>{e.title}</h1><div className="inline"><Status state={e.status}/><small>{label(e)} · {roleNames[data.role]}</small></div></div>
            {owner && <div className="actions">
              {e.status==='draft' && <><button disabled={people.length>0} onClick={()=>{if(confirm('确认删除空草稿？'))void run(async()=>{await change('delete');location.assign('/admin')})}}><Trash2/>删除草稿</button><button className="primary" onClick={()=>transition('open','确认开放本场活动？')}>开放活动</button></>}
              {e.status==='open' && <button className="primary" disabled={busy||!eligible.length||eligible.length<total} onClick={()=>transition('lock','已登记 '+people.length+' 人，有效 '+eligible.length+' 人，排除 '+(people.length-eligible.length)+' 人，同名待核对 '+suspected+' 人，奖品 '+total+' 份。锁定后无法追加或修改，确定继续？')}>截止并锁定名单</button>}
              {e.status==='live' && <button onClick={()=>transition('finish','确认展示设备已停止抽奖，并已核对所有结果')}>结束抽奖</button>}
              {e.status==='finished' && <button onClick={()=>transition('archive','确认所有领奖已处理完毕，归档后停止领取与查询')}>归档活动</button>}
            </div>}
          </div>
          {(owner||role==='host') && <div className="actions host-links">
            <External href={'/control/'+e.id}>主持人控制台</External>
            {e.parentId&&<a className="btn" href={pathOf(e.parentId)}>返回主活动</a>}
            {suspected>0 && owner && <a className="duplicate" href={hub('people')}>{suspected} 位同名人员，请核对</a>}
          </div>}
          {active==='overview' && <Overview data={data} stale={!!network}/>}
          {owner && !e.parentId && active==='overview' && ['live','finished'].includes(e.status) && <ExtraDraw event={e} change={change} run={run}/>}
          {active==='people' && <section className="box">
            <div className="row"><h2>有效人员 {eligible.length} / {people.length}</h2><input type="search" placeholder="搜索姓名、工号、部门、幸运号" value={filter} onChange={ev=>setFilter(ev.target.value)}/></div>
            <div className="actions">
              <button onClick={()=>setDuplicatesOnly(v=>!v)}>{duplicatesOnly?'查看全部':'筛选同名 · '+suspected}</button>
              {owner && <button onClick={()=>exportRows(false)}>导出 CSV</button>}
              {manage && draft(e) && e.mode==='import' && <><button onClick={()=>setEdit({})}><Plus/>添加人员</button>
                <label className="btn primary"><Upload/>导入名单<input type="file" hidden accept=".xlsx,.csv,.txt" onChange={ev=>{
                  const f=ev.target.files?.[0];ev.target.value=''
                  if(f)void run(async()=>{
                    const items=await parseFile(f)
                    const result=await change<{batch:string;count:number;problems:string[]}>('preview',{rows:items})
                    setPreview({...result,rows:items})
                  },'')
                }}/></label></>}
            </div>
            {e.mode==='import' && <p>支持 Excel、CSV 和 TXT。建议首行填写姓名、工号、部门。文本格式可保留工号前导零。</p>}
            <div className="table"><table><thead><tr>{['幸运号','姓名','部门','工号','资格','奖品',''].map(s=><th key={s}>{s}</th>)}</tr></thead>
              <tbody>{rows.map(p=><tr key={p.id}><td>{numberOf(p.num)}</td><td>{p.name}{duplicate(p) && <small className="duplicate"> 同名</small>}</td><td>{p.department||'—'}</td><td>{p.employeeId||'—'}</td><td>{p.eligible?'有效':p.reason}</td><td>{reward(p)?.prize||'—'}</td><td><div className="actions">{manage && draft(e) && <button onClick={()=>setEdit(p)}>编辑</button>}{e.mode==='scan'&&owner&&!e.parentId&&e.status!=='archived' && <TicketRecovery p={p} change={change} run={run}/>}</div></td></tr>)}</tbody></table></div>
            {!rows.length && <p className="empty">没有符合条件的人员</p>}
          </section>}
          {active==='checkin' && owner && e.mode==='scan' && e.status==='open' && <div className="actions host-links"><button onClick={()=>{if(confirm('旧码将停止接受新签到。原设备仍能查看个人票。确认更换？'))void run(()=>change('rotate'))}}>更换签到二维码</button></div>}
          {active==='checkin' && <div className="columns"><section className="box"><h2>祝福审核 · 待处理 {pending.length}</h2>
            {!people.some(p=>p.wish) && <p className="empty">收到嘉宾祝福后，可在这里审核上墙。</p>}
            {people.filter(p=>p.wish).map(p=><div key={p.id} className="record"><div><strong>{p.name} · {numberOf(p.num)}</strong><p>{p.wish}</p></div>
              <button disabled={!p.eligible||e.status==='archived'} onClick={()=>void run(()=>change('approve',{pid:p.id,approved:!p.approved}))}>{p.approved?'撤下':'允许上墙'}</button></div>)}</section>
            <Invitation e={e}/></div>}
          {active==='prizes' && <Prizes key={e.version} e={e} submit={b=>void run(()=>change('configure',b))} error={setFailure}/>}
          {active==='materials' && <Materials e={e} change={change} run={run}/>}
          {active==='screen' && <div className="screen-settings"><section className="box device-settings"><h2>正式展示设备</h2>
            <p>{network?'待同步后确认设备状态':e.paired?(online(e)?'设备在线':'已配对，等待设备心跳'):'在投影电脑打开大屏，输入一次性配对码。配对码有效期 5 分钟。'}</p>
            <div className="actions"><External href={'/screen/'+(e.paired?e.id:'')}>打开大屏</External>
              {!e.paired && <button className="primary" onClick={()=>void run(async()=>setPair((await change<{code:string}>('pair')).code),'')}>生成配对码</button>}
              {owner && e.paired && <button onClick={()=>{if(confirm('确认原设备已停止且已备份？撤销后原设备将失去发布权限。'))void run(async()=>{await change('revoke');setPair('')})}}>撤销设备</button>}</div>
            {pair && !e.paired && <strong className="paircode">{pair}</strong>}
            <p>已绑定的抽奖进度换机前必须备份。请勿在抽奖中途直接关闭原展示窗。</p>
            <div className="actions"><External href={previewWall(e.title,e.appearance)}>模拟签到</External><External href={'/screen/'+e.id+'?mode=rehearsal'}>独立彩排</External></div>
            </section><Appearance key={e.styleVersion} e={e} canEdit={owner} busy={busy} submit={b=>void run(()=>change('appearance',b),'已发布，大屏将在待机或揭晓后自动更新')} error={setFailure}/></div>}
          {active==='awards' && <>
            <section className="box"><div className="row"><h2>奖品核销</h2>
              {owner && <div className="actions"><button onClick={()=>void run(()=>change('pause',{paused:!e.paused}))}>{e.paused?'恢复发奖':'暂停发奖'}</button><button onClick={()=>exportRows(true)}>导出中奖 CSV</button></div>}</div>
            {e.mode==='import' ? <Manual id={e.id} run={run}/> : <p>工作人员微信扫描嘉宾手机上的领奖码，登录授权账号后查验并确认发放。</p>}
            </section>
            {!staff && <AwardReport data={data} run={run} change={change}/>}</>}
          {active==='audit' && <section className="box"><h2>最近 100 条操作</h2>{data.logs.map((l,i)=><div className="record" key={i}><div><b>{names[l.action]||l.action}</b> {l.detail}<p>{l.actor}</p></div><small>{localTime(l.time)}</small></div>)}</section>}
          {active==='settings' && <Backup run={run}/>}
          {active==='settings' && e.status==='archived' && <section className="box">
            <h2>清理归档数据</h2><p>仅清理本场数据库记录。清理前自动创建加密备份，媒体文件与历史备份另行保留。</p>
            <button className="primary" disabled={busy} onClick={()=>{
              const title=prompt('将删除本场人员、中奖和核销记录。请输入完整活动名称确认。')
              if(title!==null)void run(async()=>{await api('archive/'+e.id+'/clear',{title});location.assign('/admin')})
            }}>备份并清理本场</button>
          </section>}
          {active==='settings' && <section className="box"><div className="row"><h2>工作人员与活动权限</h2><button onClick={()=>setAccount(true)}>添加账号</button></div>
            <p>账号启停对所有活动生效。分配的角色仅限本场。</p>
            {data.accounts.map(a=><div className="record" key={a.username}><b>{a.username}</b><div className="actions"><button onClick={()=>setPasswordUser(a.username)}>重置口令</button><select aria-label={a.username+'角色'} value={a.permission||''} onChange={ev=>void run(()=>change('role',{username:a.username,permission:ev.target.value}))}>
              <option value="">未授权</option>{Object.entries(roleNames).map(([key,v])=><option value={key} key={key}>{v}</option>)}</select>
              <button onClick={()=>{if(confirm('确定调整此账号在所有活动的登录权限？'))void run(()=>api('accounts',{username:a.username,enabled:!a.enabled}))}}>{a.enabled?'停用':'启用'}</button></div></div>)}
          </section>}
        </>}
        </fieldset>
      </div>
    </div>
    {passwordUser && <Password username={passwordUser} close={()=>setPasswordUser('')}/>}
    {cloning!==undefined && <Modal title={cloning?'复制活动':'新建活动'} close={()=>setCloning(undefined)}>
      <form onSubmit={ev=>{
        const input=form(ev)
        void run(async()=>{const c=await api<{id:string}>('events',{...input,source:cloning});location.assign(pathOf(c.id))})
      }}>
        <label>活动名称<input name="title" required maxLength={50} placeholder="例如 元旦年会"/></label>
        {!cloning?<label>名单来源<select name="mode"><option value="scan">微信扫码 · 现场开放签到</option><option value="import">文件导入 · 名单全员参与</option></select></label>:<p>只复制奖项、外观和名单模式。人员与中奖结果不会复制。</p>}
        <button className="primary" disabled={busy}>创建活动</button></form></Modal>}
    {account && <Modal title="添加工作人员" close={()=>setAccount(false)}><form onSubmit={ev=>{
      const input=form(ev);void run(async()=>{await api('accounts',input);setAccount(false)},'账号已创建，请分配角色')
    }}><label>账号<input required name="username" pattern="[a-zA-Z0-9_\-]{2,48}" placeholder="字母、数字、下划线或短横线"/></label><label>口令<input name="password" type="password" autoComplete="new-password" required minLength={12} placeholder="至少 12 位"/></label><button className="primary">保存账号</button></form></Modal>}
    {preview && <Modal title="核对导入名单" close={()=>setPreview(undefined)}>
      <p>共 {preview.rows.length} 行，可导入 {preview.count} 行。存在错误时整批暂不写入。</p>
      {preview.problems.map(line=><p key={line}>{line}</p>)}
      {(preview.rows as Person[]).slice(0,8).map((p,i)=><div className="record" key={i}>{p.name} <span>{p.employeeId}　{p.department}</span></div>)}
      <button disabled={busy||!!preview.problems.length} className="primary" onClick={()=>void run(async()=>{await change!('import',{rows:preview.rows,batch:preview.batch});setPreview(undefined)})}>确认导入</button>
    </Modal>}
    {edit && <Modal title={edit.id?'核对人员信息':'添加人员'} close={()=>setEdit(undefined)}>
      <form onSubmit={editPerson}><label>姓名<input required name="name" defaultValue={edit.name}/></label>
        <label>工号<input name="employeeId" defaultValue={edit.employeeId}/></label>
        <label>部门<input name="department" defaultValue={edit.department}/></label>
        {edit.id && <><label>参抽资格<select name="eligible" defaultValue={edit.eligible?'yes':'no'}><option value="yes">有效</option><option value="no">排除</option></select></label>
          <label>排除原因<input name="reason" defaultValue={edit.reason} placeholder="排除时必填"/></label><label className="inline"><input name="hide" type="checkbox"/>移除已上传头像</label></>}
        <button className="primary" disabled={busy}>保存人员</button>
      </form></Modal>}
  </main>
}
function Modal({title,children,close}:{title:string;children:ReactNode;close:()=>void}){
  return <div className="shade"><section className="box modal" role="dialog" aria-modal="true" aria-label={title}>
    <div className="row"><h2>{title}</h2><button className="bare" aria-label="关闭" onClick={close}><X/></button></div>{children}
  </section></div>
}
function Invitation({e}:{e:Activity}){
  const url=location.origin+'/h5/'+e.code
  const qr=useRef<HTMLDivElement>(null)
  if(e.parentId)return <aside className="box"><h2>独立加奖</h2><p>已沿用原活动幸运号。扫码嘉宾在原签到页查看加奖结果。</p><a className="btn" href={pathOf(e.parentId)}>查看主活动</a></aside>
  if(e.mode==='import')return <aside className="box"><h2>导入全员</h2><p>本场已选择导入名单，嘉宾无需扫码。请在人员管理核对参抽名单。</p><a className="btn" href={hub('people')}>前往人员管理</a></aside>
  return <aside className="box invite"><h2>签到二维码</h2>
    <div ref={qr}><QRCodeSVG title="本场活动签到" value={url} size={202} marginSize={4} level="M"/></div>
    <div className="actions"><External href={url}>手机预览</External><button onClick={()=>{
      const link=document.createElement('a');link.download='活动签到码.svg'
      link.href='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(new XMLSerializer().serializeToString(qr.current!.querySelector('svg')!))
      link.click()
    }}>下载</button></div>
    <p>{e.status==='draft'?'活动开放后才可签到。':''}{['localhost','127.0.0.1'].includes(location.hostname)?'本机预览地址，手机访问需部署到 HTTPS。':'请提前用微信实测扫码。'}</p>
  </aside>
}
function Overview({data,stale}:{data:Dashboard;stale:boolean}){
  const {event:e,people,awards}=data
  const valid=people.filter(p=>p.eligible)
  const total=e.prizes.reduce((s,p)=>s+p.count,0)
  const wins=awards.filter(w=>w.state!=='void')
  const received=wins.filter(w=>w.state==='redeemed').length
  const depts=new Map<string,number>()
  for(const p of valid) depts.set(p.department||'未填写',(depts.get(p.department||'未填写')||0)+1)
  const minutes=Array.from({length:12},(_,i)=>people.filter(p=>Math.floor((Date.now()-new Date(p.created).getTime())/60000)===11-i).length)
  const series=[['已登记',people.length,Users],['有效人数',valid.length,CircleCheck],['剩余名额',total-wins.length,Ticket],['已中奖',wins.length,Trophy],['已核销',received,Gift]] as const
  return <>
    <div className="metrics">{series.map(([title,num,Icon])=><div key={title} className="box"><div><Icon/>{title}</div><strong>{Math.max(num,0)}</strong></div>)}</div>
    <div className="columns"><div className="stack">
      <section className="box"><div className="row"><h2>现场进度</h2><small>{stale?'等待同步':'每 4 秒更新'}</small></div>
        <div className="steps">{['活动筹备','人员登记','锁定名单','正式抽奖','结束发奖','归档'].map((s,i)=><div key={s} className={i<=Object.keys(statusNames).indexOf(e.status)?'done':''}><i>{i+1}</i>{s}</div>)}</div>
        <div className="record"><div><b><MonitorPlay/> 展示设备</b><p>{e.lastSeen?'上次连接 '+localTime(e.lastSeen):'从展示大屏生成配对码，将活动投至会场。'}</p></div>
          <span>{stale?'状态待确认':online(e)?'在线':e.paired?'等待心跳':'未配对'}</span></div>
        <div className="record"><div><b><Gift/> {e.prizes.length} 个奖项 · {total} 份奖品</b><p>排除 {people.length-valid.length} 人，待领取 {wins.length-received} 人</p></div>
          <span>{total>valid.length?'名额超过人数':'人数充足'}</span></div>
        <div className="record"><div><b><Pulse/> 结果同步</b><p>服务器已确认版本 {e.revision}</p></div>
          <span>{e.correcting?'有冻结记录':e.paused?'暂停发奖':e.pending?'待同步':e.revision?'已同步':'尚未开奖'}</span></div>
      </section>
      <div className="analytics">
        <section className="box"><h2><ChartNoAxesCombined/> 近 12 分钟登记</h2><div className="bars">{minutes.map((n,i)=><div key={i} style={{height:Math.max(3,n/Math.max(1,...minutes)*95)}}><small>{n||''}</small></div>)}</div><div className="row"><small>11 分钟前</small><small>现在</small></div></section>
        <section className="box"><h2>部门分布</h2>{!depts.size && <p>暂无人员记录</p>}
          {Array.from(depts).map(([key,n])=><div className="dept" key={key}><div className="row"><small>{key}</small><small>{n} 人</small></div><i style={{width:100*n/valid.length+'%'}}/></div>)}</section>
      </div>
    </div><Invitation e={e}/></div>
  </>
}
type Editor={e:Activity;submit:(body:object)=>void;error:(text:string)=>void}
function Prizes({e,submit,error}:Editor){
  const [prizes,set]=useState<Prize[]>(e.prizes)
  const patch=(i:number,b:Partial<Prize>)=>set(prev=>prev.map((p,j)=>j===i?{...p,...b}:p))
  return <section className="box"><form onSubmit={ev=>submit({...form(ev),prizes})}><fieldset disabled={!draft(e)}>
    <label>活动名称<input name="title" defaultValue={e.title} required maxLength={50}/></label>
    <div className="row"><h2>奖项配置</h2><small>默认从最后一项开始抽取</small></div>
    {prizes.map((p,i)=><div key={i} className="prize">
      <label>奖项名称<input required value={p.name} onChange={ev=>patch(i,{name:ev.target.value})}/></label>
      <label>总数<input type="number" min={1} required value={p.count} onChange={ev=>patch(i,{count:Number(ev.target.value)})}/></label>
      <label>每轮人数<input type="number" min={1} max={p.count} required value={p.everyTimeGet} onChange={ev=>patch(i,{everyTimeGet:Number(ev.target.value)})}/></label>
      <label>揭晓<select value={p.presentation} onChange={ev=>patch(i,{presentation:ev.target.value})}><option value="standard">简洁</option><option value="ceremonial">隆重</option></select></label>
      <div className="actions"><label className="btn">{p.img?<img height="24" alt="奖品图" src={p.img.startsWith('data:')?p.img:media(e.id,p.img)}/>:<Upload/>}奖品图<input hidden type="file" accept="image/*" onChange={ev=>{
        const file=ev.target.files?.[0];if(file)void compress(file).then(img=>patch(i,{img})).catch(err=>error(errorOf(err)))
      }}/></label>
      {p.img && <button type="button" onClick={()=>patch(i,{img:null})}>去图</button>}
      <button type="button" disabled={!i} onClick={()=>{const items=[...prizes];items.splice(i-1,0,...items.splice(i,1));set(items)}}>上移</button>
      <button type="button" aria-label="删除奖项" disabled={prizes.length<2} onClick={()=>set(prizes.filter((_,j)=>j!==i))}><Trash2/></button></div>
    </div>)}
    <div className="actions"><button type="button" onClick={()=>set([...prizes,{name:'新奖项',count:1,everyTimeGet:1,presentation:'standard'}])}><Plus/>新增奖项</button>
      <button className="primary">保存奖项</button></div></fieldset></form>{!draft(e) && <p>奖项已随名单锁定。</p>}</section>
}
function Manual({id,run}:{id:string;run:(fn:()=>Promise<unknown>,msg?:string)=>void}){
  return <form onSubmit={ev=>{
    const num=Number(form(ev).num)
    run(async()=>{
      const input={manual:true,eventId:id,num}
      const win=await api<Award & {blocked?:string}>('claims',input)
      if(win.blocked)throw new Error(win.blocked)
      if(win.state!=='issued')throw new Error(awardNames[win.state])
      if(!confirm('请核验本人。确认发放 '+win.prize+' 给 '+win.name+'（'+numberOf(win.num)+'）？'))return
      await api('claims',{...input,awardId:win.id,confirm:true,requestId:requestId()})
      alert('已核销')
    },'')
  }}><label>幸运号<input type="number" min="1" name="num" required/></label><button>查验并发放</button></form>
}

document.title='年会抽奖 · 活动管理'
createRoot(document.getElementById('app')!).render(<DashboardApp/>)

