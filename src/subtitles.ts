// 兼容旧版 demo 的字幕数据；新流程由 out/subtitles.json 自动注入
export type { Subtitle } from "./types";
import type { Subtitle } from "./types";

export const demoSubtitles: Subtitle[] = [
  { s: 0, e: 141, t: "这是一段测试语音，用来验证自动生成字幕的功能。" },
  { s: 141, e: 246, t: "今天我们来学习，怎么用后期加字幕。" },
];
