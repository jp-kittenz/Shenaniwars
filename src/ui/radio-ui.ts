/**
 * M1 radio UI (view of src/ai/radio-dialogue.ts). A compact technical bezel (≤ 28 % of the viewport width):
 *
 *  - collapsed: one line, the newest traffic on the selected channel, a severity dot and the ORDERS key;
 *  - expanded: monospace channel pills — 9 -Normal- (REC ENG INF SPF HQ LOG AIR VEH NAV; NAV shown UNAVAILABLE —
 *    SUPERSEDED until the M3 navy) and 5 -SPECIAL- (SQUAD COM OPS FLAG CREW) — with unread severity badges
 *    (ROUTINE / TACTICAL / URGENT / MAYDAY), the lines (tap one to ping its grid on the minimap), and on COM the
 *    live commissions with their SUB-ORDERS (CANCEL, REQUEST INFO, ADDITIONS with the INF / ARM / AIR wheel,
 *    REQUEST more medics, URGENCY, UPDATE TARGET);
 *  - ORDERS: the six infantry orders (BACKUP, SUPPLY, EXTRACTION, MEDICAL, AIR SUPPORT, ARTILLERY) in QUICK and
 *    DETAILED modes, and in a vehicle the vehicle orders (Request Repair, Request Towing, Available for
 *    Commissions, Open for Squads, Runway Request);
 *  - beneath the frame: the order-acceptance banner (callsign, ETA, tap → COM) and incoming PLAYER COMMISSION offers.
 *
 * Lines are read straight from the side's 512-slot ring; text is assembled lazily for the visible tab only.
 * Comm-node coupling: with radar trucks / COMMUNICATION checkpoints lost, grids coarsen and traffic arrives late.
 * Hidden entirely by the Clean Feed toggle (body.clean-feed hides #hud).
 */
import { RadioType, RADIO_TYPE_COUNT } from '../ai/types.ts';
import { nameframeClass } from '../core/entitlements.ts';
import { MASK_LOS } from '../systems/physics.js';
import { RCh, RCH_NAMES, NORMAL_CHANNELS, NAV_STATUS, SEV_NAMES, OUT_NAMES, LF, CK, CK_NAMES, SUBS, PRIO, gridRef } from '../ai/radio-dialogue.ts';
import * as THREE from 'three';

const _dir = new THREE.Vector3();
const STORE = 'shenaniwars.radio-ui';
const COMM_FN = 9; // CpFn.COMMUNICATION (ai/checkpoint.ts)
/** Pseudo channel: everything on the normal nets. */
const ALL = -1;

/** Infantry orders: kind, label, modes, cooldown (s). */
const INF_ORDERS = [
  { k: CK.BACKUP, label: 'BACKUP', modes: ['QUICK', 'DETAILED'], cd: 45 },
  { k: CK.SUPPLY, label: 'SUPPLY', modes: ['GROUND', 'AIR'], cd: 90 },
  { k: CK.EXTRACT, label: 'EXTRACTION', modes: ['QUICK', 'DETAILED'], cd: 90 },
  { k: CK.MEDICAL, label: 'MEDICAL', modes: ['QUICK-SELF', 'QUICK-ALL', 'QUICK-OTHER', 'DETAILED'], cd: 30 },
  { k: CK.AIR, label: 'AIR SUPPORT', modes: ['QUICK', 'DETAILED'], cd: 90 },
  { k: CK.ARTY, label: 'ARTILLERY', modes: ['QUICK', 'DETAILED'], cd: 75 },
];
/** DETAILED quick forms: field → choices (tap cycles). */
const FORMS: Record<number, [string, string, string[]][]> = {
  [CK.BACKUP]: [['situation', 'SITUATION', ['UNDER FIRE', 'PINNED', 'HOLDING', 'ADVANCING']], ['support', 'SUPPORT', ['INF', 'ARM', 'AIR']]],
  [CK.EXTRACT]: [['vehicle', 'VEHICLE', ['HELO', 'GROUND']], ['lz', 'PICKUP LZ', ['HERE', 'AIM']], ['dropoff', 'DROP-OFF', ['NEAREST SAFE', 'BASE']]],
  [CK.MEDICAL]: [['casualties', 'CASUALTIES', ['1', '2', '3', '4+']], ['injuries', 'INJURIES', ['LIGHT', 'SERIOUS', 'CRITICAL']]],
  [CK.AIR]: [['aircraft', 'AIRCRAFT', ['ANY', 'HELO', 'JET']], ['ordnance', 'ORDNANCE', ['GUNS', 'ROCKETS', 'BOMBS']]],
  [CK.ARTY]: [['target', 'TARGET', ['INFANTRY', 'ARMOUR', 'POSITION']], ['ordnance', 'FIRE', ['HE', 'CREEPING']]],
};
const SEV_CSS = ['s0', 's1', 's2', 's3'];

const esc = (s: string) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);

export class RadioUI {
  game: any; hud: any;
  el: HTMLDivElement; bar: HTMLDivElement; panel: HTMLDivElement; chans: HTMLDivElement; lines: HTMLDivElement;
  ordersEl: HTMLDivElement; banner: HTMLDivElement;
  open = false; ch: number = ALL; ordersOpen = false;
  /** DETAILED form being filled (order kind, -1 none) and its field choices. */
  form = -1; formSel: Record<string, number> = {};
  /** ADDITIONS wheel: commission id and priority index. */
  addCom = -1; addPrio = 0;
  private key = '';
  private cool = new Map<number, number>();
  private nodeMax = [0, 0];
  private lastSeen = new Uint32Array(16);
  private pendingFires: { t: number; x: number; z: number; team: number; sender: number; squad: number }[] = [];
  readonly stats = { orders: 0, ordersBlocked: 0, pings: 0 };

  constructor(game: any, parent: HTMLElement, hud: any) {
    this.game = game; this.hud = hud;
    try { const s = JSON.parse(localStorage.getItem(STORE) || 'null'); if (s && Number.isFinite(s.ch)) this.ch = s.ch; } catch { /* defaults */ }
    const root = (this.el = document.createElement('div'));
    root.id = 'rui';
    root.innerHTML =
      '<div class="rui-frame">' +
      '<div class="rui-bar"><i class="rui-dot"></i><span class="rui-cur" data-act="expand"></span><span class="rui-tick" data-act="expand"></span>' +
      '<button type="button" class="rui-key" data-act="orders">ORDERS</button><button type="button" class="rui-key rui-x" data-act="toggle">▾</button></div>' +
      '<div class="rui-panel"><div class="rui-chans"></div><div class="rui-lines"></div></div>' +
      '<div class="rui-orders"></div></div>' +
      '<div class="rui-banner"></div>';
    this.bar = root.querySelector('.rui-bar') as HTMLDivElement;
    this.panel = root.querySelector('.rui-panel') as HTMLDivElement;
    this.chans = root.querySelector('.rui-chans') as HTMLDivElement;
    this.lines = root.querySelector('.rui-lines') as HTMLDivElement;
    this.ordersEl = root.querySelector('.rui-orders') as HTMLDivElement;
    this.banner = root.querySelector('.rui-banner') as HTMLDivElement;
    const pill = (c: number) => `<button type="button" class="rui-ch${c === RCh.NAV ? ' na' : ''}" data-act="ch" data-i="${c}">${c === ALL ? 'ALL' : RCH_NAMES[c]}<s></s></button>`;
    let h = `<div class="rui-row"><em>-NORMAL-</em>${pill(ALL)}`;
    for (let c = 0; c < NORMAL_CHANNELS; c++) h += pill(c);
    h += '</div><div class="rui-row"><em>-SPECIAL-</em>';
    for (let c = NORMAL_CHANNELS; c < RCH_NAMES.length; c++) h += pill(c);
    this.chans.innerHTML = h + '</div>';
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
      if (this.open || this.ordersOpen) {
        const r = (root.querySelector('.rui-frame') as HTMLElement).getBoundingClientRect();
        if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) e.stopPropagation();
      }
    }, true);
    this.apply();
  }

  /** A tapped control. */
  act(t: HTMLElement): void {
    const a = t.dataset.act, D = this.game.radioDialogue, i = +(t.dataset.i || 0);
    switch (a) {
      case 'expand': this.open = true; break;
      case 'toggle': this.open = !this.open; if (!this.open) { this.ordersOpen = false; this.form = -1; } break;
      case 'ch': this.ch = i; this.open = true; this.save(); break;
      case 'orders': this.ordersOpen = !this.ordersOpen; this.form = -1; break;
      case 'order': this.order(i, t.dataset.m || 'QUICK'); break;
      case 'form': this.form = i; this.formSel = {}; break;
      case 'cycle': { const f = t.dataset.f || ''; this.formSel[f] = ((this.formSel[f] | 0) + 1) % (FORMS[this.form].find((x) => x[0] === f)![2].length); break; }
      case 'send': {
        const opts: any = {};
        for (const [f, , ch] of FORMS[this.form]) opts[f] = ch[this.formSel[f] | 0];
        if (opts.casualties) opts.casualties = parseInt(opts.casualties, 10);
        const idx = INF_ORDERS.findIndex((o) => o.k === this.form);
        this.order(idx, 'DETAILED', opts);
        this.form = -1;
        break;
      }
      case 'veh': this.vehicleOrder(t.dataset.v || ''); break;
      case 'sub': {
        const id = +(t.dataset.c || 0), what = t.dataset.s || '';
        if (what === 'ADDITIONS') { this.addCom = this.addCom === id ? -1 : id; break; }
        if (what === 'UPDATE TARGET') { const A = [0, 0]; this.aimPoint(A); D.sub(id, what, `${A[0]},${A[1]}`); break; }
        D.sub(id, what);
        break;
      }
      case 'prio': this.addPrio = (this.addPrio + (t.dataset.d === '-' ? PRIO.length - 1 : 1)) % PRIO.length; break;
      case 'add': D.sub(this.addCom, 'ADDITIONS', PRIO[this.addPrio]); this.addCom = -1; break;
      case 'banner': this.ch = RCh.COM; this.open = true; break;
      case 'offer': D.answerOffer(t.dataset.y === '1'); break;
      case 'line': { const x = +(t.dataset.x || NaN), z = +(t.dataset.z || NaN); if (Number.isFinite(x) && this.hud && this.hud.ping) { this.hud.ping(x, z); this.stats.pings++; } break; }
    }
    this.apply();
  }

  private save(): void { try { localStorage.setItem(STORE, JSON.stringify({ ch: this.ch })); } catch { /* ignore */ } }

  private apply(): void {
    this.el.classList.toggle('open', this.open);
    this.el.classList.toggle('orders', this.ordersOpen);
    this.chans.querySelectorAll('.rui-ch').forEach((b) => b.classList.toggle('on', +(b as HTMLElement).dataset.i! === this.ch));
    this.key = '';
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
    return gridRef(x, z, this.game.map.terrain.size / 2, f > 0.67 ? 100 : f > 0.34 ? 300 : 1000);
  }

  // ---------------------------------------------------------------- orders

  /** Readiness of infantry order i: '' ready, else why not. */
  readiness(i: number): string {
    const g = this.game, p = g.player, team = p.team, R = g.ai && g.ai.radio, time = g.time, o = INF_ORDERS[i];
    const left = (this.cool.get(o.k) ?? -1e9) + o.cd - time;
    if (left > 0) return `${Math.ceil(left)} s`;
    if (!p.alive) return 'DEAD';
    const cap = (t: number) => !R || !R.capacityKnown || R.capacity[team * RADIO_TYPE_COUNT + t] > 0;
    switch (o.k) {
      case CK.AIR: return cap(RadioType.CAS_REQUEST) ? '' : 'NO AIR';
      case CK.ARTY: return cap(RadioType.FIRE_MISSION) ? '' : 'NO GUNS';
      case CK.EXTRACT: return cap(RadioType.EXTRACT_REQUEST) ? '' : 'NO LIFT';
      case CK.SUPPLY: return cap(RadioType.LOGISTICS_REQUEST) ? '' : 'NO TRUCK';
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

  /** Issues infantry order i in `mode` (DETAILED with the form's opts). */
  order(i: number, mode: string, opts: any = {}): void {
    const g = this.game, p = g.player, D = g.radioDialogue, o = INF_ORDERS[i];
    if (!o || !D) return;
    const why = this.readiness(i);
    if (why) { this.stats.ordersBlocked++; D.line(p.team, RCh.HQ, 0, 9, 'HQ', p.pos.x, p.pos.z, o.label, why.toLowerCase(), 0, 0, 3); return; }
    const A = [0, 0];
    this.aimPoint(A);
    if (g.radioLog) g.radioLog._mute = p.id;
    const ok = D.order(o.k, mode, A[0], A[1], opts);
    if (g.radioLog) g.radioLog._mute = -1;
    if (!ok) { this.stats.ordersBlocked++; return; }
    this.cool.set(o.k, g.time);
    this.stats.orders++;
    // ARTILLERY DETAILED · CREEPING: two more lifts 60 m and 120 m further along the line of fire, 10 s apart.
    if (o.k === CK.ARTY && opts.ordnance === 'CREEPING') {
      const dx = A[0] - p.pos.x, dz = A[1] - p.pos.z, d = Math.hypot(dx, dz) || 1, sq = p.squad ? p.squad.id : -1;
      for (let k = 1; k <= 2; k++) this.pendingFires.push({ t: g.time + 10 * k, x: A[0] + (dx / d) * 60 * k, z: A[1] + (dz / d) * 60 * k, team: p.team, sender: p.id, squad: sq });
    }
    if (this.hud && this.hud.ping) this.hud.ping(o.k === CK.AIR || o.k === CK.ARTY ? A[0] : p.pos.x, o.k === CK.AIR || o.k === CK.ARTY ? A[1] : p.pos.z);
    this.ordersOpen = false;
  }

  private vehicleOrder(v: string): void {
    const D = this.game.radioDialogue;
    if (v === 'repair') D.order(CK.REPAIR, '', 0, 0);
    else if (v === 'tow') D.order(CK.TOW, '', 0, 0);
    else if (v === 'runway') D.order(CK.RUNWAY, '', 0, 0);
    else if (v === 'avail') D.toggleAvailable();
    else if (v === 'squads') D.toggleOpen();
    this.stats.orders++;
  }

  private ordersHtml(): string {
    const g = this.game, p = g.player, D = g.radioDialogue, v = p.vehicle;
    if (this.form >= 0) {
      const o = INF_ORDERS.find((x) => x.k === this.form)!;
      return `<div class="rui-oh">${o.label} · DETAILED</div>` + FORMS[this.form].map(([f, label, ch]) =>
        `<div class="rui-orow"><span>${label}</span><button type="button" class="rui-ob on" data-act="cycle" data-f="${f}">${ch[this.formSel[f] | 0]} ▸</button></div>`).join('') +
        `<div class="rui-orow"><button type="button" class="rui-ob go" data-act="send">SEND</button><button type="button" class="rui-ob" data-act="orders">BACK</button></div>`;
    }
    let h = '';
    if (v) {
      const jet = v.isAircraft && v.def.kind === 'jet', ground = v.def.kind === 'ground';
      h += '<div class="rui-oh">VEHICLE</div><div class="rui-orow wrap">' +
        `<button type="button" class="rui-ob" data-act="veh" data-v="repair">REQUEST REPAIR</button>` +
        (ground ? `<button type="button" class="rui-ob" data-act="veh" data-v="tow">REQUEST TOWING</button>` : '') +
        `<button type="button" class="rui-ob${D.available ? ' on' : ''}" data-act="veh" data-v="avail">AVAILABLE FOR COMMISSIONS</button>` +
        (v.seats.length > 2 ? `<button type="button" class="rui-ob${D.openForSquads ? ' on' : ''}" data-act="veh" data-v="squads">OPEN FOR SQUADS</button>` : '') +
        (jet ? `<button type="button" class="rui-ob" data-act="veh" data-v="runway">RUNWAY REQUEST</button>` : '') + '</div>';
    }
    h += '<div class="rui-oh">INFANTRY</div>';
    INF_ORDERS.forEach((o, i) => {
      const why = this.readiness(i);
      h += `<div class="rui-orow${why ? ' off' : ''}"><span>${o.label}${why ? `<em>${esc(why)}</em>` : ''}</span>` +
        o.modes.map((m) => m === 'DETAILED' ? `<button type="button" class="rui-ob" data-act="form" data-i="${o.k}">DETAILED</button>`
          : `<button type="button" class="rui-ob" data-act="order" data-i="${i}" data-m="${m}">${m.replace('QUICK-', '')}</button>`).join('') + '</div>';
    });
    return h;
  }

  // ---------------------------------------------------------------- channel membership

  /** Does ring slot i belong on channel c for the player? */
  private member(R: any, i: number, c: number, p: any, flagZone: any): boolean {
    const lc = R.ch[i];
    if (c === ALL) return lc < NORMAL_CHANNELS;
    if (c < NORMAL_CHANNELS) return lc === c;
    switch (c) {
      case RCh.SQUAD: return lc === RCh.SQUAD || (p.squad && R.squad[i] === p.squad.id && lc === RCh.INF);
      case RCh.COM: return lc === RCh.COM;
      case RCh.OPS: return p.squad && p.squad.opId >= 0 && R.op[i] === p.squad.opId;
      case RCh.FLAG: return !!flagZone && Number.isFinite(R.x[i]) && (R.x[i] - flagZone.x) ** 2 + (R.z[i] - flagZone.z) ** 2 < flagZone.r2 && lc !== RCh.AIR && lc !== RCh.CREW;
      case RCh.CREW: return lc === RCh.CREW && !!p.vehicle && R.veh[i] === p.vehicle.id;
    }
    return false;
  }

  private flagZone(p: any): any {
    const g = this.game;
    for (const f of g.capture.flags) {
      const r = (f.radius || 40) * 1.6;
      if ((f.x - p.pos.x) ** 2 + (f.z - p.pos.z) ** 2 < r * r) return { x: f.x, z: f.z, r2: r * r, name: f.name };
    }
    return null;
  }

  // ---------------------------------------------------------------- render (4 Hz)

  update(): void {
    const g = this.game, D = g.radioDialogue, p = g.player;
    if (!D || !p) return;
    this.el.classList.toggle('hidden', g.mode !== 'playing');
    if (g.mode !== 'playing') return;
    this.fires();
    const team = p.team, f = this.commFactor(team), latency = (1 - f) * 8, time = g.time, R = D.rings[team];
    const fz = this.flagZone(p);
    // One pass over the newest 200 lines: the visible tab's lines, and every channel's unread count / worst severity.
    const unread = new Uint8Array(16), worst = new Int8Array(16).fill(-1);
    const vis: number[] = [];
    for (let k = 0; k < 200; k++) {
      const i = R.newest(k);
      if (i < 0 || time - R.t[i] > 300) break;
      if (!(R.flags[i] & LF.MINE) && time - R.t[i] < latency) continue;
      for (let c = ALL; c < RCH_NAMES.length; c++) {
        if (!this.member(R, i, c, p, fz)) continue;
        if (c === this.ch) { if (vis.length < 40) vis.push(i); }
        else if (R.seq[i] > this.lastSeen[c + 1]) { unread[c + 1]++; if (R.sev[i] > worst[c + 1]) worst[c + 1] = R.sev[i]; }
      }
    }
    if (vis.length && (this.open || this.ch !== ALL)) this.lastSeen[this.ch + 1] = Math.max(this.lastSeen[this.ch + 1], R.seq[vis[0]]);
    // Banner / offer.
    const com = D.bannerCom >= 0 ? D.commissions.find((c: any) => c.active && c.id === D.bannerCom) : null;
    const showBanner = com && time - D.bannerT < 14;
    const key = `${vis.length ? R.seq[vis[0]] : 0}|${this.ch}|${this.open}|${this.ordersOpen}|${this.form}|${JSON.stringify(this.formSel)}|${Math.round(f * 10)}|${Array.from(unread).join(',')}|${showBanner ? `${com.id}:${com.state}:${Math.round(com.eta / 10)}` : ''}|${D.offer.active}|${this.addCom}:${this.addPrio}|${this.ch === RCh.COM ? Math.floor(time) : 0}|${p.vehicle ? p.vehicle.id : -1}|${D.available}|${D.openForSquads}|${this.ordersOpen ? Math.floor(time) : 0}`;
    if (key === this.key) return;
    this.key = key;
    // Bar: channel tag and the newest line.
    const cur = this.bar.querySelector('.rui-cur') as HTMLElement, tick = this.bar.querySelector('.rui-tick') as HTMLElement;
    cur.textContent = this.ch === ALL ? 'ALL' : RCH_NAMES[this.ch];
    if (this.ch === RCh.NAV) tick.textContent = NAV_STATUS;
    else if (vis.length) { const i = vis[0]; tick.innerHTML = `<b>${esc(R.from[i])}</b> ${esc(D.text(team, i))}`; }
    else tick.innerHTML = '<span class="rui-quiet">Radio quiet</span>';
    const top = vis.length ? R.sev[vis[0]] : 0, recent = vis.length && time - R.t[vis[0]] < 20;
    (this.bar.querySelector('.rui-dot') as HTMLElement).className = `rui-dot ${recent ? SEV_CSS[top] : ''}`;
    // Channel pills: unread badge in the colour of the worst severity.
    this.chans.querySelectorAll('.rui-ch').forEach((b) => {
      const c = +(b as HTMLElement).dataset.i!, s = b.querySelector('s') as HTMLElement, n = unread[c + 1];
      s.textContent = n ? String(Math.min(n, 99)) : ''; s.className = n ? SEV_CSS[Math.max(0, worst[c + 1])] : '';
      if (n) (b as HTMLElement).title = SEV_NAMES[Math.max(0, worst[c + 1])];
    });
    if (this.open) {
      const nf = nameframeClass();
      let h = '';
      if (this.ch === RCh.NAV) h = `<p class="rui-quiet">NAV — ${NAV_STATUS}</p>`;
      if (this.ch === RCh.COM) h += this.comHtml();
      if (this.ch === RCh.FLAG && !fz) h += '<p class="rui-quiet">Not inside a flag perimeter.</p>';
      if (this.ch === RCh.CREW && !p.vehicle) h += '<p class="rui-quiet">Not in a vehicle.</p>';
      for (const i of vis) {
        const age = Math.max(0, time - R.t[i]), mine = (R.flags[i] & LF.MINE) || R.from[i] === 'You', o = R.out[i];
        h += `<div class="rl ${SEV_CSS[R.sev[i]]}${mine ? ` mine ${nf}` : ''}${age > 60 ? ' old' : ''}" data-act="line" data-x="${Number.isFinite(R.x[i]) ? R.x[i].toFixed(0) : ''}" data-z="${Number.isFinite(R.z[i]) ? R.z[i].toFixed(0) : ''}">` +
          `<i>${RCH_NAMES[R.ch[i]]}</i><b>${esc(R.from[i])}</b> ${esc(D.text(team, i))}` +
          `${o ? `<em class="o-${OUT_NAMES[o].toLowerCase()}">${OUT_NAMES[o]}</em>` : ''}<u>${this.grid(R.x[i], R.z[i], f)} · ${age < 60 ? `${age.toFixed(0)}s` : `${(age / 60).toFixed(0)}m`}</u></div>`;
      }
      this.lines.innerHTML = h || '<p class="rui-quiet">Nothing on this channel.</p>';
    }
    if (this.ordersOpen) this.ordersEl.innerHTML = this.ordersHtml();
    // Banner beneath the frame: acceptance, then any PLAYER COMMISSION offer.
    let b = '';
    if (showBanner) b += `<div class="rui-acc" data-act="banner"><b>✔ ${CK_NAMES[com.kind]}</b> ${esc(com.cs || 'HQ')} · ${OUT_NAMES[com.state] || 'ACCEPTED'}${com.eta > 1 ? ` · ETA ${Math.round(com.eta)} s` : ''}<u>COM ▸</u></div>`;
    if (D.offer.active) b += `<div class="rui-acc offer"><b>PLAYER COMMISSION</b> ${esc(D.offer.from)}: ${esc(D.offer.text)}<span><button type="button" class="rui-ob go" data-act="offer" data-y="1">ACCEPT</button><button type="button" class="rui-ob" data-act="offer" data-y="0">DECLINE</button></span></div>`;
    this.banner.innerHTML = b;
  }

  private comHtml(): string {
    const D = this.game.radioDialogue;
    const act = D.commissions.filter((c: any) => c.active);
    if (!act.length) return '<p class="rui-quiet">No active requests. ORDERS to request support.</p>';
    return act.map((c: any) => {
      const subs = SUBS[c.kind].map((s) => `<button type="button" class="rui-ob" data-act="sub" data-c="${c.id}" data-s="${s}">${s}</button>`).join('');
      const wheel = this.addCom === c.id ? `<div class="rui-orow"><button type="button" class="rui-ob" data-act="prio" data-d="-">◀</button><b class="rui-prio">${PRIO[this.addPrio]}</b><button type="button" class="rui-ob" data-act="prio" data-d="+">▶</button><button type="button" class="rui-ob go" data-act="add">ADD</button></div>` : '';
      return `<div class="rui-com"><div><b>${CK_NAMES[c.kind]}</b>${c.mode ? ` · ${esc(c.mode)}` : ''} · ${esc(c.cs || 'HQ')} · ${OUT_NAMES[c.state] || 'ACCEPTED'}${c.eta > 1 && !c.arrived ? ` · ETA ${Math.round(c.eta)} s` : ''}</div><div class="rui-orow wrap">${subs}</div>${wheel}</div>`;
    }).join('');
  }

  /** Creeping-barrage lifts due. */
  private fires(): void {
    const g = this.game, time = g.time, R = g.ai && g.ai.radio;
    if (!R) return;
    for (let k = this.pendingFires.length - 1; k >= 0; k--) {
      const f = this.pendingFires[k];
      if (time < f.t) continue;
      R.publish(RadioType.FIRE_MISSION, f.team, f.sender, f.squad, f.x, g.map.terrain.height(f.x, f.z), f.z, -1, 3, time);
      this.pendingFires.splice(k, 1);
    }
  }
}
