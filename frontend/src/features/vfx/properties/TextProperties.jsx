import { Box, KeyRound } from 'lucide-react'
import { KeyframedProperty, PropertyRow } from './PropertyControls'

export default function TextProperties({ node, updateNode, addKeyframe, isKeyframed }) {
  return <>
    <label>文字内容<textarea value={node.data.text} onChange={(event) => updateNode(node.id, { text: event.target.value })} /></label>
    <PropertyRow>
      <KeyframedProperty label="字号" node={node} property="fontSize" value={node.data.fontSize} min="8" max="300" updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
      <label>颜色<input type="color" value={node.data.color} onChange={(event) => updateNode(node.id, { color: event.target.value })} /></label>
    </PropertyRow>
    <label>字体<select value={node.data.fontFamily} onChange={(event) => updateNode(node.id, { fontFamily: event.target.value })}><option value="sans-serif">无衬线</option><option value="serif">衬线</option><option value="monospace">等宽</option></select></label>
    <div className="vfx-transform-heading"><Box size={14} />3D 挤出与材质</div>
    <KeyframedProperty label="挤出深度" type="range" min="0.1" max="30" step="0.1" node={node} property="depth" value={node.data.depth} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    <KeyframedProperty label="斜角" type="range" min="0" max="5" step="0.1" node={node} property="bevel" value={node.data.bevel} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    <KeyframedProperty label="岩石纹理强度" type="range" min="0" max="1" step="0.01" node={node} property="rockAmount" value={node.data.rockAmount} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    <KeyframedProperty label={<>不透明度 <span className="vfx-range-value">{Math.round(node.data.opacity * 100)}%</span></>} type="range" min="0" max="1" step="0.01" node={node} property="opacity" value={node.data.opacity} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    <div className="vfx-keyframe-input"><button onClick={() => addKeyframe(node, 'text')}><KeyRound size={13} />在当前帧记录文字</button><span>{Object.keys(node.data.keyframes?.text || {}).length} 个文字关键帧</span></div>
  </>
}
