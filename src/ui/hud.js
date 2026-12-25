import { settle } from '../core/shape.ts';
import { ScopeView } from './scope.js';
import { OpsPanel } from './ops-panel.js';
import { elSize } from '../core/el-size.js';
import { RadioUI } from './radio-ui.ts';
import { emblem } from '../core/entitlements.ts';
import { CAP_PHASE_NAMES } from '../systems/capture-rate.js';
import { CONFIG } from '../core/config.js';
import { clamp } from '../core/math.js';
import { mawsThreat } from '../ai/maws.js';
import { LOCK_TIME } from '../weapons/lock-on.ts';
/** The player's missile warning: no AI reaction delay beyond the system's own (0.6 s). */
const MAWS_PILOT = { skill: 1.25 };
import { SIEGE_DELAY, SIEGE_MARGIN } from '../systems/capture.js';

const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));
/** Minimap colours for ground cover (Terrain.surf). */
const SURF_MAP = { 1: [150, 148, 140], 2: [86, 86, 90], 3: [196, 170, 86], 4: [96, 146, 64], 5: [124, 92, 64], 6: [170, 160, 140], 7: [70, 110, 140], 9: [116, 96, 70] };
const MAP_SPAN = 320; // metres shown across the minimap

/**
 * DOM heads-up display. Every write is guarded by a cached previous value so
 * the HUD never forces layout unless something actually changed, and the
 * minimap redraws at 8 Hz rather than per frame.
 */
/** Short labels of the twelve vehicle modules (vehicle-damage.ts Mod order). */
const MOD_SHORT = ['ENG', 'TRN', 'TRK', 'RING', 'GUN', 'AMMO', 'FUEL', 'OPT', 'ROTOR', 'TAIL', 'TURB', 'CTRL'];

export class Hud {
  /** @param {import('../systems/game.js').Game} game */
  constructor(game) {
    this.game = game;
    this.root = $('hud');
    this.el = {
      tk: [$('tk0'), $('tk1')], tb: [$('tb0'), $('tb1')], flags: $('flags'),
      capture: $('capture'), captureLabel: $('capture-label'), captureBar: $('capture-bar'),
      feed: $('feed'), hit: $('hitmarker'), prompt: $('prompt'), notice: $('notice'),
      vehicle: $('vehicle'), vehicleName: $('vehicle-name'), vehicleMods: $('vehicle-mods'),
      health: $('health'), healthBar: $('health-bar'), healthNum: $('health-num'),
      weapon: $('weapon-name'), ammo: $('ammo-num'), respawn: $('respawn'), respawnNum: $('respawn-num'),
      crosshair: $('crosshair'), guncross: $('guncross'), sore: $('sore'), soreBar: $('sore-bar'), grip: $('grip'), aimcur: $('aimcur'), debug: $('debug'), fps: $('fps'), flight: $('flight'), warn: $('warn'), mlw: $('mlw'),
      phase: $('phase'), hq: [$('hq0'), $('hq1')],
    };
    /** Through the sight: eyepiece and reticle. */
    this.scope = new ScopeView(this.root);
    /** HQ pips per side. */
    this._hqPips = this.el.hq.map((el) => [0, 1, 2, 3].map(() => el.appendChild(document.createElement('u'))));
    /** @type {Record<string, any>} last written values */
    this._c = {};
    // The strip shows the twelve objectives; the bases are not capturable.
    this._flagEls = game.capture.flags.map((f) => {
      if (f.base) return null;
      const b = document.createElement('b');
      b.textContent = f.name[0];
      this.el.flags.appendChild(b);
      return b;
    });
    this.minimap = /** @type {HTMLCanvasElement} */ ($('minimap'));
    this._ctx = /** @type {CanvasRenderingContext2D} */ (this.minimap.getContext('2d'));
    // Operations panel: tap the minimap to see what your side's commander is actually running.
    this._zones = [];
    // (above the touch-control layer, so the list scrolls and takes taps; the rest of the screen still drives the soldier)
    this.ops = new OpsPanel(game, document.getElementById('app') || document.body);
    /** MM1 radio UI (src/ui/radio-ui.ts): ticker pill, filtered cards, quick-order wheel; taps on cards ping the minimap. */
    this._pings = [];
    this.radio = new RadioUI(game, this.minimap.parentElement, this);
    // One-tap Clean Feed: hides the whole HUD (radio included) for a clean view; the same button brings it back.
    const cf = (this.cleanBtn = document.createElement('button'));
    cf.id = 'cleanfeed'; cf.type = 'button'; cf.title = 'Clean Feed (U)'; cf.textContent = emblem() ? `◐${emblem()}` : '◐';
    document.getElementById('app').appendChild(cf);
    this.cleanFeed = false;
    window.addEventListener('pointerdown', (e) => {
      if (this.game.mode !== 'playing') return;
      const r = cf.getBoundingClientRect();
      if (e.clientX < r.left - 6 || e.clientX > r.right + 6 || e.clientY < r.top - 6 || e.clientY > r.bottom + 6) return;
      e.stopPropagation(); e.preventDefault();
      this.toggleCleanFeed();
    }, true);
    window.addEventListener('keydown', (e) => { if (e.code === 'KeyU' && this.game.mode === 'playing' && !e.repeat) this.toggleCleanFeed(); });
    // The touch-control layer sits above the HUD: catch taps inside the minimap's rectangle first.
    window.addEventListener('pointerdown', (e) => {
      if (this.game.mode !== 'playing' || this.cleanFeed) return;
      const r = this.minimap.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
      e.stopPropagation(); e.preventDefault();
      this.ops.toggle();
    }, true);
    this._mapImage = this._renderMapImage();
    this._mapTimer = 0;
    this._slow = 0;
    this._noticeTimer = 0;
    this.damageFlash = 0;
    this.debug = new URLSearchParams(location.search).has('debug');
    this.el.debug.classList.toggle('hidden', !this.debug);
    this._dbg = this.el.debug.appendChild(document.createElement('span'));
    this._fps = 60;

    const bus = game.bus;
    bus.on('kill', (attacker, victim, cause) => this._feed(attacker, victim, cause));
    bus.on('hit', (killed) => {
      const h = this.el.hit;
      h.className = '';
      void h.offsetWidth; // restart the CSS animation
      h.className = killed ? 'kill' : 'hit';
      bus.emit('sound', killed ? 'kill' : 'hit');
    });
    bus.on('flag:changed', (flag, owner) => {
      game.chunks.setFlagOwner(flag.id, owner);
      if (owner >= 0) {
        this.notice(`${CONFIG.teams[owner].name} CAPTURED ${flag.name}`, CONFIG.teams[owner].css);
        if (owner === game.player.team) bus.emit('sound', 'capture');
      } else this.notice(`${flag.name} NEUTRALISED`, '#fff');
    });
    bus.on('notice', (text) => this.notice(text, '#fff'));
    bus.on('player:damaged', (amount) => { this.damageFlash = Math.min(1, this.damageFlash + amount / 45); });
    settle(this, ['_noticeTimer']);
  }

  /** Clean Feed: every HUD element (tickets, minimap, radio, crosshair, status, ops panel) hidden or shown. */
  toggleCleanFeed(on = !this.cleanFeed) {
    this.cleanFeed = on;
    document.body.classList.toggle('clean-feed', on);
    if (on && this.ops.open) this.ops.toggle(false);
  }

  /** Marks a point on the minimap for 6 s (a tapped radio card, an order's target). */
  ping(x, z) {
    this._pings.push({ x, z, t: this.game.time });
    if (this._pings.length > 6) this._pings.shift();
    this._mapTimer = 0;
  }

  /** Bakes a top-down colour image of the island for the minimap background. */
  _renderMapImage() {
    const size = 384, t = this.game.map.terrain;
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const ctx = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
    const img = ctx.createImageData(size, size);
    for (let j = 0; j < size; j++) {
      for (let i = 0; i < size; i++) {
        const x = -t.half + ((i + 0.5) / size) * t.size, z = -t.half + ((j + 0.5) / size) * t.size;
        const h = t.height(x, z), o = (j * size + i) * 4;
        let r, g, b;
        if (h < CONFIG.world.waterLevel) { r = 28; g = 62; b = 84; }
        else {
          const k = clamp(h / 55, 0, 1), shade = clamp(1 + (t.height(x - 6, z - 6) - h) * 0.05, 0.7, 1.3);
          r = (62 + 70 * k) * shade; g = (88 + 40 * k) * shade; b = (54 + 30 * k) * shade;
          const road = t.roadAt(x, z);
          r += (150 - r) * road; g += (132 - g) * road; b += (100 - b) * road;
          const sf = t.surfAt(x, z), sc = SURF_MAP[sf];
          if (sc) { r = sc[0]; g = sc[1]; b = sc[2]; }
          if (t.pavedAt(x, z) > 0) { r = 92; g = 92; b = 96; }
        }
        img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    // Building footprints.
    const k = size / t.size;
    for (const bl of this.game.map.buildings || []) {
      if (bl.name === 'tunnel') continue;
      ctx.save();
      ctx.translate((bl.x + t.half) * k, (bl.z + t.half) * k);
      ctx.rotate(-bl.rot);
      ctx.fillStyle = bl.team === 0 ? '#5e8f88' : bl.team === 1 ? '#9a6a4a' : bl.state === 2 ? '#5a524a' : '#b8b2a6';
      ctx.fillRect((-bl.w / 2) * k, (-bl.d / 2) * k, Math.max(1, bl.w * k), Math.max(1, bl.d * k));
      ctx.restore();
    }
    return c;
  }

  notice(text, color) {
    const n = this.el.notice;
    n.textContent = text;
    n.style.color = color;
    n.classList.add('show');
    this._noticeTimer = 2.6;
  }

  _feed(attacker, victim, cause) {
    const feed = this.el.feed, me = this.game.player;
    if (!attacker && victim !== me) return;
    const row = document.createElement('div');
    const name = (s) => { const b = document.createElement('span'); b.className = `n${s.team}`; b.textContent = s.name; return b; };
    if (attacker && attacker !== victim) { row.appendChild(name(attacker)); row.appendChild(document.createTextNode(` ▸ ${cause || ''} ▸ `)); }
    row.appendChild(name(victim));
    if (!attacker || attacker === victim) row.appendChild(document.createTextNode(' ✕'));
    if (attacker === me || victim === me) row.className = 'me';
    feed.appendChild(row);
    while (feed.childElementCount > 5) /** @type {Element} */ (feed.firstElementChild).remove();
    setTimeout(() => row.remove(), 6000);
  }

  _set(key, el, prop, value) {
    if (this._c[key] === value) return;
    this._c[key] = value;
    if (prop === 'text') el.textContent = value;
    else if (prop === 'scale') el.style.transform = `scaleX(${value})`;
    else if (prop === 'hidden') el.classList.toggle('hidden', value);
    else if (prop === 'foot') el.classList.toggle('foot', value);
    else if (prop === 'opacity') el.style.opacity = value;
    else if (prop === 'transform') { const [x, y] = value.split(','); el.style.transform = `translate(${x}px, ${y}px)`; }
    else el.className = value;
  }

  /** @param {number} dt */
  /** Flashbang: the screen whites out and fades back (strength 0..1). */
  flash(k) {
    const el = document.getElementById('flashbang');
    if (!el) return;
    el.style.transition = 'none'; el.style.opacity = String(Math.min(1, 0.4 + k));
    void el.offsetWidth;
    el.style.transition = `opacity ${(1.5 + 3 * k).toFixed(1)}s ease-out`; el.style.opacity = '0';
  }

  update(dt) {
    const g = this.game, s = g.player, e = this.el, cap = g.capture;
    this.damageFlash = Math.max(0, this.damageFlash - dt * 1.4);
    if (this.ops.open && g.mode !== 'playing') this.ops.toggle(false);
    this.ops.update(dt);
    g.render.damage = this.damageFlash + (s.alive ? clamp(1 - s.health / 45, 0, 0.6) : g.playerCtl.overhead ? 0 : 0.5);
    if (this._noticeTimer > 0 && (this._noticeTimer -= dt) <= 0) e.notice.classList.remove('show');
    this._fps += (1 / Math.max(dt, 0.001) - this._fps) * 0.05;
    if (this.debug) this._spikes(g);
    // FPS readout: frames actually presented (game._frame counts them over half-second windows)
    if (g.fps && g.fps !== this._c.fps) {
      const f = this._c.fps = g.fps;
      e.fps.textContent = `${f} FPS`;
      e.fps.className = f >= 50 ? '' : f >= 30 ? 'mid' : 'low';
    }

    // Per-frame essentials (cheap, value-cached).
    const v = s.vehicle;
    // Organic Anatomy: no HP — the BLOOD left (condition-hud.js shows pain and what is wrong)
    const A = g.anatomy, bl = A && s.id >= 0 ? Math.max(0, Math.round(A.bloodVolume[s.id])) : Math.max(0, Math.ceil(s.health));
    const hp = s.alive ? bl : 0;
    this._set('hp', e.healthNum, 'text', `${hp}%`);
    this._set('hpb', e.healthBar, 'scale', (hp / 100).toFixed(2));
    this._set('hpl', e.health, 'class', hp < 45 ? 'low' : '');
    const ctl = g.playerCtl;
    let w = s.weapon;
    if (v) w = ctl.mount >= 0 ? v.weapons[ctl.mount] : /** @type {any} */ (null);
    const nWeapons = v ? v.mountList(s.seat).length : s.weapons.length;
    this._set('wn', e.weapon, 'text', w ? `${w.def.name}${nWeapons > 1 ? '  ⇄' : ''}` : v ? v.def.seats[s.seat].role.toUpperCase() : '');
    let ammo = !w ? '—' : w.reloading ? 'RELOADING' : w.def.mag === Infinity ? (w.cooldown > 0.4 ? 'LOADING' : 'READY') : `${w.ammo} / ${w.reserve === Infinity ? '∞' : w.reserve}`;
    if (w && w.def.homing === 'air' && !w.reloading) ammo = ctl.lock ? (ctl.lockTime >= LOCK_TIME ? 'LOCKED' : 'LOCKING…') : 'NO LOCK';
    this._set('am', e.ammo, 'text', ammo);
    // Flight / artillery readout.
    let flight = '';
    if (v && v.isAircraft && s.seat === 0) {
      flight = `SPD ${Math.round(v.airspeed * 3.6)}  ALT ${Math.round(v.altitude)}`;
      if (v.def.kind === 'jet') flight += `  THR ${Math.round(v.controls.throttle * 100)}%`;
      flight += `  FLR ${v.flares}`;
    } else if (ctl.artyRange > 0) flight = `RANGE ${ctl.artyRange} m`;
    this._set('fl', e.flight, 'text', flight);
    this._set('flh', e.flight, 'hidden', flight === '');
    const out = v && v.isAircraft && Math.max(Math.abs(v.pos.x), Math.abs(v.pos.z)) > g.map.terrain.half + 140;
    this._set('warn', e.warn, 'hidden', !out);
    // Missile approach warning (the pilot's seat): time to impact and where it is coming from, on the clock.
    let mlw = '';
    if (v && v.isAircraft && s.seat === 0 && v.alive) {
      const T = mawsThreat(MAWS_PILOT, v, g);
      if (T) {
        const p = T.p, hdg = Math.atan2(v.vel.x, v.vel.z), brg = Math.atan2(p.pos.x - v.pos.x, p.pos.z - v.pos.z);
        // (yaw grows to the left: a bearing left of the nose is a clock hour below twelve)
        const rel = Math.atan2(Math.sin(hdg - brg), Math.cos(hdg - brg));
        const hr = ((Math.round(rel / (Math.PI / 6)) + 12) % 12) || 12;
        const radar = p.def.seeker === 'radar';
        // (radar: chaff, or turn it to 3 / 9 o'clock — beaming it, the Doppler notch; infrared: flares)
        // (decoys work best thrown close: under ~1.4 s to go the call is NOW)
        const now = T.tti < 1.4, cmName = radar ? 'CHAFF' : 'FLARES';
        mlw = `⚠ ${radar ? 'RADAR' : 'IR'} MISSILE  ${hr} O'CLOCK  ${T.tti.toFixed(1)}s  — ${v.flares > 0 ? (now ? `${cmName} NOW` : radar ? 'BEAM IT' : 'BREAK') : radar ? 'BEAM IT' : 'BREAK'}`;
      }
    }
    this._set('mlwt', e.mlw, 'text', mlw);
    this._set('mlwh', e.mlw, 'hidden', mlw === '');
    // Fixed aircraft weapons: the crosshair shows where the nose points.
    const bs = ctl.boresight;
    const ox = bs ? Math.round(bs.x * elSize(this.root).w * 0.5) : 0, oy = bs ? Math.round(-bs.y * elSize(this.root).h * 0.5) : 0;
    this._set('bs', e.crosshair, 'transform', `${ox},${oy}`);
    // Cursor flight: the aim circle the instructor flies the nose onto.
    const ac = ctl.aimCursor;
    this._set('ach', e.aimcur, 'hidden', !ac);
    if (ac) this._set('acp', e.aimcur, 'transform', `${Math.round(ac.x * elSize(this.root).w * 0.5)},${Math.round(-ac.y * elSize(this.root).h * 0.5)}`);
    this._set('vh', e.vehicle, 'hidden', !v);
    if (v) {
      const role = v.def.kind !== 'ground' && s.seat === 0 ? 'PILOT' : v.def.seats[s.seat].role.toUpperCase();
      this._set('vn', e.vehicleName, 'text', `${v.def.label} · ${role}`);
      // Module states instead of a hit-point bar (vehicle-damage.ts): one chip per module type, worst state.
      const V = g.vdmg, S = V ? V.state(v) : null;
      if (S) {
        const key = S.integ.join(',') + (S.fireUntil > g.time ? 'F' : '') + (S.cookAt > 0 ? 'C' : '');
        if (key !== this._modKey) {
          this._modKey = key;
          const worst = new Float32Array(12).fill(2), T = S.table;
          for (let i = 0; i < T.n; i++) worst[T.type[i]] = Math.min(worst[T.type[i]], S.integ[i]);
          let html = '';
          for (let m = 0; m < 12; m++) {
            if (worst[m] > 1.5) continue;
            const st = worst[m] > 0.75 ? 0 : worst[m] >= 0.4 ? 1 : worst[m] > 0 ? 2 : 3;
            const fire = (m === 6 && S.fireUntil > g.time) || (m === 5 && S.cookAt > 0);
            html += `<s class="m${st}${fire ? ' fire' : ''}">${MOD_SHORT[m]}</s>`;
          }
          e.vehicleMods.innerHTML = html;
        }
      }
    }
    this._set('ch', e.crosshair, 'hidden', !s.alive || (ctl.adsT > 0.6 && !v) || (!!v && ctl.mount < 0));
    // On foot: intention crosshair (centre) + gun crosshair (the barrel), and the soreness meter while shooting.
    this._set('chf', e.crosshair, 'foot', !v);
    const gc = !v && ctl.gunCrossOn && ctl.adsT < 0.6;
    this._set('gch', e.guncross, 'hidden', !gc);
    { const z = elSize(this.root); this.scope.update(ctl.sightView, z.w, z.h); }
    if (gc) this._set('gcp', e.guncross, 'transform', `${Math.round(ctl.gunCross.x * elSize(this.root).w * 0.5)},${Math.round(-ctl.gunCross.y * elSize(this.root).h * 0.5)}`);
    // the grip / angle name, briefly, when the hands change their hold
    this._set('grh', e.grip, 'hidden', !s.alive || !!v || ctl.gripShown <= 0);
    if (ctl.gripShown > 0) { this._set('grt', e.grip, 'text', ctl.gripLabel); this._set('gro', e.grip, 'opacity', Math.min(1, ctl.gripShown).toFixed(2)); }
    this._set('soh', e.sore, 'hidden', !s.alive || !!v || ctl.soreShown <= 0);
    if (ctl.soreShown > 0) { this._set('sob', e.soreBar, 'scale', ctl.sore.toFixed(2)); this._set('soo', e.sore, 'opacity', Math.min(1, ctl.soreShown).toFixed(2)); }
    const near = g.playerCtl.nearVehicle;
    const loot = !near && !v && g.playerCtl.lootTarget;
    const sa = !v && g.playerCtl.shipAct;
    this._set('pr', e.prompt, 'hidden', (!near && !loot && !sa) || !s.alive);
    if (sa) this._set('prt', e.prompt, 'text', `${g.input.isTouch ? sa.label : `[E] ${sa.label}`} ${sa.act === 'door' ? (sa.d.ship.L.doors[sa.d.i].watertight ? 'WATERTIGHT DOOR' : 'DOOR') : sa.act === 'doc' ? 'CLASSIFIED DOCUMENTS' : 'LIFEBOAT'}`);
    else if (near) this._set('prt', e.prompt, 'text', `${g.input.isTouch ? 'ENTER' : '[E] ENTER'} ${near.def.label}${!g.input.isTouch && near.doorOpen.length ? ' · [G] DOORS' : ''}`);
    else if (loot) this._set('prt', e.prompt, 'text', `${g.input.isTouch ? 'LOOT' : '[E] LOOT'} ${loot.team === s.team ? 'FRIENDLY' : 'ENEMY'} BODY`);
    this._set('rs', e.respawn, 'hidden', s.alive || cap.over || g.mode !== 'playing');
    if (!s.alive) this._set('rsn', e.respawnNum, 'text', Math.max(0, Math.ceil(s.respawnTimer)));

    // Slow lane (4 Hz): tickets, flags, capture bar.
    if ((this._slow -= dt) <= 0) {
      this._slow = 0.25;
      for (let t = 0; t < 2; t++) {
        this._set(`tk${t}`, e.tk[t], 'text', cap.tickets[t]);
        this._set(`tb${t}`, e.tb[t], 'scale', (cap.tickets[t] / CONFIG.match.tickets).toFixed(2));
      }
      let here = null;
      this.radio.el.classList.toggle('covered', this.ops.open);
      this.radio.update();
      this._endgame(g, cap, s);
      cap.flags.forEach((f, i) => {
        if (!this._flagEls[i]) return;
        this._set(`f${i}`, this._flagEls[i], 'class', `${f.owner >= 0 ? `o${f.owner}` : ''} ${f.contestedBy >= 0 ? `c${f.contestedBy}` : ''}`);
        if (s.alive && (f.x - s.pos.x) ** 2 + (f.z - s.pos.z) ** 2 < CONFIG.match.captureRadius ** 2) here = f;
      });
      this._set('cp', e.capture, 'hidden', !here);
      if (here) {
        // Bar grows from the centre toward the side of the team in control.
        const mine = s.team === 0 ? -here.v : here.v;
        // Phase of the situational capture and its rate (NEUTRALIZING 1.2× / SECURING / CONTESTED / OVERRUN 0.35×).
        const ph = CAP_PHASE_NAMES[here.capPhase || 0];
        this._set('cpl', e.captureLabel, 'text', ph ? `${here.name} · ${ph}${here.capRate > 0 ? ` ${here.capRate.toFixed(2)}×` : ''}` : here.name);
        if (this._c.cpv !== here.v) {
          this._c.cpv = here.v;
          e.captureBar.style.transform = `scaleX(${mine.toFixed(2)})`;
          e.captureBar.style.background = here.v < 0 ? CONFIG.teams[0].css : CONFIG.teams[1].css;
        }
      }
      if (this.debug) {
        this._dbg.textContent = document.body.classList.contains('touch') ? this._gpu(g) : `${this._gpu(g)}\n` +
          `chunks ${g.chunks.stats.visible}/${g.chunks.stats.built} built\n${g.ai.statsLine()}` + this._explain(g);
      }
    }
    if ((this._mapTimer -= dt) <= 0) { this._mapTimer = 0.125; this._drawMinimap(); }
  }

  /** @param {boolean} on the debug readout (?debug or the menu's DEBUG button) */
  setDebug(on) {
    this.debug = on;
    this.el.debug.classList.toggle('hidden', !on);
  }

  /**
   * Debug readout: the frames of the last two seconds one by one. An average hides the hitches: this keeps the time
   * between frames as shown on screen, and how often the resolution governor changed the canvas size (each time every
   * render target is made anew). Called every frame while the readout is on.
   */
  _spikes(g) {
    const now = performance.now(), F = this._ft || (this._ft = { ms: new Float32Array(300), n: 0, last: now, since: now, res: g.render.resScale, resizes: 0, total: 0, cpu: 0, line: '' });
    const d = now - F.last, scale = g.render.resScale;
    F.last = now;
    if (d > 1500) { F.n = 0; F.since = now; return; }        // (paused, or the readout was off)
    if (F.n < F.ms.length) F.ms[F.n++] = d;
    if (scale !== F.res) { F.res = scale; F.resizes++; F.total++; }
    if (now - F.since < 2000 || !F.n) return;
    const a = F.ms.slice(0, F.n).sort(), slow = a.length - a.findLastIndex((x) => x <= 34) - 1;
    F.line = `frame ms: median ${a[a.length >> 1].toFixed(0)}  p95 ${a[Math.min(a.length - 1, Math.floor(a.length * 0.95))].toFixed(0)}  max ${a[a.length - 1].toFixed(0)}  over 34: ${slow}/${a.length}\n`
      + `main thread ${g.render.cpuAvg.toFixed(0)} ms  DPR changes ${F.resizes} (${F.total} in all)${g.render.governor.note ? '  ' + g.render.governor.note : ''}\n`;
    F.n = 0; F.since = now; F.resizes = 0;
  }

  /**
   * Debug readout, once a frame: where the frame before went. `gap` ms from its start to the start of this one, of which the
   * game's own steps took `sim` and handing the picture over `draw`; the rest is waiting (for the graphics chip, the screen,
   * or the browser clearing memory between frames). The slowest of the last two seconds is kept apart; `meter` ms this readout's own
   * counting took are taken out of the frame, not blamed on the game.
   */
  timed(gap, sim, draw, meter = 0) {
    const T = this._tm || (this._tm = { n: 0, gap: 0, sim: 0, draw: 0, worst: [0, 0, 0], since: performance.now(), line: '', gc: 0, small: 0 }), now = performance.now();
    if (!this._gc && typeof FinalizationRegistry !== 'undefined') {
      // Clearings of the memory, small ones (about a millisecond, several a second) and full ones (the long pauses) apart. An
      // object nobody holds is reported gone after either; one that has been held through two small ones has moved to the
      // old part of the memory, which only a full one clears. So one is held for three small ones, then let go.
      let held = null, till = 0, by = 0;
      const lay = () => { held = {}; till = T.small + 3; by = performance.now() + 20000; R.register(held, 1); };
      const R = this._gc = new FinalizationRegistry((full) => {
        if (full) { T.gc++; lay(); return; }
        T.small++; R.register({}, 0);
        if (held && (T.small >= till || performance.now() > by)) held = null;
      });
      R.register({}, 0); lay();
    }
    gap -= meter;
    if (gap > 0 && gap < 1500) { T.n++; T.gap += gap; T.sim += sim; T.draw += draw; if (gap > T.worst[0]) T.worst = [gap, sim, draw]; }
    if (now - T.since < 2000 || !T.n) return;
    const f = (g, s, d) => `game ${s.toFixed(0)} draw ${d.toFixed(0)} wait ${Math.max(0, g - s - d).toFixed(0)}`, W = T.worst, G = this.game.gpuTimer;
    T.line = `${f(T.gap / T.n, T.sim / T.n, T.draw / T.n)}  GPU ${G.ms < 0 ? '?' : G.ms.toFixed(0)}  slowest ${W[0].toFixed(0)}: ${f(W[0], W[1], W[2])}  GCs full ${T.gc} small ${T.small}\n`;
    T.n = 0; T.gap = T.sim = T.draw = 0; T.worst = [0, 0, 0]; T.since = now;
  }

  /** Debug readout: play by the clock on the wall and by the game's own (it lags when frames are too slow to catch up), physics steps a frame since the last text, light and weather. */
  _clock(g) {
    const C = g.clock, L = this._clockWas || (this._clockWas = { steps: 0, frames: 0 }), E = g.environment, n = C.frames - L.frames;
    const at = (t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
    if (n > 0) { this._stepsPer = ((C.steps - L.steps) / n).toFixed(1); L.steps = C.steps; L.frames = C.frames; }
    const tod = E.timeOfDay === 'NIGHT' || E.timeOfDay === 'MIDNIGHT' ? 'night' : E.timeOfDay === 'DUSK' || E.timeOfDay === 'SUNSET' ? 'dusk' : 'day';
    return `time ${at(C.real)}  sim ${at(C.sim)}  steps ${this._stepsPer || '-'}/f${g.substeps ? ` (max ${g.substeps})` : ''}  tod ${tod} (${E.weather === 'LIGHT_RAIN' || E.weather === 'HEAVY_STORM' ? 'rain' : 'clear'})\n`;
  }

  /** Debug readout: what a frame costs the GPU. One frame in every two seconds is broken down by owner. */
  _gpu(g) {
    const S = g.renderStats, R = g.render, now = performance.now();
    if (now - (this._gpuAt || -1e9) > 2000) { this._gpuAt = now; S.begin(); }   // (summed up after this frame's render)
    const s = S.last, k = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : `${(n / 1000).toFixed(0)}k`);
    const head = `${g.fps || this._fps.toFixed(0)} fps${g.fpsCap ? ` (cap ${g.fpsCap})` : g._lock30 ? ' (locked to 30)' : ''}  ${R.qualityName}${R.mobile ? ' mobile' : ' desktop'}  multi_draw ${S.device.multiDraw ? 'YES' : 'NO'}${g.vehicles.batches ? '' : ' (vehicles unbatched)'}\n`
      + ((this._ft && this._ft.line) || 'frame ms: sampling…\n') + ((this._tm && this._tm.line) || '');
    if (!s) return `${head}${this._clock(g)}sampling…`;
    const P = s.passes, L = s.lights;
    // (the longest lines first: on a phone the lower ones have the medical buttons beside them)
    return `${head}${this._clock(g)}DPR ${(R.devicePixelRatio * R.resScale).toFixed(2)} (${s.dprMin.toFixed(2)}-${s.dprMax.toFixed(2)} of ${(window.devicePixelRatio || 1).toFixed(2)}) ${s.width}x${s.height}${s.outWidth !== s.width ? ` > ${s.outWidth}x${s.outHeight}` : ''}  geo ${s.geometries} tex ${s.textures} prog ${s.programs}\n`
      + `AA ${[s.msaa ? `${s.msaa}x` : S.device.canvasAA ? 'canvas' : '', s.fxaa ? 'FXAA' : ''].filter(Boolean).join('+') || 'off'}  sharp ${s.sharp || 'off'}  SSAO ${s.ssao ? 'on' : 'off'}  lights ${L.total}: ${L.dir} sun ${L.hemi} sky ${L.point} point ${L.spot} spot\n`
      + `calls ${s.calls}: main ${P.main} shadow ${P.shadow} post ${P.post} other ${P.viewmodel + P.smoke + P.other}  tris ${k(s.tris)} (shadow ${k(s.shadowTris)})\n`
      // (triangles and pieces count every pass: a model that also casts into two shadow maps stands three times in them)
      + ` tris main+shadow pieces\n${s.owners.slice(0, 9).map((o) => `${k(o.tris).padStart(5)} ${String(o.calls - o.shadow).padStart(3)}+${String(o.shadow).padEnd(2)} ${String(o.draws).padStart(4)} ${o.owner}`).join('\n')}`;
  }

  /** ?debug: what the AI knows about the soldier or vehicle under the crosshair (refreshed twice a second). */
  _explain(g) {
    const now = performance.now();
    if (now - (this._explainAt || 0) > 500) {
      this._explainAt = now;
      const cam = g.render.camera, d = cam.getWorldDirection(this._explainDir || (this._explainDir = cam.position.clone()));
      const t = g.ai.explainAt(cam.position.x, cam.position.y, cam.position.z, d.x, d.y, d.z);
      this._explainText = t ? `\n--- under the crosshair ---\n${t}` : '';
    }
    return this._explainText || '';
  }

  /** HQ pips, and the phase banner: countdown to an exposed base, siege orders, incoming barrage. */
  _endgame(g, cap, s) {
    if (!cap.phase) return;
    const me = s.team, names = CONFIG.teams.map((t) => t.name);
    let text = '', alarm = false;
    for (let t = 0; t < 2; t++) {
      const left = cap.hqLeft(t), exposed = cap.phase[t] === 'siege';
      this._set(`hqe${t}`, this.el.hq[t], 'class', `hq${exposed ? ' exposed' : ''}`);
      this._hqPips[t].forEach((u, k) => this._set(`hqp${t}${k}`, u, 'class', k < left ? '' : 'down'));
      if (exposed) {
        text = t === me ? `OUR BASE IS EXPOSED · CLOSE THE GAP TO UNDER ${SIEGE_MARGIN} FLAGS · HQ ${left}/4` : `${names[t]} BASE EXPOSED · DESTROY ITS HQ ${left}/4`;
        alarm = t === me;
      } else if (!text && cap._zeroFor[t] > 0) {
        const sec = Math.max(0, Math.ceil(SIEGE_DELAY - cap._zeroFor[t]));
        text = t === me ? `${SIEGE_MARGIN}+ FLAGS BEHIND · BASE EXPOSED IN ${sec} s` : `${names[t]} ${SIEGE_MARGIN}+ FLAGS BEHIND · BASE EXPOSED IN ${sec} s`;
        alarm = t === me;
      }
    }
    if (cap.barrage && g.time < cap.barrage.t + 8) { text = cap.barrage.team === me ? 'FRIENDLY ARTILLERY BARRAGE INBOUND' : 'ENEMY ARTILLERY — TAKE COVER'; alarm = cap.barrage.team !== me; }
    this._set('ph', this.el.phase, 'text', text);
    this._set('pha', this.el.phase, 'class', `${alarm ? 'alarm' : ''}${text ? '' : ' hidden'}`);
  }

  _drawMinimap() {
    const g = this.game, ctx = this._ctx, size = this.minimap.width, me = g.player;
    const t = g.map.terrain;
    const cx = me.alive ? me.pos.x : g.render.camera.position.x, cz = me.alive ? me.pos.z : g.render.camera.position.z;
    const scale = size / MAP_SPAN;
    const img = this._mapImage, k = img.width / t.size;
    ctx.fillStyle = '#1c3e54';
    ctx.fillRect(0, 0, size, size);
    ctx.drawImage(img, (cx - MAP_SPAN / 2 + t.half) * k, (cz - MAP_SPAN / 2 + t.half) * k, MAP_SPAN * k, MAP_SPAN * k, 0, 0, size, size);
    const px = (x) => (x - cx) * scale + size / 2, pz = (z) => (z - cz) * scale + size / 2;
    const teams = CONFIG.teams;

    // Territory (100 m frontline grid): translucent shading by owner, frontline contours from Marching Squares —
    // solid where the sides are in contact, dashed across quiet seams, a pulsing outline round encircled pockets.
    const F = g.ai && g.ai.frontline;
    if (F) {
      const cs = F.cell * scale, half = F.half;
      for (let i = 0; i < F.count; i++) {
        const o = F.owner(i);
        if (o < 0) continue;
        const x0 = px(-half + (i % F.n) * F.cell), z0 = pz(-half + ((i / F.n) | 0) * F.cell);
        if (x0 > size || z0 > size || x0 + cs < 0 || z0 + cs < 0) continue;
        ctx.fillStyle = o === 1 ? 'rgba(255, 122, 26, 0.12)' : 'rgba(20, 184, 166, 0.12)';
        ctx.fillRect(x0, z0, cs + 0.5, cs + 0.5);
      }
      const pulse = 0.45 + 0.4 * Math.sin(g.time * 4);
      for (const kind of [1, 0, 2]) {
        ctx.beginPath();
        let any = false;
        for (let k = 0; k < F.segN; k++) {
          if (F.segFlag[k] !== kind) continue;
          const x0 = px(F.seg[k * 4]), z0 = pz(F.seg[k * 4 + 1]), x1 = px(F.seg[k * 4 + 2]), z1 = pz(F.seg[k * 4 + 3]);
          if ((x0 < 0 && x1 < 0) || (z0 < 0 && z1 < 0) || (x0 > size && x1 > size) || (z0 > size && z1 > size)) continue;
          ctx.moveTo(x0, z0); ctx.lineTo(x1, z1); any = true;
        }
        if (!any) continue;
        ctx.lineWidth = 2;
        ctx.setLineDash(kind === 0 ? [4, 4] : []);
        ctx.strokeStyle = kind === 2 ? `rgba(255, 70, 70, ${pulse.toFixed(2)})` : kind === 1 ? 'rgba(255, 245, 225, 0.9)' : 'rgba(255, 245, 225, 0.55)';
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // Operation zones (real operations of our side): dashed = forming up / line of departure, solid = objective.
    const cmd = g.ai && g.ai.commanders ? g.ai.commanders[me.team] : null;
    if (cmd) {
      cmd.zones(this._zones);
      const COL = ['rgba(255,140,60,0.95)', 'rgba(190,120,255,0.95)', 'rgba(255,215,90,0.95)'];
      ctx.lineWidth = 2; ctx.font = 'bold 10px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (let j = 0, zns = this._zones; j < zns.length; j++) { const zn = zns[j];
        const x = px(zn.x), z = pz(zn.z), r = Math.max(5, zn.r * scale);
        if (x < -r || z < -r || x > size + r || z > size + r) continue;
        ctx.strokeStyle = COL[zn.purpose];
        ctx.setLineDash(zn.kind === 2 ? [] : zn.kind === 1 ? [2, 3] : [6, 4]);
        ctx.beginPath(); ctx.arc(x, z, r, 0, 6.283); ctx.stroke();
        ctx.fillStyle = COL[zn.purpose];
        ctx.fillText(`${zn.kind === 0 ? 'A' : zn.kind === 1 ? 'L' : ''}${zn.id}`, x, z - r - 6);
      }
      ctx.setLineDash([]);
      // Transports tied to a squad: drop point while carrying, waiting point on standby; open extraction requests.
      const orch = g.ai.orchestrator;
      for (let vI = 0, vs = g.vehicles.list; vI < vs.length; vI++) { const v = vs[vI];
        if (!v.alive || v.team !== me.team) continue;
        const m = orch.manifests[v.id];
        if (m.supports < 0 && m.squadId < 0) continue;
        const tx = m.mode === 2 ? m.dismountX : m.supportState === 'standby' ? m.waitX : NaN, tz = m.mode === 2 ? m.dismountZ : m.waitZ;
        if (Number.isNaN(tx)) continue;
        ctx.strokeStyle = 'rgba(120,230,255,0.95)'; ctx.lineWidth = 1.5;
        ctx.strokeRect(px(tx) - 3.5, pz(tz) - 3.5, 7, 7);
      }
      // Planned convoys: members linked in order (dashed while forming up), chevron at the head.
      const list = g.vehicles.list;
      for (let cI = 0, cList = g.ai.squads.convoys; cI < cList.length; cI++) { const c = cList[cI];
        if (!c.active || c.team !== me.team || c.count < 2) continue;
        ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.5; ctx.setLineDash(c.state === 'assembling' ? [3, 3] : []);
        ctx.beginPath();
        for (let i = 0; i < c.count; i++) { const v = list[c.vehicles[i]]; if (i) ctx.lineTo(px(v.pos.x), pz(v.pos.z)); else ctx.moveTo(px(v.pos.x), pz(v.pos.z)); }
        ctx.stroke(); ctx.setLineDash([]);
        const lead = list[c.vehicles[0]], hx = px(lead.pos.x), hz = pz(lead.pos.z);
        const a = Math.atan2(c.destX - lead.pos.x, c.destZ - lead.pos.z);
        ctx.save(); ctx.translate(hx, hz); ctx.rotate(-a);
        ctx.beginPath(); ctx.moveTo(-5, 3); ctx.lineTo(0, 9); ctx.lineTo(5, 3); ctx.stroke(); ctx.restore();
      }
      for (let msgI = 0, msgs = g.ai.radio.messages; msgI < msgs.length; msgI++) { const msg = msgs[msgI];
        if (msg.type !== 5 || msg.team !== me.team || (msg.state !== 1 && msg.state !== 2) || msg.expires < g.time) continue;
        const x = px(msg.x), z = pz(msg.z);
        ctx.strokeStyle = 'rgba(255,90,90,0.95)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(x - 4, z - 4); ctx.lineTo(x + 4, z + 4); ctx.moveTo(x + 4, z - 4); ctx.lineTo(x - 4, z + 4); ctx.stroke();
      }
    }

    // Prisoners: a "P" tag in the captors' colour (teal: held by Pampalona, a Torsan prisoner; orange: held by Torsa).
    const FO = g.fieldOps;
    if (FO && FO.pows && FO.pows.length) {
      ctx.font = 'bold 8px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      for (const id of FO.pows) {
        const p = g.soldiers[id];
        if (!p || !p.alive || p.pow !== 1) continue;
        const x = px(p.pos.x), z = pz(p.pos.z);
        if (x < -6 || z < -6 || x > size + 6 || z > size + 6) continue;
        const cap = FO.capTeam[id];
        ctx.fillStyle = cap === 0 ? '#1fb8a8' : '#f2762e';
        ctx.strokeStyle = 'rgba(0,0,0,0.8)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - 4.5, z - 4.5, 9, 9, 2) : ctx.rect(x - 4.5, z - 4.5, 9, 9); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#0b1014'; ctx.fillText('P', x, z + 0.5);
      }
    }

    for (let fI = 0, fs = g.capture.flags; fI < fs.length; fI++) { const f = fs[fI];
      // Off-map flags are pinned to the edge so the player always knows where objectives are.
      const x = clamp(px(f.x), 9, size - 9), z = clamp(pz(f.z), 9, size - 9);
      ctx.beginPath();
      ctx.arc(x, z, 8, 0, 6.283);
      ctx.fillStyle = f.owner < 0 ? 'rgba(235,235,235,0.9)' : teams[f.owner].css;
      ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = '#0b1014'; ctx.stroke();
      ctx.fillStyle = '#0b1014'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(f.name[0], x, z + 0.5);
    }
    // Exposed bases: their standing HQ buildings are marked.
    if (g.capture.phase) for (let t = 0; t < 2; t++) {
      if (g.capture.phase[t] !== 'siege') continue;
      for (const id of g.map.bases[t].hq) {
        const b = g.map.buildings[id];
        if (b.state >= 2) continue;
        ctx.fillStyle = teams[t].css; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
        const x = clamp(px(b.x), 6, size - 6), z = clamp(pz(b.z), 6, size - 6);
        ctx.fillRect(x - 5, z - 5, 10, 10); ctx.strokeRect(x - 5, z - 5, 10, 10);
      }
    }
    for (let vI2 = 0, vList = g.vehicles.list; vI2 < vList.length; vI2++) { const v = vList[vI2];
      if (!v.alive || (v.occupied && v.team !== me.team && !this._visibleEnemy(v))) continue;
      ctx.fillStyle = v.occupied ? teams[v.team].css : '#e8e8e8';
      ctx.save();
      ctx.translate(px(v.pos.x), pz(v.pos.z));
      ctx.rotate(-v.yaw);
      const l = v.def.type === 'jeep' ? 7 : 10;
      ctx.fillRect(-3.5, -l / 2, 7, l);
      ctx.restore();
    }
    for (let sI = 0, ss = g.soldiers; sI < ss.length; sI++) { const s = ss[sI];
      if (!s.alive || s === me || s.vehicle) continue;
      if (s.team !== me.team && s.spotted <= 0) continue; // enemies only appear while revealed by gunfire
      ctx.fillStyle = teams[s.team].css;
      ctx.beginPath(); ctx.arc(px(s.pos.x), pz(s.pos.z), 3.2, 0, 6.283); ctx.fill();
    }
    // Radio pings: pulsing rings (clamped to the edge when off the map's span).
    for (let i = this._pings.length - 1; i >= 0; i--) {
      const P = this._pings[i], age = g.time - P.t;
      if (age > 6 || age < 0) { this._pings.splice(i, 1); continue; }
      const x = Math.max(6, Math.min(size - 6, px(P.x))), z = Math.max(6, Math.min(size - 6, pz(P.z)));
      ctx.strokeStyle = `rgba(255, 220, 90, ${(1 - age / 6).toFixed(2)})`; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, z, 5 + (age % 1.5) * 10, 0, 6.283); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, z, 3, 0, 6.283); ctx.stroke();
    }
    if (me.alive) {
      ctx.save();
      ctx.translate(size / 2, size / 2);
      ctx.rotate(-me.yaw);
      ctx.fillStyle = '#fff'; ctx.strokeStyle = '#0b1014'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.moveTo(0, 9); ctx.lineTo(5.5, -6); ctx.lineTo(0, -2.5); ctx.lineTo(-5.5, -6); ctx.closePath();
      ctx.fill(); ctx.stroke();
      ctx.restore();
    }
  }

  _visibleEnemy(v) {
    for (let i = 0; i < v.seats.length; i++) if (v.seats[i] && v.seats[i].spotted > 0) return true;
    return false;
  }
}
