// STUB. Owner: terrain. Contract: create(ctx)-> {update(dt), heightAt(x,z)->m (<=0 = sea), normalAt(x,z,out), bake():Promise}. Draws land AND ocean (sea level y=0, infinite to horizon).
import * as THREE from 'three';
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
import { ATMO_GLSL } from './atmosphere.js';
export const WORLD_SIZE = 96000; // heightfield covers [-48000,48000]^2, sea beyond
export function create(ctx) {
  const h = (x, z) => { const d = Math.hypot(x, z + 12000) / 30000; return (Math.sin(x * .0004) * Math.cos(z * .0005) * 600 + Math.sin(x * .0013 + z * .0009) * 250 + 700) * Math.max(0, 1 - d * d) - 60; };
  const g = new THREE.PlaneGeometry(400000, 400000, 600, 600).rotateX(-Math.PI / 2), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { let x = p.getX(i), z = p.getZ(i); const k = 200000; x = Math.sign(x) * Math.pow(Math.abs(x) / k, 2.2) * k; z = Math.sign(z) * Math.pow(Math.abs(z) / k, 2.2) * k; p.setXYZ(i, x, Math.max(0, h(x, z)), z); }
  g.computeVertexNormals();
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...ctx.U }, vertexShader: `out vec3 vW;out vec3 vN;void main(){vW=position;vN=normal;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader: PRECISION + 'in vec3 vW;in vec3 vN;' + OUT + COMMON + ATMO_GLSL + `void main(){vec3 n=normalize(vN);bool sea=vW.y<.5;vec3 a=sea?vec3(.01,.03,.05):mix(vec3(.06,.09,.03),vec3(.8),smoothstep(700.,1100.,vW.y+fbm(vW.xz*.004,5)*300.));a*=.7+.6*fbm(vW.xz*.02,4);
    vec3 c=a*(atmoKeyLight(vW)*max(dot(n,uKeyDir),0.)/PI*cloudShadow(vW)+atmoAmbient(n));vec3 r=vW-cameraPosition;oColor=vec4(atmoApply(c,vW),1.);oData=vec4(heatApply(sea?.36:.5+.12*dot(n,uKeyDir)*(1.-uNight)-smoothstep(700.,1100.,vW.y)*.15,r),length(r)*.001,0.,1.);}` });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; ctx.worldScene.add(mesh);
  return { update() {}, heightAt: (x, z) => h(x, z), normalAt: (x, z, o) => o.set(0, 1, 0), async bake() {} };
}
