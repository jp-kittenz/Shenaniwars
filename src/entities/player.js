import * as THREE from 'three';
import { CONFIG } from '../core/config.js';
import { clamp, damp, angleDelta } from '../core/math.js';
import { MASK_LOS } from '../systems/physics.js';
import { FACTIONS } from './factions.js';
import { WEAPON_MODELS } from './models/weapon-models.js';
import { buildSoldierParts, mergeSkinned } from './models/soldier-model.js';
import { merge } from './models/kit.js';
import { BONE, RIG, holdWeapon, ik, limbMatrix } from './soldier-rig.js';
import { ballisticPitch } from './weapons.js';

const S = CONFIG.soldier;
const _look = { x: 0, y: 0 };
const _eye = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _pos = new THREE.Vector3();
const _v = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const _rh = new THREE.Vector3(), _lh = new THREE.Vector3(), _el = new THREE.Vector3(), _hd = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _W = new THREE.Matrix4(), _MAG = new THREE.Matrix4(), _T = new THREE.Matrix4();
const FP_FWD = new THREE.Vector3(0, 0, 1);
// First-person shoulders sit low and wide so only forearms and gloves enter the frame.
const SH_R = new THREE.Vector3(-0.21, -0.36, -0.06), SH_L = new THREE.Vector3(0.24, -0.38, 0.02);
const _hold = { reloadT: -1, empty: false, loaded: true, sprint: 0, low: 0, kick: 0, ads: 0, fp: true };
const _proj = new THREE.Vector3();
const _jf = new THREE.Vector3(), _ju = new THREE.Vector3(), _jl = new THREE.Vector3();

/**
 * Cursor flight instructor (War Thunder Mobile style): flies the jet so its nose comes onto the aim direction
 * (aimYaw / aimPitch, world). Rolls to put the cursor overhead and pulls toward it; near the nose it levels the wings
 * and trims with the rudder. Held bank buttons override the roll. Right down on the deck it will not dive steeply.
 * Writes the stick (c.pitch / c.roll / c.yaw) of the raw rate-commanded flight model.
 */
function instructor(v, c, aimYaw, aimPitch, lr, dt) {
  // Height over the highest ground of the next ~2.5 s of track (a dive toward a hillside counts the hill).
  const T = v.terrain, lv = v.vel;
  let gnd = Math.max(T.height(v.pos.x, v.pos.z), CONFIG.world.waterLevel);
  for (let s = 0.8; s <= 2.5; s += 0.85) gnd = Math.max(gnd, T.height(v.pos.x + lv.x * s, v.pos.z + lv.z * s));
  const alt = v.pos.y - v.def.ride - gnd, sink = Math.max(0, -v.vel.y), sp0 = Math.max(30, v.airspeed);
  // Ground-collision guard. Height a full-stick pull-out from this sink rate needs (measured: ~1.3-2 s of the sink,
  // longer the slower the jet) plus a margin: below it, pull out whatever the cursor says; held until clear (no
  // chatter). It only steps in at a real pull-out height, not whenever the jet points down.
  // (the sink the path is heading for: the nose leads it, so a nose already pointed steeply down counts at once)
  const fl = v.def.flight, q = v.quat;
  _jf.set(0, 0, 1).applyQuaternion(q); _ju.set(0, 1, 0).applyQuaternion(q); _jl.set(1, 0, 0).applyQuaternion(q);
  const sinkTo = Math.max(sink, -_jf.y * sp0);
  const need = sinkTo * (0.8 + 80 / sp0) + 20;
  const recover = v._gcas = alt < need || (!!v._gcas && alt < need + 30);
  // Steepest dive the cursor may command: the one the guard could still pull out of from here (a 50° dive from
  // 150 m at 90 m/s, anything from 200 m; only right down on the deck is it held shallow).
  const floor = recover ? 0.25 : Math.min(-0.08, -Math.asin(clamp((alt - 30) / (0.8 * sp0 + 80), 0, 1)));
  // (a pull-out goes straight up the current heading, wings level: not a roll toward a cursor off to the side)
  if (recover) aimYaw = Math.atan2(lv.x, lv.z);
  const ap = Math.max(aimPitch, floor), cp = Math.cos(ap);
  const Tx = Math.sin(aimYaw) * cp, Ty = Math.sin(ap), Tz = Math.cos(aimYaw) * cp;
  const tx = -(Tx * _jl.x + Ty * _jl.y + Tz * _jl.z), ty = Tx * _ju.x + Ty * _ju.y + Tz * _ju.z, tz = Tx * _jf.x + Ty * _jf.y + Tz * _jf.z;
  const off = Math.acos(clamp(tz, -1, 1));
  const av = v.body.angvel();
  const rollRate = av.x * _jf.x + av.y * _jf.y + av.z * _jf.z, pitchRate = -(av.x * _jl.x + av.y * _jl.y + av.z * _jl.z);
  // Roll: toward the cursor (overhead) when it is well off the nose, wings level as it comes onto the nose.
  const w = clamp((off - 0.08) / 0.4, 0, 1);
  // (a cursor below the nose is reached by banking toward its side and pushing, not by rolling inverted; only a
  // cursor far behind and below gets the roll-over-and-pull)
  // A cursor well round to the side at about the same height: a level banked turn (bank grows with the heading change,
  // up to ~70°), the direction chosen from the world heading and held through it (a cursor nearly behind otherwise
  // flipped sides as the aircraft rolled, and the wings rocked instead of turning).
  // (bank right positive, full range: past 90° and inverted are told apart by the up vector)
  const bankNow = Math.atan2(_jl.y, _ju.y), dh = Math.atan2(Math.sin(aimYaw - Math.atan2(_jf.x, _jf.z)), Math.cos(aimYaw - Math.atan2(_jf.x, _jf.z)));
  const flatTurn = Math.abs(dh) > 0.45 && Math.abs(Ty) < 0.6 && Math.abs(_jf.y) < 0.8 && !recover;
  let rollToT;
  if (flatTurn) {
    const side = Math.abs(dh) > 2.7 && v._tside ? v._tside : dh > 0 ? -1 : 1;
    v._tside = side;
    // Bank to split the pull between "round" and "up/down": a nose above the cursor's height steepens the bank,
    // one below it shallows it, so the turn holds its height instead of climbing away.
    const h = clamp(Math.abs(dh) * 1.2, 0.3, 1), vErr = clamp((Math.asin(Ty) - Math.asin(clamp(_jf.y, -1, 1))) * 2, -1, 1);
    v._tturn = [h, vErr];
    rollToT = side * clamp(Math.atan2(h, vErr), 0.5, 1.45) - bankNow;
  } else {
    v._tside = 0;
    rollToT = ty < 0 && off < 1.3 ? Math.atan2(tx, -ty) * 0.6 : Math.atan2(tx, ty);
  }
  const level = -_jl.y; // (right wing up → roll right)
  const rollErr = w * rollToT + (1 - w) * level;
  const rollT = lr !== 0 && !recover ? lr : clamp(rollErr * 1.8 - rollRate * 0.85, -0.9, 0.9);
  // Pitch: pull toward the cursor once the lift vector points at it; push down for a cursor below the nose.
  // (in a level turn: pull by what the bank can turn into "round" plus "up", never a push)
  const ab = Math.min(Math.abs(bankNow), Math.PI / 2);
  const pe = flatTurn ? Math.max(0.05, (v._tturn[0] * Math.sin(ab) + v._tturn[1] * Math.cos(ab)) * 0.55) : Math.atan2(ty, Math.max(tz, 0.05));
  // (roll first, then pull: pulling before the bank is set turns a turn into a loop)
  const aligned = lr !== 0 ? 1 : clamp(1.15 - Math.abs(rollToT) * w * 1.3, 0.08, 1);
  // (the pull is limited by airspeed: no snapping round at the stall)
  const sp = v.airspeed, pullMax = recover ? 1 : clamp((sp - fl.stall * 0.9) / (fl.stall * 1.2), 0.25, 0.9);
  const pitchT = -clamp((pe * 2.3 - pitchRate * 0.6) * (recover ? 1 : aligned), -0.85, pullMax);
  // Rudder: fine aiming near the nose.
  const yawT = off < 0.35 ? -clamp(Math.atan2(tx, tz) * 1.6, -0.45, 0.45) : 0;
  // The stick moves at a hand's pace (no snapping from one stop to the other); a pull-out gets it at once.
  const k = recover ? 1 : 1 - Math.exp(-10 * dt);
  c.roll += (rollT - c.roll) * k; c.pitch += (pitchT - c.pitch) * k; c.yaw += (yawT - c.yaw) * k;
}

/**
 * Translates input into the player soldier's actions (on foot and in every
 * vehicle seat) and drives the camera: first person with a rigged view model,
 * chase / orbit cameras in vehicles, a flight camera for jets, and a death cam.
 */
export class PlayerController {
  /**
   * @param {import('../systems/game.js').Game} game
   * @param {import('./soldier.js').Soldier} soldier
   */
  constructor(game, soldier) {
    this.game = game;
    this.recoil = 0;
    this.kick = 0;
    this.shake = 0;
    this.adsT = 0;
    this.bob = 0;
    this.camYaw = 0;
    /** Seat view (inside / turned out) instead of the chase camera, the vehicle it shows, and seat-change easing. */
    this.seatViewOn = false;
    /** @type {any} */
    this._viewVeh = null;
    this._viewSeat = -1;
    this._seatBlend = 0;
    this._seatBlendFrom = new THREE.Vector3();
    this.camPitch = 0;
    /** Mount index of the vehicle weapon the player operates this frame (-1 = none). */
    this.mount = -1;
    /** @type {import('./vehicle.js').Vehicle|null} */
    this.nearVehicle = null;
    /** Current missile lock target (aircraft) for homing weapons. */
    this.lock = null;
    this.lockTime = 0;
    /** Range to the artillery aim point (m), or 0. */
    this.artyRange = 0;
    /** Screen-space boresight (NDC) for fixed aircraft weapons, or null. */
    this.boresight = null;
    /** Cursor flight (jets): aim direction (world yaw / pitch), whether it is live, its screen position (NDC). */
    this.aimOn = false; this.aimYaw = 0; this.aimPitch = 0; this.aimCursor = null; this._aimVeh = null; this._steer = 0;
    this._deathCam = new THREE.Vector3();
    this._camPos = new THREE.Vector3();
    this._resupply = 0;
    /** Crate within reach (index into the logistics crates, -1 none). */
    this.nearCrate = -1;
    this._flashT = 0;
    this._triggerHeld = false;

    this.viewRoot = new THREE.Group();
    this.viewRoot.rotation.y = Math.PI;
    game.render.camera.add(this.viewRoot);
    this.flash = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 3.6, 1.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide }));
    this.flash.visible = false;
    this.flash.matrixAutoUpdate = false;
    this.viewRoot.add(this.flash);
    /** @type {Record<string, any>} view-model kits per faction */
    this._kits = {};
    this.s = soldier;
    this.setSoldier(soldier);

    game.bus.on('shake', (x, y, z, radius) => {
      const d = this._camPos.distanceTo(_v.set(x, y, z));
      this.shake = Math.max(this.shake, clamp(1.6 - d / (radius * 5), 0, 1));
    });
    game.bus.on('player:damaged', (amount) => { this.shake = Math.max(this.shake, clamp(amount / 60, 0.15, 0.6)); });
  }

  /** Switches control to another soldier (team change) and rebuilds the view model. */
  setSoldier(s) {
    this.s = s;
    const factionId = CONFIG.teams[s.team].faction;
    for (const k in this._kits) this._kits[k].root.visible = false;
    if (!this._kits[factionId]) this._kits[factionId] = this._buildKit(factionId, s.team);
    this.kit = this._kits[factionId];
  }

  /** Arms (sleeves + gloves) and the faction's weapons as separate meshes for the view model. */
  _buildKit(factionId, team) {
    const root = new THREE.Group();
    this.viewRoot.add(root);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    const bones = buildSoldierParts(factionId, team, 0);
    const mk = (geo) => {
      const m = new THREE.Mesh(geo, mat);
      m.matrixAutoUpdate = false;
      m.frustumCulled = false;
      root.add(m);
      return m;
    };
    const arms = {};
    for (const b of [BONE.UARM_L, BONE.FARM_L, BONE.UARM_R, BONE.FARM_R]) arms[b] = mk(mergeSkinned([bones[b]]));
    // Upper arms would fill the lower screen right in front of the camera; the forearms tell the story.
    arms[BONE.UARM_L].visible = false;
    arms[BONE.UARM_R].visible = false;
    const f = FACTIONS[factionId];
    const weapons = {};
    for (const id of new Set([...f.rifles, f.launcher])) {
      const g = WEAPON_MODELS[id].build(0);
      weapons[id] = { body: mk(merge(g.body, 0, false)), mag: mk(merge(g.mag, 0, false)) };
    }
    return { root, arms, weapons };
  }

  /** True while the camera is inside the player's head. */
  /** On foot, or looking from a vehicle seat: the player's own body is not drawn. */
  get firstPerson() { return this.s.alive && (!this.s.vehicle || this.seatViewOn); }

  /** Seat view on/off; keeps the vehicle's interior / hatch state in step. */
  _setSeatView(on) {
    const v = this.s.vehicle;
    if (this._viewVeh && this._viewVeh !== v) this._viewVeh.seatView = false;
    this.seatViewOn = !!(on && v);
    this._viewVeh = this.seatViewOn ? v : null;
    if (v) v.seatView = this.seatViewOn;
  }

  /** @param {number} dt */
  update(dt) {
    const g = this.game, s = this.s, input = g.input;
    input.consumeLook(_look);
    this.mount = -1;
    this.boresight = null;
    this.aimCursor = null;
    this.artyRange = 0;
    if (!s.alive) { s.moveX = s.moveZ = 0; this.nearVehicle = null; this.lock = null; if (this.seatViewOn) this._setSeatView(false); return; }
    if (this.seatViewOn && !s.vehicle) { this._setSeatView(false); this._viewSeat = -1; }
    const adsScale = 1 - 0.55 * this.adsT;
    if (s.vehicle) this._updateVehicle(dt, adsScale);
    else this._updateFoot(dt, adsScale);
  }

  _updateFoot(dt, adsScale) {
    const g = this.game, s = this.s, input = g.input;
    s.yaw -= _look.x * adsScale;
    s.pitch = clamp(s.pitch - _look.y * adsScale, -1.45, 1.45);
    this.lock = null;

    const w = s.weapon;
    const ads = input.ads && !w.reloading;
    this.adsT = damp(this.adsT, ads ? 1 : 0, 14, dt);
    const sprinting = input.sprint && !ads && !input.fire;
    s.sprinting = sprinting;
    s.alert = true;
    const speed = (sprinting ? S.sprintSpeed : S.walkSpeed) * (ads ? 0.55 : 1);
    const sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
    // forward = (sin, cos), right = (-cos, sin)
    s.moveX = (sy * input.moveY - cy * input.moveX) * speed;
    s.moveZ = (cy * input.moveY + sy * input.moveX) * speed;
    if (input.take('jump')) s.jump();
    if (input.take('reload') && w.startReload()) g.bus.emit('sound', 'reload');
    if (input.take('swap') && s.weapons.length > 1) { s.weaponIdx = (s.weaponIdx + 1) % s.weapons.length; this.kick = 0.6; }
    input.take('seat');

    // Contextual vehicle entry.
    this.nearVehicle = g.vehicles.nearestBoardable(s.pos, s.team, 7.5, (v) => !v.isAircraft || v.altitude < 2);
    // Doors, ramps and canopies of the vehicle at hand open / close on request.
    if (input.take('doors') && this.nearVehicle) this.nearVehicle.toggleDoors();
    input.take('hatch');
    // Weapon light (L): on / off; it lights the way but gives the bearer away at night.
    if (input.take('light') && g.flashlights) g.bus.emit('notice', g.flashlights.toggle() ? 'FLASHLIGHT ON' : 'FLASHLIGHT OFF');
    // Ramp aircraft: the cabin is boarded on foot, up the ramp; inside the hold the nearest free seat is taken. From
    // outside only the flight deck is entered.
    const nv = this.nearVehicle;
    let seatPick = -1;
    if (nv && nv.def.rampDeck) {
      if (nv.inHold(s.pos)) seatPick = nv.nearestFreeSeat(s.pos);
      else { seatPick = !nv.seats[0] ? 0 : !nv.seats[1] ? 1 : -2; }
    }
    const pressed = input.take('interact');
    const interact = pressed && nv;
    // Supply crates: within 4 m of a friendly crate (and no vehicle at hand), interact to rearm and patch up.
    const L = g.logistics;
    this.nearCrate = L && !nv ? L.nearestCrate(s.team, s.pos.x, s.pos.z, 4, null) : -1;
    if (pressed && !nv && this.nearCrate >= 0 && !L.useCrate(this.nearCrate, s)) g.bus.emit('notice', 'FULLY SUPPLIED');
    if (interact && seatPick === -2) g.bus.emit('notice', 'BOARD UP THE RAMP');
    if (interact && seatPick !== -2 && nv.enter(s, seatPick) >= 0) {
      this.camYaw = s.yaw;
      this.camPitch = 0;
      this.adsT = 0;
      return;
    }

    if (input.fire && !sprinting && (w.def.auto || !this._triggerHeld)) {
      s.eye(_eye);
      s.aimDir(_dir);
      const moving = s.speed > 1 ? 1.8 : 1;
      if (g.combat.fire(s, w, _eye, _dir, (ads ? 0.35 : 1.6) * moving * (s.grounded ? 1 : 2.5))) {
        const heavy = w.def.type === 'projectile';
        const rec = w.def.recoil || 0.0065;
        this.recoil += rec * (heavy ? 1 : 1.6);
        s.pitch = Math.min(1.45, s.pitch + rec);
        s.yaw += (Math.random() - 0.5) * rec * 0.9;
        this.kick = heavy ? 1.6 : 1;
        this._flashT = heavy ? 0 : 0.045;
      }
    }
    this._triggerHeld = input.fire;

  }

  _updateVehicle(dt, adsScale) {
    const g = this.game, s = this.s, input = g.input;
    const v = /** @type {import('./vehicle.js').Vehicle} */ (s.vehicle);
    const def = v.def, c = v.controls;
    this.nearVehicle = null;
    s.alert = true; s.sprinting = false;
    input.take('jump');
    const reload = input.take('reload');
    if (input.take('interact')) {
      this._setSeatView(false);
      v.exit(s);
      s.pitch = 0;
      this.adsT = 0;
      return;
    }
    if (input.take('doors')) v.toggleDoors();
    // Searchlight / headlights (L): on or off by hand (back to automatic when you get out).
    if (input.take('light') && v.visual.headlights) { v.lampManual = !v.visual.headlights.lit; g.bus.emit('notice', v.lampManual ? 'LIGHTS ON' : 'LIGHTS OFF'); }
    if (input.take('hatch')) v.toggleHatch(s.seat);
    if (input.take('view')) this._setSeatView(!this.seatViewOn);
    else if (this.seatViewOn && this._viewVeh !== v) this._setSeatView(true);
    if (input.take('seat')) v.switchSeat(s);
    if (input.take('swap')) {
      const m = v.cycleWeapon(s.seat);
      if (m >= 0) g.bus.emit('notice', v.weapons[m].def.name);
    }
    let mount = v.seatMount(s.seat);
    const pilot = s.seat === 0 && def.kind !== 'ground';
    const canAim = mount >= 0 && def.mounts[mount].turnRate > 0;
    this.adsT = damp(this.adsT, canAim && input.ads ? 1 : 0, 10, dt);

    if (pilot && def.kind === 'heli') {
      // Left thumb: cyclic (pitch/roll). Right thumb: yaw + collective.
      c.pitch = input.moveY; c.roll = input.moveX;
      c.yaw = -input.stickX; c.collective = input.stickY;
      s.yaw = v.yaw; s.pitch = 0;
    } else if (pilot) {
      if (this._aimVeh !== v) { this._aimVeh = v; this.aimOn = false; this._steer = 0; }
      // Jets (cursor flight): throttle slider; ◀ ▶ bank in the air and steer the nose wheel on the ground; in the
      // air a drag (or the mouse) moves the aim cursor and the instructor flies the nose onto it.
      c.throttle = input.throttleSet;
      const lr = ((input.bankR || input._kbR) ? 1 : 0) - ((input.bankL || input._kbL) ? 1 : 0);
      const airborne = v.grounded === 0 && v.altitude > 2.5;
      if (!airborne) {
        this.aimOn = false;
        // Nose-wheel steering, eased in and out (no snap to full lock).
        this._steer = (this._steer || 0) + clamp(-lr - (this._steer || 0), -2.5 * dt, 2.5 * dt);
        c.yaw = this._steer; c.roll = 0;
        // Rotation: at take-off speed with power up the nose comes up on its own.
        c.pitch = c.throttle > 0.5 && v.airspeed > def.flight.stall * 1.05 ? -0.6 : 0;
      } else {
        if (!this.aimOn) {
          // In the air: the cursor starts a little above the nose (keeps climbing away from the strip).
          v.forward(_fwd);
          this.aimYaw = Math.atan2(_fwd.x, _fwd.z); this.aimPitch = 0.16; // (~9° climb-out, not the rotation attitude)
          this.aimOn = true; this._steer = 0;
        }
        this.aimYaw -= _look.x * 0.9; this.aimPitch = clamp(this.aimPitch - _look.y * 0.9, -1.35, 1.35);
        instructor(v, c, this.aimYaw, this.aimPitch, lr, dt);
      }
      c.brake = false;
      s.yaw = v.yaw; s.pitch = 0;
    } else {
      s.yaw -= _look.x * adsScale;
      s.pitch = clamp(s.pitch - _look.y * adsScale, -1.2, 1.2);
      if (s.seat === 0) {
        c.throttle = input.moveY; c.steer = -input.moveX;
        c.brake = input.jumpHeld;
      }
    }
    this.mount = mount;
    if (mount < 0 && def.seats[s.seat].exterior) { this._riderFire(v, reload); return; }
    if (mount < 0) { this.lock = null; this._triggerHeld = input.fire; return; }
    const m = def.mounts[mount], w = v.weapons[mount], wdef = w.def;
    const cam = g.render.camera;
    cam.getWorldDirection(_dir);
    if (m.turnRate > 0) {
      // Converge the seat's weapon on what the crosshair is looking at.
      const reach = g.physics.castRay(cam.position.x, cam.position.y, cam.position.z, _dir.x, _dir.y, _dir.z, wdef.artillery ? wdef.range : 450, MASK_LOS, v.body).toi;
      _v.copy(cam.position).addScaledVector(_dir, Math.max(reach, 25));
      const pp = m.coax !== undefined ? def.mounts[m.coax] : m;
      _pos.set(pp.pos[0], pp.pos[1], pp.pos[2]).applyQuaternion(v.quat).add(v.pos);
      const dx = _v.x - _pos.x, dy = _v.y - _pos.y, dz = _v.z - _pos.z, flat = Math.hypot(dx, dz);
      let pitch = Math.atan2(dy, flat);
      if (wdef.artillery) {
        const p = ballisticPitch(flat, dy, /** @type {number} */ (wdef.speed), /** @type {number} */ (wdef.gravity), false);
        pitch = Number.isNaN(p) ? 0.78 : p;
        this.artyRange = Math.round(flat);
      }
      const seatOf = v.operatorSeat(mount);
      v.aimYaw[seatOf] = Math.atan2(dx, dz);
      v.aimPitch[seatOf] = pitch;
    }
    // Missile lock: the enemy aircraft nearest the crosshair / boresight.
    if (wdef.homing === 'air') this._updateLock(v, mount, dt); else this.lock = null;
    if (m.turnRate === 0 && pilot) this._boresight(v, mount);
    if (input.fire && (wdef.auto || !this._triggerHeld)) {
      v.getMuzzle(mount, _pos, _v);
      const lock = this.lock && this.lockTime > 0.8 ? this.lock : null;
      if (g.combat.fire(s, w, _pos, _v, 1, { vehicle: v, mount, lock })) {
        this.shake = Math.max(this.shake, wdef.type === 'projectile' ? 0.35 : 0.06);
      } else if (wdef.homing === 'air' && !lock && !this._triggerHeld) g.bus.emit('notice', 'NO LOCK');
    }
    this._triggerHeld = input.fire;
  }

  /**
   * Riding on a hull: free look, and the personal weapon can be fired toward
   * the crosshair (much less steady while the vehicle moves).
   */
  _riderFire(v, reload) {
    const g = this.game, s = this.s, input = g.input, w = s.weapon;
    this.lock = null;
    if (reload && w.startReload()) g.bus.emit('sound', 'reload');
    if (input.take('swap') && s.weapons.length > 1) s.weaponIdx = (s.weaponIdx + 1) % s.weapons.length;
    if (input.fire && (w.def.auto || !this._triggerHeld)) {
      const cam = g.render.camera;
      cam.getWorldDirection(_dir);
      const reach = g.physics.castRay(cam.position.x, cam.position.y, cam.position.z, _dir.x, _dir.y, _dir.z, 400, MASK_LOS, v.body).toi;
      _v.copy(cam.position).addScaledVector(_dir, Math.max(reach, 20));
      s.eye(_eye);
      _dir.subVectors(_v, _eye).normalize();
      s.yaw = Math.atan2(_dir.x, _dir.z); s.pitch = Math.asin(clamp(_dir.y, -1, 1));
      const moving = 1.6 + Math.min(2.5, Math.abs(v.speed) * 0.25);
      if (g.combat.fire(s, w, _eye, _dir, moving)) { this.kick = 1; this._flashT = 0.045; }
    }
    this._triggerHeld = input.fire;
  }

  _updateLock(v, mount, dt) {
    const g = this.game, def = v.weapons[mount].def, range = def.lockRange || def.range;
    const cam = g.render.camera;
    if (def.homing !== 'air') { this.lock = null; return; }
    const fixed = v.def.mounts[mount].turnRate === 0;
    if (fixed) v.forward(_fwd); else cam.getWorldDirection(_fwd);
    const origin = fixed ? v.pos : cam.position;
    let best = null, bestDot = Math.cos(0.26);
    for (const o of g.vehicles.list) {
      if (!o.alive || !o.isAircraft || !o.occupied || o.team === this.s.team) continue;
      _v.subVectors(o.pos, origin);
      const d = _v.length();
      if (d > range || d < 30) continue;
      const dot = _v.dot(_fwd) / d;
      if (dot > bestDot) { bestDot = dot; best = o; }
    }
    if (best !== this.lock) { this.lock = best; this.lockTime = 0; if (best) g.bus.emit('sound', 'lock'); }
    else if (best) this.lockTime += dt;
  }

  /** Projects where a fixed weapon points onto the screen (aircraft gunsight). */
  _boresight(v, mount) {
    const cam = this.game.render.camera;
    v.getMuzzle(mount, _pos, _v);
    _proj.copy(_pos).addScaledVector(_v, 300).project(cam);
    this.boresight = _proj.z < 1 ? { x: _proj.x, y: _proj.y } : null;
  }

  /** Poses the first-person arms and weapon. */
  _poseViewModel(dt) {
    const s = this.s, w = s.weapon, kit = this.kit;
    const model = WEAPON_MODELS[w.id];
    const sway = Math.sin(this.bob) * 0.012 * (1 - this.adsT);
    _hold.reloadT = w.reloading ? w.reloadProgress : -1;
    _hold.empty = w.reloadEmpty;
    _hold.loaded = w.ammo > 0;
    _hold.sprint = s.sprinting && s.speed > 5 ? 1 : 0;
    _hold.low = 0;
    _hold.kick = Math.min(1, this.kick);
    _hold.ads = this.adsT;
    holdWeapon(model, _hold, _W, _MAG, _rh, _lh);
    // Bob and sway ride on top of the hold.
    _T.makeTranslation(sway, -Math.abs(sway) * 0.6, 0);
    _W.premultiply(_T); _MAG.premultiply(_T); _rh.applyMatrix4(_T); _lh.applyMatrix4(_T);
    const magState = _hold.reloadT >= 0
      ? (model.kind === 'launcher' ? (_hold.reloadT < 0.24 ? 'hidden' : 'shown') : (_hold.reloadT >= 0.36 && _hold.reloadT < 0.42 ? 'hidden' : 'shown'))
      : (model.kind === 'launcher' && w.ammo <= 0 ? 'hidden' : 'shown');
    for (const id in kit.weapons) {
      const e = kit.weapons[id], on = id === w.id;
      e.body.visible = on; e.mag.visible = on && magState === 'shown';
      if (on) { e.body.matrix.copy(_W); e.mag.matrix.copy(_MAG); }
    }
    for (const [sh, hand, ub, fb, side] of [[SH_L, _lh, BONE.UARM_L, BONE.FARM_L, 1], [SH_R, _rh, BONE.UARM_R, BONE.FARM_R, -1]]) {
      _pole.copy(sh).add(_v.set(side * 0.35, -0.5, -0.1));
      ik(sh, hand, RIG.upperArm, RIG.foreArm, _pole, _el, _hd);
      limbMatrix(sh, _el, FP_FWD, kit.arms[ub].matrix);
      limbMatrix(_el, _hd, FP_FWD, kit.arms[fb].matrix);
    }
    if (this._flashT > 0) {
      this._flashT -= dt;
      this.flash.visible = this._flashT > 0;
      this.flash.matrix.copy(_W).multiply(_T.makeTranslation(model.muzzle[0], model.muzzle[1], model.muzzle[2] + 0.06))
        .multiply(_T.makeRotationZ(Math.random() * 6.28));
    } else this.flash.visible = false;
  }

  /** Positions the camera; call after vehicles are interpolated and soldiers moved. */
  updateCamera(dt) {
    const g = this.game, s = this.s, cam = g.render.camera, terrain = g.map.terrain;
    this.recoil = damp(this.recoil, 0, 9, dt);
    this.kick = damp(this.kick, 0, 16, dt);
    this.shake = damp(this.shake, 0, 5, dt);
    let fov = g.render.baseFov;
    const showVM = s.alive && !s.vehicle;
    this.viewRoot.visible = showVM;
    for (const k in this._kits) this._kits[k].root.visible = showVM && this._kits[k] === this.kit;

    if (!s.alive) {
      // Death cam: drift up and look down at where we fell.
      this._deathCam.y += dt * 2.2;
      cam.position.lerp(_v.copy(this._deathCam).add(_pos.set(0, 6, -7)), 1 - Math.exp(-2 * dt));
      cam.lookAt(this._deathCam.x, this._deathCam.y - 4, this._deathCam.z);
    } else if (!s.vehicle) {
      this._deathCam.set(s.pos.x, s.pos.y + 1, s.pos.z);
      this.bob += s.speed * dt * (s.grounded ? 1.6 : 0);
      const bobY = Math.sin(this.bob * 2) * 0.035 * Math.min(1, s.speed / 4) * (1 - this.adsT);
      cam.position.set(s.pos.x, s.pos.y + S.eyeHeight + bobY, s.pos.z);
      cam.rotation.set(s.pitch + this.recoil, s.yaw + Math.PI, 0, 'YXZ');
      const zoom = s.weapon.def.zoom || 50;
      fov += (zoom - fov) * this.adsT;
      this._poseViewModel(dt);
    } else if (this.seatViewOn && s.vehicle === this._viewVeh) {
      // Seat view: from the occupant's eyes (turned out of the hatch for armour crews), easing between seats.
      const v = s.vehicle, def = v.def;
      this._deathCam.copy(v.pos);
      v.seatEye(s.seat, _pos);
      if (this._viewSeat !== s.seat) {
        if (this._viewSeat >= 0) { this._seatBlendFrom.copy(cam.position); this._seatBlend = 1; }
        this._viewSeat = s.seat;
      }
      if (this._seatBlend > 0) {
        this._seatBlend = Math.max(0, this._seatBlend - dt / 0.4);
        const k = this._seatBlend * this._seatBlend * (3 - 2 * this._seatBlend);
        _pos.lerp(this._seatBlendFrom, k);
      }
      cam.position.copy(_pos);
      if (s.seat === 0 && def.kind !== 'ground') {
        // Pilots look out along the airframe (it pitches and rolls with them).
        cam.quaternion.copy(v.quat).multiply(_flip);
      } else cam.rotation.set(s.pitch + this.recoil, s.yaw + Math.PI, 0, 'YXZ');
      fov -= 30 * this.adsT;
    } else {
      const v = s.vehicle, def = v.def;
      this._deathCam.copy(v.pos);
      const pilot = s.seat === 0 && def.kind !== 'ground';
      let yaw = s.yaw, pitch = s.pitch;
      this.aimCursor = null;
      if (pilot) {
        v.forward(_fwd);
        const noseYaw = def.kind === 'jet' ? Math.atan2(_fwd.x, _fwd.z) : v.yaw;
        const nosePitch = def.kind === 'jet' ? clamp(Math.asin(clamp(_fwd.y, -1, 1)), -0.9, 0.9) : 0;
        // The chase camera trails the airframe with a little lag so manoeuvres read well.
        // (cursor flight: the camera looks where the cursor points; the aircraft turns into the view)
        const aim = def.kind === 'jet' && this.aimOn;
        const tYaw = aim ? this.aimYaw : noseYaw, tPitch = aim ? clamp(this.aimPitch, -1.1, 1.1) : nosePitch;
        this.camYaw += angleDelta(this.camYaw, tYaw) * (1 - Math.exp(-(def.kind === 'jet' ? 6 : 4.5) * dt));
        this.camPitch += (tPitch - this.camPitch) * (1 - Math.exp(-5 * dt));
        yaw = this.camYaw; pitch = this.camPitch - 0.12;
      } else this.camYaw = yaw;
      const cp = Math.cos(pitch);
      _fwd.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
      const dist = def.camDist * (1 - this.adsT * 0.35);
      _pos.copy(v.pos).addScaledVector(_fwd, -dist);
      _pos.y += def.camHeight;
      const floor = Math.max(terrain.height(_pos.x, _pos.z), 0) + 0.8;
      if (_pos.y < floor) _pos.y = floor;
      cam.position.copy(_pos);
      _v.copy(v.pos).addScaledVector(_fwd, 30);
      _v.y += def.camHeight * 0.55;
      cam.lookAt(_v);
      if (pilot && def.kind === 'jet' && this.aimOn) {
        // The aim cursor on the screen: where the instructor is flying the nose to.
        const ac = Math.cos(this.aimPitch);
        cam.updateMatrixWorld();
        _proj.set(v.pos.x + Math.sin(this.aimYaw) * ac * 600, v.pos.y + Math.sin(this.aimPitch) * 600, v.pos.z + Math.cos(this.aimYaw) * ac * 600).project(cam);
        this.aimCursor = _proj.z < 1 ? { x: _proj.x, y: _proj.y } : null;
      }
      fov -= 34 * this.adsT;
    }
    if (this.shake > 0.01) {
      cam.rotation.x += (Math.random() - 0.5) * 0.035 * this.shake;
      cam.rotation.y += (Math.random() - 0.5) * 0.035 * this.shake;
      cam.rotation.z = (Math.random() - 0.5) * 0.03 * this.shake;
    } else cam.rotation.z = 0;
    g.render.setFov(fov);
    this._camPos.copy(cam.position);
  }
}
