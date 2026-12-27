import { zipSync, strToU8, type Zippable } from 'fflate'
import type { ProjectDocument, ZipExportMode, ZipManifest, ZipManifestLayer } from '../types/studio'

function sanitizeFilename(name: string): string {
  return (
    name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'layer'
  )
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('Gagal mengonversi layer ke PNG.'))
        return
      }
      blob
        .arrayBuffer()
        .then((buf) => resolve(new Uint8Array(buf)))
        .catch(reject)
    }, 'image/png')
  })
}

export async function buildLayersZip(
  project: ProjectDocument,
  mode: ZipExportMode,
  onProgress?: (current: number, total: number) => void
): Promise<{ blob: Blob; filename: string; fileCount: number }> {
  const selectedLayers = project.layers
    .filter((l) => l.selected)
    .sort((a, b) => a.zIndex - b.zIndex)

  if (selectedLayers.length === 0) {
    throw new Error('Pilih minimal 1 layer sebelum mengunduh ZIP.')
  }

  const archive: Zippable = {}
  const manifestLayers: ZipManifestLayer[] = []
  const usedFilenames = new Set<string>()

  const reusableFullCanvas =
    mode === 'original' ? document.createElement('canvas') : null
  if (reusableFullCanvas) {
    reusableFullCanvas.width = project.canvasWidth
    reusableFullCanvas.height = project.canvasHeight
  }

  for (let i = 0; i < selectedLayers.length; i++) {
    const layer = selectedLayers[i]
    const order = String(i + 1).padStart(3, '0')
    let baseSlug = sanitizeFilename(layer.name)
    let fileName = `${order}_${baseSlug}.png`
    let suffix = 2
    while (usedFilenames.has(fileName)) {
      fileName = `${order}_${baseSlug}_${suffix}.png`
      suffix++
    }
    usedFilenames.add(fileName)

    let targetCanvas = layer.canvas
    if (mode === 'original' && reusableFullCanvas) {
      const ctx = reusableFullCanvas.getContext('2d')!
      ctx.clearRect(0, 0, project.canvasWidth, project.canvasHeight)
      ctx.save()
      ctx.globalAlpha = layer.opacity
      ctx.drawImage(layer.canvas, layer.left, layer.top)
      ctx.restore()
      targetCanvas = reusableFullCanvas
    }

    const pngBytes = await canvasToPngBytes(targetCanvas)
    archive[fileName] = [pngBytes, { level: 0 }] // PNG is already compressed; level 0 is ultra-fast on mobile

    manifestLayers.push({
      file: fileName,
      name: layer.name,
      canonicalTag: layer.canonicalTag,
      group: layer.group,
      side: layer.side,
      zIndex: i + 1,
      left: layer.left,
      top: layer.top,
      width: mode === 'original' ? project.canvasWidth : layer.width,
      height: mode === 'original' ? project.canvasHeight : layer.height,
      opacity: layer.opacity,
      visible: layer.visible,
    })

    onProgress?.(i + 1, selectedLayers.length)
  }

  const manifest: ZipManifest = {
    version: 1,
    projectName: project.name,
    canvasWidth: project.canvasWidth,
    canvasHeight: project.canvasHeight,
    exportMode: mode,
    createdAt: new Date().toISOString(),
    layers: manifestLayers,
  }

  archive['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2))

  const zipped = zipSync(archive)
  const blob = new Blob([new Uint8Array(zipped)], { type: 'application/zip' })
  const safeProj = sanitizeFilename(project.name)
  const filename = `${safeProj}_${mode}_layers.zip`

  return { blob, filename, fileCount: selectedLayers.length }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}
