import { generateLayerMesh, type LayerMesh2D } from './meshGen'
import type { CanvasBackgroundMode, LayerItem, ProjectDocument } from '../types/studio'

const MESH_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_position;
layout(location = 1) in vec2 a_uv;

uniform vec2 u_canvasSize;
uniform float u_zoom;
uniform vec2 u_pan;

out vec2 v_uv;

void main() {
  vec2 centered = (a_position - u_canvasSize * 0.5) * u_zoom + u_pan;
  vec2 ndc = vec2(
    centered.x / (u_canvasSize.x * 0.5),
    -centered.y / (u_canvasSize.y * 0.5)
  );
  gl_Position = vec4(ndc, 0.0, 1.0);
  v_uv = a_uv;
}
`

const MESH_FRAG = `#version 300 es
precision highp float;

uniform sampler2D u_texture;
uniform float u_opacity;
uniform float u_alphaCutoff;

in vec2 v_uv;
out vec4 outColor;

void main() {
  vec4 tex = texture(u_texture, v_uv);
  if (u_alphaCutoff > 0.0 && tex.a < u_alphaCutoff) {
    discard;
  }
  outColor = vec4(tex.rgb * tex.a * u_opacity, tex.a * u_opacity);
}
`

const WIRE_VERT = `#version 300 es
precision highp float;

layout(location = 0) in vec2 a_position;

uniform vec2 u_canvasSize;
uniform float u_zoom;
uniform vec2 u_pan;

void main() {
  vec2 centered = (a_position - u_canvasSize * 0.5) * u_zoom + u_pan;
  vec2 ndc = vec2(
    centered.x / (u_canvasSize.x * 0.5),
    -centered.y / (u_canvasSize.y * 0.5)
  );
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`

const WIRE_FRAG = `#version 300 es
precision highp float;

uniform vec4 u_color;
out vec4 outColor;

void main() {
  outColor = u_color;
}
`

interface LayerGpuState {
  layer: LayerItem
  mesh: LayerMesh2D
  vao: WebGLVertexArrayObject
  vbo: WebGLBuffer
  ibo: WebGLBuffer
  edgeIbo: WebGLBuffer
  texture: WebGLTexture
  interleaved: Float32Array
  deformedPositions: Float32Array
  stencilRole: 'none' | 'eyewhite' | 'irides'
  stencilId: number
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('WebGL shader creation failed.')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error'
    gl.deleteShader(shader)
    throw new Error(log)
  }
  return shader
}

function linkProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc)
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc)
  const prog = gl.createProgram()
  if (!prog) throw new Error('WebGL program creation failed.')
  gl.attachShader(prog, vs)
  gl.attachShader(prog, fs)
  gl.linkProgram(prog)
  gl.deleteShader(vs)
  gl.deleteShader(fs)
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'Unknown shader link error'
    gl.deleteProgram(prog)
    throw new Error(log)
  }
  return prog
}

function hexToRgb01(hex: string): [number, number, number] {
  const cleaned = hex.replace('#', '')
  const num = parseInt(cleaned.length === 3 ? cleaned.split('').map((c) => c + c).join('') : cleaned, 16)
  if (Number.isNaN(num)) return [0.09, 0.1, 0.12]
  return [((num >> 16) & 255) / 255, ((num >> 8) & 255) / 255, (num & 255) / 255]
}

/**
 * Downscales layer texture to max 1024x1024 on mobile devices (Blueprint Section 6)
 * so 3-4 GB RAM phones never trigger OOM/tab reloads.
 */
function prepareTextureSource(source: HTMLCanvasElement, maxTexSize: number): HTMLCanvasElement {
  if (source.width <= maxTexSize && source.height <= maxTexSize) return source
  const scale = Math.min(maxTexSize / source.width, maxTexSize / source.height)
  const resized = document.createElement('canvas')
  resized.width = Math.max(1, Math.round(source.width * scale))
  resized.height = Math.max(1, Math.round(source.height * scale))
  const ctx = resized.getContext('2d')
  if (ctx) {
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(source, 0, 0, resized.width, resized.height)
  }
  return resized
}

export class WebGL2DMotionRenderer {
  private gl: WebGL2RenderingContext
  private meshProgram: WebGLProgram
  private wireProgram: WebGLProgram
  private parts: LayerGpuState[] = []
  private canvasWidth = 768
  private canvasHeight = 1024
  private disposed = false

  private uMeshCanvasSize: WebGLUniformLocation | null
  private uMeshZoom: WebGLUniformLocation | null
  private uMeshPan: WebGLUniformLocation | null
  private uMeshOpacity: WebGLUniformLocation | null
  private uMeshAlphaCutoff: WebGLUniformLocation | null
  private uMeshTex: WebGLUniformLocation | null

  private uWireCanvasSize: WebGLUniformLocation | null
  private uWireZoom: WebGLUniformLocation | null
  private uWirePan: WebGLUniformLocation | null
  private uWireColor: WebGLUniformLocation | null

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: true,
      stencil: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    })
    if (!gl) {
      throw new Error('Browser tidak mendukung WebGL2.')
    }
    this.gl = gl
    this.meshProgram = linkProgram(gl, MESH_VERT, MESH_FRAG)
    this.wireProgram = linkProgram(gl, WIRE_VERT, WIRE_FRAG)

    this.uMeshCanvasSize = gl.getUniformLocation(this.meshProgram, 'u_canvasSize')
    this.uMeshZoom = gl.getUniformLocation(this.meshProgram, 'u_zoom')
    this.uMeshPan = gl.getUniformLocation(this.meshProgram, 'u_pan')
    this.uMeshOpacity = gl.getUniformLocation(this.meshProgram, 'u_opacity')
    this.uMeshAlphaCutoff = gl.getUniformLocation(this.meshProgram, 'u_alphaCutoff')
    this.uMeshTex = gl.getUniformLocation(this.meshProgram, 'u_texture')

    this.uWireCanvasSize = gl.getUniformLocation(this.wireProgram, 'u_canvasSize')
    this.uWireZoom = gl.getUniformLocation(this.wireProgram, 'u_zoom')
    this.uWirePan = gl.getUniformLocation(this.wireProgram, 'u_pan')
    this.uWireColor = gl.getUniformLocation(this.wireProgram, 'u_color')

    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  }

  public clearProjectResources(): void {
    const { gl } = this
    for (const part of this.parts) {
      gl.deleteTexture(part.texture)
      gl.deleteBuffer(part.vbo)
      gl.deleteBuffer(part.ibo)
      gl.deleteBuffer(part.edgeIbo)
      gl.deleteVertexArray(part.vao)
    }
    this.parts = []
  }

  public loadProject(project: ProjectDocument): void {
    this.clearProjectResources()
    const { gl } = this
    this.canvasWidth = project.canvasWidth
    this.canvasHeight = project.canvasHeight

    const isMobile =
      typeof window !== 'undefined' &&
      (window.innerWidth <= 820 || 'ontouchstart' in window)
    const maxTexSize = isMobile ? 1024 : Math.min(2048, gl.getParameter(gl.MAX_TEXTURE_SIZE))

    const ordered = [...project.layers].sort((a, b) => a.zIndex - b.zIndex)

    for (const layer of ordered) {
      const mesh = generateLayerMesh(layer)
      const n = mesh.vertexCount
      const interleaved = new Float32Array(n * 4)
      const deformedPositions = new Float32Array(mesh.restPositions)

      for (let i = 0; i < n; i++) {
        interleaved[i * 4] = mesh.restPositions[i * 2]
        interleaved[i * 4 + 1] = mesh.restPositions[i * 2 + 1]
        interleaved[i * 4 + 2] = mesh.uvs[i * 2]
        interleaved[i * 4 + 3] = mesh.uvs[i * 2 + 1]
      }

      const vao = gl.createVertexArray()!
      const vbo = gl.createBuffer()!
      const ibo = gl.createBuffer()!
      const edgeIbo = gl.createBuffer()!
      const texture = gl.createTexture()!

      gl.bindVertexArray(vao)

      gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
      gl.bufferData(gl.ARRAY_BUFFER, interleaved, gl.DYNAMIC_DRAW)

      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0)
      gl.enableVertexAttribArray(1)
      gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8)

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW)

      gl.bindVertexArray(null)

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, edgeIbo)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.edgeIndices, gl.STATIC_DRAW)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null)

      const texSource = prepareTextureSource(layer.canvas, maxTexSize)
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 0)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texSource)
      gl.bindTexture(gl.TEXTURE_2D, null)

      let stencilRole: LayerGpuState['stencilRole'] = 'none'
      if (layer.group === 'eye_white') stencilRole = 'eyewhite'
      else if (layer.group === 'eye_iris') stencilRole = 'irides'

      const stencilId = layer.side === 'left' ? 2 : layer.side === 'right' ? 3 : 1

      this.parts.push({
        layer,
        mesh,
        vao,
        vbo,
        ibo,
        edgeIbo,
        texture,
        interleaved,
        deformedPositions,
        stencilRole,
        stencilId,
      })
    }
  }

  public getParts(): ReadonlyArray<{ layer: LayerItem; mesh: LayerMesh2D; deformedPositions: Float32Array }> {
    return this.parts
  }

  public render(options: {
    visibilityMap: Map<string, boolean>
    backgroundMode: CanvasBackgroundMode
    solidBgColor: string
    zoom?: number
    panX?: number
    panY?: number
    showMeshOverlay?: boolean
    selectedLayerId?: string | null
    deformPart: (layer: LayerItem, mesh: LayerMesh2D, outPositions: Float32Array) => void
  }): void {
    if (this.disposed) return
    const { gl } = this
    const {
      visibilityMap,
      backgroundMode,
      solidBgColor,
      zoom = 1,
      panX = 0,
      panY = 0,
      showMeshOverlay = false,
      selectedLayerId = null,
      deformPart,
    } = options

    gl.viewport(0, 0, gl.canvas.width, gl.canvas.height)
    gl.clearStencil(0)
    if (backgroundMode === 'greenscreen') {
      gl.clearColor(0, 1, 0, 1)
    } else if (backgroundMode === 'solid') {
      const [r, g, b] = hexToRgb01(solidBgColor)
      gl.clearColor(r, g, b, 1)
    } else {
      gl.clearColor(0, 0, 0, 0)
    }
    gl.clear(gl.COLOR_BUFFER_BIT | gl.STENCIL_BUFFER_BIT)

    // Pre-check which eye sides actually have a visible eyewhite layer for stencil clipping
    const activeEyeWhiteSides = new Set<number>()
    for (const part of this.parts) {
      if (part.stencilRole === 'eyewhite' && (visibilityMap.get(part.layer.id) ?? part.layer.visible)) {
        activeEyeWhiteSides.add(part.stencilId)
      }
    }

    gl.useProgram(this.meshProgram)
    gl.uniform2f(this.uMeshCanvasSize, this.canvasWidth, this.canvasHeight)
    gl.uniform1f(this.uMeshZoom, zoom)
    gl.uniform2f(this.uMeshPan, panX, panY)
    gl.uniform1i(this.uMeshTex, 0)

    for (const part of this.parts) {
      const visible = visibilityMap.get(part.layer.id) ?? part.layer.visible
      if (!visible) continue

      deformPart(part.layer, part.mesh, part.deformedPositions)

      // Update dynamic VBO positions while preserving UVs
      const n = part.mesh.vertexCount
      for (let i = 0; i < n; i++) {
        part.interleaved[i * 4] = part.deformedPositions[i * 2]
        part.interleaved[i * 4 + 1] = part.deformedPositions[i * 2 + 1]
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, part.vbo)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, part.interleaved)

      // Eye clipping via WebGL Stencil Buffer (adapted from StretchyStudio)
      if (part.stencilRole === 'eyewhite') {
        gl.enable(gl.STENCIL_TEST)
        gl.stencilMask(0xff)
        gl.stencilFunc(gl.ALWAYS, part.stencilId, 0xff)
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE)
        gl.uniform1f(this.uMeshAlphaCutoff, 0.08)
      } else if (part.stencilRole === 'irides' && activeEyeWhiteSides.has(part.stencilId)) {
        gl.enable(gl.STENCIL_TEST)
        gl.stencilMask(0x00)
        gl.stencilFunc(gl.EQUAL, part.stencilId, 0xff)
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
        gl.uniform1f(this.uMeshAlphaCutoff, 0.0)
      } else if (part.stencilRole === 'irides' && activeEyeWhiteSides.has(1)) {
        gl.enable(gl.STENCIL_TEST)
        gl.stencilMask(0x00)
        gl.stencilFunc(gl.EQUAL, 1, 0xff)
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP)
        gl.uniform1f(this.uMeshAlphaCutoff, 0.0)
      } else {
        gl.disable(gl.STENCIL_TEST)
        gl.uniform1f(this.uMeshAlphaCutoff, 0.0)
      }

      gl.uniform1f(this.uMeshOpacity, part.layer.opacity)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, part.texture)
      gl.bindVertexArray(part.vao)
      gl.drawElements(gl.TRIANGLES, part.mesh.indices.length, gl.UNSIGNED_SHORT, 0)
    }

    gl.disable(gl.STENCIL_TEST)
    gl.stencilMask(0xff)

    // Optional wireframe mesh overlay (Phase 5 Manual Rig toggle `Mesh`)
    if (showMeshOverlay) {
      gl.useProgram(this.wireProgram)
      gl.uniform2f(this.uWireCanvasSize, this.canvasWidth, this.canvasHeight)
      gl.uniform1f(this.uWireZoom, zoom)
      gl.uniform2f(this.uWirePan, panX, panY)

      for (const part of this.parts) {
        const visible = visibilityMap.get(part.layer.id) ?? part.layer.visible
        if (!visible || part.mesh.edgeIndices.length === 0) continue
        const isSelected = selectedLayerId === part.layer.id
        gl.uniform4f(
          this.uWireColor,
          isSelected ? 0.98 : 0.18,
          isSelected ? 0.34 : 0.77,
          isSelected ? 0.22 : 0.71,
          isSelected ? 0.65 : 0.24
        )
        gl.bindVertexArray(part.vao)
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.edgeIbo)
        gl.drawElements(gl.LINES, part.mesh.edgeIndices.length, gl.UNSIGNED_SHORT, 0)
        // Restore main triangle IBO on VAO
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.ibo)
      }
      gl.bindVertexArray(null)
    }
  }

  public dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.clearProjectResources()
    this.gl.deleteProgram(this.meshProgram)
    this.gl.deleteProgram(this.wireProgram)
  }
}
