export default function OutputProperties({ composition, hasOutputConnection, exporting, exportMessage, exportVfx }) {
  return <>
    <p className="vfx-property-note">输出节点读取上游合成结果，并将动画导入剪辑台素材库。</p>
    {!hasOutputConnection && <p className="vfx-empty">请先把“合成”节点连接到“输出”节点。</p>}
    <button className="vfx-export-button" disabled={exporting || !composition || !hasOutputConnection} onClick={exportVfx}>{exporting ? '导出中…' : '导出到剪辑台素材库'}</button>
    {exportMessage && <p className="vfx-export-message" role="status">{exportMessage}</p>}
  </>
}
