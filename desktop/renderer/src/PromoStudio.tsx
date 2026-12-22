import { useCallback, useEffect, useState } from "react";

type Asset = { id: string; name: string; kind: string; duration?: number };
type Part = { sceneId:string; assetId?:string; label:string; text:string; shot?:string; visual?:string };
type Job = { id:string; projectName:string; description?:string; aspect?:string; assets:Asset[]; script:Part[]; baseReady:boolean; finalReady:boolean; referenceAudio?:string; voiceFeaturesReady:boolean };
type Props = { servicePort:number };

export default function PromoStudio({ servicePort }: Props) {
  const base = "http://127.0.0.1:" + servicePort;
  const [projects,setProjects] = useState<{id:string;name:string}[]>([]);
  const [job,setJob] = useState<Job|null>(null);
  const [newName,setNewName] = useState("");
  const [description,setDescription] = useState("");
  const [scenePrompt,setScenePrompt] = useState("");
  const [sceneAssetId,setSceneAssetId] = useState("");
  const [aspect,setAspect] = useState("portrait");
  const [clips,setClips] = useState<{name:string;dur?:number}[]>([]);
  const [audio,setAudio] = useState("");
  const [ai,setAi] = useState("检查中");
  const [voice,setVoice] = useState(false);
  const [consent,setConsent] = useState(false);
  const [busy,setBusy] = useState(false);
  const [status,setStatus] = useState("正在初始化…");
  const [kind,setKind] = useState("");
  const [log,setLog] = useState("");

  const api = useCallback(async (path:string, options?:RequestInit) => {
    const r = await fetch(base + path, options);
    const type = r.headers.get("content-type") || "";
    const data = type.includes("application/json") ? await r.json() : await r.text();
    if (!r.ok) throw new Error(typeof data === "string" ? data : data.err || r.statusText);
    return data;
  },[base]);
  const post = useCallback((path:string, body:unknown) => api(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)}),[api]);
  const tell = (s:string,k="") => {setStatus(s);setKind(k);};
  const loadJob = useCallback(async (id:string) => {
    const j = await api("/api/promo/job?id="+encodeURIComponent(id));
    setJob(j);setDescription(j.description||"");setAspect(j.aspect||"portrait");setAudio(j.referenceAudio||"");setSceneAssetId(j.assets?.[0]?.id||"");
    window.localStorage.setItem("zerofocus-promotion-job",j.id);
  },[api]);
  const refreshAudio = useCallback(async (selected="") => {
    const d = await api("/api/promo/audio/list");setClips(d.clips||[]);
    setAudio((d.clips||[]).some((c:{name:string})=>c.name===selected)?selected:"");
  },[api]);

  useEffect(()=>{let alive=true;(async()=>{
    try{
      const results=await Promise.all([api("/api/promo/ai/status"),api("/api/promo/voice/status"),api("/api/promo/projects")]);
      if(!alive)return;
      setAi(results[0].configured ? results[0].provider+" · "+results[0].model : "本地模板模式");
      setVoice(!!results[1].available);setProjects(results[2].projects||[]);
      const old=window.localStorage.getItem("zerofocus-promotion-job");
      const selected=(results[2].projects||[]).find((p:{id:string})=>p.id===old)||(results[2].projects||[])[0];
      if(selected){await loadJob(selected.id);await refreshAudio("");}
      else await refreshAudio("");
      if(alive)tell(selected?"项目已就绪。":"暂无项目，请先创建 Promotion 项目。","done");
    }catch(e){if(alive)tell("初始化失败："+(e as Error).message,"error");}
  })();return()=>{alive=false;};},[api,loadJob,refreshAudio]);

  const refreshProjects = async (selected="") => {
    const d=await api("/api/promo/projects");if(!d.ok)throw new Error(d.err||"读取项目失败");
    setProjects(d.projects||[]);if(selected)await loadJob(selected);
  };
  const create = async () => {
    if(!newName.trim())return;setBusy(true);
    try{const d=await post("/api/promo/create",{name:newName.trim()});if(!d.ok)throw new Error(d.err||"创建失败");
      setNewName("");await refreshProjects(d.job.id);await refreshAudio("");tell("项目已创建，请添加素材。","done");
    }catch(e){tell((e as Error).message,"error");}finally{setBusy(false);}
  };
  const save = async () => {
    if(!job)return;
    const d=await post("/api/promo/save",{id:job.id,description,aspect,assets:job.assets.map(a=>({id:a.id}))});
    if(!d.ok)throw new Error(d.err||"保存失败");setJob(d.job);tell("项目说明和素材顺序已保存。","done");
  };
  const upload = async (files:FileList|null) => {
    if(!job||!files?.length)return;setBusy(true);
    try{for(const file of Array.from(files)){
      const r=await fetch(base+"/api/promo/upload?job="+encodeURIComponent(job.id)+"&name="+encodeURIComponent(file.name),{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:file});
      const d=await r.json();if(!r.ok||!d.ok)throw new Error(d.err||"上传失败");
      setJob(cur=>cur?{...cur,assets:[...cur.assets,d.asset],script:[],baseReady:false,finalReady:false}:cur);setSceneAssetId(cur=>cur||d.asset.id);
    }tell("素材上传完成。","done");}catch(e){tell("上传失败："+(e as Error).message,"error");}finally{setBusy(false);}
  };
  const move = (i:number,delta:number) => setJob(cur=>{
    if(!cur||i+delta<0||i+delta>=cur.assets.length)return cur;
    const assets=[...cur.assets];[assets[i],assets[i+delta]]=[assets[i+delta],assets[i]];
    return {...cur,assets,baseReady:false,finalReady:false};
  });
  const remove = async (asset:Asset) => {
    if(!job||!window.confirm("从项目移除 "+asset.name+"？"))return;setBusy(true);
    try{const d=await post("/api/promo/asset/delete",{id:job.id,asset:asset.id});if(!d.ok)throw new Error(d.err||"移除失败");
      setJob(cur=>cur?{...cur,assets:cur.assets.filter(a=>a.id!==asset.id),baseReady:false,finalReady:false}:cur);tell("素材已移除。","done");
    }catch(e){tell((e as Error).message,"error");}finally{setBusy(false);}
  };
  const saveScript = async () => {
    if(!job)return;const d=await post("/api/promo/script/save",{id:job.id,script:job.script});
    if(!d.ok)throw new Error(d.err||"保存分镜失败");setJob(d.job||{...job,finalReady:false,baseReady:false});tell("场景脚本已保存。","done");
  };
  const run = async (path:string,body:unknown,label:string) => {
    const previous=await api("/api/task");const started=await post(path,body);
    if(!started.ok)throw new Error(started.err||"任务启动失败");tell(label,"running");
    const begin=Date.now();
    while(Date.now()-begin<86400000){
      await new Promise(resolve=>setTimeout(resolve,1000));const t=await api("/api/task");setLog(t.log||"等待任务输出…");
      if(t.id!==previous.id&&!t.running){if(t.error)throw new Error(t.error);if(!t.done)throw new Error("任务未成功结束，请检查日志");return;}
      if(t.id!==previous.id&&t.running)tell("进行中 · "+(t.phase||"处理中"),"running");
    }throw new Error("任务等待超时");
  };
  const action = async (fn:()=>Promise<void>) => {setBusy(true);try{await fn();}catch(e){tell((e as Error).message,"error");}finally{setBusy(false);}};
  const generate = () => action(async()=>{if(!job)return;await save();await run("/api/promo/script",{id:job.id},"正在生成旁白与素材顺序…");await loadJob(job.id);tell("文案和素材顺序已生成。","done");});
  const addScene = () => action(async()=>{
    if(!job)return;
    if(!job.script.length)throw new Error("请先生成初始分镜，再增加场景");
    if(!scenePrompt.trim())throw new Error("请先输入新增分镜的提示词");
    if(!sceneAssetId)throw new Error("请选择该分镜使用的素材");
    tell("DeepSeek 正在根据提示词设计新增分镜…","running");
    const d=await post("/api/promo/scene/add",{id:job.id,prompt:scenePrompt.trim(),assetId:sceneAssetId});
    if(!d.ok)throw new Error(d.err||"新增分镜失败");
    setJob(d.job);setScenePrompt("");tell("已根据提示词新增分镜，可继续编辑镜头说明和旁白。","done");
  });
  const removeScene = (sceneId:string) => setJob(cur=>cur?{...cur,script:cur.script.filter(p=>p.sceneId!==sceneId),baseReady:false,finalReady:false,voiceFeaturesReady:false}:cur);
  const sceneMedia = (part:Part) => {
    if(!job)return null;
    const assetId=part.assetId||part.sceneId;
    const asset=job.assets.find(a=>a.id===assetId);
    if(!asset)return null;
    const src=base+"/api/promo/asset?job="+encodeURIComponent(job.id)+"&asset="+encodeURIComponent(asset.id);
    return asset.kind==="image"
      ? <img className="promo-scene-image" src={src} alt={asset.name}/>
      : <video className="promo-scene-video" controls preload="metadata" src={src}/>;
  };
  const renderBase = () => action(async()=>{if(!job)return;await saveScript();await run("/api/promo/render-base",{id:job.id},"正在生成静音预览…");await loadJob(job.id);tell("静音预览已完成。","done");});
  const extract = () => action(async()=>{if(!job)return;await saveScript();await run("/api/promo/voice/extract",{id:job.id,audio,consent},"正在提取参考音色…");await loadJob(job.id);tell("参考音色已提取。","done");});
  const final = () => action(async()=>{if(!job)return;await saveScript();await run("/api/promo/render-final",{id:job.id},"正在生成配音、字幕和最终视频…");await loadJob(job.id);tell("最终视频和字幕已生成。","done");});
  const fetchSource = () => action(async()=>{if(!job)return;const d=await post("/api/promo/source",{id:job.id,description});if(!d.ok)throw new Error(d.err||"抓取失败");setJob(d.job);setDescription(d.job.description||"");tell("网页内容已抓取，请检查描述。","done");});
  const out = (kind:string) => base+"/api/promo/output?job="+encodeURIComponent(job?.id||"")+"&kind="+kind;

  return <div className="promo-page">
    <div className="tool-page-heading"><div><span className="panel-kicker">PROMOTION STUDIO</span><h1>配音字幕成片</h1><p>素材与描述 → 旁白文案 → 静音预览 → 配音与字幕成片</p></div></div>
    <section className="native-card promo-projectbar"><label>当前项目</label>
      <select value={job?.id||""} disabled={busy} onChange={e=>{const id=e.target.value;if(id)action(async()=>{await save();await loadJob(id);});}}>
        <option value="">选择项目</option>{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
      <input value={newName} onChange={e=>setNewName(e.target.value)} placeholder="新项目名称"/>
      <button disabled={busy||!newName.trim()} onClick={create}>＋ 新建项目</button>
      <button disabled={busy||!job} onClick={()=>action(save)}>保存项目</button>
    </section>
    <div className="promo-grid">
      <section className="native-card"><h2>1. 上传视频 / 图片</h2><p className="native-hint">支持 MP4、MOV、MKV、WEBM 和 JPG、PNG、WEBP、BMP。</p>
        <label className="native-upload">＋ 添加素材<input type="file" multiple accept="video/mp4,video/quicktime,video/webm,video/x-matroska,image/jpeg,image/png,image/webp,image/bmp" disabled={!job||busy} onChange={e=>{upload(e.target.files);e.currentTarget.value="";}}/></label>
        <div className="promo-assets">{job?.assets.map((a,i)=><div className="promo-asset" key={a.id}><span>{i+1}</span><div className="promo-asset-copy"><strong>{a.name}</strong><small>{a.kind==="video"?"视频":"图片"}{a.duration?" · "+a.duration+" 秒":""}</small></div><button disabled={busy||i===0} onClick={()=>move(i,-1)}>↑</button><button disabled={busy||i===job.assets.length-1} onClick={()=>move(i,1)}>↓</button><button disabled={busy} onClick={()=>remove(a)}>移除</button></div>)||<div className="native-empty">先创建项目，再添加素材。</div>}</div>
        <label className="promo-field">补充描述<textarea value={description} onChange={e=>setDescription(e.target.value)} maxLength={12000} disabled={!job||busy} placeholder="描述主题、用途、讲解重点或素材对应内容。"/></label>
        <div className="promo-actions"><button disabled={!job||busy||!/https?:\/\//i.test(description)} onClick={fetchSource}>抓取网页内容</button><label>输出比例<select value={aspect} onChange={e=>setAspect(e.target.value)}><option value="portrait">竖屏 9:16</option><option value="landscape">横屏 16:9</option></select></label></div>
      </section>
      <section className="native-card promo-storyboard"><h2>2. 场景脚本</h2>
        <div className="promo-badges"><span>{ai}</span><span>{job?.script.length?job.script.length+" 个分镜":"待生成分镜"}</span><span>{job?.baseReady?"预览已生成":"尚未生成预览"}</span></div>
        <p className="native-hint">根据上传资料规划视频分镜。每个分镜可查看画面来源、镜头设计和旁白；AI 仅依据文件信息与文字描述，不会识别素材画面。</p>
        <div className="promo-storyboard-toolbar">
          <button className="primary" disabled={!job||busy||!job.assets.length} onClick={generate}>AI 生成初始分镜</button>
          <button disabled={!job?.script.length||busy} onClick={()=>action(saveScript)}>保存场景脚本</button>
        </div>
        <div className="promo-scene-list">{job?.script.map((p,i)=>{
          const assetId=p.assetId||p.sceneId;
          const asset=job.assets.find(a=>a.id===assetId);
          const extra=p.sceneId.startsWith("scene-");
          return <article className="promo-scene-card" key={p.sceneId}>
            <div className="promo-scene-heading"><span className="promo-scene-number">{String(i+1).padStart(2,"0")}</span><input aria-label="分镜标题" value={p.label} maxLength={80} disabled={busy} onChange={e=>setJob(cur=>cur?{...cur,script:cur.script.map(x=>x.sceneId===p.sceneId?{...x,label:e.target.value}:x)}:cur)}/><span className="promo-scene-kind">{p.sceneId==="cover"?"开场":p.sceneId==="outro"?"结尾":asset?.kind==="video"?"视频素材":"图片素材"}</span>{extra&&<button disabled={busy} onClick={()=>removeScene(p.sceneId)}>删除</button>}</div>
            <div className="promo-scene-body">{sceneMedia(p)}
              <div className="promo-scene-fields">
                <label>镜头设计<textarea value={p.shot||""} placeholder="镜头景别、运动方式、画面节奏…" maxLength={160} disabled={busy} onChange={e=>setJob(cur=>cur?{...cur,script:cur.script.map(x=>x.sceneId===p.sceneId?{...x,shot:e.target.value}:x)}:cur)}/></label>
                <label>场景画面说明<textarea value={p.visual||""} placeholder="描述这一镜头要呈现的场景…" maxLength={240} disabled={busy} onChange={e=>setJob(cur=>cur?{...cur,script:cur.script.map(x=>x.sceneId===p.sceneId?{...x,visual:e.target.value}:x)}:cur)}/></label>
                <label>旁白 / 字幕<textarea value={p.text} maxLength={1000} disabled={busy} onChange={e=>setJob(cur=>cur?{...cur,script:cur.script.map(x=>x.sceneId===p.sceneId?{...x,text:e.target.value}:x)}:cur)}/></label>
              </div>
            </div>
          </article>;
        })||<div className="native-empty">上传素材后，点击“AI 生成初始分镜”。</div>}</div>
        <div className="promo-add-scene">
          <strong>通过提示词增加分镜</strong>
          <p className="native-hint">描述希望新增的镜头内容，并选择一个已有素材作为画面来源。</p>
          <div className="promo-add-scene-controls"><select value={sceneAssetId} disabled={!job?.assets.length||busy} onChange={e=>setSceneAssetId(e.target.value)}>{job?.assets.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select><textarea value={scenePrompt} maxLength={1200} disabled={!job||busy} placeholder="例如：增加一个产品细节特写镜头，先从整体过渡到关键部位，配合简短旁白强调核心卖点。 " onChange={e=>setScenePrompt(e.target.value)}/><button className="primary" disabled={!job||busy||!job.assets.length||!job.script.length||!scenePrompt.trim()} onClick={addScene}>＋ AI 增加分镜</button></div>
        </div>
        <div className="promo-actions"><button className="primary" disabled={!job?.script.length||busy} onClick={renderBase}>生成静音预览</button></div>
        {job?.baseReady&&<div className="promo-video"><video controls src={out("base")}/><a href={out("base")} download>下载静音预览</a></div>}
      </section>
      <section className="native-card"><h2>3. 配音与最终成片</h2><p className="native-hint">选择已获授权的参考录音提取音色，再生成配音、逐句字幕和 MP4。</p>
        <div className="promo-actions"><select value={audio} disabled={busy} onChange={e=>{setAudio(e.target.value);setJob(cur=>cur?{...cur,voiceFeaturesReady:false,finalReady:false}:cur);}}><option value="">选择参考音频</option>{clips.map(c=><option key={c.name} value={c.name}>{c.name}{c.dur?" · "+c.dur+" 秒":""}</option>)}</select><button disabled={busy} onClick={()=>refreshAudio(audio)}>刷新音频库</button></div>
        {audio&&<audio controls src={base+"/api/audio/file?name="+encodeURIComponent(audio)}/>}
        <label className="promo-consent"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>我拥有这段录音或已获得录音者授权使用其音色。</label>
        <div className="promo-badges"><span>{voice?"本地配音模型就绪":"缺少本地配音模型"}</span><span>{job?.voiceFeaturesReady?"音色已提取":"尚未提取音色"}</span><span>{job?.finalReady?"最终成片已生成":"未生成最终成片"}</span></div>
        <button disabled={!job?.baseReady||!job?.script.length||!voice||!audio||!consent||busy} onClick={extract}>提取参考声音特征</button>
        <button className="primary" disabled={!job?.baseReady||!job?.voiceFeaturesReady||busy} onClick={final}>生成最终视频</button>
        {job?.finalReady&&<div className="promo-video"><video controls src={out("final")}/><div className="promo-actions"><a href={out("final")} download>下载 MP4</a><a href={base+"/api/promo/subtitle?job="+encodeURIComponent(job.id)} download>下载 SRT</a><a href={out("voice")} download>下载配音 WAV</a></div></div>}
      </section>
    </div>
    <section className={"native-task-status "+kind}><strong>{status}</strong><pre>{log||"任务阶段和日志将在这里显示。"}</pre></section>
  </div>;
}
