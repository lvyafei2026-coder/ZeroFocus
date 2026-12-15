#!/usr/bin/env python3
"""读取视频元数据（宽高/帧率/时长），输出 JSON 给 oneclick.mjs 用。
用法：python scripts/probe.py "D:\\Videos\\a.mp4"
"""
import json
import sys

import av


def main() -> None:
    path = sys.argv[1]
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
            # 逐帧兜底（少见：容器没写时长）
            duration = 0.0
            for _ in container.decode(video=0):
                duration += 1.0 / fps

    if not duration:
        duration = 0.0
    frames = max(1, round(duration * fps))
    print(
        json.dumps(
            {
                "width": width,
                "height": height,
                "fps": round(fps, 4),
                "duration": round(duration, 3),
                "frames": frames,
            },
            ensure_ascii=False,
        )
    )


if __name__ == "__main__":
    main()
