import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import ReactFlow, {
  addEdge,
  Background,
  Controls,
  MarkerType,
  useEdgesState,
  useNodesState,
} from 'reactflow'
import { Zap, Move, Pause, Play, Sparkles, Trash2, Type, Circle, Save, Undo2, Redo2 } from 'lucide-react'
import 'reactflow/dist/style.css'
import './VfxPage.css'
import { nodeTypes } from '../nodes'
import { initialEdges, initialNodes, makeLightningNode, makeMaskNode, makeTextNode, makeTransformNode } from '../nodes/definitions'
import NodeProperties from '../properties/NodeProperties'
import { resolveComposition } from '../rendering/graph'
import drawComposition from '../rendering/drawComposition'
import VfxPreview, { VfxPreviewBoundary } from '../preview/VfxPreview'

const snapshotGraph = (nodes, edges, duration = 120, frameRate = 24) => ({
  nodes: nodes.map(({ selected: _selected, dragging: _dragging, resizing: _resizing, ...node }) => node),
  edges: edges.map(({ selected: _selected, ...edge }) => edge),
  duration,
  frameRate,
})

const graphSignature = (graph) => JSON.stringify(graph)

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
  const [previewRenderVersion, setPreviewRenderVersion] = useState(0)
  const [previewRendering, setPreviewRendering] = useState(false)
  const exportCanvasRef = useRef(null)
  const [currentFrame, setCurrentFrame] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [draggingPlayhead, setDraggingPlayhead] = useState(false)
  const [portMenu, setPortMenu] = useState(null)
  const historyRef = useRef({
    past: [],
    future: [],
    present: snapshotGraph(initialNodes, initialEdges, 120, 24),
    signature: graphSignature(snapshotGraph(initialNodes, initialEdges, 120, 24)),
    lastEditAt: 0,
  })
  const [, refreshHistoryButtons] = useState(0)
  useEffect(() => {
    const openMenu = (event) => setPortMenu(event.detail)
    const closeMenu = () => setPortMenu(null)
    window.addEventListener('vfx:port-menu', openMenu)
    window.addEventListener('click', closeMenu)
    window.addEventListener('scroll', closeMenu, true)
    return () => { window.removeEventListener('vfx:port-menu', openMenu); window.removeEventListener('click', closeMenu); window.removeEventListener('scroll', closeMenu, true) }
  }, [])
  useEffect(() => { setPreviewRenderVersion((version) => version + 1) }, [])
  useEffect(() => {
    const next = snapshotGraph(nodes, edges, duration, frameRate)
    const signature = graphSignature(next)
    const history = historyRef.current
    if (signature === history.signature) return
    const now = Date.now()
    if (now - history.lastEditAt > 350) history.past = [...history.past, history.present].slice(-20)
    history.present = next
    history.signature = signature
    history.future = []
    history.lastEditAt = now
    refreshHistoryButtons((value) => value + 1)
  }, [duration, edges, frameRate, nodes])
  const selected = nodes.find((node) => node.id === selectedId)
  const mergeNode = nodes.find((node) => node.type === 'vfxMerge')
  const outputNode = nodes.find((node) => node.type === 'vfxOutput')
  const composition = useMemo(() => resolveComposition(mergeNode, nodes, edges), [edges, mergeNode, nodes])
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
  const undo = useCallback(() => {
    const history = historyRef.current
    if (!history.past.length) return
    const previous = history.past[history.past.length - 1]
    history.past = history.past.slice(0, -1)
    history.future = [history.present, ...history.future].slice(0, 20)
    history.present = previous
    history.signature = graphSignature(previous)
    history.lastEditAt = 0
    setNodes(previous.nodes)
    setEdges(previous.edges)
    setDuration(previous.duration)
    setDurationDraft(String(previous.duration))
    setFrameRate(previous.frameRate)
    setSelectedId((id) => previous.nodes.some((node) => node.id === id) ? id : previous.nodes[0]?.id ?? null)
    refreshHistoryButtons((value) => value + 1)
  }, [setEdges, setNodes])
  const redo = useCallback(() => {
    const history = historyRef.current
    if (!history.future.length) return
    const next = history.future[0]
    history.future = history.future.slice(1)
    history.past = [...history.past, history.present].slice(-20)
    history.present = next
    history.signature = graphSignature(next)
    history.lastEditAt = 0
    setNodes(next.nodes)
    setEdges(next.edges)
    setDuration(next.duration)
    setDurationDraft(String(next.duration))
    setFrameRate(next.frameRate)
    setSelectedId((id) => next.nodes.some((node) => node.id === id) ? id : next.nodes[0]?.id ?? null)
    refreshHistoryButtons((value) => value + 1)
  }, [setEdges, setNodes])
  useEffect(() => {
    const handleHistoryShortcut = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      const target = event.target
      const typingInText = target?.isContentEditable || target?.tagName === 'TEXTAREA' || (target?.tagName === 'INPUT' && ['text', 'search', 'url', 'email', 'password', 'tel'].includes(target.type))
      if (typingInText) return
      const key = event.key.toLowerCase()
      if (key === 'z' && event.shiftKey) {
        event.preventDefault()
        redo()
      } else if (key === 'z') {
        event.preventDefault()
        undo()
      } else if (key === 'y') {
        event.preventDefault()
        redo()
      }
    }
    window.addEventListener('keydown', handleHistoryShortcut)
    return () => window.removeEventListener('keydown', handleHistoryShortcut)
  }, [redo, undo])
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
    if (context) drawComposition(context, composition, frame)
  }
  const exportVfx = async () => {
    if (!composition || !hasOutputConnection || exporting) return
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
        renderCanvasFrame(canvas, frame)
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

  return <main className="vfx-page">
    <header className="vfx-header">
      <div className="vfx-project-title"><Sparkles size={19} /><input className="vfx-project-name" aria-label="项目名称" value={projectName} onChange={(event) => setProjectName(event.target.value)} /><button className="vfx-save-button" onClick={saveProject} disabled={saving}><Save size={14} />{saving ? '保存中…' : '保存'}</button><button className="vfx-history-button" title="撤销（Ctrl+Z）" aria-label="撤销" disabled={!historyRef.current.past.length} onClick={undo}><Undo2 size={14} /></button><button className="vfx-history-button" title="重做（Ctrl+Shift+Z / Ctrl+Y）" aria-label="重做" disabled={!historyRef.current.future.length} onClick={redo}><Redo2 size={14} /></button><span>{saveStatus || '连接节点，组合视觉效果'}</span></div>
      <span className="vfx-header-caption">节点合成 · 帧动画</span>
    </header>
    <div className="vfx-workspace">
      <section className="vfx-node-editor" aria-label="VFX 节点画布">
        <aside className="vfx-node-library">
          <strong>节点</strong>
          <button onClick={addText}><Type size={16} />文字</button>
          <button onClick={addTransform}><Move size={16} />Basic Transform</button>
          <button onClick={() => { const id = `mask-${Date.now()}`; const name = `Mask ${nodes.filter((node) => node.type === 'vfxMask').length + 1}`; setNodes((items) => [...items, makeMaskNode(id, { x: 80, y: 490 }, name)]); setSelectedId(id) }}><Circle size={16} />Mask</button>
          <button onClick={() => { const id = `lightning-${Date.now()}`; setNodes((items) => [...items, makeLightningNode(id, { x: 700, y: 500 })]); setSelectedId(id) }}><Zap size={16} />Lightning</button>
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
            {composition || selected?.type === 'vfxMask' || selected?.type === 'vfxLightning' ? <VfxPreviewBoundary><VfxPreview composition={composition} frame={currentFrame} selectedNode={selected} renderVersion={previewRenderVersion} width={960} height={540} onUpdateNode={updateNode} /></VfxPreviewBoundary> : <div className="vfx-preview-empty">将图层连接到“合成”节点即可预览。</div>}
          </div>
          <div className="vfx-preview-render-row"><button onClick={() => { setPreviewRendering(true); requestAnimationFrame(() => { setPreviewRenderVersion((version) => version + 1); window.setTimeout(() => setPreviewRendering(false), 500) }) }} disabled={!composition || previewRendering}><Play size={13} />{previewRendering ? '渲染中…' : '渲染预览'}</button><span>渲染当前帧 · {currentFrame}</span></div>
          <small>{composition ? `预览合成结果 · 主输入 ${Math.round(composition.mix * 100)}%` : '将图层连接到“合成”节点即可预览。'}</small>
        </section>
        <section className="vfx-properties">
          <div className="vfx-section-title">
            <strong>节点属性</strong>
            {selected && selected.type !== 'vfxOutput' && <button title="删除节点" onClick={removeSelected}><Trash2 size={14} /></button>}
          </div>
          <NodeProperties node={selected} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} composition={composition} hasOutputConnection={hasOutputConnection} exporting={exporting} exportMessage={exportMessage} exportVfx={exportVfx} />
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
    <footer className="vfx-status">VFX 图表 · {nodes.length} 个节点 · {edges.length} 条连接 <span>{saveStatus || '节点、连接、参数和关键帧可通过“保存”写入项目 JSON'}</span></footer>
  </main>
}
