/**
 * Crew who die inside a vehicle stay inside it: slumped in their seats, moving with the hull (soldier-renderer.js
 * keepSeated). Taking that seat means moving the body first — the AI drags it straight out; the player gets
 * MOVE BODY (left and right, held together), then OUTSIDE (out onto the ground) or ASIDE (into a free seat).
 *
 * Also the dead man's last input: a driver killed at speed leaves the vehicle running — it loses control and
 * crashes, or (ground vehicles) goes round in circles until it runs dry or is knocked out; killed at a standstill
 * it just stays (frozen). A gunner killed mid-traverse leaves the turret spinning while its drive works.
 */
export class VehicleBodies {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    /** Player body prompt: 0 none, 1 MOVE BODY (hold both), 2 OUTSIDE / ASIDE. */
    this.stage = 0;
    this.hold = 0;
    this.stats = { kept: 0, outside: 0, aside: 0, crash: 0, circle: 0, frozen: 0, spin: 0 };
    game.bus.on('vehicle:bodySeat', (v, s, seat) => { if (!s.isPlayer) this.outside(v, seat); });
    // (cook-off, fire, blast: the bodies go with it; beyond repair, they stay with the hulk until it leaves)
    game.bus.on('vehicle:destroyed', (v) => { if (v.deathKind !== 'wreck') this.dropAll(v); });
    game.bus.on('vehicle:hulk', (v) => this.dropAll(v));
  }

  /**
   * A crewman dies in his seat (call before he leaves it). Leaves his body there and his last input running.
   * @returns {boolean} true when the body stays in the vehicle (no ragdoll)
   */
  onCrewDeath(s, v, seat) {
    if (!v || !v.alive) return false;
    const sd = v.def.seats[seat];
    this._deadHand(v, seat);
    if (!sd || sd.exterior) return false;   // riders on the deck fall off
    const R = this.game.soldierRenderer;
    const rec = R && R.keepSeated ? R.keepSeated(s, v) : null;
    if (!rec) return false;
    rec.seat = seat;
    (v.bodies || (v.bodies = new Array(v.seats.length).fill(null)))[seat] = rec;
    this.stats.kept++;
    return true;
  }

  _deadHand(v, seat) {
    const sd = v.def.seats[seat], c = v.controls;
    // the pilot killed in the air: it goes down (an aircraft never circles on a dead hand)
    if (seat === 0 && v.isAircraft && this.game.airCrash && this.game.airCrash.pilotDead(v)) { this.stats.aircraft = (this.stats.aircraft || 0) + 1; return; }
    if (seat === 0 && v.def.kind === 'ground' && !v.def.static) {
      const moving = Math.abs(v.speed) > 2 && (v.mobility ?? 1) > 0 && Math.abs(c.throttle) > 0.05;
      if (!moving) { this.stats.frozen++; return; }
      if (Math.random() < 0.35) {
        // circle of death: the wheel locked over, the throttle held down
        v.deadman = { kind: 'circle', thr: Math.sign(c.throttle) * Math.max(0.55, Math.abs(c.throttle)), steer: Math.random() < 0.5 ? -1 : 1, drift: 0, t: 0 };
        this.stats.circle++;
      } else {
        v.deadman = { kind: 'crash', thr: c.throttle, steer: c.steer, drift: (Math.random() - 0.5) * 0.8, t: 0 };
        this.stats.crash++;
      }
    }
    // the gunner's hand on the traverse
    if (sd && v.slew) for (let m = 0; m < v.def.mounts.length; m++) {
      if (v.operatorSeat(m) !== seat || v.def.mounts[m].yawMin !== undefined) continue;
      const r = v.slew[m];
      if (Math.abs(r) > 0.15) { (v.spin || (v.spin = new Float32Array(v.def.mounts.length)))[m] = r; this.stats.spin++; }
    }
  }

  /** Pulls the body in `seat` out onto the ground beside the vehicle. */
  outside(v, seat) {
    const rec = v.bodies && v.bodies[seat];
    if (!rec) return false;
    v.bodies[seat] = null;
    const p = { x: 0, y: 0, z: 0 };
    v.accessPoint(seat, p);
    const yaw = v.yaw + Math.PI / 2 + (Math.random() - 0.5);
    // (a little further out than the step-off point, clear of the hull)
    const ox = p.x - v.pos.x, oz = p.z - v.pos.z, l = Math.hypot(ox, oz) || 1;
    this.game.soldierRenderer.layOut(rec, p.x + ox / l * 0.8, p.z + oz / l * 0.8, yaw);
    this.stats.outside++;
    return true;
  }

  /** A free interior seat for a body (none: −1). */
  freeSeat(v, not) {
    for (let j = 0; j < v.seats.length; j++) if (j !== not && !v.seats[j] && !(v.bodies && v.bodies[j]) && !v.def.seats[j].exterior) return j;
    return -1;
  }

  /** Moves the body in `seat` into a free seat. */
  aside(v, seat) {
    const rec = v.bodies && v.bodies[seat], j = this.freeSeat(v, seat);
    if (!rec || j < 0) return false;
    const a = v.def.seats[seat].pos, b = v.def.seats[j].pos;
    this.game.soldierRenderer.shiftSeated(rec, b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    rec.sig = NaN;
    v.bodies[seat] = null; v.bodies[j] = rec; rec.seat = j;
    this.stats.aside++;
    return true;
  }

  dropAll(v) {
    if (!v.bodies) return;
    for (let i = 0; i < v.bodies.length; i++) if (v.bodies[i]) { this.game.soldierRenderer.dropSeated(v.bodies[i]); v.bodies[i] = null; }
  }

  /**
   * The player's prompt (every frame): hold MOVE BODY left and right together for a moment, then OUTSIDE / ASIDE.
   * @param {any} input
   */
  update(dt, input) {
    const p = this.game.player, v = p && p.alive ? p.vehicle : null;
    const blocked = !!(v && v.bodies && v.bodies[p.seat]);
    if (!blocked) { this.stage = 0; this.hold = 0; return; }
    if (this.stage === 0) this.stage = 1;
    if (this.stage === 1) {
      const both = !!(input.held.mbL && input.held.mbR);
      this.hold = both ? this.hold + dt : Math.max(0, this.hold - dt * 2);
      if (this.hold >= 0.8) { this.stage = 2; this.hold = 0; }
      return;
    }
    if (input.take('mbOut')) { this.outside(v, p.seat); this.stage = 0; }
    else if (input.take('mbAside') && this.aside(v, p.seat)) this.stage = 0;
  }

  /** Prompt state for the input layer. */
  ctx() {
    const p = this.game.player, v = p && p.vehicle;
    return this.stage ? { stage: this.stage, hold: this.hold / 0.8, canAside: !!v && this.freeSeat(v, p.seat) >= 0 } : null;
  }
}
