import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, PointerEvent as ReactPointerEvent } from "react";
import { createApi } from "./apiClient";
import "./dubStudio.css";

type Video = { name: string; path: string; size: number; mtime: number; output?: boolean };
type Meta = { width: number; height: number; fps: number; frames: number; duration: number };
type Voice = { key: string; full: string; name: string; sub: string; local?: boolean };
type TaskInfo = { id: number; running: boolean; done: boolean; error: string; output: string; phase: string; log: string };
type LogLine = { t: string; text: string; cls?: string };
type GenLog = { text: string; cls?: string };
type ResultInfo = {
  video: string;
  videoName: string;
  w: number;
  h: number;
  dur: number;
  voiceName: string;
  speed: number;
  fontSize: number;
  outPath: string;
  outName: string;
  fitText: string;
  fitSub: string;
  pages: number;
};

type Props = { servicePort: number };

const SAMPLE_DESC =
  "操作录屏，先打开技能列表选中周报教练，再把零散记录粘贴进去，AI 生成结构化周报，最后翻看成品。";
const SAMPLE_SCRIPT =
  "还在为每周五的周报发愁吗？打开周报教练，三步就能把零散记录变成一份像样的汇报。第一步，进入技能列表，找到周报教练并点击进入，界面很干净，左边是历史记录，右边是输入区域。第二步，把这一周散落在聊天、备忘录和待办里的零碎记录，直接粘贴到输入框里。不用整理格式，也不用费心措辞，想到什么就写什么，哪怕只是几句零散的关键词也没关系。第三步，点击生成。AI 会自动帮你归纳重点、提炼成果、对齐目标，并把零散的事项重新组织成合理的结构。几秒钟后，一份结构清晰的周报就出现在眼前。如果对某一段不满意，还可以让它换一种说法重写。现在，就把这一周的记录交给它试试吧。";

const SPEED_RATE: Record<number, string> = { 0.9: "-10%", 1: "+0%", 1.1: "+10%", 1.2: "+20%" };
const SPEEDS = [
  { v: 0.9, name: "慢" },
  { v: 1, name: "正常" },
  { v: 1.1, name: "稍快" },
  { v: 1.2, name: "快" },
];
const GEN_STEPS = ["解析文案与分句", "合成配音", "对齐视频时长", "烧录字幕", "封装输出 MP4"];
const VOICE_RATE = 4.4; // 估算用：每秒约 4.4 字（正常语速）
const AUD_BARS = Array.from({ length: 34 }, (_, i) =>
  4 + Math.round(15 * Math.abs(Math.sin(i * 0.62 + 0.4)) * (0.55 + 0.45 * Math.abs(Math.sin(i * 0.21 + 1.1)))),
);

const pad2 = (n: number) => String(n).padStart(2, "0");
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function fmtTime(t: number) {
  const v = Math.max(0, t);
  const m = Math.floor(v / 60);
  const s = v - m * 60;
  return `${pad2(m)}:${s.toFixed(1).padStart(4, "0")}`;
}
function fmtSize(b: number) {
  return b >= 1048576 ? (b / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
}
function speedLabel(sp: number) {
  return SPEEDS.find((s) => s.v === sp)?.name || "正常";
}
function maxCharsFor(fs: number) {
  return clamp(Math.round(840 / (fs * 1.85)), 8, 22);
}
function parseVoice(v: { key: string; name?: string; local?: boolean }): Voice {
  const full = String(v.name || v.key);
  const m = full.match(/^(.*)（(.*?)）\s*$/);
  if (m) return { key: v.key, full, name: m[1].trim(), sub: m[2].trim(), local: !!v.local };
  return { key: v.key, full, name: full, sub: v.local ? "Voicebox 本机" : "本地音色", local: !!v.local };
}

type Page = { i: number; text: string; start: number; end: number };

/** 与参考页一致：按句末标点切句，超长句按逗号合并，再按每页字数上限均分到视频时长 */
function paginate(text: string, fontSize: number, dur: number): Page[] {
  const clean = text.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/\n+/g, " ").trim();
  if (!clean || !dur) return [];
  const maxC = maxCharsFor(fontSize);
  const sents = clean.match(/[^。！？!?；;]+[。！？!?；;]?/g) || [];
  const chunks: string[] = [];
  sents.forEach((raw) => {
    const s = raw.trim();
    if (!s) return;
    if (s.length <= maxC) {
      chunks.push(s);
      return;
    }
    const parts = s.match(/[^，,、：:]+[，,、：:]?/g) || [s];
    let buf = "";
    parts.forEach((rawPart) => {
      const pp = rawPart.trim();
      if (!pp) return;
      if ((buf + pp).length <= maxC) buf += pp;
      else {
        if (buf) chunks.push(buf);
        buf = pp;
      }
    });
    if (buf) chunks.push(buf);
  });
  const pagesTxt: string[] = [];
  chunks.forEach((c) => {
    let s = c;
    while (s.length > maxC) {
      pagesTxt.push(s.slice(0, maxC));
      s = s.slice(maxC);
    }
    if (s.trim()) pagesTxt.push(s);
  });
  if (pagesTxt.length > 1) {
    const last = pagesTxt[pagesTxt.length - 1];
    const prev = pagesTxt[pagesTxt.length - 2];
    if (
      last.replace(/[，,。！？!?；;、：:\s]/g, "").length <= 2 &&
      prev.length + last.length <= maxC
    ) {
      pagesTxt[pagesTxt.length - 2] = prev + last;
      pagesTxt.pop();
    }
  }
  const total = pagesTxt.reduce((a, b) => a + b.length, 0) || 1;
  let acc = 0;
  return pagesTxt.map((tx, i) => {
    const st = (dur * acc) / total;
    acc += tx.length;
    return { i, text: tx, start: st, end: (dur * acc) / total };
  });
}

/** 根据后台真实日志判断当前进行到第几步（0~4） */
function detectStep(log: string): number {
  if (log.includes("【配音字幕】完成")) return 4;
  if (log.includes("正在烧录字幕")) return 3;
  if (log.includes("配音时长") && log.includes("速率调整")) return 3;
  if (log.includes("配音完成")) return 2;
  if (log.includes("正在生成配音")) return 1;
  return 0;
}

function readAsDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });
}

export default function DubStudio({ servicePort }: Props) {
  const client = useMemo(() => createApi(servicePort), [servicePort]);
  const base = client.base;
  const api = useCallback((path: string, options?: RequestInit) => client.get(path, options), [client]);
  const post = useCallback((path: string, body: unknown) => client.post(path, body), [client]);

  /* ---------------- 基础数据 ---------------- */
  const [videos, setVideos] = useState<Video[]>([]);
  const [videoPath, setVideoPath] = useState("");
  const [metas, setMetas] = useState<Record<string, Meta>>({});
  const [voices, setVoices] = useState<Voice[]>([]);
  const [aiConfigured, setAiConfigured] = useState(false);
  const [videoDir, setVideoDir] = useState("");
  const [outputDir, setOutputDir] = useState("");

  /* ---------------- 文案 / 配音设置 ---------------- */
  const [tab, setTab] = useState<"script" | "voice">("script");
  const [description, setDescription] = useState("");
  const [text, setText] = useState("");
  const [voiceKey, setVoiceKey] = useState("xiaoxiao");
  const [speed, setSpeed] = useState(1);
  const [fontSize, setFontSize] = useState(32);
  const [dirty, setDirty] = useState(false);

  /* ---------------- 播放 ---------------- */
  const [playing, setPlaying] = useState(false);
  const [t, setT] = useState(0);
  const [vpSize, setVpSize] = useState({ w: 0, h: 0 });

  /* ---------------- 任务 / 弹窗 ---------------- */
  const [taskRunning, setTaskRunning] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [stage, setStage] = useState({ text: "正在初始化…", busy: true });
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [result, setResult] = useState<ResultInfo | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalPhase, setModalPhase] = useState<"gen" | "done">("gen");
  const [gen, setGen] = useState({ step: 0, pct: 5, running: false, error: "", sub: "" });
  const [genLogs, setGenLogs] = useState<GenLog[]>([]);
  const [doneLogOpen, setDoneLogOpen] = useState(false);
  const [cfgOpen, setCfgOpen] = useState(false);
  const [toast, setToast] = useState({ show: false, text: "" });
  const [dragOver, setDragOver] = useState(false);

  /* ---------------- 试听 ---------------- */
  const [audState, setAudState] = useState<"idle" | "loading" | "playing">("idle");
  const [audPct, setAudPct] = useState(0);
  const [audDur, setAudDur] = useState(1.9);

  /* ---------------- refs ---------------- */
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const vpRef = useRef<HTMLDivElement | null>(null);
  const consoleRef = useRef<HTMLDivElement | null>(null);
  const descRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const videoPathRef = useRef("");
  const videosRef = useRef<Video[]>([]);
  const metasRef = useRef<Record<string, Meta>>({});
  const pagesRef = useRef<Page[]>([]);
  const tRef = useRef(0);
  const durRef = useRef(0);
  const playingRef = useRef(false);
  const videoOkRef = useRef(false);
  const taskRunningRef = useRef(false);
  const toastTimerRef = useRef(0);
  const probeQueueRef = useRef<string[]>([]);
  const probingRef = useRef<Set<string>>(new Set());
  const probeBusyRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audRafRef = useRef(0);
  const audDurRef = useRef(1.9);
  const progDragRef = useRef(false);
  const laneDragRef = useRef(false);

  videosRef.current = videos;

  const curVideo = videos.find((v) => v.path === videoPath) || null;
  const meta = videoPath ? metas[videoPath] : undefined;
  const dur = meta?.duration || 0;
  const hasVideo = Boolean(videoPath && curVideo);
  const curVoice = voices.find((v) => v.key === voiceKey) || voices[0] || null;

  const chars = useMemo(() => text.replace(/\s/g, "").length, [text]);
  const pages = useMemo(() => (dur > 0 ? paginate(text, fontSize, dur) : []), [text, fontSize, dur]);
  pagesRef.current = pages;
  durRef.current = dur;
  const maxChars = maxCharsFor(fontSize);

  const estSec = chars ? chars / (VOICE_RATE * speed) : 0;
  const over = Boolean(dur > 0 && chars > 0 && estSec > dur + 0.05);

  const fitInfo = useMemo(() => {
    if (!hasVideo || !dur || !chars) return { text: "—", sub: "按视频时长对齐", cls: "" };
    const r = estSec / dur;
    if (r > 1) return { text: "自动加速", sub: `×${r.toFixed(2)} 加速对齐`, cls: "warn" };
    if (r < 0.72) return { text: "尾段留白", sub: `填充 ${Math.round(r * 100)}%`, cls: "" };
    return { text: "自动对齐", sub: `填充 ${Math.round(r * 100)}%`, cls: "ok" };
  }, [hasVideo, dur, chars, estSec]);

  const done = Boolean(result && !dirty);
  const filmDone = done;
  const dubDone = done;
  const canGenerate = Boolean(hasVideo && meta && chars >= 4 && curVoice && !taskRunning && !aiBusy && !uploading);

  const frameSize = useMemo(() => {
    const ar = meta && meta.height ? meta.width / meta.height : 9 / 16;
    const maxW = Math.max(80, vpSize.w - 20);
    const maxH = Math.max(100, vpSize.h - 20);
    let w = maxH * ar;
    let h = maxH;
    if (w > maxW) {
      w = maxW;
      h = w / ar;
    }
    return { w: Math.round(w), h: Math.round(h) };
  }, [vpSize, meta]);

  const pct = dur > 0 ? clamp((t / dur) * 100, 0, 100) : 0;
  const frameCur = meta ? Math.round(t * meta.fps) : 0;
  const frameTotal = meta ? Math.round(meta.duration * meta.fps) : 0;
  const curPage = useMemo(() => {
    if (!pages.length) return null;
    return (
      pages.find((p) => t >= p.start && t < p.end) ||
      (t < pages[0].start ? pages[0] : pages[pages.length - 1])
    );
  }, [pages, t]);
  const subFontPx = frameSize.w > 0 ? (fontSize * frameSize.w) / 584 : fontSize;

  /* ---------------- 日志 / toast ---------------- */
  const pushLog = useCallback((line: string, cls?: string) => {
    const d = new Date();
    const time = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    setLogs((cur) => [...cur.slice(-59), { t: time, text: line, cls }]);
  }, []);
  const pushGenLog = useCallback((line: string, cls?: string) => {
    setGenLogs((cur) => [...cur.slice(-399), { text: line, cls }]);
  }, []);
  const notify = useCallback((msg: string) => {
    setToast({ show: true, text: msg });
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast((cur) => ({ ...cur, show: false })), 2500);
  }, []);
  const markDirty = useCallback(() => setDirty(true), []);

  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [logs]);

  /* ---------------- 视频信息探测（顺序队列） ---------------- */
  const runProbeQueue = useCallback(async () => {
    if (probeBusyRef.current) return;
    probeBusyRef.current = true;
    try {
      while (probeQueueRef.current.length) {
        const p = probeQueueRef.current.shift() as string;
        probingRef.current.delete(p);
        if (!p || metasRef.current[p]) continue;
        // 文件可能正被其他任务写入/占用：最多试 3 次
        let got: Meta | null = null;
        for (let attempt = 0; attempt < 3 && !got; attempt++) {
          try {
            const d = await api("/api/media/probe?path=" + encodeURIComponent(p));
            if (d.ok && d.meta) got = d.meta as Meta;
          } catch {
            /* 本次失败，稍后重试 */
          }
          if (!got && attempt < 2) await sleep(600 * (attempt + 1));
        }
        if (got) {
          metasRef.current[p] = got;
          setMetas((cur) => ({ ...cur, [p]: got as Meta }));
        }
      }
    } finally {
      probeBusyRef.current = false;
    }
  }, [api]);

  const enqueueProbes = useCallback(
    (paths: string[]) => {
      let added = false;
      for (const p of paths) {
        if (!p || metasRef.current[p] || probingRef.current.has(p)) continue;
        probingRef.current.add(p);
        probeQueueRef.current.push(p);
        added = true;
      }
      if (added) void runProbeQueue();
    },
    [runProbeQueue],
  );

  const refreshVideos = useCallback(
    async (selectPath?: string) => {
      const d = await api("/api/media/videos");
      if (!d.ok) throw new Error(d.err || "读取视频失败");
      const list: Video[] = d.videos || [];
      setVideos(list);
      const cur = videoPathRef.current;
      const want = selectPath || cur;
      const next = want && list.some((v) => v.path === want) ? want : (list.find((v) => !v.output) || list[0])?.path || "";
      if (next !== cur) {
        videoPathRef.current = next;
        setVideoPath(next);
      }
      const ordered = next ? [next, ...list.filter((v) => v.path !== next).map((v) => v.path)] : list.map((v) => v.path);
      enqueueProbes(ordered);
    },
    [api, enqueueProbes],
  );

  /* ---------------- 初始化 ---------------- */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [st, vd] = await Promise.all([api("/api/media/status"), api("/api/media/videos")]);
        if (!alive) return;
        const vs: Voice[] = (st.voices || []).map(parseVoice);
        setVoices(vs);
        setAiConfigured(Boolean(st.ai?.configured));
        setVideoDir(st.videoDir || "");
        setOutputDir(st.outputDir || "");
        setVoiceKey((cur) => (vs.some((v) => v.key === cur) ? cur : vs[0]?.key || cur));
        const list: Video[] = vd.videos || [];
        setVideos(list);
        const pick = list.find((v) => !v.output) || list[0];
        if (pick) {
          videoPathRef.current = pick.path;
          setVideoPath(pick.path);
        }
        enqueueProbes(pick ? [pick.path, ...list.filter((v) => v.path !== pick.path).map((v) => v.path)] : []);
        setStage({ text: list.length ? "已就绪，等待填写解说文案。" : "暂无视频，请上传一个视频文件。", busy: false });
        pushLog(list.length ? `已就绪 · 检测到 ${list.length} 个视频` : "暂无视频，请上传一个视频文件", "");
      } catch (e) {
        if (alive) setStage({ text: "初始化失败：" + (e as Error).message, busy: false });
      }
    })();
    return () => {
      alive = false;
    };
  }, [api, enqueueProbes, pushLog]);

  /* ---------------- 预览容器尺寸 ---------------- */
  useEffect(() => {
    const el = vpRef.current;
    if (!el) return;
    const sync = () => setVpSize({ w: el.clientWidth, h: el.clientHeight });
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  /* ---------------- 切换视频：回到开头并暂停 ---------------- */
  useEffect(() => {
    setPlaying(false);
    playingRef.current = false;
    videoOkRef.current = false;
    tRef.current = 0;
    setT(0);
    setDirty(true);
  }, [videoPath]);

  /* ---------------- 播放循环 ---------------- */
  useEffect(() => {
    playingRef.current = playing;
    if (!playing) return;
    let raf = 0;
    let last = 0;
    const tick = (now: number) => {
      if (!playingRef.current) return;
      const el = videoRef.current;
      const d = durRef.current;
      let nt: number;
      if (el && videoOkRef.current && !el.paused && !el.ended) {
        nt = el.currentTime;
      } else {
        const dt = last ? (now - last) / 1000 : 0;
        last = now;
        nt = tRef.current + dt;
        if (el && videoOkRef.current && !el.seeking) {
          try {
            el.currentTime = clamp(nt, 0, Math.max(0, d - 0.03));
          } catch {
            /* ignore */
          }
        }
      }
      if (d > 0 && nt >= d - 0.01) {
        nt = 0;
        if (el && videoOkRef.current) {
          try {
            el.currentTime = 0;
            void el.play().catch(() => {});
          } catch {
            /* ignore */
          }
        }
      }
      tRef.current = nt;
      setT(nt);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);

  const seekTo = useCallback((sec: number) => {
    const d = durRef.current;
    const nt = clamp(sec, 0, Math.max(0, d - 0.001));
    tRef.current = nt;
    setT(nt);
    const el = videoRef.current;
    if (el && videoOkRef.current) {
      try {
        el.currentTime = nt;
      } catch {
        /* ignore */
      }
    }
  }, []);

  const pausePlayback = useCallback(() => {
    try {
      videoRef.current?.pause();
    } catch {
      /* ignore */
    }
    playingRef.current = false;
    setPlaying(false);
  }, []);

  const togglePlay = useCallback(() => {
    if (!videoPathRef.current) {
      notify("请先选择视频");
      return;
    }
    if (playingRef.current) {
      pausePlayback();
      return;
    }
    const el = videoRef.current;
    if (el && videoOkRef.current) {
      if (el.ended || tRef.current >= durRef.current - 0.05) {
        try {
          el.currentTime = 0;
        } catch {
          /* ignore */
        }
        tRef.current = 0;
        setT(0);
      }
      void el.play().catch(() => {});
    }
    playingRef.current = true;
    setPlaying(true);
  }, [notify, pausePlayback]);

  const onVideoLoaded = () => {
    videoOkRef.current = true;
    const el = videoRef.current;
    if (!el) return;
    el.muted = true;
    try {
      el.currentTime = tRef.current;
    } catch {
      /* ignore */
    }
    if (playingRef.current) void el.play().catch(() => {});
  };

  const onVideoEnded = () => {
    const el = videoRef.current;
    tRef.current = 0;
    setT(0);
    if (el && playingRef.current) {
      try {
        el.currentTime = 0;
        void el.play().catch(() => {});
      } catch {
        /* ignore */
      }
    }
  };

  /* ---------------- 视频选择 / 上传 ---------------- */
  const selectVideo = (path: string, silent?: boolean) => {
    if (taskRunningRef.current) return;
    if (!path || path === videoPathRef.current) return;
    videoPathRef.current = path;
    setVideoPath(path);
    enqueueProbes([path]);
    if (silent) return;
    const v = videosRef.current.find((x) => x.path === path);
    if (v) {
      const m = metasRef.current[path];
      pushLog(
        `已选择视频：${v.name}${m ? ` · ${m.width}×${m.height} · ${m.duration.toFixed(2)} s` : ""}`,
        "acc",
      );
      setStage({ text: `已选择视频：${v.name}`, busy: false });
      notify(`已切换视频：${v.name}`);
    }
  };

  const uploadFiles = async (files: FileList | File[] | null) => {
    const list = Array.from(files || []).filter(
      (f) => /^video\//.test(f.type) || /\.(mp4|mov|mkv|webm|m4v|avi)$/i.test(f.name),
    );
    if (!list.length) {
      notify("请选择 MP4 / MOV / MKV / WEBM 视频文件");
      return;
    }
    setUploading(true);
    setStage({ text: `正在上传 ${list.length} 个视频…`, busy: true });
    let lastPath = "";
    try {
      for (const f of list) {
        pushLog(`正在上传：${f.name}（${fmtSize(f.size)}）`, "");
        const data = await readAsDataURL(f);
        const d = await post("/api/media/upload", { name: f.name, data });
        if (!d.ok) throw new Error(d.err || "上传失败");
        lastPath = d.path || "";
      }
      await refreshVideos(lastPath || undefined);
      pushLog(`已上传 ${list.length} 个视频到本机目录`, "ok");
      notify(`已上传 ${list.length} 个视频`);
      setStage({ text: `已上传 ${list.length} 个视频`, busy: false });
    } catch (e) {
      const msg = (e as Error).message || "上传失败";
      pushLog("上传失败：" + msg, "err");
      setStage({ text: "上传失败：" + msg, busy: false });
      notify("上传失败：" + msg);
    } finally {
      setUploading(false);
    }
  };

  const copyDir = () => {
    const p = videoDir;
    if (!p) {
      notify("视频目录还未读取到");
      return;
    }
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(p)
        .then(() => notify("已复制视频目录路径"))
        .catch(() => notify("复制失败，请手动选择路径"));
    } else notify("当前环境不支持自动复制");
  };

  /* ---------------- 音色 / 语速 / 字号 ---------------- */
  const stopAudition = useCallback(() => {
    cancelAnimationFrame(audRafRef.current);
    const a = audioRef.current;
    audioRef.current = null;
    if (a) {
      try {
        a.pause();
      } catch {
        /* ignore */
      }
      a.onplaying = null;
      a.onended = null;
      a.onerror = null;
    }
    setAudState("idle");
    setAudPct(0);
  }, []);

  useEffect(() => stopAudition, [stopAudition]);

  const toggleAudition = () => {
    if (audState !== "idle") {
      stopAudition();
      return;
    }
    if (!curVoice) return;
    const vo = curVoice;
    setAudState("loading");
    setAudPct(0);
    pushLog(`试听音色：${vo.name}（${vo.sub}）`, "");
    const a = new Audio(base + "/api/media/audition?voice=" + encodeURIComponent(voiceKey));
    audioRef.current = a;
    let started = false;
    const tick = () => {
      if (audioRef.current !== a) return;
      const d = isFinite(a.duration) && a.duration > 0 ? a.duration : audDurRef.current;
      setAudPct(d > 0 ? Math.min(1, a.currentTime / d) : 0);
      if (a.paused || a.ended) return;
      audRafRef.current = requestAnimationFrame(tick);
    };
    a.preload = "auto";
    a.onloadedmetadata = () => {
      if (audioRef.current !== a) return;
      const d = isFinite(a.duration) && a.duration > 0 ? a.duration : 1.9;
      audDurRef.current = d;
      setAudDur(d);
    };
    a.onplaying = () => {
      if (audioRef.current !== a) return;
      started = true;
      setAudState("playing");
      cancelAnimationFrame(audRafRef.current);
      audRafRef.current = requestAnimationFrame(tick);
    };
    a.onended = () => {
      if (audioRef.current !== a) return;
      audioRef.current = null;
      setAudState("idle");
      setAudPct(0);
    };
    a.onerror = () => {
      if (audioRef.current !== a) return;
      audioRef.current = null;
      setAudState("idle");
      setAudPct(0);
      pushLog(`试听生成失败（${vo.name}）`, "warn");
      notify("试听生成失败：请检查网络或 Voicebox 是否在运行");
    };
    void a.play().catch(() => {
      /* 加载失败由 onerror 处理 */
    });
    window.setTimeout(() => {
      if (audioRef.current === a && !started) {
        stopAudition();
        notify("试听生成超时，请稍后重试");
      }
    }, 30000);
  };

  const chooseVoice = (key: string) => {
    if (key === voiceKey || taskRunningRef.current) return;
    stopAudition();
    setVoiceKey(key);
    markDirty();
    const vo = voices.find((v) => v.key === key);
    if (vo) {
      pushLog(`已切换音色：${vo.name}（${vo.sub}）${chars ? " · " + fitInfo.text : ""}`, "acc");
      notify(`音色已切换为：${vo.name}（${vo.sub}）`);
    }
  };

  const chooseSpeed = (v: number) => {
    if (v === speed || taskRunningRef.current) return;
    setSpeed(v);
    markDirty();
    const nextEst = chars ? chars / (VOICE_RATE * v) : 0;
    const r = dur > 0 ? nextEst / dur : 0;
    pushLog(
      `已切换语速：${speedLabel(v)} · ${v.toFixed(1)}×${chars && dur ? ` · 约 ${nextEst.toFixed(1)} s` : ""}${r > 1 ? "（偏长，自动加速）" : ""}`,
      "",
    );
    notify(`语速已切换为：${speedLabel(v)} ${v.toFixed(1)}×`);
  };

  /* ---------------- AI 文案 ---------------- */
  const runAI = async () => {
    const desc = description.trim();
    if (aiBusy) return;
    if (!aiConfigured) {
      notify("未配置 DeepSeek key，可直接粘贴文案");
      return;
    }
    if (desc.length < 8) {
      notify("先用一两句话描述视频内容（不少于 8 个字）");
      descRef.current?.focus();
      return;
    }
    setAiBusy(true);
    setTab("script");
    setStage({ text: "正在生成解说文案…", busy: true });
    pushLog("正在根据内容描述生成解说文案…", "acc");
    try {
      const d = await post("/api/media/script", { description: desc, video: videoPathRef.current });
      if (!d.ok) throw new Error(d.err || "生成失败");
      const next = String(d.text || "");
      setText(next);
      markDirty();
      const n = next.replace(/\s/g, "").length;
      pushLog(`AI 文案已生成 · ${n} 字`, "ok");
      setStage({ text: "文案已生成，可直接修改或生成视频。", busy: false });
      notify("已生成解说文案");
    } catch (e) {
      const msg = (e as Error).message || "生成失败";
      pushLog("生成文案失败：" + msg, "err");
      setStage({ text: "生成文案失败：" + msg, busy: false });
      notify("生成文案失败：" + msg);
    } finally {
      setAiBusy(false);
    }
  };

  const fillSampleDesc = () => {
    setDescription(SAMPLE_DESC);
    descRef.current?.focus();
    notify("已填入示例描述");
  };
  const fillSampleScript = () => {
    if (taskRunningRef.current) return;
    setText(SAMPLE_SCRIPT);
    markDirty();
    notify(`已填入示例文案（${SAMPLE_SCRIPT.replace(/\s/g, "").length} 字）`);
    pushLog(`已填入示例文案 · ${SAMPLE_SCRIPT.replace(/\s/g, "").length} 字`, "");
  };
  const clearScript = () => {
    if (taskRunningRef.current) return;
    if (!text) {
      notify("文案已经是空的");
      return;
    }
    setText("");
    markDirty();
    pausePlayback();
    seekTo(0);
    notify("已清空解说文案");
    pushLog("已清空解说文案", "");
    setStage({ text: "已清空文案，等待填写。", busy: false });
  };

  /* ---------------- 生成 ---------------- */
  const getTask = useCallback(async (): Promise<TaskInfo> => {
    const raw = await api("/api/task");
    return {
      id: Number(raw.id) || 0,
      running: Boolean(raw.running),
      done: Boolean(raw.done),
      error: String(raw.error || ""),
      output: String(raw.output || ""),
      phase: String(raw.phase || ""),
      log: String(raw.log || ""),
    };
  }, [api]);

  const startGenerate = async () => {
    if (taskRunningRef.current) return;
    const vPath = videoPathRef.current;
    const cur = videosRef.current.find((v) => v.path === vPath) || null;
    const m = metasRef.current[vPath];
    if (!vPath || !cur) {
      notify("请先选择视频");
      setStage({ text: "请先选择视频", busy: false });
      return;
    }
    if (!m) {
      notify("视频信息还在读取，请稍候");
      return;
    }
    if (chars < 4) {
      notify("先填写解说文案（至少 4 个字）");
      setTab("script");
      return;
    }
    if (aiBusy) {
      notify("AI 正在生成文案，请稍候");
      return;
    }
    if (uploading) {
      notify("视频上传中，请稍候");
      return;
    }
    if (!curVoice) {
      notify("没有可用音色");
      return;
    }
    const snap = {
      video: vPath,
      videoName: cur.name,
      w: m.width,
      h: m.height,
      dur: m.duration,
      voiceName: curVoice.full,
      speed,
      fontSize,
    };
    const fitSnap = fitInfo;
    const pageCount = pages.length;
    stopAudition();
    if (playingRef.current) pausePlayback();

    taskRunningRef.current = true;
    setTaskRunning(true);
    setDirty(false);
    setDoneLogOpen(false);
    setGenLogs([
      { text: `开始生成 · ${cur.name} · 音色 ${curVoice.full} · 语速 ${speed.toFixed(1)}×`, cls: "" },
    ]);
    setGen({
      step: 0,
      pct: 5,
      running: true,
      error: "",
      sub: `${cur.name} · ${m.width}×${m.height} · ${m.duration.toFixed(1)} s`,
    });
    setModalPhase("gen");
    setModalOpen(true);
    setStage({ text: "正在生成配音字幕视频…", busy: true });
    pushLog(`开始生成配音字幕视频 · ${cur.name} · ${pageCount} 条字幕 · ${curVoice.full}`, "acc");

    try {
      const previous = await getTask();
      const started = await post("/api/media/dub", {
        video: vPath,
        text: text.trim(),
        voice: voiceKey,
        fontSize,
        rate: SPEED_RATE[speed] || "+0%",
      });
      if (!started.ok) throw new Error(started.err || "任务启动失败");

      let lastLog = "";
      let finished: TaskInfo | null = null;
      const begin = Date.now();
      while (Date.now() - begin < 86400000) {
        await sleep(600);
        const task = await getTask();
        if (task.id === previous.id) continue;
        const rawLog = task.log || "";
        if (rawLog.length > lastLog.length && rawLog.startsWith(lastLog)) {
          const added = rawLog
            .slice(lastLog.length)
            .split("\n")
            .map((s) => s.trim())
            .filter(Boolean);
          lastLog = rawLog;
          added.forEach((line) => {
            const cls = line.startsWith("【") ? "acc" : "";
            pushLog(line, cls);
            pushGenLog(line, cls);
          });
        }
        if (!task.running) {
          finished = task;
          break;
        }
        const step = detectStep(rawLog);
        setGen((g) => {
          const nextStep = Math.max(g.step, step);
          return {
            ...g,
            step: nextStep,
            pct: Math.max(5, Math.round((nextStep / GEN_STEPS.length) * 100)),
            running: true,
            error: "",
          };
        });
        setStage({ text: `正在生成配音字幕视频 · ${GEN_STEPS[Math.max(0, step)]}…`, busy: true });
      }
      if (!finished) throw new Error("任务等待超时");
      if (finished.error) throw new Error(finished.error);
      if (!finished.done) throw new Error("任务未成功结束，请检查日志");

      const outPath = finished.output || "";
      const outName = outPath
        ? outPath.split(/[\\/]/).pop() || outPath
        : `${cur.name.replace(/\.[^.]+$/, "")}-配音字幕.mp4`;
      const res: ResultInfo = {
        ...snap,
        outPath,
        outName,
        fitText: fitSnap.text,
        fitSub: fitSnap.sub,
        pages: pageCount,
      };
      setResult(res);
      setGen((g) => ({ ...g, step: GEN_STEPS.length, pct: 100, running: false, error: "" }));
      setModalPhase("done");
      setModalOpen(true);
      setStage({ text: `已完成：${outName}`, busy: false });
      pushLog(`生成完成：${outName} · ${pageCount} 条字幕 · ${fitSnap.text}`, "ok");
      pushGenLog(`完成 · 输出 ${outName}`, "ok");
      notify("配音字幕视频已生成");
      try {
        await refreshVideos();
      } catch {
        /* 刷新列表失败不影响已生成结果 */
      }
    } catch (e) {
      const msg = (e as Error).message || "生成失败";
      setGen((g) => ({ ...g, running: false, error: msg }));
      setStage({ text: "生成失败：" + msg, busy: false });
      pushLog("生成失败：" + msg, "err");
      pushGenLog("失败：" + msg, "err");
      notify("生成失败：" + msg);
    } finally {
      taskRunningRef.current = false;
      setTaskRunning(false);
    }
  };

  const closeModal = () => {
    if (modalPhase === "gen" && gen.running) {
      // 任务仍在后台运行：只收起弹窗，完成后会自动弹出结果
      setModalOpen(false);
      notify("已收起弹窗，任务仍在后台运行");
      return;
    }
    setModalOpen(false);
  };

  const openDone = () => {
    if (!result) return;
    setModalPhase("done");
    setDoneLogOpen(false);
    setModalOpen(true);
  };

  /* ---------------- 键盘快捷键 ---------------- */
  const kbRef = useRef({ startGenerate, togglePlay, seekTo, closeModal, modalOpen, cfgOpen });
  kbRef.current = { startGenerate, togglePlay, seekTo, closeModal, modalOpen, cfgOpen };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const h = kbRef.current;
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName?.toLowerCase() || "";
      const typing = tag === "textarea" || tag === "input" || tag === "select" || Boolean(el?.isContentEditable);
      if (e.key === "Escape") {
        if (h.cfgOpen) {
          setCfgOpen(false);
          return;
        }
        if (h.modalOpen) h.closeModal();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        if (!taskRunningRef.current && !h.modalOpen) void h.startGenerate();
        return;
      }
      if (typing || h.modalOpen) return;
      if (e.key === " ") {
        e.preventDefault();
        h.togglePlay();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        h.seekTo(tRef.current - 1);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        h.seekTo(tRef.current + 1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  /* 阻止浏览器默认打开拖入的文件 */
  useEffect(() => {
    const prevent = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", prevent);
    window.addEventListener("drop", prevent);
    return () => {
      window.removeEventListener("dragover", prevent);
      window.removeEventListener("drop", prevent);
    };
  }, []);

  useEffect(
    () => () => {
      window.clearTimeout(toastTimerRef.current);
      cancelAnimationFrame(audRafRef.current);
      try {
        audioRef.current?.pause();
      } catch {
        /* ignore */
      }
    },
    [],
  );

  /* ---------------- 进度条 / 时间轴拖动 ---------------- */
  const progSeek = (clientX: number, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    seekTo(clamp((clientX - r.left) / r.width, 0, 1) * durRef.current);
  };
  const onProgDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!durRef.current) return;
    progDragRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    progSeek(e.clientX, e.currentTarget);
  };
  const onProgMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (progDragRef.current) progSeek(e.clientX, e.currentTarget);
  };
  const onProgUp = () => {
    progDragRef.current = false;
  };

  const onLanesDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!durRef.current) return;
    const bar = (e.target as HTMLElement).closest(".bar") as HTMLElement | null;
    if (bar) {
      const i = Number(bar.getAttribute("data-i"));
      const p = pagesRef.current[i];
      if (p) {
        if (playingRef.current) pausePlayback();
        seekTo(p.start + 0.02);
      }
      return;
    }
    laneDragRef.current = true;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width) seekTo(clamp((e.clientX - r.left) / r.width, 0, 1) * durRef.current);
  };
  const onLanesMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!laneDragRef.current) return;
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width) seekTo(clamp((e.clientX - r.left) / r.width, 0, 1) * durRef.current);
  };
  const onLanesUp = () => {
    laneDragRef.current = false;
  };

  /* ---------------- 时间轴刻度 ---------------- */
  const ticks = useMemo(() => {
    if (!(dur > 0)) return [] as { left: number; major: boolean; label: string }[];
    const step = [1, 2, 5, 10, 15, 20, 30, 60].find((s) => dur / s <= 8) || 60;
    const half = step / 2;
    const count = Math.ceil((dur + 1e-6) / half);
    const out: { left: number; major: boolean; label: string }[] = [];
    for (let i = 0; i <= count; i++) {
      const tt = i * half;
      const major = Math.abs(tt / step - Math.round(tt / step)) < 1e-6;
      out.push({
        left: (tt / dur) * 100,
        major,
        label: major ? `${Number.isInteger(tt) ? tt : tt.toFixed(1)}s` : "",
      });
    }
    return out;
  }, [dur]);

  /* ---------------- 派生文案 ---------------- */
  const stageMeta = stage.busy ? "运行中" : done ? "已完成" : "待命";
  const videoUrl = videoPath ? base + "/api/media/output?path=" + encodeURIComponent(videoPath) : "";
  const genStageText = gen.error
    ? gen.error
    : gen.running
      ? GEN_STEPS[Math.min(gen.step, GEN_STEPS.length - 1)] + "…"
      : gen.step >= GEN_STEPS.length
        ? "输出完成"
        : "准备中…";

  let aiHint = "描述不少于 8 个字即可生成";
  let aiHintCls = "";
  if (aiBusy) {
    aiHint = "正在生成，稍候…";
  } else if (!aiConfigured) {
    aiHint = "未配置 DeepSeek key，可手动粘贴文案";
  } else if (description.trim().length >= 8) {
    aiHint = "将按「开场 → 步骤演示 → 收尾」生成";
    aiHintCls = " ok";
  }
  const aiDisabled = aiBusy || taskRunning || !aiConfigured || description.trim().length < 8;

  let fitHint2 = "";
  let fitHint2Cls = "";
  if (chars && dur > 0) {
    if (fitInfo.cls === "warn") {
      fitHint2 = "偏长 · 生成时自动加速";
      fitHint2Cls = " warn";
    } else if (fitInfo.text === "尾段留白") {
      fitHint2 = `偏短 · 尾段留白 ${(dur - estSec).toFixed(1)} s`;
    } else {
      fitHint2 = `长度合适 · ${fitInfo.text}`;
      fitHint2Cls = " ok";
    }
  }

  let genHint: string;
  if (taskRunning) genHint = "正在生成，请稍候…";
  else if (!hasVideo) genHint = "请先选择视频";
  else if (chars < 4) genHint = "先填写解说文案（至少 4 个字）";
  else if (aiBusy) genHint = "AI 正在生成文案…";
  else if (!curVoice) genHint = "没有可用音色";
  else if (over) genHint = `文案偏长，生成时自动加速对齐 ${dur.toFixed(1)} s · 仅本机处理`;
  else genHint = `将按 ${fontSize} px 烧录 ${pages.length} 条字幕 · 仅本机处理`;

  const dlUrl = result?.outPath ? base + "/api/media/download?path=" + encodeURIComponent(result.outPath) : "";
  const subShown = pages.length > 0 && Boolean(curPage);
  const audActive = audState !== "idle";
  const audOn = Math.round(audPct * AUD_BARS.length);

  /* ================= 渲染 ================= */
  return (
    <div className="dub-studio">
      <div className="app">
        {/* ================= TOP BAR ================= */}
        <header className="topbar">
          <div className="brand">
            <div className="brand-mark">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="5" width="18" height="14" rx="3" />
                <path d="M7 11h5M7 15h3" />
                <path d="M15.5 10.2v3.6l3-1.8z" fill="currentColor" stroke="none" />
              </svg>
            </div>
            <div className="brand-text">
              <h1>视频配音</h1>
              <span>DUB &amp; SUBTITLE</span>
            </div>
          </div>
          <div className="topbar-divider" />

          <div className="proj-pick">
            <label htmlFor="dbVideoPick">当前视频</label>
            <div className="select">
              <select
                id="dbVideoPick"
                title="切换当前视频"
                value={videoPath}
                disabled={!videos.length || taskRunning}
                onChange={(e) => selectVideo(e.target.value)}
              >
                {videos.length ? (
                  videos.map((v) => (
                    <option key={v.path} value={v.path}>
                      {v.name}
                      {v.output ? "（成品）" : ""}
                    </option>
                  ))
                ) : (
                  <option value="">未选择视频</option>
                )}
              </select>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 9l6 6 6-6" />
              </svg>
            </div>
          </div>
          <div className="meta-chips">
            <span className="mchip">{meta ? `${meta.width} × ${meta.height}` : "—"}</span>
            <span className="mchip">{meta ? `${meta.fps.toFixed(1)} fps` : "—"}</span>
            <span className="mchip">{meta ? `${meta.duration.toFixed(2)} 秒` : "—"}</span>
          </div>
          <div className="topbar-spacer" />
          <div className="topbar-actions">
            <button className="btn ghost sm" onClick={() => setCfgOpen(true)} title="视频目录 / 成品目录 / AI key 配置说明">
              配置说明
            </button>
            <span className="saved">
              <i />
              本地工作区
            </span>
            <button className="btn primary" disabled={!canGenerate} onClick={() => void startGenerate()}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
              </svg>
              生成配音字幕视频
            </button>
          </div>
        </header>

        <div className="db-workspace">
          {/* ================= LEFT : video ================= */}
          <div className="col-left">
            <section className="panel video-panel">
              <div className="phead">
                <div className="group-title">
                  <span className="step">01</span>选择视频
                </div>
                <span className="pill-count">{videos.length}</span>
              </div>
              <p className="pnote">从已上传的视频中选择，或上传新视频。支持 MP4、MOV、MKV、WEBM。</p>
              <div className="vid-list">
                {videos.length ? (
                  videos.map((v) => {
                    const m = metas[v.path];
                    const on = v.path === videoPath;
                    return (
                      <div
                        className={"vid" + (on ? " is-on" : "")}
                        key={v.path}
                        onClick={() => selectVideo(v.path)}
                        title={v.name}
                      >
                        <div className="v-thumb">
                          <span className="v-ph">▶</span>
                        </div>
                        <div className="v-main">
                          <div className="v-name">
                            {v.name}
                            {v.output ? " · 成品" : ""}
                          </div>
                          <div className="v-meta">
                            {m ? `${m.width}×${m.height} · ${m.fps.toFixed(1)} fps` : "读取视频信息…"}
                          </div>
                          <div className="v-meta">
                            {m ? `${m.duration.toFixed(2)} s · ` : ""}
                            {fmtSize(v.size)}
                          </div>
                        </div>
                        <span className="v-check" />
                      </div>
                    );
                  })
                ) : (
                  <div className="vid-empty">
                    还没有视频
                    <br />
                    上传一个 MP4 / MOV / MKV / WEBM 开始
                  </div>
                )}
              </div>
              <div
                className={"upload" + (dragOver ? " over" : "")}
                role="button"
                tabIndex={0}
                onClick={() => !uploading && fileInputRef.current?.click()}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    if (!uploading) fileInputRef.current?.click();
                  }
                }}
                onDragEnter={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOver(false);
                  if (e.dataTransfer?.files?.length) void uploadFiles(e.dataTransfer.files);
                }}
              >
                <div className="up-ico">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 16V5m0 0L7.5 9.5M12 5l4.5 4.5" />
                    <path d="M4 16v2.5A2.5 2.5 0 0 0 6.5 21h11a2.5 2.5 0 0 0 2.5-2.5V16" />
                  </svg>
                </div>
                <div className="up-txt">
                  <b>{uploading ? "正在上传…" : "上传视频"}</b>
                  <small>点击选择，或把 MP4 / MOV / MKV / WEBM 拖到这里</small>
                </div>
              </div>
              <div className="dir-box">
                <div className="dir-head">
                  <span>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                    </svg>
                    视频目录
                  </span>
                  <button className="dir-copy" title="复制目录路径" onClick={copyDir}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <rect x="9" y="9" width="11" height="11" rx="2" />
                      <path d="M5 15V6a2 2 0 0 1 2-2h9" />
                    </svg>
                  </button>
                </div>
                <code title={videoDir}>{videoDir || "读取中…"}</code>
                <small>上传的视频和已有视频都在这里读取</small>
              </div>
            </section>

            <section className="panel console">
              <div className="console-head">
                <i className={stage.busy ? "busy" : ""} />
                <b title={stage.text}>{stage.text}</b>
                <em>{stageMeta}</em>
              </div>
              <div className="console-body" ref={consoleRef}>
                {logs.map((l, i) => (
                  <div key={i}>
                    <span className="t">{l.t}</span>
                    {l.cls ? <span className={l.cls}>{l.text}</span> : l.text}
                  </div>
                ))}
              </div>
            </section>
          </div>

          {/* ================= CENTER : preview + timeline ================= */}
          <div className="center">
            <section className="panel stage">
              <div className="stage-head">
                <div className="group-title">
                  <span className="step">02</span>画面预览
                </div>
                <div className="head-chips">
                  <span className="hchip">Aa {fontSize} px</span>
                  <span className="hchip acc">{curVoice ? `${curVoice.name} · ${curVoice.sub}` : "—"}</span>
                </div>
              </div>
              <div className="stage-vp" ref={vpRef}>
                <div className="frame" style={{ width: `${frameSize.w}px`, height: `${frameSize.h}px` }}>
                  {hasVideo ? (
                    <video
                      key={videoPath}
                      ref={videoRef}
                      className="base"
                      src={videoUrl}
                      muted
                      playsInline
                      preload="auto"
                      onLoadedMetadata={onVideoLoaded}
                      onEnded={onVideoEnded}
                      onError={() => {
                        videoOkRef.current = false;
                      }}
                    />
                  ) : (
                    <div className="frame-empty">
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <rect x="3" y="5" width="18" height="14" rx="3" />
                        <path d="M10 9.4v5.2l4.4-2.6z" />
                      </svg>
                      <span>
                        未选择视频
                        <br />
                        在左侧选择或上传一个视频
                      </span>
                    </div>
                  )}
                  <div className="fchip l">
                    帧 <b>{frameCur}</b> · <span>{fmtTime(t)}</span>
                  </div>
                  <div className="fchip r">{meta ? `${meta.width} × ${meta.height}` : "—"}</div>
                  <div className={"fsub" + (subShown ? " show" : "")}>
                    <span style={{ fontSize: `${subFontPx.toFixed(1)}px` }}>{curPage?.text || ""}</span>
                  </div>
                  <div className="fidx" hidden={!subShown}>
                    字幕 {curPage ? curPage.i + 1 : 0} / {pages.length}
                  </div>
                </div>
              </div>
              <div className="transport">
                <button className="play-btn" title="播放 / 暂停（空格）" onClick={togglePlay}>
                  {playing ? (
                    <svg viewBox="0 0 24 24" fill="currentColor">
                      <rect x="6" y="5" width="4.2" height="14" rx="1.2" />
                      <rect x="13.8" y="5" width="4.2" height="14" rx="1.2" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="currentColor">
                      <path d="M7 4.8v14.4L19 12z" />
                    </svg>
                  )}
                </button>
                <div className="time-code">
                  <b>{fmtTime(t)}</b> / <span>{fmtTime(dur)}</span>
                </div>
                <div
                  className="progress-wrap"
                  onPointerDown={onProgDown}
                  onPointerMove={onProgMove}
                  onPointerUp={onProgUp}
                  onPointerCancel={onProgUp}
                >
                  <div className="progress-track">
                    <div className="progress-fill" style={{ width: `${pct}%` }} />
                    <div className="progress-knob" style={{ left: `${pct}%` }} />
                  </div>
                </div>
                <span className="frame-pill">
                  帧 <b>{frameCur}</b> / <span>{frameTotal}</span>
                </span>
              </div>
              <div className="status-row">
                <span className={"st " + (hasVideo ? "ok" : "warn")}>
                  <i />
                  {hasVideo ? "视频 就绪" : "视频 未选择"}
                </span>
                <span className={"st" + (chars ? " accent" : "")}>
                  <i />
                  文案 {chars} 字
                </span>
                <span className={"st" + (pages.length ? " accent" : "")}>
                  <i />
                  字幕 {pages.length} 条
                </span>
                <span className={"st" + (dubDone ? " ok" : over ? " warn" : "")}>
                  <i />
                  {dubDone ? "配音 已生成" : over ? "配音 需加速对齐" : "配音 未生成"}
                </span>
                {filmDone && (
                  <button className="st ok linkish" title="查看成片信息与下载" onClick={openDone}>
                    <i />
                    成片 已生成
                  </button>
                )}
                <span className="sp" />
                <span className="loc">仅本机处理，不上传云端</span>
              </div>
            </section>

            <section className="panel timeline">
              <div className="tl-head">
                <div className="l">
                  <span className="tl-title">时间轴</span>
                  <span className="tl-meta">
                    {hasVideo
                      ? `${dur ? dur.toFixed(1) : "0.0"} s · ${meta ? meta.fps.toFixed(1) : "0.0"} fps · ${pages.length} 条字幕`
                      : "未选择视频"}
                  </span>
                </div>
                <div className="legend">
                  <span className="lg dub">
                    <i />
                    <b>配音</b>
                  </span>
                  <span className="lg sub">
                    <i />
                    <b>字幕</b>
                  </span>
                </div>
              </div>
              <div className="tl-body">
                <div className="tl-labels">
                  <div className="tl-label-sp" />
                  <div className="tl-label">配音</div>
                  <div className="tl-label">字幕</div>
                </div>
                <div
                  className="tl-lanes"
                  onPointerDown={onLanesDown}
                  onPointerMove={onLanesMove}
                  onPointerUp={onLanesUp}
                  onPointerCancel={onLanesUp}
                >
                  <div className="tl-ruler">
                    {ticks.map((tk, i) => (
                      <div key={i} className={"tick" + (tk.major ? " major" : "")} style={{ left: `${tk.left.toFixed(3)}%` }}>
                        {tk.major ? <span>{tk.label}</span> : null}
                      </div>
                    ))}
                  </div>
                  <div className="tl-lane">
                    {dur > 0 &&
                      pages.map((p, i) => (
                        <div
                          key={i}
                          className="bar bar-dub"
                          data-i={i}
                          style={{
                            left: `${(p.start / dur) * 100}%`,
                            width: `${((p.end - p.start) / dur) * 100}%`,
                          }}
                          title={`配音 ${i + 1} · ${fmtTime(p.start)} – ${fmtTime(p.end)}`}
                        />
                      ))}
                  </div>
                  <div className="tl-lane">
                    {dur > 0 &&
                      pages.map((p, i) => {
                        const wpct = ((p.end - p.start) / dur) * 100;
                        return (
                          <div
                            key={i}
                            className="bar bar-sub"
                            data-i={i}
                            style={{ left: `${(p.start / dur) * 100}%`, width: `${wpct}%` }}
                            title={p.text}
                          >
                            {wpct < 8 ? pad2(i + 1) : p.text}
                          </div>
                        );
                      })}
                  </div>
                  <div
                    className="tl-playhead"
                    style={{ left: `${pct}%`, display: hasVideo ? "block" : "none" }}
                  />
                  <div className="tl-hint" hidden={pages.length > 0 || !hasVideo}>
                    填写解说文案后，这里会按配音句子边界显示字幕分页
                  </div>
                </div>
              </div>
            </section>
          </div>

          {/* ================= RIGHT : script + voice settings ================= */}
          <aside className="panel settings">
            <div className="insp-head">
              <div className="group-title">
                <span className="step">03</span>解说与配音
              </div>
              <span className="pill-count">本地处理</span>
            </div>
            <div className="tabs">
              <button type="button" data-tab="script" className={tab === "script" ? "is-active" : ""} onClick={() => setTab("script")}>
                解说文案<em>{chars}</em>
              </button>
              <button type="button" data-tab="voice" className={tab === "voice" ? "is-active" : ""} onClick={() => setTab("voice")}>
                配音设置<em>{curVoice ? curVoice.name : "—"}</em>
              </button>
            </div>
            <div className="insp-body">
              {/* pane : script */}
              <div className={"pane" + (tab === "script" ? " is-active" : "")}>
                <div className="sc-field">
                  <div className="fl">
                    <label>AI 生成依据（视频内容描述）</label>
                    <button className="link" onClick={fillSampleDesc}>
                      填入示例描述
                    </button>
                  </div>
                  <textarea
                    ref={descRef}
                    value={description}
                    spellCheck={false}
                    disabled={taskRunning}
                    maxLength={4000}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder="例如：操作录屏，先打开技能列表选中周报教练，再把零散记录粘贴进去，AI 生成结构化周报，最后翻看成品。"
                  />
                  <div className="sc-foot">
                    <button
                      className={"btn soft sm" + (aiBusy ? " is-busy" : "")}
                      disabled={aiDisabled}
                      onClick={() => void runAI()}
                      title={
                        !aiConfigured
                          ? '未配置 DeepSeek key：在 config.json 里加 "deepseekApiKey": "sk-..." 后重启应用'
                          : "根据视频内容描述生成解说文案"
                      }
                    >
                      {aiBusy ? (
                        <svg className="spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                          <path d="M12 3a9 9 0 1 0 9 9" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
                          <path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
                        </svg>
                      )}
                      {aiBusy ? "生成中…" : "AI 生成文案"}
                    </button>
                    <span className={"hint" + aiHintCls} title={aiHint}>
                      {aiHint}
                    </span>
                  </div>
                </div>
                <div className="sc-field">
                  <div className="fl">
                    <label>解说文案（可手动粘贴 / 修改）</label>
                    <span className="fl-r">
                      <button className="link" disabled={taskRunning} onClick={fillSampleScript}>
                        填入示例
                      </button>
                      <button className="link" disabled={taskRunning} onClick={clearScript}>
                        清空
                      </button>
                    </span>
                  </div>
                  <textarea
                    value={text}
                    spellCheck={false}
                    disabled={taskRunning}
                    maxLength={4000}
                    onChange={(e) => {
                      setText(e.target.value);
                      markDirty();
                    }}
                    placeholder="粘贴解说词，画面做什么就说什么。"
                  />
                  <div className="sc-foot">
                    <span className="hint" title={chars ? `已输入 ${chars} 字 · ${pages.length} 条字幕 · 配音约 ${estSec.toFixed(1)} s` : ""}>
                      {chars ? `已输入 ${chars} 字 · ${pages.length} 条字幕 · 配音约 ${estSec.toFixed(1)} s` : "画面做什么，解说就说什么"}
                    </span>
                    <span className={"hint" + fitHint2Cls}>{fitHint2}</span>
                  </div>
                </div>
              </div>

              {/* pane : voice */}
              <div className={"pane" + (tab === "voice" ? " is-active" : "")}>
                <div className="fld">
                  <div className="fl">
                    <label>音色</label>
                    <span className="mono">{curVoice ? `${curVoice.name} · ${curVoice.sub}` : "加载中…"}</span>
                  </div>
                  <div className="voice-grid">
                    {voices.map((v) => (
                      <button
                        key={v.key}
                        type="button"
                        className={"voice" + (v.key === curVoice?.key ? " is-on" : "")}
                        disabled={taskRunning}
                        title={v.full}
                        onClick={() => chooseVoice(v.key)}
                      >
                        <span className="dot" />
                        <span className="vm">
                          <b>{v.name}</b>
                          <small>{v.sub}</small>
                        </span>
                      </button>
                    ))}
                    {!voices.length && <span className="hint">未读取到可用音色</span>}
                  </div>
                  <div className="audition">
                    <button
                      className={"aud-btn" + (audActive ? " is-play" : "")}
                      title="试听当前音色"
                      disabled={!curVoice || taskRunning}
                      onClick={toggleAudition}
                    >
                      {audActive ? (
                        <svg viewBox="0 0 24 24" fill="currentColor">
                          <rect x="6" y="6" width="12" height="12" rx="2" />
                        </svg>
                      ) : (
                        <svg viewBox="0 0 24 24" fill="currentColor">
                          <path d="M7 4.8v14.4L19 12z" />
                        </svg>
                      )}
                    </button>
                    <div className="aud-wave">
                      {AUD_BARS.map((h, i) => (
                        <i key={i} style={{ height: `${h}px` }} className={audState === "playing" && i < audOn ? "on" : ""} />
                      ))}
                    </div>
                    <span className="aud-time">
                      {audState === "loading" ? "生成中…" : audState === "playing" ? `${(audPct * audDur).toFixed(1)} / ${audDur.toFixed(1)}s` : "试听"}
                    </span>
                  </div>
                </div>

                <div className="fld">
                  <div className="fl">
                    <label>语速</label>
                    <span className="mono">
                      {speedLabel(speed)} · {speed.toFixed(1)}×
                    </span>
                  </div>
                  <div className="seg">
                    {SPEEDS.map((s) => (
                      <button
                        key={s.v}
                        type="button"
                        data-v={s.v}
                        className={speed === s.v ? "is-on" : ""}
                        disabled={taskRunning}
                        onClick={() => chooseSpeed(s.v)}
                      >
                        {s.name}
                        <em>{s.v.toFixed(1)}×</em>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="fld">
                  <div className="fl">
                    <label>字幕字号</label>
                    <span className="mono">{fontSize} px</span>
                  </div>
                  <input
                    className="range"
                    type="range"
                    min={24}
                    max={48}
                    step={2}
                    value={fontSize}
                    disabled={taskRunning}
                    aria-label="字幕字号"
                    style={{ "--p": `${((fontSize - 24) / (48 - 24)) * 100}%` } as CSSProperties}
                    onChange={(e) => {
                      setFontSize(Number(e.target.value));
                      markDirty();
                    }}
                    onPointerUp={() =>
                      pushLog(
                        `字幕字号已调整为 ${fontSize} px · 每页 ≤ ${maxCharsFor(fontSize)} 字 · 共 ${paginate(text, fontSize, dur).length} 条`,
                        "",
                      )
                    }
                  />
                  <div className="ticks">
                    <span>24</span>
                    <span>28</span>
                    <span>32</span>
                    <span>36</span>
                    <span>40</span>
                    <span>44</span>
                    <span>48</span>
                  </div>
                </div>

                <div className="note">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="9" />
                    <path d="M12 11v5M12 7.6v.2" />
                  </svg>
                  <div>
                    <b>字幕</b>按配音句子边界自动分页，烧录在画面底部；<b>配音时长</b>会自动对齐视频时长，文案偏长时按比例加速。
                  </div>
                </div>

                <div className="est">
                  <div className={"est-box" + (fitInfo.cls === "warn" ? " warn" : fitInfo.cls === "ok" ? " ok" : "")}>
                    <span>预计配音</span>
                    <b>{estSec ? `${estSec.toFixed(1)} s` : "—"}</b>
                    <em>{chars && dur ? `视频 ${dur.toFixed(1)} s` : "等待文案"}</em>
                  </div>
                  <div className="est-box">
                    <span>字幕分页</span>
                    <b>{pages.length} 条</b>
                    <em>每页 ≤ {maxChars} 字</em>
                  </div>
                  <div className={"est-box " + fitInfo.cls}>
                    <span>时长对齐</span>
                    <b>{fitInfo.text}</b>
                    <em>{fitInfo.sub}</em>
                  </div>
                </div>
              </div>
            </div>

            <div className="set-foot">
              <button className="btn primary w100" disabled={!canGenerate} onClick={() => void startGenerate()}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
                </svg>
                生成配音字幕视频
              </button>
              <p className="foot-hint">{genHint}</p>
            </div>
          </aside>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/quicktime,video/x-matroska,video/webm,.mp4,.mov,.mkv,.webm,.m4v"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files && e.target.files.length) void uploadFiles(e.target.files);
          e.target.value = "";
        }}
      />

      {/* ================= GENERATE MODAL ================= */}
      <div
        className={"modal-backdrop" + (modalOpen ? " open" : "")}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) closeModal();
        }}
      >
        <div className="modal" role="dialog" aria-modal="true">
          {modalPhase === "gen" ? (
            <div>
              <div className="m-head">
                <div className={"m-ico " + (gen.error ? "err" : "spin")}>{gen.error ? "!" : null}</div>
                <div>
                  <h3>{gen.error ? "生成失败" : "正在生成配音字幕视频"}</h3>
                  <p>{gen.sub}</p>
                </div>
              </div>
              <div className="m-progress">
                <div className="m-progress-top">
                  <span className="m-stage" title={genStageText}>
                    {genStageText}
                  </span>
                  <span className="m-pct">
                    <span>{gen.pct}</span>
                    <small>%</small>
                  </span>
                </div>
                <div className="m-bar">
                  <i style={{ width: `${gen.pct}%` }} />
                </div>
              </div>
              <div className="m-steps">
                {GEN_STEPS.map((name, i) => {
                  const isDone = i < gen.step;
                  const isRun = gen.running && i === gen.step;
                  return (
                    <div key={name} className={"m-step" + (isDone ? " is-done" : isRun ? " is-run" : "")}>
                      <i>
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M5 12l5 5 9-10" />
                        </svg>
                      </i>
                      {name}
                    </div>
                  );
                })}
              </div>
              <details className="m-log">
                <summary>
                  <span>生成日志</span>
                  <span>展开</span>
                </summary>
                <div className="log-body">
                  {genLogs.map((l, i) => (
                    <div key={i} className={l.cls}>
                      {l.text}
                    </div>
                  ))}
                </div>
              </details>
              <div className="m-actions">
                <button className="btn ghost grow" onClick={closeModal}>
                  {gen.running ? "收起（后台继续运行）" : "关闭"}
                </button>
              </div>
            </div>
          ) : (
            <div>
              <div className="m-head">
                <div className="m-ico ok">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M5 12.5l4.5 4.5L19 7.5" />
                  </svg>
                </div>
                <div>
                  <h3>配音字幕视频已生成</h3>
                  <p>
                    {result
                      ? `${result.outName} · ${result.w}×${result.h} · ${result.dur.toFixed(1)}s`
                      : "—"}
                  </p>
                </div>
              </div>
              <div className="m-info">
                {result ? (
                  <>
                    <div className="wide">
                      <span>输出文件</span>
                      <b title={result.outName}>{result.outName}</b>
                    </div>
                    <div>
                      <span>分辨率</span>
                      <b>
                        {result.w} × {result.h}
                      </b>
                    </div>
                    <div>
                      <span>视频时长</span>
                      <b>{result.dur.toFixed(2)} s</b>
                    </div>
                    <div>
                      <span>字幕字号</span>
                      <b>{result.fontSize} px</b>
                    </div>
                    <div>
                      <span>音色</span>
                      <b title={result.voiceName}>{result.voiceName}</b>
                    </div>
                    <div>
                      <span>语速</span>
                      <b>
                        {speedLabel(result.speed)} · {result.speed.toFixed(1)}×
                      </b>
                    </div>
                    <div>
                      <span>时长对齐</span>
                      <b title={`${result.fitText} · ${result.fitSub}`}>{result.fitText}</b>
                    </div>
                  </>
                ) : (
                  <div className="wide">
                    <span>输出文件</span>
                    <b>—</b>
                  </div>
                )}
              </div>
              <div className="m-actions">
                {dlUrl ? (
                  <a className="btn primary grow" href={dlUrl} download={result?.outName || ""}>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5" />
                      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
                    </svg>
                    下载视频
                  </a>
                ) : (
                  <button className="btn primary grow" disabled>
                    下载视频
                  </button>
                )}
                <button className="btn ghost" onClick={closeModal}>
                  返回调整
                </button>
              </div>
              <button className="m-foot-link" onClick={() => setDoneLogOpen((v) => !v)}>
                {doneLogOpen ? "收起生成日志" : "查看生成日志"}
              </button>
              {doneLogOpen && (
                <details className="m-log" open>
                  <summary>
                    <span>生成日志</span>
                    <span>点击收起</span>
                  </summary>
                  <div className="log-body">
                    {genLogs.map((l, i) => (
                      <div key={i} className={l.cls}>
                        {l.text}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ================= CONFIG MODAL ================= */}
      <div
        className={"modal-backdrop" + (cfgOpen ? " open" : "")}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setCfgOpen(false);
        }}
      >
        <div className="modal cfg-modal" role="dialog" aria-modal="true">
          <div className="m-head">
            <div>
              <h3>配置说明</h3>
              <p>视频目录 / 成品目录 / AI 文案 key</p>
            </div>
          </div>
          <div className="cfg-body">
            <h4>视频目录怎么改</h4>
            <p>
              工具默认读取项目下的 <code>user_data/videos</code>，成品输出到 <code>user_data/media-studio</code>。当前路径：
            </p>
            <pre>
              {`读取目录：${videoDir || "—"}\n成品目录：${outputDir || "—"}`}
            </pre>
            <p>
              要换目录，打开项目根目录的 <code>config.json</code>，把 <code>recordDir</code> 改成你的文件夹路径，例如：
            </p>
            <pre>{'{ "recordDir": "E:\\我的视频" }'}</pre>
            <p>改完需重启应用生效。留空则用默认目录。</p>
            <h4>AI 生成文案的 key 怎么配</h4>
            <p>
              文案生成走 DeepSeek。当前状态：
              <strong className={aiConfigured ? "ok" : "warn"}>{aiConfigured ? "已配置" : "未配置（可手动粘贴文案）"}</strong>
            </p>
            <p>
              在 <code>config.json</code> 里加一行：
            </p>
            <pre>{'{ "deepseekApiKey": "sk-你的key" }'}</pre>
            <p>key 只保存在本机、仅发给 DeepSeek，改完重启应用生效；也可用系统环境变量 <code>DEEPSEEK_API_KEY</code>，但 config.json 优先。</p>
          </div>
          <div className="m-actions">
            <button className="btn ghost grow" onClick={() => setCfgOpen(false)}>
              关闭
            </button>
          </div>
        </div>
      </div>

      <div className={"toast" + (toast.show ? " show" : "")}>
        <i />
        <span>{toast.text}</span>
      </div>
    </div>
  );
}
