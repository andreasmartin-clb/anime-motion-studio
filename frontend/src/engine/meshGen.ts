import type { LayerItem } from '../types/studio'

export interface LayerMesh2D {
  layerId: string
  /** Number of vertices */
  vertexCount: number
  /** Rest positions in full canvas pixel space: [x0, y0, x1, y1, ...] */
  restPositions: Float32Array
  /** Normalized local coords inside the layer bounding box: [lu0, lv0, ...] in [0, 1] */
  localCoords: Float32Array
  /** Texture UVs: [u0, v0, u1, v1, ...] in [0, 1] */
  uvs: Float32Array
  /** Triangle index buffer */
  indices: Uint16Array
  /** Wireframe line-pair index buffer for optional Mesh overlay */
  edgeIndices: Uint16Array
}

/**
 * Generates an alpha-aware 2D triangulated grid mesh per layer (adapted from StretchyStudio
 * triangulation principles, tuned for 60 FPS organic vertex deformation on mobile GPUs).
 *
 * Empty transparent cells are skipped while keeping a 1-cell safety margin so anti-aliased
 * pixels along the silhouette are never clipped.
 */
export function generateLayerMesh(layer: LayerItem): LayerMesh2D {
  const { width, height, left, top, group } = layer

  // Choose grid density by deformation need (higher for flowing hair/cloth & bent arms)
  let targetCols = 10
  let targetRows = 12
  if (group === 'hair_cloth') {
    targetCols = 14
    targetRows = 18
  } else if (group === 'arm') {
    targetCols = 10
    targetRows = 16
  } else if (group === 'eye_white' || group === 'eye_iris' || group === 'eye_lash' || group === 'eye_brow') {
    targetCols = 6
    targetRows = 6
  } else if (group === 'head_face') {
    targetCols = 8
    targetRows = 10
  }

  const cols = Math.max(2, Math.min(targetCols, Math.ceil(width / 12)))
  const rows = Math.max(2, Math.min(targetRows, Math.ceil(height / 12)))

  // Read alpha channel once to prune fully empty cells
  const ctx = layer.canvas.getContext('2d', { willReadFrequently: true })
  const imgData = ctx ? ctx.getImageData(0, 0, width, height).data : null

  const cellActive = new Uint8Array(cols * rows)
  let anyActive = false

  if (imgData) {
    for (let r = 0; r < rows; r++) {
      const y0 = Math.floor((r / rows) * height)
      const y1 = Math.max(y0 + 1, Math.floor(((r + 1) / rows) * height))
      for (let c = 0; c < cols; c++) {
        const x0 = Math.floor((c / cols) * width)
        const x1 = Math.max(x0 + 1, Math.floor(((c + 1) / cols) * width))
        const stepX = Math.max(1, Math.floor((x1 - x0) / 4))
        const stepY = Math.max(1, Math.floor((y1 - y0) / 4))
        let hasPixel = false
        for (let y = y0; y < y1 && !hasPixel; y += stepY) {
          const rowOff = y * width * 4
          for (let x = x0; x < x1; x += stepX) {
            if (imgData[rowOff + x * 4 + 3] > 4) {
              hasPixel = true
              break
            }
          }
        }
        if (hasPixel) {
          cellActive[r * cols + c] = 1
          anyActive = true
        }
      }
    }
  }

  // Dilate active cells by 1 neighbor to preserve smooth outer edges
  const dilated = new Uint8Array(cols * rows)
  if (!anyActive) {
    dilated.fill(1)
  } else {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!cellActive[r * cols + c]) continue
        for (let dr = -1; dr <= 1; dr++) {
          const nr = r + dr
          if (nr < 0 || nr >= rows) continue
          for (let dc = -1; dc <= 1; dc++) {
            const nc = c + dc
            if (nc < 0 || nc >= cols) continue
            dilated[nr * cols + nc] = 1
          }
        }
      }
    }
  }

  const gridVertCols = cols + 1
  const vertIndexMap = new Int32Array((cols + 1) * (rows + 1)).fill(-1)
  const restPosList: number[] = []
  const localCoordList: number[] = []
  const uvList: number[] = []
  const triIndices: number[] = []
  const edgeSet = new Set<string>()
  const edgeList: number[] = []

  const getOrCreateVert = (gc: number, gr: number): number => {
    const key = gr * gridVertCols + gc
    const existing = vertIndexMap[key]
    if (existing !== -1) return existing
    const lu = gc / cols
    const lv = gr / rows
    const idx = restPosList.length / 2
    vertIndexMap[key] = idx
    restPosList.push(left + lu * width, top + lv * height)
    localCoordList.push(lu, lv)
    uvList.push(lu, lv)
    return idx
  }

  const addEdge = (a: number, b: number) => {
    const lo = a < b ? a : b
    const hi = a < b ? b : a
    const key = `${lo}_${hi}`
    if (!edgeSet.has(key)) {
      edgeSet.add(key)
      edgeList.push(lo, hi)
    }
  }

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!dilated[r * cols + c]) continue
      const v00 = getOrCreateVert(c, r)
      const v10 = getOrCreateVert(c + 1, r)
      const v01 = getOrCreateVert(c, r + 1)
      const v11 = getOrCreateVert(c + 1, r + 1)

      triIndices.push(v00, v10, v11)
      triIndices.push(v00, v11, v01)

      addEdge(v00, v10)
      addEdge(v10, v11)
      addEdge(v11, v01)
      addEdge(v01, v00)
      addEdge(v00, v11)
    }
  }

  return {
    layerId: layer.id,
    vertexCount: restPosList.length / 2,
    restPositions: new Float32Array(restPosList),
    localCoords: new Float32Array(localCoordList),
    uvs: new Float32Array(uvList),
    indices: new Uint16Array(triIndices),
    edgeIndices: new Uint16Array(edgeList),
  }
}
