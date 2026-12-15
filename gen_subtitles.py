#!/usr/bin/env python3
"""
离线字幕生成器：faster-whisper 识别录屏人声，输出每行不超过 max_chars 的短句字幕。

用法：
  python gen_subtitles.py "D:\\Videos\\a.mp4" [--out out/subtitles.json] [--max-chars 18]

输出（秒为单位，oneclick.mjs 会再换成帧）：
  [{"start": 0.0, "end": 2.4, "text": "大家好"}, ...]

模型缓存在 user_data/cache/hf，首次运行下载 small 模型（约 500MB）。
下载源自动探测：官方 huggingface.co 优先，失败自动切镜像；缓存完整则纯离线。
可用 config.json 的 hfEndpoint 指定首选源；也可先运行 python gen_subtitles.py --prepare 预下载。
"""
import argparse
import json
import os
import re
import sys
import urllib.request

_ROOT = os.path.dirname(os.path.abspath(__file__))
if _ROOT not in sys.path:
    sys.path.insert(0, _ROOT)
import paths as _paths

os.environ.setdefault("HF_HOME", _paths.hf_cache())
# 端点由下面的探测决定，忽略外部（尤其 server.py 旧版）写死的镜像值
os.environ.pop("HF_ENDPOINT", None)

HF_REPO = "Systran/faster-whisper-small"


def candidate_endpoints():
    """候选下载源：config 指定的优先，然后官方，最后国内镜像。"""
    cfg = str(_paths.CFG.get("hfEndpoint") or "").strip().rstrip("/")
    eps = []
    if cfg and cfg.lower() not in ("auto", "none"):
        eps.append(cfg)
    eps += ["https://huggingface.co", "https://hf-mirror.com"]
    seen, out = set(), []
    for e in eps:
        if e and e not in seen:
            seen.add(e)
            out.append(e)
    return out


def cache_complete():
    """本地缓存是否已有完整模型（有则无需任何联网检查）。"""
    repo_dir = "models--Systran--faster-whisper-small"
    # HF_HOME 下 hub 默认多一层 hub/，同时兼容旧版无 hub 的布局
    candidates = [
        os.path.join(_paths.hf_cache(), "hub", repo_dir, "snapshots"),
        os.path.join(_paths.hf_cache(), repo_dir, "snapshots"),
    ]
    for snaps in candidates:
        if not os.path.isdir(snaps):
            continue
        for name in os.listdir(snaps):
            d = os.path.join(snaps, name)
            if not os.path.isdir(d):
                continue
            try:
                files = os.listdir(d)
                has_vocab = any(f.startswith("vocabulary.") for f in files)
                core = all(
                    os.path.isfile(os.path.join(d, f)) and os.path.getsize(os.path.join(d, f)) > 0
                    for f in ("config.json", "model.bin", "tokenizer.json")
                )
                if has_vocab and core and os.path.getsize(os.path.join(d, "model.bin")) > 100 * 1024 * 1024:
                    return True
            except OSError:
                continue
    return False


def pick_endpoint():
    """探测候选源，返回第一个可用的；全不通则返回第一个让下载给出真实错误。"""
    eps = candidate_endpoints()
    for ep in eps:
        url = ep + "/api/models/" + HF_REPO + "/revision/main"
        try:
            with urllib.request.urlopen(url, timeout=8) as r:
                if r.status == 200:
                    return ep
        except Exception:
            continue
    return eps[0]

# 兼容补丁：新版 av(19.x) 的 open() 移除了 metadata_errors 参数，
# 但 faster-whisper 1.2.1 的 decode_audio 仍会传它，导致
#   TypeError: open() got an unexpected keyword argument 'metadata_errors'
# 这里在调用前把该参数剥掉（旧参数只影响元数据解析报错容忍度，不影响解码）。
try:
    import av as _av
    _orig_av_open = _av.open

    def _av_open_compat(*a, **kw):
        kw.pop("metadata_errors", None)
        return _orig_av_open(*a, **kw)

    _av.open = _av_open_compat
except ImportError:
    pass

from faster_whisper import WhisperModel
import huggingface_hub.constants as _hub_const

MODEL_SIZE = "small"


def load_model(size):
    """加载模型：缓存完整则纯离线；否则探测源，失败逐个换源重试。"""
    if cache_complete():
        os.environ["HF_HUB_OFFLINE"] = "1"
        print(f"[字幕] 缓存完整，离线加载模型 {size} ...", flush=True)
        try:
            return WhisperModel(size, device="cpu", compute_type="int8")
        finally:
            os.environ.pop("HF_HUB_OFFLINE", None)

    os.environ.pop("HF_HUB_OFFLINE", None)
    chosen = pick_endpoint()
    eps = [chosen] + [e for e in candidate_endpoints() if e != chosen]
    last = None
    for ep in eps:
        try:
            # huggingface_hub 在 import 时固化了端点，运行时需同步改常量与模板
            _hub_const.ENDPOINT = ep
            _hub_const.HUGGINGFACE_CO_URL_TEMPLATE = ep + "/{repo_id}/resolve/{revision}/{filename}"
            os.environ["HF_ENDPOINT"] = ep
            print(f"[字幕] 从 {ep} 加载模型 {size} ...", flush=True)
            return WhisperModel(size, device="cpu", compute_type="int8")
        except Exception as e:  # noqa: BLE001
            last = e
            print(f"[字幕] 源 {ep} 加载失败：{type(e).__name__}，尝试下一个源", flush=True)
    raise last
# 句末标点：这些字符结尾的句子不再和下一句合并
SENT_END = "。！？.!?"
# 任意停顿标点
SPLIT_RE = re.compile(r"(?<=[，。！？；：、,.!?;:])")


def to_cues(text: str, start: float, end: float, max_chars: int):
    """把一段识别结果切成短句，并按字数比例分配时间。"""
    text = text.strip()
    if not text:
        return []

    # 1. 先按标点切成小句
    clauses = [
        c.strip()
        for c in SPLIT_RE.split(text)
        if c.strip() and c.strip() not in "，。！？；：、,.!?;:"
    ]

    # 2. 超长小句硬切
    pieces = []
    for c in clauses:
        while len(c) > max_chars:
            cut = c.rfind(" ", 0, max_chars)
            if cut < max_chars * 0.6:
                cut = max_chars
            pieces.append(c[:cut].strip())
            c = c[cut:].strip()
        if c:
            pieces.append(c)

    # 3. 相邻短句合并（不跨句末标点）
    merged = []
    for p in pieces:
        if (
            merged
            and len(merged[-1]) + len(p) <= max_chars
            and not merged[-1].endswith(tuple(SENT_END))
        ):
            merged[-1] += p
        else:
            merged.append(p)

    # 4. 按字数比例分配时间
    total = sum(len(m) for m in merged) or 1
    span = max(end - start, 0.4)
    cues = []
    t = start
    for m in merged:
        d = span * len(m) / total
        cues.append({"start": round(t, 2), "end": round(t + d, 2), "text": m})
        t += d
    return cues


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("video", nargs="?", default="")
    ap.add_argument("--out", default="out/subtitles.json")
    ap.add_argument("--max-chars", type=int, default=18)
    ap.add_argument("--model", default=MODEL_SIZE)
    ap.add_argument("--prepare", action="store_true", help="仅预下载模型到缓存，不做识别")
    args = ap.parse_args()

    if args.prepare:
        if cache_complete():
            print("[字幕] 模型已缓存，无需下载", flush=True)
            return
        m = load_model(args.model)  # noqa: F841  触发下载
        print("[字幕] 模型已下载到缓存，之后识别无需联网", flush=True)
        return

    if not args.video:
        ap.error("缺少视频文件（或用 --prepare 仅下载模型）")

    model = load_model(args.model)
    print("[字幕] 识别音频中（CPU 上约为视频时长的 0.3~1 倍）...", flush=True)

    segments, info = model.transcribe(
        args.video,
        language="zh",
        beam_size=5,
        vad_filter=True,
        vad_parameters=dict(min_silence_duration_ms=300),
        initial_prompt="以下是普通话课程讲解，包含技术术语。",
    )

    cues = []
    for seg in segments:
        cues.extend(to_cues(seg.text, seg.start, seg.end, args.max_chars))

    os.makedirs(os.path.dirname(os.path.abspath(args.out)) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(cues, f, ensure_ascii=False, indent=2)

    print(f"[字幕] {len(cues)} 条 -> {args.out}", flush=True)
    for c in cues[:8]:
        print(f"   {c['start']:6.2f}-{c['end']:6.2f}  {c['text']}", flush=True)
    if len(cues) > 8:
        print(f"   ... 共 {len(cues)} 条", flush=True)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        print(f"[字幕] 失败：{e}", file=sys.stderr, flush=True)
        sys.exit(1)
