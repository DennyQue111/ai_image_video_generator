import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'
import { getClipSourceTime, getClipSpeedAt, getClipTimelineDuration } from '../utils/retime'

const PROJECT_KEY = 'ai-image-video-generator:editing-studio:v1'
const TRACKS_KEY = 'ai-image-video-generator:editing-studio:tracks:v1'
const FPS_KEY = 'ai-image-video-generator:editing-studio:fps:v1'
const DEFAULT_TRACKS = [{ id: 'video-1', type: 'video', name: '视频 1' }, { id: 'audio-1', type: 'audio', name: '音频 1' }]

function normalizeClips(clips = [], tracks = DEFAULT_TRACKS) {
  let cursor = 0
  const videoIds = new Set(clips.filter((clip) => clip.type === 'video').map((clip) => clip.id))
  const byId = new Map()
  clips.forEach((clip) => {
    const timelineStart = Number.isFinite(clip.timelineStart) ? clip.timelineStart : cursor
    const duration = getClipTimelineDuration(clip)
    cursor = Math.max(cursor, timelineStart + duration)
    const { speedRegion: _discardedLegacySpeedRegion, ...clipData } = clip
    const normalized = { ...clipData, timelineStart, timelineDuration: duration, speed: Number.isFinite(Number(clip.speed)) && Number(clip.speed) > 0 ? Number(clip.speed) : 1 }
    if (normalized.type === 'audio' && !normalized.linkedClipId && normalized.parentClipId) normalized.linkedClipId = normalized.parentClipId
    if (normalized.type === 'audio' && normalized.linkedClipId) {
      const parent = clips.find((item) => item.id === normalized.linkedClipId && item.type === 'video')
      if (parent?.audioSeparated) delete normalized.linkedClipId
    }
    // A few saved timeline records have duplicate `*-audio` IDs and a stale
    // parent link. Restore the conventional parent only while the video still
    // owns linked audio; a deliberately separated audio clip stays detached.
    if (normalized.type === 'audio' && normalized.id.endsWith('-audio')) {
      const parentId = normalized.id.slice(0, -'-audio'.length)
      const parent = clips.find((item) => item.id === parentId && item.type === 'video')
      if (parent && videoIds.has(parentId) && !parent.audioSeparated) normalized.linkedClipId = parentId
    }
    if (!byId.has(normalized.id)) byId.set(normalized.id, normalized)
  })
  const normalized = [...byId.values()]
  const audioTrack = tracks.find((track) => track.type === 'audio')
  const linkedIds = new Set(normalized.map((clip) => clip.linkedClipId))
  return [...normalized, ...normalized.filter((clip) => clip.type === 'video' && !clip.audioSeparated && !linkedIds.has(clip.id)).map((clip) => ({
    ...clip, id: `${clip.id}-audio`, type: 'audio', trackId: audioTrack?.id || 'audio-1', linkedClipId: clip.id,
    name: `${clip.name} · 音频`, grade: undefined,
  }))]
}

function readSavedClips() {
  try { return normalizeClips(JSON.parse(localStorage.getItem(PROJECT_KEY) || '[]'), readSavedTracks()) } catch { return [] }
}

function readSavedTracks() {
  try {
    const saved = JSON.parse(localStorage.getItem(TRACKS_KEY) || 'null')
    return Array.isArray(saved) && saved.some((track) => track.type === 'video')
      ? [...saved.filter((track) => track.type === 'video'), ...saved.filter((track) => track.type === 'audio')]
      : DEFAULT_TRACKS
  } catch { return DEFAULT_TRACKS }
}

export function useEditingTimeline() {
  const [library, setLibrary] = useState([])
  const [clips, setClips] = useState(readSavedClips)
  const [selectedId, setSelectedId] = useState(null)
  const [selectedIds, setSelectedIds] = useState([])
  const [playhead, setPlayhead] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [tracks, setTracks] = useState(readSavedTracks)
  const isLocked = (clip) => Boolean(clip && tracks.find((track) => track.id === (clip.trackId || (clip.type === 'audio' ? 'audio-1' : 'video-1')))?.locked)
  const linkedLocked = (clip) => {
    if (!clip) return false
    const id = clip.type === 'audio' ? clip.linkedClipId : clip.id
    return Boolean(id && clips.some((item) => (item.id === id || item.linkedClipId === id) && isLocked(item)))
  }
  const [frameRate, setFrameRate] = useState(() => {
    const saved = Number(localStorage.getItem(FPS_KEY))
    return saved > 0 ? saved : null
  })
  const [undoCount, setUndoCount] = useState(0)
  const [libraryError, setLibraryError] = useState('')
  const videoRef = useRef(null)
  const undoStack = useRef([])
  const historyState = useRef(null)
  historyState.current = { clips, tracks, selectedId, selectedIds, playhead, frameRate }

  const rememberUndo = () => {
    undoStack.current = [...undoStack.current, historyState.current].slice(-10)
    setUndoCount(undoStack.current.length)
  }

  const undo = () => {
    const previous = undoStack.current.pop()
    if (!previous) return
    setUndoCount(undoStack.current.length)
    setClips(previous.clips)
    setTracks(previous.tracks)
    setSelectedId(previous.selectedId)
    setSelectedIds(previous.selectedIds || (previous.selectedId ? [previous.selectedId] : []))
    setPlayhead(previous.playhead)
    setFrameRate(previous.frameRate)
    setPlaying(false)
  }

  const loadProject = (project = {}) => {
    const nextTracks = Array.isArray(project.tracks) && project.tracks.length ? project.tracks : DEFAULT_TRACKS
    const projectFps = Number(project.frame_rate) > 0 ? Number(project.frame_rate) : 24
    const restoredClips = (project.clips || []).map((clip) => {
      if (!Number.isFinite(clip.timelineStartFrame)) return clip
      const sourceFps = Number(clip.sourceFrameRate) > 0 ? Number(clip.sourceFrameRate) : projectFps
      return {
        ...clip,
        timelineStart: clip.timelineStartFrame / projectFps,
        start: Number.isFinite(clip.sourceStartFrame) ? clip.sourceStartFrame / sourceFps : (clip.start || 0),
        end: Number.isFinite(clip.sourceEndFrame) ? clip.sourceEndFrame / sourceFps : (clip.end || 0),
        sourceDuration: Number.isFinite(clip.sourceDurationFrames) ? clip.sourceDurationFrames / sourceFps : clip.sourceDuration,
        timelineDuration: Number.isFinite(clip.timelineDurationFrame) ? clip.timelineDurationFrame / projectFps : undefined,
      }
    })
    setClips(normalizeClips(restoredClips, nextTracks))
    setTracks(nextTracks)
    setFrameRate(Number(project.frame_rate) > 0 ? Number(project.frame_rate) : null)
    setSelectedId(null)
    setSelectedIds([])
    setPlayhead(0)
    setPlaying(false)
    undoStack.current = []
    setUndoCount(0)
  }

  const selected = clips.find((clip) => clip.id === selectedId) || null
  const totalDuration = clips.reduce((end, clip) => Math.max(end, clip.timelineStart + getClipTimelineDuration(clip)), 0)
  const activeInfo = useMemo(() => {
    // The preview displays the picture track. Detached audio can overlap it in
    // time, but must never take over the visual preview selection.
    const videoTrackOrder = new Map(tracks.filter((track) => track.type === 'video').map((track, index) => [track.id, index]))
    const fps = frameRate || 24
    const currentFrame = Math.round(playhead * fps)
    const activeVideos = clips.filter((item) => item.type !== 'audio' && currentFrame >= Math.round(item.timelineStart * fps) && currentFrame < Math.round((item.timelineStart + getClipTimelineDuration(item)) * fps))
    // The first video track is visually highest in the timeline UI. When clips
    // overlap, the uppermost active track must supply the timeline preview.
    const clip = activeVideos.sort((a, b) => (videoTrackOrder.get(a.trackId) ?? Number.MAX_SAFE_INTEGER) - (videoTrackOrder.get(b.trackId) ?? Number.MAX_SAFE_INTEGER) || b.timelineStart - a.timelineStart)[0]
    if (!clip) return null
    const duration = getClipTimelineDuration(clip)
    const offset = Math.max(0, Math.min(duration, currentFrame / fps - clip.timelineStart))
    return { clip, timelineStart: clip.timelineStart, sourceTime: getClipSourceTime(clip, offset), playbackRate: getClipSpeedAt(clip) }
  }, [clips, tracks, playhead, frameRate])

  useEffect(() => {
    localStorage.setItem(PROJECT_KEY, JSON.stringify(clips.filter((clip) => !clip.temporary)))
  }, [clips])

  useEffect(() => { localStorage.setItem(TRACKS_KEY, JSON.stringify(tracks)) }, [tracks])
  useEffect(() => {
    if (frameRate) localStorage.setItem(FPS_KEY, String(frameRate))
    else localStorage.removeItem(FPS_KEY)
  }, [frameRate])

  const setProjectFrameRate = (value) => {
    const next = Math.max(1, Math.min(120, Number(value) || 24))
    rememberUndo()
    setFrameRate(next)
    return next
  }

  const loadLibrary = async () => {
    setLibraryError('')
    try {
      const response = await axios.get('/api/media-library')
      setLibrary(response.data.assets || [])
    } catch (error) {
      setLibraryError(error.response?.data?.detail || '读取生成素材失败')
    }
  }

  useEffect(() => { loadLibrary() }, [])


  const insertClipsAtPlayhead = (newVideoClips, newStandaloneAudioClips = []) => {
    if (!newVideoClips.length && !newStandaloneAudioClips.length) return
    const insertAt = Math.max(0, playhead)
    const videoTrackId = tracks.find((track) => track.type === 'video' && !track.locked)?.id
    const audioTrackId = tracks.find((track) => track.type === 'audio' && !track.locked)?.id
    if ((newVideoClips.length && !videoTrackId) || ((newVideoClips.some((clip) => clip.type === 'video') || newStandaloneAudioClips.length) && !audioTrackId)) {
      alert('请先解锁对应的视频或音频轨道，再添加素材。')
      return
    }
    rememberUndo()
    let cursor = insertAt
    const inserted = []
    for (const source of newVideoClips) {
      const clip = { ...source, trackId: videoTrackId, timelineStart: cursor }
      const duration = getClipTimelineDuration(clip)
      inserted.push(clip)
      if (clip.type === 'video') inserted.push({ ...clip, id: `${clip.id}-audio`, type: 'audio', trackId: audioTrackId, linkedClipId: clip.id, name: `${clip.name} · 音频`, grade: undefined })
      cursor += duration
    }
    for (const source of newStandaloneAudioClips) {
      const clip = { ...source, type: 'audio', trackId: audioTrackId, timelineStart: insertAt }
      inserted.push(clip)
    }
    const insertedDuration = cursor - insertAt
    setClips((items) => {
      const result = []
      for (const clip of items) {
        if (isLocked(clip)) { result.push(clip); continue }
        const duration = getClipTimelineDuration(clip)
        const end = clip.timelineStart + duration
        if (clip.timelineStart < insertAt && end > insertAt) {
          const leftDuration = insertAt - clip.timelineStart
          const rightDuration = end - insertAt
          const sourceOffset = leftDuration * Math.max(0.25, Number(clip.speed) || 1)
          result.push({ ...clip, end: clip.start + sourceOffset, timelineDuration: leftDuration })
          result.push({ ...clip, id: `${clip.id}-ins-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`, start: clip.start + sourceOffset, timelineStart: insertAt + insertedDuration, timelineDuration: rightDuration })
        } else if (clip.timelineStart >= insertAt) {
          result.push({ ...clip, timelineStart: clip.timelineStart + insertedDuration })
        } else result.push(clip)
      }
      return [...result, ...inserted]
    })
    const selected = newVideoClips.at(-1) || newStandaloneAudioClips.at(-1)
    setSelectedId(selected?.id || null)
    setSelectedIds(selected ? [selected.id] : [])
  }

  const addAsset = (asset) => {
    rememberUndo()
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const isImage = asset.type === 'image'
    const clip = {
      id,
      assetId: asset.id,
      name: asset.filename,
      src: asset.url,
      type: asset.type,
      speed: 1,
      start: 0,
      end: isImage ? 5 : 10,
      sourceDuration: isImage ? 5 : 10,
      grade: { brightness: 100, contrast: 100, saturation: 100 },
      trackId: tracks.find((track) => track.type === 'video')?.id,
    }
    clip.timelineDuration = clip.end - clip.start
    insertClipsAtPlayhead([clip])
    if (!frameRate && asset.type === 'video' && asset.id) {
      axios.get('/api/editing-media/frame-rate', { params: { asset_id: asset.id } })
        .then((response) => { if (Number(response.data.fps) > 0) setFrameRate(Number(response.data.fps)) })
        .catch(() => {})
    }
  }

  const addLocalFiles = async (files) => {
    const imports = Array.from(files || []).filter((file) => file.type.startsWith('video/') || file.type.startsWith('image/'))
    if (!imports.length) return
    try {
      const results = await Promise.allSettled(imports.map(async (file) => {
        const formData = new FormData()
        formData.append('file', file)
        await axios.post('/api/editing-media/upload', formData)
      }))
      await loadLibrary()
      const failed = results.filter((result) => result.status === 'rejected')
      if (failed.length) throw new Error(`${failed.length} 个文件上传失败：${failed[0].reason?.response?.data?.detail || failed[0].reason?.message || '未知错误'}`)
    } catch (error) {
      alert(`导入素材失败：${error.response?.data?.detail || error.message || String(error)}`)
    }
  }

  const updateClip = (id, patch, recordUndo = true) => {
    if (isLocked(clips.find((clip) => clip.id === id))) return
    if (recordUndo) rememberUndo()
    setClips((items) => {
      const target = items.find((clip) => clip.id === id)
      const linkedId = target?.type === 'audio' ? target.linkedClipId : target?.id
      return items.map((clip) => {
        if (clip.id === id) return { ...clip, ...patch }
        if (linkedId && !isLocked(clip) && clip.linkedClipId === linkedId && ('start' in patch || 'end' in patch || 'timelineStart' in patch || 'timelineDuration' in patch || 'sourceDuration' in patch || 'speed' in patch)) return { ...clip, ...Object.fromEntries(['start', 'end', 'timelineStart', 'timelineDuration', 'sourceDuration', 'speed'].filter((key) => key in patch).map((key) => [key, patch[key]])) }
        return clip
      })
    })
  }

  const setClipSpeed = (id, requestedSpeed) => {
    if (linkedLocked(clips.find((clip) => clip.id === id))) return
    const clip = clips.find((item) => item.id === id)
    if (!clip) return
    const speed = Math.round(Math.max(0.25, Math.min(4, Number(requestedSpeed) || 1)) * 100) / 100
    const linkedId = clip.type === 'audio' ? clip.linkedClipId : clip.id
    const pair = linkedId ? clips.filter((item) => item.id === linkedId || item.linkedClipId === linkedId) : [clip]
    const pairIds = new Set(pair.map((item) => item.id))
    const timelineDuration = (clip.end - clip.start) / speed
    if (pair.every((item) => Math.abs((item.speed || 1) - speed) < 0.005 && Math.abs(getClipTimelineDuration(item) - timelineDuration) < 0.0001)) return
    rememberUndo()
    setClips((items) => items.map((item) => pairIds.has(item.id) ? {
      ...item,
      speed,
      timelineDuration: (item.end - item.start) / speed,
    } : item))
  }

  const resizeClipWithSpeed = (id, edge, delta) => {
    if (linkedLocked(clips.find((clip) => clip.id === id))) return
    const clip = clips.find((item) => item.id === id)
    if (!clip) return
    const linkedId = clip.type === 'audio' ? clip.linkedClipId : clip.id
    const pair = linkedId ? clips.filter((item) => item.id === linkedId || item.linkedClipId === linkedId) : [clip]
    const pairIds = new Set(pair.map((item) => item.id))
    const frame = 1 / (frameRate || 24)
    const duration = getClipTimelineDuration(clip)
    const sourceDuration = clip.end - clip.start
    const minDuration = Math.max(frame, sourceDuration / 4)
    const maxDuration = Math.min(sourceDuration / 0.25, edge === 'left' ? duration + clip.timelineStart : Number.POSITIVE_INFINITY)
    const nextDuration = Math.max(minDuration, Math.min(maxDuration, duration + (edge === 'right' ? delta : -delta)))
    const actualDelta = edge === 'right' ? nextDuration - duration : duration - nextDuration
    const speed = Math.round(Math.max(0.25, Math.min(4, sourceDuration / nextDuration)) * 100) / 100
    if (Math.abs(nextDuration - duration) < frame / 2) return
    rememberUndo()
    setClips((items) => items.map((item) => pairIds.has(item.id)
      ? { ...item, timelineStart: Math.max(0, item.timelineStart + (edge === 'left' ? actualDelta : 0)), timelineDuration: nextDuration, speed }
      : item))
  }

  const selectClip = (id, additive = false) => {
    if (!id) { setSelectedId(null); setSelectedIds([]); return }
    if (!additive) { setSelectedId(id); setSelectedIds([id]); return }
    setSelectedIds((current) => {
      const next = current.includes(id) ? current.filter((item) => item !== id) : [...current, id]
      setSelectedId(next.includes(id) ? id : (next.at(-1) || null))
      return next
    })
  }
  const selectClips = (ids) => {
    const next = [...new Set(ids)].filter((id) => !isLocked(clips.find((clip) => clip.id === id)))
    setSelectedIds(next)
    setSelectedId(next.at(-1) || null)
  }

  const separateAudio = (id) => {
    if (isLocked(clips.find((clip) => clip.id === id))) return
    const selectedClip = clips.find((clip) => clip.id === id)
    if (!selectedClip) return
    const video = selectedClip.type === 'audio'
      ? clips.find((clip) => clip.id === selectedClip.linkedClipId)
      : selectedClip
    if (!video || video.type !== 'video') return
    const audio = clips.find((clip) => clip.linkedClipId === video.id)
    if (!audio || isLocked(video) || isLocked(audio)) return
    rememberUndo()
    setClips((items) => items.map((clip) => {
      if (clip.id === video.id) return { ...clip, audioSeparated: true }
      if (clip.id === audio.id) {
        const { linkedClipId, ...independentAudio } = clip
        return independentAudio
      }
      return clip
    }))
  }

  const trimClip = (id, edge, requestedDelta) => {
    if (linkedLocked(clips.find((clip) => clip.id === id))) return
    const clip = clips.find((item) => item.id === id)
    if (!clip) return
    const frame = 1 / (frameRate || 24)
    const delta = Math.round(requestedDelta / frame) * frame
    const linkedId = clip.type === 'audio' ? clip.linkedClipId : clip.id
    const pair = linkedId ? clips.filter((item) => item.id === linkedId || item.linkedClipId === linkedId) : [clip]
    const pairIds = new Set(pair.map((item) => item.id))
    // A split clip retains the original source in/out points. Let its left
    // edge move back through the removed section, limited only by source 0
    // and the timeline's 0 position. The previous minStart clamp blocked any
    // negative trim on the right-hand side of a split.
    const minDelta = Math.max(...pair.flatMap((item) => [-item.start, -item.timelineStart * clip.speed]))
    const nextStart = edge === 'left' ? Math.max(0, clip.start + Math.max(minDelta, delta * clip.speed)) : clip.start
    const appliedDelta = nextStart - clip.start
    const maxSource = Math.min(...pair.map((item) => Number.isFinite(item.sourceDuration) ? item.sourceDuration : item.end))
    const nextEnd = edge === 'right' ? Math.max(clip.start + frame, Math.min(maxSource, clip.end + delta * clip.speed)) : clip.end
    if (edge === 'left' && (Math.abs(appliedDelta) < frame / 2 || nextStart >= clip.end - frame)) return
    if (edge === 'right' && Math.abs(nextEnd - clip.end) < frame / 2) return
    rememberUndo()
    setClips((items) => items.map((item) => {
      if (!pairIds.has(item.id)) return item
      const appliedSourceDelta = edge === 'left' ? appliedDelta : nextEnd - item.end
      const nextSourceDuration = edge === 'left' ? item.end - (item.start + appliedSourceDelta) : nextEnd - item.start
      const nextTimelineDuration = Math.max(frame, getClipTimelineDuration(item) + (edge === 'left' ? -appliedSourceDelta : appliedSourceDelta) / Math.max(0.25, item.speed))
      return { ...item, ...(edge === 'left' ? { start: item.start + appliedSourceDelta, timelineStart: item.timelineStart + appliedSourceDelta / Math.max(0.25, item.speed) } : { end: nextEnd }), timelineDuration: nextTimelineDuration, speed: nextSourceDuration / nextTimelineDuration }
    }))
  }

  const removeSelected = () => {
    if (linkedLocked(selected)) return
    if (!selected) return
    rememberUndo()
    const index = clips.findIndex((clip) => clip.id === selected.id)
    const linkedId = selected.type === 'audio' ? selected.linkedClipId : selected.id
    const removeIds = selected.type === 'audio' ? new Set([selected.id, ...(linkedId ? [linkedId] : [])]) : new Set([selected.id, ...clips.filter((clip) => clip.linkedClipId === linkedId).map((clip) => clip.id)])
    setClips((items) => items.filter((clip) => !removeIds.has(clip.id)))
    const remaining = clips.filter((clip) => !removeIds.has(clip.id))
    const nextSelection = selectedIds.filter((id) => !removeIds.has(id))
    const fallback = remaining[Math.min(index, remaining.length - 1)]?.id || null
    setSelectedId(nextSelection.at(-1) || fallback)
    setSelectedIds(nextSelection.length ? nextSelection : (fallback ? [fallback] : []))
  }

  const splitSelected = () => {
    if (linkedLocked(selected)) return
    const frame = 1 / (frameRate || 24)
    const splitTime = Math.round(playhead / frame) * frame
    if (selected?.type === 'audio' && !selected.linkedClipId) {
      const offset = splitTime - selected.timelineStart
      const cutAt = getClipSourceTime(selected, offset)
      if (offset < frame / 2 || offset > getClipTimelineDuration(selected) - frame / 2) return
      rememberUndo()
      const suffix = Date.now()
      const splitOffset = offset
      const duration = getClipTimelineDuration(selected)
      const left = { ...selected, id: `${selected.id}-a-${suffix}`, end: cutAt, timelineDuration: splitOffset, name: `${selected.name} · A` }
      const right = { ...selected, id: `${selected.id}-b-${suffix}`, start: cutAt, timelineStart: splitTime, timelineDuration: duration - splitOffset, name: `${selected.name} · B` }
      setClips((items) => [...items.filter((clip) => clip.id !== selected.id), left, right])
      setSelectedId(right.id)
      setSelectedIds([right.id])
      return
    }
    const videoSelected = selected?.type === 'audio' ? clips.find((clip) => clip.id === selected.linkedClipId) : selected
    if (!videoSelected || videoSelected.type !== 'video') return
    const source = videoSelected
    const index = clips.findIndex((clip) => clip.id === source.id)
    const offset = splitTime - source.timelineStart
    const cutAt = getClipSourceTime(source, offset)
    if (offset < frame / 2 || offset > getClipTimelineDuration(source) - frame / 2) return
    rememberUndo()
    const audio = clips.find((clip) => clip.linkedClipId === source.id)
    const leftId = `${source.id}-a-${Date.now()}`, rightId = `${source.id}-b-${Date.now()}`
    const splitOffset = offset
    const duration = getClipTimelineDuration(source)
    const left = { ...source, id: leftId, end: cutAt, timelineDuration: splitOffset, name: `${source.name} · A` }
    const right = { ...source, id: rightId, start: cutAt, timelineStart: splitTime, timelineDuration: duration - splitOffset, name: `${source.name} · B` }
    const leftAudio = audio ? { ...audio, id: `${leftId}-audio`, linkedClipId: leftId, end: cutAt, timelineDuration: splitOffset, name: `${audio.name} · A` } : null
    const rightAudio = audio ? { ...audio, id: `${rightId}-audio`, linkedClipId: rightId, start: cutAt, timelineStart: splitTime, timelineDuration: duration - splitOffset, name: `${audio.name} · B` } : null
    const related = [left, ...(leftAudio ? [leftAudio] : []), right, ...(rightAudio ? [rightAudio] : [])]
    setClips((items) => [...items.filter((clip) => clip.id !== source.id && clip.linkedClipId !== source.id), ...related])
    setSelectedId(right.id)
    setSelectedIds([right.id])
  }

  const moveClip = (sourceId, trackId, requestedStart, selectedClipIds = [sourceId]) => {
    rememberUndo()
    setClips((items) => {
      const selectedMoving = items.find((clip) => clip.id === sourceId)
      if (isLocked(selectedMoving) || tracks.find((track) => track.id === trackId)?.locked) return items
      const moving = selectedMoving?.type === 'audio' ? items.find((clip) => clip.id === selectedMoving.linkedClipId) || selectedMoving : selectedMoving
      if (!moving) return items
      const movingIds = new Set()
      const addMovingClip = (id) => {
        const item = items.find((clip) => clip.id === id)
        if (!item || isLocked(item)) return
        movingIds.add(item.id)
        if (item.type === 'video') items.filter((clip) => clip.linkedClipId === item.id && !isLocked(clip)).forEach((audio) => movingIds.add(audio.id))
        if (item.type === 'audio' && item.linkedClipId && !isLocked(items.find((clip) => clip.id === item.linkedClipId))) movingIds.add(item.linkedClipId)
      }
      addMovingClip(sourceId)
      selectedClipIds.forEach(addMovingClip)
      const movingClips = items.filter((clip) => movingIds.has(clip.id))
      const originalStart = selectedMoving.timelineStart
      const earliestStart = Math.min(...movingClips.map((item) => item.timelineStart))
      const desiredDelta = Math.max(-earliestStart, (Number(requestedStart) || 0) - originalStart)
      const trackOf = (clip) => clip.trackId || (clip.type === 'audio' ? 'audio-1' : 'video-1')
      const targetTrack = (clip) => clip.id === sourceId ? trackId : trackOf(clip)
      const overlap = (a, b, delta) => Math.max(0, Math.min(a.timelineStart + delta + getClipTimelineDuration(a), b.timelineStart + getClipTimelineDuration(b)) - Math.max(a.timelineStart + delta, b.timelineStart))
      // Existing overlaps can occur on linked audio tracks. Moving a group
      // away from one must not be rejected as a newly created collision.
      const collides = (a, b, delta) => {
        const previous = trackOf(a) === targetTrack(a) ? overlap(a, b, 0) : 0
        return overlap(a, b, delta) > Math.max(0.01, previous + 0.001)
      }
      const candidates = [desiredDelta]
      movingClips.forEach((item) => items.filter((other) => !movingIds.has(other.id) && trackOf(other) === targetTrack(item)).forEach((other) => {
        candidates.push(other.timelineStart - (item.timelineStart + getClipTimelineDuration(item)))
        candidates.push(other.timelineStart + getClipTimelineDuration(other) - item.timelineStart)
      }))
      candidates.sort((a, b) => Math.abs(a - desiredDelta) - Math.abs(b - desiredDelta))
      const delta = candidates.find((candidate) => candidate >= -earliestStart - 0.001 && movingClips.every((item) =>
        items.filter((other) => !movingIds.has(other.id) && trackOf(other) === targetTrack(item)).every((other) => !collides(item, other, candidate))))
        ?? Math.max(-earliestStart, ...items.filter((item) => !movingIds.has(item.id)).map((item) => item.timelineStart + getClipTimelineDuration(item) - earliestStart))
      return items.map((clip) => {
        if (!movingIds.has(clip.id)) return clip
        return { ...clip, timelineStart: Math.max(0, clip.timelineStart + delta), ...(clip.id === sourceId ? { trackId } : {}) }
      })
    })
  }

  const addTrack = (type, relativeId) => {
    rememberUndo()
    setTracks((items) => {
    const count = items.filter((track) => track.type === type).length + 1
    const next = [...items]
    const relativeIndex = next.findIndex((track) => track.id === relativeId)
    const insertAt = relativeIndex >= 0 ? relativeIndex + (type === 'video' ? 0 : 1) : next.findIndex((track) => track.type === type) + 1
    next.splice(Math.max(0, insertAt), 0, { id: `${type}-${Date.now()}`, type, name: `${type === 'video' ? '视频' : '音频'} ${count}` })
    return [...next.filter((track) => track.type === 'video'), ...next.filter((track) => track.type === 'audio')]
    })
  }

  const updateTrack = (trackId, patch) => {
    rememberUndo()
    setTracks((items) => items.map((track) => track.id === trackId ? { ...track, ...patch } : track))
  }

  const removeTrack = (trackId) => {
    const track = tracks.find((item) => item.id === trackId)
    if (!track || track.locked || !tracks.some((item) => item.type === track.type && item.id !== trackId && !item.locked)) return
    rememberUndo()
    const remainingTracks = tracks.filter((item) => item.id !== trackId)
    const replacement = remainingTracks.find((item) => item.type === track.type && !item.locked)
    setTracks(remainingTracks)
    setClips((items) => items.map((clip) => (clip.trackId || (clip.type === 'audio' ? 'audio-1' : 'video-1')) === trackId ? { ...clip, trackId: replacement.id } : clip))
  }

  const handleMetadata = (event) => {
    if (!activeInfo?.clip || !Number.isFinite(event.currentTarget.duration)) return
    const video = event.currentTarget
    video.currentTime = Math.max(0, Math.min(activeInfo.sourceTime, video.duration - 0.000001))
    if (playing) video.play().catch(() => setPlaying(false))
    const clip = activeInfo.clip
    const duration = event.currentTarget.duration
    const patch = {}
    if (!Number.isFinite(clip.sourceDuration) || Math.abs(clip.sourceDuration - duration) > 0.01) patch.sourceDuration = duration
    // Ten seconds is the temporary duration assigned before browser metadata
    // arrives. Correct the untouched default, but preserve intentional trims.
    if (clip.sourceDuration === 10 && clip.start === 0 && clip.end === 10) {
      patch.end = duration
      patch.timelineDuration = duration / (clip.speed || 1)
    }
    if (Object.keys(patch).length) updateClip(clip.id, patch, false)
  }

  const onVideoEnded = () => {
    // The master clock owns timeline progression; native video ending must not
    // jump the playhead past clips or gaps.
  }

  const onVideoTime = (event) => {
    // The master playback clock below advances across clips and image holds;
    // this handler is retained for the preview element's media event binding.
    if (!playing || !activeInfo) return
  }

  useEffect(() => {
    const video = videoRef.current
    if (!video || activeInfo?.clip?.type !== 'video') return
    video.playbackRate = activeInfo.playbackRate || 1
    if (video.readyState < 1) return
    const targetTime = Math.max(0, Math.min(activeInfo.sourceTime, Number.isFinite(video.duration) ? video.duration - 0.000001 : activeInfo.sourceTime))
    const seekThreshold = playing ? 1 / (frameRate || 24) * 2 : 0.000001
    if (Math.abs(video.currentTime - targetTime) > seekThreshold) video.currentTime = targetTime
    if (playing) {
      if (video.paused) video.play().catch(() => setPlaying(false))
    } else video.pause()
  }, [activeInfo?.clip?.id, activeInfo?.playbackRate, activeInfo?.sourceTime, playing, frameRate])

  useEffect(() => {
    if (!playing || totalDuration <= 0) return undefined
    const fps = frameRate || 24
    const startTime = performance.now()
    const startPosition = historyState.current.playhead
    let animationId
    const tick = (now) => {
      const next = Math.floor((startPosition + (now - startTime) / 1000) * fps) / fps
      if (next >= totalDuration) {
        setPlaying(false)
        setPlayhead(0)
        return
      }
      setPlayhead(next)
      animationId = window.requestAnimationFrame(tick)
    }
    animationId = window.requestAnimationFrame(tick)
    return () => window.cancelAnimationFrame(animationId)
  }, [playing, totalDuration, frameRate])

  return {
    library, clips, setClips, tracks, addTrack, removeTrack, updateTrack, selected, selectedId, selectedIds, playhead, setPlayhead, playing, setPlaying, frameRate, setProjectFrameRate,
    libraryError, videoRef, activeInfo, totalDuration, loadLibrary, addAsset,
    addLocalFiles, updateClip, setClipSpeed, resizeClipWithSpeed, selectClip, selectClips, separateAudio, removeSelected, splitSelected, moveClip, trimClip, undo, canUndo: undoCount > 0, loadProject,
    handleMetadata, onVideoTime, onVideoEnded,
  }
}
