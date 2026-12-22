# -*- coding: utf-8 -*-
"""
ZeroFocus · 视频智能处理引擎
两个能力：
  1) 配音字幕：edge-tts 在线配音 + 句子边界字幕 + ffmpeg 合成
  2) 效果处理：擦除烧录字幕(inpaint) + 4 种文字动画(上升/淡入淡出/打字机/滚动) + ffmpeg 合成

纯函数入口，供 server.py 在后台线程调用。进度通过 log 回调回传。
依赖：edge-tts / opencv-python-headless / pillow（装在 runtime/site-packages）
"""
import os, sys, re, json, asyncio, subprocess, shutil, math, glob

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ROOT)
import paths as _paths

FFMPEG = _paths.ffmpeg()
FFPROBE = _paths.CFG.get("ffprobe") or (os.path.join(os.path.dirname(FFMPEG), "ffprobe.exe") if FFMPEG else "ffprobe")
if not FFMPEG or not os.path.exists(FFMPEG):
    FFMPEG = "ffmpeg"
if not FFPROBE or not os.path.exists(str(FFPROBE)):
    FFPROBE = "ffprobe"

NO_WINDOW = 0x08000000 if os.name == "nt" else 0

WORK = os.path.join(_paths.cache_dir(), "media-studio")
os.makedirs(WORK, exist_ok=True)

# 允许的配音音色（edge-tts 中文声音）
VOICES = {
    "xiaoxiao": "zh-CN-XiaoxiaoNeural",   # 女声-晓晓（温柔）
    "xiaoyi": "zh-CN-XiaoyiNeural",       # 女声-晓伊
    "yunxi": "zh-CN-YunxiNeural",         # 男声-云希（年轻）
    "yunjian": "zh-CN-YunjianNeural",     # 男声-云健（沉稳）
    "yunyang": "zh-CN-YunyangNeural",     # 男声-云扬（播报）
}

FONT_CANDIDATES = [
    "C:/Windows/Fonts/msyhbd.ttc",   # 微软雅黑粗体
    "C:/Windows/Fonts/msyh.ttc",
    "C:/Windows/Fonts/simhei.ttf",
]


def _decode_line(raw):
    if isinstance(raw, str):
        return raw
    for enc in ("utf-8", "gbk", "latin-1"):
        try:
            return raw.decode(enc)
        except Exception:
            continue
    return str(raw)


def _log(cb, msg):
    if cb:
        cb(str(msg))


def probe_duration(path):
    """读视频时长（秒）"""
    r = subprocess.run(
        [FFPROBE, "-v", "error", "-show_entries", "format=duration",
         "-of", "csv=p=0", path],
        capture_output=True, text=True, encoding="utf-8",
    )
    if r.returncode != 0 or not r.stdout.strip():
        raise RuntimeError("无法读取视频时长：" + (r.stderr or "").strip())
    return float(r.stdout.strip().splitlines()[0])


def probe_meta(path):
    """读视频宽高/fps/帧数/时长"""
    r = subprocess.run(
        [FFPROBE, "-v", "error", "-select_streams", "v:0",
         "-show_entries", "stream=width,height,r_frame_rate,nb_frames,duration",
         "-of", "json", path],
        capture_output=True, text=True, encoding="utf-8",
    )
    if r.returncode != 0:
        raise RuntimeError("无法读取视频信息：" + (r.stderr or "").strip())
    s = json.loads(r.stdout)["streams"][0]
    fps = 24.0
    try:
        num, den = s.get("r_frame_rate", "24/1").split("/")
        fps = float(num) / float(den)
    except Exception:
        pass
    return {
        "width": int(s.get("width", 720)),
        "height": int(s.get("height", 1280)),
        "fps": fps,
        "frames": int(s.get("nb_frames", 0) or 0),
        "duration": float(s.get("duration") or probe_duration(path)),
    }


def pick_font(path=None):
    if path and os.path.exists(path):
        return path
    for c in FONT_CANDIDATES:
        if os.path.exists(c):
            return c
    raise RuntimeError("找不到中文字体（微软雅黑/黑体）")


# ============================================================
# 能力一：配音字幕
# ============================================================

def _split_sentences(text):
    """按中文/英文句末标点切句，保留标点"""
    parts = re.findall(r"[^。！？!?；;\n]+[。！？!?；;]*", text or "")
    return [p.strip() for p in parts if p.strip()]


def _tts_voicebox(text, profile_id, out_mp3=None, cb=None):
    """本机 Voicebox 配音：逐句合成 → 拼接，句子边界即字幕时间轴"""
    import voicebox_client
    out_mp3 = out_mp3 or os.path.join(WORK, "narration.mp3")
    sents_text = _split_sentences(text) or [text]
    tmp_dir = os.path.join(WORK, "voicebox-tmp")
    os.makedirs(tmp_dir, exist_ok=True)
    gap_wav = os.path.join(tmp_dir, "gap.wav")
    if not os.path.exists(gap_wav):
        subprocess.run([FFMPEG, "-y", "-v", "error", "-f", "lavfi", "-i",
                        "anullsrc=r=24000:cl=mono", "-t", "0.2", "-c:a", "pcm_s16le", gap_wav],
                       capture_output=True)
    gap = 0.2 if os.path.exists(gap_wav) else 0.0

    parts, sents, cursor = [], [], 0.0
    total = len(sents_text)
    for i, st in enumerate(sents_text):
        _log(cb, "正在生成配音（Voicebox 本机）第 %d/%d 句…" % (i + 1, total))
        wav = os.path.join(tmp_dir, "s%03d.wav" % i)
        dur = voicebox_client.synthesize(profile_id, st, wav, language="zh", cb=cb)
        if not os.path.exists(wav) or os.path.getsize(wav) == 0:
            raise RuntimeError("Voicebox 未返回音频：%s" % st[:20])
        real = probe_duration(wav)
        dur = real or dur
        sents.append({"text": st, "offset": cursor, "duration": dur})
        parts.append(wav)
        cursor += dur
        if i < total - 1 and gap > 0:
            parts.append(gap_wav)
            cursor += gap

    list_path = os.path.join(tmp_dir, "concat.txt")
    with open(list_path, "w", encoding="utf-8") as f:
        for p in parts:
            f.write("file '%s'\n" % p.replace("'", "'\\''"))
    r = subprocess.run([FFMPEG, "-y", "-v", "error", "-f", "concat", "-safe", "0",
                        "-i", list_path, "-c:a", "libmp3lame", "-q:a", "2", out_mp3],
                       capture_output=True, text=True, encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError("配音拼接失败：" + (r.stderr or "")[-400:])
    for p in parts:
        if p != gap_wav:
            try:
                os.remove(p)
            except OSError:
                pass
    _log(cb, "配音完成，共 %d 句" % len(sents))
    return {"audio": out_mp3, "sentences": sents, "duration": probe_duration(out_mp3)}


def tts_sentences(text, voice_key, rate="+0%", out_mp3=None, cb=None):
    """edge-tts 生成配音，返回句子边界列表 [{text, offset, duration}]"""
    if str(voice_key).startswith("vb:"):
        return _tts_voicebox(text, voice_key[3:], out_mp3=out_mp3, cb=cb)
    import edge_tts
    voice = VOICES.get(voice_key, VOICES["xiaoxiao"])
    out_mp3 = out_mp3 or os.path.join(WORK, "narration.mp3")
    _log(cb, f"正在生成配音（{voice}）…")

    async def _run():
        comm = edge_tts.Communicate(text, voice, rate=rate)
        sents = []
        with open(out_mp3, "wb") as f:
            async for chunk in comm.stream():
                if chunk["type"] == "audio":
                    f.write(chunk["data"])
                elif chunk["type"] == "SentenceBoundary":
                    sents.append({
                        "text": chunk["text"],
                        "offset": chunk["offset"] / 1e7,
                        "duration": chunk["duration"] / 1e7,
                    })
        return sents

    sents = asyncio.run(_run())
    _log(cb, f"配音完成，共 {len(sents)} 句")
    return {"audio": out_mp3, "sentences": sents, "duration": probe_duration(out_mp3)}


def _ass_time(t):
    h = int(t // 3600); m = int((t % 3600) // 60); sec = t % 60
    return f"{h}:{m:02d}:{sec:05.2f}"


def write_ass(sentences, out_path, font_size=32, margin_v=60, color="&H00FFFFFF", outline="&H00000000"):
    """按句子边界生成 ASS 字幕（白字黑描边、半透明底框、底部居中）"""
    font = pick_font()
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{os.path.basename(font)},{font_size},{color},&H000000FF,{outline},&H80000000,-1,0,0,0,100,100,0,0,3,2,0,2,40,40,{margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    lines = []
    for s in sentences:
        st = s["offset"]; en = s["offset"] + s["duration"]
        txt = s["text"].replace("\n", " ")
        lines.append(f"Dialogue: 0,{_ass_time(st)},{_ass_time(en)},Default,,0,0,0,,{txt}\n")
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(head + "".join(lines))
    return out_path


def run_dub_subtitle(video, text, voice_key, out_path, cb=None,
                     font_size=32, fit_audio=True, rate="+0%"):
    """
    配音字幕主流程：TTS -> 句子字幕 -> 音频时长对齐视频 -> ffmpeg 合成
    video: 输入视频路径
    text: 解说文案
    out_path: 输出 mp4 路径
    """
    _log(cb, "【配音字幕】开始")
    dur = probe_duration(video)
    _log(cb, f"视频时长 {dur:.2f}s")

    tts = tts_sentences(text, voice_key, rate=rate, out_mp3=os.path.join(WORK, "dub_voice.mp3"), cb=cb)
    audio = tts["audio"]
    audio_dur = tts["duration"]

    sentences = tts["sentences"]
    if not sentences:
        # 兜底：没有句子边界时整段作为一条字幕
        sentences = [{"text": text, "offset": 0.1, "duration": audio_dur}]

    # 音频时长对齐视频：差太多则变速
    if fit_audio and abs(audio_dur - dur) > 0.4:
        tempo = audio_dur / (dur * 0.98)
        if 0.5 <= tempo <= 2.0:
            _log(cb, f"配音时长 {audio_dur:.1f}s，速率调整为 {tempo:.3f}x 对齐视频")
            fitted = os.path.join(WORK, "dub_voice_fit.mp3")
            subprocess.run(
                [FFMPEG, "-y", "-i", audio, "-filter:a", f"atempo={tempo:.6f}",
                 "-c:a", "libmp3lame", "-q:a", "2", fitted],
                capture_output=True,
            )
            audio = fitted
            scale = 1.0 / tempo
            for s in sentences:
                s["offset"] *= scale
                s["duration"] *= scale
            audio_dur = probe_duration(audio)

    ass_name = f"dub_subtitle_{os.getpid()}.ass"
    write_ass(sentences, os.path.join(WORK, ass_name), font_size=font_size)
    _log(cb, "正在烧录字幕并合成…")
    # Windows 盘符冒号会被 subtitles 滤镜当作选项分隔符；
    # 用 cwd 切到字幕目录 + 纯文件名引用，彻底规避反斜杠/冒号转义问题
    cmd = [
        FFMPEG, "-y", "-i", video, "-i", audio,
        "-filter_complex", f"[0:v]subtitles={ass_name}[v]",
        "-map", "[v]", "-map", "1:a",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-shortest", out_path,
    ]
    r = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="replace", cwd=WORK)
    if r.returncode != 0:
        raise RuntimeError("合成失败：" + (r.stderr or "")[-800:])
    _log(cb, f"【配音字幕】完成 -> {os.path.basename(out_path)}")
    return {"output": out_path, "duration": probe_duration(out_path), "sentences": len(sentences)}


# ============================================================
# 能力二：效果处理（文字动画）
# ============================================================

# 取消标记：/api/task/cancel 调用 cancel_current() 后，逐帧循环尽快退出并抛 RuntimeError("已取消")
_CANCEL = {"flag": False}


def cancel_current():
    _CANCEL["flag"] = True


def _check_cancel():
    if _CANCEL["flag"]:
        _CANCEL["flag"] = False
        raise RuntimeError("已取消")


def _ease_out(t):
    return 1 - (1 - t) ** 3


def _anim_pos(effect, p, w, h, text_w, text_h, params):
    """根据效果和进度 p(0..1) 计算文字左上角 (x, y)"""
    pad = 40
    if effect == "rise":
        y_from = params.get("riseFrom", h - 70)
        y_to = params.get("riseTo", int(h * 0.3))
        y = y_from + (y_to - y_from) * _ease_out(p)
        return ((w - text_w) / 2, y)
    if effect == "fade":
        y = params.get("fadeY", int(h * 0.5))
        return ((w - text_w) / 2, y - text_h / 2)
    if effect == "typewriter":
        y = params.get("typeY", int(h * 0.5))
        return ((w - text_w) / 2, y - text_h / 2)
    if effect == "scroll":
        direction = params.get("scrollDir", "up")   # up / down / left / right
        y = params.get("scrollY", int(h * 0.5))
        if direction in ("left", "right"):
            if direction == "left":
                x = w - p * (w + text_w)
            else:
                x = -text_w + p * (w + text_w)
            return (x, y - text_h / 2)
        else:
            if direction == "up":
                y = h + text_h - p * (h + 2 * text_h)
            else:
                y = -text_h + p * (h + 2 * text_h)
            return ((w - text_w) / 2, y)
    return ((w - text_w) / 2, h * 0.5)


def _erase_subtitle(img, roi, strength=150):
    """inpaint 擦除烧录字幕，返回擦除后的帧"""
    import cv2
    import numpy as np
    y0, y1, x0, x1 = roi
    sub = img[y0:y1, x0:x1]
    gray = cv2.cvtColor(sub, cv2.COLOR_BGR2GRAY)
    _, th = cv2.threshold(gray, strength, 255, cv2.THRESH_BINARY)
    b, g, r = sub[:, :, 0].astype(int), sub[:, :, 1].astype(int), sub[:, :, 2].astype(int)
    neutral = (np.abs(r - g) < 28) & (np.abs(g - b) < 28)
    mask = ((th > 0) & neutral).astype(np.uint8) * 255
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5))
    mask = cv2.dilate(mask, kernel, iterations=2)
    full = np.zeros(img.shape[:2], np.uint8)
    full[y0:y1, x0:x1] = mask
    return cv2.inpaint(img, full, 5, cv2.INPAINT_TELEA)


def run_effect(video, effect, text, out_path, cb=None, params=None):
    """
    效果处理主流程：
      - eraseOriginal=True 时先逐帧 inpaint 擦除底部烧录字幕
      - 用 PIL 逐帧绘制文字动画（rise/fade/typewriter/scroll）
      - ffmpeg 合成序列帧 + 保留原音轨
    params: 动画参数字典
    """
    import cv2
    import numpy as np
    from PIL import Image, ImageDraw, ImageFont

    params = params or {}
    _log(cb, f"【效果处理】开始（{effect}）")
    meta = probe_meta(video)
    w, h = meta["width"], meta["height"]
    fps = meta["fps"]
    frames = meta["frames"] or int(meta["duration"] * fps)
    _log(cb, f"视频 {w}x{h}, {fps:.1f}fps, {frames} 帧")

    font_size = int(params.get("fontSize", max(28, int(h * 0.045))))
    font = ImageFont.truetype(pick_font(params.get("fontPath")), font_size)
    stroke = int(params.get("stroke", 3))
    color = params.get("fontColor", "#FFFFFF")
    # 兼容 #RGB / #RRGGBB（颜色选择器只会给 6 位，但手动传参可能更短）
    hexc = color.lstrip("#")
    if len(hexc) == 3:
        hexc = "".join(c * 2 for c in hexc)
    rgb = tuple(int(hexc[i:i+2], 16) for i in (0, 2, 4))
    t_start = float(params.get("start", 0.2))
    t_end = float(params.get("end", meta["duration"]))
    erase = bool(params.get("eraseOriginal", False))
    # 原字幕擦除带：eraseY0/eraseY1 百分比（参考页默认 y 94%→99%，x 3%→97%）
    roi = (int(params.get("eraseY0", h * 0.94)), int(params.get("eraseY1", h * 0.99)),
           int(params.get("eraseX0", w * 0.03)), int(params.get("eraseX1", w * 0.97)))

    # 位置参数统一按「屏高百分比」传：riseFrom/riseTo/fadeY/typeY/scrollY 都是 0..1 的比例或像素。
    # 参考页的滑杆给的是百分比（riseFrom=94 表示屏幕 94% 处），这里做一次归一：
    #   <= 1  → 视为比例（0.94 = 94%）；> 1 → 视为在 0..100 的百分比。
    def _pct(v, default):
        if v is None:
            return default
        v = float(v)
        return v / 100.0 if v > 1.0 else v
    for k in ("riseFrom", "riseTo", "fadeY", "typeY", "scrollY"):
        if k in params and params[k] is not None:
            params[k] = int(h * _pct(params[k], 0.5))

    # 预测量文字尺寸（多行按换行符分行画；行高 1.46 倍）
    probe_img = Image.new("RGB", (w, h))
    pd = ImageDraw.Draw(probe_img)
    lines = text.split("\n") if text else [""]
    line_h = int(round(font_size * 1.46))
    bb = pd.textbbox((0, 0), "测" * 4, font=font, stroke_width=stroke)
    text_w = max((pd.textbbox((0, 0), ln or " ", font=font, stroke_width=stroke)[2] for ln in lines), default=0)
    text_h = line_h * len(lines)

    _CANCEL["flag"] = False
    work_frames = os.path.join(WORK, f"effect_frames_{os.getpid()}")
    if os.path.exists(work_frames):
        shutil.rmtree(work_frames)
    os.makedirs(work_frames)

    cap = cv2.VideoCapture(video)
    for i in range(frames):
        if i % 8 == 0:
            try:
                _check_cancel()
            except Exception:
                # 取消：释放 cv2 句柄、清掉已写出的中间帧，再继续往外抛
                cap.release()
                shutil.rmtree(work_frames, ignore_errors=True)
                raise
        ok, frame = cap.read()
        if not ok:
            break
        if erase:
            # roi 是 (y0, y1, x0, x1)，_erase_subtitle 期望 (y0, y1, x0, x1)——
            # 这里直接按行带整宽擦除：参考页的擦除区就是画面底部整条
            frame = _erase_subtitle(frame, (roi[0], roi[1], roi[2], roi[3]))
        t = i / fps
        img = Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)).convert("RGBA")

        if t >= t_start and t <= t_end:
            p = (t - t_start) / max(0.001, (t_end - t_start))
            p = min(max(p, 0.0), 1.0)
            show_text = text
            alpha = 255
            if effect == "typewriter":
                n = max(1, int(len(text) * p))
                show_text = text[:n]
                # 逐字出现时，位置按完整文本尺寸计算，避免文字随输入长度抖动

            elif effect == "fade":
                # 淡入前 25%，淡出后 25%
                fi = min(1.0, p / 0.25)
                fo = min(1.0, (1 - p) / 0.25)
                alpha = int(255 * min(fi, fo))
            elif effect == "rise":
                alpha = int(255 * min(1.0, p / 0.12))   # 开头淡入

            if show_text:
                x, y = _anim_pos(effect, p, w, h, text_w, text_h, params)
                layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
                d = ImageDraw.Draw(layer)
                if len(lines) > 1:
                    # 多行：按行居中绘制，typewriter 逐字时按行切分字符
                    if effect == "typewriter":
                        left = len(show_text)
                        for li, ln in enumerate(lines):
                            part = ln[:max(0, left)]
                            left -= len(ln)
                            if not part:
                                continue
                            pw = d.textbbox((0, 0), part, font=font, stroke_width=stroke)[2]
                            d.text((x + (text_w - pw) / 2, y + li * line_h), part, font=font,
                                   fill=rgb + (alpha,), stroke_width=stroke, stroke_fill=(0, 0, 0, alpha))
                    else:
                        for li, ln in enumerate(lines):
                            d.text((x, y + li * line_h), ln, font=font,
                                   fill=rgb + (alpha,), stroke_width=stroke, stroke_fill=(0, 0, 0, alpha))
                else:
                    d.text((x, y), show_text, font=font, fill=rgb + (alpha,),
                           stroke_width=stroke, stroke_fill=(0, 0, 0, alpha))
                img = Image.alpha_composite(img, layer)

        img.convert("RGB").save(os.path.join(work_frames, f"{i:05d}.png"))
        if i % max(1, frames // 10) == 0:
            _log(cb, f"绘制帧 {i}/{frames}")
    cap.release()

    _log(cb, "正在合成视频…")
    # 合成命令：-progress pipe:1 输出可解析的进度（out_time_us），stderr 只留错误信息；
    # 帧序列是 PNG，指定 libx264 更快的 preset + crf 稍微放宽，避免长视频合成拖太久
    cmd = [
        FFMPEG, "-y", "-hide_banner", "-loglevel", "error",
        "-progress", "pipe:1", "-nostats",
        "-framerate", f"{fps:.6f}",
        "-i", os.path.join(work_frames, "%05d.png"),
        "-i", video,
        "-map", "0:v", "-map", "1:a?",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k", "-shortest", out_path,
    ]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            text=True, encoding="utf-8", errors="replace",
                            creationflags=NO_WINDOW)
    err_lines = []
    try:
        import threading
        def _drain_err():
            if proc.stderr:
                for line in proc.stderr:
                    if line.strip():
                        err_lines.append(line.rstrip())
        threading.Thread(target=_drain_err, daemon=True).start()
        total_dur = max(0.001, float(meta["duration"]))
        last_pct = -1
        for raw in proc.stdout:
            line = _decode_line(raw).strip()
            if line.startswith("out_time_us="):
                try:
                    t = float(line.split("=", 1)[1]) / 1000000.0
                except ValueError:
                    continue
                pct = max(0, min(99, int(t / total_dur * 100)))
                if pct != last_pct:
                    last_pct = pct
                    _log(cb, f"编码输出 {pct}%")
            if not line:
                _check_cancel()
        proc.wait()
        err = "\n".join(err_lines)
    except Exception:
        # 取消或异常：杀掉 ffmpeg，清掉半成品
        try:
            proc.kill()
        except Exception:
            pass
        try:
            proc.wait(timeout=2)
        except Exception:
            pass
        shutil.rmtree(work_frames, ignore_errors=True)
        try:
            if os.path.exists(out_path):
                os.remove(out_path)
        except OSError:
            pass
        raise
    if proc.returncode != 0:
        shutil.rmtree(work_frames, ignore_errors=True)
        raise RuntimeError("合成失败：" + (err or "ffmpeg 异常退出")[-400:].strip())
    shutil.rmtree(work_frames, ignore_errors=True)
    _log(cb, f"【效果处理】完成 -> {os.path.basename(out_path)}")
    return {"output": out_path, "duration": probe_duration(out_path), "frames": frames}


# ============================================================
# AI 文案生成（DeepSeek，复用项目配置）
# ============================================================

def generate_script(description, video_duration, api_key, model="deepseek-v4-flash", cb=None):
    """根据视频描述生成解说文案，字数按视频时长约束。复用 PromoStudio 的 DeepSeek 配置。"""
    import urllib.request
    if not api_key:
        raise RuntimeError("未配置 DeepSeek API key，请在设置中填写，或手动粘贴文案")
    max_chars = max(60, int(video_duration * 4.2))   # 约 4.2 字/秒
    prompt = (
        f"请为一段 {video_duration:.1f} 秒的产品演示视频写中文解说文案。\n"
        f"视频内容：{description}\n"
        f"要求：\n"
        f"1. 字数控制在 {max_chars} 字以内，语速自然，能完整读完；\n"
        f"2. 按画面操作顺序，画面做什么就说什么，口语化、连贯；\n"
        f"3. 直接输出文案正文，不要解释、不要标题。\n"
    )
    _log(cb, "正在调用 DeepSeek 生成文案…")
    payload = json.dumps({
        "model": model,
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.7,
    }, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(
        "https://api.deepseek.com/chat/completions",
        data=payload,
        headers={"Authorization": "Bearer " + api_key, "Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    text = data["choices"][0]["message"]["content"].strip()
    _log(cb, f"文案已生成（{len(text)} 字）")
    return {"text": text, "chars": len(text)}


if __name__ == "__main__":
    # 自测入口
    print("media_tools ready. FFMPEG=", FFMPEG, "WORK=", WORK)
