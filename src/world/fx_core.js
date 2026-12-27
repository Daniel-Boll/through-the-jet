// fx_core: immediate-mode volumetric primitives, drawn sorted in ONE instanced draw call.
//  tube : analytic line integral of a tapered Gaussian cylinder between two mitred planes. Optical depths of neighbouring segments add up exactly, so a
//         trail has no seams, is correct end-on (looking along it) and from the inside.
//  puff : short raymarch through a noise-eroded sphere (smoke, fire, spray, dust).   glow : HDR sprite.   shell : thin shock sphere.
// All positions handed in are WORLD positions; they are made camera-relative in double precision before upload.
import * as THREE from 'three';
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
import { ATMO_GLSL } from './atmosphere.js';

const F = 28; // floats per instance
export const TUBE = 0, PUFF = 1, GLOW = 2, SHELL = 3;

// 64^3 tiling noise: r = gradient-like value fbm, g = inverted Worley fbm (billows)
export function makeNoise3D(N = 64) {
  const out = new Uint8Array(N * N * N * 2); let s = 1234567; const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const acc = new Float32Array(N * N * N), wor = new Float32Array(N * N * N);
  let amp = .5; for (const P of [4, 8, 16, 32]) {
    const L = new Float32Array(P * P * P); for (let i = 0; i < L.length; i++) L[i] = rnd();
    const i0 = new Int32Array(N), i1 = new Int32Array(N), w = new Float32Array(N);
    for (let i = 0; i < N; i++) { const x = i / N * P, a = x | 0, f = x - a; i0[i] = a; i1[i] = (a + 1) % P; w[i] = f * f * (3 - 2 * f); }
    for (let z = 0, k = 0; z < N; z++) for (let y = 0; y < N; y++) {
      const a = (i0[z] * P + i0[y]) * P, b = (i0[z] * P + i1[y]) * P, c = (i1[z] * P + i0[y]) * P, d = (i1[z] * P + i1[y]) * P, wy = w[y], wz = w[z];
      for (let x = 0; x < N; x++, k++) { const p = i0[x], q = i1[x], wx = w[x];
        const e = L[a + p] + (L[a + q] - L[a + p]) * wx, f = L[b + p] + (L[b + q] - L[b + p]) * wx, g = L[c + p] + (L[c + q] - L[c + p]) * wx, h = L[d + p] + (L[d + q] - L[d + p]) * wx;
        const m = e + (f - e) * wy, n = g + (h - g) * wy; acc[k] += (m + (n - m) * wz) * amp; }
    } amp *= .5; }
  for (const [P, A] of [[5, .65], [11, .35]]) {
    const L = new Float32Array(P * P * P * 3); for (let i = 0; i < L.length; i++) L[i] = rnd();
    for (let z = 0, k = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, k++) {
      const fx = x / N * P, fy = y / N * P, fz = z / N * P, cx = fx | 0, cy = fy | 0, cz = fz | 0, sx = fx - cx > .5 ? 0 : -1, sy = fy - cy > .5 ? 0 : -1, sz = fz - cz > .5 ? 0 : -1; let m = 1;
      for (let a = sz; a < sz + 2; a++) for (let b = sy; b < sy + 2; b++) for (let c = sx; c < sx + 2; c++) {
        const i = (((cz + a + P) % P) * P + (cy + b + P) % P) * P + (cx + c + P) % P, dx = cx + c + .15 + .7 * L[i * 3] - fx, dy = cy + b + .15 + .7 * L[i * 3 + 1] - fy, dz = cz + a + .15 + .7 * L[i * 3 + 2] - fz, d = dx * dx + dy * dy + dz * dz; if (d < m) m = d; }
      wor[k] += (1 - Math.sqrt(m)) * A; } }
  for (let i = 0; i < acc.length; i++) { out[i * 2] = Math.max(0, Math.min(255, ((acc[i] / .9375 - .5) * 1.75 + .5) * 255)); out[i * 2 + 1] = Math.max(0, Math.min(255, (wor[i] - .2) * 1.45 * 255)); }
  const t = new THREE.Data3DTexture(out, N, N, N); t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType; t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

export const FX_BLEND = { transparent: true, depthWrite: false, depthTest: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor };

const VERT = PRECISION + COMMON + ATMO_GLSL + `
in vec4 iA,iB,iC,iD,iE,iF,iG;
flat out vec4 vA,vB,vC,vD,vE,vF,vG,vT,vI;out vec3 vP;flat out vec3 vKey,vAT,vAB,vDyn,vDyn1;
uniform vec4 uLp[4];uniform vec3 uLc[4];
void main(){
  vA=iA;vB=iB;vC=iC;vD=iD;vE=iE;vF=iF;vG=iG;vec2 c=position.xy;vec3 mid;
  if(iE.w<.5){ // tube: oriented rectangle in the tangent plane of the mean direction
    vec3 M=normalize(normalize(iA.xyz)+normalize(iB.xyz));float d0=max(dot(iA.xyz,M),.5),d1=max(dot(iB.xyz,M),.5);
    vec3 a=iA.xyz/d0-M,b=iB.xyz/d1-M,u=b-a;float l=length(u);u=l>1e-6?u/l:normalize(cross(M,abs(M.y)<.9?vec3(0,1,0):vec3(1,0,0)));vec3 w=cross(M,u);
    float r0=3.05*iA.w/d0,r1=3.05*iB.w/d1,x0=dot(a,u),x1=dot(b,u),lo=min(x0-r0,x1-r1),hi=max(x0+r0,x1+r1);
    float y=dot((a+b)*.5,w);vec3 t=M+u*(c.x<0.?lo:hi)+w*(y+c.y*max(r0,r1));vP=t*max(c.x<0.?d0-min(2.5*iA.w,d0*.5):d1-min(2.5*iB.w,d1*.5),3.4);mid=(iA.xyz+iB.xyz)*.5;
  } else { // facing disc, enlarged for the perspective of a near sphere
    float d=length(iA.xyz),R=iA.w*(iE.w<1.5?2.:1.);vec3 M=iA.xyz/max(d,1e-3),u=normalize(cross(M,abs(M.y)<.95?vec3(0,1,0):vec3(1,0,0))),w=cross(u,M);
    float k=iE.w>1.5&&iE.w<2.5?1.:1./sqrt(max(1.-R*R/(d*d),.12));vP=iA.xyz+(u*c.x+w*c.y)*R*k;if(iE.w<1.5)vP*=max(1.-.35*R/d,.4);mid=iA.xyz;
  }
  vec3 wp=mid+cameraPosition;vec3 ins=atmoApply(vec3(0),wp);vT=vec4(atmoApply(vec3(1),wp)-ins,0.);vI=vec4(ins,heatApply(0.,mid));vT.w=heatApply(1.,mid)-vI.w;
  vKey=atmoKeyLight(wp)*cloudShadow(wp)/PI;vAT=atmoAmbient(vec3(0,1,0));vAB=atmoAmbient(vec3(0,-1,0));
  vDyn=vDyn1=vec3(0);bool tb=iE.w<.5;for(int i=0;i<4;i++){float r2=uLp[i].w*uLp[i].w;vec3 q=uLp[i].xyz-(tb?iA.xyz:mid);vDyn+=uLc[i]/(1.+dot(q,q)/r2);if(tb){q=uLp[i].xyz-iB.xyz;vDyn1+=uLc[i]/(1.+dot(q,q)/r2);}}
  gl_Position=projectionMatrix*vec4(mat3(viewMatrix)*vP,1.);
}`;

const FRAG = PRECISION + OUT + COMMON + `
flat in vec4 vA,vB,vC,vD,vE,vF,vG,vT,vI;in vec3 vP;flat in vec3 vKey,vAT,vAB,vDyn,vDyn1;uniform float uNight;
uniform sampler3D uNoise;uniform vec3 uKeyDir,uNO;uniform float uPix,uTime;
float hg(float c,float g){float k=1.+g*g-2.*g*c;return (1.-g*g)/(k*sqrt(k));}
float erf1(float x){float a=abs(x);if(a<.08)return x*1.1284*(1.-a*a*.333);float q=x*x,r=.147*q;return sign(x)*sqrt(1.-exp(-q*(1.27324+r)/(1.+r)));}
vec2 nz(vec3 p,float f,float px){return textureLod(uNoise,p*f,max(log2(px*f*64.),0.)).rg;}
// noise whose feature size follows s (metres) without ever sliding: cross-fades fixed octaves
float zoomNoise(vec3 p,float s,float px){float l=log2(max(s,.06)),k=floor(l),f=l-k,b=exp2(-k)*.25;vec2 a=nz(p,b*2.,px),c=nz(p,b,px),d=nz(p,b*.5,px);
  vec2 n=mix(a*.45+c*.55,c*.45+d*.55,f);return n.r*.45+n.g*.55;}
vec3 fire(float x){x=max(x,0.);return vec3(1.,.36,.07)*x+vec3(.3,.5,.22)*x*x+vec3(.02,.12,.32)*x*x*x;}
void main(){
  vec3 D=normalize(vP),S=uKeyDir;float mu=dot(D,S);vec3 col=vec3(0),em=vec3(0);float al=0.,hEm=0.,heat=vF.w,dist=0.;
  float phThin=hg(mu,.62)*.62+hg(mu,-.25)*.38;
  if(vE.w<.5){
    vec3 A=vB.xyz-vA.xyz;float L=length(A);A/=max(L,1e-4);float b=dot(D,A),den=max(1.-b*b,1e-4),sn=sqrt(den);
    vec3 nr=cross(D,A);nr/=max(length(nr),1e-5);float off=-dot(vA.xyz,nr);float t0=(dot(vA.xyz,D)-dot(vA.xyz,A)*b)/den;
    float a0=dot(D,vC.xyz),a1=dot(D,vD.xyz);a0=abs(a0)<1e-5?1e-5:a0;a1=abs(a1)<1e-5?1e-5:a1;float p0=dot(vA.xyz,vC.xyz)/a0,p1=dot(vB.xyz,vD.xyz)/a1,lo=0.,hi=1e7;
    if(a0>0.)lo=max(lo,p0);else hi=min(hi,p0);if(a1>0.)hi=min(hi,p1);else lo=max(lo,p1);
    if(hi<=lo)discard;
    float tm=clamp(t0,lo,hi),f=sat(dot(tm*D-vA.xyz,A)/max(L,1e-4)),sg=mix(vA.w,vB.w,f),dn=mix(vC.w,vD.w,f);
    float r2=off*off/(sg*sg),win=sat(1.-r2/9.3);if(win<=0.)discard;
    float k=.70711*sn/sg,I=sg*1.2533/sn*max(erf1((hi-t0)*k)-erf1((lo-t0)*k),0.);dist=tm;
    float px=tm*uPix,nn=.5,nl=.5;vec3 q=uNO+tm*D;float r=sqrt(r2),er=vG.w;
    if(er>.001){vec3 vp=-(D-A*b)/sn;vec3 s=q+vp*sg*sqrt(max(1.-r2*.3,0.))*.9;nn=zoomNoise(s,sg*1.5,px);nl=zoomNoise(s+S*sg*.55,sg*1.5,px);}
    float shp=mix(1.,smoothstep(er*(.18+.2*r),er*(.18+.2*r)+.42,nn)*1.55,sat(er*1.6));
    float g=exp(-.5*r2)*win,tau=dn*I*g*shp*smoothstep(1.5,1.5+2.5*sg,tm);tau*=smoothstep(0.,1.2*sg+.4,tm*D.y-vG.x+sg*.6);
    al=1.-exp(-tau);
    // cylinder-like lighting: normal of the visible surface, sun optical depth through the cord, noise self shadow
    float h=sqrt(max(1.-r2*.32,0.));vec3 vp=-(D-A*b)/sn,N=nr*(off/sg*.566)+vp*h;float nl2=dot(N,S),tc=dn*sg*2.5*mix(1.,.8,er);
    float sh=mix(1.,smoothstep(-.75,.95,nl2),1.-exp(-tc*.8))*exp(-max(nl-nn+.02,0.)*er*min(tc,3.)*2.2);
    float ph=mix(1.,phThin,exp(-tau*1.1));
    vec3 amb=mix(vAB,vAT,.5+.5*N.y)*mix(1.,.72+.5*nn,er);
    col=vE.rgb*(vKey*sh*ph*vG.z+amb+mix(vDyn,vDyn1,f)*.32);
    float ce=exp(-1.6*r2)*win,ee=min(I/(sg*2.5066),3.)*smoothstep(1.5,4.,tm)*(1.-.45*f*step(.5,vG.y));em=vF.rgb*(ce+.18*g*g)*ee;hEm=step(1e-3,vF.r)*heat*sat(1.5*g*ee);
    al=max(al,sat(luma(em)*.04)*g);
  } else if(vE.w<1.5){
    vec3 C=vA.xyz;float R=vA.w*2.,b=dot(C,D),q=dot(C,C)-b*b;if(q>=R*R)discard;float h=sqrt(R*R-q),ta=max(b-h,1.),tb=b+h;if(tb<=ta)discard;
    float px=b*uPix,ds=(tb-ta)*.1666667,T=1.,er=vG.w,fr=.33/vA.w,cf=smoothstep(.6,1.6,b/R);vec3 rot=vB.xyz;dist=max(b-h*.5,1.);
    float ca=cos(vB.w),sa=sin(vB.w);mat3 M=mat3(ca,sa*.6,sa*.8,-sa*.6,.64+.36*ca,(ca-1.)*.48,-sa*.8,(ca-1.)*.48,.36+.64*ca);vec3 Sl=M*S;float hs=0.,ws=0.;
    for(int i=0;i<6;i++){vec3 p=(ta+ds*(float(i)+.5))*D-C;float r2=dot(p,p)/(R*R);if(r2>=1.)continue;vec3 l=M*p;
      vec2 a=nz(l+rot*R,fr*.36,px),c=nz(l+rot.zxy*R,fr*.95,px);float n=a.g*.5+a.r*.22+c.g*.28;
      float dd=sat((1.-r2)*1.7-er*(1.-n)*2.1);if(dd<=0.)continue;
      vec3 ls=l+Sl*R*.34;float rs=min(dot(ls,ls)/(R*R),1.);vec2 e=nz(ls+rot*R,fr*.36,px);float dl=sat((1.-rs)*1.7-er*(1.-(e.g*.6+e.r*.4))*2.1);
      float gy=(p.y+C.y)-vG.x;dd*=smoothstep(0.,R*.45,gy)*cf*vC.w;float st=1.-exp(-dd*ds),occ=exp(-dl*vC.w*R*.55);
      vec3 li=vE.rgb*(vKey*(occ*.86+.14)*mix(1.,phThin,.35*occ)*vG.z+mix(vAB,vAT,sat(.5+.5*p.y/R))*(.55+.45*occ)+vDyn*.32);
      if(vF.r>1e-3){float te=sat(vF.g*(1.55-.9*r2)*(.35+1.1*n)-.32*(1.-vF.g));li=li*(1.-.7*te)+fire(te*te*1.35)*vF.r*mix(1.,.22,uNight);hs+=T*st*mix(heat,4.,te);}else hs+=T*st*heat;
      col+=T*st*li;ws+=T*st;T*=1.-st;if(T<.02)break;}
    al=1.-T;if(al<.002)discard;col/=max(ws,1e-3);heat=hs/max(ws,1e-3);
  } else if(vE.w<2.5){
    vec3 q=vP-vA.xyz;float r=length(q)/vA.w;if(r>=1.)discard;float w=(1.-r*r);w*=w;float c=vG.y; // c = core size (fraction)
    float core=exp(-r*r/(c*c))*w,halo=pow(c*c/(r*r+c*c),1.35)*w;float gy=smoothstep(-.1*vA.w,.15*vA.w,vP.y-vG.x);
    float uh=mix(1.,.09,uNight);em=vF.rgb*(core*mix(uh,1.,step(1e-4,vG.z))+halo*.22*uh)*gy;hEm=heat*sat(core*1.4+halo*.35)*gy;al=sat(core*vG.z)*gy;dist=length(vA.xyz);col=vec3(0);
  } else {
    vec3 C=vA.xyz;float R=vA.w,b=dot(C,D),q=sqrt(max(dot(C,C)-b*b,0.))/R;if(q>=1.)discard;float th=vG.y,in2=(1.-th)*(1.-th);
    float path=(sqrt(max(1.-q*q,0.))-sqrt(max(in2-q*q,0.)))/sqrt(1.-in2);al=vC.w*path*path*smoothstep(1.,1.-th*.5,q);col=vec3(.9)*(vKey*phThin+vAT);dist=max(b,1.);
  }
  vec3 o=(col*vT.rgb+vI.rgb)*al+em*vT.rgb;oColor=vec4(min(o,vec3(400.)),al);
  oData=vec4((heat*vT.w+vI.w)*al*step(vE.w,1.5)+max(hEm-heat*al*step(vE.w,.5)*.6,0.)*vT.w,dist*.001*al,0.,al);
}`;

export function createFxCore(ctx, MAX) {
  const src = new Float32Array(MAX * F), key = new Uint32Array(MAX), ord = new Uint32Array(MAX), tmp = new Uint32Array(MAX), cnt = new Uint32Array(256);
  const ib = new THREE.InstancedInterleavedBuffer(new Float32Array(MAX * F), F, 1); ib.setUsage(THREE.DynamicDrawUsage); const dst = ib.array;
  const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
  'ABCDEFG'.split('').forEach((c, i) => g.setAttribute('i' + c, new THREE.InterleavedBufferAttribute(ib, 4, i * 4)));
  const noise = makeNoise3D(), lp = [0, 1, 2, 3].map(() => new THREE.Vector4(0, 0, 0, 1)), lc = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const U = { ...ctx.U, uNoise: { value: noise }, uNO: { value: new THREE.Vector3() }, uPix: { value: .001 }, uLp: { value: lp }, uLc: { value: lc } };
  const mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: FRAG, uniforms: U, side: THREE.DoubleSide, ...FX_BLEND });
  const mesh = new THREE.Mesh(g, mat); mesh.frustumCulled = false; mesh.renderOrder = 2000; mesh.matrixAutoUpdate = false; ctx.worldScene.add(mesh); g.instanceCount = 0;
  let n = 0, cx = 0, cy = 0, cz = 0, fx = 0, fy = 0, fz = 0, rx = 0, ry = 0, rz = 0, ux = 0, uy = 0, uz = 0, tx = 1, ty = 1, sx = 1, sy = 1, nl = 0; const lw = new Float32Array(4), drift = new THREE.Vector3();
  const vis = (x, y, z, r) => { const d = x * fx + y * fy + z * fz; if (d < -r) return false; const m = Math.max(d, 0); return Math.abs(x * rx + y * ry + z * rz) < m * tx + r * sx && Math.abs(x * ux + y * uy + z * uz) < m * ty + r * sy; };
  const api = {
    mesh, noise, U, pix: .001, count: 0, time: 0,
    begin(dt) {
      const c = ctx.worldCamera, e = c.matrixWorld.elements; n = 0; nl = 0; lw.fill(0); for (let i = 0; i < 4; i++) lc[i].set(0, 0, 0);
      cx = c.position.x; cy = c.position.y; cz = c.position.z; rx = e[0]; ry = e[1]; rz = e[2]; ux = e[4]; uy = e[5]; uz = e[6]; fx = -e[8]; fy = -e[9]; fz = -e[10];
      ty = Math.tan(c.fov * Math.PI / 360); tx = ty * c.aspect; sx = Math.hypot(1, tx); sy = Math.hypot(1, ty); api.pix = U.uPix.value = 2 * ty / Math.max(1, ctx.size.y);
      drift.addScaledVector(ctx.env.wind, dt); const m = v => ((v % 4096) + 4096) % 4096; U.uNO.value.set(m(cx - drift.x), m(cy - drift.y), m(cz - drift.z));
    },
    // light sources (plumes, flares, fireballs) that illuminate smoke; keeps the 4 strongest. range = distance of half brightness
    light(x, y, z, r, g_, b, range) { const p = (r + g_ + b) * range * range / (1 + ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) * 1e-6); let i = nl < 4 ? nl++ : 0; if (nl === 4 && lw[i] > 0) for (let k = 1; k < 4; k++) if (lw[k] < lw[i]) i = k; if (p < lw[i]) return; lw[i] = p; lp[i].set(x - cx, y - cy, z - cz, range); lc[i].set(r, g_, b); },
    tube(x0, y0, z0, s0, d0, x1, y1, z1, s1, d1, n0x, n0y, n0z, n1x, n1y, n1z, r, g_, b, er, eg, eb, heat, gnd, occ, erode, taper) {
      if (n >= MAX) return; x0 -= cx; y0 -= cy; z0 -= cz; x1 -= cx; y1 -= cy; z1 -= cz; let a = x0 * fx + y0 * fy + z0 * fz, c = x1 * fx + y1 * fy + z1 * fz; const N = 2.5; if (a < N && c < N) return;
      const mr = 3 * Math.max(s0, s1), hl = .5 * Math.hypot(x1 - x0, y1 - y0, z1 - z0); if (!vis((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, mr + hl)) return;
      if (a < N) { const t = (N - a) / (c - a); x0 += (x1 - x0) * t; y0 += (y1 - y0) * t; z0 += (z1 - z0) * t; s0 += (s1 - s0) * t; d0 += (d1 - d0) * t; n0x = fx; n0y = fy; n0z = fz; if (n0x * (x1 - x0) + n0y * (y1 - y0) + n0z * (z1 - z0) < 0) { n0x = -fx; n0y = -fy; n0z = -fz; } }
      else if (c < N) { const t = (N - c) / (a - c); x1 += (x0 - x1) * t; y1 += (y0 - y1) * t; z1 += (z0 - z1) * t; s1 += (s0 - s1) * t; d1 += (d0 - d1) * t; n1x = fx; n1y = fy; n1z = fz; if (n1x * (x1 - x0) + n1y * (y1 - y0) + n1z * (z1 - z0) < 0) { n1x = -fx; n1y = -fy; n1z = -fz; } }
      // never thinner than ~0.7 px: widen and thin out instead, so distant trails do not shimmer
      const l0 = Math.hypot(x0, y0, z0), l1 = Math.hypot(x1, y1, z1), m0 = l0 * api.pix * .7, m1 = l1 * api.pix * .7; let e = 1; if (s0 < m0) { const k = s0 / m0; d0 *= k * k; e = k; s0 = m0; } if (s1 < m1) { const k = s1 / m1; d1 *= k * k; e = Math.min(e, k); s1 = m1; }
      const o = n * F; src[o] = x0; src[o + 1] = y0; src[o + 2] = z0; src[o + 3] = s0; src[o + 4] = x1; src[o + 5] = y1; src[o + 6] = z1; src[o + 7] = s1; src[o + 8] = n0x; src[o + 9] = n0y; src[o + 10] = n0z; src[o + 11] = d0; src[o + 12] = n1x; src[o + 13] = n1y; src[o + 14] = n1z; src[o + 15] = d1;
      src[o + 16] = r; src[o + 17] = g_; src[o + 18] = b; src[o + 19] = TUBE; src[o + 20] = er * e; src[o + 21] = eg * e; src[o + 22] = eb * e; src[o + 23] = heat; src[o + 24] = gnd - cy; src[o + 25] = taper || 0; src[o + 26] = occ; src[o + 27] = erode; key[n++] = Math.min(65535, (l0 + l1) * .5 < 1 ? 0 : Math.log2((l0 + l1) * .5) * 3600);
    },
    // fireI = peak radiance of flames, fireT 0..1 = temperature/amount of flame
    puff(x, y, z, sig, dens, r, g_, b, fireI, fireT, heat, gnd, occ, erode, seed, spin) {
      if (n >= MAX) return; x -= cx; y -= cy; z -= cz; if (!vis(x, y, z, sig * 2)) return; const l = Math.hypot(x, y, z), m = l * api.pix; if (sig < m) { dens *= (sig / m) ** 3; sig = m; } const o = n * F;
      src[o] = x; src[o + 1] = y; src[o + 2] = z; src[o + 3] = sig; src[o + 4] = seed; src[o + 5] = seed * 1.7 + .3; src[o + 6] = seed * 2.3 + .7; src[o + 7] = spin; src[o + 11] = dens; src[o + 16] = r; src[o + 17] = g_; src[o + 18] = b; src[o + 19] = PUFF; src[o + 20] = fireI; src[o + 21] = fireT; src[o + 23] = heat; src[o + 24] = gnd - cy; src[o + 25] = 0; src[o + 26] = occ; src[o + 27] = erode; key[n++] = Math.min(65535, l < 1 ? 0 : Math.log2(l) * 3600);
    },
    // radius = extent of the halo, core = fraction of it that is the hot core, cover = alpha of the core
    glow(x, y, z, radius, core, r, g_, b, heat, gnd, cover) {
      if (n >= MAX) return; x -= cx; y -= cy; z -= cz; if (!vis(x, y, z, radius)) return; const l = Math.hypot(x, y, z), m = l * api.pix * 1.1; let c = core * radius, e = 1; if (core < .1 && radius > l * .11) { const k = Math.max(l * .11, c * 1.6); e = Math.max(.3, k / radius); radius = k; } if (c < m) { e *= Math.pow(c / m, 1.15); c = m; radius = Math.max(radius, m * 3); } const o = n * F;
      e = Math.max(e, .02); src[o] = x; src[o + 1] = y; src[o + 2] = z; src[o + 3] = radius; src[o + 19] = GLOW; src[o + 20] = r * e; src[o + 21] = g_ * e; src[o + 22] = b * e; src[o + 23] = heat * Math.sqrt(e); src[o + 24] = gnd - cy; src[o + 25] = c / radius; src[o + 26] = cover * Math.sqrt(e); src[o + 27] = 0; key[n++] = Math.min(65535, l < 1 ? 0 : Math.max(0, Math.log2(l) * 3600 - 60));
    },
    shell(x, y, z, radius, thick, alpha) { if (n >= MAX) return; x -= cx; y -= cy; z -= cz; if (!vis(x, y, z, radius)) return; const l = Math.hypot(x, y, z), o = n * F; if (l < radius) return; src[o] = x; src[o + 1] = y; src[o + 2] = z; src[o + 3] = radius; src[o + 11] = alpha; src[o + 19] = SHELL; src[o + 20] = src[o + 21] = src[o + 22] = 0; src[o + 23] = .5; src[o + 24] = -1e6; src[o + 25] = thick; key[n++] = Math.min(65535, Math.log2(l) * 3600); },
    end() { // 2-pass radix sort, far to near
      let a = ord, b = tmp; for (let i = 0; i < n; i++) a[i] = i;
      for (let sh = 0; sh < 16; sh += 8) { cnt.fill(0); for (let i = 0; i < n; i++) cnt[255 - ((key[a[i]] >> sh) & 255)]++; let s = 0; for (let i = 0; i < 256; i++) { const c = cnt[i]; cnt[i] = s; s += c; } for (let i = 0; i < n; i++) b[cnt[255 - ((key[a[i]] >> sh) & 255)]++] = a[i]; const t = a; a = b; b = t; }
      for (let i = 0, o = 0; i < n; i++) { let s = a[i] * F; for (let k = 0; k < F; k++) dst[o++] = src[s++]; }
      g.instanceCount = n; mesh.visible = n > 0; api.count = n; if (n) { ib.clearUpdateRanges(); ib.addUpdateRange(0, n * F); ib.needsUpdate = true; }
    },
  };
  return api;
}

// ---------------------------------------------------------------- trails (ribbons of tubes with history)
// kind: {head (m, fades the trail in behind its source), life, s0, grow, tau, spread, dens, thin, fadeIn, r,g,b, erode0, erode1, erodeT, heat0, heatT, turb, wind, rise}
export function createTrails(ctx, core, defs) { // defs: [[count, capacity], ...] -> trail classes
  let total = 0, nT = 0; for (const [c, k] of defs) { total += c * k; nT += c; }
  const P = new Float32Array(total * 12), T = []; let base = 0; // x,y,z, vx,vy,vz, birth, sigScale, densScale, s, ground, heatScale
  defs.forEach(([c, k], cls) => { for (let i = 0; i < c; i++) { T.push({ cls, base, cap: k, start: 0, n: 0, kind: null, live: false, s: 0, last: 0, seed: i * 7.31 + cls, used: 0 }); base += k; } });
  const S = 12;
  const put = (t, i, x, y, z, vx, vy, vz, sig, den, heat) => { const o = (t.base + i) * S; P[o] = x; P[o + 1] = y; P[o + 2] = z; P[o + 3] = vx; P[o + 4] = vy; P[o + 5] = vz; P[o + 6] = core.time; P[o + 7] = sig; P[o + 8] = den; P[o + 9] = t.s; P[o + 10] = Math.max(0, ctx.sys.terrain?.heightAt(x, z) ?? 0); P[o + 11] = heat; };
  const ax = new Float32Array(9 * 1024); // scratch: evaluated points
  return {
    P, T,
    alloc(cls, kind) { let best = null; for (const t of T) if (t.cls === cls) { if (!t.n && !t.live) { best = t; break; } if (!t.live && (!best || t.used < best.used)) best = t; } if (!best) return null; best.kind = kind; best.n = 0; best.start = 0; best.s = 0; best.live = true; best.used = core.time; best.seed = (best.seed * 1.618 + .37) % 97; return best; },
    clear() { for (const t of T) { t.n = 0; t.live = false; } },
    // move the live head; commits a new point every `spacing` metres. (v = initial velocity of the smoke)
    emit(t, x, y, z, vx, vy, vz, spacing, sig = 1, den = 1, heat = 1) {
      if (!t) return; if (t.n < 1) { put(t, t.start, x, y, z, vx, vy, vz, sig, den, heat); t.n = 1; }
      if (t.n < 2) { put(t, (t.start + 1) % t.cap, x, y, z, vx, vy, vz, sig, den, heat); t.n = 2; return; }
      const hi = (t.start + t.n - 1) % t.cap, pi = (t.start + t.n - 2) % t.cap, q = (t.base + pi) * S, d = Math.hypot(x - P[q], y - P[q + 1], z - P[q + 2]), s = P[q + 9] + d; t.s = s; put(t, hi, x, y, z, vx, vy, vz, sig, den, heat);
      if (d >= spacing) { if (t.n === t.cap) { t.start = (t.start + 1) % t.cap; t.n--; } put(t, (t.start + t.n) % t.cap, x, y, z, vx, vy, vz, sig, den, heat); t.n++; }
      t.used = core.time;
    },
    end(t) { if (t) t.live = false; },
    update(dt) {
      const wx = ctx.env.wind.x, wy = ctx.env.wind.y, wz = ctx.env.wind.z, now = core.time;
      for (let j = 0; j < T.length; j++) { const t = T[j]; if (!t.n) continue; const K = t.kind, kd = 1 - Math.exp(-dt * (K.wind ?? 1.2));
        while (t.n && now - P[(t.base + t.start) * S + 6] > K.life) { t.start = (t.start + 1) % t.cap; t.n--; } if (t.n < 2) { if (!t.live) t.n = 0; continue; }
        const N = t.n, sd = t.seed, tb = K.turb || 0; let k = 0;
        for (let i = 0; i < N; i++, k += 9) { const o = (t.base + (t.start + i) % t.cap) * S, age = Math.max(0, now - P[o + 6]); if (!(t.live && i === N - 1)) { P[o] += P[o + 3] * dt; P[o + 1] += P[o + 4] * dt; P[o + 2] += P[o + 5] * dt; P[o + 3] += (wx - P[o + 3]) * kd; P[o + 4] += (wy + (K.rise || 0) - P[o + 4]) * kd; P[o + 5] += (wz - P[o + 5]) * kd; }
          const s = P[o + 9], sig = K.s0 * P[o + 7] + (K.grow * (1 - Math.exp(-age / K.tau)) + K.spread * Math.sqrt(age)) * (.78 + .44 * (.5 + .5 * Math.sin(s * .071 * (K.lump || 1) + sd * 3) * Math.sin(s * .029 * (K.lump || 1) + sd))), am = tb * sig * (1 - Math.exp(-age * .35));
          ax[k] = P[o] + am * (Math.sin(s * .019 + sd * 5) + .6 * Math.sin(s * .047 + sd * 2 + age * .2)); ax[k + 1] = P[o + 1] + am * .7 * (Math.sin(s * .023 + sd * 4 + 1.7) + .6 * Math.sin(s * .053 - age * .17 + sd)); ax[k + 2] = P[o + 2] + am * (Math.sin(s * .021 + sd * 7 + 4.1) + .6 * Math.sin(s * .041 + sd + age * .15));
          const lf = 1 - age / K.life; ax[k + 3] = sig; ax[k + 4] = K.dens * P[o + 8] * Math.pow(K.s0 * P[o + 7] / sig, K.thin ?? 1.4) * lf * Math.sqrt(lf) * (K.fadeIn ? Math.min(1, age / K.fadeIn) : 1); if (i === 0 && lf > .02 && t.n === t.cap) ax[k + 4] = 0; if (K.head) ax[k + 4] *= Math.min(1, (t.s - s) / K.head + (t.live ? 0 : age * 2));
          ax[k + 5] = age; ax[k + 6] = P[o + 10]; ax[k + 7] = .5 + (K.heat0 * P[o + 11] - .5) * Math.exp(-age / K.heatT); ax[k + 8] = s; }
        let px = 0, py = 0, pz = 1; // tangent at the previous point
        for (let i = 0; i < N; i++) { const a = Math.max(0, i - 1) * 9, b = Math.min(N - 1, i + 1) * 9; let tx = ax[b] - ax[a], ty = ax[b + 1] - ax[a + 1], tz = ax[b + 2] - ax[a + 2]; const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l; if (l === 1 && !tx && !ty && !tz) tz = 1;
          if (i) { const q = (i - 1) * 9, r = i * 9, d0 = ax[q + 4], d1 = ax[r + 4]; if (d0 + d1 > 1e-5 && Math.abs(ax[r] - ax[q]) + Math.abs(ax[r + 1] - ax[q + 1]) + Math.abs(ax[r + 2] - ax[q + 2]) > .02) { const ag = (ax[q + 5] + ax[r + 5]) * .5, er = K.erode0 + (K.erode1 - K.erode0) * (1 - Math.exp(-ag / K.erodeT));
            core.tube(ax[q], ax[q + 1], ax[q + 2], ax[q + 3], d0, ax[r], ax[r + 1], ax[r + 2], ax[r + 3], d1, px, py, pz, tx, ty, tz, K.r, K.g, K.b, 0, 0, 0, (ax[q + 7] + ax[r + 7]) * .5, (ax[q + 6] + ax[r + 6]) * .5, 1, er, 0); } }
          px = tx; py = ty; pz = tz; }
      }
    },
  };
}
