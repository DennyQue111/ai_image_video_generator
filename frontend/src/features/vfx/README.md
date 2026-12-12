# VFX 模块结构

VFX 页负责节点图状态、连线校验、撤销历史、时间线和导出流程。各节点的界面与绘制逻辑放在独立模块中。

## 目录职责

- `nodes/`：React Flow 节点组件、端口、节点创建函数和默认图。
- `properties/`：每种节点独立的属性编辑器；`NodeProperties.jsx` 根据节点类型分发。
- `preview/`：预览画布与 Mask、Lightning 的画布交互。
- `rendering/graph.js`：把 React Flow 节点和连线解析成可绘制的图层。
- `rendering/layers/`：按图层类型绘制；通过 `layerRenderers` 注册。
- `rendering/drawComposition.js`：按合成节点的混合比例绘制图层，也供视频导出复用。

## 新增节点

1. 在 `nodes/` 添加节点组件，并用 `NodeCard` 声明输入、输出端口。
2. 在 `nodes/definitions.js` 添加节点工厂，保证默认值和关键帧数据可序列化。
3. 在 `nodes/index.js` 注册 React Flow 类型。
4. 在 `properties/` 添加独立属性编辑器，并在 `NodeProperties.jsx` 注册。
5. 若节点输出可见图层，在 `rendering/graph.js` 解析其输入关系；在 `rendering/layers/` 添加绘制器并注册 `kind`。
6. 在 `VfxPage.jsx` 的 `onConnect` 中声明允许的连接，并按需加入时间线轨道。

节点的 `data`、`keyframes` 与 `edges` 会随 VFX 项目 JSON 保存。当前预览和导出共用前端 Canvas 绘制器。
