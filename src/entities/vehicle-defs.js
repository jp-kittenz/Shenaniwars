/**
 * Vehicle definitions (pure data, no rendering).
 *
 * Authoring convention: every position below is in "ground coordinates":
 * metres, +Z forward, +X to the vehicle's LEFT, Y measured from the ground
 * when the vehicle sits at rest. `normalize()` converts them to body-local
 * coordinates (origin at the collider centre, which rests `ride` metres up).
 *
 * Tracked vehicles use a row of suspension rays per side and skid steering
 * (`maxSteer: 0`); wheeled vehicles steer the wheels flagged `steer`.
 */

/**
 * @typedef {Object} WheelDef
 * @property {number} x @property {number} z
 * @property {boolean} [steer] @property {boolean} [driven]
 * @property {number[]} [pos]  body-local ray origin (filled by normalize)
 */
/**
 * @typedef {Object} MountDef
 * @property {number} seat         seat index that operates this weapon
 * @property {string} weapon       key into WEAPONS
 * @property {number[]} [pos]      yaw pivot (ground coords in the table, body-local after normalize)
 * @property {number[]} [trunnion] pitch pivot relative to the yaw pivot
 * @property {number} [barrel]     muzzle distance ahead of the pitch pivot
 * @property {number[][]} [muzzles] extra per-shot offsets in the pitch frame (cycled)
 * @property {number} [turnRate]   rad/s; 0 = fixed to the airframe/hull
 * @property {number} [pitchMin] @property {number} [pitchMax]
 * @property {number} [yawMin] @property {number} [yawMax]  hull-relative traverse limits
 * @property {number} [parent]     rides on another mount's turret (position follows its yaw)
 * @property {number} [coax]       slaved to another mount's yaw and pitch
 * @property {number[]} [offset]   coax muzzle offset in the parent's pitch frame
 * @property {number} [fallbackSeat] seat that operates this weapon while `seat` is empty
 * @property {boolean} [aa]        anti-aircraft duty: the crew of this mount engages aircraft (ground air defence)
 */
/**
 * @typedef {Object} SeatDef
 * @property {'driver'|'gunner'|'commander'|'passenger'|'rider'} role
 * @property {number[]} pos        seat surface
 * @property {boolean} [exterior]  outside the hull (riders on the deck): visible and exposed to fire
 * @property {number} [face]       rider: facing relative to the hull (rad, +π/2 = out to the left)
 * @property {number} [pose]       rider: 0 legs over the side, 1 knees up, 2 kneeling
 */
/**
 * @typedef {Object} VehicleDef
 * @property {string} type
 * @property {'pampalona'|'torsa'} faction
 * @property {'ground'|'heli'|'jet'} kind
 * @property {string} label
 * @property {import('./weapons.js').ArmorClass} armor
 * @property {'armor'|'transport'|'supply'|'artillery'|'aa'|'heli'|'airlift'|'jet'} role
 * @property {number} mass @property {number} health
 * @property {number[]} half  collider half extents
 * @property {number} ride    collider centre height above the ground at rest
 * @property {WheelDef[]} wheels
 * @property {number} wheelRadius @property {number} suspRest @property {number} suspSag @property {number} suspDamp
 * @property {number} engineForce @property {number} brakeForce @property {number} maxSpeed @property {number} reverseSpeed
 * @property {number} grip @property {number} lateralGrip @property {number} maxSteer @property {number} turnRate
 * @property {number} [rolling]  coasting resistance (1/s)
 * @property {SeatDef[]} seats
 * @property {MountDef[]} mounts
 * @property {number} camDist @property {number} camHeight @property {number} crashDamage
 * @property {boolean} [openSeats] occupants are visible
 * @property {boolean} [static] fixed emplacement (no drive, fixed rigid body)
 * @property {number} [padRadius]  parking footprint radius
 * @property {Object} [flight]     fixed-wing parameters
 * @property {number[][]} seatMounts  mount indices a seat owns (filled by normalize)
 * @property {number[][]} seatMountsFallback  owned mounts plus those that fall back to the seat
 * @property {number[]} fallbackFrom  per seat: the seat whose weapons it takes over when that seat is empty (-1)
 * @property {number} passengers   passenger seat count (filled by normalize)
 * @property {number} riders       exterior rider positions (filled by normalize)
 */

const tracks = (x, zs) => zs.flatMap((z) => [{ x, z, driven: true }, { x: -x, z, driven: true }]);
const axles = (x, zs, steerCount) => zs.flatMap((z, i) => [
  { x, z, steer: i < steerCount, driven: true }, { x: -x, z, steer: i < steerCount, driven: true },
]);
const pax = (rows) => rows.map((pos) => ({ role: /** @type {'passenger'} */ ('passenger'), pos }));
/**
 * Exterior riders on an armoured hull (tank desant): [x, y, z, face, pose]
 * per position, on the deck surface, facing outward over the side or back.
 */
const riders = (rows) => rows.map(([x, y, z, face, pose]) => ({ role: /** @type {'rider'} */ ('rider'), pos: [x, y, z], exterior: true, face, pose }));
const L = Math.PI / 2, R = -Math.PI / 2, B = Math.PI;
/** BM-21: 40 tubes, 4 rows of 10. */
const GRAD_MUZZLES = [[-0.62, -0.12, 0], [-0.48, -0.12, 0], [-0.34, -0.12, 0], [-0.21, -0.12, 0], [-0.07, -0.12, 0], [0.07, -0.12, 0], [0.21, -0.12, 0], [0.35, -0.12, 0], [0.48, -0.12, 0], [0.62, -0.12, 0], [-0.62, 0.08, 0], [-0.48, 0.08, 0], [-0.34, 0.08, 0], [-0.21, 0.08, 0], [-0.07, 0.08, 0], [0.07, 0.08, 0], [0.21, 0.08, 0], [0.35, 0.08, 0], [0.48, 0.08, 0], [0.62, 0.08, 0], [-0.62, 0.28, 0], [-0.48, 0.28, 0], [-0.34, 0.28, 0], [-0.21, 0.28, 0], [-0.07, 0.28, 0], [0.07, 0.28, 0], [0.21, 0.28, 0], [0.35, 0.28, 0], [0.48, 0.28, 0], [0.62, 0.28, 0], [-0.62, 0.48, 0], [-0.48, 0.48, 0], [-0.34, 0.48, 0], [-0.21, 0.48, 0], [-0.07, 0.48, 0], [0.07, 0.48, 0], [0.21, 0.48, 0], [0.35, 0.48, 0], [0.48, 0.48, 0], [0.62, 0.48, 0]];

const GROUND = { suspDamp: 0.6, rolling: 0.7, reverseSpeed: 6, grip: 1.3, lateralGrip: 0.6, turnRate: 0, maxSteer: 0.5, crashDamage: 4 };
const TRACKED = { suspDamp: 0.7, rolling: 0.9, reverseSpeed: 5, grip: 1.7, lateralGrip: 0.8, maxSteer: 0, crashDamage: 2 };
const NO_DRIVE = { wheels: [], wheelRadius: 0, suspRest: 0, suspSag: 0, suspDamp: 0, engineForce: 0, brakeForce: 0, reverseSpeed: 0, grip: 0, lateralGrip: 0, maxSteer: 0 };

/** @type {Record<string, VehicleDef>} */
export const VEHICLE_DEFS = /** @type {any} */ ({
  // ===================================================================== PAMPALONA (placeholders)
  jeep: {
    ...GROUND, type: 'jeep', faction: 'pampalona', kind: 'ground', label: 'SCOUT CAR', armor: 'soft', role: 'transport',
    mass: 1300, health: 420, half: [0.95, 0.42, 2.0], ride: 0.92, openSeats: true,
    wheels: axles(0.95, [1.35, -1.35], 1), wheelRadius: 0.42, suspRest: 0.5, suspSag: 0.2, suspDamp: 0.5,
    engineForce: 11500, brakeForce: 16000, maxSpeed: 25, reverseSpeed: 9, grip: 1.25, lateralGrip: 0.55, maxSteer: 0.6,
    seats: [
      { role: 'driver', pos: [0.45, 1.0, 0.1] }, { role: 'gunner', pos: [0, 1.3, -0.9] },
      { role: 'passenger', pos: [-0.45, 1.0, 0.1] }, { role: 'passenger', pos: [0.45, 1.0, -1.5] },
    ],
    // Pintle MG: Pampalona's only air defence, so its gunner is tasked against aircraft first.
    mounts: [{ seat: 1, weapon: 'mountedMG', aa: true, pos: [0, 2.47, -0.6], barrel: 1.0, turnRate: 3.2, pitchMin: -0.35, pitchMax: 1.1 }],
    camDist: 8.5, camHeight: 3.2, crashDamage: 9,
  },
  tank: {
    ...TRACKED, type: 'tank', faction: 'pampalona', kind: 'ground', label: 'BATTLE TANK', armor: 'heavy', role: 'armor',
    mass: 9500, health: 1700, half: [1.7, 0.62, 3.3], ride: 1.11,
    wheels: tracks(1.45, [-2.5, 0, 2.5]), wheelRadius: 0.5, suspRest: 0.4, suspSag: 0.14,
    engineForce: 42000, brakeForce: 90000, maxSpeed: 10.5, turnRate: 0.85,
    seats: [
      { role: 'driver', pos: [0, 1.5, 1.2] }, { role: 'gunner', pos: [0, 2.3, -0.4] },
      ...riders([[1.3, 1.74, -1.4, L, 0], [1.3, 1.74, -2.4, L, 1], [-1.3, 1.74, -1.6, R, 0], [-1.3, 1.74, -2.6, R, 0], [0.55, 1.74, -3.0, B, 2], [-0.55, 1.74, -3.05, B, 0]]),
    ],
    mounts: [
      { seat: 0, weapon: 'cannon', pos: [0, 2.36, 0.1], barrel: 4.6, turnRate: 0.75, pitchMin: -0.14, pitchMax: 0.42 },
      { seat: 1, weapon: 'mountedMG', parent: 0, pos: [0.55, 3.16, -0.3], barrel: 0.9, turnRate: 3, pitchMin: -0.3, pitchMax: 0.9 },
    ],
    camDist: 12.5, camHeight: 4.6,
  },
  heli: {
    ...NO_DRIVE, type: 'heli', faction: 'pampalona', kind: 'heli', label: 'GUNSHIP', armor: 'heli', role: 'heli',
    mass: 2600, health: 680, half: [0.95, 0.85, 2.9], ride: 0.9, maxSpeed: 42, turnRate: 1.5, padRadius: 6.5,
    seats: [{ role: 'driver', pos: [0, 1.0, 1.4] }, { role: 'gunner', pos: [0, 1.1, 0.2] }],
    mounts: [
      { seat: 0, weapon: 'rockets', pos: [0, 0.5, 1.2], barrel: 1.2, turnRate: 0, muzzles: [[1.55, -0.05, 0], [-1.55, -0.05, 0]] },
      // Chin turret autocannon: the gunner works it; with no gunner aboard the pilot does.
      { seat: 1, fallbackSeat: 0, weapon: 'gsh30', pos: [0, 0.15, 2.3], barrel: 0.9, turnRate: 3.0, pitchMin: -1.1, pitchMax: 0.25 },
    ],
    camDist: 15, camHeight: 4.5, crashDamage: 22,
  },

  // ===================================================================== TORSA
  mbt: {
    ...TRACKED, type: 'mbt', faction: 'torsa', kind: 'ground', label: 'T-90 MBT', armor: 'heavy', role: 'armor',
    mass: 11000, health: 1800, half: [1.65, 0.55, 3.4], ride: 1.1,
    wheels: tracks(1.41, [-2.5, 0, 2.4]), wheelRadius: 0.38, suspRest: 0.42, suspSag: 0.13,
    engineForce: 52000, brakeForce: 100000, maxSpeed: 11, turnRate: 0.8,
    seats: [
      { role: 'driver', pos: [0, 1.3, 2.2] }, { role: 'gunner', pos: [0.45, 1.8, 0] }, { role: 'commander', pos: [-0.45, 2.0, 0] },
      ...riders([[1.25, 1.66, -1.4, L, 0], [1.25, 1.66, -2.4, L, 0], [-1.25, 1.66, -1.6, R, 1], [-1.25, 1.66, -2.6, R, 0], [0.5, 1.66, -3.1, B, 0], [-0.5, 1.66, -3.1, B, 2]]),
    ],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'cannon125', pos: [0, 2.02, 0.25], trunnion: [0, 0, 0.95], barrel: 5.9, turnRate: 0.7, pitchMin: -0.1, pitchMax: 0.3 },
      { seat: 1, fallbackSeat: 0, weapon: 'pkt', coax: 0, offset: [-0.34, 0.02, 0], barrel: 0.6 },
      { seat: 2, weapon: 'kord', parent: 0, pos: [-0.52, 2.66, -0.4], trunnion: [0, 0, 0.12], barrel: 1.05, turnRate: 2.6, pitchMin: -0.2, pitchMax: 0.9 },
    ],
    camDist: 12.5, camHeight: 4.6,
  },
  ht: {
    ...TRACKED, type: 'ht', faction: 'torsa', kind: 'ground', label: 'T-80U HEAVY TANK', armor: 'heavy', role: 'armor',
    mass: 12500, health: 2400, half: [1.7, 0.58, 3.55], ride: 1.12,
    wheels: tracks(1.45, [-2.6, 0, 2.5]), wheelRadius: 0.4, suspRest: 0.42, suspSag: 0.13,
    engineForce: 56000, brakeForce: 110000, maxSpeed: 9.5, turnRate: 0.7,
    seats: [
      { role: 'driver', pos: [0, 1.3, 2.3] }, { role: 'gunner', pos: [0.45, 1.85, 0] }, { role: 'commander', pos: [-0.45, 2.05, 0] },
      ...riders([[1.3, 1.71, -1.5, L, 0], [1.3, 1.71, -2.5, L, 1], [-1.3, 1.71, -1.7, R, 0], [-1.3, 1.71, -2.7, R, 0], [0.55, 1.71, -3.25, B, 2], [-0.55, 1.71, -3.25, B, 0]]),
    ],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'cannon125hv', pos: [0, 2.08, 0.15], trunnion: [0, 0, 1.0], barrel: 6.0, turnRate: 0.6, pitchMin: -0.1, pitchMax: 0.3 },
      { seat: 1, fallbackSeat: 0, weapon: 'pkt', coax: 0, offset: [-0.34, 0.02, 0], barrel: 0.6 },
      { seat: 2, weapon: 'kord', parent: 0, pos: [-0.55, 2.78, -0.45], trunnion: [0, 0, 0.12], barrel: 1.05, turnRate: 2.4, pitchMin: -0.2, pitchMax: 0.9 },
    ],
    camDist: 13, camHeight: 4.8,
  },
  lt: {
    ...TRACKED, type: 'lt', faction: 'torsa', kind: 'ground', label: 'SPRUT-SD LIGHT TANK', armor: 'light', role: 'armor',
    mass: 7000, health: 1100, half: [1.55, 0.65, 3.5], ride: 1.1,
    wheels: tracks(1.3, [-2.6, 0, 2.6]), wheelRadius: 0.32, suspRest: 0.42, suspSag: 0.13,
    engineForce: 36000, brakeForce: 70000, maxSpeed: 15, turnRate: 0.95,
    seats: [
      { role: 'driver', pos: [0, 1.4, 2.4] }, { role: 'gunner', pos: [0.4, 1.9, -0.2] },
      ...riders([[1.2, 1.76, -1.7, L, 0], [1.2, 1.76, -2.7, L, 0], [-1.2, 1.76, -1.9, R, 1], [-0.5, 1.76, -3.25, B, 2]]),
    ],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'cannon125', pos: [0, 2.08, -0.2], trunnion: [0, 0, 0.85], barrel: 6.1, turnRate: 0.8, pitchMin: -0.09, pitchMax: 0.3 },
      { seat: 1, fallbackSeat: 0, weapon: 'pkt', coax: 0, offset: [-0.32, 0.03, 0], barrel: 0.6 },
    ],
    camDist: 12.5, camHeight: 4.4,
  },
  apc: {
    ...GROUND, type: 'apc', faction: 'torsa', kind: 'ground', label: 'BTR-90 APC', armor: 'light', role: 'armor', amphibious: true,
    mass: 7000, health: 900, half: [1.45, 0.8, 3.75], ride: 1.35,
    wheels: axles(1.3, [2.45, 0.95, -0.95, -2.45], 2), wheelRadius: 0.6, suspRest: 0.5, suspSag: 0.18,
    engineForce: 30000, brakeForce: 60000, maxSpeed: 19, reverseSpeed: 7, grip: 1.3, lateralGrip: 0.6, maxSteer: 0.5,
    seats: [
      { role: 'driver', pos: [0.55, 1.6, 2.6] }, { role: 'gunner', pos: [-0.3, 1.9, 0.9] },
      ...pax([[0.5, 1.5, 0.2], [-0.5, 1.5, 0.2], [0.5, 1.5, -1.0], [-0.5, 1.5, -1.0], [0.5, 1.5, -2.2], [-0.5, 1.5, -2.2]]),
      ...riders([[1.05, 2.15, -1.2, L, 0], [-1.05, 2.15, -1.6, R, 0], [1.0, 2.15, -2.6, L, 1], [-0.6, 2.15, -3.2, B, 2]]),
    ],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'ac30', pos: [0, 2.55, 0.55], trunnion: [0, 0.05, 0.45], barrel: 3.0, turnRate: 1.6, pitchMin: -0.1, pitchMax: 1.0 },
      { seat: 1, fallbackSeat: 0, weapon: 'atgm', coax: 0, offset: [0, 0.48, -0.25], barrel: 1.0 },
      { seat: 1, fallbackSeat: 0, weapon: 'pkt', coax: 0, offset: [-0.26, -0.02, 0], barrel: 0.5 },
    ],
    camDist: 12, camHeight: 4.6, crashDamage: 3,
  },
  ifv: {
    ...TRACKED, type: 'ifv', faction: 'torsa', kind: 'ground', label: 'BMP-2 AMPH-IFV', armor: 'light', role: 'armor', amphibious: true,
    mass: 7500, health: 1000, half: [1.5, 0.6, 3.35], ride: 1.05,
    wheels: tracks(1.27, [-2.3, 0, 2.3]), wheelRadius: 0.39, suspRest: 0.42, suspSag: 0.13,
    engineForce: 36000, brakeForce: 70000, maxSpeed: 14, turnRate: 0.9,
    seats: [
      { role: 'driver', pos: [0.55, 1.2, 2.3] }, { role: 'gunner', pos: [-0.3, 1.6, 0.1] },
      ...pax([[0.45, 1.2, -0.9], [-0.45, 1.2, -0.9], [0.45, 1.2, -1.8], [-0.45, 1.2, -1.8], [0.45, 1.2, -2.6], [-0.45, 1.2, -2.6]]),
      ...riders([[1.2, 1.66, -1.3, L, 0], [-1.2, 1.66, -1.5, R, 1], [1.2, 1.66, -2.4, L, 0], [-0.5, 1.66, -3.0, B, 2]]),
    ],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'ac30', pos: [0, 2.1, -0.25], trunnion: [0, 0.05, 0.5], barrel: 3.0, turnRate: 1.5, pitchMin: -0.1, pitchMax: 1.0 },
      { seat: 1, fallbackSeat: 0, weapon: 'atgm', coax: 0, offset: [0, 0.48, -0.3], barrel: 1.0 },
      { seat: 1, fallbackSeat: 0, weapon: 'pkt', coax: 0, offset: [-0.24, -0.02, 0], barrel: 0.5 },
    ],
    camDist: 12, camHeight: 4.4,
  },
  truck: {
    ...GROUND, type: 'truck', faction: 'torsa', kind: 'ground', label: 'KAMAZ TRANSPORT', armor: 'soft', role: 'transport',
    mass: 6500, health: 450, half: [1.25, 0.85, 3.9], ride: 1.6,
    wheels: axles(1.0, [2.75, -1.45, -2.85], 1), wheelRadius: 0.6, suspRest: 0.5, suspSag: 0.16,
    engineForce: 24000, brakeForce: 50000, maxSpeed: 20, reverseSpeed: 7, grip: 1.2, lateralGrip: 0.55, maxSteer: 0.55,
    seats: [
      { role: 'driver', pos: [0.55, 1.95, 2.9] }, { role: 'passenger', pos: [-0.55, 1.95, 2.9] },
      ...pax([[0.6, 1.75, -0.4], [-0.6, 1.75, -0.4], [0.6, 1.75, -1.6], [-0.6, 1.75, -1.6], [0.6, 1.75, -2.8], [-0.6, 1.75, -2.8]]),
    ],
    mounts: [], camDist: 13, camHeight: 4.6, crashDamage: 5,
  },
  supply: {
    ...GROUND, type: 'supply', faction: 'torsa', kind: 'ground', label: 'CST KAMAZ-63501', armor: 'soft', role: 'supply', supplyUses: 20,
    mass: 9500, health: 620, half: [1.25, 0.85, 4.8], ride: 1.65,
    wheels: axles(1.0, [3.39, 1.45, -1.9, -3.22], 2), wheelRadius: 0.62, suspRest: 0.5, suspSag: 0.16,
    engineForce: 30000, brakeForce: 62000, maxSpeed: 20, reverseSpeed: 7, grip: 1.25, lateralGrip: 0.56, maxSteer: 0.45,
    seats: [{ role: 'driver', pos: [0.55, 2.15, 4.0] }, { role: 'gunner', pos: [-0.5, 2.45, 3.5] }, { role: 'passenger', pos: [-0.55, 2.15, 4.15] },
      // Rear cargo bed: the supplier at the tailgate, troop benches along the sides.
      { role: 'supplier', pos: [0, 2.05, -3.9], face: Math.PI }, ...pax([[0.85, 2.05, -0.4], [-0.85, 2.05, -0.4], [0.85, 2.05, -1.5], [-0.85, 2.05, -1.5]])],
    mounts: [{ seat: 1, fallbackSeat: 0, weapon: 'kord', pos: [-0.5, 3.45, 3.5], trunnion: [0, 0.15, 0.05], barrel: 1.45, turnRate: 2.0, pitchMin: -0.25, pitchMax: 1.0 }],
    camDist: 15, camHeight: 5, crashDamage: 5,
  },
  mlrs: {
    ...GROUND, type: 'mlrs', faction: 'torsa', kind: 'ground', label: 'URAGAN-1M MLRS', armor: 'soft', role: 'artillery',
    mass: 9500, health: 700, half: [1.45, 0.9, 6.2], ride: 1.75,
    wheels: axles(1.1, [4.3, 2.75, -2.0, -3.6], 2), wheelRadius: 0.68, suspRest: 0.55, suspSag: 0.18,
    engineForce: 32000, brakeForce: 70000, maxSpeed: 17, reverseSpeed: 6, grip: 1.2, lateralGrip: 0.55, maxSteer: 0.45,
    seats: [{ role: 'driver', pos: [0.6, 2.3, 5.2] }, { role: 'gunner', pos: [-0.6, 2.3, 5.2] }],
    mounts: [{
      seat: 1, fallbackSeat: 0, weapon: 'mlrs', pos: [0, 2.75, -5.3], trunnion: [0, 0, 0], barrel: 7.5, turnRate: 0.4,
      yawMin: -0.8, yawMax: 0.8, pitchMin: 0.2, pitchMax: 1.0,
      muzzles: [0.95, 0.4, -0.4, -0.95].flatMap((x) => [0.28, 0.72].map((y) => [x, y, 0])).concat([[0.95, 1.05, 0], [0.4, 1.05, 0], [-0.4, 1.05, 0], [-0.95, 1.05, 0]]),
    }],
    camDist: 18, camHeight: 6.5, crashDamage: 4,
  },
  howitzer: {
    ...TRACKED, type: 'howitzer', faction: 'torsa', kind: 'ground', label: 'MSTA-S HOWITZER', armor: 'light', role: 'artillery',
    mass: 10500, health: 1300, half: [1.65, 0.6, 3.4], ride: 1.1,
    wheels: tracks(1.38, [-2.5, 0, 2.5]), wheelRadius: 0.38, suspRest: 0.42, suspSag: 0.13,
    engineForce: 46000, brakeForce: 100000, maxSpeed: 10, turnRate: 0.7,
    seats: [{ role: 'driver', pos: [0, 1.3, 2.3] }, { role: 'gunner', pos: [0.6, 2.2, -0.6] }, { role: 'commander', pos: [-0.7, 2.6, -1.2] }],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'howitzer', pos: [0, 2.35, -0.55], trunnion: [0, 0.1, 1.75], barrel: 6.7, turnRate: 0.35, pitchMin: -0.05, pitchMax: 1.1 },
      { seat: 2, weapon: 'kord', parent: 0, pos: [-0.8, 3.62, -1.3], trunnion: [0, 0, 0.12], barrel: 1.05, turnRate: 2.4, pitchMin: -0.25, pitchMax: 0.9 },
    ],
    camDist: 14, camHeight: 5.2,
  },
  sam: {
    ...GROUND, type: 'sam', faction: 'torsa', kind: 'ground', label: 'PANTSIR-S1 SAM', armor: 'soft', role: 'aa',
    mass: 8500, health: 800, half: [1.25, 0.9, 4.75], ride: 1.65,
    wheels: axles(1.05, [3.15, 1.75, -1.6, -3.0], 2), wheelRadius: 0.6, suspRest: 0.5, suspSag: 0.16,
    engineForce: 30000, brakeForce: 60000, maxSpeed: 18, reverseSpeed: 7, grip: 1.2, lateralGrip: 0.55, maxSteer: 0.45,
    seats: [{ role: 'driver', pos: [0.55, 1.95, 3.7] }, { role: 'gunner', pos: [-0.55, 1.95, 3.7] }],
    mounts: [
      {
        seat: 1, fallbackSeat: 0, weapon: 'aa30', pos: [0, 3.2, -2.0], trunnion: [0, 0.45, 0.2], barrel: 1.7, turnRate: 1.6, pitchMin: -0.087, pitchMax: 1.484,
        muzzles: [[1.3, -0.22, 0], [-1.3, -0.22, 0], [1.3, 0.02, 0], [-1.3, 0.02, 0]],
      },
      { seat: 1, fallbackSeat: 0, weapon: 'sam', coax: 0, offset: [0, 0, 0], barrel: 1.6, muzzles: [0.78, -0.78, 1.02, -1.02].flatMap((x) => [0.36, 0.63, 0.9].map((y) => [x, y, 0])) },
    ],
    camDist: 14, camHeight: 5.5, crashDamage: 5,
  },
  spaag: {
    ...TRACKED, type: 'spaag', faction: 'torsa', kind: 'ground', label: 'SHILKA SPAAG', armor: 'light', role: 'aa',
    mass: 7000, health: 800, half: [1.5, 0.56, 3.25], ride: 0.98,
    wheels: tracks(1.22, [-2.3, 0, 2.3]), wheelRadius: 0.33, suspRest: 0.4, suspSag: 0.13,
    engineForce: 33000, brakeForce: 70000, maxSpeed: 13, turnRate: 0.9,
    seats: [{ role: 'driver', pos: [0.5, 1.2, 2.3] }, { role: 'gunner', pos: [-0.4, 1.8, 0] }],
    mounts: [{
      seat: 1, fallbackSeat: 0, weapon: 'aa23', pos: [0, 1.98, 0.3], trunnion: [0, 0.18, 1.0], barrel: 2.1, turnRate: 1.8, pitchMin: -0.087, pitchMax: 1.484,
      muzzles: [[0.3, 0.2, 0], [-0.3, 0.2, 0], [0.3, -0.04, 0], [-0.3, -0.04, 0]],
    }],
    camDist: 12, camHeight: 4.4,
  },
  attackheli: {
    ...NO_DRIVE, type: 'attackheli', faction: 'torsa', kind: 'heli', label: 'KA-52 ATTACK HELO', armor: 'heli', role: 'heli',
    mass: 3000, health: 760, half: [0.95, 1.48, 4.4], ride: 1.5, maxSpeed: 44, turnRate: 1.4, padRadius: 7.5,
    seats: [{ role: 'driver', pos: [0.35, 1.7, 2.7] }, { role: 'gunner', pos: [-0.35, 1.7, 2.7] }],
    mounts: [
      { seat: 0, weapon: 'rockets80', pos: [0, 1.05, 0.45], barrel: 1.3, turnRate: 0, muzzles: [[2.35, -0.05, 0], [-2.35, -0.05, 0]] },
      { seat: 0, weapon: 'vikhr', pos: [0, 1.2, 0.5], barrel: 1.6, turnRate: 0, muzzles: [[3.05, 0, 0], [-3.05, 0, 0]] },
      // 30 mm on an independent gimbal: a ±80° yaw / −70°…+12° pitch cone at a realistic slew rate.
      // Side-mounted 30 mm cannon: the co-pilot / operator works it; flying alone, the pilot does.
      { seat: 1, fallbackSeat: 0, weapon: 'gsh30', pos: [-0.88, 0.95, 0.9], trunnion: [0, 0, 0.2], barrel: 2.2, turnRate: 1.6, yawMin: -1.4, yawMax: 1.4, pitchMin: -1.22, pitchMax: 0.2 },
    ],
    camDist: 17, camHeight: 5, crashDamage: 22,
  },
  transportheli: {
    ...NO_DRIVE, type: 'transportheli', faction: 'torsa', kind: 'heli', label: 'MI-8 TRANSPORT HELO', armor: 'heli', role: 'airlift',
    mass: 5200, health: 950, half: [1.2, 1.78, 4.7], ride: 1.8, maxSpeed: 40, turnRate: 1.0, padRadius: 9,
    seats: [
      { role: 'driver', pos: [0.4, 2.1, 4.4] }, { role: 'gunner', pos: [0.85, 1.5, 3.1] }, { role: 'gunner', pos: [-0.85, 1.5, -2.2] },
      ...pax([[0.6, 1.4, 1.6], [-0.6, 1.4, 1.6], [0.6, 1.4, 0.4], [-0.6, 1.4, 0.4], [0.6, 1.4, -0.8], [-0.6, 1.4, -0.8]]),
    ],
    mounts: [
      { seat: 0, weapon: 'rockets80', pos: [0, 1.0, 0.6], barrel: 1.2, turnRate: 0, muzzles: [[2.05, 0, 0], [-2.05, 0, 0]] },
      { seat: 1, weapon: 'pkt', pos: [1.2, 1.95, 3.1], trunnion: [0, 0, 0.1], barrel: 0.9, turnRate: 2.5, yawMin: 0.35, yawMax: 2.6, pitchMin: -0.9, pitchMax: 0.3 },
      { seat: 2, weapon: 'pkt', pos: [-1.2, 1.95, -2.2], trunnion: [0, 0, 0.1], barrel: 0.9, turnRate: 2.5, yawMin: -2.6, yawMax: -0.35, pitchMin: -0.9, pitchMax: 0.3 },
    ],
    camDist: 20, camHeight: 6, crashDamage: 22,
  },
  strikejet: {
    ...NO_DRIVE, type: 'strikejet', faction: 'torsa', kind: 'jet', label: 'SU-25 STRIKE JET', armor: 'jet', role: 'jet',
    mass: 9000, health: 700, half: [1.6, 0.75, 5.4], ride: 1.55, maxSpeed: 95, turnRate: 0.35, padRadius: 7,
    wheels: [{ x: 0, z: 3.1, steer: true }, { x: 1.7, z: -0.6 }, { x: -1.7, z: -0.6 }],
    wheelRadius: 0.35, suspRest: 0.35, suspSag: 0.1, suspDamp: 0.6, brakeForce: 30000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.35, rolling: 0.03,
    flight: { stall: 36, thrust: 7.2, pitchRate: 1.25, rollRate: 2.4, yawRate: 0.35 },
    seats: [{ role: 'driver', pos: [0, 1.75, 3.4] }],
    mounts: [
      { seat: 0, weapon: 'gsh30', pos: [0.32, 1.25, 4.4], barrel: 0.8, turnRate: 0 },
      { seat: 0, weapon: 'rockets80', pos: [0, 1.15, 0.6], barrel: 1.3, turnRate: 0, muzzles: [[2.7, -0.3, 0], [-2.7, -0.3, 0], [3.5, -0.25, 0], [-3.5, -0.25, 0]] },
      { seat: 0, weapon: 'bomb500', pos: [0, 0.95, 0], barrel: 0, turnRate: 0, muzzles: [[1.7, -0.4, 0], [-1.7, -0.4, 0], [2.2, -0.35, 0], [-2.2, -0.35, 0]] },
      { seat: 0, weapon: 'arm', pos: [0, 0.95, 0], barrel: 0.4, turnRate: 0, muzzles: [[1.2, -0.45, 0.4], [-1.2, -0.45, 0.4]] },
    ],
    camDist: 17, camHeight: 4.2, crashDamage: 30,
  },
  fighter: {
    ...NO_DRIVE, type: 'fighter', faction: 'torsa', kind: 'jet', label: 'SU-30 FIGHTER', armor: 'jet', role: 'jet',
    mass: 11000, health: 620, half: [1.9, 0.75, 7.0], ride: 1.75, maxSpeed: 115, turnRate: 0.45, padRadius: 8,
    wheels: [{ x: 0, z: 4.6, steer: true }, { x: 2.0, z: -0.8 }, { x: -2.0, z: -0.8 }],
    wheelRadius: 0.38, suspRest: 0.4, suspSag: 0.1, suspDamp: 0.6, brakeForce: 36000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.3, rolling: 0.03,
    flight: { stall: 40, thrust: 9.3, pitchRate: 1.6, rollRate: 3.2, yawRate: 0.45 },
    seats: [{ role: 'driver', pos: [0, 2.2, 5.1] }],
    mounts: [
      { seat: 0, weapon: 'gsh30', pos: [0.85, 1.95, 3.6], barrel: 0.6, turnRate: 0 },
      { seat: 0, weapon: 'aam', pos: [0, 1.95, 0], barrel: 1.4, turnRate: 0, muzzles: [[5.3, 0.15, -1.6], [-5.3, 0.15, -1.6], [3.4, -0.2, -1.0], [-3.4, -0.2, -1.0]] },
      { seat: 0, weapon: 'rockets80', pos: [0, 1.85, 0], barrel: 1.2, turnRate: 0, muzzles: [[4.35, -0.25, -1.4], [-4.35, -0.25, -1.4]] },
    ],
    camDist: 20, camHeight: 4.8, crashDamage: 30,
  },

  // ===================================================================== TORSA EXPANSION (Milestone 1)
  // Hand-built from the reference blueprints (src/entities/models/torsa-expansion.js), Torsa only.
  ifv2: {
    ...TRACKED, type: 'ifv2', faction: 'torsa', kind: 'ground', label: 'KURGANETS-25 IFV', armor: 'light', role: 'armor',
    mass: 9000, health: 1300, half: [1.5, 0.85, 3.55], ride: 1.35,
    wheels: tracks(1.32, [-2.7, 0, 2.6]), wheelRadius: 0.36, suspRest: 0.44, suspSag: 0.13,
    engineForce: 48000, brakeForce: 85000, maxSpeed: 17, turnRate: 0.95,
    seats: [
      { role: 'driver', pos: [0.55, 1.55, 2.3] }, { role: 'gunner', pos: [-0.3, 1.75, -0.4] }, { role: 'commander', pos: [0.4, 1.75, -0.9] },
      ...pax([[0.55, 1.3, -1.6], [-0.55, 1.3, -1.6], [0.55, 1.3, -2.35], [-0.55, 1.3, -2.35], [0.55, 1.3, -3.05], [-0.55, 1.3, -3.05], [0, 1.3, -1.95]]),
      ...riders([[1.25, 2.25, 0.9, L, 0], [-1.25, 2.25, 0.5, R, 1]]),
    ],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'ac30', pos: [0, 2.22, -0.6], trunnion: [0, 0.32, 1.0], barrel: 3.0, turnRate: 1.6, pitchMin: -0.12, pitchMax: 1.0 },
      { seat: 1, fallbackSeat: 0, weapon: 'atgm', coax: 0, offset: [1.2, 0.03, -1.4], barrel: 0.7 },
      { seat: 1, fallbackSeat: 0, weapon: 'pkt', coax: 0, offset: [-0.24, -0.04, 0], barrel: 0.7 },
    ],
    camDist: 13, camHeight: 4.8,
  },
  atcst: {
    ...GROUND, type: 'atcst', faction: 'torsa', kind: 'ground', label: 'AT-CST KAMAZ-44108', armor: 'soft', role: 'supply', supplyUses: 20,
    mass: 7000, health: 560, half: [1.25, 0.85, 3.6], ride: 1.6,
    wheels: axles(1.0, [2.55, -1.75], 1), wheelRadius: 0.6, suspRest: 0.5, suspSag: 0.16,
    engineForce: 24000, brakeForce: 50000, maxSpeed: 21, reverseSpeed: 7, grip: 1.25, lateralGrip: 0.58, maxSteer: 0.55,
    seats: [{ role: 'driver', pos: [0.55, 2.05, 2.9] }, { role: 'gunner', pos: [-0.55, 2.05, 2.9] },
      { role: 'supplier', pos: [0, 1.95, -1.3], face: Math.PI }, ...pax([[0.85, 1.95, 0.6], [-0.85, 1.95, 0.6]])],
    mounts: [{ seat: 1, fallbackSeat: 0, weapon: 'atgm', pos: [0, 2.05, -2.75], trunnion: [0, 0.25, 0.05], barrel: 1.25, turnRate: 1.2, pitchMin: -0.15, pitchMax: 0.5,
      muzzles: [[0.42, 0.12, 0], [-0.42, 0.12, 0], [0.42, -0.12, 0], [-0.42, -0.12, 0]] }],
    camDist: 13, camHeight: 4.6, crashDamage: 5,
  },
  ost: {
    ...GROUND, type: 'ost', faction: 'torsa', kind: 'ground', label: 'OST ARMOURED SUPPLY', armor: 'light', role: 'supply', supplyUses: 40, protectedCargo: true,
    mass: 12000, health: 1700, half: [1.3, 0.95, 4.25], ride: 1.75,
    wheels: axles(1.0, [2.48, -1.21, -2.53], 1), wheelRadius: 0.65, suspRest: 0.55, suspSag: 0.17,
    engineForce: 34000, brakeForce: 70000, maxSpeed: 19, reverseSpeed: 7, grip: 1.25, lateralGrip: 0.58, maxSteer: 0.5,
    seats: [{ role: 'driver', pos: [0.55, 2.3, 3.1] }, { role: 'passenger', pos: [-0.55, 2.3, 3.1] },
      { role: 'supplier', pos: [0, 2.0, -3.4], face: Math.PI }, ...pax([[0.8, 2.0, -0.6], [-0.8, 2.0, -0.6], [0.8, 2.0, -1.8], [-0.8, 2.0, -1.8]])],
    mounts: [], camDist: 14, camHeight: 5, crashDamage: 3,
  },
  uaz: {
    ...GROUND, type: 'uaz', faction: 'torsa', kind: 'ground', label: 'UAZ-469 JEEP', armor: 'soft', role: 'transport',
    mass: 1650, health: 380, half: [0.82, 0.42, 1.95], ride: 0.92,
    wheels: axles(0.72, [1.19, -1.19], 1), wheelRadius: 0.37, suspRest: 0.38, suspSag: 0.12,
    engineForce: 9000, brakeForce: 16000, maxSpeed: 24, reverseSpeed: 8, grip: 1.3, lateralGrip: 0.62, maxSteer: 0.6,
    seats: [{ role: 'driver', pos: [0.38, 1.0, 0.35] }, { role: 'passenger', pos: [-0.38, 1.0, 0.35] }, ...pax([[0.38, 1.0, -0.75], [-0.38, 1.0, -0.75]])],
    mounts: [], camDist: 9, camHeight: 3.6, crashDamage: 5,
  },
  tigr: {
    ...GROUND, type: 'tigr', faction: 'torsa', kind: 'ground', label: 'TIGR-M QRF', armor: 'light', role: 'armor',
    mass: 7200, health: 720, half: [1.15, 0.7, 2.8], ride: 1.25,
    wheels: axles(0.95, [1.85, -1.45], 1), wheelRadius: 0.53, suspRest: 0.48, suspSag: 0.15,
    engineForce: 24000, brakeForce: 50000, maxSpeed: 23, reverseSpeed: 8, grip: 1.3, lateralGrip: 0.6, maxSteer: 0.55,
    seats: [
      { role: 'driver', pos: [0.5, 1.3, 0.3] }, { role: 'gunner', pos: [0, 1.35, -0.25] },
      { role: 'passenger', pos: [-0.5, 1.3, 0.3] }, ...pax([[0.5, 1.3, -0.95], [-0.5, 1.3, -0.95]]),
    ],
    mounts: [{ seat: 1, fallbackSeat: 0, weapon: 'kord', pos: [0, 2.62, -0.25], trunnion: [0, 0.12, 0.1], barrel: 1.45, turnRate: 2.2, pitchMin: -0.3, pitchMax: 1.0 }],
    camDist: 11, camHeight: 4.2, crashDamage: 3,
  },
  /**
   * ZSA-T Linza (Milestone 4): armoured 4×4 MRAP ambulance. Driver (VeOp, M.) and attendant (Med.) up front, four
   * litters in the medical module behind, loaded through the rear door. No armament. Anyone carried inside stops
   * bleeding (stabilisation aura, src/systems/field-ops.js).
   */
  linza: {
    ...GROUND, type: 'linza', faction: 'torsa', kind: 'ground', label: 'ZSA-T LINZA AMBULANCE', armor: 'light', role: 'medical', medical: true,
    rearAccess: true, litters: 4,
    mass: 12500, health: 820, half: [1.25, 0.95, 3.15], ride: 1.35,
    wheels: axles(1.05, [1.95, -1.65], 1), wheelRadius: 0.6, suspRest: 0.5, suspSag: 0.16,
    engineForce: 30000, brakeForce: 62000, maxSpeed: 18, reverseSpeed: 7, grip: 1.3, lateralGrip: 0.6, maxSteer: 0.52,
    seats: [
      { role: 'driver', pos: [0.55, 1.45, 1.15], front: true }, { role: 'commander', pos: [-0.55, 1.45, 1.15], front: true },
      ...pax([[0.62, 1.15, -0.6], [-0.62, 1.15, -0.6], [0.62, 1.75, -1.9], [-0.62, 1.75, -1.9]]),
    ],
    mounts: [],
    camDist: 12, camHeight: 4.6, crashDamage: 3,
  },
  brdm: {
    ...GROUND, type: 'brdm', faction: 'torsa', kind: 'ground', label: 'BRDM-2 RECON', armor: 'light', role: 'armor', observer: true, amphibious: true,
    mass: 7000, health: 760, half: [1.1, 0.62, 2.85], ride: 1.2,
    wheels: axles(0.95, [1.4, -1.7], 1), wheelRadius: 0.55, suspRest: 0.48, suspSag: 0.15,
    engineForce: 22000, brakeForce: 48000, maxSpeed: 22, reverseSpeed: 8, grip: 1.3, lateralGrip: 0.6, maxSteer: 0.5,
    seats: [{ role: 'driver', pos: [0.42, 1.35, 1.3] }, { role: 'gunner', pos: [0, 1.5, -0.05] }, { role: 'commander', pos: [-0.42, 1.35, 1.3] }, ...pax([[0.4, 1.3, -1.2]])],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'kord', pos: [0, 1.95, -0.05], trunnion: [0, 0.25, 0.25], barrel: 1.42, turnRate: 1.8, pitchMin: -0.1, pitchMax: 0.9 },
      { seat: 1, fallbackSeat: 0, weapon: 'pkt', coax: 0, offset: [0.2, -0.02, 0], barrel: 0.75 },
    ],
    camDist: 11, camHeight: 4.2, crashDamage: 3,
  },
  cev: {
    ...TRACKED, type: 'cev', faction: 'torsa', kind: 'ground', label: 'IMR-2 ENGINEER', armor: 'heavy', role: 'armor', engineer: true,
    mass: 12000, health: 1700, half: [1.6, 0.6, 3.3], ride: 1.1,
    wheels: tracks(1.32, [-2.45, 0, 2.35]), wheelRadius: 0.42, suspRest: 0.46, suspSag: 0.13,
    engineForce: 50000, brakeForce: 100000, maxSpeed: 11, turnRate: 0.7,
    seats: [{ role: 'driver', pos: [0.75, 1.9, 0.6] }, { role: 'gunner', pos: [0.75, 1.95, 0.0] }, { role: 'passenger', pos: [-0.6, 1.75, -1.3] }],
    mounts: [{ seat: 1, fallbackSeat: 0, weapon: 'kord', pos: [0.75, 2.85, 0.4], trunnion: [0, 0.1, 0.05], barrel: 1.45, turnRate: 2.0, pitchMin: -0.2, pitchMax: 1.0 }],
    camDist: 14, camHeight: 5,
  },
  grad: {
    ...GROUND, type: 'grad', faction: 'torsa', kind: 'ground', label: 'BM-21 GRAD MLRS', armor: 'soft', role: 'artillery',
    mass: 8000, health: 600, half: [1.25, 0.85, 3.65], ride: 1.6,
    wheels: axles(1.0, [2.41, -1.12, -2.52], 1), wheelRadius: 0.58, suspRest: 0.5, suspSag: 0.16,
    engineForce: 26000, brakeForce: 55000, maxSpeed: 19, reverseSpeed: 7, grip: 1.2, lateralGrip: 0.55, maxSteer: 0.5,
    seats: [{ role: 'driver', pos: [0.5, 2.0, 1.55] }, { role: 'gunner', pos: [-0.5, 2.0, 1.55] }, { role: 'commander', pos: [0, 2.0, 1.15] }],
    mounts: [{
      seat: 1, fallbackSeat: 0, weapon: 'grad', pos: [0, 1.95, -2.4], trunnion: [0, 0.3, -0.75], barrel: 3.0, turnRate: 0.5,
      yawMin: -1.6, yawMax: 1.6, pitchMin: 0.15, pitchMax: 0.95, muzzles: GRAD_MUZZLES,
    }],
    camDist: 14, camHeight: 5.4, crashDamage: 4,
  },
  smerch: {
    ...GROUND, type: 'smerch', faction: 'torsa', kind: 'ground', label: 'BM-30 SMERCH MLRS', armor: 'soft', role: 'artillery',
    mass: 13000, health: 850, half: [1.45, 0.95, 6.0], ride: 1.85,
    wheels: axles(1.3, [4.15, 1.95, -1.35, -3.55], 2), wheelRadius: 0.69, suspRest: 0.55, suspSag: 0.18,
    engineForce: 38000, brakeForce: 80000, maxSpeed: 16, reverseSpeed: 6, grip: 1.2, lateralGrip: 0.55, maxSteer: 0.42,
    seats: [{ role: 'driver', pos: [1.0, 2.2, 4.8] }, { role: 'gunner', pos: [-1.0, 2.2, 4.8] }, { role: 'commander', pos: [1.0, 2.2, 3.9] }, { role: 'passenger', pos: [-1.0, 2.2, 3.9] }],
    mounts: [{
      seat: 1, fallbackSeat: 0, weapon: 'smerch', pos: [0, 2.05, -5.9], trunnion: [0, 0, 0], barrel: 8.6, turnRate: 0.35,
      yawMin: -0.55, yawMax: 0.55, pitchMin: 0.12, pitchMax: 0.95,
      muzzles: [-0.9, -0.3, 0.3, 0.9].flatMap((x) => [0.35, 0.85, 1.3].map((y) => [x, y, 0])),
    }],
    camDist: 19, camHeight: 6.8, crashDamage: 4,
  },
  radar: {
    ...GROUND, type: 'radar', faction: 'torsa', kind: 'ground', label: '96L6E RADAR', armor: 'soft', role: 'aa', radarRange: 2400,
    mass: 11000, health: 650, half: [1.3, 0.85, 5.2], ride: 1.6,
    wheels: axles(1.05, [3.0, 1.5, -1.6, -3.1], 2), wheelRadius: 0.6, suspRest: 0.5, suspSag: 0.16,
    engineForce: 30000, brakeForce: 65000, maxSpeed: 17, reverseSpeed: 6, grip: 1.2, lateralGrip: 0.55, maxSteer: 0.45,
    seats: [{ role: 'driver', pos: [0.55, 2.1, 4.4] }, { role: 'gunner', pos: [-0.55, 2.1, 4.4] }],
    mounts: [], camDist: 17, camHeight: 7, crashDamage: 4,
  },
  tel: {
    ...GROUND, type: 'tel', faction: 'torsa', kind: 'ground', label: 'ISKANDER-M TEL', armor: 'soft', role: 'artillery', magazineMount: 0, strategic: true,
    mass: 16000, health: 950, half: [1.5, 0.95, 6.5], ride: 1.85,
    wheels: axles(1.25, [4.4, 2.6, -1.8, -3.6], 2), wheelRadius: 0.7, suspRest: 0.55, suspSag: 0.18,
    engineForce: 42000, brakeForce: 90000, maxSpeed: 15, reverseSpeed: 6, grip: 1.2, lateralGrip: 0.55, maxSteer: 0.42,
    seats: [{ role: 'driver', pos: [0.6, 2.35, 5.5] }, { role: 'gunner', pos: [-0.6, 2.35, 5.5] }, { role: 'commander', pos: [0, 2.35, 4.9] }],
    mounts: [{ seat: 1, fallbackSeat: 0, weapon: 'tbm', pos: [0, 2.55, -6.2], trunnion: [0, 0, 0], barrel: 6.6, turnRate: 0.25, pitchMin: 0.3, pitchMax: 1.4, muzzles: [[0.62, 0.15, 0], [-0.62, 0.15, 0]] }],
    camDist: 19, camHeight: 7, crashDamage: 4,
  },
  gunship: {
    ...NO_DRIVE, type: 'gunship', faction: 'torsa', kind: 'heli', label: 'MI-17 GUNSHIP', armor: 'heli', role: 'heli',
    mass: 6000, health: 1300, half: [1.4, 1.35, 8.0], ride: 1.36, maxSpeed: 44, turnRate: 1.05, padRadius: 12,
    seats: [
      { role: 'driver', pos: [0.5, 2.2, 8.2] }, { role: 'gunner', pos: [-0.5, 2.2, 8.2] }, { role: 'gunner', pos: [1.25, 1.7, 4.6] },
      ...pax([5.4, 4.4, 3.4, 2.4, 1.4].flatMap((z) => [[0.75, 1.4, z], [-0.75, 1.4, z]])),
    ],
    mounts: [
      { seat: 0, weapon: 'rockets80', pos: [0, 1.25, 1.4], barrel: 1.0, turnRate: 0, muzzles: [[2.35, 0, 0], [-2.35, 0, 0], [3.05, 0, 0], [-3.05, 0, 0]] },
      { seat: 1, fallbackSeat: 0, weapon: 'vikhr', pos: [0, 1.6, 0.2], barrel: 1.8, turnRate: 0, muzzles: [[3.55, 0.05, 0], [-3.55, 0.05, 0]] },
      { seat: 2, weapon: 'pkt', pos: [1.45, 1.75, 4.6], trunnion: [0, 0, 0.1], barrel: 0.9, turnRate: 2.5, yawMin: 0.35, yawMax: 2.6, pitchMin: -0.9, pitchMax: 0.3 },
      // Twin cannon pods on the outriggers (fixed forward): the co-pilot fires them, the pilot when alone.
      { seat: 1, fallbackSeat: 0, weapon: 'gsh30', pos: [0, 1.15, 1.8], barrel: 1.4, turnRate: 0, muzzles: [[1.75, -0.1, 0], [-1.75, -0.1, 0]] },
    ],
    camDist: 24, camHeight: 7, crashDamage: 22,
  },
  reconheli: {
    ...NO_DRIVE, type: 'reconheli', faction: 'torsa', kind: 'heli', label: 'MI-2 RECON HELO', armor: 'heli', role: 'airlift', observer: true,
    mass: 1800, health: 480, half: [0.85, 1.0, 4.6], ride: 1.01, maxSpeed: 44, turnRate: 1.5, padRadius: 9,
    seats: [{ role: 'driver', pos: [0.35, 1.3, 3.3] }, { role: 'gunner', pos: [-0.35, 1.3, 3.3] }, ...pax([[0.35, 1.3, 2.1], [-0.35, 1.3, 2.1], [0, 1.3, 1.1]])],
    mounts: [{ seat: 1, weapon: 'pkt', pos: [-0.9, 1.6, 2.2], trunnion: [0, 0, 0.1], barrel: 0.8, turnRate: 2.5, yawMin: -2.6, yawMax: -0.35, pitchMin: -0.9, pitchMax: 0.3 }],
    camDist: 16, camHeight: 4.6, crashDamage: 20,
  },
  heavyheli: {
    ...NO_DRIVE, type: 'heavyheli', faction: 'torsa', kind: 'heli', label: 'MI-26 HEAVY LIFT', armor: 'heli', role: 'airlift',
    mass: 15000, health: 1900, half: [2.1, 2.25, 14.0], ride: 2.26, maxSpeed: 38, turnRate: 0.7, padRadius: 15,
    seats: [
      { role: 'driver', pos: [0.7, 3.6, 14.8] }, { role: 'passenger', pos: [-0.7, 3.6, 14.8] },
      ...pax([10, 8.5, 7, 5.5, 4, 2.5, 1, -0.5, -2, -3.5].flatMap((z) => [[0.95, 1.5, z], [-0.95, 1.5, z]])),
    ],
    mounts: [], camDist: 40, camHeight: 12, crashDamage: 22,
  },
  lightattack: {
    ...NO_DRIVE, type: 'lightattack', faction: 'torsa', kind: 'jet', label: 'YAK-130 LIGHT ATTACK', armor: 'jet', role: 'jet',
    mass: 6000, health: 560, half: [1.0, 0.65, 5.6], ride: 1.8, maxSpeed: 85, turnRate: 0.45, padRadius: 7,
    wheels: [{ x: 0, z: 3.9, steer: true }, { x: 1.35, z: -0.9 }, { x: -1.35, z: -0.9 }],
    wheelRadius: 0.3, suspRest: 0.35, suspSag: 0.1, suspDamp: 0.6, brakeForce: 26000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.35, rolling: 0.03,
    flight: { stall: 30, thrust: 7.0, pitchRate: 1.6, rollRate: 3.0, yawRate: 0.45 },
    seats: [{ role: 'driver', pos: [0, 2.15, 2.6] }],
    mounts: [
      { seat: 0, weapon: 'gsh30', pos: [0, 1.15, 1.0], barrel: 0.8, turnRate: 0 },
      { seat: 0, weapon: 'rockets80', pos: [0, 1.2, -1.2], barrel: 0.95, turnRate: 0, muzzles: [[1.9, 0, 0], [-1.9, 0, 0], [2.9, 0, 0], [-2.9, 0, 0]] },
      { seat: 0, weapon: 'bomb500', pos: [0, 1.4, -1.2], barrel: 0, turnRate: 0, muzzles: [[3.9, 0, 0], [-3.9, 0, 0]] },
    ],
    camDist: 15, camHeight: 4, crashDamage: 30,
  },
  transportplane: {
    ...NO_DRIVE, type: 'transportplane', faction: 'torsa', kind: 'jet', label: 'IL-212 TRANSPORT', armor: 'jet', role: 'airlift', cargoVehicles: 1, accessZ: -7.4,
    // Il-212 (Milestone 4): twin-jet successor of the IL-112V, higher cruise and climb (scaled with the 75 % airframes).
    mass: 15000, health: 1100, half: [1.65, 1.5, 12.0], ride: 2.85, maxSpeed: 105, turnRate: 0.35, padRadius: 14, wingHalf: 11,
    // Hollow hold: belly under the floor, walls, roof, flight deck and tail; the hold and the opening under the
    // tail stay clear so troops walk and a light vehicle drives up the ramp (the ramp and floor are deck surfaces,
    // see VehicleSystem.updateDecks).
    colliders: [[-1.75, 1.75, 0.95, 1.43, -3.6, 9.4], [-1.6, 1.6, 1.3, 4.45, 9.4, 12.5], [1.5, 1.8, 1.43, 4.5, -6.6, 9.4], [-1.8, -1.5, 1.43, 4.5, -6.6, 9.4],
      [-1.8, 1.8, 4.15, 4.6, -7.4, 9.4], [-1.3, 1.3, 3.35, 4.6, -12.4, -7.4]],
    rampDeck: { hinge: -3.6, floor: 1.45, length: 3.6, front: 8.6, hw: 1.35 },
    // Main gear just behind the centre of mass (it sat ahead of it and the aircraft rocked back onto its tail).
    wheels: [{ x: 0, z: 9.5, steer: true }, { x: 1.9, z: -0.7 }, { x: -1.9, z: -0.7 }],
    wheelRadius: 0.45, suspRest: 0.4, suspSag: 0.1, suspDamp: 0.6, brakeForce: 95000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.3, rolling: 0.03,
    flight: { stall: 30, thrust: 10.2, pitchRate: 1.0, rollRate: 1.4, yawRate: 0.35, assisted: true, maxBank: 0.75 },
    seats: [
      { role: 'driver', pos: [0.55, 2.92, 10.2] }, { role: 'passenger', pos: [-0.55, 2.92, 10.2] },
      ...pax([7.6, 6.5, 5.4, 4.3, 3.2, 2.1, 1.0, -0.1].flatMap((z) => [[1.12, 1.9, z], [-1.12, 1.9, z]])),
    ],
    mounts: [], camDist: 32, camHeight: 9, crashDamage: 30,
  },
  fighter2: {
    ...NO_DRIVE, type: 'fighter2', faction: 'torsa', kind: 'jet', label: 'SU-27 FIGHTER', armor: 'jet', role: 'jet',
    mass: 11500, health: 650, half: [1.9, 0.8, 10.0], ride: 2.1, maxSpeed: 125, turnRate: 0.55, padRadius: 10,
    wheels: [{ x: 0, z: 5.2, steer: true }, { x: 1.95, z: -1.6 }, { x: -1.95, z: -1.6 }],
    wheelRadius: 0.45, suspRest: 0.4, suspSag: 0.1, suspDamp: 0.6, brakeForce: 38000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.3, rolling: 0.03,
    flight: { stall: 40, thrust: 10.2, pitchRate: 1.9, rollRate: 3.8, yawRate: 0.55 },
    seats: [{ role: 'driver', pos: [0, 2.85, 6.0] }],
    mounts: [
      { seat: 0, weapon: 'gsh30', pos: [1.0, 2.6, 4.5], barrel: 0.6, turnRate: 0 },
      { seat: 0, weapon: 'aam', pos: [0, 2.2, 0], barrel: 1.4, turnRate: 0, muzzles: [[7.4, 0.25, -4.8], [-7.4, 0.25, -4.8], [3.9, -0.1, -2.4], [-3.9, -0.1, -2.4]] },
    ],
    camDist: 22, camHeight: 5, crashDamage: 30,
  },
  fighter3: {
    ...NO_DRIVE, type: 'fighter3', faction: 'torsa', kind: 'jet', label: 'MIG-31 INTERCEPTOR', armor: 'jet', role: 'jet',
    mass: 14000, health: 760, half: [2.0, 0.75, 10.5], ride: 2.5, maxSpeed: 140, turnRate: 0.4, padRadius: 10,
    wheels: [{ x: 0, z: 6.3, steer: true }, { x: 1.9, z: -1.8 }, { x: -1.9, z: -1.8 }],
    wheelRadius: 0.5, suspRest: 0.4, suspSag: 0.1, suspDamp: 0.6, brakeForce: 42000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.3, rolling: 0.03,
    flight: { stall: 45, thrust: 11.5, pitchRate: 1.3, rollRate: 2.5, yawRate: 0.4 },
    seats: [{ role: 'driver', pos: [0, 3.1, 6.5] }],
    mounts: [
      { seat: 0, weapon: 'gsh30', pos: [1.1, 2.4, 2.5], barrel: 0.6, turnRate: 0 },
      { seat: 0, weapon: 'aam', pos: [0, 1.8, 0], barrel: 1.6, turnRate: 0, muzzles: [[0.95, 0, -1.2], [-0.95, 0, -1.2], [0.95, 0, -5.4], [-0.95, 0, -5.4], [6.7, 1.2, -4.4], [-6.7, 1.2, -4.4]] },
    ],
    camDist: 23, camHeight: 5, crashDamage: 30,
  },

  // Static emplacements: fixed to the ground, crewed by one gunner (base guns belong to their side,
  // outpost guns to whoever holds the outpost).
  hmgturret: {
    ...NO_DRIVE, type: 'hmgturret', faction: 'torsa', kind: 'ground', static: true, label: 'HMG EMPLACEMENT', armor: 'soft', role: 'turret',
    mass: 900, health: 650, half: [1.1, 0.45, 1.1], ride: 0.45, openSeats: true, padRadius: 2,
    seats: [{ role: 'gunner', pos: [0, 0.2, -1.0] }],
    mounts: [{ seat: 0, weapon: 'kord', pos: [0, 1.25, 0.1], trunnion: [0, 0.12, 0], barrel: 1.3, turnRate: 2.4, pitchMin: -0.35, pitchMax: 0.85 }],
    camDist: 5, camHeight: 2.4, crashDamage: 0,
  },
  aaturret: {
    ...NO_DRIVE, type: 'aaturret', faction: 'torsa', kind: 'ground', static: true, label: 'ZU-23 AA GUN', armor: 'soft', role: 'turret',
    mass: 1100, health: 800, half: [1.4, 0.4, 1.6], ride: 0.4, openSeats: true, padRadius: 2.4,
    seats: [{ role: 'gunner', pos: [0, 0.75, -0.55] }],
    mounts: [{
      seat: 0, weapon: 'aa23', aa: true, pos: [0, 0.95, 0.25], trunnion: [0, 0.35, 0.25], barrel: 1.9, turnRate: 1.9, pitchMin: -0.1, pitchMax: 1.484,
      muzzles: [[0.28, 0, 0], [-0.28, 0, 0]],
    }],
    camDist: 6, camHeight: 2.8, crashDamage: 0,
  },
  searchlight: {
    ...NO_DRIVE, type: 'searchlight', faction: 'torsa', kind: 'ground', static: true, label: 'SEARCHLIGHT', armor: 'soft', role: 'turret',
    mass: 700, health: 300, half: [0.8, 0.5, 0.8], ride: 0.5, openSeats: true, padRadius: 1.6,
    seats: [{ role: 'gunner', pos: [0, 0.2, -1.0] }],
    mounts: [{ seat: 0, weapon: 'lamp', pos: [0, 1.6, 0], trunnion: [0, 0.2, 0], barrel: 0.6, turnRate: 1.6, pitchMin: -0.3, pitchMax: 0.9 }],
    camDist: 5, camHeight: 2.4, crashDamage: 0,
  },
  // Coastal battery: a 152 mm gun turret on a concrete casemate. Its battery crew (src/naval/coastal.js) lays and
  // fires it at enemy ships and landing craft; a player can take the layer's seat and fire it by hand.
  coastgun: {
    ...NO_DRIVE, type: 'coastgun', faction: 'torsa', kind: 'ground', static: true, label: '152MM COASTAL GUN', armor: 'heavy', role: 'turret',
    mass: 40000, health: 5200, half: [3.6, 1.5, 3.6], ride: 1.5, openSeats: true, padRadius: 4.5, autoCrew: true,
    seats: [{ role: 'gunner', pos: [-2.2, 2.66, -2.6] }],
    mounts: [{ seat: 0, weapon: 'coastgun', pos: [0, 3.0, 0], trunnion: [0, 0.55, 0.9], barrel: 7.6, turnRate: 1.1, pitchMin: -0.05, pitchMax: 0.8 }],
    camDist: 16, camHeight: 6, crashDamage: 0,
  },
});

// ===================================================================== PAMPALONA (roster part 1)
// Each def has its own key (model, interior, armour profile) and, as `type`, the class of its Torsa counterpart, so
// the AI drives it with the same archetype controller (crews, transport, logistics, fire support, special operations).
const PAMPALONA_DEFS = {
  pim1a2: {
    ...TRACKED, type: 'mbt', faction: 'pampalona', kind: 'ground', label: 'PiM1A2 MBT', armor: 'heavy', role: 'armor',
    lamps: [1.3, 1.3, 3.96],
    mass: 12500, health: 1900, half: [1.8, 0.58, 3.95], ride: 1.12,
    wheels: tracks(1.5, [-2.85, 0, 2.85]), wheelRadius: 0.33, suspRest: 0.42, suspSag: 0.13,
    engineForce: 62000, brakeForce: 110000, maxSpeed: 12, turnRate: 0.8,
    seats: [
      { role: 'driver', pos: [0, 1.3, 2.95] }, { role: 'gunner', pos: [-0.5, 1.85, 0.35] }, { role: 'commander', pos: [-0.5, 2.05, -0.35] },
      ...riders([[1.35, 1.62, -1.6, L, 0], [1.35, 1.62, -2.6, L, 1], [-1.35, 1.62, -1.8, R, 0], [-1.35, 1.62, -2.8, R, 0], [0.55, 1.62, -3.45, B, 2], [-0.55, 1.62, -3.45, B, 0]]),
    ],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'm256', pos: [0, 1.98, 0.15], trunnion: [0, 0.02, 1.55], barrel: 5.3, turnRate: 0.75, pitchMin: -0.15, pitchMax: 0.35 },
      { seat: 1, fallbackSeat: 0, weapon: 'm240', coax: 0, offset: [-0.42, 0.04, 0], barrel: 0.6 },
      { seat: 2, weapon: 'm2hb', parent: 0, pos: [-0.55, 2.66, -0.35], trunnion: [0, 0, 0.12], barrel: 1.15, turnRate: 2.6, pitchMin: -0.2, pitchMax: 0.9 },
    ],
    camDist: 13, camHeight: 4.6,
  },
  pim1a2sep3: {
    ...TRACKED, type: 'ht', faction: 'pampalona', kind: 'ground', label: 'PiM1A2 SEPv3 HEAVY TANK', armor: 'heavy', role: 'armor',
    lamps: [1.3, 1.3, 3.96],
    mass: 13500, health: 2500, half: [1.85, 0.6, 3.95], ride: 1.14,
    wheels: tracks(1.5, [-2.85, 0, 2.85]), wheelRadius: 0.33, suspRest: 0.42, suspSag: 0.13,
    engineForce: 62000, brakeForce: 115000, maxSpeed: 10.5, turnRate: 0.72,
    seats: [
      { role: 'driver', pos: [0, 1.32, 2.95] }, { role: 'gunner', pos: [-0.5, 1.88, 0.35] }, { role: 'commander', pos: [-0.5, 2.08, -0.35] },
      ...riders([[1.4, 1.64, -1.6, L, 0], [1.4, 1.64, -2.6, L, 1], [-1.4, 1.64, -1.8, R, 0], [-1.4, 1.64, -2.8, R, 0], [0.55, 1.64, -3.45, B, 2], [-0.55, 1.64, -3.45, B, 0]]),
    ],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'm256a4', pos: [0, 2.0, 0.15], trunnion: [0, 0.02, 1.6], barrel: 5.3, turnRate: 0.65, pitchMin: -0.15, pitchMax: 0.35 },
      { seat: 1, fallbackSeat: 0, weapon: 'm240', coax: 0, offset: [-0.42, 0.04, 0], barrel: 0.6 },
      { seat: 2, weapon: 'm2hb', parent: 0, pos: [-0.55, 2.78, -0.35], trunnion: [0, 0.05, 0.15], barrel: 1.15, turnRate: 2.4, pitchMin: -0.25, pitchMax: 1.0 },
    ],
    camDist: 13.5, camHeight: 4.8,
  },
  pim2a4: {
    ...TRACKED, type: 'ifv2', faction: 'pampalona', kind: 'ground', label: 'PiM2A4E1 STANLEY IFV', armor: 'light', role: 'armor',
    lamps: [1.1, 1.35, 3.28],
    mass: 9500, health: 1350, half: [1.6, 0.75, 3.3], ride: 1.25,
    wheels: tracks(1.3, [-2.5, 0, 2.45]), wheelRadius: 0.33, suspRest: 0.42, suspSag: 0.13,
    engineForce: 48000, brakeForce: 85000, maxSpeed: 16, turnRate: 0.95,
    seats: [
      { role: 'driver', pos: [0.65, 1.45, 2.35] }, { role: 'gunner', pos: [-0.45, 1.95, 0.25] }, { role: 'commander', pos: [0.15, 2.0, 0.15] },
      ...pax([[0.55, 1.2, -0.9], [-0.55, 1.2, -0.9], [0.55, 1.2, -1.75], [-0.55, 1.2, -1.75], [0.55, 1.2, -2.55], [-0.55, 1.2, -2.55]]),
      ...riders([[1.25, 2.04, -1.4, L, 0], [-1.25, 2.04, -1.8, R, 1]]),
    ],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'm242', pos: [-0.15, 2.35, 0.3], trunnion: [0, 0.1, 0.85], barrel: 2.65, turnRate: 1.6, pitchMin: -0.15, pitchMax: 1.0 },
      { seat: 1, fallbackSeat: 0, weapon: 'tow', coax: 0, offset: [1.0, 0.3, -1.5], barrel: 0.6, muzzles: [[0, 0.12, 0], [0, -0.12, 0]] },
      { seat: 1, fallbackSeat: 0, weapon: 'm240', coax: 0, offset: [0.28, -0.02, 0], barrel: 0.6 },
    ],
    camDist: 12.5, camHeight: 4.8,
  },
  aicv30: {
    ...GROUND, type: 'ifv', faction: 'pampalona', kind: 'ground', label: 'AICV-30 AMPH-IFV', armor: 'light', role: 'armor', amphibious: true,
    lamps: [1.15, 1.5, 3.9],
    mass: 8500, health: 1150, half: [1.55, 0.85, 4.25], ride: 1.42,
    wheels: axles(1.32, [2.75, 1.25, -1.1, -2.6], 2), wheelRadius: 0.62, suspRest: 0.5, suspSag: 0.18,
    engineForce: 34000, brakeForce: 66000, maxSpeed: 20, reverseSpeed: 7, grip: 1.3, lateralGrip: 0.6, maxSteer: 0.48,
    seats: [
      { role: 'driver', pos: [0.6, 1.72, 3.0] }, { role: 'gunner', pos: [-0.5, 1.72, 1.9] },
      ...pax([[0.6, 1.55, 0.4], [-0.6, 1.55, 0.4], [0.6, 1.55, -0.6], [-0.6, 1.55, -0.6], [0.6, 1.55, -1.6], [-0.6, 1.55, -1.6], [0.6, 1.55, -2.6], [-0.6, 1.55, -2.6]]),
      ...riders([[1.1, 2.32, -1.6, L, 0], [-1.1, 2.32, -2.0, R, 1]]),
    ],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'mk44', pos: [0, 2.58, -0.4], trunnion: [0, 0.18, 0.55], barrel: 2.7, turnRate: 1.5, pitchMin: -0.15, pitchMax: 1.0 },
      { seat: 1, fallbackSeat: 0, weapon: 'm240', coax: 0, offset: [-0.25, 0, 0], barrel: 0.5 },
    ],
    camDist: 13, camHeight: 5,
  },
  pim1126: {
    ...GROUND, type: 'apc', faction: 'pampalona', kind: 'ground', label: 'PiM1126 APC', armor: 'light', role: 'armor',
    lamps: [1.0, 1.72, 3.13],
    mass: 7600, health: 950, half: [1.36, 0.8, 3.48], ride: 1.38,
    wheels: axles(1.18, [2.35, 1.12, -0.88, -2.1], 2), wheelRadius: 0.56, suspRest: 0.5, suspSag: 0.18,
    engineForce: 30000, brakeForce: 60000, maxSpeed: 21, reverseSpeed: 7, grip: 1.3, lateralGrip: 0.6, maxSteer: 0.5,
    seats: [
      { role: 'driver', pos: [0.6, 1.6, 2.45] }, { role: 'gunner', pos: [-0.45, 1.6, 1.75] },
      ...pax([[0.6, 1.45, 0.5], [-0.6, 1.45, 0.5], [0.6, 1.45, -0.45], [-0.6, 1.45, -0.45], [0.6, 1.45, -1.4], [-0.6, 1.45, -1.4], [0.6, 1.45, -2.35], [-0.6, 1.45, -2.35]]),
      ...riders([[1.0, 2.28, -1.2, L, 0], [-1.0, 2.28, -1.6, R, 1]]),
    ],
    mounts: [{ seat: 1, fallbackSeat: 0, weapon: 'm2hb', pos: [-0.15, 2.55, 1.0], trunnion: [0, 0.18, 0.1], barrel: 1.4, turnRate: 2.0, pitchMin: -0.2, pitchMax: 1.0 }],
    camDist: 12, camHeight: 4.6, crashDamage: 3,
  },
  pim1127: {
    ...GROUND, type: 'brdm', faction: 'pampalona', kind: 'ground', label: 'PiM1127 RECON CAR', armor: 'light', role: 'armor', observer: true,
    lamps: [1.0, 1.72, 3.13],
    mass: 7600, health: 900, half: [1.36, 0.8, 3.48], ride: 1.38,
    wheels: axles(1.18, [2.35, 1.12, -0.88, -2.1], 2), wheelRadius: 0.56, suspRest: 0.5, suspSag: 0.18,
    engineForce: 30000, brakeForce: 60000, maxSpeed: 22, reverseSpeed: 8, grip: 1.3, lateralGrip: 0.6, maxSteer: 0.5,
    seats: [
      { role: 'driver', pos: [0.6, 1.6, 2.45] }, { role: 'gunner', pos: [-0.45, 1.6, 1.75] }, { role: 'commander', pos: [0.45, 1.75, -2.2] },
      ...pax([[0.6, 1.45, 0.3], [-0.6, 1.45, 0.3], [-0.6, 1.45, -0.8]]),
    ],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'm2hb', pos: [-0.15, 2.55, 1.0], trunnion: [0, 0.18, 0.1], barrel: 1.4, turnRate: 2.0, pitchMin: -0.2, pitchMax: 1.0 },
      { seat: 2, weapon: 'm240', pos: [0.45, 2.55, -2.2], trunnion: [0, 0.05, 0.1], barrel: 0.9, turnRate: 2.4, pitchMin: -0.3, pitchMax: 0.9 },
    ],
    camDist: 12, camHeight: 4.6, crashDamage: 3,
  },
  pim1301: {
    ...GROUND, type: 'uaz', faction: 'pampalona', kind: 'ground', label: 'PiM1301 JEEP', armor: 'soft', role: 'transport', openSeats: true,
    lamps: [0.6, 0.86, 2.64],
    mass: 2200, health: 400, half: [0.98, 0.45, 2.6], ride: 0.98,
    wheels: axles(0.84, [1.72, -1.6], 1), wheelRadius: 0.45, suspRest: 0.48, suspSag: 0.15,
    engineForce: 12000, brakeForce: 20000, maxSpeed: 27, reverseSpeed: 9, grip: 1.3, lateralGrip: 0.62, maxSteer: 0.58,
    seats: [
      { role: 'driver', pos: [0.42, 1.08, 0.95] }, { role: 'passenger', pos: [-0.42, 1.08, 0.95] },
      ...pax([[0.42, 1.08, -0.2], [-0.42, 1.08, -0.2], [0.45, 1.3, -1.45], [-0.45, 1.3, -1.45]]),
    ],
    mounts: [], camDist: 9.5, camHeight: 3.6, crashDamage: 5,
  },
  vampa4: {
    ...GROUND, type: 'truck', faction: 'pampalona', kind: 'ground', label: 'VAMP A4 TRANSPORT', armor: 'soft', role: 'transport',
    lamps: [0.91, 1.33, 5.66],
    mass: 9500, health: 520, half: [1.22, 0.9, 5.05], ride: 1.68,
    wheels: axles(1.0, [3.95, 2.45, -2.4, -3.85], 2), wheelRadius: 0.62, suspRest: 0.5, suspSag: 0.16,
    engineForce: 32000, brakeForce: 65000, maxSpeed: 21, reverseSpeed: 7, grip: 1.25, lateralGrip: 0.56, maxSteer: 0.45,
    seats: [
      { role: 'driver', pos: [0.5, 2.1, 4.15] }, { role: 'passenger', pos: [-0.5, 2.1, 4.15] },
      ...pax([[0.75, 2.05, 0.6], [-0.75, 2.05, 0.6], [0.75, 2.05, -0.5], [-0.75, 2.05, -0.5], [0.75, 2.05, -1.6], [-0.75, 2.05, -1.6], [0.75, 2.05, -2.7], [-0.75, 2.05, -2.7]]),
    ],
    mounts: [], camDist: 15, camHeight: 5, crashDamage: 5,
  },
  atvampa4: {
    ...GROUND, type: 'atcst', faction: 'pampalona', kind: 'ground', label: 'AT-VAMP A4 SUPPLY', armor: 'soft', role: 'supply', supplyUses: 20,
    lamps: [0.91, 1.33, 5.66],
    mass: 9800, health: 600, half: [1.22, 0.9, 5.05], ride: 1.68,
    wheels: axles(1.0, [3.95, 2.45, -2.4, -3.85], 2), wheelRadius: 0.62, suspRest: 0.5, suspSag: 0.16,
    engineForce: 32000, brakeForce: 65000, maxSpeed: 21, reverseSpeed: 7, grip: 1.25, lateralGrip: 0.56, maxSteer: 0.45,
    seats: [{ role: 'driver', pos: [0.5, 2.1, 4.15] }, { role: 'gunner', pos: [-0.5, 2.1, 4.15] },
      { role: 'supplier', pos: [0, 2.05, -4.55], face: Math.PI }, ...pax([[0.8, 2.05, 0.4], [-0.8, 2.05, 0.4]])],
    mounts: [{ seat: 1, fallbackSeat: 0, weapon: 'tow', pos: [0, 2.45, -2.9], trunnion: [0, 0.32, 0.05], barrel: 1.3, turnRate: 1.2, pitchMin: -0.15, pitchMax: 0.5,
      muzzles: [[0.4, 0.14, 0], [-0.4, 0.14, 0], [0.4, -0.12, 0], [-0.4, -0.12, 0]] }],
    camDist: 15, camHeight: 5, crashDamage: 5,
  },
  cstvampa4: {
    ...GROUND, type: 'supply', faction: 'pampalona', kind: 'ground', label: 'CST-VAMP A4 SUPPLY', armor: 'soft', role: 'supply', supplyUses: 20,
    lamps: [0.91, 1.33, 5.66],
    mass: 9800, health: 640, half: [1.22, 0.9, 5.05], ride: 1.68,
    wheels: axles(1.0, [3.95, 2.45, -2.4, -3.85], 2), wheelRadius: 0.62, suspRest: 0.5, suspSag: 0.16,
    engineForce: 32000, brakeForce: 65000, maxSpeed: 21, reverseSpeed: 7, grip: 1.25, lateralGrip: 0.56, maxSteer: 0.45,
    seats: [{ role: 'driver', pos: [0.5, 2.1, 4.15] }, { role: 'gunner', pos: [-0.45, 2.35, 3.75] }, { role: 'passenger', pos: [-0.5, 2.1, 4.3] },
      { role: 'supplier', pos: [0, 2.05, -4.55], face: Math.PI }, ...pax([[0.8, 2.05, 0.6], [-0.8, 2.05, 0.6], [0.8, 2.05, -0.5], [-0.8, 2.05, -0.5]])],
    mounts: [{ seat: 1, fallbackSeat: 0, weapon: 'm2hb', pos: [-0.45, 3.55, 3.75], trunnion: [0, 0.12, 0.08], barrel: 1.35, turnRate: 2.0, pitchMin: -0.25, pitchMax: 1.0 }],
    camDist: 15, camHeight: 5, crashDamage: 5,
  },
  pim1087: {
    ...GROUND, type: 'ost', faction: 'pampalona', kind: 'ground', label: 'PiM1087 OPERATIONS SUPPLY', armor: 'light', role: 'supply', supplyUses: 40, protectedCargo: true,
    lamps: [0.85, 1.2, 4.63],
    mass: 11500, health: 1500, half: [1.25, 1.05, 4.3], ride: 1.82,
    wheels: axles(1.0, [2.95, -1.55, -2.95], 1), wheelRadius: 0.6, suspRest: 0.55, suspSag: 0.17,
    engineForce: 34000, brakeForce: 70000, maxSpeed: 20, reverseSpeed: 7, grip: 1.25, lateralGrip: 0.58, maxSteer: 0.5,
    seats: [{ role: 'driver', pos: [0.5, 2.3, 3.55] }, { role: 'passenger', pos: [-0.5, 2.3, 3.55] },
      { role: 'supplier', pos: [0, 2.0, -3.95], face: Math.PI }, ...pax([[0.8, 2.0, -0.9], [-0.8, 2.0, -0.9], [0.8, 2.0, -2.1], [-0.8, 2.0, -2.1]])],
    mounts: [], camDist: 14, camHeight: 5, crashDamage: 3,
  },
  pim202: {
    ...GROUND, type: 'tigr', faction: 'pampalona', kind: 'ground', label: 'PiM202 LTQRFV', armor: 'light', role: 'armor',
    lamps: [0.82, 0.9, 2.54],
    mass: 5200, health: 700, half: [1.1, 0.6, 2.45], ride: 1.15,
    wheels: axles(0.9, [1.65, -1.65], 1), wheelRadius: 0.47, suspRest: 0.46, suspSag: 0.15,
    engineForce: 20000, brakeForce: 42000, maxSpeed: 24, reverseSpeed: 8, grip: 1.3, lateralGrip: 0.6, maxSteer: 0.55,
    seats: [
      { role: 'driver', pos: [0.45, 1.15, 0.3] }, { role: 'gunner', pos: [0, 1.4, -0.65] },
      { role: 'passenger', pos: [-0.45, 1.15, 0.3] }, ...pax([[0.45, 1.15, -0.8], [-0.45, 1.15, -0.8]]),
    ],
    mounts: [{ seat: 1, fallbackSeat: 0, weapon: 'm242', pos: [0, 2.2, -0.45], trunnion: [0, 0.18, 0.2], barrel: 2.1, turnRate: 1.8, pitchMin: -0.2, pitchMax: 0.9 }],
    camDist: 11, camHeight: 4.2, crashDamage: 3,
  },
  mrt53: {
    ...GROUND, type: 'radar', faction: 'pampalona', kind: 'ground', label: 'MRT-53 MOBILE RADAR', armor: 'soft', role: 'aa', radarRange: 2400,
    lamps: [0.85, 1.25, 4.78],
    mass: 11500, health: 650, half: [1.25, 1.0, 4.3], ride: 1.78,
    wheels: axles(1.02, [2.95, -1.55, -3.0], 1), wheelRadius: 0.62, suspRest: 0.52, suspSag: 0.16,
    engineForce: 32000, brakeForce: 68000, maxSpeed: 18, reverseSpeed: 6, grip: 1.2, lateralGrip: 0.55, maxSteer: 0.5,
    seats: [{ role: 'driver', pos: [0.5, 2.35, 3.45] }, { role: 'gunner', pos: [-0.5, 2.35, 3.45] }],
    mounts: [],
    // Towed power-generation trailer on a drawbar.
    trailer: { hitch: [0, 0.95, -4.6], axle: -7.75, wheelR: 0.5, center: [0, 1.45, -7.6], half: [1.15, 0.72, 1.85], rear: -9.5, maxAngle: 1.3 },
    camDist: 17, camHeight: 7, crashDamage: 4,
  },
  hurricane: {
    ...GROUND, type: 'tel', faction: 'pampalona', kind: 'ground', label: 'HURRICANE MISSILE SYSTEM', armor: 'soft', role: 'artillery', magazineMount: 0, strategic: true,
    lamps: [0.91, 1.35, 4.21],
    mass: 14000, health: 1000, half: [1.25, 0.9, 4.0], ride: 1.7,
    wheels: axles(1.02, [3.0, 1.55, -1.75, -3.15], 2), wheelRadius: 0.62, suspRest: 0.52, suspSag: 0.16,
    engineForce: 40000, brakeForce: 85000, maxSpeed: 15, reverseSpeed: 5, grip: 1.2, lateralGrip: 0.55, maxSteer: 0.45,
    seats: [{ role: 'driver', pos: [0.5, 2.12, 2.95] }, { role: 'gunner', pos: [-0.5, 2.12, 2.95] }, { role: 'commander', pos: [0.5, 2.12, 2.35] }],
    // The launcher rides on the semi-trailer: the erector pivots at the trailer's rear and stands the two canisters
    // vertical for a launch.
    mounts: [{ seat: 1, fallbackSeat: 0, weapon: 'hurricane', trailer: true, pos: [0, 2.15, -11.2], trunnion: [0, 0, 0], barrel: 7.6, turnRate: 0.25, pitchMin: 0.3, pitchMax: 1.4,
      muzzles: [[0.6, 0.55, 0], [-0.6, 0.55, 0]] }],
    // M983-type 8×8 tractor with a launcher semi-trailer on the fifth wheel (articulated: see Vehicle._trailerStep).
    trailer: { hitch: [0, 1.55, -2.45], axle: -10.15, wheelR: 0.55, center: [0, 2.0, -7.5], half: [1.3, 0.8, 4.15], rear: -11.75, maxAngle: 1.0 },
    // Modules are laid out over the whole rig (the missiles are on the trailer).
    moduleBox: { c: [0, 0, -3.88], half: [1.3, 0.95, 7.88] },
    camDist: 22, camHeight: 8, crashDamage: 4,
  },
  pimshoraa: {
    ...GROUND, type: 'spaag', faction: 'pampalona', kind: 'ground', label: 'PiM-SHORAA SPAAG', armor: 'light', role: 'aa',
    lamps: [1.0, 1.72, 3.13],
    mass: 8200, health: 950, half: [1.36, 0.8, 3.48], ride: 1.38,
    wheels: axles(1.18, [2.35, 1.12, -0.88, -2.1], 2), wheelRadius: 0.56, suspRest: 0.5, suspSag: 0.18,
    engineForce: 30000, brakeForce: 60000, maxSpeed: 20, reverseSpeed: 7, grip: 1.3, lateralGrip: 0.6, maxSteer: 0.5,
    seats: [{ role: 'driver', pos: [0.6, 1.6, 2.45] }, { role: 'gunner', pos: [-0.45, 1.6, 1.6] }, { role: 'commander', pos: [0.45, 1.6, 1.4] }],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'xm914', pos: [0, 2.62, -0.35], trunnion: [0, 0.22, 0.3], barrel: 2.1, turnRate: 1.8, pitchMin: -0.087, pitchMax: 1.484 },
      { seat: 1, fallbackSeat: 0, weapon: 'stinger', coax: 0, offset: [0.82, 0.12, -0.35], barrel: 0.9, muzzles: [[0.1, 0.12, 0], [-0.1, 0.12, 0], [0.1, -0.12, 0], [-0.1, -0.12, 0]] },
      { seat: 1, fallbackSeat: 0, weapon: 'hellfire', coax: 0, offset: [-0.9, 0.1, -0.45], barrel: 1.0, muzzles: [[0, 0.14, 0], [0, -0.14, 0]] },
      { seat: 1, fallbackSeat: 0, weapon: 'm240', coax: 0, offset: [-0.3, 0.02, 0], barrel: 0.5 },
    ],
    camDist: 12, camHeight: 4.6, crashDamage: 3,
  },
  vengeance: {
    ...GROUND, type: 'sam', faction: 'pampalona', kind: 'ground', label: 'PAN/PA-1 VENGEANCE SAM', armor: 'soft', role: 'aa',
    lamps: [0.82, 0.9, 2.54],
    mass: 4300, health: 620, half: [1.1, 0.62, 2.45], ride: 1.15,
    wheels: axles(0.9, [1.65, -1.65], 1), wheelRadius: 0.47, suspRest: 0.46, suspSag: 0.15,
    engineForce: 18000, brakeForce: 40000, maxSpeed: 23, reverseSpeed: 8, grip: 1.3, lateralGrip: 0.6, maxSteer: 0.55,
    seats: [{ role: 'driver', pos: [0.45, 1.15, 0.45] }, { role: 'gunner', pos: [0, 1.8, -1.15] }],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'stinger8', pos: [0, 2.28, -1.15], trunnion: [0, 0.1, 0.05], barrel: 1.0, turnRate: 1.7, pitchMin: -0.1, pitchMax: 1.2,
        muzzles: [0.86, 1.1].flatMap((x) => [0.13, -0.13].flatMap((y) => [[x, y, 0], [-x, y, 0]])) },
      { seat: 1, fallbackSeat: 0, weapon: 'm2hb', coax: 0, offset: [-0.98, -0.42, 0.1], barrel: 0.9 },
    ],
    camDist: 11, camHeight: 4.2, crashDamage: 3,
  },
  pim270: {
    ...TRACKED, type: 'mlrs', faction: 'pampalona', kind: 'ground', label: 'PiM270 MLRS', armor: 'light', role: 'artillery',
    lamps: [1.15, 1.4, 3.56],
    mass: 10000, health: 800, half: [1.48, 0.62, 3.5], ride: 1.1,
    wheels: tracks(1.25, [-2.4, 0, 2.3]), wheelRadius: 0.33, suspRest: 0.42, suspSag: 0.13,
    engineForce: 44000, brakeForce: 85000, maxSpeed: 13, turnRate: 0.85,
    seats: [{ role: 'driver', pos: [0.6, 1.55, 2.55] }, { role: 'gunner', pos: [0, 1.55, 2.55] }, { role: 'commander', pos: [-0.6, 1.55, 2.55] }],
    mounts: [{
      seat: 1, fallbackSeat: 0, weapon: 'm26', pos: [0, 1.5, -3.15], trunnion: [0, 0, 0], barrel: 4.6, turnRate: 0.45,
      yawMin: -1.6, yawMax: 1.6, pitchMin: 0.18, pitchMax: 1.0,
      muzzles: [0.95, 0.65, 0.35, -0.35, -0.65, -0.95].flatMap((x) => [0.42, 0.78].map((y) => [x, y, 0])),
    }],
    camDist: 13, camHeight: 5, crashDamage: 3,
  },
  pim270a2: {
    ...TRACKED, type: 'smerch', faction: 'pampalona', kind: 'ground', label: 'PiM270A2 MLRS', armor: 'light', role: 'artillery',
    lamps: [1.15, 1.4, 3.56],
    mass: 10500, health: 900, half: [1.48, 0.62, 3.5], ride: 1.1,
    wheels: tracks(1.25, [-2.4, 0, 2.3]), wheelRadius: 0.33, suspRest: 0.42, suspSag: 0.13,
    engineForce: 48000, brakeForce: 88000, maxSpeed: 14, turnRate: 0.85,
    seats: [{ role: 'driver', pos: [0.6, 1.55, 2.55] }, { role: 'gunner', pos: [0, 1.55, 2.55] }, { role: 'commander', pos: [-0.6, 1.55, 2.55] }],
    mounts: [{
      seat: 1, fallbackSeat: 0, weapon: 'gmlrs', pos: [0, 1.5, -3.15], trunnion: [0, 0, 0], barrel: 4.6, turnRate: 0.5,
      yawMin: -1.6, yawMax: 1.6, pitchMin: 0.15, pitchMax: 1.0,
      muzzles: [0.95, 0.65, 0.35, -0.35, -0.65, -0.95].flatMap((x) => [0.42, 0.78].map((y) => [x, y, 0])),
    }],
    camDist: 13, camHeight: 5, crashDamage: 3,
  },
  pim1150: {
    ...TRACKED, type: 'cev', faction: 'pampalona', kind: 'ground', label: 'PiM1150 ENGINEER', armor: 'heavy', role: 'armor', engineer: true,
    lamps: [1.3, 1.3, 3.96],
    mass: 13500, health: 1800, half: [1.8, 0.58, 3.95], ride: 1.12,
    wheels: tracks(1.5, [-2.85, 0, 2.85]), wheelRadius: 0.33, suspRest: 0.42, suspSag: 0.13,
    engineForce: 60000, brakeForce: 110000, maxSpeed: 11, turnRate: 0.72,
    seats: [{ role: 'driver', pos: [0, 1.3, 2.95] }, { role: 'gunner', pos: [-0.45, 1.9, 0.1] }, { role: 'passenger', pos: [0.45, 1.9, 0.1] }],
    mounts: [{ seat: 1, fallbackSeat: 0, weapon: 'm2hb', pos: [-0.5, 2.85, 0.35], trunnion: [0, 0.15, 0.1], barrel: 1.35, turnRate: 2.0, pitchMin: -0.2, pitchMax: 1.0 }],
    camDist: 14, camHeight: 5,
  },
  pim997: {
    ...GROUND, type: 'linza', faction: 'pampalona', kind: 'ground', label: 'PiM997A3 AMBULANCE', armor: 'soft', role: 'medical', medical: true,
    lamps: [0.82, 0.9, 2.54],
    rearAccess: true, litters: 4,
    mass: 4200, health: 600, half: [1.1, 0.95, 2.45], ride: 1.25,
    wheels: axles(0.9, [1.65, -1.65], 1), wheelRadius: 0.47, suspRest: 0.46, suspSag: 0.15,
    engineForce: 18000, brakeForce: 40000, maxSpeed: 22, reverseSpeed: 7, grip: 1.3, lateralGrip: 0.6, maxSteer: 0.55,
    seats: [
      { role: 'driver', pos: [0.45, 1.15, 0.85], front: true }, { role: 'commander', pos: [-0.45, 1.15, 0.85], front: true },
      ...pax([[0.55, 1.1, -0.55], [-0.55, 1.1, -0.55], [0.55, 1.7, -1.6], [-0.55, 1.7, -1.6]]),
    ],
    mounts: [],
    camDist: 11, camHeight: 4.4, crashDamage: 3,
  },

  // ------------------------------------------------------------------- roster part 2: artillery and the air arm
  pim142: {
    ...GROUND, type: 'grad', faction: 'pampalona', kind: 'ground', label: 'PiM142 MORAS', armor: 'soft', role: 'artillery',
    lamps: [0.85, 1.12, 3.62],
    mass: 10900, health: 650, half: [1.22, 0.95, 3.55], ride: 1.7,
    wheels: axles(1.0, [2.25, -1.3, -2.6], 1), wheelRadius: 0.58, suspRest: 0.5, suspSag: 0.16,
    engineForce: 30000, brakeForce: 62000, maxSpeed: 22, reverseSpeed: 7, grip: 1.25, lateralGrip: 0.56, maxSteer: 0.5,
    seats: [{ role: 'driver', pos: [0.62, 2.2, 2.4] }, { role: 'gunner', pos: [-0.62, 2.2, 2.4] }, { role: 'commander', pos: [0, 2.2, 2.4] }],
    mounts: [{
      seat: 1, fallbackSeat: 0, weapon: 'gmlrs6', pos: [0, 1.72, -3.0], trunnion: [0, 0, 0], barrel: 4.15, turnRate: 0.5,
      yawMin: -1.6, yawMax: 1.6, pitchMin: 0.12, pitchMax: 1.0,
      muzzles: [0.33, 0, -0.33].flatMap((x) => [0.32, 0.66].map((y) => [x, y, 0])),
    }],
    camDist: 13, camHeight: 5.2, crashDamage: 4,
  },
  pim109a7: {
    ...TRACKED, type: 'howitzer', faction: 'pampalona', kind: 'ground', label: 'PiM109A7 CRUSADER', armor: 'light', role: 'artillery',
    lamps: [1.2, 1.32, 3.32],
    mass: 11000, health: 1300, half: [1.6, 0.58, 3.25], ride: 1.08,
    wheels: tracks(1.33, [-2.45, 0, 2.45]), wheelRadius: 0.33, suspRest: 0.42, suspSag: 0.13,
    engineForce: 48000, brakeForce: 100000, maxSpeed: 11, turnRate: 0.75,
    seats: [{ role: 'driver', pos: [0.75, 1.3, 2.4] }, { role: 'gunner', pos: [-0.6, 2.1, -0.9] }, { role: 'commander', pos: [0.65, 2.45, -0.7] }],
    mounts: [
      { seat: 1, fallbackSeat: 0, weapon: 'm284', pos: [0, 2.3, -0.85], trunnion: [0, 0.12, 1.7], barrel: 6.0, turnRate: 0.35, pitchMin: -0.05, pitchMax: 1.2 },
      { seat: 2, weapon: 'm2hb', parent: 0, pos: [0.7, 3.42, -1.0], trunnion: [0, 0, 0.12], barrel: 1.1, turnRate: 2.4, pitchMin: -0.25, pitchMax: 0.9 },
    ],
    camDist: 14, camHeight: 5.2,
  },
  pha64: {
    ...NO_DRIVE, type: 'attackheli', faction: 'pampalona', kind: 'heli', label: 'PHA-64 ATHABAS', armor: 'heli', role: 'heli',
    mass: 3200, health: 780, half: [0.95, 1.5, 5.2], ride: 1.52, maxSpeed: 44, turnRate: 1.35, padRadius: 7.5,
    // Tandem: the pilot sits behind and above the co-pilot / gunner.
    seats: [{ role: 'driver', pos: [0, 1.62, 1.55] }, { role: 'gunner', pos: [0, 1.3, 3.3] }],
    mounts: [
      { seat: 0, weapon: 'hydra70', pos: [0, 1.2, 0.9], barrel: 1.0, turnRate: 0, muzzles: [[1.6, 0.05, 0], [-1.6, 0.05, 0]] },
      { seat: 1, fallbackSeat: 0, weapon: 'hellfire', pos: [0, 1.2, 0.9], barrel: 0.9, turnRate: 0, muzzles: [[2.4, -0.2, 0], [-2.4, -0.2, 0]] },
      // M230 chin gun on its own gimbal under the nose: the gunner slews it with his sight; alone, the pilot does.
      { seat: 1, fallbackSeat: 0, weapon: 'm230', pos: [0, 0.6, 3.05], trunnion: [0, -0.12, 0.15], barrel: 1.75, turnRate: 1.7, yawMin: -1.5, yawMax: 1.5, pitchMin: -1.05, pitchMax: 0.2 },
    ],
    camDist: 17, camHeight: 5, crashDamage: 22,
  },
  phu72: {
    ...NO_DRIVE, type: 'transportheli', faction: 'pampalona', kind: 'heli', label: 'PHU-72 UTILITY HELO', armor: 'heli', role: 'airlift',
    mass: 3600, health: 700, half: [0.9, 1.3, 4.5], ride: 1.32, maxSpeed: 42, turnRate: 1.2, padRadius: 7.5,
    seats: [
      { role: 'driver', pos: [0.42, 1.2, 2.75] }, { role: 'passenger', pos: [-0.42, 1.2, 2.75] },
      ...pax([[0.48, 1.15, 1.35], [-0.48, 1.15, 1.35], [0.48, 1.15, 0.35], [-0.48, 1.15, 0.35], [0.48, 1.15, -0.65], [-0.48, 1.15, -0.65]]),
    ],
    mounts: [], camDist: 16, camHeight: 5, crashDamage: 22,
  },
  pht53k: {
    ...NO_DRIVE, type: 'heavyheli', faction: 'pampalona', kind: 'heli', label: 'PHT-53K GRAND MONARCH', armor: 'heli', role: 'airlift',
    mass: 14000, health: 1800, half: [1.75, 2.0, 10.5], ride: 2.02, maxSpeed: 40, turnRate: 0.75, padRadius: 14,
    seats: [
      { role: 'driver', pos: [0.65, 2.05, 8.05] }, { role: 'passenger', pos: [-0.65, 2.05, 8.05] },
      { role: 'gunner', pos: [1.1, 1.65, 6.55] }, { role: 'gunner', pos: [-1.1, 1.65, 6.55] },
      ...pax([4.9, 3.9, 2.9, 1.9, 0.9, -0.1, -1.1, -2.1, -3.1, -4.1].flatMap((z) => [[1.05, 1.55, z], [-1.05, 1.55, z]])),
    ],
    mounts: [
      { seat: 2, weapon: 'gau21', pos: [1.62, 2.3, 6.55], trunnion: [0, 0, 0.1], barrel: 1.1, turnRate: 2.5, yawMin: 0.35, yawMax: 2.6, pitchMin: -0.9, pitchMax: 0.3 },
      { seat: 3, weapon: 'gau21', pos: [-1.62, 2.3, 6.55], trunnion: [0, 0, 0.1], barrel: 1.1, turnRate: 2.5, yawMin: -2.6, yawMax: -0.35, pitchMin: -0.9, pitchMax: 0.3 },
    ],
    camDist: 34, camHeight: 10, crashDamage: 22,
  },
  phut60: {
    ...NO_DRIVE, type: 'transportheli', faction: 'pampalona', kind: 'heli', label: 'PHUT-60 RAVEN', armor: 'heli', role: 'airlift',
    mass: 5000, health: 900, half: [1.1, 1.5, 5.0], ride: 1.52, maxSpeed: 42, turnRate: 1.05, padRadius: 9,
    seats: [
      { role: 'driver', pos: [0.45, 1.68, 3.35] }, { role: 'passenger', pos: [-0.45, 1.68, 3.35] },
      { role: 'gunner', pos: [0.75, 1.45, 2.05] }, { role: 'gunner', pos: [-0.75, 1.45, 2.05] },
      ...pax([[0.55, 1.4, 0.75], [-0.55, 1.4, 0.75], [0.55, 1.4, -0.25], [-0.55, 1.4, -0.25], [0.55, 1.4, -1.25], [-0.55, 1.4, -1.25], [0.55, 1.4, -2.0], [-0.55, 1.4, -2.0]]),
    ],
    mounts: [
      { seat: 2, weapon: 'm240', pos: [1.2, 1.95, 2.05], trunnion: [0, 0, 0.1], barrel: 0.9, turnRate: 2.5, yawMin: 0.35, yawMax: 2.6, pitchMin: -0.9, pitchMax: 0.3 },
      { seat: 3, weapon: 'm240', pos: [-1.2, 1.95, 2.05], trunnion: [0, 0, 0.1], barrel: 0.9, turnRate: 2.5, yawMin: -2.6, yawMax: -0.35, pitchMin: -0.9, pitchMax: 0.3 },
    ],
    camDist: 20, camHeight: 6, crashDamage: 22,
  },
  pha1z: {
    ...NO_DRIVE, type: 'gunship', faction: 'pampalona', kind: 'heli', label: 'PHA-1Z SEAL', armor: 'heli', role: 'heli',
    mass: 3400, health: 820, half: [0.85, 1.4, 4.9], ride: 1.42, maxSpeed: 46, turnRate: 1.35, padRadius: 7.5,
    seats: [{ role: 'driver', pos: [0, 1.58, 1.55] }, { role: 'gunner', pos: [0, 1.25, 3.3] }],
    mounts: [
      { seat: 0, weapon: 'hydra70', pos: [0, 1.25, 0.75], barrel: 1.0, turnRate: 0, muzzles: [[1.45, 0.03, 0], [-1.45, 0.03, 0]] },
      { seat: 1, fallbackSeat: 0, weapon: 'hellfire', pos: [0, 1.25, 0.75], barrel: 0.9, turnRate: 0, muzzles: [[2.05, -0.29, 0], [-2.05, -0.29, 0]] },
      { seat: 1, fallbackSeat: 0, weapon: 'm197', pos: [0, 0.55, 4.55], trunnion: [0, -0.1, 0.12], barrel: 1.3, turnRate: 1.8, yawMin: -1.6, yawMax: 1.6, pitchMin: -0.9, pitchMax: 0.3 },
      { seat: 1, fallbackSeat: 0, weapon: 'aim9', pos: [0, 1.35, 0.75], barrel: 1.2, turnRate: 0, muzzles: [[2.62, 0.03, 0], [-2.62, 0.03, 0]] },
    ],
    camDist: 17, camHeight: 5, crashDamage: 22,
  },
  pharec6: {
    ...NO_DRIVE, type: 'reconheli', faction: 'pampalona', kind: 'heli', label: 'PHAREC-6 SMALL EAGLE', armor: 'heli', role: 'airlift', observer: true,
    mass: 1400, health: 420, half: [0.75, 1.0, 3.1], ride: 1.02, maxSpeed: 46, turnRate: 1.7, padRadius: 6,
    seats: [{ role: 'driver', pos: [0.33, 1.08, 1.2] }, { role: 'passenger', pos: [-0.33, 1.08, 1.2] }, ...pax([[0.3, 1.08, 0.2], [-0.3, 1.08, 0.2]])],
    mounts: [
      { seat: 0, weapon: 'm134', pos: [0, 0.95, 0.4], barrel: 0.8, turnRate: 0, muzzles: [[1.05, 0, 0.3], [-1.05, 0, 0.3]] },
      { seat: 0, weapon: 'hydra7', pos: [0, 0.95, 0.4], barrel: 0.6, turnRate: 0, muzzles: [[1.45, -0.05, 0], [-1.45, -0.05, 0]] },
    ],
    camDist: 13, camHeight: 4.2, crashDamage: 20,
  },
  pan10: {
    ...NO_DRIVE, type: 'strikejet', faction: 'pampalona', kind: 'jet', label: 'PAN-10 COLT', armor: 'jet', role: 'jet',
    mass: 10500, health: 820, half: [1.6, 0.7, 6.0], ride: 1.68, maxSpeed: 90, turnRate: 0.38, padRadius: 7.5,
    wheels: [{ x: -0.25, z: 4.5, steer: true }, { x: 1.6, z: -0.45 }, { x: -1.6, z: -0.45 }],
    wheelRadius: 0.36, suspRest: 0.35, suspSag: 0.1, suspDamp: 0.6, brakeForce: 32000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.35, rolling: 0.03,
    flight: { stall: 33, thrust: 6.8, pitchRate: 1.2, rollRate: 2.3, yawRate: 0.38 },
    seats: [{ role: 'driver', pos: [0, 1.7, 3.5] }],
    mounts: [
      { seat: 0, weapon: 'gau8', pos: [0, 1.55, 6.0], barrel: 0.35, turnRate: 0 },
      { seat: 0, weapon: 'hydra70', pos: [0, 1.25, 0.6], barrel: 1.0, turnRate: 0, muzzles: [[2.45, -0.3, 0], [-2.45, -0.3, 0], [3.25, -0.27, 0], [-3.25, -0.27, 0]] },
      { seat: 0, weapon: 'mk82', pos: [0, 1.25, 0], barrel: 0, turnRate: 0, muzzles: [[1.7, -0.3, 0], [-1.7, -0.3, 0], [4.05, -0.22, 0], [-4.05, -0.22, 0]] },
      { seat: 0, weapon: 'agm88', pos: [0, 1.25, 0], barrel: 0.4, turnRate: 0, muzzles: [[1.2, -0.4, 0.4], [-1.2, -0.4, 0.4]] },
    ],
    camDist: 18, camHeight: 4.3, crashDamage: 30,
  },
  fp35: {
    ...NO_DRIVE, type: 'fighter', faction: 'pampalona', kind: 'jet', label: 'FP-35 TEMPEST II', armor: 'jet', role: 'jet',
    mass: 11000, health: 640, half: [1.6, 0.62, 5.8], ride: 1.92, maxSpeed: 118, turnRate: 0.48, padRadius: 8,
    wheels: [{ x: 0, z: 3.95, steer: true }, { x: 1.25, z: -0.85 }, { x: -1.25, z: -0.85 }],
    wheelRadius: 0.36, suspRest: 0.4, suspSag: 0.1, suspDamp: 0.6, brakeForce: 36000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.3, rolling: 0.03,
    flight: { stall: 38, thrust: 9.4, pitchRate: 1.7, rollRate: 3.3, yawRate: 0.48 },
    seats: [{ role: 'driver', pos: [0, 2.2, 3.3] }],
    mounts: [
      { seat: 0, weapon: 'gau22', pos: [0.75, 2.3, 2.2], barrel: 0.5, turnRate: 0 },
      // Internal bays: the doors open for the shot, the missiles and bombs drop clear of the belly.
      { seat: 0, weapon: 'aim120', pos: [0, 1.4, 0], barrel: 1.0, turnRate: 0, muzzles: [[0.5, 0, 0.6], [-0.5, 0, 0.6], [0.75, 0, -0.4], [-0.75, 0, -0.4]] },
      { seat: 0, weapon: 'gbu32', pos: [0, 1.35, 0], barrel: 0, turnRate: 0, muzzles: [[0.55, 0, -0.2], [-0.55, 0, -0.2]] },
    ],
    camDist: 19, camHeight: 4.8, crashDamage: 30,
  },
  fp22: {
    ...NO_DRIVE, type: 'fighter2', faction: 'pampalona', kind: 'jet', label: 'FP-22 TYRANT', armor: 'jet', role: 'jet',
    mass: 13000, health: 700, half: [1.9, 0.72, 8.4], ride: 2.2, maxSpeed: 130, turnRate: 0.58, padRadius: 10,
    wheels: [{ x: 0, z: 5.6, steer: true }, { x: 1.6, z: -1.25 }, { x: -1.6, z: -1.25 }],
    wheelRadius: 0.42, suspRest: 0.4, suspSag: 0.1, suspDamp: 0.6, brakeForce: 40000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.3, rolling: 0.03,
    flight: { stall: 40, thrust: 10.8, pitchRate: 2.0, rollRate: 3.8, yawRate: 0.58 },
    seats: [{ role: 'driver', pos: [0, 2.45, 5.5] }],
    mounts: [
      { seat: 0, weapon: 'm61', pos: [-1.25, 2.75, 3.3], barrel: 0.5, turnRate: 0 },
      { seat: 0, weapon: 'aim120', pos: [0, 1.55, 0], barrel: 1.0, turnRate: 0, muzzles: [[0.45, 0, 1.0], [-0.45, 0, 1.0], [0.8, 0, 0.2], [-0.8, 0, 0.2]] },
      { seat: 0, weapon: 'aim9', pos: [0, 1.8, 0], barrel: 1.0, turnRate: 0, muzzles: [[1.45, 0, 2.4], [-1.45, 0, 2.4]] },
    ],
    camDist: 22, camHeight: 5, crashDamage: 30,
  },
  fp16: {
    ...NO_DRIVE, type: 'fighter3', faction: 'pampalona', kind: 'jet', label: 'FP-16 COMBAT HAWK', armor: 'jet', role: 'jet',
    mass: 9500, health: 600, half: [1.5, 0.62, 6.3], ride: 1.88, maxSpeed: 125, turnRate: 0.55, padRadius: 8,
    wheels: [{ x: 0, z: 3.5, steer: true }, { x: 1.1, z: -0.9 }, { x: -1.1, z: -0.9 }],
    wheelRadius: 0.36, suspRest: 0.4, suspSag: 0.1, suspDamp: 0.6, brakeForce: 34000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.3, rolling: 0.03,
    flight: { stall: 38, thrust: 10.0, pitchRate: 2.0, rollRate: 4.0, yawRate: 0.5 },
    seats: [{ role: 'driver', pos: [0, 2.1, 3.4] }],
    mounts: [
      { seat: 0, weapon: 'm61', pos: [0.72, 2.2, 2.6], barrel: 0.5, turnRate: 0 },
      { seat: 0, weapon: 'aim9', pos: [0, 1.85, 0], barrel: 1.2, turnRate: 0, muzzles: [[4.3, 0, -1.4], [-4.3, 0, -1.4]] },
      { seat: 0, weapon: 'aim120', pos: [0, 1.85, 0], barrel: 1.1, turnRate: 0, muzzles: [[3.25, -0.42, -1.1], [-3.25, -0.42, -1.1]] },
    ],
    camDist: 19, camHeight: 4.8, crashDamage: 30,
  },
  pan1k: {
    ...NO_DRIVE, type: 'lightattack', faction: 'pampalona', kind: 'jet', label: 'PAN-1K SKY INCURSOR II', armor: 'jet', role: 'jet',
    mass: 5500, health: 520, half: [1.0, 0.75, 4.7], ride: 1.95, maxSpeed: 72, turnRate: 0.45, padRadius: 8,
    // Taildragger: the mains ahead of the centre of mass, a steerable tail wheel.
    wheels: [{ x: 0, z: -4.3, steer: true }, { x: 1.45, z: 1.55 }, { x: -1.45, z: 1.55 }],
    wheelRadius: 0.4, suspRest: 0.35, suspSag: 0.1, suspDamp: 0.6, brakeForce: 22000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.35, rolling: 0.03,
    flight: { stall: 24, thrust: 6.2, pitchRate: 1.4, rollRate: 2.2, yawRate: 0.45 },
    seats: [{ role: 'driver', pos: [0, 2.15, 0.95] }],
    mounts: [
      { seat: 0, weapon: 'gau19', pos: [0, 1.45, 0.6], barrel: 1.1, turnRate: 0, muzzles: [[2.2, -0.15, 0], [-2.2, -0.15, 0]] },
      { seat: 0, weapon: 'apkws', pos: [0, 1.45, 0.3], barrel: 0.9, turnRate: 0, muzzles: [[3.1, -0.12, 0], [-3.1, -0.12, 0], [3.9, -0.1, 0], [-3.9, -0.1, 0]] },
      { seat: 0, weapon: 'mk82', pos: [0, 1.45, 0.2], barrel: 0, turnRate: 0, muzzles: [[4.7, -0.15, 0], [-4.7, -0.15, 0]] },
    ],
    camDist: 16, camHeight: 4.2, crashDamage: 30,
  },
  pan27j: {
    ...NO_DRIVE, type: 'transportplane', faction: 'pampalona', kind: 'jet', label: 'PAN-27J TRANSPORT', armor: 'jet', role: 'airlift', cargoVehicles: 1, accessZ: -7.4,
    // Same hold as the Il-212 (floor, ramp hinge, colliders): troops and a light vehicle use the ramp the same way.
    mass: 14500, health: 1050, half: [1.65, 1.5, 12.0], ride: 2.85, maxSpeed: 95, turnRate: 0.35, padRadius: 14, wingHalf: 12,
    colliders: [[-1.75, 1.75, 0.95, 1.43, -3.6, 9.4], [-1.6, 1.6, 1.3, 4.45, 9.4, 12.5], [1.5, 1.8, 1.43, 4.5, -6.6, 9.4], [-1.8, -1.5, 1.43, 4.5, -6.6, 9.4],
      [-1.8, 1.8, 4.15, 4.6, -7.4, 9.4], [-1.3, 1.3, 3.35, 4.6, -12.4, -7.4]],
    rampDeck: { hinge: -3.6, floor: 1.45, length: 3.6, front: 8.6, hw: 1.35 },
    wheels: [{ x: 0, z: 9.5, steer: true }, { x: 1.9, z: -0.7 }, { x: -1.9, z: -0.7 }],
    wheelRadius: 0.45, suspRest: 0.4, suspSag: 0.1, suspDamp: 0.6, brakeForce: 90000, grip: 1.2, lateralGrip: 0.6, maxSteer: 0.3, rolling: 0.03,
    flight: { stall: 28, thrust: 9.6, pitchRate: 1.0, rollRate: 1.5, yawRate: 0.35, assisted: true, maxBank: 0.75 },
    seats: [
      { role: 'driver', pos: [0.55, 2.92, 10.2] }, { role: 'passenger', pos: [-0.55, 2.92, 10.2] },
      ...pax([7.6, 6.5, 5.4, 4.3, 3.2, 2.1, 1.0, -0.1].flatMap((z) => [[1.12, 1.9, z], [-1.12, 1.9, z]])),
    ],
    mounts: [], camDist: 32, camHeight: 9, crashDamage: 30,
  },
};
Object.assign(VEHICLE_DEFS, PAMPALONA_DEFS);

/** Converts authoring coordinates into body-local ones and derives seat → mount tables. */
function normalize(def) {
  const r = def.ride;
  const gy = (p) => (p ? [p[0], p[1] - r, p[2]] : p);
  def.seats = def.seats.map((s) => ({ ...s, pos: gy(s.pos) }));
  // Compound hull (a hollow hold a vehicle can drive into): boxes [x0, x1, y0, y1, z0, z1] in ground coordinates
  // become body-local { c: centre, h: half extents }.
  if (def.colliders) def.colliders = def.colliders.map((b) => b.c ? b : ({ c: [(b[0] + b[1]) / 2, (b[2] + b[3]) / 2 - r, (b[4] + b[5]) / 2], h: [Math.abs(b[1] - b[0]) / 2, (b[3] - b[2]) / 2, Math.abs(b[5] - b[4]) / 2] }));
  def.mounts = def.mounts.map((m) => ({ turnRate: 0, pitchMin: -1.4, pitchMax: 1.4, trunnion: [0, 0, 0], barrel: 1, ...m, pos: m.pos ? gy(m.pos) : undefined }));
  for (const m of def.mounts) {
    if (m.coax !== undefined) {
      const p = def.mounts[m.coax];
      m.pos = p.pos; m.trunnion = p.trunnion; m.turnRate = p.turnRate;
    }
  }
  // Ray origin height: wheel hub at wheelRadius when the spring is at its rest sag.
  const rayY = def.suspRest + def.wheelRadius - def.suspSag - r;
  def.wheels = def.wheels.map((w) => ({ steer: false, driven: def.kind === 'ground', ...w, pos: [w.x, rayY, w.z] }));
  def.seatMounts = def.seats.map((_, i) => def.mounts.map((m, k) => (m.seat === i ? k : -1)).filter((k) => k >= 0));
  // Crew weapons fall back to another seat (the driver) while their own seat is empty.
  def.fallbackFrom = def.seats.map((_, i) => {
    const m = def.mounts.find((mm) => mm.fallbackSeat === i);
    return m ? m.seat : -1;
  });
  def.seatMountsFallback = def.seats.map((_, i) => def.mounts.map((m, k) => (m.seat === i || m.fallbackSeat === i ? k : -1)).filter((k) => k >= 0));
  def.passengers = def.seats.filter((s) => s.role === 'passenger').length;
  def.riders = def.seats.filter((s) => s.role === 'rider').length;
  // Troop compartments (four or more passenger seats: APCs, IFVs, truck beds, helicopter cabins, cargo holds) seat
  // their passengers on benches along the walls, facing across; cars keep forward-facing seats.
  // Dedicated troop door: armoured carriers, truck beds and cargo aircraft load and unload through the rear (doors,
  // tailgate or ramp), which opens before anyone climbs in or out; cars and helicopter cabins use the side doors.
  if (def.rearAccess === undefined) def.rearAccess = def.passengers >= 4 && (def.kind === 'ground' || def.type === 'transportplane' || def.type === 'heavyheli');
  const frontZ = def.seats[0] ? def.seats[0].pos[2] : 0;
  for (const s of def.seats) s.front = s.role === 'passenger' && Math.abs(s.pos[2] - frontZ) < 1.2; // beside the driver / pilot
  if (def.passengers >= 4) for (const s of def.seats) if (s.role === 'passenger' && !s.front && s.face === undefined && Math.abs(s.pos[0]) > 0.25) s.face = s.pos[0] > 0 ? -Math.PI / 2 : Math.PI / 2;
  // Crew seats inside a traversing turret ride round with it (turned-out crews, hatches).
  const turret = def.mounts.findIndex((m) => m.parent === undefined && m.coax === undefined && m.turnRate > 0 && m.pos);
  def.seats.forEach((s) => {
    s.turret = turret >= 0 && def.kind === 'ground' && !def.static && (s.role === 'gunner' || s.role === 'commander') && s.pos[1] > def.half[1] - 0.15 ? turret : -1;
  });
  // Articulated trailer, authored in the tractor's ground coordinates with the trailer straight behind: the hitch,
  // the trailer axle's z, its wheel radius, its collider box and its rear end. Derived: the body-local hitch, the
  // wheelbase hitch → axle, and everything else relative to the hitch (the trailer's own frame).
  if (def.trailer) {
    const T = def.trailer, [, hy, hz] = T.hitch;
    T.hl = gy(T.hitch);
    T.L = hz - T.axle;
    T.wy = T.wheelR - hy;
    T.c = [T.center[0], T.center[1] - hy, T.center[2] - hz];
    T.extra = Math.max(0, -T.rear - def.half[2]);
    T.maxAngle = T.maxAngle ?? 1.0;
  }
  def.padRadius = def.padRadius || Math.hypot(def.half[0], def.half[2]) * 0.92 + 0.6;
  def.rolling = def.rolling ?? 0.7;
  return def;
}
// `key` is the def's own id (model, interior, armour profile); `type` is its class, shared by both factions' equivalents
// (behaviour: archetypes, crews, logistics, special operations), so a Pampalona MBT is driven exactly like a T-90.
// MM1 parity row 28: the Torsa Mi-8 recon / SOF insertion helicopter (pairs PHAREC-6) — the Mi-8 airframe and its
// armour on the recon class (rooftop drops, fast rope). Display names come from src/data/naming-registry.ts.
VEHICLE_DEFS.mi8r = { ...VEHICLE_DEFS.transportheli, type: 'reconheli', label: 'MI-8 RECON/SOF HELO', observer: true, model: 'transportheli' };
for (const k in VEHICLE_DEFS) { VEHICLE_DEFS[k].key = k; normalize(VEHICLE_DEFS[k]); }
