package com.shenaniwars.game;

import com.getcapacitor.BridgeActivity;

/** Debug APKs only: what the debug readout asks Android for. (src/release has the empty stand-in.) */
final class DebugTools {
    private DebugTools() {}

    /** Before BridgeActivity.onCreate. */
    static void register(BridgeActivity activity) {
        activity.registerPlugin(DiagnosticsPlugin.class);
    }
}
