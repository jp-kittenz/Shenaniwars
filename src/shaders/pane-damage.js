/**
 * Damage over a sensor-veil pane, in the pane's own coordinates (both the post chain's composite and the LOW tier's
 * glass use it). Each pane is one optic on the hull (vehicle-damage.ts OPTIC slots):
 *   fx 0 whole · 1 destroyed: black, a white glow in from the edge (NO SIGNAL is written over it) ·
 *   2 glass: cracks from an impact point, a spider web between them, shards catching the light ·
 *   3 stutter: dropped frames, torn lines, a rolling bar · 4 artifacts: blocks that lost their picture, bad lines ·
 *   5 a smashed panel: dead black columns and ink blots, pale bleed lines beside them.
 * Damage only ever darkens or pales the sight's own picture. It has no colours of its own: bright squares of every colour
 * (as it had until 2026-12-24) read as a broken graphics driver, not as a broken sight.
 * `st` 0..1 across the pane (t up), P = (severity 0..1, seed a, seed b, width / height). Returns colour and coverage
 * (mix over the picture).
 */
export const PANE_DAMAGE_GLSL = /* glsl */ `
// (a hash without sine: stable at medium float precision, which the LOW tier may compile at)
float pdh(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
vec4 paneDamage(vec2 st, float fx, vec4 P, float time) {
  float sev = P.x;
  if (fx < 0.5) return vec4(0.0);
  if (fx < 1.5) {
    // destroyed: black, a white glow in from the edge
    float e = min(min(st.x, 1.0 - st.x) * P.w, min(st.y, 1.0 - st.y));
    return vec4(vec3(exp(-e / 0.035) * 0.85 + exp(-e / 0.12) * 0.12), 1.0);
  }
  if (fx < 2.5) {
    // glass: cracks radiating from the impact, the web between them, each shard a little brighter or darker
    vec2 c = vec2(0.22 + 0.56 * P.y, 0.28 + 0.48 * P.z);
    vec2 q = (st - c) * vec2(P.w, 1.0);
    float r = length(q);
    float a = atan(q.y, q.x) / 6.2831853 + 0.5;
    float k = floor(a * 13.0);
    float hk = pdh(vec2(k, P.y * 31.0));
    float ca = (k + 0.5 + (hk - 0.5) * 0.6 + 0.18 * sin(r * 31.0 + k * 2.3)) / 13.0;
    float dA = abs(a - ca) * 6.2831853;
    float len = (0.3 + 0.9 * pdh(vec2(k, P.z * 17.0))) * (0.45 + 0.55 * sev);
    // (widths in pane heights, at least about two steps of the mask's 8-bit pane coordinates)
    float w = 0.009 + 0.012 * exp(-r * 6.0);
    float on = hk < 0.45 + 0.55 * sev ? 1.0 - smoothstep(len * 0.85, len, r) : 0.0;
    float d = r * dA;
    // the web: chords between neighbouring cracks, a little further out in each sector
    float dw = 1e3;
    for (int j = 0; j < 3; j++) {
      float fj = float(j);
      float rr = (0.06 + 0.08 * fj + 0.07 * fj * fj) * (0.8 + 0.4 * pdh(vec2(k, fj + P.y))) * (0.55 + 0.45 * sev);
      if (pdh(vec2(k * 3.1, fj + P.z)) < 0.6) dw = min(dw, abs(r * cos(dA) - rr));
    }
    float line = max(on * (1.0 - smoothstep(w * 0.4, w, d)), 1.0 - smoothstep(w * 0.4, w, dw));
    float halo = max(on * (1.0 - smoothstep(w, w * 3.5, d)), 1.0 - smoothstep(w, w * 3.5, dw));
    float hub = 1.0 - smoothstep(0.015, 0.04 + 0.03 * sev, r);
    line = max(line, hub);
    float shard = pdh(vec2(k, floor(r * 7.0 / (0.55 + 0.45 * sev)) + P.y)) - 0.5;
    vec3 rgb = shard > 0.0 ? vec3(1.0) : vec3(0.0);
    float cov = abs(shard) * 0.3 * sev * (1.0 - smoothstep(0.7, 1.1, r));
    // a dark refraction edge along each crack, the crack itself catching the light
    rgb = mix(rgb, vec3(0.0), halo * 0.8); cov = max(cov, halo * 0.35);
    return vec4(mix(rgb, vec3(0.92, 1.0, 0.95), line), max(cov, line * 0.9));
  }
  if (fx < 3.5) {
    // stutter: dropped frames, torn lines, a rolling bar
    float fr = floor(time * 12.0 + P.y * 9.0);
    float j = pdh(vec2(fr, P.y * 7.0));
    if (j < 0.22 * sev) return vec4(0.0, 0.0, 0.0, 1.0);
    if (pdh(vec2(floor(st.y * 18.0), fr + P.z)) < 0.16 * sev) return vec4(0.0, 0.0, 0.0, 0.85);
    float roll = fract(st.y + time * (0.35 + 0.5 * P.z));
    return vec4(0.0, 0.0, 0.0, smoothstep(0.9, 1.0, roll) * 0.65 * sev);
  }
  if (fx < 4.5) {
    // artifacts: blocks gone dark or half dark, bad scan lines (changing every few frames)
    vec2 b = floor(st * vec2(20.0 * P.w, 20.0));
    float fr = floor(time * 5.0 + P.y * 3.0);
    float hb = pdh(b + vec2(fr * 1.37, P.z * 11.0));
    if (hb < 0.05 * sev) return vec4(0.0, 0.0, 0.0, 0.8);
    if (hb < 0.15 * sev) return vec4(0.0, 0.0, 0.0, 0.2 + 0.25 * pdh(b + 3.0));
    if (pdh(vec2(floor(st.y * 90.0), fr)) < 0.035 * sev) return vec4(0.0, 0.0, 0.0, 0.6);
    return vec4(0.0);
  }
  // a smashed panel: dead columns and ink blots, bright bleed lines beside the columns
  float dark = 0.0;
  vec3 bleed = vec3(0.0); float bl = 0.0;
  for (int i = 0; i < 6; i++) {
    float fi = float(i);
    if (pdh(vec2(fi, P.y * 5.0)) > 0.3 + 0.7 * sev) continue;
    float cx = pdh(vec2(fi * 1.7, P.z * 9.0));
    float cw = (0.004 + 0.05 * pow(pdh(vec2(fi, P.y + 4.1)), 2.0)) * (0.4 + 0.6 * sev);
    float top = pdh(vec2(fi, P.z + 9.2)) < 0.6 ? 1.1 : 0.3 + 0.6 * pdh(vec2(fi, 7.7 + P.y));
    if (st.y > top) continue;
    if (abs(st.x - cx) < cw) dark = 1.0;
    if (abs(st.x - (cx + cw + 0.004)) < 0.0018) { bl = 1.0; bleed = vec3(0.72, 0.8, 0.75); }
  }
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    if (pdh(vec2(fi + 11.0, P.z)) > 0.25 + 0.75 * sev) continue;
    vec2 c = vec2(pdh(vec2(fi, P.y + 2.0)), pdh(vec2(fi, P.z + 5.0)));
    vec2 q = (st - c) * vec2(P.w, 1.0);
    float an = atan(q.y, q.x);
    float rr = (0.04 + 0.12 * pdh(vec2(fi, 3.3 + P.y))) * (0.5 + 0.5 * sev) * (1.0 + 0.25 * sin(an * 5.0 + fi * 2.0) + 0.12 * sin(an * 13.0 + fi));
    float d = length(q);
    dark = max(dark, max(1.0 - smoothstep(rr * 0.92, rr, d), (1.0 - smoothstep(rr, rr * 1.7, d)) * 0.55));
  }
  if (bl > 0.0 && dark < 0.5) return vec4(bleed, 0.45);
  return vec4(0.0, 0.0, 0.0, dark);
}
`;

/** Effects that resample the picture itself (post chain only): stutter jumps and tears, artifacts' macroblocks. */
export const PANE_RESAMPLE_GLSL = /* glsl */ `
vec2 paneResample(vec2 uv, float fx, vec4 P, float time, vec2 texel) {
  float sev = P.x;
  if (fx > 2.5 && fx < 3.5) {
    float fr = floor(time * 12.0 + P.y * 9.0);
    float j = pdh(vec2(fr, P.y * 3.0));
    if (j < 0.5 * sev) uv.y += (pdh(vec2(fr, 2.7)) - 0.5) * 0.1 * sev;
    if (j < 0.35 * sev) uv.x += (pdh(vec2(floor(uv.y * 30.0), fr)) - 0.5) * 0.06 * sev;
  } else if (fx > 3.5 && fx < 4.5) {
    vec2 bs = texel * 18.0;
    vec2 blk = floor(uv / bs);
    float fr = floor(time * 5.0 + P.z * 5.0);
    float hb = pdh(blk + vec2(fr * 1.7, P.y * 13.0));
    if (hb < 0.3 * sev) uv = (blk + 0.5) * bs;
    else if (hb < 0.42 * sev) uv = (blk + 0.5 + vec2(pdh(blk + fr) - 0.5, pdh(blk.yx + fr) - 0.5) * 8.0) * bs;
  }
  return uv;
}
`;

/** Pane effect codes (the mask's red channel carries mode + 4·fx + 24·pane). */
export const PaneFx = { NONE: 0, DEAD: 1, GLASS: 2, STUTTER: 3, ARTIFACTS: 4, COLUMNS: 5 };
