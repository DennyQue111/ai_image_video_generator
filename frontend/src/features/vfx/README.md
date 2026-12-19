# VFX 模块结构

VFX 页负责节点图状态、连线校验、撤销历史、时间线和导出流程。各节点的界面与绘制逻辑放在独立模块中。

## 目录职责

- `nodes/`：React Flow 节点组件、端口、节点创建函数和默认图。
- `properties/`：每种节点独立的属性编辑器；`NodeProperties.jsx` 根据节点类型分发。
- `preview/`：预览画布与 Mask、Lightning 的画布交互。
- `rendering/graph.js`：前端用于检查预览是否有有效合成，以及绘制可编辑的节点控制框；实际图层解析和像素绘制由后端完成。
- `backend/services/vfx_renderer.py`：解析节点图、求值关键帧并绘制文字、变换、蒙版、闪电和合成。
- `backend/routes/vfx_render.py`：提供单帧预览和 FFmpeg 视频导出；导出文件直接写入剪辑台素材库。

## 新增节点

1. 在 `nodes/` 添加节点组件，并用 `NodeCard` 声明输入、输出端口。
2. 在 `nodes/definitions.js` 添加节点工厂，保证默认值和关键帧数据可序列化。
3. 在 `nodes/index.js` 注册 React Flow 类型。
4. 在 `properties/` 添加独立属性编辑器，并在 `NodeProperties.jsx` 注册。
5. 若节点输出可见图层，在 `backend/services/vfx_renderer.py` 实现其关键帧求值和后端绘制，并通过 `/api/vfx-render/frame` 与 `/api/vfx-render/export` 检查预览和导出。
6. 在 `VfxPage.jsx` 的 `onConnect` 中声明允许的连接，并按需加入时间线轨道。

节点的 `data`、`keyframes` 与 `edges` 会随 VFX 项目 JSON 保存。React 负责节点编辑、画布交互和时间线；预览与最终编码都由后端执行，避免两套渲染结果不一致。
