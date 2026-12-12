import { Zap } from 'lucide-react'
import NodeCard from './NodeCard'

export default function LightningNode({ data, selected, id }) {
  return <NodeCard variant="lightning" selected={selected} icon={Zap} title={data.label || 'Lightning'} description={`闪电图层 · ${data.count} 道`} outputs={[{ id: 'layer-out', nodeId: id, label: '效果输出' }]} />
}
