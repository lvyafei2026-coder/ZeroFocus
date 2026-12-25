# -*- coding: utf-8 -*-
"""
ZeroFocus · 本机 Voicebox 配音客户端

调用本机已安装并运行的 Voicebox（默认 http://127.0.0.1:17493）：
  - available()      探测服务是否在运行
  - list_profiles()  读取 Voicebox 里用户建好的音色档案（预设 / 克隆 / 设计）
  - history()        读取已生成的语音历史（可用于缓存复用，避免重复合成）
  - submit()         只提交生成任务、不等待结果（便于一次性把整篇旁白排进队列）
  - status()/audio() 查询单个任务状态 / 下载音频
  - synthesize()     用指定档案生成一段语音并保存为 wav

仅通过 HTTP 调用，不打包 Voicebox 的任何二进制或模型。
端口可在 config.json 中配置：{"voicebox": {"port": 17493}}
"""
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request

DEFAULT_PORT = 17493


def _port():
    try:
        import paths
        cfg = paths.CFG.get("voicebox") or {}
        return int(cfg.get("port") or DEFAULT_PORT)
    except Exception:
        return DEFAULT_PORT


def _base():
    return "http://127.0.0.1:%d" % _port()


def _request(method, path, body=None, timeout=10, raw=False):
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(_base() + path, data=data, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        payload = resp.read()
    if raw:
        return payload
    text = payload.decode("utf-8", "replace")
    # 部分接口（如 /generate/{id}/status）返回 SSE 形式的单行 "data: {...}"
    if not text.lstrip().startswith("{") and "data:" in text:
        for line in text.splitlines():
            if line.startswith("data:"):
                text = line[5:].strip()
                break
    return json.loads(text)


def available(timeout=1.5):
    try:
        h = _request("GET", "/health", timeout=timeout)
        return h.get("status") == "healthy"
    except Exception:
        return False


def list_profiles(timeout=3):
    """返回 [{id, name, language, voice_type, engine}]；服务不可用时返回 []"""
    try:
        data = _request("GET", "/profiles", timeout=timeout)
    except Exception:
        return []
    items = data if isinstance(data, list) else (data.get("profiles") or [])
    out = []
    for p in items:
        if not isinstance(p, dict) or not p.get("id"):
            continue
        out.append({
            "id": p["id"],
            "name": p.get("name") or "未命名音色",
            "language": p.get("language") or "",
            "voice_type": p.get("voice_type") or "",
            "engine": p.get("default_engine") or p.get("preset_engine") or "",
        })
    return out


def history(limit=50, timeout=10, offset=0, profile_id=None):
    """返回 Voicebox 生成历史（倒序）；服务不可用时返回 []。每条含 id/profile_id/text/status/duration/audio_path。

    注意：Voicebox 单页 limit 过大（实测 >=120）会直接 500，需要小页 + offset 翻页。
    """
    try:
        data = _request("GET", "/history?" + _history_qs(limit, offset, profile_id), timeout=timeout)
    except Exception:
        return []
    items = data.get("items") if isinstance(data, dict) else data
    return items if isinstance(items, list) else []


def _history_qs(limit, offset, profile_id=None):
    qs = "limit=%d&offset=%d" % (int(limit), int(offset))
    if profile_id:
        qs += "&profile_id=" + urllib.parse.quote(str(profile_id))
    return qs


def history_all(profile_id=None, max_items=600, page=50, timeout=10):
    """翻页读取全部历史（小页避免 500）；返回 (items, total)。"""
    out = []
    total = None
    while len(out) < max_items:
        n = min(int(page), max_items - len(out))
        try:
            data = _request("GET", "/history?" + _history_qs(n, len(out), profile_id), timeout=timeout)
        except Exception:
            break
        if isinstance(data, dict):
            items = data.get("items") or []
            if total is None and data.get("total") is not None:
                try:
                    total = int(data.get("total"))
                except Exception:
                    total = None
        else:
            items = data if isinstance(data, list) else []
        if not items:
            break
        out.extend(items)
        if len(items) < n:
            break
        if total is not None and len(out) >= total:
            break
    return out, (total if total is not None else len(out))


def active(timeout=5):
    """返回当前正在排队/生成的任务数（downloads / generations）。"""
    try:
        return _request("GET", "/tasks/active", timeout=timeout)
    except Exception:
        return {}


def submit(profile_id, text, language="zh", model_size=None, engine=None, timeout=60):
    """只提交生成任务并返回 generation_id，不等待生成完成；方便把多篇文本一次性排进 Voicebox 队列。"""
    body = {
        "profile_id": profile_id,
        "text": text,
        "language": language or "zh",
        "normalize": True,
    }
    if model_size:
        body["model_size"] = model_size
    if engine:
        body["engine"] = engine
    try:
        g = _request("POST", "/generate", body, timeout=timeout)
    except urllib.error.URLError as e:
        raise RuntimeError("无法连接本机 Voicebox（%s）：%s。请先打开 Voicebox 并保持运行。" % (_base(), e.reason))
    gid = g.get("id")
    if not gid:
        raise RuntimeError("Voicebox 未返回任务 id")
    return gid


def status(generation_id, timeout=15):
    """查询单个生成任务状态。"""
    return _request("GET", "/generate/%s/status" % generation_id, timeout=timeout)


def audio(generation_id, timeout=120):
    """下载已生成任务的音频字节（wav）。"""
    return _request("GET", "/audio/%s" % generation_id, timeout=timeout, raw=True)


def wait_audio(generation_id, out_wav, timeout=600, cb=None, poll=0.35):
    """等待单个任务完成并下载音频，返回时长（秒）。"""
    t0 = time.time()
    st = {}
    while True:
        st = status(generation_id)
        s = st.get("status")
        if cb:
            cb(s, st)
        if s in ("completed", "error", "failed"):
            break
        if time.time() - t0 > timeout:
            raise RuntimeError("Voicebox 生成超时")
        time.sleep(poll)
    if st.get("status") != "completed":
        raise RuntimeError("Voicebox 生成失败：%s" % (st.get("error") or st.get("status")))
    raw = audio(generation_id)
    with open(out_wav, "wb") as f:
        f.write(raw)
    return float(st.get("duration") or 0)


def synthesize(profile_id, text, out_wav, language="zh", timeout=600, cb=None):
    """用 Voicebox 音色档案生成一段语音，写入 out_wav（24kHz 单声道 wav），返回时长（秒）"""
    gid = submit(profile_id, text, language=language)
    return wait_audio(gid, out_wav, timeout=timeout, cb=cb)
