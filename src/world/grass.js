import * as THREE from 'three';
import { makeRng, noise2 } from '../core/math.js';
import { SURF } from './terrain.js';

/**
 * Grass around the camera: one instanced mesh of tufts on a 32 x 32 m patch of ground that follows the player. The
 * patch is a ring buffer of tiles, so walking on only refills the tiles that come into range; tufts keep to open and
 * forest ground, off roads, paving, buildings and steep slopes, and fade out towards the edge of the patch.
 */

/** Edge of a tile (m) and tiles along each side of the patch. */
const TILE = 8, TILES = 4;
/** Tufts along a tile's edge per level: OFF, LOW, FULL. */
const DENSITY = [0, 9, 18];

export class Grass {
  /** @param {any} render @param {any} map @param {number} step the near terrain's grid step (tufts stand on its triangles) */
  constructor(render, map, step) {
    this.map = map;
    this.step = step;
    /** the tile indices each slot of the ring buffer holds */
    this.tiles = Array.from({ length: TILES ** 2 }, () => ({ x: NaN, z: NaN }));
    this.wind = { value: 0 };
    // a tuft: four blades, each one triangle leaning outwards, dark at the root
    const geo = new THREE.InstancedBufferGeometry(), pos = [], col = [], nrm = [];
    for (let i = 0; i < 4; i++) {
      const ang = i * 2.4, cs = Math.cos(ang), sn = Math.sin(ang);
      for (const side of [-1, 1, 0]) {
        const out = side ? 0.101 : 0.212;
        pos.push(cs * out - side * sn * 0.044, side ? 0 : 1 - i * 0.105, sn * out + side * cs * 0.044);
        nrm.push(cs * 0.18, 0.98, sn * 0.18);
        col.push(...(side ? [0.048, 0.083, 0.027] : [0.235, 0.345, 0.094]));
      }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const mat = render.setupMaterial(new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, vertexColors: true })), base = mat.onBeforeCompile;
    mat.onBeforeCompile = (shader, gl) => {
      base.call(mat, shader, gl);
      shader.uniforms.grassTime = this.wind;
      // root: place and height; the height also turns the tuft and picks its colour
      shader.vertexShader = 'attribute vec4 root; uniform float grassTime;\n' +
        shader.vertexShader.replace('#include <begin_vertex>', `
        float fade = 1.0 - smoothstep(8.0, 12.0, distance(cameraPosition, root.xyz));
        float angle = root.w * 63.0;
        vec2 dir = vec2(cos(angle), sin(angle));
        float gust = sin(dot(root.xz, vec2(0.71, 0.32)) + grassTime * 1.65);
        vec3 transformed = position;
        transformed.xz = mat2(dir.x, dir.y, -dir.y, dir.x) * position.xz;
        transformed.xz += vec2(0.054, 0.024) * gust * position.y;
        transformed.y *= root.w;
        transformed = root.xyz + transformed * fade * step(0.001, root.w);
        vColor.rgb *= mix(vec3(1.22, 1.03, 0.83), vec3(0.72, 0.91, 0.94), smoothstep(0.15, 0.43, root.w));
      `);
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\n normal *= faceDirection;');
    };
    mat.customProgramCacheKey = () => 'grass-v1';
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.setLevel(render.quality?.post ? 2 : 1);
  }

  /** 0 off, 1 low, 2 full: the density of the patch. */
  setLevel(level) {
    this.level = Math.max(0, Math.min(DENSITY.length - 1, level | 0));
    this.cells = DENSITY[this.level];
    const count = Math.max(1, this.cells ** 2 * TILES ** 2);
    // (a new size needs a new buffer: let the renderer drop the old one)
    this.mesh.geometry.dispose();
    this.roots = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4);
    this.roots.setUsage(THREE.DynamicDrawUsage);
    this.mesh.geometry.setAttribute('root', this.roots);
    this.mesh.geometry.instanceCount = count;
    for (const tile of this.tiles) tile.x = NaN;
    this.cx = this.cz = NaN;
  }

  update(dt, cam) {
    this.wind.value += dt;
    const t = this.map.terrain;
    this.mesh.visible = this.level > 0 && Math.abs(cam.x) < t.half && Math.abs(cam.z) < t.half && Math.abs(cam.y - t.baseHeight(cam.x, cam.z)) < 19;
    if (!this.mesh.visible) return;
    // the corner between tiles nearest the camera is the middle of the patch
    const cx = Math.round(cam.x / TILE), cz = Math.round(cam.z / TILE);
    if (cx === this.cx && cz === this.cz) return;
    this.cx = cx;
    this.cz = cz;
    const wrap = (i) => (i % TILES + TILES) % TILES;
    let changed = false;
    for (let j = cz - TILES / 2; j < cz + TILES / 2; j++) {
      for (let i = cx - TILES / 2; i < cx + TILES / 2; i++) {
        const slot = wrap(j) * TILES + wrap(i), tile = this.tiles[slot];
        if (tile.x === i && tile.z === j) continue;
        tile.x = i;
        tile.z = j;
        this._fill(i * TILE, j * TILE, slot);
        changed = true;
      }
    }
    if (changed) this.roots.needsUpdate = true;
  }

  /** The ground changed at (x, z) (a crater): the tiles there are planted again. */
  invalidate(x, z) {
    for (const tile of this.tiles) {
      if (Math.abs((tile.x + 0.5) * TILE - x) < 16 && Math.abs((tile.z + 0.5) * TILE - z) < 16) {
        tile.x = NaN;
        this.cx = NaN;
      }
    }
  }

  /** Plants the tile whose corner is (x0, z0) into a slot of the buffer (the same tufts every time). */
  _fill(x0, z0, slot) {
    const t = this.map.terrain, n = this.cells, step = this.step, rng = makeRng(Math.imul(x0, 73856093) ^ Math.imul(z0, 19349663));
    const near = [];
    for (const b of this.map.buildings || []) {
      const r = (b.w + b.d) * 0.5 + 5;
      if (Math.abs(b.x - x0 - TILE / 2) < r && Math.abs(b.z - z0 - TILE / 2) < r) near.push({ b, c: Math.cos(b.rot), s: Math.sin(b.rot) });
    }
    const first = slot * n * n;
    this.roots.array.fill(0, first * 4, (first + n * n) * 4);
    let k = first;
    for (let i = 0; i < n * n; i++) {
      const x = x0 + (i % n + rng()) * TILE / n, z = z0 + (Math.floor(i / n) + rng()) * TILE / n, tall = rng(), surf = t.surfAt(x, z);
      if (surf && surf !== SURF.FOREST || t.roadAt(x, z) > 0.06 || t.pavedAt(x, z) > 0.01) continue;
      if (near.some(({ b, c, s }) => {
        const dx = x - b.x, dz = z - b.z;
        return Math.abs(dx * c - dz * s) < b.w * 0.5 + 0.25 && Math.abs(dx * s + dz * c) < b.d * 0.5 + 0.25;
      })) continue;
      // the height of the drawn ground: on the terrain mesh's own triangle, not the smooth height field
      const gx = Math.floor(x / step) * step, gz = Math.floor(z / step) * step, u = (x - gx) / step, v = (z - gz) / step;
      const h00 = t.baseHeight(gx, gz), h10 = t.baseHeight(gx + step, gz), h01 = t.baseHeight(gx, gz + step), h11 = t.baseHeight(gx + step, gz + step);
      const y = u + v < 1 ? h00 + (h10 - h00) * u + (h01 - h00) * v : h11 + (h01 - h11) * (1 - u) + (h10 - h11) * (1 - v);
      // (none on the beach or in the water, none on slopes)
      if (y < 2.2 || Math.max(h00, h10, h01, h11) - Math.min(h00, h10, h01, h11) > step * 0.74) continue;
      this.roots.setXYZW(k++, x, y - 0.046, z, 0.318 + 0.107 * noise2(x * 0.34, z * 0.34, 61) + 0.15 * (tall - 0.5));
    }
  }
}
