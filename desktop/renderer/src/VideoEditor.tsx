import { useCallback, useEffect, useMemo, useState } from "react";
import type { MouseEvent } from "react";
import { useRef } from "react";

type Project = { stem: string; hasOriginal: boolean; hasBase: boolean; hasSrt: boolean; hasFinal: boolean; writing: boolean };
type Cue = { s: number; e: number; t: string };
type ZoomPoint = { f: number; x: number; y: number };
type ZoomSettings = { scale: number; zoomIn: number; hold: number; zoomOut: number };
type FrameRange = { s: number; e: number };
type Overlay = { s: number; e: number; img: string; dur?: number };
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
  ffmpegOK: boolean;
  audios: AudioClip[];
  audioChoice: string;
  task: TaskState;
};
type UploadResult = { ok: boolean; err?: string; name: string; url: string; duration?: number };
type AudioClip = { name: string; size: number; dur: number };
type TaskState = { running: boolean; phase: string; log: string; done: boolean; error: string };

export default function VideoEditor({ servicePort }: { servicePort: number }) {
  const base = `http://127.0.0.1:${servicePort}`;
  const [data, setData] = useState<EditorState | null>(null);
  const [stem, setStem] = useState("");
  const [cues, setCues] = useState<Cue[]>([]);
  const [clicks, setClicks] = useState<ZoomPoint[]>([]);
  const [zoomSettings, setZoomSettings] = useState<ZoomSettings>({ scale: 1.75, zoomIn: 14, hold: 30, zoomOut: 20 });
  const [cuts, setCuts] = useState<FrameRange[]>([]);
  const [overlays, setOverlays] = useState<Overlay[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("正在读取本地项目…");
  const [zoomMode, setZoomMode] = useState(false);
  const [cutStart, setCutStart] = useState("0");
  const [cutEnd, setCutEnd] = useState("30");
  const [overlayStart, setOverlayStart] = useState("0");
  const [overlayEnd, setOverlayEnd] = useState("90");
  const [overlayFile, setOverlayFile] = useState<File | null>(null);
  const [overlayName, setOverlayName] = useState("");
  const [overlayPreview, setOverlayPreview] = useState("");
  const [overlayDuration, setOverlayDuration] = useState(0);
  const [selectedOverlayIndex, setSelectedOverlayIndex] = useState(-1);
  const [audioChoice, setAudioChoice] = useState("");
  const [task, setTask] = useState<TaskState>({ running: false, phase: "", log: "", done: false, error: "" });
  const [recording, setRecording] = useState(false);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const taskWasRunningRef = useRef(false);

  const load = useCallback(async (selected?: string) => {
    setBusy(true);
    try {
      const url = new URL(`${base}/api/state`);
      if (selected) url.searchParams.set("stem", selected);
      const response = await fetch(url);
      if (!response.ok) throw new Error(`读取项目失败（HTTP ${response.status}）`);
      const next = await response.json() as EditorState;
      setData(next);
      setStem(next.stem ?? "");
      setCues(next.subtitles ?? []);
      setClicks(next.clicks ?? []);
      setZoomSettings(next.zoomSettings ?? { scale: 1.75, zoomIn: 14, hold: 30, zoomOut: 20 });
      setCuts(next.cuts ?? []);
      setOverlays(next.overlays ?? []);
      setSelectedOverlayIndex(-1);
      setOverlayFile(null); setOverlayName(""); setOverlayPreview(""); setOverlayDuration(0);
      setAudioChoice(next.audioChoice ?? "");
      setTask(next.task ?? { running: false, phase: "", log: "", done: false, error: "" });
      setMessage(next.stem ? "项目已加载" : "还没有可剪辑的视频项目");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "无法连接本地处理服务");
    } finally {
      setBusy(false);
    }
  }, [base]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    const timer = window.setInterval(async () => {
      try {
        const response = await fetch(`${base}/api/task`);
        if (response.ok) {
          const next = await response.json() as TaskState;
          setTask(next);
          if (taskWasRunningRef.current && !next.running) void load(stem);
          taskWasRunningRef.current = next.running;
          if (!next.running && next.done) setMessage(next.phase || "处理完成");
          if (!next.running && next.error) setMessage(next.error);
        }
      } catch { /* keep the last task status while the service reconnects */ }
    }, 500);
    return () => window.clearInterval(timer);
  }, [base, stem, load]);

  const project = useMemo(() => data?.projects.find((item) => item.stem === stem), [data, stem]);
  const fps = data?.info?.fps || 30;
  const totalFrames = data?.info?.frames || 0;
  const videoUrl = stem ? `${base}/api/video?stem=${encodeURIComponent(stem)}` : "";
  const frameTime = (frame: number) => (frame / fps).toFixed(2) + "s";

  const post = async (path: string, body: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.err || `保存失败（HTTP ${response.status}）`);
    return result;
  };
  const persist = async (kind: "clicks" | "cuts" | "overlays", value: ZoomPoint[] | FrameRange[] | Overlay[]) => {
    if (!stem) return;
    setBusy(true);
    try {
      await post(`/api/${kind}`, kind === "overlays" ? { stem, items: value } : { stem, [kind]: value });
      setMessage(kind === "clicks" ? "缩放点已保存" : kind === "cuts" ? "删除片段已保存" : "图片覆盖已保存");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存失败");
      void load(stem);
    } finally { setBusy(false); }
  };

  const updateCue = (index: number, patch: Partial<Cue>) =>
    setCues((current) => current.map((cue, i) => i === index ? { ...cue, ...patch } : cue));
  const seekToFrame = (frame: number) => {
    const video = document.querySelector<HTMLVideoElement>("#native-editor-video");
    if (video) { video.currentTime = Math.max(0, frame / fps); video.pause(); }
  };
  const seekToCue = (cue: Cue) => seekToFrame(cue.s);
  const save = async () => {
    if (!stem) return;
    setBusy(true); setMessage("正在保存字幕…");
    try {
      const result = await post("/api/subtitles", { stem, fps, subtitles: cues });
      setMessage(`字幕已保存 · ${result.count} 条`);
      setData((current) => current ? { ...current, hasSrt: true } : current);
    } catch (error) { setMessage(error instanceof Error ? error.message : "保存字幕失败"); }
    finally { setBusy(false); }
  };
  const addCue = () => {
    const last = cues[cues.length - 1];
    const start = last ? last.e + 1 : 0;
    setCues((current) => [...current, { s: start, e: start + Math.round(fps), t: "" }]);
  };
  const addCut = () => {
    const s = Number(cutStart), e = Number(cutEnd);
    if (!Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e < s || (totalFrames && e >= totalFrames)) {
      setMessage("删除片段的起止帧无效"); return;
    }
    const next = [...cuts, { s, e }].sort((a, b) => a.s - b.s);
    setCuts(next); void persist("cuts", next);
  };
  const addZoomPoint = (event: MouseEvent<HTMLVideoElement>) => {
    if (!zoomMode || !data?.info) return;
    const video = event.currentTarget;
    const rect = video.getBoundingClientRect();
    const scale = Math.min(rect.width / video.videoWidth, rect.height / video.videoHeight);
    const width = video.videoWidth * scale, height = video.videoHeight * scale;
    const x = (event.clientX - rect.left - (rect.width - width) / 2) / scale;
    const y = (event.clientY - rect.top - (rect.height - height) / 2) / scale;
    if (x < 0 || y < 0 || x > video.videoWidth || y > video.videoHeight) return;
    const point = { f: Math.round(video.currentTime * fps), x: Math.round(x), y: Math.round(y) };
    const next = [...clicks, point].sort((a, b) => a.f - b.f);
    setClicks(next); void persist("clicks", next);
    setZoomMode(false);
  };
  const uploadOverlay = async (): Promise<{ name: string; duration: number } | null> => {
    if (!overlayFile) return null;
    setBusy(true); setMessage("正在上传覆盖图片…");
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("读取图片失败"));
        reader.onerror = () => reject(new Error("读取图片失败"));
        reader.readAsDataURL(overlayFile);
      });
      const result = await post("/api/upload-image", { data: dataUrl, name: overlayFile.name }) as UploadResult;
      if (!result.ok) throw new Error(result.err || "上传失败");
      setOverlayName(result.name);
      setOverlayDuration(result.duration || 0);
      setOverlayPreview(`${base}${result.url}&t=${Date.now()}`);
      const start = Number(overlayStart);
      const end = result.duration && /\.gif$/i.test(result.name)
        ? start + Math.max(1, Math.round(result.duration * fps)) - 1 : Number(overlayEnd);
      setOverlayEnd(String(end));
      setMessage("覆盖图片已上传");
      return { name: result.name, duration: result.duration || 0 };
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "上传图片失败");
      return null;
    } finally { setBusy(false); }
  };
  const setOverlayFrameFromPreview = (target: "start" | "end") => {
    const video = document.querySelector<HTMLVideoElement>("#native-editor-video");
    if (!video || !stem) {
      setMessage("请先选择并预览一个视频项目");
      return;
    }
    const frame = Math.max(0, Math.min(Math.max(0, totalFrames - 1), Math.round(video.currentTime * fps)));
    if (target === "start") {
      setOverlayStart(String(frame));
      if (Number(overlayEnd) < frame) setOverlayEnd(String(frame));
      setMessage(`图片覆盖起始帧已设为 ${frame}`);
    } else {
      setOverlayEnd(String(frame));
      if (Number(overlayStart) > frame) setOverlayStart(String(frame));
      setMessage(`图片覆盖结束帧已设为 ${frame}`);
    }
  };

  const selectOverlay = (overlay: Overlay, index: number) => {
    setSelectedOverlayIndex(index);
    setOverlayStart(String(overlay.s));
    setOverlayEnd(String(overlay.e));
    setOverlayName(overlay.img);
    setOverlayFile(null);
    setOverlayDuration(overlay.dur || 0);
    setOverlayPreview(`${base}/api/image?name=${encodeURIComponent(overlay.img)}&t=${Date.now()}`);
    seekToFrame(overlay.s);
    setMessage(`已选中图片覆盖：${overlay.img}，可修改起止帧后保存`);
  };
  const cancelOverlayEdit = () => {
    setSelectedOverlayIndex(-1); setOverlayName(""); setOverlayPreview("");
    setOverlayFile(null); setOverlayDuration(0); setOverlayStart("0"); setOverlayEnd("90");
  };
  const deleteOverlay = (index: number) => {
    const next = overlays.filter((_, itemIndex) => itemIndex !== index);
    setOverlays(next); void persist("overlays", next);
    if (selectedOverlayIndex === index) cancelOverlayEdit();
    else if (selectedOverlayIndex > index) setSelectedOverlayIndex((current) => current - 1);
    setMessage("图片覆盖已删除");
  };

  const addOverlay = async () => {
    let name = overlayName;
    let duration = overlayDuration;
    let justUploaded = false;
    if (!name && overlayFile) {
      const uploaded = await uploadOverlay();
      if (!uploaded) return;
      name = uploaded.name;
      duration = uploaded.duration;
      justUploaded = true;
    }
    const s = Number(overlayStart);
    const e = justUploaded && duration && /\.gif$/i.test(name)
      ? s + Math.max(1, Math.round(duration * fps)) - 1
      : Number(overlayEnd);
    if (!name || !Number.isInteger(s) || !Number.isInteger(e) || s < 0 || e < s || (totalFrames && e >= totalFrames)) {
      setMessage("请先选择图片，并填写有效的起止帧"); return;
    }
    const item: Overlay = { s, e, img: name };
    if (/\.gif$/i.test(name) && duration) item.dur = duration;
    if (selectedOverlayIndex >= 0) {
      const next = overlays.map((current, index) => index === selectedOverlayIndex ? item : current).sort((a, b) => a.s - b.s);
      setOverlays(next); void persist("overlays", next);
      setMessage("图片覆盖修改已保存");
    } else {
      const next = [...overlays, item].sort((a, b) => a.s - b.s);
      setOverlays(next); void persist("overlays", next);
      setMessage("图片覆盖已添加到时间轴");
    }
    cancelOverlayEdit();
  };

  const uploadAudioBlob = async (blob: Blob, name: string) => {
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("读取音频失败"));
      reader.onerror = () => reject(new Error("读取音频失败"));
      reader.readAsDataURL(blob);
    });
    const result = await post("/api/audio/upload", { data: dataUrl, name });
    if (!result.ok) throw new Error(result.err || "音频上传失败");
    await load(stem);
    setMessage(`音频已保存：${result.name}`);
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
        if (!blob.size) { setMessage("录音为空，请重试"); return; }
        setBusy(true);
        try { await uploadAudioBlob(blob, `录音${extension}`); }
        catch (error) { setMessage(error instanceof Error ? error.message : "保存录音失败"); }
        finally { setBusy(false); }
      };
      recorder.start(200);
      setRecording(true);
      setMessage("正在录音，点击停止后自动保存到本地音频库");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "无法启动麦克风录音");
    }
  };
  const stopRecording = () => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  };
  const uploadAudioFile = async () => {
    if (!audioFile) return;
    setBusy(true);
    try { await uploadAudioBlob(audioFile, audioFile.name); setAudioFile(null); }
    catch (error) { setMessage(error instanceof Error ? error.message : "上传音频失败"); }
    finally { setBusy(false); }
  };

  const deleteAudio = async (audio: AudioClip) => {
    if (!window.confirm(`确定删除音频素材「${audio.name}」吗？如果有项目正在使用它，将自动切回视频原声。`)) return;
    setBusy(true);
    try {
      await post("/api/audio/delete", { name: audio.name });
      await load(stem);
      setMessage(`已删除音频素材：${audio.name}`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "删除音频失败");
    } finally { setBusy(false); }
  };
  useEffect(() => () => {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  const chooseAudio = async (name: string) => {
    if (!stem) return;
    setBusy(true);
    try {
      await post("/api/audio/select", { stem, audio: name });
      setAudioChoice(name);
      setMessage(name ? `声音来源已切换：${name}` : "已恢复使用视频原声");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "选择音频失败");
    } finally { setBusy(false); }
  };
  const saveZoomSettings = async (next: ZoomSettings) => {
    setBusy(true);
    try {
      const result = await post("/api/zoom-settings", { settings: next });
      setZoomSettings(result.settings);
      setMessage("缩放参数已保存，后续渲染将使用新设置");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "缩放参数保存失败");
    } finally { setBusy(false); }
  };
  const saveBeforeTask = async () => {
    if (!stem) throw new Error("请先选择视频项目");
    await post("/api/subtitles", { stem, subtitles: cues, fps });
    await post("/api/clicks", { stem, clicks });
    await post("/api/cuts", { stem, cuts });
    await post("/api/overlays", { stem, items: overlays });
  };
  const startTask = async (kind: "gensrt" | "burn" | "render" | "oneclick") => {
    if (!stem || busy || task.running) return;
    if (project?.writing) { setMessage("视频仍在录制或写入中，请完成后再处理"); return; }
    if (kind === "gensrt" && data?.hasSrt && !window.confirm("自动识别会覆盖当前字幕稿，确定继续吗？")) return;
    setBusy(true);
    const initialLog = kind === "gensrt"
      ? "正在向本地服务提交自动字幕识别请求…"
      : "正在提交处理任务…";
    setTask({ running: true, phase: kind === "gensrt" ? "正在启动字幕识别…" : "正在提交任务…", log: initialLog, done: false, error: "" });
    setMessage(initialLog);
    try {
      if (kind !== "gensrt") await saveBeforeTask();
      const result = await post(`/api/${kind}`, { stem });
      const acceptedLog = kind === "gensrt"
        ? "本地服务已接受字幕识别请求。正在启动识别进程，稍后会显示模型加载及识别输出。"
        : "本地服务已接受任务，正在等待处理输出。";
      setMessage(kind === "gensrt" ? "已提交自动字幕识别任务" :
        kind === "burn" ? "已提交字幕烧录任务" :
        kind === "render" ? "已提交完整重渲任务" : "已提交一键成片任务");
      setTask((current) => ({ ...current, running: true, phase: kind === "gensrt" ? "正在准备字幕识别…" : "任务已提交", log: acceptedLog, error: "", done: false }));
    } catch (error) {
      const detail = error instanceof Error ? error.message : "任务提交失败";
      setMessage(detail);
      setTask({ running: false, phase: "任务提交失败", log: detail, done: false, error: detail });
    } finally { setBusy(false); }
  };
  const percent = (frame: number) => totalFrames ? Math.max(0, Math.min(100, frame / totalFrames * 100)) : 0;

  return (
    <div className="native-editor">
      <div className="native-editor-toolbar">
        <div className="native-project-picker">
          <label htmlFor="native-project">当前项目</label>
          <select id="native-project" value={stem} disabled={busy || !data?.projects.length}
            onChange={(event) => { setStem(event.target.value); void load(event.target.value); }}>
            {(data?.projects ?? []).map((item) => <option key={item.stem} value={item.stem}>{item.stem}{item.writing ? " · 录制中" : ""}{item.hasFinal ? " · 已出片" : ""}</option>)}
          </select>
          <button className="native-quiet-button" onClick={() => void load(stem)} disabled={busy}>刷新</button>
        </div>
        <div className="native-project-meta">{data?.info ? `${data.info.width} × ${data.info.height} · ${fps.toFixed(2)} fps · ${data.info.duration.toFixed(1)} 秒` : "等待选择视频项目"}</div>
      </div>


      <section className="native-audio-task-panel">
        <div className="native-audio-controls">
          <label>声音来源
            <select value={audioChoice} disabled={!stem || busy || task.running} onChange={(event) => void chooseAudio(event.target.value)}>
              <option value="">原声（视频原音）</option>
              {(data?.audios ?? []).map((audio) => <option key={audio.name} value={audio.name}>{audio.name} · {audio.dur ? audio.dur.toFixed(1) + " 秒" : "时长未知"}</option>)}
            </select>
          </label>
          <button className="native-quiet-button" onClick={() => void load(stem)} disabled={busy || task.running}>刷新音频库</button>
          <button className={recording ? "native-record-button is-recording" : "native-quiet-button"} onClick={() => recording ? stopRecording() : void startRecording()} disabled={busy || task.running}>{recording ? "停止并保存录音" : "录制旁白"}</button>
          <label className="native-audio-upload">上传音频<input type="file" accept="audio/*,.webm,.wav,.mp3,.m4a,.aac,.flac,.ogg" onChange={(event) => setAudioFile(event.target.files?.[0] ?? null)} /></label>
          {audioFile && <button className="native-quiet-button" onClick={() => void uploadAudioFile()} disabled={busy || task.running}>上传「{audioFile.name}」</button>}
          <button className="native-quiet-button" onClick={() => void startTask("gensrt")} disabled={!stem || busy || task.running}>自动识别字幕</button>
        </div>
        <div className="native-task-actions">
          <button className="native-quiet-button" onClick={() => void startTask("burn")} disabled={!stem || busy || task.running || (!data?.hasSrt && !cues.length)}>烧录字幕</button>
          <button className="native-quiet-button" onClick={() => void startTask("render")} disabled={!stem || busy || task.running}>完整重渲（含缩放）</button>
          <button className="native-save-button" onClick={() => void startTask("oneclick")} disabled={!stem || busy || task.running}>一键成片</button>
        </div>
        <div className={task.running ? "native-task-status is-running" : task.error ? "native-task-status is-error" : "native-task-status"}>
          <div><span className="state-dot" />{task.running ? (task.phase || "正在处理…") : task.error ? `处理失败：${task.error}` : task.done ? "最近任务已完成" : "处理服务就绪"}</div>
          <pre className="native-task-log">{task.log || (task.running ? "正在等待处理进程输出…" : "尚未收到后端日志。请确认任务已启动；如果持续没有输出，请检查本地服务连接。")}</pre>
        </div>
      </section>

      <section className="native-audio-library">
        <div className="native-panel-heading">
          <div><strong>音频素材库</strong><small>录音和上传的旁白素材 · {(data?.audios ?? []).length} 个文件</small></div>
        </div>
        <div className="native-audio-library-list">
          {(data?.audios ?? []).length ? (data?.audios ?? []).map((audio) => (
            <div className="native-audio-library-item" key={audio.name}>
              <div className="native-audio-library-meta">
                <strong title={audio.name}>{audio.name}</strong>
                <small>{audio.dur ? `${audio.dur.toFixed(1)} 秒` : "时长未知"} · {audio.size < 1024 * 1024 ? `${Math.max(1, Math.round(audio.size / 1024))} KB` : `${(audio.size / 1024 / 1024).toFixed(1)} MB`}</small>
              </div>
              <audio controls preload="none" src={`${base}/api/audio/file?name=${encodeURIComponent(audio.name)}`} />
              <button className="native-delete-cue" title="删除音频素材" aria-label={`删除音频素材 ${audio.name}`}
                onClick={() => void deleteAudio(audio)} disabled={busy || task.running || recording}>×</button>
            </div>
          )) : <div className="native-audio-library-empty">还没有音频素材。可以录制旁白或上传本地音频。</div>}
        </div>
      </section>

      <div className="native-editor-grid">
        <section className="native-preview-panel">
          <div className="native-panel-heading"><strong>视频预览</strong><span>{zoomMode ? "点击画面添加缩放点" : "本地素材"}</span></div>
          {stem && project && (project.hasOriginal || project.hasBase) ? (
            <video id="native-editor-video" className={zoomMode ? "native-video zoom-target" : "native-video"} src={videoUrl} controls preload="metadata"
              onClick={addZoomPoint} />
          ) : <div className="native-video-empty"><span>▣</span><strong>暂无可预览的视频</strong><small>选择一个已有原片或底片的项目</small></div>}
          <div className="native-preview-actions">
            <button className={zoomMode ? "native-save-button" : "native-quiet-button"} onClick={() => setZoomMode((value) => !value)} disabled={!stem || busy}>＋ 添加缩放点</button>
            <span>缩放点 {clicks.length} 个 · 点击画面记录当前帧和坐标</span>
          </div>
          <div className="native-asset-strip">
            <span className={project?.hasOriginal ? "asset-ready" : ""}>原片 {project?.hasOriginal ? "可用" : "缺失"}</span>
            <span className={project?.hasBase ? "asset-ready" : ""}>底片 {project?.hasBase ? "可用" : "缺失"}</span>
            <span className={data?.hasSrt ? "asset-ready" : ""}>字幕稿 {data?.hasSrt ? "已存在" : "未生成"}</span>
            <span className={data?.hasFinal ? "asset-ready" : ""}>成片 {data?.hasFinal ? "已生成" : "未生成"}</span>
          </div>
        </section>

        <section className="native-subtitle-panel">
          <div className="native-panel-heading">
            <div><strong>字幕编辑</strong><small>时间以帧为单位 · {fps.toFixed(2)} fps</small></div>
            <div className="native-subtitle-actions">
              <button className="native-quiet-button" onClick={addCue} disabled={!stem}>＋ 添加字幕</button>
              <button className="native-save-button" onClick={() => void save()} disabled={!stem || busy}>保存字幕</button>
            </div>
          </div>
          <div className="native-subtitle-list">
            {cues.length ? cues.map((cue, index) => (
              <div className="native-subtitle-row" key={index}>
                <button className="native-cue-index" title="跳转到字幕起始位置" onClick={() => seekToCue(cue)}>{String(index + 1).padStart(2, "0")}</button>
                <div className="native-cue-times">
                  <label>起始帧<input type="number" min="0" value={cue.s} onChange={(event) => updateCue(index, { s: Number(event.target.value) })} /></label>
                  <label>结束帧<input type="number" min="0" value={cue.e} onChange={(event) => updateCue(index, { e: Number(event.target.value) })} /></label>
                </div>
                <textarea aria-label={`第 ${index + 1} 条字幕`} rows={2} value={cue.t} onChange={(event) => updateCue(index, { t: event.target.value })} placeholder="输入字幕文字…" />
                <button className="native-delete-cue" title="删除字幕" onClick={() => setCues((current) => current.filter((_, i) => i !== index))}>×</button>
              </div>
            )) : <div className="native-subtitle-empty">这个项目还没有字幕。可以添加字幕，或稍后接入自动识别功能。</div>}
          </div>
          <div className="native-editor-status"><span className="state-dot" />{message}</div>
        </section>
      </div>

      <section className="native-timeline-panel">
        <div className="native-panel-heading"><div><strong>时间轴</strong><small>{totalFrames ? `${totalFrames} 帧 · ${data?.info?.duration.toFixed(1)} 秒` : "等待视频信息"}</small></div><span>点击片段可定位或删除</span></div>
        <div className="native-timeline-lanes">
          <div className="native-lane"><label>缩放点</label><div className="native-lane-track">{clicks.map((point, i) => <button key={i} className="native-lane-marker zoom" style={{ left: `${percent(point.f)}%` }} title={`第 ${point.f} 帧 · 点击删除`} onClick={() => { const next = clicks.filter((_, index) => index !== i); setClicks(next); void persist("clicks", next); }} />)}</div></div>
          <div className="native-lane"><label>删除片段</label><div className="native-lane-track">{cuts.map((cut, i) => <button key={i} className="native-lane-range cut" style={{ left: `${percent(cut.s)}%`, width: `${Math.max(.3, percent(cut.e) - percent(cut.s))}%` }} title={`删除 ${cut.s}–${cut.e} 帧 · 点击删除`} onClick={() => { const next = cuts.filter((_, index) => index !== i); setCuts(next); void persist("cuts", next); }} />)}</div></div>
          <div className="native-lane"><label>字幕</label><div className="native-lane-track">{cues.map((cue, i) => <button key={i} className="native-lane-range subtitle" style={{ left: `${percent(cue.s)}%`, width: `${Math.max(.3, percent(cue.e) - percent(cue.s))}%` }} title={cue.t || `字幕 ${i + 1}`} onClick={() => seekToCue(cue)} />)}</div></div>
          <div className="native-lane"><label>图片覆盖</label><div className="native-lane-track">{overlays.map((overlay, i) => <button key={i} className={`native-lane-range overlay${selectedOverlayIndex === i ? " is-selected" : ""}`} style={{ left: `${percent(overlay.s)}%`, width: `${Math.max(.3, percent(overlay.e) - percent(overlay.s))}%` }} title={`${overlay.img} · 点击编辑`} onClick={() => selectOverlay(overlay, i)} />)}</div></div>
        </div>
      </section>

      <section className="native-tool-card native-zoom-settings">
        <div className="native-panel-heading"><div><strong>缩放设置</strong><small>控制每个缩放点的镜头推近、停留和拉远效果</small></div><span>{zoomSettings.scale.toFixed(2)}×</span></div>
        <div className="native-tool-controls">
          <label>缩放倍率<input type="number" min="1" max="3" step="0.05" value={zoomSettings.scale} onChange={(event) => setZoomSettings((current) => ({ ...current, scale: Number(event.target.value) }))} /></label>
          <label>推近时长（帧）<input type="number" min="1" max="300" value={zoomSettings.zoomIn} onChange={(event) => setZoomSettings((current) => ({ ...current, zoomIn: Number(event.target.value) }))} /></label>
          <label>停留时长（帧）<input type="number" min="1" max="300" value={zoomSettings.hold} onChange={(event) => setZoomSettings((current) => ({ ...current, hold: Number(event.target.value) }))} /></label>
          <label>拉远时长（帧）<input type="number" min="1" max="300" value={zoomSettings.zoomOut} onChange={(event) => setZoomSettings((current) => ({ ...current, zoomOut: Number(event.target.value) }))} /></label>
          <button className="native-save-button" onClick={() => void saveZoomSettings(zoomSettings)} disabled={busy || !stem || zoomSettings.scale < 1 || zoomSettings.scale > 3 || [zoomSettings.zoomIn, zoomSettings.hold, zoomSettings.zoomOut].some((value) => !Number.isInteger(value) || value < 1 || value > 300)}>保存缩放设置</button>
        </div>
        <small className="native-tool-hint">时长按当前视频帧率计算；例如 30 fps 下，30 帧约为 1 秒。设置保存在本机 config.json。</small>
      </section>

      <div className="native-editor-tools">
        <section className="native-tool-card">
          <div className="native-panel-heading"><div><strong>删除片段</strong><small>设置需要从成片中移除的帧范围</small></div><span>{cuts.length} 段</span></div>
          <div className="native-tool-controls">
            <label>起始帧<input type="number" min="0" value={cutStart} onChange={(event) => setCutStart(event.target.value)} /></label>
            <label>结束帧<input type="number" min="0" value={cutEnd} onChange={(event) => setCutEnd(event.target.value)} /></label>
            <button className="native-save-button" onClick={addCut} disabled={!stem || busy}>添加删除段</button>
          </div>
          <small className="native-tool-hint">已保存的删除段可在上方时间轴点击移除。</small>
        </section>
        <section className="native-tool-card">
          <div className="native-panel-heading"><div><strong>图片 / GIF 覆盖</strong><small>{selectedOverlayIndex >= 0 ? "正在编辑已有覆盖" : "上传图片并设置显示帧范围"}</small></div><span>{overlays.length} 项</span></div>
          <div className="native-tool-controls">
            <input type="file" accept="image/png,image/jpeg,image/bmp,image/webp,image/gif" onChange={(event) => { setOverlayFile(event.target.files?.[0] ?? null); setOverlayName(""); setOverlayPreview(""); setOverlayDuration(0); }} />
            <button className="native-quiet-button" onClick={() => void uploadOverlay()} disabled={!overlayFile || busy}>上传</button>
          </div>
          {overlayPreview && <img className="native-overlay-preview" src={overlayPreview} alt="待添加的覆盖图片预览" />}
          <div className="native-tool-controls native-overlay-frame-controls">
            <label>起始帧<input type="number" min="0" max={Math.max(0, totalFrames - 1)} value={overlayStart} onChange={(event) => setOverlayStart(event.target.value)} /></label>
            <button className="native-quiet-button" onClick={() => setOverlayFrameFromPreview("start")} disabled={!stem || !totalFrames}>取当前画面</button>
            <label>结束帧<input type="number" min="0" max={Math.max(0, totalFrames - 1)} value={overlayEnd} onChange={(event) => setOverlayEnd(event.target.value)} /></label>
            <button className="native-quiet-button" onClick={() => setOverlayFrameFromPreview("end")} disabled={!stem || !totalFrames}>取当前画面</button>
            <button className="native-save-button" onClick={() => void addOverlay()} disabled={busy || (!overlayName && !overlayFile)}>{selectedOverlayIndex >= 0 ? "保存修改" : "添加覆盖"}</button>\n            {selectedOverlayIndex >= 0 && <button className="native-quiet-button" onClick={() => deleteOverlay(selectedOverlayIndex)} disabled={busy}>删除覆盖</button>}\n            {selectedOverlayIndex >= 0 && <button className="native-quiet-button" onClick={cancelOverlayEdit} disabled={busy}>取消编辑</button>}
          </div>
          <small className="native-tool-hint">在时间轴点击已有覆盖段可重新编辑起止帧、更换图片或删除；GIF 覆盖时长沿用原有处理规则。</small>
        </section>
      </div>
    </div>
  );
}
