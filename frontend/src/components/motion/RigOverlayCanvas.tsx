import { useRef, useState, type PointerEvent } from 'react'
import { inferCharacterAnchors } from '../../engine/layerMapper'
import { getEffectiveArmBone, inferDefaultPivot } from '../../engine/rigAssistant'
import { useStudioStore } from '../../store/useStudioStore'
import type { RigPoint } from '../../types/studio'

type DragTarget =
  | { kind: 'bone'; layerId: string; joint: 'shoulder' | 'elbow' | 'wrist' }
  | { kind: 'pivot'; layerId: string }

export function RigOverlayCanvas() {
  const {
    project,
    motionSubTab,
    rigOverlays,
    rigBones,
    rigPivots,
    selectedRigLayerId,
    rigWizardStep,
    rigDraftPoints,
    pushRigWizardPoint,
    setLayerRigBone,
    setLayerPivot,
  } = useStudioStore()

  const svgRef = useRef<SVGSVGElement>(null)
  const [dragTarget, setDragTarget] = useState<DragTarget | null>(null)

  if (!project) return null
  const isRigActive = motionSubTab === 'rig'
  if (
    !isRigActive &&
    !rigOverlays.showBounds &&
    !rigOverlays.showBone &&
    !rigOverlays.showPivot
  ) {
    return null
  }
  // Only show interactive rig overlays when on Rig tab (keeps playback clean on other tabs)
  if (!isRigActive) return null

  const anchors = inferCharacterAnchors(project.layers, project.canvasWidth, project.canvasHeight)

  const clientToCanvas = (clientX: number, clientY: number): RigPoint => {
    const svg = svgRef.current
    if (!svg) return { x: 0, y: 0 }
    const rect = svg.getBoundingClientRect()
    const nx = (clientX - rect.left) / Math.max(1, rect.width)
    const ny = (clientY - rect.top) / Math.max(1, rect.height)
    return {
      x: Math.round(Math.max(0, Math.min(project.canvasWidth, nx * project.canvasWidth))),
      y: Math.round(Math.max(0, Math.min(project.canvasHeight, ny * project.canvasHeight))),
    }
  }

  const handleSvgPointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (rigWizardStep !== 'idle') {
      e.preventDefault()
      const pt = clientToCanvas(e.clientX, e.clientY)
      pushRigWizardPoint(pt)
    }
  }

  const handleSvgPointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!dragTarget) return
    e.preventDefault()
    const pt = clientToCanvas(e.clientX, e.clientY)
    if (dragTarget.kind === 'bone') {
      const layer = project.layers.find((l) => l.id === dragTarget.layerId)
      if (!layer) return
      const current = getEffectiveArmBone(layer, anchors.centerX, rigBones)
      setLayerRigBone(layer.id, {
        ...current,
        [dragTarget.joint]: pt,
      })
    } else if (dragTarget.kind === 'pivot') {
      setLayerPivot(dragTarget.layerId, pt)
    }
  }

  const handleSvgPointerUp = () => {
    setDragTarget(null)
  }

  const selectedLayer = project.layers.find((l) => l.id === selectedRigLayerId) ?? null
  const armLayers = project.layers.filter(
    (l) => l.visible && (l.group === 'arm' || Boolean(rigBones[l.id]))
  )

  return (
    <svg
      ref={svgRef}
      viewBox={`0 0 ${project.canvasWidth} ${project.canvasHeight}`}
      onPointerDown={handleSvgPointerDown}
      onPointerMove={handleSvgPointerMove}
      onPointerUp={handleSvgPointerUp}
      onPointerCancel={handleSvgPointerUp}
      className={`absolute inset-0 h-full w-full touch-none ${
        rigWizardStep !== 'idle' ? 'cursor-crosshair' : 'cursor-default'
      }`}
      aria-label="Overlay Manual Rig"
    >
      {/* Bounding boxes (`Batas`) */}
      {rigOverlays.showBounds &&
        project.layers
          .filter((l) => l.visible)
          .map((l) => {
            const isSel = l.id === selectedRigLayerId
            return (
              <rect
                key={`bounds_${l.id}`}
                x={l.left}
                y={l.top}
                width={l.width}
                height={l.height}
                fill="none"
                stroke={isSel ? '#F95738' : 'rgba(255,255,255,0.25)'}
                strokeWidth={isSel ? 3 : 1.5}
                strokeDasharray={isSel ? 'none' : '8 6'}
              />
            )
          })}

      {/* Pivot markers (`Pivot`) */}
      {rigOverlays.showPivot && selectedLayer && (
        (() => {
          const pivot = rigPivots[selectedLayer.id] ?? inferDefaultPivot(selectedLayer, anchors.centerX)
          return (
            <g
              onPointerDown={(e) => {
                if (rigWizardStep !== 'idle') return
                e.stopPropagation()
                ;(e.target as Element).setPointerCapture?.(e.pointerId)
                setDragTarget({ kind: 'pivot', layerId: selectedLayer.id })
              }}
              className="cursor-grab"
            >
              <circle cx={pivot.x} cy={pivot.y} r={14} fill="rgba(46,196,182,0.22)" stroke="#2EC4B6" strokeWidth={2.5} />
              <line x1={pivot.x - 18} y1={pivot.y} x2={pivot.x + 18} y2={pivot.y} stroke="#2EC4B6" strokeWidth={2} />
              <line x1={pivot.x} y1={pivot.y - 18} x2={pivot.x} y2={pivot.y + 18} stroke="#2EC4B6" strokeWidth={2} />
            </g>
          )
        })()
      )}

      {/* Arm Bones (`Bone`) */}
      {rigOverlays.showBone &&
        armLayers.map((layer) => {
          const bone = getEffectiveArmBone(layer, anchors.centerX, rigBones)
          const isSel = layer.id === selectedRigLayerId
          const stroke = isSel ? '#F95738' : '#F59E0B'
          return (
            <g key={`bone_${layer.id}`} opacity={isSel ? 1 : 0.65}>
              <line
                x1={bone.shoulder.x}
                y1={bone.shoulder.y}
                x2={bone.elbow.x}
                y2={bone.elbow.y}
                stroke={stroke}
                strokeWidth={isSel ? 6 : 4}
                strokeLinecap="round"
                strokeDasharray={bone.detachedShoulder ? '10 8' : 'none'}
              />
              <line
                x1={bone.elbow.x}
                y1={bone.elbow.y}
                x2={bone.wrist.x}
                y2={bone.wrist.y}
                stroke={stroke}
                strokeWidth={isSel ? 5 : 3.5}
                strokeLinecap="round"
              />

              {(['shoulder', 'elbow', 'wrist'] as const).map((joint, idx) => {
                const pt = bone[joint]
                const labels = ['Bahu', 'Siku', 'Tangan']
                return (
                  <g
                    key={joint}
                    onPointerDown={(e) => {
                      if (rigWizardStep !== 'idle') return
                      e.stopPropagation()
                      ;(e.target as Element).setPointerCapture?.(e.pointerId)
                      setDragTarget({ kind: 'bone', layerId: layer.id, joint })
                    }}
                    className="cursor-grab"
                  >
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={isSel ? 13 : 9}
                      fill="#111214"
                      stroke={stroke}
                      strokeWidth={4}
                    />
                    {isSel && (
                      <text
                        x={pt.x + 18}
                        y={pt.y + 5}
                        fill="#FFFFFF"
                        stroke="#111214"
                        strokeWidth={4}
                        paintOrder="stroke"
                        fontSize={18}
                        fontWeight={600}
                      >
                        {labels[idx]}
                      </text>
                    )}
                  </g>
                )
              })}
            </g>
          )
        })}

      {/* Draft points during 3-point tap wizard */}
      {rigWizardStep !== 'idle' && (
        <g>
          {rigDraftPoints.shoulder && (
            <circle
              cx={rigDraftPoints.shoulder.x}
              cy={rigDraftPoints.shoulder.y}
              r={14}
              fill="#F95738"
              stroke="#FFFFFF"
              strokeWidth={3}
            />
          )}
          {rigDraftPoints.shoulder && rigDraftPoints.elbow && (
            <>
              <line
                x1={rigDraftPoints.shoulder.x}
                y1={rigDraftPoints.shoulder.y}
                x2={rigDraftPoints.elbow.x}
                y2={rigDraftPoints.elbow.y}
                stroke="#F95738"
                strokeWidth={5}
              />
              <circle
                cx={rigDraftPoints.elbow.x}
                cy={rigDraftPoints.elbow.y}
                r={14}
                fill="#2EC4B6"
                stroke="#FFFFFF"
                strokeWidth={3}
              />
            </>
          )}
        </g>
      )}
    </svg>
  )
}
