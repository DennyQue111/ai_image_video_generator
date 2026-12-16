import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import ReactFlow, { Background, Controls, MiniMap, useReactFlow } from 'reactflow'
import axios from 'axios'
import 'reactflow/dist/style.css'
import { useCanvasElements } from '../hooks/useCanvasElements'
import ImageNode from '../components/ImageNode'
const ModelNode = lazy(() => import('../components/ModelNode'))
const DirectorStageNode = lazy(() => import('../components/DirectorStageNode'))
import CameraAngleNode from '../components/CameraAngleNode'
import Toolbar from '../components/Toolbar'
import RightPanel from '../components/RightPanel'
import ProjectBar from '../components/ProjectBar'

const TOOLBAR_WIDTH = 240
const RIGHT_PANEL_WIDTH = 300
const FREE_CANVAS_CACHE_KEY = 'ai-image-video-generator:free-canvas:workspace:v1'

// 自定义节点类型映射
const nodeTypes = { imageNode: ImageNode, modelNode: ModelNode, cameraNode: CameraAngleNode, directorStageNode: DirectorStageNode }

function FreeCanvasDropHandler({ onFiles }) {
  const { screenToFlowPosition } = useReactFlow()
  const [draggingFiles, setDraggingFiles] = useState(false)
  const dragDepth = useRef(0)

  useEffect(() => {
    const isFileDrag = (event) => Array.from(event.dataTransfer?.types || []).includes('Files')
    const handleDragEnter = (event) => {
      if (!isFileDrag(event)) return
      event.preventDefault()
      dragDepth.current += 1
      setDraggingFiles(true)
    }
    const handleDragOver = (event) => {
      if (!isFileDrag(event)) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
    }
    const handleDragLeave = (event) => {
      if (!isFileDrag(event)) return
      dragDepth.current = Math.max(0, dragDepth.current - 1)
      if (!dragDepth.current) setDraggingFiles(false)
    }
    const handleDrop = (event) => {
      if (!isFileDrag(event)) return
      event.preventDefault()
      dragDepth.current = 0
      setDraggingFiles(false)
      const files = Array.from(event.dataTransfer.files || []).filter((file) => file.type.startsWith('image/'))
      if (files.length) onFiles(files, screenToFlowPosition({ x: event.clientX, y: event.clientY }))
      else if (event.dataTransfer.files?.length) alert('请拖入图片文件。')
    }
    window.addEventListener('dragenter', handleDragEnter)
    window.addEventListener('dragover', handleDragOver)
    window.addEventListener('dragleave', handleDragLeave)
    window.addEventListener('drop', handleDrop)
    return () => {
      window.removeEventListener('dragenter', handleDragEnter)
      window.removeEventListener('dragover', handleDragOver)
      window.removeEventListener('dragleave', handleDragLeave)
      window.removeEventListener('drop', handleDrop)
    }
  }, [onFiles, screenToFlowPosition])

  return draggingFiles ? <div className="canvas-drop-overlay">松开鼠标导入图片</div> : null
}

// 统一格式化后端错误，避免 alert 显示 [object Object]
function formatErr(err) {
  const detail = err?.response?.data?.detail
  if (detail) {
    if (typeof detail === 'string') return detail
    try {
      // FastAPI 校验错误是数组，序列化成可读文本
      return JSON.stringify(detail)
    } catch {
      return String(detail)
    }
  }
  return err?.message || String(err)
}

const loadCanvasImage = (src) => new Promise((resolve, reject) => {
  const image = new window.Image()
  image.crossOrigin = 'anonymous'
  image.onload = () => resolve(image)
  image.onerror = () => reject(new Error(`无法加载概念图素材：${src}`))
  image.src = src
})

function drawContain(ctx, image, x, y, width, height) {
  const scale = Math.min(width / image.naturalWidth, height / image.naturalHeight)
  const drawWidth = image.naturalWidth * scale
  const drawHeight = image.naturalHeight * scale
  ctx.drawImage(image, x + (width - drawWidth) / 2, y + (height - drawHeight) / 2, drawWidth, drawHeight)
}

async function createConceptSheetBlob({ bodyUrl, backUrl, faceSourceUrl }) {
  const [body, back, faceSource] = await Promise.all([bodyUrl, backUrl, faceSourceUrl].map(loadCanvasImage))
  const canvas = document.createElement('canvas')
  // 正面/背面源图是 768×1344；为避免在概念拼图中变成缩略图，两个身体面板按近原尺寸排版。
  canvas.width = 2688
  canvas.height = 1536
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#111827'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = '#f8fafc'
  ctx.font = '700 34px system-ui, sans-serif'
  ctx.fillText('CHARACTER CONCEPT · IDENTITY / COSTUME / FACE DETAIL', 56, 60)
  const panels = [
    { x: 56, y: 112, width: 780, height: 1368, label: 'FRONT BODY' },
    { x: 864, y: 112, width: 780, height: 1368, label: 'BACK VIEW' },
    { x: 1672, y: 112, width: 960, height: 1368, label: 'FACE DETAIL · 2× SOURCE' },
  ]
  panels.forEach((panel) => {
    ctx.fillStyle = '#1f2937'
    ctx.fillRect(panel.x, panel.y, panel.width, panel.height)
    ctx.strokeStyle = '#475569'
    ctx.lineWidth = 2
    ctx.strokeRect(panel.x, panel.y, panel.width, panel.height)
    ctx.fillStyle = '#cbd5e1'
    ctx.font = '600 20px system-ui, sans-serif'
    ctx.fillText(panel.label, panel.x + 18, panel.y + 34)
  })
  drawContain(ctx, body, panels[0].x + 14, panels[0].y + 52, panels[0].width - 28, panels[0].height - 68)
  drawContain(ctx, back, panels[1].x + 14, panels[1].y + 52, panels[1].width - 28, panels[1].height - 68)
  // 脸部细节从图像最上沿向下取上半幅，优先保证头顶和头发完整；身体是否进入裁切不重要。
  const cropHeight = Math.round(faceSource.naturalHeight * 0.5)
  const cropWidth = Math.round(faceSource.naturalWidth * 0.5)
  const cropX = Math.round(faceSource.naturalWidth * 0.25)
  const cropY = 0
  const facePanel = panels[2]
  const innerX = facePanel.x + 20
  const innerY = facePanel.y + 52
  const innerWidth = facePanel.width - 40
  const innerHeight = facePanel.height - 70
  const cropScale = Math.min(innerWidth / cropWidth, innerHeight / cropHeight)
  const drawWidth = cropWidth * cropScale
  const drawHeight = cropHeight * cropScale
  ctx.drawImage(faceSource, cropX, cropY, cropWidth, cropHeight, innerX + (innerWidth - drawWidth) / 2, innerY + (innerHeight - drawHeight) / 2, drawWidth, drawHeight)
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('概念图拼接失败')), 'image/png'))
}

async function createHeadlessBodyBlob({ sourceUrl, chinY }) {
  const source = await loadCanvasImage(sourceUrl)
  const cropY = Math.round(Math.max(0.12, Math.min(0.72, chinY)) * source.naturalHeight)
  const canvas = document.createElement('canvas')
  canvas.width = source.naturalWidth
  canvas.height = Math.max(1, source.naturalHeight - cropY)
  const ctx = canvas.getContext('2d')
  ctx.drawImage(source, 0, cropY, source.naturalWidth, source.naturalHeight - cropY, 0, 0, canvas.width, canvas.height)
  return new Promise((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('无头身体裁切失败')), 'image/png'))
}

export default function FreeCanvas() {
  const routerLocation = useLocation()
  const openedShotRef = useRef(null)
  const openedProjectRef = useRef(null)
  const {
    nodes,
    edges,
    selectedId,
    selectedElement,
    selectedElements,
    addNode,
    removeNode,
    selectNode,
    onSelectionChange,
    onConnect,
    onNodesChange,
    onEdgesChange,
    addEdgeBetween,
    updateNode,
    clearAll,
    bringToFront,
    toSaveData,
    loadFromData,
    setNodes,
  } = useCanvasElements()

  const handleDropImages = async (files, position) => {
    for (const [index, file] of files.entries()) {
      const formData = new FormData()
      formData.append('file', file)
      try {
        const response = await axios.post('/api/upload-image', formData)
        if (response.data.url) addNode({ src: response.data.url, width: 256, height: 256, position: { x: position.x + index * 28, y: position.y + index * 28 } })
      } catch (error) {
        alert(`导入 ${file.name} 失败：${formatErr(error)}`)
      }
    }
  }

  const [loading, setLoading] = useState(false)
  const [currentProject, setCurrentProject] = useState(null)
  const [cacheReady, setCacheReady] = useState(false)
  const [previewImage, setPreviewImage] = useState(null)
  const selectedDirectorStage = nodes.some((node) => node.id === selectedId && node.type === 'directorStageNode')

  useEffect(() => {
    if (!previewImage) return undefined
    const handleKeyDown = (event) => { if (event.key === 'Escape') setPreviewImage(null) }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [previewImage])

  useEffect(() => {
    setNodes((currentNodes) => currentNodes.map((node) => node.type === 'imageNode'
      ? { ...node, data: { ...node.data, onPreview: setPreviewImage } }
      : node))
  }, [setNodes])

  const handleModelUpload = async (file) => {
    setLoading(true)
    try {
      const formData = new FormData()
      formData.append('file', file)
      const res = await axios.post('/api/upload-model', formData)
      const model = res.data
      addNode({
        type: 'modelNode',
        src: model.url,
        width: 320,
        height: 240,
        mediaType: 'model',
        data: { format: model.format, filename: model.filename, sizeBytes: model.size_bytes },
        position: { x: 120 + nodes.length * 25, y: 160 + nodes.length * 25 },
      })
    } catch (err) {
      alert('模型上传失败: ' + formatErr(err))
    } finally {
      setLoading(false)
    }
  }

  // 从已选图片创建相机节点；机位参数和源图关系都会保存在画布中。
  const handleAddCamera = () => {
    const el = selectedElement
    if (!el || el.type !== 'image') return
    const cameraId = addNode({
      type: 'cameraNode',
      width: 270,
      height: 390,
      mediaType: 'camera',
      position: { x: (el.x || 0) + (el.width || 256) + 100, y: el.y || 0 },
      data: {
        sourceId: el.id,
        sourceImageUrl: el.src,
        yaw: 0,
        pitch: 0,
        distance: 1,
        outputWidth: 1024,
        outputHeight: 1024,
        onGenerate: handleCameraGenerate,
      },
    })
    addEdgeBetween(el.id, cameraId)
  }

  // 由相机节点触发：将姿态发送到 Qwen 2511 多角度工作流，并把结果接回画布。
  async function handleCameraGenerate({ nodeId, sourceImageUrl, sourceId, yaw, pitch, distance, outputWidth = 1024, outputHeight = 1024 }) {
    if (!sourceImageUrl) return
    setLoading(true)
    updateNode(nodeId, { generating: true })
    try {
      const res = await axios.post('/api/camera-angle', {
        image_url: sourceImageUrl,
        yaw,
        pitch,
        distance,
        width: outputWidth,
        height: outputHeight,
      })
      const item = res.data.images?.[0]
      if (!item) throw new Error('未返回角度图片')
      const imgUrl = item.url || item.local_url
      const cameraNode = nodes.find((node) => node.id === nodeId)
      const previewScale = Math.min(300 / outputWidth, 300 / outputHeight)
      const resultId = addNode({
        src: imgUrl,
        width: Math.round(outputWidth * previewScale),
        height: Math.round(outputHeight * previewScale),
        position: {
          x: (cameraNode?.position.x || 300) + (cameraNode?.data.width || 270) + 120,
          y: cameraNode?.position.y || 180,
        },
        data: { camera: res.data.camera, cameraPrompt: res.data.prompt },
      })
      if (sourceId) addEdgeBetween(sourceId, resultId)
      addEdgeBetween(nodeId, resultId)
      updateNode(nodeId, { lastPrompt: res.data.prompt, lastCamera: res.data.camera })
    } catch (err) {
      alert('相机角度生成失败: ' + formatErr(err))
    } finally {
      updateNode(nodeId, { generating: false })
      setLoading(false)
    }
  }

  const restoreCanvas = (canvas) => {
    loadFromData(canvas)
    // JSON 不保存函数；恢复相机节点时重新绑定生成回调。
    setTimeout(() => setNodes((existing) => existing.map((node) => node.type === 'cameraNode'
      ? { ...node, data: { ...node.data, onGenerate: handleCameraGenerate } }
      : node)), 0)
  }

  // 缓存只恢复上一次离开页面时的工作区，不替代用户主动保存的自由画布 JSON。
  useEffect(() => {
    try {
      const cached = JSON.parse(localStorage.getItem(FREE_CANVAS_CACHE_KEY) || 'null')
      if (cached?.canvas?.nodes) {
        restoreCanvas(cached.canvas)
        setCurrentProject(cached.currentProject || null)
      }
    } catch (err) {
      console.warn('restore free canvas cache failed', err)
    } finally {
      setCacheReady(true)
    }
  }, [])

  useEffect(() => {
    if (!cacheReady) return
    try {
      localStorage.setItem(FREE_CANVAS_CACHE_KEY, JSON.stringify({
        currentProject,
        canvas: toSaveData(),
        cachedAt: new Date().toISOString(),
      }))
    } catch (err) {
      // 本地存储不足时不影响正常画布使用和正式保存。
      console.warn('save free canvas cache failed', err)
    }
  }, [cacheReady, currentProject, nodes, edges, toSaveData])

  // 从镜头表进入时，画布绑定于该镜头 JSON，而不是独立的 project 文件。
  useEffect(() => {
    const params = new URLSearchParams(routerLocation.search)
    const breakdown = params.get('shot_breakdown')
    const shotId = params.get('shot')
    const key = breakdown && shotId ? `${breakdown}/${shotId}` : null
    if (!key || openedShotRef.current === key) return
    openedShotRef.current = key
    axios.get(`/api/shot_breakdowns/${encodeURIComponent(breakdown)}/shots/${encodeURIComponent(shotId)}/canvas`).then((res) => {
      restoreCanvas(res.data.canvas)
      setCurrentProject(res.data.shot?.shot_no || shotId)
    }).catch((err) => {
      openedShotRef.current = null
      alert('打开镜头自由画布失败: ' + formatErr(err))
    })
  }, [routerLocation.search])

  // 普通自由画布项目与镜头画布完全独立，仍可随时保存、打开和删除。
  const handleSaveProject = async (name) => {
    const res = await axios.post('/api/projects/save', { name, ...toSaveData() })
    if (res.data.success) setCurrentProject(res.data.name)
  }

  const handleLoadProject = async (name) => {
    const res = await axios.get(`/api/projects/${encodeURIComponent(name)}`)
    if (res.data.success && res.data.project) {
      restoreCanvas(res.data.project)
      setCurrentProject(res.data.project.name || name)
    }
  }

  const handleNewProject = () => {
    clearAll()
    setCurrentProject(null)
  }

  // 保留以前的 /free_canvas?project=项目名 直接打开方式。
  useEffect(() => {
    const projectName = new URLSearchParams(routerLocation.search).get('project')
    if (!projectName || openedProjectRef.current === projectName) return
    openedProjectRef.current = projectName
    handleLoadProject(projectName).catch((err) => {
      openedProjectRef.current = null
      alert('打开自由画布项目失败: ' + formatErr(err))
    })
  }, [routerLocation.search])

  // 文生图：调用后端 → 结果加到画布中央
  const handleTextToImage = async (prompt, model = 'comfyui-flux2', width = 1024, height = 1024) => {
    setLoading(true)
    try {
      // 按模型设置合理默认参数
      const isComfyui = model.startsWith('comfyui')
      const isFlux2 = model === 'comfyui-flux2'
      const isFlux3 = model === 'comfyui-flux3'
      const isZImageTurbo = model === 'comfyui-z-image-turbo'
      // Flux2 / Z-Image 的 latent 要求宽高是 16 的倍数，自动对齐
      const align16 = (v) => Math.max(16, Math.round(v / 16) * 16)
      const finalWidth = (isFlux2 || isFlux3 || isZImageTurbo) ? align16(width) : width
      const finalHeight = (isFlux2 || isFlux3 || isZImageTurbo) ? align16(height) : height
      const payload = {
        prompt,
        model,
        width: finalWidth,
        height: finalHeight,
        seed: -1,
      }
      if (isFlux2) {
        payload.steps = 20
        payload.cfg = 3.5
      } else if (isFlux3) {
        payload.steps = 50
        payload.cfg = 1.0
      } else if (isZImageTurbo) {
        payload.steps = 8
        payload.cfg = 1.0
      } else if (isComfyui) {
        // QwenImage 文生图
        payload.steps = 8
        payload.cfg = 1.0
      }
      const res = await axios.post('/api/text-to-image', payload)
      if (res.data.success && res.data.images?.[0]) {
        const img = res.data.images[0]
        const imgUrl = img.url || img.local_url
        const imgEl = new window.Image()
        imgEl.crossOrigin = 'anonymous'
        imgEl.onload = () => {
          const maxSize = 256
          let w = imgEl.width || 256
          let h = imgEl.height || 256
          if (w > maxSize || h > maxSize) {
            const ratio = Math.min(maxSize / w, maxSize / h)
            w = Math.round(w * ratio)
            h = Math.round(h * ratio)
          }
          // 文生图无源图，放在画布左侧
          addNode({
            src: imgUrl,
            width: w,
            height: h,
            position: { x: 100, y: 150 + nodes.length * 30 },
          })
        }
        imgEl.src = imgUrl
      } else {
        alert('生成失败：未返回图片')
      }
    } catch (err) {
      console.error('Text to image failed:', err)
      alert('生成失败: ' + formatErr(err))
    } finally {
      setLoading(false)
    }
  }

  // 图生图：选中图片作为源图 → 生成结果 → 自动连线
  // 支持多图融合：选中多个节点时把所有图都作为输入
  const handleImageToImage = async (prompt, model = 'gemini-2.5-flash-image', width = 1024, height = 1024) => {
    const imgs = selectedElements.length > 0 ? selectedElements : selectedElement ? [selectedElement] : []
    if (imgs.length === 0) return
    // Flux2 latent 要求宽高各为 16 的倍数，就近对齐
    const isFlux2 = model === 'comfyui-flux-kontext'
    const isFlux3 = model === 'comfyui-flux3'
    const align16 = (v) => Math.max(16, Math.round(v / 16) * 16)
    const finalWidth = (isFlux2 || isFlux3) ? align16(width) : width
    const finalHeight = (isFlux2 || isFlux3) ? align16(height) : height
    setLoading(true)
    try {
      const res = await axios.post('/api/image-to-image', {
        prompt,
        // 后端 ImageInput 期望 { url, description } 对象数组
        images: imgs.map((el) => ({ url: el.src })),
        model,
        width: finalWidth,
        height: finalHeight,
      })
      if (res.data.success && res.data.images?.[0]) {
        const img = res.data.images[0]
        const imgUrl = img.url || img.local_url
        const imgEl = new window.Image()
        imgEl.crossOrigin = 'anonymous'
        imgEl.onload = () => {
          const maxSize = 256
          let w = imgEl.width || imgs[0].width
          let h = imgEl.height || imgs[0].height
          if (w > maxSize || h > maxSize) {
            const ratio = Math.min(maxSize / w, maxSize / h)
            w = Math.round(w * ratio)
            h = Math.round(h * ratio)
          }
          // 结果放在所有源图最右侧 + 从每个源图都连线到结果
          const maxX = Math.max(...imgs.map((el) => el.x + el.width))
          const minY = Math.min(...imgs.map((el) => el.y))
          const resultId = addNode({
            src: imgUrl,
            width: w,
            height: h,
            position: { x: maxX + 100, y: minY },
          })
          imgs.forEach((el) => addEdgeBetween(el.id, resultId))
        }
        imgEl.src = imgUrl
      }
    } catch (err) {
      alert('图生图失败: ' + formatErr(err))
    } finally {
      setLoading(false)
    }
  }

  // 蒙版局部重绘：原图与黑白 mask 交给 FLUX.2 Klein，结果自动连回源图。
  const handleInpaint = async ({ prompt, maskImage, model = 'comfyui-flux2-inpaint', width, height }) => {
    const el = selectedElement
    if (!el || el.type !== 'image') return false
    setLoading(true)
    try {
      const res = await axios.post('/api/inpaint-image', {
        prompt,
        base_image: el.src,
        mask_image: maskImage,
        model,
        width,
        height,
        grow_mask_by: 8,
      })
      const item = res.data.images?.[0]
      if (!item) throw new Error('未返回局部重绘图片')
      const imgUrl = item.url || item.local_url
      const maxPreview = 320
      const scale = Math.min(maxPreview / width, maxPreview / height)
      const resultId = addNode({
        src: imgUrl,
        width: Math.round(width * scale),
        height: Math.round(height * scale),
        position: { x: (el.x || 0) + (el.width || 256) + 100, y: el.y || 0 },
        data: { operation: 'inpaint', prompt },
      })
      addEdgeBetween(el.id, resultId)
      return true
    } catch (err) {
      alert('Inpainting 失败: ' + formatErr(err))
      return false
    } finally {
      setLoading(false)
    }
  }

  // 图生图·放大：选中单图 → SeedVR2 超清放大 → 结果作为新节点连线到原图
  const handleUpscale = async (ratio = 2) => {
    const el = selectedElement
    if (!el) return
    setLoading(true)
    try {
      const res = await axios.post('/api/upscale-image', {
        image_url: el.src,
        ratio,
        model: 'comfyui-seedvr2',
      })
      if (res.data.success && res.data.images?.[0]) {
        const img = res.data.images[0]
        const imgUrl = img.url || img.local_url
        const imgEl = new window.Image()
        imgEl.crossOrigin = 'anonymous'
        imgEl.onload = () => {
          const maxSize = 320
          let w = imgEl.width || el.width
          let h = imgEl.height || el.height
          if (w > maxSize || h > maxSize) {
            const r = Math.min(maxSize / w, maxSize / h)
            w = Math.round(w * r)
            h = Math.round(h * r)
          }
          const resultId = addNode({
            src: imgUrl,
            width: w,
            height: h,
            position: { x: (el.x || 0) + (el.width || 256) + 100, y: el.y || 0 },
          })
          addEdgeBetween(el.id, resultId)
        }
        imgEl.src = imgUrl
      }
    } catch (err) {
      alert('放大失败: ' + formatErr(err))
    } finally {
      setLoading(false)
    }
  }

  // 角色概念图：正面、背面、无头身体与 2× 脸部细节均保留为独立资产，最终再拼成一张低显存 MiniMax 参考图。
  const handleGenerateConceptSheet = async (extraInstruction = '', chinAdjustment = 0) => {
    const source = selectedElement
    if (!source || source.type !== 'image' || selectedElements.length > 1) return
    const instruction = extraInstruction.trim()
    const suffix = instruction ? ` Additional constraints: ${instruction}` : ''
    const createFluxImage = async (imageUrl, prompt) => {
      const res = await axios.post('/api/image-to-image', {
        model: 'comfyui-flux-kontext',
        images: [{ url: imageUrl }],
        prompt,
        width: 768,
        height: 1344,
      })
      const item = res.data.images?.[0]
      if (!item) throw new Error('Flux 未返回概念图素材')
      return item.url || item.local_url
    }
    const createNode = (src, role, x, y, parentId, prompt = '') => {
      const nodeId = addNode({
        src,
        width: 180,
        height: 315,
        position: { x, y },
        data: { operation: 'character-concept', conceptRole: role, prompt },
      })
      if (parentId) addEdgeBetween(parentId, nodeId)
      return nodeId
    }
    setLoading(true)
    try {
      const frontPrompt = `Create a full-body front-view image of the exact character in the input image. The character faces straight toward the camera and stands naturally with both arms relaxed at the sides. Keep the character exactly consistent with the input image. Use a seamless pure white studio backdrop with soft, even professional studio lighting and a subtle natural floor contact shadow. Replace the input background completely; do not preserve or reproduce any part of it. One character only. No props. No text.${suffix}`
      const frontUrl = await createFluxImage(source.src, frontPrompt)
      const frontId = createNode(frontUrl, '正面全身锚图', (source.x || 0) + (source.width || 256) + 100, source.y || 0, source.id, frontPrompt)

      const backPrompt = `Create a full-body back-view image of the exact same character in the input image. The character faces directly away from the camera and stands naturally with both arms relaxed at the sides. Keep the character exactly consistent with the input image. Use the same seamless pure white studio backdrop and soft, even professional studio lighting. Replace the input background completely; do not preserve or reproduce any part of it. One character only. No props. No text.${suffix}`
      const backUrl = await createFluxImage(frontUrl, backPrompt)
      const backId = createNode(backUrl, '背面全身锚图', (source.x || 0) + (source.width || 256) + 320, source.y || 0, frontId, backPrompt)

      const headCropRes = await axios.post('/api/concept-head-crop', { image: frontUrl })
      const detectedChinY = Number(headCropRes.data.chin_y)
      if (!Number.isFinite(detectedChinY)) throw new Error('Qwen3-VL 未返回有效下巴位置')
      const chinY = Math.max(0.12, Math.min(0.72, detectedChinY + chinAdjustment))
      const bodyBlob = await createHeadlessBodyBlob({ sourceUrl: frontUrl, chinY })
      const bodyFormData = new FormData()
      bodyFormData.append('file', new File([bodyBlob], `character_body_${Date.now()}.png`, { type: 'image/png' }))
      const bodyUploadRes = await axios.post('/api/upload-image', bodyFormData)
      if (!bodyUploadRes.data.url) throw new Error('无头身体裁切结果上传失败')
      const bodyUrl = bodyUploadRes.data.url
      const bodyId = createNode(bodyUrl, `正面无头身体（下巴 ${Math.round(chinY * 100)}%）`, (source.x || 0) + (source.width || 256) + 540, source.y || 0, frontId)

      const upscaleRes = await axios.post('/api/upscale-image', { image_url: frontUrl, ratio: 2, model: 'comfyui-seedvr2' })
      const upscaleItem = upscaleRes.data.images?.[0]
      if (!upscaleItem) throw new Error('SeedVR2 未返回放大图片')
      const upscaleUrl = upscaleItem.url || upscaleItem.local_url
      const upscaleId = createNode(upscaleUrl, '正面 2× 放大源图', (source.x || 0) + (source.width || 256) + 320, (source.y || 0) + 360, frontId)

      const conceptBlob = await createConceptSheetBlob({ bodyUrl, backUrl, faceSourceUrl: upscaleUrl })
      const formData = new FormData()
      formData.append('file', new File([conceptBlob], `character_concept_${Date.now()}.png`, { type: 'image/png' }))
      const uploadRes = await axios.post('/api/upload-image', formData)
      if (!uploadRes.data.url) throw new Error('概念拼图上传失败')
      const conceptId = addNode({
        src: uploadRes.data.url,
        width: 448,
        height: 256,
        position: { x: (source.x || 0) + (source.width || 256) + 780, y: source.y || 0 },
        data: { operation: 'character-concept-sheet', conceptRole: 'MiniMax 概念拼图', sourceFront: frontUrl, sourceBack: backUrl, sourceBody: bodyUrl, faceSource: upscaleUrl },
      })
      ;[bodyId, backId, upscaleId].forEach((nodeId) => addEdgeBetween(nodeId, conceptId))
    } catch (err) {
      alert('概念图生成失败：' + formatErr(err))
    } finally {
      setLoading(false)
    }
  }

  // 细化第一步：Qwen3-VL 分析图片 → 返回提示词（不生图）
  const handleRefineAnalyze = async () => {
    const el = selectedElement
    if (!el) return null
    setLoading(true)
    try {
      const res = await axios.post('/api/refine-analyze', { image: el.src })
      if (res.data.success) {
        return res.data.prompt
      }
    } catch (err) {
      alert('分析失败: ' + formatErr(err))
    } finally {
      setLoading(false)
    }
    return null
  }

  // 细化第二步：用户确认提示词 → Flux.2 生图 → 结果连线到原图
  const handleRefineGenerate = async (prompt, sourceUrl = null, width = 0, height = 0, label = 'refine', position = null) => {
    const el = selectedElement
    if (!el) return
    setLoading(true)
    try {
      const res = await axios.post('/api/refine-generate', {
        image: sourceUrl || el.src,
        prompt,
        model: 'flux-kontext',
        width,
        height,
      })
      if (res.data.success && res.data.images?.[0]) {
        const img = res.data.images[0]
        const imgUrl = img.url || img.local_url
        const imgEl = new window.Image()
        imgEl.crossOrigin = 'anonymous'
        imgEl.onload = () => {
          const maxSize = 320
          let w = imgEl.width || el.width
          let h = imgEl.height || el.height
          if (w > maxSize || h > maxSize) {
            const r = Math.min(maxSize / w, maxSize / h)
            w = Math.round(w * r)
            h = Math.round(h * r)
          }
          const resultId = addNode({
            src: imgUrl,
            width: w,
            height: h,
            position: position || { x: (el.x || 0) + (el.width || 256) + 100, y: el.y || 0 },
          })
          addEdgeBetween(el.id, resultId)
        }
        imgEl.src = imgUrl
      } else {
        alert('细化失败：未返回图片')
      }
    } catch (err) {
      alert(`${label === 'refine' ? '细化' : label}失败: ` + formatErr(err))
    } finally {
      setLoading(false)
    }
  }

  // 模型三视图第一步：让 Qwen 生成正视图提示词，返回前端供用户检查和编辑
  const handleModelViewPrompt = async (instruction) => {
    const el = selectedElement
    if (!el) return null
    setLoading(true)
    try {
      const promptRes = await axios.post('/api/model-view-prompt', {
        image: el.src,
        instruction,
      })
      const frontPrompt = promptRes.data.prompt
      if (!frontPrompt) throw new Error('Qwen 未返回正视图提示词')
      return frontPrompt
    } catch (err) {
      alert('正视图提示词生成失败: ' + formatErr(err))
      return null
    } finally {
      setLoading(false)
    }
  }

  // 模型三视图第二步：使用用户确认后的提示词生成正视图，再生成侧视图和背视图
  const handleModelViews = async (frontPrompt) => {
    const el = selectedElement
    if (!el || !frontPrompt?.trim()) return
    setLoading(true)
    try {
      const generate = async (sourceUrl, prompt, label, y) => {
        const res = await axios.post('/api/refine-generate', {
          image: sourceUrl,
          prompt,
          model: 'flux-kontext',
          width: 768,
          height: 1344,
        })
        const item = res.data.images?.[0]
        if (!item) throw new Error(`${label}未返回图片`)
        const imgUrl = item.url || item.local_url
        const imgEl = new window.Image()
        imgEl.crossOrigin = 'anonymous'
        await new Promise((resolve, reject) => {
          imgEl.onload = resolve
          imgEl.onerror = reject
          imgEl.src = imgUrl
        })
        const resultId = addNode({
          src: imgUrl,
          width: 192,
          height: 336,
          position: { x: (el.x || 0) + (el.width || 256) + 120, y },
        })
        return { id: resultId, url: imgUrl }
      }

      const baseX = el.y || 0
      const front = await generate(
        el.src,
        frontPrompt.trim(),
        '正视图',
        baseX,
      )
      const sidePrompt = 'Using this character front view as the reference, generate the exact same character in a strict left side view, full body, natural standing pose, hands naturally down, no props, 9:16 portrait composition, preserve the original image style, pure white studio background and studio lighting.'
      const backPrompt = 'Using this character front view as the reference, generate the exact same character in a strict back view, full body, natural standing pose, hands naturally down, no props, 9:16 portrait composition, preserve the original image style, pure white studio background and studio lighting.'
      const side = await generate(front.url, sidePrompt, '侧视图', baseX + 360)
      const back = await generate(front.url, backPrompt, '背视图', baseX + 720)
      addEdgeBetween(el.id, front.id)
      addEdgeBetween(front.id, side.id)
      addEdgeBetween(front.id, back.id)
    } catch (err) {
      alert('模型三视图生成失败: ' + formatErr(err))
    } finally {
      setLoading(false)
    }
  }

  // 图片分割：支持 2×2（1分4）和 2×4（1分8）平均切图；结果自动上传并连回源图。
  const handleSplit = async (mode = '4') => {
    const el = selectedElement
    if (!el) return
    setLoading(true)
    try {
      const imgEl = new window.Image()
      imgEl.crossOrigin = 'anonymous'
      await new Promise((resolve, reject) => {
        imgEl.onload = resolve
        imgEl.onerror = () => reject(new Error('图片加载失败，无法分割'))
        imgEl.src = el.src
      })
      const w = imgEl.naturalWidth
      const h = imgEl.naturalHeight
      const cols = 2
      const rows = mode === '8' ? 4 : 2
      const tileW = Math.floor(w / cols)
      const tileH = Math.floor(h / rows)
      const regions = []
      for (let row = 0; row < rows; row++) {
        for (let col = 0; col < cols; col++) {
          regions.push({
            sx: col * tileW,
            sy: row * tileH,
            col,
            row,
          })
        }
      }
      const baseX = (el.x || 0) + (el.width || 256) + 80
      const baseY = el.y || 0
      const thumbMax = 200

      for (let i = 0; i < regions.length; i++) {
        const r = regions[i]
        const canvas = document.createElement('canvas')
        canvas.width = tileW
        canvas.height = tileH
        const ctx = canvas.getContext('2d')
        ctx.drawImage(imgEl, r.sx, r.sy, tileW, tileH, 0, 0, tileW, tileH)

        // 转 blob → 上传后端 → 拿到 /static/... URL
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
        const formData = new FormData()
        formData.append('file', blob, `split_${i}.png`)
        const res = await axios.post('/api/upload-image', formData)
        const imgUrl = res.data.url

        // 缩略图尺寸
        let tw = tileW, th = tileH
        if (tw > thumbMax || th > thumbMax) {
          const ratio = Math.min(thumbMax / tw, thumbMax / th)
          tw = Math.round(tw * ratio)
          th = Math.round(th * ratio)
        }
        const resultId = addNode({
          src: imgUrl,
          width: tw,
          height: th,
          position: { x: baseX + r.col * (thumbMax + 20), y: baseY + r.row * (thumbMax + 20) },
        })
        addEdgeBetween(el.id, resultId)
      }
    } catch (err) {
      alert('分割失败: ' + formatErr(err))
    } finally {
      setLoading(false)
    }
  }

  // YOLO 实例分割：提取人物前景与透明背景，结果自动连回源图
  const handleYoloSplit = async (confidence = 0.25) => {
    const el = selectedElement
    if (!el) return
    setLoading(true)
    try {
      const res = await axios.post('/api/yolo-split', {
        image: el.src,
        classes: ['person'],
        confidence,
      })
      const results = res.data.images || []
      if (!results.length) throw new Error('YOLO 未返回拆分结果')
      const baseX = (el.x || 0) + (el.width || 256) + 100
      for (let i = 0; i < results.length; i++) {
        const item = results[i]
        const imgEl = new window.Image()
        imgEl.crossOrigin = 'anonymous'
        await new Promise((resolve, reject) => {
          imgEl.onload = resolve
          imgEl.onerror = reject
          imgEl.src = item.url
        })
        const maxSize = 320
        let w = imgEl.naturalWidth || el.width || 256
        let h = imgEl.naturalHeight || el.height || 256
        if (w > maxSize || h > maxSize) {
          const ratio = Math.min(maxSize / w, maxSize / h)
          w = Math.round(w * ratio)
          h = Math.round(h * ratio)
        }
        const resultId = addNode({
          src: item.url,
          width: w,
          height: h,
          position: { x: baseX, y: (el.y || 0) + i * (h + 24) },
        })
        addEdgeBetween(el.id, resultId)
      }
    } catch (err) {
      alert('YOLO 拆分失败: ' + formatErr(err))
    } finally {
      setLoading(false)
    }
  }

  // Qwen3 生成视频提示词：选中图片 + 用户基本需求 → 返回完整提示词
  const handleGenerateVideoPrompt = async (instruction) => {
    const el = selectedElement
    if (!el) return null
    setLoading(true)
    try {
      const res = await axios.post('/api/generate-video-prompt', {
        image: el.src,
        instruction: instruction || '',
      })
      if (res.data.success) {
        return res.data.prompt
      }
    } catch (err) {
      alert('生成提示词失败: ' + formatErr(err))
    } finally {
      setLoading(false)
    }
    return null
  }

  // 图生视频：选中图片 → 生成视频 → 自动连线
  const handleImageToVideo = async (prompt, duration = 5, aspect = '16:9', workflowType = 'ref2va', referenceElements = null, keyframes = null, provider = 'runninghub') => {
    const isRunningHub = provider === 'runninghub'
    const activeWorkflow = isRunningHub ? 'pika_ref2va' : workflowType
    const isFl2va = !isRunningHub && activeWorkflow === 'fl2va'
    const imgs = isFl2va
      ? [keyframes?.firstFrame, keyframes?.lastFrame].filter(Boolean)
      : (referenceElements?.length ? referenceElements : (selectedElements.length > 0 ? selectedElements : selectedElement ? [selectedElement] : []))
    if (isFl2va && !keyframes?.firstFrame) {
      alert('FL2VA 至少需要指定一张首帧图片')
      return
    }
    if (imgs.length === 0) return
    if (isRunningHub && !prompt?.trim()) {
      alert('RunningHub 图生视频需要先填写提示词')
      return
    }
    if (!isFl2va && imgs.length > 9) {
      alert('最多支持 9 张参考图，请减少选中数量')
      return
    }
    if (!isRunningHub && activeWorkflow === 'pika_ref2va' && duration > 8 && !confirm(`本地 Pika H3 Flex ${duration}s 多参考生成在 12GB 显存上可能耗时较长或 OOM，是否继续？`)) return
    // 12GB 显存软警告：>8s 容易 OOM
    if (!isRunningHub && duration > 8 && !confirm(`视频时长 ${duration}s 在 12GB 显存上可能 OOM，是否继续？`)) {
      return
    }
    // 分辨率映射
    const [width, height] = aspect === '9:16' ? [768, 1344] : [1344, 768]
    setLoading(true)
    try {
      let video
      if (isRunningHub) {
        const submitted = await axios.post('/api/runninghub/minimax-pika', {
          prompt,
          duration,
          width,
          height,
          fps: 24,
          reference_images: imgs.map((el) => el.src),
        })
        const taskId = submitted.data.taskId
        if (!taskId) throw new Error(submitted.data.errorMessage || 'RunningHub 未返回任务 ID')

        let taskResult = submitted.data
        for (let attempt = 0; attempt < 720; attempt += 1) {
          if (taskResult.status === 'SUCCESS') break
          if (['FAILED', 'CANCELED'].includes(taskResult.status)) {
            throw new Error(taskResult.errorMessage || taskResult.failedReason?.message || `RunningHub 任务${taskResult.status}`)
          }
          await new Promise((resolve) => window.setTimeout(resolve, 5000))
          const statusResponse = await axios.get(`/api/runninghub/tasks/${encodeURIComponent(taskId)}`)
          taskResult = statusResponse.data
        }
        if (taskResult.status !== 'SUCCESS') throw new Error('RunningHub 生成超时，请稍后在 RunningHub 查看任务')
        video = taskResult.videos?.[0]
      } else {
        const payload = {
          model: 'comfyui-minimax',
          duration,
          prompt: prompt || '',
          width,
          height,
          workflow_type: activeWorkflow,
        }
        if (isFl2va) {
          payload.first_frame_image = keyframes.firstFrame.src
          payload.last_frame_image = keyframes.lastFrame?.src || ''
        } else {
          payload.reference_images = imgs.map((el) => el.src)
        }
        const res = await axios.post('/api/image-to-video', payload)
        video = res.data.videos?.[0]
      }
      if (video) {
        const vidUrl = video.url || video.local_url
        // 视频节点放在所有源图最右侧 + 从每个源图连线到结果
        const maxX = Math.max(...imgs.map((el) => (el.x || 0) + (el.width || 256)))
        const minY = Math.min(...imgs.map((el) => el.y || 0))
        const resultId = addNode({
          src: vidUrl,
          width: 320,
          height: 180,
          mediaType: 'video',
          position: { x: maxX + 100, y: minY },
        })
        imgs.forEach((el) => addEdgeBetween(el.id, resultId))
      } else {
        alert('图生视频失败：未返回视频')
      }
    } catch (err) {
      alert('图生视频失败: ' + formatErr(err))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="free-canvas-page" style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', overflow: 'hidden' }}>
      <ProjectBar
        currentName={currentProject}
        onSave={handleSaveProject}
        onLoad={handleLoadProject}
        onNew={handleNewProject}
        onDelete={handleNewProject}
      />

      <div className="canvas-main-layout" style={{ display: 'flex', flex: 1, overflow: 'hidden' }}>
      {/* 左侧工具栏 */}
      <Toolbar
        onAddModel={handleModelUpload}
        onAddDirectorStage={() => addNode({
          type: 'directorStageNode',
          width: 900,
          height: 580,
          mediaType: 'director-stage',
          position: { x: 120 + nodes.length * 20, y: 100 + nodes.length * 20 },
          data: {
            stage: {
              coordinateSystem: 'dcc-z-up',
              objects: [
                { id: 'ground', kind: 'ground', name: '上海城市基底', position: [0, 0, 0], rotation: [0, 0, 0], scale: [5, 7, 1], color: '#66756f' },
                { id: 'river', kind: 'road', name: '黄浦江（蓝色带）', position: [0, -8, 0.03], rotation: [0, 0, 0], scale: [1.3, 1.8, 1], color: '#315d77' },
                { id: 'pudong', kind: 'road', name: '陆家嘴滨江平台', position: [0, 0, 0.04], rotation: [0, 0, 0], scale: [2.1, 1.7, 1], color: '#777e79' },
                { id: 'bund', kind: 'sidewalk', name: '外滩滨江步道', position: [0, 7.3, 0.08], rotation: [0, 0, 0], scale: [2.2, 1.3, 1], color: '#c1b39b' },
                { id: 'shanghai_tower', kind: 'tower', name: '上海中心大厦', position: [-1.8, 0.3, 0], rotation: [0, 0, 0], scale: [1.25, 1.25, 1.25], dimensions: [1.15, 1.15, 36], color: '#668394' },
                { id: 'oriental_pearl', kind: 'tower', name: '东方明珠塔身', position: [3.2, -0.5, 0], rotation: [0, 0, 0], scale: [0.82, 0.82, 0.95], dimensions: [0.68, 0.68, 22], color: '#b7443e' },
                { id: 'pearl_upper', kind: 'sphere', name: '东方明珠上球体', position: [3.2, -0.5, 19], rotation: [0, 0, 0], scale: [1.5, 1.5, 1.5], dimensions: [1, 1, 1], color: '#d9574a' },
                { id: 'pearl_lower', kind: 'sphere', name: '东方明珠下球体', position: [3.2, -0.5, 10], rotation: [0, 0, 0], scale: [0.9, 0.9, 0.9], dimensions: [1, 1, 1], color: '#c84c43' },
                { id: 'jinmao', kind: 'tower', name: '金茂大厦', position: [-5.1, -0.2, 0], rotation: [0, 0, 0], scale: [0.82, 0.82, 0.82], dimensions: [1.05, 1.05, 27], color: '#9aa8a4' },
                { id: 'swfc', kind: 'building', name: '上海环球金融中心', position: [0.9, 1.0, 0], rotation: [0, 0, 0], scale: [1, 1, 1], dimensions: [2.8, 2.5, 25], color: '#758691' },
                { id: 'bund_a', kind: 'building', name: '外滩历史建筑 1', position: [-4.6, 7.4, 0], rotation: [0, 0, 0], scale: [1, 1, 1], dimensions: [3.2, 2.4, 6], color: '#b7a284' },
                { id: 'bund_b', kind: 'building', name: '外滩历史建筑 2', position: [0, 7.4, 0], rotation: [0, 0, 0], scale: [1, 1, 1], dimensions: [3.6, 2.4, 7], color: '#c4b293' },
                { id: 'bund_c', kind: 'building', name: '外滩历史建筑 3', position: [4.6, 7.4, 0], rotation: [0, 0, 0], scale: [1, 1, 1], dimensions: [3.2, 2.4, 5.5], color: '#a9967b' },
                { id: 'pudong_midrise1', kind: 'building', name: '陆家嘴配楼 1', position: [-7.4, -1.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1], dimensions: [3.2, 3, 13], color: '#78919a' },
                { id: 'pudong_midrise2', kind: 'building', name: '陆家嘴配楼 2', position: [6.4, 0.4, 0], rotation: [0, 0, 0], scale: [1, 1, 1], dimensions: [3, 3.2, 16], color: '#87979b' },
                { id: 'street_lamp', kind: 'streetlight', name: '滨江路灯', position: [7.5, 5.5, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#29313b' },
                { id: 'scale_person', kind: 'human', name: '人物比例参照', position: [5.5, 4.4, 0], rotation: [0, 0, 0], scale: [1, 1, 1], color: '#4f8ee8' },
              ],
              selectedObjectId: 'shanghai_tower',
              depth: 5000,
              camera: { position: [48, -62, 34], target: [0, 1, 13] },
            },
          },
        })}
        onAddImage={(el) =>
          addNode({
            src: el.src,
            width: 256,
            height: 256,
            position: { x: 100 + nodes.length * 20, y: 150 + nodes.length * 20 },
          })
        }
        onTextToImage={handleTextToImage}
        onClear={() => {
          if (nodes.length === 0 || confirm('确定清空画布吗？')) clearAll()
        }}
        loading={loading}
      />

      {/* 中间画布 — React Flow 节点式画布 */}
      <div className="canvas-container">
        {previewImage && <div className="image-preview-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreviewImage(null) }}>
          <button className="image-preview-close" onClick={() => setPreviewImage(null)} aria-label="关闭预览">×</button>
          <img src={previewImage} alt="图片大图预览" />
        </div>}
        <Suspense fallback={<div className="canvas-hint">正在加载 3D 节点…</div>}>
          <ReactFlow
            nodes={nodes}
            edges={edges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={onConnect}
            onSelectionChange={onSelectionChange}
            onPaneClick={() => selectNode(null)}
            zoomOnScroll={!selectedDirectorStage}
            deleteKeyCode={['Delete', 'Backspace']}
            multiSelectionKeyCode={['Control', 'Meta', 'Shift']}
            selectionOnDrag
            fitView
            fitViewOptions={{ padding: 0.2 }}
            defaultEdgeOptions={{
              animated: true,
              style: { stroke: '#3b82f6', strokeWidth: 2 },
            }}
            proOptions={{ hideAttribution: true }}
          >
            <FreeCanvasDropHandler onFiles={handleDropImages} />
            <Background color="#2a2a4a" gap={20} size={1} />
            <Controls showInteractive={false} />
            <MiniMap
              nodeColor={() => '#3b82f6'}
              maskColor="rgba(13, 13, 26, 0.7)"
              style={{ background: '#1a1a2e' }}
            />
          </ReactFlow>
        </Suspense>
        {nodes.length === 0 && (
          <div className="canvas-hint">
            上传图片或使用文生图开始创作
            <br />
            选中图片做图生图/图生视频；Ctrl+点击可选多张图做融合
          </div>
        )}
      </div>

      {/* 右侧面板 */}
      <RightPanel
        selectedElement={selectedElement}
        selectedElements={selectedElements}
        loading={loading}
        onImageToImage={handleImageToImage}
        onImageToVideo={handleImageToVideo}
        onGenerateVideoPrompt={handleGenerateVideoPrompt}
        onYoloSplit={handleYoloSplit}
        onUpscale={handleUpscale}
        onSplit={handleSplit}
        onRefineAnalyze={handleRefineAnalyze}
        onRefineGenerate={handleRefineGenerate}
        onGenerateModelViewPrompt={handleModelViewPrompt}
        onModelViews={handleModelViews}
        onGenerateConceptSheet={handleGenerateConceptSheet}
        onAddCamera={handleAddCamera}
        onInpaint={handleInpaint}
        onUpdateDirectorStage={(stage) => updateNode(selectedId, { stage })}
        onRemove={() => removeNode(selectedId)}
        onBringToFront={() => bringToFront(selectedId)}
      />
      </div>
    </div>
  )
}
