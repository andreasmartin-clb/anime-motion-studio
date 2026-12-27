import { create } from 'zustand'
import type {
  AppView,
  BackendStatus,
  CanvasBackgroundMode,
  LayerRigBone,
  MotionControlMode,
  MotionPhysicsParams,
  MotionPresetId,
  MotionSubTab,
  PartMotionOverrides,
  ProjectDocument,
  RigOverlayOptions,
  RigPoint,
  SplitJobInfo,
  ZipExportMode,
} from '../types/studio'

export const MOTION_PRESETS: Record<MotionPresetId, MotionPhysicsParams> = {
  santai: {
    preset: 'santai',
    loopDuration: 5,
    windIntensity: 32,
    windDirection: 28,
    waveLoop: 2,
    turbulence: 22,
    hairStiffness: 42,
    flexibility: 58,
    damping: 48,
    inertia: 45,
    clampHairAtFaceEdge: true,
    breathingAmount: 42,
    headSwayAmount: 36,
    armSwayAmount: 35,
    eyeBlinkEnabled: true,
  },
  angin: {
    preset: 'angin',
    loopDuration: 4,
    windIntensity: 68,
    windDirection: 65,
    waveLoop: 2,
    turbulence: 44,
    hairStiffness: 28,
    flexibility: 78,
    damping: 34,
    inertia: 62,
    clampHairAtFaceEdge: true,
    breathingAmount: 46,
    headSwayAmount: 48,
    armSwayAmount: 44,
    eyeBlinkEnabled: true,
  },
  kuat: {
    preset: 'kuat',
    loopDuration: 3,
    windIntensity: 92,
    windDirection: 84,
    waveLoop: 3,
    turbulence: 72,
    hairStiffness: 18,
    flexibility: 90,
    damping: 22,
    inertia: 78,
    clampHairAtFaceEdge: true,
    breathingAmount: 55,
    headSwayAmount: 60,
    armSwayAmount: 62,
    eyeBlinkEnabled: true,
  },
  tenang: {
    preset: 'tenang',
    loopDuration: 6,
    windIntensity: 14,
    windDirection: 12,
    waveLoop: 1,
    turbulence: 10,
    hairStiffness: 65,
    flexibility: 35,
    damping: 68,
    inertia: 28,
    clampHairAtFaceEdge: true,
    breathingAmount: 28,
    headSwayAmount: 18,
    armSwayAmount: 16,
    eyeBlinkEnabled: true,
  },
}

const DEFAULT_PART_OVERRIDES: PartMotionOverrides = {
  hair: 'auto',
  head: 'auto',
  eyes: 'kedip',
  arms: 'auto',
}

interface UndoSnapshot {
  motionParams: MotionPhysicsParams
  partOverrides: PartMotionOverrides
}

interface StudioState {
  activeView: AppView
  project: ProjectDocument | null
  zipExportMode: ZipExportMode
  layerSearch: string

  // Phase 2 backend/job state
  backendStatus: BackendStatus | null
  activeJob: SplitJobInfo | null

  // Phase 4 motion state
  motionSubTab: MotionSubTab
  motionControlMode: MotionControlMode
  motionParams: MotionPhysicsParams
  partOverrides: PartMotionOverrides
  isPlaying: boolean
  timelineTime: number
  backgroundMode: CanvasBackgroundMode
  solidBgColor: string
  undoStack: UndoSnapshot[]
  redoStack: UndoSnapshot[]

  // Phase 5 manual rig state
  rigOverlays: RigOverlayOptions
  rigBones: Record<string, LayerRigBone>
  rigPivots: Record<string, RigPoint>
  selectedRigLayerId: string | null
  rigWizardStep: 'idle' | 'shoulder' | 'elbow' | 'wrist'
  rigDraftPoints: Partial<Pick<LayerRigBone, 'shoulder' | 'elbow' | 'wrist'>>

  // Actions
  setActiveView: (view: AppView) => void
  setProject: (project: ProjectDocument | null, nextView?: AppView) => void
  toggleLayerVisible: (layerId: string) => void
  toggleLayerSelected: (layerId: string) => void
  selectAllLayers: (selected: boolean) => void
  setAllLayersVisible: (visible: boolean) => void
  setZipExportMode: (mode: ZipExportMode) => void
  setLayerSearch: (query: string) => void

  setBackendStatus: (status: BackendStatus | null) => void
  setActiveJob: (job: SplitJobInfo | null) => void

  setMotionSubTab: (tab: MotionSubTab) => void
  setMotionControlMode: (mode: MotionControlMode) => void
  applyMotionPreset: (preset: MotionPresetId) => void
  updateMotionParams: (patch: Partial<MotionPhysicsParams>) => void
  updatePartOverrides: (patch: Partial<PartMotionOverrides>) => void
  undoMotion: () => void
  redoMotion: () => void
  setIsPlaying: (playing: boolean) => void
  setTimelineTime: (t: number) => void
  setBackgroundMode: (mode: CanvasBackgroundMode) => void
  setSolidBgColor: (color: string) => void

  setRigOverlays: (patch: Partial<RigOverlayOptions>) => void
  setSelectedRigLayerId: (layerId: string | null) => void
  startRigWizard: (layerId: string) => void
  cancelRigWizard: () => void
  pushRigWizardPoint: (pt: RigPoint) => void
  setLayerRigBone: (layerId: string, bone: LayerRigBone) => void
  removeLayerRigBone: (layerId: string) => void
  toggleDetachShoulder: (layerId: string) => void
  setLayerPivot: (layerId: string, pt: RigPoint) => void
  loadRigConfig: (bones: Record<string, LayerRigBone>, pivots: Record<string, RigPoint>) => void
}

const MAX_HISTORY = 30

export const useStudioStore = create<StudioState>((set, get) => ({
  activeView: 'upload',
  project: null,
  zipExportMode: 'original',
  layerSearch: '',

  backendStatus: null,
  activeJob: null,

  motionSubTab: 'gerak',
  motionControlMode: 'auto',
  motionParams: { ...MOTION_PRESETS.santai },
  partOverrides: { ...DEFAULT_PART_OVERRIDES },
  isPlaying: true,
  timelineTime: 0,
  backgroundMode: 'transparent',
  solidBgColor: '#181A1F',
  undoStack: [],
  redoStack: [],

  rigOverlays: {
    showBone: true,
    showMesh: false,
    showPivot: true,
    showBounds: false,
  },
  rigBones: {},
  rigPivots: {},
  selectedRigLayerId: null,
  rigWizardStep: 'idle',
  rigDraftPoints: {},

  setActiveView: (view) => set({ activeView: view }),

  setProject: (project, nextView) =>
    set((state) => {
      const firstArm = project?.layers.find((l) => l.group === 'arm') ?? project?.layers[0] ?? null
      return {
        project,
        activeView: nextView ?? (project ? 'inspector' : state.activeView),
        layerSearch: '',
        timelineTime: 0,
        rigBones: {},
        rigPivots: {},
        selectedRigLayerId: firstArm?.id ?? null,
        rigWizardStep: 'idle',
        rigDraftPoints: {},
      }
    }),

  toggleLayerVisible: (layerId) =>
    set((state) => {
      if (!state.project) return state
      return {
        project: {
          ...state.project,
          layers: state.project.layers.map((l) =>
            l.id === layerId ? { ...l, visible: !l.visible } : l
          ),
        },
      }
    }),

  toggleLayerSelected: (layerId) =>
    set((state) => {
      if (!state.project) return state
      return {
        project: {
          ...state.project,
          layers: state.project.layers.map((l) =>
            l.id === layerId ? { ...l, selected: !l.selected } : l
          ),
        },
      }
    }),

  selectAllLayers: (selected) =>
    set((state) => {
      if (!state.project) return state
      return {
        project: {
          ...state.project,
          layers: state.project.layers.map((l) => ({ ...l, selected })),
        },
      }
    }),

  setAllLayersVisible: (visible) =>
    set((state) => {
      if (!state.project) return state
      return {
        project: {
          ...state.project,
          layers: state.project.layers.map((l) => ({ ...l, visible })),
        },
      }
    }),

  setZipExportMode: (mode) => set({ zipExportMode: mode }),
  setLayerSearch: (query) => set({ layerSearch: query }),

  setBackendStatus: (status) => set({ backendStatus: status }),
  setActiveJob: (job) => set({ activeJob: job }),

  setMotionSubTab: (tab) => set({ motionSubTab: tab }),
  setMotionControlMode: (mode) =>
    set({
      motionControlMode: mode,
      motionSubTab: mode === 'manual' ? 'rig' : 'gerak',
    }),

  applyMotionPreset: (preset) =>
    set((state) => ({
      undoStack: [
        ...state.undoStack.slice(-(MAX_HISTORY - 1)),
        { motionParams: state.motionParams, partOverrides: state.partOverrides },
      ],
      redoStack: [],
      motionParams: { ...MOTION_PRESETS[preset] },
    })),

  updateMotionParams: (patch) =>
    set((state) => ({
      undoStack: [
        ...state.undoStack.slice(-(MAX_HISTORY - 1)),
        { motionParams: state.motionParams, partOverrides: state.partOverrides },
      ],
      redoStack: [],
      motionParams: { ...state.motionParams, ...patch },
    })),

  updatePartOverrides: (patch) =>
    set((state) => ({
      undoStack: [
        ...state.undoStack.slice(-(MAX_HISTORY - 1)),
        { motionParams: state.motionParams, partOverrides: state.partOverrides },
      ],
      redoStack: [],
      partOverrides: { ...state.partOverrides, ...patch },
    })),

  undoMotion: () =>
    set((state) => {
      if (state.undoStack.length === 0) return state
      const prev = state.undoStack[state.undoStack.length - 1]
      return {
        undoStack: state.undoStack.slice(0, -1),
        redoStack: [
          ...state.redoStack.slice(-(MAX_HISTORY - 1)),
          { motionParams: state.motionParams, partOverrides: state.partOverrides },
        ],
        motionParams: prev.motionParams,
        partOverrides: prev.partOverrides,
      }
    }),

  redoMotion: () =>
    set((state) => {
      if (state.redoStack.length === 0) return state
      const next = state.redoStack[state.redoStack.length - 1]
      return {
        redoStack: state.redoStack.slice(0, -1),
        undoStack: [
          ...state.undoStack.slice(-(MAX_HISTORY - 1)),
          { motionParams: state.motionParams, partOverrides: state.partOverrides },
        ],
        motionParams: next.motionParams,
        partOverrides: next.partOverrides,
      }
    }),

  setIsPlaying: (playing) => set({ isPlaying: playing }),
  setTimelineTime: (t) => set({ timelineTime: t }),
  setBackgroundMode: (mode) => set({ backgroundMode: mode }),
  setSolidBgColor: (color) => set({ solidBgColor: color }),

  setRigOverlays: (patch) =>
    set((state) => ({ rigOverlays: { ...state.rigOverlays, ...patch } })),

  setSelectedRigLayerId: (layerId) =>
    set({ selectedRigLayerId: layerId, rigWizardStep: 'idle', rigDraftPoints: {} }),

  startRigWizard: (layerId) =>
    set({
      selectedRigLayerId: layerId,
      rigWizardStep: 'shoulder',
      rigDraftPoints: {},
      rigOverlays: { ...get().rigOverlays, showBone: true, showPivot: true },
    }),

  cancelRigWizard: () => set({ rigWizardStep: 'idle', rigDraftPoints: {} }),

  pushRigWizardPoint: (pt) =>
    set((state) => {
      if (!state.selectedRigLayerId) return state
      if (state.rigWizardStep === 'shoulder') {
        return {
          rigWizardStep: 'elbow',
          rigDraftPoints: { shoulder: pt },
        }
      }
      if (state.rigWizardStep === 'elbow') {
        return {
          rigWizardStep: 'wrist',
          rigDraftPoints: { ...state.rigDraftPoints, elbow: pt },
        }
      }
      if (state.rigWizardStep === 'wrist' && state.rigDraftPoints.shoulder && state.rigDraftPoints.elbow) {
        const bone: LayerRigBone = {
          layerId: state.selectedRigLayerId,
          shoulder: state.rigDraftPoints.shoulder,
          elbow: state.rigDraftPoints.elbow,
          wrist: pt,
          detachedShoulder: false,
        }
        return {
          rigWizardStep: 'idle',
          rigDraftPoints: {},
          rigBones: {
            ...state.rigBones,
            [state.selectedRigLayerId]: bone,
          },
          rigPivots: {
            ...state.rigPivots,
            [state.selectedRigLayerId]: bone.shoulder,
          },
        }
      }
      return state
    }),

  setLayerRigBone: (layerId, bone) =>
    set((state) => ({
      rigBones: { ...state.rigBones, [layerId]: bone },
      rigPivots: { ...state.rigPivots, [layerId]: bone.shoulder },
    })),

  removeLayerRigBone: (layerId) =>
    set((state) => {
      const nextBones = { ...state.rigBones }
      delete nextBones[layerId]
      return { rigBones: nextBones }
    }),

  toggleDetachShoulder: (layerId) =>
    set((state) => {
      const existing = state.rigBones[layerId]
      if (!existing) return state
      return {
        rigBones: {
          ...state.rigBones,
          [layerId]: {
            ...existing,
            detachedShoulder: !existing.detachedShoulder,
          },
        },
      }
    }),

  setLayerPivot: (layerId, pt) =>
    set((state) => ({
      rigPivots: { ...state.rigPivots, [layerId]: pt },
    })),

  loadRigConfig: (bones, pivots) =>
    set({ rigBones: bones, rigPivots: pivots, rigWizardStep: 'idle', rigDraftPoints: {} }),
}))
