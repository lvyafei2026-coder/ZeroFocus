# -*- coding: utf-8 -*-
"""
ZeroFocus · 本机 Voicebox 配音客户端

调用本机已安装并运行的 Voicebox（默认 http://127.0.0.1:17493）：
  - available()      探测服务是否在运行
  - list_profiles()  读取 Voicebox 里用户建好的音色档案（预设 / 克隆 / 设计）
  - synthesize()     用指定档案生成一段语音并保存为 wav

仅通过 HTTP 调用，不打包 Voicebox 的任何二进制或模型。
端口可在 config.json 中配置：{"voicebox": {"port": 17493}}
"""
import json
import os
import time
import urllib.error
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


def synthesize(profile_id, text, out_wav, language="zh", timeout=600, cb=None):
    """用 Voicebox 音色档案生成一段语音，写入 out_wav（24kHz 单声道 wav），返回时长（秒）"""
    try:
        g = _request("POST", "/generate", {
            "profile_id": profile_id,
            "text": text,
            "language": language or "zh",
            "normalize": True,
        }, timeout=60)
    except urllib.error.URLError as e:
        raise RuntimeError("无法连接本机 Voicebox（%s）：%s。请先打开 Voicebox 并保持运行。" % (_base(), e.reason))
    gid = g.get("id")
    if not gid:
        raise RuntimeError("Voicebox 未返回任务 id")
    t0 = time.time()
    st = {}
    while True:
        st = _request("GET", "/generate/%s/status" % gid, timeout=15)
        status = st.get("status")
        if status in ("completed", "error", "failed"):
            break
        if time.time() - t0 > timeout:
            raise RuntimeError("Voicebox 生成超时")
        time.sleep(0.25)
    if st.get("status") != "completed":
        raise RuntimeError("Voicebox 生成失败：%s" % (st.get("error") or st.get("status")))
    raw = _request("GET", "/audio/%s" % gid, timeout=120, raw=True)
    with open(out_wav, "wb") as f:
        f.write(raw)
    return float(st.get("duration") or 0)
