import * as THREE from 'three';
import { tierOf } from '../core/quality.js';

/**
 * Fires left by explosions: burning grass and scrub, a building on fire, a burning wreck, a supply dump. Each burns
 * for a while (flames licking up, a column of smoke drifting with the wind) and dies down; a glow is added at night
 * by the atmosphere. Fires spread no further and do no damage: they are the scene, not a hazard.
 *
 * Milestone 5:
 *  - flames and embers are coloured as a 2,100 K blackbody (deep orange), embers are pooled THREE.Points;
 *  - big fires (wrecks, buildings, dumps, anything incendiary) become sky-reaching smoke sites: a dark column rising
 *    220 / 300 / 400 m (LOW / MEDIUM / HIGH tier) and sheared by the wind, at most 10 / 18 / 32 sites at once;
 *  - rain puts fires out 2.5× faster;
 *  - every burning fire stamps its smoke into the AI's 8 m SmokeDensityGrid (smoke.ts).
 */
// MM1: at most 32 burning sites (oldest dropped first).
const MAX = 32;
const EMBERS = 640;
const _UP = new THREE.Vector3(0, 1, 0), _L = new THREE.Vector3();
/** sRGB of a 2,100 K blackbody (normalised), the colour of wood / fuel fire. */
export const FIRE_RGB_2100K = [1.0, 0.56, 0.17];

export class FireSystem {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    /** @type {{x:number, y:number, z:number, size:number, until:number, t0:number, acc:number, inc:number, plume:boolean, pAcc:number}[]} */
    this.list = [];
    /** Positions of the burning fires this frame (for the night glow). */
    this.glow = new Float32Array(MAX * 4);
    this.nGlow = 0;
    this.stats = { lit: 0, plumeSites: 0, plumePuffs: 0, rainOut: 0, embers: 0 };
    this.tier = tierOf(game);
    // Ember pool (one draw call).
    this.ePos = new Float32Array(EMBERS * 3);
    this.eVel = new Float32Array(EMBERS * 3);
    this.eLife = new Float32Array(EMBERS);
    this.eCol = new Float32Array(EMBERS * 3);
    this._eNext = 0;
    this.points = null;
    const scene = game.render && game.render.scene;
    if (scene) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(this.ePos, 3).setUsage(THREE.DynamicDrawUsage));
      geo.setAttribute('color', new THREE.BufferAttribute(this.eCol, 3).setUsage(THREE.DynamicDrawUsage));
      const mat = new THREE.PointsMaterial({ size: 0.34, vertexColors: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true });
      this.points = new THREE.Points(geo, mat);
      this.points.frustumCulled = false;
      for (let i = 0; i < EMBERS; i++) this.ePos[i * 3 + 1] = -1e4;
      scene.add(this.points);
      // Rising flame glow: a soft vertical gradient billboard per fire (turned to face the camera about the vertical
      // axis), bright 2,100 K orange at the ground fading upward and toward its edges. Additive, one instanced draw.
      const cv = typeof document !== 'undefined' ? document.createElement('canvas') : null;
      let tex = null;
      if (cv) {
        cv.width = 64; cv.height = 128;
        const c2 = cv.getContext('2d'), img = c2.createImageData(64, 128);
        for (let y = 0; y < 128; y++) for (let x = 0; x < 64; x++) {
          const u = (x - 31.5) / 32, v = y / 127; // v: 0 top … 1 bottom
          const a = Math.exp(-u * u * 4.5) * Math.pow(v, 2.2) * (0.35 + 0.65 * Math.exp(-u * u * 12));
          const o = (y * 64 + x) * 4;
          img.data[o] = 255; img.data[o + 1] = Math.round(120 + 70 * v * v); img.data[o + 2] = Math.round(30 + 40 * v * v * v); img.data[o + 3] = Math.round(255 * Math.min(1, a));
        }
        c2.putImageData(img, 0, 0);
        tex = new THREE.CanvasTexture(cv);
      }
      const plane = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0);
      this.glowMesh = new THREE.InstancedMesh(plane, new THREE.MeshBasicMaterial({ map: tex, color: 0xffffff, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, forceSinglePass: true, fog: true }), MAX);
      this.glowMesh.count = 0; this.glowMesh.visible = false; this.glowMesh.frustumCulled = false;
      scene.add(this.glowMesh);
      this._m = new THREE.Matrix4(); this._p = new THREE.Vector3(); this._q = new THREE.Quaternion(); this._s = new THREE.Vector3();
    }
  }

  /**
   * Starts a fire (merged into one already burning close by).
   * @param {number} [incendiary] 0..1 (Q7 of the explosion evaluator); ≥ 0.7 or a large fire makes a smoke site.
   */
  ignite(x, y, z, size, seconds, incendiary = 0.2, ship = undefined) {
    const t = this.game.time;
    // a fire aboard a ship burns on her and goes with her (ship-local point; gone when she floods there or sinks)
    if (ship === undefined) {
      const sh = this.game.ships && this.game.ships.shipAt(x, z);
      ship = sh && !sh.sunk && y > sh.pos.y - 3 && Math.abs(sh.toLocal(x, y, z, _L).x) < sh.def.B * 0.7 + 4 ? sh : null;
    }
    // (nothing burns on the open water: a wreck there sinks)
    if (!ship && y < 1.5 && this.game.map && this.game.map.terrain.baseHeight(x, z) < -0.5) return null;
    for (const f of this.list) if (f.ship === ship && (f.x - x) ** 2 + (f.z - z) ** 2 < (f.size + size) ** 2) {
      f.until = Math.max(f.until, t + seconds); f.size = Math.min(4, Math.max(f.size, size)); f.inc = Math.max(f.inc, incendiary);
      return f;
    }
    if (this.list.length >= MAX) this.list.shift();
    const f = { x, y, z, size, until: t + seconds, t0: t, acc: 0, inc: incendiary, plume: false, pAcc: 0, ship, lx: 0, ly: 0, lz: 0 };
    if (ship) { ship.toLocal(x, y, z, _L); f.lx = _L.x; f.ly = _L.y; f.lz = _L.z; }
    this.list.push(f);
    this.stats.lit++;
    this._assignPlumes();
    return f;
  }

  /** The biggest fires (up to the tier's site count) carry a sky-reaching smoke column. */
  _assignPlumes() {
    const cap = this.tier.plumeSites;
    let n = 0;
    for (const f of this.list) f.plume = false;
    // Largest first, without allocating: repeated max picks (≤ 48 fires).
    for (let k = 0; k < cap; k++) {
      let best = null, bs = 0;
      for (const f of this.list) {
        if (f.plume) continue;
        const s = f.size + f.inc * 1.5;
        if ((f.size >= 1.4 || f.inc >= 0.7) && s > bs) { bs = s; best = f; }
      }
      if (!best) break;
      best.plume = true; n++;
    }
    this.stats.plumeSites = Math.max(this.stats.plumeSites, n);
  }

  /** @param {number} dt @param {{x:number, z:number}} cam */
  update(dt, cam) {
    const g = this.game, t = g.time, P = g.particles, fx = g.rocketFX, tier = this.tier;
    const w = g.atmosphere && g.atmosphere.weather;
    const rain = w === 'light_rain' || w === 'storm' || w === 'rain';
    const grid = g.ai && g.ai.smokeGrid;
    // (three sizes points from the canvas, which the sharpened upscale makes larger than the picture)
    if (this.points) this.points.material.size = 0.34 * g.render.pointScale;
    this.nGlow = 0;
    let removed = false;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const f = this.list[i];
      // Rain: burns down 2.5× faster.
      if (rain) f.until -= dt * 1.5;
      if (f.ship) {
        // (rides the ship; put out by the sea once that part of her is under)
        f.ship.toWorld(f.lx, f.ly, f.lz, _L);
        f.x = _L.x; f.y = _L.y; f.z = _L.z;
        if (f.ship.sunk || f.y < -0.4) f.until = Math.min(f.until, t);
      }
      if (t > f.until) { if (rain) this.stats.rainOut++; this.list.splice(i, 1); removed = true; continue; }
      // Grows for the first seconds, dies down over the last quarter.
      const life = f.until - f.t0, age = t - f.t0;
      const k = Math.min(1, age / 4) * Math.min(1, (f.until - t) / (life * 0.25));
      const far = (f.x - cam.x) ** 2 + (f.z - cam.z) ** 2 > 900 * 900;
      f.acc += dt;
      const every = far ? 0.5 : 0.12;
      if (f.acc >= every && k > 0.05) {
        f.acc = 0; P.fire(f.x, f.y, f.z, f.size * (0.4 + 0.6 * k));
        if (!far) { const n = 1 + Math.round(f.size * 1.5 * k); for (let e = 0; e < n; e++) this._ember(f); }
      }
      if (this.nGlow < MAX) { const o = this.nGlow * 4; this.glow[o] = f.x; this.glow[o + 1] = f.y + f.size * 0.8; this.glow[o + 2] = f.z; this.glow[o + 3] = f.size * k; this.nGlow++; }
      // Sky-reaching column: dark puffs rising at a steady 6 m/s to the tier's ceiling, sheared by the wind.
      if (f.plume && fx && k > 0.1) {
        f.pAcc += dt * tier.plumeQuads;
        // (one puff every 1.2 s, each a little denser — the same column with ~40 % fewer overlapping layers to fill:
        // 1 − (1 − 0.78)^(1.2 / 0.75) ≈ 0.91)
        const period = 1.2;
        while (f.pAcc > period) {
          f.pAcc -= period;
          // Column mode (rocket-fx.js): stays dense until the top of the column, leans over with height.
          const vy = 5 + Math.random() * 2, lifeP = tier.plumeHeight / vy, d = 0.045 + Math.random() * 0.04, sz = 2.5 + f.size * 2.2;
          fx._emit(f.x + (Math.random() - 0.5) * f.size, f.y + 2.5, f.z + (Math.random() - 0.5) * f.size, (Math.random() - 0.5) * 0.6, vy, (Math.random() - 0.5) * 0.6, lifeP,
            sz, sz + tier.plumeHeight * 0.14, 0.3, (1 - Math.pow(1 - 0.78 * k, 1.6)), d * 1.1, d, d * 0.92, 0, 0, 0, 0.5, 1);
          this.stats.plumePuffs++;
        }
      }
      // AI smoke: the column hides what is behind it near the ground (8 m grid, 5 Hz rasterisation reads this list).
      if (grid && k > 0.2) grid.mark(f.x + (fx ? fx.wind.x : 1) * 3, f.z + (fx ? fx.wind.z : 0.5) * 3, 4 + f.size * 3, 0.35 + 0.4 * f.inc);
    }
    if (removed) this._assignPlumes();
    this._burnStep(dt, rain);
    this._embersStep(dt);
    this._glowStep(t, cam);
    // EnvironmentState: at night a fire lights up whoever stands near it (AI detection, like a searchlight beam).
    this._litAcc = (this._litAcc || 0) + dt;
    const env = g.environment;
    if (this._litAcc >= 0.5 && env && env.ambientLightFactor < 0.45 && g.ai && g.ai.grid) {
      this._litAcc = 0;
      const ids = this._ids || (this._ids = new Int32Array(64)), S = g.soldiers.length;
      for (const f of this.list) {
        const r = 4 + f.size * 6, n = g.ai.grid.queryRadius(f.x, f.z, r, ids, 0, S);
        for (let k = 0; k < n; k++) { const s = g.soldiers[ids[k]]; if (s.alive) s.spotted = Math.max(s.spotted, 0.6); }
      }
    }
  }

  /**
   * BURNS (Organic Anatomy): standing in a fire drains pain tolerance and can set the clothes alight; burning clothes
   * spread fast (a small flame does not count yet), and a man downed while burning burns to death. Bots pat it out;
   * the player presses PAT (condition-hud.js). 4 Hz.
   */
  _burnStep(dt, rain) {
    const g = this.game, A = g.anatomy, t = g.time;
    if (!A || (this._bAcc = (this._bAcc || 0) + dt) < 0.25) return;
    const h = this._bAcc; this._bAcc = 0;
    const ids = this._bids || (this._bids = new Int32Array(64)), S = g.soldiers, n = S.length;
    if (g.ai && g.ai.grid) for (const f of this.list) {
      const life = f.until - f.t0, k = Math.min(1, (t - f.t0) / 4) * Math.min(1, (f.until - t) / (life * 0.25));
      if (k < 0.2) continue;
      const r = f.size * 0.9 + 0.5, m = g.ai.grid.queryRadius(f.x, f.z, r, ids, 0, n);
      for (let q = 0; q < m; q++) {
        const s = S[ids[q]];
        if (!s || !s.alive || s.vehicle || Math.abs(s.pos.y - f.y) > 2) continue;
        s._inFire = t;
        this._burnOut(s, A.burnTick(s, k * Math.min(1, f.size), h));
      }
    }
    const P = g.particles;
    for (let i = 0; i < n; i++) {
      const s = S[i];
      if (!s.burning) continue;
      if (!s.alive || s.vehicle) { s.burning = false; A.burn[s.id] = 0; continue; }
      if (rain) A.patOut(s, 0.04);
      if (s._inFire !== t) this._burnOut(s, A.burnTick(s, 0, h));
      const b = A.burn[s.id];
      if (b > 0 && P) {
        // the player in first person: the flames lick up from below the view, not over the eyes
        if (s.isPlayer && g.playerCtl && g.playerCtl.firstPerson) P.fire(s.pos.x + Math.sin(s.yaw) * 0.45, s.pos.y + 0.3, s.pos.z + Math.cos(s.yaw) * 0.45, 0.12 + b * 0.2);
        else P.fire(s.pos.x, s.pos.y + (s.downed ? 0.3 : 1.0), s.pos.z, 0.25 + b * 0.5);
      }
      // a bot pats it out (or rolls on the ground once down) — the player has PAT
      if (!s.isPlayer && b > 0 && !s.feign) { s.moveX *= 0.3; s.moveZ *= 0.3; s.patT = t; A.patOut(s, (s.downed ? 0.05 : 0.12) * (s.noArms ? 0.3 : 1)); }
    }
  }

  _burnOut(s, out) {
    const g = this.game;
    if (out === 3) g.combat.kill(s, s.lastAttacker || null, 0, 0, 0, 'BURNED TO DEATH');
    else if (out === 2 && !s.downed) g.anatomy.goDown(s, 'BURNS');
  }

  /** The rising flame glow above every burning fire (one instanced draw), flickering. */
  _glowStep(t, cam) {
    const m = this.glowMesh;
    if (!m) return;
    let n = 0;
    for (const f of this.list) {
      const life = f.until - f.t0, age = t - f.t0;
      const k = Math.min(1, age / 4) * Math.min(1, (f.until - t) / (life * 0.25));
      if (k < 0.05 || (f.x - cam.x) ** 2 + (f.z - cam.z) ** 2 > 1500 * 1500) continue;
      const fl = 0.85 + 0.15 * Math.sin(t * 13 + f.x) * Math.sin(t * 7.3 + f.z);
      const w = (2.5 + f.size * 3) * k, h = (4 + f.size * 5.5) * k * fl;
      // Cylindrical billboard: face the camera, stay upright.
      this._q.setFromAxisAngle(_UP, Math.atan2(cam.x - f.x, cam.z - f.z));
      this._m.compose(this._p.set(f.x, f.y - 0.3, f.z), this._q, this._s.set(w, h, 1));
      m.setMatrixAt(n++, this._m);
    }
    m.count = n; m.visible = n > 0;
    m.instanceMatrix.needsUpdate = true;
  }

  _ember(f) {
    const i = this._eNext;
    this._eNext = (i + 1) % EMBERS;
    const i3 = i * 3;
    this.ePos[i3] = f.x + (Math.random() - 0.5) * f.size; this.ePos[i3 + 1] = f.y + 0.4 + Math.random() * f.size; this.ePos[i3 + 2] = f.z + (Math.random() - 0.5) * f.size;
    this.eVel[i3] = (Math.random() - 0.5) * 2.2; this.eVel[i3 + 1] = 3 + Math.random() * 5 + f.size; this.eVel[i3 + 2] = (Math.random() - 0.5) * 2.2;
    this.eLife[i] = 1.6 + Math.random() * 2.6;
    this.stats.embers++;
  }

  _embersStep(dt) {
    if (!this.points) return;
    const p = this.ePos, v = this.eVel, c = this.eCol, wind = this.game.rocketFX ? this.game.rocketFX.wind : null;
    for (let i = 0; i < EMBERS; i++) {
      const i3 = i * 3;
      if (this.eLife[i] <= 0) { if (p[i3 + 1] > -1e3) p[i3 + 1] = -1e4; continue; }
      this.eLife[i] -= dt;
      v[i3 + 1] -= 0.45 * dt;
      v[i3] += (Math.random() - 0.5) * 3 * dt; v[i3 + 2] += (Math.random() - 0.5) * 3 * dt;
      p[i3] += (v[i3] + (wind ? wind.x * 0.6 : 0)) * dt; p[i3 + 1] += v[i3 + 1] * dt; p[i3 + 2] += (v[i3 + 2] + (wind ? wind.z * 0.6 : 0)) * dt;
      const k = Math.max(0, Math.min(1, this.eLife[i] / 2));
      c[i3] = FIRE_RGB_2100K[0] * (0.4 + 0.6 * k); c[i3 + 1] = FIRE_RGB_2100K[1] * k; c[i3 + 2] = FIRE_RGB_2100K[2] * k * k;
    }
    const geo = this.points.geometry;
    geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true;
  }

  /** WebGL context restored: the ember buffers are re-uploaded on the next frame. */
  rebuild() {
    if (this.glowMesh) this.glowMesh.instanceMatrix.needsUpdate = true;
    if (!this.points) return;
    const geo = this.points.geometry;
    geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true;
  }
}
