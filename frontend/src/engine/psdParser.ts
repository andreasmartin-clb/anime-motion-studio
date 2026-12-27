import { readPsd, type Layer as PsdLayer } from 'ag-psd'
import { unzipSync, strFromU8 } from 'fflate'
import { classifyLayerName } from './layerMapper'
import type { LayerItem, ProjectDocument, ZipManifest } from '../types/studio'

export const MAX_PSD_BYTES = 64 * 1024 * 1024 // 64 MB safe limit

export function createThumbnail(source: HTMLCanvasElement, maxSize = 96): string {
  const thumb = document.createElement('canvas')
  const scale = Math.min(maxSize / Math.max(1, source.width), maxSize / Math.max(1, source.height), 1)
  thumb.width = Math.max(1, Math.round(source.width * scale))
  thumb.height = Math.max(1, Math.round(source.height * scale))
  const ctx = thumb.getContext('2d')
  if (ctx) {
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, 0, 0, thumb.width, thumb.height)
  }
  return thumb.toDataURL('image/png')
}

/**
 * Finds tight non-transparent pixel bounding box inside a canvas.
 * Returns null if the canvas is completely transparent.
 */
export function computeTrimmedBounds(canvas: HTMLCanvasElement): {
  left: number
  top: number
  width: number
  height: number
} | null {
  const { width, height } = canvas
  if (width === 0 || height === 0) return null
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  const data = ctx.getImageData(0, 0, width, height).data

  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4
    for (let x = 0; x < width; x++) {
      const alpha = data[rowOffset + x * 4 + 3]
      if (alpha > 2) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }

  if (maxX < minX || maxY < minY) return null
  return {
    left: minX,
    top: minY,
    width: maxX - minX + 1,
    height: maxY - minY + 1,
  }
}

function cropCanvas(source: HTMLCanvasElement, left: number, top: number, width: number, height: number): HTMLCanvasElement {
  const out = document.createElement('canvas')
  out.width = width
  out.height = height
  const ctx = out.getContext('2d')
  if (ctx) {
    ctx.drawImage(source, left, top, width, height, 0, 0, width, height)
  }
  return out
}

export async function parsePsdBuffer(
  buffer: ArrayBuffer,
  fileName: string,
  sourceType: ProjectDocument['sourceType'] = 'psd'
): Promise<ProjectDocument> {
  if (buffer.byteLength > MAX_PSD_BYTES) {
    throw new Error('Ukuran file PSD melebihi batas aman 64 MB.')
  }

  const psd = readPsd(buffer, {
    skipCompositeImageData: true,
    skipThumbnail: true,
    useImageData: false,
  })

  if (!psd || !psd.width || !psd.height) {
    throw new Error('File PSD tidak valid atau tidak memiliki dimensi kanvas.')
  }

  const canvasWidth = psd.width
  const canvasHeight = psd.height
  const rawLayers: LayerItem[] = []
  let seq = 0

  // ag-psd stores children bottom-to-top (index 0 = bottom-most / back-most layer)
  const walk = (nodes: PsdLayer[] | undefined, parentOpacity: number, parentVisible: boolean, prefix: string) => {
    if (!nodes) return
    for (const node of nodes) {
      const nodeVisible = parentVisible && !node.hidden
      const nodeOpacity = parentOpacity * (node.opacity ?? 1)
      const label = (node.name || `Layer ${seq + 1}`).trim()

      if (node.children && node.children.length > 0) {
        const nextPrefix = label && label.toLowerCase() !== 'root' ? `${prefix}${label}/` : prefix
        walk(node.children, nodeOpacity, nodeVisible, nextPrefix)
        continue
      }

      if (!node.canvas) continue
      const srcCanvas = node.canvas as HTMLCanvasElement
      const trimmed = computeTrimmedBounds(srcCanvas)
      if (!trimmed) continue

      const layerCanvas =
        trimmed.left === 0 &&
        trimmed.top === 0 &&
        trimmed.width === srcCanvas.width &&
        trimmed.height === srcCanvas.height
          ? srcCanvas
          : cropCanvas(srcCanvas, trimmed.left, trimmed.top, trimmed.width, trimmed.height)

      const layerLeft = (node.left ?? 0) + trimmed.left
      const layerTop = (node.top ?? 0) + trimmed.top
      const displayName = prefix ? `${label}` : label
      const { canonicalTag, group, side } = classifyLayerName(displayName)

      seq += 1
      rawLayers.push({
        id: `layer_${seq}_${canonicalTag.replace(/\s+/g, '_')}`,
        name: displayName,
        canonicalTag,
        group,
        side,
        zIndex: seq,
        left: layerLeft,
        top: layerTop,
        width: layerCanvas.width,
        height: layerCanvas.height,
        canvasWidth,
        canvasHeight,
        opacity: Math.max(0, Math.min(1, nodeOpacity)),
        visible: nodeVisible,
        selected: true,
        canvas: layerCanvas,
        thumbnailUrl: createThumbnail(layerCanvas),
      })
    }
  }

  walk(psd.children, 1, true, '')

  if (rawLayers.length === 0) {
    throw new Error('Tidak ditemukan layer gambar RGBA yang valid di dalam PSD ini.')
  }

  const baseName = fileName.replace(/\.(psd|psb)$/i, '') || 'untitled'
  return {
    id: `proj_${Date.now()}`,
    name: baseName,
    sourceType,
    canvasWidth,
    canvasHeight,
    layers: rawLayers,
  }
}

export async function parsePsdFile(file: File): Promise<ProjectDocument> {
  if (file.size > MAX_PSD_BYTES) {
    throw new Error('Ukuran file PSD melebihi batas aman 64 MB.')
  }
  const buffer = await file.arrayBuffer()
  return parsePsdBuffer(buffer, file.name, 'psd')
}

function loadImageFromBlob(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('Gagal mendekode gambar PNG dari arsip ZIP.'))
    }
    img.src = url
  })
}

export async function parseZipProject(file: File): Promise<ProjectDocument> {
  if (file.size > MAX_PSD_BYTES) {
    throw new Error('Ukuran file ZIP melebihi batas aman 64 MB.')
  }
  const bytes = new Uint8Array(await file.arrayBuffer())
  const entries = unzipSync(bytes)

  const manifestEntry = entries['manifest.json']
  let manifest: ZipManifest | null = null
  if (manifestEntry) {
    try {
      manifest = JSON.parse(strFromU8(manifestEntry)) as ZipManifest
    } catch {
      manifest = null
    }
  }

  const layers: LayerItem[] = []
  let canvasWidth = manifest?.canvasWidth ?? 0
  let canvasHeight = manifest?.canvasHeight ?? 0

  if (manifest && Array.isArray(manifest.layers) && manifest.layers.length > 0) {
    const sorted = [...manifest.layers].sort((a, b) => a.zIndex - b.zIndex)
    for (let idx = 0; idx < sorted.length; idx++) {
      const meta = sorted[idx]
      const pngBytes = entries[meta.file]
      if (!pngBytes) continue
      const img = await loadImageFromBlob(new Blob([new Uint8Array(pngBytes)], { type: 'image/png' }))
      const fullCanvas = document.createElement('canvas')
      fullCanvas.width = img.width
      fullCanvas.height = img.height
      const ctx = fullCanvas.getContext('2d')
      if (!ctx) continue
      ctx.drawImage(img, 0, 0)

      let finalCanvas = fullCanvas
      let left = meta.left
      let top = meta.top

      if (manifest.exportMode === 'original') {
        const trimmed = computeTrimmedBounds(fullCanvas)
        if (!trimmed) continue
        finalCanvas = cropCanvas(fullCanvas, trimmed.left, trimmed.top, trimmed.width, trimmed.height)
        left = trimmed.left
        top = trimmed.top
      }

      const { canonicalTag, group, side } = classifyLayerName(meta.name)
      layers.push({
        id: `zip_layer_${idx + 1}`,
        name: meta.name,
        canonicalTag: meta.canonicalTag || canonicalTag,
        group: meta.group || group,
        side: meta.side || side,
        zIndex: idx + 1,
        left,
        top,
        width: finalCanvas.width,
        height: finalCanvas.height,
        canvasWidth: canvasWidth || img.width,
        canvasHeight: canvasHeight || img.height,
        opacity: meta.opacity ?? 1,
        visible: meta.visible ?? true,
        selected: true,
        canvas: finalCanvas,
        thumbnailUrl: createThumbnail(finalCanvas),
      })
    }
  } else {
    // Generic ZIP of numbered PNG files without manifest.json
    const pngNames = Object.keys(entries)
      .filter((k) => k.toLowerCase().endsWith('.png') && !k.startsWith('__MACOSX/'))
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))

    for (let idx = 0; idx < pngNames.length; idx++) {
      const entryName = pngNames[idx]
      const img = await loadImageFromBlob(new Blob([new Uint8Array(entries[entryName])], { type: 'image/png' }))
      if (!canvasWidth) canvasWidth = img.width
      if (!canvasHeight) canvasHeight = img.height

      const fullCanvas = document.createElement('canvas')
      fullCanvas.width = img.width
      fullCanvas.height = img.height
      const ctx = fullCanvas.getContext('2d')
      if (!ctx) continue
      ctx.drawImage(img, 0, 0)

      const trimmed = computeTrimmedBounds(fullCanvas)
      if (!trimmed) continue
      const finalCanvas = cropCanvas(fullCanvas, trimmed.left, trimmed.top, trimmed.width, trimmed.height)
      const baseLayerName = entryName.split('/').pop()!.replace(/\.png$/i, '').replace(/^\d+[_-]/, '').replace(/_/g, ' ')
      const { canonicalTag, group, side } = classifyLayerName(baseLayerName)

      layers.push({
        id: `zip_layer_${idx + 1}`,
        name: baseLayerName || `Layer ${idx + 1}`,
        canonicalTag,
        group,
        side,
        zIndex: idx + 1,
        left: trimmed.left,
        top: trimmed.top,
        width: finalCanvas.width,
        height: finalCanvas.height,
        canvasWidth,
        canvasHeight,
        opacity: 1,
        visible: true,
        selected: true,
        canvas: finalCanvas,
        thumbnailUrl: createThumbnail(finalCanvas),
      })
    }
  }

  if (layers.length === 0) {
    throw new Error('Tidak ditemukan layer PNG transparan di dalam file ZIP ini.')
  }

  const baseName = manifest?.projectName || file.name.replace(/\.zip$/i, '') || 'zip-project'
  return {
    id: `proj_${Date.now()}`,
    name: baseName,
    sourceType: 'zip',
    canvasWidth: canvasWidth || 768,
    canvasHeight: canvasHeight || 1024,
    layers,
  }
}
