// 仅新联机入口使用活动命名空间，原本机及旧联机键保持兼容。
const path = globalThis.location?.pathname ?? ''
export const screenId = import.meta.env.MODE === 'events' ? /^\/screen\/([a-f0-9]{32,48})\/?$/.exec(path)?.[1] : undefined
export const scoped = (key: string) => screenId ? key + ':' + screenId : key
export const progressKey = scoped('___lottery___')

export interface StageGate {
  paused?: boolean
  blocked: string
  correct: (cardIds: string[], apply: () => boolean, reason?: string) => Promise<boolean>
}
export const gate: StageGate = { blocked: '', correct: async (_ids, apply) => apply() }

