import * as THREE from 'three';
import { box, cyl, blob, merge } from './geo.js';

/** both sides of a symmetric part, and a quarter turn */
const SIDES = [-1, 1], H = Math.PI / 2;

/**
 * @typedef {Object} Template
 * @property {Float32Array} pos @property {Float32Array} nrm @property {Float32Array} col
 * @property {number} count vertex count
 */

/** @param {THREE.BufferGeometry} geo @returns {Template} */
function toTemplate(geo) {
  geo.computeVertexNormals();
  const t = {
    pos: /** @type {Float32Array} */ (geo.attributes.position.array.slice()),
    nrm: /** @type {Float32Array} */ (geo.attributes.normal.array.slice()),
    col: /** @type {Float32Array} */ (geo.attributes.color.array.slice()),
    count: geo.attributes.position.count,
  };
  geo.dispose();
  return t;
}

/**
 * How a template is placed: 'box' templates are authored in a unit box
 * [-1, 1]³ and stretched to the prop's half extents (sitting on the ground);
 * 'scale' templates are uniformly scaled by `prop.scale`; 'metric' ones are
 * authored in metres and placed as they are.
 * @type {Record<string, 'box'|'scale'|'metric'>}
 */
export const PROP_MODE = {
  tree: 'scale', rock: 'scale', bush: 'scale',
  wall: 'box', log: 'box', debris: 'box', bench: 'box', well: 'box', silo: 'box', haybale: 'box', tractor: 'box', harvester: 'box',
  sandbag: 'box', container: 'box', tankwreck: 'box', carwreck: 'box', truckwreck: 'box', car: 'box', fueltank: 'box', samsite: 'box',
  barrier: 'box', crate: 'box', fence: 'box',
  radar: 'metric', pole: 'metric', crane: 'metric', streetlight: 'metric',
};

/** Pure white template vertices take the prop's hue (containers, cars, machinery). */
export const TINT = 0xffffff;
const C = {
  BARK: 0x4a3a28, LEAF_A: 0x2f5a2a, LEAF_B: 0x3b6b2e, LEAF_C: 0x46702f, ROCK: 0x77736b, CONCRETE: 0x8d8a82, BRICK: 0x8a5745,
  WOOD: 0x6b4e33, STONE: 0x8a857a, WATER: 0x22343c, METAL: 0x8f949a, ROOF: 0x6a4b3a, HAY: 0xc9a94a, TYRE: 0x1f1f1f,
  SAND: 0xa8956a, DARK: 0x2c2f33, BURNT: 0x2f2b28, BURNT2: 0x3d3631, RUST: 0x6e4630, RUST2: 0x5a3a2a, GLASS: 0x34464f,
  TANK: 0xc9c6bd, STEEL: 0x6c7176, LAMP: 0xfff2c0, OLIVE: 0x4f5a3a, YELLOW: 0xc9a23a,
};

let _templates = null;

/** A box whose top face is scaled by (tx, tz) and moved by dz. */
function taperBox(w, h, d, x, y, z, color, tx, tz, dz = 0) {
  const g = box(w, h, d, 0, 0, 0, color), position = g.attributes.position;
  for (let i = 0; i < position.count; i++) {
    if (position.getY(i) > 0) {
      position.setX(i, position.getX(i) * tx);
      position.setZ(i, position.getZ(i) * tz + dz);
    }
  }
  return g.translate(x, y, z);
}

/** A pair of wheels (tyre and hub) either side at x, flattened along the unit box by `squash`. */
function wheelPair(x, z, r, w, hub, squash = 0.39) {
  return SIDES.flatMap((s) => [cyl(r, r, w, 10, s * x, r - 1, 0, C.TYRE, 0, 0, H).scale(1, 1, squash).translate(0, 0, z),
    cyl(r * 0.49, r * 0.54, 0.05, 8, s * (x + w / 2), r - 1, 0, hub, 0, 0, H).scale(1, 1, squash).translate(0, 0, z)]);
}

/** A car in a unit box: body, glasshouse, bumpers, lamps; burnt out and sagging as a wreck. */
function carParts(wreck) {
  const color = wreck ? C.RUST : TINT, trimC = wreck ? C.BURNT : C.STEEL;
  const parts = [taperBox(1.9, 0.78, 1.99, 0, -0.23, 0, color, 0.98, 0.97),
    taperBox(1.76, 0.65, 1.22, 0, 0.47, -0.09, wreck ? C.BURNT : C.GLASS, 0.84, 0.63, -0.07),
    box(1.52, 0.09, 0.81, 0, 0.82, -0.16, color, 0, 0, wreck ? 0.055 : 0), ...wheelPair(0.88, -0.62, 0.38, 0.24, trimC),
    ...wheelPair(0.88, 0.62, 0.38, 0.24, trimC), box(1.04, 0.19, 0.04, 0, -0.14, 0.986, C.DARK)];
  for (const s of SIDES) {
    parts.push(box(1.9, 0.13, 0.068, 0, -0.5, s * 0.977, trimC), box(0.08, 0.66, 0.06, s * 0.814, 0.48, -0.12, color, 0, 0, s * 0.19),
      box(0.19, 0.15, 0.09, s * 0.945, 0.31, 0.36, trimC), box(0.34, 0.18, 0.045, s * 0.72, -0.08, 0.984, wreck ? C.BURNT2 : C.LAMP),
      box(0.42, 0.19, 0.045, s * 0.68, -0.08, -0.984, wreck ? C.BURNT : 0xa02d22));
  }
  return parts;
}

/** A tractor, or a combine harvester with its cab forward and a header. */
function tractorParts(harvester) {
  const z = harvester ? 0.24 : -0.38;
  const parts = [box(1.42, 0.68, 1.68, 0, -0.24, -0.09, TINT), taperBox(1.28, 0.8, 0.69, 0, 0.51, z, C.GLASS, 0.93, 0.86),
    box(1.42, 0.1, 0.78, 0, 0.95, z, TINT), ...wheelPair(0.84, -0.58, harvester ? 0.36 : 0.63, 0.32, C.YELLOW, 0.61),
    ...wheelPair(0.84, 0.5, harvester ? 0.56 : 0.36, 0.29, C.YELLOW, 0.61), cyl(0.045, 0.055, 0.83, 6, 0.68, 0.5, -0.04, C.DARK)];
  for (const s of SIDES) for (const rx of SIDES) parts.push(box(0.074, 0.84, 0.046, s * 0.617, 0.5, z + rx * 0.322, TINT, -rx * 0.055));
  if (harvester) {
    parts.push(taperBox(1.36, 0.68, 0.73, 0, 0.43, -0.55, TINT, 1.14, 1.07), box(2, 0.16, 0.4, 0, -0.8, 0.81, C.YELLOW),
      cyl(0.155, 0.155, 1.97, 8, 0, -0.59, 0.91, C.STEEL, 0, 0, H));
    for (const s of SIDES) parts.push(box(0.084, 0.38, 0.38, s * 0.96, -0.62, 0.81, C.YELLOW));
  } else {
    parts.push(box(1.11, 0.32, 0.81, 0, 0.24, 0.389, TINT), box(0.79, 0.4, 0.04, 0, 0.12, 0.81, C.DARK));
    for (const s of SIDES) parts.push(box(0.16, 0.13, 0.06, s * 0.44, 0.26, 0.82, C.LAMP), box(0.47, 0.08, 0.85, s * 0.81, 0.32, -0.53, TINT));
  }
  return parts;
}

/** A cylinder without its end caps (their ends are always hidden). */
function openTube(rTop, rBot, h, seg, color) {
  const g = cyl(rTop, rBot, h, seg, 0, 0, 0, color);
  g.setIndex(new THREE.BufferAttribute(g.getIndex().array.slice(0, seg * 6), 1));
  return g;
}

/** A lumpy ball of leaves, darker below. */
function leafClump(color, seed) {
  const g = blob(1, 0, 0, 0, 0, color), { position, color: col } = g.attributes;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i), swell = 1 + 0.136 * Math.sin(x * 17 + y * 13 + z * 5 + seed),
      shade = 0.89 + 0.34 * y + 0.12 * Math.sin(7 * x + 11 * z + seed);
    position.setXYZ(i, x * swell, y * swell, z * swell);
    col.setXYZ(i, col.getX(i) * shade, col.getY(i) * shade, col.getZ(i) * shade);
  }
  return g;
}

/** A conifer: five skirts of branches with drooping, jagged rims. */
function pineParts() {
  const parts = [cyl(0.08, 0.31, 5.3, 6, 0, 2.54, 0, C.BARK)];
  for (let i = 0; i < 5; i++) {
    const cone = cyl(0, 1.74 - i * 0.253, 2.42 - i * 0.09, 12, 0, 2.8 + i * 0.74, 0, [0x203e34, 0x285139, 0x376242, 0x467448, 0x60874e][i], 0, i * 0.43);
    const position = cone.attributes.position;
    for (let j = 0; j < position.count; j++) {
      const x = position.getX(j), z = position.getZ(j);
      if (Math.hypot(x, z) < 0.1) continue;
      const frond = 0.91 + 0.18 * Math.cos(6 * (Math.atan2(x, z) - i * 0.43)) + 0.06 * Math.sin(x * 3 + z);
      position.setXYZ(j, x * frond, position.getY(j) - (frond - 0.92) * 1.56, z * frond);
    }
    parts.push(cone);
  }
  return parts;
}

/** An oak or a birch: four boughs with their clumps of leaves and a crown. */
function broadleafParts(birch) {
  const color = birch ? 0xd8cfb8 : 0x604630, parts = [openTube(0.09, birch ? 0.19 : 0.34, 5.1, 6, color).translate(0, 2.43, 0)],
    leaves = birch ? [0x55753a, 0x769443, 0x658e42, 0x89a94d] : [0x345631, 0x436731, 0x4f7936, 0x597933];
  for (let i = 0; i < 4; i++) {
    const ang = i * 2.4, cs = Math.cos(ang), sn = Math.sin(ang), reach = birch ? 0.68 : 1.33, y = birch ? 3.26 + i * 0.59 : 3.62 + i * 0.29,
      branch = openTube(0.065, birch ? 0.105 : 0.17, Math.hypot(reach, 1.38), 3, color);
    branch.rotateZ(-Math.atan2(reach, 1.38)).rotateY(-ang);
    parts.push(branch.translate(cs * reach / 2, y - 0.69, sn * reach / 2));
    parts.push(leafClump(leaves[i], i * 1.67).scale(birch ? 0.94 : 1.47, birch ? 1.29 : 1.17, birch ? 0.89 : 1.43).rotateY(ang).translate(cs * reach, y,
      sn * reach));
    const gem = new THREE.OctahedronGeometry(1);
    gem.deleteAttribute('uv');
    const c = new THREE.Color(leaves[i]).multiplyScalar(1.12), cols = new THREE.Float32BufferAttribute(new Float32Array(72), 3);
    for (let j = 0; j < cols.count; j++) cols.setXYZ(j, c.r, c.g, c.b);
    gem.setAttribute('color', cols);
    const r = birch ? 0.58 : 0.83;
    parts.push(gem.scale(r, r * 0.95, r).rotateY(ang + 0.5).translate(cs * (reach + r * 0.79) - sn * r * 0.55, y + 0.32, sn * (reach + r * 0.79) + cs * r * 0.55));
  }
  parts.push(leafClump(birch ? 0x94af54 : 0x688a42, 2.83).scale(birch ? 1.08 : 1.77, 1.48, birch ? 1 : 1.66).translate(0.06, birch ? 5.87 : 4.94, 0.03));
  return parts;
}

/** The species of tree `id`: a third oaks, a quarter birches, the rest pines. */
export function treeSpecies(id) {
  const h = hash(id + 83);
  return h < 0.32 ? 'oak' : h < 0.56 ? 'birch' : 'tree';
}

/** A shipping container: ribbed sides, corner frame, doors with their bars. */
function containerParts() {
  const parts = [box(1.91, 1.91, 1.98, 0, 0, 0, TINT)];
  for (const s of SIDES) {
    for (let j = -6; j <= 6; j++) parts.push(box(0.065, 1.88, 0.058, s * 0.961, 0, j * 0.145, TINT));
    for (const z of SIDES) {
      parts.push(box(0.095, 2, 0.075, s * 0.956, 0, z * 0.966, C.DARK), box(2, 0.088, 0.07, 0, s * 0.954, z * 0.974, C.STEEL),
        box(0.08, 0.084, 2, s * 0.96, z * 0.96, 0, C.STEEL));
    }
    parts.push(box(0.9, 1.79, 0.04, s * 0.463, 0, 1, TINT), box(0.04, 1.8, 0.035, s * 0.23, 0, 1.035, C.METAL),
      box(0.23, 0.05, 0.05, s * 0.34, -0.32, 1.04, C.DARK));
  }
  parts.push(box(0.24, 0.16, 0.02, 0.68, 0.49, 1.03, 0xe4deca));
  return parts;
}

/** A tower crane: lattice mast, cab and counterweight, a trussed jib with its hook block. */
function craneParts() {
  const parts = [box(5.6, 1, 5.6, 0, 17.4, 0, C.YELLOW), box(2.7, 2.3, 2.6, 0, 19, 0, C.GLASS), box(3, 0.22, 2.9, 0, 20.22, 0, C.YELLOW),
    box(3, 2.4, 4, 0, 18.6, -5, C.CONCRETE), box(0.088, 11.6, 0.088, 0, 12.2, 21, C.DARK), box(1.18, 0.72, 0.69, 0, 6.4, 21, C.DARK)];
  for (const s of SIDES) {
    for (const z of SIDES) parts.push(box(0.42, 17, 0.42, s * 2.2, 8.5, z * 2.2, C.YELLOW), box(0.18, 0.17, 30, s * 0.64, 18.78 + z * 0.68, 8, C.YELLOW));
    for (let j = 0; j < 4; j++) {
      const rx = (j % 2 ? 1 : -1) * 0.8, y = 2.125 + 4.25 * j;
      parts.push(box(0.21, 6.12, 0.21, s * 2.2, y, 0, C.YELLOW, rx), box(0.21, 6.12, 0.21, 0, y, s * 2.2, C.YELLOW, 0, 0, rx));
    }
    for (let j = 0; j < 15; j++) parts.push(box(0.12, 0.12, 2.42, s * 0.64, 18.78, -6 + 2 * j, C.YELLOW, j % 2 ? 0.597 : -0.597));
  }
  parts.push(box(1.45, 0.28, 0.42, 0, 18.13, 21, C.DARK));
  return parts;
}

/** Three courses of sandbags, staggered. */
function sandbagParts() {
  const parts = [];
  for (let i = 0; i < 3; i++) {
    const n = i === 1 ? 4 : 3;
    for (let j = 0; j < n; j++) {
      const bag = cyl(0.49, 0.49, 0.68, 8, 0, 0, 0, [C.SAND, 0xb5a17a, 0x988661][(i + j) % 3], 0, Math.PI / 8);
      bag.scale(2.16 / n, 1, 2.06 - i * 0.14);
      parts.push(bag.translate((j + 0.5) * 2 / n - 1, i * 0.66 - 0.66, 0.03 * Math.sin(j)));
    }
  }
  return parts;
}

/** A fuel tank, or a silo with its roof, with hoops and a ladder. */
function tankParts(silo) {
  const parts = [cyl(0.94, 0.94, 1.74, 14, 0, -0.13, 0, silo ? C.METAL : C.TANK)];
  for (const y of [-0.93, -0.4, 0.17, 0.71]) parts.push(cyl(0.975, 0.975, 0.048, 14, 0, y, 0, C.STEEL));
  if (silo) parts.push(cyl(0.13, 1, 0.24, 14, 0, 0.86, 0, C.ROOF));
  else parts.push(cyl(0.24, 0.24, 0.2, 8, 0.34, 0.84, 0, C.STEEL), box(0.15, 1.61, 0.14, 0.93, -0.13, 0, C.RUST));
  for (const x of [-0.15, 0.15]) parts.push(box(0.036, 1.9, 0.05, x, -0.05, 0.968, C.DARK));
  for (let i = 0; i < 9; i++) parts.push(box(0.33, 0.022, 0.05, 0, -0.85 + 0.2 * i, 0.968, C.STEEL));
  return parts;
}

/** Crown colours of the distant trees, by species (chunk-manager.js draws the farthest in them too). */
export const TREE_FAR = { tree: 0x365e40, oak: 0x4b7035, birch: 0x789644 };

/** Lazily built templates per prop type: [high detail, low detail | null]. */
export function propTemplates() {
  if (_templates) return _templates;
  const baked = (parts) => toTemplate(merge(parts));
  const lods = (near, far = null) => [baked(near), far ? baked(far) : null];
  const cube = (color) => [box(2, 2, 2, 0, 0, 0, color)];
  _templates = {
    tree: lods(pineParts(), [cyl(0.18, 0.29, 2, 3, 0, 1, 0, C.BARK), cyl(0, 1.84, 5.46, 6, 0, 4.1, 0, TREE_FAR.tree)]),
    oak: lods(broadleafParts(false), [cyl(0.14, 0.31, 3.4, 3, 0, 1.7, 0, C.BARK), blob(1, 0, 0, 0, 0, TREE_FAR.oak).scale(2.67, 2.04, 2.39).translate(0, 4.22, 0)]),
    birch: lods(broadleafParts(true), [cyl(0.08, 0.18, 3.4, 3, 0, 1.7, 0, 0xd8cfb8), blob(1, 0, 0, 0, 0, TREE_FAR.birch).scale(1.53, 2.81, 1.47).translate(0, 4.68, 0)]),
    rock: lods([blob(0.94, 0, -0.12, 0.18, 0, C.ROCK).scale(1, 0.88, 1), blob(0.55, 0, 0.52, 0.1, 0.27, 0x918e84), blob(0.36, 0, 0.36, 0, -0.55, 0x625f5a)]),
    bush: lods([blob(0.8, 0, 0, 0.54, 0, 0x365636), blob(0.63, 0, 0.55, 0.43, 0.31, C.LEAF_C), blob(0.56, 0, -0.54, 0.37, -0.24, C.LEAF_A),
      blob(0.46, 0, -0.18, 0.94, 0.24, 0x6b8343)]),
    log: lods([cyl(0.79, 1, 1.96, 8, 0, 0, 0, C.BARK, H), ...SIDES.map((s) => cyl(0.69, 0.69, 0.04, 8, 0, 0, s * 0.981, 0xbb905c, H)),
      cyl(0.16, 0.25, 0.65, 6, 0.5, 0.8, 0.25, C.BARK, 0, 0, -0.52)]),
    wall: lods([box(1.98, 1.95, 1.76, 0, -0.03, 0, C.CONCRETE), box(2, 0.11, 2, 0, 0.95, 0, 0xbdb9ac), box(2, 0.26, 1.95, 0, -0.86, 0, 0x76736e),
        ...[-0.97, 0, 0.97].map((x) => box(0.052, 1.79, 1.97, x, 0.04, 0, 0x9e9b91))],
      cube(C.CONCRETE)),
    debris: lods([blob(0.73, 0, -0.24, -0.46, 0, C.CONCRETE), box(1.19, 0.48, 0.76, 0.29, -0.64, 0.39, C.BRICK, 0.12, 0.38),
      box(0.47, 0.73, 1.21, 0.22, -0.32, -0.21, C.STONE, 0.6, 0.25, 0.1), box(1.85, 0.12, 0.12, 0, -0.12, 0, C.RUST, 0, 0.25, -0.45)]),
    bench: lods([...[-0.6, 0, 0.6].map((z) => box(2, 0.18, 0.53, 0, 0.71, z, C.WOOD)),
      ...SIDES.flatMap((s) => [box(0.1, 1.74, 0.16, s * 0.76, -0.14, -0.61, C.DARK), box(0.1, 1.74, 0.16, s * 0.76, -0.14, 0.61, C.DARK),
        box(0.11, 0.2, 1.71, s * 0.76, 0.55, 0, C.STEEL)])]),
    well: lods([cyl(0.95, 1, 1.46, 12, 0, -0.27, 0, C.STONE), cyl(0.87, 0.87, 0.04, 12, 0, 0.465, 0, C.WATER),
      ...Array.from({ length: 12 }, (_, i) => {
        const ry = i * Math.PI / 6;
        return box(0.463, 0.48, 0.32, 0.85 * Math.sin(ry), 0.69, 0.85 * Math.cos(ry), i % 2 ? 0xada596 : 0xbcb3a3, 0, ry);
      })]),
    silo: lods(tankParts(true), [cyl(0.92, 1, 2, 7, 0, 0, 0, C.METAL)]),
    fueltank: lods(tankParts(false), [cyl(1, 1, 1.8, 7, 0, -0.1, 0, C.TANK)]),
    haybale: lods([cyl(0.975, 0.975, 1.98, 12, 0, 0, 0, C.HAY, 0, 0, H),
      ...SIDES.flatMap((s) => [cyl(1, 1, 0.055, 12, s * 0.61, 0, 0, 0x856439, 0, 0, H), cyl(0.67, 0.67, 0.03, 12, s * 0.99, 0, 0, 0xb89244, 0, 0, H)])]),
    tractor: lods(tractorParts(false), [box(1.7, 1, 1.95, 0, -0.48, 0, TINT), box(1.31, 0.95, 0.83, 0, 0.46, -0.43, C.GLASS)]),
    harvester: lods(tractorParts(true), [box(1.8, 1.8, 1.85, 0, -0.1, 0, TINT)]),
    sandbag: lods(sandbagParts()),
    container: lods(containerParts(), cube(TINT)),
    car: lods(carParts(false)),
    carwreck: lods(carParts(true)),
    truckwreck: lods([box(1.76, 0.44, 1.97, 0, -0.36, 0, C.RUST2), box(1.83, 0.52, 0.61, 0, 0.08, 0.67, C.RUST), taperBox(1.78, 0.51, 0.59, 0, 0.59, 0.66, C.BURNT, 0.91, 0.82),
        box(1.77, 0.11, 0.56, 0, 0.87, 0.66, C.RUST2), ...SIDES.map((s) => box(0.12, 0.58, 1.32, s * 0.86, 0.11, -0.32, C.RUST, 0, 0, s * 0.12)),
        ...wheelPair(0.86, 0.65, 0.38, 0.26, C.RUST), ...wheelPair(0.86, -0.68, 0.38, 0.26, C.RUST), ...wheelPair(0.86, -0.31, 0.38, 0.26, C.RUST)],
      cube(C.RUST)),
    tankwreck: lods([taperBox(1.76, 0.76, 1.98, 0, -0.21, 0, C.BURNT2, 0.93, 0.8), taperBox(1.3, 0.57, 0.86, 0, 0.44, -0.11, C.BURNT, 0.72, 0.73),
        cyl(0.08, 0.1, 1.19, 7, 0.31, 0.34, 0.69, C.RUST2, 1.39, 0.42), cyl(0.29, 0.32, 0.1, 8, 0, 0.76, -0.16, C.RUST2),
        ...SIDES.flatMap((s) => [box(0.34, 0.63, 1.95, s * 0.82, -0.68, 0, C.DARK),
          ...[-0.72, -0.36, 0, 0.36, 0.72].map((z) => cyl(0.24, 0.24, 0.05, 7, s * 0.99, -0.69, z, C.RUST2, 0, 0, H))])],
      [box(2, 1.4, 2, 0, -0.3, 0, C.BURNT)]),
    samsite: lods([taperBox(2, 0.52, 2, 0, -0.74, 0, C.OLIVE, 0.88, 0.88), cyl(0.61, 0.68, 0.21, 10, 0, -0.38, 0, C.DARK),
        ...SIDES.flatMap((s) => [box(0.18, 0.81, 0.48, s * 0.31, 0.08, 0, C.STEEL),
          ...[0.11, 0.48].map((y) => cyl(0.18, 0.18, 1.86, 8, s * 0.49, y, 0.02, C.OLIVE, -1.03))])],
      [box(2, 1.4, 2, 0, -0.3, 0, C.OLIVE)]),
    radar: lods([cyl(0.16, 0.29, 7, 7, 0, 3.5, 0, C.STEEL), cyl(0.56, 0.76, 0.5, 8, 0, 0.25, 0, C.DARK), box(2.74, 1.62, 0.16, 0, 7.42, 0.2, C.DARK, -0.25),
      ...[-1, 0, 1].map((x) => box(0.81, 1.43, 0.09, x * 0.87, 7.45, 0.31, C.METAL, -0.25)), box(0.8, 0.55, 0.68, 0, 6.8, 0, C.STEEL)]),
    pole: lods([cyl(0.09, 0.16, 10, 7, 0, 5, 0, C.STEEL), cyl(0.22, 0.33, 0.83, 7, 0, 0.41, 0, C.DARK), box(1.5, 0.14, 0.2, 0, 9.56, 0, C.DARK),
      ...[-0.49, 0, 0.49].flatMap((x) => [box(0.45, 0.63, 0.38, x, 9.91, 0.12, C.DARK), box(0.36, 0.52, 0.05, x, 9.91, 0.32, C.LAMP)])]),
    crane: lods(craneParts(), [box(5, 17, 5, 0, 8.5, 0, C.YELLOW), box(1.3, 1.3, 30, 0, 18.4, 8, C.YELLOW)]),
    // Instanced destructibles (see ChunkManager): single high template.
    barrier: lods([box(2, 0.39, 2, 0, -0.81, 0, C.CONCRETE), taperBox(2, 0.66, 2, 0, -0.29, 0, 0xbab6ab, 1, 0.42), box(2, 0.96, 0.84, 0, 0.52, 0, 0xbab6ab),
      ...SIDES.flatMap((s) => SIDES.map((z) => box(0.19, 0.49, 0.023, s * 0.78, 0.62, z * 0.424, C.YELLOW)))]),
    crate: lods([box(1.91, 1.93, 1.91, 0, 0, 0, 0x966a3e),
      ...SIDES.flatMap((s) => [box(2, 0.17, 2, 0, s * 0.86, 0, 0x634833), box(0.14, 1.98, 1.98, s * 0.81, 0, 0, 0xbd925b),
        box(0.14, 2.04, 0.074, 0, 0, s * 0.963, 0xb68a54, 0, 0, 0.77)])]),
    fence: lods([...[-0.96, 0, 0.96].map((x) => taperBox(0.066, 2, 1.21, x, 0, 0, C.WOOD, 0.77, 0.77)),
      ...SIDES.map((s) => box(2, 0.19, 0.68, 0, 0.1 + s * 0.43, 0.8, 0x926c47)), box(1.95, 0.105, 0.54, 0, 0.09, -0.73, C.WOOD, 0, 0, 0.46)]),
    streetlight: lods([cyl(0.069, 0.119, 7.2, 7, 0, 3.6, 0, C.STEEL), cyl(0.16, 0.21, 0.86, 7, 0, 0.43, 0, C.DARK), box(0.09, 0.09, 1.47, 0, 7.1, 0.67, C.STEEL),
      box(0.055, 0.057, 1.18, 0, 6.79, 0.48, C.STEEL, -0.55), taperBox(0.41, 0.16, 0.67, 0, 7.01, 1.33, C.DARK, 0.77, 0.78),
      box(0.32, 0.045, 0.56, 0, 6.92, 1.33, C.LAMP)]),
  };
  return _templates;
}

const hash = (n) => {
  n = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  return ((n ^ (n >>> 15)) >>> 0) / 4294967296;
};

/** How light or dark a prop's paint or leaves are (and charred ones). */
export const propTint = (p) => (0.82 + hash(p.id * 3 + 1) * 0.36) * (p.scorched ? 0.3 : 1);

const _tint = new THREE.Color();
/** Hue-driven paint for containers, cars and machinery. */
export function tintOf(hue, out = _tint) {
  return out.setHSL(hue, 0.42 + hue * 0.2, 0.3 + (1 - hue) * 0.12, THREE.SRGBColorSpace);
}

/** Placement scale and lift of a prop's template. */
export function placement(p, out) {
  const mode = PROP_MODE[p.type] || 'box';
  if (mode === 'box') { out.sx = p.hx; out.sy = p.hy; out.sz = p.hz; out.oy = p.hy - (p.type === 'wall' ? 0.15 : 0.05); }
  else if (mode === 'scale') {
    if (p.type === 'rock') { out.sx = p.scale; out.sy = p.scale * (0.6 + hash(p.id) * 0.35); out.sz = p.scale * (0.8 + hash(p.id + 7) * 0.4); }
    else { out.sx = out.sz = p.scale; out.sy = p.scale * (0.9 + hash(p.id) * 0.3); }
    out.oy = 0;
  } else { out.sx = out.sy = out.sz = 1; out.oy = 0; }
  return out;
}

/** Static (non-destructible) props drawn in the batched chunk meshes. */
const lodSkip = (p, lod) => lod === 1 && p.type === 'wall' && p.hx < 2.5;
const _pl = { sx: 1, sy: 1, sz: 1, oy: 0 };

/** The template a prop is drawn from (trees by species). */
const templateKey = (p) => p.type === 'tree' ? treeSpecies(p.id) : p.type;

/**
 * Bakes every static prop of a chunk into one vertex-coloured mesh geometry
 * (one draw call per chunk and LOD). Templates are transformed straight into
 * preallocated typed arrays, so chunk streaming causes no per-prop allocation.
 * @param {import('./map-generator.js').Prop[]} props
 * @param {0|1} lod
 * @returns {THREE.BufferGeometry|null}
 */
export function buildPropGeometry(props, lod) {
  const T = propTemplates();
  let total = 0;
  for (const p of props) {
    const t = T[templateKey(p)]?.[lod];
    if (t && !lodSkip(p, lod) && !p.felled) total += t.count;
  }
  if (total === 0) return null;
  const pos = new Float32Array(total * 3), nrm = new Float32Array(total * 3), col = new Float32Array(total * 3);
  let o = 0;
  for (const p of props) {
    const t = T[templateKey(p)]?.[lod];
    // Milestone 5: felled trees are drawn as logs (voxel-destruction.ts), scorched ones charred.
    if (!t || lodSkip(p, lod) || p.felled) continue;
    const { sx, sy, sz, oy } = placement(p, _pl);
    const c = Math.cos(p.rot), s = Math.sin(p.rot);
    const tint = propTint(p);
    const paint = p.hue !== undefined ? tintOf(p.hue) : null;
    for (let i = 0; i < t.count; i++, o += 3) {
      const i3 = i * 3;
      const x = t.pos[i3] * sx, y = t.pos[i3 + 1] * sy, z = t.pos[i3 + 2] * sz;
      pos[o] = p.x + x * c + z * s; pos[o + 1] = p.y + oy + y; pos[o + 2] = p.z - x * s + z * c;
      // Non-uniform stretch: correct the normal by the inverse scale.
      let nx = t.nrm[i3] / sx, ny = t.nrm[i3 + 1] / sy, nz = t.nrm[i3 + 2] / sz;
      const inv = 1 / (Math.hypot(nx, ny, nz) || 1);
      nx *= inv; ny *= inv; nz *= inv;
      nrm[o] = nx * c + nz * s; nrm[o + 1] = ny; nrm[o + 2] = -nx * s + nz * c;
      const white = t.col[i3] > 0.99 && t.col[i3 + 1] > 0.99 && t.col[i3 + 2] > 0.99;
      if (white && paint) { col[o] = paint.r * tint; col[o + 1] = paint.g * tint; col[o + 2] = paint.b * tint; }
      else { col[o] = t.col[i3] * tint; col[o + 1] = t.col[i3 + 1] * tint; col[o + 2] = t.col[i3 + 2] * tint; }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Template geometry for an instanced destructible type (barrier, crate,
 * fence, streetlight), ready for an InstancedMesh.
 * @param {string} type
 */
export function destructibleGeometry(type) {
  const t = propTemplates()[type][0];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(t.pos.slice(), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(t.nrm.slice(), 3));
  geo.setAttribute('color', new THREE.BufferAttribute(t.col.slice(), 3));
  geo.computeBoundingSphere();
  return geo;
}
