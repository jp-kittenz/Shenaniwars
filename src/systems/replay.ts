/**
 * M1-7 replay suite: a 5 Hz binary delta recorder with 60 s checkpoints, auto-highlights, and a theater mode
 * (scrub / seek / speed, the damped free camera, a HELMET_CAM view from the HELMET_CAM_MOUNT socket, Clean Feed).
 *
 * Recording (hot path, no per-frame heap allocation):
 *  - every 0.2 s of match time one frame goes into a single growable byte stream (it doubles when full, a handful
 *    of times per match): a checkpoint (absolute state of every soldier and vehicle) every 300 frames, otherwise a
 *    delta frame: a changed-entity bitset, then per changed entity a field mask and only the fields that changed,
 *    position steps as int8 when small, int16 absolute when not;
 *  - positions are quantised (0.125 m horizontal, 0.1 m vertical, yaw 1/256 turn, vehicle quaternion int8 × 4), and
 *    deltas are taken against the last *encoded* value, so decoding is exact and never drifts;
 *  - ≈ 1.5–2.5 KB a frame at 250 v 250 → 45 minutes (13,500 frames) in roughly 20–35 MB.
 * Highlights (PMC compromised, AMMO_RACK cook-off, MAYDAY, flag captured, the player's kills) are recorded from bus
 * events with their time and place.
 *
 * Playback decodes into quantised state, converts the two frames around the playhead into float buffers and
 * interpolates; seeking backward restarts from the nearest checkpoint (≤ 300 frames to decode). The theater writes the
 * decoded transforms into the soldier objects and the vehicle visuals while the simulation is frozen, and restores
 * the live state on exit.
 */
import * as THREE from 'three';
import { socketWorld, Socket } from '../entities/soldier-skeleton.ts';
import { poseSoldier, BONE_COUNT } from '../entities/soldier-rig.js';
import { ownedEntitlements } from '../core/entitlements.ts';
import { CONFIG } from '../core/config.js';

export const REPLAY_HZ = 5;
export const FRAME_DT = 1 / REPLAY_HZ;
/** Checkpoint every 60 s. */
export const CHECKPOINT_FRAMES = 60 * REPLAY_HZ;
/** Frame-index capacity before the index grows (54 minutes). */
const INDEX_CAP = 16384;
const POS_Q = 8, Y_Q = 10, TAU = Math.PI * 2;
const K_CHECK = 0xc1, K_DELTA = 0xd1;
const MAX_SOLDIERS = 1000, MAX_VEHICLES = 512;

export const HL = { PMC_COMPROMISED: 0, COOKOFF: 1, MAYDAY: 2, FLAG_CAPTURE: 3, PLAYER_KILL: 4 } as const;
export const HL_NAMES = ['PMC COMPROMISED', 'AMMO RACK COOK-OFF', 'MAYDAY', 'FLAG CAPTURED', 'KILL'] as const;
const MAX_HL = 2048;

/** Soldier flags in the stream. */
const SF = { ALIVE: 1, STANCE: 6, DOWNED: 8, MOUNTED: 16, CHUTE: 32, ROPE: 64, AIRBORNE: 128 } as const;

const c16 = (v: number) => (v < -32767 ? -32767 : v > 32767 ? 32767 : v);
const qyawOf = (y: number) => Math.round((((y % TAU) + TAU) % TAU) / TAU * 256) & 255;

/** Growable byte stream (doubling; never shrinks during a match). */
class Bytes {
  buf = new Uint8Array(1 << 20);
  len = 0;
  ensure(n: number): void {
    if (this.len + n <= this.buf.length) return;
    const nb = new Uint8Array(Math.max(this.buf.length * 2, this.len + n));
    nb.set(this.buf.subarray(0, this.len));
    this.buf = nb;
  }
}

/** Quantised entity state (shared layout for the recorder's last-encoded values and the decoder's state). */
class QState {
  readonly sx = new Int32Array(MAX_SOLDIERS); readonly sy = new Int32Array(MAX_SOLDIERS); readonly sz = new Int32Array(MAX_SOLDIERS);
  readonly syaw = new Uint8Array(MAX_SOLDIERS); readonly sf = new Uint8Array(MAX_SOLDIERS);
  readonly vx = new Int32Array(MAX_VEHICLES); readonly vy = new Int32Array(MAX_VEHICLES); readonly vz = new Int32Array(MAX_VEHICLES);
  readonly vq = new Int8Array(MAX_VEHICLES * 4); readonly vf = new Uint8Array(MAX_VEHICLES);
  nS = 0; nV = 0;
  clear(): void {
    this.sx.fill(0); this.sy.fill(0); this.sz.fill(0); this.syaw.fill(0); this.sf.fill(0);
    this.vx.fill(0); this.vy.fill(0); this.vz.fill(0); this.vq.fill(0); this.vf.fill(0); this.nS = 0; this.nV = 0;
  }
}

/** Float view of one decoded frame. */
class FState {
  readonly s = new Float32Array(MAX_SOLDIERS * 4); // x, y, z, yaw
  readonly sf = new Uint8Array(MAX_SOLDIERS);
  readonly v = new Float32Array(MAX_VEHICLES * 7); // x, y, z, qx, qy, qz, qw
  readonly vf = new Uint8Array(MAX_VEHICLES);
  nS = 0; nV = 0;
  from(q: QState): void {
    this.nS = q.nS; this.nV = q.nV;
    for (let i = 0; i < q.nS; i++) {
      const o = i * 4;
      this.s[o] = q.sx[i] / POS_Q; this.s[o + 1] = q.sy[i] / Y_Q; this.s[o + 2] = q.sz[i] / POS_Q; this.s[o + 3] = (q.syaw[i] / 256) * TAU;
      this.sf[i] = q.sf[i];
    }
    for (let i = 0; i < q.nV; i++) {
      const o = i * 7, k = i * 4;
      this.v[o] = q.vx[i] / POS_Q; this.v[o + 1] = q.vy[i] / Y_Q; this.v[o + 2] = q.vz[i] / POS_Q;
      let x = q.vq[k] / 127, y = q.vq[k + 1] / 127, z = q.vq[k + 2] / 127, w = q.vq[k + 3] / 127;
      const n = Math.hypot(x, y, z, w) || 1; x /= n; y /= n; z /= n; w /= n;
      this.v[o + 3] = x; this.v[o + 4] = y; this.v[o + 5] = z; this.v[o + 6] = w;
      this.vf[i] = q.vf[i];
    }
  }
  copy(o: FState): void { this.nS = o.nS; this.nV = o.nV; this.s.set(o.s); this.sf.set(o.sf); this.v.set(o.v); this.vf.set(o.vf); }
}

export interface ReplayMeta { map: string; factions: string[]; entitlements: string[]; startedAt: number }

/** The recorder and decoder for one match (one per Game; reset on restart). */
export class ReplaySystem {
  private readonly game: any;
  readonly bytes = new Bytes();
  frameOff = new Uint32Array(INDEX_CAP);
  frameT = new Float32Array(INDEX_CAP);
  nFrames = 0;
  private nextT = 0;
  private readonly last = new QState();
  // Highlights.
  readonly hlT = new Float32Array(MAX_HL); readonly hlType = new Uint8Array(MAX_HL);
  readonly hlX = new Float32Array(MAX_HL); readonly hlZ = new Float32Array(MAX_HL);
  readonly hlFocus = new Int32Array(MAX_HL);
  readonly hlText: string[] = new Array(MAX_HL).fill('');
  nHl = 0;
  meta: ReplayMeta;
  enabled = true;
  readonly stats = { frames: 0, checkpoints: 0, bytes: 0, maxFrameBytes: 0, recordMs: 0 };
  // Decoder.
  private readonly q = new QState();
  private cursor = -1;
  readonly A = new FState();
  readonly B = new FState();
  private aFrame = -1;

  constructor(game: any) {
    this.game = game;
    this.meta = this.makeMeta();
    const bus = game.bus;
    bus.on('pmc', (team: number, _i: number, state: string, name: string, _cs: string, _a: number, x: number, z: number) => {
      if (state === 'COMPROMISED') this.mark(HL.PMC_COMPROMISED, x, z, `${name} compromised`, -1, team);
    });
    bus.on('vehicle:cookoff', (v: any) => this.mark(HL.COOKOFF, v.pos.x, v.pos.z, `${v.def.label || v.def.key} ammunition rack cook-off`, -1, v.team));
    bus.on('mayday', (v: any, fixedWing: boolean) => this.mark(HL.MAYDAY, v.pos.x, v.pos.z, `MAYDAY — ${v.def.label || v.def.key}${fixedWing ? ' (ejection)' : ''}`, -1, v.team));
    bus.on('flag:changed', (f: any, owner: number) => { if (owner >= 0) this.mark(HL.FLAG_CAPTURE, f.x, f.z, `${f.name} captured`, -1, owner); });
    bus.on('kill', (a: any, v: any) => { if (a && a.isPlayer && v && v !== a && v.kind === 'soldier') this.mark(HL.PLAYER_KILL, v.pos.x, v.pos.z, 'Player kill', a.id, a.team); });
  }

  private makeMeta(): ReplayMeta {
    const g = this.game;
    return { map: g.world ? g.world.map.id : 'island_prime', factions: CONFIG.teams.map((t: any) => t.faction), entitlements: ownedEntitlements(), startedAt: Date.now() };
  }

  /** Clears the recording (restart). */
  reset(): void {
    this.bytes.len = 0; this.nFrames = 0; this.nextT = 0; this.nHl = 0; this.cursor = -1; this.aFrame = -1;
    this.last.clear(); this.q.clear();
    this.stats.frames = 0; this.stats.checkpoints = 0; this.stats.bytes = 0; this.stats.maxFrameBytes = 0; this.stats.recordMs = 0;
    this.meta = this.makeMeta();
  }

  /** Recorded duration (s). */
  get duration(): number { return this.nFrames > 1 ? this.frameT[this.nFrames - 1] - this.frameT[0] : 0; }
  get start(): number { return this.nFrames ? this.frameT[0] : 0; }
  get end(): number { return this.nFrames ? this.frameT[this.nFrames - 1] : 0; }

  /** Records a highlight now. */
  mark(type: number, x: number, z: number, text: string, focus = -1, _team = -1): void {
    if (this.nHl >= MAX_HL) return;
    const i = this.nHl++;
    this.hlT[i] = this.game.time; this.hlType[i] = type; this.hlX[i] = x || 0; this.hlZ[i] = z || 0; this.hlText[i] = text; this.hlFocus[i] = focus;
  }

  /** Called once per simulation step while the match runs. */
  update(time: number): void {
    if (!this.enabled || time < this.nextT - 1e-4) return;
    this.nextT = this.nextT === 0 || time - this.nextT > 1 ? time + FRAME_DT : this.nextT + FRAME_DT;
    const t0 = performance.now();
    this.record(time);
    this.stats.recordMs += performance.now() - t0;
  }

  private record(time: number): void {
    const g = this.game, S = g.soldiers, V = g.vehicles ? g.vehicles.list : [];
    const nS = Math.min(S.length, MAX_SOLDIERS), nV = Math.min(V.length, MAX_VEHICLES);
    if (this.nFrames >= this.frameOff.length) {
      const o = new Uint32Array(this.frameOff.length * 2); o.set(this.frameOff); this.frameOff = o;
      const t = new Float32Array(this.frameT.length * 2); t.set(this.frameT); this.frameT = t;
    }
    const B = this.bytes, L = this.last;
    B.ensure(8 + nS * 9 + nV * 17 + ((nS + 7) >> 3) + ((nV + 7) >> 3));
    const start = B.len;
    this.frameOff[this.nFrames] = start; this.frameT[this.nFrames] = time;
    const check = this.nFrames % CHECKPOINT_FRAMES === 0;
    const b = B.buf;
    let p = B.len;
    b[p++] = check ? K_CHECK : K_DELTA;
    b[p++] = nS & 255; b[p++] = nS >> 8; b[p++] = nV & 255; b[p++] = nV >> 8;
    // Soldiers.
    const bsS = p;
    if (!check) { const nb = (nS + 7) >> 3; b.fill(0, p, p + nb); p += nb; }
    for (let i = 0; i < nS; i++) {
      const s = S[i];
      const qx = c16(Math.round(s.pos.x * POS_Q)), qy = c16(Math.round(s.pos.y * Y_Q)), qz = c16(Math.round(s.pos.z * POS_Q)), qa = qyawOf(s.yaw);
      const fl = (s.alive ? SF.ALIVE : 0) | ((s.stance & 3) << 1) | (s.downed ? SF.DOWNED : 0) | (s.vehicle ? SF.MOUNTED : 0)
        | (s.parachute ? SF.CHUTE : 0) | (s.rappel ? SF.ROPE : 0) | (s.grounded ? 0 : SF.AIRBORNE);
      if (check) {
        b[p++] = qx & 255; b[p++] = (qx >> 8) & 255; b[p++] = qy & 255; b[p++] = (qy >> 8) & 255; b[p++] = qz & 255; b[p++] = (qz >> 8) & 255;
        b[p++] = qa; b[p++] = fl;
      } else {
        const dx = qx - L.sx[i], dz = qz - L.sz[i], dy = qy - L.sy[i];
        let m = 0;
        if (dx || dz) m |= dx >= -127 && dx <= 127 && dz >= -127 && dz <= 127 ? 1 : 2;
        if (dy) m |= dy >= -127 && dy <= 127 ? 4 : 8;
        if (qa !== L.syaw[i]) m |= 16;
        if (fl !== L.sf[i]) m |= 32;
        if (!m) continue;
        b[bsS + (i >> 3)] |= 1 << (i & 7);
        b[p++] = m;
        if (m & 1) { b[p++] = dx & 255; b[p++] = dz & 255; }
        if (m & 2) { b[p++] = qx & 255; b[p++] = (qx >> 8) & 255; b[p++] = qz & 255; b[p++] = (qz >> 8) & 255; }
        if (m & 4) b[p++] = dy & 255;
        if (m & 8) { b[p++] = qy & 255; b[p++] = (qy >> 8) & 255; }
        if (m & 16) b[p++] = qa;
        if (m & 32) b[p++] = fl;
      }
      L.sx[i] = qx; L.sy[i] = qy; L.sz[i] = qz; L.syaw[i] = qa; L.sf[i] = fl;
    }
    // Vehicles.
    const bsV = p;
    if (!check) { const nb = (nV + 7) >> 3; b.fill(0, p, p + nb); p += nb; }
    for (let i = 0; i < nV; i++) {
      const v = V[i], qn = v.quat;
      const qx = c16(Math.round(v.pos.x * POS_Q)), qy = c16(Math.round(v.pos.y * Y_Q)), qz = c16(Math.round(v.pos.z * POS_Q));
      const a = Math.round(qn.x * 127), bq = Math.round(qn.y * 127), c = Math.round(qn.z * 127), d = Math.round(qn.w * 127);
      const fl = v.alive ? 1 : 0, k = i * 4;
      if (check) {
        b[p++] = qx & 255; b[p++] = (qx >> 8) & 255; b[p++] = qy & 255; b[p++] = (qy >> 8) & 255; b[p++] = qz & 255; b[p++] = (qz >> 8) & 255;
        b[p++] = a & 255; b[p++] = bq & 255; b[p++] = c & 255; b[p++] = d & 255; b[p++] = fl;
      } else {
        const dx = qx - L.vx[i], dz = qz - L.vz[i], dy = qy - L.vy[i];
        let m = 0;
        if (dx || dz) m |= dx >= -127 && dx <= 127 && dz >= -127 && dz <= 127 ? 1 : 2;
        if (dy) m |= dy >= -127 && dy <= 127 ? 4 : 8;
        if (a !== L.vq[k] || bq !== L.vq[k + 1] || c !== L.vq[k + 2] || d !== L.vq[k + 3]) m |= 16;
        if (fl !== L.vf[i]) m |= 32;
        if (!m) continue;
        b[bsV + (i >> 3)] |= 1 << (i & 7);
        b[p++] = m;
        if (m & 1) { b[p++] = dx & 255; b[p++] = dz & 255; }
        if (m & 2) { b[p++] = qx & 255; b[p++] = (qx >> 8) & 255; b[p++] = qz & 255; b[p++] = (qz >> 8) & 255; }
        if (m & 4) b[p++] = dy & 255;
        if (m & 8) { b[p++] = qy & 255; b[p++] = (qy >> 8) & 255; }
        if (m & 16) { b[p++] = a & 255; b[p++] = bq & 255; b[p++] = c & 255; b[p++] = d & 255; }
        if (m & 32) b[p++] = fl;
      }
      L.vx[i] = qx; L.vy[i] = qy; L.vz[i] = qz; L.vq[k] = a; L.vq[k + 1] = bq; L.vq[k + 2] = c; L.vq[k + 3] = d; L.vf[i] = fl;
    }
    B.len = p;
    this.nFrames++;
    this.stats.frames = this.nFrames; this.stats.bytes = p;
    if (check) this.stats.checkpoints++;
    if (p - start > this.stats.maxFrameBytes) this.stats.maxFrameBytes = p - start;
  }

  // ---------------------------------------------------------------- decoding

  private decode(k: number): void {
    const b = this.bytes.buf, Q = this.q;
    let p = this.frameOff[k];
    const kind = b[p++];
    const nS = b[p] | (b[p + 1] << 8), nV = b[p + 2] | (b[p + 3] << 8); p += 4;
    Q.nS = nS; Q.nV = nV;
    const i16 = () => { const v = ((b[p] | (b[p + 1] << 8)) << 16) >> 16; p += 2; return v; };
    const i8 = () => (b[p++] << 24) >> 24;
    if (kind === K_CHECK) {
      for (let i = 0; i < nS; i++) { Q.sx[i] = i16(); Q.sy[i] = i16(); Q.sz[i] = i16(); Q.syaw[i] = b[p++]; Q.sf[i] = b[p++]; }
      for (let i = 0; i < nV; i++) { const k4 = i * 4; Q.vx[i] = i16(); Q.vy[i] = i16(); Q.vz[i] = i16(); Q.vq[k4] = i8(); Q.vq[k4 + 1] = i8(); Q.vq[k4 + 2] = i8(); Q.vq[k4 + 3] = i8(); Q.vf[i] = b[p++]; }
    } else {
      const bsS = p; p += (nS + 7) >> 3;
      for (let i = 0; i < nS; i++) {
        if (!(b[bsS + (i >> 3)] & (1 << (i & 7)))) continue;
        const m = b[p++];
        if (m & 1) { Q.sx[i] += i8(); Q.sz[i] += i8(); }
        if (m & 2) { Q.sx[i] = i16(); Q.sz[i] = i16(); }
        if (m & 4) Q.sy[i] += i8();
        if (m & 8) Q.sy[i] = i16();
        if (m & 16) Q.syaw[i] = b[p++];
        if (m & 32) Q.sf[i] = b[p++];
      }
      const bsV = p; p += (nV + 7) >> 3;
      for (let i = 0; i < nV; i++) {
        if (!(b[bsV + (i >> 3)] & (1 << (i & 7)))) continue;
        const m = b[p++], k4 = i * 4;
        if (m & 1) { Q.vx[i] += i8(); Q.vz[i] += i8(); }
        if (m & 2) { Q.vx[i] = i16(); Q.vz[i] = i16(); }
        if (m & 4) Q.vy[i] += i8();
        if (m & 8) Q.vy[i] = i16();
        if (m & 16) { Q.vq[k4] = i8(); Q.vq[k4 + 1] = i8(); Q.vq[k4 + 2] = i8(); Q.vq[k4 + 3] = i8(); }
        if (m & 32) Q.vf[i] = b[p++];
      }
    }
  }

  /** Decodes up to frame k (forward from the cursor, or from the checkpoint at or before k). */
  private decodeTo(k: number): void {
    if (k < this.cursor || k - this.cursor > CHECKPOINT_FRAMES) {
      const ck = k - (k % CHECKPOINT_FRAMES);
      this.decode(ck); this.cursor = ck;
    }
    while (this.cursor < k) this.decode(++this.cursor);
  }

  /** Frame index at or before time t. */
  frameAt(t: number): number {
    let lo = 0, hi = this.nFrames - 1;
    if (hi < 0) return -1;
    if (t <= this.frameT[0]) return 0;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.frameT[mid] <= t) lo = mid; else hi = mid - 1; }
    return lo;
  }

  /** Brings A (frame at or before t) and B (the next one) up to date; returns the blend 0..1 between them. */
  sample(t: number): number {
    const f = this.frameAt(t);
    if (f < 0) return 0;
    const n = this.nFrames;
    if (f !== this.aFrame) {
      if (f === this.aFrame + 1 && this.aFrame >= 0) this.A.copy(this.B);
      else { this.decodeTo(f); this.A.from(this.q); }
      if (f + 1 < n) { this.decodeTo(f + 1); this.B.from(this.q); } else this.B.copy(this.A);
      this.aFrame = f;
    }
    const t0 = this.frameT[f], t1 = f + 1 < n ? this.frameT[f + 1] : t0;
    return t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0;
  }

  /** Index of the first highlight after time t (or -1). */
  nextHighlight(t: number): number { let best = -1; for (let i = 0; i < this.nHl; i++) if (this.hlT[i] > t + 0.5 && (best < 0 || this.hlT[i] < this.hlT[best])) best = i; return best; }
  prevHighlight(t: number): number { let best = -1; for (let i = 0; i < this.nHl; i++) if (this.hlT[i] < t - 6 && (best < 0 || this.hlT[i] > this.hlT[best])) best = i; return best; }

  /** Size projection for a 45-minute match at the current rate (bytes). */
  projected(minutes = 45): number { return this.duration > 0 ? (this.bytes.len / this.duration) * minutes * 60 : 0; }
}

// ================================================================ theater

const _q0 = new THREE.Quaternion(), _q1 = new THREE.Quaternion(), _sock = new Float32Array(3), _look = new THREE.Vector3();
/** Scratch bone matrices for the followed soldier (the renderer skips him so his head does not fill the view). */
const _bones = new Float32Array(BONE_COUNT * 16);
const SPEEDS = [0.25, 0.5, 1, 2, 4, 8];
const ease = (dt: number, tau: number) => 1 - Math.exp(-dt / tau);
const lerpAngle = (a: number, b: number, t: number) => { let d = b - a; d -= Math.round(d / TAU) * TAU; return a + d * t; };

/** Replay viewer: freezes the match, plays the recording back on the live scene, restores everything on exit. */
export class ReplayTheater {
  private readonly game: any;
  private readonly R: ReplaySystem;
  active = false;
  t = 0;
  playing = true;
  speedIdx = 2;
  /** Soldier index followed by the HELMET_CAM (-1: free camera). */
  helmet = -1;
  private prevMode = 'paused';
  private uiT = 0;
  // Snapshot of the live state (allocated once, on first entry).
  private snap: { f: Float64Array; b: Uint8Array; veh: any[]; vf: Float64Array } | null = null;
  private readonly el: Record<string, HTMLElement> = {};
  private markersFor = -1;

  constructor(game: any, replay: ReplaySystem) {
    this.game = game; this.R = replay;
    if (typeof document === 'undefined') return;
    const root = document.createElement('div');
    root.id = 'replay'; root.className = 'hidden';
    root.innerHTML = `<div class="rp-bar"><button data-a="play" type="button">❚❚</button><button data-a="speed" type="button">1×</button>`
      + `<button data-a="prev" type="button" title="Previous highlight">◀◆</button><div class="rp-track"><input data-a="scrub" type="range" min="0" max="1000" value="1000"/><div class="rp-marks"></div></div>`
      + `<button data-a="next" type="button" title="Next highlight">◆▶</button><span class="rp-time">0:00</span>`
      + `<button data-a="helmet" type="button" title="HELMET CAM">HELMET</button><button data-a="clean" type="button" title="Clean Feed">◐</button><button data-a="exit" type="button">EXIT</button></div>`
      + `<div class="rp-hl"></div><button class="rp-restore" data-a="clean" type="button">◐</button>`;
    (document.getElementById('app') || document.body).appendChild(root);
    this.el.root = root;
    for (const k of ['play', 'speed', 'scrub', 'helmet']) this.el[k] = root.querySelector(`[data-a="${k}"]`) as HTMLElement;
    this.el.time = root.querySelector('.rp-time') as HTMLElement;
    this.el.marks = root.querySelector('.rp-marks') as HTMLElement;
    this.el.hl = root.querySelector('.rp-hl') as HTMLElement;
    root.addEventListener('pointerdown', (e) => e.stopPropagation());
    root.addEventListener('click', (e) => {
      const a = (e.target as HTMLElement).closest('[data-a]')?.getAttribute('data-a');
      if (a === 'play') this.playing = !this.playing;
      else if (a === 'speed') this.speedIdx = (this.speedIdx + 1) % SPEEDS.length;
      else if (a === 'prev' || a === 'next') this.jump(a === 'next' ? 1 : -1);
      else if (a === 'helmet') this.toggleHelmet();
      else if (a === 'clean') this.game.hud.toggleCleanFeed();
      else if (a === 'exit') this.exit();
      this.ui(true);
    });
    root.addEventListener('input', (e) => {
      const r = e.target as HTMLInputElement;
      if (r.getAttribute('data-a') !== 'scrub') return;
      this.t = this.R.start + (Number(r.value) / 1000) * this.R.duration;
      this.ui(true);
    });
    window.addEventListener('keydown', (e) => {
      if (!this.active || e.repeat) return;
      if (e.code === 'Escape') this.exit();
      else if (e.code === 'KeyP') this.playing = !this.playing;
      else if (e.code === 'KeyU') this.game.hud.toggleCleanFeed();
      else if (e.code === 'KeyH') this.toggleHelmet();
      else if (e.code === 'BracketRight') this.jump(1);
      else if (e.code === 'BracketLeft') this.jump(-1);
    });
  }

  /** Enters the theater (from the pause menu or the end screen). */
  enter(): boolean {
    const g = this.game, R = this.R;
    if (this.active || R.nFrames < 2) { if (R.nFrames < 2) g.bus.emit('notice', 'Nothing recorded yet'); return false; }
    this.prevMode = g.mode;
    this.saveLive();
    this.active = true;
    g.mode = 'replay';
    g.input.reset(); g.input.enabled = true;
    document.body.classList.add('replay');
    this.el.root && this.el.root.classList.remove('hidden');
    for (const id of ['menu', 'gameover']) document.getElementById(id)?.classList.add('hidden');
    const touch = document.getElementById('touch'); if (touch) touch.style.pointerEvents = 'auto';
    const last = R.prevHighlight(R.end + 10);
    this.t = last >= 0 ? Math.max(R.start, R.hlT[last] - 5) : Math.max(R.start, R.end - 30);
    this.playing = true; this.helmet = -1;
    if (last >= 0) this.lookAt(R.hlX[last], R.hlZ[last]);
    if (!g.freecam.on) g.freecam.toggle(true);
    this.ui(true);
    return true;
  }

  /** Leaves the theater: the live match state comes back exactly as it was. */
  exit(): void {
    const g = this.game;
    if (!this.active) return;
    this.active = false;
    this.restoreLive();
    if (g.freecam.on) g.freecam.toggle(false);
    if (g.hud.cleanFeed) g.hud.toggleCleanFeed(false);
    document.body.classList.remove('replay');
    this.el.root && this.el.root.classList.add('hidden');
    g.input.reset(); g.input.enabled = false;
    g.mode = this.prevMode === 'over' ? 'over' : 'paused';
    if (g.mode === 'over') { document.getElementById('gameover')?.classList.remove('hidden'); const touch = document.getElementById('touch'); if (touch) touch.style.pointerEvents = 'none'; }
    else g.bus.emit('mode', 'paused');
  }

  private saveLive(): void {
    const g = this.game, S = g.soldiers, V = g.vehicles.list;
    if (!this.snap) this.snap = { f: new Float64Array(MAX_SOLDIERS * 7), b: new Uint8Array(MAX_SOLDIERS), veh: new Array(MAX_SOLDIERS).fill(null), vf: new Float64Array(MAX_VEHICLES * 7) };
    const P = this.snap;
    for (let i = 0; i < Math.min(S.length, MAX_SOLDIERS); i++) {
      const s = S[i], o = i * 7;
      P.f[o] = s.pos.x; P.f[o + 1] = s.pos.y; P.f[o + 2] = s.pos.z; P.f[o + 3] = s.yaw; P.f[o + 4] = s.speed; P.f[o + 5] = s.walkPhase; P.f[o + 6] = s.stance;
      P.b[i] = (s.alive ? 1 : 0) | (s.downed ? 2 : 0) | (s.parachute ? 4 : 0) | (s.rappel ? 8 : 0) | (s.grounded ? 16 : 0) | (s.sprinting ? 32 : 0);
      P.veh[i] = s.vehicle;
    }
    for (let i = 0; i < Math.min(V.length, MAX_VEHICLES); i++) {
      const v = V[i], o = i * 7;
      P.vf[o] = v.pos.x; P.vf[o + 1] = v.pos.y; P.vf[o + 2] = v.pos.z; P.vf[o + 3] = v.quat.x; P.vf[o + 4] = v.quat.y; P.vf[o + 5] = v.quat.z; P.vf[o + 6] = v.quat.w;
    }
  }

  private restoreLive(): void {
    const g = this.game, S = g.soldiers, V = g.vehicles.list, P = this.snap;
    if (!P) return;
    for (let i = 0; i < Math.min(S.length, MAX_SOLDIERS); i++) {
      const s = S[i], o = i * 7, b = P.b[i];
      s.pos.set(P.f[o], P.f[o + 1], P.f[o + 2]); s.yaw = P.f[o + 3]; s.speed = P.f[o + 4]; s.walkPhase = P.f[o + 5]; s.stance = P.f[o + 6];
      s.alive = !!(b & 1); s.downed = !!(b & 2); s.parachute = !!(b & 4); s.rappel = !!(b & 8); s.grounded = !!(b & 16); s.sprinting = !!(b & 32);
      s.vehicle = P.veh[i]; P.veh[i] = null; s.poseT = -1;
    }
    for (let i = 0; i < Math.min(V.length, MAX_VEHICLES); i++) {
      const v = V[i], o = i * 7;
      v.pos.set(P.vf[o], P.vf[o + 1], P.vf[o + 2]); v.quat.set(P.vf[o + 3], P.vf[o + 4], P.vf[o + 5], P.vf[o + 6]);
      if (v._syncVisual) v._syncVisual();
    }
  }

  /** Per frame while active (the simulation is frozen). */
  view(dt: number): void {
    const g = this.game, R = this.R;
    g.input.update();
    if (g.input.take && g.input.take('freecam') && this.helmet >= 0) this.helmet = -1;
    if (this.playing) {
      this.t += dt * SPEEDS[this.speedIdx];
      if (this.t >= R.end) { this.t = R.end; this.playing = false; }
    }
    const alpha = R.sample(this.t);
    this.apply(alpha, dt);
    const cam = g.render.camera;
    if (this.helmet >= 0) this.helmetCam(dt); else g.freecam.update(dt);
    g.chunks.update(dt, cam.position);
    g.soldierRenderer.update(dt, cam, this.helmet >= 0 ? g.soldiers[this.helmet] : null);
    this.uiT -= dt;
    if (this.uiT <= 0) this.ui(false);
  }

  /** Writes the interpolated frame into the soldiers and vehicle visuals. */
  private apply(a: number, dt: number): void {
    const g = this.game, S = g.soldiers, V = g.vehicles.list, A = this.R.A, B = this.R.B;
    const nS = Math.min(A.nS, S.length);
    for (let i = 0; i < nS; i++) {
      const s = S[i], f = a < 0.5 ? A.sf[i] : B.sf[i];
      s.vehicle = null;
      if (!(f & SF.ALIVE) || (f & SF.MOUNTED)) { s.alive = false; continue; }
      const o = i * 4;
      const x = A.s[o] + (B.s[o] - A.s[o]) * a, y = A.s[o + 1] + (B.s[o + 1] - A.s[o + 1]) * a, z = A.s[o + 2] + (B.s[o + 2] - A.s[o + 2]) * a;
      const sp = Math.hypot(B.s[o] - A.s[o], B.s[o + 2] - A.s[o + 2]) / FRAME_DT;
      s.alive = true;
      s.pos.set(x, y, z); s.yaw = lerpAngle(A.s[o + 3], B.s[o + 3], a);
      s.speed = sp > 25 ? 0 : sp; s.sprinting = sp > 5.4;
      s.walkPhase += s.speed * dt * SPEEDS[this.speedIdx] * 2.1 * (this.playing ? 1 : 0);
      s.stance = (f & SF.STANCE) >> 1; s.downed = !!(f & SF.DOWNED); s.parachute = !!(f & SF.CHUTE); s.rappel = !!(f & SF.ROPE); s.grounded = !(f & SF.AIRBORNE);
    }
    for (let i = nS; i < S.length; i++) { S[i].alive = false; S[i].vehicle = null; }
    const nV = Math.min(A.nV, V.length);
    for (let i = 0; i < nV; i++) {
      const v = V[i], o = i * 7;
      v.pos.set(A.v[o] + (B.v[o] - A.v[o]) * a, A.v[o + 1] + (B.v[o + 1] - A.v[o + 1]) * a, A.v[o + 2] + (B.v[o + 2] - A.v[o + 2]) * a);
      _q0.set(A.v[o + 3], A.v[o + 4], A.v[o + 5], A.v[o + 6]); _q1.set(B.v[o + 3], B.v[o + 4], B.v[o + 5], B.v[o + 6]);
      v.quat.slerpQuaternions(_q0, _q1, a);
      if (v._syncVisual) v._syncVisual();
    }
  }

  /** HELMET_CAM hook: the camera rides the followed soldier's HELMET_CAM_MOUNT socket (damped), looking where he faces. */
  helmetPose(i: number, out: THREE.Vector3): THREE.Vector3 {
    const g = this.game, s = g.soldiers[i], R = g.soldierRenderer, team = R && R.teams ? R.teams[s.team] : null;
    if (team && team.faction) {
      poseSoldier(s, team.faction, R._time, _bones, 0);
      socketWorld(_bones, 0, Socket.HELMET_CAM_MOUNT, _sock);
      if (Number.isFinite(_sock[0]) && Math.hypot(_sock[0] - s.pos.x, _sock[2] - s.pos.z) < 3) return out.set(_sock[0], _sock[1], _sock[2]);
    }
    return s.eye(out);
  }

  private helmetCam(dt: number): void {
    const g = this.game, s = g.soldiers[this.helmet], cam = g.render.camera;
    if (!s || !s.alive) { this.helmet = -1; return; }
    this.helmetPose(this.helmet, _look);
    const k = ease(dt, 0.1);
    cam.position.x += (_look.x - cam.position.x) * k; cam.position.y += (_look.y - cam.position.y) * k; cam.position.z += (_look.z - cam.position.z) * k;
    const fc = g.freecam;
    fc.yaw = fc.tYaw = lerpAngle(fc.yaw, s.yaw + Math.PI, ease(dt, 0.15));
    fc.pitch = fc.tPitch = fc.pitch + (-(s.pitch || 0) * 0.6 - fc.pitch) * ease(dt, 0.2);
    cam.rotation.set(fc.pitch, fc.yaw, 0, 'YXZ');
  }

  /** HELMET on: the soldier nearest the view's centre; off: back to the free camera. */
  toggleHelmet(): void {
    if (this.helmet >= 0) { this.helmet = -1; return; }
    const g = this.game, cam = g.render.camera, S = g.soldiers;
    const fx = -Math.sin(g.freecam.yaw), fz = -Math.cos(g.freecam.yaw);
    let best = -1, bs = -1e9;
    for (let i = 0; i < S.length; i++) {
      const s = S[i];
      if (!s.alive) continue;
      const dx = s.pos.x - cam.position.x, dz = s.pos.z - cam.position.z, d = Math.hypot(dx, dz);
      if (d < 1 || d > 400) continue;
      const score = (dx * fx + dz * fz) / d - d / 400;
      if (score > bs) { bs = score; best = i; }
    }
    this.helmet = best;
    if (best < 0) g.bus.emit('notice', 'No soldier in view');
  }

  /** Jumps to the next / previous highlight (5 s before it) and frames it. */
  jump(dir: number): void {
    const R = this.R, i = dir > 0 ? R.nextHighlight(this.t + 5) : R.prevHighlight(this.t);
    if (i < 0) return;
    this.t = Math.max(R.start, R.hlT[i] - 5); this.playing = true;
    if (R.hlFocus[i] >= 0 && R.hlType[i] === HL.PLAYER_KILL) this.helmet = R.hlFocus[i];
    else { this.helmet = -1; this.lookAt(R.hlX[i], R.hlZ[i]); }
  }

  private lookAt(x: number, z: number): void {
    const g = this.game, cam = g.render.camera, T = g.map.terrain, fc = g.freecam;
    const gy = T.height(x, z);
    cam.position.set(x + 45, Math.max(gy, T.height(x + 45, z + 45)) + 32, z + 45);
    const dx = x - cam.position.x, dz = z - cam.position.z, dy = gy + 2 - cam.position.y;
    fc.yaw = fc.tYaw = Math.atan2(-dx, -dz); fc.pitch = fc.tPitch = Math.atan2(dy, Math.hypot(dx, dz));
    fc.vx = fc.vy = fc.vz = 0;
    cam.rotation.set(fc.pitch, fc.yaw, 0, 'YXZ');
  }

  private ui(force: boolean): void {
    const R = this.R, el = this.el;
    if (!el.root) return;
    this.uiT = 0.1;
    const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    el.play.textContent = this.playing ? '❚❚' : '▶';
    el.speed.textContent = `${SPEEDS[this.speedIdx]}×`;
    el.helmet.classList.toggle('on', this.helmet >= 0);
    el.time.textContent = `${fmt(this.t - R.start)} / ${fmt(R.duration)}`;
    if (document.activeElement !== el.scrub) (el.scrub as HTMLInputElement).value = String(R.duration > 0 ? Math.round(((this.t - R.start) / R.duration) * 1000) : 1000);
    if (force || this.markersFor !== R.nHl) {
      this.markersFor = R.nHl;
      let h = '';
      for (let i = 0; i < R.nHl; i++) h += `<i class="hl${R.hlType[i]}" style="left:${R.duration > 0 ? (((R.hlT[i] - R.start) / R.duration) * 100).toFixed(2) : 0}%" title="${HL_NAMES[R.hlType[i]]}"></i>`;
      el.marks.innerHTML = h;
    }
    let near = -1;
    for (let i = 0; i < R.nHl; i++) if (Math.abs(R.hlT[i] - this.t) < 6 && (near < 0 || Math.abs(R.hlT[i] - this.t) < Math.abs(R.hlT[near] - this.t))) near = i;
    el.hl.textContent = near >= 0 ? `◆ ${HL_NAMES[R.hlType[near]]} — ${R.hlText[near]}` : '';
  }
}
