// How finely the picture is drawn: sheds pixels when the device cannot hold the frame rate it runs at and takes them back
// when there is headroom. Every change makes a dozen render targets anew, so there are few and large steps (about a third
// of the pixels each, two or three from the ceiling to the floor), each held for a while; a step up that has to be taken
// back makes the next one wait three times as long (a warm phone does not go up and down).
//
// Where the main thread alone fills the frame, fewer pixels may buy nothing at all, and no browser on a phone says how long
// the graphics chip worked (EXT_disjoint_timer_query is missing). So it is tried: the picture goes straight to the floor,
// and what a frame takes beside the game's own steps (drawing and waiting: the only part pixels can change) is compared
// with what it took before. If that pays, the picture stays there; if not, it gets its pixels back. Either answer is
// looked at again later, for a battle moves on.

/** Seconds the full picture is held before the next step up is tried. */
const UP_WAIT = 45;
/** Seconds of a match before the first trial (the code is still being compiled), of one trial, and after a change that are not counted. */
const FIRST = 15, LAST = 5, SETTLE = 1;
/** Seconds until an answer is looked at again: at the floor, and at the full picture (twice as long each time, up to a limit). */
const CHECK_LOW = 60, CHECK_FULL = 240, CHECK_MOST = 960;

export class ResolutionGovernor {
  constructor() {
    this.avg = 16.7;
    /** Steps down from the full picture. */
    this.rung = 0;
    this.time = 0; this.timer = 0; this.held = 0; this.calm = 0; this.upWait = UP_WAIT; this.wentUp = false;
    /** The main thread holds the rate down, as far as is known; and whether a trial showed that pixels count all the same. */
    this.cpuBound = false; this.pays = false;
    /** Running trial: what the rest of a frame took before it, and whether it goes up or down. @type {{before: number, up: boolean}|null} */
    this.trial = null;
    this.checkAt = FIRST; this.wait = CHECK_FULL;
    /** Rest of the frame since the last change. */
    this.sum = 0; this.n = 0;
    /** The last trial in words (debug readout). */
    this.note = '';
  }

  /**
   * One frame.
   * @param {number} ms  since the frame before, as it was (not the time the game played on by, which is capped)
   * @param {number} game  of which the game's own steps took @param {number} cpu  the main thread's part, averaged
   * @param {number} target  ms a frame at the rate the loop runs at @param {number} min  the smallest scale allowed
   * @returns {number} the scale to draw at
   */
  step(ms, game, cpu, target, min) {
    const steps = min < 0.99 ? Math.max(1, Math.round(Math.log(min) / Math.log(0.8))) : 0, s = ms / 1000;
    // (a longer gap is the game put aside)
    if (ms < 1000) {
      this.avg += (ms - this.avg) * 0.05;
      this.held += s; this.timer += s; this.time += s;
      if (this.held > SETTLE) { this.sum += Math.max(0, ms - game); this.n++; }
    }
    if (this.timer >= 1) { this.timer = 0; this._think(target, cpu, steps, min); }
    if (this.rung > steps) this.rung = steps;
    return steps ? Math.pow(min, this.rung / steps) : 1;
  }

  _go(rung) {
    if (rung === this.rung) return;
    this.wentUp = rung < this.rung; this.rung = rung;
    this.held = 0; this.calm = 0; this.sum = 0; this.n = 0;
  }

  _think(target, cpu, steps, min) {
    const avg = this.avg, slow = avg > target * (target > 25 ? 1.1 : 1.17), busy = cpu > target * 0.85;
    if (this.trial) { if (this.held >= LAST && this.n >= 10) this._judge(steps, min); return; }
    this.cpuBound = busy && !this.pays;
    if (slow && busy) {
      this.calm = 0;
      if (!steps || this.time < this.checkAt || this.held < LAST || this.n < 10) return;
      this.trial = { before: this.sum / this.n, up: this.rung > 0 };
      this._go(this.rung > 0 ? 0 : steps);
    } else if (slow) {
      this.calm = 0;
      if (this.rung < steps && this.held >= (avg > target * 1.6 ? 4 : 8)) {
        if (this.wentUp && this.held < 60) this.upWait = Math.min(600, this.upWait * 3);
        this._go(this.rung + 1);
      }
    } else if (avg < target * 1.055) {
      // The frame rate is capped, so the average can never drop far below its target: "headroom" is holding the cap
      // steadily rather than beating it.
      this.calm += 1;
      if (this.wentUp && this.held > 120) this.upWait = UP_WAIT;
      if (this.rung > 0 && this.calm >= this.upWait && this.held >= this.upWait) this._go(this.rung - 1);
    } else this.calm = 0;
  }

  _judge(steps, min) {
    const T = /** @type {{before: number, up: boolean}} */ (this.trial), now = this.sum / this.n, full = T.up ? now : T.before, low = T.up ? T.before : now;
    // (a thirtieth of the frame, and no less than a millisecond: less is the battle's own coming and going)
    this.trial = null; this.pays = full - low >= Math.max(1, this.avg * 0.033);
    this.note = `x${min.toFixed(2)} tried: draw+wait ${full.toFixed(0)} > ${low.toFixed(0)} ms, ${this.pays ? 'kept' : 'no gain, full picture'}`;
    this.cpuBound = !this.pays;
    this.checkAt = this.time + (this.pays ? CHECK_LOW : this.wait);
    this.wait = this.pays ? CHECK_FULL : Math.min(CHECK_MOST, this.wait * 2);
    this._go(this.pays ? steps : 0);
  }
}
