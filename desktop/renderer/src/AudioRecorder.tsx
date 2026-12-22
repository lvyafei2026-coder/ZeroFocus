import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createApi } from "./apiClient";
import "./audioStudio.css";

type AudioClip = { name: string; size: number; mtime: number; dur: number };
type RecState = "idle" | "rec" | "paused";
type PlayState = { name: string | null; playing: boolean; t: number; dur: number };

const N_BARS = 84;

const ICONS = {
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7"/></svg>',
  micBig: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8.5 21h7"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4.5" width="4.2" height="15" rx="1.3"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.3"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 0 0-14.3-4.9L4 8m0-4v4h4M4 13a8 8 0 0 0 14.3 4.9L20 16m0 4v-4h-4"/></svg>',
  upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4m0 0L7 9m5-5 5 5"/><path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/></svg>',
};

function Ico({ html }: { html: string }) {
  return <span style={{ display: "contents" }} dangerouslySetInnerHTML={{ __html: html }} />;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const pad2 = (n: number) => String(n).padStart(2, "0");

function fmtTimer(s: number) {
  s = Math.max(0, s || 0);
  return `${pad2(Math.floor(s / 60))}:${pad2(Math.floor(s % 60))}.${Math.floor((s * 10) % 10)}`;
}
function fmtShort(s: number) {
  s = Math.max(0, s || 0);
  return `${pad2(Math.floor(s / 60))}:${pad2(Math.floor(s % 60))}`;
}
function fmtSize(bytes: number) {
  const kb = bytes / 1024;
  if (kb >= 1024) return `${(kb / 1024).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(kb))} KB`;
}
function cleanTitle(name: string) {
  let t = (name || "音频").replace(/\.[^.]+$/, "") || "音频";
  if (t.length > 22) t = `${t.slice(0, 21)}…`;
  return t;
}
function titleFromMtime(sec: number) {
  const d = new Date(sec * 1000);
  return `录音 ${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}
function displayTitle(c: AudioClip) {
  if (/^录音[_-]?\d+/.test(c.name)) return titleFromMtime(c.mtime);
  return cleanTitle(c.name);
}
function hashStr(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function genBars(seed: number, n: number) {
  let s = (seed >>> 0) || 1;
  const rnd = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const out: number[] = [];
  let env = 0.35 + rnd() * 0.4;
  for (let i = 0; i < n; i++) {
    if (rnd() < 0.14) env = 0.14 + rnd() * 0.22;
    else if (rnd() < 0.3) env = 0.58 + rnd() * 0.42;
    env = clamp(env + (rnd() - 0.5) * 0.3, 0.1, 1);
    out.push(clamp(env * (0.6 + rnd() * 0.4), 0.06, 1));
  }
  return out;
}
function resample(arr: number[], n: number) {
  const out: number[] = [];
  if (!arr.length) return Array.from({ length: n }, (_, i) => 0.12 + 0.1 * Math.abs(Math.sin(i * 0.6)));
  for (let i = 0; i < n; i++) {
    const p = (i / (n - 1)) * (arr.length - 1);
    const a = Math.floor(p);
    const b = Math.min(arr.length - 1, a + 1);
    const f = p - a;
    out.push(arr[a] * (1 - f) + arr[b] * f);
  }
  return out;
}

const GUIDE = [
  ["录制或导入", "录音或上传后，音频会自动保存到右侧音频库。"],
  ["选择旁白来源", "回到「视频精剪」，在出片设置的「声音来源」中选中这段音频。"],
  ["生成成片", "成片会用该音频替换视频原声，自动字幕也按它识别。"],
  ["恢复原声", "想用回视频原声，把声音来源切回「原声（视频原音）」即可。"],
] as const;

export default function AudioRecorder({ servicePort }: { servicePort: number }) {
  const api = useMemo(() => createApi(servicePort), [servicePort]);
  const base = api.base;

  /* ---------------- ui state ---------------- */
  const [clips, setClips] = useState<AudioClip[]>([]);
  const [query, setQuery] = useState("");
  const [activeName, setActiveNameState] = useState<string | null>(null);
  const [waves, setWaves] = useState<Record<string, number[]>>({});
  const [recState, setRecState] = useState<RecState>("idle");
  const [recT, setRecT] = useState(0);
  const [saving, setSaving] = useState(false);
  const [play, setPlay] = useState<PlayState>({ name: null, playing: false, t: 0, dur: 0 });
  const [toastMsg, setToastMsg] = useState("");
  const [toastShow, setToastShow] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [refreshSpin, setRefreshSpin] = useState(false);

  /* ---------------- refs mirrored for the rAF loop ---------------- */
  const clipsRef = useRef<AudioClip[]>([]);
  const activeNameRef = useRef<string | null>(null);
  const wavesRef = useRef<Record<string, number[]>>({});
  const recStateRef = useRef<RecState>("idle");
  const playRef = useRef<PlayState>({ name: null, playing: false, t: 0, dur: 0 });
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const mountedRef = useRef(true);

  /* ---------------- recorder refs ---------------- */
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const tdBufRef = useRef<Uint8Array | null>(null);
  const recBarsRef = useRef<number[]>([]);
  const recEnvRef = useRef(0.5);
  const recTRef = useRef(0);
  const recTenthRef = useRef(-1);
  const recAccRef = useRef(0);
  const cancelRef = useRef<"" | "discard" | "short">("");
  const playTenthRef = useRef(-1);
  const lastFrameRef = useRef(0);
  const toastTimer = useRef<number | null>(null);

  const showToast = useCallback((msg: string) => {
    setToastMsg(msg);
    setToastShow(true);
    if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToastShow(false), 2400);
  }, []);

  const setRecPhase = useCallback((s: RecState) => {
    recStateRef.current = s;
    setRecState(s);
  }, []);

  /* ---------------- data loading ---------------- */
  const ensureWaves = useCallback(
    async (list: AudioClip[]) => {
      const missing = list.filter((c) => !wavesRef.current[c.name]);
      if (!missing.length) return;
      const found: Record<string, number[]> = {};
      await Promise.all(
        missing.map(async (c) => {
          try {
            const r = await api.get<{ ok: boolean; bars: number[] }>(`/api/audio/wave?name=${encodeURIComponent(c.name)}`);
            if (r && r.ok && Array.isArray(r.bars) && r.bars.length) found[c.name] = r.bars;
          } catch {
            /* fall back to decorative bars in render */
          }
        }),
      );
      if (!mountedRef.current || !Object.keys(found).length) return;
      wavesRef.current = { ...wavesRef.current, ...found };
      setWaves(wavesRef.current);
    },
    [api],
  );

  const fetchClips = useCallback(async () => {
    const data = await api.get<{ clips: AudioClip[] }>("/api/audio/list");
    const list = data.clips || [];
    clipsRef.current = list;
    setClips(list);
    const prevActive = activeNameRef.current;
    if (prevActive && list.some((c) => c.name === prevActive)) {
      /* keep */
    } else {
      const next = list[0]?.name ?? null;
      activeNameRef.current = next;
      setActiveNameState(next);
    }
    void ensureWaves(list);
    return list;
  }, [api, ensureWaves]);

  const load = useCallback(async () => {
    try {
      await fetchClips();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "读取音频库失败");
    }
  }, [fetchClips, showToast]);

  /* ---------------- playback ---------------- */
  const endPlay = useCallback(() => {
    const au = audioRef.current;
    if (au) {
      try {
        au.onended = null;
        au.pause();
      } catch {
        /* ignore */
      }
    }
    const pl = playRef.current;
    pl.playing = false;
    pl.t = pl.dur > 0 ? pl.dur : 0;
    playTenthRef.current = -1;
    setPlay({ ...pl });
  }, []);

  const stopPlay = useCallback(() => {
    const au = audioRef.current;
    if (au) {
      try {
        au.onended = null;
        au.pause();
      } catch {
        /* ignore */
      }
    }
    audioRef.current = null;
    playRef.current = { name: null, playing: false, t: 0, dur: 0 };
    playTenthRef.current = -1;
    setPlay({ ...playRef.current });
  }, []);

  const startPlay = useCallback((name: string, fromT = 0) => {
    const clip = clipsRef.current.find((c) => c.name === name);
    if (!clip) return;
    stopPlay();
    const au = new Audio(`${base}/api/audio/file?name=${encodeURIComponent(name)}`);
    au.preload = "auto";
    audioRef.current = au;
    let dur = clip.dur > 0 ? clip.dur : 0;
    if (!dur) {
      au.addEventListener("loadedmetadata", () => {
        const d = au.duration;
        if (isFinite(d) && d > 0 && playRef.current.name === name) {
          playRef.current.dur = d;
          setPlay({ ...playRef.current });
        }
      });
    }
    au.onended = () => endPlay();
    if (fromT > 0) {
      try {
        au.currentTime = fromT;
      } catch {
        /* ignore */
      }
    }
    playRef.current = { name, playing: true, t: fromT, dur };
    playTenthRef.current = -1;
    setPlay({ ...playRef.current });
    au.play().catch(() => {
      /* blocked or failed: revert to idle */
      if (playRef.current.name === name) endPlay();
    });
  }, [base, endPlay, stopPlay]);

  const pausePlay = useCallback(() => {
    const au = audioRef.current;
    if (au) {
      try {
        au.pause();
      } catch {
        /* ignore */
      }
    }
    playRef.current.playing = false;
    setPlay({ ...playRef.current });
  }, []);

  const resumePlay = useCallback(() => {
    const pl = playRef.current;
    if (!pl.name) return;
    if (pl.dur > 0 && pl.t >= pl.dur - 0.03) {
      startPlay(pl.name, 0);
      return;
    }
    pl.playing = true;
    audioRef.current?.play().catch(() => {
      pl.playing = false;
      setPlay({ ...pl });
    });
    setPlay({ ...pl });
  }, [startPlay]);

  const togglePlay = useCallback((name: string) => {
    if (playRef.current.name === name) {
      if (playRef.current.playing) pausePlay();
      else resumePlay();
    } else {
      startPlay(name, 0);
    }
  }, [pausePlay, resumePlay, startPlay]);

  const seekAudio = useCallback((name: string, e: React.MouseEvent<HTMLDivElement>) => {
    const clip = clipsRef.current.find((c) => c.name === name);
    if (!clip) return;
    const pl = playRef.current;
    const dur = pl.name === name && pl.dur > 0 ? pl.dur : clip.dur;
    if (!(dur > 0)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const t = Math.round(ratio * dur * 100) / 100;
    if (pl.name === name) {
      pl.t = t;
      if (audioRef.current) {
        try {
          audioRef.current.currentTime = t;
        } catch {
          /* ignore */
        }
      }
      setPlay({ ...pl });
    } else {
      startPlay(name, t);
    }
  }, [startPlay]);

  /* ---------------- recording ---------------- */
  const releaseCapture = useCallback(() => {
    if (recorderRef.current) {
      recorderRef.current.ondataavailable = null;
      recorderRef.current.onstop = null;
      recorderRef.current.onerror = null;
      recorderRef.current = null;
    }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    const ctx = audioCtxRef.current;
    audioCtxRef.current = null;
    analyserRef.current = null;
    tdBufRef.current = null;
    if (ctx) void ctx.close().catch(() => undefined);
  }, []);

  const resetRec = useCallback(() => {
    recBarsRef.current = [];
    recEnvRef.current = 0.5;
    recTRef.current = 0;
    recTenthRef.current = -1;
    recAccRef.current = 0;
    setRecT(0);
    setRecPhase("idle");
  }, [setRecPhase]);

  const uploadBlob = useCallback(async (blob: Blob, name: string) => {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取音频数据失败"));
      reader.readAsDataURL(blob);
    });
    const result = await api.post<{ ok: boolean; err?: string; name: string; dur: number }>("/api/audio/upload", { data, name });
    if (!result.ok) throw new Error(result.err || "音频保存失败");
    return result;
  }, [api]);

  const startRec = useCallback(async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      showToast("当前环境不支持麦克风录音，请检查系统麦克风权限");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
      const mime = candidates.find((type) => MediaRecorder.isTypeSupported(type)) || "";
      chunksRef.current = [];
      cancelRef.current = "";
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        const reason = cancelRef.current;
        releaseCapture();
        resetRec();
        showToast(reason === "discard" ? "已放弃本次录音" : "录音过程发生错误，请检查麦克风设备");
      };
      recorder.onstop = async () => {
        const reason = cancelRef.current;
        const type = recorder.mimeType || mime || "audio/webm";
        const ext = type.includes("mp4") ? ".m4a" : type.includes("ogg") ? ".ogg" : ".webm";
        const blob = new Blob(chunksRef.current, { type });
        chunksRef.current = [];
        releaseCapture();
        if (reason) {
          resetRec();
          showToast(reason === "short" ? "录音太短（不足 0.5 秒），已丢弃" : "已放弃本次录音");
          return;
        }
        if (!blob.size) {
          resetRec();
          showToast("录音为空，请重试");
          return;
        }
        try {
          const result = await uploadBlob(blob, `录音${ext}`);
          if (!mountedRef.current) return;
          const list = await fetchClips();
          const saved = list.find((c) => c.name === result.name);
          activeNameRef.current = result.name;
          setActiveNameState(result.name);
          resetRec();
          showToast(`已保存到音频库：${saved ? displayTitle(saved) : result.name}`);
        } catch (error) {
          resetRec();
          showToast(error instanceof Error ? error.message : "保存录音失败");
        } finally {
          if (mountedRef.current) setSaving(false);
        }
      };
      recorder.start(200);
      recBarsRef.current = [];
      recEnvRef.current = 0.5;
      recTRef.current = 0;
      recTenthRef.current = -1;
      recAccRef.current = 0;
      setRecT(0);
      try {
        const ctx = new AudioContext();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 1024;
        analyser.smoothingTimeConstant = 0.55;
        source.connect(analyser);
        audioCtxRef.current = ctx;
        analyserRef.current = analyser;
        tdBufRef.current = new Uint8Array(analyser.fftSize);
        void ctx.resume().catch(() => undefined);
      } catch {
        /* recording can continue without the live visualizer */
      }
      if (playRef.current.name) stopPlay();
      setRecPhase("rec");
    } catch (error) {
      releaseCapture();
      resetRec();
      const detail = error instanceof Error ? error.message : String(error);
      showToast(`无法访问麦克风：${detail}`);
    }
  }, [fetchClips, releaseCapture, resetRec, setRecPhase, showToast, stopPlay, uploadBlob]);

  const pauseRec = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state === "recording") {
      try {
        recorder.pause();
      } catch {
        return;
      }
      setRecPhase("paused");
    }
  }, [setRecPhase]);

  const resumeRec = useCallback(() => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state === "paused") {
      try {
        recorder.resume();
      } catch {
        return;
      }
      setRecPhase("rec");
    }
  }, [setRecPhase]);

  const discardRec = useCallback(() => {
    const recorder = recorderRef.current;
    cancelRef.current = "discard";
    if (recorder && recorder.state !== "inactive") {
      try {
        recorder.stop();
      } catch {
        /* ignore */
      }
    } else {
      releaseCapture();
      resetRec();
      showToast("已放弃本次录音");
    }
  }, [releaseCapture, resetRec, showToast]);

  const stopAndSave = useCallback(() => {
    const recorder = recorderRef.current;
    if (!recorder || recorder.state === "inactive") return;
    if (recTRef.current < 0.5) {
      cancelRef.current = "short";
      try {
        recorder.stop();
      } catch {
        /* ignore */
      }
      return;
    }
    setSaving(true);
    setRecPhase("idle"); /* waveform switches to the library preview while saving */
    try {
      recorder.stop();
    } catch {
      setSaving(false);
      resetRec();
      showToast("停止录音失败，请重试");
    }
  }, [resetRec, setRecPhase, showToast]);

  /* ---------------- upload / delete / select ---------------- */
  const uploadFiles = useCallback(async (files: File[]) => {
    const isAudio = (f: File) => (f.type && f.type.startsWith("audio/")) || /\.(mp3|wav|m4a|webm|ogg|aac|flac)$/i.test(f.name || "");
    const list = files.filter(isAudio);
    if (!list.length) {
      showToast("未识别到音频文件（支持 MP3 / WAV / M4A / WebM）");
      return;
    }
    setSaving(true);
    let added = 0;
    let lastError = "";
    for (const file of list) {
      try {
        await uploadBlob(file, file.name);
        added++;
      } catch (error) {
        lastError = error instanceof Error ? error.message : "上传音频失败";
      }
    }
    if (mountedRef.current) setSaving(false);
    await load();
    if (added && !lastError) showToast(`已添加 ${added} 段音频到音频库`);
    else if (added) showToast(`已添加 ${added} 段，另有 ${list.length - added} 段失败：${lastError}`);
    else showToast(lastError || "上传音频失败");
  }, [load, showToast, uploadBlob]);

  const removeAudio = useCallback(async (clip: AudioClip) => {
    if (!window.confirm(`删除音频「${clip.name}」？\n如果有项目正在使用它，会自动恢复为视频原声。`)) return;
    try {
      const result = await api.post<{ ok: boolean; err?: string }>("/api/audio/delete", { name: clip.name });
      if (!result.ok) throw new Error(result.err || "删除失败");
      if (playRef.current.name === clip.name) stopPlay();
      delete wavesRef.current[clip.name];
      await fetchClips();
      showToast("已删除音频");
    } catch (error) {
      showToast(error instanceof Error ? error.message : "删除音频失败");
    }
  }, [api, fetchClips, showToast, stopPlay]);

  const setActive = useCallback((name: string) => {
    if (activeNameRef.current === name) return;
    activeNameRef.current = name;
    setActiveNameState(name);
    const clip = clipsRef.current.find((c) => c.name === name);
    if (clip) showToast(`已选中：${displayTitle(clip)}（视频精剪 → 声音来源）`);
  }, [showToast]);

  const refresh = useCallback(() => {
    setRefreshSpin(true);
    window.setTimeout(() => {
      if (mountedRef.current) setRefreshSpin(false);
    }, 700);
    void load().then(() => {
      if (mountedRef.current) showToast(`音频库已刷新 · ${clipsRef.current.length} 段音频`);
    });
  }, [load, showToast]);

  /* ---------------- main loop : recording timer, live bars, playback progress, canvas ---------------- */
  const sampleMic = useCallback(() => {
    let level = 0;
    const analyser = analyserRef.current;
    if (analyser && tdBufRef.current) {
      const buf = tdBufRef.current;
      analyser.getByteTimeDomainData(buf);
      let peak = 0;
      for (let i = 0; i < buf.length; i++) {
        const d = Math.abs(buf[i] - 128) / 128;
        if (d > peak) peak = d;
      }
      level = peak;
    } else {
      level = 0.22 + Math.random() * 0.2;
    }
    const env = Math.max(level, recEnvRef.current * 0.78);
    recEnvRef.current = env;
    const v = clamp(env * 2.2 + 0.04, 0.05, 1);
    const bars = recBarsRef.current;
    bars.push(v);
    if (bars.length > N_BARS) bars.shift();
  }, []);

  const drawWave = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const ctx = cv.getContext("2d");
    if (!ctx) return;
    const W = cv.clientWidth;
    const H = cv.clientHeight;
    if (!W || !H) return;
    ctx.clearRect(0, 0, W, H);
    const step = W / N_BARS;
    const bw = Math.max(2, Math.min(4.5, step * 0.42));
    const cy = H / 2;
    const bar = (x: number, y: number, w: number, h: number, r: number, fill: string) => {
      ctx.fillStyle = fill;
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") ctx.roundRect(x, y, w, h, r);
      else ctx.rect(x, y, w, h);
      ctx.fill();
    };

    const state = recStateRef.current;
    if (state !== "idle") {
      const bars = recBarsRef.current;
      const off = N_BARS - Math.min(N_BARS, bars.length);
      const maxH = H * 0.74;
      for (let i = 0; i < N_BARS; i++) {
        const idx = i - off;
        const v = idx >= 0 && idx < bars.length ? bars[idx] : 0.035;
        const h = Math.max(3, v * maxH);
        const x = i * step + (step - bw) / 2;
        const recency = i / (N_BARS - 1);
        const fill = state === "paused"
          ? `rgba(255,180,84,${(0.22 + recency * 0.3).toFixed(2)})`
          : `rgba(255,107,122,${(0.28 + recency * 0.68).toFixed(2)})`;
        bar(x, cy - h / 2, bw, h, bw / 2, fill);
      }
      return;
    }

    const name = activeNameRef.current;
    const clip = name ? clipsRef.current.find((c) => c.name === name) : undefined;
    const rawBars = name ? wavesRef.current[name] : undefined;
    const bars = rawBars && rawBars.length ? resample(rawBars, N_BARS) : null;
    const pl = playRef.current;
    const dur = pl.name === name && pl.dur > 0 ? pl.dur : clip && clip.dur > 0 ? clip.dur : 0;
    const prog = clip && pl.name === clip.name && dur > 0 ? clamp(pl.t / dur, 0, 1) : 0;
    const maxH = H * 0.68;
    for (let i = 0; i < N_BARS; i++) {
      const v = bars ? bars[i] : 0.05;
      const h = Math.max(3, v * maxH);
      const x = i * step + (step - bw) / 2;
      const center = (i + 0.5) / N_BARS;
      let fill = "rgba(255,255,255,.12)";
      if (prog > 0 && center <= prog) {
        const tt = i / (N_BARS - 1);
        const r = Math.round(111 + (160 - 111) * tt);
        const g = Math.round(127 + (123 - 127) * tt);
        fill = `rgb(${r},${g},255)`;
      }
      bar(x, cy - h / 2, bw, h, bw / 2, fill);
    }
    if (prog > 0 && prog < 1) {
      const px = prog * W;
      ctx.strokeStyle = "rgba(255,255,255,.55)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(px, cy - H * 0.36);
      ctx.lineTo(px, cy + H * 0.36);
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(px, cy - H * 0.36, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    let raf = 0;
    lastFrameRef.current = 0;
    const tick = (ts: number) => {
      const dt = lastFrameRef.current ? Math.min(0.06, (ts - lastFrameRef.current) / 1000) : 0;
      lastFrameRef.current = ts;

      if (recStateRef.current === "rec") {
        recTRef.current += dt;
        const tenth = Math.floor(recTRef.current * 10) / 10;
        if (tenth !== recTenthRef.current) {
          recTenthRef.current = tenth;
          setRecT(tenth);
        }
        recAccRef.current += dt;
        if (recAccRef.current >= 0.075) {
          recAccRef.current = 0;
          sampleMic();
        }
      }

      const pl = playRef.current;
      if (pl.playing) {
        const au = audioRef.current;
        if (au) {
          if (au.ended) {
            endPlay();
          } else {
            const ct = au.currentTime;
            if (isFinite(ct)) pl.t = clamp(ct, 0, pl.dur > 0 ? pl.dur : ct);
          }
        } else {
          pl.t += dt;
          if (pl.dur > 0 && pl.t >= pl.dur) endPlay();
        }
        if (playRef.current.playing) {
          const tenth = Math.floor(pl.t * 10) / 10;
          if (tenth !== playTenthRef.current) {
            playTenthRef.current = tenth;
            setPlay({ ...pl });
          }
        }
      }

      drawWave();
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
    };
  }, [drawWave, endPlay, sampleMic]);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      if (toastTimer.current !== null) window.clearTimeout(toastTimer.current);
      stopPlay();
      cancelRef.current = "discard";
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== "inactive") {
        try {
          recorder.stop();
        } catch {
          /* ignore */
        }
      }
      releaseCapture();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const resize = () => {
      const r = cv.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      cv.width = Math.max(1, Math.round(r.width * dpr));
      cv.height = Math.max(1, Math.round(r.height * dpr));
      const ctx = cv.getContext("2d");
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(cv);
    return () => ro.disconnect();
  }, []);

  /* ---------------- derived render data ---------------- */
  const q = query.trim().toLowerCase();
  const filtered = clips.filter((c) => !q || displayTitle(c).toLowerCase().includes(q) || c.name.toLowerCase().includes(q));
  const totalBytes = clips.reduce((s, c) => s + c.size, 0);
  const isRec = recState === "rec";
  const isPaused = recState === "paused";
  const studioClass = `panel studio${isRec ? " is-rec" : isPaused ? " is-paused" : ""}`;
  const pillText = saving ? "保存中…" : isRec ? "录音中" : isPaused ? "已暂停" : "待机";
  const timerText = fmtTimer(recState === "idle" ? 0 : recT);
  const caption = recState === "idle" ? "点击开始录音" : isRec ? "正在录音 · 点击圆形按钮暂停" : "已暂停 · 点击继续录音";
  const hint = recState === "idle"
    ? "准备就绪，首次录音时请允许浏览器访问麦克风"
    : isRec
      ? "结束后点击「停止并保存」，录音会自动加入右侧音频库"
      : "当前片段已保留，可继续录制，或停止并保存";

  const pickFile = () => {
    if (saving) return;
    fileRef.current?.click();
  };

  return (
    <div className="audio-studio">
      <div className="app">
        <header className="topbar">
          <div className="brand">
            <div className="brand-mark"><Ico html={ICONS.mic} /></div>
            <div className="brand-text">
              <h1>录音 / 音频库</h1>
              <span>VOICE &amp; AUDIO LIBRARY</span>
            </div>
          </div>
          <div className="topbar-divider" />
          <div className="ws-state"><i />本地工作区 · 已连接</div>
          <div className="topbar-spacer" />
          <div className="topbar-actions">
            <button className="btn ghost" onClick={refresh} disabled={saving}>
              <span className={`spin-host${refreshSpin ? " spinning" : ""}`}><Ico html={ICONS.refresh} /></span>
              刷新音频库
            </button>
            <button className="btn primary" onClick={pickFile} disabled={saving || recState !== "idle"}>
              <Ico html={ICONS.upload} />
              上传音频
            </button>
          </div>
        </header>

        <main className="as-workspace">
          <div className="col-left">
            <section className={studioClass}>
              <div className="studio-head">
                <div className="group-title"><span className="step">01</span>录制旁白</div>
                <div className="status-pill"><i /><span>{pillText}</span></div>
              </div>
              <div className="studio-body">
                <canvas id="wave" ref={canvasRef} />
                <div className={`timer${isRec ? " is-rec" : isPaused ? " is-paused" : ""}`}>{timerText}</div>
                <div className="rec-controls">
                  {recState !== "idle" && (
                    <button className="rc-side" onClick={discardRec} disabled={saving}>放弃</button>
                  )}
                  <button
                    className="rec-big"
                    title={isRec ? "暂停录音" : isPaused ? "继续录音" : "开始录音"}
                    onClick={() => {
                      if (saving) return;
                      if (recState === "idle") void startRec();
                      else if (isRec) pauseRec();
                      else resumeRec();
                    }}
                  >
                    <Ico html={isRec ? ICONS.pause : isPaused ? ICONS.play : ICONS.micBig} />
                  </button>
                  {recState !== "idle" && (
                    <button className="rc-side save" onClick={stopAndSave} disabled={saving}>停止并保存</button>
                  )}
                </div>
                <div className="rec-caption">{caption}</div>
                <div className="rec-hint">{hint}</div>
              </div>
            </section>

            <section className="panel guide">
              <div className="group-title"><span className="step">02</span>使用说明</div>
              <div className="guide-grid">
                {GUIDE.map(([title, desc], i) => (
                  <div className="g-step" key={title}>
                    <span className="g-num">{i + 1}</span>
                    <div><b>{title}</b><span>{desc}</span></div>
                  </div>
                ))}
              </div>
            </section>
          </div>

          <aside
            className="panel library"
            onDragEnter={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDragOver(false); }}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const files = Array.from(e.dataTransfer?.files || []);
              if (files.length) void uploadFiles(files);
            }}
          >
            <div className="lib-head">
              <div className="lib-title-row">
                <div className="group-title">
                  <span className="step">03</span>音频库
                  <span className="pill-count">{clips.length}</span>
                </div>
              </div>
              <div className="search">
                <Ico html={ICONS.search} />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜索音频名称或文件名…"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
            </div>

            <div className="lib-list">
              {!clips.length ? (
                <div className="lib-empty"><b>音频库还是空的</b>点击右上角「上传音频」，或在左侧录一段旁白</div>
              ) : !filtered.length ? (
                <div className="lib-empty"><b>没有匹配的音频</b>换个关键词试试</div>
              ) : (
                filtered.map((a) => {
                  const active = activeName === a.name;
                  const isPlaying = play.name === a.name && play.playing;
                  const bars = waves[a.name] && waves[a.name].length
                    ? waves[a.name]
                    : genBars(hashStr(`${a.name}:${a.size}`), N_BARS);
                  const dur = a.dur > 0 ? a.dur : play.name === a.name && play.dur > 0 ? play.dur : 0;
                  const t = play.name === a.name ? play.t : 0;
                  const p = play.name === a.name && dur > 0 ? clamp(t / dur, 0, 1) : 0;
                  return (
                    <div
                      key={a.name}
                      className={`audio-card${active ? " is-active" : ""}${isPlaying ? " is-playing" : ""}`}
                      onClick={() => setActive(a.name)}
                    >
                      <button
                        className="a-play"
                        title="播放 / 暂停"
                        onClick={(e) => { e.stopPropagation(); togglePlay(a.name); }}
                      >
                        <Ico html={isPlaying ? ICONS.pause : ICONS.play} />
                      </button>
                      <div className="a-main">
                        <div className="a-top">
                          <span className="a-title" title={displayTitle(a)}>{displayTitle(a)}</span>
                          {active && <span className="a-badge">当前选中</span>}
                          <button
                            className="a-del"
                            title="删除音频"
                            onClick={(e) => { e.stopPropagation(); void removeAudio(a); }}
                          >
                            <Ico html={ICONS.x} />
                          </button>
                        </div>
                        <div
                          className="a-wave"
                          title="点击波形跳转"
                          onClick={(e) => { e.stopPropagation(); seekAudio(a.name, e); }}
                        >
                          {bars.map((v, i) => (
                            <i
                              key={i}
                              className={(i + 0.5) / bars.length <= p ? "on" : undefined}
                              style={{ height: `${Math.round(12 + v * 88)}%` }}
                            />
                          ))}
                        </div>
                        <div className="a-meta">
                          <span className="a-file">{a.name}</span>
                          <span className="a-time">{fmtShort(t)} / {dur > 0 ? fmtShort(dur) : "--:--"}</span>
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="lib-foot">
              <div className={`lib-drop${dragOver ? " is-over" : ""}`} onClick={pickFile}>
                <Ico html={ICONS.upload} />
                拖拽音频到这里上传 · MP3 / WAV / M4A / WebM
              </div>
              <div className="lib-stats">
                <span>共 {clips.length} 段音频</span>
                <span>合计 <b>{fmtSize(totalBytes)}</b></span>
              </div>
            </div>
          </aside>
        </main>

        <div className={`toast${toastShow ? " show" : ""}`}><i /><span>{toastMsg}</span></div>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="audio/*,.webm,.wav,.mp3,.m4a,.aac,.flac,.ogg"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          e.currentTarget.value = "";
          void uploadFiles(files);
        }}
      />
    </div>
  );
}
