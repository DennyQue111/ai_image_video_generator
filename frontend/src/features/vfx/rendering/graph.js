export function interpolateValue(base, keyframes, frame) {
  const frames = Object.entries(keyframes || {}).map(([at, value]) => ({ frame: Number(at), value })).sort((a, b) => a.frame - b.frame)
  if (!frames.length) return base
  const before = [...frames].reverse().find((item) => item.frame <= frame)
  const after = frames.find((item) => item.frame >= frame)
  if (!before) return frames[0].value
  if (!after || before.frame === after.frame || typeof before.value !== 'number' || typeof after.value !== 'number') return before.value
  const progress = (frame - before.frame) / (after.frame - before.frame)
  return before.value + (after.value - before.value) * progress
}

export function resolveLayer(nodeId, nodes, edges, visited = new Set()) {
  if (!nodeId || visited.has(nodeId)) return null
  const node = nodes.find((item) => item.id === nodeId)
  if (!node) return null
  const nextVisited = new Set(visited).add(nodeId)
  if (node.type === 'vfxText') {
    const maskEdge = edges.find((edge) => edge.target === nodeId && edge.targetHandle === 'mask-in')
    const maskNode = maskEdge && nodes.find((item) => item.id === maskEdge.source && item.type === 'vfxMask')
    return { kind: 'text', textNode: node, transforms: [], maskNode }
  }
  if (node.type === 'vfxLightning') return { kind: 'lightning', lightningNode: node, transforms: [] }
  if (node.type !== 'basicTransform') return null
  const input = edges.find((edge) => edge.target === nodeId && edge.targetHandle === 'layer-in')
  const upstream = input && resolveLayer(input.source, nodes, edges, nextVisited)
  return upstream ? { ...upstream, transforms: [...upstream.transforms, node] } : null
}

export function resolveComposition(mergeNode, nodes, edges) {
  if (!mergeNode) return null
  const primaryEdge = edges.find((edge) => edge.target === mergeNode.id && edge.targetHandle === 'layer-in')
  const secondaryEdge = edges.find((edge) => edge.target === mergeNode.id && edge.targetHandle === 'layer-in-2')
  const primary = primaryEdge ? resolveLayer(primaryEdge.source, nodes, edges) : null
  const secondary = secondaryEdge ? resolveLayer(secondaryEdge.source, nodes, edges) : null
  if (!primary && !secondary) return null
  return { primary, secondary, mix: Number(mergeNode.data.mix ?? 0.5) }
}

export function evaluatedMaskData(maskNode, frame) {
  if (!maskNode) return null
  const data = maskNode.data
  return {
    ...data,
    x: interpolateValue(data.x ?? 50, data.keyframes?.x, frame),
    y: interpolateValue(data.y ?? 50, data.keyframes?.y, frame),
    scale: interpolateValue(data.scale ?? 1, data.keyframes?.scale, frame),
    reveal: interpolateValue(data.reveal ?? 1, data.keyframes?.reveal, frame),
  }
}

export function maskWorldPoints(mask, width, height) {
  if (!mask) return []
  const scale = Math.max(0.01, Number(mask.scale ?? 1))
  const centerX = (Number(mask.x ?? 50) / 100) * width
  const centerY = (Number(mask.y ?? 50) / 100) * height
  if (mask.shape === 'custom') {
    return (mask.points || []).map((point) => ({ x: centerX + (point.x - 50) * width / 100 * scale, y: centerY + (point.y - 50) * height / 100 * scale }))
  }
  if (mask.shape === 'wipe') {
    const halfWidth = width * Math.max(0, Math.min(1, mask.reveal ?? 1)) / 2 * scale
    const halfHeight = height / 2 * scale
    return [{ x: centerX - halfWidth, y: centerY - halfHeight }, { x: centerX + halfWidth, y: centerY - halfHeight }, { x: centerX + halfWidth, y: centerY + halfHeight }, { x: centerX - halfWidth, y: centerY + halfHeight }]
  }
  const radiusX = width * 0.5 * Math.max(0, Math.min(1, mask.reveal ?? 1)) * scale
  const radiusY = height * 0.5 * Math.max(0, Math.min(1, mask.reveal ?? 1)) * scale
  return Array.from({ length: 48 }, (_, index) => {
    const angle = Math.PI * 2 * index / 48
    return { x: centerX + Math.cos(angle) * radiusX, y: centerY + Math.sin(angle) * radiusY }
  })
}

export function traceMaskPath(context, mask, width, height) {
  const points = maskWorldPoints(mask, width, height)
  if (!points.length) return false
  context.beginPath()
  context.moveTo(points[0].x, points[0].y)
  points.slice(1).forEach((point) => context.lineTo(point.x, point.y))
  if (mask.shape !== 'custom' || mask.closed) context.closePath()
  return mask.shape !== 'custom' || mask.closed
}
