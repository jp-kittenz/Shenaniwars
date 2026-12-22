import * as THREE from 'three';

/**
 * Lit materials of the ships: work lamps shining on the deck, the red night light below, and the bridge windows.
 */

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
  const lamps = ship.L.lights.filter((light) => light.kind === 'work').map((l) => new THREE.Vector3(l.x, l.y, l.z));
  if (lamps.length === 4) {
    patchLit(hull, watch, 'DECK_LAMPS', 'uniform vec3 uWork[4]; uniform float uFalloff;', `
    if (uWatch.x + uWatch.y > 0.001) {
      float pool = 0.0;
      for (int i = 0; i < 4; ++i) {
        vec3 d = vShip - uWork[i];
        d.y *= 2.4;
        float f = max(0.0, 1.0 - dot(d,d) * uFalloff);
        pool += f*f * (1.0 - smoothstep(0.0, 2.0, d.y));
      }
      // Cool sea bounce and a restrained warm pool under each luminaire.
      vec3 n = transformDirectionByInverseViewMatrix(normal, viewMatrix);
      float facing = max(0.0,n.y);
      vec3 bounce = vec3(.038,.058,.092) * (.7 + .5*facing);
      vec3 work = vec3(.74,.50,.26)*uWatch.x + vec3(1.0,.035,.01)*uWatch.y;
      outgoingLight += diffuseColor.rgb * (bounce * uWatch.x + work * pool * (.18 + .82*facing));
    }`, { uWork: { value: lamps }, uFalloff: { value: 1 / Math.min(12, ship.def.B * 0.58) ** 2 } });
  }
  const sky = render.sky?.material.uniforms;
  const glass = patchLit(new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, opacity: 0.64, depthWrite: false }), watch, 'BRIDGE_GLASS',
    'uniform vec3 uSkyTop, uSkyEdge;', `
    vec3 eye = normalize(vViewPosition);
    float grazing = pow(1.0 - clamp(abs(dot(eye, normal)),0.,1.), 3.0);
    vec3 reflected = inverseTransformDirection(reflect(-eye, normal), viewMatrix);
    outgoingLight += mix(uSkyEdge, uSkyTop, clamp(reflected.y, 0., 1.)) * (.16 + .64*grazing);
    float shade = .78 + .22*cos(vShip.z * 1.7 + vShip.x * 1.3);
    outgoingLight += shade * (vec3(1.85,1.02,.38)*uWatch.x + vec3(2.8,.055,.012)*uWatch.y);
  `, { uSkyTop: sky?.zenith ?? { value: new THREE.Color(0x6288b2) }, uSkyEdge: sky?.horizon ?? { value: new THREE.Color(0xbacdd4) } });
  return {
    hull,
    inside,
    glass,
    update(light, alarm, clear) {
      watch.value.set(light, alarm);
      glass.opacity = clear ? 0.16 : 0.64;
      inside.emissive.setRGB(0.085 * light + 0.24 * alarm, 0.068 * light, 0.045 * light);
    }
  };
}
