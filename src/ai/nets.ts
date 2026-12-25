import { settle } from '../core/shape.ts';
/**
 * Diegetic radio nets (Milestone 4): the air net and the ground vehicle net carry structured, typed packets —
 * never spoken lines and never on-screen text (the visual radio UI is quarantined to MM1; ?debug shows the tower
 * log). Each packet is heard as a short squelch at the sender. Fixed ring buffers (typed arrays), allocated once.
 */

export const NetType = { MAYDAY: 0, RECON: 1, SEAD: 2, MEDEVAC: 3, SMOKE_MARK: 4, RESUPPLY_REQ: 5, ESCORT_REQ: 6, CSAR: 7 } as const;
export const NET_TYPE_NAMES = ['MAYDAY', 'RECON', 'SEAD', 'MEDEVAC', 'SMOKE_MARK', 'RESUPPLY_REQ', 'ESCORT_REQ', 'CSAR'];
const CAP = 64;

export class TacticalNet {
  readonly name: string;
  readonly T = NetType;
  readonly type = new Int8Array(CAP).fill(-1);
  readonly team = new Int8Array(CAP);
  readonly sender = new Int32Array(CAP);
  readonly subject = new Int32Array(CAP);
  readonly x = new Float32Array(CAP);
  readonly z = new Float32Array(CAP);
  readonly priority = new Uint8Array(CAP);
  readonly time = new Float32Array(CAP);
  /** Claimed by (soldier / vehicle id, -1 open). */
  readonly claim = new Int32Array(CAP).fill(-1);
  private head = 0;
  readonly stats = { sent: new Array(8).fill(0), claimed: new Array(8).fill(0) };
  /** Squelch hook (audio): called with the sender position. */
  squelch: ((x: number, z: number, team: number) => void) | null = null;

  constructor(name: string) { this.name = name;
    settle(this, [], ['_shown']);
  }

  send(type: number, team: number, sender: number, subject: number, x: number, z: number, priority: number, time: number): number {
    // One live packet per (type, subject): a repeat refreshes it.
    for (let i = 0; i < CAP; i++) if (this.type[i] === type && this.team[i] === team && this.subject[i] === subject && subject >= 0 && time - this.time[i] < 30) {
      this.x[i] = x; this.z[i] = z; this.time[i] = time; this.priority[i] = Math.max(this.priority[i], priority);
      return i;
    }
    const i = this.head; this.head = (this.head + 1) % CAP;
    this.type[i] = type; this.team[i] = team; this.sender[i] = sender; this.subject[i] = subject;
    this.x[i] = x; this.z[i] = z; this.priority[i] = priority; this.time[i] = time; this.claim[i] = -1;
    this.stats.sent[type]++;
    if (this.squelch) this.squelch(x, z, team);
    return i;
  }

  /** Best open packet of a type for a side within range of (x, z) and younger than maxAge; -1 none. */
  best(type: number, team: number, x: number, z: number, range: number, time: number, maxAge = 60): number {
    let bi = -1, bs = -1e9;
    for (let i = 0; i < CAP; i++) {
      if (this.type[i] !== type || this.team[i] !== team || this.claim[i] !== -1 || time - this.time[i] > maxAge) continue;
      const d = Math.hypot(this.x[i] - x, this.z[i] - z);
      if (d > range) continue;
      const s = this.priority[i] * 1000 - d;
      if (s > bs) { bs = s; bi = i; }
    }
    return bi;
  }

  /** Marks a packet answered by `who` (a negative id: nobody could; it stays closed). */
  take(i: number, who: number): void { if (i >= 0 && this.claim[i] === -1) { this.claim[i] = who; if (who >= 0) this.stats.claimed[this.type[i]]++; } }

  /** Ends a packet (handled / no longer relevant). */
  close(i: number): void { if (i >= 0) this.type[i] = -1; }

  summary(): Record<string, string> {
    const o: Record<string, string> = {};
    for (let t = 0; t < NET_TYPE_NAMES.length; t++) if (this.stats.sent[t]) o[NET_TYPE_NAMES[t]] = `${this.stats.sent[t]} sent, ${this.stats.claimed[t]} answered`;
    return o;
  }
}
