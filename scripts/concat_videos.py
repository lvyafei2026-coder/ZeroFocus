#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""多段视频拼接（带自然过渡）。

用法：
    python scripts/concat_videos.py --spec spec.json
    python scripts/concat_videos.py --probe a.mp4 [b.mp4 ...]

spec.json:
{
  "files": ["a.mp4", "b.mp4"],      # 按播放顺序
  "out":   "C:/Users/x/拼接-xxx.mp4",
  "mode":  "fade",                  # fade|fadeblack|fadewhite|dissolve|slideleft|smoothleft|cut
  "dur":   0.6,                     # 过渡时长（秒），cut 模式忽略
  "canvas":"auto",                  # auto|1080x1920|1920x1080|720x1280|1080x1080
  "fits":  ["cover","contain"],     # 每段画面适配：contain|cover|blur|auto（见下）
  "fit":   "contain",               # fits 没给时的默认适配
  "cover": {"path":"cover.jpg",     # 可选封面：静帧图插在成片最前面
            "dur": 2.0,             # 显示秒数（0.4-10，自动对齐整帧）
            "fit": "blur"},         # 封面适配：blur|contain|cover
  "fps":   0,                       # 0 = 跟随第一段
  "crf":   20,
  "preset":"veryfast"
}

思路（一次编码，不生成中间文件）：
  1. 每段先统一规格：按 fit 缩放/裁剪装进画布 → 统一 SAR / 帧率 / 像素格式 / 时间基
     contain=等比装入+补黑边 / cover=裁满画布 / blur=模糊背景+完整画面 / auto=先裁自带黑边
  2. 每段音频统一成 48k 立体声 fltp，长度对齐视频（无音轨的补静音）
  3. 逐段链式 xfade（画面交叉淡化）+ acrossfade（声音交叉淡化），offset = 前段累计时长 - 过渡时长
"""
import json
import os
import re
import subprocess
import sys
import threading

BIN = os.path.join(
    os.environ.get("LOCALAPPDATA", ""),
    r"Microsoft\WinGet\Packages\Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe\ffmpeg-9.1-full_build\bin",
)
FFMPEG = os.path.join(BIN, "ffmpeg.exe")
FFPROBE = os.path.join(BIN, "ffprobe.exe")

# 允许外部通过环境变量覆盖（换机器时不用改代码）
FFMPEG = os.environ.get("FFMPEG", FFMPEG)
FFPROBE = os.environ.get("FFPROBE", FFMPEG.replace("ffmpeg.exe", "ffprobe.exe"))

TRANSITIONS = {
    "fade", "fadeblack", "fadewhite", "dissolve", "pixelize",
    "slideleft", "slideright", "slideup", "slidedown",
    "smoothleft", "smoothright", "smoothup", "smoothdown",
    "circleopen", "circleclose", "wipeleft", "wiperight",
}

# 画面适配方式：
#   contain  完整显示，比例不同就留黑边（默认）
#   cover    裁剪填满，把画面裁到和画布同比例（会切掉四周，等于放大）
#   blur     模糊背景，画面照旧完整，黑边换成虚化后的同一画面
#   auto     先自动裁掉素材自带的黑边，再完整显示（= autocontain）
#   autocover 先裁掉黑边，再裁剪填满画布（窗口/页面录屏想铺满就用这个）
#   autoblur  先裁掉黑边，再用模糊背景铺满
FITS = ("contain", "cover", "blur", "auto", "autocover", "autoblur")


def _run(cmd):
    r = subprocess.run(cmd, capture_output=True, text=True,
                       encoding="utf-8", errors="replace")
    if r.returncode != 0:
        raise RuntimeError((r.stderr or r.stdout or "").strip()[-800:])
    return r.stdout


def probe(path):
    """读宽高 / 帧率 / 时长 / 是否有音轨"""
    if not os.path.exists(path):
        raise RuntimeError("文件不存在：" + path)
    out = _run([FFPROBE, "-v", "error", "-show_streams", "-show_format",
                "-of", "json", path])
    d = json.loads(out or "{}")
    streams = d.get("streams") or []
    v = next((s for s in streams if s.get("codec_type") == "video"
              and not s.get("disposition", {}).get("attached_pic")), None)
    if not v:
        raise RuntimeError("没有视频轨：" + os.path.basename(path))
    has_audio = any(s.get("codec_type") == "audio" for s in streams)

    fps = 30.0
    for key in ("avg_frame_rate", "r_frame_rate"):
        s = v.get(key) or ""
        if "/" in s:
            n, m = s.split("/")[:2]
            try:
                if float(m) > 0 and float(n) > 0:
                    fps = float(n) / float(m)
                    break
            except ValueError:
                pass

    dur = 0.0
    try:
        dur = float(d.get("format", {}).get("duration") or 0)
    except (TypeError, ValueError):
        dur = 0.0
    if dur <= 0:
        try:
            dur = float(v.get("duration") or 0)
        except (TypeError, ValueError):
            dur = 0.0
    if dur <= 0:
        raise RuntimeError("读不到时长：" + os.path.basename(path))

    return {
        "path": path,
        "name": os.path.basename(path),
        "width": int(v.get("width") or 0),
        "height": int(v.get("height") or 0),
        "fps": round(fps, 4),
        "duration": round(dur, 3),
        "hasAudio": has_audio,
        "size": os.path.getsize(path),
    }


def probe_image(path):
    """封面图只需要宽高（没有时长/帧率/音轨）"""
    if not os.path.exists(path):
        raise RuntimeError("封面图不存在：" + path)
    out = _run([FFPROBE, "-v", "error", "-select_streams", "v:0",
                "-show_entries", "stream=width,height", "-of", "json", path])
    st = (json.loads(out or "{}").get("streams") or [{}])[0]
    w, h = int(st.get("width") or 0), int(st.get("height") or 0)
    if w <= 0 or h <= 0:
        raise RuntimeError("读不到封面图尺寸：" + os.path.basename(path))
    return {
        "path": path, "name": os.path.basename(path),
        "width": w, "height": h, "fps": 0.0, "duration": 0.0,
        "hasAudio": False, "size": os.path.getsize(path), "image": True,
    }


def pick_canvas(clips, canvas):
    """返回 (W, H)。显式值如 1080x1920；auto = 跟随占多数的片段（按时长加权）

    以前 auto 只看第一段，横屏素材排在竖屏后面时后面那几段会被压成很小一条；
    改成按方向统计总时长，谁占得多就用谁的分辨率当画布。
    """
    if canvas and canvas != "auto":
        try:
            w, h = canvas.lower().split("x")
            return int(w), int(h)
        except ValueError:
            pass

    def orient(w, h):
        return "v" if h > w else ("h" if w > h else "s")

    tally, by_orient = {}, {}
    for c in clips:
        key = (c["width"], c["height"])
        tally[key] = tally.get(key, 0.0) + c["duration"]
        k = orient(*key)
        by_orient[k] = by_orient.get(k, 0.0) + c["duration"]

    if len(by_orient) > 1:
        # 混合方向：取总时长最多的那个方向；再在该方向里挑用得最久的那个分辨率
        best = max(by_orient, key=lambda k: by_orient[k])
        cand = {wh: t for wh, t in tally.items() if orient(*wh) == best}
    else:
        cand = tally
    w, h = max(cand, key=lambda wh: cand[wh])
    # 奇数尺寸会让 yuv420p 编码失败，向上取偶
    return w + (w % 2), h + (h % 2)


def detect_content_box(path, dur):
    """用 cropdetect 找出画面里真正的内容区域（去掉素材自带的黑边）。
    取多个时间点采样，选面积最大的一块，避免误裁到局部；不可信就返回 None。"""
    boxes = []
    for frac in (0.15, 0.5, 0.85):
        t = max(0.0, dur * frac)
        try:
            r = subprocess.run(
                [FFMPEG, "-hide_banner", "-ss", f"{t:.2f}", "-t", "2", "-i", path,
                 "-vf", "cropdetect=24:2:0", "-f", "null", "-"],
                capture_output=True, text=True, encoding="utf-8", errors="replace")
        except Exception:
            continue
        found = re.findall(r"crop=(\d+):(\d+):(\d+):(\d+)", r.stderr or "")
        if found:
            boxes.append(tuple(int(v) for v in found[-1]))
    if not boxes:
        return None
    boxes.sort(key=lambda b: b[0] * b[1])
    return boxes[-1]


TARGET_MEAN = -18.0      # 逐段音量统一的目标平均电平（dBFS，口播常用档位）
SILENT_BELOW = -45.0     # 比这个还轻的段当静音处理，不做增益（否则会把底噪拉起来）


def measure_mean_volume(path, dur):
    """采样估算平均音量（dBFS）。取中段两个 5 秒窗口里更响的那个，避开首尾静音。

    必须带上和成片一致的 aformat：手机录音多是单声道，升成立体声时 ffmpeg 会把
    每个声道乘 0.707（-3dB），不先升混再量就会把增益算少 3dB。
    """
    if dur <= 0:
        return None
    best = None
    for ratio in (0.3, 0.65):
        ss = max(0.0, dur * ratio - 2.5)
        span = min(5.0, max(1.0, dur * 0.5))
        try:
            r = subprocess.run(
                [FFMPEG, "-hide_banner", "-nostats", "-ss", f"{ss:.2f}", "-t", f"{span:.2f}",
                 "-i", path, "-vn",
                 "-af", "aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
                        "volumedetect",
                 "-f", "null", "-"],
                capture_output=True, text=True, encoding="utf-8", errors="replace",
                timeout=120)
        except Exception:
            continue
        m = re.search(r"mean_volume:\s*(-?[\d.]+|-inf) dB", r.stderr or "")
        if not m:
            continue
        try:
            v = float(m.group(1))
        except ValueError:
            continue          # -inf 说明这一段完全没声
        best = v if best is None else max(best, v)
    return best


def build_spec(raw):
    """把前端传的参数整理成实际执行参数（含每段的探测结果）"""
    files = [f for f in (raw.get("files") or []) if f]
    if not files:
        raise RuntimeError("至少要选 1 段视频")
    clips = [probe(f) for f in files]

    W, H = pick_canvas(clips, raw.get("canvas") or "auto")
    fps = float(raw.get("fps") or 0) or clips[0]["fps"] or 30.0
    if fps > 120:
        fps = 30.0
    # 录屏常见 29.88 / 29.97 这类帧率，规范到整档（30）后编码与 xfade 都更稳
    if abs(fps - round(fps)) <= 0.6:
        fps = float(round(fps))

    # 封面：一张静帧图当片头，时长对齐整帧（xfade 的 offset 才不会差半帧）
    cover_clip = None
    cv = raw.get("cover")
    if isinstance(cv, str):
        cv = {"path": cv}
    if isinstance(cv, dict) and (cv.get("path") or "").strip():
        cover_clip = probe_image(cv["path"].strip())
        try:
            cdur = float(cv.get("dur") or 2.0)
        except (TypeError, ValueError):
            cdur = 2.0
        fi = max(1, round(fps))
        cdur = round(max(0.4, min(10.0, cdur)) * fi) / fi
        cfit = str(cv.get("fit") or "blur").lower()
        cover_clip["duration"] = cdur
        # 封面是静帧，没有黑边可检测，只认这三种
        cover_clip["fit"] = cfit if cfit in ("contain", "cover", "blur") else "blur"
        cover_clip["crop"] = None
    all_clips = ([cover_clip] + clips) if cover_clip else clips

    mode = (raw.get("mode") or "fade").lower()
    if mode not in TRANSITIONS and mode != "cut":
        mode = "fade"

    # 过渡时长不能超过最短片段的一半，否则 xfade 会让片段互相吃光
    shortest = min(c["duration"] for c in all_clips)
    dur = float(raw.get("dur") or 0)
    if mode == "cut":
        dur = 0.0
    else:
        dur = max(0.1, min(dur, shortest / 2 - 0.02, 3.0))
        if dur < 0.12:
            mode, dur = "cut", 0.0

    total = sum(c["duration"] for c in all_clips) - dur * (len(all_clips) - 1)

    # 每段的画面适配方式：fits 按顺序对应 files；没给就用全局 fit
    # 自动剪黑边（trimBlack）与适配解耦：开了就先用 cropdetect 裁掉素材自带的黑边/桌面空白，
    # 再按 fit（contain/cover/blur）装填，不再需要专门选 auto* 那几项
    trim_black = bool(raw.get("trimBlack", True))
    norm_audio = bool(raw.get("normAudio", False))
    fits = raw.get("fits") or []
    default_fit = str(raw.get("fit") or "contain").lower()
    for idx, c in enumerate(clips):
        if c.get("image"):        # 封面静帧不参与（没有黑边可剪、也没有音轨）
            continue
        f = str(fits[idx] if idx < len(fits) and fits[idx] else default_fit).lower()
        c["fit"] = f if f in FITS else "contain"
        c["crop"] = None
        if trim_black or c["fit"].startswith("auto"):
            crop = detect_content_box(c["path"], c["duration"])
            if crop:
                cw, ch, cx, cy = crop
                sw, sh = max(1, c["width"]), max(1, c["height"])
                # 只认可信的裁剪：至少保留 12% 面积，宽高都不能被切得太狠
                # （太严会把「16:9 画面装进 9:16 画布」这种正常情况也当误判）
                if (cw * ch < sw * sh * 0.12
                        or cw < sw * 0.4 or ch < sh * 0.25
                        or cw < 64 or ch < 64):
                    crop = None
                # 本来就满屏的素材别白裁（差异不到 3% 视为无黑边）
                elif cw >= sw * 0.97 and ch >= sh * 0.97:
                    crop = None
                else:
                    crop = (cw - cw % 2, ch - ch % 2, cx, cy)
            c["crop"] = crop
        if c["fit"].startswith("auto") and not c["crop"]:
            # 检测不出黑边：auto → 完整显示，autocover → 裁剪填满，autoblur → 模糊背景
            c["fit"] = c["fit"][4:] or "contain"

        # 逐段音量统一：量出这段的平均电平，用线性增益拉到目标档位，再挂限幅器防削顶
        c["gain"] = None
        if norm_audio and c.get("hasAudio"):
            mv = measure_mean_volume(c["path"], c["duration"])
            if mv is not None and mv > SILENT_BELOW:
                gain = TARGET_MEAN - mv
                if abs(gain) >= 1.0:      # 差不到 1dB 就别动，免得白白多一道处理
                    c["gain"] = round(max(-12.0, min(18.0, gain)), 2)

    return {
        "clips": all_clips, "W": W, "H": H, "fps": round(fps, 3),
        "mode": mode, "dur": round(dur, 3), "total": round(total, 3),
        "normAudio": norm_audio,
        "crf": int(raw.get("crf") or 20),
        "preset": raw.get("preset") or "veryfast",
        "out": raw.get("out") or "",
    }


def build_vchain(i, c, W, H, fps, tb):
    """把第 i 段画面处理成画布大小，返回 filter 片段（可能含多条，用 ; 分隔）"""
    fit = c.get("fit") or "contain"
    # 黑边裁剪与适配解耦：crop 有值就先把黑边/桌面空白裁掉（由 trimBlack 或 auto* 决定）
    mode = fit[4:] if fit.startswith("auto") else fit
    if mode not in ("contain", "cover", "blur"):
        mode = "contain"

    pre = ""
    if c.get("crop"):
        cw, ch, cx, cy = c["crop"]
        pre = f"crop={cw}:{ch}:{cx}:{cy},"
    tail = f"setsar=1,fps={fps},format=yuv420p,settb={tb}[v{i}]"
    src = f"[{i}:v]"

    if mode == "cover":
        # 等比放大到盖满画布，再居中裁掉多余部分 —— 画面立刻变大，代价是切掉四周
        return (f"{src}{pre}scale={W}:{H}:force_original_aspect_ratio=increase:flags=bicubic,"
                f"crop={W}:{H},{tail}")

    if mode == "blur":
        # 完整画面放正中，黑边位置换成比例铺满 + 高斯模糊的同一画面
        return ";".join([
            f"{src}{pre}split=2[bg{i}][fg{i}]",
            f"[bg{i}]scale={W}:{H}:force_original_aspect_ratio=increase:flags=bicubic,"
            f"crop={W}:{H},gblur=sigma=32:steps=2,"
            f"eq=brightness=-0.12:saturation=0.75[bgb{i}]",
            f"[fg{i}]scale={W}:{H}:force_original_aspect_ratio=decrease:flags=bicubic[fgs{i}]",
            f"[bgb{i}][fgs{i}]overlay=(W-w)/2:(H-h)/2,{tail}",
        ])

    # contain / auto：等比装进画布，居中补黑边
    return (f"{src}{pre}scale={W}:{H}:force_original_aspect_ratio=decrease:flags=bicubic,"
            f"pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color=black,{tail}")


def build_filter(spec):
    """生成 filter_complex 文本与输出标签"""
    clips, (W, H), fps = spec["clips"], (spec["W"], spec["H"]), spec["fps"]
    tb = f"1/{max(1, round(fps))}"     # 统一时间基（xfade 要求各段时间基一致）
    lines = []

    for i, c in enumerate(clips):
        d = c["duration"]
        lines.append(build_vchain(i, c, W, H, fps, tb))
        if c["hasAudio"]:
            g = c.get("gain")
            # 线性增益拉齐响度，再用限幅器兜住过冲（level=false 不做自动电平归一）
            vol = (f"volume={g}dB,alimiter=limit=0.95:level=false:latency=true," if g else "")
            lines.append(
                f"[{i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,"
                f"{vol}apad=whole_dur={d},atrim=0:{d},asetpts=N/SR/TB[a{i}]"
            )
        else:
            lines.append(
                f"anullsrc=channel_layout=stereo:sample_rate=48000,"
                f"atrim=0:{d},asetpts=N/SR/TB,aformat=sample_fmts=fltp[a{i}]"
            )

    if spec["mode"] == "cut":
        pairs = "".join(f"[v{i}][a{i}]" for i in range(len(clips)))
        lines.append(f"{pairs}concat=n={len(clips)}:v=1:a=1[vout][aout]")
        return ";".join(lines)

    trans, dur = spec["mode"], spec["dur"]
    vprev, aprev = "[v0]", "[a0]"
    acc = clips[0]["duration"]
    n = len(clips)
    for i in range(1, n):
        offset = max(0.0, acc - dur)
        vl, al = f"[vx{i}]", f"[ax{i}]"
        lines.append(
            f"{vprev}[v{i}]xfade=transition={trans}:duration={dur}:offset={offset:.3f}{vl}"
        )
        lines.append(f"{aprev}[a{i}]acrossfade=d={dur}:c1=tri:c2=tri{al}")
        vprev, aprev = vl, al
        acc = acc + clips[i]["duration"] - dur
    lines.append(f"{vprev}null[vout]")
    lines.append(f"{aprev}anull[aout]")
    return ";".join(lines)


def run(spec, emit):
    os.makedirs(os.path.dirname(spec["out"]) or ".", exist_ok=True)
    graph = build_filter(spec)
    fscript = os.path.join(os.path.dirname(spec["out"]) or ".", "_concat_filter.txt")
    with open(fscript, "w", encoding="utf-8") as f:   # 留一份方便排查
        f.write(graph)

    cmd = [FFMPEG, "-hide_banner", "-y"]
    fps_i = max(1, int(round(spec["fps"])))
    for c in spec["clips"]:
        if c.get("image"):
            # 静帧封面：循环成 dur 秒的视频流。-t 必须在 -i 前，否则 image2 会一直读下去
            cmd += ["-loop", "1", "-framerate", str(fps_i),
                    "-t", f"{c['duration']:.3f}", "-i", c["path"]]
        else:
            cmd += ["-i", c["path"]]
    cmd += [
        "-filter_complex", graph,
        "-map", "[vout]", "-map", "[aout]",
        "-c:v", "libx264", "-preset", spec["preset"], "-crf", str(spec["crf"]),
        "-pix_fmt", "yuv420p", "-profile:v", "high", "-level", "4.2",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart",
        "-progress", "pipe:1", "-nostats",
        spec["out"],
    ]

    fit_names = {"contain": "完整显示", "cover": "裁剪填满", "blur": "模糊背景",
                 "auto": "去黑边", "autocover": "去黑边+裁剪填满", "autoblur": "去黑边+模糊背景"}
    c0 = spec["clips"][0]
    if c0.get("image"):
        emit(f"封面：{c0['name']}　{c0['duration']:.1f}s　{fit_names.get(c0['fit'], '模糊背景')}")
    fits = "、".join(fit_names.get(c.get("fit"), "完整显示")
                     for c in spec["clips"] if not c.get("image"))
    emit(f"输出：{os.path.basename(spec['out'])}　{spec['W']}×{spec['H']}　{spec['fps']}fps　"
         f"{spec['mode']} {spec['dur']}s　预计 {spec['total']:.1f}s")
    emit(f"画面适配：{fits}")

    trimmed = [c["name"] for c in spec["clips"] if not c.get("image") and c.get("crop")]
    if trimmed:
        emit(f"自动剪黑边：{len(trimmed)} 段（{'、'.join(n[:18] for n in trimmed)}）")
    if spec.get("normAudio"):
        parts = []
        for i, c in enumerate(spec["clips"], 1):
            if c.get("image"):
                continue
            if c.get("gain"):
                parts.append(f"#{i} {c['gain']:+.1f}dB")
            elif c.get("hasAudio"):
                parts.append(f"#{i} 静音跳过")
            else:
                parts.append(f"#{i} 无音轨")
        emit(f"音量统一：目标 {TARGET_MEAN:.0f}dB · " + " / ".join(parts))

    err_buf = []
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                            text=True, encoding="utf-8", errors="replace", bufsize=1)

    def drain():
        for line in proc.stderr:      # ffmpeg 的统计信息走 stderr，必须读掉，否则管道塞满卡死
            line = line.rstrip()
            if line and not line.startswith(("frame=", "size=", "video:", "time=", "bitrate=")):
                err_buf.append(line)
                if len(err_buf) > 60:
                    del err_buf[:-60]

    t = threading.Thread(target=drain, daemon=True)
    t.start()

    total = max(0.1, spec["total"])
    for line in proc.stdout:
        line = line.strip()
        if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
            try:
                us = float(line.split("=", 1)[1])
            except ValueError:
                continue
            # out_time_us 与 out_time_ms 在不同版本里单位不一，统一按 1e6 处理并夹紧
            pct = max(0.0, min(0.999, us / 1e6 / total))
            emit(f"PROGRESS {pct:.4f}")
        elif line.startswith("progress=end"):
            emit("PROGRESS 1.0")

    code = proc.wait()
    t.join(timeout=2)
    try:
        os.remove(fscript)
    except OSError:
        pass
    if code != 0:
        raise RuntimeError("ffmpeg 退出码 %s\n%s" % (code, "\n".join(err_buf[-15:])))


def fmt_size(n):
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f}{unit}" if unit == "B" else f"{n/1024:.0f}{unit}" if unit == "KB" else f"{n/1024/1024:.1f}{unit}"
        n /= 1024


def main():
    if "--probe" in sys.argv:
        paths = sys.argv[sys.argv.index("--probe") + 1:]
        out = []
        for p in paths:
            try:
                out.append(probe(p))
            except Exception as e:
                out.append({"path": p, "name": os.path.basename(p), "error": str(e)})
        print(json.dumps(out, ensure_ascii=False))
        return

    if "--spec" in sys.argv:
        spec_path = sys.argv[sys.argv.index("--spec") + 1]
        raw = json.load(open(spec_path, encoding="utf-8"))
        os.remove(spec_path)
    else:
        raw = json.load(sys.stdin)

    spec = build_spec(raw)
    if not spec["out"]:
        raise RuntimeError("没有指定输出路径")

    def emit(msg):
        print(msg, flush=True)

    run(spec, emit)
    emit(f"DONE {spec['out']}")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print("ERROR " + str(exc), flush=True)
        sys.exit(1)
