# -*- coding: utf-8 -*-
"""
ZeroFocus · 素材成片 · SVG 矢量解析

素材只收 SVG 源文件：不调用视觉模型，直接读 SVG 的图层结构（Inkscape 图层 / data-name / id），
再用无头浏览器量出每个分组的真实包围盒，得到一份「场景图」：

  - head   ：<defs> / <style> 等不直接显示的定义，内联到渲染用 <svg> 里（渐变、滤镜、字体子集）
  - under  ：背景层（底色 / 网格 / 纹理 / 装饰），始终垫在画面底层
  - over   ：顶层叠加（暗角 / 光斑），始终盖在最上层
  - blocks ：其余图层；若一个图层里并排放着多个并列单元（card-01、node-02…），自动摊平为多个分组
             （连接线、箭头等无编号的小组并入相邻单元），按「从上到下、从左到右」的阅读顺序排好

渲染时（src/promo/RebuildFilm.tsx）把 SVG 原样内联进 <svg>，逐分组做矢量入场与高亮，
画面里的每一根线条、每一个字都来自 SVG 源文件本身，不做任何位图裁剪或重绘。
"""
import os
import re
import io
import json
import time
import glob
import html as _html
import shutil
import hashlib
import tempfile
import subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
try:
    import paths as _paths
except Exception:  # 独立运行时（测试脚本）没有 paths 也能工作
    _paths = None

NO_WINDOW = 0x08000000 if os.name == "nt" else 0

BLOCK_KINDS = ("title", "card", "banner", "chips", "decor")
BLOCK_TONES = ("primary", "accent", "neutral")
MAX_BLOCKS = 24

# 并列单元的分组 id 约定：card-01 / node-02 / chain-step-03 / handoff-1 / step-1 / panel-2 / item-1 / col-1
UNIT_ID_RE = re.compile(r"(?:^|[-_])(card|node|handoff|panel|unit)[-_]\d+$", re.I)

# ---------------------------------------------------------------- 轻量 XML 切片


class Node(object):
    __slots__ = ("tag", "attrs", "raw", "inner", "children")

    def __init__(self, tag, attrs):
        self.tag = tag
        self.attrs = attrs
        self.raw = ""
        self.inner = ""
        self.children = []

    def get(self, key, default=""):
        return self.attrs.get(key, default)


_TOK = re.compile(
    r"<!--.*?-->|<!\[CDATA\[.*?\]\]>|<\?.*?\?>|<!DOCTYPE[^>]*>"
    r"|</\s*([A-Za-z_][\w:.\-]*)\s*>"
    r"|<([A-Za-z_][\w:.\-]*)((?:\"[^\"]*\"|'[^']*'|[^>\"'])*?)(/?)>",
    re.S | re.I,
)
_ATTR = re.compile(r"([A-Za-z_:][\w:.\-]*)\s*=\s*(?:\"([^\"]*)\"|'([^']*)')")


def _attrs(raw):
    out = {}
    for m in _ATTR.finditer(raw or ""):
        val = m.group(2) if m.group(2) is not None else m.group(3)
        out[m.group(1)] = _html.unescape(val or "")
    return out


def _parse_nodes(src):
    """把一段 SVG 片段切成顶层节点列表，节点保留原始字符串切片（raw / inner）。"""
    root = Node("#root", {})
    stack = [(root, 0, 0)]
    for m in _TOK.finditer(src):
        close_tag = m.group(1)
        if close_tag:
            tag = close_tag.lower()
            hit = -1
            for i in range(len(stack) - 1, 0, -1):
                if stack[i][0].tag == tag:
                    hit = i
                    break
            if hit < 0:
                continue
            node, start, inner_start = stack[hit]
            node.raw = src[start:m.end()]
            node.inner = src[inner_start:m.start()]
            stack[hit - 1][0].children.append(node)
            del stack[hit:]
            continue
        open_tag = m.group(2)
        if not open_tag or open_tag.startswith("!"):
            continue  # 注释 / CDATA / 声明
        tag = open_tag.lower()
        node = Node(tag, _attrs(m.group(3)))
        if m.group(4):  # 自闭合
            node.raw = m.group(0)
            node.inner = ""
            stack[-1][0].children.append(node)
            continue
        stack.append((node, m.start(), m.end()))
    return root.children


def _iter_children(src):
    """解析 src 里的顶层节点并返回 Node 列表（_parse_nodes 的对外包装）。"""
    return _parse_nodes(src)


def _find_root(src):
    """返回 (svg_attrs, inner)。"""
    m = re.search(r"<svg\b((?:\"[^\"]*\"|'[^']*'|[^>\"'])*?)(/?)>", src, re.S | re.I)
    if not m:
        raise ValueError("不是有效的 SVG 文件（缺少 <svg> 根节点）")
    attrs = _attrs(m.group(1))
    if m.group(2):
        return attrs, ""
    end = src.lower().rfind("</svg>")
    if end < 0:
        raise ValueError("SVG 文件不完整（缺少 </svg>）")
    return attrs, src[m.end():end]


def _plain(fragment):
    """去掉标签、还原实体，得到纯文本。"""
    text = re.sub(r"<[^>]+>", "", fragment or "")
    text = _html.unescape(text)
    return re.sub(r"\s+", " ", text).strip()


_TEXT_RE = re.compile(r"<text\b((?:\"[^\"]*\"|'[^']*'|[^>\"'])*?)(/?)>(.*?)</text>", re.S | re.I)


def _texts(markup):
    """收集片段里的 <text>：[(纯文本, 字号 or 0)]。"""
    out = []
    for m in _TEXT_RE.finditer(markup or ""):
        text = _plain(m.group(3))
        if not text:
            continue
        attrs = _attrs(m.group(1))
        size = 0.0
        raw_size = attrs.get("font-size") or ""
        sm = re.search(r"font-size\s*:\s*([\d.]+)", attrs.get("style") or "")
        if not raw_size and sm:
            raw_size = sm.group(1)
        try:
            size = float(re.match(r"\s*([\d.]+)", raw_size).group(1)) if raw_size else 0.0
        except (AttributeError, ValueError):
            size = 0.0
        out.append((text, size))
    return out


# ---------------------------------------------------------------- 清洗（渲染时会内联进页面，去掉脚本能力）

_DANGEROUS = [
    (re.compile(r"<script\b.*?</script\s*>", re.S | re.I), ""),
    (re.compile(r"<script\b[^>]*/>", re.I), ""),
    (re.compile(r"<foreignObject\b.*?</foreignObject\s*>", re.S | re.I), ""),
    (re.compile(r"\son[a-z]+\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+)", re.I), ""),
    (re.compile(r"(href|xlink:href)\s*=\s*(\"|')\s*javascript:[^\"']*\2", re.I), 'href="#"'),
]


def _sanitize(markup):
    out = markup or ""
    for pat, rep in _DANGEROUS:
        out = pat.sub(rep, out)
    return out


# ---------------------------------------------------------------- 图层角色与分组


def _layer_role(node):
    """顶层图层角色：over（顶层叠加）/ under（背景）/ content（参与编排的内容图层）。"""
    ident = (node.get("id") or "").lower()
    name = node.get("data-name") or node.get("inkscape:label") or ""
    key = ident + " " + name
    if ident in ("sec-overlay", "overlay", "vignette") or re.search(r"暗角|顶层|overlay|vignette", key, re.I):
        return "over"
    if re.search(r"页眉|页脚|角标|^(?:sec-)?meta(?:-|$)|header-meta", key, re.I):
        return "over"
    if re.search(r"背景|底色|网格|纹理|电路装饰|柔光|(?:^|[\s\-_])(?:bg|backdrop|grid|decor)(?:$|[\s\-_\d])", key, re.I) or ident in ("sec-bg", "sec-bgart", "sec-decor", "sec-grid"):
        return "under"
    return "content"


def _layer_name(node):
    return (node.get("data-name") or node.get("inkscape:label") or node.get("id") or "").strip()


def _is_unit(node):
    return node.tag == "g" and bool(node.get("id") or node.get("data-name") or node.get("inkscape:label"))


def _has_text(node):
    return bool(_texts(node.raw or node.inner))


def _can_flatten(node):
    """图层/分组是否可以摊平成多个单元：自身没有会随摊平丢失的呈现属性。"""
    if node.tag != "g":
        return False
    for key in ("transform", "opacity", "filter", "clip-path", "mask", "style"):
        if (node.get(key) or "").strip():
            return False
    return True


def _unit_kids(node):
    return [c for c in node.children if _is_unit(c) and UNIT_ID_RE.search(c.get("id") or "")]


class _Block(object):
    def __init__(self, nodes, unit=None):
        self.nodes = list(nodes)
        self.unit = unit

    def markup(self):
        return "".join(n.raw for n in self.nodes)


def _split_group(group, depth=0):
    """把一个图层/分组拆成若干 Block：有 ≥2 个并列编号单元时摊平（连接线等散件并入下一个单元）。"""
    kids = [c for c in group.children]
    units = _unit_kids(group) if (depth < 3 and _can_flatten(group)) else []
    if len(units) >= 2:
        blocks = []
        pending = []
        for c in kids:
            if c in units:
                if len(_unit_kids(c)) >= 2 and _can_flatten(c) and depth < 3:
                    sub = _split_group(c, depth + 1)
                else:
                    sub = [_Block([c], c)]
                if sub:
                    sub[0].nodes = pending + sub[0].nodes
                    pending = []
                    blocks.extend(sub)
            elif c.tag in ("title", "desc", "defs", "style", "metadata", "sodipodi:namedview"):
                continue
            else:
                pending.append(c)
        if pending:
            if blocks:
                blocks[-1].nodes.extend(pending)
            else:
                return [_Block([group], None)]
        return blocks
    return [_Block([group], None)]


def _clean_name(name):
    """把图层名整理成可读的短名：去掉「标题区：」「节点 01 ·」这类前缀。"""
    text = re.sub(r"\s+", " ", name or "").strip()
    text = re.sub(r"^(?:节点|角色|卡片|步骤|阶段|单元|分块)\s*\d+\s*[·:：.\-]?\s*", "", text)
    text = re.sub(r"^(?:人工衔接|交接|连接线|流程箭头|图标)\s*\d*\s*[·:：]?\s*", lambda m: "" if m.group(0).strip() else m.group(0), text)
    text = re.sub(r"^(?:标题区|页眉|页脚|中部|顶部|底部|左卡|右卡|左侧面板|右侧面板|分节[一二三四五六七八九\d]*|结论条|对比条|顶层)\s*[：:]\s*", "", text)
    return text.strip(" ·:：") or (name or "").strip()


def _guess_kind(ident, name, text_count):
    key = (ident + " " + name).lower()
    if re.search(r"header|title|标题|主标题|眉题|kicker|分节|sec-label", key):
        return "title"
    if re.search(r"banner|summary|footnote|conclusion|quote|结论|总结|摘要|横幅|金句|交付条|页脚|痛点|收尾|落款|对比条|对比", key):
        return "banner"
    if re.search(r"chips|tags?|标签|关键词", key):
        return "chips"
    if re.search(r"decor|arrow|flow-?link|link|connector|grid|bg|背景|装饰|箭头|连线|连接线|纹理|点阵|光效|暗角|glow|dots", key):
        return "decor"
    return "card"


def _guess_tone(kind, key):
    if kind == "decor":
        return "neutral"
    if kind == "banner":
        return "accent"
    if re.search(r"人工|审核|风险|痛点|异常|警告|人工审核|干预", key):
        return "accent"
    return "primary"


_LABEL_BAD = re.compile(r"^[\d\s.,%+×xX/·\-–—:：|]+$")


def _has_cjk(text):
    return bool(re.search(r"[\u3400-\u9fff]", text or ""))


def _looks_slug(text):
    return bool(re.match(r"^[A-Za-z0-9_\-\s.]+$", (text or "").strip()))


def _pick_label(texts, name, kind="card"):
    """分组名称：
    - 标题区：取字号最大的那组文本（同字号多段拼起来，多半是拆成多 span 的主标题），在冒号处截断；
    - 结论条 / 横幅：优先用整理后的图层名（如「底部交付条」），图层名是英文 slug 时退回组内文本；
    - 其余：取字号最大的短文本（同字号优先含中文、更长、更靠前的那句），没有就用图层名。"""
    cleaned = _clean_name(name)
    cleaned_ok = bool(cleaned) and not _looks_slug(cleaned) and 2 <= len(cleaned) <= 16
    if kind == "title":
        sized = [(i, size, t.strip(" →→·•|")) for i, (t, size) in enumerate(texts) if t.strip()]
        if sized:
            top = max(x[1] for x in sized)
            big = [x for x in sized if x[1] >= top * 0.92 - 0.01]
            lo = min(x[0] for x in big)
            hi = max(x[0] for x in big)
            # 主标题常被拆成多段 <text>（如「AI 对话」「vs」「Agent」）：夹在中间的小号连接词（vs / × / · …）一并保留
            picked = [x for x in sized if x[1] >= top * 0.92 - 0.01]
            for x in sized:
                if lo < x[0] < hi and x[1] >= top * 0.36 and len(x[2]) <= 4 and not _has_cjk(x[2]):
                    picked.append(x)
            picked.sort(key=lambda x: x[0])
            joined = ""
            for x in picked:
                if not joined:
                    joined = x[2]
                else:
                    sep = "" if (_has_cjk(joined[-1]) and _has_cjk(x[2][0])) else " "
                    joined += sep + x[2]
            head = re.split(r"[：:]|——|—|\s[-–]\s", joined)[0].strip()
            if 2 <= len(head) <= 22 and not _LABEL_BAD.match(head):
                return head[:20]
        return (cleaned or "标题区")[:16]
    if kind == "banner" and cleaned_ok:
        return cleaned[:16]
    cands = []
    for i, (text, size) in enumerate(texts):
        t = text.strip(" →→·•|")
        if 2 <= len(t) <= 16 and not _LABEL_BAD.match(t) and not t.endswith(("：", ":")):
            cands.append((size, 1 if _has_cjk(t) else 0, len(t), -i, t))
    if cands:
        cands.sort(reverse=True)
        best = cands[0][4]
        if (not _has_cjk(best) or len(best) <= 3) and cleaned_ok and _has_cjk(cleaned):
            return cleaned[:16]
        return best[:16]
    return (cleaned or "图层")[:16]


# ---------------------------------------------------------------- 尺寸、配色、标题


def _num(value):
    try:
        return float(re.match(r"\s*(-?[\d.]+)", value or "").group(1))
    except (AttributeError, ValueError):
        return 0.0


def _svg_size(attrs):
    vb = attrs.get("viewBox") or attrs.get("viewbox") or ""
    nums = re.findall(r"-?\d*\.?\d+", vb)
    if len(nums) == 4:
        w, h = float(nums[2]), float(nums[3])
        if w > 0 and h > 0:
            return w, h
    w, h = _num(attrs.get("width")), _num(attrs.get("height"))
    if w > 0 and h > 0:
        return w, h
    return 1920.0, 1080.0


def _hex_to_hsv(hex_color):
    h = hex_color.lstrip("#")
    r, g, b = int(h[0:2], 16) / 255.0, int(h[2:4], 16) / 255.0, int(h[4:6], 16) / 255.0
    mx, mn = max(r, g, b), min(r, g, b)
    v = mx
    s = 0.0 if mx == 0 else (mx - mn) / mx
    if mx == mn:
        hue = 0.0
    elif mx == r:
        hue = (60 * ((g - b) / (mx - mn)) + 360) % 360
    elif mx == g:
        hue = 60 * ((b - r) / (mx - mn)) + 120
    else:
        hue = 60 * ((r - g) / (mx - mn)) + 240
    return hue, s, v


def _guess_palette(svg_text, under_markup):
    """从 SVG 的填充色里粗略归纳主色 / 强调色，以及深浅主题。"""
    counts = {}
    for m in re.finditer(r"(?:fill|stop-color|stroke)\s*[:=]\s*[\"']?\s*(#[0-9a-fA-F]{6})\b", svg_text):
        key = m.group(1).lower()
        counts[key] = counts.get(key, 0) + 1
    primary = accent = ""
    best_p = best_a = 0
    for color, n in counts.items():
        hue, sat, val = _hex_to_hsv(color)
        if sat >= 0.42 and val >= 0.62:
            if 18 <= hue <= 68 and n > best_a:
                accent, best_a = color, n
            elif 160 <= hue <= 260 and n > best_p:
                primary, best_p = color, n
    # 背景：优先取 under 里第一个 <rect> 的填充；否则看整体深浅
    theme = "dark"
    bg = ""
    rect = re.search(r"<rect\b[^>]*>", under_markup or "")
    if rect:
        fm = re.search(r"fill\s*=\s*\"(#[0-9a-fA-F]{6})\"", rect.group(0))
        if fm:
            bg = fm.group(1).lower()
            if _hex_to_hsv(bg)[2] > 0.62:
                theme = "light"
    if not bg:
        bg = "#eef3fa" if theme == "light" else "#0b2136"
    return {
        "theme": theme,
        "palette": {
            "bg": bg,
            "primary": primary or ("#1f8fd6" if theme == "light" else "#45d2ff"),
            "accent": accent or ("#e08a1e" if theme == "light" else "#ffbf5e"),
        },
    }


# ---------------------------------------------------------------- 无头浏览器量测


def _chrome_exe():
    env = os.environ.get("ZEROFOCUS_CHROME") or os.environ.get("CHROME_PATH")
    if env and os.path.isfile(env):
        return env
    pats = [
        os.path.join(ROOT, "node_modules", ".remotion", "chrome-headless-shell", "**", "chrome-headless-shell*"),
        os.path.join(ROOT, "node_modules", ".remotion", "chrome-headless-shell", "**", "headless_shell*"),
    ]
    for pat in pats:
        for hit in sorted(glob.glob(pat, recursive=True)):
            if os.path.isfile(hit) and hit.lower().endswith((".exe", "")) and not hit.lower().endswith((".pak", ".dll", ".log", ".bin", ".dat")):
                if "chrome-headless-shell" in os.path.basename(hit).lower() or "headless_shell" in os.path.basename(hit).lower():
                    return hit
    for cand in (
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/usr/bin/google-chrome",
        "/usr/bin/chromium",
        "/usr/bin/chromium-browser",
    ):
        if os.path.isfile(cand):
            return cand
    return ""


_MEASURE_HTML = """<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#000}</style></head>
<body>%s<pre id="rbfout" style="display:none"></pre>
<script>
(function(){
  var SKIP = {defs:1, clipPath:1, mask:1, pattern:1, symbol:1, marker:1, filter:1, linearGradient:1, radialGradient:1, style:1, title:1, desc:1, metadata:1};
  var SHAPE = /^(path|rect|circle|ellipse|line|polyline|polygon|text|image|use|foreignobject)$/;
  function ltag(el){ return String(el.localName || el.tagName || '').toLowerCase(); }
  function gradMaxOpacity(el, id){
    var g = el.ownerDocument.getElementById(id);
    if (!g) return 1;
    var tag = ltag(g);
    if (tag !== 'lineargradient' && tag !== 'radialgradient') return 1;
    var mx = 0, stops = g.getElementsByTagName('stop');
    for (var i = 0; i < stops.length; i++) {
      var sv = stops[i].getAttribute('stop-opacity');
      var so = sv === null ? 1 : parseFloat(sv);
      if (isNaN(so)) so = 1;
      if (so > mx) mx = so;
    }
    return stops.length ? mx : 1;
  }
  function chainOpacity(el, top){
    var op = 1, n = el;
    while (n && n !== top.parentNode) {
      var cs = getComputedStyle(n);
      var o = parseFloat(cs.opacity);
      if (!isNaN(o)) op *= o;
      n = n.parentNode;
    }
    return op;
  }
  // 软装饰：极低不透明度的填充/描边（光晕大圆、柔光块等）——量包围盒时剔除；
  // 注意不能按 filter 剔除：标题文字常用投影/发光滤镜（如 tshadow），那是主体内容
  function isSoft(el, top){
    var c = getComputedStyle(el);
    var op = chainOpacity(el, top);
    var fill = c.fill || '';
    if (fill && fill !== 'none') {
      var fo = parseFloat(c.fillOpacity); if (isNaN(fo)) fo = 1;
      var gm = 1;
      var m = /url\\(["']?#([^"')]+)["']?\\)/.exec(fill);
      if (m) gm = gradMaxOpacity(el, m[1]);
      return op * fo * gm < 0.2;
    }
    if (!c.stroke || c.stroke === 'none') return true;
    var so = parseFloat(c.strokeOpacity); if (isNaN(so)) so = 1;
    return op * so < 0.2;
  }
  function leaves(top){
    var out = [];
    var all = top.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (!SHAPE.test(ltag(el))) continue;
      var anc = el.parentNode, skip = false;
      while (anc && anc !== top) { if (SKIP[ltag(anc)]) { skip = true; break; } anc = anc.parentNode; }
      if (!skip) out.push(el);
    }
    return out;
  }
  function dump(){
    var out = {};
    var svg = document.querySelector('svg');
    var r0 = svg.getBoundingClientRect();
    var nodes = svg.querySelectorAll('[data-rbf]');
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      var rf = node.getBoundingClientRect();
      var use = [rf.left, rf.top, rf.width, rf.height];
      // 核心包围盒 = 剔掉光晕/滤镜后剩下图形元素的并集；全被剔掉时退回整组框
      var core = null;
      var els = leaves(node);
      for (var k = 0; k < els.length; k++) {
        var el = els[k];
        if (isSoft(el, node)) continue;
        var r = el.getBoundingClientRect();
        if (!(r.width > 0.01 && r.height > 0.01)) continue;
        if (!core) core = [r.left, r.top, r.right, r.bottom];
        else {
          if (r.left < core[0]) core[0] = r.left;
          if (r.top < core[1]) core[1] = r.top;
          if (r.right > core[2]) core[2] = r.right;
          if (r.bottom > core[3]) core[3] = r.bottom;
        }
      }
      if (core) {
        var cw = core[2] - core[0], ch = core[3] - core[1];
        if (cw > 0 && ch > 0 && cw <= rf.width + 1 && ch <= rf.height + 1) use = [core[0], core[1], cw, ch];
      }
      var x = (use[0] - r0.left) / r0.width, y = (use[1] - r0.top) / r0.height;
      var w = use[2] / r0.width, h = use[3] / r0.height;
      if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h) || w <= 0 || h <= 0) continue;
      out[node.getAttribute('data-rbf')] = [x, y, w, h];
    }
    document.getElementById('rbfout').textContent = JSON.stringify(out);
  }
  window.addEventListener('load', function(){
    var run = function(){ setTimeout(dump, 60); };
    if (document.fonts && document.fonts.ready && document.fonts.ready.then) { document.fonts.ready.then(run, run); } else { run(); }
  });
})();
</script></body></html>"""


def measure_markup(head, wrappers, w, h, timeout=90):
    """用无头浏览器量出每个 wrapper 片段的包围盒（相对整图 0~1）。
    wrappers: [(key, markup)] → {key: [x, y, w, h]}；浏览器不可用时抛 RuntimeError。"""
    exe = _chrome_exe()
    if not exe:
        raise RuntimeError("找不到可用的无头浏览器（Remotion 的 chrome-headless-shell / Chrome / Edge），无法测量 SVG 图层位置")
    body = "".join('<g data-rbf="%s">%s</g>' % (i, markup) for i, (_key, markup) in enumerate(wrappers))
    doc = _MEASURE_HTML % ('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="%d" height="%d" viewBox="0 0 %d %d" style="display:block">%s%s</svg>' % (round(w), round(h), round(w), round(h), head, body))
    tmp = tempfile.mkdtemp(prefix="zfsvg-")
    html_path = os.path.join(tmp, "measure.html")
    profile = os.path.join(tmp, "profile")
    try:
        with open(html_path, "w", encoding="utf-8") as fp:
            fp.write(doc)
        cmd = [
            exe, "--headless", "--disable-gpu", "--no-sandbox", "--hide-scrollbars", "--mute-audio",
            "--disable-extensions", "--disable-background-networking",
            "--user-data-dir=" + profile,
            "--window-size=%d,%d" % (min(1920, round(w)), min(1080, round(h))),
            "--virtual-time-budget=6000", "--dump-dom", "file:///" + html_path.replace("\\", "/").lstrip("/"),
        ]
        try:
            r = subprocess.run(cmd, capture_output=True, timeout=timeout, creationflags=NO_WINDOW)
        except (OSError, subprocess.TimeoutExpired) as e:
            raise RuntimeError("测量 SVG 图层位置失败：%s" % e)
        out = (r.stdout or b"").decode("utf-8", "replace")
        m = re.search(r'<pre id="rbfout"[^>]*>(.*?)</pre>', out, re.S)
        if not m:
            raise RuntimeError("测量 SVG 图层位置失败：无头浏览器没有返回结果")
        raw = json.loads(_html.unescape(m.group(1)) or "{}")
        res = {}
        for i, (key, _markup) in enumerate(wrappers):
            box = raw.get(str(i))
            if not box:
                continue
            x = max(0.0, min(1.0, float(box[0])))
            y = max(0.0, min(1.0, float(box[1])))
            bw = max(0.0, min(1.0 - x, float(box[2])))
            bh = max(0.0, min(1.0 - y, float(box[3])))
            if bw <= 0 or bh <= 0:
                continue
            res[key] = [round(x, 4), round(y, 4), round(bw, 4), round(bh, 4)]
        return res
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


# ---------------------------------------------------------------- 解析主流程

_CACHE = {}
_CACHE_VERSION = "v8"


def _cache_dir():
    base = None
    if _paths is not None:
        try:
            base = _paths.cache_dir()
        except Exception:
            base = None
    if not base:
        base = os.path.join(tempfile.gettempdir(), "zerofocus-cache")
    path = os.path.join(base, "svg-scene")
    os.makedirs(path, exist_ok=True)
    return path


def _reading_sort_key(block):
    """阅读顺序：先按行带（中心 y 聚成行），行内从左到右；没有 box 的保持原顺序排在最后。"""
    x, y, w, h = block["box"]
    return (y + h / 2.0, x)


def _reading_order(blocks):
    """按「从上到下的行 → 从左到右」排序：同一行内的分组中心 y 落在行带容差内视为一行。"""
    items = [b for b in blocks if b.get("box")]
    if len(items) != len(blocks):
        return blocks
    # 按中心 y 排序后聚行：相邻中心差 ≤ max(0.07, 0.45 * 行高) 归为同一行
    by_y = sorted(items, key=lambda b: b["box"][1] + b["box"][3] / 2.0)
    rows = []
    for b in by_y:
        cy = b["box"][1] + b["box"][3] / 2.0
        if rows:
            row = rows[-1]
            tol = max(0.028, 0.5 * min(row["h"], b["box"][3]))
            if abs(cy - row["cy"]) <= tol:
                row["items"].append(b)
                row["cy"] = sum(it["box"][1] + it["box"][3] / 2.0 for it in row["items"]) / len(row["items"])
                row["h"] = max(row["h"], b["box"][3])
                continue
        rows.append({"cy": cy, "h": b["box"][3], "items": [b]})
    out = []
    for row in rows:
        out.extend(sorted(row["items"], key=lambda b: b["box"][0]))
    return out


def _auto_gid(base, used):
    slug = re.sub(r"[^A-Za-z0-9_\-]+", "-", base or "").strip("-")[:40] or "layer"
    gid = slug
    n = 2
    while gid in used:
        gid = "%s-%d" % (slug, n)
        n += 1
    used.add(gid)
    return gid


def parse_svg_text(svg_text):
    """解析 SVG 源文件为 {w,h,head,under,over,title,blocks:[{gid,name,label,kind,tone,text,markup,box}]}。"""
    attrs, inner = _find_root(svg_text)
    w, h = _svg_size(attrs)
    nodes = _iter_children(inner)

    head_parts, under_parts, over_parts = [], [], []
    raw_blocks = []  # (nodes, unit) 暂存，稍后统一命名与量测
    title = ""

    loose = []

    def flush_loose():
        if loose:
            raw_blocks.append(_Block(list(loose), None))
            del loose[:]

    for node in nodes:
        tag = node.tag
        if tag in ("defs", "style", "metadata"):
            head_parts.append(node.raw)
        elif tag == "title":
            title = title or _plain(node.inner or node.raw)
        elif tag == "desc":
            continue
        elif tag == "g":
            role = _layer_role(node)
            if role == "under":
                flush_loose()
                under_parts.append(node.raw)
            elif role == "over":
                flush_loose()
                over_parts.append(node.raw)
            else:
                flush_loose()
                raw_blocks.extend(_split_group(node, 0))
        elif tag in ("sodipodi:namedview", "namedview"):
            continue
        else:
            loose.append(node)
    flush_loose()

    head = _sanitize("".join(head_parts))
    under = _sanitize("".join(under_parts))
    over = _sanitize("".join(over_parts))

    # ---- 量测（浏览器）----
    wrappers = []
    for idx, blk in enumerate(raw_blocks):
        wrappers.append(("k%d" % idx, _sanitize(blk.markup())))
    boxes = measure_markup(head, wrappers, w, h) if wrappers else {}

    # ---- 生成 blocks 元数据 ----
    used = set()
    blocks = []
    for idx, blk in enumerate(raw_blocks):
        markup = _sanitize(blk.markup())
        if not markup.strip():
            continue
        box = boxes.get("k%d" % idx)
        unit = blk.unit
        head_node = unit if unit is not None else (blk.nodes[0] if blk.nodes else None)
        ident = (head_node.get("id") or "") if head_node is not None else ""
        if not ident:
            gm = re.search(r"<g\b[^>]*\bid=\"([^\"]+)\"", markup[:800])
            ident = gm.group(1) if gm else ""
        name = _layer_name(head_node) if head_node is not None else ""
        name = name or ident or "图层 %02d" % (len(blocks) + 1)
        texts = _texts(markup)
        kind = _guess_kind(ident, name, len(texts))
        tone = _guess_tone(kind, ident + " " + name)
        label = _pick_label(texts, name, kind)
        gid = _auto_gid(ident or name, used)
        blocks.append({
            "gid": gid,
            "name": _clean_name(name)[:30] or name[:30],
            "label": label,
            "kind": kind,
            "tone": tone,
            "text": " ".join(t for t, _s in texts)[:600],
            "markup": markup,
            "box": box or [0.0, 0.0, 1.0, 1.0],
            "_has_box": bool(box),
        })

    measured = [b for b in blocks if b["_has_box"]]
    missing = [b for b in blocks if not b["_has_box"]]
    if measured:
        measured = _reading_order(measured)
        blocks = measured + missing
    for b in blocks:
        b.pop("_has_box", None)

    pal = _guess_palette(svg_text, under)
    if not title:
        first = next((b for b in blocks if b["kind"] != "decor"), blocks[0] if blocks else None)
        title = first["label"] if first else "SVG 场景"
    return {
        "w": round(w, 2),
        "h": round(h, 2),
        "head": head,
        "under": under,
        "over": over,
        "title": re.sub(r"\s+", " ", title).strip()[:30],
        "theme": pal["theme"],
        "palette": pal["palette"],
        "blocks": blocks,
    }


def load_svg(path, use_cache=True, fresh=False):
    """读入 SVG 文件并解析（按文件内容 sha1 缓存，含量测结果）。"""
    with open(path, "rb") as fp:
        raw = fp.read()
    key = hashlib.sha1(raw).hexdigest()
    now = time.time()
    if not fresh and use_cache:
        hit = _CACHE.get(key)
        if hit and now - hit[0] < 1800:
            hit[0] = now
            return hit[1]
        cpath = os.path.join(_cache_dir(), key + ".json")
        if os.path.isfile(cpath):
            try:
                with io.open(cpath, encoding="utf-8") as fp:
                    data = json.load(fp)
                if data.get("v") == _CACHE_VERSION:
                    _CACHE[key] = [now, data]
                    return data
            except (OSError, ValueError):
                pass
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("utf-8", errors="replace")
    data = parse_svg_text(text)
    data["v"] = _CACHE_VERSION
    data["sha1"] = key[:16]
    try:
        cpath = os.path.join(_cache_dir(), key + ".json")
        tmp = cpath + ".%d.tmp" % os.getpid()
        with io.open(tmp, "w", encoding="utf-8") as fp:
            json.dump(data, fp, ensure_ascii=False)
        os.replace(tmp, cpath)
        # 缓存目录最多留 120 个，超出按时间清旧
        files = [os.path.join(_cache_dir(), n) for n in os.listdir(_cache_dir()) if n.endswith(".json")]
        if len(files) > 120:
            files.sort(key=lambda p: os.path.getmtime(p))
            for old in files[: len(files) - 100]:
                try:
                    os.remove(old)
                except OSError:
                    pass
    except OSError:
        pass
    _CACHE[key] = [now, data]
    return data


def public_blocks(parsed):
    """场景图里保存的区块列表（去掉 markup，渲染时再按 gid 注入）。"""
    out = []
    for i, b in enumerate(parsed.get("blocks") or []):
        out.append({
            "id": "b%d" % (i + 1),
            "gid": b["gid"],
            "name": b.get("name", ""),
            "label": b.get("label", ""),
            "kind": b.get("kind", "card"),
            "tone": b.get("tone", "primary"),
            "box": list(b.get("box") or [0.0, 0.0, 1.0, 1.0]),
            "text": b.get("text", "")[:200],
        })
    return out


def inspect_file(path):
    """上传时校验：返回 (w, h, title, layer_count)。不是 SVG 抛 ValueError。"""
    with open(path, "rb") as fp:
        raw = fp.read(20 * 1024 * 1024 + 1)
    if len(raw) > 20 * 1024 * 1024:
        raise ValueError("SVG 文件超过 20 MB 限制")
    try:
        text = raw.decode("utf-8")
    except UnicodeDecodeError:
        text = raw.decode("utf-8", errors="replace")
    head = text.lstrip("\ufeff \t\r\n")[:4096].lower()
    if "<svg" not in head:
        raise ValueError("不是有效的 SVG 文件（缺少 <svg> 根节点）")
    try:
        attrs, inner = _find_root(text)
    except ValueError as e:
        raise ValueError(str(e))
    if not inner.strip():
        raise ValueError("SVG 内容为空")
    w, h = _svg_size(attrs)
    tm = re.search(r"<title\b[^>]*>(.*?)</title>", text, re.S | re.I)
    title = _plain(tm.group(1))[:40] if tm else ""
    layers = len([n for n in _iter_children(inner) if n.tag == "g"])
    return {"w": w, "h": h, "title": title, "layers": layers}


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    for p in sys.argv[1:]:
        t0 = time.time()
        d = load_svg(p)
        print("=" * 100)
        print(os.path.basename(p), "%dx%d" % (d["w"], d["h"]), "theme", d["theme"], d["palette"], "title:", d["title"], "%.2fs" % (time.time() - t0))
        print("  head %dKB under %dKB over %dKB blocks %d" % (len(d["head"]) // 1024, len(d["under"]) // 1024, len(d["over"]) // 1024, len(d["blocks"])))
        for i, b in enumerate(d["blocks"]):
            print("  %02d %-8s %-8s %-9s box=%-28s label=%-12s name=%s" % (
                i + 1, b["gid"][:14], b["kind"], b["tone"], str(b["box"]), b["label"], b["name"]))
