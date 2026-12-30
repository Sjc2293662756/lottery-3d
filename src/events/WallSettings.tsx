import { useEffect, useRef } from 'react'
import { Check, ExternalLink, Images } from 'lucide-react'
import { mountGlobe } from '../meeting/globe'
import { createWallArt } from '../meeting/wall-art'
import { sampleAvatar } from '../meeting/wall-samples'
import { previewWall, wallScene, wallScenes, type WallOptions, type WallScene } from '../meeting/wall-scenes'
import type { Activity } from './client'

const names = '林晓 方晴 周远 梁星 程锦 江晨 宋悦 吴帆 余果 罗宁 沈佳 杨博 季欣 陈飞 苏静 秦宇 丁昊 陆敏 魏哲 徐思 温雯 王明 郑慧 许伟 张宇 唐君 刘冬 顾遥 韩安'.split(' ')
let samples: ReturnType<typeof prepareSamples> | undefined

async function prepareSamples() {
  const portraits = new Map<string, HTMLImageElement>()
  const people = names.map((name, i) => {
    const avatar = sampleAvatar(i)
    const img = new Image()
    img.src = avatar
    portraits.set(avatar, img)
    return { num: i + 1, name, avatar }
  })
  await Promise.allSettled([...portraits.values()].map(img => img.decode()))
  return { people, portraits }
}

// 仅截取一帧，不在后台同时运行五组动画。
function WallThumbnail({ id, title }: { id: WallScene; title: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let disposed = false
    let globe: ReturnType<typeof mountGlobe> | undefined
    void (samples ??= prepareSamples()).then(({ people, portraits }) => {
      const canvas = ref.current
      if (!canvas || disposed) return
      if (id === 'globe') {
        globe = mountGlobe(canvas, () => {})
        globe.update(people)
        requestAnimationFrame(() => globe?.destroy())
      } else {
        createWallArt(canvas, id, portraits)({
          people, count: people.length, time: 2, age: 5, batchSize: 0, title, year: '', compact: true,
        })
      }
    })
    return () => { disposed = true; globe?.destroy() }
  }, [id, title])
  return <div className="wall-thumbnail"><canvas ref={ref} width={480} height={270} aria-hidden="true"/></div>
}

interface Props {
  event: Activity
  value: WallOptions
  readOnly: boolean
  busy: boolean
  onChange: (options: WallOptions) => void
}

export function WallSettings({ event, value, readOnly, busy, onChange }: Props) {
  const scene = wallScene(value.wallScene)
  return <section className="box wall-settings">
    <div className="row">
      <h2><Images/> 签到墙场景</h2>
      <div className="actions">
        <a className="btn" target="_blank" rel="noopener noreferrer" href={previewWall(event.title, value)}>
          预览签到墙 <ExternalLink/>
        </a>
        {!readOnly && <button type="submit" disabled={busy} className="primary">发布全部设置</button>}
      </div>
    </div>
    <p>大屏标题跟随活动名称「{event.title}」。
      {!readOnly && ['draft','open'].includes(event.status) && <a href={'/admin/'+event.id+'/prizes'}>修改活动名称 ↗</a>}
    </p>
    <fieldset className="wall-gallery" aria-label="签到墙场景" disabled={readOnly}>
      {wallScenes.map(({ id, name }) => <button type="button" key={id} data-wall-id={id}
        aria-pressed={scene.id === id} onClick={() => onChange({ ...value, wallScene: id })}>
        <WallThumbnail id={id} title={event.title}/>
        <span>{name}{scene.id === id && <Check aria-hidden="true"/>}</span>
      </button>)}
    </fieldset>
    <fieldset className="wall-options" disabled={readOnly}>
      <label>显示年份（可选）
        <input name="wallYear" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} placeholder="留空不显示"
          value={value.wallYear} onChange={ev => onChange({ ...value, wallYear: ev.target.value.replace(/\D/g, '') })}/>
      </label>
      <label>入场速度
        <select name="wallSpeed" value={value.wallSpeed}
          onChange={ev => onChange({ ...value, wallSpeed: ev.target.value as WallOptions['wallSpeed'] })}>
          <option value="slow">舒缓</option><option value="normal">标准</option><option value="fast">快速</option>
        </select>
      </label>
      <label className="inline"><input type="checkbox" name="wallRotate" checked={value.wallRotate}
        onChange={ev => onChange({ ...value, wallRotate: ev.target.checked })}/>每 30 秒轮换签到墙</label>
    </fieldset>
    <p>预览使用模拟名单。发布后从「{scene.name}」开始展示{value.wallRotate ? '，入场队列播完后才会轮换' : ''}。签到截止后按下方抽奖场景展示。</p>
  </section>
}
