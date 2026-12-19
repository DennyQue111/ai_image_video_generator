import { Film, Image as ImageIcon, Palette } from 'lucide-react'
import axios from 'axios'
import { useEffect, useState } from 'react'
import { getSourceFrameRate } from '../utils/frameRateCache'
import { formatTimecode } from '../utils/format'
import { getClipTimelineDuration } from '../utils/retime'

export default function ClipPropertiesPanel({ clip, clips = [], onUpdate, onFrameRateChange, projectFrameRate = 24 }) {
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
        <button role="tab" aria-selected={activeTab === 'clip'} className={activeTab === 'clip' ? 'active' : ''} onClick={() => setActiveTab('clip')}><Film size={14} />片段属性</button>
        <button role="tab" aria-selected={activeTab === 'grade'} className={activeTab === 'grade' ? 'active' : ''} onClick={() => setActiveTab('grade')}><Palette size={14} />调色</button>
      </div>
      {!clip ? <p className="edit-empty">选择时间线中的片段查看属性或调整色彩。</p> : activeTab === 'clip' ? <div className="edit-property-content">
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
