import React from "react";
import {
  AbsoluteFill,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from "remotion";

const FONT =
  '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Hiragino Sans GB", sans-serif';
const BG = "#070b18";
const INDIGO = "#6366f1";
const CYAN = "#22d3ee";
const AMBER = "#f59e0b";
const EMERALD = "#10b981";
const PINK = "#ec4899";

const clampOpt = {
  extrapolateLeft: "clamp" as const,
  extrapolateRight: "clamp" as const,
};

export const PROMO_DURATION = 1200;


const Backdrop: React.FC<{ a?: string; b?: string }> = ({
  a = INDIGO,
  b = CYAN,
}) => {
  const frame = useCurrentFrame();
  const t = frame / 30;
  return (
    <AbsoluteFill
      style={{ background: BG, overflow: "hidden", zIndex: -1 }}
    >
      <div
        style={{
          position: "absolute",
          width: 1300,
          height: 1300,
          left: -340 + Math.sin(t * 0.55) * 70,
          top: -520 + Math.cos(t * 0.45) * 50,
          borderRadius: "50%",
          background: `radial-gradient(circle, ${a}4d 0%, ${a}00 68%)`,
        }}
      />
      <div
        style={{
          position: "absolute",
          width: 1400,
          height: 1400,
          right: -460 + Math.cos(t * 0.5) * 80,
          bottom: -620 + Math.sin(t * 0.55) * 60,
          borderRadius: "50%",
          background: `radial-gradient(circle, ${b}40 0%, ${b}00 68%)`,
        }}
      />
      <AbsoluteFill
        style={{
          backgroundImage:
            "linear-gradient(rgba(255,255,255,0.03) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.03) 1px, transparent 1px)",
          backgroundSize: "72px 72px",
          maskImage:
            "radial-gradient(circle at 50% 45%, black 15%, transparent 75%)",
          WebkitMaskImage:
            "radial-gradient(circle at 50% 45%, black 15%, transparent 75%)",
        }}
      />
    </AbsoluteFill>
  );
};

const Scene: React.FC<{ dur: number; children: React.ReactNode }> = ({
  dur,
  children,
}) => {
  const frame = useCurrentFrame();
  const opacity = interpolate(
    frame,
    [0, 10, dur - 10, dur],
    [0, 1, 1, 1],
    clampOpt
  );
  return <AbsoluteFill style={{ opacity }}>{children}</AbsoluteFill>;
};

const Logo: React.FC<{ size: number }> = ({ size }) => (
  <div
    style={{
      width: size,
      height: size,
      borderRadius: size * 0.26,
      background: `linear-gradient(135deg, ${INDIGO}, ${CYAN})`,
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      boxShadow: `0 0 ${size * 0.55}px ${INDIGO}77, inset 0 1px 0 rgba(255,255,255,.35)`,
    }}
  >
    <svg width={size * 0.6} height={size * 0.6} viewBox="0 0 100 100">
      <path
        d="M14 38 V22 a8 8 0 0 1 8-8 H38"
        fill="none"
        stroke="#fff"
        strokeWidth="9"
        strokeLinecap="round"
      />
      <path
        d="M62 14 H78 a8 8 0 0 1 8 8 V38"
        fill="none"
        stroke="#fff"
        strokeWidth="9"
        strokeLinecap="round"
      />
      <path
        d="M86 62 V78 a8 8 0 0 1 -8 8 H62"
        fill="none"
        stroke="#fff"
        strokeWidth="9"
        strokeLinecap="round"
      />
      <path
        d="M38 86 H22 a8 8 0 0 1 -8 -8 V62"
        fill="none"
        stroke="#fff"
        strokeWidth="9"
        strokeLinecap="round"
      />
      <circle cx="50" cy="50" r="14" fill="#fff" />
    </svg>
  </div>
);

const chipStyle: React.CSSProperties = {
  padding: "10px 20px",
  borderRadius: 12,
  background: "rgba(255,255,255,.06)",
  border: "1px solid rgba(255,255,255,.13)",
  fontSize: 23,
  color: "#cbd5e1",
};

const IntroScene: React.FC<{ dur: number }> = ({ dur }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const logoP = spring({
    frame: Math.max(0, frame - 2),
    fps,
    config: { damping: 14, stiffness: 110 },
  });
  const titleP = spring({
    frame: Math.max(0, frame - 12),
    fps,
    config: { damping: 18, stiffness: 100 },
  });
  const subP = spring({
    frame: Math.max(0, frame - 22),
    fps,
    config: { damping: 18, stiffness: 100 },
  });
  const pillP = spring({
    frame: Math.max(0, frame - 32),
    fps,
    config: { damping: 18, stiffness: 100 },
  });
  const float = Math.sin(frame / 22) * 6;
  void dur;
  return (
    <AbsoluteFill>
      <Backdrop a={INDIGO} b={CYAN} />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          height: "100%",
        }}
      >
        <div
          style={{
            transform: `translateY(${float}px) scale(${0.55 + logoP * 0.45}) rotate(${(1 - logoP) * -14}deg)`,
            opacity: Math.min(1, logoP),
          }}
        >
          <Logo size={168} />
        </div>
        <div
          style={{
            fontSize: 122,
            fontWeight: 800,
            marginTop: 46,
            letterSpacing: 2,
            opacity: Math.min(1, titleP),
            transform: `translateY(${(1 - titleP) * 36}px)`,
            display: "flex",
            alignItems: "baseline",
            gap: 26,
          }}
        >
          ZeroFocus
          <span
            style={{
              fontSize: 62,
              fontWeight: 600,
              color: "#93a0b7",
              letterSpacing: 8,
            }}
          >
            零镜
          </span>
        </div>
        <div
          style={{
            fontSize: 36,
            color: "#cbd5e1",
            marginTop: 8,
            letterSpacing: 4,
            opacity: Math.min(1, subP),
            transform: `translateY(${(1 - subP) * 26}px)`,
          }}
        >
          录屏剪辑工作台
        </div>
        <div
          style={{
            display: "flex",
            gap: 16,
            marginTop: 52,
            opacity: Math.min(1, pillP),
            transform: `translateY(${(1 - pillP) * 20}px)`,
          }}
        >
          {["自动运镜", "离线字幕", "覆盖与拼接", "MIT 开源免费"].map((t) => (
            <span
              key={t}
              style={{
                padding: "12px 26px",
                borderRadius: 999,
                background: "rgba(255,255,255,.07)",
                border: "1px solid rgba(255,255,255,.15)",
                fontSize: 27,
                color: "#dbe3f0",
              }}
            >
              {t}
            </span>
          ))}
        </div>
      </div>
    </AbsoluteFill>
  );
};

const ValueScene: React.FC<{ dur: number }> = ({ dur }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const cards = [
    { t: "自动运镜", d: "点哪推近哪，弹簧曲线自动拉远", c: INDIGO },
    { t: "离线字幕", d: "本机语音识别，黑底白字一键烧录", c: CYAN },
    { t: "覆盖与 GIF", d: "贴图 / 动图覆盖，时间轴删帧", c: PINK },
    { t: "拼接与画质", d: "多段拼接、去黑边、音量统一", c: AMBER },
  ];
  const head = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 18, stiffness: 100 },
  });
  void dur;
  return (
    <AbsoluteFill>
      <Backdrop a={INDIGO} b={AMBER} />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          height: "100%",
          paddingBottom: 20,
        }}
      >
        <div
          style={{
            fontSize: 26,
            letterSpacing: 6,
            color: "#8f9bb3",
            opacity: Math.min(1, head),
          }}
        >
          OBS 免费录制 + ZeroFocus 零镜免费后期
        </div>
        <h2
          style={{
            fontSize: 84,
            fontWeight: 800,
            margin: "22px 0 0",
            letterSpacing: 1,
            opacity: Math.min(1, head),
            transform: `translateY(${(1 - head) * 30}px)`,
          }}
        >
          录屏剪辑，<span style={{ color: AMBER }}>0 成本</span>出片
        </h2>
        <p
          style={{
            fontSize: 30,
            color: "#9aa6bd",
            margin: "22px 0 0",
            opacity: Math.min(1, head),
          }}
        >
          不用订阅、不用水印、不用上传云端 —— 全程在你的电脑本地完成
        </p>
        <div style={{ display: "flex", gap: 28, marginTop: 64 }}>
          {cards.map((c, i) => {
            const p = spring({
              frame: Math.max(0, frame - 16 - i * 8),
              fps,
              config: { damping: 16, stiffness: 120 },
            });
            return (
              <div
                key={c.t}
                style={{
                  width: 386,
                  padding: "34px 30px",
                  borderRadius: 22,
                  background: "rgba(255,255,255,.045)",
                  border: "1px solid rgba(255,255,255,.11)",
                  opacity: Math.min(1, p),
                  transform: `translateY(${(1 - p) * 60}px) scale(${0.92 + p * 0.08})`,
                }}
              >
                <div
                  style={{
                    width: 46,
                    height: 46,
                    borderRadius: 12,
                    background: `${c.c}2e`,
                    border: `1px solid ${c.c}99`,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontWeight: 800,
                    fontSize: 24,
                    color: c.c,
                  }}
                >
                  {i + 1}
                </div>
                <div style={{ fontSize: 38, fontWeight: 800, marginTop: 22 }}>
                  {c.t}
                </div>
                <div
                  style={{
                    fontSize: 24,
                    color: "#93a0b7",
                    marginTop: 12,
                    lineHeight: 1.55,
                  }}
                >
                  {c.d}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};

const FeatureScene: React.FC<{
  dur: number;
  num: string;
  title: string;
  desc: string;
  chips: string[];
  color: string;
  img: string;
  imgW: number;
  flip?: boolean;
  extra?: React.ReactNode;
}> = ({ dur, num, title, desc, chips, color, img, imgW, flip, extra }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const pT = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 18, stiffness: 110 },
  });
  const pI = spring({
    frame: Math.max(0, frame - 10),
    fps,
    config: { damping: 22, stiffness: 85 },
  });
  const drift = interpolate(frame, [0, dur], [0, 1], clampOpt);

  const text = (
    <div
      style={{
        width: 640,
        flexShrink: 0,
        paddingLeft: flip ? 30 : 96,
        paddingRight: flip ? 96 : 30,
        display: "flex",
        flexDirection: "column",
        justifyContent: "center",
        alignItems: flip ? "flex-end" : "flex-start",
        textAlign: flip ? "right" : "left",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 16,
          opacity: Math.min(1, pT),
          transform: `translateY(${(1 - pT) * 26}px)`,
        }}
      >
        <span
          style={{
            padding: "6px 18px",
            borderRadius: 999,
            border: `1px solid ${color}99`,
            color,
            fontSize: 24,
            fontWeight: 700,
            letterSpacing: 2,
            background: `${color}1f`,
          }}
        >
          {num}
        </span>
        <span style={{ width: 56, height: 2, background: `${color}99` }} />
      </div>
      <h2
        style={{
          fontSize: 68,
          fontWeight: 800,
          margin: "28px 0 0",
          lineHeight: 1.2,
          letterSpacing: 1,
          opacity: Math.min(1, pT),
          transform: `translateY(${(1 - pT) * 32}px)`,
        }}
      >
        {title}
      </h2>
      <p
        style={{
          fontSize: 29,
          lineHeight: 1.7,
          color: "#9aa6bd",
          margin: "26px 0 0",
          opacity: Math.min(1, pT),
          transform: `translateY(${(1 - pT) * 34}px)`,
        }}
      >
        {desc}
      </p>
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          gap: 14,
          marginTop: 34,
          justifyContent: flip ? "flex-end" : "flex-start",
          opacity: Math.min(1, pI),
        }}
      >
        {chips.map((c) => (
          <span key={c} style={chipStyle}>
            {c}
          </span>
        ))}
      </div>
    </div>
  );

  const shot = (
    <div
      style={{
        flex: 1,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        height: "100%",
      }}
    >
      <div
        style={{
          position: "relative",
          opacity: Math.min(1, pI),
          transform: `translateX(${(1 - pI) * (flip ? -150 : 150)}px) scale(${0.95 + drift * 0.05})`,
        }}
      >
        <img
          src={staticFile("promo/" + img)}
          style={{
            width: imgW,
            display: "block",
            borderRadius: 18,
            border: "1px solid rgba(255,255,255,.15)",
            boxShadow: "0 44px 130px rgba(0,0,0,.68)",
          }}
        />
        {extra}
      </div>
    </div>
  );

  return (
    <AbsoluteFill>
      <Backdrop a={color} b={color === CYAN ? INDIGO : CYAN} />
      <div
        style={{
          display: "flex",
          alignItems: "center",
          height: "100%",
          flexDirection: flip ? "row-reverse" : "row",
        }}
      >
        {text}
        {shot}
      </div>
    </AbsoluteFill>
  );
};

const ZoomScene: React.FC<{ dur: number }> = ({ dur }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const enter = spring({
    frame: Math.max(0, frame - 6),
    fps,
    config: { damping: 20, stiffness: 90 },
  });
  const clickT = 40;
  const zin = spring({
    frame: Math.max(0, frame - clickT - 12),
    fps,
    config: { damping: 200, stiffness: 70, mass: 0.9 },
  });
  const zout = spring({
    frame: Math.max(0, frame - (dur - 28)),
    fps,
    config: { damping: 200, stiffness: 90, mass: 0.9 },
  });
  const zoom = 1 + 0.18 * Math.max(0, zin - zout);
  const ring = interpolate(frame, [clickT, clickT + 34], [0, 1], clampOpt);
  const pointer = interpolate(frame, [clickT - 16, clickT], [0, 1], clampOpt);
  const fx = "21%";
  const fy = "26%";

  return (
    <AbsoluteFill>
      <Backdrop a={INDIGO} b={CYAN} />
      <div
        style={{
          padding: "60px 96px 0",
          display: "flex",
          alignItems: "flex-end",
          justifyContent: "space-between",
        }}
      >
        <div>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 16,
              opacity: Math.min(1, enter),
            }}
          >
            <span
              style={{
                padding: "6px 18px",
                borderRadius: 999,
                border: `1px solid ${INDIGO}99`,
                color: INDIGO,
                fontSize: 24,
                fontWeight: 700,
                letterSpacing: 2,
                background: `${INDIGO}1f`,
              }}
            >
              02
            </span>
            <span style={{ fontSize: 26, color: "#8f9bb3", letterSpacing: 2 }}>
              点击自动运镜 · 弹簧曲线推近 / 保持 / 拉远
            </span>
          </div>
          <h2
            style={{
              fontSize: 72,
              fontWeight: 800,
              margin: "14px 0 0",
              opacity: Math.min(1, enter),
              transform: `translateY(${(1 - enter) * 24}px)`,
            }}
          >
            点哪，推近哪
          </h2>
        </div>
        <div
          style={{
            display: "flex",
            alignItems: "baseline",
            gap: 10,
            opacity: Math.min(1, enter),
            marginBottom: 6,
          }}
        >
          <span style={{ fontSize: 22, color: "#7c879c" }}>当前放大</span>
          <span
            style={{
              fontSize: 44,
              fontWeight: 800,
              color: CYAN,
              fontVariantNumeric: "tabular-nums",
            }}
          >
            ×{zoom.toFixed(2)}
          </span>
        </div>
      </div>

      <div style={{ display: "flex", justifyContent: "center", marginTop: 34 }}>
        <div
          style={{
            width: 1180,
            height: 737,
            position: "relative",
            borderRadius: 20,
            overflow: "hidden",
            border: "1px solid rgba(255,255,255,.16)",
            boxShadow: "0 50px 140px rgba(0,0,0,.72)",
            opacity: Math.min(1, enter),
            transform: `translateY(${(1 - enter) * 50}px)`,
          }}
        >
          <div
            style={{
              width: "100%",
              height: "100%",
              transform: `scale(${zoom})`,
              transformOrigin: `${fx} ${fy}`,
            }}
          >
            <img
              src={staticFile("promo/01-editor.png")}
              style={{
                width: "100%",
                height: "100%",
                objectFit: "cover",
                display: "block",
              }}
            />
            <div
              style={{
                position: "absolute",
                left: fx,
                top: fy,
                width: 0,
                height: 0,
              }}
            >
              <div
                style={{
                  position: "absolute",
                  left: -26 - ring * 46,
                  top: -26 - ring * 46,
                  width: 52 + ring * 92,
                  height: 52 + ring * 92,
                  borderRadius: "50%",
                  border: `3px solid ${CYAN}`,
                  opacity: Math.min(1, ring) > 0 ? (1 - ring) * 0.9 : 0,
                }}
              />
              <div
                style={{
                  position: "absolute",
                  left: -13,
                  top: -13,
                  width: 26,
                  height: 26,
                  borderRadius: "50%",
                  background: CYAN,
                  boxShadow: `0 0 26px ${CYAN}`,
                  opacity: Math.min(1, frame) >= clickT ? 1 : 0,
                }}
              />
              <svg
                width="34"
                height="40"
                viewBox="0 0 34 40"
                style={{
                  position: "absolute",
                  left: 2,
                  top: 2,
                  opacity: Math.min(1, pointer),
                  transform: `translate(${(1 - pointer) * 18}px, ${(1 - pointer) * 22}px)`,
                }}
              >
                <path
                  d="M4 2 L28 18 L16 20 L22 34 L16 37 L10 23 L4 30 Z"
                  fill="#fff"
                  stroke="#0b1020"
                  strokeWidth="2.5"
                />
              </svg>
            </div>
          </div>
        </div>
      </div>

      <div
        style={{
          display: "flex",
          justifyContent: "center",
          gap: 14,
          marginTop: 26,
          opacity: Math.min(1, enter),
        }}
      >
        {["点击打点", "自动推近保持", "停止后平滑拉远"].map((c) => (
          <span key={c} style={chipStyle}>
            {c}
          </span>
        ))}
      </div>
    </AbsoluteFill>
  );
};

const ExtraScene: React.FC<{ dur: number }> = ({ dur }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const head = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 18, stiffness: 100 },
  });
  const cards: { img: string | null; t: string; d: string }[] = [
    { img: "03-gif.png", t: "GIF 生成", d: "多图轮播 · 18 种切换方式" },
    { img: "04-record.png", t: "独立录音", d: "麦克风录音 · 替换视频原声" },
    { img: null, t: "桌面提词条", d: "悬浮吸底 · 倍速 / 字号可调" },
  ];
  return (
    <AbsoluteFill>
      <Backdrop a={EMERALD} b={CYAN} />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          height: "100%",
        }}
      >
        <div
          style={{
            fontSize: 25,
            letterSpacing: 6,
            color: EMERALD,
            fontWeight: 700,
            opacity: Math.min(1, head),
          }}
        >
          一个工作台，全部搞定
        </div>
        <h2
          style={{
            fontSize: 76,
            fontWeight: 800,
            margin: "16px 0 0",
            opacity: Math.min(1, head),
            transform: `translateY(${(1 - head) * 26}px)`,
          }}
        >
          不止是剪辑
        </h2>
        <div style={{ display: "flex", gap: 38, marginTop: 54 }}>
          {cards.map((c, i) => {
            const p = spring({
              frame: Math.max(0, frame - 14 - i * 9),
              fps,
              config: { damping: 17, stiffness: 110 },
            });
            const drift = interpolate(frame, [0, dur], [0, 1], clampOpt);
            return (
              <div
                key={c.t}
                style={{
                  width: 480,
                  opacity: Math.min(1, p),
                  transform: `translateY(${(1 - p) * 70}px)`,
                }}
              >
                <div
                  style={{
                    borderRadius: 16,
                    overflow: "hidden",
                    border: "1px solid rgba(255,255,255,.15)",
                    boxShadow: "0 30px 90px rgba(0,0,0,.55)",
                    height: 300,
                    background: "#0d1424",
                  }}
                >
                  {c.img ? (
                    <img
                      src={staticFile("promo/" + c.img)}
                      style={{
                        width: "100%",
                        height: "100%",
                        objectFit: "cover",
                        objectPosition: "top",
                        transform: `scale(${1 + drift * 0.04})`,
                        display: "block",
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: "100%",
                        height: "100%",
                        display: "flex",
                        flexDirection: "column",
                        justifyContent: "flex-end",
                        padding: 16,
                        boxSizing: "border-box",
                        background: "linear-gradient(160deg,#101a33,#1b1230)",
                      }}
                    >
                      <div
                        style={{
                          borderRadius: 16,
                          background: "rgba(0,0,0,.66)",
                          padding: "16px 20px",
                          border: "1px solid rgba(255,255,255,.1)",
                        }}
                      >
                        <div
                          style={{
                            fontSize: 22,
                            lineHeight: 1.55,
                            color: "#e8edf7",
                          }}
                        >
                          今天我们来聊聊，
                          <br />
                          怎么用后期把录屏做得更专业
                        </div>
                        <div style={{ display: "flex", gap: 10, marginTop: 14 }}>
                          {["0.9×", "字号 44", "播放"].map((x) => (
                            <span
                              key={x}
                              style={{
                                padding: "4px 12px",
                                borderRadius: 8,
                                background: "rgba(255,255,255,.1)",
                                fontSize: 17,
                                color: "#cbd5e1",
                              }}
                            >
                              {x}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
                <div style={{ fontSize: 36, fontWeight: 800, marginTop: 24 }}>
                  {c.t}
                </div>
                <div style={{ fontSize: 24, color: "#93a0b7", marginTop: 8 }}>
                  {c.d}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </AbsoluteFill>
  );
};

const FlowScene: React.FC<{ dur: number }> = ({ dur }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const head = spring({
    frame: Math.max(0, frame - 4),
    fps,
    config: { damping: 18, stiffness: 100 },
  });
  const steps = [
    { t: "OBS 录制", d: "免费录屏 / 录课" },
    { t: "放入视频目录", d: "自动扫描发现新录屏" },
    { t: "字幕 · 运镜 · 覆盖", d: "点选缩放 / 删帧 / 贴图" },
    { t: "一键出片", d: "剩余时间实时显示" },
    { t: "成片 .mp4", d: "1920×1080 · 无水印" },
  ];
  void dur;
  return (
    <AbsoluteFill>
      <Backdrop a={INDIGO} b={EMERALD} />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          height: "100%",
        }}
      >
        <div
          style={{
            fontSize: 25,
            letterSpacing: 6,
            color: "#8f9bb3",
            fontWeight: 700,
            opacity: Math.min(1, head),
          }}
        >
          从录屏到成片，一条龙
        </div>
        <h2
          style={{
            fontSize: 76,
            fontWeight: 800,
            margin: "16px 0 0",
            opacity: Math.min(1, head),
            transform: `translateY(${(1 - head) * 26}px)`,
          }}
        >
          三步出片，全程自动
        </h2>
        <div style={{ display: "flex", alignItems: "center", marginTop: 72 }}>
          {steps.map((s, i) => {
            const p = spring({
              frame: Math.max(0, frame - 12 - i * 8),
              fps,
              config: { damping: 16, stiffness: 120 },
            });
            const lineP = interpolate(
              frame,
              [12 + i * 8 + 4, 12 + i * 8 + 16],
              [0, 1],
              clampOpt
            );
            return (
              <React.Fragment key={s.t}>
                {i > 0 && (
                  <div
                    style={{
                      width: 66,
                      height: 3,
                      background: `linear-gradient(90deg, ${INDIGO}, ${CYAN})`,
                      transform: `scaleX(${lineP})`,
                      transformOrigin: "left",
                      margin: "0 4px",
                      borderRadius: 2,
                    }}
                  />
                )}
                <div
                  style={{
                    width: 276,
                    padding: "30px 22px",
                    borderRadius: 20,
                    boxSizing: "border-box",
                    background: "rgba(255,255,255,.05)",
                    border: `1px solid ${i === 3 ? CYAN + "aa" : "rgba(255,255,255,.12)"}`,
                    opacity: Math.min(1, p),
                    transform: `translateY(${(1 - p) * 44}px) scale(${0.94 + p * 0.06})`,
                    textAlign: "center",
                    boxShadow: i === 3 ? `0 0 44px ${CYAN}33` : "none",
                  }}
                >
                  <div
                    style={{
                      fontSize: 20,
                      fontWeight: 800,
                      color: i === 3 ? CYAN : "#8f9bb3",
                      letterSpacing: 2,
                    }}
                  >
                    STEP {i + 1}
                  </div>
                  <div
                    style={{
                      fontSize: 28,
                      fontWeight: 800,
                      marginTop: 12,
                      lineHeight: 1.35,
                    }}
                  >
                    {s.t}
                  </div>
                  <div
                    style={{
                      fontSize: 21,
                      color: "#93a0b7",
                      marginTop: 10,
                      lineHeight: 1.5,
                    }}
                  >
                    {s.d}
                  </div>
                </div>
              </React.Fragment>
            );
          })}
        </div>
        <div
          style={{
            display: "flex",
            gap: 18,
            marginTop: 58,
            opacity: Math.min(1, head),
          }}
        >
          <span style={chipStyle}>改字幕 / 删帧 / 覆盖 → 快速出片</span>
          <span style={chipStyle}>新增缩放点 → 含缩放重渲（保画质）</span>
        </div>
      </div>
    </AbsoluteFill>
  );
};

const OutroScene: React.FC<{ dur: number }> = ({ dur }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const p1 = spring({
    frame: Math.max(0, frame - 2),
    fps,
    config: { damping: 16, stiffness: 110 },
  });
  const p2 = spring({
    frame: Math.max(0, frame - 14),
    fps,
    config: { damping: 18, stiffness: 100 },
  });
  const p3 = spring({
    frame: Math.max(0, frame - 26),
    fps,
    config: { damping: 18, stiffness: 100 },
  });
  void dur;
  return (
    <AbsoluteFill>
      <Backdrop a={INDIGO} b={CYAN} />
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          height: "100%",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 28,
            opacity: Math.min(1, p1),
            transform: `scale(${0.86 + p1 * 0.14})`,
          }}
        >
          <Logo size={118} />
          <div style={{ fontSize: 86, fontWeight: 800, letterSpacing: 1 }}>
            ZeroFocus{" "}
            <span style={{ color: "#8f9bb3", fontWeight: 600 }}>零镜</span>
          </div>
        </div>
        <div
          style={{
            fontSize: 34,
            color: "#cbd5e1",
            marginTop: 34,
            opacity: Math.min(1, p2),
            transform: `translateY(${(1 - p2) * 24}px)`,
          }}
        >
          免安装 · 本地运行 · 无水印 · 不依赖独立显卡
        </div>
        <div
          style={{
            marginTop: 54,
            padding: "26px 46px",
            borderRadius: 22,
            background: "rgba(255,255,255,.06)",
            border: "1px solid rgba(255,255,255,.16)",
            opacity: Math.min(1, p3),
            transform: `translateY(${(1 - p3) * 26}px)`,
            textAlign: "center",
          }}
        >
          <div style={{ fontSize: 24, color: "#8f9bb3", letterSpacing: 3 }}>
            GitHub 搜索 / 直接访问
          </div>
          <div
            style={{
              fontSize: 46,
              fontWeight: 800,
              color: CYAN,
              marginTop: 10,
              letterSpacing: 0.5,
            }}
          >
            github.com/lvyafei2026-coder/ZeroFocus
          </div>
          <div style={{ fontSize: 24, color: "#a9b4c8", marginTop: 12 }}>
            MIT 开源协议 · 完全免费 · Windows 10 / 11
          </div>
        </div>
      </div>
    </AbsoluteFill>
  );
};

export const PromoVideo: React.FC = () => {
  return (
    <AbsoluteFill
      style={{
        backgroundColor: BG,
        color: "#fff",
        fontFamily: FONT,
        isolation: "isolate",
      }}
    >
      <Sequence from={0} durationInFrames={120}>
        <Scene dur={120}>
          <IntroScene dur={120} />
        </Scene>
      </Sequence>

      <Sequence from={120} durationInFrames={120}>
        <Scene dur={120}>
          <ValueScene dur={120} />
        </Scene>
      </Sequence>

      <Sequence from={240} durationInFrames={150}>
        <Scene dur={150}>
          <FeatureScene
            dur={150}
            num="01"
            title="自动字幕识别"
            desc="离线语音识别，自动断句生成黑底白字字幕稿；可逐条改文字与起止帧，插入新字幕自动按帧排序。"
            chips={[
              "faster-whisper 离线识别",
              "黑底白字 ASS 字幕",
              "逐条编辑 · 自动排序",
            ]}
            color={CYAN}
            img="01-editor.png"
            imgW={1010}
          />
        </Scene>
      </Sequence>

      <Sequence from={390} durationInFrames={150}>
        <Scene dur={150}>
          <ZoomScene dur={150} />
        </Scene>
      </Sequence>

      <Sequence from={540} durationInFrames={150}>
        <Scene dur={150}>
          <FeatureScene
            dur={150}
            num="03"
            title="覆盖图 / GIF 与删帧"
            desc="上传图片、GIF 动图，在指定时段覆盖并加灰色半透明遮罩；时间轴框选删帧，画面与声音同步剪掉。"
            chips={["PNG / JPG / GIF 覆盖", "GIF 播一次自动停", "时间轴框选删帧"]}
            color={PINK}
            img="06-overlay-compare.png"
            imgW={900}
            flip
          />
        </Scene>
      </Sequence>

      <Sequence from={690} durationInFrames={150}>
        <Scene dur={150}>
          <FeatureScene
            dur={150}
            num="04"
            title="拼接 · 去黑边 · 音量统一"
            desc="多段视频排序拼接，多种过渡与画布适配；自动检测剪掉黑边，逐段把音量拉到同一水平，还能加封面。"
            chips={["多种过渡", "自动剪黑边", "逐段音量统一", "封面图"]}
            color={AMBER}
            img="02-concat.png"
            imgW={940}
            extra={
              <img
                src={staticFile("promo/05-fit-modes.png")}
                style={{
                  position: "absolute",
                  right: -34,
                  bottom: -58,
                  width: 420,
                  borderRadius: 12,
                  border: "1px solid rgba(255,255,255,.28)",
                  boxShadow: "0 24px 70px rgba(0,0,0,.72)",
                  display: "block",
                }}
              />
            }
          />
        </Scene>
      </Sequence>

      <Sequence from={840} durationInFrames={150}>
        <Scene dur={150}>
          <ExtraScene dur={150} />
        </Scene>
      </Sequence>

      <Sequence from={990} durationInFrames={100}>
        <Scene dur={100}>
          <FlowScene dur={100} />
        </Scene>
      </Sequence>

      <Sequence from={1090} durationInFrames={110}>
        <Scene dur={110}>
          <OutroScene dur={110} />
        </Scene>
      </Sequence>
    </AbsoluteFill>
  );
};
