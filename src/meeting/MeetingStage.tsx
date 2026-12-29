import { useEffect, useState } from 'react'
import Lottery from '../views/lottery/components/Lottery'
import LotteryConfigPanel from '../views/lottery/components/LotteryConfigPanel'
import { FeedbackHost, toast } from '../views/lottery/components/feedback'
import lottery, { isActivityStale } from '../views/lottery/core/lottery-config'
import status from '../views/lottery/core/lottery-status'
import { formatCsvField } from '../views/lottery/core/csv'
import { displayName, meetingId, request, roster, route } from './api'

type Locked = Awaited<ReturnType<typeof roster>>
const admin = route('admin')

// 从已保存进度读取，揭晓结束后同步。撤销、作废使用同一份快照，不上传随机流水。
function publish() {
  let last = -1
  let stopped = false
  let warned = false
  let timer = 0
  async function tick() {
    try {
      if (!status.isWait() || !lottery.drawLog.length || isActivityStale()) return
      const saved = JSON.parse(localStorage.getItem('___lottery___') ?? 'null')
      if (!saved || saved.drawLog.length !== lottery.drawLog.length || !saved.seedCommit) throw new Error('本轮结果尚未保存')
      if (saved.revision === last) return
      const winners = saved.prizeList.flatMap((p: { id: string; cardListWin: string[] }) =>
        p.cardListWin.map(id => ({
          num: lottery.getUserById(id)!.index + 1,
          prize: lottery.getCurrentPrize(p.id)!.name,
        })),
      )
      await request('admin/results', { id: meetingId, revision: saved.revision, binding: saved.seedCommit, winners })
      last = saved.revision
      if (warned && !stopped) toast('手机端中奖信息已同步')
      warned = false
    } catch (e) {
      if (!warned && !stopped) toast('手机端未同步，将自动重试。' + (e instanceof Error ? e.message : ''), 9000)
      warned = true
    } finally {
      if (!stopped) timer = window.setTimeout(tick, warned ? 6000 : 1500)
    }
  }
  void tick()
  return () => { stopped = true; clearTimeout(timer) }
}

function LinkedStage() {
  useEffect(publish, [])
  return <Lottery />
}

export default function MeetingStage() {
  const [data, setData] = useState<Locked>()
  const [error, setError] = useState('')
  useEffect(() => {
    let stopped = false
    roster(meetingId).then(result => {
      if (stopped) return
      const { people, event } = result
      const matches = lottery.headerTitle === event.title && people.length === lottery.cardList.length &&
        people.every((p, i) => displayName(p) === lottery.cardList[i].name && (p.employeeId || '') === (lottery.cardList[i].employeeId || ''))
      if (event.revision && (!matches || !lottery.drawLog.length)) {
        setError('本场已有中奖记录，请在原抽奖浏览器继续，或先恢复本场抽奖进度。')
        return
      }
      if (matches) {
        const key = '___meeting_stage___'
        if (lottery.drawLog.length && localStorage.getItem(key) !== meetingId && !event.revision) {
          setError('本机已有其他场次的进度，请先备份并在原舞台核对。')
          return
        }
        localStorage.setItem(key, meetingId)
        setData({ ...result, people: [] })
      } else setData(result)
    }).catch(err => { if (!stopped) setError(err.message) })
    return () => { stopped = true }
  }, [])
  if (!data) return <div style={{ padding: 36, color: '#fff', background: '#171024', minHeight: '100vh' }}>
    {error || '正在核对锁定名单…'}{error && <>
      <p><a style={{ color: '#ffe7b9' }} href={admin}>返回签到后台</a></p>
      <p><a style={{ color: '#ffe7b9' }} href="/">打开本机已保存的舞台（离线操作不发通知，请先核对名单）</a></p>
    </>}
  </div>
  if (!data.people.length) return <LinkedStage />
  const rows = data.people.map(p => [displayName(p), p.employeeId || '', p.department || '', p.avatar || ''].map(formatCsvField).join(','))
  const meeting = { title: data.event.title, rosterText: ['姓名,工号,部门,头像', ...rows].join('\n'), count: rows.length }
  return <div className="lottery-wrap">
    <FeedbackHost />
    <LotteryConfigPanel meeting={meeting} onClose={() => location.assign(admin)} />
  </div>
}

