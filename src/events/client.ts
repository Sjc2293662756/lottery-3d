import { request,requestId,type RequestOptions } from '../meeting/api'
import type { StageAppearance } from '../views/lottery/core/stage-appearance'
import type { WallOptions } from '../meeting/wall-scenes'
import { decodeTextFile, escapeCsvCell, parseRosterFileText, parseRosterTable, type RosterEntry } from '../views/lottery/core/config-store'

export const api=<T,>(path:string,body?:object,options?:RequestOptions)=>request<T>('v1/'+path,body,options)
export const statusNames:Record<string,string>={draft:'草稿',open:'开放中',locked:'已锁定',live:'抽奖中',finished:'已结束',archived:'已归档'}
export const awardNames:Record<string,string>={issued:'待领取',redeemed:'已领取',held:'冻结中',void:'已作废'}
export const roleNames:Record<string,string>={owner:'活动负责人',operator:'现场运营',host:'主持人',staff:'核销员'}
export const localTime=(v:string)=>v?new Date(v).toLocaleString('zh-CN',{hour12:false}):'—'
export const errorOf=(err:unknown)=>err instanceof Error?err.message:'操作失败'
export type Prize={id?:string;name:string;count:number;everyTimeGet:number;presentation:string;img?:string|null}
export type Look = WallOptions & Partial<StageAppearance> & { theme:string; music:string; logo?:string;library?:{key:string;type:string;size:number;name:string}[];background?:string;video?:string;warmup?:string;soundtrack?:string;finale?:string;closingText?:string;logoWall?:boolean }
export type Activity={claimUntil?:string;parentId?:string;id:string;code:string;title:string;status:string;mode:string;version:number;rosterVersion:number;styleVersion:number;lastSeen:string;paired:boolean;paused:boolean;pending:boolean;correcting:boolean;revision:number;prizes:Prize[];appearance:Look}
export type Person={id:string;num:number;name:string;employeeId?:string;department?:string;eligible:number;reason?:string;approved:number;created:string;wish:string}
export type Award={department?:string;prizeId?:string;reviewerRequest?:string;reviewReason?:string;decision?:string;id:string;pid:string;name:string;num:number;state:string;prize:string;redeemed:string;worker:string;drawIndex:number}
export type Dashboard={event:Activity;people:Person[];awards:Award[];role:string;accounts:{username:string;permission:string;enabled:number}[];logs:{action:string;actor:string;detail:string;time:string}[]}
export type Listing={user:{username:string;is_admin:number};events:(Activity & {total:number;created:string})[]}
export type Change=<T=unknown>(op:string,b?:object)=>Promise<T>
export function changeFor(e:Activity):Change {
  return (op,b={})=>api('events/'+e.id+'/'+op,{requestId:requestId(),version:e.version,rosterVersion:e.rosterVersion,styleVersion:e.styleVersion,...b})
}
export async function parseFile(file:File){
  const buf=await file.arrayBuffer()
  if(file.size>8*1024*1024)throw new Error('文件超过 8 MB，请分批导入')
  let entries:RosterEntry[]
  if(file.name.toLowerCase().endsWith('.xlsx')){
    const {parseXlsxToRows}=await import('../views/lottery/core/xlsx-reader')
    const rows=await parseXlsxToRows(buf)
    entries=parseRosterTable(rows)?.map(r=>r.entry) ?? rows.map(row=>({name:row[0] || ''}))
  }else entries=parseRosterFileText(decodeTextFile(buf))
  return entries.map(({name,employeeId,department})=>({name,employeeId,department}))
}
export function download(name:string, rows:(string|number|undefined|null)[][]){
  const csv=rows.map(row=>row.map(value=>escapeCsvCell(String(value??''))).join(',')).join('\r\n')
  const link=document.createElement('a')
  link.download=name+'.csv'
  link.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}))
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1500)
}
export async function compress(file:File,max=520){
  if(file.size>10*1024*1024) throw new Error('图片超过 10 MB')
  const bitmap=await createImageBitmap(file)
  const canvas=document.createElement('canvas')
  const k=Math.min(1,max/Math.max(bitmap.width,bitmap.height))
  canvas.width=Math.round(bitmap.width*k)
  canvas.height=Math.round(bitmap.height*k)
  const ctx=canvas.getContext('2d')!
  ctx.fillStyle='#fff'
  ctx.fillRect(0,0,canvas.width,canvas.height)
  ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
  bitmap.close()
  return canvas.toDataURL('image/jpeg',.8)
}
