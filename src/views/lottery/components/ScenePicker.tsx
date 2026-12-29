import { useSyncExternalStore } from 'react'
import Preview from './ScenePreview'
import lotteryConfig from '../core/lottery-config'
import { useLotteryVersion } from '../core/lottery-store'
import { getStageAppearance, sceneForPrize, subscribeStageAppearance, updateStageAppearance } from '../core/stage-appearance'
import { SCENES, type SceneId, isSceneId } from '../stage/catalog'

export default function ScenePicker({ locked }: { locked: boolean }) {
  useLotteryVersion()
  const prefs = useSyncExternalStore(subscribeStageAppearance, getStageAppearance)
  const prize = lotteryConfig.getCurrentPrize()
  const selected = sceneForPrize(prize?.id, prefs)
  const separate = !!prize && isSceneId(prefs.sceneByPrize[prize.id])

  function choose(id: SceneId, byPrize = separate) {
    if (!prize || !byPrize) {
      updateStageAppearance({ sceneId: id })
      return
    }
    updateStageAppearance({ sceneByPrize: { ...prefs.sceneByPrize, [prize.id]: id } })
  }

  return <section className="drawer-group scene-picker">
    <div className="drawer-row scene-scope">
      <h3>{separate ? '本奖项场景' : '全场默认场景'}</h3>
      {prize && <label className="drawer-toggle" title={`为「${prize.name}」单独设置`}>
        <span>为「<span className="scope-prize">{prize.name}</span>」单独设置</span>
        <input type="checkbox" checked={separate} disabled={locked} onChange={e => {
          if (e.target.checked) return choose(selected, true)
          const sceneByPrize = { ...prefs.sceneByPrize }
          delete sceneByPrize[prize.id]
          updateStageAppearance({ sceneByPrize })
        }} />
      </label>}
    </div>
    <div className="scene-options" role="group" aria-label="舞台场景">
      {SCENES.map(({ id, name }) => <button key={id} type="button" data-scene-id={id} aria-label={name}
        aria-pressed={id === selected} disabled={locked} onClick={() => choose(id)}>
        <Preview id={id} />
        <span>{name}</span>
        {id === selected && <svg className="scene-check" width="17" height="17" viewBox="0 0 18 18" aria-hidden="true">
          <path d="m4 9 3 3 7-7" stroke="currentColor" strokeWidth="2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </svg>}
      </button>)}
    </div>
    {locked && <p className="drawer-hint">演出结束后可切换场景</p>}
  </section>
}
