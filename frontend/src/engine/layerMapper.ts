import type { LayerItem, MotionGroup, SideTag } from '../types/studio'

interface TagRule {
  tag: string
  group: MotionGroup
  patterns: RegExp[]
}

const TAG_RULES: TagRule[] = [
  { tag: 'front hair', group: 'hair_cloth', patterns: [/front[\s_-]*hair/i, /bangs?/i, /poni/i] },
  { tag: 'back hair', group: 'hair_cloth', patterns: [/back[\s_-]*hair/i, /rear[\s_-]*hair/i, /rambut[\s_-]*belakang/i] },
  { tag: 'hair', group: 'hair_cloth', patterns: [/\bhair\b/i, /rambut/i, /ahoge/i, /twintail/i, /ponytail/i] },
  { tag: 'neckwear', group: 'hair_cloth', patterns: [/neckwear/i, /scarf/i, /ribbon/i, /tie\b/i, /collar/i, /syal/i, /pita/i] },
  { tag: 'tail', group: 'hair_cloth', patterns: [/\btail\b/i, /ekor/i] },
  { tag: 'wings', group: 'hair_cloth', patterns: [/wings?/i, /sayap/i] },

  { tag: 'eyewhite', group: 'eye_white', patterns: [/eyewhite/i, /eye[\s_-]*white/i, /sclera/i] },
  { tag: 'irides', group: 'eye_iris', patterns: [/irides/i, /\biris\b/i, /pupil/i, /highlight[\s_-]*eye/i] },
  { tag: 'eyelash', group: 'eye_lash', patterns: [/eyelash/i, /eye[\s_-]*lash/i, /eyelid/i, /\beyes?\b/i] },
  { tag: 'eyebrow', group: 'eye_brow', patterns: [/eyebrow/i, /\bbrow\b/i, /alis/i] },

  { tag: 'headwear', group: 'head_face', patterns: [/headwear/i, /\bhat\b/i, /crown/i, /horn/i, /hairpin/i, /topi/i] },
  { tag: 'earwear', group: 'head_face', patterns: [/earwear/i, /earring/i, /anting/i] },
  { tag: 'ears', group: 'head_face', patterns: [/\bears?\b/i, /telinga/i] },
  { tag: 'eyewear', group: 'head_face', patterns: [/eyewear/i, /glasses/i, /kacamata/i] },
  { tag: 'nose', group: 'head_face', patterns: [/\bnose\b/i, /hidung/i] },
  { tag: 'mouth', group: 'head_face', patterns: [/\bmouth\b/i, /lips?/i, /mulut/i] },
  { tag: 'face', group: 'head_face', patterns: [/\bface\b/i, /blush/i, /wajah/i] },
  { tag: 'head', group: 'head_face', patterns: [/\bhead\b/i, /kepala/i] },

  { tag: 'handwear', group: 'arm', patterns: [/handwear/i, /sleeve/i, /\barm\b/i, /\bhands?\b/i, /lengan/i, /tangan/i] },
  { tag: 'neck', group: 'body', patterns: [/\bneck\b/i, /leher/i] },
  { tag: 'topwear', group: 'body', patterns: [/topwear/i, /shirt/i, /jacket/i, /coat/i, /dress/i, /torso/i, /body/i, /baju/i] },
  { tag: 'bottomwear', group: 'body', patterns: [/bottomwear/i, /skirt/i, /pants/i, /shorts/i, /rok/i, /celana/i] },
  { tag: 'legwear', group: 'body', patterns: [/legwear/i, /socks?/i, /stocking/i, /\blegs?\b/i, /kaki/i] },
  { tag: 'footwear', group: 'body', patterns: [/footwear/i, /shoes?/i, /boots?/i, /sepatu/i] },
  { tag: 'objects', group: 'other', patterns: [/objects?/i, /prop/i, /weapon/i, /bag/i] },
]

export function detectSide(layerName: string): SideTag {
  const lower = layerName.toLowerCase().trim()
  if (/(?:^|[\s_-])(l|left)(?:$|[\s_-]|\d)/i.test(lower) || lower.endsWith('_l') || lower.endsWith('-l')) {
    return 'left'
  }
  if (/(?:^|[\s_-])(r|right)(?:$|[\s_-]|\d)/i.test(lower) || lower.endsWith('_r') || lower.endsWith('-r')) {
    return 'right'
  }
  return 'center'
}

export function classifyLayerName(name: string): {
  canonicalTag: string
  group: MotionGroup
  side: SideTag
} {
  const cleaned = name.replace(/^\d+[_-\s]+/, '').trim()
  const side = detectSide(cleaned)

  for (const rule of TAG_RULES) {
    if (rule.patterns.some((rx) => rx.test(cleaned))) {
      return { canonicalTag: rule.tag, group: rule.group, side }
    }
  }

  return { canonicalTag: cleaned.toLowerCase() || 'layer', group: 'other', side }
}

export const MOTION_GROUP_LABELS: Record<MotionGroup, { label: string; badgeClass: string }> = {
  hair_cloth: { label: 'Rambut & Kain', badgeClass: 'bg-orange-500/15 text-orange-300 border-orange-500/30' },
  head_face: { label: 'Kepala & Wajah', badgeClass: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  eye_white: { label: 'Sklera Mata', badgeClass: 'bg-teal-500/15 text-teal-300 border-teal-500/30' },
  eye_iris: { label: 'Iris Mata', badgeClass: 'bg-teal-500/15 text-teal-300 border-teal-500/30' },
  eye_lash: { label: 'Bulu Mata', badgeClass: 'bg-teal-500/15 text-teal-300 border-teal-500/30' },
  eye_brow: { label: 'Alis', badgeClass: 'bg-teal-500/15 text-teal-300 border-teal-500/30' },
  body: { label: 'Tubuh', badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' },
  arm: { label: 'Lengan', badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  other: { label: 'Lainnya', badgeClass: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/30' },
}

export interface CharacterHierarchyAnchors {
  centerX: number
  neckY: number
  headCenterY: number
  faceLeft: number
  faceRight: number
  shoulderY: number
  hipY: number
}

/**
 * Estimates anatomical anchor points from the classified layers so
 * procedural 2D motion & auto-rig work smoothly without manual setup.
 */
export function inferCharacterAnchors(
  layers: LayerItem[],
  canvasWidth: number,
  canvasHeight: number
): CharacterHierarchyAnchors {
  const findBox = (pred: (l: LayerItem) => boolean) => {
    const matched = layers.filter(pred)
    if (matched.length === 0) return null
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const l of matched) {
      minX = Math.min(minX, l.left)
      minY = Math.min(minY, l.top)
      maxX = Math.max(maxX, l.left + l.width)
      maxY = Math.max(maxY, l.top + l.height)
    }
    return { minX, minY, maxX, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 }
  }

  const headBox = findBox((l) => l.canonicalTag === 'head' || l.canonicalTag === 'face')
  const neckBox = findBox((l) => l.canonicalTag === 'neck')
  const bodyBox = findBox((l) => l.canonicalTag === 'topwear' || l.group === 'body')

  const centerX = headBox?.cx ?? bodyBox?.cx ?? canvasWidth * 0.5
  const headCenterY = headBox?.cy ?? canvasHeight * 0.28
  const neckY = neckBox ? neckBox.minY + (neckBox.maxY - neckBox.minY) * 0.5 : (headBox?.maxY ?? canvasHeight * 0.38)
  const shoulderY = bodyBox ? bodyBox.minY + (bodyBox.maxY - bodyBox.minY) * 0.14 : neckY + canvasHeight * 0.05
  const hipY = bodyBox ? bodyBox.maxY : canvasHeight * 0.72
  const faceLeft = headBox ? headBox.minX + (headBox.maxX - headBox.minX) * 0.12 : canvasWidth * 0.34
  const faceRight = headBox ? headBox.maxX - (headBox.maxX - headBox.minX) * 0.12 : canvasWidth * 0.66

  return { centerX, neckY, headCenterY, faceLeft, faceRight, shoulderY, hipY }
}
