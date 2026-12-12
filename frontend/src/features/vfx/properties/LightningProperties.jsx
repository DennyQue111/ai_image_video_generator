import { KeyframedProperty, PropertyRow } from './PropertyControls'

export default function LightningProperties({ node, updateNode, addKeyframe, isKeyframed }) {
  const { data } = node
  return <>
    <label>效果名称<input value={data.label} onChange={(event) => updateNode(node.id, { label: event.target.value })} /></label>
    <PropertyRow>
      <KeyframedProperty label="位置 X（%）" node={node} property="x" value={data.x} min="0" max="100" updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
      <KeyframedProperty label="位置 Y（%）" node={node} property="y" value={data.y} min="0" max="100" updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    </PropertyRow>
    <KeyframedProperty label="闪电数量" node={node} property="count" value={data.count} min="1" max="20" updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    <PropertyRow>
      <KeyframedProperty label="长度（画面高度 %）" node={node} property="length" value={data.length ?? 110} min="5" max="300" updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
      <KeyframedProperty label="角度" node={node} property="angle" value={data.angle ?? 90} min="-360" max="360" updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    </PropertyRow>
    <KeyframedProperty label="束宽（画面宽度 %）" node={node} property="spread" value={data.spread ?? 24} min="0" max="100" updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    <KeyframedProperty label="亮度" type="range" min="0" max="1" step="0.01" node={node} property="brightness" value={data.brightness} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    <label>颜色<input type="color" value={data.color} onChange={(event) => updateNode(node.id, { color: event.target.value })} /></label>
    <small className="vfx-property-note">将 Lightning 输出接到合成节点的第二个输入端；闪电会按长度、方向、束宽和亮度绘制。</small>
  </>
}
