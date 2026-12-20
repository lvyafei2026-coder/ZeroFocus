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

1. 在现有重构分支增加 Electron 主进程和 Preload。
2. Electron 启动时检查/启动 Python 服务，服务就绪后创建窗口。
3. 窗口关闭时清理由本次 Electron 实例启动的服务进程；不能误杀用户已有的独立服务。
4. 第一阶段允许 Electron 窗口暂时加载现有本地页面，以复用已有 API 和页面功能。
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
- 尚未创建 Electron 工程、尚未迁移 React UI、尚未打包或进行 Windows 实机验证。
