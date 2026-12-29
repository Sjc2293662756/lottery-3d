import { request, requestId } from '../meeting/api'

export interface LiveState {
  phase:string
  stamp:string
  title:string
  prizes?:{id:string;name:string;countRemain:number;count:number}[]
  prizeId?:string|null
  people:number
  remaining:number
  winners:number
  queue?:number
  paused?:boolean
  overlay?:string
  blocked?:string
  replay?:boolean
  last?:string[]
}
export interface Command {id:string;action:string;prizeId?:string;stamp:string;expires:number;winner?:string;reason?:string}

const instance=requestId()
export function connectDisplay(id:string, read:()=>LiveState, execute:(cmd:Command)=>Promise<boolean>, finish?:()=>void){
  let closed=false, timer=0, ack:{id:string;ok:boolean}|undefined
  const post=async()=>{
    try{
      const submitted=read()
      const reply=await request<{command?:Command;finished:boolean}>('v1/display/'+id,{instance,state:submitted,ack})
      if(closed)return
      if(reply.finished)finish?.()
      const cmd=reply.command
      if(cmd && cmd.id!==ack?.id){
        ack={id:cmd.id,ok:false}
        if(cmd.stamp===read().stamp)ack.ok=await execute(cmd)
      }
    }catch{ /* 本机仍可操作，恢复连接后重新报告状态。 */ }
    finally{if(!closed)timer=window.setTimeout(post,600)}
  }
  void post()
  return ()=>{closed=true;clearTimeout(timer)}
}
