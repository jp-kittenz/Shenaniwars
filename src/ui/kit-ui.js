/**
 * Loadout, bag and loot panels (G2 / G3).
 *
 *  - LOADOUT (main menu): primary, secondary, heavy utility (each with the attachments in its sockets), the utility kit (6.5 kg) and the bag (600 g); saved per
 *    side in localStorage and applied every time the player spawns.
 *  - BAG (in play: BAG button / Tab): the bag's items; tap one to use it (on the friendly you look at within 2.5 m,
 *    or yourself), drag it onto one of the four quick slots. The quick bar (HUD, keys 3–6) uses them in one tap.
 *  - LOOT (in play: look at a body, LOOT / E): what the body carried; tap to take, or TAKE ALL.
 */
import { ITEMS, ARSENAL } from '../weapons/arsenal-data.js';
import { ATTACHMENTS, SOCKETS, DEFAULT_ATTACHMENTS, fits, validSwaps } from '../weapons/attachments-data.js';
import { FACTIONS } from '../entities/factions.js';
import { CONFIG } from '../core/config.js';
import { kitWeights, kitError, canAdd, packUses, defaultKit, UTILITY_CAP, BAG_CAP } from '../systems/inventory.js';

const KEY = 'shenaniwars.loadout.v1';
const UTIL_GROUPS = [['drones', 'DRONES'], ['mines', 'MINES'], ['throwables', 'THROWABLES'], ['straps', 'STRAPS (2)'], ['vision', 'VISION (1)']];

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

const SOCKET_NAMES = { optic: 'SIGHT', muzzle: 'MUZZLE', under: 'UNDER', side: 'SIDE', mag: 'MAG' };

/** Saved player loadouts by team: {primary, secondary, heavy, kit, att: {weapon id: {socket: attachment}}}. */
export function loadSaved() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch { return {}; }
}
function save(all) { try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* storage full / private mode */ } }

/** Loadouts saved before night vision was issued get a 1-lens tube once (if it fits); removing it later sticks. */
function issueNvg(L) {
  const k = L.kit;
  if (L.nvIssued || Object.keys(k.util).some((id) => ITEMS[id] && ITEMS[id].group === 'vision') || !canAdd(k, 'nvg1')) return k;
  return { util: { ...k.util, nvg1: 1 }, bag: k.bag, quick: k.quick };
}

export class KitUI {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    this.root = el('div', 'kit-modal hidden');
    this.root.addEventListener('pointerdown', (e) => e.stopPropagation());
    document.body.appendChild(this.root);
    this.mode = '';
    /** HUD quick bar (4 slots). */
    this.quick = el('div', 'kit-quick hidden');
    this.qs = [0, 1, 2, 3].map((i) => {
      const b = el('button', 'kit-q'); b.type = 'button';
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); this.useQuick(i); });
      this.quick.appendChild(b);
      return b;
    });
    (document.getElementById('hud') || document.body).appendChild(this.quick);
    this._quickKey = '';
    this.loot = null;
  }

  get open() { return this.mode !== ''; }

  close() {
    this.mode = ''; this.loot = null;
    this.root.classList.add('hidden');
    this.root.textContent = '';
    if (this.game.input) this.game.input.enabled = this.game.mode === 'playing';
  }

  _frame(title) {
    this.root.textContent = '';
    this.root.classList.remove('hidden');
    const box = el('div', 'kit-box');
    const head = el('div', 'kit-head');
    head.appendChild(el('b', '', title));
    const x = el('button', 'kit-x', 'CLOSE'); x.type = 'button';
    x.addEventListener('click', () => this.close());
    head.appendChild(x);
    box.appendChild(head);
    this.root.appendChild(box);
    return box;
  }

  // ------------------------------------------------------------------ loadout (menu)

  /** The saved loadout for a team, or the default one. */
  loadoutFor(team) {
    const f = FACTIONS[CONFIG.teams[team].faction], all = loadSaved(), L = all[team];
    const ok = (slot, id) => !!id && f.arsenal[slot].includes(id);
    return {
      primary: L && ok('primary', L.primary) ? L.primary : f.arsenal.primary[0],
      secondary: L && ok('secondary', L.secondary) ? L.secondary : f.arsenal.secondary[0],
      heavy: L && (L.heavy === '' || ok('heavy', L.heavy)) ? L.heavy : '',
      kit: L && L.kit && !kitError(L.kit) ? issueNvg(L) : defaultKit(1, 0),
      nvIssued: 1,
      // what he has swapped on his guns, by weapon and socket
      att: validSwaps(L && L.att, ARSENAL),
    };
  }

  openLoadout(team) {
    this.mode = 'loadout';
    const f = FACTIONS[CONFIG.teams[team].faction];
    const L = this.loadoutFor(team);
    L.kit = { util: { ...L.kit.util }, bag: { ...L.kit.bag }, quick: (L.kit.quick || []).slice() };
    const render = () => {
      // (re-rendered on every change: keep the scroll position, or a phone jumps back to the top on each tap)
      const prev = this.root.querySelector('.kit-box'), st = prev ? prev.scrollTop : 0;
      const box = this._frame(`LOADOUT · ${f.name || CONFIG.teams[team].name}`);
      const body = el('div', 'kit-body');
      box.appendChild(body);
      // 1-3: weapons
      const weap = el('div', 'kit-col');
      for (const [slot, label] of [['primary', 'PRIMARY'], ['secondary', 'SECONDARY'], ['heavy', 'HEAVY UTILITY']]) {
        const own = weap.appendChild(el('div', 'kit-slot'));
        own.appendChild(el('h4', '', label));
        const sel = el('select', 'kit-sel');
        if (slot === 'heavy') sel.appendChild(Object.assign(el('option', '', '— NONE —'), { value: '' }));
        for (const id of f.arsenal[slot]) {
          const a = ARSENAL[id];
          sel.appendChild(Object.assign(el('option', '', `${a.name} · ${a.cat.toUpperCase()} · ${a.kg || '?'} KG`), { value: id }));
        }
        sel.value = L[slot];
        sel.addEventListener('change', () => { L[slot] = sel.value; render(); });
        own.appendChild(sel);
        this._sockets(own, L, L[slot]);
      }
      body.appendChild(weap);
      // 4: utility, 5: bag
      const w = kitWeights(L.kit);
      const util = el('div', 'kit-col');
      util.appendChild(el('h4', '', `UTILITY · ${(w.util / 1000).toFixed(2)} / ${(UTILITY_CAP / 1000).toFixed(1)} KG`));
      util.appendChild(this._meter(w.util / UTILITY_CAP));
      for (const [grp, gl] of UTIL_GROUPS) {
        util.appendChild(el('h5', '', gl));
        for (const id in ITEMS) if (ITEMS[id].group === grp) util.appendChild(this._row(L.kit, id, false, render));
      }
      body.appendChild(util);
      const bag = el('div', 'kit-col');
      bag.appendChild(el('h4', '', `BAG · ${w.bag} / ${BAG_CAP} G`));
      bag.appendChild(this._meter(w.bag / BAG_CAP));
      for (const id in ITEMS) if (ITEMS[id].group === 'light' && id !== 'bag') bag.appendChild(this._row(L.kit, id, true, render));
      body.appendChild(bag);
      const foot = el('div', 'kit-foot');
      const err = kitError(L.kit);
      foot.appendChild(el('span', 'kit-err', err));
      const dflt = el('button', '', 'DEFAULT'); dflt.type = 'button';
      dflt.addEventListener('click', () => { L.kit = defaultKit(1, 0); render(); });
      const ok = el('button', 'primary', 'SAVE'); ok.type = 'button';
      ok.disabled = !!err;
      ok.addEventListener('click', () => {
        const all = loadSaved();
        L.kit.quick = (L.kit.quick || []).filter((q) => L.kit.bag[q] > 0);
        for (const id in L.kit.bag) if (L.kit.quick.length < 4 && !L.kit.quick.includes(id)) L.kit.quick.push(id);
        all[team] = L; save(all);
        this.game.playerKit = null;
        this.close();
      });
      foot.appendChild(dflt); foot.appendChild(ok);
      box.appendChild(foot);
      box.scrollTop = st;
    };
    render();
  }

  /** What is mounted on weapon `id`: one choice for each socket that takes more than its issue. */
  _sockets(col, L, id) {
    if (!id || !DEFAULT_ATTACHMENTS[id]) return;
    const a = ARSENAL[id], box = el('div', 'kit-att');
    for (const slot of SOCKETS) {
      const list = fits(id, a.cat, slot, a.att);
      if (list.length < 2) continue;
      const row = el('label', ''), sel = el('select', 'kit-sel'), own = L.att[id];
      row.appendChild(el('span', '', SOCKET_NAMES[slot]));
      for (const k of list) sel.appendChild(Object.assign(el('option', '', ATTACHMENTS[slot][k].name), { value: k }));
      sel.value = own && own[slot] || list[0];
      sel.dataset.socket = slot;
      sel.addEventListener('change', () => { L.att = validSwaps({ ...L.att, [id]: { ...L.att[id], [slot]: sel.value } }, ARSENAL); });
      row.appendChild(sel);
      box.appendChild(row);
    }
    if (box.childNodes.length) col.appendChild(box);
  }

  _meter(f) {
    const m = el('div', 'kit-meter'), i = el('i');
    i.style.transform = `scaleX(${Math.min(1, f).toFixed(3)})`;
    if (f > 1) m.classList.add('over');
    m.appendChild(i);
    return m;
  }

  _row(kit, id, bag, render) {
    const it = ITEMS[id], row = el('div', 'kit-row');
    const n = bag ? Math.ceil((kit.bag[id] || 0) / packUses(id)) : kit.util[id] || 0;
    row.appendChild(el('span', 'kit-n', String(n)));
    row.appendChild(el('span', 'kit-name', `${it.name}`));
    row.appendChild(el('span', 'kit-g', `${it.g + (it.extra || 0)} G`));
    const minus = el('button', '', '−'), plus = el('button', '', '+');
    minus.type = plus.type = 'button';
    minus.disabled = n <= 0;
    plus.disabled = !canAdd(kit, id);
    minus.addEventListener('click', () => {
      if (bag) { kit.bag[id] = Math.max(0, (kit.bag[id] || 0) - packUses(id)); if (!kit.bag[id]) delete kit.bag[id]; }
      else { kit.util[id] = Math.max(0, (kit.util[id] || 0) - 1); if (!kit.util[id]) delete kit.util[id]; }
      render();
    });
    plus.addEventListener('click', () => {
      if (bag) kit.bag[id] = (kit.bag[id] || 0) + packUses(id); else kit.util[id] = (kit.util[id] || 0) + 1;
      render();
    });
    row.appendChild(minus); row.appendChild(plus);
    return row;
  }

  // ------------------------------------------------------------------ bag (in play)

  openBag() {
    const g = this.game, s = g.player;
    if (!s.kit || !s.alive || s.vehicle) return;
    this.mode = 'bag';
    g.input.enabled = false;
    if (document.pointerLockElement) document.exitPointerLock?.();
    const render = () => {
      const box = this._frame('BAG');
      const w = kitWeights(s.kit);
      box.appendChild(el('div', 'kit-sub', `${w.bag} / ${BAG_CAP} G · tap to use (on the friendly you face, or yourself) · drag onto a quick slot`));
      const grid = el('div', 'kit-grid');
      for (const id in s.kit.bag) {
        if (!(s.kit.bag[id] > 0)) continue;
        const it = ITEMS[id], t = el('div', 'kit-tile');
        t.appendChild(el('b', '', it.name));
        t.appendChild(el('span', '', it.uses ? `× ${s.kit.bag[id]}` : 'TOOL'));
        t.dataset.id = id;
        this._dragTile(t, id, s, render);
        grid.appendChild(t);
      }
      box.appendChild(grid);
      const util = Object.keys(s.kit.util).filter((k) => s.kit.util[k] > 0).map((k) => `${ITEMS[k].name} ×${s.kit.util[k]}`);
      if (util.length) box.appendChild(el('div', 'kit-sub', `UTILITY: ${util.join(' · ')}`));
      const qrow = el('div', 'kit-qrow');
      for (let i = 0; i < 4; i++) {
        const q = el('div', 'kit-qslot');
        const id = s.kit.quick[i];
        q.textContent = id && ITEMS[id] ? `${i + 3}: ${ITEMS[id].name}` : `${i + 3}: —`;
        q.dataset.q = String(i);
        qrow.appendChild(q);
      }
      box.appendChild(qrow);
    };
    render();
  }

  /** Tap = use; drag onto a quick slot = assign. */
  _dragTile(t, id, s, render) {
    let start = null, ghost = null;
    t.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      start = { x: e.clientX, y: e.clientY };
      try { t.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    });
    t.addEventListener('pointermove', (e) => {
      if (!start) return;
      if (!ghost && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) {
        ghost = t.cloneNode(true); ghost.classList.add('kit-ghost'); document.body.appendChild(ghost);
      }
      if (ghost) { ghost.style.left = `${e.clientX - 40}px`; ghost.style.top = `${e.clientY - 20}px`; }
    });
    const up = (e) => {
      if (!start) return;
      if (ghost) {
        ghost.remove(); ghost = null;
        const hit = document.elementFromPoint(e.clientX, e.clientY);
        const q = hit && hit.closest ? hit.closest('.kit-qslot') : null;
        if (q) { s.kit.quick[+q.dataset.q] = id; this._quickKey = ''; }
        render();
      } else if (e.type === 'pointerup') {
        this.useItem(id);
        render();
      }
      start = null;
    };
    t.addEventListener('pointerup', up);
    t.addEventListener('pointercancel', up);
  }

  /** Uses bag item `id` on the friendly the player faces within 2.5 m, or on himself. */
  useItem(id) {
    const g = this.game, s = g.player;
    if (!s.kit || !s.alive || !g.inventory) return;
    const t = this._facedFriend() || s;
    const msg = g.inventory.use(s, t, id) || (ITEMS[id] && ITEMS[id].tool && g.utilities ? g.utilities.useTool(s, id) : '');
    g.bus.emit('notice', msg || `${ITEMS[id] ? ITEMS[id].name : id}: NOT NEEDED`);
  }

  useQuick(i) {
    const s = this.game.player;
    if (!s.kit || !s.kit.quick[i]) return;
    this.useItem(s.kit.quick[i]);
  }

  _facedFriend() {
    const g = this.game, s = g.player;
    const sy = Math.sin(s.yaw), cy = Math.cos(s.yaw);
    let best = null, bd = 2.5;
    for (const o of g.soldiers) {
      // a downed enemy too: the special tier (SF and operators treat him and take him prisoner)
      if (o === s || !o.alive || (o.team !== s.team && !o.downed) || o.vehicle || o.pow) continue;
      const dx = o.pos.x - s.pos.x, dz = o.pos.z - s.pos.z, d = Math.hypot(dx, dz);
      if (d > bd || (dx * sy + dz * cy) / (d || 1) < 0.7) continue;
      bd = d; best = o;
    }
    return best;
  }

  // ------------------------------------------------------------------ loot

  openLoot(L) {
    const g = this.game, s = g.player;
    if (!L || !s.kit) return;
    this.mode = 'loot'; this.loot = L;
    g.input.enabled = false;
    if (document.pointerLockElement) document.exitPointerLock?.();
    const render = () => {
      const box = this._frame(L.team === s.team ? 'LOOT · FRIENDLY' : 'LOOT · ENEMY');
      const w = kitWeights(s.kit);
      box.appendChild(el('div', 'kit-sub', `your bag ${w.bag} / ${BAG_CAP} G · utility ${(w.util / 1000).toFixed(2)} / ${(UTILITY_CAP / 1000).toFixed(1)} KG`));
      const grid = el('div', 'kit-grid');
      const add = (id, label, n) => {
        const t = el('button', 'kit-tile'); t.type = 'button';
        t.appendChild(el('b', '', label)); t.appendChild(el('span', '', `× ${n}`));
        t.addEventListener('click', () => { const got = g.inventory.take(s, L, id); g.bus.emit('notice', got ? `TOOK ${label}` : 'NO ROOM'); render(); });
        grid.appendChild(t);
      };
      let rounds = 0;
      for (const wid in L.ammo) rounds += L.ammo[wid];
      if (rounds > 0) add('ammo', 'AMMUNITION', rounds);
      for (const id in L.bag) if (L.bag[id] > 0) add(id, ITEMS[id].name, L.bag[id]);
      for (const id in L.util) if (L.util[id] > 0) add(id, ITEMS[id].name, L.util[id]);
      if (!grid.childNodes.length) grid.appendChild(el('div', 'kit-sub', 'NOTHING USEFUL LEFT'));
      box.appendChild(grid);
      const all = el('button', 'primary', 'TAKE ALL'); all.type = 'button';
      all.addEventListener('click', () => { g.inventory.takeAll(s, L); render(); });
      box.appendChild(all);
    };
    render();
  }

  // ------------------------------------------------------------------ per frame

  update() {
    const g = this.game, s = g.player, on = g.mode === 'playing' && s.alive && !s.vehicle && !!s.kit;
    this.quick.classList.toggle('hidden', !on);
    if (this.open && (!s.alive || s.vehicle || g.mode !== 'playing')) this.close();
    if (!on || (this._qt = (this._qt || 0) + 1) % 8) return; // (the quick bar refreshes a few times a second)
    let key = '';
    for (let i = 0; i < 4; i++) { const id = s.kit.quick[i]; key += `${id || ''}:${id ? s.kit.bag[id] || 0 : 0}|`; }
    if (key === this._quickKey) return;
    this._quickKey = key;
    for (let i = 0; i < 4; i++) {
      const id = s.kit.quick[i], b = this.qs[i];
      const n = id ? s.kit.bag[id] || 0 : 0;
      b.textContent = id && ITEMS[id] ? `${ITEMS[id].name.split(' ')[0]}${ITEMS[id].uses ? ` ${n}` : ''}` : '—';
      b.disabled = !id || n <= 0;
    }
  }
}
