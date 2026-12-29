import type { PrizeConfig } from './config-store'

// 联机彩排在导入抽奖单例前载入本场的奖项，不写入本机正式配置。
type Preview = { title: string; prizes: PrizeConfig[] }
let preview: Preview | undefined
export function setRehearsalPreview(value: Preview) {
  if (isRehearsal()) preview = value
}
export function getRehearsalPreview() { return preview }

export function isRehearsal(search = window.location.search): boolean {
  return new URLSearchParams(search).get('mode') === 'rehearsal'
}

export function createRehearsalUrl(href = window.location.href): string {
  const url = new URL(href)
  url.search = ''
  url.hash = ''
  url.searchParams.set('mode', 'rehearsal')
  return url.href
}

export function createFormalUrl(href = window.location.href): string {
  const url = new URL(href)
  url.search = ''
  url.hash = ''
  return url.href
}
