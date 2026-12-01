/**
 * Operations panel (tap the minimap): every operation of your side — standard, special and logistic — in one
 * touch-scrollable list, newest running first and the last finished ones after them. Tap an operation for its full
 * record in the operation structure (name, id, importance, operating status, every stage and fallback with its %,
 * squads / vehicles / roles / participants, joint, reason, prioritized roles and vehicles, when it is carried out,
 * medium, style, behaviour, transportation, type, supporting factors, area, fallback). It sits above the touch
 * controls, so its own scrolling and taps never move or aim the soldier; the rest of the screen still does.
 */
const FAM = { standard: 'STD', special: 'SO', logistic: 'LOG' };
const TABS = ['ALL', 'STANDARD', 'SPECIAL', 'LOGISTIC'];
const TAB_FAM = [null, 'standard', 'special', 'logistic'];

export class OpsPanel {
  constructor(game, parent) {
    this.game = game;
    this.open = false; this.tab = 0; this.sel = null; this._t = 0; this._sig = '';
    const root = (this.el = document.createElement('div'));
    root.id = 'ops'; root.className = 'hidden';
    root.innerHTML = '<div class="ops-head"><b>OPERATIONS</b><span class="ops-tabs"></span><button class="ops-x" type="button" aria-label="Close">✕</button></div><div class="ops-body"></div>';
    this.tabs = root.querySelector('.ops-tabs');
    this.body = root.querySelector('.ops-body');
    TABS.forEach((t, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = t;
      b.addEventListener('click', (e) => { e.stopPropagation(); this.tab = i; this.sel = null; this._sig = ''; this.render(true); });
      this.tabs.appendChild(b);
    });
    root.querySelector('.ops-x').addEventListener('click', (e) => { e.stopPropagation(); this.toggle(false); });
    this.body.addEventListener('click', (e) => {
      const row = e.target.closest('[data-key]');
      if (row) { this.sel = row.dataset.key; this._sig = ''; this.body.scrollTop = 0; this.render(true); return; }
      if (e.target.closest('.ops-back')) { this.sel = null; this._sig = ''; this.render(true); }
    });
    // Keep the panel's touches to itself (no look / fire underneath).
    for (const ev of ['pointerdown', 'pointermove', 'pointerup', 'touchstart', 'touchmove', 'wheel']) root.addEventListener(ev, (e) => e.stopPropagation(), { passive: true });
    parent.appendChild(root);
  }

  toggle(on = !this.open) {
    this.open = on;
    this.el.classList.toggle('hidden', !on);
    if (on) { this._sig = ''; this.render(true); }
  }

  /** All records of the player's side. */
  records() {
    const g = this.game, team = g.player ? g.player.team : 0, out = [];
    const cmd = g.ai && g.ai.commanders[team];
    if (cmd && cmd.records) cmd.records(out);
    const FO = g.fieldOps;
    if (FO && FO.special && FO.special.records) FO.special.records(team, out);
    if (g.logisticOps && g.logisticOps.records) g.logisticOps.records(team, out);
    return out;
  }

  update(dt) {
    if (!this.open) return;
    if ((this._t -= dt) > 0) return;
    this._t = 0.5;
    this.render(false);
  }

  render(force) {
    const all = this.records(), fam = TAB_FAM[this.tab];
    for (let i = 0; i < this.tabs.children.length; i++) this.tabs.children[i].classList.toggle('on', i === this.tab);
    if (this.sel) {
      const r = all.find((x) => x.key === this.sel);
      if (!r) { this.sel = null; return this.render(true); }
      const html = this.detail(r);
      if (force || html !== this._sig) { this._sig = html; this.body.innerHTML = html; }
      return;
    }
    const rows = all.filter((r) => !fam || r.family === fam);
    const ORDER = { standard: 0, special: 1, logistic: 2 };
    const waiting = (r) => (r.stage === 'waiting for a vehicle' ? 1 : 0);
    const running = rows.filter((r) => r.endedAgo === undefined).sort((a, b) => ORDER[a.family] - ORDER[b.family] || waiting(a) - waiting(b) || b.importance - a.importance);
    const done = rows.filter((r) => r.endedAgo !== undefined);
    let html = '';
    if (!rows.length) html = '<p class="ops-empty">No operations right now — garrisons and squads on their own initiative.</p>';
    for (const r of running) html += this.row(r);
    if (done.length) { html += '<p class="ops-sep">FINISHED</p>'; for (const r of done) html += this.row(r); }
    if (force || html !== this._sig) { const top = this.body.scrollTop; this._sig = html; this.body.innerHTML = html; this.body.scrollTop = top; }
  }

  row(r) {
    const cur = r.stages.find((s) => s.name.toLowerCase() === String(r.stage).split(' ')[0].toLowerCase()) || r.fallbacks.find((s) => s.name.toLowerCase() === String(r.stage).toLowerCase());
    const pct = cur ? Math.round(cur.pct * 100) : 0, fin = r.endedAgo !== undefined;
    return `<div class="ops-row ${r.family}${fin ? ' fin' : ''}" data-key="${esc(r.key)}">` +
      `<div class="ops-r1"><i>${FAM[r.family]}</i><b>${esc(r.name)}</b><span>${Math.round(r.importance * 100)}%</span></div>` +
      `<div class="ops-r2">${esc(r.type)} · ${esc(r.area)}</div>` +
      `<div class="ops-r3">${fin ? esc(r.outcome || 'finished') : `${esc(r.status)} · ${esc(r.stage)}`}</div>` +
      (fin ? '' : `<div class="ops-bar"><span style="width:${pct}%"></span></div>`) + '</div>';
  }

  detail(r) {
    const S = r.family === 'special', Lg = r.family === 'logistic', P = S ? 'SPECIAL OPERATION' : Lg ? 'LOGISTIC OPERATION' : 'OPERATION';
    const line = (k, v) => `<div class="ops-kv"><em>${k}</em><span>${esc(String(v))}</span></div>`;
    const bars = (list) => list.map((s) => `<div class="ops-st${s.name.toLowerCase() === String(r.stage).split(' ·')[0].toLowerCase() ? ' cur' : ''}"><em>${esc(s.name)}</em><i><span style="width:${Math.round(s.pct * 100)}%"></span></i><b>${Math.round(s.pct * 100)}%</b></div>`).join('');
    let h = '<button class="ops-back" type="button">‹ ALL OPERATIONS</button>';
    h += `<h3>${esc(r.name)}</h3>`;
    h += line(`${P} ID`, `${FAM[r.family]}-${r.team === 0 ? 'P' : 'T'}-${r.id}`);
    if (S) h += line('SPECIAL OPERATION STATUS', r.status);
    else if (Lg) h += line('LOGISTIC OPERATION STATUS', r.status);
    h += line('IMPORTANCE', `${Math.round(r.importance * 100)} %`);
    if (!S && !Lg) h += line('OPERATING STATUS', r.status);
    if (r.outcome) h += line('OUTCOME', `${r.outcome} (${Math.round(r.endedAgo || 0)} s ago)`);
    h += `<div class="ops-sub">STATUS — ${esc(r.stage)}</div>` + bars(r.stages);
    if (r.fallbacks.length) h += '<div class="ops-sub">FALLBACKS</div>' + bars(r.fallbacks);
    if (S) h += line('SPECIAL FORCES TEAM', r.team_name || '—');
    else if (!Lg) h += line('SQUADS INVOLVED', r.squads);
    h += line('VEHICLES INVOLVED', `${r.vehicles}${r.vehicleTypes.length ? ' — ' + r.vehicleTypes.join(', ') : ''}`);
    h += line('ROLES INVOLVED', r.roles.join(', ') || '—');
    h += line('TOTAL PARTICIPANTS', r.participants);
    h += line('JOINT', r.joint);
    h += '<div class="ops-gap"></div>';
    h += line('REASON', r.reason || '—');
    h += line(S || Lg ? 'PRIORITIZED SUBROLES' : 'PRIORITIZED ROLES', r.prioRoles.join(', ') || '—');
    h += line('PRIORITIZED VEHICLES', r.prioVehicles.join(', ') || '—');
    if (!S && !Lg) h += line('PLANNED PARTICIPANT POPULATION', r.plannedPop ?? '—');
    h += line('TO BE CARRIED OUT ON', `TIME: ${r.time} · WEATHER: ${r.weather}`);
    h += line('OPERATING MEDIUM', r.medium);
    h += line('EXECUTION STYLE', r.style);
    if (!Lg) h += line('BEHAVIOR OF EXECUTION', r.behavior || 'None');
    h += line('TRANSPORTATION', r.transport);
    h += line(S || Lg ? 'OPERATING TYPE' : 'OPERATION TYPE', r.type);
    h += line('SUPPORTING FACTORS', r.supports.join(', '));
    h += line('AREA FOR OPERATION', r.area);
    h += line('FALLBACK', r.fallback);
    h += line('RUNNING FOR', `${Math.round(r.age)} s`);
    return h;
  }
}

function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }
