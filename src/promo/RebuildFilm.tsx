import React, { useEffect, useState } from "react";
import { AbsoluteFill, Img, spring, useCurrentFrame } from "remotion";

/* ============================================================
 * 素材成片 · SVG 分层重建（Rebuild）
 *
 * 素材是 SVG 源文件：后端把 SVG 按图层拆成 <defs>/<style>（head）、背景层（under）、
 * 顶层叠加（over）与若干可编排分组（blocks[i].markup），原样内联到这里的 <svg> 里逐帧渲染。
 *
 *   入场：分组按「展示顺序」逐个矢量落位（上移 / 缩放 / 淡入 / 擦除，可由中心向外散开再归位），
 *         最终严丝合缝拼回完整 SVG；
 *   高亮：按 beats 顺序逐层点亮——其余分组压暗，当前分组叠加发光描边。
 *
 * 画面里每一根线条、每一个字都是 SVG 里原本的矢量图形，没有位图裁剪，也没有重绘或新文案。
 * ============================================================ */

export type SceneTone = "primary" | "accent" | "neutral";
export type SceneBlockKind = "title" | "card" | "banner" | "chips" | "decor";
/** SVG 里的一个可编排分组：box 为相对整图的 [x, y, w, h]（0~1）；markup 为该分组的原始 SVG 标记（后端注入） */
export type SceneBlock = {
  id?: string;
  gid?: string;
  kind?: SceneBlockKind;
  label?: string;
  /** 旧数据里的标注词字段（已不再渲染角标，保留以兼容历史数据） */
  tag?: string;
  tone?: SceneTone;
  box?: number[];
  name?: string;
  text?: string;
  markup?: string;
};
/** SVG 分层内容（后端从 SVG 源文件拆出） */
export type SvgLayers = {
  w?: number;
  h?: number;
  head?: string;
  under?: string;
  over?: string;
};
/** 第三步「舞台搭建」参数：四周留白 / 入场分散间距 / 舞台圆角 / 页眉进度 / 背景 */
export type RebuildBuild = {
  pad?: number;
  gap?: number;
  radius?: number;
  chrome?: boolean;
  bg?: "blur" | "dim" | "solid";
};
/** 第四、五步「分层入场 / 逐层高亮」可调参数 */
export type RebuildMotion = {
  speed?: number;
  cardStagger?: number;
  cardEnter?: "rise" | "zoom" | "fade" | "wipe";
  transition?: "fade" | "none";
  highlight?: boolean;
  dimOthers?: boolean;
};
export type RebuildScene = {
  theme?: "dark" | "light";
  title?: string;
  palette?: { bg?: string; primary?: string; accent?: string };
  imgW?: number;
  imgH?: number;
  /** 整图 SVG 素材地址（背景模糊用，后端注入） */
  img?: string;
  blocks?: SceneBlock[];
  svg?: SvgLayers;
  build?: RebuildBuild;
  motion?: RebuildMotion;
};

export type RebuildShotProps = {
  scene: RebuildScene;
  durationInFrames: number;
  fps: number;
  width: number;
  height: number;
  label?: string;
  index: number;
  total: number;
  /** 成片叠加字幕时在底部 / 顶部预留的字幕带：stage 在剩余区域内居中，不压画面内容 */
  captionLane?: "bottom" | "top" | false;
  /** 每层的高亮时间区间（帧）；与分组一一对应时优先按它同步（成片可对齐配音）；start=end 的静默层不高亮。
   *  未讲到的层在它自己的节拍开始前不出现。 */
  beats?: { start: number; end: number }[];
};

const FONT = '"Noto Sans SC", "Microsoft YaHei", "PingFang SC", sans-serif';
const NUM = 'Bahnschrift, "DIN Alternate", "Segoe UI", "Noto Sans SC", sans-serif';

/* ------------------------------ 基础工具 ------------------------------ */

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const easeOut = (p: number) => 1 - Math.pow(1 - p, 3);

const SAFE_HEX = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
const safeHex = (v: string | undefined, fallback: string): string => {
  const t = (v || "").trim();
  if (!SAFE_HEX.test(t)) return fallback;
  const h = t.replace("#", "");
  const full = h.length === 3 ? h.split("").map((c) => c + c).join("") : h;
  return "#" + full.toLowerCase();
};
const hexToRgb = (hex: string): [number, number, number] => {
  const h = safeHex(hex, "#000000").slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};
const rgba = (hex: string, alpha: number): string => {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${clamp01(alpha).toFixed(3)})`;
};

/* ------------------------------ 背景柔焦缓存 ------------------------------ */
/* 背景原来是对整张图每帧做 CSS blur(26px)（软件渲染下每帧数百毫秒）。改成：第一次加载时把图缩到 1/8 大小
 * 在 canvas 上做一次等效模糊，得到一张很小的位图并缓存；之后每帧只是把这张小图铺满放大（几乎零成本）。 */
const BG_CACHE = new Map<string, string>();
const BLUR_DIV = 8;
const BG_RADIUS = 26 * 1.15; // 与旧 CSS blur(26px) 在 1280 宽下的观感一致
const blurToDataUrl = (img: HTMLImageElement, width: number, height: number, bgColor: string): string => {
  try {
    const sw = Math.max(48, Math.round(width / BLUR_DIV));
    const sh = Math.max(27, Math.round(height / BLUR_DIV));
    const c = document.createElement("canvas");
    c.width = sw;
    c.height = sh;
    const ctx = c.getContext("2d");
    if (!ctx) return "";
    // 模糊会让边缘变透明：先铺theme底色，等效于旧版模糊图叠在底色上
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, sw, sh);
    const iw = img.naturalWidth || width;
    const ih = img.naturalHeight || height;
    const cover = Math.max(sw / iw, sh / ih) * 1.06;
    const dw = iw * cover;
    const dh = ih * cover;
    ctx.filter = `blur(${(BG_RADIUS / BLUR_DIV).toFixed(2)}px) brightness(0.46) saturate(1.2)`;
    ctx.drawImage(img, (sw - dw) / 2, (sh - dh) / 2, dw, dh);
    return c.toDataURL("image/jpeg", 0.86);
  } catch {
    return "";
  }
};

const SoftBackdrop: React.FC<{ src: string; width: number; height: number; bgColor: string }> = ({ src, width, height, bgColor }) => {
  const [data, setData] = useState<string>(() => BG_CACHE.get(src) || "");
  useEffect(() => {
    if (data) return;
    let alive = true;
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const url = blurToDataUrl(img, width, height, bgColor);
      if (url) BG_CACHE.set(src, url);
      if (alive && url) setData(url);
    };
    img.onerror = () => {};
    img.src = src;
    return () => {
      alive = false;
    };
  }, [src, width, height, bgColor, data]);
  if (data) {
    // 小位图铺满放大：浏览器线性插值，天然平滑
    return <img src={data} style={{ position: "absolute", left: 0, top: 0, width: "100%", height: "100%", objectFit: "cover", opacity: 0.96 }} />;
  }
  // 首帧（模糊位图还没算好）仍用原来的 CSS 模糊兜底
  return (
    <Img
      src={src}
      style={{
        position: "absolute",
        left: -60,
        top: -60,
        width: width + 120,
        height: height + 120,
        objectFit: "cover",
        filter: "blur(26px) brightness(0.46) saturate(1.2)",
        transform: "scale(1.06)",
        opacity: 0.96,
      }}
    />
  );
};

/* ------------------------------ 组件 ------------------------------ */

export const RebuildShot: React.FC<RebuildShotProps> = ({ scene, durationInFrames, fps, width, height, label, index, total, captionLane, beats }) => {
  const frame = useCurrentFrame();
  const dark = scene.theme !== "light";
  const bgColor = safeHex(scene.palette?.bg, dark ? "#0b2136" : "#eef3fa");
  const primary = safeHex(scene.palette?.primary, dark ? "#45d2ff" : "#1f8fd6");
  const accent = safeHex(scene.palette?.accent, dark ? "#ffbf5e" : "#e08a1e");
  const ink = dark ? "#eaf4ff" : "#10243a";
  const dimInk = dark ? "#8fa9c4" : "#5b7189";

  const u = Math.min(width, height) / 1080;
  const bd = scene.build || {};
  const mo = scene.motion || {};
  const padR = clamp(Number(bd.pad ?? 0.05) || 0, 0, 0.16);
  const gap = clamp(Number(bd.gap ?? 0.5) || 0, 0, 1);
  const spreadPx = gap * 36 * u;
  const radius = clamp(Number(bd.radius ?? 16) || 0, 0, 48) * u;
  const chromeOn = bd.chrome !== false;
  const bgMode: "blur" | "dim" | "solid" = bd.bg === "dim" || bd.bg === "solid" ? bd.bg : "blur";

  const speed = clamp(Number(mo.speed ?? 1) || 1, 0.5, 2);
  const F = 1 / speed;
  const cardGap = clamp(Number(mo.cardStagger ?? 8) || 0, 0, 30);
  const cardEnter: "rise" | "zoom" | "fade" | "wipe" = mo.cardEnter === "zoom" || mo.cardEnter === "fade" || mo.cardEnter === "wipe" ? mo.cardEnter : "rise";
  const transitionOn = mo.transition !== "none";
  const highlightOn = mo.highlight !== false;
  const dimOthers = !!mo.dimOthers;

  const svg = scene.svg || {};
  const vbW = Number(svg.w) > 0 ? Number(svg.w) : Number(scene.imgW) > 0 ? Number(scene.imgW) : 1920;
  const vbH = Number(svg.h) > 0 ? Number(svg.h) : Number(scene.imgH) > 0 ? Number(scene.imgH) : 1080;
  const blocks = (scene.blocks || []).filter((b) => Array.isArray(b.box) && b.box.length === 4 && typeof b.markup === "string" && b.markup.length > 0);
  const n = blocks.length;

  /* ---- 舞台：SVG 画布按 contain 落进安全区（有字幕带时给字幕让出一条，不压画面内容） ---- */
  const topBarH = chromeOn ? 58 * u : 0;
  const padPx = padR * Math.min(width, height) * 1.15;
  const laneH = captionLane ? Math.round(height * 0.105) : 0;
  const laneTop = captionLane === "top" ? laneH : 0;
  const availW = Math.max(1, width - 2 * padPx);
  const availH = Math.max(1, height - topBarH - padPx * 2 - laneH);
  const sc = Math.min(availW / vbW, availH / vbH);
  const sw = vbW * sc;
  const sh = vbH * sc;
  const sx = (width - sw) / 2;
  const sy = topBarH + laneTop + padPx + (availH - sh) / 2;
  /** 1 屏幕像素 = k 个 SVG 用户单位（在 svg 内部做动画时用） */
  const k = vbW / sw;

  /* ---- 时间线 ---- */
  const blockStart = (i: number) => (2 + i * cardGap) * F;
  const enterEnd = (2 + Math.max(0, n - 1) * cardGap + 18) * F;
  const holdStart = Math.min(Math.max(enterEnd, 8 * F), Math.max(0, durationInFrames - 8));
  const holdSpan = Math.max(1, durationInFrames - holdStart);
  const slot = holdSpan / Math.max(1, n);

  // 与分组一一对应的 beats：静默层（start=end 或 start>=end）不高亮，其余各层按自己的区间点亮
  const beatList = Array.isArray(beats) && beats.length === n ? beats : null;
  const speakingBeats = beatList ? beatList.filter((b) => b && b.end > b.start) : [];
  const syncBeats = highlightOn && n > 0 && !!beatList && speakingBeats.length > 0;
  const firstBeatStart = syncBeats ? Math.min(...speakingBeats.map((b) => b.start)) : 0;
  const lastBeatEnd = syncBeats ? Math.max(...speakingBeats.map((b) => b.end)) : 0;
  /** 该层「出场」的帧：有逐层节拍时，每层等讲到它（自己的节拍开始）才入场，没讲到的层不提前露出来；
   *  静默层（不参与讲解）跟第一层一起露面；没有节拍时退回片头按 cardStagger 依次入场。 */
  const revealAt = (i: number): number => {
    if (!syncBeats || !beatList) return blockStart(i);
    const b = beatList[i];
    if (!b || b.end <= b.start) return firstBeatStart;
    return Math.max(0, b.start);
  };
  const activeLevel = (i: number): number => {
    if (!highlightOn || n === 0) return 0;
    if (syncBeats && beatList) {
      const b = beatList[i];
      if (!b || b.end <= b.start) return 0;
      const len = b.end - b.start;
      const t = frame - b.start;
      if (t < 0 || t >= len) return 0;
      return Math.min(1, t / 6, (len - t) / 6);
    }
    if (beatList) return 0; // 有逐层节拍但全部静默：没有可高亮的层
    const t = frame - holdStart - i * slot;
    if (t < 0 || t > slot) return 0;
    return Math.min(1, t / 6, (slot - t) / 6);
  };
  const activeAny = highlightOn && n > 0 && (syncBeats ? frame >= firstBeatStart && frame < lastBeatEnd : !beatList && frame >= holdStart);
  const dimBase = dimOthers ? 0.34 : 0.9;

  /* ---- 镜头整体进出 ---- */
  const inOp = transitionOn ? easeOut(clamp01(frame / (7 * F))) : 1;
  const outOp = transitionOn ? easeOut(clamp01((durationInFrames - 1 - frame) / (7 * F))) : 1;
  const globalOp = Math.min(inOp, outOp);
  const globalScale = transitionOn ? 1.012 - 0.012 * inOp : 1;

  const toneColor = (tone?: SceneTone): string => (tone === "accent" ? accent : tone === "neutral" ? (dark ? "#9fb7d0" : "#6b8299") : primary);

  /* ---- 背景 ---- */
  const backdrop =
    bgMode === "blur" && scene.img ? (
      <>
        <SoftBackdrop src={scene.img} width={width} height={height} bgColor={bgColor} />
        <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 46%, ${rgba(bgColor, 0.1)} 0%, ${rgba(bgColor, 0.4)} 62%, ${rgba(bgColor, 0.68)} 100%)` }} />
      </>
    ) : (
      <>
        <AbsoluteFill style={{ background: bgColor }} />
        {bgMode !== "solid" ? (
          <AbsoluteFill
            style={{
              background: `radial-gradient(${Math.round(width * 0.6)}px ${Math.round(height * 0.55)}px at 22% 12%, ${rgba(primary, dark ? 0.16 : 0.1)} 0%, transparent 68%), radial-gradient(${Math.round(width * 0.5)}px ${Math.round(height * 0.5)}px at 88% 92%, ${rgba(accent, dark ? 0.12 : 0.08)} 0%, transparent 70%)`,
            }}
          />
        ) : null}
      </>
    );

  /* ---- 顶栏（素材名 + 页码 + 分段进度） ---- */
  const pageP = clamp01((frame + 2) / Math.max(1, durationInFrames));
  const rawLabel = String(label || scene.title || "").trim();
  const chromeLabel =
    rawLabel
      .replace(/\.(svg|png|jpe?g|webp|bmp|mp4|mov|webm)$/i, "")
      .replace(/[-_—·\s]*[（(]?可编辑[)）]?\s*$/u, "")
      .replace(/^\d+\s*[.、．_\-]\s*/u, "")
      .trim() || rawLabel;
  const chrome = chromeOn ? (
    <div style={{ position: "absolute", left: Math.round(28 * u), right: Math.round(28 * u), top: Math.round(16 * u), height: Math.round(42 * u), display: "flex", flexDirection: "column", gap: Math.round(8 * u) }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", height: Math.round(26 * u) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 9 * u, minWidth: 0 }}>
          <span style={{ width: 6 * u, height: 6 * u, borderRadius: "50%", background: primary, boxShadow: `0 0 ${Math.round(9 * u)}px ${rgba(primary, 0.9)}`, flex: "none" }} />
          <span
            style={{
              fontFamily: FONT,
              fontSize: 13 * u,
              fontWeight: 600,
              letterSpacing: 1.3 * u,
              color: dark ? "#b9cde0" : dimInk,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              maxWidth: width * 0.66,
              textShadow: dark ? "0 1px 6px rgba(0,0,0,.6)" : "none",
            }}
          >
            {chromeLabel}
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "baseline", gap: 5 * u, fontFamily: NUM, flex: "none" }}>
          <span style={{ fontSize: 17 * u, fontWeight: 800, color: ink, letterSpacing: 0.5 * u }}>{String(index + 1).padStart(2, "0")}</span>
          <span style={{ fontSize: 12.5 * u, fontWeight: 600, color: dimInk }}>/ {String(total).padStart(2, "0")}</span>
        </div>
      </div>
      <div style={{ display: "flex", gap: 5 * u, height: Math.max(2, 3.5 * u) }}>
        {Array.from({ length: Math.max(1, total) }).map((_, i) => {
          const fill = i < index ? 1 : i === index ? pageP : 0;
          return (
            <div key={i} style={{ flex: 1, borderRadius: 99, background: rgba(ink, 0.14), overflow: "hidden" }}>
              <div
                style={{
                  width: `${(fill * 100).toFixed(1)}%`,
                  height: "100%",
                  borderRadius: 99,
                  background: `linear-gradient(90deg, ${rgba(primary, 0.65)}, ${primary})`,
                  boxShadow: `0 0 ${Math.round(7 * u)}px ${rgba(primary, 0.75)}`,
                }}
              />
            </div>
          );
        })}
      </div>
    </div>
  ) : null;

  /* ---- SVG 内部几何工具：相对框 → 用户单位 ---- */
  const boxOf = (b: SceneBlock) => {
    const [bx, by, bw, bh] = b.box as number[];
    const x = clamp01(Number(bx) || 0);
    const y = clamp01(Number(by) || 0);
    const w = clamp(Number(bw) || 0, 0.005, 1 - x);
    const h = clamp(Number(bh) || 0, 0.005, 1 - y);
    return { x: x * vbW, y: y * vbH, w: w * vbW, h: h * vbH, cx: (x + w / 2) * vbW, cy: (y + h / 2) * vbH };
  };


  const glowId = "rbf-glow";
  const ringPad = (lvl: number) => (5 + 4 * lvl) * u * k;

  return (
    <AbsoluteFill style={{ backgroundColor: bgColor, overflow: "hidden" }}>
      {backdrop}

      <div style={{ position: "absolute", inset: 0, opacity: globalOp, transform: `scale(${globalScale.toFixed(4)})` }}>
        <div
          style={{
            position: "absolute",
            left: sx,
            top: sy,
            width: sw,
            height: sh,
            borderRadius: radius,
            overflow: "hidden",
            boxShadow: "0 0 0 1px rgba(120,170,220,0.10), 0 18px 60px rgba(0,0,0,0.42)",
            background: dark ? "#0a1c2e" : "#ffffff",
          }}
        >
          <svg width={sw} height={sh} viewBox={`0 0 ${vbW} ${vbH}`} style={{ display: "block", width: "100%", height: "100%" }} xmlns="http://www.w3.org/2000/svg">
            <defs>
              <filter id={glowId} x="-30%" y="-30%" width="160%" height="160%">
                <feGaussianBlur stdDeviation={(5.5 * u * k).toFixed(3)} />
              </filter>
              {cardEnter === "wipe"
                ? blocks.map((b, i) => {
                    const gb = boxOf(b);
                    const p = easeOut(clamp01((frame - revealAt(i)) / (13 * F)));
                    return (
                      <clipPath key={`cp-${i}`} id={`rbf-wipe-${index}-${i}`}>
                        <rect x={gb.x - 2 * u * k} y={gb.y - 2 * u * k} width={(gb.w + 4 * u * k) * p} height={gb.h + 4 * u * k} />
                      </clipPath>
                    );
                  })
                : null}
            </defs>

            {/* 定义 + 背景层（始终垫底） */}
            <g dangerouslySetInnerHTML={{ __html: `${svg.head || ""}${svg.under || ""}` }} />

            {/* 可编排分组：逐个矢量落位 */}
            {blocks.map((b, i) => {
              const gb = boxOf(b);
              const local = frame - revealAt(i);
              const e = clamp01(spring({ frame: local, fps, config: { damping: 18, stiffness: 150, mass: 0.75 } }));
              const opIn = clamp01(local / 5);
              const lvl = activeLevel(i);

              // 入场前由画面中心向外散开（由近到远），随后归位
              const dxn = (gb.cx - vbW / 2) / (vbW / 2);
              const dyn = (gb.cy - vbH / 2) / (vbH / 2);
              const out = spreadPx * k * (1 - e);
              const tx = dxn * out;
              const ty = dyn * out + (cardEnter === "rise" ? (1 - e) * 22 * u * k : 0);

              let s: number;
              if (cardEnter === "zoom") s = (1.1 - 0.1 * e) * (1 + 0.022 * lvl);
              else if (cardEnter === "fade") s = (0.992 + 0.008 * e) * (1 + 0.022 * lvl);
              else if (cardEnter === "wipe") s = (0.99 + 0.01 * e) * (1 + 0.022 * lvl);
              else s = (0.975 + 0.025 * e) * (1 + 0.022 * lvl);

              const tf = `translate(${tx.toFixed(3)} ${ty.toFixed(3)}) translate(${gb.cx.toFixed(2)} ${gb.cy.toFixed(2)}) scale(${s.toFixed(5)}) translate(${(-gb.cx).toFixed(2)} ${(-gb.cy).toFixed(2)})`;

              const dimmed = activeAny ? dimBase + (1 - dimBase) * lvl : 1;
              const op = clamp01(opIn * dimmed);

              return (
                <g
                  key={b.id || b.gid || i}
                  transform={tf}
                  opacity={Number(op.toFixed(4))}
                  clipPath={cardEnter === "wipe" ? `url(#rbf-wipe-${index}-${i})` : undefined}
                  dangerouslySetInnerHTML={{ __html: b.markup as string }}
                />
              );
            })}

            {/* 顶层叠加（暗角 / 页眉页脚小标） */}
            <g dangerouslySetInnerHTML={{ __html: svg.over || "" }} />

            {/* 逐层高亮：发光描边 + 柔光填充 */}
            {highlightOn
              ? blocks.map((b, i) => {
                  const lvl = activeLevel(i);
                  if (lvl <= 0.02) return null;
                  const gb = boxOf(b);
                  const p = ringPad(lvl);
                  const color = toneColor(b.tone);
                  const rx = radius * k;
                  const x = gb.x - p;
                  const y = gb.y - p;
                  const w = gb.w + p * 2;
                  const h = gb.h + p * 2;
                  return (
                    <g key={`ring-${b.id || i}`} opacity={Number(lvl.toFixed(3))} pointerEvents="none">
                      <rect x={x} y={y} width={w} height={h} rx={rx} fill="none" stroke={rgba(color, 0.85)} strokeWidth={(5 + 3 * lvl) * u * k} filter={`url(#${glowId})`} />
                      <rect x={x} y={y} width={w} height={h} rx={rx} fill={rgba(color, 0.07)} stroke={color} strokeWidth={(1.6 + 1.4 * lvl) * u * k} />
                    </g>
                  );
                })
              : null}
          </svg>
        </div>
      </div>

      {chrome}
    </AbsoluteFill>
  );
};

export default RebuildShot;
