import { MarkerType } from 'reactflow'

export const makeTextNode = (id, position, text = '复生协议') => ({
  id,
  type: 'vfxText',
  position,
  data: { label: '文字', text, color: '#ffffff', fontSize: 48, fontFamily: 'sans-serif', opacity: 1, depth: 8, bevel: 1.2, rockAmount: 0.5, keyframes: {} },
  style: { width: 210 },
})

export const makeTransformNode = (id, position) => ({
  id,
  type: 'basicTransform',
  position,
  data: { label: 'Basic Transform', x: 0, y: 0, z: 0, rotation: 0, scale: 1, keyframes: {} },
  style: { width: 210 },
})

export const makeMaskNode = (id, position, name = 'Mask') => ({
  id,
  type: 'vfxMask',
  position,
  data: { label: name, name, shape: 'custom', reveal: 1, feather: 0, x: 50, y: 50, scale: 1, closed: false, points: [], keyframes: {} },
  style: { width: 210 },
})

export const makeLightningNode = (id, position) => ({
  id,
  type: 'vfxLightning',
  position,
  data: { label: 'Lightning', x: 50, y: 45, count: 3, brightness: 1, color: '#9fe8ff', length: 110, spread: 24, angle: 90, keyframes: {} },
  style: { width: 210 },
})

const defaultMask = makeMaskNode('mask-1', { x: 80, y: 355 }, 'Mask 1')

export const initialNodes = [
  makeTextNode('text-1', { x: 80, y: 175 }),
  { ...defaultMask, data: { ...defaultMask.data, closed: true, points: [{ x: 24, y: 34 }, { x: 76, y: 34 }, { x: 76, y: 66 }, { x: 24, y: 66 }] } },
  makeTransformNode('transform-1', { x: 390, y: 175 }),
  makeLightningNode('lightning-1', { x: 700, y: 365 }),
  { id: 'merge-1', type: 'vfxMerge', position: { x: 720, y: 195 }, data: { label: '合成', mix: 0.5 }, style: { width: 170 } },
  { id: 'output-1', type: 'vfxOutput', position: { x: 990, y: 195 }, data: { label: '输出' }, style: { width: 160 } },
]

export const initialEdges = [
  { id: 'text-transform', source: 'text-1', sourceHandle: 'layer-out', target: 'transform-1', targetHandle: 'layer-in', type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, color: '#9b8afb' } },
  { id: 'transform-merge', source: 'transform-1', sourceHandle: 'layer-out', target: 'merge-1', targetHandle: 'layer-in', type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, color: '#9b8afb' } },
  { id: 'mask-text', source: 'mask-1', sourceHandle: 'mask-out', target: 'text-1', targetHandle: 'mask-in', type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, color: '#facc15' }, style: { stroke: '#facc15' } },
  { id: 'lightning-merge', source: 'lightning-1', sourceHandle: 'layer-out', target: 'merge-1', targetHandle: 'layer-in-2', type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, color: '#67e8f9' }, style: { stroke: '#67e8f9' } },
  { id: 'merge-output', source: 'merge-1', sourceHandle: 'layer-out', target: 'output-1', targetHandle: 'image-in', type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, color: '#86efac' }, style: { stroke: '#86efac' } },
]
