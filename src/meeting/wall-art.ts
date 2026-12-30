import { numberOf, type Guest } from './api'
import type { ArtScene } from './wall-scenes'

type Paint = string | CanvasGradient
interface Frame {
  compact?: boolean
  people: Guest[]
  count: number
  time: number
  age: number
  batchSize: number
  title: string
  year: string
  logo?: HTMLImageElement
  backdrop?: HTMLImageElement | HTMLVideoElement
}

// 统一采用 1600 × 900 舞台坐标。右侧留给真实签到码与人数，静态布景每次挂载只绘制一次。
export function createWallArt(canvas: HTMLCanvasElement, id: ArtScene, portraits = new Map<string, HTMLImageElement>()) {
  const scene = { film: 0, lantern: 1, galaxy: 2, photo: 3 }[id]
  let c = canvas.getContext('2d')!
  const layers = new Map<string, HTMLCanvasElement>()
  let frame: Frame
  let t = 0,
    arriving = 0,
    eventTitle = '',
    eventYear = ''
  const person = (i: number) => frame.people[i - 1]?.name ?? ''
  const no = (i: number) => numberOf(frame.people[i - 1]?.num ?? 0)
  function layer(id: string, paint: () => void) {
    let img = layers.get(id)
    if (!img) {
      const main = c
      img = surface()
      c = img.getContext('2d')!
      paint()
      c = main
      layers.set(id, img)
    }
    c.drawImage(img, 0, 0)
    const bg = frame.backdrop
    if (bg) {
      const w = bg instanceof HTMLVideoElement ? bg.videoWidth : bg.naturalWidth
      const h = bg instanceof HTMLVideoElement ? bg.videoHeight : bg.naturalHeight
      if (w && h && (!(bg instanceof HTMLVideoElement) || bg.readyState >= 2)) {
        const scale = Math.max(W / w, H / h)
        c.save()
        c.globalAlpha = 0.2
        c.drawImage(bg, (W - w * scale) / 2, (H - h * scale) / 2, w * scale, h * scale)
        c.restore()
      }
    }
  }
  const W = 1600,
    H = 900,
    T = 2 * Math.PI
  const sans = '"Microsoft YaHei","PingFang SC",sans-serif',
    song = '"STZhongsong","Songti SC","SimSun",serif',
    kai = '"STXingkai","STKaiti","KaiTi",serif',
    latin = 'Georgia,serif',
    mono = 'Consolas,monospace'
  const fills = ['#eacba4', '#9cbfbb', '#e0a38b', '#b6cbde', '#d8b6d2', '#fbcc88', '#9ed6c8', '#e8c797']
  const rand = (i: number) => {
    const val = Math.sin(95.443 * i + 13.69) * 5231.4
    return val - Math.floor(val)
  }
  const mix = (a: number, b: number, s: number) => a + (b - a) * s
  const sat = (i: number) => Math.min(1, Math.max(0, i))
  const ease = (i: number) => {
    i = sat(i)
    return i * i * (3 - 2 * i)
  }
  const back = (x: number) => 1 + 2.2 * Math.pow(sat(x) - 1, 3) + 1.2 * Math.pow(sat(x) - 1, 2)
  function drawAt(x: number, y: number, scale: number, alpha: number, angle: number, fn: () => void) {
    if (scale <= 0 || alpha <= 0) return
    c.save()
    c.translate(x, y)
    c.rotate(angle)
    c.scale(scale, scale)
    c.globalAlpha *= sat(alpha)
    fn()
    c.restore()
  }
  function rect(x: number, y: number, w: number, h: number, color: Paint | null, r = 0, stroke = '', line = 1) {
    c.beginPath()
    c.roundRect(x, y, w, h, r)
    if (color) {
      c.fillStyle = color
      c.fill()
    }
    if (stroke) {
      c.strokeStyle = stroke
      c.lineWidth = line
      c.stroke()
    }
  }
  function circle(x: number, y: number, r: number, col: Paint | null, stroke = '', lw = 1) {
    if (r <= 0) return
    c.beginPath()
    c.arc(x, y, r, 0, T)
    if (col) {
      c.fillStyle = col
      c.fill()
    }
    if (stroke) {
      c.lineWidth = lw
      c.strokeStyle = stroke
      c.stroke()
    }
  }
  function poly(points: number[][], col: Paint | null, stroke = '', w = 1) {
    c.beginPath()
    points.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)))
    if (col) {
      c.closePath()
      c.fillStyle = col
      c.fill()
    }
    if (stroke) {
      c.strokeStyle = stroke
      c.lineWidth = w
      c.stroke()
    }
  }
  function line(x: number, y: number, x1: number, y1: number, col: string, lw = 1) {
    poly(
      [
        [x, y],
        [x1, y1],
      ],
      null,
      col,
      lw,
    )
  }
  function grad(x: number, y: number, endX: number, endY: number, ...cols: string[]) {
    const g = c.createLinearGradient(x, y, endX, endY)
    cols.forEach((col, i) => g.addColorStop(i / (cols.length - 1), col))
    return g
  }
  function glow(x: number, y: number, r: number, col: string, alpha = 1) {
    const g = c.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, col)
    g.addColorStop(1, 'transparent')
    c.save()
    c.globalAlpha *= sat(alpha)
    c.fillStyle = g
    c.fillRect(x - r, y - r, r * 2, r * 2)
    c.restore()
  }
  function txt(
    label: string,
    x: number,
    y: number,
    size: number,
    color: Paint,
    align: CanvasTextAlign = 'center',
    font = sans,
    weight = 500,
    track = 0,
    width = 1800,
  ) {
    c.save()
    c.font = weight + ' ' + size + 'px ' + font
    c.fillStyle = color
    c.textAlign = align
    c.textBaseline = 'middle'
    if (track) c.letterSpacing = track + 'px'
    c.fillText(label, x, y, width)
    c.restore()
  }
  function star(x: number, y: number, r: number, color: Paint) {
    c.fillStyle = color
    c.beginPath()
    c.moveTo(x, y - r)
    for (const [a, b] of [
      [1, 0],
      [0, 1],
      [-1, 0],
      [0, -1],
    ])
      c.quadraticCurveTo(x, y, x + r * a, y + r * b)
    c.fill()
  }
  function shadow(col: string, blur = 16, y = 7) {
    c.shadowBlur = blur
    c.shadowColor = col
    c.shadowOffsetY = y
  }
  function face(i: number, x: number, y: number, size: number, r = size / 2, fill = '') {
    c.save()
    c.beginPath()
    c.roundRect(x - size / 2, y - size / 2, size, size, r)
    c.clip()
    c.fillStyle = fill || fills[i % fills.length]
    c.fillRect(x - size / 2, y - size / 2, size, size)
    const url = frame.people[i - 1]?.avatar
    let image = url ? portraits.get(url) : undefined
    if (url && !image) {
      image = new Image()
      image.src = url
      if (portraits.size >= 128) portraits.delete(portraits.keys().next().value!)
      portraits.set(url, image)
    }
    if (image?.complete && image.naturalWidth) c.drawImage(image, x - size / 2, y - size / 2, size, size)
    else txt(Array.from(person(i))[0] || '✦', x, y, size * 0.48, '#332432', 'center', song, 700)
    c.restore()
  }
  function dust(n: number, col: string, speed = 1) {
    for (let i = 1; i <= n; i++) {
      const x = rand(i) * W,
        y = (rand(i + 300) * H + H - ((t * (10 + rand(i + 1) * 23) * speed) % H)) % H
      const r = rand(i + 621) ** 3 * 2.6 + 0.45
      c.save()
      c.globalAlpha = 0.28 + 0.55 * (1 + Math.sin(t * 1.5 + i)) * 0.5
      circle(x, y, r, col)
      if (i % 29 === 0) {
        star(x, y, 8, col)
        glow(x, y, 30, col, 0.32)
      }
      c.restore()
    }
  }
  function stamp(x: number, y: number, col: string, variant: string) {
    drawAt(x, y, 1, 1, 0, () => {
      if (frame.logo?.complete && frame.logo.naturalWidth) c.drawImage(frame.logo, -30, -30, 60, 60)
      else
        for (let j = 0; j < 12; j++) drawAt(0, 0, 1, 1, (j * T) / 12, () => rect(-2, -28, 4, j % 3 ? 15 : 22, col, 2))
      const chars = Array.from(eventTitle)
      const width = scene === 3 ? 530 : 570
      const split = chars.length > 18
      const len = split ? Math.ceil(chars.length / 2) : chars.length
      const fontSize = Math.min(30, Math.floor(width / len))
      const spacing = chars.length > 12 ? 0 : chars.length > 8 ? 2 : 5
      txt(chars.slice(0, len).join(''), 51, split ? -23 : -10, fontSize, col, 'left', song, 700, spacing, width)
      if (split) txt(chars.slice(len).join(''), 51, 7, fontSize, col, 'left', song, 700, 0, width)
      txt((eventYear ? eventYear + '   /   ' : '') + variant, 51, split ? 34 : 19, 14, col, 'left', mono, 500, 2)
    })
  }
  function info(title: string, small: string, ink: string, sub: string, x = 80) {
    txt(title, x, 806, 27, ink, 'left', sans, 550, 2, 780)
    const right = frame.compact ? 1110 : 1520
    txt(small, right, 806, 18, sub, 'right', mono, 500, 3, 460)
    line(x, 850, right, 850, sub + '75')
  }
  function batch(n: number, k: number) {
    const dark = ['#321216', '#681e20', '#0c2055', '#133e41'][k]
    const accent = ['#ffce85', '#ffd593', '#78edff', '#fff4bb'][k]
    const d = frame.age
    const opacity = ease(d / 0.28) * (1 - ease((d - 2.9) / 0.62))
    if (opacity <= 0) return
    drawAt(0, 0, 1, opacity, 0, () => {
      rect(
        0,
        0,
        1215,
        H,
        grad(0, 0, 1215, 0, dark + 'ff', dark + 'fd', dark + 'fa', dark + 'f9', dark + 'ef', dark + '00'),
      )
      txt('欢迎入场', 590, 182, 63, accent, 'center', song, 700, 12)
      for (let j = 0; j < arriving; j++) {
        const i = n - arriving + 1 + j,
          p = back((d - j * 0.075) / 0.56)
        const cols = Math.min(4, arriving - 4 * Math.floor(j / 4))
        drawAt(
          590 + ((j % 4) - (cols - 1) / 2) * 220,
          (arriving <= 4 ? 440 : 356) + Math.floor(j / 4) * 242 + 80 * (1 - p),
          p,
          p,
          0,
          () => {
            circle(0, 0, 82, accent)
            face(i, 0, 0, 157)
            txt(person(i), 0, 112, 31, '#fff6df', 'center', sans, 600, 2, 196)
          },
        )
      }
    })
  }
  function surface() {
    const layer = document.createElement('canvas')
    layer.width = W
    layer.height = H
    return layer
  }
  function film(n: number, opacity: number, age: number) {
    layer('curtain', () => {
      rect(0, 0, W, H, grad(0, 0, W, H, '#210b17', '#5d1523', '#240c19', '#130e17'))
      // 天鹅绒幕布在聚光下的褶皱
      for (let j = -2; j < 26; j++) {
        const x = j * 74 + Math.sin(j) * 18
        poly(
          [
            [x, -5],
            [x + 80, -5],
            [x + 140, 900],
            [x - 30, 900],
          ],
          grad(x, 0, x + 78, 0, '#0e071278', '#e147311c', '#13081768'),
        )
      }
      glow(340, 250, 700, '#c83120', 0.65)
      glow(1060, 425, 550, '#ff9f44', 0.52)
    })
    for (let i = 0; i < 4; i++) {
      const x = 900 + Math.sin(t * 0.32 + i) * 500
      poly(
        [
          [x - 70, 0],
          [x + 65, 0],
          [x + 510, 700],
          [x - 360, 700],
        ],
        grad(x, 0, x, 680, '#ffce8640', '#ffc56600'),
      )
    }
    dust(160, '#ffda89', 0.58)
    const cream = '#fff0ce',
      gold = '#ffd287'
    // 胶片沿横向平滑滚动
    const shift = t * 32,
      trackCount = Math.max(1, n - 1)
    for (let row = 0; row < 2; row++) {
      drawAt(800, row === 0 ? 770 : 623, row === 0 ? 0.92 : 1, row === 0 ? 0.42 : 1, row === 0 ? 0.135 : -0.107, () => {
        const offset = shift * (row === 0 ? -1 : 1)
        rect(-1300, -104, 2600, 234, '#12071366', 2)
        rect(-1300, -112, 2600, 224, '#170f16', 2, '#efb765b0', 2)
        for (let i = -70; i <= 70; i++)
          for (const l of [-1, 1]) rect(i * 24 + (offset % 24) - 8, 98 * l - 5, 14, 10, '#edbe7d', 2)
        for (let j = -5; j < 6; j++) {
          const x = j * 196 + (offset % 196)
          const k =
            1 + ((((trackCount - 1 - j + Math.trunc(offset / 196) + row * 7) % trackCount) + trackCount) % trackCount)
          rect(x - 91, -81, 182, 162, '#33212a', 2, '#8e6953', 1)
          if (n > 1) {
            c.save()
            c.beginPath()
            c.rect(x - 90, -80, 180, 160)
            c.clip()
            face(k, x, 9, 180, 0)
            rect(x - 90, 35, 180, 46, grad(x, 35, x, 81, '#170e1000', '#20080df0'))
            txt(person(k), x, 64, 19, cream, 'center', sans, 600, 2, 172)
            c.restore()
          } else {
            txt('✦', x, 0, 48, '#dfa878', 'center')
          }
          if (n > 1) txt('A' + no(k), x - 72, -69, 11, '#301826', 'left', mono)
        }
      })
    }
    rect(0, 712, W, 188, grad(0, 712, 0, 872, '#15081300', '#150810e8', '#150810'))
    stamp(104, 72, gold, 'GALA PREMIERE')
    txt('●   现场留影', 1128, 72, 18, gold, 'right', sans, 500, 3)
    drawAt(81, 174, 1, 1, 0, () => {
      line(0, 0, 54, 0, gold, 3)
      txt(n ? '今 夜 主 角' : '盛 典 即 将 开 场', 74, 0, 23, gold, 'left', sans, 500, 3)
      txt(
        n ? person(n) : '时光留影',
        -6,
        118,
        n ? 120 : 100,
        grad(0, 52, 0, 188, '#fffde7', '#fff4d3', '#efb36b'),
        'left',
        song,
        700,
        8,
        550,
      )
      txt(
        n ? (Array.from(eventTitle).length > 13 ? '欢迎您的到来' : '欢迎来到' + eventTitle) : '期待你的第一张照片',
        3,
        229,
        37,
        cream,
        'left',
        song,
        500,
        5,
        540,
      )
      if (n) {
        rect(1, 283, 302, 51, '#290d1880', 5, '#edbc7aab', 1.4)
        txt('NO. ' + no(n), 20, 308, 23, gold, 'left', mono, 650, 2)
        line(164, 294, 164, 322, '#f3bb7980')
        txt('签到嘉宾', 233, 308, 22, gold, 'center', sans, 500, 3)
      }
    })
    const p = n && arriving === 1 ? back(age / 0.76) : 1
    drawAt(
      889,
      369 - 80 * (1 - p),
      0.77 + 0.23 * p,
      opacity,
      0.089 + 0.015 * Math.sin(t * 0.76) - 0.25 * (1 - p),
      () => {
        c.save()
        shadow('#13000caa', 41, 21)
        rect(-213, -256, 426, 512, '#fff5db', 5)
        c.restore()
        if (n) face(n, 0, -42, 388, 1, '#edcfa4')
        else {
          rect(-194, -236, 388, 388, '#512029')
          circle(0, -42, 107, null, gold, 2)
          circle(0, -42, 90, null, gold, 1)
          txt(eventYear || '✦', 0, -42, 67, gold, 'center', latin, 600)
        }
        rect(-93, -278, 186, 54, '#d6af77a0')
        txt(n ? person(n) : '欢迎入场', -164, 199, 52, '#68282b', 'left', kai, 500, 3, 256)
        txt('✧', 164, 194, 50, '#be6c3c', 'center', song)
        if (age < 0.42 && arriving === 1) rect(-194, -236, 388, 388, 'rgba(255,253,232,' + (1 - age / 0.42) + ')')
      },
    )
    star(1111, 180, 23, '#ffeab3')
    star(659, 559, 17, '#ffe0a4')
    info('每一次相遇，都值得珍藏。', 'FRAME   /   ' + no(n) + '     ✦     35 MM', cream, gold)
  }
  function palace(x: number, y: number, level: number, base: string, light: string) {
    drawAt(x, y, level, 1, 0, () => {
      for (let j = 0; j < 4; j++) {
        const w = 82 - j * 13,
          Y = -j * 54
        rect(-w * 0.72, Y - 50, w * 1.44, 52, base)
        for (let i = 0; i < 6; i++) rect(-w * 0.59 + w * 0.209 * i, Y - 36, w * 0.122, 23, light, 1)
        c.beginPath()
        c.moveTo(-w * 1.35, Y - 68)
        c.quadraticCurveTo(-w * 1.16, Y - 35, 0, Y - 92)
        c.quadraticCurveTo(w * 1.16, Y - 35, w * 1.35, Y - 68)
        c.quadraticCurveTo(w, Y - 35, 0, Y - 45)
        c.quadraticCurveTo(-w, Y - 35, -w * 1.35, Y - 68)
        c.fillStyle = base
        c.fill()
        line(-w * 0.91, Y - 43, w * 0.91, Y - 43, light, 1.3)
        line(-w * 0.9, Y - 6, w * 0.9, Y - 6, base, 6)
      }
      line(0, -237, 0, -302, base, 5)
      circle(0, -274, 8, base)
    })
  }
  function night() {
    rect(0, 0, W, H, grad(0, 0, 0, 900, '#090e23', '#152a49', '#734056', '#d47852', '#52263e'))
    glow(665, 525, 474, '#ff9d62', 0.43)
    const mx = 632,
      my = 305
    glow(mx, my, 276, '#ffc47c', 0.47)
    circle(mx, my, 155, grad(0, my - 155, 0, my + 155, '#fff6cf', '#ffc37e'))
    c.save()
    c.clip()
    for (let j = 0; j < 380; j++)
      circle(mx + (rand(j * 3) - 0.5) * 315, my + (rand(j + 693) - 0.5) * 310, rand(j + 32) * 15, '#fff5d221')
    c.restore()
    for (let i = 0; i < 50; i++) {
      const x = rand(i + 578) * W,
        y = 170 + rand(i + 777) * 430
      c.beginPath()
      c.ellipse(x, y, 35 + rand(i) * 192, rand(i * 9) * 4, 0, 0, T)
      c.fillStyle = '#f6bc8e29'
      c.fill()
    }
    for (let l = 0; l < 5; l++) {
      const mountains = []
      for (let i = -10; i <= 220; i++) {
        const x = i * 8
        const y =
          463 +
          54 * l +
          Math.sin(i * 0.094 + l * 1.45) * 54 -
          Math.abs(Math.sin(i * 0.05 - 1.1)) * 54 +
          Math.sin(i * 0.23) * 13 +
          Math.sin(i * 0.45) * 6 +
          rand(i * 3) * 10
        mountains.push([x, y])
      }
      poly([...mountains, [W + 100, H], [-150, H]], ['#a05d4c', '#713e4d', '#483246', '#31243a', '#201c31'][l])
      poly(mountains, null, '#ffc88550', 1.4)
    }
    rect(0, 672, 1600, 228, grad(0, 672, 0, 900, '#7e4944', '#33223a', '#150f25'))
    for (let j = 0; j < 260; j++) {
      const x = rand(j * 17) * W,
        y = 671 + rand(j) * 137
      line(x, y, x + rand(j + 17) * 67, y, '#f8b17a35', 1 + rand(j))
    }
    for (let i = 0; i < 63; i++) {
      const x = i * 27,
        y = 653 + Math.sin(i * 0.34) * 9,
        s = 9 + rand(i * 34) * 23
      rect(x, y - s, 29, s + 18, '#24192c')
      poly(
        [
          [x - 4, y - s],
          [x + 15, y - s - 13],
          [x + 33, y - s],
        ],
        '#24192c',
      )
      rect(x + 6, y - s + 7, 8, 7, '#ffd68c')
      if (i % 2) {
        glow(x, y, 23, '#ff6a28', 0.5)
        rect(x, y + 38, 4, 10 + rand(i) * 20, '#ffcb7666')
      }
    }
    palace(236, 668, 0.83, '#1b1626', '#f6b452')
    palace(1015, 661, 0.42, '#2a1f30', '#f99d53')
    for (const s of [0, 1]) {
      drawAt(s * W, 0, 1, 1, 0, () => {
        c.scale(s ? -1 : 1, 1)
        const pts = [
          [-5, 210],
          [60, 180],
          [126, 172],
          [196, 148],
          [237, 155],
          [305, 134],
        ]
        poly(pts, null, '#170f1c', 7)
        for (let i = 0; i < 17; i++) {
          const a = rand(i + 12) * 0.97,
            j = Math.floor(5 * a),
            x = mix(pts[j][0], pts[j + 1][0], 5 * a - j),
            y = mix(pts[j][1], pts[j + 1][1], 5 * a - j)
          const dx = x + rand(i * 2) * 68,
            dy = y - 37 + rand(i * 7 + 9) * 90
          line(x, y, dx, dy, '#210e21', 3)
          for (let f = 0; f < 5; f++)
            circle(
              dx + Math.cos((T * f) / 5) * 6,
              dy + Math.sin((T * f) / 5) * 6,
              5,
              ['#e65348', '#b32734', '#fe9679'][i % 3],
            )
          circle(dx, dy, 3, '#ffd098')
        }
      })
    }
  }
  function light(x: number, y: number, r: number, i: number, angle: number, hero = false) {
    drawAt(x, y, r / 100, 1, angle, () => {
      glow(0, 0, 202, '#ff6319', 0.65)
      const gold = '#ffda87'
      line(0, -112, 0, -143, gold, 2)
      circle(0, -146, 5, gold)
      const skin = grad(-100, 0, 100, 0, '#7b1124', '#ed3423', '#ff8226', '#eb3024', '#7d0e21')
      rect(-102, -103, 204, 206, skin, 62, gold, 2)
      for (let k = -3; k <= 3; k++) {
        c.beginPath()
        c.moveTo(k * 18, -100)
        c.quadraticCurveTo(k * 44, 0, k * 18, 100)
        c.strokeStyle = '#ffc26594'
        c.lineWidth = 2
        c.stroke()
      }
      for (const side of [-1, 1]) {
        rect(-54, side * 107 - 9, 108, 18, '#8d2623', 3, gold, 2)
        line(-53, side * 106, 53, side * 106, gold, 3)
      }
      line(0, 115, 0, 160, gold, 2)
      circle(0, 137, 8, gold)
      for (let j = -3; j <= 3; j++) line(j * 1.3, 148, j * 3 + Math.sin(t * 1.4 + i) * 8, 196, '#fca43c', 2)
      if (i) {
        circle(0, 0, 83, '#fff0b0', '#ffa94b', 2)
        face(i, 0, 0, 155)
      } else {
        txt('福', 0, 0, 125, '#ffe5a4', 'center', kai)
      }
      if (!hero && i) txt(person(i), 0, 248, 47, '#fff2c1', 'center', sans, 650, 2, 210)
    })
  }
  function lanterns(n: number, opacity: number, age: number) {
    layer('night', night)
    dust(244, '#ffd99a', 0.78)
    const gold = '#ffdf9f'
    for (let i = 0; i < 83; i++) {
      const x = rand(137 + i) * 1170,
        y = 684 - ((rand(i + 70) * 640 + t * (4 + (i % 10))) % 640)
      const r = 1.6 + rand(33 + i) * 6
      glow(x, y, r * 3.4, '#ffbc68', 0.64)
      rect(x - r * 0.65, y - r, r * 1.3, r * 2, '#ffad5a', 2)
    }
    stamp(93, 64, gold, '万 家 灯 火')
    txt('岁 岁 常 欢 愉     ·     年 年 皆 胜 意', frame.compact ? 1120 : 1520, 64, 20, gold, 'right', song, 500, 5, frame.compact ? 350 : 650)
    const m = Math.min(n - 1, 8)
    for (let j = m - 1; j >= 0; j--) {
      const k = n - 1 - ((j + Math.floor(t / 8) * 8) % (n - 1))
      const tx = [125, 332, 858, 1055, 100, 350, 864, 1094][j],
        ty = [309, 204, 188, 322, 536, 399, 397, 551][j]
      light(tx, ty + Math.sin(t * 0.61 + j) * 13, 40 + (j % 4) * 4, k, Math.cos(t * 0.72 + j) * 0.07)
    }
    const p = arriving === 1 ? back(age / 1.15) : 1
    drawAt(583, 308 + (1 - p) * 364, 1, opacity, 0, () => light(0, 0, 119, n, 0.026 * Math.sin(t * 0.92), true))
    const msg = n ? '欢迎  ' + person(n) + '  入场' : '灯火相迎'
    c.save()
    shadow('#170e1e', 22, 5)
    txt(msg, 585, 601, 84, '#fff4c9', 'center', kai, 500, 3, 653)
    c.restore()
    rect(429, 663, 314, 52, '#3c1423df', 4, '#ffc872', 1.5)
    txt(n ? '幸运号 ' + no(n) : '点亮你的第一盏灯', 586, 689, 22, gold, 'center', sans, 500, 1)
    info('灯火可亲，岁岁相伴。', '春 风 有 信    ·    佳 期 如 许', '#ffefcc', '#ffca85')
  }
  function cosmos(n: number, opacity: number, age: number) {
    layer('starry', () => {
      rect(0, 0, W, H, grad(0, 0, 1590, 870, '#030a22', '#0d1d48', '#100e35', '#03091c'))
      glow(908, 372, 606, '#2166dc', 0.44)
      glow(180, 698, 511, '#5b29db', 0.45)
      glow(1200, 876, 463, '#008ba6', 0.41)
      for (let i = 0; i < 1900; i++) {
        const x = rand(i * 13) * W,
          y = rand(i * 7 + 19) * H
        c.fillStyle = i % 5 ? '#c1e2ff64' : '#75c7ffaf'
        c.fillRect(x, y, 1 + (i % 2), 1 + (i % 2))
      }
    })
    dust(142, '#c3edff', 0.25)
    const cyan = '#73f4fe'
    for (let j = 0; j < 38; j++) {
      const points = []
      for (let x = -10; x <= W + 20; x += 12) {
        const y =
          654 +
          Math.sin(x * 0.004 + t * 0.26 + j * 0.04) * 93 +
          Math.sin(x * 0.002 - j * 0.034 - t * 0.09) * 83 +
          j * 3.32
        points.push([x, y])
        if ((x + 10) % 48 === 0 && j % 2 === 0) circle(x, y, 1.35, '#67f0ff68')
      }
      poly(points, null, j % 6 === 0 ? '#69ddff5e' : '#7cafff23', 1)
    }
    stamp(95, 69, '#d8f4ff', 'STELLAR NIGHT')
    txt('✦   每 一 颗 星 都 闪 亮', frame.compact ? 1120 : 1514, 68, 21, cyan, 'right', sans, 500, 4)
    const x = 590,
      y = 368
    const points: { x: number; y: number; z: number; k: number }[] = []
    for (let ring = 0; ring < 2; ring++) {
      const a = 345 + 185 * ring,
        b = 184 + 70 * ring,
        angle = -0.12 + 0.045 * ring
      drawAt(x, y, 1, 1, angle, () => {
        c.beginPath()
        c.ellipse(0, 0, a, b, 0, 0, T)
        c.lineWidth = 1.7
        c.strokeStyle = grad(-a, 0, a, 0, '#4986ff76', cyan + 'bc', '#6462d23a', '#88aaffc0')
        c.stroke()
        c.save()
        c.setLineDash([2, 20])
        c.beginPath()
        c.ellipse(0, 0, a - 12, b - 10, 0, 0, T)
        c.strokeStyle = '#b5deff97'
        c.stroke()
        c.restore()
        const spin = t * (ring === 1 ? -0.19 : 0.15) + ring + 1.7
        const px = a * Math.sin(spin),
          py = b * Math.cos(spin)
        glow(px, py, 31, cyan, 0.8)
        star(px, py, 9, '#ebffff')
        const capacity = ring ? 16 : 12
        for (let j = 0; j < capacity; j++) {
          const k = j + (ring ? 12 : 0)
          if (k >= n - 1) continue
          const phi = (T * j) / capacity + spin * 0.68
          const X = a * Math.cos(phi),
            Y = b * Math.sin(phi)
          const p = {
            x: x + X * Math.cos(angle) - Y * Math.sin(angle),
            y: y + X * Math.sin(angle) + Y * Math.cos(angle),
            z: Math.sin(phi),
            k,
          }
          points.push(p)
        }
      })
    }
    points.sort((a, b) => a.z - b.z)
    for (const p of points) {
      const j = n - 1 - ((p.k + Math.floor(t / 8) * 28) % (n - 1))
      const r = 27 + 6 * p.z
      c.save()
      c.globalAlpha = 0.78 + 0.21 * p.z
      glow(p.x, p.y, r * 1.71, cyan, 0.61)
      circle(p.x, p.y, r + 2, '#173c69', p.k % 2 ? cyan : '#c1baff', 2)
      face(j, p.x, p.y, r * 1.8)
      c.restore()
    }
    glow(x, y, 277, '#0a2047', 1)
    glow(x, y, 246, cyan, 0.52)
    drawAt(x, y, 0.88, 1, t * 0.18, () => {
      for (let i = 0; i < 84; i++) {
        const a = (T * i) / 84
        line(
          149 * Math.cos(a),
          149 * Math.sin(a),
          (i % 7 ? 155 : 164) * Math.cos(a),
          (i % 7 ? 155 : 164) * Math.sin(a),
          cyan,
          i % 7 ? 1.6 : 4,
        )
      }
      for (let j = 0; j < 3; j++) {
        c.strokeStyle = cyan
        c.lineWidth = 4
        c.beginPath()
        c.arc(0, 0, 141, (j * T) / 3, (j * T) / 3 + 1.5)
        c.stroke()
      }
    })
    if (arriving === 1 && age < 1.8) {
      circle(x, y, 143 + sat(age / 1.8) * 340, null, 'rgba(145,246,255,' + (1 - age / 1.8) + ')', 2.5)
    }
    const enter = arriving === 1 ? back(age / 0.95) : 1
    drawAt(x - (1 - enter) * 460, y + (1 - enter) * 221, enter * 0.89, opacity, 0, () => {
      circle(0, 0, 132, '#0d203e', '#b6faff', 2)
      if (n) face(n, 0, 0, 248, 124, '#c2eafe')
      else star(0, 0, 84, cyan)
    })
    glow(x, 684, 270, '#08102a', 0.88)
    c.save()
    shadow('#030b27', 12, 2)
    txt(n ? '欢迎   ' + person(n) + '   入场' : '群星即将点亮', x, 696, 52, '#f0feff', 'center', sans, 700, 5, 960)
    txt(n ? '签到嘉宾' + '    /    NO. ' + no(n) : 'S T A R T', x, 746, 23, cyan, 'center', sans, 600, 4)
    c.restore()
    info('星光汇聚，因你闪耀。', 'CONSTELLATION' + (eventYear ? '     /     ' + eventYear : ''), '#d5edff', '#78d9ff')
  }
  function photos(n: number, opacity: number, age: number) {
    const green = '#103d3c',
      orange = '#df532e'
    layer('paper', () => {
      rect(0, 0, W, H, '#efe9dc')
      for (let j = 0; j < 9500; j++) {
        const x = rand(j) * W,
          y = rand(j + 85) * H
        c.fillStyle = j % 2 ? '#7454330e' : '#96674112'
        c.fillRect(x, y, 1 + (j % 4), 1.5)
      }
    })
    for (let j = 0; j < 34; j++) {
      const x = rand(j * 971 + 1) * W,
        y = (rand(j + 30) * H + t * (10 + (j % 3) * 6)) % H
      drawAt(x, y, 1, 0.85, t * 0.4 + j, () =>
        rect(-5, -14, 9, 22, ['#fba333', '#f1765b', '#299e86', '#214e51'][j % 4], 1),
      )
    }
    rect(42, 39, frame.compact ? 1120 : 1516, 820, null, 22, green, 2)
    stamp(110, 104, green, 'TEAM PORTRAIT')
    txt('让我们，站在一起。', frame.compact ? 1125 : 1156, 101, 32, green, 'right', song, 650, 3)
    drawAt(1370, 107, 1, 1, -0.06, () => {
      rect(-135, -30, 270, 60, orange, 34)
      txt('全 员 合 影', 0, 0, 27, '#fff8dd', 'center', sans, 650, 4)
    })
    const cols = 8,
      rows = 4,
      s = 129,
      left = 97,
      top = 192
    const tileCount = cols * rows - 4
    const page = Math.floor(t / 6) % Math.max(1, Math.ceil((n - 1) / tileCount))
    let slot = 0
    for (let row = 0; row < rows; row++)
      for (let col = 0; col < cols; col++) {
        if (col >= 3 && col < 5 && row >= 1 && row < 3) continue
        const index = page * tileCount + slot++
        const i = n - 1 - index
        const x = left + s * (col + 0.5),
          y = top + s * (row + 0.5)
        const shift = 1 - 0.03 * Math.exp(-Math.pow((t % 6) - 0.06 * (col + row), 2) * 38)
        drawAt(x, y, shift, 1, 0, () => {
          rect(-59, -59, 118, 118, '#fdfaf0', 6, green + '30')
          if (i > 0) {
            face(i, 0, -13, 87, 3)
            txt(person(i), 0, 44, 19, green, 'center', sans, 600, 1, 107)
          } else {
            rect(-54, -54, 108, 108, ['#f5be6a', '#b0d0bc', '#f2ac91', '#f9e1a7'][(row + col) % 4], 5)
            if ((col + row) % 2) star(0, 0, 30, green)
            else txt(eventYear || '✧', 0, 0, 24, green, 'center', latin, 700)
          }
        })
      }
    const pop = arriving === 1 ? back(age / 0.78) : 1
    drawAt(left + s * 4, top + s * 2, pop, opacity, -0.045 + 0.012 * Math.sin(t) * pop, () => {
      c.save()
      shadow('#44261254', 18, 9)
      rect(-124, -132, 248, 267, '#fffdf4', 6)
      c.restore()
      if (n) face(n, 0, -20, 209, 4, '#ffca7c')
      else {
        rect(-105, -121, 210, 209, green, 5)
        txt('等你来', 0, -12, 56, '#fce6ba', 'center', kai)
      }
      txt(n ? person(n) : '相聚此刻', 0, 110, 33, green, 'center', song, 700, 3, 221)
      drawAt(-92, -119, 1, 1, -0.3, () => rect(-44, -12, 97, 24, '#f9b734cd'))
      drawAt(106, -100, 1, 1, 0.19, () => {
        star(0, 0, 45, orange)
        star(0, 0, 19, '#fff8da')
      })
    })
    if (!frame.compact) line(1167, 177, 1167, 750, '#123f3c55', 1.3)
    txt(n ? '欢迎 ' + person(n) + ' 加入合影' : '来拍一张合影', 97, 777, 43, green, 'left', song, 700, 2, 645)
    txt(n ? '签到嘉宾' + '    /    NO. ' + no(n) : '欢迎入场', 1120, 779, 24, green, 'right', sans, 550, 1)
    txt(
      '相册  ' +
        String(page + 1).padStart(2, '0') +
        ' / ' +
        String(Math.max(1, Math.ceil((n - 1) / tileCount))).padStart(2, '0'),
      1377,
      786,
      20,
      green,
      'center',
      mono,
      600,
      1,
    )
  }

  return (next: Frame) => {
    frame = next
    t = next.time
    arriving = next.batchSize
    eventTitle = next.title
    eventYear = next.year
    c.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0)
    const draw = { film, lantern: lanterns, galaxy: cosmos, photo: photos }[id]
    draw(next.count, arriving === 1 ? ease(next.age / 0.24) : 1, next.age)
    if (arriving > 1) batch(next.count, scene)
  }
}
