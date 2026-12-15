# AI 图片视频生成器

面向 AI 影视预演的本地工作台：从角色、场景与镜头表出发，在自由画布中组织参考素材，生成镜头关键帧，再使用 MiniMax H3 或 LTX 生成视频。

> 本项目是本地应用。ComfyUI、模型权重与 Google Gemini API 均由使用者自行配置；不同工作流所需的 ComfyUI 自定义节点和模型也必须已经可用。

## 当前功能

### 自由画布

- 上传、排列、连线图片与视频节点；上传 GLB 模型并在画布中预览。
- 文生图：本地 ComfyUI 的 Flux.2 Klein / Z-Image-Turbo / QwenImage，或 Gemini 图片模型。
- 图生图：QwenImage Edit、Flux.2 Klein 多图编辑、Gemini 多图合成。
- 局部重绘、图片拆分（YOLO）、放大（SeedVR2）、提示词细化与角色模型三视图辅助。
- 画布项目可保存、打开、删除；浏览器会缓存最近一次工作区。

### 镜头表与视频

- 管理 Concepts（角色、场景、道具）和镜头表；镜头记录时长、景别、机位、焦段、运镜、动作、对白、连续性及参考图。
- 每个镜头可进入独立自由画布，制作角色参考与镜头参考帧。
- 可由 Qwen3-VL 根据“角色概念图 + 镜头参考帧 + 镜头 JSON”生成可编辑的 MiniMax H3 单镜头提示词。
- 图生视频支持本地 ComfyUI 的 LTX 2.3 首帧视频，以及 MiniMax H3 I2VA、Ref2VA；首帧与角色参考图并用时，通过 Ref2VA + 官方 MiniMaxH3AddGuide 将首帧锚定在 frame 0（首帧同时占用一个 Picture 参考槽位）。

### 剪辑台（开发中）

- 从生成素材库或本机导入图片/视频，按顺序排入视频轨道，拖动调整顺序。
- 支持播放预览、片段入点/出点、在播放头分割，以及亮度/对比度/饱和度预览调节。
- 当前项目状态保存在浏览器本地；多轨音频、转场和最终 MP4 导出仍在后续开发。

### 导演台（轻量 3D 预演）

- 在自由画布添加一个共享的 Three.js 导演台，摆放墙体、木箱、油桶和人形占位物。
- 采用 DCC 轴向：X 为横向、Y 为纵深、Z 为高度；可通过右侧面板精确编辑位置、Z 轴旋转与 XYZ 缩放，也可锁定等比缩放。
- 选中物体后使用操控轴拖拽：`W` 移动、`E` 旋转、`R` 缩放；`Ctrl + Z` 撤销，`Ctrl + Shift + Z` / `Ctrl + Y` 重做。
- 保存命名视角、切换视角并导出当前预览 PNG。它用于构图和机位预演，并非 Blender 级建模器。

## 典型制作流程

1. 在“镜头表管理”建立 Concepts 与镜头资料，补齐角色、场景、动作、机位、连续性和参考图。
2. 为一个镜头打开自由画布，放入角色概念图、场景图和已有参考帧。
3. 需要预演时，添加导演台，摆放基础占位物、确定机位并导出构图参考。
4. 用 Flux.2 Klein 或 Gemini 生成该镜头关键帧；保持同一项目尽量使用同一图像模型以减少风格漂移。
5. 在右侧“镜头表生成”中选择镜头，并指定两张图片：角色概念图与镜头参考帧。生成并检查 MiniMax 提示词。
6. 使用 MiniMax H3 INT8 / Pruned 生成视频；结果会作为节点回到画布，文件也会保存到输出目录。

## 技术栈

- 前端：React 18、Vite、React Flow、Three.js
- 后端：FastAPI、Pydantic、Uvicorn
- 本地图像/视频：ComfyUI 工作流（Flux.2 Klein、Z-Image-Turbo、QwenImage、LTX、MiniMax H3、SeedVR2 等）
- 云端图像：Google Gemini API（可选）
- 辅助能力：Ollama / Qwen3-VL（镜头提示词与图片分析，取决于本机配置）、Ultralytics YOLO（图片拆分）

## 目录结构

```text
ai_image_video_generator/
├── backend/
│   ├── config/                 # ComfyUI 工作流 JSON
│   ├── routes/                 # 生成、项目、镜头表 API
│   ├── services/               # ComfyUI、Gemini、视觉 LLM 客户端
│   ├── skills/                 # 图像/视频提示词规则
│   ├── main.py                 # FastAPI 入口
│   └── requirements.txt
├── frontend/
│   └── src/
│       ├── app/                # 应用入口、路由与全局导航
│       ├── features/           # 按功能页签组织页面及其私有代码
│       │   ├── free-canvas/    # 自由画布：pages / components / hooks / styles
│       │   ├── project-management/ # 镜头表与 Concepts
│       │   ├── editing-studio/ # 剪辑台
│       │   └── generation/     # 文生图、图生图、图生视频等工具页
│       └── shared/             # 全局样式及跨功能共享代码
├── caches/                     # 按页签保存的生成素材、项目 JSON 与导出文件
└── README.md
```

## 环境要求

- Python 3.10+
- Node.js 18+
- 已启动的 ComfyUI（默认 `http://127.0.0.1:8188`）以及所选工作流的全部模型/自定义节点
- 使用 Gemini 时的 Google AI Studio API Key
- 使用镜头提示词辅助功能时，本地可用的 Ollama / Qwen3-VL 配置

## 登录、用户与外部 API

应用 API 需要登录会话。第一次启动前，在 `backend/.env` 设置以下配置；管理员只会在认证数据库为空时创建：

```env
APP_DATA_DIR=E:\app_data\ai_image_video_generator
APP_ADMIN_USERNAME=admin
APP_ADMIN_PASSWORD=替换为至少12位的唯一强密码
```

`APP_DATA_DIR` 是应用数据根目录：SQLite 账号数据库、各账号的项目、上传文件、生成结果和剪辑导出都会存放在这里。默认建议放在仓库之外并定期备份。启动后使用配置的管理员账号登录；新用户也可以从登录页自助注册，注册后会自动登录并创建独立的 `freeCanvas`、`shotBreakdown`、`editPanel` 目录。管理员还可在“账号 / API Key”菜单创建普通账号，并逐个开关自由画布、镜头表和剪辑台权限。每个账号的数据位于 `users/<user_id>/`，旧的共享 JSON 和素材仅管理员可访问。

登录后的本机浏览器请求使用 HttpOnly 会话 Cookie，不需要 API Key。API Key 供外部程序调用 Flux.2 文生图和图生图接口；在“账号 / API Key”菜单创建，每个 Key 每日最多 30 次，外部生成任务同一时间只允许运行一个。Key 只在创建时显示一次，数据库仅保存哈希；泄露后可在菜单中撤销。

示例：

```http
POST https://api.dennyqueaivideo.com/api/v1/images
Authorization: Bearer aiv_你的API_KEY
Content-Type: application/json
```

```json
{"prompt":"a cinematic mountain village at dawn","width":1024,"height":1024,"steps":20,"seed":-1}
```

该外部接口固定使用本地 ComfyUI Flux.2 工作流，生成仍占用运行后端电脑的 GPU；后端或 ComfyUI 未运行时无法生成。前端网页登录仍走 `app.dennyqueaivideo.com`，本机应用调用不要求 API Key。

Flux.2 图生图接口使用 multipart 上传 1 到 9 张 PNG/JPEG/WebP 图片：

```powershell
curl.exe -X POST "https://api.dennyqueaivideo.com/api/v1/images/edits" `
  -H "Authorization: Bearer aiv_你的API_KEY" `
  -F "prompt=保留主体，改成电影感的黄昏光线" `
  -F "width=1024" -F "height=1024" -F "steps=20" -F "guidance=4" -F "seed=1" `
  -F "images=@参考图.png"
```

可重复 `-F "images=@文件路径"` 添加多张参考图；每张最多 20 MB，单次总大小最多 60 MB。生成使用本地 Flux.2 Klein 多图编辑工作流，结果保存到调用账号自己的素材目录。

## 快速开始

### 1. 配置后端

```powershell
cd backend
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
```

在 `backend/.env` 新建或补充配置（仅使用 Gemini 时需要）：

```env
GOOGLE_AI_STUDIO_API_KEY=你的_Gemini_API_Key
```

ComfyUI 地址、输出目录及 Ollama 模型等本机参数，请按 `backend/services/` 中的客户端配置与你的环境保持一致。

#### Z-Image-Turbo 文生图模型

在自由画布或文生图页选择“Z-Image-Turbo（快速文生图）”前，需将官方 ComfyUI 版的三个权重放入 ComfyUI 的对应模型目录：

| 文件 | 目录 |
| --- | --- |
| `z_image_turbo_bf16.safetensors` | `models/diffusion_models/` |
| `qwen_3_4b.safetensors` | `models/text_encoders/` |
| `ae.safetensors` | `models/vae/` |

该工作流使用 8 steps、CFG 1.0 的 Turbo 默认参数；它仅用于文生图，不改变现有 Flux 图生图或 MiniMax 视频流程。

```powershell
.\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8005
```

访问 `http://localhost:8005/api/status` 可检查 ComfyUI 与 Gemini 连接状态。

### 2. 启动前端

```powershell
cd frontend
npm install
npm run dev
```

本机打开 `http://localhost:5175/`。Vite 会将 `/api` 与 `/static` 代理到 `http://localhost:8005`；MiniMax 推理耗时较长，代理超时已设为两小时。

### 局域网共享（可选）

前端默认监听全部网卡。保持后端和前端都在本机运行后，在另一台连接同一可信局域网的电脑上打开：

```text
http://<这台电脑的局域网 IPv4 地址>:5175/
```

在本机 PowerShell 可查询地址：

```powershell
ipconfig
```

找到当前 Wi-Fi 适配器的“IPv4 地址”，例如 `192.168.1.23`，则访问 `http://192.168.1.23:5175/`。首次访问被拦截时，请在 Windows 防火墙中仅为“专用网络”允许入站 TCP `5175`；无需向局域网暴露后端 `8005` 或 ComfyUI `8188`。

> 局域网访问者可以使用项目的上传、生成、保存和删除功能，也会消耗本机 GPU 与已配置的云端 API 配额。仅限可信设备使用；用完后停止前端服务或移除该防火墙规则。

## 数据与输出

- 用户数据保存在 `APP_DATA_DIR/users/<user_id>/` 下，按自由画布、镜头表、剪辑台与生成结果分目录。
- 旧版共享数据位于数据根目录下的 `freeCanvas/`、`shotBreakdown/`、`editPanel/` 等目录，仅管理员可以访问。
- SQLite 账号数据库保存在 `APP_DATA_DIR` 指定的位置，不要提交到 Git；应与项目缓存一并纳入备份计划。
- 这些都是工作数据；清理前请备份需要保留的素材和 JSON。

## 常见问题

### ComfyUI 未连接或生成失败

确认 ComfyUI 已启动、地址与 `backend/services/comfyui_client.py` 一致；再确认所选工作流的模型、节点和 workflow JSON 均已安装。`/api/status` 只能确认服务连接，不代表某个工作流依赖齐全。

### MiniMax H3 长时间没有结果

本地视频推理通常远慢于生图。保持 ComfyUI 和前后端运行；显卡显存、模型加载和分辨率都会显著影响耗时。

### 导演台或画布没有恢复

导演台会随自由画布项目 JSON 保存。浏览器临时缓存不等同于正式项目保存；重要镜头请使用项目栏保存，并保留对应的 `caches` 数据。

## 安全说明

- 不要提交 `backend/.env` 或真实 API Key。
- `caches/` 可能包含项目素材和生成内容；分享或清理前请确认其中不含敏感资料。

## AI 助手调用本机应用

本节供接手任务的 AI 直接使用。用户要求操作此应用时，先检查现有项目、服务和已选账户，再执行用户授权的操作；不要因为未看到运行中的服务就直接结束，也不要重复询问本文件和现有项目能够确定的信息。代码是接口的最终依据：启动后查看 `http://127.0.0.1:8005/docs` 或 `/openapi.json`，并检查 `backend/routes/`、对应 `services/` 和前端调用。某些兼容接口不在 OpenAPI 中。

### 服务、身份与文件

1. 在仓库根目录检查监听端口：后端默认 `8005`、前端默认 `5175`；实际端口也可能由 `DENNY_BACKEND_PORT` 和启动配置改变。若应用未启动，查看 `backend/.env` 和现有启动配置，在不覆盖已有进程的前提下启动所需服务；服务不可用时报告实际错误。
2. 在 `backend` 工作目录加载 `.env` 后启动 `venv` 中的 Python：`.\venv\Scripts\python.exe -m uvicorn main:app --host 127.0.0.1 --port 8005`。前端在 `frontend` 执行 `npm run dev`。Windows 后台启动时使用隐藏窗口。启动前确认依赖和端口；不要打印 `.env`、密码、密钥或会话 Cookie。
3. `/api/auth/login` 接受 JSON `{"username":"...","password":"..."}`，使用返回的 HttpOnly 会话 Cookie 请求本机 `/api/*` 和 `/static/projects/*`。已有浏览器登录态可以直接使用。不要要求用户重复提供已经配置或可由现有会话获得的凭证；也不要绕过账户隔离。`Bearer aiv_...` 仅适用于 `/api/v1/*`，不能用于普通 `/api/*`。
4. 独立 Python 进程在导入 `constants` 前显式 `load_dotenv(Path("backend/.env"))`，并将 `backend` 加入模块搜索路径。实际数据根目录是环境变量 `APP_DATA_DIR`，未设置时为 `E:\app_data\ai_image_video_generator`，不是固定的仓库 `caches`。通过认证数据库确认目标用户，正常数据在 `users/<user_id>/`；普通用户只能访问自己素材，管理员可访问旧共享素材。优先使用上传接口、返回 URL 和项目保存接口；勿猜测用户名、用户 ID 或素材路径。权限或沙箱阻止访问时，对具体操作申请所需权限。
5. `GET /api/status` 需要登录。它可检查部分服务状态，但成功不代表工作流模型、节点、云端账户或目标项目都可用。任务提交前检查所用后端及输入素材，完成后检查返回文件和实际内容。生成可能耗时且消耗算力或配额；按用户指令进行。

### 常用接口与调用顺序

以下均为同一登录会话下的本机 HTTP 接口；JSON 字段、默认值和实际返回以当前源码/OpenAPI 为准。上传接口使用 `multipart/form-data` 的 `file` 字段，其他示例除特别说明外为 JSON。

| 功能 | 调用 | 关键输入或后续步骤 |
| --- | --- | --- |
| 图片/3D 上传 | `POST /api/upload-image`、`POST /api/upload-model` | 返回的 `url` 用于后续请求；导演台目前加载单文件 GLB。 |
| 文生图 | `POST /api/text-to-image` | `prompt`、`model`、`width`、`height`；Flux 示例模型 `comfyui-flux2`。 |
| 图生图 | `POST /api/image-to-image` | `prompt`、`model`、`images`，后者为 `[{"url":"...","description":"..."}]`；示例模型 `comfyui-flux-kontext`。 |
| 图生视频 | `POST /api/local/image-to-video` | `prompt`、`model`、首尾帧或 `reference_images`、`duration`、`fps`、尺寸和 `workflow_type`。`/api/image-to-video` 是隐藏的兼容别名。模型的帧与参考图限制以代码和适配说明为准。 |
| RunningHub 视频 | `POST /api/runninghub/minimax-pika`，再 `GET /api/runninghub/tasks/{task_id}` | `prompt`、按顺序排列的 `reference_images`、`width`、`height`、`duration`、`fps`；记录 task ID，轮询至终态并检查缓存文件。无需本地 ComfyUI。 |
| 图像工具 | `POST /api/yolo-split`、`/api/upscale-image`、`/api/inpaint-image`、`/api/gemini-inpaint`、`/api/camera-angle` | 分别为分割、放大、局部重绘、Gemini 重绘与视角生成；对应请求类见 `generation.py`、`image_tools.py`。 |
| 图片分析/提示词 | `POST /api/gemini-image-to-prompt`、`/api/refine-analyze`、`/api/refine-generate`、`/api/scene-hdr`、`/api/generate-video-prompt`、`/api/shot-video-prompt`、`/api/model-view-prompt`、`/api/concept-head-crop` | 使用已有素材 URL；具体字段见 `image_tools.py` 和 `prompt_tools.py`。 |
| 自由画布 | `GET /api/projects`、`POST /api/projects/save`、`GET /api/projects/{name}` | 保存 JSON 包含 `name`、React Flow `nodes`、`edges`；读取并保留既有数据，避免覆盖用户内容。 |
| 概念/镜头表 | `GET /api/concepts`、`POST /api/concepts/save`、`GET /api/shot_breakdowns`、`POST /api/shot_breakdowns/save` | 按当前请求模型传 `project_id`、名称、角色/场景/道具与镜头；项目和镜头画布路由见 `shot_breakdown.py`。 |
| 剪辑台 | `/api/editing-projects`、`/api/editing-media/upload`、`/api/media-library`、`/api/editing-exports` | 保存项目、上传素材、查询素材库、提交导出并通过 `GET /api/editing-exports/{export_id}` 查询。其他波形和清理接口见 `editing_studio.py`。 |
| VFX 项目 | `POST /api/vfx-projects/save` | 保存 `name`、`nodes`、`edges`、`duration_frames`、`frame_rate`；其他可用操作以当前路由为准。 |
| 账号和权限 | `/api/auth/me`、`/api/auth/permissions`，以及 `auth.py` 中的管理路由 | 仅在任务需要且当前用户有权时使用；不要新建账号或修改权限来绕过限制。 |

例如，图片生成请求体可以是 `{"prompt":"a cinematic mountain village at dawn","model":"comfyui-flux2","width":1024,"height":1024}`。执行时使用实际返回的 `images` 中的素材地址，不要凭示例拼出结果 URL。长耗时生成需使用足够的请求超时；出错时检查 HTTP 状态和服务日志，避免把一次超时直接视为任务失败而重复提交。

### 在导演台放入 GLB 并保存项目

上传 GLB 到 `/api/upload-model`，取响应中的 `url`，创建或读取画布项目，保留 `nodes` 和 `edges`。导演台是 React Flow 节点 `type: "directorStageNode"`，其 `data` 至少包含 `mediaType: "director-stage"`、`width`、`height` 和 `stage`。`stage` 中使用 `coordinateSystem: "dcc-z-up"`，设置 `camera`、`objects` 和 `selectedObjectId`。模型对象格式为：

```json
{"id":"robot","kind":"model","name":"机器人","url":"上传接口返回的 URL","position":[0,0,0],"rotation":[0,0,0],"scale":[1,1,1],"lockAspect":true}
```

位置和缩放顺序是 DCC 的 X/Y/Z，旋转为弧度；GLB 内部使用 glTF Y-up。参考 `frontend/src/features/free-canvas/components/DirectorStageNode.jsx` 和 `RightPanel.jsx` 的当前实现。通过 `POST /api/projects/save` 保存后重新读取，并实际打开导演台检查模型、方向、尺寸和材质；项目 JSON 写入成功不等于渲染已验证。当前一个 GLB 作为一个导演台物体，内部部件不能在场景物体列表中分别编辑。

### RunningHub 本机 Python 直调

用户要求通过本机 RunningHub MiniMax/Pika 工作流生成时，也可按 `prompt-execution/SKILL.md` 的应用适配方式直调：从 `backend/.env` 加载配置，查认证数据库中的真实目标账户，将其记录通过 `services.auth_store.REQUEST_USER.set(user)` 设置上下文，调用 `get_runninghub_client().submit_pika_video(prompt=..., reference_images=..., width=..., height=..., duration_seconds=..., fps=...)`。从结果读取 `taskId` 或 `task_id`，立即调用 `save_runninghub_task(task_id, user["id"])`，再在同一用户上下文中用 `query_task(task_id)` 轮询，完成后检查视频文件，最后在 `finally` 中 `REQUEST_USER.reset(token)`。配置仅在进程内读取，不输出凭证。此路径只针对该 RunningHub 客户端；不要假设其他 HTTP 路由都可以不经认证直接调用。

生产视频时同时读取 `D:/files/AI_Pipeline/skill/prompts_system/prompt-execution/SKILL.md` 和所选模型适配文档；应用适配文档中的旧路径与当前代码冲突时，以 `APP_DATA_DIR` 和现有代码为准。保留提示词、参考图顺序、任务 ID 和结果路径；检查实际视频后再更新镜头状态。

<!-- 以下是旧版 README 内容，仅为保留历史文本，不再作为当前说明展示。

## 功能概览

- **文生图（Text-to-Image）**
  - 输入 Prompt，选择模型和风格，生成图片。
  - 支持模型：ComfyUI（QwenImage）、Gemini 2.5 Flash Image。

- **图生图（Image-to-Image）**
  - 上传参考图片，输入编辑描述，生成新图片。
  - 支持模型：ComfyUI（QwenImage Edit）、Gemini 2.5 Flash Image。

- **图生视频（Image-to-Video）**
  - 上传首帧图片，输入视频描述，生成短视频。
  - 支持模型：ComfyUI（LTX Video）。

---

## 技术栈

- **后端**：FastAPI + Python
- **前端**：React + Vite
- **AI 后端**：
  - [ComfyUI](https://github.com/comfyanonymous/ComfyUI)（本地工作流）
  - Google AI Studio / Gemini API

---

## 目录结构

```
ai_image_video_generator/
├── backend/                     # FastAPI 后端
│   ├── config/                  # ComfyUI 工作流 JSON
│   ├── routes/                  # API 路由
│   ├── services/                # ComfyUI 客户端、Gemini 客户端、风格配置
│   ├── main.py                  # 后端入口
│   ├── requirements.txt         # Python 依赖
│   └── .env                     # API Key 配置（需自行创建）
├── frontend/                    # React 前端
│   ├── src/
│   │   ├── components/          # 三个生成页面组件
│   │   ├── App.jsx              # 主界面与 Tab 切换
│   │   └── ...
│   ├── package.json
│   └── vite.config.js           # 开发代理配置
├── caches/                      # 生成素材、项目 JSON、上传与导出文件
└── README.md
```

---

## 环境要求

- Python 3.10+
- Node.js 18+
- 本地已启动 ComfyUI（默认地址：`http://127.0.0.1:8188`）
- Google AI Studio API Key（使用 Gemini 时需要）

---

## 快速开始

### 1. 后端启动

进入后端目录：

```bash
cd backend
```

创建虚拟环境（推荐）：

```bash
python -m venv venv
```

安装依赖：

```bash
# Windows
.\venv\Scripts\python.exe -m pip install -r requirements.txt

# 如果默认源下载慢，可使用国内镜像
.\venv\Scripts\python.exe -m pip install -r requirements.txt -i https://pypi.tuna.tsinghua.edu.cn/simple
```

配置环境变量：

复制 `backend/.env` 文件（如果尚未创建则新建），填入 Gemini API Key：

```env
GOOGLE_AI_STUDIO_API_KEY=你的真实_api_key
```

> 如果不需要 Gemini 功能，可保留空值或删除该配置，但 Gemini 相关模型将不可用。

启动后端服务：

```bash
.\venv\Scripts\python.exe -m uvicorn main:app --host 0.0.0.0 --port 8005
```

服务启动后访问：`http://localhost:8005/api/status` 可查看 ComfyUI 和 Gemini 连接状态。

---

### 2. 前端启动

进入前端目录：

```bash
cd frontend
```

安装依赖：

```bash
npm install

# 如果默认 registry 较慢，可使用国内镜像
npm install --registry https://registry.npmmirror.com
```

启动开发服务器：

```bash
npm run dev
```

前端默认地址：`http://localhost:5173/`

---

## 使用说明

1. 同时启动后端和前端。
2. 在浏览器中打开 `http://localhost:5173/`。
3. 选择顶部 Tab 切换功能：文生图 / 图生图 / 图生视频。
4. 在“模型”下拉框中选择要使用的后端模型。
5. 填写必要参数后点击生成按钮。
6. 生成的图片/视频会保存到 `caches/generation/exports/` 目录下，同时在前端展示结果。

---

## 主要 API 接口

| 接口 | 方法 | 说明 |
|------|------|------|
| `/api/status` | GET | 查看后端、ComfyUI、Gemini 状态 |
| `/api/styles` | GET | 获取可用风格列表 |
| `/api/upload-image` | POST | 上传图片，返回可访问 URL |
| `/api/text-to-image` | POST | 文生图 |
| `/api/image-to-image` | POST | 图生图 |
| `/api/image-to-video` | POST | 图生视频 |

---

## 常见问题

### 1. 后端启动时提示 `No module named 'xxx'`

确认是否在虚拟环境中运行，并已成功安装 `requirements.txt` 中的所有依赖。

### 2. 前端启动时报 lucide 图标错误

如果后续升级了 `lucide-react` 版本，请确保使用的图标名称在当前版本中真实存在。

### 3. ComfyUI 连接失败

确认本地 ComfyUI 已启动，且地址为 `http://127.0.0.1:8188`。如需修改，请编辑 `backend/services/comfyui_client.py` 中的 `COMFYUI_BASE_URL`。

### 4. Gemini 生成失败

确认 `backend/.env` 中 `GOOGLE_AI_STUDIO_API_KEY` 已正确配置，且网络可访问 Google AI Studio。

---

## 备注

- `.env` 文件已加入 `.gitignore`，请勿将真实 API Key 提交到版本库。
- 当前版本为简化版，后续可根据使用需求继续扩展多图输入、工作流参数自定义、批量生成等功能。
-->
