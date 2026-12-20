import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type ImageAsset = { name: string; size: number; mtime: number };
type GifTask = { running: boolean; phase?: string; pct?: number; log?: string; done?: boolean; error?: string; out?: string };
const TRANSITIONS = [
  ["fade", "淡入淡出（柔和）"], ["cut", "硬切（无过渡）"], ["fadeblack", "淡出黑场"], ["fadewhite", "淡出白场"],
  ["slideleft", "向左推入"], ["slideright", "向右推入"], ["slideup", "向上推入"], ["slidedown", "向下推入"],
  ["wipeleft", "向左擦除"], ["wiperight", "向右擦除"], ["wipeup", "向上擦除"], ["wipedown", "向下擦除"],
  ["circleopen", "圆形展开"], ["circleclose", "圆形收拢"], ["dissolve", "溶解（噪点）"], ["pixelize", "像素化"],
  ["smoothleft", "平滑左移"], ["smoothright", "平滑右移"],
];
const sizeText = (n: number) => n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.round(n / 1024) + " KB";
const assetUrl = (base: string, name: string) => `${base}/api/gif/image?name=${encodeURIComponent(name)}`;

export default function GifMaker({ servicePort }: { servicePort: number }) {
  const base = `http://127.0.0.1:${servicePort}`;
  const [images, setImages] = useState<ImageAsset[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [transition, setTransition] = useState("fade");
  const [trans, setTrans] = useState(0.4);
  const [hold, setHold] = useState(1.2);
  const [loop, setLoop] = useState("0");
  const [width, setWidth] = useState("0");
  const [height, setHeight] = useState("0");
  const [fps, setFps] = useState("15");
  const [bg, setBg] = useState("black");
  const [outName, setOutName] = useState("");
  const [task, setTask] = useState<GifTask>({ running: false });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("上传至少两张图片，然后按顺序生成 GIF。");
  const fileRef = useRef<HTMLInputElement>(null);
  const pollRef = useRef<number | null>(null);
  const byName = useMemo(() => new Map(images.map((image) => [image.name, image])), [images]);
  const total = picked.length * hold + (picked.length > 1 && transition !== "cut" ? trans : 0);
  const progress = Math.max(0, Math.min(100, (task.pct || 0) * 100));
  const outputName = task.out?.split(/[\\/]/).pop() || "";
  const outputUrl = task.out ? `${base}/api/gif/gif?f=${encodeURIComponent(task.out)}` : "";

  const load = useCallback(async () => {
    try {
      const response = await fetch(`${base}/api/gif/list`);
      if (!response.ok) throw new Error(`素材读取失败（HTTP ${response.status}）`);
      const data = await response.json();
      const next = (data.images || []) as ImageAsset[];
      setImages(next);
      setPicked((current) => current.filter((name) => next.some((image) => image.name === name)));
      if (data.task) setTask(data.task as GifTask);
      setMessage(next.length ? `素材库中有 ${next.length} 张图片` : "素材库为空，请上传或粘贴图片。");
    } catch (error) { setMessage(error instanceof Error ? error.message : "读取图片素材失败"); }
  }, [base]);

  const poll = useCallback(async () => {
    try {
      const response = await fetch(`${base}/api/gif/task`);
      if (!response.ok) return;
      const next = await response.json() as GifTask;
      setTask(next);
      if (!next.running && next.done) { setMessage("GIF 已生成完成"); void load(); }
      if (!next.running && next.error) setMessage(next.error);
      if (!next.running && (next.done || next.error) && pollRef.current !== null) {
        window.clearInterval(pollRef.current); pollRef.current = null;
      }
    } catch { /* retain latest task status */ }
  }, [base, load]);

  useEffect(() => { void load(); return () => { if (pollRef.current !== null) window.clearInterval(pollRef.current); }; }, [load]);
  useEffect(() => {
    if (task.running && pollRef.current === null) {
      pollRef.current = window.setInterval(() => void poll(), 800);
      void poll();
    }
  }, [task.running, poll]);

  const uploadFiles = async (files: File[]) => {
    const valid = files.filter((file) => file.type.startsWith("image/"));
    if (!valid.length) { setMessage("请选择图片文件"); return; }
    setBusy(true);
    let success = 0;
    try {
      for (const file of valid) {
        setMessage(`正在上传：${file.name}`);
        const data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ""));
          reader.onerror = () => reject(new Error(`读取失败：${file.name}`));
          reader.readAsDataURL(file);
        });
        const response = await fetch(`${base}/api/gif/upload`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ data, name: file.name }),
        });
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.err || `上传失败：${file.name}`);
        success++;
      }
      setMessage(`成功上传 ${success} 张图片`);
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : "图片上传失败"); await load(); }
    finally { setBusy(false); }
  };

  const removeAsset = async (name: string) => {
    if (!window.confirm(`删除素材「${name}」？`)) return;
    try {
      const response = await fetch(`${base}/api/gif/delete`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name }) });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.err || "删除失败");
      setPicked((current) => current.filter((item) => item !== name));
      await load();
    } catch (error) { setMessage(error instanceof Error ? error.message : "删除素材失败"); }
  };

  const toggle = (name: string) => setPicked((current) => current.includes(name) ? current.filter((item) => item !== name) : [...current, name]);
  const move = (from: number, to: number) => setPicked((current) => {
    if (to < 0 || to >= current.length || from === to) return current;
    const next = [...current]; const [item] = next.splice(from, 1); next.splice(to, 0, item); return next;
  });

  const pasteImage = async () => {
    try {
      if (!navigator.clipboard?.read) throw new Error("当前环境不支持读取剪贴板，请使用 Ctrl+V 或上传图片。");
      const items = await navigator.clipboard.read();
      const files: File[] = [];
      for (const item of items) {
        const type = item.types.find((value) => value.startsWith("image/"));
        if (type) {
          const extension = type.split("/")[1] === "jpeg" ? "jpg" : type.split("/")[1];
          files.push(new File([await item.getType(type)], `clipboard-${Date.now()}.${extension}`, { type }));
        }
      }
      if (!files.length) throw new Error("剪贴板里没有图片");
      await uploadFiles(files);
    } catch (error) { setMessage(error instanceof Error ? error.message : "读取剪贴板失败"); }
  };

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files || []).filter((file) => file.type.startsWith("image/"));
      if (files.length) { event.preventDefault(); void uploadFiles(files); }
    };
    const onDrop = (event: DragEvent) => {
      const files = Array.from(event.dataTransfer?.files || []).filter((file) => file.type.startsWith("image/"));
      if (files.length) { event.preventDefault(); void uploadFiles(files); }
    };
    const onDragOver = (event: DragEvent) => { if (Array.from(event.dataTransfer?.types || []).includes("Files")) event.preventDefault(); };
    window.addEventListener("paste", onPaste); window.addEventListener("drop", onDrop); window.addEventListener("dragover", onDragOver);
    return () => { window.removeEventListener("paste", onPaste); window.removeEventListener("drop", onDrop); window.removeEventListener("dragover", onDragOver); };
  }, []);

  const start = async () => {
    if (picked.length < 2) { setMessage("至少选择 2 张图片"); return; }
    setTask({ running: true, pct: 0, log: "正在提交 GIF 生成任务…" });
    setMessage("GIF 生成任务已提交");
    try {
      const response = await fetch(`${base}/api/gif/run`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ files: picked, transition, trans, hold, loop: Number(loop), width: Number(width) || 0, height: Number(height) || 0, fps: Number(fps), bg, out: outName.trim() }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.err || "提交失败");
      if (pollRef.current === null) pollRef.current = window.setInterval(() => void poll(), 800);
      void poll();
    } catch (error) { setTask({ running: false, error: error instanceof Error ? error.message : "提交失败" }); setMessage(error instanceof Error ? error.message : "提交失败"); }
  };

  const cancel = async () => {
    try {
      const response = await fetch(`${base}/api/gif/cancel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.err || "停止失败");
      setMessage("已请求停止 GIF 生成");
      void poll();
    } catch (error) { setMessage(error instanceof Error ? error.message : "停止任务失败"); }
  };

  return <div className="concat-page gif-page">
    <div className="concat-toolbar">
      <div><div className="concat-eyebrow">ANIMATED IMAGE WORKFLOW</div><h1>GIF 制作</h1><p>多张图片编排播放顺序，添加切换效果并生成 GIF 动图。</p></div>
      <div className="concat-toolbar-actions"><button className="native-button" onClick={() => fileRef.current?.click()} disabled={busy}>＋ 上传图片</button><button className="native-button" onClick={() => void pasteImage()} disabled={busy}>粘贴截图</button>{task.running ? <button className="native-button danger" onClick={() => void cancel()}>停止任务</button> : <button className="native-button primary" onClick={() => void start()} disabled={picked.length < 2 || busy}>生成 GIF</button>}</div>
      <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(event) => { const files = Array.from(event.target.files || []); event.currentTarget.value = ""; void uploadFiles(files); }} />
    </div>
    <div className="gif-layout">
      <div className="concat-right-column">
        <section className="native-panel">
          <div className="native-panel-heading"><div><span className="native-kicker">01 / IMAGE ASSETS</span><h2>图片素材</h2></div><span className="native-muted">{images.length} 张图片</span></div>
          <div className="gif-asset-grid">
            {images.map((image) => <div className={`gif-asset ${picked.includes(image.name) ? "selected" : ""}`} key={image.name}>
              <button className="gif-asset-pick" onClick={() => toggle(image.name)}><img src={assetUrl(base, image.name)} alt="" loading="lazy" /><span>{picked.includes(image.name) ? "✓ 已选中" : "＋ 选择"}</span></button>
              <div className="gif-asset-meta"><strong title={image.name}>{image.name}</strong><small>{sizeText(image.size)}</small></div>
              <button className="gif-asset-delete" title="删除素材" onClick={() => void removeAsset(image.name)}>×</button>
            </div>)}
            {!images.length && <div className="concat-empty">还没有图片。上传、粘贴截图，或将图片文件拖到窗口中。</div>}
          </div>
          <div className="concat-library-footer"><span>{message}</span><button className="native-text-button" onClick={() => setPicked([])}>清空选择</button></div>
        </section>
        <section className="native-panel">
          <div className="native-panel-heading"><div><span className="native-kicker">02 / FRAME ORDER</span><h2>播放顺序</h2></div><span className="native-muted">拖动排序或使用箭头调整</span></div>
          <div className="gif-sequence">
            {picked.map((name, index) => <div className="gif-sequence-row" key={name} draggable onDragStart={(event) => { event.dataTransfer.setData("text/plain", String(index)); }} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); const from = Number(event.dataTransfer.getData("text/plain")); if (Number.isInteger(from)) move(from, index); }}>
              <span className="concat-order">{index + 1}</span><img src={assetUrl(base, name)} alt="" /><span className="concat-sequence-name">{name}</span>
              <button disabled={index === 0} onClick={() => move(index, index - 1)}>↑</button><button disabled={index === picked.length - 1} onClick={() => move(index, index + 1)}>↓</button><button className="remove" onClick={() => toggle(name)}>×</button>
            </div>)}
            {!picked.length && <div className="concat-empty">在上方选择图片，顺序就是 GIF 的播放顺序。</div>}
          </div>
          <div className="concat-summary">已选择 {picked.length} 张 · 每张停留 {hold.toFixed(1)} 秒 · 预计时长约 {total.toFixed(1)} 秒</div>
        </section>
      </div>
      <div className="concat-right-column">
        <section className="native-panel">
          <div className="native-panel-heading"><div><span className="native-kicker">03 / TRANSITION</span><h2>切换方式</h2></div></div>
          <div className="concat-settings-grid">
            <label>切换效果<select value={transition} onChange={(event) => setTransition(event.target.value)}>{TRANSITIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
            <label>过渡时长 <span>{trans.toFixed(2)}s</span><input type="range" min="0.1" max="1.5" step="0.05" value={trans} disabled={transition === "cut"} onChange={(event) => setTrans(Number(event.target.value))} /></label>
            <label>每张停留 <span>{hold.toFixed(1)}s</span><input type="range" min="0.2" max="5" step="0.1" value={hold} onChange={(event) => setHold(Number(event.target.value))} /></label>
            <label>循环次数<select value={loop} onChange={(event) => setLoop(event.target.value)}><option value="0">无限循环</option><option value="1">播放 2 次</option><option value="2">播放 3 次</option><option value="5">播放 6 次</option><option value="-1">不循环（单次）</option></select></label>
          </div>
        </section>
        <section className="native-panel">
          <div className="native-panel-heading"><div><span className="native-kicker">04 / CANVAS</span><h2>画面设置</h2></div></div>
          <div className="concat-settings-grid">
            <label>宽度（0 = 原图）<input type="number" min="0" step="2" value={width} onChange={(event) => setWidth(event.target.value)} /></label>
            <label>高度（0 = 按比例）<input type="number" min="0" step="2" value={height} onChange={(event) => setHeight(event.target.value)} /></label>
            <label>帧率<select value={fps} onChange={(event) => setFps(event.target.value)}><option value="10">10 fps</option><option value="15">15 fps</option><option value="20">20 fps</option><option value="25">25 fps</option></select></label>
            <label>背景色<select value={bg} onChange={(event) => setBg(event.target.value)}><option value="black">黑色</option><option value="white">白色</option><option value="0x1b3a6b">科技蓝</option></select></label>
            <label className="concat-output-name">输出文件名<input value={outName} onChange={(event) => setOutName(event.target.value)} placeholder="留空自动生成 GIF-日期-时间.gif" /></label>
          </div>
        </section>
        <section className="native-panel concat-task-panel">
          <div className="native-panel-heading"><div><span className="native-kicker">05 / EXPORT</span><h2>生成结果</h2></div><span className={task.running ? "concat-task-state running" : task.error ? "concat-task-state error" : task.done ? "concat-task-state done" : "concat-task-state"}>{task.running ? "正在生成" : task.error ? "生成失败" : task.done ? "已完成" : "等待开始"}</span></div>
          <div className="concat-progress"><span style={{ width: `${progress}%` }} /></div><div className="concat-task-meta"><span>{task.phase || "等待开始"}</span><strong>{progress.toFixed(0)}%</strong></div>
          <pre className="concat-log">{task.log?.trim() || task.error || "生成日志会显示在这里。"}</pre>
          {task.error && <p className="concat-error">{task.error}</p>}
          {task.done && outputUrl && <div className="gif-result"><div className="concat-result"><strong>{outputName}</strong><div><a href={outputUrl} target="_blank" rel="noreferrer">打开预览</a><a href={outputUrl} download={outputName}>下载 GIF</a></div></div><img src={outputUrl} alt="生成的 GIF 预览" /></div>}
        </section>
      </div>
    </div>
  </div>;
}
