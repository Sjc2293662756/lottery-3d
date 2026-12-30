import type { Guest } from './api'

const tau = Math.PI * 2
const golden = Math.PI * (3 - Math.sqrt(5))
const palette = ['#b34d41', '#266d76', '#924e70', '#46578e', '#a36432', '#5d598c', '#38756b']
const clamp = (n: number) => Math.min(1, Math.max(0, n))
const smooth = (n: number) => clamp(n) ** 2 * (3 - 2 * clamp(n))
const mix = (a: number, b: number, k: number) => a + (b - a) * k

// 以球面经纬线和嘉宾共用的坐标系投影。绕 Y 轴自转后倾斜，头像始终朝向相机。
function project(angle: number, y: number) {
  const ring = Math.sqrt(Math.max(0, 1 - y * y))
  const u = Math.sin(angle) * ring
  const v = Math.cos(angle) * ring
  const z = v * .96 + y * .28
  const height = y * .96 - v * .28
  const scale = 1 / (1 - z * .19)
  return { x: (u * .96 + height * .28) * scale, y: (height * .96 - u * .28) * scale, z, scale }
}

interface Portrait {
  guest: Guest
  image?: HTMLImageElement
  latitude: number
  longitude: number
}

function portrait(guest: Guest): Portrait {
  const image = guest.avatar ? new Image() : undefined
  if (image) image.src = guest.avatar!
  return { guest, image, latitude: 0, longitude: guest.num * golden }
}

export function mountGlobe(canvas: HTMLCanvasElement, announce: (people: Guest[]) => void) {
  const ctx = canvas.getContext('2d')!
  const reduce = matchMedia('(prefers-reduced-motion: reduce)')
  let width = 0, height = 0, radius = 0
  let resized = true
  const resize = () => {
    width = canvas.clientWidth
    height = canvas.clientHeight
    radius = Math.max(1, Math.min(width * .375, height * .393))
    // 在下一帧绘制前再更新像素尺寸，避免 ResizeObserver 清空画布造成白帧。
    resized = true
  }
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  resize()

  const residents: Portrait[] = []
  let logo: {x:number;y:number}[]=[]
  const queue: Guest[] = []
  let added = 0
  let first = true
  let batch: Portrait[] = []
  let arrival = 0
  let speed = 1
  let pace = 1
  let elapsed = 0, last = 0, frame = 0
  let announced = false
  const sparks = Array.from({ length: 440 }, (_, i) => ({
    x: (i * .61803) % 1, y: (i * .7548776) % 1, speed: .007 + (i % 7) * .002,
  }))

  function orbit(time: number) {
    const r = radius
    const glow = ctx.createRadialGradient(0, 0, r * .12, 0, 0, r * 1.26)
    glow.addColorStop(0, '#531e3580')
    glow.addColorStop(.64, '#d4533a36')
    glow.addColorStop(.79, '#ffa76152')
    glow.addColorStop(1, '#ad384000')
    ctx.fillStyle = glow
    ctx.fillRect(-r * 1.3, -r * 1.3, r * 2.6, r * 2.6)
    ctx.fillStyle = '#ffd28a'
    const low = added >= 500
    for (let k = 0; k < sparks.length; k += low ? 4 : 1) {
      const s = sparks[k]
      const x = (s.x - .5) * width
      const y = (.5 - (s.y + time * s.speed) % 1) * height
      const size = (1 + Math.cos(s.x * 99 + time * 1.3)) * 1.15 + .25
      ctx.globalAlpha = Math.min(.8, size * .26) * (1 - Math.abs(y / height) * 2)
      ctx.fillRect(x, y, size, size)
    }
    // 球面上的点在轮廓处自然聚集，未签到时仍有完整的星球。
    for (let i = 0; i < 1800; i += low ? 5 : 1) {
      const p = project(i * golden + time * .075, (i + .5) / 900 - 1)
      const size = (.9 + (i % 6) * .23) * p.scale
      ctx.globalAlpha = (.25 + .17 * p.z) * (.8 + .35 * Math.sin(i + time * 2))
      ctx.fillRect(p.x * r, p.y * r, size, size)
    }
    for (let j = 0; j < 3; j++) {
      const tilt = -.35 + j * .055
      const a = r * (1.38 + .09 * j)
      const b = r * (.33 + .035 * j)
      ctx.save()
      ctx.rotate(tilt)
      ctx.strokeStyle = '#ffca80'
      ctx.globalAlpha = j === 1 ? .56 : .27
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.ellipse(0, 0, a, b, 0, 0, tau)
      ctx.stroke()
      for (let i = 0; i < 5; i++) {
        const theta = time * (.19 + .04 * j) + i * tau / 5 + j
        const x = a * Math.cos(theta), y = b * Math.sin(theta)
        const size = i ? 5 : 14
        const star = ctx.createRadialGradient(x, y, 0, x, y, size)
        star.addColorStop(0, '#ffffec')
        star.addColorStop(.18, '#ffd697')
        star.addColorStop(1, '#ff8c4800')
        ctx.globalAlpha = 1
        ctx.fillStyle = star
        ctx.fillRect(x - size, y - size, size * 2, size * 2)
      }
      ctx.restore()
    }
    ctx.globalAlpha = 1
  }

  function face(item: Portrait, x: number, y: number, size: number, alpha: number, label: boolean) {
    const { image, guest } = item
    if (size < .5) return
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.beginPath()
    ctx.arc(x, y, size, 0, tau)
    ctx.fillStyle = palette[guest.num % palette.length]
    ctx.fill()
    ctx.save()
    ctx.clip()
    if (image?.complete && image.naturalWidth) {
      ctx.drawImage(image, x - size, y - size, 2 * size, 2 * size)
    } else {
      ctx.fillStyle = '#fff5d9'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = '600 ' + Math.max(1, Math.round(size * .95)) + 'px "Microsoft YaHei", sans-serif'
      ctx.fillText(Array.from(guest.name)[0], x, y + size * .05)
    }
    ctx.restore()
    ctx.strokeStyle = '#ffe8b9'
    ctx.lineWidth = Math.max(.7, size * .047)
    ctx.stroke()
    if (label && size > 15 && alpha > .75) {
      ctx.font = '500 ' + Math.min(18, Math.round(size * .58)) + 'px "Microsoft YaHei", sans-serif'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'top'
      ctx.fillStyle = '#fff4d6'
      ctx.shadowColor = '#290c19'
      ctx.shadowBlur = 5
      const chars = Array.from(guest.name)
      ctx.fillText(chars.length > 5 ? chars.slice(0, 4).join('') + '…' : guest.name, x, y + size + 4)
    }
    ctx.restore()
  }

  function animate(now: number) {
    frame = requestAnimationFrame(animate)
    if (!resized && now - last < (reduce.matches ? 120 : 30)) return
    if (!width || !height) return
    if (resized) {
      const ratio = Math.min(2, devicePixelRatio || 1)
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
      resized = false
    }
    const dt = Math.min(.25, (now - last) / 1000)
    last = now
    elapsed += dt
    const t = reduce.matches ? 0 : elapsed
    if (!batch.length && queue.length) {
      // 高峰期分两排亮相，所有头像按签到顺序加入球面。
      speed = pace * (queue.length > 9 ? 2.3 : queue.length > 3 ? 1.6 : 1)
      batch = queue.splice(0, queue.length>12 ? 8 : 3).map(portrait)
      arrival = elapsed
      announce(batch.map(item => item.guest))
      announced = true
    }
    const age = (elapsed - arrival) * speed
    const flight = reduce.matches ? Number(age > 1.3) : smooth((age - 1.72) / 1.08)
    if (announced && flight > .05) {
      announce([])
      announced = false
    }
    const total = residents.length + batch.length
    const rotation = t * .19
    const logoMix = logo.length && total >= 12 && !batch.length ? smooth((Math.sin(t*.42)-.45)*3) : 0
    const view = residents.concat(batch).map((item, index) => {
      const target = (index + .5) * 2 / total - 1
      item.latitude = mix(item.latitude, target, reduce.matches || !batch.length ? 1 : 1 - Math.exp(-dt * 4))
      const p = project(item.longitude + rotation, item.latitude)
      const size = radius * Math.min(.22, .94 / Math.sqrt(total)) * p.scale *
        (total > 6 ? .76 + .24 * smooth(p.z) : 1)
      if(logoMix){
        const point=logo[Math.floor(index*logo.length/total)]
        return { item,index,x:mix(p.x,point.x,logoMix)*radius,y:mix(p.y,point.y,logoMix)*radius,z:p.z*(1-logoMix),
          size:mix(size,radius*.85/Math.sqrt(total),logoMix)}
      }
      return { item, index, x: p.x * radius, y: p.y * radius, z: p.z, size }
    })
    ctx.clearRect(0, 0, width, height)
    ctx.save()
    ctx.translate(width * .5, height * .5)
    orbit(t)
    const focus = batch.length ? 1 - flight : 0
    const ordered = view.slice().sort((a, b) => a.z - b.z)
    for (const p of ordered) {
      if (p.index >= residents.length) continue
      const depth = total < 5 ? .95 : mix(.21 + .79 * smooth(p.z + .55),1,logoMix)
      face(p.item, p.x, p.y, p.size, depth * (1 - focus * .83), p.z > .55 || total <= 4)
    }
    if (batch.length) {
      const n = batch.length
      const pop = reduce.matches ? 1 : smooth(age / .44) * (1 + .12 * Math.sin(Math.PI * clamp(age / .65)))
      const big = radius * (n === 1 ? .37 : n>3 ? .17 : .245)
      for (let i = 0; i < batch.length; i++) {
        const p = view[residents.length + i]
        const cols = n>3 ? 4 : n
        const start = (i%cols - (cols - 1) / 2) * big * 2.4
        const x = mix(start, p.x, flight)
        const y = mix(radius * (n>3 ? -.4+Math.floor(i/cols)*.4 : -.22), p.y, flight) - Math.sin(flight * Math.PI) * radius * .28
        const size = mix(big * pop, p.size, flight)
        ctx.save()
        ctx.shadowBlur = (total>=500?0:38) * (1 - flight)
        ctx.shadowColor = '#ffaf63'
        face(p.item, x, y, size, 1, false)
        ctx.restore()
      }
      if (flight >= 1) {
        residents.push(...batch)
        batch = []
      }
    }
    ctx.restore()
  }
  frame = requestAnimationFrame(animate)
  return {
    configure(rate: number) { pace = rate },
    logo(url?:string){
      logo=[]
      if(!url)return
      const img=new Image()
      img.onload=()=>{
        const sample=document.createElement('canvas')
        sample.width=sample.height=90
        const c=sample.getContext('2d')!
        const scale=86/Math.max(img.width,img.height)
        c.fillStyle='white'
        c.fillRect(0,0,90,90)
        c.drawImage(img,45-img.width*scale/2,45-img.height*scale/2,img.width*scale,img.height*scale)
        const pixels=c.getImageData(0,0,90,90).data
        for(let i=0;i<pixels.length;i+=4){
          if(pixels[i]+pixels[i+1]+pixels[i+2]<675)logo.push({x:(i/4%90-45)/38,y:(Math.floor(i/360)-45)/44})
        }
      }
      img.src=url
    },
    stats: () => ({people:added,queue:queue.length+batch.length}),
    skip() {
      residents.push(...batch,...queue.map(portrait))
      queue.length=0
      batch=[]
      announced=false
      announce([])
    },
    update(people: Guest[]) {
      if (first) residents.push(...people.map(portrait))
      else queue.push(...people.slice(added))
      first = false
      added = people.length
    },
    destroy() {
      observer.disconnect()
      cancelAnimationFrame(frame)
    },
  }
}
