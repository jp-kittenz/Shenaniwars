import { clamp } from '../core/math.js';

const STICK_RADIUS = 58;       // px of thumb travel for full deflection
const TOUCH_LOOK = 0.0052;     // rad per px
const MOUSE_LOOK = 0.0023;

/**
 * @typedef {'reload'|'swap'|'interact'|'seat'|'pause'|'jump'|'view'} EdgeAction
 */

/**
 * Unified input: touch-first dual-stick controls with contextual action
 * buttons, plus keyboard/mouse (pointer-lock) for desktop. Game code reads
 * the same normalised state regardless of the device.
 *
 * Touch mapping (landscape):
 *  - left 42% of the screen: floating movement stick (appears under the thumb)
 *  - rest of the screen: drag to look / aim; in helicopters the same thumb acts
 *    as a second stick (yaw + collective)
 *  - FIRE button doubles as a look pad so you can track targets while shooting
 */
/** Organic Anatomy buttons (shown by setContext's `cond`). */
const COND_BTNS = ['feign', 'grab', 'giveup', 'drag', 'pat', 'beat', 'fight', 'quit'];
const BODY_BTNS = ['mbL', 'mbR', 'mbOut', 'mbAside'];

export class InputSystem {
  /** @param {HTMLElement} layer  full-screen element that receives touches */
  constructor(layer) {
    this.layer = layer;
    this.isTouch = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
    /** Movement stick, x = right, y = forward, each -1..1. */
    this.moveX = 0; this.moveY = 0;
    /** Accumulated look deltas (radians) since last consume. */
    this.lookX = 0; this.lookY = 0;
    /** Right thumb as a stick (used by aircraft), -1..1. */
    this.stickX = 0; this.stickY = 0;
    /**
     * Jet pilot (cursor flight, War Thunder Mobile style): the whole screen drags the aim cursor, a throttle slider
     * on the left (holds where it is put), and left / right buttons (bank in the air, nose-wheel steering on the ground).
     */
    this.jetMode = false;
    this.throttleSet = 0;
    /**
     * FPV drone sticks (touch, ANGLE / ACRO; Mode 2 like a real transmitter): the left stick's height is the throttle
     * and stays where it is left (its centre is hover), its sideways travel the yaw; the right stick pitches and
     * rolls and springs back. Each stick follows the thumb from where it lands. dThr -1..1 (0 = hover), the rest -1..1.
     */
    this.droneSticks = false;
    this.dThr = 0; this.dYaw = 0; this.dPitch = 0; this.dRoll = 0;
    this._dL = { id: -1, ox: 0, oy: 0, t0: 0 }; this._dR = { id: -1, ox: 0, oy: 0 };
    this.bankL = false; this.bankR = false;
    this.fire = false;
    this.ads = false;
    this.sprint = false;
    this.jumpHeld = false;
    this.sensitivity = 1;
    this.enabled = false;
    /** @type {Record<string, boolean>} */
    this._edges = {};
    /** @type {Record<string, boolean>} */
    this._keys = {};
    /** Buttons held down right now (drone throttle UP / DOWN, zoom + / −). @type {Record<string, boolean>} */
    this.held = {};
    /** Stance button press in progress (touch): pointer, start y, swipe already taken. */
    this._stanceSwipe = null;
    this._mouseFire = false; this._mouseAds = false; this._touchFire = false; this._touchAds = false;
    this._move = { id: -1, ox: 0, oy: 0 };
    this._look = { id: -1, ox: 0, oy: 0, lx: 0, ly: 0 };
    /** @type {Map<number, {lx:number, ly:number}>} look-drag state for touches that began on buttons */
    this._buttonDrags = new Map();
    /** @type {Record<string, HTMLElement>} */
    this.buttons = {};
    this._buildTouchUI();
    this._bindKeyboardMouse();
  }

  /** Returns true once per press of an edge-triggered action. @param {EdgeAction} name */
  take(name) {
    if (!this._edges[name]) return false;
    this._edges[name] = false;
    return true;
  }

  /** Reads and clears accumulated look deltas. @param {{x:number,y:number}} out */
  consumeLook(out) {
    out.x = this.lookX * this.sensitivity; out.y = this.lookY * this.sensitivity;
    this.lookX = 0; this.lookY = 0;
    return out;
  }

  reset() {
    this.moveX = this.moveY = this.lookX = this.lookY = this.stickX = this.stickY = 0;
    this.fire = this.ads = this.sprint = this.jumpHeld = false;
    this.bankL = this.bankR = false;
    this._mouseFire = this._mouseAds = this._touchFire = this._touchAds = false;
    this._keys = {}; this._edges = {}; this.held = {};
    this._move.id = -1; this._look.id = -1; this._dL.id = -1; this._dR.id = -1;
    this.dYaw = this.dPitch = this.dRoll = 0;
    this._buttonDrags.clear();
    if (this.stickEl) this.stickEl.style.display = 'none';
  }

  /**
   * Shows the action buttons relevant to the player's situation.
   * @param {{inVehicle:boolean, canEnter:boolean, canSwitchSeat:boolean, hasWeapon:boolean, onFoot:boolean, canAim:boolean, canSwap:boolean}} c
   */
  setContext(c) {
    const b = this.buttons;
    if (!b.fire) return;
    const show = (el, on) => { const v = on ? '' : 'none'; if (el.style.display !== v) el.style.display = v; };
    const dui = this.isTouch && !!c.drone;
    if (this._droneUi !== dui) { this._droneUi = dui; document.body.classList.toggle('dronectl', this._droneUi); }
    // Freecam (MM1): only the camera controls — CAM to return, JUMP to rise, pause.
    if (!c.drone) this.setDroneSticks(false);
    if (c.freecam) {
      for (const k in b) if (k !== 'freecam' && k !== 'jump' && k !== 'pause') show(b[k], false);
      show(b.jump, true);
      if (b.jump.textContent !== 'UP') b.jump.textContent = 'UP';
      b.freecam.classList.add('latched');
      return;
    }
    if (b.freecam) b.freecam.classList.remove('latched');
    // FPV drone: its own controls (stick = pitch / roll, right thumb = yaw or gimbal, UP / DOWN throttle)
    const dr = c.drone;
    const cd = !dr && c.cond;
    if (b.feign) {
      show(b.feign, !!cd && cd.downed); if (cd && b.feign.classList.contains('latched') !== cd.feign) b.feign.classList.toggle('latched', cd.feign);
      show(b.grab, !!cd && cd.rope); show(b.giveup, !!cd && cd.downed && !cd.beat);
      show(b.drag, !!cd && cd.corpse && !cd.downed); if (cd && b.drag.classList.contains('latched') !== cd.dragging) b.drag.classList.toggle('latched', cd.dragging);
      show(b.pat, !!cd && cd.burning); show(b.beat, !!cd && cd.beat);
      show(b.fight, !!cd && cd.choice); show(b.quit, !!cd && cd.choice);
    }
    for (const k of ['dUp', 'dDown', 'dMode', 'dCam', 'dRec', 'dZin', 'dZout', 'dLock']) if (b[k]) show(b[k], !!dr && (((k === 'dUp' || k === 'dDown') && (dr.cursor || !this.isTouch)) || k === 'dMode' || (k === 'dCam' && dr.kind === 'bomber') || (k === 'dRec' && dr.kind === 'recon') || ((k === 'dZin' || k === 'dZout' || k === 'dLock') && dr.kind === 'recon' && dr.rec)));
    if (dr) {
      this.setJet(false);
      this.setDroneSticks(this.isTouch && !dr.cursor);
      for (const k of ['ads', 'jump', 'reload', 'swap', 'seat', 'view', 'stance', 'grip', 'angle', 'gun', 'bag', 'throw']) if (b[k]) show(b[k], false);
      show(b.fire, true); show(b.interact, true);
      const fl = dr.kind === 'bomber' ? 'DROP' : dr.kind === 'recon' ? 'MARK' : 'DET';
      if (b.fire.textContent !== fl) b.fire.textContent = fl;
      if (b.interact.textContent !== 'EXIT') b.interact.textContent = 'EXIT';
      const ml = dr.cursor ? 'CURSOR' : dr.acro ? 'ACRO' : 'ANGLE';
      if (b.dMode.textContent !== ml) b.dMode.textContent = ml;
      b.dCam.classList.toggle('latched', !!dr.camDown); b.dRec.classList.toggle('latched', !!dr.rec); b.dLock.classList.toggle('latched', !!dr.lock);
      if (b.sensor) { show(b.sensor, dr.kind === 'recon'); if (dr.kind === 'recon' && b.sensor.textContent !== dr.vision) b.sensor.textContent = dr.vision; }
      return;
    }
    // A body in the seat: MOVE BODY on both sides (held together), then OUTSIDE / ASIDE; only EXIT besides.
    const bd = c.body;
    if (b.mbL) {
      show(b.mbL, !!bd && bd.stage === 1); show(b.mbR, !!bd && bd.stage === 1);
      show(b.mbOut, !!bd && bd.stage === 2); show(b.mbAside, !!bd && bd.stage === 2);
      if (bd && bd.stage === 1) { const pc = `${Math.round(Math.min(1, bd.hold) * 100)}%`; b.mbL.style.setProperty('--fill', pc); b.mbR.style.setProperty('--fill', pc); }
      if (bd && bd.stage === 2) b.mbAside.classList.toggle('off', !bd.canAside);
    }
    if (bd) {
      this.setJet(false);
      for (const k in b) if (k !== 'interact' && k !== 'pause' && !BODY_BTNS.includes(k)) show(b[k], false);
      show(b.interact, true);
      if (b.interact.textContent !== 'EXIT') b.interact.textContent = 'EXIT';
      if (!this.isTouch) for (const k of BODY_BTNS) b[k].style.visibility = 'visible';
      return;
    }
    if (!this.isTouch && b.mbL && b.mbL.style.visibility !== 'hidden') for (const k of BODY_BTNS) b[k].style.visibility = 'hidden';
    if (b.fire.textContent !== 'FIRE') b.fire.textContent = 'FIRE';
    this.setJet(!!c.jetPilot, c.jetThrottle);
    if (b.jump.textContent !== 'JUMP') b.jump.textContent = 'JUMP';
    show(b.interact, c.canEnter || c.inVehicle || c.canSupply || !!c.canLoot || !!c.shipAct);
    if (b.bag) show(b.bag, c.onFoot);
    if (b.throw) show(b.throw, c.onFoot && !!c.canThrow);
    const label = c.inVehicle ? 'EXIT' : c.shipAct ? c.shipAct : c.canEnter ? 'ENTER' : c.canSupply ? 'SUPPLY' : 'LOOT';
    if (b.interact.textContent !== label) b.interact.textContent = label;
    show(b.seat, c.inVehicle && c.canSwitchSeat);
    if (b.view) show(b.view, c.inVehicle);
    show(b.fire, c.hasWeapon);
    show(b.ads, c.canAim);
    show(b.jump, c.onFoot);
    show(b.reload, c.onFoot);
    show(b.swap, c.canSwap);
    if (b.stance) show(b.stance, c.onFoot);
    if (b.grip) show(b.grip, c.onFoot && !!c.canGrip);
    if (b.angle) show(b.angle, c.onFoot && !!c.canCant);
    if (b.gun) show(b.gun, c.onFoot && c.hasWeapon);
    // VISION: the vehicle's optics (tap: ON → THERMAL → NIGHT VISION; long press: off / on)
    if (b.sensor) { show(b.sensor, !!c.optic); if (c.optic && b.sensor.textContent !== c.optic) b.sensor.textContent = c.optic; }
  }

  /**
   * Jet cockpit controls on / off. Entering syncs the slider to the aircraft's throttle.
   * @param {boolean} on @param {number} [throttle]
   */
  setJet(on, throttle) {
    if (on === this.jetMode) return;
    this.jetMode = on;
    document.body.classList.toggle('jetfly', !!on);
    if (on) {
      this.throttleSet = clamp(throttle || 0, 0, 1);
      this._move.id = -1; this.moveX = this.moveY = 0; this.stickEl.style.display = 'none';
    }
    this.bankL = this.bankR = false;
    const v = on ? '' : 'none';
    this.jetEls.thr.style.display = v; this.jetEls.l.style.display = v; this.jetEls.r.style.display = v; this.jetEls.fl.style.display = v;
    this._drawThrottle();
  }

  /** The drone's two sticks on / off (touch, ANGLE / ACRO). Turning them on centres the throttle (hover). */
  setDroneSticks(on) {
    if (on === this.droneSticks) return;
    this.droneSticks = on;
    if (on) { this.dThr = 0; this._move.id = -1; this.moveX = this.moveY = 0; if (this.stickEl) this.stickEl.style.display = 'none'; }
    this._dL.id = -1; this._dR.id = -1; this.dYaw = this.dPitch = this.dRoll = 0;
    if (this.dEls) { const v = on ? 'block' : 'none'; this.dEls.l.style.display = v; this.dEls.r.style.display = v; this._drawDSticks(); }
  }

  _drawDSticks() {
    const D = this.dEls, R = STICK_RADIUS;
    if (!D || !this.droneSticks) return;
    D.lk.style.transform = `translate(${(this.dYaw * R).toFixed(1)}px, ${(-this.dThr * R).toFixed(1)}px)`;
    D.rk.style.transform = `translate(${(this.dRoll * R).toFixed(1)}px, ${(-this.dPitch * R).toFixed(1)}px)`;
  }

  _drawThrottle() {
    const t = this.throttleSet, J = this.jetEls;
    if (!J) return;
    J.fill.style.transform = `scaleY(${t})`;
    J.knob.style.bottom = `calc(${(t * 100).toFixed(1)}% - 9px)`;
    J.label.textContent = `${Math.round(t * 100)}%`;
  }

  /** Throttle slider (right side, above FIRE) and the two bank / steer buttons (left). */
  _buildJetUI(layer) {
    const thr = document.createElement('div');
    thr.className = 'jthr';
    thr.innerHTML = '<div class="jthr-track"><div class="jthr-fill"></div><div class="jthr-knob"></div></div><div class="jthr-label">0%</div>';
    layer.appendChild(thr);
    const track = /** @type {HTMLElement} */ (thr.querySelector('.jthr-track'));
    const set = (e) => {
      const r = track.getBoundingClientRect();
      this.throttleSet = clamp(1 - (e.clientY - r.top) / Math.max(1, r.height), 0, 1);
      // (detents: snap to idle and full near the ends)
      if (this.throttleSet < 0.04) this.throttleSet = 0; else if (this.throttleSet > 0.96) this.throttleSet = 1;
      this._drawThrottle();
    };
    let tid = -1;
    thr.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation();
      try { thr.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      tid = e.pointerId; set(e);
    });
    thr.addEventListener('pointermove', (e) => { if (e.pointerId === tid) set(e); });
    const tup = (e) => { if (e.pointerId === tid) tid = -1; };
    thr.addEventListener('pointerup', tup); thr.addEventListener('pointercancel', tup);
    const mk = (cls, label, key) => {
      const el = document.createElement('button');
      el.className = `tbtn ${cls}`; el.type = 'button'; el.textContent = label;
      layer.appendChild(el);
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        try { el.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
        this[key] = true; el.classList.add('on');
      });
      const up = () => { this[key] = false; el.classList.remove('on'); };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
      return el;
    };
    const l = mk('tbtn-bankl', '◀', 'bankL'), r = mk('tbtn-bankr', '▶', 'bankR');
    // Flares / chaff (one dispenser): a tap throws a salvo.
    const fl = document.createElement('button');
    fl.className = 'tbtn tbtn-flare'; fl.type = 'button'; fl.textContent = 'FLARE';
    layer.appendChild(fl);
    fl.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this._edges.flares = true; fl.classList.add('on'); });
    const fup = () => fl.classList.remove('on');
    fl.addEventListener('pointerup', fup); fl.addEventListener('pointercancel', fup);
    this.jetEls = { thr, fill: /** @type {HTMLElement} */ (thr.querySelector('.jthr-fill')), knob: /** @type {HTMLElement} */ (thr.querySelector('.jthr-knob')), label: /** @type {HTMLElement} */ (thr.querySelector('.jthr-label')), l, r, fl };
    thr.style.display = 'none'; l.style.display = 'none'; r.style.display = 'none'; fl.style.display = 'none';
  }

  // --- Touch -------------------------------------------------------------------

  _buildTouchUI() {
    const layer = this.layer;
    this._buildJetUI(layer);
    this.stickEl = document.createElement('div');
    this.stickEl.className = 'stick';
    this.knobEl = document.createElement('div');
    this.knobEl.className = 'knob';
    this.stickEl.appendChild(this.knobEl);
    layer.appendChild(this.stickEl);
    const dst = (side) => {
      const el = document.createElement('div'); el.className = `dstick dstick-${side}`;
      const kn = document.createElement('div'); kn.className = 'dknob'; el.appendChild(kn);
      const lb = document.createElement('div'); lb.className = 'dlabel'; lb.textContent = side === 'l' ? 'THR · YAW' : 'PITCH · ROLL'; el.appendChild(lb);
      layer.appendChild(el); return [el, kn];
    };
    const [dl, dlk] = dst('l'), [dr, drk] = dst('r');
    this.dEls = { l: dl, lk: dlk, r: dr, rk: drk };

    const defs = [
      ['fire', 'FIRE', 'hold'], ['ads', 'AIM', 'toggle'], ['jump', 'JUMP', 'edge'], ['reload', 'RELOAD', 'edge'],
      ['swap', 'SWAP', 'edge'], ['interact', 'ENTER', 'edge'], ['seat', 'SEAT', 'edge'], ['pause', 'II', 'edge'], ['view', 'VIEW', 'edge'],
      ['freecam', 'CAM', 'edge'], ['stance', 'STANCE', 'stance'], ['grip', 'GRIP', 'long'], ['angle', 'ANGLE', 'long'], ['gun', 'GUN', 'long'], ['bag', 'BAG', 'edge'], ['throw', 'THROW', 'long'], ['sensor', 'VISION', 'long'],
      // FPV drone
      ['dUp', 'UP ▲', 'held'], ['dDown', 'DOWN ▼', 'held'], ['dMode', 'ANGLE', 'edge'], ['dCam', 'CAM', 'edge'], ['dRec', 'REC', 'edge'],
      ['dZin', '+', 'held'], ['dZout', '−', 'held'], ['dLock', 'LOCK', 'edge'],
      // Organic Anatomy (condition-hud.js): downed, burning, the heartbeat, the arm choice, bodies
      ['feign', 'PLAY DEAD', 'edge'], ['grab', 'GRAB LINE', 'edge'], ['giveup', 'GIVE UP', 'edge'], ['drag', 'DRAG', 'edge'],
      ['pat', 'PAT OUT', 'edge'], ['beat', '♥ BEAT', 'edge'], ['fight', 'KEEP FIGHTING', 'edge'], ['quit', 'STOP', 'edge'],
      // a body in the seat (vehicle-bodies.js): hold both, then choose
      ['mbL', 'MOVE BODY', 'held'], ['mbR', 'MOVE BODY', 'held'], ['mbOut', 'OUTSIDE', 'edge'], ['mbAside', 'ASIDE', 'edge'],
    ];
    for (const [name, label, mode] of defs) {
      const el = document.createElement('button');
      el.className = `tbtn tbtn-${name}`;
      el.textContent = label;
      el.type = 'button';
      layer.appendChild(el);
      this.buttons[name] = el;
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        try { el.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
        el.classList.add('on');
        if (mode === 'stance') { this._stanceSwipe = { id: e.pointerId, y: e.clientY, done: false }; return; }
        if (mode === 'long') { el._downT = performance.now(); el._downY = e.clientY; el._swiped = false; return; }
        if (mode === 'held') { this.held[name] = true; return; }
        if (mode === 'hold') this._touchFire = true;
        else if (mode === 'toggle') { this._touchAds = !this._touchAds; el.classList.toggle('latched', this._touchAds); }
        else this._edges[name] = true;
        if (name === 'jump') this.jumpHeld = true;
        // Any button can be dragged to keep aiming while it is held.
        this._buttonDrags.set(e.pointerId, { lx: e.clientX, ly: e.clientY });
      });
      el.addEventListener('pointermove', (e) => {
        // Stance button: hold and swipe up to stand, down to go prone (once per press).
        // (GUN: swipe down drops the gun)
        if (mode === 'long' && el._downT && !el._swiped && e.clientY - el._downY > 36) { el._swiped = true; this._edges[`${name}Swipe`] = true; return; }
        const sw = this._stanceSwipe;
        if (mode === 'stance' && sw && sw.id === e.pointerId) {
          const dy = e.clientY - sw.y;
          if (!sw.done && Math.abs(dy) > 36) { sw.done = true; this._edges[dy < 0 ? 'stanceUp' : 'stanceDown'] = true; }
          return;
        }
        const d = this._buttonDrags.get(e.pointerId);
        if (!d) return;
        this.lookX += (e.clientX - d.lx) * TOUCH_LOOK; this.lookY += (e.clientY - d.ly) * TOUCH_LOOK;
        d.lx = e.clientX; d.ly = e.clientY;
      });
      const up = (e) => {
        el.classList.remove('on');
        if (mode === 'held') { this.held[name] = false; return; }
        // (a tap without a swipe steps through stand → crouch → kneel → prone)
        if (mode === 'stance') { const sw = this._stanceSwipe; if (sw && sw.id === e.pointerId && !sw.done && e.type === 'pointerup') this._edges.stance = true; this._stanceSwipe = null; return; }
        // (grip / angle: a tap picks the next hold by hand, a long press hands it back to the automatic evaluator)
        if (mode === 'long') {
          if (e.type === 'pointerup' && !el._swiped) this._edges[performance.now() - (el._downT || 0) > 450 ? `${name}Long` : name] = true;
          el._downT = 0; return;
        }
        if (mode === 'hold') this._touchFire = false;
        if (name === 'jump') this.jumpHeld = false;
        this._buttonDrags.delete(e.pointerId);
      };
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', up);
    }
    if (!this.isTouch) for (const k in this.buttons) if (k !== 'pause' && k !== 'freecam') this.buttons[k].style.visibility = 'hidden';
    for (const k of ['dUp', 'dDown', 'dMode', 'dCam', 'dRec', 'dZin', 'dZout', 'dLock', ...COND_BTNS, ...BODY_BTNS]) this.buttons[k].style.display = 'none';

    layer.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' || !this.enabled) return;
      e.preventDefault();
      const w = layer.clientWidth;
      if (this.droneSticks) {
        // drone: left half the throttle / yaw stick, right half the pitch / roll stick (from where the thumb lands)
        if (e.clientX < w * 0.5) { if (this._dL.id < 0) { const L = this._dL; L.id = e.pointerId; L.ox = e.clientX; L.oy = e.clientY; L.t0 = this.dThr; } }
        else if (this._dR.id < 0) { const R = this._dR; R.id = e.pointerId; R.ox = e.clientX; R.oy = e.clientY; }
        return;
      }
      if (!this.jetMode && e.clientX < w * 0.42 && this._move.id < 0) {
        this._move.id = e.pointerId; this._move.ox = e.clientX; this._move.oy = e.clientY;
        this.stickEl.style.display = 'block';
        this.stickEl.style.transform = `translate(${e.clientX}px, ${e.clientY}px)`;
        this.knobEl.style.transform = 'translate(0px, 0px)';
      } else if (this._look.id < 0) {
        const l = this._look;
        l.id = e.pointerId; l.ox = l.lx = e.clientX; l.oy = l.ly = e.clientY;
      }
    });
    layer.addEventListener('pointermove', (e) => {
      if (e.pointerId === this._dL.id) {
        const L = this._dL, nx = (e.clientX - L.ox) / STICK_RADIUS;
        this.dThr = clamp(L.t0 - (e.clientY - L.oy) / STICK_RADIUS, -1, 1);
        // (yaw: a small dead zone; the throttle has a soft detent at hover)
        this.dYaw = Math.abs(nx) < 0.1 ? 0 : clamp((nx - Math.sign(nx) * 0.1) / 0.9, -1, 1);
        if (Math.abs(this.dThr) < 0.05) this.dThr = 0;
        this._drawDSticks(); return;
      }
      if (e.pointerId === this._dR.id) {
        const R = this._dR;
        let nx = (e.clientX - R.ox) / STICK_RADIUS, ny = -(e.clientY - R.oy) / STICK_RADIUS;
        const m = Math.hypot(nx, ny);
        if (m > 1) { nx /= m; ny /= m; }
        const k = m < 0.06 ? 0 : Math.min(1, (m - 0.06) / 0.94) / Math.max(1e-6, Math.min(1, m));
        this.dRoll = nx * k; this.dPitch = ny * k;
        this._drawDSticks(); return;
      }
      if (e.pointerId === this._move.id) {
        let dx = e.clientX - this._move.ox, dy = e.clientY - this._move.oy;
        const len = Math.hypot(dx, dy);
        if (len > STICK_RADIUS) { dx *= STICK_RADIUS / len; dy *= STICK_RADIUS / len; }
        this.knobEl.style.transform = `translate(${dx}px, ${dy}px)`;
        const nx = dx / STICK_RADIUS, ny = -dy / STICK_RADIUS;
        // Small dead zone so a resting thumb does not creep.
        const m = Math.hypot(nx, ny);
        const k = m < 0.12 ? 0 : (m - 0.12) / (0.88 * m);
        this.moveX = nx * k; this.moveY = ny * k;
        this.sprint = m > 0.94 && ny > 0.5;
      } else if (e.pointerId === this._look.id) {
        const l = this._look;
        this.lookX += (e.clientX - l.lx) * TOUCH_LOOK; this.lookY += (e.clientY - l.ly) * TOUCH_LOOK;
        l.lx = e.clientX; l.ly = e.clientY;
        this.stickX = clamp((e.clientX - l.ox) / STICK_RADIUS, -1, 1);
        this.stickY = clamp(-(e.clientY - l.oy) / STICK_RADIUS, -1, 1);
      }
    });
    const end = (e) => {
      if (e.pointerId === this._dL.id) { this._dL.id = -1; this.dYaw = 0; this._drawDSticks(); return; }
      if (e.pointerId === this._dR.id) { this._dR.id = -1; this.dPitch = this.dRoll = 0; this._drawDSticks(); return; }
      if (e.pointerId === this._move.id) {
        this._move.id = -1; this.moveX = this.moveY = 0; this.sprint = false;
        this.stickEl.style.display = 'none';
      } else if (e.pointerId === this._look.id) {
        this._look.id = -1; this.stickX = this.stickY = 0;
      }
    };
    layer.addEventListener('pointerup', end);
    layer.addEventListener('pointercancel', end);
    layer.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  // --- Keyboard / mouse ---------------------------------------------------------

  _bindKeyboardMouse() {
    const edgeKeys = { KeyR: 'reload', KeyQ: 'swap', Digit1: 'swap', Digit2: 'swap', KeyE: 'interact', KeyF: 'seat', KeyV: 'view', KeyG: 'doors', KeyH: 'hatch', KeyL: 'light', KeyB: 'freecam', KeyX: 'flares', KeyN: 'sensor', KeyM: 'sensorLong', KeyJ: 'helmetcam', KeyC: 'stance', KeyZ: 'stanceDown', KeyT: 'grip', KeyY: 'gripLong', KeyK: 'angle', KeyI: 'gunLong', KeyO: 'gun', KeyU: 'gunSwipe', Tab: 'bag', Digit3: 'q0', Digit4: 'q1', Digit5: 'q2', Digit6: 'q3', Escape: 'pause', KeyP: 'pause', Space: 'jump', Digit7: 'feign', Digit8: 'grab', Digit9: 'giveup', Digit0: 'drag', Minus: 'pat', Enter: 'fight', Backspace: 'quit', Comma: 'mbOut', Period: 'mbAside' };
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this._keys[e.code] = true;
      if (edgeKeys[e.code]) this._edges[edgeKeys[e.code]] = true;
      // MOVE BODY: [ and ] held together
      if (e.code === 'BracketLeft') this.held.mbL = true; else if (e.code === 'BracketRight') this.held.mbR = true;
      if ((this.enabled && (e.code === 'Space' || e.code.startsWith('Arrow'))) || e.code === 'Tab') e.preventDefault();
    });
    window.addEventListener('keyup', (e) => { this._keys[e.code] = false; if (e.code === 'BracketLeft') this.held.mbL = false; else if (e.code === 'BracketRight') this.held.mbR = false; });
    window.addEventListener('blur', () => { this._keys = {}; this.held = {}; this._mouseFire = this._mouseAds = false; });
    const canvasLayer = this.layer;
    canvasLayer.addEventListener('mousedown', (e) => {
      if (!this.enabled || this.isTouch) return;
      if (document.pointerLockElement !== canvasLayer) { canvasLayer.requestPointerLock?.(); return; }
      if (e.button === 0) this._mouseFire = true;
      if (e.button === 2) this._mouseAds = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this._mouseFire = false;
      if (e.button === 2) this._mouseAds = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvasLayer) return;
      this.lookX += e.movementX * MOUSE_LOOK; this.lookY += e.movementY * MOUSE_LOOK;
    });
  }

  /** Folds device state into the public fields; call once per frame. */
  update() {
    const k = this._keys;
    if (this._move.id < 0) {
      const x = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0), y = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0);
      const len = Math.hypot(x, y) || 1;
      this.moveX = x / len; this.moveY = y / len;
      this.sprint = !!k.ShiftLeft && y > 0;
    }
    if (this.jetMode) {
      // Keyboard: W / S walk the throttle, A / D bank (steer on the ground); the mouse flies the cursor.
      const dt = 1 / 60, dthr = ((k.KeyW || k.ShiftLeft ? 1 : 0) - (k.KeyS || k.ControlLeft ? 1 : 0)) * 0.6 * dt;
      if (dthr) { this.throttleSet = clamp(this.throttleSet + dthr, 0, 1); this._drawThrottle(); }
      this._kbL = !!k.KeyA; this._kbR = !!k.KeyD;
    }
    if (this._look.id < 0) {
      this.stickX = (k.ArrowRight ? 1 : 0) - (k.ArrowLeft ? 1 : 0);
      this.stickY = (k.Space ? 1 : 0) - (k.KeyC || k.ControlLeft ? 1 : 0);
    }
    this.fire = this._touchFire || this._mouseFire;
    this.ads = this._touchAds || this._mouseAds;
  }
}
