/** Gradient sky dome with sun disc and horizon haze. */

export const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // pin to the far plane
}`;

export const SKY_FRAG = /* glsl */ `
precision highp float;
uniform vec3 sunDir;
uniform vec3 zenith;
uniform vec3 horizon;
uniform vec3 sunColor;
uniform float uCloud;       // cover 0 (none) .. 1 (overcast)
uniform vec3 uCloudLit;     // sunlit tops
uniform vec3 uCloudShade;   // shaded bases
uniform float uTime;
uniform float uNight;       // 0 day … 1 night: the disc is the moon, the stars come out
varying vec3 vDir;
float sh3(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
// Cumulus noise: four fbm octaves baked once into a tiling texture (cloudNoiseTexture), read as hi + lo bytes
uniform sampler2D tCloud;
float cFbm(vec2 p) { vec2 t = texture2D(tCloud, p * 0.0625).rg; return t.r + t.g * (1.0 / 255.0); }
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -0.2, 1.0);
  vec3 col = mix(horizon, zenith, pow(smoothstep(-0.05, 0.9, h), 0.55));
  float s = max(dot(d, sunDir), 0.0);
  // cumulus: a noise layer on a flat ceiling, thinning into the haze at the horizon; tops lit from the sun's side
  float c = 0.0;
  // (sampled outside the branch: the texture's mip level needs derivatives that are defined on every pixel)
  vec2 uv = d.xz / (max(d.y, 0.0) + 0.1) * 1.3 + vec2(uTime * 0.0035, uTime * 0.0012);
  float n = cFbm(uv);
#ifdef CLOUD_SHADE
  float n2 = cFbm(uv + sunDir.xz * 0.09);
#endif
  if (uCloud > 0.0 && d.y > 0.0) {
    float th = mix(0.74, 0.34, uCloud);
    c = smoothstep(th, th + 0.16, n) * smoothstep(0.015, 0.2, d.y);
#ifdef CLOUD_SHADE
    float lit = clamp((n - n2) * 4.0 + 0.55, 0.0, 1.0);
#else
    float lit = clamp((n - th) * 3.0 + 0.45, 0.0, 1.0);
#endif
    vec3 cc = mix(uCloudShade, uCloudLit, lit) + sunColor * pow(s, 8.0) * 0.35 * (1.0 - lit);
    col = mix(col, mix(cc, horizon, (1.0 - smoothstep(0.0, 0.25, d.y)) * 0.6), c * 0.96);
  }
  // sun: a bright disc and a wide glow; moon: a small, sharp disc with a faint halo
  float disc = mix(smoothstep(.99984,.99994,s) * 14.0 + pow(s, 850.0) * 3.5, smoothstep(0.99985, 0.99992, s) * 2.6 + pow(s, 90.0) * 0.06, uNight);
  col += sunColor * (disc * (1.0 - c) + pow(s, 12.0) * mix(0.28, 0.05, uNight));
  // stars: one in a few hundred cells of a fine grid on the sky dome, twinkling, hidden by cloud and the horizon haze
  if (uNight > 0.01 && d.y > 0.0) {
    vec3 sp = d * 260.0, cell = floor(sp);
    float hs = sh3(cell);
    if (hs > 0.985) {
      vec3 o = sp - cell - (0.25 + 0.5 * vec3(sh3(cell + 7.1), sh3(cell + 3.7), sh3(cell + 1.9)));
      float star = smoothstep(0.16, 0.0, length(o)) * (hs - 0.985) * 66.0;
      star *= 0.7 + 0.3 * sin(uTime * (2.0 + hs * 9.0) + hs * 60.0);
      vec3 tint = mix(vec3(0.75, 0.82, 1.0), vec3(1.0, 0.88, 0.72), sh3(cell + 11.0));
      col += tint * star * 0.09 * uNight * (1.0 - c) * smoothstep(0.02, 0.25, d.y);
    }
    // the Milky Way: a faint band of unresolved stars
    float band = exp(-pow(dot(d, normalize(vec3(0.4, 0.3, -0.86))) * 4.0, 2.0));
    col += vec3(0.010, 0.011, 0.015) * band * (0.6 + 0.4 * n) * uNight * (1.0 - c) * smoothstep(0.05, 0.4, d.y);
  }
  col = mix(col, horizon * 0.92, smoothstep(0.0, -0.12, d.y));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/**
 * The sky's cumulus noise: four octaves of smooth value noise (the shader's former per-pixel fbm), summed once on the
 * CPU into a 256² tile that repeats every 16 noise units. Stored as two bytes (value, remainder) so the cloud edges
 * and their sun-side shading keep 16-bit precision under filtering. Mipmapped, so the horizon does not shimmer.
 * @param {typeof import('three')} THREE
 */
export function cloudNoiseTexture(THREE) {
  const N = 256, data = new Uint8Array(N * N * 4);
  const hash = (x, y, o) => { let h = (x * 374761393 + y * 668265263 + o * 2147483647) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    let v = 0, a = 0.5;
    for (let o = 0; o < 4; o++) {
      const P = 16 << o, fx = (x / N) * P, fy = (y / N) * P, ix = Math.floor(fx), iy = Math.floor(fy);
      let ux = fx - ix, uy = fy - iy; ux = ux * ux * (3 - 2 * ux); uy = uy * uy * (3 - 2 * uy);
      const x0 = ix % P, x1 = (ix + 1) % P, y0 = iy % P, y1 = (iy + 1) % P;
      const n0 = hash(x0, y0, o) + (hash(x1, y0, o) - hash(x0, y0, o)) * ux, n1 = hash(x0, y1, o) + (hash(x1, y1, o) - hash(x0, y1, o)) * ux;
      v += a * (n0 + (n1 - n0) * uy); a *= 0.5;
    }
    const f = Math.min(v, 0.99999) * 255, i = (y * N + x) * 4;
    data[i] = Math.floor(f); data[i + 1] = Math.round((f - Math.floor(f)) * 255); data[i + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}
