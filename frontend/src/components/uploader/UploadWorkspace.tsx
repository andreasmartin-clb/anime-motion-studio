import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import {
  FileArchive,
  ImagePlus,
  Layers,
  Loader2,
  Sparkles,
  Upload,
  AlertCircle,
  Cpu,
  Cloud,
  CheckCircle2,
  Shuffle,
} from 'lucide-react'
import { parsePsdBuffer, parsePsdFile, parseZipProject } from '../../engine/psdParser'
import { createSampleCharacterProject } from '../../engine/sampleCharacter'
import { useStudioStore } from '../../store/useStudioStore'
import type { BackendStatus, SplitJobInfo } from '../../types/studio'

const MAX_IMAGE_MB = 10

export function UploadWorkspace() {
  const { setProject, backendStatus, setBackendStatus, activeJob, setActiveJob } = useStudioStore()

  const [mode, setMode] = useState<'psd' | 'ai'>('psd')
  const [isDragging, setIsDragging] = useState(false)
  const [busyMessage, setBusyMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // AI Split form state (Phase 2 integration)
  const [selectedImage, setSelectedImage] = useState<File | null>(null)
  const [imagePreviewUrl, setImagePreviewUrl] = useState<string | null>(null)
  const [resolution, setResolution] = useState<768 | 1024>(768)
  const [seed, setSeed] = useState<number>(42)
  const [splitLr, setSplitLr] = useState<boolean>(true)
  const [hfToken, setHfToken] = useState<string>('')

  const psdInputRef = useRef<HTMLInputElement>(null)
  const imageInputRef = useRef<HTMLInputElement>(null)

  // Poll backend status periodically so user sees Colab / HF Fallback live
  useEffect(() => {
    let mounted = true
    const fetchStatus = async () => {
      try {
        const res = await fetch('/api/status')
        if (!res.ok) return
        const data = (await res.json()) as BackendStatus
        if (mounted) setBackendStatus(data)
      } catch {
        if (mounted) setBackendStatus(null)
      }
    }
    fetchStatus()
    const timer = window.setInterval(fetchStatus, 10000)
    return () => {
      mounted = false
      window.clearInterval(timer)
    }
  }, [setBackendStatus])

  // Poll active AI split job every 3 seconds; auto-load PSD into Layer Inspector when done
  useEffect(() => {
    if (!activeJob || activeJob.status === 'done' || activeJob.status === 'failed') return
    let cancelled = false

    const poll = async () => {
      try {
        const res = await fetch(`/api/jobs/${encodeURIComponent(activeJob.id)}`)
        if (!res.ok) return
        const updated = (await res.json()) as SplitJobInfo
        if (cancelled) return
        setActiveJob(updated)

        if (updated.status === 'done') {
          setBusyMessage('Mengunduh PSD hasil split ke Layer Inspector...')
          const psdRes = await fetch(`/api/jobs/${encodeURIComponent(updated.id)}/psd`)
          if (!psdRes.ok) {
            throw new Error('Gagal mengunduh file PSD hasil split dari server.')
          }
          const buf = await psdRes.arrayBuffer()
          const doc = await parsePsdBuffer(buf, `split_${updated.id.slice(0, 8)}.psd`, 'ai-job')
          if (!cancelled) {
            setBusyMessage(null)
            setProject(doc, 'inspector')
          }
        } else if (updated.status === 'failed') {
          setError(updated.errorMessage || 'Job pemisahan layer gagal diproses.')
        }
      } catch (err) {
        if (!cancelled) {
          setBusyMessage(null)
          setError(err instanceof Error ? err.message : 'Gagal memantau status job.')
        }
      }
    }

    const interval = window.setInterval(poll, 3000)
    return () => {
      cancelled = true
      window.clearInterval(interval)
    }
  }, [activeJob, setActiveJob, setProject])

  useEffect(() => {
    return () => {
      if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl)
    }
  }, [imagePreviewUrl])

  const handlePsdOrZipFile = async (file: File) => {
    setError(null)
    const lower = file.name.toLowerCase()
    try {
      if (lower.endsWith('.psd')) {
        setBusyMessage(`Membaca layer PSD "${file.name}" di browser...`)
        const doc = await parsePsdFile(file)
        setProject(doc, 'inspector')
      } else if (lower.endsWith('.zip')) {
        setBusyMessage(`Mengekstrak arsip layer "${file.name}"...`)
        const doc = await parseZipProject(file)
        setProject(doc, 'inspector')
      } else {
        setError('Format tidak didukung. Pilih file .psd hasil split atau arsip .zip layer.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membaca file.')
    } finally {
      setBusyMessage(null)
    }
  }

  const onPsdInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) void handlePsdOrZipFile(file)
    e.target.value = ''
  }

  const onImageSelect = (file: File) => {
    setError(null)
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      setError('Gunakan gambar PNG, JPG, atau WebP.')
      return
    }
    if (file.size > MAX_IMAGE_MB * 1024 * 1024) {
      setError(`Ukuran gambar maksimal ${MAX_IMAGE_MB} MB.`)
      return
    }
    if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl)
    setSelectedImage(file)
    setImagePreviewUrl(URL.createObjectURL(file))
  }

  const handleSubmitAiSplit = async () => {
    if (!selectedImage) {
      setError('Pilih gambar karakter terlebih dahulu.')
      return
    }
    setError(null)
    setBusyMessage('Mengirim gambar ke antrean split AI...')
    try {
      const form = new FormData()
      form.append('image', selectedImage)
      form.append('resolution', String(resolution))
      form.append('seed', String(seed))
      form.append('split_lr', String(splitLr))
      if (hfToken.trim()) form.append('hf_token', hfToken.trim())

      const res = await fetch('/api/jobs', {
        method: 'POST',
        body: form,
      })
      const payload = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(payload.error || `Server menolak permintaan (${res.status}).`)
      }
      setActiveJob(payload as SplitJobInfo)
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Backend VPS belum aktif. Anda tetap bisa buka file .psd/.zip secara lokal.'
      )
    } finally {
      setBusyMessage(null)
    }
  }

  const handleLoadSample = () => {
    setError(null)
    const sample = createSampleCharacterProject()
    setProject(sample, 'inspector')
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setIsDragging(false)
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    if (mode === 'psd') {
      void handlePsdOrZipFile(file)
    } else {
      onImageSelect(file)
    }
  }

  return (
    <div className="mx-auto w-full max-w-3xl px-4 pb-24 pt-5 sm:px-6 sm:pt-8">
      {/* Compact studio intro */}
      <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white sm:text-3xl">
            Pisahkan Layer &amp; Gerakkan 2D
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#9BA1AE]">
            Unggah ilustrasi untuk dipecah otomatis via See-through, atau buka file{' '}
            <code className="rounded bg-white/8 px-1.5 py-0.5 text-xs text-zinc-200">.psd</code> /{' '}
            <code className="rounded bg-white/8 px-1.5 py-0.5 text-xs text-zinc-200">.zip</code>{' '}
            langsung di browser untuk Auto-ZIP &amp; animasi 2D loop.
          </p>
        </div>
        <button
          type="button"
          id="btn-load-sample-character"
          onClick={handleLoadSample}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#21242B] px-4 py-2.5 text-sm font-medium text-zinc-100 transition hover:border-white/25 hover:bg-[#2A2E37] active:scale-[0.99]"
        >
          <Sparkles className="h-4 w-4 text-[#F95738]" />
          <span>Muat Karakter Demo</span>
        </button>
      </div>

      {/* Mode Switcher */}
      <div
        role="tablist"
        aria-label="Metode input proyek"
        className="mb-5 grid grid-cols-2 gap-1.5 rounded-2xl border border-white/8 bg-[#181A1F] p-1.5"
      >
        <button
          type="button"
          role="tab"
          id="tab-input-psd"
          aria-selected={mode === 'psd'}
          onClick={() => {
            setMode('psd')
            setError(null)
          }}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition ${
            mode === 'psd'
              ? 'bg-[#F95738] text-white shadow-sm'
              : 'text-[#9BA1AE] hover:bg-white/5 hover:text-white'
          }`}
        >
          <FileArchive className="h-4 w-4" />
          <span>Buka PSD / ZIP</span>
        </button>
        <button
          type="button"
          role="tab"
          id="tab-input-ai"
          aria-selected={mode === 'ai'}
          onClick={() => {
            setMode('ai')
            setError(null)
          }}
          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-3 text-sm font-semibold transition ${
            mode === 'ai'
              ? 'bg-[#F95738] text-white shadow-sm'
              : 'text-[#9BA1AE] hover:bg-white/5 hover:text-white'
          }`}
        >
          <ImagePlus className="h-4 w-4" />
          <span>Split Gambar AI</span>
        </button>
      </div>

      {/* Error banner */}
      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-3 rounded-2xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <p className="leading-snug">{error}</p>
        </div>
      )}

      {/* Busy overlay card */}
      {busyMessage && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center gap-3 rounded-2xl border border-[#2EC4B6]/30 bg-[#2EC4B6]/10 px-4 py-3 text-sm text-teal-100"
        >
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[#2EC4B6]" />
          <span>{busyMessage}</span>
        </div>
      )}

      {mode === 'psd' ? (
        <div
          onDragOver={(e) => {
            e.preventDefault()
            setIsDragging(true)
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-3xl border-2 border-dashed p-6 text-center transition sm:p-10 ${
            isDragging
              ? 'border-[#F95738] bg-[#F95738]/8'
              : 'border-white/14 bg-[#181A1F] hover:border-white/25'
          }`}
        >
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#21242B] text-[#F95738]">
            <Layers className="h-7 w-7" />
          </div>
          <h2 className="text-lg font-semibold text-white">
            Pilih atau jatuhkan file PSD / ZIP di sini
          </h2>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[#9BA1AE]">
            100% diproses lokal di browser (maks 64 MB, RGB 8-bit). Mendukung PSD hasil{' '}
            <span className="text-zinc-200">See-through</span> dan arsip{' '}
            <span className="text-zinc-200">Auto-ZIP</span> dengan{' '}
            <code className="text-xs text-zinc-300">manifest.json</code>.
          </p>

          <input
            ref={psdInputRef}
            id="input-psd-zip-file"
            type="file"
            accept=".psd,.zip"
            onChange={onPsdInputChange}
            className="sr-only"
          />
          <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <button
              type="button"
              id="btn-pick-psd-zip"
              onClick={() => psdInputRef.current?.click()}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#F95738] px-6 py-3 text-sm font-semibold text-white transition hover:bg-[#FF6B4E] active:scale-[0.99] sm:w-auto"
            >
              <Upload className="h-4 w-4" />
              <span>Pilih File .PSD atau .ZIP</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-4 rounded-3xl border border-white/10 bg-[#181A1F] p-5 sm:p-6">
          {/* Worker Live Status */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/8 bg-[#111214] px-4 py-3 text-xs">
            <div className="flex items-center gap-2.5">
              {backendStatus?.colabOnline ? (
                <>
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                  <Cpu className="h-4 w-4 text-emerald-400" />
                  <span className="font-medium text-emerald-200">
                    Colab GPU T4 Online (Prioritas)
                  </span>
                </>
              ) : backendStatus ? (
                <>
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                  <Cloud className="h-4 w-4 text-amber-400" />
                  <span className="font-medium text-amber-200">
                    Colab Offline — Mode Fallback HF Space Aktif
                  </span>
                </>
              ) : (
                <>
                  <span className="h-2.5 w-2.5 rounded-full bg-zinc-500" />
                  <span className="text-[#9BA1AE]">
                    API VPS tidak terdeteksi (mode offline lokal tetap bisa buka PSD/ZIP)
                  </span>
                </>
              )}
            </div>
            {backendStatus && (
              <span className="font-mono text-[11px] text-[#9BA1AE]">
                Antrean: {backendStatus.queuedCount} | Proses: {backendStatus.processingCount}
              </span>
            )}
          </div>

          {/* Image picker */}
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setIsDragging(true)
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`rounded-2xl border-2 border-dashed p-5 text-center transition ${
              isDragging ? 'border-[#F95738] bg-[#F95738]/8' : 'border-white/12 bg-[#14161B]'
            }`}
          >
            <input
              ref={imageInputRef}
              id="input-ai-image"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) onImageSelect(file)
                e.target.value = ''
              }}
              className="sr-only"
            />
            {imagePreviewUrl && selectedImage ? (
              <div className="flex flex-col items-center gap-3 sm:flex-row sm:text-left">
                <img
                  src={imagePreviewUrl}
                  alt="Preview gambar karakter"
                  className="checkerboard-bg h-28 w-28 rounded-xl border border-white/10 object-contain"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-white">{selectedImage.name}</p>
                  <p className="mt-0.5 font-mono text-xs text-[#9BA1AE]">
                    {(selectedImage.size / (1024 * 1024)).toFixed(2)} MB
                  </p>
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    className="mt-2.5 inline-flex min-h-[38px] items-center rounded-lg border border-white/12 bg-[#21242B] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-[#2A2E37]"
                  >
                    Ganti Gambar
                  </button>
                </div>
              </div>
            ) : (
              <div>
                <p className="text-sm font-medium text-white">
                  Unggah 1 ilustrasi karakter (PNG / JPG / WebP, maks 10 MB)
                </p>
                <p className="mt-1 text-xs text-[#9BA1AE]">
                  Terbaik untuk ilustrasi karakter 2D / anime berlatar polos atau transparan.
                </p>
                <button
                  type="button"
                  id="btn-pick-ai-image"
                  onClick={() => imageInputRef.current?.click()}
                  className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/14 bg-[#21242B] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#2A2E37]"
                >
                  <ImagePlus className="h-4 w-4 text-[#F95738]" />
                  <span>Pilih Gambar</span>
                </button>
              </div>
            )}
          </div>

          {/* Options */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="select-resolution" className="mb-1.5 block text-xs font-medium text-[#9BA1AE]">
                Resolusi Output
              </label>
              <div className="grid grid-cols-2 gap-2">
                {([768, 1024] as const).map((res) => (
                  <button
                    key={res}
                    type="button"
                    onClick={() => setResolution(res)}
                    className={`min-h-[42px] rounded-xl border text-xs font-semibold transition ${
                      resolution === res
                        ? 'border-[#F95738] bg-[#F95738]/15 text-white'
                        : 'border-white/10 bg-[#14161B] text-[#9BA1AE] hover:border-white/20'
                    }`}
                  >
                    {res}px {res === 768 ? '(Cepat)' : '(Tajam)'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="input-seed" className="mb-1.5 block text-xs font-medium text-[#9BA1AE]">
                Seed Reproduksi
              </label>
              <div className="flex gap-2">
                <input
                  id="input-seed"
                  type="number"
                  value={seed}
                  onChange={(e) => setSeed(Number(e.target.value) || 0)}
                  className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#14161B] px-3 font-mono text-sm text-white focus:border-[#F95738] focus:outline-none"
                />
                <button
                  type="button"
                  aria-label="Acak seed"
                  onClick={() => setSeed(Math.floor(Math.random() * 99999))}
                  className="flex min-h-[42px] min-w-[42px] items-center justify-center rounded-xl border border-white/10 bg-[#21242B] text-zinc-300 hover:bg-[#2A2E37]"
                >
                  <Shuffle className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <label className="flex cursor-pointer items-center gap-2.5 text-sm text-zinc-200">
              <input
                type="checkbox"
                checked={splitLr}
                onChange={(e) => setSplitLr(e.target.checked)}
                className="h-4 w-4 rounded accent-[#F95738]"
              />
              <span>Pisahkan bagian kiri &amp; kanan (lengan, mata)</span>
            </label>
          </div>

          <div>
            <label htmlFor="input-hf-token" className="mb-1.5 block text-xs font-medium text-[#9BA1AE]">
              Hugging Face Token (Opsional — untuk kuota tambahan saat fallback HF)
            </label>
            <input
              id="input-hf-token"
              type="password"
              value={hfToken}
              onChange={(e) => setHfToken(e.target.value)}
              placeholder="hf_... (opsional)"
              autoComplete="off"
              className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#14161B] px-3 font-mono text-xs text-white placeholder:text-zinc-600 focus:border-[#F95738] focus:outline-none"
            />
          </div>

          <button
            type="button"
            id="btn-submit-ai-split"
            disabled={!selectedImage || (activeJob?.status === 'queued' || activeJob?.status === 'processing')}
            onClick={() => void handleSubmitAiSplit()}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#F95738] px-5 py-3 text-sm font-semibold text-white transition hover:bg-[#FF6B4E] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {activeJob && (activeJob.status === 'queued' || activeJob.status === 'processing') ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>
                  {activeJob.status === 'queued'
                    ? `Dalam Antrean (Posisi #${activeJob.queuePosition ?? 1})...`
                    : `Memisahkan Layer via ${activeJob.provider === 'colab' ? 'Colab GPU T4' : 'HF Space'}...`}
                </span>
              </>
            ) : (
              <>
                <Sparkles className="h-4 w-4" />
                <span>Mulai Pisahkan Layer (See-through)</span>
              </>
            )}
          </button>

          {/* Active job tracker */}
          {activeJob && (
            <div className="rounded-2xl border border-white/10 bg-[#111214] p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-zinc-400">Job #{activeJob.id.slice(0, 8)}</span>
                <div className="flex items-center gap-2">
                  {(activeJob.status === 'queued' || activeJob.status === 'processing') && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const res = await fetch(`/api/jobs/${encodeURIComponent(activeJob.id)}/cancel`, {
                            method: 'POST',
                          })
                          if (res.ok) {
                            const updated = (await res.json()) as SplitJobInfo
                            setActiveJob(updated)
                          } else {
                            setActiveJob(null)
                          }
                        } catch {
                          setActiveJob(null)
                        }
                      }}
                      className="rounded-lg border border-red-500/30 bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-red-200 hover:bg-red-500/20"
                    >
                      Batalkan
                    </button>
                  )}
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-semibold ${
                      activeJob.status === 'done'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : activeJob.status === 'failed'
                          ? 'bg-red-500/15 text-red-300'
                          : 'bg-amber-500/15 text-amber-300'
                    }`}
                  >
                    {activeJob.status === 'done' && <CheckCircle2 className="h-3.5 w-3.5" />}
                    {activeJob.status.toUpperCase()}
                  </span>
                </div>
              </div>
              <p className="mt-2 text-[#9BA1AE]">
                Provider:{' '}
                <strong className="text-zinc-200">
                  {activeJob.provider === 'colab' ? 'Google Colab T4 (NF4)' : 'Hugging Face Space Fallback'}
                </strong>{' '}
                • Resolusi {activeJob.resolution}px • Seed {activeJob.seed}
              </p>
              {activeJob.status === 'failed' && activeJob.errorMessage && (
                <p className="mt-1.5 text-red-300">{activeJob.errorMessage}</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Compact 3-step summary strip */}
      <div className="mt-8 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {[
          {
            step: '01',
            title: 'Pisahkan Layer',
            desc: 'Pecah 1 karakter menjadi hingga 23 layer transparan semantik.',
          },
          {
            step: '02',
            title: 'Auto-ZIP Instan',
            desc: 'Unduh PNG bernomor urut z-index + manifest.json langsung dari browser.',
          },
          {
            step: '03',
            title: 'Instant 2D Motion',
            desc: 'Animasi angin rambut, napas, sway & ekspor WebM/MP4 tanpa VTuber.',
          },
        ].map((item) => (
          <div
            key={item.step}
            className="rounded-2xl border border-white/8 bg-[#181A1F]/80 px-4 py-3.5"
          >
            <span className="font-mono text-xs font-semibold text-[#F95738]">{item.step}</span>
            <h3 className="mt-1 text-sm font-semibold text-white">{item.title}</h3>
            <p className="mt-1 text-xs leading-relaxed text-[#9BA1AE]">{item.desc}</p>
          </div>
        ))}
      </div>
    </div>
  )
}
