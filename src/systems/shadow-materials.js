import * as THREE from 'three';

/**
 * Shadow materials by kind of mesh. Three draws every shadow with one depth material; plain, instanced and batched
 * meshes need different shaders, and each change from one kind to the next made it work out the material's shader anew
 * (a list of a hundred settings and a long key text), several times in every shadow map. With a material per kind the
 * shader found once stays.
 */
const batched = new THREE.MeshDepthMaterial(), instanced = new THREE.MeshDepthMaterial(), tinted = new THREE.MeshDepthMaterial();

/** Gives an instanced or batched mesh the shadow material of its kind. @param {any} o */
export function ownShadowMaterial(o) {
  if (o.customDepthMaterial) return;
  if (o.isBatchedMesh) o.customDepthMaterial = batched;
  else if (o.isInstancedMesh) o.customDepthMaterial = o.instanceColor ? tinted : instanced;
}
