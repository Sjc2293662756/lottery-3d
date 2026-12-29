import { setRehearsalPreview } from '../views/lottery/core/rehearsal'
import { media, request } from '../meeting/api'
import type { PrizeConfig } from '../views/lottery/core/config-store'
import type { Look } from './client'

interface Preview {
  title: string
  prizes: (PrizeConfig & { id: string })[]
  appearance: Look
}

export let preview: Preview | undefined

export async function loadPreview(id: string) {
  preview = await request<Preview>('v1/screen/' + id + '/preview')
  setRehearsalPreview({
    title: preview.title,
    prizes: preview.prizes.map(p => ({ ...p, img: p.img ? media(id, p.img) : undefined })),
  })
}
