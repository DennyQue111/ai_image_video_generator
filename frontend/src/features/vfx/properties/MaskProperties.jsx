import { KeyframedProperty, PropertyRow } from './PropertyControls'

export default function MaskProperties({ node, updateNode, addKeyframe, isKeyframed }) {
  const { data } = node
  return <>
    <label>遮罩名称<input value={data.name || data.label || ''} onChange={(event) => updateNode(node.id, { name: event.target.value, label: event.target.value })} /></label>
    <label>遮罩形状<select value={data.shape} onChange={(event) => updateNode(node.id, { shape: event.target.value, closed: event.target.value === 'custom' ? data.closed : true })}><option value="custom">自定义路径</option><option value="wipe">线性擦除</option><option value="circle">椭圆</option></select></label>
    <PropertyRow>
      <KeyframedProperty label="X 位置（%）" node={node} property="x" value={data.x ?? 50} min="-100" max="200" updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
      <KeyframedProperty label="Y 位置（%）" node={node} property="y" value={data.y ?? 50} min="-100" max="200" updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    </PropertyRow>
    <KeyframedProperty label={<>缩放 · {(data.scale ?? 1).toFixed(2)}×</>} type="range" min="0.05" max="3" step="0.01" node={node} property="scale" value={data.scale ?? 1} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />
    {data.shape === 'custom' ? <>
      <div className="vfx-mask-tools"><span>{data.points?.length || 0} 个点 · {data.closed ? '已闭合' : '点击预览添加点'}</span><button disabled={(data.points?.length || 0) < 3} onClick={() => updateNode(node.id, { closed: !data.closed })}>{data.closed ? '重新编辑路径' : '闭合路径'}</button></div>
      <small className="vfx-property-note">选中 Mask 后，在预览中逐点点击创建路径；拖动控制点微调，拖动路径移动，滚轮缩放。</small>
    </> : <KeyframedProperty label={`显现范围 · ${Math.round((data.reveal ?? 1) * 100)}%`} type="range" min="0" max="1" step="0.01" node={node} property="reveal" value={data.reveal ?? 1} updateNode={updateNode} addKeyframe={addKeyframe} isKeyframed={isKeyframed} />}
    <small className="vfx-property-note">将 Mask 输出连接到图层的 Mask 输入端。遮罩名称、位置、缩放和路径点会随项目保存。</small>
  </>
}
