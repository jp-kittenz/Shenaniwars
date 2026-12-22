import * as THREE from 'three';

/**
 * Lit materials of the ships: work lamps shining on the deck, the red night light below, and the bridge windows.
 */

/** Deck lamps: a cool bounce off the sea and a warm pool under each lamp. `watch`: working light and alarm. */
const deckLight = (watch, work, falloff) => `
    if (${watch}.x + ${watch}.y > 0.001) {
      float pool = 0.0;
      for (int i = 0; i < 4; ++i) {
        vec3 d = vShip - ${work};
        d.y *= 2.4;
        float f = max(0.0, 1.0 - dot(d,d) * ${falloff});
        pool += f*f * (1.0 - smoothstep(0.0, 2.0, d.y));
      }
      // Cool sea bounce and a restrained warm pool under each luminaire.
      vec3 n = transformDirectionByInverseViewMatrix(normal, viewMatrix);
      float facing = max(0.0,n.y);
      vec3 bounce = vec3(.038,.058,.092) * (.7 + .5*facing);
      vec3 work = vec3(.74,.50,.26)*${watch}.x + vec3(1.0,.035,.01)*${watch}.y;
      outgoingLight += diffuseColor.rgb * (bounce * ${watch}.x + work * pool * (.18 + .82*facing));
    }`;
const falloffOf = (ship) => 1 / Math.min(12, ship.def.B * 0.58) ** 2;
const lampsOf = (ship) => ship.L.lights.filter((light) => light.kind === 'work').map((l) => new THREE.Vector3(l.x, l.y, l.z));
const windows = (watch) => `
    vec3 eye = normalize(vViewPosition);
    float grazing = pow(1.0 - clamp(abs(dot(eye, normal)),0.,1.), 3.0);
    vec3 reflected = inverseTransformDirection(reflect(-eye, normal), viewMatrix);
    outgoingLight += mix(uSkyEdge, uSkyTop, clamp(reflected.y, 0., 1.)) * (.16 + .64*grazing);
    float shade = .78 + .22*cos(vShip.z * 1.7 + vShip.x * 1.3);
    outgoingLight += shade * (vec3(1.85,1.02,.38)*${watch}.x + vec3(2.8,.055,.012)*${watch}.y);
  `;
const skyOf = (render) => { const sky = render.sky?.material.uniforms; return { uSkyTop: sky?.zenith ?? { value: new THREE.Color(0x6288b2) }, uSkyEdge: sky?.horizon ?? { value: new THREE.Color(0xbacdd4) } }; };

function patchLit(mat, watch, define, decl, code, extra) {
  const onBeforeCompile = mat.onBeforeCompile;
  mat.defines = { ...mat.defines, [define]: 1 };
  mat.onBeforeCompile = (shader, renderer) => {
    onBeforeCompile.call(mat, shader, renderer);
    Object.assign(shader.uniforms, extra);
    shader.uniforms.uWatch = watch;
    shader.vertexShader = 'varying vec3 vShip;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvShip = position;');
    shader.fragmentShader = 'varying vec3 vShip; uniform vec2 uWatch;\n' + decl + '\n' +
      shader.fragmentShader.replace('#include <opaque_fragment>', code + '\n#include <opaque_fragment>');
  };
  return mat;
}

/**
 * Materials of one ship: deck floodlights on the hull (DECK_LAMPS), red night lighting inside, and bridge glass
 * (BRIDGE_GLASS) that is dark by day and clear at night.
 */
export function shipLighting(ship, render, stylize) {
  const watch = { value: new THREE.Vector2() }, inside = stylize(new THREE.MeshLambertMaterial({ vertexColors: true })),
    hull = stylize(new THREE.MeshLambertMaterial({ vertexColors: true }));
  const lamps = lampsOf(ship);
  if (lamps.length === 4) {
    patchLit(hull, watch, 'DECK_LAMPS', 'uniform vec3 uWork[4]; uniform float uFalloff;', deckLight('uWatch', 'uWork[i]', 'uFalloff'),
      { uWork: { value: lamps }, uFalloff: { value: falloffOf(ship) } });
  }
  const glass = patchLit(new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.64, depthWrite: false }), watch, 'BRIDGE_GLASS',
    'uniform vec3 uSkyTop, uSkyEdge;', windows('uWatch'), skyOf(render));
  return {
    hull,
    inside,
    glass,
    /** What the fleet's shared materials read (fleet-batch.js). */
    now: { light: 0, alarm: 0, opacity: 0.64 },
    update(light, alarm, clear) {
      this.now.light = light; this.now.alarm = alarm; this.now.opacity = clear ? 0.16 : 0.64;
      watch.value.set(light, alarm);
      glass.opacity = clear ? 0.16 : 0.64;
      inside.emissive.setRGB(0.085 * light + 0.24 * alarm, 0.068 * light, 0.045 * light);
    }
  };
}

/** Texels of a ship's row in the fleet's table: her four work lamps (the first with their falloff), then what is lit. */
export const FLEET_ROW = 5;

/** A ship's row: lamps (all of them, or none: a craft without the four has no deck lighting). @param {Float32Array} a @param {number} o */
export function lampRow(ship, a, o) {
  const lamps = lampsOf(ship);
  if (lamps.length !== 4) return;
  lamps.forEach((l, i) => l.toArray(a, o + i * 4));
  a[o + 3] = falloffOf(ship); a[o + 19] = 1;
}

/**
 * The same hull and glass for all ships at once (fleet-batch.js): what the materials above keep in uniforms, a ship's
 * lamps and her lighting, comes from a table (`rows`: instance → ship, -1 for a part that has no lamps; `data`: a row per ship).
 */
export function fleetLighting(render, stylize, rows, data) {
  const patch = (mat, define, decl, code, extra, lit = '') => {
    const base = mat.onBeforeCompile;
    mat.defines = { ...mat.defines, [define]: 1 };
    mat.onBeforeCompile = (shader, renderer) => {
      base.call(mat, shader, renderer);
      Object.assign(shader.uniforms, extra, { uShipRow: { value: rows }, uShipData: { value: data } });
      shader.vertexShader = 'uniform highp sampler2D uShipRow, uShipData; varying vec3 vShip; flat varying int vRow; flat varying vec4 vWatch;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
        vShip = position;
        vRow = int(texelFetch(uShipRow, ivec2(int(getIndirectIndex(gl_DrawID)), 0), 0).r);
        vWatch = vRow < 0 ? vec4(0.) : texelFetch(uShipData, ivec2(4, vRow), 0);`);
      shader.fragmentShader = 'uniform highp sampler2D uShipData; varying vec3 vShip; flat varying int vRow; flat varying vec4 vWatch;\n' + decl + '\n'
        + shader.fragmentShader.replace('#include <opaque_fragment>', code + '\n#include <opaque_fragment>')
          .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>\n${lit}`);
    };
    return mat;
  };
  const lambert = (o) => new THREE.MeshLambertMaterial({ vertexColors: true, ...o });
  return {
    hull: patch(stylize(lambert({})), 'FLEET_HULL', '', `if (vWatch.w > 0.5) {${deckLight('vWatch', 'texelFetch(uShipData, ivec2(i, vRow), 0).xyz', 'texelFetch(uShipData, ivec2(0, vRow), 0).w')}
    }`, {}, '#define receiveShadow (vRow >= 0)'),   // (only the hulls receive shadows, as when each part was a mesh of its own: not guns, boats, brows or lines)
    glass: patch(lambert({ transparent: true, opacity: 0.64, depthWrite: false }), 'FLEET_GLASS', 'uniform vec3 uSkyTop, uSkyEdge;', `diffuseColor.a = vWatch.z;${windows('vWatch')}`, skyOf(render)),
  };
}
