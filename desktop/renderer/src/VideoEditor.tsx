import { useCallback, useEffect, useMemo, useState } from "react";

type Project = {
  stem: string;
  hasOriginal: boolean;
  hasBase: boolean;
  hasSrt: boolean;
  hasFinal: boolean;
  writing: boolean;
};
type Cue = { s: number; e: number; t: string };
type EditorState = {
  projects: Project[];
  stem: string | null;
  info: { fps: number; frames: number; duration: number; width: number; height: number } | null;
  subtitles: Cue[];
  hasSrt: boolean;
  hasFinal: boolean;
  writing: boolean;
  ffmpegOK: boolean;
};

export default function VideoEditor({ servicePort }: { servicePort: number }) {
  const base = `http://127.0.0.1:${servicePort}`;
  const [data, setData] = useState<EditorState | null>(null);
  const [stem, setStem] = useState("");
  const [cues, setCues] = useState<Cue[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("正在读取本地项目…");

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
      setMessage(next.stem ? "项目已加载" : "还没有可剪辑的视频项目");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "无法连接本地处理服务");
    } finally {
      setBusy(false);
    }
  }, [base]);

  useEffect(() => { void load(); }, [load]);

  const project = useMemo(() => data?.projects.find((item) => item.stem === stem), [data, stem]);
  const fps = data?.info?.fps || 30;
  const videoUrl = stem ? `${base}/api/video?stem=${encodeURIComponent(stem)}` : "";

  const updateCue = (index: number, patch: Partial<Cue>) => {
    setCues((current) => current.map((cue, i) => i === index ? { ...cue, ...patch } : cue));
  };
  const seekToCue = (cue: Cue) => {
    const video = document.querySelector<HTMLVideoElement>("#native-editor-video");
    if (video) {
      video.currentTime = Math.max(0, cue.s / fps);
      video.pause();
    }
  };
  const save = async () => {
    if (!stem) return;
    setBusy(true);
    setMessage("正在保存字幕…");
    try {
      const response = await fetch(`${base}/api/subtitles`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stem, fps, subtitles: cues }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.err || "保存字幕失败");
      setMessage(`字幕已保存 · ${result.count} 条`);
      setData((current) => current ? { ...current, hasSrt: true } : current);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "保存字幕失败");
    } finally {
      setBusy(false);
    }
  };
  const addCue = () => {
    const last = cues[cues.length - 1];
    const start = last ? last.e + 1 : 0;
    setCues((current) => [...current, { s: start, e: start + Math.round(fps), t: "" }]);
  };

  return (
    <div className="native-editor">
      <div className="native-editor-toolbar">
        <div className="native-project-picker">
          <label htmlFor="native-project">当前项目</label>
          <select id="native-project" value={stem} disabled={busy || !data?.projects.length}
            onChange={(event) => { setStem(event.target.value); void load(event.target.value); }}>
            {(data?.projects ?? []).map((item) => (
              <option key={item.stem} value={item.stem}>
                {item.stem}{item.writing ? " · 录制中" : ""}{item.hasFinal ? " · 已出片" : ""}
              </option>
            ))}
          </select>
          <button className="native-quiet-button" onClick={() => void load(stem)} disabled={busy}>刷新</button>
        </div>
        <div className="native-project-meta">
          {data?.info ? `${data.info.width} × ${data.info.height} · ${fps.toFixed(2)} fps · ${data.info.duration.toFixed(1)} 秒` : "等待选择视频项目"}
        </div>
      </div>

      <div className="native-editor-grid">
        <section className="native-preview-panel">
          <div className="native-panel-heading"><strong>视频预览</strong><span>本地素材</span></div>
          {stem && project && (project.hasOriginal || project.hasBase) ? (
            <video id="native-editor-video" className="native-video" src={videoUrl} controls preload="metadata" />
          ) : (
            <div className="native-video-empty"><span>▣</span><strong>暂无可预览的视频</strong><small>选择一个已有原片或底片的项目</small></div>
          )}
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
                <textarea aria-label={`第 ${index + 1} 条字幕`} rows={2} value={cue.t}
                  onChange={(event) => updateCue(index, { t: event.target.value })} placeholder="输入字幕文字…" />
                <button className="native-delete-cue" title="删除字幕" onClick={() => setCues((current) => current.filter((_, i) => i !== index))}>×</button>
              </div>
            )) : <div className="native-subtitle-empty">这个项目还没有字幕。可以添加字幕，或稍后接入自动识别功能。</div>}
          </div>
          <div className="native-editor-status"><span className="state-dot" />{message}</div>
        </section>
      </div>
    </div>
  );
}
