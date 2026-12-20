import { useCallback, useEffect, useMemo, useState } from "react";

type Video = { name: string; kind: string; w: number; h: number; dur: number; fps: number; audio: boolean; size: number; mtime: number };
type Cover = { name: string; file: string; url: string; w: number; h: number };
type ConcatTask = { running: boolean; phase?: string; pct?: number; log?: string; done?: boolean; error?: string; out?: string };

const FILTERS = ["全部", "原片", "成片", "底片", "拼接"];
const FITS = [
  ["contain", "完整显示"], ["cover", "裁剪填满"], ["blur", "模糊背景"],
  ["auto", "智能去黑边"], ["autocover", "去黑边 + 填满"], ["autoblur", "去黑边 + 模糊"],
];
const MODES = [
  ["fade", "淡化（重叠渐隐）"], ["fadeblack", "黑场过渡"], ["fadewhite", "白场过渡"],
  ["dissolve", "像素溶解"], ["smoothleft", "平滑左推"], ["slideleft", "左滑"],
  ["circleopen", "圆形展开"], ["cut", "硬切（无过渡）"],
];

function duration(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0:00";
  const m = Math.floor(value / 60), s = Math.round(value % 60);
  return m + ":" + String(s).padStart(2, "0");
}
function fileSize(value: number) {
  return value > 1024 ** 3 ? (value / 1024 ** 3).toFixed(2) + " GB" : (value / 1024 ** 2).toFixed(1) + " MB";
}

export default function ConcatTool({ servicePort }: { servicePort: number }) {
  const base = `http://127.0.0.1:${servicePort}`;
  const [videos, setVideos] = useState<Video[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState("全部");
  const [fits, setFits] = useState<Record<string, string>>({});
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
  const [task, setTask] = useState<ConcatTask>({ running: false });
  const [message, setMessage] = useState("正在读取视频素材…");
  const [loading, setLoading] = useState(false);

  const byName = useMemo(() => new Map(videos.map((video) => [video.name, video])), [videos]);
  const visibleVideos = useMemo(() => videos.filter((video) => filter === "全部" || video.kind === filter), [videos, filter]);
  const selectedDuration = picked.reduce((sum, name) => sum + (byName.get(name)?.dur || 0), 0) + (cover ? coverDuration : 0);
  const segmentCount = picked.length + (cover ? 1 : 0);
  const estimatedDuration = Math.max(0, selectedDuration - (mode === "cut" || segmentCount < 2 ? 0 : transition * (segmentCount - 1)));
  const progress = Math.max(0, Math.min(100, (task.pct || 0) * 100));

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    try {
      const response = await fetch(`${base}/api/concat/list`);
      if (!response.ok) throw new Error(`素材读取失败（HTTP ${response.status}）`);
      const result = await response.json();
      const next = (result.videos || []) as Video[];
      setVideos(next);
      setPicked((current) => current.filter((name) => next.some((video) => video.name === name)));
      if (result.task) setTask(result.task as ConcatTask);
      setMessage(next.length ? `已扫描到 ${next.length} 个视频素材` : "还没有可拼接的视频，请先录制或导入视频到素材目录");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "无法读取视频素材");
    } finally {
      if (!quiet) setLoading(false);
    }
  }, [base]);

  const poll = useCallback(async () => {
    try {
      const response = await fetch(`${base}/api/concat/task`);
      if (!response.ok) return;
      const next = await response.json() as ConcatTask;
      setTask(next);
      if (!next.running && next.done) {
        setMessage("视频拼接完成");
        void load(true);
      } else if (!next.running && next.error) {
        setMessage(next.error);
      }
    } catch { /* retain last known task state */ }
  }, [base, load]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!task.running) return;
    const timer = window.setInterval(() => { void poll(); }, 900);
    return () => window.clearInterval(timer);
  }, [task.running, poll]);

  const toggle = (name: string) => setPicked((current) => current.includes(name) ? current.filter((item) => item !== name) : [...current, name]);
  const move = (index: number, direction: number) => setPicked((current) => {
    const target = index + direction;
    if (target < 0 || target >= current.length) return current;
    const next = [...current]; [next[index], next[target]] = [next[target], next[index]]; return next;
  });
  const uploadCover = async (file?: File) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) { setMessage("封面请选择 PNG、JPG 等图片文件"); return; }
    setMessage("正在上传封面…");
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
      const response = await fetch(`${base}/api/upload-image`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data, name: file.name }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.err || "封面上传失败");
      setCover({ name: file.name, file: result.name, url: `${base}${result.url}`, ...dimensions });
      setMessage("封面已添加到拼接序列");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "封面上传失败");
    }
  };

  const start = async () => {
    if (picked.length < 2 && !(cover && picked.length >= 1)) {
      setMessage("至少选择 2 段视频；如果添加了封面，可以只选择 1 段视频");
      return;
    }
    setTask({ running: true, pct: 0, log: "正在提交拼接任务…" });
    setMessage("拼接任务已提交");
    try {
      const body: Record<string, unknown> = {
        files: picked, mode, dur: transition, canvas,
        fits: picked.map((name) => fits[name] || defaultFit), fit: defaultFit,
        fps: Number(fps) || 0, trimBlack, normAudio, out: outName.trim(),
      };
      if (cover) body.cover = { name: cover.file, dur: coverDuration, fit: coverFit };
      const response = await fetch(`${base}/api/concat/run`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.err || "拼接任务启动失败");
      void poll();
    } catch (error) {
      setTask({ running: false, error: error instanceof Error ? error.message : "拼接任务启动失败" });
      setMessage(error instanceof Error ? error.message : "拼接任务启动失败");
    }
  };

  const cancel = async () => {
    try {
      const response = await fetch(`${base}/api/concat/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.err || "取消失败");
      setMessage("已请求停止拼接任务");
      void poll();
    } catch (error) { setMessage(error instanceof Error ? error.message : "取消任务失败"); }
  };

  const outputFile = task.out ? task.out.split(/[\\/]/).pop() || task.out : "";
  const resultUrl = outputFile ? `${base}/api/concat/stream?f=${encodeURIComponent(outputFile)}` : "";
  const editUrl = outputFile ? `${base}/?stem=${encodeURIComponent(outputFile.replace(/\.mp4$/i, ""))}` : "";

  return (
    <div className="concat-page">
      <div className="concat-toolbar">
        <div><div className="concat-eyebrow">VIDEO WORKFLOW</div><h1>视频拼接</h1><p>选择素材、排列顺序，设置画布与转场后生成完整视频。</p></div>
        <div className="concat-toolbar-actions">
          <button className="native-button" onClick={() => void load()} disabled={loading}>↻ 刷新素材</button>
          {task.running ? <button className="native-button danger" onClick={() => void cancel()}>停止任务</button> : <button className="native-button primary" onClick={() => void start()} disabled={picked.length < 2 && !(cover && picked.length >= 1)}>▶ 开始拼接</button>}
        </div>
      </div>

      <div className="concat-layout">
        <section className="native-panel concat-library-panel">
          <div className="native-panel-heading"><div><span className="native-kicker">01 / MEDIA</span><h2>素材库</h2></div><span className="native-muted">{videos.length} 个视频</span></div>
          <div className="concat-filters">
            {FILTERS.map((item) => <button key={item} className={filter === item ? "active" : ""} onClick={() => setFilter(item)}>{item}</button>)}
          </div>
          <div className="concat-library">
            {visibleVideos.length ? visibleVideos.map((video) => {
              const selected = picked.includes(video.name);
              return <button type="button" key={video.name} className={`concat-media-item ${selected ? "selected" : ""}`} onClick={() => toggle(video.name)}>
                <span className="concat-check">{selected ? "✓" : ""}</span>
                <img src={`${base}/api/concat/thumb?f=${encodeURIComponent(video.name)}`} alt="" loading="lazy" />
                <span className="concat-media-info"><strong title={video.name}>{video.name}</strong><small>{video.w}×{video.h} · {duration(video.dur)} · {fileSize(video.size)}</small><small>{video.audio ? "含音轨" : "无音轨"}</small></span>
                <span className={`concat-kind kind-${video.kind}`}>{video.kind}</span>
              </button>;
            }) : <div className="concat-empty">{loading ? "正在扫描素材…" : "当前分类没有视频素材。可以点击刷新重新扫描。"}</div>}
          </div>
          <div className="concat-library-footer"><span>{message}</span><button className="native-text-button" onClick={() => { setPicked([]); setFits({}); }}>清空选择</button></div>
        </section>

        <div className="concat-right-column">
          <section className="native-panel">
            <div className="native-panel-heading"><div><span className="native-kicker">02 / TIMELINE</span><h2>拼接序列</h2></div><span className="native-muted">拖动排序或使用箭头调整</span></div>
            <div className="concat-sequence">
              {cover && <div className="concat-sequence-row cover-row"><span className="concat-order">封</span><img src={cover.url} alt="" /><span className="concat-sequence-name">{cover.name}</span><span className="concat-sequence-duration">{coverDuration.toFixed(1)}s</span><span className="concat-cover-tag">封面</span></div>}
              {picked.map((name, index) => {
                const video = byName.get(name);
                return <div className="concat-sequence-row" key={name} draggable onDragStart={(event) => { event.dataTransfer.setData("text/plain", String(index)); event.dataTransfer.effectAllowed = "move"; }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const from = Number(event.dataTransfer.getData("text/plain")); if (Number.isInteger(from) && from !== index) setPicked((current) => { const next = [...current]; const [item] = next.splice(from, 1); next.splice(index, 0, item); return next; }); }}>
                  <span className="concat-order">{index + 1}</span>
                  <img src={`${base}/api/concat/thumb?f=${encodeURIComponent(name)}`} alt="" />
                  <span className="concat-sequence-name" title={name}>{name}</span>
                  <select aria-label={`${name} 画面适配`} value={fits[name] || defaultFit} onChange={(event) => setFits((current) => ({ ...current, [name]: event.target.value }))}>{FITS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
                  <span className="concat-sequence-duration">{duration(video?.dur || 0)}</span>
                  <button title="上移" disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
                  <button title="下移" disabled={index === picked.length - 1} onClick={() => move(index, 1)}>↓</button>
                  <button title="移出序列" className="remove" onClick={() => toggle(name)}>×</button>
                </div>;
              })}
              {!picked.length && !cover && <div className="concat-empty">从左侧素材库选择视频，按这里的顺序依次拼接。</div>}
            </div>
            <div className="concat-summary">共 {segmentCount} 段{cover ? "（含封面）" : ""} · 素材 {duration(selectedDuration)} · 成片约 {duration(estimatedDuration)}</div>
          </section>

          <section className="native-panel">
            <div className="native-panel-heading"><div><span className="native-kicker">03 / OUTPUT</span><h2>画面与输出设置</h2></div></div>
            <div className="concat-settings-grid">
              <label>过渡效果<select value={mode} onChange={(event) => setMode(event.target.value)}>{MODES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label>过渡时长 <span>{transition.toFixed(1)}s</span><input type="range" min="0.2" max="2" step="0.1" value={transition} disabled={mode === "cut"} onChange={(event) => setTransition(Number(event.target.value))} /></label>
              <label>画布<select value={canvas} onChange={(event) => setCanvas(event.target.value)}><option value="auto">跟随多数片段（自动）</option><option value="1920x1080">1920×1080 横屏</option><option value="1080x1920">1080×1920 竖屏</option><option value="720x1280">720×1280 竖屏</option><option value="1080x1080">1080×1080 方形</option></select></label>
              <label>帧率<select value={fps} onChange={(event) => setFps(event.target.value)}><option value="0">跟随第一段</option><option value="30">30 fps</option><option value="25">25 fps</option><option value="60">60 fps</option></select></label>
              <label>默认画面适配<select value={defaultFit} onChange={(event) => setDefaultFit(event.target.value)}>{FITS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label className="concat-output-name">输出文件名<input value={outName} onChange={(event) => setOutName(event.target.value)} placeholder="留空自动生成拼接-日期-时间.mp4" /></label>
            </div>
            <div className="concat-check-options">
              <label><input type="checkbox" checked={trimBlack} onChange={(event) => setTrimBlack(event.target.checked)} /><span><strong>自动剪黑边</strong><small>每段先裁掉自带黑边或桌面空白</small></span></label>
              <label><input type="checkbox" checked={normAudio} onChange={(event) => setNormAudio(event.target.checked)} /><span><strong>逐段音量统一</strong><small>统一音量，静音片段自动跳过</small></span></label>
            </div>
            <p className="concat-help">不同画幅的素材会等比处理，不会拉伸变形。也可以在序列中为每一段单独设置适配方式。</p>
          </section>

          <section className="native-panel">
            <div className="native-panel-heading"><div><span className="native-kicker">04 / COVER</span><h2>片头封面</h2></div><span className="native-muted">可选 · 自动放在第一段之前</span></div>
            <div className="concat-cover-editor">
              <label className="concat-cover-drop">
                {cover ? <img src={cover.url} alt="" /> : <span><b>＋</b>选择封面图片</span>}
                <input type="file" accept="image/*" onChange={(event) => { void uploadCover(event.target.files?.[0]); event.currentTarget.value = ""; }} />
              </label>
              <div className="concat-cover-settings">
                <div className="concat-cover-filename">{cover ? `${cover.name} · ${cover.w}×${cover.h}` : "尚未选择封面（PNG / JPG）"}</div>
                <label>封面时长 <strong>{coverDuration.toFixed(1)}s</strong><input type="range" min="0.5" max="6" step="0.5" value={coverDuration} onChange={(event) => setCoverDuration(Number(event.target.value))} /></label>
                <label>封面适配<select value={coverFit} onChange={(event) => setCoverFit(event.target.value)}><option value="blur">模糊背景（不留黑边）</option><option value="contain">完整显示（留黑边）</option><option value="cover">裁剪填满</option></select></label>
                {cover && <button className="native-text-button" onClick={() => setCover(null)}>移除封面</button>}
              </div>
            </div>
          </section>

          <section className="native-panel concat-task-panel">
            <div className="native-panel-heading"><div><span className="native-kicker">05 / RENDER</span><h2>拼接任务</h2></div><span className={task.running ? "concat-task-state running" : task.error ? "concat-task-state error" : task.done ? "concat-task-state done" : "concat-task-state"}>{task.running ? "正在处理" : task.error ? "处理失败" : task.done ? "已完成" : "等待开始"}</span></div>
            <div className="concat-progress"><span style={{ width: `${progress}%` }} /></div>
            <div className="concat-task-meta"><span>{task.phase || (task.running ? "正在准备处理…" : "任务尚未启动")}</span><strong>{progress.toFixed(0)}%</strong></div>
            <pre className="concat-log">{task.log?.trim() || task.error || "处理过程和 FFmpeg 输出会显示在这里。"}</pre>
            {task.error && <p className="concat-error">{task.error}</p>}
            {task.done && outputFile && <div className="concat-result"><strong>拼接完成：{outputFile}</strong><div><a href={resultUrl} target="_blank" rel="noreferrer">▶ 播放成片</a><a href={editUrl} target="_blank" rel="noreferrer">✂ 继续添加字幕</a></div></div>}
          </section>
        </div>
      </div>
    </div>
  );
}
