# ZeroFocus 桌面客户端架构

## 目标

将 ZeroFocus 从浏览器操作台升级为 Windows 本地桌面客户端，同时保留未来 macOS / Linux 的扩展空间。桌面客户端不改变现有视频处理能力，先完成桌面运行容器，再逐步迁移界面。

## 技术决策

- **桌面容器：Electron**。负责窗口、应用生命周期、系统菜单、文件选择和子进程管理。
- **界面：React + TypeScript**。使用 Vite 构建 renderer，统一主操作台、拼接、GIF、录音等页面的视觉规范。
- **安全边界：Preload + IPC**。renderer 不直接访问 Node.js、文件系统或系统进程；需要本机能力时通过受控 IPC 请求主进程。
- **业务服务：Python**。现有 `console/server.py` 暂时继续提供本地业务 API，避免在桌面化第一阶段重写处理逻辑。
- **媒体引擎：FFmpeg / FFprobe / Remotion / faster-whisper**。继续作为独立执行引擎，由 Python 编排。
- **桌面提词器：Python tkinter**。第一阶段沿用现有独立窗口和单实例锁机制，后续再评估是否迁移到 Electron 子窗口。

## 目标结构

```text
Electron Main
  ├─ BrowserWindow / app lifecycle
  ├─ Python service lifecycle
  ├─ Native dialogs / file system capabilities
  └─ IPC handlers
       │
       ├─ Preload (allow-listed API)
       │     └─ React renderer (Vite)
       │           ├─ Editor
       │           ├─ Video concat
       │           ├─ GIF maker
       │           └─ Audio library
       │
       └─ Python local service
             ├─ Project / subtitle / edit data
             ├─ Task orchestration
             ├─ FFmpeg / FFprobe
             ├─ Node / Remotion
             └─ faster-whisper
```

## 迁移策略

### Phase 1 — 桌面运行壳

当前已提交基础代码，用户已在 Windows 本机确认 Electron 可以正常启动并正确显示原有操作台：

- `electron/main.cjs`：创建窗口、启动 Python 服务、等待服务就绪、记录服务日志、关闭时清理本实例启动的进程树。
- `electron/preload.cjs`：通过 contextBridge 暴露桌面信息查询和打开旧版工作台两个白名单接口。
- `package.json`：增加 Electron、Vite、React renderer 的开发/构建/类型检查命令。
- `console/server.py`：支持 `ZEROFOCUS_PORT` 环境变量；未设置时继续使用 3001。
- Electron 使用动态本地端口，并启用单实例锁、contextIsolation、sandbox，关闭 Node Integration。

Electron 基础启动已由用户在 Windows 本机验证通过；新增 React renderer 后，需要重新安装依赖并验证新的桌面界面。

1. 在现有重构分支增加 Electron 主进程和 Preload。
2. Electron 启动时检查/启动 Python 服务，服务就绪后创建窗口。
3. 窗口关闭时清理由本次 Electron 实例启动的服务进程；不能误杀用户已有的独立服务。
4. 第一阶段先由 Electron 加载 React renderer；旧版本地页面通过独立窗口保留，继续复用现有 API 和页面功能。
5. 增加开发启动命令，暂不改动现有 Windows 安装脚本和正式分发方式。

### Phase 2 — UI 统一与 React 迁移

1. 先建立统一设计系统：颜色、字号、间距、按钮、表单、卡片、状态提示、导航。
2. 将主操作台迁移为 React 页面，逐步替换原生 HTML/JS。
3. 再迁移拼接、GIF、录音页面，统一导航和交互。
4. 视频预览、时间轴、字幕编辑等高交互区域分模块迁移，不做一次性重写。

### Phase 3 — IPC 与本机能力

1. 将文件选择、打开输出目录、系统通知等桌面能力放到 Main/Preload。
2. renderer 逐步从直接请求本地 API 转为调用明确的业务接口。
3. Python API 作为内部业务服务保留；不把 Python 处理逻辑搬进 Electron。
4. 对任务状态、日志和取消操作建立统一接口。

### Phase 4 — Windows 打包

1. 使用 electron-builder 生成 Windows 安装包。
2. 把 Python runtime、Python site-packages、FFmpeg、Node/Remotion 等依赖纳入应用资源或首次初始化流程。
3. 将用户数据继续保存在独立的用户数据目录，升级客户端不能覆盖视频、编辑数据、模型缓存和提词稿。
4. 验证安装、升级、卸载、路径含中文/空格、无管理员权限和任务中退出等场景。

## 关键约束

- **不能把 localhost 页面套进 Electron 就视为迁移完成。** 这只是 Phase 1 的过渡方案，最终 UI 应由本地 React renderer 提供。
- **不能把用户数据放进应用安装目录。** 安装包升级/卸载不得破坏用户素材和编辑数据。
- **服务生命周期必须有归属关系。** Electron 只能清理自己启动的 Python 服务，不能按端口或进程名粗暴结束用户已有进程。
- **端口不能写死。** 桌面运行时应动态分配本地端口，并把端口通过环境变量传给 Python 服务；旧浏览器启动方式继续默认使用 3001。
- **默认关闭 renderer 的 Node 集成。** 启用 context isolation，Preload 只暴露最小、白名单化 API。
- **先 Windows，后跨平台。** 避免在业务代码中散落 Windows 专属路径和进程参数；平台差异集中在桌面主进程适配层。

## 当前状态

- 已建立 `refactor/desktop-ui` 分支。
- 已完成第一轮深色工作台 CSS 主题，当前主要覆盖主操作台。
- Electron 基础运行壳已在 Windows 本机启动验证通过。
- 已建立 React + Vite renderer 工作台骨架；当前工具导航和页面为迁移占位，不代表原有功能已全部迁移。
- 尚未完成 React renderer 的本机验证、功能迁移和安装包构建。


## 本轮实现记录

- Electron 主进程已创建，开发模式下从项目目录查找 `.venv/Scripts/python.exe`、`runtime/python/python.exe`，最后回退到系统 PATH 中的 `python`。
- 服务日志写入 Electron 的用户数据目录下的 `logs/desktop-service.log`。
- Windows 退出时仅对本次启动的 Python PID 执行进程树清理；不会通过端口号查杀进程。
- `package-lock.json` 尚未重新生成。当前环境无法访问 npm registry/GitHub 网络；在本地执行一次 `npm install` 后应提交更新后的锁文件，再使用 `npm run desktop:dev` 验证。
- Electron 基础壳已在用户 Windows 环境成功启动；此前 localhost 页面验证通过。
- React + Vite renderer 已增加主工作台导航、工具卡片、本地服务状态和旧版工作台入口。
- 根据 Windows 桌面体验反馈，移除 renderer 内重复的网页式顶部工具栏；保留 Electron 自带原生窗口标题栏。
- 移除 Electron 默认的 File / Edit / View / Window 应用菜单，主窗口和旧版工作台窗口均不再显示菜单栏。
- 左侧导航调整为 Windows Fluent 风格：Segoe UI 字体、分组导航、简洁图标、悬停/选中状态和底部服务状态区。
- 主界面按 FocuSee 类创作软件的多面板思路重构：左侧工具导航、中间主工作区、右侧状态/属性面板；工具页面增加中央画布与底部时间轴区域占位。
- 首页从四张大卡片改为紧凑的工具启动列表和工作区状态面板，降低网页后台感。
- 明确当前画布、时间轴和检查器是界面迁移骨架，尚未连接真实编辑数据与处理接口。
- Electron 开发模式通过 `ZEROFOCUS_RENDERER_URL` 加载 Vite；未设置时加载 `desktop/renderer-dist/index.html`。
- 原版操作台由独立窗口打开，功能迁移期间继续可用。
- React renderer 尚待本机验证；依赖锁文件需在新增 Vite 依赖后重新执行 `npm install` 更新。
- 尚未迁移字幕编辑、时间轴、拼接、GIF、录音等实际业务界面；尚未配置安装包构建。


### 真实工具页面接入（过渡阶段）

- 收到 Windows 实机截图反馈后，确认此前新界面仍显示“工作区正在迁移”占位画布，不能满足实际使用。
- 已将桌面壳中的视频剪辑、视频拼接、GIF 制作、录音转写入口改为加载现有本地服务的真实功能页面：`/`、`/concat`、`/gif`、`/record`。
- 通过桌面工作区内嵌页面复用现有 Python API、任务轮询、素材处理、字幕编辑和导出流程，先恢复真实操作能力，避免复制或重写后端业务。
- 当前属于功能接入过渡方案：工具页面仍是原有 HTML/JS，并非已完成 React 原生组件迁移；视觉一致性和深度桌面集成仍需后续逐项完成。
- 后续优先拆分视频剪辑页面的功能模块和 API，再将素材、预览、字幕、时间轴与导出逐步迁移为 React 组件；不应长期保留 iframe 作为最终架构。


### 视频剪辑桌面嵌入体验优化

- 桌面壳加载原有视频剪辑页面时增加 `?desktop=1` 模式。
- 桌面模式隐藏原网页顶部标题和重复工具导航，由 Electron/React 外层统一提供应用导航。
- 调整剪辑页面内容区为桌面窗口内的双栏工作布局，并根据可用宽度切换为单栏；预览区、字幕列表和日志区域使用适合桌面窗口的高度约束。
- 普通浏览器访问不带 `desktop=1`，保持原有网页工作台样式和功能不变。
- 此次仍复用原视频剪辑 HTML/JS 及 Python API；目标是先让真实功能自然融入桌面窗口，再分模块迁移 React，避免一次性重写造成回归。


### React 视频剪辑首批功能迁移

- 新增 `desktop/renderer/src/VideoEditor.tsx`，视频剪辑入口不再使用旧页面 iframe。
- 通过现有 `GET /api/state` 读取本地项目、素材状态、视频元数据和字幕；支持项目切换与刷新。
- 通过现有 `GET /api/video?stem=...` 在 React 页面内原生播放视频，沿用 Python 服务的 Range 流式响应。
- 将字幕列表迁移为 React 状态：可修改起止帧和字幕文本、添加/删除字幕、点击字幕序号跳转到对应视频位置。
- 通过现有 `POST /api/subtitles` 保存字幕，帧/秒换算仍由后端既有逻辑处理。
- 视频剪辑页面当前已迁移项目选择、视频预览、素材状态和字幕编辑；缩放点、删除片段、图片覆盖、自动识别、音频选择及渲染任务仍需后续迁移。其它工具暂时继续使用原页面。
- 本次尚未在 Windows 实机运行 TypeScript 检查或构建；需用户本地执行 `npm run desktop:typecheck` 和 `npm run desktop:dev` 验证。


### React 视频剪辑第二批交互迁移

- 扩展 `VideoEditor.tsx`，从现有 `GET /api/state` 读取并维护缩放点、删除片段和图片覆盖数据。
- 缩放点：启用添加模式后点击视频画面，按 contain 比例换算回原始视频坐标，记录当前帧与 x/y，并通过 `POST /api/clicks` 保存；时间轴标记可点击删除。
- 删除片段：新增起止帧输入和添加操作，通过 `POST /api/cuts` 保存；时间轴范围可点击删除。
- 图片/GIF 覆盖：通过 `POST /api/upload-image` 上传图片，配置显示帧范围，再通过 `POST /api/overlays` 保存；保留 GIF 时长元数据，沿用原有单次播放结束帧计算规则；时间轴范围可点击删除。
- 增加 React 时间轴总览，展示缩放点、删除片段、字幕和图片覆盖四条轨道；字幕轨道可定位视频，其他轨道可删除对应编辑项。
- 所有编辑数据仍保存到原有按项目隔离的 JSON 文件，视频处理引擎和渲染流程未改动。
- 本轮尚未迁移自动字幕识别、音频选择、快速出片/完整渲染任务控制；也尚未在 Windows 实机执行类型检查和功能回归。


### React 视频剪辑第三批：音频与任务控制

- 从 `GET /api/state` 接入项目音频库、当前音频选择和视频任务状态。
- 音频来源可在视频原声与本地音频库之间切换，通过 `POST /api/audio/select` 按项目保存。
- 使用浏览器 MediaRecorder / 麦克风权限实现 React 原生旁白录制；录制完成后通过 `POST /api/audio/upload` 保存到本地音频库。
- 支持选择本地音频文件并上传到同一音频库；刷新项目状态即可读取新音频。
- 接入自动识别字幕、字幕烧录、一键成片和完整重渲四个任务入口，复用现有 `/api/gensrt`、`/api/burn`、`/api/oneclick`、`/api/render`。
- 出片任务启动前先保存当前字幕（有内容或原字幕稿存在时）、缩放点、删除片段和图片覆盖，避免使用旧编辑数据；一键成片在无字幕稿时仍保留后端自动识别流程。
- 通过每秒读取 `GET /api/task` 展示任务阶段、运行状态和日志；任务执行期间禁用冲突操作。
- 烧录字幕入口在无字幕稿且没有编辑字幕时禁用，避免创建空字幕文件后误触发烧录。
- 音频素材库已在 React 剪辑器接入：列出录音/上传文件，显示时长与文件大小，使用原生 audio 控件试听，并可删除素材。
- 删除复用既有 `POST /api/audio/delete`；后端会清理所有项目中对该素材的音轨选择，前端删除后重新读取项目状态，避免继续引用已删除文件。
- 尚未实现音频波形可视化；本轮代码待 Windows 本机验证试听、删除及被项目引用时的状态同步。

### 自动字幕识别反馈与编辑器字号修正

- 自动字幕识别的任务状态现在在 HTTP 请求线程中先初始化，再启动后台识别线程，避免前端轮询抢先读到旧的空闲状态，导致“已提交”状态被覆盖。
- 任务日志在启动时立即写入“请求已接收”，识别流程补充项目名、音源和准备阶段信息；后续 faster-whisper 子进程输出继续实时写入统一任务日志。
- React 视频编辑器任务状态轮询间隔从 1 秒缩短到 500 毫秒。
- 任务日志区域始终显示：运行时显示等待输出提示，空闲时显示说明；日志区域最大高度增加并支持滚动和长行换行。
- 视频剪辑页面内所有原生编辑器字号整体增加 5px，提升项目选择、按钮、字幕、时间轴、任务状态和日志的可读性。
- 本轮已提交代码，但尚未由用户在 Windows 实机复测；需要重点验证自动字幕识别能否看到阶段和日志、识别完成后字幕列表是否自动刷新。

### 桌面端任务反馈与全工具字号统一

- React 视频剪辑启动任务时，先在界面本地立即建立可见的运行状态和提交日志，不再等待后端第一次轮询后才出现反馈。
- 任务提交失败时，错误信息同时显示在状态区和日志区；后端尚未返回日志时显示明确的等待/连接提示，而不是误导性的“暂无任务日志”。
- 自动字幕识别成功提交后，状态区显示服务已接受请求；后续继续由任务状态 API 提供真实阶段和子进程输出。
- 主工作台、左侧导航、首页状态和页脚字号统一增加 5px。
- 视频拼接、GIF 制作、录音转写及旧版剪辑 iframe 在桌面模式加载后注入桌面专用字体样式，常用文本、表单、按钮及标题字号增加 5px；普通浏览器模式不受影响。
- 本轮为代码修改，尚待 Windows 本机验证不同工具页的字号和自动字幕日志显示。


### Electron renderer 本地 API 跨域预检修复

- React renderer 通过动态端口访问 `http://127.0.0.1:<port>`；Electron 加载本地构建文件时页面来源为 `file://`。
- renderer 的 JSON `POST` 请求会先触发浏览器 CORS `OPTIONS` 预检。Python `BaseHTTPRequestHandler` 原先只处理 GET/POST，未实现 OPTIONS，导致请求在到达 `/api/gensrt` 等业务路由前被浏览器拦截，并在界面显示 `Failed to fetch`。
- 为本地 API 增加 OPTIONS 预检响应，明确允许 GET/POST/OPTIONS、Content-Type 请求头及 localhost 私有网络访问；实际业务请求仍由原有 GET/POST 路由处理。
- 本次修改针对请求传输层，不改变字幕识别、任务调度或媒体处理逻辑。需要在 Windows 本机重启桌面端后验证自动字幕识别及其他 JSON POST 操作。

### 左侧导航字号回调

- 左侧导航菜单此前随桌面全局字号调整额外放大 5px，视觉上明显大于工作区右侧属性面板及编辑器控件。
- 将导航菜单项和分组标签统一调整为 14px，与工作区常用控件字号保持一致；不影响首页正文、工具页面和右侧属性面板字号。

### 工作台字号回调

- 撤销主工作台首页及状态面板此前额外增加的 5px 字号覆盖，恢复各组件原有字号，避免工作台正文、卡片说明和状态信息明显大于其他工具页面。
- 左侧导航菜单项与分组标题仍保持 14px；本次不调整导航字号，也不改变视频编辑器及其他工具页面的字号。


### 图片覆盖帧范围选择

- React 剪辑器图片/GIF 覆盖的起止帧选择不再依赖手动输入：可在视频预览中定位到目标画面，分别将当前播放位置设为覆盖起始帧或结束帧。
- 仍保留数字输入框用于精确微调，并按视频总帧数限制输入范围；选择帧时若起止顺序不合法，会自动调整另一端以保持有效范围。
- 帧选择控件在上传图片前也可见；未选择视频或视频信息未就绪时禁用“取当前画面”。添加覆盖仍要求先上传素材。

### 图片覆盖选择后直接添加

- 图片/GIF 覆盖支持选择本地图片后直接点击“添加覆盖”，无需先单独点击“上传”；添加操作会先上传素材，再创建覆盖时间轴片段。
- 已上传但尚未添加的素材仍可直接添加；上传失败时保留错误提示，不创建时间轴片段。
- GIF 覆盖仍按素材时长和当前帧率计算结束帧，并保留原有帧范围校验。


### 缩放参数设置

- React 视频剪辑器增加独立缩放设置区，可调整缩放倍率、推近帧数、放大停留帧数和拉远帧数。
- 参数通过本地 `POST /api/zoom-settings` 校验并写入根目录 `config.json`，与现有 `scripts/oneclick.mjs` 的配置读取保持一致；不引入额外配置文件。
- `GET /api/state` 返回当前缩放参数，项目加载时自动回显；修改后需点击保存，后续 Remotion 渲染使用新值。
- 当前参数为全局桌面配置而非逐项目配置；缩放点坐标仍按项目单独保存。

- 一键成片流程已调整：先调用 Remotion 根据当前项目缩放点和全局缩放参数重新生成底片，再执行字幕、删除片段、图片覆盖和音轨合成；不再直接复用可能过期的底片，因此一键成片与完整重渲采用相同缩放参数。


### 图片覆盖编辑能力补齐

- 图片覆盖时间轴片段由点击即删除改为点击选中并进入编辑状态。
- 选中后自动回填素材、起始帧和结束帧，并将视频定位到覆盖起始帧；支持修改显示范围、替换图片/GIF、保存修改、删除覆盖或取消编辑。
- 编辑与新增共用原有 `/api/overlays` 保存接口，数据格式及渲染端保持不变；项目切换时清空临时编辑状态。


### React 视频拼接页面迁移

- 新增 React 原生拼接工作区 `desktop/renderer/src/ConcatTool.tsx)，Electron 桌面端“视频拼接”入口不再加载 `/concat` iframe。
- 页面通过既有 `GET /api/concat/list` 读取视频素材及分类、缩略图、分辨率、时长、大小和音轨信息；素材选择、分类筛选、刷新和序列清空由 React 状态管理。
- 拼接序列支持上移/下移及拖放排序，每段素材可单独选择完整显示、裁剪填满、模糊背景、智能去黑边等六种画面适配方式。
- 迁移原有转场类型和时长、画布尺寸、帧率、默认适配、输出文件名、自动剪黑边、逐段音量统一等配置。
- 迁移封面图片上传与预览、封面时长和适配设置，继续使用 `POST /api/upload-image`。
- 开始/停止拼接、进度与日志轮询、完成结果播放及跳转剪辑均复用原有 `/api/concat/run`、`/api/concat/cancel`、`/api/concat/task` 和 `/api/concat/stream`，底层 `scripts/concat_videos.py` 不变。
- 浏览器旧版 `/concat` 页面及接口保持不变；本次仅将 Electron 桌面端入口切换到 React 页面。
- 本次为代码迁移，尚未在 Windows 本机执行 TypeScript 检查、构建或拼接回归。需验证素材扫描、拖动排序、封面上传、各项参数和任务完成/取消。


### React GIF 制作与录音页面迁移

- 新增 `desktop/renderer/src/GifMaker.tsx`，Electron 的 GIF 制作入口改为 React 原生页面。
- GIF 页面复用既有 `/api/gif/list`、`/api/gif/image`、`/api/gif/upload`、`/api/gif/delete`、`/api/gif/run`、`/api/gif/cancel`、`/api/gif/task` 和 `/api/gif/gif`。
- 保留图片批量上传、拖入图片、剪贴板截图、素材删除与选择、播放序列拖动/调整顺序、18 种转场、过渡时长、单帧停留、循环次数、尺寸、帧率、背景色、输出名、任务进度/日志、预览和下载。
- 新增 `desktop/renderer/src/AudioRecorder.tsx`，Electron 的录音/音频库入口改为 React 原生页面。
- 录音页面使用浏览器 MediaRecorder 和 Web Audio API 获取本机麦克风、显示实时音量波形、计时、保存或取消录音；音频文件上传、列表、试听、删除均复用现有 `/api/audio/*` 接口。
- Electron 主进程仅向打包后的本地 `file://` renderer 授予 media 权限，以支持麦克风录音；其他权限仍不放行。录音仍受系统麦克风隐私设置和设备状态约束。
- `desktop/renderer/src/App.tsx` 已将 GIF、录音入口切换到 React 组件，不再使用旧 HTML iframe；浏览器旧版 `/gif` 和 `/record` 页面及 Python 处理逻辑保持不变。
- 本次尚未在 Windows 本机验证麦克风授权、录音保存、拖拽/剪贴板上传和 GIF 实际生成；需在桌面端进行回归。

### Electron 开发模式麦克风权限修复

- 录音页面的 `getUserMedia({ audio: true })` 通过 Chromium media 权限检查；此前主进程只允许 `file://` 来源，打包后的 renderer 可用，但开发模式下通过 `ZEROFOCUS_RENDERER_URL` 加载的 Vite `http://localhost` 来源会被拒绝。
- 主进程现在只对主窗口 renderer 授予音频采集权限：打包模式允许本地 `file://`，开发模式只允许与 `ZEROFOCUS_RENDERER_URL` 完全同源的页面。
- 权限请求和权限检查使用同一白名单规则，并拒绝其他窗口、子框架及非音频媒体请求；不放宽到任意 localhost 或外部网站。
- Windows 系统麦克风隐私权限、设备禁用或被独占等系统层问题仍需用户在系统设置中处理；本次修复解决的是 Electron 开发模式来源未被授权的问题。
- 重启 Electron 后验证录音。如果仍失败，需查看 `getUserMedia` 的具体异常名称，并检查 Windows“麦克风隐私设置”是否允许桌面应用访问麦克风。

### React Promotion 视频工坊迁移

- 新增 `desktop/renderer/src/PromoStudio.tsx`，桌面端新增独立「配音字幕成片」导航入口，不再要求用户通过旧版工作台进入 Promotion 工坊。
- 复用既有 `/api/promo/*` 与 `/api/task`：项目列表/创建/读取/保存/删除素材、素材二进制上传、网页来源抓取、AI 配置状态、文案生成与保存、静音预览、参考音频库、音色提取和最终成片。
- React 页面提供项目切换、批量素材上传、素材顺序调整/移除、项目描述、9:16/16:9 输出比例、文案逐段编辑、静音预览播放/下载、参考音频试听、音色授权确认、最终视频/SRT/配音下载，以及任务阶段和日志展示。
- 视频/图片素材仍通过本机 Python 服务接收并在本机处理；AI 文案流程沿用既有后端数据边界，只发送文字描述与素材文件信息，不上传原始媒体内容。
- 本轮未重写 Promotion 后端、语音模型或视频合成管线；浏览器旧版 `console/maker.html` 及其接口保持不变。
- 桌面 React 页面暂不迁移旧版项目删除入口；项目删除仍可通过旧版工作台完成，避免在未补齐删除确认/清理验证前提供高风险操作。
- 尚未执行 Windows 本机 TypeScript 检查、构建和完整任务回归。重点验证项目创建/切换、批量上传、素材排序保存、AI/模板文案、静音预览、参考音色授权与提取、最终视频和下载链接。


### Promotion Studio：场景脚本与 AI 分镜扩展

- 桌面端步骤 2 从“文案与 Promotion 预览”调整为“场景脚本”，以分镜卡片作为主要编辑单元。
- 初始分镜仍由既有 /api/promo/script 生成，保留开场、每个上传素材对应的分镜和结尾；每张卡片可编辑标题、镜头设计、场景画面说明及旁白。
- 分镜卡片根据其 assetId / sceneId 显示本机素材预览。AI 仅接收项目文字说明、素材文件名/类型/时长和用户输入的分镜提示词，不读取视频帧或图片像素，不得将文件名推断为已识别的画面。
- 新增 POST /api/promo/scene/add：用户选择一个已上传素材并输入提示词，DeepSeek 生成一条镜头设计、场景说明和旁白；新分镜引用所选素材作为画面来源，可继续编辑或删除。
- project.json 的 script 行扩展可选字段 assetId、shot、visual；额外分镜使用独立 sceneId，允许多个分镜引用同一素材。
- /api/promo/script/save 校验保留开场、结尾和全部基础素材分镜，并校验额外分镜引用有效素材；保存后使静音预览、最终成片和音色特征失效，需重新生成。
- promo_build_scenes 按脚本行顺序生成 Remotion scenes，支持同一素材被多个分镜重复引用；配音脚本仍按 sceneId 对齐，静音预览与最终画面沿用既有 Remotion 和本地 TTS 管线。
- 当前新增分镜仅能复用项目内已上传的素材作为画面来源；提示词生成的是镜头规划与文字描述，不会凭空生成新图片/视频，也不会自动剪出素材中的指定时间片段。要实现真正的 AI 场景画面生成或素材内片段定位，需要后续增加独立媒体生成/时间段编辑能力。


### Promotion Remotion 动态端口修复

- Promotion 的 Remotion props 中素材 src 由 Python 服务端生成。桌面端服务端口由 Electron 通过 ZEROFOCUS_PORT 动态分配，因此 PROMO_ORIGIN 必须从该环境变量构造，不能固定写死 127.0.0.1:3001。
- server.py 当前使用 `http://127.0.0.1:{ZEROFOCUS_PORT}` 作为 Remotion 素材读取地址；独立浏览器旧模式未设置变量时默认回退 3001。
- 这确保 Electron 下 Remotion Chromium 能访问 /api/promo/asset，避免端口错误导致素材请求 ERR_CONNECTION_REFUSED 及后续渲染进程 EPIPE。
