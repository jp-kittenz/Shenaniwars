import { settle } from '../core/shape.ts';
import { clamp } from '../core/math.js';

const MAX_VOICES = 28;

/**
 * Fully procedural WebAudio sound: no assets to download or decode. Voices
 * are budgeted (oldest-first rejection by loudness) and every one-shot shares
 * a single pre-rendered noise buffer, so a firefight allocates only the
 * handful of short-lived graph nodes WebAudio requires per voice.
 */
export class AudioSystem {
  /** @param {import('../core/event-bus.js').EventBus} bus */
  constructor(bus) {
    /** @type {AudioContext|null} */
    this.ctx = null;
    this.listener = { x: 0, y: 0, z: 0, rx: 1, rz: 0 };
    this._voices = 0;
    this.muted = false;
    /** reverb amount for where the listener is (open field … town / base) */
    this.room = 0.8;
    /** far-report layers allowed right now (refilled over time: a big battle stays a rumble, not a wall of noise) */
    this._farBudget = 6;
    bus.on('sound', (kind, x, y, z) => this.play(kind, x, y, z));
    settle(this, ['_lifeT', '_farBudget']);
  }

  /** Must be called from a user gesture (autoplay policy). */
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      const AC = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
      const ctx = (this.ctx = new AC());
      this.master = ctx.createGain();
      this.master.gain.value = 0.7;
      const comp = ctx.createDynamicsCompressor();
      this.master.connect(comp).connect(ctx.destination);
      const len = ctx.sampleRate;
      this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = this.noise.getChannelData(0);
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      // Reverb: one shared convolver fed by every positional voice (a generated, slightly diffuse 1.6 s tail with a
      // few early slap-backs, like walls and tree lines).
      try {
        const n = Math.floor(ctx.sampleRate * 1.6), ir = ctx.createBuffer(2, n, ctx.sampleRate);
        for (let c = 0; c < 2; c++) {
          const ch = ir.getChannelData(c);
          for (let i = 0; i < n; i++) ch[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2) * 0.5;
          for (const e of [0.031, 0.047, 0.083, 0.12, 0.19]) { const k = Math.floor((e + c * 0.007) * ctx.sampleRate); ch[k] += 0.7 - e * 2.5; }
        }
        const conv = ctx.createConvolver(); conv.buffer = ir;
        const wet = ctx.createGain(); wet.gain.value = 0.32;
        conv.connect(wet).connect(this.master);
        this.verb = conv;
      } catch (e) { this.verb = null; }
      this._initAmbience();
    } catch (err) {
      console.warn('[audio] unavailable', err);
      this.ctx = null;
    }
  }

  /**
   * Ambience beds (looping, filtered noise and a low hum): wind, water, rain
   * and machinery, faded in and out by where the listener is and the weather.
   */
  _initAmbience() {
    const ctx = /** @type {AudioContext} */ (this.ctx);
    const bed = (type, freq, q) => {
      const src = ctx.createBufferSource();
      src.buffer = this.noise; src.loop = true;
      src.playbackRate.value = 0.5 + Math.random() * 0.2;
      const f = ctx.createBiquadFilter();
      f.type = type; f.frequency.value = freq; f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.master);
      src.start();
      return { f, g };
    };
    this.amb = {
      wind: bed('bandpass', 380, 0.6), water: bed('lowpass', 520, 0.7), rain: bed('highpass', 2600, 0.5),
      leaves: bed('bandpass', 1800, 1.4),
    };
    const hum = ctx.createOscillator();
    hum.type = 'triangle'; hum.frequency.value = 58;
    const hg = ctx.createGain();
    hg.gain.value = 0;
    hum.connect(hg).connect(this.master);
    hum.start();
    this.amb.hum = { f: null, g: hg };
    this._ambT = 0; this._lifeT = 2;
  }

  /**
   * Location and weather ambience (call every frame; works at 2 Hz): wind in
   * the open, rustling leaves in forests, surf and river water, generator hum
   * in the bases, rain; plus occasional life: birdsong by day, crickets at
   * night, gulls on the coast, metal clanks in depots and harbours.
   * @param {{x:number, z:number, r:number, kind:string}[]} zones
   * @param {{weather: string, dark: number}|null} atm
   */
  ambient(dt, zones, atm) {
    const ctx = this.ctx;
    if (!ctx || !this.amb || ctx.state !== 'running') return;
    this._farBudget = Math.min(6, this._farBudget + dt * 12);
    if ((this._ambT -= dt) > 0) return;
    this._ambT = 0.5;
    const l = this.listener, w = {};
    for (const z of zones) {
      const d = Math.hypot(z.x - l.x, z.z - l.z);
      const k = clamp((z.r * 1.3 - d) / (z.r * 0.6), 0, 1);
      if (k > (w[z.kind] || 0)) w[z.kind] = k;
    }
    const storm = atm && atm.weather === 'storm' ? 1 : 0, rain = storm || (atm && atm.weather === 'rain') ? 1 : 0, dark = atm ? atm.dark : 0;
    // thunder rolling in from somewhere over the island
    if (storm && Math.random() < 0.035) { const a = Math.random() * 6.283, r = 700 + Math.random() * 2200; this.play('thunder', l.x + Math.cos(a) * r, l.y + 400, l.z + Math.sin(a) * r); }
    const forest = w.forest || 0, coast = Math.max(w.coast || 0, w.river || 0), base = w.base || 0;
    const t = ctx.currentTime, set = (b, v) => b.g.gain.setTargetAtTime(this.muted ? 0 : v, t, 0.8);
    set(this.amb.wind, 0.035 + 0.03 * (1 - forest) + (atm && atm.weather === 'fog' ? -0.015 : 0) + rain * 0.02);
    set(this.amb.leaves, 0.025 * forest);
    set(this.amb.water, 0.06 * coast);
    set(this.amb.rain, 0.07 * rain + 0.04 * storm);
    set(this.amb.hum, 0.025 * base + 0.012 * (w.depot || 0));
    // towns and bases ring (walls), forests a little, open fields hardly
    this.room = 0.55 + 0.6 * Math.max(base, w.village || 0, w.town || 0, w.depot || 0) + 0.25 * forest;
    // Occasional life.
    if ((this._lifeT -= 0.5) > 0) return;
    this._lifeT = 1.5 + Math.random() * 4;
    if (rain && Math.random() < 0.7) return;
    const green = Math.max(forest, w.farm || 0, w.village || 0, 0.35);
    const roll = Math.random();
    const x = l.x + (Math.random() - 0.5) * 60, z = l.z + (Math.random() - 0.5) * 60;
    if (dark > 0.6) {
      if (roll < green) this.play('cricket', x, l.y, z);
      else if (roll < green + 0.15) this.play(coast > 0.3 ? 'frog' : 'owl', x, l.y + 4, z);
      else if ((w.village || w.farm) && roll < green + 0.25) this.play('dog', l.x + (Math.random() - 0.5) * 300, l.y, l.z + (Math.random() - 0.5) * 300);
    }
    else if ((w.village || w.farm) && roll < 0.06) this.play('dog', l.x + (Math.random() - 0.5) * 300, l.y, l.z + (Math.random() - 0.5) * 300);
    else if (coast > 0.3 && roll < 0.5) this.play('gull', x, l.y + 10, z);
    else if ((w.depot || w.coast) && roll < 0.35) this.play('clank', x, l.y, z);
    else if (roll < green) this.play('bird', x, l.y + 6, z);
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.7;
  }

  /** @param {number} x @param {number} y @param {number} z @param {number} yaw listener heading */
  setListener(x, y, z, yaw) {
    const l = this.listener;
    l.x = x; l.y = y; l.z = z; l.rx = -Math.cos(yaw); l.rz = Math.sin(yaw);
  }

  /**
   * Ear ringing (helmet hits, blasts): a high whine over everything else, the rest ducked.
   * @param {number} level 0..1
   */
  setRinging(level) {
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.ringOsc) {
      this.ringOsc = ctx.createOscillator(); this.ringOsc.type = 'sine'; this.ringOsc.frequency.value = 3900;
      this.ringGain = ctx.createGain(); this.ringGain.gain.value = 0;
      this.ringOsc.connect(this.ringGain).connect(ctx.destination); this.ringOsc.start();
    }
    const t = ctx.currentTime;
    this.ringGain.gain.setTargetAtTime(this.muted ? 0 : level * 0.05, t, 0.08);
    this.master.gain.setTargetAtTime(0.7 * (1 - 0.75 * level), t, 0.08);
  }

  /**
   * The player's own engine (slot 0 of the engine voices).
   * @param {number} level 0..1 @param {number} rate 0..1 rpm / rotor / thrust @param {string} [kind] tank | car | heli | jet | drone
   */
  setEngine(level, rate, kind = 'car') {
    this.engine(0, level > 0 ? kind : 'off', level * 0.75, clamp(rate, 0, 1));
  }

  /**
   * @param {string} kind
   * @param {number} [x] omit coordinates for a non-positional UI sound
   */
  play(kind, x, y, z) {
    const ctx = this.ctx;
    if (!ctx || this.muted || ctx.state !== 'running') return;
    let gain = 1, pan = 0, delay = 0, d = 0, far = 0;
    if (x !== undefined) {
      const l = this.listener;
      const dx = x - l.x, dy = /** @type {number} */ (y) - l.y, dz = /** @type {number} */ (z) - l.z;
      d = Math.hypot(dx, dy, dz);
      const ref = REF[kind] || 18;
      gain = 1 / (1 + (d / ref) * (d / ref));
      // Loud reports carry: past the near falloff a gunshot is a dull thump and an explosion a rolling boom
      // kilometres off (low frequencies travel; the crack does not).
      const loud = LOUD[kind];
      if (loud && d > 60) {
        far = loud / (1 + Math.pow(d / (160 * loud), 1.5));
        if (far < 0.012 || this._farBudget < 1) far = 0;
        else this._farBudget--;
      }
      if (gain < 0.012 && !far) return;
      if (gain < 0.012) gain = 0;
      pan = d > 0.5 ? clamp((dx * l.rx + dz * l.rz) / d, -1, 1) * 0.8 : 0;
      // Milestone 5: sound travels at 343 m/s — a distant blast is seen before it is heard.
      if (d > 40) delay = d / 343;
    }
    if (this._voices >= MAX_VOICES && gain < 0.5) return;
    if (!gain && this._voices >= MAX_VOICES * 0.7) return;

    const t0 = ctx.currentTime + delay;
    const out = ctx.createGain();
    // air absorption: highs fall away with distance
    const air = ctx.createBiquadFilter();
    air.type = 'lowpass'; air.frequency.value = d > 15 ? Math.max(600, 20000 / (1 + d / 90)) : 20000;
    const panner = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
    out.connect(air);
    if (panner) { panner.pan.value = pan; air.connect(panner).connect(this.master); } else air.connect(this.master);
    // reverb send: the farther the source, the more of what reaches us is reflections; towns and bases ring more
    let send = null;
    if (this.verb && x !== undefined) {
      send = ctx.createGain();
      send.gain.value = (0.1 + 0.55 * clamp(d / 250, 0, 1)) * this.room;
      air.connect(send).connect(this.verb);
    }
    let dur = 0.2;
    this._voices++;

    const noise = (freq, type, q, attackGain, decay, sweepTo, at = 0, g0 = gain) => {
      if (!g0) return;
      const t = t0 + at;
      const src = ctx.createBufferSource();
      src.buffer = this.noise;
      src.loop = true;   // (long rumbles outlast the noise buffer)
      src.playbackRate.value = 0.7 + Math.random() * 0.6;
      const f = ctx.createBiquadFilter();
      f.type = type; f.frequency.setValueAtTime(freq, t); f.Q.value = q;
      if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + decay);
      const g = ctx.createGain();
      // (a quiet sound still decays: the floor is always below its own peak)
      const peak = Math.max(1e-6, attackGain * g0);
      g.gain.setValueAtTime(peak, t);
      g.gain.exponentialRampToValueAtTime(Math.min(0.0008, peak * 0.02), t + decay);
      src.connect(f).connect(g).connect(out);
      src.start(t, Math.random() * 0.5);
      src.stop(t + decay + 0.02);
      dur = Math.max(dur, at + decay);
    };
    const tone = (type, f0, f1, attackGain, decay, at = 0, g0 = gain) => {
      if (!g0) return;
      const t = t0 + at;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.setValueAtTime(f0, t);
      osc.frequency.exponentialRampToValueAtTime(f1, t + decay);
      const g = ctx.createGain();
      g.gain.setValueAtTime(attackGain * g0, t);
      g.gain.exponentialRampToValueAtTime(0.0008, t + decay);
      osc.connect(g).connect(out);
      osc.start(t);
      osc.stop(t + decay + 0.02);
      dur = Math.max(dur, at + decay);
    };
    const rnd = Math.random;
    // a gun's report: supersonic crack, the muzzle blast's body, a low thump and a short tail; no two shots quite alike
    const report = (crack, body, thump, tail, k = 1) => {
      const vary = 0.95 + rnd() * 0.1;
      body *= vary; thump *= vary;
      if (gain > 0.32) {
        // close by: the action cycling
        const at = 0.024 * k + rnd() * 0.006;
        noise(3300 * vary, 'bandpass', 4, 0.18, 0.028, 1800, at);
        noise(1650 * vary, 'bandpass', 3, 0.13, 0.042, 890, at + 0.032);
      }
      if (gain > 0.08) {
        // the slap back off the walls: sooner, brighter and louder among buildings
        const room = clamp(this.room, 0, 1);
        noise(580 + room * 950, 'lowpass', 0.7, (0.12 + room * 0.17) * k, 0.26 * tail, 200, 0.14 - room * 0.085 + rnd() * 0.012);
      }
      noise(5200, 'highpass', 0.7, 0.55 * k * crack, 0.035, 0, 0);
      noise(body, 'bandpass', 0.8, 1.0 * k, 0.09 + 0.05 * k, body * 0.4);
      tone('sine', thump, thump * 0.35, 0.5 * k, 0.12 + 0.06 * k);
      noise(700, 'lowpass', 0.6, 0.22 * k * tail, 0.35 + 0.25 * k, 160, 0.02);
    };

    switch (kind) {
      case 'shot': report(1, 1900, 150, 1, 0.9); break;
      case 'shotAK': report(1, 1500, 130, 1.1, 1); break;
      case 'shotHeavy': report(1.2, 1100, 110, 1.3, 1.15); break;
      case 'autocannon': report(0.8, 800, 90, 1.5, 1.3); tone('square', 95, 38, 0.3, 0.12); break;
      case 'missile': noise(1200, 'bandpass', 1.4, 0.7, 0.9, 3200); tone('sawtooth', 260, 520, 0.12, 0.6); noise(400, 'lowpass', 0.7, 0.5, 1.6, 120, 0.05); break;
      case 'release': noise(400, 'lowpass', 0.6, 0.4, 0.25, 120); tone('triangle', 300, 180, 0.1, 0.08); break;
      case 'lock': tone('square', 1320, 1320, 0.12, 0.08); break;
      case 'locked': tone('square', 1760, 1760, 0.45, 0.09); break;
      case 'rocket': noise(700, 'bandpass', 1.2, 0.8, 0.55, 2400); noise(300, 'lowpass', 0.7, 0.6, 1.2, 90, 0.03); tone('sine', 90, 40, 0.5, 0.25); break;
      case 'cannon':
        noise(4000, 'highpass', 0.7, 0.6, 0.05);
        noise(900, 'lowpass', 0.5, 1.6, 0.7, 90); tone('sine', 95, 28, 1.2, 0.5);
        noise(260, 'lowpass', 0.6, 0.5, 2.2, 50, 0.08);
        break;
      case 'explosion':
        noise(3500, 'highpass', 0.6, 0.7, 0.08);
        noise(1200, 'lowpass', 0.4, 1.7, 1.1, 60); tone('sine', 80, 24, 1.1, 0.7); tone('sine', 46, 20, 0.9, 1.4);
        noise(220, 'lowpass', 0.6, 0.6, 3.2, 40, 0.15);   // the rumble rolling on
        if (gain > 0.12) for (let i = 0; i < 7; i++) noise(2200 + rnd() * 2500, 'bandpass', 2.5, 0.25 * rnd() + 0.08, 0.05 + rnd() * 0.08, 0, 0.35 + rnd() * 1.3);   // debris raining down
        break;
      case 'hit': tone('triangle', 1500, 900, 0.22, 0.05); noise(3000, 'highpass', 0.5, 0.0001, 0.05); break;
      case 'kill': tone('triangle', 700, 1400, 0.3, 0.14); noise(3000, 'highpass', 0.5, 0.0001, 0.14); break;
      case 'reload':
        // mag out, mag in, bolt / charging handle
        noise(2600, 'bandpass', 3, 0.35, 0.05); tone('triangle', 900, 700, 0.05, 0.03);
        noise(1800, 'bandpass', 2, 0.45, 0.06, 0, 0.62); tone('triangle', 620, 500, 0.09, 0.04, 0.62);
        noise(3200, 'bandpass', 2.5, 0.5, 0.05, 0, 1.0); noise(2400, 'bandpass', 2.5, 0.45, 0.06, 0, 1.12); tone('square', 1300, 1100, 0.05, 0.02, 1.0);
        break;
      case 'casing': {
        // brass bouncing on the ground beside you
        const a = 0.35 + rnd() * 0.25, f = 4200 + rnd() * 1500;
        tone('sine', f, f * 0.97, 0.05, 0.07, a); tone('sine', f * 1.31, f * 1.28, 0.025, 0.05, a + 0.11 + rnd() * 0.05); tone('sine', f * 0.9, f * 0.88, 0.015, 0.04, a + 0.22);
        break;
      }
      case 'crack': noise(3800, 'highpass', 0.9, 1.1, 0.045); noise(1400, 'bandpass', 1.2, 0.3, 0.06); break;   // supersonic round past the ear
      case 'whizz': noise(1800, 'bandpass', 6, 0.7, 0.28, 700); break;   // subsonic / tumbling round past
      case 'impDirt': noise(500, 'lowpass', 0.8, 0.55, 0.12, 140); noise(2200, 'bandpass', 1, 0.12, 0.08, 0, 0.02); break;
      case 'impHard': noise(2600, 'bandpass', 1.2, 0.6, 0.07); tone('triangle', 1700 + rnd() * 900, 900, 0.05, 0.05); break;
      case 'impWood': noise(900, 'bandpass', 1.5, 0.6, 0.08); tone('triangle', 420, 300, 0.08, 0.05); break;
      case 'impMetal': { const f = 1600 + rnd() * 1800; tone('triangle', f, f * 0.96, 0.22, 0.22); tone('sine', f * 1.47, f * 1.4, 0.08, 0.15); noise(3500, 'highpass', 0.8, 0.3, 0.04); break; }
      case 'ricochet': { const f = 2400 + rnd() * 1500; tone('sine', f, f * 0.45, 0.22, 0.32); noise(3500, 'highpass', 0.8, 0.3, 0.04); break; }
      case 'clang': tone('triangle', 310, 280, 0.6, 0.9); tone('triangle', 517, 480, 0.35, 0.7); noise(1800, 'bandpass', 0.8, 0.9, 0.15); tone('sine', 70, 40, 0.6, 0.35); break;   // heavy round on armour
      case 'flesh': noise(380, 'lowpass', 1, 0.6, 0.08, 120); break;
      case 'splashS': noise(1600, 'bandpass', 0.8, 0.4, 0.16, 500); break;
      case 'splash': noise(900, 'lowpass', 0.5, 1.0, 1.2, 200); noise(2600, 'bandpass', 0.7, 0.4, 0.9, 900, 0.05); break;
      case 'squelch': noise(2400, 'bandpass', 4, 0.16, 0.14, 1600); tone('square', 1150, 1150, 0.04, 0.04); break;
      case 'capture': tone('sine', 520, 1040, 0.3, 0.4); noise(3000, 'highpass', 0.5, 0.0001, 0.4); break;
      case 'glass': noise(5200, 'highpass', 0.8, 0.5, 0.35, 2400); tone('triangle', 2600, 1900, 0.06, 0.12); for (let i = 0; i < 4; i++) tone('sine', 3000 + rnd() * 3000, 2800, 0.03, 0.05, 0.1 + rnd() * 0.4); break;
      case 'whistle': tone('sine', 1500, 420, 0.07, 0.9); break;
      case 'bird': { const f = 2600 + rnd() * 1600; tone('sine', f, f * 1.35, 0.035, 0.09); tone('sine', f * 1.1, f * 0.8, 0.03, 0.12, 0.1); if (rnd() < 0.5) tone('sine', f * 1.2, f * 1.5, 0.025, 0.07, 0.25); break; }
      case 'cricket': tone('square', 4200, 4300, 0.012, 0.05); tone('square', 4250, 4250, 0.01, 0.05, 0.08); tone('square', 4250, 4250, 0.01, 0.05, 0.16); break;
      case 'owl': tone('sine', 420, 380, 0.05, 0.35); tone('sine', 400, 360, 0.05, 0.5, 0.5); break;
      case 'frog': tone('sawtooth', 180, 150, 0.03, 0.12); tone('sawtooth', 175, 140, 0.03, 0.12, 0.2); break;
      case 'dog': tone('sawtooth', 520, 300, 0.05, 0.12); noise(900, 'bandpass', 2, 0.1, 0.1); tone('sawtooth', 500, 290, 0.05, 0.12, 0.28); break;
      case 'gull': tone('sawtooth', 1300, 820, 0.025, 0.45); break;
      case 'heartbeat': tone('sine', 62, 40, 0.9, 0.16); tone('sine', 55, 36, 0.6, 0.12, 0.18); break;
      case 'splat': noise(700, 'lowpass', 0.8, 0.5, 0.12, 220); break;
      case 'pat': noise(1400, 'bandpass', 1.2, 0.3, 0.06, 600); break;
      case 'clank': noise(900, 'bandpass', 4, 0.5, 0.25, 600); tone('triangle', 420, 380, 0.04, 0.3); break;
      case 'horn': tone('sawtooth', 110, 108, 0.35, 2.4); tone('sawtooth', 138, 136, 0.25, 2.4); break;
      case 'thunder': noise(300, 'lowpass', 0.5, 1.2, 4.5, 40); noise(1600, 'bandpass', 0.6, 0.5, 0.4, 300); break;
      // footsteps by surface (one step each)
      case 'stepSoft': noise(520 + rnd() * 200, 'lowpass', 0.9, 0.5, 0.09, 180); noise(2400, 'bandpass', 1.4, 0.06, 0.06, 0, 0.02); break;
      case 'stepHard': noise(1600 + rnd() * 500, 'bandpass', 1.6, 0.4, 0.05); tone('sine', 140, 80, 0.12, 0.05); break;
      case 'stepGravel': noise(2600 + rnd() * 800, 'bandpass', 0.8, 0.5, 0.11); noise(5200, 'highpass', 0.7, 0.12, 0.07, 0, 0.03); break;
      case 'stepMud': noise(400, 'lowpass', 1.6, 0.55, 0.14, 150); noise(900, 'bandpass', 3, 0.12, 0.08, 0, 0.06); break;
      case 'stepMetal': tone('triangle', 520 + rnd() * 120, 400, 0.12, 0.12); noise(1900, 'bandpass', 1.5, 0.35, 0.06); break;
      case 'stepWater': noise(1500, 'bandpass', 0.9, 0.5, 0.18, 500); noise(400, 'lowpass', 1, 0.3, 0.12); break;
      case 'crawl': noise(1200, 'bandpass', 0.7, 0.3, 0.3, 700); break;
      case 'gear': noise(3200, 'bandpass', 3, 0.08, 0.05); break;   // kit rattling on a running soldier
      default: noise(1500, 'bandpass', 1, 0.4, 0.1);
    }
    // heel, then toe: the second, softer half of a step close by
    if (gain > 0.2 && kind.startsWith('step')) {
      const hard = kind === 'stepHard' || kind === 'stepMetal', at = 0.065 + rnd() * 0.045;
      noise(hard ? 900 : 440, 'lowpass', 0.9, 0.17, 0.105, 130, at);
      if (kind === 'stepGravel' || kind === 'stepSoft') noise(3700, 'bandpass', 1.2, 0.09, 0.14, 1100, at + 0.012);
    }
    // the far layer: what a distant gun or blast still sounds like
    if (far) {
      const big = LOUD[kind] >= 2.5;
      noise(big ? 240 : 520, 'lowpass', 0.6, far * (big ? 1.4 : 0.9), big ? 1.6 + d / 900 : 0.25 + d / 3000, big ? 45 : 110, 0, 1);
      if (big) tone('sine', 55, 24, far * 0.8, 1.2, 0, 1);
      else tone('sine', 90, 45, far * 0.35, 0.14, 0, 1);
    }
    setTimeout(() => {
      this._voices--; out.disconnect(); air.disconnect(); if (panner) panner.disconnect(); if (send) send.disconnect();
    }, (delay + dur + 0.15) * 1000);
  }

  /**
   * One of the persistent positional engine voices (AI vehicles, ships): kind sets its timbre, the rest moves it.
   * Slot 0 is the player's own ride (non-positional).
   * @param {number} i slot @param {string} kind tank | car | heli | jet | ship | drone | off
   * @param {number} level 0..1 @param {number} rate 0..1 rpm / rotor / thrust
   * @param {number} [x] @param {number} [y] @param {number} [z] @param {number} [vr] closing speed (m/s, + toward)
   */
  engine(i, kind, level, rate, x, y, z, vr = 0) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const E = this._eng || (this._eng = []);
    let s = E[i];
    // (a silent slot is left alone: no nodes made for it, no parameters touched every frame)
    if (kind === 'off' || this.muted) {
      if (s && !s.idle) { s.vol.gain.setTargetAtTime(0, ctx.currentTime, 0.25); s.idle = true; }
      return;
    }
    if (!s) {
      const osc = ctx.createOscillator(); osc.type = 'sawtooth';
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass';
      const og = ctx.createGain();
      const src = ctx.createBufferSource(); src.buffer = this.noise; src.loop = true; src.playbackRate.value = 0.6 + Math.random() * 0.3;
      const nf = ctx.createBiquadFilter();
      const ng = ctx.createGain();
      const am = ctx.createGain();
      const lfo = ctx.createOscillator(); lfo.type = 'sine';
      const depth = ctx.createGain(); depth.gain.value = 0;
      const air = ctx.createBiquadFilter(); air.type = 'lowpass'; air.frequency.value = 20000;
      const vol = ctx.createGain(); vol.gain.value = 0;
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
      osc.connect(lp).connect(og).connect(am); src.connect(nf).connect(ng).connect(am);
      lfo.connect(depth).connect(am.gain);
      am.connect(air).connect(vol);
      if (pan) vol.connect(pan).connect(this.master); else vol.connect(this.master);
      if (this.verb && i > 0) { const sg = ctx.createGain(); sg.gain.value = 0.25; vol.connect(sg).connect(this.verb); }
      osc.start(); src.start(); lfo.start();
      s = E[i] = { osc, lp, og, nf, ng, am, lfo, depth, air, vol, pan, kind: '' };
    }
    const t = ctx.currentTime, T = 0.12;
    s.idle = false;
    let g = level, pan = 0, cut = 20000, dop = 1;
    if (x !== undefined && i > 0) {
      const l = this.listener, dx = x - l.x, dy = /** @type {number} */ (y) - l.y, dz = /** @type {number} */ (z) - l.z;
      const d = Math.hypot(dx, dy, dz), ref = EREF[kind] || 30;
      g *= 1 / (1 + (d / ref) * (d / ref));
      pan = d > 1 ? clamp((dx * l.rx + dz * l.rz) / d, -1, 1) * 0.75 : 0;
      cut = Math.max(350, 20000 / (1 + d / 70));
      dop = 343 / Math.max(120, 343 - clamp(vr, -200, 200));   // pitch up coming in, down going away
    }
    const P = ENGINE[kind] || ENGINE.car;
    s.osc.frequency.setTargetAtTime((P.f0 + P.f1 * rate) * dop, t, T);
    s.lp.frequency.setTargetAtTime(P.lp + P.lp1 * rate, t, T);
    s.og.gain.setTargetAtTime(P.og * (0.5 + 0.5 * rate), t, T);
    if (s.kind !== kind) {
      s.nf.type = P.nt; s.nf.Q.value = P.nq; s.kind = kind;
      const waves = this._waves || (this._waves = new Map());
      if (!waves.has(P)) {
        const imag = new Float32Array(P.harmonics);
        waves.set(P, ctx.createPeriodicWave(new Float32Array(imag.length), imag));
      }
      s.osc.setPeriodicWave(waves.get(P));
    }
    s.nf.frequency.setTargetAtTime((P.nf + P.nf1 * rate) * dop, t, T);
    s.ng.gain.setTargetAtTime(P.ng * (0.3 + 0.7 * rate), t, T);
    s.lfo.frequency.setTargetAtTime((P.lfo + P.lfo1 * rate) * dop, t, T);
    s.depth.gain.setTargetAtTime(P.depth, t, T);
    s.am.gain.setTargetAtTime(1 - P.depth * 0.5, t, T);
    s.air.frequency.setTargetAtTime(cut, t, 0.2);
    s.vol.gain.setTargetAtTime(g * P.vol, t, 0.15);
    if (s.pan) s.pan.pan.setTargetAtTime(pan, t, 0.1);
  }
}

// Near-falloff distance per sound (m): the loudness halves at about this range.
const REF = { explosion: 45, cannon: 45, autocannon: 30, shotHeavy: 24, rocket: 30, missile: 30, splash: 25, horn: 120, thunder: 2000, clang: 30, dog: 40, owl: 40,
  impDirt: 8, impHard: 8, impWood: 8, impMetal: 12, ricochet: 14, flesh: 6, splashS: 8, casing: 4, crack: 5, whizz: 5,
  stepSoft: 5, stepHard: 6, stepGravel: 6, stepMud: 5, stepMetal: 7, stepWater: 6, crawl: 4, gear: 3 };
// Reports heard far away (strength of the far layer).
const LOUD = { shot: 1, shotAK: 1.1, shotHeavy: 1.4, autocannon: 1.8, rocket: 1.4, missile: 1.2, cannon: 3, explosion: 3.5 };
// Engine timbres: a fundamental with its own harmonics (f0 + f1*rate, lowpassed), a noise layer (filter nt at nf), amplitude chop (rotor
// blades, track links) at lfo + lfo1*rate with depth; vol overall.
const ENGINE = {
  tank: { harmonics: [0, 1, 0.76, 0.21, 0.52, 0.17, 0.24, 0.08, 0.12], f0: 28, f1: 30, lp: 160, lp1: 260, og: 0.9, nt: 'bandpass', nf: 700, nf1: 900, nq: 1.1, ng: 0.5, lfo: 4, lfo1: 22, depth: 0.45, vol: 0.16 },
  car: { harmonics: [0, 0.68, 1, 0.14, 0.32, 0.12, 0.16, 0.04, 0.07], f0: 42, f1: 90, lp: 300, lp1: 700, og: 0.8, nt: 'lowpass', nf: 300, nf1: 500, nq: 0.7, ng: 0.35, lfo: 0, lfo1: 0, depth: 0, vol: 0.12 },
  heli: { harmonics: [0, 1, 0.42, 0.62, 0.11, 0.25, 0.06, 0.14], f0: 32, f1: 18, lp: 160, lp1: 120, og: 0.5, nt: 'lowpass', nf: 300, nf1: 450, nq: 0.8, ng: 1.1, lfo: 8, lfo1: 10, depth: 0.9, vol: 0.2 },
  jet: { harmonics: [0, 1, 0.17, 0.08, 0.12, 0.04, 0.06], f0: 140, f1: 380, lp: 600, lp1: 2200, og: 0.25, nt: 'bandpass', nf: 700, nf1: 1600, nq: 0.5, ng: 1.3, lfo: 0, lfo1: 0, depth: 0, vol: 0.2 },
  ship: { harmonics: [0, 1, 0.7, 0.41, 0.15, 0.08], f0: 30, f1: 14, lp: 120, lp1: 80, og: 0.8, nt: 'lowpass', nf: 180, nf1: 160, nq: 0.7, ng: 0.6, lfo: 2.5, lfo1: 3, depth: 0.15, vol: 0.2 },
  drone: { harmonics: [0, 0.8, 0.28, 1, 0.18, 0.09, 0.3, 0.04, 0.07], f0: 140, f1: 260, lp: 1800, lp1: 1600, og: 0.5, nt: 'bandpass', nf: 2400, nf1: 2000, nq: 1.4, ng: 0.4, lfo: 0, lfo1: 0, depth: 0, vol: 0.1 },
};
// Engine voice reference distances (m).
const EREF = { tank: 45, car: 28, heli: 140, jet: 260, ship: 110, drone: 18 };
