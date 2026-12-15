/**
 * Kits, the bag and looting (G2 / G3).
 *
 * A soldier carries up to five things: a primary, a secondary, a heavy utility (weapons.js), the utility kit (6.5 kg:
 * drones and their carrier, mines and their belt, throwables, up to two mag / rocket straps, one vision device) and
 * the light utility in his bag (600 g: medical items, tools, rations). `s.kit = { util: {id: count}, bag: {id: uses},
 * quick: [4 item ids] }`.
 *
 * Bag items are used on yourself or on the friendly you are looking at (within 2.5 m). The dead leave their kit
 * behind (`game.loot`): look at a body and press LOOT to take what is useful; bots loot too when they are low on
 * ammunition or dressings and nothing is shooting at them.
 */
import { ITEMS, UTILITY_CAP, BAG_CAP } from '../weapons/arsenal-data.js';
import { Wound } from './anatomy.ts';
import { CLASS } from '../entities/factions.js';
import { Role, Cap, can } from '../ai/roles.ts';
import { WEAPONS } from '../entities/weapons.js';

export { UTILITY_CAP, BAG_CAP };
const LOOT_CAP = 768;
const ART = Wound.ART_LEG_L | Wound.ART_LEG_R | Wound.ART_ARM_L | Wound.ART_ARM_R;

/** Uses one pack of a bag item gives (tools that are not used up: 1). */
export const packUses = (id) => Math.max(1, ITEMS[id] ? ITEMS[id].uses || 1 : 1);
/** Tools that stay in the bag when used. */
export const keeps = (id) => ITEMS[id] && ITEMS[id].uses === 0;
/** Items that do not need a target and are used on the user (food, tools). */
const SELF_ONLY = { ration: 1, water: 1, binoculars: 1, map: 1, flareGun: 1, glowsticks: 1, knife: 1, acetaminophen: 0 };

/** Grams of the utility kit and of the bag contents. @returns {{util: number, bag: number}} */
export function kitWeights(kit, out = { util: 0, bag: 0 }) {
  out.util = 0; out.bag = 0;
  for (const id in kit.util) { const it = ITEMS[id], n = kit.util[id] | 0; if (it && n > 0) out.util += (it.g + (it.extra || 0)) * n; }
  for (const id in kit.bag) {
    const it = ITEMS[id], u = kit.bag[id];
    if (!it || u <= 0 || id === 'bag') continue;
    out.bag += it.g * Math.ceil(u / packUses(id));
  }
  return out;
}

/** What is wrong with a kit ('' when it is valid). */
export function kitError(kit) {
  const w = kitWeights(kit);
  if (w.util > UTILITY_CAP) return `UTILITY OVER ${(UTILITY_CAP / 1000).toFixed(1)} KG`;
  if (w.bag > BAG_CAP) return `BAG OVER ${BAG_CAP} G`;
  let straps = 0, vision = 0, drones = 0, mines = 0;
  for (const id in kit.util) {
    const it = ITEMS[id], n = kit.util[id] | 0;
    if (!it || n <= 0) continue;
    if (it.group === 'straps') straps += n;
    if (it.group === 'vision') vision += n;
    if (it.drone) drones += n;
    if (it.mine) mines += (it.g + it.extra) * n;
  }
  if (straps > 2) return 'TWO STRAPS AT MOST';
  if (vision > 1) return 'ONE VISION DEVICE';
  if (drones && !kit.util.droneCarrier) return 'DRONES NEED THE DRONE CARRIER';
  if (drones > (ITEMS.droneCarrier.slots || 2) * (kit.util.droneCarrier | 0)) return 'TWO DRONES PER CARRIER';
  if (mines && !kit.util.mineBelt) return 'MINES NEED THE MINE BELT';
  if (mines > ITEMS.mineBelt.cap * (kit.util.mineBelt | 0)) return 'MINE BELT HOLDS 2 KG';
  return '';
}

/** Whether one more of `id` fits (utility or bag). */
export function canAdd(kit, id) {
  const it = ITEMS[id];
  if (!it) return false;
  if (it.group === 'light') {
    if (id === 'bag') return false;
    const t = { util: kit.util, bag: { ...kit.bag, [id]: (kit.bag[id] || 0) + packUses(id) } };
    return !kitError(t);
  }
  const t = { util: { ...kit.util, [id]: (kit.util[id] || 0) + 1 }, bag: kit.bag };
  return !kitError(t);
}

/** Default kits by class and role (bots, and the player's first loadout). */
export function defaultKit(cls, role = 0) {
  /** @type {{util: Record<string, number>, bag: Record<string, number>, quick: string[]}} */
  const k = { util: { grenade: 1, strapP3: 1 }, bag: { bandageRoll: 5, tourniquet: 1, gauze: 5, ration: 7 }, quick: ['tourniquet', 'gauze', 'bandageRoll', 'ration'] };
  if (cls === CLASS.LEADER) { k.util.smoke = 2; k.bag.binoculars = 1; k.bag.map = 1; k.bag.flareGun = 3; }
  else if (cls === CLASS.RIFLEMAN) { k.util.grenade = 2; k.util.strapP5 = 1; delete k.util.strapP3; }
  else if (cls === CLASS.AT) k.util.strapR4 = 1;
  else if (cls === CLASS.SPOTTER) { k.util.nvg2 = 1; k.bag.binoculars = 1; }
  if (role === Role.MEDIC) { k.bag = { gauze: 10, tourniquet: 2, chestSeal: 2, npa: 3, morphine: 1, txa: 1, splint: 1 }; k.quick = ['tourniquet', 'gauze', 'chestSeal', 'npa']; }
  else if (role === Role.SAPPER || role === Role.ENGINEER) { k.util.mineBelt = 1; k.util.landmine = 2; }
  else if (role === Role.SHOCK || role === Role.BREACHER) { k.util.flashbang = 2; k.util.grenade = 2; }
  else if (role === Role.SCOUT) { k.util.droneCarrier = 1; k.util.fpvRecon = 1; k.bag.binoculars = 1; }
  else if (role === Role.SF) { k.util.nvg4 = 1; k.util.flashbang = 1; k.util.droneCarrier = 1; k.util.fpvSuicide = 1; }
  else if (role === Role.SNIPER || role === Role.MARKSMAN) { k.util.thermal2 = 1; k.bag.binoculars = 1; }
  // Everyone is issued night vision (a 1-lens tube) unless the role carries a better device.
  if (!Object.keys(k.util).some((id) => ITEMS[id] && ITEMS[id].group === 'vision')) k.util.nvg1 = 1;
  // (trim whatever does not fit the bag)
  while (kitError(k).startsWith('BAG')) { const ids = Object.keys(k.bag); const id = ids[ids.length - 1]; k.bag[id] -= packUses(id); if (k.bag[id] <= 0) delete k.bag[id]; }
  return k;
}

/** A copy of a kit for a soldier (counts and uses are his own). */
export function cloneKit(k) { return { util: { ...k.util }, bag: { ...k.bag }, quick: (k.quick || []).slice(0, 4) }; }

/** Extra magazines the straps carry for a loadout slot ('primary' / 'secondary' / 'heavy'). */
export function strapMags(kit, slot) {
  let n = 0;
  for (const id in kit.util) { const it = ITEMS[id]; if (it && it.mags && it.mags[0] === slot) n += it.mags[1] * (kit.util[id] | 0); }
  return n;
}

export class Inventory {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    /** Bodies' kits: {x, y, z, team, sid, bag, util, ammo: {weapon id: rounds}, t, alive}. */
    this.loot = [];
    this._acc = 0; this._bot = 0;
    this.stats = { looted: 0, botLoots: 0, used: 0 };
  }

  /** Applies a kit to a soldier: his utility, bag, and the straps' extra magazines. */
  equip(s, kit) {
    s.kit = cloneKit(kit);
    for (const w of s.weapons) {
      const slot = w.def.lslot || (w.def.slot === 'launcher' ? 'heavy' : 'primary');
      const extra = strapMags(s.kit, slot) * (w.def.mag === Infinity ? 0 : w.def.mag);
      if (w._baseReserve === undefined) w._baseReserve = w.def.reserve;
      w.stockReserve = w._baseReserve + extra; w.reserve = w.stockReserve;
    }
    s.boostT = 0; s.painT = 0;
    // vision device: the goggles he wears (infantry optics)
    for (const id in s.kit.util) {
      const it = ITEMS[id];
      if (it && it.goggle && s.kit.util[id] > 0) { s.goggle = it.goggle; s.thermal = !!it.thermal; s.gear = (s.gear & ~(7 << 5)) | ((it.goggle & 7) << 5); }
    }
  }

  /** A soldier died: his kit stays with the body. */
  onKill(s) {
    if (!s.kit) return;
    const ammo = {};
    for (const w of s.weapons) if (w.reserve > 0 && w.reserve !== Infinity) ammo[w.id] = w.reserve + Math.max(0, w.ammo);
    const L = { x: s.pos.x, y: s.pos.y, z: s.pos.z, team: s.team, sid: s.id, bag: { ...s.kit.bag }, util: { ...s.kit.util }, ammo, t: this.game.time, alive: true };
    this.loot.push(L);
    if (this.loot.length > LOOT_CAP) this.loot.shift();
  }

  /** A blast throws the bodies within `r` outward (corpses are permanent; what they carried stays with them). */
  disturb(x, z, r) {
    const r2 = r * r;
    for (const L of this.loot) {
      if (!L.alive) continue;
      const dx = L.x - x, dz = L.z - z, d2 = dx * dx + dz * dz;
      if (d2 >= r2) continue;
      const d = Math.sqrt(d2) || 0.5, push = (r - d) * 0.6;
      L.x += dx / d * push; L.z += dz / d * push;
    }
    if (this.game.soldierRenderer && this.game.soldierRenderer.disturb) this.game.soldierRenderer.disturb(x, z, r);
  }

  /** The body nearest the line of sight from eye (within `range` m and ~0.5 m of the ray). */
  lootAt(ex, ey, ez, dx, dy, dz, range = 2.6) {
    let best = null, bd = 1e9;
    for (const L of this.loot) {
      if (!L.alive) continue;
      const px = L.x - ex, py = L.y + 0.2 - ey, pz = L.z - ez, t = px * dx + py * dy + pz * dz;
      if (t < 0 || t > range) continue;
      const off = Math.hypot(px - dx * t, py - dy * t, pz - dz * t);
      if (off < 0.8 && off + t * 0.1 < bd) { bd = off + t * 0.1; best = L; }
    }
    return best;
  }

  /**
   * Takes `id` (a bag or utility item, or 'ammo') from body L into soldier s's kit, as much as fits.
   * @returns {number} how many uses / items / rounds were taken
   */
  take(s, L, id) {
    if (!s.kit || !L.alive) return 0;
    let got = 0;
    if (id === 'ammo') {
      for (const w of s.weapons) {
        if (w.reserve === Infinity) continue;
        const cap = (w.stockReserve ?? w.def.reserve) * 1.5;
        for (const wid in L.ammo) {
          const lw = WEAPONS[wid];
          const same = wid === w.id || (lw && lw.cat === w.def.cat);
          if (!same || L.ammo[wid] <= 0) continue;
          const n = Math.min(L.ammo[wid], Math.max(0, Math.floor(cap - w.reserve)));
          w.reserve += n; L.ammo[wid] -= n; got += n;
        }
      }
    } else if (L.bag[id] > 0) {
      while (L.bag[id] > 0) {
        const u = Math.min(L.bag[id], packUses(id));
        const t = { util: s.kit.util, bag: { ...s.kit.bag, [id]: (s.kit.bag[id] || 0) + u } };
        if (kitError(t)) break;
        s.kit.bag[id] = t.bag[id]; L.bag[id] -= u; got += u;
      }
    } else if (L.util[id] > 0) {
      while (L.util[id] > 0) {
        const t = { util: { ...s.kit.util, [id]: (s.kit.util[id] || 0) + 1 }, bag: s.kit.bag };
        if (kitError(t)) break;
        s.kit.util[id] = t.util[id]; L.util[id]--; got++;
      }
    }
    if (got) this.stats.looted++;
    return got;
  }

  /** Takes everything that fits. @returns {number} kinds of thing taken */
  takeAll(s, L) {
    let n = 0;
    if (this.take(s, L, 'ammo')) n++;
    for (const id in L.bag) if (L.bag[id] > 0 && this.take(s, L, id)) n++;
    for (const id in L.util) if (L.util[id] > 0 && this.take(s, L, id)) n++;
    return n;
  }

  /**
   * Uses one of bag item `id` from `user` on `target` (himself or a friendly within reach).
   * @returns {string} what happened ('' if it did nothing: it is not spent)
   */
  use(user, target, id) {
    const g = this.game, kit = user.kit, it = ITEMS[id];
    if (!kit || !it || !(kit.bag[id] > 0)) return '';
    if (SELF_ONLY[id] === 1) target = user;
    const A = g.anatomy, i = target.id, time = g.time;
    // Organic Anatomy first aid: TIER 1 on yourself (what your hands still allow), TIER 2 on a friend, TIER 3 a medic
    // SPECIAL tier: only special forces (SF, operators) treat a downed enemy, at medic level, and take him prisoner
    const enemy = target.team !== user.team;
    if (enemy && (!target.downed || (user.role !== Role.SF && user.role !== Role.OPERATOR))) return target.downed ? 'ONLY SPECIAL FORCES TREAT THE ENEMY' : '';
    const self = target === user, tier = self ? 1 : (enemy || can(user.role, Cap.HEAL)) ? 3 : 2;
    const hands = user.noArms ? 0 : user.oneArm ? 1 : 2;
    let msg = '', spend = true;
    const need = (minTier, minHands) => {
      if (hands < minHands) { msg = hands ? 'NEEDS TWO HANDS' : 'NO HANDS TO WORK WITH'; spend = false; return false; }
      if (tier < minTier) { msg = minTier >= 3 ? 'NEEDS A MEDIC' : 'NEEDS BUDDY AID'; spend = false; return false; }
      return true;
    };
    switch (it.med || it.food || it.tool) {
      case 'tourniquet':
        // one-handed (a windlass): every arterial limb and stump; it hurts
        if (A && need(1, 1) && A.tourniquet(i)) { A.drainPain(target, 0.15); msg = 'TOURNIQUET ON'; }
        break;
      case 'gauze':
        // haemostatic packing: deep wounds — the junctions and trunk need a second pair of hands
        if (A && need(1, 1) && A.dress(i, !self)) { A.bleedRate[i] *= 0.8; msg = self ? 'WOUND PACKED' : 'WOUNDS PACKED (TRUNK TOO)'; }
        break;
      case 'bandage':
        if (A && need(1, self ? 2 : 1) && A.dress(i, false)) msg = 'BANDAGED';
        break;
      case 'sling':
        if (A && need(1, self ? 2 : 1) && (A.bones[i] & (8 | 16 | 32 | 64) || A.hurtMask[i] & ((1 << 5) | (1 << 6) | (1 << 7) | (1 << 8)))) { target.slingT = time + 600; A.derive(target); msg = 'ARM IN A SLING'; }
        break;
      case 'seal':
        // a sucking chest wound: sealed, breathing better (the lung itself is a medic's job)
        if (A && need(1, self ? 2 : 1) && (A.organs[i] & (4 | 8) || A.regBleed[i * 17 + 2] > 0)) {
          A.dressMask[i] |= 1 << 2; A.recomputeBleed(i); A.airwayPatency[i] = Math.min(1, A.airwayPatency[i] + 0.35); msg = 'CHEST SEALED';
        }
        break;
      case 'airway':
        // an NPA: only into someone else's nose
        if (A && need(2, 1) && A.airwayPatency[i] < 0.95) { A.wounds[i] |= Wound.AIRWAY_MANAGED; A.airwayPatency[i] = Math.max(A.airwayPatency[i], 0.9); msg = 'AIRWAY OPEN'; }
        break;
      case 'txa':
        // an IV drug: a medic's
        if (A && need(3, 1) && A.bleedRate[i] > 0) { for (let r = 0; r < 17; r++) A.regBleed[i * 17 + r] *= 0.5; A.recomputeBleed(i); msg = 'TXA GIVEN'; }
        break;
      case 'morphine':
        // an autoinjector: the pain eases (drains slower, refills), shock less — anyone, one-handed
        if (A && need(1, 1)) { A.shockLevel[i] *= 0.5; A.pain[i] = Math.min(1, A.pain[i] + 0.4); target.painT = time + 120; A.derive(target); msg = 'MORPHINE'; }
        break;
      case 'pain':
        if (need(1, 1)) { target.painT = Math.max(target.painT || 0, time + 60); if (A) A.pain[i] = Math.min(1, A.pain[i] + 0.15); msg = 'PAINKILLERS'; }
        break;
      case 'splint':
        // a broken limb set and splinted (a friend for arms, two hands for your own legs); spine and ribs: a medic
        if (A && need(1, self ? 2 : 1)) {
          const ARMS = 8 | 16 | 32 | 64 | 128 | 256, LEGS = 512 | 1024 | 2048 | 4096 | 8192 | 16384;
          const open = A.bones[i] & ~A.splinted[i];
          const ok = (open & LEGS) || (!self && (open & ARMS)) || (tier >= 3 && (open & (1 | 4)));
          if (ok) {
            const pick = (open & LEGS) ? (open & LEGS) : (open & ARMS) && !self ? (open & ARMS) : (open & 5);
            const bit = pick & -pick;
            if (A.splint(i, bit)) { A.derive(target); msg = bit & 4 ? 'SPINE BOARDED' : bit & 1 ? 'RIBS STRAPPED' : 'SPLINTED'; }
          } else if (open & ARMS) { msg = 'NEEDS BUDDY AID'; spend = false; }
          else if (open & 5) { msg = 'NEEDS A MEDIC'; spend = false; }
        }
        break;
      case 'ration': case 'water':
        target.boostT = Math.max(target.boostT || 0, time) + (it.food === 'ration' ? 60 : 40); msg = it.food === 'ration' ? 'ATE' : 'DRANK';
        break;
      case 'glow':
        if (g.utilities) g.utilities.glow(user.pos.x, user.pos.y + 0.05, user.pos.z);
        msg = 'GLOW STICK';
        break;
      case 'flare':
        if (g.utilities) g.utilities.fireFlare(user);
        msg = 'FLARE';
        break;
      default:
        return '';
    }
    if (!msg) return '';
    if (!spend) return msg;
    if (!keeps(id)) { kit.bag[id]--; if (kit.bag[id] <= 0) delete kit.bag[id]; }
    this.stats.used++;
    if (A && it.med) { this.stats.aid = this.stats.aid || [0, 0, 0, 0]; this.stats.aid[enemy ? 0 : tier]++; }
    if (enemy && it.med) {
      // the special tier: a treated enemy is a prisoner, not a threat
      const FO = g.fieldOps;
      if (FO && !target.pow && !target.isPlayer) { target.treatedT = time; FO.rise(target); FO.surrender(target, time, 'treated and captured by special forces'); }
      return `${msg} (PRISONER ${target.name || ''})`.replace(' )', ')');
    }
    return self ? msg : `${msg} (${target.name || 'ALLY'})`;
  }

  /** What a bot should use on himself right now (or ''): tourniquet on an arterial bleed, then dressings. */
  _botNeed(s) {
    const A = this.game.anatomy, k = s.kit;
    if (!A || !k || s.noArms) return '';
    const i = s.id, b = i * 17;
    let art = false;
    for (let r = 5; r < 17; r++) if (A.regBleed[b + r] >= 1.0 && !(A.tqMask[i] & (1 << r))) { art = true; break; }
    if (art && k.bag.tourniquet > 0) return 'tourniquet';
    if (A.bleedRate[i] > 0.3 && k.bag.gauze > 0) return 'gauze';
    if (!s.oneArm && A.regBleed[b + 2] > 0 && !(A.dressMask[i] & 4) && k.bag.chestSeal > 0) return 'chestSeal';
    if (!s.oneArm && A.bleedRate[i] > 0 && k.bag.bandageRoll > 0) return 'bandageRoll';
    if (!s.oneArm && (A.bones[i] & ~A.splinted[i] & (512 | 1024 | 2048 | 4096 | 8192 | 16384)) && k.bag.splint > 0) return 'splint';
    if (A.pain[i] < 0.3 && k.bag.morphine > 0 && !(s.painT > this.game.time)) return 'morphine';
    if (A.pain[i] < 0.5 && k.bag.acetaminophen > 0 && !(s.painT > this.game.time)) return 'acetaminophen';
    return '';
  }

  /**
   * Bots: a slice per frame (each bot about every 2 s) — self-aid from the bag, and looting when calm and short of
   * ammunition or dressings: a body within 25 m becomes a short detour; within 2 m he takes what he needs.
   */
  update(dt) {
    const g = this.game, S = g.soldiers, n = S.length;
    if (!n) return;
    const per = Math.max(1, Math.ceil(n * dt / 2));
    for (let c = 0; c < per; c++) {
      const s = S[this._bot = (this._bot + 1) % n];
      if (!s.alive || s.isPlayer || s.vehicle || s.downed || !s.kit || !s.ai) continue;
      const need = this._botNeed(s);
      if (need && this.use(s, s, need)) continue;
      const ag = s.ai, calm = !(ag.target && g.time - ag.lastSeenTime < 20);
      if (!calm || !this.loot.length) continue;
      const w = s.rifle;
      const lowAmmo = w && w.reserve !== Infinity && w.reserve < w.def.mag * 2;
      const lowMed = !(s.kit.bag.tourniquet > 0) || !(s.kit.bag.gauze > 0 || s.kit.bag.bandageRoll > 0);
      if (!lowAmmo && !lowMed) continue;
      let best = null, bd = 625;
      for (const L of this.loot) {
        if (!L.alive) continue;
        const d2 = (L.x - s.pos.x) ** 2 + (L.z - s.pos.z) ** 2;
        if (d2 < bd) { bd = d2; best = L; }
      }
      if (!best) continue;
      if (bd < 4) {
        let got = 0;
        if (lowAmmo) got += this.take(s, best, 'ammo') ? 1 : 0;
        for (const id of ['tourniquet', 'gauze', 'bandageRoll', 'chestSeal']) got += this.take(s, best, id) ? 1 : 0;
        if (got) { this.stats.botLoots++; s.lootT = g.time + 1.6; }
        // (nothing more of use on him: others need not stop here)
        if (!got) best.picked = true;
      } else if (!best.picked && ag.detourUntil <= g.time) {
        ag.detourX = best.x; ag.detourZ = best.z; ag.detourUntil = g.time + 10;
      }
    }
  }
}
