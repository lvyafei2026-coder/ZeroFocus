#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把可编辑的 SRT 字幕烧到无字幕底片上，输出成片。支持两个时间段编辑：
  1) 删除无用帧  out/editor_cuts.json     {"cuts":[{"s":起始帧,"e":结束帧}]}
  2) 图片覆盖    out/editor_overlays.json {"items":[{"s":起始帧,"e":结束帧,"img":"文件名"}]}

用法:
  python scripts/burn_subtitles.py <底片.mp4> <字幕.srt> <输出.mp4>
不传参数时：自动取 Videos 目录里最新的 *-底片.mp4 + 同名 *-字幕稿.srt。

样式为无底板的描边字幕（默认圣诞暖金）：底部居中、淡入淡出，可用 SUBTITLE_STYLE 切换字体/配色。
无删除段时音轨 -c copy 无损；有删除段时音轨按同段时间裁剪后 aac 重编码。
音轨替换：环境变量 EDITOR_AUDIO_FILE 指向一段外部音频时，用它替换视频原声，
        按视频时长补齐/裁剪（apad+atrim），有删除段时按同段裁剪。
"""
import os, sys, re, json, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
import paths as _paths
VIDEO_DIR = _paths.video_dir()
FFMPEG = _paths.ffmpeg()
OUT_DIR = os.path.join(ROOT, "out")   # 仅运行中间产物
OUT_ASS = os.path.join(OUT_DIR, "burn.ass")
# 允许调用方通过环境变量指定「本项目」的编辑数据（按项目隔离，统一在 user_data/edits）
CUTS_FILE = os.environ.get("EDITOR_CUTS_FILE") or os.path.join(_paths.edits_dir(), "editor_cuts.json")
OVERLAYS_FILE = os.environ.get("EDITOR_OVERLAYS_FILE") or os.path.join(_paths.edits_dir(), "editor_overlays.json")
AUDIO_FILE = os.environ.get("EDITOR_AUDIO_FILE") or ""   # 外部音轨替换（空=用视频原声）
UPLOAD_DIR = _paths.images_dir()   # 覆盖图片（user_data/images）


# ---------- 时间格式 ----------
def srt_to_sec(t):
    t = t.strip().replace(",", ".")
    h, m, s = t.split(":")
    return int(h) * 3600 + int(m) * 60 + float(s)


def sec_to_ass(t):
    if t < 0: t = 0
    h = int(t // 3600); m = int(t % 3600 // 60); s = t % 60
    return f"{h}:{m:02d}:{int(s):02d}.{int(round((s - int(s)) * 100)):02d}"


def parse_srt(path):
    """返回 [(start秒, end秒, text), ...]"""
    raw = open(path, encoding="utf-8-sig").read().replace("\r", "")
    cues = []
    for b in re.split(r"\n\s*\n", raw.strip()):
        lines = [l for l in b.split("\n") if l.strip() != ""]
        ti = next((i for i, l in enumerate(lines) if "-->" in l), None)
        if ti is None:
            continue
        a, bb = lines[ti].split("-->")
        text = "\\N".join(lines[ti + 1:])
        cues.append((srt_to_sec(a), srt_to_sec(bb), text))
    return cues


NO_LINE_START = "，。、？！：；）》」』”’…—,.;:?!)]}"


def wrap_cjk(text, fs, maxw, spacing=0):
    """按字宽估算折行（libass 对无空格的中文不折行，必须自己断）。

    fs = 字号像素；中文/全角按 1 个字宽，半角按 0.55 估，spacing 为 ASS 字距。
    返回用字面量 \\N 连接的 ASS 文本。
    """
    lines = []
    for seg in text.split("\\N"):          # SRT 里的硬换行先拆开
        cur, w = "", 0.0
        for ch in seg:
            cw = fs * (0.55 if ord(ch) < 0x2E80 else 1.0) + spacing
            if w + cw > maxw and cur:
                # 避免标点出现在行首：把它带回上一行
                if ch in NO_LINE_START and cur:
                    lines.append(cur + ch)
                    cur, w = "", 0.0
                    continue
                lines.append(cur)
                cur, w = "", 0.0
            cur += ch
            w += cw
        lines.append(cur)
    return "\\N".join(lines)


# 字幕底边距占画面高度的比例：视频号底部评论区/互动栏约占 25%~30%，
# 字幕需抬高到评论区上方。可用环境变量 SUBTITLE_MARGIN_V 覆盖（如 0.32）。
try:
    SUBTITLE_MARGIN_V = float(os.environ.get("SUBTITLE_MARGIN_V", "0.30"))
except ValueError:
    SUBTITLE_MARGIN_V = 0.30
SUBTITLE_MARGIN_V = max(0.05, min(0.60, SUBTITLE_MARGIN_V))

# 字幕样式主题：无底板的字体 / 字距 / 描边 / 配色方案
# ASS 颜色格式 &HAABBGGRR，AA 越小越不透明；与 VideoEditor.tsx 的 SUB_STYLES 一一对应
SUBTITLE_STYLES = {
    "classic": {
        "label": "纯净白字",
        "font": "Microsoft YaHei", "bold": -1, "spacing": 0,
        "primary": "&H00FFFFFF", "outline": "&H88000000", "back": "&H50000000",
        "border": 3, "shadow": 1, "blur": "",
        "highlight": "", "highlight_color": "", "bg_color": "&H90000000",
    },
    "christmas": {
        "label": "圣诞暖金",
        "font": "Microsoft YaHei", "bold": -1, "spacing": 1,
        "primary": "&H0098D8FF",          # 暖金 #FFD898
        "outline": "&H0020125A",          # 深红细描边 #5A1220
        "back": "&H48000000",
        "border": 3, "shadow": 1, "blur": r"\blur0.4",
        "highlight": "", "highlight_color": "", "bg_color": "&H90120A28",  # 深酒红半透明 #280A12
    },
    "newyear": {
        "label": "粗黑体高亮",
        "font": "SimHei", "bold": -1, "spacing": 0,
        "primary": "&H00FFFFFF", "outline": "&H00000000", "back": "&H70000000",
        "border": 4, "shadow": 2, "blur": "",
        "highlight": "圣诞|新年|快乐|惊喜|AI|Agent|免费|福利", "highlight_color": "&H008AE0FF",
        "bg_color": "&H90000000",
    },
    "cyber": {
        "label": "细体宽字距",
        "font": "DengXian", "bold": 0, "spacing": 2,
        "primary": "&H00FFF9F2",          # 暖白 #F2F9FF
        "outline": "&H98000000", "back": "&H40000000",
        "border": 2.5, "shadow": 0, "blur": "",
        "highlight": "", "highlight_color": "", "bg_color": "&H90140C04",  # 深蓝黑半透明 #040C14
    },
}
SUBTITLE_STYLE = os.environ.get("SUBTITLE_STYLE", "christmas").strip().lower()
if SUBTITLE_STYLE not in SUBTITLE_STYLES:
    SUBTITLE_STYLE = "christmas"
# 可选半透明圆角底纹：默认关闭（纯描边字幕），设 SUBTITLE_BG=1 开启
SUBTITLE_BG = os.environ.get("SUBTITLE_BG", "0").strip().lower() in ("1", "true", "yes", "on")


def highlight_text(text, style):
    """按主题配置给指定关键词上色（在折行后执行，避免 ASS 标签被计入字宽）"""
    words = [w for w in style.get("highlight", "").split("|") if w]
    color = style.get("highlight_color", "")
    if not words or not color:
        return text
    for w in words:
        if w in text:
            text = text.replace(w, r"{\1c" + color + "}" + w + r"{\1c" + style["primary"] + "}")
    return text


def est_line_width(line, fs, spacing=0):
    """估算单行 ASS 文本宽度，与 wrap_cjk 的字宽口径一致"""
    return sum(fs * (0.55 if ord(ch) < 0x2E80 else 1.0) + spacing for ch in line)


def roundrect_ass(x, y, w, h, r, color):
    """ASS 矢量圆角矩形：以左上角 (x,y) 为锚点，半径 r，填充色 color"""
    r = min(r, w / 2, h / 2)
    k = r * 0.5523
    path = (
        f"m {r:.1f} 0 l {w-r:.1f} 0 "
        f"b {w-r+k:.1f} 0 {w:.1f} {r-k:.1f} {w:.1f} {r:.1f} "
        f"l {w:.1f} {h-r:.1f} "
        f"b {w:.1f} {h-r+k:.1f} {w-r+k:.1f} {h:.1f} {w-r:.1f} {h:.1f} "
        f"l {r:.1f} {h:.1f} "
        f"b {r-k:.1f} {h:.1f} 0 {h-r+k:.1f} 0 {h-r:.1f} "
        f"l 0 {r:.1f} "
        f"b 0 {r-k:.1f} {r-k:.1f} 0 {r:.1f} 0"
    )
    # libass 的 \1c 标签只认 6 位 BGR，透明度需单独用 \1a 设置（否则高 alpha 会解析成白色）
    aa, bgr = color[2:4], color[4:10]
    return (r"{\an7\pos(" + f"{x:.1f},{y:.1f}" + r")\p1\1c&H" + bgr + r"&\1a&H" + aa + r"&}"
            + path + r"{\p0}")


def make_ass(cues, W=1920, H=1080, style_key=None, bg=None):
    """按视频实际分辨率生成 ASS：脚本坐标系=像素，字号/边距按画面尺寸缩放。

    以前 PlayRes 固定 1920x1080，手机竖屏（720x1280）素材上字会被 libass 放大到出框，
    而且 WrapStyle=2 不自动折行，长句直接在左右被切掉。
    bg=True 时在文字下方叠一层贴合字幕块的半透明圆角底纹。
    """
    style = SUBTITLE_STYLES.get(style_key or SUBTITLE_STYLE, SUBTITLE_STYLES["christmas"])
    use_bg = SUBTITLE_BG if bg is None else bool(bg)
    # 字号：横屏按高度换算（1080 -> 66，与原效果一致）；竖屏受宽度约束为画面宽的 5.8%，
    # 配合左右各约 1 个字的安全边，每行可容纳约 15 个汉字，避免折行过碎
    fs = int(round(min(H * 66 / 1080, W * 0.058)))
    ml = mr = max(12, int(round(W * 120 / 1920)))       # 左右安全边（1920 -> 120，竖屏 720 -> 45 ≈ 1 字宽）
    mv = max(20, int(round(H * SUBTITLE_MARGIN_V)))     # 底边距：默认画面高度的 30%，避开视频号评论区
    maxw = max(fs * 4, W - ml - mr)                      # 单行可用宽度
    spacing = style.get("spacing", 0)
    box_style = "Style: Box,Arial,20,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1\n" if use_bg else ""
    head = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,{style['font']},{fs},{style['primary']},&H000000FF,{style['outline']},{style['back']},{style['bold']},0,0,0,100,100,{spacing},0,1,{style['border']},{style['shadow']},2,{ml},{mr},{mv},1
{box_style}
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    pad_x, pad_y, line_h, radius = fs * 0.45, fs * 0.14, fs * 1.22, fs * 0.26
    body_lines = []
    for a, b, text in cues:
        t, e = sec_to_ass(a), sec_to_ass(b)
        wrapped = wrap_cjk(text, fs, maxw, spacing)
        tag = r"{\fad(200,200)" + style.get("blur", "") + "}"
        layer = 0
        if use_bg:
            lines = wrapped.split("\\N")
            box_w = min(W - 2 * ml, max(est_line_width(l, fs, spacing) for l in lines) + 2 * pad_x)
            box_h = len(lines) * line_h + 2 * pad_y
            x0 = (W - box_w) / 2
            y0 = H - mv - box_h
            body_lines.append(
                f"Dialogue: 0,{t},{e},Box,,0,0,0,,{{\\fad(200,200)}}"
                + roundrect_ass(x0, y0, box_w, box_h, radius, style.get("bg_color", "&H90000000")) + "\n"
            )
            # 文字与底纹用同一中心点，避免 ASS 底部对齐的字形行框导致上方留白偏大
            cy = y0 + box_h / 2
            tag = r"{\fad(200,200)" + style.get("blur", "") + r"\an5\pos(" + f"{W/2:.1f},{cy:.1f}" + ")}"
            layer = 1
        body_lines.append(
            f"Dialogue: {layer},{t},{e},Default,,0,0,0,,{tag}"
            f"{highlight_text(wrapped, style)}\n"
        )
    os.makedirs(os.path.dirname(OUT_ASS), exist_ok=True)
    open(OUT_ASS, "w", encoding="utf-8").write(head + "".join(body_lines))


# ---------- 帧映射（删除段核心）----------
def normalize_cuts(cuts, total):
    cs = []
    for c in cuts:
        try:
            s = max(0, int(round(float(c["s"]))))
            e = min(total - 1, int(round(float(c["e"]))))
        except Exception:
            continue
        if s <= e:
            cs.append((s, e))
    cs.sort()
    merged = []
    for s, e in cs:
        if merged and s <= merged[-1][1] + 1:
            merged[-1] = (merged[-1][0], max(merged[-1][1], e))
        else:
            merged.append((s, e))
    return merged


def build_frame_map(total, cuts):
    """map[f] = 删除映射后的新帧号；-1 表示该帧被删除"""
    m = []
    shift = 0
    ci = 0
    for f in range(total):
        while ci < len(cuts) and cuts[ci][1] < f:
            shift += cuts[ci][1] - cuts[ci][0] + 1
            ci += 1
        if ci < len(cuts) and cuts[ci][0] <= f <= cuts[ci][1]:
            m.append(-1)
        else:
            m.append(f - shift)
    return m


def keep_ranges(total, cuts):
    """视频/音频保留段 [(start帧, end帧排他)]"""
    ranges = []
    prev = 0
    for s, e in cuts:
        if s > prev:
            ranges.append((prev, s))
        prev = e + 1
    if prev < total:
        ranges.append((prev, total))
    return ranges


def remap_interval(fmap, sf, ef):
    """[sf, ef] 含端点 -> 新时间轴上若干连续段 [(start, end排他)]"""
    total = len(fmap)
    sf = max(0, sf); ef = min(total - 1, ef)
    segs = []
    cur = []
    for f in range(sf, ef + 1):
        nf = fmap[f]
        if nf >= 0:
            cur.append(nf)
        elif cur:
            segs.append(cur); cur = []
    if cur:
        segs.append(cur)
    out = []
    for seg in segs:
        st = pv = seg[0]
        for nf in seg[1:]:
            if nf == pv + 1:
                pv = nf
            else:
                out.append((st, pv + 1)); st = pv = nf
        out.append((st, pv + 1))
    return out


def load_json(path, key, default):
    try:
        d = json.load(open(path, encoding="utf-8"))
        return d.get(key, default) or default
    except Exception:
        return default


# ---------- 探测 ----------
def probe(video):
    r = subprocess.run(
        [sys.executable, os.path.join(ROOT, "scripts", "probe.py"), video],
        capture_output=True, text=True, encoding="utf-8", cwd=ROOT,
    )
    if r.returncode != 0:
        raise RuntimeError("探测失败: " + (r.stderr or r.stdout))
    d = json.loads(r.stdout.strip())
    return {
        "width": int(d["width"]), "height": int(d["height"]),
        "fps": float(d["fps"]), "frames": int(d["frames"]),
    }


def latest(pred):
    fs = [os.path.join(VIDEO_DIR, f) for f in os.listdir(VIDEO_DIR) if pred(f)]
    return max(fs, key=lambda p: os.path.getmtime(p)) if fs else None


# ---------- 主流程 ----------
def main():
    if len(sys.argv) >= 4:
        base, srt, out = sys.argv[1], sys.argv[2], sys.argv[3]
    else:
        base = latest(lambda f: f.endswith("-底片.mp4"))
        srt = latest(lambda f: f.endswith("-字幕稿.srt")) or latest(lambda f: f.endswith(".srt"))
        out = None
        if not base or not srt:
            print("找不到底片或字幕稿")
            sys.exit(1)
        stem = os.path.basename(base)[:-len("-底片.mp4")]
        out = os.path.join(VIDEO_DIR, stem + "-成片.mp4")

    info = probe(base)
    fps = info["fps"]; total = info["frames"]; W = info["width"]; H = info["height"]
    print(f"底片 {W}x{H} {fps}fps {total}帧")

    # 删除段（帧域，含端点）
    raw_cuts = load_json(CUTS_FILE, "cuts", [])
    cuts = normalize_cuts(raw_cuts, total)
    fmap = build_frame_map(total, cuts) if cuts else None
    print(f"删除段 {len(cuts)} 处" + (f"（删 {sum(e-s+1 for s,e in cuts)} 帧）" if cuts else ""))

    # 字幕：秒 -> 帧 -> 映射 -> 秒；落在删除段的丢弃，跨段的拆开
    cues = parse_srt(srt)
    out_cues = []
    for s, e, text in cues:
        sf = round(s * fps); ef = max(sf, round(e * fps) - 1)
        if fmap:
            segs = remap_interval(fmap, sf, ef)
            for a, b in segs:
                out_cues.append((a / fps, b / fps, text))
        else:
            out_cues.append((s, e, text))
    print(f"字幕 {len(cues)} 条 -> 映射后 {len(out_cues)} 条")
    if not out_cues:
        print("警告：字幕为空")
    make_ass(out_cues, W, H)

    # 图片覆盖项
    raw_ov = load_json(OVERLAYS_FILE, "items", [])
    overlays = []
    for it in raw_ov:
        img = it.get("img", "")
        path = os.path.join(UPLOAD_DIR, os.path.basename(img))
        if not os.path.exists(path):
            print(f"  [跳过覆盖] 图片不存在: {path}")
            continue
        sf = int(round(float(it.get("s", 0)))); ef = int(round(float(it.get("e", sf))))
        if fmap:
            segs = remap_interval(fmap, sf, ef)
        else:
            segs = [(sf, ef + 1)] if ef >= sf else []
        ranges = [(a / fps, b / fps) for a, b in segs]
        if ranges:
            overlays.append({"path": path, "ranges": ranges})
    print(f"图片覆盖 {len(overlays)} 项")

    # ---------- 构建 filter_complex ----------
    parts = []
    vdur = total / fps
    use_audio = bool(AUDIO_FILE) and os.path.exists(AUDIO_FILE)
    audio_idx = 1 + 2 * len(overlays)  # 音频输入排在底片(0)/图片/白底之后
    if use_audio:
        print(f"音轨替换：{os.path.basename(AUDIO_FILE)}")
    if cuts:
        keep = keep_ranges(total, cuts)
        for i, (a, b) in enumerate(keep):
            parts.append(f"[0:v]trim=start_frame={a}:end_frame={b},setpts=PTS-STARTPTS[vseg{i}]")
        parts.append("".join(f"[vseg{i}]" for i in range(len(keep))) +
                     f"concat=n={len(keep)}:v=1:a=0[vcat]")
        vcur = "[vcat]"
        # 音频按同段时间裁剪；外部音轨短时用 apad 补静音，避免后段无声
        for i, (a, b) in enumerate(keep):
            asrc = f"[{audio_idx}:a:0]" if use_audio else "[0:a]"
            pad = "apad," if use_audio else ""
            parts.append(f"{asrc}{pad}atrim=start={a/fps:.6f}:end={b/fps:.6f},"
                         f"asetpts=PTS-STARTPTS[aseg{i}]")
        parts.append("".join(f"[aseg{i}]" for i in range(len(keep))) +
                     f"concat=n={len(keep)}:v=0:a=1[acat]")
        audio_map = ["-map", "[acat]", "-c:a", "aac", "-b:a", "160k"]
    else:
        vcur = "[0:v]"
        if use_audio:
            # 外部音轨对齐到视频时长：短则补静音，长则裁掉
            parts.append(f"[{audio_idx}:a:0]apad,atrim=0:{vdur:.6f},"
                         f"asetpts=PTS-STARTPTS[aext]")
            audio_map = ["-map", "[aext]", "-c:a", "aac", "-b:a", "160k"]
        else:
            audio_map = ["-map", "0:a:0", "-c:a", "copy"]

    # 覆盖图片：灰色半透明遮罩承托、等比缩放到画面内（不放大）、居中
    # 做法：为每项生成一条等长灰色背景流并降到 20% 不透明度（alpha=0.20），
    #       把图片按「装得下」缩放后叠在正中（图片本身保持清晰不透明），
    #       再按时间段整体盖到主画面上——底下的视频信息可透过灰色遮罩看到。
    # -loop 1 图片与 lavfi color 都是无限流，必须 -t / d 限时，否则 ffmpeg 不结束。
    cmd = [FFMPEG, "-y", "-i", base]
    # 图片输入（下面再按画布缩放，不放大）
    # 静态图用 -loop 1 变成无限流；gif 是动图，只播一次不循环
    # （-stream_loop -1 会无限重复，用户要的是「播完就回原片」；gif 默认就是播一遍）。
    for ov in overlays:
        if ov["path"].lower().endswith(".gif"):
            cmd += ["-i", ov["path"]]
        else:
            cmd += ["-loop", "1", "-framerate", f"{fps:.6f}",
                    "-t", f"{total/fps:.3f}", "-i", ov["path"]]
    # 每项独立灰色底输入 lavfi color
    white_base = 1 + len(overlays)
    for ov in overlays:
        cmd += ["-f", "lavfi", "-i",
                f"color=c=gray:s={W}x{H}:r={fps:.6f}:d={total/fps:.3f}"]
    # 外部替换音轨：排在最后，索引正好是 audio_idx
    if use_audio:
        cmd += ["-i", AUDIO_FILE]
    for idx, ov in enumerate(overlays):
        imgin = 1 + idx             # 图片流索引
        whitein = white_base + idx  # 白底流索引
        enables = "+".join(f"between(t\\,{s:.3f}\\,{e:.3f})" for s, e in ov["ranges"])
        fit = f"[fit{idx}]"
        scale_chain = (f"scale=w='min(iw,{W})':h='min(ih,{H})':"
                       f"force_original_aspect_ratio=decrease,format=rgba")
        # 等比缩放到画布内（不放大），保持原比例
        if ov["path"].lower().endswith(".gif"):
            # gif 只播一次不循环：把它的时间轴平移到覆盖起点，播完自然结束
            start = ov["ranges"][0][0] if ov["ranges"] else 0.0
            parts.append(f"[{imgin}:v]{scale_chain},setpts=PTS-STARTPTS+{start:.3f}/TB{fit}")
        else:
            parts.append(f"[{imgin}:v]{scale_chain}{fit}")
        # 灰底先降到 20% 不透明度（能看到底下视频），图片叠在上面保持清晰
        bgdim = f"[bgd{idx}]"
        parts.append(f"[{whitein}:v]format=rgba,colorchannelmixer=aa=0.20{bgdim}")
        whitepic = f"[wp{idx}]"
        parts.append(f"{bgdim}{fit}overlay=(W-w)/2:(H-h)/2{whitepic}")
        outlab = f"[vov{idx}]"
        parts.append(f"{vcur}{whitepic}overlay=0:0:enable='{enables}'{outlab}")
        vcur = outlab

    # 字幕烧在最上层
    rel_ass = os.path.relpath(OUT_ASS, ROOT).replace("\\", "/")
    parts.append(f"{vcur}ass={rel_ass}[vout]")
    fc = ";".join(parts)

    cmd += ["-filter_complex", fc, "-map", "[vout]"] + audio_map + [
        "-c:v", "libx264", "-crf", "18", "-preset", "veryfast",
        "-shortest", "-movflags", "+faststart", "-loglevel", "error",
        "-nostats", "-progress", "pipe:1", out,
    ]
    dur_sec = max(0.1, total / fps)
    print("合成中（删帧/覆盖/字幕一次性完成）...")
    # 逐行读 -progress 输出，每前进 3% 打一行，页面才不会像卡住
    p = subprocess.Popen(cmd, cwd=ROOT, stdout=subprocess.PIPE,
                         stderr=subprocess.STDOUT, text=True,
                         encoding="utf-8", errors="replace")
    last = -1
    for line in p.stdout:
        line = line.strip()
        if line.startswith("out_time_us=") or line.startswith("out_time_ms="):
            try:
                # out_time_ms 实际也是微秒（ffmpeg 历史遗留），两者都按微秒算
                us = int(line.split("=", 1)[1])
            except ValueError:
                continue
            pct = int(min(99, max(0, us / 1e6 / dur_sec * 100)))
            if pct >= last + 3:
                last = pct
                print(f"进度 {pct}%")
        elif line and not line.startswith(("frame=", "fps=", "bitrate=", "total_size=",
                                           "out_time=", "dup_frames=", "drop_frames=",
                                           "speed=", "progress=", "stream_0_0_q=")):
            print(line)
    p.wait()
    r = p
    if r.returncode != 0 or not os.path.exists(out):
        print("合成失败，检查滤镜/文件")
        sys.exit(1)
    size = os.path.getsize(out) / 1024 / 1024
    print(f"\n完成：{out}\n{size:.1f} MB")


if __name__ == "__main__":
    main()
