#!/usr/bin/env python3
"""读取视频元数据（宽高/帧率/时长），输出 JSON 给 oneclick.mjs 用。
用法：python scripts/probe.py "D:\\Videos\\a.mp4"
"""
import json
import math
import os
import subprocess
import sys

try:
    import av
except ImportError:
    av = None


ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)
import paths


def probe_with_ffprobe(path: str) -> dict:
    command = [
        paths.ffprobe(), "-v", "error", "-select_streams", "v:0",
        "-show_entries",
        "stream=width,height,avg_frame_rate,r_frame_rate,duration,nb_frames:"
        "format=duration",
        "-of", "json", path,
    ]
    result = subprocess.run(
        command, capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    if result.returncode:
        raise RuntimeError(result.stderr.strip() or "ffprobe 读取视频信息失败")
    data = json.loads(result.stdout)
    stream = (data.get("streams") or [{}])[0]
    rate = stream.get("avg_frame_rate") or stream.get("r_frame_rate") or "30/1"
    try:
        numerator, denominator = map(float, rate.split("/", 1))
        fps = numerator / denominator if denominator else 30.0
    except (ValueError, ZeroDivisionError):
        fps = 30.0
    if not math.isfinite(fps) or fps <= 0:
        fps = 30.0
    duration = data.get("format", {}).get("duration") or stream.get("duration") or 0
    try:
        duration = float(duration)
    except (TypeError, ValueError):
        duration = 0.0
    try:
        frames = int(stream.get("nb_frames") or 0)
    except (TypeError, ValueError):
        frames = 0
    if not frames and duration > 0:
        frames = round(duration * fps)
    if not frames:
        counted = subprocess.run(
            command[:1] + ["-count_frames"] + command[1:],
            capture_output=True, text=True, encoding="utf-8", errors="replace",
        )
        if counted.returncode:
            raise RuntimeError(counted.stderr.strip() or "ffprobe 无法计算视频帧数")
        count_stream = (json.loads(counted.stdout).get("streams") or [{}])[0]
        try:
            frames = int(count_stream.get("nb_read_frames") or 0)
        except (TypeError, ValueError):
            frames = 0
    if frames < 1:
        raise RuntimeError("视频没有可读取的画面帧")
    return {
        "width": int(stream["width"]),
        "height": int(stream["height"]),
        "fps": round(fps, 4),
        "duration": round(duration or frames / fps, 3),
        "frames": frames,
    }


def main() -> None:
    path = sys.argv[1]
    if av is not None:
        try:
            with av.open(path) as container:
                vs = container.streams.video[0]
                width = vs.codec_context.width
                height = vs.codec_context.height
                fps = float(vs.average_rate) if vs.average_rate else 30.0
                duration = None
                if container.duration:
                    duration = container.duration / av.time_base
                elif vs.duration and vs.time_base:
                    duration = float(vs.duration * vs.time_base)
                else:
                    duration = 0.0
                    for _ in container.decode(video=0):
                        duration += 1.0 / fps
            frames = max(1, round((duration or 0) * fps))
            result = {
                "width": width,
                "height": height,
                "fps": round(fps, 4),
                "duration": round(duration or 0, 3),
                "frames": frames,
            }
        except Exception:
            result = probe_with_ffprobe(path)
    else:
        result = probe_with_ffprobe(path)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
