// 导入模板的检查和对比。App 设置页的「导入通讯录」和电脑版（desktop/）共用这一份。
// 输入：Excel 里每张表的内容（二维数组，第一行是表头）+ 现在的数据；
// 输出：新的数据、变化清单、问题清单。这里不读文件、不存数据，只算。
//
// 认人的规则（越简单越好）：
//   员工：姓名 + 单位 一样，就是同一个人；座机：部门 + 姓名 一样，就是同一个。
//   认出来的人沿用原来的 id，收藏和修改（员工 s+序号，座机 d+序号，序号 = id + 1）就不会丢。
//   认不出来的是新人，App 自己接着最大的号往后编，模板里不用填任何编号。
//   改了名字或换了单位/部门，算删掉一个旧的、加一个新的。
//   同一单位里真有两个同名的，先按手机号（座机按长号）对，对不上的按先后顺序对。
//
// 隐藏的两列（2.11.0 起，make-template.js 生成正本时自动填，人不用管）：
//   「App编号」：这个人在 App 里的 id。2.11.0 起安装包不带名单，手机第一次导入时还没有「原来的人」可对，
//              就按这一列沿用老版本的 id，原来的收藏才对得上。手机上已经有名单时先照上面的规则认人，
//              认不出的再看这一列：编号和姓名都一样也算同一个人（单位改了写法时收藏不丢）。
//   「App拼音」：「全拼|首字母」，比如 xielingyue|xly。电脑上算的，姓氏多音字已经处理好，有就用它。
(function(root) {
  "use strict";

  // 表头的不同叫法，括号里的说明会先去掉，比如「部门（选填）」当作「部门」。认不出的列（比如序号、工号）不管。
  var ALIASES = {
    name: ["姓名", "员工姓名"],
    company: ["单位", "公司"],
    phone: ["手机号", "手机", "联系方式"],
    dept: ["部门"],
    short: ["分机", "分机号", "短号"],
    long: ["长号", "座机", "座机号"],
    uid: ["App编号"],
    pyHint: ["App拼音"]
  };
  var cleanHead = h => String(h).replace(/[（(].*?[）)]/g, "").replace(/\s/g, "");
  function fieldOf(head) {
    var h = cleanHead(head);
    for (var f in ALIASES) if (ALIASES[f].includes(h)) return f;
    return null;
  }

  var cell = v => (v == null ? "" : String(v).trim());
  var noSpace = v => cell(v).replace(/\s/g, "");
  var digitsOnly = v => cell(v).replace(/[\s\-－—–()（）]/g, "");
  // 手机号：去掉空格、横线，+86 / 0086 / 86 后面跟 11 位手机号时去掉 86（和 App 里 normalizePhone 一样）
  var mobile = v => digitsOnly(v).replace(/^(\+86|0086|86)(?=1\d{10}$)/, "");

  // 给表里每一行定下 id：同一个 key 的原来的人，先按号码对，再按先后顺序对；对不上的接着最大的号往后编。
  // rows: [{ key, num, nm, uid }]；olds: [{ id, key, num, nm }]
  function matchIds(rows, olds) {
    // 手机上还没有名单（第一次导入）：有「App编号」的按它定 id，其余的接着最大的号往后编
    if (!olds.length) {
      var used = new Set();
      rows.forEach(function(r) {
        var n = /^\d+$/.test(r.uid || "") ? +r.uid : -1;
        if (n >= 0 && !used.has(n)) { r.id = n; used.add(n); }
      });
      var nx = rows.reduce((m, r) => r.id != null ? Math.max(m, r.id + 1) : m, 0);
      rows.forEach(function(r) { if (r.id == null) r.id = nx++; });
      return;
    }
    var byKey = new Map();
    olds.forEach(o => (byKey.get(o.key) || byKey.set(o.key, []).get(o.key)).push(o));
    var next = olds.reduce((m, o) => Math.max(m, o.id + 1), 0);
    var taken = new Set();
    function take(r, o) { r.id = o.id; r.matched = true; taken.add(o.id); }
    rows.forEach(function(r) {
      var o = (byKey.get(r.key) || []).find(o => !taken.has(o.id) && o.num && o.num === r.num);
      if (o) take(r, o);
    });
    rows.forEach(function(r) {
      if (r.id != null) return;
      var o = (byKey.get(r.key) || []).find(o => !taken.has(o.id));
      if (o) take(r, o);
    });
    // 还没认出来的：「App编号」一样、姓名也一样，也算原来那个人（比如 Excel 里单位从全称改成了简称）
    var byId = new Map(olds.map(o => [o.id, o]));
    rows.forEach(function(r) {
      if (r.id != null || !/^\d+$/.test(r.uid || "")) return;
      var o = byId.get(+r.uid);
      if (o && !taken.has(o.id) && o.nm === r.nm) take(r, o);
    });
    rows.forEach(function(r) { if (r.id == null) r.id = next++; });
  }

  // sheets: [{ name, rows }]；old: { contacts, landlines }；pinyinOf(name) → { pinyin, pinyinInitials }
  function run(sheets, old, pinyinOf) {
    var errors = [], warnings = [], sections = [];
    var res = { contacts: null, landlines: null, errors: errors, warnings: warnings, sections: sections, bigRemoval: null, empSheet: null, landSheet: null };

    // 名字没变的沿用原来的拼音（电脑上算的更准，姓氏多音字已经处理过）
    var oldPy = new Map();
    old.contacts.forEach(c => oldPy.set(c.name, c));
    for (var d in old.landlines) old.landlines[d].forEach(p => oldPy.set(p.name, p));
    function py(name, hint) {
      var o = oldPy.get(name);
      if (o) return { pinyin: o.pinyin, pinyinInitials: o.pinyinInitials };
      var h = /^([a-z]+)\|([a-z]+)$/.exec(cell(hint).toLowerCase());
      return h ? { pinyin: h[1], pinyinInitials: h[2] } : pinyinOf(name);
    }

    // ── 按表头认出哪张是员工表、哪张是座机表 ──
    var empSheet = null, landSheet = null;
    sheets.forEach(function(sh) {
      if (!sh.rows.length) return;
      var fields = sh.rows[0].map(fieldOf);
      var records = sh.rows.slice(1).map(function(r, i) {
        var o = { row: i + 2 };
        fields.forEach(function(f, j) { if (f) o[f] = r[j]; });
        return o;
      }).filter(o => Object.keys(o).some(k => !/^(row|uid|pyHint)$/.test(k) && cell(o[k])));  // 跳过空行（只剩隐藏列的也算空行）
      var one = { name: sh.name, records: records };
      if (fields.includes("long") || fields.includes("short")) {
        if (landSheet) errors.push("有两张表都像座机表：「" + landSheet.name + "」「" + sh.name + "」"); else landSheet = one;
      } else if (fields.includes("phone")) {
        if (empSheet) errors.push("有两张表都像员工表：「" + empSheet.name + "」「" + sh.name + "」"); else empSheet = one;
      }
    });
    if (!empSheet && !landSheet) {
      errors.push("没认出员工表或座机表。员工表要有「手机号」列，座机表要有「分机」或「长号」列。");
      return res;
    }
    res.empSheet = empSheet && empSheet.name;
    res.landSheet = landSheet && landSheet.name;

    function section(title) { var s = { title: title, groups: [], note: "" }; sections.push(s); return s; }
    function group(s, label, items) { if (items.length) s.groups.push({ label: label, items: items }); }

    // ── 员工手机 ──
    if (empSheet) {
      var where = r => "「" + empSheet.name + "」第 " + r.row + " 行";
      var people = [], seenPhone = new Map();
      empSheet.records.forEach(function(r) {
        var p = { name: noSpace(r.name), company: cell(r.company), phone: mobile(r.phone), dept: cell(r.dept), row: r.row, uid: cell(r.uid), pyHint: r.pyHint };
        if (!p.name) { errors.push(where(r) + "没有姓名"); return; }
        if (!p.phone) { warnings.push(where(r) + p.name + " 没有手机号，不导入"); return; }
        if (!/^1\d{10}$/.test(p.phone)) warnings.push(where(r) + p.name + " 的手机号 " + p.phone + " 不是 11 位手机号，仍会导入");
        if (seenPhone.has(p.phone)) warnings.push(where(r) + p.name + " 和第 " + seenPhone.get(p.phone).row + " 行 " + seenPhone.get(p.phone).name + " 手机号相同");
        else seenPhone.set(p.phone, p);
        if (!p.company) warnings.push(where(r) + p.name + " 没填单位，会显示为「未填单位」");
        p.key = p.name + "|" + p.company; p.num = p.phone; p.nm = p.name;
        people.push(p);
      });

      var oldList = old.contacts;
      matchIds(people, oldList.map(c => ({ id: c.id, key: c.name + "|" + (c.company || ""), num: c.phone, nm: c.name })));
      var oldById = new Map(oldList.map(c => [c.id, c]));
      var knownCo = new Set(oldList.map(c => c.company));
      var added = [], changed = [], newCo = new Set();
      var contacts = people.map(function(p) {
        if (p.company && !knownCo.has(p.company)) newCo.add(p.company);
        var o = oldById.get(p.id);
        var c = { id: p.id };
        if (p.matched && o.empId) c.empId = o.empId;  // 老数据带的工号留着，不影响什么
        Object.assign(c, { name: p.name, company: p.company, phone: p.phone });
        if (p.dept) c.dept = p.dept;
        Object.assign(c, py(p.name, p.pyHint));
        var label = p.name + "（" + (p.company || "未填单位") + "）";
        if (!p.matched) { added.push(label); return c; }
        var d = [];
        if ((o.company || "") !== (c.company || "")) d.push("单位 " + (o.company || "未填单位") + " → " + (c.company || "未填单位"));
        if (o.phone !== c.phone) d.push("手机 " + o.phone + " → " + c.phone);
        if ((o.dept || "") !== (c.dept || "")) d.push("部门 " + (o.dept || "无") + " → " + (c.dept || "无"));
        if (d.length) changed.push(label + "：" + d.join("，"));
        return c;
      }).sort((a, b) => a.id - b.id);
      var kept = new Set(contacts.map(c => c.id));
      var removed = oldList.filter(c => !kept.has(c.id)).map(c => c.name + "（" + (c.company || "未填单位") + "）");

      var s = section("员工手机：原来 " + oldList.length + " 人，导入后 " + contacts.length + " 人");
      group(s, "新增", added);
      group(s, "删除（表里没有了）", removed);
      group(s, "信息有变化", changed);
      group(s, "新出现的单位（会显示全称）", Array.from(newCo));
      if (!s.groups.length) s.note = "没有变化";
      if (removed.length > oldList.length * 0.1) res.bigRemoval = { count: removed.length, total: oldList.length };
      res.contacts = contacts;
      // 单位的先后照表里第一次出现的顺序，App 里按单位分组时用
      res.units = Array.from(new Set(people.map(p => p.company || "未填单位")));
    }

    // ── 座机 ──
    if (landSheet) {
      var whereL = r => "「" + landSheet.name + "」第 " + r.row + " 行";
      var lines = [];
      landSheet.records.forEach(function(r) {
        var p = { dept: cell(r.dept), name: noSpace(r.name), short: digitsOnly(r.short), long: digitsOnly(r.long), uid: cell(r.uid), pyHint: r.pyHint };
        if (!p.dept) { errors.push(whereL(r) + "（" + (p.name || "无名") + "）没有部门"); return; }
        if (!p.name) { errors.push(whereL(r) + "（" + p.dept + "）没有姓名"); return; }
        if (!p.long && !p.short) { warnings.push(whereL(r) + p.dept + " " + p.name + " 分机和长号都没填，不导入"); return; }
        if (!p.long) warnings.push(whereL(r) + p.dept + " " + p.name + " 没有长号，只能看分机号");
        else if (!/^\d{8}$/.test(p.long)) warnings.push(whereL(r) + p.dept + " " + p.name + " 的长号 " + p.long + " 不是 8 位");
        if (p.short && !/^\d{4}$/.test(p.short)) warnings.push(whereL(r) + p.dept + " " + p.name + " 的分机 " + p.short + " 不是 4 位");
        p.key = p.dept + "|" + p.name; p.num = p.long; p.nm = p.name;
        lines.push(p);
      });

      var oldLand = old.landlines, oldL = [];
      for (var dd in oldLand) oldLand[dd].forEach(p => oldL.push(Object.assign({ dept: dd }, p)));
      matchIds(lines, oldL.map(o => ({ id: o.id, key: o.dept + "|" + o.name, num: String(o.long || ""), nm: o.name })));
      var oldLById = new Map(oldL.map(o => [o.id, o]));
      var land = {}, addedL = [], changedL = [];
      lines.forEach(function(p) {
        (land[p.dept] = land[p.dept] || []).push(Object.assign({ id: p.id, name: p.name, short: p.short, long: p.long }, py(p.name, p.pyHint)));
        var label = p.dept + " " + p.name;
        if (!p.matched) { addedL.push(label); return; }
        var o = oldLById.get(p.id), d = [];
        if (String(o.short || "") !== p.short) d.push("分机 " + (o.short || "无") + " → " + (p.short || "无"));
        if (String(o.long || "") !== p.long) d.push("长号 " + (o.long || "无") + " → " + (p.long || "无"));
        if (d.length) changedL.push(label + "：" + d.join("，"));
      });
      var keptL = new Set(lines.map(p => p.id));
      var removedL = oldL.filter(o => !keptL.has(o.id)).map(o => o.dept + " " + o.name);

      var sl = section("座机：原来 " + Object.keys(oldLand).length + " 个部门 " + oldL.length + " 条，导入后 " + Object.keys(land).length + " 个部门 " + lines.length + " 条");
      group(sl, "新增", addedL);
      group(sl, "删除", removedL);
      group(sl, "号码有变化", changedL);
      group(sl, "新部门", Object.keys(land).filter(d => !oldLand[d]));
      group(sl, "没有了的部门", Object.keys(oldLand).filter(d => !land[d]));
      if (!sl.groups.length) sl.note = JSON.stringify(Object.keys(oldLand)) === JSON.stringify(Object.keys(land)) ? "没有变化" : "只有部门顺序变了";
      res.landlines = land;
    }
    return res;
  }

  var api = { run: run };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ContactsImport = api;
})(this);
