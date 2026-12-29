import Lottery from './views/lottery/components/Lottery'
import LotteryControl from './views/lottery/components/LotteryControl'
import { lazy, Suspense } from 'react'
const MeetingStage = lazy(() => import('./meeting/MeetingStage'))
import { screenId } from './views/lottery/core/scope'
const EventStage = lazy(() => import('./events/EventStage'))

// ?mode=control 渲染控制窗（遥控器），其余渲染展示窗（主界面/执行端）
export default function App() {
  const params = new URLSearchParams(window.location.search)
  const isControl = params.get('mode') === 'control'
  if (screenId && !isControl && params.get('mode') !== 'rehearsal') return <Suspense fallback={null}><EventStage /></Suspense>
  if (!params.has('mode') && params.get('meet') === 'draw') {
    return <Suspense fallback={null}><MeetingStage /></Suspense>
  }
  return isControl ? <LotteryControl /> : <Lottery />
}
