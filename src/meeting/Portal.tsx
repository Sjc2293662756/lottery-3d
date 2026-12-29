import WelcomeWall from './WelcomeWall'
import { useEffect, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { QRCodeSVG } from 'qrcode.react'
import { ConnectionError, media, eventsMode, meetingId, meetingPage, numberOf, request, requestId, RequestError, route } from './api'
import type { Activity, Guest } from './api'
import './portal.scss'

const code = location.hash.slice(1)
const message = (err: unknown) => err instanceof Error ? err.message : '操作未完成，请重试'
function useAction() {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(action: () => Promise<void>) {
    if (busy) return
    setError('')
    setBusy(true)
    try { await action() } catch (e) { setError(message(e)) } finally { setBusy(false) }
  }
  return { busy, run, error }
}

function useLive<T>(path: string, interval = 3000) {
  const [data, setData] = useState<T>()
  const [error, setError] = useState('')
  const [login, setLogin] = useState(false)
  const [version, setVersion] = useState(0)
  useEffect(() => {
    let stopped = false
    let timer = 0
    async function poll() {
      if (interval && document.hidden && eventsMode) {
        timer = window.setTimeout(poll, interval)
        return
      }
      try {
        const next = await request<T>(path, meetingPage === 'redeem' ? { code } : undefined)
        if (stopped) return
        setData(next)
        setError('')
        setLogin(false)
      } catch (e) {
        if (stopped) return
        setError(message(e))
        if (e instanceof RequestError && e.status === 401) {
          setLogin(true)
          setData(undefined)
          return
        }
      }
      if (!stopped && interval) timer = window.setTimeout(poll, interval)
    }
    const wake = () => { if (!document.hidden && interval) setVersion(v => v + 1) }
    document.addEventListener('visibilitychange',wake)
    void poll()
    return () => { stopped = true; clearTimeout(timer); document.removeEventListener('visibilitychange',wake) }
  }, [path, interval, version])
  return { data, error, login, refresh: () => setVersion(v => v + 1) }
}

function Brand({ children }: { children: ReactNode }) {
  return <div className="brand"><svg width="32" height="32" viewBox="-20 -20 40 40" aria-hidden="true">
    {Array.from({ length: 12 }, (_, i) => <path key={i} transform={'rotate(' + i * 30 + ')'} d="M0 -6V-16" stroke={i % 2 ? '#FF906B' : '#FFE4AF'} strokeWidth="3" strokeLinecap="round" />)}
  </svg>{children}</div>
}
function Panel({ children }: { children: ReactNode }) {
  return <main className="center"><section className="panel ticket"><Brand>年会现场</Brand>{children}</section></main>
}
function ErrorText({ text }: { text: string }) {
  return text ? <p role="alert">{text}</p> : null
}
function QR({ url }: { url: string }) {
  return <div className="qr"><QRCodeSVG value={url} size={240} level="M" marginSize={4} title="微信扫一扫" /></div>
}

function Login() {
  const action = useAction()
  const staff = meetingPage === 'redeem'
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const password = form.get('password')
    void action.run(async () => { await request(eventsMode ? 'v1/sessions':'login', { password, staff,username:form.get('username') }); location.reload() })
  }
  return <Panel><h1>{staff ? '奖品核销' : '签到管理'}</h1><form onSubmit={submit}>
    {eventsMode && <label>工作人员账号<input name="username" autoComplete="username" required /></label>}
    <label>{staff ? '核销口令' : '管理员口令'}<input type="password" name="password" autoComplete="current-password" required /></label>
    <ErrorText text={action.error} /><button disabled={action.busy}>登录</button>
  </form></Panel>
}

function Redeem() {
  const state = useLive<Guest>(eventsMode?'v1/claims':'redeem', 0)
  const [receipt] = useState(requestId)
  const [confirmed, setConfirmed] = useState<Guest>()
  const action = useAction()
  if (state.login) return <Login />
  const p = confirmed ?? state.data
  const blocked = state.error || action.error || p?.blocked
  async function confirmAward() {
    try {
      const result = await request<Guest>(eventsMode?'v1/claims':'redeem', {
        code, confirm: true, requestId: receipt, awardId: p?.id,
      })
      setConfirmed(result)
    } catch (error) {
      if (error instanceof RequestError && error.status < 500) throw error
      throw new Error('未收到核销回执，请联网后重新查验，避免重复发放。', { cause: error })
    }
  }
  return <Panel><h1>奖品核销</h1>
    <div className="claim-review">
      {p?.eventId && <div className="verify-person">
        {p.avatar ? <img src={media(p.eventId,p.avatar)} alt="嘉宾头像"/> : <span>{Array.from(p.name)[0]}</span>}
        <p>{p.department || '未填写部门'}<br/>请当面核对本人和奖品</p>
      </div>}
      {p && <><h2>{p.name} · {numberOf(p.num)}</h2><div className="big">{p.prize}</div></>}
      {p?.redeemed ? <p role="status">已核销 · {new Date(p.redeemed).toLocaleString()}</p> :
        blocked ? <>
          <ErrorText text={blocked}/>
          <button className="sub" onClick={() => location.reload()}>重新查验</button>
        </> : p ? <button disabled={action.busy} onClick={() => void action.run(confirmAward)}>
          {action.busy ? '正在核销…' : '确认发放并核销'}
        </button> : <p role="status">正在查验领奖码…</p>}
    </div>
  </Panel>
}

async function photo(file: File) {
  if (!file.size) return ''
  if (file.size > 12 * 1024 * 1024) throw new Error('头像请小于 12 MB')
  const img = new Image()
  img.src = URL.createObjectURL(file)
  try {
    await img.decode()
    const s = Math.min(img.width, img.height)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 144
    canvas.getContext('2d')!.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 144, 144)
    return canvas.toDataURL('image/jpeg', 0.78)
  } catch { throw new Error('无法读取头像，请换一张图片') } finally { URL.revokeObjectURL(img.src) }
}

function RecoverTicket(){
  const action=useAction()
  return <Panel><h1>找回签到凭证</h1><p>请确认已由工作人员核对身份。找回后原设备的个人票和领奖码失效。</p>
    <button disabled={action.busy} onClick={()=>void action.run(async()=>{
      await request('v1/public/'+meetingId+'/recover',{key:code.slice(8)})
      location.replace(location.pathname)
    })}>确认在本机领取</button><ErrorText text={action.error}/></Panel>
}

function PrizeTicket({award,offline}:{award:Guest;offline:boolean}){
  const [remaining,setRemaining]=useState(0)
  useEffect(()=>{
    if(!award.validFor)return
    const until=Date.now()+award.validFor
    const tick=()=>setRemaining(Math.max(0,Math.ceil((until-Date.now())/1000)))
    const timer=setInterval(tick,250)
    const first=setTimeout(tick,0)
    return ()=>{clearInterval(timer);clearTimeout(first)}
  },[award.validFor])
  return <section className="prize-ticket">
    {award.title && <small>{award.title}</small>}
    <h2>恭喜获得 {award.prize}</h2>
    {award.redeemed?<p>奖品已领取</p>:offline?<p>正在等待重新连接，暂不显示领奖码</p>:
      !award.claim?<p>{award.blocked||'请等待现场核对后再领取'}</p>:
        award.validFor && remaining===0?<p>正在刷新领奖码…</p>:<>
          <QR url={route('redeem')+'#'+award.claim}/>
          {!!award.validFor && <p>动态码 · 剩余 {remaining} 秒</p>}
          <p>仅向核销人员出示此码，请勿转发</p>
        </>}
  </section>
}

function Join() {
  const endpoint='v1/public/'+encodeURIComponent(meetingId)
  const state = useLive<{ title: string; locked: number; guest?: Guest; status?:string; mode?:string }>(eventsMode?endpoint:'me?id=' + encodeURIComponent(meetingId))
  const [nonce] = useState(()=>{
    if (!eventsMode) return ''
    const key='checkin-'+meetingId
    const value=sessionStorage.getItem(key) || requestId()
    sessionStorage.setItem(key,value)
    return value
  })
  const action = useAction()
  const data = state.data
  const p = data?.guest
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    void action.run(async () => {
      const avatar = await photo(form.get('avatar') as File)
      for(let attempt=0;;attempt++){
        try{
          await request(eventsMode?endpoint+'/checkins':'checkin', { ...Object.fromEntries(form), avatar, id: meetingId, requestId:nonce })
          break
        }catch(err){
          if(!eventsMode || !(err instanceof ConnectionError) || attempt>=3 || !navigator.onLine) throw err
          await new Promise(resolve=>setTimeout(resolve,200*(attempt+1)+Math.random()*800))
        }
      }
      state.refresh()
    })
  }
  return <Panel><h1>{data?.title || '微信签到'}</h1>
    <ErrorText text={action.error || state.error} />
    {p ? <div className="receipt" aria-live="polite">
      <p>{p.name}，签到成功</p><div className="stub"><small>我的幸运号</small><strong>{numberOf(p.num)}</strong></div>
      {p.eligible===0 ? <p>未列入抽奖范围，请联系工作人员核对。</p> : p.prize ?
        (p.awards || [p]).map(award=><PrizeTicket key={award.id || 'single'} award={award} offline={!!state.error}/>) :
        <p>请保留本页，中奖后会自动显示领奖码。也可以在原微信里重新扫码查看。</p>}
    </div> : data && (data.status==='draft' ? <p>签到尚未开放</p> : data.mode==='import' ? <p>本场采用导入名单，请联系工作人员</p> : data.locked ? <p>签到已截止</p> : <form onSubmit={submit}>
      <label>姓名 <em>必填</em><input name="name" autoComplete="name" required maxLength={24} placeholder="怎么称呼你？" /></label>
      <details><summary>添加头像、祝福、部门或工号（选填）</summary>
        <label>头像<input name="avatar" type="file" accept="image/*" /></label>
        <label>新年祝福<input name="wish" maxLength={60} placeholder="审核通过后上墙" /></label>
        <label>部门<input name="department" maxLength={32} /></label>
        <label>工号<input name="employeeId" maxLength={32} /></label>
      </details>
      <p>签到信息用于本场抽奖。姓名、头像和祝福可能在大屏展示。{!eventsMode && '填写的工号也可能在抽奖时显示。'}</p>
      <button disabled={action.busy}>{action.busy ? '正在签到…' : '签到并领取幸运号'}</button>
    </form>)}
  </Panel>
}

function Admin() {
  const state = useLive<{ event?: Activity; people: Guest[] }>('admin')
  const action = useAction()
  const [search, setSearch] = useState('')
  if (state.login) return <Login />
  const { event, people = [] } = state.data ?? {}
  const change = (path: string, params: object) => void action.run(async () => {
    await request('admin/' + path, { id: event?.id, ...params })
    state.refresh()
  })
  if (!event) return <Panel><h1>创建签到活动</h1><ErrorText text={state.error || action.error} />
    {state.data && <form onSubmit={e => {
      e.preventDefault()
      change('open', { title: new FormData(e.currentTarget).get('title') })
    }}>
      <label>年会名称<input name="title" placeholder="例如 星光之夜" required maxLength={50} /></label>
      <p>创建后即可扫码签到。无需预设名单，参与者只需填写姓名。</p>
      <button disabled={action.busy}>生成签到二维码</button>
    </form>}
  </Panel>
  const stats = new Map<string, number>()
  for (const p of people) {
    const dept = p.department || '未填部门'
    stats.set(dept, (stats.get(dept) ?? 0) + 1)
  }
  const rows = people.filter(p => [p.name, p.department, p.employeeId, numberOf(p.num)].some(text => text?.includes(search.trim())))
  return <main className="admin">
    <header><Brand>签到管理</Brand>
      <button className="sub" onClick={() => void action.run(async () => { await request('logout', {}); location.reload() })}>退出登录</button>
    </header>
    <ErrorText text={state.error || action.error} />
    <div className="dashboard">
      <section className="panel summary">
        <div className="badge">{event.locked ? '名单已锁定' : '开放签到中'}</div>
        <h1>{event.title}</h1>
        <div className="metrics">
          {['签到人数', '中奖人数', '已核销'].map((label, i) => <div key={label}><small>{label}</small>
            <strong>{[people.length, people.filter(p => p.prize).length, people.filter(p => p.redeemed).length][i]}</strong></div>)}
        </div>
        <div className="departments">{Array.from(stats, ([name, n]) => <span key={name}>{name}　{n}</span>)}</div>
        <p>{event.locked ? '已打开的签到墙将切换至抽奖舞台。请在同一台电脑核对奖项，避免重复打开舞台。' : '每个浏览器保留一个签到凭证。未填工号时无法阻止跨设备重复登记，请在锁定前核对名单。'}</p>
        <div className="actions">
          <a className="sub" href={route('wall')} target="_blank" rel="noreferrer">打开签到墙 ↗</a>
          <a className="sub" href={route('wall') + '&demo=1'} target="_blank" rel="noreferrer">预览入场效果 ↗</a>
          {event.locked ? <a className="primary" href={route('draw', event.id)}>进入抽奖舞台 →</a> :
            <button disabled={!people.length || action.busy} onClick={() => {
              if (confirm('锁定后不再接受新签到，也不能重新开放。确定锁定 ' + people.length + ' 人吗？')) change('lock', { count: people.length })
            }}>截止签到并锁定</button>}
        </div>
      </section>
      <aside className="panel"><h2>微信签到码</h2><QR url={route('join', event.id)} />
        <a href={route('join', event.id)} target="_blank" rel="noreferrer">预览手机页 ↗</a>
        {['localhost', '127.0.0.1'].includes(location.hostname) && <p>本机预览码，公网部署后手机才可访问</p>}
      </aside>
    </div>
    <section className="panel list">
      <header><h2>签到明细</h2><input type="search" placeholder="搜索姓名、幸运号或部门" aria-label="搜索签到明细" value={search} onChange={e => setSearch(e.target.value)} /></header>
      {!rows.length && <p>{people.length ? '未找到匹配的嘉宾' : '等待嘉宾扫码，签到记录会自动出现在这里。'}</p>}
      {rows.slice().reverse().map(p => <div className="person" key={p.num}>
        <b>{numberOf(p.num)}</b>
        <div>{p.name}<small>{[p.department, p.employeeId].filter(Boolean).join(' · ')}</small></div>
        <div>{p.wish || '—'}</div>
        <div>{p.wish && <button className="sub" disabled={action.busy} onClick={() => change('approve', { num: p.num, approved: !p.approved })}>{p.approved ? '撤下祝福' : '允许上墙'}</button>}</div>
        <span>{p.prize ? p.prize + (p.redeemed ? ' · 已核销' : ' · 待领取') : '已签到'}</span>
      </div>)}
    </section>
  </main>
}

function Pair() {
  const action=useAction()
  return <Panel><h1>连接展示大屏</h1><form onSubmit={e=>{
    e.preventDefault()
    const code=new FormData(e.currentTarget).get('code')
    void action.run(async()=>{
      const result=await request<{id:string}>('v1/pair',{code})
      location.replace('/screen/'+result.id)
    })
  }}><p>在活动后台的「展示大屏」生成配对码，输入后即可投屏。</p>
    <label>配对码<input autoCapitalize="characters" name="code" required maxLength={10} /></label>
    <ErrorText text={action.error}/><button disabled={action.busy}>连接大屏</button>
    <a href="/screen/demo">预览入场效果</a>
  </form></Panel>
}

document.title = ({ admin: '签到管理', join: '微信签到', wall: '签到墙', redeem: '领奖核销' } as Record<string, string>)[meetingPage!]
createRoot(document.getElementById('app')!).render(
  eventsMode && !meetingId ? meetingPage==='wall'? <Pair/> : <Panel><h1>微信签到</h1><p>请扫描会场大屏上的签到二维码。</p></Panel> :
  meetingPage === 'join' ? eventsMode && code.startsWith('recover=') ? <RecoverTicket/> : <Join /> : meetingPage === 'wall' ? <WelcomeWall login={eventsMode?<Pair/>:<Login />} /> : meetingPage === 'redeem' ? <Redeem /> : <Admin />,
)

