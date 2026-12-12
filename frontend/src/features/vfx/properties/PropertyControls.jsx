import { KeyRound } from 'lucide-react'

export function KeyframedProperty({ label, node, property, value, type = 'number', min, max, step, updateNode, addKeyframe, isKeyframed, title }) {
  return <label>{label}<div className="vfx-keyframe-input">
    <input type={type} min={min} max={max} step={step} value={value} onChange={(event) => updateNode(node.id, { [property]: type === 'range' || type === 'number' ? Number(event.target.value) : event.target.value })} />
    <button className={isKeyframed(node, property) ? 'active' : ''} title={title || `在当前帧添加/更新 ${property} 关键帧`} onClick={() => addKeyframe(node, property)}><KeyRound size={13} /></button>
  </div></label>
}

export function PropertyRow({ children }) {
  return <div className="vfx-field-row">{children}</div>
}
