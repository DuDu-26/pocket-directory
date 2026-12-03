// 生成通讯录导入模板（Excel）。名单只在自己电脑上，生成的 Excel 不要放进仓库。
// 用法：
//   node scripts/make-template.js 输出.xlsx --empty                 空白模板，只有两行示例
//   node scripts/make-template.js 输出.xlsx --sample                示例名单（几十个假的人，试用、截图用）
//   node scripts/make-template.js 输出.xlsx --data-dir 目录         把老版本的数据文件（contacts.js、landlines.js）转成 Excel
// 第三种是给 2.10.0 以前安装包里自带名单的老用户用的：转出来的 Excel 带两列隐藏的「App编号」「App拼音」，
// 老手机装新版后导入它，收藏还能对上原来的人（规则见 www/js/import-core.js）。
const fs = require("fs");
const path = require("path");
const XLSX = require("xlsx");

const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const out = args.find((a, i) => !a.startsWith("--") && !/^--data-dir$/.test(args[i - 1] || ""));
const mode = args.includes("--empty") ? "empty" : args.includes("--sample") ? "sample" : opt("--data-dir") ? "data" : null;
if (!out || !mode) {
  console.error("用法：node scripts/make-template.js 输出.xlsx --empty | --sample | --data-dir 目录");
  process.exit(1);
}

const GUIDE = [
  ["通讯录 · 导入模板"],
  [],
  ["怎么用", "改好后把这个文件发给要用的人，在 App 右上角「设置 → 导入通讯录」选它（电脑版点右上角「导入通讯录」），名单就更新好了，不用装新版。"],
  ["两张表", "「员工手机」：姓名、单位、部门、手机号。「座机」：部门、姓名、分机、长号。只要其中一张也行，另一份保持原样。"],
  ["认人", "员工按「姓名 + 单位」，座机按「部门 + 姓名」。一样的就是同一个人，收藏不会丢。"],
  ["新来的人", "加一行就行，不用填任何编号。"],
  ["离开的人", "整行删掉。"],
  ["改名、换单位", "算删掉一个旧的、加一个新的，以前对他的收藏会没掉。"],
  ["要放全部人", "表里没有的人，导入后会从 App 里删掉。"],
  ["单位的顺序", "App 里按单位分组时，照这张表里单位第一次出现的先后排。"],
  [],
  ["这个文件里有大家的手机号，只发给要用的人，不要发到外面的群或公开网盘。"]
];

const EMP_HEAD = ["姓名", "单位", "部门", "手机号"];
const LAND_HEAD = ["部门", "姓名", "分机", "长号"];
let empRows = [], landRows = [], hidden = false;

if (mode === "empty") {
  empRows = [
    ["张三", "示例公司", "财务部", "13800000000"],
    ["李四", "示例公司北京分公司", "", "13900000000"]
  ];
  landRows = [
    ["综合管理部", "张三", "7001", "88880001"],
    ["综合管理部", "王五", "7002", "88880002"]
  ];
} else if (mode === "sample") {
  // 假名单：名字是随手拼的，号码都是 138/139 0000 开头的假号
  const SN = "王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林郑";
  const GN = ["建国", "秀英", "子涵", "文静", "思远", "海燕", "志强", "浩然", "美玲", "卫东", "晓明", "丽娟", "俊峰", "欣怡", "宇轩", "雅琴"];
  const UNITS = [["本部", ["财务部", "人力资源部", "综合管理部", "技术部"]], ["北京分公司", ["销售一部", "销售二部"]], ["上海分公司", ["项目部"]], ["广州办事处", [""]]];
  let n = 0;
  UNITS.forEach(([unit, depts]) => {
    for (let i = 0; i < 8; i++, n++) {
      const name = SN[(n * 7) % SN.length] + GN[(n * 5) % GN.length];
      empRows.push([name, unit, depts[i % depts.length], "13" + (8 + n % 2) + "0000" + String(1000 + n).slice(-4)]);
    }
  });
  ["公司领导", "财务部", "人力资源部", "综合管理部", "技术部"].forEach((dept, d) => {
    for (let i = 0; i < (d ? 3 : 2); i++) {
      const name = SN[(d * 3 + i * 11) % SN.length] + GN[(d * 7 + i) % GN.length];
      const ext = String(7000 + d * 10 + i);
      landRows.push([dept, name, ext, "8888" + ext]);
    }
  });
} else {
  // 老版本的数据文件：window.CONTACTS_DATA = [...]; / window.LANDLINES_DATA = {...};
  const dir = path.resolve(opt("--data-dir"));
  const load = (file, v) => {
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    return JSON.parse(text.slice(text.indexOf("=") + 1).replace(/;\s*$/, ""));
  };
  const pyOf = p => p.pinyin && p.pinyinInitials ? p.pinyin + "|" + p.pinyinInitials : "";
  hidden = true;
  empRows = load("contacts.js", "CONTACTS_DATA").map(c => [c.name, c.company || "", c.dept || "", c.phone, String(c.id), pyOf(c)]);
  const land = load("landlines.js", "LANDLINES_DATA");
  for (const dept in land) land[dept].forEach(p => landRows.push([dept, p.name, String(p.short || ""), String(p.long || ""), String(p.id), pyOf(p)]));
}

// 所有格子都存成文本，号码开头的 0 才不会被 Excel 吃掉。hidden：后两列「App编号」「App拼音」藏起来
function sheet(head, rows, widths) {
  if (hidden) head = head.concat(["App编号", "App拼音"]);
  const ws = XLSX.utils.aoa_to_sheet([head, ...rows]);
  for (const ref in ws) {
    if (ref[0] === "!") continue;
    ws[ref].t = "s"; ws[ref].v = String(ws[ref].v); ws[ref].z = "@";
  }
  ws["!cols"] = widths.map(w => ({ wch: w }));
  if (hidden) ws["!cols"].push({ wch: 8, hidden: true }, { wch: 16, hidden: true });
  return ws;
}

const wb = XLSX.utils.book_new();
const guide = XLSX.utils.aoa_to_sheet(GUIDE);
guide["!cols"] = [{ wch: 14 }, { wch: 80 }];
XLSX.utils.book_append_sheet(wb, guide, "填写说明");
XLSX.utils.book_append_sheet(wb, sheet(EMP_HEAD, empRows, [10, 24, 14, 15]), "员工手机");
XLSX.utils.book_append_sheet(wb, sheet(LAND_HEAD, landRows, [20, 10, 8, 12]), "座机");
XLSX.writeFile(wb, out);
console.log("已生成 " + out + "（员工 " + empRows.length + " 人，座机 " + landRows.length + " 条" + (hidden ? "，带隐藏的 App编号、App拼音" : "") + "）");
