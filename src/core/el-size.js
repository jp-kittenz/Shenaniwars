/**
 * An element's client size without a layout read each frame: reading clientWidth after the HUD has written to the
 * DOM forces the browser to lay the page out there and then, mid-frame (milliseconds on a phone). The size is kept
 * by a ResizeObserver and read from here.
 */
const SIZES = new WeakMap();
let RO = null;

/** @param {Element} el @returns {{w: number, h: number}} */
export function elSize(el) {
  let s = SIZES.get(el);
  if (s) return s;
  s = { w: /** @type {HTMLElement} */ (el).clientWidth, h: /** @type {HTMLElement} */ (el).clientHeight };
  SIZES.set(el, s);
  if (typeof ResizeObserver !== 'undefined') {
    if (!RO) RO = new ResizeObserver((entries) => {
      for (const e of entries) { const z = SIZES.get(e.target); if (z) { z.w = /** @type {HTMLElement} */ (e.target).clientWidth; z.h = /** @type {HTMLElement} */ (e.target).clientHeight; } }
    });
    RO.observe(el);
  } else SIZES.delete(el); // (no observer: read it live next time)
  return s;
}
