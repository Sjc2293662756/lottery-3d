export const wallScenes = [
  { id: 'globe', name: '星光头像球' },
  { id: 'film', name: '时光胶片' },
  { id: 'lantern', name: '万家灯火' },
  { id: 'galaxy', name: '星河汇聚' },
  { id: 'photo', name: '全员合影' },
] as const

export type WallScene = typeof wallScenes[number]['id']
export type ArtScene = Exclude<WallScene, 'globe'>
export type WallOptions = {
  wallScene?: WallScene
  wallYear?: string
  wallSpeed?: 'slow' | 'normal' | 'fast'
  wallRotate?: boolean
}

export function wallScene(value?: string | null) {
  return wallScenes.find(item => item.id === value) ?? wallScenes[0]
}

export function previewWall(title: string, options: WallOptions) {
  const params = new URLSearchParams({
    scene: wallScene(options.wallScene).id, year: options.wallYear || '',
    speed: options.wallSpeed || 'normal', rotate: options.wallRotate ? '1' : '0',
  })
  return '/screen/demo?' + params + '#' + new URLSearchParams({title})
}
