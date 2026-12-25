/**
 * The theatre commander's naval planner: what the respawnable craft (RHIBs, landing craft, missile boats, patrol
 * boats) and the amphibious ship are to do, decided by the commander through the same Q1–Q5 deliberation as his land
 * operations, and carried out by naval/craft-ops.js and naval/naval-ai.js.
 *
 * Doctrine (USMC TBS B2V1000, Amphibious Operations I & II):
 *  - Types of amphibious operation: ASSAULT (a landing force established ashore), RAID (a swift incursion with a
 *    planned withdrawal), DEMONSTRATION (a show of force to deceive the enemy about where the blow falls),
 *    WITHDRAWAL (forces taken off by sea), and support to others (search and rescue, resupply by sea).
 *  - Strength: the initiative — the landing force strikes at a point of its own choosing, the enemy's weakest.
 *    Weaknesses: the moment of landing (the force is most vulnerable crossing the beach), natural hazards (the shore:
 *    a beach that shelves too gently grounds the craft far out), and complexity (every part must come together).
 *  - PERMA: Planning (the initiating directive: the mission, the commander of the amphibious task force (CATF) and of
 *    the landing force (CLF), the amphibious objective area), Embarkation (combat loading: what lands first is loaded
 *    last), Rehearsal (the roll call and comms check before sailing), Movement (to the objective area by way of a
 *    rendezvous), Action (the assault: the landing force ashore), and the termination of the operation when its
 *    mission is accomplished and the forces are released.
 *
 * Each option is proposed with a utility and answered Q1 why / Q2 necessary / Q3 benefit / Q4 outcome / Q5 resources
 * (src/ai/deliberation.ts); Q6 moves on to the next best when one fails. The trace and the PERMA steps go into the
 * commander's journal and the naval radio net.
 */
import { settle } from '../core/shape.ts';
import { Deliberation } from './deliberation.ts';
import { Order, Insert } from './types.ts';

export const NavOpt = {
  AMPH_ASSAULT: 0, AMPH_DIRECT: 1, RAID: 2, DEMONSTRATION: 3, WITHDRAWAL: 4, LACM_STRIKE: 5, ASHM_STRIKE: 6,
  FIRE_SUPPORT: 7, SAR: 8, SEA_RESUPPLY: 9, HELO_TRANSFER: 10, SHIP_BOARD: 11, BOAT_LANDING: 12,
} as const;
export const NAV_OPT_NAMES = ['AMPHIBIOUS ASSAULT', 'SHORE-TO-SHORE LANDING', 'RAID', 'DEMONSTRATION', 'WITHDRAWAL BY SEA',
  'LAND-ATTACK STRIKE', 'ANTI-SHIP STRIKE', 'NAVAL GUNFIRE SUPPORT', 'SEARCH AND RESCUE', 'RESUPPLY BY SEA',
  'HELICOPTER TRANSFER', 'SHIP BOARDING', 'BOAT LANDING'];

const THINK = 6;
const FIRST = 75;
/** Coastal: the water's edge within this of a flag. */
const COASTAL = 320;

interface Cand { id: number; name: string; util: number; q: [number | boolean, number | boolean, number | boolean, number | boolean, number | boolean]; why: string; run: () => boolean }
interface NavOp { kind: string; t0: number; f: number; q?: any; craft?: any; beach?: any; obj?: any; done?: boolean; heli?: number; next?: string; amph?: any; lcs?: any[] }

export class NavalPlanner {
  private next = 0;
  private beaches: (any | null | undefined)[] = [];
  private cool: Float32Array;
  readonly ops: NavOp[] = [];
  readonly stats = { decisions: 0, none: 0, byKind: {} as Record<string, number> };
  lastTrace = '—';

  private readonly game: any;
  private readonly host: any;
  private readonly delib: Deliberation;
  private readonly note: (t: string) => void;
  /** Operation log (kept longer than the journal). */
  readonly log: (t: string) => void;

  constructor(game: any, host: any, delib: Deliberation, note: (t: string) => void, log: (t: string) => void) {
    this.game = game; this.host = host; this.delib = delib; this.note = note; this.log = log;
    this.cool = new Float32Array(64 * 16);
    this.next = FIRST + host.team * 3;
    settle(this, ['next']);
  }

  reset(): void { this.ops.length = 0; this.cool.fill(0); this.next = FIRST + this.host.team * 3; }

  private get C(): any { return this.game.craftOps; }
  private flags(): any[] { return this.game.capture.flags; }
  private team(): number { return this.host.team; }

  private radio(from: string, text: string): void {
    const g = this.game;
    if (g.radioLog && g.radioLog.push) g.radioLog.push(3, this.team(), from, text, false);
  }

  /** The beach for flag f (cached): null when it is not on the coast. */
  beachOf(f: number): any | null {
    if (this.beaches[f] !== undefined) return this.beaches[f];
    const fl = this.flags()[f], b = this.C ? this.C.beach(fl.x, fl.z) : null;
    return (this.beaches[f] = b && b.inland <= COASTAL ? b : null);
  }

  private cooled(kind: number, f: number, time: number): boolean { return time >= this.cool[kind * 64 + (f & 63)]; }
  private coolFor(kind: number, f: number, until: number): void { this.cool[kind * 64 + (f & 63)] = until; }

  /** Enemy-worked coastal guns covering a point (the beach approach). */
  private gunsOn(x: number, z: number, r = 1600): number {
    const co = this.game.coastal;
    if (!co || !co.guns) return 0;
    let n = 0;
    for (const G of co.guns) if (G.v.alive && co._team(G) === this.host.enemy && Math.hypot(G.v.pos.x - x, G.v.pos.z - z) < r) n++;
    return n;
  }

  private nearEnemyBase(x: number, z: number, r: number): boolean {
    for (const o of this.flags()) if (o.base && o.owner === this.host.enemy && Math.hypot(o.x - x, o.z - z) < r) return true;
    return false;
  }

  private ourBase(): { x: number; z: number } {
    for (const o of this.flags()) if (o.base && o.owner === this.team()) return o;
    return this.flags()[0];
  }

  /** Free infantry squads (not on an operation, not held), nearest (x, z) first, within r. */
  private freeSquads(x: number, z: number, r: number, n: number): any[] {
    const g = this.game, out: { q: any; d: number }[] = [];
    for (const q of g.ai.squads.squads) {
      if (q.team !== this.team() || q.kind !== 0 || q.opId >= 0 || q.garrison >= 0 || q.alive < 3 || q.held || q.reserveHeld || q.navalLanding || q.navalRaid || q.vehicle >= 0 || q.order === Order.AIRLIFT) continue;
      if (q.sf !== undefined && q.sf >= 0) continue;
      let player = false;
      for (let i = 0; i < q.count; i++) { const u = g.soldiers[q.members[i]]; if (u && u.isPlayer) player = true; }
      if (player) continue;
      const d = Math.hypot(q.cx - x, q.cz - z);
      if (d < r) out.push({ q, d });
    }
    out.sort((a, b) => a.d - b.d);
    return out.slice(0, n).map((o) => o.q);
  }

  /**
   * Our armour and supply vehicles, crewed and not on any task, within reach of a landing craft's slip: their own
   * crews drive them to the slip and aboard. The nearest first.
   */
  private liftVehicles(c: any, n: number, taken: Set<any>): any[] {
    const g = this.game, orch = g.ai.orchestrator, B = c.berth, H = this.host;
    if (!B || !B.edge || !c.L.craft || !c.L.craft.lane) return [];
    const laneLen = c.L.craft.lane.z1 - c.L.craft.lane.z0, laneW = c.L.craft.lane.w;
    const out: { v: any; d: number }[] = [];
    for (const v of g.vehicles.list) {
      if (!v.alive || v.team !== this.team() || !v.def || v.def.kind !== 'ground' || v.def.static || taken.has(v)) continue;
      if (v.def.role !== 'armor' && v.def.role !== 'supply') continue;
      const d0 = v.seats && v.seats[0];
      if (!d0 || !d0.alive || !d0.ai || d0.isPlayer) continue;
      let player = false;
      for (const s of v.seats) if (s && s.isPlayer) player = true;
      if (player) continue;
      if (v.craftLift || v._towed || v.cargoOf || (orch && orch.locked[v.id])) continue;
      const man = orch && orch.manifests[v.id];
      // (idle: parked, holding, on overwatch or coming back — not with a squad, not in one of the commander's operations)
      if (man && (man.squadId >= 0 || man.riderSquad >= 0 || ![0, 4, 5, 6].includes(man.mode))) continue;
      if (H.vehOp && H.vehOp[v.id] >= 0) continue;
      if (g.ships._deckShip && g.ships._deckShip(v)) continue;
      const half = v.def.half || [1.5, 1, 3];
      if (half[2] * 2 + 0.8 > laneLen || half[0] * 2 + 0.6 > laneW) continue;
      const d = Math.hypot(v.pos.x - B.edge.x, v.pos.z - B.edge.z);
      if (d < 1100) out.push({ v, d });
    }
    out.sort((a, b) => a.d - b.d);
    return out.slice(0, n).map((o) => o.v);
  }

  /** Our soldiers in the water round a wreck. */
  private swimmers(x: number, z: number): number {
    let n = 0;
    for (const u of this.game.soldiers) if (u.alive && u.team === this.team() && u.swimming && Math.hypot(u.pos.x - x, u.pos.z - z) < 420) n++;
    return n;
  }

  private nearestFree(list: any[], x: number, z: number): any | null {
    let best = null, bd = 1e18;
    for (const c of list) { const d = (c.pos.x - x) ** 2 + (c.pos.z - z) ** 2; if (d < bd) { bd = d; best = c; } }
    return best;
  }

  // ================================================================= deliberation

  think(time: number): void {
    const C = this.C, g = this.game;
    if (!C || time < this.next) return;
    this.next = time + THINK;
    this.tend(time);
    const team = this.team(), H = this.host, flags = this.flags(), F = flags.length;
    const base = this.ourBase();
    const cands: Cand[] = [];
    const add = (c: Cand) => cands.push(c);
    const NAI = g.navalAI;
    const amph = g.ships.list.find((s: any) => s.team === team && s.def.cls === 'amphib' && s.alive && !s.abandon && g.ships.condition(s) > 0.6) || null;
    const ampOp = NAI && NAI.ops[team];
    const running = (k: string) => this.ops.filter((o) => !o.done && o.kind === k).length;

    // --- search and rescue: where one of our ships went down (survivors in the water and in the liferafts)
    for (let j = 0, sites = C.sar; j < sites.length; j++) { const site = sites[j];
      // (people in the rafts last: the search goes on while any are out there)
      if (site.team !== team || site.cleared || site.taken || time - site.t > (site.rafts > 0 ? 1800 : 420)) continue;
      const sw = this.swimmers(site.x, site.z), lives = sw + site.rafts;
      const boat = this.nearestFree([...C.free(team, 'rhib'), ...C.free(team, 'patrolboat')], site.x, site.z);
      let foe = 0;
      for (const o of g.ships.list) if (o.alive && o.team !== team && Math.hypot(o.pos.x - site.x, o.pos.z - site.z) < 1500) foe++;
      add({ id: NavOpt.SAR, name: `SAR ${site.name}`, util: 2 + lives * 0.15, why: `${lives} of ours in the water and the rafts where ${site.name} went down`,
        q: [lives > 0, !C.busy(team, 'sar').some((c: any) => c.task.site === site), Math.min(1, 0.5 + lives * 0.08), foe ? 0.3 : 0.9, !!boat],
        run: () => { if (!C.rescue(boat, site, 'search and rescue')) return false; site.taken = true; this.ops.push({ kind: 'sar', t0: time, f: -1, craft: boat }); return true; } });
    }

    // --- anti-ship strike: an enemy warship within reach of a missile boat with missiles left
    for (let oI = 0, os = g.ships.list; oI < os.length; oI++) { const o = os[oI];
      if (!o.alive || o.team === team || o.abandon || o.atBerth || o.stowedIn || (o.def.small && o.def.cls !== 'missileboat' && o.def.cls !== 'patrolboat')) continue;
      const mbs = C.free(team, 'missileboat').filter((c: any) => c.mounts.some((m: any) => m.kind === 'ashm' && m.ashm > 0));
      const mb = this.nearestFree(mbs, o.pos.x, o.pos.z);
      const d = mb ? Math.hypot(o.pos.x - mb.pos.x, o.pos.z - mb.pos.z) : 1e9;
      const worth = o.def.small ? 0.45 : o.def.cls === 'carrier' || o.def.cls === 'amphib' ? 1 : 0.8;
      add({ id: NavOpt.ASHM_STRIKE, name: `ASHM ${o.def.name}`, util: 1.4 + worth, why: `${o.def.name} at sea within ${Math.round(d)} m`,
        q: [d < 7000, running('ashm') === 0, worth, d < 6000 ? 0.8 : 0.2, !!mb],
        run: () => { if (!C.fireSupport(mb, o.pos.x, o.pos.z, 240, `anti-ship strike on ${o.def.name}`, true)) return false; this.ops.push({ kind: 'ashm', t0: time, f: -1, craft: mb }); return true; } });
    }

    for (let f = 0; f < F; f++) {
      const fl = flags[f], B = this.beachOf(f);
      // --- land-attack strike: an enemy-held flag in strength, ours not in the blast, a missile boat able to reach it
      if (fl.owner === H.enemy && H.enemyEst[f] >= 2.5 && this.cooled(NavOpt.LACM_STRIKE, f, time)) {
        const mbs = C.free(team, 'missileboat').filter((c: any) => g.navalWeapons && g.navalWeapons.lacmLeft(c) > 0);
        const mb = this.nearestFree(mbs, fl.x, fl.z);
        let ours = 0;
        for (let uI = 0, us = g.soldiers; uI < us.length; uI++) { const u = us[uI]; if (u.alive && u.team === team && Math.hypot(u.pos.x - fl.x, u.pos.z - fl.z) < 70) ours++; }
        // (in reach from the sea: her own range from a firing point off the coast, or a mobile radar truck's circle)
        const reach = mb ? this.lacmFeasible(mb, fl.x, fl.z) : null;
        const n = Math.min(4, Math.max(2, Math.round(H.enemyEst[f] / 2)));
        add({ id: NavOpt.LACM_STRIKE, name: `LACM ${fl.name}`, util: 1 + H.value[f] * 0.6 + H.enemyEst[f] * 0.12, why: `${fl.name} held in strength (~${H.enemyEst[f].toFixed(0)})`,
          q: [true, ours === 0, Math.min(1, 0.4 + H.enemyEst[f] * 0.08 + H.value[f] * 0.2), reach ? 0.85 : 0, !!mb],
          run: () => {
            if (!C.lacmStrike(mb, fl.x, fl.z, n, `land-attack barrage on ${fl.name}`, fl.name)) return false;
            this.coolFor(NavOpt.LACM_STRIKE, f, time + 150);
            this.ops.push({ kind: 'lacm', t0: time, f, craft: mb });
            if (reach && reach.mrt) this.note(`${fl.name}: beyond ${mb.def.name}'s own reach — the mobile radar truck's circle extends it`);
            return true;
          } });
      }
      if (!B) continue;
      const guns = this.gunsOn(B.ax, B.az), enemyBase = this.nearEnemyBase(fl.x, fl.z, 650);
      // --- naval gunfire support: ours attacking a coastal flag
      if (fl.owner !== team && this.cooled(NavOpt.FIRE_SUPPORT, f, time)) {
        let att = 0;
        for (let qI = 0, qs = g.ai.squads.squads; qI < qs.length; qI++) { const q = qs[qI]; if (q.team === team && q.alive > 0 && Math.hypot(q.cx - fl.x, q.cz - fl.z) < 260) att++; }
        const boat = this.nearestFree([...C.free(team, 'patrolboat'), ...C.free(team, 'missileboat')], fl.x, fl.z);
        add({ id: NavOpt.FIRE_SUPPORT, name: `NGFS ${fl.name}`, util: 0.8 + att * 0.3 + H.enemyEst[f] * 0.05, why: `${att} squad${att === 1 ? '' : 's'} of ours fighting for ${fl.name} by the shore`,
          q: [att > 0, H.enemyEst[f] > 0.5, Math.min(1, 0.35 + att * 0.15), guns ? 0.3 : 0.85, !!boat],
          run: () => { if (!C.fireSupport(boat, fl.x, fl.z, 150, `gunfire support at ${fl.name}`)) return false; this.coolFor(NavOpt.FIRE_SUPPORT, f, time + 180); this.ops.push({ kind: 'support', t0: time, f, craft: boat }); return true; } });
      }
      // --- raid: a weakly held coastal flag taken by a squad from a RHIB, withdrawal planned
      if (fl.owner !== team && !fl.base && this.cooled(NavOpt.RAID, f, time)) {
        const rhib = this.nearestFree(C.free(team, 'rhib'), fl.x, fl.z);
        const q = rhib ? this.freeSquads(rhib.pos.x, rhib.pos.z, 450, 1)[0] : null;
        const est = H.enemyEst[f];
        add({ id: NavOpt.RAID, name: `RAID ${fl.name}`, util: 0.9 + H.value[f] * 0.5 + (fl.owner === H.enemy ? 0.3 : 0) - est * 0.2 + (B.inland < 120 ? 0.2 : 0), why: `${fl.name} on the shore and weakly held (~${est.toFixed(0)}): strike from the sea where he is weakest`,
          q: [true, running('raid') < 2 && !this.ops.some((o) => !o.done && o.f === f), est <= 2 ? Math.min(1, 0.55 + H.value[f] * 0.2) : 0, guns || enemyBase ? 0.2 : 0.8, !!(rhib && q)],
          run: () => {
            // a beach that shelves gently grounds her far out: they wade in from there; otherwise she runs up the sand
            const mode = B.grad < 0.03 ? 'wade' : 'beach';
            const obj = { x: fl.x, z: fl.z, flag: fl, name: fl.name };
            if (!C.insert(rhib, q, B, obj, mode, `raid on ${fl.name}`, `raid on ${fl.name}`)) return false;
            this.coolFor(NavOpt.RAID, f, time + 400);
            this.ops.push({ kind: 'raid', t0: time, f, q, craft: rhib, beach: B, obj });
            this.note(`RAID ${fl.name}: ${rhib.def.name} with a squad, ${mode === 'wade' ? 'wading ashore (the beach shelves gently)' : 'beached run-in'}; withdrawal by sea planned`);
            return true;
          } });
      }
      // --- boat landing: a patrol or missile boat carries a squad in and covers it with her gun (or a patrol boat's
      // RHIB takes it the last stretch)
      if (fl.owner !== team && !fl.base && this.cooled(NavOpt.BOAT_LANDING, f, time)) {
        const boat = this.nearestFree([...C.free(team, 'patrolboat'), ...C.free(team, 'missileboat')], fl.x, fl.z);
        let q = boat ? this.freeSquads(boat.pos.x, boat.pos.z, 450, 1)[0] : null;
        // (no squad by the harbour: a transport helicopter ropes one onto her deck first)
        const orch = g.ai.orchestrator;
        const heli = !q && boat && orch && orch.idleTransport ? orch.idleTransport(team) : -1;
        const far = heli >= 0 ? this.freeSquads(boat.pos.x, boat.pos.z, 2500, 1)[0] : null;
        if (!q && far) q = far;
        const est = H.enemyEst[f];
        add({ id: NavOpt.BOAT_LANDING, name: `BOAT LANDING ${fl.name}`, util: 0.7 + H.value[f] * 0.4 - est * 0.15, why: `${fl.name} by the shore (~${est.toFixed(0)} defending)`,
          q: [true, !this.ops.some((o) => !o.done && o.f === f), est <= 3 ? Math.min(1, 0.5 + H.value[f] * 0.2) : 0, guns || enemyBase ? 0.2 : 0.75, !!(boat && q)],
          run: () => {
            const obj = { x: fl.x, z: fl.z, flag: fl, name: fl.name };
            this.coolFor(NavOpt.BOAT_LANDING, f, time + 400);
            if (far && heli >= 0) {
              if (!C.heloTransfer(boat, q, heli, 'down', NaN, NaN, Insert.ROPE, `squad roped onto ${boat.def.name}`)) return false;
              this.ops.push({ kind: 'heloDown', t0: time, f, q, craft: boat, beach: B, obj, next: 'landing' });
              this.note(`BOAT LANDING ${fl.name}: a helicopter ropes the landing squad onto ${boat.def.name} at sea`);
              return true;
            }
            const ok = boat.def.cls === 'patrolboat' && boat.boatsLeft && boat.boatsLeft.some((x: boolean) => x) && B.grad < 0.05
              ? C.tender(boat, q, B, obj, 0, `${boat.def.name}'s RHIB to ${fl.name}`) : C.insert(boat, q, B, obj, B.grad < 0.03 ? 'wade' : 'beach', `boat landing at ${fl.name}`);
            if (!ok) return false;
            this.ops.push({ kind: 'landing', t0: time, f, q, craft: boat, beach: B, obj });
            return true;
          } });
      }
      // --- resupply by sea: one of our coastal flags off our landmass (or far from the base) with our troops on it
      if (fl.owner === team && !fl.base && this.cooled(NavOpt.SEA_RESUPPLY, f, time)) {
        let ours = 0;
        for (const q of g.ai.squads.squads) if (q.team === team && q.alive > 0 && Math.hypot(q.cx - fl.x, q.cz - fl.z) < 180) ours++;
        const far = Math.hypot(fl.x - base.x, fl.z - base.z), offshore = !(g.nav as any).sameLandmass(base.x, base.z, fl.x, fl.z);
        const pb = this.nearestFree(C.free(team, 'patrolboat').filter((c: any) => c.boatsLeft && c.boatsLeft.some((x: boolean) => x)), fl.x, fl.z);
        add({ id: NavOpt.SEA_RESUPPLY, name: `RESUPPLY ${fl.name}`, util: 0.5 + (offshore ? 0.6 : 0) + ours * 0.1, why: `${ours} squad${ours === 1 ? '' : 's'} holding ${fl.name}${offshore ? ', across the water' : ''}`,
          q: [ours > 0, offshore || far > 1600, offshore ? 0.8 : 0.55, guns ? 0.2 : 0.8, !!pb],
          run: () => { if (!C.tender(pb, null, B, { x: fl.x, z: fl.z, flag: fl, name: fl.name }, 4, `resupply by sea to ${fl.name}`)) return false; this.coolFor(NavOpt.SEA_RESUPPLY, f, time + 600); this.ops.push({ kind: 'resupply', t0: time, f, craft: pb }); return true; } });
      }
      // --- helicopter transfer: a squad goes out by RHIB and is hoisted up a rope into a transport helicopter, which
      // flies it to an objective across the water (the helicopter needs no landing site ashore near the harbour)
      if (fl.owner !== team && !fl.base && this.cooled(NavOpt.HELO_TRANSFER, f, time) && !(g.nav as any).sameLandmass(base.x, base.z, fl.x, fl.z)) {
        const rhib = C.free(team, 'rhib')[0];
        const q = rhib ? this.freeSquads(rhib.pos.x, rhib.pos.z, 450, 1)[0] : null;
        const orch = g.ai.orchestrator, heli = orch && orch.idleTransport ? orch.idleTransport(team) : -1;
        add({ id: NavOpt.HELO_TRANSFER, name: `HELO TRANSFER ${fl.name}`, util: 0.8 + H.value[f] * 0.4, why: `${fl.name} across the water: boat out, helicopter on`,
          q: [true, !this.ops.some((o) => !o.done && o.f === f), H.enemyEst[f] <= 3 ? 0.6 : 0, enemyBase ? 0.2 : 0.7, !!(rhib && q && heli >= 0)],
          run: () => {
            if (!C.heloTransfer(rhib, q, heli, 'up', fl.x, fl.z, Insert.ROPE, `hoisted for ${fl.name}`)) return false;
            this.coolFor(NavOpt.HELO_TRANSFER, f, time + 500);
            this.ops.push({ kind: 'helo', t0: time, f, q, craft: rhib, heli });
            return true;
          } });
      }
      // --- the amphibious assault (Way 1: the landing craft into the amphibious ship's well deck) and the
      // shore-to-shore landing (Way 2: the landing craft as a flotilla on their own)
      if (fl.owner !== team && !fl.base && time > 200 && this.cooled(NavOpt.AMPH_ASSAULT, f, time)) {
        const lcs = C.free(team, 'lcraft').filter((c: any) => c.atBerth);
        const est = H.enemyEst[f];
        // the enemy's weakest point: value over the strength holding it, the beach guns and the shore's hazards
        const weak = H.value[f] * (fl.owner === H.enemy ? 1.3 : 1) / (1 + est * 0.5);
        const hazard = B.grad < 0.015 ? 0.4 : 0;
        const sq = lcs.length ? this.freeSquads(lcs[0].pos.x, lcs[0].pos.z, 600, Math.min(3, lcs.length)) : [];
        const amphOk = !!(amph && NAI && !ampOp && !amph.op && amph.task !== 'retire');
        add({ id: NavOpt.AMPH_ASSAULT, name: `AMPHIBIOUS ASSAULT ${fl.name}`, util: 1.2 + weak - hazard - guns * 0.4, why: `${fl.name} on the shore: the landing force where he is weakest (~${est.toFixed(0)})`,
          q: [true, amphOk && running('amph') + running('flotilla') === 0, Math.min(1, 0.45 + weak * 0.3), guns > 1 || enemyBase ? 0.2 : 0.75 - hazard * 0.5, lcs.length >= 1 && sq.length >= 1],
          run: () => this.amphibious(f, B, amph, lcs.slice(0, 3), sq, time) });
        add({ id: NavOpt.AMPH_DIRECT, name: `SHORE-TO-SHORE ${fl.name}`, util: 1.0 + weak - hazard - guns * 0.4, why: `${fl.name} on the shore, the landing craft able to make it on their own`,
          q: [true, running('amph') + running('flotilla') === 0, Math.min(1, 0.4 + weak * 0.3), guns > 1 || enemyBase ? 0.2 : 0.7 - hazard * 0.5, lcs.length >= 2 && sq.length >= 2],
          run: () => this.flotilla(f, B, lcs.slice(0, 3), sq, time) });
      }
    }

    // --- demonstration: our amphibious group is at sea — a boat shells another stretch of coast to draw his reserves
    if (ampOp && !ampOp.demo && ampOp.tgt && ampOp.tgt.flag) {
      let df = -1, bd = 0;
      for (let f = 0; f < F; f++) {
        const fl = flags[f];
        if (fl.owner !== H.enemy || fl.base || !this.beachOf(f)) continue;
        const d = Math.hypot(fl.x - ampOp.tgt.flag.x, fl.z - ampOp.tgt.flag.z);
        if (d > 900 && d < 3500 && d > bd) { bd = d; df = f; }
      }
      const boat = df >= 0 ? this.nearestFree([...C.free(team, 'patrolboat'), ...C.free(team, 'missileboat')], flags[df].x, flags[df].z) : null;
      add({ id: NavOpt.DEMONSTRATION, name: `DEMONSTRATION ${df >= 0 ? flags[df].name : '—'}`, util: 1.1, why: `deceive him about where the landing comes: a show of force off ${df >= 0 ? flags[df].name : 'another beach'}`,
        q: [true, df >= 0, 0.6, 0.7, !!boat],
        run: () => { const fl = flags[df]; if (!C.fireSupport(boat, fl.x, fl.z, 180, `demonstration off ${fl.name}`)) return false; ampOp.demo = true; this.ops.push({ kind: 'demo', t0: time, f: df, craft: boat }); return true; } });
    }

    // --- withdrawal: a squad of ours worn down by the water's edge, far from friends: taken off by sea
    for (let qI2 = 0, qList = g.ai.squads.squads; qI2 < qList.length; qI2++) { const q = qList[qI2];
      if (q.team !== team || q.kind !== 0 || q.alive === 0 || q.alive > 3 || q.navalLanding || q.held) continue;
      if ((q.suppressionAvg || 0) < 0.35) continue;
      let friend = 1e9;
      for (let oI2 = 0, oList = flags; oI2 < oList.length; oI2++) { const o = oList[oI2]; if (o.owner === team) friend = Math.min(friend, Math.hypot(o.x - q.cx, o.z - q.cz)); }
      if (friend < 700) continue;
      const B = C.beach(q.cx, q.cz);
      if (!B || B.inland > 160) continue;
      const boat = this.nearestFree([...C.free(team, 'rhib'), ...C.free(team, 'patrolboat')], B.x, B.z);
      add({ id: NavOpt.WITHDRAWAL, name: `WITHDRAWAL sq${q.id}`, util: 1.3, why: `squad ${q.id} cut off by the shore (${q.alive} left, pinned)`,
        q: [true, !this.ops.some((o) => !o.done && o.q === q), 0.7, this.gunsOn(B.ax, B.az) ? 0.3 : 0.75, !!boat],
        run: () => { if (!C.extract(boat, q, B, 'withdrawal by sea')) return false; this.ops.push({ kind: 'withdraw', t0: time, f: -1, q, craft: boat }); return true; } });
    }

    // --- ship boarding: the amphibious ship at her rendezvous: a RHIB brings another squad out and up her side
    if (ampOp && ampOp.phase === 'rendezvous' && !ampOp.boarded) {
      const rhib = C.free(team, 'rhib')[0];
      const q = rhib ? this.freeSquads(rhib.pos.x, rhib.pos.z, 450, 1)[0] : null;
      add({ id: NavOpt.SHIP_BOARD, name: `BOARD ${ampOp.ship.def.name}`, util: 1.0, why: `reinforce the landing force embarked in ${ampOp.ship.def.name}`,
        q: [true, true, 0.6, 0.8, !!(rhib && q)],
        run: () => { if (!C.boardShip(rhib, q, ampOp.ship, 'reinforce the landing force')) return false; ampOp.boarded = true; this.ops.push({ kind: 'board', t0: time, f: -1, q, craft: rhib }); return true; } });
    }

    if (!cands.length) return;
    const D = this.delib.begin(team + 4400, time, 0.55, 0);
    cands.forEach((c, i) => D.propose(i, c.util));
    const names = cands.map((c) => c.name);
    let chosen = -1;
    for (let i = D.next(); i >= 0; i = D.next()) {
      const c = cands[i];
      if (D.check(c.q[0], c.q[1], c.q[2], c.q[3], c.q[4]) !== 0) continue;
      if (!c.run()) continue;
      chosen = D.choose(i);
      break;
    }
    if (chosen < 0) { D.none(); this.stats.none++; return; }
    const c = cands[chosen];
    this.stats.decisions++;
    this.stats.byKind[NAV_OPT_NAMES[c.id]] = (this.stats.byKind[NAV_OPT_NAMES[c.id]] || 0) + 1;
    // (the trace stops at the option chosen: options further down were never weighed)
    this.lastTrace = D.trace(names);
    this.note(`naval: ${c.name} — ${c.why} [${this.lastTrace.length > 160 ? '…' + this.lastTrace.slice(-160) : this.lastTrace}]`);
  }

  /** In land-attack missile reach from the sea: her own range from the nearest firing point off the coast, or an MRT. */
  private lacmFeasible(mb: any, x: number, z: number): { mrt: any } | null {
    const C = this.C, B = C.beach(x, z);
    if (B && B.inland < 2200) return { mrt: null };
    for (const v of this.game.vehicles.list) {
      if (!v.alive || !v.def || v.def.type !== 'radar' || v.team !== this.team()) continue;
      if (Math.hypot(x - v.pos.x, z - v.pos.z) > 1800) continue;
      const Bm = C.beach(v.pos.x, v.pos.z);
      if (Bm && Bm.inland < 2200) return { mrt: v };
    }
    void mb;
    return null;
  }

  // ================================================================= the amphibious operations (PERMA)

  private perma(step: string, text: string, from = 'Amphibious task force'): void {
    this.note(`${step}: ${text}`);
    this.radio(from, `${step.toUpperCase()} — ${text}`);
  }

  /** Way 1: the landing craft lifted at the slips, into the amphibious ship's well deck, launched with her assault. */
  private amphibious(f: number, B: any, amph: any, lcs: any[], squads: any[], time: number): boolean {
    const C = this.C, g = this.game, fl = this.flags()[f];
    const NAI = g.navalAI, st = NAI._standoff(fl.x, fl.z, amph);
    if (!st) return false;
    const taken = new Set<any>();
    const used: any[] = [];
    lcs.forEach((c, k) => {
      const q = squads[k] || null, veh = this.liftVehicles(c, 2, taken);
      for (const v of veh) taken.add(v);
      if (!q && !veh.length) return;
      if (C.lift(c, veh, q ? [q] : [], { amph, why: `amphibious assault on ${fl.name}` })) used.push(c);
    });
    if (!used.length) return false;
    const obj = { x: fl.x, z: fl.z, flag: fl, name: fl.name };
    const tgt = { name: fl.name, flag: fl, bx: B.x, bz: B.z, ax: fl.x, az: fl.z, sx: st.x, sz: st.z, base: false, beach: B, obj };
    if (!NAI.startOp(this.team(), tgt, [], used, `amphibious assault on ${fl.name}`)) { for (const c of used) C.recall(c, 'operation not started'); return false; }
    this.coolFor(NavOpt.AMPH_ASSAULT, f, time + 900);
    this.ops.push({ kind: 'amph', t0: time, f, amph, lcs: used, obj, beach: B });
    const nv = used.reduce((n, c) => n + c.task.veh.length, 0);
    this.perma('Planning', `initiating directive: amphibious assault on ${fl.name}. CATF ${amph.def.name}, CLF the embarked landing force (${squads.length} squad${squads.length === 1 ? '' : 's'}, ${nv} vehicle${nv === 1 ? '' : 's'}). Objective area off ${fl.name}; beach ${Math.round(B.inland)} m from the objective.`);
    this.perma('Embarkation', `combat loading at the slips: ${used.map((c) => c.def.name).join(', ')} — what lands first loads last.`);
    return true;
  }

  /** Way 2: the landing craft as a flotilla, every roll call in, run in line abreast to the beach. */
  private flotilla(f: number, B: any, lcs: any[], squads: any[], time: number): boolean {
    const C = this.C, fl = this.flags()[f];
    const obj = { x: fl.x, z: fl.z, flag: fl, name: fl.name };
    const F = C.flotilla(this.team(), [], B, obj, `shore-to-shore landing at ${fl.name}`);
    const taken = new Set<any>();
    lcs.forEach((c, k) => {
      const q = squads[k] || null, veh = this.liftVehicles(c, 2, taken);
      for (const v of veh) taken.add(v);
      if (!q && !veh.length) return;
      if (C.lift(c, veh, q ? [q] : [], { fleet: F, beach: B, obj, why: F.why })) F.list.push(c);
    });
    if (F.list.length < 2) { for (const c of F.list) C.recall(c, 'flotilla too small'); F.phase = 'done'; return false; }
    this.coolFor(NavOpt.AMPH_ASSAULT, f, time + 900);
    this.ops.push({ kind: 'flotilla', t0: time, f, lcs: F.list, obj, beach: B });
    this.perma('Planning', `initiating directive: shore-to-shore landing at ${fl.name} by ${F.list.length} landing craft, no amphibious ship.`, 'Landing flotilla');
    this.perma('Embarkation', `combat loading at the slips; the flotilla sails when every craft has called its roll.`, 'Landing flotilla');
    return true;
  }

  /** Follow-ups of operations under way: raids withdrawn, landings chained after a helicopter transfer, termination. */
  private tend(time: number): void {
    const C = this.C, g = this.game;
    for (const o of this.ops) {
      if (o.done) continue;
      const c = o.craft;
      if (o.kind === 'raid') {
        const q = o.q;
        if (!q || q.alive === 0) { o.done = true; this.note(`RAID ${o.obj.name}: the raiding party lost`); continue; }
        // ashore: held to the raid (not retasked), until the withdrawal
        // (ashore, craft-ops keeps it held to the raid: the commander does not retask it until the withdrawal)
        if (!q.navalLanding && !o.heli) {
          if (!(q.landedAt >= o.t0 - 1)) { o.done = true; this.note(`RAID ${o.obj.name}: called off — the raiding party never got away`); continue; }
          o.heli = 1;
        }
        const taken = o.obj.flag && o.obj.flag.owner === this.team();
        if (o.heli && (time - o.t0 > 360 || taken) && !o.next) {
          // the planned withdrawal (or, the flag taken and quiet, they stay: the raid becomes a lodgement)
          if (taken && this.host.enemyEst[o.f] < 1) { q.held = ''; o.done = true; this.perma('Termination', `raid on ${o.obj.name}: objective taken and quiet — the raiding party stays and is released`, 'Raid'); continue; }
          const boat = this.nearestFree([...C.free(this.team(), 'rhib'), ...C.free(this.team(), 'patrolboat')], o.beach.x, o.beach.z);
          if (boat && C.extract(boat, q, o.beach, `withdrawal from the raid on ${o.obj.name}`)) { o.next = 'extract'; this.note(`RAID ${o.obj.name}: withdrawal — ${boat.def.name} to take the party off`); }
          else if (time - o.t0 > 600) { q.held = ''; o.done = true; }
        }
        if (o.next === 'extract' && !q.navalLanding) { o.done = true; q.held = ''; this.perma('Termination', `raid on ${o.obj.name}: party withdrawn by sea`, 'Raid'); }
        continue;
      }
      if (o.kind === 'heloDown') {
        if (c.task) continue;
        o.done = true;
        if (c.cargo.length && o.q && C.insert(c, o.q, o.beach, o.obj, o.beach.grad < 0.03 ? 'wade' : 'beach', `boat landing at ${o.obj.name}`)) this.ops.push({ kind: 'landing', t0: time, f: o.f, q: o.q, craft: c });
        continue;
      }
      if (o.kind === 'amph') {
        const op = g.navalAI && g.navalAI.ops[this.team()];
        if (!op || op.ship !== o.amph) {
          o.done = true;
          this.perma('Termination', `amphibious assault on ${o.obj.name}: ${o.obj.flag && o.obj.flag.owner === this.team() ? 'mission accomplished, the landing force released to the theatre' : 'operation over, forces released'}`);
        }
        continue;
      }
      if (o.kind === 'flotilla') {
        if (!o.lcs!.some((x: any) => x.alive && x.task && x.task.kind === 'lift')) {
          o.done = true;
          this.perma('Termination', `shore-to-shore landing at ${o.obj.name}: ${o.obj.flag && o.obj.flag.owner === this.team() ? 'objective taken' : 'landing over'}, forces released`, 'Landing flotilla');
        } else if (!o.next && o.lcs!.every((x: any) => !x.alive || !x.task || x.task.phase !== 'park' && x.task.phase !== 'vehicles' && x.task.phase !== 'troops')) {
          o.next = 'rehearsal';
          this.perma('Rehearsal', `roll calls in from every craft, comms checked; flotilla forming up for ${o.obj.name}`, 'Landing flotilla');
        } else if (o.next === 'rehearsal' && o.lcs!.some((x: any) => x.task && x.task.phase === 'run')) {
          o.next = 'action';
          this.perma('Action', `craft on their run-in to ${o.obj.name}`, 'Landing flotilla');
        }
        continue;
      }
      // the rest: over when the craft is free again
      if (!c || !c.task || !c.alive || time - o.t0 > 1200) o.done = true;
    }
    for (let i = this.ops.length - 1; i >= 0; i--) if (this.ops[i].done && time - this.ops[i].t0 > 60) this.ops.splice(i, 1);
  }

  /** PERMA milestones reported by the amphibious op (naval-ai.js). */
  milestone(step: string, text: string): void { this.perma(step, text); }

  report(): any { return { ...this.stats, running: this.ops.filter((o) => !o.done).map((o) => o.kind).join(' '), last: this.lastTrace }; }
}
