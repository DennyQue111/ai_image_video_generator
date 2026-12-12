import { Type } from 'lucide-react'
import NodeCard from './NodeCard'

export default function TextNode({ selected, id }) {
  return <NodeCard variant="text" selected={selected} icon={Type} title="文字" description="挤出文字 · 材质 · 遮罩输入" inputs={[{ id: 'mask-in', nodeId: id, top: '75%' }]} outputs={[{ id: 'layer-out', nodeId: id, label: '图层输出' }]} />
}
