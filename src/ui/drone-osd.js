/**
 * FPV drone OSD (on-screen display), laid out like a Betaflight-style analog OSD: white monospace text with a
 * black edge, flight mode and timer, altitude, pack and cell voltage, the dotted artificial horizon and centre
 * cross, link state and receiver / transmitter gains, firmware, video frame rate, serial, current, mAh used,
 * battery %, throttle (газ) and pitch. Along the bottom the recorder's strip: INANIS MICROELECTRONICS — date and
 * time. Recon drones add REC, zoom, vision mode and the lock box; bombers the camera mount and payload left.
 * "NO IMAGE" when the link is gone. Text is rewritten at 10 Hz (only when changed); the horizon every frame.
 * On the low tier (no post-processing chain) static is a CSS noise layer.
 */
const HOURS = { sunrise: 6.2, morning: 8.6, midday: 12.4, evening: 18.1, dusk: 19.6, night: 22.3, midnight: 0.6 };
const pad = (n, w = 2) => String(Math.floor(n)).padStart(w, '0');

export class DroneOsd {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    const root = (this.root = document.createElement('div'));
    root.id = 'dosd';
    root.className = 'hidden';
    const app = document.getElementById('app') || document.body;
    const touch = document.getElementById('touch');
    app.insertBefore(root, touch || null);
    const el = (cls, txt = '') => { const e = document.createElement('div'); e.className = cls; e.textContent = txt; root.appendChild(e); return e; };
    this.e = {
      mode: el('o mode'), timer: el('o timer'), alt: el('o alt'), volt: el('o volt'),
      link: el('o link'), rx: el('o rx'), tx: el('o tx'), fw: el('o fw'), fps: el('o fps'), sn: el('o sn'),
      amp: el('o amp'), mah: el('o mah'), pct: el('o pct'), thr: el('o thr'), pitch: el('o pitch'),
      extra: el('o extra'), extra2: el('o extra2'), noimg: el('o noimg', 'NO IMAGE'), strip: el('strip'),
    };
    // artificial horizon: two dotted runs with a gap, and the centre cross
    const hz = (this.hz = el('hz'));
    for (const side of ['l', 'r']) {
      const run = document.createElement('div'); run.className = `run ${side}`;
      for (let i = 0; i < 8; i++) run.appendChild(document.createElement('i'));
      hz.appendChild(run);
    }
    el('cross');
    this.lockBox = el('lockbox');
    this.recDot = el('recdot');
    // low tier static
    this.noise = null;
    if (!game.render.post) {
      const c = document.createElement('canvas'); c.width = 160; c.height = 90; c.className = 'noise';
      root.insertBefore(c, root.firstChild);
      this.noise = c; this.nctx = c.getContext('2d'); this.nimg = this.nctx.createImageData(160, 90);
      this.wash = document.createElement('div'); this.wash.className = 'wash';
      root.insertBefore(this.wash, c.nextSibling);
    }
    this._c = {};
    this._acc = 1;
    this.shown = false;
  }

  _set(k, v) { if (this._c[k] !== v) { this._c[k] = v; this.e[k].textContent = v; } }

  show() { if (!this.shown) { this.shown = true; this.root.classList.remove('hidden'); document.body.classList.add('droneview'); } }
  hide() { if (this.shown) { this.shown = false; this.root.classList.add('hidden'); document.body.classList.remove('droneview'); } }

  /** Clock for the strip: today's date, the battle's time of day. */
  clock() {
    const g = this.game, A = g.atmosphere;
    const h0 = A && HOURS[A.time] !== undefined ? HOURS[A.time] : 12;
    const t = (h0 * 3600 + (g.time || 0)) % 86400;
    const d = new Date();
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(t / 3600)}:${pad((t % 3600) / 60)}:${pad(t % 60)}`;
  }

  /**
   * @param {number} dt @param {any} d the drone @param {any} C drone control (camera, link) @param {boolean} live
   */
  update(dt, d, C, live) {
    this.show();
    const f = d.f, L = C.link, W = window.innerWidth, H = window.innerHeight;
    // ---- horizon (every frame): roll and pitch of the camera against the world
    const F = C.fwd, U = C.up;
    const rx = F.y * U.z - F.z * U.y, ry = F.z * U.x - F.x * U.z, rz = F.x * U.y - F.y * U.x; // right = fwd × up
    void rx; void rz;
    const roll = Math.atan2(-ry, U.y), pitch = Math.asin(Math.max(-1, Math.min(1, F.y)));
    const t = Math.tan(C.fov * Math.PI / 360) || 1;
    const off = Math.max(-H * 0.42, Math.min(H * 0.42, Math.tan(pitch) / t * H / 2));
    this.hz.style.transform = `translate(-50%, -50%) rotate(${(-roll * 180 / Math.PI).toFixed(2)}deg) translateY(${off.toFixed(1)}px)`;
    this.hz.style.opacity = L.noImage > 0.5 ? '0' : '1';
    this.e.noimg.style.display = L.noImage > 0.5 ? 'block' : 'none';
    if (this.noise) this._noise(L);
    // ---- lock box (recon)
    if (d.kind === 'recon' && d.rec && d.lock && live) {
      const cam = this.game.render.camera, v = this._v || (this._v = { x: 0, y: 0 });
      // project the locked point
      const p = cam.position, dx = d.lock.x - p.x, dy = d.lock.y - p.y, dz = d.lock.z - p.z;
      const z = dx * F.x + dy * F.y + dz * F.z;
      const Rx = F.y * U.z - F.z * U.y, Ry = F.z * U.x - F.x * U.z, Rz = F.x * U.y - F.y * U.x;
      const sx = (dx * Rx + dy * Ry + dz * Rz) / (z * t * (W / H)), sy = (dx * U.x + dy * U.y + dz * U.z) / (z * t);
      v.x = W / 2 * (1 + sx); v.y = H / 2 * (1 - sy);
      this.lockBox.style.display = z > 0 ? 'block' : 'none';
      this.lockBox.style.transform = `translate(${(v.x - 22).toFixed(0)}px, ${(v.y - 22).toFixed(0)}px)`;
    } else this.lockBox.style.display = 'none';
    this.recDot.style.display = d.kind === 'recon' && d.rec && (this.game.time % 1) < 0.6 ? 'block' : 'none';
    // ---- text (10 Hz)
    this._acc += dt;
    if (this._acc < 0.1) return;
    this._acc = 0;
    const q = live ? f.link : 0, el = this.game.time - d.t0;
    this._set('mode', d.mode === 0 ? 'CRSR*' : f.acro ? 'ACRO*' : 'ANGL*');
    this._set('timer', `${pad(el / 60)}:${pad(el % 60)}`);
    this._set('alt', `${(f.p[1] - d.alt0).toFixed(1)}  alt m`);
    this._set('volt', `${f.packV.toFixed(1)}V   ${f.cellV.toFixed(1)}V`);
    this._set('link', q > 0.45 ? 'link-ok' : q > 0.12 ? 'link-weak' : 'link-lost');
    this._set('rx', `RXg:${(-3.3 - (1 - q) * 38).toFixed(1)}`);
    this._set('tx', `TXg:${(-0.5 - (1 - q) * 11).toFixed(1)}`);
    this._set('fw', `FW:${f.spec.fw}`);
    this._set('fps', `FPS: ${live ? L.fps : 0}`);
    this._set('sn', `SN: ${d.sn}`);
    this._set('amp', `${f.current.toFixed(1)}A`);
    this._set('mah', `${Math.round(f.mahUsed)}  mAh`);
    this._set('pct', `${Math.round(f.soc * 100)} %`);
    this._set('thr', `газ: ${Math.round(f.throttle * 100)} %`);
    this._set('pitch', `pitch:${(f.pitchAngle * 180 / Math.PI).toFixed(1)}`);
    let ex = '', ex2 = '';
    if (d.kind === 'recon') {
      ex = d.rec ? `REC  x${d.zoom.toFixed(1)}  ${['TV', 'THERM', 'NIGHT'][d.vision]}` : `${['TV', 'THERM', 'NIGHT'][d.vision]}`;
      ex2 = d.lock ? `LOCK ${d.lock.kind === 'vehicle' ? 'VEH' : d.lock.kind === 'soldier' ? 'PERS' : 'PT'}` : '';
    } else if (d.kind === 'bomber') {
      ex = `CAM ${d.camDown ? 'DOWN' : 'FWD'}`; ex2 = `DROP ${d.bombs}`;
    } else ex = d.on ? 'ARMED' : '';
    this._set('extra', ex); this._set('extra2', ex2);
    this.e.strip.textContent = `INANIS MICROELECTRONICS — ${this.clock()}`;
  }

  /** Low tier: analog snow and the grey wash. */
  _noise(L) {
    const a = Math.min(1, L.stat * 0.85 + L.noImage * 0.4);
    this.noise.style.opacity = a.toFixed(2);
    this.wash.style.opacity = (L.noImage * 0.75).toFixed(2);
    if (a < 0.02) return;
    const D = this.nimg.data;
    for (let i = 0; i < D.length; i += 4) { const v = (Math.random() * 255) | 0; D[i] = D[i + 1] = D[i + 2] = v; D[i + 3] = 255; }
    this.nctx.putImageData(this.nimg, 0, 0);
  }
}
