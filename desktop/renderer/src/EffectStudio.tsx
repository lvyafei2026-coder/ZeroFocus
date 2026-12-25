import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { createApi } from "./apiClient";
import "./effectStudio.css";

type Video = {
  name: string;
  path: string;
  dir: "video" | "output";
  size: number;
  mtime: number;
  w: number;
  h: number;
  dur: number;
  fps: number;
  audio: boolean;
  output?: boolean;
};
type TaskInfo = {
  id: number;
  running: boolean;
  done: boolean;
  error: string;
  output: string;
  phase: string;
  log: string;
  cancelled?: boolean;
};
type LogRow = { t: string; text: string; cls?: string };
type FxKey = "rise" | "fade" | "typewriter" | "scroll";
type Props = { servicePort: number };

type FxDef = { id: FxKey; name: string; desc: string; hint: string; svg: string };

const EFFECTS: FxDef[] = [
  { id: "rise", name: "字幕上升", desc: "从底部逐行升起", hint: "文字从底部逐行上升",
    svg: '<path d="M12 17V6"/><path d="M7 10.5L12 5.5l5 5"/><path d="M5 20h14"/>' },
  { id: "fade", name: "淡入淡出", desc: "整体渐显再渐隐", hint: "文字整体淡入，结束前淡出",
    svg: '<circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M18.7 5.3l-2.1 2.1M7.4 16.6l-2.1 2.1"/>' },
  { id: "typewriter", name: "打字机", desc: "逐字打出并闪烁光标", hint: "逐字打出，带闪烁光标",
    svg: '<rect x="2.5" y="6" width="19" height="12" rx="2.5"/><path d="M6 10h1M9.5 10h1M13 10h1M16.5 10h1M6 13.5h1M9.5 13.5h1M13 13.5h1M16.5 13.5h1M8 16h8"/>' },
  { id: "scroll", name: "跑马灯", desc: "横向滚动循环", hint: "文字横向滚动循环",
    svg: '<path d="M3.5 12h17"/><path d="M7 8.5L3.5 12 7 15.5"/><path d="M17 8.5L20.5 12 17 15.5"/>' },
];

const SWATCHES = [
  { c: "#FFFFFF", name: "白色" },
  { c: "#FFE08A", name: "暖黄" },
  { c: "#FFC74D", name: "琥珀" },
  { c: "#7ED6FF", name: "天蓝" },
  { c: "#8CF0B4", name: "薄荷" },
  { c: "#FF8E8E", name: "珊瑚" },
];
const FONTSTACK = 'Inter, "HarmonyOS Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif';
const DEFAULT_TEXT = "飞卫AI，授人以渔，让AI真正帮你做事";
const SCROLL_DIRS: { v: string; name: string }[] = [
  { v: "up", name: "向上" }, { v: "down", name: "向下" }, { v: "left", name: "向左" }, { v: "right", name: "向右" },
];
const FORMATS = ["mp4", "mov", "mkv", "webm"];
const MEDIA_EXT = /\.(mp4|mov|mkv|webm|avi|m4v)$/i;

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const pad2 = (n: number) => String(Math.floor(n)).padStart(2, "0");
const fmtTime = (s: number) => {
  s = Math.max(0, s);
  let m = Math.floor(s / 60);
  let r = s - m * 60;
  if (r >= 59.95) { m += 1; r = 0; }
  return pad2(m) + ":" + (r < 10 ? "0" : "") + r.toFixed(1);
};
const fmtClock = (s: number) => pad2(s / 60) + ":" + pad2(s % 60);
const fmtBytes = (b: number) => {
  if (!b) return "—";
  const mb = b / 1048576;
  if (mb >= 1024) return (mb / 1024).toFixed(2) + " GB";
  return (mb >= 100 ? mb.toFixed(0) : mb.toFixed(1)) + " MB";
};
const posLabel = (p: number) => p >= 82 ? "屏幕底部（原字幕区）" : p >= 60 ? "屏幕偏下" : p >= 42 ? "屏幕中部" : p >= 22 ? "屏幕偏上" : "屏幕顶部";
const kindOf = (v: Video) => {
  if (v.dir === "output" || v.output) return { text: "成品", cls: "merged" };
  if (v.name.endsWith("-成片.mp4")) return { text: "成片", cls: "film" };
  return { text: "原片", cls: "raw" };
};

function Raw({ html }: { html: string }) {
  return <span style={{ display: "inline-flex", alignItems: "center" }} dangerouslySetInnerHTML={{ __html: html }} />;
}

function parseLog(raw: string): LogRow[] {
  const rows: LogRow[] = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let t = "";
    let text = line;
    const m = line.match(/^\[(\d{2}:\d{2}:\d{2})\]\s*(.*)$/);
    if (m) { t = m[1]; text = m[2]; }
    let cls: string | undefined;
    if (/^(ERROR|失败|\[错误\]|已取消|Traceback)/.test(text) || /\b(Exception|Error)\b/.test(text)) cls = "err";
    else if (/完成/.test(text)) cls = "ok";
    else if (/^【效果处理】/.test(text)) cls = "acc";
    else if (/正在|开始/.test(text)) cls = "warn";
    rows.push({ t, text, cls });
  }
  return rows;
}

/* 按画布测宽把文字折行，和预览/参数的「行数」一致 */
function measureLines(text: string, fontSize: number, canvasW: number): string[] {
  const maxW = Math.max(40, canvasW) * 0.86;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    const c = document.createElement("canvas");
    ctx = c.getContext("2d");
  } catch { ctx = null; }
  if (ctx) ctx.font = `800 ${fontSize}px ${FONTSTACK}`;
  const out: string[] = [];
  for (const para of String(text).split("\n")) {
    if (!para.trim()) { out.push(""); continue; }
    let cur = "";
    for (const ch of para) {
      const t = cur + ch;
      const w = ctx ? ctx.measureText(t).width : [...t].length * fontSize;
      if (cur && w > maxW) { out.push(cur.trimEnd()); cur = ch === " " ? "" : ch; }
      else cur = t;
    }
    if (cur) out.push(cur.trimEnd());
  }
  return out.length ? out : [""];
}

export default function EffectStudio({ servicePort }: Props) {
  const api = useMemo(() => createApi(servicePort), [servicePort]);
  const base = api.base;

  /* ---------------- 视频 ---------------- */
  const [videos, setVideos] = useState<Video[]>([]);
  const [video, setVideo] = useState<Video | null>(null);
  const [videoDir, setVideoDir] = useState("");
  const [outputDir, setOutputDir] = useState("");
  const [ffmpegOK, setFfmpegOK] = useState(true);
  const [loading, setLoading] = useState(false);
  const [scanErr, setScanErr] = useState("");
  const [dragging, setDragging] = useState(false);
  const [diag, setDiag] = useState("");

  /* ---------------- 参数 ---------------- */
  const [effect, setEffect] = useState<FxKey>("rise");
  const [text, setText] = useState(DEFAULT_TEXT);
  const [erase, setErase] = useState(false);
  const [fontSize, setFontSize] = useState(32);
  const [color, setColor] = useState("#FFFFFF");
  const [tStart, setTStart] = useState(0.2);
  const [tEnd, setTEnd] = useState(0);
  const [riseFrom, setRiseFrom] = useState(94);
  const [riseTo, setRiseTo] = useState(30);
  const [posY, setPosY] = useState(50);
  const [scrollDir, setScrollDir] = useState("up");

  /* ---------------- 播放 ---------------- */
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timeRef = useRef(0);
  timeRef.current = time;
  const rafRef = useRef(0);
  const lastTsRef = useRef(0);

  /* ---------------- 生成 ---------------- */
  const [modalOpen, setModalOpen] = useState(false);
  const [phase, setPhase] = useState<"gen" | "done">("gen");
  const [genLog, setGenLog] = useState("");
  const [genLogOpen, setGenLogOpen] = useState(false);
  const [progress, setProgress] = useState(0);
  const [genStage, setGenStage] = useState("准备中…");
  const [task, setTask] = useState<TaskInfo | null>(null);
  const [out, setOut] = useState<{ path: string; name: string; size: number; dur: number; at: number } | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [doneLogOpen, setDoneLogOpen] = useState(false);
  const taskIdRef = useRef(0);
  const myTaskIdRef = useRef(0);
  const modalOpenRef = useRef(false);
  modalOpenRef.current = modalOpen;

  const [toast, setToast] = useState({ show: false, text: "" });
  const toastTimer = useRef(0);
  const notify = useCallback((msg: string) => {
    setToast({ show: true, text: msg });
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast((cur) => ({ ...cur, show: false })), 2400);
  }, []);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const vpRef = useRef<HTMLDivElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const progRef = useRef<HTMLDivElement | null>(null);
  const lanesRef = useRef<HTMLDivElement | null>(null);
  const textRef = useRef<HTMLTextAreaElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const sizeRef = useRef({ w: 0, h: 0 });

  const eff = EFFECTS.find((e) => e.id === effect) || EFFECTS[0];
  const D = video?.dur || 0;
  const fps = video?.fps || 30;
  const totalFrames = Math.max(0, Math.round(D * fps));

  /* ---------------- 加载 ---------------- */
  const load = useCallback(async (opts?: { keep?: string; quiet?: boolean; announce?: boolean }) => {
    if (!opts?.quiet) setLoading(true);
    try {
      const [list, st] = await Promise.all([
        api.get<{ ok: boolean; videos: Video[]; err?: string }>("/api/media/effect-videos"),
        api.get<{ videoDir?: string; outputDir?: string; ffmpegOK?: boolean }>("/api/media/status").catch(() => null),
      ]);
      const next = list.videos || [];
      setVideos(next);
      setScanErr(list.ok === false ? (list.err || "读取素材失败") : "");
      if (st) {
        if (st.videoDir) setVideoDir(st.videoDir);
        if (st.outputDir) setOutputDir(st.outputDir);
        if (typeof st.ffmpegOK === "boolean") setFfmpegOK(st.ffmpegOK);
      }
      setVideo((cur) => {
        const want = opts?.keep ?? cur?.path;
        return next.find((v) => v.path === want) || next[0] || null;
      });
      if (opts?.announce) notify(`已刷新素材，共 ${next.length} 个视频`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "无法读取视频素材";
      setScanErr(msg);
      if (!opts?.quiet) notify(msg);
    } finally {
      if (!opts?.quiet) setLoading(false);
    }
  }, [api, notify]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => () => {
    window.clearTimeout(toastTimer.current);
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
  }, []);

  /* 选中视频变化：重置播放头和结束时间 */
  useEffect(() => {
    setTime(0);
    setPlaying(false);
    lastTsRef.current = 0;
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
    if (video) {
      setTStart(Math.min(0.2, video.dur));
      setTEnd(Number(video.dur.toFixed(2)));
      setDiag("");
    } else {
      setTStart(0.2);
      setTEnd(0);
    }
  }, [video?.path]);

  /* 视频被删除/重名的容错：当前选中项不在列表里时回落到第一项 */
  useEffect(() => {
    if (video && !videos.some((v) => v.path === video.path)) setVideo(videos[0] || null);
  }, [videos, video]);

  /* ---------------- 派生 ---------------- */
  const textLen = useMemo(() => text.replace(/\s/g, "").length, [text]);
  const lines = useMemo(() => measureLines(text, fontSize, video?.w || 1080), [text, fontSize, video?.w]);
  const linesKey = lines.join("\n");

  const durEff = Math.max(0, Math.min(tEnd, D) - Math.max(0, tStart));
  const timeBad = !!video && tEnd <= tStart;
  const canGen = !!video && !!text.trim() && !timeBad && !task?.running && ffmpegOK;

  const outSizeEst = useMemo(() => {
    if (!video) return 0;
    let s = video.size / 1048576;
    if (erase) s *= 1.38;
    if (effect === "typewriter") s *= 1.02;
    return s;
  }, [video, erase, effect]);

  /* 播放进度 */
  const pPlay = D ? clamp(time / D, 0, 1) : 0;
  const t0c = Math.max(0, tStart);
  const t1c = Math.max(t0c + 0.01, tEnd);
  const pFx = D ? clamp((time - t0c) / (t1c - t0c), 0, 1) : 0;
  const active = time >= t0c && time <= t1c;

  /* 预览层文字定位 */
  const posAt = (p: number) => {
    if (effect === "rise") return lerp(riseTo, riseFrom, p);
    return posY;
  };
  const curPos = Math.round(clamp(posAt(pFx), 0, 100));
  const posTxt = effect === "rise" ? `位置 ${curPos}%` : `垂直 ${posY}%`;

  /* 帧号 & 预览帧位置 */
  const curFrame = Math.round(time * fps);

  /* 依据时间轴效果条的位置 */
  const barLeft = D ? clamp(t0c / D, 0, 1) * 100 : 0;
  const barWidth = D ? Math.max(0.5, clamp(durEff / D, 0, 1) * 100) : 0;

  /* 时间刻度 */
  const ticks = useMemo(() => {
    if (!D) return [];
    const major = D > 90 ? 20 : D > 40 ? 10 : 5;
    const minor = major / 2;
    const list: { p: number; label?: string }[] = [];
    for (let s = 0; s <= D + 0.001; s += minor) {
      const isM = Math.abs(s / major - Math.round(s / major)) < 0.001;
      list.push({ p: (s / D) * 100, label: isM ? `${Math.round(s)}s` : undefined });
    }
    return list;
  }, [D]);

  /* ---------------- 播放控制 ---------------- */
  const seek = useCallback((t: number) => {
    const vv = video;
    const max = vv?.dur || 0;
    const next = clamp(t, 0, max);
    setTime(next);
    const el = videoElRef.current;
    if (el && Math.abs(el.currentTime - next) > 0.05) {
      try { el.currentTime = next; } catch { /* 未加载时忽略 */ }
    }
  }, [video]);

  const stopPlaying = useCallback(() => {
    setPlaying(false);
    if (rafRef.current) { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }
    lastTsRef.current = 0;
    const el = videoElRef.current;
    if (el && !el.paused) el.pause();
  }, []);

  const togglePlay = useCallback(() => {
    if (!video) { notify("请先选择视频"); return; }
    if (playing) { stopPlaying(); return; }
    const max = video.dur;
    if (timeRef.current >= max - 0.05) seek(0);
    setPlaying(true);
    lastTsRef.current = 0;
    const el = videoElRef.current;
    if (el) { try { el.currentTime = timeRef.current; void el.play().catch(() => {}); } catch { /* 预览仅动画 */ } }
  }, [video, playing, stopPlaying, seek, notify]);

  /* rAF 驱动播放头（视频 23s 时长用墙钟时间推进，避免依赖 video 元素 seek 的精度） */
  useEffect(() => {
    if (!playing || !video) return;
    const max = video.dur;
    const step = (ts: number) => {
      if (!lastTsRef.current) lastTsRef.current = ts;
      const dt = Math.min(0.1, (ts - lastTsRef.current) / 1000);
      lastTsRef.current = ts;
      // 滑到最后一帧时直接跳到末尾并停下（先 set 再判停，避免停在 max-0.001 时 rAF 提前 return 永不收尾）
      const next = Math.min(max, timeRef.current + dt);
      timeRef.current = next;
      setTime(next);
      if (next >= max - 0.0005) { lastTsRef.current = 0; setPlaying(false); return; }
      rafRef.current = requestAnimationFrame(step);
    };
    rafRef.current = requestAnimationFrame(step);
    return () => { if (rafRef.current) cancelAnimationFrame(rafRef.current); };
  }, [playing, video]);

  /* ---------------- 预览帧大小（按容器等比适配） ---------------- */
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const fit = () => {
      const vv = video;
      if (!vv || !vv.w || !vv.h) { setBox({ w: 0, h: 0 }); return; }
      const aw = Math.max(80, el.clientWidth - 36);
      const ah = Math.max(80, el.clientHeight - 36);
      const ratio = vv.w / vv.h;
      let w = Math.min(aw, ah * ratio);
      let h = w / ratio;
      if (w < 160) { w = 160; h = w / ratio; }
      setBox({ w: Math.round(w), h: Math.round(h) });
      sizeRef.current = { w: vv.w, h: vv.h };
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [video]);

  /* ---------------- 上传 ---------------- */
  const upload = (files: FileList | null) => {
    if (!files?.length) return;
    const list = [...files];
    const file = list.find((f) => FORMATS.includes((f.name.split(".").pop() || "").toLowerCase()) || (f.type || "").startsWith("video/"));
    if (!file) { notify("仅支持 MP4 / MOV / MKV / WEBM 视频文件"); return; }
    const reader = new FileReader();
    reader.onload = async () => {
      setLoading(true);
      try {
        const d = await api.post<{ ok: boolean; path?: string; name?: string; err?: string }>("/api/media/upload", { name: file.name, data: reader.result });
        if (!d.ok || !d.path) throw new Error(d.err || "上传失败");
        await load({ keep: d.path, quiet: true });
        notify("已上传：" + (d.name || file.name));
      } catch (e) {
        notify("上传失败：" + (e instanceof Error ? e.message : String(e)));
      } finally { setLoading(false); }
    };
    reader.onerror = () => notify("读取文件失败");
    reader.readAsDataURL(file);
  };

  /* 删除素材：先确认，再调后端删文件（视频目录时只删文件本身，不删目录） */
  const removeVideo = async (v: Video) => {
    if (task?.running) { notify("任务进行中，暂不能删除素材"); return; }
    if (!window.confirm(`确定删除素材「${v.name}」吗？文件会从磁盘移除，无法恢复。`)) return;
    try {
      const r = await api.post<{ ok: boolean; err?: string }>("/api/media/delete", { path: v.path });
      if (!r.ok) throw new Error(r.err || "删除失败");
      notify("已移除：" + v.name);
      const wasCur = video?.path === v.path;
      if (wasCur) setOut((cur) => (cur && cur.path === v.path ? null : cur));
      await load({ quiet: true });
    } catch (e) {
      notify("删除失败：" + (e instanceof Error ? e.message : String(e)));
    }
  };

  /* ---------------- 复制目录 ---------------- */
  const copyDir = async () => {
    const dir = videoDir;
    if (!dir) { notify("视频目录尚未读取到"); return; }
    try {
      await navigator.clipboard.writeText(dir);
      notify("已复制视频目录");
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = dir; ta.style.position = "fixed"; ta.style.opacity = "0";
        document.body.appendChild(ta); ta.select();
        document.execCommand("copy");
        ta.remove();
        notify("已复制视频目录");
      } catch { notify("复制失败，请手动选择复制"); }
    }
  };

  /* ---------------- 生成 ---------------- */
  const notifyRef = useRef(notify);
  notifyRef.current = notify;

  const startGen = useCallback(async () => {
    if (!video) { notify("请先在左侧选择一个视频"); return; }
    if (!text.trim()) { notify("请输入要叠加的文字内容"); return; }
    if (tEnd <= tStart) { notify("结束时间需晚于开始时间"); return; }
    if (!ffmpegOK) { notify("未找到 ffmpeg，无法渲染视频"); return; }
    if (task?.running) { notify("已有任务正在运行"); return; }

    setPhase("gen");
    setTask({ id: 0, running: true, done: false, error: "", output: "", phase: "准备中", log: "" });
    setGenLog("");
    setGenLogOpen(false);
    setProgress(0);
    setGenStage("正在提交任务…");
    setCancelling(false);
    setDoneLogOpen(false);
    setModalOpen(true);
    taskIdRef.current = 0;
    myTaskIdRef.current = 0;

    const h = video.h || 1280;
    const params: Record<string, unknown> = {
      fontSize, fontColor: color,
      start: Math.max(0, tStart), end: Math.min(tEnd, D),
      eraseOriginal: erase,
      eraseY0: Math.round(h * 0.94), eraseY1: Math.round(h * 0.99),
      riseFrom: Math.round(h * riseFrom / 100), riseTo: Math.round(h * riseTo / 100),
      fadeY: Math.round(h * posY / 100), typeY: Math.round(h * posY / 100),
      scrollY: Math.round(h * posY / 100),
      scrollDir,
    };
    try {
      const started = await api.post<{ ok: boolean; err?: string; id?: number }>("/api/media/effect", {
        video: video.path, effect, text, params,
      });
      if (!started.ok) throw new Error(started.err || "任务启动失败");
      if (started.id) { myTaskIdRef.current = started.id; taskIdRef.current = started.id; }
    } catch (e) {
      setModalOpen(false);
      setTask(null);
      notify("启动失败：" + (e instanceof Error ? e.message : String(e)));
    }
  }, [api, video, text, tStart, tEnd, fontSize, color, erase, riseFrom, riseTo, posY, scrollDir, effect, D, ffmpegOK, task, notify]);

  /* 轮询 /api/task */
  useEffect(() => {
    if (!task?.running || phase !== "gen") return;
    let stopped = false;
    const poll = async () => {
      try {
        const t = await api.get<TaskInfo>("/api/task");
        if (stopped) return;
        if (!t.running && t.id !== myTaskIdRef.current) {
          // 上一轮遗留任务：还没拿到本次任务 id
          return;
        }
        if (t.running && !myTaskIdRef.current) myTaskIdRef.current = t.id;
        setTask(t);
        setGenLog(t.log || "");
        setGenStage(t.phase || "处理中…");
        setProgress(clamp(t.running ? Math.min(0.97, 0.04 + parsePct(t)) : (t.done ? 1 : t.cancelled ? parsePct(t) : 0), 0, 1));
        if (!t.running) {
          if (t.cancelled) {
            setModalOpen(false);
            setTask(null);
            setCancelling(false);
            notify("已取消生成");
            return;
          }
          if (t.error) {
            setTask(null);
            setPhase("done");
            setGenStage("生成失败");
            setCancelling(false);
            return;
          }
          // 成功：先展开完成态，再异步补齐文件大小/时长（接口重新探测，失败时显示「—」）
          const outName = t.output.split(/[\\/]/).pop() || t.output;
          setOut({ path: t.output, name: outName, size: 0, dur: Math.round(D * 10) / 10, at: Date.now() });
          setProgress(1);
          setPhase("done");
          setCancelling(false);
          // 补齐大小/时长：probe 直接拿（不依赖列表扫描是否刚好包含新文件）；列表刷新放后台
          const target = t.output;
          if (target) {
            try {
              const pr = await api.get<{ ok: boolean; meta?: { size?: number; duration?: number } }>("/api/media/probe?path=" + encodeURIComponent(target));
              if (pr.ok && pr.meta) {
                const sz = Number(pr.meta.size || 0), du = Number(pr.meta.duration || 0);
                setOut((cur) => (cur && cur.path === target ? { ...cur, size: sz || cur.size, dur: du || cur.dur } : cur));
              }
            } catch { /* 探测失败不影响完成态 */ }
          }
          if (!stopped) {
            api.get<{ videos: Video[] }>("/api/media/effect-videos")
              .then((list) => { if (!stopped) setVideos(list.videos || []); })
              .catch(() => {});
          }
        }
      } catch {
        /* 保留上一份状态，下一轮继续 */
      }
    };
    const timer = window.setInterval(() => { void poll(); }, 600);
    void poll();
    return () => { stopped = true; window.clearInterval(timer); };
  }, [task?.running, phase, api, D, notify]);

  /* 日志自动滚动 */
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [genLog]);

  const cancelGen = async () => {
    if (cancelling) return;
    setCancelling(true);
    try {
      const r = await api.post<{ ok: boolean; err?: string }>("/api/task/cancel", {});
      if (!r.ok) throw new Error(r.err || "取消失败");
      setGenStage("正在停止…");
    } catch (e) {
      setCancelling(false);
      notify("取消失败：" + (e instanceof Error ? e.message : String(e)));
    }
  };

  const logRows = useMemo(() => parseLog(genLog), [genLog]);
  const hasDrawn = /绘制帧/.test(genLog) || /合成视频/.test(genLog);

  /* 模态框 Esc / 背景点击 */
  useEffect(() => {
    if (!modalOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (phase === "done") setModalOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modalOpen, phase]);

  /* ---------------- 键盘快捷键 ---------------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName || "";
      if (/INPUT|TEXTAREA|SELECT/.test(tag)) return;
      if (modalOpenRef.current) return;
      if (!video) return;
      if (e.code === "Space") { e.preventDefault(); togglePlay(); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); stopPlaying(); seek(timeRef.current - (1 / fps) * (e.shiftKey ? 10 : 1)); }
      else if (e.key === "ArrowRight") { e.preventDefault(); stopPlaying(); seek(timeRef.current + (1 / fps) * (e.shiftKey ? 10 : 1)); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [video, fps, togglePlay, stopPlaying, seek]);

  /* 进度条拖动 */
  const draggingProg = useRef(false);
  const seekProg = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!video || !progRef.current) return;
    const r = progRef.current.getBoundingClientRect();
    const p = clamp((e.clientX - r.left) / r.width, 0, 1);
    stopPlaying();
    seek(p * D);
  };
  const onProgDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!video) return;
    draggingProg.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekProg(e);
  };
  const onProgMove = (e: ReactPointerEvent<HTMLDivElement>) => { if (draggingProg.current) seekProg(e); };
  const onProgUp = () => { draggingProg.current = false; };

  /* 时间轴拖动定位 */
  const draggingTl = useRef(false);
  const dragMoved = useRef(false);
  const seekLanes = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!video || !lanesRef.current) return;
    const r = lanesRef.current.getBoundingClientRect();
    const p = clamp((e.clientX - r.left) / r.width, 0, 1);
    stopPlaying();
    seek(p * D);
  };
  const onLanesDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!video) return;
    draggingTl.current = true;
    dragMoved.current = false;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekLanes(e);
  };
  const onLanesMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingTl.current) return;
    dragMoved.current = true;
    seekLanes(e);
  };
  const onLanesUp = () => { draggingTl.current = false; };
  const onLanesClick = () => {
    // 点击效果条：跳到动效开始后一点（拖动时不触发）
    if (dragMoved.current) { dragMoved.current = false; return; }
    if (!video) return;
    stopPlaying();
    seek(Math.max(0, tStart) + Math.min(0.25, durEff * 0.5));
  };

  /* ---------------- 预览文字渲染 ---------------- */
  const renderFxLayer = () => {
    if (!video || !active || !text.trim()) return null;
    const size = fontSize;
    const common: CSSProperties = {
      position: "absolute", left: "7%", right: "7%", top: `${posAt(pFx)}%`,
      transform: "translateY(-50%)", textAlign: "center", color, fontFamily: FONTSTACK,
      fontSize: size, fontWeight: 800, lineHeight: 1.46, letterSpacing: ".02em",
      textShadow: "0 1px 3px rgba(0,0,0,.75), 0 3px 12px rgba(0,0,0,.55)",
      pointerEvents: "none", whiteSpace: "pre-wrap", wordBreak: "break-word",
    };
    if (effect === "rise") {
      const seg = 0.42;
      const effT = clamp(pFx / seg, 0, 1);
      const n = Math.max(1, lines.length);
      const els = lines.map((ln, i) => {
        const l0 = (i / n) * 0.5, l1 = l0 + 0.5;
        const lp = clamp((effT - l0) / (l1 - l0), 0, 1);
        const ep = Math.min(1, lp * 3);
        const e = 1 - Math.pow(1 - ep, 3);
        return (
          <span key={i} style={{ display: "block", opacity: ep <= 0 ? 0 : Math.min(1, ep * 1.5), transform: `translateY(${(1 - e) * 18}px)` }}>
            {ln || " "}
          </span>
        );
      });
      return <div style={common}>{els}</div>;
    }
    if (effect === "fade") {
      const fin = 0.14, fout = 0.86;
      let a = 1;
      if (pFx < fin) a = pFx / fin;
      else if (pFx > fout) a = (1 - pFx) / (1 - fout);
      a = clamp(a, 0, 1);
      return <div style={{ ...common, opacity: Math.round(a * 100) / 100 }}>{lines.map((ln, i) => <span key={i} style={{ display: "block" }}>{ln || " "}</span>)}</div>;
    }
    if (effect === "typewriter") {
      const total = lines.join("").length;
      const chars = Math.floor(clamp(pFx / 0.85, 0, 1) * total);
      const blink = chars >= total ? (Math.floor(time * 2) % 2 ? 0 : 1) : 1;
      let left = chars;
      return (
        <div style={common}>
          {lines.map((ln, i) => {
            const arr = [...ln];
            const take = Math.max(0, Math.min(arr.length, left));
            left -= arr.length;
            return (
              <span key={i} style={{ display: "block" }}>
                {arr.slice(0, take).join("") || " "}
                <span style={{ display: "inline-block", width: ".5em", marginLeft: ".06em", fontWeight: 700, opacity: blink }}>▍</span>
              </span>
            );
          })}
        </div>
      );
    }
    // 跑马灯：按方向滚动（默认横向循环，也支持竖排的上下滚动）
    const txt = text.replace(/\n/g, " ");
    const vertical = scrollDir === "up" || scrollDir === "down";
    if (vertical) {
      const step = pFx * 140;
      const dirY = scrollDir === "up" ? -1 : 1;
      return (
        <div style={{ ...common, left: "0", right: "0", top: "50%", transform: "translateY(-50%)", overflow: "hidden", height: "100%", fontSize: size, textAlign: "center" }}>
          <div style={{ position: "absolute", left: 0, right: 0, top: scrollDir === "up" ? `${100 - step}%` : `${-10 + step}%`, whiteSpace: "nowrap", opacity: pFx > 0.02 && pFx < 0.98 ? 1 : 0 }}>
            <span style={{ display: "inline-block", paddingRight: "2.2em", color }}>{txt}</span>
          </div>
        </div>
      );
    }
    const dist = 100 + txt.length * size * 0.9;
    const x = scrollDir === "left" ? (pFx * dist) : (100 - pFx * dist);
    return (
      <div style={{ ...common, left: "0", right: "0", overflow: "hidden", transform: "translateY(-50%)" }}>
        <div style={{ position: "absolute", left: `${x}%`, whiteSpace: "nowrap", transform: "translateX(-100%)", display: "inline-flex" }}>
          <span style={{ display: "inline-block", paddingRight: "2.2em" }}>{txt}</span>
        </div>
        <div style={{ position: "relative", whiteSpace: "nowrap", opacity: 0 }}>
          <span style={{ display: "inline-block", paddingRight: "2.2em" }}>{txt}</span>
        </div>
        <div style={{ position: "absolute", left: `${x - 100}%`, whiteSpace: "nowrap", transform: "translateX(100%)", display: "inline-flex" }}>
          <span style={{ display: "inline-block", paddingRight: "2.2em" }}>{txt}</span>
        </div>
      </div>
    );
  };

  const outUrl = out ? base + "/api/media/output?path=" + encodeURIComponent(out.path) : "";
  const dlUrl = out ? base + "/api/media/download?path=" + encodeURIComponent(out.path) : "";

  /* ---------------- 生成步骤（真实日志驱动） ---------------- */
  const steps = useMemo(() => {
    const running = !!task?.running;
    const doneOk = task?.done && !task?.error && !task?.cancelled;
    const failed = !!task && !running && !!task.error && !task.cancelled;
    const cancelled = !!task?.cancelled;
    const probeDone = running || !!task;
    const eraseDone = !erase || /绘制帧|合成视频/.test(genLog) || doneOk;
    const layoutDone = probeDone && !failed;
    const drawRun = running && hasDrawn && !/合成视频/.test(genLog);
    const drawDone = doneOk || /合成视频/.test(genLog);
    const encRun = running && /合成视频/.test(genLog);
    const encDone = doneOk;
    return [
      { key: "probe", label: "读取视频信息", cls: probeDone ? "is-done" : "" },
      { key: "erase", label: "逐帧擦除原字幕", cls: !erase ? "skip" : (eraseDone ? "is-done" : running ? "is-run" : (failed ? "" : "")) },
      { key: "layout", label: "计算文字排版", cls: layoutDone ? "is-done" : running ? "is-run" : "" },
      { key: "pipe", label: "合成叠字动效", cls: drawRun ? "is-run" : (drawDone ? "is-done" : (probeDone && running && !hasDrawn ? "is-run" : "")) },
      { key: "encode", label: "编码输出 MP4", cls: encRun ? "is-run" : (encDone ? (cancelled ? "" : "is-done") : "") },
    ];
  }, [task, genLog, erase, hasDrawn]);

  const genFile = video ? `${video.name.replace(/\.[^.]+$/, "")}-${eff.name}.mp4` : "";

  /* ---------------- UI ---------------- */
  return (
    <div className="effect-studio">
      <div className="app">
        {/* ================= 顶栏 ================= */}
        <header className="topbar">
          <div className="brand">
            <div className="brand-mark">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3.5l1.9 4.9 4.9 1.9-4.9 1.9L12 17.1l-1.9-4.9-4.9-1.9 4.9-1.9z" />
                <path d="M18.6 15.4l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" />
              </svg>
            </div>
            <div className="brand-text">
              <h1>特效处理</h1>
              <span>VIDEO EFFECTS</span>
            </div>
          </div>
          <div className="topbar-divider" />
          <div className="proj-pick">
            <label htmlFor="videoPick">当前视频</label>
            <div className="select">
              <select id="videoPick" aria-label="当前视频" value={video?.path || ""} disabled={!videos.length || !!task?.running}
                onChange={(e) => { const v = videos.find((x) => x.path === e.target.value); if (v) setVideo(v); }}>
                {videos.length ? videos.map((v) => (
                  <option key={v.path} value={v.path}>{v.name}{v.output ? "（成品）" : ""}</option>
                )) : <option value="">暂无视频</option>}
              </select>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
            </div>
          </div>
          <div className="meta-chips">
            <span className="mchip">{video ? `${video.w} × ${video.h}` : "—"}</span>
            <span className="mchip">{video ? `${video.fps.toFixed(1)} fps` : "—"}</span>
            <span className="mchip">{video ? `${video.dur.toFixed(2)} 秒` : "—"}</span>
          </div>
          <div className="topbar-spacer" />
          <div className="topbar-actions">
            <span className="saved"><i />仅本机处理 · 不上传云端</span>
            <button className="btn primary" type="button" disabled={!canGen} onClick={() => void startGen()}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3.5l1.9 4.9 4.9 1.9-4.9 1.9L12 17.1l-1.9-4.9-4.9-1.9 4.9-1.9z" /><path d="M18.6 15.4l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></svg>
              生成效果视频
            </button>
          </div>
        </header>

        {/* ================= 工作区 ================= */}
        <div className="fx-workspace">
          {/* ---------- 左：视频 ---------- */}
          <div className="col-left">
            <section className="panel video-panel">
              <div className="phead">
                <div className="group-title"><span className="step">01</span>选择视频</div>
                <span className="pill-count">{videos.length}</span>
              </div>
              <p className="pnote">从已上传的视频中选择，或上传新视频。支持 MP4、MOV、MKV、WEBM。</p>

              <div className="vid-list">
                {loading && !videos.length ? (
                  <div className="vid-empty">正在扫描素材…</div>
                ) : scanErr && !videos.length ? (
                  <div className="vid-empty">{scanErr}</div>
                ) : videos.length ? videos.map((v) => {
                  const on = video?.path === v.path;
                  const tag = kindOf(v);
                  return (
                    <div key={v.path} className={"vid" + (on ? " is-on" : "")} role="button" tabIndex={0}
                      onClick={() => { if (task?.running) { notify("任务进行中，暂不能切换视频"); return; } if (!on) setVideo(v); }}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!on) setVideo(v); } }}>
                      <span className="v-radio" />
                      <div className="v-thumb">
                        <img src={`${base}/api/media/thumb?path=${encodeURIComponent(v.path)}`} alt="" loading="lazy"
                          onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
                      </div>
                      <div className="v-main">
                        <span className="v-name" title={v.name}>{v.name}</span>
                        <span className="v-meta">{fmtTime(v.dur)} · {v.w}×{v.h} · {fmtBytes(v.size)}</span>
                        <span className="v-foot">
                          {v.audio ? (
                            <span className="v-audio"><Raw html='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 9.5v5h3.5l4.5 4v-13l-4.5 4z"/><path d="M15.5 9a4.5 4.5 0 0 1 0 6"/></svg>' />含音轨</span>
                          ) : (
                            <span className="v-audio" style={{ color: "var(--text-3)" }}>无音轨</span>
                          )}
                        </span>
                      </div>
                      <div className="v-side">
                        <span className={"tag " + tag.cls}>{tag.text}</span>
                        <button className="v-del" type="button" title="移除素材" disabled={!!task?.running}
                          onClick={(e) => { e.stopPropagation(); void removeVideo(v); }}>
                          <Raw html='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>' />
                        </button>
                      </div>
                    </div>
                  );
                }) : (
                  <div className="vid-empty">没有可用视频<br />把视频拖到下方区域上传</div>
                )}
              </div>

              <div className={"upload" + (dragging ? " drag" : "")} title="点击选择，或把视频拖到这里"
                onClick={() => { if (!task?.running) fileRef.current?.click(); }}
                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                onDragLeave={(e) => { e.preventDefault(); setDragging(false); }}
                onDrop={(e) => { e.preventDefault(); setDragging(false); if (!task?.running) upload(e.dataTransfer.files); }}>
                <span className="up-ico">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 16V5m0 0L7.5 9.5M12 5l4.5 4.5" /><path d="M4 16.5v1.8A2.2 2.2 0 0 0 6.2 20.5h11.6A2.2 2.2 0 0 0 20 18.3v-1.8" /></svg>
                </span>
                <span className="up-txt">
                  <b>上传视频</b>
                  <small>或把 MP4 / MOV / MKV / WEBM 拖到这里</small>
                </span>
                <span className="plus">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
                </span>
                <input ref={fileRef} type="file" accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.mkv,.webm" hidden disabled={!!task?.running}
                  onChange={(e) => { if (e.target.files?.length) upload(e.target.files); e.target.value = ""; }} />
              </div>

              <div className="dir-box">
                <div className="dir-head">
                  <span>视频目录</span>
                  <button className="dir-copy" type="button" title="复制目录路径" onClick={() => void copyDir()}>
                    <Raw html='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="11" height="11" rx="2.2"/><path d="M5 15V6.5A2.5 2.5 0 0 1 7.5 4H15"/></svg>' />
                    复制
                  </button>
                </div>
                <code title={videoDir}>{videoDir || "读取中…"}</code>
              </div>
            </section>

            <section className="panel cfg-panel">
              <details>
                <summary>
                  <span className="dot" />
                  <span>配置说明（视频目录 / 输出目录）</span>
                  <span className="chev"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg></span>
                </summary>
                <div className="cfg-body">
                  <div className="cfg-row">
                    <span className="k">视频目录（读取与上传都放这里）</span>
                    <span className="v">{videoDir || "—"}</span>
                  </div>
                  <div className="cfg-row">
                    <span className="k">输出目录（效果视频保存位置）</span>
                    <span className="v">{outputDir || "—"}</span>
                  </div>
                  <div className="cfg-row">
                    <span className="k">渲染引擎</span>
                    <span className="v">{ffmpegOK ? <b>ffmpeg 已就绪 · 逐帧绘制后合成 MP4</b> : <em>未找到 ffmpeg，请检查 config.json 中的 ffmpeg 路径</em>}</span>
                  </div>
                  <div className="cfg-row">
                    <span className="k">原字幕擦除</span>
                    <span className="v"><b>逐帧识别画面底部（94%–99%）浅色文字并用 inpaint 修复</b>，仅对底部浅色烧录字幕有效；会明显增加耗时。</span>
                  </div>
                </div>
              </details>
            </section>
          </div>

          {/* ---------- 中：预览 + 时间轴 ---------- */}
          <div className="col-center">
            <section className="panel stage-panel">
              <div className="stage-head">
                <div className="group-title"><span className="step">02</span>画面预览</div>
                <div className="head-chips">
                  <span className="hchip acc">{eff.name}</span>
                  <span className="hchip">{fontSize} px</span>
                  <span className="hchip amb" hidden={!erase}>擦除原字幕</span>
                </div>
              </div>

              <div className="stage-vp" ref={vpRef}>
                <div ref={frameRef} className={"frame" + (!video ? " is-empty" : "") + (erase ? " erase-on" : "")}
                  style={video && box.w ? { width: box.w, height: box.h } : undefined}>
                  {video ? (
                    <video ref={videoElRef} className="base" src={base + "/api/media/output?path=" + encodeURIComponent(video.path)}
                      muted playsInline preload="auto" poster={`${base}/api/media/thumb?path=${encodeURIComponent(video.path)}`}
                      onLoadedMetadata={() => { /* 仅作画面底图，时间由 rAF 驱动 */ }}
                      onSeeked={() => { if (!playing && videoElRef.current) videoElRef.current.pause(); }} />
                  ) : null}
                  <div className="shade" />
                  {video && (
                    <>
                      <div className="osub"><span>原字幕 · 画面底部已烧录（示意）</span></div>
                      <div className="erase-band"><b>原字幕区 · 生成时逐帧擦除</b></div>
                    </>
                  )}
                  <div className="fx-layer">{renderFxLayer()}</div>
                  <div className="frame-empty">未选择视频<br />在左侧选择或上传一个视频开始</div>
                  {video && (
                    <>
                      <div className="fchip l">帧 <b>{curFrame}</b> · <span>{fmtTime(time)}</span></div>
                      <div className="fchip r">{video.w} × {video.h}</div>
                      <div className="fnote show" style={{ display: active ? "inline-flex" : "none" }}><i /><span>{active ? `动效进行中 · ${Math.round(pFx * 100)}%` : ""}</span></div>
                      <div className="fchip-b">当前 <b>{posTxt}</b></div>
                    </>
                  )}
                </div>
              </div>

              <div className="transport">
                <button className="play-btn" type="button" title="播放 / 暂停（空格）" onClick={togglePlay} disabled={!video}>
                  {playing ? (
                    <svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="5" width="4.2" height="14" rx="1.2" /><rect x="13.8" y="5" width="4.2" height="14" rx="1.2" /></svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="currentColor"><path d="M7.5 4.8v14.4L19 12z" /></svg>
                  )}
                </button>
                <div className="time-code"><b>{fmtTime(time)}</b> / <span>{video ? fmtTime(D) : "00:00.0"}</span></div>
                <div className="progress-wrap" ref={progRef}
                  onPointerDown={onProgDown} onPointerMove={onProgMove} onPointerUp={onProgUp} onPointerCancel={onProgUp}>
                  <div className="progress-track">
                    <div className="progress-win" style={{ left: `${D ? clamp(t0c / D, 0, 1) * 100 : 0}%`, width: `${D ? clamp(durEff / D, 0, 1) * 100 : 0}%` }} />
                    <div className="progress-fill" style={{ width: `${pPlay * 100}%` }} />
                    <div className="progress-knob" style={{ left: `${pPlay * 100}%` }} />
                  </div>
                </div>
                <span className="frame-pill">帧 <b>{curFrame}</b> / {totalFrames}</span>
              </div>

              <div className="status-row">
                <span className={"st " + (video ? "ok" : "")}><i /><span>视频 {video ? <b>{video.name}</b> : "未选择"}</span></span>
                <span className={"st " + (text.trim() ? "accent" : "")}><i /><span>文字 <b>{textLen} 字</b></span></span>
                <span className="st accent"><i /><span>效果 <b>{eff.name}</b></span></span>
                <span className={"st " + (erase ? "warn" : "")}><i /><span>原字幕 {erase ? <b>擦除</b> : "保留"}</span></span>
                <span className={"st " + (out ? "ok" : "")}><i /><span>成片 {out ? <b>已生成</b> : "未生成"}</span></span>
              </div>
            </section>

            <section className="panel tl-panel">
              <div className="tl-head">
                <div className="l">
                  <span className="tl-title">时间轴</span>
                  <span className="tl-meta">{video ? `${fmtClock(D)} · ${eff.name} ${fmtTime(Math.max(0, tStart))} – ${fmtTime(tEnd)}` : "—"}</span>
                </div>
                <div className="legend">
                  <span className="lg fx"><i /><b>叠字动效</b></span>
                  <span className="lg os"><i /><b>原字幕区</b></span>
                </div>
              </div>
              <div className="tl-body">
                <div className="tl-labels">
                  <div className="tl-label-sp" />
                  <div className="tl-label">叠字</div>
                  <div className="tl-label">原字幕</div>
                </div>
                <div className="tl-lanes" ref={lanesRef}
                  onPointerDown={onLanesDown} onPointerMove={onLanesMove} onPointerUp={onLanesUp} onPointerCancel={onLanesUp}>
                  <div className="tl-ruler">
                    {ticks.map((tk, i) => (
                      <div key={i} className={"tick" + (tk.label ? " major" : "")} style={{ left: `${tk.p.toFixed(3)}%` }}>
                        {tk.label && <span>{tk.label}</span>}
                      </div>
                    ))}
                  </div>
                  <div className="tl-lane">
                    {video && durEff > 0 && (
                      <div className="bar bar-fx" style={{ left: `${barLeft.toFixed(3)}%`, width: `${barWidth.toFixed(3)}%` }}
                        onClick={(e) => { e.stopPropagation(); onLanesClick(); }}>
                        {eff.name} <em>{durEff.toFixed(1)}s</em>
                      </div>
                    )}
                  </div>
                  <div className="tl-lane">
                    {video && (
                      <div className={"bar bar-os " + (erase ? "erase" : "keep")} style={{ left: 0, width: "100%" }}>
                        {erase ? "逐帧擦除原字幕" : "保留原字幕"}
                      </div>
                    )}
                  </div>
                  {!video && <div className="tl-hint">选择视频后，这里显示叠字动效的作用区间</div>}
                  <div className="tl-playhead" style={{ left: `${D ? clamp(time / D, 0, 1) * 100 : 0}%` }} />
                </div>
              </div>
            </section>
          </div>

          {/* ---------- 右：效果与文字 ---------- */}
          <aside className="panel fx-panel">
            <div className="fx-head">
              <div className="group-title"><span className="step">03</span>效果与文字</div>
              <span className="pill-count">{eff.name}</span>
            </div>
            <div className="fx-body">
              <div className="fld">
                <div className="fl"><span className="lb">动画效果</span><span className="hint acc">{eff.hint}</span></div>
                <div className="fx-grid">
                  {EFFECTS.map((f) => (
                    <button key={f.id} type="button" className={"fcard" + (effect === f.id ? " is-on" : "")} title={f.desc}
                      disabled={!!task?.running} onClick={() => setEffect(f.id)}>
                      <span className="fc-ico">
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: f.svg }} />
                      </span>
                      <span className="fc-txt"><b>{f.name}</b><small>{f.desc}</small></span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="fld">
                <div className="fl">
                  <label htmlFor="fxTextIn">文字内容</label>
                  <span className="fl-r">
                    <span className="hint">{textLen} 字</span>
                    <button className="link" type="button" disabled={!!task?.running}
                      onClick={() => { const v = DEFAULT_TEXT + "。不用懂代码，选好素材，三分钟出片。"; setText(v); notify("已填入示例文案"); }}>填入示例</button>
                  </span>
                </div>
                <textarea id="fxTextIn" ref={textRef} value={text} spellCheck={false} maxLength={500} disabled={!!task?.running}
                  style={{ height: 76 }}
                  placeholder="输入要叠加的文字。例如：飞卫AI，授人以渔，让AI真正帮你做事"
                  onChange={(e) => setText(e.target.value)} />
                <div className="hint" title="按画布宽度自动折行">{(video ? lines.length : lines.length) + " 行 · 最长一行 " + Math.max(...lines.map((l) => [...l].length), 1) + " 字"}</div>
              </div>

              <button className={"tgl" + (erase ? " is-on" : "")} type="button" aria-pressed={erase} disabled={!!task?.running}
                onClick={() => setErase((v) => !v)}>
                <span className="sw" />
                <span>
                  <b>先擦除画面底部已烧录的原字幕，再用动画重做</b>
                  <small>擦除会逐帧处理，耗时较长；仅在原字幕位于画面最底部、且为浅色文字时效果好。</small>
                </span>
              </button>

              <div className="sec-title">动画参数</div>

              <div className="fld">
                <div className="fl"><label htmlFor="fontRange">字号</label><span className="val">{fontSize} px</span></div>
                <input className="range" id="fontRange" type="range" min={18} max={72} step={2} value={fontSize} disabled={!!task?.running}
                  aria-label="字号" style={{ "--p": `${((fontSize - 18) / (72 - 18) * 100).toFixed(1)}%` } as CSSProperties}
                  onChange={(e) => setFontSize(Number(e.target.value))} />
                <div className="ticks"><span>18</span><span>26</span><span>34</span><span>44</span><span>54</span><span>64</span><span>72</span></div>
              </div>

              <div className="fld">
                <div className="fl"><label>颜色</label><span className="val mono">{color.toUpperCase()}</span></div>
                <div className="sw-row">
                  {SWATCHES.map((s) => (
                    <button key={s.c} className={"swatch" + (s.c.toLowerCase() === color.toLowerCase() ? " is-on" : "")} type="button"
                      style={{ background: s.c }} title={`${s.name} ${s.c}`} disabled={!!task?.running}
                      onClick={() => setColor(s.c)} />
                  ))}
                  <label className="sw-pick" title="自定义颜色">
                    <i style={{ background: color }} /><span>自定义</span>
                    <input type="color" value={color.toLowerCase()} aria-label="自定义颜色" disabled={!!task?.running}
                      onChange={(e) => setColor(e.target.value.toUpperCase())} />
                  </label>
                </div>
              </div>

              <div className="row2">
                <div className="fld">
                  <div className="fl"><label htmlFor="tStart">出现时间</label><span className="hint">秒</span></div>
                  <div className="inp-wrap">
                    <input className={"inp" + (timeBad ? " bad" : "")} id="tStart" type="number" step="0.1" min={0} max={D || 0} value={Number.isFinite(tStart) ? tStart : 0}
                      disabled={!!task?.running} onChange={(e) => setTStart(Number(e.target.value))} />
                    <em>s</em>
                  </div>
                </div>
                <div className="fld">
                  <div className="fl"><label htmlFor="tEnd">结束时间</label><span className="hint">秒</span></div>
                  <div className="inp-wrap">
                    <input className={"inp" + (timeBad ? " bad" : "")} id="tEnd" type="number" step="0.1" min={0} max={D || 0} value={Number.isFinite(tEnd) ? tEnd : 0}
                      disabled={!!task?.running} onChange={(e) => setTEnd(Number(e.target.value))} />
                    <em>s</em>
                  </div>
                </div>
              </div>

              {effect === "rise" ? (
                <div className="row2">
                  <div className="fld">
                    <div className="fl"><label htmlFor="rStart">起始位置</label><span className="val">{riseFrom}%</span></div>
                    <input className="range" id="rStart" type="range" min={5} max={99} step={1} value={riseFrom} disabled={!!task?.running} aria-label="起始位置"
                      style={{ "--p": `${((riseFrom - 5) / 94 * 100).toFixed(1)}%` } as CSSProperties}
                      onChange={(e) => setRiseFrom(Number(e.target.value))} />
                    <div className="hint">{posLabel(riseFrom)}</div>
                  </div>
                  <div className="fld">
                    <div className="fl"><label htmlFor="rEnd">终止位置</label><span className="val">{riseTo}%</span></div>
                    <input className="range" id="rEnd" type="range" min={5} max={95} step={1} value={riseTo} disabled={!!task?.running} aria-label="终止位置"
                      style={{ "--p": `${((riseTo - 5) / 90 * 100).toFixed(1)}%` } as CSSProperties}
                      onChange={(e) => setRiseTo(Number(e.target.value))} />
                    <div className="hint">{posLabel(riseTo)}</div>
                  </div>
                </div>
              ) : (
                <div className="fld">
                  <div className="fl"><label htmlFor="posY">垂直位置</label><span className="val">{posY}%</span></div>
                  <input className="range" id="posY" type="range" min={5} max={95} step={1} value={posY} disabled={!!task?.running} aria-label="垂直位置"
                    style={{ "--p": `${((posY - 5) / 90 * 100).toFixed(1)}%` } as CSSProperties}
                    onChange={(e) => setPosY(Number(e.target.value))} />
                  <div className="hint">{posLabel(posY)}</div>
                </div>
              )}

              {effect === "scroll" && (
                <div className="fld">
                  <div className="fl"><label htmlFor="scrollDir">滚动方向</label><span className="hint">实际渲染方向</span></div>
                  <div className="row2" style={{ gridTemplateColumns: "repeat(4,1fr)", gap: 6 }}>
                    {SCROLL_DIRS.map((d) => (
                      <button key={d.v} type="button" className={"btn sm " + (scrollDir === d.v ? "soft" : "ghost")} disabled={!!task?.running}
                        onClick={() => setScrollDir(d.v)}>{d.name}</button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="set-foot">
              <div className="foot-stats">
                <div className="fs-box"><span>叠字时长</span><b>{durEff.toFixed(1)} s</b></div>
                <div className="fs-box"><span>文字 · 行数</span><b>{textLen} 字 · {lines.length} 行</b></div>
                <div className="fs-box"><span>预计输出</span><b>{video ? `约 ${outSizeEst.toFixed(1)} MB` : "—"}</b></div>
              </div>
              <button className="btn primary w100 tall" type="button" disabled={!canGen} onClick={() => void startGen()}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 3.5l1.9 4.9 4.9 1.9-4.9 1.9L12 17.1l-1.9-4.9-4.9-1.9 4.9-1.9z" /><path d="M18.6 15.4l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z" /></svg>
                生成效果视频
              </button>
              <p className={"foot-hint" + (timeBad ? " warn" : "")}>
                {!ffmpegOK ? "未找到 ffmpeg，无法渲染视频输出。"
                  : !video ? "请先在左侧选择一个视频。"
                    : !text.trim() ? "请输入要叠加的文字内容。"
                      : timeBad ? "结束时间需晚于开始时间。"
                        : erase ? `擦除原字幕会显著增加处理耗时，预计约 ${Math.max(1, Math.round(durEff * 0.085))} 秒。`
                          : task?.running ? "正在生成，可在弹窗中查看进度。"
                            : "参数修改后实时生效，预览即最终效果。"}
              </p>
            </div>
          </aside>
        </div>
      </div>

      {/* ================= 生成弹窗 ================= */}
      <div className={"modal-backdrop" + (modalOpen ? " open" : "")} onClick={(e) => { if (e.target === e.currentTarget && phase === "done") setModalOpen(false); }}>
        <div className="modal" role="dialog" aria-modal="true" aria-labelledby="mTitle">
          {phase === "gen" ? (
            <div>
              <div className="m-head">
                <div className="m-ico spin" />
                <div>
                  <h3 id="mTitle">{cancelling ? "正在停止任务…" : "正在生成效果视频"}</h3>
                  <p title={genFile}>{genFile || "—"}</p>
                </div>
              </div>
              <div className="m-progress">
                <div className="m-progress-top">
                  <span className="m-stage">{genStage}</span>
                  <span className="m-pct"><span>{Math.round(progress * 100)}</span><small>%</small></span>
                </div>
                <div className="m-bar"><i style={{ width: `${Math.round(progress * 100)}%` }} /></div>
              </div>
              <div className="m-steps">
                {steps.map((s) => (
                  <div key={s.key} className={"m-step " + s.cls}><i><Raw html='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5L10 17.5L19 7"/></svg>' /></i><span>{s.label}</span></div>
                ))}
              </div>
              <details className="m-log" open={genLogOpen} onToggle={(e) => setGenLogOpen((e.target as HTMLDetailsElement).open)}>
                <summary><span>生成日志</span><span>{genLogOpen ? "点击收起" : "展开"}</span></summary>
                <div className="log-body" ref={logRef}>
                  {logRows.length ? logRows.map((r, i) => (
                    <span className="row" key={i}>{r.t && <span className="dim">{r.t} </span>}{r.cls ? <span className={r.cls}>{r.text}</span> : r.text}</span>
                  )) : <span className="dim">等待 ffmpeg 输出…</span>}
                </div>
              </details>
              <div className="m-actions">
                <button className="btn ghost grow" type="button" disabled={cancelling} onClick={() => void cancelGen()}>{cancelling ? "正在停止…" : "取消"}</button>
              </div>
            </div>
          ) : (
            <div>
              <div className="m-head">
                <div className="m-ico ok"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg></div>
                <div>
                  <h3>效果视频已生成</h3>
                  <p title={out?.name}>{out?.name || "—"}</p>
                </div>
              </div>
              {task?.error ? (
                <div className="m-info">
                  <div className="wide"><span>失败原因</span><b style={{ whiteSpace: "normal", color: "#ffb3bc" }}>{task.error}</b></div>
                </div>
              ) : (
                <div className="m-info">
                  <div><span>输出文件</span><b title={out?.name}>{out?.name || "—"}</b></div>
                  <div><span>文件大小</span><b>{out?.size ? fmtBytes(out.size) : "—"}</b></div>
                  <div><span>时长</span><b>{out?.dur ? fmtTime(out.dur) : video ? fmtTime(D) : "—"}</b></div>
                  <div><span>动效</span><b>{eff.name} · {fontSize}px</b></div>
                  <div><span>原字幕</span><b>{erase ? "已擦除" : "保留"}</b></div>
                  <div><span>保存目录</span><b title={outputDir}>media-studio</b></div>
                </div>
              )}
              <div className="m-actions">
                {!task?.error && out && (
                  <a className="btn primary grow" href={dlUrl} download={out.name}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5" /><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" /></svg>
                    下载视频
                  </a>
                )}
                <button className="btn ghost" type="button" onClick={() => { setModalOpen(false); notify(task?.error ? "已关闭" : "已回到编辑界面"); }}>{task?.error ? "返回调整" : "返回调整"}</button>
              </div>
              {task?.error ? null : (
                <>
                  <button className="m-foot-link" type="button" onClick={() => setDoneLogOpen((v) => !v)}>{doneLogOpen ? "收起生成日志" : "查看生成日志"}</button>
                  {doneLogOpen && (
                    <div className="m-log" style={{ marginTop: 8, border: "1px solid var(--line)", borderRadius: 10 }}>
                      <div className="log-body">
                        {logRows.length ? logRows.map((r, i) => (
                          <span className="row" key={i}>{r.t && <span className="dim">{r.t} </span>}{r.cls ? <span className={r.cls}>{r.text}</span> : r.text}</span>
                        )) : <span className="dim">暂无日志</span>}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>

      <div className={"toast" + (toast.show ? " show" : "")}><i /><span>{toast.text}</span></div>
    </div>
  );
}

/* 进度：从日志里的「绘制帧 i/N」「合成视频」推算一个粗略百分比，真实状态以 done/error 为准 */
function parsePct(t: TaskInfo): number {
  const log = t.log || "";
  const m = /绘制帧\s*(\d+)\s*\/\s*(\d+)/.exec(log);
  if (m) {
    const draw = clamp(Number(m[1]) / Math.max(1, Number(m[2])) * 0.85, 0, 0.85);
    const p = [...log.matchAll(/编码输出\s*(\d+)%/g)].pop();
    if (p) return clamp(draw + Number(p[1]) / 100 * 0.15, 0, 0.99);
    return draw;
  }
  const p = [...log.matchAll(/编码输出\s*(\d+)%/g)].pop();
  if (p) return clamp(0.85 + Number(p[1]) / 100 * 0.15, 0, 0.99);
  if (/合成视频/.test(log)) return 0.85;
  return 0.02;
}
