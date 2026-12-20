import { useEffect, useState } from "react";

type DesktopInfo = {
  version: string;
  platform: string;
  servicePort: number;
  packaged: boolean;
};

const sections = [
  { id: "home", label: "工作台", icon: "home", description: "项目概览与最近任务" },
  { id: "editor", label: "视频剪辑", icon: "film", description: "字幕、画面与时间轴编辑" },
  { id: "concat", label: "视频拼接", icon: "layers", description: "多个视频快速合并" },
  { id: "gif", label: "GIF 制作", icon: "image", description: "视频片段转为 GIF 动图" },
  { id: "audio", label: "录音转写", icon: "audio", description: "语音识别与文字整理" },
];

function NavIcon({ name }: { name: string }) {
  const common = {
    width: 20,
    height: 20,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true as const,
  };

  switch (name) {
    case "home":
      return <svg {...common}><path d="m3.5 10 8.5-7 8.5 7v10a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z" /><path d="M9 21v-7h6v7" /></svg>;
    case "film":
      return <svg {...common}><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" /></svg>;
    case "layers":
      return <svg {...common}><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 12 9 5 9-5M3 16l9 5 9-5" /></svg>;
    case "image":
      return <svg {...common}><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></svg>;
    case "audio":
      return <svg {...common}><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" /></svg>;
    default:
      return null;
  }
}

export default function App() {
  const [active, setActive] = useState("home");
  const [desktopInfo, setDesktopInfo] = useState<DesktopInfo | null>(null);

  useEffect(() => {
    window.zeroFocusDesktop?.getInfo().then(setDesktopInfo).catch(() => setDesktopInfo(null));
  }, []);

  const current = sections.find((section) => section.id === active) ?? sections[0];

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">Z</div>
          <div className="brand-copy">
            <div className="brand-name">ZeroFocus</div>
            <div className="brand-caption">CREATIVE WORKSPACE</div>
          </div>
        </div>

        <div className="nav-section">
          <div className="nav-label">工作空间</div>
          <nav className="nav-list" aria-label="主导航">
            {sections.map((section) => (
              <button
                className={`nav-item ${active === section.id ? "active" : ""}`}
                key={section.id}
                aria-current={active === section.id ? "page" : undefined}
                onClick={() => setActive(section.id)}
              >
                <span className="nav-icon"><NavIcon name={section.icon} /></span>
                <span className="nav-text">{section.label}</span>
              </button>
            ))}
          </nav>
        </div>

        <div className="sidebar-bottom">
          <div className="sidebar-divider" />
          <div className="service-state">
            <span className="state-dot" />
            <div className="service-copy">
              <div className="state-title">本地服务</div>
              <div className="state-subtitle">
                {desktopInfo ? `已连接 · 127.0.0.1:${desktopInfo.servicePort}` : "正在连接…"}
              </div>
            </div>
            <span className="service-check" aria-label="服务状态正常">✓</span>
          </div>
          <div className="sidebar-version">版本 {desktopInfo?.version ?? "1.0.0"}</div>
        </div>
      </aside>

      <main className="main-area">
        <section className="page-content">
          <div className="page-heading">
            <div className="page-heading-copy">
              <div className="eyebrow">{active === "home" ? "CREATIVE WORKSPACE" : "WORKSPACE TOOL"}</div>
              <h1>{active === "home" ? "让视频创作更专注" : current.label}</h1>
              <p className="page-description">
                {active === "home"
                  ? "从素材整理到视频处理，把重复工作交给 ZeroFocus。"
                  : current.description}
              </p>
            </div>
            {active === "home" && (
              <div className="welcome-decoration" aria-hidden="true">
                <div className="decoration-orbit orbit-one" />
                <div className="decoration-orbit orbit-two" />
                <div className="decoration-core">Z</div>
              </div>
            )}
          </div>

          {active === "home" ? (
            <>
              <div className="section-heading">
                <div>
                  <h2>创作工具</h2>
                  <p>选择一个工具开始处理</p>
                </div>
                <span className="section-count">04 个工具</span>
              </div>
              <div className="tool-grid">
                {sections.slice(1).map((section, index) => (
                  <button className="tool-card" key={section.id} onClick={() => setActive(section.id)}>
                    <div className={`tool-icon tone-${index + 1}`}><NavIcon name={section.icon} /></div>
                    <div className="tool-card-title">{section.label}</div>
                    <div className="tool-card-description">{section.description}</div>
                    <div className="tool-card-footer">
                      <span>打开工具</span>
                      <span className="arrow">›</span>
                    </div>
                  </button>
                ))}
              </div>
              <div className="migration-note">
                <div className="note-symbol">✦</div>
                <div className="note-copy">
                  <strong>新版桌面工作台</strong>
                  <span>功能正在逐步迁移，原有处理能力和项目数据保持不变。</span>
                </div>
                <button className="secondary-button" onClick={() => window.zeroFocusDesktop?.openLegacyWorkbench()}>
                  打开旧版工作台 <span>›</span>
                </button>
              </div>
            </>
          ) : (
            <div className="placeholder-panel">
              <div className="placeholder-icon"><NavIcon name={current.icon} /></div>
              <h2>{current.label}界面正在迁移</h2>
              <p>现有处理逻辑继续由本地 Python 服务提供。新界面完成后，这里将直接提供完整的编辑与处理功能。</p>
              <button className="secondary-button" onClick={() => window.zeroFocusDesktop?.openLegacyWorkbench()}>
                在旧版工作台中打开 <span>›</span>
              </button>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
