import * as THREE from 'three';

/**
 * Shadow materials by kind of mesh. Three draws every shadow with one depth material; plain, instanced and batched
 * meshes need different shaders, and each change from one kind to the next made it work out the material's shader anew
 * (a list of a hundred settings and a long key text), several times in every shadow map. With a material per kind the
 * shader found once stays. So with plain models seen from both sides (tents): their shadow's shader is another one, and
 * was built only when the first of them came near.
 */
const batched = new THREE.MeshDepthMaterial(), batchedTinted = new THREE.MeshDepthMaterial(), instanced = new THREE.MeshDepthMaterial(), tinted = new THREE.MeshDepthMaterial(), sheet = new THREE.MeshDepthMaterial();

/**
 * Gives an instanced, batched or two-sided mesh the shadow material of its kind.
 * @param {any} o @param {boolean} [colours]  a batch whose instances have colours (they come with the first instance, later than this)
 */
export function ownShadowMaterial(o, colours = false) {
  if (o.customDepthMaterial) return;
  if (o.isBatchedMesh) o.customDepthMaterial = colours || o._colorsTexture ? batchedTinted : batched;
  else if (o.isInstancedMesh) o.customDepthMaterial = o.instanceColor ? tinted : instanced;
  else if (o.isMesh && o.material && o.material.side === THREE.DoubleSide) o.customDepthMaterial = sheet;
}
