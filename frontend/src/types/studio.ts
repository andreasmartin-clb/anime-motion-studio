export type MotionGroup =
  | 'hair_cloth'
  | 'head_face'
  | 'eye_white'
  | 'eye_iris'
  | 'eye_lash'
  | 'eye_brow'
  | 'body'
  | 'arm'
  | 'other'

export type SideTag = 'center' | 'left' | 'right'

export interface LayerItem {
  id: string
  name: string
  canonicalTag: string
  group: MotionGroup
  side: SideTag
  zIndex: number
  left: number
  top: number
  width: number
  height: number
  canvasWidth: number
  canvasHeight: number
  opacity: number
  visible: boolean
  selected: boolean
  canvas: HTMLCanvasElement
  thumbnailUrl: string
}

export type ZipExportMode = 'original' | 'trimmed'

export interface ZipManifestLayer {
  file: string
  name: string
  canonicalTag: string
  group: MotionGroup
  side: SideTag
  zIndex: number
  left: number
  top: number
  width: number
  height: number
  opacity: number
  visible: boolean
}

export interface ZipManifest {
  version: 1
  projectName: string
  canvasWidth: number
  canvasHeight: number
  exportMode: ZipExportMode
  createdAt: string
  layers: ZipManifestLayer[]
}

export interface ProjectDocument {
  id: string
  name: string
  sourceType: 'psd' | 'zip' | 'ai-job' | 'demo'
  canvasWidth: number
  canvasHeight: number
  layers: LayerItem[]
}

export type AppView = 'upload' | 'inspector' | 'motion'

export interface SplitJobInfo {
  id: string
  status: 'queued' | 'processing' | 'done' | 'failed'
  provider: 'colab' | 'hf'
  queuePosition?: number
  resolution: number
  seed: number
  splitLr: boolean
  errorMessage?: string | null
  createdAt: string
  updatedAt: string
}

export interface BackendStatus {
  colabOnline: boolean
  activeMode: 'colab' | 'hf-fallback'
  lastHeartbeat: string | null
  queuedCount: number
  processingCount: number
  ffmpegAvailable: boolean
}

/* Phase 4 & 5 Motion / Rig types */
export type MotionPresetId = 'santai' | 'angin' | 'kuat' | 'tenang'
export type MotionControlMode = 'auto' | 'part' | 'manual'
export type MotionSubTab = 'gerak' | 'layer' | 'rig' | 'video'
export type CanvasBackgroundMode = 'transparent' | 'greenscreen' | 'solid'

export interface MotionPhysicsParams {
  preset: MotionPresetId
  loopDuration: number // seconds (3..10)
  windIntensity: number // 0..100
  windDirection: number // -100..100 (left to right)
  waveLoop: number // 1..4 cycles per loop
  turbulence: number // 0..100
  hairStiffness: number // 0..100
  flexibility: number // 0..100
  damping: number // 0..100
  inertia: number // 0..100
  clampHairAtFaceEdge: boolean
  breathingAmount: number // 0..100
  headSwayAmount: number // 0..100
  armSwayAmount: number // 0..100
  eyeBlinkEnabled: boolean
}

export type HairOverride = 'auto' | 'semilir' | 'tertiup' | 'diam'
export type HeadOverride = 'auto' | 'angguk' | 'miring' | 'diam'
export type EyeOverride = 'kedip' | 'diam'
export type ArmOverride = 'auto' | 'santai' | 'lentur' | 'diam'

export interface PartMotionOverrides {
  hair: HairOverride
  head: HeadOverride
  eyes: EyeOverride
  arms: ArmOverride
}

export interface RigPoint {
  x: number // canvas pixels
  y: number // canvas pixels
}

export interface LayerRigBone {
  layerId: string
  shoulder: RigPoint
  elbow: RigPoint
  wrist: RigPoint
  detachedShoulder?: boolean
}

export interface RigOverlayOptions {
  showBone: boolean
  showMesh: boolean
  showPivot: boolean
  showBounds: boolean
}

export interface RigExportFile {
  version: 1
  projectName: string
  canvasWidth: number
  canvasHeight: number
  bones: Record<string, LayerRigBone>
  pivots: Record<string, RigPoint>
}
