# -*- coding: utf-8 -*-
"""
统一路径解析层：所有脚本从这里读路径，避免硬编码到某台机器。

用户数据全部集中在项目根的 user_data/ 下，与程序代码分离：
  user_data/videos/     原片、底片、成片、字幕稿、拼接/GIF 输出
  user_data/images/     覆盖图片 + 拼接封面图
  user_data/gif/        GIF 生成器素材图片
  user_data/audio/      录音 / 上传音频
  user_data/edits/      按项目隔离的编辑数据（clicks/cuts/overlays/audio）
  user_data/prompter/   提词条稿子 / 配置 / 单实例锁
  user_data/cache/      模型缓存、缩略图、任务 spec 等可再生产物

优先级：
  ffmpeg/ffprobe : 项目内 bin/  -> 系统 PATH -> config.json 覆盖
  视频目录       : config.json recordDir -> user_data/videos（兼容回退旧目录）
  模型缓存       : config.json hfCache -> user_data/cache/hf
  临时目录       : config.json tempDir -> 系统临时目录/remotion-workstudio

安装脚本 安装.bat 会把绿色版 Python/ffmpeg 放进 bin/ 并生成 config.json。
"""
import os
import sys
import json

ROOT = os.path.dirname(os.path.abspath(__file__))
USER_DATA = os.path.join(ROOT, "user_data")   # 所有用户数据的唯一根目录


def user_sub(*parts):
    """user_data 下的子目录路径（自动创建）。子目录名统一在此收口。"""
    d = os.path.join(USER_DATA, *parts)
    os.makedirs(d, exist_ok=True)
    return d


def videos_dir():
    """用户视频：user_data/videos。"""
    return user_sub("videos")


def images_dir():
    """覆盖图片 + 拼接封面：user_data/images。"""
    return user_sub("images")


def gif_dir():
    """GIF 素材图片：user_data/gif。"""
    return user_sub("gif")


def audio_dir():
    """录音 / 上传音频：user_data/audio。"""
    return user_sub("audio")


def edits_dir():
    """按项目隔离的编辑数据：user_data/edits。"""
    return user_sub("edits")


def prompter_dir():
    """提词条稿子/配置/锁：user_data/prompter。"""
    return user_sub("prompter")


def cache_dir():
    """可再生的缓存产物：user_data/cache。"""
    return user_sub("cache")


# 安装脚本把第三方依赖装到 runtime/site-packages（免 venv 方案）。
# 所有脚本都 import 本模块，在这里统一注入，确保 faster_whisper / av 等可被 import。
_SITE = os.path.join(ROOT, "runtime", "site-packages")
if os.path.isdir(_SITE) and _SITE not in sys.path:
    sys.path.insert(0, _SITE)
    os.environ["PYTHONPATH"] = _SITE + os.pathsep + os.environ.get("PYTHONPATH", "")


def _load_config():
    p = os.path.join(ROOT, "config.json")
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


CFG = _load_config()


def _win_path(v):
    """展开 ~ 与环境变量，兼容 Windows 反斜杠。"""
    if not v:
        return v
    return os.path.expandvars(os.path.expanduser(str(v)))


# ---------- ffmpeg / ffprobe ----------
def _find_bin(name):
    """项目内 bin/ 优先，其次 PATH。name 如 ffmpeg.exe"""
    local = os.path.join(ROOT, "bin", name)
    if os.path.exists(local):
        return local
    # PATH 探测
    from shutil import which
    found = which(name)
    if found:
        return found
    # 无扩展名时（Linux/Mac）也试一次
    return which(os.path.splitext(name)[0])


def ffmpeg():
    override = _win_path(CFG.get("ffmpeg"))
    if override and os.path.exists(override):
        return override
    exe = "ffmpeg.exe" if os.name == "nt" else "ffmpeg"
    return _find_bin(exe) or os.path.join(ROOT, "bin", exe)


def ffprobe():
    override = _win_path(CFG.get("ffprobe"))
    if override and os.path.exists(override):
        return override
    exe = "ffprobe.exe" if os.name == "nt" else "ffprobe"
    return _find_bin(exe) or os.path.join(ROOT, "bin", exe)


def ff_bin_dir():
    """ffmpeg 所在目录（burn_subtitles 需要 BIN 目录拼 ffmpeg.exe）。"""
    return os.path.dirname(ffmpeg())


# ---------- 视频目录 ----------
def video_dir():
    """用户视频工程目录：默认 user_data/videos；显式配置优先；兼容旧目录已有数据。"""
    configured = _win_path(CFG.get("recordDir"))
    if configured:
        os.makedirs(configured, exist_ok=True)
        return configured
    target = videos_dir()
    # 兼容回退：新目录为空，但旧位置（系统 Videos / 项目 videos）已有工程文件时继续用旧位置，
    # 避免升级后看不到之前的视频。一旦新目录里有内容，就只用新目录。
    if not _has_project_files(target):
        for legacy in (
            os.path.join(os.path.expanduser("~"), "Videos"),
            os.path.join(ROOT, "videos"),
        ):
            if os.path.isdir(legacy) and _has_project_files(legacy):
                return legacy
    return target


def _has_project_files(d):
    """目录里是否存在本工具的工程文件（原片/底片/成片/字幕稿）。"""
    if not os.path.isdir(d):
        return False
    suffixes = ("-底片.mp4", "-成片.mp4", "-字幕稿.srt", ".mp4", ".mkv", ".mov")
    try:
        return any(f.endswith(suffixes) for f in os.listdir(d))
    except OSError:
        return False


# ---------- 模型缓存 ----------
def hf_cache():
    configured = _win_path(CFG.get("hfCache"))
    if configured:
        return configured
    return user_sub("cache", "hf")


# ---------- 临时目录 ----------
def temp_dir():
    configured = _win_path(CFG.get("tempDir"))
    if configured:
        os.makedirs(configured, exist_ok=True)
        return configured
    import tempfile
    local = os.path.join(tempfile.gettempdir(), "remotion-workstudio")
    os.makedirs(local, exist_ok=True)
    return local


# ---------- 浏览器 ----------
def browser():
    configured = _win_path(CFG.get("browser"))
    if configured and os.path.exists(configured):
        return configured
    if os.name == "nt":
        candidates = [
            os.path.join(os.environ.get("ProgramFiles", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("ProgramFiles(x86)", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("LOCALAPPDATA", ""), "Google", "Chrome", "Application", "chrome.exe"),
            os.path.join(os.environ.get("ProgramFiles", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
            os.path.join(os.environ.get("ProgramFiles(x86)", ""), "Microsoft", "Edge", "Application", "msedge.exe"),
        ]
        for c in candidates:
            if c and os.path.exists(c):
                return c
    return ""


if __name__ == "__main__":
    print("ROOT       =", ROOT)
    print("USER_DATA  =", USER_DATA)
    print("ffmpeg     =", ffmpeg())
    print("ffprobe    =", ffprobe())
    print("video_dir  =", video_dir())
    print("images_dir =", images_dir())
    print("gif_dir    =", gif_dir())
    print("audio_dir  =", audio_dir())
    print("edits_dir  =", edits_dir())
    print("prompter   =", prompter_dir())
    print("cache_dir  =", cache_dir())
    print("hf_cache   =", hf_cache())
    print("temp_dir   =", temp_dir())
    print("browser    =", browser())
