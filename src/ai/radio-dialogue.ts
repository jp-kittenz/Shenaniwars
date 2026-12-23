/**
 * M1 radio rework, simulation side: the 14-channel architecture, the zero-allocation 512-slot radio rings, the
 * organic phrase assembler, and the player's radio desk (infantry orders with COM telemetry and SUB-ORDERS,
 * vehicle orders, reverse PLAYER COMMISSIONS, CREW clock-direction and M5 battle-damage callouts, PMC alerts).
 *
 * Every line is a compact numeric record (channel, severity, phrase id, position, numeric args, string *references*
 * to names that already exist — callsigns, labels, flag names); its text is assembled lazily, only when a visible
 * tab asks for it. Legacy lines from the RadioLog voice (src/systems/radio-log.js) arrive pre-worded and are stored
 * by reference in the same ring. The ring itself never allocates once constructed.
 *
 * It builds on, not beside, the existing nets: orders are published into radio-bus.ts (CAS, fire missions,
 * logistics, extraction), squads are tasked through their SquadBlackboard (held / MOVE / dest), medics and
 * mechanics through the AI's heal / repair targets, towing through VehicleOrchestrator.requestRecovery and the
 * runway through AirTraffic. The view is src/ui/radio-ui.ts.
 */
import { RadioType, MsgState, Order } from './types.ts';
import { Role } from './roles.ts';
import { towWeightTons, towRatingTons, vehicleCallsign } from '../data/naming-registry.ts';
import { teamName } from '../core/manifests.ts';

// ================================================================ channels, severities, outcomes

/** 9 -Normal- channels (0..8) + 5 -SPECIAL- channels (9..13). */
export const RCh = { REC: 0, ENG: 1, INF: 2, SPF: 3, HQ: 4, LOG: 5, AIR: 6, VEH: 7, NAV: 8, SQUAD: 9, COM: 10, OPS: 11, FLAG: 12, CREW: 13 } as const;
export const RCH_NAMES = ['REC', 'ENG', 'INF', 'SPF', 'HQ', 'LOG', 'AIR', 'VEH', 'NAV', 'SQUAD', 'COM', 'OPS', 'FLAG', 'CREW'] as const;
export const NORMAL_CHANNELS = 9;
export const CHANNEL_COUNT = 14;
/** NAV is superseded until the M3 navy: shown, never carries traffic. */
export const NAV_STATUS = 'UNAVAILABLE — SUPERSEDED';

export const Sev = { ROUTINE: 0, TACTICAL: 1, URGENT: 2, MAYDAY: 3 } as const;
export const SEV_NAMES = ['ROUTINE', 'TACTICAL', 'URGENT', 'MAYDAY'] as const;

export const Out = { NONE: 0, ACCEPTED: 1, ENROUTE: 2, DENIED: 3, COMPLETED: 4, ABORTED: 5, MAYDAY: 6, ARRIVED: 7, CANCELLED: 8 } as const;
export const OUT_NAMES = ['', 'ACCEPTED', 'ENROUTE', 'DENIED', 'COMPLETED', 'ABORTED', 'MAYDAY', 'ARRIVED', 'CANCELLED'] as const;

/** Line flags. */
export const LF = { MINE: 1, REPLY: 2 } as const;

// ================================================================ phrases

export const Ph = {
  TEXT: 0, ACCEPT: 1, POS: 2, DELAY: 3, HANDOFF: 4, NEAR: 5, ARRIVE: 6, CANCEL: 7, INFO: 8, DENIED: 9, CLOCK: 10,
  PART_HIT: 11, CREW_KILL: 12, OWN_HIT: 13, SUGGEST: 14, PMC_DEPLOY: 15, PMC_ATTR: 16, PMC_COMP: 17, VOTE: 18,
  OFFER: 19, COMM_DONE: 20, ARTY_INTEL: 21, BOARD: 22, DROP: 23, REPAIR: 24, MEDIC: 25, URGENT: 26, MORE: 27,
  COMPLETE: 28, CONFIDENT: 29, PANIC: 30,
  // M2-6 conversations (src/ai/conversation.ts): {cs} the speaker, {s0} the man he speaks to / about.
  MATE_HIT: 31, BUDDY_HIT: 32, HIT_OK: 33, HIT_BAD: 34, RELOAD: 35, COVER: 36, BREACH: 37, BREACH_ACK: 38,
  THANKS: 39, LIFE_DEBT: 40, WELCOME: 41, VENGE: 42, VENGE_ACK: 43, FLAG_TAKE: 44, FLAG_ACK: 45,
} as const;

/**
 * Templates (variants picked by the line's sequence number). Tokens: {cs} speaker, {g} grid, {lm} " near FLAG",
 * {eta} a0 as time, {n} a0, {d} a1 metres, {clk} a0 clock, {s0} {s1} string refs.
 */
const T: readonly (readonly string[])[] = [
  /* TEXT      */ ['{s0}'],
  /* ACCEPT    */ ['{cs}, copy. Moving to {g}{lm}, ETA {eta}.', '{cs} accepting — on our way, {eta} out.', 'Roger, {cs} rolling to you. Expect us in {eta}.'],
  /* POS       */ ['{cs} passing grid {g}{lm}, {eta} out.', '{cs} position {g}, still {eta} away.', '{cs} checking in at {g}. ETA {eta}.'],
  /* DELAY     */ ['{cs}, held up at {g} — {s0}.', '{cs}: delay at {g}, {s0}. Working around it.', '{cs} stalled near {g}: {s0}.'],
  /* HANDOFF   */ ['{cs} cannot make it — {s0}. Passing your request to the next unit.', '{cs} is out: {s0}. Handing off.'],
  /* NEAR      */ ['{cs}, {d} metres out, coming to you.', '{cs} is close — {d} metres. Mark your position.', '{cs} closing, {d} out.'],
  /* ARRIVE    */ ['{cs} on station at {g}.', '{cs} is here. Where do you want us?', '{cs} arrived{lm}.'],
  /* CANCEL    */ ['{cs}, copy cancel. Returning to tasking.', '{cs}: request cancelled. Out.'],
  /* INFO      */ ['{cs}: {s0}, {eta} out.', '{cs} answering — {s0}. ETA {eta}.'],
  /* DENIED    */ ['HQ: negative on {s0} — {s1}.', 'HQ: {s0} unavailable — {s1}.'],
  /* CLOCK     */ ['{s0} on our {clk} o\'clock, {d} metres!', 'Contact, {clk} o\'clock — {s0}, {d} metres!', '{s0}, {clk} o\'clock, {d} out!'],
  /* PART_HIT  */ ['We might have taken out their {s0}!', 'Good hit — their {s0} might be gone!', 'Hit! Looks like we got their {s0}.'],
  /* CREW_KILL */ ['Their {s0} might be dead!', 'I think we got their {s0}!'],
  /* OWN_HIT   */ ['We\'re hit! {s0} damaged!', 'Taking hits — {s0} is out!', 'Hit! Check the {s0}!'],
  /* SUGGEST   */ ['{s0}'],
  /* PMC_DEPLOY*/ ['HQ: contract activated — {s0} deploying by {s1}{lm}.', 'HQ, all units: {s0} is on the way by {s1}{lm}.'],
  /* PMC_ATTR  */ ['{cs}: below a quarter strength, {n} effective. Popping smoke — request extraction and resupply at {g}.'],
  /* PMC_COMP  */ ['{s0} is now unavailable — the contracted force is compromised.'],
  /* VOTE      */ ['Squad vote {n}/{d}: extraction {s0}.'],
  /* OFFER     */ ['{cs}: {s0}'],
  /* COMM_DONE */ ['{cs}: commission complete. Good work.', '{cs}: that\'s done — thanks for the help.'],
  /* ARTY_INTEL*/ ['{cs}: need updated target intel — still good at {g}?', '{cs}: confirm target at {g}, adjust if it moved.'],
  /* BOARD     */ ['{cs} boarding. Drop us at {s0}, grid {g}.', '{cs} climbing in — take us to {s0}.'],
  /* DROP      */ ['{cs}: thanks for the lift — dismounting at {s0}.', '{cs} out. Good driving.'],
  /* REPAIR    */ ['{cs}: starting repairs on your {s0}.', '{cs} on the hull, working on the {s0}.'],
  /* MEDIC     */ ['{cs}: medic on you — hold still.', '{cs}: I\'ve got you. Stay down.'],
  /* URGENT    */ ['{cs}: copy, moving fast!', '{cs}: hurrying!'],
  /* MORE      */ ['{cs}: second medic dispatched.', '{cs}: another medic on the way.'],
  /* COMPLETE  */ ['{cs}: {s0} complete. Out.', '{cs}: {s0} done.'],
  /* CONFIDENT */ ['{s0}'],
  /* PANIC     */ ['{s0}'],
  /* MATE_HIT  */ ['{cs}: {s0} is hit!', '{cs}: man hit — {s0}!', '{cs}: {s0}\'s taken one!'],
  /* BUDDY_HIT */ ['{cs}: {s0}! Hang on, I\'m coming!', '{cs}: stay with me, {s0} — I\'m on my way!', '{cs}: {s0}, don\'t you quit on me!'],
  /* HIT_OK    */ ['{cs}: I\'m good, {s0} — just a graze.', '{cs}: hit, still in it!', '{cs}: took one, I can still fight.'],
  /* HIT_BAD   */ ['{cs}: I\'m down — medic!', '{cs}: can\'t move my legs… medic!', '{cs}: I\'m hit bad, {s0}!'],
  /* RELOAD    */ ['{cs}: reloading — cover me, {s0}!', '{cs}: changing mags!', '{cs}: last mag in — cover!'],
  /* COVER     */ ['{cs}: covering, {s0}!', '{cs}: got you, {s0} — go!', '{cs}: on it, suppressing!'],
  /* BREACH    */ ['{cs}: charge set — breaching in five!', '{cs}: breaching! Stack up, {s0}!', '{cs}: fire in the hole — breaching!'],
  /* BREACH_ACK*/ ['{cs}: stacked, {s0}. Ready.', '{cs}: ready on the wall.', '{cs}: set — blow it!'],
  /* THANKS    */ ['{cs}: thanks, {s0} — you got me out of there.', '{cs}: I owe you one, {s0}.', '{cs}: {s0}… thank you.'],
  /* LIFE_DEBT */ ['{cs}: {s0}, I owe you my life. I won\'t forget it.', '{cs}: that\'s a life debt, {s0}. I\'ve got your back from here on.'],
  /* WELCOME   */ ['{cs}: anytime, {s0}. Keep your head down.', '{cs}: you\'d do the same for me.', '{cs}: just stay alive, {s0}.'],
  /* VENGE     */ ['{cs}: they got {s0}! I\'m going after them!', '{cs}: that one\'s mine — for {s0}!', '{cs}: {s0}… they\'ll pay for that!'],
  /* VENGE_ACK */ ['{cs}: don\'t do anything stupid, {s0}!', '{cs}: with you — go!', '{cs}: easy! Stay with the squad!'],
  /* FLAG_TAKE */ ['{cs}: {s0} is ours — dig in!', '{cs}: we hold {s0}! Set a perimeter.'],
  /* FLAG_ACK  */ ['{cs}: copy, digging in.', '{cs}: roger, watching the approaches.'],
];

const CLOCK = ['12', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'];

/** Grid reference at `step` metres (4 digits). */
export function gridRef(x: number, z: number, half: number, step = 100): string {
  if (!Number.isFinite(x)) return '—';
  const c = Math.floor((x + half) / step) * step / 100, r = Math.floor((z + half) / step) * step / 100;
  return `${String(c).padStart(2, '0')}${String(r).padStart(2, '0')}${step > 100 ? '~' : ''}`;
}
function etaWords(s: number): string { return s < 50 ? `${Math.max(10, Math.round(s / 10) * 10)} seconds` : s < 90 ? 'a minute' : `${Math.round(s / 60)} minutes`; }
/**
 * Clock direction (0 = 12 o'clock … 11) of a bearing relative to a heading. Forward is (sin yaw, cos yaw), so yaw
 * grows to the left (+x): clockwise is the negative bearing.
 */
export function clockOf(yaw: number, dx: number, dz: number): number {
  let a = yaw - Math.atan2(dx, dz);
  a = ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  return Math.round(a / (Math.PI / 6)) % 12;
}

// ================================================================ the ring

export const RING_SIZE = 512;

/** One side's radio traffic: 512 typed-array slots, newest overwriting oldest; strings by reference only. */
export class RadioRing {
  readonly seq = new Uint32Array(RING_SIZE);
  readonly t = new Float32Array(RING_SIZE);
  readonly x = new Float32Array(RING_SIZE);
  readonly z = new Float32Array(RING_SIZE);
  readonly ch = new Uint8Array(RING_SIZE);
  readonly sev = new Uint8Array(RING_SIZE);
  readonly out = new Uint8Array(RING_SIZE);
  readonly flags = new Uint8Array(RING_SIZE);
  readonly ph = new Uint16Array(RING_SIZE);
  readonly a0 = new Float32Array(RING_SIZE);
  readonly a1 = new Float32Array(RING_SIZE);
  readonly speaker = new Int32Array(RING_SIZE);
  readonly squad = new Int16Array(RING_SIZE);
  readonly veh = new Int16Array(RING_SIZE);
  readonly op = new Int16Array(RING_SIZE);
  readonly com = new Int16Array(RING_SIZE);
  readonly from: string[] = new Array(RING_SIZE).fill('');
  readonly s0: string[] = new Array(RING_SIZE).fill('');
  readonly s1: string[] = new Array(RING_SIZE).fill('');
  /** Lazily assembled text (null until a visible tab formats it). */
  readonly text: (string | null)[] = new Array(RING_SIZE).fill(null);
  head = 0;
  count = 0;

  /** Claims the next slot (overwrites the oldest) and clears its numeric fields. */
  next(seq: number): number {
    const i = this.head;
    this.head = (this.head + 1) & (RING_SIZE - 1);
    if (this.count < RING_SIZE) this.count++;
    this.seq[i] = seq; this.out[i] = 0; this.flags[i] = 0; this.a0[i] = 0; this.a1[i] = 0;
    this.speaker[i] = -1; this.squad[i] = -1; this.veh[i] = -1; this.op[i] = -1; this.com[i] = -1;
    this.s0[i] = ''; this.s1[i] = ''; this.text[i] = null;
    return i;
  }
  /** Slot of the k-th newest line (0 = newest), or -1. */
  newest(k: number): number { return k < this.count ? (this.head - 1 - k + RING_SIZE) & (RING_SIZE - 1) : -1; }
  reset(): void { this.head = 0; this.count = 0; this.seq.fill(0); this.text.fill(null); }
}

// ================================================================ commissions

export const CK = {
  BACKUP: 0, SUPPLY: 1, EXTRACT: 2, MEDICAL: 3, AIR: 4, ARTY: 5,
  REPAIR: 6, TOW: 7, RUNWAY: 8, LIFT: 9, OFFER: 10,
} as const;
export const CK_NAMES = ['BACKUP', 'SUPPLY', 'EXTRACTION', 'MEDICAL', 'AIR SUPPORT', 'ARTILLERY', 'REPAIR', 'TOWING', 'RUNWAY', 'LIFT', 'COMMISSION'] as const;
/** Which sub-orders a commission offers (COM tab). */
export const SUBS: readonly (readonly string[])[] = [
  ['CANCEL', 'REQUEST INFO', 'ADDITIONS'], ['CANCEL', 'REQUEST INFO'], ['CANCEL', 'REQUEST INFO'],
  ['CANCEL', 'REQUEST', 'URGENCY', 'REQUEST INFO'], ['CANCEL', 'REQUEST INFO'], ['CANCEL', 'REQUEST INFO', 'UPDATE TARGET'],
  ['CANCEL', 'REQUEST INFO'], ['CANCEL', 'REQUEST INFO'], ['CANCEL'], ['CANCEL'], ['CANCEL', 'REQUEST INFO'],
];
/** Responder kinds. */
const RK = { SQUAD: 0, VEH: 1, SOLDIER: 2, MSG: 3, NONE: 4 } as const;
/** Priority wheel for BACKUP ADDITIONS. */
export const PRIO = ['INF', 'ARM', 'AIR'] as const;

export interface Commission {
  id: number; kind: number; mode: string; active: boolean; state: number;
  x: number; z: number; t0: number; team: number;
  rk: number; who: number[]; msg: any; msgId: number; cs: string;
  lastD: number; progT: number; posT: number; delayT: number; handoffs: number; near: boolean; arrived: boolean; arrivedT: number;
  eta: number; extra: any;
}

/** One pending bot-to-player commission offer. */
export interface Offer { active: boolean; kind: string; text: string; from: string; x: number; z: number; t: number; until: number; target: any }

const MAX_COMMISSIONS = 8;
const SQUAD_SPEED = 2.2, MOUNTED_SPEED = 8;

// ================================================================ the desk

/**
 * The player's radio desk and the side-wide line writer. Attached as `game.radioDialogue`; updated at 2 Hz from
 * the game loop (no per-frame work).
 */
export class RadioDialogue {
  readonly rings = [new RadioRing(), new RadioRing()];
  seq = 0;
  readonly commissions: Commission[] = [];
  readonly offer: Offer = { active: false, kind: '', text: '', from: '', x: 0, z: 0, t: 0, until: 0, target: null };
  /** Vehicle flags (player in a vehicle). */
  available = false;
  openForSquads = false;
  /** Newest accepted commission (the acceptance banner under the radio). */
  bannerCom = -1;
  bannerT = -1e9;
  /** M2-6 conversations (src/ai/conversation.ts), attached by the game. */
  talk: any = null;
  readonly stats = { lines: 0, orders: 0, denied: 0, handoffs: 0, arrivals: 0, cancels: 0, offers: 0, offersTaken: 0, crewCalls: 0, partCalls: 0, votes: 0, pmcAlerts: 0, lifts: 0 };
  private readonly game: any;
  private readonly seen = new Map<number, number>();
  private crewT = 0; private offerT = 30; private t2 = 0;
  private nextCom = 1;
  /** Lifts booked under "Open for Squads" / lift commissions: one entry per squad, each with its own drop flag. */
  readonly lifts: { q: any; flag: any; t: number; boarded: boolean }[] = [];

  constructor(game: any) {
    this.game = game;
    for (let i = 0; i < MAX_COMMISSIONS; i++) this.commissions.push({ id: 0, kind: 0, mode: '', active: false, state: 0, x: 0, z: 0, t0: 0, team: 0, rk: RK.NONE, who: [], msg: null, msgId: 0, cs: '', lastD: 0, progT: 0, posT: 0, delayT: 0, handoffs: 0, near: false, arrived: false, arrivedT: 0, eta: 0, extra: null });
    const bus = game.bus;
    bus.on('pmc', (team: number, _i: number, state: string, name: string, cs: string, a: number, x: number, z: number) => this.onPmc(team, state, name, cs, a, x, z));
    bus.on('vdmg:module', (v: any, m: number, integ: number, attacker: any) => this.onModule(v, m, integ, attacker));
    bus.on('vdmg:crew', (v: any, s: any, attacker: any) => this.onCrewKill(v, s, attacker));
  }

  // ---------------------------------------------------------------- writing lines

  /** Writes a phrase line into a side's ring; returns the slot. */
  line(team: number, ch: number, sev: number, ph: number, from: string, x: number, z: number, s0 = '', s1 = '', a0 = 0, a1 = 0, out = 0, com = -1): number {
    if (team !== 0 && team !== 1) return -1;
    const R = this.rings[team], i = R.next(++this.seq);
    R.t[i] = this.game.time; R.x[i] = x; R.z[i] = z; R.ch[i] = ch; R.sev[i] = sev; R.ph[i] = ph; R.out[i] = out;
    R.from[i] = from; R.s0[i] = s0; R.s1[i] = s1; R.a0[i] = a0; R.a1[i] = a1; R.com[i] = com;
    const p = this.game.player;
    if (ch === RCh.CREW && p && p.vehicle) R.veh[i] = p.vehicle.id;
    this.stats.lines++;
    return i;
  }

  /**
   * Legacy RadioLog lines (pre-worded): classified onto the 14 channels from the old channel, the intent, the
   * speaker's role and squad. Returns the slot (the radio UI updates its outcome through it).
   */
  legacy(team: number, oldCh: number, from: string, text: string, reply: boolean, x: number, z: number, intent: string, speaker: number, outcome: string, mine: boolean): number {
    if (team !== 0 && team !== 1) return -1;
    const g = this.game, s = speaker >= 0 ? g.soldiers[speaker] : null;
    const ch = classify(oldCh, intent, text, s);
    const out = outCode(outcome);
    const sev = out === Out.MAYDAY ? Sev.MAYDAY : out === Out.DENIED || out === Out.ABORTED || /man down|under fire|pinned|counter-attack|armour|tank/i.test(text) ? Sev.URGENT
      : /contact|enemy|moving|attack|incoming/i.test(text) ? Sev.TACTICAL : Sev.ROUTINE;
    const R = this.rings[team], i = R.next(++this.seq);
    R.t[i] = g.time; R.x[i] = x; R.z[i] = z; R.ch[i] = ch; R.sev[i] = sev; R.ph[i] = Ph.TEXT; R.out[i] = out;
    R.flags[i] = (mine ? LF.MINE : 0) | (reply ? LF.REPLY : 0);
    R.from[i] = from; R.s0[i] = text; R.text[i] = text; R.speaker[i] = speaker;
    if (s && s.squad) { R.squad[i] = s.squad.id; R.op[i] = s.squad.opId ?? -1; }
    if (s && s.vehicle) R.veh[i] = s.vehicle.id;
    this.stats.lines++;
    return i;
  }

  /** Text of a slot (assembled once, then cached). */
  text(team: number, i: number): string {
    const R = this.rings[team];
    const c = R.text[i];
    if (c !== null) return c;
    const v = T[R.ph[i]] || T[0], tpl = v[R.seq[i] % v.length];
    const g = this.game, half = g.map.terrain.size / 2;
    const out = tpl.replace(/\{(\w+)\}/g, (_m: string, k: string) => {
      switch (k) {
        case 'cs': return R.from[i];
        case 'g': return gridRef(R.x[i], R.z[i], half);
        case 'lm': { const f = this.landmark(R.x[i], R.z[i]); return f ? ` near ${f}` : ''; }
        case 'eta': return etaWords(R.a0[i]);
        case 'n': return String(Math.round(R.a0[i]));
        case 'd': return String(Math.round(R.a1[i] / 10) * 10);
        case 'clk': return CLOCK[R.a0[i] | 0];
        case 's0': return R.s0[i];
        case 's1': return R.s1[i];
      }
      return '';
    });
    R.text[i] = out;
    return out;
  }

  /** Nearest flag name within 250 m (landmark), or ''. */
  landmark(x: number, z: number): string {
    let best = '', bd = 250 * 250;
    for (const f of this.game.capture.flags) { const d = (f.x - x) ** 2 + (f.z - z) ** 2; if (d < bd) { bd = d; best = f.name; } }
    return best;
  }

  reset(): void {
    for (const R of this.rings) R.reset();
    if (this.talk) this.talk.reset();
    for (const c of this.commissions) this.release(c);
    this.offer.active = false; this.lifts.length = 0; this.available = false; this.openForSquads = false; this.bannerCom = -1;
  }

  // ---------------------------------------------------------------- events

  private onPmc(team: number, state: string, name: string, cs: string, a: number, x: number, z: number): void {
    if (state === 'DEPLOYING') {
      const how = a === 1 ? 'paradrop' : a === 2 ? 'fast-rope' : 'motorized column';
      this.line(team, RCh.HQ, Sev.TACTICAL, Ph.PMC_DEPLOY, 'HQ', x, z, name, how);
      this.line(team, a ? RCh.AIR : RCh.VEH, Sev.TACTICAL, Ph.ACCEPT, cs, x, z, '', '', 90);
    } else if (state === 'ATTRITION') {
      this.line(team, RCh.SPF, Sev.URGENT, Ph.PMC_ATTR, cs, x, z, '', '', a);
      this.line(team, RCh.LOG, Sev.URGENT, Ph.TEXT, cs, x, z, `${cs}: contract under strain — request resupply and extraction at our position.`);
    } else if (state === 'COMPROMISED') {
      this.line(team, RCh.HQ, Sev.URGENT, Ph.PMC_COMP, 'HQ', NaN, NaN, name);
      this.stats.pmcAlerts++;
      if (this.game.player && this.game.player.team === team) this.game.bus.emit('notice', `${name} is now unavailable — the contracted force is compromised.`);
    }
  }

  /** M5 module hit: the shooter's crew assesses it (unconfirmed, probabilistic); the victim's crew reports it. */
  private onModule(v: any, m: number, integ: number, attacker: any): void {
    const p = this.game.player;
    if (!p || !p.vehicle) return;
    const av = attacker && (attacker.vehicle || (attacker.kind === 'vehicle' ? attacker : null));
    if (av === p.vehicle && v !== p.vehicle && integ <= 0.35 && this.crewAboard(p.vehicle) && Math.random() < 0.65) {
      if (this.cool(`ph:${v.id}:${m}`, 12)) { this.line(p.team, RCh.CREW, Sev.TACTICAL, Ph.PART_HIT, crewName(p.vehicle), v.pos.x, v.pos.z, partName(m)); this.stats.partCalls++; }
    } else if (v === p.vehicle && this.crewAboard(v) && this.cool(`own:${m}`, 8)) {
      this.line(p.team, RCh.CREW, integ <= 0 ? Sev.URGENT : Sev.TACTICAL, Ph.OWN_HIT, crewName(v), v.pos.x, v.pos.z, partName(m));
      if (integ <= 0 && Math.random() < 0.6 && this.cool('suggest', 10)) this.suggest(v);
    }
  }

  private onCrewKill(v: any, s: any, attacker: any): void {
    const p = this.game.player;
    if (!p || !p.vehicle || v === p.vehicle) return;
    const av = attacker && (attacker.vehicle || (attacker.kind === 'vehicle' ? attacker : null));
    if (av !== p.vehicle || !this.crewAboard(p.vehicle) || Math.random() > 0.7) return;
    const role = v.def.seats && v.def.seats[s.seat] ? v.def.seats[s.seat].role : 'crew';
    if (this.cool(`ck:${v.id}`, 6)) this.line(p.team, RCh.CREW, Sev.TACTICAL, Ph.CREW_KILL, crewName(p.vehicle), v.pos.x, v.pos.z, role === 'passenger' ? 'passenger' : role);
  }

  private suggest(v: any): void {
    const p = this.game.player, hp = v.health / v.def.health;
    const s = v.isAircraft ? (hp < 0.4 ? 'We\'re losing her — head for the strip!' : 'Break off and climb!') : hp < 0.35 ? 'We should bail — or reverse out of here!' : v.smokeReady !== false ? 'Pop smoke and reverse!' : 'Reverse behind cover!';
    this.line(p.team, RCh.CREW, Sev.URGENT, Ph.SUGGEST, crewName(v), v.pos.x, v.pos.z, s);
  }

  private crewAboard(v: any): boolean { for (let i = 0; i < v.seats.length; i++) { const s = v.seats[i]; if (s && !s.isPlayer && s.alive) return true; } return false; }

  /** Spotting cooldowns keyed by number (no string building in the scan loop). */
  private readonly spotSeen = new Map<number, number>();
  private ready(k: number, cd: number): boolean { const last = this.spotSeen.get(k); return last === undefined || this.game.time - last >= cd; }
  private mark(k: number): void {
    const t = this.game.time;
    this.spotSeen.set(k, t);
    if (this.spotSeen.size > 400) for (const [kk, v] of this.spotSeen) if (t - v > 120) this.spotSeen.delete(kk);
  }

  private cool(key: string, cd: number): boolean {
    const k = hashKey(key), t = this.game.time, last = this.seen.get(k);
    if (last !== undefined && t - last < cd) return false;
    this.seen.set(k, t);
    if (this.seen.size > 400) for (const [kk, v] of this.seen) if (t - v > 120) this.seen.delete(kk);
    return true;
  }

  // ---------------------------------------------------------------- orders

  private slot(): Commission | null { for (const c of this.commissions) if (!c.active) return c; return null; }

  private open(kind: number, mode: string, x: number, z: number): Commission | null {
    const c = this.slot();
    if (!c) return null;
    const p = this.game.player;
    c.id = this.nextCom++; c.kind = kind; c.mode = mode; c.active = true; c.state = Out.ACCEPTED; c.x = x; c.z = z; c.t0 = this.game.time; c.team = p.team;
    c.rk = RK.NONE; c.who.length = 0; c.msg = null; c.msgId = 0; c.cs = ''; c.lastD = 1e9; c.progT = c.t0; c.posT = c.t0; c.delayT = -1e9;
    c.handoffs = 0; c.near = false; c.arrived = false; c.arrivedT = 0; c.eta = 0; c.extra = null;
    return c;
  }

  private deny(what: string, why: string): boolean {
    const p = this.game.player;
    this.line(p.team, RCh.HQ, Sev.ROUTINE, Ph.DENIED, 'HQ', p.pos.x, p.pos.z, what, why, 0, 0, Out.DENIED);
    this.stats.denied++;
    return false;
  }

  private accepted(c: Commission, ch: number): void {
    const p = this.game.player;
    const d = this.responderDist(c);
    c.eta = d / (c.rk === RK.SQUAD ? SQUAD_SPEED : c.rk === RK.SOLDIER ? 3 : MOUNTED_SPEED * 2);
    this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.ACCEPT, c.cs, c.x, c.z, '', '', c.eta, 0, Out.ACCEPTED, c.id);
    this.line(p.team, ch, Sev.ROUTINE, Ph.ACCEPT, c.cs, c.x, c.z, '', '', c.eta, 0, Out.ACCEPTED, c.id);
    this.bannerCom = c.id; this.bannerT = this.game.time;
    this.stats.orders++;
  }

  /**
   * Issues an order. kind: CK.*; mode: 'QUICK' | 'DETAILED' | 'GROUND' | 'AIR' | 'QUICK-SELF' | 'QUICK-ALL' | 'QUICK-OTHER';
   * opts: the DETAILED form's fields; (ax, az) the aimed point. Returns true when someone accepted.
   */
  order(kind: number, mode: string, ax: number, az: number, opts: any = {}): boolean {
    const g = this.game, p = g.player, R = g.ai && g.ai.radio, time = g.time;
    if (!p || !p.alive) return this.deny(CK_NAMES[kind], 'you are down');
    const y = (x: number, z: number) => g.map.terrain.height(x, z), sq = p.squad ? p.squad.id : -1;
    const pub = (type: number, x: number, z: number, pr = 3) => R ? R.publish(type, p.team, p.id, sq, x, y(x, z), z, -1, pr, time) : null;
    switch (kind) {
      case CK.BACKUP: {
        const prio = opts.support || 'INF';
        const c = this.open(kind, mode, p.pos.x, p.pos.z);
        if (!c) return this.deny('BACKUP', 'too many requests open');
        c.extra = { prio: [prio], situation: opts.situation || 'under fire' };
        if (!this.addBackup(c, prio)) { this.release(c); return this.deny('BACKUP', prio === 'AIR' ? 'no aircraft free' : 'no squad free'); }
        this.accepted(c, prio === 'AIR' ? RCh.AIR : prio === 'ARM' ? RCh.VEH : RCh.INF);
        return true;
      }
      case CK.SUPPLY: {
        const m = pub(RadioType.LOGISTICS_REQUEST, p.pos.x, p.pos.z);
        if (!m) return this.deny('SUPPLY', R ? R.lastReject || 'net saturated' : 'no net');
        if (mode === 'AIR') (m as any).preferAir = true;
        return this.msgCommission(kind, mode, m, mode === 'AIR' ? RCh.AIR : RCh.LOG);
      }
      case CK.EXTRACT: {
        if (mode === 'QUICK' && p.squad) {
          const v = this.vote();
          this.line(p.team, RCh.SQUAD, Sev.TACTICAL, Ph.VOTE, 'SQUAD', p.pos.x, p.pos.z, v.yes / v.n >= 0.6 ? 'approved' : 'refused', '', v.yes, v.n);
          this.stats.votes++;
          if (v.yes / v.n < 0.6) return this.deny('EXTRACTION', `squad vote ${v.yes}/${v.n} (needs 60 %)`);
        }
        const lz = opts.lz === 'AIM' ? [ax, az] : [p.pos.x, p.pos.z];
        const m = pub(RadioType.EXTRACT_REQUEST, lz[0], lz[1], opts.vehicle === 'HELO' ? 3 : 2);
        if (!m) return this.deny('EXTRACTION', R ? R.lastReject || 'no lift' : 'no net');
        return this.msgCommission(kind, mode, m, RCh.AIR, { dropoff: opts.dropoff || 'NEAREST SAFE' });
      }
      case CK.MEDICAL: {
        const c = this.open(kind, mode, p.pos.x, p.pos.z);
        if (!c) return this.deny('MEDICAL', 'too many requests open');
        const patients = this.patients(mode, opts);
        c.extra = { patients, cursor: 0, count: opts.casualties || patients.length };
        if (!this.addMedic(c)) { this.release(c); return this.deny('MEDICAL', 'no medic in reach'); }
        if ((opts.casualties | 0) >= 3) { const M = g.fieldOps && g.fieldOps.medical; if (M) (M.priority || (M.priority = [null, null]))[p.team] = { x: p.pos.x, z: p.pos.z, until: time + 120 }; }
        this.accepted(c, RCh.LOG);
        return true;
      }
      case CK.AIR: {
        const m = pub(RadioType.CAS_REQUEST, ax, az);
        if (!m) return this.deny('AIR SUPPORT', R ? R.lastReject || 'no aircraft' : 'no net');
        if (opts.aircraft) (m as any).prefAircraft = opts.aircraft;
        return this.msgCommission(kind, mode, m, RCh.AIR, { ordnance: opts.ordnance || 'ANY' });
      }
      case CK.ARTY: {
        const m = pub(RadioType.FIRE_MISSION, ax, az);
        if (!m) return this.deny('ARTILLERY', R ? R.lastReject || 'no guns' : 'no net');
        return this.msgCommission(kind, mode, m, RCh.HQ, { target: opts.target || 'POSITION', askT: time + 35 });
      }
      case CK.REPAIR: return this.repair(mode);
      case CK.TOW: return this.tow();
      case CK.RUNWAY: return this.runway();
    }
    return false;
  }

  private msgCommission(kind: number, mode: string, m: any, ch: number, extra: any = {}): boolean {
    const c = this.open(kind, mode, m.x, m.z);
    if (!c) return this.deny(CK_NAMES[kind], 'too many requests open');
    c.rk = RK.MSG; c.msg = m; c.msgId = m.id; c.extra = extra; c.cs = 'HQ'; c.state = Out.ACCEPTED;
    const p = this.game.player;
    this.line(p.team, ch, Sev.TACTICAL, Ph.TEXT, 'You', m.x, m.z, `${CK_NAMES[kind]} requested${mode ? ` (${mode})` : ''} at grid ${gridRef(m.x, m.z, this.game.map.terrain.size / 2)}.`, '', 0, 0, Out.ACCEPTED, c.id);
    this.bannerCom = c.id; this.bannerT = this.game.time;
    this.stats.orders++;
    return true;
  }

  /** BACKUP: tasks one more responder of the priority kind. */
  private addBackup(c: Commission, prio: string): boolean {
    const g = this.game, p = g.player;
    if (prio === 'AIR') {
      const m = g.ai.radio.publish(RadioType.CAS_REQUEST, p.team, p.id, p.squad ? p.squad.id : -1, p.pos.x, p.pos.y, p.pos.z, -1, 3, g.time);
      if (!m) return false;
      if (c.rk === RK.NONE) { c.rk = RK.MSG; c.msg = m; c.msgId = m.id; c.cs = 'AIR'; }
      return true;
    }
    let best: any = null, bd = 1100 * 1100;
    for (const q of g.ai.squads.squads) {
      if (q.team !== p.team || q.kind !== 0 || q === p.squad || q.alive < 3 || q.opId >= 0 || q.garrison >= 0 || q.held || q.reserveHeld) continue;
      if (prio === 'ARM' && q.vehicle < 0) continue;
      const d = (q.cx - p.pos.x) ** 2 + (q.cz - p.pos.z) ** 2;
      if (d < bd) { bd = d; best = q; }
    }
    if (!best && prio === 'ARM') return this.addBackup(c, 'INF');
    if (!best) return false;
    best.held = 'player backup'; best.order = Order.MOVE; best.destX = p.pos.x; best.destZ = p.pos.z; best.destR = 25; best.objectiveTime = g.time;
    if (c.rk === RK.NONE || c.rk === RK.MSG && !c.who.length) { c.rk = RK.SQUAD; c.cs = squadCallsign(g, best); }
    c.who.push(best.id);
    return true;
  }

  private patients(mode: string, opts: any): number[] {
    const g = this.game, p = g.player, out: number[] = [];
    const mates: any[] = [];
    if (p.squad) for (let i = 0; i < p.squad.count; i++) { const s = g.soldiers[p.squad.members[i]]; if (s && s !== p && s.alive && !s.vehicle) mates.push(s); }
    mates.sort((a, b) => a.health - b.health);
    if (mode === 'QUICK-SELF') out.push(p.id);
    else if (mode === 'QUICK-OTHER') { for (const s of mates) if (s.health < 100) out.push(s.id); if (!out.length && mates.length) out.push(mates[0].id); }
    else { out.push(p.id); for (const s of mates) if (s.health < 100) out.push(s.id); }
    if (!out.length) out.push(p.id);
    void opts;
    return out;
  }

  private addMedic(c: Commission): boolean {
    const g = this.game, p = g.player;
    let best: any = null, bd = 700 * 700;
    for (const s of g.soldiers) {
      if (s.team !== p.team || !s.alive || s.isPlayer || s.vehicle || s.role !== Role.MEDIC || s.medTask >= 0 || s.downed || s.pow) continue;
      const d = (s.pos.x - p.pos.x) ** 2 + (s.pos.z - p.pos.z) ** 2;
      if (d < bd) { bd = d; best = s; }
    }
    if (!best) return false;
    best.medTask = c.extra.patients[c.extra.cursor] ?? p.id;
    if (c.rk === RK.NONE) { c.rk = RK.SOLDIER; c.cs = `${best.callsign || 'Med.'} ${best.name || best.id}`; }
    c.who.push(best.id);
    return true;
  }

  private repair(_mode: string): boolean {
    const g = this.game, p = g.player, v = p.vehicle;
    if (!v) return this.deny('REPAIR', 'not in a vehicle');
    const aviation = !!v.isAircraft;
    const c = this.open(CK.REPAIR, '', v.pos.x, v.pos.z);
    if (!c) return this.deny('REPAIR', 'too many requests open');
    let best: any = null, bd = 900 * 900;
    for (const s of g.soldiers) {
      if (s.team !== p.team || !s.alive || s.isPlayer || s.vehicle || s.role !== Role.MECHANIC || s.repTask >= 0 || s.downed || s.pow) continue;
      // Aviation mechanics first for aircraft, ground mechanics for hulls (either will do).
      const pref = (s.profile === 13) === aviation ? 1 : 1.6;
      const d = ((s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2) * pref * pref;
      if (d < bd) { bd = d; best = s; }
    }
    if (!best) { this.release(c); return this.deny('REPAIR', 'no mechanic in reach'); }
    best.repTask = v.id; c.rk = RK.SOLDIER; c.who.push(best.id); c.cs = `${best.callsign || 'Mech.'} ${best.name || best.id}`; c.extra = { v };
    this.accepted(c, RCh.LOG);
    return true;
  }

  private tow(): boolean {
    const g = this.game, p = g.player, v = p.vehicle, O = g.ai && g.ai.orchestrator;
    if (!v) return this.deny('TOWING', 'not in a vehicle');
    if (v.isAircraft || v.def.kind !== 'ground') return this.deny('TOWING', 'aircraft are not towed');
    const w = towWeightTons(v.def);
    let rated = false;
    for (const o of g.vehicles.list) if (o.alive && o.team === p.team && o !== v && towRatingTons(o.def) >= w) { rated = true; break; }
    if (!rated) return this.deny('TOWING', `no recovery vehicle rated for ${w} t`);
    if (!O || !O.requestRecovery(v, 2)) return this.deny('TOWING', 'recovery already requested');
    const c = this.open(CK.TOW, '', v.pos.x, v.pos.z);
    if (!c) return this.deny('TOWING', 'too many requests open');
    c.rk = RK.VEH; c.extra = { v, w };
    const h = O.recoveryHelpers(v.id);
    for (const id of h) c.who.push(id);
    c.cs = h.length ? vehicleCallsign(g.vehicles.list[h[0]].def, h[0]) : 'RECOVERY';
    if (!h.length) { this.line(p.team, RCh.LOG, Sev.TACTICAL, Ph.TEXT, 'HQ', v.pos.x, v.pos.z, `Recovery request logged (${w} t) — no rated hull free yet, retrying.`, '', 0, 0, Out.ACCEPTED, c.id); return true; }
    this.accepted(c, RCh.LOG);
    return true;
  }

  private runway(): boolean {
    const g = this.game, p = g.player, v = p.vehicle;
    if (!v || !v.isAircraft || v.def.kind !== 'jet') return this.deny('RUNWAY', 'not flying a fixed-wing aircraft');
    const c = this.open(CK.RUNWAY, v.altitude > 3 ? 'LAND' : 'DEPART', v.pos.x, v.pos.z);
    if (!c) return this.deny('RUNWAY', 'too many requests open');
    c.rk = RK.NONE; c.cs = 'Tower'; c.extra = { v };
    this.line(p.team, RCh.AIR, Sev.ROUTINE, Ph.TEXT, 'You', v.pos.x, v.pos.z, `Tower, request ${c.mode === 'LAND' ? 'landing' : 'departure'}.`, '', 0, 0, Out.ACCEPTED, c.id);
    this.bannerCom = c.id; this.bannerT = g.time;
    return true;
  }

  /** Toggles "Available for Commissions" (vehicle). */
  toggleAvailable(): void {
    const p = this.game.player;
    this.available = !this.available;
    if (this.available) this.offerT = Math.min(this.offerT, 4);
    this.line(p.team, RCh.HQ, Sev.ROUTINE, Ph.TEXT, 'You', p.pos.x, p.pos.z, this.available ? `${p.vehicle ? vehicleCallsign(p.vehicle.def, p.vehicle.id) : 'Player'} available for commissions.` : 'No longer available for commissions.');
  }

  /** Toggles "Open for Squads" (vehicle with passenger seats). */
  toggleOpen(): void {
    const p = this.game.player;
    this.openForSquads = !this.openForSquads;
    this.line(p.team, RCh.VEH, Sev.ROUTINE, Ph.TEXT, 'You', p.pos.x, p.pos.z, this.openForSquads ? 'Vehicle open for squads — seats free.' : 'Vehicle closed to squads.');
  }

  /** Extraction vote: each squadmate's yes from his state (stress, wounds, ammo, losses). */
  vote(): { yes: number; n: number } {
    const g = this.game, p = g.player, q = p.squad, st = g.ai && g.ai.st;
    let yes = 1, n = 1;
    if (!q) return { yes, n };
    const losses = q.count > 0 ? 1 - q.alive / q.count : 0;
    for (let i = 0; i < q.count; i++) {
      const s = g.soldiers[q.members[i]];
      if (!s || s === p || !s.alive || s.pow) continue;
      n++;
      const sup = st ? st.suppression[s.id] : 0, mor = st ? st.morale[s.id] : 0.7;
      const ammo = s.rifle ? (s.rifle.ammo + Math.min(s.rifle.reserve, 300)) / Math.max(1, (s.rifle.def.mag || 30) * 4) : 1;
      const want = sup * 0.9 + (1 - mor) * 0.8 + (s.health < 60 ? 0.4 : 0) + (ammo < 0.3 ? 0.35 : 0) + losses * 0.8 + (p.health < 50 ? 0.3 : 0);
      if (want > 0.45) yes++;
    }
    return { yes, n };
  }

  /** A sub-order on commission `id` (COM tab). */
  sub(id: number, what: string, arg = ''): void {
    const c = this.commissions.find((k) => k.active && k.id === id);
    if (!c) return;
    const g = this.game, p = g.player;
    switch (what) {
      case 'CANCEL':
        this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.CANCEL, c.cs || 'HQ', c.x, c.z, '', '', 0, 0, Out.CANCELLED, c.id);
        if (c.rk === RK.MSG && c.msg && c.msg.id === c.msgId) g.ai.radio.callOff(c.msg, 'cancelled by requester', g.time);
        if (c.kind === CK.TOW && c.extra && c.extra.v) g.ai.orchestrator.cancelRecovery(c.extra.v.id);
        this.stats.cancels++;
        this.release(c);
        break;
      case 'REQUEST INFO': {
        const info = this.infoText(c);
        this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.INFO, c.cs || 'HQ', c.x, c.z, info, '', this.etaOf(c), 0, 0, c.id);
        break;
      }
      case 'ADDITIONS': {
        const prio = arg || 'INF';
        if (c.kind === CK.BACKUP && this.addBackup(c, prio)) { c.extra.prio.push(prio); this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.TEXT, 'HQ', c.x, c.z, `Adding ${prio === 'ARM' ? 'armour' : prio === 'AIR' ? 'air' : 'infantry'} to your backup.`, '', 0, 0, Out.ACCEPTED, c.id); }
        else this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.DENIED, 'HQ', c.x, c.z, `${prio} addition`, 'nothing free', 0, 0, Out.DENIED, c.id);
        break;
      }
      case 'REQUEST':
        if (c.kind === CK.MEDICAL && this.addMedic(c)) { const s = g.soldiers[c.who[c.who.length - 1]]; this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.MORE, `${s.callsign} ${s.name || s.id}`, c.x, c.z, '', '', 0, 0, 0, c.id); }
        else this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.DENIED, 'HQ', c.x, c.z, 'more medics', 'none free', 0, 0, Out.DENIED, c.id);
        break;
      case 'URGENCY':
        for (const id of c.who) { const s = g.soldiers[id]; if (s) s.hurry = g.time + 60; }
        this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.URGENT, c.cs, c.x, c.z, '', '', 0, 0, 0, c.id);
        break;
      case 'UPDATE TARGET':
        if (c.kind === CK.ARTY && c.msg && c.msg.id === c.msgId && c.msg.state !== MsgState.DONE && c.msg.state !== MsgState.FREE && Number.isFinite(+arg.split(',')[0])) {
          const [x, z] = arg.split(',').map(Number);
          c.msg.x = x; c.msg.z = z; c.x = x; c.z = z;
          this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.TEXT, 'You', x, z, `Target moved — adjust fire to grid ${gridRef(x, z, g.map.terrain.size / 2)}.`, '', 0, 0, 0, c.id);
        }
        break;
    }
  }

  private infoText(c: Commission): string {
    const g = this.game;
    if (c.rk === RK.SQUAD) {
      let n = 0; const roles = new Set<string>();
      for (const id of c.who) { const q = g.ai.squads.squads[id]; if (!q) continue; n += q.alive; for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s && s.alive) roles.add(String(s.callsign || '').split(' ')[0]); } }
      return `${n} men coming (${[...roles].slice(0, 4).join(', ')})`;
    }
    if (c.rk === RK.SOLDIER) return `${c.who.length} ${c.kind === CK.REPAIR ? 'mechanic' : 'medic'}${c.who.length > 1 ? 's' : ''} coming`;
    if (c.rk === RK.VEH) return `${c.who.length} recovery hull${c.who.length > 1 ? 's' : ''} (${c.extra && c.extra.w} t job)`;
    if (c.rk === RK.MSG && c.msg) {
      const m = c.msg;
      if (m.state === MsgState.CLAIMED && m.claimedBy >= 0) { const v = g.vehicles.list[m.claimedBy]; return v ? `${v.def.label} answering` : 'a unit answering'; }
      return m.state === MsgState.OPEN ? 'still looking for a unit' : 'no unit on it';
    }
    return 'standing by';
  }

  private etaOf(c: Commission): number {
    const d = this.responderDist(c);
    return d / (c.rk === RK.SQUAD ? SQUAD_SPEED : c.rk === RK.SOLDIER ? 3 : c.rk === RK.MSG ? 30 : MOUNTED_SPEED);
  }

  /** Distance of the commission's lead responder to its target (m; 0 when none). */
  responderDist(c: Commission): number {
    const P = this.responderPos(c);
    return P ? Math.hypot(P[0] - c.x, P[1] - c.z) : 0;
  }

  private readonly _rp = [0, 0];
  private responderPos(c: Commission): number[] | null {
    const g = this.game, o = this._rp;
    if (c.rk === RK.SQUAD) { const q = g.ai.squads.squads[c.who[0]]; if (!q) return null; o[0] = q.cx; o[1] = q.cz; return o; }
    if (c.rk === RK.SOLDIER) { const s = g.soldiers[c.who[0]]; if (!s) return null; o[0] = s.pos.x; o[1] = s.pos.z; return o; }
    if (c.rk === RK.VEH) { const v = g.vehicles.list[c.who[0]]; if (!v) return null; o[0] = v.pos.x; o[1] = v.pos.z; return o; }
    if (c.rk === RK.MSG && c.msg && c.msg.state === MsgState.CLAIMED && c.msg.claimedBy >= 0) { const v = g.vehicles.list[c.msg.claimedBy]; if (!v) return null; o[0] = v.pos.x; o[1] = v.pos.z; return o; }
    return null;
  }

  private release(c: Commission): void {
    const g = this.game;
    if (!c.active) return;
    if (c.rk === RK.SQUAD) for (const id of c.who) { const q = g.ai.squads.squads[id]; if (q && q.held === 'player backup') { q.held = ''; q.order = Order.NONE; } }
    if (c.rk === RK.SOLDIER) for (const id of c.who) { const s = g.soldiers[id]; if (s) { s.medTask = -1; s.repTask = -1; } }
    c.active = false; c.who.length = 0; c.msg = null;
    if (this.bannerCom === c.id) this.bannerCom = -1;
  }

  // ---------------------------------------------------------------- 2 Hz update

  update(dt: number): void {
    if ((this.t2 -= dt) > 0) return;
    this.t2 = 0.5;
    if (this.talk) this.talk.update(0.5);
    const g = this.game, p = g.player;
    if (!p) return;
    for (const c of this.commissions) if (c.active) this.track(c);
    if (p.vehicle) { this.crew(); this.offers(); this.liftTick(); }
    else { this.available = false; this.openForSquads = false; if (this.offer.active && this.offer.kind !== 'backup') this.offer.active = false; this.lifts.length = 0; }
    if (this.offer.active && g.time > this.offer.until) this.offer.active = false;
  }

  /** COM telemetry of one commission: position updates, delays, handoff, near / arrival, completion. */
  private track(c: Commission): void {
    const g = this.game, p = g.player, time = g.time;
    if (c.team !== p.team) { this.release(c); return; }
    // Targets that follow the player (backup, medical, repair, tow).
    if (c.kind === CK.BACKUP || c.kind === CK.MEDICAL) { c.x = p.pos.x; c.z = p.pos.z; for (const id of c.who) { const q = c.rk === RK.SQUAD ? g.ai.squads.squads[id] : null; if (q && q.held === 'player backup') { q.destX = c.x; q.destZ = c.z; } } }
    if (c.kind === CK.RUNWAY) { this.runwayTick(c); return; }
    if (c.rk === RK.MSG) { this.msgTick(c); return; }
    // Responder lost: hand off (at most twice), else abort.
    const lost = !this.responderOk(c);
    if (lost) {
      const why = c.rk === RK.SQUAD ? 'squad combat-ineffective' : c.rk === RK.SOLDIER ? 'man down' : 'hull knocked out';
      this.line(p.team, RCh.COM, Sev.URGENT, Ph.HANDOFF, c.cs || 'HQ', c.x, c.z, why, '', 0, 0, Out.ABORTED, c.id);
      const first = c.who[0];
      c.who.shift();
      if (c.rk === RK.SOLDIER) { const s = g.soldiers[first]; if (s) { s.medTask = -1; s.repTask = -1; } }
      if (c.rk === RK.SQUAD) { const q = g.ai.squads.squads[first]; if (q && q.held === 'player backup') { q.held = ''; q.order = Order.NONE; } }
      if (!c.who.length && c.handoffs < 2) {
        c.handoffs++; this.stats.handoffs++;
        const ok = c.kind === CK.BACKUP ? this.addBackup(c, c.extra.prio[0]) : c.kind === CK.MEDICAL ? this.addMedic(c) : false;
        if (ok) { c.near = false; c.lastD = 1e9; c.progT = time; c.cs = c.rk === RK.SQUAD ? squadCallsign(g, g.ai.squads.squads[c.who[0]]) : c.cs; this.accepted(c, RCh.COM); }
      }
      if (!c.who.length) { this.release(c); return; }
    }
    const d = this.responderDist(c);
    if (d < c.lastD - 5) { c.lastD = d; c.progT = time; }
    c.eta = this.etaOf(c);
    if (!c.arrived) {
      if (d < (c.kind === CK.MEDICAL ? 5 : c.kind === CK.REPAIR ? 9 : 35)) {
        c.arrived = true; c.arrivedT = time; c.state = Out.ARRIVED; this.stats.arrivals++;
        this.line(p.team, RCh.COM, Sev.TACTICAL, c.kind === CK.MEDICAL ? Ph.MEDIC : c.kind === CK.REPAIR ? Ph.REPAIR : Ph.ARRIVE, c.cs, c.x, c.z, c.kind === CK.REPAIR ? 'hull' : '', '', 0, 0, Out.ARRIVED, c.id);
      } else if (d < (c.kind === CK.MEDICAL || c.kind === CK.REPAIR ? 60 : 120) && !c.near) { c.near = true; this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.NEAR, c.cs, c.x, c.z, '', '', 0, d, Out.ENROUTE, c.id); }
      else if (time - c.progT > 15 && time - c.delayT > 20) {
        c.delayT = time;
        const q = c.rk === RK.SQUAD ? g.ai.squads.squads[c.who[0]] : null;
        const why = q && q.suppressionAvg > 0.3 ? 'pinned by fire' : q && q.vehicle >= 0 ? 'route blocked for the vehicle' : 'route blocked';
        const P = this.responderPos(c);
        this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.DELAY, c.cs, P ? P[0] : c.x, P ? P[1] : c.z, why, '', 0, 0, Out.ENROUTE, c.id);
        // Stalled for too long: hand the job to the next unit.
        if (time - c.progT > 45 && c.handoffs < 2 && (c.kind === CK.BACKUP || c.kind === CK.MEDICAL)) {
          const first = c.who[0];
          if (c.rk === RK.SQUAD) { const q2 = g.ai.squads.squads[first]; if (q2) { q2.held = ''; q2.order = Order.NONE; q2.reserveT = time; } }
          if (c.rk === RK.SOLDIER) { const s = g.soldiers[first]; if (s) s.medTask = -1; }
          c.who.shift(); c.handoffs++; this.stats.handoffs++;
          const ok = c.kind === CK.BACKUP ? this.addBackup(c, c.extra.prio[0]) : this.addMedic(c);
          this.line(p.team, RCh.COM, Sev.URGENT, Ph.HANDOFF, c.cs, c.x, c.z, 'blocked too long', '', 0, 0, Out.ABORTED, c.id);
          if (ok) { c.progT = time; c.lastD = 1e9; c.cs = c.rk === RK.SQUAD ? squadCallsign(g, g.ai.squads.squads[c.who[0]]) : c.cs; this.accepted(c, RCh.COM); } else if (!c.who.length) { this.release(c); return; }
        }
      } else if (time - c.posT > 8) {
        c.posT = time;
        const P = this.responderPos(c);
        if (P) this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.POS, c.cs, P[0], P[1], '', '', c.eta, 0, Out.ENROUTE, c.id);
      }
      return;
    }
    // On station.
    if (c.kind === CK.MEDICAL) {
      const s = g.soldiers[c.who[0]], pat = c.extra.patients[c.extra.cursor] ?? -1, pt = pat >= 0 ? g.soldiers[pat] : null;
      if (!pt || !pt.alive || pt.health >= 99 || time - c.arrivedT > 40) {
        c.extra.cursor++;
        if (c.extra.cursor >= c.extra.patients.length) { this.complete(c, 'treatment'); return; }
        if (s) s.medTask = c.extra.patients[c.extra.cursor];
      }
    } else if (c.kind === CK.REPAIR) {
      const v = c.extra.v;
      if (!v.alive || (v.health >= v.def.health * 0.97 && !(v.dmgState && v.dmgState.integ && v.dmgState.integ.some((k: number) => k < 0.6))) || time - c.arrivedT > 120) this.complete(c, 'repairs');
    } else if (c.kind === CK.BACKUP && time - c.arrivedT > 90) this.complete(c, 'backup');
    else if (c.kind === CK.TOW) {
      const O = g.ai.orchestrator;
      if (!O.recoveryHelpers(c.extra.v.id).length) this.complete(c, 'recovery');
    }
  }

  private responderOk(c: Commission): boolean {
    const g = this.game;
    if (!c.who.length) return false;
    if (c.rk === RK.SQUAD) { const q = g.ai.squads.squads[c.who[0]]; return !!q && q.alive >= 2; }
    if (c.rk === RK.SOLDIER) { const s = g.soldiers[c.who[0]]; return !!s && s.alive && !s.downed && !s.pow; }
    if (c.rk === RK.VEH) {
      const v = g.vehicles.list[c.who[0]];
      if (c.kind === CK.TOW) { const h = g.ai.orchestrator.recoveryHelpers(c.extra.v.id); if (!h.length) return c.arrived; }
      return !!v && v.alive;
    }
    return true;
  }

  /** Commissions answered through a radio-bus ticket (CAS, fire missions, supply, extraction). */
  private msgTick(c: Commission): void {
    const g = this.game, p = g.player, m = c.msg, time = g.time;
    if (!m || m.id !== c.msgId) { this.release(c); return; }
    if (m.state === MsgState.CLAIMED && m.claimedBy >= 0) {
      const v = g.vehicles.list[m.claimedBy];
      const cs = v ? vehicleCallsign(v.def, v.id) : 'UNIT';
      if (c.state !== Out.ENROUTE || cs !== c.cs) {
        if (c.state === Out.ENROUTE && cs !== c.cs) { this.line(p.team, RCh.COM, Sev.URGENT, Ph.HANDOFF, c.cs, c.x, c.z, 'handed back', '', 0, 0, Out.ABORTED, c.id); this.stats.handoffs++; }
        c.cs = cs; c.state = Out.ENROUTE; c.lastD = 1e9; c.progT = time; c.near = false;
        const d = v ? Math.hypot(v.pos.x - c.x, v.pos.z - c.z) : 0, sp = v && v.isAircraft ? 60 : MOUNTED_SPEED;
        this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.ACCEPT, cs, c.x, c.z, '', '', d / sp, 0, Out.ENROUTE, c.id);
        this.bannerCom = c.id; this.bannerT = time;
      }
      // Artillery does not drive to the target: battery readiness / splash reports instead of position telemetry.
      if (c.kind === CK.ARTY) {
        if (time - c.posT > 12) { c.posT = time; this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.TEXT, cs, c.x, c.z, m.status && /fir|shot|splash|round/i.test(String(m.status)) ? `${cs}: rounds out — splash shortly.` : `${cs}: guns laid on ${gridRef(c.x, c.z, g.map.terrain.size / 2)}, standing by to fire.`, '', 0, 0, Out.ENROUTE, c.id); }
        if (c.extra && time > c.extra.askT) { c.extra.askT = time + 45; this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.ARTY_INTEL, cs, c.x, c.z, '', '', 0, 0, 0, c.id); }
        return;
      }
      const d = v ? Math.hypot(v.pos.x - c.x, v.pos.z - c.z) : 0;
      if (d < c.lastD - 10) { c.lastD = d; c.progT = time; }
      if (!c.near && d < (v && v.isAircraft ? 600 : 150)) { c.near = true; this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.NEAR, cs, c.x, c.z, '', '', 0, d, Out.ENROUTE, c.id); }
      else if (time - c.progT > 20 && time - c.delayT > 60) { c.delayT = time; this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.DELAY, cs, v ? v.pos.x : c.x, v ? v.pos.z : c.z, v && v.isAircraft ? 'air defences on the route' : 'route blocked', '', 0, 0, Out.ENROUTE, c.id); }
      else if (time - c.progT <= 20 && time - c.posT > 15 && v) { c.posT = time; this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.POS, cs, v.pos.x, v.pos.z, '', '', d / (v.isAircraft ? 60 : MOUNTED_SPEED), 0, Out.ENROUTE, c.id); }
    } else if (m.state === MsgState.DONE) {
      const ok = !/called off|fail|abort/i.test(String(m.outcome || ''));
      if (ok && c.state === Out.ENROUTE) this.complete(c, CK_NAMES[c.kind].toLowerCase());
      else { this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.TEXT, 'HQ', c.x, c.z, `${CK_NAMES[c.kind]}: ${m.outcome || 'no unit answered'}.`, '', 0, 0, ok ? Out.COMPLETED : Out.ABORTED, c.id); this.release(c); }
    } else if (m.state === MsgState.FREE || (m.state === MsgState.OPEN && time - c.t0 > 90)) {
      this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.DENIED, 'HQ', c.x, c.z, CK_NAMES[c.kind].toLowerCase(), 'no unit could take it', 0, 0, Out.DENIED, c.id);
      if (m.state === MsgState.OPEN) g.ai.radio.callOff(m, 'no taker', time);
      this.release(c);
    } else if (m.state === MsgState.OPEN && c.state === Out.ENROUTE) {
      // Handed back: waiting for the next provider (automatic fallback handoff).
      this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.HANDOFF, c.cs, c.x, c.z, 'handed back', '', 0, 0, Out.ABORTED, c.id);
      c.state = Out.ACCEPTED; c.cs = 'HQ'; this.stats.handoffs++;
    }
  }

  private runwayTick(c: Commission): void {
    const g = this.game, p = g.player, v = c.extra.v, atc = g.atc;
    if (!v.alive || p.vehicle !== v || g.time - c.t0 > 150) { this.release(c); return; }
    if (c.mode === 'DEPART') {
      if (v.altitude > 8) { this.complete(c, 'departure'); return; }
      if (atc && atc.mayDepart(v, true) && !c.arrived) { c.arrived = true; this.line(p.team, RCh.AIR, Sev.TACTICAL, Ph.TEXT, 'Tower', v.pos.x, v.pos.z, `${vehicleCallsign(v.def, v.id)}, runway is yours — cleared for take-off.`, '', 0, 0, Out.ACCEPTED, c.id); }
    } else {
      if (v.altitude < 1.5 && v.speed < 15) { this.complete(c, 'landing'); return; }
      if (atc && atc.mayLand(v, true) && !c.arrived) { c.arrived = true; this.line(p.team, RCh.AIR, Sev.TACTICAL, Ph.TEXT, 'Tower', v.pos.x, v.pos.z, `${vehicleCallsign(v.def, v.id)}, cleared to land.`, '', 0, 0, Out.ACCEPTED, c.id); }
    }
  }

  private complete(c: Commission, what: string): void {
    const p = this.game.player;
    this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.COMPLETE, c.cs || 'HQ', c.x, c.z, what, '', 0, 0, Out.COMPLETED, c.id);
    this.release(c);
  }

  // ---------------------------------------------------------------- CREW spotting

  private crew(): void {
    const g = this.game, p = g.player, v = p.vehicle, time = g.time;
    if (time < this.crewT || !this.crewAboard(v)) return;
    this.crewT = time + 1.5;
    const yaw = v.yaw, vx = v.pos.x, vz = v.pos.z;
    let best: any = null, bd = 1e12, bv = false;
    for (const o of g.vehicles.list) {
      if (!o.alive || o.team === p.team || !o.occupied || o.cargoOf) continue;
      const d2 = (o.pos.x - vx) ** 2 + (o.pos.z - vz) ** 2;
      if (d2 > 900 * 900 || d2 >= bd) continue;
      if (!this.ready(o.id * 8 + 1, 25)) continue;
      best = o; bd = d2; bv = true;
    }
    if (!best) {
      for (const s of g.soldiers) {
        if (!s.alive || s.team === p.team || s.vehicle || s.pow) continue;
        const d2 = (s.pos.x - vx) ** 2 + (s.pos.z - vz) ** 2;
        if (d2 > 280 * 280 || d2 >= bd) continue;
        best = s; bd = d2; bv = false;
      }
      if (best && !this.ready(((Math.round(best.pos.x / 60) + 64) * 128 + Math.round(best.pos.z / 60) + 64) * 8 + 2, 30)) best = null;
    }
    if (!best) return;
    const h = g.map.terrain.height(vx, vz) + 2.5, th = g.map.terrain.height(best.pos.x, best.pos.z) + (bv ? 2 : 1.2);
    if (!g.physics.losClear(vx, Math.max(h, v.pos.y + 2), vz, best.pos.x, Math.max(th, best.pos.y + 1), best.pos.z)) return;
    this.mark(bv ? best.id * 8 + 1 : ((Math.round(best.pos.x / 60) + 64) * 128 + Math.round(best.pos.z / 60) + 64) * 8 + 2);
    const clk = clockOf(yaw, best.pos.x - vx, best.pos.z - vz), d = Math.sqrt(bd);
    const what = bv ? `[Enemy ${best.def.label}]` : 'Enemy infantry';
    this.line(p.team, RCh.CREW, bv ? Sev.URGENT : Sev.TACTICAL, Ph.CLOCK, crewName(v), best.pos.x, best.pos.z, what, '', clk, d);
    this.stats.crewCalls++;
    // Morale colour: suppression on the hull → panic; a kill streak → confidence (from the vehicle's recent hits).
    const sup = g.ai && g.ai.st && v.seats[1] && v.seats[1].ai ? g.ai.st.suppression[v.seats[1].id] : 0;
    if (sup > 0.6 && this.cool('panic', 25)) this.line(p.team, RCh.CREW, Sev.URGENT, Ph.PANIC, crewName(v), vx, vz, 'Too much fire — we need to pull back!');
  }

  // ---------------------------------------------------------------- PLAYER COMMISSIONS (bot → player)

  private offers(): void {
    const g = this.game, p = g.player, v = p.vehicle, time = g.time;
    if (this.offer.active || time < this.offerT) return;
    this.offerT = time + (this.available ? 20 : 60);
    if (!this.available && Math.random() < 0.6) return;
    const def = v.def, team = p.team, flags = g.capture.flags, cmd = g.ai.commanders ? g.ai.commanders[team] : null;
    const threatened = () => { let best: any = null, bn = 2; for (let i = 0; i < flags.length; i++) { const f = flags[i], n = cmd && cmd.enemyNear ? cmd.enemyNear[i] : 0; if (f.owner === team && n > bn) { bn = n; best = f; } } return best; };
    const o = this.offer;
    let text = '', from = 'HQ', target: any = null, kind = '';
    if (def.medical) {
      let best: any = null, bd = 900 * 900;
      for (const s of g.soldiers) if (s.team === team && s.alive && s.downed) { const d = (s.pos.x - v.pos.x) ** 2 + (s.pos.z - v.pos.z) ** 2; if (d < bd) { bd = d; best = s; } }
      if (best) { kind = 'medevac'; target = { x: best.pos.x, z: best.pos.z }; from = 'Med.'; text = `casualties at grid ${gridRef(best.pos.x, best.pos.z, g.map.terrain.size / 2)} — MEDEVAC shuttle requested.`; }
    } else if (def.role === 'supply') {
      const L = g.logistics; let best: any = null, low = 0.5;
      if (L && L.locations) for (const loc of L.locations) { if (loc.team !== team) continue; const fr = loc.frac !== undefined ? loc.frac : loc.stock !== undefined && loc.cap ? loc.stock / loc.cap : 1; if (fr < low) { low = fr; best = loc; } }
      const f = best || threatened();
      if (f) { kind = 'delivery'; target = { x: f.x, z: f.z, name: f.name || this.landmark(f.x, f.z) }; from = 'LOG'; text = `crate delivery needed at ${target.name || gridRef(f.x, f.z, g.map.terrain.size / 2)}.`; }
    } else if (def.role === 'transport' || def.role === 'airlift' || (def.seats && def.seats.filter((s: any) => s.role === 'passenger').length >= 4)) {
      let best: any = null, bd = 500 * 500;
      for (const q of g.ai.squads.squads) {
        if (q.team !== team || q.kind !== 0 || q === p.squad || q.alive < 3 || q.held || q.reserveHeld || q.vehicle >= 0 || !q.objective || q.objective.owner === team) continue;
        const d = (q.cx - v.pos.x) ** 2 + (q.cz - v.pos.z) ** 2;
        if (d < bd && Math.hypot(q.objective.x - q.cx, q.objective.z - q.cz) > 300) { bd = d; best = q; }
      }
      if (best) { kind = 'lift'; target = { x: best.cx, z: best.cz, q: best, flag: best.objective }; from = squadCallsign(g, best); text = `${def.kind === 'heli' ? 'hot-LZ insertion' : 'troop lift'} from grid ${gridRef(best.cx, best.cz, g.map.terrain.size / 2)} to ${best.objective.name}?`; }
    } else if (v.isAircraft) {
      const f = threatened();
      if (f) { kind = 'cas'; target = { x: f.x, z: f.z, name: f.name }; text = `CAS strike requested on the attackers at ${f.name}.`; }
    } else if (def.role === 'armor') {
      const f = threatened();
      if (f) { kind = 'spearhead'; target = { x: f.x, z: f.z, name: f.name }; text = `armoured support needed at ${f.name} — they are pushing in.`; }
    }
    if (!kind) return;
    o.active = true; o.kind = kind; o.text = text; o.from = from; o.x = target.x; o.z = target.z; o.t = time; o.until = time + 25; o.target = target;
    this.line(team, RCh.HQ, Sev.TACTICAL, Ph.OFFER, from, target.x, target.z, `PLAYER COMMISSION — ${text}`);
    this.stats.offers++;
  }

  /** The player answers the pending commission offer. */
  answerOffer(accept: boolean): void {
    const o = this.offer, g = this.game, p = g.player;
    if (!o.active) return;
    o.active = false;
    if (!accept) { this.line(p.team, RCh.HQ, Sev.ROUTINE, Ph.TEXT, 'You', o.x, o.z, 'Unable — declining commission.'); return; }
    this.stats.offersTaken++;
    const c = this.open(CK.OFFER, o.kind, o.x, o.z);
    if (!c) return;
    c.rk = RK.NONE; c.cs = o.from; c.extra = { target: o.target, kind: o.kind };
    this.line(p.team, RCh.COM, Sev.TACTICAL, Ph.TEXT, 'You', o.x, o.z, `Commission accepted: ${o.text}`, '', 0, 0, Out.ACCEPTED, c.id);
    this.bannerCom = c.id; this.bannerT = g.time;
    if (o.kind === 'lift' && o.target.q && p.vehicle) this.bookLift(o.target.q);
    if (g.hud && g.hud.ping) g.hud.ping(o.x, o.z);
  }

  // ---------------------------------------------------------------- squads riding with the player

  private bookLift(q: any): boolean {
    const g = this.game, v = g.player.vehicle;
    if (!v || !q || !q.objective) return false;
    if (this.lifts.some((L) => L.q === q)) return true;
    // Room for most of them, beside the squads already booked; otherwise the lift is refused, not swapped.
    if (g.ai.orchestrator.freeSeats(v) < Math.max(1, Math.min(2, q.dismounted), q.dismounted - 1)) return false;
    const n = g.ai.orchestrator.boardSquad(v, q);
    if (n <= 0) return false;
    this.lifts.push({ q, flag: q.objective, t: g.time, boarded: false });
    return true;
  }

  /** One booked squad: aboard, at its flag, or given up after 90 s. */
  private tickLift(L: { q: any; flag: any; t: number; boarded: boolean }, v: any, p: any, time: number): void {
    const g = this.game, off = () => { const i = this.lifts.indexOf(L); if (i >= 0) this.lifts.splice(i, 1); };
    let aboard = 0;
    for (let i = 1; i < v.seats.length; i++) { const s = v.seats[i]; if (s && s.squad === L.q) aboard++; }
    if (!L.boarded && aboard > 0 && aboard >= Math.min(L.q.alive, 2)) {
      L.boarded = true; this.stats.lifts++;
      this.line(p.team, RCh.CREW, Sev.ROUTINE, Ph.BOARD, squadCallsign(g, L.q), L.flag.x, L.flag.z, L.flag.name);
      this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.BOARD, squadCallsign(g, L.q), L.flag.x, L.flag.z, L.flag.name);
    }
    if (L.boarded && aboard === 0) { off(); return; }
    if (L.boarded && v.speed < 3 && Math.hypot(v.pos.x - L.flag.x, v.pos.z - L.flag.z) < 90) {
      this.line(p.team, RCh.CREW, Sev.ROUTINE, Ph.DROP, squadCallsign(g, L.q), v.pos.x, v.pos.z, L.flag.name);
      // Only the squad whose stop this is; the others stay in for theirs.
      g.ai.orchestrator.dismountPassengers(v, L.q);
      for (const c of this.commissions) if (c.active && c.kind === CK.OFFER && c.extra && c.extra.kind === 'lift' && (!c.extra.target.q || c.extra.target.q === L.q)) this.complete(c, 'lift');
      off();
      return;
    }
    if (!L.boarded && time - L.t > 90) { g.ai.orchestrator.dismountPassengers(v, L.q); off(); }
  }

  private liftTick(): void {
    const g = this.game, p = g.player, v = p.vehicle, time = g.time;
    // Open for squads: the nearest free squad close by books seats; with seats left, the next one going the same way.
    if (this.openForSquads && v.speed < 3 && this.lifts.length < 4) {
      let best: any = null, bd = 160 * 160;
      const free = g.ai.orchestrator.freeSeats(v), first = this.lifts.length ? this.lifts[0].flag : null;
      for (const q of g.ai.squads.squads) {
        if (q.team !== p.team || q.kind !== 0 || q === p.squad || q.alive < 2 || q.held || q.reserveHeld || q.vehicle >= 0 || q.opId >= 0 || !q.objective || q.objective.owner === p.team) continue;
        if (free < Math.max(1, Math.min(2, q.dismounted), q.dismounted - 1)) continue;
        if (first && Math.hypot(q.objective.x - first.x, q.objective.z - first.z) > 300) continue;
        const d = (q.cx - v.pos.x) ** 2 + (q.cz - v.pos.z) ** 2;
        if (d < bd) { bd = d; best = q; }
      }
      if (best) this.bookLift(best);
    }
    for (const L of this.lifts.slice()) this.tickLift(L, v, p, time);
    // Other accepted commissions complete on arrival.
    for (const c of this.commissions) {
      if (!c.active || c.kind !== CK.OFFER || c.extra.kind === 'lift') continue;
      if (Math.hypot(v.pos.x - c.x, v.pos.z - c.z) < (v.isAircraft ? 400 : 70)) this.line(p.team, RCh.COM, Sev.ROUTINE, Ph.COMM_DONE, c.cs, c.x, c.z), this.release(c);
    }
  }
}

// ================================================================ helpers

/** Classifies a legacy line onto the 9 normal channels. */
export function classify(oldCh: number, intent: string, text: string, s: any): number {
  const role = s ? s.role : -1;
  if (role === Role.SF) return RCh.SPF;
  if (oldCh === 2) return RCh.AIR;
  if (/recon|intel|spotted|observ|dossier/i.test(intent) || role === Role.SCOUT || role === Role.SNIPER) return RCh.REC;
  if (/build|engineer|trench|checkpoint/i.test(intent) || /trench|checkpoint|fortif|engineer/i.test(text) || role === Role.ENGINEER || role === Role.SAPPER) return RCh.ENG;
  const log = /resupply|supply|stock|pickup|medevac|casualt|litter|ammunition|tow|repair|pow|prisoner/i;
  if (oldCh === 1) return log.test(intent) || log.test(text) ? RCh.LOG : RCh.VEH;
  if (oldCh === 0) return RCh.INF;
  return log.test(intent) || log.test(text) ? RCh.LOG : RCh.HQ;
}

function outCode(s: string): number {
  switch (s) { case 'ACCEPTED': return Out.ACCEPTED; case 'ENROUTE': return Out.ENROUTE; case 'DENIED': return Out.DENIED; case 'COMPLETED': return Out.COMPLETED; case 'ABORTED': return Out.ABORTED; case 'MAYDAY': return Out.MAYDAY; }
  return Out.NONE;
}

const PART = ['engine', 'transmission', 'tracks', 'turret ring', 'gun', 'ammo rack', 'fuel tank', 'optics', 'main rotor', 'tail rotor', 'engine', 'control surfaces'];
function partName(m: number): string { return PART[m] || 'systems'; }
function crewName(v: any): string { return `${vehicleCallsign(v.def, v.id)} crew`; }
function squadCallsign(_g: any, q: any): string {
  if (!q) return 'SQUAD';
  const pool = ['ALPHA', 'BRAVO', 'CHARLIE', 'DELTA', 'ECHO', 'FOXTROT', 'GOLF', 'HOTEL'];
  return q.sfName || `${teamName(q.team).slice(0, 3)} ${pool[q.id % pool.length]}-${(q.id >> 3) + 1}`;
}
function hashKey(s: string): number { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
