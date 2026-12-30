import type { Guest } from './api'
import { createWallArt } from './wall-art'
import type { ArtScene } from './wall-scenes'

export function mountArt(canvas: HTMLCanvasElement, scene: ArtScene, announce: (people: Guest[]) => void) {
  canvas.width = 1600
  canvas.height = 900
  const draw = createWallArt(canvas, scene)
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  const compact = matchMedia('(max-aspect-ratio: 1/1)')
  let people: Guest[] = []
  let initialized = false
  let shown = 0
  let batch = 0
  let age = 0
  let time = 0
  let pace = 1
  let speed = 1
  let title = '', year = ''
  let logo: HTMLImageElement | undefined
  let previous = 0
  const stage = canvas.closest('.wall')
  const backdrop = () => stage?.querySelector<HTMLVideoElement>('video.wall-media') ??
    stage?.querySelector<HTMLImageElement>('img.wall-media') ?? undefined

  function animate(now: number) {
    raf = requestAnimationFrame(animate)
    if (now - previous < 1000 / 32) return
    const dt = Math.min((now - previous) / 1000, .15)
    previous = now
    time += dt
    age += dt * speed
    if (batch && age >= 3.55) {
      batch = 0
      announce([])
    }
    // 初次加载直接呈现历史签到，之后只按追加顺序分批展示，人数统计不等动画。
    const waiting = people.length - shown
    if (!batch && waiting > 0) {
      batch = Math.min(8, waiting)
      speed = pace * (waiting > 16 ? 2 : 1)
      age = 0
      announce(people.slice(shown, shown + batch))
      shown += batch
    }
    draw({
      people, count: shown, time: reduce.matches ? Math.floor(time / 6) * 6 : time,
      batchSize: batch, age: reduce.matches && batch ? 1.2 : age,
      title, year, logo, compact: compact.matches, backdrop: backdrop(),
    })
  }
  let raf = requestAnimationFrame(animate)
  return {
    configure(rate: number, name: string, date: string) {
      pace = rate
      title = name
      year = date
    },
    logo(url?: string) {
      logo = url ? new Image() : undefined
      if (logo && url) logo.src = url
    },
    stats: () => ({ people: people.length, queue: people.length - shown + batch }),
    skip() {
      shown = people.length
      batch = 0
      announce([])
    },
    update(next: Guest[]) {
      if (!initialized) shown = next.length
      initialized = true
      people = next
    },
    destroy() { cancelAnimationFrame(raf) },
  }
}
