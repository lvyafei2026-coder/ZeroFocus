const { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, net: electronNet } = require("electron");
const { spawn, execFile } = require("node:child_process");
const net = require("node:net");
const path = require("node:path");
const fs = require("node:fs");
const http = require("node:http");
const { Readable } = require("node:stream");
const { pipeline } = require("node:stream/promises");

let mainWindow = null;
let pythonProcess = null;
let servicePort = null;
let shuttingDown = false;
let logStream = null;

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) app.quit();

const isWindows = process.platform === "win32";
const projectRoot = app.isPackaged
  ? path.join(process.resourcesPath, "app")
  : path.resolve(__dirname, "..");

function findPython() {
  const candidates = [
    process.env.ZEROFOCUS_PYTHON,
    path.join(projectRoot, ".venv", "Scripts", "python.exe"),
    path.join(projectRoot, "runtime", "python", "python.exe"),
    path.join(projectRoot, ".venv", "bin", "python"),
    "python",
  ].filter(Boolean);

  return candidates.find((candidate) =>
    candidate === "python" || fs.existsSync(candidate)
  ) || "python";
}

function reservePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : null;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function waitForService(port, timeoutMs = 30000) {
  const startedAt = Date.now();

  return new Promise((resolve, reject) => {
    const check = () => {
      if (!pythonProcess || pythonProcess.exitCode !== null) {
        reject(new Error("Python 服务在启动过程中退出，请检查 ZeroFocus 日志。"));
        return;
      }

      const request = http.get(
        { hostname: "127.0.0.1", port, path: "/", timeout: 1200 },
        (response) => {
          response.resume();
          resolve();
        }
      );

      request.on("error", () => {
        if (Date.now() - startedAt >= timeoutMs) {
          reject(new Error("等待 Python 服务启动超时。"));
        } else {
          setTimeout(check, 300);
        }
      });

      request.on("timeout", () => request.destroy());
    };

    check();
  });
}

function startPythonService() {
  return new Promise(async (resolve, reject) => {
    try {
      servicePort = await reservePort();
      const python = findPython();
      const serverScript = path.join(projectRoot, "console", "server.py");

      if (!fs.existsSync(serverScript)) {
        throw new Error(`找不到 Python 服务入口：${serverScript}`);
      }

      const logDir = path.join(app.getPath("userData"), "logs");
      fs.mkdirSync(logDir, { recursive: true });
      logStream = fs.createWriteStream(path.join(logDir, "desktop-service.log"), { flags: "a" });

      pythonProcess = spawn(python, [serverScript], {
        cwd: projectRoot,
        env: {
          ...process.env,
          ZEROFOCUS_PORT: String(servicePort),
          PYTHONIOENCODING: "utf-8",
          PYTHONUTF8: "1",
        },
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"],
      });

      pythonProcess.stdout.pipe(logStream, { end: false });
      pythonProcess.stderr.pipe(logStream, { end: false });

      pythonProcess.once("error", (error) => {
        if (!shuttingDown) reject(new Error(`无法启动 Python：${error.message}`));
      });

      pythonProcess.once("exit", (code) => {
        if (!shuttingDown && mainWindow && !mainWindow.isDestroyed()) {
          dialog.showErrorBox(
            "ZeroFocus 服务已停止",
            `本地处理服务意外退出（退出码：${code ?? "未知"}）。请查看日志：${path.join(logDir, "desktop-service.log")}`
          );
        }
      });

      await waitForService(servicePort);
      resolve();
    } catch (error) {
      reject(error);
    }
  });
}

function stopPythonService() {
  if (!pythonProcess || pythonProcess.exitCode !== null) return;

  const child = pythonProcess;
  pythonProcess = null;

  if (isWindows && child.pid) {
    execFile("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }, () => {});
  } else {
    child.kill("SIGTERM");
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1080,
    minHeight: 720,
    backgroundColor: "#171717",
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.once("ready-to-show", () => mainWindow.show());
  mainWindow.on("closed", () => {
    mainWindow = null;
  });

  const rendererUrl = process.env.ZEROFOCUS_RENDERER_URL;
  if (rendererUrl) {
    mainWindow.loadURL(rendererUrl);
  } else {
    mainWindow.loadFile(path.join(projectRoot, "desktop", "renderer-dist", "index.html"));
  }

  // 防止页面被导航离开应用（例如点击本地服务上的视频地址时整窗跳进播放器）
  const appOrigin = rendererUrl ? new URL(rendererUrl).origin : "";
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (rendererUrl) {
      try {
        if (new URL(url).origin === appOrigin) return;
      } catch {
        /* fallthrough */
      }
    } else if (url.startsWith("file://")) {
      return;
    }
    event.preventDefault();
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    // 仅第三方 http(s) 链接交给系统浏览器，其余一律不另开窗口
    if (/^https?:\/\//i.test(url) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });
}

ipcMain.handle("desktop:get-info", () => ({
  version: app.getVersion(),
  platform: process.platform,
  servicePort,
  packaged: app.isPackaged,
}));

// 在系统文件管理器中定位文件（例如拼接完成的成片）；传入目录则直接打开目录
ipcMain.handle("desktop:open-path", async (_event, target) => {
  try {
    if (typeof target !== "string" || !target.trim()) return { ok: false, err: "路径为空" };
    if (fs.existsSync(target)) {
      const stat = fs.statSync(target);
      if (stat.isFile()) {
        shell.showItemInFolder(target);
        return { ok: true };
      }
      const err = await shell.openPath(target);
      return err ? { ok: false, err } : { ok: true };
    }
    return { ok: false, err: "文件不存在" };
  } catch (error) {
    return { ok: false, err: String(error && error.message ? error.message : error) };
  }
});

// 下载本地服务上的文件：弹出「另存为」对话框，流式写入磁盘，避免用 <a download> 直接导航离开页面
ipcMain.handle("desktop:save-url", async (_event, payload) => {
  try {
    const rawUrl = String(payload?.url || "");
    const parsed = new URL(rawUrl);
    if (!/^https?:$/.test(parsed.protocol) || !["127.0.0.1", "localhost"].includes(parsed.hostname)) {
      return { ok: false, err: "仅支持保存本地服务上的文件" };
    }
    const rawName = String(payload?.filename || "download").replace(/[\\/:*?"<>|]/g, "_").trim() || "download";
    const ext = path.extname(rawName).slice(1).toLowerCase();
    const filters = ext === "mp4"
      ? [{ name: "MP4 视频", extensions: ["mp4"] }]
      : ext === "srt"
        ? [{ name: "SRT 字幕", extensions: ["srt"] }]
        : ext === "wav"
          ? [{ name: "WAV 音频", extensions: ["wav"] }]
          : undefined;
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: "保存文件",
      defaultPath: path.join(app.getPath("downloads"), rawName),
      filters,
    });
    if (canceled || !filePath) return { ok: false, canceled: true };
    const res = await electronNet.fetch(parsed.toString());
    if (!res.ok || !res.body) return { ok: false, err: `下载失败：HTTP ${res.status}` };
    await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(filePath));
    return { ok: true, path: filePath };
  } catch (error) {
    return { ok: false, err: String(error && error.message ? error.message : error) };
  }
});

app.on("second-instance", () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

function isTrustedMediaRequest(webContents, origin, details) {
  if (!mainWindow || webContents !== mainWindow.webContents || details?.isMainFrame === false) {
    return false;
  }

  const mediaTypes = details?.mediaTypes;
  if (Array.isArray(mediaTypes) && mediaTypes.length > 0 && !mediaTypes.includes("audio")) {
    return false;
  }

  const requestedUrl = String(origin || "");
  if (requestedUrl.startsWith("file://")) return true;

  const rendererUrl = process.env.ZEROFOCUS_RENDERER_URL;
  if (!rendererUrl) return false;

  try {
    return new URL(requestedUrl).origin === new URL(rendererUrl).origin;
  } catch {
    return false;
  }
}

app.whenReady().then(async () => {
  if (!hasSingleInstanceLock) return;
  // Remove Electron default File / Edit / View / Window menu from desktop windows.
  // Allow audio capture only from the main renderer (packaged file:// or the exact
  // configured Vite development origin); never grant media access to other windows.
  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    const origin = details?.requestingUrl || details?.securityOrigin || webContents.getURL();
    callback(permission === "media" && isTrustedMediaRequest(webContents, origin, details));
  });
  session.defaultSession.setPermissionCheckHandler((webContents, permission, requestingOrigin, details) => {
    return permission === "media" && isTrustedMediaRequest(webContents, requestingOrigin, details);
  });

  Menu.setApplicationMenu(null);
  try {
    await startPythonService();
    createWindow();
  } catch (error) {
    dialog.showErrorBox("ZeroFocus 启动失败", error.message);
    shuttingDown = true;
    stopPythonService();
    app.quit();
  }

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0 && servicePort) createWindow();
  });
});

app.on("before-quit", () => {
  shuttingDown = true;
  stopPythonService();
  if (logStream) logStream.end();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
