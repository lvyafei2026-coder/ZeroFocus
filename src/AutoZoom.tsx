import React from "react";
import {
  AbsoluteFill,
  Video,
  spring,
  interpolate,
  Easing,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";
import type { Click, OneClickProps } from "./types";
import { SubtitleLayer } from "./Subtitle";

type Props = Partial<OneClickProps> & { videoSrc: string };

type Cam = { s: number; cx: number; cy: number };

const springCfg = { mass: 0.9, damping: 20, stiffness: 90 };

/**
 * 计算某帧的相机状态：把 (cx,cy) 推近到画面中心。
 * 用 spring 在点击之间平滑过渡，实现 Focusee 式「点哪推哪、松手拉远」。
 */
const getCam = (
  frame: number,
  clicks: Click[],
  scale: number,
  zoomIn: number,
  hold: number,
  zoomOut: number,
  width: number,
  height: number,
  fps: number
): Cam => {
  const center: Cam = { s: 1, cx: width / 2, cy: height / 2 };
  if (!clicks.length) return center;

  // 找到当前帧之前最近的一次点击（按帧排序）
  const sorted = [...clicks].sort((a, b) => a.f - b.f);
  let active: Click | null = null;
  for (const c of sorted) {
    if (frame >= c.f) active = c;
    else break;
  }
  if (!active) return center;

  const since = frame - active.f;
  const total = zoomIn + hold + zoomOut;
  if (since > total) return center;

  // 推近阶段
  if (since < zoomIn) {
    const p = spring({ frame: since, fps, config: springCfg });
    return {
      s: interpolate(p, [0, 1], [1, scale]),
      cx: interpolate(p, [0, 1], [width / 2, active.x]),
      cy: interpolate(p, [0, 1], [height / 2, active.y]),
    };
  }
  // 保持阶段
  if (since < zoomIn + hold) {
    return { s: scale, cx: active.x, cy: active.y };
  }
  // 拉远阶段：平滑回到画面中心
  const out = since - zoomIn - hold;
  const p = spring({ frame: out, fps, config: { ...springCfg, damping: 24 } });
  return {
    s: interpolate(p, [0, 1], [scale, 1]),
    cx: interpolate(p, [0, 1], [active.x, width / 2]),
    cy: interpolate(p, [0, 1], [active.y, height / 2]),
  };
};

/** 点击波纹光圈：点击后出现一圈扩散的半透明圆环 */
const Ripple: React.FC<{ frame: number; clickF: number; x: number; y: number; scale: number }> = ({
  frame,
  clickF,
  x,
  y,
  scale,
}) => {
  const t = frame - clickF;
  if (t < 0 || t > 26) return null;
  const p = t / 26;
  const radius = interpolate(p, [0, 1], [10, 60 * scale], { easing: Easing.out(Easing.cubic) });
  const opacity = interpolate(p, [0, 1], [0.85, 0]);
  return (
    <div
      style={{
        position: "absolute",
        left: x - radius,
        top: y - radius,
        width: radius * 2,
        height: radius * 2,
        borderRadius: "50%",
        border: `3px solid rgba(255,255,255,${opacity})`,
        boxShadow: `0 0 18px rgba(255,255,255,${opacity * 0.6})`,
        pointerEvents: "none",
      }}
    />
  );
};

export const AutoZoom: React.FC<Props> = ({
  videoSrc,
  clicks = [],
  scale = 1.75,
  zoomIn = 14,
  hold = 30,
  zoomOut = 20,
  showRipple = true,
  subtitles = [],
  fontSize = 44,
}) => {
  const frame = useCurrentFrame();
  const { width, height, fps } = useVideoConfig();
  // 允许 props 传 "input.mp4" 这类 public 内相对路径
  const src =
    /^(https?:|data:|\/)/.test(videoSrc) ? videoSrc : staticFile(videoSrc);
  const cam = getCam(frame, clicks, scale, zoomIn, hold, zoomOut, width, height, fps);
  const { s, cx, cy } = cam;

  // 把点击点 (cx,cy) 平移到画面中心，再整体放大 s 倍
  const tx = (width / 2 - cx) * s;
  const ty = (height / 2 - cy) * s;

  return (
    <AbsoluteFill style={{ backgroundColor: "#000", overflow: "hidden" }}>
      <div
        style={{
          position: "absolute",
          width,
          height,
          transformOrigin: "center center",
          transform: `translate(${tx}px, ${ty}px) scale(${s})`,
        }}
      >
        {/* 用原生 Video 而不是 OffthreadVideo：后者每帧要起一个 ffmpeg 进程抽帧，
            1080p 长录屏只有 1.3 帧/秒；原生解码能快 5~10 倍 */}
        <Video src={src} style={{ width, height }} muted />
        {showRipple &&
          clicks.map((c, i) => {
            // 光圈跟随相机：把画面坐标映射到当前相机视图
            const px = (c.x - cx) * s + width / 2;
            const py = (c.y - cy) * s + height / 2;
            return <Ripple key={i} frame={frame} clickF={c.f} x={px} y={py} scale={s} />;
          })}
      </div>
      {/* 字幕层固定在画面底部，不随缩放移动 */}
      <SubtitleLayer subtitles={subtitles} fontSize={fontSize} />
    </AbsoluteFill>
  );
};
