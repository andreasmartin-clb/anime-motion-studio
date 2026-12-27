import type { CharacterHierarchyAnchors } from './layerMapper'
import type { LayerMesh2D } from './meshGen'
import { getEffectiveArmBone } from './rigAssistant'
import type {
  LayerItem,
  LayerRigBone,
  MotionPhysicsParams,
  PartMotionOverrides,
  RigPoint,
} from '../types/studio'

const TAU = Math.PI * 2

function rotateAround(x: number, y: number, cx: number, cy: number, rad: number): [number, number] {
  const dx = x - cx
  const dy = y - cy
  const c = Math.cos(rad)
  const s = Math.sin(rad)
  return [cx + dx * c - dy * s, cy + dx * s + dy * c]
}

/**
 * Computes periodic blink closure factor in [0, 1] (0 = open, 1 = fully closed)
 * that loops seamlessly across [0, loopDuration].
 */
function computeBlinkFactor(normPhase: number, enabled: boolean): number {
  if (!enabled) return 0
  // Single clean blink near 62% of the loop (approx 160-220ms feel)
  const center = 0.62
  const halfWidth = 0.045
  const dist = Math.abs(normPhase - center)
  if (dist >= halfWidth) return 0
  const u = 1 - dist / halfWidth
  // Smooth bell curve
  return Math.sin(u * Math.PI * 0.5) ** 2
}

/**
 * Evaluates deformed 2D vertex positions for a single layer at time `timeSec`
 * inside a seamless loop of `params.loopDuration` seconds.
 *
 * Strictly pure procedural 2D animation (breathing, hair/cloth wind waves,
 * head sway/nod, arm pendulum/3-point rig bend, optional eye blink).
 * No VTuber, webcam, or audio lip-sync logic.
 */
export function deformLayerMesh(
  layer: LayerItem,
  mesh: LayerMesh2D,
  outPositions: Float32Array,
  timeSec: number,
  params: MotionPhysicsParams,
  overrides: PartMotionOverrides,
  anchors: CharacterHierarchyAnchors,
  customBones: Record<string, LayerRigBone>,
  customPivots: Record<string, RigPoint>
): void {
  const duration = Math.max(1, params.loopDuration)
  const normPhase = ((timeSec % duration) + duration) % duration / duration
  const theta = normPhase * TAU

  const canvasScale = Math.max(layer.canvasHeight, 512) / 1024

  // 1. Base breathing cycle (shared by torso and inherited up the hierarchy)
  const breathStrength = (params.breathingAmount / 100) * 6.5 * canvasScale
  const breathWave = Math.sin(theta)
  const breathY = -breathWave * breathStrength
  const breathScaleX = 1 + breathWave * (params.breathingAmount / 100) * 0.012
  const breathScaleY = 1 + breathWave * (params.breathingAmount / 100) * 0.014

  // 2. Head sway / nod / tilt (respecting Part Overrides)
  let headAngle = 0
  let headShiftX = 0
  let headShiftY = breathY * 1.12
  const headAmt = params.headSwayAmount / 100

  if (overrides.head !== 'diam') {
    if (overrides.head === 'angguk') {
      headShiftY += Math.sin(theta) * 7.5 * headAmt * canvasScale
      headAngle = Math.sin(theta) * 0.025 * headAmt
    } else if (overrides.head === 'miring') {
      headAngle = Math.sin(theta) * 0.068 * headAmt
      headShiftX = Math.sin(theta) * 5.0 * headAmt * canvasScale
    } else {
      // 'auto' — natural breathing sway + subtle nod
      headAngle = Math.sin(theta - 0.35) * 0.032 * headAmt
      headShiftX = Math.sin(theta) * 3.2 * headAmt * canvasScale
      headShiftY += Math.cos(theta) * 2.2 * headAmt * canvasScale
    }
  }

  // 3. Wind & Hair/Cloth wave physics parameters
  let windIntensity = params.windIntensity / 100
  if (overrides.hair === 'diam') windIntensity = 0
  else if (overrides.hair === 'semilir') windIntensity = Math.max(0.25, windIntensity * 0.55)
  else if (overrides.hair === 'tertiup') windIntensity = Math.min(1.35, Math.max(0.85, windIntensity * 1.3))

  const windDir = params.windDirection / 100 // -1 .. +1
  const waveCycles = Math.max(1, Math.round(params.waveLoop))
  const turbulence = params.turbulence / 100
  const stiffnessFactor = 1.25 - (params.hairStiffness / 100) * 0.8 // 0.45 .. 1.25
  const flexFactor = 0.4 + (params.flexibility / 100) * 1.1 // 0.4 .. 1.5
  const dampingFactor = 1.15 - (params.damping / 100) * 0.65 // 0.5 .. 1.15
  const inertiaLag = (params.inertia / 100) * 1.15 // phase lag in radians

  // 4. Blink factor (optional, can be disabled via params or part override)
  const blinkEnabled = params.eyeBlinkEnabled && overrides.eyes !== 'diam'
  const blink = computeBlinkFactor(normPhase, blinkEnabled)

  // 5. Arm sway parameters
  let armAmt = params.armSwayAmount / 100
  if (overrides.arms === 'diam') armAmt = 0
  else if (overrides.arms === 'santai') armAmt = Math.max(0.3, armAmt * 0.65)
  else if (overrides.arms === 'lentur') armAmt = Math.min(1.5, Math.max(0.9, armAmt * 1.45))

  const customPivot = customPivots[layer.id]
  const headPivotX = customPivot?.x ?? anchors.centerX
  const headPivotY = customPivot?.y ?? anchors.neckY

  const isHeadChild =
    layer.group === 'head_face' ||
    layer.group === 'eye_white' ||
    layer.group === 'eye_iris' ||
    layer.group === 'eye_lash' ||
    layer.group === 'eye_brow' ||
    layer.canonicalTag === 'front hair' ||
    layer.canonicalTag === 'back hair' ||
    layer.canonicalTag === 'hair'

  const isHairOrCloth = layer.group === 'hair_cloth'
  const isArm = layer.group === 'arm'
  const armBone = isArm ? getEffectiveArmBone(layer, anchors.centerX, customBones) : null

  const rest = mesh.restPositions
  const local = mesh.localCoords
  const count = mesh.vertexCount
  const layerCenterX = layer.left + layer.width * 0.5
  const layerCenterY = layer.top + layer.height * 0.5

  for (let i = 0; i < count; i++) {
    const i2 = i * 2
    let x = rest[i2]
    let y = rest[i2 + 1]
    const lu = local[i2]
    const lv = local[i2 + 1]

    // --- BODY BREATHING ---
    if (layer.group === 'body') {
      const topWeight = Math.max(0, 1 - lv * 0.85)
      x = anchors.centerX + (x - anchors.centerX) * (1 + (breathScaleX - 1) * topWeight)
      y = anchors.hipY + (y - anchors.hipY) * (1 + (breathScaleY - 1) * topWeight) + breathY * topWeight
      // Subtle cloth sway on lower hem (e.g. bottomwear / skirt)
      if (layer.canonicalTag === 'bottomwear' && windIntensity > 0) {
        const hemWeight = lv * lv
        const sway =
          (windDir * 7 + Math.sin(theta * waveCycles - lv * 2.2) * 8) *
          windIntensity *
          flexFactor *
          hemWeight *
          canvasScale
        x += sway
      }
    }

    // --- ARM / HANDWEAR (Auto or Manual 3-Point Rig) ---
    if (isArm && armBone) {
      const shoulder = armBone.shoulder
      const elbow = armBone.elbow
      const wrist = armBone.wrist
      const sideSign = layer.side === 'left' || layerCenterX < anchors.centerX ? -1 : 1
      const armPhase = theta + (sideSign < 0 ? 0 : 0.45) - inertiaLag * 0.5

      const shoulderAngle = Math.sin(armPhase) * 0.055 * armAmt * (armBone.detachedShoulder ? 1.35 : 1)
      const elbowAngle = Math.sin(armPhase - 0.6) * 0.085 * armAmt

      // Compute projection along shoulder -> elbow -> wrist chain
      const seg1dx = elbow.x - shoulder.x
      const seg1dy = elbow.y - shoulder.y
      const seg1LenSq = Math.max(1, seg1dx * seg1dx + seg1dy * seg1dy)
      const tUpper = Math.max(0, Math.min(1, ((x - shoulder.x) * seg1dx + (y - shoulder.y) * seg1dy) / seg1LenSq))

      const seg2dx = wrist.x - elbow.x
      const seg2dy = wrist.y - elbow.y
      const seg2LenSq = Math.max(1, seg2dx * seg2dx + seg2dy * seg2dy)
      const tLower = Math.max(0, Math.min(1, ((x - elbow.x) * seg2dx + (y - elbow.y) * seg2dy) / seg2LenSq))

      // Smooth organic bend weighted by distance from shoulder
      const upperWeight = armBone.detachedShoulder ? 1 : Math.min(1, tUpper * 1.15)
      const [rx1, ry1] = rotateAround(x, y, shoulder.x, shoulder.y, shoulderAngle * sideSign * upperWeight)
      x = rx1
      y = ry1

      if (tLower > 0.02) {
        const [newElbowX, newElbowY] = rotateAround(
          elbow.x,
          elbow.y,
          shoulder.x,
          shoulder.y,
          shoulderAngle * sideSign
        )
        const [rx2, ry2] = rotateAround(x, y, newElbowX, newElbowY, elbowAngle * sideSign * tLower)
        x = rx2
        y = ry2
      }

      // Inherit subtle breathing lift at shoulder
      y += breathY * 0.9
    }

    // --- HEAD HIERARCHY ---
    if (isHeadChild) {
      const [hx, hy] = rotateAround(x, y, headPivotX, headPivotY, headAngle)
      x = hx + headShiftX
      y = hy + headShiftY
    }

    // --- EYE BLINK (vertical squash around eye centerline; irides clipped by WebGL stencil!) ---
    if (
      blink > 0.001 &&
      (layer.group === 'eye_white' || layer.group === 'eye_lash' || layer.group === 'eye_brow')
    ) {
      const eyeMidY = layerCenterY + headShiftY
      if (layer.group === 'eye_white') {
        const openScale = Math.max(0.05, 1 - blink * 0.94)
        y = eyeMidY + (y - eyeMidY) * openScale
      } else if (layer.group === 'eye_lash') {
        const lashDrop = blink * layer.height * 0.34
        y = eyeMidY + (y - eyeMidY) * (1 - blink * 0.55) + lashDrop
      } else if (layer.group === 'eye_brow') {
        y += blink * 3.5 * canvasScale
      }
    }

    // --- HAIR & CLOTH WIND PHYSICS ---
    if (isHairOrCloth && windIntensity > 0.001) {
      // Anchor root at top (lv = 0); tips at bottom (lv = 1) bend quadratically
      const isBackHair = layer.canonicalTag === 'back hair'
      const isFrontHair = layer.canonicalTag === 'front hair'
      const rootFactor = isFrontHair ? Math.max(0, (lv - 0.14) / 0.86) : Math.max(0, (lv - 0.06) / 0.94)
      const bendWeight = Math.pow(rootFactor, isBackHair ? 1.55 : 1.75)

      const spatialPhase = lv * (2.6 + (1 - params.hairStiffness / 100) * 2.2) + (lu - 0.5) * 1.4
      const primaryWave = Math.sin(theta * waveCycles - spatialPhase - inertiaLag)
      const gustWave = Math.sin(theta * (waveCycles + 1) - spatialPhase * 1.65 + lu * 2.3) * turbulence * 0.55

      const baseAmp = (isBackHair ? 26 : isFrontHair ? 15 : 22) * canvasScale
      const steadyPush = windDir * baseAmp * 0.55 * windIntensity * bendWeight * stiffnessFactor
      const oscPush = (primaryWave + gustWave) * baseAmp * 0.65 * windIntensity * bendWeight * flexFactor * dampingFactor

      let dx = steadyPush + oscPush
      let dy = -Math.abs(dx) * 0.14 * bendWeight + Math.cos(theta * waveCycles - spatialPhase) * 2.4 * windIntensity * bendWeight * canvasScale

      // Toggle: "Batasi rambut di tepi wajah" — prevent front hair side-locks from crossing over eyes/face
      if (params.clampHairAtFaceEdge && isFrontHair) {
        const inFaceBand = y > anchors.headCenterY - 90 * canvasScale && y < anchors.neckY + 40 * canvasScale
        if (inFaceBand) {
          if (rest[i2] < anchors.centerX && x + dx > anchors.faceLeft) {
            dx = Math.min(dx, Math.max(0, anchors.faceLeft - x) * 0.35)
          } else if (rest[i2] >= anchors.centerX && x + dx < anchors.faceRight) {
            dx = Math.max(dx, Math.min(0, anchors.faceRight - x) * 0.35)
          }
        }
      }

      x += dx
      y += dy

      // Neckwear / tail / wings aren't head children, so inherit subtle body breathing
      if (!isHeadChild) {
        y += breathY * 0.85
      }
    }

    if (layer.group === 'other') {
      y += breathY * 0.5
    }

    outPositions[i2] = x
    outPositions[i2 + 1] = y
  }
}
