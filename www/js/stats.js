// 统计页：独立模块，和通话、联系人这些功能分开
// - 打开 App 时什么都不做，只有进统计页才工作，不拖慢启动
// - 第一次进来把手机里的全部通话记录取过来，存在本机；以后每次只取比上次更新的
// - 手机系统清理了老的通话记录，这里存下的仍然保留，所以统计会越攒越全
// 需要的联系人查询等小工具由 app.js 通过 window.ContactsApp 提供
//
// 页面从上到下：总数（和上一段比）→ 小纪录 → 每天通话 → 通话日历 → 一周忙闲表 → 电话都多长 → 下班后的电话
//   → 最常联系 → 谁找我、我找谁 → 好久没联系 → 新联系的同事 → 点亮通讯录 → 按单位 / 部门 →（全部）年度回顾
// 点统计页里的名字打开「个人小档案」（profile），长按照样出菜单。
(function() {
  "use strict";

  var KEY = "statsCalls";      // 本机存的全部通话：[号码, 类型, 时间, 秒数]，按时间从旧到新
  var SYNC_GAP = 60 * 1000;    // 一分钟内重复进统计页就不再去手机取
  var DAY = 86400000;
  var calls = null;            // 第一次进统计页才从本机读出来
  var range = 7;               // 7 / 30 / 0（0 = 全部）
  var syncing = false, lastSync = 0, box = null;
  var WK = "日一二三四五六";
  var WKN = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];   // 忙闲表从周一排起
  var SLOTS = ["早上", "上午", "中午", "下午", "晚上"];
  var who = null;              // 号码 → 联系人，每次重画时重新查（名单可能改过）

  function app() { return window.ContactsApp; }
  function plugin() { return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.CallLog; }

  function load() {
    if (calls) return;
    try { calls = JSON.parse(localStorage.getItem(KEY) || "[]"); } catch (e) { calls = []; }
  }
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(calls)); } catch (e) {}
  }

  // 去手机里取上次之后新增的通话（第一次就是全部）
  function sync(full) {
    var p = plugin();
    if (!p || syncing) return;
    if (!full && Date.now() - lastSync < SYNC_GAP) return;
    syncing = true;
    // “重新读取”时从头取一遍，但不清空本机已经攒下的（手机里可能已经没有了），只补上缺的
    var since = !full && calls.length ? calls[calls.length - 1][2] : 0;
    var have = new Set();
    if (full) calls.forEach(function(c) { have.add(c[0] + "|" + c[2]); });
    if (!calls.length) render();   // 显示“正在读取”
    p.getCallLog({ since: since, limit: 1000000 }).then(function(res) {
      var fresh = [];
      (res.calls || []).forEach(function(c) {
        if (c.date <= since) return;   // 旧版安卓壳不认识 since，这里再筛一遍
        var n = app().normalizePhone(c.number);
        if (n.length < 7 || have.has(n + "|" + c.date)) return;
        fresh.push([n, c.type, c.date, c.duration || 0]);
      });
      calls = calls.concat(fresh);
      calls.sort(function(a, b) { return a[2] - b[2]; });
      if (fresh.length || full) save();
    }).catch(function() {}).then(function() {
      syncing = false;
      lastSync = Date.now();
      render();
    });
  }

  function show(el) {
    if (!box) {
      box = el;
      box.addEventListener("click", function(e) {
        var b = e.target.closest("[data-range]");
        if (b) {
          var from = rangeIndex(range);
          range = +b.dataset.range;
          render();
          window.Theme.moveLens(box.querySelector(".glass-seg"), rangeIndex(range), from);
          return;
        }
        if (e.target.closest("[data-resync]")) sync(true);
        var d = e.target.closest("[data-dial]");
        if (d) app().call(d.dataset.dial);
      });
    }
    load();
    render();
    sync(false);
  }

  // ── 计算 ──
  function dayStart(t) { var d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function ok(c) { return c[1] === 1 || c[1] === 2 || c[1] === 3; }   // 只算呼入、呼出、未接
  function wkIdx(dt) { return (dt.getDay() + 6) % 7; }                 // 周一 = 0 … 周日 = 6
  function slotOf(h) { return h < 9 ? 0 : h < 12 ? 1 : h < 14 ? 2 : h < 18 ? 3 : 4; }
  // 下班后：工作日晚上 6 点到早上 8 点，加上周六日（法定节假日和调休分不出来）
  function afterWork(dt) { var g = dt.getDay(), h = dt.getHours(); return g === 0 || g === 6 || h >= 18 || h < 8; }
  // 电话多长：0 没接通（未接、拨出去没人接）/ 1 不到 1 分钟 / 2 1–5 分钟 / 3 5 分钟以上
  function lenOf(c) { return c[1] === 3 || !c[3] ? 0 : c[3] < 60 ? 1 : c[3] < 300 ? 2 : 3; }

  // 同一个号码只查一次联系人
  function lookup(n) {
    if (!who.has(n)) {
      var A = app(), ct = A.findContact(n);
      var sc = ct ? ct.sc || "" : "";
      who.set(n, {
        key: ct ? ct.key : "p" + n, name: ct ? ct.name : A.fmtPhone(n), phone: n,
        known: !!ct, kind: ct ? ct.kind : "", sc: sc,
        sub: ct ? A.unitLabel(ct) : "陌生号码",
        unit: !ct ? "陌生号码" : sc.indexOf("座机 - ") === 0 ? "座机" : sc || "其他",
        dept: sc.indexOf("座机 - ") === 0 ? sc.slice(5) : ""
      });
    }
    return who.get(n);
  }

  // 选中的这段时间
  function compute() {
    var today = dayStart(Date.now());
    var start = range ? today - (range - 1) * DAY : 0;
    var s = { total: 0, out: 0, inc: 0, mis: 0, secs: 0, buckets: new Map(), hours: new Array(24).fill(0),
      people: new Map(), units: new Map(), depts: new Map(), days: new Map(), longest: null, first: 0,
      week: WKN.map(function() { return [0, 0, 0, 0, 0]; }), len: [0, 0, 0, 0], after: 0, lit: new Set(),
      prevN: 0, prevSecs: 0 };
    var prevStart = range ? start - range * DAY : 0;
    calls.forEach(function(c) {
      var t = c[1], d = c[2], sec = c[3];
      if (!ok(c)) return;
      if (d < start) {
        if (range && d >= prevStart) { s.prevN++; s.prevSecs += sec; }
        return;
      }
      if (!s.first) s.first = d;
      s.total++;
      if (t === 2) s.out++; else if (t === 1) s.inc++; else s.mis++;
      s.secs += sec;
      var dt = new Date(d);
      // 7 / 30 天按天分，全部按月分
      var bk = range ? dayStart(d) : dt.getFullYear() * 12 + dt.getMonth();
      s.buckets.set(bk, (s.buckets.get(bk) || 0) + 1);
      s.hours[dt.getHours()]++;
      s.week[wkIdx(dt)][slotOf(dt.getHours())]++;
      s.len[lenOf(c)]++;
      if (afterWork(dt)) s.after++;
      var ds = dayStart(d);
      s.days.set(ds, (s.days.get(ds) || 0) + 1);
      var p = lookup(c[0]);
      if (p.kind === "dir") s.lit.add(p.key);
      var pe = s.people.get(p.key) || { p: p, n: 0, secs: 0, out: 0, inn: 0 };
      pe.n++; pe.secs += sec;
      if (t === 2) pe.out++; else pe.inn++;
      s.people.set(p.key, pe);
      var u = s.units.get(p.unit) || { n: 0, secs: 0 };
      u.n++; u.secs += sec; s.units.set(p.unit, u);
      if (p.dept) {
        var de = s.depts.get(p.dept) || { n: 0, secs: 0 };
        de.n++; de.secs += sec; s.depts.set(p.dept, de);
      }
      if (sec > 0 && (!s.longest || sec > s.longest.sec)) s.longest = { sec: sec, p: p, d: d };
    });
    s.start = range ? start : (s.first ? dayStart(s.first) : today);
    s.today = today;
    return s;
  }

  // 不管选哪段时间，每个人从有记录以来的情况（好久没联系、新联系、小档案排名都要用）
  function allTime() {
    var m = new Map();
    calls.forEach(function(c) {
      if (!ok(c)) return;
      var p = lookup(c[0]);
      var e = m.get(p.key);
      if (!e) { e = { p: p, n: 0, first: c[2], last: 0 }; m.set(p.key, e); }
      e.n++; e.last = c[2];
    });
    return m;
  }

  // ── 显示 ──
  function dur(sec, short) {
    var m = Math.round(sec / 60);
    if (sec < 60) return sec + " 秒";
    if (m < 60) return m + (short ? " 分" : " 分钟");
    var h = Math.floor(m / 60);
    return h + " 小时" + (m % 60 ? " " + (m % 60) + (short ? " 分" : " 分钟") : "");
  }
  function md(t) { var d = new Date(t); return (d.getMonth() + 1) + "/" + d.getDate(); }
  function ymd(t) { var d = new Date(t); return d.getFullYear() + "/" + (d.getMonth() + 1) + "/" + d.getDate(); }
  function hourName(h) { return (h < 6 ? "凌晨 " : h < 12 ? "上午 " : h < 13 ? "中午 " : h < 18 ? "下午 " : "晚上 ") + (h > 12 ? h - 12 : h) + " 点"; }
  function rangeName() { return range ? "近 " + range + " 天" : "有记录以来"; }
  function pct(a, b) { var p = b ? a / b * 100 : 0; return (p < 10 && p > 0 ? Math.round(p * 10) / 10 : Math.round(p)) + "%"; }
  function title(t) { return '<div class="sec-title">' + t + '</div>'; }
  function maxOf(arr) { return Math.max.apply(null, arr) || 1; }
  // 颜色深浅分四档：和这张图里最多的比
  function level(n, max) { return n ? Math.min(4, Math.ceil(n / max * 4)) : 0; }
  // 点了看小档案（长按照样出菜单）的那块
  function tapAttrs(p) {
    var A = app();
    return ' card-tap-zone" data-pf="1" data-key="' + A.esc(p.key) + '" data-phone="' + A.esc(p.phone) + '" data-name="' + A.esc(p.name) + '"';
  }

  // 柱状图：cols = [{ n, label }]，hi = 要突出的那根（其余变淡）
  function barsHTML(cols, cls, hi) {
    var max = maxOf(cols.map(function(c) { return c.n; }));
    var showNum = cols.length <= 12;
    return '<div class="card-group chart' + (cols.length > 12 ? ' dense' : '') + (cls ? ' ' + cls : '') + '"><div class="bars">' + cols.map(function(c, i) {
      var k = c.n ? (hi != null && i !== hi ? ' dim' : '') : ' zero';
      return '<div class="bar-col"><div class="bar' + k + '" style="height:' + (c.n ? Math.max(6, c.n / max * 100) : 3) + '%">' +
        (showNum && c.n ? '<span>' + c.n + '</span>' : '') + '</div><i>' + c.label + '</i></div>';
    }).join("") + '</div></div>';
  }

  function chartHTML(s) {
    var cols = [];
    if (range) {
      for (var i = 0; i < range; i++) {
        var t = s.start + i * DAY, d = new Date(t);
        var label = range === 7 ? (i === range - 1 ? "今天" : "周" + WK.charAt(d.getDay()))
          : (i % 7 === 2 || i === range - 1 ? md(t) : "");
        cols.push({ n: s.buckets.get(dayStart(t)) || 0, label: label });
      }
    } else {
      var f = new Date(s.start), now = new Date();
      var a = f.getFullYear() * 12 + f.getMonth(), b = now.getFullYear() * 12 + now.getMonth();
      if (b - a > 23) a = b - 23;   // 最多显示最近 24 个月
      var every = b - a > 11 ? 3 : 1;
      for (var k = a; k <= b; k++) {
        var mo = k % 12 + 1;
        cols.push({ n: s.buckets.get(k) || 0, label: (k - a) % every === 0 || (k === b && (b - a) % every >= 2) ? (mo === 1 && k !== a ? String(Math.floor(k / 12)).slice(2) + "年" : "") + mo + "月" : "" });
      }
    }
    return barsHTML(cols);
  }

  function rowsHTML(list, tap) {
    var A = app(), max = list.length ? list[0].n : 1;
    return '<div class="card-group">' + list.map(function(r, i) {
      return '<div class="rank-row' + (tap ? tapAttrs(r.p) : '"') + '>' +
        (tap ? '<span class="rank-no">' + (i + 1) + '</span>' : '') +
        '<div class="rank-info"><div class="rank-name">' + A.esc(r.name) + (r.sub ? '<small>' + A.esc(r.sub) + '</small>' : '') + '</div>' +
        '<div class="rank-bar"><i style="width:' + Math.max(4, r.n / max * 100) + '%"></i></div></div>' +
        '<div class="rank-r"><b class="rank-n">' + r.n + ' 次</b><small>' + dur(r.secs, true) + '</small></div></div>';
    }).join("") + '</div>';
  }

  // 和上一段比：只有 7 天、30 天有“上一段”
  function cmpHTML(s) {
    if (!range || !s.prevN || calls[0][2] > s.start - range * DAY) return "";
    var dn = s.total - s.prevN, dm = Math.round((s.secs - s.prevSecs) / 60);
    var a = dn ? (dn > 0 ? "多 " : "少 ") + Math.abs(dn) + " 次" : "一样多";
    var b = Math.abs(dm) >= 1 ? " · 通话时长 <b>" + (dm > 0 ? "多 " : "少 ") + dur(Math.abs(dm) * 60) + "</b>" : "";
    return '<div class="cmp">比上一个 ' + range + ' 天 <b>' + a + '</b>' + b + '</div>';
  }

  // 通话日历：最近 24 周，每格一天，越深打得越多
  function calendarHTML() {
    var W = 24, today = dayStart(Date.now());
    var mon0 = today - wkIdx(new Date(today)) * DAY - (W - 1) * 7 * DAY;   // 24 周前那个周一
    var cnt = new Map();
    for (var i = calls.length - 1; i >= 0 && calls[i][2] >= mon0; i--) {
      if (!ok(calls[i])) continue;
      var k = dayStart(calls[i][2]);
      cnt.set(k, (cnt.get(k) || 0) + 1);
    }
    if (!cnt.size) return "";
    var max = maxOf([...cnt.values()]);
    var cells = ['<b></b><span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span>日</span>'];
    var weeks = [], lastMo = -1, active = 0;
    for (var w = 0; w < W; w++) {
      var mon = new Date(mon0 + w * 7 * DAY), mo = mon.getMonth();
      // 每个月第一周的上面写月份；最左边那列离下个月太近就不写，免得挤在一起
      var label = mo !== lastMo && !(w === 0 && new Date(mon0 + 2 * 7 * DAY).getMonth() !== mo) ? (mo + 1) + "月" : "";
      lastMo = mo;
      var row = '<b>' + label + '</b>', sum = 0;
      for (var d = 0; d < 7; d++) {
        var t = mon0 + (w * 7 + d) * DAY, n = cnt.get(t) || 0;
        sum += n; if (n) active++;
        row += t > today ? '<i class="fut"></i>' : '<i class="l' + level(n, max) + '"></i>';
      }
      weeks.push({ t: mon0 + w * 7 * DAY, n: sum });
      cells.push(row);
    }
    var busy = weeks.reduce(function(a, b) { return b.n > a.n ? b : a; });
    var leg = [0, 1, 2, 3, 4].map(function(l) { return '<i class="l' + l + '"></i>'; }).join("");
    return title("通话日历 · 最近半年") +
      '<div class="card-group cal"><div class="cal-grid">' + cells.join("") + '</div>' +
      '<div class="cal-leg"><span>每格一天，颜色越深打得越多</span><div>少 ' + leg + ' 多</div></div>' +
      '<div class="say">半年里有 <b>' + active + ' 天</b>打过电话；最忙的是 <b>' + md(busy.t) + ' 那一周</b>，共 ' + busy.n + ' 通。</div></div>';
  }

  // 一周忙闲表：周一到周日 × 早上 / 上午 / 中午 / 下午 / 晚上
  function weekHTML(s) {
    var max = maxOf(s.week.map(function(r) { return Math.max.apply(null, r); }));
    var peak = null, calm = null;
    s.week.forEach(function(r, d) {
      r.forEach(function(n, k) {
        if (!peak || n > peak.n) peak = { d: d, k: k, n: n };
        // 最清闲：只在周一到周五的上午、下午里找
        if (d < 5 && (k === 1 || k === 3) && (!calm || n < calm.n)) calm = { d: d, k: k, n: n };
      });
    });
    var say = '电话最多的是 <b>' + WKN[peak.d] + SLOTS[peak.k] + '</b>（' + peak.n + ' 通）';
    if (s.total >= 20 && calm.n < peak.n / 2) say += '，<b>' + WKN[calm.d] + SLOTS[calm.k] + '</b>最清闲';
    return title("一周里哪天、什么时候最忙") +
      '<div class="card-group wk"><table><tr><th></th>' + SLOTS.map(function(x) { return '<th>' + x + '</th>'; }).join("") + '</tr>' +
      s.week.map(function(r, d) {
        return '<tr><th class="r">' + WKN[d] + '</th>' + r.map(function(n) { return '<td class="l' + level(n, max) + '">' + (n || '') + '</td>'; }).join("") + '</tr>';
      }).join("") + '</table>' +
      '<div class="say">' + say + '。<small>早上 9 点前 · 上午 9–12 点 · 中午 12–14 点 · 下午 14–18 点 · 晚上 18 点后</small></div></div>';
  }

  // 电话都多长
  function lenHTML(s) {
    var names = ["没接通", "不到 1 分钟", "1–5 分钟", "5 分钟以上"];
    var conn = s.len[1] + s.len[2] + s.len[3];
    var avg = conn ? Math.round(s.secs / conn) : 0;
    var avgTxt = avg >= 60 ? Math.floor(avg / 60) + " 分" + (avg % 60 ? " " + avg % 60 + " 秒" : "") : avg + " 秒";
    return title("电话都多长") +
      '<div class="card-group len"><div class="len-bar">' + s.len.map(function(n, i) { return n ? '<i class="c' + i + '" style="flex:' + n + '"></i>' : ''; }).join("") + '</div>' +
      '<div class="len-list">' + s.len.map(function(n, i) { return '<div><i class="c' + i + '"></i>' + names[i] + '<b>' + n + '</b></div>'; }).join("") + '</div>' +
      '<div class="say"><b>' + pct(s.len[1], s.total) + '</b> 是不到 1 分钟的“一句话电话”' +
        (conn ? '；接通的电话平均每通 <b>' + avgTxt + '</b>' : '') + '。</div></div>';
  }

  // 下班后的电话：这段时间的总数 + 最近 6 个月每月几通
  function afterHTML(s) {
    var now = new Date(), cur = now.getFullYear() * 12 + now.getMonth();
    var mon = [0, 0, 0, 0, 0, 0], from = new Date(now.getFullYear(), now.getMonth() - 5, 1).getTime();
    for (var i = calls.length - 1; i >= 0 && calls[i][2] >= from; i--) {
      if (!ok(calls[i])) continue;
      var dt = new Date(calls[i][2]);
      if (afterWork(dt)) mon[5 - (cur - (dt.getFullYear() * 12 + dt.getMonth()))]++;
    }
    var cols = mon.map(function(n, k) { return { n: n, label: ((cur - 5 + k) % 12 + 1) + "月" }; });
    var top = cols.reduce(function(a, b) { return b.n > a.n ? b : a; });
    return title("下班后的电话") +
      '<div class="card-group after"><div class="after-top"><b>' + s.after + ' 通</b><span>' + rangeName() + '下班后和周末的电话，占 ' + pct(s.after, s.total) + '</span></div>' +
      barsHTML(cols, "flat", 5) +
      '<div class="say">工作日晚上 6 点到早上 8 点、周六日都算（法定节假日和调休分不出来）。' +
        (top.n ? '近半年 <b>' + top.label + '</b>最多，' + top.n + ' 通。' : '') + '</div></div>';
  }

  // 谁找我、我找谁：常联系的人里，你打给他几次、他打给你几次（未接也算他打来的）
  function whoHTML(s) {
    var A = app();
    var list = [...s.people.values()].filter(function(e) { return e.p.known && e.n >= 3; })
      .sort(function(a, b) { return b.n - a.n; }).slice(0, 5);
    if (!list.length) return "";
    return title("谁找我、我找谁") + '<div class="card-group">' + list.map(function(e) {
      var r = e.out / e.n;
      var lab = r >= 0.7 ? "总是你找他" : r <= 0.3 ? "总是他找你" : "有来有往";
      return '<div class="who' + tapAttrs(e.p) + '><div class="who-top"><span class="nm">' + A.esc(e.p.name) + '</span><small>' + A.esc(e.p.sub) + '</small><span class="lab">' + lab + '</span></div>' +
        '<div class="who-bar"><span>你打 ' + e.out + '</span><div class="track">' + (e.out ? '<i class="o" style="flex:' + e.out + '"></i>' : '') +
        (e.inn ? '<i class="in" style="flex:' + e.inn + '"></i>' : '') + '</div><span>他打 ' + e.inn + '</span></div></div>';
    }).join("") + '</div><div class="who-leg"><span>蓝色 = 你打给他</span><span>灰色 = 他打给你</span></div>';
  }

  // 好久没联系：以前打过 5 次以上、最近 60 天没通过话的人（不分选的哪段时间）
  function missHTML(all, today) {
    var A = app(), PH = A.ic("phone");
    var list = [...all.values()].filter(function(e) { return e.p.known && e.n >= 5 && e.last < today - 60 * DAY; })
      .sort(function(a, b) { return b.n - a.n; }).slice(0, 5);
    if (!list.length) return "";
    return title("好久没联系 · 以前常打，最近 60 天没通话") + '<div class="card-group">' + list.map(function(e) {
      var months = Math.max(1, (e.last - e.first) / (30.4 * DAY)), per = e.n / months;
      var days = Math.round((today - dayStart(e.last)) / DAY);
      return '<div class="miss"><div class="miss-i' + tapAttrs(e.p) + '><div class="nm">' + A.esc(e.p.name) + '<small>' + A.esc(e.p.sub) + '</small></div>' +
        '<div class="d">' + (per >= 1.5 ? '以前每月 ' + Math.round(per) + ' 次左右' : '以前一共 ' + e.n + ' 次') + ' · 上次 ' + (days > 300 ? ymd(e.last) : md(e.last)) + '</div></div>' +
        '<span class="ago">' + (days > 365 ? '一年多' : days + ' 天') + '没联系</span>' +
        '<button class="callbtn" data-dial="' + A.esc(e.p.phone) + '" aria-label="拨打">' + PH + '</button></div>';
    }).join("") + '</div>';
  }

  // 新联系的同事：这段时间里第一次通电话的人（存下的记录要比这段时间早一个月以上才算得准）
  function newHTML(all, s) {
    if (!range || calls[0][2] > s.start - 30 * DAY) return "";
    var A = app();
    var list = [...all.values()].filter(function(e) { return e.p.known && e.first >= s.start; })
      .sort(function(a, b) { return a.first - b.first; });
    if (!list.length) return "";
    var MAX = 12;
    return title(rangeName() + "新联系的同事") + '<div class="card-group new-p"><div class="h"><b>' + list.length + ' 位</b><span>' + rangeName() + '第一次通电话</span></div>' +
      '<div class="chips">' + list.slice(0, MAX).map(function(e) {
        return '<span class="chip' + tapAttrs(e.p) + '>' + A.esc(e.p.name) + '<small>' + A.esc(e.p.sub) + '</small></span>';
      }).join("") + (list.length > MAX ? '<span class="chip more">等 ' + list.length + ' 位</span>' : '') + '</div></div>';
  }

  // 点亮通讯录：全公司的员工里，这段时间和多少人通过电话（按员工手机号算）
  function litHTML(s) {
    var emps = app().employees();
    if (!emps.length) return "";
    var total = emps.length, lit = s.lit.size;
    var units = new Map();
    emps.forEach(function(e) {
      var u = units.get(e.sc) || { name: e.sc, total: 0, lit: 0 };
      u.total++; if (s.lit.has(e.key)) u.lit++;
      units.set(e.sc, u);
    });
    // 250 个点，亮的点按比例、打散了排（97 和 250 互质，乘 97 再取余正好把 0–249 打乱一遍）
    var N = 250, on = lit ? Math.max(1, Math.round(lit / total * N)) : 0, dots = new Array(N).fill("");
    for (var i = 0; i < on; i++) dots[i * 97 % N] = "on";
    var list = [...units.values()].sort(function(a, b) { return b.lit - a.lit || b.total - a.total; });
    return title("点亮通讯录 · 你联系过多少同事") +
      '<div class="card-group lit"><div class="lit-num">' + lit + '<small>位同事</small></div>' +
      '<div class="lit-sub">全公司 ' + total + ' 人，' + rangeName() + '你和其中 <b>' + pct(lit, total) + '</b> 通过电话</div>' +
      '<div class="dots">' + dots.map(function(c) { return '<i class="' + c + '"></i>'; }).join("") + '</div>' +
      '<div class="lit-sub small">每个点约 ' + Math.max(1, Math.round(total / N)) + ' 位同事，蓝色是联系过的（按员工手机号算）</div></div>' +
      title("各单位联系过几位") + '<div class="card-group">' + list.map(function(u) {
        return '<div class="unit"><div class="t">' + app().esc(u.name) + '<span><b>' + u.lit + '</b> / ' + u.total + ' 人</span></div>' +
          '<div class="rank-bar"><i style="width:' + (u.lit ? Math.max(2, u.lit / u.total * 100) : 0) + '%"></i></div></div>';
      }).join("") + '</div>';
  }

  // 年度回顾：只在「全部」里显示；1 月看的是去年一整年，其他时候是今年到今天
  function yearHTML() {
    var A = app(), now = new Date(), y = now.getMonth() === 0 ? now.getFullYear() - 1 : now.getFullYear();
    var from = new Date(y, 0, 1).getTime(), to = new Date(y + 1, 0, 1).getTime();
    var n = 0, secs = 0, people = new Map(), days = new Map(), firstCall = null, mates = new Set();
    calls.forEach(function(c) {
      if (!ok(c) || c[2] < from || c[2] >= to) return;
      n++; secs += c[3];
      var p = lookup(c[0]);
      if (!firstCall && c[1] === 2) firstCall = { p: p, d: c[2] };
      if (p.kind === "dir" || p.kind === "land") mates.add(p.key);
      if (p.known) people.set(p.key, { p: p, n: (people.get(p.key) || { n: 0 }).n + 1 });
      var ds = dayStart(c[2]);
      days.set(ds, (days.get(ds) || 0) + 1);
    });
    if (!n) return "";
    var top = [...people.values()].sort(function(a, b) { return b.n - a.n; })[0];
    var busy = null;
    days.forEach(function(k, d) { if (!busy || k > busy.n) busy = { n: k, d: d }; });
    var lines = [];
    if (top) lines.push("最常联系的是 " + A.esc(top.p.name) + "（" + top.n + " 次）");
    if (busy) lines.push("最忙的一天是 " + md(busy.d) + "，一天 " + busy.n + " 通");
    if (firstCall) lines.push("这一年打出的第一通电话：" + md(firstCall.d) + " 打给 " + A.esc(firstCall.p.name));
    var hrs = secs / 3600;
    return title("年度回顾") +
      '<div class="card-group year"><div class="y-cap">' + y + ' 年 · 我的通话' + (y === now.getFullYear() ? '（到今天为止）' : '') + '</div>' +
      '<div class="y-big">打了 ' + n.toLocaleString() + ' 通电话<br>聊了 ' + (hrs >= 1 ? Math.round(hrs) + ' 小时' : Math.round(secs / 60) + ' 分钟') + '<br>联系了 ' + mates.size + ' 位同事</div>' +
      '<div class="y-lines">' + lines.join("<br>") + '</div></div>';
  }

  var RANGES = [[7, "近 7 天"], [30, "近 30 天"], [0, "全部"]];
  function rangeIndex(r) { return RANGES.findIndex(function(o) { return o[0] === r; }); }

  function render() {
    if (!box) return;
    var A = app();
    var seg = window.Theme.segHTML("seg", RANGES.map(function(o) {
      return '<button data-range="' + o[0] + '"' + (range === o[0] ? ' class="on"' : '') + '>' + o[1] + '</button>';
    }), rangeIndex(range));

    if (!calls.length) {
      var msg = syncing ? "正在读取手机里的全部通话记录…" : plugin() ? "暂无通话记录" : "通话记录需要在安卓手机上使用";
      box.innerHTML = seg + '<div class="empty-state"><div class="empty-icon">' + A.ic("chart") + '</div><p>' + msg + '</p>' +
        (syncing ? '<p class="sub">只有第一次会慢一点</p>' : '') + '</div>';
      return;
    }
    who = new Map();
    var s = compute();
    var all = allTime();
    var note = '<p class="stats-note">本机已存 ' + calls.length + ' 条通话，最早一条是 ' + ymd(calls[0][2]) + '。<br>手机清理旧记录后这里仍会保留。' +
      (plugin() ? ' <a data-resync>' + (syncing ? '正在读取…' : '重新读取') + '</a>' : '') + '</p>';
    if (!s.total) {
      box.innerHTML = seg + '<div class="empty-state"><div class="empty-icon">' + A.ic("chart") + '</div><p>这段时间没有通话</p></div>' +
        calendarHTML() + missHTML(all, s.today) + note;
      return;
    }

    var nDays = Math.max(1, Math.round((s.today - s.start) / DAY) + 1);
    var answered = s.inc + s.mis ? Math.round(s.inc / (s.inc + s.mis) * 100) : 100;

    // 小纪录
    var busiest = null;
    s.days.forEach(function(n, d) { if (!busiest || n > busiest.n) busiest = { n: n, d: d }; });
    var peakH = s.hours.indexOf(Math.max.apply(null, s.hours));
    var longest = [...s.people.values()].sort(function(a, b) { return b.secs - a.secs; })[0];
    var recs = [];
    if (s.longest) recs.push(["最长的一次", dur(s.longest.sec), "和 " + s.longest.p.name + " · " + md(s.longest.d)]);
    if (busiest) recs.push(["最忙的一天", busiest.n + " 通", md(busiest.d) + " 周" + WK.charAt(new Date(busiest.d).getDay())]);
    recs.push(["最常打电话", hourName(peakH), "占 " + Math.round(s.hours[peakH] / s.total * 100) + "%"]);
    if (longest && longest.secs) recs.push(["聊得最久", longest.p.name, "一共 " + dur(longest.secs)]);

    var people = [...s.people.values()].sort(function(a, b) { return b.n - a.n || b.secs - a.secs; }).slice(0, 5)
      .map(function(e) { return { p: e.p, name: e.p.name, sub: e.p.sub, n: e.n, secs: e.secs }; });
    function list(m) {
      return [...m.entries()].sort(function(a, b) { return b[1].n - a[1].n; })
        .map(function(e) { return { name: e[0], n: e[1].n, secs: e[1].secs }; });
    }
    var units = list(s.units), depts = list(s.depts);

    box.innerHTML = seg +
      '<div class="card-group stat-hero">' +
        '<div class="hero-num">' + s.total + '<small>次通话</small></div>' + cmpHTML(s) +
        '<div class="hero-sub">共通话 ' + dur(s.secs) + ' · 平均每天 ' + (Math.round(s.total / nDays * 10) / 10) + ' 次 · 来电接通 ' + answered + '%</div>' +
        '<div class="hero-row"><div><b>' + s.out + '</b><span>呼出</span></div><div><b>' + s.inc + '</b><span>呼入</span></div>' +
          '<div class="' + (s.mis ? 'mis' : '') + '"><b>' + s.mis + '</b><span>未接</span></div></div>' +
      '</div>' +
      '<div class="rec-grid">' + recs.map(function(r) {
        return '<div class="rec"><span>' + r[0] + '</span><b>' + A.esc(r[1]) + '</b><small>' + A.esc(r[2]) + '</small></div>';
      }).join("") + '</div>' +
      title(range ? '每天通话' : '每月通话') + chartHTML(s) +
      calendarHTML() + weekHTML(s) + lenHTML(s) + afterHTML(s) +
      title('最常联系 · 点名字看详情') + rowsHTML(people, true) +
      whoHTML(s) + missHTML(all, s.today) + newHTML(all, s) + litHTML(s) +
      title('按单位 · 通话次数') + rowsHTML(units) +
      (depts.length ? title('座机 · 按部门') + rowsHTML(depts) : '') +
      (range ? '' : yearHTML()) + note;
  }

  // ── 个人小档案 ──
  // 统计页里点一个人：和他从有记录以来的通话（不跟着 7 天 / 30 天变）
  function profile(phone) {
    var A = app();
    load();
    who = new Map();
    var p = lookup(A.normalizePhone(phone));
    var all = allTime(), me = all.get(p.key);
    if (!me) return;
    var n = 0, secs = 0, out = 0, inn = 0, mis = 0, longest = null, last = 0;
    var week = WKN.map(function() { return [0, 0, 0, 0, 0]; });
    var now = new Date(), cur = now.getFullYear() * 12 + now.getMonth(), mon = new Array(12).fill(0);
    calls.forEach(function(c) {
      if (!ok(c) || lookup(c[0]).key !== p.key) return;
      var dt = new Date(c[2]);
      n++; secs += c[3]; last = c[2];
      if (c[1] === 2) out++; else if (c[1] === 1) inn++; else { inn++; mis++; }
      if (c[3] > 0 && (!longest || c[3] > longest.sec)) longest = { sec: c[3], d: c[2] };
      week[wkIdx(dt)][slotOf(dt.getHours())]++;
      var k = cur - (dt.getFullYear() * 12 + dt.getMonth());
      if (k < 12) mon[11 - k]++;
    });
    var rank = 1;
    all.forEach(function(e) { if (e.n > me.n) rank++; });
    var cols = mon.map(function(v, i) {
      var mo = (cur - 11 + i) % 12 + 1;
      return { n: v, label: i % 2 === 1 || i === 11 ? mo + "月" : "" };
    });
    // 认识多久（从存下的第一条记录算）
    var since = Math.floor((Date.now() - me.first) / (30.4 * DAY));
    var known = since >= 12 ? Math.floor(since / 12) + " 年" + (since % 12 ? " " + since % 12 + " 个月" : "") : since >= 1 ? since + " 个月" : Math.max(1, Math.round((Date.now() - me.first) / DAY)) + " 天";
    var peak = null;
    week.forEach(function(r, d) { r.forEach(function(v, k) { if (!peak || v > peak.v) peak = { d: d, k: k, v: v }; }); });
    function kv(k, v, sub) { return '<div class="kv"><span>' + k + '</span><b>' + v + (sub ? '<small>' + sub + '</small>' : '') + '</b></div>'; }
    function when(t) {
      var d = dayStart(t), today = dayStart(Date.now()), hm = new Date(t).toTimeString().slice(0, 5);
      return d === today ? "今天 " + hm : d === today - DAY ? "昨天 " + hm : new Date(t).getFullYear() === now.getFullYear() ? md(t) + " " + hm : ymd(t);
    }
    var time = secs >= 3600 ? [Math.round(secs / 360) / 10, "聊了（小时）"] : [Math.round(secs / 60), "聊了（分钟）"];

    var old = document.getElementById("profile-sheet");
    if (old) old.remove();
    var el = document.createElement("div");
    el.id = "profile-sheet";
    el.className = "sheet";
    el.innerHTML =
      '<button class="pf-back" data-act="close">' + A.ic("back") + '统计</button>' +
      '<div class="scroll-list">' +
        '<div class="pf"><h2>' + A.esc(p.name) + '</h2><div class="u">' + A.esc(p.sub) + '</div>' +
          (p.known ? '<div class="ph">' + A.esc(A.fmtPhone(p.phone)) + '</div>' : '') + '</div>' +
        '<div class="card-group pf-big"><div><b>' + n + '</b><span>通话（次）</span></div><div><b>' + time[0] + '</b><span>' + time[1] + '</span></div>' +
          '<div><b>第 ' + rank + '</b><span>常联系排名</span></div></div>' +
        title("我们的通话 · 最近 12 个月") + barsHTML(cols, "mini") +
        title("小档案") + '<div class="card-group">' +
          kv("第一次通话", ymd(me.first), "到现在 " + known) +
          kv("谁打给谁", "他打给你 " + inn + " · 你打给他 " + out, mis ? "他打来没接到 " + mis + " 次" : "") +
          (n >= 5 ? kv("常在什么时候", WKN[peak.d] + SLOTS[peak.k]) : "") +
          (longest ? kv("最长的一次", dur(longest.sec), ymd(longest.d)) : "") +
          kv("上次通话", when(last)) +
        '</div>' +
        '<button class="pf-call" data-act="call">' + A.ic("phone") + '拨打</button>' +
        '<p class="stats-note">从本机存下的第一条通话记录算起。</p>' +
      '</div>';
    document.body.appendChild(el);
    setTimeout(function() { el.classList.add("show"); }, 10);
    el.addEventListener("click", function(e) {
      var b = e.target.closest("[data-act]");
      if (!b) return;
      if (b.dataset.act === "call") A.call(p.phone);
      if (b.dataset.act === "close") { el.classList.remove("show"); setTimeout(function() { el.remove(); }, 250); }
    });
  }

  window.Stats = { show: show, profile: profile };
})();
