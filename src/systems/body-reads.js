// Fewer calls between the game and the physics engine, the same numbers.
//
// 1. Every vector handed to Rapier is a small object of its own inside the engine: made, registered for clean-up, used
//    once and freed. They are kept and filled anew instead.
// 2. A body is asked for its place, turn and speeds several times between two changes: after a step for the picture, at the
//    start of the next one for the wheels, again by the flight model. The answer is kept until the body is written to or the
//    world steps. (Rapier changes a body in no other way: contacts, joints and gravity act inside a step.)

/** The number of the current physics step: what bodies remember from another one is worth nothing. */
let now = 1;
export function stepped() { now++; }

/** Calls that change none of the four, or only read. Every other method of a body makes it forget. */
const HARMLESS = new Set(['constructor', 'translation', 'rotation', 'linvel', 'angvel', 'finalizeDeserialization', 'isValid', 'isSleeping', 'isMoving', 'isFixed', 'isKinematic', 'isDynamic',
  'isEnabled', 'bodyType', 'mass', 'effectiveInvMass', 'invMass', 'localCom', 'worldCom', 'invPrincipalInertia', 'principalInertia', 'principalInertiaLocalFrame', 'effectiveWorldInvInertia',
  'effectiveAngularInertia', 'numColliders', 'collider', 'linearDamping', 'angularDamping', 'gravityScale', 'velocityAtPoint', 'nextTranslation', 'nextRotation', 'dominanceGroup', 'isCcdEnabled', 'softCcdPrediction',
  'userForce', 'userTorque', 'additionalSolverIterations']);

class Known {
  constructor(handle) {
    this.step = 0; this.has = 0; this.asleep = false;
    /** The body's handle, in a list with something that is no number: read from a field or a list of numbers it would be a new object every time. */
    this.h = [handle, null];
    /** Place, turn, speed, spin. */
    this.v = new Float64Array(13);
  }
}

const PLACE = 1, TURN = 2, SPEED = 4, SPIN = 8, REST = 16;
let from = /** @type {any} */ (null);

/**
 * Place (0-2), turn (3-6), speed (7-9) and spin (10-12) of a body as plain numbers, for those who ask for every vehicle at
 * every step: `out.x` of an object is an object of its own once more. Take what is needed out of it before the body is
 * asked again after a change: it is the body's own list.
 * @param {any} body @returns {Float64Array}
 */
export function stateOf(body) {
  let k = body._known;
  if (k === undefined) k = body._known = new Known(body.handle);
  if (k.step !== now) { k.step = now; k.has = 0; }
  const v = k.v, B = from;
  if ((k.has & 15) !== 15) {
    const s = body.rawSet, h = k.h[0];
    if ((k.has & PLACE) === 0) { s.rbTranslation(h, B); v[0] = B[0]; v[1] = B[1]; v[2] = B[2]; }
    if ((k.has & TURN) === 0) { s.rbRotation(h, B); v[3] = B[0]; v[4] = B[1]; v[5] = B[2]; v[6] = B[3]; }
    if ((k.has & SPEED) === 0) { s.rbLinvel(h, B); v[7] = B[0]; v[8] = B[1]; v[9] = B[2]; }
    if ((k.has & SPIN) === 0) { s.rbAngvel(h, B); v[10] = B[0]; v[11] = B[1]; v[12] = B[2]; }
    k.has |= 15;
  }
  return v;
}

/** What each of the commonest changes touches; whether the body sleeps may change with any of them. Every other method of a body makes it forget all. */
const TOUCHES = /** @type {Record<string, number>} */ ({ applyImpulse: SPEED | REST, applyTorqueImpulse: SPIN | REST, applyImpulseAtPoint: SPEED | SPIN | REST, setLinvel: SPEED | REST, setAngvel: SPIN | REST,
  setTranslation: PLACE | REST, setRotation: TURN | REST });

/** @param {any} R  the Rapier module, initialised */
export function quickBodies(R) {
  const B = R.RigidBody.prototype, V = R.VectorOps, buffer = R.scratchBuffer;
  if (B._quick || !buffer || !V) return;
  B._quick = true; from = buffer;

  const make = V.intoRaw, spare = /** @type {any[]} */ ([]);
  // (one that the engine took for itself has no address left, and is not kept)
  const back = function () { if (this.out && this.__wbg_ptr) { this.out = false; spare.push(this); } };
  V.intoRaw = (a) => {
    if (spare.length === 0) { const r = make(a); r.free = back; r.out = true; return r; }
    const r = spare.pop();
    r.x = a.x; r.y = a.y; r.z = a.z; r.out = true;
    return r;
  };

  const known = (b) => {
    let k = b._known;
    if (k === undefined) k = b._known = new Known(b.handle);
    if (k.step !== now) { k.step = now; k.has = 0; }
    return k;
  };
  const vector = (bit, at, ask) => function (out) {
    const k = known(this), v = k.v;
    if ((k.has & bit) === 0) { ask(this.rawSet, k.h[0], buffer); v[at] = buffer[0]; v[at + 1] = buffer[1]; v[at + 2] = buffer[2]; k.has |= bit; }
    if (!out) return { x: v[at], y: v[at + 1], z: v[at + 2] };
    out.x = v[at]; out.y = v[at + 1]; out.z = v[at + 2];
    return out;
  };
  for (const name of Object.getOwnPropertyNames(B)) {
    const f = B[name], keeps = ~(TOUCHES[name] || 31);
    if (HARMLESS.has(name) || name[0] === '_' || typeof f !== 'function') continue;
    B[name] = function (a, b, c, d, e) { const k = this._known; if (k !== undefined) k.has &= keeps; return f.call(this, a, b, c, d, e); };
  }
  B.isSleeping = function () {
    const k = known(this);
    if ((k.has & REST) === 0) { k.asleep = this.rawSet.rbIsSleeping(k.h[0]); k.has |= REST; }
    return k.asleep;
  };
  // (a body or joint that comes or goes may wake its neighbours)
  const W = R.World.prototype;
  for (const name of Object.getOwnPropertyNames(W)) {
    if (!/^(create|remove)/.test(name)) continue;
    const f = W[name];
    W[name] = function (a, b, c, d) { now++; return f.call(this, a, b, c, d); };
  }
  B.translation = vector(PLACE, 0, (s, h, to) => s.rbTranslation(h, to));
  B.linvel = vector(SPEED, 7, (s, h, to) => s.rbLinvel(h, to));
  B.angvel = vector(SPIN, 10, (s, h, to) => s.rbAngvel(h, to));
  B.rotation = function (out) {
    const k = known(this), v = k.v;
    if ((k.has & TURN) === 0) { this.rawSet.rbRotation(k.h[0], buffer); v[3] = buffer[0]; v[4] = buffer[1]; v[5] = buffer[2]; v[6] = buffer[3]; k.has |= TURN; }
    if (!out) return { x: v[3], y: v[4], z: v[5], w: v[6] };
    out.x = v[3]; out.y = v[4]; out.z = v[5]; out.w = v[6];
    return out;
  };
}
