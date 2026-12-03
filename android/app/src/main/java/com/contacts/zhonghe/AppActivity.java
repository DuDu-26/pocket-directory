package com.contacts.zhonghe;

import android.os.Bundle;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

// App 的主界面。桌面上的图标不直接指向它，而是指向 AndroidManifest.xml 里的八个 activity-alias（一个图标一个），
// 设置里换图标就是换一个启用的 alias。原来叫 MainActivity，2.7.0 改名，好让「经典绿」入口沿用 .MainActivity 这个名字，
// 升级后桌面上原来的图标不会掉。
public class AppActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(CallLogPlugin.class);
        registerPlugin(AppearancePlugin.class);
        super.onCreate(savedInstanceState);
        // 不跟随手机系统的字体大小：系统字体调大时，网页里的字会整体放大，把单位名挤成竖排。
        // 字号改由 App 设置页的「字体大小」控制（style.css 里的 --fs）。
        getBridge().getWebView().getSettings().setTextZoom(100);
        // 深色时网页出来之前先铺深色底，打开时不闪白
        getBridge().getWebView().setBackgroundColor(AppearancePlugin.bgColor(AppearancePlugin.startDark(this)));

        // 返回键：先问网页（app.js 的 window.appBack）有没有打开的部门页、设置页、对话框要关，
        // 关掉一个就算处理了；网页说没有，才按系统原来的样子退出 App。
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                getBridge().getWebView().evaluateJavascript(
                    "(window.appBack && window.appBack()) === true",
                    value -> {
                        if (!"true".equals(value)) {
                            setEnabled(false);
                            getOnBackPressedDispatcher().onBackPressed();
                            setEnabled(true);
                        }
                    });
            }
        });
    }
}
