// Tiling detail textures (one RGBA8 array, all periodic, mipmapped) and the animated wave cascades. All GPU baked.
import * as THREE from 'three';
import { fsMaterial, runPass, makeRT } from '../core/fsq.js';
import { COMMON } from '../core/glsl.js';

// Canopy tile: 64x64 crowns, 7 m apart. The instanced trees use the same hash so they stand on their painted crowns.
export const TREE_GLSL = `const float CELL=7.,CTILE=448.;
vec4 treeRnd(vec2 c){c=mod(c,64.);vec2 a=h22(c+3.7),b=h22(c*1.7+91.3);return vec4(a,b);} // xy jitter, z size, w tint
vec2 treePos(vec2 c,vec4 r){return (c+.5+(r.xy-.5)*.72)*CELL;}
`;
export const LAYERS = { noise: 0, rock: 1, scree: 2, grass: 3, conifer: 4, birch: 5, snow: 6, foam: 7 };
const TILE_M = [1000, 130, 40, 36, 448, 448, 50, 64];

export function bakeDetail(ctx) {
  const n = 1024, R = ctx.renderer;
  const A = new THREE.WebGLArrayRenderTarget(n, n, 8, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false, anisotropy: 4 });
  A.texture.wrapS = A.texture.wrapT = THREE.RepeatWrapping;
  const tmp = makeRT(n, n, { type: ctx.gl.getExtension('EXT_color_buffer_float') ? THREE.FloatType : THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const src = fsMaterial(COMMON + TREE_GLSL + `uniform int uL;layout(location=0) out vec4 o;
    vec2 pg(vec2 i,float per,float s){i=mod(i,per);float a=6.2831853*h12(i+s*17.17+5.3);return vec2(cos(a),sin(a));}
    float pn(vec2 p,float per,float s){vec2 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.);return 1.5*mix(mix(dot(pg(i,per,s),f),dot(pg(i+vec2(1,0),per,s),f-vec2(1,0)),u.x),mix(dot(pg(i+vec2(0,1),per,s),f-vec2(0,1)),dot(pg(i+vec2(1,1),per,s),f-vec2(1,1)),u.x),u.y);}
    float pf(vec2 uv,float per,int oc,float s,float g){float a=.5,v=0.;for(int i=0;i<oc;i++){v+=a*pn(uv*per,per,s+float(i));per*=2.;a*=g;}return v;}
    float pr(vec2 uv,float per,int oc,float s,float g){float a=.5,v=0.,w=1.;for(int i=0;i<oc;i++){float r=1.-abs(pn(uv*per,per,s+float(i)));r*=r;v+=a*r*w;w=clamp(r*1.6,0.,1.);per*=2.;a*=g;}return v;}
    vec4 vor(vec2 uv,float per,float s){vec2 p=uv*per,i=floor(p),f=p-i;float a=9.,b=9.;vec2 id=vec2(0);for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 g=vec2(x,y),h=h22(mod(i+g,per)+s*13.1);float d=length(g+h-f);if(d<a){b=a;a=d;id=h;}else b=min(b,d);}return vec4(a,b,id);}
    float dome(vec2 uv,float per,float s,float dens){vec4 v=vor(uv,per,s);float r=.25+.3*v.w;return v.z<dens?sqrt(max(0.,1.-v.x*v.x/(r*r)))*r/per:0.;}
    void main(){vec2 u=vUv;float h=0.,v=0.;
      if(uL==0){o=vec4(.5+.62*pf(u,4.,8,1.,.5),pr(u,5.,7,20.,.5)*1.05,.5+.62*pf(u,16.,6,40.,.55),.5+.62*pf(u,3.,7,60.,.52));return;}
      if(uL==1){vec2 w=u+.035*vec2(pf(u,5.,4,3.,.5),pf(u,5.,4,9.,.5));vec4 c=vor(w,9.,2.),c2=vor(w*vec2(1.)+.013*pf(u,20.,3,4.,.5),27.,5.);
        float cr=smoothstep(0.,.16,c.y-c.x),cr2=smoothstep(0.,.2,c2.y-c2.x);
        h=7.*pr(w,4.,8,30.,.52)+3.2*(c.z-.5)*cr+1.3*cr+1.1*(c2.z-.5)*cr2+.45*cr2+2.2*pf(u,24.,5,50.,.6);
        v=.5+.3*pf(w,6.,7,70.,.6)+.16*(c.w-.5)+.12*(c2.w-.5);v*=.72+.28*cr*mix(.8,1.,cr2);}
      else if(uL==2){h=40.*(dome(u,12.,1.,.35)+dome(u,26.,2.,.6)*1.+dome(u,57.,3.,.8)+dome(u,120.,4.,.9))+.25*pf(u,8.,7,5.,.55);vec4 c=vor(u,26.,2.),d=vor(u,57.,3.);v=.45+.25*(c.w-.5)+.3*(d.w-.5)+.25*pf(u,30.,4,8.,.6);}
      else if(uL==3){float t=pr(u,20.,5,3.,.6);h=.55*t+.3*pf(u,60.,4,7.,.6)+.25*pf(u,6.,4,9.,.5);v=.5+.5*pf(u,10.,7,12.,.62)+.18*(t-.5);}
      else if(uL==4||uL==5){bool con=uL==4;vec2 p=u*64.,i=floor(p);float best=0.,tint=0.;
        for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec2 c=i+vec2(x,y);vec4 r=treeRnd(c);vec2 q=treePos(c,r)/CELL-p;float d=length(q),an=atan(q.y,q.x);
          float H=(con?mix(10.,19.,r.z):mix(7.,11.,r.z)),W=(con?mix(.42,.62,r.z):mix(.55,.8,r.z))*(1.+(con?.13:.12)*sin(an*(con?6.:4.)+r.w*20.)+.08*sin(an*11.+r.x*30.));
          float k=d/W,z=k<1.?(con?H*(1.-k*.86):H*(.35+.65*sqrt(max(0.,1.-k*k)))):0.;z*=1.+(con?.07:.1)*pn(u*256.,256.,3.);if(z>best){best=z;tint=r.w;}}
        h=best;v=mix(.5,tint,step(.1,best));}
      else if(uL==6){vec2 w=u+.02*vec2(pf(u,4.,4,3.,.5),pf(u,4.,4,5.,.5));h=.5*pf(vec2(w.x,w.y),5.,5,1.,.5)+.10*pr(vec2(w.x+w.y,w.y),14.,3,8.,.5)+.03*pf(u,90.,3,2.,.6);v=h12(floor(u*1024.));}
      else {vec2 w=u+.03*vec2(pf(u,6.,5,3.,.5),pf(u,6.,5,5.,.5));vec4 a=vor(w,9.,1.),b=vor(w,23.,2.),c=vor(w,51.,7.);float net=max(1.-smoothstep(.0,.22,a.y-a.x),max(.8*(1.-smoothstep(0.,.25,b.y-b.x)),.6*(1.-smoothstep(0.,.3,c.y-c.x))));h=0.;v=net*(.6+.9*pf(u,12.,5,11.,.6)+.2);o=vec4(v,.5+.6*pf(u,5.,7,21.,.55),.5+.6*pf(u,40.,4,31.,.6),1.);return;}
      o=vec4(h,v,0.,1.);}`, { uL: { value: 0 } });
  const nrm = fsMaterial(COMMON + `uniform sampler2D tS;uniform int uL;uniform float uM,uHs;layout(location=0) out vec4 o;float g(int x,int y){ivec2 p=ivec2(gl_FragCoord.xy)+ivec2(x,y);return texelFetch(tS,(p+1024)&1023,0).r;}
    void main(){vec4 s=texelFetch(tS,ivec2(gl_FragCoord.xy),0);if(uL==0||uL==7){o=clamp(s,0.,1.);return;}
      float k=1024./uM/8.;vec2 d=k*vec2(g(1,-1)-g(-1,-1)+2.*(g(1,0)-g(-1,0))+g(1,1)-g(-1,1),g(-1,1)-g(-1,-1)+2.*(g(0,1)-g(0,-1))+g(1,1)-g(1,-1));vec2 n=-d/sqrt(1.+dot(d,d));o=vec4(n*.5+.5,clamp(s.r/uHs,0.,1.),clamp(s.g,0.,1.));}`, { tS: { value: tmp.texture }, uL: { value: 0 }, uM: { value: 1 }, uHs: { value: 1 } });
  const HS = [1, 11, 2.2, .9, 19, 11, .6, 1];
  for (let i = 0; i < 8; i++) { src.uniforms.uL.value = nrm.uniforms.uL.value = i; nrm.uniforms.uM.value = TILE_M[i]; nrm.uniforms.uHs.value = HS[i]; runPass(R, src, tmp); if (i === 7) A.texture.generateMipmaps = true; runPass(R, nrm, A, i); }
  tmp.dispose(); src.dispose(); nrm.dispose();
  return A;
}

// --- Waves: 3 periodic cascades of slopes. rgba = (slope x, slope z, slope^2, crest foam); hardware mips turn unresolved slope into variance.
export const WAVE_TILES = [1531, 211, 27];
export const MSS = U => .003 + .00512 * U;
export function createWaves(ctx) {
  const NW = 32, n = ctx.quality === 'low' ? 256 : ctx.quality === 'ultra' ? 512 : 320, R = ctx.renderer;
  const rt = makeRT(n, n, { count: 3, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8 });
  for (const t of rt.textures) { t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  const W = [], base = [], om = new Float32Array(NW * 3); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const wd = Math.atan2(ctx.env.wind.z, ctx.env.wind.x), U = Math.max(4, Math.hypot(ctx.env.wind.x, ctx.env.wind.z)), mss = MSS(U), perOct = mss / 14.3, peak = Math.min(160, .88 * U * U);
  const bands = [[36, 270], [5.2, 36], [.42, 5.2]];
  for (let c = 0; c < 3; c++) { const [lo, hi] = bands[c], T = WAVE_TILES[c], oct = Math.log2(hi / lo);
    for (let i = 0; i < NW; i++) { const lam = hi * Math.pow(lo / hi, (i + rnd()) / NW), spread = c === 0 ? .55 : c === 1 ? .95 : 1.35; const swell = c === 0 && lam > 120; let a = wd + (rnd() + rnd() - 1) * spread * 1.3 + (swell ? .75 : 0);
      let kx = Math.round(T / lam * Math.cos(a)), kz = Math.round(T / lam * Math.sin(a)); if (!kx && !kz) kx = 1;
      const L = T / Math.hypot(kx, kz), k = 2 * Math.PI / L, v = perOct * oct / NW * (L > peak ? Math.pow(peak / L, 1.6) : 1) * (c === 1 ? 1.1 : 1);
      W.push(new THREE.Vector4(kx, kz, Math.sqrt(2 * v), 0)); base.push(rnd() * 6.2831853); om[c * NW + i] = Math.sqrt(9.81 * k * (1 + (k / 370) ** 2)); } }
  // curvature sigma of cascade 1 for the foam threshold
  let cs = 0; for (let i = NW; i < 2 * NW; i++) { const k = 2 * Math.PI * Math.hypot(W[i].x, W[i].y) / WAVE_TILES[1]; cs += .5 * (W[i].z * k) ** 2; }
  let e0 = 0; for (let i = 0; i < NW; i++) { const k = 2 * Math.PI * Math.hypot(W[i].x, W[i].y) / WAVE_TILES[0]; e0 += .5 * (W[i].z / k) ** 2; }
  const m = fsMaterial(COMMON + `uniform vec4 uW[${NW * 3}];uniform float uCs;layout(location=0) out vec4 a;layout(location=1) out vec4 b;layout(location=2) out vec4 c;
    vec4 cas(int s,vec2 p){vec2 g=vec2(0);float cu=0.;for(int i=s;i<s+${NW};i++){vec4 w=uW[i];float f=dot(w.xy,p)+w.w,l=length(w.xy);g+=w.xy/l*(w.z*cos(f));cu+=w.z*l*sin(f);}return vec4(g,dot(g,g),cu);}
    void main(){vec2 p=vUv*6.2831853;a=cas(0,p);b=cas(${NW},p);c=cas(${NW * 2},p);a.w=0.;b.w=smoothstep(1.55,2.7,b.w*6.2831853/${WAVE_TILES[1]}./uCs);c.w=0.;}`, { uW: { value: W }, uCs: { value: Math.sqrt(cs) } });
  return { rt, mss, U, wd, hs: 4 * Math.sqrt(e0), dispose() { rt.dispose(); m.dispose(); },
    update(t) { for (let i = 0; i < W.length; i++) W[i].w = (base[i] - om[i] * t) % 6.2831853; runPass(R, m, rt); } };
}
