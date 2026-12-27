import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import {
  Bone,
  Download,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  Layers,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  SkipBack,
  Sliders,
  Undo2,
  Unlink2,
  Upload,
  Wand2,
  Wind,
} from 'lucide-react'
import { inferCharacterAnchors, MOTION_GROUP_LABELS } from '../../engine/layerMapper'
import { deformLayerMesh } from '../../engine/physics'
import { parseRigConfigJson, serializeRigConfig } from '../../engine/rigAssistant'
import { WebGL2DMotionRenderer } from '../../engine/webglRenderer'
import { triggerBlobDownload } from '../../engine/zipPacker'
import { useStudioStore } from '../../store/useStudioStore'
import type {
  ArmOverride,
  EyeOverride,
  HairOverride,
  HeadOverride,
  MotionPresetId,
  MotionSubTab,
} from '../../types/studio'
import { VideoExportPanel } from '../export/VideoExportPanel'
import { RigOverlayCanvas } from './RigOverlayCanvas'
import { StudioSlider } from './StudioSlider'

const PRESET_CARDS: Array<{ id: MotionPresetId; label: string; desc: string }> = [
  { id: 'santai', label: 'Santai', desc: 'Angin lembut + napas natural' },
  { id: 'angin', label: 'Angin', desc: 'Gelombang rambut terasa hidup' },
  { id: 'kuat', label: 'Kuat', desc: 'Hembusan kencang & dinamis' },
  { id: 'tenang', label: 'Tenang', desc: 'Gerak mikro sangat halus' },
]

export function MotionStudio() {
  const {
    project,
    setActiveView,
    motionSubTab,
    motionControlMode,
    motionParams,
    partOverrides,
    isPlaying,
    timelineTime,
    backgroundMode,
    solidBgColor,
    undoStack,
    redoStack,
    rigOverlays,
    rigBones,
    rigPivots,
    selectedRigLayerId,
    rigWizardStep,
    setMotionSubTab,
    setMotionControlMode,
    applyMotionPreset,
    updateMotionParams,
    updatePartOverrides,
    undoMotion,
    redoMotion,
    setIsPlaying,
    setTimelineTime,
    setBackgroundMode,
    setSolidBgColor,
    toggleLayerVisible,
    setRigOverlays,
    setSelectedRigLayerId,
    startRigWizard,
    cancelRigWizard,
    removeLayerRigBone,
    toggleDetachShoulder,
    loadRigConfig,
  } = useStudioStore()

  const webglCanvasRef = useRef<HTMLCanvasElement>(null)
  const rendererRef = useRef<WebGL2DMotionRenderer | null>(null)
  const timeRef = useRef<number>(timelineTime)
  const rigFileInputRef = useRef<HTMLInputElement>(null)

  const [webglError, setWebglError] = useState<string | null>(null)
  const [fpsDisplay, setFpsDisplay] = useState<number>(60)
  const [rigNotice, setRigNotice] = useState<string | null>(null)

  const anchors = useMemo(() => {
    if (!project) return null
    return inferCharacterAnchors(project.layers, project.canvasWidth, project.canvasHeight)
  }, [project])

  // Sync manual scrubber jumps into ref
  useEffect(() => {
    timeRef.current = timelineTime
  }, [timelineTime])

  // Initialize / reload WebGL renderer cleanly whenever project changes
  useEffect(() => {
    if (!project || !webglCanvasRef.current) return
    const canvas = webglCanvasRef.current
    canvas.width = project.canvasWidth
    canvas.height = project.canvasHeight

    let renderer: WebGL2DMotionRenderer | null = null
    try {
      renderer = new WebGL2DMotionRenderer(canvas)
      renderer.loadProject(project)
      rendererRef.current = renderer
      setWebglError(null)
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'Gagal menginisialisasi WebGL2.')
      return
    }

    return () => {
      renderer?.dispose()
      rendererRef.current = null
    }
  }, [project?.id])

  // 60 FPS requestAnimationFrame loop (reads live Zustand state without triggering React re-renders)
  useEffect(() => {
    if (!project || !anchors) return
    let rafId = 0
    let lastTs = performance.now()
    let frameCount = 0
    let fpsWindowStart = lastTs
    let lastUiSync = lastTs

    const tick = (now: number) => {
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000))
      lastTs = now

      const state = useStudioStore.getState()
      const duration = Math.max(1, state.motionParams.loopDuration)
      if (state.isPlaying) {
        timeRef.current = (timeRef.current + dt) % duration
        if (now - lastUiSync > 90) {
          lastUiSync = now
          setTimelineTime(Number(timeRef.current.toFixed(2)))
        }
      }

      const renderer = rendererRef.current
      if (renderer && state.project) {
        const visMap = new Map<string, boolean>()
        for (const l of state.project.layers) visMap.set(l.id, l.visible)

        renderer.render({
          visibilityMap: visMap,
          backgroundMode: state.backgroundMode,
          solidBgColor: state.solidBgColor,
          showMeshOverlay: state.motionSubTab === 'rig' && state.rigOverlays.showMesh,
          selectedLayerId: state.selectedRigLayerId,
          deformPart: (layer, mesh, outPositions) => {
            deformLayerMesh(
              layer,
              mesh,
              outPositions,
              timeRef.current,
              state.motionParams,
              state.partOverrides,
              anchors,
              state.rigBones,
              state.rigPivots
            )
          },
        })
      }

      frameCount++
      if (now - fpsWindowStart >= 800) {
        setFpsDisplay(Math.round((frameCount * 1000) / (now - fpsWindowStart)))
        frameCount = 0
        fpsWindowStart = now
      }

      rafId = requestAnimationFrame(tick)
    }

    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [project?.id, anchors, setTimelineTime])

  if (!project) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-4 text-center">
        <FolderOpen className="mb-3 h-10 w-10 text-zinc-500" />
        <h2 className="text-lg font-semibold text-white">Belum ada karakter dimuat</h2>
        <p className="mt-1 text-sm text-[#9BA1AE]">
          Buka file .psd / .zip atau muat Karakter Demo untuk langsung menganimasikan di WebGL 60 FPS.
        </p>
        <button
          type="button"
          onClick={() => setActiveView('upload')}
          className="mt-4 min-h-[44px] rounded-xl bg-[#F95738] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#FF6B4E]"
        >
          Ke Halaman Upload
        </button>
      </div>
    )
  }

  const handleResetToStart = () => {
    timeRef.current = 0
    setTimelineTime(0)
  }

  const handleSaveRigJson = () => {
    const json = serializeRigConfig(project, rigBones, rigPivots)
    const blob = new Blob([json], { type: 'application/json' })
    const safe = project.name.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase() || 'character'
    triggerBlobDownload(blob, `${safe}.rig.json`)
    setRigNotice(`Pengaturan rig disimpan sebagai ${safe}.rig.json.`)
  }

  const handleLoadRigJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const text = await file.text()
      const parsed = parseRigConfigJson(text, project)
      loadRigConfig(parsed.bones, parsed.pivots)
      setRigNotice(`Berhasil memuat rig dari "${file.name}".`)
    } catch (err) {
      setRigNotice(err instanceof Error ? err.message : 'Gagal membaca file .rig.json.')
    }
  }

  const armLayers = project.layers.filter((l) => l.group === 'arm')
  const selectedRigLayer =
    project.layers.find((l) => l.id === selectedRigLayerId) ?? armLayers[0] ?? project.layers[0]

  const subTabs: Array<{ id: MotionSubTab; label: string; icon: typeof Wind }> = [
    { id: 'gerak', label: 'Gerak', icon: Wind },
    { id: 'layer', label: 'Layer', icon: Layers },
    { id: 'rig', label: 'Rig', icon: Bone },
    { id: 'video', label: 'Video', icon: Film },
  ]

  return (
    <div className="mx-auto flex h-[calc(100dvh-7.5rem)] w-full max-w-7xl flex-col gap-3 px-3 pb-2 pt-3 lg:h-[calc(100dvh-4.25rem)] lg:flex-row lg:gap-4 lg:px-5 lg:py-4">
      {/* Left / Top: Live WebGL 2D Motion Viewport + Playback Bar */}
      <section className="flex min-h-[45%] flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#181A1F] lg:min-h-0">
        {/* Top viewport status bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 px-3 py-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-md bg-emerald-500/12 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
              {fpsDisplay} FPS
            </span>
            <span className="hidden text-xs text-[#9BA1AE] sm:inline">
              WebGL2 • {project.layers.filter((l) => l.visible).length}/{project.layers.length} layer
            </span>
          </div>

          {/* Background switcher */}
          <div className="flex items-center gap-1.5 text-xs">
            <span className="hidden text-[#9BA1AE] sm:inline">Latar:</span>
            <button
              type="button"
              id="btn-bg-transparent"
              onClick={() => setBackgroundMode('transparent')}
              className={`h-8 rounded-lg border px-2 text-[11px] font-medium ${
                backgroundMode === 'transparent'
                  ? 'border-[#F95738] bg-[#F95738]/15 text-white'
                  : 'border-white/10 bg-[#21242B] text-zinc-300'
              }`}
            >
              Transparan
            </button>
            <button
              type="button"
              id="btn-bg-greenscreen"
              onClick={() => setBackgroundMode('greenscreen')}
              className={`h-8 rounded-lg border px-2 text-[11px] font-medium ${
                backgroundMode === 'greenscreen'
                  ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                  : 'border-white/10 bg-[#21242B] text-zinc-300'
              }`}
            >
              Green
            </button>
            <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-lg border border-white/10 bg-[#21242B] px-2 text-[11px] text-zinc-300">
              <span>Solid</span>
              <input
                type="color"
                aria-label="Pilih warna latar solid"
                value={solidBgColor}
                onChange={(e) => {
                  setSolidBgColor(e.target.value)
                  setBackgroundMode('solid')
                }}
                className="h-4 w-4 cursor-pointer rounded border-0 bg-transparent p-0"
              />
            </label>
          </div>
        </div>

        {/* Rig Wizard guidance banner */}
        {motionSubTab === 'rig' && rigWizardStep !== 'idle' && (
          <div
            role="status"
            aria-live="polite"
            className="flex items-center justify-between gap-2 border-b border-[#F95738]/30 bg-[#F95738]/15 px-3 py-2 text-xs text-orange-100"
          >
            <span>
              <strong>Asisten Rig ({selectedRigLayer?.name}):</strong> Tap titik{' '}
              <strong className="underline">
                {rigWizardStep === 'shoulder'
                  ? '1/3 Bahu'
                  : rigWizardStep === 'elbow'
                    ? '2/3 Siku'
                    : '3/3 Pergelangan Tangan'}
              </strong>{' '}
              pada gambar.
            </span>
            <button
              type="button"
              onClick={cancelRigWizard}
              className="rounded-md bg-black/30 px-2 py-1 text-[11px] font-semibold text-white hover:bg-black/50"
            >
              Batal
            </button>
          </div>
        )}

        {/* Viewport canvas container */}
        <div className="relative flex flex-1 items-center justify-center overflow-hidden bg-[#121418] p-2 sm:p-4">
          {webglError ? (
            <p className="text-sm text-red-300">{webglError}</p>
          ) : (
            <div
              className={`relative max-h-full max-w-full overflow-hidden rounded-xl shadow-2xl ring-1 ring-white/12 ${
                backgroundMode === 'transparent' ? 'checkerboard-bg' : ''
              }`}
              style={{
                aspectRatio: `${project.canvasWidth} / ${project.canvasHeight}`,
                height: '100%',
                maxWidth: '100%',
              }}
            >
              <canvas
                ref={webglCanvasRef}
                id="webgl-motion-canvas"
                className="block h-full w-full"
              />
              <RigOverlayCanvas />
            </div>
          )}
        </div>

        {/* Playback bar */}
        <div className="flex items-center gap-2.5 border-t border-white/8 bg-[#14161B] px-3 py-2">
          <button
            type="button"
            id="btn-motion-play-pause"
            aria-label={isPlaying ? 'Jeda animasi' : 'Putar animasi'}
            onClick={() => setIsPlaying(!isPlaying)}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#F95738] text-white hover:bg-[#FF6B4E]"
          >
            {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 fill-current" />}
          </button>

          <button
            type="button"
            id="btn-motion-reset"
            aria-label="Ke awal loop"
            onClick={handleResetToStart}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#21242B] text-zinc-200 hover:bg-[#2A2E37]"
          >
            <SkipBack className="h-4 w-4" />
          </button>

          <div className="flex flex-1 items-center gap-2">
            <input
              type="range"
              aria-label="Timeline scrubber animasi"
              min={0}
              max={motionParams.loopDuration}
              step={0.05}
              value={Math.min(timelineTime, motionParams.loopDuration)}
              onChange={(e) => {
                const v = Number(e.target.value)
                setIsPlaying(false)
                timeRef.current = v
                setTimelineTime(v)
              }}
              style={
                {
                  '--attr-min': '0',
                  '--attr-max': String(motionParams.loopDuration),
                  '--control-value': String(Math.min(timelineTime, motionParams.loopDuration)),
                } as React.CSSProperties
              }
              className="studio-slider"
            />
            <span className="shrink-0 font-mono text-[11px] text-[#9BA1AE]">
              {timelineTime.toFixed(1)}s / {motionParams.loopDuration}s
            </span>
          </div>
        </div>
      </section>

      {/* Right / Bottom: Control Deck (Gerak | Layer | Rig | Video) */}
      <aside className="flex min-h-[48%] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#181A1F] lg:min-h-0 lg:w-[400px] lg:shrink-0">
        {/* Top Mode Switch: Otomatis | Per Bagian | Manual */}
        <div className="border-b border-white/8 p-2.5">
          <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#111214] p-1">
            {(
              [
                { id: 'auto', label: 'Otomatis' },
                { id: 'part', label: 'Per Bagian' },
                { id: 'manual', label: 'Manual' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                id={`btn-mode-${m.id}`}
                onClick={() => setMotionControlMode(m.id)}
                className={`min-h-[36px] rounded-lg text-xs font-semibold transition ${
                  motionControlMode === m.id
                    ? 'bg-[#F95738] text-white'
                    : 'text-[#9BA1AE] hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        {/* Scrollable Active Panel Body */}
        <div className="studio-scroll flex-1 overflow-y-auto p-3.5">
          {/* TAB 1: GERAK (Otomatis or Per Bagian) */}
          {motionSubTab === 'gerak' && motionControlMode !== 'part' && (
            <div className="space-y-4">
              {/* 4 Instant Presets */}
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-200">Preset Gerak Instan</span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Undo perubahan gerak"
                      disabled={undoStack.length === 0}
                      onClick={undoMotion}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#21242B] text-zinc-200 disabled:opacity-35"
                    >
                      <Undo2 className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label="Redo perubahan gerak"
                      disabled={redoStack.length === 0}
                      onClick={redoMotion}
                      className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#21242B] text-zinc-200 disabled:opacity-35"
                    >
                      <Redo2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {PRESET_CARDS.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      id={`btn-preset-${p.id}`}
                      onClick={() => applyMotionPreset(p.id)}
                      className={`rounded-xl border p-2.5 text-left transition ${
                        motionParams.preset === p.id
                          ? 'border-[#F95738] bg-[#F95738]/15 text-white'
                          : 'border-white/8 bg-[#14161B] text-zinc-300 hover:border-white/20'
                      }`}
                    >
                      <span className="block text-xs font-semibold">{p.label}</span>
                      <span className="mt-0.5 block text-[10px] text-[#9BA1AE]">{p.desc}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Wind & Hair Physics Sliders */}
              <div className="space-y-2.5 rounded-2xl border border-white/8 bg-[#14161B] p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Wind className="h-3.5 w-3.5 text-[#2EC4B6]" />
                  <span>Fisika Angin &amp; Rambut / Kain</span>
                </div>

                <StudioSlider
                  label="Intensitas Angin"
                  value={motionParams.windIntensity}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => updateMotionParams({ windIntensity: v })}
                />
                <StudioSlider
                  label="Arah Angin"
                  value={motionParams.windDirection}
                  min={-100}
                  max={100}
                  onChange={(v) => updateMotionParams({ windDirection: v })}
                />
                <StudioSlider
                  label="Gelombang Loop"
                  value={motionParams.waveLoop}
                  min={1}
                  max={4}
                  unit="x"
                  onChange={(v) => updateMotionParams({ waveLoop: v })}
                />
                <StudioSlider
                  label="Turbulensi"
                  value={motionParams.turbulence}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => updateMotionParams({ turbulence: v })}
                />
                <StudioSlider
                  label="Kekakuan Rambut"
                  value={motionParams.hairStiffness}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => updateMotionParams({ hairStiffness: v })}
                />
                <StudioSlider
                  label="Kelenturan"
                  value={motionParams.flexibility}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => updateMotionParams({ flexibility: v })}
                />
                <StudioSlider
                  label="Redaman (Damping)"
                  value={motionParams.damping}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => updateMotionParams({ damping: v })}
                />
                <StudioSlider
                  label="Inersia"
                  value={motionParams.inertia}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => updateMotionParams({ inertia: v })}
                />

                <label className="flex cursor-pointer items-center justify-between gap-2 pt-1 text-xs text-zinc-200">
                  <span>Batasi rambut di tepi wajah</span>
                  <input
                    type="checkbox"
                    checked={motionParams.clampHairAtFaceEdge}
                    onChange={(e) => updateMotionParams({ clampHairAtFaceEdge: e.target.checked })}
                    className="h-4 w-4 accent-[#F95738]"
                  />
                </label>
              </div>

              {/* Body, Head, Arms, Eyes */}
              <div className="space-y-2.5 rounded-2xl border border-white/8 bg-[#14161B] p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                  <Sliders className="h-3.5 w-3.5 text-[#F95738]" />
                  <span>Tubuh, Kepala, Lengan &amp; Mata</span>
                </div>
                <StudioSlider
                  label="Napas Tubuh (Breathing)"
                  value={motionParams.breathingAmount}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => updateMotionParams({ breathingAmount: v })}
                />
                <StudioSlider
                  label="Sway / Angguk Kepala"
                  value={motionParams.headSwayAmount}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => updateMotionParams({ headSwayAmount: v })}
                />
                <StudioSlider
                  label="Ayunan Lengan"
                  value={motionParams.armSwayAmount}
                  min={0}
                  max={100}
                  unit="%"
                  onChange={(v) => updateMotionParams({ armSwayAmount: v })}
                />
                <label className="flex cursor-pointer items-center justify-between gap-2 pt-1 text-xs text-zinc-200">
                  <span>Kedip mata berkala (opsional)</span>
                  <input
                    type="checkbox"
                    checked={motionParams.eyeBlinkEnabled}
                    onChange={(e) => updateMotionParams({ eyeBlinkEnabled: e.target.checked })}
                    className="h-4 w-4 accent-[#F95738]"
                  />
                </label>
              </div>
            </div>
          )}

          {/* TAB 1B: PER BAGIAN OVERRIDES */}
          {motionSubTab === 'gerak' && motionControlMode === 'part' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-zinc-200">
                  Override Cepat Per Bagian
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={undoStack.length === 0}
                    onClick={undoMotion}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-[#21242B] px-2.5 text-xs text-zinc-200 disabled:opacity-35"
                  >
                    <Undo2 className="h-3.5 w-3.5" /> Undo
                  </button>
                  <button
                    type="button"
                    disabled={redoStack.length === 0}
                    onClick={redoMotion}
                    className="inline-flex h-8 items-center gap-1 rounded-lg border border-white/10 bg-[#21242B] px-2.5 text-xs text-zinc-200 disabled:opacity-35"
                  >
                    <Redo2 className="h-3.5 w-3.5" /> Redo
                  </button>
                </div>
              </div>

              {/* Rambut */}
              <div className="space-y-1.5 rounded-xl border border-white/8 bg-[#14161B] p-3">
                <span className="text-xs font-semibold text-orange-300">Rambut &amp; Kain</span>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {(
                    [
                      { id: 'auto', label: 'Ikuti pola' },
                      { id: 'semilir', label: 'Semilir' },
                      { id: 'tertiup', label: 'Tertiup' },
                      { id: 'diam', label: 'Diam' },
                    ] as Array<{ id: HairOverride; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updatePartOverrides({ hair: opt.id })}
                      className={`min-h-[38px] rounded-lg border text-xs font-medium ${
                        partOverrides.hair === opt.id
                          ? 'border-[#F95738] bg-[#F95738]/20 text-white'
                          : 'border-white/10 bg-[#1B1E25] text-[#9BA1AE]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Kepala */}
              <div className="space-y-1.5 rounded-xl border border-white/8 bg-[#14161B] p-3">
                <span className="text-xs font-semibold text-sky-300">Kepala</span>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {(
                    [
                      { id: 'auto', label: 'Ikuti pola' },
                      { id: 'angguk', label: 'Angguk' },
                      { id: 'miring', label: 'Miring' },
                      { id: 'diam', label: 'Diam' },
                    ] as Array<{ id: HeadOverride; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updatePartOverrides({ head: opt.id })}
                      className={`min-h-[38px] rounded-lg border text-xs font-medium ${
                        partOverrides.head === opt.id
                          ? 'border-[#F95738] bg-[#F95738]/20 text-white'
                          : 'border-white/10 bg-[#1B1E25] text-[#9BA1AE]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Mata */}
              <div className="space-y-1.5 rounded-xl border border-white/8 bg-[#14161B] p-3">
                <span className="text-xs font-semibold text-teal-300">Mata</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'kedip', label: 'Kedip Halus' },
                      { id: 'diam', label: 'Diam' },
                    ] as Array<{ id: EyeOverride; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updatePartOverrides({ eyes: opt.id })}
                      className={`min-h-[38px] rounded-lg border text-xs font-medium ${
                        partOverrides.eyes === opt.id
                          ? 'border-[#2EC4B6] bg-[#2EC4B6]/20 text-white'
                          : 'border-white/10 bg-[#1B1E25] text-[#9BA1AE]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Lengan */}
              <div className="space-y-1.5 rounded-xl border border-white/8 bg-[#14161B] p-3">
                <span className="text-xs font-semibold text-amber-300">Lengan</span>
                <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                  {(
                    [
                      { id: 'auto', label: 'Ikuti pola' },
                      { id: 'santai', label: 'Santai' },
                      { id: 'lentur', label: 'Lentur' },
                      { id: 'diam', label: 'Diam' },
                    ] as Array<{ id: ArmOverride; label: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => updatePartOverrides({ arms: opt.id })}
                      className={`min-h-[38px] rounded-lg border text-xs font-medium ${
                        partOverrides.arms === opt.id
                          ? 'border-[#F95738] bg-[#F95738]/20 text-white'
                          : 'border-white/10 bg-[#1B1E25] text-[#9BA1AE]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: LAYER VISIBILITY IN MOTION */}
          {motionSubTab === 'layer' && (
            <ul role="list" className="space-y-1.5">
              {[...project.layers]
                .sort((a, b) => b.zIndex - a.zIndex)
                .map((layer) => (
                  <li
                    key={layer.id}
                    className="flex items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#14161B] px-3 py-2"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <img
                        src={layer.thumbnailUrl}
                        alt=""
                        className="checkerboard-bg h-9 w-9 shrink-0 rounded-lg border border-white/10 object-contain"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-white">{layer.name}</p>
                        <p className="text-[10px] text-[#9BA1AE]">
                          {MOTION_GROUP_LABELS[layer.group].label}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      aria-label={layer.visible ? `Sembunyikan ${layer.name}` : `Tampilkan ${layer.name}`}
                      onClick={() => toggleLayerVisible(layer.id)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#21242B] text-zinc-200 hover:bg-[#2A2E37]"
                    >
                      {layer.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4 text-zinc-500" />}
                    </button>
                  </li>
                ))}
            </ul>
          )}

          {/* TAB 3: MANUAL RIG ASSISTANT (PHASE 5) */}
          {motionSubTab === 'rig' && (
            <div className="space-y-4">
              {/* Overlay toggles: Bone, Mesh, Pivot, Batas */}
              <div>
                <span className="mb-1.5 block text-xs font-medium text-[#9BA1AE]">
                  Overlay Visual Canvas
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {(
                    [
                      { key: 'showBone', label: 'Bone' },
                      { key: 'showMesh', label: 'Mesh' },
                      { key: 'showPivot', label: 'Pivot' },
                      { key: 'showBounds', label: 'Batas' },
                    ] as const
                  ).map((ov) => (
                    <button
                      key={ov.key}
                      type="button"
                      id={`btn-rig-toggle-${ov.key}`}
                      onClick={() => setRigOverlays({ [ov.key]: !rigOverlays[ov.key] })}
                      className={`min-h-[38px] rounded-lg border text-xs font-semibold transition ${
                        rigOverlays[ov.key]
                          ? 'border-[#2EC4B6] bg-[#2EC4B6]/15 text-white'
                          : 'border-white/10 bg-[#14161B] text-[#9BA1AE]'
                      }`}
                    >
                      {ov.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Layer picker for Manual Rig */}
              <div>
                <label htmlFor="select-rig-layer" className="mb-1.5 block text-xs font-medium text-[#9BA1AE]">
                  Pilih Layer untuk Rig Sendi (mis. handwear / lengan)
                </label>
                <select
                  id="select-rig-layer"
                  value={selectedRigLayer?.id ?? ''}
                  onChange={(e) => setSelectedRigLayerId(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#14161B] px-3 text-sm text-white focus:border-[#F95738] focus:outline-none"
                >
                  {project.layers.map((l) => (
                    <option key={l.id} value={l.id}>
                      #{l.zIndex} {l.name} ({MOTION_GROUP_LABELS[l.group].label})
                    </option>
                  ))}
                </select>
              </div>

              {/* 3-Point Rig Wizard Actions */}
              {selectedRigLayer && (
                <div className="space-y-2.5 rounded-2xl border border-white/8 bg-[#14161B] p-3">
                  <p className="text-xs leading-relaxed text-[#9BA1AE]">
                    Tap 3 titik berurutan (<strong className="text-zinc-200">Bahu → Siku → Pergelangan</strong>) di kanvas, atau seret langsung titik sendi berwarna oranye untuk menyetel gerak lengan.
                  </p>

                  <button
                    type="button"
                    id="btn-start-rig-wizard"
                    onClick={() => startRigWizard(selectedRigLayer.id)}
                    className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#F95738] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#FF6B4E]"
                  >
                    <Wand2 className="h-4 w-4" />
                    <span>Asisten Rig: Tap 3 Titik ({selectedRigLayer.name})</span>
                  </button>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      id="btn-rig-reset"
                      onClick={() => {
                        removeLayerRigBone(selectedRigLayer.id)
                        setRigNotice(`Rig "${selectedRigLayer.name}" dikembalikan ke posisi auto-rig.`)
                      }}
                      className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-[#21242B] px-3 text-xs font-medium text-zinc-200 hover:bg-[#2A2E37]"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      <span>Pasang ulang</span>
                    </button>

                    <button
                      type="button"
                      id="btn-rig-detach-shoulder"
                      onClick={() => {
                        toggleDetachShoulder(selectedRigLayer.id)
                        setRigNotice(`Status lepas bahu untuk "${selectedRigLayer.name}" diperbarui.`)
                      }}
                      className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-medium ${
                        rigBones[selectedRigLayer.id]?.detachedShoulder
                          ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                          : 'border-white/10 bg-[#21242B] text-zinc-200 hover:bg-[#2A2E37]'
                      }`}
                    >
                      <Unlink2 className="h-3.5 w-3.5" />
                      <span>
                        {rigBones[selectedRigLayer.id]?.detachedShoulder ? 'Bahu Terlepas' : 'Lepas bahu 1/2'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Save / Load .rig.json */}
              <div className="space-y-2 rounded-2xl border border-white/8 bg-[#14161B] p-3">
                <span className="block text-xs font-semibold text-zinc-200">
                  Simpan / Muat Pengaturan Rig (.rig.json)
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    id="btn-save-rig-json"
                    onClick={handleSaveRigJson}
                    className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#21242B] px-3 text-xs font-semibold text-white hover:bg-[#2A2E37]"
                  >
                    <Download className="h-3.5 w-3.5 text-[#2EC4B6]" />
                    <span>Simpan .rig.json</span>
                  </button>

                  <button
                    type="button"
                    id="btn-load-rig-json"
                    onClick={() => rigFileInputRef.current?.click()}
                    className="flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#21242B] px-3 text-xs font-semibold text-white hover:bg-[#2A2E37]"
                  >
                    <Upload className="h-3.5 w-3.5 text-[#F95738]" />
                    <span>Muat .rig.json</span>
                  </button>
                  <input
                    ref={rigFileInputRef}
                    type="file"
                    accept=".json,.rig.json"
                    onChange={(e) => void handleLoadRigJson(e)}
                    className="sr-only"
                  />
                </div>
                {rigNotice && <p className="text-[11px] text-teal-300">{rigNotice}</p>}
              </div>
            </div>
          )}

          {/* TAB 4: VIDEO EXPORT (PHASE 5) */}
          {motionSubTab === 'video' && (
            <VideoExportPanel
              getWebglCanvas={() => webglCanvasRef.current}
              onSeekToZeroAndPlay={() => {
                timeRef.current = 0
                setTimelineTime(0)
                setIsPlaying(true)
              }}
            />
          )}
        </div>

        {/* Bottom Sub-Tab Bar: Gerak | Layer | Rig | Video */}
        <div
          role="tablist"
          aria-label="Panel Motion 2D"
          className="grid grid-cols-4 border-t border-white/10 bg-[#14161B] p-1.5"
        >
          {subTabs.map((tab) => {
            const Icon = tab.icon
            const active = motionSubTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                id={`tab-motion-${tab.id}`}
                aria-selected={active}
                onClick={() => {
                  setMotionSubTab(tab.id)
                  if (tab.id === 'rig') setMotionControlMode('manual')
                  else if (tab.id === 'gerak' && motionControlMode === 'manual') {
                    setMotionControlMode('auto')
                  }
                }}
                className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-semibold transition ${
                  active ? 'bg-[#21242B] text-white' : 'text-[#9BA1AE] hover:text-zinc-200'
                }`}
              >
                <Icon className={`h-4 w-4 ${active ? 'text-[#F95738]' : ''}`} />
                <span>{tab.label}</span>
              </button>
            )
          })}
        </div>
      </aside>
    </div>
  )
}
