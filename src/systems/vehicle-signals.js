import * as THREE from 'three';

const MAX_VEH = 96, LAMPS = 4;
const RED_ON = new THREE.Color(1.0, 0.08, 0.05), RED_OFF = new THREE.Color(0.22, 0.03, 0.03);
const AMB_ON = new THREE.Color(1.0, 0.62, 0.05), AMB_OFF = new THREE.Color(0.25, 0.16, 0.03);
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(1, 1, 1);

/**
 * Vehicle signal lamps (Milestone 4 diegetic intent): brake lights, turn indicators and hazard flashers on every
 * ground vehicle — red pair at the rear corners, amber at the rear outboard. One instanced mesh for all of them (one
 * draw call). Brake: the driver brakes or pulls against the motion; turn: steering hard while moving (1.5 Hz blink
 * on that side); hazards: halted badly hurt, out of fuel, stopped on a road for a dismount, or a logistic run that
 * has gone operational under fire.
 */
export class VehicleSignals {
  constructor(game) {
    this.game = game;
    const scene = game.render && game.render.scene;
    this.mesh = null;
    this.stats = { brake: 0, turn: 0, hazard: 0 };
    if (!scene) return;
    const geo = new THREE.BoxGeometry(0.22, 0.12, 0.05);
    this.mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ toneMapped: false }), MAX_VEH * LAMPS);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_VEH * LAMPS * 3), 3);
    this.mesh.count = 0; this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this._t = 0;
  }

  update(dt, cam) {
    if (!this.mesh) return;
    const g = this.game, time = g.time, list = g.vehicles.list, M = this.mesh;
    const blink = (time * 1.5) % 1 < 0.5;
    let n = 0;
    for (const v of list) {
      if (n >= MAX_VEH * LAMPS) break;
      if (!v.alive || v.def.kind !== 'ground' || v.def.static || !v.def.wheels || !v.def.wheels.length) continue;
      if ((v.pos.x - cam.x) ** 2 + (v.pos.z - cam.z) ** 2 > 350 * 350) continue;
      const c = v.controls, sp = v.speed || 0;
      const brake = v.occupied && (c.brake || (c.throttle * sp < -0.5));
      const steer = c.steer || 0;
      const hazard = v.occupied && ((Math.abs(sp) < 0.6 && (v.health < v.def.health * 0.5 || v.fuel === 0)) || v.hazard > time);
      const left = v.occupied && ((steer > 0.3 && Math.abs(sp) > 1) || hazard) && blink;
      const right = v.occupied && ((steer < -0.3 && Math.abs(sp) > 1) || hazard) && blink;
      if (brake) this.stats.brake++; if (hazard) this.stats.hazard++; else if (left || right) this.stats.turn++;
      const hw = v.def.half[0] - 0.12, z = -v.def.half[2] - 0.02, y = -v.def.half[1] * 0.2;
      _q.copy(v.quat);
      const put = (lx, col, on, off) => {
        _p.set(lx, y, z).applyQuaternion(_q).add(v.pos);
        _m.compose(_p, _q, _s);
        M.setMatrixAt(n, _m); M.setColorAt(n, on ? col : off); n++;
      };
      put(hw, RED_ON, brake, RED_OFF); put(-hw, RED_ON, brake, RED_OFF);
      put(hw - 0.3, AMB_ON, left, AMB_OFF); put(-hw + 0.3, AMB_ON, right, AMB_OFF);
    }
    M.count = n;
    M.instanceMatrix.needsUpdate = true;
    if (M.instanceColor) M.instanceColor.needsUpdate = true;
    void dt;
  }
}
