import { useCallback, useEffect, useRef, useState } from "react";

type AudioClip = { name: string; size: number; mtime: number; dur: number };
const formatDuration = (seconds: number) => !seconds || seconds <= 0 ? "—" : `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, "0")}`;
const formatSize = (bytes: number) => bytes > 1048576 ? (bytes / 1048576).toFixed(1) + " MB" : Math.round(bytes / 1024) + " KB";

export default function AudioRecorder({ servicePort }: { servicePort: number }) {
  const base = `http://127.0.0.1:${servicePort}`;
  const [clips, setClips] = useState<AudioClip[]>([]);
  const [recording, setRecording] = useState(false);
  const [saving, setSaving] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [status, setStatus] = useState("准备就绪。首次录音时请允许麦克风访问。");
  const [statusKind, setStatusKind] = useState<"normal" | "success" | "error">("normal");
  const [levels, setLevels] = useState<number[]>(Array(28).fill(5));
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const animationRef = useRef<number | null>(null);
  const startTimeRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const cancelRef = useRef(false);
  const recordingRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);

  const updateStatus = (message: string, kind: "normal" | "success" | "error" = "normal") => { if (mountedRef.current) { setStatus(message); setStatusKind(kind); } };
  const load = useCallback(async () => {
    try {
      const response = await fetch(`${base}/api/audio/list`);
      if (!response.ok) throw new Error(`音频库读取失败（HTTP ${response.status}）`);
      const data = await response.json();
      setClips((data.clips || []) as AudioClip[]);
    } catch (error) { updateStatus(error instanceof Error ? error.message : "读取音频库失败", "error"); }
  }, [base]);
  useEffect(() => {\n    mountedRef.current = true;\n    void load();\n    return () => {\n      mountedRef.current = false;\n      cancelRef.current = true;\n      recordingRef.current = false;\n      if (timerRef.current !== null) window.clearInterval(timerRef.current);\n      if (animationRef.current !== null) cancelAnimationFrame(animationRef.current);\n      streamRef.current?.getTracks().forEach((track) => track.stop());\n      void audioContextRef.current?.close().catch(() => undefined);\n      const recorder = recorderRef.current;\n      if (recorder && recorder.state !== "inactive") { try { recorder.stop(); } catch { /* already stopped */ } }\n    };\n  }, [load]);

  const releaseCapture = async () => {
    recordingRef.current = false;
    if (timerRef.current !== null) { window.clearInterval(timerRef.current); timerRef.current = null; }
    if (animationRef.current !== null) { cancelAnimationFrame(animationRef.current); animationRef.current = null; }
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    if (audioContextRef.current) { await audioContextRef.current.close().catch(() => undefined); audioContextRef.current = null; }
    analyserRef.current = null;
    setRecording(false);
    setLevels(Array(28).fill(5));
  };

  const uploadBlob = async (blob: Blob, name: string) => {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(new Error("读取音频数据失败"));
      reader.readAsDataURL(blob);
    });
    const response = await fetch(`${base}/api/audio/upload`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data, name }),
    });
    const result = await response.json();
    if (!response.ok || !result.ok) throw new Error(result.err || "音频保存失败");
    return result as { name: string; dur: number };
  };

  const startRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) {
      updateStatus("当前环境不支持麦克风录音，请检查系统麦克风权限。", "error"); return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const candidates = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];
      const mime = candidates.find((type) => MediaRecorder.isTypeSupported(type)) || "";
      chunksRef.current = [];
      cancelRef.current = false;
      const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      recorderRef.current = recorder;
      recorder.ondataavailable = (event) => { if (event.data.size) chunksRef.current.push(event.data); };
      recorder.onerror = () => { void releaseCapture(); updateStatus("录音过程发生错误，请检查麦克风设备。", "error"); };
      recorder.onstop = async () => {
        const shouldCancel = cancelRef.current;
        const type = recorder.mimeType || mime || "audio/webm";
        const extension = type.includes("mp4") ? ".m4a" : type.includes("ogg") ? ".ogg" : ".webm";
        const blob = new Blob(chunksRef.current, { type });
        await releaseCapture();
        if (shouldCancel) { chunksRef.current = []; updateStatus("已取消录音"); return; }
        if (!blob.size) { updateStatus("录音为空，请重试。", "error"); return; }
        setSaving(true); updateStatus("正在保存录音…");
        try {
          const result = await uploadBlob(blob, `录音${extension}`);
          updateStatus(`已保存：${result.name}（${formatDuration(result.dur)}）`, "success");
          await load();
        } catch (error) { updateStatus(error instanceof Error ? error.message : "保存录音失败", "error"); }
        finally { setSaving(false); chunksRef.current = []; }
      };
      recorder.start(200);
      startTimeRef.current = Date.now();
      recordingRef.current = true;
      setRecording(true); setElapsed(0);
      updateStatus("正在录音…完成后点击「停止并保存」。", "success");
      timerRef.current = window.setInterval(() => setElapsed(Math.floor((Date.now() - startTimeRef.current) / 1000)), 250);
      try {
        const context = new AudioContext();
        const source = context.createMediaStreamSource(stream);
        const analyser = context.createAnalyser(); analyser.fftSize = 128; source.connect(analyser);
        audioContextRef.current = context; analyserRef.current = analyser;
        const draw = () => {
          if (!recordingRef.current || !analyserRef.current) return;
          const data = new Uint8Array(analyserRef.current.frequencyBinCount);
          analyserRef.current.getByteFrequencyData(data);
          const next = Array.from({ length: 28 }, (_, index) => Math.max(5, Math.round((data[Math.floor(index * data.length / 28)] || 0) / 255 * 42)));
          setLevels(next); animationRef.current = requestAnimationFrame(draw);
        };
        draw();
      } catch { /* recording can continue without the waveform visualizer */ }
    } catch (error) {
      await releaseCapture();
      const detail = error instanceof Error ? error.message : String(error);
      updateStatus(`无法访问麦克风：${detail}。请检查 Windows 麦克风权限和输入设备。`, "error");
    }
  };

  const stopRecording = () => {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  };
  const cancelRecording = () => {
    cancelRef.current = true;
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
    else { void releaseCapture(); updateStatus("已取消录音"); }
  };

  const uploadFiles = async (files: File[]) => {
    if (!files.length) return;
    setSaving(true);
    try {
      for (const file of files) {
        updateStatus(`正在上传：${file.name}`);
        await uploadBlob(file, file.name);
      }
      updateStatus(`成功上传 ${files.length} 个音频文件`, "success");
      await load();
    } catch (error) { updateStatus(error instanceof Error ? error.message : "上传音频失败", "error"); await load(); }
    finally { setSaving(false); }
  };

  const deleteClip = async (clip: AudioClip) => {
    if (!window.confirm(`删除音频「${clip.name}」？\n如果有项目正在使用它，会自动恢复为视频原声。`)) return;
    try {
      const response = await fetch(`${base}/api/audio/delete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: clip.name }) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.err || "删除失败");
      updateStatus(`已删除：${clip.name}`, "success");
      await load();
    } catch (error) { updateStatus(error instanceof Error ? error.message : "删除音频失败", "error"); }
  };

  const time = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
  return <div className="concat-page audio-page">
    <div className="concat-toolbar">
      <div><div className="concat-eyebrow">VOICE & AUDIO LIBRARY</div><h1>录音 / 音频库</h1><p>录制旁白或导入音频，供视频替换原声和字幕识别使用。</p></div>
      <div className="concat-toolbar-actions"><button className="native-button" onClick={() => fileRef.current?.click()} disabled={saving || recording}>＋ 上传音频</button><button className="native-button" onClick={() => void load()} disabled={saving}>↻ 刷新音频库</button><input ref={fileRef} type="file" accept="audio/*,.webm,.wav,.mp3,.m4a,.aac,.flac,.ogg" multiple hidden onChange={(event) => { const files = Array.from(event.target.files || []); event.currentTarget.value = ""; void uploadFiles(files); }} /></div>
    </div>
    <div className="audio-layout">
      <div className="concat-right-column">
        <section className="native-panel audio-recorder-panel">
          <div className="native-panel-heading"><div><span className="native-kicker">01 / RECORDING STUDIO</span><h2>录制旁白</h2></div><span className={recording ? "concat-task-state running" : "concat-task-state"}>{recording ? "正在录音" : saving ? "正在保存" : "待机"}</span></div>
          <div className="audio-recorder">
            <div className="audio-recorder-orb"><span className={recording ? "audio-orb-pulse active" : "audio-orb-pulse"}>●</span></div>
            <div className={recording ? "audio-timer recording" : "audio-timer"}>{time}</div>
            <div className="audio-waveform" aria-label="麦克风音量波形">{levels.map((level, index) => <i key={index} style={{ height: `${level}px` }} />)}</div>
            <div className="audio-recorder-actions">{!recording ? <button className="native-button primary audio-start" onClick={() => void startRecording()} disabled={saving}>● 开始录音</button> : <><button className="native-button primary" onClick={stopRecording}>■ 停止并保存</button><button className="native-button danger" onClick={cancelRecording}>取消</button></>}</div>
            <p className={`audio-status ${statusKind}`}>{status}</p>
          </div>
        </section>
        <section className="native-panel">
          <div className="native-panel-heading"><div><span className="native-kicker">02 / HOW TO USE</span><h2>使用说明</h2></div></div>
          <ol className="audio-steps"><li>录音或上传后，音频会自动保存在右侧音频库。</li><li>回到「视频剪辑」，在出片设置中选择「声音来源」。</li><li>选择音频后，出片会使用这段音频替换视频原声；自动字幕也会按所选音频识别。</li><li>想恢复视频原声，在声音来源中选择「原声（视频原音）」。</li></ol>
        </section>
      </div>
      <section className="native-panel audio-library-panel">
        <div className="native-panel-heading"><div><span className="native-kicker">03 / AUDIO LIBRARY</span><h2>音频库</h2></div><span className="native-muted">{clips.length} 段音频</span></div>
        <div className="audio-library-list">
          {clips.map((clip) => <div className="audio-clip" key={clip.name}>
            <div className="audio-clip-icon">♫</div><div className="audio-clip-info"><strong title={clip.name}>{clip.name}</strong><small>{formatDuration(clip.dur)} · {formatSize(clip.size)}</small><audio controls preload="none" src={`${base}/api/audio/file?name=${encodeURIComponent(clip.name)}`} /></div>
            <button className="gif-asset-delete" title="删除音频" onClick={() => void deleteClip(clip)}>×</button>
          </div>)}
          {!clips.length && <div className="concat-empty">音频库暂时为空。可以录制旁白，或上传 WAV、MP3、M4A、WebM 等音频文件。</div>}
        </div>
      </section>
    </div>
  </div>;
}
