import { interpolateValue } from '../graph'

export default function drawLightning(context, layer, frame, width, height, alpha = 1) {
  const { lightningNode: node, transforms = [] } = layer
  const data = node.data
  const transformX = transforms.reduce((sum, item) => sum + interpolateValue(item.data.x, item.data.keyframes?.x, frame), 0) * width / 320
  const transformY = transforms.reduce((sum, item) => sum + interpolateValue(item.data.y, item.data.keyframes?.y, frame), 0) * height / 180
  const transformRotation = transforms.reduce((sum, item) => sum + interpolateValue(item.data.rotation, item.data.keyframes?.rotation, frame), 0)
  const transformScale = transforms.reduce((product, item) => product * interpolateValue(item.data.scale, item.data.keyframes?.scale, frame), 1)
  const x = interpolateValue(data.x ?? 50, data.keyframes?.x, frame) * width / 100 + transformX
  const y = interpolateValue(data.y ?? 45, data.keyframes?.y, frame) * height / 100 - transformY
  const length = interpolateValue(data.length ?? 110, data.keyframes?.length, frame) * height / 100 * transformScale
  const spread = interpolateValue(data.spread ?? 24, data.keyframes?.spread, frame) * width / 100 * transformScale
  const angle = (interpolateValue(data.angle ?? 90, data.keyframes?.angle, frame) + transformRotation) * Math.PI / 180
  const count = Math.max(1, Math.min(20, Math.round(interpolateValue(data.count ?? 3, data.keyframes?.count, frame))))
  const brightness = Math.max(0, Math.min(1, interpolateValue(data.brightness ?? 1, data.keyframes?.brightness, frame)))
  const pulse = 0.72 + 0.28 * Math.abs(Math.sin(frame * 0.8))
  context.save()
  context.globalAlpha = alpha * brightness * pulse
  context.lineCap = 'round'
  context.lineJoin = 'round'
  for (let bolt = 0; bolt < count; bolt += 1) {
    const boltOffset = count === 1 ? 0 : (bolt / (count - 1) - 0.5) * spread
    const startX = x + Math.cos(angle + Math.PI / 2) * boltOffset
    const startY = y + Math.sin(angle + Math.PI / 2) * boltOffset
    const endX = startX + Math.cos(angle) * length
    const endY = startY + Math.sin(angle) * length
    const points = [{ x: startX, y: startY }]
    for (let segment = 1; segment < 9; segment += 1) {
      const t = segment / 9
      const jitter = Math.sin(frame * 0.72 + bolt * 15 + segment * 8) * Math.min(width, height) * 0.025
      points.push({ x: startX + (endX - startX) * t + Math.cos(angle + Math.PI / 2) * jitter, y: startY + (endY - startY) * t + Math.sin(angle + Math.PI / 2) * jitter })
    }
    points.push({ x: endX, y: endY })
    const strokeBolt = (lineWidth, color, blur) => {
      context.beginPath()
      context.moveTo(points[0].x, points[0].y)
      points.slice(1).forEach((point) => context.lineTo(point.x, point.y))
      context.strokeStyle = color
      context.lineWidth = lineWidth
      context.shadowColor = data.color || '#9fe8ff'
      context.shadowBlur = blur
      context.stroke()
    }
    strokeBolt(12, data.color || '#9fe8ff', 24)
    strokeBolt(5, '#ffffff', 16)
    strokeBolt(1.8, '#ffffff', 4)
    if (bolt % 2 === 0) {
      const branch = points[Math.floor(points.length * 0.55)]
      context.beginPath()
      context.moveTo(branch.x, branch.y)
      context.lineTo(branch.x + Math.cos(angle + 0.9) * length * 0.22, branch.y + Math.sin(angle + 0.9) * length * 0.22)
      context.strokeStyle = data.color || '#9fe8ff'
      context.lineWidth = 2.5
      context.shadowBlur = 12
      context.stroke()
    }
  }
  context.restore()
}
