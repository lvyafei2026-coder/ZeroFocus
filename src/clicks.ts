// 兼容旧版 demo 的常量与示例数据；新流程的类型见 types.ts
export type { Click } from "./types";
import type { Click } from "./types";

export const FPS = 30;
export const WIDTH = 1280;
export const HEIGHT = 720;
export const DURATION = 655; // 21.83s * 30

// demo 用的模拟点击（演示连续推近/拉远效果）
export const demoClicks: Click[] = [
  { f: 60, x: 430, y: 330 },
  { f: 150, x: 820, y: 410 },
  { f: 240, x: 640, y: 280 },
  { f: 330, x: 300, y: 480 },
  { f: 420, x: 900, y: 300 },
  { f: 510, x: 640, y: 400 },
];
