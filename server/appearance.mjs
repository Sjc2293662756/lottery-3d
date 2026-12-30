import { check, image, text } from './domain.mjs'

// 仅接受舞台目录内的标识，不能把任意客户端输入写入正式展示配置。
const scenes = new Set([
  'corona', 'evolution', 'mobius', 'lantern', 'landscape', 'corridor',
  'newspaper', 'photo-wall', 'fireworks', 'double-helix', 'golden-fan', 'original',
])
const enums = {
  wallScene: ['globe', 'film', 'lantern', 'galaxy', 'photo'],
  wallSpeed: ['slow', 'normal', 'fast'],
  idleLayout: ['sphere', 'helix', 'grid', 'table'],
  prizeDock: ['bottom', 'left', 'top'],
  actionDock: ['bottom', 'with-prizes'],
  titleAlign: ['center', 'left', 'hidden'],
  backdropStars: ['auto', 'on', 'off'],
}
const flags = ['autoShowcase', 'focusMode', 'idleSway', 'wallRotate']

// 删除奖项、复制活动时只保留仍有对应奖项的场景。复制时按原奖项 ID 映射到新 ID。
export function remapScenes(appearance, prizes, sourcePrizes = prizes) {
  const mapping = appearance.sceneByPrize ?? {}
  const sceneByPrize = {}
  for (const [i, prize] of prizes.entries()) {
    const scene = mapping[sourcePrizes[i].id]
    if (scenes.has(scene)) sceneByPrize[prize.id] = scene
  }
  return { ...appearance, sceneByPrize }
}

export function validateAppearance(input, event, directory) {
  const previous = event.appearance
  check(scenes.has(input.sceneId), '请选择有效的全场场景')
  const mapping = input.sceneByPrize === undefined ? previous.sceneByPrize ?? {} : input.sceneByPrize
  check(mapping && typeof mapping === 'object' && !Array.isArray(mapping), '奖项场景格式不正确')
  const allowed = new Set(event.prizes.map(p => p.id))
  for (const [key, scene] of Object.entries(mapping)) {
    check(allowed.has(key), '奖项已变化，请刷新后重新设置', 409)
    check(scenes.has(scene), '请选择有效的奖项场景')
  }
  const style = {
    ...previous,
    sceneId: input.sceneId,
    sceneByPrize: mapping,
    theme: text(input.theme, 30, true),
    music: text(input.music, 32, true),
  }
  for (const [key, choices] of Object.entries(enums)) {
    if (input[key] === undefined) continue
    check(choices.includes(input[key]), '无效的舞台布局选项')
    style[key] = input[key]
  }
  for (const key of flags) {
    if (input[key] === undefined) continue
    check(typeof input[key] === 'boolean', '无效的舞台动效选项')
    style[key] = input[key]
  }
  if (input.wallYear !== undefined) {
    check(typeof input.wallYear === 'string' && /^(?:\d{4})?$/.test(input.wallYear), '签到墙年份请填写四位数字或留空')
    style.wallYear = input.wallYear
  }
  if (input.logo !== undefined && input.logo !== previous.logo) style.logo = image(directory, input.logo)
  for(const slot of ['background','video','warmup','soundtrack','finale']){
    if(input[slot]===undefined) continue
    const kind=slot==='background'?'image/jpeg':slot==='video'?'video/mp4':'audio/mpeg'
    check(input[slot]==='' || previous.library?.some(m=>m.key===input[slot] && m.type===kind),'素材不存在或格式不符')
    style[slot]=input[slot]
  }
  if(input.closingText!==undefined)style.closingText=text(input.closingText,64)
  if(input.logoWall!==undefined)style.logoWall=input.logoWall===true
  return style
}
