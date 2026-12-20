import { useEffect, useState } from "react";

type DesktopInfo = {
  version: string;
  platform: string;
  servicePort: number;
  packaged: boolean;
};

const sections = [
  { id: "home", label: "工作台", icon: "home", description: "项目与创作工具" },
  { id: "editor", label: "视频剪辑", icon: "film", description: "字幕、画面与时间轴编辑" },
  { id: "concat", label: "视频拼接", icon: "layers", description: "多个视频快速合并" },
  { id: "gif", label: "GIF 制作", icon: "image", description: "视频片段转为 GIF 动图" },
  { id: "audio", label: "录音转写", icon: "audio", description: "语音识别与文字整理" },
];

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
    case "folder": return <svg {...common}><path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H10l2 2h7.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z" /></svg>;
    case "spark": return <svg {...common}><path d="m12 2 1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9z" /><path d="m19 16 .9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9z" /></svg>;
    default: return null;
  }
}

export default function App() {
  const [active, setActive] = useState("home");
  const [desktopInfo, setDesktopInfo] = useState<DesktopInfo | null>(null);

  useEffect(() => {
    window.zeroFocusDesktop?.getInfo().then(setDesktopInfo).catch(() => setDesktopInfo(null));
  }, []);

  const current = sections.find((section) => section.id === active) ?? sections[0];
  const openLegacy = () => window.zeroFocusDesktop?.openLegacyWorkbench();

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
            {sections.map((section) => (
              <button className={`nav-item ${active === section.id ? "active" : ""}`} key={section.id}
                aria-current={active === section.id ? "page" : undefined} onClick={() => setActive(section.id)}>
                <span className="nav-icon"><NavIcon name={section.icon} /></span><span>{section.label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="sidebar-bottom">
          <div className="nav-label utility-label">资源</div>
          <button className="nav-item utility-item" onClick={openLegacy}><span className="nav-icon"><NavIcon name="folder" /></span><span>旧版工作台</span><span className="external-mark">↗</span></button>
          <div className="service-state">
            <span className="state-dot" />
            <div className="service-copy"><div className="state-title">本地服务已连接</div><div className="state-subtitle">{desktopInfo ? `127.0.0.1:${desktopInfo.servicePort}` : "正在连接…"}</div></div>
          </div>
          <div className="sidebar-version">ZeroFocus Desktop · {desktopInfo?.version ?? "1.0.0"}</div>
        </div>
      </aside>

      <main className="workspace">
        <header className="workspace-header">
          <div className="breadcrumb"><span>ZeroFocus</span><span className="breadcrumb-separator">/</span><strong>{current.label}</strong></div>
          <div className="header-status"><span className="status-indicator" />本地工作区</div>
        </header>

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
                <div className="panel-heading"><div><span className="panel-kicker">START CREATING</span><h2>开始创作</h2></div><span className="panel-index">01 / 04</span></div>
                <div className="start-list">
                  {sections.slice(1).map((section, index) => (
                    <button className="start-row" key={section.id} onClick={() => setActive(section.id)}>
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
                <div className="side-tip"><span className="tip-icon"><NavIcon name="spark" size={16} /></span><p>新版界面正在逐步接管原有功能。尚未迁移的工具仍可从左侧「旧版工作台」打开。</p></div>
              </aside>
            </div>
          </div>
        ) : (
          <div className="tool-workspace">
            <div className="tool-topline">
              <div><div className="eyebrow">CREATIVE TOOL</div><h1>{current.label}</h1><p>{current.description}</p></div>
              <button className="primary-button" onClick={openLegacy}>在旧版中打开 <span>↗</span></button>
            </div>
            <div className="editor-layout">
              <section className="editor-center">
                <div className="canvas-toolbar"><span className="canvas-title">工作画布</span><span className="canvas-mode">预览区域</span></div>
                <div className="canvas-empty">
                  <div className="empty-glyph"><NavIcon name={current.icon} size={27} /></div>
                  <h2>工作区正在迁移</h2>
                  <p>这项工具的原有处理能力仍然可用。新界面迁移完成后，可以直接在这里导入素材、预览和编辑。</p>
                  <button className="primary-button" onClick={openLegacy}>打开完整工具 <span>↗</span></button>
                </div>
                <div className="timeline-placeholder"><div className="timeline-label">时间轴 / 任务区域</div><div className="timeline-track"><span /></div></div>
              </section>
              <aside className="inspector">
                <div className="inspector-heading">检查器 <span>PROPERTIES</span></div>
                <div className="inspector-section"><div className="inspector-label">当前工具</div><div className="inspector-tool"><span className="inspector-icon"><NavIcon name={current.icon} /></span><div><strong>{current.label}</strong><small>{current.description}</small></div></div></div>
                <div className="inspector-section"><div className="inspector-label">处理状态</div><div className="inspector-state"><span className="large-status-dot" />等待导入素材</div></div>
                <div className="inspector-section"><div className="inspector-label">本地服务</div><div className="inspector-state"><span className="large-status-dot" />已连接</div></div>
                <div className="inspector-footnote">工具界面正在逐步迁移，现有功能不会因此停用。</div>
              </aside>
            </div>
          </div>
        )}
        <footer className="workspace-footer"><span>ZeroFocus</span><span>本地运行 · 数据保存在此设备</span></footer>
      </main>
    </div>
  );
}
