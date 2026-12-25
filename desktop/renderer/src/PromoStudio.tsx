import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createApi } from "./apiClient";
import {
  BuildEditor, Check, EnterEditor, Field, Icon, PreviewCard, STAGE_LABELS,
  SceneEditor, ShotTabs, buildOf, clamp01, flowOf, motionOf, pad2, sceneIssues, sceneStats,
  type Asset, type ClipInfo, type FlowStage, type Job, type Scene, type SceneBuild, type SceneMotion, type Shot, type Spec,
} from "./promoFlow";
import "./promoStudio.css";

/* ============================================================
 * 素材成片 · SVG 矢量重构
 * 解析 SVG → 图层编排 → 舞台搭建 → 分层入场 → 逐层高亮 → 画面生成 → 配音成片
 * 只接受 SVG 源文件：第 1 步解析顶层 <g> 图层分组，后续步骤直接内联原始 SVG 片段做矢量动画
 * 每一步都可保存中间结果、透出全部可调参数，人工确认后才解锁下一步；舞台 / 入场 / 高亮合并在第 3 步「画面配置」一页完成
 * ============================================================ */

type Project = { id: string; name: string };
type TaskInfo = { id: number; running: boolean; phase: string; log: string; done: boolean; error: string };
type VoiceItem = { key: string; name: string; sub: string; engine: string };
type VoiceStatus = {
  voicebox: { available: boolean; port: number; profiles: VoiceItem[] };
  edge: { available: boolean; voices: VoiceItem[] };
  voices: VoiceItem[];
  ready: boolean;
};
type VoiceCacheStatus = {
  ok: boolean;
  engine: string;
  total: number;
  cached: number;
  pending: number;
  prefetch: { running: boolean; done: number; total: number; cached: number; generated: number; error: string };
};
type UiLogLine = { time: string; text: string; cls: string };
type LoadOpts = { resetDrafts?: boolean; jump?: boolean };

type Props = { servicePort: number };

const LS_KEY = "zerofocus-material-film-job";
const MAX_ASSETS = 24;
const MAX_DESCRIPTION = 4000;

const SUBTITLES = [
  { value: "classic", label: "底部居中 · 白字深色描边（推荐）" },
  { value: "warm", label: "底部居中 · 暖黄字幕" },
  { value: "top", label: "顶部 · 标题式字幕" },
];
const ASPECTS = [
  { value: "portrait", label: "9:16", long: "竖屏 9:16" },
  { value: "landscape", label: "16:9", long: "横屏 16:9" },
  { value: "square", label: "1:1", long: "方形 1:1" },
];
const RESOLUTIONS = [
  { value: "720p", label: "720P" },
  { value: "1080p", label: "1080P" },
  { value: "4k", label: "4K" },
];
const BITRATES = [
  { value: 4, label: "4 Mbps（体积小）" },
  { value: 8, label: "8 Mbps（推荐）" },
  { value: 12, label: "12 Mbps（高画质）" },
  { value: 16, label: "16 Mbps（超高清）" },
];
const STEPS = [
  { n: 1, title: "解析 SVG", sub: "上传 SVG · 解析图层" },
  { n: 2, title: "图层编排", sub: "顺序 · 名称 · 类型 · 色调" },
  { n: 3, title: "画面配置", sub: "舞台 · 入场 · 高亮" },
  { n: 4, title: "画面生成", sub: "静音渲染与预览" },
  { n: 5, title: "配音成片", sub: "语音合成 · 烧录字幕" },
];

/* ------------------------------ helpers ------------------------------ */

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function fmtMMSS(seconds: number) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return `${pad2(total / 60)}:${pad2(total % 60)}`;
}
function fmtClock(seconds: number) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(total / 60)}:${pad2(total % 60)}`;
}
function fmtTime(iso?: string) {
  if (!iso) return "—";
  const m = iso.match(/\d{1,2}:\d{2}/);
  return m ? m[0] : iso;
}
function fmtBytes(bytes?: number) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${n} B`;
}
function fmtNum(n?: number) {
  return (Number(n) || 0).toLocaleString("en-US");
}
function specDims(spec: Spec) {
  const base = spec.resolution === "4k" ? 2160 : spec.resolution === "720p" ? 720 : 1080;
  if (spec.aspect === "landscape") return { width: Math.round((base * 16) / 9), height: base };
  if (spec.aspect === "square") return { width: base, height: base };
  return { width: base, height: Math.round((base * 16) / 9) };
}
function aspectOf(spec: Spec) {
  return ASPECTS.find((a) => a.value === spec.aspect) || ASPECTS[0];
}
function photoClass(spec: Spec) {
  return spec.aspect === "landscape" ? " is-wide" : spec.aspect === "square" ? " is-square" : "";
}
function seekPoster(v: HTMLVideoElement) {
  // 画面开头的叠化淡入可能整帧接近黑色，加载后跳到前段取一帧做封面
  if (v.currentTime === 0 && Number.isFinite(v.duration) && v.duration > 1.5) {
    try { v.currentTime = Math.min(0.9, v.duration * 0.15); } catch { /* ignore */ }
  }
}
function logClass(line: string) {
  if (/^\[错误\]|失败|出错|超时/.test(line)) return "err";
  if (/完成|已生成|已保存|已就绪|已创建|已上传|已复制|已更新|已抓取|已切换|已移除|已确认|已解析/.test(line)) return "ok";
  if (/正在|DeepSeek|Remotion|开始|请求|合成|解析/.test(line)) return "ac";
  return "";
}
function nowClock() {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
/** 与后端 scene_duration 一致的单镜头时长估算（秒）：有口播时按每块口播字数（5.6 字/秒 + 换气与收尾），否则按图层数 */
function estimateDuration(scene: Scene): number {
  const blocks = Array.isArray(scene.blocks) ? scene.blocks : [];
  // 装饰层也可以手写口播（后端按讲解层处理），所以只要写了 say 就计入时长
  const sayOf = (b: { say?: string }) => String(b.say || "").trim();
  if (blocks.some((b) => sayOf(b))) {
    let cur = 0.5; // FIT_LEAD_SEC
    let spoke = 0;
    for (const b of blocks) {
      const t = sayOf(b);
      if (!t) continue;
      const n = t.replace(/\s/g, "").length;
      const sec = Math.max(1, Math.min(16, n / 5.6 + 0.45));
      cur += sec + 0.22; // FIT_GAP_SEC
      spoke++;
    }
    cur = cur - 0.22 + 1.0; // 最后一块后不再换气，留 1.0s 收尾
    return Math.round(Math.max(4, Math.min(120, cur)) * 100) / 100;
  }
  const n = Math.max(1, sceneStats(scene).blocks);
  return Math.round(Math.max(6, Math.min(26, 1.8 + n * 1.15)) * 100) / 100;
}
/** 页面（合并后）的步骤：1 解析 SVG / 2 图层编排 / 3 画面配置（舞台+入场+高亮）/ 4 画面生成 / 5 配音成片 */
const STAGE_LABEL: Record<string, string> = { ...STAGE_LABELS, visual: "画面配置" };
/** 合并页「画面配置」对应的三个后端阶段 */
const VISUAL_STAGES: FlowStage[] = ["build", "enter", "highlight"];
/** 确认某个后端阶段后应进入的页面步骤 */
function nextStepAfter(stage: FlowStage | "visual"): number {
  if (stage === "read") return 2;
  if (stage === "scene") return 3;
  return 4; // visual（或兼容旧流程的 build / enter / highlight）确认后进入「画面生成」
}

/* ------------------------------ 小输入框（失焦提交，避免受控数字输入被中途钳制） ------------------------------ */

function NumInput({ value, min, max, step, onCommit, disabled }: {
  value: number; min: number; max: number; step?: number; onCommit: (v: number) => void; disabled?: boolean;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => {
    setText(String(value));
  }, [value]);
  const commit = () => {
    const n = Number(text);
    if (!Number.isFinite(n)) {
      setText(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, n));
    setText(String(clamped));
    if (Math.abs(clamped - value) > 1e-9) onCommit(clamped);
  };
  return (
    <input
      className="mf-input mf-mono" type="number" inputMode="decimal" min={min} max={max} step={step ?? 1}
      value={text} disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") { e.preventDefault(); (e.target as HTMLInputElement).blur(); }
        if (e.key === "Escape") setText(String(value));
      }}
    />
  );
}

/* ============================================================ component ============================================================ */

export default function PromoStudio({ servicePort }: Props) {
  const client = useMemo(() => createApi(servicePort), [servicePort]);
  const base = client.base;
  const api = useCallback(<T = any,>(path: string) => client.get<T>(path), [client]);
  const post = useCallback(<T = any,>(path: string, body: unknown) => client.post<T>(path, body), [client]);

  const [projects, setProjects] = useState<Project[]>([]);
  const [job, setJob] = useState<Job | null>(null);
  const [step, setStep] = useState(1);
  const [showNew, setShowNew] = useState(false);
  const [newName, setNewName] = useState("");
  const [zoomPreview, setZoomPreview] = useState<{ src: string; title: string; kind: "image" | "video" } | null>(null);

  // 第 1 步：补充说明（自动保存）与素材区
  const [description, setDescription] = useState("");
  const [selectedAssetId, setSelectedAssetId] = useState("");
  const [dragOver, setDragOver] = useState(false);
  const [hintDraft, setHintDraft] = useState("");
  const [labelDraft, setLabelDraft] = useState("");
  const [rawOpen, setRawOpen] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 第 2~3 步：流程草稿（只在有未保存修改时非 null）与预览控制
  const [draft, setDraft] = useState<Shot[] | null>(null);
  const [activeShotId, setActiveShotId] = useState("");
  const [previewRatio, setPreviewRatio] = useState(1);
  const [previewNonce, setPreviewNonce] = useState(0);
  // 第 3 步「画面配置」单页三段的页内跳转锚点
  const buildRef = useRef<HTMLDivElement | null>(null);
  const enterRef = useRef<HTMLDivElement | null>(null);
  const hlRef = useRef<HTMLDivElement | null>(null);

  // 配音区
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus | null>(null);
  const [voiceCache, setVoiceCache] = useState<VoiceCacheStatus | null>(null);
  const [speed, setSpeed] = useState(1);
  const [consent, setConsent] = useState(true);

  // 任务与日志
  const [task, setTask] = useState<TaskInfo | null>(null);
  const taskRef = useRef<TaskInfo | null>(null);
  const consoleRef = useRef<HTMLDivElement | null>(null);
  const [uiLog, setUiLog] = useState<UiLogLine[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ kind: "idle" | "run" | "ok" | "err"; text: string }>({ kind: "idle", text: "就绪" });

  const working = busy || !!task?.running;

  const applyTask = useCallback((t: TaskInfo | null) => {
    taskRef.current = t;
    setTask(t);
  }, []);

  const pushUiLog = useCallback((text: string, cls = "") => {
    setUiLog((prev) => [...prev.slice(-60), { time: nowClock(), text, cls }]);
  }, []);

  /* ------------------------------ derived ------------------------------ */

  const flow = useMemo(() => (job ? flowOf(job) : null), [job]);
  const selectedAsset = useMemo(
    () => job?.assets.find((a) => a.id === selectedAssetId) || null,
    [job, selectedAssetId],
  );
  const imageAssets = useMemo(() => (job ? job.assets.filter((a) => a.kind === "image") : []), [job]);
  const rows: Shot[] = job ? draft ?? job.design.shots : [];
  const sceneShots = useMemo(() => rows.filter((s) => !!s.scene), [rows]);
  const savedSceneShots = useMemo(() => (job ? job.design.shots.filter((s) => !!s.scene) : []), [job]);
  const activeId = sceneShots.some((s) => s.id === activeShotId) ? activeShotId : sceneShots[0]?.id || "";
  const activeShot = sceneShots.find((s) => s.id === activeId) || null;
  const savedActive = job ? job.design.shots.find((s) => s.id === activeId) || null : null;
  const dirty = !!job && description.trim() !== (job.description || "").trim();
  const fileBase = ((job?.projectName || job?.title || "素材成片").trim() || "素材成片").replace(/[\\/:*?"<>|]/g, "_");

  const assetUrl = useCallback(
    (assetId: string) => `${base}/api/promo/asset?job=${encodeURIComponent(job?.id || "")}&asset=${encodeURIComponent(assetId)}`,
    [base, job?.id],
  );
  const outUrl = useCallback((kind: "base" | "final" | "voice", stamp?: string) => {
    const v = stamp ? `&v=${encodeURIComponent(stamp)}` : "";
    return `${base}/api/promo/output?job=${encodeURIComponent(job?.id || "")}&kind=${kind}${v}`;
  }, [base, job?.id]);
  const clipUrl = useCallback((shotId: string, mode: "silent" | "preview", stamp?: string) => {
    const v = stamp ? `&v=${encodeURIComponent(stamp)}` : "";
    return `${base}/api/promo/output?job=${encodeURIComponent(job?.id || "")}&kind=clip&shot=${encodeURIComponent(shotId)}&mode=${mode}${v}`;
  }, [base, job?.id]);
  const subtitleUrl = useCallback(
    () => `${base}/api/promo/subtitle?job=${encodeURIComponent(job?.id || "")}`,
    [base, job?.id],
  );

  /* ------------------------------ download ------------------------------ */

  /** 下载成片/字幕/配音：桌面端走主进程「另存为」通道，浏览器调试时退化为 blob 下载 */
  const downloadOutput = useCallback(async (url: string, filename: string) => {
    const desktop = window.zeroFocusDesktop;
    if (desktop?.saveUrl) {
      setStatus({ kind: "run", text: `正在保存 ${filename}…` });
      try {
        const r = await desktop.saveUrl(url, filename);
        if (r.canceled) setStatus({ kind: "idle", text: "已取消保存" });
        else if (r.ok) setStatus({ kind: "ok", text: `已保存到 ${r.path}` });
        else setStatus({ kind: "err", text: r.err || "保存失败" });
      } catch (e) {
        setStatus({ kind: "err", text: `保存失败：${errText(e)}` });
      }
      return;
    }
    setStatus({ kind: "run", text: `正在下载 ${filename}…` });
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const href = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = href;
      a.download = filename;
      a.rel = "noopener";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 4000);
      setStatus({ kind: "ok", text: `已开始下载 ${filename}` });
    } catch (e) {
      setStatus({ kind: "err", text: `下载失败：${errText(e)}` });
    }
  }, []);

  /* ------------------------------ load / save ------------------------------ */

  /** 当前任务应落到哪一页：1 解析 SVG / 2 图层编排 / 3 画面配置 / 4 画面生成 / 5 配音成片 */
  const pickStep = (j: Job): number => {
    if (j.final?.ready) return 5;
    if (j.base?.ready) return 4;
    const f = flowOf(j);
    if (!f.read.confirmedAt) return 1;
    if (!f.scene.confirmedAt) return 2;
    if (!VISUAL_STAGES.every((s) => !!f[s].confirmedAt)) return 3;
    return 4;
  };

  const loadJob = useCallback(async (id: string, opts?: LoadOpts) => {
    const j = await api<Job>("/api/promo/job?id=" + encodeURIComponent(id));
    setJob(j);
    window.localStorage.setItem(LS_KEY, j.id);
    if (opts?.resetDrafts !== false) {
      setDescription(j.description || "");
      setSpeed(Number(j.voice?.speed) || 1);
    }
    setSelectedAssetId((prev) => (prev && j.assets.some((a) => a.id === prev) ? prev : j.assets[0]?.id || ""));
    if (opts?.jump !== false) {
      setStep(pickStep(j));
    }
    return j;
  }, [api]);

  const persistDraft = useCallback(async (): Promise<Job | null> => {
    if (!job) return null;
    const d = await post<{ ok: boolean; err?: string; job?: Job }>("/api/promo/save", { id: job.id, description });
    if (!d.ok || !d.job) throw new Error(d.err || "保存失败");
    setJob(d.job);
    return d.job;
  }, [job, description, post]);

  const action = useCallback(async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      const text = errText(e);
      setStatus({ kind: "err", text });
      const log = taskRef.current?.log || "";
      if (!log.includes(text)) pushUiLog("[错误] " + text, "err");
    } finally {
      setBusy(false);
    }
  }, [busy, pushUiLog]);

  /* ------------------------------ task runners ------------------------------ */

  const waitForNewTask = useCallback(async (prevId: number, label: string, doneText: string, onTick?: () => void) => {
    setStatus({ kind: "run", text: label });
    const begin = Date.now();
    let sawNew = false;
    while (Date.now() - begin < 3600000) {
      await sleep(850);
      const t = await api<TaskInfo>("/api/task");
      applyTask(t);
      if (t.id !== prevId) sawNew = true;
      if (t.running) {
        setStatus({ kind: "run", text: t.phase || label });
        if (onTick) onTick();
        continue;
      }
      if (!sawNew) {
        if (Date.now() - begin > 20000) throw new Error("任务启动超时，请重试");
        continue;
      }
      if (t.error) throw new Error(t.error);
      if (!t.done) throw new Error("任务未成功结束，请查看任务日志");
      setStatus({ kind: "ok", text: doneText });
      pushUiLog(doneText, "ok");
      return;
    }
    throw new Error("任务等待超时，请查看任务日志");
  }, [api, applyTask, pushUiLog]);

  const runTask = useCallback(async (path: string, body: unknown, label: string, doneText: string) => {
    const prev = await api<TaskInfo>("/api/task");
    if (prev.running) throw new Error("已有任务正在运行，请稍候");
    setUiLog([]);
    pushUiLog(label, "ac");
    const started = await post<{ ok: boolean; err?: string }>(path, body);
    if (!started.ok) throw new Error(started.err || "任务启动失败");
    applyTask({ ...prev, running: true, phase: "准备中", log: "", done: false, error: "" });
    // 渲染是逐镜头完成的：跑的过程中定期拉一次项目，镜头的「已就绪」状态与预览秒出
    const jid = (body as { id?: string } | null)?.id || "";
    let lastPull = 0;
    const onTick = jid ? () => {
      const now = Date.now();
      if (now - lastPull < 1700) return;
      lastPull = now;
      void api<Job>("/api/promo/job?id=" + encodeURIComponent(jid))
        .then((j) => setJob(j))
        .catch(() => undefined);
    } : undefined;
    await waitForNewTask(prev.id, label, doneText, onTick);
  }, [api, post, applyTask, pushUiLog, waitForNewTask]);

  /* ------------------------------ lifecycle effects ------------------------------ */

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [p, vs, ts] = await Promise.all([
          api<{ ok: boolean; projects: Project[]; err?: string }>("/api/promo/projects"),
          api<VoiceStatus>("/api/promo/voice/status"),
          api<TaskInfo>("/api/task"),
        ]);
        if (!alive) return;
        const list = p.projects || [];
        setProjects(list);
        setVoiceStatus(vs);
        applyTask(ts);

        const old = window.localStorage.getItem(LS_KEY);
        const chosen = list.find((item) => item.id === old) || list[0];
        if (chosen) {
          await loadJob(chosen.id);
        } else {
          setStatus({ kind: "idle", text: "暂无项目，请先新建项目" });
        }

        // 返回页面时后台任务仍在运行：继续跟随直到结束，再刷新项目
        if (ts.running) {
          setStatus({ kind: "run", text: ts.phase || "任务进行中" });
          let t = ts;
          while (alive && t.running) {
            await sleep(1000);
            t = await api<TaskInfo>("/api/task");
            if (!alive) return;
            applyTask(t);
            if (t.running) setStatus({ kind: "run", text: t.phase || "任务进行中" });
          }
          if (!alive) return;
          setStatus(t.error ? { kind: "err", text: t.error } : { kind: "ok", text: "任务已完成" });
          const jid = window.localStorage.getItem(LS_KEY);
          if (jid) await loadJob(jid);
        }
      } catch (e) {
        if (alive) setStatus({ kind: "err", text: "初始化失败：" + errText(e) });
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, loadJob]);

  // 放大预览：Esc 或点击背景都能缩回
  useEffect(() => {
    if (!zoomPreview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setZoomPreview(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomPreview]);

  // 切换步骤 / 切换项目时丢弃未保存的流程草稿
  useEffect(() => {
    setDraft(null);
  }, [step, job?.id]);

  // 任务控制台在第 4/5 步画面下方：日志更新时自动滚到最新一行
  useEffect(() => {
    const el = consoleRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [task?.log, uiLog.length, step]);

  // 开始渲染时把控制台滚进视野（控制台在面板底部，屏幕矮时可能在首屏之外）
  const taskRunning = !!task?.running;
  useEffect(() => {
    if (taskRunning && (step === 4 || step === 5)) {
      consoleRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [taskRunning, step]);

  // 音色列表跟随本机 Voicebox 状态刷新：进入配音步骤、窗口重新聚焦时立刻拉取；
  // Voicebox 还没连上时每 4 秒轻量轮询一次，用户中途打开 Voicebox 后其音色档案会自动出现
  useEffect(() => {
    let alive = true;
    const pull = async () => {
      try {
        const vs = await api<VoiceStatus>("/api/promo/voice/status");
        if (alive) setVoiceStatus(vs);
      } catch {
        /* 拉取失败时保留原列表，不打断操作 */
      }
    };
    const onFocus = () => {
      if (document.visibilityState === "hidden") return;
      void pull();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    const linked = !!voiceStatus?.voicebox?.available;
    if (step === 5) void pull();
    const timer = step === 5 && !linked ? window.setInterval(() => void pull(), 4000) : 0;
    return () => {
      alive = false;
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      if (timer) window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, step, voiceStatus?.voicebox?.available]);

  // 补充说明：停顿 1 秒后自动保存
  useEffect(() => {
    if (!job || busy || task?.running) return;
    if (!dirty) return;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          await persistDraft();
          setStatus({ kind: "ok", text: "补充说明已自动保存" });
        } catch (e) {
          const text = errText(e);
          setStatus({ kind: "err", text });
          if (!(taskRef.current?.log || "").includes(text)) pushUiLog("[错误] " + text, "err");
        }
      })();
    }, 1000);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [description, job, busy, task?.running, dirty]);

  // 切换选中素材时同步素材信息草稿
  const assetKey = selectedAsset?.id || "";
  const assetHint = selectedAsset?.hint || "";
  const assetLabel = selectedAsset?.label || "";
  useEffect(() => {
    setHintDraft(assetHint);
    setLabelDraft(assetLabel);
  }, [assetKey, assetHint, assetLabel, job?.id]);

  /* ------------------------------ project actions ------------------------------ */

  const createProject = () => action(async () => {
    const name = newName.trim();
    if (!name) throw new Error("请输入项目名称");
    const d = await post<{ ok: boolean; err?: string; job?: Job }>("/api/promo/create", { name });
    if (!d.ok || !d.job) throw new Error(d.err || "创建失败");
    setNewName("");
    setShowNew(false);
    setDraft(null);
    await loadJob(d.job.id);
    setProjects((prev) => [{ id: d.job!.id, name: d.job!.projectName }, ...prev.filter((p) => p.id !== d.job!.id)]);
    setUiLog([{ time: nowClock(), text: `项目「${d.job.projectName}」已创建，请上传 SVG 源文件并解析`, cls: "ok" }]);
    setStatus({ kind: "ok", text: "项目已创建" });
  });

  const switchProject = (id: string) => action(async () => {
    if (!job || !id || id === job.id) return;
    if (dirty) {
      try { await persistDraft(); } catch { /* 自动保存失败不阻塞切换 */ }
    }
    setDraft(null);
    await loadJob(id);
    setUiLog([{ time: nowClock(), text: "已切换项目", cls: "ac" }]);
    setStatus({ kind: "ok", text: "已切换项目" });
  });

  const saveDraftNow = () => action(async () => {
    if (!job) return;
    await persistDraft();
    pushUiLog("补充说明已保存", "ok");
    setStatus({ kind: "ok", text: "已保存" });
  });

  /* ------------------------------ asset actions ------------------------------ */

  const uploadFiles = (files: FileList | File[]) => action(async () => {
    if (!job) return;
    const picked = Array.from(files);
    if (!picked.length) return;
    const isSvg = (f: File) => /\.svg$/i.test(f.name) || f.type === "image/svg+xml";
    const list = picked.filter(isSvg);
    const rejected = picked.filter((f) => !isSvg(f));
    if (!list.length) {
      throw new Error(`素材成片只接受 SVG 源文件（.svg）；已忽略：${rejected.slice(0, 3).map((f) => f.name).join("、")}${rejected.length > 3 ? " 等" : ""}`);
    }
    const jobId = job.id;
    setStatus({ kind: "run", text: `正在上传 ${list.length} 个 SVG…` });
    let uploaded = 0;
    try {
      for (const file of list) {
        const d = await client.request<{ ok: boolean; err?: string; asset?: Asset }>(
          "/api/promo/upload?job=" + encodeURIComponent(jobId) + "&name=" + encodeURIComponent(file.name),
          { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file },
        );
        if (!d.ok || !d.asset) throw new Error(d.err || `上传失败：${file.name}`);
        uploaded++;
        const asset = d.asset;
        setJob((cur) => (cur ? { ...cur, assets: [...cur.assets, asset] } : cur));
        setSelectedAssetId((prev) => prev || asset.id);
      }
      await loadJob(jobId, { resetDrafts: false, jump: false });
      pushUiLog(
        `已上传 ${uploaded} 个 SVG${uploaded ? "，新增素材需要重新解析" : ""}` +
        (rejected.length ? `；已忽略非 SVG 文件 ${rejected.length} 个（${rejected.slice(0, 3).map((f) => f.name).join("、")}${rejected.length > 3 ? " 等" : ""}）` : ""),
        rejected.length ? "ac" : "ok",
      );
      setStatus({ kind: "ok", text: `已上传 ${uploaded} 个 SVG${rejected.length ? `，忽略 ${rejected.length} 个非 SVG 文件` : ""}` });
    } catch (e) {
      if (uploaded) {
        await loadJob(jobId, { resetDrafts: false, jump: false }).catch(() => undefined);
        pushUiLog(`已上传 ${uploaded} 个 SVG 后中断`, "ac");
      }
      throw e;
    }
  });

  const saveAssetMeta = (asset: Asset) => action(async () => {
    if (!job) return;
    const d = await post<{ ok: boolean; err?: string; asset?: Asset }>("/api/promo/asset/update", {
      id: job.id, asset: asset.id, hint: hintDraft.trim(), label: labelDraft.trim(),
    });
    if (!d.ok || !d.asset) throw new Error(d.err || "保存失败");
    const updated = d.asset;
    setJob((cur) => (cur ? { ...cur, assets: cur.assets.map((a) => (a.id === updated.id ? updated : a)) } : cur));
    pushUiLog(`已保存素材信息：${updated.label || updated.name}`, "ok");
    setStatus({ kind: "ok", text: "素材信息已保存" });
  });

  const moveAsset = (id: string, delta: number) => action(async () => {
    if (!job) return;
    const idx = job.assets.findIndex((a) => a.id === id);
    const next = idx + delta;
    if (idx < 0 || next < 0 || next >= job.assets.length) return;
    const assets = [...job.assets];
    [assets[idx], assets[next]] = [assets[next], assets[idx]];
    const d = await post<{ ok: boolean; err?: string; job?: Job }>("/api/promo/save", {
      id: job.id, assets: assets.map((a) => ({ id: a.id })),
    });
    if (!d.ok || !d.job) throw new Error(d.err || "保存素材顺序失败");
    setJob(d.job);
    setDraft(null);
    setPreviewNonce((n) => n + 1);
    pushUiLog("素材顺序已保存，镜头顺序已同步", "ok");
    setStatus({ kind: "ok", text: "素材顺序已保存" });
  });

  const removeAsset = (asset: Asset) => action(async () => {
    if (!job) return;
    const usedByShot = job.design.shots.some((s) => s.assetId === asset.id);
    const ok = window.confirm(
      usedByShot
        ? `从项目移除「${asset.name}」？\n它对应的场景镜头会被删除，后续步骤（图层编排 → 逐层高亮）需要重新确认，已生成的画面会清空。`
        : `从项目移除「${asset.name}」？`,
    );
    if (!ok) return;
    const d = await post<{ ok: boolean; err?: string; job?: Job }>("/api/promo/asset/delete", { id: job.id, asset: asset.id });
    if (!d.ok || !d.job) throw new Error(d.err || "移除失败");
    setJob(d.job);
    setSelectedAssetId((prev) => (prev === asset.id ? d.job!.assets[0]?.id || "" : prev));
    setDraft(null);
    setPreviewNonce((n) => n + 1);
    pushUiLog(`已移除素材：${asset.name}${usedByShot ? "（对应镜头与后续步骤结果已清空）" : ""}`, "ok");
    setStatus({ kind: "ok", text: "素材已移除" });
  });

  /* ------------------------------ flow actions ------------------------------ */

  const editDraft = (shotId: string, fn: (s: Shot) => Shot) => {
    if (!job) return;
    setDraft((prev) => {
      const baseRows: Shot[] = prev ?? (JSON.parse(JSON.stringify(job.design.shots)) as Shot[]);
      return baseRows.map((s) => (s.id === shotId ? fn(s) : s));
    });
  };

  const patchScene = (shotId: string, patch: Partial<Scene>) => editDraft(shotId, (s) => ({
    ...s, scene: { ...(s.scene as Scene), ...patch },
  }));
  const patchBuild = (shotId: string, patch: Partial<SceneBuild>) => editDraft(shotId, (s) => {
    const sc = s.scene as Scene;
    return { ...s, scene: { ...sc, build: { ...buildOf(sc), ...patch } } };
  });
  const patchMotion = (shotId: string, patch: Partial<SceneMotion>) => editDraft(shotId, (s) => {
    const sc = s.scene as Scene;
    return { ...s, scene: { ...sc, motion: { ...motionOf(sc), ...patch } } };
  });

  const applyBuildAll = () => {
    if (!job || !activeShot) return;
    const b = buildOf(activeShot.scene);
    setDraft((prev) => {
      const baseRows: Shot[] = prev ?? (JSON.parse(JSON.stringify(job.design.shots)) as Shot[]);
      return baseRows.map((s) => (s.scene ? { ...s, scene: { ...s.scene, build: { ...b } } } : s));
    });
    pushUiLog("已把当前镜头的舞台参数复制到全部镜头（尚未保存）", "ac");
  };

  const applyMotionAll = () => {
    if (!job || !activeShot) return;
    const m = motionOf(activeShot.scene);
    setDraft((prev) => {
      const baseRows: Shot[] = prev ?? (JSON.parse(JSON.stringify(job.design.shots)) as Shot[]);
      return baseRows.map((s) => {
        if (!s.scene) return s;
        const cur = motionOf(s.scene);
        return {
          ...s,
          scene: {
            ...s.scene,
            motion: { ...cur, speed: m.speed, cardStagger: m.cardStagger, cardEnter: m.cardEnter, transition: m.transition },
          },
        };
      });
    });
    pushUiLog("已把当前镜头的入场参数复制到全部镜头（尚未保存）", "ac");
  };

  const readImages = (assetId?: string) => action(async () => {
    if (!job) return;
    if (!imageAssets.length) throw new Error("请先上传至少一个 SVG 素材");
    if (!assetId) {
      if (job.design.shots.some((s) => s.scene)) {
        const ok = window.confirm("重新解析（全部）会重新读取每个 SVG 的图层结构（已调好的舞台 / 入场参数会保留），并清空已确认的后续步骤与已生成的画面，是否继续？");
        if (!ok) return;
      }
    } else {
      const target = job.design.shots.find((s) => s.assetId === assetId && s.scene);
      if (target) {
        const ok = window.confirm("重新解析这个 SVG 会重新读取它的图层分组（已调好的舞台 / 入场参数会保留），后续步骤需要重新确认，是否继续？");
        if (!ok) return;
      }
    }
    await persistDraft();
    setDraft(null);
    await runTask(
      "/api/promo/read",
      assetId ? { id: job.id, assetId } : { id: job.id },
      assetId ? "正在重新解析这个 SVG" : `正在解析 SVG 图层（${imageAssets.length} 个 SVG）`,
      assetId ? "这个 SVG 已重新解析" : "解析完成：图层分组已保存",
    );
    await loadJob(job.id, { resetDrafts: false, jump: false });
    setDraft(null);
    setPreviewNonce((n) => n + 1);
    setStep(1);
  });

  const saveStage = (stage: Exclude<FlowStage, "read"> | "visual", build: (list: Shot[]) => Record<string, unknown>[]) => action(async () => {
    if (!job) return;
    const shots = build(rows);
    if (!shots.length) throw new Error("没有可保存的 SVG 镜头");
    const d = await post<{ ok: boolean; err?: string; job?: Job }>("/api/promo/flow/save", { id: job.id, stage, shots });
    if (!d.ok || !d.job) throw new Error(d.err || "保存失败");
    setJob(d.job);
    setDraft(null);
    setPreviewNonce((n) => n + 1);
    pushUiLog(`「${STAGE_LABEL[stage]}」中间结果已保存`, "ok");
    setStatus({ kind: "ok", text: `「${STAGE_LABEL[stage]}」已保存` });
  });

  const confirmStage = (stage: FlowStage | "visual") => action(async () => {
    if (!job) return;
    if (stage !== "read" && draft !== null) throw new Error("有未保存的修改，请先点击「保存中间结果」再确认");
    const d = await post<{ ok: boolean; err?: string; job?: Job }>("/api/promo/flow/confirm", { id: job.id, stage });
    if (!d.ok || !d.job) throw new Error(d.err || "确认失败");
    setJob(d.job);
    setDraft(null);
    setPreviewNonce((n) => n + 1);
    const next = nextStepAfter(stage);
    pushUiLog(`已确认「${STAGE_LABEL[stage]}」，进入下一步`, "ok");
    setStatus({ kind: "ok", text: `「${STAGE_LABEL[stage]}」已确认` });
    setStep(next);
  });

  /* ------------------------------ highlight actions ------------------------------ */

  const setShotDuration = (shotId: string, rawSec: number) => editDraft(shotId, (s) => ({
    ...s, durationSec: Math.max(4, Math.min(120, Math.round(rawSec * 2) / 2)),
  }));

  /* ------------------------------ spec / voice ------------------------------ */

  const updateSpec = (patch: Partial<Spec>) => action(async () => {
    if (!job) return;
    const d = await post<{ ok: boolean; err?: string; job?: Job }>("/api/promo/save", { id: job.id, ...patch });
    if (!d.ok || !d.job) throw new Error(d.err || "保存失败");
    const next = d.job;
    setJob(next);
    setDraft(null);
    setPreviewNonce((n) => n + 1);
    const hadOutput = job.base.ready || job.final.ready;
    const fpsChanged = !!patch.fps && patch.fps !== job.spec.fps;
    pushUiLog(
      `输出规格已更新：${aspectOf(next.spec).long} · ${next.spec.resolution} · ${next.spec.fps}fps · ${next.spec.bitrate} Mbps` +
      (fpsChanged ? "（帧率变化，各镜头帧区间已按新帧率重排）" : "") +
      (hadOutput ? "（已生成的画面与成片已清空，需要重新生成）" : ""),
      "ok",
    );
    setStatus({ kind: "ok", text: "输出规格已保存" });
  });

  const saveVoice = (patch: { voiceKey?: string; speed?: number; subtitleStyle?: string }) => action(async () => {
    if (!job) return;
    const d = await post<{ ok: boolean; err?: string; job?: Job }>("/api/promo/save", { id: job.id, voice: patch });
    if (!d.ok || !d.job) throw new Error(d.err || "保存失败");
    setJob(d.job);
    if (typeof d.job.voice.speed === "number") setSpeed(Number(d.job.voice.speed) || 1);
    setStatus({ kind: "ok", text: "配音设置已保存" });
  });

  const commitSpeed = async () => {
    if (!job || busy || task?.running) return;
    if (Math.abs(speed - Number(job.voice.speed || 1)) < 0.001) return;
    setBusy(true);
    try {
      const d = await post<{ ok: boolean; err?: string; job?: Job }>("/api/promo/save", { id: job.id, voice: { speed } });
      if (!d.ok || !d.job) throw new Error(d.err || "保存语速失败");
      setJob(d.job);
      setSpeed(Number(d.job.voice.speed) || 1);
      setStatus({ kind: "ok", text: "语速已保存" });
    } catch (e) {
      const text = errText(e);
      setStatus({ kind: "err", text });
      pushUiLog("[错误] " + text, "err");
      setSpeed(Number(job.voice.speed) || 1);
    } finally {
      setBusy(false);
    }
  };

  const refreshVoiceCache = useCallback(async () => {
    if (!job?.id) return;
    try {
      const d = await api<VoiceCacheStatus>("/api/promo/voice/cache-status?id=" + encodeURIComponent(job.id));
      if (d.ok) setVoiceCache(d);
    } catch { /* 轮询失败不影响主流程 */ }
  }, [api, job?.id]);

  const refreshVoices = () => action(async () => {
    const vs = await api<VoiceStatus>("/api/promo/voice/status");
    setVoiceStatus(vs);
    pushUiLog(`音色已刷新：${vs.voices.length} 个可用`, "ok");
    setStatus({ kind: "ok", text: "音色已刷新" });
    await refreshVoiceCache();
  });

  const prefetchVoice = () => action(async () => {
    if (!job) return;
    const d = await post<{ ok: boolean; err?: string }>("/api/promo/voice/prefetch", { id: job.id });
    if (!d.ok) throw new Error(d.err || "启动预生成失败");
    pushUiLog("已开始提前生成配音语音（缓存复用，后台进行）", "ac");
    setStatus({ kind: "ok", text: "配音预生成已启动，可在下方查看进度" });
    await refreshVoiceCache();
  });

  // 第 4/5 步展示配音缓存进度；预生成进行中时高频刷新
  useEffect(() => {
    if (!job?.id || (step !== 4 && step !== 5)) return;
    let alive = true;
    const tick = () => { if (alive) void refreshVoiceCache(); };
    tick();
    const timer = window.setInterval(tick, voiceCache?.prefetch.running ? 2500 : 10000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [job?.id, step, voiceCache?.prefetch.running, refreshVoiceCache]);

  /* ------------------------------ render actions ------------------------------ */

  const generateBase = () => action(async () => {
    if (!job) return;
    if (!job.design.shots.some((s) => s.scene)) throw new Error("还没有可渲染的 SVG 镜头，请先完成第 1 步「解析 SVG」");
    if (!flowOf(job).highlight.confirmedAt) throw new Error("请先完成并确认第 3 步「画面配置」（含逐层高亮）");
    await runTask("/api/promo/render-base", { id: job.id }, "Remotion 正在逐帧渲染 SVG 矢量画面", "静音画面已生成，请预览确认");
    await loadJob(job.id, { resetDrafts: false, jump: false });
    setStep(4);
  });

  const generateFinal = () => action(async () => {
    if (!job) return;
    if (!job.base.ready) throw new Error("请先生成并确认静音画面");
    if (!job.voice.lines.length) throw new Error("配音字幕稿为空，请回到第 3 步「画面配置 · 逐层高亮」填写每一层的旁白");
    const voices = voiceStatus?.voices || [];
    const key = job.voice.voiceKey || voices[0]?.key || "";
    const voice = voices.find((v) => v.key === key);
    if (!voice) throw new Error("未检测到可用音色，请先启动本机 Voicebox 或确认在线语音可用");
    if (voice.engine === "voicebox" && !consent) throw new Error("请先确认已获得所选音色的使用授权");
    if (Math.abs(speed - Number(job.voice.speed || 1)) > 0.001) await saveVoice({ speed });
    await runTask("/api/promo/render-final", { id: job.id }, "逐镜头合成配音、渲染字幕片段并拼接成片", "成片已生成，可下载 MP4 / SRT / WAV");
    await loadJob(job.id, { resetDrafts: false, jump: false });
    setStep(5);
  });

  // 只重做某一个镜头（其它镜头片段、配音缓存全部复用）；所有镜头就绪后后端自动重拼整片
  const redoClip = (shotId: string, mode: "silent" | "final") => action(async () => {
    if (!job) return;
    const label = job.design.shots.find((s) => s.id === shotId)?.scene?.title
      || job.design.shots.find((s) => s.id === shotId)?.label || shotId;
    await runTask(
      "/api/promo/render-clip",
      { id: job.id, shotId, mode },
      mode === "final" ? `正在重做镜头「${label}」的带字幕成片片段` : `正在重做镜头「${label}」的静音片段`,
      mode === "final" ? `镜头「${label}」成片片段已更新` : `镜头「${label}」静音片段已更新`,
    );
    await loadJob(job.id, { resetDrafts: false, jump: false });
  });

  /* ------------------------------ shared render helpers (flow steps) ------------------------------ */

  const stageState = (stage: FlowStage) => (flow ? flow[stage] : { at: "", confirmedAt: "" });

  const stagePill = (stage: FlowStage | "visual") => {
    if (stage === "visual") {
      if (draft !== null) return <span className="mf-pill warn">有未保存修改</span>;
      if (!flow) return <span className="mf-pill wait">尚未保存</span>;
      const confirmed = VISUAL_STAGES.every((s) => !!flow[s].confirmedAt);
      const times = VISUAL_STAGES.map((s) => flow[s].confirmedAt).filter(Boolean).sort() as string[];
      if (confirmed && times.length) return <span className="mf-pill ok"><Icon name="check" sm />已确认 · {fmtTime(times[times.length - 1])}</span>;
      const saved = VISUAL_STAGES.map((s) => flow[s].at).filter(Boolean).sort() as string[];
      if (saved.length) return <span className="mf-pill run">已保存 {fmtTime(saved[saved.length - 1])} · 待确认</span>;
      return <span className="mf-pill wait">尚未保存</span>;
    }
    const st = stageState(stage);
    if (draft !== null) return <span className="mf-pill warn">有未保存修改</span>;
    if (st.confirmedAt) return <span className="mf-pill ok"><Icon name="check" sm />已确认 · {fmtTime(st.confirmedAt)}</span>;
    if (st.at) return <span className="mf-pill run">已保存 {fmtTime(st.at)} · 待确认</span>;
    return <span className="mf-pill wait">尚未保存</span>;
  };

  const renderNoScene = (title: string, text: string, target: number) => (
    <section className="mf-panel">
      <div className="mf-empty">
        <span className="mf-empty-ic"><Icon name="image" /></span>
        <strong>{title}</strong>
        <p>{text}</p>
        <button className="mf-btn primary" onClick={() => setStep(target)}>返回第 {target} 步</button>
      </div>
    </section>
  );

  const renderPreview = () => {
    if (!job || !savedActive || !savedActive.scene) return <div className="mf-inline-empty">还没有可预览的 SVG 镜头。</div>;
    const dur = Math.max(1, savedActive.durationInFrames);
    const frame = Math.round((dur - 1) * clamp01(previewRatio));
    const src = `${base}/api/promo/preview?job=${encodeURIComponent(job.id)}&shot=${encodeURIComponent(savedActive.id)}&frame=${frame}&v=${previewNonce}`;
    const draftDur = Math.max(1, Math.round((Number(activeShot?.durationSec) || savedActive.durationSec) * job.spec.fps));
    const note = draft !== null
      ? `预览为已保存版本（${dur} 帧 · 第 ${frame} 帧）；当前草稿 ${draftDur} 帧，保存后更新。`
      : `已保存版本 · 第 ${frame} 帧 / 共 ${dur} 帧。拖动滑块看入场与高亮过程。`;
    return (
      <PreviewCard
        src={src} aspect={job.spec.aspect} ratio={previewRatio} onRatio={setPreviewRatio}
        frame={frame} durFrames={dur} note={note}
        onRefresh={() => setPreviewNonce((n) => n + 1)} refreshDisabled={working}
        onZoom={() => setZoomPreview({ src, title: `画面预览 · ${savedActive.scene?.title || savedActive.label || savedActive.id}`, kind: "image" })}
      />
    );
  };

  const renderShell = (p: {
    n: number; stage: FlowStage | "visual"; title: string; sub: string; pill: ReactNode; children: ReactNode; note: ReactNode;
    canSave: boolean; saveHint?: string; canConfirm: boolean; confirmHint?: string; confirmLabel?: string;
    onSave: () => void; onConfirm: () => void; onPrev: () => void; prevLabel: string; extra?: ReactNode;
  }) => (
    <section className="mf-panel">
      <div className="mf-panel-head">
        <div>
          <div className="mf-kicker">STEP {pad2(p.n)} · {STAGE_LABEL[p.stage]}</div>
          <h2>{p.title}</h2>
          <p className="mf-sub">{p.sub}</p>
        </div>
        <div className="mf-head-pills">{p.pill}</div>
      </div>
      {p.children}
      <div className="mf-panel-foot">
        <p className="mf-foot-note">{p.note}</p>
        <div className="mf-foot-actions">
          {p.extra}
          {draft !== null ? <button className="mf-btn lg ghost" disabled={working} onClick={() => setDraft(null)}>撤销未保存修改</button> : null}
          <button className="mf-btn lg ghost" disabled={working} onClick={p.onPrev}>{p.prevLabel}</button>
          <button className="mf-btn lg" disabled={working || !p.canSave} title={p.saveHint || ""} onClick={p.onSave}>
            <Icon name="doc" sm />保存中间结果
          </button>
          <button className="mf-btn primary lg" disabled={working || !p.canConfirm} title={p.confirmHint || ""} onClick={p.onConfirm}>
            <Icon name="check" sm />{p.confirmLabel || "确认，进入下一步"}
          </button>
        </div>
      </div>
    </section>
  );

  /* ------------------------------ step 1 · 解析 SVG ------------------------------ */

  const renderStepRead = () => {
    if (!job || !flow) return null;
    const asset = selectedAsset && selectedAsset.kind === "image" ? selectedAsset : null;
    const assetIndex = asset ? job.assets.findIndex((a) => a.id === asset.id) : -1;
    const readErrors = flow.read.errors || {};
    const shotByAsset = new Map(job.design.shots.filter((s) => !!s.scene).map((s) => [s.assetId, s]));
    const missing = imageAssets.filter((a) => readErrors[a.id] || !shotByAsset.has(a.id));
    const okCount = imageAssets.length - missing.length;
    const hasRead = !!flow.read.at;
    const reading = working && /解析/.test((task?.phase || "") + status.text);
    const metaDirty = !!asset && (hintDraft.trim() !== (asset.hint || "") || labelDraft.trim() !== (asset.label || "").trim());
    const canConfirmRead = imageAssets.length > 0 && hasRead && missing.length === 0 && !working;

    return (
      <section className="mf-panel">
        <div className="mf-panel-head">
          <div>
            <div className="mf-kicker">STEP 01 · 解析 SVG</div>
            <h2>上传 SVG 源文件，解析出可编排的图层分组</h2>
            <p className="mf-sub">上传 SVG 后按顶层 &lt;g&gt; 图层拆出分组并排好顺序，同时读取每层画面文字，逐块写出口播稿（配配音与字幕）；镜头时长按口播字数估算，字多的层讲得久。</p>
          </div>
          <div className="mf-head-pills">
            <span className="mf-pill run"><Icon name="spark" sm />SVG 矢量图层</span>
            {imageAssets.length > 0
              ? <span className={"mf-pill " + (okCount === imageAssets.length && hasRead ? "ok" : "wait")}><Icon name="check" sm />已解析 {okCount} / {imageAssets.length} 个</span>
              : <span className="mf-pill wait">等待上传 SVG</span>}
          </div>
        </div>

        {/* 上传条：拖拽 / 选择 SVG，解析入口同排 */}
        <div className="mf-read-bar">
          <div
            className={"mf-dropzone mf-read-drop" + (dragOver ? " is-over" : "")} role="button" tabIndex={0}
            onClick={() => fileInputRef.current?.click()}
            onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInputRef.current?.click(); } }}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (e.dataTransfer?.files?.length) void uploadFiles(e.dataTransfer.files);
            }}
          >
            <span className="mf-dz-ic"><Icon name="upload" /></span>
            <span className="mf-dz-copy">
              <span className="mf-dz-line">拖拽 SVG 源文件到这里，或 <b>点击选择文件</b></span>
              <span className="mf-dz-sub">只接受 .svg，可一次多选；文件名以数字开头（如 1.svg、02-xxx.svg）时按序号排列，否则按上传顺序；每个 SVG 对应一个镜头</span>
            </span>
          </div>
          <input
            ref={fileInputRef} className="mf-file-hidden" type="file" multiple
            accept=".svg,image/svg+xml"
            onChange={(e) => {
              const picked = Array.from(e.target.files || []);
              e.target.value = "";
              if (picked.length) void uploadFiles(picked);
            }}
          />
          <div className="mf-read-bar-acts">
            <button className="mf-btn primary" disabled={working || !imageAssets.length} onClick={() => void readImages()}>
              <Icon name={hasRead ? "refresh" : "spark"} sm />{reading ? "解析中…" : hasRead ? "重新解析（全部）" : "开始解析（全部）"}
            </button>
          </div>
        </div>

        <div className="mf-block">
          <div className="mf-block-head">
            <h3>SVG 素材与解析 <span className="mf-count">{imageAssets.length}</span><em>点选一项展开详情；每项可单独解析、查看解析 JSON、调整顺序或移除</em></h3>
            {hasRead ? (
              <div className="mf-read-summary">
                <span>最近解析 <b>{fmtTime(flow.read.at)}</b></span>
                <span>成功 <b>{flow.read.okCount ?? okCount} / {flow.read.total ?? imageAssets.length}</b></span>
                <span>已解析镜头 <b>{savedSceneShots.length}</b></span>
                {flow.read.confirmedAt ? <span>已确认 <b>{fmtTime(flow.read.confirmedAt)}</b></span> : null}
              </div>
            ) : null}
          </div>

          {!imageAssets.length ? (
            <div className="mf-inline-empty">素材库还是空的：把要生成视频的 SVG 源文件拖到上方虚线上传区，或点击选择文件。</div>
          ) : (
            <div className="mf-svg-list">
              {imageAssets.map((a, i) => {
                const shot = shotByAsset.get(a.id);
                const err = readErrors[a.id] || shot?.read?.err || "";
                const ok = !!shot && !readErrors[a.id];
                const ms = shot?.read?.ms || 0;
                const st = sceneStats(shot?.scene);
                const rawKeys = shot?.readRaw ? Object.keys(shot.readRaw).length : 0;
                const open = a.id === selectedAssetId;
                const isAsset = asset?.id === a.id;
                return (
                  <div className={"mf-svg-item" + (open ? " is-open" : "") + (ok ? " is-ok" : err ? " is-err" : "")} key={a.id}>
                    <div
                      className="mf-svg-row" role="button" tabIndex={0} aria-expanded={open}
                      onClick={() => setSelectedAssetId(a.id)}
                      onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSelectedAssetId(a.id); } }}
                    >
                      <span className="mf-read-n">{pad2(i + 1)}</span>
                      <button
                        type="button" className="mf-read-thumb" title="放大查看"
                        onClick={(e) => { e.stopPropagation(); setZoomPreview({ src: assetUrl(a.id), title: a.name, kind: "image" }); }}
                      >
                        <img src={assetUrl(a.id)} alt="" loading="lazy" />
                      </button>
                      <div className="mf-svg-main">
                        <div className="mf-svg-title">
                          <strong>{a.label || a.name}</strong>
                          <small>{a.name}{a.width && a.height ? ` · ${a.width}×${a.height}` : ""} · {fmtBytes(a.size)}</small>
                        </div>
                        {shot?.scene ? (
                          <div className="mf-read-scene">
                            <span className="mf-tag accent">「{shot.scene.title}」</span>
                            <span className="mf-tag mint">{st.blocks} 个图层</span>
                            {st.titles ? <span className="mf-tag">标题区 ×{st.titles}</span> : null}
                            {st.cards ? <span className="mf-tag">卡片 ×{st.cards}</span> : null}
                            {st.banners ? <span className="mf-tag">结论条 ×{st.banners}</span> : null}
                            {st.chips ? <span className="mf-tag">标签排 ×{st.chips}</span> : null}
                            {st.decor ? <span className="mf-tag">图形 ×{st.decor}</span> : null}
                            <span className="mf-tag">逐层高亮 {shot.beats?.length ? `${shot.beats.length} 层` : "整段"}</span>
                          </div>
                        ) : err ? (
                          <div className="mf-read-err"><Icon name="info" sm /><span>{err}</span></div>
                        ) : (
                          <div className="mf-svg-wait">尚未解析：点右侧「解析这个」，或上方「开始解析（全部）」</div>
                        )}
                      </div>
                      <div className="mf-svg-side">
                        {ok ? <span className="mf-pill ok"><Icon name="check" sm />已解析{ms ? ` · ${(ms / 1000).toFixed(1)}s` : ""}</span>
                          : err ? <span className="mf-pill warn">解析失败</span>
                          : <span className="mf-pill wait">待解析</span>}
                      </div>
                      <div className="mf-svg-acts" onClick={(e) => e.stopPropagation()}>
                        <button className="mf-btn sm ghost" disabled={!rawKeys} title="查看 / 收起原始解析 JSON"
                          onClick={() => setRawOpen((p) => ({ ...p, [a.id]: !p[a.id] }))}>
                          <Icon name="doc" sm />{rawOpen[a.id] ? "收起 JSON" : "JSON"}
                        </button>
                        <button className="mf-btn sm" disabled={working} title={ok || err ? "重新解析这个 SVG" : "解析这个 SVG"}
                          onClick={() => void readImages(a.id)}>
                          <Icon name="refresh" sm />{ok || err ? "重新解析" : "解析这个"}
                        </button>
                      </div>
                    </div>

                    {open ? (
                      <div className="mf-svg-detail">
                        <div className="mf-edit-grid2">
                          <Field label="显示名称" hint="作为镜头名的默认值" count={`${labelDraft.length} / 40`}>
                            <input className="mf-input" maxLength={40} value={labelDraft} disabled={working} placeholder={a.name}
                              onChange={(e) => setLabelDraft(e.target.value)} />
                          </Field>
                          <Field label="这个 SVG 的补充说明" hint="可选，仅作记录" count={`${hintDraft.length} / 200`}>
                            <input className="mf-input" maxLength={200} value={hintDraft} disabled={working}
                              placeholder="例如：保留左右两组对比关系，底部结论条不要漏"
                              onChange={(e) => setHintDraft(e.target.value)} />
                          </Field>
                        </div>
                        <div className="mf-svg-detail-foot">
                          <div className="mf-detail-actions">
                            <button className="mf-btn sm ghost" title="上移" disabled={working || assetIndex <= 0} onClick={() => void moveAsset(a.id, -1)}><Icon name="up" sm />上移</button>
                            <button className="mf-btn sm ghost" title="下移" disabled={working || assetIndex < 0 || assetIndex >= job.assets.length - 1} onClick={() => void moveAsset(a.id, 1)}><Icon name="down" sm />下移</button>
                            <button className="mf-btn sm ghost" title="从项目里移除这个素材" disabled={working} onClick={() => void removeAsset(a)}><Icon name="trash" sm />移除</button>
                          </div>
                          <span className="mf-svg-detail-note">解析只读取 SVG 源文件结构；补充说明仅作记录，不影响图层分组</span>
                          <button className="mf-btn sm primary" disabled={working || !isAsset || !metaDirty} onClick={() => void saveAssetMeta(a)}>
                            <Icon name="check" sm />保存素材信息
                          </button>
                        </div>
                        {rawOpen[a.id] ? (
                          <pre className="mf-json">{rawKeys ? JSON.stringify(shot?.readRaw, null, 2) : "（没有解析结果）"}</pre>
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}

          {missing.length ? (
            <div className="mf-info-note">
              <Icon name="info" sm />
              <span>还有 {missing.length} 个 SVG 没有解析成功：{missing.slice(0, 3).map((m) => m.name).join("、")}{missing.length > 3 ? " 等" : ""}。点对应行的「重新解析」，或移除该素材后再确认解析。</span>
            </div>
          ) : null}
        </div>

        <div className="mf-block">
          <div className="mf-block-head">
            <h3>成片补充说明 <em>这套 SVG 成片的讲解口径，随解析结果保存；留空也可以</em></h3>
            <div className="mf-block-tools">
              {dirty ? <span className="mf-save-hint">正在自动保存…</span> : null}
              <span className="mf-charcount">{description.length} / {MAX_DESCRIPTION}</span>
              <button className="mf-btn sm ghost" disabled={working || !dirty} onClick={() => void saveDraftNow()}>立即保存说明</button>
            </div>
          </div>
          <textarea
            className="mf-textarea mf-desc-area" rows={2} maxLength={MAX_DESCRIPTION}
            value={description} disabled={working}
            placeholder="例如：这是一套面向企业管理者的「AI Agent 落地」信息图成片；按画面顺序讲清每一层的内容，不要补充原图没有的信息。"
            onChange={(e) => setDescription(e.target.value)}
          />
        </div>

        <div className="mf-panel-foot">
          <p className="mf-foot-note">
            第 1 步只做「解析 SVG」：读取 SVG 源文件的图层结构（顶层 &lt;g&gt; 图层及其并列子单元），量测每个分组的包围盒、推断类型与高亮色调，并按画面位置排好展示顺序；产出 <b>原始解析 JSON</b> 与 <b>规范化场景图</b>。确认后才解锁第 2 步「图层编排」；未确认前可以反复重新解析。
          </p>
          <div className="mf-foot-actions">
            <button className="mf-btn lg ghost" disabled={working || !dirty} onClick={() => void saveDraftNow()}>保存说明</button>
            <button
              className="mf-btn primary lg" disabled={!canConfirmRead} onClick={() => void confirmStage("read")}
              title={!imageAssets.length ? "请先上传 SVG 源文件" : !hasRead ? "请先点击「开始解析」" : missing.length ? "还有 SVG 没有解析成功" : "确认后解锁第 2 步「图层编排」"}
            >
              <Icon name="check" sm />确认解析，进入图层编排
            </button>
          </div>
        </div>
      </section>
    );
  };

  /* ------------------------------ step 2 · 图层编排 ------------------------------ */

  const renderStepScene = () => {
    if (!job) return null;
    if (!sceneShots.length) return renderNoScene("还没有可编排的 SVG 镜头", "请先回到第 1 步「解析 SVG」，上传 SVG 源文件并解析出图层分组，再来调整顺序、名称与类型。", 1);
    const shot = activeShot!;
    const scene = shot.scene as Scene;
    const issues = sceneShots.flatMap((s) => sceneIssues(s.scene).map((t) => `【${s.scene?.title || s.label || s.id}】${t}`));
    const canSave = issues.length === 0;
    return renderShell({
      n: 2, stage: "scene",
      title: "编排 SVG 图层：顺序、名称与高亮色调",
      sub: "左侧是图层顺序（即入场与高亮顺序）：点选一个图层，定位图会框出它在画面里的位置，下方修改名称、类型与色调。保存后右侧按已保存版本渲染预览帧。",
      pill: stagePill("scene"),
      note: <>这一步只做「编排」，不重绘任何图形：画面全部来自 SVG 源文件里的矢量图层。保存后时间线不变，自动高亮会按新的图层顺序重算，后面未确认的步骤需要重新确认。</>,
      canSave,
      saveHint: canSave ? "" : issues[0],
      canConfirm: canSave && draft === null && !working,
      confirmHint: draft !== null ? "有未保存的修改，请先点「保存中间结果」" : canSave ? "确认后解锁第 3 步「画面配置」" : issues[0],
      confirmLabel: "确认，进入舞台搭建",
      onSave: () => void saveStage("scene", (list) => list.filter((s) => s.scene).map((s) => ({ id: s.id, scene: s.scene }))),
      onConfirm: () => void confirmStage("scene"),
      onPrev: () => setStep(1),
      prevLabel: "返回解析 SVG",
      children: (
        <>
          <ShotTabs shots={sceneShots} activeId={activeId} assetUrl={assetUrl} onPick={setActiveShotId} />
          {issues.length ? (
            <div className="mf-stage-note warn">
              <Icon name="info" sm />{issues.slice(0, 3).join("；")}{issues.length > 3 ? ` 等 ${issues.length} 处需要修正后才能保存` : ""}
            </div>
          ) : null}
          <div className="mf-flow-grid">
            <div className="mf-flow-main">
              <SceneEditor
                value={scene} imgSrc={shot.assetId ? assetUrl(shot.assetId) : undefined} disabled={working}
                onChange={(patch) => patchScene(shot.id, patch)}
                onRewriteSay={async (block, prompt, others) => {
                  const d = await post<{ ok: boolean; say?: string; tag?: string; err?: string }>("/api/promo/rewrite-say", {
                    block, prompt, others, sceneTitle: scene.title || "",
                  });
                  if (!d.ok || !d.say) throw new Error(d.err || "AI 生成失败，请稍后重试");
                  pushUiLog(`AI 已重写「${block.label || block.name || "这一层"}」的口播：${d.say}`, "ok");
                  return { say: d.say, tag: d.tag || "" };
                }}
              />
            </div>
            <div className="mf-flow-side">{renderPreview()}</div>
          </div>
        </>
      ),
    });
  };

  /* ------------------------------ step 3 · 画面配置（舞台 + 分层入场 + 逐层高亮 一页完成） ------------------------------ */

  const renderStepVisual = () => {
    if (!job) return null;
    if (!sceneShots.length) return renderNoScene("还没有可编排的 SVG 镜头", "请先回到第 1 步「解析 SVG」解析出图层分组，再来配置舞台、分层入场与逐层高亮。", 1);
    const fps = job.spec.fps;
    const shot = activeShot!;
    const sc = shot.scene as Scene;
    const build = buildOf(sc);
    const mo = motionOf(sc);
    const highlightOn = mo.highlight !== false;
    const draftDur = Math.max(1, Math.round((Number(shot.durationSec) || 8) * fps));
    const est = estimateDuration(sc);
    const totalSec = job.design.shots.reduce((sum, s) => sum + (Number(s.durationSec) || 0), 0);
    const stats = sceneStats(sc);
    const speaking = (sc.blocks || []).filter((b) => String(b.say || "").trim()).length;
    const jumpTo = (key: "build" | "enter" | "highlight") => {
      const el = key === "build" ? buildRef.current : key === "enter" ? enterRef.current : hlRef.current;
      el?.scrollIntoView({ behavior: "smooth", block: "start" });
    };

    return renderShell({
      n: 3, stage: "visual",
      title: "画面配置：舞台、分层入场与逐层高亮，一页调完",
      sub: "三段都在这一页：① 舞台搭建（留白 / 圆角 / 底色）② 分层入场（节奏 / 落位 / 转场）③ 逐层高亮（镜头时长 / 高亮节奏）；口播与字幕统一在第 2 步图层编排编辑，右侧预览随时看已保存版本的实际效果。",
      pill: stagePill("visual"),
      note: <>保存一次同时写入舞台、入场与逐层高亮，并把各镜头时长（草稿合计 {totalSec.toFixed(1)}s）作为计划成片时长重排帧区间、重建字幕行；点「确认」才锁定本页并解锁第 4 步「画面生成」。</>,
      canSave: true,
      canConfirm: draft === null && !working,
      confirmHint: draft !== null ? "有未保存的修改，请先点「保存中间结果」" : "确认后重建配音字幕行并解锁第 4 步「画面生成」",
      confirmLabel: "确认画面配置，进入画面生成",
      onSave: () => void saveStage("visual", (list) => list.filter((s) => s.scene).map((s) => {
        const row: Record<string, unknown> = {
          id: s.id,
          build: buildOf(s.scene),
          motion: motionOf(s.scene),
          durationSec: s.durationSec,
          // 高亮节奏完全按第 2 步图层口播自动推导，不保留历史手工排布
          resetBeats: true,
        };
        return row;
      })),
      onConfirm: () => void confirmStage("visual"),
      onPrev: () => setStep(2),
      prevLabel: "返回图层编排",
      children: (
        <>
          <div className="mf-insight">
            <Icon name="spark" />
            <span>计划成片 <b>{fmtClock(Math.round(job.targetDuration))}</b>（{job.targetDuration}s）</span>
            <span className="sep" />
            <span>镜头 <b>{savedSceneShots.length}</b> 个</span>
            <span className="sep" />
            <span>总帧数 <b>{fmtNum(job.design.totalFrames)}</b></span>
            <span className="sep" />
            <span>字幕行 <b>{job.voice.lines.length}</b> 句</span>
            <span className="sep" />
            <span>各镜头时长合计 <b>{totalSec.toFixed(1)}s</b></span>
          </div>
          <ShotTabs shots={sceneShots} activeId={activeId} assetUrl={assetUrl} onPick={setActiveShotId} />

          <div className="mf-flow-grid">
            <div className="mf-flow-main">
              {/* 页内导航：三段都在这一页 */}
              <div className="mf-visual-nav">
                <button type="button" onClick={() => jumpTo("build")}><b>01</b><span>舞台搭建</span><small>留白 · 圆角 · 底色</small></button>
                <button type="button" onClick={() => jumpTo("enter")}><b>02</b><span>分层入场</span><small>节奏 · 落位 · 转场</small></button>
                <button type="button" onClick={() => jumpTo("highlight")}><b>03</b><span>逐层高亮</span><small>时长 · 高亮节奏</small></button>
                <em className="mf-visual-sum">{stats.blocks} 层 · {highlightOn ? `${speaking} 层讲解` : "高亮已关闭"} · 本镜 {(draftDur / fps).toFixed(1)}s</em>
              </div>

              {/* ① 舞台搭建 + ② 分层入场：并排两列 */}
              <div className="mf-visual-two">
                <div className="mf-visual-sec" ref={buildRef}>
                  <div className="mf-visual-sec-head">
                    <span className="mf-visual-n">01</span>
                    <div className="mf-visual-copy"><strong>舞台搭建</strong><small>整幅 SVG 放进视频舞台时的留白、圆角与底色</small></div>
                    <button className="mf-btn sm ghost" disabled={working} onClick={applyBuildAll} title="把当前镜头的舞台参数复制到全部镜头（保存前可撤销）">
                      <Icon name="arrow" sm />应用到全部
                    </button>
                  </div>
                  <BuildEditor value={build} disabled={working} onChange={(patch) => patchBuild(shot.id, patch)} />
                </div>
                <div className="mf-visual-sec" ref={enterRef}>
                  <div className="mf-visual-sec-head">
                    <span className="mf-visual-n">02</span>
                    <div className="mf-visual-copy"><strong>分层入场</strong><small>图层逐个落位的方式与镜头转场；开启高亮时讲到哪层才出现哪层</small></div>
                    <button className="mf-btn sm ghost" disabled={working} onClick={applyMotionAll} title="把当前镜头的入场参数复制到全部镜头（不动高亮开关；保存前可撤销）">
                      <Icon name="arrow" sm />应用到全部
                    </button>
                  </div>
                  <EnterEditor value={mo} disabled={working} onChange={(patch) => patchMotion(shot.id, patch)} />
                </div>
              </div>

              {/* ③ 逐层高亮：时长与高亮表现 / 每一层的旁白与标注 */}
              <div className="mf-visual-sec" ref={hlRef}>
                <div className="mf-visual-sec-head">
                  <span className="mf-visual-n">03</span>
                  <div className="mf-visual-copy"><strong>逐层高亮</strong><small>镜头时长与高亮表现；每层节奏由第 2 步图层口播自动推导，无需单独设置</small></div>
                </div>

                <div className="mf-edit-card mf-hl-bar">
                  <div className="mf-hl-cell">
                    <label>本镜头时长</label>
                    <div className="mf-dur-row">
                      <NumInput value={Number(shot.durationSec) || 8} min={4} max={120} step={0.5} disabled={working} onCommit={(v) => setShotDuration(shot.id, v)} />
                      <span className="mf-hl-unit">秒</span>
                      <button className="mf-btn sm ghost" disabled={working} title="按每层口播字数估算镜头时长（字多的块讲得久），与解析时的默认时长一致" onClick={() => setShotDuration(shot.id, est)}>
                        按口播估算 {est}s
                      </button>
                    </div>
                    <small>{draftDur} 帧 @{fps}fps · 已保存覆盖 <b>{fmtClock(savedActive?.startSec || 0)} – {fmtClock(savedActive?.endSec || 0)}</b>（{savedActive?.durationInFrames || 0} 帧）</small>
                  </div>
                  <div className="mf-hl-cell">
                    <label>高亮表现</label>
                    <div className="mf-hl-checks">
                      <Check checked={highlightOn} disabled={working} onChange={(v) => patchMotion(shot.id, { highlight: v })}>开启逐层高亮（讲到哪层才出现哪层：没讲到的层不提前露出，讲过的层压暗，当前层点亮并加发光描边）</Check>
                      <Check checked={!!mo.dimOthers} disabled={working || !highlightOn} onChange={(v) => patchMotion(shot.id, { dimOthers: v })}>高亮当前层时明显压暗其余层（默认只轻微压暗）</Check>
                    </div>
                  </div>
                </div>

                <div className="mf-hl-note">
                  <Icon name="info" sm />
                  <span>每层何时亮、亮多久，由第 2 步「图层编排」里各层口播自动推导（字多的层讲得久），成片时再按真实配音逐句对齐；口播与字幕统一在第 2 步修改，无需在此单独设置，当前共 <b>{job.voice.lines.length}</b> 句字幕行。</span>
                </div>
              </div>
            </div>
            <div className="mf-flow-side">{renderPreview()}</div>
          </div>
        </>
      ),
    });
  };

  /* ------------------------------ 输出规格条（第 4 / 5 步：紧凑横条，替代右侧栏） ------------------------------ */

  const renderSpecStrip = () => {
    if (!job) return null;
    const spec = job.spec;
    return (
      <div className="mfs-spec" aria-label="输出规格">
        <span className="mfs-spec-title"><Icon name="sliders" sm />输出规格</span>
        <div className="mfs-spec-field">
          <span>画幅</span>
          <div className="mf-seg sm">
            {ASPECTS.map((a) => (
              <button
                key={a.value} className={spec.aspect === a.value ? "on" : ""} disabled={working}
                onClick={() => { if (spec.aspect !== a.value) void updateSpec({ aspect: a.value }); }}
              >
                {a.label}
              </button>
            ))}
          </div>
        </div>
        <div className="mfs-spec-field">
          <span>分辨率</span>
          <select
            className="mf-select" value={spec.resolution} disabled={working}
            onChange={(e) => void updateSpec({ resolution: e.target.value })}
          >
            {RESOLUTIONS.map((r) => {
              const d = specDims({ ...spec, resolution: r.value });
              return <option key={r.value} value={r.value}>{d.width}×{d.height} · {r.label}</option>;
            })}
          </select>
        </div>
        <div className="mfs-spec-field">
          <span>帧率</span>
          <div className="mf-seg sm">
            {[30, 60].map((f) => (
              <button
                key={f} className={spec.fps === f ? "on" : ""} disabled={working}
                onClick={() => { if (spec.fps !== f) void updateSpec({ fps: f }); }}
              >
                {f}
              </button>
            ))}
          </div>
        </div>
        <div className="mfs-spec-field">
          <span>码率</span>
          <select
            className="mf-select" value={spec.bitrate} disabled={working}
            onChange={(e) => void updateSpec({ bitrate: Number(e.target.value) })}
          >
            {BITRATES.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
          </select>
        </div>
        <span className="mfs-spec-tail">H.264 · AAC 192k · 48 kHz · 硬字幕</span>
      </div>
    );
  };

  /* ------------------------------ 逐镜头分镜墙（第 4 / 5 步共用） ------------------------------ */

  const renderStoryboard = (mode: "silent" | "final") => {
    if (!job) return null;
    const shots = job.design.shots.filter((s) => !!s.scene);
    if (!shots.length) return null;
    const clips: Record<string, ClipInfo> = job.clips || {};
    const isFinal = mode === "final";
    const running = working && status.kind === "run";
    const aspectClass = job.spec.aspect === "portrait" ? " is-portrait" : job.spec.aspect === "square" ? " is-square" : "";
    const readyOf = (s: Shot) => (isFinal ? !!clips[s.id]?.previewReady : !!clips[s.id]?.silentReady);
    const readyCount = shots.filter(readyOf).length;
    const allReady = readyCount === shots.length;
    return (
      <div className="mfs-board">
        <div className="mfs-board-head">
          <div className="mfs-board-title">
            <strong><Icon name="film" sm />{isFinal ? "逐镜头成片片段" : "逐镜头静音片段"}</strong>
            <span>
              {isFinal
                ? "每个镜头一就绪即可播放「画面 + 字幕 + 配音」，不满意只重做该镜"
                : "渲染完一个镜头就能先看，不满意只重做这一镜"}
            </span>
          </div>
          <span className={"mfs-board-count" + (allReady ? " is-done" : "")}>
            {allReady ? <Icon name="check" sm /> : null}{readyCount} / {shots.length}
          </span>
        </div>
        <div className={"mfs-cards" + aspectClass}>
          {shots.map((s, i) => {
            const c = clips[s.id];
            const ready = readyOf(s);
            const dur = isFinal
              ? Number(c?.previewDur || 0)
              : Number(c?.silentDur || s.durationInFrames / job.spec.fps || 0);
            const stamp = (isFinal ? c?.previewAt : c?.silentAt) || "1";
            const src = clipUrl(s.id, isFinal ? "preview" : "silent", stamp);
            const title = s.scene?.title || s.label || `镜头 ${i + 1}`;
            const lineCount = c?.lines ?? job.voice.lines.filter((l) => l.shotId === s.id).length;
            const stale = !!c?.stale;
            const sub = ready
              ? (isFinal ? `${c?.cueCount || 0} 条字幕 · ${lineCount} 句配音` : `${s.durationInFrames} 帧`)
              : (isFinal
                ? (c?.voiceReady ? "配音已就绪，待渲染" : `${lineCount} 句旁白 · 待配音`)
                : (running ? "渲染中…" : "待渲染"));
            return (
              <article
                key={s.id}
                className={"mfs-card" + (ready ? " is-ready" : "") + (stale ? " is-stale" : "") + (!ready && running ? " is-pending" : "")}
              >
                <button
                  type="button" className="mfs-thumb" disabled={!ready}
                  title={ready ? `播放预览 · ${title}` : sub}
                  onClick={() => ready && setZoomPreview({ src, title: `${isFinal ? "成片片段（含字幕 + 配音）" : "静音片段"} · ${title}`, kind: "video" })}
                >
                  {ready ? (
                    <video src={`${src}#t=0.05`} muted playsInline preload="metadata" />
                  ) : (
                    <span className="mfs-thumb-wait"><Icon name="film" />{sub}</span>
                  )}
                  <span className="mfs-thumb-n">{pad2(i + 1)}</span>
                  {ready ? <span className="mfs-thumb-dur">{dur.toFixed(1)}s</span> : null}
                  {ready ? <span className="mfs-thumb-play"><Icon name="play" sm /></span> : null}
                  {ready && stale ? <span className="mfs-thumb-flag">已改动</span> : null}
                </button>
                <div className="mfs-card-foot">
                  <div className="mfs-card-copy">
                    <strong title={title}>{title}</strong>
                    <small>{sub}</small>
                  </div>
                  <button
                    type="button" className="mfs-redo" disabled={working}
                    title={isFinal
                      ? "只重做这一镜的配音与字幕片段（其余镜头与配音缓存复用）"
                      : "只重做这一镜的静音片段（其余镜头不动）"}
                    onClick={() => void redoClip(s.id, isFinal ? "final" : "silent")}
                  >
                    <Icon name="refresh" sm />重做
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </div>
    );
  };

  /* ------------------------------ step 4 · 画面生成 ------------------------------ */

  const renderStepBase = () => {
    if (!job) return null;
    const shots = job.design.shots.filter((s) => !!s.scene);
    if (!shots.length || !flowOf(job).highlight.confirmedAt) {
      return (
        <section className="mf-panel">
          <div className="mf-empty">
            <span className="mf-empty-ic"><Icon name="film" /></span>
            <strong>还没有可渲染的 SVG 镜头</strong>
            <p>画面生成需要先完成前 3 步，并在第 3 步「画面配置」点击确认：解析 SVG → 图层编排 → 舞台 / 入场 / 高亮配置。</p>
            <button className="mf-btn primary" onClick={() => setStep(Math.min(3, pickStep(job)))}>去完成前置步骤</button>
          </div>
        </section>
      );
    }
    const dim = specDims(job.spec);
    const totalFrames = shots.reduce((sum, s) => sum + s.durationInFrames, 0);
    const totalSec = totalFrames / job.spec.fps;
    const out = job.base;
    const rendering = working && status.kind === "run";
    const clips: Record<string, ClipInfo> = job.clips || {};
    const readyCount = shots.filter((s) => !!clips[s.id]?.silentReady).length;
    const pct = shots.length ? Math.round((readyCount / shots.length) * 100) : 0;
    const allReady = shots.length > 0 && readyCount === shots.length;
    const playing = () => out.ready && setZoomPreview({ src: outUrl("base", out.renderedAt), title: "静音画面预览 · base.mp4", kind: "video" });
    const aspectClass = job.spec.aspect === "portrait" ? " is-portrait" : job.spec.aspect === "square" ? " is-square" : "";
    const voicePct = voiceCache && voiceCache.total > 0
      ? Math.min(100, Math.round(((voiceCache.prefetch.running ? voiceCache.prefetch.done : voiceCache.cached) * 100) / voiceCache.total))
      : 0;

    return (
      <section className="mf-panel mfs-stage">
        <div className="mfs-head">
          <div>
            <div className="mf-kicker">STEP 04 · 画面生成</div>
            <h2>渲染静音画面</h2>
            <p className="mf-sub">Remotion 逐帧绘制 SVG 矢量动画（舞台搭建 · 分层入场 · 逐层高亮）。按镜头出片段，先完成先预览，改动只重做对应镜头；全部就绪后自动无损拼成 base.mp4。</p>
          </div>
          {allReady && out.ready
            ? <span className="mf-pill ok"><Icon name="check" sm />base.mp4 已生成</span>
            : rendering
              ? <span className="mf-pill run">渲染中 {readyCount}/{shots.length}</span>
              : <span className="mf-pill wait">尚未生成</span>}
        </div>

        {renderSpecStrip()}

        <div className={"mfs-work" + (job.spec.aspect === "portrait" ? " is-portrait" : "")}>
          <div className="mfs-screen-wrap">
            <div
              className={"mfs-screen" + aspectClass}
              title={out.ready ? "双击放大预览" : undefined}
              onDoubleClick={out.ready ? playing : undefined}
            >
              {out.ready ? (
                <video
                  key={out.renderedAt} controls playsInline preload="metadata" src={outUrl("base", out.renderedAt)}
                  onLoadedMetadata={(e) => seekPoster(e.currentTarget)}
                />
              ) : (
                <div className="mfs-screen-empty">
                  <Icon name="film" />
                  <strong>{rendering ? `正在逐镜头渲染 ${readyCount}/${shots.length}` : "还没有静音画面"}</strong>
                  <span>
                    {rendering
                      ? "每完成一个镜头都会立即出现在下方分镜墙，可以先单独查看"
                      : "点击右侧「生成画面」，逐镜头渲染后自动拼接成 base.mp4"}
                  </span>
                </div>
              )}
              <span className="mfs-screen-tag">
                {out.ready ? <i /> : null}base.mp4 · 整片静音预览
              </span>
              {out.ready ? (
                <button
                  type="button" className="mfs-screen-zoom" title="放大预览"
                  onClick={(e) => { e.stopPropagation(); playing(); }}
                >
                  <Icon name="expand" sm />放大
                </button>
              ) : null}
            </div>
            <div className="mfs-screen-foot">
              <span>{dim.width} × {dim.height} · {job.spec.fps} fps · H.264</span>
              <span className="mf-mono">
                {out.ready
                  ? `${totalSec.toFixed(1)}s · ${fmtNum(totalFrames)} 帧 · ${fmtBytes(out.size)}`
                  : `${fmtNum(totalFrames)} 帧 · 预计 ${totalSec.toFixed(1)}s · ≈ ${((job.spec.bitrate * totalSec) / 8).toFixed(1)} MB`}
              </span>
            </div>
          </div>

          <aside className="mfs-side">
            <div className="mfs-progress">
              <div className="mfs-progress-head">
                <span>逐镜头进度</span>
                <strong>{readyCount}<em> / {shots.length} 镜</em></strong>
              </div>
              <div className="mfs-bar"><i style={{ width: `${pct}%` }} /></div>
              <div className="mfs-progress-meta">
                <span>
                  {allReady
                    ? (out.ready ? "全部镜头就绪，已拼成 base.mp4" : "全部镜头就绪，正在拼接 base.mp4…")
                    : `${shots.length - readyCount} 个镜头待渲染`}
                </span>
                <b>{pct}%</b>
              </div>
            </div>

            <div className="mfs-stats">
              <div><small>镜头数</small><b>{shots.length}</b></div>
              <div><small>总帧数</small><b>{fmtNum(totalFrames)}</b></div>
              <div><small>总时长</small><b>{totalSec.toFixed(1)}s</b></div>
            </div>

            <div className="mfs-cta">
              {out.ready ? (
                <>
                  <button className="mf-btn primary lg" disabled={working} onClick={() => setStep(5)}>
                    <Icon name="wave" sm />预览通过，去配音成片
                  </button>
                  <div className="mfs-cta-sub">
                    <button
                      className="mf-btn ghost sm"
                      onClick={() => void downloadOutput(outUrl("base", out.renderedAt), `${fileBase}-静音版.mp4`)}
                    >
                      <Icon name="download" sm />下载 base.mp4
                    </button>
                    <button
                      className="mf-btn ghost sm" disabled={working} onClick={() => void generateBase()}
                      title="只重做有改动的镜头，其余片段直接复用"
                    >
                      <Icon name="refresh" sm />{rendering ? "渲染中…" : "更新画面"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button className="mf-btn primary lg" disabled={working} onClick={() => void generateBase()}>
                    <Icon name="spark" sm />{rendering ? "正在渲染…" : "生成画面"}
                  </button>
                  <div className="mfs-cta-sub">
                    <span className="mfs-cta-hint">
                      {rendering ? "完成一个镜头即可先看，无需等整片渲染完" : "逐镜头渲染 · 完成一个即可先预览"}
                    </span>
                  </div>
                </>
              )}
            </div>

            {voiceCache?.engine === "voicebox" && voiceCache.total > 0 ? (
              <div className="mfs-cache">
                <div className="mfs-cache-head">
                  <span><Icon name="wave" sm />后台配音缓存</span>
                  <b>
                    {voiceCache.prefetch.running
                      ? `生成中 ${voiceCache.prefetch.done}/${voiceCache.prefetch.total}`
                      : `已就绪 ${voiceCache.cached}/${voiceCache.total} 句`}
                  </b>
                </div>
                <div className="mfs-bar thin"><i style={{ width: `${voicePct}%` }} /></div>
                <small>
                  {voiceCache.pending === 0
                    ? "配音已全部预先合成，到第 5 步零等待。"
                    : "渲染画面的同时在后台提前合成配音，第 5 步可直接复用。"}
                </small>
              </div>
            ) : null}
          </aside>
        </div>

        {renderStoryboard("silent")}

        {renderConsole()}
      </section>
    );
  };

  /* ------------------------------ step 5 · 配音成片 ------------------------------ */

  const renderStepFinal = () => {
    if (!job) return null;
    const out = job.base;
    if (!out.ready) {
      return (
        <section className="mf-panel">
          <div className="mf-empty">
            <span className="mf-empty-ic"><Icon name="wave" /></span>
            <strong>请先完成静音画面</strong>
            <p>配音成片会把语音叠加到静音画面上并把字幕烧录进画面，所以需要先在第 4 步生成并预览静音画面。</p>
            <button className="mf-btn primary" onClick={() => setStep(4)}>去生成静音画面</button>
          </div>
        </section>
      );
    }
    const dim = specDims(job.spec);
    const shots = job.design.shots.filter((s) => !!s.scene);
    const totalSec = shots.reduce((sum, s) => sum + s.durationInFrames, 0) / job.spec.fps;
    const voices = voiceStatus?.voices || [];
    const selectedKey = job.voice.voiceKey || voices[0]?.key || "";
    const selectedVoice = voices.find((v) => v.key === selectedKey);
    const lines = job.voice.lines;
    const vo = job.voiceover;
    const fin = job.final;
    const needConsent = selectedVoice?.engine === "voicebox" && !consent;
    const canFinal = !!selectedVoice && lines.length > 0 && !needConsent;
    const generating = working && status.kind === "run";
    const clips: Record<string, ClipInfo> = job.clips || {};
    const readyCount = shots.filter((s) => !!clips[s.id]?.previewReady).length;
    const pct = shots.length ? Math.round((readyCount / shots.length) * 100) : 0;
    const allReady = shots.length > 0 && readyCount === shots.length;
    const playing = () => fin.ready && setZoomPreview({ src: outUrl("final", fin.renderedAt), title: "成片预览 · final.mp4", kind: "video" });
    const aspectClass = job.spec.aspect === "portrait" ? " is-portrait" : job.spec.aspect === "square" ? " is-square" : "";
    const voicePct = voiceCache && voiceCache.total > 0
      ? Math.min(100, Math.round(((voiceCache.prefetch.running ? voiceCache.prefetch.done : voiceCache.cached) * 100) / voiceCache.total))
      : 0;

    return (
      <section className="mf-panel mfs-stage">
        <div className="mfs-head">
          <div>
            <div className="mf-kicker">STEP 05 · 配音成片</div>
            <h2>配音与字幕成片</h2>
            <p className="mf-sub">选好音色后逐镜头生成「画面 + 字幕 + 配音」的最终片段：每镜一就绪就能预览，节奏或字幕不对只重做那一镜；全部完成后自动无损拼接并混音输出 final.mp4。</p>
          </div>
          {fin.ready
            ? <span className="mf-pill ok"><Icon name="check" sm />final.mp4 已生成</span>
            : generating
              ? <span className="mf-pill run">生成中 {readyCount}/{shots.length}</span>
              : <span className="mf-pill wait">尚未生成</span>}
        </div>

        {renderSpecStrip()}

        <div className="mfs-voice-band">
          <div className="mfs-vb-head">
            <strong><Icon name="wave" sm />配音设置</strong>
            <span>
              {voiceStatus?.voicebox?.available
                ? `Voicebox 已连接 · ${voices.length} 个音色`
                : `Voicebox 未启动 · 在线语音 · ${voices.length} 个音色`}
            </span>
            <button className="mf-btn sm ghost" disabled={working} onClick={() => void refreshVoices()}>
              <Icon name="refresh" sm />刷新音色
            </button>
          </div>
          <div className="mfs-vb-voices">
            {voices.map((v) => (
              <button
                key={v.key} className={"mfs-vb-voice" + (v.key === selectedKey ? " on" : "")} disabled={working}
                onClick={() => { if (v.key !== selectedKey) void saveVoice({ voiceKey: v.key }); }}
              >
                <span className="mf-radio" />
                <span className="mfs-vb-vcopy"><strong>{v.name}</strong><small>{v.sub}</small></span>
              </button>
            ))}
            {!voices.length ? (
              <div className="mfs-vb-empty">
                <Icon name="info" sm />未检测到可用音色：请先启动本机 Voicebox（127.0.0.1:{voiceStatus?.voicebox?.port || 17493}），或确认在线语音 edge-tts 可用后刷新。
              </div>
            ) : null}
          </div>
          <div className="mfs-vb-opts">
            <label className="mfs-vb-opt">
              <span>语速</span>
              <input
                type="range" min={0.7} max={1.4} step={0.05} value={speed} disabled={working}
                onChange={(e) => setSpeed(Number(e.target.value))}
                onMouseUp={() => void commitSpeed()}
                onTouchEnd={() => void commitSpeed()}
                onKeyUp={() => void commitSpeed()}
                onBlur={() => void commitSpeed()}
              />
              <b>{speed.toFixed(2)}×</b>
            </label>
            <label className="mfs-vb-opt">
              <span>字幕样式</span>
              <select
                className="mf-select" value={job.voice.subtitleStyle || "classic"} disabled={working}
                onChange={(e) => void saveVoice({ subtitleStyle: e.target.value })}
              >
                {SUBTITLES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>
            <label className="mfs-vb-consent">
              <input type="checkbox" checked={consent} disabled={working} onChange={(e) => setConsent(e.target.checked)} />
              我拥有所选录音，或已获得录音者授权使用其音色
            </label>
          </div>
        </div>

        <div className={"mfs-work" + (job.spec.aspect === "portrait" ? " is-portrait" : "")}>
          <div className="mfs-screen-wrap">
            <div
              className={"mfs-screen" + aspectClass}
              title={fin.ready ? "双击放大预览" : undefined}
              onDoubleClick={fin.ready ? playing : undefined}
            >
              {fin.ready ? (
                <video
                  key={fin.renderedAt} controls playsInline preload="metadata" src={outUrl("final", fin.renderedAt)}
                  onLoadedMetadata={(e) => seekPoster(e.currentTarget)}
                />
              ) : (
                <div className="mfs-screen-empty">
                  <Icon name="wave" />
                  <strong>{generating ? `正在逐镜头生成成片 ${readyCount}/${shots.length}` : "成片尚未生成"}</strong>
                  <span>
                    {generating
                      ? "每完成一个镜头都会立即出现在下方分镜墙，可以先播放最终效果"
                      : "在上方选好音色后点击右侧「生成成片」，逐镜头出片"}
                  </span>
                </div>
              )}
              <span className="mfs-screen-tag">{fin.ready ? <i /> : null}final.mp4 · 最终成片</span>
              {fin.ready ? (
                <button
                  type="button" className="mfs-screen-zoom" title="放大预览"
                  onClick={(e) => { e.stopPropagation(); playing(); }}
                >
                  <Icon name="expand" sm />放大
                </button>
              ) : null}
            </div>
            <div className="mfs-screen-foot">
              <span>{dim.width} × {dim.height} · {job.spec.fps} fps · H.264 · AAC 192k · 硬字幕</span>
              <span className="mf-mono">
                {fin.ready
                  ? `${fin.duration.toFixed(1)}s · ${fmtBytes(fin.size)}`
                  : `预计 ${vo.ready ? vo.duration.toFixed(1) + "s" : totalSec.toFixed(1) + "s"}`}
              </span>
            </div>
          </div>

          <aside className="mfs-side">
            <div className="mfs-progress">
              <div className="mfs-progress-head">
                <span>逐镜头成片进度</span>
                <strong>{readyCount}<em> / {shots.length} 镜</em></strong>
              </div>
              <div className="mfs-bar"><i style={{ width: `${pct}%` }} /></div>
              <div className="mfs-progress-meta">
                <span>
                  {allReady
                    ? (fin.ready ? "全部镜头就绪，已拼成 final.mp4" : "全部镜头就绪，正在拼接 final.mp4…")
                    : `${shots.length - readyCount} 个镜头待生成`}
                </span>
                <b>{pct}%</b>
              </div>
            </div>

            <div className="mfs-stats">
              <div><small>旁白句数</small><b>{lines.length}</b></div>
              <div><small>字幕条数</small><b>{vo.subtitleCount || lines.length}</b></div>
              <div><small>成片时长</small><b>{fin.ready ? fin.duration.toFixed(1) + "s" : "待生成"}</b></div>
            </div>

            <div className="mfs-cta">
              {fin.ready ? (
                <>
                  <button className="mf-btn primary lg" onClick={() => void downloadOutput(outUrl("final", fin.renderedAt), `${fileBase}-成片.mp4`)}>
                    <Icon name="download" sm />下载成片 MP4
                  </button>
                  <div className="mfs-cta-sub">
                    <button className="mf-btn ghost sm" onClick={() => void downloadOutput(subtitleUrl(), `${fileBase}-字幕.srt`)}>
                      <Icon name="doc" sm />字幕 SRT
                    </button>
                    <button className="mf-btn ghost sm" onClick={() => void downloadOutput(outUrl("voice", vo.synthesizedAt || "1"), `${fileBase}-配音.wav`)}>
                      <Icon name="wave" sm />配音 WAV
                    </button>
                    <button className="mf-btn ghost sm" disabled={working || !canFinal} onClick={() => void generateFinal()}>
                      <Icon name="refresh" sm />{generating ? "生成中…" : "重新生成"}
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <button className="mf-btn primary lg" disabled={working || !canFinal} onClick={() => void generateFinal()}>
                    <Icon name="wave" sm />{generating ? "正在生成…" : "生成成片"}
                  </button>
                  <div className="mfs-cta-sub">
                    <button className="mf-btn ghost sm" disabled={working} onClick={() => setStep(4)}>返回画面预览</button>
                    <span className="mfs-cta-hint">
                      {needConsent ? "请先勾选音色使用授权" : !lines.length ? "请回到第 3 步填写旁白" : "逐镜头配音 · 完成一个即可先预览"}
                    </span>
                  </div>
                </>
              )}
            </div>

            {voiceCache?.engine === "voicebox" && lines.length > 0 ? (
              <div className="mfs-cache">
                <div className="mfs-cache-head">
                  <span><Icon name="wave" sm />配音缓存</span>
                  <b>
                    {voiceCache.prefetch.running
                      ? `生成中 ${voiceCache.prefetch.done}/${voiceCache.prefetch.total}`
                      : `已就绪 ${voiceCache.cached}/${voiceCache.total} 句`}
                  </b>
                </div>
                <div className="mfs-bar thin"><i style={{ width: `${voicePct}%` }} /></div>
                <div className="mfs-cache-foot">
                  <small>
                    {voiceCache.prefetch.error
                      ? voiceCache.prefetch.error
                      : voiceCache.pending === 0
                        ? "配音已全部预生成，成片时零等待。"
                        : "已生成的语音按音色与文本缓存，改字幕或重跑不重复合成。"}
                  </small>
                  <button
                    className="mf-btn sm ghost"
                    disabled={working || voiceCache.prefetch.running || voiceCache.pending === 0}
                    onClick={() => void prefetchVoice()}
                  >
                    <Icon name="wave" sm />{voiceCache.prefetch.running ? "预生成中…" : "提前生成"}
                  </button>
                </div>
              </div>
            ) : null}
          </aside>
        </div>

        {renderStoryboard("final")}

        {renderConsole()}
      </section>
    );
  };

  /* ------------------------------ rail ------------------------------ */

  /** 任务控制台：仅第 4 步「画面生成」与第 5 步「配音成片」展示，放在左侧镜头时间轴下方整宽显示 */
  const renderConsole = () => {
    const running = !!task?.running || status.kind === "run";
    const consoleClass = "mf-console-status" + (running ? " is-run" : status.kind === "err" && !busy ? " is-error" : "");
    const consoleText = running ? (task?.phase || status.text) : status.kind === "err" ? "出错" : "就绪";
    const taskLines = (task?.log || "").split("\n").filter(Boolean);
    const empty = taskLines.length === 0 && uiLog.length === 0;
    return (
      <section className={"mf-console" + (running ? " is-run" : "")} aria-label="任务控制台">
        <div className="mf-rail-head">
          <strong><Icon name="terminal" />任务控制台</strong>
          <small className="mf-console-sub">Remotion 渲染与合成实时日志</small>
          <span className={consoleClass}><i />{consoleText}</span>
        </div>
        <div className={"mf-console-log" + (empty ? " is-empty" : "")} ref={consoleRef}>
          {empty ? (
            "任务日志将在这里实时显示。"
          ) : (
            <>
              {taskLines.map((line, i) => <div key={"t" + i} className={logClass(line)}>{line}</div>)}
              {uiLog.map((line, i) => <div key={"u" + i} className={line.cls}>[{line.time}] {line.text}</div>)}
            </>
          )}
        </div>
        <div className="mf-console-foot">
          <span>任务：{running ? (task?.phase || status.text) : status.text}</span>
          <span>{empty ? "本地 · 127.0.0.1" : `共 ${taskLines.length + uiLog.length} 行 · 本地 127.0.0.1`}</span>
        </div>
      </section>
    );
  };

  const renderRail = () => {
    const spec: Spec = job?.spec || { aspect: "portrait", resolution: "1080p", fps: 30, bitrate: 8 };
    const target = job ? Number(job.targetDuration) || 45 : 45;
    const frames = Math.round(target * spec.fps);
    const estMB = ((spec.bitrate + 0.192) * target) / 8;

    return (
      <aside className="mf-rail">
        <section className="mf-card">
          <div className="mf-rail-head">
            <strong><Icon name="sliders" />输出规格</strong>
            <small>对画面与成片同时生效</small>
          </div>
          <div className="mf-spec-rows">
            <div className="mf-spec-row">
              <label>画幅</label>
              <div className="mf-seg sm">
                {ASPECTS.map((a) => (
                  <button
                    key={a.value} className={spec.aspect === a.value ? "on" : ""} disabled={!job || working}
                    onClick={() => { if (job && spec.aspect !== a.value) void updateSpec({ aspect: a.value }); }}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="mf-spec-row">
              <label>分辨率</label>
              <select className="mf-select" value={spec.resolution} disabled={!job || working} onChange={(e) => void updateSpec({ resolution: e.target.value })}>
                {RESOLUTIONS.map((r) => {
                  const d = specDims({ ...spec, resolution: r.value });
                  return <option key={r.value} value={r.value}>{d.width} × {d.height}（{r.label}）</option>;
                })}
              </select>
            </div>
            <div className="mf-spec-row">
              <label>帧率</label>
              <div className="mf-seg sm">
                {[30, 60].map((f) => (
                  <button
                    key={f} className={spec.fps === f ? "on" : ""} disabled={!job || working}
                    onClick={() => { if (job && spec.fps !== f) void updateSpec({ fps: f }); }}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>
            <div className="mf-spec-row">
              <label>视频码率</label>
              <select
                className="mf-select" value={spec.bitrate} disabled={!job || working}
                onChange={(e) => void updateSpec({ bitrate: Number(e.target.value) })}
              >
                {BITRATES.map((b) => <option key={b.value} value={b.value}>{b.label}</option>)}
              </select>
            </div>
            <div className="mf-spec-row">
              <label>编码格式</label>
              <span className="mf-val"><span className="mf-mono">H.264</span> · MP4</span>
            </div>
            <div className="mf-spec-row">
              <label>音频</label>
              <span className="mf-val"><span className="mf-mono">AAC 192k</span> · 48 kHz</span>
            </div>
            <div className="mf-spec-row">
              <label>字幕</label>
              <span className="mf-val">硬字幕烧录</span>
            </div>
          </div>
          <div className="mf-est">
            <div className="mf-est-row"><span>计划成片时长</span><strong>{fmtClock(target)}</strong></div>
            <div className="mf-est-row"><span>总帧数</span><strong>{fmtNum(frames)} 帧</strong></div>
            <div className="mf-est-row"><span>预计文件大小</span><strong>≈ {estMB.toFixed(1)} MB</strong></div>
            <div className="mf-est-bar"><i style={{ width: `${Math.min(100, Math.round((target / 120) * 100))}%` }} /></div>
          </div>
        </section>
      </aside>
    );
  };

  /* ------------------------------ render ------------------------------ */

  /** 五步页面：1 解析 SVG / 2 图层编排 / 3 画面配置（舞台+入场+高亮）/ 4 画面生成 / 5 配音成片 */
  const isDone = (n: number) => {
    if (!job) return false;
    if (n === 1) return !!stageState("read").confirmedAt;
    if (n === 2) return !!stageState("scene").confirmedAt;
    if (n === 3) return VISUAL_STAGES.every((s) => !!stageState(s).confirmedAt);
    if (n === 4) return !!job.base?.ready;
    return !!job.final?.ready;
  };
  const canGo = (n: number) => {
    if (n === 1) return true;
    if (!job) return false;
    if (n === 2) return !!stageState("read").confirmedAt;
    if (n === 3) return !!stageState("scene").confirmedAt;
    if (n === 4) return VISUAL_STAGES.every((s) => !!stageState(s).confirmedAt);
    return !!job.base?.ready;
  };

  return (
    <div className="mf-root">
      <div className="mf-page">
        <div className="mf-head">
          <div>
            <div className="mf-kicker">MATERIAL FILM · SVG REBUILD</div>
            <h1>素材成片 · SVG 矢量重构</h1>
            <p>解析 SVG → 图层编排 → 画面配置（舞台 · 入场 · 高亮） → 画面生成 → 配音成片</p>
          </div>
          <div className="mf-head-tools">
            <select
              className="mf-project-select" value={job?.id || ""} disabled={working}
              onChange={(e) => { const id = e.target.value; if (id) void switchProject(id); }}
            >
              {!projects.length ? <option value="">暂无项目</option> : null}
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {showNew ? (
              <div className="mf-newbox">
                <input
                  className="mf-input" value={newName} maxLength={80} autoFocus placeholder="新项目名称" disabled={busy}
                  onChange={(e) => setNewName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newName.trim()) void createProject();
                    if (e.key === "Escape") { setShowNew(false); setNewName(""); }
                  }}
                />
                <button className="mf-btn primary sm" style={{ height: 34 }} disabled={busy || !newName.trim()} onClick={() => void createProject()}>创建</button>
                <button className="mf-btn ghost sm" style={{ height: 34 }} disabled={busy} onClick={() => { setShowNew(false); setNewName(""); }}>取消</button>
              </div>
            ) : (
              <button className="mf-btn ghost" disabled={busy} onClick={() => setShowNew(true)}>
                <Icon name="plus" sm />新建项目
              </button>
            )}
            {job ? (
              <span className="mf-saved">
                <Icon name="check" sm />{job.updatedAt ? `已自动保存 ${fmtTime(job.updatedAt)}` : "项目已载入"}
              </span>
            ) : null}
          </div>
        </div>

        <div className="mf-stepper">
          {STEPS.map((item, idx) => (
            <Fragment key={item.n}>
              {idx > 0 ? <span className="mf-step-sep"><Icon name="chev" sm /></span> : null}
              <button
                className={"mf-step" + (step === item.n ? " is-active" : "") + (isDone(item.n) && step !== item.n ? " is-done" : "")}
                disabled={!canGo(item.n)} onClick={() => setStep(item.n)}
                title={canGo(item.n) ? "" : "请先完成并确认上一步"}
              >
                <span className="mf-step-dot">{item.n}</span>
                <span className="mf-step-copy"><strong>{item.title}</strong><small>{item.sub}</small></span>
              </button>
            </Fragment>
          ))}
        </div>

        <div className={"mf-layout" + (step >= 4 ? " is-wide" : "")}>
          <div className="mf-main">
            {!job ? (
              <section className="mf-panel">
                <div className="mf-empty">
                  <span className="mf-empty-ic"><Icon name="spark" /></span>
                  <strong>还没有素材成片项目</strong>
                  <p>点击「新建项目」，上传要先转成视频的 SVG 源文件：先解析出可编排的图层分组，再调整图层顺序与名称、搭建矢量舞台、设计分层入场与逐层高亮，确认每一步后渲染成片。</p>
                  <button className="mf-btn primary" onClick={() => setShowNew(true)}>
                    <Icon name="plus" sm />新建项目
                  </button>
                </div>
              </section>
            ) : step === 1 ? (
              renderStepRead()
            ) : step === 2 ? (
              renderStepScene()
            ) : step === 3 ? (
              renderStepVisual()
            ) : step === 4 ? (
              renderStepBase()
            ) : (
              renderStepFinal()
            )}
          </div>
          {step >= 4 ? null : renderRail()}
        </div>

        {zoomPreview ? (
          <div className="mf-overlay" onClick={() => setZoomPreview(null)} role="dialog" aria-modal="true" aria-label="放大预览">
            <div className="mf-overlay-bar">
              <strong>{zoomPreview.title}</strong>
              <button className="mf-btn sm ghost" onClick={() => setZoomPreview(null)}>
                <Icon name="shrink" sm />缩小返回 <span className="mf-esc">Esc</span>
              </button>
            </div>
            <div className="mf-overlay-stage" onClick={(e) => e.stopPropagation()}>
              {zoomPreview.kind === "image" ? (
                <img src={zoomPreview.src} alt={zoomPreview.title} />
              ) : (
                <video key={zoomPreview.src} controls autoPlay playsInline src={zoomPreview.src} />
              )}
            </div>
            <div className="mf-overlay-hint">点击空白处、按 Esc 或点右上角「缩小返回」即可回到页面</div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
