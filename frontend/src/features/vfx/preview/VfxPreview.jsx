import React, { useEffect, useRef } from 'react'
import axios from 'axios'
import { evaluatedMaskData, maskWorldPoints } from '../rendering/graph'

export class VfxPreviewBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error) { console.error('[VFX preview]', error) }
  render() {
    if (this.state.error) return <div className="vfx-preview-error">预览渲染出错：{this.state.error.message}</div>
    return this.props.children
  }
}

export default function VfxPreview({ composition, frame, width = 960, height = 540, selectedNode, nodes = [], edges = [], renderVersion = 0, onUpdateNode }) {
  const [renderedUrl, setRenderedUrl] = React.useState('')
  const [renderError, setRenderError] = React.useState('')
  const svgRef = useRef(null)
  const maskDrag = useRef(null)

  useEffect(() => {
    let objectUrl = ''
    let cancelled = false
    setRenderError('')
    if (!composition) { setRenderedUrl(''); return undefined }
    axios.post('/api/vfx-render/frame', { nodes, edges, frame, width, height }, { responseType: 'blob' })
      .then(({ data }) => {
        if (cancelled) return
        objectUrl = URL.createObjectURL(data)
        setRenderedUrl(objectUrl)
      })
      .catch((error) => { if (!cancelled) setRenderError(error.response?.data?.detail || error.message || '预览渲染失败') })
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [composition, edges, frame, height, nodes, renderVersion, width])

  const editableMask = selectedNode?.type === 'vfxMask' ? evaluatedMaskData(selectedNode, frame) : null
  const points = editableMask ? maskWorldPoints(editableMask, 1000, 562.5) : []
  const editableLightning = selectedNode?.type === 'vfxLightning'
  const pointerPosition = (event) => {
    const rect = svgRef.current.getBoundingClientRect()
    return { x: (event.clientX - rect.left) / rect.width * 100, y: (event.clientY - rect.top) / rect.height * 100 }
  }
  const startDrag = (event, kind, index = -1) => {
    event.preventDefault()
    event.stopPropagation()
    const start = pointerPosition(event)
    maskDrag.current = { kind, index, start, x: selectedNode.data.x ?? 50, y: selectedNode.data.y ?? 50, points: selectedNode.data.points || [] }
    svgRef.current?.setPointerCapture(event.pointerId)
  }
  const movePointer = (event) => {
    if (!maskDrag.current || !selectedNode) return
    const current = pointerPosition(event)
    const drag = maskDrag.current
    if (drag.kind === 'lightning') {
      onUpdateNode(selectedNode.id, { x: Math.max(0, Math.min(100, current.x)), y: Math.max(0, Math.min(100, current.y)) })
    } else if (drag.kind === 'move') {
      onUpdateNode(selectedNode.id, { x: Math.max(-100, Math.min(200, drag.x + current.x - drag.start.x)), y: Math.max(-100, Math.min(200, drag.y + current.y - drag.start.y)) })
    } else {
      const scale = Math.max(0.01, selectedNode.data.scale ?? 1)
      const point = { x: 50 + (current.x - (selectedNode.data.x ?? 50)) / scale, y: 50 + (current.y - (selectedNode.data.y ?? 50)) / scale }
      const next = [...drag.points]
      next[drag.index] = point
      onUpdateNode(selectedNode.id, { points: next })
    }
  }
  const addMaskPoint = (event) => {
    if (!editableMask || editableMask.shape !== 'custom' || editableMask.closed || event.target !== svgRef.current) return
    const point = pointerPosition(event)
    const local = { x: 50 + (point.x - (selectedNode.data.x ?? 50)) / Math.max(0.01, selectedNode.data.scale ?? 1), y: 50 + (point.y - (selectedNode.data.y ?? 50)) / Math.max(0.01, selectedNode.data.scale ?? 1) }
    onUpdateNode(selectedNode.id, { points: [...(selectedNode.data.points || []), local] })
  }
  const overlayPath = points.length ? `M ${points.map((point) => `${point.x},${point.y}`).join(' L ')}${editableMask?.shape !== 'custom' || editableMask?.closed ? ' Z' : ''}` : ''
  const endDrag = () => { maskDrag.current = null }

  return <div className="vfx-webgl-stage">
    {renderedUrl && <img src={renderedUrl} className="vfx-preview-canvas" width={width} height={height} alt="VFX 后端渲染预览" />}
    {renderError && <div className="vfx-preview-error">预览渲染出错：{renderError}</div>}
    {editableMask && <svg ref={svgRef} className="vfx-mask-overlay is-editing" viewBox="0 0 1000 562.5" preserveAspectRatio="none" onPointerDown={addMaskPoint} onPointerMove={movePointer} onPointerUp={endDrag} onPointerCancel={endDrag} onWheel={(event) => { event.preventDefault(); onUpdateNode(selectedNode.id, { scale: Math.max(0.05, Math.min(10, (selectedNode.data.scale ?? 1) * Math.exp(-event.deltaY * 0.001))) }) }}>
      {overlayPath && <path d={overlayPath} className="vfx-mask-path" onPointerDown={(event) => startDrag(event, 'move')} />}
      {editableMask.shape === 'custom' && points.map((point, index) => <circle key={index} cx={point.x} cy={point.y} r="9" className="vfx-mask-point" onPointerDown={(event) => startDrag(event, 'point', index)} />)}
      <text x="12" y="24" className="vfx-mask-label">{editableMask.name || editableMask.label || 'Mask'} · 拖动形状移动，滚轮缩放</text>
    </svg>}
    {editableLightning && <svg ref={svgRef} className="vfx-lightning-overlay" viewBox="0 0 100 100" preserveAspectRatio="none" onPointerDown={(event) => startDrag(event, 'lightning')} onPointerMove={movePointer} onPointerUp={endDrag} onPointerCancel={endDrag}>
      <circle cx={selectedNode.data.x} cy={selectedNode.data.y} r="2.5" />
      <path d={`M${selectedNode.data.x - 4} ${selectedNode.data.y} H${selectedNode.data.x + 4} M${selectedNode.data.x} ${selectedNode.data.y - 4} V${selectedNode.data.y + 4}`} />
      <text x="2" y="5">{selectedNode.data.label || 'Lightning'} · 拖动设置发射点</text>
    </svg>}
  </div>
}
