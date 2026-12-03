// 生成电脑网页版：一个 html 文件，双击就能在浏览器里用，不用联网、不用装东西。
// 用法：
//   node scripts/make-web.js                       生成 dist/口袋通讯录-电脑版.html
//   node scripts/make-web.js 输出.html             生成到指定位置
// 页面在 desktop/ 里（index.html 引用的 css、js 都会塞进这一个文件）。
// 2.11.0 起文件里不带名单：第一次打开时在右上角「导入通讯录」选 Excel，名单存在那台电脑的浏览器里。
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const desktopDir = path.join(root, "desktop");
const args = process.argv.slice(2);
const out = path.resolve(args.find(a => !a.startsWith("--")) ||
  path.join(root, "dist", "口袋通讯录-电脑版.html"));

const version = /versionName\s+"([^"]+)"/.exec(fs.readFileSync(path.join(root, "android/app/build.gradle"), "utf8"))[1];
const now = new Date();
const date = now.getFullYear() + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" + String(now.getDate()).padStart(2, "0");

function read(rel, tag) {
  const file = path.join(desktopDir, rel);
  const text = fs.readFileSync(file, "utf8");
  // 内容里要是有 </script（或 css 里有 </style），浏览器会以为这段提前结束了
  if (new RegExp("</" + tag, "i").test(text)) throw new Error(rel + " 里有 </" + tag + ">，不能直接塞进 html");
  return text;
}

let html = fs.readFileSync(path.join(desktopDir, "index.html"), "utf8");
// 开发时用的说明换成给收到文件的人看的
html = html.replace(/<!--[\s\S]*?-->\n\s*<link/, "<!-- 口袋通讯录电脑版 " + version + "，" + date + " 生成。文件里不带名单，第一次打开时导入 Excel。 -->\n  <link");
html = html.replace(/<link rel="stylesheet" href="([^"]+)">/g, (m, href) => "<style>\n" + read(href, "style") + "\n</style>");
html = html.replace(/<script src="([^"]+)"><\/script>/g, (m, src) => {
  const stamp = src === "desktop.js" ? "<script>window.WEB_BUILD = " + JSON.stringify({ version, date }) + ";</script>\n  " : "";
  return stamp + "<script>\n" + read(src, "script") + "\n</script>";
});

// 图片（左上角的图标）转成文字直接写进 html，单个文件也能显示
html = html.replace(/<img([^>]*?) src="([^"]+\.png)"/g, (m, attrs, src) =>
  "<img" + attrs + ' src="data:image/png;base64,' + fs.readFileSync(path.join(desktopDir, src)).toString("base64") + '"');

fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, html, "utf8");
console.log("已生成 " + out + "（" + Math.round(fs.statSync(out).size / 1024) + " KB，版本 " + version + "）");
