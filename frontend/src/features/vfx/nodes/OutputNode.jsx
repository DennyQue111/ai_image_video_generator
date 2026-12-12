import { Play } from 'lucide-react'
import NodeCard from './NodeCard'

export default function OutputNode({ data, id }) {
  return <NodeCard variant="output" icon={Play} title={data.label || '输出'} description="导出到剪辑台素材库" inputs={[{ id: 'image-in', nodeId: id }]} />
}
