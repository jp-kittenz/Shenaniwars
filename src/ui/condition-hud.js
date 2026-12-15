/**
 * Organic Anatomy System — the player's side of it.
 *
 *  - The status block: BLOOD (in place of the old HP), the pain tolerance meter, what is wrong (organs, bones,
 *    bleeding, stumps, fire) and the level of care it needs (SELF AID / BUDDY AID / MEDIC).
 *  - The screen: the heart's closing dark-red vignette, the daze blur + ear ringing after a helmet hit or a blast,
 *    the adrenaline afterimage, pain greying the edges, blood on the goggles / helmet camera (splash(), trauma-fx.js).
 *  - The actions (touch buttons, keys): PLAY DEAD, GRAB (a thrown paracord), GIVE UP, DRAG (a body), PAT (burning
 *    clothes), BEAT (the heartbeat minigame), and KEEP FIGHTING / STOP FIGHTING after an arm is lost.
 *  - The heartbeat minigame: an adrenaline rush after a healed heart wound throws the heart out of rhythm; tap BEAT
 *    as each beat crosses the window — six good beats steady it, three bad ones (or running out of time) and the
 *    heart stops.
 */
import { HEART_DOWN, HEART_DEATH, Organ, CRITICAL_BLOOD } from '../systems/anatomy.ts';

const TIER = ['', 'SELF AID', 'BUDDY AID', 'MEDIC'];
const DRAIN = ['feign', 'grab', 'giveup', 'drag', 'pat', 'beat', 'fight', 'quit'];
const BEATS_OK = 6, BEATS_BAD = 3, GAME_TIME = 16;

export class ConditionHud {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    /** Context for input.setContext (reused). */
    this.ctx = { downed: false, feign: false, rope: false, corpse: false, dragging: false, burning: false, beat: false, choice: false };
    this.lens = 0; this.lensAge = 0; this.lensSeed = 0;
    this._condT = 0; this._beatT = 0; this._ring = 0;
    this.hg = { on: false, t0: 0, ph: 0, bpm: 130, hits: 0, bad: 0, answered: false };
    this.stats = { heartGames: 0, heartSaved: 0, giveUps: 0, pats: 0, feigns: 0, grabs: 0, splashes: 0 };
    const hud = document.getElementById('hud');
    this.el = null;
    if (!hud) return;
    const status = document.getElementById('status');
    const mk = (tag, id, parent, cls) => { const e = document.createElement(tag); if (id) e.id = id; if (cls) e.className = cls; (parent || hud).appendChild(e); return e; };
    // the pain meter under BLOOD, then the conditions
    const pain = mk('div', 'pain', null);
    pain.innerHTML = '<i><span id="pain-bar"></span></i><b>PAIN</b>';
    const conds = mk('div', 'conds', null);
    if (status) { const h = document.getElementById('health'); status.insertBefore(pain, h ? h.nextSibling : null); }
    void conds;
    const lbl = document.getElementById('health');
    if (lbl && !lbl.querySelector('em')) { const em = document.createElement('em'); em.textContent = 'BLOOD'; lbl.insertBefore(em, lbl.firstChild); }
    // the heartbeat minigame
    const hgEl = mk('div', 'heartgame', null, 'hidden');
    hgEl.innerHTML = '<div class="hg-title">YOUR HEART IS RACING — TAP <b>BEAT</b> ON THE BEAT</div><div class="hg-track"><i class="hg-win"></i><u class="hg-dot"></u></div><div class="hg-count"></div>';
    // keep fighting / stop
    const ch = mk('div', 'armchoice', null, 'hidden');
    ch.innerHTML = '<div>The medic has dressed the stump.</div><div class="ac-sub">KEEP FIGHTING (one-handed: sidearm or a vehicle) or STOP (walk to the hospital, wait for the evacuation flight)</div>';
    this.el = {
      pain, painBar: /** @type {HTMLElement} */ (pain.querySelector('#pain-bar')), conds, hg: hgEl,
      hgDot: /** @type {HTMLElement} */ (hgEl.querySelector('.hg-dot')), hgWin: /** @type {HTMLElement} */ (hgEl.querySelector('.hg-win')),
      hgCount: /** @type {HTMLElement} */ (hgEl.querySelector('.hg-count')), choice: ch,
    };
    this._c = {};
  }

  reset() { this.lens = 0; this.hg.on = false; if (this.el) { this.el.hg.classList.add('hidden'); this.el.choice.classList.add('hidden'); } }

  /** Blood on the lens (trauma-fx.js: the player's goggles / helmet camera in the path of a spurt). */
  splash(amount) {
    if (this.lens < 0.05) { this.lensSeed = (this.lensSeed + 7.31) % 97; this.lensAge = 0; }
    this.lens = Math.min(1, this.lens + amount);
    this.lensAge = Math.max(0, this.lensAge - 1.5);
    this.stats.splashes++;
  }

  _set(key, el, kind, v) {
    if (this._c[key] === v) return;
    this._c[key] = v;
    if (kind === 'text') el.textContent = v;
    else if (kind === 'scale') el.style.transform = `scaleX(${v})`;
    else if (kind === 'class') el.className = v;
    else if (kind === 'html') el.innerHTML = v;
    else if (kind === 'hide') el.classList.toggle('hidden', !!v);
  }

  update(dt) {
    const g = this.game, s = g.player, A = g.anatomy, R = g.render, time = g.time, input = g.input, D = g.downed;
    const c = this.ctx;
    const live = !!s && s.alive && !!A;
    const i = live ? s.id : -1;
    // ---- screen effects
    const T = R.trauma;
    if (live) {
      const heartOpen = A.heartAt[i] > 0 && !(A.organsFixed[i] & Organ.HEART);
      const ht = heartOpen ? time - A.heartAt[i] : 0;
      // the heart: closes in fast over the first seconds, then the last of the light over the rest
      T.x = heartOpen ? Math.min(1, 0.3 + 0.55 * Math.min(1, ht / HEART_DOWN) + 0.15 * Math.min(1, ht / HEART_DEATH)) : Math.max(0, T.x - dt * 0.5);
      if (A.bloodVolume[i] < CRITICAL_BLOOD) T.x = Math.max(T.x, (CRITICAL_BLOOD - A.bloodVolume[i]) / CRITICAL_BLOOD * 0.8);
      T.y = Math.max(0, Math.min(1, (A.dazeUntil[i] - time) / 2.5));
      T.z = A.adrenUntil[i] > time ? Math.min(1, (A.adrenUntil[i] - time) / 2.5) : 0;
      T.w = Math.max(0, Math.min(1, 1 - A.pain[i])) * (A.painOut[i] ? 1 : 0.7);
      this._ring = Math.max(T.y, this._ring - dt * 0.35);
      // a heavy heartbeat when the heart is hit or the blood is low
      if ((heartOpen || A.bloodVolume[i] < CRITICAL_BLOOD || s.heartGame) && time > this._beatT) {
        this._beatT = time + (s.heartGame ? 60 / this.hg.bpm : heartOpen ? 0.42 : 0.75);
        g.audio.play('heartbeat');
      }
    } else { T.set(0, 0, 0, 0); this._ring = 0; }
    if (g.audio.setRinging) g.audio.setRinging(Math.min(1, this._ring));
    // the lens: blood runs down and is wiped / dries off
    if (this.lens > 0) { this.lensAge += dt; this.lens = Math.max(0, this.lens - dt * (this.lensAge > 4 ? 0.25 : 0.04)); }
    R.lens.set(this.lens, this.lensAge, this.lensSeed);
    if (!live) {
      for (const k of DRAIN) input.take(k);
      c.downed = c.feign = c.rope = c.corpse = c.dragging = c.burning = c.beat = c.choice = false;
      if (this.hg.on) this._hgEnd(false, true);
      if (this.el) { this.el.choice.classList.add('hidden'); this._set('cd', this.el.conds, 'html', ''); }
      return;
    }
    // ---- actions
    c.downed = !!s.downed && !s.vehicle;
    c.feign = c.downed && !!s.feign;
    c.rope = c.downed && !!D && !!D.ropeFor(s) && !D.ropeFor(s).held && !s.noArms;
    c.dragging = !!D && !!D.playerDrag;
    c.corpse = !!D && (D.prompt.corpse || c.dragging);
    c.burning = !!s.burning;
    c.beat = !!s.heartGame;
    c.choice = !!s.armChoice;
    if (input.take('feign') && c.downed) {
      s.feign = !s.feign;
      if (s.feign) this.stats.feigns++;
      g.hud.notice(s.feign ? 'PLAYING DEAD' : 'MOVING AGAIN', '#fff');
    }
    if (s.feign && s.downed) s.feignUntil = time + 0.3; else if (s.feign) s.feign = false;
    if (input.take('grab') && c.rope && D.grab(s)) { this.stats.grabs++; g.hud.notice('HOLDING THE LINE', '#fff'); }
    if (input.take('giveup') && c.downed) { this.stats.giveUps++; if (D) D.stats.giveUps++; g.combat.kill(s, s.lastAttacker || null, 0, 0, 0, 'GAVE UP'); return; }
    if (input.take('drag') && D) { const m = D.toggleDrag(); if (m) g.hud.notice(m, '#fff'); }
    if (input.take('pat') && c.burning) {
      this.stats.pats++;
      const ctl = g.playerCtl;
      if (ctl && ctl.armAct === 0 && !s.downed) { ctl.armAct = 7; ctl.armT = 0; ctl.armDur = 0.9; }
      s.patT = time; g.audio.play('pat');
      if (A.patOut(s, s.downed ? 0.12 : s.noArms ? 0.06 : 0.22)) g.hud.notice('FIRE OUT', '#fff');
    }
    if (c.choice) {
      if (input.take('fight')) { s.armChoice = 0; if (g.hospital) g.hospital.keepFighting(s); g.hud.notice('ONE-HANDED: SIDEARM OR A VEHICLE', '#fff'); }
      else if (input.take('quit')) { s.armChoice = 0; if (g.hospital) g.hospital.playerQuit(s); }
    } else { input.take('fight'); input.take('quit'); }
    if (!s.heartGame) input.take('beat');
    this._heartGame(dt, time);
    // ---- status block (4 Hz)
    if (!this.el || (this._condT -= dt) > 0) return;
    this._condT = 0.25;
    const e = this.el;
    this._set('pb', e.painBar, 'scale', Math.max(0, Math.min(1, A.pain[i])).toFixed(2));
    this._set('pl', e.pain, 'class', A.painOut[i] ? 'low' : '');
    const list = A.conditions(i);
    const tier = A.tierNeeded(i);
    if (s.knocked && !s.downed) list.unshift('KNOCKED DOWN');
    if (s.downed) list.unshift(s.feign ? 'DOWN — PLAYING DEAD' : 'DOWN');
    if (A.adrenUntil[i] > time) list.unshift(`ADRENALINE ${Math.ceil(A.adrenUntil[i] - time)} s`);
    let html = '';
    for (let k = 0; k < list.length && k < 6; k++) html += `<div>${list[k]}</div>`;
    if (list.length > 6) html += `<div>+${list.length - 6} MORE</div>`;
    if (tier > 0) html += `<div class="tier t${tier}">NEEDS ${TIER[tier]}</div>`;
    if (!g.input.isTouch) {
      const keys = [];
      if (c.downed) keys.push('[7] PLAY DEAD', '[9] GIVE UP');
      if (c.rope) keys.push('[8] GRAB LINE');
      if (c.corpse) keys.push(c.dragging ? '[0] LET GO' : '[0] DRAG BODY');
      if (c.burning) keys.push('[-] PAT OUT');
      if (c.beat) keys.push('[SPACE] BEAT');
      if (c.choice) keys.push('[ENTER] KEEP FIGHTING', '[BACKSPACE] STOP');
      if (keys.length) html += `<div class="keys">${keys.join('  ')}</div>`;
    }
    this._set('cd', e.conds, 'html', html);
    this._set('ch', e.choice, 'hide', !c.choice);
  }

  /** The heartbeat minigame (s.heartGame = start time, set by anatomy.goDown). */
  _heartGame(dt, time) {
    const g = this.game, s = g.player, A = g.anatomy, h = this.hg, input = g.input;
    if (!s.heartGame) { if (h.on) this._hgEnd(false, true); return; }
    if (!h.on) {
      h.on = true; h.t0 = time; h.ph = 0; h.bpm = 150; h.hits = 0; h.bad = 0; h.answered = false;
      this.stats.heartGames++;
      if (this.el) this.el.hg.classList.remove('hidden');
    }
    // an erratic beat that steadies as he gets it right
    const wild = 1 - h.hits / BEATS_OK;
    h.bpm = 72 + 70 * wild + 26 * wild * Math.sin(time * 2.7) * Math.sin(time * 1.3);
    const prev = h.ph;
    h.ph = (h.ph + dt * h.bpm / 60) % 1;
    const win = 0.1 + 0.05 * (1 - wild);
    // a beat let go by unanswered counts half against him
    if (h.ph < prev) { if (!h.answered && time - h.t0 > 1.5) h.bad += 0.5; h.answered = false; }
    if (input.take('beat') || input.take('jump')) {
      if (!h.answered && Math.abs(h.ph - 0.5) <= win) { h.hits++; h.answered = true; g.audio.play('heartbeat'); }
      else h.bad++;
    }
    if (this.el) {
      this.el.hgDot.style.left = `${(h.ph * 100).toFixed(1)}%`;
      this.el.hgWin.style.left = `${((0.5 - win) * 100).toFixed(1)}%`; this.el.hgWin.style.width = `${(win * 200).toFixed(1)}%`;
      this.el.hgCount.textContent = `${'♥'.repeat(h.hits)}${'·'.repeat(Math.max(0, BEATS_OK - h.hits))}   ${'✕'.repeat(Math.floor(h.bad))}`;
    }
    if (h.hits >= BEATS_OK) { this.stats.heartSaved++; A.heartResult(s, true); this._hgEnd(true); g.hud.notice('HEARTBEAT STEADY', '#7dff9a'); }
    else if (h.bad >= BEATS_BAD || time - h.t0 > GAME_TIME) { this._hgEnd(false); A.heartResult(s, false); }
  }

  _hgEnd(ok, quiet = false) {
    this.hg.on = false;
    if (this.el) this.el.hg.classList.add('hidden');
    if (!ok && !quiet) this.game.player.heartGame = 0;
  }
}
