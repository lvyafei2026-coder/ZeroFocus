import { useEffect, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";

/* ============================================================
 * 素材成片 · 素材重构：共享类型、五步流程常量、场景图编辑组件与预览组件
 * 流程：解析 SVG → 图层编排 → 舞台搭建 → 分层入场 → 逐层高亮 → 画面生成 → 配音成片
 * 素材只接受 SVG 矢量源文件：解析顶层 <g> 图层分组，渲染时直接把原始 SVG 片段内联进画面做矢量动画
 * ============================================================ */

export type AssetKind = "image" | "video" | "web";
export type Asset = {
  id: string;
  file: string;
  name: string;
  kind: AssetKind;
  size: number;
  duration?: number;
  width?: number;
  height?: number;
  label?: string;
  detail?: string;
  hint?: string;
  analysis?: { caption?: string };
};
export type Focus = { x: number; y: number; w: number; h: number };
export type Beat = {
  start: number;
  end: number;
  text: string;
  callout: string;
  /** true = 这一层没有口播（纯装饰 / 无文字），不参与高亮 */
  silent?: boolean;
  focus?: Focus;
  motion?: string;
  highlight?: number;
};
export type SceneTone = "primary" | "accent" | "neutral";
export type SceneBlockKind = "title" | "card" | "banner" | "chips" | "decor";
/** SVG 里的一个图层分组（对应源文件里的一个顶层 <g> 或其子单元）：box 为相对整幅 SVG 的 [x, y, w, h]（0~1，由服务端量测，只读） */
export type SceneBlock = {
  id?: string;
  /** 源文件中定位该分组的标识（由解析生成，提交时后端按它回填原始矢量片段） */
  gid?: string;
  /** 源文件里的图层名（如 sec-left-card / node-01），只读展示 */
  name?: string;
  /** 分组内的文字摘要（只读） */
  text?: string;
  /** 这一层的口播稿（读取画面文字生成，同时作为字幕；为空 = 静默层） */
  say?: string;
  /** 旧数据里的标注词字段（已不再渲染角标，保留以兼容历史数据） */
  tag?: string;
  kind: SceneBlockKind;
  label: string;
  tone: SceneTone;
  box: number[];
};
export type SceneBuild = {
  /** 四周留白（占画面短边比例 0~0.16） */
  pad: number;
  /** 入场分散间距（0~1）：图层出现前从画面外侧向中心散开的距离，0 为原地淡入落位 */
  gap: number;
  /** 舞台圆角（px @1920，0~48） */
  radius: number;
  /** 页眉（素材名 + 页码 + 分段进度） */
  chrome: boolean;
  /** 背景：SVG 模糊 / 主色渐变 / 纯色 */
  bg: "blur" | "dim" | "solid";
};
export type SceneMotion = {
  speed: number;
  cardStagger: number;
  cardEnter: "rise" | "zoom" | "fade" | "wipe";
  transition: "fade" | "none";
  highlight: boolean;
  dimOthers: boolean;
};
export type Scene = {
  theme: "dark" | "light";
  title: string;
  palette: { bg: string; primary: string; accent: string };
  imgW?: number;
  imgH?: number;
  blocks: SceneBlock[];
  build?: SceneBuild;
  motion?: SceneMotion;
};
export type ShotRead = { ok?: boolean; err?: string; ms?: number; at?: string };
export type Shot = {
  id: string;
  assetId: string;
  kind: "image" | "video";
  label: string;
  visual: string;
  effect: string;
  overlay: string;
  overlaySub: string;
  transition: "fade" | "cut";
  narration: string;
  trimStartSec: number;
  durationSec: number;
  startFrame: number;
  durationInFrames: number;
  startSec: number;
  endSec: number;
  beats?: Beat[];
  /** true = 逐层高亮按图层分组自动排布；false = 人工调整过 beats */
  beatsAuto?: boolean;
  scene?: Scene | null;
  read?: ShotRead;
  readRaw?: Record<string, unknown>;
  /** 仅前端草稿使用：保存时告知后端「恢复自动高亮」 */
  _reset?: boolean;
};

export const FLOW_STAGES = ["read", "scene", "build", "enter", "highlight"] as const;
export type FlowStage = (typeof FLOW_STAGES)[number];
export type StageState = { at: string; confirmedAt: string; okCount?: number; total?: number; errors?: Record<string, string> };
export type Flow = Record<FlowStage, StageState>;
export const STAGE_LABELS: Record<FlowStage, string> = {
  read: "解析 SVG",
  scene: "图层编排",
  build: "舞台搭建",
  enter: "分层入场",
  highlight: "逐层高亮",
};

export type VoiceLine = { shotId: string; text: string; start: number; end: number; beat?: number | null };
export type Cue = { start: number; end: number; text: string; shotId?: string; beat?: number | null };
export type Voiceover = {
  ready: boolean;
  file: string;
  duration: number;
  cues: Cue[];
  engine: string;
  voiceName: string;
  speed: number;
  subtitleCount: number;
  synthesizedAt: string;
};
export type OutputInfo = {
  ready: boolean;
  file: string;
  duration: number;
  width: number;
  height: number;
  size: number;
  renderedAt: string;
};
export type Spec = { aspect: string; resolution: string; fps: number; bitrate: number };
export type ClipInfo = {
  shotId: string;
  index: number;
  label: string;
  /** 静音画面片段就绪（第 4 步） */
  silentReady: boolean;
  /** 该镜头配音已就绪（第 5 步） */
  voiceReady: boolean;
  /** 带字幕 + 配音的成片预览片段就绪（第 5 步） */
  previewReady: boolean;
  /** 素材/配音改过，磁盘上的旧片段已过期 */
  stale: boolean;
  lines: number;
  silentDur: number;
  previewDur: number;
  cueCount: number;
  silentAt: string;
  previewAt: string;
};
export type Job = {
  v: number;
  id: string;
  projectName: string;
  title: string;
  description: string;
  style: string;
  template: string;
  targetDuration: number;
  spec: Spec;
  assets: Asset[];
  design: { title: string; shots: Shot[]; prompt: string; totalFrames: number; generatedAt: string };
  flow?: Partial<Flow>;
  voice: { lines: VoiceLine[]; voiceKey: string; speed: number; subtitleStyle: string; generatedAt: string };
  voiceover: Voiceover;
  base: OutputInfo;
  final: OutputInfo;
  /** 逐镜头增量片段状态（后端按磁盘片段与签名实时计算） */
  clips?: Record<string, ClipInfo>;
  createdAt: string;
  updatedAt: string;
};

/* ------------------------------ 常量 ------------------------------ */

export const THEME_OPTS: { value: Scene["theme"]; label: string }[] = [
  { value: "dark", label: "深色" },
  { value: "light", label: "浅色" },
];
export const TONE_OPTS: { value: SceneTone; label: string }[] = [
  { value: "primary", label: "主色" },
  { value: "accent", label: "强调" },
  { value: "neutral", label: "中性" },
];
export const KIND_OPTS: { value: SceneBlockKind; label: string }[] = [
  { value: "title", label: "标题区" },
  { value: "card", label: "卡片 / 栏目" },
  { value: "banner", label: "结论条" },
  { value: "chips", label: "标签排" },
  { value: "decor", label: "纯图形 / 装饰" },
];
export const KIND_LABEL: Record<string, string> = {
  title: "标题区",
  card: "卡片",
  banner: "结论条",
  chips: "标签排",
  decor: "图形",
};
export const ENTER_OPTS: { value: SceneMotion["cardEnter"]; label: string }[] = [
  { value: "rise", label: "上浮" },
  { value: "zoom", label: "缩放" },
  { value: "fade", label: "淡入" },
  { value: "wipe", label: "擦除" },
];
export const BG_OPTS: { value: SceneBuild["bg"]; label: string }[] = [
  { value: "blur", label: "SVG 模糊底" },
  { value: "dim", label: "主色渐变" },
  { value: "solid", label: "纯色" },
];

/* ------------------------------ 工具函数 ------------------------------ */

export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const num = (v: unknown, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};
export function pad2(n: number) {
  return String(Math.max(0, Math.floor(n))).padStart(2, "0");
}
export function emptyBuild(): SceneBuild {
  return { pad: 0.05, gap: 0.2, radius: 16, chrome: true, bg: "blur" };
}
export function emptyMotion(): SceneMotion {
  return { speed: 1, cardStagger: 8, cardEnter: "rise", transition: "fade", highlight: true, dimOthers: false };
}
export function buildOf(scene?: Scene | null): SceneBuild {
  return { ...emptyBuild(), ...(scene?.build || {}) };
}
export function motionOf(scene?: Scene | null): SceneMotion {
  return { ...emptyMotion(), ...(scene?.motion || {}) };
}
export function flowOf(job: Job): Flow {
  const f = (job.flow || {}) as Partial<Flow>;
  const pick = (stage: FlowStage): StageState => ({ at: "", confirmedAt: "", ...(f[stage] || {}) });
  return { read: pick("read"), scene: pick("scene"), build: pick("build"), enter: pick("enter"), highlight: pick("highlight") };
}
export function sceneStats(scene?: Scene | null) {
  const blocks = Array.isArray(scene?.blocks) ? scene!.blocks : [];
  const by = (k: SceneBlockKind) => blocks.filter((b) => (b.kind || "card") === k).length;
  return { blocks: blocks.length, cards: by("card"), banners: by("banner"), chips: by("chips"), decor: by("decor"), titles: by("title") };
}
export function validHex(v: string | undefined, fallback: string): string {
  const t = (v || "").trim();
  return /^#[0-9a-fA-F]{6}$/.test(t) ? t : fallback;
}

/** 按目标帧数等比缩放 beats 区间（保持连续、单调、每段 ≥3 帧），与后端 _refit_beats 思路一致；silent 层始终静默 */
export function fitBeats(beats: Beat[] | undefined, fromDur: number, toDur: number): Beat[] {
  const list = Array.isArray(beats) ? beats : [];
  if (!list.length) return [];
  const from = Math.max(1, Math.round(fromDur || 1));
  const to = Math.max(1, Math.round(toDur || 1));
  if (from === to) return list.map((b) => ({ ...b }));
  const ratio = to / from;
  const speaking = list.map((b, i) => ({ b, i })).filter(({ b }) => !b.silent && !!String(b.text || "").trim());
  let cursor = 0;
  return list.map((b, i) => {
    if (b.silent || !String(b.text || "").trim()) return { ...b, start: 0, end: 0, silent: true };
    const pos = speaking.findIndex((x) => x.i === i);
    const isLast = pos === speaking.length - 1;
    const remaining = speaking.length - 1 - pos;
    const start = Math.min(to - 3 - 3 * remaining, Math.max(cursor, Math.round(num(b.start, 0) * ratio)));
    let end = isLast ? to : Math.min(to - 3 * remaining, Math.max(start + 3, Math.round(num(b.end, 0) * ratio)));
    end = Math.min(to, Math.max(start + 3, end));
    cursor = end;
    return { ...b, start, end };
  });
}

/** 保存前的轻量校验（与后端 _norm_scene / flow_save 的硬约束对齐） */
export function sceneIssues(scene: Scene | null | undefined): string[] {
  if (!scene) return ["缺少场景图"];
  const out: string[] = [];
  const blocks = Array.isArray(scene.blocks) ? scene.blocks : [];
  if (!blocks.length) out.push("至少需要一个 SVG 图层分组（可在第 1 步重新解析 SVG）");
  const seen = new Set<string>();
  blocks.forEach((b, i) => {
    const tag = `图层 ${pad2(i + 1)}${b.label ? `「${b.label}」` : ""}`;
    if (!b.gid) out.push(`${tag} 缺少源文件分组标识，请回到第 1 步重新解析 SVG`);
    else if (seen.has(b.gid)) out.push(`${tag} 与前面的图层重复`);
    else seen.add(b.gid);
    const box = Array.isArray(b.box) ? b.box : [];
    const [x, y, w, h] = box.map((v) => Number(v));
    if (box.length !== 4 || ![x, y, w, h].every((v) => Number.isFinite(v)) || w <= 0 || h <= 0) {
      out.push(`${tag} 缺少有效的图层包围盒，请回到第 1 步重新解析 SVG`);
    } else if (x < -0.001 || y < -0.001 || x + w > 1.002 || y + h > 1.002) out.push(`${tag} 的包围盒超出 SVG 画布范围`);
  });
  return Array.from(new Set(out));
}

/* ------------------------------ 图标 ------------------------------ */

export function Icon({ name, sm }: { name: string; sm?: boolean }) {
  const cls = "mf-ic" + (sm ? " sm" : "");
  switch (name) {
    case "spark":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 1.9 6.1L20 10l-6.1 1.9L12 18l-1.9-6.1L4 10l6.1-1.9z" /><path d="m19 16 .9 2.1L22 19l-2.1.9L19 22l-.9-2.1L16 19l2.1-.9z" /></svg>;
    case "upload":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m0 0 5 5m-5-5L7 9M5 20h14" /></svg>;
    case "download":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12m0 0 5-5m-5 5-5-5M5 20h14" /></svg>;
    case "info":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.5v.5" /></svg>;
    case "plus":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>;
    case "check":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>;
    case "chev":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg>;
    case "image":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="8.5" cy="8.5" r="1.5" /><path d="m21 15-5-5L5 21" /></svg>;
    case "film":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4" /></svg>;
    case "refresh":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.3-4.3L4 8.5" /><path d="M4 4v4.5h4.5" /><path d="M4 13a8 8 0 0 0 14.3 4.3L20 15.5" /><path d="M20 20v-4.5h-4.5" /></svg>;
    case "trash":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V5h6v2M6 7l1 13h10l1-13" /></svg>;
    case "up":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="m6 14 6-6 6 6" /></svg>;
    case "down":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="m6 10 6 6 6-6" /></svg>;
    case "doc":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 16h6" /></svg>;
    case "wave":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4" /></svg>;
    case "arrow":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m0 0-5-5m5 5-5 5" /></svg>;
    case "sliders":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></svg>;
    case "terminal":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="m5 7 5 5-5 5M12 17h7" /></svg>;
    case "expand":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5" /></svg>;
    case "shrink":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h5V3m13 5h-5V3M3 16h5v5m13-5h-5v5" /></svg>;
    case "clock":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>;
    case "play":
      return <svg className={cls} viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" /></svg>;
    default:
      return null;
  }
}

/* ------------------------------ 表单小组件 ------------------------------ */

export function Field({ label, hint, count, full, children }: { label: string; hint?: string; count?: string; full?: boolean; children: ReactNode }) {
  return (
    <div className={"mf-field" + (full ? " full" : "")}>
      <label>
        <span>{label}{hint ? <em>{hint}</em> : null}</span>
        {count ? <b>{count}</b> : null}
      </label>
      {children}
    </div>
  );
}

export function Seg<T extends string>({ value, options, onChange, disabled }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div className="mf-seg sm">
      {options.map((o) => (
        <button key={o.value} type="button" className={value === o.value ? "on" : ""} disabled={disabled} onClick={() => onChange(o.value)}>{o.label}</button>
      ))}
    </div>
  );
}

export function Check({ checked, onChange, disabled, children }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; children: ReactNode }) {
  return (
    <label className={"mf-check" + (checked ? " on" : "") + (disabled ? " is-disabled" : "")}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <i />
      <span>{children}</span>
    </label>
  );
}

export function RangeField({ label, hint, value, min, max, step, display, onChange, disabled }: {
  label: string; hint?: string; value: number; min: number; max: number; step: number; display: string;
  onChange: (v: number) => void; disabled?: boolean;
}) {
  const v = Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : min;
  return (
    <div className="mf-range-row">
      <div className="mf-range-head">
        <span>{label}{hint ? <em>{hint}</em> : null}</span>
        <b className="mf-mono">{display}</b>
      </div>
      <input type="range" min={min} max={max} step={step} value={v} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}

/* ------------------------------ 镜头切换条 ------------------------------ */

export function ShotTabs({ shots, activeId, assetUrl, onPick }: { shots: Shot[]; activeId: string; assetUrl: (assetId: string) => string; onPick: (id: string) => void }) {
  return (
    <div className="mf-shot-tabs">
      {shots.map((s, i) => (
        <button key={s.id} className={"mf-shot-tab" + (s.id === activeId ? " on" : "")} title={s.label || s.scene?.title || ""} onClick={() => onPick(s.id)}>
          <span className="mf-shot-tab-thumb"><img src={assetUrl(s.assetId)} alt="" loading="lazy" /></span>
          <span className="mf-shot-tab-copy"><b>{pad2(i + 1)}</b><em>{s.scene?.title || s.label || "镜头"}</em></span>
        </button>
      ))}
    </div>
  );
}

/* ------------------------------ 预览卡 ------------------------------ */

export function PreviewCard({ src, aspect, ratio, onRatio, frame, durFrames, note, onRefresh, refreshDisabled, onZoom }: {
  src: string; aspect: string; ratio: number; onRatio: (v: number) => void; frame: number; durFrames: number;
  note: string; onRefresh: () => void; refreshDisabled?: boolean; onZoom?: () => void;
}) {
  const [state, setState] = useState<"load" | "ok" | "err">("load");
  useEffect(() => {
    setState("load");
  }, [src]);
  const cls = aspect === "landscape" ? " is-wide" : aspect === "square" ? " is-square" : " is-portrait";
  return (
    <div className="mf-rb-preview">
      <div className="mf-rb-preview-head">
        <strong><Icon name="film" sm />画面预览</strong>
        <div className="mf-rb-preview-tools">
          {onZoom ? (
            <button className="mf-btn sm ghost" disabled={state !== "ok"} onClick={onZoom}><Icon name="expand" sm />放大</button>
          ) : null}
          <button className="mf-btn sm ghost" disabled={refreshDisabled} onClick={onRefresh}><Icon name="refresh" sm />刷新</button>
        </div>
      </div>
      <div className={"mf-rb-preview-stage" + cls}>
        {state !== "err" ? (
          <img key={src} src={src} alt="画面预览" onLoad={() => setState("ok")} onError={() => setState("err")} />
        ) : null}
        {state === "load" ? <div className="mf-rb-preview-mask"><span className="mf-spin" />正在用 Remotion 渲染预览帧…</div> : null}
        {state === "err" ? <div className="mf-rb-preview-mask is-err">预览尚未生成：请先保存当前步骤，再点「刷新」</div> : null}
      </div>
      <div className="mf-rb-frame">
        <div className="mf-rb-frame-head">
          <span>预览帧位置</span>
          <b className="mf-mono">{frame} / {Math.max(0, durFrames - 1)} 帧</b>
        </div>
        <input type="range" min={0} max={100} step={1} value={Math.round(clamp01(ratio) * 100)} onChange={(e) => onRatio(Number(e.target.value) / 100)} />
        <div className="mf-rb-frame-scale"><span>开头</span><span>入场</span><span>高亮</span><span>结尾</span></div>
      </div>
      <div className="mf-rb-preview-foot">{note}</div>
    </div>
  );
}

/* ------------------------------ 第 2 步：SVG 图层编排编辑器 ------------------------------ */

/** SVG 图层定位图：整幅 SVG 做底，按解析出的包围盒叠加编号框（与源文件一一对应，只读） */
function LayerMap({ src, blocks, active, onPick }: { src?: string; blocks: SceneBlock[]; active: number; onPick?: (i: number) => void }) {
  const [ar, setAr] = useState(0);
  if (!src) return <div className="mf-inline-empty">解析 SVG 后，这里会显示每个图层分组在画面里的位置。</div>;
  const ratio = ar > 0 ? ar : 16 / 9;
  return (
    <div className="mf-layer-map">
      <div className="mf-layer-map-canvas" style={{ width: `min(100%, ${Math.round(430 * ratio)}px)`, aspectRatio: String(ratio) }}>
        <img
          src={src} alt="SVG 画面"
          onLoad={(e) => {
            const im = e.currentTarget;
            if (im.naturalWidth && im.naturalHeight) setAr(im.naturalWidth / im.naturalHeight);
          }}
        />
        {blocks.map((b, i) => {
          const box = Array.isArray(b.box) && b.box.length === 4 ? b.box : [0, 0, 0, 0];
          const [x, y, w, h] = box.map((v) => clamp01(Number(v) || 0));
          if (!(w > 0 && h > 0)) return null;
          const tone = b.tone || "primary";
          return (
            <button
              key={b.gid || i} type="button" title={`${pad2(i + 1)} ${b.label || b.name || ""}`}
              className={"mf-layer-box tone-" + tone + " kind-" + (b.kind || "card") + (i === active ? " is-active" : "")}
              style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}
              onClick={() => onPick?.(i)}
            >
              <span>{pad2(i + 1)}</span>
            </button>
          );
        })}
      </div>
      <div className="mf-layer-meta">
        <span>定位图按 SVG 源文件里的图层包围盒绘制，编号即入场与高亮的顺序</span>
        {blocks[active] ? (
          <>
            <span className="sep" />
            <code>{blocks[active].name || blocks[active].gid || "—"}</code>
          </>
        ) : null}
      </div>
    </div>
  );
}

/** AI 重写口播时的快捷提示词（点一下填进提示词框，可叠加、可再改） */
const SAY_AI_PRESETS: { label: string; text: string }[] = [
  { label: "更口语自然", text: "更口语、更自然，像面对面讲给同事听，不要书面腔" },
  { label: "更短更精炼", text: "再短一些、更精炼，控制在 22 字以内，只留最关键的信息" },
  { label: "突出痛点", text: "突出这一块的问题或痛点，语气更有代入感" },
  { label: "更专业正式", text: "更专业、正式一些，适合企业管理层观看" },
  { label: "强调对比", text: "强调与常见做法的对比，让差异更明显" },
];

export function SceneEditor({ value, imgSrc, onChange, disabled, onRewriteSay }: {
  value: Scene;
  imgSrc?: string;
  onChange: (patch: Partial<Scene>) => void;
  disabled?: boolean;
  /** 用 AI 按提示词重写这一层的口播句：只返回文本（不落盘），由调用方决定何时保存 */
  onRewriteSay?: (block: SceneBlock, prompt: string, others: string[]) => Promise<{ say: string; tag: string }>;
}) {
  const blocks: SceneBlock[] = Array.isArray(value.blocks) ? value.blocks : [];
  const palette = value.palette || { bg: "#0d2742", primary: "#45d2ff", accent: "#ffbf5e" };
  const [active, setActive] = useState(0);
  const activeIdx = blocks.length ? Math.min(Math.max(0, active), blocks.length - 1) : 0;
  const cur: SceneBlock | undefined = blocks[activeIdx];
  const curBox = (cur && Array.isArray(cur.box) && cur.box.length === 4 ? cur.box : [0, 0, 0, 0]).map((v) => clamp01(Number(v) || 0));
  const [bx, by, bw, bh] = curBox;
  const curText = String(cur?.text || "").replace(/\s+/g, " ").trim();
  const setBlocks = (next: SceneBlock[]) => onChange({ blocks: next.map((b, i) => ({ ...b, id: `b${i + 1}` })) });
  const patchBlock = (idx: number, patch: Partial<SceneBlock>) => setBlocks(blocks.map((b, i) => (i === idx ? { ...b, ...patch } : b)));
  const removeBlock = (idx: number) => {
    setBlocks(blocks.filter((_, i) => i !== idx));
    setActive((c) => Math.max(0, c > idx ? c - 1 : c));
  };
  const moveBlock = (idx: number, dir: -1 | 1) => {
    const to = idx + dir;
    if (to < 0 || to >= blocks.length) return;
    const next = blocks.slice();
    [next[idx], next[to]] = [next[to], next[idx]];
    setBlocks(next);
    setActive(to);
  };
  const setPalette = (key: "bg" | "primary" | "accent", v: string) => onChange({ palette: { ...palette, [key]: v } });

  /* ---- 口播稿：AI 按提示词重新生成（只改当前这一层的草稿，保存后才生效） ---- */
  const [aiOpen, setAiOpen] = useState(false);
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiErr, setAiErr] = useState("");
  const curKey = cur ? cur.gid || `#${activeIdx}` : "";
  useEffect(() => {
    setAiOpen(false);
    setAiErr("");
    setAiBusy(false);
  }, [curKey]);
  const canAi = !!onRewriteSay && !!cur && (!!curText || !!String(cur.label || "").trim());
  const runAi = async () => {
    if (!cur || !onRewriteSay || aiBusy) return;
    setAiBusy(true);
    setAiErr("");
    try {
      const others = blocks
        .filter((_, i) => i !== activeIdx)
        .map((b) => String(b.say || "").trim())
        .filter(Boolean);
      const res = await onRewriteSay(cur, aiPrompt.trim(), others);
      patchBlock(activeIdx, { say: res.say });
      setAiOpen(false);
      setAiPrompt("");
    } catch (e) {
      setAiErr(e instanceof Error ? e.message : String(e));
    } finally {
      setAiBusy(false);
    }
  };
  const sayLen = Array.from(String(cur?.say || "").replace(/\s/g, "")).length;
  const saySec = sayLen ? Math.max(1, Math.min(16, sayLen / 5.6 + 0.45)) : 0;

  return (
    <div className="mf-scene-work">
      {/* 左：图层顺序列表（点选，不在列表里堆输入框） */}
      <aside className="mf-layer-side">
        <div className="mf-layer-side-head">
          <strong>图层分组 <span className="mf-count">{blocks.length}</span></strong>
          <small>从上到下 = 入场与高亮顺序</small>
        </div>
        {blocks.length ? (
          <div
            className="mf-layer-tree" role="listbox" aria-label="SVG 图层分组"
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setActive(Math.min(blocks.length - 1, activeIdx + 1)); }
              if (e.key === "ArrowUp") { e.preventDefault(); setActive(Math.max(0, activeIdx - 1)); }
            }}
          >
            {blocks.map((b, idx) => {
              const on = idx === activeIdx;
              const silent = !String(b.say || "").trim();
              return (
                <button
                  key={b.gid || idx} type="button" role="option" aria-selected={on}
                  className={"mf-layer-item" + (on ? " is-active" : "") + " kind-" + (b.kind || "card")}
                  title={b.name ? `源图层 ${b.name}` : b.label || ""}
                  onClick={() => setActive(idx)}
                >
                  <span className="mf-layer-item-n">{pad2(idx + 1)}</span>
                  <span className="mf-layer-item-copy">
                    <strong>{b.label || "（未命名图层）"}</strong>
                    <small>{(KIND_LABEL[b.kind] || "卡片") + (b.tone === "accent" ? " · 强调" : b.tone === "neutral" ? " · 中性" : " · 主色") + (silent ? " · 静默" : "")}</small>
                  </span>
                  <i className={"mf-layer-tone tone-" + (b.tone || "primary")} />
                </button>
              );
            })}
          </div>
        ) : (
          <div className="mf-inline-empty">还没有图层分组</div>
        )}
        <div className="mf-layer-side-acts">
          <button className="mf-btn sm ghost" title="上移（更早出现）" disabled={disabled || !blocks.length || activeIdx === 0} onClick={() => moveBlock(activeIdx, -1)}><Icon name="up" sm />上移</button>
          <button className="mf-btn sm ghost" title="下移（更晚出现）" disabled={disabled || !blocks.length || activeIdx >= blocks.length - 1} onClick={() => moveBlock(activeIdx, 1)}><Icon name="down" sm />下移</button>
          <button className="mf-btn sm ghost" title="从成片里移除这一层（不会进入入场与高亮）" disabled={disabled || !blocks.length} onClick={() => removeBlock(activeIdx)}><Icon name="trash" sm />删除</button>
        </div>
        <p className="mf-layer-side-note">点选图层后，定位图会框出它的位置，右侧编辑其名称、类型与色调；删除的图层不进入成片。</p>
      </aside>

      {/* 右：定位图 + 选中图层详情 + 主题 */}
      <div className="mf-layer-center">
        <LayerMap src={imgSrc} blocks={blocks} active={activeIdx} onPick={setActive} />
        {cur ? (
          <div className="mf-edit-card mf-layer-detail">
            <div className="mf-edit-head">
              <strong>图层 {pad2(activeIdx + 1)} · {KIND_LABEL[cur.kind] || "卡片"}</strong>
              <em>口播稿在这里直接改，也可以让 AI 按你的提示词重写；保存后第 3 步「画面配置」按它生成高亮与字幕</em>
            </div>
            <div className="mf-edit-grid3">
              <Field label="显示名称" count={`${(cur.label || "").length} / 16`}>
                <input className="mf-input" maxLength={16} value={cur.label || ""} disabled={disabled} placeholder={cur.name || "图层名称"}
                  onChange={(e) => patchBlock(activeIdx, { label: e.target.value })} />
              </Field>
              <Field label="类型" hint="决定默认的标注样式">
                <select className="mf-select" value={cur.kind || "card"} disabled={disabled}
                  onChange={(e) => patchBlock(activeIdx, { kind: e.target.value as SceneBlockKind })}>
                  {KIND_OPTS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                </select>
              </Field>
              <Field label="高亮色调">
                <Seg value={cur.tone || "primary"} options={TONE_OPTS} disabled={disabled} onChange={(v) => patchBlock(activeIdx, { tone: v })} />
              </Field>
            </div>
            <div className="mf-say-box">
              <div className="mf-say-head">
                <span className="mf-say-flag">口播</span>
                <small>这一层要念出来的话，同时作为字幕；字数决定这一层停留多久</small>
                {onRewriteSay ? (
                  <button
                    type="button" className={"mf-btn sm" + (aiOpen ? " primary" : "")}
                    disabled={disabled || aiBusy || !canAi}
                    title={canAi ? "写一句提示词，让 AI 按你的要求重写这一层的口播" : "这一层没有画面文字，AI 没有可依据的内容；请直接手写口播"}
                    onClick={() => { setAiOpen((v) => !v); setAiErr(""); }}
                  >
                    <Icon name="spark" sm />{aiBusy ? "AI 生成中…" : "AI 重新生成"}
                  </button>
                ) : null}
              </div>
              {aiOpen ? (
                <div className="mf-say-ai">
                  <textarea
                    className="mf-textarea" rows={2} maxLength={300} value={aiPrompt} disabled={disabled || aiBusy}
                    placeholder="告诉 AI 想怎么改，例如：更口语、控制在 22 字以内，突出“只是把 AI 当搜索框”的无奈（留空则按默认风格重写）"
                    onChange={(e) => setAiPrompt(e.target.value)}
                  />
                  <div className="mf-say-presets">
                    {SAY_AI_PRESETS.map((p) => (
                      <button
                        key={p.label} type="button" disabled={disabled || aiBusy} title={p.text}
                        onClick={() => setAiPrompt((old) => (old.trim() ? old.trim().replace(/[；;。\s]+$/, "") + "；" + p.text : p.text))}
                      >
                        {p.label}
                      </button>
                    ))}
                  </div>
                  {aiErr ? <div className="mf-say-err"><Icon name="info" sm />{aiErr}</div> : null}
                  <div className="mf-say-ai-acts">
                    <button type="button" className="mf-btn sm primary" disabled={disabled || aiBusy || !canAi} onClick={() => void runAi()}>
                      <Icon name="spark" sm />{aiBusy ? "生成中…" : "生成并替换"}
                    </button>
                    <button type="button" className="mf-btn sm ghost" disabled={aiBusy} onClick={() => { setAiOpen(false); setAiErr(""); }}>取消</button>
                    <em>只改这一层的草稿，点「保存中间结果」后才生效</em>
                  </div>
                </div>
              ) : null}
              <textarea
                className="mf-textarea mf-say-text" rows={2} maxLength={90} value={cur.say || ""} disabled={disabled}
                placeholder="这一层要念出来的话（留空时按画面文字自动直读；「纯图形 / 装饰」类型留空则不念）"
                onChange={(e) => patchBlock(activeIdx, { say: e.target.value })}
              />
              <div className="mf-say-foot">
                <span className="mf-say-count">
                  {sayLen ? `${sayLen} 字 · 约 ${saySec.toFixed(1)} 秒` : "未填写，按画面文字直读"}
                </span>
              </div>
              <div className="mf-layer-row">
                <span className="mf-block-src">源图层 <code>{cur.name || "—"}</code></span>
                <span className="mf-block-geo">X {Math.round(bx * 100)}% · Y {Math.round(by * 100)}% · W {Math.round(bw * 100)}% · H {Math.round(bh * 100)}%</span>
                {curText ? <span className="mf-block-text" title={curText}>文字：{curText.length > 28 ? curText.slice(0, 28) + "…" : curText}</span> : null}
              </div>
            </div>
          </div>
        ) : (
          <div className="mf-inline-empty">还没有图层分组：请回到第 1 步「解析 SVG」重新解析，或检查 SVG 里是否有带 id / data-name 的顶层 &lt;g&gt; 图层。</div>
        )}

        <div className="mf-edit-card mf-theme-card">
          <div className="mf-edit-head">
            <strong>SVG 与主题</strong>
            <em>画面直接用 SVG 源文件里的矢量图层绘制，这里只决定成片里的明暗底与高亮配色</em>
          </div>
          <div className="mf-theme-grid">
            <Field label="整片主标题" hint="用于镜头列表与顶栏" count={`${(value.title || "").length} / 20`}>
              <input className="mf-input" maxLength={20} value={value.title || ""} disabled={disabled} placeholder="例如：传统方式 + AI 对话"
                onChange={(e) => onChange({ title: e.target.value })} />
            </Field>
            <div className="mf-theme-theme">
              <span className="mf-theme-label">明暗主题</span>
              <Seg value={value.theme === "light" ? "light" : "dark"} options={THEME_OPTS} disabled={disabled}
                onChange={(v) => onChange({ theme: v })} />
            </div>
            <div className="mf-theme-colors">
              {(["bg", "primary", "accent"] as const).map((key) => (
                <label className="mf-color-chip" key={key} title={key === "bg" ? "背景色 bg" : key === "primary" ? "主色 primary" : "强调色 accent"}>
                  <input type="color" value={validHex(palette[key], "#000000")} disabled={disabled} onChange={(e) => setPalette(key, e.target.value)} />
                  <span>{key === "bg" ? "背景" : key === "primary" ? "主色" : "强调"}</span>
                  <input className="mf-input mf-mono mf-color-hex" maxLength={7} value={palette[key]} disabled={disabled} spellCheck={false}
                    onChange={(e) => setPalette(key, e.target.value.trim())} />
                </label>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------ 第 3 步：舞台搭建编辑器 ------------------------------ */

export function BuildEditor({ value, onChange, disabled }: { value: SceneBuild; onChange: (patch: Partial<SceneBuild>) => void; disabled?: boolean }) {
  const pad = num(value.pad, 0.05);
  const gap = num(value.gap, 0.2);
  const radius = num(value.radius, 16);
  const bg = value.bg === "dim" || value.bg === "solid" ? value.bg : "blur";
  return (
    <div className="mf-edit-card">
      <RangeField label="四周留白" hint="SVG 画面在视频里缩进的比例" value={pad} min={0} max={0.14} step={0.005}
        display={`${Math.round(pad * 100)}%`} disabled={disabled} onChange={(v) => onChange({ pad: Math.round(v * 1000) / 1000 })} />
      <RangeField label="入场分散间距" hint="图层出现前从目标位置向画面外侧散开的距离；0 为原地落位" value={gap} min={0} max={1} step={0.02}
        display={gap <= 0.001 ? "原地落位" : `${Math.round(gap * 100)}%`} disabled={disabled} onChange={(v) => onChange({ gap: Math.round(v * 100) / 100 })} />
      <RangeField label="舞台圆角" hint="矢量舞台四角的圆角，0 为直角" value={radius} min={0} max={48} step={1}
        display={`${Math.round(radius)} px`} disabled={disabled} onChange={(v) => onChange({ radius: Math.round(v) })} />
      <div className="mf-edit-rows">
        <div className="mf-edit-row">
          <label>背景</label>
          <Seg value={bg} options={BG_OPTS} disabled={disabled} onChange={(v) => onChange({ bg: v })} />
          <span className="mf-edit-hint">SVG 模糊底：把整幅 SVG 放大模糊压暗当底；主色渐变 / 纯色：用主色与背景色铺底</span>
        </div>
      </div>
      <Check checked={value.chrome !== false} disabled={disabled} onChange={(v) => onChange({ chrome: v })}>
        显示页眉（素材名 + 页码）与分段进度条
      </Check>
    </div>
  );
}

/* ------------------------------ 第 4 步：分层入场编辑器 ------------------------------ */

export function EnterEditor({ value, onChange, disabled }: { value: SceneMotion; onChange: (patch: Partial<SceneMotion>) => void; disabled?: boolean }) {
  const speed = num(value.speed, 1);
  const cardStagger = num(value.cardStagger, 8);
  const cardEnter: SceneMotion["cardEnter"] =
    value.cardEnter === "zoom" || value.cardEnter === "fade" || value.cardEnter === "wipe" ? value.cardEnter : "rise";
  return (
    <div className="mf-edit-card">
      <div className="mf-edit-rows">
        <RangeField label="节奏倍率" hint="0.50×（慢）~ 2.00×（快）：同时加快或放慢所有入场动画，不影响镜头时长" value={speed} min={0.5} max={2} step={0.05}
          display={`${speed.toFixed(2)}×`} disabled={disabled} onChange={(v) => onChange({ speed: Math.round(v * 100) / 100 })} />
        <RangeField label="图层入场间隔" hint="相邻两层开始落位的间隔（帧）；开启逐层高亮时每层改为在讲到它的口播节拍开始落位（间隔由旁白时长决定），此项只影响关闭高亮时的片头入场" value={cardStagger} min={0} max={30} step={0.5}
          display={`${cardStagger.toFixed(1)} 帧`} disabled={disabled} onChange={(v) => onChange({ cardStagger: v })} />
        <div className="mf-edit-row">
          <label>入场方式</label>
          <Seg value={cardEnter} options={ENTER_OPTS} disabled={disabled} onChange={(v) => onChange({ cardEnter: v })} />
        </div>
        <div className="mf-edit-row">
          <label>镜头转场</label>
          <div className="mf-edit-checkwrap">
            <Check checked={value.transition !== "none"} disabled={disabled} onChange={(v) => onChange({ transition: v ? "fade" : "none" })}>切换镜头时叠化转场</Check>
          </div>
        </div>
      </div>
    </div>
  );
}
