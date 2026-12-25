package com.shenaniwars.game;

import android.app.ActivityManager;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.pm.PackageInfo;
import android.os.Build;
import android.os.Debug;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.PowerManager;
import android.os.Process;
import android.webkit.WebView;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Heat, memory and WebView version for the debug readout (src/ui/debug-panel.js), which asks every 15 s. Adding up the
 * memory of the process takes Android a while, so all of it is done on a thread of low priority.
 */
@CapacitorPlugin(name = "Diagnostics")
public class DiagnosticsPlugin extends Plugin {
    private HandlerThread thread;
    private Handler worker;

    @Override
    public void load() {
        thread = new HandlerThread("diagnostics", Process.THREAD_PRIORITY_BACKGROUND);
        thread.start();
        worker = new Handler(thread.getLooper());
    }

    @Override
    protected void handleOnDestroy() {
        thread.quitSafely();
    }

    @PluginMethod
    public void read(PluginCall call) {
        worker.post(() -> {
            try {
                call.resolve(measure());
            } catch (RuntimeException e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }

    private JSObject measure() {
        Context c = getContext();
        JSObject r = new JSObject();
        PowerManager power = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        // (-1: this Android does not say)
        r.put("thermal", Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ? power.getCurrentThermalStatus() : -1);
        // (NaN when it is not supported, or was asked less than 10 s ago)
        float headroom = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R ? power.getThermalHeadroom(0) : Float.NaN;
        r.put("headroom", Float.isNaN(headroom) || Float.isInfinite(headroom) ? -1 : (double) headroom);

        ActivityManager.MemoryInfo ram = new ActivityManager.MemoryInfo();
        ((ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE)).getMemoryInfo(ram);
        r.put("availMb", ram.availMem >> 20);
        r.put("totalMb", ram.totalMem >> 20);
        r.put("low", ram.lowMemory);

        // (this process alone: the page itself lives in the WebView's sandboxed process, which an app may not look into)
        Debug.MemoryInfo own = new Debug.MemoryInfo();
        Debug.getMemoryInfo(own);
        r.put("appPssMb", own.getTotalPss() >> 10);

        PackageInfo view = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O ? WebView.getCurrentWebViewPackage() : null;
        r.put("webView", view == null ? "" : view.versionName);
        return r;
    }

    @PluginMethod
    public void copy(PluginCall call) {
        String text = call.getString("text", "");
        getActivity().runOnUiThread(() -> {
            try {
                ClipboardManager board = (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
                board.setPrimaryClip(ClipData.newPlainText("Shenaniwars debug", text));
                call.resolve();
            } catch (RuntimeException e) {
                call.reject(String.valueOf(e.getMessage()));
            }
        });
    }
}
