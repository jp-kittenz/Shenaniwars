/**
 * What the eye sees through the sight it is aiming with, drawn by the page at the screen's own resolution:
 *  - a red dot, holographic or reflex sight: the lit mark, where the barrel points, in the open frame of the 3D sight;
 *  - a telescopic one: its eyepiece round the picture (the field of view itself narrows: one render, no second view)
 *    and its reticle. The scale on it is in real angles for the magnified view (mils).
 * Nothing here is drawn by the renderer. Marks are SVG paths, rebuilt only when the sight or the screen changes.
 */

const NS = 'http://www.w3.org/2000/svg';
const RED = '#ff3a24', INK = '#0b0d0e';

/** Steps for the scale, mils: the first whose marks stand at least `min` px apart. */
const step = (mil, min) => [0.5, 1, 2, 5, 10, 20].find((s) => s * mil >= min) || 20;

/**
 * The marks of reticle `kind`: [path, colour, width, filled]. `mil` px to a mil, `r` px of the eyepiece (telescopic).
 * @returns {Array<[string, string, number, number?]>}
 */
export function reticle(kind, mil, r) {
  const dot = (d) => `M${-d} 0a${d} ${d} 0 1 0 ${2 * d} 0a${d} ${d} 0 1 0 ${-2 * d} 0`, f = (v) => v.toFixed(1);
  const s = step(mil, Math.max(9, r * 0.055)), px = s * mil, n = Math.max(2, Math.floor(r * 0.5 / px)), e = f(r * 0.97), g = f(Math.max(5, px * 0.6));
  switch (kind) {
    case 'dot': return [[dot(2.6), RED, 0, 1]];
    case 'holo': { const q = Math.max(13, 9.5 * mil), t = q * 0.26; return [[dot(q), RED, 1.6], [`M0 ${f(-q - t)}V${f(-q)}M0 ${f(q)}V${f(q + t)}M${f(-q - t)} 0H${f(-q)}M${f(q)} 0H${f(q + t)}`, RED, 1.6], [dot(1.7), RED, 0, 1]]; }
    case 'chevron': {
      // the tip of the lit chevron is the point of aim; the ladder under it for longer shots
      const c = Math.max(9, 3 * mil); let p = `M0 ${f(c * 1.5)}V${f(px * (n + 0.6))}`;
      for (let i = 1; i <= n; i++) { const w = f(Math.max(3, px * (0.62 - i * 0.06))); p += `M-${w} ${f(c + px * i)}H${w}`; }
      return [[p, INK, 1.4], [`M0 0L${f(c * 0.8)} ${f(c)}L${f(c * 0.45)} ${f(c)}L0 ${f(c * 0.45)}L${f(-c * 0.45)} ${f(c)}L${f(-c * 0.8)} ${f(c)}Z`, RED, 0, 1]];
    }
    case 'bdc': {
      let p = `M0 ${g}V${f(px * n)}M-${e} 0H-${g}M${g} 0H${e}`;
      for (let i = 1; i <= n; i++) { const w = f(Math.max(3, px * (0.2 + 0.09 * i))); p += `M-${w} ${f(px * i)}H${w}`; }
      const b = f(r * 0.62);
      return [[p, INK, 1.2], [`M-${e} 0H-${b}M${b} 0H${e}M0 ${e}V${b}`, INK, 4], [dot(1.9), RED, 0, 1]];
    }
    case 'pso': {
      // stacked chevrons, the drift scale to the sides, the stadia curve at the lower left
      const c = Math.max(6, px * 0.45); let p = '';
      for (let i = 0; i < 4; i++) p += `M${f(-c)} ${f(i * px * 1.1 + c)}L0 ${f(i * px * 1.1)}L${f(c)} ${f(i * px * 1.1 + c)}`;
      for (let i = 1; i <= Math.min(10, n + 3); i++) { const h = i % 5 ? 4 : 8; for (const k of [-1, 1]) p += `M${f(k * (g * 1 + i * px * 0.7))} 0V${h}`; }
      const x = r * 0.62, y = r * 0.36;
      p += `M${f(-x)} ${f(y + r * 0.2)}H${f(-x + r * 0.4)}M${f(-x)} ${f(y)}Q${f(-x + r * 0.12)} ${f(y + r * 0.13)} ${f(-x + r * 0.4)} ${f(y + r * 0.155)}`;
      return [[p, INK, 1.5]];
    }
    case 'pgo': {
      let p = `M0 -${f(r * 0.3)}V${f(px * (n + 1))}`;
      for (let i = 0; i <= n; i++) p += `M-${f(px * (1.6 - i * 0.12))} ${f(i * px)}H${f(px * (1.6 - i * 0.12))}`;
      return [[p, INK, 1.4]];
    }
    case 'clu': {
      const w = r * 0.42, h = r * 0.3, k = r * 0.13; let p = '';
      for (const a of [-1, 1]) for (const b of [-1, 1]) p += `M${f(a * w)} ${f(b * (h - k))}V${f(b * h)}H${f(a * (w - k))}`;
      return [[p, '#7dff9a', 1.8], [`M-${g} 0H${g}M0 -${g}V${g}`, '#7dff9a', 1.2]];
    }
    default: {
      // mil cross: hair lines with their scale, heavy posts at the edge
      let p = `M-${e} 0H-3M3 0H${e}M0 -${e}V-3M0 3V${e}`;
      for (let i = 1; i <= n; i++) { const h = i % 5 ? 3.5 : 7; for (const k of [-1, 1]) p += `M${f(k * i * px)} -${h}V${h}M-${h} ${f(k * i * px)}H${h}`; }
      const b = f(r * 0.6);
      return [[p, INK, 1], [`M-${e} 0H-${b}M${b} 0H${e}M0 ${e}V${b}`, INK, 4], [dot(1.3), RED, 0, 1]];
    }
  }
}

export class ScopeView {
  /** @param {HTMLElement} root the HUD's element; the sight is drawn under everything else in it */
  constructor(root) {
    this.root = root;
    this.el = document.createElement('div');
    this.el.id = 'scope'; this.el.className = 'hidden';
    this.tube = document.createElement('i');
    this.svg = document.createElementNS(NS, 'svg');
    this.el.append(this.tube, this.svg);
    root.prepend(this.el);
    this._c = { key: '', on: false, tube: -1, ret: -1, at: '' };
  }

  /**
   * @param {any} v the player's view through his sight (player.js `sightView`): {on, ret, fov, tube, mark, x, y}
   * @param {number} w @param {number} h the HUD's size, px
   */
  update(v, w, h) {
    const c = this._c, on = v.on && (v.tube > 0.004 || v.mark > 0.004);
    if (c.on !== on) { c.on = on; this.el.classList.toggle('hidden', !on); }
    if (!on) return;
    const key = `${v.ret} ${v.fov} ${v.scoped} ${w} ${h}`;
    if (c.key !== key) {
      c.key = key;
      const mil = h / 2 / Math.tan(v.fov * Math.PI / 360) * 0.001, r = Math.min(w, h) * 0.46;
      this.svg.textContent = '';
      for (const [d, col, wd, fill] of reticle(v.ret, mil, r)) {
        // (dark lines get a pale rim, or they are lost against dark ground)
        for (const rim of col === INK ? [1, 0] : [0]) {
          const p = document.createElementNS(NS, 'path');
          p.setAttribute('d', d); p.setAttribute('fill', fill ? col : 'none');
          if (!fill) { p.setAttribute('stroke', rim ? 'rgba(235,240,235,0.34)' : col); p.setAttribute('stroke-width', String(wd + (rim ? 1.6 : 0))); }
          this.svg.appendChild(p);
        }
      }
    }
    const tube = Math.round(v.tube * 100) / 100, ret = Math.round(v.mark * 100) / 100;
    if (c.tube !== tube) { c.tube = tube; this.tube.style.opacity = String(tube); }
    if (c.ret !== ret) { c.ret = ret; this.svg.style.opacity = String(ret); }
    // the mark is where the barrel points: at the centre with the gun held still
    const at = `translate(${(v.x * w / 2).toFixed(1)}px, ${(-v.y * h / 2).toFixed(1)}px)`;
    if (c.at !== at) { c.at = at; this.svg.style.transform = at; }
  }
}
