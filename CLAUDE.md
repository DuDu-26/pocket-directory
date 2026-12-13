# 口袋通讯录（Pocket Directory）

一个自己掌控的通讯录 App：名单从 Excel 导入，只存在自己的手机（或电脑浏览器）里，不用把几千人塞进手机系统通讯录，也不上传到任何地方。
安卓壳用 Capacitor 8，界面是 `www` 里的纯网页（无框架、无构建步骤）。另有一个电脑网页版（`desktop/`），单个 html 双击就能用。

当前版本：**2.12.0**（versionCode 18），云端打包。

## 隐私（最重要）
- **仓库里绝不能出现真实的人员信息**：真名、手机号、座机号都不行，包括代码注释、测试数据、提交说明、PR 正文、截图。示例一律用假名假号（张三、138 0000 0000 之类）。
- 安装包和电脑版**不带名单**（2.11.0 起）。名单是维护的人自己留的一份 Excel，用 U 盘、隔空投送等方式发给要用的人，各自在 App 里导入。
- `www/data/contacts.js`、`www/data/landlines.js` 和除了两个示例以外的 `*.xlsx` 都在 `.gitignore` 里，不要强行加进来。

## 维护者
维护者不是程序员。改动时用平实的中文边做边解释，少用术语，必要时说明“为什么”。

## 目录
| 路径 | 作用 |
|---|---|
| `www/index.html` | 页面结构：三个页面「通话（顶部常用磁贴 + 最近通话）/ 联系人（不搜索时是部门和单位目录）/ 统计」，左右滑动或点底部玻璃导航（只有图标）切换；右上角齿轮打开设置页。还没导入名单时，通话页顶上有「还没有通讯录」提示卡片 |
| `www/js/app.js` | 主要逻辑（一个 IIFE，按 `// ── 区块 ──` 分段） |
| `www/js/stats.js` | 统计页，独立模块：只在进统计页时工作，自己从手机增量读取全部通话并存在 `statsCalls`；通过 `window.ContactsApp` 借用联系人查询、拨号等工具。点名字开「个人小档案」 |
| `www/js/theme.js` | 外观（跟随系统 / 浅色 / 深色）和换 App 图标；在 `<head>` 里最先运行 |
| `www/js/import-core.js` | 导入 Excel 的检查和对比（App 和电脑版共用），只算不存 |
| `www/js/vendor/xlsx.mini.min.js` | SheetJS 0.18.5 精简版，只在导入时才加载 |
| `www/css/style.css` / `dark.css` | 样式 / 深色样式 |
| `www/data/pinyin-dict.js` | 单字拼音表（GB2312 全部 6763 个常用字）+ 姓氏读音（解 xie、单 shan…），由 `scripts/make-pinyin-dict.js` 生成 |
| `android/.../AppActivity.java` | 主界面。桌面图标是 `AndroidManifest.xml` 里的八个 `activity-alias`。返回键先调网页的 `window.appBack()` |
| `android/.../AppearancePlugin.java` | 原生插件 `Appearance`：深浅色、状态栏、换图标 |
| `android/.../CallLogPlugin.java` | 原生插件：`getCallLog`、`directCall`、`showKeyboard`、`openNewContact`，`onResume` 时发 `appResume` |
| `desktop/` | 电脑网页版：只查号码，座机优先且只显示分机，导入同一份 Excel |
| `scripts/make-web.js` | 把 `desktop/` 塞进一个 html：`dist/口袋通讯录-电脑版.html`（`dist/` 不进仓库） |
| `scripts/make-template.js` | 生成 Excel：`--empty` 空白模板、`--sample` 假名单示例、`--data-dir` 把老版本的数据文件转成带隐藏编号的 Excel |
| `scripts/make-pinyin-dict.js` | 重新生成拼音表 |
| `docs/通讯录导入模板.xlsx` / `docs/示例通讯录.xlsx` | 空白模板 / 假名单示例（都没有真实号码） |
| `tests/mock.html` | 电脑浏览器模拟测试（假的插件和通话记录）。`?seed=year` 假名单 + 一年假通话；`?seed=upgrade` 假装从老版本升上来（有收藏、没名单）；`?seed=old` 测 2.1.x 旧数据 |

`android/app/src/main/assets/public/` 是 `npx cap sync android` 生成的副本，不进仓库。

## 名单从哪来（2.11.0 起）
- 安装包里没有名单。第一次打开，通话页和联系人页提示「还没有通讯录」，点按钮选 Excel 导入；以后名单有变化，在「设置 → 导入通讯录」再选新的 Excel。
- 导入的名单存在 localStorage `importedData`：`{ time, file, contacts?, landlines?, units? }`。`units` 是单位的先后（Excel 里第一次出现的顺序）。
- 单位照 Excel 里写的显示（空着的显示「未填单位」），代码里不写任何公司、单位名。
- 2.10.0 及以前的安装包自带名单。老用户升级后名单是空的，导入维护者给的 Excel 就回来了；这份 Excel 用 `make-template.js --data-dir` 从老数据文件转出来，带两列隐藏的「App编号」「App拼音」，收藏靠「App编号」对回原来的人。

## Excel 格式
两张表（按表头认，不看表名）：「员工手机」姓名 / 单位 / 部门 / 手机号，「座机」部门 / 姓名 / 分机 / 长号。外加「填写说明」。不用填任何编号。
- 认人：员工「姓名+单位」，座机「部门+姓名」；同一单位同名的，先按号码对，再按先后顺序对。改名或换单位算删一个加一个。新人 id 接着最大的往后编。
- 隐藏列「App编号」：手机上还没有名单时按它定 id；已有名单时，认不出的人「App编号+姓名」一样也算同一个人。「App拼音」是「全拼|首字母」，有就用它。人不用管这两列，新加的行空着就行。
- 只有一张表时另一份数据不动。认不出的列直接忽略。删掉超过一成会红字提醒。规则只在 `www/js/import-core.js` 一处。

## 关键设计（改代码前必须知道）
- **联系人身份 key**（收藏、覆盖信息都按它记）：`s+序号` 员工（序号 = `id` + 1）、`d+序号` 座机（号码有多人共用，不能用号码当身份）、`c+id` 手动添加（id > 10000）、`p+号码` 陌生号码。**已有的人 `id` 不能变**，序号也不能给别人重用。导入后离开的人的收藏和修改去掉；还没导入名单时一个都不去（等导入了对回来）。
- **localStorage 键**：`favorites`、`manualContacts`、`contactOverrides`（`{name, phone, dept}`）、`callLogCache`、`statsCalls`（`[号码,类型,时间,秒数]`，只增不删）、`settings`（`fontSize` 0.85–1.35 七档；`theme` auto / light / dark）、`importedData`、`storageVersion`（3）。
- `migrateStorage()`：2.1.x / 2.2.0–2.5.0 的旧收藏要靠名单换算；没名单时先不换，导入后再换。
- 修改内置联系人或座机只写一条 `contactOverrides`，长按菜单可「↩️ 恢复原信息」。
- 号码统一用 `normalizePhone`：只有 +86/0086 后面跟 11 位手机号时才去掉 86。
- 搜索最多渲染 100 条（`MAX_RESULTS`）；卡片事件在三个列表容器上各绑一次（事件委托）。
- **按部门/单位找人**：联系人页不搜索时是目录，点进「部门页 / 单位页」（`.sub-sheet`）。通话页搜部门名（汉字至少 2 个，拼音首字母至少 3 个，全拼至少 4 个，从头对上）时最上面先出部门。部门只按名单里填的，不按姓名去猜。拨号一律拨长号。
- 打开 App 自动聚焦搜索框弹出系统键盘。**不要加 T9**（用户明确不要）。
- **字号**：`style.css` 里所有 `font-size` 都写成 `calc(Npx * var(--fs))`。`AppActivity` 里 `setTextZoom(100)`，不跟系统字体大小。
- **深色**：颜色尽量用 `style.css` 开头的变量。写死了浅色的，在 `dark.css` 里补一条深色的。
- **换图标**：加图标要同时改四处：`AndroidManifest.xml` 加 alias、`res/mipmap-*` 放图、`AppearancePlugin.java` 的 `ICONS`、`theme.js` 的 `ICONS`（再放一张 `www/img/icons/名字.png`）。**不要改 alias 的名字**，改了用户桌面上的图标会掉。
- **包名（`applicationId` = com.contacts.zhonghe）不要改**，改了老用户没法覆盖安装。App 显示的名字可以改（`strings.xml`、`capacitor.config.json`、两个 `index.html`）。
- 没有安卓壳时（直接用浏览器打开）：通话页显示“通话记录需要在安卓手机上使用”，拨号走 `tel:`。

## 界面设计
- 仓库里装了两个设计 skill（`.claude/skills/`，都是 Apache 2.0）：`impeccable`（去 AI 味、体检、打磨、收敛）和 `frontend-design`。
- 风格「系统原生」：全白、蓝色只用在选中和收藏、通话次数用灰字、只有未接用红字；底部导航是液态玻璃。列表**不要头像**，左右留白 28px，每人两行：名字 + 灰色单位，号码 + 通话次数。深色用**深灰底**（不是纯黑）。
- **手感**：能点的东西按下去要有反馈（列表行 `.pressing`，按钮缩到 0.94–0.97）；左右换页松手再换（`bindSwipe`；2.10.0 试过跟手，手机上反而卡，2.11.1 退回，不要再改成跟手）；长按菜单是底部操作单（`.action-sheet`）；对话框用 `closeOverlay()` 关。
- **动效**：曲线用 `--ease-out` / `--ease-drawer`，不要回弹；出比进快；天天打字、点击的地方不放动画；不要彩色发光。`prefers-reduced-motion` 时去掉位移。
- **液态玻璃**（2.12.0，参考 liquidglass.onemorethink.dev，只借思路、纯 CSS 做）：玻璃只用在能点的小控件上（底部导航、选择器 `.glass-seg`、开关、新建按钮、小提示），列表和卡片不上玻璃。选中块换位置时滑过去、滑的那一下变成玻璃（`Theme.lensOn` 加 `.moving`，滑到位就去掉），平时不额外计算；**玻璃块不要盖在字上面**（2.12.0 试用时 dudu 觉得像东西挡在前面）；底部导航的镜片不用 SVG 滤镜，免得拖慢换页。那个网站的代码是 React + WebGL2，不要搬进来。
- **灰字**：`--txt2` / `--txt3` 对比度都过 4.5，别用更淡的灰写字。

## 打包
**云端打包**：仓库 Actions 页面手动运行「打包 APK」（`.github/workflows/build-apk.yml`），成品在运行结果的 Artifacts 里。签名用仓库 Secret `DEBUG_KEYSTORE_BASE64`（原来那台 Mac 的 debug.keystore 转成 base64），工作流会核对签名 SHA1，不一致就失败（签名不一致的话老用户没法覆盖安装）。从 main 打包时自动在 Releases 发 `v版本号`，附 APK 和电脑版 html（文件名用拼音）；同一版本号再打会替换文件，所以发新版先升 `android/app/build.gradle` 的 `versionCode` / `versionName`，再改 `app.js` 的 `APP_VERSION`。

**本地打包**（要 JDK 21 + Android SDK）：
```bash
npm install
npx cap sync android
cd android && ./gradlew assembleDebug
```

**云端容器装依赖**：`package-lock.json` 指向 npmmirror，容器连不上，`npm ci` 会卡住；临时在别的目录 `npm install --registry https://registry.npmjs.org xlsx@0.18.5 pinyin@4.0.0`，再用 `NODE_PATH` 指过去。

## 测试
```bash
python -m http.server 8000
# 打开 http://localhost:8000/tests/mock.html（手机版）、http://localhost:8000/desktop/（电脑版）
# 导入 docs/示例通讯录.xlsx 试用
```
