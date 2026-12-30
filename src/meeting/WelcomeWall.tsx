import { useCallback, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { eventsMode, meetingId, media, query, request, RequestError, route } from './api'
import type { Activity, Guest } from './api'
import { mountGlobe } from './globe'
import { mountArt } from './art-player'
import { wallScene, wallScenes, type WallScene } from './wall-scenes'
import { sampleAvatar } from './wall-samples'
import { generateAvatarFor } from '../views/lottery/core/avatar-styles'
import './wall.scss'
import './art-wall.scss'
import { connectDisplay } from '../events/remote'

interface WallState {
  event: Activity
  people: Guest[]
  count: number
  wishes: Guest[]
  reset?: boolean
}

const demo = eventsMode ? meetingId === 'demo' : query.get('demo') === '1'
const samples = ['林晓', '方晴', '周远', '梁星', '程锦', '江晨', '宋悦', '吴帆', '余果', '罗宁', '沈佳', '杨博', '季欣', '陈飞', '苏静', '秦宇', '丁昊', '陆敏', '魏哲', '徐思', '温雯', '王明', '郑慧', '许伟', '张宇', '唐君', '刘冬', '顾遥', '韩安', '何风', '高洋', '齐一', '朱桐', '白雪', '夏雨', '彭华', '姚梦', '马畅', '郭凡', '于乐', '赵莉', '邵阳', '叶蓝', '萧辰', '李畅', '胡嘉', '楚凡', '孟楠', '范小春', '严钧', '黄瑞', '杜华', '蔡珊', '金鑫', '贺杰', '冯爽', '田园', '曾曦', '闫蕊', '蒋月', '张灿', '孙欢', '石露', '易青', '潘宇', '钟凯']
const demoYear = query.get('year') || ''
const demoSpeed = query.get('speed')
const demoEvent: Activity = {
  title: new URLSearchParams(location.hash.slice(1)).get('title')?.trim().slice(0, 50) || '年度盛典',
  locked: 0, id: 'preview', revision: 0,
  appearance: {
    wallScene: wallScene(query.get('scene')).id,
    wallYear: /^\d{4}$/.test(demoYear) ? demoYear : '',
    wallSpeed: demoSpeed === 'fast' || demoSpeed === 'slow' ? demoSpeed : 'normal',
    wallRotate: query.get('rotate') === '1',
  },
}
function useWall() {
  const [state, setState] = useState<WallState | undefined>(() => demo
    ? { event: demoEvent, people: [], count: 0, wishes: [] }
    : undefined)
  const [error, setError] = useState('')
  const [login, setLogin] = useState(false)
  useEffect(() => {
    let done = false
    let timer = 0
    let people: Guest[] = []
    let eventId = ''
    let version = 0
    // 演示只在本页内存中生成，既不拉取真实名单也不提交签到。
    function preview() {
      const count = eventsMode ? (!people.length || people.length === samples.length ? 36 : people.length + (people.length === 39 ? 8 : 1))
        : people.length === samples.length ? 0 : !people.length ? 1 : people.length === 1 ? 60 : people.length + 1
      people = samples.slice(0, count).map((name, i) => people[i] ?? ({
        num: i + 1, name, avatar: eventsMode ? sampleAvatar(i) : generateAvatarFor(name, 'fun-emoji'),
      }))
      if (eventsMode && count === 36) version++
      setState({ event: { ...demoEvent, version }, people, count, wishes: count ? [{ name: '林晓', num: 1, wish: '新年快乐，愿大家万事顺意！' }] : [] })
      timer = window.setTimeout(preview, count === samples.length ? 8000 : 3900)
    }
    async function poll() {
      try {
        const after = people.at(-1)?.num ?? 0
        const data = await request<WallState>(eventsMode ? 'v1/screen/'+meetingId+'?after='+after+'&version='+version : 'admin/wall?after=' + after)
        if (done) return
        if (eventId && eventId !== data.event.id) {
          location.reload()
          return
        }
        eventId = data.event.id
        version = data.event.version || 0
        if (data.reset) people = []
        if (eventsMode) for (const p of data.people) if (p.avatar) p.avatar = media(eventId,p.avatar)
        if (data.people.length) {
          // 兼容滚动升级期间仍在按倒序返回最近签到的旧服务。
          const fresh = data.people.filter(p => p.num > (data.reset ? 0 : after))
          if (fresh.length && fresh[0].num > fresh[fresh.length - 1].num) fresh.reverse()
          people = people.concat(fresh)
        }
        setState({ ...data, people })
        setError('')
      } catch (e) {
        if (done) return
        if (e instanceof RequestError && [401,403].includes(e.status)) {
          setLogin(true)
          return
        }
        setError(e instanceof Error ? e.message : '正在重连签到服务')
      }
      if (!done) timer = window.setTimeout(poll, 1500)
    }
    if (demo) {
      if (eventsMode) preview()
      else timer = window.setTimeout(preview, 2800)
    } else void poll()
    return () => { done = true; clearTimeout(timer) }
  }, [])
  return { state, error, login }
}

function Sky({ people, event, scene, nextScene }: {
  people: Guest[]; event: Activity; scene: WallScene; nextScene: () => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const player = useRef<ReturnType<typeof mountGlobe> | ReturnType<typeof mountArt> | null>(null)
  const residents = useRef<Guest[] | null>(null)
  const look = event.appearance
  const logo = look?.logo && (scene !== 'globe' || look.logoWall) ? media(event.id, look.logo) : undefined
  const [featured, setFeatured] = useState<Guest[]>([])
  useEffect(() => {
    const instance = scene === 'globe' ? mountGlobe(canvas.current!, setFeatured) : mountArt(canvas.current!, scene, setFeatured)
    player.current = instance
    if (residents.current) instance.update(residents.current)
    return () => {
      // 换景时只把已展示过的人当作历史签到，未播完的队列留给下一场景。
      residents.current = residents.current?.slice(0, instance.stats().people - instance.stats().queue) ?? null
      instance.destroy()
    }
  }, [scene])
  useEffect(() => {
    player.current?.update(people)
    residents.current = people
  }, [people, scene])
  useEffect(() => player.current?.logo(logo),[logo, scene])
  useEffect(() => {
    const pace = look?.wallSpeed === 'fast' ? 1.55 : look?.wallSpeed === 'slow' ? .75 : 1
    player.current?.configure(pace, event.title, look?.wallYear || '')
  }, [scene, event.title, look?.wallYear, look?.wallSpeed])
  useEffect(() => {
    if (!look?.wallRotate || event.locked) return
    const start = Date.now()
    const timer = window.setInterval(() => {
      if (!document.hidden && Date.now() - start >= 30000 && !player.current?.stats().queue) nextScene()
    }, 1000)
    return () => clearInterval(timer)
  }, [scene, look?.wallRotate, event.locked, nextScene])
  useEffect(() => {
    const off=eventsMode && !demo ? connectDisplay(meetingId,()=>({
      phase:'wall',stamp:'wall',title:'嘉宾签到',...player.current!.stats(),remaining:player.current!.stats().people,winners:0,
    }),async cmd=>{
      if(cmd.action!=='skipQueue')return false
      player.current!.skip()
      return true
    }):undefined
    return off
  }, [])
  const names = featured.map(p => p.name).join('、')
  return <div className="sky">
    <canvas key={scene} ref={canvas} aria-label={wallScene(scene).name + '，共 ' + people.length + ' 人'} data-count={people.length} />
    {scene === 'globe' && !people.length && <div className="empty-globe"><span>✦</span><strong>欢迎入场</strong><small>扫码点亮你的星光</small></div>}
    <div className="entrance" aria-live="polite">
      {!!featured.length && <div key={featured[0].num} className={names.length > 18 ? 'long' : ''}>欢迎 <b>{names}</b> 入场</div>}
    </div>
  </div>
}

function Ribbons() {
  return <svg className="silk" viewBox="0 0 1440 300" preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="gold">
        <stop stopColor="#ff642a" /><stop offset=".25" stopColor="#ffd88c" /><stop offset=".56" stopColor="#c54b32" /><stop offset=".83" stopColor="#ffe5a6" /><stop offset="1" stopColor="#ff7f4a" />
      </linearGradient>
    </defs>
    {Array.from({ length: 36 }, (_, n) => <path key={n} d={'M-40 ' + (20 + n * 5) + ' Q 250 ' + (360 - n * 5) + ' 660 ' + (212 + n * 2) + ' T 1490 ' + (n * 5 - 40)} fill="none" stroke="url(#gold)" opacity={n % 9 ? .15 : .5} />)}
  </svg>
}

function Show({ state, error }: { state: WallState; error: string }) {
  const { event, people, count, wishes } = state
  const look=event.appearance
  const canvasPeople = demo && !eventsMode && people.length >= 60 ? 'burst' : event.version || 'live'
  const base = wallScene(look?.wallScene).id
  const [rotation, setRotation] = useState({ base, offset: 0 })
  if (rotation.base !== base || (!look?.wallRotate && rotation.offset)) setRotation({base, offset: 0})
  const offset = rotation.offset
  const scene = wallScenes[(wallScenes.findIndex(item => item.id === base) + offset) % wallScenes.length].id
  const nextScene = useCallback(() => setRotation({base, offset: offset + 1}), [base, offset])
  const art = scene !== 'globe'
  const closed = ['finished','archived'].includes(event.status || '')
  const hideCode = demo || event.mode === 'import' || event.status==='draft' || closed
  useEffect(() => {
    if (!event.locked || demo || error || closed) return
    const timer = window.setTimeout(() => location.replace(route('draw', event.id) + '&from=wall'), 3500)
    return () => clearTimeout(timer)
  }, [event.locked, event.id, error, closed])
  return <main data-wall={scene} className={'wall' + (art ? ' art-wall' : '') + (event.locked ? ' closing' : '')}>
    {look?.background && <img className="wall-media" src={media(event.id,look.background)} alt=""/>}
    {look?.video && <video className="wall-media" autoPlay muted playsInline loop src={media(event.id,look.video)}/>}
    {look?.warmup && <audio className="warmup" controls loop src={media(event.id,look.warmup)}/>}
    {!art && <Ribbons />}
    <div className="wall-frame">
    <div className="stage">
      <header>
        <div className="wall-caption">{event.appearance?.logo && <img height="36" src={media(event.id,event.appearance.logo)} alt="" />}{look?.wallYear && <span>{look.wallYear}</span>}{demo ? '入场演示 · 模拟数据' : '嘉 宾 签 到'}</div>
        <h1 style={{ fontSize: event.title.length > 12 ? 'clamp(20px, 3vw, 48px)' : undefined }}>{event.title}</h1>
      </header>
      <Sky key={canvasPeople} people={people} event={event} scene={scene} nextScene={nextScene}/>
    </div>
    <aside>
      <div className="tally"><strong>{count}</strong><span>位嘉宾已签到</span></div>
      <div className="invitation">
        <h2>{closed ? '活动已结束' : event.locked ? '签到已截止' : demo ? '签到墙演示' : hideCode ? '即将开始' : '微信扫码签到'}</h2>
        <div className="qr">
          {demo ? <button className="sample" onClick={() => location.reload()}>↻<small>重新播放</small></button> :
            hideCode ? <div className="sample">✦</div> : <QRCodeSVG value={route('join', event.code || event.id)} size={300} level="M" marginSize={4} title="微信扫一扫" />}
        </div>
        <p>{closed ? '感谢参与' : event.locked ? '即将进入抽奖舞台' : demo ? '演示不会写入签到名单' : hideCode ? '欢迎各位嘉宾' : '填写姓名，领取幸运号'}</p>
      </div>
      {!!event.locked && !closed && <a href={route('draw', event.id) + '&from=wall'}>进入抽奖舞台 →</a>}
      {error && <p role="alert">{error}</p>}
    </aside>
    </div>
    <div className="marquee"><div>{wishes.map(p => <span key={p.num}>{p.name}　✦　{p.wish}</span>)}</div></div>
  </main>
}

export default function WelcomeWall({ login }: { login: ReactNode }) {
  const { state, error, login: expired } = useWall()
  if (expired) return login
  if (!state) return <main className="center">{error || '正在连接签到墙…'}</main>
  return <Show state={state} error={error} />
}
