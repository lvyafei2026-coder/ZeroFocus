import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import { createApi } from "./apiClient";
import "./editorStudio.css";

type Project = { stem: string; hasOriginal: boolean; hasBase: boolean; hasSrt: boolean; hasFinal: boolean; writing: boolean };
type Cue = { s: number; e: number; t: string };
const sortCues = (list: Cue[]) => [...list].sort((a, b) => a.s - b.s || a.e - b.e);
type ZoomPoint = { f: number; x: number; y: number };
type ZoomSettings = { scale: number; zoomIn: number; hold: number; zoomOut: number };
type FrameRange = { s: number; e: number };
type Overlay = { s: number; e: number; img: string; dur?: number };
type AudioClip = { name: string; size: number; dur: number };
type TaskState = { running: boolean; phase: string; log: string; done: boolean; error: string };
type EditorState = {
  projects: Project[];
  stem: string | null;
  info: { fps: number; frames: number; duration: number; width: number; height: number } | null;
  subtitles: Cue[];
  clicks: ZoomPoint[];
  zoomSettings: ZoomSettings;
  cuts: FrameRange[];
  overlays: Overlay[];
  hasSrt: boolean;
  hasFinal: boolean;
  writing: boolean;
  task: TaskState;
  audios: AudioClip[];
  audioChoice: string;
  subtitleStyle?: string;
  subtitleBg?: boolean;
};

type Tab = "subs" | "zoom" | "cuts" | "ov";
type TaskKind = "gensrt" | "burn" | "render" | "oneclick";
type LogLine = { t: string; text: string; warn?: boolean };

const EMPTY_TASK: TaskState = { running: false, phase: "", log: "", done: false, error: "" };
const DEFAULT_ZOOM: ZoomSettings = { scale: 1.75, zoomIn: 14, hold: 30, zoomOut: 20 };

const STEP_AT = [0, 0.2, 0.5, 0.82];
const GEN_TITLE: Record<TaskKind, string> = { gensrt: "正在识别字幕", burn: "正在烧录字幕", render: "正在完整重渲", oneclick: "正在成片" };
const GEN_DONE_TITLE: Record<TaskKind, string> = { gensrt: "字幕识别完成", burn: "字幕烧录完成", render: "完整重渲完成", oneclick: "成片已生成" };
const GEN_STEPS: Record<TaskKind, string[]> = {
  oneclick: ["合成缩放镜头", "烧录字幕与覆盖", "混入旁白音轨", "封装输出成片"],
  render: ["合成缩放镜头", "烧录字幕与覆盖", "混入旁白音轨", "封装输出成片"],
  burn: ["准备素材与配置", "烧录字幕与覆盖", "混入旁白音轨", "封装输出成片"],
  gensrt: ["准备识别音源", "加载语音模型", "识别旁白字幕", "写入字幕稿"],
};
const GEN_STAGE: Record<TaskKind, string[]> = {
  oneclick: ["合成缩放镜头…", "烧录字幕与覆盖…", "混入旁白音轨…", "封装输出成片…"],
  render: ["合成缩放镜头…", "烧录字幕与覆盖…", "混入旁白音轨…", "封装输出成片…"],
  burn: ["准备素材与配置…", "烧录字幕与覆盖…", "混入旁白音轨…", "封装输出成片…"],
  gensrt: ["准备识别音源…", "加载语音模型…", "识别旁白字幕…", "写入字幕稿…"],
};
const GEN_EXPECT: Record<TaskKind, number> = { gensrt: 18, burn: 22, render: 80, oneclick: 40 };

const ICONS = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4.2" height="15" rx="1.3"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.3"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  wave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 10v4M8 6v12M12 9v6M16 5v14M20 10v4"/></svg>',
  spark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/></svg>',
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m0 0L7 9m5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8m0-4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16m0 4v-4h-4"/></svg>',
  render: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>',
  save: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h11l3 3v15H5z"/><path d="M8 3v5h7V3M8 21v-7h8v7"/></svg>',
  cut: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="2.8"/><circle cx="6" cy="18" r="2.8"/><path d="M20 4L8.1 15.9M14.5 14.5L20 20M8.1 8.1L12 12"/></svg>',
};

function Ico({ html, spin }: { html: string; spin?: boolean }) {
  return <span className={spin ? "spin" : undefined} style={{ display: "inline-flex" }} dangerouslySetInnerHTML={{ __html: html }} />;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const pad2 = (n: number) => String(n).padStart(2, "0");

/* 预览字幕与成片烧录 (scripts/burn_subtitles.py 的 make_ass/wrap_cjk) 使用同一套字号、边距和折行算法 */
const NO_LINE_START = "，。、？！：；）》」』”’…—,.;:?!)]}";

function wrapCjk(text: string, fs: number, maxw: number, spacing = 0): string {
  const lines: string[] = [];
  for (const seg of text.split("\n")) {
    let cur = "", w = 0;
    for (const ch of seg) {
      const cw = fs * (ch.charCodeAt(0) < 0x2E80 ? 0.55 : 1.0) + spacing;
      if (w + cw > maxw && cur) {
        if (NO_LINE_START.includes(ch)) {
          lines.push(cur + ch);
          cur = ""; w = 0;
          continue;
        }
        lines.push(cur);
        cur = ""; w = 0;
      }
      cur += ch;
      w += cw;
    }
    lines.push(cur);
  }
  return lines.join("\n");
}

/* 按标点切割长字幕：优先在标点处分段，每段控制在单行容量内，帧区间按字宽比例自动分配 */
const SPLIT_ALL = "。！？!?；;…，,、：:\n";

function splitCueByPunctuation(cue: Cue, W: number, H: number, spacing: number): Cue[] | null {
  // 与 scripts/burn_subtitles.py 的 make_ass / wrap_cjk 同一套字号与行宽公式
  const fs = Math.round(Math.min(H * 66 / 1080, W * 0.058));
  const ml = Math.max(12, Math.round(W * 120 / 1920));
  const maxw = Math.max(fs * 4, W - 2 * ml) * 0.96; // 留少量余量，避免字体差异导致折行
  const cw = (ch: string) => fs * (ch.charCodeAt(0) < 0x2E80 ? 0.55 : 1.0) + spacing;
  const width = (s: string) => Array.from(s).reduce((a, ch) => a + cw(ch), 0);
  const raw = cue.t.replace(/\r/g, "").trim();
  if (!raw) return null;

  // 1) 标点处先切分，标点留在前一段末尾（避免出现在下一段开头）
  const segs: string[] = [];
  let cur = "";
  for (const ch of raw) {
    cur += ch;
    if (SPLIT_ALL.includes(ch)) {
      const seg = cur.trim();
      if (seg) segs.push(seg);
      cur = "";
    }
  }
  if (cur.trim()) segs.push(cur.trim());
  if (segs.length < 2 && width(raw) <= maxw) return null; // 既无标点又已是单行

  const chunks: string[] = [];
  if (width(raw) <= maxw) {
    // 本就是单行：按标点直接分成多条
    chunks.push(...segs);
  } else {
    // 超单行：按标点尽量打包到单行容量内；无标点的超长片段再按字宽均衡硬切
    let buf = "";
    for (const seg of segs) {
      if (buf && width(buf + seg) <= maxw) { buf += seg; continue; }
      if (buf) { chunks.push(buf); buf = ""; }
      if (width(seg) <= maxw) { buf = seg; continue; }
      const total = width(seg);
      const n = Math.max(1, Math.ceil(total / maxw));
      const avg = total / n;
      const pieces: string[] = [];
      let part = "", pw = 0, count = 0;
      for (const ch of seg) {
        const c = cw(ch);
        if (part && (pw + c > maxw || (pw >= avg && count < n - 1))) {
          // 避免标点被丢到下一段开头
          if (NO_LINE_START.includes(ch) && part.length > 1) {
            pieces.push(part.slice(0, -1));
            part = part.slice(-1);
            pw = cw(part);
          } else {
            pieces.push(part);
            part = "";
            pw = 0;
          }
          count++;
        }
        part += ch;
        pw += c;
      }
      if (part) pieces.push(part);
      chunks.push(...pieces.slice(0, -1));
      buf = pieces[pieces.length - 1] ?? "";
    }
    if (buf) chunks.push(buf);
  }
  if (chunks.length < 2) return null;

  // 2) 按字宽比例分配原字幕的帧区间，保证相邻连续、每段至少 1 帧
  const span = cue.e - cue.s;
  if (span < chunks.length) return null;
  const ws = chunks.map(width);
  const total = ws.reduce((a, b) => a + b, 0) || 1;
  const out: Cue[] = [];
  let cum = 0;
  for (let i = 0; i < chunks.length; i++) {
    cum += ws[i];
    const s = out.length ? out[out.length - 1].e : cue.s;
    const e = i === chunks.length - 1
      ? cue.e
      : clamp(Math.round(cue.s + span * cum / total), s + 1, cue.e - (chunks.length - 1 - i));
    out.push({ s, e, t: chunks[i] });
  }
  return out;
}

/* 与 scripts/burn_subtitles.py 的 SUBTITLE_STYLES 一一对应：均为无底板描边字幕 */
const SUB_STYLES = [
  { id: "classic", label: "纯净白字", font: "'Microsoft YaHei','PingFang SC',sans-serif", weight: 700, spacing: 0,
    color: "#ffffff", stroke: "rgba(0,0,0,.53)", back: "rgba(0,0,0,.31)", border: 3,
    highlight: "", highlightColor: "#ffe08a", bgColor: "rgba(0,0,0,.44)" },
  { id: "christmas", label: "圣诞暖金", font: "'Microsoft YaHei','PingFang SC',sans-serif", weight: 700, spacing: 1,
    color: "#ffd898", stroke: "rgba(90,18,32,.92)", back: "rgba(0,0,0,.28)", border: 3,
    highlight: "", highlightColor: "#ffe08a", bgColor: "rgba(40,10,18,.44)" },
  { id: "newyear", label: "粗黑体高亮", font: "SimHei,'Microsoft YaHei',sans-serif", weight: 700, spacing: 0,
    color: "#ffffff", stroke: "rgba(0,0,0,1)", back: "rgba(0,0,0,.44)", border: 4,
    highlight: "圣诞|新年|快乐|惊喜|AI|Agent|免费|福利", highlightColor: "#ffe08a", bgColor: "rgba(0,0,0,.44)" },
  { id: "cyber", label: "细体宽字距", font: "DengXian,'Microsoft YaHei',sans-serif", weight: 400, spacing: 2,
    color: "#f2f9ff", stroke: "rgba(0,0,0,.60)", back: "rgba(0,0,0,.25)", border: 2.5,
    highlight: "", highlightColor: "#ffe08a", bgColor: "rgba(4,12,20,.44)" },
] as const;

type SubStyle = (typeof SUB_STYLES)[number];

/* 用多向 text-shadow 模拟 ASS 描边 + 柔和投影，预览缩放时描边粗细等比缩放 */
function subStrokeShadow(stroke: string, width: number, back: string): string {
  const d = Math.max(0.8, width);
  const q = d * 0.72;
  return [
    `${-d}px 0 0 ${stroke}`, `${d}px 0 0 ${stroke}`,
    `0 ${-d}px 0 ${stroke}`, `0 ${d}px 0 ${stroke}`,
    `${-q}px ${-q}px 0 ${stroke}`, `${q}px ${-q}px 0 ${stroke}`,
    `${-q}px ${q}px 0 ${stroke}`, `${q}px ${q}px 0 ${stroke}`,
    `0 ${Math.max(1, d)}px ${Math.max(2, d * 2)}px ${back}`,
  ].join(",");
}

function assSubtitleLayout(W: number, H: number, phoneW: number, text: string, styleId: string, bg = false) {
  const st: SubStyle = SUB_STYLES.find((s) => s.id === styleId) ?? SUB_STYLES[1];
  const fsFull = Math.round(Math.min(H * 66 / 1080, W * 0.058));
  const mlFull = Math.max(12, Math.round(W * 120 / 1920));
  const maxwFull = Math.max(fsFull * 4, W - mlFull * 2);
  const scale = phoneW / W;
  return {
    fontSize: Math.max(6, fsFull * scale),
    letterSpacing: st.spacing * scale,
    maxWidth: maxwFull * scale,
    textShadow: subStrokeShadow(st.stroke, st.border * scale, st.back),
    bgPadding: `${(fsFull * 0.14 * scale).toFixed(2)}px ${(fsFull * 0.45 * scale).toFixed(2)}px`,
    bgRadius: `${(fsFull * 0.26 * scale).toFixed(2)}px`,
    style: st,
    lines: wrapCjk(text, fsFull, maxwFull, st.spacing).split("\n"),
  };
}

function renderSubLine(line: string, st: SubStyle) {
  const words = st.highlight ? st.highlight.split("|").filter(Boolean) : [];
  if (!words.length) return line;
  const pat = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
  return line.split(pat).map((part, i) =>
    words.includes(part)
      ? <b key={i} style={{ color: st.highlightColor, fontWeight: 700 }}>{part}</b>
      : <span key={i}>{part}</span>
  );
}
function fmtClock(sec: number) {
  sec = Math.max(0, sec || 0);
  return `${pad2(Math.floor(sec / 60))}:${pad2(Math.floor(sec % 60))}.${Math.floor((sec * 10) % 10)}`;
}
function fmtSize(bytes: number) {
  const kb = bytes / 1024;
  if (kb >= 1024) return `${(kb / 1024).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(kb))} KB`;
}
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const errText = (error: unknown, fallback: string) => (error instanceof Error ? error.message : fallback);

function zoomAtFrame(frame: number, points: ZoomPoint[], cfg: ZoomSettings, info: EditorState["info"]) {
  let best = { scale: 1, x: 50, y: 50 };
  const w = info?.width || 1;
  const h = info?.height || 1;
  for (const p of points) {
    const rel = frame - p.f;
    let k = 0;
    if (rel >= 0 && rel < cfg.zoomIn) k = easeInOut(rel / cfg.zoomIn);
    else if (rel >= cfg.zoomIn && rel < cfg.zoomIn + cfg.hold) k = 1;
    else if (rel >= cfg.zoomIn + cfg.hold && rel < cfg.zoomIn + cfg.hold + cfg.zoomOut) k = 1 - easeInOut((rel - cfg.zoomIn - cfg.hold) / cfg.zoomOut);
    const s = 1 + (cfg.scale - 1) * k;
    if (s > best.scale + 1e-4) {
      best = { scale: s, x: clamp((p.x / w) * 100, 0, 100), y: clamp((p.y / h) * 100, 0, 100) };
    }
  }
  return best;
}

function parsePctFromLog(log: string) {
  let best = 0;
  const re = /(\d{1,3}(?:\.\d+)?)\s*%/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(log))) {
    const v = parseFloat(m[1]);
    if (Number.isFinite(v) && v <= 100) best = Math.max(best, v / 100);
  }
  return best;
}

export default function VideoEditor({ servicePort, initialStem }: { servicePort: number; initialStem?: string | null }) {
  const api = useMemo(() => createApi(servicePort), [servicePort]);
  const base = api.base;

  const [data, setData] = useState<EditorState | null>(null);
  const [stem, setStem] = useState(initialStem ?? "");
  const [cues, setCues] = useState<Cue[]>([]);
  const [clicks, setClicks] = useState<ZoomPoint[]>([]);
  const [zoomCfg, setZoomCfg] = useState<ZoomSettings>(DEFAULT_ZOOM);
  const [cuts, setCuts] = useState<FrameRange[]>([]);
  const [overlays, setOverlays] = useState<Overlay[]>([]);
  const [audioChoice, setAudioChoice] = useState("");
  const [subtitleStyle, setSubtitleStyle] = useState("christmas");
  const [subtitleBg, setSubtitleBg] = useState(false);
  const [task, setTask] = useState<TaskState>(EMPTY_TASK);
  const [busy, setBusy] = useState(false);
  const [subsDirty, setSubsDirty] = useState(false);

  const [frameInt, setFrameInt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [tab, setTab] = useState<Tab>("subs");
  const [zoomMode, setZoomMode] = useState(false);
  const [showSubs, setShowSubs] = useState(true);
  const [sel, setSel] = useState<{ kind: Tab; index: number } | null>(null);

  const [subEdit, setSubEdit] = useState<number | null>(null);
  const [subText, setSubText] = useState("");
  const [subStart, setSubStart] = useState("0");
  const [subEnd, setSubEnd] = useState("90");

  const [cutStart, setCutStart] = useState("0");
  const [cutEnd, setCutEnd] = useState("30");

  const [ovEdit, setOvEdit] = useState<number | null>(null);
  const [ovStart, setOvStart] = useState("0");
  const [ovEnd, setOvEnd] = useState("90");
  const [ovFile, setOvFile] = useState<File | null>(null);
  const [ovName, setOvName] = useState("");
  const [ovPreview, setOvPreview] = useState("");
  const [ovDuration, setOvDuration] = useState(0);
  const [ovUploaded, setOvUploaded] = useState(false);

  const [recording, setRecording] = useState(false);
  const [audPlay, setAudPlay] = useState<{ name: string; playing: boolean; t: number; dur: number }>({ name: "", playing: false, t: 0, dur: 0 });
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [toast, setToast] = useState<{ text: string; warn?: boolean; show: boolean }>({ text: "", show: false });
  const [spinRefresh, setSpinRefresh] = useState(false);

  const [activeKind, setActiveKind] = useState<TaskKind | null>(null);
  const [modal, setModal] = useState<"gen" | "done" | null>(null);
  const [genPct, setGenPct] = useState(0);
  const [doneLogOpen, setDoneLogOpen] = useState(false);

  const [phoneSize, setPhoneSize] = useState({ w: 240, h: 426 });

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const vpRef = useRef<HTMLDivElement | null>(null);
  const phoneRef = useRef<HTMLDivElement | null>(null);
  const scrubRef = useRef<HTMLDivElement | null>(null);
  const lanesRef = useRef<HTMLDivElement | null>(null);
  const consoleRef = useRef<HTMLDivElement | null>(null);
  const subTextRef = useRef<HTMLTextAreaElement | null>(null);
  const audioPickerRef = useRef<HTMLInputElement | null>(null);
  const ovPickerRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const spinTimerRef = useRef<number | null>(null);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const ovObjUrlRef = useRef<string | null>(null);

  const stemRef = useRef(stem);
  const fpsRef = useRef(30);
  const totalRef = useRef(0);
  const frameIntRef = useRef(0);
  const taskLogRef = useRef("");
  const wasRunningRef = useRef(false);
  const taskKindRef = useRef<TaskKind>("oneclick");
  const activeKindRef = useRef<TaskKind | null>(null);
  const genStartRef = useRef(0);
  const scrubDragRef = useRef(false);
  const laneDragRef = useRef(false);
  const togglePlayRef = useRef<() => void>(() => {});
  const seekToFrameRef = useRef<(f: number) => void>(() => {});

  const project = useMemo(() => data?.projects.find((item) => item.stem === stem), [data, stem]);
  const info = data?.info ?? null;
  const fps = info?.fps || 30;
  const totalFrames = info?.frames || 0;
  const duration = info?.duration || 0;
  const hasVideo = Boolean(stem && project && (project.hasOriginal || project.hasBase));
  const videoUrl = stem ? `${base}/api/video?stem=${encodeURIComponent(stem)}&t=${1}` : "";
  const audios = data?.audios ?? [];
  const narration = audioChoice ? audios.find((a) => a.name === audioChoice) ?? null : null;

  useEffect(() => {
    stemRef.current = stem;
    fpsRef.current = fps;
    totalRef.current = totalFrames;
  }, [stem, fps, totalFrames]);

  useEffect(() => {
    if (tab !== "zoom") setZoomMode(false);
  }, [tab]);

  /* ---------------- log / toast ---------------- */
  const pushLog = useCallback((text: string, warn?: boolean) => {
    const d = new Date();
    const t = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    setLogs((cur) => {
      const last = cur[cur.length - 1];
      if (last && last.text === text && last.warn === warn && last.t === t) return cur;
      return [...cur.slice(-159), { t, text, warn }];
    });
  }, []);

  const notify = useCallback((text: string, opts?: { warn?: boolean; silentLog?: boolean }) => {
    if (!opts?.silentLog) pushLog(text, opts?.warn);
    setToast({ text, warn: opts?.warn, show: true });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast((cur) => ({ ...cur, show: false })), 2500);
  }, [pushLog]);

  useEffect(() => {
    if (consoleRef.current) consoleRef.current.scrollTop = consoleRef.current.scrollHeight;
  }, [logs]);

  const post = useCallback(async (path: string, body: unknown): Promise<any> => {
    const result = await api.post<any>(path, body);
    if (!result || result.ok === false) throw new Error((result && result.err) || "保存失败");
    return result;
  }, [api]);

  const saveSubtitleStyle = useCallback(async (style: string, bg = subtitleBg) => {
    if (!stem) return;
    setSubtitleStyle(style);
    setSubtitleBg(bg);
    try {
      await post("/api/subtitle-style", { stem, style, bg });
      const label = SUB_STYLES.find((s) => s.id === style)?.label ?? style;
      notify(`字幕样式已切换：${label}${bg ? " · 带底纹" : ""}`, { silentLog: true });
    } catch (e) {
      notify(errText(e, "保存字幕样式失败"), { warn: true });
    }
  }, [stem, subtitleBg, post, notify]);

  const revokeOvObjectUrl = useCallback(() => {
    if (ovObjUrlRef.current) {
      URL.revokeObjectURL(ovObjUrlRef.current);
      ovObjUrlRef.current = null;
    }
  }, []);

  /* ---------------- load ---------------- */
  const load = useCallback(async (selected?: string, opts?: { silent?: boolean; toast?: string; log?: boolean }) => {
    setBusy(true);
    try {
      const path = selected ? `/api/state?stem=${encodeURIComponent(selected)}` : "/api/state";
      const next = await api.get<EditorState>(path);
      setData(next);
      setStem(next.stem ?? "");
      setCues(sortCues(next.subtitles ?? []));
      setSubsDirty(false);
      setClicks(next.clicks ?? []);
      setZoomCfg(next.zoomSettings ?? DEFAULT_ZOOM);
      setCuts(next.cuts ?? []);
      setOverlays(next.overlays ?? []);
      setAudioChoice(next.audioChoice ?? "");
      setSubtitleStyle(next.subtitleStyle ?? "christmas");
      setSubtitleBg(!!next.subtitleBg);
      setTask(next.task ?? EMPTY_TASK);
      setSubEdit(null);
      setSubText("");
      setSel(null);
      setOvEdit(null);
      setOvFile(null);
      setOvName("");
      setOvUploaded(false);
      setOvDuration(0);
      setOvPreview("");
      revokeOvObjectUrl();
      setOvStart("0");
      setOvEnd("90");
      setZoomMode(false);
      setFrameInt(0);
      frameIntRef.current = 0;
      setPlaying(false);
      const v = videoRef.current;
      if (v) { try { v.pause(); v.currentTime = 0; } catch { /* ignore */ } }
      if (opts?.log !== false) {
        pushLog(next.stem
          ? `已加载项目 ${next.stem}（${next.projects.length} 个本地项目 · ${next.audios?.length ?? 0} 个音频素材）`
          : "还没有可剪辑的视频项目");
      }
      if (opts?.toast) notify(opts.toast, { silentLog: true });
      else if (!opts?.silent) notify(next.stem ? "项目已加载" : "还没有可剪辑的视频项目", { silentLog: true });
    } catch (error) {
      notify(errText(error, "无法连接本地处理服务"), { warn: true });
    } finally {
      setBusy(false);
    }
  }, [api, notify, pushLog, revokeOvObjectUrl]);

  useEffect(() => { void load(initialStem ?? undefined, { silent: true, log: true }); }, [load, initialStem]);

  /* ---------------- task polling ---------------- */
  useEffect(() => {
    const timer = window.setInterval(async () => {
      try {
        const next = await api.get<TaskState>("/api/task");
        setTask(next);
        const prevLog = taskLogRef.current;
        if (next.log && next.log !== prevLog) {
          if (prevLog && next.log.startsWith(prevLog)) {
            next.log.slice(prevLog.length).split("\n").map((l) => l.trim()).filter(Boolean).forEach((l) => pushLog(l));
          } else if (!prevLog || next.log.length < prevLog.length) {
            next.log.split("\n").map((l) => l.trim()).filter(Boolean).slice(-40).forEach((l) => pushLog(l));
          }
          taskLogRef.current = next.log;
        }
        if (!wasRunningRef.current && next.running) {
          wasRunningRef.current = true;
          if (!activeKindRef.current) {
            activeKindRef.current = "oneclick";
            taskKindRef.current = "oneclick";
            setActiveKind("oneclick");
          }
        } else if (wasRunningRef.current && !next.running) {
          wasRunningRef.current = false;
          const kind = activeKindRef.current ?? taskKindRef.current;
          const quick = Date.now() - genStartRef.current < 350 && !next.error;
          if (!quick) void load(stemRef.current || undefined, { silent: true, log: false });
          if (next.error) {
            setActiveKind(null);
            activeKindRef.current = null;
            setModal(null);
            notify(`处理失败：${next.error}`, { warn: true, silentLog: true });
          } else if (next.done && !quick) {
            if (kind === "gensrt") {
              setActiveKind(null);
              activeKindRef.current = null;
              setModal(null);
              setTab("subs");
              notify("字幕识别完成，字幕稿已刷新");
            } else {
              setGenPct(1);
              setModal("done");
              setDoneLogOpen(false);
              notify(kind === "burn" ? "字幕烧录完成" : kind === "render" ? "完整重渲完成" : "一键成片完成");
            }
          }
        }
      } catch { /* 服务重连时保留上一次任务状态 */ }
    }, 500);
    return () => window.clearInterval(timer);
  }, [api, load, notify, pushLog]);

  /* ---------------- frame sync with real video ---------------- */
  useEffect(() => {
    let raf = 0;
    const tick = () => {
      const v = videoRef.current;
      if (v && !v.seeking) {
        const maxF = Math.max(0, totalRef.current - 1);
        const f = clamp(Math.floor(v.currentTime * fpsRef.current + 0.0001), 0, maxF);
        if (f !== frameIntRef.current) {
          frameIntRef.current = f;
          setFrameInt(f);
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  /* ---------------- phone fitting ---------------- */
  const aspect = info && info.width && info.height ? info.width / info.height : 9 / 16;
  useEffect(() => {
    const vp = vpRef.current;
    if (!vp) return;
    const fit = () => {
      const availW = Math.max(80, vp.clientWidth - 40);
      const availH = Math.max(120, vp.clientHeight - 28);
      let h = availH;
      let w = h * aspect;
      if (w > availW) { w = availW; h = w / aspect; }
      setPhoneSize({ w: Math.round(w), h: Math.round(h) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(vp);
    return () => ro.disconnect();
  }, [aspect, hasVideo]);

  /* ---------------- modal progress ---------------- */
  useEffect(() => {
    if (modal !== "gen" || !task.running) return;
    const kind = activeKindRef.current ?? taskKindRef.current;
    const T = GEN_EXPECT[kind];
    const id = window.setInterval(() => {
      const elapsed = (Date.now() - genStartRef.current) / 1000;
      const pseudo = 0.94 * (1 - Math.exp(-elapsed / T));
      const real = parsePctFromLog(task.log);
      setGenPct((cur) => {
        if (cur >= 1) return cur;
        return clamp(Math.max(cur, pseudo, real), 0, 0.985);
      });
    }, 250);
    return () => window.clearInterval(id);
  }, [modal, task.running, task.log]);

  /* ---------------- cleanup ---------------- */
  useEffect(() => () => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    if (spinTimerRef.current) window.clearTimeout(spinTimerRef.current);
    if (recorderRef.current && recorderRef.current.state === "recording") {
      try { recorderRef.current.stop(); } catch { /* ignore */ }
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    audioElRef.current?.pause();
    if (ovObjUrlRef.current) URL.revokeObjectURL(ovObjUrlRef.current);
  }, []);

  /* ---------------- derive ---------------- */
  const pct = useCallback((f: number) => (totalFrames ? clamp(f / totalFrames, 0, 1) * 100 : 0), [totalFrames]);
  const barStyle = useCallback((s: number, e: number) => {
    const left = pct(s);
    const width = Math.max(0.35, pct(e) - left);
    return { left: `${left.toFixed(3)}%`, width: `${width.toFixed(3)}%` };
  }, [pct]);

  const playPct = totalFrames > 1 ? clamp(frameInt / (totalFrames - 1), 0, 1) * 100 : 0;
  const zoomPreview = useMemo(() => zoomAtFrame(frameInt, clicks, zoomCfg, info), [frameInt, clicks, zoomCfg, info]);
  const activeCue = cues.find((c) => frameInt >= c.s && frameInt < c.e) ?? null;
  const previewSub = useMemo(
    () => assSubtitleLayout(info?.width || 720, info?.height || 1280, phoneSize.w, activeCue?.t ?? "", subtitleStyle, subtitleBg),
    [info?.width, info?.height, phoneSize.w, activeCue?.t, subtitleStyle, subtitleBg]
  );
  const activeCut = cuts.find((c) => frameInt >= c.s && frameInt < c.e) ?? null;
  const activeOverlay = [...overlays].reverse().find((o) => frameInt >= o.s && frameInt < o.e) ?? null;
  const sortedZoom = useMemo(() => clicks.map((p, index) => ({ ...p, index })).sort((a, b) => a.f - b.f), [clicks]);

  const ticks = useMemo(() => {
    if (!totalFrames || duration <= 0) return [] as { s: number; left: string; major: boolean }[];
    const steps = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600];
    const step = steps.find((st) => duration / st <= 28) ?? 600;
    const out: { s: number; left: string; major: boolean }[] = [];
    let idx = 0;
    for (let s = 0; s <= duration + 0.0001; s += step, idx++) {
      out.push({ s: Math.round(s), left: ((s / duration) * 100).toFixed(3), major: idx % 2 === 0 });
    }
    return out;
  }, [duration, totalFrames]);

  const overlayUrl = useCallback((img: string) => `${base}/api/image?name=${encodeURIComponent(img)}`, [base]);

  const runningKind = task.running ? activeKind : null;
  const modalKind = activeKind ?? taskKindRef.current;
  const genSteps = GEN_STEPS[modalKind];
  const genStageList = GEN_STAGE[modalKind];
  let genStageText = genStageList[0];
  for (let i = 0; i < STEP_AT.length; i++) if (genPct >= STEP_AT[i]) genStageText = genStageList[i];
  const consoleHead = task.running ? (task.phase || "正在处理…") : task.error ? "处理失败" : task.done ? "最近任务已完成" : "处理服务就绪";

  /* ---------------- playback ---------------- */
  const seekToFrame = useCallback((target: number) => {
    const maxF = Math.max(0, totalRef.current - 1);
    const f = clamp(Math.round(target), 0, maxF);
    frameIntRef.current = f;
    setFrameInt(f);
    const v = videoRef.current;
    if (v) {
      const t = f / fpsRef.current;
      const maxT = Number.isFinite(v.duration) && v.duration > 0 ? Math.max(0, v.duration - 0.001) : t;
      try { v.currentTime = Math.min(t, maxT); } catch { /* ignore */ }
    }
  }, []);
  seekToFrameRef.current = seekToFrame;

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) { notify("当前项目没有可预览的视频", { warn: true }); return; }
    if (v.paused) {
      if (totalRef.current > 0 && v.currentTime >= Math.max(0, totalRef.current - 1) / fpsRef.current - 0.05) {
        try { v.currentTime = 0; } catch { /* ignore */ }
      }
      void v.play().then(() => setPlaying(true)).catch((e) => notify(errText(e, "无法播放视频"), { warn: true }));
    } else {
      v.pause();
      setPlaying(false);
    }
  }, [notify]);
  togglePlayRef.current = togglePlay;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = ((e.target as HTMLElement)?.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.code === "Space") { e.preventDefault(); togglePlayRef.current(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); seekToFrameRef.current(frameIntRef.current - 1); }
      else if (e.key === "ArrowRight") { e.preventDefault(); seekToFrameRef.current(frameIntRef.current + 1); }
      else if (e.key === "Escape") {
        if (modal) setModal(null);
        else if (zoomMode) setZoomMode(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modal, zoomMode]);

  const onVideoMeta = () => {
    frameIntRef.current = 0;
    setFrameInt(0);
    setPlaying(false);
  };

  const scrubFromX = (clientX: number) => {
    const el = scrubRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const ratio = clamp((clientX - r.left) / r.width, 0, 1);
    seekToFrame(ratio * Math.max(0, totalRef.current - 1));
  };
  const onScrubDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!videoRef.current) return;
    scrubDragRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    scrubFromX(e.clientX);
  };
  const onScrubMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (scrubDragRef.current) scrubFromX(e.clientX);
  };
  const endScrub = () => { scrubDragRef.current = false; };

  const laneFromX = (clientX: number) => {
    const el = lanesRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const ratio = clamp((clientX - r.left) / r.width, 0, 1);
    seekToFrame(ratio * Math.max(0, totalRef.current - 1));
  };
  const onLanesDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest(".bar,.mk-zoom")) return;
    if (!totalRef.current) return;
    laneDragRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    setSel(null);
    laneFromX(e.clientX);
  };
  const onLanesMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (laneDragRef.current) laneFromX(e.clientX);
  };
  const endLanes = () => { laneDragRef.current = false; };

  /* ---------------- persist helpers ---------------- */
  const persist = async (kind: "clicks" | "cuts" | "overlays", value: ZoomPoint[] | FrameRange[] | Overlay[]) => {
    if (!stem) return;
    try {
      await post(`/api/${kind}`, kind === "overlays" ? { stem, items: value } : { stem, [kind]: value });
    } catch (error) {
      notify(errText(error, "保存失败"), { warn: true });
      void load(stem, { silent: true, log: false });
    }
  };

  /* ---------------- narration / audio library ---------------- */
  const stopAudioPreview = () => {
    if (audioElRef.current) {
      audioElRef.current.onended = null;
      audioElRef.current.ontimeupdate = null;
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    setAudPlay({ name: "", playing: false, t: 0, dur: 0 });
  };

  const toggleAudioPlay = (clip: AudioClip) => {
    if (audPlay.name === clip.name && audPlay.playing) {
      audioElRef.current?.pause();
      setAudPlay((p) => ({ ...p, playing: false }));
      return;
    }
    if (audioElRef.current) {
      audioElRef.current.onended = null;
      audioElRef.current.ontimeupdate = null;
      audioElRef.current.pause();
      audioElRef.current = null;
    }
    const a = new Audio(`${base}/api/audio/file?name=${encodeURIComponent(clip.name)}`);
    audioElRef.current = a;
    a.ontimeupdate = () => setAudPlay((p) => (p.name === clip.name ? { ...p, t: a.currentTime } : p));
    a.onended = () => setAudPlay({ name: "", playing: false, t: 0, dur: 0 });
    setAudPlay({ name: clip.name, playing: true, t: 0, dur: clip.dur || 0 });
    void a.play().catch((e) => {
      setAudPlay({ name: "", playing: false, t: 0, dur: 0 });
      notify(errText(e, "音频试听失败"), { warn: true });
    });
  };

  const chooseAudio = async (name: string) => {
    if (!stem) { notify("请先选择视频项目", { warn: true }); return; }
    if (name === audioChoice) return;
    try {
      await post("/api/audio/select", { stem, audio: name });
      setAudioChoice(name);
      notify(name ? `旁白来源已切换为：${name}` : "已恢复使用视频原声");
    } catch (error) {
      notify(errText(error, "选择音频失败"), { warn: true });
    }
  };

  const syncAudioState = async () => {
    try {
      const next = await api.get<EditorState>(stem ? `/api/state?stem=${encodeURIComponent(stem)}` : "/api/state");
      setData(next);
      setAudioChoice(next.audioChoice ?? "");
      if (next.stem) setStem(next.stem);
    } catch { /* ignore */ }
  };

  const refreshAudios = async () => {
    setSpinRefresh(true);
    if (spinTimerRef.current) window.clearTimeout(spinTimerRef.current);
    spinTimerRef.current = window.setTimeout(() => setSpinRefresh(false), 700);
    try {
      const res = await api.get<{ clips: AudioClip[] }>("/api/audio/list");
      const clips = res.clips ?? [];
      setData((cur) => (cur ? { ...cur, audios: clips } : cur));
      pushLog(`音频库已刷新，共 ${clips.length} 个文件`);
      notify(`音频库已刷新 · ${clips.length} 个文件`, { silentLog: true });
    } catch (error) {
      notify(errText(error, "刷新音频库失败"), { warn: true });
    }
  };

  const uploadAudioBlob = async (blob: Blob, name: string) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("读取音频失败")));
      reader.onerror = () => reject(new Error("读取音频失败"));
      reader.readAsDataURL(blob);
    });
    const result = await post("/api/audio/upload", { data: dataUrl, name });
    await syncAudioState();
    pushLog(`音频已保存：${result.name}`);
    return result;
  };

  const uploadAudioFiles = async (files: File[]) => {
    setBusy(true);
    let okCount = 0;
    try {
      for (const f of files) {
        try {
          const r = await uploadAudioBlob(f, f.name);
          okCount++;
          notify(`音频已保存：${r.name}`, { silentLog: true });
        } catch (error) {
          notify(errText(error, `上传音频失败：${f.name}`), { warn: true });
        }
      }
      if (okCount) notify(`已添加 ${okCount} 个音频文件`, { silentLog: true });
    } finally { setBusy(false); }
  };

  const deleteAudio = async (audio: AudioClip) => {
    if (!window.confirm(`确定删除音频素材「${audio.name}」吗？如果有项目正在使用它，将自动切回视频原声。`)) return;
    setBusy(true);
    try {
      if (audPlay.name === audio.name) stopAudioPreview();
      await post("/api/audio/delete", { name: audio.name });
      await syncAudioState();
      notify(`已删除音频素材：${audio.name}`);
    } catch (error) {
      notify(errText(error, "删除音频失败"), { warn: true });
    } finally { setBusy(false); }
  };

  const toastSafe = (text: string) => {
    setToast({ text, show: true });
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast((cur) => ({ ...cur, show: false })), 2500);
  };

  const startRecording = async () => {
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error("当前环境不支持麦克风录音");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
      const mimeType = candidates.find((mime) => MediaRecorder.isTypeSupported(mime)) || "";
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data); };
      recorder.onstop = async () => {
        const mime = recorder.mimeType || "audio/webm";
        const extension = mime.includes("mp4") ? ".m4a" : mime.includes("ogg") ? ".ogg" : ".webm";
        const blob = new Blob(chunksRef.current, { type: mime });
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setRecording(false);
        if (!blob.size) { notify("录音为空，请重试", { warn: true }); return; }
        setBusy(true);
        try {
          const r = await uploadAudioBlob(blob, `录音${extension}`);
          notify(`录音已保存：${r.name}`, { silentLog: true });
        } catch (error) {
          notify(errText(error, "保存录音失败"), { warn: true });
        } finally { setBusy(false); }
      };
      recorder.start(200);
      setRecording(true);
      pushLog("开始录制旁白，点击「停止并保存」结束");
      toastSafe("正在录音…");
    } catch (error) {
      notify(errText(error, "无法启动麦克风录音"), { warn: true });
    }
  };

  const toggleRecording = () => {
    if (recording) {
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    } else {
      void startRecording();
    }
  };

  /* ---------------- task / render ---------------- */
  const saveSubsOnly = async () => {
    if (!stem) throw new Error("请先选择视频项目");
    return await post("/api/subtitles", { stem, fps, subtitles: cues });
  };
  const saveBeforeTask = async () => {
    if (!stem) throw new Error("请先选择视频项目");
    await saveSubsOnly();
    await post("/api/clicks", { stem, clicks });
    await post("/api/cuts", { stem, cuts });
    await post("/api/overlays", { stem, items: overlays });
    setSubsDirty(false);
  };

  const startTask = async (kind: TaskKind) => {
    if (!stem || busy || task.running) return;
    if (project?.writing) { notify("视频仍在录制或写入中，请完成后再处理", { warn: true }); return; }
    if (kind === "gensrt" && (data?.hasSrt || cues.length) && !window.confirm("自动识别会覆盖当前字幕稿，确定继续吗？")) return;
    if (kind === "burn" && !data?.hasSrt && !cues.length) { notify("还没有字幕稿，先识别或保存字幕", { warn: true }); return; }
    setBusy(true);
    taskKindRef.current = kind;
    activeKindRef.current = kind;
    setActiveKind(kind);
    taskLogRef.current = "";
    wasRunningRef.current = true;
    genStartRef.current = Date.now();
    setGenPct(0.02);
    try {
      if (kind !== "gensrt") await saveBeforeTask();
      await post(`/api/${kind}`, { stem });
      setModal("gen");
      setDoneLogOpen(false);
      pushLog(kind === "gensrt" ? "已提交自动字幕识别任务" : kind === "burn" ? "已提交字幕烧录任务" : kind === "render" ? "已提交完整重渲任务" : "已提交一键成片任务");
      setTask((cur) => ({ ...cur, running: true, phase: "任务已提交", error: "", done: false, log: cur.log }));
    } catch (error) {
      wasRunningRef.current = false;
      activeKindRef.current = null;
      setActiveKind(null);
      setModal(null);
      notify(errText(error, "任务提交失败"), { warn: true });
    } finally { setBusy(false); }
  };

  const closeModal = () => {
    const running = modal === "gen" && task.running;
    setModal(null);
    if (running) {
      pushLog("已收起进度面板，任务仍在后台运行，完成后会弹出成片结果");
      toastSafe("进度面板已收起，任务仍在后台运行");
    }
  };

  const reloadProject = async () => {
    await load(stem || undefined, { silent: true, log: false });
    notify("已刷新项目状态", { silentLog: true });
  };

  /* ---------------- subtitles ---------------- */
  const resetSubForm = () => {
    setSubEdit(null);
    setSubText("");
    const s = frameIntRef.current;
    const nextEnd = totalRef.current > 0
      ? Math.min(Math.max(0, totalRef.current - 1), s + Math.max(1, Math.round(fpsRef.current * 2)))
      : s + 60;
    setSubStart(String(s));
    setSubEnd(String(Math.max(s + 1, nextEnd)));
  };

  const selectSub = (index: number) => {
    const cue = cues[index];
    if (!cue) return;
    setTab("subs");
    setSel({ kind: "subs", index });
    setSubEdit(index);
    setSubText(cue.t);
    setSubStart(String(cue.s));
    setSubEnd(String(cue.e));
    seekToFrame(cue.s);
  };

  const validateSubRange = (): { s: number; e: number } | null => {
    if (subStart.trim() === "" || subEnd.trim() === "") { notify("起止帧请填写整数", { warn: true }); return null; }
    const si = Number(subStart);
    const ei = Number(subEnd);
    if (!Number.isInteger(si) || !Number.isInteger(ei)) { notify("起止帧请填写整数", { warn: true }); return null; }
    if (si < 0) { notify("起始帧不能小于 0", { warn: true }); return null; }
    if (ei <= si) { notify("结束帧需要大于起始帧", { warn: true }); return null; }
    return { s: si, e: ei };
  };

  const saveSubEdit = () => {
    if (subEdit === null) return;
    const text = subText.trim();
    if (!text) { notify("请先输入字幕文本", { warn: true }); subTextRef.current?.focus(); return; }
    const range = validateSubRange();
    if (!range) return;
    const old = cues[subEdit];
    if (!old) return;
    const updated: Cue = { ...old, s: range.s, e: range.e, t: text };
    const next = sortCues(cues.map((cue, i) => (i === subEdit ? updated : cue)));
    setCues(next);
    setSubsDirty(true);
    setSel({ kind: "subs", index: next.indexOf(updated) });
    notify(`字幕已修改 · 帧 ${range.s} – ${range.e}`);
    resetSubForm();
  };

  const addSub = () => {
    const text = subText.trim();
    if (!text) { notify("请先输入字幕文本", { warn: true }); subTextRef.current?.focus(); return; }
    const range = validateSubRange();
    if (!range) return;
    const added: Cue = { s: range.s, e: range.e, t: text };
    const next = sortCues([...cues, added]);
    setCues(next);
    setSubsDirty(true);
    setSel({ kind: "subs", index: next.indexOf(added) });
    notify(`已添加字幕 · 帧 ${range.s} – ${range.e}`);
    resetSubForm();
  };

  const deleteSub = (index: number) => {
    setCues((cur) => cur.filter((_, i) => i !== index));
    setSubsDirty(true);
    if (subEdit === index) resetSubForm();
    else if (subEdit !== null && subEdit > index) setSubEdit(subEdit - 1);
    setSel((cur) => {
      if (cur?.kind !== "subs") return cur;
      if (cur.index === index) return null;
      return cur.index > index ? { ...cur, index: cur.index - 1 } : cur;
    });
    notify("已移除字幕", { silentLog: true });
  };

  const splitSub = async (index: number) => {
    const cue = cues[index];
    if (!cue) return;
    if (subEdit === index && (subText.trim() !== cue.t || subStart !== String(cue.s) || subEnd !== String(cue.e))) {
      notify("这条字幕有未保存的修改，请先点「保存修改」再切割", { warn: true });
      return;
    }
    const st = SUB_STYLES.find((s) => s.id === subtitleStyle) ?? SUB_STYLES[1];
    const parts = splitCueByPunctuation(cue, info?.width || 720, info?.height || 1280, st.spacing);
    if (!parts) {
      notify("这条字幕没有可切割的标点，或帧数不足以分段", { warn: true });
      return;
    }
    const next = sortCues([...cues.slice(0, index), ...parts, ...cues.slice(index + 1)]);
    setCues(next);
    // 直接用切割后的第一段更新选中与表单（不能用 selectSub，它读的是切割前的旧 cues）
    const first = parts[0];
    const firstIdx = next.indexOf(first);
    setTab("subs");
    setSel({ kind: "subs", index: firstIdx });
    setSubEdit(firstIdx);
    setSubText(first.t);
    setSubStart(String(first.s));
    setSubEnd(String(first.e));
    seekToFrame(first.s);
    try {
      if (stem) await post("/api/subtitles", { stem, fps, subtitles: next });
      setSubsDirty(false);
      notify(`已切割为 ${parts.length} 段并保存 · 帧 ${first.s} – ${parts[parts.length - 1].e}（均单行显示）`);
    } catch (error) {
      setSubsDirty(true);
      notify(errText(error, "切割已生效但保存失败，请点「保存字幕」"), { warn: true });
    }
  };

  const saveSubs = async () => {
    if (!stem) return;
    setBusy(true);
    try {
      const result = await saveSubsOnly();
      setSubsDirty(false);
      pushLog(`字幕已保存，共 ${result.count ?? cues.length} 条`);
      notify(`字幕已保存 · ${result.count ?? cues.length} 条`, { silentLog: true });
      setData((cur) => (cur ? { ...cur, hasSrt: true } : cur));
    } catch (error) {
      notify(errText(error, "保存字幕失败"), { warn: true });
    } finally { setBusy(false); }
  };

  const saveAll = async () => {
    if (!stem) return;
    setBusy(true);
    try {
      await saveBeforeTask();
      pushLog("全部修改已保存（字幕 / 缩放点 / 删除片段 / 图片覆盖）");
      notify("全部修改已保存", { silentLog: true });
      setData((cur) => (cur ? { ...cur, hasSrt: cur.hasSrt || cues.length > 0 } : cur));
    } catch (error) {
      notify(errText(error, "保存失败"), { warn: true });
    } finally { setBusy(false); }
  };

  /* ---------------- zoom points ---------------- */
  const addZoomPoint = (x: number, y: number) => {
    const f = frameIntRef.current;
    const point: ZoomPoint = { f, x: Math.round(x), y: Math.round(y) };
    const next = [...clicks, point].sort((a, b) => a.f - b.f);
    setClicks(next);
    void persist("clicks", next);
    setTab("zoom");
    pushLog(`添加缩放点：帧 ${point.f}，坐标 ${point.x},${point.y}`);
    notify(`已添加缩放点 · 帧 ${point.f} · 坐标 ${point.x},${point.y}`, { silentLog: true });
  };

  const pickZoomPoint = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!zoomMode) return;
    const host = phoneRef.current;
    if (!host) return;
    const rect = host.getBoundingClientRect();
    const vw = info?.width || videoRef.current?.videoWidth || rect.width;
    const vh = info?.height || videoRef.current?.videoHeight || rect.height;
    const scale = Math.min(rect.width / vw, rect.height / vh);
    const dw = vw * scale;
    const dh = vh * scale;
    const x = (e.clientX - rect.left - (rect.width - dw) / 2) / scale;
    const y = (e.clientY - rect.top - (rect.height - dh) / 2) / scale;
    if (x < 0 || y < 0 || x > vw || y > vh) return;
    addZoomPoint(x, y);
    setZoomMode(false);
  };

  const addZoomCenter = () => {
    if (!info) { notify("请先选择并加载一个视频项目", { warn: true }); return; }
    addZoomPoint(info.width / 2, info.height / 2);
  };

  const selectZoom = (index: number) => {
    const p = clicks[index];
    if (!p) return;
    setTab("zoom");
    setSel({ kind: "zoom", index });
    seekToFrame(p.f);
  };

  const deleteZoom = (index: number) => {
    const next = clicks.filter((_, i) => i !== index);
    setClicks(next);
    setSel((cur) => (cur?.kind === "zoom" && cur.index === index ? null : cur));
    void persist("clicks", next);
    notify("已移除缩放点", { silentLog: true });
  };

  const saveZoom = async () => {
    const scale = Number(zoomCfg.scale);
    const zoomIn = Number(zoomCfg.zoomIn);
    const hold = Number(zoomCfg.hold);
    const zoomOut = Number(zoomCfg.zoomOut);
    if (!Number.isFinite(scale) || scale < 1 || scale > 3) { notify("缩放倍率需在 1 – 3 之间", { warn: true }); return; }
    if (![zoomIn, hold, zoomOut].every((v) => Number.isInteger(v) && v >= 1 && v <= 300)) {
      notify("时长请填写 1 – 300 之间的整数帧", { warn: true });
      return;
    }
    setBusy(true);
    try {
      const next = { scale: Math.round(scale * 100) / 100, zoomIn, hold, zoomOut };
      const result = await post("/api/zoom-settings", { settings: next });
      setZoomCfg(result.settings ?? next);
      pushLog(`缩放设置已保存：${next.scale}× / 推近 ${zoomIn} 帧 / 停留 ${hold} 帧 / 拉远 ${zoomOut} 帧`);
      notify("缩放设置已保存到本机 config.json", { silentLog: true });
    } catch (error) {
      notify(errText(error, "缩放参数保存失败"), { warn: true });
    } finally { setBusy(false); }
  };

  /* ---------------- cuts ---------------- */
  const addCut = () => {
    const s = Number(cutStart);
    const e = Number(cutEnd);
    if (!Number.isInteger(s) || !Number.isInteger(e)) { notify("起止帧请填写整数", { warn: true }); return; }
    if (s < 0) { notify("起始帧不能小于 0", { warn: true }); return; }
    if (e <= s) { notify("结束帧需要大于起始帧", { warn: true }); return; }
    if (totalFrames && e >= totalFrames) { notify(`结束帧需小于总帧数 ${totalFrames}`, { warn: true }); return; }
    const overlap = cuts.find((c) => s < c.e && e > c.s);
    if (overlap) { notify(`与已有删除片段重叠（帧 ${overlap.s} – ${overlap.e}）`, { warn: true }); return; }
    const next = [...cuts, { s, e }].sort((a, b) => a.s - b.s);
    setCuts(next);
    void persist("cuts", next);
    pushLog(`添加删除片段：帧 ${s} – ${e}（${e - s} 帧）`);
    notify(`已添加删除片段 · 帧 ${s} – ${e}`, { silentLog: true });
  };

  const selectCut = (index: number) => {
    const c = cuts[index];
    if (!c) return;
    setTab("cuts");
    setSel({ kind: "cuts", index });
    seekToFrame(c.s);
  };

  const deleteCut = (index: number) => {
    const next = cuts.filter((_, i) => i !== index);
    setCuts(next);
    setSel((cur) => (cur?.kind === "cuts" && cur.index === index ? null : cur));
    void persist("cuts", next);
    notify("已移除删除片段", { silentLog: true });
  };

  /* ---------------- overlays ---------------- */
  const resetOvForm = () => {
    setOvEdit(null);
    setOvName("");
    setOvFile(null);
    setOvUploaded(false);
    setOvDuration(0);
    setOvPreview("");
    revokeOvObjectUrl();
    const s = frameIntRef.current;
    const nextEnd = totalRef.current > 0
      ? Math.min(Math.max(0, totalRef.current - 1), s + Math.max(1, Math.round(fpsRef.current * 3)))
      : s + 90;
    setOvStart(String(s));
    setOvEnd(String(Math.max(s + 1, nextEnd)));
  };

  const selectOverlay = (index: number) => {
    const o = overlays[index];
    if (!o) return;
    setTab("ov");
    setSel({ kind: "ov", index });
    setOvEdit(index);
    setOvName(o.img);
    setOvFile(null);
    setOvDuration(o.dur || 0);
    setOvPreview(`${overlayUrl(o.img)}&t=${Date.now()}`);
    setOvUploaded(true);
    setOvStart(String(o.s));
    setOvEnd(String(o.e));
    seekToFrame(o.s);
    pushLog(`已选中图片覆盖：${o.img}，可修改起止帧或更换图片后保存`);
  };

  const cancelOvEdit = () => {
    resetOvForm();
    setSel(null);
  };

  const chooseOvFile = (file: File) => {
    revokeOvObjectUrl();
    const url = URL.createObjectURL(file);
    ovObjUrlRef.current = url;
    setOvFile(file);
    setOvName("");
    setOvUploaded(false);
    setOvDuration(0);
    setOvPreview(url);
  };

  const uploadOv = async (): Promise<{ name: string; duration: number } | null> => {
    if (!ovFile) { notify("请先点击「选择文件」挑选一张图片或 GIF", { warn: true }); return null; }
    setBusy(true);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("读取图片失败")));
        reader.onerror = () => reject(new Error("读取图片失败"));
        reader.readAsDataURL(ovFile);
      });
      const result = await post("/api/upload-image", { data: dataUrl, name: ovFile.name });
      setOvName(result.name);
      setOvDuration(result.duration || 0);
      setOvUploaded(true);
      if (result.duration && /\.gif$/i.test(result.name)) {
        const start = Number(ovStart) || 0;
        const end = start + Math.max(1, Math.round(result.duration * fps)) - 1;
        setOvEnd(String(end));
      }
      pushLog(`已上传覆盖素材：${result.name}`);
      notify(`已上传：${result.name}`, { silentLog: true });
      return { name: result.name, duration: result.duration || 0 };
    } catch (error) {
      notify(errText(error, "上传图片失败"), { warn: true });
      return null;
    } finally { setBusy(false); }
  };

  const addOverlay = async () => {
    if (ovFile && !ovUploaded) { notify("请先点击「上传」，再添加到时间轴", { warn: true }); return; }
    if (!ovName) { notify("请先选择图片或 GIF 文件", { warn: true }); return; }
    const s = Number(ovStart);
    const e = Number(ovEnd);
    if (!Number.isInteger(s) || !Number.isInteger(e)) { notify("起止帧请填写整数", { warn: true }); return; }
    if (s < 0) { notify("起始帧不能小于 0", { warn: true }); return; }
    if (e <= s) { notify("结束帧需要大于起始帧", { warn: true }); return; }
    if (totalFrames && e >= totalFrames) { notify(`结束帧需小于总帧数 ${totalFrames}`, { warn: true }); return; }
    const item: Overlay = { s, e, img: ovName };
    if (/\.gif$/i.test(ovName) && ovDuration) item.dur = ovDuration;
    if (ovEdit !== null) {
      const next = overlays.map((cur, i) => (i === ovEdit ? item : cur)).sort((a, b) => a.s - b.s);
      setOverlays(next);
      await persist("overlays", next);
      pushLog(`修改图片覆盖：${ovName}，帧 ${s} – ${e}`);
      notify("图片覆盖修改已保存", { silentLog: true });
    } else {
      const next = [...overlays, item].sort((a, b) => a.s - b.s);
      setOverlays(next);
      await persist("overlays", next);
      pushLog(`添加图片覆盖：${ovName}，帧 ${s} – ${e}`);
      notify(`已添加覆盖 · 帧 ${s} – ${e}`, { silentLog: true });
      setTab("ov");
    }
    resetOvForm();
    setSel(null);
  };

  const deleteOverlay = (index: number) => {
    const removed = overlays[index];
    const next = overlays.filter((_, i) => i !== index);
    setOverlays(next);
    void persist("overlays", next);
    if (ovEdit === index) resetOvForm();
    else if (ovEdit !== null && ovEdit > index) setOvEdit(ovEdit - 1);
    setSel((cur) => (cur?.kind === "ov" && cur.index === index ? null : cur));
    notify(removed ? `图片覆盖已删除：${removed.img}` : "图片覆盖已删除", { silentLog: true });
  };

  /* ---------------- view helpers ---------------- */
  const onAudioPicker = (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length) void uploadAudioFiles(files);
  };
  const onOvPicker = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) chooseOvFile(file);
  };

  const gensrtRunning = runningKind === "gensrt";
  const autoSubsLabel = gensrtRunning ? "识别中…" : (data?.hasSrt || cues.length ? "重新识别字幕" : "自动识别字幕");
  const savedText = task.running ? (task.phase || "正在处理…") : busy ? "正在保存…" : "项目已加载";

  const fmtFrameRange = (s: number, e: number) => `帧 ${s} – ${e} · ${fmtClock(s / fps)} – ${fmtClock(e / fps)}`;
  const modalSub = stem
    ? `${stem}${info ? ` · ${info.width}×${info.height} · ${fps.toFixed(2)} fps · ${totalFrames} 帧` : ""}`
    : "未选择项目";
  const doneTitle = GEN_DONE_TITLE[modalKind];
  const doneFile = stem ? `${stem}-成片.mp4` : "—";

  return (
    <div className="editor-studio">
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <div className="brand-mark">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="5" width="18" height="14" rx="3" /><path d="M10 9.2v5.6l4.8-2.8z" fill="currentColor" stroke="none" />
              </svg>
            </div>
            <div className="brand-text">
              <h1>视频精剪</h1>
              <span>PROJECT COMPOSER</span>
            </div>
          </div>
          <div className="topbar-divider" />

          <div className="proj-pick">
            <label htmlFor="edProjSel">当前项目</label>
            <div className="select">
              <select
                id="edProjSel"
                value={stem}
                disabled={busy || !data?.projects.length}
                onChange={(e) => {
                  const next = e.target.value;
                  setStem(next);
                  void load(next, { silent: true, toast: `已切换项目：${next}`, log: true });
                }}
              >
                {(data?.projects ?? []).map((p) => (
                  <option key={p.stem} value={p.stem}>
                    {p.stem}{p.writing ? " · 录制中" : ""}{p.hasFinal ? " · 已出片" : ""}
                  </option>
                ))}
                {!(data?.projects ?? []).length && <option value="">没有可剪辑的项目</option>}
              </select>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
            </div>
            <button className="btn ghost sm" onClick={() => void reloadProject()} disabled={busy || task.running}>刷新</button>
          </div>

          <div className="meta-chips">
            {info ? (
              <>
                <span className="mchip">{info.width} × {info.height}</span>
                <span className="mchip">{fps.toFixed(2)} fps</span>
                <span className="mchip">{duration.toFixed(1)} 秒 · {totalFrames} 帧</span>
              </>
            ) : (
              <span className="mchip">等待视频信息</span>
            )}
          </div>

          <div className="topbar-spacer" />
          <div className="topbar-actions">
            <div className="saved"><i />{savedText}</div>
            <button className="btn ghost" onClick={() => void startTask("burn")}
              disabled={!stem || busy || task.running || (!data?.hasSrt && !cues.length)}>
              烧录字幕
            </button>
            <button className="btn ghost" onClick={() => void startTask("render")}
              disabled={!stem || busy || task.running}>
              完整重渲
            </button>
            <button className="btn primary" onClick={() => void startTask("oneclick")}
              disabled={!stem || busy || task.running}>
              <Ico html={ICONS.render} /> {runningKind === "oneclick" ? "成片中…" : "一键成片"}
            </button>
          </div>
        </header>

        <main className="ed-workspace">
          {/* ================= LEFT : NARRATION SOURCE ================= */}
          <aside className="panel source">
            <div className="src-head">
              <div className="group-title"><span className="step">01</span>旁白来源</div>
              <span className="pill-count">{audios.length}</span>
            </div>

            {narration ? (
              <div className="src-now">
                <div className="src-ico"><Ico html={ICONS.wave} /></div>
                <div className="src-main">
                  <b>{narration.name}</b>
                  <small>{fmtSize(narration.size)} · 本地音频</small>
                  <em>时长 {fmtClock(narration.dur)} · {fmtSize(narration.size)}</em>
                </div>
              </div>
            ) : (
              <div className="src-now is-empty">
                <div className="src-ico"><Ico html={ICONS.wave} /></div>
                <div className="src-main">
                  <b>视频原声</b>
                  <small>未选择旁白 · 成片使用视频原音</small>
                </div>
              </div>
            )}

            <div className="src-actions">
              <button className="btn soft w100" style={{ gridColumn: "1/-1" }}
                onClick={() => void startTask("gensrt")} disabled={!stem || busy || task.running}>
                <Ico html={ICONS.spark} spin={gensrtRunning} /> <span>{autoSubsLabel}</span>
              </button>
              <button className={recording ? "btn is-rec" : "btn ghost"}
                onClick={toggleRecording} disabled={busy || task.running}>
                <Ico html={ICONS.mic} /> {recording ? "停止并保存" : "录制旁白"}
              </button>
              <button className="btn ghost" onClick={() => audioPickerRef.current?.click()} disabled={busy || task.running}>
                <Ico html={ICONS.upload} /> 上传音频
              </button>
            </div>

            <div className="lib-bar">
              <span>音频库 <em className="hint">· 点击切换旁白</em></span>
              <button className="btn ghost sm" title="重新扫描本地音频库" onClick={() => void refreshAudios()} disabled={busy}>
                <Ico html={ICONS.refresh} spin={spinRefresh} /> 刷新
              </button>
            </div>

            <div className="aud-list">
              <div
                className={`aud is-orig ${!audioChoice ? "is-on" : ""}`}
                title="不替换音轨，使用视频原声"
                onClick={() => { if (audioChoice) void chooseAudio(""); }}
              >
                <span className="aud-radio" />
                <div className="aud-main">
                  <div className="aud-name">原声（视频原音）</div>
                  <div className="aud-meta">不替换音轨 · 使用原片声音</div>
                </div>
              </div>
              {audios.map((a) => {
                const on = audioChoice === a.name;
                const isPlaying = audPlay.name === a.name && audPlay.playing;
                const total = audPlay.dur || a.dur || 0;
                const prog = audPlay.name === a.name && total > 0 ? clamp(audPlay.t / total, 0, 1) * 100 : 0;
                return (
                  <div key={a.name}
                    className={`aud ${on ? "is-on" : ""} ${isPlaying ? "is-playing" : ""}`}
                    title="点击设为旁白来源"
                    onClick={() => { if (!on) void chooseAudio(a.name); }}>
                    <span className="aud-radio" />
                    <div className="aud-main">
                      <div className="aud-name">{a.name}</div>
                      <div className="aud-meta">{fmtClock(a.dur)} · {fmtSize(a.size)}</div>
                    </div>
                    <button className="aud-play" title={isPlaying ? "暂停试听" : "试听"}
                      onClick={(e) => { e.stopPropagation(); toggleAudioPlay(a); }}>
                      <Ico html={isPlaying ? ICONS.pause : ICONS.play} />
                    </button>
                    <button className="aud-del" title="移除音频" disabled={busy || task.running}
                      onClick={(e) => { e.stopPropagation(); void deleteAudio(a); }}>
                      <Ico html={ICONS.x} />
                    </button>
                    <i className="aud-prog" style={{ width: `${prog.toFixed(1)}%` }} />
                  </div>
                );
              })}
              {!audios.length && (
                <div className="lib-empty-note">音频库为空。点击「上传音频」导入，或先到「录音转写」录制一段旁白。</div>
              )}
            </div>

            <div className="quick">
              <div
                className={`toggler ${cues.length ? (showSubs ? "on" : "") : "disabled"}`}
                title="在预览画面中显示字幕"
                onClick={() => {
                  if (!cues.length) { notify("还没有字幕，先添加或自动识别字幕"); return; }
                  const next = !showSubs;
                  setShowSubs(next);
                  toastSafe(next ? "预览已显示字幕" : "预览已隐藏字幕");
                }}
              >
                <span>预演字幕</span><span className="switch" />
              </div>
              <button className="btn ghost sm w100" onClick={() => void saveAll()} disabled={!stem || busy || task.running}>
                <Ico html={ICONS.save} /> 保存全部修改
              </button>
            </div>

            <div className="console">
              <div className="console-head"><i />{consoleHead}<em>127.0.0.1</em></div>
              <div className="console-body" ref={consoleRef}>
                {logs.length ? logs.map((l, i) => (
                  <div key={i} className="line">
                    <span className="t">[{l.t}]</span> <span className={l.warn ? "warn" : ""}>{l.text}</span>
                  </div>
                )) : (
                  <div className="line"><span className="warn">尚未收到后端日志。任务启动后会在这里显示处理输出。</span></div>
                )}
              </div>
            </div>
          </aside>

          {/* ================= CENTER : STAGE + TIMELINE ================= */}
          <section className="center">
            <div className="panel stage">
              <div className="stage-head">
                <div className="group-title"><span className="step">02</span>画面预览</div>
                <div className="head-chips">
                  <span className="hchip">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="m21 15-5-5-8 8" />
                    </svg>
                    本地素材
                  </span>
                  <span className="hchip">{info ? `${info.width} × ${info.height}` : "等待视频"}</span>
                </div>
              </div>

              <div className="stage-vp" ref={vpRef}>
                {hasVideo ? (
                  <div className={`phone ${zoomMode ? "pick" : ""}`} ref={phoneRef} style={{ width: `${phoneSize.w}px`, height: `${phoneSize.h}px` }}>
                    <video
                      ref={videoRef}
                      className="base"
                      src={videoUrl}
                      preload="metadata"
                      playsInline
                      style={{
                        transformOrigin: `${zoomPreview.x}% ${zoomPreview.y}%`,
                        transform: `scale(${zoomPreview.scale.toFixed(4)})`,
                      }}
                      onLoadedMetadata={onVideoMeta}
                      onPlay={() => setPlaying(true)}
                      onPause={() => setPlaying(false)}
                      onEnded={() => setPlaying(false)}
                    />
                    {activeOverlay && (
                      <img className="ov show" src={overlayUrl(activeOverlay.img)} alt="" draggable={false} />
                    )}
                    <div className={`ph-cut ${activeCut ? "show" : ""}`}><span>此区间已标记为删除片段</span></div>
                    <div className={`ph-sub ${showSubs && activeCue && activeCue.t ? "show" : ""}`}>
                      <span style={{
                        fontSize: `${previewSub.fontSize}px`,
                        letterSpacing: `${previewSub.letterSpacing}px`,
                        maxWidth: `${previewSub.maxWidth}px`,
                        fontFamily: previewSub.style.font,
                        fontWeight: previewSub.style.weight,
                        color: previewSub.style.color,
                        textShadow: previewSub.textShadow,
                        boxSizing: "content-box",
                        background: subtitleBg ? previewSub.style.bgColor : undefined,
                        padding: subtitleBg ? previewSub.bgPadding : undefined,
                        borderRadius: subtitleBg ? previewSub.bgRadius : undefined,
                      }}>
                        {previewSub.lines.map((line, i) => (
                          <Fragment key={i}>
                            {i > 0 && <br />}
                            {renderSubLine(line, previewSub.style)}
                          </Fragment>
                        ))}
                      </span>
                    </div>
                    {zoomMode && <div className="ph-pick" title="点击记录缩放坐标" onClick={pickZoomPoint} />}
                  </div>
                ) : (
                  <div className="phone-empty">
                    <b>{stem ? "这个项目暂无可预览的视频" : "还没有可剪辑的视频项目"}</b>
                    <span>{stem ? "需要项目里有原片或底片：等待录制完成，或先「完整重渲」生成底片" : "先录制或导入一段视频，再回到这里剪辑"}</span>
                  </div>
                )}
                <div className={`pick-tip ${zoomMode ? "show" : ""}`}>取点模式 · 点击画面记录缩放坐标</div>
                <div className="vp-chip l"><i /><span>帧 {frameInt} · {fmtClock(frameInt / fps)}</span></div>
                <div className="vp-chip r">{fps.toFixed(2)} fps</div>
              </div>

              <div className="transport">
                <button className="play-btn" title="播放 / 暂停 (空格)" onClick={togglePlay} disabled={!hasVideo}>
                  <Ico html={playing ? ICONS.pause : ICONS.play} />
                </button>
                <div className="time-code"><b>{fmtClock(frameInt / fps)}</b> / <span>{fmtClock(duration)}</span></div>
                <div
                  className="progress-wrap"
                  ref={scrubRef}
                  onPointerDown={onScrubDown}
                  onPointerMove={onScrubMove}
                  onPointerUp={endScrub}
                  onPointerCancel={endScrub}
                >
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${playPct.toFixed(2)}%` }} />
                    <div className="progress-knob" style={{ left: `${playPct.toFixed(2)}%` }} />
                  </div>
                </div>
                <div className="frame-pill">帧 <b>{frameInt}</b> / {totalFrames}</div>
              </div>

              <div className="status-row">
                <span className={project?.hasOriginal ? "st ok" : "st"}><i />原片 {project?.hasOriginal ? "可用" : "缺失"}</span>
                <span className={project?.hasBase ? "st ok" : "st"}><i />底片 {project?.hasBase ? "可用" : "缺失"}</span>
                <span className={cues.length ? (subsDirty ? "st accent" : "st ok") : "st"}>
                  <i />字幕 {cues.length ? `${subsDirty ? "草稿" : "已保存"} ${cues.length} 条` : data?.hasSrt ? "字幕稿为空" : "尚未生成"}
                </span>
                <span className={data?.hasFinal ? "st ok" : "st"}><i />成片 {data?.hasFinal ? "已生成" : "未生成"}</span>
                <span className="sp" />
                <span className={stem ? "st ok" : "st"}><i />{stem ? "项目已加载" : "等待选择"}</span>
              </div>
            </div>

            <div className="panel timeline">
              <div className="tl-head">
                <div className="l">
                  <span className="tl-title">时间轴</span>
                  <span className="tl-meta">{totalFrames ? `${totalFrames} 帧 · ${duration.toFixed(1)} 秒` : "等待视频信息"}</span>
                </div>
                <div className="legend">
                  <span className="lg zoom"><i />缩放点 <b>{clicks.length}</b></span>
                  <span className="lg cuts"><i />删除片段 <b>{cuts.length}</b></span>
                  <span className="lg subs"><i />字幕 <b>{cues.length}</b></span>
                  <span className="lg ov"><i />图片覆盖 <b>{overlays.length}</b></span>
                </div>
              </div>
              <div className="tl-body">
                <div className="tl-labels">
                  <div className="tl-label-sp" />
                  <div className="tl-label">
                    <span>缩放点</span>
                    <button className="lane-add" title="添加缩放点" onClick={() => { setTab("zoom"); setZoomMode(true); }}>
                      <Ico html='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>' />
                    </button>
                  </div>
                  <div className="tl-label">
                    <span>删除片段</span>
                    <button className="lane-add" title="添加删除片段" onClick={() => setTab("cuts")}>
                      <Ico html='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>' />
                    </button>
                  </div>
                  <div className="tl-label">
                    <span>字幕</span>
                    <button className="lane-add" title="添加字幕" onClick={() => { setTab("subs"); resetSubForm(); window.setTimeout(() => subTextRef.current?.focus(), 0); }}>
                      <Ico html='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>' />
                    </button>
                  </div>
                  <div className="tl-label">
                    <span>图片覆盖</span>
                    <button className="lane-add" title="添加图片覆盖" onClick={() => { setTab("ov"); if (ovEdit === null) resetOvForm(); }}>
                      <Ico html='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>' />
                    </button>
                  </div>
                </div>
                <div
                  className={`tl-lanes ${totalFrames ? "" : "is-empty"}`}
                  ref={lanesRef}
                  onPointerDown={onLanesDown}
                  onPointerMove={onLanesMove}
                  onPointerUp={endLanes}
                  onPointerCancel={endLanes}
                >
                  <div className="tl-ruler">
                    {ticks.map((t) => (
                      <i key={t.s} className={`tick ${t.major ? "major" : ""}`} style={{ left: `${t.left}%` }}>
                        {t.major && <span style={t.s === 0 ? { transform: "none" } : undefined}>{t.s}s</span>}
                      </i>
                    ))}
                  </div>
                  <div className="tl-lane">
                    {clicks.map((p, i) => (
                      <button key={i} className="mk-zoom" style={{ left: `${pct(p.f).toFixed(3)}%` }}
                        title={`缩放点 · 帧 ${p.f} · 坐标 ${p.x},${p.y}`}
                        onClick={(e) => { e.stopPropagation(); selectZoom(i); }} />
                    ))}
                  </div>
                  <div className="tl-lane">
                    {cuts.map((c, i) => (
                      <div key={i} className="bar bar-cut" style={barStyle(c.s, c.e)}
                        title={`删除片段 · 帧 ${c.s}–${c.e}`}
                        onClick={(e) => { e.stopPropagation(); selectCut(i); }}>
                        删除 {c.e - c.s} 帧
                      </div>
                    ))}
                  </div>
                  <div className="tl-lane">
                    {cues.map((c, i) => (
                      <div key={i} className="bar bar-sub" style={barStyle(c.s, c.e)}
                        title={`字幕 · 帧 ${c.s}–${c.e} · ${c.t}`}
                        onClick={(e) => { e.stopPropagation(); selectSub(i); }}>
                        {c.t || `字幕 ${i + 1}`}
                      </div>
                    ))}
                  </div>
                  <div className="tl-lane">
                    {overlays.map((o, i) => (
                      <div key={i} className="bar bar-ov" style={barStyle(o.s, o.e)}
                        title={`图片覆盖 · 帧 ${o.s}–${o.e} · ${o.img}`}
                        onClick={(e) => { e.stopPropagation(); selectOverlay(i); }}>
                        {o.img}
                      </div>
                    ))}
                  </div>
                  <div className="tl-playhead" style={{ left: `${playPct.toFixed(2)}%` }} />
                </div>
              </div>
            </div>
          </section>

          {/* ================= RIGHT : INSPECTOR ================= */}
          <aside className="panel inspector">
            <div className="insp-head">
              <div className="group-title"><span className="step">03</span>精修</div>
              <div className="frame-now">当前帧 <b>{frameInt}</b> · <span>{fmtClock(frameInt / fps)}</span></div>
            </div>
            <div className="tabs">
              <button className={tab === "subs" ? "is-active" : ""} onClick={() => setTab("subs")}>字幕 <em>{cues.length}</em></button>
              <button className={tab === "zoom" ? "is-active" : ""} onClick={() => setTab("zoom")}>缩放 <em>{clicks.length}</em></button>
              <button className={tab === "cuts" ? "is-active" : ""} onClick={() => setTab("cuts")}>删除 <em>{cuts.length}</em></button>
              <button className={tab === "ov" ? "is-active" : ""} onClick={() => setTab("ov")}>覆盖 <em>{overlays.length}</em></button>
            </div>

            <div className="insp-body">
              {/* ---------- subs ---------- */}
              <section className={`pane ${tab === "subs" ? "is-active" : ""}`}>
                <div className="pane-note">时间以<b>帧</b>为单位 · {fps.toFixed(2)} fps（{Math.round(fps)} 帧 ≈ 1 秒）。字幕会烧录进成片，并可按句子逐条微调。</div>
                <div className="sub-style-pick">
                  <div className="sub-style-head"><span>字幕样式</span><small>切换字体描边 · 烧录时生效</small></div>
                  <div className="sub-style-list">
                    {SUB_STYLES.map((s) => (
                      <button key={s.id} className={`sub-style-opt ${subtitleStyle === s.id ? "is-on" : ""}`}
                        onClick={() => void saveSubtitleStyle(s.id)} title={`使用「${s.label}」样式`}>
                        <span className="sub-style-sample" style={{
                          color: s.color, fontFamily: s.font, fontWeight: s.weight,
                          letterSpacing: `${s.spacing}px`,
                          textShadow: subStrokeShadow(s.stroke, s.border * 0.5, s.back),
                        }}>
                          {s.id === "newyear" ? <><b style={{ color: s.highlightColor }}>圣诞</b> 字幕</> : "字幕"}
                        </span>
                        <em>{s.label}</em>
                      </button>
                    ))}
                  </div>
                  <div className={`toggler sub-style-bg ${subtitleBg ? "on" : ""}`}
                    title="开启后给字幕叠加一层半透明圆角底纹，适合画面较亮时提升可读性"
                    onClick={() => void saveSubtitleStyle(subtitleStyle, !subtitleBg)}>
                    <span>字幕底纹</span><span className="switch" />
                  </div>
                </div>
                <div className="empty" hidden={cues.length > 0}>
                  <div className="e-ico">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="5" width="18" height="14" rx="3" /><path d="M7 14h4M13 14h4M7 10h2M11 10h6" />
                    </svg>
                  </div>
                  <b>这个项目还没有字幕</b>在下方手动添加，或回到左侧点击「自动识别字幕」
                </div>
                <div className="item-list">
                  {cues.map((cue, i) => (
                    <div key={i}
                      className={`item k-subs ${sel?.kind === "subs" && sel.index === i ? "is-sel" : ""} ${subEdit === i ? "is-edit" : ""}`}
                      onClick={() => selectSub(i)}>
                      <span className="i-badge">{i + 1}</span>
                      <div className="i-main">
                        <div className="i-text">{cue.t || "（空字幕）"}</div>
                        <div className="i-meta">{fmtFrameRange(cue.s, cue.e)}</div>
                      </div>
                      <button className="i-split" title="按标点切割为多条单行字幕，帧位置自动分配"
                        onClick={(e) => { e.stopPropagation(); void splitSub(i); }}>
                        <Ico html={ICONS.cut} />
                      </button>
                      <button className="i-del" title="移除字幕" onClick={(e) => { e.stopPropagation(); deleteSub(i); }}>
                        <Ico html={ICONS.x} />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="form">
                  <div className="form-title">
                    <span>{subEdit !== null ? `编辑字幕 #${subEdit + 1}` : "手动添加字幕"}</span>
                    {subEdit !== null ? (
                      <button className="btn link" onClick={() => { resetSubForm(); setSel(null); }}>＋ 新建字幕</button>
                    ) : (
                      <em>取当前 = 记录当前帧</em>
                    )}
                  </div>
                  <div className="fld">
                    <label>字幕文本</label>
                    <textarea ref={subTextRef} rows={2} placeholder="输入这一句字幕内容…" value={subText}
                      onChange={(e) => setSubText(e.target.value)} />
                  </div>
                  <div className="grid2">
                    <div className="fld">
                      <label>起始帧</label>
                      <div className="num-pick">
                        <input inputMode="numeric" value={subStart} onChange={(e) => setSubStart(e.target.value)} />
                        <button onClick={() => setSubStart(String(frameInt))}>取当前</button>
                      </div>
                    </div>
                    <div className="fld">
                      <label>结束帧</label>
                      <div className="num-pick">
                        <input inputMode="numeric" value={subEnd} onChange={(e) => setSubEnd(e.target.value)} />
                        <button onClick={() => setSubEnd(String(frameInt))}>取当前</button>
                      </div>
                    </div>
                  </div>
                  {subEdit !== null ? (
                    <div className="form-foot">
                      <button className="btn soft" onClick={saveSubEdit} disabled={busy}>保存修改</button>
                      <button className="btn ghost" onClick={() => void splitSub(subEdit)} disabled={busy}
                        title="按标点把这条字幕切成多条单行字幕，帧位置按字宽比例自动分配">
                        <Ico html={ICONS.cut} /> 切割
                      </button>
                      <button className="btn ghost" onClick={() => { resetSubForm(); setSel(null); }}>取消</button>
                    </div>
                  ) : (
                    <button className="btn soft w100" onClick={addSub} disabled={busy}>＋ 添加字幕</button>
                  )}
                </div>
                <button className="btn ghost w100" onClick={() => void saveSubs()} disabled={!stem || busy || task.running}>保存字幕</button>
              </section>

              {/* ---------- zoom ---------- */}
              <section className={`pane ${tab === "zoom" ? "is-active" : ""}`}>
                <div className="pane-note">缩放点记录「帧 + 画面坐标」，镜头按 <b>推近 → 停留 → 拉远</b> 执行。开启取点后，直接点击预览画面即可记录坐标。</div>
                <div className="empty" hidden={clicks.length > 0}>
                  <div className="e-ico">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="11" cy="11" r="6" /><path d="m20 20-3.6-3.6M11 8.5v5M8.5 11h5" />
                    </svg>
                  </div>
                  <b>还没有缩放点</b>在当前帧添加，或开启「画面取点」后点击预览画面
                </div>
                <div className="item-list">
                  {sortedZoom.map((p, i) => (
                    <div key={`${p.index}-${p.f}-${p.x}-${p.y}`}
                      className={`item k-zoom ${sel?.kind === "zoom" && sel.index === p.index ? "is-sel" : ""}`}
                      onClick={() => selectZoom(p.index)}>
                      <span className="i-badge">{i + 1}</span>
                      <div className="i-main">
                        <div className="i-text">缩放点 · 坐标 {p.x}, {p.y}</div>
                        <div className="i-meta">帧 {p.f} · {fmtClock(p.f / fps)} · {zoomCfg.scale}×</div>
                      </div>
                      <button className="i-del" title="移除缩放点" onClick={(e) => { e.stopPropagation(); deleteZoom(p.index); }}>
                        <Ico html={ICONS.x} />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="btn-row">
                  <button className="btn soft sm" onClick={addZoomCenter} disabled={!stem || !info || busy}>＋ 当前帧中心取点</button>
                  <button className={zoomMode ? "btn ghost sm on" : "btn ghost sm"}
                    onClick={() => setZoomMode((v) => !v)} disabled={!hasVideo || busy}>
                    {zoomMode ? "画面取点：开（点击画面）" : "画面取点：关"}
                  </button>
                </div>
                <div className="form">
                  <div className="form-title"><span>镜头参数</span><em>保存到本机 config</em></div>
                  <div className="grid2">
                    <div className="fld">
                      <label>缩放倍率（×）</label>
                      <div className="num-pick">
                        <input inputMode="decimal" value={zoomCfg.scale}
                          onChange={(e) => setZoomCfg((c) => ({ ...c, scale: Number(e.target.value) }))} />
                      </div>
                    </div>
                    <div className="fld">
                      <label>推近时长（帧）</label>
                      <div className="num-pick">
                        <input inputMode="numeric" value={zoomCfg.zoomIn}
                          onChange={(e) => setZoomCfg((c) => ({ ...c, zoomIn: Number(e.target.value) }))} />
                      </div>
                    </div>
                    <div className="fld">
                      <label>停留时长（帧）</label>
                      <div className="num-pick">
                        <input inputMode="numeric" value={zoomCfg.hold}
                          onChange={(e) => setZoomCfg((c) => ({ ...c, hold: Number(e.target.value) }))} />
                      </div>
                    </div>
                    <div className="fld">
                      <label>拉远时长（帧）</label>
                      <div className="num-pick">
                        <input inputMode="numeric" value={zoomCfg.zoomOut}
                          onChange={(e) => setZoomCfg((c) => ({ ...c, zoomOut: Number(e.target.value) }))} />
                      </div>
                    </div>
                  </div>
                  <button className="btn ghost w100" onClick={() => void saveZoom()} disabled={busy || !stem}>保存缩放设置</button>
                </div>
                <div className="pane-note">
                  时长按当前视频帧率（{fps.toFixed(2)} fps）计算：推近 + 停留 + 拉远 = {Number(zoomCfg.zoomIn) + Number(zoomCfg.hold) + Number(zoomCfg.zoomOut)} 帧 ≈ {((Number(zoomCfg.zoomIn) + Number(zoomCfg.hold) + Number(zoomCfg.zoomOut)) / fps).toFixed(1)} 秒完成一次推拉。
                </div>
              </section>

              {/* ---------- cuts ---------- */}
              <section className={`pane ${tab === "cuts" ? "is-active" : ""}`}>
                <div className="pane-note">设置需要从成片中移除的<b>帧范围</b>，时间轴会以斜纹标出，成片输出时自动跳过。</div>
                <div className="empty" hidden={cuts.length > 0}>
                  <div className="e-ico">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="6" cy="6" r="2.6" /><circle cx="6" cy="18" r="2.6" /><path d="M8.2 7.8 20 18M8.2 16.2 20 6" />
                    </svg>
                  </div>
                  <b>暂无删除片段</b>设定起始帧与结束帧后点击「添加删除片段」
                </div>
                <div className="item-list">
                  {cuts.map((c, i) => (
                    <div key={`${c.s}-${c.e}-${i}`}
                      className={`item k-cuts ${sel?.kind === "cuts" && sel.index === i ? "is-sel" : ""}`}
                      onClick={() => selectCut(i)}>
                      <span className="i-badge">{i + 1}</span>
                      <div className="i-main">
                        <div className="i-text">删除 帧 {c.s} – {c.e}</div>
                        <div className="i-meta">{c.e - c.s} 帧 · {((c.e - c.s) / fps).toFixed(1)} 秒</div>
                      </div>
                      <button className="i-del" title="移除删除片段" onClick={(e) => { e.stopPropagation(); deleteCut(i); }}>
                        <Ico html={ICONS.x} />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="form">
                  <div className="form-title"><span>添加删除片段</span><em>取当前 = 记录当前帧</em></div>
                  <div className="grid2">
                    <div className="fld">
                      <label>起始帧</label>
                      <div className="num-pick">
                        <input inputMode="numeric" value={cutStart} onChange={(e) => setCutStart(e.target.value)} />
                        <button onClick={() => setCutStart(String(frameInt))}>取当前</button>
                      </div>
                    </div>
                    <div className="fld">
                      <label>结束帧</label>
                      <div className="num-pick">
                        <input inputMode="numeric" value={cutEnd} onChange={(e) => setCutEnd(e.target.value)} />
                        <button onClick={() => setCutEnd(String(frameInt))}>取当前</button>
                      </div>
                    </div>
                  </div>
                  <button className="btn soft w100" onClick={addCut} disabled={!stem || busy || task.running}>＋ 添加删除片段</button>
                </div>
                <div className="pane-note">已保存的删除片段可在上方时间轴点击定位，或在本列表移除。</div>
              </section>

              {/* ---------- overlay ---------- */}
              <section className={`pane ${tab === "ov" ? "is-active" : ""}`}>
                <div className="pane-note">上传图片或 GIF 并设置显示<b>帧范围</b>，覆盖内容叠加在画面最上层，用于贴纸、手写字卡或片头。</div>
                <div className="empty" hidden={overlays.length > 0}>
                  <div className="e-ico">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="m21 15-5-5-8 8" />
                    </svg>
                  </div>
                  <b>暂无图片 / GIF 覆盖</b>选择文件并上传后，设置起止帧即可添加
                </div>
                <div className="item-list">
                  {overlays.map((o, i) => (
                    <div key={`${o.img}-${i}`}
                      className={`item k-ov ${sel?.kind === "ov" && sel.index === i ? "is-sel" : ""} ${ovEdit === i ? "is-edit" : ""}`}
                      onClick={() => selectOverlay(i)}>
                      <span className="i-badge">{i + 1}</span>
                      <div className="i-main">
                        <div className="i-text">{o.img}</div>
                        <div className="i-meta">帧 {o.s} – {o.e} · {((o.e - o.s) / fps).toFixed(1)} 秒</div>
                      </div>
                      <button className="i-del" title="移除覆盖" onClick={(e) => { e.stopPropagation(); deleteOverlay(i); }}>
                        <Ico html={ICONS.x} />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="form">
                  <div className="form-title">
                    <span>{ovEdit !== null ? `编辑覆盖 #${ovEdit + 1}` : "添加覆盖"}</span>
                    <em>{ovEdit !== null ? "可换图后保存" : "先上传再添加"}</em>
                  </div>
                  <div className="fld">
                    <label>图片 / GIF 文件</label>
                    <div className="file-row">
                      <button className="btn ghost sm" onClick={() => ovPickerRef.current?.click()} disabled={busy}>选择文件</button>
                      <div className={`fpath ${ovFile || ovName ? "is-set" : ""}`} title={ovFile ? ovFile.name : ovName || "未选择任何文件"}>
                        {ovFile ? ovFile.name : ovName || "未选择任何文件"}
                      </div>
                      <button className="btn soft sm" onClick={() => void uploadOv()} disabled={!ovFile || ovUploaded || busy}>
                        {ovUploaded ? "已上传 ✓" : "上传"}
                      </button>
                    </div>
                  </div>
                  <div className={`ov-thumb ${ovPreview ? "show" : ""}`}>
                    {ovPreview && <img src={ovPreview} alt="" />}
                  </div>
                  <div className="grid2">
                    <div className="fld">
                      <label>起始帧</label>
                      <div className="num-pick">
                        <input inputMode="numeric" value={ovStart} onChange={(e) => setOvStart(e.target.value)} />
                        <button onClick={() => setOvStart(String(frameInt))}>取当前</button>
                      </div>
                    </div>
                    <div className="fld">
                      <label>结束帧</label>
                      <div className="num-pick">
                        <input inputMode="numeric" value={ovEnd} onChange={(e) => setOvEnd(e.target.value)} />
                        <button onClick={() => setOvEnd(String(frameInt))}>取当前</button>
                      </div>
                    </div>
                  </div>
                  {ovEdit !== null ? (
                    <div className="form-foot">
                      <button className="btn soft" onClick={() => void addOverlay()} disabled={busy}>保存修改</button>
                      <button className="btn ghost" onClick={cancelOvEdit} disabled={busy}>取消</button>
                    </div>
                  ) : (
                    <button className="btn soft w100" onClick={() => void addOverlay()} disabled={busy || (!ovName && !ovFile)}>＋ 添加覆盖</button>
                  )}
                </div>
                <div className="pane-note">在时间轴点击已有覆盖可定位；更换图片或删除请在本列表操作。GIF 覆盖时长沿用原有处理规则。</div>
              </section>
            </div>
          </aside>
        </main>
      </div>

      {/* ================= RENDER MODAL ================= */}
      <div className={`modal-backdrop ${modal ? "open" : ""}`} onMouseDown={(e) => { if (e.target === e.currentTarget) closeModal(); }}>
        <div className="modal" role="dialog" aria-modal="true">
          <div hidden={modal !== "gen"}>
            <div className="m-head">
              <div className="m-ico spin" />
              <div>
                <h3>{GEN_TITLE[modalKind]}</h3>
                <p>{modalSub}</p>
              </div>
            </div>
            <div className="m-progress">
              <div className="m-progress-top">
                <span className="m-stage">{genStageText}</span>
                <span className="m-pct"><span>{Math.round(genPct * 100)}</span><small>%</small></span>
              </div>
              <div className="m-bar"><i style={{ width: `${(genPct * 100).toFixed(1)}%` }} /></div>
            </div>
            <div className="m-steps">
              {genSteps.map((label, i) => {
                const at = STEP_AT[i];
                const boundary = i === genSteps.length - 1 ? 0.995 : STEP_AT[i + 1];
                const isDone = genPct >= boundary;
                const isRun = genPct >= at && genPct < boundary;
                return (
                  <div key={label} className={`m-step ${isDone ? "is-done" : isRun ? "is-run" : ""}`}>
                    <i>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12l5 5 9-10" />
                      </svg>
                    </i>
                    {label}
                  </div>
                );
              })}
            </div>
            <details className="m-log">
              <summary><span>生成日志</span><span>展开</span></summary>
              <div className="log-body">{task.log || "正在等待处理输出…"}</div>
            </details>
            <div className="m-actions">
              <button className="btn ghost grow" onClick={closeModal}>收起（后台继续运行）</button>
            </div>
          </div>

          <div hidden={modal !== "done"}>
            <div className="m-head">
              <div className="m-ico ok">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M5 12.5l4.5 4.5L19 7.5" />
                </svg>
              </div>
              <div>
                <h3>{doneTitle}</h3>
                <p>{doneFile}{info ? ` · ${info.width}×${info.height} · ${duration.toFixed(1)}s` : ""}</p>
              </div>
            </div>
            <div className="m-info">
              <div><span>分辨率</span><b>{info ? `${info.width} × ${info.height}` : "—"}</b></div>
              <div><span>帧率</span><b>{fps.toFixed(2)} fps</b></div>
              <div><span>时长</span><b>{duration.toFixed(1)} 秒</b></div>
              <div><span>旁白</span><b>{narration ? narration.name : "视频原声"}</b></div>
              <div><span>字幕</span><b>{cues.length} 条</b></div>
              <div><span>缩放点</span><b>{clicks.length} 个</b></div>
            </div>
            <div className="m-actions">
              <a className="btn primary grow" href={`${base}/api/final?stem=${encodeURIComponent(stem)}`} download>
                <Ico html={ICONS.download} /> 下载成片
              </a>
              <button className="btn ghost" onClick={closeModal}>返回调整</button>
            </div>
            <button className="m-foot-link" onClick={() => setDoneLogOpen((v) => !v)}>
              {doneLogOpen ? "收起生成日志" : "查看生成日志"}
            </button>
            <details className="m-log" hidden={!doneLogOpen} open={doneLogOpen}
              onToggle={(e) => { const open = (e.currentTarget as HTMLDetailsElement).open; if (open !== doneLogOpen) setDoneLogOpen(open); }}>
              <summary><span>生成日志</span><span>点击收起</span></summary>
              <div className="log-body">{task.log || "（无日志）"}</div>
            </details>
          </div>
        </div>
      </div>

      <div className={`toast ${toast.show ? "show" : ""} ${toast.warn ? "warn" : ""}`}>
        <i /><span>{toast.text}</span>
      </div>

      <input ref={audioPickerRef} type="file" accept="audio/*,.mp3,.wav,.m4a,.webm,.ogg" multiple hidden onChange={onAudioPicker} />
      <input ref={ovPickerRef} type="file" accept="image/png,image/jpeg,image/bmp,image/webp,image/gif" hidden onChange={onOvPicker} />
    </div>
  );
}
