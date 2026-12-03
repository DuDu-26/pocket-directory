(function() {
  "use strict";

  var APP_VERSION = "2.11.0";
  var MAX_RESULTS = 100;
  var TILE_LIMIT = 8;     // 通话页常用磁贴默认最多显示几个，多了点“显示全部”  // 搜索时最多渲染的卡片数，避免输入一个字就渲染上千张
  var NO_UNIT = "未填单位";   // Excel 里单位空着的人
  var MANUAL = "手动添加";

  // 名单：2.11.0 起安装包里不带名单（名单不能放到 GitHub 上），装好后在设置页「导入通讯录」选 Excel，
  // 存在本机 importedData 里。没导入前是空的，通话页和联系人页会提示去导入。
  let rawContacts = [];
  let landlines = {};
  let unitOrder = [];   // 单位的先后：照 Excel 里第一次出现的顺序（导入时记下的）

  let curPage = 0;
  let favorites = new Set();
  let callLogData = [];
  let callIndex = { exact: new Map(), last8: new Map() };
  let groupCalls = {};
  let db = null;  // 合并后的联系人和号码索引，见 rebuildDB()
  let settings = {};
  let tilesAll = false;

  const $ = s => document.querySelector(s);
  const $$ = s => document.querySelectorAll(s);

  // 单位照 Excel 里写的显示，空着的归到「未填单位」
  function shortCo(full) { return full || NO_UNIT; }

  // ── Init ──
  var lastRefresh = 0;

  function init() {
    applyImported();
    migrateStorage();
    rebuildDB();
    favorites = loadFav();
    settings = Object.assign({ autoKb: true, showFav: true, fontSize: 1 }, readJSON("settings", {}));
    applyFont();
    try { localStorage.removeItem("callRawCache"); } catch (e) {}  // 2.4.0 测试版用过的键，统计已改用 stats.js 自己的存储
    bindTabs();
    bindSwipe();
    bindCallsSearch();
    bindContactsSearch();
    ["#calls-list", "#fav-tiles", "#contacts-list", "#stats"].forEach(function(s) { bindCardEvents($(s)); });
    $("#settings-btn").addEventListener("click", openSettings);
    // 还没有名单时的「导入通讯录」按钮（通话页顶上、联系人页）
    document.addEventListener("click", function(e) { if (e.target.closest("[data-import]")) pickImportFile(); });
    // 点部门、单位（联系人页目录、通话页搜索结果、部门页顶上那排）进对应的一页
    document.addEventListener("click", function(e) {
      var t = e.target.closest("[data-open-dept],[data-open-unit]");
      if (!t) return;
      document.activeElement && document.activeElement.blur();
      if (t.dataset.openDept) openDeptPage(t.dataset.openDept);
      else openUnitPage(t.dataset.openUnit);
    });
    loadCallLog();
    // 联系人页先在后台画好，第一次滑过去时就不是空的
    setTimeout(function() { if (curPage !== 1) renderGroups(""); }, 600);
    setupAutoRefresh();
    watchKeyboard();
    // Auto-open keyboard on calls page (delayed for WebView readiness)
    if (settings.autoKb) setTimeout(function() {
      var inp = $("#calls-search");
      if (inp) {
        inp.focus();
        inp.click();
        if (window.Capacitor?.Plugins?.CallLog) {
          window.Capacitor.Plugins.CallLog.showKeyboard().catch(function(){});
        }
      }
    }, 500);
  }

  // 键盘弹出时页面会变矮：变矮超过四分之一就认为键盘开着，给 body 加 kb-open，底部导航暂时藏起来
  function watchKeyboard() {
    var full = window.innerHeight;
    window.addEventListener("resize", function() {
      var h = window.innerHeight;
      if (h > full) full = h;
      document.body.classList.toggle("kb-open", h < full * 0.75);
    });
  }

  function setupAutoRefresh() {
    // 1. App 回到前台（原生插件在 Activity onResume 时发出 appResume）
    if (window.Capacitor?.Plugins?.CallLog?.addListener) {
      window.Capacitor.Plugins.CallLog.addListener("appResume", refreshCallLog);
    }
    // 2. Page visibility change (WebView resume)
    document.addEventListener("visibilitychange", function() {
      if (!document.hidden) refreshCallLog();
    });
  }

  function refreshCallLog() {
    var now = Date.now();
    // Debounce: at least 3s between refreshes
    if (now - lastRefresh < 3000) return;
    lastRefresh = now;
    if (!window.Capacitor?.Plugins?.CallLog) return;
    window.Capacitor.Plugins.CallLog.getCallLog({ limit: 300 }).then(function(result) {
      if (result.calls && result.calls.length) applyCallLog(result.calls);
    }).catch(function(){});
  }

  // 重新渲染当前页面
  function rerender() {
    if (curPage === 0) renderCallsSearch($("#calls-search").value.trim());
    if (curPage === 1) renderGroups($("#contacts-search").value.trim());
    if (curPage === 2) showStats();
    if (subPage) subPage.render(subPage.el, false);
  }

  // 联系人数据（手动添加/修改）变了以后调用
  function dataChanged() {
    rebuildDB();
    buildGroupCalls(callLogData);
    rerender();
  }

  // ── Tabs ──
  function bindTabs() {
    $$(".tab").forEach(function(btn) {
      btn.addEventListener("click", function() { goToPage(+btn.dataset.tab); });
    });
  }

  function goToPage(idx) {
    if (idx === curPage) return;
    // Blur all inputs when leaving page (dismisses keyboard)
    document.querySelectorAll("input").forEach(function(i) { i.blur(); });
    if (document.activeElement && document.activeElement.tagName === "INPUT") {
      document.activeElement.blur();
    }

    var pages = $$(".page");
    var tabs = $$(".tab");
    pages.forEach(function(p, i) {
      p.classList.remove("active", "left");
      if (i < idx) p.classList.add("left");
    });
    pages[idx].classList.add("active");
    tabs.forEach(function(t) { t.classList.toggle("active", +t.dataset.tab === idx); });
    $("#bottom-nav").dataset.page = idx;
    curPage = idx;
    // 换页的滑动动画放完（.32 秒）再画新页面的内容：一边滑一边重画几千人的列表、统计图，手机会一顿一顿的（2.11.0）
    sliding(true);
    clearTimeout(enterTimer);
    enterTimer = setTimeout(function() { sliding(false); onPageEnter(idx); }, 340);
  }
  var enterTimer = 0;

  // 页面滑动的时候，底部玻璃导航只留普通模糊，先不做“弧面弯曲”（SVG 滤镜每一帧都要重算，最拖慢滑动）
  function sliding(on) { document.body.classList.toggle("sliding", on); }

  function onPageEnter(idx) {
    if (idx === 0) {
      refreshCallLog();
      renderCallsSearch($("#calls-search").value.trim());
      // Re-open keyboard on calls page
      if (settings.autoKb) setTimeout(function() {
        var inp = $("#calls-search");
        if (inp) { inp.focus(); }
        if (window.Capacitor?.Plugins?.CallLog) {
          window.Capacitor.Plugins.CallLog.showKeyboard().catch(function(){});
        }
      }, 300);
    }
    if (idx === 1) renderGroups($("#contacts-search").value.trim());
    if (idx === 2) showStats();
  }

  // ── Swipe ──
  // 左右拖动换页：页面跟着手指走（2.10.0 起）。松手时拖过四分之一屏，或者甩得够快，就换到下一页；否则弹回去。
  // 竖着滚列表不受影响：#swipe-area 设了 touch-action: pan-y，竖着的交给系统，横着的才到这里。
  function bindSwipe() {
    var area = $("#swipe-area");
    var sx = 0, sy = 0, st = 0, mode = "", dx = 0, lastX = 0, lastT = 0, v = 0;
    var pages = [], w = 0, raf = 0;
    // 把三页摆到「当前页往右挪 dx 像素」的位置。手指一帧里可能动好几次，只在下一帧画一次；
    // 宽度在开始拖的时候量一次，拖的过程中不再量（每次量都会逼浏览器重新排版）
    function place() {
      raf = 0;
      pages.forEach(function(p, i) { p.style.transform = "translate3d(" + ((i - curPage) * w + dx) + "px,0,0)"; });
    }
    function clear() {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      pages.forEach(function(p) { p.style.transform = ""; });
    }
    area.addEventListener("touchstart", function(e) {
      if (e.touches.length !== 1) { mode = ""; return; }
      sx = lastX = e.touches[0].clientX; sy = e.touches[0].clientY; st = lastT = Date.now(); mode = "wait"; dx = 0; v = 0;
    }, { passive: true });
    area.addEventListener("touchmove", function(e) {
      if (!mode || e.touches.length !== 1) return;
      var x = e.touches[0].clientX, y = e.touches[0].clientY;
      if (mode === "wait") {
        var ax = Math.abs(x - sx), ay = Math.abs(y - sy);
        if (ax < 10 && ay < 10) return;
        if (ax > ay * 1.2) {
          mode = "drag"; sx = x; pages = Array.from($$(".page")); w = area.clientWidth;
          area.classList.add("dragging"); sliding(true);
        }
        else { mode = ""; return; }   // 竖着滚的，不管
      }
      dx = x - sx;
      // 第一页再往右、最后一页再往左：越拉越沉，不让拉出空白
      if ((curPage === 0 && dx > 0) || (curPage === 2 && dx < 0)) dx = dx / 3;
      var now = Date.now();
      if (now > lastT) { v = (x - lastX) / (now - lastT); lastX = x; lastT = now; }
      if (!raf) raf = requestAnimationFrame(place);
    }, { passive: true });
    function end() {
      if (mode !== "drag") { mode = ""; return; }
      mode = "";
      var w = area.clientWidth, to = curPage;
      if ((dx < -w / 4 || (dx < -30 && v < -0.35)) && curPage < 2) to = curPage + 1;
      else if ((dx > w / 4 || (dx > 30 && v > 0.35)) && curPage > 0) to = curPage - 1;
      // 先恢复过渡，再去掉手指写的位置：页面从手指松开的地方顺势滑到位
      area.classList.remove("dragging");
      clear();
      if (to !== curPage) goToPage(to);
      else setTimeout(function() { if (!mode) sliding(false); }, 340);  // 弹回原页
    }
    area.addEventListener("touchend", end);
    area.addEventListener("touchcancel", end);
  }

  // ── Storage ──
  function readJSON(key, def) {
    try { var v = localStorage.getItem(key); return v ? JSON.parse(v) : def; } catch(e) { return def; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch(e) {}
  }

  // 本地存储版本：收藏和修改按什么记
  //   1：contacts.js 的数组下标，数据一更新就会错位（2.1.x）
  //   2：e+工号（内置通讯录）、l+部门|姓名（座机）（2.2.0–2.5.0）
  //   3：s+序号（员工）、d+序号（座机），序号 = 数据里的 id + 1，只在 App 里面用（2.6.0 起）。
  //      导入时 import-core.js 按「姓名+单位」「部门+姓名」认出原来的人，沿用原来的 id。
  //   手动添加 c+id（id > 10000）、陌生号码 p+号码 一直没变。
  // 换算要用名单（2.10.0 以前是安装包自带的，2.11.0 起是导入的）。
  // 2.6.0 以前的老手机装 2.11.0 时还没有名单，就先不换，等导入以后再换（工号、部门|姓名在新名单里多半对不上，收藏可能会丢）。
  var STORAGE_VERSION = 3;

  function hasRoster() { return rawContacts.length > 0 || Object.keys(landlines).length > 0; }

  function migrateStorage() {
    var ver = readJSON("storageVersion", 1);
    if (ver >= STORAGE_VERSION) return;
    if (!hasRoster()) {
      // 没名单可对：只有一次收藏都没有的新手机才直接记成最新版本
      if (!readJSON("favorites", []).length && !Object.keys(readJSON("contactOverrides", {})).length) writeJSON("storageVersion", STORAGE_VERSION);
      return;
    }
    var favs = readJSON("favorites", []);
    var manual = readJSON("manualContacts", []);
    var overrides = readJSON("contactOverrides", {});

    if (ver < 2) {
      var byOldId = {};
      rawContacts.forEach(function(c) { byOldId[c.id] = c; });
      favs = favs.map(function(k) {
        var s = String(k);
        if (/^\d+$/.test(s)) s = "c" + s;  // 更早的格式：纯数字
        var m = /^c(\d+)$/.exec(s);
        if (m && +m[1] < 10000) {
          var c = byOldId[+m[1]];
          return c ? "e" + c.empId : null;
        }
        return s;
      }).filter(Boolean);

      // 旧版把"修改内置联系人"也存成了手动联系人，这里拆成覆盖信息
      var maxId = 10000;
      manual.forEach(function(m) { if (m.id > maxId) maxId = m.id; });
      var kept = [];
      manual.forEach(function(m) {
        if (m.id >= 10000) { kept.push(m); return; }
        var c = m.id >= 0 ? byOldId[m.id] : null;
        if (c) { overrides["e" + c.empId] = { name: m.name, phone: m.phone }; return; }
        // 修改陌生号码或座机时留下的记录（id 为 -1），转成普通的手动联系人
        kept.push({ id: ++maxId, name: m.name, phone: m.phone, group: "手动添加" });
      });
      manual = kept;
    }

    if (ver < 3) {
      var toSeq = {};
      rawContacts.forEach(function(c) { if (c.empId) toSeq["e" + c.empId] = "s" + (c.id + 1); });
      Object.keys(landlines).forEach(function(dept) {
        landlines[dept].forEach(function(p) { toSeq["l" + dept + "|" + p.name] = "d" + (p.id + 1); });
      });
      favs = favs.map(function(k) { return toSeq[k] || k; });
      var ov = {};
      Object.keys(overrides).forEach(function(k) { ov[toSeq[k] || k] = overrides[k]; });
      overrides = ov;
    }

    writeJSON("favorites", favs);
    writeJSON("manualContacts", manual);
    writeJSON("contactOverrides", overrides);
    writeJSON("storageVersion", STORAGE_VERSION);
  }

  function loadManualContacts() { return readJSON("manualContacts", []); }
  function saveManualContacts(list) { writeJSON("manualContacts", list); }
  function loadOverrides() { return readJSON("contactOverrides", {}); }
  function saveOverrides(o) { writeJSON("contactOverrides", o); }

  function nextManualId(list) {
    var maxId = 10000;
    for (var i = 0; i < list.length; i++) { if (list[i].id > maxId) maxId = list[i].id; }
    return maxId + 1;
  }

  // ── Phone numbers ──
  // 只保留数字；只有 +86/0086 后面跟 11 位手机号时才去掉国家码，
  // 不会误伤 86 开头的 8 位座机
  function normalizePhone(s) {
    if (!s) return "";
    var d = String(s).replace(/[^0-9]/g, "");
    if (d.length === 13 && d.indexOf("86") === 0) return d.slice(2);
    if (d.length === 15 && d.indexOf("0086") === 0) return d.slice(4);
    return d;
  }

  // 用通讯录里的汉字拼音表给手动添加/修改过的名字生成拼音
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

  // ── Contact DB ──
  // 把内置通讯录、座机、手动添加的联系人和用户的修改合并成一份，
  // 并按号码建好索引，查号码不用再每次遍历全部联系人。
  function rebuildDB() {
    var overrides = loadOverrides();

    function entry(e) {
      var o = overrides[e.key];
      if (o) {
        e.orig = { name: e.name, phone: e.phone, dept: e.dept };
        if (o.name !== e.name) Object.assign(e, namePinyin(o.name));
        if (o.phone !== e.phone) e.short = "";  // 座机改了号码就不再显示原分机号
        e.name = o.name;
        e.phone = o.phone;
        if (o.dept != null) e.dept = o.dept;  // 2.5.0 以前的覆盖信息没有部门，保持原样
      }
      e.digits = normalizePhone(e.phone);
      return e;
    }

    var dir = rawContacts.map(function(c) {
      return entry({ key: "s" + (c.id + 1), kind: "dir", name: c.name, phone: c.phone, sc: shortCo(c.company), dept: c.dept || "",
        pinyin: c.pinyin, pinyinInitials: c.pinyinInitials });
    });
    var land = {};
    var allLand = [];
    Object.keys(landlines).forEach(function(dept) {
      land[dept] = landlines[dept].map(function(p) {
        // 座机按序号认（长号和分机号都有多人共用的情况，不能用号码当身份）
        // grp：座机表里的部门（分组用）；dept 可能被「修改」改过，只管显示
        var e = entry({ key: "d" + (p.id + 1), kind: "land", name: p.name, phone: p.long, dept: dept, grp: dept,
          short: String(p.short || ""), sc: "座机 - " + dept, pinyin: p.pinyin, pinyinInitials: p.pinyinInitials });
        allLand.push(e);
        return e;
      });
    });
    var manual = loadManualContacts().map(function(m) {
      var py = namePinyin(m.name);
      return entry({ key: "c" + m.id, kind: "manual", id: m.id, name: m.name, phone: m.phone, dept: m.dept || "",
        sc: m.group || "手动添加", pinyin: py.pinyin, pinyinInitials: py.pinyinInitials });
    });

    var exact = new Map(), land8 = new Map(), mob8 = new Map(), byKey = new Map();
    function put(map, k, e) { if (k && !map.has(k)) map.set(k, e); }
    // 先放的优先：手动添加 > 内置手机号 > 座机长号/分机 > 被修改前的旧号码
    manual.forEach(function(e) { put(exact, e.digits, e); });
    dir.forEach(function(e) { put(exact, e.digits, e); });
    allLand.forEach(function(e) { put(exact, e.digits, e); put(exact, e.short, e); });
    dir.concat(allLand).forEach(function(e) { if (e.orig) put(exact, normalizePhone(e.orig.phone), e); });
    // 后 8 位匹配（处理 010 区号、17951 前缀等）
    allLand.forEach(function(e) { if (e.digits.length >= 8) put(land8, e.digits.slice(-8), e); });
    dir.forEach(function(e) { if (e.digits.length >= 11) put(mob8, e.digits.slice(-8), e); });
    manual.concat(dir, allLand).forEach(function(e) { byKey.set(e.key, e); });

    db = { dir: dir, land: land, manual: manual, exact: exact, land8: land8, mob8: mob8, byKey: byKey };
  }

  function findContactByPhone(phone) {
    var clean = normalizePhone(phone);
    if (!clean) return null;
    var e = db.exact.get(clean);
    if (e) return e;
    if (clean.length < 8) return null;
    var last8 = clean.slice(-8);
    return db.land8.get(last8) || db.mob8.get(last8) || null;
  }

  // noDept：不按部门名算（搜索已经把整个部门单独列出来时用，免得下面再重复一遍）
  function matchEntry(e, q, noDept) {  // q 已转小写
    if (e.name.toLowerCase().includes(q)) return true;
    if (e.pinyinInitials && e.pinyinInitials.includes(q)) return true;
    if (e.pinyin && e.pinyin.includes(q)) return true;
    if (!noDept && e.dept && e.dept.toLowerCase().includes(q)) return true;
    if (/^\d+$/.test(q) && (e.digits.includes(q) || (e.short && e.short.includes(q)))) return true;
    return false;
  }

  // ── Call Log ──
  function saveCallLogCache(data) { writeJSON("callLogCache", data); }
  function loadCallLogCache() { return readJSON("callLogCache", []); }

  async function loadCallLog() {
    var empty = $("#calls-empty");
    var et = $("#calls-empty-text");

    // Step 1: Load from localStorage cache IMMEDIATELY
    var cached = loadCallLogCache();
    if (cached.length) {
      callLogData = cached;
      buildGroupCalls(callLogData);
      empty.style.display = "none";
      renderCallsSearch($("#calls-search").value.trim());
    } else {
      et.textContent = "正在加载通话记录...";
      empty.style.display = "";
    }

    // Step 2: Fetch fresh data from native plugin
    if (!window.Capacitor?.Plugins?.CallLog) {
      if (!callLogData.length) et.textContent = "通话记录需要在安卓手机上使用";
      return;
    }

    try {
      var result = await window.Capacitor.Plugins.CallLog.getCallLog({ limit: 300 });
      if (result.calls && result.calls.length) {
        applyCallLog(result.calls);
        empty.style.display = "none";
      } else if (!callLogData.length) {
        et.textContent = "暂无通话记录";
      }
    } catch(e) {
      if (!callLogData.length) et.textContent = "无法读取通话记录";
    }
  }

  function applyCallLog(calls) {
    callLogData = dedup(calls);
    buildGroupCalls(callLogData);
    saveCallLogCache(callLogData);
    rerender();
  }

  function dedup(calls) {
    var m = new Map();
    for (var c of calls) {
      var n = normalizePhone(c.number);
      if (n.length < 7) continue;
      if (!m.has(n)) m.set(n, { number: n, name: c.name, lastDate: c.date, out: 0, inc: 0, mis: 0 });
      var e = m.get(n);
      if (c.type === 2) e.out++;
      else if (c.type === 1) e.inc++;
      else if (c.type === 3) e.mis++;
      if (c.date > e.lastDate) e.lastDate = c.date;
    }
    return [...m.values()];
  }

  function buildGroupCalls(log) {
    // 通话记录按号码建索引，给每张联系人卡片查通话次数用
    callIndex = { exact: new Map(), last8: new Map() };
    for (var item of log) {
      var n = normalizePhone(item.number);
      if (!callIndex.exact.has(n)) callIndex.exact.set(n, item);
      if (n.length >= 8 && !callIndex.last8.has(n.slice(-8))) callIndex.last8.set(n.slice(-8), item);
    }

    groupCalls = {};
    var llAgg = { out: 0, inc: 0, mis: 0 };
    for (var it of log) {
      var ct = findContactByPhone(it.number);
      var g = ct ? ct.sc : "其他";
      if (!groupCalls[g]) groupCalls[g] = { out: 0, inc: 0, mis: 0 };
      groupCalls[g].out += it.out;
      groupCalls[g].inc += it.inc;
      groupCalls[g].mis += it.mis;
      // Aggregate landline sub-department stats into parent "座机" stats
      if (ct && ct.kind === "land") {
        llAgg.out += it.out; llAgg.inc += it.inc; llAgg.mis += it.mis;
      }
    }
    groupCalls["座机"] = llAgg;
  }

  function findCallLog(phone) {
    var clean = normalizePhone(phone);
    if (!clean) return null;
    return callIndex.exact.get(clean) || (clean.length >= 8 ? callIndex.last8.get(clean.slice(-8)) : null) || null;
  }

  // 卡片上的通话次数：「47 次 · 未接 2」，一行放得下，列表每人一样高（2.10.0 起；单位那行还是分呼出、呼入）
  function callExtra(cl) {
    if (!cl) return '';
    var n = (cl.out || 0) + (cl.inc || 0) + (cl.mis || 0);
    return '<span class="call-detail">' + n + ' 次' + (cl.mis ? ' · <span class="mis">未接 ' + cl.mis + '</span>' : '') + '</span>';
  }

  // 通话次数：灰字「呼出 1 · 呼入 1」，只有未接用红色
  function breakdown(e) {
    var parts = [];
    if (e.out) parts.push('呼出 ' + e.out);
    if (e.inc) parts.push('呼入 ' + e.inc);
    if (e.mis) parts.push('<span class="mis">未接 ' + e.mis + '</span>');
    return parts.join(' · ');
  }

  // ── Calls Search ──
  function bindCallsSearch() {
    var inp = $("#calls-search");
    var clrBtn = $("#calls-clear");
    var timer;

    inp.addEventListener("input", function() {
      clrBtn.classList.toggle("hidden", !inp.value);
      clearTimeout(timer);
      timer = setTimeout(function() { renderCallsSearch(inp.value.trim()); }, 120);  // 停手 0.12 秒就找，三千人找一遍只要几毫秒
    });

    clrBtn.addEventListener("click", function() {
      inp.value = ""; clrBtn.classList.add("hidden");
      renderCallsSearch(""); inp.focus();
    });
  }

  function renderCallsSearch(query) {
    var list = $("#calls-list");
    var title = $("#calls-title");
    $("#calls-empty").style.display = "none";
    renderTiles(!query);
    title.textContent = query ? "搜索结果" : "最近通话";
    title.style.display = (query || callLogData.length) ? "" : "none";
    var q = query.toLowerCase();
    var seen = new Set();
    // 搜的是部门名：最上面先出部门（只有一个就整个部门列出来，好几个就先列部门名）
    var depts = query ? deptMatches(q) : [];
    var deptSet = new Set(depts);
    renderDeptResults(depts, seen);
    if (!query) {
      list.innerHTML = callLogData.length ? callLogData.map(callCardHTML).join("") : emptyHTML("phone", "暂无通话记录");
      return;
    }
    // 座机所在的部门已经单独列在上面了，就不再因为部门名把这些人重复列一遍
    function hit(e) { return matchEntry(e, q, e.kind === "land" && deptSet.has(e.grp)); }
    var results = [];
    var more = false;

    // First: show matching call history (prioritized at top)
    for (var item of callLogData) {
      var ct = findContactByPhone(item.number);
      if (ct && seen.has(ct.key)) continue;
      if (item.number.includes(q) || (ct ? hit(ct) : (item.name && item.name.toLowerCase().includes(q)))) {
        if (results.length >= MAX_RESULTS) { more = true; break; }
        results.push(callCardHTML(item));
        seen.add(item.number);
        if (ct) seen.add(ct.key);
      }
    }

    // Then: matching contacts from address book and landlines
    var all = db.manual.concat(db.dir, Object.values(db.land).flat());
    for (var e of all) {
      if (more) break;
      if (seen.has(e.key) || seen.has(e.digits) || !hit(e)) continue;
      if (results.length >= MAX_RESULTS) { more = true; break; }
      results.push(entryCardHTML(e));
      seen.add(e.key);
    }

    if (!results.length) {
      if (depts.length) { title.style.display = "none"; list.innerHTML = ""; }
      else list.innerHTML = emptyHTML("search", "没有找到");
      return;
    }
    list.innerHTML = results.join("") + (more ? moreNoteHTML() : "");
  }

  // ── Favorites (with call log info) ──
  // 把可能失效的旧收藏 key 统一成现在联系人的 key
  // （例如收藏时用的是 010 开头的座机号，或者陌生号码后来被添加成了联系人）
  function loadFav() {
    var favs = readJSON("favorites", []).map(function(k) {
      if (k.charAt(0) !== "p" || db.byKey.has(k)) return k;
      var e = findContactByPhone(k.slice(1));
      return e ? e.key : k;
    }).filter(function(k) {
      // 导入新名单时离开的人：收藏去掉，免得他的号以后编给新来的人时收藏落到别人身上。
      // 还没导入名单时（2.11.0 刚装上）一个都不去，等导入了按「App编号」对回原来的人。
      return !/^[sd]/.test(k) || !hasRoster() || db.byKey.has(k);
    });
    var set = new Set(favs);
    writeJSON("favorites", [...set]);
    return set;
  }
  function saveFav() { writeJSON("favorites", [...favorites]); }

  function toggleFav(key) {
    var added = !favorites.has(key);
    if (added) { favorites.add(key); showToast("已添加到常用"); }
    else { favorites.delete(key); showToast("已从常用移除"); }
    saveFav();
    rerender();
    // 刚收藏上：列表重画后，这个人的星星轻轻放大一下
    if (added) $$('.btn-fav.active[data-key="' + key.replace(/["\\]/g, "\\$&") + '"]').forEach(function(b) { b.classList.add("pop"); });
  }

  // 通话页顶部的常用磁贴：点一下直接拨号，长按出菜单
  function renderTiles(show) {
    var wrap = $("#fav-wrap");
    if (!show || !settings.showFav) { wrap.style.display = "none"; return; }
    wrap.style.display = "";
    var items = [];
    favorites.forEach(function(key) {
      var e = db.byKey.get(key);
      if (e) { items.push({ key: key, name: e.name, phone: e.phone, sub: e.short ? "分机 " + e.short : unitLabel(e) }); return; }
      if (key.charAt(0) === "p") {
        // 陌生号码：名字用手机系统通话记录里缓存的名字
        var phone = key.slice(1), cl = findCallLog(phone);
        items.push({ key: key, name: (cl && cl.name) || fmtPhone(phone), phone: phone, sub: cl && cl.name ? fmtPhone(phone) : "陌生号码" });
      }
      // 其余情况（例如手动联系人已被删除）直接跳过
    });
    var box = $("#fav-tiles");
    if (!items.length) {
      box.innerHTML = '<div class="tiles-empty">点联系人右边的 ' + ic("star") + ' 加到这里，以后点一下就能拨号</div>';
      return;
    }
    var shown = tilesAll ? items : items.slice(0, TILE_LIMIT);
    box.innerHTML = shown.map(function(o) {
      return '<div class="tile card-tap-zone" data-key="' + esc(o.key) + '" data-phone="' + esc(o.phone) + '" data-name="' + esc(o.name) + '">' +
        '<div class="tile-name">' + esc(o.name) + '</div>' +
        '<div class="tile-sub">' + esc(o.sub || "") + '</div>' +
        '<span class="tile-call">' + ic("phone") + '</span>' +
      '</div>';
    }).join("") +
    (items.length > TILE_LIMIT ? '<button class="tiles-more" id="tiles-more">' + (tilesAll ? '收起' : '显示全部 ' + items.length + ' 个') + '</button>' : '');
    var more = $("#tiles-more");
    if (more) more.addEventListener("click", function() { tilesAll = !tilesAll; renderTiles(true); });
  }

  // ── Grouped Contacts ──
  function bindContactsSearch() {
    var inp = $("#contacts-search");
    var clrBtn = $("#contacts-clear");
    var timer;
    inp.addEventListener("input", function() {
      clrBtn.classList.toggle("hidden", !inp.value);
      clearTimeout(timer);
      timer = setTimeout(function() { renderGroups(inp.value.trim()); }, 120);
    });
    clrBtn.addEventListener("click", function() {
      inp.value = ""; clrBtn.classList.add("hidden"); renderGroups("");
    });
  }

  function groupCallsHTML(gc) {
    if (!gc || !(gc.out || gc.inc || gc.mis)) return '';
    return '<span class="group-calls">' + breakdown(gc) + '</span>';
  }

  // 一个可折叠的分组：点开时才调用 fill(body) 生成内容
  function makeGroup(parent, title, count, gc, indent, open, fill) {
    var header = document.createElement("div");
    header.className = "group-header";
    if (indent) header.style.paddingLeft = "36px";
    header.innerHTML = '<span class="group-arrow' + (open ? ' open' : '') + '">' + ic("chevron") + '</span>' +
      '<span class="group-name">' + esc(title) + '</span>' +
      '<span class="group-meta">' + groupCallsHTML(gc) + '<span class="group-count">' + count + '人</span></span>';

    var body = document.createElement("div");
    body.className = "group-body";
    var built = false;
    if (open) { body.classList.add("open"); fill(body); built = true; }

    header.addEventListener("click", function() {
      var isOpen = body.classList.toggle("open");
      header.querySelector(".group-arrow").classList.toggle("open", isOpen);
      if (!built) { built = true; fill(body); }
    });

    parent.appendChild(header);
    parent.appendChild(body);
  }

  function renderGroups(query) {
    if (!query) { renderDirectory(); return; }
    var list = $("#contacts-list");
    list.classList.add("card-group");
    $("#contacts-dir").innerHTML = "";
    var frag = document.createDocumentFragment();
    var q = query.toLowerCase();
    // 搜索时自动展开分组，但总共最多渲染 MAX_RESULTS 张卡片；
    // 超出的分组保持折叠，点开时再完整渲染
    var budget = MAX_RESULTS;
    function autoOpen() { return !!query && budget > 0; }
    function cards(members, limited) {
      return function(body) {
        var shown = members;
        if (limited) { shown = members.slice(0, Math.max(budget, 0)); budget -= shown.length; }
        body.innerHTML = shown.map(function(e) { return entryCardHTML(e); }).join("") +
          (shown.length < members.length ? moreNoteHTML() : "");
      };
    }
    function addGroup(parent, title, members, gc, indent) {
      var open = autoOpen();
      makeGroup(parent, title, members.length, gc, indent, open, cards(members, open));
    }

    // ── 座机 section ──
    var depts = [];
    var totalLandline = 0;
    Object.keys(db.land).forEach(function(dept) {
      var members = query ? db.land[dept].filter(function(e) { return matchEntry(e, q); }) : db.land[dept];
      if (members.length) { depts.push([dept, members]); totalLandline += members.length; }
    });
    if (depts.length) {
      makeGroup(frag, "座机", totalLandline, groupCalls["座机"], false, autoOpen(), function(body) {
        var sub = document.createDocumentFragment();
        depts.forEach(function(d) {
          addGroup(sub, d[0], d[1], groupCalls["座机 - " + d[0]], true);
        });
        body.appendChild(sub);
      });
    }

    // ── Regular contacts grouped by company (including manual contacts) ──
    var sorted = unitGroups(function(e) { return matchEntry(e, q); });
    sorted.forEach(function(s) {
      addGroup(frag, s[0], s[1], groupCalls[s[0]], false);
    });

    list.innerHTML = "";
    list.appendChild(frag);
    if (query && !sorted.length && !depts.length) list.innerHTML = emptyHTML("search", "没有找到");
  }

  // 单位的先后：Excel 里的顺序，没在 Excel 里的（手动添加时新写的）排后面，「手动添加」最后
  function unitRank(name) {
    if (name === MANUAL) return 1e6;
    var i = unitOrder.indexOf(name);
    return i < 0 ? 1e5 : i;
  }

  // 员工（含手动添加）按单位分组，照 unitRank 排；keep 为空就是全部
  function unitGroups(keep) {
    var groups = new Map();
    for (var e of db.dir.concat(db.manual)) {
      if (keep && !keep(e)) continue;
      var g = e.sc || NO_UNIT;
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(e);
    }
    return [...groups.entries()].sort(function(a, b) {
      var ia = unitRank(a[0]), ib = unitRank(b[0]);
      if (ia !== ib) return ia - ib;
      return a[0].localeCompare(b[0], "zh");
    });
  }

  // ── 按部门 / 按单位找人 ──
  // 联系人页不搜索时是一份目录：上面是座机的部门（两列），下面是单位，点一下进单独一页。
  // 部门页：分机大字（给座机拨的），长号小字，点一下用手机拨长号；顶上一排部门可以左右滑着换。
  // 单位页：按拼音排，右边有字母条。
  // 部门一律按名单里填的来（座机表的部门；员工表填了「部门」的员工也会出现在那个部门页），不去猜。
  var subPage = null;  // 当前打开的部门页/单位页：{ el, render }

  function renderDirectory() {
    var list = $("#contacts-list");
    list.classList.remove("card-group");
    list.innerHTML = "";
    var depts = Object.keys(db.land);
    var units = unitGroups();
    if (!hasRoster()) {
      $("#contacts-dir").innerHTML = '<div class="roster-tip"><p class="roster-tip-t">还没有通讯录</p>' +
        '<p class="roster-tip-s">向发安装包的同事要最新的通讯录 Excel，导入一次就好。手动添加的联系人在下面搜索里能找到。</p>' +
        '<button class="dialog-btn dialog-ok" data-import>导入通讯录</button></div>';
      return;
    }
    $("#contacts-dir").innerHTML =
      (depts.length ? '<div class="sec-title">座机 · 按部门</div>' +
        '<div class="dept-grid">' + depts.map(function(d) {
          return '<button class="dept-cell" data-open-dept="' + esc(d) + '"><span>' + esc(d) + '</span><span class="n">' + db.land[d].length + '</span></button>';
        }).join("") + '</div>' : '') +
      (units.length ? '<div class="sec-title">员工手机 · 按单位</div><div class="card-group">' + units.map(function(u) {
        return '<button class="unit-row" data-open-unit="' + esc(u[0]) + '"><span class="unit-name">' + esc(u[0]) + '</span>' +
          '<span class="group-meta">' + groupCallsHTML(groupCalls[u[0]]) + '<span class="group-count">' + u[1].length + '人</span></span>' + ic("chevron") + '</button>';
      }).join("") + '</div>' : '');
  }

  // 部门名的拼音（部门名里的字也在 pinyin-dict.js 里）
  var deptPyCache = {};
  function deptPinyin(d) { return deptPyCache[d] || (deptPyCache[d] = namePinyin(d, true)); }

  // 搜索框里打的是不是部门名：汉字至少两个字（一个字多半是在搜人名）；
  // 拼音首字母至少 3 个（cwb = 财务部），全拼至少 4 个字母，都要从头对上
  function deptMatches(q) {
    var ascii = /^[a-z]+$/.test(q);
    if (ascii ? q.length < 3 : q.length < 2) return [];
    return Object.keys(db.land).filter(function(d) {
      if (!ascii) return d.toLowerCase().includes(q);
      var py = deptPinyin(d);
      return py.pinyinInitials.indexOf(q) === 0 || (q.length >= 4 && py.pinyin.indexOf(q) === 0);
    });
  }

  // 通话页搜索结果最上面的部门
  function renderDeptResults(depts, seen) {
    var box = $("#calls-dept");
    if (!depts.length) { box.innerHTML = ""; return; }
    if (depts.length === 1) {
      var d = depts[0];
      db.land[d].forEach(function(e) { seen.add(e.key); });
      box.innerHTML = '<div class="sec-title">部门</div><div class="card-group">' +
        '<button class="dept-card-hd" data-open-dept="' + esc(d) + '"><b>' + esc(d) + '</b><span>' + db.land[d].length + ' 部座机</span>' +
          '<span class="dept-open">整页看' + ic("chevron") + '</span></button>' +
        db.land[d].map(extCardHTML).join("") + '</div>';
      return;
    }
    box.innerHTML = '<div class="sec-title">部门（' + depts.length + ' 个）</div><div class="card-group">' + depts.map(function(d) {
      return '<button class="unit-row" data-open-dept="' + esc(d) + '"><span class="unit-name">' + esc(d) + '</span>' +
        '<span class="group-meta"><span class="group-count">' + db.land[d].length + ' 部座机</span></span>' + ic("chevron") + '</button>';
    }).join("") + '</div>';
  }

  // 座机一行：左边名字和长号（小字），右边分机（大字）；点一下拨长号，长按出菜单
  function extCardHTML(e) {
    var cl = findCallLog(e.phone) || (e.orig && findCallLog(e.orig.phone));
    var moved = e.dept !== e.grp ? '<span class="contact-company">' + esc(e.dept) + '</span>' : '';
    return '<div class="contact-card ext-card">' +
      '<div class="card-tap-zone" data-key="' + esc(e.key) + '" data-phone="' + esc(e.phone) + '" data-name="' + esc(e.name) + '">' +
        '<div class="contact-info">' +
          '<div class="contact-name"><span class="name-text">' + esc(e.name) + '</span>' + moved + '</div>' +
          '<div class="contact-phone"><span>长号 ' + esc(fmtPhone(e.phone)) + '</span>' + callExtra(cl) + '</div>' +
        '</div>' +
        (e.short ? '<div class="ext-num"><small>分机</small><b>' + esc(e.short) + '</b></div>' : '') +
      '</div>' +
    '</div>';
  }

  // 部门页和单位页共用的外壳：从右边滑进来，左上角「‹ 返回」
  function openSubPage(render) {
    if (subPage) { subPage.render = render; render(subPage.el, true); return; }
    var el = document.createElement("div");
    el.className = "sheet sub-sheet";
    el.innerHTML = '<div class="sub-hd"><button class="sub-back" data-act="close">' + ic("chevron") + '返回</button></div>' +
      '<div class="sub-title"><h2></h2><p></p></div><div class="sub-chips"></div>' +
      '<div class="scroll-list sub-body"></div><div class="az"></div>';
    document.body.appendChild(el);
    bindCardEvents(el.querySelector(".sub-body"));
    el.querySelector(".sub-hd").addEventListener("click", function(e) {
      if (e.target.closest("[data-act=close]")) closeSubPage();
    });
    bindAZ(el);
    subPage = { el: el, render: render };
    render(el, true);
    setTimeout(function() { el.classList.add("show"); }, 10);
  }

  function closeSubPage() {
    if (!subPage) return;
    var el = subPage.el;
    subPage = null;
    el.classList.remove("show");
    setTimeout(function() { el.remove(); }, 250);
  }

  function openDeptPage(dept) {
    openSubPage(function(el, fresh) {
      var members = db.land[dept];
      if (!members) { closeSubPage(); return; }  // 导入新名单后这个部门没有了
      // 员工表里填了这个部门的员工（名单里没填就没有）
      var mobiles = db.dir.concat(db.manual).filter(function(e) { return e.dept === dept; });
      el.querySelector("h2").textContent = dept;
      el.querySelector(".sub-title p").textContent = members.length + " 部座机" + (mobiles.length ? " · " + mobiles.length + " 个手机" : "") + " · 点一下拨长号，大字是分机";
      var chips = el.querySelector(".sub-chips");
      chips.innerHTML = Object.keys(db.land).map(function(d) {
        return '<button class="chip' + (d === dept ? ' on' : '') + '" data-open-dept="' + esc(d) + '">' + esc(d) + '</button>';
      }).join("");
      var body = el.querySelector(".sub-body");
      var top = body.scrollTop;
      body.innerHTML = '<div class="card-group">' + members.map(extCardHTML).join("") + '</div>' +
        (mobiles.length ? '<div class="sec-title">员工手机</div><div class="card-group">' + mobiles.map(function(e) { return entryCardHTML(e); }).join("") + '</div>' : '');
      el.querySelector(".az").innerHTML = "";
      if (fresh) {
        body.scrollTop = 0;
        var on = chips.querySelector(".on");
        if (on) chips.scrollLeft = on.offsetLeft - (chips.clientWidth - on.offsetWidth) / 2;
      } else body.scrollTop = top;
    });
  }

  function openUnitPage(unit) {
    openSubPage(function(el, fresh) {
      var g = unitGroups(function(e) { return (e.sc || NO_UNIT) === unit; })[0];
      if (!g) { closeSubPage(); return; }
      var members = g[1].slice().sort(function(a, b) {
        return (a.pinyin || "").localeCompare(b.pinyin || "") || a.name.localeCompare(b.name, "zh");
      });
      el.querySelector("h2").textContent = unit;
      el.querySelector(".sub-title p").textContent = members.length + " 人 · 按拼音排";
      el.querySelector(".sub-chips").innerHTML = "";
      // 按拼音首字母分段；没有拼音的（英文、数字开头）放最后的 #
      var parts = [], cur = null;
      members.forEach(function(e) {
        var l = (e.pinyin || "").charAt(0).toUpperCase();
        if (!/[A-Z]/.test(l)) l = "#";
        if (!cur || cur.l !== l) { cur = { l: l, list: [] }; parts.push(cur); }
        cur.list.push(e);
      });
      parts.sort(function(a, b) { return (a.l === "#") - (b.l === "#"); });
      var body = el.querySelector(".sub-body");
      var top = body.scrollTop;
      // 单位页里每个人后面的灰字不用再写单位，填了部门就写部门
      body.innerHTML = parts.map(function(p) {
        return '<div class="sec-title letter" data-letter="' + p.l + '">' + p.l + '</div><div class="card-group">' +
          p.list.map(function(e) { return entryCardHTML(e, e.dept); }).join("") + '</div>';
      }).join("");
      var have = new Set(parts.map(function(p) { return p.l; }));
      el.querySelector(".az").innerHTML = "ABCDEFGHJKLMNOPQRSTWXYZ#".split("").filter(function(l) { return l !== "#" || have.has("#"); }).map(function(l) {
        return '<span data-letter="' + l + '"' + (have.has(l) ? '' : ' class="dim"') + '>' + l + '</span>';
      }).join("");
      body.scrollTop = fresh ? 0 : top;
    });
  }

  // 右边的字母条：点一下或按住上下滑，跳到那个字母
  function bindAZ(el) {
    var az = el.querySelector(".az");
    function jump(x, y) {
      var t = document.elementFromPoint(x, y);
      var l = t && t.closest(".az span:not(.dim)");
      if (!l) return;
      var hd = el.querySelector('.sub-body .letter[data-letter="' + l.dataset.letter + '"]');
      if (hd) el.querySelector(".sub-body").scrollTop = hd.offsetTop - 4;
    }
    az.addEventListener("touchstart", function(e) { e.preventDefault(); jump(e.touches[0].clientX, e.touches[0].clientY); });
    az.addEventListener("touchmove", function(e) { e.preventDefault(); jump(e.touches[0].clientX, e.touches[0].clientY); });
    az.addEventListener("click", function(e) { jump(e.clientX, e.clientY); });
  }

  // 安卓返回键（MainActivity 转给这里）：先关最上面的对话框或页面，都没有了才退出 App
  // 关对话框 / 底部菜单：先放完收起的动画（0.22 秒）再从页面上删掉
  function closeOverlay(ov) {
    if (!ov || !ov.classList.contains("show")) return;
    ov.classList.remove("show");
    var box = ov.querySelector(".dialog-box");
    if (box) { box.classList.remove("dragging"); box.style.transform = ""; }
    setTimeout(function() { ov.remove(); }, 240);
  }

  window.appBack = function() {
    var dlg = [...$$(".dialog-overlay.show")].pop();
    if (dlg) {
      if (dlg.id === "add-dialog-overlay") dlg.classList.remove("show"); else closeOverlay(dlg);
      return true;
    }
    var sheet = [...$$(".sheet.show")].pop();
    if (sheet) {
      if (subPage && sheet === subPage.el) closeSubPage();
      else { var b = sheet.querySelector('[data-act="close"]'); if (b) b.click(); }
      return true;
    }
    return false;
  };

  // ── Card HTML ──
  // 联系人卡片（内置/座机/手动添加），附带通话统计
  function entryCardHTML(e, unit) {
    return cardHTML({
      key: e.key, name: e.name, phone: e.phone, unit: unit === undefined ? unitLabel(e) : unit,
      phoneLabel: e.short ? "分机 " + e.short : "",
      cl: findCallLog(e.phone) || (e.orig && findCallLog(e.orig.phone))
    });
  }

  // 通话记录卡片：拨打的是通话记录里的号码
  function callCardHTML(item) {
    var ct = findContactByPhone(item.number);
    return cardHTML({
      key: ct ? ct.key : "p" + item.number,
      name: ct ? ct.name : (item.name || item.number),
      phone: item.number, unit: ct ? unitLabel(ct) : "",
      cl: item
    });
  }

  function cardHTML(o) {
    var fav = favorites.has(o.key);
    var unknown = /^[\d+]/.test(o.name);   // 陌生号码：名字就是号码
    var cl = o.cl;
    return '<div class="contact-card">' +
      '<div class="card-tap-zone" data-key="' + esc(o.key) + '" data-phone="' + esc(o.phone) + '" data-name="' + esc(o.name) + '">' +
        '<div class="contact-info">' +
          '<div class="contact-name"><span class="name-text">' + esc(o.name) + '</span>' +
            (o.unit ? '<span class="contact-company">' + esc(o.unit) + '</span>' : '') +
          '</div>' +
          (unknown && !cl ? '' : '<div class="contact-phone">' + (unknown ? '' : '<span>' + esc(o.phoneLabel || fmtPhone(o.phone)) + '</span>') + callExtra(cl) + '</div>') +
        '</div>' +
      '</div>' +
      (cl ? '<div class="card-time">' + fmtTime(cl.lastDate) + '</div>' : '') +
      '<div class="contact-actions">' +
        '<button class="act-btn btn-fav' + (fav ? ' active' : '') + '" data-key="' + esc(o.key) + '" aria-label="收藏">' + ic("star") + '</button>' +
      '</div>' +
    '</div>';
  }

  function emptyHTML(icon, text) {
    return '<div class="empty-state"><div class="empty-icon">' + ic(icon) + '</div><p>' + text + '</p></div>';
  }

  function moreNoteHTML() {
    return '<div class="list-note">只显示前 ' + MAX_RESULTS + ' 条，请输入更多内容缩小范围</div>';
  }

  // ── Card events ──
  // 事件委托：每个列表只绑定一次，列表重新渲染后不需要重新绑定
  function bindCardEvents(list) {
    var zone = null, sx = 0, sy = 0, st = 0, timer = null, lp = false, mv = false;

    list.addEventListener("click", function(e) {
      var fav = e.target.closest(".btn-fav");
      if (fav) { e.preventDefault(); toggleFav(fav.dataset.key); return; }
      var z = e.target.closest(".card-tap-zone");
      // 触屏点击已在 touchend 里处理，这里只处理鼠标点击
      if (z && !(e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents)) tapZone(z);
    });

    // 按下的反馈（2.10.0）：手指按住 0.06 秒还没滑动，就让这一行变灰（太早变灰的话，滚列表时会一闪一闪）；
    // 按住不放，0.2 秒后开始慢慢再深一点，提示长按菜单快出来了。
    var card = null, pressT = null, holdT = null;
    function unpress() {
      clearTimeout(pressT); clearTimeout(holdT);
      if (card) card.classList.remove("pressing", "holding");
    }

    list.addEventListener("touchstart", function(e) {
      unpress();
      zone = e.touches.length === 1 ? e.target.closest(".card-tap-zone") : null;
      if (!zone) return;
      var t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now();
      lp = false; mv = false;
      var z = zone;
      card = z.closest(".contact-card") || z;
      pressT = setTimeout(function() { card.classList.add("pressing"); }, 60);
      holdT = setTimeout(function() { card.classList.add("holding"); }, 200);
      timer = setTimeout(function() {
        lp = true;
        unpress();
        showContextMenu(z.dataset.key, z.dataset.name, z.dataset.phone);
      }, 600);
    }, { passive: true });

    list.addEventListener("touchmove", function(e) {
      if (!zone) return;
      if (Math.abs(e.touches[0].clientX - sx) > 10 || Math.abs(e.touches[0].clientY - sy) > 10) { mv = true; clearTimeout(timer); unpress(); }
    }, { passive: true });

    list.addEventListener("touchend", function(e) {
      clearTimeout(timer);
      clearTimeout(holdT);
      if (zone && !lp && !mv && (Date.now() - st) < 500) {
        e.preventDefault();
        // 点得太快、还没来得及变灰的，也补一下，让人看到“点上了”
        var c = card;
        clearTimeout(pressT);
        c.classList.add("pressing");
        setTimeout(function() { c.classList.remove("pressing"); }, 180);
        card = null;
        tapZone(zone);
      } else {
        if (lp) e.preventDefault();   // 长按松手：别让松手那一下点到刚弹出来的菜单
        unpress();
      }
      zone = null;
    });

    list.addEventListener("touchcancel", function() { clearTimeout(timer); unpress(); zone = null; });
  }

  // 点一下：一般是拨号；统计页里带 data-pf 的是打开这个人的小档案
  function tapZone(z) {
    if (z.dataset.pf && window.Stats) window.Stats.profile(z.dataset.phone);
    else dCall(z.dataset.phone);
  }

  // ── Phone ──
  async function dCall(phone) {
    if (!phone) return;
    if (window.Capacitor?.Plugins?.CallLog) {
      try { await window.Capacitor.Plugins.CallLog.directCall({ number: phone }); return; } catch(e) {}
    }
    window.location.href = "tel:" + phone;
  }
  function addC(name, phone) {
    if (window.Capacitor?.Plugins?.CallLog) {
      window.Capacitor.Plugins.CallLog.openNewContact({ name: name, phone: phone }).catch(function(){});
      return;
    }
    window.location.href = "tel:" + phone;
  }

  // ── Helpers ──
  // 线条图标（替代 emoji，各手机上显示一致）
  var ICONS = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>',
    star: '<path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2-6.2 3.2L7 14.2 2 9.3l6.9-1z"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    userplus: '<circle cx="9" cy="8" r="4"/><path d="M2 21a7 7 0 0 1 14 0"/><path d="M19 8v6M16 11h6"/>',
    chevron: '<path d="m9 18 6-6-6-6"/>',
    back: '<path d="m15 18-6-6 6-6"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'
  };
  function ic(name) { return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">' + ICONS[name] + '</svg>'; }
  // 名字后面那行灰色小字：单位，加了部门就是「单位 · 部门」；座机是「座机 · 部门」
  function unitLabel(e) {
    if (e.kind === "land") return "座机 · " + e.dept;
    return e.dept ? e.sc + " · " + e.dept : e.sc;
  }
  // 11 位手机号分成 3-4-4，8 位座机分成 4-4，方便看和念
  function fmtPhone(p) {
    if (/^1\d{10}$/.test(p)) return p.slice(0, 3) + " " + p.slice(3, 7) + " " + p.slice(7);
    if (/^\d{8}$/.test(p)) return p.slice(0, 4) + " " + p.slice(4);
    return p;
  }
  function fmtTime(ts) { if(!ts)return""; var d=new Date(ts),now=new Date(),df=now-d; if(df<60000)return"刚刚"; if(df<3600000)return Math.floor(df/60000)+"分钟前"; if(df<86400000)return Math.floor(df/3600000)+"小时前"; if(df<172800000)return"昨天"; if(df<604800000)return Math.floor(df/86400000)+"天前"; return(d.getMonth()+1)+"/"+d.getDate(); }
  function esc(s) { return String(s).replace(/&/g,"&amp;").replace(/"/g,"&quot;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
  function showToast(msg) { var t=$("#toast"); t.textContent=msg; t.classList.remove("hidden"); clearTimeout(t._t); t._t=setTimeout(function(){t.classList.add("hidden");},2000); }

  // ── Stats ──
  // 统计页在 js/stats.js 里，自己读通话记录、自己存，和这里的功能互不影响。
  // 这里只把它需要的几个小工具借给它用。
  window.ContactsApp = {
    findContact: function(phone) { return findContactByPhone(phone); },
    normalizePhone: normalizePhone, fmtPhone: fmtPhone, unitLabel: unitLabel, esc: esc, ic: ic,
    call: dCall,
    employees: function() { return db.dir; }   // 全部员工（点亮通讯录按单位数人用）
  };
  function showStats() { if (window.Stats) window.Stats.show($("#stats")); }

  // ── Settings ──
  // 右上角齿轮打开的设置页（从右边滑进来）
  function saveSettings() { writeJSON("settings", settings); }

  // 字体大小：七档滑动条，改的是 style.css 里的 --fs（所有字号都乘以它）。
  // 手机系统的“字体大小”不再影响 App（AppActivity 里把 WebView 的 textZoom 固定为 100），只听这里的。
  var FONT_SIZES = [["很小", 0.85], ["小", 0.92], ["标准", 1], ["稍大", 1.08], ["大", 1.16], ["特大", 1.25], ["超大", 1.35]];
  function fontIndex() {
    for (var i = 0; i < FONT_SIZES.length; i++) if (FONT_SIZES[i][1] === settings.fontSize) return i;
    return 2;
  }
  function applyFont() {
    document.documentElement.style.setProperty("--fs", FONT_SIZES[fontIndex()][1]);
  }

  function openSettings() {
    var old = $("#settings-sheet");
    if (old) old.remove();
    var landCount = Object.values(db.land).flat().length;
    function row(label, right) { return '<div class="set-row"><span>' + label + '</span>' + right + '</div>'; }
    function val(v) { return '<span class="set-val">' + v + '</span>'; }
    function sw(k) { return '<label class="switch"><input type="checkbox" data-set="' + k + '"' + (settings[k] ? ' checked' : '') + '><i></i></label>'; }
    var el = document.createElement("div");
    el.id = "settings-sheet";
    el.className = "sheet";
    el.innerHTML =
      '<div class="sheet-hd"><h2>设置</h2><button class="sheet-done" data-act="close">完成</button></div>' +
      '<div class="scroll-list">' +
        (window.Theme ? window.Theme.settingsHTML(settings) : '') +
        '<div class="sec-title">字体大小</div><div class="card-group">' +
          row("拖动调整，马上生效", '<span class="set-val" id="fs-name">' + FONT_SIZES[fontIndex()][0] + '</span>') +
          '<div class="fs-slider"><span class="fs-a">A</span>' +
            '<div class="fs-track"><input type="range" id="fs-range" min="0" max="' + (FONT_SIZES.length - 1) + '" step="1" value="' + fontIndex() + '">' +
            '<div class="fs-ticks">' + FONT_SIZES.map(function() { return '<i></i>'; }).join('') + '</div></div>' +
          '<span class="fs-a fs-a-big">A</span></div>' +
        '</div>' +
        '<div class="sec-title">通用</div><div class="card-group">' +
          row("打开 App 时自动弹出键盘", sw("autoKb")) +
          row("通话页显示常用", sw("showFav")) +
        '</div>' +
        '<div class="sec-title">数据</div><div class="card-group">' +
          row("员工通讯录", val(db.dir.length + " 人")) +
          row("座机", val(landCount + " 部")) +
          row("手动添加", val(db.manual.length + " 人")) +
          row("常用", val(favorites.size + " 人")) +
          row("名单来源", val(importLabel())) +
        '</div>' +
        '<div class="card-group set-gap">' +
          '<button class="set-row set-btn" data-act="import">导入通讯录（Excel）</button>' +
        '</div>' +
        '<div class="card-group set-gap"><button class="set-row set-btn" data-act="refresh">刷新通话记录</button></div>' +
        '<div class="sec-title">关于</div><div class="card-group">' +
          row("版本", val(APP_VERSION)) +
        '</div>' +
        '<p class="stats-note">所有数据只保存在这台手机上，不会上传。</p>' +
      '</div>';
    document.body.appendChild(el);
    if (window.Theme) window.Theme.bind(el, settings, saveSettings, showToast);  // 外观、App 图标（js/theme.js）
    setTimeout(function() { el.classList.add("show"); }, 10);
    // 拖动时就换字号，松手再保存
    el.querySelector("#fs-range").addEventListener("input", function(e) {
      var f = FONT_SIZES[+e.target.value];
      settings.fontSize = f[1];
      applyFont();
      el.querySelector("#fs-name").textContent = f[0];
    });
    el.addEventListener("change", function(e) {
      if (e.target.id === "fs-range") { saveSettings(); return; }
      var k = e.target.dataset.set;
      if (!k) return;
      settings[k] = e.target.checked;
      saveSettings();
      rerender();
    });
    el.addEventListener("click", function(e) {
      var b = e.target.closest("[data-act]");
      if (!b) return;
      if (b.dataset.act === "close") { el.classList.remove("show"); setTimeout(function() { el.remove(); }, 250); }
      if (b.dataset.act === "refresh") { lastRefresh = 0; refreshCallLog(); showToast("已刷新通话记录"); }
      if (b.dataset.act === "import") pickImportFile();
    });
  }

  // ── 导入通讯录 ──
  // 同事收到导入模板（Excel）后，在设置页选这个文件，就能更新这台手机上的名单，不用装新版 APK。
  // 检查和对比的规则在 js/import-core.js（电脑版也用它）；
  // 读 Excel 用 js/vendor/xlsx.mini.min.js（SheetJS）。两个文件只在导入时才加载，不拖慢启动。
  // 导入的名单存在本机 importedData：{ time, file, contacts?, landlines? }。2.11.0 起安装包不带名单，名单只从这里来。
  function applyImported() {
    var imp = readJSON("importedData", null);
    rawContacts = imp && imp.contacts || [];
    landlines = imp && imp.landlines || {};
    unitOrder = imp && imp.units || [];
    var tip = $("#roster-tip");
    if (tip) tip.hidden = hasRoster();
  }

  function importLabel() {
    var imp = readJSON("importedData", null);
    if (!imp) return "还没导入";
    var d = new Date(imp.time);
    return "导入的 · " + (d.getMonth() + 1) + "月" + d.getDate() + "日";
  }

  function loadScript(src) {
    return new Promise(function(resolve, reject) {
      if (document.querySelector('script[src="' + src + '"]')) { resolve(); return; }
      var sc = document.createElement("script");
      sc.src = src;
      sc.onload = resolve;
      sc.onerror = function() { sc.remove(); reject(new Error(src)); };
      document.head.appendChild(sc);
    });
  }

  function pickImportFile() {
    var inp = document.createElement("input");
    inp.type = "file";  // 不限文件类型：有的手机把 xlsx 认成“未知文件”，限了反而选不到
    inp.addEventListener("change", function() {
      var f = inp.files && inp.files[0];
      if (!f) return;
      showToast("正在读取……");
      Promise.all([loadScript("js/vendor/xlsx.mini.min.js"), loadScript("js/import-core.js"), f.arrayBuffer()]).then(function(r) {
        var wb = window.XLSX.read(new Uint8Array(r[2]), { type: "array" });
        var sheets = wb.SheetNames.map(function(n) {
          return { name: n, rows: window.XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: "" }) };
        });
        var res = window.ContactsImport.run(sheets, { contacts: rawContacts, landlines: landlines }, namePinyin);
        showImportPreview(f.name, res);
      }).catch(function(err) {
        console.error(err);
        showToast("读不了这个文件，请选导入模板（.xlsx）");
      });
    });
    inp.click();
  }

  // 导入前先给人看一遍：变了哪些、有什么问题。有问题就不让导。
  function showImportPreview(fileName, res) {
    var old = $("#import-sheet");
    if (old) old.remove();
    function list(items, cls) {
      var shown = items.slice(0, 200);
      return '<ul class="imp-list' + (cls ? ' ' + cls : '') + '">' + shown.map(function(t) { return '<li>' + esc(t) + '</li>'; }).join('') +
        (items.length > shown.length ? '<li>…… 还有 ' + (items.length - shown.length) + ' 条</li>' : '') + '</ul>';
    }
    var ok = !res.errors.length;
    var html = '<div class="sheet-hd"><h2>导入通讯录</h2><button class="sheet-done" data-act="close">取消</button></div>' +
      '<div class="scroll-list">' +
      '<p class="imp-file">' + esc(fileName) + '</p>';
    if (!ok) {
      html += '<div class="sec-title imp-bad">有 ' + res.errors.length + ' 个问题，请在 Excel 里改好再导入</div>' +
        '<div class="card-group">' + list(res.errors, "imp-bad") + '</div>';
    }
    if (res.bigRemoval) {
      html += '<p class="imp-warn">注意：会删掉 ' + res.bigRemoval.count + ' 人（原来共 ' + res.bigRemoval.total + ' 人）。' +
        '表里要放全部人员，只放新来的人会把其他人删掉。确认没选错文件再导入。</p>';
    }
    res.sections.forEach(function(sec) {
      html += '<div class="sec-title">' + esc(sec.title) + '</div><div class="card-group">';
      if (sec.note) html += '<div class="set-row"><span>' + esc(sec.note) + '</span></div>';
      sec.groups.forEach(function(g) {
        html += '<details class="imp-group"><summary class="set-row"><span>' + esc(g.label) + '</span><span class="set-val">' + g.items.length + ' 条</span></summary>' +
          list(g.items) + '</details>';
      });
      html += '</div>';
    });
    if (res.warnings.length) {
      html += '<details class="imp-group imp-warns"><summary class="sec-title">提醒 ' + res.warnings.length + ' 条（不影响导入）</summary>' +
        '<div class="card-group">' + list(res.warnings) + '</div></details>';
    }
    if (ok) {
      html += '<div class="imp-go"><button class="dialog-btn dialog-ok" data-act="go">导入</button></div>' +
        '<p class="stats-note">名单只存在这台手机上。姓名和单位（座机是部门和姓名）没变的人，收藏都保留。</p>';
    }
    html += '</div>';

    var el = document.createElement("div");
    el.id = "import-sheet";
    el.className = "sheet";
    el.innerHTML = html;
    document.body.appendChild(el);
    setTimeout(function() { el.classList.add("show"); }, 10);
    function close() { el.classList.remove("show"); setTimeout(function() { el.remove(); }, 250); }
    el.addEventListener("click", function(e) {
      var b = e.target.closest("[data-act]");
      if (!b) return;
      if (b.dataset.act === "close") close();
      if (b.dataset.act === "go") {
        var prev = readJSON("importedData", null) || {};
        var first = !hasRoster();
        var imp = { time: Date.now(), file: fileName,
          contacts: res.contacts || prev.contacts, landlines: res.landlines || prev.landlines, units: res.units || prev.units };
        try { localStorage.setItem("importedData", JSON.stringify(imp)); }
        catch (err) { showToast("手机存储空间不够，没有导入"); return; }
        applyImported();
        migrateStorage();  // 2.6.0 以前的老手机：有了名单才能换算收藏
        dataChanged();
        favorites = loadFav();
        pruneOverrides();
        close();
        if (!first) openSettings();  // 第一次导入是从通话页、联系人页的提示点进来的，导完留在原来那页
        showToast("已导入：员工 " + db.dir.length + " 人，座机 " + Object.values(db.land).flat().length + " 部");
      }
    });
  }

  // 离开的人改过的信息也去掉（理由同 loadFav）
  function pruneOverrides() {
    var ov = loadOverrides(), changed = false;
    Object.keys(ov).forEach(function(k) { if (/^[sd]/.test(k) && !db.byKey.has(k)) { delete ov[k]; changed = true; } });
    if (changed) saveOverrides(ov);
  }

  // ── Manual Contacts ──
  function showAddContactDialog() {
    var overlay = document.getElementById("add-dialog-overlay");
    if (!overlay) {
      overlay = document.createElement("div");
      overlay.id = "add-dialog-overlay";
      overlay.className = "dialog-overlay";
      overlay.innerHTML = '<div class="dialog-box">' +
        '<h3>新建联系人</h3>' +
        '<input type="text" id="add-name" placeholder="姓名" autocomplete="off">' +
        '<input type="tel" id="add-phone" placeholder="电话号码" autocomplete="off">' +
        '<select id="add-group"></select>' +
        '<div class="dialog-btns">' +
          '<button class="dialog-btn dialog-cancel" id="add-cancel">取消</button>' +
          '<button class="dialog-btn dialog-ok" id="add-ok">保存</button>' +
        '</div>' +
      '</div>';
      document.body.appendChild(overlay);
      document.getElementById("add-cancel").addEventListener("click", hideAddDialog);
      overlay.addEventListener("click", function(e) { if (e.target === overlay) hideAddDialog(); });
      document.getElementById("add-ok").addEventListener("click", function() {
        var name = document.getElementById("add-name").value.trim();
        var phone = document.getElementById("add-phone").value.trim();
        var group = document.getElementById("add-group").value;
        if (!name || !phone) { showToast("请填写姓名和电话"); return; }
        var mc = loadManualContacts();
        mc.push({ id: nextManualId(mc), name: name, phone: phone, group: group });
        saveManualContacts(mc);
        hideAddDialog();
        document.getElementById("add-name").value = "";
        document.getElementById("add-phone").value = "";
        showToast("已添加到 " + group);
        dataChanged();
      });
    }
    // Populate group selector
    var sel = document.getElementById("add-group");
    sel.innerHTML = unitGroups().map(function(u) { return u[0]; }).filter(function(g) { return g !== MANUAL; }).concat([MANUAL])
      .map(function(g) { return '<option value="' + esc(g) + '">' + esc(g) + '</option>'; }).join("");
    overlay.classList.add("show");
    setTimeout(function() {
      var ni = document.getElementById("add-name");
      if (ni) ni.focus();
    }, 200);
  }

  window.showAddContactDialog = showAddContactDialog;
  function hideAddDialog() {
    var overlay = document.getElementById("add-dialog-overlay");
    if (overlay) overlay.classList.remove("show");
  }

  // ── Context Menu ──
  function showContextMenu(key, name, phone) {
    var overlay = document.getElementById("ctx-overlay");
    if (overlay) overlay.remove();

    var e = db.byKey.get(key);
    var isManual = e && e.kind === "manual";
    var unknown = /^[\d+]/.test(name);   // 陌生号码：名字就是号码，只复制号码就够了
    // 2.10.0 起是从底部升起的操作单：一行一项，单手拇指够得着；点外面、点取消、按返回键、往下拖都能关
    overlay = document.createElement("div");
    overlay.id = "ctx-overlay";
    overlay.className = "dialog-overlay action-sheet";
    function item(act, icon, text, cls) {
      return '<button class="sheet-item' + (cls ? ' ' + cls : '') + '" data-act="' + act + '">' + ic(icon) + text + '</button>';
    }
    overlay.innerHTML = '<div class="dialog-box">' +
      '<div class="sheet-grab"></div>' +
      '<div class="sheet-hd2"><h3>' + esc(name) + '</h3><p>' + esc(fmtPhone(phone)) + '</p></div>' +
      item("copy", "copy", "复制号码") +
      (unknown ? '' : item("copyall", "copy", "复制姓名和号码")) +
      item("fav", "star", favorites.has(key) ? '从常用移除' : '加到常用') +
      item("edit", "edit", "修改") +
      (e && e.orig ? item("restore", "undo", "恢复原信息") : '') +
      item("addsys", "userplus", "添加到手机通讯录") +
      (isManual ? item("delete", "trash", "删除", "danger") : '') +
      '<button class="sheet-item sheet-cancel" data-act="cancel">取消</button>' +
    '</div>';
    document.body.appendChild(overlay);
    bindSheetDrag(overlay);

    overlay.addEventListener("click", function(ev) {
      var btn = ev.target.closest("[data-act]");
      var act = btn ? btn.dataset.act : null;
      if (!btn && ev.target !== overlay) return;   // 点到菜单空白处（比如名字），不关
      closeOverlay(overlay);
      if (!act || act === "cancel") return;
      if (act === "delete") {
        saveManualContacts(loadManualContacts().filter(function(c) { return c.id !== e.id; }));
        if (favorites.delete(key)) saveFav();
        showToast("已删除 " + name);
        dataChanged();
      } else if (act === "restore") {
        var ov = loadOverrides();
        delete ov[key];
        saveOverrides(ov);
        showToast("已恢复 " + e.orig.name);
        dataChanged();
      } else if (act === "copy") {
        copyText(normalizePhone(phone) || phone, "已复制 " + fmtPhone(normalizePhone(phone) || phone));
      } else if (act === "copyall") {
        copyText(name + " " + (normalizePhone(phone) || phone), "已复制 " + name + " 的姓名和号码");
      } else if (act === "fav") {
        toggleFav(key);
      } else if (act === "edit") {
        showEditDialog(key, name, phone);
      } else if (act === "addsys") {
        addC(name, phone);
      }
    });
    setTimeout(function() { overlay.classList.add("show"); }, 10);
  }

  // 底部操作单往下拖：跟着手指走，拖过三分之一或者往下一甩就关掉，否则弹回去
  function bindSheetDrag(ov) {
    var box = ov.querySelector(".dialog-box");
    var sy = 0, dy = 0, lastY = 0, lastT = 0, v = 0, on = false;
    box.addEventListener("touchstart", function(e) {
      on = box.scrollTop <= 0 && e.touches.length === 1;
      sy = lastY = e.touches[0].clientY; lastT = Date.now(); dy = 0; v = 0;
    }, { passive: true });
    box.addEventListener("touchmove", function(e) {
      if (!on) return;
      var y = e.touches[0].clientY;
      dy = Math.max(0, y - sy);
      var now = Date.now();
      if (now > lastT) { v = (y - lastY) / (now - lastT); lastY = y; lastT = now; }
      if (dy > 4) { box.classList.add("dragging"); box.style.transform = "translateY(" + dy + "px)"; }
    }, { passive: true });
    box.addEventListener("touchend", function(e) {
      if (!on) return;
      on = false;
      if (dy <= 4) return;
      e.preventDefault();   // 拖完松手不算点到按钮
      box.classList.remove("dragging");
      if (dy > box.offsetHeight / 3 || v > 0.5) closeOverlay(ov);
      else box.style.transform = "";
    });
  }

  // 复制到剪贴板：先用新的写法，不行再用老办法（选中一个隐藏输入框里的文字再复制）
  function copyText(text, okMsg) {
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;top:0;left:0;opacity:0;user-select:text;-webkit-user-select:text;";
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (err) {}
      ta.remove();
      showToast(ok ? okMsg : "复制失败，请长按号码手动复制");
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function() { showToast(okMsg); }, fallback);
    } else fallback();
  }

  // 部门输入框的候选：座机表里的部门 + 自己填过的部门
  function deptOptionsHTML() {
    var set = new Set(Object.keys(db.land));
    db.dir.concat(db.manual).forEach(function(e) { if (e.dept) set.add(e.dept); });
    return [...set].map(function(d) { return '<option value="' + esc(d) + '">'; }).join("");
  }

  function showEditDialog(key, name, phone) {
    var cur = db.byKey.get(key);
    var overlay = document.getElementById("edit-dialog-overlay");
    if (overlay) overlay.remove();
    overlay = document.createElement("div");
    overlay.id = "edit-dialog-overlay";
    overlay.className = "dialog-overlay";
    overlay.innerHTML = '<div class="dialog-box">' +
      '<h3>修改联系人</h3>' +
      '<label class="field-label" for="edit-name">姓名</label>' +
      '<input type="text" id="edit-name" placeholder="姓名" autocomplete="off" value="' + esc(name) + '">' +
      '<label class="field-label" for="edit-phone">电话</label>' +
      '<input type="tel" id="edit-phone" placeholder="电话号码" autocomplete="off" value="' + esc(phone) + '">' +
      '<label class="field-label" for="edit-dept">部门<span>' + (cur && cur.kind !== "land" ? '单位：' + esc(cur.sc) : '') + '</span></label>' +
      '<input type="text" id="edit-dept" list="dept-list" placeholder="选填，比如 财务部" autocomplete="off" value="' + esc(cur ? cur.dept : "") + '">' +
      '<datalist id="dept-list">' + deptOptionsHTML() + '</datalist>' +
      '<div class="dialog-btns">' +
        '<button class="dialog-btn dialog-cancel" id="edit-cancel">取消</button>' +
        '<button class="dialog-btn dialog-ok" id="edit-ok">保存</button>' +
      '</div>' +
    '</div>';
    document.body.appendChild(overlay);
    setTimeout(function() { overlay.classList.add("show"); }, 10);
    document.getElementById("edit-cancel").addEventListener("click", function() { closeOverlay(overlay); });
    overlay.addEventListener("click", function(e) { if (e.target === overlay) closeOverlay(overlay); });
    document.getElementById("edit-ok").addEventListener("click", function() {
      var newName = document.getElementById("edit-name").value.trim();
      var newPhone = document.getElementById("edit-phone").value.trim();
      var newDept = document.getElementById("edit-dept").value.trim();
      if (!newName || !newPhone) { showToast("请填写姓名和电话"); return; }
      var e = db.byKey.get(key);
      if (e && e.kind === "land" && !newDept) { showToast("座机的部门不能空着"); return; }
      if (e && e.kind === "manual") {
        // 手动添加的联系人：直接改
        var mc = loadManualContacts();
        mc.forEach(function(c) { if (c.id === e.id) { c.name = newName; c.phone = newPhone; c.dept = newDept; } });
        saveManualContacts(mc);
      } else if (e) {
        // 内置通讯录或座机：只记一条覆盖信息，原数据不动，可以随时恢复
        var orig = e.orig || { name: e.name, phone: e.phone, dept: e.dept };
        var ov = loadOverrides();
        if (newName === orig.name && newPhone === orig.phone && newDept === orig.dept) delete ov[key];
        else ov[key] = { name: newName, phone: newPhone, dept: newDept };
        saveOverrides(ov);
      } else {
        // 陌生号码：存成新的手动联系人，收藏也跟过去
        var list = loadManualContacts();
        var id = nextManualId(list);
        list.push({ id: id, name: newName, phone: newPhone, group: "手动添加", dept: newDept });
        saveManualContacts(list);
        if (favorites.delete(key)) { favorites.add("c" + id); saveFav(); }
      }
      showToast("已修改 " + newName);
      closeOverlay(overlay);
      dataChanged();
    });
    setTimeout(function() {
      var ni = document.getElementById("edit-name");
      if (ni) ni.focus();
    }, 200);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
