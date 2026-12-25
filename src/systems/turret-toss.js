import * as THREE from 'three';
import { bakeHulk } from '../entities/wreck-bake.js';

/**
 * A cook-off under the turret ring lifts the turret off the hull: it is baked into its own burnt mesh, the live
 * turret hidden, and the mesh flies — tumbling, trailing smoke — until it lands and stays (the wreck ring keeps it
 * with the hull's hulk). game.turretToss(v, tntKg) is the hook vehicle-damage.ts calls.
 */
export class TurretToss {
  /** @param {any} game */
  constructor(game) {
    this.game = game;
    /** @type {{mesh: THREE.Mesh, vx: number, vy: number, vz: number, wx: number, wy: number, wz: number, t: number}[]} */
    this.flying = [];
    /** Thrown turrets whose simpler versions are still to be baked. @type {THREE.Mesh[]} */
    this.baking = [];
    this.stats = { tossed: 0 };
    // (its own material: the lying wrecks' is drawn batched, and one shared by both makes three.js check its shader at every switch)
    const R = game.render, m = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.mat = R && R.setupMaterial ? R.setupMaterial(m) : m;
    if (R && R.sample) R.sample(new THREE.BoxGeometry(1, 1, 1), this.mat, true);
    game.turretToss = (v, W) => this.toss(v, W);
  }

  toss(v, W) {
    const g = this.game, m = v.visual && v.visual.mounts && v.visual.mounts[0];
    if (!m || !m.yaw || !g.render || !g.render.scene) return;
    const node = m.yaw;
    node.updateWorldMatrix(true, true);
    const pv = new THREE.Vector3().setFromMatrixPosition(node.matrixWorld);
    const geo = bakeHulk(v, { only: node, burnt: 1, pivot: pv });
    if (!geo) return;
    const mesh = new THREE.Mesh(geo, this.mat);
    // (its simpler versions, for when it lies there: WreckRing. One a frame from the next on, as it stands now)
    const at = node.matrixWorld.clone(), simple = mesh.userData.simple = /** @type {any[]} */ ([]);
    mesh.userData.bake = () => { if (simple.length < 3) simple.push(bakeHulk(v, { only: node, burnt: 1, pivot: pv, level: simple.length, at })); return simple.length < 3; };
    this.baking.push(mesh);
    mesh.position.copy(pv); mesh.castShadow = true; mesh.receiveShadow = true;
    g.render.scene.add(mesh);
    node.visible = false;
    v._turretGone = node; v._tossMesh = mesh;
    const k = Math.min(1.3, W / 40), a = Math.random() * Math.PI * 2, side = 1 + Math.random() * 4;
    this.flying.push({ mesh, vx: Math.cos(a) * side, vy: 8 + 10 * k + Math.random() * 4, vz: Math.sin(a) * side,
      wx: (Math.random() - 0.5) * 5, wy: (Math.random() - 0.5) * 4, wz: (Math.random() - 0.5) * 5, t: 0 });
    this.stats.tossed++;
  }

  update(dt) {
    const g = this.game, T = g.map.terrain;
    if (this.baking.length && !this.baking[0].userData.bake()) this.baking.shift();
    for (let i = this.flying.length - 1; i >= 0; i--) {
      const f = this.flying[i], p = f.mesh.position;
      f.t += dt;
      f.vy -= 9.81 * dt;
      p.x += f.vx * dt; p.y += f.vy * dt; p.z += f.vz * dt;
      f.mesh.rotation.x += f.wx * dt; f.mesh.rotation.y += f.wy * dt; f.mesh.rotation.z += f.wz * dt;
      if (g.particles && (Math.random() < 0.5)) g.particles.smoke(p.x, p.y, p.z, 0.9);
      const gy = T.height(p.x, p.z) + 0.35;
      if (f.vy < 0 && p.y <= gy) {
        p.y = gy;
        // (settles roughly flat or on its side, as it fell)
        f.mesh.rotation.x = Math.round(f.mesh.rotation.x / (Math.PI / 2)) * (Math.PI / 2) * 0.15 + (Math.random() - 0.5) * 0.3;
        f.mesh.rotation.z = (Math.random() - 0.5) * 0.4;
        g.bus.emit('sound', 'clang', p.x, p.y, p.z);
        g.bus.emit('shake', p.x, p.y, p.z, 3);
        if (g.particles) for (let k = 0; k < 6; k++) g.particles.smoke(p.x + (Math.random() - 0.5) * 2, p.y, p.z + (Math.random() - 0.5) * 2, 1.2);
        // anyone it lands on
        if (g.combat) g.combat.blast(p.x, p.y, p.z, 2.2, 160, null, 'TURRET', false);
        this.flying.splice(i, 1);
      }
    }
  }
}
