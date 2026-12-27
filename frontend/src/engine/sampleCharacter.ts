import { classifyLayerName } from './layerMapper'
import { computeTrimmedBounds, createThumbnail } from './psdParser'
import type { LayerItem, ProjectDocument } from '../types/studio'

const W = 768
const H = 1024

function makeLayer(
  zIndex: number,
  name: string,
  draw: (ctx: CanvasRenderingContext2D) => void
): LayerItem {
  const full = document.createElement('canvas')
  full.width = W
  full.height = H
  const ctx = full.getContext('2d')!
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  draw(ctx)

  const trimmed = computeTrimmedBounds(full) ?? { left: 0, top: 0, width: 1, height: 1 }
  const cropped = document.createElement('canvas')
  cropped.width = trimmed.width
  cropped.height = trimmed.height
  cropped.getContext('2d')!.drawImage(
    full,
    trimmed.left,
    trimmed.top,
    trimmed.width,
    trimmed.height,
    0,
    0,
    trimmed.width,
    trimmed.height
  )

  const { canonicalTag, group, side } = classifyLayerName(name)
  return {
    id: `demo_${zIndex}_${canonicalTag.replace(/\s+/g, '_')}_${side}`,
    name,
    canonicalTag,
    group,
    side,
    zIndex,
    left: trimmed.left,
    top: trimmed.top,
    width: trimmed.width,
    height: trimmed.height,
    canvasWidth: W,
    canvasHeight: H,
    opacity: 1,
    visible: true,
    selected: true,
    canvas: cropped,
    thumbnailUrl: createThumbnail(cropped),
  }
}

/**
 * Generates a clean 17-layer cel-shaded anime character following exact See-through
 * semantic layer conventions so users can test Inspector, Auto-ZIP, and 2D Motion
 * immediately without needing an external PSD file first.
 */
export function createSampleCharacterProject(): ProjectDocument {
  const ink = '#241B29'
  const hairDark = '#29324A'
  const hairMid = '#3C4D72'
  const hairLight = '#6681B5'
  const skinBase = '#FCE5D8'
  const skinShadow = '#EBC2AE'
  const jacketMain = '#E85D44'
  const jacketDark = '#B83D28'
  const shirtWhite = '#F8FAFC'
  const skirtNavy = '#1E2536'
  const ribbonGold = '#F4B942'

  const layers: LayerItem[] = [
    // 1. Back hair (long flowing strands)
    makeLayer(1, 'back hair', (ctx) => {
      const grad = ctx.createLinearGradient(384, 150, 384, 830)
      grad.addColorStop(0, hairMid)
      grad.addColorStop(0.55, hairDark)
      grad.addColorStop(1, '#1A2033')
      ctx.fillStyle = grad
      ctx.strokeStyle = ink
      ctx.lineWidth = 4

      ctx.beginPath()
      ctx.moveTo(255, 250)
      ctx.bezierCurveTo(180, 360, 145, 580, 175, 780)
      ctx.quadraticCurveTo(235, 740, 265, 810)
      ctx.quadraticCurveTo(325, 760, 384, 825)
      ctx.quadraticCurveTo(445, 760, 505, 810)
      ctx.quadraticCurveTo(540, 740, 595, 780)
      ctx.bezierCurveTo(625, 580, 588, 360, 513, 250)
      ctx.quadraticCurveTo(384, 120, 255, 250)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Subtle back hair vertical shading lines
      ctx.strokeStyle = 'rgba(130, 165, 230, 0.25)'
      ctx.lineWidth = 3
      for (const x of [240, 310, 458, 528]) {
        ctx.beginPath()
        ctx.moveTo(x, 340)
        ctx.quadraticCurveTo(x + (x < 384 ? -18 : 18), 540, x + (x < 384 ? -8 : 8), 750)
        ctx.stroke()
      }
    }),

    // 2. Bottomwear (pleated skirt)
    makeLayer(2, 'bottomwear', (ctx) => {
      ctx.fillStyle = skirtNavy
      ctx.strokeStyle = ink
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(295, 725)
      ctx.lineTo(473, 725)
      ctx.lineTo(545, 965)
      ctx.quadraticCurveTo(384, 995, 223, 965)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Pleat lines
      ctx.strokeStyle = '#33405E'
      ctx.lineWidth = 3
      for (const [tx, bx] of [
        [325, 275],
        [360, 335],
        [408, 433],
        [443, 493],
      ]) {
        ctx.beginPath()
        ctx.moveTo(tx, 735)
        ctx.lineTo(bx, 965)
        ctx.stroke()
      }
      // Accent hem stripe
      ctx.strokeStyle = ribbonGold
      ctx.lineWidth = 5
      ctx.beginPath()
      ctx.moveTo(234, 938)
      ctx.quadraticCurveTo(384, 966, 534, 938)
      ctx.stroke()
    }),

    // 3. Handwear Left (viewer's left arm)
    makeLayer(3, 'handwear-l', (ctx) => {
      // Sleeve
      ctx.fillStyle = jacketMain
      ctx.strokeStyle = ink
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(295, 495)
      ctx.bezierCurveTo(235, 515, 205, 620, 195, 725)
      ctx.lineTo(258, 732)
      ctx.bezierCurveTo(268, 650, 288, 575, 315, 540)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Cuff
      ctx.fillStyle = shirtWhite
      ctx.beginPath()
      ctx.roundRect(190, 712, 72, 24, 6)
      ctx.fill()
      ctx.stroke()

      // Hand
      ctx.fillStyle = skinBase
      ctx.beginPath()
      ctx.ellipse(224, 765, 26, 35, 0.12, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }),

    // 4. Handwear Right (viewer's right arm)
    makeLayer(4, 'handwear-r', (ctx) => {
      ctx.fillStyle = jacketMain
      ctx.strokeStyle = ink
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(473, 495)
      ctx.bezierCurveTo(533, 515, 563, 620, 573, 725)
      ctx.lineTo(510, 732)
      ctx.bezierCurveTo(500, 650, 480, 575, 453, 540)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = shirtWhite
      ctx.beginPath()
      ctx.roundRect(506, 712, 72, 24, 6)
      ctx.fill()
      ctx.stroke()

      ctx.fillStyle = skinBase
      ctx.beginPath()
      ctx.ellipse(544, 765, 26, 35, -0.12, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }),

    // 5. Topwear (blazer + inner shirt)
    makeLayer(5, 'topwear', (ctx) => {
      // Inner shirt
      ctx.fillStyle = shirtWhite
      ctx.strokeStyle = ink
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(295, 485)
      ctx.lineTo(473, 485)
      ctx.lineTo(492, 742)
      ctx.lineTo(276, 742)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Left & right jacket panels
      ctx.fillStyle = jacketMain
      ctx.beginPath()
      ctx.moveTo(292, 482)
      ctx.lineTo(356, 482)
      ctx.lineTo(376, 610)
      ctx.lineTo(376, 750)
      ctx.lineTo(272, 745)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      ctx.beginPath()
      ctx.moveTo(476, 482)
      ctx.lineTo(412, 482)
      ctx.lineTo(392, 610)
      ctx.lineTo(392, 750)
      ctx.lineTo(496, 745)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Lapels
      ctx.fillStyle = jacketDark
      ctx.beginPath()
      ctx.moveTo(334, 482)
      ctx.lineTo(376, 595)
      ctx.lineTo(324, 575)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      ctx.beginPath()
      ctx.moveTo(434, 482)
      ctx.lineTo(392, 595)
      ctx.lineTo(444, 575)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Gold buttons
      ctx.fillStyle = ribbonGold
      for (const y of [645, 695]) {
        ctx.beginPath()
        ctx.arc(360, y, 7, 0, Math.PI * 2)
        ctx.fill()
        ctx.stroke()
      }
    }),

    // 6. Neck
    makeLayer(6, 'neck', (ctx) => {
      ctx.fillStyle = skinBase
      ctx.strokeStyle = ink
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(350, 415)
      ctx.lineTo(418, 415)
      ctx.lineTo(426, 505)
      ctx.quadraticCurveTo(384, 526, 342, 505)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Chin cast shadow
      ctx.fillStyle = skinShadow
      ctx.beginPath()
      ctx.moveTo(350, 422)
      ctx.lineTo(418, 422)
      ctx.quadraticCurveTo(384, 472, 350, 452)
      ctx.closePath()
      ctx.fill()
    }),

    // 7. Neckwear (flowing scarf / ribbon)
    makeLayer(7, 'neckwear', (ctx) => {
      ctx.fillStyle = ribbonGold
      ctx.strokeStyle = ink
      ctx.lineWidth = 3.5

      // Ribbon tails
      ctx.beginPath()
      ctx.moveTo(380, 522)
      ctx.quadraticCurveTo(345, 590, 326, 650)
      ctx.lineTo(362, 636)
      ctx.quadraticCurveTo(376, 585, 386, 530)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      ctx.beginPath()
      ctx.moveTo(388, 522)
      ctx.quadraticCurveTo(425, 592, 444, 652)
      ctx.lineTo(408, 636)
      ctx.quadraticCurveTo(394, 585, 384, 530)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Bow loops
      ctx.beginPath()
      ctx.ellipse(355, 520, 32, 17, -0.22, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.beginPath()
      ctx.ellipse(413, 520, 32, 17, 0.22, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()

      // Center knot
      ctx.fillStyle = '#E09F24'
      ctx.beginPath()
      ctx.roundRect(370, 507, 28, 26, 8)
      ctx.fill()
      ctx.stroke()
    }),

    // 8. Ears
    makeLayer(8, 'ears', (ctx) => {
      ctx.fillStyle = skinBase
      ctx.strokeStyle = ink
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.ellipse(273, 336, 18, 30, -0.18, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
      ctx.beginPath()
      ctx.ellipse(495, 336, 18, 30, 0.18, 0, Math.PI * 2)
      ctx.fill()
      ctx.stroke()
    }),

    // 9. Head / Face base
    makeLayer(9, 'head', (ctx) => {
      ctx.fillStyle = skinBase
      ctx.strokeStyle = ink
      ctx.lineWidth = 4
      ctx.beginPath()
      ctx.moveTo(276, 260)
      ctx.bezierCurveTo(272, 355, 292, 412, 384, 442)
      ctx.bezierCurveTo(476, 412, 496, 355, 492, 260)
      ctx.bezierCurveTo(486, 170, 282, 170, 276, 260)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Soft cheek blush
      const blushL = ctx.createRadialGradient(316, 356, 2, 316, 356, 28)
      blushL.addColorStop(0, 'rgba(249, 115, 115, 0.38)')
      blushL.addColorStop(1, 'rgba(249, 115, 115, 0)')
      ctx.fillStyle = blushL
      ctx.beginPath()
      ctx.arc(316, 356, 28, 0, Math.PI * 2)
      ctx.fill()

      const blushR = ctx.createRadialGradient(452, 356, 2, 452, 356, 28)
      blushR.addColorStop(0, 'rgba(249, 115, 115, 0.38)')
      blushR.addColorStop(1, 'rgba(249, 115, 115, 0)')
      ctx.fillStyle = blushR
      ctx.beginPath()
      ctx.arc(452, 356, 28, 0, Math.PI * 2)
      ctx.fill()

      // Nose dot
      ctx.fillStyle = '#C99684'
      ctx.beginPath()
      ctx.ellipse(384, 358, 3, 5, 0, 0, Math.PI * 2)
      ctx.fill()
    }),

    // 10. Eyewhite L
    makeLayer(10, 'eyewhite-l', (ctx) => {
      ctx.fillStyle = '#FFFFFF'
      ctx.beginPath()
      ctx.ellipse(336, 326, 30, 23, 0, 0, Math.PI * 2)
      ctx.fill()
    }),

    // 11. Eyewhite R
    makeLayer(11, 'eyewhite-r', (ctx) => {
      ctx.fillStyle = '#FFFFFF'
      ctx.beginPath()
      ctx.ellipse(432, 326, 30, 23, 0, 0, Math.PI * 2)
      ctx.fill()
    }),

    // 12. Irides L
    makeLayer(12, 'irides-l', (ctx) => {
      const grad = ctx.createLinearGradient(336, 304, 336, 348)
      grad.addColorStop(0, '#1D3557')
      grad.addColorStop(0.55, '#2EC4B6')
      grad.addColorStop(1, '#A8F0E8')
      ctx.fillStyle = grad
      ctx.beginPath()
      ctx.ellipse(338, 327, 19, 22, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#141B29'
      ctx.beginPath()
      ctx.ellipse(338, 328, 9, 11, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#FFFFFF'
      ctx.beginPath()
      ctx.arc(329, 317, 6, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(346, 336, 3.2, 0, Math.PI * 2)
      ctx.fill()
    }),

    // 13. Irides R
    makeLayer(13, 'irides-r', (ctx) => {
      const grad = ctx.createLinearGradient(432, 304, 432, 348)
      grad.addColorStop(0, '#1D3557')
      grad.addColorStop(0.55, '#2EC4B6')
      grad.addColorStop(1, '#A8F0E8')
      ctx.fillStyle = grad
      ctx.beginPath()
      ctx.ellipse(430, 327, 19, 22, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#141B29'
      ctx.beginPath()
      ctx.ellipse(430, 328, 9, 11, 0, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = '#FFFFFF'
      ctx.beginPath()
      ctx.arc(421, 317, 6, 0, Math.PI * 2)
      ctx.fill()
      ctx.beginPath()
      ctx.arc(438, 336, 3.2, 0, Math.PI * 2)
      ctx.fill()
    }),

    // 14. Eyelash L & R
    makeLayer(14, 'eyelash-l', (ctx) => {
      ctx.strokeStyle = ink
      ctx.lineWidth = 7
      ctx.beginPath()
      ctx.moveTo(302, 320)
      ctx.quadraticCurveTo(336, 294, 368, 317)
      ctx.stroke()
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.moveTo(312, 345)
      ctx.quadraticCurveTo(336, 353, 360, 344)
      ctx.stroke()
    }),

    makeLayer(15, 'eyelash-r', (ctx) => {
      ctx.strokeStyle = ink
      ctx.lineWidth = 7
      ctx.beginPath()
      ctx.moveTo(466, 320)
      ctx.quadraticCurveTo(432, 294, 400, 317)
      ctx.stroke()
      ctx.lineWidth = 2.5
      ctx.beginPath()
      ctx.moveTo(456, 345)
      ctx.quadraticCurveTo(432, 353, 408, 344)
      ctx.stroke()
    }),

    // 16. Eyebrow & Mouth
    makeLayer(16, 'eyebrow', (ctx) => {
      ctx.strokeStyle = hairDark
      ctx.lineWidth = 4.5
      ctx.beginPath()
      ctx.moveTo(308, 286)
      ctx.quadraticCurveTo(336, 276, 362, 285)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(460, 286)
      ctx.quadraticCurveTo(432, 276, 406, 285)
      ctx.stroke()
    }),

    makeLayer(17, 'mouth', (ctx) => {
      ctx.strokeStyle = '#9E4B4B'
      ctx.lineWidth = 3.5
      ctx.beginPath()
      ctx.moveTo(366, 392)
      ctx.quadraticCurveTo(384, 404, 402, 392)
      ctx.stroke()
    }),

    // 18. Front hair (bangs + side locks)
    makeLayer(18, 'front hair', (ctx) => {
      const grad = ctx.createLinearGradient(384, 130, 384, 490)
      grad.addColorStop(0, hairLight)
      grad.addColorStop(0.45, hairMid)
      grad.addColorStop(1, hairDark)
      ctx.fillStyle = grad
      ctx.strokeStyle = ink
      ctx.lineWidth = 4

      // Crown & bangs
      ctx.beginPath()
      ctx.moveTo(252, 265)
      ctx.bezierCurveTo(248, 152, 320, 128, 384, 128)
      ctx.bezierCurveTo(448, 128, 520, 152, 516, 265)
      // Right side lock
      ctx.bezierCurveTo(532, 345, 524, 435, 492, 495)
      ctx.quadraticCurveTo(482, 405, 480, 312)
      // Bang tips right to left
      ctx.lineTo(458, 260)
      ctx.lineTo(438, 308)
      ctx.lineTo(414, 250)
      ctx.lineTo(384, 322)
      ctx.lineTo(354, 250)
      ctx.lineTo(330, 306)
      ctx.lineTo(308, 260)
      // Left side lock
      ctx.lineTo(288, 312)
      ctx.quadraticCurveTo(286, 405, 276, 495)
      ctx.bezierCurveTo(244, 435, 236, 345, 252, 265)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()

      // Hair shine halo
      ctx.strokeStyle = 'rgba(210, 228, 255, 0.55)'
      ctx.lineWidth = 7
      ctx.beginPath()
      ctx.moveTo(308, 212)
      ctx.quadraticCurveTo(384, 192, 460, 212)
      ctx.stroke()
    }),
  ]

  return {
    id: `demo_${Date.now()}`,
    name: 'karakter_demo_anime',
    sourceType: 'demo',
    canvasWidth: W,
    canvasHeight: H,
    layers,
  }
}
