import { Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import axios from 'axios'
import ClipPropertiesPanel from '../components/ClipPropertiesPanel'
import EditingProjectBar from '../components/EditingProjectBar'
import MediaLibraryPanel from '../components/MediaLibraryPanel'
import PreviewPanel from '../components/PreviewPanel'
import TimelinePanel from '../components/TimelinePanel'
import ExportDialog from '../components/ExportDialog'
import { getSourceFrameRate } from '../utils/frameRateCache'
import { useEditingTimeline } from '../hooks/useEditingTimeline'
import '../styles/EditingStudio.css'

function serializeClipsAsFrames(clips, projectFps) {
  const sourceFpsByAsset = new Map(clips.filter((clip) => clip.type === 'video' && clip.assetId && Number(clip.sourceFrameRate) > 0).map((clip) => [clip.assetId, Number(clip.sourceFrameRate)]))
  return clips.map((clip) => {
    const sourceFps = Number(clip.sourceFrameRate) > 0 ? Number(clip.sourceFrameRate) : sourceFpsByAsset.get(clip.assetId) || projectFps
    const { timelineStart, timelineDuration, start, end, sourceDuration, speedRegion, ...metadata } = clip
    return {
      ...metadata,
      timelineStartFrame: Math.round((Number(timelineStart) || 0) * projectFps),
      timelineDurationFrame: Math.round((Number(timelineDuration) || (Number(end) - Number(start))) * projectFps),
      sourceStartFrame: Math.round((Number(start) || 0) * sourceFps),
      sourceEndFrame: Math.round((Number(end) || 0) * sourceFps),
      ...(Number.isFinite(sourceDuration) ? { sourceDurationFrames: Math.round(sourceDuration * sourceFps) } : {}),
      sourceFrameRate: sourceFps,
    }
  })
}

export default function EditingStudio() {
  const timeline = useEditingTimeline()
  const [splitPreview, setSplitPreview] = useState(false)
  const [mobilePanel, setMobilePanel] = useState('preview')
  const [compactClips, setCompactClips] = useState(false)
  const [libraryWidth, setLibraryWidth] = useState(260)
  const [propertiesWidth, setPropertiesWidth] = useState(260)
  const [timelineHeight, setTimelineHeight] = useState(230)
  const [zoomPercent, setZoomPercent] = useState(66.67)
  const [currentProject, setCurrentProject] = useState(() => localStorage.getItem('ai-image-video-generator:editing-studio:current-project') || '')
  const [exportOpen, setExportOpen] = useState(false)
  const [cleanupOpen, setCleanupOpen] = useState(false)
  const [cleanupBusy, setCleanupBusy] = useState(false)
  const [cleanupResult, setCleanupResult] = useState(null)
  const [cleanupError, setCleanupError] = useState('')
  const [selectedAsset, setSelectedAsset] = useState(null)
  const [sourcePreviewClip, setSourcePreviewClip] = useState(null)
  const {
    library, clips, tracks, addTrack, removeTrack, updateTrack, selected, selectedId, selectedIds, playhead, setPlayhead, playing, setPlaying,
    frameRate, setProjectFrameRate,
    libraryError, videoRef, activeInfo, totalDuration, loadLibrary, addAsset,
    addLocalFiles, updateClip, setClipSpeed, resizeClipWithSpeed, selectClip, selectClips, separateAudio, removeSelected, splitSelected, moveClip, trimClip, undo, canUndo, loadProject,
    handleMetadata, onVideoTime, onVideoEnded,
  } = timeline

  const togglePlayback = () => {
    if (!clips.length) return
    if (playhead >= totalDuration) setPlayhead(0)
    setPlaying((value) => !value)
  }

  useEffect(() => {
    const handleShortcut = (event) => {
      const target = event.target
      if (target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
      if (event.ctrlKey && event.key.toLowerCase() === 'b') {
        event.preventDefault()
        splitSelected()
      } else if (event.ctrlKey && !event.shiftKey && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (canUndo) undo()
      } else if (event.key === 'Backspace' && selectedAsset && document.activeElement?.closest('.edit-asset.selected')) {
        event.preventDefault()
        deleteLibraryAsset(selectedAsset)
      } else if (event.key === 'Backspace' && selected) {
        event.preventDefault()
        removeSelected()
      }
    }
    window.addEventListener('keydown', handleShortcut)
    return () => window.removeEventListener('keydown', handleShortcut)
  }, [splitSelected, removeSelected, selected, selectedAsset, undo, canUndo])

  const deleteLibraryAsset = async (asset) => {
    if (!asset || !window.confirm(`确定从素材库删除「${asset.filename}」吗？`)) return
    try {
      await axios.delete('/api/editing-media', { params: { asset_id: asset.id } })
      setSelectedAsset(null)
      await loadLibrary()
    } catch (error) {
      window.alert(error.response?.data?.detail || '删除素材失败')
    }
  }

  const saveProject = async (name) => {
    const projectFps = Number(frameRate) > 0 ? Number(frameRate) : 24
    const savedClips = await Promise.all(clips.filter((clip) => !clip.temporary).map(async (clip) => {
      if (clip.type !== 'video' || !clip.assetId || Number(clip.sourceFrameRate) > 0) return clip
      try {
        const fps = await getSourceFrameRate(clip.assetId)
        return fps ? { ...clip, sourceFrameRate: fps } : clip
      } catch { return clip }
    }))
    const response = await axios.post('/api/editing-projects/save', {
      name,
      clips: serializeClipsAsFrames(savedClips, projectFps),
      tracks,
      frame_rate: projectFps,
      timebase: 'frames',
    })
    setCurrentProject(response.data.name)
    localStorage.setItem('ai-image-video-generator:editing-studio:current-project', response.data.name)
    return response.data.name
  }

  const openProject = async (name) => {
    const response = await axios.get(`/api/editing-projects/${encodeURIComponent(name)}`)
    loadProject(response.data.project)
    setCurrentProject(response.data.project.name || name)
    localStorage.setItem('ai-image-video-generator:editing-studio:current-project', response.data.project.name || name)
  }

  const refreshProject = async (name) => {
    await openProject(name)
  }

  const deleteProject = async (name) => {
    await axios.delete(`/api/editing-projects/${encodeURIComponent(name)}`)
    loadProject({})
    setCurrentProject('')
    localStorage.removeItem('ai-image-video-generator:editing-studio:current-project')
  }

  const cleanupUnusedMedia = async () => {
    setCleanupBusy(true)
    setCleanupError('')
    try {
      const response = await axios.post('/api/editing-media/cleanup-unused', {
        protected_asset_ids: clips.map((clip) => clip.assetId).filter(Boolean),
      })
      setCleanupResult(response.data)
      await loadLibrary()
    } catch (error) {
      setCleanupError(error.response?.data?.detail || error.message || '清理素材失败')
    } finally {
      setCleanupBusy(false)
    }
  }

  return (
    <main className="editing-studio">
      <header className="editing-toolbar">
        <EditingProjectBar currentName={currentProject} onNameChange={setCurrentProject} onSave={saveProject} onLoad={openProject} onDelete={deleteProject} onRefreshProject={refreshProject} frameRate={frameRate} onFrameRateChange={setProjectFrameRate} />
        <div className="editing-toolbar-actions">
          <button className="edit-export-button" disabled={!clips.length} onClick={() => setExportOpen(true)}>导出视频</button>
          <button className="edit-tool-button" onClick={() => { setCleanupResult(null); setCleanupError(''); setCleanupOpen(true) }} title="清理没有被时间线项目引用的素材"><Trash2 size={15} />清理素材</button>
        </div>
      </header>

      <nav className="editing-mobile-tabs" aria-label="剪辑台面板">
        <button className={mobilePanel === 'library' ? 'active' : ''} onClick={() => setMobilePanel('library')}>素材库</button>
        <button className={mobilePanel === 'preview' ? 'active' : ''} onClick={() => setMobilePanel('preview')}>预览</button>
        <button className={mobilePanel === 'properties' ? 'active' : ''} onClick={() => setMobilePanel('properties')}>片段属性</button>
      </nav>
      <section className="editing-workspace" data-mobile-panel={mobilePanel} style={{ '--library-width': `${libraryWidth}px`, '--properties-width': `${propertiesWidth}px` }}>
        <MediaLibraryPanel assets={library} error={libraryError} onRefresh={loadLibrary} onAddAsset={(asset) => { setSelectedAsset(null); addAsset(asset) }} onImportFiles={addLocalFiles} selectedAssetId={selectedAsset?.id} onSelectAsset={(asset) => { setSelectedAsset(asset); selectClip(null) }} onPreviewAsset={(asset) => { setSelectedAsset(asset); setSourcePreviewClip({ ...asset, src: asset.url, type: asset.type, start: 0, timelineStart: 0 }) }} />
        <div className="edit-resize-handle edit-resize-horizontal" role="separator" aria-label="调整素材库宽度" onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          const start = event.clientX; const initial = libraryWidth
          const move = (e) => setLibraryWidth(Math.max(180, Math.min(440, initial + e.clientX - start)))
          const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
          window.addEventListener('pointermove', move); window.addEventListener('pointerup', up, { once: true })
        }} />
        <PreviewPanel
          activeInfo={activeInfo}
          clips={clips}
          tracks={tracks}
          videoRef={videoRef}
          playhead={playhead}
          totalDuration={totalDuration}
          timelineFrameRate={frameRate || 24}
          playing={playing}
          onTogglePlayback={togglePlayback}
          onSeek={(time) => { setPlaying(false); setPlayhead(time) }}
          onLoadedMetadata={handleMetadata}
          onVideoTime={onVideoTime}
          onVideoEnded={onVideoEnded}
          selectedClip={sourcePreviewClip}
          splitPreview={splitPreview}
          onToggleSplit={() => setSplitPreview((value) => !value)}
        />
        <div className="edit-resize-handle edit-resize-horizontal" role="separator" aria-label="调整属性栏宽度" onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          const start = event.clientX; const initial = propertiesWidth
          const move = (e) => setPropertiesWidth(Math.max(190, Math.min(420, initial - (e.clientX - start))))
          const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
          window.addEventListener('pointermove', move); window.addEventListener('pointerup', up, { once: true })
        }} />
        <ClipPropertiesPanel clip={selected} clips={clips} onUpdate={updateClip} playhead={playhead} projectFrameRate={frameRate || 24} onFrameRateChange={(clipId, fps) => {
          const isFirstVideo = clips.filter((clip) => clip.type === 'video').sort((a, b) => a.timelineStart - b.timelineStart)[0]?.id === clipId
          if (!frameRate && isFirstVideo) setProjectFrameRate(fps)
        }} />
      </section>

      <div className="edit-resize-handle edit-resize-vertical" role="separator" aria-label="调整时间线高度" onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId)
        const start = event.clientY; const initial = timelineHeight
        const move = (e) => setTimelineHeight(Math.max(150, Math.min(520, initial - (e.clientY - start))))
        const up = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up) }
        window.addEventListener('pointermove', move); window.addEventListener('pointerup', up, { once: true })
      }} />

      <TimelinePanel
        clips={clips}
        selectedId={selectedId}
        selectedIds={selectedIds}
        activeClipId={activeInfo?.clip?.id}
        playhead={playhead}
        totalDuration={totalDuration}
        onSelectClip={(...args) => { setSelectedAsset(null); selectClip(...args) }}
        onSelectClips={(...args) => { setSelectedAsset(null); selectClips(...args) }}
        onPreviewClip={setSourcePreviewClip}
        onClearSelection={() => selectClip(null)}
        onSetPlayhead={(time) => { setPlaying(false); setPlayhead(time) }}
        onMoveClip={moveClip}
        onTrimClip={trimClip}
        onSetClipSpeed={setClipSpeed}
        onResizeClipWithSpeed={resizeClipWithSpeed}
        onSeparateAudio={separateAudio}
        tracks={tracks}
        onAddTrack={addTrack}
        onRemoveTrack={removeTrack}
        onUpdateTrack={updateTrack}
        playing={playing}
        onTogglePlayback={togglePlayback}
        compactClips={compactClips}
        onToggleCompact={() => setCompactClips((value) => !value)}
        zoomPercent={zoomPercent}
        onZoomChange={setZoomPercent}
        frameRate={frameRate || 24}
        onNudgePlayhead={(direction) => setPlayhead((time) => Math.max(0, Math.min(totalDuration, time + direction / (frameRate || 24))))}
        onNudgeClip={(id, direction) => {
      const clip = clips.find((item) => item.id === id)
      if (clip) moveClip(id, clip.trackId || (clip.type === 'audio' ? 'audio-1' : 'video-1'), Math.max(0, clip.timelineStart + direction / (frameRate || 24)))
        }}
        style={{ height: timelineHeight }}
      />
      {exportOpen && <ExportDialog clips={clips} tracks={tracks} frameRate={frameRate || 24} onClose={() => setExportOpen(false)} />}
      {cleanupOpen && <div className="editing-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !cleanupBusy) setCleanupOpen(false) }}>
        <section className="editing-export-dialog editing-cleanup-dialog" role="dialog" aria-modal="true" aria-labelledby="cleanup-media-title">
          <header><strong id="cleanup-media-title">清理素材</strong></header>
          {cleanupResult ? <>
            <p>清理完成：删除 {cleanupResult.deleted_count} 个未使用素材，保留 {cleanupResult.kept_count} 个被项目引用或当前时间线使用的素材。</p>
            <footer><button className="edit-tool-button" onClick={() => setCleanupOpen(false)}>关闭</button></footer>
          </> : <>
            <p>此操作会删除所有跟时间线项目无关的素材，是否确认</p>
            <p className="export-hint">会检查此帐号已保存的全部剪辑台项目，并保护当前未保存时间线正在使用的素材。</p>
            {cleanupError && <div className="edit-error">{cleanupError}</div>}
            <footer>
              <button className="edit-tool-button" disabled={cleanupBusy} onClick={() => setCleanupOpen(false)}>取消</button>
              <button className="edit-export-button" disabled={cleanupBusy} onClick={cleanupUnusedMedia}>{cleanupBusy ? '正在清理…' : '确认清理'}</button>
            </footer>
          </>}
        </section>
      </div>}
    </main>
  )
}
