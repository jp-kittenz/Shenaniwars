/** GLSL for the mobile post-processing chain (fullscreen-triangle passes). */
import { PANE_DAMAGE_GLSL, PANE_RESAMPLE_GLSL } from './pane-damage.js';

export const FULLSCREEN_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Bright-pass + 4-tap downsample (scene -> half res). */
export const BRIGHT_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tFx;
uniform vec2 texel;
uniform float threshold;
varying vec2 vUv;
// The scene with the half-resolution smoke layer over it (premultiplied): smoke dims what glows behind it.
vec3 sc(vec2 uv) {
  vec4 f = texture2D(tFx, uv);
  return texture2D(tScene, uv).rgb * (1.0 - f.a) + f.rgb;
}
void main() {
  vec3 c = sc(vUv + texel * vec2(-1.0, -1.0))
         + sc(vUv + texel * vec2( 1.0, -1.0))
         + sc(vUv + texel * vec2(-1.0,  1.0))
         + sc(vUv + texel * vec2( 1.0,  1.0));
  c *= 0.25;
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // Preserve saturated lamp colours without blooming ordinary white paint.
  float peak = max(max(c.r,c.g),c.b);
  float w = smoothstep(threshold * .82, threshold * 1.85, mix(luma, peak, .52));
  gl_FragColor = vec4(min(c * w, vec3(8.0)), 1.0);
}`;

/** Separable 9-tap gaussian using 5 bilinear fetches. */
export const BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tInput;
uniform vec2 dir;
varying vec2 vUv;
void main() {
  vec3 c = texture2D(tInput, vUv).rgb * 0.2270270270;
  c += texture2D(tInput, vUv + dir * 1.3846153846).rgb * 0.3162162162;
  c += texture2D(tInput, vUv - dir * 1.3846153846).rgb * 0.3162162162;
  c += texture2D(tInput, vUv + dir * 3.2307692308).rgb * 0.0702702703;
  c += texture2D(tInput, vUv - dir * 3.2307692308).rgb * 0.0702702703;
  gl_FragColor = vec4(c, 1.0);
}`;

/**
 * Light shafts (quarter resolution): from each pixel a march toward the sun / moon on screen, gathering the open sky
 * around the disc (its depth is the far plane) weighted by its brightness — what scenery and clouds block leaves a
 * shadow in the shafts. Interleaved-gradient jitter per pixel and frame hides the step pattern.
 */
export const RAYS_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tDepth;
uniform sampler2D tScene;
uniform vec2 uSun;
uniform float uAspect;
uniform float uFrame;
varying vec2 vUv;
float src(vec2 uv) {
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return 0.0;
  float sky = step(0.99999, texture2D(tDepth, uv).x);
  vec2 d = (uv - uSun) * vec2(uAspect, 1.0);
  float glow = exp(-dot(d, d) * 14.0);
  float l = dot(texture2D(tScene, uv).rgb, vec3(0.2126, 0.7152, 0.0722));
  return sky * glow * min(l * 1.35, 3.5);
}
void main() {
  vec2 delta = (uSun - vUv) * (0.92 / 28.0);
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy + uFrame * 5.588238, vec2(0.06711056, 0.00583715))));
  vec2 uv = vUv + delta * j;
  float sum = 0.0, w = 1.0;
  for (int i = 0; i < 28; i++) { sum += src(uv) * w; w *= 0.96; uv += delta; }
  gl_FragColor = vec4(vec3(sum * (1.0 / 28.0)), 1.0);
}`;

/**
 * Composite: crease-style SSAO from the depth buffer, the half-resolution smoke layer, bloom add, ACES tone
 * map, stylised split-tone colour grade, vignette, damage flash, sRGB encode.
 * SSAO is compiled out entirely unless USE_SSAO is defined.
 */
export const COMPOSITE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tDepth;
uniform sampler2D tFx;
uniform vec2 texel;
uniform float near;
uniform float far;
uniform float bloomStrength;
uniform float aoStrength;
uniform vec2 uRange;
uniform float damage;
// Organic Anatomy System: x the heart's closing vignette, y dazed (blur), z adrenaline (afterimage), w pain; uLens:
// blood on the goggles / helmet camera (amount, age s, seed).
uniform vec4 uTrauma;
uniform vec3 uLens;
uniform float exposure;
// Diegetic sensors: the veil mask (r mode/3, g pixels inside the pane edge / 10, b damage, a outer glow), on/off; M2-4 infantry optics:
// uOptic = (kind 0 none / 1 goggles / 2 helmet cam, tube circles 1|2|4, thermal 0 NVG / 1 WHOT / 2 BHOT, COTI edge),
// uAspect = width / height, uTime seconds. Scene alpha carries heat (soldiers 0.3, vehicles 0.55, props 0.92).
uniform sampler2D tMask;
uniform float uVeil;
uniform vec4 uOptic;
uniform float uAspect;
uniform float uTime;
// FPV video link: x static 0..1, y no image 0..1, z analog feed (its always-on look) 0..1.
uniform vec3 uLink;
// Light shafts (quarter-res rays, the sun / moon colour), the wide bloom level, camera motion blur (previous frame's
// clip from this one's: uReproj; uMotion shutter, 0 off), night (scotopic vision, grain) and the sun's lens ghosts.
uniform sampler2D tRays;
uniform vec3 uRayColor;
uniform sampler2D tBloom2;
uniform mat4 uReproj;
uniform float uMotion;
uniform float uNight;
uniform vec3 uFlare;
// Veil panes' optics: (severity, seed a, seed b, width / height) per pane (the mask's red carries mode + 4·fx + 24·pane).
uniform vec4 uPane[6];
uniform float uPaneVis[6];
varying vec2 vUv;

float h21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
${PANE_DAMAGE_GLSL}
${PANE_RESAMPLE_GLSL}
// Image-intensifier look: the scene's display brightness amplified by the tube (night vision brightens, it never
// darkens the day), automatic brightness control rolling the highlights off, phosphor green, scintillation.
vec3 nvgGrade(vec3 c, vec2 uv) {
  float l = pow(max(dot(c, vec3(0.299, 0.587, 0.114)), 0.0), 1.0 / 2.2);
  l = l * 2.2 + 0.08;
  l = l / (1.0 + l * 0.32);
  l += (h21(uv * vec2(1733.0, 947.0) + fract(uTime * 7.3)) - 0.5) * 0.09;
  l = clamp(l, 0.0, 1.0);
  return vec3(0.42, 1.0, 0.5) * l + vec3(0.03, 0.07, 0.035);
}
// Thermal from the heat in the scene alpha; the sky (far depth) is cold, the ground a little warm. Fire, explosions,
// muzzle flashes and tracers glow far above the sunlit world (the bright pass, tBloom) and the flame sprites in the
// half-resolution layer are emissive (brighter than their own coverage): both read as the hottest things in view.
// (Smoke is near transparent to long-wave infrared: it is left out.)
float heatAt(vec2 uv) {
  float a = texture2D(tScene, uv).a, sky = texture2D(tDepth, uv).x >= 0.99999 ? 1.0 : 0.0;
  return clamp((1.0 - a) * 1.35 + (1.0 - sky) * 0.1, 0.0, 1.0);
}
float fireHeat(vec2 uv) {
  vec3 b = texture2D(tBloom, uv).rgb;
  vec4 f = texture2D(tFx, uv);
  float fl = dot(f.rgb, vec3(0.299, 0.587, 0.114));
  float flame = max(0.0, fl - f.a * 0.62) * 2.2 + max(0.0, f.r - f.b - 0.05) * 1.4;
  return clamp(dot(b, vec3(0.3, 0.5, 0.2)) * 1.6 + flame, 0.0, 1.0);
}
vec3 thermalGrade(vec3 c, vec2 uv, float bhot) {
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  float sky = texture2D(tDepth, uv).x >= 0.99999 ? 1.0 : 0.0;
  // Hot bodies and engines bright, sun-warmed ground in the mid greys, the sky cold, fire white hot.
  float t = clamp(heatAt(uv) + (1.0 - sky) * (0.1 + l * 0.45), 0.0, 1.0);
  t = max(t, fireHeat(uv));
  t += (h21(uv * vec2(911.0, 577.0) + fract(uTime * 3.1)) - 0.5) * 0.05;
  if (bhot > 0.5) t = 1.0 - t;
  return vec3(clamp(t, 0.0, 1.0));
}

float linDepth(vec2 uv) {
  float ndc = texture2D(tDepth, uv).x * 2.0 - 1.0;
  return 2.0 * near * far / (far + near - ndc * (far - near));
}

// The smoke layer has half the picture's resolution. Simply stretched, its edge where smoke passes behind something ran a
// pixel or two into that thing and stopped short of it outside: an outline round everything in front of smoke. Where the
// four texels round a pixel lie at different depths, those at the pixel's own depth count.
vec4 smokeAt(vec2 uv) {
  vec4 plain = texture2D(tFx, uv);
  if (plain.a + plain.r + plain.g + plain.b < 0.004) return plain;
  vec2 size = vec2(textureSize(tFx, 0)), inv = 1.0 / size, p = uv * size - 0.5, i = floor(p), f = p - i;
  vec2 lo = clamp(i, vec2(0.0), size - 1.0), hi = clamp(i + 1.0, vec2(0.0), size - 1.0);
  vec4 d = vec4(linDepth((lo + 0.5) * inv), linDepth((vec2(hi.x, lo.y) + 0.5) * inv), linDepth((vec2(lo.x, hi.y) + 0.5) * inv), linDepth((hi + 0.5) * inv));
  float here = linDepth(uv);
  vec4 off = abs(d - here) / here;
  if (max(max(off.x, off.y), max(off.z, off.w)) < 0.04) return plain;
  vec4 w = vec4((1.0 - f.x) * (1.0 - f.y), f.x * (1.0 - f.y), (1.0 - f.x) * f.y, f.x * f.y) + 0.03;
  w /= 0.0004 + off * off;
  return (texelFetch(tFx, ivec2(lo), 0) * w.x + texelFetch(tFx, ivec2(hi.x, lo.y), 0) * w.y + texelFetch(tFx, ivec2(lo.x, hi.y), 0) * w.z
    + texelFetch(tFx, ivec2(hi), 0) * w.w) / (w.x + w.y + w.z + w.w);
}

vec3 aces(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
  // FPV video breaking up: lines torn sideways in bands
  vec2 suv = vUv;
  if (uLink.z > 0.001) {
    // analog feed: every line wobbles a hair, now and then a band tears even on a clean link
    float tk = fract(floor(uTime * 30.0) * 0.6180339) * 89.0;
    suv.x += (h21(vec2(floor(vUv.y * 180.0), tk)) - 0.5) * 0.0028 * uLink.z;
    float tear = step(0.965, h21(vec2(floor(vUv.y * 14.0), floor(uTime * 6.0))));
    suv.x += (h21(vec2(floor(vUv.y * 120.0), tk + 7.0)) - 0.5) * 0.03 * tear * uLink.z;
  }
  if (uLink.x > 0.001) {
    float bandOn = step(1.0 - uLink.x * 0.6, h21(vec2(floor(vUv.y * 22.0), floor(uTime * 9.0))));
    suv.x += (h21(vec2(floor(vUv.y * 240.0), floor(uTime * 40.0))) - 0.5) * 0.05 * uLink.x * bandOn;
  }
  // Veil: which pane this pixel is in, its optic's damage; a stuttering / corrupt optic resamples its picture.
  vec4 vm = vec4(0.0), vp = vec4(0.0);
  float vMode = 0.0, vFx = 0.0, vVis = 1.0;
  if (uVeil > 0.5) {
    vm = texture2D(tMask, vUv);
    if (vm.g > 0.0) {
      float code = floor(vm.r * 255.0 + 0.5);
      float vIdx = floor(code / 24.0);
      code -= vIdx * 24.0;
      vFx = floor(code / 4.0); vMode = code - vFx * 4.0;
      for (int i = 0; i < 6; i++) if (float(i) == vIdx) { vp = uPane[i]; vVis = uPaneVis[i]; }
      if (vFx > 2.5 && vVis > 0.5) suv = paneResample(suv, vFx, vp, uTime, texel);
    }
  }
  vec3 col = texture2D(tScene, suv).rgb;
  // camera motion blur: the pixel's world point reprojected into the last frame gives its screen motion; the picture
  // is averaged along it (the first-person gun and arms, drawn in front of everything, are left sharp)
  if (uMotion > 0.0) {
    float dz = texture2D(tDepth, suv).x;
    if (dz > 0.1) {
      vec4 pp = uReproj * vec4(suv * 2.0 - 1.0, dz * 2.0 - 1.0, 1.0);
      vec2 mv = (suv - (pp.xy / pp.w * 0.5 + 0.5)) * uMotion;
      float ml = length(mv);
      if (ml * 2.0 > texel.x + texel.y) {
        mv *= min(1.0, 0.035 / ml);
        vec3 acc = col; float wn = 1.0;
        for (int i = 0; i < 6; i++) {
          vec2 u = suv + mv * ((float(i) + 0.5) / 6.0 - 0.5);
          float ok = step(0.1, texture2D(tDepth, u).x);
          acc += texture2D(tScene, u).rgb * ok; wn += ok;
        }
        col = acc / wn;
      }
    }
  }
  // dazed (a helmet hit, a blast): the picture swims and blurs for a moment
  if (uTrauma.y > 0.001) {
    float r = 0.007 * uTrauma.y;
    vec3 b = col;
    for (int k = 0; k < 6; k++) { float a = float(k) * 1.0472 + uTime * 3.0; b += texture2D(tScene, suv + vec2(cos(a), sin(a)) * r * vec2(1.0, uAspect)).rgb; }
    col = mix(col, b / 7.0, clamp(uTrauma.y * 1.4, 0.0, 1.0));
  }
  // adrenaline: afterimages trailing the picture
  if (uTrauma.z > 0.001) {
    vec2 go = vec2(sin(uTime * 2.3), cos(uTime * 1.7)) * 0.011 * uTrauma.z;
    vec3 gh = texture2D(tScene, suv + go).rgb + texture2D(tScene, suv - go * 1.7).rgb;
    col = mix(col, max(col, gh * 0.5), 0.5 * uTrauma.z);
  }

#ifdef USE_SSAO
  float d0 = linDepth(vUv);
  if (d0 > 1.4 && d0 < 90.0) { // skip the first-person view-model
    // Opposing sample pairs: a flat surface averages to its own depth, so only
    // concave creases (contact points, wall bases, under vehicles) darken.
    float ang = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2831853;
    vec2 rot = vec2(cos(ang), sin(ang));
    float aspect = texel.y / texel.x;
    float radius = clamp(0.3 / d0, 0.002, 0.022);
    float bias = 0.03 + d0 * 0.004;
    float occ = 0.0;
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      float a = fi * 0.7853982;
      vec2 dir = vec2(cos(a) * rot.x - sin(a) * rot.y, cos(a) * rot.y + sin(a) * rot.x);
      vec2 off = dir * radius * (0.45 + 0.18 * fi) * vec2(1.0, aspect);
      float crease = d0 - 0.5 * (linDepth(vUv + off) + linDepth(vUv - off));
      occ += smoothstep(bias, bias * 5.0, crease) * (1.0 - smoothstep(0.35, 0.9, crease));
    }
    col *= 1.0 - aoStrength * occ * 0.25 * (1.0 - smoothstep(60.0, 90.0, d0));
  }
#endif

  // Half-resolution smoke over the scene (premultiplied), after ambient occlusion so smoke is never darkened by it.
  vec4 fx = smokeAt(vUv);
  col = col * (1.0 - fx.a) + fx.rgb;

  vec3 bl = texture2D(tBloom, vUv).rgb + texture2D(tBloom2, vUv).rgb * 0.9;
  col += bl * bloomStrength;
  float shafts = texture2D(tRays, vUv).r;
  col += shafts * uRayColor * (1.0 - fx.a);
  // sun in view: faint lens ghosts of the bright pass, mirrored through the centre (a real lens's internal flare)
  if (uFlare.z > 0.0) {
    vec2 gv = 0.5 - vUv;
    vec3 gh = texture2D(tBloom2, vUv + gv * 0.7).rgb * vec3(0.9, 0.7, 0.4) + texture2D(tBloom2, vUv + gv * 1.45).rgb * vec3(0.35, 0.6, 1.0)
      + texture2D(tBloom, vUv + gv * 2.3).rgb * vec3(0.6, 1.0, 0.6) * 0.5;
    col += gh * uFlare.z * smoothstep(.25, 1.1, texture2D(tRays, uFlare.xy).r);
  }
  // night: the eye's rods take over in the dark — colour drains to a cold blue-grey, lamps and fires keep theirs
  if (uNight > 0.0) {
    float L = dot(col, vec3(0.2126, 0.7152, 0.0722)) * exposure;
    float rod = uNight * (1.0 - smoothstep(0.02, 0.4, L));
    col = mix(col, vec3(dot(col, vec3(0.1, 0.45, 0.45))) * vec3(0.66, 0.8, 1.05), rod * 0.62);
  }
  col = aces(col * exposure);

  // Neutral midtones with slight sky bounce in shade and warm sunlit highlights.
  float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(vec3(luma), col, 0.96);
  col *= mix(vec3(0.97, 1.0, 1.045), vec3(1.028, 1.008, 0.98), smoothstep(0.0, 0.8, luma));
  col = mix(col, col * col * (3.0 - 2.0 * col), mix(.14,.06,uNight));

  // --- Diegetic sensor veil (AR panes): inside, the optic's picture (1 plain, 2 thermal, 3 night vision) with a
  // hard 2 px frame and a soft inner glow; just outside the panes, a subtle outer glow. Damage tears the picture.
  if (uVeil > 0.5) {
    vec4 m = vm;
    vec3 ar = vec3(0.42, 1.0, 0.62);
    if (m.g > 0.0) {
      float mode = vMode;
      vec3 g = mode >= 2.5 ? nvgGrade(col, vUv) : mode >= 1.5 ? thermalGrade(col, vUv, 0.0)
        : pow(max(col, vec3(0.0)), vec3(1.0 / 2.2)) * vec3(0.9, 1.04, 0.94) + vec3(0.0, 0.03, 0.015);
      // the optic's own damage over its picture (a destroyed one is black with a white edge: NO SIGNAL)
      vec4 ov = paneDamage(m.ba, vFx, vp, uTime);
      g = mix(g, ov.rgb, ov.a);
      vec3 fr = vFx > 0.5 && vFx < 1.5 ? vec3(1.0) : ar;
      float px = m.g * 10.0;
      float edge = 1.0 - smoothstep(1.4, 2.4, px);
      g += fr * exp(-px / 3.0) * 0.22;
      // (graded in display space: back to linear before the final encode)
      // (a pane seen from behind fades out)
      col = mix(col, pow(clamp(mix(g, fr * 1.08, edge), 0.0, 1.0), vec3(2.2)), vVis);
    } else if (m.a > 0.0) {
      col += vec3(0.12, 0.55, 0.22) * m.a * 0.32;
    }
  }
  // --- M2-4 infantry optics: 1 / 2 / 4-tube goggle masks (black outside the tubes), COTI thermal edge outlines;
  // the helmet camera is full-frame.
  if (uOptic.x > 0.5) {
    vec3 g = uOptic.z > 0.5 ? thermalGrade(col, vUv, uOptic.z > 1.5 ? 1.0 : 0.0) : nvgGrade(col, vUv);
    if (uOptic.w > 0.5) {
      // COTI / fusion goggles: the intensified and the thermal pictures in one. The whole thermal image is blended
      // into the phosphor (cold sky and shade go dark, sun-warmed ground lifts), anything warm glows through it
      // amber-white however dark or hidden in foliage, and the outlines of hot things are traced.
      float th = thermalGrade(col, vUv, 0.0).r;
      vec3 fz = mix(g, vec3(0.62, 0.86, 0.7) * th + vec3(0.02, 0.04, 0.03), 0.42);
      float hot = smoothstep(0.4, 0.85, th);
      fz = mix(fz, vec3(1.0, 0.78, 0.42) * (0.55 + 0.5 * th), hot * 0.7);
      float e = abs(heatAt(vUv + texel * vec2(1.5, 0.0)) - heatAt(vUv - texel * vec2(1.5, 0.0))) + abs(heatAt(vUv + texel * vec2(0.0, 1.5)) - heatAt(vUv - texel * vec2(0.0, 1.5)));
      g = mix(fz, vec3(1.0, 0.95, 0.8), smoothstep(0.14, 0.34, e) * 0.6);
    }
    float inside = 1.0;
    if (uOptic.x > 2.5) {
      // (a drone's camera: full frame, nothing over it)
    } else if (uOptic.x < 1.5) {
      vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
      float n = uOptic.y, d;
      if (n < 1.5) d = length(p) - 0.42;
      else if (n < 2.5) d = min(length(p - vec2(-0.2, 0.0)), length(p - vec2(0.2, 0.0))) - 0.38;
      else d = min(min(length(p - vec2(-0.17, 0.0)), length(p - vec2(0.17, 0.0))), min(length(p - vec2(-0.55, 0.02)), length(p - vec2(0.55, 0.02)))) - 0.34;
      inside = 1.0 - smoothstep(-0.01, 0.01, d);
    } else {
      // Helmet camera: a canted, slightly fish-eyed full frame with a recording tally.
      vec2 p = vUv - vec2(0.94, 0.92);
      g = mix(g, vec3(1.0, 0.1, 0.1), (1.0 - smoothstep(0.008, 0.012, length(p * vec2(uAspect, 1.0)))) * step(0.5, fract(uTime)));
    }
    col = pow(g, vec3(2.2)) * inside;
  }

  // FPV analog feed, always: coarse colour grain, scan lines, a flicker, washed colour (the reference recordings)
  if (uLink.z > 0.001) {
    vec2 gp = floor(gl_FragCoord.xy * 0.5);
    float tk = fract(floor(uTime * 30.0) * 0.6180339) * 89.0;
    vec3 gn = vec3(h21(gp + tk * vec2(13.1, 7.7)), h21(gp.yx + tk * vec2(3.3, 17.9)), h21(gp + vec2(41.0, 9.0) + tk * vec2(5.9, 11.3))) - 0.5;
    float lum = dot(col, vec3(0.3, 0.55, 0.15));
    col += (gn * 0.2 + (gn.x + gn.y + gn.z) * 0.07) * uLink.z * (0.5 + lum);
    col *= 1.0 - 0.1 * uLink.z * step(0.5, fract(gl_FragCoord.y * 0.25));
    col *= 1.0 + (h21(vec2(tk, 3.0)) - 0.5) * 0.08 * uLink.z;
    col = mix(col, vec3(lum), 0.2 * uLink.z);
    col = max(col, vec3(0.0));
  }
  // FPV analog link: snow, rolling bars and chroma noise rising with the distance; gone, a grey wash
  if (uLink.x > 0.001 || uLink.y > 0.001) {
    float n = h21(floor(gl_FragCoord.xy * 0.5) + fract(uTime * 61.0) * vec2(97.0, 41.0));
    float roll = 0.75 + 0.25 * sin(vUv.y * 9.0 - uTime * 7.0);
    vec3 snow = vec3(n) * vec3(0.95 + 0.1 * h21(gl_FragCoord.yx + uTime), 1.0, 0.95 + 0.1 * h21(gl_FragCoord.xy * 1.7 - uTime));
    col = mix(col, snow * snow * 0.8 + col * 0.25, clamp(uLink.x * 0.62 * roll, 0.0, 0.85));
    float grey = dot(col, vec3(0.3, 0.5, 0.2));
    col = mix(col, vec3(0.26 + grey * 0.25 + (n - 0.5) * 0.05), uLink.y * 0.88);
  }
  vec2 q = vUv - 0.5;
  float vig = dot(q, q);
  col *= 1.0 - vig * 0.55;
  col = mix(col, vec3(0.75, 0.05, 0.03), clamp(damage * vig * 2.6, 0.0, 0.8));
  // the heart: a dark red vignette closing in fast
  if (uTrauma.x > 0.001) {
    float rr = length(q * vec2(uAspect, 1.0)) * 1.3, edge = mix(1.25, -0.05, uTrauma.x);
    float m = smoothstep(edge - 0.35, edge + 0.05, rr + 0.03 * sin(uTime * 7.5));
    col = mix(col, vec3(0.08, 0.0, 0.0), clamp(m, 0.0, 1.0));
  }
  // pain: the edges grey out
  if (uTrauma.w > 0.001) col = mix(col, vec3(dot(col, vec3(0.3, 0.5, 0.2))), clamp(uTrauma.w * vig * 3.0, 0.0, 0.7));
  // blood on the lens (goggles / helmet camera): splats that run down
  if (uLens.x > 0.001) {
    vec2 p = vec2(vUv.x * uAspect, vUv.y);
    float m = 0.0;
    for (int k = 0; k < 7; k++) {
      float fk = float(k);
      vec2 c = vec2(h21(vec2(fk, uLens.z)) * uAspect, 0.25 + 0.7 * h21(vec2(uLens.z + 3.7, fk)));
      float r = 0.025 + 0.06 * h21(vec2(fk * 1.3, uLens.z + 1.1));
      float drip = min(uLens.y * (0.03 + 0.05 * h21(vec2(fk, 9.0))), 0.35);
      vec2 d = p - c;
      float t = clamp(-d.y / max(drip, 1e-4), 0.0, 1.0);
      vec2 e = vec2(d.x, d.y + drip * t);
      float rad = mix(r, r * 0.3, t);
      m = max(m, smoothstep(rad, rad * 0.55, length(e)));
    }
    m *= uLens.x;
    col = mix(col, col * vec3(0.5, 0.07, 0.05) + vec3(0.09, 0.0, 0.0), clamp(m * 0.9, 0.0, 0.9));
  }

  vec3 outc = pow(clamp(col, 0.0, 1.0), vec3(1.0 / 2.2));
  // fine film grain (stronger in the dark, where a real eye / sensor is noisy): breaks up banding in the sky gradients
  outc += (h21(gl_FragCoord.xy + fract(uTime * 13.7) * vec2(71.0, 113.0)) - 0.5) * (0.012 + 0.022 * uNight);
  // (how near it is, 1 to 0, for the smoothing and sharpening passes; always 1 on the way to the canvas)
  gl_FragColor = vec4(outc, uRange.y > 0.0 ? 1.0 - smoothstep(uRange.x, uRange.y, linDepth(vUv)) : 1.0);
}`;

/**
 * Edge smoothing (FXAA, after T. Lottes' FXAA 3) in one pass over the finished picture. `tInput` must hold display values
 * (tone mapped and sRGB encoded, 0..1): edges are found by how bright they look, which linear HDR values do not tell.
 * `texel` is 1 / the size of that picture and follows every change of the render resolution.
 */
export const FXAA_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tInput;
uniform vec2 texel;
uniform float uFar, uKeep;
varying vec2 vUv;
float lum(vec2 u) { return dot(textureLod(tInput, u, 0.0).rgb, vec3(0.299, 0.587, 0.114)); }
void main() {
  vec4 here = textureLod(tInput, vUv, 0.0);
  float m = dot(here.rgb, vec3(0.299, 0.587, 0.114));
  float n = lum(vUv + vec2(0.0, texel.y)), s = lum(vUv - vec2(0.0, texel.y)), e = lum(vUv + vec2(texel.x, 0.0)), w = lum(vUv - vec2(texel.x, 0.0));
  float hi = max(m, max(max(n, s), max(e, w))), lo = min(m, min(min(n, s), min(e, w))), range = hi - lo;
  // (most of the picture stops here; the film grain stays below the threshold)
  float a0 = mix(1.0, here.a, uKeep);
  if (range < max(0.05, hi * 0.1)) { gl_FragColor = vec4(here.rgb, a0); return; }
  float ne = lum(vUv + texel), sw = lum(vUv - texel), nw = lum(vUv + vec2(-texel.x, texel.y)), se = lum(vUv + vec2(texel.x, -texel.y));
  // single bright or dark pixels (thin wires, far railings): blended with what is round them, not fully, to keep detail;
  // more of it far away, where they are all noise
  float sub = clamp(abs((2.0 * (n + s + e + w) + ne + nw + se + sw) / 12.0 - m) / range, 0.0, 1.0);
  sub = sub * sub * (3.0 - 2.0 * sub);
  sub = sub * sub * mix(uFar, 0.6, here.a);
  // the edge's direction, and the side of the pixel it runs on
  float eh = abs(n + s - 2.0 * m) * 2.0 + abs(ne + se - 2.0 * e) + abs(nw + sw - 2.0 * w);
  float ev = abs(e + w - 2.0 * m) * 2.0 + abs(ne + nw - 2.0 * n) + abs(se + sw - 2.0 * s);
  bool hor = eh >= ev;
  float a = hor ? n : e, b = hor ? s : w, ga = abs(a - m), gb = abs(b - m), px = hor ? texel.y : texel.x;
  if (ga < gb) px = -px;
  float mid = 0.5 * (m + (ga < gb ? b : a)), stop = 0.25 * max(ga, gb);
  // along the edge both ways to where it ends
  vec2 along = hor ? vec2(texel.x, 0.0) : vec2(0.0, texel.y), start = vUv + (hor ? vec2(0.0, px) : vec2(px, 0.0)) * 0.5;
  float da = 1.0, db = 1.0, la = lum(start + along) - mid, lb = lum(start - along) - mid, stepK = 1.5;
  for (int i = 0; i < 5; i++) {
    bool ea = abs(la) >= stop, eb = abs(lb) >= stop;
    if (ea && eb) break;
    if (!ea) { da += stepK; la = lum(start + along * da) - mid; }
    if (!eb) { db += stepK; lb = lum(start - along * db) - mid; }
    stepK = i == 0 ? 2.0 : i < 3 ? stepK : 4.0;
  }
  float near = min(da, db), side = da <= db ? la : lb;
  float k = (side >= 0.0) == (m >= mid) ? 0.0 : 0.5 - near / (da + db);
  k = max(k, sub);
  gl_FragColor = vec4(textureLod(tInput, vUv + (hor ? vec2(0.0, px * k) : vec2(px * k, 0.0)), 0.0).rgb, a0);
}`;

/**
 * The last pass: the finished picture drawn onto the canvas at the screen's own resolution, sharpened across edges.
 * After Snapdragon Game Super Resolution 1 (Copyright (c) 2023, Qualcomm Innovation Center, Inc.; BSD-3-Clause, see
 * public/third-party-licenses.txt): flat areas are filtered bilinearly from four texels; where there is an edge the
 * green channel is rebuilt from twelve with weights that follow it, held between the darkest and brightest of the
 * four nearest texels, so no bright or dark fringe forms along the skyline. `uSharp` 0..1; `uSize` the picture's size;
 * `uFar` how much of the sharpening is left far away (the picture's alpha: 1 near, 0 far), where sharp edges only bring
 * out the steps of details smaller than a pixel.
 */
export const SHARPEN_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tInput;
uniform vec2 uSize;
uniform float uSharp, uFar;
varying vec2 vUv;
ivec2 top;
vec4 at(ivec2 p) { return texelFetch(tInput, clamp(p, ivec2(0), top), 0); }
void tap(inout vec2 acc, vec2 d, float c, float k) {
  float x = dot(d, d) * 0.55 + clamp(abs(c) * k, 0.0, 1.0);
  float a = x - 4.0, w = (x * a - a) * a * a;
  acc += vec2(w, w * c);
}
void main() {
  vec2 p = vUv * uSize - 0.5, f = floor(p), t = p - f;
  ivec2 o = ivec2(f);
  top = ivec2(uSize) - 1;
  vec4 c00 = at(o), c10 = at(o + ivec2(1, 0)), c01 = at(o + ivec2(0, 1)), c11 = at(o + ivec2(1, 1));
  vec3 col = mix(mix(c00.rgb, c10.rgb, t.x), mix(c01.rgb, c11.rgb, t.x), t.y);
  float lo = min(min(c00.g, c10.g), min(c01.g, c11.g)), hi = max(max(c00.g, c10.g), max(c01.g, c11.g));
  if (hi - lo > 8.0 / 255.0) {
    float mean = 0.25 * (c00.g + c10.g + c01.g + c11.g);
    vec4 q = vec4(c00.g, c10.g, c01.g, c11.g) - mean;
    vec4 r = vec4(at(o + ivec2(0, -1)).g, at(o + ivec2(1, -1)).g, at(o + ivec2(0, 2)).g, at(o + ivec2(1, 2)).g) - mean;
    vec4 u = vec4(at(o + ivec2(-1, 0)).g, at(o + ivec2(2, 0)).g, at(o + ivec2(-1, 1)).g, at(o + ivec2(2, 1)).g) - mean;
    float k = 2.181818 / (dot(abs(q), vec4(1.0)) + dot(abs(r), vec4(1.0)) + dot(abs(u), vec4(1.0)));
    vec2 acc = vec2(0.0);
    tap(acc, t, q.x, k); tap(acc, t - vec2(1.0, 0.0), q.y, k); tap(acc, t - vec2(0.0, 1.0), q.z, k); tap(acc, t - 1.0, q.w, k);
    tap(acc, t - vec2(0.0, -1.0), r.x, k); tap(acc, t - vec2(1.0, -1.0), r.y, k); tap(acc, t - vec2(0.0, 2.0), r.z, k); tap(acc, t - vec2(1.0, 2.0), r.w, k);
    tap(acc, t - vec2(-1.0, 0.0), u.x, k); tap(acc, t - vec2(2.0, 0.0), u.y, k); tap(acc, t - vec2(-1.0, 1.0), u.z, k); tap(acc, t - vec2(2.0, 1.0), u.w, k);
    // (the nearest thing touched decides: a near outline against the sky stays sharp)
    float amount = uSharp * mix(uFar, 1.0, max(max(c00.a, c10.a), max(c01.a, c11.a)));
    float g = clamp((1.0 + amount) * acc.y / acc.x + mean, lo, hi);
    col += clamp(g - col.g, -0.09, 0.09) * sqrt(amount);
  }
  gl_FragColor = vec4(col, 1.0);
}`;
