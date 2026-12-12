import drawTextLayer from './TextLayer'
import drawLightningLayer from './LightningLayer'

const layerRenderers = {
  text: drawTextLayer,
  lightning: drawLightningLayer,
}

export function drawLayer(context, layer, frame, width, height, alpha) {
  const renderer = layerRenderers[layer?.kind]
  if (renderer) renderer(context, layer, frame, width, height, alpha)
}
