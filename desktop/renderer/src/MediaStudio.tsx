import { useCallback, useEffect, useMemo, useState } from "react";
import { createApi } from "./apiClient";

type Props = { servicePort: number; mode: "dub" | "effect" };
type Video = { name: string; path: string; size: number; mtime: number; output?: boolean };
type Voice = { key: string; name: string };
type Meta = { width: number; height: number; fps: number; frames: number; duration: number };

const EFFECTS = [
  { key: "rise", name: "字幕上升", desc: "文字从底部逐渐上升到指定位置并停留" },
  { key: "fade", name: "淡入淡出", desc: "文字渐显渐隐，可配时长" },
  { key: "typewriter", name: "打字机", desc: "文字逐字出现，适合强调文案" },
  { key: "scroll", name: "滚动跑马灯", desc: "文字上下左右滚动" },
];

export default function MediaStudio({ servicePort, mode }: Props) {
  const client = useMemo(() => createApi(servicePort), [servicePort]);
  const base = client.base;
  const isDub = mode === "dub";

  const [videos, setVideos] = useState<Video[]>([]);
  const [video, setVideo] = useState("");
  const [meta, setMeta] = useState<Meta | null>(null);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [aiConfigured, setAiConfigured] = useState(false);
  const [videoDir, setVideoDir] = useState("");
  const [outputDir, setOutputDir] = useState("");
  const [showConfig, setShowConfig] = useState(false);

  // 配音字幕
  const [text, setText] = useState("");
  const [description, setDescription] = useState("");
  const [voice, setVoice] = useState("xiaoxiao");
  const [fontSize, setFontSize] = useState(32);
  const [rate, setRate] = useState("+0%");

  // 效果处理
  const [effect, setEffect] = useState("rise");
  const [color, setColor] = useState("#FFFFFF");
  const [start, setStart] = useState(0.2);
  const [end, setEnd] = useState(0);
  const [eraseOriginal, setEraseOriginal] = useState(false);
  const [riseFrom, setRiseFrom] = useState(94);
  const [riseTo, setRiseTo] = useState(30);
  const [posY, setPosY] = useState(50);
  const [scrollDir, setScrollDir] = useState("up");

  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("正在初始化…");
  const [kind, setKind] = useState("");
  const [log, setLog] = useState("");
  const [output, setOutput] = useState("");

  const api = useCallback((path: string, options?: RequestInit) => client.get(path, options), [client]);
  const post = useCallback((path: string, body: unknown) => client.post(path, body), [client]);
  const tell = (s: string, k = "") => { setStatus(s); setKind(k); };

  const refreshVideos = useCallback(async (select = "") => {
    const d = await api("/api/media/videos");
    if (!d.ok) throw new Error(d.err || "读取视频失败");
    const list: Video[] = d.videos || [];
    setVideos(list);
    const pick = select || list.find((v) => !v.output)?.path || "";
    setVideo(pick);
  }, [api]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const results = await Promise.all([api("/api/media/status"), api("/api/media/videos")]);
        if (!alive) return;
        setVoices(results[0].voices || []);
        setAiConfigured(!!results[0].ai?.configured);
        setVideoDir(results[0].videoDir || "");
        setOutputDir(results[0].outputDir || "");
        const list: Video[] = results[1].videos || [];
        setVideos(list);
        const pick = list.find((v) => !v.output)?.path || "";
        setVideo(pick);
        tell(list.length ? "已就绪，请选择视频。" : "暂无视频，请上传一个视频文件。", "done");
      } catch (e) {
        if (alive) tell("初始化失败：" + (e as Error).message, "error");
      }
    })();
    return () => { alive = false; };
  }, [api]);

  // 选中视频后读取时长/分辨率
  useEffect(() => {
    if (!video) { setMeta(null); return; }
    let alive = true;
    (async () => {
      try {
        const d = await api("/api/media/probe?path=" + encodeURIComponent(video));
        if (!alive) return;
        if (d.ok) {
          setMeta(d.meta);
          setEnd((prev) => (prev > 0 ? prev : Number((d.meta.duration || 0).toFixed(2))));
        } else setMeta(null);
      } catch { if (alive) setMeta(null); }
    })();
    return () => { alive = false; };
  }, [api, video]);

  const upload = (files: FileList | null) => {
    if (!files?.length) return;
    const file = files[0];
    const reader = new FileReader();
    reader.onload = async () => {
      setBusy(true);
      try {
        const d = await post("/api/media/upload", { name: file.name, data: reader.result });
        if (!d.ok) throw new Error(d.err || "上传失败");
        await refreshVideos(d.path);
        setOutput("");
        tell("上传完成：" + d.name, "done");
      } catch (e) { tell("上传失败：" + (e as Error).message, "error"); }
      finally { setBusy(false); }
    };
    reader.readAsDataURL(file);
  };

  const genScript = async () => {
    if (!description.trim()) { tell("请先填写视频内容描述。", "error"); return; }
    setBusy(true);
    try {
      const d = await post("/api/media/script", { description: description.trim(), video });
      if (!d.ok) throw new Error(d.err || "生成失败");
      setText(d.text || "");
      tell("文案已生成，可继续修改后配音。", "done");
    } catch (e) { tell("生成文案失败：" + (e as Error).message, "error"); }
    finally { setBusy(false); }
  };

  const run = async (path: string, body: unknown, label: string) => {
    const previous = await api("/api/task");
    const started = await post(path, body);
    if (!started.ok) throw new Error(started.err || "任务启动失败");
    setOutput("");
    tell(label, "running");
    const begin = Date.now();
    while (Date.now() - begin < 86400000) {
      await new Promise((r) => setTimeout(r, 1000));
      const t = await api("/api/task");
      setLog(t.log || "等待任务输出…");
      if (t.id !== previous.id && !t.running) {
        if (t.error) throw new Error(t.error);
        if (!t.done) throw new Error("任务未成功结束，请检查日志");
        return t.output || "";
      }
      if (t.id !== previous.id && t.running) tell("进行中 · " + (t.phase || "处理中"), "running");
    }
    throw new Error("任务等待超时");
  };

  const action = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); } catch (e) { tell((e as Error).message, "error"); }
    finally { setBusy(false); }
  };

  const submitDub = () => action(async () => {
    if (!video) throw new Error("请先选择视频");
    if (!text.trim()) throw new Error("请填写解说文案");
    const out = await run("/api/media/dub", { video, text: text.trim(), voice, fontSize, rate }, "正在生成配音与字幕…");
    setOutput(out);
    tell("配音字幕已生成。", "done");
  });

  const submitEffect = () => action(async () => {
    if (!video) throw new Error("请先选择视频");
    if (!text.trim()) throw new Error("请填写文字内容");
    const h = meta?.height || 1280;
    const params: Record<string, unknown> = {
      fontSize, fontColor: color, start, end: end || (meta?.duration || 0),
      eraseOriginal,
      riseFrom: Math.round(h * riseFrom / 100),
      riseTo: Math.round(h * riseTo / 100),
      fadeY: Math.round(h * posY / 100),
      typeY: Math.round(h * posY / 100),
      scrollY: Math.round(h * posY / 100),
      scrollDir,
    };
    const out = await run("/api/media/effect", { video, effect, text: text.trim(), params }, "正在处理画面效果…");
    setOutput(out);
    tell("效果处理已完成。", "done");
  });

  const outUrl = output ? base + "/api/media/output?path=" + encodeURIComponent(output) : "";
  const dlUrl = output ? base + "/api/media/download?path=" + encodeURIComponent(output) : "";

  return <div className="promo-page">
    <div className="tool-page-heading">
      <div>
        <span className="panel-kicker">{isDub ? "DUB & SUBTITLE" : "VIDEO EFFECTS"}</span>
        <h1>{isDub ? "视频配音" : "视频效果处理"}</h1>
        <p>{isDub ? "给已有视频配解说和字幕：粘贴或 AI 生成文案 → 选音色 → 配音、字幕、对齐一步完成" : "给视频叠加文字动画：字幕上升、淡入淡出、打字机、滚动，可擦除原烧录字幕重做"}</p>
      </div>
    </div>

    <section className="native-card">
      <h2>1. 选择视频</h2>
      <p className="native-hint">从已上传的视频中选择，或上传新视频。支持 MP4、MOV、MKV、WEBM。</p>
      <div className="promo-actions">
        <select value={video} disabled={busy} onChange={(e) => { setVideo(e.target.value); setOutput(""); }} style={{ flex: "1 1 320px", maxWidth: "none" }}>
          <option value="">选择视频…</option>
          {videos.map((v, i) => <option key={v.path + i} value={v.path}>{v.name}{v.output ? "（成品）" : ""}</option>)}
        </select>
        <label className="native-upload">＋ 上传视频<input type="file" accept="video/mp4,video/quicktime,video/webm,video/x-matroska" disabled={busy} onChange={(e) => { upload(e.target.files); e.currentTarget.value = ""; }} /></label>
      </div>
      {meta && <div className="promo-badges"><span>{meta.width}×{meta.height}</span><span>{meta.fps.toFixed(1)} fps</span><span>{meta.duration.toFixed(2)} 秒</span></div>}
      <div className="ms-dir-info">
        <span className="ms-dir-label">视频目录</span>
        <code className="ms-dir-path" title={videoDir}>{videoDir || "读取中…"}</code>
        <span className="ms-dir-hint">上传的视频和已有视频都在这里读取</span>
      </div>
    </section>

    {isDub ? (
      <div className="promo-grid">
        <section className="native-card">
          <h2>2. 解说文案</h2>
          <p className="native-hint">可直接粘贴文案；或填写视频内容描述，让 AI 按画面顺序生成。文案长度会自动适配视频时长。</p>
          <label className="promo-field">AI 生成依据（视频内容描述）<textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={4000} disabled={busy} placeholder="例如：操作录屏，先打开技能列表选中周报教练，再把零散记录粘贴进去，AI 生成结构化周报，最后翻看成品。" /></label>
          <div className="promo-actions"><button disabled={busy || !description.trim() || !aiConfigured} onClick={genScript}>AI 生成文案</button>{!aiConfigured && <span className="native-hint">未配置 DeepSeek key，AI 生成不可用，可直接手动粘贴文案。</span>}</div>
          <label className="promo-field">解说文案（可手动粘贴 / 修改）<textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} disabled={busy} placeholder="粘贴解说词，画面做什么就说什么。" style={{ minHeight: 160 }} /></label>
          <div className="native-hint">已输入 {text.length} 字</div>
        </section>
        <section className="native-card">
          <h2>3. 配音设置</h2>
          <div className="promo-field"><label>音色</label><select value={voice} disabled={busy} onChange={(e) => setVoice(e.target.value)}>{voices.map((v) => <option key={v.key} value={v.key}>{v.name}</option>)}</select></div>
          <div className="promo-field"><label>语速</label><select value={rate} disabled={busy} onChange={(e) => setRate(e.target.value)}><option value="+0%">正常</option><option value="+10%">稍快 +10%</option><option value="+20%">快 +20%</option><option value="-10%">稍慢 -10%</option></select></div>
          <div className="promo-field"><label>字幕字号：{fontSize}px</label><input type="range" min={20} max={56} step={2} value={fontSize} disabled={busy} onChange={(e) => setFontSize(Number(e.target.value))} /></div>
          <p className="native-hint">字幕按配音句子边界自动分页，烧录在画面底部；配音时长会自动对齐视频时长。</p>
          <div className="promo-actions"><button className="primary" disabled={busy || !video || !text.trim()} onClick={submitDub}>生成配音字幕视频</button></div>
        </section>
      </div>
    ) : (
      <div className="promo-grid">
        <section className="native-card">
          <h2>2. 效果与文字</h2>
          <div className="ms-effect-list">
            {EFFECTS.map((e) => <button key={e.key} className={`ms-effect ${effect === e.key ? "active" : ""}`} disabled={busy} onClick={() => setEffect(e.key)}><strong>{e.name}</strong><small>{e.desc}</small></button>)}
          </div>
          <label className="promo-field">文字内容<textarea value={text} onChange={(e) => setText(e.target.value)} maxLength={500} disabled={busy} placeholder="输入要叠加的文字，例如：飞卫AI，授人以渔，让AI真正帮你做事" style={{ minHeight: 90 }} /></label>
          <label className="ms-check"><input type="checkbox" checked={eraseOriginal} onChange={(e) => setEraseOriginal(e.target.checked)} disabled={busy} />先擦除画面底部已烧录的原字幕，再用动画重做</label>
          <p className="native-hint">擦除会逐帧处理，耗时较长；仅在原字幕位于画面最底部、且为浅色文字时效果好。</p>
        </section>
        <section className="native-card">
          <h2>3. 动画参数</h2>
          <div className="ms-params">
            <div className="promo-field"><label>字号：{fontSize}px</label><input type="range" min={20} max={80} step={2} value={fontSize} disabled={busy} onChange={(e) => setFontSize(Number(e.target.value))} /></div>
            <div className="promo-field"><label>颜色</label><input type="color" value={color} disabled={busy} onChange={(e) => setColor(e.target.value)} style={{ width: 56, height: 34, padding: 0, border: "none", background: "none" }} /></div>
            <div className="promo-field"><label>出现时间（秒）</label><input type="number" min={0} step={0.1} value={start} disabled={busy} onChange={(e) => setStart(Number(e.target.value))} /></div>
            <div className="promo-field"><label>结束时间（秒）</label><input type="number" min={0} step={0.1} value={end} disabled={busy} onChange={(e) => setEnd(Number(e.target.value))} /></div>
            {effect === "rise" && <>
              <div className="promo-field"><label>起始位置（屏高%）：{riseFrom}%</label><input type="range" min={50} max={100} step={1} value={riseFrom} disabled={busy} onChange={(e) => setRiseFrom(Number(e.target.value))} /></div>
              <div className="promo-field"><label>终止位置（屏高%）：{riseTo}%</label><input type="range" min={5} max={60} step={1} value={riseTo} disabled={busy} onChange={(e) => setRiseTo(Number(e.target.value))} /></div>
            </>}
            {(effect === "fade" || effect === "typewriter" || effect === "scroll") && <div className="promo-field"><label>垂直位置（屏高%）：{posY}%</label><input type="range" min={5} max={95} step={1} value={posY} disabled={busy} onChange={(e) => setPosY(Number(e.target.value))} /></div>}
            {effect === "scroll" && <div className="promo-field"><label>滚动方向</label><select value={scrollDir} disabled={busy} onChange={(e) => setScrollDir(e.target.value)}><option value="up">向上</option><option value="down">向下</option><option value="left">向左</option><option value="right">向右</option></select></div>}
          </div>
          <div className="promo-actions"><button className="primary" disabled={busy || !video || !text.trim()} onClick={submitEffect}>生成效果视频</button></div>
        </section>
      </div>
    )}

    <section className="native-card ms-config-card">
      <button className="ms-config-toggle" disabled={busy} onClick={() => setShowConfig((v) => !v)}>
        <span>{showConfig ? "▾" : "▸"} 配置说明（视频目录 / AI 文案 key）</span>
      </button>
      {showConfig && <div className="ms-config-body">
        <div className="ms-config-block">
          <h3>视频目录怎么改</h3>
          <p>工具默认读取项目下的 <code>user_data/videos</code>，成品输出到 <code>user_data/media-studio</code>。当前路径：</p>
          <ul>
            <li>读取目录：<code>{videoDir || "—"}</code></li>
            <li>成品目录：<code>{outputDir || "—"}</code></li>
          </ul>
          <p>要换目录，打开项目根目录的 <code>config.json</code>，把 <code>recordDir</code> 改成你的文件夹路径，例如：</p>
          <pre>{"\"recordDir\": \"E:\\\\我的视频\""}</pre>
          <p className="ms-config-note">改完需重启应用生效。留空则用默认目录；旧目录里已有工程文件时会自动兼容读取。</p>
        </div>
        <div className="ms-config-block">
          <h3>AI 生成文案的 key 怎么配</h3>
          <p>文案生成走 DeepSeek。当前状态：<strong className={aiConfigured ? "ms-ok" : "ms-warn"}>{aiConfigured ? "已配置" : "未配置（可手动粘贴文案）"}</strong></p>
          <p>没有 key 也能用——直接在文案框粘贴即可。要开启 AI 生成，去 <code>platform.deepseek.com</code> 注册并创建 API key，然后在 <code>config.json</code> 里加一行：</p>
          <pre>{"\"deepseekApiKey\": \"sk-你的key\""}</pre>
          <p className="ms-config-note">key 只保存在本机、仅发给 DeepSeek。改完同样需重启应用生效。也可改用系统环境变量 <code>DEEPSEEK_API_KEY</code>，但 config.json 优先。</p>
        </div>
      </div>}
    </section>

    {output && <section className="native-card">
      <h2>成品预览</h2>
      <div className="promo-video"><video controls src={outUrl} /><div className="promo-actions"><a href={dlUrl} download>下载 MP4</a><button onClick={() => { setVideo(output); setOutput(""); }}>用这个成品再做处理</button></div></div>
    </section>}

    <section className={"native-task-status " + kind}><strong>{status}</strong><pre className="native-task-log">{log || "任务阶段和日志将在这里显示。"}</pre></section>
  </div>;
}
