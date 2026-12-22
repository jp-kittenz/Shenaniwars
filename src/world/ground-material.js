import * as THREE from 'three';
import { noise2 } from '../core/math.js';

/**
 * The near terrain's material: the vertex colours with a fine grain over them, so ground close to the eye is not flat
 * colour. The grain is stronger on grass, repeats every 8 m, is mixed with a second, turned and larger copy of itself
 * so the repeat does not show, and fades out by 58 m.
 */

const SIZE = 256;

/** The grain: speckle in red, blades and tufts in green, dry straw in blue. */
function grainTexture(aniso) {
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const o = (x + y * SIZE) * 4, cell = (w, h, seed) => noise2(Math.floor(x / w), Math.floor(y / h), seed);
      const speck = cell(1, 1, 17), tuft = cell(4, 8, 31), blade = cell(1, 4, 43);
      data[o] = 128 + 78 * speck + 36 * cell(2, 2, 52);
      data[o + 1] = 128 + 55 * tuft + 65 * blade;
      data[o + 2] = Math.max(0, blade + tuft - 0.7) * 190;
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, SIZE, SIZE);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.generateMipmaps = true;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.anisotropy = aniso;                        // (the ground is seen at a slant: without it the grain blurs a few metres off)
  tex.needsUpdate = true;
  return tex;
}

export function groundMaterial(render) {
  const mat = render.setupMaterial(new THREE.MeshLambertMaterial({ vertexColors: true })), base = mat.onBeforeCompile, 
    grain = grainTexture(Math.min(4, render.renderer ? render.renderer.capabilities.getMaxAnisotropy() : 1));
  mat.onBeforeCompile = (shader, gl) => {
    base.call(mat, shader, gl);
    shader.uniforms.uGround = { value: grain };
    shader.vertexShader = 'varying vec2 vGround;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vGround = position.xz / 8.0;');
    shader.fragmentShader = 'uniform sampler2D uGround; varying vec2 vGround;\n' +
      shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
        vec3 patchData = texture2D(uGround, vGround).rgb;
        vec3 grain = texture2D(uGround, mat2(0.83, 0.56, -0.56, 0.83) * vGround * 0.29).rgb;
        float grass = smoothstep(0.005, 0.04, diffuseColor.g - diffuseColor.r);
        float nearK = 1.0 - smoothstep(12.0, 58.0, length(vViewPosition));
        diffuseColor.rgb *= 1.0 + (grain.g - 0.5) * vec3(0.44, 0.32, 0.19) * grass * nearK;
        diffuseColor.rgb *= 1.0 + nearK * (0.43 * (patchData.r - 0.5) + grass *
          (0.66 * (patchData.g - 0.5) + patchData.b * vec3(0.52, 0.19, 0.04)));
      `);
  };
  mat.addEventListener('dispose', () => grain.dispose());
  return mat;
}
