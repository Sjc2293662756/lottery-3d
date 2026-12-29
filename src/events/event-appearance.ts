import type { Look } from './client'
import lottery from '../views/lottery/core/lottery-config'
import { DEFAULT_STAGE_APPEARANCE, getStageAppearance, updateStageAppearance, type StageAppearance } from '../views/lottery/core/stage-appearance'
import { applyTheme, THEMES } from '../views/lottery/core/lottery-theme'
import { setMusicPreset, isMusicPresetId } from '../views/lottery/core/lottery-music'
import { isSceneId } from '../views/lottery/stage/catalog'

// 后台按奖项业务 ID 保存。卡片引擎使用名称派生的 ID，通过已核对的有序奖项逐项映射。
export function applyEventAppearance(look: Look, prizes: { id: string }[]) {
  const theme = THEMES.find(t => t.id === look.theme)
  if (theme) applyTheme(theme.id)
  if (isMusicPresetId(look.music)) setMusicPreset(look.music)
  const sceneByPrize: StageAppearance['sceneByPrize'] = Object.create(null)
  prizes.forEach((p, index) => {
    const scene = look.sceneByPrize?.[p.id]
    const cardPrize = lottery.prizeList[index]
    if (cardPrize && isSceneId(scene)) sceneByPrize[cardPrize.id] = scene
  })
  // 不合并上一次在大屏手选的覆盖项。发布全场默认后，已取消的独立场景必须消失。
  const { theme: _theme, music: _music, logo: _logo, ...settings } = look
  const next = { ...DEFAULT_STAGE_APPEARANCE, ...settings, sceneByPrize }
  if (!isSceneId(next.sceneId)) next.sceneId = DEFAULT_STAGE_APPEARANCE.sceneId
  if (JSON.stringify(next) !== JSON.stringify(getStageAppearance())) updateStageAppearance(next)
}
