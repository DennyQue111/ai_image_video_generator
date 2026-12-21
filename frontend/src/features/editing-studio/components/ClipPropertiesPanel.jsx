import { Film, Image as ImageIcon, Palette, AudioLines, Plus, Trash2, Move } from 'lucide-react'
import axios from 'axios'
import { useEffect, useState } from 'react'
import { getSourceFrameRate } from '../utils/frameRateCache'
import { formatTimecode } from '../utils/format'
import { getClipTimelineDuration } from '../utils/retime'

export default function ClipPropertiesPanel({ clip, clips = [], onUpdate, onFrameRateChange, projectFrameRate = 24, playhead = 0 }) {
  const [activeTab, setActiveTab] = useState('clip')
  const [frameRate, setFrameRate] = useState(null)
  const [frameRateState, setFrameRateState] = useState('idle')
  const [referenceId, setReferenceId] = useState('')
  const [matchState, setMatchState] = useState('')

  useEffect(() => {
    if (!clip || clip.type !== 'video' || !clip.assetId) {
      setFrameRate(null)
      setFrameRateState('idle')
      return undefined
    }
    let cancelled = false
    setFrameRate(null)
    setFrameRateState('loading')
    getSourceFrameRate(clip.assetId).then((fps) => {
      if (cancelled) return
      setFrameRate(fps)
      setFrameRateState(fps ? 'ready' : 'unavailable')
      if (fps) onFrameRateChange?.(clip.id, fps)
    })
    return () => { cancelled = true }
  }, [clip?.id, clip?.type, clip?.assetId])

  const frameRateLabel = frameRateState === 'loading'
    ? '读取中…'
    : frameRateState === 'ready'
      ? `${Number.isInteger(frameRate) ? frameRate : frameRate.toFixed(2)} fps`
      : '不可读取'
  return (
    <aside className="editing-properties">
      <div className="edit-property-tabs" role="tablist" aria-label="片段属性页签">
        <button title="片段属性" aria-label="片段属性" role="tab" aria-selected={activeTab === 'clip'} className={activeTab === 'clip' ? 'active' : ''} onClick={() => setActiveTab('clip')}><Film size={14} /></button>
        <button title="基础运动" aria-label="基础运动" role="tab" aria-selected={activeTab === 'motion'} className={activeTab === 'motion' ? 'active' : ''} onClick={() => setActiveTab('motion')}><Move size={14} /></button>
        <button title="调色" aria-label="调色" role="tab" aria-selected={activeTab === 'grade'} className={activeTab === 'grade' ? 'active' : ''} onClick={() => setActiveTab('grade')}><Palette size={14} /></button>
        <button title="音频" aria-label="音频" role="tab" aria-selected={activeTab === 'audio'} className={activeTab === 'audio' ? 'active' : ''} onClick={() => setActiveTab('audio')}><AudioLines size={14} /></button>
      </div>
      {activeTab === 'audio' ? <AudioTab clip={clip} clips={clips} onUpdate={onUpdate} playhead={playhead} /> : activeTab === 'motion' ? <MotionTab clip={clip} onUpdate={onUpdate} /> : !clip ? <p className="edit-empty">选择时间线中的片段查看属性或调整色彩。</p> : activeTab === 'clip' ? <div className="edit-property-content">
        <div className="edit-selected-name">{clip.type === 'video' ? <Film size={15} /> : <ImageIcon size={15} />}{clip.name}</div>
        <div className="edit-clip-detail"><span>素材类型</span><strong>{clip.type === 'video' ? '视频' : '图片'}</strong></div>
        <div className="edit-clip-detail"><span>片段时长</span><strong>{formatTimecode(getClipTimelineDuration(clip), projectFrameRate)}</strong></div>
        {clip.type === 'video' && <div className="edit-clip-detail"><span>素材帧速率</span><strong>{frameRateLabel}</strong></div>}
      </div> : <div className="edit-property-content">
        <div className="edit-grade-title"><Palette size={14} />镜头匹配 · SDR 预览</div>
        <select value={referenceId} onChange={e=>setReferenceId(e.target.value)}><option value="">选择参考镜头</option>{clips.filter(c=>c.type==='video'&&c.id!==clip.id).map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>
        <button disabled={!referenceId||!clip.assetId} onClick={async()=>{try{setMatchState('后端分析中…');const ref=clips.find(c=>c.id===referenceId);const result=await axios.post('/api/editing-color/match',{target_asset_id:clip.assetId,reference_asset_id:ref.assetId,target_time:clip.start||0,reference_time:ref.start||0});onUpdate(clip.id,{grade:{...clip.grade,...result.data.grade}});setMatchState('后端已计算匹配参数；可继续手动微调。')}catch(e){setMatchState(e.response?.data?.detail||'分析失败')}}}>后端分析并匹配</button>{matchState&&<small>{matchState}</small>}
        {[['brightness', '亮度',0,200,'%'], ['contrast', '对比度',0,200,'%'], ['saturation', '饱和度',0,200,'%'],['warmth','冷暖',-30,30,''],['hue','色相',-30,30,'°']].map(([key, label,min,max,unit]) => <div className="edit-property-group" key={key}><label>{label}<span>{clip.grade?.[key] ?? (min<0?0:100)}{unit}</span></label><input type="range" min={min} max={max} value={clip.grade?.[key] ?? (min<0?0:100)} onChange={(event) => onUpdate(clip.id, { grade: { ...clip.grade, [key]: Number(event.target.value) } })} /></div>)}
        <button onClick={()=>onUpdate(clip.id,{grade:{brightness:100,contrast:100,saturation:100,warmth:0,hue:0}})}>重置调色</button>
      </div>}
    </aside>
  )
}

function MotionTab({ clip, onUpdate }) {
  if (!clip || !['video', 'image'].includes(clip.type)) return <p className="edit-empty">选择视频或图片片段以调整画面运动。</p>
  const motion = { x: 0, y: 0, rotation: 0, scale: 100, ...(clip.motion || {}) }
  const fields = [
    { key: 'x', label: '水平位置', min: -100, max: 100, step: 1, unit: '%' },
    { key: 'y', label: '垂直位置', min: -100, max: 100, step: 1, unit: '%' },
    { key: 'rotation', label: '旋转', min: -180, max: 180, step: 1, unit: '°' },
    { key: 'scale', label: '缩放', min: 10, max: 300, step: 1, unit: '%' },
  ]
  const setValue = (key, value) => onUpdate(clip.id, { motion: { ...motion, [key]: Math.max(fields.find((field) => field.key === key).min, Math.min(fields.find((field) => field.key === key).max, value)) } })
  return <div className="edit-property-content edit-motion-properties">
    <div className="edit-grade-title"><Move size={14} />基础运动</div>
    {fields.map((field) => <div className="edit-property-group" key={field.key}>
      <label htmlFor={`motion-${field.key}`}>{field.label}<span className="edit-motion-value"><input id={`motion-${field.key}`} type="number" min={field.min} max={field.max} step={field.step} value={motion[field.key]} onChange={(event) => setValue(field.key, Number(event.target.value))} />{field.unit}</span></label>
      <input aria-label={field.label} type="range" min={field.min} max={field.max} step={field.step} value={motion[field.key]} onChange={(event) => setValue(field.key, Number(event.target.value))} />
    </div>)}
    <button className="edit-motion-reset" onClick={() => onUpdate(clip.id, { motion: { x: 0, y: 0, rotation: 0, scale: 100 } })}>重置运动</button>
  </div>
}

function AudioTab({ clip, clips, onUpdate, playhead }) {
  const [editingGain, setEditingGain] = useState(false)
  const [gainDraft, setGainDraft] = useState('0')
  if (!clip) return <p className="edit-empty">选择视频或音频片段以调整音量。</p>
  const audioClip = clip.type === 'audio' ? clip : clips.find((item) => item.type === 'audio' && item.linkedClipId === clip.id && !clip.audioSeparated)
  if (!audioClip) return <p className="edit-empty">此片段没有可调整的音轨。</p>
  const volumeDb = Number.isFinite(Number(audioClip.volumeDb)) ? Number(audioClip.volumeDb) : 0
  const keyframes = Array.isArray(audioClip.volumeKeyframes) ? audioClip.volumeKeyframes : []
  const setAudioPatch = (patch) => onUpdate(audioClip.id, patch)
  const commitGain = () => {
    const parsed = Number(gainDraft)
    if (Number.isFinite(parsed)) setAudioPatch({ volumeDb: Math.max(-60, Math.min(12, parsed)) })
    else setGainDraft(String(volumeDb))
    setEditingGain(false)
  }
  const addKeyframe = () => {
    const time = Math.max(0, playhead - (audioClip.timelineStart || 0))
    const next = [...keyframes.filter((item) => Math.abs(item.time - time) > 1 / 48), { time, value: volumeDb }].sort((a, b) => a.time - b.time)
    setAudioPatch({ volumeKeyframes: next })
  }
  return <div className="edit-property-content edit-audio-properties">
    <div className="edit-grade-title"><AudioLines size={14} />音量</div>
    <div className="edit-property-group"><label>音量增益{editingGain ? <span className="edit-gain-editor"><input autoFocus aria-label="音量增益 dB" type="number" min="-60" max="12" step="0.1" value={gainDraft} onChange={(event) => setGainDraft(event.target.value)} onBlur={commitGain} onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { setGainDraft(String(volumeDb)); setEditingGain(false) } }} />dB</span> : <span title="双击编辑音量增益" onDoubleClick={() => { setGainDraft(String(volumeDb)); setEditingGain(true) }}>{volumeDb > 0 ? '+' : ''}{volumeDb.toFixed(1)} dB</span>}</label><input type="range" min="-60" max="12" step="0.1" value={volumeDb} onChange={(event) => setAudioPatch({ volumeDb: Number(event.target.value) })} /></div>
    <button className="edit-audio-key-add" onClick={addKeyframe}><Plus size={14} />在播放头添加音量关键帧</button>
    <div className="edit-audio-key-list">{keyframes.length ? keyframes.map((keyframe, index) => <div key={`${keyframe.time}-${index}`}><span>{keyframe.time.toFixed(2)}s</span><input aria-label="关键帧音量 dB" type="number" min="-60" max="12" step="0.1" value={keyframe.value} onChange={(event) => setAudioPatch({ volumeKeyframes: keyframes.map((item, i) => i === index ? { ...item, value: Number(event.target.value) } : item) })} /><span>dB</span><button title="删除关键帧" onClick={() => setAudioPatch({ volumeKeyframes: keyframes.filter((_, i) => i !== index) })}><Trash2 size={13} /></button></div>) : <small>没有音量关键帧</small>}</div>
  </div>
}
