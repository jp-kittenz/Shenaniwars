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
  constructor() {
    this.step = 0; this.has = 0;
    /** Place, turn, speed, spin. */
    this.v = new Float64Array(13);
  }
}

/** @param {any} R  the Rapier module, initialised */
export function quickBodies(R) {
  const B = R.RigidBody.prototype, V = R.VectorOps, buffer = R.scratchBuffer;
  if (B._quick || !buffer || !V) return;
  B._quick = true;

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
    if (k === undefined) k = b._known = new Known();
    if (k.step !== now) { k.step = now; k.has = 0; }
    return k;
  };
  const vector = (bit, at, ask) => function (out) {
    const k = known(this), v = k.v;
    if ((k.has & bit) === 0) { ask(this.rawSet, this.handle, buffer); v[at] = buffer[0]; v[at + 1] = buffer[1]; v[at + 2] = buffer[2]; k.has |= bit; }
    if (!out) return { x: v[at], y: v[at + 1], z: v[at + 2] };
    out.x = v[at]; out.y = v[at + 1]; out.z = v[at + 2];
    return out;
  };
  for (const name of Object.getOwnPropertyNames(B)) {
    const f = B[name];
    if (HARMLESS.has(name) || name[0] === '_' || typeof f !== 'function') continue;
    B[name] = function (a, b, c, d, e) { const k = this._known; if (k !== undefined) k.has = 0; return f.call(this, a, b, c, d, e); };
  }
  B.translation = vector(1, 0, (s, h, to) => s.rbTranslation(h, to));
  B.linvel = vector(4, 7, (s, h, to) => s.rbLinvel(h, to));
  B.angvel = vector(8, 10, (s, h, to) => s.rbAngvel(h, to));
  B.rotation = function (out) {
    const k = known(this), v = k.v;
    if ((k.has & 2) === 0) { this.rawSet.rbRotation(this.handle, buffer); v[3] = buffer[0]; v[4] = buffer[1]; v[5] = buffer[2]; v[6] = buffer[3]; k.has |= 2; }
    if (!out) return { x: v[3], y: v[4], z: v[5], w: v[6] };
    out.x = v[3]; out.y = v[4]; out.z = v[5]; out.w = v[6];
    return out;
  };
}
