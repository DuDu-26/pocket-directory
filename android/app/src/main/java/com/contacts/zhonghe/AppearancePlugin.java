package com.contacts.zhonghe;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.os.Build;
import android.view.View;
import android.view.Window;

import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsControllerCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// 外观：告诉网页手机现在是不是深色（js/theme.js 用），以及换桌面图标。
@CapacitorPlugin(name = "Appearance")
public class AppearancePlugin extends Plugin {

    // 图标名（和 js/theme.js、www/img/icons/ 对应） → AndroidManifest.xml 里的 activity-alias
    // 经典绿沿用原来的入口名 .MainActivity，默认启用；其余默认停用
    static final String[][] ICONS = {
        {"green", ".MainActivity"}, {"black", ".IconBlack"}, {"glow", ".IconGlow"}, {"mono", ".IconMono"},
        {"blue", ".IconBlue"}, {"navy", ".IconNavy"}, {"zi", ".IconZi"}, {"line", ".IconLine"}
    };
    static final String PREFS = "appearance";

    static boolean isNight(Configuration c) {
        return (c.uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }
    static int bgColor(boolean dark) { return dark ? 0xFF121214 : 0xFFF2F3F6; }  // 和 style.css / dark.css 的 --bg 一样

    // 启动时用浅色还是深色底：网页上次告诉过的为准，没有就看系统
    static boolean startDark(Context ctx) {
        SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (p.contains("dark")) return p.getBoolean("dark", false);
        return isNight(ctx.getResources().getConfiguration());
    }

    // 顶上状态栏、底下手势条这两条的底色和图标颜色，跟着 App 的深浅色走。
    // 安卓 15 起状态栏后面露出的是网页外面那一层（WebView 的父布局，Capacitor 给它加了状态栏那么高的空白），
    // 以前的安卓靠 setStatusBarColor。两样都设上，再把图标调成深底白字 / 浅底黑字。
    static void applyBars(Activity a, boolean dark) {
        int bg = bgColor(dark);
        Window w = a.getWindow();
        View decor = w.getDecorView();
        decor.setBackgroundColor(bg);
        View content = a.findViewById(android.R.id.content);
        if (content != null) content.setBackgroundColor(bg);
        if (Build.VERSION.SDK_INT < 35) {
            w.setStatusBarColor(bg);
            w.setNavigationBarColor(bg);
        }
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(w, decor);
        c.setAppearanceLightStatusBars(!dark);
        c.setAppearanceLightNavigationBars(!dark);
    }

    // 上次定下的深浅色，再刷一遍两条系统栏（Capacitor 自带的 SystemBars 在启动和系统切换深浅色时会把它们改回系统默认）
    void reapplyBars() {
        boolean dark = startDark(getContext());
        getBridge().getWebView().post(() -> {
            getBridge().getWebView().setBackgroundColor(bgColor(dark));
            applyBars(getActivity(), dark);
        });
    }

    @Override
    public void load() {
        super.load();
        reapplyBars();
    }

    private ComponentName component(String alias) {
        return new ComponentName(getContext().getPackageName(), AppActivity.class.getPackage().getName() + alias);
    }

    @Override
    protected void handleOnConfigurationChanged(Configuration newConfig) {
        super.handleOnConfigurationChanged(newConfig);
        JSObject ret = new JSObject();
        ret.put("dark", isNight(newConfig));
        notifyListeners("systemThemeChange", ret);
        reapplyBars();
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        notifyListeners("resume", new JSObject());
    }

    @PluginMethod
    public void isSystemDark(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("dark", isNight(getContext().getResources().getConfiguration()));
        call.resolve(ret);
    }

    // 网页换了浅色/深色：记下来（下次启动先铺对的底色），并马上换 WebView 底色
    @PluginMethod
    public void setDark(PluginCall call) {
        boolean dark = call.getBoolean("dark", false);
        getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("dark", dark).apply();
        getActivity().runOnUiThread(() -> {
            getBridge().getWebView().setBackgroundColor(bgColor(dark));
            applyBars(getActivity(), dark);
            call.resolve();
        });
    }

    @PluginMethod
    public void getIcon(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        String cur = "green";
        for (String[] icon : ICONS) {
            int state = pm.getComponentEnabledSetting(component(icon[1]));
            boolean on = state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                || (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT && icon[0].equals("green"));
            if (on) { cur = icon[0]; break; }
        }
        JSObject ret = new JSObject();
        ret.put("name", cur);
        call.resolve(ret);
    }

    // 换图标：先启用新的入口，再停用其余的（顺序反过来的话，中间有一瞬间桌面上一个图标都没有）
    @PluginMethod
    public void setIcon(PluginCall call) {
        String name = call.getString("name", "");
        String target = null;
        for (String[] icon : ICONS) if (icon[0].equals(name)) target = icon[1];
        if (target == null) { call.reject("Unknown icon"); return; }
        try {
            PackageManager pm = getContext().getPackageManager();
            pm.setComponentEnabledSetting(component(target),
                PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP);
            for (String[] icon : ICONS) {
                if (icon[1].equals(target)) continue;
                pm.setComponentEnabledSetting(component(icon[1]),
                    PackageManager.COMPONENT_ENABLED_STATE_DISABLED, PackageManager.DONT_KILL_APP);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("Failed: " + e.getMessage());
        }
    }
}
