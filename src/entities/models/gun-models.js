import { DARK, STEEL, GLASS, box, tubeZ, side, place, cyl, cone } from './kit.js';

/**
 * Procedural infantry weapon models from the arsenal's model parameters (arsenal-data.js `m`). Metres; origin at the
 * pistol grip, +Z toward the muzzle, +Y up, +X to the shooter's left (weapon-models.js conventions). Every model
 * carries the anchors the rig and the first-person body need: the hands' grip and support points (and the support
 * hand's alternative holds: `holds`, for the grip system), the magazine well and grab point, charging handle, sight
 * eye point, muzzle, sling swivels and the third-person / first-person carry offsets.
 */

const BLK = 0x1e2023;

/** Straight or gently curved box magazine hanging from (0, 0, 0) (the well), `h` long. */
function boxMag(w, h, d, bend, color, seg = 2) {
  const out = [], da = bend / seg;
  let a = 0, y = 0, z = 0;
  for (let i = 0; i < seg; i++) {
    const hs = h / seg, m = a + da / 2, cy = y - Math.cos(m) * hs / 2, cz = z + Math.sin(m) * hs / 2;
    out.push(place(box(w, hs * 1.08, d, 0, 0, 0, color), 0, cy, cz, -m, 0, 0));
    y -= Math.cos(m) * hs; z += Math.sin(m) * hs; a += da;
  }
  return out;
}

/** The magazine geometry (well-local) and the point the hand grabs. */
function magazine(mg, lod, color) {
  const seg = lod ? 1 : 3;
  switch (mg) {
    case 'stanag': return { g: boxMag(0.026, 0.18, 0.064, 0.22, color, seg), grab: [0, -0.1, 0.015] };
    case 'ak': return { g: boxMag(0.03, 0.22, 0.064, 0.7, 0x6e3418, seg), grab: [0, -0.11, 0.03] };
    case 'ak545': return { g: boxMag(0.03, 0.2, 0.062, 0.55, color, seg), grab: [0, -0.1, 0.025] };
    case 'box20': return { g: boxMag(0.03, 0.15, 0.07, 0.12, color, seg), grab: [0, -0.08, 0.01] };
    case 'box10': return { g: boxMag(0.03, 0.11, 0.07, 0.08, color, 1), grab: [0, -0.06, 0.005] };
    case 'box5': return { g: boxMag(0.03, 0.07, 0.07, 0, color, 1), grab: [0, -0.04, 0] };
    case 'smg': return { g: boxMag(0.026, 0.2, 0.04, 0.3, color, seg), grab: [0, -0.1, 0.02] };
    case 'smgc': return { g: boxMag(0.025, 0.2, 0.035, 0.05, color, 1), grab: [0, -0.1, 0.005] };
    case 'pistol': return { g: [box(0.024, 0.115, 0.034, 0, -0.057, 0, color)], grab: [0, -0.1, 0] };
    case 'p90': return { g: [box(0.05, 0.03, 0.33, 0, 0.015, 0, 0x2a2b2c)], grab: [0, 0.02, 0] };
    case 'helical': return { g: [tubeZ(0.032, 0.032, 0, 0.3, 0, -0.032, lod ? 6 : 10, color)], grab: [0, -0.04, 0.15] };
    case 'tube': return { g: [tubeZ(0.011, 0.011, 0, 0.06, 0, 0, 6, 0x8a2020), tubeZ(0.012, 0.012, -0.012, 0, 0, 0, 6, 0xb08a40)], grab: [0, 0, 0.03] };
    default: return { g: boxMag(0.03, 0.18, 0.06, 0.2, color, seg), grab: [0, -0.1, 0.02] };
  }
}

/** Optic on the top rail at z, returns its parts and the eye height. */
function optic(sg, z, top, lod) {
  const P = [];
  switch (sg) {
    case 'rds':
      P.push(box(0.034, 0.038, 0.06, 0, top + 0.019, z, BLK));
      if (!lod) P.push(box(0.026, 0.024, 0.004, 0, top + 0.024, z + 0.03, GLASS));
      return { parts: P, eye: top + 0.026 };
    case 'acog':
      P.push(box(0.034, 0.02, 0.08, 0, top + 0.01, z, BLK), tubeZ(0.02, 0.024, z - 0.06, z + 0.07, 0, top + 0.04, lod ? 6 : 8, BLK));
      return { parts: P, eye: top + 0.04 };
    case 'scope':
      P.push(box(0.03, 0.025, 0.06, 0, top + 0.012, z, BLK), tubeZ(0.02, 0.02, z - 0.13, z + 0.12, 0, top + 0.045, lod ? 6 : 8, BLK));
      if (!lod) P.push(tubeZ(0.024, 0.026, z + 0.12, z + 0.17, 0, top + 0.045, 8, BLK), tubeZ(0.022, 0.022, z - 0.17, z - 0.13, 0, top + 0.045, 8, BLK), box(0.012, 0.02, 0.02, 0, top + 0.072, z, BLK));
      return { parts: P, eye: top + 0.045 };
    case 'big':
      P.push(box(0.034, 0.03, 0.08, 0, top + 0.015, z, BLK), tubeZ(0.024, 0.024, z - 0.16, z + 0.14, 0, top + 0.055, lod ? 6 : 8, BLK));
      if (!lod) P.push(tubeZ(0.03, 0.034, z + 0.14, z + 0.22, 0, top + 0.055, 10, BLK), tubeZ(0.027, 0.027, z - 0.21, z - 0.16, 0, top + 0.055, 8, BLK), box(0.014, 0.024, 0.024, 0, top + 0.088, z, BLK), box(0.024, 0.014, 0.024, -0.032, top + 0.055, z, BLK));
      return { parts: P, eye: top + 0.055 };
    default: // iron sights
      return { parts: [], eye: top + 0.022 };
  }
}

/** Stock parts behind z0 (going to −z) at bore height y. Returns parts and the butt's z. */
function stock(st, z0, y, c, f, lod) {
  const P = [];
  switch (st) {
    case 'col': {
      P.push(tubeZ(0.014, 0.014, z0 - 0.2, z0, 0, y, 6, c), box(0.044, 0.09, 0.12, 0, y - 0.02, z0 - 0.24, f));
      if (!lod) P.push(box(0.046, 0.12, 0.016, 0, y - 0.025, z0 - 0.305, 0x141516));
      return { parts: P, butt: z0 - 0.31 };
    }
    case 'fix':
      P.push(side([[z0, y + 0.03], [z0 - 0.33, y + 0.01], [z0 - 0.33, y - 0.11], [z0 - 0.02, y - 0.04]], 0.044, f));
      if (!lod) P.push(box(0.046, 0.13, 0.014, 0, y - 0.05, z0 - 0.335, 0x141516));
      return { parts: P, butt: z0 - 0.34 };
    case 'wood':
      P.push(side([[z0, y + 0.02], [z0 - 0.33, y - 0.005], [z0 - 0.33, y - 0.125], [z0, y - 0.05]], 0.042, f));
      if (!lod) P.push(box(0.044, 0.125, 0.012, 0, y - 0.065, z0 - 0.332, STEEL));
      return { parts: P, butt: z0 - 0.34 };
    case 'fold':
      P.push(box(0.012, 0.012, 0.25, 0.012, y + 0.01, z0 - 0.13, c), box(0.012, 0.012, 0.25, 0.012, y - 0.06, z0 - 0.13, c), box(0.04, 0.1, 0.02, 0, y - 0.025, z0 - 0.26, f));
      return { parts: P, butt: z0 - 0.27 };
    case 'skel':
      P.push(box(0.03, 0.02, 0.3, 0, y + 0.015, z0 - 0.15, f), box(0.03, 0.02, 0.26, 0, y - 0.09, z0 - 0.15, f), box(0.04, 0.13, 0.03, 0, y - 0.035, z0 - 0.3, f));
      if (!lod) P.push(box(0.03, 0.03, 0.06, 0, y + 0.04, z0 - 0.22, f));
      return { parts: P, butt: z0 - 0.32 };
    case 'thumb':
      P.push(box(0.012, 0.012, 0.22, 0, y + 0.02, z0 - 0.11, c), box(0.034, 0.07, 0.02, 0, y - 0.01, z0 - 0.22, f));
      return { parts: P, butt: z0 - 0.23 };
    case 'none':
      P.push(box(0.03, 0.04, 0.02, 0, y, z0 - 0.01, c));
      return { parts: P, butt: z0 - 0.02 };
    default:
      return { parts: P, butt: z0 };
  }
}

/** Support-hand holds along a long gun (grip system): handguard span [h0, h1] under bore height y. */
function longHolds(h0, h1, y, magZ, butt, top) {
  const mid = (h0 + h1) / 2, front = h1;
  return {
    support: [0, y - 0.045, mid],
    cclamp: [0.02, y + 0.01, front - 0.03],        // thumb over the top, far forward
    vfg: [0, y - 0.13, h0 + 0.08],                  // vertical foregrip (attachment)
    afg: [0, y - 0.075, h0 + 0.035],                // angled foregrip (attachment)
    handstop: [0.012, y - 0.04, front - 0.05],
    maxwell: [0.022, y - 0.01, mid + 0.04],         // hand on the side of the handguard, high
    cradle: [0, y - 0.065, mid - 0.02],             // under-handguard cradle
    thumbfwd: [0.015, y - 0.035, front - 0.02],     // thumb forward along the handguard
    magwell: [0, y - 0.08, magZ + 0.02],            // magwell hold (SMG)
    rearstock: [0, y - 0.1, butt + 0.08],           // rear-stock hold (bag hand under the butt)
    barricade: [0.0, y - 0.06, front - 0.02],       // forend clamped over a barricade
    bone: [0, y - 0.09, h0 + 0.02],                 // bone-support palm cradle
    crossarm: [-0.06, y - 0.05, h0 - 0.02],         // cross-arm into the shoulder pocket
    pinch: [0.008, y - 0.12, butt + 0.12],          // pinch-and-squeeze at the bag-rider
    thumbpar: [0.016, y - 0.03, mid],               // thumb-parallel (along the handguard)
    eye: top,
  };
}

/**
 * Builds the model for weapon `id` from its parameters `m` and category `cat`. Returns a WeaponModel.
 * @param {string} id @param {string} cat @param {any} m
 */
export function gunModel(id, cat, m) {
  const t = m.t;
  if (t === 'pistol') return pistolModel(m);
  if (cat === 'launcher') return launcherModel(m);
  if (cat === 'antidrone' || cat === 'misc') { const tm = toolModel(m); tm.cat = cat; return tm; }
  const c = m.c, f = m.f;
  const y = 0.035;                       // bore height
  const bull = t === 'bullpup' || t === 'p90';
  const r0 = bull ? -0.34 : -0.06;       // receiver rear
  const r1 = bull ? r0 + m.rec : m.rec - 0.06;
  const magZ = bull ? -0.17 : r0 + m.rec * 0.6;
  const h0 = r1, h1 = r1 + (m.hg || 0);
  let muzzle = h1 + (m.bar || 0) + (t === 'pump' ? 0.0 : 0);
  if (m.sup === 1) muzzle += 0.17;
  else if (m.sup === 2) muzzle += 0.2;
  const topY = t === 'ak' ? 0.072 : t === 'smgc' ? 0.065 : 0.082;
  const mag = (lod) => magazine(m.mg, lod, t === 'ak' && m.mg === 'ak' ? 0x6e3418 : 0x26282a);
  const build = (lod) => {
    const B = [];
    // receiver / body
    if (t === 'p90') {
      B.push(side([[r0, y + 0.06], [r1 - 0.05, y + 0.06], [r1, y + 0.02], [r1, y - 0.05], [0.06, y - 0.05], [0.02, y - 0.1], [-0.1, y - 0.1], [r0, y - 0.04]], 0.055, f));
      if (!lod) B.push(box(0.04, 0.02, 0.1, 0, y + 0.07, -0.05, c));
    } else {
      B.push(box(t === 'scar' || t === '50cal' ? 0.054 : 0.046, 0.07, r1 - r0, 0, y + 0.005, (r0 + r1) / 2, c));
      if (t !== 'ak') B.push(box(0.04, 0.022, r1 - r0, 0, topY - 0.011, (r0 + r1) / 2, c)); // top rail
      else if (!lod) B.push(box(0.042, 0.02, (r1 - r0) * 0.8, 0, topY - 0.01, r0 + (r1 - r0) * 0.45, c));
      if (t === '50cal') B.push(box(0.07, 0.1, 0.3, 0, y - 0.01, r1 - 0.12, c));
    }
    // pistol grip
    if (t !== 'p90') B.push(place(box(0.034, 0.11, 0.042, 0, 0, 0, bull ? f : BLK), 0, -0.05, -0.022, -0.3, 0, 0));
    if (!lod && t !== 'p90') B.push(box(0.012, 0.012, 0.06, 0, -0.02, 0.03, DARK)); // trigger guard
    // handguard
    if (m.hg > 0) {
      const hy = t === 'pump' ? y - 0.035 : y;
      B.push(box(t === 'ak' ? 0.05 : 0.054, t === 'pump' ? 0.045 : 0.062, m.hg, 0, hy, (h0 + h1) / 2, t === 'ak' ? f : t === 'pump' ? f : c));
      if (!lod && t !== 'ak' && t !== 'pump') for (const s of [-1, 1]) B.push(box(0.006, 0.02, m.hg * 0.9, s * 0.03, y, (h0 + h1) / 2, BLK));
    }
    // barrel, gas block, front sight
    if (m.sup === 2) B.push(tubeZ(0.024, 0.024, h1 - 0.02, h1 + 0.2, 0, y, lod ? 6 : 10, c));
    else {
      const br = t === '50cal' ? 0.018 : cat === 'sniper' ? 0.013 : 0.011;
      if (muzzle > h1) B.push(tubeZ(br, br, h1 - 0.01, muzzle - (m.sup === 1 ? 0.17 : 0), 0, y, 6, DARK));
      if (m.sup === 1) B.push(tubeZ(0.02, 0.02, muzzle - 0.17, muzzle, 0, y, lod ? 6 : 10, BLK));
      else if (!lod && cat !== 'shotgun') B.push(tubeZ(0.016, 0.016, muzzle - 0.04, muzzle, 0, y, 6, BLK));
      if (t === '50cal' && !lod) B.push(box(0.08, 0.04, 0.06, 0, y, muzzle - 0.03, BLK));
    }
    if (t === 'pump') B.push(tubeZ(0.012, 0.012, r1, muzzle - 0.02, 0, y - 0.035, 6, DARK)); // magazine tube
    if (m.sg === 'iron' && !lod) {
      B.push(box(0.006, 0.03, 0.008, 0, topY + 0.012, Math.max(h1, muzzle - 0.06), DARK), box(0.02, 0.018, 0.01, 0, topY + 0.006, r0 + 0.08, DARK));
    }
    // optic
    const o = optic(m.sg, bull ? -0.06 : r0 + Math.min(0.12, (r1 - r0) * 0.45), topY, lod);
    B.push(...o.parts);
    // stock
    if (!bull) B.push(...stock(m.st, r0, y, c, f, lod).parts);
    else if (!lod) B.push(box(0.05, 0.12, 0.02, 0, y - 0.02, r0 - 0.01, 0x141516));
    // bipod (folded under the handguard)
    if (cat === 'sniper' || m.bip) for (const s of [-1, 1]) B.push(box(0.008, 0.008, 0.22, s * 0.018, y - 0.04, h1 - 0.04, BLK));
    // charging handle / bolt
    if (!lod) B.push(t === 'bolt' ? box(0.05, 0.012, 0.012, -0.03, y + 0.03, r0 + 0.08, STEEL) : box(0.016, 0.014, 0.03, -0.032, y + 0.02, r0 + m.rec * 0.5, DARK));
    return { body: B, mag: mag(lod).g };
  };
  const st = bull ? { butt: r0 - 0.02 } : stock(m.st, r0, y, c, f, 1);
  const eye = optic(m.sg, 0, topY, 1).eye;
  const H = longHolds(h0, Math.max(h1, h0 + 0.12), y, magZ, st.butt, eye);
  if (!(m.hg > 0)) { H.support = [0, y - 0.06, magZ + 0.03]; H.handstop = H.cradle = H.thumbfwd = H.cclamp = H.support; }
  if (t === 'pump') H.support = [0, y - 0.045, h0 + m.hg * 0.5];
  const charge = t === 'ak' ? [-0.045, y + 0.02, r0 + m.rec * 0.62] : t === 'bolt' ? [-0.03, y + 0.03, r0 + 0.08] : [-0.032, y + 0.02, r0 + m.rec * 0.5];
  const longGun = cat === 'sniper' || cat === 'dmr';
  return {
    kind: 'rifle', cat, build,
    grip: [0, -0.06, -0.025], support: H.support, holds: H, magWell: [0, y - 0.04, magZ], magGrab: magazine(m.mg, 1, 0).grab,
    charge, sight: [0, eye, r0 + 0.1], muzzle: [0, y, muzzle], butt: [0, y - 0.02, st.butt],
    sling: [[0, y - 0.04, Math.max(h0, h1 - 0.06)], [0, y - 0.04, st.butt + 0.04]],
    hold: [-0.14, -0.035, longGun ? 0.34 : 0.3], holdFP: [-0.13, -0.17, longGun ? 0.34 : 0.3],
  };
}

function pistolModel(m) {
  const L = m.rec, c = m.c, f = m.f;
  const build = (lod) => {
    const B = [box(0.03, 0.032, L, 0, 0.048, L / 2 - 0.05, c), box(0.028, 0.022, L * 0.82, 0, 0.022, L * 0.41 - 0.05, f)];
    B.push(place(box(0.03, 0.11, 0.045, 0, 0, 0, f), 0, -0.04, -0.03, -0.25, 0, 0));
    if (!lod) B.push(box(0.01, 0.012, 0.05, 0, 0.0, 0.02, DARK), box(0.006, 0.008, 0.006, 0, 0.068, L - 0.06, DARK), box(0.02, 0.008, 0.006, 0, 0.068, -0.04, DARK), tubeZ(0.006, 0.006, L - 0.06, L - 0.045, 0, 0.048, 6, DARK));
    return { body: B, mag: magazine('pistol', lod, 0x1c1d1f).g };
  };
  const holds = { support: [0.028, -0.055, -0.02], eye: 0.072 };
  return {
    kind: 'pistol', cat: 'pistol', build, grip: [0, -0.05, -0.03], support: holds.support, holds,
    magWell: [0, -0.005, -0.035], magGrab: [0, -0.1, 0], charge: [0, 0.05, -0.04], sight: [0, 0.072, -0.03],
    muzzle: [0, 0.048, L - 0.05], butt: [0, -0.1, -0.05], sling: [[0, -0.1, -0.06], [0, -0.1, -0.06]],
    hold: [-0.12, -0.02, 0.38], holdFP: [-0.06, -0.12, 0.42],
  };
}

function launcherModel(m) {
  const c = m.c, t = m.t;
  const spec = {
    at4: { r: 0.042, z0: -0.5, z1: 0.52, sightX: 0.055, fg: 0.16 },
    gustaf: { r: 0.048, z0: -0.62, z1: 0.46, sightX: 0.07, fg: 0.2 },
    javelin: { r: 0.072, z0: -0.6, z1: 0.62, sightX: 0.12, fg: 0.12 },
    rpg30: { r: 0.05, z0: -0.6, z1: 0.46, sightX: 0.065, fg: 0.17 },
    rpg28: { r: 0.064, z0: -0.66, z1: 0.5, sightX: 0.08, fg: 0.18 },
    rpg: { r: 0.04, z0: -0.62, z1: 0.33, sightX: 0.06, fg: 0.2 },
  }[t] || { r: 0.045, z0: -0.6, z1: 0.45, sightX: 0.06, fg: 0.18 };
  const y = 0.075;
  const build = (lod) => {
    const seg = lod ? 6 : 10, B = [tubeZ(spec.r, spec.r, spec.z0, spec.z1, 0, y, seg, c)];
    if (t === 'gustaf' || t === 'rpg') B.push(tubeZ(spec.r, spec.r * 1.7, spec.z0, spec.z0 - 0.16, 0, y, seg, DARK));
    if (t === 'rpg30') B.push(tubeZ(0.022, 0.022, spec.z0 + 0.1, spec.z1 - 0.06, 0.07, y + 0.03, 6, c));
    if (t === 'javelin') B.push(box(0.12, 0.14, 0.26, spec.sightX, y + 0.04, -0.06, 0x3b3f2e), box(0.05, 0.05, 0.004, spec.sightX, y + 0.06, -0.192, GLASS));
    else B.push(box(0.03, 0.05, 0.09, spec.sightX, y + spec.r + 0.01, -0.06, DARK));
    B.push(place(box(0.03, 0.11, 0.045, 0, 0, 0, DARK), 0, -0.04, 0, -0.25, 0, 0));
    B.push(place(box(0.028, 0.09, 0.04, 0, 0, 0, DARK), 0, -0.035, spec.fg, -0.15, 0, 0));
    if (!lod) B.push(box(0.05, 0.08, 0.12, 0, y - spec.r - 0.02, -0.28, 0x2a2b2c), tubeZ(spec.r + 0.004, spec.r + 0.004, spec.z1 - 0.04, spec.z1, 0, y, seg, DARK));
    return { body: B, mag: t === 'rpg' || t === 'gustaf' ? [cone(0.045, 0.18, 8, 0, 0, 0.12, 0x4c5a32, Math.PI / 2), tubeZ(0.03, 0.03, -0.1, 0.03, 0, 0, 6, 0x4c5a32)] : [] };
  };
  const holds = { support: [0, -0.02, spec.fg], eye: y + spec.r + 0.04 };
  return {
    kind: 'launcher', cat: 'launcher', build, grip: [0, -0.065, 0], support: holds.support, holds,
    magWell: [0, y, spec.z1], magGrab: [0, 0, 0.0], charge: [0, y, spec.z1], sight: [spec.sightX, y + spec.r + 0.035, 0],
    muzzle: [0, y, spec.z1], butt: [0, y, spec.z0], sling: [[0, y - spec.r, spec.z1 - 0.1], [0, y - spec.r, spec.z0 + 0.1]],
    hold: [-0.18, 0.0, 0.16], holdFP: [-0.27, -0.15, 0.34], tubeR: spec.r,
  };
}

function toolModel(m) {
  const c = m.c, t = m.t;
  let build, holds, muzzle = [0, 0.03, 0.3];
  if (t === 'netgun') {
    build = (lod) => ({ body: [box(0.05, 0.07, 0.22, 0, 0.03, 0.03, c), tubeZ(0.055, 0.065, 0.14, 0.4, 0, 0.04, lod ? 6 : 10, 0x2a2b2c), place(box(0.034, 0.11, 0.042, 0, 0, 0, DARK), 0, -0.05, -0.022, -0.3, 0, 0), ...stock('col', -0.08, 0.035, c, DARK, lod).parts], mag: [] });
    holds = { support: [0, -0.03, 0.22], eye: 0.1 }; muzzle = [0, 0.04, 0.4];
  } else if (t === 'jammer') {
    build = (lod) => {
      const B = [box(0.06, 0.09, 0.4, 0, 0.03, 0.12, c), place(box(0.034, 0.11, 0.042, 0, 0, 0, DARK), 0, -0.05, -0.022, -0.3, 0, 0), ...stock('col', -0.08, 0.035, c, DARK, lod).parts];
      for (const x of [-0.05, 0.05]) B.push(box(0.012, 0.16, 0.012, x, 0.08, 0.36, DARK), box(0.1, 0.012, 0.012, x, 0.12, 0.36, DARK));
      if (!lod) B.push(box(0.04, 0.03, 0.06, 0, 0.09, 0.0, 0x8a2020));
      return { body: B, mag: [] };
    };
    holds = { support: [0, -0.02, 0.24], eye: 0.11 }; muzzle = [0, 0.04, 0.42];
  } else if (t === 'radar') {
    build = (lod) => ({ body: [box(0.16, 0.09, 0.14, 0, 0.0, 0.08, c), box(0.22, 0.16, 0.02, 0, 0.12, 0.16, 0x2a2c2e), box(0.12, 0.08, 0.004, 0, 0.02, 0.008, lod ? c : GLASS), place(box(0.03, 0.1, 0.04, 0, 0, 0, DARK), 0, -0.05, 0, -0.2, 0, 0)], mag: [] });
    holds = { support: [0.1, -0.03, 0.06], eye: 0.1 }; muzzle = [0, 0.12, 0.18];
  } else if (t === 'detector') {
    build = (lod) => ({ body: [place(tubeZ(0.012, 0.012, 0, 0.9, 0, 0, 6, c), 0, 0, 0.0, 0.55, 0, 0), place(cyl(0.13, 0.13, 0.02, lod ? 8 : 14, 0, 0, 0, 0x30332f), 0, -0.47, 0.78, 0, 0, 0), box(0.05, 0.06, 0.12, 0, 0.03, -0.05, 0x2a2b2c), place(box(0.03, 0.1, 0.04, 0, 0, 0, DARK), 0, -0.04, -0.03, -0.2, 0, 0)], mag: [] });
    holds = { support: [0, -0.03, 0.18], eye: 0.1 }; muzzle = [0, -0.47, 0.78];
  } else { // shovel
    build = (lod) => ({ body: [tubeZ(0.016, 0.016, -0.05, 0.7, 0, 0, 6, 0x5a4630), box(0.1, 0.02, 0.03, 0, 0, -0.06, DARK), place(box(0.17, 0.006, 0.22, 0, 0, 0, c), 0, 0, 0.8, 0, 0, 0)], mag: [] });
    holds = { support: [0, 0, 0.45], eye: 0.1 }; muzzle = [0, 0, 0.9];
  }
  return {
    kind: 'tool', cat: 'tool', build, grip: [0, -0.05, -0.02], support: holds.support, holds,
    magWell: [0, 0, 0.1], magGrab: [0, 0, 0], charge: [0, 0.05, 0.05], sight: [0, holds.eye, 0], muzzle, butt: [0, 0, -0.2],
    sling: [[0, 0, 0.2], [0, 0, -0.1]], hold: [-0.14, -0.05, 0.28], holdFP: [-0.13, -0.2, 0.32],
  };
}

/** Third-person low-detail silhouette per category (one per category is drawn for far soldiers). */
export const LOD1_CAT = { rifle: 'rifle', sniper: 'sniper', dmr: 'dmr', smgH: 'smg', smgL: 'smg', shotgun: 'shotgun', pistol: 'pistol', launcher: 'launcher', antidrone: 'tool', misc: 'tool' };
