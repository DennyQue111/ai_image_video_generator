import { Sparkles } from 'lucide-react'
import NodeCard from './NodeCard'

export default function MergeNode({ data, selected, id }) {
  return <NodeCard variant="merge" selected={selected} icon={Sparkles} title={data.label || '合成'} description={`主输入 / 次输入 · ${Math.round((data.mix ?? 0.5) * 100)}%`} inputs={[
    { id: 'layer-in', nodeId: id, top: '35%' },
    { id: 'layer-in-2', nodeId: id, top: '68%' },
  ]} outputs={[{ id: 'layer-out', nodeId: id, label: '合成图像' }]} />
}
