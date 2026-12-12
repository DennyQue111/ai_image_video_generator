import { drawLayer } from './layers'

export default function drawComposition(context, composition, frame) {
  const { width, height } = context.canvas
  context.clearRect(0, 0, width, height)
  if (!composition) return
  const mix = composition.primary && composition.secondary ? Math.max(0, Math.min(1, composition.mix)) : composition.primary ? 1 : 0
  drawLayer(context, composition.primary, frame, width, height, mix)
  drawLayer(context, composition.secondary, frame, width, height, 1 - mix)
}
