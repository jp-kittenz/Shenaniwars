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
varying vec3 vDir;
float cHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float cNoise(vec2 p) {
  vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(cHash(i), cHash(i + vec2(1.0, 0.0)), u.x), mix(cHash(i + vec2(0.0, 1.0)), cHash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float cFbm(vec2 p) {
  float a = 0.5, s = 0.0;
  for (int i = 0; i < CLOUD_OCT; i++) { s += a * cNoise(p); p = p * 2.03 + vec2(17.1, 9.2); a *= 0.5; }
  return s;
}
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, -0.2, 1.0);
  vec3 col = mix(horizon, zenith, pow(smoothstep(-0.05, 0.9, h), 0.55));
  float s = max(dot(d, sunDir), 0.0);
  // cumulus: a noise layer on a flat ceiling, thinning into the haze at the horizon; tops lit from the sun's side
  float c = 0.0;
  if (uCloud > 0.0 && d.y > 0.0) {
    vec2 uv = d.xz / (d.y + 0.1) * 1.3 + vec2(uTime * 0.0035, uTime * 0.0012);
    float n = cFbm(uv), th = mix(0.74, 0.34, uCloud);
    c = smoothstep(th, th + 0.16, n) * smoothstep(0.015, 0.2, d.y);
#ifdef CLOUD_SHADE
    float lit = clamp((n - cFbm(uv + sunDir.xz * 0.09)) * 4.0 + 0.55, 0.0, 1.0);
#else
    float lit = clamp((n - th) * 3.0 + 0.45, 0.0, 1.0);
#endif
    vec3 cc = mix(uCloudShade, uCloudLit, lit) + sunColor * pow(s, 8.0) * 0.35 * (1.0 - lit);
    col = mix(col, mix(cc, horizon, smoothstep(0.25, 0.0, d.y) * 0.6), c * 0.96);
  }
  col += sunColor * (pow(s, 600.0) * 12.0 * (1.0 - c) + pow(s, 12.0) * 0.28);
  col = mix(col, horizon * 0.92, smoothstep(0.0, -0.12, d.y));
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
