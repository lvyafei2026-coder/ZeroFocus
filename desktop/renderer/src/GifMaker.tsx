import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { createApi } from "./apiClient";
import "./gifStudio.css";

type ImageAsset = { name: string; size: number; mtime: number };
type Frame = { id: string; name: string };
type GifTask = { running: boolean; phase?: string; pct?: number; log?: string; done?: boolean; error?: string; out?: string };

/* ---------------- icons ---------------- */
const S_FILL = 'fill="currentColor"';
const S_LINE = 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"';
const S_LINE_SM = 'fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"';
const svg = (inner: string, attr: string, wh?: [number, number]) =>
  `<svg viewBox="0 0 24 24"${wh ? ` width="${wh[0]}" height="${wh[1]}"` : ""} ${attr}>${inner}</svg>`;

const ICONS = {
  brand: svg('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M8 5v14M16 5v14M3 10h5M3 14h5M16 10h5M16 14h5"/>', 'fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"', [18, 18]),
  paste: svg('<rect x="8" y="3" width="8" height="4" rx="1.5"/><path d="M16 5h2a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h2"/>', S_LINE_SM),
  upload: svg('<path d="M12 16V4m0 0L7 9m5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>', S_LINE_SM),
  uploadSm: svg('<path d="M12 16V4m0 0L7 9m5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>', S_LINE_SM, [14, 14]),
  image: svg('<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-5-5-8 8"/>', 'fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"', [20, 20]),
  info: svg('<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8v.01"/>', S_LINE_SM),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7"/>', 'fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"'),
  plus: svg('<path d="M12 5v14M5 12h14"/>', 'fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"'),
  x: svg('<path d="M6 6l12 12M18 6L6 18"/>', 'fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"'),
  play: svg('<path d="M7 4.5v15l13-7.5z"/>', S_FILL),
  pause: svg('<rect x="6" y="4.5" width="4.2" height="15" rx="1.2"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.2"/>', S_FILL),
  prev: svg('<path d="M6 5h2v14H6zM20 5v14L9.5 12z"/>', S_FILL),
  next: svg('<path d="M16 5h2v14h-2zM4 5v14l10.5-7z"/>', S_FILL),
  loop: svg('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>', S_LINE),
  dots: svg('<path d="M9 6h.01M9 12h.01M9 18h.01M15 6h.01M15 12h.01M15 18h.01"/>', 'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"'),
  trans: svg('<path d="M4 12h16M4 12l3-3M4 12l3 3M20 12l-3-3M20 12l-3 3"/>', S_LINE),
  lock: svg('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>', S_LINE),
  stepCheck: svg('<path d="M5 12l5 5 9-10"/>', 'fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"'),
  bigCheck: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 'fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"'),
  download: svg('<path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/>', S_LINE),
  spark: svg('<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>', S_LINE),
  transCut: svg('<rect x="3" y="5" width="7.5" height="14" rx="2"/><rect x="13.5" y="5" width="7.5" height="14" rx="2"/>', 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"'),
  transFade: svg('<rect x="3" y="5" width="10" height="14" rx="2" opacity=".45"/><rect x="11" y="5" width="10" height="14" rx="2" fill="currentColor" fill-opacity=".22"/>', 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"'),
  transSlide: svg('<rect x="3" y="6" width="9" height="12" rx="2" opacity=".45"/><path d="M14 12h6m0 0-2.6-2.6M20 12l-2.6 2.6"/>', 'fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"'),
  transCircle: svg('<rect x="3.5" y="3.5" width="17" height="17" rx="3" opacity=".4"/><circle cx="12" cy="12" r="4.6" fill="currentColor" fill-opacity=".22"/><circle cx="12" cy="12" r="4.6"/>', 'fill="none" stroke="currentColor" stroke-width="1.7"/>'),
};

function Ico({ html }: { html: string }) {
  return <span style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: html }} />;
}

/* ---------------- options ---------------- */
const TRANSITIONS = [
  { key: "cut", label: "直切", title: "直接切换", icon: ICONS.transCut },
  { key: "fade", label: "淡入淡出", title: "交叉淡入淡出", icon: ICONS.transFade },
  { key: "slideleft", label: "滑动", title: "横向推入", icon: ICONS.transSlide },
  { key: "circleopen", label: "圆形展开", title: "圆形展开", icon: ICONS.transCircle },
];
const TRANS_LABEL: Record<string, string> = Object.fromEntries(TRANSITIONS.map((t) => [t.key, t.label]));

const BG_SWATCHES = [
  { key: "black", color: "#000000", title: "黑色" },
  { key: "white", color: "#ffffff", title: "白色" },
  { key: "blue", color: "#1b3a6b", title: "科技蓝" },
];

const LOOP_OPTIONS = [
  { v: 0, label: "无限循环" },
  { v: 1, label: "1 次" },
  { v: 3, label: "3 次" },
  { v: 5, label: "5 次" },
];

const RATIOS = [
  { w: 0, h: 0, label: "原始" },
  { w: 640, h: 360, label: "16 : 9" },
  { w: 640, h: 480, label: "4 : 3" },
  { w: 640, h: 640, label: "1 : 1" },
];

const FPS_OPTIONS = [10, 15, 20, 24];
const STEP_LIST = ["解析素材", "合成帧序列", "颜色量化", "写入文件"];
const STEP_AT = [0, 0.14, 0.45, 0.8];

let frameSeq = 0;
const nextFrameId = () => "f" + (++frameSeq);

const assetUrl = (base: string, name: string) => `${base}/api/gif/image?name=${encodeURIComponent(name)}`;

function fmtTime(s: number) {
  const v = Math.max(0, s);
  const m = Math.floor(v / 60);
  const sec = Math.floor(v % 60);
  const tenth = Math.floor((v * 10) % 10);
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}.${tenth}`;
}

function fmtSize(bytes: number) {
  if (bytes >= 1048576) return (bytes / 1048576).toFixed(2) + " MB";
  return Math.max(1, Math.round(bytes / 1024)) + " KB";
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** 计算某一时刻每帧的样式（与 make_gif.py 的 xfade 时间轴一致：转场位于 i*hold 起的 td 秒内） */
function computeLayers(n: number, rawT: number, hold: number, td: number, trans: string) {
  const layers: CSSProperties[] = Array.from({ length: n }, () => ({ opacity: 0, zIndex: 0 }));
  if (!n) return { layers, idx: 0 };
  const total = n * hold + (trans !== "cut" ? td : 0);
  if (total <= 0) return { layers, idx: 0 };
  const t = ((rawT % total) + total) % total;
  if (trans !== "cut" && td > 0) {
    for (let i = 1; i < n; i++) {
      const start = i * hold;
      if (t >= start && t < start + td) {
        const p = clamp((t - start) / td, 0, 1);
        const e = easeInOut(p);
        if (trans === "slideleft") {
          layers[i - 1] = { opacity: 1, zIndex: 1, transform: `translateX(${(-e * 100).toFixed(2)}%)` };
          layers[i] = { opacity: 1, zIndex: 2, transform: `translateX(${((1 - e) * 100).toFixed(2)}%)` };
        } else if (trans === "circleopen") {
          layers[i - 1] = { opacity: 1, zIndex: 1 };
          layers[i] = { opacity: 1, zIndex: 2, clipPath: `circle(${(e * 75).toFixed(2)}% at 50% 50%)` };
        } else {
          layers[i - 1] = { opacity: 1, zIndex: 1 };
          layers[i] = { opacity: e, zIndex: 2 };
        }
        return { layers, idx: p < 0.5 ? i - 1 : i };
      }
    }
  }
  let idx = Math.floor(t / hold);
  if (idx >= n) idx = n - 1;
  if (idx < 0) idx = 0;
  layers[idx] = { opacity: 1, zIndex: 1 };
  return { layers, idx };
}

export default function GifMaker({ servicePort }: { servicePort: number }) {
  const api = useMemo(() => createApi(servicePort), [servicePort]);
  const base = api.base;

  /* ---------------- 素材与时间轴 ---------------- */
  const [assets, setAssets] = useState<ImageAsset[]>([]);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const seededRef = useRef(false);

  /* ---------------- 参数 ---------------- */
  const [transType, setTransType] = useState("fade");
  const [transDur, setTransDur] = useState(0.4);
  const [holdSec, setHoldSec] = useState(1.2);
  const [loops, setLoops] = useState(0);
  const [width, setWidth] = useState("");
  const [height, setHeight] = useState("");
  const [lock, setLock] = useState(true);
  const [fps, setFps] = useState(15);
  const [bg, setBg] = useState("black");
  const [bgCustom, setBgCustom] = useState("#1e293b");
  const [fileName, setFileName] = useState(() => {
    const d = new Date();
    const p = (n: number) => String(n).padStart(2, "0");
    return `gif-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  });
  const [origDims, setOrigDims] = useState({ w: 640, h: 480 });

  /* ---------------- 生成任务 ---------------- */
  const [task, setTask] = useState<GifTask>({ running: false });
  const [modalOpen, setModalOpen] = useState(false);
  const [modalPhase, setModalPhase] = useState<"gen" | "done">("gen");
  const [doneLogOpen, setDoneLogOpen] = useState(false);
  const pollRef = useRef<number | null>(null);

  /* ---------------- 播放器 ---------------- */
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timeRef = useRef(0);
  const wrapsRef = useRef(0);
  const [toastMsg, setToastMsg] = useState("");
  const toastTimer = useRef<number | null>(null);

  const toast = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastMsg(""), 2400);
  }, []);

  const td = transType === "cut" ? 0 : transDur;
  const total = frames.length ? frames.length * holdSec + (transType !== "cut" ? td : 0) : 0;

  const dims = useMemo(() => {
    const w = parseInt(width, 10) || 0;
    const h = parseInt(height, 10) || 0;
    const ow = origDims.w || 640;
    const oh = origDims.h || 480;
    if (!w && !h) return { w: ow, h: oh };
    if (w && !h) return { w, h: Math.max(1, Math.round((w * oh) / ow)) };
    if (!w && h) return { w: Math.max(1, Math.round((h * ow) / oh)), h };
    return { w, h };
  }, [width, height, origDims]);

  const bgHex = bg === "custom" ? bgCustom : BG_SWATCHES.find((s) => s.key === bg)?.color || "#000000";
  const loopLabel = loops === 0 ? "无限循环" : `循环 ${loops} 次`;
  const loopShort = loops === 0 ? "无限" : `${loops} 次`;

  const estimate = useMemo(() => {
    if (!frames.length || !total) return 0;
    const fpsK = Math.pow(fps / 15, 0.8);
    const transK = transType === "cut" ? 0.88 : 1.04;
    return dims.w * dims.h * total * 1.16 * fpsK * transK;
  }, [frames.length, total, fps, transType, dims]);

  /* ---------------- 读取素材 ---------------- */
  const load = useCallback(async () => {
    try {
      const data = await api.get<{ images?: ImageAsset[]; task?: GifTask }>("/api/gif/list");
      const next = Array.isArray(data.images) ? data.images : [];
      setAssets(next);
      setFrames((prev) => prev.filter((f) => next.some((a) => a.name === f.name)));
      if (!seededRef.current) {
        seededRef.current = true;
        if (next.length) {
          const seeded = next.map((a) => ({ id: nextFrameId(), name: a.name }));
          setFrames(seeded);
          setSelected(seeded[0]?.id ?? null);
        }
      }
      if (data.task && typeof data.task.running === "boolean" && !task.running) {
        setTask((cur) => (cur.running ? cur : (data.task as GifTask)));
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : "读取素材失败");
    }
  }, [api, toast, task.running]);

  useEffect(() => {
    void load();
    return () => {
      if (pollRef.current !== null) window.clearInterval(pollRef.current);
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ---------------- 首帧原图尺寸（用于比例换算与预览比例） ---------------- */
  const probeName = frames[0]?.name || assets[0]?.name || "";
  useEffect(() => {
    if (!probeName) return;
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth && img.naturalHeight) setOrigDims({ w: img.naturalWidth, h: img.naturalHeight });
    };
    img.src = assetUrl(base, probeName);
  }, [base, probeName]);

  /* ---------------- 播放循环 ---------------- */
  useEffect(() => {
    if (timeRef.current >= total) {
      const t = Math.max(0, Math.min(timeRef.current, Math.max(0, total - 0.0001)));
      timeRef.current = t;
      setTime(t);
    }
  }, [total]);

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = 0;
    const tick = (ts: number) => {
      if (!last) last = ts;
      const dt = Math.min(0.06, (ts - last) / 1000);
      last = ts;
      let t = timeRef.current + dt;
      if (total > 0 && t >= total) {
        if (loops > 0) {
          wrapsRef.current += 1;
          if (wrapsRef.current > loops) {
            t = total - 0.0001;
            timeRef.current = t;
            setTime(t);
            setPlaying(false);
            return;
          }
        }
        t = t % total;
      }
      timeRef.current = t;
      setTime(t);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, total, loops]);

  const play = useCallback(() => {
    if (playing || !frames.length) return;
    if (loops > 0 && timeRef.current >= total - 0.002) {
      timeRef.current = 0;
      setTime(0);
    }
    wrapsRef.current = 0;
    setPlaying(true);
  }, [playing, frames.length, loops, total]);

  const pause = useCallback(() => setPlaying(false), []);

  const seek = useCallback((t: number) => {
    const v = clamp(t, 0, Math.max(0, total - 0.0001));
    timeRef.current = v;
    wrapsRef.current = 0;
    setTime(v);
  }, [total]);

  const togglePlay = useCallback(() => {
    if (playing) pause();
    else play();
  }, [playing, pause, play]);

  const stepFrame = useCallback((dir: number) => {
    if (!frames.length) return;
    const n = frames.length;
    const cur = clamp(Math.floor(timeRef.current / holdSec + 1e-4), 0, n - 1);
    let target = cur + dir;
    if (target < 0) target = n - 1;
    if (target >= n) target = 0;
    seek(target * holdSec);
  }, [frames.length, holdSec, seek]);

  const { layers, idx: currentIdx } = useMemo(
    () => computeLayers(frames.length, time, holdSec, td, transType),
    [frames.length, time, holdSec, td, transType],
  );

  /* ---------------- 舞台尺寸 ---------------- */
  const vpRef = useRef<HTMLDivElement | null>(null);
  const [vp, setVp] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const sync = () => setVp({ w: el.clientWidth, h: el.clientHeight });
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const canvasBox = useMemo(() => {
    const availW = Math.max(120, vp.w - 52);
    const availH = Math.max(120, vp.h - 52);
    const scale = Math.min(availW / dims.w, availH / dims.h, 1.25);
    return { width: Math.max(80, Math.round(dims.w * scale)), height: Math.max(60, Math.round(dims.h * scale)) };
  }, [dims, vp]);

  /* ---------------- 素材上传 / 删除 ---------------- */
  const fileRef = useRef<HTMLInputElement>(null);

  const uploadFiles = useCallback(async (files: File[]) => {
    const valid = files.filter((f) => f.type.startsWith("image/"));
    if (!valid.length) {
      toast("未识别到图片文件");
      return;
    }
    setBusy(true);
    const added: string[] = [];
    try {
      for (const file of valid) {
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error(`读取失败：${file.name}`));
          reader.readAsDataURL(file);
        });
        const result = await api.post<{ ok: boolean; err?: string; name?: string }>("/api/gif/upload", { data, name: file.name });
        if (!result.ok || !result.name) throw new Error(result.err || `上传失败：${file.name}`);
        added.push(result.name);
      }
      await load();
      if (added.length) {
        const fresh = added.map((name) => ({ id: nextFrameId(), name }));
        setFrames((prev) => [...prev, ...fresh]);
        setSelected(fresh[fresh.length - 1].id);
        toast(`已添加 ${added.length} 张图片`);
        seek(0);
        setPlaying(true);
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : "图片上传失败");
      await load();
    } finally {
      setBusy(false);
    }
  }, [api, load, seek, toast]);

  const pasteImage = useCallback(async () => {
    try {
      if (!navigator.clipboard?.read) throw new Error("当前环境不支持读取剪贴板，请使用 Ctrl+V 或上传图片。");
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      for (const item of items) {
        const type = item.types.find((value) => value.startsWith("image/"));
        if (type) {
          const extension = type.split("/")[1] === "jpeg" ? "jpg" : type.split("/")[1];
          files.push(new File([await item.getType(type)], `剪贴板截图-${Date.now().toString().slice(-4)}.${extension}`, { type }));
        }
      }
      if (!files.length) throw new Error("剪贴板里没有图片，直接按 Ctrl+V 也可以粘贴");
      await uploadFiles(files);
    } catch (error) {
      toast(error instanceof Error ? error.message : "读取剪贴板失败");
    }
  }, [toast, uploadFiles]);

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files || []).filter((file) => file.type.startsWith("image/"));
      if (files.length) {
        event.preventDefault();
        void uploadFiles(files);
      }
    };
    const onDrop = (event: DragEvent) => {
      const files = Array.from(event.dataTransfer?.files || []).filter((file) => file.type.startsWith("image/"));
      if (files.length) {
        event.preventDefault();
        setDragOver(false);
        void uploadFiles(files);
      }
    };
    const onDragOver = (event: DragEvent) => {
      if (Array.from(event.dataTransfer?.types || []).includes("Files")) event.preventDefault();
    };
    window.addEventListener("paste", onPaste);
    window.addEventListener("drop", onDrop);
    window.addEventListener("dragover", onDragOver);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("drop", onDrop);
      window.removeEventListener("dragover", onDragOver);
    };
  }, [uploadFiles]);

  const removeAsset = useCallback(async (name: string) => {
    if (!window.confirm(`从素材库移除「${name}」？时间轴里的对应帧也会一起移除。`)) return;
    try {
      const result = await api.post<{ ok: boolean; err?: string }>("/api/gif/delete", { name });
      if (!result.ok) throw new Error(result.err || "删除失败");
      setFrames((prev) => prev.filter((f) => f.name !== name));
      setSelected((cur) => (cur && frames.some((f) => f.id === cur && f.name === name) ? null : cur));
      await load();
      toast("已移除素材");
    } catch (error) {
      toast(error instanceof Error ? error.message : "删除素材失败");
    }
  }, [api, load, frames, toast]);

  const clearAll = useCallback(async () => {
    if (!assets.length) return;
    if (!window.confirm(`清空素材库（共 ${assets.length} 张图片）？`)) return;
    setBusy(true);
    try {
      for (const a of assets) await api.post("/api/gif/delete", { name: a.name });
      setFrames([]);
      setSelected(null);
      await load();
      toast("素材已清空");
    } catch (error) {
      toast(error instanceof Error ? error.message : "清空失败");
    } finally {
      setBusy(false);
    }
  }, [api, assets, load, toast]);

  /* ---------------- 时间轴操作 ---------------- */
  const toggleAsset = (name: string) => {
    const idx = frames.findIndex((f) => f.name === name);
    if (idx >= 0) {
      const next = frames.filter((_, i) => i !== idx);
      setFrames(next);
      if (!next.some((f) => f.id === selected)) setSelected(next[0]?.id ?? null);
    } else {
      const fr = { id: nextFrameId(), name };
      setFrames([...frames, fr]);
      setSelected(fr.id);
      seek(0);
      if (!playing) setPlaying(true);
    }
  };

  const addAllFrames = () => {
    if (!assets.length) {
      fileRef.current?.click();
      return;
    }
    const seeded = assets.map((a) => ({ id: nextFrameId(), name: a.name }));
    setFrames(seeded);
    setSelected(seeded[0]?.id ?? null);
    seek(0);
    setPlaying(true);
  };

  const addNextFrame = () => {
    if (!assets.length) {
      fileRef.current?.click();
      return;
    }
    const used = new Set(frames.map((f) => f.name));
    const nextAsset = assets.find((a) => !used.has(a.name));
    if (nextAsset) {
      const fr = { id: nextFrameId(), name: nextAsset.name };
      setFrames([...frames, fr]);
      setSelected(fr.id);
      return;
    }
    const fr = { id: nextFrameId(), name: assets[0].name };
    setFrames([...frames, fr]);
    setSelected(fr.id);
    toast("已添加一帧（素材已全部用完，复用第 1 张）");
  };

  const removeFrame = (id: string) => {
    const i = frames.findIndex((f) => f.id === id);
    if (i < 0) return;
    const next = frames.filter((f) => f.id !== id);
    setFrames(next);
    if (selected === id) setSelected(next[Math.min(i, next.length - 1)]?.id ?? null);
  };

  const moveFrame = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= frames.length || to >= frames.length) return;
    const next = [...frames];
    const [item] = next.splice(from, 1);
    next.splice(to, 0, item);
    setFrames(next);
    setSelected(item.id);
    toast("已调整播放顺序");
  };

  /* 拖拽排序 */
  const dragIdxRef = useRef(-1);
  const [dropHint, setDropHint] = useState<{ index: number; after: boolean } | null>(null);
  const onCardDragOver = (e: React.DragEvent<HTMLDivElement>, index: number) => {
    if (dragIdxRef.current < 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    const after = e.clientX > rect.left + rect.width / 2;
    setDropHint((cur) => (cur && cur.index === index && cur.after === after ? cur : { index, after }));
  };
  const onTrackDrop = (e: React.DragEvent<HTMLDivElement>) => {
    const hint = dropHint;
    const from = dragIdxRef.current;
    dragIdxRef.current = -1;
    setDropHint(null);
    if (from < 0 || !hint) return;
    e.preventDefault();
    let target = hint.index + (hint.after ? 1 : 0);
    if (from < target) target -= 1;
    moveFrame(from, target);
  };

  /* 进度条拖动 */
  const pWrapRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const seekFromEvent = (e: ReactPointerEvent<HTMLDivElement>) => {
    const el = pWrapRef.current;
    if (!el || !frames.length) return;
    const rect = el.getBoundingClientRect();
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    seek(ratio * total);
  };
  const onProgressDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!frames.length) return;
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromEvent(e);
  };
  const onProgressMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) seekFromEvent(e);
  };
  const onProgressUp = () => {
    draggingRef.current = false;
  };

  /* ---------------- 生成 / 轮询 / 取消 ---------------- */
  const poll = useCallback(async () => {
    try {
      const next = await api.get<GifTask>("/api/gif/task");
      setTask(next);
      if (!next.running) {
        if (pollRef.current !== null) {
          window.clearInterval(pollRef.current);
          pollRef.current = null;
        }
        if (next.done) {
          setModalOpen(true);
          setModalPhase("done");
          toast("GIF 已生成完成");
          void load();
        } else if (next.error) {
          toast(next.error);
        }
      }
    } catch {
      /* 保留上次任务状态，等待服务恢复 */
    }
  }, [api, load, toast]);

  useEffect(() => {
    if (task.running && pollRef.current === null) {
      pollRef.current = window.setInterval(() => void poll(), 600);
      void poll();
    }
    return () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [task.running, poll]);

  const start = useCallback(async () => {
    if (frames.length < 2) {
      toast("至少需要 2 帧素材才能生成 GIF");
      return;
    }
    if (task.running) {
      toast("已有 GIF 任务在生成中");
      return;
    }
    setModalPhase("gen");
    setDoneLogOpen(false);
    setModalOpen(true);
    setTask({ running: true, pct: 0, log: "", phase: "提交任务" });
    try {
      const result = await api.post<{ ok: boolean; err?: string }>("/api/gif/run", {
        files: frames.map((f) => f.name),
        transition: transType,
        trans: transDur,
        hold: holdSec,
        loop: loops,
        width: parseInt(width, 10) || 0,
        height: parseInt(height, 10) || 0,
        fps,
        bg: "0x" + bgHex.replace("#", ""),
        out: fileName.trim() ? `${fileName.trim()}.gif` : "",
      });
      if (!result.ok) throw new Error(result.err || "提交失败");
    } catch (error) {
      const msg = error instanceof Error ? error.message : "提交失败";
      setTask({ running: false, error: msg });
      toast(msg);
    }
  }, [api, frames, transType, transDur, holdSec, loops, width, height, fps, bgHex, fileName, task.running, toast]);

  const cancelGen = useCallback(async () => {
    try {
      const result = await api.post<{ ok: boolean; err?: string }>("/api/gif/cancel", {});
      if (!result.ok) throw new Error(result.err || "停止失败");
      setModalOpen(false);
      toast("已取消生成");
      void poll();
    } catch (error) {
      toast(error instanceof Error ? error.message : "停止任务失败");
    }
  }, [api, poll, toast]);

  const closeModal = useCallback(() => {
    setModalOpen(false);
  }, []);

  /* ---------------- 快捷键 ---------------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase() || "";
      const typing = tag === "input" || tag === "textarea";
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void start();
        return;
      }
      if (e.key === "Escape" && modalOpen) {
        if (modalPhase === "done") closeModal();
        return;
      }
      if (typing || modalOpen) return;
      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepFrame(-1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepFrame(1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [start, modalOpen, modalPhase, closeModal, togglePlay, stepFrame]);

  /* ---------------- 参数联动 ---------------- */
  const onWidthChange = (value: string) => {
    const v = value.replace(/[^\d]/g, "");
    setWidth(v);
    if (lock && v) setHeight(String(Math.round((parseInt(v, 10) * origDims.h) / origDims.w)));
  };
  const onHeightChange = (value: string) => {
    const v = value.replace(/[^\d]/g, "");
    setHeight(v);
    if (lock && v) setWidth(String(Math.round((parseInt(v, 10) * origDims.w) / origDims.h)));
  };
  const toggleLock = () => {
    const next = !lock;
    setLock(next);
    if (next) {
      setWidth(String(dims.w));
      setHeight(String(dims.h));
    }
  };

  /* ---------------- 视图派生 ---------------- */
  const pct = clamp(task.pct || 0, 0, 1);
  const stageText = task.error
    ? `生成失败：${task.error}`
    : pct >= 1
      ? "写入完成"
      : pct >= 0.8
        ? "写入 GIF 文件…"
        : pct >= 0.45
          ? "颜色量化（256 色调色板）…"
          : pct >= 0.14
            ? "合成帧序列…"
            : "解析素材…";
  const stepState = (i: number) => {
    const at = STEP_AT[i];
    const nextAt = i + 1 < STEP_AT.length ? STEP_AT[i + 1] : 0.995;
    if (pct >= nextAt) return "is-done";
    if (pct >= at) return "is-run";
    return "";
  };
  const logLines = (task.log || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const outputUrl = task.out ? `${base}/api/gif/gif?f=${encodeURIComponent(task.out)}` : "";
  const outputName = task.out ? task.out.split(/[\\/]/).pop() || "" : `${fileName.trim() || "untitled"}.gif`;
  const ratio = total > 0 ? clamp(time / total, 0, 1) : 0;
  const genSub = `${fileName.trim() || "untitled"}.gif · ${dims.w}×${dims.h} · ${fps} fps`;
  const doneSub = `${outputName} · ${dims.w}×${dims.h}`;
  const doneBox = (() => {
    const scale = Math.min(380 / dims.w, 164 / dims.h);
    return { width: Math.round(dims.w * scale), height: Math.round(dims.h * scale) };
  })();
  const connLabel = transType === "cut" ? "直切" : `${transDur.toFixed(2)}s`;
  const transP = `${((transDur - 0.1) / (1.5 - 0.1)) * 100}%`;
  const holdP = `${((holdSec - 0.2) / (5 - 0.2)) * 100}%`;

  return (
    <div className="gif-studio">
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <div className="brand-mark"><Ico html={ICONS.brand} /></div>
            <div className="brand-text">
              <h1>GIF 制作</h1>
              <span>ANIMATED IMAGE WORKFLOW</span>
            </div>
          </div>
          <div className="topbar-divider" />
          <div className="save-state"><i />{busy ? "正在上传图片…" : "草稿已自动保存"}</div>
          <div className="topbar-spacer" />
          <div className="topbar-actions">
            <button className="btn ghost" title="从剪贴板读取图片" disabled={busy} onClick={() => void pasteImage()}>
              <Ico html={ICONS.paste} />粘贴截图<kbd>Ctrl V</kbd>
            </button>
            <button className="btn ghost" disabled={busy} onClick={() => fileRef.current?.click()}>
              <Ico html={ICONS.upload} />上传图片
            </button>
          </div>
        </header>

        <main className="gs-workspace">
          {/* ---------- 左：素材库 ---------- */}
          <aside className="panel library">
            <div className="panel-head">
              <div className="ttl">素材库 <span className="pill-count">{assets.length}</span></div>
              <button className="link-btn" disabled={!assets.length || busy} onClick={() => void clearAll()}>清空素材</button>
            </div>
            <div className="library-body">
              <div
                className={`dropzone ${dragOver ? "is-over" : ""}`}
                onClick={() => fileRef.current?.click()}
                onDragEnter={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={(e) => { e.preventDefault(); setDragOver(false); }}
                onDrop={(e) => { e.preventDefault(); setDragOver(false); }}
              >
                <div className="dz-ico"><Ico html={ICONS.uploadSm} /></div>
                <b>拖拽图片到这里</b>
                <small>或点击上传 · JPG / PNG / WebP</small>
              </div>

              <div className="sub-head">
                <span>全部素材</span>
                <span>点击卡片加入 / 移出时间轴</span>
              </div>
              <div className="asset-grid">
                {assets.map((a) => {
                  const active = frames.some((f) => f.name === a.name);
                  return (
                    <div className={`asset-card ${active ? "is-active" : ""}`} key={a.name} onClick={() => toggleAsset(a.name)}>
                      <div className="asset-thumb">
                        <img src={assetUrl(base, a.name)} alt="" draggable={false} />
                        <span className="asset-check"><Ico html={active ? ICONS.check : ICONS.plus} /></span>
                        <button
                          className="asset-del"
                          title="从素材库移除"
                          onClick={(e) => { e.stopPropagation(); void removeAsset(a.name); }}
                        ><Ico html={ICONS.x} /></button>
                      </div>
                      <div className="asset-name" title={a.name}>{a.name}</div>
                      <div className="asset-size">{Math.max(1, Math.round(a.size / 1024))} KB</div>
                    </div>
                  );
                })}
                {!assets.length && (
                  <div className="asset-empty">素材库是空的<br />上传或粘贴图片开始制作</div>
                )}
              </div>

              <div className="panel-note">
                <Ico html={ICONS.info} />
                <span>时间轴里的每一帧都引用自素材库。移除素材不会影响已导出的 GIF，但会同时移出时间轴。</span>
              </div>
            </div>
          </aside>

          {/* ---------- 中：舞台 + 时间轴 ---------- */}
          <section className="center">
            <div className="panel stage">
              <div className="stage-viewport" ref={vpRef}>
                <div
                  className={`canvas ${frames.length ? "" : "is-empty"}`}
                  style={frames.length ? { ...canvasBox, background: bgHex } : undefined}
                >
                  <div className="layers">
                    {frames.map((f, i) => (
                      <img key={f.id} className="layer" src={assetUrl(base, f.name)} alt="" draggable={false} style={layers[i]} />
                    ))}
                  </div>
                  <div className="stage-empty">
                    <div className="e-ico"><Ico html={ICONS.image} /></div>
                    <b>还没有可播放的帧</b>
                    <span>点击左侧素材加入时间轴，或直接拖拽图片到素材库</span>
                    <button className="btn ghost" style={{ marginTop: 2 }} onClick={addAllFrames}>一键添加全部素材</button>
                  </div>
                </div>
                <div className="stage-chip left"><i className="pulse" />实时预览</div>
                <div className="stage-chip right">{dims.w} × {dims.h}</div>
              </div>
            </div>

            <div className="panel editor-bar">
              <div className="transport">
                <button
                  className="play-btn"
                  title="播放 / 暂停 (空格)"
                  disabled={!frames.length}
                  style={{ opacity: frames.length ? 1 : 0.4 }}
                  onClick={togglePlay}
                ><Ico html={playing ? ICONS.pause : ICONS.play} /></button>
                <button className="icon-btn" title="上一帧" onClick={() => stepFrame(-1)}><Ico html={ICONS.prev} /></button>
                <button className="icon-btn" title="下一帧" onClick={() => stepFrame(1)}><Ico html={ICONS.next} /></button>
                <div className="time-code"><b>{fmtTime(time)}</b> / <span>{fmtTime(total)}</span></div>
                <div
                  className="progress-wrap"
                  ref={pWrapRef}
                  onPointerDown={onProgressDown}
                  onPointerMove={onProgressMove}
                  onPointerUp={onProgressUp}
                  onPointerCancel={onProgressUp}
                >
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${(ratio * 100).toFixed(2)}%` }} />
                    <div className="progress-knob" style={{ left: `${(ratio * 100).toFixed(2)}%` }} />
                  </div>
                </div>
                <div className="chip-loop"><Ico html={ICONS.loop} /><span>{loopLabel}</span></div>
              </div>

              <div className="tl-head">
                <div className="l">时间轴 <em>{frames.length} 帧 · {total.toFixed(1)}s</em></div>
                <div className="r"><Ico html={ICONS.dots} />拖拽卡片调整播放顺序</div>
              </div>
              <div className="tl-track" onDragOver={(e) => { if (dragIdxRef.current >= 0) e.preventDefault(); }} onDrop={onTrackDrop}>
                {frames.map((fr, i) => (
                  <Fragment key={fr.id}>
                    <div
                      className={[
                        "frame-card",
                        selected === fr.id ? "is-selected" : "",
                        currentIdx === i ? "is-current" : "",
                        dragIdxRef.current === i ? "dragging" : "",
                        dropHint && dropHint.index === i ? (dropHint.after ? "drop-after" : "drop-before") : "",
                      ].join(" ")}
                      draggable
                      onDragStart={(e) => {
                        dragIdxRef.current = i;
                        e.dataTransfer.effectAllowed = "move";
                        try { e.dataTransfer.setData("text/plain", String(i)); } catch { /* ignore */ }
                      }}
                      onDragOver={(e) => onCardDragOver(e, i)}
                      onDragEnd={() => { dragIdxRef.current = -1; setDropHint(null); }}
                      onClick={() => {
                        setSelected(fr.id);
                        seek(i * holdSec);
                        if (!playing) setPlaying(true);
                      }}
                    >
                      <div className="frame-img">
                        <img src={assetUrl(base, fr.name)} alt="" draggable={false} />
                        <span className="frame-index">{i + 1}</span>
                        <button
                          className="frame-del"
                          title="移除这一帧"
                          onClick={(e) => { e.stopPropagation(); removeFrame(fr.id); }}
                        ><Ico html={ICONS.x} /></button>
                      </div>
                      <div className="frame-hold"><span>停留</span><b>{holdSec.toFixed(1)}s</b></div>
                    </div>
                    {i < frames.length - 1 && (
                      <div className="connector"><Ico html={ICONS.trans} /><span>{connLabel}</span></div>
                    )}
                  </Fragment>
                ))}
                <button className="add-card" title="添加下一帧" onClick={addNextFrame}>
                  <Ico html={ICONS.plus} /><span>添加帧</span>
                </button>
              </div>
            </div>
          </section>

          {/* ---------- 右：设置 ---------- */}
          <aside className="panel inspector">
            <div className="insp-scroll">
              <section className="group">
                <div className="group-title"><span className="step">01</span>转场动画</div>
                <div className="trans-grid">
                  {TRANSITIONS.map((t) => (
                    <button
                      key={t.key}
                      className={`trans-tile ${transType === t.key ? "is-active" : ""}`}
                      title={t.title}
                      onClick={() => setTransType(t.key)}
                    >
                      <Ico html={t.icon} />
                      <span>{t.label}</span>
                    </button>
                  ))}
                </div>
                <div className="field">
                  <div className="field-head"><label>切换时长</label><output>{transDur.toFixed(2)}s</output></div>
                  <input
                    type="range"
                    min="0.1"
                    max="1.5"
                    step="0.05"
                    value={transDur}
                    style={{ "--p": transP } as CSSProperties}
                    onChange={(e) => setTransDur(parseFloat(e.target.value))}
                  />
                </div>
                <div className="field">
                  <div className="field-head"><label>每帧停留</label><output>{holdSec.toFixed(1)}s</output></div>
                  <input
                    type="range"
                    min="0.2"
                    max="5"
                    step="0.1"
                    value={holdSec}
                    style={{ "--p": holdP } as CSSProperties}
                    onChange={(e) => setHoldSec(parseFloat(e.target.value))}
                  />
                  <div className="field-note"><Ico html={ICONS.info} />统一应用到全部帧，时间轴上会同步显示</div>
                </div>
                <div className="field">
                  <label style={{ marginBottom: 8, display: "block" }}>循环次数</label>
                  <div className="segmented">
                    {LOOP_OPTIONS.map((o) => (
                      <button
                        key={o.v}
                        className={loops === o.v ? "is-active" : ""}
                        onClick={() => {
                          setLoops(o.v);
                          if (frames.length && !playing) setPlaying(true);
                        }}
                      >{o.label}</button>
                    ))}
                  </div>
                </div>
              </section>

              <section className="group">
                <div className="group-title"><span className="step">02</span>画布设置</div>
                <div className="field">
                  <div className="field-head">
                    <label>输出尺寸</label>
                    <span style={{ fontSize: 10, color: "var(--text-3)" }}>留空 = 按原始尺寸</span>
                  </div>
                  <div className="size-row">
                    <div className="num-input">
                      <input inputMode="numeric" placeholder="原始宽度" value={width} onChange={(e) => onWidthChange(e.target.value)} />
                      <span>px</span>
                    </div>
                    <button className={`lock-btn ${lock ? "is-on" : ""}`} title={lock ? "已锁定宽高比" : "未锁定宽高比"} onClick={toggleLock}>
                      <Ico html={ICONS.lock} />
                    </button>
                    <div className="num-input">
                      <input inputMode="numeric" placeholder="原始高度" value={height} onChange={(e) => onHeightChange(e.target.value)} />
                      <span>px</span>
                    </div>
                  </div>
                  <div className="chips">
                    {RATIOS.map((r) => {
                      const active = (parseInt(width, 10) || 0) === r.w && (parseInt(height, 10) || 0) === r.h;
                      return (
                        <button
                          key={r.label}
                          className={`chip ${active ? "is-active" : ""}`}
                          onClick={() => {
                            if (!r.w && !r.h) { setWidth(""); setHeight(""); }
                            else { setWidth(String(r.w)); setHeight(String(r.h)); }
                          }}
                        >{r.label}</button>
                      );
                    })}
                  </div>
                </div>
                <div className="field">
                  <div className="field-head">
                    <label>帧率</label>
                    <span style={{ fontSize: 10, color: "var(--text-3)" }}>GIF 建议 10–15 fps</span>
                  </div>
                  <div className="segmented">
                    {FPS_OPTIONS.map((v) => (
                      <button key={v} className={fps === v ? "is-active" : ""} onClick={() => setFps(v)}>{v} fps</button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <div className="field-head"><label>背景色</label></div>
                  <div className="swatches">
                    {BG_SWATCHES.map((s) => (
                      <button
                        key={s.key}
                        className={`swatch ${bg === s.key ? "is-active" : ""}`}
                        style={{ background: s.color }}
                        title={s.title}
                        onClick={() => setBg(s.key)}
                      />
                    ))}
                    <label
                      className={`swatch-custom ${bg === "custom" ? "is-active" : ""}`}
                      style={{ background: bgCustom }}
                      title="自定义颜色"
                    >
                      <input
                        type="color"
                        value={bgCustom}
                        onChange={(e) => { setBg("custom"); setBgCustom(e.target.value); }}
                      />
                    </label>
                  </div>
                </div>
              </section>

              <section className="group">
                <div className="group-title"><span className="step">03</span>输出文件</div>
                <div className="field">
                  <div className="field-head">
                    <label>文件名</label>
                    <span style={{ fontSize: 10, color: "var(--text-3)" }}>保存为 .gif</span>
                  </div>
                  <div className="file-input">
                    <input
                      value={fileName}
                      spellCheck={false}
                      autoComplete="off"
                      onChange={(e) => setFileName(e.target.value.replace(/[\\/:*?"<>|]/g, ""))}
                    />
                    <span>.gif</span>
                  </div>
                </div>
              </section>
            </div>

            <div className="insp-footer">
              <div className="summary">
                <div className="sum-item"><span>预计时长</span><b>{total.toFixed(1)}s</b></div>
                <div className="sum-item"><span>预计体积</span><b>{fmtSize(estimate)}</b></div>
                <div className="sum-item"><span>画面尺寸</span><b>{dims.w}×{dims.h}</b></div>
              </div>
              <button className="btn primary lg" disabled={frames.length < 2 || task.running} onClick={() => void start()}>
                <Ico html={ICONS.spark} />生成 GIF<kbd>Ctrl ↵</kbd>
              </button>
            </div>
          </aside>
        </main>
      </div>

      {/* ---------- 生成弹窗 ---------- */}
      {modalOpen && (
        <div
          className="modal-backdrop open"
          onMouseDown={(e) => { if (e.target === e.currentTarget && (modalPhase === "done" || !task.running)) closeModal(); }}
        >
          <div className="modal" role="dialog" aria-modal="true">
            {modalPhase === "gen" ? (
              <div>
                <div className="m-head">
                  {task.error
                    ? <div className="m-ico" style={{ color: "#ff6b7a" }}><Ico html={svg('<path d="M6 6l12 12M18 6L6 18"/>', 'fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"', [16, 16])} /></div>
                    : <div className="m-ico spin" />}
                  <div>
                    <h3>{task.error ? "生成失败" : "正在生成 GIF"}</h3>
                    <p>{genSub}</p>
                  </div>
                </div>
                <div className="m-progress">
                  <div className="m-progress-top">
                    <span className="m-stage">{stageText}</span>
                    <span className="m-pct"><span>{Math.round(pct * 100)}</span><small>%</small></span>
                  </div>
                  <div className="m-bar"><i style={{ width: `${(pct * 100).toFixed(1)}%` }} /></div>
                </div>
                <div className="m-steps">
                  {STEP_LIST.map((s, i) => (
                    <div className={`m-step ${stepState(i)}`} key={s}><i><Ico html={ICONS.stepCheck} /></i>{s}</div>
                  ))}
                </div>
                <details className="m-log">
                  <summary><span>生成日志</span><span>展开</span></summary>
                  <div className="log-body">
                    {logLines.length ? logLines.map((line, i) => <div key={i}>{line}</div>) : <div>等待日志输出…</div>}
                  </div>
                </details>
                <div className="m-actions">
                  {task.error
                    ? <button className="btn ghost grow" onClick={closeModal}>关闭</button>
                    : <button className="btn ghost grow" onClick={() => void cancelGen()}>取消</button>}
                </div>
              </div>
            ) : (
              <div>
                <div className="m-head">
                  <div className="m-ico ok"><Ico html={ICONS.bigCheck} /></div>
                  <div>
                    <h3>生成成功</h3>
                    <p>{doneSub}</p>
                  </div>
                </div>
                <div className="done-preview">
                  <div className="canvas" style={{ width: doneBox.width, height: doneBox.height }}>
                    {outputUrl && (
                      <img
                        alt="生成的 GIF"
                        src={outputUrl}
                        style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 1 }}
                      />
                    )}
                  </div>
                </div>
                <div className="m-info">
                  <div><span>帧数</span><b>{frames.length} 帧</b></div>
                  <div><span>总时长</span><b>{total.toFixed(1)}s</b></div>
                  <div><span>转场</span><b>{TRANS_LABEL[transType] || transType}</b></div>
                  <div><span>循环</span><b>{loopShort}</b></div>
                </div>
                <div className="m-actions">
                  <a className="btn primary grow" href={outputUrl} download={outputName}>
                    <Ico html={ICONS.download} />下载 GIF
                  </a>
                  <button className="btn ghost" onClick={closeModal}>返回调整</button>
                </div>
                <button className="m-foot-link" onClick={() => setDoneLogOpen((v) => !v)}>
                  {doneLogOpen ? "收起生成日志" : "查看生成日志"}
                </button>
                <details className="m-log" hidden={!doneLogOpen} open={doneLogOpen}>
                  <summary><span>生成日志</span><span>点击收起</span></summary>
                  <div className="log-body">
                    {logLines.map((line, i) => <div key={i}>{line}</div>)}
                  </div>
                </details>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ---------- toast / 文件选择 ---------- */}
      <div className={`toast ${toastMsg ? "show" : ""}`}><i /><span>{toastMsg}</span></div>
      <input
        ref={fileRef}
        type="file"
        accept="image/*"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.target.value = "";
          if (files.length) void uploadFiles(files);
        }}
      />
    </div>
  );
}
