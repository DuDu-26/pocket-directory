// 外观（浅色 / 深色）和 App 图标。
// 这个文件放在 index.html 的 <head> 里最先运行：页面画出来之前就把 <html data-theme> 定好，打开时不会先白一下再变黑。
// 深色的样子都在 css/dark.css。设置存在 settings.theme："auto"（跟随系统，默认）/ "light" / "dark"。
// 换图标靠安卓的 activity-alias：每个图标是一个桌面入口，原生插件 Appearance 启用一个、停用其余（见 AppearancePlugin.java）。
(function() {
  var THEMES = [["auto", "跟随系统"], ["light", "浅色"], ["dark", "深色"]];
  // [名字, 显示的文字]；名字要和 AndroidManifest.xml 里的 activity-alias、img/icons/ 里的图片对上
  var ICONS = [["green", "绿色"], ["black", "黑色"], ["glow", "夜光"], ["mono", "白底黑"],
               ["blue", "白底蓝"], ["navy", "深蓝"], ["zi", "橙色"], ["line", "线条"]];

  var mq = window.matchMedia ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  var sysDark = !!(mq && mq.matches);
  var curIcon = "green";

  function plugin() { return window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Appearance; }
  function savedTheme() {
    try { return (JSON.parse(localStorage.getItem("settings")) || {}).theme || "auto"; } catch (e) { return "auto"; }
  }

  function apply(theme) {
    var dark = theme === "dark" || (theme !== "light" && sysDark);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    // 告诉原生：顶上状态栏、底下手势条跟着换底色和图标颜色，下次启动也先铺这个底色（AppearancePlugin.applyBars）
    try {
      if (plugin()) plugin().setDark({ dark: dark }).catch(function() {});
    } catch (e) {}
  }

  apply(savedTheme());

  // 手机切换深色 / 浅色时跟着变。网页自己能听到的就用网页的；安卓上 App 开着时系统切换，网页不一定知道，所以再问一次原生
  function onSystem(dark) {
    if (dark === sysDark) return;
    sysDark = dark;
    apply(savedTheme());
  }
  if (mq) {
    if (mq.addEventListener) mq.addEventListener("change", function(e) { onSystem(e.matches); });
    else if (mq.addListener) mq.addListener(function(e) { onSystem(e.matches); });
  }
  window.addEventListener("load", function() {
    var p = plugin();
    if (!p) return;
    function ask() { p.isSystemDark().then(function(r) { onSystem(!!r.dark); }).catch(function() {}); }
    ask();
    p.addListener("systemThemeChange", function(r) { onSystem(!!r.dark); });
    p.addListener("resume", ask);
    p.getIcon().then(function(r) { if (r && r.name) curIcon = r.name; }).catch(function() {});
    apply(savedTheme());
  });

  // ── 液态玻璃选择器（2.12.0）：几个按钮并排，选中的白块换位置时变成透明镜片滑过去 ──
  // segHTML 拼出选择器（cls 是原来的样式名，buttons 是按钮数组，i 是选中第几个）；
  // moveLens 把选中块挪到第 i 个，挪的那 0.3 秒里加 .moving 显示镜片，停下就去掉（平时不额外计算）。
  function segHTML(cls, buttons, i) {
    return '<div class="' + cls + ' glass-seg" style="--n:' + buttons.length + ';--i:' + Math.max(0, i) + '">' +
      '<span class="seg-pill"></span>' + buttons.join('') + '<span class="seg-lens"></span></div>';
  }
  function moveLens(seg, i, from) {
    if (!seg) return;
    if (from != null && from !== i) {
      // 统计页每次点都会重画，新画出来的选择器先放在原来的位置，下一帧再滑过去
      seg.style.setProperty("--i", from);
      seg.getBoundingClientRect();
    }
    if (+seg.style.getPropertyValue("--i") === i && from == null) return;
    seg.style.setProperty("--i", i);
    lensOn(seg, seg.querySelector(".seg-pill"));
  }
  // 加上 .moving，等选中块滑到位（transitionend）再去掉；万一没收到（比如手机关了动画）一秒后也会去掉
  function lensOn(el, mover) {
    el.classList.add("moving");
    clearTimeout(el._lens);
    function done(e) {
      if (e && (e.target !== mover || e.propertyName !== "transform")) return;
      clearTimeout(el._lens);
      if (mover) mover.removeEventListener("transitionend", done);
      el.classList.remove("moving");
    }
    if (mover) { mover.removeEventListener("transitionend", mover._lensDone || done); mover._lensDone = done; mover.addEventListener("transitionend", done); }
    el._lens = setTimeout(done, 1000);
  }

  // ── 设置页里的两块：外观、App 图标（app.js 的 openSettings 调用） ──
  function settingsHTML(settings) {
    var theme = settings.theme || "auto";
    return '<div class="sec-title">外观</div>' +
      segHTML('theme-seg', THEMES.map(function(t) {
        return '<button data-theme-set="' + t[0] + '"' + (t[0] === theme ? ' class="on"' : '') + '>' + t[1] + '</button>';
      }), THEMES.findIndex(function(t) { return t[0] === theme; })) +
      '<p class="set-tip">跟随系统：手机切到深色，App 也跟着变黑。</p>' +
      '<div class="sec-title">App 图标</div>' +
      '<div class="card-group"><div class="icon-grid">' + ICONS.map(function(i) {
        return '<button class="icon-opt' + (i[0] === curIcon ? ' on' : '') + '" data-icon="' + i[0] + '">' +
          '<img src="img/icons/' + i[0] + '.png" alt=""><span>' + i[1] + '</span></button>';
      }).join('') + '</div></div>' +
      '<p class="set-tip">换图标后桌面上的图标几秒内会变；个别手机要回桌面等一会儿，App 也可能自己关一次，重新打开就好。</p>';
  }

  function bind(el, settings, save, toast) {
    el.addEventListener("click", function(e) {
      var t = e.target.closest("[data-theme-set]");
      if (t) {
        settings.theme = t.dataset.themeSet;
        save();
        apply(settings.theme);
        el.querySelectorAll("[data-theme-set]").forEach(function(b, i) {
          b.classList.toggle("on", b === t);
          if (b === t) moveLens(t.parentNode, i);
        });
        return;
      }
      var ic = e.target.closest("[data-icon]");
      if (!ic || ic.dataset.icon === curIcon) return;
      var p = plugin();
      if (!p) { toast("在安卓手机上才能换图标"); return; }
      p.setIcon({ name: ic.dataset.icon }).then(function() {
        curIcon = ic.dataset.icon;
        el.querySelectorAll("[data-icon]").forEach(function(b) { b.classList.toggle("on", b === ic); });
        toast("图标已换，回桌面看看");
      }).catch(function() { toast("这台手机换不了图标"); });
    });
  }

  window.Theme = { settingsHTML: settingsHTML, bind: bind, segHTML: segHTML, moveLens: moveLens, lensOn: lensOn };
})();
