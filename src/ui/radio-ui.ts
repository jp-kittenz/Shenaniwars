/**
 * MM1 player & commander radio UI (mobile-first; no spoken voice lines). Reads the side's radio log
 * (src/systems/radio-log.js, which wraps radio-bus.ts, the air net and the ground vehicle net) and shows it as:
 *
 *  - a collapsed 2-line ticker pill (default: phones stay unobstructed) — tap to expand;
 *  - expanded: channel filters ALL / COMMAND-OPS / AIR NET / GROUND NET / LOGISTICS-ENG / SQUAD over structured
 *    cards (callsign, net, grid, outcome ACCEPTED / ENROUTE / DENIED / COMPLETED / ABORTED / MAYDAY, the player's own
 *    cards in the Special Nameframe when owned — src/core/entitlements.ts). Tapping a card pings it on the minimap;
 *  - a radial quick-order wheel: CAS, artillery (creeping barrage), MEDEVAC, extraction, resupply and engineers,
 *    each gated by the side's live readiness (crewed providers) and a cooldown, issued into radio-bus.ts / field ops
 *    like any squad's request — the providers' own Q1–Q6 still decide whether they take it.
 *
 * Physical comm-node coupling: the side's comm nodes are its radar trucks (MRT-53 / 96L6E) and COMMUNICATION
 * checkpoints. With nodes lost, card grids coarsen (100 → 300 → 1000 m) and traffic arrives late (up to 8 s).
 * Hidden entirely by the Clean Feed HUD toggle (body.clean-feed).
 */
import { Net, NET_NAMES, Channel } from '../systems/radio-log.js';
import { RadioType, RADIO_TYPE_COUNT, MsgState } from '../ai/types.ts';
import { nameframeClass } from '../core/entitlements.ts';
import { MASK_LOS } from '../systems/physics.js';
import { Build } from '../ai/roles.ts';
import * as THREE from 'three';

const _dir = new THREE.Vector3();

const STORE = 'shenaniwars.radio-ui';
const FILTERS = ['ALL', 'COMMAND / OPS', 'AIR NET', 'GROUND NET', 'LOGISTICS / ENG', 'SQUAD'];
const NET_CSS = ['n-cmd', 'n-air', 'n-gnd', 'n-log', 'n-sqd'];
const NET_TAG = ['CMD', 'AIR', 'GND', 'LOG', 'SQD'];
const COMM_FN = 9; // CpFn.COMMUNICATION (ai/checkpoint.ts)

/** Quick orders: label, icon, cooldown (s). */
const ORDERS = [
  { id: 'cas', label: 'CAS', icon: '✈', cd: 90 },
  { id: 'arty', label: 'ARTILLERY', icon: '✸', cd: 75 },
  { id: 'medevac', label: 'MEDEVAC', icon: '✚', cd: 60 },
  { id: 'extract', label: 'EXTRACTION', icon: '⇪', cd: 90 },
  { id: 'resupply', label: 'RESUPPLY', icon: '▣', cd: 90 },
  { id: 'engineer', label: 'ENGINEERS', icon: '⚒', cd: 120 },
];

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);

export class RadioUI {
  game: any; hud: any;
  el: HTMLDivElement; pill: HTMLDivElement; panel: HTMLDivElement; cards: HTMLDivElement; chips: HTMLDivElement;
  wheel: HTMLDivElement; comm: HTMLSpanElement;
  open = false; filter = 0; wheelOpen = false;
  private key = -1;
  private cool = new Float32Array(ORDERS.length).fill(-1e9);
  private orders: { m: any; e: any; t: number; kind: string }[] = [];
  private nodeMax = [0, 0];
  private pendingFires: { t: number; x: number; z: number; team: number; sender: number; squad: number }[] = [];
  readonly stats = { orders: 0, ordersBlocked: 0, pings: 0 };

  constructor(game: any, parent: HTMLElement, hud: any) {
    this.game = game; this.hud = hud;
    try { const s = JSON.parse(localStorage.getItem(STORE) || 'null'); if (s) { this.filter = s.filter | 0; } } catch { /* defaults */ }
    const root = (this.el = document.createElement('div'));
    root.id = 'rui';
    root.innerHTML =
      '<div class="rui-pill" data-act="expand"><i class="rui-dot"></i><div class="rui-tick"></div></div>' +
      '<div class="rui-panel"><div class="rui-head"><span class="rui-chips"></span>' +
      '<button type="button" class="rui-btn rui-orders" data-act="wheel">ORDERS</button><span class="rui-comm"></span>' +
      '<button type="button" class="rui-btn rui-x" data-act="collapse">✕</button></div><div class="rui-cards"></div></div>' +
      '<div class="rui-wheel"></div>';
    this.pill = root.querySelector('.rui-pill') as HTMLDivElement;
    this.panel = root.querySelector('.rui-panel') as HTMLDivElement;
    this.cards = root.querySelector('.rui-cards') as HTMLDivElement;
    this.chips = root.querySelector('.rui-chips') as HTMLDivElement;
    this.wheel = root.querySelector('.rui-wheel') as HTMLDivElement;
    this.comm = root.querySelector('.rui-comm') as HTMLSpanElement;
    this.chips.innerHTML = FILTERS.map((f, i) => `<button type="button" class="rui-chip" data-act="filter" data-i="${i}">${f}</button>`).join('');
    this.wheel.innerHTML = ORDERS.map((o, i) => {
      const a = (i / ORDERS.length) * Math.PI * 2 - Math.PI / 2;
      return `<button type="button" class="rui-wo" data-act="order" data-i="${i}" style="left:calc(50% + ${(Math.cos(a) * 74).toFixed(0)}px);top:calc(50% + ${(Math.sin(a) * 74).toFixed(0)}px)"><b>${o.icon}</b><span>${o.label}</span><em></em></button>`;
    }).join('') + '<button type="button" class="rui-wo rui-wc" data-act="wheel">✕</button>';
    parent.appendChild(root);
    // The touch-control layer sits above the HUD: route taps that land on our controls (as the minimap does).
    window.addEventListener('pointerdown', (e) => {
      if (this.game.mode !== 'playing' || root.classList.contains('hidden') || document.body.classList.contains('clean-feed')) return;
      for (const el of document.elementsFromPoint(e.clientX, e.clientY)) {
        const t = (el as HTMLElement).closest ? (el as HTMLElement).closest('[data-act]') as HTMLElement | null : null;
        if (!t || !root.contains(t)) continue;
        if (getComputedStyle(t).visibility === 'hidden' || t.offsetParent === null) continue;
        e.stopPropagation(); e.preventDefault();
        this.act(t);
        return;
      }
      // Cards scroll: a tap anywhere else in the open panel is swallowed so the list can be read.
      if (this.open) { const r = this.panel.getBoundingClientRect(); if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) { e.stopPropagation(); } }
    }, true);
    this.apply();
  }

  /** A tapped control. */
  act(t: HTMLElement): void {
    const a = t.dataset.act;
    if (a === 'expand') this.open = true;
    else if (a === 'collapse') { this.open = false; this.wheelOpen = false; }
    else if (a === 'filter') { this.filter = +(t.dataset.i || 0); this.save(); }
    else if (a === 'wheel') this.wheelOpen = !this.wheelOpen;
    else if (a === 'order') { this.order(+(t.dataset.i || 0)); this.wheelOpen = false; }
    else if (a === 'card') { const x = +(t.dataset.x || NaN), z = +(t.dataset.z || NaN); if (Number.isFinite(x) && this.hud && this.hud.ping) { this.hud.ping(x, z); this.stats.pings++; } }
    this.apply();
  }

  private save(): void { try { localStorage.setItem(STORE, JSON.stringify({ filter: this.filter })); } catch { /* ignore */ } }

  private apply(): void {
    this.el.classList.toggle('open', this.open);
    this.el.classList.toggle('wheel', this.wheelOpen);
    this.chips.querySelectorAll('.rui-chip').forEach((b, i) => b.classList.toggle('on', i === this.filter));
    this.key = -1;
  }

  // ---------------------------------------------------------------- comm-node coupling

  /** 0..1: the side's comm nodes standing (radar trucks + COMMUNICATION checkpoints) against the most it has had. */
  commFactor(team: number): number {
    const g = this.game;
    let n = 0;
    for (const v of g.vehicles.list) if (v.team === team && v.alive && v.def.type === 'radar') n++;
    const cps = g.fieldOps && g.fieldOps.cps ? g.fieldOps.cps.list : [];
    for (const c of cps) if (!c.dead && c.team === team && (c.primaryFn === COMM_FN || (c.secondaryFn && c.secondaryFn.includes(COMM_FN))) && !(c.disabledFn && c.disabledFn.has(COMM_FN))) n++;
    if (n > this.nodeMax[team]) this.nodeMax[team] = n;
    return this.nodeMax[team] > 0 ? n / this.nodeMax[team] : 1;
  }

  /** Grid reference at the precision the comm nodes allow (100 / 300 / 1000 m; "~" when degraded). */
  grid(x: number, z: number, f: number): string {
    if (!Number.isFinite(x)) return '—';
    const half = this.game.map.terrain.size / 2, step = f > 0.67 ? 100 : f > 0.34 ? 300 : 1000;
    const c = Math.floor((x + half) / step) * step / 100, r = Math.floor((z + half) / step) * step / 100;
    return `${String(c).padStart(2, '0')}${String(r).padStart(2, '0')}${step > 100 ? '~' : ''}`;
  }

  // ---------------------------------------------------------------- quick orders

  /** Readiness of order i for the player's side: '' ready, else why not. */
  readiness(i: number): string {
    const g = this.game, p = g.player, team = p.team, R = g.ai && g.ai.radio, time = g.time;
    const left = this.cool[i] + ORDERS[i].cd - time;
    if (left > 0) return `${Math.ceil(left)} s`;
    if (!p.alive) return 'DEAD';
    const cap = (t: number) => !R || !R.capacityKnown || R.capacity[team * RADIO_TYPE_COUNT + t] > 0;
    switch (ORDERS[i].id) {
      case 'cas': return cap(RadioType.CAS_REQUEST) ? '' : 'NO AIR';
      case 'arty': return cap(RadioType.FIRE_MISSION) ? '' : 'NO GUNS';
      case 'extract': return cap(RadioType.EXTRACT_REQUEST) ? '' : 'NO LIFT';
      case 'resupply': return cap(RadioType.LOGISTICS_REQUEST) ? '' : 'NO TRUCK';
      case 'medevac': return g.vehicles.list.some((v: any) => v.alive && v.team === team && v.def.type === 'linza' && v.occupied) ? '' : 'NO AMBULANCE';
      case 'engineer': return this.engineerSquad() ? '' : 'NO ENGINEERS';
    }
    return '';
  }

  /** Where the player is pointing (crosshair hit within 600 m), else 150 m ahead. */
  private aimPoint(out: number[]): void {
    const g = this.game, cam = g.render.camera, d = _dir;
    cam.getWorldDirection(d);
    const toi = g.physics.castRay(cam.position.x, cam.position.y, cam.position.z, d.x, d.y, d.z, 600, MASK_LOS).toi;
    const r = Math.min(toi, 600) < 600 ? toi : 150;
    out[0] = cam.position.x + d.x * r; out[1] = cam.position.z + d.z * r;
  }

  private engineerSquad(): any {
    const g = this.game, p = g.player, FO = g.fieldOps;
    if (!FO) return null;
    const ok = (q: any) => q && q.team === p.team && q.alive > 0 && !(q.held && String(q.held).startsWith('building')) &&
      (() => { for (let i = 0; i < q.count; i++) { const s = g.soldiers[q.members[i]]; if (s && s.alive && !s.vehicle && s.role === 4) return true; } return false; })();
    if (ok(p.squad)) return p.squad;
    let best = null, bd = 500 * 500;
    for (const q of g.ai.squads.squads) if (q && ok(q)) { const d = (q.cx - p.pos.x) ** 2 + (q.cz - p.pos.z) ** 2; if (d < bd) { bd = d; best = q; } }
    return best;
  }

  /** Issues quick order i (if ready): into the radio bus / field ops, with a card that tracks its outcome. */
  order(i: number): void {
    const g = this.game, p = g.player, team = p.team, time = g.time, R = g.ai.radio, log = g.radioLog;
    const why = this.readiness(i);
    if (why) { this.stats.ordersBlocked++; if (log) log.push(Channel.SHARED, team, 'HQ', `${ORDERS[i].label}: unavailable — ${why.toLowerCase()}.`, true, { outcome: 'DENIED', x: p.pos.x, z: p.pos.z, mine: true }); return; }
    const A = [0, 0];
    this.aimPoint(A);
    const sq = p.squad ? p.squad.id : -1, y = (x: number, z: number) => g.map.terrain.height(x, z);
    if (log) log._mute = p.id; // (the card below is the player's call; no second line from the bus wrapper)
    let m: any = null, text = '', at = A;
    switch (ORDERS[i].id) {
      case 'cas': m = R.publish(RadioType.CAS_REQUEST, team, p.id, sq, A[0], y(A[0], A[1]), A[1], -1, 3, time); text = `Request close air support on grid ${this.grid(A[0], A[1], 1)}.`; break;
      case 'arty': {
        m = R.publish(RadioType.FIRE_MISSION, team, p.id, sq, A[0], y(A[0], A[1]), A[1], -1, 3, time);
        // Creeping barrage: two more lifts 60 m and 120 m further along the line of fire, 10 s apart.
        const dx = A[0] - p.pos.x, dz = A[1] - p.pos.z, d = Math.hypot(dx, dz) || 1;
        for (let k = 1; k <= 2; k++) this.pendingFires.push({ t: time + 10 * k, x: A[0] + (dx / d) * 60 * k, z: A[1] + (dz / d) * 60 * k, team, sender: p.id, squad: sq });
        text = `Fire mission, creeping barrage from grid ${this.grid(A[0], A[1], 1)}, lifting 60 metres.`;
        break;
      }
      case 'extract': at = [p.pos.x, p.pos.z]; m = R.publish(RadioType.EXTRACT_REQUEST, team, p.id, sq, p.pos.x, p.pos.y, p.pos.z, -1, 3, time); text = `Request extraction at my position, grid ${this.grid(p.pos.x, p.pos.z, 1)}.`; break;
      case 'resupply': at = [p.pos.x, p.pos.z]; m = R.publish(RadioType.LOGISTICS_REQUEST, team, p.id, sq, p.pos.x, p.pos.y, p.pos.z, -1, 3, time); text = `Request resupply at grid ${this.grid(p.pos.x, p.pos.z, 1)}.`; break;
      case 'medevac': {
        const M = g.fieldOps && g.fieldOps.medical;
        if (M) (M.priority || (M.priority = [null, null]))[team] = { x: A[0], z: A[1], until: time + 120 };
        text = `MEDEVAC, casualties at grid ${this.grid(A[0], A[1], 1)}.`;
        break;
      }
      case 'engineer': {
        const q = this.engineerSquad(), FO = g.fieldOps;
        if (q && FO) { FO._startSite(Build.TRENCH, q, A[0], A[1], Math.atan2(A[0] - p.pos.x, A[1] - p.pos.z), time); }
        text = `Engineers, dig in at grid ${this.grid(A[0], A[1], 1)}.`;
        break;
      }
    }
    if (log) log._mute = -1;
    this.cool[i] = time;
    this.stats.orders++;
    const e = log ? log.push(Channel.SHARED, team, 'You', text, false, { x: at[0], z: at[1], intent: `order:${ORDERS[i].id}`, mine: true, outcome: m || ORDERS[i].id === 'medevac' || ORDERS[i].id === 'engineer' ? 'ACCEPTED' : 'DENIED' }) : null;
    if (m && e) this.orders.push({ m, e, t: time, kind: ORDERS[i].id });
    if (this.hud && this.hud.ping) this.hud.ping(at[0], at[1]);
  }

  private trackOrders(): void {
    const g = this.game, time = g.time, R = g.ai.radio;
    for (let k = this.pendingFires.length - 1; k >= 0; k--) {
      const f = this.pendingFires[k];
      if (time < f.t) continue;
      R.publish(RadioType.FIRE_MISSION, f.team, f.sender, f.squad, f.x, g.map.terrain.height(f.x, f.z), f.z, -1, 3, time);
      this.pendingFires.splice(k, 1);
    }
    for (let k = this.orders.length - 1; k >= 0; k--) {
      const o = this.orders[k], m = o.m, e = o.e;
      if (m.state === MsgState.CLAIMED) e.outcome = 'ENROUTE';
      else if (m.state === MsgState.DONE) { e.outcome = e.outcome === 'ENROUTE' ? 'COMPLETED' : 'DENIED'; this.orders.splice(k, 1); }
      else if (m.state === MsgState.FREE) { e.outcome = e.outcome === 'ENROUTE' ? 'ABORTED' : 'DENIED'; this.orders.splice(k, 1); }
      else if (time - o.t > 60 && m.state === MsgState.OPEN) { e.outcome = 'DENIED'; this.orders.splice(k, 1); }
    }
  }

  // ---------------------------------------------------------------- render (4 Hz)

  update(): void {
    const g = this.game, log = g.radioLog, p = g.player;
    if (!log || !p) return;
    this.el.classList.toggle('hidden', g.mode !== 'playing');
    if (g.mode !== 'playing') return;
    this.trackOrders();
    const team = p.team, f = this.commFactor(team), latency = (1 - f) * 8, time = g.time;
    const visible: any[] = [];
    for (let i = log.entries.length - 1; i >= 0 && visible.length < 40; i--) {
      const e = log.entries[i];
      if (time - e.t > 150) break;
      if (e.team !== team || (!e.mine && time - e.t < latency)) continue;
      if (this.filter > 0 && e.net !== this.filter - 1) continue;
      visible.push(e);
    }
    const last = visible.length ? visible[0] : null;
    const key = (last ? last.seq : 0) * 1000 + Math.floor(time / 5) * 3 + (this.open ? 1 : 0) + Math.round(f * 10) * 7 + this.filter * 100000 + (this.wheelOpen ? Math.floor(time) * 13 : 0);
    if (key === this.key) return;
    this.key = key;
    // Pill: the two newest lines.
    const tick = this.pill.querySelector('.rui-tick') as HTMLDivElement;
    tick.innerHTML = visible.slice(0, 2).reverse().map((e) => `<div class="${NET_CSS[e.net]}"><b>${esc(e.from)}</b> ${esc(e.text)}</div>`).join('') || '<div class="rui-quiet">Radio quiet</div>';
    (this.pill.querySelector('.rui-dot') as HTMLElement).className = `rui-dot${last && last.outcome === 'MAYDAY' && time - last.t < 20 ? ' alarm' : ''}`;
    this.comm.textContent = f < 0.999 ? `COMMS ${Math.round(f * 100)}%` : '';
    this.comm.className = `rui-comm${f < 0.67 ? ' bad' : ''}`;
    if (this.open) {
      const nf = nameframeClass();
      this.cards.innerHTML = visible.map((e) => {
        const age = Math.max(0, time - e.t), mine = e.mine || e.from === 'You';
        return `<div class="rui-card ${NET_CSS[e.net]}${mine ? ` mine ${nf}` : ''}${age > 60 ? ' old' : ''}" data-act="card" data-x="${Number.isFinite(e.x) ? e.x.toFixed(0) : ''}" data-z="${Number.isFinite(e.z) ? e.z.toFixed(0) : ''}">` +
          `<div class="rui-c1"><i>${NET_TAG[e.net]}</i><b>${esc(e.from)}</b><span class="rui-grid">${this.grid(e.x, e.z, f)}</span>` +
          `${e.outcome ? `<em class="o-${e.outcome.toLowerCase()}">${e.outcome}</em>` : ''}<u>${age < 60 ? `${age.toFixed(0)}s` : `${(age / 60).toFixed(0)}m`}</u></div>` +
          `<div class="rui-c2">${esc(e.text)}</div></div>`;
      }).join('') || '<p class="rui-quiet">Nothing on this net.</p>';
    }
    if (this.wheelOpen) this.wheel.querySelectorAll('.rui-wo[data-i]').forEach((b) => {
      const i = +(b as HTMLElement).dataset.i!, why = this.readiness(i);
      b.classList.toggle('off', !!why);
      (b.querySelector('em') as HTMLElement).textContent = why;
    });
  }
}

export { NET_NAMES, Net };
