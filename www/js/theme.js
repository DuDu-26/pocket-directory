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

  // ── 设置页里的两块：外观、App 图标（app.js 的 openSettings 调用） ──
  function settingsHTML(settings) {
    var theme = settings.theme || "auto";
    return '<div class="sec-title">外观</div>' +
      '<div class="theme-seg">' + THEMES.map(function(t) {
        return '<button data-theme-set="' + t[0] + '"' + (t[0] === theme ? ' class="on"' : '') + '>' + t[1] + '</button>';
      }).join('') + '</div>' +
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
        el.querySelectorAll("[data-theme-set]").forEach(function(b) { b.classList.toggle("on", b === t); });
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

  window.Theme = { settingsHTML: settingsHTML, bind: bind };
})();
