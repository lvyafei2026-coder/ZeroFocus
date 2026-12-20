import { useEffect, useState } from "react";

type DesktopInfo = {
  version: string;
  platform: string;
  servicePort: number;
  packaged: boolean;
};

const sections = [
  { id: "home", label: "工作台", icon: "⌂", description: "项目概览与最近任务" },
  { id: "editor", label: "视频剪辑", icon: "▣", description: "字幕、画面与时间轴编辑" },
  { id: "concat", label: "视频拼接", icon: "▤", description: "多个视频快速合并" },
  { id: "gif", label: "GIF 制作", icon: "▧", description: "视频片段转为 GIF 动图" },
  { id: "audio", label: "录音转写", icon: "◖", description: "语音识别与文字整理" },
];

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
          <div>
            <div className="brand-name">ZeroFocus</div>
            <div className="brand-caption">CREATIVE WORKSPACE</div>
          </div>
        </div>

        <div className="nav-label">工作空间</div>
        <nav className="nav-list" aria-label="主导航">
          {sections.map((section) => (
            <button
              className={`nav-item ${active === section.id ? "active" : ""}`}
              key={section.id}
              onClick={() => setActive(section.id)}
            >
              <span className="nav-icon">{section.icon}</span>
              <span>{section.label}</span>
              {section.id === "home" && <span className="nav-indicator" />}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="service-state">
            <span className="state-dot" />
            <div>
              <div className="state-title">本地服务已连接</div>
              <div className="state-subtitle">
                {desktopInfo ? `127.0.0.1:${desktopInfo.servicePort}` : "正在获取服务信息"}
              </div>
            </div>
          </div>
          <div className="sidebar-version">ZeroFocus Desktop · {desktopInfo?.version ?? "1.0.0"}</div>
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <div className="breadcrumb">
            <span>ZeroFocus</span>
            <span className="breadcrumb-separator">/</span>
            <strong>{current.label}</strong>
          </div>
          <div className="topbar-actions">
            <span className="platform-label">
              {desktopInfo?.platform === "win32" ? "Windows 桌面版" : "桌面客户端"}
            </span>
            <button className="avatar" aria-label="用户">Z</button>
          </div>
        </header>

        <section className="page-content">
          <div className="welcome-row">
            <div>
              <div className="eyebrow">YOUR CREATIVE WORKSPACE</div>
              <h1>{active === "home" ? "让视频创作更专注" : current.label}</h1>
              <p className="page-description">
                {active === "home"
                  ? "从素材整理到视频处理，把重复工作交给 ZeroFocus。"
                  : current.description}
              </p>
            </div>
            <div className="welcome-decoration" aria-hidden="true">
              <div className="decoration-orbit orbit-one" />
              <div className="decoration-orbit orbit-two" />
              <div className="decoration-core">Z</div>
            </div>
          </div>

          {active === "home" ? (
            <>
              <div className="section-heading">
                <div>
                  <h2>创作工具</h2>
                  <p>选择一个工具开始处理</p>
                </div>
                <span className="section-count">05 TOOLS</span>
              </div>
              <div className="tool-grid">
                {sections.slice(1).map((section, index) => (
                  <button className="tool-card" key={section.id} onClick={() => setActive(section.id)}>
                    <div className={`tool-icon tone-${index + 1}`}>{section.icon}</div>
                    <div className="tool-card-title">{section.label}</div>
                    <div className="tool-card-description">{section.description}</div>
                    <div className="tool-card-footer">
                      <span>进入工具</span>
                      <span className="arrow">↗</span>
                    </div>
                  </button>
                ))}
              </div>
              <div className="migration-note">
                <div className="note-symbol">✦</div>
                <div className="note-copy">
                  <strong>桌面工作台已就绪</strong>
                  <span>当前正在逐步迁移旧版功能，现有处理能力保持不变。</span>
                </div>
                <button className="secondary-button" onClick={() => window.zeroFocusDesktop?.openLegacyWorkbench()}>
                  打开旧版工作台 <span>↗</span>
                </button>
              </div>
            </>
          ) : (
            <div className="placeholder-panel">
              <div className="placeholder-icon">{current.icon}</div>
              <h2>{current.label}正在迁移中</h2>
              <p>这个功能的现有处理逻辑会继续由 Python 服务提供，界面将分阶段迁移到新的桌面工作台。</p>
              <button className="secondary-button" onClick={() => window.zeroFocusDesktop?.openLegacyWorkbench()}>
                使用现有功能 <span>↗</span>
              </button>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
