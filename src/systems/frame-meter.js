/**
 * Where a frame's main-thread time goes, for the debug readout (ui/debug-panel.js). One clock runs through the frame: `to(part)`
 * books what has passed since the last call on the part under way and goes on to the next, so the parts add up to the whole.
 * Off, a frame pays a few comparisons; on, one performance.now() a change and no garbage (the lists are made when it is first
 * turned on). A WebView's clock is only good to 0.1 ms: single changes are rough, their averages are not.
 */

/** Parts of the game's steps (the first nine), of handing the picture over (four), and this readout itself. */
export const PHYS = 0, VEH = 1, SHIPS = 2, AIR = 3, AI = 4, MEN = 5, NAV = 6, FX = 7, OTHER = 8, CULL = 9, SHADOW = 10, MAIN = 11, POST = 12, METER = 13;
export const PARTS = 14;
/** Between two frames: nothing is booked. */
const IDLE = 14;

/** Columns of a frame's row in the record: the parts, then these. */
export const GAP = 14, GAME = 15, DRAW = 16, WAIT = 17, STEP = 18, STEPS = 19, DPR = 20, PROGS = 21, SWAPS = 22, TAGS = 23;
export const COLS = 24;

/** What AI (the first nine) and SHIPS (the rest) are made of, on a clock of their own beside the parts: `sub(k)`. */
export const A_GRID = 0, A_SEE = 1, A_THINK = 2, A_RAYS = 3, A_TACTIC = 4, A_COMMAND = 5, A_SQUADS = 6, A_ORDERS = 7, A_ACT = 8, S_MOVE = 9, S_CREW = 10, S_GUNS = 11, S_OPS = 12, S_PLACE = 13, S_DRAW = 14;
export const SUB_NAMES = ['grid', 'see', 'think', 'rays', 'tactics', 'command', 'squads', 'orders', 'act', 'move', 'crew', 'guns', 'ops', 'place', 'draw'];
export const SUBS = SUB_NAMES.length;

/** What else happened in a frame (TAGS). */
export const T_FULL = 1, T_SMALL = 2, T_BOX = 4, T_DPR = 8, T_POLL = 16, T_FULL_LATE = 32, T_SMALL_LATE = 64;

/** Frames kept: a minute at 60 a second and some to spare. */
export const KEEP = 4096;
/** Seconds the averages reach back; milliseconds the slowest frame is looked for in; a longer gap is the game put aside. */
const REACH = 1000, WINDOW = 2000, ASIDE = 1500;

export class FrameMeter {
  constructor() {
    this.on = false;
    /** Milliseconds of the frame under way by part; the part under way, and since when. */
    this.cur = new Float64Array(PARTS); this.part = IDLE; this.t = 0;
    /** Of the frame under way: all fixed steps together, and how many. */
    this.step = 0; this.steps = 0;
    /** The same of the smaller pieces; the one under way (-1: none), and since when. */
    this.piece = new Float64Array(SUBS); this._sub = -1; this._subT = 0;
    /** Counted wherever it happens, on or off: building chunks written anew, ships that changed colliders. */
    this.boxes = 0; this.swaps = 0;
    /** The frame just drawn was broken down by owner (render-stats.js): its draws were slower, so it is not counted. */
    this.sampling = false;
    /** The native side was asked in this frame (debug-panel.js). */
    this.polled = false;
    /** Clearings of the memory since the readout was turned on. */
    this.gc = { full: 0, small: 0 };
    /** Frames on record so far; changes of the resolution seen. */
    this.n = 0; this.dprs = 0;
    this._was = { boxes: 0, swaps: 0, progs: 0, dpr: 0, full: 0, small: 0 };
    this._shadow = null;
  }

  /** On or off. @param {boolean} on @param {any} render  RenderSystem */
  enable(on, render) {
    if (on === this.on) return;
    this.on = on; this.part = IDLE;
    const S = render.renderer.shadowMap;
    if (!on) { S.render = this._shadow; return; }
    if (!this.row) {
      /** The last KEEP frames, COLS numbers each, and when each began. */
      this.rows = new Float32Array(KEEP * COLS); this.at = new Float64Array(KEEP);
      /** Running average of each column, the slowest frame of the window under way, and of the last whole one. */
      this.row = new Float32Array(COLS); this.avg = new Float32Array(COLS); this.worst = new Float32Array(COLS); this.slow = new Float32Array(COLS);
      /** The pieces likewise: every frame kept, the running average, and the longest of each in the window under way and the last whole one (not of one and the same frame). */
      this.subRows = new Float32Array(KEEP * SUBS); this.subAvg = new Float32Array(SUBS); this._subTop = new Float32Array(SUBS); this.subTop = new Float32Array(SUBS);
      /** Gaps of the window under way; the last whole one's: median, 95th of a hundred, longest, over 34 ms, frames. */
      this._gaps = new Float32Array(1024); this._ng = 0; this.gaps = new Float32Array(5);
      this._watchMemory();
    }
    this._ng = 0; this.worst.fill(0); this.avg.fill(0); this._begun = false; this._since = performance.now(); this._fresh = true;
    // (three draws the shadow maps in the middle of a render, after it has placed and looked through the scene)
    const draw = this._shadow = S.render, M = this;
    S.render = function (lights, scene, camera) {
      const was = M.to(SHADOW);
      draw.call(S, lights, scene, camera);
      M.to(was === CULL ? MAIN : was);
    };
  }

  /** The time since the last call goes to the part under way; `part` is next. @param {number} part @returns {number} the part that was under way */
  to(part) {
    const was = this.part;
    if (was === IDLE) return IDLE;
    const now = performance.now();
    this.cur[was] += now - this.t;
    this.t = now; this.part = part;
    return was;
  }

  /** The time since the last call goes to the piece under way; `k` is next, -1 for none of them. (Only called while the readout is on.) @param {number} k */
  sub(k) {
    const now = performance.now();
    if (this._sub >= 0) this.piece[this._sub] += now - this._subT;
    this._sub = k; this._subT = now;
  }

  /** The picture is handed over: what comes before the next frame is none of the game's work. */
  end() { this.to(OTHER); this.part = IDLE; }

  /** A frame begins. @param {number} now */
  begin(now) { this.cur.fill(0); this.piece.fill(0); this._sub = -1; this.step = 0; this.steps = 0; this.t = now; this.part = OTHER; }

  /**
   * Books the frame that has just ended. @param {number} now  start of the next one @param {number} gap  ms between the two
   * @param {number} sim  of which the game's steps took @param {number} draw  and the drawing @param {number} meter  and counting draws
   * @param {any} render @param {boolean} live  a match is on
   */
  book(now, gap, sim, draw, meter, render, live) {
    const W = this._was, G = this.gc, R = /** @type {Float32Array} */ (this.row), c = this.cur;
    const progs = render.renderer.info.programs ? render.renderer.info.programs.length : 0, dpr = render.devicePixelRatio * render.resScale;
    const full = G.full - W.full, small = G.small - W.small;
    const tags = (full ? T_FULL : 0) | (small ? T_SMALL : 0) | (this.boxes !== W.boxes ? T_BOX : 0) | (dpr !== W.dpr ? T_DPR : 0) | (this.polled ? T_POLL : 0);
    const more = progs - W.progs, swaps = this.swaps - W.swaps, first = this._fresh, sampled = this.sampling;
    W.boxes = this.boxes; W.swaps = this.swaps; W.progs = progs; W.dpr = dpr; W.full = G.full; W.small = G.small;
    this._fresh = false; this.sampling = false; this.polled = false;
    if (first || !(gap > 0 && gap < ASIDE)) return;
    if (tags & T_DPR) this.dprs++;
    if (this._ng < this._gaps.length) this._gaps[this._ng++] = gap;
    if (!sampled) {
      // (word of a clearing may come a frame late: it is then noted, with a question mark, on the slowest frame if that was the one before)
      if (this._last && (full || small) && gap < this.worst[GAP]) this.worst[TAGS] |= (full ? T_FULL_LATE : 0) | (small ? T_SMALL_LATE : 0);
      for (let i = 0; i < PARTS; i++) R[i] = c[i];
      const own = c[METER], g = gap - own - meter, game = Math.max(0, sim - own);
      R[METER] = own + meter; R[GAP] = g; R[GAME] = game; R[DRAW] = draw; R[WAIT] = Math.max(0, g - game - draw);
      R[STEP] = this.step; R[STEPS] = this.steps; R[DPR] = dpr; R[PROGS] = more; R[SWAPS] = swaps; R[TAGS] = tags;
      const A = /** @type {Float32Array} */ (this.avg), k = 1 - Math.exp(-gap / REACH);
      const p = this.piece, B = /** @type {Float32Array} */ (this.subAvg), T = /** @type {Float32Array} */ (this._subTop);
      for (let i = 0; i < SUBS; i++) { B[i] += (p[i] - B[i]) * (this._begun ? k : 1); if (p[i] > T[i]) T[i] = p[i]; }
      if (!this._begun) { this._begun = true; A.set(R); } else for (let i = 0; i < DPR; i++) A[i] += (R[i] - A[i]) * k;
      this._last = g > this.worst[GAP];
      if (this._last) this.worst.set(R);
      if (live) { const i = this.n++ % KEEP; this.rows.set(R, i * COLS); this.subRows.set(p, i * SUBS); this.at[i] = now; }
    }
    if (now - this._since < WINDOW || !this._ng) return;
    const a = this._gaps.subarray(0, this._ng).sort(), n = a.length, O = this.gaps;
    let over = 0; for (let i = n - 1; i >= 0 && a[i] > 34; i--) over++;
    O[0] = a[n >> 1]; O[1] = a[Math.min(n - 1, Math.floor(n * 0.95))]; O[2] = a[n - 1]; O[3] = over; O[4] = n;
    this.slow.set(this.worst); this.worst.fill(0); this.subTop.set(this._subTop); this._subTop.fill(0);
    this._ng = 0; this._since = now;
  }

  /**
   * Clearings of the memory, small ones (about a millisecond, several a second) and full ones (the long pauses) apart. An
   * object nobody holds is reported gone after either; one that has been held through two small ones has moved to the
   * old part of the memory, which only a full one clears. So one is held for three small ones, then let go.
   */
  _watchMemory() {
    if (typeof FinalizationRegistry === 'undefined') return;
    const G = this.gc; let held = null, till = 0, by = 0;
    const lay = () => { held = {}; till = G.small + 3; by = performance.now() + 20000; R.register(held, 1); };
    const R = this._registry = new FinalizationRegistry((full) => {
      if (full) { G.full++; lay(); return; }
      G.small++; R.register({}, 0);
      if (held && (G.small >= till || performance.now() > by)) held = null;
    });
    R.register({}, 0); lay();
  }
}

/** The one clock of the page. */
export const meter = new FrameMeter();
