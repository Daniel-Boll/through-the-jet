// ent_build: tiny mesh builder + material + point lights + self-shadow map shared by the ships, vehicles and drones.
import * as THREE from 'three';
import { worldMat } from '../core/materials.js';
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
import { ATMO_GLSL } from './atmosphere.js';
import { FX_BLEND } from './fx_core.js';

export const lerp = (a, b, t) => a + (b - a) * t, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), sstep = (a, b, x) => { x = clamp((x - a) / (b - a), 0, 1); return x * x * (3 - 2 * x); };
export const hex = h => { const c = new THREE.Color(h); return [c.r, c.g, c.b]; };
export function rng(s) { return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

export class Build { // vertex: position, normal, color (linear), aM = (heat, night emission, roughness)
  constructor() { this.p = []; this.n = []; this.c = []; this.m = []; this.st = []; this.M = null; this.col = [.5, .5, .5]; this.mat = [.6, 0, .7]; }
  set(col, heat = .6, emis = 0, rough = .7) { this.col = col; this.mat = [heat, emis, rough]; return this; }
  push(m) { this.st.push(this.M); this.M = this.M ? this.M.clone().multiply(m) : m; return this; } pop() { this.M = this.st.pop(); return this; }
  at(x, y, z, ry = 0, rx = 0, rz = 0) { return this.push(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1))); }
  v(p, n) { if (this.M) { p = new THREE.Vector3(...p).applyMatrix4(this.M).toArray(); n = new THREE.Vector3(...n).transformDirection(this.M).toArray(); } this.p.push(...p); this.n.push(...n); this.c.push(...this.col); this.m.push(...this.mat); }
  tri(a, b, c) { const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]], l = Math.hypot(...n); if (l < 1e-9) return this; n[0] /= l; n[1] /= l; n[2] /= l; this.v(a, n); this.v(b, n); this.v(c, n); return this; }
  quad(a, b, c, d) { return this.tri(a, b, c).tri(a, c, d); }
  // frustum box: bottom w x d at y0, top scaled by tx,tz and shifted by (sx,sz)
  box(x, y0, z, w, h, d, tx = 1, tz = 1, sx = 0, sz = 0) { const a = w / 2, b = d / 2, B = [[-a, -b], [a, -b], [a, b], [-a, b]].map(q => [x + q[0], y0, z + q[1]]), T = [[-a, -b], [a, -b], [a, b], [-a, b]].map(q => [x + q[0] * tx + sx, y0 + h, z + q[1] * tz + sz]); for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; this.quad(B[j], B[i], T[i], T[j]); } this.quad(T[3], T[2], T[1], T[0]); return this.quad(B[0], B[1], B[2], B[3]); }
  cyl(x, y0, z, r0, r1, h, n = 10, cap = true) { for (let i = 0; i < n; i++) { const a = i / n * 6.28319, b = (i + 1) / n * 6.28319, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), A = [x + ca * r0, y0, z + sa * r0], B = [x + cb * r0, y0, z + sb * r0], C = [x + cb * r1, y0 + h, z + sb * r1], D = [x + ca * r1, y0 + h, z + sa * r1]; this.v(A, [ca, 0, sa]); this.v(C, [cb, 0, sb]); this.v(B, [cb, 0, sb]); this.v(A, [ca, 0, sa]); this.v(D, [ca, 0, sa]); this.v(C, [cb, 0, sb]); if (cap) this.tri([x, y0 + h, z], C, D); } return this; }
  rod(a, b, r, n = 5) { const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()); this.push(new THREE.Matrix4().compose(A, q, new THREE.Vector3(1, 1, 1))); this.cyl(0, 0, 0, r, r, d.length(), n, true); return this.pop(); }
  sphere(x, y, z, r, n = 10, y0 = -1) { const m = n >> 1; for (let j = 0; j < m; j++) for (let i = 0; i < n; i++) { const P = (i, j) => { const t = lerp(Math.asin(y0), Math.PI / 2, j / m), a = i / n * 6.28319; return [Math.cos(t) * Math.cos(a), Math.sin(t), Math.cos(t) * Math.sin(a)]; }, W = q => [x + q[0] * r, y + q[1] * r, z + q[2] * r], a = P(i, j), b = P(i + 1, j), c = P(i + 1, j + 1), d = P(i, j + 1); for (const q of [a, c, b, a, d, c]) this.v(W(q), q); } return this; }
  // rings: array of closed or open point loops (equal length). smooth normals from the surface when smooth
  loft(rings, closed = true, smooth = true) { const R = rings.length, N = rings[0].length, V = (a) => new THREE.Vector3(...a), nm = []; const id = i => closed ? (i + N) % N : clamp(i, 0, N - 1); for (let r = 0; r < R; r++) for (let i = 0; i < N; i++) { const a = V(rings[r][id(i + 1)]).sub(V(rings[r][id(i - 1)])), b = V(rings[Math.min(R - 1, r + 1)][i]).sub(V(rings[Math.max(0, r - 1)][i])), n = a.cross(b); nm.push(n.lengthSq() > 1e-12 ? n.normalize().toArray() : [0, 1, 0]); }
    for (let r = 0; r < R - 1; r++) for (let i = 0; i < (closed ? N : N - 1); i++) { const j = id(i + 1), A = rings[r][i], B = rings[r][j], C = rings[r + 1][j], D = rings[r + 1][i]; if (!smooth) { this.quad(A, B, C, D); continue; } const n = [nm[r * N + i], nm[r * N + j], nm[(r + 1) * N + j], nm[(r + 1) * N + i]]; for (const [p, k] of [[A, 0], [B, 1], [C, 2], [A, 0], [C, 2], [D, 3]]) this.v(p, n[k]); } return this; }
  geo() { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setAttribute('aM', new THREE.Float32BufferAttribute(this.m, 3)); g.computeBoundingSphere(); return g; }
}

const NOISE = `float eh(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}float en(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(eh(i),eh(i+vec2(1,0)),f.x),mix(eh(i+vec2(0,1)),eh(i+vec2(1,1)),f.x),f.y);}`;
// opts: weather 0..1 (streaks, seams), shadow (ShadowMap instance), diffuse (extra GLSL after color), rough GLSL, map
export function entMat(ctx, o = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: !o.map, map: o.map || null, roughness: o.map ? .92 : .7, metalness: o.metal ?? .1, side: o.side ?? THREE.FrontSide }), sh = o.shadow;
  m.onBeforeCompile = s => {
    if (sh) Object.assign(s.uniforms, sh.U); Object.assign(s.uniforms, { uKeyDirE: ctx.U.uKeyDir, uNightE: ctx.U.uNight, uTimeE: ctx.U.uTime });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nin vec3 aM;out vec3 vMe;out vec3 vNo;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvMe=aM;vNo=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nin vec3 vMe;in vec3 vNo;uniform float uNightE;uniform vec3 uKeyDirE;${NOISE}
      ${sh ? 'uniform highp sampler2DShadow uShT;uniform mat4 uShM;uniform vec2 uShK;float entShadow(vec3 w){if(uShK.x<.5)return 1.;vec3 p=(uShM*vec4(w,1.)).xyz*.5+.5;if(any(greaterThan(abs(p-.5),vec3(.499))))return 1.;p.z-=.0007;float s=0.;for(int i=0;i<4;i++){vec2 o=vec2(float(i&1)*2.-1.,float(i>>1)*2.-1.)*uShK.y;s+=texture(uShT,vec3(p.xy+o,p.z));}return s*.25;}' : ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        ${o.weather ? `{ vec3 q=vObjP;vec3 an=abs(vNo);vec2 w=an.x>an.z?q.zy:q.xy;float px=fwidth(w.x)+fwidth(w.y),k=smoothstep(1.2,.1,px)*${o.weather.toFixed(2)}*step(an.y,.75);
          float str=en(vec2(w.x*1.7,w.y*.12))*en(vec2(w.x*.35+7.,w.y*.05));diffuseColor.rgb*=1.-k*.34*smoothstep(.2,.7,str);diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.13,.055,.025),k*.4*smoothstep(.6,.85,en(vec2(w.x*2.3+3.,w.y*.16))*(.55+.6*en(w*.21))));
          vec2 g=abs(fract(w/vec2(7.3,2.45))-.5);float se=max(smoothstep(.492,.5,g.x),smoothstep(.485,.5,g.y));diffuseColor.rgb*=1.-k*se*.22;diffuseColor.rgb*=.92+.16*en(w*.09+q.zx*.03); }` : ''}
        ${o.diffuse || ''}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor*=vMe.z/.7;' + (o.rough || ''))
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance+=vMe.y*vec3(.3,.21,.12)*uNightE;' + (o.emis || ''))
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace('getDirectionalLightInfo( directionalLight, directLight );', sh ? 'getDirectionalLightInfo( directionalLight, directLight );directLight.color*=entShadow(vRelW+uCamPos);' : 'getDirectionalLightInfo( directionalLight, directLight );'));
  };
  // sun-warmed skins: heat follows the sun-facing normal by day and falls a little below ambient at night
  return worldMat(ctx, m, { key: 'ent' + (o.key || '') + (sh ? 'S' : ''), heat: `(vMe.x+(vMe.x<.7?.07*max(dot(normalize(vNo),vec3(0.,1.,0.)),0.)*(1.-uNightE)-.05*uNightE:0.)${o.heatAdd || ''})` });
}

// one depth map for a rigid object group in its own frame (static casters): re-rendered only when the light moves relative to it
export class ShadowMap {
  constructor(ctx, size, half) { this.ctx = ctx; this.half = half; this.size = size; this.scene = new THREE.Scene(); this.scene.matrixWorldAutoUpdate = true; const dt = new THREE.DepthTexture(size, size, THREE.UnsignedIntType); dt.compareFunction = THREE.LessEqualCompare; dt.minFilter = dt.magFilter = THREE.LinearFilter; this.rt = new THREE.WebGLRenderTarget(size, size, { format: THREE.RedFormat, type: THREE.UnsignedByteType, depthTexture: dt, generateMipmaps: false }); this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 900); this.mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false }); this.last = new THREE.Vector3(); this.U = { uShT: { value: dt }, uShM: { value: new THREE.Matrix4() }, uShK: { value: new THREE.Vector2(0, 1.1 / size) } }; this.L = new THREE.Vector3(); this.q = new THREE.Quaternion(); this.P = new THREE.Matrix4(); this.I = new THREE.Matrix4(); this.c = [0, 1, 2, 3, 4, 5, 6, 7].map(i => new THREE.Vector3(i & 1 ? 1 : -1, i & 2 ? 1 : -1, i & 4 ? 1 : -1)); this.t = new THREE.Vector3(); }
  add(mesh) { let m; if (mesh.isInstancedMesh) { m = new THREE.InstancedMesh(mesh.geometry, this.mat, mesh.count); m.instanceMatrix = mesh.instanceMatrix; } else m = new THREE.Mesh(mesh.geometry, this.mat); m.position.copy(mesh.position); m.quaternion.copy(mesh.quaternion); m.frustumCulled = false; this.scene.add(m); }
  update(obj, centre) { // obj: world transform of the group
    const k = this.ctx.U.uKeyDir.value; this.q.copy(obj.quaternion).invert(); this.L.copy(k).applyQuaternion(this.q); this.U.uShK.value.x = k.y > .02 ? 1 : 0; if (this.L.dot(this.last) < .99999) { this.last.copy(this.L); const c = this.cam; c.up.set(0, 0, -1); if (Math.abs(this.L.z) > .95) c.up.set(0, 1, 0); c.position.copy(centre).addScaledVector(this.L, 450); c.lookAt(centre); c.updateMatrixWorld(true); let a = 1, b = 1; for (const s of this.c) { this.t.copy(s).multiply(this.half).add(centre).applyMatrix4(c.matrixWorldInverse); a = Math.max(a, Math.abs(this.t.x)); b = Math.max(b, Math.abs(this.t.y)); } c.left = -a; c.right = a; c.bottom = -b; c.top = b; c.updateProjectionMatrix(); const r = this.ctx.renderer, p = r.getRenderTarget(); r.setRenderTarget(this.rt); r.clear(); r.render(this.scene, c); r.setRenderTarget(p); this.P.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); }
    this.U.uShM.value.multiplyMatrices(this.P, this.I.copy(obj.matrixWorld).invert());
  }
}

// HDR point lights in the local frame of `parent`. list: [x,y,z, r,g,b, radius, blink(0 steady | 1 strobe | 2 slow beacon | 3 rabbit), phase, dayFactor]
export function makeLights(ctx, list) {
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  const a = new Float32Array(list.length * 4), b = new Float32Array(list.length * 4), c = new Float32Array(list.length * 2); list.forEach((l, i) => { a.set([l[0], l[1], l[2], l[6] || .3], i * 4); b.set([l[3], l[4], l[5], l[7] || 0], i * 4); c.set([l[8] || 0, l[9] || 0], i * 2); });
  g.setAttribute('aP', new THREE.InstancedBufferAttribute(a, 4)); g.setAttribute('aC', new THREE.InstancedBufferAttribute(b, 4)); g.setAttribute('aD', new THREE.InstancedBufferAttribute(c, 2)); g.instanceCount = list.length;
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...ctx.U }, ...FX_BLEND, vertexShader: PRECISION + COMMON + ATMO_GLSL + `in vec4 aP,aC;in vec2 aD;uniform float uTime;uniform vec2 uRes;out vec2 vQ;flat out vec3 vC;flat out float vH;
    void main(){vec4 v=modelViewMatrix*vec4(aP.xyz,1.);float d=max(-v.z,.1),px=d*2./(projectionMatrix[1][1]*uRes.y),r=aP.w,R=max(r*2.6,px*1.9),e=min(1.,(r*r*6.8)/(R*R));float k=1.,t=uTime+aD.x;if(aC.w>2.5)k=smoothstep(.12,.0,fract(t*1.4)-.0);else if(aC.w>1.5)k=pow(.5+.5*sin(t*2.6),6.);else if(aC.w>.5)k=step(fract(t*.9),.06);
      vec3 wp=(modelMatrix*vec4(aP.xyz,1.)).xyz;vec3 T=atmoApply(vec3(1),wp)-atmoApply(vec3(0),wp);vC=aC.rgb*k*e*mix(aD.y,1.,uNight)*T;vH=k*e*.5;vQ=position.xy;v.xy+=position.xy*R;v.z+=min(r*3.,d*.2);gl_Position=projectionMatrix*v;}`,
    fragmentShader: PRECISION + OUT + `in vec2 vQ;flat in vec3 vC;flat in float vH;void main(){float r=dot(vQ,vQ);if(r>1.)discard;float w=(1.-r)*(1.-r),g=exp(-r*9.)+.12*w;oColor=vec4(vC*g*w,0.);oData=vec4(vH*g*w,0.,0.,0.);}` });
  const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 1900; return mesh;
}

// foam wake in the ship's frame (bow toward -Z). len = ship length, beam, amt = strength
export function makeWake(ctx, len, beam, L, amt) {
  const g = new THREE.PlaneGeometry(1, 1, 1, 24).rotateX(-Math.PI / 2), p = g.attributes.position; for (let i = 0; i < p.count; i++) { const t = p.getZ(i) + .5, z = -len * .5 - 6 + t * (L + len), w = beam * .5 + 14 + t * L * .3; p.setXYZ(i, p.getX(i) * 2 * w, .35, z); }
  g.computeBoundingSphere();
  const m = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...ctx.U, uD: { value: new THREE.Vector4(len, beam, L, amt) } }, ...FX_BLEND, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -24,
    vertexShader: `out vec3 vL;out vec3 vW;void main(){vL=position;vec4 w=modelMatrix*vec4(position,1.);vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`,
    fragmentShader: PRECISION + OUT + COMMON + ATMO_GLSL + `in vec3 vL;in vec3 vW;uniform vec4 uD;uniform float uTime;
    float fo(vec2 p,float s){return fbm(p*s,4);}
    void main(){float len=uD.x,b=uD.y*.5,z=vL.z+len*.5,x=abs(vL.x),px=length(fwidth(vW.xz)),lod=smoothstep(3.,.4,px);vec2 q=vW.xz;
      float n=mix(.47,fo(q+vec2(uTime*.6,0.),.16)*.6+fo(q-vec2(0.,uTime*.4),.62)*.45,lod);
      float hw=b*smoothstep(-4.,len*.28,z)*(1.-.25*smoothstep(len*.9,len,z)),af=max(z-len,0.);
      float side=exp(-max(x-hw,0.)/(2.+.022*z))*smoothstep(-3.,6.,z)*(1.-smoothstep(len*.96,len*1.05,z))*(.62+.5*exp(-z/40.));
      float tw=b*.8+af*.035,trail=smoothstep(tw*1.25,tw*.55,x)*smoothstep(-10.,8.,z-len)*(exp(-af/(uD.z*.16))*.95+.34*exp(-af/(uD.z*.6)))*mix(1.,.55+.6*smoothstep(.2,.9,x/tw),.6);
      float arm=abs(x-hw*.6-(z+4.)*.33),aw=1.5+z*.03,kel=exp(-arm*arm/(aw*aw))*exp(-z/(uD.z*.22))*(.5+.5*sin(z*.42-x*.3)*lod*.6);
      float f=(side*1.42+trail+kel*.8)*uD.w,g=fo(vec2(x,z)*vec2(1.,.16)+q*.05,.42),wd=.2*(1.-lod);n=mix(n,n*.62+g*.42,lod*sat(trail*2.));float c=smoothstep(1.02-f*.8-wd,1.44-f*.78+wd,n);c*=mix(.97,.8,sat(af/300.));float sm=sat((trail*.55+side*.25)*uD.w)*(1.-c);
      vec3 V=vec3(0,1,0),li=atmoKeyLight(vW)*cloudShadow(vW)/PI*max(uKeyDir.y,.05)+atmoAmbient(V);vec3 col=mix(vec3(.05,.13,.14),vec3(.78,.83,.84),c/(c+sm+1e-4))*li;float a=sat(c*.93+sm*.6);if(a<.004)discard;float ed=1.-smoothstep(uD.z*.82,uD.z+len*.9,vL.z+len*.5);a*=ed;
      vec3 r=vW-cameraPosition;oColor=vec4(atmoApply(col,vW)*a,a);oData=vec4(heatApply(.385,r)*a,length(r)*.001*a,0.,a);}` });
  const mesh = new THREE.Mesh(g, m); mesh.renderOrder = 1100; mesh.frustumCulled = false; return mesh;
}
