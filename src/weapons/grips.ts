/**
 * Grips and gun angles (G7).
 *
 * Every weapon class has a set of grips (how the support hand holds the gun). Each grip trades soreness build-up,
 * precision (sway and tremor), accuracy (shot spread), mobility (move speed) and reload speed. All are multipliers:
 * below 1 is better for sore / prec / acc / rl, above 1 is better for mob. A grip can need an attachment (vertical or
 * angled foregrip), a stance (braced holds) or hip fire.
 *
 * Gun angles (upright / canted) work the same way for weapons that support them: canted brings offset sights up for
 * close, fast work at the cost of precision at range.
 *
 * `evaluate` scores every allowed option for the situation (sustained fire, soreness, aiming range, moving,
 * reloading) and picks the best, with hysteresis so the hands do not flicker between holds.
 */

export interface Grip {
  id: string; name: string;
  sore: number; prec: number; acc: number; mob: number; rl: number;
  /** support-hand offset from the gun's support point (weapon frame: x right, y up, z forward), metres */
  lh: [number, number, number];
  /** attachment needed ('vfg' / 'afg'), stances allowed (bit mask: 1 stand, 2 crouch, 4 prone, 8 kneel), hip-only */
  req?: string; stances?: number; hip?: boolean;
  /** roll of the gun (rad) this hold implies (one-handed cant) */
  cant?: number;
}

export interface Angle { id: string; name: string; sore: number; prec: number; acc: number; mob: number; rl: number; cant: number }

const G = (id: string, name: string, sore: number, prec: number, acc: number, mob: number, rl: number, lh: [number, number, number], extra: Partial<Grip> = {}): Grip =>
  ({ id, name, sore, prec, acc, mob, rl, lh, ...extra });

/** Stance bits for `stances`. */
export const ST_STAND = 1, ST_CROUCH = 2, ST_PRONE = 4, ST_KNEEL = 8;
export const stanceBit = (stance: number): number => (stance === 1 ? ST_CROUCH : stance === 2 ? ST_PRONE : stance === 3 ? ST_KNEEL : ST_STAND);

/** Grip sets by hold group (CATS[cat].hold, with SMGs and pistols by their own group). */
export const GRIPS: Record<string, Grip[]> = {
  rifle: [
    G('cclamp', 'C-CLAMP', 1.1, 0.85, 0.9, 1, 1.05, [0, 0.03, 0.1]),
    G('vfg', 'VERTICAL FOREGRIP', 0.82, 0.95, 0.94, 1, 1, [0, -0.07, 0.02], { req: 'vfg' }),
    G('afg', 'ANGLED FOREGRIP', 0.88, 0.9, 0.92, 1, 1, [0, -0.04, 0.03], { req: 'afg' }),
    G('handstop', 'HANDSTOP', 0.95, 0.92, 0.95, 1, 1, [0, -0.02, 0.05]),
    G('maxwell', 'MAXWELL HOLD', 0.75, 1.12, 1.1, 1.05, 0.88, [0, -0.04, -0.12]),
    G('cradle', 'UNDER-HANDGUARD CRADLE', 0.85, 1, 1, 1, 1, [0, -0.035, 0]),
    G('thumbfwd', 'THUMB-FORWARD', 1, 0.88, 0.92, 1, 1.05, [0.01, 0, 0.06]),
  ],
  sniper: [
    G('thumbpar', 'THUMB-PARALLEL', 1, 0.9, 0.95, 1, 1, [0, -0.01, 0.02]),
    G('pinch', 'PINCH-AND-SQUEEZE', 1.1, 0.8, 0.92, 0.95, 1.05, [0, -0.06, -0.3], { stances: ST_PRONE | ST_KNEEL | ST_CROUCH }),
    G('barricade', 'FOREND OVER BARRICADE', 0.7, 0.75, 0.9, 0.9, 1.05, [0, -0.05, 0.05], { stances: ST_CROUCH | ST_KNEEL }),
    G('bonecradle', 'BONE-SUPPORT PALM CRADLE', 0.8, 0.9, 0.95, 1, 1, [0, -0.05, -0.05], { stances: ST_STAND | ST_KNEEL }),
    G('shoulderlock', 'CROSS-ARM SHOULDER LOCK', 0.8, 0.7, 0.9, 0.8, 1.2, [-0.03, -0.02, -0.35], { stances: ST_PRONE }),
  ],
  dmr: [
    G('thumbpar', 'THUMB-PARALLEL', 1, 0.9, 0.95, 1, 1, [0, -0.01, 0.02]),
    G('extthumb', 'EXTENDED THUMB-FORWARD', 1.05, 0.86, 0.92, 1, 1.05, [0.01, 0.005, 0.09]),
    G('rearstock', 'REAR-STOCK HOLD', 0.85, 0.8, 0.92, 0.9, 1.1, [0, -0.06, -0.32], { stances: ST_PRONE }),
    G('barclamp', 'BARRICADE FOREND CLAMP', 0.72, 0.8, 0.9, 0.9, 1.05, [0, -0.03, 0.06], { stances: ST_CROUCH | ST_KNEEL }),
    G('magedge', 'MAGWELL-EDGE CRADLE', 0.8, 1.05, 1.05, 1.05, 0.9, [0, -0.05, -0.1]),
  ],
  smg: [
    G('magwell', 'MAGWELL HOLD', 0.75, 1.05, 1.08, 1.08, 0.9, [0, -0.05, -0.08]),
    G('compact', 'COMPACT THUMB-FORWARD', 1, 0.9, 0.9, 1, 1, [0.01, 0, 0.03]),
    G('vfg', 'VERTICAL FOREGRIP', 0.85, 0.95, 0.92, 1, 1, [0, -0.07, 0.01], { req: 'vfg' }),
  ],
  pistol: [
    G('thumbfwd', 'THUMB-FORWARD', 1, 0.85, 0.92, 1, 1, [0, 0, 0]),
    G('pushpull', 'PUSH-PULL', 0.8, 0.95, 0.9, 1, 1.05, [0, -0.01, 0]),
    G('thumbslock', 'THUMBS-LOCKED', 0.95, 0.9, 0.9, 1, 1.05, [0, 0.005, 0]),
    G('onecant', 'ONE-HANDED CANT', 1.25, 1.3, 1.25, 1.1, 1.1, [-0.2, -0.3, -0.2], { cant: 0.5 }),
    G('tgindex', 'TRIGGER-GUARD INDEX', 1.1, 0.9, 0.95, 1, 1, [0, -0.02, 0.02]),
  ],
  launcher: [
    G('dualpistol', 'DUAL-PISTOL GRIP', 1, 0.95, 1, 1, 1, [0, 0, 0]),
    G('frontsling', 'FRONT SLING', 0.8, 1.1, 1.05, 1.05, 1, [0, -0.02, 0.08]),
    G('twin', 'TWIN HANDGRIP', 1.05, 0.88, 0.95, 0.95, 1, [0, 0, 0.12]),
    G('elbow', 'ELBOW BRACED', 0.7, 0.75, 0.9, 0.85, 1.05, [0, -0.03, -0.05], { stances: ST_CROUCH | ST_KNEEL }),
    G('angledbody', 'ANGLED-BODY SUPPORT', 0.7, 0.8, 0.9, 0.85, 1.1, [0, -0.04, -0.08], { stances: ST_PRONE }),
  ],
  shotgun: [
    G('pushpull', 'PUSH-PULL ISOMETRIC', 0.8, 0.95, 0.95, 1, 1, [0, -0.01, 0.04]),
    G('thumbfwd', 'THUMB-FORWARD', 1, 0.9, 0.93, 1, 1.02, [0.01, 0, 0.06]),
    G('stockwrist', 'TRADITIONAL STOCK-WRIST', 1, 1, 1, 1, 0.92, [0, -0.02, 0]),
    G('hightang', 'HIGH-TANG PISTOL GRIP', 0.9, 0.95, 0.96, 1, 1, [0, 0, -0.02]),
    G('hip', 'HIP-LEVEL', 0.85, 1.4, 1.35, 1.15, 0.95, [0, -0.04, -0.04], { hip: true }),
  ],
};

export const ANGLES: Angle[] = [
  { id: 'upright', name: 'UPRIGHT', sore: 1, prec: 1, acc: 1, mob: 1, rl: 1, cant: 0 },
  { id: 'canted', name: 'CANTED', sore: 1, prec: 1.12, acc: 0.94, mob: 1.04, rl: 1, cant: 0.7 },
];

/** Grip group for a weapon category. */
export function gripGroup(cat: string): string {
  return cat === 'smgH' || cat === 'smgL' ? 'smg' : cat in GRIPS ? cat : '';
}

/** Weapon categories that can be canted. */
export const CANTABLE: Record<string, boolean> = { rifle: true, dmr: true, smgH: true, smgL: true, shotgun: true };

/** What the evaluator weighs. */
export interface GripSituation {
  stance: number; ads: number; firing: boolean; auto: boolean; sore: number; moving: number;
  reloading: boolean; range: number; att: Record<string, number>;
}

export function gripAllowed(g: Grip, s: GripSituation): boolean {
  if (g.req && !s.att[g.req]) return false;
  if (g.stances && !(g.stances & stanceBit(s.stance))) return false;
  if (g.hip && s.ads > 0.3) return false;
  return true;
}

/** Score of a set of modifiers for the situation (higher is better). */
export function score(m: { sore: number; prec: number; acc: number; mob: number; rl: number }, s: GripSituation): number {
  const wSore = 0.3 + 1.6 * s.sore + (s.firing && s.auto ? 0.6 : 0);
  const longR = Math.min(1.5, s.range / 150);
  const wPrec = 0.2 + s.ads * (0.4 + longR);
  const wAcc = 0.4 + (s.firing ? 0.6 : 0) + (s.range < 25 ? 0.3 : 0);
  const wMob = s.moving > 1 ? 1.2 : 0.1;
  const wRl = s.reloading ? 2 : 0.1;
  return wSore * (1 - m.sore) + wPrec * (1 - m.prec) + wAcc * (1 - m.acc) + wMob * (m.mob - 1) + wRl * (1 - m.rl);
}

/** Best allowed grip index; keeps `cur` unless another beats it by `margin`. -1 when the group is empty. */
export function bestGrip(list: Grip[], s: GripSituation, cur: number, margin = 0.06): number {
  let best = -1, bs = -1e9;
  for (let i = 0; i < list.length; i++) {
    if (!gripAllowed(list[i], s)) continue;
    const v = score(list[i], s);
    if (v > bs) { bs = v; best = i; }
  }
  if (cur >= 0 && cur < list.length && cur !== best && gripAllowed(list[cur], s) && score(list[cur], s) + margin >= bs) return cur;
  return best;
}

/** Best angle (0 upright, 1 canted) for the situation: canted for close, fast work. */
export function bestAngle(s: GripSituation, cur: number): number {
  const close = s.range < 22 && s.range > 0;
  const up = score(ANGLES[0], s) + (close ? 0 : 0.15), ca = score(ANGLES[1], s) + (close ? 0.2 : -0.2);
  return Math.abs(up - ca) < 0.05 ? cur : ca > up ? 1 : 0;
}
