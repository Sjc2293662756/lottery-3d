import type { WallOptions } from './wall-scenes'

export interface Activity {
  code?: string
  status?: string
  mode?: string
  version?: number
  appearance?: WallOptions & { logo?: string; background?:string; warmup?:string; video?:string; logoWall?:boolean }
  id: string
  title: string
  locked: number
  revision: number
}

export interface Guest {
  awards?:Guest[]
  eventId?:string
  validFor?:number
  title?:string
  id?: string
  state?: string
  eligible?: number
  num: number
  name: string
  employeeId?: string | null
  department?: string
  avatar?: string
  wish?: string
  approved?: number
  prize?: string
  claim?: string
  blocked?: string
  redeemed?: number | string
}

export const numberOf = (num: number) => String(num).padStart(4, '0')
export const displayName = (p: Guest) => p.name + ' · ' + numberOf(p.num)
export const query = new URLSearchParams(location.search)
export const eventsMode = import.meta.env.MODE === 'events'
const [area, key] = location.pathname.split('/').filter(Boolean)
export const meetingId = eventsMode ? key || '' : query.get('id') ?? ''
export const meetingPage = eventsMode
  ? area === 'screen' ? 'wall' : key === 'redeem' ? 'redeem' : 'join'
  : query.get('meet')
export const route = (page: string, id = '') => location.origin + (eventsMode
  ? page === 'join' ? '/h5/'+id : page === 'redeem' ? '/h5/redeem' : page === 'draw' ? '/screen/'+id+'?show=1' : '/'+page
  : '/?meet=' + page + (id ? '&id=' + encodeURIComponent(id) : ''))

export function requestId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(24)), v=>v.toString(16).padStart(2,'0')).join('')
}
export const media = (id:string,key:string) => '/api/v1/media/'+id+'/'+key

export class RequestError extends Error {
  constructor(message: string, public status: number) { super(message) }
}
export class ConnectionError extends Error {}
export type RequestOptions = {signal: AbortSignal; timeout: number}
export async function request<T>(path: string, data?: object, options?: RequestOptions): Promise<T> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (options?.signal.aborted) abort()
  else options?.signal.addEventListener('abort', abort, {once:true})
  const timer = setTimeout(abort, options?.timeout ?? 15000)
  try {
    const res = await fetch('/api/' + path, {
      cache: 'no-store', signal: controller.signal,
      ...(data ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}),
    })
    if (!res.headers.get('content-type')?.includes('application/json')) throw new Error('签到服务未启动，请使用联机服务地址')
    const result = await res.json()
    if (!res.ok) throw new RequestError(result.error, res.status)
    return result
  } catch (error) {
    if (controller.signal.aborted) throw new ConnectionError('请求超时，请检查网络', { cause: error })
    if (error instanceof TypeError) throw new ConnectionError('无法连接签到服务，请检查网络', { cause: error })
    throw error
  } finally {
    clearTimeout(timer)
    options?.signal.removeEventListener('abort', abort)
  }
}
export const roster = (id: string) => request<{ event: Activity; people: Guest[] }>('admin/roster?id=' + encodeURIComponent(id))

