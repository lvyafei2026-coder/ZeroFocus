import React from "react";
import {
  AbsoluteFill,
  OffthreadVideo,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

const WIDTH = 720;
const HEIGHT = 1280;
const FPS = 30;
const CARD_FRAMES = 120;
const OUTRO_FRAMES = 75;

type Chapter = {
  title: string;
  subtitle: string;
  video: string;
  frames: number;
  steps: [string, string, string];
  result: string;
  color: string;
};

const chapters: Chapter[] = [
  {
    title: "启动与自动字幕",
    subtitle: "从打开工作台，到生成可编辑字幕",
    video: "user_data/videos/1.启动+自动识别字幕.mp4",
    frames: 769,
    steps: [
      "启动操作台，选择要处理的视频",
      "点击自动识别字幕，等待识别完成",
      "校对字幕文字和时间，再快速出片",
    ],
    result: "字幕逐条可编辑，确认后快速生成成片",
    color: "#22d3ee",
  },
  {
    title: "录音并替换原声",
    subtitle: "录一段清晰旁白，直接用于成片",
    video: "user_data/videos/2.录音功能.mp4",
    frames: 700,
    steps: [
      "打开录音页，允许使用麦克风",
      "点击录音，完成后停止并保存",
      "回到编辑台，选择刚录好的音频",
    ],
    result: "录音可替换原声，也可作为字幕识别音源",
    color: "#ec4899",
  },
  {
    title: "多段视频拼接",
    subtitle: "选素材、排顺序、设置转场",
    video: "user_data/videos/3.视频拼接.mp4",
    frames: 1302,
    steps: [
      "在素材库勾选要拼接的视频",
      "调整片段顺序，选择转场与画布",
      "确认音量和封面，开始拼接导出",
    ],
    result: "多段素材合为一条完整视频",
    color: "#f59e0b",
  },
  {
    title: "生成 GIF 动图",
    subtitle: "多张图片变成可预览、可下载的动图",
    video: "user_data/videos/4.gif生成.mp4",
    frames: 517,
    steps: [
      "添加多张图片，并按播放顺序排列",
      "设置停留时长、转场和循环",
      "点击生成，检查预览后下载 GIF",
    ],
    result: "生成流畅动图，可直接下载使用",
    color: "#a78bfa",
  },
  {
    title: "时间轴精修画面",
    subtitle: "让重点更突出，节奏更紧凑",
    video: "user_data/videos/5.时间抽操作.mp4",
    frames: 2147,
    steps: [
      "点击画面打点，设置自动推近运镜",
      "框选时间轴片段，删除多余停顿",
      "添加图片或 GIF 覆盖并预览效果",
    ],
    result: "重点放大、片段精简，覆盖效果即时可见",
    color: "#10b981",
  },
];

export const MOBILE_TUTORIAL_DURATION =
  chapters.reduce((total, chapter) => total + CARD_FRAMES + chapter.frames, 0) +
  OUTRO_FRAMES;

const ChapterCard: React.FC<{
  chapter: Chapter;
  index: number;
}> = ({ chapter, index }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 18, stiffness: 100 },
  });

  return (
    <AbsoluteFill
      style={{
        padding: "58px 46px",
        justifyContent: "center",
        background:
          "radial-gradient(ellipse at 12% 9%, #312e8170, transparent 46%), radial-gradient(ellipse at 88% 90%, #0e749070, transparent 48%), #070b18",
        color: "#f8fafc",
        fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
        overflow: "hidden",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: 0,
          opacity: 0.25,
          backgroundImage:
            "linear-gradient(rgba(255,255,255,.035) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.035) 1px, transparent 1px)",
          backgroundSize: "52px 52px",
          maskImage: "linear-gradient(transparent, black 18%, black 82%, transparent)",
        }}
      />
      <div style={{ position: "relative", opacity: enter }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 14,
            color: "#cbd5e1",
            fontSize: 24,
            letterSpacing: 2,
          }}
        >
          <div
            style={{
              width: 42,
              height: 42,
              borderRadius: 13,
              background: "linear-gradient(135deg, #6366f1, #22d3ee)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: "white",
              fontSize: 24,
              fontWeight: 800,
            }}
          >
            Z
          </div>
          ZEROFOCUS · 零镜
        </div>

        <div
          style={{
            marginTop: 86,
            display: "inline-flex",
            alignItems: "center",
            gap: 14,
            color: chapter.color,
            fontSize: 25,
            fontWeight: 800,
            letterSpacing: 3,
          }}
        >
          <span
            style={{
              padding: "9px 17px",
              border: `1px solid ${chapter.color}88`,
              borderRadius: 999,
              background: `${chapter.color}18`,
            }}
          >
            {String(index + 1).padStart(2, "0")} / 05
          </span>
          本章操作步骤
        </div>

        <h1
          style={{
            fontSize: 57,
            lineHeight: 1.18,
            margin: "26px 0 0",
            letterSpacing: 1,
            fontWeight: 800,
          }}
        >
          {chapter.title}
        </h1>
        <div
          style={{
            marginTop: 15,
            color: "#aab6cb",
            fontSize: 28,
            lineHeight: 1.4,
          }}
        >
          {chapter.subtitle}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 18, marginTop: 48 }}>
          {chapter.steps.map((step, stepIndex) => {
            const reveal = spring({
              frame: Math.max(0, frame - 14 - stepIndex * 8),
              fps,
              config: { damping: 18, stiffness: 110 },
            });
            return (
              <div
                key={step}
                style={{
                  minHeight: 100,
                  boxSizing: "border-box",
                  padding: "22px 23px",
                  display: "flex",
                  alignItems: "center",
                  gap: 19,
                  borderRadius: 20,
                  background: "rgba(255,255,255,.065)",
                  border: "1px solid rgba(255,255,255,.12)",
                  opacity: reveal,
                  transform: `translateY(${(1 - reveal) * 20}px)`,
                }}
              >
                <span
                  style={{
                    width: 42,
                    height: 42,
                    flex: "0 0 42px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: 13,
                    background: `${chapter.color}24`,
                    color: chapter.color,
                    fontSize: 23,
                    fontWeight: 800,
                  }}
                >
                  {stepIndex + 1}
                </span>
                <span style={{ fontSize: 29, lineHeight: 1.35, color: "#e5eaf2" }}>
                  {step}
                </span>
              </div>
            );
          })}
        </div>

        <div
          style={{
            marginTop: 35,
            padding: "23px 24px",
            borderRadius: 18,
            background: `linear-gradient(100deg, ${chapter.color}22, rgba(255,255,255,.045))`,
            border: `1px solid ${chapter.color}55`,
          }}
        >
          <div
            style={{
              fontSize: 21,
              fontWeight: 800,
              color: chapter.color,
              letterSpacing: 2,
            }}
          >
            最终效果
          </div>
          <div style={{ marginTop: 10, fontSize: 28, lineHeight: 1.35 }}>
            {chapter.result}
          </div>
        </div>

        <div
          style={{
            marginTop: 37,
            color: "#64748b",
            fontSize: 20,
            letterSpacing: 1,
          }}
        >
          接下来观看真实操作录屏
        </div>
      </div>
    </AbsoluteFill>
  );
};

const VideoChapter: React.FC<{
  chapter: Chapter;
  index: number;
}> = ({ chapter, index }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const fade = interpolate(frame, [0, 10], [0, 1], {
    extrapolateLeft: "clamp",
    extrapolateRight: "clamp",
  });
  const elapsed = frame / fps;

  return (
    <AbsoluteFill style={{ backgroundColor: "#050812" }}>
      <OffthreadVideo
        src={staticFile(chapter.video)}
        muted
        style={{
          width: "100%",
          height: "100%",
          objectFit: "contain",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: 24,
          left: 22,
          display: "flex",
          alignItems: "center",
          gap: 12,
          padding: "11px 16px",
          borderRadius: 14,
          color: "#f8fafc",
          background: "rgba(5,8,18,.78)",
          border: `1px solid ${chapter.color}88`,
          fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
          fontSize: 24,
          fontWeight: 700,
          opacity: fade,
        }}
      >
        <span style={{ color: chapter.color }}>
          {String(index + 1).padStart(2, "0")} / 05
        </span>
        {chapter.title}
      </div>
      <div
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 0,
          height: 8,
          background: "rgba(255,255,255,.22)",
        }}
      >
        <div
          style={{
            width: `${Math.min(100, (elapsed / (chapter.frames / fps)) * 100)}%`,
            height: "100%",
            background: chapter.color,
          }}
        />
      </div>
    </AbsoluteFill>
  );
};

const OutroCard: React.FC = () => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({
    frame: Math.max(0, frame - 3),
    fps,
    config: { damping: 16, stiffness: 100 },
  });

  return (
    <AbsoluteFill
      style={{
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        padding: "0 44px",
        background:
          "radial-gradient(ellipse at 15% 15%, #3730a366, transparent 48%), radial-gradient(ellipse at 85% 85%, #0e749066, transparent 50%), #070b18",
        color: "#f8fafc",
        fontFamily: '"Microsoft YaHei", "PingFang SC", sans-serif',
        opacity: enter,
      }}
    >
      <div
        style={{
          width: 112,
          height: 112,
          margin: "0 auto 34px",
          borderRadius: 30,
          background: "linear-gradient(135deg, #6366f1, #22d3ee)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          fontSize: 58,
          fontWeight: 800,
          boxShadow: "0 18px 80px #6366f155",
        }}
      >
        Z
      </div>
      <div style={{ fontSize: 59, fontWeight: 800, letterSpacing: 1 }}>
        ZeroFocus <span style={{ color: "#94a3b8" }}>零镜</span>
      </div>
      <div
        style={{
          marginTop: 23,
          fontSize: 30,
          lineHeight: 1.5,
          color: "#cbd5e1",
        }}
      >
        录屏剪辑工作台
        <br />
        本地运行 · 开源免费 · 无水印
      </div>
      <div
        style={{
          marginTop: 58,
          padding: "20px 24px",
          borderRadius: 20,
          border: "1px solid rgba(255,255,255,.16)",
          background: "rgba(255,255,255,.055)",
          fontSize: 23,
          color: "#22d3ee",
          overflowWrap: "anywhere",
        }}
      >
        github.com/lvyafei2026-coder/ZeroFocus
      </div>
    </AbsoluteFill>
  );
};

export const MobileTutorial: React.FC = () => {
  let from = 0;
  const sequences: React.ReactNode[] = [];

  chapters.forEach((chapter, index) => {
    sequences.push(
      <Sequence
        key={`card-${index}`}
        from={from}
        durationInFrames={CARD_FRAMES}
        name={`步骤 ${index + 1}：${chapter.title}`}
      >
        <ChapterCard chapter={chapter} index={index} />
      </Sequence>
    );
    from += CARD_FRAMES;
    sequences.push(
      <Sequence
        key={`video-${index}`}
        from={from}
        durationInFrames={chapter.frames}
        name={`真实操作：${chapter.title}`}
      >
        <VideoChapter chapter={chapter} index={index} />
      </Sequence>
    );
    from += chapter.frames;
  });

  sequences.push(
    <Sequence
      key="outro"
      from={from}
      durationInFrames={OUTRO_FRAMES}
      name="ZeroFocus"
    >
      <OutroCard />
    </Sequence>
  );

  return (
    <AbsoluteFill
      style={{
        width: WIDTH,
        height: HEIGHT,
        backgroundColor: "#070b18",
        overflow: "hidden",
      }}
    >
      {sequences}
    </AbsoluteFill>
  );
};
