#!/usr/bin/env node
/**
 * 一键成片：录屏 mp4 → 自动字幕（黑底白字）+ 点击自动缩放 → 输出 -成片.mp4
 *
 * 用法：
 *   node scripts/oneclick.mjs                 # 自动取 recordDir 里最新的录屏
 *   node scripts/oneclick.mjs "D:\a.mp4"      # 指定文件
 *   node scripts/oneclick.mjs --no-sub        # 跳过字幕识别（快速出片）
 *   node scripts/oneclick.mjs --no-zoom       # 只加字幕，不做缩放
 */
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "out");
const PUBLIC_DIR = path.join(ROOT, "public");
// 渲染中间帧目录：优先 config.json 的 tempDir，否则系统临时目录（不写死盘符）
const TMP_DIR = (() => {
  try {
    let c = JSON.parse(fs.readFileSync(path.join(ROOT, "config.json"), "utf8"));
    if (c.tempDir) return c.tempDir;
  } catch {}
  return path.join(os.tmpdir(), "remotion-workstudio");
})();

// ---------- 配置 ----------
const USER_DATA = path.join(ROOT, "user_data");
const DEFAULTS = {
  // 用户视频统一放项目内 user_data/videos；config.json 的 recordDir 可覆盖
  recordDir: path.join(USER_DATA, "videos"),
  // browser 留空 -> 由 Remotion 自动探测系统 Chrome/Edge；也可在 config.json 指定
  browser: "",
  scale: 1.75,
  fontSize: 44,
  zoomIn: 14,
  hold: 30,
  zoomOut: 20,
  maxChars: 18,
  subtitles: true,
  zoom: true,
  concurrency: 4,
};
const cfg = { ...DEFAULTS };
const cfgPath = path.join(ROOT, "config.json");
if (fs.existsSync(cfgPath)) {
  try {
    const loaded = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    // 空字符串字段 = 自动探测，不要覆盖默认值
    for (const k of Object.keys(loaded)) {
      if (loaded[k] !== "" && loaded[k] !== null && loaded[k] !== undefined) cfg[k] = loaded[k];
    }
  } catch {
    console.warn("[配置] config.json 解析失败，使用默认值");
  }
}
// 兼容回退：未显式配置 recordDir 时，若 user_data/videos 为空但旧 Videos 目录已有视频，继续用旧目录
if (!cfg.recordDir || cfg.recordDir === DEFAULTS.recordDir) {
  const legacy = path.join(os.homedir(), "Videos");
  const isProjectVideo = (f) => /\.(mp4|mkv|mov)$/i.test(f) && !f.includes("-成片") && !f.includes("-底片");
  const newHas = fs.existsSync(cfg.recordDir) && fs.readdirSync(cfg.recordDir).some(isProjectVideo);
  if (!newHas && fs.existsSync(legacy) && fs.readdirSync(legacy).some(isProjectVideo)) {
    cfg.recordDir = legacy;
  }
}
fs.mkdirSync(cfg.recordDir, { recursive: true });

// ---------- 参数 ----------
const argv = process.argv.slice(2);
// --clicks-file <json>：用操作台手动打的缩放点，取代自动匹配点击记录
let clicksFile = null;
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--clicks-file" && argv[i + 1]) {
    clicksFile = path.resolve(argv[i + 1]);
    argv.splice(i, 2);
    break;
  }
}
const flags = new Set(argv.filter((a) => a.startsWith("--")));
const positional = argv.filter((a) => !a.startsWith("--"));
if (flags.has("--no-sub")) cfg.subtitles = false;
if (flags.has("--no-zoom")) cfg.zoom = false;
// --base：渲染无字幕底片（供后续单独烧字幕用），输出 *-底片.mp4
const isBase = flags.has("--base");
if (isBase) cfg.subtitles = false;

// ---------- 小工具 ----------
const log = (s) => console.log(s);
const step = (n, s) => console.log(`\n[${n}] ${s}`);
const fmt = (s) => {
  const m = Math.floor(s / 60);
  return m > 0 ? `${m}分${String(Math.round(s % 60)).padStart(2, "0")}秒` : `${s.toFixed(1)}秒`;
};

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd: ROOT,
    encoding: "utf8",
    shell: process.platform === "win32",
    ...opts,
  });
  return { ok: r.status === 0, out: (r.stdout || "") + (r.stderr || ""), status: r.status };
}

/**
 * 找能跑语音识别的 python（必须能 import faster_whisper）。
 * 只在真正需要生成字幕时调用；重渲底片、烧录字幕都不需要 python。
 */
function findWhisperPython() {
  const cands = [];
  if (cfg.python) cands.push(cfg.python);
  cands.push(
    path.join(ROOT, "runtime", "python", "python.exe"), // 安装脚本下载的绿色 Python 优先
    path.join(ROOT, ".venv", "Scripts", "python.exe"),  // 兼容旧版 venv
    "python",
    "py"
  );
  const tried = [];
  for (const c of cands) {
    if (c.includes("\\") && !fs.existsSync(c)) {
      tried.push(`${c}（不存在）`);
      continue;
    }
    const r = spawnSync(c, ["-c", "import faster_whisper"], { encoding: "utf8", shell: false });
    if (r.status === 0) return c;
    tried.push(`${c}（缺 faster_whisper）`);
  }
  console.error("这台机器上找不到装了 faster-whisper 的 Python，无法自动识别字幕。");
  console.error("已经尝试：\n    " + tried.join("\n    "));
  console.error("修法：`<python.exe> -m pip install faster-whisper av`，再把路径写进 config.json 的 python 字段。");
  console.error("或者加 --no-sub 跳过识别（已有字幕稿时也能直接出片）。");
  return null;
}

/** 找 ffprobe（PATH 里优先，其次常见安装位置） */
function findFfprobe() {
  if (cfg.ffprobe && fs.existsSync(cfg.ffprobe)) return cfg.ffprobe;
  // 项目内置 bin/ 优先（安装脚本下载）
  const local = path.join(ROOT, "bin", process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
  if (fs.existsSync(local)) return local;
  const r = spawnSync("ffprobe", ["-version"], { encoding: "utf8", shell: false });
  if (r.status === 0) return "ffprobe";
  return null;
}

/** 用 ffprobe 读视频参数（不依赖 python） */
function probeVideo(file) {
  const ffprobe = findFfprobe();
  if (!ffprobe) return null;
  const r = spawnSync(
    ffprobe,
    ["-v", "error", "-select_streams", "v:0",
     "-show_entries", "stream=width,height,r_frame_rate,nb_frames,duration",
     "-show_entries", "format=duration", "-of", "json", file],
    { encoding: "utf8", cwd: ROOT }
  );
  if (r.status !== 0) return null;
  let j;
  try {
    j = JSON.parse(r.stdout);
  } catch {
    return null;
  }
  const s = (j.streams || [])[0];
  if (!s) return null;
  const [num, den] = String(s.r_frame_rate || "30/1").split("/").map(Number);
  const fps = den ? num / den : num || 30;
  const duration = parseFloat(s.duration) || parseFloat((j.format || {}).duration) || 0;
  let frames = parseInt(s.nb_frames, 10);
  if (!Number.isFinite(frames) || frames <= 0) frames = Math.max(1, Math.round(duration * fps));
  return { width: s.width, height: s.height, fps: Math.round(fps * 1000) / 1000, duration, frames };
}

/** 在配置目录里找最新的录屏文件 */
function findLatestVideo() {
  const exts = new Set([".mp4", ".mkv", ".flv", ".mov"]);
  const dir = cfg.recordDir;
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((f) => exts.has(path.extname(f).toLowerCase()))
    .filter((f) => !f.includes("-成片") && !f.includes("-底片"))
    .map((f) => {
      const p = path.join(dir, f);
      return { p, mtime: fs.statSync(p).mtimeMs };
    })
    .sort((a, b) => b.mtime - a.mtime);
  return files.length ? files[0].p : null;
}


/** 渲染并实时回显，同时把完整输出存到 out/render.log（失败时排查用） */
function renderAsync(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: ROOT,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, TEMP: TMP_DIR, TMP: TMP_DIR, TMPDIR: TMP_DIR },
    });
    let log = "";
    const capture = (buf, isErr) => {
      const s = buf.toString("utf8");
      log += s;
      (isErr ? process.stderr : process.stdout).write(s);
    };
    child.stdout?.on("data", (b) => capture(b, false));
    child.stderr?.on("data", (b) => capture(b, true));
    child.on("error", (e) => {
      log += `\n[spawn 失败] ${e.message}\n`;
      fs.writeFileSync(path.join(OUT_DIR, "render.log"), log, "utf8");
      resolve(-1);
    });
    child.on("close", (code) => {
      fs.writeFileSync(path.join(OUT_DIR, "render.log"), log, "utf8");
      resolve(code);
    });
  });
}

// ---------- 主流程 ----------
async function main() {
  const tAll = Date.now();
  log("╔══════════════════════════════════════════╗");
  log("║   一键成片：字幕 + 自动缩放              ║");
  log("╚══════════════════════════════════════════╝");

  step(1, "定位录屏文件");
  let video = positional[0] ? path.resolve(positional[0]) : findLatestVideo();
  if (!video || !fs.existsSync(video)) {
    console.error(`没找到视频。请把 mp4 拖到这个脚本上，或在操作台页面点「一键成片」/ 检查 config.json 的 recordDir。`);
    process.exit(1);
  }
  const st = fs.statSync(video);
  log(`    ${video}`);
  log(`    ${(st.size / 1024 / 1024).toFixed(1)} MB | 录制于 ${new Date(st.mtimeMs).toLocaleString("zh-CN")}`);

  step(2, "读取视频参数");
  let probed = probeVideo(video);
  if (!probed) {
    // 兜底：ffprobe 不可用时退回 python 版 probe.py
    const pyAny = spawnSync("python", ["-c", "import av"], { encoding: "utf8", shell: false });
    if (pyAny.status === 0) {
      const pr = spawnSync("python", [path.join(ROOT, "scripts", "probe.py"), video], {
        encoding: "utf8",
        cwd: ROOT,
      });
      if (pr.status === 0) {
        try {
          probed = JSON.parse(pr.stdout.trim());
        } catch {}
      }
    }
    if (!probed) {
      console.error("读取视频参数失败：找不到可用的 ffprobe（装了 ffmpeg 但没加进 PATH？）");
      process.exit(1);
    }
  }
  log(
    `    ${probed.width}x${probed.height} | ${probed.fps}fps | 时长 ${fmt(probed.duration)} | ${probed.frames} 帧`
  );

  // 录制起点 = 文件最后写入时间 - 时长（OBS 停录即落盘）
  const videoStart = st.mtimeMs / 1000 - probed.duration;
  log(`    推算录制起点：${new Date(videoStart * 1000).toLocaleTimeString("zh-CN")}`);

  step(3, "识别字幕");
  const subPath = path.join(OUT_DIR, "subtitles.json");
  let cues = [];
  if (!cfg.subtitles) {
    log("    已跳过（--no-sub）");
  } else {
    const py = findWhisperPython();
    if (!py) {
      log("    跳过识别，本次只出画面（字幕留空）");
    } else {
      const t0 = Date.now();
      const r = spawnSync(
        py,
        [path.join(ROOT, "gen_subtitles.py"), video, "--out", subPath, "--max-chars", String(cfg.maxChars)],
        { stdio: "inherit", cwd: ROOT }
      );
      if (r.status === 0 && fs.existsSync(subPath)) {
        cues = JSON.parse(fs.readFileSync(subPath, "utf8"));
        log(`    完成，用时 ${((Date.now() - t0) / 1000).toFixed(0)}s，${cues.length} 条`);
      } else {
        log("    识别失败，本次只出画面（字幕留空）");
      }
    }
  }
  const subtitles = cues.map((c) => ({
    s: Math.max(0, Math.round(c.start * probed.fps)),
    e: Math.min(probed.frames - 1, Math.max(1, Math.round(c.end * probed.fps))),
    t: c.text,
  }));

  step(4, "读取缩放点");
  let clicks, reason;
  if (clicksFile && fs.existsSync(clicksFile)) {
    clicks = JSON.parse(fs.readFileSync(clicksFile, "utf8"));
    // 过滤越界点，按帧排序
    clicks = clicks
      .filter((c) => c.f >= 0 && c.f <= probed.frames - 1)
      .sort((a, b) => a.f - b.f);
    reason = `使用操作台打点 ${clicks.length} 个（${clicksFile}）`;
  } else {
    clicks = [];
    reason = "未传 --clicks-file，本次不缩放（缩放在操作台页面上打点）";
  }
  log(`    ${reason}`);
  if (!clicks.length) log("    （无点击数据时只加字幕，画面不缩放）");

  step(5, "准备素材");
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(PUBLIC_DIR, { recursive: true });
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const publicVideo = path.join(PUBLIC_DIR, "input.mp4");
  const ffmpeg = path.join(ROOT, "node_modules", "@remotion", "compositor-win32-x64-msvc", "ffmpeg.exe");

  // OBS 默认 8 秒才一个关键帧，Remotion 每抽一帧都要往回解码几百帧 —— 又慢又容易崩。
  // 长视频先转成每 0.5 秒一个关键帧，抽帧速度能快 5~10 倍。
  if (probed.duration > 45 && fs.existsSync(ffmpeg)) {
    log("    转码中（加密关键帧，抽帧提速 5~10 倍，约 1 分钟）...");
    const t0 = Date.now();
    const r = spawnSync(
      ffmpeg,
      [
        "-y", "-i", video,
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "18",
        "-g", "15", "-keyint_min", "15", "-sc_threshold", "0",
        "-c:a", "aac", "-b:a", "128k",
        "-loglevel", "error",
        publicVideo,
      ],
      { stdio: ["ignore", "ignore", "inherit"] }
    );
    if (r.status !== 0 || !fs.existsSync(publicVideo)) {
      log("    转码失败，退回直接复制（渲染会慢一些）");
      fs.copyFileSync(video, publicVideo);
    } else {
      log(`    转码完成，用时 ${((Date.now() - t0) / 1000).toFixed(0)}s`);
    }
  } else {
    if (fs.existsSync(publicVideo)) fs.unlinkSync(publicVideo);
    fs.copyFileSync(video, publicVideo);
    log("    已复制到 public/input.mp4");
  }

  const props = {
    videoSrc: "input.mp4",
    fps: probed.fps,
    width: probed.width,
    height: probed.height,
    durationInFrames: probed.frames,
    clicks,
    subtitles,
    scale: cfg.scale,
    fontSize: cfg.fontSize,
    zoomIn: cfg.zoomIn,
    hold: cfg.hold,
    zoomOut: cfg.zoomOut,
    showRipple: true,
  };
  const propsPath = path.join(OUT_DIR, "props.json");
  fs.writeFileSync(propsPath, JSON.stringify(props, null, 2), "utf8");

  const suffix = isBase ? "-底片" : "-成片";
  const outFile = path.join(path.dirname(video), path.basename(video, path.extname(video)) + suffix + ".mp4");
  log(`    输出：${outFile}`);

  step(6, "渲染中（分段渲染，中断了重跑会接着做）");
  const baseArgs = [
    path.join(ROOT, "node_modules", "@remotion", "cli", "remotion-cli.js"),
    "render",
    "src/index.ts",
    "OneClick",
    `--props=${propsPath}`,
    `--concurrency=${cfg.concurrency}`,
  ];
  if (fs.existsSync(cfg.browser)) baseArgs.push(`--browser-executable=${cfg.browser}`);
  // 输出比例：1 = 原分辨率；0.6667 = 720p，渲染时间省一半
  if (cfg.outputScale && cfg.outputScale !== 1) baseArgs.push(`--scale=${cfg.outputScale}`);

  const SEG = cfg.segmentFrames || 600;
  const segDir = path.join(OUT_DIR, "seg");
  fs.mkdirSync(segDir, { recursive: true });

  // 分段复用必须校验输入一致性：换了视频、改了缩放点或缩放参数，旧分段一律作废。
  // 否则会把别的视频的片段直接拼进成片（曾出现 2 秒测试片产出 20 秒底片）。
  const vStat = fs.statSync(video);
  const segSig = JSON.stringify({
    video: path.resolve(video),
    size: vStat.size,
    mtime: Math.round(vStat.mtimeMs),
    frames: probed.frames,
    seg: SEG,
    outputScale: cfg.outputScale || 1,
    zoomParams: { scale: cfg.scale, zoomIn: cfg.zoomIn, hold: cfg.hold, zoomOut: cfg.zoomOut },
    clicks,
  });
  const sigFile = path.join(segDir, "signature.json");
  let oldSig = "";
  try {
    oldSig = fs.readFileSync(sigFile, "utf8").trim();
  } catch {
    /* 没有签名 = 老版本遗留，视为过期 */
  }
  if (oldSig !== segSig) {
    const stale = fs.readdirSync(segDir).filter((f) => f.startsWith("seg-") || f === "list.txt");
    if (stale.length) log(`    输入或参数有变化，作废 ${stale.length} 个旧分段`);
    for (const f of stale) {
      try {
        fs.unlinkSync(path.join(segDir, f));
      } catch {
        /* 占用中忽略 */
      }
    }
    fs.writeFileSync(sigFile, segSig, "utf8");
  }

  const segFiles = [];
  const totalSegs = Math.ceil(probed.frames / SEG);

  for (let i = 0; i < totalSegs; i++) {
    const s = i * SEG;
    const e = Math.min(probed.frames - 1, s + SEG - 1);
    const segFile = path.join(segDir, `seg-${String(i).padStart(3, "0")}.mp4`);
    segFiles.push(segFile);
    if (fs.existsSync(segFile) && fs.statSync(segFile).size > 4096) {
      log(`    第 ${i + 1}/${totalSegs} 段已完成，跳过`);
      continue;
    }
    log(`    第 ${i + 1}/${totalSegs} 段：${s}-${e} 帧`);
    const code = await renderAsync([...baseArgs, segFile, `--frames=${s}-${e}`]);
    if (code !== 0 || !fs.existsSync(segFile)) {
      console.error(`\n第 ${i + 1} 段失败。已完成的段都保留着，修好问题后重跑会从这里继续。`);
      console.error(`完整报错：${path.join(OUT_DIR, "render.log")}`);
      process.exit(1);
    }
  }

  if (segFiles.length === 1) {
    fs.copyFileSync(segFiles[0], outFile);
  } else {
    log("    拼接各段...");
    const listPath = path.join(segDir, "list.txt");
    fs.writeFileSync(
      listPath,
      segFiles.map((f) => `file '${f.replace(/\\/g, "/")}'`).join("\n"),
      "utf8"
    );
    const r = spawnSync(
      ffmpeg,
      ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", "-loglevel", "error", outFile],
      { stdio: ["ignore", "ignore", "inherit"] }
    );
    if (r.status !== 0 || !fs.existsSync(outFile)) {
      console.error("拼接失败，尝试重新编码拼接...");
      spawnSync(
        ffmpeg,
        ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-c:a", "aac", "-loglevel", "error", outFile],
        { stdio: ["ignore", "ignore", "inherit"] }
      );
    }
  }

  if (!fs.existsSync(outFile)) {
    console.error("渲染结束但没有产出文件，检查 out/seg 目录。");
    process.exit(1);
  }

  // 补回原音轨：组件里的 Video 是 muted（为提速），段文件本身无声音。
  // 画面时长与原片一致，直接把原片音轨无损复制过来即可。
  log("    补回原音轨...");
  const withAudio = path.join(path.dirname(outFile), "_withaudio.mp4");
  const ra = spawnSync(
    ffmpeg,
    [
      "-y", "-i", outFile, "-i", video,
      "-map", "0:v:0", "-map", "1:a:0",
      "-c", "copy", "-movflags", "+faststart",
      "-loglevel", "error", withAudio,
    ],
    { stdio: ["ignore", "ignore", "inherit"] }
  );
  if (ra.status === 0 && fs.existsSync(withAudio)) {
    fs.unlinkSync(outFile);
    fs.renameSync(withAudio, outFile);
    log("    音轨已恢复");
  } else {
    if (fs.existsSync(withAudio)) fs.unlinkSync(withAudio);
    console.warn("    警告：音轨合成失败，成片可能是静音。原片有声音的话请手动检查。");
  }

  const size = fs.statSync(outFile).size / 1024 / 1024;
  log("\n══════════════════════════════════════════");
  log(`  完成！总用时 ${((Date.now() - tAll) / 1000).toFixed(0)}s`);
  log(`  ${outFile}`);
  log(`  ${size.toFixed(1)} MB | ${subtitles.length} 条字幕 | ${clicks.length} 次缩放`);
  log("══════════════════════════════════════════");

  spawnSync("explorer.exe", ["/select,", outFile], { stdio: "ignore" });
}

main().catch((e) => {
  console.error("\n出错了：", e.message);
  process.exit(1);
});
