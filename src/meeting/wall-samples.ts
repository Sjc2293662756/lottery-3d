import { createAvatar } from '@dicebear/core'
import { openPeeps } from '@dicebear/collection'

// 只用于后台选景和模拟页面。正式签到墙只显示本人上传的照片或姓名首字。
export function sampleAvatar(index: number) {
  return createAvatar(openPeeps, {
    seed: 'gala' + index, size: 320, maskProbability: 0, facialHairProbability: 0,
    face: ['smile', 'smileBig', 'cute', 'calm', 'lovingGrin1', 'smileLOL'],
    accessoriesProbability: index % 4 === 1 ? 100 : 0,
    accessories: ['glasses', 'glasses2', 'glasses3'],
    skinColor: ['f8d6b5', 'f3bd97', 'ffdbbe', 'edb692'],
    headContrastColor: ['291f21', '272432', '653936', '735044', '232331'],
    clothingColor: ['c54d48', '2b4f6b', '4d8a75', '835387', '334061', 'd99142', 'fff3d9'],
  }).toDataUri()
}
