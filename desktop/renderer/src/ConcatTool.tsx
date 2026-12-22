import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { createApi } from "./apiClient";
import "./concatStudio.css";

type Video = { name: string; kind: string; w: number; h: number; dur: number; fps: number; audio: boolean; size: number; mtime: number };
type Cover = { name: string; file: string; url: string; w: number; h: number };
type ConcatTask = { running: boolean; phase?: string; pct?: number; log?: string; done?: boolean; error?: string; out?: string; cancelled?: boolean };
type LogRow = { t: string; text: string; cls?: string };
type RStatus = "idle" | "running" | "done" | "stale" | "error" | "stopped";
type Preview = { url: string; title: string; meta: string };

const pad = (n: number) => String(n).padStart(2, "0");
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

function fmtDur(value: number) {
  const s = Math.max(0, Math.round(value || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = s % 60;
  return h ? `${h}:${pad(m)}:${pad(ss)}` : `${m}:${pad(ss)}`;
}
function fmtBytes(size: number) {
  const mb = (size || 0) / 1048576;
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}
function fmtEstimate(mb: number) {
  if (!mb) return "—";
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(1)} MB`;
}
function autoFileName(d = new Date()) {
  return `拼接-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.mp4`;
}

/* 素材分类 → 标签样式类（与参考页 raw/film/merged 对齐，底片单独一档） */
const KIND_CLS: Record<string, string> = { 原片: "raw", 成片: "film", 底片: "base", 拼接: "merged" };
const TABS = ["全部", "原片", "成片", "底片", "拼接"];

/* 基础过渡（四张卡片） + 更多 ffmpeg xfade 过渡（以下拉框补齐，避免丢功能） */
const TRANS_ALL: Record<string, { name: string; tip: string }> = {
  cut: { name: "硬切", tip: "不做过渡，直接切换" },
  fade: { name: "淡化", tip: "重叠渐隐，最稳妥的默认过渡" },
  slideleft: { name: "滑动", tip: "后一段从右侧推入" },
  dissolve: { name: "溶解", tip: "像素溶解，画面逐渐过渡" },
  fadeblack: { name: "黑场过渡", tip: "先渐隐到黑再渐显" },
  fadewhite: { name: "白场过渡", tip: "先渐隐到白再渐显" },
  smoothleft: { name: "平滑左推", tip: "平滑地向左推移" },
  circleopen: { name: "圆形展开", tip: "圆形从中心展开" },
  pixelize: { name: "像素化", tip: "马赛克像素化过渡" },
  slideright: { name: "右滑", tip: "后一段从左侧推入" },
  slideup: { name: "上滑", tip: "后一段从下方推入" },
  slidedown: { name: "下滑", tip: "后一段从上方推入" },
  smoothright: { name: "平滑右推", tip: "平滑地向右推移" },
  smoothup: { name: "平滑上推", tip: "平滑地向上推移" },
  smoothdown: { name: "平滑下推", tip: "平滑地向下推移" },
  circleclose: { name: "圆形闭合", tip: "画面向中心圆形收拢" },
  wipeleft: { name: "左擦除", tip: "向左擦除切换" },
  wiperight: { name: "右擦除", tip: "向右擦除切换" },
};
const TRANS_CARDS: { id: string; icon: string }[] = [
  { id: "cut", icon: '<rect x="3" y="6" width="7.5" height="12" rx="2"/><rect x="13.5" y="6" width="7.5" height="12" rx="2"/><path d="M12 5v14" stroke-dasharray="1.5 2.5"/>' },
  { id: "fade", icon: '<rect x="3" y="6" width="11" height="12" rx="2" opacity=".9"/><rect x="10" y="6" width="11" height="12" rx="2" opacity=".4"/>' },
  { id: "slideleft", icon: '<rect x="2.5" y="6" width="8.5" height="12" rx="2" opacity=".9"/><rect x="14" y="6" width="7.5" height="12" rx="2" opacity=".4"/><path d="M9 12h4.5m0 0-1.8-1.8M13.5 12l-1.8 1.8"/>' },
  { id: "dissolve", icon: '<rect x="3" y="6" width="8" height="12" rx="2" opacity=".88"/><rect x="13" y="6" width="8" height="12" rx="2" opacity=".88" stroke-dasharray="2 2.6"/><path d="M11 12h2"/>' },
];
const MORE_TRANS = ["fadeblack", "fadewhite", "smoothleft", "circleopen", "pixelize", "slideright", "slideup", "slidedown", "smoothright", "smoothup", "smoothdown", "circleclose", "wipeleft", "wiperight"];

const FITS: [string, string, string][] = [
  ["contain", "完整显示（补黑边）", "等比缩放，不裁剪（留黑边）"],
  ["cover", "裁剪填充（铺满画面）", "铺满画面，边缘可能被裁"],
  ["blur", "模糊背景（不留黑边）", "背景模糊填充，不裁剪"],
  ["auto", "智能去黑边", "先裁掉自带黑边，再完整显示"],
  ["autocover", "去黑边 + 裁剪填满", "先裁黑边，再铺满画布"],
  ["autoblur", "去黑边 + 模糊背景", "先裁黑边，再用模糊背景填充"],
];
const CANVASES: [string, string][] = [
  ["auto", "自动（跟随多数）"],
  ["1080x1920", "竖屏 1080×1920"],
  ["1920x1080", "横屏 1920×1080"],
  ["720x1280", "竖屏 720×1280"],
  ["1080x1080", "方形 1080×1080"],
];
const FPS_OPTIONS: [string, string][] = [
  ["0", "跟随第一段"],
  ["25", "25 fps"],
  ["30", "30 fps"],
  ["60", "60 fps"],
];
const COVER_FITS: [string, string][] = [
  ["blur", "模糊背景（不留黑边）"],
  ["cover", "裁剪填充（铺满画面）"],
  ["contain", "完整显示（补黑边）"],
];
const STEP_AT = [0, 0.03, 0.1, 0.22, 0.34, 0.9];

/* ---------------- 图标 ---------------- */
const ICO_MERGE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="6.5" height="12" rx="1.8"/><rect x="14.5" y="6" width="6.5" height="12" rx="1.8"/><path d="M11 12h2"/></svg>';
const ICO_SPIN = '<svg class="spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5"/></svg>';
const ICO_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const ICO_PLAY = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>';
const ICO_WAVE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4"/></svg>';
const ICO_REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 0 0-13.7-5.3L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 13.7 5.3L20 16"/><path d="M20 20v-4h-4"/></svg>';
const ICO_CHEVRON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
const ICO_INFO = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.2"/></svg>';
const ICO_GRIP = '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
const ICO_UP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5m0 0-5 5m5-5 5 5"/></svg>';
const ICO_DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14m0 0-5-5m5 5 5-5"/></svg>';
const ICO_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ICO_PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M5 12h14"/></svg>';
const ICO_TRANS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v14m0 0-4-4m4 4 4-4"/></svg>';
const ICO_DONE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

function Raw({ html, className }: { html: string; className?: string }) {
  return <span className={className} style={{ display: "inline-flex", alignItems: "center" }} dangerouslySetInnerHTML={{ __html: html }} />;
}

/** 解析后端日志：`[HH:MM:SS] 文本`，按关键字着色（完成/输出/失败等） */
function parseLog(raw: string): LogRow[] {
  const rows: LogRow[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let t = "";
    let text = line;
    const m = line.match(/^\[(\d{2}:\d{2}:\d{2})\]\s*(.*)$/);
    if (m) {
      t = m[1];
      text = m[2];
    }
    let cls: string | undefined;
    if (/^(ERROR|失败：|\[错误\])/.test(text)) cls = "err";
    else if (/^完成：/.test(text)) cls = "ok";
    else if (/^输出：/.test(text)) cls = "acc";
    else if (/^(画面适配：|自动盖黑边)/.test(text)) cls = "dim";
    else if (/^任务已停止/.test(text)) cls = "warn";
    rows.push({ t, text, cls });
  }
  return rows;
}

export default function ConcatTool({ servicePort, onOpenEditor }: { servicePort: number; onOpenEditor?: (stem: string) => void }) {
  const api = useMemo(() => createApi(servicePort), [servicePort]);
  const base = api.base;

  /* ---------------- 素材 / 序列 ---------------- */
  const [videos, setVideos] = useState<Video[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [tab, setTab] = useState("全部");
  const [fits, setFits] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [scanErr, setScanErr] = useState("");

  /* ---------------- 输出设置 ---------------- */
  const [mode, setMode] = useState("fade");
  const [transition, setTransition] = useState(0.6);
  const [canvas, setCanvas] = useState("auto");
  const [fps, setFps] = useState("0");
  const [defaultFit, setDefaultFit] = useState("contain");
  const [outName, setOutName] = useState("");
  const [trimBlack, setTrimBlack] = useState(true);
  const [normAudio, setNormAudio] = useState(true);
  const [cover, setCover] = useState<Cover | null>(null);
  const [coverDuration, setCoverDuration] = useState(2);
  const [coverFit, setCoverFit] = useState("blur");
  const [autoName, setAutoName] = useState(() => autoFileName());

  /* ---------------- 任务 / 交互 ---------------- */
  const [task, setTask] = useState<ConcatTask>({ running: false });
  const [dirty, setDirty] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [hl, setHl] = useState<number | null>(null);
  const [dragName, setDragName] = useState<string | null>(null);
  const [overName, setOverName] = useState<string | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [toast, setToast] = useState({ show: false, text: "" });

  const taskRef = useRef(task);
  taskRef.current = task;
  const toastTimer = useRef(0);
  const hlTimer = useRef(0);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);

  const notify = useCallback((text: string) => {
    setToast({ show: true, text });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast((cur) => ({ ...cur, show: false })), 2400);
  }, []);

  /* 有任务（运行中/已完成/已失败）时改设置或序列，结果即视为过期 */
  const markChanged = useCallback(() => {
    const t = taskRef.current;
    if (t.running || t.done || t.error || t.cancelled) setDirty(true);
  }, []);

  /* ---------------- 数据加载 ---------------- */
  const load = useCallback(async (opts?: { quiet?: boolean; announce?: boolean }) => {
    const quiet = !!opts?.quiet;
    if (!quiet) setLoading(true);
    try {
      const result = await api.get<{ videos: Video[]; task?: ConcatTask }>("/api/concat/list");
      const next = (result.videos || []) as Video[];
      setVideos(next);
      setScanErr("");
      setPicked((cur) => cur.filter((name) => next.some((v) => v.name === name)));
      if (result.task) {
        taskRef.current = result.task;
        setTask(result.task);
      }
      if (opts?.announce) notify(`已重新扫描素材目录，共 ${next.length} 个视频`);
    } catch (error) {
      const msg = error instanceof Error ? error.message : "无法读取视频素材";
      setScanErr(msg);
      if (!quiet) notify(msg);
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [api, notify]);

  const poll = useCallback(async () => {
    try {
      const next = await api.get<ConcatTask>("/api/concat/task");
      const prev = taskRef.current;
      taskRef.current = next;
      setTask(next);
      if (prev.running && !next.running) {
        if (next.done && !next.error) {
          const file = next.out ? next.out.split(/[\\/]/).pop() || next.out : "";
          notify("拼接完成：" + file);
          void load({ quiet: true });
        } else if (next.error && !next.cancelled) {
          notify("拼接失败：" + String(next.error).split("\n")[0]);
          void load({ quiet: true });
        }
      }
    } catch {
      /* 保留上一份已知任务状态，下一轮继续轮询 */
    }
  }, [api, load, notify]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (!task.running) return;
    const timer = window.setInterval(() => { void poll(); }, 800);
    return () => window.clearInterval(timer);
  }, [task.running, poll]);

  useEffect(() => () => {
    window.clearTimeout(toastTimer.current);
    window.clearTimeout(hlTimer.current);
  }, []);

  useEffect(() => {
    if (!preview) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setPreview(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [preview]);

  /* ---------------- 派生数据 ---------------- */
  const byName = useMemo(() => new Map(videos.map((v) => [v.name, v])), [videos]);
  const segs = useMemo(() => picked.map((name) => byName.get(name)).filter((v): v is Video => Boolean(v)), [picked, byName]);
  const running = !!task.running;
  const failed = !running && !!task.error && !task.cancelled;
  const stopped = !running && !!task.cancelled;
  const doneOk = !running && !!task.done && !task.error;
  const status: RStatus = running ? "running" : stopped ? "stopped" : failed ? "error" : doneOk ? (dirty ? "stale" : "done") : "idle";

  const transName = (TRANS_ALL[mode] || { name: mode }).name;
  const canStart = picked.length >= 2 || (!!cover && picked.length >= 1);

  const calc = useMemo(() => {
    /* 帧率：跟随第一段 → 规范到整档（与 scripts/concat_videos.py 一致） */
    const rawFps = fps === "0" ? (segs[0]?.fps || 30) : Number(fps) || 30;
    let fpsEff = rawFps > 120 ? 30 : rawFps;
    if (Math.abs(fpsEff - Math.round(fpsEff)) <= 0.6) fpsEff = Math.round(fpsEff);
    const fpsInt = Math.max(1, Math.round(fpsEff));

    /* 封面时长对齐整帧 */
    const coverDurEff = cover ? Math.round(clamp(coverDuration, 0.4, 10) * fpsInt) / fpsInt : 0;

    /* 画布：显式值直接用；auto 按总时长加权取多数方向、再取该方向下用得最久的分辨率（奇数向上取偶） */
    let cw = 1080;
    let ch = 1920;
    if (canvas !== "auto") {
      const [w, h] = canvas.split("x").map(Number);
      if (w > 0 && h > 0) { cw = w; ch = h; }
    } else if (segs.length) {
      const orient = (w: number, h: number) => (h > w ? "v" : w > h ? "h" : "s");
      const tally = new Map<string, { w: number; h: number; t: number }>();
      const byOrient = new Map<string, number>();
      for (const s of segs) {
        if (!s.w || !s.h) continue;
        const key = s.w + "x" + s.h;
        const cur = tally.get(key) || { w: s.w, h: s.h, t: 0 };
        cur.t += s.dur;
        tally.set(key, cur);
        const o = orient(s.w, s.h);
        byOrient.set(o, (byOrient.get(o) || 0) + s.dur);
      }
      if (tally.size) {
        let bestO = "";
        let bestT = -1;
        byOrient.forEach((t, o) => { if (t > bestT) { bestT = t; bestO = o; } });
        let best: { w: number; h: number; t: number } | null = null;
        for (const c of Array.from(tally.values())) {
          if (orient(c.w, c.h) !== bestO) continue;
          if (!best || c.t > best.t) best = c;
        }
        if (best) {
          const b = best as { w: number; h: number };
          cw = b.w + (b.w % 2);
          ch = b.h + (b.h % 2);
        }
      }
    }

    /* 过渡时长：不能超过最短片段的一半（含封面），< 0.12s 退化为硬切 */
    const durs = [...(cover ? [coverDurEff] : []), ...segs.map((s) => Math.max(0, s.dur))];
    const shortest = durs.length ? Math.min(...durs) : 0;
    let effMode = mode;
    let effDur = 0;
    if (mode !== "cut" && durs.length >= 2) {
      effDur = Math.max(0.1, Math.min(transition, shortest / 2 - 0.02, 3.0));
      if (effDur < 0.12) { effMode = "cut"; effDur = 0; }
    }
    const overlapN = effMode === "cut" ? 0 : Math.max(0, durs.length - 1);
    const allDur = durs.reduce((a, b) => a + b, 0);
    const segRaw = segs.reduce((a, s) => a + Math.max(0, s.dur), 0);
    const total = Math.max(0, allDur - (effMode === "cut" ? 0 : effDur * Math.max(0, durs.length - 1)));
    const sizeMb = total * 0.07 * ((cw * ch) / (1080 * 1920)) * Math.pow(fpsInt / 30, 0.35);
    return { fpsInt, coverDurEff, cw, ch, shortest, effMode, effDur, overlapN, allDur, segRaw, total, sizeMb };
  }, [segs, fps, canvas, cover, coverDuration, mode, transition]);

  const visibleVideos = useMemo(() => videos.filter((v) => tab === "全部" || v.kind === tab), [videos, tab]);
  const tabCounts = useMemo(() => {
    const counts: Record<string, number> = { 全部: videos.length, 原片: 0, 成片: 0, 底片: 0, 拼接: 0 };
    videos.forEach((v) => { counts[v.kind] = (counts[v.kind] || 0) + 1; });
    return counts;
  }, [videos]);

  const resolvedOut = outName.trim() ? (/\.mp4$/i.test(outName.trim()) ? outName.trim() : outName.trim() + ".mp4") : autoName;

  /* 进度 / 步骤 */
  const pctRaw = clamp((task.pct || 0) * 100, 0, 100);
  const pct = status === "done" ? 100 : status === "stale" || status === "idle" ? 0 : Math.round(pctRaw);
  const steps = useMemo(() => [
    { label: "校验素材", run: "校验素材与画幅…" },
    { label: "归一画布", run: `归一画布 ${calc.cw}×${calc.ch} · ${calc.fpsInt} fps…` },
    { label: "段落预处理", run: `逐段预处理：${trimBlack ? "剪黑边" : "保留黑边"} / ${normAudio ? "音量统一" : "保留原音量"}…` },
    { label: "片头封面", run: cover ? `写入片头封面 ${coverDuration.toFixed(1)} s…` : "未设置片头封面，跳过…" },
    {
      label: calc.effMode === "cut" ? "硬切拼接" : `${transName}拼接`,
      run: calc.effMode === "cut" ? `硬切拼接 ${segs.length + (cover ? 1 : 0)} 段…` : `转场拼接：${transName} ${calc.effDur.toFixed(1)} s × ${calc.overlapN} 处…`,
    },
    { label: "封装输出", run: "封装输出 MP4（H.264 + AAC）…" },
  ], [calc, trimBlack, normAudio, cover, coverDuration, transName, segs.length]);

  let runIdx = -1;
  if (status === "running") {
    const p = pctRaw / 100;
    runIdx = 0;
    for (let i = 0; i < STEP_AT.length; i++) if (p >= STEP_AT[i]) runIdx = i;
  }
  const stepsAllDone = status === "done";

  const logRows = useMemo(() => parseLog(task.log || ""), [task.log]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [task.log, status]);

  const outFile = task.out ? task.out.split(/[\\/]/).pop() || task.out : "";
  const resultUrl = outFile ? `${base}/api/concat/stream?f=${encodeURIComponent(outFile)}` : "";
  const editStem = outFile.replace(/\.mp4$/i, "");
  const outVideo = outFile ? videos.find((v) => v.name === outFile) : undefined;
  const doneMeta = outVideo
    ? `${fmtDur(outVideo.dur)} · ${outVideo.w}×${outVideo.h} · ${Math.round(outVideo.fps)} fps · ${fmtBytes(outVideo.size)}`
    : `${fmtDur(calc.total)} · ${calc.cw}×${calc.ch} · ${calc.fpsInt} fps · 约 ${fmtEstimate(calc.sizeMb)}`;

  /* ---------------- 操作 ---------------- */
  const toggle = (name: string) => {
    const on = picked.includes(name);
    // 用函数式更新，连续快速点击多张素材时每次都基于最新队列累加，不会互相覆盖
    setPicked((cur) => (cur.includes(name) ? cur.filter((item) => item !== name) : [...cur, name]));
    notify(on ? "已移出序列：" + name : `已加入序列 #${picked.length + 1}：${name}`);
    markChanged();
  };
  const removeAt = (name: string) => {
    setPicked((cur) => cur.filter((item) => item !== name));
    notify("已移出序列：" + name);
    markChanged();
  };
  const move = (index: number, dir: number) => {
    const target = index + dir;
    if (target < 0 || target >= picked.length) return;
    const next = [...picked];
    [next[index], next[target]] = [next[target], next[index]];
    setPicked(next);
    markChanged();
  };
  const reorder = (from: string, to: string) => {
    setPicked((cur) => {
      const a = cur.indexOf(from);
      const b = cur.indexOf(to);
      if (a < 0 || b < 0 || a === b) return cur;
      const next = [...cur];
      const [item] = next.splice(a, 1);
      next.splice(b, 0, item);
      return next;
    });
    markChanged();
  };
  const clearAll = () => {
    if (!picked.length && !cover) return;
    setPicked([]);
    setFits({});
    notify("已清空拼接序列");
    markChanged();
  };
  const setAdapt = (name: string, value: string) => {
    setFits((cur) => {
      const next = { ...cur };
      if (!value || value === "inherit") delete next[name];
      else next[name] = value;
      return next;
    });
    markChanged();
  };

  const highlight = (index: number) => {
    setHl(index);
    const el = document.querySelector(`.concat-studio .seg[data-idx="${index}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    window.clearTimeout(hlTimer.current);
    hlTimer.current = window.setTimeout(() => setHl(null), 1500);
  };

  const uploadCover = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) { notify("封面请选择 PNG、JPG 等图片文件"); return; }
    try {
      const data = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(new Error("读取封面文件失败"));
        reader.readAsDataURL(file);
      });
      const dimensions = await new Promise<{ w: number; h: number }>((resolve) => {
        const image = new Image();
        image.onload = () => resolve({ w: image.naturalWidth, h: image.naturalHeight });
        image.onerror = () => resolve({ w: 0, h: 0 });
        image.src = data;
      });
      const result = await api.post<{ ok: boolean; err?: string; name: string; url: string }>("/api/upload-image", { data, name: file.name });
      if (!result.ok) throw new Error(result.err || "封面上传失败");
      setCover({ name: file.name, file: result.name, url: `${base}${result.url}`, ...dimensions });
      markChanged();
      notify(`已设置片头封面：${file.name} · ${coverDuration.toFixed(1)} s`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "封面上传失败");
    }
  };

  const start = async () => {
    if (running) return;
    if (!canStart) {
      notify(picked.length === 0
        ? (cover ? "已添加片头封面，再选择 1 个视频素材即可开始" : "请先在左侧选择至少 2 个视频素材")
        : "至少选择 2 段视频；如果添加了片头封面，可以只选择 1 段视频");
      return;
    }
    if (!outName.trim()) setAutoName(autoFileName());
    setDirty(false);
    setCancelling(false);
    setTask({ running: true, pct: 0, log: "", phase: "准备中" });
    taskRef.current = { running: true, pct: 0, log: "", phase: "准备中" };
    try {
      const body: Record<string, unknown> = {
        files: picked,
        mode,
        dur: transition,
        canvas,
        fits: picked.map((name) => fits[name] || defaultFit),
        fit: defaultFit,
        fps: Number(fps) || 0,
        trimBlack,
        normAudio,
        out: outName.trim(),
      };
      if (cover) body.cover = { name: cover.file, dur: coverDuration, fit: coverFit };
      const result = await api.post<{ ok: boolean; err?: string }>("/api/concat/run", body);
      if (!result.ok) throw new Error(result.err || "拼接任务启动失败");
      notify("拼接任务已提交");
      void poll();
    } catch (error) {
      const msg = error instanceof Error ? error.message : "拼接任务启动失败";
      const next: ConcatTask = { running: false, error: msg };
      taskRef.current = next;
      setTask(next);
      notify(msg);
    }
  };

  const cancel = async () => {
    if (cancelling) return;
    setCancelling(true);
    try {
      const result = await api.post<{ ok: boolean; err?: string }>("/api/concat/cancel", {});
      if (!result.ok) throw new Error(result.err || "取消失败");
      notify("已请求停止拼接任务");
      void poll();
    } catch (error) {
      notify(error instanceof Error ? error.message : "取消任务失败");
    } finally {
      setCancelling(false);
    }
  };

  const openDir = async () => {
    if (!outFile) return;
    const target = task.out || outFile;
    try {
      const res = await window.zeroFocusDesktop?.openPath?.(target);
      if (res?.ok) return;
    } catch { /* 回退到复制目录 */ }
    const dirPath = target.replace(/[\\/][^\\/]*$/, "");
    try {
      await navigator.clipboard.writeText(dirPath);
      notify("已复制输出目录：" + dirPath);
    } catch {
      notify("输出目录：" + dirPath);
    }
  };

  const openPreview = (v: Video) => {
    setPreview({
      url: `${base}/api/concat/stream?f=${encodeURIComponent(v.name)}`,
      title: v.name,
      meta: `${v.w}×${v.h} · ${fmtDur(v.dur)} · ${fmtBytes(v.size)} · ${v.audio ? "含音轨" : "无音轨"}`,
    });
  };

  /* ---------------- 小组件 ---------------- */
  const rangeStyle = (value: number, min: number, max: number) => ({ "--p": `${(((value - min) / (max - min)) * 100).toFixed(1)}%` } as CSSProperties);
  const pillCls = status === "running" ? "r-pill run"
    : status === "done" ? "r-pill done"
      : status === "stale" || status === "stopped" ? "r-pill stale"
        : status === "error" ? "r-pill err" : "r-pill";
  const pillTxt = status === "running" ? "拼接中" : status === "done" ? "已完成" : status === "stale" ? "设置已变更" : status === "stopped" ? "已停止" : status === "error" ? "处理失败" : "等待开始";
  const stageTxt = status === "running" ? steps[runIdx].run
    : status === "done" ? "拼接完成"
      : status === "stale" ? "设置已变更，等待重新拼接"
        : status === "stopped" ? "已手动停止拼接任务"
          : status === "error" ? String(task.error || "处理失败").split("\n")[0] : "任务尚未启动";
  const mergeDisabled = running || !canStart;
  const mergeIcon = running ? ICO_SPIN : ICO_MERGE;
  const mergeLabel = running ? "拼接中…" : "开始拼接";

  const footHint = running
    ? "正在拼接，进度与 ffmpeg 输出见「拼接任务」面板"
    : picked.length === 0
      ? (cover ? "已添加片头封面，再选择 1 个视频素材即可开始" : "先在左侧选择至少 2 个视频素材")
      : !canStart
        ? "还需再选 1 个视频；或添加片头封面后单段也能直接拼接"
        : `将输出 ${resolvedOut} · ${calc.cw}×${calc.ch} · ${fmtDur(calc.total)} · 仅本机处理`;

  const moreValue = MORE_TRANS.includes(mode) ? mode : "";
  const curTransTip = (TRANS_ALL[mode] || { tip: "" }).tip.split("，")[0];
  const fitHint = FITS.find((f) => f[0] === defaultFit)?.[2] || "";

  return (
    <div className="concat-studio">
      <div className="app">
        {/* ================= 顶栏 ================= */}
        <header className="topbar">
          <div className="brand">
            <div className="brand-mark"><Raw html={'<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="6.5" height="12" rx="1.8"/><rect x="14.5" y="6" width="6.5" height="12" rx="1.8"/><path d="M11 12h2"/></svg>'} /></div>
            <div className="brand-text"><h1>视频拼接</h1><span>MERGE &amp; CONCAT</span></div>
          </div>
          <div className="topbar-divider" />
          <div className="meta-chips">
            <span className="mchip">输出 <b>{calc.cw} × {calc.ch}</b></span>
            <span className="mchip"><b>{calc.fpsInt}</b> fps</span>
            <span className="mchip">成片约 <b>{fmtDur(calc.total)}</b></span>
          </div>
          <div className="topbar-spacer" />
          <div className="topbar-actions">
            <span className="saved"><i />本地工作区</span>
            <button className="btn ghost" type="button" onClick={() => void load({ announce: true })} disabled={loading}>
              <Raw html={ICO_REFRESH} className={loading ? "spin" : undefined} />
              刷新素材
            </button>
            <button className="btn primary" type="button" onClick={() => void start()} disabled={mergeDisabled}>
              <Raw html={mergeIcon} />
              {mergeLabel}
            </button>
          </div>
        </header>

        {/* ================= 工作区 ================= */}
        <div className="cc-workspace">
          {/* ---------- 左：素材库 ---------- */}
          <section className="panel media-panel">
            <div className="phead">
              <div className="group-title"><span className="step">01</span>素材库</div>
              <span className="pill-count">{videos.length} 个视频</span>
            </div>
            <div className="tabs">
              {TABS.map((t) => (
                <button key={t} type="button" className={tab === t ? "is-on" : ""} onClick={() => setTab(t)}>
                  {t}<em>{tabCounts[t] ?? 0}</em>
                </button>
              ))}
            </div>
            <div className="vid-list">
              {visibleVideos.length ? visibleVideos.map((v) => {
                const ord = picked.indexOf(v.name);
                const on = ord >= 0;
                return (
                  <div
                    key={v.name}
                    className={"vid" + (on ? " is-on" : "")}
                    role="checkbox"
                    aria-checked={on}
                    tabIndex={0}
                    title="点击加入或移出拼接序列"
                    onClick={() => toggle(v.name)}
                    onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(v.name); } }}
                  >
                    <span className="cbx"><Raw html={ICO_CHECK} /></span>
                    <span className="v-thumb">
                      <img src={`${base}/api/concat/thumb?f=${encodeURIComponent(v.name)}`} alt="" loading="lazy" />
                      <button className="v-prev" type="button" title="预览视频" aria-label={`预览 ${v.name}`} onClick={(event) => { event.stopPropagation(); openPreview(v); }}>
                        <Raw html={ICO_PLAY} />
                      </button>
                    </span>
                    <span className="v-main">
                      <span className="v-name" title={v.name}>{v.name}</span>
                      <span className="v-meta">{v.w}×{v.h} · {fmtDur(v.dur)} · {fmtBytes(v.size)}</span>
                      <span className="v-foot">
                        <span className={"v-audio" + (v.audio ? "" : " off")}><Raw html={ICO_WAVE} />{v.audio ? "含音轨" : "无音轨"}</span>
                      </span>
                    </span>
                    <span className="v-side">
                      <span className={"tag " + (KIND_CLS[v.kind] || "raw")}>{v.kind}</span>
                      {on && <span className="v-ord" title="在序列中的位置">#{ord + 1}</span>}
                    </span>
                  </div>
                );
              }) : (
                <div className="vid-empty">
                  {loading ? "正在扫描素材…" : <>该分类下暂无视频素材<br />切换到「全部」查看已扫描的 {videos.length} 个视频</>}
                </div>
              )}
            </div>
            <div className="media-foot">
              {scanErr
                ? <span className="mf-l" style={{ color: "#ffb3bc" }} title={scanErr}>{scanErr}</span>
                : <span className="mf-l">已扫描到 <b>{videos.length}</b> 个视频素材 · 已选 <b>{picked.length}</b></span>}
              <button className="link" type="button" disabled={!picked.length && !cover} onClick={clearAll}>清空选择</button>
            </div>
          </section>

          {/* ---------- 中：序列 + 任务 ---------- */}
          <div className="col-center">
            <section className="panel seq-panel">
              <div className="phead">
                <div className="group-title"><span className="step">02</span>拼接序列</div>
                <div className="seq-head-r">
                  <span className="seq-hint">拖动行或使用 ↑ ↓ 调整顺序</span>
                  <span className="pill-count">{segs.length} 段</span>
                </div>
              </div>

              <div className="struct">
                <div className="struct-top">
                  <span>成片结构</span>
                  <em>{segs.length || cover ? `共 ${segs.length} 段 · 成片约 ${fmtDur(calc.total)}` : "等待添加素材"}</em>
                </div>
                <div className="struct-bar">
                  {!segs.length && !cover ? (
                    <div className="struct-empty">选择素材后，这里会按比例显示成片结构：片头封面 → 各段依次拼接</div>
                  ) : (
                    <>
                      {cover && (() => {
                        const g = calc.total > 0 ? (calc.coverDurEff / calc.total) * 100 : 0;
                        return (
                          <div className="sb cover" style={{ flex: `${calc.coverDurEff.toFixed(2)} 1 0%` }} title={`片头封面 · ${calc.coverDurEff.toFixed(1)} s`}>
                            {g > 10 ? `封面 ${calc.coverDurEff.toFixed(1)}s` : g > 5 ? "封面" : ""}
                          </div>
                        );
                      })()}
                      {segs.map((s, i) => {
                        const g = calc.total > 0 ? (s.dur / calc.total) * 100 : 0;
                        const txt = g > 8 ? `${i + 1} · ${fmtDur(s.dur)}` : g > 3.5 ? String(i + 1) : "";
                        return (
                          <div
                            key={s.name}
                            className={`sb k${i % 4}`}
                            style={{ flex: `${Math.max(0, s.dur).toFixed(2)} 1 0%` }}
                            title={`第 ${i + 1} 段 · ${s.name} · ${fmtDur(s.dur)}`}
                            onClick={() => highlight(i)}
                          >
                            {txt}
                          </div>
                        );
                      })}
                    </>
                  )}
                </div>
                <div className="struct-legend">
                  {cover && <span className="lg cover"><i />片头封面 <b>{calc.coverDurEff.toFixed(1)}s</b></span>}
                  {segs.length > 0 && <span className="lg seg"><i />素材 <b>{segs.length} 段 · {fmtDur(calc.segRaw)}</b></span>}
                  {segs.length > 0 && (
                    <span className="lg trans">
                      <i />
                      {calc.overlapN > 0 && calc.effDur > 0
                        ? <>{transName} <b>{calc.effDur.toFixed(1)}s × {calc.overlapN}</b></>
                        : <>硬切 <b>无重叠</b></>}
                    </span>
                  )}
                </div>
              </div>

              <div className="seq-list">
                {!segs.length ? (
                  <div className="seq-empty">
                    <span className="se-ico"><Raw html={ICO_MERGE} /></span>
                    <b>拼接序列还是空的</b>
                    <p>从左侧素材库勾选视频，它们会按勾选顺序排在这里；拖动行或使用行内箭头可以调整先后。</p>
                    <span className="se-steps"><em>①</em> 勾选素材 <span>→</span> <em>②</em> 调整顺序 <span>→</span> <em>③</em> 右侧设转场 <span>→</span> <em>④</em> 开始拼接</span>
                  </div>
                ) : segs.map((s, i) => {
                  const cut = calc.effMode === "cut" || calc.effDur <= 0;
                  return (
                    <div key={s.name}>
                      {i > 0 && (
                        <div className="trans">
                          <span className="tl" />
                          <span className={"t-pill" + (cut ? " cut" : "")}>
                            {cut ? "硬切 · 无过渡" : <><Raw html={ICO_TRANS} />{transName} <b>{calc.effDur.toFixed(1)}s</b></>}
                          </span>
                        </div>
                      )}
                      <div
                        className={"seg" + (hl === i ? " is-hl" : "") + (dragName === s.name ? " dragging" : "") + (overName === s.name && dragName !== s.name ? " drag-over" : "")}
                        data-idx={i}
                        draggable
                        onDragStart={(event) => {
                          setDragName(s.name);
                          event.dataTransfer.effectAllowed = "move";
                          try { event.dataTransfer.setData("text/plain", s.name); } catch { /* ignore */ }
                        }}
                        onDragEnd={() => { setDragName(null); setOverName(null); }}
                        onDragOver={(event) => {
                          if (!dragName) return;
                          event.preventDefault();
                          event.dataTransfer.dropEffect = "move";
                          if (s.name !== dragName && overName !== s.name) setOverName(s.name);
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          const from = dragName || event.dataTransfer.getData("text/plain");
                          setDragName(null);
                          setOverName(null);
                          if (from && from !== s.name) reorder(from, s.name);
                        }}
                      >
                        <span className="s-handle" title="按住拖动排序"><Raw html={ICO_GRIP} /></span>
                        <span className="s-idx">{pad(i + 1)}</span>
                        <span className="s-thumb"><img src={`${base}/api/concat/thumb?f=${encodeURIComponent(s.name)}`} alt="" loading="lazy" /></span>
                        <span className="s-main">
                          <span className="s-name" title={s.name}>{s.name}</span>
                          <span className="s-meta">
                            <span>{s.w}×{s.h}</span><i className="d" /><span>{fmtDur(s.dur)}</span><i className="d" /><span>{fmtBytes(s.size)}</span><i className="d" /><span>{s.audio ? "含音轨" : "无音轨"}</span>
                          </span>
                        </span>
                        <div className="s-adapt">
                          <span className="sel">
                            <select value={fits[s.name] || "inherit"} title="该段的画面适配方式" onChange={(event) => setAdapt(s.name, event.target.value)}>
                              <option value="inherit">适配：跟随默认</option>
                              {FITS.map(([value, label]) => <option key={value} value={value}>适配：{label.replace(/（.*?）/, "")}</option>)}
                            </select>
                            <Raw html={ICO_CHEVRON} />
                          </span>
                        </div>
                        <span className="s-acts">
                          <button className="iact up" type="button" title="上移" aria-label="上移" disabled={i === 0} onClick={() => move(i, -1)}><Raw html={ICO_UP} /></button>
                          <button className="iact down" type="button" title="下移" aria-label="下移" disabled={i === segs.length - 1} onClick={() => move(i, 1)}><Raw html={ICO_DOWN} /></button>
                          <button className="iact rm" type="button" title="移出序列" aria-label="移出序列" onClick={() => removeAt(s.name)}><Raw html={ICO_X} /></button>
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="seq-foot">
                <div className="seq-stats">
                  {!segs.length && !cover ? (
                    <>共 <b>0</b> 段<span className="sp">·</span>素材 <b>0:00</b><span className="sp">·</span>成片约 <b>0:00</b></>
                  ) : (
                    <>
                      共 <b>{segs.length}</b> 段<span className="sp">·</span>素材 <b>{fmtDur(calc.segRaw)}</b>
                      <span className="sp">·</span>{calc.overlapN > 0 && calc.effDur > 0 ? <>转场重叠 <b>{calc.effDur * calc.overlapN > 0 ? `-${(calc.effDur * calc.overlapN).toFixed(1)} s` : "-0.0 s"}</b></> : <>硬切 <b>无重叠</b></>}
                      {cover && <><span className="sp">·</span>片头 <b>+{calc.coverDurEff.toFixed(1)} s</b></>}
                      <span className="sp">·</span>成片约 <b>{fmtDur(calc.total)}</b>
                    </>
                  )}
                </div>
              </div>
            </section>

            {/* 05 拼接任务 */}
            <section className={"panel render-panel" + (status === "done" ? " done" : "")}>
              <div className="r-head">
                <div className="r-head-l">
                  <div className="group-title"><span className="step">05</span>拼接任务</div>
                </div>
                <div className="r-head-r">
                  {running && (
                    <button className="btn ghost sm" type="button" onClick={() => void cancel()} disabled={cancelling}>
                      {cancelling ? "正在停止…" : "停止任务"}
                    </button>
                  )}
                  <span className={pillCls}><i /><span>{pillTxt}</span></span>
                </div>
              </div>
              <div className="r-steps">
                {steps.map((s, i) => {
                  const cls = stepsAllDone || i < runIdx ? "done" : i === runIdx ? "run" : "";
                  return (
                    <span key={s.label} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                      {i > 0 && <span className="rstep-sep" />}
                      <span className={"rstep " + cls}><i />{s.label}</span>
                    </span>
                  );
                })}
              </div>
              <div className="r-prog">
                <span className="r-stage" title={stageTxt}>{stageTxt}</span>
                <div className="r-bar"><i style={{ width: `${pct}%` }} /></div>
                <span className="r-pct">{pct}<small>%</small></span>
              </div>
              <div className="r-log" ref={logRef}>
                {!logRows.length && status === "running" && <span className="dim">正在提交任务，等待 ffmpeg 输出…</span>}
                {!logRows.length && status === "error" && <span className="err">{task.error}</span>}
                {!logRows.length && (status === "idle" || status === "stale" || status === "stopped" || status === "done") && <span className="dim">处理进度和 ffmpeg 输出会显示在这里。</span>}
                {logRows.map((row, i) => (
                  <span className="row" key={i}>
                    {row.t && <span className="t">{row.t} </span>}
                    {row.cls ? <span className={row.cls}>{row.text}</span> : row.text}
                  </span>
                ))}
                {status === "stale" && <span className="row"><span className="warn">设置或序列已变更，上次结果已过期，请重新开始拼接。</span></span>}
                {failed && task.error && !logRows.some((r) => r.cls === "err") && <span className="row"><span className="err">{task.error}</span></span>}
              </div>
              {status === "done" && outFile && (
                <div className="r-done">
                  <span className="rd-ico"><Raw html={ICO_DONE} /></span>
                  <span className="rd-main"><b title={outFile}>{outFile}</b><span title={doneMeta}>{doneMeta}</span></span>
                  <span className="rd-acts">
                    <button className="btn ghost sm" type="button" onClick={() => setPreview({ url: resultUrl, title: outFile, meta: doneMeta })}>播放成片</button>
                    <button className="btn soft sm" type="button" onClick={() => onOpenEditor?.(editStem)}>继续添加字幕</button>
                    <button className="btn ghost sm" type="button" onClick={() => void openDir()}>打开输出目录</button>
                  </span>
                </div>
              )}
            </section>
          </div>

          {/* ---------- 右：画面与输出设置 ---------- */}
          <aside className="panel out-panel">
            <div className="out-head">
              <div className="group-title"><span className="step">03</span>画面与输出设置</div>
              <span className="pill-count">{calc.cw}×{calc.ch}</span>
            </div>
            <div className="out-body">
              <div className="fld">
                <div className="fl"><span className="lb">过渡效果</span><span className="val">{mode === "cut" ? "硬切 · 无过渡" : `${transName}${curTransTip ? " · " + curTransTip : ""}`}</span></div>
                <div className="trans-grid">
                  {TRANS_CARDS.map((t) => (
                    <button key={t.id} className={"tcard" + (mode === t.id ? " is-on" : "")} type="button" title={TRANS_ALL[t.id].tip} onClick={() => { setMode(t.id); markChanged(); }}>
                      <Raw html={`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${t.icon}</svg>`} />
                      {TRANS_ALL[t.id].name}
                    </button>
                  ))}
                </div>
                <div className="sel" title="更多 ffmpeg 过渡效果">
                  <select value={moreValue} onChange={(event) => { if (event.target.value) { setMode(event.target.value); markChanged(); } }}>
                    <option value="">{moreValue ? `更多过渡：${TRANS_ALL[moreValue].name}` : "更多过渡效果…"}</option>
                    {MORE_TRANS.map((id) => <option key={id} value={id}>{TRANS_ALL[id].name} · {TRANS_ALL[id].tip}</option>)}
                  </select>
                  <Raw html={ICO_CHEVRON} />
                </div>
              </div>

              <div className="fld" style={{ opacity: mode === "cut" ? 0.42 : 1 }}>
                <div className="fl"><span className="lb">过渡时长</span><span className="val">{transition.toFixed(1)} s</span></div>
                <input className="range" type="range" min="0.2" max="2" step="0.1" value={transition} disabled={mode === "cut"} style={rangeStyle(transition, 0.2, 2)} aria-label="过渡时长"
                  onChange={(event) => { setTransition(Number(event.target.value)); markChanged(); }} />
                <div className="ticks"><span>0.2</span><span>0.6</span><span>1.0</span><span>1.4</span><span>1.8</span></div>
              </div>

              <div className="divider" />

              <div className="row2">
                <div className="fld">
                  <div className="fl"><span className="lb">画布</span></div>
                  <div className="sel">
                    <select value={canvas} onChange={(event) => { setCanvas(event.target.value); markChanged(); }}>
                      {CANVASES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                    <Raw html={ICO_CHEVRON} />
                  </div>
                </div>
                <div className="fld">
                  <div className="fl"><span className="lb">帧率</span></div>
                  <div className="sel">
                    <select value={fps} onChange={(event) => { setFps(event.target.value); markChanged(); }}>
                      {FPS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                    <Raw html={ICO_CHEVRON} />
                  </div>
                </div>
              </div>

              <div className="fld">
                <div className="fl"><span className="lb">默认画面适配</span><span className="hint">{fitHint}</span></div>
                <div className="sel">
                  <select value={defaultFit} onChange={(event) => { setDefaultFit(event.target.value); markChanged(); }}>
                    {FITS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <Raw html={ICO_CHEVRON} />
                </div>
              </div>

              <div className="fld">
                <div className="fl"><span className="lb">输出文件名</span><span className="hint">留空将输出：<b>{autoName}</b></span></div>
                <input className="inp" value={outName} placeholder="留空自动生成 拼接-日期-时间.mp4" autoComplete="off" spellCheck={false}
                  onChange={(event) => { setOutName(event.target.value); markChanged(); }} />
              </div>

              <div className="tgls">
                <button className={"tgl" + (trimBlack ? " is-on" : "")} type="button" onClick={() => { setTrimBlack((v) => !v); markChanged(); }}>
                  <span className="sw" />
                  <span><b>自动剪黑边</b><small>每段先裁掉自带黑边或桌面空白，再统一画布</small></span>
                </button>
                <button className={"tgl" + (normAudio ? " is-on" : "")} type="button" onClick={() => { setNormAudio((v) => !v); markChanged(); }}>
                  <span className="sw" />
                  <span><b>逐段音量统一</b><small>统一到 −16 LUFS，静音片段自动跳过</small></span>
                </button>
              </div>

              <div className="note">
                <Raw html={ICO_INFO} />
                <span>不同画幅的素材会<b>等比处理、不拉伸变形</b>；也可以在序列里为每一段单独覆盖适配方式。</span>
              </div>

              <div className="divider" />

              <div className="phead">
                <div className="group-title"><span className="step">04</span>片头封面</div>
                <span className="hint">可选 · 自动放在第一段之前</span>
              </div>

              <div className="cover-row">
                <div
                  className={"cover-pick" + (cover ? " has" : "")}
                  style={cover ? { backgroundImage: `url("${cover.url}")` } : undefined}
                  title="点击选择封面图片（PNG / JPG）"
                  onClick={() => fileRef.current?.click()}
                >
                  <button className="cp-rm" type="button" title="移除封面" aria-label="移除封面" onClick={(event) => { event.stopPropagation(); if (cover) { setCover(null); markChanged(); notify("已移除片头封面"); } }}>
                    <Raw html={'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>'} />
                  </button>
                  <span className="cp-empty"><Raw html={ICO_PLUS} /><span>选择封面</span></span>
                  <span className="cp-badge">{coverDuration.toFixed(1)}s</span>
                </div>
                <div className="cover-side">
                  <div className={"cover-file" + (cover ? "" : " none")}>
                    {cover ? `${cover.name}${cover.w ? ` · ${cover.w}×${cover.h}` : ""} · 显示 ${coverDuration.toFixed(1)} s` : "尚未选择封面图片（PNG / JPG）"}
                  </div>
                  <div className="fld">
                    <div className="fl"><span className="lb">封面时长</span><span className="val">{coverDuration.toFixed(1)} s</span></div>
                    <input className="range" type="range" min="0.5" max="5" step="0.5" value={coverDuration} style={{ ...rangeStyle(coverDuration, 0.5, 5), margin: "2px 0 0" }} aria-label="封面时长"
                      onChange={(event) => { setCoverDuration(Number(event.target.value)); markChanged(); }} />
                  </div>
                  <div className="fld">
                    <div className="fl"><span className="lb">封面适配</span></div>
                    <div className="sel">
                      <select value={coverFit} onChange={(event) => { setCoverFit(event.target.value); markChanged(); }}>
                        {COVER_FITS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                      <Raw html={ICO_CHEVRON} />
                    </div>
                  </div>
                </div>
              </div>
              <input ref={fileRef} type="file" accept="image/png,image/jpeg,image/webp" hidden
                onChange={(event) => { const f = event.target.files?.[0]; event.currentTarget.value = ""; void uploadCover(f); }} />
            </div>

            <div className="set-foot">
              <div className="foot-stats">
                <div className="fs-box"><span>成片时长</span><b>{segs.length || cover ? fmtDur(calc.total) : "00:00"}</b></div>
                <div className="fs-box"><span>画布 · {calc.fpsInt} fps</span><b>{calc.cw}×{calc.ch}</b></div>
                <div className="fs-box"><span>预计体积</span><b>{segs.length || cover ? `约 ${fmtEstimate(calc.sizeMb)}` : "—"}</b></div>
              </div>
              <button className="btn primary w100 tall" type="button" onClick={() => void start()} disabled={mergeDisabled}>
                <Raw html={mergeIcon} />
                {mergeLabel}
              </button>
              <p className={"foot-hint" + (!running && !canStart && picked.length > 0 ? " warn" : "")} title={footHint}>{footHint}</p>
            </div>
          </aside>
        </div>
      </div>

      {/* 视频预览弹窗 */}
      {preview && (
        <div className="cc-modal" onMouseDown={(event) => { if (event.target === event.currentTarget) setPreview(null); }}>
          <div className="cc-modal-box" role="dialog" aria-modal="true" aria-label="视频预览">
            <div className="cc-modal-head">
              <b title={preview.title}>{preview.title}</b>
              <button className="btn ghost sm" type="button" onClick={() => setPreview(null)}>关闭</button>
            </div>
            <video key={preview.url} src={preview.url} controls autoPlay playsInline />
            <div className="cc-modal-meta">{preview.meta}</div>
          </div>
        </div>
      )}

      {/* 提示 */}
      <div className={"toast" + (toast.show ? " show" : "")}><i /><span>{toast.text}</span></div>
    </div>
  );
}
