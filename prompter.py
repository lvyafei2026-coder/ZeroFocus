# -*- coding: utf-8 -*-
"""
口播提词器 · 桌面悬浮条（音乐播放器样式）

特性：
  - 无边框、始终置顶、吸附屏幕底部、圆角、条外背景全透明（Windows 键色透明）
  - 歌词式平滑滚动，当前行高亮，上下各留两行上下文
  - 播放/暂停、速度、字号、编辑稿、收起、退出
  - 稿子与网页版共用 user_data/prompter/prompter.txt，改动会实时同步
  - 单实例：已经在跑时再次启动会直接退出
  - 由 console/server.py 启动时自动拉起（也可单独 python prompter.py）
"""
import os, sys, json, socket, time, threading
import tkinter as tk
from tkinter import font as tkfont

BASE = os.path.dirname(os.path.abspath(__file__))
if BASE not in sys.path:
    sys.path.insert(0, BASE)
import paths as _paths
OUT = _paths.prompter_dir()   # 提词条数据统一放 user_data/prompter（与后端一致）
TXT_PATH = os.path.join(OUT, "prompter.txt")
CFG_PATH = os.path.join(OUT, "prompter.json")
LOCK_PATH = os.path.join(OUT, "prompter.lock")   # 单实例锁：里面只有一个 pid

KEY = "#010203"      # 透明键色（这几个像素会被抠成透明，点击也会穿透）
BAR = "#0f1216"      # 条底色
PANEL = "#8a94a6"    # 按钮底
PANEL_ON = "#232b36"
LINE = "#2a3240"
FG = "#f2f6fc"
FG1 = "#a9b5c6"
FG2 = "#5f6a7a"
ACC = "#35d0a5"
ACC_DIM = "#1b6b55"

ROWS = 4
PAD_TOP = 22
GAP = 8
RADIUS = 22

DEFAULT_TEXT = """把口播稿粘贴到这里，一行一句，逗号长句会自动折行。

录音时它会像歌词一样从下往上滚，当前正在念的那一行会亮起来。

点右边的 ✎ 可以改稿，点 ▾ 收起成一条细条，点 ✕ 退出。
提词条背后的内容完全透明，不会挡住你在做什么。"""

SPEEDS = [0.25, 0.4, 0.55, 0.75, 1.0]
SIZES = [18, 20, 22, 24, 26, 28, 32, 36]


def pid_alive(pid):
    """Windows 下判断某个 pid 是否还活着（用于单实例锁）"""
    try:
        import ctypes
        k = ctypes.windll.kernel32
        h = k.OpenProcess(0x1000, False, int(pid))   # PROCESS_QUERY_LIMITED_INFORMATION
        if not h:
            return False
        try:
            code = ctypes.c_ulong()
            if k.GetExitCodeProcess(h, ctypes.byref(code)):
                return code.value == 259             # STILL_ACTIVE
            return False
        finally:
            k.CloseHandle(h)
    except Exception:
        return False


def single_instance():
    """锁文件 + 进程存活判断。已在跑返回 None。

    不用端口锁：探测连接会在服务端留下 TIME_WAIT，强杀后短时间内 bind 失败，
    导致「刚关掉却再也起不来」。
    """
    os.makedirs(OUT, exist_ok=True)
    pid = 0
    try:
        with open(LOCK_PATH, encoding="utf-8") as f:
            pid = int((f.read() or "0").strip() or 0)
    except Exception:
        pid = 0
    if pid and pid != os.getpid() and pid_alive(pid):
        return None
    try:
        with open(LOCK_PATH, "w", encoding="utf-8") as f:
            f.write(str(os.getpid()))
    except Exception:
        pass
    return True


def load_cfg():
    try:
        with open(CFG_PATH, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return {}


def save_cfg(d):
    try:
        os.makedirs(OUT, exist_ok=True)
        with open(CFG_PATH, "w", encoding="utf-8") as f:
            json.dump(d, f, ensure_ascii=False)
    except Exception:
        pass


def read_text():
    try:
        with open(TXT_PATH, encoding="utf-8") as f:
            return f.read()
    except Exception:
        return DEFAULT_TEXT


def write_text(t):
    try:
        os.makedirs(OUT, exist_ok=True)
        with open(TXT_PATH, "w", encoding="utf-8") as f:
            f.write(t)
    except Exception:
        pass


def rrect(c, x1, y1, x2, y2, r, fill, outline="", width=1, tags=""):
    """平滑多边形圆角矩形"""
    pts = [
        x1 + r, y1, x2 - r, y1, x2, y1,
        x2, y1 + r, x2, y2 - r, x2, y2,
        x2 - r, y2, x1 + r, y2, x1, y2,
        x1, y2 - r, x1, y1 + r, x1, y1,
    ]
    return c.create_polygon(
        pts, smooth=True, splinesteps=18,
        fill=fill, outline=outline or fill, width=width, tags=tags,
    )


class Prompter:
    def __init__(self, root):
        self.root = root
        cfg = load_cfg()
        self.text = read_text()
        self.fs = int(cfg.get("fs", 24))
        self.speed = float(cfg.get("speed", 0.4))
        self.scroll = 0.0
        self.min_scroll = 0.0
        self.playing = False
        self.compact = False
        self.hover = None
        self.last = time.time()
        self.txt_mtime = self._mtime()

        self.sw = root.winfo_screenwidth()
        self.sh = root.winfo_screenheight()
        self.W = max(900, min(1460, self.sw - 140))
        self.H = self._full_h()
        self.Hc = 78

        root.overrideredirect(True)
        root.attributes("-topmost", True)
        root.attributes("-alpha", 0.84)
        try:
            root.wm_attributes("-transparentcolor", KEY)
        except Exception:
            pass
        root.configure(bg=KEY)

        self.cv = tk.Canvas(root, width=self.W, height=self.H, bg=KEY,
                            highlightthickness=0, bd=0)
        self.cv.pack(fill="both", expand=True)

        self.lh = int(round(self.fs * 1.5))
        self.text_left = 104
        self.text_right = self.W - 268
        self.armed = False        # 关闭按钮的「确认」状态（防误触）
        self.recompute()
        self.place()

        # 事件
        self.cv.bind("<MouseWheel>", self.on_wheel)
        self.cv.bind("<Button-1>", self.on_click)
        self.cv.bind("<Motion>", self.on_motion)
        self.cv.bind("<Leave>", lambda e: self.set_hover(None))
        root.bind("<space>", lambda e: self.toggle())
        # 不绑 ESC 关闭：提词条一旦抢到焦点，随手按 ESC 就会把它关掉，只剩右上角 ✕ 才关
        root.bind("<Up>", lambda e: self.nudge(-1))
        root.bind("<Down>", lambda e: self.nudge(1))

        self.draw_ui()
        self.draw_text()
        self.root.after(33, self.tick)
        self.root.after(1000, self.watch_file)

    # ---------- 尺寸与位置 ----------
    def _full_h(self):
        lh = int(round(self.fs * 1.5))
        return PAD_TOP + ROWS * lh + 14

    def place(self):
        h = self.Hc if self.compact else self.H
        x = (self.sw - self.W) // 2
        y = self.sh - h - 56          # 56 ≈ 任务栏高度 + 留白
        self.root.geometry(f"{self.W}x{h}+{x}+{y}")

    # ---------- 文本 ----------
    def recompute(self):
        fam = "Microsoft YaHei UI"
        self.fnt = tkfont.Font(family=fam, size=-self.fs)
        self.fnt_b = tkfont.Font(family=fam, size=-self.fs, weight="bold")
        self.lh = int(round(self.fs * 1.5))
        self.H = self._full_h()
        maxw = max(120, self.text_right - self.text_left)
        out = []
        for para in self.text.split("\n"):
            p = para.rstrip()
            if not p.strip():
                continue        # 空行不占行位：4 行窗口要全部用来放字
            line = ""
            for ch in p:
                if self.fnt.measure(line + ch) <= maxw:
                    line += ch
                else:
                    out.append(line)
                    line = ch
            out.append(line)
        self.lines = out
        self.max_scroll = max(0, len(out) - ROWS + 1)   # 让最后一行也能走到朗读行
        self.scroll = max(self.min_scroll, min(self.scroll, self.max_scroll))

    def _mtime(self):
        try:
            return os.path.getmtime(TXT_PATH)
        except Exception:
            return 0

    def watch_file(self):
        m = self._mtime()
        if m and m != self.txt_mtime:
            self.txt_mtime = m
            new = read_text()
            if new != self.text:
                self.text = new
                self.recompute()
                self.draw_ui()
                self.draw_text()
        self.root.after(1200, self.watch_file)

    # ---------- 绘制 ----------
    def btn_layout(self):
        """从右往左排按钮，返回 [(key, label, x1, y1, x2, y2)]"""
        armed = getattr(self, "armed", False)
        spec = [
            ("close", "确认关闭" if armed else "✕", 66 if armed else 34),
            ("collapse", "▾", 34),
            ("edit", "✎", 34),
            ("sizep", "A+", 38),
            ("sizem", "A−", 38),
            ("speed", f"{self.speed:g}×", 52),
        ]
        y1 = (self.Hc if self.compact else self.H) // 2 - 15
        y2 = y1 + 30
        x = self.W - 20
        out = []
        for key, label, w in spec:
            out.append((key, label, x - w, y1, x, y2))
            x -= w + GAP
        return out, x - 8

    def draw_ui(self):
        c = self.cv
        c.delete("ui")
        h = self.Hc if self.compact else self.H
        self.cv.configure(height=h)

        rrect(c, 2, 2, self.W - 2, h - 2, RADIUS, BAR, LINE, tags="ui")

        # 播放/暂停圆钮
        cx, cy, r = 56, h // 2, 24
        c.create_oval(cx - r, cy - r, cx + r, cy + r,
                      fill=ACC if self.playing else PANEL_ON,
                      outline=ACC_DIM, width=1, tags="ui")
        if self.playing:
            c.create_rectangle(cx - 8, cy - 9, cx - 3, cy + 9, fill=BAR, outline="", tags="ui")
            c.create_rectangle(cx + 3, cy - 9, cx + 8, cy + 9, fill=BAR, outline="", tags="ui")
        else:
            c.create_polygon(cx - 6, cy - 10, cx + 11, cy, cx - 6, cy + 10,
                             fill=BAR, outline="", tags="ui")

        # 顶部进度
        bar_x1, bar_x2, bar_y = 30, self.W - 30, 9
        c.create_line(bar_x1, bar_y, bar_x2, bar_y, fill="#222a36", width=3, tags="ui")
        span = (self.max_scroll - self.min_scroll) or 1
        ratio = max(0.0, min(1.0, (self.scroll - self.min_scroll) / span))
        if ratio > 0:
            c.create_line(bar_x1, bar_y, bar_x1 + (bar_x2 - bar_x1) * ratio, bar_y,
                          fill=ACC, width=3, tags="ui")

        # 右侧按钮
        btns, text_right = self.btn_layout()
        self.text_right = max(300, text_right)
        for key, label, x1, y1, x2, y2 in btns:
            hot = self.hover == key
            rrect(c, x1, y1, x2, y2, 8,
                  "#2b3441" if hot else PANEL_ON,
                  "#3a4553" if hot else "#232b36", tags="ui")
            c.create_text((x1 + x2) / 2, (y1 + y2) / 2, text=label,
                          fill=FG if hot else FG1,
                          font=("Microsoft YaHei UI", -12), tags="ui")
        self.btns = btns

        if self.compact:
            c.delete("dyn")
            c.create_text(self.text_left, h // 2, anchor="w", text="提词条已收起 · 点 ▸ 展开",
                          fill=FG1, font=("Microsoft YaHei UI", -14), tags="dyn")
        else:
            self.draw_text()

    def draw_text(self):
        if self.compact:
            return
        c = self.cv
        c.delete("dyn")
        center = self.scroll + 2
        top = PAD_TOP
        for i, line in enumerate(self.lines):
            if not line:
                continue
            y = top + (i - self.scroll) * self.lh + self.lh / 2
            if y < top - self.lh * 0.6 or y > self.H - 12:
                continue
            d = abs(i - center)
            if d < 0.55:
                color, font = FG, self.fnt_b
            elif d < 1.55:
                color, font = FG1, self.fnt
            else:
                color, font = FG2, self.fnt
            c.create_text(self.text_left, y, anchor="w", text=line,
                          fill=color, font=font, tags="dyn")

        # 底部计数
        cur = int(min(len(self.lines), max(1, center + 1)))
        c.create_text(self.W - 20, self.H - 12, anchor="e",
                      text=f"{cur}/{len(self.lines)}", fill=FG2,
                      font=("Microsoft YaHei UI", -10), tags="dyn")

    # ---------- 交互 ----------
    def set_hover(self, key):
        if self.hover != key:
            self.hover = key
            self.cv.configure(cursor="hand2" if key else "")
            self.draw_ui()

    def hit(self, x, y):
        if not self.compact:
            if 30 <= x <= 82 and abs(y - self.H // 2) <= 26:
                return "play"
        else:
            if 30 <= x <= 82 and abs(y - self.Hc // 2) <= 26:
                return "play"
        for key, label, x1, y1, x2, y2 in getattr(self, "btns", []):
            if x1 <= x <= x2 and y1 <= y <= y2:
                return key
        return None

    def on_motion(self, e):
        self.set_hover(self.hit(e.x, e.y))

    def disarm(self):
        """3 秒内没再点「确认关闭」，就退回普通状态"""
        if getattr(self, "armed", False):
            self.armed = False
            self.draw_ui()

    def on_click(self, e):
        k = self.hit(e.x, e.y)
        if k:
            log(f"click {k}")   # 只记按钮点击，便于排查误关
        if k and k != "close" and getattr(self, "armed", False):
            self.disarm()
        if k == "play":
            self.toggle()
        elif k == "close":
            # 防误触：第一次点只进入「确认关闭」状态，3 秒内再点一次才真的关
            if getattr(self, "armed", False):
                self.root.destroy()
            else:
                self.armed = True
                self.draw_ui()
                self.root.after(3000, self.disarm)
        elif k == "collapse":
            self.compact = not self.compact
            self.place()
            self.draw_ui()
        elif k == "edit":
            self.open_editor()
        elif k == "sizep":
            self.set_size(+1)
        elif k == "sizem":
            self.set_size(-1)
        elif k == "speed":
            self.cycle_speed()
        else:
            self.toggle()

    def on_wheel(self, e):
        self.nudge(-1 if e.delta > 0 else 1)

    def nudge(self, d):
        if self.playing:
            self.playing = False
            self.draw_ui()
        self.scroll = max(self.min_scroll, min(float(self.max_scroll), self.scroll + d))
        self.draw_text()
        self.draw_ui()

    def toggle(self):
        if self.max_scroll and self.scroll >= self.max_scroll:
            self.scroll = 0
        self.playing = not self.playing
        self.last = time.time()
        self.draw_ui()
        self.draw_text()

    def set_size(self, step):
        try:
            i = SIZES.index(self.fs)
        except ValueError:
            i = SIZES.index(min(SIZES, key=lambda s: abs(s - self.fs)))
        i = max(0, min(len(SIZES) - 1, i + step))
        if SIZES[i] == self.fs:
            return
        span = (self.max_scroll - self.min_scroll) or 1
        ratio = (self.scroll - self.min_scroll) / span
        self.fs = SIZES[i]
        self.recompute()
        self.scroll = self.min_scroll + ratio * (self.max_scroll - self.min_scroll)
        self.place()
        self.draw_ui()
        self.draw_text()
        save_cfg({"fs": self.fs, "speed": self.speed})

    def cycle_speed(self):
        i = SPEEDS.index(min(SPEEDS, key=lambda s: abs(s - self.speed)))
        self.speed = SPEEDS[(i + 1) % len(SPEEDS)]
        self.draw_ui()
        save_cfg({"fs": self.fs, "speed": self.speed})

    # ---------- 编辑窗 ----------
    def open_editor(self):
        win = tk.Toplevel(self.root)
        win.title("口播稿 · 关闭窗口即保存")
        w, h = 900, 620
        win.geometry(f"{w}x{h}+{(self.sw - w) // 2}+{(self.sh - h) // 2}")
        win.attributes("-topmost", True)
        win.configure(bg="#15191f")

        txt = tk.Text(win, wrap="word", font=("Microsoft YaHei UI", 12),
                      bg="#0f1216", fg=FG, insertbackground=FG,
                      relief="flat", padx=14, pady=12, spacing1=2, spacing3=6)
        txt.pack(fill="both", expand=True, padx=14, pady=14)
        txt.insert("1.0", self.text)

        bar = tk.Frame(win, bg="#15191f")
        bar.pack(fill="x", padx=14, pady=(0, 14))

        def save(rewind=True):
            self.apply_text(txt.get("1.0", "end-1c") if txt.winfo_exists() else self.text,
                            rewind=rewind)
            try: win.destroy()
            except Exception: pass

        def close_save(e=None):
            # 直接关窗 / ESC / Ctrl+S 都按「保存」处理，避免辛苦敲的稿子丢掉
            save(rewind=False)

        mk = lambda t, cmd, fg=FG: tk.Button(
            bar, text=t, command=cmd, bg="#232b36", fg=fg,
            activebackground="#2f3947", activeforeground=FG,
            relief="flat", padx=16, pady=6, font=("Microsoft YaHei UI", 10), cursor="hand2")
        mk("取消", win.destroy).pack(side="right", padx=(8, 0))
        mk("保存", lambda: save(True), "#8ef0cd").pack(side="right")
        tk.Label(bar, text="一行一句，空行会被跳过；点「保存」或直接关窗都算保存（Ctrl+S 同效）",
                 bg="#15191f", fg="#7b8697", font=("Microsoft YaHei UI", 9)).pack(side="left")

        win.protocol("WM_DELETE_WINDOW", close_save)
        win.bind("<Escape>", close_save)
        win.bind("<Control-s>", close_save)
        win.bind("<Control-S>", close_save)
        txt.focus_set()

    def apply_text(self, t, rewind=True):
        """把新稿子落盘并立刻刷新提词条（编辑窗与外部改文件共用）"""
        if t is not None and t != self.text:
            self.text = t
            write_text(t)
            self.txt_mtime = self._mtime()
        self.recompute()
        if rewind:
            self.scroll = self.min_scroll
            self.playing = False
        self.place()
        self.draw_ui()
        self.draw_text()

    # ---------- 主循环 ----------
    def tick(self):
        now = time.time()
        dt = min(0.2, now - self.last)
        self.last = now
        if self.playing and not self.compact:
            self.scroll += self.speed * dt
            if self.scroll >= self.max_scroll:
                self.scroll = float(self.max_scroll)
                self.playing = False
                self.draw_ui()
            self.draw_text()
        self.root.after(33, self.tick)


def log(msg):
    """pythonw 没有控制台，出错只能自己写日志（out/prompter.log）"""
    try:
        os.makedirs(OUT, exist_ok=True)
        with open(os.path.join(OUT, "prompter.log"), "a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%H:%M:%S')} [{os.getpid()}] {msg}\n")
    except Exception:
        pass


def main():
    if single_instance() is None:
        log("已有实例在跑，退出")
        return
    log("启动")
    try:
        os.makedirs(OUT, exist_ok=True)
        if not os.path.exists(TXT_PATH):
            write_text(DEFAULT_TEXT)
        root = tk.Tk()
        root.title("口播提词器")
        root.report_callback_exception = lambda *a: log("回调异常: " + repr(a))
        root.bind("<Destroy>", lambda e: log(f"Destroy 事件 widget={e.widget!r}"))   # 临时诊断
        root.protocol("WM_DELETE_WINDOW", lambda: log("收到 WM_DELETE_WINDOW"))      # 临时诊断
        Prompter(root)
        log("窗口已创建，进入主循环")
        root.mainloop()
        log("主循环结束（窗口被关掉）")
    except Exception:
        import traceback
        log("崩溃:\n" + traceback.format_exc())


if __name__ == "__main__":
    main()
