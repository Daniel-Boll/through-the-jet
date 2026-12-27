import * as THREE from 'three';
import { FSQ_VERT, PRECISION } from './glsl.js';
const geo = new THREE.BufferGeometry();
geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const mesh = new THREE.Mesh(geo); mesh.frustumCulled = false;
const scene = new THREE.Scene(); scene.add(mesh); scene.matrixAutoUpdate = false;
// Fragment shaders must declare their own outs, e.g. `layout(location=0) out vec4 o;`. vUv is provided.
export function fsMaterial(fragmentShader, uniforms, opts = {}) {
  return new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: FSQ_VERT, fragmentShader: PRECISION + 'in vec2 vUv;' + fragmentShader, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending, ...opts });
}
export function runPass(renderer, material, target, layer = 0) {
  const prev = renderer.getRenderTarget(), ac = renderer.autoClear;
  mesh.material = material; renderer.autoClear = false;
  renderer.setRenderTarget(target, layer); renderer.render(scene, cam);
  renderer.setRenderTarget(prev); renderer.autoClear = ac;
}
export function makeRT(w, h, o = {}) {
  return new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false, ...o });
}
