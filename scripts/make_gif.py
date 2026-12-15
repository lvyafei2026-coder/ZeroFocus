# -*- coding: utf-8 -*-
"""
多图轮播 -> GIF：支持切换方式（xfade）、每张停留时长、画布尺寸、帧率、循环。

用法：
  python make_gif.py --spec spec.json
  echo '{"files":[...], "out":"..."}' | python make_gif.py

spec 字段：
  files     图片绝对路径数组（>=2）
  out       输出 gif 路径
  hold      每张停留秒数（0.2~10，默认 1.0）
  trans     过渡秒数（0~2，默认 0.4）；transition=cut 时忽略
  transition 切换方式：cut/fade/fadeblack/fadewhite/wipeleft/wiperight/
             wipeup/wipedown/slideleft/slideright/slideup/slidedown/
             circleopen/circleclose/rectcrop/dissolve/pixelize/...
  width     目标宽（0=跟随第一张）；height 目标高（0=按比例/跟随）
  fps       帧率（1~30，默认 15）
  loop      循环次数 0=无限（默认 0）
  dither    抖动算法（默认 sierra2_4a）
  bg        补边颜色（默认 black）
"""
import os, sys, json, subprocess, argparse

_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)
import paths as _paths

FFMPEG = _paths.ffmpeg()
FFPROBE = _paths.ffprobe()

# 允许的 xfade 切换类型（cut 单独处理，用 concat 拼接）
TRANSITIONS = {
    "cut", "fade", "fadeblack", "fadewhite", "wipeleft", "wiperight",
    "wipeup", "wipedown", "slideleft", "slideright", "slideup", "slidedown",
    "circlecrop", "rectcrop", "distance", "radial", "smoothleft", "smoothright",
    "smoothup", "smoothdown", "circleopen", "circleclose", "vertopen",
    "vertclose", "horzopen", "horzclose", "dissolve", "pixelize",
    "diagtl", "diagtr", "diagbl", "diagbr", "hlslice", "hrslice",
    "vuslice", "vdslice", "squeezeh", "squeezev", "fadegrays",
}


def emit(s):
    print(s, flush=True)


def probe_size(path):
    try:
        r = subprocess.run(
            [FFPROBE, "-v", "error", "-select_streams", "v:0",
             "-show_entries", "stream=width,height", "-of", "csv=p=0", path],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
            timeout=30)
        parts = (r.stdout or "").strip().split(",")
        if len(parts) >= 2:
            return int(float(parts[0])), int(float(parts[1]))
    except Exception:
        pass
    return 0, 0


def even(n):
    n = int(n)
    return n if n % 2 == 0 else n + 1


def build(spec):
    files = [f for f in (spec.get("files") or []) if f]
    if len(files) < 2:
        raise RuntimeError("至少选 2 张图片")
    missing = [os.path.basename(f) for f in files if not os.path.exists(f)]
    if missing:
        raise RuntimeError("图片不存在：" + "、".join(missing))

    hold = max(0.2, min(10.0, float(spec.get("hold") or 1.0)))
    trans = max(0.0, min(2.0, float(spec.get("trans") or 0.4)))
    transition = str(spec.get("transition") or "fade").lower()
    cut = transition in ("cut", "none", "")
    if not cut and transition not in TRANSITIONS:
        raise RuntimeError("未知切换方式：" + transition)
    if not cut and trans <= 0:
        trans = 0.4
    fps = max(1, min(30, int(spec.get("fps") or 15)))
    loop = max(0, min(100, int(spec.get("loop") if spec.get("loop") is not None else 0)))
    dither = str(spec.get("dither") or "sierra2_4a")
    if dither not in ("bayer", "heckbert", "floyd_steinberg", "sierra2",
                      "sierra2_4a", "none"):
        dither = "sierra2_4a"
    bg = str(spec.get("bg") or "black")

    # 画布尺寸：0/0 跟随第一张；只给宽或高按比例；都给则直接用作画布
    iw, ih = probe_size(files[0])
    w = int(spec.get("width") or 0)
    h = int(spec.get("height") or 0)
    if w <= 0 and h <= 0:
        w, h = iw or 640, ih or 640
    elif w > 0 and h <= 0:
        h = round((ih or w) * w / (iw or w))
    elif w <= 0 and h > 0:
        w = round((iw or h) * h / (ih or h))
    W, H = even(max(2, w)), even(max(2, h))

    n = len(files)
    seg = hold + (0.0 if cut else trans)
    total = n * seg - (0.0 if cut else trans * (n - 1))

    cmd = [FFMPEG, "-hide_banner", "-y"]
    for f in files:
        cmd += ["-loop", "1", "-framerate", str(fps), "-t", f"{seg:.3f}", "-i", f]

    lines = []
    for i in range(n):
        lines.append(
            f"[{i}:v]scale={W}:{H}:force_original_aspect_ratio=decrease:flags=lanczos,"
            f"pad={W}:{H}:(ow-iw)/2:(oh-ih)/2:color={bg},"
            f"setsar=1,fps={fps},format=yuv420p,settb=1/{fps}[v{i}]"
        )

    if cut:
        lines.append("".join(f"[v{i}]" for i in range(n)) + f"concat=n={n}:v=1:a=0[cat]")
    else:
        cur = "[v0]"
        acc = seg
        for i in range(1, n):
            offset = acc - trans
            tag = f"[t{i}]" if i < n - 1 else "[cat]"
            lines.append(
                f"{cur}[v{i}]xfade=transition={transition}:duration={trans:.3f}:"
                f"offset={offset:.3f}{tag}"
            )
            cur = tag
            acc += seg - trans

    lines.append("[cat]split[pa][pb]")
    lines.append("[pa]palettegen=stats_mode=full[p]")
    lines.append(f"[pb][p]paletteuse=dither={dither}[gifout]")
    fc = ";".join(lines)

    cmd += ["-filter_complex", fc, "-map", "[gifout]",
            "-loop", str(loop), "-r", str(fps),
            "-progress", "pipe:1", "-nostats", spec["out"]]

    return cmd, total, W, H


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--spec")
    args = ap.parse_args()
    if args.spec:
        spec = json.load(open(args.spec, encoding="utf-8"))
    else:
        spec = json.loads(sys.stdin.read())

    out = spec.get("out")
    if not out:
        raise RuntimeError("缺少输出路径 out")
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)

    cmd, total, W, H = build(spec)
    emit(f"画布 {W}x{H} · {len(spec['files'])} 张 · 每张 {spec.get('hold') or 1.0}s · "
         f"切换 {spec.get('transition') or 'fade'} · 约 {total:.1f}s")
    emit("合成中（切换效果 + 调色板量化）...")

    p = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                         text=True, encoding="utf-8", errors="replace", bufsize=1)
    last_pct = -1
    for line in p.stdout:
        line = line.strip()
        if line.startswith("out_time_ms="):
            try:
                frac = int(line.split("=", 1)[1]) / 1e6 / max(0.001, total)
                frac = min(1.0, max(0.0, frac))
                pct = int(frac * 100)
                if pct // 5 > last_pct // 5:
                    last_pct = pct
                    emit(f"PROGRESS {frac:.3f}")
                    emit(f"进度 {pct}%")
            except (ValueError, ZeroDivisionError):
                pass
    code = p.wait()
    if code != 0 or not os.path.exists(out):
        raise RuntimeError(f"生成失败（退出码 {code}）")
    size = os.path.getsize(out) / 1024
    emit(f"DONE {out}")
    emit(f"完成：{os.path.basename(out)}（{size:.0f} KB）")


if __name__ == "__main__":
    try:
        main()
    except Exception as e:
        emit("ERROR " + str(e))
        sys.exit(1)
