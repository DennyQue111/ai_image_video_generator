import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import ReactFlow, {
  addEdge,
  Background,
  Controls,
  Handle,
  MarkerType,
  Position,
  useEdgesState,
  useNodesState,
} from 'reactflow'
import * as THREE from 'three'
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js'
import { TextGeometry } from 'three/examples/jsm/geometries/TextGeometry.js'
import { Box, Zap, Move, Pause, Play, RotateCw, Scaling, Sparkles, Trash2, Type, KeyRound, Circle, Save } from 'lucide-react'
import 'reactflow/dist/style.css'
import './VfxPage.css'

const makeTextNode = (id, position, text = '复生协议') => ({
  id,
  type: 'vfxText',
  position,
  data: { label: '文字', text, color: '#ffffff', fontSize: 48, fontFamily: 'sans-serif', opacity: 1, depth: 8, bevel: 1.2, rockAmount: 0.5, keyframes: {} },
  style: { width: 210 },
})

const makeTransformNode = (id, position) => ({
  id,
  type: 'basicTransform',
  position,
  data: { label: 'Basic Transform', x: 0, y: 0, z: 0, rotation: 0, scale: 1, keyframes: {} },
  style: { width: 210 },
})

const initialNodes = [
  makeTextNode('text-1', { x: 80, y: 175 }),
  { id: 'mask-1', type: 'vfxMask', position: { x: 80, y: 355 }, data: { label: 'Mask', shape: 'wipe', reveal: 0.55, feather: 0, keyframes: {} }, style: { width: 210 } },
  makeTransformNode('transform-1', { x: 390, y: 175 }),
  { id: 'lightning-1', type: 'vfxLightning', position: { x: 700, y: 365 }, data: { label: 'Lightning', x: 50, y: 45, count: 3, brightness: 1, color: '#9fe8ff', keyframes: {} }, style: { width: 210 } },
  { id: 'merge-1', type: 'vfxMerge', position: { x: 720, y: 195 }, data: { label: '合成', mix: 0.5 }, style: { width: 170 } },
  { id: 'output-1', type: 'vfxOutput', position: { x: 990, y: 195 }, data: { label: '输出' }, style: { width: 160 } },
]

const initialEdges = [
  { id: 'text-transform', source: 'text-1', sourceHandle: 'layer-out', target: 'transform-1', targetHandle: 'layer-in', type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, color: '#9b8afb' } },
  { id: 'transform-merge', source: 'transform-1', sourceHandle: 'layer-out', target: 'merge-1', targetHandle: 'layer-in', type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, color: '#9b8afb' } },
  { id: 'mask-text', source: 'mask-1', sourceHandle: 'mask-out', target: 'text-1', targetHandle: 'mask-in', type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, color: '#facc15' }, style: { stroke: '#facc15' } },
  { id: 'lightning-merge', source: 'lightning-1', sourceHandle: 'layer-out', target: 'merge-1', targetHandle: 'layer-in-2', type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, color: '#67e8f9' }, style: { stroke: '#67e8f9' } },
  { id: 'merge-output', source: 'merge-1', sourceHandle: 'layer-out', target: 'output-1', targetHandle: 'image-in', type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, color: '#86efac' }, style: { stroke: '#86efac' } },
]

const handlePortContextMenu = (nodeId, handleId, type) => (event) => {
  event.preventDefault()
  event.stopPropagation()
  window.dispatchEvent(new CustomEvent('vfx:port-menu', { detail: { x: event.clientX, y: event.clientY, nodeId, handleId, type } }))
}

function TextNode({ selected, id }) {
  return <div className={`vfx-flow-node vfx-flow-text ${selected ? 'is-selected' : ''}`}>
    <Handle id="mask-in" type="target" position={Position.Left} style={{ top: '75%' }} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); window.dispatchEvent(new CustomEvent('vfx:port-menu', { detail: { x: event.clientX, y: event.clientY, nodeId: id, handleId: 'mask-in', type: 'target' } })) }} />
    <header><Type size={14} />文字</header>
    <div className="vfx-node-description">挤出文字 · 材质 · 遮罩输入</div>
    <div className="vfx-node-port-label">图层输出</div>
    <Handle id="layer-out" type="source" position={Position.Right} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); window.dispatchEvent(new CustomEvent('vfx:port-menu', { detail: { x: event.clientX, y: event.clientY, nodeId: id, handleId: 'layer-out', type: 'source' } })) }} />
  </div>
}

function TransformNode({ selected, id }) {
  return <div className={`vfx-flow-node vfx-flow-transform ${selected ? 'is-selected' : ''}`}>
    <Handle id="layer-in" type="target" position={Position.Left} onContextMenu={handlePortContextMenu(id, 'layer-in', 'target')} />
    <header><Move size={14} />Basic Transform</header>
    <div className="vfx-node-description">位移 · 旋转 · 缩放</div>
    <div className="vfx-node-port-label">变换后图层</div>
    <Handle id="layer-out" type="source" position={Position.Right} onContextMenu={handlePortContextMenu(id, 'layer-out', 'source')} />
  </div>
}

function MaskNode({ data, selected, id }) {
  return <div className={`vfx-flow-node vfx-flow-mask ${selected ? 'is-selected' : ''}`}>
    <header><Circle size={14} />Mask</header>
    <div className="vfx-node-description">{data.shape === 'wipe' ? '线性显隐遮罩' : '圆形显隐遮罩'}</div>
    <div className="vfx-node-port-label">遮罩输出</div>
    <Handle id="mask-out" type="source" position={Position.Right} onContextMenu={handlePortContextMenu(id, 'mask-out', 'source')} />
  </div>
}

function LightningNode({ data, selected, id }) {
  return <div className={`vfx-flow-node vfx-flow-lightning ${selected ? 'is-selected' : ''}`}>
    <header><Zap size={14} />Lightning</header>
    <div className="vfx-node-description">闪电图层 · {data.count} 道</div>
    <div className="vfx-node-port-label">效果输出</div>
    <Handle id="layer-out" type="source" position={Position.Right} onContextMenu={handlePortContextMenu(id, 'layer-out', 'source')} />
  </div>
}

function MergeNode({ data, selected, id }) {
  return <div className={`vfx-flow-node vfx-flow-merge ${selected ? 'is-selected' : ''}`}>
    <Handle id="layer-in" type="target" position={Position.Left} style={{ top: '35%' }} onContextMenu={handlePortContextMenu(id, 'layer-in', 'target')} />
    <Handle id="layer-in-2" type="target" position={Position.Left} style={{ top: '68%' }} onContextMenu={handlePortContextMenu(id, 'layer-in-2', 'target')} />
    <header><Sparkles size={14} />{data.label}</header>
    <div className="vfx-node-description">主输入 / 次输入 · {Math.round((data.mix ?? 0.5) * 100)}%</div>
    <div className="vfx-node-port-label">合成图像</div>
    <Handle id="image-out" type="source" position={Position.Right} onContextMenu={handlePortContextMenu(id, 'image-out', 'source')} />
  </div>
}

function OutputNode({ data, selected, id }) {
  return <div className="vfx-flow-node vfx-flow-output">
    <Handle id="image-in" type="target" position={Position.Left} onContextMenu={handlePortContextMenu(id, 'image-in', 'target')} />
    <header><Play size={14} />{data.label}</header>
    <div className="vfx-node-description">导出到剪辑台素材库</div>
  </div>
}

const nodeTypes = { vfxText: TextNode, basicTransform: TransformNode, vfxMask: MaskNode, vfxLightning: LightningNode, vfxMerge: MergeNode, vfxOutput: OutputNode }

class VfxPreviewBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error) { console.error('[VFX preview]', error) }
  render() {
    if (this.state.error) return <div className="vfx-preview-error">预览渲染出错：{this.state.error.message}</div>
    return this.props.children
  }
}

function resolveLayer(nodeId, nodes, edges, visited = new Set()) {
  if (!nodeId || visited.has(nodeId)) return null
  const node = nodes.find((item) => item.id === nodeId)
  if (!node) return null
  const nextVisited = new Set(visited).add(nodeId)
  if (node.type === 'vfxText') {
    const maskEdge = edges.find((edge) => edge.target === nodeId && edge.targetHandle === 'mask-in')
    const maskNode = maskEdge && nodes.find((item) => item.id === maskEdge.source && item.type === 'vfxMask')
    return { textNode: node, transforms: [], maskNode }
  }
  if (node.type !== 'basicTransform') return null
  const input = edges.find((edge) => edge.target === nodeId && edge.targetHandle === 'layer-in')
  const upstream = input && resolveLayer(input.source, nodes, edges, nextVisited)
  return upstream ? { ...upstream, transforms: [...upstream.transforms, node] } : null
}

function interpolateValue(base, keyframes, frame) {
  const frames = Object.entries(keyframes || {}).map(([at, value]) => ({ frame: Number(at), value })).sort((a, b) => a.frame - b.frame)
  if (!frames.length) return base
  const before = [...frames].reverse().find((item) => item.frame <= frame)
  const after = frames.find((item) => item.frame >= frame)
  if (!before) return frames[0].value
  if (!after || before.frame === after.frame || typeof before.value !== 'number' || typeof after.value !== 'number') return before.value
  const progress = (frame - before.frame) / (after.frame - before.frame)
  return before.value + (after.value - before.value) * progress
}

function VfxPreview({ layer, nodes, edges, frame, width = 960, height = 540, selectedNode, renderVersion = 0, onReady }) {
  const mountRef = useRef(null)
  const evaluated = useMemo(() => {
    if (!layer) return null
    const { textNode, transforms, maskNode } = layer
    return {
      text: String(interpolateValue(textNode.data.text, textNode.data.keyframes?.text, frame)),
      fontSize: interpolateValue(textNode.data.fontSize, textNode.data.keyframes?.fontSize, frame),
      opacity: interpolateValue(textNode.data.opacity, textNode.data.keyframes?.opacity, frame),
      color: textNode.data.color,
      depth: interpolateValue(textNode.data.depth, textNode.data.keyframes?.depth, frame),
      bevel: interpolateValue(textNode.data.bevel, textNode.data.keyframes?.bevel, frame),
      rockAmount: interpolateValue(textNode.data.rockAmount, textNode.data.keyframes?.rockAmount, frame),
      transforms: transforms.map(({ data }) => ({ x: interpolateValue(data.x, data.keyframes?.x, frame), y: interpolateValue(data.y, data.keyframes?.y, frame), z: interpolateValue(data.z || 0, data.keyframes?.z, frame), rotation: interpolateValue(data.rotation, data.keyframes?.rotation, frame), scale: interpolateValue(data.scale, data.keyframes?.scale, frame) })),
      mask: maskNode ? { shape: maskNode.data.shape, reveal: interpolateValue(maskNode.data.reveal, maskNode.data.keyframes?.reveal, frame), feather: maskNode.data.feather } : null,
      lightning: nodes.filter((node) => node.type === 'vfxLightning' && edges.some((edge) => edge.source === node.id && edge.target === 'merge-1' && edge.targetHandle === 'layer-in-2')).map((node) => ({ ...node.data, x: interpolateValue(node.data.x, node.data.keyframes?.x, frame), y: interpolateValue(node.data.y, node.data.keyframes?.y, frame), count: interpolateValue(node.data.count, node.data.keyframes?.count, frame), brightness: interpolateValue(node.data.brightness, node.data.keyframes?.brightness, frame) })),
    }
  }, [edges, frame, layer, nodes])

  useEffect(() => {
    if (!mountRef.current || !evaluated) return undefined
    const mount = mountRef.current
    const scene = new THREE.Scene()
    scene.background = null
    const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 1000)
    camera.position.set(0, 0, 150)
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.setSize(width, height)
    renderer.outputColorSpace = THREE.SRGBColorSpace
    mount.appendChild(renderer.domElement)
    scene.add(new THREE.HemisphereLight(0xdcecff, 0x17100b, 2.1))
    const key = new THREE.DirectionalLight(0xffe2ad, 3.2)
    key.position.set(-30, 45, 70)
    scene.add(key)
    const rim = new THREE.PointLight(0x7bbcff, 5, 240)
    rim.position.set(15, 15, -20)
    scene.add(rim)
    const objects = []
    const fontLoader = new FontLoader()
    let disposed = false
    const fontUrl = `${import.meta.env.BASE_URL}fonts/helvetiker_bold.typeface.json`
    fontLoader.load(fontUrl, (font) => {
      if (disposed) return
      const depth = Math.max(0.1, evaluated.depth * 0.18)
      const hasChinese = /[\u3400-\u9fff]/.test(evaluated.text)
      const geometry = new TextGeometry(hasChinese ? ' ' : evaluated.text, { font, size: evaluated.fontSize * 0.55, depth, curveSegments: 8, bevelEnabled: evaluated.bevel > 0, bevelThickness: Math.min(evaluated.bevel * 0.08, depth * 0.3), bevelSize: evaluated.bevel * 0.08, bevelSegments: 3 })
      geometry.computeBoundingBox()
      geometry.center()
      const rockMap = makeRockTexture(evaluated.rockAmount)
      const material = new THREE.MeshStandardMaterial({ map: rockMap, color: evaluated.color, roughness: 0.95, metalness: 0.03 })
      const textMesh = new THREE.Mesh(geometry, material)
      if (hasChinese) {
        const textCanvas = document.createElement('canvas')
        textCanvas.width = 2048
        textCanvas.height = 512
        const textContext = textCanvas.getContext('2d')
        textContext.clearRect(0, 0, textCanvas.width, textCanvas.height)
        textContext.font = `bold 350px "Microsoft YaHei", "SimHei", sans-serif`
        textContext.textAlign = 'center'
        textContext.textBaseline = 'middle'
        textContext.fillStyle = evaluated.color
        textContext.fillText(evaluated.text, textCanvas.width / 2, textCanvas.height / 2)
        const rockCanvas = document.createElement('canvas')
        rockCanvas.width = 2048
        rockCanvas.height = 512
        const rockContext = rockCanvas.getContext('2d')
        rockContext.drawImage(textCanvas, 0, 0)
        rockContext.globalCompositeOperation = 'source-in'
        rockContext.fillStyle = evaluated.color
        rockContext.fillRect(0, 0, rockCanvas.width, rockCanvas.height)
        rockContext.globalCompositeOperation = 'source-over'
        for (let index = 0; index < Math.round(evaluated.rockAmount * 900); index += 1) {
          const shade = 80 + Math.floor(Math.random() * 120)
          rockContext.fillStyle = `rgba(${shade},${shade - 5},${shade - 12},${0.08 + Math.random() * 0.18})`
          rockContext.beginPath()
          rockContext.arc(Math.random() * rockCanvas.width, Math.random() * rockCanvas.height, 1 + Math.random() * 8, 0, Math.PI * 2)
          rockContext.fill()
        }
        const frontTexture = new THREE.CanvasTexture(rockCanvas)
        frontTexture.colorSpace = THREE.SRGBColorSpace
        const frontGeometry = new THREE.PlaneGeometry(Math.max(20, evaluated.text.length * evaluated.fontSize * 0.55), evaluated.fontSize * 0.95)
        const frontMaterial = new THREE.MeshStandardMaterial({ map: frontTexture, transparent: true, roughness: 0.9, metalness: 0.02, side: THREE.DoubleSide })
        const frontFace = new THREE.Mesh(frontGeometry, frontMaterial)
        frontFace.position.z = depth / 2 + 0.15
        textMesh.add(frontFace)
        objects.push(frontFace)
      }
      textMesh.position.z = evaluated.transforms.reduce((sum, item) => sum + item.z, 0)
      textMesh.rotation.z = evaluated.transforms.reduce((sum, item) => sum + item.rotation, 0) * Math.PI / 180
      const scale = evaluated.transforms.reduce((product, item) => product * item.scale, 1)
      textMesh.scale.setScalar(scale)
      textMesh.position.x = evaluated.transforms.reduce((sum, item) => sum + item.x, 0) - 15
      textMesh.position.y = -evaluated.transforms.reduce((sum, item) => sum + item.y, 0)
      textMesh.material.transparent = evaluated.opacity < 1
      textMesh.material.opacity = evaluated.opacity
      if (evaluated.mask) {
        const reveal = Math.max(0, Math.min(1, evaluated.mask.reveal))
        const textWidth = geometry.boundingBox.max.x - geometry.boundingBox.min.x
        const centerX = textMesh.position.x
        if (evaluated.mask.shape === 'wipe') {
          renderer.localClippingEnabled = true
          const boundary = centerX - textWidth / 2 + textWidth * reveal
          material.clippingPlanes = [new THREE.Plane(new THREE.Vector3(-1, 0, 0), boundary)]
        } else {
          const radius = Math.max(textWidth, geometry.boundingBox.max.y - geometry.boundingBox.min.y) * reveal * 0.72
          const planes = []
          for (let index = 0; index < 48; index += 1) {
            const angle = Math.PI * 2 * index / 48
            const normal = new THREE.Vector3(Math.cos(angle), Math.sin(angle), 0)
            planes.push(new THREE.Plane(normal, radius))
          }
          renderer.localClippingEnabled = true
          material.clippingPlanes = planes
        }
      }
      scene.add(textMesh)
      objects.push(textMesh)
      const cubeGeometry = new THREE.BoxGeometry(66, 66, 66)
      const cubeMaterial = new THREE.MeshStandardMaterial({ color: '#141720', roughness: 0.86, metalness: 0.22, wireframe: false })
      const cube = new THREE.Mesh(cubeGeometry, cubeMaterial)
      const zTravel = evaluated.transforms.reduce((sum, item) => sum + item.z, 0)
      cube.position.set(0, 0, -45 + zTravel * 0.42)
      cube.rotation.set(0.18, 0.34, 0.12)
      cube.scale.setScalar(Math.max(0.01, 1 - zTravel / 70))
      cube.material.transparent = true
      cube.material.opacity = Math.max(0, Math.min(0.75, 0.45 - Math.max(0, zTravel) / 48))
      scene.add(cube)
      objects.push(cube)
      evaluated.lightning.forEach((effect) => {
        const boltGroup = new THREE.Group()
        const count = Math.max(0, Math.min(20, Math.round(effect.count)))
        const pulse = 0.58 + 0.42 * Math.abs(Math.sin(frame * 0.92 + effect.x * 0.1))
        for (let index = 0; index < count; index += 1) {
          const points = makeBoltPoints(index, count, frame)
          const geometry = new THREE.BufferGeometry().setFromPoints(points)
          const material = new THREE.LineBasicMaterial({ color: effect.color, transparent: true, opacity: Math.max(0.05, Math.min(1, effect.brightness * pulse)) })
          boltGroup.add(new THREE.Line(geometry, material))
        }
        boltGroup.position.set((effect.x - 50) * 1.2, (50 - effect.y) * 0.7, 15)
        scene.add(boltGroup)
        objects.push(boltGroup)
      })
      renderer.render(scene, camera)
      onReady?.(renderer.domElement)
    }, undefined, () => {
      console.error('VFX font load failed:', fontUrl)
    })
    return () => {
      disposed = true
      objects.forEach((object) => {
        object.geometry?.dispose?.()
        if (Array.isArray(object.material)) object.material.forEach((material) => material.dispose())
        else object.material?.dispose?.()
      })
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [evaluated, height, onReady, renderVersion, width])

  const selectedStyle = selectedNode?.type === 'vfxText' || selectedNode?.type === 'basicTransform'
    ? { left: '50%', top: '50%', width: '58%', height: '42%', transform: 'translate(-50%, -50%)' }
    : selectedNode?.type === 'vfxMask'
      ? { left: '50%', top: '50%', width: `${Math.max(4, selectedNode.data.reveal * 72)}%`, height: selectedNode.data.shape === 'circle' ? `${Math.max(4, selectedNode.data.reveal * 72)}%` : '58%', transform: 'translate(-50%, -50%)', borderRadius: selectedNode.data.shape === 'circle' ? '50%' : 0 }
      : selectedNode?.type === 'vfxLightning'
        ? { left: `${selectedNode.data.x}%`, top: `${selectedNode.data.y}%`, width: '18%', height: '30%', transform: 'translate(-50%, -50%)' }
        : null
  return <div className="vfx-webgl-stage" ref={mountRef}>
    {selectedStyle && <div className={`vfx-selection-overlay vfx-selection-${selectedNode.type}`} style={selectedStyle}><span>{selectedNode.type === 'vfxMask' ? 'Mask' : selectedNode.type === 'vfxLightning' ? 'Lightning' : '文字图层'}</span></div>}
    {selectedNode?.type === 'vfxMask' && <svg className="vfx-mask-overlay" viewBox="0 0 100 100" preserveAspectRatio="none"><path d={selectedNode.data.shape === 'circle' ? `M50 50 m-${selectedNode.data.reveal * 45},0 a${selectedNode.data.reveal * 45},${selectedNode.data.reveal * 45} 0 1,0 ${selectedNode.data.reveal * 90},0 a${selectedNode.data.reveal * 45},${selectedNode.data.reveal * 45} 0 1,0 -${selectedNode.data.reveal * 90},0` : `M0 50 H${selectedNode.data.reveal * 100}`} /></svg>}
  </div>
}

function makeRockTexture(amount = 0.5) {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const context = canvas.getContext('2d')
  context.fillStyle = '#68645d'
  context.fillRect(0, 0, 256, 256)
  for (let index = 0; index < 1700; index += 1) {
    const shade = Math.floor(60 + Math.random() * 130)
    const alpha = 0.08 + Math.random() * amount * 0.38
    context.fillStyle = `rgba(${shade},${shade - 5},${shade - 12},${alpha})`
    context.beginPath()
    context.arc(Math.random() * 256, Math.random() * 256, 0.5 + Math.random() * 3.5, 0, Math.PI * 2)
    context.fill()
  }
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  return texture
}

function makeBoltPoints(index, count, frame) {
  const angle = (Math.PI * 2 * index) / Math.max(count, 1) + frame * 0.018
  const centerX = Math.cos(angle) * 42
  const centerY = Math.sin(angle) * 22
  const points = [new THREE.Vector3(centerX, centerY, 0)]
  for (let segment = 1; segment < 8; segment += 1) {
    const t = segment / 8
    const jitter = Math.sin(frame * 0.71 + index * 13 + segment * 7) * 6
    points.push(new THREE.Vector3(centerX + jitter + Math.sin(t * Math.PI * 2 + angle) * 9, centerY + t * 74, Math.sin(frame * 0.25 + segment) * 3))
  }
  points.push(new THREE.Vector3(centerX + 3, centerY + 80, 0))
  return points
}

export default function VfxPage() {
  const [nodes, setNodes, onNodesChange] = useNodesState(initialNodes)
  const [edges, setEdges, onEdgesChange] = useEdgesState(initialEdges)
  const [selectedId, setSelectedId] = useState('text-1')
  const [projectName, setProjectName] = useState('复生协议 · 标题动画')
  const [saveStatus, setSaveStatus] = useState('')
  const [saving, setSaving] = useState(false)
  const [duration, setDuration] = useState(120)
  const [durationDraft, setDurationDraft] = useState('120')
  const [frameRate, setFrameRate] = useState(24)
  const [exporting, setExporting] = useState(false)
  const [exportMessage, setExportMessage] = useState('')
  const [previewCanvas, setPreviewCanvas] = useState(null)
  const [previewRenderVersion, setPreviewRenderVersion] = useState(0)
  const [previewRendering, setPreviewRendering] = useState(false)
  const [exportFrame, setExportFrame] = useState(null)
  const exportCanvasRef = useRef(null)
  const [currentFrame, setCurrentFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [draggingPlayhead, setDraggingPlayhead] = useState(false)
  const [portMenu, setPortMenu] = useState(null)
  useEffect(() => {
    const openMenu = (event) => setPortMenu(event.detail)
    const closeMenu = () => setPortMenu(null)
    window.addEventListener('vfx:port-menu', openMenu)
    window.addEventListener('click', closeMenu)
    window.addEventListener('scroll', closeMenu, true)
    return () => { window.removeEventListener('vfx:port-menu', openMenu); window.removeEventListener('click', closeMenu); window.removeEventListener('scroll', closeMenu, true) }
  }, [])
  useEffect(() => { setPreviewRenderVersion((version) => version + 1) }, [])
  const selected = nodes.find((node) => node.id === selectedId)
  const mergeNode = nodes.find((node) => node.type === 'vfxMerge')
  const outputNode = nodes.find((node) => node.type === 'vfxOutput')
  const previewLayer = useMemo(() => {
    const input = mergeNode && edges.find((edge) => edge.target === mergeNode.id && edge.targetHandle === 'layer-in')
    return input ? resolveLayer(input.source, nodes, edges) : null
  }, [edges, mergeNode, nodes])
  const hasOutputConnection = Boolean(mergeNode && outputNode && edges.some((edge) => edge.source === mergeNode.id && edge.target === outputNode.id && edge.targetHandle === 'image-in'))

  useEffect(() => {
    if (!playing) return undefined
    let previous = performance.now()
    let elapsed = 0
    let rafId
    const tick = (now) => {
      elapsed += now - previous
      previous = now
      const framesToAdvance = Math.floor(elapsed / (1000 / frameRate))
      if (framesToAdvance > 0) {
        elapsed -= framesToAdvance * (1000 / frameRate)
        setCurrentFrame((frame) => {
          const next = frame + framesToAdvance
          if (next >= duration) {
            setPlaying(false)
            return duration
          }
          return next
        })
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafId)
  }, [duration, frameRate, playing])

  const commitDuration = (value = durationDraft) => {
    const next = Math.max(1, Math.min(2400, Number(value) || duration))
    setDuration(next)
    setDurationDraft(String(next))
    setCurrentFrame((frame) => Math.min(frame, next))
    setNodes((items) => items.map((node) => node.type === 'vfxText' ? { ...node, data: { ...node.data, duration: next } } : node))
  }

  const updateNode = (id, patch) => setNodes((items) => items.map((node) => node.id === id ? { ...node, data: { ...node.data, ...patch } } : node))
  const saveProject = async () => {
    const name = projectName.trim()
    if (!name || saving) { setSaveStatus('请输入项目名称'); return }
    setSaving(true)
    setSaveStatus('正在保存…')
    try {
      const response = await axios.post('/api/vfx-projects/save', {
        name,
        nodes: nodes.map(({ selected: _selected, dragging: _dragging, ...node }) => node),
        edges,
        duration_frames: duration,
        frame_rate: frameRate,
      })
      setSaveStatus(`已保存：${response.data.filename}`)
    } catch (error) {
      setSaveStatus(error.response?.data?.detail || error.message || '保存失败')
    } finally {
      setSaving(false)
    }
  }
  const renderCanvasFrame = (canvas, frame) => {
    const context = canvas.getContext('2d')
    context.clearRect(0, 0, canvas.width, canvas.height)
    const chain = previewLayer
    if (!chain) return
    const { textNode, transforms } = chain
    const transformValues = transforms.map(({ data }) => ({
      x: interpolateValue(data.x, data.keyframes?.x, frame),
      y: interpolateValue(data.y, data.keyframes?.y, frame),
      rotation: interpolateValue(data.rotation, data.keyframes?.rotation, frame),
      scale: interpolateValue(data.scale, data.keyframes?.scale, frame),
    }))
    context.save()
    context.translate(canvas.width / 2, canvas.height / 2)
    transformValues.forEach(({ x, y, rotation, scale }) => {
      context.translate(x * canvas.width / 320, y * canvas.height / 180)
      context.rotate(rotation * Math.PI / 180)
      context.scale(scale, scale)
    })
    const fontSize = interpolateValue(textNode.data.fontSize, textNode.data.keyframes?.fontSize, frame) * canvas.width / 320
    context.globalAlpha = interpolateValue(textNode.data.opacity, textNode.data.keyframes?.opacity, frame)
    context.fillStyle = textNode.data.color
    context.textAlign = 'center'
    context.textBaseline = 'middle'
    context.font = `${fontSize}px ${textNode.data.fontFamily}`
    context.fillText(String(interpolateValue(textNode.data.text, textNode.data.keyframes?.text, frame)), 0, 0)
    context.restore()
  }
  const exportVfx = async () => {
    if (!previewLayer || !hasOutputConnection || exporting) return
    const canvas = exportCanvasRef.current
    if (!canvas?.captureStream || !window.MediaRecorder || !window.MediaRecorder.isTypeSupported('video/webm')) {
      setExportMessage('当前浏览器不支持 WebM 视频导出。')
      return
    }
    setExporting(true)
    setExportMessage('正在渲染动画…')
    try {
      const stream = canvas.captureStream(0)
      const track = stream.getVideoTracks()[0]
      if (!track?.requestFrame) throw new Error('当前浏览器不支持逐帧导出，请使用支持 requestFrame 的 Chromium 浏览器。')
      const chunks = []
      const mimeType = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((type) => MediaRecorder.isTypeSupported(type))
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
      const stopped = new Promise((resolve, reject) => {
        recorder.onstop = resolve
        recorder.onerror = () => reject(new Error('WebM 编码失败'))
      })
      recorder.start()
      for (let frame = 0; frame <= duration; frame += 1) {
        setExportFrame(frame)
        await new Promise((resolve) => window.setTimeout(resolve, 30))
        track.requestFrame()
        await new Promise((resolve) => window.setTimeout(resolve, 1000 / frameRate))
      }
      recorder.stop()
      await stopped
      stream.getTracks().forEach((item) => item.stop())
      const blob = new Blob(chunks, { type: mimeType || 'video/webm' })
      const form = new FormData()
      const safeName = projectName.trim().replace(/[\\/:*?"<>|]/g, '_') || 'VFX'
      form.append('file', new File([blob], `${safeName}.webm`, { type: 'video/webm' }))
      const response = await axios.post('/api/editing-media/upload', form)
      setExportMessage(`已导出到剪辑台素材库：${response.data.filename || `${safeName}.webm`}`)
      window.dispatchEvent(new CustomEvent('vfx:asset-exported', { detail: response.data }))
    } catch (error) {
      setExportMessage(error.response?.data?.detail || error.message || '导出失败')
    } finally {
      setExporting(false)
    }
  }
  const addKeyframe = (node, property) => {
    if (!node) return
    const value = property === 'text' ? node.data.text : node.data[property]
    updateNode(node.id, { keyframes: { ...node.data.keyframes, [property]: { ...(node.data.keyframes?.[property] || {}), [currentFrame]: value } } })
  }
  const seekFromPointer = (event) => {
    const lane = event.currentTarget.closest('.vfx-track-area')
    if (!lane) return
    const rect = lane.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left - 168) / Math.max(1, rect.width - 168)))
    setCurrentFrame(Math.round(ratio * duration))
  }
  const isKeyframed = (node, property) => Object.prototype.hasOwnProperty.call(node?.data?.keyframes?.[property] || {}, currentFrame)
  const onConnect = useCallback((connection) => {
    const source = nodes.find((node) => node.id === connection.source)
    const target = nodes.find((node) => node.id === connection.target)
    const validLayer = ['vfxText', 'basicTransform', 'vfxLightning'].includes(source?.type) && ['basicTransform', 'vfxMerge'].includes(target?.type)
    const validOutput = source?.type === 'vfxMerge' && target?.type === 'vfxOutput' && connection.targetHandle === 'image-in'
    const validMask = source?.type === 'vfxMask' && target?.type === 'vfxText' && connection.targetHandle === 'mask-in'
    if (!source || !target || (!validLayer && !validOutput && !validMask)) return
    const multiInput = target.type === 'vfxMerge' && connection.targetHandle?.startsWith('layer-in-')
    if (!multiInput && edges.some((edge) => edge.target === connection.target && edge.targetHandle === connection.targetHandle)) return
    const reachesSource = (currentId, visited = new Set()) => {
      if (currentId === connection.source) return true
      if (visited.has(currentId)) return false
      const nextVisited = new Set(visited).add(currentId)
      return edges.filter((edge) => edge.source === currentId).some((edge) => reachesSource(edge.target, nextVisited))
    }
    if (reachesSource(connection.target)) return
    setEdges((items) => addEdge({ ...connection, type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed, color: '#9b8afb' } }, items))
  }, [edges, nodes, setEdges])

  const addText = () => {
    const id = `text-${Date.now()}`
    const node = makeTextNode(id, { x: 80, y: 315 }, '新文字')
    setNodes((items) => [...items, node])
    setSelectedId(id)
  }

  const addTransform = () => {
    const id = `transform-${Date.now()}`
    const node = makeTransformNode(id, { x: 390, y: 315 })
    setNodes((items) => [...items, node])
    setSelectedId(id)
  }

  const removeSelected = () => {
    if (!selected || selected.type === 'vfxOutput') return
    setNodes((items) => items.filter((node) => node.id !== selected.id))
    setEdges((items) => items.filter((edge) => edge.source !== selected.id && edge.target !== selected.id))
    setSelectedId(null)
  }

  const renderTextProperties = selected?.type === 'vfxText'
  const renderTransformProperties = selected?.type === 'basicTransform'

  return <main className="vfx-page">
    <header className="vfx-header">
      <div className="vfx-project-title"><Sparkles size={19} /><input className="vfx-project-name" aria-label="项目名称" value={projectName} onChange={(event) => setProjectName(event.target.value)} /><button className="vfx-save-button" onClick={saveProject} disabled={saving}><Save size={14} />{saving ? '保存中…' : '保存'}</button><span>{saveStatus || '连接节点，组合视觉效果'}</span></div>
      <span className="vfx-header-caption">节点合成 · 帧动画</span>
    </header>
    <div className="vfx-workspace">
      <section className="vfx-node-editor" aria-label="VFX 节点画布">
        <aside className="vfx-node-library">
          <strong>节点</strong>
          <button onClick={addText}><Type size={16} />文字</button>
          <button onClick={addTransform}><Move size={16} />Basic Transform</button>
          <button onClick={() => { const id = `mask-${Date.now()}`; setNodes((items) => [...items, { id, type: 'vfxMask', position: { x: 80, y: 490 }, data: { label: 'Mask', shape: 'wipe', reveal: 0, feather: 0, keyframes: {} }, style: { width: 210 } }]); setSelectedId(id) }}><Circle size={16} />Mask</button>
          <button onClick={() => { const id = `lightning-${Date.now()}`; setNodes((items) => [...items, { id, type: 'vfxLightning', position: { x: 700, y: 500 }, data: { label: 'Lightning', x: 50, y: 45, count: 3, brightness: 1, color: '#9fe8ff', keyframes: {} }, style: { width: 210 } }]); setSelectedId(id) }}><Zap size={16} />Lightning</button>
          <small>从节点右侧输出端口拖到下一个节点的输入端口，即可连接。</small>
        </aside>
        <div className="vfx-canvas">
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onNodeClick={(_, node) => setSelectedId(node.id)}
            onPaneClick={() => setSelectedId(null)}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            deleteKeyCode={['Delete', 'Backspace']}
            defaultEdgeOptions={{ type: 'smoothstep', style: { stroke: '#9b8afb', strokeWidth: 2 } }}
            proOptions={{ hideAttribution: true }}
          >
            <Background color="#34415a" gap={18} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
          {portMenu && <div className="vfx-port-context-menu" style={{ left: portMenu.x, top: portMenu.y }} onClick={(event) => event.stopPropagation()}>
            <button onClick={() => { setEdges((items) => items.filter((edge) => !(portMenu.type === 'source' ? edge.source === portMenu.nodeId && edge.sourceHandle === portMenu.handleId : edge.target === portMenu.nodeId && edge.targetHandle === portMenu.handleId))); setPortMenu(null) }}>断开连接</button>
          </div>}
        </div>
      </section>
      <aside className="vfx-inspector">
        <section className="vfx-preview">
          <div className="vfx-section-title"><strong>效果预览</strong><span>合成输出 · 16:9</span></div>
          <div className="vfx-preview-screen">
            {previewLayer ? <VfxPreviewBoundary><VfxPreview layer={previewLayer} nodes={nodes} edges={edges} frame={exportFrame ?? currentFrame} selectedNode={selected} renderVersion={previewRenderVersion} width={960} height={540} onReady={setPreviewCanvas} /></VfxPreviewBoundary> : <div className="vfx-preview-empty">选择并连接文字图层到“合成”节点，然后渲染预览。</div>}
          </div>
          <div className="vfx-preview-render-row"><button onClick={() => { setPreviewRendering(true); requestAnimationFrame(() => { setPreviewRenderVersion((version) => version + 1); window.setTimeout(() => setPreviewRendering(false), 500) }) }} disabled={!previewLayer || previewRendering}><Play size={13} />{previewRendering ? '渲染中…' : '渲染预览'}</button><span>渲染当前帧 · {currentFrame}</span></div>
          <small>{previewLayer ? '预览按照连接到合成输出的节点链实时计算。' : '将文字或变换节点连接到“合成输出”以预览效果。'}</small>
        </section>
        <section className="vfx-properties">
          <div className="vfx-section-title">
            <strong>节点属性</strong>
            {selected && selected.type !== 'vfxOutput' && <button title="删除节点" onClick={removeSelected}><Trash2 size={14} /></button>}
          </div>
          {!selected ? <p className="vfx-empty">选择一个节点以编辑属性</p> : renderTextProperties ? <>
            <label>文字内容<textarea value={selected.data.text} onChange={(event) => updateNode(selected.id, { text: event.target.value })} /></label>
            <div className="vfx-field-row">
              <label>字号<div className="vfx-keyframe-input"><input type="number" min="8" max="300" value={selected.data.fontSize} onChange={(event) => updateNode(selected.id, { fontSize: Number(event.target.value) })} /><button className={isKeyframed(selected, 'fontSize') ? 'active' : ''} title="在当前帧添加/更新字号关键帧" onClick={() => addKeyframe(selected, 'fontSize')}><KeyRound size={13} /></button></div></label>
              <label>颜色<input type="color" value={selected.data.color} onChange={(event) => updateNode(selected.id, { color: event.target.value })} /></label>
            </div>
            <label>字体<select value={selected.data.fontFamily} onChange={(event) => updateNode(selected.id, { fontFamily: event.target.value })}><option value="sans-serif">无衬线</option><option value="serif">衬线</option><option value="monospace">等宽</option></select></label>
            <div className="vfx-transform-heading"><Box size={14} />3D 挤出与材质</div>
            <label>挤出深度<div className="vfx-keyframe-input"><input type="range" min="0.1" max="30" step="0.1" value={selected.data.depth} onChange={(event) => updateNode(selected.id, { depth: Number(event.target.value) })} /><button onClick={() => addKeyframe(selected, 'depth')}><KeyRound size={13} /></button></div></label>
            <label>斜角<div className="vfx-keyframe-input"><input type="range" min="0" max="5" step="0.1" value={selected.data.bevel} onChange={(event) => updateNode(selected.id, { bevel: Number(event.target.value) })} /><button onClick={() => addKeyframe(selected, 'bevel')}><KeyRound size={13} /></button></div></label>
            <label>岩石纹理强度<div className="vfx-keyframe-input"><input type="range" min="0" max="1" step="0.01" value={selected.data.rockAmount} onChange={(event) => updateNode(selected.id, { rockAmount: Number(event.target.value) })} /><button onClick={() => addKeyframe(selected, 'rockAmount')}><KeyRound size={13} /></button></div></label>
            <label>不透明度 <span className="vfx-range-value">{Math.round(selected.data.opacity * 100)}%</span><div className="vfx-keyframe-input"><input type="range" min="0" max="1" step="0.01" value={selected.data.opacity} onChange={(event) => updateNode(selected.id, { opacity: Number(event.target.value) })} /><button className={isKeyframed(selected, 'opacity') ? 'active' : ''} title="在当前帧添加/更新透明度关键帧" onClick={() => addKeyframe(selected, 'opacity')}><KeyRound size={13} /></button></div></label>
            <div className="vfx-keyframe-input"><button onClick={() => addKeyframe(selected, 'text')}><KeyRound size={13} />在当前帧记录文字</button><span>{Object.keys(selected.data.keyframes?.text || {}).length} 个文字关键帧</span></div>
          </> : renderTransformProperties ? <>
            <div className="vfx-transform-heading"><Move size={14} />位移</div>
            <div className="vfx-field-row">
              <label>X<div className="vfx-keyframe-input"><input type="number" step="1" value={selected.data.x} onChange={(event) => updateNode(selected.id, { x: Number(event.target.value) })} /><button className={isKeyframed(selected, 'x') ? 'active' : ''} title="在当前帧添加/更新 X 位移关键帧" onClick={() => addKeyframe(selected, 'x')}><KeyRound size={13} /></button></div></label>
              <label>Y<div className="vfx-keyframe-input"><input type="number" step="1" value={selected.data.y} onChange={(event) => updateNode(selected.id, { y: Number(event.target.value) })} /><button className={isKeyframed(selected, 'y') ? 'active' : ''} title="在当前帧添加/更新 Y 位移关键帧" onClick={() => addKeyframe(selected, 'y')}><KeyRound size={13} /></button></div></label>
            </div>
            <label>Z 深度<div className="vfx-keyframe-input"><input type="number" step="1" value={selected.data.z || 0} onChange={(event) => updateNode(selected.id, { z: Number(event.target.value) })} /><button onClick={() => addKeyframe(selected, 'z')}><KeyRound size={13} /></button></div></label>
            <label><span className="vfx-label-with-icon"><RotateCw size={13} />旋转（度）</span><div className="vfx-keyframe-input"><input type="number" step="1" value={selected.data.rotation} onChange={(event) => updateNode(selected.id, { rotation: Number(event.target.value) })} /><button className={isKeyframed(selected, 'rotation') ? 'active' : ''} title="在当前帧添加/更新旋转关键帧" onClick={() => addKeyframe(selected, 'rotation')}><KeyRound size={13} /></button></div></label>
            <label><span className="vfx-label-with-icon"><Scaling size={13} />缩放</span><div className="vfx-keyframe-input"><input type="number" min="0.01" max="20" step="0.01" value={selected.data.scale} onChange={(event) => updateNode(selected.id, { scale: Number(event.target.value) })} /><button className={isKeyframed(selected, 'scale') ? 'active' : ''} title="在当前帧添加/更新缩放关键帧" onClick={() => addKeyframe(selected, 'scale')}><KeyRound size={13} /></button></div></label>
            <small className="vfx-property-note">变换作用于输入图层；数值会实时反映在合成预览中。</small>
          </> : selected.type === 'vfxMask' ? <>
            <label>遮罩形状<select value={selected.data.shape} onChange={(event) => updateNode(selected.id, { shape: event.target.value })}><option value="wipe">线性擦除</option><option value="circle">圆形显现</option></select></label>
            <label>显现范围 · {Math.round(selected.data.reveal * 100)}%<div className="vfx-keyframe-input"><input type="range" min="0" max="1" step="0.01" value={selected.data.reveal} onChange={(event) => updateNode(selected.id, { reveal: Number(event.target.value) })} /><button className={isKeyframed(selected, 'reveal') ? 'active' : ''} onClick={() => addKeyframe(selected, 'reveal')}><KeyRound size={13} /></button></div></label>
            <small className="vfx-property-note">把 Mask 的输出接到文字节点左侧的 Mask 输入端。</small>
          </> : selected.type === 'vfxLightning' ? <>
            <div className="vfx-field-row"><label>位置 X（%）<div className="vfx-keyframe-input"><input type="number" min="0" max="100" value={selected.data.x} onChange={(event) => updateNode(selected.id, { x: Number(event.target.value) })} /><button onClick={() => addKeyframe(selected, 'x')}><KeyRound size={13} /></button></div></label><label>位置 Y（%）<div className="vfx-keyframe-input"><input type="number" min="0" max="100" value={selected.data.y} onChange={(event) => updateNode(selected.id, { y: Number(event.target.value) })} /><button onClick={() => addKeyframe(selected, 'y')}><KeyRound size={13} /></button></div></label></div>
            <label>闪电数量<div className="vfx-keyframe-input"><input type="number" min="1" max="20" value={selected.data.count} onChange={(event) => updateNode(selected.id, { count: Number(event.target.value) })} /><button onClick={() => addKeyframe(selected, 'count')}><KeyRound size={13} /></button></div></label>
            <label>亮度<div className="vfx-keyframe-input"><input type="range" min="0" max="1" step="0.01" value={selected.data.brightness} onChange={(event) => updateNode(selected.id, { brightness: Number(event.target.value) })} /><button onClick={() => addKeyframe(selected, 'brightness')}><KeyRound size={13} /></button></div></label>
            <label>颜色<input type="color" value={selected.data.color} onChange={(event) => updateNode(selected.id, { color: event.target.value })} /></label>
            <small className="vfx-property-note">把 Lightning 输出接到合成输出的第二个输入端。</small>
          </> : selected.type === 'vfxOutput' ? <>
            <p className="vfx-property-note">输出节点读取上游合成结果，并将动画导入剪辑台素材库。</p>
            {!hasOutputConnection && <p className="vfx-empty">请先把“合成”节点连接到“输出”节点。</p>}
            <button className="vfx-export-button" disabled={exporting || !previewLayer || !hasOutputConnection} onClick={exportVfx}>{exporting ? '导出中…' : '导出到剪辑台素材库'}</button>
            {exportMessage && <p className="vfx-export-message" role="status">{exportMessage}</p>}
          </> : selected.type === 'vfxMerge' ? <>
            <p className="vfx-property-note">上方输入为主输入，下方输入为次输入。混合值控制主输入的不透明度占比。</p>
            <label>主输入占比 · {Math.round((selected.data.mix ?? 0.5) * 100)}%<input type="range" min="0" max="1" step="0.01" value={selected.data.mix ?? 0.5} onChange={(event) => updateNode(selected.id, { mix: Number(event.target.value) })} /></label>
            <small className="vfx-property-note">100% 只显示主输入；50% 两路各半；0% 只显示次输入。</small>
          </> : <p className="vfx-empty">选择节点以编辑属性。</p>}
        </section>
      </aside>
    </div>
    <section className="vfx-timeline" aria-label="VFX 时间线">
      <div className="vfx-timeline-toolbar">
        <button className="vfx-timeline-play" title={playing ? '暂停' : '播放'} onClick={() => { if (currentFrame >= duration) setCurrentFrame(0); setPlaying((value) => !value) }}>{playing ? <Pause size={15} /> : <Play size={15} />}</button>
        <button title="回到第一帧" onClick={() => { setPlaying(false); setCurrentFrame(0) }}>⏮</button>
        <span className="vfx-time-display">{currentFrame} / {duration} 帧</span>
        <label>帧 <input aria-label="总帧数" type="number" min="1" max="2400" value={durationDraft} onChange={(event) => setDurationDraft(event.target.value)} onBlur={() => commitDuration()} onKeyDown={(event) => { if (event.key === 'Enter') { commitDuration(); event.currentTarget.blur() } }} /></label>
        <label>帧率 <select aria-label="合成帧率" value={frameRate} onChange={(event) => setFrameRate(Number(event.target.value))}><option value="24">24 fps</option><option value="25">25 fps</option><option value="30">30 fps</option><option value="50">50 fps</option><option value="60">60 fps</option></select></label>
      </div>
      <div className="vfx-ruler-area">
        <div className="vfx-frame-ruler" onPointerDown={(event) => { const rect = event.currentTarget.getBoundingClientRect(); setCurrentFrame(Math.round(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * duration)) }}>
          {Array.from({ length: 7 }, (_, index) => { const frame = Math.round(duration * index / 6); return <span key={frame} style={{ left: `${index * (100 / 6)}%` }}>{frame}</span> })}
        </div>
        <div className="vfx-track-area" onPointerMove={(event) => { if (draggingPlayhead) seekFromPointer(event) }} onPointerUp={(event) => { if (draggingPlayhead) { seekFromPointer(event); setDraggingPlayhead(false) } }} onPointerCancel={() => setDraggingPlayhead(false)}>
          {nodes.filter((node) => ['vfxText', 'basicTransform', 'vfxMask', 'vfxLightning'].includes(node.type)).map((node) => {
            const animatedProperties = Object.entries(node.data.keyframes || {}).filter(([, keyframes]) => Object.keys(keyframes).length)
            const title = { vfxText: '3D 文字', basicTransform: 'Basic Transform', vfxMask: 'Mask', vfxLightning: 'Lightning' }[node.type]
            return <div className="vfx-track-row" key={node.id}>
              <button className="vfx-track-name" onClick={() => setSelectedId(node.id)}>{node.type === 'vfxText' ? <Type size={13} /> : node.type === 'vfxLightning' ? <Zap size={13} /> : node.type === 'vfxMask' ? <Circle size={13} /> : <Move size={13} />}{title}</button>
              <div className="vfx-track-lanes" onPointerDown={(event) => { const rect = event.currentTarget.getBoundingClientRect(); setCurrentFrame(Math.round(Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)) * duration)) }}>
                {Array.from({ length: 7 }, (_, index) => <i key={index} style={{ left: `${index * (100 / 6)}%` }} />)}
                {animatedProperties.map(([property, keyframes]) => Object.keys(keyframes).map((frame) => <button key={`${property}-${frame}`} className="vfx-keyframe-diamond" title={`${property} · 第 ${frame} 帧`} style={{ left: `${duration ? Number(frame) / duration * 100 : 0}%` }} onPointerDown={(event) => event.stopPropagation()} onClick={() => setCurrentFrame(Number(frame))} />))}
              </div>
            </div>
          })}
          <button className="vfx-timeline-playhead" aria-label="拖动播放头" title="拖动以定位帧" style={{ left: `calc(168px + (100% - 168px) * ${duration ? currentFrame / duration : 0})` }} onPointerDown={(event) => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); setPlaying(false); setDraggingPlayhead(true) }} />
        </div>
      </div>
    </section>
    <canvas ref={exportCanvasRef} width="1920" height="1080" className="vfx-export-canvas" aria-hidden="true" />
    <footer className="vfx-status">VFX 图表 · {nodes.length} 个节点 · {edges.length} 条连接 <span>当前节点图保存在本页会话中</span></footer>
  </main>
}
