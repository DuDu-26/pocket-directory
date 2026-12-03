package com.contacts.zhonghe;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.CallLog;
import android.view.View;
import android.view.inputmethod.InputMethodManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

@CapacitorPlugin(
    name = "CallLog",
    permissions = {
        @Permission(
            alias = "calllog",
            strings = { Manifest.permission.READ_CALL_LOG, Manifest.permission.CALL_PHONE }
        )
    }
)
public class CallLogPlugin extends Plugin {

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        // 通知网页 App 回到了前台，用来刷新通话记录
        notifyListeners("appResume", new JSObject());
    }

    @PluginMethod
    public void getCallLog(PluginCall call) {
        if (getPermissionState("calllog") != com.getcapacitor.PermissionState.GRANTED) {
            requestPermissionForAlias("calllog", call, "handlePermission");
            return;
        }
        fetchCallLog(call);
    }

    @PermissionCallback
    private void handlePermission(PluginCall call) {
        if (getPermissionState("calllog") == com.getcapacitor.PermissionState.GRANTED) {
            fetchCallLog(call);
        } else {
            call.reject("Permission denied");
        }
    }

    @PluginMethod
    public void directCall(PluginCall call) {
        String number = call.getString("number", "");
        if (number.isEmpty()) { call.reject("Missing number"); return; }
        try {
            Intent intent = new Intent(Intent.ACTION_CALL);
            intent.setData(Uri.parse("tel:" + number));
            getActivity().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void showKeyboard(PluginCall call) {
        try {
            View view = getActivity().getCurrentFocus();
            if (view == null) {
                view = getBridge().getWebView();
            }
            InputMethodManager imm = (InputMethodManager) getActivity().getSystemService(Context.INPUT_METHOD_SERVICE);
            if (imm != null && view != null) {
                view.requestFocus();
                imm.showSoftInput(view, InputMethodManager.SHOW_IMPLICIT);
            }
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            JSObject ret = new JSObject();
            ret.put("ok", false);
            call.resolve(ret);
        }
    }

    private void fetchCallLog(PluginCall call) {
        try {
            int limit = call.getInt("limit", 200);
            // since：只要这个时间（毫秒）之后的记录，统计页用它每次只取新增的通话
            long since = call.getData().optLong("since", 0L);
            String selection = since > 0 ? CallLog.Calls.DATE + " > ?" : null;
            String[] args = since > 0 ? new String[] { String.valueOf(since) } : null;
            JSArray result = new JSArray();
            String[] projection = {
                CallLog.Calls.NUMBER, CallLog.Calls.CACHED_NAME,
                CallLog.Calls.TYPE, CallLog.Calls.DATE, CallLog.Calls.DURATION
            };
            Cursor cursor = getContext().getContentResolver().query(
                CallLog.Calls.CONTENT_URI, projection, selection, args, CallLog.Calls.DATE + " DESC"
            );
            if (cursor != null) {
                int count = 0;
                while (cursor.moveToNext() && count < limit) {
                    JSObject entry = new JSObject();
                    entry.put("number", cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.NUMBER)));
                    entry.put("name", cursor.getString(cursor.getColumnIndexOrThrow(CallLog.Calls.CACHED_NAME)));
                    entry.put("type", cursor.getInt(cursor.getColumnIndexOrThrow(CallLog.Calls.TYPE)));
                    entry.put("date", cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls.DATE)));
                    entry.put("duration", cursor.getLong(cursor.getColumnIndexOrThrow(CallLog.Calls.DURATION)));
                    result.put(entry);
                    count++;
                }
                cursor.close();
            }
            JSObject ret = new JSObject();
            ret.put("calls", result);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed: " + e.getMessage());
        }
    }

    @PluginMethod
    public void openNewContact(PluginCall call) {
        String name = call.getString("name", "");
        String phone = call.getString("phone", "");
        try {
            Intent intent = new Intent(Intent.ACTION_INSERT);
            intent.setType("vnd.android.cursor.dir/contact");
            if (!name.isEmpty()) intent.putExtra("name", name);
            if (!phone.isEmpty()) intent.putExtra("phone", phone);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getActivity().startActivity(intent);
            JSObject ret = new JSObject();
            ret.put("ok", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("Failed: " + e.getMessage());
        }
    }
}