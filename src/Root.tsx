import React from "react";
import { Composition, staticFile } from "remotion";
import { AutoZoom } from "./AutoZoom";
import { PromoVideo, PROMO_DURATION } from "./promo/PromoVideo";
import { MobileTutorial, MOBILE_TUTORIAL_DURATION } from "./promo/MobileTutorial";
import { PromoAssembler, type PromoAssemblerProps } from "./promo/PromoAssembler";
import { demoClicks, FPS, WIDTH, HEIGHT, DURATION } from "./clicks";
import { demoSubtitles } from "./subtitles";
import type { OneClickProps } from "./types";

// 完整成品的点击点（适配 8.4s 配音视频，252 帧）
const finalClicks = [
  { f: 30, x: 430, y: 330 },
  { f: 110, x: 820, y: 410 },
  { f: 190, x: 400, y: 460 },
];

/**
 * 一键成片的默认 props。
 * 真正渲染时由 scripts/oneclick.mjs 生成 out/props.json 覆盖；
 * 视频尺寸/时长/帧率通过 calculateMetadata 动态适配，不写死。
 */
const oneClickDefaults: OneClickProps = {
  videoSrc: staticFile("input.mp4"),
  fps: 30,
  width: 1280,
  height: 720,
  durationInFrames: 300,
  clicks: [],
  subtitles: [],
  scale: 1.75,
  fontSize: 44,
  zoomIn: 14,
  hold: 30,
  zoomOut: 20,
  showRipple: true,
};

const promoDefaults: PromoAssemblerProps = {
  title: "产品名称",
  description: "",
  productUrl: "",
  width: 720,
  height: 1280,
  scenes: [
    { id: "cover", kind: "cover", label: "产品名称", durationInFrames: 90 },
    { id: "outro", kind: "outro", label: "了解更多", durationInFrames: 90 },
  ],
};

export const RemotionRoot: React.FC = () => {
  return (
    <>
      {/* ====== 产品介绍视频（1920x1080 宣传片） ====== */}
      <Composition
        id="Promo"
        component={PromoVideo}
        durationInFrames={PROMO_DURATION}
        fps={30}
        width={1920}
        height={1080}
      />

      <Composition
        id="MobileTutorial"
        component={MobileTutorial}
        durationInFrames={MOBILE_TUTORIAL_DURATION}
        fps={30}
        width={720}
        height={1280}
      />

      <Composition
        id="Promotion"
        component={PromoAssembler}
        durationInFrames={180}
        fps={30}
        width={promoDefaults.width}
        height={promoDefaults.height}
        defaultProps={promoDefaults}
        calculateMetadata={({ props }) => {
          const p = props as PromoAssemblerProps;
          return {
            durationInFrames: Math.max(
              1,
              p.scenes.reduce((total, scene) => total + scene.durationInFrames, 0)
            ),
            width: p.width,
            height: p.height,
          };
        }}
      />

      {/* ====== 一键成片入口：录屏专用 ====== */}
      <Composition
        id="OneClick"
        component={AutoZoom}
        durationInFrames={oneClickDefaults.durationInFrames}
        fps={oneClickDefaults.fps}
        width={oneClickDefaults.width}
        height={oneClickDefaults.height}
        defaultProps={oneClickDefaults}
        calculateMetadata={({ props }) => {
          const p = props as OneClickProps;
          return {
            durationInFrames: Math.max(1, Math.round(p.durationInFrames || 300)),
            fps: p.fps || 30,
            width: p.width || 1280,
            height: p.height || 720,
          };
        }}
      />

      {/* ====== 下面两个是早期 demo，保留备查 ====== */}
      <Composition
        id="AutoZoom"
        component={AutoZoom}
        durationInFrames={DURATION}
        fps={FPS}
        width={WIDTH}
        height={HEIGHT}
        defaultProps={{
          videoSrc: staticFile("demo.mp4"),
          clicks: demoClicks,
          scale: 1.8,
          zoomIn: 14,
          hold: 30,
          zoomOut: 18,
          showRipple: true,
          subtitles: demoSubtitles,
          fontSize: 42,
        }}
      />
      <Composition
        id="Final"
        component={AutoZoom}
        durationInFrames={251}
        fps={FPS}
        width={WIDTH}
        height={HEIGHT}
        defaultProps={{
          videoSrc: staticFile("demo_voice.mp4"),
          clicks: finalClicks,
          scale: 1.8,
          zoomIn: 14,
          hold: 28,
          zoomOut: 18,
          showRipple: true,
          subtitles: [
            { s: 0, e: 141, t: "这是一段测试语音，用来验证自动生成字幕的功能。" },
            { s: 141, e: 246, t: "今天我们来学习，怎么用后期加字幕。" },
          ],
          fontSize: 44,
        }}
      />
    </>
  );
};
