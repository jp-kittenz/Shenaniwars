package com.shenaniwars.game;

import android.os.Bundle;
import android.view.Display;
import android.view.View;
import android.view.WindowManager;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

/** Shenaniwars: the web game in a full-screen landscape WebView (Capacitor). */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        DebugTools.register(this);
        super.onCreate(savedInstanceState);
        // Keep the screen on during a match; draw edge to edge (the game reads the safe-area insets).
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        hideSystemBars();
        preferSixtyHertz();
    }

    /**
     * The game draws at most 60 frames a second (game.js caps it). On a 90-144 Hz screen the panel, the compositor
     * and the page's frame callbacks still ran at the full rate, waking the device twice or more per game frame for
     * nothing: the display is asked for its 60 Hz mode at the same resolution instead (the picture is the same,
     * the frames now land on every refresh, and the phone does less work and runs cooler).
     */
    private void preferSixtyHertz() {
        Display d = getWindowManager().getDefaultDisplay();
        if (d == null) return;
        WindowManager.LayoutParams lp = getWindow().getAttributes();
        Display.Mode cur = d.getMode(), best = null;
        for (Display.Mode m : d.getSupportedModes()) {
            if (m.getPhysicalWidth() != cur.getPhysicalWidth() || m.getPhysicalHeight() != cur.getPhysicalHeight()) continue;
            float hz = m.getRefreshRate();
            if (hz < 59f) continue;
            if (best == null || Math.abs(hz - 60f) < Math.abs(best.getRefreshRate() - 60f)) best = m;
        }
        if (best == null || best.getRefreshRate() > 61f) return;
        lp.preferredDisplayModeId = best.getModeId();
        lp.preferredRefreshRate = best.getRefreshRate();
        getWindow().setAttributes(lp);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideSystemBars();
    }

    /** Immersive mode: status and navigation bars hidden, swipe from the edge to show them briefly. */
    private void hideSystemBars() {
        View decor = getWindow().getDecorView();
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), decor);
        c.hide(WindowInsetsCompat.Type.systemBars());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
    }
}
