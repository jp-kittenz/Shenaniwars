/**
 * FPV drone models (kit conventions: metres, +Z forward, +X left, +Y up; the body's centre at the origin).
 *
 *  - suicide:     7" X-frame quad, battery on top, the FPV camera tilted up at the nose, an RPG warhead strapped
 *                 under it reaching forward past the props (the pilot sees its nose at the bottom of the picture).
 *  - bomber:      10" heavy lifter on landing legs, a servo release under it holding two grenades.
 *  - recon:       grey folding-arm camera quad, a gimbal camera under the nose.
 *  - interceptor: 5" racer with a small charge.
 *
 * build(kind) → { body, props, cockpit, camera }: the airframe; the prop discs (drawn translucent); the parts the
 * pilot's own camera can see (no camera housing, plate or battery), drawn in the view-model pass; and the camera's
 * position on the airframe.
 */
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { ITEMS } from '../../weapons/arsenal-data.js';
import { box, cyl, cone, sphere, tubeZ, merge } from './kit.js';

/** The drones a soldier can carry, in the order the skin bits number them (soldier-renderer.js). */
export const DRONE_ITEMS = Object.keys(ITEMS).filter((id) => ITEMS[id].drone);

const CARBON = 0x1e2022, MOTOR = 0x3b3f44, BELL = 0x8a8f96, OLIVE = 0x4c5a35, OLIVE_D = 0x37422a, PROP = 0x2a2c2e;
const BAT = 0x2c2f33, BAT_LABEL = 0xc9a227, LENS = 0x10151a, ORANGE = 0xd26a1e, GREY = 0x8b8f93, GREY_D = 0x55595e, RED = 0x8a1c14;

/** An X frame: arms from the centre to the four motors at (±a, ±a), motors with bells. */
function xFrame(a, armW, armH, motorR, list, cockpit, motorY = 0.012) {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const len = Math.hypot(a, a);
    const arm = box(armW, armH, len, sx * a / 2, 0, sz * a / 2, CARBON, 0, Math.atan2(sx, sz), 0);
    list.push(arm);
    const m = cyl(motorR, motorR, 0.022, 10, sx * a, motorY, sz * a, MOTOR);
    const b = cyl(motorR * 0.75, motorR * 0.9, 0.008, 10, sx * a, motorY + 0.015, sz * a, BELL);
    list.push(m, b);
    if (sz > 0) cockpit.push(arm.clone(), m.clone(), b.clone());
  }
}

/** Prop discs (spinning blur) over each motor. */
function props(a, r, y, list, motors, az = a) {
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    motors.push({ x: sx * a, y, z: sz * az, r });
    list.push(cyl(r, r, 0.003, 18, sx * a, y, sz * az, PROP));
  }
}

export function buildDrone(kind) {
  const body = [], cockpit = [], pr = [], motors = [];
  let camera = [0, 0.03, 0.08];
  if (kind === 'suicide') {
    xFrame(0.105, 0.014, 0.006, 0.016, body, cockpit);
    body.push(box(0.06, 0.012, 0.15, 0, 0.004, 0, CARBON));                 // stack plates
    body.push(box(0.045, 0.034, 0.13, 0, 0.03, -0.01, BAT));                // 6S pack
    body.push(box(0.046, 0.012, 0.06, 0, 0.03, -0.01, BAT_LABEL));
    body.push(box(0.028, 0.028, 0.026, 0, 0.026, 0.07, LENS, -0.35));        // camera, 20° up
    body.push(cyl(0.003, 0.003, 0.08, 5, 0.012, 0.04, -0.075, CARBON, -0.6)); // antenna
    // PG-7 type warhead under the frame, its nose reaching forward
    const wh = [
      tubeZ(0.034, 0.034, -0.09, 0.12, 0, -0.045, 12, OLIVE_D),
      tubeZ(0.034, 0.046, 0.12, 0.17, 0, -0.045, 12, OLIVE),
      tubeZ(0.046, 0.04, 0.17, 0.25, 0, -0.045, 12, OLIVE),
      cone(0.04, 0.1, 12, 0, -0.045, 0.3, OLIVE, Math.PI / 2),
      tubeZ(0.009, 0.009, 0.33, 0.38, 0, -0.045, 8, MOTOR),                 // piezo fuse
      box(0.074, 0.008, 0.012, 0, -0.01, 0.05, ORANGE),                      // straps
      box(0.074, 0.008, 0.012, 0, -0.01, -0.04, ORANGE),
    ];
    body.push(...wh); for (const g of wh) cockpit.push(g.clone());
    props(0.105, 0.089, 0.034, pr, motors);
    camera = [0, 0.028, 0.085];
  } else if (kind === 'bomber') {
    xFrame(0.17, 0.022, 0.01, 0.022, body, cockpit, 0.015);
    body.push(box(0.09, 0.03, 0.2, 0, 0.008, 0, CARBON));
    body.push(box(0.06, 0.05, 0.16, 0, 0.045, -0.01, BAT));
    body.push(box(0.03, 0.03, 0.03, 0, 0.012, 0.12, LENS, -0.26));
    // landing legs
    for (const sx of [-1, 1]) {
      const leg = [box(0.008, 0.12, 0.008, sx * 0.1, -0.06, 0.04, CARBON), box(0.008, 0.12, 0.008, sx * 0.1, -0.06, -0.06, CARBON), box(0.01, 0.008, 0.16, sx * 0.1, -0.12, -0.01, CARBON)];
      body.push(...leg); for (const g of leg) cockpit.push(g.clone());
    }
    // servo release and two grenades
    const rel = [box(0.05, 0.03, 0.05, 0, -0.025, 0.02, GREY_D), sphere(0.03, 0.025, -0.07, 0.02, OLIVE_D), sphere(0.03, -0.025, -0.07, 0.02, OLIVE_D),
      cyl(0.008, 0.008, 0.03, 6, 0.025, -0.035, 0.02, GREY), cyl(0.008, 0.008, 0.03, 6, -0.025, -0.035, 0.02, GREY)];
    body.push(...rel); for (const g of rel) cockpit.push(g.clone());
    props(0.17, 0.127, 0.042, pr, motors);
    camera = [0, 0.012, 0.135];
  } else if (kind === 'recon') {
    body.push(box(0.085, 0.06, 0.2, 0, 0, 0, GREY));
    body.push(box(0.07, 0.02, 0.12, 0, 0.035, -0.02, GREY_D));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      body.push(box(0.012, 0.012, 0.115, sx * 0.079, 0.014, sz * 0.06, GREY_D, 0, Math.atan2(sx, sz), 0));
      body.push(cyl(0.013, 0.013, 0.018, 10, sx * 0.12, 0.022, sz * 0.1, MOTOR));
    }
    // gimbal under the nose: yoke and camera ball
    const gim = [box(0.03, 0.02, 0.02, 0, -0.035, 0.09, GREY_D), sphere(0.024, 0, -0.055, 0.095, GREY_D), cyl(0.012, 0.012, 0.01, 10, 0, -0.055, 0.118, LENS, Math.PI / 2)];
    body.push(...gim);
    props(0.12, 0.065, 0.034, pr, motors, 0.1);
    camera = [0, -0.055, 0.12];
  } else {
    xFrame(0.08, 0.012, 0.005, 0.013, body, cockpit);
    body.push(box(0.04, 0.012, 0.1, 0, 0.004, 0, CARBON));
    body.push(box(0.035, 0.026, 0.08, 0, 0.024, -0.01, BAT));
    body.push(box(0.022, 0.022, 0.02, 0, 0.022, 0.05, LENS, -0.6));
    const ch = [tubeZ(0.022, 0.022, -0.04, 0.09, 0, -0.03, 10, OLIVE_D), cone(0.022, 0.04, 10, 0, -0.03, 0.11, RED, Math.PI / 2)];
    body.push(...ch); for (const g of ch) cockpit.push(g.clone());
    props(0.08, 0.064, 0.03, pr, motors);
    camera = [0, 0.024, 0.06];
  }
  return { motors, body: merge(body, 0, false), props: merge(pr, 0, false), cockpit: cockpit.length ? merge(cockpit, 0, false) : null, camera };
}

/** Drone `i` of DRONE_ITEMS as it is carried on a soldier's back: one welded mesh, its blades stopped. */
export function carriedDrone(i) {
  const kind = ITEMS[DRONE_ITEMS[i]].drone, { body, props: discs, cockpit, motors } = buildDrone(kind);
  const all = merge([body, ...motors.map(({ x, y, z, r }) => box(2 * r, 0.005, 0.014, x, y, z, PROP, 0, Math.sign(x * z) * 0.1))], 0, false);
  const geo = mergeVertices(all);
  all.dispose();
  discs.dispose();
  cockpit?.dispose();
  // (flat against the rack: its belly outwards, its top at z = 0; the suicide drone hangs by its frame, not its warhead)
  geo.rotateX(Math.PI / 2);
  geo.computeBoundingBox();
  return geo.translate(0, 0, -(kind === 'suicide' ? 0.047 : geo.boundingBox.max.z));
}
