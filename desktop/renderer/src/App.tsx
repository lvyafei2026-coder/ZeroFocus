import { useCallback, useEffect, useState } from "react";
import VideoEditor from "./VideoEditor";
import ConcatTool from "./ConcatTool";
import GifMaker from "./GifMaker";
import AudioRecorder from "./AudioRecorder";
import PromoStudio from "./PromoStudio";
import DubStudio from "./DubStudio";
import EffectStudio from "./EffectStudio";

type DesktopInfo = {
  version: string;
  platform: string;
  servicePort: number;
  packaged: boolean;
};

type Section = { id: string; label: string; icon: string; description: string };

const sections: Section[] = [
  { id: "home", label: "工作台", icon: "home", description: "项目与创作工具" },
  { id: "gif", label: "GIF 制作", icon: "image", description: "多张图片制作 GIF 动图" },
  { id: "audio", label: "录音转写", icon: "audio", description: "语音识别与文字整理" },
  { id: "promo", label: "素材成片", icon: "spark", description: "上传 SVG 矢量源文件，解析图层后逐层入场、高亮并配音成片" },
  { id: "editor", label: "视频精剪", icon: "film", description: "已有配音，解析生成字幕" },
  { id: "dub", label: "视频配音", icon: "mic", description: "无配音或需重配，配音加字幕" },
  { id: "concat", label: "视频拼接", icon: "layers", description: "多个视频快速合并" },
  { id: "effect", label: "特效处理", icon: "wand", description: "字幕上升、淡入淡出等文字动画" },
];

// 左侧菜单分组：按「素材 → 生成 → 编辑 → 后期」的创作流程归类
const navGroups: { label: string; hint: string; ids: string[] }[] = [
  { label: "基础素材", hint: "基础产物", ids: ["gif", "audio"] },
  { label: "AI 生成视频", hint: "0→1 成片", ids: ["promo"] },
  { label: "视频编辑", hint: "加工处理", ids: ["editor", "dub", "effect"] },
  { label: "后期组装", hint: "合成处理", ids: ["concat"] },
];
const sectionById = (id: string) => sections.find((s) => s.id === id)!;

function NavIcon({ name, size = 19 }: { name: string; size?: number }) {
  const common = {
    width: size, height: size, viewBox: "0 0 24 24", fill: "none",
    stroke: "currentColor", strokeWidth: 1.7, strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const, "aria-hidden": true as const,
  };
  switch (name) {
    case "home": return <svg {...common}><path d="m3.5 10 8.5-7 8.5 7v10a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z" /><path d="M9 21v-7h6v7" /></svg>;
    case "film": return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" /></svg>;
    case "layers": return <svg {...common}><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 12 9 5 9-5M3 16l9 5 9-5" /></svg>;
    case "image": return <svg {...common}><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></svg>;
    case "audio": return <svg {...common}><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" /></svg>;
    case "spark": return <svg {...common}><path d="m12 2 1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9z" /><path d="m19 16 .9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9z" /></svg>;
    case "mic": return <svg {...common}><rect x="9" y="2" width="6" height="12" rx="3" /><path d="M5 10a7 7 0 0 0 14 0M12 17v5M8 22h8" /><path d="M3 4h3M18 4h3" /></svg>;
    case "wand": return <svg {...common}><path d="m4 20 11-11" /><path d="m15 4 1 2.5L18.5 7.5 16 8.5 15 11l-1-2.5L11.5 7.5 14 6.5z" /><path d="m19 14 .6 1.4L21 16l-1.4.6L19 18l-.6-1.4L17 16l1.4-.6z" /><path d="m6 3 .5 1.2L7.7 4.7 6.5 5.2 6 6.5 5.5 5.2 4.3 4.7 5.5 4.2z" /></svg>;
    default: return null;
  }
}

export default function App() {
  const [active, setActive] = useState("home");
  const [desktopInfo, setDesktopInfo] = useState<DesktopInfo | null>(null);
  // 跨页面打开指定项目：ConcatTool 拼接完成后可带着 stem 跳到视频精剪
  const [editorStem, setEditorStem] = useState<string | null>(null);
  const navigate = useCallback((id: string) => {
    setEditorStem(null);
    setActive(id);
  }, []);
  const openEditor = useCallback((stem: string) => {
    setEditorStem(stem);
    setActive("editor");
  }, []);

  useEffect(() => {
    window.zeroFocusDesktop?.getInfo().then(setDesktopInfo).catch(() => setDesktopInfo(null));
  }, []);

  const current = sections.find((section) => section.id === active) ?? sections[0];
  // GIF / 录音转写 / 视频精剪 / 视频配音 / 视频拼接 / 特效处理 是自成一体的全屏工作室页面（自带 topbar），不套外壳 header/footer
  const studioMode = active === "gif" || active === "audio" || active === "editor" || active === "dub" || active === "concat" || active === "effect";

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">Z</div>
          <div className="brand-copy"><div className="brand-name">ZeroFocus</div><div className="brand-caption">CREATIVE WORKSPACE</div></div>
        </div>

        <div className="nav-group">
          <div className="nav-label">工作空间</div>
          <nav className="nav-list" aria-label="主导航">
            <button className={`nav-item ${active === "home" ? "active" : ""}`} key="home"
              aria-current={active === "home" ? "page" : undefined} onClick={() => navigate("home")}>
              <span className="nav-icon"><NavIcon name="home" /></span><span>工作台</span>
            </button>
          </nav>
        </div>

        {navGroups.map((group) => (
          <div className="nav-group" key={group.label}>
            <div className="nav-label nav-label-group">
              <span>{group.label}</span><span className="nav-label-hint">{group.hint}</span>
            </div>
            <nav className="nav-list" aria-label={group.label}>
              {group.ids.map((id) => {
                const section = sectionById(id);
                return (
                  <button className={`nav-item ${active === section.id ? "active" : ""}`} key={section.id}
                    aria-current={active === section.id ? "page" : undefined} onClick={() => navigate(section.id)}>
                    <span className="nav-icon"><NavIcon name={section.icon} /></span><span>{section.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        ))}

        <div className="sidebar-bottom">
          <div className="service-state">
            <span className="state-dot" />
            <div className="service-copy"><div className="state-title">本地服务已连接</div><div className="state-subtitle">{desktopInfo ? `127.0.0.1:${desktopInfo.servicePort}` : "正在连接…"}</div></div>
          </div>
          <div className="sidebar-version">ZeroFocus Desktop · {desktopInfo?.version ?? "1.0.0"}</div>
        </div>
      </aside>

      <main className={studioMode ? "workspace workspace-studio" : "workspace"}>
        {!studioMode && (
          <header className="workspace-header">
            <div className="breadcrumb"><span>ZeroFocus</span><span className="breadcrumb-separator">/</span><strong>{current.label}</strong></div>
            <div className="header-status"><span className="status-indicator" />本地工作区</div>
          </header>
        )}

        {active === "home" ? (
          <div className="home-workspace">
            <div className="home-intro">
              <div className="intro-copy">
                <div className="eyebrow">YOUR CREATIVE SPACE</div>
                <h1>让创作回归专注</h1>
                <p>素材、剪辑与处理工具，都在一个安静顺手的工作空间里。</p>
              </div>
              <div className="intro-mark"><div className="intro-orbit orbit-a" /><div className="intro-orbit orbit-b" /><div className="intro-z">Z</div></div>
            </div>

            <div className="home-columns">
              <section className="start-panel">
                <div className="panel-heading"><div><span className="panel-kicker">START CREATING</span><h2>开始创作</h2></div><span className="panel-index">01 / 05</span></div>
                <div className="start-list">
                  {sections.slice(1).map((section, index) => (
                    <button className="start-row" key={section.id} onClick={() => navigate(section.id)}>
                      <span className={`start-icon start-tone-${index + 1}`}><NavIcon name={section.icon} size={18} /></span>
                      <span className="start-text"><strong>{section.label}</strong><small>{section.description}</small></span>
                      <span className="start-arrow">↗</span>
                    </button>
                  ))}
                </div>
              </section>

              <aside className="side-panel">
                <div className="panel-heading"><div><span className="panel-kicker">WORKSPACE</span><h2>工作区状态</h2></div></div>
                <div className="workspace-status-card"><span className="large-status-dot" /><div><strong>本地处理服务</strong><small>运行正常，已准备就绪</small></div><span className="ready-tag">就绪</span></div>
                <div className="side-divider" />
                <div className="side-info-row"><span>运行平台</span><strong>{desktopInfo?.platform === "win32" ? "Windows" : desktopInfo?.platform ?? "Desktop"}</strong></div>
                <div className="side-info-row"><span>服务端口</span><strong>{desktopInfo?.servicePort ?? "—"}</strong></div>
                <div className="side-info-row"><span>应用版本</span><strong>{desktopInfo?.version ?? "1.0.0"}</strong></div>
              </aside>
            </div>
          </div>
        ) : active === "gif" ? (
          desktopInfo ? (
            <GifMaker servicePort={desktopInfo.servicePort} />
          ) : (
            <div className="tool-frame-loading">正在连接本地工作服务…</div>
          )
        ) : active === "audio" ? (
          desktopInfo ? (
            <AudioRecorder servicePort={desktopInfo.servicePort} />
          ) : (
            <div className="tool-frame-loading">正在连接本地工作服务…</div>
          )
        ) : active === "editor" ? (
          desktopInfo ? (
            <VideoEditor servicePort={desktopInfo.servicePort} initialStem={editorStem} />
          ) : (
            <div className="tool-frame-loading">正在连接本地工作服务…</div>
          )
        ) : active === "dub" ? (
          desktopInfo ? (
            <DubStudio servicePort={desktopInfo.servicePort} />
          ) : (
            <div className="tool-frame-loading">正在连接本地工作服务…</div>
          )
        ) : active === "concat" ? (
          desktopInfo ? (
            <ConcatTool servicePort={desktopInfo.servicePort} onOpenEditor={openEditor} />
          ) : (
            <div className="tool-frame-loading">正在连接本地工作服务…</div>
          )
        ) : active === "effect" ? (
          desktopInfo ? (
            <EffectStudio servicePort={desktopInfo.servicePort} />
          ) : (
            <div className="tool-frame-loading">正在连接本地工作服务…</div>
          )
        ) : (
          <div className="tool-workspace tool-workspace-live">
            {desktopInfo ? (
              <PromoStudio servicePort={desktopInfo.servicePort} />
            ) : (
              <div className="tool-frame-loading">正在连接本地工作服务…</div>
            )}
          </div>
        )}
        {!studioMode && (
          <footer className="workspace-footer"><span>ZeroFocus</span><span>本地运行 · 数据保存在此设备</span></footer>
        )}
      </main>
    </div>
  );
}
