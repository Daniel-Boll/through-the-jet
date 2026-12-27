// GPU-baked procedural textures for the cockpit: detail array (weaves, paint, leather, folds), canvas scratch map, fingerprint map, and the ambient visibility volume.
import * as THREE from 'three';
import { fsMaterial, runPass, makeRT } from '../core/fsq.js';
import { COMMON } from '../core/glsl.js';

const LAYERS = 8;
const NOISE = COMMON + `
float ph(vec2 i,float p){return h12(mod(i,p)+.37);} vec2 ph2(vec2 i,float p){return h22(mod(i,p)+3.1);}
float pn(vec2 x,float p){x*=p;vec2 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);return mix(mix(ph(i,p),ph(i+vec2(1,0),p),f.x),mix(ph(i+vec2(0,1),p),ph(i+vec2(1,1),p),f.x),f.y);}
float pf(vec2 x,float p){float a=.5,s=0.;for(int i=0;i<5;i++){s+=a*pn(x+float(i)*.173,p);p*=2.;a*=.5;}return s/.97;}
// periodic voronoi: x = F1, y = F2-F1, z = cell id
vec3 vor(vec2 x,float p){x*=p;vec2 i=floor(x),f=fract(x);float a=9.,b=9.,id=0.;for(int y=-1;y<=1;y++)for(int k=-1;k<=1;k++){vec2 g=vec2(k,y),o=ph2(i+g,p);float d=length(g+o-f);if(d<a){b=a;a=d;id=ph(i+g+7.,p);}else if(d<b)b=d;}return vec3(a,b-a,id);}
// random scratches: n cells per tile, returns coverage
float scr(vec2 x,float p,float w,float len){x*=p;vec2 i=floor(x);float s=0.;for(int y=-1;y<=1;y++)for(int k=-1;k<=1;k++){vec2 c=i+vec2(k,y),r=ph2(c,p);float a=ph(c+11.,p)*6.283;vec2 d=vec2(cos(a),sin(a)),q=x-c-r;float u=dot(q,d),v=dot(q,vec2(-d.y,d.x))+.06*sin(u*5.+a*9.);s+=smoothstep(w,0.,abs(v))*smoothstep(len,len*.4,abs(u))*step(.35,ph(c+5.,p));}return min(s,1.);}`;

export function bakeDetail(ctx, size = 1024) {
  const R = ctx.renderer, tmp = makeRT(size, size, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const rt = new THREE.WebGLArrayRenderTarget(size, size, LAYERS, { type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: false, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 4 });
  const uL = { value: 0 }, uH = { value: tmp.texture }, uS = { value: 1 };
  // height in tile-relative units (x), roughness offset (y), albedo multiplier (z)
  const A = fsMaterial(`layout(location=0) out vec4 o;uniform int uL;` + NOISE + `
  void main(){vec2 u=vUv;float h=0.,r=0.,a=1.;
  if(uL==0){float g=pf(u,24.),s1=scr(u,5.,.006,.5),s2=scr(u+.31,13.,.008,.45),s3=scr(u+.7,31.,.02,.4),sm=pf(u*1.+.2,3.);h=.00042*pn(u,190.)+.00025*pn(u+.5,90.)-.0006*s1-.0004*s2;r=(sm-.5)*.34+(g-.5)*.12+s1*.06-.05*s3*sm;a=1.+(sm-.5)*.22+(g-.5)*.1+s1*.9*pn(u,6.)+s2*.32+s3*.12;
   float dust=pow(pn(u+.3,410.),14.);a+=dust*1.3;}
  else if(uL==1){float N=112.;vec2 x=u*N+vec2(pn(u,24.)-.5,pn(u+.4,24.)-.5)*.7,i=floor(x),f=fract(x)-.5;float over=step(mod(i.x+i.y,3.),.5);float w=(1.-4.*f.x*f.x),v=(1.-4.*f.y*f.y);float fy=.8+.4*pn(u,420.);h=.0032*mix(max(w*.62,v),max(w,v*.62),over)*fy+.0035*pn(u,17.);a=.74+.34*mix(v,w,over)*fy+(pn(u,40.)-.5)*.16+(pf(u,5.)-.5)*.16;r=.02;a*=1.-.25*step(.93,ph(vec2(i.x,3.),N))*.6;}
  else if(uL==2){vec3 c=vor(u+.004*vec2(pn(u,30.),pn(u+.5,30.)),92.);h=.0036*smoothstep(.0,.42,c.y)*(.7+.3*c.z)+.002*pf(u,30.);a=.74+.34*smoothstep(0.,.3,c.y)+(pf(u,6.)-.5)*.3;r=(pf(u+.3,5.)-.5)*.16-.04*smoothstep(.1,.5,c.y);}
  else if(uL==3){float N=30.;float zig=abs(fract(u.x*4.)-.5)*2.;float x=u.y*N+zig*3.;float f=fract(x);float rib=1.-pow(abs(f*2.-1.),2.);float th=.5+.5*cos(u.x*6.2832*44.);h=.011*rib*(.7+.3*th)-.012*smoothstep(.06,.0,min(u.x,1.-u.x));a=.68+.4*rib*(.75+.25*th)+(pf(u,8.)-.5)*.2;r=.0;}
  else if(uL==4){vec3 c=vor(u,70.);h=.0042*smoothstep(.5,.0,c.x)+.0012*pn(u,150.);a=.9+.16*smoothstep(.5,0.,c.x)+(pf(u,4.)-.5)*.2;r=(pf(u,5.)-.5)*.28;}
  else if(uL==5){vec2 q=u+.012*vec2(pf(u,9.)-.5,pf(u+.4,9.)-.5);vec3 c=vor(q,46.),d=vor(q+.3,13.);h=.0055*smoothstep(0.,.35,c.y)-.007*smoothstep(.07,0.,d.y)+.006*pf(u,7.);a=.82+.2*smoothstep(0.,.3,c.y)-.16*smoothstep(.06,0.,d.y)+(pf(u,5.)-.5)*.34;r=(pf(u+.2,6.)-.5)*.2;}
  else if(uL==6){vec2 q=u+.09*vec2(pf(u,3.)-.5,pf(u+.37,3.)-.5);float s=0.,k=1.;for(int i=0;i<3;i++){float n=pn(q*vec2(1.,1.)+float(i)*.31,4.*exp2(float(i)));float m=n*2.-1.;s+=k*max(0.,1.25-sqrt(m*m+.0625));k*=.36;}s=pow(s/1.5,1.6);h=.066*s+.012*pf(q,5.);a=.93+.13*s;r=0.;}
  else{float l=pn(vec2(u.x,0.)+vec2(0.,floor(u.y*3.)/3.*0.),256.);float st=0.;for(int i=0;i<4;i++){float p=float(120+i*97);vec2 x=vec2(u.x*p,u.y*float(3+i));vec2 c=floor(x);st+=mix(ph(c,p),ph(c+vec2(0,1),p),fract(x.y));}st/=4.;h=.0007*st;a=.88+.24*st;r=(pf(u,5.)-.5)*.3+(st-.5)*.16;a-=.25*scr(u,6.,.01,.5);}
  o=vec4(h,r,a,1.);}`, { uL });
  const B = fsMaterial(`layout(location=0) out vec4 o;uniform sampler2D uH;uniform float uS;void main(){vec2 e=vec2(1./${size}.,0.);vec4 c=texture(uH,vUv);float dx=(texture(uH,vUv+e.xy).r-texture(uH,vUv-e.xy).r)*${size}.*.5,dy=(texture(uH,vUv+e.yx).r-texture(uH,vUv-e.yx).r)*${size}.*.5;vec3 n=normalize(vec3(-dx*uS,-dy*uS,1.));o=vec4(n.xy*.5+.5,clamp(c.g+.5,0.,1.),clamp(c.b*.5,0.,1.));}`, { uH, uS });
  for (let l = 0; l < LAYERS; l++) { uL.value = l; runPass(R, A, tmp); uS.value = l ? 1 : .62; if (l === LAYERS - 1) rt.texture.generateMipmaps = true; runPass(R, B, rt, l); }
  tmp.dispose(); A.dispose(); B.dispose(); return rt.texture;
}

const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const smear = (x, X, Y, r, a, rot, sx) => { x.save(); x.translate(X, Y); x.rotate(rot); x.scale(sx, 1); const g = x.createRadialGradient(0, 0, 0, 0, 0, r); g.addColorStop(0, `rgba(255,255,255,${a})`); g.addColorStop(.6, `rgba(255,255,255,${a * .6})`); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.beginPath(); x.arc(0, 0, r, 0, 7); x.fill(); x.restore(); };
// R = grease (fingerprints, wipe marks) for the panoramic display glass, 2.5:1
export function bakePrints(rand) {
  const c = canvas(2048, 820), x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, 2048, 820);
  for (let i = 0; i < 46; i++) smear(x, rand() * 2048, rand() * 820, 60 + rand() * 190, .035 + rand() * .05, rand() * 3, 1 + rand() * 3);
  x.lineCap = 'round'; for (let k = 0; k < 7; k++) { const X = rand() * 2048, Y = 200 + rand() * 600, R = 200 + rand() * 500; for (let i = 0; i < 26; i++) { x.strokeStyle = `rgba(255,255,255,${.012 + rand() * .03})`; x.lineWidth = 1 + rand() * 5; x.beginPath(); x.arc(X, Y + R, R + i * 5.2 + rand() * 4, -2.2, -1 - rand() * .2); x.stroke(); } }
  const print = (X, Y, s, rot, al) => { x.save(); x.translate(X, Y); x.rotate(rot); smear(x, 0, 0, 34 * s, al * .55, 0, .74); x.beginPath(); x.ellipse(0, 0, 23 * s, 32 * s, 0, 0, 7); x.clip(); x.lineWidth = 1.5 * s; for (let i = 1; i < 17; i++) { x.strokeStyle = `rgba(255,255,255,${al * (.5 + rand() * .9)})`; x.beginPath(); x.ellipse(2 * s, 5 * s, i * 2.6 * s, i * 3.7 * s, .2, 0, 7); x.stroke(); } x.restore(); };
  // touches gather where the soft keys are: status strip, portal tops, lower tabs
  for (let i = 0; i < 26; i++) { const row = rand(), X = 80 + rand() * 1890, Y = row < .34 ? 60 + rand() * 60 : row < .62 ? 150 + rand() * 80 : row < .84 ? 640 + rand() * 120 : 260 + rand() * 340; print(X, Y, .62 + rand() * .3, -.5 + rand(), .05 + rand() * .13); if (rand() < .55) smear(x, X + 14, Y + 22, 15, .09, .8 + rand(), 5 + rand() * 4); }
  x.fillStyle = 'rgba(255,255,255,.5)'; for (let i = 0; i < 520; i++) { x.globalAlpha = .15 + rand() * .5; x.fillRect(rand() * 2048, rand() * 820, 1 + rand() * 1.6, 1 + rand() * 1.6); } x.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c); t.anisotropy = 8; return t;
}
// micro scratches in the acrylic: RG = direction (cos2a, sin2a)*coverage around .5, B = pits / dust. Tiles.
export function bakeScratches(rand) {
  const S = 1024, c = canvas(S, S), x = c.getContext('2d'); x.fillStyle = 'rgb(128,128,0)'; x.fillRect(0, 0, S, S); x.lineCap = 'round';
  for (let i = 0; i < 1500; i++) { const a = rand() * Math.PI, X = rand() * S, Y = rand() * S, L = 14 + Math.pow(rand(), 3) * 240, al = .12 + Math.pow(rand(), 3) * .8, bend = (rand() - .5) * L * .22; x.strokeStyle = `rgba(${128 + 127 * Math.cos(2 * a) | 0},${128 + 127 * Math.sin(2 * a) | 0},0,${al})`; x.lineWidth = .7 + rand() * .9;
    for (const ox of [-S, 0, S]) for (const oy of [-S, 0, S]) { const px = X + ox, py = Y + oy; if (px < -260 || px > S + 260 || py < -260 || py > S + 260) continue; const dx = Math.cos(a) * L / 2, dy = Math.sin(a) * L / 2; x.beginPath(); x.moveTo(px - dx, py - dy); x.quadraticCurveTo(px - dy / L * bend, py + dx / L * bend, px + dx, py + dy); x.stroke(); } }
  x.globalCompositeOperation = 'lighter'; for (let i = 0; i < 1100; i++) { x.fillStyle = `rgba(0,0,255,${.15 + Math.pow(rand(), 4) * .85})`; const r = .6 + Math.pow(rand(), 6) * 2.4; x.beginPath(); x.arc(4 + rand() * (S - 8), 4 + rand() * (S - 8), r, 0, 7); x.fill(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; return t;
}

// Ambient visibility volume: how much of the sky each point in the tub can see (A) and from which side (RGB). Rasterise triangles to a voxel grid, then cone-ish ray march on the GPU.
export const VOL = { min: new THREE.Vector3(-.68, -1.2, -1.66), size: new THREE.Vector3(1.36, 1.5, 2.86) };
export function bakeVisibility(ctx, geos) {
  const R = ctx.renderer, cell = .0117, nx = 116, ny = 128, nz = 244, occ = new Uint8Array(nx * ny * nz), { min, size } = VOL, sx = nx / size.x, sy = ny / size.y, sz = nz / size.z;
  for (const g of geos) { const p = g.attributes.position.array, ix = g.index.array;
    for (let t = 0; t < ix.length; t += 3) { const a = ix[t] * 3, b = ix[t + 1] * 3, c = ix[t + 2] * 3, ax = p[a], ay = p[a + 1], az = p[a + 2], ux = p[b] - ax, uy = p[b + 1] - ay, uz = p[b + 2] - az, vx = p[c] - ax, vy = p[c + 1] - ay, vz = p[c + 2] - az, L = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(ux - vx, uy - vy, uz - vz)), n = Math.max(1, Math.ceil(L / (cell * .7)));
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) { const s = i / n, q = j / n, X = (ax + ux * s + vx * q - min.x) * sx | 0, Y = (ay + uy * s + vy * q - min.y) * sy | 0, Z = (az + uz * s + vz * q - min.z) * sz | 0; if (X >= 0 && Y >= 0 && Z >= 0 && X < nx && Y < ny && Z < nz) occ[(Z * ny + Y) * nx + X] = 255; } } }
  const T = new THREE.Data3DTexture(occ, nx, ny, nz); T.format = THREE.RedFormat; T.minFilter = T.magFilter = THREE.NearestFilter; T.unpackAlignment = 1; T.needsUpdate = true;
  const W = 58, H = 64, D = 122, mk = () => new THREE.WebGL3DRenderTarget(W, H, D, { type: THREE.UnsignedByteType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter }), a = mk(), b = mk();
  const uZ = { value: 0 }, m = fsMaterial(`layout(location=0) out vec4 o;uniform sampler3D uO;uniform float uZ;uniform vec3 uMin,uSz;` + COMMON + `
  float occ(vec3 q){return texture(uO,q).r;}
  void main(){vec3 c=vec3(vUv,(uZ+.5)/${D}.);float solid=occ(c);vec3 p=uMin+c*uSz;float vis=0.;vec3 bent=vec3(0.);const int N=80;float j=h13(vec3(gl_FragCoord.xy,uZ))*6.283;
  for(int i=0;i<N;i++){float y=1.-(float(i)+.5)/float(N)*2.,r=sqrt(1.-y*y),f=float(i)*2.399963+j;vec3 d=vec3(cos(f)*r,y,sin(f)*r);float t=.017,s=.0125,hit=0.;
   for(int k=0;k<34;k++){vec3 q=(p+d*t-uMin)/uSz;if(any(lessThan(q,vec3(0.)))||any(greaterThan(q,vec3(1.)))){vec3 w=p+d*t;hit=w.y<-.55?1.:0.;break;}if(occ(q)>.5){hit=1.;break;}t+=s;s*=1.045;}
   float v=1.-hit;vis+=v;bent+=v*d;}
  vis/=float(N);bent*=2./float(N);o=vec4(bent*.5+.5,solid>.5?0.:max(vis,.004));}`, { uO: { value: T }, uZ, uMin: { value: min }, uSz: { value: size } });
  for (let z = 0; z < D; z++) { uZ.value = z; runPass(R, m, a, z); }
  // fill solid cells from open neighbours so trilinear lookups next to walls do not leak black, and light-blur the ray noise
  const f = fsMaterial(`layout(location=0) out vec4 o;uniform sampler3D uA;uniform float uZ;void main(){ivec3 c=ivec3(ivec2(gl_FragCoord.xy),int(uZ)),mx=ivec3(${W - 1},${H - 1},${D - 1});vec4 s=vec4(0.);float w=0.;for(int z=-1;z<=1;z++)for(int y=-1;y<=1;y++)for(int x=-1;x<=1;x++){vec4 v=texelFetch(uA,clamp(c+ivec3(x,y,z),ivec3(0),mx),0);float k=step(.002,v.a)*exp2(-float(x*x+y*y+z*z));s+=v*k;w+=k;}o=w>0.?s/w:vec4(.5,.5,.5,0.);}`, { uA: { value: a.texture }, uZ });
  for (let z = 0; z < D; z++) { uZ.value = z; runPass(R, f, b, z); }
  a.dispose(); T.dispose(); m.dispose(); f.dispose(); return b.texture;
}
