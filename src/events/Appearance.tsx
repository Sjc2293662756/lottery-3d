import { useState } from 'react'
import { Check, MonitorPlay } from 'lucide-react'
import { media } from '../meeting/api'
import { WallSettings } from './WallSettings'
import type { WallOptions } from '../meeting/wall-scenes'
import { THEMES } from '../views/lottery/core/lottery-theme'
import { MUSIC_PRESETS } from '../views/lottery/core/music-presets'
import ScenePreview from '../views/lottery/components/ScenePreview'
import { isSceneId, SCENES, type SceneId } from '../views/lottery/stage/catalog'
import { compress, errorOf, type Activity } from './client'
import './appearance.scss'

interface Props {
  e: Activity
  canEdit: boolean
  busy: boolean
  submit: (body: object) => void
  error: (text: string) => void
}

const sceneName = (id: SceneId) => SCENES.find(s => s.id === id)?.name

export default function Appearance({ e, canEdit, busy, submit, error }: Props) {
  const look = e.appearance
  const [logo, setLogo] = useState(look.logo)
  const [converting, setConverting] = useState(false)
  const [scene, setScene] = useState<SceneId>(isSceneId(look.sceneId) ? look.sceneId : 'corona')
  const [overrides, setOverrides] = useState(look.sceneByPrize ?? {})
  const [scope, setScope] = useState('')
  const [dirty, setDirty] = useState(false)
  const [wall, setWall] = useState<WallOptions>({
    wallScene: look.wallScene ?? 'globe', wallYear: look.wallYear ?? '',
    wallSpeed: look.wallSpeed ?? 'normal', wallRotate: look.wallRotate ?? false,
  })
  const readOnly = !canEdit || e.status === 'archived'
  const prize = e.prizes.find(p => p.id === scope)
  const selected = prize && overrides[scope] || scene
  const count = e.prizes.filter(p => p.id && overrides[p.id]).length

  function choose(id?: SceneId) {
    if (prize) {
      const next = { ...overrides }
      if (id) next[scope] = id
      else delete next[scope]
      setOverrides(next)
    } else if (id) setScene(id)
    setDirty(true)
  }

  return <form className="appearance-settings" onSubmit={ev => {
    ev.preventDefault()
    if (readOnly || busy || converting) return
    const values = new FormData(ev.currentTarget)
    submit({
      ...Object.fromEntries(values), ...wall, logo, sceneId: scene, sceneByPrize: overrides,
      logoWall: values.has('logoWall'),
      focusMode: values.has('focusMode'), idleSway: values.has('idleSway'), autoShowcase: values.has('autoShowcase'),
    })
  }}>
    <WallSettings event={e} value={wall} readOnly={readOnly} busy={busy || converting}
      onChange={options => { setWall(options); setDirty(true) }}/>
    <section className="box scene-settings">
      <div className="row">
        <h2><MonitorPlay/> 抽奖场景</h2>
        {readOnly ? <small>仅查看</small> :
          <button className="primary" disabled={busy || converting} type="submit">发布到大屏</button>}
      </div>
      <p>进入抽奖时按这里的设置展示。抽奖中发布的变更将在本轮揭晓后生效。</p>
      <div className="scene-summary">
        <label>设置范围
          <select value={prize ? scope : ''} onChange={ev => setScope(ev.target.value)}>
            <option value="">全场默认场景</option>
            {e.prizes.map((item, i) => item.id && <option key={item.id} value={item.id}>
              {i + 1}. {item.name} · {overrides[item.id] ? sceneName(overrides[item.id]!) : '跟随全场'}
            </option>)}
          </select>
        </label>
        {prize ? <button type="button" disabled={readOnly || !overrides[scope]} onClick={() => choose()}>恢复跟随全场</button> :
          <small>{count ? count + ' 个奖项已单独设置' : '所有奖项跟随全场'}</small>}
      </div>
      <fieldset disabled={readOnly} className="scene-gallery" aria-label="抽奖场景">
        {SCENES.map(({ id, name }) =>
          <button key={id} type="button" data-scene-id={id} aria-pressed={selected === id} onClick={() => choose(id)}>
            <ScenePreview id={id}/>
            <span>{name}{selected === id && <Check aria-hidden="true"/>}</span>
          </button>
        )}
      </fieldset>
      <div className="row selection-summary">
        <strong>{prize ? prize.name + (overrides[scope] ? ' · 独立场景' : ' · 跟随全场') : '全场默认'}　{sceneName(selected)}</strong>
        <small>{dirty ? '尚未发布' : '当前设置'}</small>
      </div>
    </section>
    <section className="box">
      <h2>舞台外观</h2>
      <fieldset disabled={readOnly} onChange={() => setDirty(true)}>
        <label>主题配色<select name="theme" defaultValue={look.theme || 'festive'}>{THEMES.map(item =>
          <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <label>内置配乐<select name="music" defaultValue={look.music || 'auto'}>{MUSIC_PRESETS.map(item =>
          <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
        <details>
          <summary>布局与姓名卡动效</summary>
          <label>活动标题<select name="titleAlign" defaultValue={look.titleAlign ?? 'center'}>
            <option value="center">居中</option><option value="left">左上</option><option value="hidden">隐藏</option>
          </select></label>
          <label>奖项列表<select name="prizeDock" defaultValue={look.prizeDock ?? 'bottom'}>
            <option value="bottom">底部</option><option value="left">左侧</option><option value="top">顶部</option>
          </select></label>
          <label>抽奖操作栏<select name="actionDock" defaultValue={look.actionDock ?? 'bottom'}>
            <option value="bottom">底部</option><option value="with-prizes">随左侧奖项栏</option>
          </select></label>
          <label className="inline"><input type="checkbox" name="focusMode" defaultChecked={look.focusMode ?? true}/>演出专注模式</label>
          <p>以下动效用于星光名片和原版场景。</p>
          <label>待机形态<select name="idleLayout" defaultValue={look.idleLayout ?? 'sphere'}>
            <option value="sphere">3D 球体</option><option value="helix">3D 螺旋卷</option><option value="grid">立体网格</option><option value="table">平铺卡片墙</option>
          </select></label>
          <label>背景星空<select name="backdropStars" defaultValue={look.backdropStars ?? 'auto'}>
            <option value="auto">自动</option><option value="on">开启</option><option value="off">关闭</option>
          </select></label>
          <label className="inline"><input type="checkbox" name="autoShowcase" defaultChecked={look.autoShowcase ?? true}/>待机自动轮播</label>
          <label className="inline"><input type="checkbox" name="idleSway" defaultChecked={look.idleSway ?? true}/>平铺卡片墙轻晃动</label>
        </details>
        <details>
          <summary>签到背景、配乐与结束页</summary>
          <p>请先在「活动素材」上传本场素材。</p>
          {([['background','签到背景图','image/jpeg'],['video','暖场短片','video/mp4'],['warmup','签到配乐','audio/mpeg'],['soundtrack','抽奖配乐','audio/mpeg'],['finale','结束配乐','audio/mpeg']] as const).map(([slot,label,type])=>
            <label key={slot}>{label}<select name={slot} defaultValue={look[slot]||''}>
              <option value="">{slot==='soundtrack'?'使用内置配乐':'不使用'}</option>
              {look.library?.filter(m=>m.type===type).map(m=><option key={m.key} value={m.key}>{m.name}</option>)}
            </select></label>)}
          <label>结束寄语<input name="closingText" maxLength={64} defaultValue={look.closingText} placeholder="感谢参与，明年再见"/></label>
          <label className="inline"><input type="checkbox" name="logoWall" defaultChecked={look.logoWall}/>头像球定时组成标识</label>
        </details>
        <label>签到墙标识<input type="file" accept="image/*" onChange={async ev => {
          const file = ev.target.files?.[0]
          if (!file) return
          setConverting(true)
          try { setLogo(await compress(file)) } catch (err) { error(errorOf(err)) } finally { setConverting(false) }
        }}/></label>
        {logo && <div className="actions"><img height="44" src={logo.startsWith('data:') ? logo : media(e.id, logo)} alt="签到墙标识"/>
          <button type="button" onClick={() => { setLogo(''); setDirty(true) }}>移除</button></div>}
        {!readOnly && <button className="primary" disabled={busy || converting} type="submit">发布场景与外观</button>}
      </fieldset>
    </section>
  </form>
}
