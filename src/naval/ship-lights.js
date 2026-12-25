import * as THREE from 'three';
import { GLOW_VERT, GLOW_FRAG } from '../systems/atmosphere.js';
import { HEADLIGHT, BEAM_GEO } from '../entities/vehicle-visual.js';

/**
 * Ship lights: the steaming lights (masthead and stern white, red to port, green to starboard), deck floodlights
 * in port and over the flight deck, work lamps along the deck edge and lamps by the doors, a red alarm light, the carriers' flight deck edge lights, the signal lamps on the bridge wings
 * flashing Morse to the ships in company, and a searchlight on the bridge roof sweeping the water at night.
 *
 * Mobile budget: every glow of every ship is one point-sprite draw call (positions rewritten each frame for the
 * ships in view range); the searchlight beams are a pool of four cones on the nearest ships.
 */

const _v = new THREE.Vector3();
/** Glow colour (linear, pre-scaled) and size per light kind. */
const KIND = {
  mast: [[2.4, 2.3, 2.1], 2.6], stern: [[2.4, 2.3, 2.1], 2.2], port: [[2.6, 0.25, 0.2], 2.4], stbd: [[0.25, 2.5, 0.6], 2.4],
  passage: [[3.6, 2.05, 0.85], 2.4], emergency: [[6, 0.11, 0.04], 3.3], work: [[3.6, 2.5, 1.35], 2.7], alarm: [[7, 0.08, 0.025], 5],
  flood: [[2.2, 2.0, 1.7], 4.2], deck: [[0.6, 1.1, 2.4], 0.9], signal: [[3.2, 2.9, 2.2], 3.6],
};
/** Morse: ".-" style strings flashed by the signal lamps (dot 0.25 s, dash 0.75 s). */
const WORDS = ['.-. --- --. . .-.', '-.- -.-', '.- .-. .', '-.-. --.-', '..- ..', '.--. .-. --- -.-. . . -..'];
const BEAMS = 4, RANGE = 4500;

export class ShipLights {
  constructor(game) {
    this.game = game;
    this.sys = game.ships;
    let n = 0;
    for (const s of this.sys.list) n += (s.L.lights || []).length;
    this.cap = Math.max(1, n);
    this.pos = new Float32Array(this.cap * 3);
    this.glow = new Float32Array(this.cap * 4);
    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.glowAttr = new THREE.BufferAttribute(this.glow, 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('glow', this.glowAttr);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: GLOW_VERT, fragmentShader: GLOW_FRAG, uniforms: { uScale: { value: 700 }, uOn: { value: 1 } },
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false, toneMapped: false,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
    game.render.scene.add(this.points);
    // searchlight beams (the vehicles' volumetric cone, longer and wider)
    this.beams = [];
    for (let i = 0; i < BEAMS; i++) {
      const m = new THREE.Mesh(BEAM_GEO, HEADLIGHT.beam);
      m.scale.set(1.5, 1.5, 4.5); m.visible = false; m.frustumCulled = false; m.renderOrder = 7;
      game.render.scene.add(m);
      this.beams.push(m);
    }
    // each ship's signalling: a word, a start time, the lamp (port or starboard wing)
    for (const s of this.sys.list) s.sig = { w: '', t0: 0, k: 0, next: 20 + Math.random() * 60, side: 0 };
    this._near = [];
  }

  /** Lit at night (and the signal lamps by day too); positions follow the ships. */
  render(dt, cam) {
    const A = this.game.atmosphere, dark = A ? A.dark : 0, t = this.game.time;
    const night = THREE.MathUtils.smoothstep(dark, 0.2, 0.93);
    const pool = this.game.water?.uniforms?.uShipLamps?.value;
    // the work lamps of the nearest lit ship within 450 m are mirrored in the water (water.js)
    if (pool) for (let j = 0, ps = pool; j < ps.length; j++) { const p = ps[j]; p.w = 0; }
    let mirrored = 450 * 450;
    let n = 0;
    const near = this._near;
    near.length = 0;
    for (let sI = 0, ss = this.sys.list; sI < ss.length; sI++) { const s = ss[sI];
      const lighting = s.visual?.lighting;
      if (s.sunk || !s.alive || s.abandon) {
        lighting?.update(0, 0, false);
        continue;
      }
      const dx = cam.x - s.pos.x, dz = cam.z - s.pos.z, d2 = dx * dx + dz * dz;
      if (d2 > RANGE * RANGE) continue;
      const lit = night > 0, power = Math.min(1, (s.modules.engine ?? 1) * 2), bridge = s.modules.bridge ?? 1;
      // damage: the alarm pulses red, the working lights dim
      const alarm = s.fires.length || s.sinking > 0 || s.flood.some((v) => v >= 0.25) ? (0.5 + 0.5 * Math.sin(t * 4.2 + s.id)) ** 3 : 0;
      const lamp = night * power * (1 - 0.68 * alarm), at = s.model.blocks.find((b) => b.bridge)?.bridge;
      // (the bridge windows clear when the camera is on the bridge)
      let onBridge = false;
      if (at && d2 < s.radius * s.radius) {
        s.toLocal(cam.x, cam.y, cam.z, _v);
        onBridge = _v.x >= at.x0 && _v.x <= at.x1 && _v.z >= at.z0 && _v.z <= at.z1 && _v.y >= at.y && _v.y < at.top;
      }
      lighting?.update(s.def.fit === 'rhib' ? 0 : lamp, alarm, onBridge);
      const mirror = pool && lit && power > 0 && d2 < mirrored;
      let np = 0;
      const sig = this._signal(s, t);
      for (let lI = 0, ls = s.L.lights; lI < ls.length; lI++) { const l = ls[lI];
        const k = KIND[l.kind === 'passage' && alarm > 0.32 ? 'emergency' : l.kind];
        if (!k) continue;
        let on = 0;
        switch (l.kind) {
          case 'passage': on = alarm > 0.32 ? alarm : lamp; break;
          case 'alarm': on = alarm; break;
          case 'work': on = lamp; break;
          case 'signal': on = sig && (l.x > 0) === (s.sig.side > 0) ? Math.max(0.55, night) : 0; break;
          case 'flood': on = night * power * (s.atBerth || s.def.cls === 'carrier' ? 1 : 0.48); break;
          case 'deck': on = night * power; break;
          case 'port': case 'stbd': on = night * (bridge > 0.15 ? 1 : 0); break;
          default: on = night * power;
        }
        if (on <= 0 || n >= this.cap) continue;
        s.toWorld(l.x, l.y, l.z, _v);
        if (mirror && l.kind === 'work') {
          pool[np++].set(_v.x, _v.y, _v.z, lamp * (1 - d2 / (450 * 450)));
          mirrored = d2;
        }
        const o = n * 3, g = n * 4;
        this.pos[o] = _v.x; this.pos[o + 1] = _v.y; this.pos[o + 2] = _v.z;
        this.glow[g] = k[0][0] * on; this.glow[g + 1] = k[0][1] * on; this.glow[g + 2] = k[0][2] * on; this.glow[g + 3] = k[1];
        n++;
      }
      if (lit && power > 0 && d2 < 2000 * 2000) near.push(s);
    }
    this.points.geometry.setDrawRange(0, n);
    if (n) { this.posAttr.clearUpdateRanges(); this.posAttr.addUpdateRange(0, n * 3); this.posAttr.needsUpdate = true; this.glowAttr.clearUpdateRanges(); this.glowAttr.addUpdateRange(0, n * 4); this.glowAttr.needsUpdate = true; }
    this.mat.uniforms.uScale.value = A && A.glowMat ? A.glowMat.uniforms.uScale.value * 1.15 : 700;
    // searchlights: the nearest ships at night sweep the water ahead and abeam
    if (near.length > BEAMS) near.sort((a, b) => ((a.pos.x - cam.x) ** 2 + (a.pos.z - cam.z) ** 2) - ((b.pos.x - cam.x) ** 2 + (b.pos.z - cam.z) ** 2));
    for (let i = 0; i < BEAMS; i++) {
      const m = this.beams[i], s = near[i];
      const sl = s && s.L.lights.find((l) => l.kind === 'search');
      if (!sl || (s.modules.bridge ?? 1) < 0.15) { m.visible = false; continue; }
      s.toWorld(sl.x, sl.y, sl.z, m.position);
      // a slow, uneven sweep across the bow (each ship her own rhythm), dipped to the water a few hundred metres off
      const ph = t * (0.11 + (s.id % 5) * 0.017) + s.id * 1.7;
      const yaw = s.yaw + Math.sin(ph) * 1.1 + Math.sin(ph * 2.3) * 0.2;
      m.rotation.set(0, 0, 0); m.rotation.order = 'YXZ'; m.rotation.y = yaw; m.rotation.x = 0.07 + 0.03 * Math.sin(ph * 1.7);
      m.visible = true;
    }
  }

  /** Signal lamp state: flashes a word in Morse now and then while another ship of hers is in sight. */
  _signal(s, t) {
    const S = s.sig;
    if (!S.w) {
      if (t < S.next) return false;
      let mate = null;
      for (const o of this.sys.list) if (o !== s && o.alive && !o.sunk && o.team === s.team && Math.hypot(o.pos.x - s.pos.x, o.pos.z - s.pos.z) < 3000) { mate = o; break; }
      if (!mate) { S.next = t + 30; return false; }
      // (the lamp on the wing facing her)
      s.toLocal(mate.pos.x, s.pos.y, mate.pos.z, _v);
      S.side = _v.x >= 0 ? 1 : -1;
      S.w = WORDS[(Math.random() * WORDS.length) | 0]; S.t0 = t;
      S.dur = 0; for (const c of S.w) S.dur += c === '.' ? 0.5 : c === '-' ? 1.0 : 0.5;
      return false;
    }
    let e = t - S.t0;
    if (e > S.dur) { S.w = ''; S.next = t + 25 + Math.random() * 70; return false; }
    for (const c of S.w) {
      const on = c === '.' ? 0.25 : c === '-' ? 0.75 : 0, len = c === ' ' ? 0.5 : on + 0.25;
      if (e < len) return e < on;
      e -= len;
    }
    return false;
  }
}
