import * as THREE from 'three';

/**
 * Spent cases thrown out of the player's gun (first person): little brass cylinders flung from the ejection port,
 * right and a little up, with the gun's own motion, spinning end over end; they fall, bounce off the ground with a
 * tinkle of restitution and lie there a moment before they are recycled. Sized to the round (5.56 / 7.62 / 9 mm /
 * .50). One instanced mesh, a fixed pool, no allocation per shot.
 */
const N = 28;
const LIFE = 2.2;

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

export class Brass {
  /** @param {THREE.Scene} scene */
  constructor(scene) {
    // unit cylinder along Z (scaled per case: radius, length)
    const geo = new THREE.CylinderGeometry(1, 1, 1, 7);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshLambertMaterial({ color: 0xd9ae48, emissive: new THREE.Color(0.16, 0.11, 0.03) });
    this.mesh = new THREE.InstancedMesh(geo, mat, N);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < N; i++) this.mesh.setMatrixAt(i, HIDDEN);
    scene.add(this.mesh);
    this.p = new Float32Array(N * 3); this.v = new Float32Array(N * 3);
    this.rot = new Float32Array(N * 3); this.spin = new Float32Array(N * 3);
    this.size = new Float32Array(N * 2); this.life = new Float32Array(N);
    this.next = 0;
    this.live = 0;
    /** Cases thrown (tests). */
    this.ejected = 0;
  }

  /** Case length and radius (m) for a round: bullet mass (g) and muzzle velocity (m/s). */
  static caseFor(bulletG, mv) {
    if (bulletG >= 30) return [0.099, 0.0105];          // .50 BMG / 12.7
    if (mv < 520) return [0.0195, 0.005];               // pistol / SMG rounds
    if (bulletG >= 9.4) return [0.051, 0.006];          // 7.62×51 / ×54R
    if (bulletG >= 7) return [0.039, 0.0056];           // 7.62×39
    return [0.045, 0.0048];                             // 5.56 / 5.45
  }

  /** Throws a case from (x, y, z) at velocity (vx, vy, vz) m/s. */
  eject(x, y, z, vx, vy, vz, len, rad, yaw) {
    const i = this.next; this.next = (i + 1) % N;
    const i3 = i * 3;
    this.p[i3] = x; this.p[i3 + 1] = y; this.p[i3 + 2] = z;
    this.v[i3] = vx; this.v[i3 + 1] = vy; this.v[i3 + 2] = vz;
    this.rot[i3] = Math.random() * 6.28; this.rot[i3 + 1] = yaw + Math.PI / 2; this.rot[i3 + 2] = Math.random() * 6.28;
    this.spin[i3] = (Math.random() - 0.5) * 50; this.spin[i3 + 1] = (Math.random() - 0.5) * 20; this.spin[i3 + 2] = 25 + Math.random() * 25;
    this.size[i * 2] = len; this.size[i * 2 + 1] = rad;
    this.life[i] = LIFE;
    this.ejected++;
  }

  /** @param {number} dt @param {(x: number, z: number) => number} ground */
  update(dt, ground) {
    if (dt <= 0) return;
    let live = 0;
    for (let i = 0; i < N; i++) {
      if (this.life[i] <= 0) continue;
      const i3 = i * 3;
      if ((this.life[i] -= dt) <= 0) { this.mesh.setMatrixAt(i, HIDDEN); continue; }
      live++;
      const p = this.p, v = this.v;
      v[i3 + 1] -= 9.81 * dt;
      p[i3] += v[i3] * dt; p[i3 + 1] += v[i3 + 1] * dt; p[i3 + 2] += v[i3 + 2] * dt;
      const gy = ground(p[i3], p[i3 + 2]) + this.size[i * 2 + 1];
      if (p[i3 + 1] < gy) {
        // a bounce: brass on hard ground keeps a little of it, rolls and stops
        p[i3 + 1] = gy;
        if (v[i3 + 1] < -0.6) { v[i3 + 1] *= -0.32; v[i3] *= 0.55; v[i3 + 2] *= 0.55; this.spin[i3] *= 0.5; this.spin[i3 + 2] *= 0.5; }
        else { v[i3 + 1] = 0; v[i3] *= 0.8; v[i3 + 2] *= 0.8; this.spin[i3] *= 0.7; this.spin[i3 + 2] *= 0.7; }
      }
      this.rot[i3] += this.spin[i3] * dt; this.rot[i3 + 1] += this.spin[i3 + 1] * dt; this.rot[i3 + 2] += this.spin[i3 + 2] * dt;
      _q.setFromEuler(_e.set(this.rot[i3], this.rot[i3 + 1], this.rot[i3 + 2]));
      const r = this.size[i * 2 + 1];
      _m.compose(_p.set(p[i3], p[i3 + 1], p[i3 + 2]), _q, _s.set(r, r, this.size[i * 2]));
      this.mesh.setMatrixAt(i, _m);
    }
    this.live = live;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
