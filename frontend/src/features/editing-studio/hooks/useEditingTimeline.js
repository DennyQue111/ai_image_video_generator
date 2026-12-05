import { useEffect, useMemo, useRef, useState } from 'react'
import axios from 'axios'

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
    cursor = Math.max(cursor, timelineStart + Math.max(0, clip.end - clip.start))
    const normalized = { ...clip, timelineStart, speed: Number.isFinite(Number(clip.speed)) && Number(clip.speed) > 0 ? Number(clip.speed) : 1 }
    if (normalized.type === 'audio' && !normalized.linkedClipId && normalized.parentClipId) normalized.linkedClipId = normalized.parentClipId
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
  const totalDuration = clips.reduce((end, clip) => Math.max(end, clip.timelineStart + Math.max(0, clip.end - clip.start)), 0)
  const activeInfo = useMemo(() => {
    // The preview displays the picture track. Detached audio can overlap it in
    // time, but must never take over the visual preview selection.
    const sorted = clips.filter((item) => item.type !== 'audio').sort((a, b) => a.timelineStart - b.timelineStart)
    const clip = sorted.find((item) => playhead >= item.timelineStart && playhead < item.timelineStart + (item.end - item.start))
      || (playhead >= totalDuration && sorted.at(-1))
    if (!clip) return null
    const duration = Math.max(0, clip.end - clip.start)
    const offset = Math.max(0, Math.min(duration, playhead - clip.timelineStart))
    const sourceEnd = Number.isFinite(clip.sourceDuration) ? clip.sourceDuration : clip.end
    return { clip, timelineStart: clip.timelineStart, sourceTime: Math.min(sourceEnd, clip.start + offset * (clip.speed || 1)) }
  }, [clips, playhead, totalDuration])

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


  const addAsset = (asset) => {
    rememberUndo()
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    const isImage = asset.type === 'image'
    const timelineStart = clips.reduce((end, item) => Math.max(end, item.timelineStart + item.end - item.start), 0)
    const videoTrackId = tracks.find((track) => track.type === 'video')?.id
    const audioTrackId = tracks.find((track) => track.type === 'audio')?.id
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
      trackId: videoTrackId,
      timelineStart,
    }
    const linkedAudio = !isImage ? { ...clip, id: `${id}-audio`, type: 'audio', trackId: audioTrackId, linkedClipId: id, name: `${asset.filename} · 音频`, grade: undefined } : null
    setClips((items) => [...items, clip, ...(linkedAudio ? [linkedAudio] : [])])
    if (!frameRate && asset.type === 'video' && asset.id) {
      axios.get('/api/editing-media/frame-rate', { params: { asset_id: asset.id } })
        .then((response) => { if (Number(response.data.fps) > 0) setFrameRate(Number(response.data.fps)) })
        .catch(() => {})
    }
    setSelectedId(id)
    setSelectedIds([id])
  }

  const addLocalFiles = async (files) => {
    const imports = Array.from(files || []).filter((file) => file.type.startsWith('video/') || file.type.startsWith('image/'))
    if (!imports.length) return
    try {
      const importedClips = await Promise.all(imports.map(async (file) => {
        const formData = new FormData()
        formData.append('file', file)
        const response = await axios.post('/api/editing-media/upload', formData)
        const type = response.data.type
        return {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          assetId: response.data.asset_id,
          name: file.name,
          src: response.data.url,
          type,
          speed: 1,
          start: 0,
          end: type === 'image' ? 5 : 10,
          sourceDuration: type === 'image' ? 5 : 10,
          grade: { brightness: 100, contrast: 100, saturation: 100 },
          trackId: historyState.current.tracks.find((track) => track.type === 'video')?.id,
        }
      }))
      rememberUndo()
      const newClips = []
      setClips((items) => {
        let timelineStart = items.reduce((end, item) => Math.max(end, item.timelineStart + item.end - item.start), 0)
        importedClips.forEach((clip) => {
          const placed = { ...clip, timelineStart }
          newClips.push(placed)
          timelineStart += clip.end - clip.start
          if (clip.type === 'video') newClips.push({ ...placed, id: `${clip.id}-audio`, type: 'audio', trackId: historyState.current.tracks.find((track) => track.type === 'audio')?.id, linkedClipId: clip.id, name: `${clip.name} · 音频`, grade: undefined })
        })
        return [...items, ...newClips]
      })
      const firstVideo = importedClips.find((clip) => clip.type === 'video')
      if (!frameRate && firstVideo?.assetId) {
        axios.get('/api/editing-media/frame-rate', { params: { asset_id: firstVideo.assetId } })
          .then((response) => { if (Number(response.data.fps) > 0) setFrameRate(Number(response.data.fps)) })
          .catch(() => {})
      }
      setSelectedId(importedClips.at(-1).id)
      setSelectedIds([importedClips.at(-1).id])
    } catch (error) {
      alert(`导入素材失败：${error.response?.data?.detail || error.message || String(error)}`)
    }
  }

  const updateClip = (id, patch, recordUndo = true) => {
    if (recordUndo) rememberUndo()
    setClips((items) => {
      const target = items.find((clip) => clip.id === id)
      const linkedId = target?.type === 'audio' ? target.linkedClipId : target?.id
      return items.map((clip) => {
        if (clip.id === id) return { ...clip, ...patch }
        if (linkedId && clip.linkedClipId === linkedId && ('start' in patch || 'end' in patch || 'timelineStart' in patch || 'sourceDuration' in patch)) return { ...clip, ...Object.fromEntries(['start', 'end', 'timelineStart', 'sourceDuration'].filter((key) => key in patch).map((key) => [key, patch[key]])) }
        return clip
      })
    })
  }

  const setClipSpeed = (id, requestedSpeed) => {
    const clip = clips.find((item) => item.id === id)
    if (!clip) return
    const speed = Math.round(Math.max(0.25, Math.min(4, Number(requestedSpeed) || 1)) * 100) / 100
    const linkedId = clip.type === 'audio' ? clip.linkedClipId : clip.id
    const pair = linkedId ? clips.filter((item) => item.id === linkedId || item.linkedClipId === linkedId) : [clip]
    const pairIds = new Set(pair.map((item) => item.id))
    if (pair.every((item) => (item.speed || 1) === speed)) return
    rememberUndo()
    setClips((items) => items.map((item) => pairIds.has(item.id) ? { ...item, speed } : item))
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
    const next = [...new Set(ids)]
    setSelectedIds(next)
    setSelectedId(next.at(-1) || null)
  }

  const separateAudio = (id) => {
    const selectedClip = clips.find((clip) => clip.id === id)
    if (!selectedClip) return
    const video = selectedClip.type === 'audio'
      ? clips.find((clip) => clip.id === selectedClip.linkedClipId)
      : selectedClip
    if (!video || video.type !== 'video') return
    const audio = clips.find((clip) => clip.linkedClipId === video.id)
    if (!audio) return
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
    const minDelta = Math.max(...pair.flatMap((item) => [-item.start, -item.timelineStart]))
    const nextStart = edge === 'left' ? Math.max(0, clip.start + Math.max(minDelta, delta)) : clip.start
    const appliedDelta = nextStart - clip.start
    const maxSource = Math.min(...pair.map((item) => Number.isFinite(item.sourceDuration) ? item.sourceDuration : item.end))
    const nextEnd = edge === 'right' ? Math.max(clip.start + frame, Math.min(maxSource, clip.end + delta)) : clip.end
    if (edge === 'left' && (Math.abs(appliedDelta) < frame / 2 || nextStart >= clip.end - frame)) return
    if (edge === 'right' && Math.abs(nextEnd - clip.end) < frame / 2) return
    rememberUndo()
    setClips((items) => items.map((item) => {
      if (!pairIds.has(item.id)) return item
      return edge === 'left'
        ? { ...item, start: item.start + appliedDelta, timelineStart: item.timelineStart + appliedDelta }
        : { ...item, end: nextEnd }
    }))
  }

  const removeSelected = () => {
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
    if (selected?.type === 'audio' && !selected.linkedClipId) {
      const offset = playhead - selected.timelineStart
      const cutAt = selected.start + offset
      const frame = 1 / (frameRate || 24)
      if (cutAt <= selected.start + frame / 2 || cutAt >= selected.end - frame / 2) return
      rememberUndo()
      const suffix = Date.now()
      const left = { ...selected, id: `${selected.id}-a-${suffix}`, end: cutAt, name: `${selected.name} · A` }
      const right = { ...selected, id: `${selected.id}-b-${suffix}`, start: cutAt, timelineStart: playhead, name: `${selected.name} · B` }
      setClips((items) => [...items.filter((clip) => clip.id !== selected.id), left, right])
      setSelectedId(right.id)
      setSelectedIds([right.id])
      return
    }
    const videoSelected = selected?.type === 'audio' ? clips.find((clip) => clip.id === selected.linkedClipId) : selected
    if (!videoSelected || videoSelected.type !== 'video') return
    const source = videoSelected
    const index = clips.findIndex((clip) => clip.id === source.id)
    const offset = playhead - source.timelineStart
    const cutAt = source.start + offset
    if (cutAt <= source.start + 0.15 || cutAt >= source.end - 0.15) return
    rememberUndo()
    const audio = clips.find((clip) => clip.linkedClipId === source.id)
    const leftId = `${source.id}-a-${Date.now()}`, rightId = `${source.id}-b-${Date.now()}`
    const left = { ...source, id: leftId, end: cutAt, name: `${source.name} · A` }
    const right = { ...source, id: rightId, start: cutAt, timelineStart: playhead, name: `${source.name} · B` }
    const leftAudio = audio ? { ...audio, id: `${leftId}-audio`, linkedClipId: leftId, end: cutAt, name: `${audio.name} · A` } : null
    const rightAudio = audio ? { ...audio, id: `${rightId}-audio`, linkedClipId: rightId, start: cutAt, timelineStart: playhead, name: `${audio.name} · B` } : null
    const related = [left, ...(leftAudio ? [leftAudio] : []), right, ...(rightAudio ? [rightAudio] : [])]
    setClips((items) => [...items.filter((clip) => clip.id !== source.id && clip.linkedClipId !== source.id), ...related])
    setSelectedId(right.id)
    setSelectedIds([right.id])
  }

  const moveClip = (sourceId, trackId, requestedStart, selectedClipIds = [sourceId]) => {
    rememberUndo()
    setClips((items) => {
      const selectedMoving = items.find((clip) => clip.id === sourceId)
      const moving = selectedMoving?.type === 'audio' ? items.find((clip) => clip.id === selectedMoving.linkedClipId) || selectedMoving : selectedMoving
      if (!moving) return items
      const movingIds = new Set()
      const addMovingClip = (id) => {
        const item = items.find((clip) => clip.id === id)
        if (!item) return
        movingIds.add(item.id)
        if (item.type === 'video') items.filter((clip) => clip.linkedClipId === item.id).forEach((audio) => movingIds.add(audio.id))
        if (item.type === 'audio' && item.linkedClipId) movingIds.add(item.linkedClipId)
      }
      addMovingClip(sourceId)
      selectedClipIds.forEach(addMovingClip)
      const movingClips = items.filter((clip) => movingIds.has(clip.id))
      const originalStart = moving.timelineStart
      const desiredDelta = Math.max(-originalStart, (Number(requestedStart) || 0) - originalStart)
      const trackOf = (clip) => clip.trackId || (clip.type === 'audio' ? 'audio-1' : 'video-1')
      const targetTrack = (clip) => clip.id === sourceId ? trackId : trackOf(clip)
      const collides = (a, b, delta) => a.timelineStart + delta < b.timelineStart + b.end - b.start - 0.01
        && a.timelineStart + delta + a.end - a.start > b.timelineStart + 0.01
      const candidates = [desiredDelta]
      movingClips.forEach((item) => items.filter((other) => !movingIds.has(other.id) && trackOf(other) === targetTrack(item)).forEach((other) => {
        candidates.push(other.timelineStart - (item.timelineStart + item.end - item.start))
        candidates.push(other.timelineStart + other.end - other.start - item.timelineStart)
      }))
      candidates.sort((a, b) => Math.abs(a - desiredDelta) - Math.abs(b - desiredDelta))
      const delta = candidates.find((candidate) => candidate >= -originalStart - 0.001 && movingClips.every((item) =>
        items.filter((other) => !movingIds.has(other.id) && trackOf(other) === targetTrack(item)).every((other) => !collides(item, other, candidate))))
        ?? Math.max(-originalStart, ...items.filter((item) => !movingIds.has(item.id)).map((item) => item.timelineStart + item.end - item.start - originalStart))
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

  const removeTrack = (trackId) => {
    const track = tracks.find((item) => item.id === trackId)
    if (!track || tracks.filter((item) => item.type === track.type).length <= 1) return
    rememberUndo()
    const remainingTracks = tracks.filter((item) => item.id !== trackId)
    const replacement = remainingTracks.find((item) => item.type === track.type)
    setTracks(remainingTracks)
    setClips((items) => items.map((clip) => (clip.trackId || (clip.type === 'audio' ? 'audio-1' : 'video-1')) === trackId ? { ...clip, trackId: replacement.id } : clip))
  }

  const handleMetadata = (event) => {
    if (!activeInfo?.clip || !Number.isFinite(event.currentTarget.duration)) return
    const clip = activeInfo.clip
    const duration = event.currentTarget.duration
    const patch = {}
    if (!Number.isFinite(clip.sourceDuration) || Math.abs(clip.sourceDuration - duration) > 0.01) patch.sourceDuration = duration
    // Ten seconds is the temporary duration assigned before browser metadata
    // arrives. Correct the untouched default, but preserve intentional trims.
    if (clip.sourceDuration === 10 && clip.start === 0 && clip.end === 10) patch.end = duration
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
    video.playbackRate = activeInfo.clip.speed || 1
    const targetTime = Math.min(activeInfo.sourceTime, Math.max(0, video.duration - 0.05 || activeInfo.sourceTime))
    const seekThreshold = playing ? 0.35 : 0.015
    if (Math.abs(video.currentTime - targetTime) > seekThreshold) video.currentTime = targetTime
    if (playing) video.play().catch(() => setPlaying(false))
    else video.pause()
  }, [activeInfo?.clip?.id, activeInfo?.clip?.speed, activeInfo?.sourceTime, playing])

  useEffect(() => {
    if (!playing || totalDuration <= 0) return undefined
    const timer = window.setInterval(() => {
      setPlayhead((time) => {
        const next = time + 0.04
        if (next >= totalDuration) {
          window.clearInterval(timer)
          setPlaying(false)
          return 0
        }
        return next
      })
    }, 40)
    return () => window.clearInterval(timer)
  }, [playing, totalDuration])

  return {
    library, clips, setClips, tracks, addTrack, removeTrack, selected, selectedId, selectedIds, playhead, setPlayhead, playing, setPlaying, frameRate, setProjectFrameRate,
    libraryError, videoRef, activeInfo, totalDuration, loadLibrary, addAsset,
    addLocalFiles, updateClip, setClipSpeed, selectClip, selectClips, separateAudio, removeSelected, splitSelected, moveClip, trimClip, undo, canUndo: undoCount > 0, loadProject,
    handleMetadata, onVideoTime, onVideoEnded,
  }
}
