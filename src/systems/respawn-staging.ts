/**
 * M2-5 Respawn staging: base reinforcements move in waves.
 *
 *  - A bot who would respawn at his HQ joins his side's forming wave: he appears in formation in the base
 *    complex's staging hangar (the transport hangar's side bay; else a barracks spawn point) and stands for the loadout check (6 s at least).
 *  - The wave launches with ≥ WAVE_MIN men, or once its first man has waited WAVE_MAX_WAIT. Its drop zone (DZ) is the
 *    squad objective of most of its men (else the side's front-line flag).
 *      · DZ within GROUND_RANGE of the base: the wave walks out (released from the hold).
 *      · Farther, an uncontested DZ: a mass paratroop wave — the side's transport (Il-212 / PAN-27J) crosses the DZ at
 *        300 m and the men jump in a stick (one every 0.3 s), under canopy.
 *      · A DZ under an enemy SPAAG / SAM umbrella (within SAM_R / SPAAG_R of a live one): the transport would be shot down,
 *        so the base helicopter (Mi-17 / PHUT-60) runs them in low and they fast-rope from 25 m.
 *  Boarded men are off the map (not dead: no casualty, no event) until they leave the aircraft. The aircraft are
 *  cosmetic flyover models, one of each per side, built once. Player respawns are untouched.
 */
import { CONFIG } from '../core/config.js';
import { VEHICLE_DEFS } from '../entities/vehicle-defs.js';
import { buildVehicleVisual } from '../entities/vehicle-visual.js';

const WAVE_MIN = 8, WAVE_MAX_WAIT = 22, LOADOUT_CHECK = 6, GROUND_RANGE = 650;
/** Umbrella radius (m) a live enemy SAM / SPAAG throws over a DZ (scaled to the 2.3 km theatre). */
const SAM_R = 800, SPAAG_R = 550;
const PLANE_ALT = 300, PLANE_SPEED = 85, HELI_ALT = 25, HELI_SPEED = 55, STICK_DT = 0.3, ROPE_DT = 0.55;
const MAX_WAVE = 24;
export const Insert = { NONE: 0, GROUND: 1, PARA: 2, HELO: 3 } as const;
export const INSERT_NAMES = ['', 'GROUND', 'PARATROOP', 'HELO'];
/** Transport per faction: [fixed-wing (paratroops), base helicopter (fast-rope)]. */
const TRANSPORT: Record<string, [string, string]> = { torsa: ['transportplane', 'gunship'], pampalona: ['pan27j', 'phut60'] };

interface Flight {
  phase: number;          // 0 idle, 1 forming, 2 inbound, 3 dropping, 4 outbound
  kind: number;           // Insert
  members: Int16Array; n: number; dropped: number;
  t0: number; nextDrop: number;
  dzX: number; dzZ: number; x: number; y: number; z: number; yaw: number;
  visual: any; heli: any; plane: any;
}

export class RespawnStaging {
  readonly flights: Flight[] = [];
  stats = { queued: 0, waves: 0, ground: 0, para: 0, helo: 0, contested: 0, dropped: 0, maxWave: 0 };
  /** The last launch per side, for the HUD / radio. */
  last: string[] = ['', ''];

  private readonly game: any;
  constructor(game: any) {
    this.game = game;
    for (let t = 0; t < 2; t++) {
      const fac = CONFIG.teams[t] ? CONFIG.teams[t].faction : 'pampalona', keys = TRANSPORT[fac] || TRANSPORT.pampalona;
      const mk = (key: string) => {
        const def = VEHICLE_DEFS[key];
        if (!def || typeof document === 'undefined') return null;
        try {
          const v = buildVehicleVisual(def, t, game.render.setupMaterial);
          v.root.visible = false; v.root.matrixAutoUpdate = true;
          game.render.scene.add(v.root);
          return v;
        } catch { return null; }
      };
      this.flights.push({ phase: 0, kind: 0, members: new Int16Array(MAX_WAVE), n: 0, dropped: 0, t0: 0, nextDrop: 0, dzX: 0, dzZ: 0, x: 0, y: 0, z: 0, yaw: 0, visual: null, plane: mk(keys[0]), heli: mk(keys[1]) });
    }
  }

  reset(): void {
    for (const f of this.flights) { this.release(f); f.phase = 0; f.n = 0; if (f.plane) f.plane.root.visible = false; if (f.heli) f.heli.root.visible = false; }
  }

  /**
   * game.spawnSoldier, for a man about to respawn at his base: joins the forming wave (spawned in the staging
   * formation, held for the loadout check). Returns true when handled here.
   */
  intercept(s: any, base: any): boolean {
    if (s.isPlayer || !s.ai || !s.everSpawned || s.reserve || s.cls === 5 || s.cls === 6 || s.team > 1) return false;
    const f = this.flights[s.team];
    if (!f || f.phase >= 2 || f.n >= MAX_WAVE) return false;
    const g = this.game, time = g.time;
    if (f.phase === 0) { f.phase = 1; f.n = 0; f.t0 = time; }
    const k = f.n;
    f.members[f.n++] = s.id;
    // Formation in the staging hangar bay: files of four, a metre apart, facing the doors (else about a barracks
    // spawn point).
    const col = k % 4, row = Math.floor(k / 4);
    let x: number, z: number, face: number;
    const st = base.staging;
    if (st) {
      x = st.x + st.rx * col - st.fx * row * 1.1; z = st.z + st.rz * col - st.fz * row * 1.1; face = st.yaw;
    } else {
      const sp = base.spawnPoints && base.spawnPoints.length ? base.spawnPoints[(f.t0 * 7 | 0) % base.spawnPoints.length] : base.infantry;
      face = Math.atan2(-sp.x, -sp.z);
      const c = Math.cos(face), sn = Math.sin(face), cc = col - 1.5;
      x = sp.x + cc * 0.9 * c - row * 0.9 * sn; z = sp.z - cc * 0.9 * sn - row * 0.9 * c;
    }
    s.spawn(x, g.map.terrain.baseHeight(x, z), z, face);
    s.downed = false; s.pow = 0; s.everSpawned = true; s.stageHold = time + LOADOUT_CHECK;
    if (s.ai) s.ai.reset();
    g.bus.emit('spawn', s);
    this.stats.queued++;
    return true;
  }

  /** Every simulation step. */
  update(dt: number): void {
    const g = this.game, time = g.time;
    for (let t = 0; t < this.flights.length; t++) {
      const f = this.flights[t];
      if (f.phase === 1) {
        // Forming: launch when the stick is big enough, or the first man has waited long enough (loadout checked).
        if (f.n >= WAVE_MIN || (f.n > 0 && time - f.t0 >= WAVE_MAX_WAIT)) this.launch(f, t);
        continue;
      }
      if (f.phase >= 2) this.fly(f, t, dt);
    }
  }

  private launch(f: Flight, team: number): void {
    const g = this.game, time = g.time, base = g.map.bases[team];
    // Every man must have finished his loadout check.
    for (let i = 0; i < f.n; i++) if (g.soldiers[f.members[i]].stageHold > time) return;
    // DZ: the objective most of the stick is heading for, else the front-line flag of ours.
    let dz: any = null, votes = 0;
    for (let i = 0; i < f.n; i++) {
      const q = g.soldiers[f.members[i]].squad, o = q ? q.objective : null;
      if (!o || o.base) continue;
      let c = 0;
      for (let j = 0; j < f.n; j++) { const qj = g.soldiers[f.members[j]].squad; if (qj && qj.objective === o) c++; }
      if (c > votes) { votes = c; dz = o; }
    }
    if (!dz) dz = this.frontFlag(team);
    const bx = base.infantry ? base.infantry.x : base.x, bz = base.infantry ? base.infantry.z : base.z;
    const d = dz ? Math.hypot(dz.x - bx, dz.z - bz) : 0;
    this.stats.waves++; this.stats.maxWave = Math.max(this.stats.maxWave, f.n);
    if (!dz || d < GROUND_RANGE) { f.kind = Insert.GROUND; this.stats.ground++; this.release(f); this.note(team, f, 'GROUND', dz); f.phase = 0; f.n = 0; return; }
    const contested = this.contested(team, dz.x, dz.z);
    f.kind = contested ? Insert.HELO : Insert.PARA;
    if (contested) this.stats.contested++;
    const vis = contested ? f.heli : f.plane;
    if (!vis) { f.kind = Insert.GROUND; this.stats.ground++; this.release(f); f.phase = 0; f.n = 0; return; }
    if (contested) this.stats.helo++; else this.stats.para++;
    // Board: the stick leaves the map (no casualty) until it jumps / ropes.
    for (let i = 0; i < f.n; i++) {
      const s = g.soldiers[f.members[i]];
      if (s.vehicle) s.vehicle.exit(s);
      s.alive = false; s.respawnTimer = Infinity; s.staged = 2; s.stageHold = 0;
    }
    f.dzX = dz.x + (Math.random() - 0.5) * 30; f.dzZ = dz.z + (Math.random() - 0.5) * 30;
    // Inbound: the plane from beyond the base at altitude, the helicopter from the base pad.
    f.yaw = Math.atan2(f.dzX - bx, f.dzZ - bz);
    const back = contested ? 0 : 900;
    f.x = bx - Math.sin(f.yaw) * back; f.z = bz - Math.cos(f.yaw) * back;
    const gy = Math.max(g.map.terrain.baseHeight(f.x, f.z), CONFIG.world.waterLevel);
    f.y = gy + (contested ? 40 : PLANE_ALT);
    f.visual = vis; vis.root.visible = true;
    f.phase = 2; f.dropped = 0; f.nextDrop = 0;
    this.note(team, f, contested ? 'HELO (DZ under SAM / SPAAG cover)' : 'PARATROOP', dz);
  }

  private fly(f: Flight, team: number, dt: number): void {
    const g = this.game, time = g.time, T = g.map.terrain, vis = f.visual;
    const heli = f.kind === Insert.HELO;
    const dx = f.dzX - f.x, dz = f.dzZ - f.z, dist = Math.hypot(dx, dz);
    const gy = Math.max(T.baseHeight(f.x, f.z), CONFIG.world.waterLevel);
    if (f.phase === 2) {
      const sp = heli ? HELI_SPEED * Math.min(1, dist / 120 + 0.15) : PLANE_SPEED;
      if (heli) f.yaw = Math.atan2(dx, dz);
      f.x += Math.sin(f.yaw) * sp * dt; f.z += Math.cos(f.yaw) * sp * dt;
      const tgtY = gy + (heli ? (dist < 60 ? HELI_ALT : 60) : PLANE_ALT);
      f.y += (tgtY - f.y) * Math.min(1, dt * (heli ? 1.2 : 0.5));
      if ((heli && dist < 8 && Math.abs(f.y - (gy + HELI_ALT)) < 4) || (!heli && dist < 180)) { f.phase = 3; f.nextDrop = time; }
    } else if (f.phase === 3) {
      if (!heli) { f.x += Math.sin(f.yaw) * PLANE_SPEED * dt; f.z += Math.cos(f.yaw) * PLANE_SPEED * dt; }
      while (f.dropped < f.n && time >= f.nextDrop) {
        const s = g.soldiers[f.members[f.dropped++]];
        f.nextDrop += heli ? ROPE_DT : STICK_DT;
        if (s.alive || s.staged !== 2) continue;
        // Out of the door: behind the plane under canopy, or down the rope from the hovering helicopter.
        const ox = f.x - Math.sin(f.yaw) * (heli ? 1 : 8), oz = f.z - Math.cos(f.yaw) * (heli ? 1 : 8);
        s.staged = 0;
        s.spawn(ox, f.y - (heli ? 1 : 3), oz, f.yaw);
        s.grounded = false; s.velY = 0;
        if (heli) s.rappel = true; else s.parachute = true;
        s.downed = false; s.pow = 0; s.everSpawned = true; s.respawnTimer = 0;
        if (s.ai) s.ai.reset();
        g.bus.emit('spawn', s);
        this.stats.dropped++;
      }
      if (f.dropped >= f.n) { f.phase = 4; f.t0 = time; }
    } else {
      // Outbound: climb away and leave the map.
      if (heli) { f.yaw += dt * 0.4; f.y += dt * 8; }
      f.x += Math.sin(f.yaw) * (heli ? HELI_SPEED : PLANE_SPEED) * dt; f.z += Math.cos(f.yaw) * (heli ? HELI_SPEED : PLANE_SPEED) * dt;
      if (time - f.t0 > 25 || Math.abs(f.x) > T.seaHalf || Math.abs(f.z) > T.seaHalf) { vis.root.visible = false; f.phase = 0; f.n = 0; f.visual = null; return; }
    }
    vis.root.position.set(f.x, f.y, f.z);
    vis.root.rotation.set(heli && f.phase === 2 ? 0.12 : 0, f.yaw, 0);
    for (let k = 0; k < vis.rotors.length; k++) { const r = vis.rotors[k], a = 40 * r.rate * r.dir * dt; if (r.axis === 'y') r.node.rotation.y += a; else if (r.axis === 'z') r.node.rotation.z += a; else r.node.rotation.x += a; }
  }

  /** Releases a held stick (ground waves): the loadout check is over, they move out. */
  private release(f: Flight): void {
    const g = this.game;
    for (let i = 0; i < f.n; i++) {
      const s = g.soldiers[f.members[i]];
      if (!s) continue;
      s.stageHold = 0;
      // Anyone still aboard a cosmetic transport when it is cancelled respawns normally.
      if (s.staged === 2) { s.staged = 0; s.respawnTimer = 0.5; }
    }
  }

  /** Is (x, z) under a live enemy SPAAG / SAM umbrella? */
  contested(team: number, x: number, z: number): boolean {
    for (const v of this.game.vehicles.list) {
      if (!v.alive || v.def.role !== 'aa' || v.def.type === 'radar') continue;
      if (v.team === team || v.team < 0) continue;
      const r = v.def.type === 'sam' ? SAM_R : SPAAG_R;
      if ((v.pos.x - x) ** 2 + (v.pos.z - z) ** 2 < r * r) return true;
    }
    return false;
  }

  /** Our flag nearest to a flag we do not hold. */
  private frontFlag(team: number): any {
    const flags = this.game.capture.flags;
    let best = null, bd = 1e12;
    for (const f of flags) {
      if (f.owner !== team || f.base) continue;
      for (const o of flags) if (o.owner !== team) { const d = (f.x - o.x) ** 2 + (f.z - o.z) ** 2; if (d < bd) { bd = d; best = f; } }
    }
    return best;
  }

  private note(team: number, f: Flight, how: string, dz: any): void {
    const g = this.game, R = g.radioDialogue;
    this.last[team] = `${how} wave of ${f.n}${dz && dz.name ? ` to ${dz.name}` : ''}`;
    if (R) R.line(team, 4 /* HQ */, 0, 0, 'HQ', dz ? dz.x : 0, dz ? dz.z : 0, `HQ: reinforcement ${this.last[team]} — loadout checked, moving.`);
  }
}
