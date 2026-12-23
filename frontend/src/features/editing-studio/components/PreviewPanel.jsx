import { Clapperboard, Pause, Play, Columns } from 'lucide-react'
import { formatTime, formatTimecode, gradeFilter } from '../utils/format'
import { useEffect, useRef, useState } from 'react'
import { getSourceFrameRate } from '../utils/frameRateCache'
import { getClipSourceTime, getClipSpeedAt, getClipTimelineDuration } from '../utils/retime'

export default function PreviewPanel({ activeInfo, clips = [], tracks = [], videoRef, playhead, totalDuration, playing, onTogglePlayback, onSeek, onLoadedMetadata, onVideoTime, onVideoEnded, selectedClip, splitPreview, onToggleSplit, timelineFrameRate = 24 }) {
  const [sourceFrameRate, setSourceFrameRate] = useState(24)
  const [sourceDuration, setSourceDuration] = useState(0)
  const audioRefs = useRef(new Map())
  const audioRefCallbacks = useRef(new Map())
  const audioGraph = useRef(null)
  const mutedTrackIds = new Set(tracks.filter((track) => track.type === 'audio' && track.muted).map((track) => track.id))
  const connectAudio = (clipId, element) => {
    if (!element) {
      audioRefs.current.delete(clipId)
      audioRefCallbacks.current.delete(clipId)
      return
    }
    audioRefs.current.set(clipId, element)
    if (!audioGraph.current) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext
      if (!AudioContextClass) return
      audioGraph.current = { context: new AudioContextClass(), nodes: new Map() }
    }
    const graph = audioGraph.current
    if (!graph.nodes.has(clipId)) {
      try {
        const source = graph.context.createMediaElementSource(element)
        const gain = graph.context.createGain()
        source.connect(gain).connect(graph.context.destination)
        graph.nodes.set(clipId, { element, source, gain })
      } catch (error) {
        console.warn('Unable to connect timeline audio gain node', error)
      }
    }
  }
  const getAudioRef = (clipId) => {
    if (!audioRefCallbacks.current.has(clipId)) {
      audioRefCallbacks.current.set(clipId, (element) => connectAudio(clipId, element))
    }
    return audioRefCallbacks.current.get(clipId)
  }
  const sourceTime = selectedClip && selectedClip.type === 'video'
    ? Math.min(Math.max(0, playhead - (selectedClip.timelineStart || 0)) + (selectedClip.start || 0), selectedClip.end || Number.POSITIVE_INFINITY)
    : Math.max(0, playhead - (selectedClip?.timelineStart || 0))
  useEffect(() => {
    setSourceFrameRate(24)
    setSourceDuration(0)
    if (!selectedClip || selectedClip.type !== 'video' || !selectedClip.assetId) return undefined
    let cancelled = false
    getSourceFrameRate(selectedClip.assetId).then((fps) => { if (!cancelled && fps) setSourceFrameRate(fps) })
    return () => { cancelled = true }
  }, [selectedClip?.id, selectedClip?.type, selectedClip?.assetId])
  useEffect(() => {
    const activeAudioIds = new Set()
    for (const clip of clips) {
      if (clip.type !== 'audio') continue
      const audio = audioRefs.current.get(clip.id)
      if (!audio) continue
      const trackId = clip.trackId || 'audio-1'
      if (mutedTrackIds.has(trackId)) { audio.pause(); continue }
      const duration = getClipTimelineDuration(clip)
      const offset = playhead - (Number(clip.timelineStart) || 0)
      const isActive = offset >= 0 && offset < duration
      if (!isActive) {
        audio.pause()
        continue
      }
      activeAudioIds.add(clip.id)
      const speed = getClipSpeedAt(clip)
      const sourceTime = getClipSourceTime(clip, offset)
      // Don't seek or start an element before it knows its media duration. In
      // particular, clamping an out-of-range source time to duration - 0.03
      // can leave it repeatedly playing the final silent audio frame.
      if (audio.readyState < 1) continue
      audio.playbackRate = speed
      const keyframes = Array.isArray(clip.volumeKeyframes) ? clip.volumeKeyframes : []
      const localTime = Math.max(0, offset)
      let volumeDb = Number.isFinite(Number(clip.volumeDb)) ? Number(clip.volumeDb) : 0
      if (keyframes.length) {
        const sorted = [...keyframes].sort((a, b) => a.time - b.time)
        const before = [...sorted].reverse().find((keyframe) => keyframe.time <= localTime)
        const after = sorted.find((keyframe) => keyframe.time >= localTime)
        if (before && after && before !== after) {
          const ratio = (localTime - before.time) / Math.max(0.000001, after.time - before.time)
          volumeDb = before.value + (after.value - before.value) * ratio
        } else if (before || after) volumeDb = (before || after).value
      }
      // HTMLMediaElement.volume is clamped to 1, so use Web Audio gain for
      // positive dB values while keeping the element volume as the mute gate.
      audio.volume = 1
      const gainNode = audioGraph.current?.nodes.get(clip.id)?.gain
      if (gainNode) {
        gainNode.gain.setTargetAtTime(10 ** (volumeDb / 20), audioGraph.current.context.currentTime, 0.015)
        if (playing && audioGraph.current.context.state === 'suspended') audioGraph.current.context.resume().catch(() => {})
      } else {
        audio.volume = Math.max(0, Math.min(1, 10 ** (volumeDb / 20)))
      }
      if (Number.isFinite(audio.duration) && sourceTime >= audio.duration - 0.03) {
        audio.pause()
        continue
      }
      const targetTime = sourceTime
      const seekThreshold = playing ? 0.35 : 0.015
      if (Number.isFinite(targetTime) && Math.abs(audio.currentTime - targetTime) > seekThreshold) audio.currentTime = targetTime
      // `playhead` advances 25 times per second. Avoid issuing another play()
      // request on every tick; repeated requests can interrupt startup or
      // resynchronization when several audio clips are active together.
      if (playing) {
        if (audio.paused) audio.play().catch(() => {})
      } else {
        audio.pause()
      }
    }
    // Pause any audio whose clip was removed while it was playing.
    for (const [id, audio] of audioRefs.current) {
      if (!activeAudioIds.has(id) && !clips.some((clip) => clip.id === id && clip.type === 'audio')) audio.pause()
    }
  }, [clips, tracks, playhead, playing])
  const renderClip = (clip, isTimeline = false) => {
    if (!clip) return <div className="edit-preview-placeholder"><Clapperboard size={38} /><span>{isTimeline ? '从素材库添加镜头开始剪辑' : '选择一个片段预览'}</span></div>
    const motion = clip.motion || {}
    const transform = `translate(${Number(motion.x) || 0}%, ${Number(motion.y) || 0}%) rotate(${Number(motion.rotation) || 0}deg) scale(${Math.max(0.1, Number(motion.scale) || 100) / 100})`
    const style = { filter: `${gradeFilter(clip.grade)} url(#${isTimeline ? 'editing-timeline-warmth' : 'editing-source-warmth'})`, transform, transformOrigin: 'center center' }
    return clip.type === 'video' ? (
      <video key={clip.id} ref={isTimeline ? videoRef : undefined} src={clip.src} muted playsInline controls={!isTimeline} onLoadedMetadata={isTimeline ? onLoadedMetadata : undefined} onTimeUpdate={isTimeline ? onVideoTime : undefined} onEnded={isTimeline ? onVideoEnded : undefined} style={style} />
    ) : <img src={clip.src} alt="预览" style={style} />
  }
  return (
    <section className="editing-preview-column">
      <svg aria-hidden="true" width="0" height="0" style={{ position: 'absolute' }}><defs>{[['editing-timeline-warmth', activeInfo?.clip], ['editing-source-warmth', selectedClip]].map(([id, clip]) => { const warmth = Math.max(-0.2, Math.min(0.2, (Number(clip?.grade?.warmth) || 0) / 100)); return <filter id={id} key={id} colorInterpolationFilters="sRGB"><feColorMatrix type="matrix" values={`${1 + warmth} 0 0 0 0  0 1 0 0 0  0 0 ${1 - warmth} 0 0  0 0 0 1 0`} /></filter> })}</defs></svg>
      <div className="edit-preview-heading"><span>预览</span><div className="edit-preview-actions"><span>{formatTimecode(playhead, timelineFrameRate)} / {formatTimecode(totalDuration, timelineFrameRate)}</span><button className={`edit-icon-button ${splitPreview ? 'active' : ''}`} title={splitPreview ? '关闭分屏预览' : '分屏预览'} aria-label="切换分屏预览" onClick={onToggleSplit}><Columns size={16} /></button></div></div>
      <div className={`edit-preview-stages ${splitPreview ? 'split' : ''}`}>
        {splitPreview && <div className="edit-preview-pane"><div className="edit-preview-pane-title">片段预览 · {selectedClip?.name || '未选择片段'}<span className="edit-preview-timecode">{formatTimecode(sourceTime, sourceFrameRate)}{sourceDuration > 0 ? ` / ${formatTimecode(sourceDuration, sourceFrameRate)}` : ''}</span></div><div className="edit-preview-stage">{selectedClip?.type === 'video' ? <video src={selectedClip.src} muted controls playsInline onLoadedMetadata={(event) => setSourceDuration(event.currentTarget.duration || 0)} style={{ filter: `${gradeFilter(selectedClip.grade)} url(#editing-source-warmth)` }} /> : renderClip(selectedClip)}</div></div>}
        <div className="edit-preview-pane"><div className="edit-preview-pane-title">时间线预览<span className="edit-preview-timecode">{formatTimecode(playhead, timelineFrameRate)} / {formatTimecode(totalDuration, timelineFrameRate)}</span></div><div className="edit-preview-stage">{renderClip(activeInfo?.clip, true)}</div></div>
      </div>
      <div className="edit-timeline-audio-players" aria-hidden="true">
        {clips.filter((clip) => clip.type === 'audio').map((clip) => <audio key={clip.id} ref={getAudioRef(clip.id)} src={clip.src} preload="metadata" />)}
      </div>
      <div className="edit-transport">
        <button className="edit-play-button" onClick={onTogglePlayback}>{playing ? <Pause size={17} /> : <Play size={17} />}{playing ? '暂停' : '播放'}</button>
        <input aria-label="播放头位置" type="range" min="0" max={Math.max(totalDuration, 0.1)} step="0.05" value={Math.min(playhead, totalDuration)} onChange={(event) => onSeek(Number(event.target.value))} />
        <span>{formatTimecode(playhead, timelineFrameRate)}</span>
      </div>
    </section>
  )
}
