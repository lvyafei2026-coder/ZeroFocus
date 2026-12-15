# -*- coding: utf-8 -*-
"""
零镜 ZeroFocus · 可视化操作台后端
纯 Python 标准库，零额外依赖。启动后浏览器打开 http://localhost:3001

职责：
  - 静态托管操作台页面
  - 视频流（支持 Range，供 <video> 拖动）
  - 字幕读写（SRT <-> JSON，帧号换算）
  - 缩放点读写（editor_clicks.json）
  - 出片任务：烧录字幕（快）/ 含缩放重渲（慢），后台线程 + 日志回显
"""
import os, sys, re, json, threading, subprocess, time, mimetypes, base64, shutil, datetime, glob
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# Windows：服务由 pythonw 启动（无控制台），子进程若不指定这个标志就会弹黑色控制台窗口
NO_WINDOW = 0x08000000 if os.name == "nt" else 0
# pythonw 下 sys.executable 是 pythonw.exe（没有 stdout），跑脚本换成同目录的 python.exe
PY_EXE = sys.executable
if os.name == "nt" and os.path.basename(PY_EXE).lower().startswith("pythonw"):
    _py = os.path.join(os.path.dirname(PY_EXE), "python.exe")
    if os.path.exists(_py):
        PY_EXE = _py
# 让所有后代 python（node 再拉起的也算）统一输出 UTF-8，否则中文日志按 GBK 编码、页面按 UTF-8 解就是乱码
os.environ["PYTHONIOENCODING"] = "utf-8"
os.environ["PYTHONUTF8"] = "1"

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # 项目根
HERE = os.path.dirname(os.path.abspath(__file__))                    # .../console
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
import paths as _paths
VIDEO_DIR = _paths.video_dir()
OUT_DIR = os.path.join(ROOT, "out")          # 仅运行日志 / 渲染中间产物
EDITS_DIR = _paths.edits_dir()               # 按项目隔离的编辑数据：<safeStem>-clicks/cuts/overlays.json
UPLOAD_DIR = _paths.images_dir()             # 覆盖图片 + 拼接封面图（user_data/images）

def safe_stem(stem):
    """把项目名转成安全文件名（空格→下划线，去掉非法字符）"""
    return re.sub(r'[\\/:*?"<>|\s]', '_', stem or "default")

def edit_path(stem, kind):
    """返回某项目某类编辑数据的路径。kind: clicks/cuts/overlays"""
    os.makedirs(EDITS_DIR, exist_ok=True)
    return os.path.join(EDITS_DIR, f"{safe_stem(stem)}-{kind}.json")
FFMPEG = _paths.ffmpeg()
NODE = _paths.CFG.get("node") or "node"

# ---------- 口播提词器（桌面悬浮条） ----------
PROMPTER = os.path.join(ROOT, "prompter.py")
PROMPTER_TXT = os.path.join(_paths.prompter_dir(), "prompter.txt")
PROMPTER_LOCK = os.path.join(_paths.prompter_dir(), "prompter.lock")   # 提词器的单实例锁（存 pid）

def _pid_alive(pid):
    try:
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x1000, False, int(pid))
        if not h:
            return False
        try:
            code = ctypes.c_ulong()
            return bool(k.GetExitCodeProcess(h, ctypes.byref(code))) and code.value == 259
        finally:
            k.CloseHandle(h)
    except Exception:
        return False

def prompter_alive():
    """读锁文件里的 pid 判断提词条是否还在（不靠端口，避免 TIME_WAIT 误判）"""
    try:
        with open(PROMPTER_LOCK, encoding="utf-8") as f:
            pid = int((f.read() or "0").strip() or 0)
    except Exception:
        return False
    return bool(pid) and _pid_alive(pid)

def _has_tkinter(exe):
    try:
        r = subprocess.run([exe, "-c", "import tkinter"],
                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL, timeout=20,
                           creationflags=0x08000000)
        return r.returncode == 0
    except Exception:
        return False

_gui_py = None
def gui_python():
    """找一个自带 tkinter 的解释器（Remotion 用的 python 可能没装 tkinter）"""
    global _gui_py
    if _gui_py is not None:
        return _gui_py
    cands = []
    for base in (sys.executable, shutil.which("python"), shutil.which("python3"),
                 r"C:\Python314\python.exe", r"C:\Python313\python.exe", r"C:\Python312\python.exe"):
        if not base:
            continue
        d = os.path.dirname(os.path.abspath(base))
        for name in ("pythonw.exe", "python.exe"):
            cands.append(os.path.join(d, name))
        cands.append(base)
    seen, found = set(), ""
    for c in cands:
        k = c.lower()
        if k in seen or not os.path.exists(c):
            continue
        seen.add(k)
        if _has_tkinter(c):
            found = c
            break
    _gui_py = found
    return found

def spawn_prompter(force=False):
    """启动桌面提词条。已在跑就不重复拉起（单实例）"""
    if not os.path.exists(PROMPTER):
        return {"ok": False, "err": "找不到 prompter.py"}
    if prompter_alive():
        return {"ok": True, "already": True}
    exe = gui_python()
    if not exe:
        return {"ok": False, "err": "没找到带 tkinter 的 Python"}
    try:
        subprocess.Popen([exe, PROMPTER], cwd=ROOT, close_fds=True,
                         stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                         stderr=subprocess.DEVNULL,
                         creationflags=0x00000008 | 0x08000000)   # DETACHED | NO_WINDOW
        # 等它把锁文件写出来，确认窗口真的起来了（否则前端会以为成功却没反应）
        for _ in range(16):
            time.sleep(0.25)
            if prompter_alive():
                print(f"[提词器] 已启动（{os.path.basename(exe)}）")
                return {"ok": True, "exe": os.path.basename(exe)}
        return {"ok": False, "err": "进程启动了但窗口没出现，检查 prompter.py 是否报错"}
    except Exception as e:
        print("[提词器] 启动失败：", e)
        return {"ok": False, "err": str(e)}

def read_prompter_text():
    try:
        with open(PROMPTER_TXT, encoding="utf-8") as f:
            return f.read()
    except Exception:
        return ""

def write_prompter_text(t):
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(PROMPTER_TXT, "w", encoding="utf-8") as f:
        f.write(t or "")

# ---------- 任务状态 ----------
task = {"running": False, "phase": "", "log": "", "done": False, "error": ""}
task_lock = threading.Lock()

def task_reset():
    with task_lock:
        task.update(running=True, phase="准备中", log="", done=False, error="")

def task_log(s):
    with task_lock:
        task["log"] += str(s) + "\n"

def task_phase(s):
    with task_lock:
        task["phase"] = s

def task_finish(error=""):
    with task_lock:
        task.update(running=False, done=not error, error=error, phase="完成" if not error else "失败")

# ---------- 工具 ----------
def probe(video):
    """调用 probe.py 读宽高/fps/帧数/时长"""
    r = subprocess.run(
        [PY_EXE, os.path.join(ROOT, "scripts", "probe.py"), video],
        capture_output=True, text=True, encoding="utf-8", cwd=ROOT,
        creationflags=NO_WINDOW,
    )
    if r.returncode != 0:
        raise RuntimeError(r.stderr or r.stdout)
    d = json.loads(r.stdout.strip())
    return {
        "width": int(d["width"]), "height": int(d["height"]),
        "fps": float(d["fps"]), "frames": int(d["frames"]),
        "duration": float(d["duration"]),
    }

def fmt_srt(t):
    """秒 -> SRT 时间 HH:MM:SS,mmm"""
    if t < 0: t = 0
    h = int(t // 3600); m = int(t % 3600 // 60); s = t % 60
    return f"{h:02d}:{m:02d}:{int(s):02d},{int(round((s-int(s))*1000)):03d}"

def parse_srt_t(t):
    t = t.strip().replace(",", ".")
    h, m, s = t.split(":")
    return int(h)*3600 + int(m)*60 + float(s)

def read_srt(path):
    if not os.path.exists(path): return []
    raw = open(path, encoding="utf-8-sig").read().replace("\r", "")
    out = []
    for b in re.split(r"\n\s*\n", raw.strip()):
        lines = [l for l in b.split("\n") if l.strip() != ""]
        ti = next((i for i, l in enumerate(lines) if "-->" in l), None)
        if ti is None: continue
        a, bb = lines[ti].split("-->")
        out.append({"s": parse_srt_t(a), "e": parse_srt_t(bb), "t": "\n".join(lines[ti+1:])})
    return out

def write_srt(path, cues):
    blocks = []
    for i, c in enumerate(cues, 1):
        blocks.append(f"{i}\n{fmt_srt(c['s'])} --> {fmt_srt(c['e'])}\n{c['t']}")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    open(path, "w", encoding="utf-8-sig").write("\n\n".join(blocks) + "\n")

_WRITE_CACHE = {}   # path -> [size, ts]

def is_writing(path):
    """判断文件是否还在被写（OBS 正在录）：大小在变，或刚改过 5 秒内"""
    try:
        st = os.stat(path)
    except OSError:
        return False
    prev = _WRITE_CACHE.get(path)
    _WRITE_CACHE[path] = [st.st_size, time.time()]
    if prev and prev[0] != st.st_size:
        return True
    return (time.time() - st.st_mtime) < 5

def discover_projects():
    """扫描 Videos 目录，找出成组的原片/底片/字幕稿/成片"""
    if not os.path.isdir(VIDEO_DIR): return []
    files = os.listdir(VIDEO_DIR)
    stems = set()
    for f in files:
        if f.endswith("-字幕稿.srt"):
            stems.add(f[:-len("-字幕稿.srt")])
        elif f.endswith("-底片.mp4"):
            stems.add(f[:-len("-底片.mp4")])
        elif f.endswith("-成片.mp4"):
            pass  # 成片不单独作为项目（它的 stem 归到原片）
        elif f.endswith(".mp4"):
            # 纯原片：刚录好、还没生成字幕稿/底片的新视频
            stems.add(f[:-len(".mp4")])
    out = []
    for stem in stems:
        out.append({
            "stem": stem,
            "original": os.path.join(VIDEO_DIR, stem + ".mp4"),
            "base": os.path.join(VIDEO_DIR, stem + "-底片.mp4"),
            "srt": os.path.join(VIDEO_DIR, stem + "-字幕稿.srt"),
            "final": os.path.join(VIDEO_DIR, stem + "-成片.mp4"),
            "hasOriginal": os.path.exists(os.path.join(VIDEO_DIR, stem + ".mp4")),
            "hasBase": os.path.exists(os.path.join(VIDEO_DIR, stem + "-底片.mp4")),
            "hasSrt": os.path.exists(os.path.join(VIDEO_DIR, stem + "-字幕稿.srt")),
            "hasFinal": os.path.exists(os.path.join(VIDEO_DIR, stem + "-成片.mp4")),
            "mtime": os.path.getmtime(os.path.join(VIDEO_DIR, stem + ".mp4")) if os.path.exists(os.path.join(VIDEO_DIR, stem + ".mp4")) else 0,
            "writing": is_writing(os.path.join(VIDEO_DIR, stem + ".mp4")) if os.path.exists(os.path.join(VIDEO_DIR, stem + ".mp4")) else False,
        })
    return sorted(out, key=lambda p: p["mtime"], reverse=True)

def load_clicks(stem):
    """读某项目的缩放点（按项目隔离）"""
    p = edit_path(stem, "clicks")
    if os.path.exists(p):
        try:
            return json.load(open(p, encoding="utf-8"))
        except Exception:
            pass
    return []

def save_clicks(stem, clicks):
    json.dump(clicks, open(edit_path(stem, "clicks"), "w", encoding="utf-8"), ensure_ascii=False, indent=2)

def load_edits(stem, kind):
    """kind: cuts 或 overlays"""
    p = edit_path(stem, kind)
    try:
        key = "cuts" if kind == "cuts" else "items"
        d = json.load(open(p, encoding="utf-8"))
        return d.get(key, [])
    except Exception:
        return []

def save_edits(stem, kind, items):
    key = "cuts" if kind == "cuts" else "items"
    json.dump({key: items}, open(edit_path(stem, kind), "w", encoding="utf-8"), ensure_ascii=False, indent=2)

def decode_line(raw):
    """子进程输出解码：优先 UTF-8，失败退回 GBK（Windows 中文代码页）"""
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("gbk", errors="replace")

def run_cmd_stream(cmd, cwd=ROOT, env=None):
    """同步跑命令，实时把输出写进任务日志"""
    # 子进程的 stdout 必须固定成 UTF-8：pythonw 起的服务没有控制台，
    # 子 python 会按系统代码页(936/GBK)输出，服务端按 UTF-8 解码就成了乱码。
    env2 = dict(env or os.environ)
    env2["PYTHONIOENCODING"] = "utf-8"
    env2["PYTHONUTF8"] = "1"
    p = subprocess.Popen(cmd, cwd=cwd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                         env=env2, creationflags=NO_WINDOW)
    for raw in p.stdout:
        task_log(decode_line(raw).rstrip())
    p.wait()
    return p.returncode

# ---------- 任务 ----------
def _ensure_srt(proj):
    """确保项目有字幕稿：没有就自动语音识别生成一份。
    若项目选了独立音频，则用那段音频识别（而非视频原声）。"""
    if proj["hasSrt"]:
        return
    chosen = load_audio_choice(proj["stem"])
    if chosen:
        src = os.path.join(AUDIO_DIR, os.path.basename(chosen))
        if not os.path.exists(src):
            raise RuntimeError("选中的音频不存在，请到录音页重新选择")
        task_log(f"字幕识别音源：{chosen}")
    else:
        src = proj["original"] if proj["hasOriginal"] else proj["base"]
    if not os.path.exists(src):
        raise RuntimeError("缺原片，无法识别字幕")
    task_phase("语音识别字幕中（首次加载模型，约视频时长）")
    tmp_json = os.path.join(OUT_DIR, "_gensrt.json")
    env = os.environ.copy()
    env.update(HF_HOME=_paths.hf_cache())
    env.pop("HF_ENDPOINT", None)  # 由 gen_subtitles.py 自动探测可用源（官方/镜像）
    r = run_cmd_stream([PY_EXE, os.path.join(ROOT, "gen_subtitles.py"),
                        src, "--out", tmp_json], env=env)
    if r != 0 or not os.path.exists(tmp_json):
        raise RuntimeError("字幕识别失败（模型下载源不可用？看日志；可双击「下载字幕模型.bat」预下载）")
    cues = json.load(open(tmp_json, encoding="utf-8"))
    out = [{"s": c["start"], "e": c["end"], "t": c["text"]} for c in cues]
    write_srt(proj["srt"], out)
    try: os.remove(tmp_json)
    except Exception: pass
    proj["hasSrt"] = True
    task_log(f"字幕稿：{len(out)} 条 -> {os.path.basename(proj['srt'])}")

def _do_burn(proj):
    """把字幕/删帧/覆盖烧进画面（有底片用底片，没有就用原片）"""
    src = proj["base"] if proj["hasBase"] else (proj["original"] if proj["hasOriginal"] else None)
    if not src:
        raise RuntimeError("缺底片和原片")
    task_phase("烧录字幕中（约几十秒）")
    env = dict(os.environ)
    env["EDITOR_CUTS_FILE"] = edit_path(proj["stem"], "cuts")
    env["EDITOR_OVERLAYS_FILE"] = edit_path(proj["stem"], "overlays")
    chosen = load_audio_choice(proj["stem"])
    if chosen and os.path.exists(os.path.join(AUDIO_DIR, os.path.basename(chosen))):
        env["EDITOR_AUDIO_FILE"] = os.path.join(AUDIO_DIR, os.path.basename(chosen))
        task_log(f"音轨替换：{chosen}")
    r = run_cmd_stream([PY_EXE, os.path.join(ROOT, "scripts", "burn_subtitles.py"),
                        src, proj["srt"], proj["final"]], env=env)
    if r != 0 or not os.path.exists(proj["final"]):
        raise RuntimeError("烧录失败，看日志")

def job_burn(stem):
    try:
        task_reset()
        proj = next((p for p in discover_projects() if p["stem"] == stem), None)
        if not proj:
            raise RuntimeError("项目不存在")
        if not proj["hasSrt"]:
            raise RuntimeError("缺字幕稿，请先识别或保存字幕")
        _do_burn(proj)
        task_log(f"\n完成：{proj['final']}")
        task_finish()
    except Exception as e:
        task_log(f"\n[错误] {e}")
        task_finish(str(e))

def job_oneclick(stem=None):
    """一键成片：自动选最新录屏 -> 自动识别字幕（没有时）-> 烧录出片"""
    try:
        task_reset()
        projects = discover_projects()
        if not projects:
            raise RuntimeError("Videos 目录里没有录屏")
        if stem:
            proj = next((p for p in projects if p["stem"] == stem), None)
            if not proj:
                raise RuntimeError("项目不存在")
        else:
            cands = [p for p in projects if p["hasOriginal"] and not p.get("writing")]
            if not cands:
                raise RuntimeError("没有可用的新录屏（最新的可能还在录制中）")
            proj = cands[0]
        task_log(f"项目：{proj['stem']}")
        if proj.get("writing"):
            raise RuntimeError("这个文件还在录制/写入中，等录完再出片")
        _ensure_srt(proj)
        _do_burn(proj)
        task_log(f"\n完成：{proj['final']}")
        task_finish()
    except Exception as e:
        task_log(f"\n[错误] {e}")
        task_finish(str(e))

def job_render(stem):
    try:
        task_reset()
        proj = next((p for p in discover_projects() if p["stem"] == stem), None)
        if not proj or not proj["hasOriginal"]:
            raise RuntimeError("缺原片")
        env = dict(os.environ)
        _tmp = _paths.temp_dir()
        env.update(TEMP=_tmp, TMP=_tmp, TMPDIR=_tmp)
        task_phase("重渲底片中（含缩放，约 10-20 分钟）")
        r = run_cmd_stream([NODE, os.path.join(ROOT, "scripts", "oneclick.mjs"),
                            proj["original"], "--base", "--clicks-file", edit_path(stem, "clicks")], env=env)
        if r != 0 or not proj["hasBase"] and not os.path.exists(proj["base"]):
            task_log("提示：若是刚关过编辑器/IDE，服务可能已被一并结束或处在受限环境；"
                     "请双击仓库根目录的「启动操作台.bat」重新启动，再重试（渲染需要调用 wmic，受限环境会被拦截）。")
            raise RuntimeError("底片渲染失败，看日志")
        task_phase("烧录字幕中")
        if proj["hasSrt"]:
            benv = dict(os.environ)
            benv["EDITOR_CUTS_FILE"] = edit_path(stem, "cuts")
            benv["EDITOR_OVERLAYS_FILE"] = edit_path(stem, "overlays")
            achosen = load_audio_choice(stem)
            if achosen and os.path.exists(os.path.join(AUDIO_DIR, os.path.basename(achosen))):
                benv["EDITOR_AUDIO_FILE"] = os.path.join(AUDIO_DIR, os.path.basename(achosen))
                task_log(f"音轨替换：{achosen}")
            r2 = run_cmd_stream([PY_EXE, os.path.join(ROOT, "scripts", "burn_subtitles.py"),
                                 proj["base"], proj["srt"], proj["final"]], env=benv)
            if r2 != 0:
                raise RuntimeError("烧录失败，看日志")
        task_log(f"\n完成：{proj['final']}")
        task_finish()
    except Exception as e:
        task_log(f"\n[错误] {e}")
        task_finish(str(e))

def job_gensrt(stem):
    """对新视频的原片重新识别字幕（会覆盖已有字幕稿）"""
    try:
        task_reset()
        proj = next((p for p in discover_projects() if p["stem"] == stem), None)
        if not proj:
            raise RuntimeError("项目不存在")
        chosen = load_audio_choice(proj["stem"])
        src = os.path.join(AUDIO_DIR, os.path.basename(chosen)) if chosen else (
            proj["original"] if proj["hasOriginal"] else proj["base"])
        if not os.path.exists(src):
            raise RuntimeError("缺原片/音频，无法识别字幕")
        if proj["hasSrt"]:
            task_log("已有字幕稿，识别结果会覆盖它")
        proj["hasSrt"] = False
        _ensure_srt(proj)
        task_finish()
    except Exception as e:
        task_log(f"\n[错误] {e}")
        task_finish(str(e))

# ---------- 视频拼接（独立子页面 /concat） ----------
CONCAT_HTML = os.path.join(HERE, "concat.html")
CONCAT_SCRIPT = os.path.join(ROOT, "scripts", "concat_videos.py")
THUMB_DIR = os.path.join(_paths.cache_dir(), "thumbs")
META_CACHE_FILE = os.path.join(_paths.cache_dir(), "concat_meta.json")
FFPROBE = _paths.ffprobe()

# ---------- GIF 生成器 ----------
GIF_HTML = os.path.join(HERE, "gif.html")
GIF_SCRIPT = os.path.join(ROOT, "scripts", "make_gif.py")
GIF_DIR = _paths.gif_dir()   # GIF 素材图片目录（user_data/gif）
IMG_EXT = (".png", ".jpg", ".jpeg", ".bmp", ".webp", ".gif")

# ---------- 录音 / 音频替换（独立子页面 /record） ----------
RECORD_HTML = os.path.join(HERE, "record.html")
AUDIO_DIR = _paths.audio_dir()   # 录音/上传音频统一放这里（user_data/audio）
AUDIO_EXT = (".webm", ".wav", ".mp3", ".m4a", ".aac", ".flac", ".ogg")

ctask = {"running": False, "phase": "", "log": "", "done": False,
         "error": "", "pct": 0.0, "out": "", "total": 0.0}
ctask_lock = threading.Lock()
cproc = {"p": None}

def ctask_reset():
    with ctask_lock:
        ctask.update(running=True, phase="准备中", log="", done=False,
                     error="", pct=0.0, out="", total=0.0)

def ctask_log(s):
    with ctask_lock:
        ctask["log"] = (ctask["log"] + str(s) + "\n")[-8000:]

def ctask_update(**kw):
    with ctask_lock:
        ctask.update(**kw)

def ctask_finish(error="", out=""):
    with ctask_lock:
        ctask.update(running=False, done=not error, error=error,
                     phase="完成" if not error else "失败",
                     pct=1.0 if not error else ctask["pct"],
                     out=out or ctask["out"])

gtask = {"running": False, "phase": "", "log": "", "done": False,
         "error": "", "pct": 0.0, "out": "", "total": 0.0}
gtask_lock = threading.Lock()
gproc = {"p": None}

def gtask_reset():
    with gtask_lock:
        gtask.update(running=True, phase="准备中", log="", done=False,
                     error="", pct=0.0, out="", total=0.0)

def gtask_log(s):
    with gtask_lock:
        gtask["log"] = (gtask["log"] + str(s) + "\n")[-8000:]

def gtask_update(**kw):
    with gtask_lock:
        gtask.update(**kw)

def gtask_finish(error="", out=""):
    with gtask_lock:
        gtask.update(running=False, done=not error, error=error,
                     phase="完成" if not error else "失败",
                     pct=1.0 if not error else gtask["pct"],
                     out=out or gtask["out"])

_meta_lock = threading.Lock()
_meta = None

def _load_meta():
    global _meta
    if _meta is None:
        try:
            _meta = json.load(open(META_CACHE_FILE, encoding="utf-8"))
        except Exception:
            _meta = {}
    return _meta

def _save_meta():
    try:
        os.makedirs(OUT_DIR, exist_ok=True)
        json.dump(_load_meta(), open(META_CACHE_FILE, "w", encoding="utf-8"),
                  ensure_ascii=False)
    except Exception:
        pass

def probe_media(path):
    """ffprobe 读宽高/帧率/时长/有无音轨，按 路径+大小+mtime 缓存，避免列表页反复探测"""
    st = os.stat(path)
    key = os.path.basename(path)
    with _meta_lock:
        m = _load_meta()
        hit = m.get(key)
        if hit and hit.get("size") == st.st_size and abs(hit.get("mtime", 0) - st.st_mtime) < 0.001:
            return hit
    r = subprocess.run(
        [FFPROBE, "-v", "error", "-show_streams", "-show_format", "-of", "json", path],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
        creationflags=NO_WINDOW)
    info = {"size": st.st_size, "mtime": st.st_mtime, "w": 0, "h": 0,
            "dur": 0.0, "fps": 30.0, "audio": False}
    try:
        d = json.loads(r.stdout or "{}")
        streams = d.get("streams") or []
        v = next((s for s in streams if s.get("codec_type") == "video"), None)
        if v:
            info["w"], info["h"] = int(v.get("width") or 0), int(v.get("height") or 0)
            for k in ("avg_frame_rate", "r_frame_rate"):
                s = v.get(k) or ""
                if "/" in s:
                    n, m2 = s.split("/")[:2]
                    try:
                        if float(m2) > 0 and float(n) > 0:
                            info["fps"] = round(float(n) / float(m2), 3)
                            break
                    except ValueError:
                        pass
        info["audio"] = any(s.get("codec_type") == "audio" for s in streams)
        try:
            info["dur"] = round(float(d.get("format", {}).get("duration") or 0), 2)
        except (TypeError, ValueError):
            info["dur"] = 0.0
    except Exception:
        pass
    with _meta_lock:
        _load_meta()[key] = info
        _save_meta()
    return info

def list_videos():
    """列 Videos 目录下所有可拼接的 mp4"""
    if not os.path.isdir(VIDEO_DIR):
        return []
    out = []
    for f in os.listdir(VIDEO_DIR):
        if not f.lower().endswith(".mp4"):
            continue
        fp = os.path.join(VIDEO_DIR, f)
        try:
            info = probe_media(fp)
        except OSError:
            continue
        if f.endswith("-成片.mp4"):
            kind = "成片"
        elif f.endswith("-底片.mp4"):
            kind = "底片"
        elif f.startswith("拼接-"):
            kind = "拼接"
        else:
            kind = "原片"
        out.append({"name": f, "kind": kind, "w": info["w"], "h": info["h"],
                    "dur": info["dur"], "fps": info["fps"], "audio": info["audio"],
                    "size": info["size"], "mtime": info["mtime"]})
    return sorted(out, key=lambda v: v["mtime"], reverse=True)

def thumb_for(path):
    """抽一帧做缩略图，缓存到 out/thumbs"""
    os.makedirs(THUMB_DIR, exist_ok=True)
    base = safe_stem(os.path.basename(path))
    try:
        info = probe_media(path)
        dur = info.get("dur") or 2.0
    except Exception:
        dur = 2.0
    tag = int(os.path.getmtime(path))
    fp = os.path.join(THUMB_DIR, f"{base}-{tag}.jpg")
    if os.path.exists(fp) and os.path.getsize(fp) > 0:
        return fp
    ts = max(0.0, min(1.0, dur * 0.1))
    subprocess.run(
        [FFMPEG, "-hide_banner", "-loglevel", "error", "-ss", f"{ts:.2f}", "-i", path,
         "-frames:v", "1", "-vf", "scale=320:-2", "-q:v", "5", "-y", fp],
        capture_output=True, creationflags=NO_WINDOW)
    return fp if os.path.exists(fp) else None

def job_concat(params):
    """后台跑 scripts/concat_videos.py，把进度写进 ctask"""
    try:
        ctask_reset()
        files = [os.path.join(VIDEO_DIR, f) for f in (params.get("files") or [])]
        # 封面图：前端上传后拿到的是 uploads 里的文件名，也允许直接给绝对路径
        cover = None
        cv = params.get("cover") or None
        if isinstance(cv, str):
            cv = {"name": cv}
        if isinstance(cv, dict):
            cpath = (cv.get("path") or "").strip()
            cname = (cv.get("name") or "").strip()
            if not cpath and cname:
                cpath = os.path.join(UPLOAD_DIR, os.path.basename(cname))
            if cpath:
                if not os.path.exists(cpath):
                    raise RuntimeError("封面图不存在：" + os.path.basename(cpath))
                cover = {"path": cpath,
                         "dur": float(cv.get("dur") or 2.0),
                         "fit": cv.get("fit") or "blur"}
        if not files:
            raise RuntimeError("至少要选 1 段视频")
        if len(files) < 2 and not cover:
            raise RuntimeError("至少要选 2 段视频（加了封面时 1 段也可以）")
        missing = [os.path.basename(f) for f in files if not os.path.exists(f)]
        if missing:
            raise RuntimeError("文件不存在：" + "、".join(missing))

        out = (params.get("out") or "").strip()
        if out:
            # 只填了文件名（没有盘符/路径分隔）→ 落到录屏目录，和素材放一起
            if not (re.match(r"^[A-Za-z]:[\\/]", out) or out.startswith(("\\", "/"))):
                out = os.path.join(VIDEO_DIR, os.path.basename(out))
            if not out.lower().endswith(".mp4"):
                out += ".mp4"
        else:
            out = os.path.join(VIDEO_DIR, "拼接-" + time.strftime("%Y%m%d-%H%M%S") + ".mp4")
        spec = {
            "files": files, "out": out,
            "mode": params.get("mode") or "fade",
            "dur": params.get("dur") or 0.6,
            "canvas": params.get("canvas") or "auto",
            "fits": params.get("fits") or [],
            "fit": params.get("fit") or "contain",
            "fps": params.get("fps") or 0,
            "trimBlack": bool(params.get("trimBlack", True)),
            "normAudio": bool(params.get("normAudio", False)),
            "crf": int(params.get("crf") or 20),
            "preset": params.get("preset") or "veryfast",
        }
        if cover:
            spec["cover"] = cover
        spec_path = os.path.join(OUT_DIR, "_concat_spec.json")
        os.makedirs(OUT_DIR, exist_ok=True)
        json.dump(spec, open(spec_path, "w", encoding="utf-8"), ensure_ascii=False)

        ctask_update(phase="拼接中", out=out)
        cmd = [PY_EXE, CONCAT_SCRIPT, "--spec", spec_path]
        env2 = dict(os.environ)
        env2["PYTHONIOENCODING"] = "utf-8"
        env2["PYTHONUTF8"] = "1"
        p = subprocess.Popen(cmd, cwd=ROOT, stdout=subprocess.PIPE,
                             stderr=subprocess.STDOUT, env=env2,
                             creationflags=NO_WINDOW)
        cproc["p"] = p
        for raw in p.stdout:
            line = decode_line(raw).rstrip()
            if not line:
                continue
            if line.startswith("PROGRESS "):
                try:
                    ctask_update(pct=float(line.split(" ", 1)[1]))
                except ValueError:
                    pass
            elif line.startswith("DONE "):
                ctask_update(out=line.split(" ", 1)[1])
            elif line.startswith("ERROR "):
                raise RuntimeError(line[6:])
            else:
                ctask_log(line)
        code = p.wait()
        cproc["p"] = None
        if code != 0:
            raise RuntimeError(f"拼接进程退出码 {code}")
        if not os.path.exists(out):
            raise RuntimeError("没有生成输出文件")
        size = os.path.getsize(out) / 1024 / 1024
        ctask_log(f"完成：{os.path.basename(out)}（{size:.1f} MB）")
        ctask_finish("", out)
    except Exception as e:
        cproc["p"] = None
        ctask_log("失败：" + str(e))
        ctask_finish(str(e))
    finally:
        try:
            os.remove(os.path.join(OUT_DIR, "_concat_spec.json"))
        except OSError:
            pass

def list_gif_images():
    """列出 GIF 素材目录里的图片，按修改时间从新到旧"""
    if not os.path.isdir(GIF_DIR):
        return []
    items = []
    for f in os.listdir(GIF_DIR):
        if not f.lower().endswith(IMG_EXT):
            continue
        fp = os.path.join(GIF_DIR, f)
        if not os.path.isfile(fp):
            continue
        st = os.stat(fp)
        items.append({"name": f, "size": st.st_size, "mtime": st.st_mtime})
    items.sort(key=lambda x: x["mtime"], reverse=True)
    return items

# ---------- 录音 / 音频替换 ----------
def list_audio_clips():
    """列出音频目录里的片段，按修改时间从新到旧，带时长/大小"""
    if not os.path.isdir(AUDIO_DIR):
        return []
    items = []
    for f in os.listdir(AUDIO_DIR):
        if not f.lower().endswith(AUDIO_EXT):
            continue
        fp = os.path.join(AUDIO_DIR, f)
        if not os.path.isfile(fp):
            continue
        st = os.stat(fp)
        dur = 0.0
        try:
            dur = round(float(probe_media(fp).get("dur") or 0), 2)
        except Exception:
            pass
        items.append({"name": f, "size": st.st_size, "mtime": st.st_mtime, "dur": dur})
    items.sort(key=lambda x: x["mtime"], reverse=True)
    return items

def load_audio_choice(stem):
    """读某项目选中的音频文件名；空字符串=用视频原声"""
    if not stem:
        return ""
    try:
        d = json.load(open(edit_path(stem, "audio"), encoding="utf-8"))
        return d.get("audio", "") or ""
    except Exception:
        return ""

def save_audio_choice(stem, name):
    os.makedirs(EDITS_DIR, exist_ok=True)
    json.dump({"audio": name or ""}, open(edit_path(stem, "audio"), "w", encoding="utf-8"),
              ensure_ascii=False, indent=2)

def job_gif(params):
    """后台跑 scripts/make_gif.py，把进度写进 gtask"""
    try:
        gtask_reset()
        names = params.get("files") or []
        files = [os.path.join(GIF_DIR, os.path.basename(n)) for n in names if n]
        if len(files) < 2:
            raise RuntimeError("至少选 2 张图片")
        missing = [os.path.basename(f) for f in files if not os.path.exists(f)]
        if missing:
            raise RuntimeError("图片不存在：" + "、".join(missing))

        out = (params.get("out") or "").strip()
        if out:
            if not (re.match(r"^[A-Za-z]:[\\/]", out) or out.startswith(("\\", "/"))):
                out = os.path.join(VIDEO_DIR, os.path.basename(out))
            if not out.lower().endswith(".gif"):
                out += ".gif"
        else:
            out = os.path.join(VIDEO_DIR, "GIF-" + time.strftime("%Y%m%d-%H%M%S") + ".gif")
        spec = {
            "files": files, "out": out,
            "hold": params.get("hold") or 1.0,
            "trans": params.get("trans") or 0.4,
            "transition": params.get("transition") or "fade",
            "width": int(params.get("width") or 0),
            "height": int(params.get("height") or 0),
            "fps": int(params.get("fps") or 15),
            "loop": int(params.get("loop") if params.get("loop") is not None else 0),
            "dither": params.get("dither") or "sierra2_4a",
            "bg": params.get("bg") or "black",
        }
        spec_path = os.path.join(OUT_DIR, "_gif_spec.json")
        os.makedirs(OUT_DIR, exist_ok=True)
        json.dump(spec, open(spec_path, "w", encoding="utf-8"), ensure_ascii=False)

        gtask_update(phase="生成中", out=out)
        cmd = [PY_EXE, GIF_SCRIPT, "--spec", spec_path]
        env2 = dict(os.environ)
        env2["PYTHONIOENCODING"] = "utf-8"
        env2["PYTHONUTF8"] = "1"
        p = subprocess.Popen(cmd, cwd=ROOT, stdout=subprocess.PIPE,
                             stderr=subprocess.STDOUT, env=env2,
                             creationflags=NO_WINDOW)
        gproc["p"] = p
        for raw in p.stdout:
            line = decode_line(raw).rstrip()
            if not line:
                continue
            if line.startswith("PROGRESS "):
                try:
                    gtask_update(pct=float(line.split(" ", 1)[1]))
                except ValueError:
                    pass
            elif line.startswith("DONE "):
                gtask_update(out=line.split(" ", 1)[1])
            elif line.startswith("ERROR "):
                raise RuntimeError(line[6:])
            else:
                gtask_log(line)
        code = p.wait()
        gproc["p"] = None
        if code != 0:
            if code == 5:
                raise RuntimeError(
                    "生成进程未能启动（退出码 5）：服务可能运行在受限环境中。"
                    "请关闭当前服务，从资源管理器双击「启动操作台.bat」重新启动后再生成。")
            raise RuntimeError(f"生成进程退出码 {code}")
        if not os.path.exists(out):
            raise RuntimeError("没有生成 GIF 文件")
        size = os.path.getsize(out) / 1024
        gtask_log(f"完成：{os.path.basename(out)}（{size:.0f} KB）")
        gtask_finish("", out)
    except Exception as e:
        gproc["p"] = None
        gtask_log("失败：" + str(e))
        gtask_finish(str(e))
    finally:
        try:
            os.remove(os.path.join(OUT_DIR, "_gif_spec.json"))
        except OSError:
            pass

# ---------- HTTP ----------
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="application/json; charset=utf-8", extra=None):
        if isinstance(body, str): body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj):
        self._send(200, json.dumps(obj, ensure_ascii=False))

    def _body(self):
        n = int(self.headers.get("Content-Length", 0))
        return json.loads(self.rfile.read(n).decode("utf-8")) if n else {}

    def do_GET(self):
        from urllib.parse import urlparse, parse_qs
        u = urlparse(self.path); path = u.path; q = parse_qs(u.query)

        if path in ("/", "/index.html"):
            body = open(os.path.join(HERE, "index.html"), "rb").read()
            return self._send(200, body, "text/html; charset=utf-8")

        if path in ("/concat", "/concat.html"):
            body = open(CONCAT_HTML, "rb").read()
            return self._send(200, body, "text/html; charset=utf-8")

        if path in ("/gif", "/gif.html"):
            body = open(GIF_HTML, "rb").read()
            return self._send(200, body, "text/html; charset=utf-8")

        if path in ("/record", "/record.html"):
            body = open(RECORD_HTML, "rb").read()
            return self._send(200, body, "text/html; charset=utf-8")

        if path == "/api/audio/list":
            return self._json({"clips": list_audio_clips(), "dir": AUDIO_DIR})

        if path == "/api/audio/file":
            name = q.get("name", [None])[0]
            if not name:
                return self._send(404, "no name")
            fp = os.path.join(AUDIO_DIR, os.path.basename(name))
            if not os.path.exists(fp):
                return self._send(404, "no file")
            ctype = mimetypes.guess_type(fp)[0] or "audio/webm"
            # 音频也走 Range，<audio> 才能拖动/循环
            return self._serve_file_range(fp, ctype=ctype)

        if path == "/api/gif/list":
            with gtask_lock:
                ts = dict(gtask)
            return self._json({"images": list_gif_images(), "task": ts,
                               "dir": GIF_DIR})

        if path == "/api/gif/image":
            name = q.get("name", [None])[0]
            if not name:
                return self._send(404, "no name")
            fp = os.path.join(GIF_DIR, os.path.basename(name))
            if not os.path.exists(fp):
                return self._send(404, "no image")
            ctype = mimetypes.guess_type(fp)[0] or "image/png"
            return self._send(200, open(fp, "rb").read(), ctype)

        if path == "/api/gif/gif":
            # 生成好的 gif：允许绝对路径或 Videos 下的文件名
            f = q.get("f", [None])[0]
            if not f:
                return self._send(404, "no file")
            fp = f if os.path.isabs(f) else os.path.join(VIDEO_DIR, os.path.basename(f))
            if not os.path.exists(fp):
                return self._send(404, "no file")
            return self._send(200, open(fp, "rb").read(), "image/gif")

        if path == "/api/concat/list":
            with ctask_lock:
                ts = dict(ctask)
            return self._json({"videos": list_videos(), "task": ts,
                               "dir": VIDEO_DIR})

        if path == "/api/concat/thumb":
            f = q.get("f", [None])[0]
            if not f: return self._send(404, "no file")
            fp = os.path.join(VIDEO_DIR, os.path.basename(f))
            if not os.path.exists(fp): return self._send(404, "no file")
            jpg = thumb_for(fp)
            if not jpg: return self._send(404, "no thumb")
            return self._send(200, open(jpg, "rb").read(), "image/jpeg")

        if path == "/api/concat/stream":
            f = q.get("f", [None])[0]
            if not f: return self._send(404, "no file")
            fp = os.path.join(VIDEO_DIR, os.path.basename(f))
            if not os.path.exists(fp): return self._send(404, "no file")
            return self._serve_file_range(fp)

        if path == "/api/state":
            projects = discover_projects()
            stem = q.get("stem", [None])[0]
            if not stem or not any(p["stem"] == stem for p in projects):
                stem = projects[0]["stem"] if projects else None
            proj = next((p for p in projects if p["stem"] == stem), None)
            info = None
            if proj:
                # 优先探原片，缺原片时探底片（底片尺寸/帧率与原片一致）
                target = proj["original"] if proj["hasOriginal"] else (proj["base"] if proj["hasBase"] else None)
                if target:
                    try: info = probe(target)
                    except Exception: info = None
            subtitles = []
            if proj and proj["hasSrt"]:
                # 秒 -> 帧，供前端显示与编辑
                raw = read_srt(proj["srt"])
                fps = info["fps"] if info else 30
                subtitles = [{"s": round(c["s"]*fps), "e": round(c["e"]*fps), "t": c["t"]} for c in raw]
            with task_lock:
                ts = dict(task)
            return self._json({
                "projects": projects, "stem": stem, "info": info,
                "subtitles": subtitles, "clicks": load_clicks(stem) if stem else [],
                "cuts": load_edits(stem, "cuts") if stem else [],
                "overlays": load_edits(stem, "overlays") if stem else [],
                "audioChoice": load_audio_choice(stem) if stem else "",
                "audios": list_audio_clips(),
                "task": ts, "ffmpegOK": os.path.exists(FFMPEG),
            })

        if path == "/api/projects":
            # 轻量接口：只返回项目列表与状态，供页面定时扫描新录屏
            ps = discover_projects()
            return self._json({
                "projects": [{k: p[k] for k in ("stem", "mtime", "hasOriginal", "hasBase", "hasSrt", "hasFinal", "writing")} for p in ps],
                "newest": ps[0]["stem"] if ps else None,
            })

        if path == "/api/task":
            with task_lock:
                return self._json(dict(task))

        if path == "/api/concat/task":
            with ctask_lock:
                return self._json(dict(ctask))

        if path == "/api/gif/task":
            with gtask_lock:
                return self._json(dict(gtask))

        if path == "/api/prompter":
            # 读提词条当前的稿子（user_data/prompter/prompter.txt）
            return self._json({"ok": True, "text": read_prompter_text(),
                               "alive": prompter_alive()})

        if path == "/api/video":
            stem = q.get("stem", [None])[0]
            proj = next((p for p in discover_projects() if p["stem"] == stem), None)
            if not proj: return self._send(404, "no video")
            fp = proj["original"] if os.path.exists(proj["original"]) else proj["base"]
            if not os.path.exists(fp): return self._send(404, "no file")
            return self._serve_file_range(fp)

        if path == "/api/image":
            name = q.get("name", [None])[0]
            if not name: return self._send(404, "no name")
            fp = os.path.join(UPLOAD_DIR, os.path.basename(name))
            if not os.path.exists(fp): return self._send(404, "no image")
            ctype = mimetypes.guess_type(fp)[0] or "image/png"
            return self._send(200, open(fp, "rb").read(), ctype)

        if path == "/api/image-dur":
            # 查询上传图片的时长（仅 gif 有意义）：给旧数据补 gif 时长用
            name = q.get("name", [None])[0]
            if not name: return self._json({"ok": False, "err": "no name"})
            if not name.lower().endswith(".gif"):
                return self._json({"ok": True, "duration": 0})
            fp = os.path.join(UPLOAD_DIR, os.path.basename(name))
            if not os.path.exists(fp):
                return self._json({"ok": False, "err": "no image"})
            try:
                return self._json({"ok": True, "duration": round(float(probe_media(fp).get("dur") or 0), 3)})
            except Exception:
                return self._json({"ok": True, "duration": 0})

        return self._send(404, "not found", "text/plain; charset=utf-8")

    def _serve_file_range(self, fp, ctype="video/mp4"):
        size = os.path.getsize(fp)
        rng = self.headers.get("Range")
        if not rng:
            with open(fp, "rb") as f:
                data = f.read()
            return self._send(200, data, ctype)
        m = re.match(r"bytes=(\d+)-(\d*)", rng)
        if not m:
            return self._send(416, "", ctype, {"Content-Range": f"bytes */{size}"})
        start = int(m.group(1)); end = int(m.group(2)) if m.group(2) else size - 1
        end = min(end, size - 1)
        length = end - start + 1
        with open(fp, "rb") as f:
            f.seek(start); data = f.read(length)
        self.send_response(206)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        from urllib.parse import urlparse
        path = urlparse(self.path).path
        b = self._body()

        if path == "/api/subtitles":
            stem = b.get("stem"); cues = b.get("subtitles", [])
            proj = next((p for p in discover_projects() if p["stem"] == stem), None)
            if not proj: return self._json({"ok": False, "err": "项目不存在"})
            # 帧 -> 秒
            fps = b.get("fps", 30)
            out = [{"s": c["s"]/fps, "e": c["e"]/fps, "t": c["t"]} for c in cues]
            write_srt(proj["srt"], out)
            return self._json({"ok": True, "count": len(out), "path": proj["srt"]})

        if path == "/api/clicks":
            stem = b.get("stem")
            if not stem: return self._json({"ok": False, "err": "缺少 stem"})
            clicks = b.get("clicks", [])
            save_clicks(stem, clicks)
            return self._json({"ok": True, "count": len(clicks)})

        if path == "/api/cuts":
            stem = b.get("stem")
            if not stem: return self._json({"ok": False, "err": "缺少 stem"})
            cuts = b.get("cuts", [])
            save_edits(stem, "cuts", cuts)
            return self._json({"ok": True, "count": len(cuts)})

        if path == "/api/overlays":
            stem = b.get("stem")
            if not stem: return self._json({"ok": False, "err": "缺少 stem"})
            items = b.get("items", [])
            save_edits(stem, "overlays", items)
            return self._json({"ok": True, "count": len(items)})

        if path == "/api/upload-image":
            # dataURL: data:image/png;base64,xxxx  或 纯 base64
            data = b.get("data", "")
            name = b.get("name", "")
            if not data:
                return self._json({"ok": False, "err": "空图片"})
            if "," in data and data.strip().startswith("data:"):
                data = data.split(",", 1)[1]
            try:
                raw = base64.b64decode(data)
            except Exception as e:
                return self._json({"ok": False, "err": "解码失败: " + str(e)})
            os.makedirs(UPLOAD_DIR, exist_ok=True)
            ext = os.path.splitext(name)[1].lower() or ".png"
            if ext not in (".png", ".jpg", ".jpeg", ".bmp", ".webp", ".gif"):
                ext = ".png"
            fname = f"cover_{int(time.time()*1000)}_{len(os.listdir(UPLOAD_DIR))}{ext}"
            fp = os.path.join(UPLOAD_DIR, fname)
            open(fp, "wb").write(raw)
            resp = {"ok": True, "name": fname, "url": "/api/image?name=" + fname}
            # gif 是动图：把真实时长回给前端，用来把「覆盖结束帧」自动算到 gif 播完的位置
            if ext == ".gif":
                try:
                    resp["duration"] = round(float(probe_media(fp).get("dur") or 0), 3)
                except Exception:
                    resp["duration"] = 0
            return self._json(resp)

        if path == "/api/audio/upload":
            # 浏览器 MediaRecorder 录音 / 已有音频：dataURL 或纯 base64
            data = b.get("data", "")
            name = b.get("name", "")
            if not data:
                return self._json({"ok": False, "err": "空音频"})
            if "," in data and data.strip().startswith("data:"):
                data = data.split(",", 1)[1]
            try:
                raw = base64.b64decode(data)
            except Exception as e:
                return self._json({"ok": False, "err": "解码失败: " + str(e)})
            os.makedirs(AUDIO_DIR, exist_ok=True)
            ext = os.path.splitext(name)[1].lower()
            if ext not in AUDIO_EXT:
                ext = ".webm"
            base_name = re.sub(r'[\\/:*?"<>|\s]', "_", os.path.splitext(name)[0]) or "audio"
            fname = f"{base_name}_{int(time.time()*1000)}{ext}"
            fp = os.path.join(AUDIO_DIR, fname)
            open(fp, "wb").write(raw)
            dur = 0.0
            try:
                dur = round(float(probe_media(fp).get("dur") or 0), 2)
            except Exception:
                pass
            return self._json({"ok": True, "name": fname, "dur": dur,
                               "url": "/api/audio/file?name=" + fname})

        if path == "/api/audio/delete":
            name = b.get("name", "")
            fp = os.path.join(AUDIO_DIR, os.path.basename(name)) if name else ""
            if fp and os.path.exists(fp):
                try:
                    os.remove(fp)
                    # 若某项目正选中它，清空选择
                    if name:
                        for pf in glob.glob(os.path.join(EDITS_DIR, "*-audio.json")):
                            try:
                                d = json.load(open(pf, encoding="utf-8"))
                                if d.get("audio") == name:
                                    d["audio"] = ""
                                    json.dump(d, open(pf, "w", encoding="utf-8"),
                                              ensure_ascii=False, indent=2)
                            except Exception:
                                pass
                    return self._json({"ok": True})
                except OSError as e:
                    return self._json({"ok": False, "err": str(e)})
            return self._json({"ok": False, "err": "文件不存在"})

        if path == "/api/audio/select":
            stem = b.get("stem")
            if not stem:
                return self._json({"ok": False, "err": "缺少 stem"})
            name = b.get("audio", "") or ""
            if name and not os.path.exists(os.path.join(AUDIO_DIR, os.path.basename(name))):
                return self._json({"ok": False, "err": "音频不存在"})
            save_audio_choice(stem, name)
            return self._json({"ok": True, "audio": name})

        if path == "/api/burn":
            if task["running"]: return self._json({"ok": False, "err": "有任务在跑"})
            threading.Thread(target=job_burn, args=(b.get("stem"),), daemon=True).start()
            return self._json({"ok": True})

        if path == "/api/render":
            if task["running"]: return self._json({"ok": False, "err": "有任务在跑"})
            threading.Thread(target=job_render, args=(b.get("stem"),), daemon=True).start()
            return self._json({"ok": True})

        if path == "/api/oneclick":
            # 一键成片：不传 stem 时自动取目录里最新、已录完的原片
            if task["running"]: return self._json({"ok": False, "err": "有任务在跑"})
            threading.Thread(target=job_oneclick, args=(b.get("stem"),), daemon=True).start()
            return self._json({"ok": True})

        if path == "/api/gensrt":
            if task["running"]: return self._json({"ok": False, "err": "有任务在跑"})
            threading.Thread(target=job_gensrt, args=(b.get("stem"),), daemon=True).start()
            return self._json({"ok": True})

        if path == "/api/prompter":
            # 网页里改稿 → 直接写盘，桌面提词条约 1 秒内自动同步
            if "text" in b:
                write_prompter_text(b.get("text") or "")
            return self._json({"ok": True})

        if path == "/api/gif/upload":
            # dataURL 上传 GIF 素材图片，存到 gif_images/
            data = b.get("data", "")
            name = b.get("name", "")
            if not data:
                return self._json({"ok": False, "err": "空图片"})
            if "," in data and data.strip().startswith("data:"):
                data = data.split(",", 1)[1]
            try:
                raw = base64.b64decode(data)
            except Exception as e:
                return self._json({"ok": False, "err": "解码失败: " + str(e)})
            os.makedirs(GIF_DIR, exist_ok=True)
            ext = os.path.splitext(name)[1].lower() or ".png"
            if ext not in IMG_EXT:
                ext = ".png"
            base = re.sub(r'[\\/:*?"<>|\s]', "_", os.path.splitext(name)[0]) or "img"
            fname = f"{base}_{int(time.time()*1000)}{ext}"
            open(os.path.join(GIF_DIR, fname), "wb").write(raw)
            return self._json({"ok": True, "name": fname})

        if path == "/api/gif/delete":
            name = b.get("name", "")
            fp = os.path.join(GIF_DIR, os.path.basename(name)) if name else ""
            if fp and os.path.exists(fp):
                try:
                    os.remove(fp)
                    return self._json({"ok": True})
                except OSError as e:
                    return self._json({"ok": False, "err": str(e)})
            return self._json({"ok": False, "err": "文件不存在"})

        if path == "/api/gif/run":
            with gtask_lock:
                if gtask["running"]:
                    return self._json({"ok": False, "err": "已有 GIF 任务在跑"})
            threading.Thread(target=job_gif, args=(b,), daemon=True).start()
            return self._json({"ok": True})

        if path == "/api/gif/cancel":
            p = gproc.get("p")
            if p and p.poll() is None:
                try:
                    p.terminate()
                    return self._json({"ok": True})
                except Exception as e:
                    return self._json({"ok": False, "err": str(e)})
            return self._json({"ok": False, "err": "没有正在运行的 GIF 任务"})

        if path == "/api/concat/run":
            with ctask_lock:
                if ctask["running"]:
                    return self._json({"ok": False, "err": "已有拼接任务在跑"})
            threading.Thread(target=job_concat, args=(b,), daemon=True).start()
            return self._json({"ok": True})

        if path == "/api/concat/cancel":
            p = cproc.get("p")
            if p and p.poll() is None:
                try:
                    p.terminate()
                    return self._json({"ok": True})
                except Exception as e:
                    return self._json({"ok": False, "err": str(e)})
            return self._json({"ok": False, "err": "没有正在运行的拼接任务"})

        if path == "/api/prompter/open":
            # 手动把提词条叫出来（关掉之后想再开）
            return self._json(spawn_prompter(force=True))

        return self._send(404, "not found", "text/plain; charset=utf-8")

def _log_line(msg):
    """把启动/崩溃信息写进 out/server.log（用 pythonw 启动时没有控制台）"""
    try:
        os.makedirs(OUT_DIR, exist_ok=True)
        with open(os.path.join(OUT_DIR, "server.log"), "a", encoding="utf-8") as f:
            f.write(f"{datetime.datetime.now():%Y-%m-%d %H:%M:%S}  {msg}\n")
    except Exception:
        pass

if __name__ == "__main__":
    try:
        os.makedirs(OUT_DIR, exist_ok=True)
        os.makedirs(UPLOAD_DIR, exist_ok=True)
        os.makedirs(GIF_DIR, exist_ok=True)
        os.makedirs(AUDIO_DIR, exist_ok=True)
        os.makedirs(_paths.temp_dir(), exist_ok=True)
        port = 3001
        srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
        print(f"操作台已启动：http://localhost:{port}")
        print(f"项目目录：{VIDEO_DIR}")
        _log_line(f"启动 pid={os.getpid()} python={sys.executable}")
        spawn_prompter()          # 服务起来就把底部提词条一起叫出来
        srv.serve_forever()
    except Exception:
        import traceback
        _log_line("启动失败：\n" + traceback.format_exc())
        raise
