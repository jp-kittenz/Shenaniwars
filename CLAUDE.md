# Shenaniwars

## Platform & Hardware Target (apply to all future decisions)

- **Shipping target:** An **Android APK wrapping Android System WebView**, NOT desktop Chrome, Firefox/Safari, or random browser tabs. Desktop Chromium is ONLY a local dev/parity harness, never performance truth.
- **High-end phone APK:** sustained 60 FPS on `high mobile` (already holding steady with a lot of drops, 20-45 fps for a few seconds before jumping back).
- **Low-end baseline APK (main wall):** **Snapdragon 685**: 4x Cortex-A73 @ 2.8 GHz + 4x Cortex-A53 @ 1.9 GHz, **Adreno 610** (1260 MHz, 128 shaders, ~322.6 GFLOPS), LPDDR4X-2133 (2x16-bit), `medium mobile`, `1600x720`, targeting **30 FPS (33.3 ms)**.
- **Android WebView rules:**
  1. **No separate GPU process:** GPU rendering runs inside the app process tied to Android's HWUI pipeline, while JS/WASM run in one sandboxed renderer process (`com.google.android.webview:sandboxed_process*`). Count *both* processes when evaluating RAM (e.g., extra memory raises Android LMK kill risk).
  2. **Real feature baseline:** Wasm SIMD has been in Android WebView since v91 (current stable is v157), so do NOT dismiss SIMD over old browser-compat fears unless the user's test phone's actual WebView version forces it. Judge it strictly on real speed gain vs. parity/debug cost. Conversely, **Android WebView has NO `SharedArrayBuffer`**, so never propose COOP/COEP-gated shared-memory Workers for this APK.
  3. **No desktop-to-phone handwaving:** Desktop `0.1 ms` post submission doesn't prove Adreno 610 isn't fillrate/bandwidth-bound, and desktop multipliers (like "~9-10 ms on the phone") miss Cortex-A73 caches, LPDDR4X bandwidth, and sustained thermal throttling. Label desktop arithmetic explicitly as *desktop hypothesis*, not phone-measured fact.
  4. **Native wrapper levers are in scope when relevant:** We control the APK shell (`WebView.setWebContentsDebuggingEnabled(true)` for USB `chrome://inspect` traces, `adb shell dumpsys meminfo`, actual WebView version check, `PowerManager` thermal APIs, local bundled assets / Ogg Opus streaming).
  5. **Skip browser ceremony:** No Safari/Firefox/legacy-WebView fallbacks unless the user asks for a web or iOS build later, and don't chase desktop-only micro-wins.
