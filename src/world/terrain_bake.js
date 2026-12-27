// Terrain bake (GPU): designed fjord coast -> stream-power landscape evolution -> glacial troughs -> talus -> 4096^2 height, normals, masks, sun shadow, thermal load.
// Texture axes: u = +x (east), v = +z (south). World = (uv-.5)*SIZE.
import * as THREE from 'three';
import { fsMaterial, runPass, makeRT } from '../core/fsq.js';
import { COMMON } from '../core/glsl.js';
export const SIZE = 96000;

// --- geography ---------------------------------------------------------------------------------------------------------
// Glacial troughs: [x, z, half width, floor m, pre-glacial base m]. floor<0 = fjord.
const TROUGHS = [
  // main fjord: opens south at the intro corridor, bends north-west
  [[2900, 18500, 1700, -160, 0], [2500, 12500, 1350, -230, 0], [1900, 7600, 1350, -260, 0], [700, 2600, 1150, -300, 60], [1000, -2600, 1000, -300, 120], [-900, -8200, 900, -280, 200], [-4300, -13000, 820, -240, 260], [-3600, -19000, 720, -200, 320], [-6600, -25000, 600, -120, 380], [-8200, -30000, 480, -20, 420], [-11000, -36000, 420, 90, 480], [-9000, -42000, 300, 330, 620]],
  [[1900, 7600, 1200, -200, 0], [4350, 6500, 1050, -70, 0]],                                                        // town bay
  [[1000, -2600, 900, -260, 100], [5400, -6600, 720, -220, 200], [10500, -9600, 660, -180, 260], [15400, -15500, 520, -90, 330], [17600, -21000, 420, 6, 400], [22000, -27000, 380, 150, 480], [24000, -36000, 260, 480, 700]], // east arm
  [[-16500, 18000, 1900, -160, 0], [-15400, 9000, 1350, -260, 0], [-18600, 2000, 1150, -300, 80], [-16600, -6000, 950, -280, 180], [-20600, -14000, 850, -230, 260], [-19000, -23000, 640, -120, 330], [-23000, -30000, 420, 10, 400], [-27500, -38000, 300, 320, 650]],
  [[22500, 18000, 2200, -160, 0], [23600, 8000, 1500, -260, 0], [27500, 1000, 1250, -290, 80], [26000, -8000, 1000, -260, 180], [31500, -16000, 850, -190, 260], [30500, -27000, 520, -30, 360], [33500, -36500, 340, 260, 560]],
  [[41000, 17000, 1700, -160, 0], [39500, 4000, 1150, -220, 60], [43500, -6000, 900, -180, 150], [41500, -18000, 650, -60, 260]],
  [[-36500, 17000, 1900, -160, 0], [-34000, 5000, 1300, -240, 60], [-39000, -5000, 1000, -200, 150], [-35000, -17000, 800, -140, 260], [-38000, -28000, 520, -20, 330]],
  [[2100, 9300, 520, -120, 0], [-1800, 10300, 420, -80, 0], [-5200, 9100, 300, -30, 20], [-7600, 9900, 220, 20, 60]],
  [[-900, -8200, 520, -150, 200], [4000, -12600, 430, -60, 280], [6800, -17000, 330, 40, 380], [7600, -22500, 260, 300, 600]],
  [[-18600, 2000, 620, -160, 80], [-24500, -2500, 520, -110, 150], [-28500, -9500, 420, -20, 260], [-29500, -15500, 300, 160, 480]],
  [[27500, 1000, 600, -150, 60], [33500, 4500, 500, -90, 60], [36500, 9500, 420, -40, 30]],
  [[26000, -8000, 520, -140, 180], [21500, -3200, 380, -50, 200], [18800, -1500, 260, 60, 260]],
  [[-15400, 9000, 520, -120, 0], [-21000, 12200, 460, -80, 0], [-27000, 10200, 380, -40, 20]],
  [[-4300, -13000, 420, -110, 260], [-9800, -15200, 340, -10, 330], [-13500, -20500, 260, 220, 520]],
  // valleys
  [[5000, 4350, 260, -6, 0], [7600, 3500, 420, 7, 30], [10000, 1500, 520, 26, 70], [12500, -1200, 780, 62, 120], [14700, -3900, 420, 90, 180], [18300, -6400, 330, 300, 420], [20600, -10000, 260, 620, 700]],
  [[-17200, -1200, 420, -8, 60], [-13200, 500, 480, 60, 130], [-9300, 1500, 640, 104, 160], [-5200, 2500, 430, 70, 120], [-300, 3300, 360, -8, 40]],
  [[23800, 7600, 420, -6, 0], [18600, 6500, 480, 44, 90], [14200, 6900, 420, 96, 150], [10000, 5200, 380, 120, 170]],
  [[-34500, 3500, 400, -6, 40], [-29000, 3400, 460, 60, 120], [-24000, 1800, 380, 120, 180], [-18600, 1600, 360, -6, 60]],
];
// Inland water: [x, z, half width, surface level]
export const RIVERS = [
  [[5150, 4420, 62, .25], [6300, 4000, 46, 1.6], [7600, 3500, 40, 7.5], [8900, 2700, 36, 15], [10000, 1500, 34, 27], [11300, 300, 40, 58], [11900, -500, 420, 62], [12700, -1400, 640, 62], [13400, -2400, 380, 62], [14000, -3100, 60, 63], [14700, -3900, 26, 92], [16500, -5300, 20, 190], [18300, -6400, 14, 302]],
  [[-13800, 300, 24, 45], [-12200, 850, 30, 80], [-10500, 1200, 300, 104], [-9300, 1500, 520, 104], [-8200, 1750, 260, 104], [-7000, 2050, 30, 92], [-5200, 2500, 30, 71], [-3400, 2800, 34, 28], [-2300, 2950, 40, 8], [-1500, 3100, 46, .3], [-500, 3250, 52, .2]],
  [[23000, 7500, 50, .25], [18600, 6500, 34, 45], [16000, 6750, 26, 78], [14200, 6900, 240, 96], [13200, 6700, 200, 96], [12200, 6300, 20, 108], [10000, 5200, 12, 122]],
  [[17600, -21000, 40, 5], [22000, -27000, 24, 151], [24000, -36000, 14, 482]],
];
export const TOWN = { x: 6000, z: 6000, q0: [5330, 7150], q1: [5700, 4950] }; // quay line runs q0 -> q1, land to the east

function segs(lines, hasBase) {
  const A = [], B = [], C = [];
  for (const L of lines) for (let i = 0; i < L.length - 1; i++) { const a = L[i], b = L[i + 1]; A.push(new THREE.Vector4(a[0], a[1], a[2], a[3])); B.push(new THREE.Vector4(b[0], b[1], b[2], b[3])); if (hasBase) C.push(new THREE.Vector2(a[4], b[4])); }
  return { A, B, C, n: A.length };
}

const HEAD = `const float SIZE=${SIZE}.;uniform float uN;
vec2 wpos(){return (gl_FragCoord.xy/uN-.5)*SIZE;}
// gradient noise in -1..1 with quintic fade
vec2 gr(vec2 i){float a=6.2831853*h12(i+311.7);return vec2(cos(a),sin(a));}
float gn(vec2 p){vec2 i=floor(p),f=p-i,u=f*f*f*(f*(f*6.-15.)+10.);return 1.5*mix(mix(dot(gr(i),f),dot(gr(i+vec2(1,0)),f-vec2(1,0)),u.x),mix(dot(gr(i+vec2(0,1)),f-vec2(0,1)),dot(gr(i+vec2(1,1)),f-vec2(1,1)),u.x),u.y);}
float gfbm(vec2 p,int o){float a=.55,s=0.;for(int i=0;i<o;i++){s+=a*gn(p);p=mat2(1.6,1.2,-1.2,1.6)*p+7.3;a*=.5;}return s;}
float smin(float a,float b,float k){float h=max(k-abs(a-b),0.)/k;return min(a,b)-h*h*k*.25;}
// world warp that makes hand-drawn lines organic; dies out around the town so the design stays put
vec2 warp(vec2 p){float t=smoothstep(2200.,6500.,length(p-vec2(6000,6000)));vec2 w=1500.*vec2(gn(p/7100.+3.1),gn(p/7100.+57.7))+420.*vec2(gn(p/2100.+13.1),gn(p/2100.+77.7))+130.*vec2(gn(p/700.+1.1),gn(p/700.+7.7));return p+w*t;}
`;

// design(): x uplift, y outlet elevation (or -1e4), z trough cap height, w land potential (m, <0 = sea)
const DESIGN = (ns) => `uniform vec4 uA[${ns}],uB[${ns}];uniform vec2 uC[${ns}];
float wall(float t,float H,float s){return H*(1.-exp(-t*s/H))+.4*t;}
vec4 design(vec2 p){
  vec2 q=warp(p);
  // land potential in metres; ragged coast with a strandflat and skerries
  float c=gfbm(p/11000.+4.2,6),c2=gfbm(p/2600.+19.,5);
  float coast=12600.+1700.*gn(vec2(p.x/9000.,2.7))-p.y;
  float edge=min(min(p.x+44500.,44500.-p.x),p.y+45000.);
  float L=min(coast+3400.*c,edge+6500.*c+900.*gn(p/5000.))+1100.*c2;
  float isl=-1e5;
  isl=max(isl,1900.-length((p-vec2(-9200,19600))*vec2(.8,1.25)));isl=max(isl,1500.-length((p-vec2(15200,20300))*vec2(1.2,.8)));isl=max(isl,2300.-length((p-vec2(-26500,21500))*vec2(.7,1.2)));
  isl=max(isl,900.-length(p-vec2(-5200,16600)));isl=max(isl,800.-length(p-vec2(8600,16900)));isl=max(isl,2100.-length((p-vec2(32000,20500))*vec2(.8,1.3)));isl=max(isl,700.-length(p-vec2(11800,23200)));
  float belt=smoothstep(12000.,15500.,p.y)*(1.-smoothstep(20000.,25500.,p.y))*smoothstep(900.,3200.,abs(p.x-2600.));
  isl=max(isl,-900.+belt*1250.*(gfbm(p/2100.+41.,4)+.32));
  L=max(L,isl+900.*c2+300.*c);
  // uplift: low coast, big inland alps, varied massifs
  float inl=smoothstep(14500.,-9000.,p.y),U=mix(.17,1.,inl*inl*.55+inl*.45);
  U*=.86+.5*gn(p/15000.+8.8)+.22*gn(p/6000.+1.8);U*=mix(.5,1.,smoothstep(0.,7000.,edge+1500.*c));U=max(U,.1);
  // troughs
  float cap=1e4,outl=-1e4,nz=gn(p/2300.+31.)*.5+.5,nz2=mix(.5,clamp(.5+.75*gn(p/4300.+71.)+.3*gn(p/1300.+5.),0.,1.),smoothstep(1800.,4500.,length(p-vec2(5200,6000)))),shelf=280.*smoothstep(.45,.85,gn(p/3300.+91.)*.5+.5);
  float bay=smoothstep(2200.,4000.,length(p-vec2(5600,6000)))*(190.*gn(p/1500.+33.)+95.*gn(p/520.+21.)+40.*gn(p/190.+2.)); // coves and points along the shores
  float jog=620.*gn(p/1300.+15.)+260.*gn(p/430.+4.); // fjord heads and valley steps are not ruler-straight
  for(int i=0;i<${ns};i++){vec2 a=uA[i].xy,ba=uB[i].xy-a,pa=q-a;float t=clamp(dot(pa,ba)/dot(ba,ba),0.,1.),d=length(pa-ba*t);
    float w=mix(uA[i].z,uB[i].z,t)*mix(.62,1.42,nz2)+bay*smoothstep(250.,900.,uA[i].z),f=mix(uA[i].w,uB[i].w,clamp(t+jog/length(ba),0.,1.)),b=mix(uC[i].x,uC[i].y,t);
    float e=max(0.,d-w),k=d/w,h; bool fj=f<0.;
    if(fj)h=d<w?mix(f,2.,k*k*k*k):min(e*.07,shelf*.07)+2.+wall(max(0.,e-shelf),mix(430.,820.,nz),mix(1.5,2.6,nz));
    else h=f+7.*min(k*k,1.)+wall(e,mix(330.,600.,nz),mix(.8,1.7,nz));
    cap=smin(cap,h,30.);if(d<w*.75)outl=max(outl,fj?b:max(b,f+30.));}
  // intro corridor stays low; gentle ground around the launch site
  vec2 cq=max(abs(p-vec2(1500,12000))-vec2(4300,14300),0.);cap=smin(cap,820.+.75*length(cq),160.);
  cap=smin(cap,560.+.55*max(0.,length(p-vec2(-7000,-3000))-700.),120.);
  if(L<0.)outl=0.;
  return vec4(U,outl,cap,L);}
`;
const FETCH = `vec4 F(sampler2D t,ivec2 p){return texelFetch(t,clamp(p,ivec2(0),textureSize(t,0)-1),0);}
vec4 cub(float x){float x2=x*x,x3=x2*x;return vec4(1.-3.*x+3.*x2-x3,4.-6.*x2+3.*x3,1.+3.*x+3.*x2-3.*x3,x3)/6.;}
vec4 bic(sampler2D t,vec2 uv){vec2 p=uv*vec2(textureSize(t,0))-.5,i=floor(p),f=p-i;vec4 a=cub(f.x),b=cub(f.y),s=vec4(0);for(int y=0;y<4;y++)for(int x=0;x<4;x++)s+=a[x]*b[y]*F(t,ivec2(i)+ivec2(x-1,y-1));return s;}
`;

// Bicubic B-spline height, used by VS, normals and mirrored on the CPU (heightAt).
export const HEIGHT_GLSL = `uniform sampler2D uTH;const float TSIZE=${SIZE}.;
float hBS(vec2 w,float lod){float n=float(textureSize(uTH,0).x)*exp2(-lod);vec2 p=(w/TSIZE+.5)*n-.5,i=floor(p),f=p-i,f2=f*f,f3=f2*f;
  vec2 w0=(1.-3.*f+3.*f2-f3)/6.,w1=(4.-6.*f2+3.*f3)/6.,w3=f3/6.,w2=1.-w0-w1-w3,g0=w0+w1,g1=w2+w3,a=(i-.5+w1/g0+.0)/n,b=(i+1.5+w3/g1)/n;
  return g0.y*(g0.x*textureLod(uTH,vec2(a.x,a.y),lod).r+g1.x*textureLod(uTH,vec2(b.x,a.y),lod).r)+g1.y*(g0.x*textureLod(uTH,vec2(a.x,b.y),lod).r+g1.x*textureLod(uTH,vec2(b.x,b.y),lod).r);}
`;

export function createBaker(ctx) {
  const R = ctx.renderer, gl = ctx.gl, fl = !!gl.getExtension('OES_texture_float_linear');
  const NH = ctx.quality === 'low' ? 2048 : 4096, NM = 2048;
  const T = segs(TROUGHS, true), RV = segs(RIVERS), TR = [];
  const f32 = (n, o) => { const t = makeRT(n, n, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, ...o }); TR.push(t); return t; };
  const du = { uA: { value: T.A }, uB: { value: T.B }, uC: { value: T.C } };
  const sync = () => new Promise(res => { const s = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush(); const poll = () => { const r = gl.clientWaitSync(s, 0, 0); if (r === gl.TIMEOUT_EXPIRED) setTimeout(poll, 1); else { gl.deleteSync(s); res(); } }; setTimeout(poll, 0); });
  const mats = [], mk = (fs, u) => { const m = fsMaterial(COMMON + HEAD + FETCH + fs, { uN: { value: 0 }, ...u }); mats.push(m); return m; };
  const H = makeRT(NH, NH, { type: fl ? THREE.FloatType : THREE.HalfFloatType, format: THREE.RedFormat, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: true });
  const N = makeRT(NH, NH, { type: THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8 });
  const M = new THREE.WebGLArrayRenderTarget(NM, NM, 2, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, generateMipmaps: false, anisotropy: 4 });
  const mkL = () => makeRT(NM, NM, { type: THREE.UnsignedByteType, format: THREE.RGFormat, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: false, anisotropy: 4 });
  const L = [mkL(), mkL()];
  let flow = null, state = null, roadRT = null;

  async function shape(progress) {
    // design maps per level
    const dm = mk(DESIGN(T.n) + `layout(location=0) out vec4 o;void main(){o=design(wpos());}`, du);
    const init = mk(`uniform sampler2D tD;layout(location=0) out vec4 o;void main(){vec4 d=texelFetch(tD,ivec2(gl_FragCoord.xy),0);vec2 p=wpos();o=vec4(d.y>-9000.?d.y:200.*d.x+60.*h12(gl_FragCoord.xy),1.,8.,0.);}`, { tD: { value: null } });
    // Stream-power evolution (implicit in the receiver height). state = (h, drainage area, receiver index, incision)
    const spl = mk(`uniform sampler2D tS,tD;uniform float uDt,uUp,uTal,uFill;layout(location=0) out vec4 o;
      const ivec2 D[8]=ivec2[8](ivec2(1,0),ivec2(1,1),ivec2(0,1),ivec2(-1,1),ivec2(-1,0),ivec2(-1,-1),ivec2(0,-1),ivec2(1,-1));
      void main(){ivec2 p=ivec2(gl_FragCoord.xy);float dx=SIZE/uN;vec4 s=texelFetch(tS,p,0),d=texelFetch(tD,p,0);float A=dx*dx,best=0.,mt=1e9,mn=1e9,rec=8.;
        vec2 wp=wpos();float hard=gn(wp/3700.+5.)*.6+gn(wp/900.)*.4;
        for(int i=0;i<8;i++){vec4 q=F(tS,p+D[i]);float l=(i&1)==1?1.41421356*dx:dx;if(int(q.z+.5)==((i+4)&7))A+=q.y;
          float sl=(s.x-q.x)/l*(.72+.56*h13(vec3(gl_FragCoord.xy,float(i))));if(sl>best){best=sl;rec=float(i);}mt=min(mt,q.x+l*uTal*(1.+.45*hard));mn=min(mn,q.x);}
        float h=s.x;int r=int(s.z+.5);
        if(uUp>0.&&d.y>-9000.)h=d.y;
        else if(uUp==0.&&h<=0.)h=h;
        else{float up=uDt*uUp*d.x;if(r<8){float hr=F(tS,p+D[r]).x,l=(r&1)==1?1.41421356*dx:dx;if(hr<h){float e=uDt*pow(s.y,.45)/l*(1.-.55*hard);h=(h+up+e*hr)/(1.+e);}else h+=up;}else{h+=up;if(uFill>0.)h=max(h,mn+.02);}h=min(h,mt);}
        o=vec4(h,A,rec,s.w);}`, { tS: { value: null }, tD: { value: null }, uDt: { value: .3 }, uUp: { value: 170 }, uTal: { value: 1. }, uFill: { value: 0 } });
    const up = mk(`uniform sampler2D tS;uniform float uAmp;layout(location=0) out vec4 o;void main(){vec2 uv=gl_FragCoord.xy/uN;vec4 s=bic(tS,uv);float dx=SIZE/uN;vec2 p=wpos();float land=smoothstep(0.,40.,s.x);
      o=vec4(s.x+land*uAmp*dx*(gn(p/dx/3.1)+.6*gn(p/dx/1.7+9.)),F(tS,ivec2(gl_FragCoord.xy)/2).y*.25,8.,s.w);}`, { tS: { value: null }, uAmp: { value: .12 } });
    const carve = mk(`uniform sampler2D tS,tD;layout(location=0) out vec4 o;void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 s=texelFetch(tS,p,0),d=texelFetch(tD,p,0);vec2 w=wpos();
      float drown=85.*smoothstep(-6000.,9000.,w.y)*smoothstep(2500.,6500.,length(w-vec2(6500,5500)));float h=smin(s.x-drown*(1.-smoothstep(500.,900.,s.x)),d.z+45.*gn(w/700.),55.);
      if(d.w<0.)h=min(h,-3.-min(170.,-d.w*.055));else h=min(h,mix(h,max(d.z,h*.2),0.));
      if(d.z<0.)h=min(h,d.z);
      o=vec4(h,s.y,8.,0.);}`, { tS: { value: null }, tD: { value: null } });
    const cp = mk(`uniform sampler2D tS;layout(location=0) out vec4 o;void main(){o=texelFetch(tS,ivec2(gl_FragCoord.xy),0);}`, { tS: { value: null } });
    const run = (m, rt, n) => { m.uniforms.uN.value = n; runPass(R, m, rt); };
    let S = null, D = null;
    const level = async (n, iters, o) => {
      const a = f32(n), b = f32(n), d = f32(n); let c = [a, b]; run(dm, d, n); D = d;
      if (!S) { init.uniforms.tD.value = d.texture; run(init, a, n); } else if (S.width === n) { cp.uniforms.tS.value = S.texture; run(cp, a, n); S.dispose(); } else { up.uniforms.tS.value = S.texture; up.uniforms.uAmp.value = o.amp; run(up, a, n); S.dispose(); }
      if (o.carve) { carve.uniforms.tS.value = a.texture; carve.uniforms.tD.value = d.texture; run(carve, b, n); c = [b, a]; }
      const u = spl.uniforms; u.tD.value = d.texture; u.uUp.value = o.up; u.uTal.value = o.tal; u.uFill.value = o.fill || 0;
      for (let i = 0; i < iters; i++) { u.uDt.value = i < (o.warm || 0) ? 0 : o.dt; u.tS.value = c[0].texture; run(spl, c[1], n); c.reverse(); if (i % o.yield === o.yield - 1) await sync(); }
      S = c[0]; c[1].dispose(); return S;
    };
    await level(256, 1000, { up: 215, dt: .3, tal: .8, yield: 130 }); progress(.1);
    await level(512, 800, { up: 215, dt: .3, tal: 1., amp: .1, yield: 100 }); progress(.25);
    await level(1024, 420, { up: 215, dt: .3, tal: 1.15, amp: .14, warm: 170, yield: 40 }); progress(.35);
    await level(1024, 230, { up: 0, dt: .0016, tal: 1.6, carve: true, warm: 110, fill: 1, yield: 40 }); progress(.45);
    await level(2048, 220, { up: 0, dt: .0011, tal: 1.9, amp: .16, warm: 130, fill: 1, yield: 12 }); progress(.6);
    flow = S;
    // Talus: cliffs shed debris that comes to rest at the angle of repose. (rock h, area, debris thickness)
    const deb = mk(`uniform sampler2D tS;uniform float uProd;layout(location=0) out vec4 o;void main(){ivec2 p=ivec2(gl_FragCoord.xy);float dx=SIZE/uN;vec4 s=texelFetch(tS,p,0);float H=s.x+s.w,fl=0.,sl=0.;
      for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){if(i==0&&j==0)continue;vec4 q=F(tS,p+ivec2(i,j));float l=length(vec2(i,j))*dx,Hq=q.x+q.w,g=(Hq-H)/l,m=max(0.,abs(g)-.66)*l*.12;fl+=g>0.?min(m,q.w*.12):-min(m,s.w*.12);sl=max(sl,(s.x-q.x)/l);}
      float pr=uProd*smoothstep(.95,1.6,sl)*(.35+.65*smoothstep(-.3,.5,gn(wpos()/420.)));
      o=vec4(s.xy-vec2(pr,0),s.z,s.x<0.?0.:max(0.,s.w+fl+pr));}`, { tS: { value: null }, uProd: { value: .35 } });
    let a = f32(2048), b = f32(2048);
    const clr = mk(`uniform sampler2D tS;layout(location=0) out vec4 o;void main(){vec4 s=texelFetch(tS,ivec2(gl_FragCoord.xy),0);o=vec4(s.xyz,0.);}`, { tS: { value: flow.texture } }); run(clr, a, 2048);
    for (let i = 0; i < 90; i++) { deb.uniforms.uProd.value = i < 55 ? .5 : 0; deb.uniforms.tS.value = a.texture; run(deb, b, 2048); [a, b] = [b, a]; if (i % 15 === 14) await sync(); }
    b.dispose(); flow.dispose(); state = a; progress(.75);
    // inland water field: (signed distance to bank, level)
    const riv = mk(`uniform vec4 uRA[${RV.n}],uRB[${RV.n}];layout(location=0) out vec4 o;void main(){vec2 p=wpos(),q=warp(p);float m=smoothstep(5000.,7200.,p.x+abs(p.y-4400.)*.3);
      q+=mix(.3,1.,m)*(230.*vec2(gn(p/1250.+7.),gn(p/1250.+47.))+62.*vec2(gn(p/430.),gn(p/430.+9.))+9.*vec2(gn(p/110.),gn(p/110.+9.)));
      float bd=1e5,lv=0.;for(int i=0;i<${RV.n};i++){vec2 a=uRA[i].xy,ba=uRB[i].xy-a,pa=q-a;float t=clamp(dot(pa,ba)/dot(ba,ba),0.,1.),d=length(pa-ba*t)-mix(uRA[i].z,uRB[i].z,smoothstep(0.,1.,t));if(d<bd){bd=d;lv=mix(uRA[i].w,uRB[i].w,t);}}o=vec4(bd,lv,0,1);}`, { uRA: { value: RV.A }, uRB: { value: RV.B } });
    this.riv = f32(NM); run(riv, this.riv, NM);
    const q0 = TOWN.q0, q1 = TOWN.q1, ql = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]);
    // final height: gullies steered by the eroded slope, rock relief, rivers, town shelf
    const fin = mk(`uniform sampler2D tS,tR;uniform vec4 uQ;uniform float uQL;layout(location=0) out float o;
      vec2 stripes(vec2 p,vec2 dir){vec2 n=vec2(-dir.y,dir.x),acc=vec2(0),c=floor(p),f=p-c;for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 g=vec2(i,j),e=g+.25+.5*h22(c+g+71.)-f;float w=max(0.,1.-dot(e,e)/1.9);w*=w*w;float ph=dot(e,n)*6.2831853;acc+=w*vec2(cos(ph),sin(ph));}float l=length(acc);return acc/max(l,1e-4)*min(1.,2.*l);}
      float rdg(vec2 p){float a=.55,v=0.,w=1.;for(int i=0;i<5;i++){float r=1.-abs(gn(p));r*=r;v+=a*r*w;w=clamp(r*1.7,0.,1.);p=mat2(1.6,1.2,-1.2,1.6)*p+3.1;a*=.5;}return v;}
      float sv(vec2 uv){vec4 s=bic(tS,uv);return s.x+s.w;}
      void main(){vec2 uv=gl_FragCoord.xy/uN,p=wpos();vec4 s=bic(tS,uv);float h=s.x+s.w,e=1.5/2048.;
        vec2 g=vec2(sv(uv+vec2(e,0))-sv(uv-vec2(e,0)),sv(uv+vec2(0,e))-sv(uv-vec2(0,e)))/(2.*e*SIZE);float sl=length(g);
        float land=smoothstep(4.,60.,h),deb=smoothstep(1.,9.,s.w);
        // summits: undissected high ground is cut down to an alpine envelope of aretes, horns and cirques (~2100 m)
        if(h>500.){vec2 q=p/6400.+.28*vec2(gn(p/4100.+3.),gn(p/4100.+8.));float r=clamp((rdg(q)-.22)/.80,0.,1.2),r2=rdg(p/2300.+11.+.5*vec2(gn(p/1500.),gn(p/1500.+5.)));float E=610.+(1330.+520.*gn(p/15000.+2.))*pow(r,1.12)+430.*(r2-.5)*smoothstep(.1,.6,r);h=smin(h,E,110.);}
        // gullies
        vec2 dir=g;float amp=46.,wl=390.,mask=smoothstep(.16,.75,sl)*land*(1.-.75*deb),acc=0.;
        for(int i=0;i<4;i++){vec2 dn=dir/max(1e-4,length(dir)),w=stripes(p/wl+float(i)*13.7,dn),n=vec2(-dn.y,dn.x);acc+=amp*(w.x*.5-.2)*mask;dir+=amp*3.1/wl*.55*sign(w.y)*n*mask;mask*=smoothstep(-.1,.7,abs(w.y))*.6+.4;amp*=.47;wl*=.5;}
        h+=acc;
        // blocky relief on steep rock, soft hummocks elsewhere
        float rock=smoothstep(.55,1.15,sl)*land*(1.-deb),st=h/46.+.9*gn(p/600.);h+=rock*(8.*(smoothstep(.15,.85,fract(st))-fract(st))+8.*gn(p/95.)+5.*gn(p/47.));
        float crag=smoothstep(.18,.8,sl)*mix(.3,1.,smoothstep(150.,900.,h))*(1.-.8*deb)*(.5+.8*smoothstep(-.3,.6,gn(p/5200.+77.)));h+=crag*(95.*(rdg(p/760.+vec2(gn(p/900.),gn(p/900.+5.))*.4)-.52));
        h+=land*(1.-rock)*(2.2*gn(p/210.)+1.1*gn(p/83.));
        // skerries and shore: small rock islets where the sea is shallow
        if(h<25.)h+=(8.*gn(p/310.)+6.*gn(p/120.)+3.*gn(p/54.))*smoothstep(-26.,-2.,h)*smoothstep(3500.,5500.,length(p-vec2(5400,6000)));
        float belt=smoothstep(10500.,13500.,p.y)*(1.-smoothstep(17500.,23500.,p.y+2500.*gn(p/5000.)))*smoothstep(1200.,3600.,abs(p.x-2600.))*step(abs(p.x),46500.);
        if(belt>0.&&h<12.){float k=gfbm(p/2900.+41.,3)+.55*gfbm(p/640.+3.,4);h=max(h,mix(-60.,-16.+95.*k*smoothstep(-.1,.5,gn(p/7000.+12.)+.25)+3.*gn(p/70.),belt));}
        // inland water
        vec4 r=bic(tR,uv);float sd=r.x;if(sd<700.){float h0=h,lv=r.y,bank=lv+1.2+min(sd*.02,6.);h=mix(max(h,bank-1.),h,smoothstep(120.,700.,sd));h=mix(bank,h,smoothstep(20.,260.,sd));h=mix(lv,h,smoothstep(-2.,26.,sd));if(lv<.5&&sd<0.)h=min(h,-2.5);if(lv<4.)h=mix(min(h0,-1.5),h,smoothstep(-5.,.5,h0));}
        // town shelf along the quay
        vec2 qd=uQ.zw,ql=p-uQ.xy;float al=dot(ql,qd),in_=dot(ql,vec2(-qd.y,qd.x));
        float tw=(1.-smoothstep(0.,650.,max(max(-al,al-uQL),0.)))*(1.-smoothstep(650.,1700.,in_))*smoothstep(-700.,-240.,in_);
        float sh=in_>0.?3.4+max(0.,in_-90.)*.042+3.*gn(p/300.)*smoothstep(150.,500.,in_):-9.;
        float rv=smoothstep(10.,140.,sd);
        h=mix(h,sh,tw*(in_<30.?1.:rv));
        o=h;}`, { tS: { value: state.texture }, tR: { value: this.riv.texture }, uQ: { value: new THREE.Vector4(q0[0], q0[1], (q1[0] - q0[0]) / ql, (q1[1] - q0[1]) / ql) }, uQL: { value: ql } });
    run(fin, H, NH); await sync(); progress(.82);
    const nm = mk(HEIGHT_GLSL + `layout(location=0) out vec4 o;float g(int x,int y){return texelFetch(uTH,clamp(ivec2(gl_FragCoord.xy)+ivec2(x,y),ivec2(0),textureSize(uTH,0)-1),0).r;}
      void main(){float dx=SIZE/uN,a=g(-1,-1),b=g(0,-1),c=g(1,-1),d=g(-1,0),e=g(1,0),f=g(-1,1),h=g(0,1),i=g(1,1),m=g(0,0);vec2 uv=gl_FragCoord.xy/uN;
        vec2 s=vec2((c-a+i-f)+4.*(e-d),(f-a+i-c)+4.*(h-b))/(12.*dx);if(m<0.)s*=0.;vec3 n=normalize(vec3(-s.x,1.,-s.y));
        float cv=(textureLod(uTH,uv,2.).r-m)/60.+(textureLod(uTH,uv,4.).r-m)/260.;o=vec4(n*.5+.5,clamp(.5+.5*cv,0.,1.));}`, { uTH: { value: H.texture } });
    run(nm, N, NH); await sync(); progress(.86);
  }

  // CPU copy, packed 4 heights per RGBA32F pixel so any implementation can read it back.
  async function readback() {
    const w = NH / 4, rows = 512, pk = makeRT(w, rows, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), out = new Uint16Array(NH * NH), buf = new Float32Array(w * rows * 4);
    const m = mk(`uniform sampler2D tH;uniform int uY;layout(location=0) out vec4 o;void main(){ivec2 p=ivec2(gl_FragCoord.xy);p.y+=uY;p.x*=4;o=vec4(texelFetch(tH,p,0).r,texelFetch(tH,p+ivec2(1,0),0).r,texelFetch(tH,p+ivec2(2,0),0).r,texelFetch(tH,p+ivec2(3,0),0).r);}`, { tH: { value: H.texture }, uY: { value: 0 } });
    for (let y = 0; y < NH; y += rows) { m.uniforms.uY.value = y; runPass(R, m, pk); await R.readRenderTargetPixelsAsync(pk, 0, 0, w, rows, buf); for (let i = 0, o = y * NH, n = buf.length; i < n; i++) out[o + i] = Math.max(0, Math.min(65535, (buf[i] + 400) * 20 + .5)); }
    pk.dispose(); return { data: out, n: NH };
  }

  // 1024^2 byte map of inland water (for road routing), and per-tile max forest density (for tree culling)
  async function readBytes(fs, un, n) { const rt = makeRT(n, n, { type: THREE.UnsignedByteType }), m = mk(fs, un); m.uniforms.uN.value = n; runPass(R, m, rt); const b = new Uint8Array(n * n * 4), o = new Uint8Array(n * n); await R.readRenderTargetPixelsAsync(rt, 0, 0, n, n, b); for (let i = 0; i < o.length; i++) o[i] = b[i * 4]; rt.dispose(); return { data: o, n }; }
  function wetMap() { return readBytes(`uniform sampler2D tR;layout(location=0) out vec4 o;void main(){o=vec4(1.-smoothstep(6.,14.,F(tR,ivec2(gl_FragCoord.xy)*2).x));}`, { tR: { value: this.riv.texture } }, 1024); }
  async function tileInfo(T) { const off = Math.round(SIZE / 2 / T), n = off * 2, r = await readBytes(`precision highp sampler2DArray;uniform sampler2DArray tM;uniform float uT,uO;layout(location=0) out vec4 o;void main(){float m=0.;for(int j=0;j<4;j++)for(int i=0;i<4;i++){vec2 p=(floor(gl_FragCoord.xy)-uO+(vec2(i,j)+.5)/4.)*uT;m=max(m,textureLod(tM,vec3(p/SIZE+.5,0.),0.).g);}o=vec4(m);}`, { tM: { value: M.texture }, uT: { value: T }, uO: { value: off } }, n); r.off = off; return r; }

  // Masks. roads: RT with 1-d/64m in r.
  async function masks(roads) {
    roadRT = roads;
    const mm = mk(HEIGHT_GLSL + `uniform sampler2D tS,tR,tRoad;uniform int uLayer;uniform vec4 uQ;uniform float uQL;layout(location=0) out vec4 o;
      float skyv(vec2 uv,float h0){float s=0.;for(int k=0;k<14;k++){float a=(float(k)+.5)*.4487990,m=0.;vec2 d=vec2(cos(a),sin(a))/SIZE;for(int i=1;i<=9;i++){float r=26.*exp2(float(i)*.95);m=max(m,(textureLod(uTH,uv+d*r,max(0.,float(i)*.8-1.5)).r-h0)/r);}s+=1./(1.+m*m);}return s/14.;}
      void main(){vec2 uv=gl_FragCoord.xy/uN,p=wpos();float h=textureLod(uTH,uv,1.).r;vec4 s=bic(tS,uv),r=texture(tR,uv);float dx=SIZE/uN;
        vec2 e=vec2(dx*1.5,0);vec2 g=vec2(hBS(p+e.xy,1.)-hBS(p-e.xy,1.),hBS(p+e.yx,1.)-hBS(p-e.yx,1.))/(3.*dx);float sl=length(g);
        float fl=clamp(log2(max(1.,s.y/(dx*dx)))/15.,0.,1.);
        vec2 ql=p-uQ.xy;float al=dot(ql,uQ.zw),in_=dot(ql,vec2(-uQ.w,uQ.z));
        float town=(1.-smoothstep(-60.,220.,max(-al,al-uQL)))*smoothstep(-60.,0.,in_)*(1.-smoothstep(560.,900.,in_+160.*gn(p/300.)));
        float road=texture(tRoad,uv).r;
        // farmland on low flat ground near settlements and roads
        float flat_=1.-smoothstep(.07,.17,sl),farm=flat_*smoothstep(1.5,5.,h)*(1.-smoothstep(110.,190.,h))*smoothstep(-.12,.2,gn(p/1500.+3.)+1.1*smoothstep(6000.,2000.,length(p-vec2(7600,5300)))+.2*road)*(1.-town)*smoothstep(15.,60.,r.x);
        if(uLayer==0){
          float tl=560.+130.*gn(p/4200.)+90.*gn(p/900.)+60.*g.y/max(.3,sl);           // treeline, higher on south faces
          float f=1.-smoothstep(tl-190.,tl+30.,h);f*=1.-smoothstep(.95,1.35,sl+.3*gn(p/170.));f*=smoothstep(2.,9.,h);
          float cl=gfbm(p/900.+60.,4)+.45*gn(p/230.);f*=smoothstep(-.62,-.2,cl+.35*fl+.25*smoothstep(0.,.35,sl));
          f*=smoothstep(12500.,8500.,p.y+2500.*gn(p/3000.))*.75+.25;
          // clear-cuts: rectangular blocks in the forestry belt
          vec2 cc=mat2(.8,.6,-.6,.8)*p/420.,ci=floor(cc);cc+=.35*vec2(gn(p/300.),gn(p/300.+9.));ci=floor(cc);float cut=step(.95,h12(ci+3.))*smoothstep(.5,.42,abs(fract(cc.x)-.5))*smoothstep(.5,.4,abs(fract(cc.y)-.5))*(1.-smoothstep(.3,.5,sl));f*=1.-.9*cut;
          f=mix(f,.30+.16*gn(p/90.),town);f*=(1.-farm)*smoothstep(8.,45.,r.x)*(1.-smoothstep(.70,.85,road));
          float scree=smoothstep(1.2,9.,s.w)*smoothstep(.35,.55,sl)*(1.-.0*fl);
          o=vec4(fl,f,skyv(uv,hBS(p,0.)+1.5),scree);
        }else o=vec4(clamp(.5+r.x/256.,0.,1.),road,farm,town);}`, { uTH: { value: H.texture }, tS: { value: state.texture }, tR: { value: this.riv.texture }, tRoad: { value: roads.texture }, uLayer: { value: 0 }, uQ: { value: new THREE.Vector4(TOWN.q0[0], TOWN.q0[1], 0, 0) }, uQL: { value: 0 } });
    const q0 = TOWN.q0, q1 = TOWN.q1, ql = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]); mm.uniforms.uQ.value.set(q0[0], q0[1], (q1[0] - q0[0]) / ql, (q1[1] - q0[1]) / ql); mm.uniforms.uQL.value = ql;
    mm.uniforms.uN.value = NM; this.riv.texture.minFilter = this.riv.texture.magFilter = THREE.NearestFilter;
    runPass(R, mm, M, 0); mm.uniforms.uLayer.value = 1; M.texture.generateMipmaps = true; runPass(R, mm, M, 1); await sync();
    for (const t of TR) t.dispose(); roads.dispose();
  }

  // Sun shadow (r) and thermal load (g), striped over frames. dirs: current key + four earlier sun positions for the thermal memory.
  const lm = mk(HEIGHT_GLSL + `uniform vec3 uKey,uHist[4];uniform vec4 uHW;uniform sampler2D tN;layout(location=0) out vec4 o;
    float sh(vec2 uv,float h0,vec3 d,int n,float soft){float te=d.y/max(1e-3,length(d.xz)),c=1e3;vec2 a=normalize(d.xz+1e-5)/SIZE;float mx=min(26000.,2300./max(te,.02));
      for(int i=1;i<=n;i++){float q=float(i)/float(n),s=22.+mx*q*q;c=min(c,(h0+s*te-textureLod(uTH,uv+a*s,clamp(log2(mx*2.*q/float(n)/23.)-1.,0.,5.)).r)/s);if(c<-soft)break;}return smoothstep(-soft,soft,c);}
    void main(){vec2 uv=gl_FragCoord.xy/uN;float h0=max(0.,textureLod(uTH,uv,.5).r)+2.;vec3 n=normalize(texture(tN,uv).xyz*2.-1.);
      float t=0.;for(int i=0;i<4;i++)if(uHW[i]>0.)t+=uHW[i]*max(0.,dot(n,uHist[i]))*sh(uv,h0,uHist[i],14,.03);
      o=vec4(sh(uv,h0,uKey,56,.0075),t,0,1);}`, { uTH: { value: H.texture }, tN: { value: N.texture }, uKey: { value: new THREE.Vector3(0, 1, 0) }, uHist: { value: [0, 1, 2, 3].map(() => new THREE.Vector3()) }, uHW: { value: new THREE.Vector4() } });
  lm.uniforms.uN.value = NM;
  // renders stripe i of n into L[target]
  function lightStripe(target, i, n) {
    const rt = L[target], y0 = Math.floor(NM * i / n), y1 = Math.floor(NM * (i + 1) / n);
    rt.scissorTest = true; rt.scissor.set(0, y0, NM, y1 - y0); rt.texture.generateMipmaps = i === n - 1; runPass(R, lm, rt);
  }
  return { H, N, M, L, NH, shape, readback, masks, wetMap, tileInfo, lm, lightStripe, sync, mk };
}
