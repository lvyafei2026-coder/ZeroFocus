// 共享类型定义

/** 一次缩放触发：f = 帧号，x/y = 画面内像素坐标（按 width/height 画布） */
export type Click = { f: number; x: number; y: number };

/** 一条字幕：s/e = 起止帧，t = 文字 */
export type Subtitle = { s: number; e: number; t: string };

/** 一键成片传给 Remotion 的完整 props */
export type OneClickProps = {
  videoSrc: string;
  fps: number;
  width: number;
  height: number;
  durationInFrames: number;
  clicks: Click[];
  subtitles: Subtitle[];
  scale: number;
  fontSize: number;
  zoomIn: number;
  hold: number;
  zoomOut: number;
  showRipple: boolean;
};
