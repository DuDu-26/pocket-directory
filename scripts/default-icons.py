"""画仓库自带的八个默认图标（一本小通讯录：卡片 + 人像 + 右边三个索引标签），再用 make-icons.py 装进去。

用法（要装 Pillow）：python scripts/default-icons.py
想用自己的图标，直接用 make-icons.py，不用管这个文件。
"""
import os
import subprocess
import sys
import tempfile

from PIL import Image, ImageDraw, ImageFilter

S = 1024  # 画布，最后会缩小
HERE = os.path.dirname(os.path.abspath(__file__))

# 名字: (背景上, 背景下, 图形颜色, 线条模式)
STYLES = {
    "green": ("#34c759", "#1fa34a", "#ffffff", False),
    "black": ("#2a2a2e", "#111113", "#ffffff", False),
    "glow":  ("#14201a", "#0a100d", "#6ff2a8", "glow"),
    "mono":  ("#ffffff", "#eceef1", "#1c1c1e", False),
    "blue":  ("#ffffff", "#eef3fd", "#1f6feb", False),
    "navy":  ("#1d3b72", "#0f2147", "#ffffff", False),
    "zi":    ("#ff9f0a", "#f07800", "#ffffff", False),
    "line":  ("#ffffff", "#f3f4f6", "#1f6feb", "line"),
}


def hex2rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def gradient(top, bottom):
    a, b = hex2rgb(top), hex2rgb(bottom)
    im = Image.new("RGB", (S, S))
    d = ImageDraw.Draw(im)
    for y in range(S):
        t = y / (S - 1)
        d.line([(0, y), (S, y)], fill=tuple(round(a[i] + (b[i] - a[i]) * t) for i in range(3)))
    return im


def glyph(color, mode):
    """透明底上的图形，内容都在中间三分之二以内（安卓会裁掉四周）"""
    c = hex2rgb(color) + (255,)
    lw = 34
    x0, y0, x1, y1 = 318, 300, 662, 724   # 卡片
    cx = (x0 + x1) // 2
    solid = mode not in ("line", "glow")
    card = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(card)
    if solid:
        d.rounded_rectangle((x0, y0, x1, y1), radius=56, fill=c)
    else:
        d.rounded_rectangle((x0, y0, x1, y1), radius=56, outline=c, width=lw)
    for i in range(3):   # 右边三个索引标签
        ty = 352 + i * 116
        d.rounded_rectangle((x1 - 6, ty, x1 + 52, ty + 72), radius=22, fill=c)
    # 人像（头 + 肩膀），只留卡片里面的部分
    person = Image.new("L", (S, S), 0)
    pd = ImageDraw.Draw(person)
    pd.ellipse((cx - 68, 392, cx + 68, 528), fill=255)
    pd.pieslice((cx - 128, 556, cx + 128, 812), 180, 360, fill=255)
    pd.rectangle((0, y1 - lw - 34, S, S), fill=0)
    a = card.getchannel("A")
    if solid:   # 实心卡片上挖空
        a.paste(0, (0, 0), person)
        card.putalpha(a)
    else:       # 线框里画实心
        card.paste(Image.new("RGBA", (S, S), c), (0, 0), person)
    return card


def draw(name):
    top, bottom, color, mode = STYLES[name]
    bg = gradient(top, bottom).convert("RGBA")
    g = glyph(color, mode)
    if mode == "glow":
        halo = g.filter(ImageFilter.GaussianBlur(28))
        bg.alpha_composite(halo)
    bg.alpha_composite(g)
    return bg.convert("RGB")


if __name__ == "__main__":
    out = tempfile.mkdtemp()
    for name in STYLES:
        p = os.path.join(out, name + ".png")
        draw(name).save(p)
        subprocess.run([sys.executable, os.path.join(HERE, "make-icons.py"), p, name], check=True)
