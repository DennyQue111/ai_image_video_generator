import { Handle, Position } from 'reactflow'

function openPortMenu(event, nodeId, handleId, type) {
  event.preventDefault()
  event.stopPropagation()
  window.dispatchEvent(new CustomEvent('vfx:port-menu', { detail: { x: event.clientX, y: event.clientY, nodeId, handleId, type } }))
}

export function Port({ id, nodeId, type, top }) {
  return <Handle
    id={id}
    type={type}
    position={type === 'target' ? Position.Left : Position.Right}
    style={top ? { top } : undefined}
    onContextMenu={(event) => openPortMenu(event, nodeId, id, type)}
  />
}

export default function NodeCard({ variant, selected, icon: Icon, title, description, inputs = [], outputs = [] }) {
  return <div className={`vfx-flow-node vfx-flow-${variant} ${selected ? 'is-selected' : ''}`}>
    {inputs.map((input) => <Port key={input.id} {...input} type="target" />)}
    <header><Icon size={14} />{title}</header>
    <div className="vfx-node-description">{description}</div>
    {outputs.map((output) => <div key={output.id} className="vfx-node-port-label">{output.label}</div>)}
    {outputs.map((output) => <Port key={output.id} {...output} type="source" />)}
  </div>
}
