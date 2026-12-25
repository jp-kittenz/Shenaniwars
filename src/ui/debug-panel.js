import { meter, PHYS, VEH, SHIPS, AIR, AI, MEN, NAV, FX, OTHER, CULL, SHADOW, MAIN, POST, METER, GAP, GAME, DRAW, WAIT, STEP, STEPS, DPR, PROGS, SWAPS, TAGS, COLS, KEEP, SUBS, SUB_NAMES, S_MOVE,
  T_FULL, T_SMALL, T_BOX, T_DPR, T_POLL, T_FULL_LATE, T_SMALL_LATE } from '../systems/frame-meter.js';

/** Which commit the page was built from (vite.config.js). @type {{commit: string, branch: string}} */
// @ts-ignore
const BUILD = typeof __BUILD__ === 'undefined' ? { commit: 'dev', branch: '?' } : __BUILD__;
/** Milliseconds between two texts; two counts of the draws by owner; two looks at the memory; two questions to Android (its thermal forecast answers NaN when asked more than once in 10 s). */
const TEXT = 450, OWNERS = 2000, MEMORY = 5000, NATIVE = 15000;
const THERMAL = ['none', 'light', 'MODERATE', 'SEVERE', 'CRITICAL', 'EMERGENCY', 'SHUTDOWN'];
const MB = 1048576;

/** (module (func (result v128) v128.const i32x4 0 0 0 0)): only an engine with 128-bit SIMD takes it. */
const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 22, 1, 20, 0, 253, 12, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 11]);

const yes = (/** @type {any} */ x) => (x ? 'yes' : 'no');
const ms = (/** @type {number} */ x) => (x >= 9.95 ? x.toFixed(0) : x.toFixed(1));
const k = (/** @type {number} */ n) => (n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : `${(n / 1000).toFixed(0)}k`);
const clock = (/** @type {number} */ t) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/**
 * The debug readout (?debug, or DEBUG in the menu): what the device is, where the frame's time goes, what is in the battle, how
 * much memory it holds. What is measured every frame is in systems/frame-meter.js and makes no garbage; the text is written
 * twice a second. Two pages on a phone, one below the other on a desktop; COPY puts both and the last minute in figures on
 * the clipboard.
 */
export class DebugPanel {
  /** @param {any} game @param {HTMLElement} el */
  constructor(game, el) {
    this.game = game; this.el = el; this.on = false; this.page = 0;
    this.text = el.appendChild(document.createElement('span'));
    const button = (/** @type {string} */ name, /** @type {() => void} */ act) => {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'dbg-btn'; b.textContent = name;
      // (the look and move thumbs read the same touches)
      for (const t of ['touchstart', 'touchmove', 'touchend', 'mousedown', 'pointerdown', 'pointerup']) b.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
      b.addEventListener('click', (e) => { e.stopPropagation(); act(); });
      return b;
    };
    this.bar = document.createElement('div'); this.bar.className = 'dbg-bar';
    this.copyBtn = button('COPY', () => { this.copy(); });
    this.pageBtn = button('PAGE 1/2', () => { this.page ^= 1; this.pageBtn.textContent = `PAGE ${this.page + 1}/2`; this._at = 0; this._ownersAt = -1e9; });
    this.bar.append(this.copyBtn, this.pageBtn); el.append(this.bar);
    /** Every answer of the resolution scaler's trials so far: [game clock, words]. @type {[number, string][]} */
    this.trials = [];
    this._at = 0; this._ownersAt = -1e9; this._memAt = -1e9; this._natAt = -1e9; this._note = '';
    /** Memory of the page, MB: used, reserved, limit, and when the figure last moved. */
    this.heap = { used: 0, total: 0, limit: 0, moved: 0, wasm: 0 };
    /** Android's answer (debug APK only): the last one, and the range since the readout was turned on. @type {any} */
    this.nat = null; this.therm = { lo: 9, hi: -1, headLo: Infinity, headHi: -Infinity, ramLo: Infinity, low: 0, asked: 0 };
    this._stepsPer = '-'; this._was = { steps: 0, frames: 0 };
  }

  /** @param {boolean} on */
  set(on) {
    this.on = on;
    this.el.classList.toggle('hidden', !on);
    meter.enable(on, this.game.render);
    if (on && !this.head) this._once();
    this._at = 0;
  }

  /** Every frame while the readout is on. */
  update() {
    const now = performance.now();
    // (once a scaler trial has an answer it stays, whatever happens to the scaler afterwards)
    const note = this.game.render.governor.note;
    if (note && note !== this._note) { this._note = note; this.trials.push([this.game.clock.real, note]); }
    if (now - this._memAt > MEMORY) { this._memAt = now; const was = meter.to(METER); this._memory(now); meter.to(was); }
    if (this.native && now - this._natAt > NATIVE) { this._natAt = now; this._ask(); }
    if (now - this._at < TEXT) return;
    this._at = now;
    const was = meter.to(METER);
    // (counting draws slows the frame it is done in down: only where the counts are looked at)
    const desktop = !document.body.classList.contains('touch');
    if ((this.page === 1 || desktop) && now - this._ownersAt > OWNERS) this._count(now);
    this._tick();
    this.text.textContent = desktop ? `${this._time()}\n\n${this._draws(false)}\n${this._desktop()}` : this.page ? this._draws(true) : this._time();
    meter.to(was);
  }

  _count(now) { this._ownersAt = now; this.game.renderStats.begin(); }

  /** What does not change while the page is open. */
  _once() {
    const g = this.game, N = /** @type {any} */ (navigator), W = /** @type {any} */ (window), S = g.renderStats.device;
    const C = W.Capacitor, app = !!(C && C.isNativePlatform && C.isNativePlatform());
    // (the plugin is only in the debug APK: android/app/src/debug)
    this.native = app && !!(C.PluginHeaders && C.PluginHeaders.some((/** @type {any} */ p) => p.name === 'Diagnostics')) ? C : null;
    const ua = /Chrome\/([\d.]+)/.exec(N.userAgent);
    this.kind = this.native ? 'debug' : app ? 'release' : 'web';
    this.wv = ua ? ua[1] : 'n/a';
    this.cpu = `${N.hardwareConcurrency || '?'} cores${N.deviceMemory ? ` ${N.deviceMemory} GB` : ''}`;
    let simd = false; try { simd = WebAssembly.validate(SIMD); } catch { /* none */ }
    this.caps = `simd ${yes(simd)}  coi ${yes(W.crossOriginIsolated)}  sab ${yes(typeof W.SharedArrayBuffer !== 'undefined')}  dtq ${g.gpuTimer.ext ? 'yes' : 'off'}`;
    this.gpu = S.gpu && S.gpu !== 'null' ? S.gpu : 'n/a';
    this.head = `build ${BUILD.commit} ${BUILD.branch} ${this.kind}`;
  }

  /** The page's memory as Chromium tells it: used and total count typed arrays' memory too, the limit is for V8's own objects alone (so used may well be above it). */
  _memory(now) {
    const H = this.heap, P = this.game.physics, M = /** @type {any} */ (performance).memory;
    H.wasm = P && P.memory ? P.memory.buffer.byteLength / MB : 0;
    if (!M) return;
    if (M.usedJSHeapSize / MB !== H.used) H.moved = now;
    H.used = M.usedJSHeapSize / MB; H.total = M.totalJSHeapSize / MB; H.limit = M.jsHeapSizeLimit / MB;
  }

  _ask() {
    meter.polled = true;
    this.native.nativePromise('Diagnostics', 'read', {}).then((/** @type {any} */ r) => {
      const T = this.therm; this.nat = r; T.asked++;
      if (r.webView) this.wv = r.webView;
      if (r.thermal >= 0) { T.lo = Math.min(T.lo, r.thermal); T.hi = Math.max(T.hi, r.thermal); }
      if (r.headroom >= 0) { T.headLo = Math.min(T.headLo, r.headroom); T.headHi = Math.max(T.headHi, r.headroom); }
      T.ramLo = Math.min(T.ramLo, r.availMb); if (r.low) T.low++;
    }, () => { this.native = null; });
  }

  _tick() {
    const C = this.game.clock, L = this._was, n = C.frames - L.frames;
    if (n > 0) { this._stepsPer = ((C.steps - L.steps) / n).toFixed(1); L.steps = C.steps; L.frames = C.frames; }
  }

  /** The scaler's trial: the last answer and when it was given. */
  _tried() {
    const R = this.game.render, G = R.governor, T = this.trials;
    if (!T.length) return `x${R.minScale.toFixed(2)} tried: ${R.minScale > 0.99 ? 'has no lower step' : G.trial ? 'trying now' : 'not yet'}`;
    const [t, words] = T[T.length - 1];
    return `${words} (at ${clock(t)}${T.length > 1 ? `, trial ${T.length}` : ''}${G.trial ? ', trying again' : ''})`;
  }

  _fpsLine() {
    const g = this.game, R = g.render, F = meter.gaps;
    return `${g.fps || '-'} fps${g.fpsCap ? ` (cap ${g.fpsCap})` : g._lock30 ? ' (locked to 30)' : ''}  ${R.qualityName}${R.mobile ? ' mobile' : ' desktop'}  `
      + (F[4] ? `frame ms: median ${F[0].toFixed(0)}  p95 ${F[1].toFixed(0)}  max ${F[2].toFixed(0)}  over 34: ${F[3]}/${F[4]}` : 'frame ms: sampling…');
  }

  _gameLine() {
    const A = meter.avg, G = this.game.gpuTimer;
    return `game ${ms(A[GAME] || 0)} draw ${ms(A[DRAW] || 0)} wait ${ms(A[WAIT] || 0)}  GPU ${G.ms < 0 ? '?' : G.ms.toFixed(0)}  main thread ${this.game.render.cpuAvg.toFixed(0)} ms  GCs full ${meter.gc.full} small ${meter.gc.small}`;
  }

  _dprLine() {
    const R = this.game.render, el = R.renderer.domElement, I = R.renderer.info, d = R.devicePixelRatio;
    return `DPR ${(d * R.resScale).toFixed(2)} (${(d * R.minScale).toFixed(2)}-${d.toFixed(2)} of ${(window.devicePixelRatio || 1).toFixed(2)}) ${R.pixelWidth}x${R.pixelHeight}${el.width !== R.pixelWidth ? ` > ${el.width}x${el.height}` : ''}`
      + `  geo ${I.memory.geometries} tex ${I.memory.textures} prog ${I.programs ? I.programs.length : 0}`;
  }

  /** @param {any} A  a row of the meter */
  _gameParts(A) {
    return `phys ${ms(A[PHYS])} veh ${ms(A[VEH])} ships ${ms(A[SHIPS])} air ${ms(A[AIR])} ai ${ms(A[AI] + A[MEN])} (men ${ms(A[MEN])}) nav ${ms(A[NAV])} fx ${ms(A[FX])} other ${ms(A[OTHER])}`;
  }

  /** What `ai` and `ships` are made of: the average of each piece and, after the slash, its longest in the last two seconds. */
  _pieces() {
    const B = meter.subAvg, T = meter.subTop, name = (/** @type {number} */ i) => `${SUB_NAMES[i]} ${ms(B[i])}/${ms(T[i])}`;
    const a = [], s = [];
    for (let i = 0; i < SUBS; i++) (i < S_MOVE ? a : s).push(name(i));
    return `ai ${a.join(' ')}\nships ${s.join(' ')}`;
  }

  /** @param {any} A */
  _drawParts(A) { return `cull ${ms(A[CULL])} shadow ${ms(A[SHADOW])} main ${ms(A[MAIN])} post ${ms(A[POST])}`; }

  /** What happened in a frame, in words. @param {any} A */
  _tags(A) {
    const t = A[TAGS], out = [];
    if (A[STEPS] > 1) out.push(`${A[STEPS]}steps`);
    if (t & T_FULL) out.push('fullGC'); else if (t & T_FULL_LATE) out.push('fullGC?');
    if (t & T_SMALL) out.push('smallGC'); else if (t & T_SMALL_LATE) out.push('smallGC?');
    if (t & T_BOX) out.push('emitBox');
    if (A[PROGS] > 0) out.push(`prog+${A[PROGS]}`);
    if (A[SWAPS] > 0) out.push(`shipSwap${A[SWAPS] > 1 ? `x${A[SWAPS]}` : ''}`);
    if (t & T_DPR) out.push('dprChange');
    if (t & T_POLL) out.push('poll');
    return out.join(' ');
  }

  /** Page 1: where the time goes. (The long lines first: on a phone the last four have the medical buttons beside them.) */
  _time() {
    const g = this.game, R = g.render, A = meter.avg, B = meter.slow, C = g.clock, E = g.environment, H = this.heap, W = g.physics.world, ctl = g.playerCtl, sv = ctl.sightView;
    const tod = E.timeOfDay === 'NIGHT' || E.timeOfDay === 'MIDNIGHT' ? 'night' : E.timeOfDay === 'DUSK' || E.timeOfDay === 'SUNSET' ? 'dusk' : 'day';
    const rain = E.weather === 'LIGHT_RAIN' || E.weather === 'HEAVY_STORM' ? 'rain' : 'clear', n = A[STEPS] || 0, each = n > 0.01 ? A[STEP] / n : 0;
    let men = 0, veh = 0, crewed = 0, ships = 0;
    for (let i = 0; i < g.soldiers.length; i++) if (g.soldiers[i].alive) men++;
    for (let i = 0; i < g.vehicles.list.length; i++) { const v = g.vehicles.list[i]; if (v.alive && !v.def.static) { veh++; if (v.occupied) crewed++; } }
    for (let i = 0; i < g.ships.list.length; i++) if (g.ships.list[i].alive) ships++;
    const N = this.nat, T = this.therm;
    const lines = [
      `${this.head}  wv ${this.wv}  ${this.cpu}  ${this.caps}`,
      `gpu ${this.gpu}  fov ${R.camera.fov.toFixed(1)} scoped ${sv.on && sv.scoped && ctl.adsT > 0.5 ? 'YES' : 'no'}  tod ${tod} (${rain})`,
      this._fpsLine(),
      this._tried(),
      this._gameLine(),
      `time ${clock(C.real)}  sim ${clock(C.sim)}  steps ${this._stepsPer}/f${g.substeps ? ` (max ${g.substeps})` : ''}  step ${ms(each)} ms x ${n.toFixed(1)} = ${ms(A[STEP] || 0)} of game ${ms(A[GAME] || 0)}`,
      `game ${this._gameParts(A)}`,
      `draw ${this._drawParts(A)}  calls ${R.renderer.info.render.calls}  meter ${(A[METER] || 0).toFixed(1)}`,
      B[GAP] ? `slowest ${ms(B[GAP])}: game ${ms(B[GAME])} draw ${ms(B[DRAW])} wait ${ms(B[WAIT])}  ${this._tags(B)}` : 'slowest: sampling…',
      B[GAP] ? ` ${this._gameParts(B)}` : '',
      B[GAP] ? ` ${this._drawParts(B)}  step ${ms(B[STEPS] ? B[STEP] / B[STEPS] : 0)}` : '',
      `${this._dprLine()}  DPR changes ${meter.dprs}`,
      `ent men ${men}/${g.soldiers.length} veh ${crewed}/${veh} ships ${ships}`,
      `shots ${g.combat.projectiles.active} puffs ${g.rocketFX._alive + g.particles._count}  col ${W.colliders.len()} bod ${W.bodies.len()}`,
      `wasm ${H.wasm ? H.wasm.toFixed(1) : 'n/a'} jsHeap~ ${H.used ? `${H.used.toFixed(0)}/${H.total.toFixed(0)} MB with arrays, V8 limit ${H.limit.toFixed(0)} without` : 'n/a'}`,
      N ? `therm ${N.thermal < 0 ? 'n/a' : `${N.thermal} ${THERMAL[N.thermal] || ''}`} headroom ${N.headroom >= 0 ? N.headroom.toFixed(2) : 'n/a'}` : `therm n/a (${this.kind === 'debug' ? 'asking' : this.kind})`,
      N ? `ram ${N.availMb}/${N.totalMb}${N.low ? ' LOW' : ''} appPss ${N.appPssMb} MB` : 'ram n/a',
    ];
    return lines.filter(Boolean).join('\n');
  }

  /** Page 2: what is drawn. One frame in every two seconds is broken down by owner. (The DPR stands on page 1.) @param {boolean} alone  not under page 1 */
  _draws(alone) {
    const S = this.game.renderStats, s = S.last, top = `${alone ? `${this.head}\n${this._fpsLine()}\n${this._tried()}\n${this._gameLine()}\n` : ''}${this._pieces()}\n`;
    if (!s) return `${top}sampling…`;
    const P = s.passes, L = s.lights;
    return `${top}AA ${[s.msaa ? `${s.msaa}x` : S.device.canvasAA ? 'canvas' : '', s.fxaa ? 'FXAA' : ''].filter(Boolean).join('+') || 'off'}  sharp ${s.sharp || 'off'}  SSAO ${s.ssao ? 'on' : 'off'}  lights ${L.total}: ${L.dir} sun ${L.hemi} sky ${L.point} point ${L.spot} spot  multi_draw ${S.device.multiDraw ? 'YES' : 'NO'}${this.game.vehicles.batches ? '' : ' (vehicles unbatched)'}\n`
      + `calls ${s.calls}: main ${P.main} shadow ${P.shadow} post ${P.post} other ${P.viewmodel + P.smoke + P.other}  tris ${k(s.tris)} (shadow ${k(s.shadowTris)})`
      // (triangles and pieces count every pass: a model that also casts into two shadow maps stands three times in them)
      + `  below: tris main+shadow pieces\n${s.owners.slice(0, 9).map((/** @type {any} */ o) => `${k(o.tris).padStart(5)} ${String(o.calls - o.shadow).padStart(3)}+${String(o.shadow).padEnd(2)} ${String(o.draws).padStart(4)} ${o.owner}`).join('\n')}`;
  }

  /** On a desktop there is room for the AI as well: its figures, and what it knows about the soldier or vehicle under the crosshair. */
  _desktop() {
    const g = this.game, cam = g.render.camera, d = cam.getWorldDirection(this._dir || (this._dir = cam.position.clone()));
    const t = g.ai.explainAt(cam.position.x, cam.position.y, cam.position.z, d.x, d.y, d.z);
    return `chunks ${g.chunks.stats.visible}/${g.chunks.stats.built} built\n${g.ai.statsLine()}${t ? `\n--- under the crosshair ---\n${t}` : ''}`;
  }

  /** The last minute of play in figures. */
  summary() {
    const R = meter.rows, now = performance.now(), n = Math.min(meter.n, KEEP), row = [];
    for (let j = 0; j < n; j++) { const i = (meter.n - 1 - j) % KEEP; if (now - meter.at[i] > 60000) break; row.push(i); }
    if (!row.length) return 'last 60 s: no frames of play';
    const col = (/** @type {number} */ c) => Float32Array.from(row, (i) => R[i * COLS + c]).sort();
    const line = (/** @type {string} */ name, /** @type {number} */ c) => { const a = col(c), m = a.length; return `${name.padEnd(8)}${a[m >> 1].toFixed(1).padStart(8)}${a[Math.min(m - 1, Math.floor(m * 0.95))].toFixed(1).padStart(8)}${a[m - 1].toFixed(1).padStart(8)}`; };
    const count = (/** @type {number} */ bit) => row.reduce((a, i) => a + (R[i * COLS + TAGS] & bit ? 1 : 0), 0), sum = (/** @type {number} */ c) => row.reduce((a, i) => a + R[i * COLS + c], 0);
    const d = col(DPR), steps = sum(STEPS), T = this.therm, slow = row.slice().sort((a, b) => R[b * COLS + GAP] - R[a * COLS + GAP]).slice(0, 5);
    return [`last 60 s of play: ${row.length} frames, ms`, `${''.padEnd(8)}${'median'.padStart(8)}${'p95'.padStart(8)}${'worst'.padStart(8)}`,
      line('frame', GAP), line('game', GAME), line('draw', DRAW), line('wait', WAIT),
      line('phys', PHYS), line('veh', VEH), line('ships', SHIPS), line('air', AIR), line('ai', AI), line('men', MEN), line('nav', NAV), line('fx', FX), line('other', OTHER),
      line('cull', CULL), line('shadow', SHADOW), line('main', MAIN), line('post', POST), line('meter', METER),
      ...SUB_NAMES.map((name, j) => { const a = Float32Array.from(row, (i) => meter.subRows[i * SUBS + j]).sort(), m = a.length; return ` ${j < S_MOVE ? 'ai' : 'ships'} ${name}`.padEnd(16) + `${a[m >> 1].toFixed(1)}`.padStart(6) + a[Math.min(m - 1, Math.floor(m * 0.95))].toFixed(1).padStart(8) + a[m - 1].toFixed(1).padStart(8); }),
      `steps ${(steps / row.length).toFixed(2)} a frame, ${steps ? (sum(STEP) / steps).toFixed(2) : '-'} ms each`,
      `DPR min ${d[0].toFixed(2)} max ${d[d.length - 1].toFixed(2)}`,
      `frames with a full GC ${count(T_FULL)}, a small GC ${count(T_SMALL)}, emitBox ${count(T_BOX)}, dprChange ${count(T_DPR)}, new shaders ${row.filter((i) => R[i * COLS + PROGS] > 0).length}, shipSwap ${row.filter((i) => R[i * COLS + SWAPS] > 0).length}, poll ${count(T_POLL)}`,
      `thermal since the readout was turned on: status ${T.hi < 0 ? 'n/a' : `${T.lo}-${T.hi}`}, headroom ${T.headHi >= 0 ? `${T.headLo.toFixed(2)}-${T.headHi.toFixed(2)}` : 'n/a'}, least free RAM ${T.asked ? `${T.ramLo} MB, LOW ${T.low} of ${T.asked} polls` : 'n/a'}`,
      'slowest frames:', ...slow.map((i) => { const A = R.subarray(i * COLS, i * COLS + COLS); return `${ms(A[GAP])}: game ${ms(A[GAME])} draw ${ms(A[DRAW])} wait ${ms(A[WAIT])} | ${this._gameParts(A)} | ${this._drawParts(A)} | ${this._tags(A)}`; }),
    ].join('\n');
  }

  /** Everything as text. */
  all() {
    return [`Shenaniwars ${this.head}`, navigator.userAgent, '', this._time(), '', this._draws(false), '',
      `scaler trials: ${this.trials.length ? this.trials.map(([t, w]) => `${clock(t)} ${w}`).join('; ') : 'none yet'}`,
      this.heap.used ? `jsHeap~ last moved ${((performance.now() - this.heap.moved) / 1000).toFixed(0)} s ago (Chromium rounds it and seldom refreshes it)` : '', '', this.summary()].join('\n');
  }

  /** COPY: to the clipboard, by whichever way the device allows. */
  async copy() {
    const B = this.copyBtn;
    // (the draws by owner are counted afresh: the frame after this one)
    if (this.game.mode === 'playing') { this._count(performance.now()); await new Promise((r) => { requestAnimationFrame(() => requestAnimationFrame(r)); }); }
    const text = this.all(); let ok = false;
    this.copied = text;
    if (this.native) ok = await this.native.nativePromise('Diagnostics', 'copy', { text }).then(() => true, () => false);
    if (!ok) ok = await Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => true, () => false);
    if (!ok) {
      const T = document.createElement('textarea');
      T.value = text; T.style.cssText = 'position:fixed;opacity:0'; document.body.append(T); T.select();
      try { ok = document.execCommand('copy'); } catch { /* not allowed */ }
      T.remove();
    }
    B.textContent = ok ? 'COPIED' : 'FAILED';
    setTimeout(() => { B.textContent = 'COPY'; }, 1500);
  }
}
