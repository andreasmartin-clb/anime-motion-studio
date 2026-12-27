import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CheckSquare,
  Download,
  Eye,
  EyeOff,
  Loader2,
  Maximize2,
  Play,
  Search,
  Square,
  ZoomIn,
  ZoomOut,
  FolderOpen,
} from 'lucide-react'
import { MOTION_GROUP_LABELS } from '../../engine/layerMapper'
import { buildLayersZip, triggerBlobDownload } from '../../engine/zipPacker'
import { useStudioStore } from '../../store/useStudioStore'

export function LayerInspector() {
  const {
    project,
    zipExportMode,
    layerSearch,
    setZipExportMode,
    setLayerSearch,
    toggleLayerVisible,
    toggleLayerSelected,
    selectAllLayers,
    setAllLayersVisible,
    setActiveView,
  } = useStudioStore()

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)

  const [zoom, setZoom] = useState<number>(0.55)
  const [fitMode, setFitMode] = useState<boolean>(true)
  const [zipBusy, setZipBusy] = useState<{ current: number; total: number } | null>(null)
  const [zipError, setZipError] = useState<string | null>(null)
  const [zipDoneMsg, setZipDoneMsg] = useState<string | null>(null)

  // Compute fit zoom based on viewport container
  const computeFitZoom = () => {
    if (!project || !viewportRef.current) return 0.5
    const rect = viewportRef.current.getBoundingClientRect()
    const pad = 28
    const availW = Math.max(120, rect.width - pad)
    const availH = Math.max(160, rect.height - pad)
    const fit = Math.min(availW / project.canvasWidth, availH / project.canvasHeight, 1)
    return Math.max(0.15, Number(fit.toFixed(3)))
  }

  useEffect(() => {
    if (!project || !fitMode) return
    const update = () => setZoom(computeFitZoom())
    update()
    const observer = new ResizeObserver(update)
    if (viewportRef.current) observer.observe(viewportRef.current)
    return () => observer.disconnect()
  }, [project, fitMode])

  // Render composite preview whenever layers or visibility change
  useEffect(() => {
    if (!project || !canvasRef.current) return
    const canvas = canvasRef.current
    canvas.width = project.canvasWidth
    canvas.height = project.canvasHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    const ordered = [...project.layers].sort((a, b) => a.zIndex - b.zIndex)
    for (const layer of ordered) {
      if (!layer.visible) continue
      ctx.save()
      ctx.globalAlpha = layer.opacity
      ctx.drawImage(layer.canvas, layer.left, layer.top)
      ctx.restore()
    }
  }, [project])

  // Display layer list top-to-bottom (front-most layer on top, familiar to editors)
  const filteredLayers = useMemo(() => {
    if (!project) return []
    const q = layerSearch.trim().toLowerCase()
    return [...project.layers]
      .sort((a, b) => b.zIndex - a.zIndex)
      .filter((l) => {
        if (!q) return true
        return (
          l.name.toLowerCase().includes(q) ||
          l.canonicalTag.toLowerCase().includes(q) ||
          MOTION_GROUP_LABELS[l.group].label.toLowerCase().includes(q)
        )
      })
  }, [project, layerSearch])

  if (!project) {
    return (
      <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center px-4 text-center">
        <FolderOpen className="mb-3 h-10 w-10 text-zinc-500" />
        <h2 className="text-lg font-semibold text-white">Belum ada proyek terbuka</h2>
        <p className="mt-1 text-sm text-[#9BA1AE]">
          Unggah gambar untuk di-split, buka file .psd/.zip, atau muat karakter demo terlebih dahulu.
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

  const selectedCount = project.layers.filter((l) => l.selected).length
  const visibleCount = project.layers.filter((l) => l.visible).length

  const handleDownloadZip = async () => {
    setZipError(null)
    setZipDoneMsg(null)
    setZipBusy({ current: 0, total: selectedCount })
    try {
      const result = await buildLayersZip(project, zipExportMode, (current, total) => {
        setZipBusy({ current, total })
      })
      triggerBlobDownload(result.blob, result.filename)
      setZipDoneMsg(`Berhasil mengemas ${result.fileCount} PNG + manifest.json (${result.filename}).`)
    } catch (err) {
      setZipError(err instanceof Error ? err.message : 'Gagal membuat file ZIP.')
    } finally {
      setZipBusy(null)
    }
  }

  return (
    <div className="mx-auto flex h-[calc(100dvh-7.5rem)] w-full max-w-7xl flex-col gap-3 px-3 pb-2 pt-3 lg:h-[calc(100dvh-4.25rem)] lg:flex-row lg:gap-4 lg:px-5 lg:py-4">
      {/* Left/Top: Composite Canvas Preview */}
      <section className="flex min-h-[42%] flex-1 flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#181A1F] lg:min-h-0">
        {/* Canvas toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 px-3 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="truncate text-sm font-semibold text-white">{project.name}</span>
            <span className="shrink-0 rounded-md bg-white/8 px-2 py-0.5 font-mono text-[11px] text-[#9BA1AE]">
              {project.canvasWidth}×{project.canvasHeight}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              aria-label="Perkecil preview"
              onClick={() => {
                setFitMode(false)
                setZoom((z) => Math.max(0.15, Number((z - 0.15).toFixed(2))))
              }}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#21242B] text-zinc-200 hover:bg-[#2A2E37]"
            >
              <ZoomOut className="h-4 w-4" />
            </button>
            <span className="min-w-[46px] text-center font-mono text-xs text-zinc-300">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              aria-label="Perbesar preview"
              onClick={() => {
                setFitMode(false)
                setZoom((z) => Math.min(2.5, Number((z + 0.15).toFixed(2))))
              }}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#21242B] text-zinc-200 hover:bg-[#2A2E37]"
            >
              <ZoomIn className="h-4 w-4" />
            </button>
            <button
              type="button"
              id="btn-inspector-fit"
              onClick={() => {
                setFitMode(true)
                setZoom(computeFitZoom())
              }}
              className={`ml-1 inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition ${
                fitMode
                  ? 'border-[#F95738]/60 bg-[#F95738]/15 text-white'
                  : 'border-white/10 bg-[#21242B] text-zinc-300 hover:bg-[#2A2E37]'
              }`}
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Fit</span>
            </button>
          </div>
        </div>

        {/* Scrollable 2D panning preview surface */}
        <div
          ref={viewportRef}
          tabIndex={0}
          role="region"
          aria-label="Preview kanvas gabungan layer"
          className="pan-viewport studio-scroll relative flex flex-1 items-center justify-center bg-[#121418] p-3"
        >
          <div
            className="checkerboard-bg relative shrink-0 overflow-hidden rounded-lg shadow-2xl ring-1 ring-white/12"
            style={{
              width: Math.round(project.canvasWidth * zoom),
              height: Math.round(project.canvasHeight * zoom),
            }}
          >
            <canvas
              ref={canvasRef}
              className="block h-full w-full"
              style={{ imageRendering: zoom > 1.5 ? 'pixelated' : 'auto' }}
            />
          </div>
        </div>
      </section>

      {/* Right/Bottom: Layer List + Auto-ZIP Controls */}
      <aside className="flex min-h-[52%] w-full flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#181A1F] lg:min-h-0 lg:w-[390px] lg:shrink-0">
        {/* Search & bulk actions */}
        <div className="space-y-2.5 border-b border-white/8 p-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">
              Layer ({project.layers.length})
            </h2>
            <div className="flex items-center gap-1.5 text-xs">
              <button
                type="button"
                onClick={() => selectAllLayers(selectedCount < project.layers.length)}
                className="rounded-lg border border-white/10 bg-[#21242B] px-2.5 py-1 text-zinc-200 hover:bg-[#2A2E37]"
              >
                {selectedCount < project.layers.length ? 'Pilih Semua' : 'Batal Pilih'}
              </button>
              <button
                type="button"
                onClick={() => setAllLayersVisible(visibleCount < project.layers.length)}
                className="rounded-lg border border-white/10 bg-[#21242B] px-2.5 py-1 text-zinc-200 hover:bg-[#2A2E37]"
              >
                {visibleCount < project.layers.length ? 'Tampilkan' : 'Sembunyi'}
              </button>
            </div>
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              id="input-search-layers"
              type="search"
              value={layerSearch}
              onChange={(e) => setLayerSearch(e.target.value)}
              placeholder="Cari layer (mis. hair, eye, handwear)..."
              aria-label="Filter pencarian nama layer"
              className="min-h-[40px] w-full rounded-xl border border-white/10 bg-[#111214] pl-9 pr-3 text-sm text-white placeholder:text-zinc-500 focus:border-[#F95738] focus:outline-none"
            />
          </div>
        </div>

        {/* Layer list */}
        <ul
          role="list"
          className="studio-scroll flex-1 space-y-1.5 overflow-y-auto p-2.5"
        >
          {filteredLayers.map((layer) => {
            const groupMeta = MOTION_GROUP_LABELS[layer.group]
            return (
              <li
                key={layer.id}
                className={`flex items-center gap-2.5 rounded-xl border px-2.5 py-2 transition ${
                  layer.selected
                    ? 'border-white/12 bg-[#21242B]'
                    : 'border-white/5 bg-[#15171C] opacity-75'
                }`}
              >
                {/* Selection checkbox button */}
                <button
                  type="button"
                  aria-label={`Pilih layer ${layer.name} untuk ZIP`}
                  aria-pressed={layer.selected}
                  onClick={() => toggleLayerSelected(layer.id)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-zinc-300 hover:bg-white/8"
                >
                  {layer.selected ? (
                    <CheckSquare className="h-4 w-4 text-[#F95738]" />
                  ) : (
                    <Square className="h-4 w-4 text-zinc-500" />
                  )}
                </button>

                {/* Thumbnail */}
                <div className="checkerboard-bg flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-white/10">
                  <img
                    src={layer.thumbnailUrl}
                    alt={`Thumbnail ${layer.name}`}
                    className="max-h-full max-w-full object-contain"
                  />
                </div>

                {/* Metadata */}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-[10px] text-zinc-500">
                      #{String(layer.zIndex).padStart(2, '0')}
                    </span>
                    <span className="truncate text-sm font-medium text-white">
                      {layer.name}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] text-[#9BA1AE]">
                      {layer.width}×{layer.height}px
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.2 text-[10px] font-medium ${groupMeta.badgeClass}`}
                    >
                      {groupMeta.label}
                    </span>
                  </div>
                </div>

                {/* Visibility eye button */}
                <button
                  type="button"
                  aria-label={layer.visible ? `Sembunyikan ${layer.name}` : `Tampilkan ${layer.name}`}
                  aria-pressed={layer.visible}
                  onClick={() => toggleLayerVisible(layer.id)}
                  className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition ${
                    layer.visible
                      ? 'text-zinc-200 hover:bg-white/8'
                      : 'bg-white/5 text-zinc-500 hover:text-zinc-300'
                  }`}
                >
                  {layer.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                </button>
              </li>
            )
          })}

          {filteredLayers.length === 0 && (
            <li className="py-8 text-center text-xs text-[#9BA1AE]">
              Tidak ada layer yang cocok dengan pencarian "{layerSearch}".
            </li>
          )}
        </ul>

        {/* Auto-ZIP & Instant 2D Motion Footer */}
        <div className="space-y-3 border-t border-white/10 bg-[#14161B] p-3">
          {/* Export mode toggle */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#111214] p-1">
            <button
              type="button"
              id="btn-zip-mode-original"
              onClick={() => setZipExportMode('original')}
              className={`min-h-[38px] rounded-lg px-2 text-xs font-semibold transition ${
                zipExportMode === 'original'
                  ? 'bg-[#2A2E37] text-white'
                  : 'text-[#9BA1AE] hover:text-zinc-200'
              }`}
            >
              Original Canvas
            </button>
            <button
              type="button"
              id="btn-zip-mode-trimmed"
              onClick={() => setZipExportMode('trimmed')}
              className={`min-h-[38px] rounded-lg px-2 text-xs font-semibold transition ${
                zipExportMode === 'trimmed'
                  ? 'bg-[#2A2E37] text-white'
                  : 'text-[#9BA1AE] hover:text-zinc-200'
              }`}
            >
              Trimmed (Crop)
            </button>
          </div>

          {zipError && <p className="text-xs text-red-300">{zipError}</p>}
          {zipDoneMsg && <p className="text-xs text-emerald-300">{zipDoneMsg}</p>}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              id="btn-download-zip"
              disabled={selectedCount === 0 || zipBusy !== null}
              onClick={() => void handleDownloadZip()}
              className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#21242B] px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-[#2A2E37] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {zipBusy ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-[#F95738]" />
                  <span className="font-mono text-xs">
                    {zipBusy.current}/{zipBusy.total}
                  </span>
                </>
              ) : (
                <>
                  <Download className="h-4 w-4 text-[#2EC4B6]" />
                  <span>Unduh ZIP ({selectedCount})</span>
                </>
              )}
            </button>

            <button
              type="button"
              id="btn-animate-2d"
              onClick={() => setActiveView('motion')}
              className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#F95738] px-3 py-2.5 text-sm font-semibold text-white transition hover:bg-[#FF6B4E] active:scale-[0.99]"
            >
              <Play className="h-4 w-4 fill-current" />
              <span>Animasikan 2D</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  )
}
