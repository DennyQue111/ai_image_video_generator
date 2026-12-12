import TextProperties from './TextProperties'
import BasicTransformProperties from './BasicTransformProperties'
import MaskProperties from './MaskProperties'
import LightningProperties from './LightningProperties'
import MergeProperties from './MergeProperties'
import OutputProperties from './OutputProperties'

const editors = {
  vfxText: TextProperties,
  basicTransform: BasicTransformProperties,
  vfxMask: MaskProperties,
  vfxLightning: LightningProperties,
  vfxMerge: MergeProperties,
  vfxOutput: OutputProperties,
}

export default function NodeProperties({ node, ...props }) {
  if (!node) return <p className="vfx-empty">选择一个节点以编辑属性</p>
  const Editor = editors[node.type]
  return Editor ? <Editor node={node} {...props} /> : <p className="vfx-empty">该节点暂无属性面板。</p>
}
