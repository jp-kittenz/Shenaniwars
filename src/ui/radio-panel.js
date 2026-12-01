import { Channel } from '../systems/radio-log.js';

const STORE = 'shenaniwars.radio';
const CH_CSS = ['ch-inf', 'ch-veh', 'ch-air', 'ch-shr'];
const BTN_LABEL = ['INF', 'VEH', 'AIR', 'SHARED'];
const TAG = ['INF', 'VEH', 'AIR', 'SHR'];

/**
 * Radio panel (touch-first): a strip of five toggles next to the minimap — minimise, infantry net, ground vehicle
 * net, air net, shared net — over the last calls of your side on the enabled nets. Minimised, it is a single RADIO
 * button with a count of calls you have not seen. The lines never take touches (the move stick and look area work
 * underneath); only the buttons do. Settings persist per device.
 */
export class RadioPanel {
  constructor(game, parent) {
    this.game = game;
    this.on = [true, true, true, true];
    this.min = false;
    try {
      const s = JSON.parse(localStorage.getItem(STORE) || 'null');
      if (s && Array.isArray(s.on) && s.on.length === 4) { this.on = s.on.map(Boolean); this.min = !!s.min; }
    } catch { /* storage blocked: defaults */ }
    this.seen = 0; this.lastSeq = -1;
    const root = (this.el = document.createElement('div'));
    root.id = 'radio';
    const bar = (this.bar = document.createElement('div'));
    bar.className = 'radio-bar';
    this.btnMin = this._btn('–', 'radio-min', () => this.toggleMin());
    this.btnCh = BTN_LABEL.map((label, i) => this._btn(label, `radio-ch ${CH_CSS[i]}`, () => this.toggleChannel(i)));
    this.btnCh[3].title = 'Shared net';
    for (const b of [this.btnMin, ...this.btnCh]) bar.appendChild(b);
    this.badge = document.createElement('b');
    this.badge.className = 'radio-badge';
    this.btnMin.appendChild(this.badge);
    this.lines = document.createElement('div');
    this.lines.className = 'radio-lines';
    root.appendChild(bar); root.appendChild(this.lines);
    parent.appendChild(root);
    // The touch-control layer sits above the HUD: catch taps on the radio buttons first (as the minimap does).
    window.addEventListener('pointerdown', (e) => {
      if (this.game.mode !== 'playing' || root.classList.contains('hidden')) return;
      for (const b of [this.btnMin, ...this.btnCh]) {
        if (b.style.display === 'none') continue;
        const r = b.getBoundingClientRect();
        if (e.clientX < r.left - 4 || e.clientX > r.right + 4 || e.clientY < r.top - 4 || e.clientY > r.bottom + 4) continue;
        e.stopPropagation(); e.preventDefault();
        b._act();
        return;
      }
    }, true);
    this._apply();
  }

  _btn(label, cls, act) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = cls; b.textContent = label; b._act = act;
    return b;
  }

  toggleMin() { this.min = !this.min; this._apply(); this._save(); }

  toggleChannel(i) { this.on[i] = !this.on[i]; this._apply(); this._save(); }

  _save() { try { localStorage.setItem(STORE, JSON.stringify({ on: this.on, min: this.min })); } catch { /* ignore */ } }

  _apply() {
    this.el.classList.toggle('min', this.min);
    this.btnMin.firstChild.nodeValue = this.min ? 'RADIO' : '–';
    for (let i = 0; i < 4; i++) { this.btnCh[i].style.display = this.min ? 'none' : ''; this.btnCh[i].classList.toggle('on', this.on[i]); }
    this.lines.style.display = this.min ? 'none' : '';
    this.lastSeq = -1;
  }

  /** 4 Hz: re-render when something new was said (or lines aged). */
  update() {
    const g = this.game, log = g.radioLog, p = g.player;
    if (!log || !p) return;
    this.el.classList.toggle('hidden', g.mode !== 'playing');
    const team = p.team;
    if (this.min) {
      let unseen = 0;
      for (const e of log.entries) if (e.seq > this.seen && e.team === team && this.on[e.ch] && g.time - e.t < 90) unseen++;
      this.badge.textContent = unseen ? String(Math.min(unseen, 99)) : '';
      return;
    }
    this.badge.textContent = '';
    const lines = log.recent(team, this.on, 4, 75);
    const key = (lines.length ? lines[lines.length - 1].seq : 0) * 100 + Math.floor(g.time / 5);
    if (key === this.lastSeq) return;
    this.lastSeq = key;
    for (const e of lines) if (e.seq > this.seen) this.seen = e.seq;
    const frag = document.createDocumentFragment();
    for (const e of lines) {
      const row = document.createElement('div');
      row.className = `radio-line ${CH_CSS[e.ch]}${e.reply ? ' reply' : ''}${g.time - e.t > 40 ? ' old' : ''}`;
      const tag = document.createElement('i'); tag.textContent = TAG[e.ch];
      const from = document.createElement('b'); from.textContent = e.from;
      row.appendChild(tag); row.appendChild(from); row.appendChild(document.createTextNode(' ' + e.text));
      frag.appendChild(row);
    }
    this.lines.replaceChildren(frag);
  }
}

export { Channel };
