/**
 * M2-6 Conversational bot dialogue: short call-and-answer exchanges between soldiers who actually share the moment,
 * written into the M1 radio rings (game.radioDialogue) as phrase lines — never a second radio.
 *
 * Triggers (all real events):
 *  - a squadmate is hit (combat.damageSoldier): the nearest mate — his battle buddy / sworn brother first, in a more
 *    personal voice — calls it, and the wounded man answers once his state is known (still in it / down, medic);
 *  - reloading under suppression: "cover me", a mate answers that he is covering;
 *  - a breaching charge set (field-ops BREACH_WALL): the breacher calls it, the stack answers;
 *  - bonds (src/systems/social.js): SAVIOR — the man dragged out, revived or saved thanks the mate who did it and he
 *    answers; LIFE_DEBT — when that gratitude makes them sworn; VENGEANCE — a buddy seen killed, the survivor swears
 *    to pay it back and a mate tries to hold him;
 *  - a flag taken: the squad leader on the point tells them to dig in (FLAG).
 * Channels: CREW when both men share a vehicle, SPF for special-forces squads, FLAG for the point, SQUAD between
 * squadmates, INF across squads.
 *
 * Non-clutter: only the player's side, within earshot (the player's squad, or 350 m of him); one line per man per
 * 18 s, per squad per 6 s, at most one pending answer per man; a side-wide budget (3, one more every 4 s) that only
 * bond lines may overdraw. All state is typed arrays; lines carry string references (names), assembled lazily.
 */
import { settle } from '../core/shape.ts';
import { RCh, Sev, Ph, LF } from './radio-dialogue.ts';
import { Role } from './roles.ts';
import { BondTier } from './social.ts';

export const Talk = {
  MATE_HIT: 0, BUDDY_HIT: 1, RELOAD: 2, BREACH: 3, THANKS: 4, LIFE_DEBT: 5, VENGE: 6, FLAG: 7,
} as const;
export const TALK_NAMES = ['MATE_HIT', 'BUDDY_HIT', 'RELOAD', 'BREACH', 'THANKS', 'LIFE_DEBT', 'VENGEANCE', 'FLAG'] as const;
/** Opening phrase and answering phrase per exchange (−1: the answer is chosen when it is due). */
const OPEN = [Ph.MATE_HIT, Ph.BUDDY_HIT, Ph.RELOAD, Ph.BREACH, Ph.THANKS, Ph.LIFE_DEBT, Ph.VENGE, Ph.FLAG_TAKE];
const ANSWER = [-1, -1, Ph.COVER, Ph.BREACH_ACK, Ph.WELCOME, Ph.WELCOME, Ph.VENGE_ACK, Ph.FLAG_ACK];
/** Bond exchanges overdraw the side budget. */
const BOND = [false, true, false, false, true, true, true, false];

const MAN_COOL = 18, SQUAD_COOL = 6, BUDGET = 3, REFILL = 4, EARSHOT = 350, PENDING = 32, MATE_R = 40;

export class Conversation {
  readonly stats = { exchanges: 0, lines: 0, answers: 0, throttled: 0, offAir: 0, byKind: new Uint32Array(8) };
  private readonly manT: Float32Array;
  private readonly squadT = new Float32Array(1024);
  private tokens = BUDGET; private refillT = 0; private pollT = 0;
  // Pending answers: due time, speaker, the man he answers, exchange kind, channel.
  private readonly pDue = new Float32Array(PENDING);
  private readonly pWho = new Int32Array(PENDING).fill(-1);
  private readonly pTo = new Int32Array(PENDING);
  private readonly pKind = new Uint8Array(PENDING);
  private readonly pCh = new Uint8Array(PENDING);

  private readonly game: any;
  private readonly radio: any;
  constructor(game: any, radio: any) {
    this.game = game; this.radio = radio;
    this.manT = new Float32Array(Math.max(1024, game.soldiers ? game.soldiers.length : 0)).fill(-1e9);
    this.squadT.fill(-1e9);
    if (game.bus) game.bus.on('flag:changed', (f: any, team: number) => this.onFlag(f, team));
    settle(this, ['refillT']);
  }

  reset(): void {
    this.manT.fill(-1e9); this.squadT.fill(-1e9); this.pWho.fill(-1); this.tokens = BUDGET; this.refillT = 0;
    this.stats.exchanges = this.stats.lines = this.stats.answers = this.stats.throttled = this.stats.offAir = 0; this.stats.byKind.fill(0);
  }

  // ---------------------------------------------------------------- triggers

  /** combat.damageSoldier, after the wound (killed: the hit was mortal or put him down). */
  onHit(victim: any, attacker: any, killed: boolean): void {
    if (!attacker || attacker === victim || attacker.team === victim.team || victim.isPlayer || !victim.squad) return;
    if (!this.onAir(victim)) return;
    const g = this.game, social = g.fieldOps && g.fieldOps.social, q = victim.squad;
    // His closest friend nearby calls it; else the nearest squadmate.
    let caller: any = null, cd = MATE_R * MATE_R, buddy = false;
    for (let i = 0; i < q.count; i++) {
      const m = g.soldiers[q.members[i]];
      if (m === victim || !m.alive || m.downed || m.pow || m.isPlayer) continue;
      const d2 = (m.pos.x - victim.pos.x) ** 2 + (m.pos.z - victim.pos.z) ** 2;
      if (d2 > MATE_R * MATE_R) continue;
      const t = social ? social.tier(m.id, victim.id) : 0, b = t === BondTier.BATTLE_BUDDY || t === BondTier.SWORN;
      if ((b && !buddy) || (b === buddy && d2 < cd)) { caller = m; cd = d2; buddy = b; }
    }
    if (!caller) return;
    const kind = buddy ? Talk.BUDDY_HIT : Talk.MATE_HIT;
    // The wounded man answers (if he still can) when his state is known.
    this.open(kind, caller, victim, this.channel(caller, victim), killed ? 1.4 : 1.0);
  }

  /** field-ops: a breaching charge is on its fuze. */
  breach(s: any): void {
    if (!s || !s.alive || !s.squad || !this.onAir(s)) return;
    const m = this.nearestMate(s, 15);
    this.open(Talk.BREACH, s, m, this.channel(s, m), 1.2);
  }

  /** social.event: o was dragged out / revived / saved by m (DRAGGED_ME 3, CPR_ME 4, SAVED_ME 6). */
  saved(o: number, m: number, sworn: boolean): void {
    const g = this.game, s = g.soldiers[o], mate = g.soldiers[m];
    if (!s || !mate || s.isPlayer || !s.alive || !this.onAir(s)) return;
    this.open(sworn ? Talk.LIFE_DEBT : Talk.THANKS, s, mate, this.channel(s, mate), 1.6);
  }

  /** social.bereave: m saw his buddy die and goes after the killer. */
  venge(m: any, victim: any): void {
    if (!m || !victim || m.isPlayer || !this.onAir(m)) return;
    this.open(Talk.VENGE, m, victim, this.channel(m, victim), 1.3);
  }

  private onFlag(f: any, team: number): void {
    if (team !== 0 && team !== 1) return;
    const g = this.game, p = g.player;
    if (!p || team !== p.team) return;
    // The leader of a squad standing on the point.
    let lead: any = null;
    for (const s of g.soldiers) {
      if (s.team !== team || !s.alive || s.isPlayer || !s.squad || s.squad.leader !== s) continue;
      if ((s.pos.x - f.x) ** 2 + (s.pos.z - f.z) ** 2 < 60 * 60) { lead = s; break; }
    }
    if (!lead || !this.onAir(lead)) return;
    this.open(Talk.FLAG, lead, null, RCh.FLAG, 1.5, f.name);
  }

  // ---------------------------------------------------------------- update (2 Hz, from RadioDialogue)

  update(dt: number): void {
    const g = this.game, time = g.time;
    // Answers that are due.
    for (let k = 0; k < PENDING; k++) {
      const w = this.pWho[k];
      if (w < 0 || time < this.pDue[k]) continue;
      this.pWho[k] = -1;
      this.answer(k, w);
    }
    // Reloading under suppression (polled at 1 Hz, men within earshot only).
    if ((this.pollT -= dt) > 0) return;
    this.pollT = 1;
    const p = g.player, st = g.ai && g.ai.st;
    if (!p || !st) return;
    for (let i = 0; i < g.soldiers.length; i++) {
      const s = g.soldiers[i];
      if (!s.alive || s.team !== p.team || s.isPlayer || s.vehicle || !s.squad || s.downed) continue;
      const w = s.weapon;
      if (!w || !w.reloading || st.suppression[i] < 0.35 || time - this.manT[i] < MAN_COOL) continue;
      if (!this.onAir(s)) continue;
      const m = this.nearestMate(s, 20);
      if (m) this.open(Talk.RELOAD, s, m, this.channel(s, m), 0.8);
    }
  }

  // ---------------------------------------------------------------- lines

  /** Opens an exchange: the first line now, the answer queued. */
  private open(kind: number, s: any, mate: any, ch: number, delay: number, s0?: string): void {
    const g = this.game, time = g.time, q = s.squad, qk = q ? q.id & 1023 : -1;
    if (time - this.manT[s.id] < MAN_COOL || (qk >= 0 && time - this.squadT[qk] < SQUAD_COOL)) { this.stats.throttled++; return; }
    // Side budget: one more line every REFILL seconds of game time, up to BUDGET.
    if (time - this.refillT >= REFILL) { this.tokens = Math.min(BUDGET, this.tokens + Math.floor((time - this.refillT) / REFILL)); this.refillT = time; }
    if (this.tokens <= 0 && !BOND[kind]) { this.stats.throttled++; return; }
    if (this.tokens > 0) this.tokens--;
    this.manT[s.id] = time; if (qk >= 0) this.squadT[qk] = time;
    this.say(s, ch, OPEN[kind], s0 !== undefined ? s0 : mate ? mate.name : '', BOND[kind] ? Sev.TACTICAL : kind === Talk.MATE_HIT ? Sev.URGENT : Sev.TACTICAL, 0);
    this.stats.exchanges++; this.stats.byKind[kind]++;
    // The answer: the hit man himself, else the mate addressed; the flag call is answered by a squadmate.
    const who = kind === Talk.FLAG ? this.nearestMate(s, 60) : mate;
    if (!who || who.isPlayer) return;
    for (let k = 0; k < PENDING; k++) if (this.pWho[k] === who.id) return;
    for (let k = 0; k < PENDING; k++) if (this.pWho[k] < 0) {
      this.pWho[k] = who.id; this.pTo[k] = s.id; this.pKind[k] = kind; this.pCh[k] = ch; this.pDue[k] = time + delay;
      return;
    }
  }

  private answer(k: number, w: number): void {
    const g = this.game, s = g.soldiers[w], to = g.soldiers[this.pTo[k]], kind = this.pKind[k];
    if (!s || !s.alive || s.pow) return;
    let ph = ANSWER[kind], sev: number = Sev.ROUTINE;
    if (ph < 0) {
      // The wounded man: down (medic!) or still in the fight.
      ph = s.downed ? Ph.HIT_BAD : Ph.HIT_OK;
      sev = s.downed ? Sev.URGENT : Sev.TACTICAL;
    } else if (s.downed) return;
    this.manT[w] = g.time;
    this.say(s, this.pCh[k], ph, to ? to.name : '', sev, LF.REPLY);
    this.stats.answers++;
  }

  private say(s: any, ch: number, ph: number, s0: string, sev: number, flags: number): void {
    const R = this.radio, i = R.line(s.team, ch, sev, ph, s.name, s.pos.x, s.pos.z, s0);
    if (i < 0) return;
    const ring = R.rings[s.team];
    ring.speaker[i] = s.id; ring.flags[i] |= flags;
    if (s.squad) ring.squad[i] = s.squad.id;
    if (s.vehicle) ring.veh[i] = s.vehicle.id;
    this.stats.lines++;
  }

  // ---------------------------------------------------------------- helpers

  /** The player's side: his squad, or within 350 m of him (of the camera while he is dead / spectating). */
  private onAir(s: any): boolean {
    const g = this.game, p = g.player;
    if (!p || s.team !== p.team) { this.stats.offAir++; return false; }
    if (p.squad && s.squad === p.squad) return true;
    const L = p.alive ? p.pos : g.render && g.render.camera ? g.render.camera.position : p.pos;
    if ((s.pos.x - L.x) ** 2 + (s.pos.z - L.z) ** 2 < EARSHOT * EARSHOT) return true;
    this.stats.offAir++;
    return false;
  }

  private nearestMate(s: any, r: number): any {
    const g = this.game, q = s.squad;
    if (!q) return null;
    let best: any = null, bd = r * r;
    for (let i = 0; i < q.count; i++) {
      const m = g.soldiers[q.members[i]];
      if (m === s || !m.alive || m.downed || m.pow) continue;
      const d2 = (m.pos.x - s.pos.x) ** 2 + (m.pos.z - s.pos.z) ** 2;
      if (d2 < bd) { bd = d2; best = m; }
    }
    return best;
  }

  /** CREW (same vehicle) · SPF (special-forces squad) · SQUAD (squadmates) · INF (across squads). */
  private channel(a: any, b: any): number {
    if (a.vehicle && b && b.vehicle === a.vehicle) return RCh.CREW;
    if (a.squad && a.squad.sf >= 0 && a.squad.sfName) return RCh.SPF;
    if (a.role === Role.SF || a.role === Role.OPERATOR) return RCh.SPF;
    if (!b || (a.squad && a.squad === b.squad)) return RCh.SQUAD;
    return RCh.INF;
  }
}
