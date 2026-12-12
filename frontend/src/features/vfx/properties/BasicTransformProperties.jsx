import { Move, RotateCw, Scaling } from 'lucide-react'
import { KeyframedProperty, PropertyRow } from './PropertyControls'

export default function BasicTransformProperties({ node, updateNode, addKeyframe, isKeyframed }) {
  return <>
    <div className="vfx-transform-heading"><Move size={14} />位移</div>
    <PropertyRow>
      <KeyframedProperty label="X" node={node} property="x" value={node.data.x} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
      <KeyframedProperty label="Y" node={node} property="y" value={node.data.y} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    </PropertyRow>
    <KeyframedProperty label="Z 深度" node={node} property="z" value={node.data.z || 0} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    <KeyframedProperty label={<span className="vfx-label-with-icon"><RotateCw size={13} />旋转（度）</span>} node={node} property="rotation" value={node.data.rotation} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    <KeyframedProperty label={<span className="vfx-label-with-icon"><Scaling size={13} />缩放</span>} node={node} property="scale" value={node.data.scale} min="0.01" max="20" step="0.01" updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    <small className="vfx-property-note">变换作用于输入图层；数值会实时反映在合成预览中。</small>
  </>
}
