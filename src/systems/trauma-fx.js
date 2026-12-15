import * as THREE from 'three';

/**
 * Organic Anatomy System — blood and gore (combat.damageSoldier → onHit; a 5 Hz bleed scan).
 *
 *  - Every wound sprays by what it opened (anatomy.lastVessel): tissue a mist, capillaries a spatter, a vein a gush,
 *    an artery a jet that pulses with the heart. Out of the exit side along the shot, a little back toward the shooter.
 *  - Blood keeps coming from open wounds (drips; arterial jets in time with the heartbeat) and lands: splats under
 *    the wound, trails behind a man who walks or is dragged while he bleeds, a pool spreading under one who lies still.
 *  - In the spray's path (within a few metres, facing it) the player gets it on the goggles / helmet camera
 *    (condition-hud.splash → post shader).
 *  - Explosions: a man caught at the centre is red mist; torn limbs fly; UNRESTRICTED adds gore bits and organs.
 *  - Gore setting (menu GORE row, game.gore): 0 OFF (no blood), 1 LOW, 2 NORMAL, 3 UNRESTRICTED (more blood, longer
 *    trails, red mist, bits, organs).
 *
 * Fixed pools: ground splats (one instanced draw, oldest reused), gibs (one instanced draw, simple bounce physics);
 * particles through the shared particle system. No allocation per hit or per frame.
 */
const SPLATS = 2048, GIBS = 160;
const BLOOD = [0.24, 0.012, 0.01];
/** Ground splats (lit): darker, drying brown-red. */
const DRIED = 0.55;
const REG_H = [1.62, 1.5, 1.3, 1.05, 0.92, 1.3, 1.05, 1.3, 1.05, 0.7, 0.35, 0.7, 0.35, 0.85, 0.85, 0.08, 0.08];
/** Spray particles per vessel class (× the gore level's factor). */
const SPRAY = [4, 7, 11, 18];
const GORE_K = [0, 0.5, 1, 2];
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();

export class TraumaFx {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    /** 0 OFF, 1 LOW, 2 NORMAL, 3 UNRESTRICTED */
    this.level = 2;
    this.stats = { hits: 0, spurts: 0, splats: 0, trails: 0, pools: 0, mists: 0, gibs: 0, organs: 0, limbs: 0, lens: 0, arterialPulses: 0 };
    this._acc = 0; this._scan = 0;
    this._next = 0; this._gNext = 0;
    // per soldier: last trail point, pool growth, next arterial pulse
    const n = 1024; // soldier ids (anatomy capacity headroom)
    this.trailX = new Float32Array(n); this.trailZ = new Float32Array(n); this.poolT = new Float32Array(n); this.poolS = new Float32Array(n); this.pulseT = new Float32Array(n);
    this.poolIdx = new Int32Array(n).fill(-1);
    // gibs
    this.gp = new Float32Array(GIBS * 3); this.gv = new Float32Array(GIBS * 3); this.gr = new Float32Array(GIBS * 3); this.gs = new Float32Array(GIBS * 3);
    this.gRest = new Uint8Array(GIBS); this.gOn = new Uint8Array(GIBS);
    this.splatMesh = null; this.gibMesh = null;
    const scene = game.render && game.render.scene;
    if (!scene || typeof document === 'undefined') return;
    // splat texture: a dark irregular blob with droplets
    const cv = document.createElement('canvas'); cv.width = cv.height = 128;
    const c2 = /** @type {CanvasRenderingContext2D} */ (cv.getContext('2d'));
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    c2.fillStyle = '#fff';
    c2.beginPath();
    for (let a = 0; a <= 24; a++) { const t = a / 24 * Math.PI * 2, r = 30 + rnd() * 16; const x = 64 + Math.cos(t) * r, y = 64 + Math.sin(t) * r; if (a) c2.lineTo(x, y); else c2.moveTo(x, y); }
    c2.fill();
    for (let k = 0; k < 26; k++) { const t = rnd() * Math.PI * 2, d = 38 + rnd() * 24, r = 1.5 + rnd() * 5; c2.beginPath(); c2.arc(64 + Math.cos(t) * d, 64 + Math.sin(t) * d, r, 0, Math.PI * 2); c2.fill(); }
    const img = c2.getImageData(0, 0, 128, 128);
    for (let k = 0; k < img.data.length; k += 4) { const a = img.data[k]; img.data[k] = 255; img.data[k + 1] = 255; img.data[k + 2] = 255; img.data[k + 3] = a; }
    c2.putImageData(img, 0, 0);
    const tex = new THREE.CanvasTexture(cv);
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const mat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, color: 0xffffff });
    this.splatMesh = new THREE.InstancedMesh(geo, mat, SPLATS);
    this.splatMesh.count = 0; this.splatMesh.frustumCulled = false; this.splatMesh.renderOrder = 2;
    this.splatMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.splatMesh.setColorAt(0, _c.setRGB(BLOOD[0], BLOOD[1], BLOOD[2]));
    scene.add(this.splatMesh);
    // gibs: small chunks (bits, organs, a torn limb stretched along z)
    this.gibMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0xffffff }), GIBS);
    this.gibMesh.count = 0; this.gibMesh.frustumCulled = false;
    this.gibMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.gibMesh.setColorAt(0, _c.setRGB(0.3, 0.02, 0.02));
    scene.add(this.gibMesh);
  }

  setLevel(l) { this.level = Math.max(0, Math.min(3, l | 0)); }

  reset() {
    this._next = 0; this._gNext = 0; this.gOn.fill(0); this.poolIdx.fill(-1);
    if (this.splatMesh) this.splatMesh.count = 0;
    if (this.gibMesh) this.gibMesh.count = 0;
  }

  // ------------------------------------------------------------------------------------------ hits

  /**
   * A wound: the spray for what it opened, a splat under it, the player's lens if he is in the way, red mist / torn
   * limbs / bits on a blast.
   */
  onHit(v, A, hx, hy, hz, dx, dy, dz, amount, blast) {
    const g = this.game, P = g.particles, L = this.level;
    this.stats.hits++;
    if (!P) return;
    if (L === 0 || A.lastBlunt) {
      // armour stopped it (or blood off): a puff of fabric / dust
      P.impact(hx, hy, hz, -dx, 0.4, -dz, 0.45, 0.43, 0.4);
      return;
    }
    const k = GORE_K[L];
    const vessel = A.lastVessel | 0;
    // the spray: forward out of the exit, a little back out of the entry
    const n = Math.max(2, Math.round(SPRAY[vessel] * k + (blast ? 6 * k : 0)));
    const sp = vessel === 3 ? 5.5 : vessel === 2 ? 3.6 : 2.4;
    for (let q = 0; q < n; q++) {
      const fwd = q % 4 !== 0, s = (fwd ? sp : -sp * 0.5) * (0.5 + Math.random() * 0.7);
      P.emit(hx, hy, hz, dx * s + (Math.random() - 0.5) * 1.6, dy * s + Math.random() * 1.4, dz * s + (Math.random() - 0.5) * 1.6,
        0.5 + Math.random() * 0.5, 0.05 + Math.random() * 0.05 * (vessel + 1), 0.03, BLOOD[0] * 1.6, BLOOD[1], BLOOD[2], 0.92, 0, 9.8, 0.4);
    }
    // a fine mist cloud
    P.emit(hx, hy, hz, dx * 0.6, 0.2, dz * 0.6, 0.35 + 0.1 * vessel, 0.12, 0.5 + 0.15 * vessel * k, 0.35, 0.03, 0.03, 0.45, 0, 0.5, 3);
    this.stats.spurts++;
    // where the spray lands: ahead along the shot
    const gy = this._groundY(v, hx, hz);
    const reach = Math.min(3, (hy - gy) * 0.8 + 0.4 * vessel);
    this._splat(hx + dx * reach, gy, hz + dz * reach, 0.25 + 0.12 * vessel * (0.6 + 0.4 * k), 0.55 + 0.1 * vessel);
    if (L >= 2 && vessel >= 2) this._splat(hx + dx * reach * 0.5, gy, hz + dz * reach * 0.5, 0.18, 0.4);
    // the player's lens: in the spray's path
    this._lens(hx, hy, hz, dx, dy, dz, vessel, v);
    // blasts and big calibres: mist, limbs, bits
    if (A.lastMist && L >= 1) this._mist(v, hx, hy, hz, k);
    if (A.lastLost) this._limbs(v, A.lastLost, dx, dz, blast, k);
    if (L === 3 && (blast || amount > 90) && vessel >= 2) this._bits(hx, hy, hz, dx, dz, 3 + Math.round(amount / 60), A.lastOrgan ? 2 : 0);
  }

  _groundY(v, x, z) {
    const T = this.game.map.terrain, h = T.height(x, z);
    return v && v.pos.y > h + 0.4 ? v.pos.y : h;
  }

  _lens(hx, hy, hz, dx, dy, dz, vessel, v) {
    const g = this.game, p = g.player, cam = g.render.camera, H = g.conditionHud;
    if (!H || !p || !p.alive || !g.playerCtl.firstPerson) return;
    const cx = cam.position.x - hx, cy = cam.position.y - hy, cz = cam.position.z - hz, d = Math.hypot(cx, cy, cz);
    if (v === p) {
      // his own: a head / neck wound runs into his eyes
      if (this.game.anatomy.lastReg <= 1) { H.splash(0.35); this.stats.lens++; }
      return;
    }
    const reach = 1.5 + vessel * 0.9;
    if (d > reach || d < 0.05) return;
    const along = (cx * dx + cy * dy + cz * dz) / d, back = -along;
    // in the exit spray (forward) or very close to the entry (back spatter)
    if (along > 0.55 || (back > 0.6 && d < 1.6)) { H.splash(Math.min(0.9, (0.25 + 0.15 * vessel) * (1.2 - d / reach) * GORE_K[this.level])); this.stats.lens++; }
  }

  _mist(v, x, y, z, k) {
    const P = this.game.particles;
    this.stats.mists++;
    for (let q = 0; q < 14 * k; q++) {
      const a = Math.random() * Math.PI * 2, s = 1 + Math.random() * 4;
      P.emit(x, y, z, Math.cos(a) * s, Math.random() * 3, Math.sin(a) * s, 0.9 + Math.random() * 0.8, 0.4, 2.2 + Math.random() * 1.5, 0.45, 0.04, 0.04, 0.55, 0, 0.6, 2.5);
    }
    for (let q = 0; q < 12; q++) { const a = Math.random() * Math.PI * 2, r = Math.random() * 3; this._splat(x + Math.cos(a) * r, this._groundY(v, x, z), z + Math.sin(a) * r, 0.3 + Math.random() * 0.5, 0.7); }
    if (this.level >= 2) this._bits(x, y, z, 0, 0, this.level === 3 ? 14 : 5, this.level === 3 ? 4 : 0);
  }

  /** Torn limbs fly from the body (a chunk in the uniform's colour, bloody at the stump). */
  _limbs(v, lost, dx, dz, blast, k) {
    if (this.level < 1) return;
    const x = v.pos.x, z = v.pos.z, y = v.pos.y;
    for (let r = 5; r <= 16; r++) {
      if (!(lost & (1 << r))) continue;
      // the most proximal lost region of each limb carries the rest
      if ((r === 6 || r === 13) && (lost & (1 << 5))) continue;
      if ((r === 8 || r === 14) && (lost & (1 << 7))) continue;
      if ((r === 10 || r === 15) && (lost & (1 << 9))) continue;
      if ((r === 12 || r === 16) && (lost & (1 << 11))) continue;
      const len = r === 5 || r === 7 ? 0.55 : r === 9 || r === 11 ? 0.8 : r === 13 || r === 14 || r === 15 || r === 16 ? 0.16 : 0.42;
      const thick = r >= 9 && r <= 12 ? 0.075 : 0.055;
      const s = blast ? 4 + Math.random() * 5 : 1.5;
      this._gib(x, y + REG_H[r], z, dx * s + (Math.random() - 0.5) * 3, 2 + Math.random() * (blast ? 5 : 1), dz * s + (Math.random() - 0.5) * 3, thick, thick, len * 0.5, 0.2, 0.22, 0.16);
      this.stats.limbs++;
      this.game.particles.emit(x, y + REG_H[r], z, 0, 0.5, 0, 0.6, 0.15, 0.6, 0.35, 0.03, 0.03, 0.6, 0, 3, 2);
    }
    if (lost & 1 && !(lost & 4)) { this._gib(x, y + 1.6, z, dx * 3, 3, dz * 3, 0.11, 0.13, 0.12, 0.2, 0.22, 0.16); this.stats.limbs++; }
    void k;
  }

  /** Gore bits (and organs): UNRESTRICTED. */
  _bits(x, y, z, dx, dz, n, organs) {
    for (let q = 0; q < n; q++) {
      const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 5, r = 0.025 + Math.random() * 0.04;
      this._gib(x, y, z, Math.cos(a) * s + dx * 3, 1.5 + Math.random() * 4, Math.sin(a) * s + dz * 3, r, r * 0.8, r * 1.2, 0.32, 0.03, 0.03);
      this.stats.gibs++;
    }
    for (let q = 0; q < organs; q++) {
      const a = Math.random() * Math.PI * 2, s = 1.5 + Math.random() * 3;
      const r = 0.05 + Math.random() * 0.04, gut = q % 2 === 0;
      this._gib(x, y, z, Math.cos(a) * s, 1 + Math.random() * 3, Math.sin(a) * s, r * (gut ? 0.7 : 1.1), r * 0.8, r * (gut ? 2.2 : 1.2), gut ? 0.55 : 0.32, gut ? 0.25 : 0.04, gut ? 0.25 : 0.08);
      this.stats.organs++;
    }
  }

  _gib(x, y, z, vx, vy, vz, sx, sy, sz, r, gC, b) {
    const i = this._gNext; this._gNext = (i + 1) % GIBS;
    const o = i * 3;
    this.gp[o] = x; this.gp[o + 1] = y; this.gp[o + 2] = z;
    this.gv[o] = vx; this.gv[o + 1] = vy; this.gv[o + 2] = vz;
    this.gr[o] = Math.random() * 6; this.gr[o + 1] = Math.random() * 6; this.gr[o + 2] = Math.random() * 6;
    this.gs[o] = sx; this.gs[o + 1] = sy; this.gs[o + 2] = sz;
    this.gOn[i] = 1; this.gRest[i] = 0;
    if (this.gibMesh) {
      this.gibMesh.setColorAt(i, _c.setRGB(r, gC, b));
      if (this.gibMesh.instanceColor) this.gibMesh.instanceColor.needsUpdate = true;
      this.gibMesh.count = Math.max(this.gibMesh.count, i + 1);
      this._gibMat(i);
    }
  }

  _gibMat(i) {
    const o = i * 3;
    _q.setFromEuler(_e.set(this.gr[o], this.gr[o + 1], this.gr[o + 2]));
    _m.compose(_p.set(this.gp[o], this.gp[o + 1], this.gp[o + 2]), _q, _s.set(this.gs[o], this.gs[o + 1], this.gs[o + 2]));
    /** @type {THREE.InstancedMesh} */ (this.gibMesh).setMatrixAt(i, _m);
  }

  /** A ground splat (the oldest is reused past the gore level's budget). */
  _splat(x, y, z, size, alpha) {
    const M = this.splatMesh;
    if (!M || this.level === 0) return -1;
    const cap = this.level === 1 ? 384 : this.level === 2 ? 1024 : SPLATS;
    if (this._next >= cap) this._next = 0;
    const i = this._next++;
    _q.setFromEuler(_e.set(0, Math.random() * 6.283, 0));
    const sx = size * (0.8 + Math.random() * 0.5), sz = size * (0.8 + Math.random() * 0.5);
    _m.compose(_p.set(x, y + 0.025, z), _q, _s.set(sx, 1, sz));
    M.setMatrixAt(i, _m);
    const dk = 0.75 + Math.random() * 0.4;
    M.setColorAt(i, _c.setRGB(BLOOD[0] * DRIED * dk * (0.6 + alpha * 0.6), BLOOD[1] * DRIED, BLOOD[2] * DRIED));
    M.count = Math.max(M.count, i + 1);
    M.instanceMatrix.needsUpdate = true;
    if (M.instanceColor) M.instanceColor.needsUpdate = true;
    this.stats.splats++;
    return i;
  }

  /** Grows splat i in place (a pool under a man lying still). */
  _grow(i, x, y, z, size) {
    const M = this.splatMesh;
    if (!M || i < 0) return;
    _m.compose(_p.set(x, y + 0.026, z), _q.identity(), _s.set(size, 1, size * 0.85));
    M.setMatrixAt(i, _m);
    M.instanceMatrix.needsUpdate = true;
  }

  // ------------------------------------------------------------------------------------------ per frame

  update(dt) {
    const g = this.game;
    if (this.gibMesh && this.gibMesh.count) this._gibStep(Math.min(dt, 1 / 20));
    if (this.level === 0 || !g.anatomy || !g.particles) return;
    this._acc += dt;
    if (this._acc < 0.2) return;
    const h = this._acc; this._acc = 0;
    const A = g.anatomy, P = g.particles, S = g.soldiers, cam = g.render.camera.position, time = g.time, L = this.level, k = GORE_K[L];
    const R2 = 90 * 90;
    for (let q0 = 0; q0 < S.length; q0++) {
      const s = S[q0], n = s.id;
      if (n < 0 || n >= this.poolIdx.length) continue;
      if (!s.alive || s.vehicle) { this.poolIdx[n] = -1; continue; }
      const i = s.id, rate = A.bleedRate[i];
      if (rate < 0.04) { this.poolIdx[n] = -1; continue; }
      const dx = s.pos.x - cam.x, dz = s.pos.z - cam.z;
      if (dx * dx + dz * dz > R2) continue;
      const low = s.downed || s.stance === 2 || s.crawl;
      // the worst open wound (not under a tourniquet)
      let worst = -1, wv = 0;
      const b = i * 17, tq = A.tqMask[i];
      for (let r = 0; r < 17; r++) { const v = A.regBleed[b + r]; if (v > wv && !(tq & (1 << r))) { wv = v; worst = r; } }
      if (worst < 0) continue;
      const wy = s.pos.y + (low ? 0.25 : REG_H[worst]);
      // flow: drips down the body (more with more wounds)
      const drips = Math.min(6, Math.ceil(rate * 2 * k * h * 5));
      for (let q = 0; q < drips; q++) P.emit(s.pos.x + (Math.random() - 0.5) * 0.25, wy, s.pos.z + (Math.random() - 0.5) * 0.25, (Math.random() - 0.5) * 0.3, -0.2, (Math.random() - 0.5) * 0.3, 0.5, 0.035, 0.02, BLOOD[0] * 1.5, BLOOD[1], BLOOD[2], 0.9, 0, 9.8, 0.2);
      // an artery jets with each heartbeat
      if (wv >= 1.2 && time >= this.pulseT[n]) {
        this.pulseT[n] = time + 0.55 + (A.bloodVolume[i] < 45 ? 0.35 : 0);
        const fx = Math.sin(s.yaw + worst), fz = Math.cos(s.yaw + worst);
        for (let q = 0; q < 6 * k; q++) { const v = 1.5 + Math.random() * 1.5; P.emit(s.pos.x, wy, s.pos.z, fx * v, 0.8 + Math.random(), fz * v, 0.5, 0.04, 0.025, BLOOD[0] * 1.6, BLOOD[1], BLOOD[2], 0.92, 0, 9.8, 0.3); }
        this.stats.arterialPulses++;
        this._lens(s.pos.x, wy, s.pos.z, fx, 0.3, fz, 3, s);
      }
      // the ground: a trail behind him on the move, a pool where he lies
      const gy = this._groundY(s, s.pos.x, s.pos.z);
      const tx = s.pos.x - this.trailX[n], tz = s.pos.z - this.trailZ[n], moved = tx * tx + tz * tz;
      const gap = (L === 3 ? 0.5 : 0.9) / Math.min(2.5, 0.5 + rate);
      if (moved > gap * gap) {
        this.trailX[n] = s.pos.x; this.trailZ[n] = s.pos.z; this.poolIdx[n] = -1;
        if (moved < 25) { this._splat(s.pos.x, gy, s.pos.z, 0.1 + Math.min(0.22, rate * 0.1) + (low ? 0.08 : 0), 0.5); this.stats.trails++; }
      } else if (low || s.speed < 0.2) {
        if (this.poolIdx[n] < 0) { this.poolIdx[n] = this._splat(s.pos.x, gy, s.pos.z, 0.2, 0.9); this.poolS[n] = 0.2; this.stats.pools++; }
        else { this.poolS[n] = Math.min(low ? 1.6 : 0.7, this.poolS[n] + rate * h * 0.02 * k); this._grow(this.poolIdx[n], s.pos.x, gy, s.pos.z, this.poolS[n]); }
      }
    }
  }

  _gibStep(dt) {
    const T = this.game.map.terrain, M = /** @type {THREE.InstancedMesh} */ (this.gibMesh);
    let moved = false;
    for (let i = 0; i < M.count; i++) {
      if (!this.gOn[i] || this.gRest[i]) continue;
      const o = i * 3;
      this.gv[o + 1] -= 9.8 * dt;
      this.gp[o] += this.gv[o] * dt; this.gp[o + 1] += this.gv[o + 1] * dt; this.gp[o + 2] += this.gv[o + 2] * dt;
      this.gr[o] += this.gv[o + 2] * dt * 3; this.gr[o + 2] -= this.gv[o] * dt * 3;
      const gy = T.height(this.gp[o], this.gp[o + 2]) + this.gs[o + 1] * 0.6;
      if (this.gp[o + 1] < gy) {
        this.gp[o + 1] = gy;
        if (Math.abs(this.gv[o + 1]) > 1.5) {
          this.gv[o + 1] *= -0.25; this.gv[o] *= 0.5; this.gv[o + 2] *= 0.5;
          this._splat(this.gp[o], gy - this.gs[o + 1] * 0.6, this.gp[o + 2], 0.12 + this.gs[o + 2], 0.6);
        } else { this.gRest[i] = 1; this.gr[o] = 0; this.gr[o + 2] = Math.PI / 2 * Math.round(this.gr[o + 2] / (Math.PI / 2)); }
      }
      this._gibMat(i);
      moved = true;
    }
    if (moved) M.instanceMatrix.needsUpdate = true;
  }
}
