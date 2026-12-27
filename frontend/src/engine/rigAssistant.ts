import type { LayerItem, LayerRigBone, ProjectDocument, RigExportFile, RigPoint } from '../types/studio'

/**
 * Heuristically infers a 3-point arm/limb rig (shoulder -> elbow -> wrist)
 * from a layer's bounding box and character horizontal centerline.
 */
export function inferDefaultArmBone(layer: LayerItem, centerX: number): LayerRigBone {
  const layerCenterX = layer.left + layer.width * 0.5
  const isLeftSide = layer.side === 'left' || (layer.side === 'center' && layerCenterX < centerX)

  const shoulderX = isLeftSide
    ? layer.left + layer.width * 0.78
    : layer.left + layer.width * 0.22
  const shoulderY = layer.top + layer.height * 0.1

  const elbowX = isLeftSide
    ? layer.left + layer.width * 0.44
    : layer.left + layer.width * 0.56
  const elbowY = layer.top + layer.height * 0.52

  const wristX = isLeftSide
    ? layer.left + layer.width * 0.28
    : layer.left + layer.width * 0.72
  const wristY = layer.top + layer.height * 0.88

  return {
    layerId: layer.id,
    shoulder: { x: Math.round(shoulderX), y: Math.round(shoulderY) },
    elbow: { x: Math.round(elbowX), y: Math.round(elbowY) },
    wrist: { x: Math.round(wristX), y: Math.round(wristY) },
    detachedShoulder: false,
  }
}

export function inferDefaultPivot(layer: LayerItem, centerX: number): RigPoint {
  if (layer.group === 'arm') {
    return inferDefaultArmBone(layer, centerX).shoulder
  }
  if (layer.group === 'hair_cloth') {
    return {
      x: Math.round(layer.left + layer.width * 0.5),
      y: Math.round(layer.top + layer.height * 0.12),
    }
  }
  if (layer.group === 'head_face') {
    return {
      x: Math.round(layer.left + layer.width * 0.5),
      y: Math.round(layer.top + layer.height * 0.9),
    }
  }
  return {
    x: Math.round(layer.left + layer.width * 0.5),
    y: Math.round(layer.top + layer.height * 0.5),
  }
}

export function getEffectiveArmBone(
  layer: LayerItem,
  centerX: number,
  customBones: Record<string, LayerRigBone>
): LayerRigBone {
  return customBones[layer.id] ?? inferDefaultArmBone(layer, centerX)
}

export function serializeRigConfig(
  project: ProjectDocument,
  bones: Record<string, LayerRigBone>,
  pivots: Record<string, RigPoint>
): string {
  const payload: RigExportFile = {
    version: 1,
    projectName: project.name,
    canvasWidth: project.canvasWidth,
    canvasHeight: project.canvasHeight,
    bones,
    pivots,
  }
  return JSON.stringify(payload, null, 2)
}

export function parseRigConfigJson(
  jsonText: string,
  project: ProjectDocument
): { bones: Record<string, LayerRigBone>; pivots: Record<string, RigPoint> } {
  const parsed = JSON.parse(jsonText) as Partial<RigExportFile>
  if (!parsed || parsed.version !== 1 || typeof parsed.bones !== 'object') {
    throw new Error('Format file .rig.json tidak valid.')
  }

  const validLayerIds = new Set(project.layers.map((l) => l.id))
  const bones: Record<string, LayerRigBone> = {}
  const pivots: Record<string, RigPoint> = {}

  for (const [id, bone] of Object.entries(parsed.bones ?? {})) {
    if (!validLayerIds.has(id) || !bone?.shoulder || !bone?.elbow || !bone?.wrist) continue
    bones[id] = {
      layerId: id,
      shoulder: { x: Number(bone.shoulder.x) || 0, y: Number(bone.shoulder.y) || 0 },
      elbow: { x: Number(bone.elbow.x) || 0, y: Number(bone.elbow.y) || 0 },
      wrist: { x: Number(bone.wrist.x) || 0, y: Number(bone.wrist.y) || 0 },
      detachedShoulder: Boolean(bone.detachedShoulder),
    }
  }

  for (const [id, pt] of Object.entries(parsed.pivots ?? {})) {
    if (!validLayerIds.has(id) || !pt) continue
    pivots[id] = { x: Number(pt.x) || 0, y: Number(pt.y) || 0 }
  }

  return { bones, pivots }
}
