import { Film, Music2, Pause, Play, Shrink, Maximize2, Plus, Minus, SlidersHorizontal, AudioLines, ChevronRight, CircleSlash, Lock, Unlock } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { formatTime, formatTimecode } from '../utils/format'
import { getClipTimelineDuration } from '../utils/retime'
import { subscribeToWaveform } from '../utils/waveformCache'

const MIN_PPS = 18
const MAX_PPS = 180

function AudioWaveform({ clip }) {
  const [waveformUrl, setWaveformUrl] = useState(null)
  const [waveformStatus, setWaveformStatus] = useState(clip.assetId ? 'queued' : 'no_audio')
  const sourceStart = Math.max(0, Number(clip.start) || 0)
  const sourceEnd = Math.max(sourceStart, Number(clip.end) || sourceStart)
  const sourceDuration = Math.max(sourceEnd, Number(clip.sourceDuration) || sourceEnd, 0.001)

  useEffect(() => {
    let active = true
    setWaveformUrl(null)
    setWaveformStatus(clip.assetId ? 'queued' : 'no_audio')
    const request = subscribeToWaveform(clip.assetId, (status) => { if (active) setWaveformStatus(status) })
    request.promise.then((result) => {
      if (!active) return
      setWaveformUrl(result.url)
      setWaveformStatus(result.status)
    }).catch(() => { if (active) setWaveformStatus('failed') })
    return () => { active = false; request.unsubscribe() }
  }, [clip.assetId])

  const sourceSpan = Math.max(0.001, sourceEnd - sourceStart)
  return <>
    {waveformUrl && <div className="timeline-audio-wave-viewport" aria-hidden="true"><img
      className="timeline-audio-wave"
      src={waveformUrl}
      alt=""
      draggable="false"
      style={{
        width: `${sourceDuration / sourceSpan * 100}%`,
        transform: `translateX(${-sourceStart / sourceDuration * 100}%)`,
      }}
    /></div>}
    {!waveformUrl && <span className={`timeline-audio-wave-status ${waveformStatus}`} title={waveformStatus === 'failed' ? '波形生成失败，请检查后端 FFmpeg 日志' : ''}>
      {waveformStatus === 'queued' || waveformStatus === 'processing' ? '波形生成中…' : waveformStatus === 'no_audio' ? '无音轨' : '波形生成失败'}
    </span>}
  </>
}

export default function TimelinePanel({ clips, tracks, selectedId, selectedIds = [], activeClipId, playhead, totalDuration, onSelectClip, onSelectClips, onClearSelection, onPreviewClip, onSetPlayhead, onMoveClip, onTrimClip, onSetClipSpeed, onResizeClipWithSpeed, onSeparateAudio, onAddTrack, onRemoveTrack, onUpdateTrack, playing, onTogglePlayback, compactClips, onToggleCompact, zoomPercent, onZoomChange, style, frameRate = 24, onNudgePlayhead, onNudgeClip }) {
  const scrubPointerId = useRef(null)
  const scrubGrabOffset = useRef(0)
  const trackGesture = useRef(null)
  const clipDrag = useRef(null)
  const trimDrag = useRef(null)
  const speedDrag = useRef(null)
  const suppressClick = useRef(null)
  const [dragPreview, setDragPreview] = useState(null)
  const [speedDragPreview, setSpeedDragPreview] = useState(null)
  const [speedBarClipId, setSpeedBarClipId] = useState(null)
  const [contextMenu, setContextMenu] = useState(null)
  const [marquee, setMarquee] = useState(null)
  const scrollRef = useRef(null)
  const [viewportWidth, setViewportWidth] = useState(720)
  const [focused, setFocused] = useState(false)
  const [pointerInsideTimeline, setPointerInsideTimeline] = useState(false)
  const [editingTrackId, setEditingTrackId] = useState(null)
  const [trackNameDraft, setTrackNameDraft] = useState('')
  const pixelsPerSecond = MAX_PPS - (zoomPercent / 100) * (MAX_PPS - MIN_PPS)
  const trackWidth = Math.max(totalDuration * pixelsPerSecond, viewportWidth - 95, 720)
  const rulerCount = Math.max(1, Math.ceil(trackWidth / (pixelsPerSecond * 5)))

  useEffect(() => {
    const handleKeyDown = (event) => {
      const target = event.target
      const editingText = target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      if (event.altKey || event.metaKey || editingText) return
      if (event.code === 'Space' && (pointerInsideTimeline || focused)) {
        event.preventDefault()
        onTogglePlayback()
        return
      }
      if (!focused) return
      if (event.ctrlKey && event.key.toLowerCase() === 'r') {
        if (!selectedId) return
        event.preventDefault()
        if (speedBarClipId === selectedId) {
          setSpeedBarClipId(null)
        } else {
          const clip = clips.find((item) => item.id === selectedId)
          setSpeedBarClipId(selectedId)
        }
        setContextMenu(null)
        return
      }
      if (event.ctrlKey) return
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      event.preventDefault()
      if (event.shiftKey) {
        const boundary = playhead
        const side = event.key === 'ArrowRight' ? 1 : -1
        const ids = clips.filter((clip) => !tracks.find((track) => track.id === (clip.trackId || (clip.type === 'audio' ? 'audio-1' : 'video-1')))?.locked).filter((clip) => side > 0
          ? clip.timelineStart >= boundary - 0.0001
          : clip.timelineStart + getClipTimelineDuration(clip) <= boundary + 0.0001
        ).map((clip) => clip.id)
        onSelectClips?.(ids)
        return
      }
      const direction = event.key === 'ArrowLeft' ? -1 : 1
      if (selectedId) onNudgeClip?.(selectedId, direction)
      else onNudgePlayhead?.(direction)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [focused, pointerInsideTimeline, onTogglePlayback, selectedId, speedBarClipId, clips, tracks, playhead, onSelectClips, onNudgeClip, onNudgePlayhead])

  useEffect(() => {
    if (!contextMenu) return undefined
    const close = (event) => {
      if (event.type === 'keydown' && event.key !== 'Escape') return
      if (event.type === 'pointerdown' && event.target.closest('.timeline-context-menu')) return
      setContextMenu(null)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [contextMenu])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) return undefined
    const observer = new ResizeObserver(() => setViewportWidth(element.clientWidth))
    observer.observe(element)
    setViewportWidth(element.clientWidth)
    return () => observer.disconnect()
  }, [])

  const updateFromPointer = (event, track, offset = 0) => {
    const rect = track.getBoundingClientRect()
    onSetPlayhead(Math.round(Math.max(0, Math.min(totalDuration, (event.clientX - rect.left - offset) / pixelsPerSecond)) * frameRate) / frameRate)
  }
  const handleTrackPointerDown = (event) => {
    if (event.button !== 0 || event.target.closest('button, .timeline-clip, .timeline-playhead')) return
    const track = event.currentTarget
    trackGesture.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, endX: event.clientX, endY: event.clientY, track, moved: false }
    track.setPointerCapture(event.pointerId)
  }
  const handlePlayheadPointerDown = (event) => {
    event.preventDefault()
    event.stopPropagation()
    const track = event.currentTarget.closest('.timeline-track')
    scrubPointerId.current = event.pointerId
    const headRect = event.currentTarget.getBoundingClientRect()
    scrubGrabOffset.current = event.clientX - (headRect.left + headRect.width / 2)
    track.setPointerCapture(event.pointerId)
  }
  const handleTrackPointerMove = (event) => {
    const gesture = trackGesture.current
    if (gesture?.pointerId === event.pointerId) {
      const distance = Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY)
      if (distance >= 4) gesture.moved = true
      if (gesture.moved) {
        gesture.endX = event.clientX
        gesture.endY = event.clientY
        setMarquee({ left: Math.min(gesture.startX, event.clientX), top: Math.min(gesture.startY, event.clientY), width: Math.abs(event.clientX - gesture.startX), height: Math.abs(event.clientY - gesture.startY) })
      }
    }
    if (scrubPointerId.current === event.pointerId) updateFromPointer(event, event.currentTarget, scrubGrabOffset.current)
  }
  const endTrackScrub = (event) => {
    const gesture = trackGesture.current
    if (gesture?.pointerId === event.pointerId) {
      trackGesture.current = null
      if (gesture.moved) {
        const ids = [...(scrollRef.current?.querySelectorAll('.timeline-clip[data-clip-id]') || [])]
          .filter((element) => {
            const rect = element.getBoundingClientRect()
            const left = Math.min(gesture.startX, event.clientX), right = Math.max(gesture.startX, event.clientX)
            const top = Math.min(gesture.startY, event.clientY), bottom = Math.max(gesture.startY, event.clientY)
            return rect.right >= left && rect.left <= right && rect.bottom >= top && rect.top <= bottom
          }).map((element) => element.dataset.clipId)
        onSelectClips?.(ids)
      } else {
        onClearSelection?.()
        updateFromPointer(event, gesture.track)
      }
      setMarquee(null)
      return
    }
    if (scrubPointerId.current === event.pointerId) scrubPointerId.current = null
  }
  const handleClipPointerDown = (event, clip) => {
    if (tracks.find((track) => track.id === (clip.trackId || (clip.type === 'audio' ? 'audio-1' : 'video-1')))?.locked) { event.stopPropagation(); return }
    if (event.button !== 0) return
    if (event.shiftKey) { event.stopPropagation(); return }
    const clipBounds = event.currentTarget.getBoundingClientRect()
    const edgeHandle = event.target.closest('.timeline-trim-handle')?.dataset.edge
    const edge = edgeHandle || (event.clientX - clipBounds.left <= 12
      ? 'left'
      : clipBounds.right - event.clientX <= 12 ? 'right' : null)
    if (edge) {
      event.preventDefault()
      event.stopPropagation()
      if (selectedId !== clip.id) onSelectClip(clip.id)
      trimDrag.current = { pointerId: event.pointerId, clipId: clip.id, edge, startX: event.clientX, delta: 0 }
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (!selectedIds.includes(clip.id)) onSelectClip(clip.id)
    const draggedIds = (selectedIds.includes(clip.id) ? selectedIds : [clip.id]).filter((id) => {
      const item = clips.find((entry) => entry.id === id)
      return item && !tracks.find((track) => track.id === (item.trackId || (item.type === 'audio' ? 'audio-1' : 'video-1')))?.locked
    })
    const dragged = new Set(draggedIds)
    draggedIds.forEach((id) => {
      const selected = clips.find((item) => item.id === id)
      if (selected?.type === 'video') clips.filter((item) => item.linkedClipId === selected.id && !tracks.find((track) => track.id === item.trackId)?.locked).forEach((audio) => dragged.add(audio.id))
      if (selected?.type === 'audio' && selected.linkedClipId && !tracks.find((track) => track.id === clips.find((item) => item.id === selected.linkedClipId)?.trackId)?.locked) dragged.add(selected.linkedClipId)
    })
    const button = event.currentTarget
    const track = button.closest('.timeline-track')
    clipDrag.current = {
      pointerId: event.pointerId,
      clipId: clip.id,
      clipType: clip.type,
      sourceTrackId: clip.trackId || 'video-1',
      trackElement: track,
      startClientX: event.clientX,
      startClientY: event.clientY,
      grabOffsetX: event.clientX - button.getBoundingClientRect().left,
      candidateStart: clip.timelineStart,
      originalStart: clip.timelineStart,
      targetTrackId: clip.trackId || 'video-1',
      element: button,
      clipIds: [...dragged],
      elements: [...(scrollRef.current?.querySelectorAll('.timeline-clip[data-clip-id]') || [])].filter((element) => dragged.has(element.dataset.clipId)),
      moved: false,
    }
    button.setPointerCapture(event.pointerId)
  }
  const handleSpeedPointerDown = (event, clip, edge) => {
    if (tracks.find((track) => track.id === clip.trackId)?.locked) { event.stopPropagation(); return }
    event.preventDefault()
    event.stopPropagation()
    if (selectedId !== clip.id) onSelectClip(clip.id)
    const duration = getClipTimelineDuration(clip)
    const linkedAudio = clip.type === 'video' && !clip.audioSeparated
      ? clips.find((item) => item.type === 'audio' && item.linkedClipId === clip.id)
      : null
    const pairedVideo = clip.type === 'audio' && clip.linkedClipId
      ? clips.find((item) => item.type === 'video' && item.id === clip.linkedClipId && !item.audioSeparated)
      : null
    const clipIds = [...new Set([clip.id, linkedAudio?.id, pairedVideo?.id].filter(Boolean))]
    speedDrag.current = { pointerId: event.pointerId, clipId: clip.id, clipIds, edge, startX: event.clientX, duration, startTimelineStart: clip.timelineStart, sourceDuration: clip.end - clip.start }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  const handleSpeedPointerMove = (event) => {
    const session = speedDrag.current
    if (!session || session.pointerId !== event.pointerId) return
    const deltaX = event.clientX - session.startX
    const frame = 1 / frameRate
    const rawDelta = Math.round((deltaX / pixelsPerSecond) * frameRate) / frameRate
    const minDuration = Math.max(frame, session.sourceDuration / 4)
    const maxDuration = session.sourceDuration / 0.25
    const maxClipDuration = session.edge === 'left' ? session.duration + session.startTimelineStart : Number.POSITIVE_INFINITY
    const duration = Math.max(minDuration, Math.min(maxDuration, maxClipDuration, session.duration + (session.edge === 'right' ? rawDelta : -rawDelta)))
    const appliedDelta = session.edge === 'right' ? duration - session.duration : session.duration - duration
    const timelineStart = Math.max(0, session.startTimelineStart + (session.edge === 'left' ? appliedDelta : 0))
    const speed = session.sourceDuration / duration
    session.preview = { clipId: session.clipId, clipIds: session.clipIds, timelineDuration: duration, timelineStart, speed }
    setSpeedDragPreview(session.preview)
  }
  const finishSpeedPointer = (event, cancelled = false) => {
    const session = speedDrag.current
    if (!session || session.pointerId !== event.pointerId) return
    event.preventDefault()
    event.stopPropagation()
    speedDrag.current = null
    setSpeedDragPreview(null)
    if (!cancelled) {
      const delta = event.clientX - session.startX
      const deltaSeconds = Math.round((delta / pixelsPerSecond) * frameRate) / frameRate
      onResizeClipWithSpeed?.(session.clipId, session.edge, deltaSeconds)
      setSpeedBarClipId(session.clipId)
    }
  }
  const openClipMenu = (event, clip) => {
    event.preventDefault()
    event.stopPropagation()
    if (selectedId !== clip.id) onSelectClip(clip.id)
    setContextMenu({ clipId: clip.id, x: Math.max(4, Math.min(event.clientX, window.innerWidth - 330)), y: Math.max(4, Math.min(event.clientY, window.innerHeight - 230)), submenu: false })
  }
  const chooseSpeed = (clip, speed) => {
    onSetClipSpeed?.(clip.id, speed)
    setSpeedBarClipId(clip.id)
    setContextMenu(null)
  }
  const handleClipPointerMove = (event) => {
    if (trimDrag.current?.pointerId === event.pointerId) {
      trimDrag.current.delta = (event.clientX - trimDrag.current.startX) / pixelsPerSecond
      setDragPreview({ clipId: trimDrag.current.clipId, edge: trimDrag.current.edge, delta: trimDrag.current.delta })
      return
    }
    const session = clipDrag.current
    if (!session || session.pointerId !== event.pointerId) return
    if (Math.hypot(event.clientX - session.startClientX, event.clientY - session.startClientY) < 3 && !session.moved) return
    session.moved = true
    const rect = session.trackElement.getBoundingClientRect()
    session.candidateStart = Math.max(0, Math.round(((event.clientX - rect.left - session.grabOffsetX) / pixelsPerSecond) * frameRate) / frameRate)
    const hoveredTrack = document.elementFromPoint(event.clientX, event.clientY)?.closest('.timeline-track')
    session.targetTrackId = hoveredTrack?.dataset.trackType === (session.clipType === 'audio' ? 'audio' : 'video') ? hoveredTrack.dataset.trackId : session.sourceTrackId
    const translate = `translate3d(${(session.candidateStart - session.originalStart) * pixelsPerSecond}px, 0, 0)`
    session.elements.forEach((element) => { element.style.transform = translate })
  }
  const finishClipDrag = (event, cancelled = false) => {
    if (trimDrag.current?.pointerId === event.pointerId) {
      const session = trimDrag.current
      trimDrag.current = null
      setDragPreview(null)
      if (!cancelled) onTrimClip?.(session.clipId, session.edge, session.delta)
      suppressClick.current = session.clipId
      window.setTimeout(() => { if (suppressClick.current === session.clipId) suppressClick.current = null }, 0)
      return
    }
    const session = clipDrag.current
    if (!session || session.pointerId !== event.pointerId) return
    clipDrag.current = null
    session.elements.forEach((element) => { element.style.transform = '' })
    if (session.moved && !cancelled) {
      const hoveredTrack = document.elementFromPoint(event.clientX, event.clientY)?.closest('.timeline-track')
      const trackId = hoveredTrack?.dataset.trackType === (session.clipType === 'audio' ? 'audio' : 'video') ? hoveredTrack.dataset.trackId : session.sourceTrackId
      onMoveClip(session.clipId, trackId, session.candidateStart, session.clipIds)
      suppressClick.current = session.clipId
      window.setTimeout(() => { if (suppressClick.current === session.clipId) suppressClick.current = null }, 0)
    }
  }

  return (
    <section className={`editing-timeline ${compactClips ? 'compact' : ''} ${focused ? 'keyboard-focused' : ''}`} style={style} onPointerEnter={() => setPointerInsideTimeline(true)} onPointerLeave={() => setPointerInsideTimeline(false)} onPointerDownCapture={() => setFocused(true)} onFocusCapture={() => setFocused(true)} onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false) }}>
      <div className="timeline-header">
        <strong>时间线</strong>
        <div className="timeline-actions">
          <span className="timeline-timecode" title={`播放头位置 · ${frameRate} fps`}>{formatTimecode(playhead, frameRate)}</span>
          <button className="edit-icon-button" title={playing ? '暂停时间线' : '播放时间线'} aria-label="播放或暂停时间线" onClick={onTogglePlayback}>{playing ? <Pause size={16} /> : <Play size={16} />}</button>
          <button className="edit-icon-button" title="分离所选视频的音频" aria-label="分离所选视频的音频" disabled={!clips.some((clip) => clip.id === selectedId && clip.type === 'video' && clips.some((audio) => audio.linkedClipId === clip.id)) && !clips.some((clip) => clip.id === selectedId && clip.type === 'audio' && clip.linkedClipId)} onClick={() => onSeparateAudio?.(selectedId)}><AudioLines size={16} /></button>
          <div className="timeline-zoom-control" title="向左放大，向右缩小">
            <SlidersHorizontal size={15} />
            <input aria-label="时间线缩放" type="range" min="0" max="100" value={zoomPercent} onChange={(event) => onZoomChange(Number(event.target.value))} />
          </div>
        </div>
      </div>
      <div className="timeline-scroll" ref={scrollRef}>
        <div className="timeline-ruler" style={{ width: 95 + trackWidth, '--timeline-pps': `${pixelsPerSecond}px`, '--timeline-tick': `${pixelsPerSecond * 5}px`, '--timeline-frame': `${pixelsPerSecond / frameRate}px` }}>
          {pixelsPerSecond / frameRate >= 3 && <div className="timeline-frame-ticks" aria-hidden="true" />}
          <span className="timeline-ruler-gutter">00:00</span>
          {Array.from({ length: rulerCount }, (_, index) => <span key={index + 1}>{formatTimecode((index + 1) * 5, frameRate)}</span>)}
        </div>
        {tracks.map((track) => {
          const trackClips = clips.filter((clip) => (clip.trackId || (clip.type === 'audio' ? 'audio-1' : 'video-1')) === track.id && (track.type === 'audio' ? clip.type === 'audio' : clip.type !== 'audio'))
          return <div className="timeline-row" key={track.id}>
            <div className={`timeline-track-label ${track.muted ? 'muted' : ''}`} onPointerDown={(event) => { if (!event.target.closest('button,input')) onClearSelection?.() }}>
              <div className="timeline-track-controls">
                <button className="timeline-add-track" title={track.type === 'video' ? '在上方添加视频轨道' : '在下方添加音频轨道'} aria-label={track.type === 'video' ? '在上方添加视频轨道' : '在下方添加音频轨道'} onClick={() => onAddTrack(track.type, track.id)}><Plus size={13} /></button>
                <button className="timeline-remove-track" title={track.locked ? '请先解锁轨道' : !tracks.some((item) => item.type === track.type && item.id !== track.id && !item.locked) ? '需要另一条未锁定的同类型轨道' : '删除此轨道'} aria-label="删除此轨道" disabled={track.locked || !tracks.some((item) => item.type === track.type && item.id !== track.id && !item.locked)} onClick={() => onRemoveTrack(track.id)}><Minus size={13} /></button>
                <button className={`timeline-lock-track ${track.locked ? 'active' : ''}`} title={track.locked ? '解锁轨道' : '锁定轨道'} aria-label={track.locked ? '解锁轨道' : '锁定轨道'} aria-pressed={Boolean(track.locked)} onClick={() => onUpdateTrack(track.id, { locked: !track.locked })}>{track.locked ? <Lock size={13} /> : <Unlock size={13} />}</button>
              </div>
              {track.type === 'audio' && <button className={`timeline-mute-track ${track.muted ? 'active' : ''}`} title={track.muted ? '取消此轨道静音' : '静音此轨道'} aria-label={track.muted ? '取消此轨道静音' : '静音此轨道'} onClick={() => onUpdateTrack(track.id, { muted: !track.muted })}><CircleSlash size={13} /></button>}
              {track.type === 'video' ? <Film size={14} /> : <Music2 size={14} />}{editingTrackId === track.id ? <input autoFocus className="timeline-track-name-input" value={trackNameDraft} onChange={(event) => setTrackNameDraft(event.target.value)} onBlur={() => { const name = trackNameDraft.trim(); if (name) onUpdateTrack(track.id, { name }); setEditingTrackId(null) }} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') setEditingTrackId(null) }} /> : <span title="双击编辑轨道名称" onDoubleClick={() => { setTrackNameDraft(track.name); setEditingTrackId(track.id) }}>{track.name}</span>}
            </div>
            <div
              className={`timeline-track ${track.type === 'audio' ? 'audio-track' : ''} ${track.muted ? 'muted' : ''} ${track.locked ? 'locked' : ''}`}
              data-track-id={track.id}
              data-track-type={track.type}
              style={{ width: trackWidth, '--timeline-pps': `${pixelsPerSecond}px`, '--timeline-tick': `${pixelsPerSecond * 5}px` }}
              onPointerDown={handleTrackPointerDown}
              onPointerMove={handleTrackPointerMove}
              onPointerUp={endTrackScrub}
              onPointerCancel={endTrackScrub}
            >
              {trackClips.map((clip) => {
                const trim = dragPreview?.clipId === clip.id && dragPreview.edge ? dragPreview : null
                const previewDelta = trim ? Math.round(trim.delta * frameRate) / frameRate : 0
                const baseDuration = getClipTimelineDuration(clip)
                const sourcePerTimelineSecond = Math.max(0.25, clip.speed || 1)
                const leftDelta = trim?.edge === 'left' ? Math.max(-clip.timelineStart, -clip.start / sourcePerTimelineSecond, Math.min(baseDuration - 1 / frameRate, previewDelta)) : 0
                const rightDelta = trim?.edge === 'right' ? Math.max(-baseDuration + 1 / frameRate, Math.min(((clip.sourceDuration || clip.end) - clip.end) / sourcePerTimelineSecond, previewDelta)) : 0
                const speedPreview = speedDragPreview?.clipIds?.includes(clip.id) ? speedDragPreview : null
                const displayStartFrame = Math.round(((speedPreview?.timelineStart ?? clip.timelineStart) + leftDelta) * frameRate)
                const displayEndFrame = Math.round(((speedPreview?.timelineStart ?? clip.timelineStart) + (speedPreview?.timelineDuration ?? baseDuration) + rightDelta) * frameRate)
                const width = Math.max(0, (displayEndFrame - displayStartFrame) / frameRate * pixelsPerSecond)
                return <button
                  key={clip.id}
                  onPointerDown={(event) => handleClipPointerDown(event, clip)}
                  onPointerMove={handleClipPointerMove}
                  onPointerUp={(event) => finishClipDrag(event)}
                  onPointerCancel={(event) => finishClipDrag(event, true)}
                  onContextMenu={(event) => openClipMenu(event, clip)}
                  onClick={(event) => {
                    if (suppressClick.current === clip.id) { suppressClick.current = null; event.preventDefault(); return }
                    onSelectClip(clip.id, event.shiftKey)
                  }}
                  onDoubleClick={() => { if (clip.type === 'video') onPreviewClip?.(clip) }}
                  data-clip-id={clip.id}
                  className={`timeline-clip ${clip.type === 'audio' ? 'audio-clip' : ''} ${selectedIds.includes(clip.id) || selectedId === clip.id || Boolean(clip.linkedClipId && clips.find((item) => item.id === clip.linkedClipId && !item.audioSeparated && item.type === 'video' && (selectedId === item.id || selectedIds.includes(item.id)))) || Boolean(clip.type === 'video' && !clip.audioSeparated && clips.some((item) => item.type === 'audio' && item.linkedClipId === clip.id && (selectedId === item.id || selectedIds.includes(item.id)))) ? 'selected' : ''} ${activeClipId === clip.id ? 'under-playhead' : ''}`}
                  style={{ width, left: displayStartFrame / frameRate * pixelsPerSecond }}
                  title={clip.name}
                >
                  {clip.type === 'audio' ? <><AudioWaveform clip={clip} /><span className="timeline-clip-label">{clip.name}</span></> : <><span className="timeline-clip-thumb">{clip.type === 'video' ? <video src={clip.src} muted preload="metadata" /> : <img src={clip.src} alt="" />}</span><span className="timeline-clip-label">{clip.name}</span></>}
                  <span className="timeline-clip-duration">{formatTime(speedPreview?.timelineDuration ?? baseDuration)}</span>
                  {speedBarClipId === clip.id && (() => {
                    const speed = speedPreview?.speed ?? clip.speed ?? 1
                    return <span className="timeline-speed-bar" style={{ left: 0, right: 0 }} title="拖动speedbar两端，直接调整片段长度和速度">
                      <span className="timeline-speed-handle left" onPointerDown={(event) => handleSpeedPointerDown(event, clip, 'left')} onPointerMove={handleSpeedPointerMove} onPointerUp={(event) => finishSpeedPointer(event)} onPointerCancel={(event) => finishSpeedPointer(event, true)} />
                      <span className="timeline-speed-value">{Math.round(speed * 100)}%</span>
                      <span className="timeline-speed-handle right" onPointerDown={(event) => handleSpeedPointerDown(event, clip, 'right')} onPointerMove={handleSpeedPointerMove} onPointerUp={(event) => finishSpeedPointer(event)} onPointerCancel={(event) => finishSpeedPointer(event, true)} />
                    </span>
                  })()}
                  {selectedId === clip.id && <><span className="timeline-trim-handle left" data-edge="left" aria-label="拖动调整片段入点" /><span className="timeline-trim-handle right" data-edge="right" aria-label="拖动调整片段出点" /></>}
                </button>
              })}
              {track.type === 'video' && !trackClips.length && <span className="timeline-placeholder">将素材添加到时间线</span>}
              {track.type === 'audio' && !trackClips.length && <span className="timeline-placeholder">将视频素材的原声放入此轨道</span>}
              {totalDuration > 0 && <div className="timeline-playhead" style={{ left: `${playhead * pixelsPerSecond}px` }} onPointerDown={handlePlayheadPointerDown} />}
            </div>
          </div>
        })}
      </div>
      {contextMenu && (() => {
        const clip = clips.find((item) => item.id === contextMenu.clipId)
        if (!clip) return null
        const presets = [{ label: '50%', speed: 0.5 }, { label: '25%', speed: 0.25 }, { label: '150%', speed: 1.5 }, { label: '200%', speed: 2 }]
        return <div className="timeline-context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} onContextMenu={(event) => event.preventDefault()}>
          <button className="timeline-context-item" onMouseEnter={() => setContextMenu((current) => current && ({ ...current, submenu: true }))} onClick={() => setContextMenu((current) => current && ({ ...current, submenu: true }))}>
            <span>变速 <small>{Math.round((clip.speed || 1) * 100)}%</small></span><ChevronRight size={14} />
          </button>
          {contextMenu.submenu && <div className="timeline-context-submenu">
            {presets.map((option) => <button key={option.speed} className={`timeline-context-item ${Math.abs((clip.speed || 1) - option.speed) < 0.005 ? 'active' : ''}`} onClick={() => chooseSpeed(clip, option.speed)}>{option.label}</button>)}
            {Math.abs((clip.speed || 1) - 1) > 0.005 && <button className="timeline-context-item" onClick={() => chooseSpeed(clip, 1)}>100%（恢复原速）</button>}
          </div>}
        </div>
      })()}
      {marquee && <div className="timeline-selection-marquee" aria-hidden="true" style={{ left: marquee.left, top: marquee.top, width: marquee.width, height: marquee.height }} />}
      <div className="timeline-footer">
        <span>项目自动保存在此浏览器</span>
        <button className="timeline-compact-toggle" onClick={onToggleCompact} title={compactClips ? '展开片段显示' : '紧凑片段显示'} aria-label={compactClips ? '展开片段显示' : '紧凑片段显示'}>{compactClips ? <Maximize2 size={15} /> : <Shrink size={15} />}{compactClips ? '展开片段' : '紧凑显示'}</button>
      </div>
    </section>
  )
}
