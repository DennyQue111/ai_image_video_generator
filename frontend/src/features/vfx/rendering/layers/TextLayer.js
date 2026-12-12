import { evaluatedMaskData, interpolateValue, traceMaskPath } from '../graph'

export default function drawTextLayer(context, layer, frame, width, height, alpha = 1) {
  const { textNode, transforms = [], maskNode } = layer
  const text = String(interpolateValue(textNode.data.text, textNode.data.keyframes?.text, frame) ?? '')
  const mask = evaluatedMaskData(maskNode, frame)
  const transformX = transforms.reduce((sum, node) => sum + interpolateValue(node.data.x, node.data.keyframes?.x, frame), 0) * width / 320
  const transformY = transforms.reduce((sum, node) => sum + interpolateValue(node.data.y, node.data.keyframes?.y, frame), 0) * height / 180
  const rotation = transforms.reduce((sum, node) => sum + interpolateValue(node.data.rotation, node.data.keyframes?.rotation, frame), 0) * Math.PI / 180
  const scale = transforms.reduce((product, node) => product * interpolateValue(node.data.scale, node.data.keyframes?.scale, frame), 1)
  const fontSize = Math.max(1, interpolateValue(textNode.data.fontSize, textNode.data.keyframes?.fontSize, frame) * width / 320)
  context.save()
  context.globalAlpha = alpha * interpolateValue(textNode.data.opacity, textNode.data.keyframes?.opacity, frame)
  if (mask) {
    if (traceMaskPath(context, mask, width, height)) context.clip()
    else { context.restore(); return }
  }
  context.translate(width / 2 + transformX, height / 2 - transformY)
  context.rotate(rotation)
  context.scale(scale, scale)
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  context.font = `700 ${fontSize}px "Microsoft YaHei", "SimHei", sans-serif`
  const depth = Math.max(1, Math.min(24, Math.round(interpolateValue(textNode.data.depth, textNode.data.keyframes?.depth, frame))))
  for (let step = depth; step > 0; step -= 1) {
    context.fillStyle = step % 2 ? '#3c332b' : '#79634a'
    context.fillText(text, step * 0.7, step * 0.7)
  }
  context.shadowColor = '#000000'
  context.shadowBlur = 18
  context.shadowOffsetY = 7
  context.fillStyle = textNode.data.color || '#ffffff'
  context.fillText(text, 0, 0)
  context.shadowColor = 'transparent'
  const bevel = interpolateValue(textNode.data.bevel, textNode.data.keyframes?.bevel, frame)
  context.lineWidth = Math.max(1, bevel * 1.2)
  context.strokeStyle = `rgba(255,255,255,${Math.min(0.65, bevel * 0.12)})`
  context.strokeText(text, 0, 0)
  context.restore()
}
