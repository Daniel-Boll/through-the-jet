// Owner: clouds. One-time GPU/CPU bakes: tiling 3D noise, the large weather map, cirrus map, blue noise.
import * as THREE from 'three';
import { fsMaterial, runPass } from '../core/fsq.js';

export const WEATHER_KM = 240, WEATHER_N = 2048, CIRRUS_KM = 96;
const NOISE = `
uvec3 pcg3(uvec3 v){v=v*1664525u+1013904223u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;v^=v>>16u;v.x+=v.y*v.z;v.y+=v.z*v.x;v.z+=v.x*v.y;return v;}
vec3 rnd(ivec3 c,int per,uint s){return vec3(pcg3(uvec3(((c%per)+per)%per)+uvec3(uint(per)*131u+s,s*17u,s*71u)))/4294967295.;}
float worley(vec3 p,int per,uint s){p*=float(per);ivec3 c=ivec3(floor(p));vec3 f=fract(p);float m=1.;
  for(int k=-1;k<=1;k++)for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){ivec3 q=ivec3(i,j,k);vec3 d=vec3(q)+rnd(c+q,per,s)-f;m=min(m,dot(d,d));}
  return 1.-sqrt(m);}
float gnoise(vec3 p,int per,uint s){p*=float(per);ivec3 c=ivec3(floor(p));vec3 f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.);float r=0.;
  for(int n=0;n<8;n++){ivec3 q=ivec3(n&1,(n>>1)&1,n>>2);vec3 fq=vec3(q),w=mix(1.-u,u,fq);r+=w.x*w.y*w.z*dot(rnd(c+q,per,s)*2.-1.,f-fq);}
  return r;}
float gfbm(vec3 p,int per,int o,uint s){float a=.5,r=0.;for(int i=0;i<o;i++){r+=a*gnoise(p,per<<i,s+uint(i));a*=.5;}return r;}
`;
const NOISE2 = `
vec3 rnd2(ivec2 c,int per,uint s){return vec3(pcg3(uvec3(uvec2(((c%per)+per)%per),s)+uvec3(uint(per)*131u,s*17u,s*71u)))/4294967295.;}
float gn2(vec2 p,int per,uint s){p*=float(per);ivec2 c=ivec2(floor(p));vec2 f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.);float r=0.;
  for(int n=0;n<4;n++){ivec2 q=ivec2(n&1,n>>1);vec2 fq=vec2(q),w=mix(1.-u,u,fq);r+=w.x*w.y*dot(rnd2(c+q,per,s).xy*2.-1.,f-fq);}return r;}
float fb2(vec2 p,int per,int o,uint s){float a=.5,r=0.;for(int i=0;i<o;i++){r+=a*gn2(p,per<<i,s+uint(i));a*=.5;}return r;}
// overlapping domes of random size and strength: the footprint of convective cells
float domes(vec2 p,int per,uint s){p*=float(per);ivec2 c=ivec2(floor(p));vec2 f=fract(p);float m=0.;
  for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){ivec2 q=ivec2(i,j);vec3 r=rnd2(c+q,per,s);vec2 d=vec2(q)+.15+.7*r.xy-f;float R=mix(.45,1.05,r.z*r.z);float v=max(0.,1.-dot(d,d)/(R*R))*mix(.45,1.,r.z);m=max(m,v)+min(m,v)*.25;}
  return m;}
`;
const nextTick = () => new Promise(r => setTimeout(r, 0));

async function bake3D(ctx, N, body, slicesPerTick) {
  const rt = new THREE.WebGL3DRenderTarget(N, N, N, { depthBuffer: false, format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  const t = rt.texture; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  const m = fsMaterial('layout(location=0) out vec4 o;uniform float uZ,uN;' + NOISE + body, { uZ: { value: 0 }, uN: { value: N } });
  for (let z = 0; z < N; z++) {
    m.uniforms.uZ.value = (z + .5) / N; if (z === N - 1) t.generateMipmaps = true;
    runPass(ctx.renderer, m, rt, z); if (z % slicesPerTick === slicesPerTick - 1) await nextTick();
  }
  m.dispose(); return rt;
}
// R: billowy base (Perlin dilated by Worley), G: mid cauliflower (Worley fbm), B: finer Worley fbm, A: smooth Perlin
export const bakeShape = ctx => bake3D(ctx, 128, `void main(){vec3 p=vec3(gl_FragCoord.xy/uN,uZ);
  float pn=clamp(gfbm(p,4,5,3u)*1.25+.5,0.,1.),w0=worley(p,4,1u),w1=worley(p,8,2u),w2=worley(p,16,3u),w3=worley(p,30,4u);
  float wf=w0*.6+w1*.28+w2*.12,pw=wf+pn*(1.-wf);
  o=clamp(vec4((pw-.5)/.42,((w1*.55+w2*.3+w3*.15)-.2)/.62,((w2*.62+w3*.38)-.2)/.62,pn),0.,1.);}`, 16);
// R: Worley fbm for cauliflower erosion, G: finer one, B: ridged Perlin (wisps), A: smooth Perlin
export const bakeDetail = ctx => bake3D(ctx, 64, `void main(){vec3 p=vec3(gl_FragCoord.xy/uN,uZ);
  vec3 q=p+.035*vec3(gnoise(p,4,21u),gnoise(p,4,22u),gnoise(p,4,23u));
  float a=worley(q,4,11u),b=worley(q,8,12u),c=worley(q,16,13u);
  float r=0.,am=.55;for(int i=0;i<4;i++){r+=am*(1.-abs(gnoise(q,3<<i,31u+uint(i)))*2.6);am*=.5;}
  o=clamp(vec4(((a*.55+b*.3+c*.15)-.2)/.62,((b*.6+c*.4)-.2)/.62,r,gfbm(p,4,4,41u)*1.3+.5),0.,1.);}`, 32);

const map2D = (N, o = {}) => { const rt = new THREE.WebGLRenderTarget(N, N, { depthBuffer: false, format: THREE.RGBAFormat, type: THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, ...o }); return rt; };
// Weather, tiles only every 240 km. R: convective strength (thresholded by cover), G: vertical development, B: base height / variation, A: cirrus amount
export function bakeWeather(ctx) {
  const rt = map2D(WEATHER_N), m = fsMaterial('layout(location=0) out vec4 o;' + NOISE + NOISE2 + `void main(){vec2 p=vUv;
    p+=vec2(fb2(p,60,3,1u),fb2(p,60,3,2u))*.011;
    float reg=fb2(p,4,4,5u),clus=fb2(p,17,3,6u);
    float a=domes(p,40,7u),b=domes(p+.37,97,8u),c=domes(p+.11,211,9u);
    float r=.40+reg*.62+clus*.42+(a*.32+b*.27+c*.07-.25);
    float g=clamp(.42+fb2(p,7,3,15u)*1.5+(a-.35)*.55+(b-.4)*.2,0.,1.);
    float bh=clamp(.5+fb2(p,30,3,16u)*1.2,0.,1.),ci=clamp(.5+fb2(p+.02*vec2(fb2(p,8,2,18u)),6,4,17u)*1.9,0.,1.);
    o=vec4(clamp(r,0.,1.),g,bh,ci);}`, {});
  runPass(ctx.renderer, m, rt); m.dispose(); return rt;
}
// R: fibrous cirrus, G: fine cirrocumulus ripples, B: soft veil
export function bakeCirrus(ctx) {
  const rt = map2D(1024), m = fsMaterial('layout(location=0) out vec4 o;' + NOISE + NOISE2 + `void main(){vec2 p=vUv;
    vec2 w=vec2(fb2(p,5,4,1u),fb2(p,5,4,2u));vec2 q=p+w*.10;
    // fibres: noise strongly stretched along x, bent by the warp
    float f=0.,am=.5;for(int i=0;i<5;i++){int py=22<<i,px=5<<i;vec2 s=q*vec2(px,py);
      ivec2 ci=ivec2(floor(s));vec2 fr=fract(s),u=fr*fr*(3.-2.*fr);
      #define RN(X,Y) rnd2(ivec2(((ci.x+X)%px+px)%px,((ci.y+Y)%py+py)%py),4096,uint(i)+40u).x
      f+=am*mix(mix(RN(0,0),RN(1,0),u.x),mix(RN(0,1),RN(1,1),u.x),u.y);am*=.62;}
    float body=smoothstep(-.12,.3,fb2(q,6,4,9u));
    float fib=pow(clamp((f-.36)/.62,0.,1.),1.6);
    float cc=smoothstep(.35,.95,domes(p+w*.02,120,11u))*smoothstep(.02,.22,fb2(p,7,3,12u));
    o=vec4(fib*body,cc,smoothstep(-.2,.35,fb2(p,4,4,13u)),1.);}`, {});
  rt.texture.anisotropy = 8; runPass(ctx.renderer, m, rt); m.dispose(); return rt;
}
// 64x64 blue noise by void-and-cluster (Ulichney). ~60 ms, deterministic.
export async function blueNoise() {
  const N = 64, M = N * N, R = 7, k = new Float32Array((2 * R + 1) ** 2);
  for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) k[(y + R) * (2 * R + 1) + x + R] = Math.exp(-(x * x + y * y) / (2 * 1.9 * 1.9));
  const e = new Float32Array(M), on = new Uint8Array(M), rank = new Int32Array(M);
  const splat = (i, s) => { const px = i % N, py = i / N | 0; for (let y = -R, q = 0; y <= R; y++) for (let x = -R; x <= R; x++, q++) e[((py + y + N) % N) * N + (px + x + N) % N] += k[q] * s; };
  const find = (st, sg) => { let b = -1, v = Infinity; for (let i = 0; i < M; i++) if (on[i] === st) { const x = e[i] * sg; if (x < v) { v = x; b = i; } } return b; };
  let seed = 12345; const rand = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
  let n1 = 0; while (n1 < M / 10) { const i = rand() * M | 0; if (!on[i]) { on[i] = 1; splat(i, 1); n1++; } }
  for (let it = 0; it < 2000; it++) { const c = find(1, -1); on[c] = 0; splat(c, -1); const v = find(0, 1); on[v] = 1; splat(v, 1); if (v === c) break; }
  await nextTick();
  const on0 = on.slice(), e0 = e.slice();
  for (let r = n1 - 1; r >= 0; r--) { const c = find(1, -1); on[c] = 0; splat(c, -1); rank[c] = r; }
  on.set(on0); e.set(e0); await nextTick();
  for (let r = n1; r < M; r++) { const v = find(0, 1); on[v] = 1; splat(v, 1); rank[v] = r; if (r % 1200 === 0) await nextTick(); }
  const d = new Uint8Array(M * 4); for (let i = 0; i < M; i++) { d[i * 4] = rank[i] / M * 256; d[i * 4 + 3] = 255; }
  const t = new THREE.DataTexture(d, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.needsUpdate = true; return t;
}
// CPU copies for densityAt() and the skip-distance field
export async function readbacks(ctx, weather, shape) {
  const r = ctx.renderer, W = 1024, w = new Uint8Array(W * W * 4), S = 32, s = new Uint8Array(S * S * S * 4);
  const a = map2D(W, { generateMipmaps: false, minFilter: THREE.LinearFilter }), ma = fsMaterial('layout(location=0) out vec4 o;uniform sampler2D t;void main(){o=textureLod(t,vUv,1.);}', { t: { value: weather.texture } });
  runPass(r, ma, a); await r.readRenderTargetPixelsAsync(a, 0, 0, W, W, w); a.dispose(); ma.dispose();
  const b = new THREE.WebGLRenderTarget(S * S, S, { depthBuffer: false, type: THREE.UnsignedByteType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const mb = fsMaterial(`layout(location=0) out vec4 o;uniform sampler3D t;void main(){ivec2 p=ivec2(gl_FragCoord.xy);o=textureLod(t,(vec3(p.x%${S},p.y,p.x/${S})+.5)/${S}.,2.);}`, { t: { value: shape.texture } });
  runPass(r, mb, b); await r.readRenderTargetPixelsAsync(b, 0, 0, S * S, S, s); b.dispose(); mb.dispose();
  return { w, W, s, S };
}
// Empty-space skipping: for each of 4 heights, the horizontal distance to the nearest column whose cloud can reach above that height.
// Runs as 5 short jobs (top map, then one distance field per height) so live cover changes never cost more than a few ms per frame.
export const SKIP_N = 512, SKIP_Y = [1.15, 1.85, 2.3, 2.75], AMAX = .3;
const D = new Float32Array(SKIP_N * SKIP_N), TOP = new Float32Array(SKIP_N * SKIP_N), S2 = Math.SQRT2;
export function skipJob(cpu, step, thr, width, K, out) {
  const { w, W } = cpu, N = SKIP_N, k = W / N, Q = N - 1;
  if (step === 0) {
    const lut = new Float32Array(256); for (let i = 0; i < 256; i++) { const c = Math.min((i / 255 - thr) / width, 1.15) + AMAX; lut[i] = c > 0 ? Math.pow(c, 1 / K.pow) : -1; }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let m = 0; for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) { const o = ((y * k + j) * W + x * k + i) * 4, h = lut[w[o]]; if (h >= 0) { const t = K.base + (w[o + 2] / 255 - .5) * K.baseVar + (K.h0 + (K.h1 - K.h0) * w[o + 1] / 255) * h; if (t > m) m = t; } } TOP[y * N + x] = m; }
    return;
  }
  const y0 = SKIP_Y[step - 1]; for (let i = 0; i < N * N; i++) D[i] = TOP[i] > y0 ? 0 : 1e4;
  for (let it = 0; it < 2; it++) { // chamfer distance on the periodic grid
    for (let y = 0; y < N; y++) { const u = ((y - 1) & Q) * N, c = y * N; for (let x = 0; x < N; x++) { const l = (x - 1) & Q, r = (x + 1) & Q; let d = D[c + x]; if (d > 0) { d = Math.min(d, D[c + l] + 1, D[u + x] + 1, D[u + l] + S2, D[u + r] + S2); D[c + x] = d; } } }
    for (let y = N - 1; y >= 0; y--) { const u = ((y + 1) & Q) * N, c = y * N; for (let x = N - 1; x >= 0; x--) { const l = (x - 1) & Q, r = (x + 1) & Q; let d = D[c + x]; if (d > 0) { d = Math.min(d, D[c + r] + 1, D[u + x] + 1, D[u + l] + S2, D[u + r] + S2); D[c + x] = d; } } }
  }
  for (let i = 0; i < N * N; i++) out[i * 4 + step - 1] = Math.min(255, Math.max(0, D[i] * .92 - 1.6) * 4); // quarter-texel units
}
