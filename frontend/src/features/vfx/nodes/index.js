import TextNode from './TextNode'
import BasicTransformNode from './BasicTransformNode'
import MaskNode from './MaskNode'
import LightningNode from './LightningNode'
import MergeNode from './MergeNode'
import OutputNode from './OutputNode'

export const nodeTypes = {
  vfxText: TextNode,
  basicTransform: BasicTransformNode,
  vfxMask: MaskNode,
  vfxLightning: LightningNode,
  vfxMerge: MergeNode,
  vfxOutput: OutputNode,
}
