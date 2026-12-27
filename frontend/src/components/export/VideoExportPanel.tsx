import { useRef, useState } from 'react'
import { Download, Film, Loader2, CheckCircle2, AlertCircle, Package } from 'lucide-react'
import { buildLayersZip, triggerBlobDownload } from '../../engine/zipPacker'
import { useStudioStore } from '../../store/useStudioStore'

interface VideoExportPanelProps {
  getWebglCanvas: () => HTMLCanvasElement | null
  onSeekToZeroAndPlay: () => void
}

type ExportFormat = 'webm' | 'mp4'
type ExportResolution = '720p' | '1080p'

function pickWebmMimeType(): string {
  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ]
  for (const mime of candidates) {
    if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(mime)) {
      return mime
    }
  }
  return 'video/webm'
}

export function VideoExportPanel({
  getWebglCanvas,
  onSeekToZeroAndPlay,
}: VideoExportPanelProps) {
  const {
    project,
    motionParams,
    updateMotionParams,
    backgroundMode,
    setBackgroundMode,
    backendStatus,
    zipExportMode,
  } = useStudioStore()

  const [format, setFormat] = useState<ExportFormat>('webm')
  const [resolution, setResolution] = useState<ExportResolution>('720p')
  const [fps, setFps] = useState<30 | 60>(30)
  const [recording, setRecording] = useState(false)
  const [progressPct, setProgressPct] = useState(0)
  const [statusMsg, setStatusMsg] = useState<string | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const dialogRef = useRef<HTMLDialogElement>(null)

  if (!project) return null

  const handleRecordAndExport = async () => {
    const srcCanvas = getWebglCanvas()
    if (!srcCanvas) {
      setErrorMsg('Canvas WebGL belum siap.')
      return
    }
    if (typeof MediaRecorder === 'undefined') {
      setErrorMsg('Browser ini tidak mendukung MediaRecorder untuk ekspor video.')
      return
    }

    setErrorMsg(null)
    setStatusMsg('Menyiapkan perekaman loop animasi...')
    setRecording(true)
    setProgressPct(0)

    try {
      const targetLongEdge = resolution === '1080p' ? 1080 : 720
      const aspect = project.canvasWidth / Math.max(1, project.canvasHeight)
      let outW: number
      let outH: number
      if (aspect >= 1) {
        outW = targetLongEdge
        outH = Math.round(targetLongEdge / aspect)
      } else {
        outH = targetLongEdge
        outW = Math.round(targetLongEdge * aspect)
      }
      // Make dimensions even for H.264 / VP9 compatibility
      outW = Math.max(64, outW - (outW % 2))
      outH = Math.max(64, outH - (outH % 2))

      const recCanvas = document.createElement('canvas')
      recCanvas.width = outW
      recCanvas.height = outH
      const recCtx = recCanvas.getContext('2d')!

      onSeekToZeroAndPlay()

      const durationMs = motionParams.loopDuration * 1000
      const stream = recCanvas.captureStream(fps)
      const mimeType = pickWebmMimeType()
      const recorder = new MediaRecorder(stream, {
        mimeType,
        videoBitsPerSecond: resolution === '1080p' ? 7_500_000 : 4_200_000,
      })

      const chunks: Blob[] = []
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunks.push(ev.data)
      }

      const stoppedPromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }))
      })

      recorder.start(250)
      const startTime = performance.now()

      await new Promise<void>((resolve) => {
        const blit = () => {
          const elapsed = performance.now() - startTime
          recCtx.clearRect(0, 0, outW, outH)
          recCtx.drawImage(srcCanvas, 0, 0, outW, outH)
          setProgressPct(Math.min(99, Math.round((elapsed / durationMs) * 100)))
          if (elapsed >= durationMs) {
            resolve()
            return
          }
          requestAnimationFrame(blit)
        }
        requestAnimationFrame(blit)
      })

      recorder.stop()
      const webmBlob = await stoppedPromise
      stream.getTracks().forEach((t) => t.stop())

      const safeBase = project.name.replace(/[^a-z0-9_-]+/gi, '_').toLowerCase() || 'komamotion'

      if (format === 'webm') {
        triggerBlobDownload(webmBlob, `${safeBase}_${resolution}_${motionParams.loopDuration}s.webm`)
        setProgressPct(100)
        setStatusMsg(`Video WebM (${(webmBlob.size / (1024 * 1024)).toFixed(2)} MB) berhasil diunduh.`)
        dialogRef.current?.showModal()
      } else {
        setStatusMsg('Mengonversi ke MP4 (H.264) via native ffmpeg di VPS InstaBox...')
        const form = new FormData()
        form.append('video', webmBlob, 'capture.webm')
        form.append('fps', String(fps))

        const res = await fetch('/api/convert-mp4', {
          method: 'POST',
          body: form,
        })
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}))
          throw new Error(
            payload.error ||
              'Konversi MP4 gagal (server/ffmpeg tidak tersedia). Coba pilih format WebM.'
          )
        }
        const mp4Blob = await res.blob()
        triggerBlobDownload(mp4Blob, `${safeBase}_${resolution}_${motionParams.loopDuration}s.mp4`)
        setProgressPct(100)
        setStatusMsg(`Video MP4 H.264 (${(mp4Blob.size / (1024 * 1024)).toFixed(2)} MB) berhasil diunduh.`)
        dialogRef.current?.showModal()
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengekspor video.')
      setStatusMsg(null)
    } finally {
      setRecording(false)
    }
  }

  const handleQuickZip = async () => {
    setErrorMsg(null)
    try {
      const res = await buildLayersZip(project, zipExportMode)
      triggerBlobDownload(res.blob, res.filename)
      setStatusMsg(`Arsip ${res.filename} (${res.fileCount} PNG + manifest.json) diunduh.`)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Gagal mengunduh ZIP.')
    }
  }

  return (
    <div className="space-y-4">
      <div>
        <span className="mb-1.5 block text-xs font-medium text-[#9BA1AE]">Format Video</span>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            id="btn-export-fmt-webm"
            onClick={() => setFormat('webm')}
            className={`min-h-[44px] rounded-xl border px-3 text-left transition ${
              format === 'webm'
                ? 'border-[#F95738] bg-[#F95738]/15 text-white'
                : 'border-white/10 bg-[#14161B] text-[#9BA1AE]'
            }`}
          >
            <span className="block text-xs font-semibold">WebM (Browser)</span>
            <span className="block text-[10px] opacity-80">Dukung latar transparan</span>
          </button>
          <button
            type="button"
            id="btn-export-fmt-mp4"
            onClick={() => setFormat('mp4')}
            className={`min-h-[44px] rounded-xl border px-3 text-left transition ${
              format === 'mp4'
                ? 'border-[#F95738] bg-[#F95738]/15 text-white'
                : 'border-white/10 bg-[#14161B] text-[#9BA1AE]'
            }`}
          >
            <span className="block text-xs font-semibold">MP4 H.264 (VPS)</span>
            <span className="block text-[10px] opacity-80">
              {backendStatus?.ffmpegAvailable ? 'Native ffmpeg siap' : 'Butuh ffmpeg VPS'}
            </span>
          </button>
        </div>
      </div>

      {/* Background preset for video */}
      <div>
        <span className="mb-1.5 block text-xs font-medium text-[#9BA1AE]">Latar Belakang Video</span>
        <div className="grid grid-cols-3 gap-1.5">
          {(
            [
              { id: 'transparent', label: 'Transparan' },
              { id: 'greenscreen', label: 'Green Screen' },
              { id: 'solid', label: 'Warna Solid' },
            ] as const
          ).map((bg) => (
            <button
              key={bg.id}
              type="button"
              onClick={() => setBackgroundMode(bg.id)}
              className={`min-h-[38px] rounded-lg border text-xs font-medium transition ${
                backgroundMode === bg.id
                  ? 'border-[#2EC4B6] bg-[#2EC4B6]/15 text-white'
                  : 'border-white/10 bg-[#14161B] text-[#9BA1AE]'
              }`}
            >
              {bg.label}
            </button>
          ))}
        </div>
      </div>

      {/* Loop duration 3..10s */}
      <div>
        <div className="mb-1.5 flex items-center justify-between text-xs">
          <span className="font-medium text-[#9BA1AE]">Durasi Loop</span>
          <span className="font-mono text-zinc-200">{motionParams.loopDuration} detik</span>
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {[3, 5, 8, 10].map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => updateMotionParams({ loopDuration: sec })}
              className={`min-h-[38px] rounded-lg border font-mono text-xs font-semibold transition ${
                motionParams.loopDuration === sec
                  ? 'border-[#F95738] bg-[#F95738]/15 text-white'
                  : 'border-white/10 bg-[#14161B] text-[#9BA1AE]'
              }`}
            >
              {sec}s
            </button>
          ))}
        </div>
      </div>

      {/* Resolution & FPS */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <span className="mb-1.5 block text-xs font-medium text-[#9BA1AE]">Resolusi</span>
          <div className="grid grid-cols-2 gap-1.5">
            {(['720p', '1080p'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setResolution(r)}
                className={`min-h-[38px] rounded-lg border font-mono text-xs font-semibold ${
                  resolution === r
                    ? 'border-[#F95738] bg-[#F95738]/15 text-white'
                    : 'border-white/10 bg-[#14161B] text-[#9BA1AE]'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        </div>

        <div>
          <span className="mb-1.5 block text-xs font-medium text-[#9BA1AE]">Frame Rate</span>
          <div className="grid grid-cols-2 gap-1.5">
            {([30, 60] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFps(f)}
                className={`min-h-[38px] rounded-lg border font-mono text-xs font-semibold ${
                  fps === f
                    ? 'border-[#F95738] bg-[#F95738]/15 text-white'
                    : 'border-white/10 bg-[#14161B] text-[#9BA1AE]'
                }`}
              >
                {f} FPS
              </button>
            ))}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{errorMsg}</span>
        </div>
      )}

      {recording && (
        <div className="space-y-1.5 rounded-xl border border-[#2EC4B6]/30 bg-[#2EC4B6]/10 p-3">
          <div className="flex items-center justify-between text-xs text-teal-100">
            <span className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#2EC4B6]" />
              {statusMsg || 'Merekam...'}
            </span>
            <span className="font-mono">{progressPct}%</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-black/40">
            <div
              className="h-full bg-[#2EC4B6] transition-all"
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>
      )}

      <div className="space-y-2 pt-1">
        <button
          type="button"
          id="btn-export-video"
          disabled={recording}
          onClick={() => void handleRecordAndExport()}
          className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#F95738] px-4 py-3 text-sm font-semibold text-white transition hover:bg-[#FF6B4E] disabled:opacity-50"
        >
          {recording ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              <span>Merekam Loop ({progressPct}%)...</span>
            </>
          ) : (
            <>
              <Film className="h-4 w-4" />
              <span>Rekam &amp; Unduh {format.toUpperCase()}</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => void handleQuickZip()}
          className="flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#21242B] px-4 py-2 text-xs font-semibold text-zinc-200 hover:bg-[#2A2E37]"
        >
          <Package className="h-4 w-4 text-[#2EC4B6]" />
          <span>Unduh Ulang Auto-ZIP Layer</span>
        </button>
      </div>

      {/* Native <dialog> export confirmation (Modern Web Guidance) */}
      <dialog ref={dialogRef} aria-labelledby="export-dialog-title">
        <div className="rounded-2xl border border-white/14 bg-[#181A1F] p-5 shadow-2xl">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="h-5 w-5 text-emerald-400" />
            <h1 id="export-dialog-title" className="text-base font-bold text-white">
              Ekspor Video Selesai
            </h1>
          </div>
          <p className="mt-2 text-sm text-[#9BA1AE]">{statusMsg}</p>
          <form method="dialog" className="mt-4 flex justify-end">
            <button
              value="ok"
              autoFocus
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#F95738] px-4 py-2 text-sm font-semibold text-white hover:bg-[#FF6B4E]"
            >
              <Download className="h-4 w-4" />
              <span>Tutup</span>
            </button>
          </form>
        </div>
      </dialog>
    </div>
  )
}
