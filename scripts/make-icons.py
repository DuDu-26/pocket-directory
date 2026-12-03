"""换成自己的 App 图标：一张方形图片 → 安卓各种尺寸的图标 + 设置页里的小图。

用法（要装 Pillow：pip install pillow）：
    python scripts/make-icons.py 我的图标.png            换掉默认图标（green 那一格）
    python scripts/make-icons.py 我的图标.png blue       换掉设置页「App 图标」里的某一格

可选的格子名：green（默认）black glow mono blue navy zi line。
图片要求：正方形，至少 512×512，画满整张（不要留透明的圆角，系统会自己裁成圆形或圆角方形）。
重要的东西放在中间三分之二以内，四周会被裁掉一点。

做了什么：
    android/app/src/main/res/mipmap-*/ic_launcher_<名字>_foreground.png   安卓 8 以上用的（整张图）
    android/app/src/main/res/mipmap-*/ic_launcher_<名字>.png              老安卓用的（裁掉四周、圆角）
    www/img/icons/<名字>.png                                               设置页「App 图标」里显示的小图
默认那一格（green）的文件名里没有 _green，并且多一张圆形的 ic_launcher_round.png。
改完重新打包，装上以后在「设置 → App 图标」里选那一格。
"""
import os
import sys

from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
RES = os.path.join(ROOT, "android", "app", "src", "main", "res")
NAMES = ["green", "black", "glow", "mono", "blue", "navy", "zi", "line"]
# 每种屏幕密度：自适应图标前景是 108dp，老图标是 48dp
DENSITY = {"mdpi": 1, "hdpi": 1.5, "xhdpi": 2, "xxhdpi": 3, "xxxhdpi": 4}


def rounded(im, radius_ratio, circle=False):
    size = im.size[0]
    big = size * 4
    mask = Image.new("L", (big, big), 0)
    d = ImageDraw.Draw(mask)
    if circle:
        d.ellipse((0, 0, big - 1, big - 1), fill=255)
    else:
        d.rounded_rectangle((0, 0, big - 1, big - 1), radius=int(big * radius_ratio), fill=255)
    mask = mask.resize((size, size), Image.LANCZOS)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    out.paste(im.convert("RGBA"), (0, 0), mask)
    return out


def make(src, name):
    art = Image.open(src).convert("RGB")
    if art.size[0] != art.size[1]:
        sys.exit("图片要是正方形的，现在是 %d×%d" % art.size)
    if art.size[0] < 512:
        print("提醒：图片小于 512×512，图标可能会糊")
    base = "ic_launcher" if name == "green" else "ic_launcher_" + name
    # 老图标只显示自适应图标中间 72/108 那块
    w = art.size[0]
    cut = round(w * 18 / 108)
    legacy = art.crop((cut, cut, w - cut, w - cut))
    for dens, k in DENSITY.items():
        folder = os.path.join(RES, "mipmap-" + dens)
        fg = round(108 * k)
        art.resize((fg, fg), Image.LANCZOS).save(os.path.join(folder, base + "_foreground.png"))
        lg = round(48 * k)
        small = legacy.resize((lg, lg), Image.LANCZOS)
        rounded(small, 0.22).save(os.path.join(folder, base + ".png"))
        if name == "green":
            rounded(small, 0, circle=True).save(os.path.join(folder, "ic_launcher_round.png"))
    preview = rounded(legacy.resize((192, 192), Image.LANCZOS), 0.22)
    preview.save(os.path.join(ROOT, "www", "img", "icons", name + ".png"))
    print("已换好「%s」这一格的图标。重新打包后在「设置 → App 图标」里选它。" % name)


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    who = sys.argv[2] if len(sys.argv) > 2 else "green"
    if who not in NAMES:
        sys.exit("格子名只能是：" + " ".join(NAMES))
    make(sys.argv[1], who)
