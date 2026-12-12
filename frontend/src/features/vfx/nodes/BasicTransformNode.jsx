import { Move } from 'lucide-react'
import NodeCard from './NodeCard'

export default function BasicTransformNode({ selected, id }) {
  return <NodeCard variant="transform" selected={selected} icon={Move} title="Basic Transform" description="位移 · 旋转 · 缩放" inputs={[{ id: 'layer-in', nodeId: id }]} outputs={[{ id: 'layer-out', nodeId: id, label: '变换后图层' }]} />
}
