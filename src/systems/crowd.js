/**
 * Soldier-to-soldier collision: a separation pass after the kinematic step, so bots do not walk through or stand
 * inside one another. A hashed 1.2 m cell grid (fixed tables, no allocation) finds the pairs; overlapping pairs are
 * pushed apart along the line between them, shared by how free each one is to move (a casualty on the ground, a
 * prone man or someone climbing into a vehicle stays put; the human gives way less than a bot).
 */
const CELL = 1.2, TABLE = 4096, MASK = TABLE - 1;
/** Body radius standing / crouched and lying (a prone body is long: treated as a wider disc around its middle). */
const R_UP = 0.3, R_PRONE = 0.55;

export class Crowd {
  /** @param {number} capacity soldiers */
  constructor(capacity) {
    this.head = new Int32Array(TABLE);
    /** Someone in this bucket can be moved (a crew at its stations, casualties and prisoners stay put: nothing to do among them). */
    this.free = new Uint8Array(TABLE);
    this.gives = new Float32Array(capacity);
    this.next = new Int32Array(capacity);
    this.cx = new Int32Array(capacity);
    this.cz = new Int32Array(capacity);
    /** Separation pushes applied in the last pass (telemetry / tests). */
    this.pushes = 0;
  }

  /** @param {import('../entities/soldier.js').Soldier[]} soldiers */
  update(soldiers) {
    const head = this.head, next = this.next, CX = this.cx, CZ = this.cz, n = soldiers.length;
    const free = this.free, gives = this.gives;
    head.fill(-1); free.fill(0);
    for (let i = 0; i < n; i++) {
      const s = soldiers[i];
      if (!s.alive || s.vehicle || s.transT > 0 || !s.grounded || s.parachute || s.rappel) { CX[i] = 0x7fffffff; continue; }
      const cx = Math.floor(s.pos.x / CELL), cz = Math.floor(s.pos.z / CELL);
      CX[i] = cx; CZ[i] = cz;
      const h = (Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) & MASK;
      next[i] = head[h]; head[h] = i;
      if ((gives[i] = mobility(s)) > 0) free[h] = 1;
    }
    let pushes = 0;
    for (let i = 0; i < n; i++) {
      const cx = CX[i];
      if (cx === 0x7fffffff) continue;
      const a = soldiers[i], cz = CZ[i];
      const ra = a.stance === 2 || a.downed ? R_PRONE : R_UP, fixed = gives[i] <= 0;
      for (let oz = -1; oz <= 1; oz++) for (let ox = -1, hz = Math.imul(cz + oz, 19349663); ox <= 1; ox++) {
        const h = (Math.imul(cx + ox, 73856093) ^ hz) & MASK;
        // (a bucket lists its men from the highest number down: at the first one not above this man's there is none left to look at)
        let j = head[h];
        if (j <= i || (fixed && !free[h])) continue;
        for (; j > i; j = next[j]) {
          if (CX[j] !== cx + ox || CZ[j] !== cz + oz) continue;
          const b = soldiers[j];
          if (Math.abs(a.pos.y - b.pos.y) > 1.4) continue;
          const rb = b.stance === 2 || b.downed ? R_PRONE : R_UP, min = ra + rb;
          let dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
          const d2 = dx * dx + dz * dz;
          if (d2 >= min * min) continue;
          let d = Math.sqrt(d2);
          if (d < 1e-4) { dx = Math.sin(i * 2.399) * 1e-4; dz = Math.cos(i * 2.399) * 1e-4; d = 1e-4; } // exactly on top: split by id
          const wa = gives[i], wb = gives[j], w = wa + wb;
          if (w <= 0) continue;
          // (half the overlap per step: settles over a few frames without jitter)
          const k = (min - Math.min(d, min)) * 0.5 / d;
          a.pos.x -= dx * k * wa / w; a.pos.z -= dz * k * wa / w;
          b.pos.x += dx * k * wb / w; b.pos.z += dz * k * wb / w;
          pushes++;
        }
      }
    }
    this.pushes = pushes;
  }
}

/** How freely a soldier gives way (0 = immovable). */
function mobility(s) {
  if (s.downed || s.bodyDown || s.pow) return 0;
  if (s.stance === 2) return 0.25;
  return s.isPlayer ? 0.35 : 1;
}
