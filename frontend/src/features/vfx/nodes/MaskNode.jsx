import { Circle } from 'lucide-react'
import NodeCard from './NodeCard'

export default function MaskNode({ data, selected, id }) {
  const description = data.shape === 'custom'
    ? `${data.points?.length || 0} 个控制点 · ${data.closed ? '闭合' : '绘制中'}`
    : data.shape === 'wipe' ? '线性显隐遮罩' : '椭圆遮罩'
  return <NodeCard variant="mask" selected={selected} icon={Circle} title={data.name || data.label || 'Mask'} description={description} outputs={[{ id: 'mask-out', nodeId: id, label: '遮罩输出' }]} />
}
