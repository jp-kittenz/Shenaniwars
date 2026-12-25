import { meter } from './systems/frame-meter.js';
import './ui/styles.css';
import { CONFIG, QUALITY, chosenSubsteps, defaultSubsteps, detectQuality } from './core/config.js';
import { FPS_CAPS, Game } from './systems/game.js';
import { FactionManifests, MapManifests } from './core/manifests.ts';
import { canSelect } from './core/entitlements.ts';
import { TIMES, WEATHERS, TIME_KEYS, WEATHER_KEYS } from './systems/atmosphere.js';
import { SHARP_DEFAULT } from './systems/renderer.js';

const RELAUNCH_KEY = 'shenaniwars.relaunch';

/**
 * Bootstrap: picks a quality tier, builds the game behind a loading bar,
 * wires the menus, and handles the mobile shell concerns (landscape lock,
 * fullscreen, resize, backgrounding, context loss, fatal errors).
 */

const $ = (id) => /** @type {HTMLElement} */ (document.getElementById(id));

// Repeatable scenarios: ?simseed=N makes every Math.random draw (map, spawns, AI) deterministic for that seed.
{
  const seed = Number(new URLSearchParams(location.search).get('simseed'));
  if (seed) {
    let st = (seed * 7919 + 13) >>> 0;
    Math.random = () => {
      st = (st + 0x6d2b79f5) >>> 0;
      let t = st;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
}
const QUALITY_KEY = 'shenaniwars.quality';

function showFatal(err) {
  console.error(err);
  $('fatal-text').textContent = String((err && err.stack) || err);
  $('fatal').classList.remove('hidden');
}
window.addEventListener('error', (e) => showFatal(e.error || e.message));
window.addEventListener('unhandledrejection', (e) => showFatal(e.reason));

/** @returns {'low'|'medium'|'high'} */
function pickQuality() {
  const fromUrl = new URLSearchParams(location.search).get('q');
  let stored = null;
  try { stored = localStorage.getItem(QUALITY_KEY); } catch { /* storage unavailable */ }
  const q = fromUrl || stored;
  return q && q in QUALITY ? /** @type {any} */ (q) : detectQuality();
}

/** Best-effort fullscreen + landscape lock; both need a user gesture and may be refused. */
async function enterImmersive() {
  const root = /** @type {any} */ (document.documentElement);
  try {
    if (!document.fullscreenElement) await (root.requestFullscreen || root.webkitRequestFullscreen)?.call(root, { navigationUI: 'hide' });
  } catch { /* not allowed (e.g. iOS Safari) */ }
  try { await /** @type {any} */ (screen.orientation)?.lock?.('landscape'); } catch { /* unsupported */ }
}

async function boot() {
  const isTouch = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
  document.body.classList.toggle('touch', isTouch);
  const canvas = /** @type {HTMLCanvasElement} */ ($('game'));
  const quality = pickQuality();

  const probe = document.createElement('canvas').getContext('webgl2');
  if (!probe) throw new Error('WebGL 2 is required but not available on this device/browser.');

  const game = await Game.create(canvas, $('touch'), quality, (fraction, label) => {
    $('loading-bar').style.transform = `scaleX(${fraction})`;
    $('loading-text').textContent = label;
  });
  /** @type {any} */ (window).__game = game; // debugging / automated tests
  /** @type {any} */ (window).__meter = meter;

  // --- Menus --------------------------------------------------------------------
  const menu = $('menu'), hud = $('hud'), over = $('gameover');
  $('loading').classList.add('hidden');
  $('menu-main').classList.remove('hidden');
  for (const b of document.querySelectorAll('.quality button')) {
    const el = /** @type {HTMLButtonElement} */ (b);
    el.classList.toggle('sel', el.dataset.q === quality);
    el.addEventListener('click', () => {
      if (el.dataset.q === quality) return;
      try { localStorage.setItem(QUALITY_KEY, /** @type {string} */ (el.dataset.q)); } catch { /* ignore */ }
      const url = new URL(location.href);
      url.searchParams.delete('q');
      location.replace(url);
    });
  }
  // Time of day and weather: applied live (the battle in the background changes with it), remembered.
  const ENV_KEY = 'shenaniwars.env';
  // 'auto' = live: the day cycles and the weather changes on its own; a picked value pins it.
  let env = { time: 'auto', weather: 'auto' };
  try { env = { ...env, ...JSON.parse(localStorage.getItem(ENV_KEY) || '{}') }; } catch { /* storage unavailable */ }
  const params = new URLSearchParams(location.search);
  if (params.get('time')) env.time = /** @type {string} */ (params.get('time'));
  if (params.get('weather')) env.weather = /** @type {string} */ (params.get('weather'));
  const envRow = (rowId, keys, table, key) => {
    const row = $(rowId), buttons = [];
    for (const k of ['auto', ...keys]) {
      const b = document.createElement('button');
      b.type = 'button'; b.textContent = k === 'auto' ? 'LIVE' : table[k].label; b.dataset.k = k;
      b.addEventListener('click', () => {
        env[key] = k;
        try { localStorage.setItem(ENV_KEY, JSON.stringify(env)); } catch { /* ignore */ }
        applyEnv(k !== 'auto');
        mark();
      });
      row.appendChild(b); buttons.push(b);
    }
    const mark = () => buttons.forEach((b) => b.classList.toggle('sel', b.dataset.k === env[key]));
    mark();
    return mark;
  };
  const daySeconds = game.environment.cycleSeconds;
  /** Pins what the player picked, leaves the rest live. @param {boolean} [snap] apply a pinned pick at once */
  function applyEnv(snap = true) {
    const E = game.environment, A = game.atmosphere;
    E.cycleSeconds = env.time === 'auto' ? daySeconds : 0;
    E.autoWeather = env.weather === 'auto';
    if (snap) A.set(env.time === 'auto' ? A.time : env.time, env.weather === 'auto' ? A.weather : env.weather);
  }
  // Gore (trauma-fx.js): OFF / LOW / NORMAL / UNRESTRICTED, remembered (?gore=0..3 overrides).
  {
    const GORE_KEY = 'shenaniwars.gore', names = ['OFF', 'LOW', 'NORMAL', 'UNRESTRICTED'];
    let lvl = 2;
    try { const v = localStorage.getItem(GORE_KEY); if (v !== null) lvl = +v; } catch { /* storage unavailable */ }
    if (params.get('gore')) lvl = +(/** @type {string} */ (params.get('gore')));
    game.traumaFx.setLevel(lvl);
    const row = $('gore-row'), btns = names.map((nm, k) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = nm;
      b.addEventListener('click', () => { game.traumaFx.setLevel(k); try { localStorage.setItem(GORE_KEY, String(k)); } catch { /* ignore */ } btns.forEach((x, j) => x.classList.toggle('sel', j === k)); });
      row.appendChild(b); return b;
    });
    btns.forEach((x, j) => x.classList.toggle('sel', j === game.traumaFx.level));
  }
  // Grass around the player (world/grass.js): OFF / LOW / FULL, remembered (?grass=0..2 overrides); by default LOW on the low tier, else FULL.
  {
    const GRASS_KEY = 'shenaniwars.grass', grass = game.chunks.grass;
    try { const v = localStorage.getItem(GRASS_KEY); if (v !== null) grass.setLevel(+v); } catch { /* storage unavailable */ }
    if (params.get('grass')) grass.setLevel(+(/** @type {string} */ (params.get('grass'))));
    const row = $('grass-row'), btns = ['OFF', 'LOW', 'FULL'].map((nm, k) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = nm;
      b.addEventListener('click', () => { grass.setLevel(k); try { localStorage.setItem(GRASS_KEY, String(k)); } catch { /* ignore */ } btns.forEach((x, j) => x.classList.toggle('sel', j === k)); });
      row.appendChild(b); return b;
    });
    btns.forEach((x, j) => x.classList.toggle('sel', j === grass.level));
  }
  // Frame rate cap: automatic (60, or a steady 30 where the device cannot hold it) or fixed; remembered (?fps=0|30|40|60 overrides).
  {
    const KEY = 'shenaniwars.fpscap', set = (/** @type {number} */ n) => { game.fpsCap = FPS_CAPS.includes(n) ? n : 0; };
    try { set(+(localStorage.getItem(KEY) || 0)); } catch { /* storage off */ }
    if (params.get('fps')) set(+(/** @type {string} */ (params.get('fps'))));
    const btns = FPS_CAPS.map((n) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = n ? `${n}` : 'AUTO';
      b.addEventListener('click', () => { set(n); try { localStorage.setItem(KEY, `${n}`); } catch { /* ignore */ } mark(); });
      $('fps-row').appendChild(b); return b;
    });
    const mark = () => btns.forEach((b, i) => b.classList.toggle('sel', FPS_CAPS[i] === game.fpsCap));
    mark();
  }
  // Most physics steps a slow frame may catch up with: fewer make slow frames shorter and the battle run slower than the
  // clock (?substeps=1..4 overrides, for that visit only; the choice made here is remembered).
  {
    // (a stored 0, from before phones had a default of their own, meant "the default" and still does)
    const KEY = 'shenaniwars.substeps', first = defaultSubsteps(), steps = [4, 3, 2];
    if (!chosenSubsteps()) try { const n = +(localStorage.getItem(KEY) || 0); if (steps.includes(n)) game.substeps = n; } catch { /* storage off */ }
    const btns = steps.map((n) => {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = n === first ? `${n} (DEFAULT)` : `${n}`;
      b.addEventListener('click', () => { game.substeps = n; try { localStorage.setItem(KEY, `${n}`); } catch { /* ignore */ } mark(); });
      $('steps-row').appendChild(b); return b;
    });
    const mark = () => btns.forEach((b, i) => b.classList.toggle('sel', steps[i] === game.substeps));
    mark();
  }
  // Edge smoothing and sharpness of the finished picture: applied live, remembered (?aa=0|1, ?sharp=0..1 override).
  {
    const KEY = 'shenaniwars.picture', R = game.render, P = { ...R.picture };
    try { const s = JSON.parse(localStorage.getItem(KEY) || '{}'); if (typeof s.fxaa === 'boolean') P.fxaa = s.fxaa; if (s.sharp >= 0 && s.sharp <= 1) P.sharp = s.sharp === 0.5 ? SHARP_DEFAULT : s.sharp; /* (MED was 0.5) */ } catch { /* storage unavailable */ }
    if (params.get('aa')) P.fxaa = params.get('aa') !== '0';
    if (params.get('sharp')) P.sharp = Math.min(1, Math.max(0, +(/** @type {string} */ (params.get('sharp'))) || 0));
    if (P.fxaa !== R.picture.fxaa || P.sharp !== R.picture.sharp) R.setPicture(P);
    const row = (id, key, /** @type {[string, any][]} */ opts) => {
      const btns = opts.map(([nm, val]) => {
        const b = document.createElement('button'); b.type = 'button'; b.textContent = nm;
        b.addEventListener('click', () => { R.setPicture({ [key]: val }); try { localStorage.setItem(KEY, JSON.stringify(R.picture)); } catch { /* ignore */ } mark(); });
        $(id).appendChild(b); return b;
      });
      const mark = () => btns.forEach((b, i) => b.classList.toggle('sel', opts[i][1] === R.picture[key]));
      mark();
    };
    row('aa-row', 'fxaa', [['OFF', false], ['FXAA', true]]);
    row('sharp-row', 'sharp', [['OFF', 0], ['LOW', 0.25], ['MED', SHARP_DEFAULT], ['HIGH', 1]]);
  }
  envRow('time-row', TIME_KEYS, TIMES, 'time');
  envRow('weather-row', WEATHER_KEYS, WEATHERS, 'weather');
  game.atmosphere.set(env.time === 'auto' ? 'morning' : env.time, env.weather === 'auto' ? 'clear' : env.weather);
  applyEnv(false);
  // ?daycycle=N: walk through the times of day, N seconds each (blended changes).
  if (params.get('daycycle')) game.environment.cycleSeconds = Math.max(10, +(/** @type {string} */ (params.get('daycycle'))) || 0);
  // Side picker: available before deploying (the human swaps places with a bot).
  const sideButtons = /** @type {HTMLButtonElement[]} */ ([...document.querySelectorAll('#side-row button')]);
  const markSide = () => sideButtons.forEach((b) => b.classList.toggle('sel', +(/** @type {string} */ (b.dataset.team)) === game.player.team));
  sideButtons.forEach((b) => b.addEventListener('click', () => { game.setPlayerTeam(+(/** @type {string} */ (b.dataset.team))); markSide(); }));
  markSide();
  // M1 manifests: factions and maps beyond the base game are listed locked until entitled (MM2 content stays quarantined).
  for (const f of Object.values(FactionManifests)) if (!f.active) {
    const b = document.createElement('button'); b.type = 'button'; b.disabled = true; b.className = 'locked';
    b.textContent = `🔒 ${f.teamName}`; b.title = canSelect(f.entitlementId) ? 'Closed test (MM2)' : 'Requires the faction pack'; $('side-row').appendChild(b);
  }
  for (const m of Object.values(MapManifests)) {
    const b = document.createElement('button'); b.type = 'button';
    b.textContent = m.active ? m.displayName.toUpperCase() : `🔒 ${m.displayName.toUpperCase()}`;
    b.disabled = !m.active; b.className = m.active ? 'sel' : 'locked'; $('map-row').appendChild(b);
  }
  const setMenu = (open, paused) => {
    menu.classList.toggle('hidden', !open);
    hud.classList.toggle('hidden', open);
    $('touch').style.pointerEvents = open ? 'none' : 'auto';
    // (the touch controls are hidden under the menu: on a phone they covered its buttons, LOADOUT among them)
    $('touch').style.display = open ? 'none' : '';
    $('btn-deploy').classList.toggle('hidden', paused);
    $('btn-resume').classList.toggle('hidden', !paused);
    $('btn-save').classList.toggle('hidden', !paused);
    $('btn-replay').classList.toggle('hidden', !paused);
    $('side-row').classList.toggle('hidden', paused);
    $('btn-load').classList.toggle('hidden', !game.state.hasSave());
  };
  setMenu(true, false);

  $('btn-deploy').addEventListener('click', () => { if (isTouch) enterImmersive(); game.deploy(); });
  $('btn-loadout').addEventListener('click', () => game.kitUI.openLoadout(game.player.team));
  $('btn-resume').addEventListener('click', () => { if (isTouch) enterImmersive(); game.resume(); });
  $('btn-save').addEventListener('click', () => {
    $('btn-save').textContent = game.state.save() ? 'SAVED ✓' : 'SAVE FAILED';
    setTimeout(() => { $('btn-save').textContent = 'SAVE'; }, 1200);
    $('btn-load').classList.remove('hidden');
  });
  // Restart and mid-match loads start from a freshly built world (a reload straight back into the match): restoring
  // in place left ships, their crews, lifeboats, air operations and fires in the old match while the soldiers and
  // vehicles went back to the start (aircraft parked on decks that had sailed away).
  const relaunch = (load) => {
    try { sessionStorage.setItem(RELAUNCH_KEY, JSON.stringify({ team: game.player.team, load })); } catch { /* ignore */ }
    game.stop();
    $('loading').classList.remove('hidden');
    $('loading-text').textContent = load ? 'Loading save…' : 'Restarting…';
    location.reload();
  };
  $('btn-load').addEventListener('click', () => {
    if (!game.state.hasSave()) { $('btn-load').textContent = 'NO SAVE'; return; }
    if (game.mode !== 'menu') { relaunch(true); return; }
    if (!game.loadSave()) { $('btn-load').textContent = 'NO SAVE'; return; }
    game.deploy();
  });
  $('btn-mute').addEventListener('click', () => {
    game.audio.unlock();
    game.audio.setMuted(!game.audio.muted);
    $('btn-mute').textContent = game.audio.muted ? 'SOUND OFF' : 'SOUND ON';
  });
  // Debug HUD (GPU cost, what the AI knows): a button, remembered; ?debug turns it on as well.
  {
    const DEBUG_KEY = 'shenaniwars.debug';
    let on = game.hud.debug;
    try { on = on || localStorage.getItem(DEBUG_KEY) === '1'; } catch { /* storage unavailable */ }
    const set = (/** @type {boolean} */ v) => { game.hud.setDebug(v); $('btn-debug').textContent = v ? 'DEBUG ON' : 'DEBUG OFF'; };
    set(on);
    $('btn-debug').addEventListener('click', () => { on = !on; set(on); try { localStorage.setItem(DEBUG_KEY, on ? '1' : '0'); } catch { /* ignore */ } });
  }
  $('btn-restart').addEventListener('click', () => { over.classList.add('hidden'); relaunch(false); });
  // M1-7 replay theater (from the pause menu or the end screen; EXIT returns there).
  $('btn-replay').addEventListener('click', () => { if (game.theater.enter()) menu.classList.add('hidden'); });
  $('btn-replay-over').addEventListener('click', () => game.theater.enter());

  game.bus.on('mode', (mode, winner) => {
    if (mode === 'playing') setMenu(false, false);
    else if (mode === 'paused') setMenu(true, true);
    else if (mode === 'over') {
      const won = winner === game.player.team;
      $('gameover-title').textContent = won ? 'VICTORY' : 'DEFEAT';
      $('gameover-title').style.color = CONFIG.teams[winner].css;
      $('gameover-stats').textContent = `${CONFIG.teams[winner].name} holds the island · you: ${game.player.kills} kills / ${game.player.deaths} deaths`;
      over.classList.remove('hidden');
      $('touch').style.pointerEvents = 'none';
    }
  });
  game.bus.on('fatal', showFatal);

  // --- Shell events -------------------------------------------------------------
  let resizeQueued = false;
  const onResize = () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => { resizeQueued = false; game.render.resize(); });
  };
  window.addEventListener('resize', onResize);
  window.addEventListener('orientationchange', onResize);
  /** @type {any} */ (window).visualViewport?.addEventListener('resize', onResize);
  document.addEventListener('visibilitychange', () => { if (document.hidden) game.pause(); });
  // M1: match exit (page unload, not a bfcache freeze) releases the world deterministically (no GPU / WASM leaks).
  window.addEventListener('pagehide', (e) => { if (!e.persisted) game.disposeWorld(); });
  const portrait = window.matchMedia('(orientation: portrait) and (pointer: coarse)');
  portrait.addEventListener?.('change', (e) => { if (e.matches) game.pause(); });
  document.addEventListener('pointerlockchange', () => {
    // Leaving pointer lock with Esc is the desktop pause gesture.
    if (!isTouch && !document.pointerLockElement && game.mode === 'playing') game.pause();
  });
  // MM1 context loss (Android backgrounding, GPU resets): keep the match. The loop stops while the context is gone;
  // on restore three.js rebuilds its GL state and re-uploads geometry / textures / programs lazily on the next frame,
  // the voxel chunks rebake themselves (voxel-destruction.ts), and the loop resumes — paused, so the player picks up.
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    game.contextLost = (game.contextLost || 0) + 1;
    if (game.mode === 'playing') game.pause();
    game.stop();
  });
  canvas.addEventListener('webglcontextrestored', () => {
    game.contextRestored = (game.contextRestored || 0) + 1;
    game.render.scene.traverse((o) => {
      const m = o.material;
      if (m) for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true;
    });
    game.render.resize();
    game.start();
    game.bus.emit('notice', 'GRAPHICS RESTORED');
  });
  // Block the iOS double-tap zoom and pinch gestures that would steal thumbs.
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault());

  // back from a restart / load relaunch: same side, the save restored, straight into the match
  let back = null;
  try { back = JSON.parse(sessionStorage.getItem(RELAUNCH_KEY) || 'null'); sessionStorage.removeItem(RELAUNCH_KEY); } catch { /* ignore */ }
  if (back) {
    if (back.team !== game.player.team) { game.setPlayerTeam(back.team); markSide(); }
    if (back.load) game.loadSave();
    game.deploy();
  }

  game.start();
}

boot().catch(showFatal);
