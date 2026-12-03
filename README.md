<div align="center">

<img src="www/img/icons/green.png" width="96" alt="">

# 口袋通讯录 · Pocket Directory

**一个自己说了算的单位通讯录。**<br>
名单从 Excel 导入，只存在自己手机里，不用把几千个同事塞进系统通讯录，也不上传到任何地方。

安卓 App ＋ 电脑网页版 · 完全离线 · 不需要服务器

<br>

<img src="docs/images/hero.png" width="860" alt="通话、联系人、统计三个页面">

<sub>截图里的人名和号码都是假的</sub>

</div>

---

## 适合谁

- 单位有几百上千人，想随时查到谁的电话，又**不想把所有人导进手机通讯录**（微信、各种 App 会读通讯录，来电也会被一堆不熟的名字刷屏）。
- 名单由一个人维护，用 Excel 发给大家，**每个人导入一次就能用**，名单更新了再导一次。
- 在意隐私：名单只在每个人自己的手机或电脑里，App 不联网、不收集任何东西，源代码里也没有任何真实的人员信息。

## 能做什么

<table>
<tr>
<td width="33%" valign="top">

**📞 通话**

最近通话自动认出是谁、哪个单位，打了几次、有没有未接一眼看清。常用的人放顶上，点一下就拨。

</td>
<td width="33%" valign="top">

**👥 按部门、按单位找人**

座机按部门排好，分机大字显示；手机号按单位分组，单位页按拼音排、右边有字母条。

</td>
<td width="33%" valign="top">

**🔍 搜什么都行**

姓名、拼音全拼、拼音首字母、手机号、分机号、部门名。搜部门名时整个部门直接列出来。

</td>
</tr>
<tr>
<td valign="top">

**📊 通话统计**

和上期比、最忙的一天、最常打电话的时段、聊得最久的人，还有每个人的「小档案」。

</td>
<td valign="top">

**🌙 深色模式 · 字号 · 换图标**

跟随系统切换深色；字体大小七档可调；桌面图标八选一，也能换成自己的。

</td>
<td valign="top">

**💻 电脑版**

一个 html 文件，双击就能在浏览器里用。座机优先、只显示分机，点号码就复制。

</td>
</tr>
</table>

<p align="center">
<img src="docs/images/contacts.png" width="200" alt="联系人页：按部门、按单位">
<img src="docs/images/dept.png" width="200" alt="部门页：分机大字">
<img src="docs/images/dark.png" width="200" alt="深色模式">
<img src="docs/images/settings.png" width="200" alt="设置：外观、图标、字号">
</p>

## 三步用起来

### 1. 装 App

到 [Releases](../../releases) 下载最新的 `pocket-directory-版本号.apk`，在安卓手机上点开安装。电脑版下载同一页里的 `pocket-directory-desktop-版本号.html`，双击打开。

> 安装包和电脑版里**都不带名单**，是空的。

### 2. 准备 Excel

用 [`docs/通讯录导入模板.xlsx`](docs/通讯录导入模板.xlsx) 填名单，或者先拿 [`docs/示例通讯录.xlsx`](docs/示例通讯录.xlsx)（假名单）试一试。模板有两张表，只填一张也行：

| 员工手机 | | | |
|---|---|---|---|
| **姓名** | **单位** | **部门**（可不填） | **手机号** |
| 张三 | 本部 | 财务部 | 138 0000 0000 |
| 李四 | 北京分公司 | | 139 0000 0000 |

| 座机 | | | |
|---|---|---|---|
| **部门** | **姓名** | **分机** | **长号** |
| 综合管理部 | 王五 | 7002 | 8888 0002 |

- 单位怎么写，App 里就怎么显示；单位的先后顺序照表里第一次出现的顺序。
- 不用填任何编号。以后更新名单：新来的人加一行，离开的人删一行，再发一次 Excel 就行。

### 3. 导入

第一次打开 App，点「**导入通讯录**」，选这个 Excel。导入前会先列出有哪些人、有没有填错的地方，确认后才导入。

<p align="center">
<img src="docs/images/first-open.png" width="240" alt="第一次打开：还没有通讯录">
&nbsp;&nbsp;&nbsp;
<img src="docs/images/import.png" width="240" alt="导入前先看一遍变化">
</p>

以后名单有变化，在「设置 → 导入通讯录」选新的 Excel。**姓名和单位没变的人，收藏都还在。**

### 电脑上用

<p align="center"><img src="docs/images/desktop.png" width="820" alt="电脑版：搜财务，座机在前"></p>

打开电脑版，点右上角「导入通讯录」，或者直接把 Excel 拖到页面上。名单存在这台电脑的浏览器里，下次打开还在。

## 换成自己的图标

设置页里有八个图标可选。想换成自己单位的图标：

<p align="center"><img src="docs/images/icons.png" width="640" alt="自带的八个图标"></p>

1. 准备一张**正方形、至少 512×512** 的图片，画满整张，重要的内容放在中间三分之二（四周会被系统裁成圆形或圆角）。
2. 装好 Python 和 Pillow（`pip install pillow`），运行：

   ```bash
   python scripts/make-icons.py 我的图标.png          # 换掉默认那个（绿色）
   python scripts/make-icons.py 我的图标.png blue     # 换掉设置页里的某一格
   ```

   格子名：`green`（默认）`black` `glow` `mono` `blue` `navy` `zi` `line`。
3. 重新打包（见下面），装上后在「设置 → App 图标」里选它。

想改设置页里图标下面的名字，改 [`www/js/theme.js`](www/js/theme.js) 开头的 `ICONS`。

## 自己打包

**在 GitHub 上打包（推荐，不用装任何东西）**

1. Fork 这个仓库。
2. 准备一个签名文件（keystore），转成 base64，放进仓库的 **Settings → Secrets and variables → Actions**，名字叫 `DEBUG_KEYSTORE_BASE64`。
3. 把 [`.github/workflows/build-apk.yml`](.github/workflows/build-apk.yml) 里「核对签名」那一步的 SHA1 换成你自己签名的（或者删掉这一步）。
4. 到 **Actions → 打包 APK → Run workflow**。打完在 Releases 里就有安装包和电脑版。

> 以后每次都要用**同一个签名**打包，否则已经装了的手机没法覆盖安装。

**在自己电脑上打包**（需要 JDK 21 和 Android SDK）

```bash
npm install
npx cap sync android
cd android && ./gradlew assembleDebug
# 安装包在 android/app/build/outputs/apk/debug/app-debug.apk

node scripts/make-web.js   # 电脑版：dist/口袋通讯录-电脑版.html
```

## 在浏览器里试一试

不用手机也能看效果：

```bash
python -m http.server 8000
```

- 手机版：<http://localhost:8000/tests/mock.html?seed=year>（假名单 + 一年的假通话）
- 电脑版：<http://localhost:8000/desktop/>，导入 `docs/示例通讯录.xlsx`

## 隐私

- App 只申请读通话记录（用来显示最近通话、做统计）和打电话的权限，**不联网**。
- 名单、收藏、修改都存在手机本地；卸载 App 就全没了。
- 仓库里只有代码、空白模板和假名单，**请不要把真实的名单提交进来**（`.gitignore` 已经挡住了常见的位置）。

## 技术

[Capacitor 8](https://capacitorjs.com/) 安卓壳 + 纯网页（无框架、无构建步骤）。读 Excel 用 [SheetJS](https://sheetjs.com/)。界面风格参考系统原生，底部是液态玻璃导航。
