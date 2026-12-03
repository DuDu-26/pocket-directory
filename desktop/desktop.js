// 电脑网页版：在电脑上快速查号码。首页像手机 App 的首页：大搜索框、搜索记录、常用（收藏）、最近查过的人；
// 整张座机表收在「按部门找」里，不一打开就铺满电话。
// 名单和 App 同一份（www/data），也能导入同一份 Excel 模板（规则在 www/js/import-core.js）。
// 不碰 App 的代码，也不影响 APK。
(function() {
  "use strict";

  var MAX_EMP = 100;    // 员工最多先显示多少人，多了点「显示全部」
  var MAX_HISTORY = 10; // 搜索记录留几条
  var MAX_RECENT = 8;   // 最近查过的人留几个
  // 存在这个浏览器里的东西（file:// 打开的所有本地网页共用一个存储，所以都带前缀）
  var KEY = {
    imported: "zhzxWeb.importedData",   // 导入的名单，和 App 的 importedData 一个格式
    fav: "zhzxWeb.favorites",           // 常用：["d12", "s305", …]，和 App 一样按序号记
    history: "zhzxWeb.history",         // 搜索记录：["财务", "wang", …]，新的在前
    recent: "zhzxWeb.recent",           // 最近查过的人：[{ k: "d12", t: 时间 }, …]
    motion: "zhzxWeb.motion"            // 右上角动效开关："on" / "off"；没选过就跟系统的「减少动态效果」（index.html 开头先读一次）
  };

  // 名单不放进这个文件（名单不能放到 GitHub 上）：第一次打开时导入 Excel，存在这个浏览器里（zhzxWeb.importedData）
  var build = window.WEB_BUILD || null;   // make-web.js 生成单文件时写进来：{ version, date }

  var land = [], emps = [], depts = [], companies = [], byKey = new Map();
  var favs = [], history = [], recent = [];
  var view = "home";      // home 首页 / search 搜索结果 / dept 按部门找
  var showAllEmp = false;
  var sel = -1;           // 键盘 ↑↓ 选中的是第几行
  var spyLock = 0;       // 点了左边的部门以后，滚动途中目录高亮先不跟着变

  var $ = function(s) { return document.querySelector(s); };
  var $$ = function(s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };

  // ── 存储 ──
  function readJSON(key, def) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch (e) { return def; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  // ── 名单 ──
  // 单位照 Excel 里写的显示，空着的归到「未填单位」
  function shortCo(full) { return full || "未填单位"; }

  // 导入时给新名字算拼音（和 App 一样用单字拼音表；名字没变的沿用原来的拼音）
  function namePinyin(name, plain) {  // plain：不是人名（部门名），第一个字不按姓氏读
    var dict = window.PINYIN_DICT || {}, surname = plain ? {} : window.PINYIN_SURNAME || {};
    var full = "", ini = "", first = true;
    for (var ch of name) {
      var py = (first && surname[ch]) || dict[ch];
      first = false;
      if (py) { full += py; ini += py.charAt(0); }
      else if (/[a-z0-9]/i.test(ch)) { full += ch.toLowerCase(); ini += ch.toLowerCase(); }
    }
    return { pinyin: full, pinyinInitials: ini };
  }

  function load() {
    var imp = readJSON(KEY.imported, null);
    var contacts = imp && imp.contacts || [];
    var landlines = imp && imp.landlines || {};

    land = []; depts = []; byKey = new Map();
    Object.keys(landlines).forEach(function(dept) {
      depts.push({ name: dept, n: landlines[dept].length });
      landlines[dept].forEach(function(p) {
        land.push({ kind: "land", key: "d" + (p.id + 1), name: p.name, dept: dept, short: String(p.short || ""), long: String(p.long || ""),
          py: p.pinyin || "", ini: p.pinyinInitials || "" });
      });
    });
    emps = contacts.map(function(c) {
      return { kind: "emp", key: "s" + (c.id + 1), name: c.name, sc: shortCo(c.company), dept: c.dept || "", phone: String(c.phone || ""),
        py: c.pinyin || "", ini: c.pinyinInitials || "" };
    });
    land.concat(emps).forEach(function(e) { byKey.set(e.key, e); });

    // 单位的先后照 Excel 里第一次出现的顺序（导入时记在 units 里）
    var order = imp && imp.units || [];
    var count = new Map();
    emps.forEach(function(e) { count.set(e.sc, (count.get(e.sc) || 0) + 1); });
    companies = Array.from(count).map(function(a) { return { name: a[0], n: a[1] }; }).sort(function(a, b) {
      var ia = order.indexOf(a.name), ib = order.indexOf(b.name);
      if (ia < 0) ia = 1e5;
      if (ib < 0) ib = 1e5;
      return ia - ib || a.name.localeCompare(b.name, "zh");
    });

    // 导入新名单后，离开的人从常用和最近里去掉（和 App 一样，免得序号以后编给新人时串到别人身上）
    // 还没导入名单时一个都不去
    var none = !byKey.size;
    favs = readJSON(KEY.fav, []).filter(function(k) { return none || byKey.has(k); });
    recent = readJSON(KEY.recent, []).filter(function(r) { return none || byKey.has(r.k); });
    history = readJSON(KEY.history, []);
    writeJSON(KEY.fav, favs);
    writeJSON(KEY.recent, recent);
    return imp;
  }

  // ── 搜索 ──
  // 一个词和一个人对得上吗？对得越准分越小，-1 是对不上。
  // 数字查号码（分机、长号、手机号），字母查拼音，汉字查姓名、部门、单位。
  function termScore(e, t) {
    if (/^\d+$/.test(t)) {
      var nums = e.kind === "land" ? [e.short, e.long] : [e.phone];
      var best = -1;
      nums.forEach(function(n) {
        if (!n) return;
        var s = n === t ? 0 : n.indexOf(t) === 0 ? 1 : n.indexOf(t) > 0 ? 3 : -1;
        if (s >= 0 && (best < 0 || s < best)) best = s;
      });
      return best;
    }
    if (/^[a-z]+$/.test(t)) {
      if (e.ini === t || e.py === t) return 0;
      if (e.ini.indexOf(t) === 0) return 1;
      if (e.py.indexOf(t) === 0) return 2;
      if (e.ini.indexOf(t) > 0) return 4;
      if (e.py.indexOf(t) > 0) return 5;
      return -1;
    }
    if (e.name === t) return 0;
    if (e.name.indexOf(t) === 0) return 1;
    if (e.name.indexOf(t) > 0) return 3;
    if (e.dept === t || (e.kind === "emp" && e.sc === t)) return 5;
    if (e.dept.indexOf(t) >= 0) return 6;
    if (e.kind === "emp" && e.sc.indexOf(t) >= 0) return 7;
    return -1;
  }

  // 空格隔开的几个词要都对得上，比如「财务 王」「北京 zh」
  function search(list, q) {
    var terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    var hits = [];
    list.forEach(function(e, i) {
      var total = 0;
      for (var t of terms) {
        var s = termScore(e, t);
        if (s < 0) return;
        total += s;
      }
      hits.push({ e: e, s: total, i: i });
    });
    hits.sort(function(a, b) { return a.s - b.s || a.i - b.i; });
    return hits.map(function(h) { return h.e; });
  }

  // ── 显示用的小工具 ──
  function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }

  // 11 位手机号分成 3-4-4，8 位座机分成 4-4，方便看和念
  function fmtPhone(p) {
    if (/^1\d{10}$/.test(p)) return p.slice(0, 3) + " " + p.slice(3, 7) + " " + p.slice(7);
    if (/^\d{8}$/.test(p)) return p.slice(0, 4) + " " + p.slice(4);
    return p;
  }

  function ago(t) {
    var d = Date.now() - t;
    if (d < 60e3) return "刚刚";
    if (d < 3600e3) return Math.floor(d / 60e3) + " 分钟前";
    if (d < 86400e3) return Math.floor(d / 3600e3) + " 小时前";
    if (d < 2 * 86400e3) return "昨天";
    if (d < 7 * 86400e3) return Math.floor(d / 86400e3) + " 天前";
    var x = new Date(t);
    return (x.getMonth() + 1) + "月" + x.getDate() + "日";
  }

  var IC = {
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2-6.2 3.2L7 14.2 2 9.3l6.9-1z"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    back: '<path d="m15 18-6-6 6-6"/>',
    next: '<path d="m9 18 6-6-6-6"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'
  };
  function ic(n, cls) { return '<svg class="ic' + (cls ? " " + cls : "") + '" viewBox="0 0 24 24" aria-hidden="true">' + IC[n] + '</svg>'; }

  // 一个人要显示的号码：座机只显示分机（在公司用座机拨分机就行），没有分机的才显示长号
  function mainNum(e) {
    if (e.kind === "emp") return { num: e.phone, who: e.name + " 手机", cls: "mob" };
    if (e.short) return { num: e.short, who: e.name + " 分机", cls: "ext" };
    if (e.long) return { num: e.long, who: e.name + " 长号", cls: "long" };
    return { num: "", who: "", cls: "" };
  }
  // 部门和单位同名（比如「工程事业部 · 工程事业部」）只写一次
  function subOf(e) { return e.kind === "land" ? e.dept : (e.dept && e.dept !== e.sc ? e.sc + " · " + e.dept : e.sc); }

  // 号码按钮：点一下复制（复制的号码不带空格）。鼠标移上去会出现复制小图标
  function numBtn(e, n) {
    if (!n.num) return '<span class="num none">—</span>';
    return '<button class="num ' + n.cls + '" data-copy="' + esc(n.num) + '" data-who="' + esc(n.who) + '" data-key="' + e.key + '">' +
      ic("copy") + '<span>' + esc(fmtPhone(n.num)) + '</span></button>';
  }
  function favBtn(e) {
    var on = favs.indexOf(e.key) >= 0;
    return '<button class="fav' + (on ? " on" : "") + '" data-fav="' + e.key + '" title="' + (on ? "从常用里拿掉" : "加到常用") + '" aria-label="常用">' + ic("star") + '</button>';
  }
  // 动画按顺序一个个出来：--i 是第几个（太多的就不再往后拖）
  function stagger(i) { return ' style="--i:' + Math.min(i, 14) + '"'; }

  // 一行：姓名、部门/单位、号码、常用星。withSub：按部门找时同一张卡片都是一个部门，不用再写
  function row(e, i, withSub) {
    var n = mainNum(e);
    return '<div class="row ' + e.kind + '"' + stagger(i) + (n.num ? ' data-copy="' + esc(n.num) + '" data-who="' + esc(n.who) + '" data-key="' + e.key + '"' : '') + '>' +
      '<span class="nm">' + esc(e.name) + '</span>' +
      (withSub ? '<span class="sub">' + esc(subOf(e)) + '</span>' : '') +
      numBtn(e, n) + favBtn(e) +
    '</div>';
  }

  function secHead(title, n, unit, extra) {
    return '<div class="sec-hd"><h2>' + title + '</h2>' + (n != null ? '<span class="sec-n">' + n + ' ' + unit + '</span>' : '') + (extra || '') + '</div>';
  }

  // 回到首页、进「按部门找」时，内容一条条浮上来；
  // 搜索结果是跟着打字出来的，每打一个字重画一次，直接换内容不放动画，免得打字时结果一直发虚、往上飘
  var painted = "";
  function paint(html, name) {
    var el = $("#view");
    var fresh = name !== painted && name !== "search";
    painted = name;
    el.className = "view view-" + name;
    el.innerHTML = html;
    if (fresh) { void el.offsetWidth; el.classList.add("in"); }
    sel = -1;
  }

  // ── 首页：常用 + 最近查过 ──
  function renderHome() {
    var html = '';

    html += '<section class="home-sec">' + secHead("常用", favs.length ? favs.length : null, "人",
      favs.length ? '<span class="sec-note">点一下复制号码</span>' : '');
    if (favs.length) {
      html += '<div class="tiles">' + favs.map(function(k, i) {
        var e = byKey.get(k), n = mainNum(e);
        return '<div class="tile"' + stagger(i) + ' data-copy="' + esc(n.num) + '" data-who="' + esc(n.who) + '" data-key="' + k + '">' +
          '<div class="tile-nm">' + esc(e.name) + '</div>' +
          '<div class="tile-sub">' + esc(subOf(e)) + '</div>' +
          '<div class="tile-num ' + n.cls + '">' + ic("copy") + esc(fmtPhone(n.num)) + '</div>' +
          '<button class="tile-x" data-fav="' + k + '" title="从常用里拿掉" aria-label="从常用里拿掉">' + ic("x") + '</button>' +
        '</div>';
      }).join("") + '</div>';
    } else {
      html += '<div class="card hint"' + stagger(0) + '>经常找的人放在这里，一眼就能看到。搜到人以后，点他那一行右边的 ' + ic("star", "inline") + ' 就加进来了。</div>';
    }
    html += '</section>';

    if (recent.length) {
      html += '<section class="home-sec">' + secHead("最近查过", null, "", '<button class="sec-act" data-act="clear-recent">清空</button>') +
        '<div class="card list">' + recent.map(function(r, i) {
          var e = byKey.get(r.k), n = mainNum(e);
          return '<div class="row ' + e.kind + '"' + stagger(favs.length + i) + ' data-copy="' + esc(n.num) + '" data-who="' + esc(n.who) + '" data-key="' + e.key + '">' +
            '<span class="nm">' + esc(e.name) + '</span><span class="sub">' + esc(subOf(e)) + '</span>' +
            '<span class="when">' + ago(r.t) + '</span>' + numBtn(e, n) + favBtn(e) + '</div>';
        }).join("") + '</div></section>';
    }

    html += '<section class="home-sec">' + secHead("按部门、按单位", null, "") + '<div class="browse"' + stagger(favs.length + recent.length + 1) + '>' +
      '<button class="browse-card main" data-act="dept">' + ic("grid") + '<span class="browse-t">按部门找座机</span><span class="browse-s">' + depts.length + ' 个部门，' + land.length + ' 部分机</span>' + ic("next", "go") + '</button>' +
      companies.map(function(c) {
        return '<button class="browse-card co" data-q="' + esc(c.name) + '"><span class="browse-t">' + esc(c.name) + '</span><span class="browse-s">' + c.n + ' 人</span></button>';
      }).join("") + '</div></section>';

    paint(html, "home");
  }

  // 搜索框下面的搜索记录：点一下再搜一次
  function renderHistory() {
    var box = $("#history");
    if (!history.length || view !== "home") { box.innerHTML = ""; box.classList.remove("show"); return; }
    box.innerHTML = '<span class="hist-label">' + ic("clock") + '搜索记录</span>' + history.map(function(h, i) {
      return '<button class="hist" data-q="' + esc(h) + '"' + stagger(i) + '>' + esc(h) + '</button>';
    }).join("") + '<button class="hist-clear" data-act="clear-history">清空</button>';
    box.classList.add("show");
  }

  // ── 搜索结果 ──
  function renderSearch(q) {
    var L = search(land, q), E = search(emps, q);
    var html = "", i = 0;
    if (L.length) {
      html += '<section class="hits">' + secHead("座机", L.length, "部") + '<div class="card list">' +
        L.map(function(e) { return row(e, i++, true); }).join("") + '</div></section>';
    }
    if (E.length) {
      var shown = showAllEmp ? E : E.slice(0, MAX_EMP);
      html += '<section class="hits">' + secHead("手机", E.length, "人") + '<div class="card list">' +
        shown.map(function(e) { return row(e, i++, true); }).join("") +
        (shown.length < E.length ? '<button class="more" data-act="all">还有 ' + (E.length - shown.length) + ' 人，全部显示</button>' : '') +
        '</div></section>';
    }
    if (!html) {
      html = '<div class="card empty"><p>没有找到「' + esc(q) + '」</p>' +
        '<p class="empty-tip">试试只输姓，或者输拼音首字母。名单不是最新的话，点右上角「导入通讯录」选最新的 Excel。</p></div>';
    }
    paint(html, "search");
  }

  // ── 按部门找：左边部门目录（滚动时跟着高亮），右边按顺序一个部门一张卡片，卡片里的人排成几列 ──
  function renderDept() {
    var byDept = {};
    land.forEach(function(e) { (byDept[e.dept] = byDept[e.dept] || []).push(e); });
    var html = '<div class="dept-title"><button class="back" data-act="home">' + ic("back") + '首页</button>' +
      '<h2>按部门找座机</h2><span class="sec-n">' + depts.length + ' 个部门，' + land.length + ' 部分机</span></div>' +
      '<div class="dept-layout"><nav class="dept-nav" aria-label="部门">' + depts.map(function(d, i) {
        return '<button data-dept="' + i + '"' + (i === 0 ? ' class="on"' : '') + '><span>' + esc(d.name) + '</span><span class="dn">' + d.n + '</span></button>';
      }).join("") + '</nav>' +
      '<div class="dept-list">' + depts.map(function(d, i) {
        return '<section class="card dept" id="dept-' + i + '"' + stagger(i) + '><div class="card-hd"><h3>' + esc(d.name) + '</h3><span class="card-n">' + d.n + ' 人</span></div>' +
          '<div class="dept-grid">' + (byDept[d.name] || []).map(function(e) { return row(e, 0, false); }).join("") + '</div></section>';
      }).join("") + '</div></div>';
    paint(html, "dept");
    spyDept();
  }

  // 左边目录高亮现在看到的部门：标题已经滚到搜索框下面的最后一个部门
  function spyDept(force) {
    if (view !== "dept") return;
    var nav = $(".dept-nav");
    if (!nav) return;
    var line = $(".hero").getBoundingClientRect().bottom + 24;
    var cur = force != null ? force : 0;
    if (force == null) {
      $$(".dept").forEach(function(el, i) { if (el.getBoundingClientRect().top <= line) cur = i; });
      // 滚到底了，最后几个短的部门标题上不去，就亮最后一个
      if (window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2) cur = depts.length - 1;
    }
    $$(".dept-nav button").forEach(function(b, i) { b.classList.toggle("on", i === cur); });
    var on = nav.children[cur];
    if (on && nav.scrollHeight > nav.clientHeight) {
      var r = on.getBoundingClientRect(), n = nav.getBoundingClientRect();
      if (r.top < n.top || r.bottom > n.bottom) nav.scrollTop += r.top - n.top - n.height / 2;
    }
  }

  // 根据搜索框决定显示哪一页
  function render() {
    var q = $("#q").value.trim();
    $("#q-clear").hidden = !q;
    if (q) view = "search";
    else if (view === "search") view = "home";
    document.body.dataset.view = view;
    renderHistory();
    if (!byKey.size) {
      $("#view").innerHTML = '<div class="card empty"><p>还没有通讯录</p>' +
        '<p class="empty-tip">点右上角「导入通讯录」选最新的通讯录 Excel，或者直接把 Excel 拖到这个页面上。导入一次就好，名单只存在这台电脑的浏览器里。</p>' +
        '<p class="empty-act"><button class="btn pri" data-act="import">导入通讯录</button></p></div>';
      return;
    }
    if (view === "search") renderSearch(q);
    else if (view === "dept") renderDept();
    else renderHome();
  }

  function go(v) {
    view = v;
    $("#q").value = "";
    showAllEmp = false;
    render();
    window.scrollTo(0, 0);
    $("#q").focus();
  }

  function setQuery(q) {
    var inp = $("#q");
    inp.value = q;
    showAllEmp = false;
    render();
    window.scrollTo(0, 0);
    inp.focus();
  }

  // 「导入通讯录」按钮：鼠标停上去能看到现在的名单是哪天导入的
  function renderSource(imp) {
    var b = $("#import-btn");
    if (imp) {
      var d = new Date(imp.time);
      b.title = "现在的名单是 " + (d.getMonth() + 1) + "月" + d.getDate() + "日导入的（" + (imp.file || "Excel") + "）。名单有更新时，在这里选新的 Excel";
    }
  }

  // ── 常用、最近、搜索记录 ──
  function toggleFav(k, btn) {
    var i = favs.indexOf(k);
    var e = byKey.get(k);
    if (i >= 0) favs.splice(i, 1); else favs.push(k);
    writeJSON(KEY.fav, favs);
    var on = i < 0;
    if (view === "home") {
      // 首页上拿掉的那张磁贴先缩小淡出，再重画
      var tile = btn && btn.closest(".tile, .row");
      if (tile && !on && tile.classList.contains("tile")) { tile.classList.add("leaving"); setTimeout(renderHome, 220); }
      else renderHome();
    } else {
      $$('[data-fav="' + k + '"]').forEach(function(b) {
        b.classList.toggle("on", on);
        b.title = on ? "从常用里拿掉" : "加到常用";
        if (on) { b.classList.remove("pop"); void b.offsetWidth; b.classList.add("pop"); }
      });
    }
    toast(on ? "已加到常用：" + e.name : "已从常用里拿掉：" + e.name);
  }

  function remember(k) {
    var q = $("#q").value.trim();
    if (q) {
      history = [q].concat(history.filter(function(h) { return h !== q; })).slice(0, MAX_HISTORY);
      writeJSON(KEY.history, history);
    }
    if (k && byKey.has(k)) {
      recent = [{ k: k, t: Date.now() }].concat(recent.filter(function(r) { return r.k !== k; })).slice(0, MAX_RECENT);
      writeJSON(KEY.recent, recent);
    }
  }

  // ── 复制 ──
  var toastTimer;
  function toast(msg) {
    var t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    t.classList.remove("show");
    void t.offsetWidth;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function() { t.classList.remove("show"); setTimeout(function() { t.hidden = true; }, 250); }, 2000);
  }

  function copy(num, who, el) {
    if (!num) return;
    function done() {
      toast("已复制 " + who + " " + fmtPhone(num));
      if (el) { el.classList.remove("copied"); void el.offsetWidth; el.classList.add("copied"); }
    }
    function fallback() {
      // file:// 打开时有的浏览器不给用剪贴板接口，退回老办法
      var ta = document.createElement("textarea");
      ta.value = num;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e) {}
      ta.remove();
      $("#q").focus();
      if (ok) done(); else toast(who + " " + fmtPhone(num) + "（没能自动复制，请手动选中）");
    }
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(num).then(done, fallback);
    else fallback();
  }

  function copyFrom(el) {
    copy(el.dataset.copy, el.dataset.who, el.closest(".row, .tile") || el);
    remember(el.dataset.key);
  }

  // ── 键盘 ──
  // 打开就能直接打字搜；↑↓ 在结果里选人，回车复制他的号码，Esc 回首页
  function rows() { return $$("#view .row[data-copy], #view .tile[data-copy]"); }

  function moveSel(d) {
    var r = rows();
    if (!r.length) return;
    sel = Math.max(0, Math.min(r.length - 1, sel + d));
    r.forEach(function(el, i) { el.classList.toggle("sel", i === sel); });
    r[sel].scrollIntoView({ block: "nearest" });
  }

  function bindKeys() {
    var inp = $("#q"), timer;
    inp.addEventListener("input", function() {
      clearTimeout(timer);
      showAllEmp = false;
      timer = setTimeout(render, 80);
    });
    document.addEventListener("keydown", function(e) {
      if ($(".modal")) { if (e.key === "Escape") closeModal(); return; }
      if (e.key === "ArrowDown") { e.preventDefault(); moveSel(1); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); moveSel(-1); return; }
      if (e.key === "Enter") {
        var r = rows()[sel < 0 ? 0 : sel];
        // 焦点在按钮上时回车是点那个按钮，这里不管
        if (r && (document.activeElement === inp || document.activeElement === document.body)) { e.preventDefault(); copyFrom(r); }
        return;
      }
      if (e.key === "Escape") { if (inp.value || view !== "home") go("home"); else inp.focus(); return; }
      // 在别处按了字母或数字，也打进搜索框
      if (document.activeElement !== inp && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) inp.focus();
    });
  }

  function bindClicks() {
    document.addEventListener("click", function(e) {
      var t = e.target;
      if (t.closest(".modal")) return;
      var f = t.closest("[data-fav]");
      // 点完星或号码，光标回到搜索框，接着打字、回车都照常
      if (f) { toggleFav(f.dataset.fav, f); $("#q").focus({ preventScroll: true }); return; }
      var b = t.closest("[data-copy]");
      if (b) {
        // 刚用鼠标选了一段文字就不复制，免得把选中的内容冲掉
        if (window.getSelection && String(window.getSelection()).length) return;
        copyFrom(b);
        $("#q").focus({ preventScroll: true });
        return;
      }
      var q = t.closest("[data-q]");
      if (q) { setQuery(q.dataset.q); return; }
      var d = t.closest("[data-dept]");
      if (d) {
        var el = document.getElementById("dept-" + d.dataset.dept);
        if (el) {
          el.scrollIntoView({ block: "start", behavior: motionOn() ? "smooth" : "auto" }); el.classList.remove("flash"); void el.offsetWidth; el.classList.add("flash");
          // 平滑滚动的这一会儿先别让目录跟着跳，直接亮点的那个
          spyLock = Date.now() + 800;
          spyDept(+d.dataset.dept);
        }
        return;
      }
      var a = t.closest("[data-act]");
      if (!a) return;
      var act = a.dataset.act;
      if (act === "all") { showAllEmp = true; var y = window.scrollY; render(); window.scrollTo(0, y); }
      if (act === "dept") go("dept");
      if (act === "home") go("home");
      if (act === "import") pickFile();
      if (act === "clear-history") { history = []; writeJSON(KEY.history, history); renderHistory(); $("#q").focus(); }
      if (act === "clear-recent") { recent = []; writeJSON(KEY.recent, recent); renderHome(); }
    });
    $("#q-clear").addEventListener("click", function() { go("home"); });
    $("#dept-btn").addEventListener("click", function() { go(view === "dept" ? "home" : "dept"); });
    window.addEventListener("scroll", function() { if (Date.now() > spyLock) spyDept(); }, { passive: true });
    $("#import-btn").addEventListener("click", pickFile);
    $("#motion-btn").addEventListener("click", function() {
      var on = !motionOn();
      document.documentElement.classList.toggle("no-motion", !on);
      try { localStorage.setItem(KEY.motion, on ? "on" : "off"); } catch (e) {}
      showMotion();
      toast(on ? "动效已打开" : "动效已关闭，这台电脑上以后打开也是关着的");
    });
    showMotion();
  }

  // ── 动效开关 ──
  function motionOn() { return !document.documentElement.classList.contains("no-motion"); }
  function showMotion() {
    var b = $("#motion-btn"), on = motionOn();
    b.setAttribute("aria-checked", on ? "true" : "false");
    b.title = on ? "动效开着。电脑配置低、动起来卡的话，点一下关掉" : "动效关着。点一下打开";
  }

  // ── 导入通讯录 ──
  // 和 App 设置页的「导入通讯录」一样：选 Excel 模板 → 先列出变化和问题 → 确认后存在这个浏览器里。
  function pickFile() {
    var inp = document.createElement("input");
    inp.type = "file";
    inp.accept = ".xlsx,.xls";
    inp.addEventListener("change", function() { if (inp.files && inp.files[0]) readFile(inp.files[0]); });
    inp.click();
  }

  function readFile(f) {
    if (!window.XLSX || !window.ContactsImport) { toast("这个文件缺少读 Excel 的部分，请用最新的电脑版"); return; }
    toast("正在读取 " + f.name + " ……");
    f.arrayBuffer().then(function(buf) {
      var wb = window.XLSX.read(new Uint8Array(buf), { type: "array" });
      var sheets = wb.SheetNames.map(function(n) {
        return { name: n, rows: window.XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "" }) };
      });
      var imp = readJSON(KEY.imported, null);
      var cur = { contacts: imp && imp.contacts || [], landlines: imp && imp.landlines || {} };
      showPreview(f.name, window.ContactsImport.run(sheets, cur, namePinyin));
    }).catch(function(err) {
      console.error(err);
      toast("读不了这个文件，请选导入模板（.xlsx）");
    });
  }

  function list(items, cls) {
    var shown = items.slice(0, 300);
    return '<ul class="imp-list' + (cls ? " " + cls : "") + '">' + shown.map(function(t) { return '<li>' + esc(t) + '</li>'; }).join("") +
      (items.length > shown.length ? '<li>…… 还有 ' + (items.length - shown.length) + ' 条</li>' : '') + '</ul>';
  }

  function showPreview(fileName, res) {
    closeModal();
    $("#toast").hidden = true;
    var ok = !res.errors.length;
    var html = '<div class="modal-box" role="dialog" aria-label="导入通讯录"><div class="modal-hd"><h2>导入通讯录</h2>' +
      '<span class="imp-file">' + esc(fileName) + '</span></div><div class="modal-body">';
    if (!ok) {
      html += '<h3 class="imp-bad">有 ' + res.errors.length + ' 个问题，请在 Excel 里改好再导入</h3>' + list(res.errors, "imp-bad");
    }
    if (res.bigRemoval) {
      html += '<p class="imp-warn">注意：会删掉 ' + res.bigRemoval.count + ' 人（原来共 ' + res.bigRemoval.total + ' 人）。' +
        '表里要放全部人员，只放新来的人会把其他人删掉。确认没选错文件再导入。</p>';
    }
    res.sections.forEach(function(sec) {
      html += '<h3>' + esc(sec.title) + '</h3>';
      if (sec.note) html += '<p class="imp-note">' + esc(sec.note) + '</p>';
      sec.groups.forEach(function(g) {
        html += '<details class="imp-group"><summary><span>' + esc(g.label) + '</span><span class="imp-n">' + g.items.length + ' 条</span></summary>' + list(g.items) + '</details>';
      });
    });
    if (res.warnings.length) {
      html += '<details class="imp-group imp-warns"><summary><span>提醒（不影响导入）</span><span class="imp-n">' + res.warnings.length + ' 条</span></summary>' + list(res.warnings) + '</details>';
    }
    html += '</div><div class="modal-ft">' +
      (ok ? '<span class="imp-tip">只更新这台电脑、这个浏览器里的名单。</span>' : '') +
      '<button class="btn" data-m="close">' + (ok ? "取消" : "关闭") + '</button>' +
      (ok ? '<button class="btn pri" data-m="go">导入</button>' : '') + '</div></div>';

    var el = document.createElement("div");
    el.className = "modal";
    el.innerHTML = html;
    document.body.appendChild(el);
    var go = el.querySelector('[data-m="go"]');
    (go || el.querySelector('[data-m="close"]')).focus();
    el.addEventListener("click", function(e) {
      var b = e.target.closest("[data-m]");
      if (e.target === el || (b && b.dataset.m === "close")) { closeModal(); return; }
      if (!b || b.dataset.m !== "go") return;
      var prev = readJSON(KEY.imported, null) || {};
      var imp = { time: Date.now(), file: fileName, contacts: res.contacts || prev.contacts, landlines: res.landlines || prev.landlines, units: res.units || prev.units };
      try { localStorage.setItem(KEY.imported, JSON.stringify(imp)); }
      catch (err) { toast("浏览器不让保存，这次导入没成功。换 Edge 或 Chrome 试试"); return; }
      closeModal();
      refresh();
      toast("已导入：员工 " + emps.length + " 人，座机 " + land.length + " 部");
    });
  }

  function closeModal() {
    var m = $(".modal");
    if (m) m.remove();
    $("#q").focus();
  }

  // 把 Excel 直接拖到页面上也能导入
  function bindDrop() {
    var drop = $("#drop"), depth = 0;
    function hasFile(e) { return e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, "Files") >= 0; }
    document.addEventListener("dragenter", function(e) { if (hasFile(e)) { depth++; drop.hidden = false; } });
    document.addEventListener("dragleave", function(e) { if (hasFile(e) && --depth <= 0) { depth = 0; drop.hidden = true; } });
    document.addEventListener("dragover", function(e) { if (hasFile(e)) e.preventDefault(); });
    document.addEventListener("drop", function(e) {
      if (!hasFile(e)) return;
      e.preventDefault();
      depth = 0; drop.hidden = true;
      var f = e.dataTransfer.files[0];
      if (f) readFile(f);
    });
  }

  function refresh() {
    var imp = load();
    renderSource(imp);
    render();
  }

  // ── 开始 ──
  bindKeys();
  bindClicks();
  bindDrop();
  refresh();
  $("#q").focus();
  requestAnimationFrame(function() { document.body.classList.add("ready"); });
})();
