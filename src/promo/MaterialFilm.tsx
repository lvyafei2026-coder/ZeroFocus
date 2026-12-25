import React from "react";
import { AbsoluteFill, Audio, Sequence, useCurrentFrame, useVideoConfig } from "remotion";
import { RebuildShot, type RebuildScene } from "./RebuildFilm";

/* ============================================================
 * 素材成片 · 整片（仅「素材重构」一种成片方式）
 *   - 每个镜头都是一张图的场景图（scene），由 RebuildShot 重新搭建
 *   - 末尾叠加干净的单行字幕与配音音轨（有字幕时舞台底部预留字幕带，不压画面内容）
 * ============================================================ */

export type FilmBeat = {
  start: number;
  end: number;
  text?: string;
};

export type FilmShot = {
  id: string;
  label?: string;
  durationInFrames: number;
  /** 场景图：画面完全由它驱动，不再使用原始位图 */
  scene: RebuildScene;
  beats?: FilmBeat[];
};

export type FilmCue = { start: number; end: number; text: string };

export type MaterialFilmProps = {
  title?: string;
  width?: number;
  height?: number;
  fps?: number;
  shots: FilmShot[];
  background?: string;
  audioSrc?: string | null;
  cues?: FilmCue[];
  captionVariant?: "classic" | "warm" | "top";
  totalFrames?: number;
  accent?: string;
};

const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

/* ------------------------------ 字幕层 ------------------------------ */

const CaptionLayer: React.FC<{
  cues: FilmCue[];
  width: number;
  height: number;
  variant: string;
  accent: string;
  fps: number;
}> = ({ cues, width, height, variant, fps }) => {
  const frame = useCurrentFrame();
  const active = cues.find((cue) => frame >= cue.start && frame < cue.end);
  if (!active) return null;
  const s = Math.min(width, height) / 1080;
  const isTop = variant === "top";
  const isWarm = variant === "warm";
  const local = frame - active.start;
  const fontSize = Math.round((isTop ? 36 : 40) * s);
  const color = isWarm ? "#ffe1a4" : "#ffffff";
  const fade = clamp01(local / Math.max(1, fps * 0.09));
  return (
    <AbsoluteFill
      style={{
        justifyContent: isTop ? "flex-start" : "flex-end",
        alignItems: "center",
        paddingTop: isTop ? Math.round(height * 0.072) : 0,
        paddingBottom: isTop ? 0 : Math.round(height * 0.03),
        pointerEvents: "none",
      }}
    >
      <div
        style={{
          maxWidth: `${Math.round(width * 0.88)}px`,
          padding: `0 ${Math.round(fontSize * 0.4)}px`,
          textAlign: "center",
          fontFamily: FONT,
          fontSize,
          fontWeight: 600,
          lineHeight: 1.35,
          letterSpacing: Math.round(fontSize * 0.02),
          color,
          opacity: fade,
          transform: `translateY(${((1 - fade) * Math.round(3 * s)).toFixed(2)}px)`,
          textShadow: "0 1px 2px rgba(0,0,0,.85), 0 2px 10px rgba(0,0,0,.65)",
          whiteSpace: "nowrap",
          overflow: "hidden",
          textOverflow: "ellipsis",
        }}
      >
        {active.text}
      </div>
    </AbsoluteFill>
  );
};

/* ------------------------------ 整片 ------------------------------ */

export const MaterialFilm: React.FC<MaterialFilmProps> = (props) => {
  const { fps, width, height } = useVideoConfig();
  const background = props.background || "#070f1c";
  const cues = props.cues || [];
  const shots = props.shots || [];
  const accent = props.accent || "#7fe0c3";
  const variant = props.captionVariant || "classic";
  const captionLane: "bottom" | "top" | false = cues.length > 0 ? (variant === "top" ? "top" : "bottom") : false;

  let cursor = 0;
  const timeline = shots.map((shot, index) => {
    const start = cursor;
    cursor += shot.durationInFrames;
    return { shot, index, start };
  });

  return (
    <AbsoluteFill style={{ backgroundColor: background, overflow: "hidden" }}>
      {timeline.map(({ shot, index, start }) => (
        <Sequence key={shot.id} from={start} durationInFrames={shot.durationInFrames} name={shot.label || shot.id}>
          <RebuildShot
            scene={shot.scene}
            durationInFrames={shot.durationInFrames}
            fps={fps}
            width={width}
            height={height}
            label={shot.label}
            index={index}
            total={timeline.length}
            captionLane={captionLane}
            beats={(shot.beats || []).map((b) => ({ start: b.start, end: b.end }))}
          />
        </Sequence>
      ))}
      {cues.length > 0 ? (
        <CaptionLayer
          cues={cues}
          width={width}
          height={height}
          variant={variant}
          accent={accent}
          fps={fps}
        />
      ) : null}
      {props.audioSrc ? <Audio src={props.audioSrc} /> : null}
    </AbsoluteFill>
  );
};

export default MaterialFilm;
