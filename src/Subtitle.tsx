import React from "react";
import { AbsoluteFill, interpolate, Easing, useCurrentFrame, useVideoConfig } from "remotion";
import { Subtitle } from "./subtitles";

type Props = {
  subtitles: Subtitle[];
  fontSize?: number;
  bottom?: number;          // 距底部像素（基准宽度 720）
  bg?: string;              // 背景色
  color?: string;           // 文字色
  maxWidth?: number;        // 最大宽度，超出换行
  fadeFrames?: number;      // 淡入淡出帧数
};

/** 黑底白字字幕层：从字幕数据按时间显示，带淡入淡出 */
export const SubtitleLayer: React.FC<Props> = ({
  subtitles,
  fontSize = 42,
  bottom,
  bg = "rgba(0,0,0,0.72)",
  color = "#ffffff",
  maxWidth = 1100,
  fadeFrames = 6,
}) => {
  const frame = useCurrentFrame();
  const { height, width } = useVideoConfig();
  // 以 720p 为基准等比放大；取短边，手机竖屏（720x1280）不会把字放到出框
  const k = Math.min(height, width) / 720;
  const bottomInset = bottom === undefined ? height * 0.2 : bottom * k;
  const active = subtitles.find((s) => frame >= s.s && frame <= s.e);
  if (!active) return null;

  // 淡入淡出：进入前 fadeFrames 帧渐显，结束前 fadeFrames 帧渐隐
  const opacity = Math.min(
    interpolate(frame, [active.s, active.s + fadeFrames], [0, 1], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
      easing: Easing.out(Easing.quad),
    }),
    interpolate(frame, [active.e - fadeFrames, active.e], [1, 0], {
      extrapolateLeft: "clamp",
      extrapolateRight: "clamp",
    })
  );

  return (
    <AbsoluteFill style={{ pointerEvents: "none" }}>
      <div
        style={{
          position: "absolute",
          bottom: bottomInset,
          left: 0,
          right: 0,
          display: "flex",
          justifyContent: "center",
          opacity,
        }}
      >
        <span
          style={{
            backgroundColor: bg,
            color,
            fontSize: fontSize * k,
            fontFamily: "'Microsoft YaHei', 'PingFang SC', sans-serif",
            fontWeight: 700,
            lineHeight: 1.35,
            padding: `${12 * k}px ${28 * k}px`,
            borderRadius: 10 * k,
            maxWidth: Math.min(maxWidth * k, width - 32),
            textAlign: "center",
            whiteSpace: "pre-wrap",
            wordBreak: "break-word",
            textShadow: "0 2px 8px rgba(0,0,0,0.9)",
          }}
        >
          {active.t}
        </span>
      </div>
    </AbsoluteFill>
  );
};
