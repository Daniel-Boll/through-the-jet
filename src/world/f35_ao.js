// Ambient occlusion for the skin atlas, baked on the GPU from 96 directional depth maps of the airframe. Owner: aircraft.
import * as THREE from 'three';
import { fsMaterial, runPass } from '../core/fsq.js';
import { PRECISION } from '../core/glsl.js';
export function bakeAO(ctx, geos, size = 1024, dirs = 96) {
  const r = ctx.renderer, F = r.extensions.has('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType, near = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false };
  const gb = new THREE.WebGLRenderTarget(size, size, { count: 2, type: F, format: THREE.RGBAFormat, depthBuffer: false, ...near }), acc = new THREE.WebGLRenderTarget(size, size, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, ...near });
  const D = 1024, dep = new THREE.WebGLRenderTarget(D, D, { type: THREE.UnsignedByteType, depthBuffer: true, ...near }); dep.depthTexture = new THREE.DepthTexture(D, D, THREE.UnsignedIntType); dep.depthTexture.minFilter = dep.depthTexture.magFilter = THREE.NearestFilter;
  const scene = new THREE.Scene(), cam = new THREE.OrthographicCamera(-9, 9, 9, -9, 1, 41), ctr = new THREE.Vector3(0, -.8, 4.6);
  const atlas = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, depthTest: false, depthWrite: false, blending: THREE.NoBlending, vertexShader: 'out vec3 p;out vec3 n;void main(){p=position;n=normal;gl_Position=vec4(uv*2.-1.,0.,1.);}', fragmentShader: PRECISION + 'in vec3 p;in vec3 n;layout(location=0) out vec4 a;layout(location=1) out vec4 b;void main(){a=vec4(p,1.);b=vec4(normalize(n),1.);}' });
  const plain = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, vertexShader: 'void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}', fragmentShader: PRECISION + 'layout(location=0) out vec4 o;void main(){o=vec4(1.);}' });
  const meshes = geos.map(({ g, p }) => { const m = new THREE.Mesh(g); if (p) m.position.copy(p); m.frustumCulled = false; scene.add(m); return m; });
  // the atlas pass needs body positions: moving parts are offset through a uniform-free trick, the mesh matrix
  atlas.vertexShader = 'out vec3 p;out vec3 n;void main(){p=(modelMatrix*vec4(position,1.)).xyz;n=normal;gl_Position=vec4(uv*2.-1.,0.,1.);}';
  const pr = r.getRenderTarget(), ac = r.autoClear, sh = r.shadowMap.enabled; r.autoClear = false; r.shadowMap.enabled = false;
  const draw = (m, t) => { meshes.forEach(o => o.material = m); r.setRenderTarget(t); r.clear(); r.render(scene, cam); };
  draw(atlas, gb); r.setRenderTarget(acc); r.clear();
  const vp = new THREE.Matrix4(), u = { tP: { value: gb.textures[0] }, tN: { value: gb.textures[1] }, tD: { value: dep.depthTexture }, uVP: { value: vp }, uD: { value: new THREE.Vector3() } };
  const am = fsMaterial(`layout(location=0) out vec4 o;uniform sampler2D tP,tN;uniform highp sampler2D tD;uniform mat4 uVP;uniform vec3 uD;void main(){vec4 p=texture(tP,vUv);if(p.a<.5)discard;vec3 n=texture(tN,vUv).xyz;float w=dot(n,uD);if(w<=.02)discard;vec4 c=uVP*vec4(p.xyz+n*.022+uD*.02,1.);vec3 q=c.xyz*.5+.5;float s=0.;vec2 e=vec2(1./1024.);for(int i=0;i<4;i++){vec2 k=(vec2(i&1,i>>1)-.5)*1.2;s+=step(q.z-.0006,texture(tD,q.xy+k*e).r);}o=vec4(s*.25*w,w,0.,0.);}`, u, { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, transparent: true });
  for (let i = 0; i < dirs; i++) { const y = 1 - 2 * (i + .5) / dirs, a = i * 2.399963, s = Math.sqrt(1 - y * y); u.uD.value.set(Math.cos(a) * s, y, Math.sin(a) * s); cam.position.copy(ctr).addScaledVector(u.uD.value, 20); cam.up.set(Math.abs(y) > .9 ? 1 : 0, Math.abs(y) > .9 ? 0 : 1, 0); cam.lookAt(ctr); cam.updateMatrixWorld(); draw(plain, dep); vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); runPass(r, am, acc); }
  // resolve + dilate into the gutters
  const mk = () => new THREE.WebGLRenderTarget(size, size, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, anisotropy: 4 }), A = mk(), B = mk();
  const rm = fsMaterial('layout(location=0) out vec4 o;uniform sampler2D tA;void main(){vec4 a=texture(tA,vUv);float k=a.g>0.?a.r/a.g:0.;o=vec4(vec3(clamp(pow(k,.9)*1.04,0.,1.)),a.g>0.?1.:0.);}', { tA: { value: acc.texture } });
  const dm = fsMaterial('layout(location=0) out vec4 o;uniform sampler2D tA;void main(){ivec2 c=ivec2(gl_FragCoord.xy),z=textureSize(tA,0)-1;vec4 s=vec4(0.);float w=0.;vec4 m=texelFetch(tA,c,0);for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){vec4 v=texelFetch(tA,clamp(c+ivec2(x,y),ivec2(0),z),0);float k=v.a*(m.a>.5?exp(-float(x*x+y*y)*.45)*(abs(v.r-m.r)<.25?1.:.1):1.);s+=v*k;w+=k;}o=w>0.?vec4(s.rgb/w,1.):vec4(1.,1.,1.,0.);}', { tA: { value: null } });
  runPass(r, rm, A); for (let i = 0; i < 6; i++) { dm.uniforms.tA.value = (i & 1 ? B : A).texture; runPass(r, dm, i & 1 ? A : B); }
  r.setRenderTarget(pr); r.autoClear = ac; r.shadowMap.enabled = sh; [gb, acc, dep, B].forEach(t => t.dispose()); dep.depthTexture.dispose(); [atlas, plain, am, rm, dm].forEach(m => m.dispose());
  return A.texture;
}
