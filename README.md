# ZeroFocus · 零镜

> **零成本替代商业付费录屏剪辑软件的本地视频后期工具。** 录制用免费的 OBS，后期用零镜——自动生成「点哪推近、停一下、再拉远」的平滑缩放 + 黑底白字字幕。全程本地运行，免费、无水印、不依赖独立显卡。

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/lvyafei2026-coder/ZeroFocus/blob/main/LICENSE) [![Platform: Windows](https://img.shields.io/badge/Platform-Windows-blue.svg)](https://github.com/lvyafei2026-coder/ZeroFocus) [![Free & Open Source](https://img.shields.io/badge/Price-%E5%AE%8C%E5%85%A8%E5%85%8D%E8%B4%B9-green.svg)](https://github.com/lvyafei2026-coder/ZeroFocus) [![GitHub stars](https://img.shields.io/github/stars/lvyafei2026-coder/ZeroFocus?style=social)](https://github.com/lvyafei2026-coder/ZeroFocus) [![Download v1.0.0](https://img.shields.io/github/v/release/lvyafei2026-coder/ZeroFocus?label=Download&color=blueviolet)](https://github.com/lvyafei2026-coder/ZeroFocus/releases/latest) [![产品页](https://img.shields.io/badge/%E4%BA%A7%E5%93%81%E9%A1%B5-ZeroFocus-6366f1)](https://lvyafei2026-coder.github.io/ZeroFocus/)

> 📦 **GitHub 仓库**：[lvyafei2026-coder/ZeroFocus](https://github.com/lvyafei2026-coder/ZeroFocus) · **产品页**：[lvyafei2026-coder.github.io/ZeroFocus](https://lvyafei2026-coder.github.io/ZeroFocus/) · **最新版本**：[v1.0.0](https://github.com/lvyafei2026-coder/ZeroFocus/releases/tag/v1.0.0) — 欢迎 ⭐ Star、提 Issue 与 PR。

![主操作台界面](docs/screenshots/01-editor.png)

一个面向 Windows 的**本地视频后期工具**：自动字幕识别、点击缩放、删帧、图片/GIF 覆盖、音频替换、视频拼接、GIF 生成、桌面提词条，全部在一个中文网页操作台里完成。所有数据留在你自己的电脑上，不上传云端。

---

## ✨ 功能清单

| 功能 | 说明 |
|---|---|
| 🎙 **自动字幕识别** | 离线语音识别（faster-whisper），自动生成黑底白字字幕稿；可手动改文字、起止帧，支持在当前行后插入并按帧排序 |
| 🔍 **点击缩放（AutoZoom）** | 在画面上点一下即可在该帧打点并推近到点击位置，弹簧曲线推近/保持/拉远，实现同类商业软件的自动推近运镜 |
| ✂️ **删除无用帧** | 在时间轴拖拽框选区间，画面与声音一起剪掉，后续字幕自动前移 |
| 🖼️ **图片 / GIF 覆盖** | 上传 png/jpg/bmp/webp 及 **gif 动图**，在指定时段覆盖；gif 自动识别时长、播一次即停、结束帧随起点自动计算；灰色 20% 半透明遮罩背景 |
| 🎧 **录音 / 音频替换** | 浏览器麦克风录音或上传音频，选中后**替换视频原声**（短则补静音、长则裁齐，删帧同步裁剪）；字幕识别也可按该音频进行 |
| 🧩 **视频拼接** | 多段视频排序拼接，多种过渡与画布适配，自动剪黑边、逐段音量统一、可选封面图 |
| 🎞️ **GIF 生成** | 多张图片轮播成 GIF，18 种切换方式，可调停留/过渡/尺寸/帧率/背景色 |
| 🎤 **桌面提词条** | 底部悬浮播放器式提词条，随操作台自动启动，支持倍速/字号/跳转/编辑稿 |
| ⚡ **一键成片** | 自动识别字幕 + 直接出片；改字幕/删帧/覆盖走「快速出片」，加缩放点走「含缩放重渲」 |
| 📁 **自动扫描录屏** | 每 5 秒扫描视频目录，发现新录屏自动提示，编辑数据按项目隔离保存 |

---

## 🛠️ 技术框架

| 层次 | 技术 | 用途 |
|---|---|---|
| 渲染引擎 | **Remotion 4.0** + React 19 + TypeScript 5.8 | 逐帧程序化渲染视频（AutoZoom 弹簧动画、字幕组件） |
| 语音识别 | **faster-whisper 1.2.1**（CTranslate2）+ `av` | 离线转写、自动断句（首次自动下载 small 模型） |
| 音视频处理 | **ffmpeg / ffprobe** | 字幕烧录（ASS/libass）、删帧、覆盖、缩放裁切、音量均衡、GIF 调色板量化、音轨合成 |
| 后端服务 | **Python 3.12 标准库 `http.server`**（ThreadingHTTPServer） | 本地 API：素材扫描、任务轮询、上传下载、进程调度 |
| 前端界面 | 原生 HTML + CSS + JavaScript（无构建步骤） | 主操作台、拼接、GIF、录音四个页面 |
| 录音 | 浏览器 `MediaRecorder`（WebM/Opus） | 本机麦克风录音 |
| 提词条 | Python `tkinter` | 桌面悬浮窗（无边框、置顶、吸底、圆角透明） |
| 编排脚本 | Node.js 22 + Python | 一键成片流程编排、参数探测、分段渲染 |
| 打包分发 | 免安装 Python + `pip --target` + curl 下载 | 绿色安装，不写注册表、不装系统服务 |

> 路径解析统一收口在 `paths.py`：ffmpeg、视频目录、模型缓存、浏览器、Node 均自动探测，不依赖硬编码盘符或用户名。**所有用户数据（视频/图片/音频/编辑数据/提词条/缓存）集中在项目根的 `user_data/`，与程序代码完全分离**——拷贝迁移时只需带上这一个目录。

---

## 🖼️ 界面截图

**主操作台** — 视频预览 / 字幕编辑 / 变化总览轴 / 出片

![主操作台](docs/screenshots/01-editor.png)

**视频拼接** — 素材库、序列排序、过渡与画布、自动处理、封面

![视频拼接](docs/screenshots/02-concat.png)

**GIF 生成** — 图片轮播、18 种切换方式、画布参数

![GIF生成](docs/screenshots/03-gif.png)

**录音 / 音频库** — 麦克风录音、上传音频、试听管理

![录音](docs/screenshots/04-record.png)

**画面适配三种基础模式对比**（完整显示 / 裁剪填满 / 模糊背景）

![画面适配三模式对比](docs/screenshots/07-fit-basic.png)

**画面适配四种模式对比**（完整显示 / 裁剪填满 / 模糊背景 / 自动去黑边）

![画面适配对比](docs/screenshots/05-fit-modes.png)

**覆盖效果对比**（完整显示 / 裁剪填满 / 去黑边+填满）

![覆盖效果对比](docs/screenshots/06-overlay-compare.png)

---

## 🎥 零成本方案：OBS 录制 + 本工作台

本工具只负责**后期**（字幕、缩放、剪辑、成片），**录制**交给 [OBS Studio](https://obsproject.com/)（免费开源）。市面上提供类似「自动缩放运镜 + 自动字幕」能力的商业软件有 **Focusee、Screen Studio、Camtasia、Descript** 等多款，普遍采用订阅或买断制；两者组合可覆盖同一条工作流：全程 0 元、无水印、无订阅，数据全部留在本地。

| | 商业付费软件（Focusee / Screen Studio / Camtasia 等） | OBS + 本工作台 |
|---|---|---|
| 录制 | 软件自带 | OBS Studio（免费开源） |
| 自动字幕 | 按月计费 / 额度 | 本地 faster-whisper，无限量 |
| 点击缩放运镜 | 付费功能 | 本工作台画面打点，无限次 |
| 水印 | 免费版带水印 | 无水印 |
| 费用 | 订阅制 | **0 元** |
| 数据 | 部分上传云端 | 全部留在本机 |

> OBS 和本工作台是两个**独立软件**，各自安装、互不依赖：OBS 只负责把画面录干净，工作台只负责把画面做漂亮。

### 安装 OBS Studio

1. 打开官网 **https://obsproject.com/** → **Download** → Windows（64 位），下载后一路「下一步」安装即可，安装包约 140 MB。
2. 系统要求：Windows 10/11 64 位、4 GB 内存（推荐 8 GB）、DirectX 11 兼容显卡。
3. ⚠️ **认准官网**：搜索结果里的 `obs-project.com`、`projectobs.org` 等是仿冒站，只从 `obsproject.com` 下载。
4. 装完先不用做字幕/特效——那些全交给工作台。OBS 第一次启动的「自动配置向导」选「针对录制优化」即可。

### OBS 推荐录制设置（配合本工作台）

在 OBS「设置 → 输出 / 视频」里按下面配，录出来的文件能被工作台直接识别：

| 设置项 | 推荐值 | 为什么 |
|---|---|---|
| 录制格式 | **MP4**（`设置→输出→录制格式`） | **工作台只扫描 `.mp4` 原片**，用 MKV/MOV 会找不到 |
| 画布分辨率 / 输出分辨率 | 一致，如 1920×1080（横屏）或 1080×1920（竖屏） | 两者不一致会产生黑边或缩放模糊 |
| 帧率 | **30 fps** | 工作台的缩放推近/保持/拉远帧数按 30 fps 调参 |
| 编码器 | 有 N 卡选 NVENC、Intel 选 QuickSync，都没有用 x264 | 硬件编码占用低，录屏不卡 |
| 码率 | 1080p 约 6000–10000 Kbps | 太低的码率会让字幕小字糊掉 |
| 关键帧间隔 | 默认即可（工具会自行处理） | 超过 45 秒的视频，出片时会自动转码加密关键帧，抽帧快 5–10 倍 |

> 字体模糊多半是分辨率/缩放不匹配造成的：保持画布=输出分辨率、按原尺寸采集，别让 OBS 二次缩放。

### 两个录制场景（推荐都建好）

| 场景 | 采集源 | 用途 |
|---|---|---|
| **场景 A：显示器捕获** | 显示器捕获（录全屏） | 展示整个桌面；注意底部提词条要录前关掉 |
| **场景 B：窗口捕获** | 窗口捕获（只选要展示的应用窗口） | 只录应用窗口，提词条贴在最底部天然不在捕获范围，**最省事** |

小技巧：录制前先在 OBS 里对着预览确认画面干净——没有提词条、没有无关弹窗、没有微信消息。

### 录完怎么用

1. OBS 的「录制」输出目录直接设为项目的 `user_data\videos\`（或在 OBS「设置→输出→录制路径」里填这个目录）。
2. 录完停止，工作台每 5 秒自动扫描到新录屏并提示。
3. 打开 `http://localhost:3001`，选中该视频 → 点「⚡ 一键成片」，字幕和运镜自动生成。
4. 想替换旁白、改字幕、删帧、加图片/GIF 覆盖，都在工作台里点几下完成，见下方「使用指南」。

---

## 🚀 快速开始

### 环境要求

- **Windows 10/11**（64 位）
- 无需预装 Python / Node / ffmpeg —— 安装脚本会自动下载免安装版本到项目目录
- 录制视频需要另装 **OBS Studio**（免费独立软件，安装与配置见上方「零成本方案」章节）；只编辑已有视频则可跳过

### 安装

1. 下载或 clone 本仓库到本地：到 [Releases 页面](https://github.com/lvyafei2026-coder/ZeroFocus/releases/latest) 下载源码压缩包解压，或 `git clone https://github.com/lvyafei2026-coder/ZeroFocus.git`
2. 双击 **`安装.bat`**，按提示联网下载并配置依赖：
   - 免安装 Python 3.12（约 11 MB）
   - ffmpeg / ffprobe（约 120 MB）
   - Python 依赖 faster-whisper、av（约 200 MB）
   - Node.js 22（仅当系统未安装时下载）
   - 全程中文提示，可重复运行（已安装的会跳过），日志见 `install.log`
3. 双击 **`启动操作台.bat`**，浏览器自动打开 `http://localhost:3001`

> **不要**在 IDE / WorkBuddy 的终端里启动服务：IDE 结束进程会导致页面空白，且其沙箱可能拦截渲染所需的系统探测程序。请用bat脚本启动。

| 脚本 | 作用 |
|---|---|
| `安装.bat` | 一键安装全部依赖（可重复运行） |
| `启动操作台.bat` | 启动服务（无黑窗口），已在运行则只打开页面 |
| `停止操作台.bat` | 按端口找到进程并结束 |
| `下载字幕模型.bat` | **可选**：联网好时预下载字幕模型（约 500 MB），之后识别字幕完全离线 |

服务日志追加在 `out\server.log`；启动报错看这里。

**安装常见问题（Win10）**

- 报 `'cho' 不是内部或外部命令` 或 `'psl' 不是内部或外部命令`：旧版 Win10 的 cmd 解析 UTF-8 批处理会吞字符，已在 v1.0.1 修复（`安装.bat` 改回 GBK 编码）。请确认用的是最新版脚本；若仍报错，直接右键 `install.ps1` →「使用 PowerShell 运行」。
- 报 `未找到 PowerShell`：极少数精简版系统删掉了 PowerShell，请到「控制面板 → 程序 → 启用或关闭 Windows 功能」勾选 **Windows PowerShell 2.0**（或安装 PowerShell 7）后重试。
- 下载中断：直接重新双击 `安装.bat` 即可断点续传，日志见 `install.log`。

### 用户数据目录（user_data/）

所有你的数据都集中在项目根的 `user_data\`，程序代码不会写进去。升级、备份、换电脑时只需单独处理这个目录：

| 子目录 | 内容 |
|---|---|
| `user_data\videos\` | 原片 / 底片 / 成片 / 字幕稿，以及拼接、GIF 的输出 |
| `user_data\images\` | 覆盖图片 + 拼接封面图 |
| `user_data\gif\` | GIF 生成器的素材图片 |
| `user_data\audio\` | 录音 / 上传的音频片段 |
| `user_data\edits\` | 按视频隔离的编辑数据（缩放点 / 删帧 / 覆盖 / 音频选择） |
| `user_data\prompter\` | 提词条稿子、配置、单实例锁 |
| `user_data\cache\` | 缩略图、任务 spec、AI 模型缓存（可安全删除后重建） |

> 升级兼容：如果 `user_data\videos\` 为空，而旧版的系统「视频」文件夹里已有工程文件，程序会自动回退读取旧目录，不会让你之前的视频消失。想彻底统一，把旧文件拷进 `user_data\videos\` 即可。

### 路径自动探测

| 资源 | 查找顺序 |
|---|---|
| ffmpeg / ffprobe | 项目 `bin\` → 系统 PATH → `config.json` 显式指定 |
| 视频目录 | `config.json` 的 `recordDir` → 项目 `user_data\videos\`（兼容回退旧目录） |
| AI 模型缓存 | 项目 `user_data\cache\hf\`（首次识别字幕时自动下载 small 模型约 500 MB，之后离线可用） |
| 模型下载源 | 自动探测：官方 `huggingface.co` → 国内镜像 `hf-mirror.com`；也可在 `config.json` 用 `hfEndpoint` 指定首选源 |
| 浏览器 | 自动探测 Chrome / Edge，或 `config.json` 的 `browser` |
| Node | 系统 PATH → 安装脚本下载的 `runtime\node\` |

如需自定义，编辑 `config.json` 对应字段填绝对路径即可（留空 = 自动探测）。

> **字幕模型下载失败（502 / 连接超时）怎么办？** 程序会自动探测可用源并在多个源之间切换，一般无需干预。若仍失败，先双击 `下载字幕模型.bat` 在联网时预下载；模型一旦缓存完整，识别字幕就完全离线，不再依赖任何镜像站。也可用 `config.json` 的 `hfEndpoint` 强制指定一个可访问的源。

---

## 📖 使用指南

### 一键成片

1. 用 OBS 录制**干净画面**（提词条用「窗口捕获」排除，或录制时关掉）
2. 操作台每 5 秒扫描视频目录，发现新录屏会提示；选中该视频
3. 点「⚡ 一键成片」= 自动识别字幕 + 直接出片（约 1–2 分钟）
4. 输出为同目录下的 `<原名>-成片.mp4`

### 编辑与出片

- **看画面**：左侧播放器拖进度、播放暂停；下方「变化总览」轴用不同颜色标出缩放点/覆盖/删除段/字幕，点轴可跳转
- **打缩放点**：在画面上点一下 = 在该帧打点并推近；点轴上的橙色三角 = 删除该点
- **改字幕**：右侧字幕列表直接改文字/起止帧，改完点「保存字幕」；无字幕稿时点「🎙 自动识别字幕」
- **删除无用帧**：在「删除」轨按住鼠标拖一段 = 删除该区间（画面+声音一起剪，字幕自动前移）；点红色块 = 删除该段
- **图片/GIF 覆盖**：上传后在「覆盖」轨时段生效，灰色半透明遮罩背景，声音与字幕照常
- **声音来源**：「出片」卡片顶部下拉默认「原声（视频原音）」；在录音页录好旁白后选中它即可替换

出片分两种：

| 改动内容 | 操作 | 耗时 |
|---|---|---|
| 新视频 / 改字幕 / 删帧 / 图片覆盖 | 点「⚡ 一键成片」或「🔥 快速出片」 | 约 1 分钟 |
| 新增或改动缩放点 | 点「🔄 含缩放重渲」 | 10–20 分钟 |

> 字幕是烧进画面的，改字不用重渲画面：底片（带缩放、无字幕）+ 字幕文件分离，改完字幕走「快速出片」即可。

### 视频拼接

右上角「🧩 视频拼接」→ `/concat`：

1. 左侧素材库点选视频，按顺序进右侧序列；可拖动排序、删除
2. 过渡：默认「淡化」，另有黑场/白场/像素溶解/平滑左推/圆展开/硬切；时长 0.2–2 秒
3. 画布：默认跟随多数片段方向；比例不同时等比缩放居中补黑边，不拉伸
4. 每段可单独选画面适配：**完整显示 / 裁剪填满 / 模糊背景 / 去黑边 / 去黑边+裁剪填满 / 去黑边+模糊背景**
5. 自动处理（默认开）：**自动剪黑边**（cropdetect 采样，差异 < 3% 跳过）、**逐段音量统一**（线性增益拉到 −18 dB + 防削顶）
6. 可选封面图（png/jpg），设时长与适配；加封面后 1 段视频也能出片
7. 输出默认 `user_data\videos\拼接-年月日-时分秒.mp4`

> 横屏录屏放进竖屏画布最多占 720×405（全高 32%），黑边是几何决定的；想要更大画面可选「裁剪填满」或改用横屏画布。

### GIF 生成

右上角「🎞 GIF生成」→ `/gif`：上传/粘贴多张图片 → 点选进序列排序 → 选切换方式（18 种）、停留/过渡时长、循环次数、尺寸/帧率/背景色 → 点「生成 GIF」。宽度建议 400–800。

### 录音 / 音频替换

右上角「🎧 录音」→ `/record`：点红钮录音并保存（需允许麦克风权限），或上传 mp3/wav/m4a/webm。回操作台在「声音来源」选中该音频 → 出片时替换原声，字幕识别也按它进行；选「原声（视频原音）」即恢复无损复制。

### 桌面提词条

启动操作台时自动浮出底部提词条：

- 左边圆钮或 `空格` 播放/暂停；滚轮 / `↑↓` 逐行；右侧 `0.4×` 循环切速
- `A+ / A−` 调字号；`✎` 改稿（一行一句）；`▾` 收起；`✕` 退出
- 稿子存 `user_data\prompter\prompter.txt`，改完 1 秒内自动刷新；关掉后可在操作台右上角「🎙 提词条」叫回
- 别把提词录进画面：用 OBS「窗口捕获」只选应用窗口，或录制前关掉提词条

---

## ⚙️ 配置（`config.json`）

| 参数 | 默认 | 说明 |
|---|---|---|
| `recordDir` | `""` | 自动找最新录屏的目录（留空 = `user_data\videos\`，兼容回退旧目录） |
| `python` / `ffmpeg` / `ffprobe` / `browser` / `node` | `""` | 显式指定可执行文件绝对路径，留空自动探测 |
| `scale` | `1.75` | 放大倍率（同类软件常用 1.6–2.0） |
| `zoomIn` / `hold` / `zoomOut` | `14 / 30 / 20` | 推近/保持/拉远帧数，30fps 下 14 帧 ≈ 0.47 秒 |
| `maxChars` | `18` | 一行字幕最多字数，超长自动断句 |
| `fontSize` | `44` | 字幕字号 |
| `subtitles` / `zoom` | `true` | 是否启用字幕 / 缩放 |
| `concurrency` | `3` | 渲染并发数 |
| `segmentFrames` | `600` | 分段渲染每段帧数（中断重跑会接着做） |
| `outputScale` | `1` | `1`=原分辨率，`0.6667`=720p（渲染时间省一半） |
| `crop` | `null` | 若 OBS 只录了屏幕一部分，填 `{x,y,w,h}` 校准点击坐标 |

---

## 📁 目录结构

```
ZeroFocus/                    # GitHub 仓库名；本地文件夹名可任意（代码用相对路径，不依赖名字）
├─ 安装.bat / install.ps1     # 一键安装依赖（安装.ps1 为旧名兼容保留）
├─ 启动操作台.bat             # 启动本地服务
├─ 停止操作台.bat             # 停止服务
├─ config.json                # 全部可调参数
├─ paths.py                   # 统一路径解析层
├─ console/                   # 操作台前端 + 后端
│  ├─ server.py               # 本地 HTTP 服务与任务调度
│  ├─ index.html              # 主操作台页面
│  ├─ concat.html             # 视频拼接页面
│  ├─ gif.html                # GIF 生成页面
│  └─ record.html             # 录音页面
├─ scripts/
│  ├─ oneclick.mjs            # 一键成片编排（探测→字幕→缩放→分段渲染）
│  ├─ burn_subtitles.py       # 烧录合成：字幕 + 删帧 + 覆盖 + 音轨
│  ├─ concat_videos.py        # 视频拼接（filter_complex 一次编码）
│  ├─ make_gif.py             # GIF 生成（xfade + 调色板量化）
│  └─ probe.py                # 读取视频宽高/帧率/时长
├─ src/                       # Remotion 组件（AutoZoom / Subtitle / Root）
├─ gen_subtitles.py           # 离线语音识别 + 自动断句
├─ prompter.py                # 桌面悬浮提词条
├─ user_data/                 # ★ 所有用户数据（与代码分离，备份只需拷这个目录）
│  ├─ videos/                 #   原片/底片/成片/字幕稿 + 拼接/GIF 输出
│  ├─ images/                 #   覆盖图片 + 拼接封面
│  ├─ gif/                    #   GIF 素材图片
│  ├─ audio/                  #   录音/上传音频
│  ├─ edits/                  #   按视频隔离的编辑数据 <视频名>-*.json
│  ├─ prompter/               #   提词条稿子/配置/锁
│  └─ cache/                  #   缩略图/任务 spec/AI 模型（可再生）
├─ docs/screenshots/          # 本文档的界面截图
└─ out/                       # 纯运行产物（服务/渲染日志、烧录中间文件、分段）
```

---

## 🔧 命令行出片（进阶）

```bat
node scripts\oneclick.mjs "录屏.mp4"             :: 完整流程：识别字幕 + 缩放打点渲染
node scripts\oneclick.mjs "录屏.mp4" --no-zoom   :: 只自动识别字幕，画面不缩放
node scripts\oneclick.mjs "录屏.mp4" --no-sub    :: 跳过语音识别，只渲染缩放
node scripts\oneclick.mjs "录屏.mp4" --base      :: 只渲染无字幕底片
python gen_subtitles.py "录屏.mp4" --out user_data\cache\subtitles.json
```

> 字幕识别音源可用 `EDITOR_AUDIO_FILE` 环境变量指定外部音频。

---

## ❓ 常见问题

- **为什么不在 OBS 里直接做？** OBS 是实时录制工具，字幕只能录制瞬间烧进画面，自动缩放插件也不稳定。本工具采用「录完再后期生成」路线（与多数商业录屏剪辑软件一致），OBS 只管录干净画面、本工作台管后期，两者组合 0 成本覆盖同类付费软件的工作流（详见「零成本方案」章节）。
- **OBS 怎么装、怎么配？** 见「🎥 零成本方案：OBS 录制 + 本工作台」——认准官网 `obsproject.com`，录制格式务必选 MP4。
- **页面空白 / 视频加载不出来？** 多半是服务被 IDE 连带结束了，请用 `启动操作台.bat` 重新启动。
- **渲染报进程探测失败？** 说明服务是在受限终端里启动的，改用 `启动操作台.bat`。
- **字幕识别报 `metadata_errors`？** 代码里已对 av 19.x 做兼容补丁，正常不会出现。
- **字幕识别报 `HfHubHTTPError 502` / 模型下载失败？** 镜像站临时故障。程序会自动探测官方源与镜像并切换重试；若仍失败，双击 `下载字幕模型.bat` 联网预下载一次即可，之后永久离线可用。也可在 `config.json` 用 `hfEndpoint` 指定可访问的源。
- **录屏是静音的？** 字幕会是 0 条，画面照常输出。
- **OBS 只录了窗口？** 在 `config.json` 配 `crop` 校准缩放点击坐标，或改用全屏录制。

---

## 📄 授权

本项目基于 [MIT License](LICENSE) 开源，可自由使用、修改、分发（含商业用途），只需保留版权声明。
