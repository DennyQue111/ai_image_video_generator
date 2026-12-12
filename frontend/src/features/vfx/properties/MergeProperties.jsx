export default function MergeProperties({ node, updateNode }) {
  return <>
    <p className="vfx-property-note">上方输入为主输入，下方输入为次输入。混合值控制主输入的不透明度占比。</p>
    <label>主输入占比 · {Math.round((node.data.mix ?? 0.5) * 100)}%<input type="range" min="0" max="1" step="0.01" value={node.data.mix ?? 0.5} onChange={(event) => updateNode(node.id, { mix: Number(event.target.value) })} /></label>
    <small className="vfx-property-note">100% 只显示主输入；50% 两路各半；0% 只显示次输入。</small>
  </>
}
