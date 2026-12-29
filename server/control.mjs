import { check, text } from './domain.mjs'
import { token } from './db.mjs'

// 单进程短时信箱。命令只交给对应活动、设备代次和页面实例，重启后不重放。
export function controlRoom(api,db,actor,roleFor,isDevice){
  const rooms=new Map()
  const actions=['start','stop','selectPrize','skipReveal','replayReveal','winnerOverview','winnerNextGroup','winnerPreviousGroup','pause','resume','ranking','gift','closing','dismiss','skipQueue','countdown','void']
  function expire(room){
    if(room?.command && room.command.expires<Date.now()){
      room.feedback='指令已超时，请查看大屏状态'
      room.command=null
    }
  }
  api.post('/display/:id',async(req,res)=>{
    const e=await db.one('SELECT id,epoch,status,device FROM events WHERE id=?',req.params.id)
    check(e && isDevice(req,e),'设备已失效',403)
    const {instance,state,ack}=req.body
    check(/^[a-f0-9]{48}$/.test(instance)&&state && JSON.stringify(state).length<128000,'无效设备状态')
    check((state.phase==='wall'?['draft','open','locked']:['live','finished']).includes(e.status),'状态已更新',409)
    const now=Date.now()
    let room=rooms.get(e.id)
    if(!room || room.epoch!==e.epoch || now-room.time>4500 || (room.state.phase==='wall'&&state.phase!=='wall')){
      room={instance,epoch:e.epoch,command:null,feedback:'',state}
      rooms.set(e.id,room)
    }
    check(room.instance===instance,'已有展示窗口在线',409)
    room.state=state
    room.time=now
    if(room.command && room.command.id===ack?.id){
      room.feedback=ack.ok?'大屏已执行':'大屏状态已变化，指令未执行'
      room.command=null
    }
    expire(room)
    res.json({command:room.command,finished:e.status==='finished'})
  })
  api.all('/control/:id',async(req,res)=>{
    const user=await actor(req)
    check(user,'请登录',401)
    const id=req.params.id
    const role=await roleFor(db,user,id)
    check(['owner','host'].includes(role),'需要活动负责人或主持人权限',403)
    const e=await db.one('SELECT id,title,status,epoch,device,pending,paused FROM events WHERE id=?',id)
    check(e,'活动不存在',404)
    const room=rooms.get(id)
    expire(room)
    const online=!!(room && e.device && room.epoch===e.epoch && Date.now()-room.time<4500)
    if(req.method==='POST'){
      const {action,prizeId,stamp}=req.body
      check(online && !room.command && stamp===room.state.stamp,'大屏离线或已切换状态，请重新确认',409)
      check(actions.includes(action),'未知指令')
      const wall=room.state.phase==='wall'
      check(wall ? action==='skipQueue' : action!=='skipQueue','当前阶段不允许该操作',409)
      check(e.status!=='archived' && (e.status!=='finished'||['closing','ranking','dismiss'].includes(action)),'活动已结束',409)
      if(action==='selectPrize')check(room.state.prizes.some(p=>p.id===prizeId),'未找到该奖项')
      const correction={}
      if(action==='void'){
        check(!e.pending && room.state.last?.includes(req.body.winner),'请先核对已发布的中奖人',409)
        correction.winner=req.body.winner
        correction.reason=text(req.body.reason,120,true)
      }
      room.command={id:token(),action,prizeId,stamp,...correction,expires:Date.now()+4000}
      room.feedback=''
      try {await db.audit(id,user.username,'主持指令',action)}catch(err){room.command=null;throw err}
    }
    res.json({title:e.title,status:e.status,online,pending:!!e.pending,paused:!!e.paused,state:online?room.state:null,busy:!!room?.command,feedback:room?.feedback})
  })
}
