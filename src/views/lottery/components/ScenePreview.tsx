import { useEffect, useRef } from 'react'
import { W, H, type Art, type Person } from '../stage/art'
import { drawing } from '../stage/drawing'
import type { SceneId } from '../stage/catalog'
import { loadPainter } from '../stage/registry'
import type { EvolutionFrame } from '../3d/evolution-art'

const sample: Person = { id: '', name: '嘉宾', label: '嘉宾', avatar: '' }

function evolutionPreview({ c, line, dot }: Art, art: typeof import('../3d/evolution-art')) {
  const x = W / 2, y = H / 2, radius = 352
  const frame: EvolutionFrame = {
    width: W, height: H, radius, layout: 'sphere', spinning: false, winners: 0, low: true, stars: true,
  }
  art.paintBackdrop(c, frame)
  dot(x, y, radius, '#03172a')
  // 越靠球面边缘，姓名卡越窄，保留正面的多彩头像。
  const colors = ['#84a4fd', '#51cacf', '#dc946a', '#b493f4']
  for (let row = -4; row <= 4; row++) {
    const lat = row * .34
    const scale = Math.cos(lat)
    const count = Math.ceil(6 * scale)
    const width = radius * scale * Math.PI / (2 * count) * .82
    for (let col = -count + 1; col < count; col++) {
      const lng = col * Math.PI / (2 * count)
      const cx = x + radius * scale * Math.sin(lng)
      const cy = y + radius * Math.sin(lat)
      const w = width * Math.cos(lng), h = 99 * scale
      c.fillStyle = '#126077'
      c.fillRect(cx - w / 2, cy - h / 2, w, h)
      dot(cx, cy - h * .08, Math.min(w, h) * .3, colors[(row + col + 12) % colors.length])
      line(cx - w * .27, cy + h * .32, cx + w * .27, cy + h * .32, '#c1ffff', 6)
    }
  }
  art.paintRim(c, frame)
}

// 缩略图只画一帧，不创建舞台、不读取名单、不解码现场照片。
export default function ScenePreview({ id }: { id: SceneId }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    let present = true
    const canvas = ref.current!
    const c = canvas.getContext('2d')
    if (!c) return
    c.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0)
    if (id === 'original') {
      c.fillStyle = '#061521'
      c.fillRect(0, 0, W, H)
      for (let i = 0; i < 150; i++) {
        const y = i / 75 - 1
        const r = Math.sqrt(1 - y * y)
        c.fillStyle = Math.cos(i * 2.4) > 0 ? '#54e4dd' : '#164354'
        c.fillRect(769 + Math.sin(i * 2.4) * 412 * r, 410 + y * 390, 62, 78)
      }
      return
    }
    const preview = id === 'evolution' ? import('../3d/evolution-art').then(art => {
      if (present) evolutionPreview(drawing(c, () => null), art)
    }) : loadPainter(id).then(create => {
      if (!present) return
      create(drawing(c, () => null))({
        title: '一等奖', gift: '', event: '年会', elapsed: 800, count: 1, person: () => sample, population: 100,
        winners: [], phase: 'idle', spin: 0, reveal: 0, reduced: true, compact: true, low: true,
      })
    })
    void preview.catch(() => { /* 离线分块缺失时仍可通过场景名称选择 */ })
    return () => { present = false }
  }, [id])
  return <canvas ref={ref} width="208" height="117" aria-hidden="true" />
}
