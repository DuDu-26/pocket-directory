// 生成 www/data/pinyin-dict.js：App 和电脑版给导入的名字、部门名算拼音用的单字拼音表。
// 2.11.0 起安装包不带名单，名单里的字事先不知道，所以收全常用汉字（GB2312 一二级，6763 个）。
//   window.PINYIN_DICT    单字的普通读音，比如 解 → jie
//   window.PINYIN_SURNAME 当姓用时读音不一样的字，比如 解 → xie、单 → shan（名字的第一个字用它）
// 原来表里已有的字保持原来的读音（以前按名单校对过）。
// 用法（要装 pinyin@4）：node scripts/make-pinyin-dict.js
const fs = require("fs");
const path = require("path");
const { pinyin } = require("pinyin");

const file = path.join(__dirname, "../www/data/pinyin-dict.js");
const old = {};
if (fs.existsSync(file)) {
  const text = fs.readFileSync(file, "utf8");
  const m = /window\.PINYIN_DICT = (\{[^;]*\});/.exec(text);
  if (m) Object.assign(old, JSON.parse(m[1]));
}

// GB2312 汉字区：高字节 B0–F7，低字节 A1–FE
const dec = new TextDecoder("gb18030");
const chars = [];
for (let hi = 0xb0; hi <= 0xf7; hi++) {
  for (let lo = 0xa1; lo <= 0xfe; lo++) {
    const ch = dec.decode(new Uint8Array([hi, lo]));
    if (/^[一-鿿]$/.test(ch)) chars.push(ch);
  }
}
for (const ch in old) if (!chars.includes(ch)) chars.push(ch);

const dict = {}, surname = {};
for (const ch of chars) {
  const normal = old[ch] || pinyin(ch, { style: 0 })[0][0];
  if (!/^[a-z]+$/.test(normal)) continue;
  dict[ch] = normal;
  const sn = pinyin(ch, { style: 0, mode: "surname" })[0][0];
  if (/^[a-z]+$/.test(sn) && sn !== normal) surname[ch] = sn;
}

fs.writeFileSync(file,
  "window.PINYIN_DICT = " + JSON.stringify(dict) + ";\n" +
  "window.PINYIN_SURNAME = " + JSON.stringify(surname) + ";\n", "utf8");
console.log("已生成 " + file + "：" + Object.keys(dict).length + " 个字，姓氏读音不同的 " + Object.keys(surname).length + " 个（" +
  Math.round(fs.statSync(file).size / 1024) + " KB）");
