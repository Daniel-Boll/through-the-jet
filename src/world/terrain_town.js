// Harbour town, farms, roads, street lights. Layout is generated on the CPU once the final heights exist.
import * as THREE from 'three';
import { fsMaterial, runPass, makeRT } from '../core/fsq.js';
import { COMMON, OUT, PRECISION } from '../core/glsl.js';
import { ATMO_GLSL } from './atmosphere.js';
import { SIZE, TOWN } from './terrain_bake.js';
import { CURVE, LIT_GLSL } from './terrain_shade.js';

const rng = s => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const Q0 = TOWN.q0, QL = Math.hypot(TOWN.q1[0] - Q0[0], TOWN.q1[1] - Q0[1]), TX = (TOWN.q1[0] - Q0[0]) / QL, TZ = (TOWN.q1[1] - Q0[1]) / QL, NX = -TZ, NZ = TX; // t along quay (north), n inland (east)
const W = (a, s) => [Q0[0] + TX * a + NX * s, Q0[1] + TZ * a + NZ * s];
export const TOWN_RECT = [5050, 4700, 2560];

// ---- rural road network: A* over the height field, then smoothed
const ROADS = [[W(30, 60), [8600, 11300]], [[8600, 11300], [16500, 10600]], [[16500, 10600], [22600, 8600]], [[8600, 11300], [3600, 12700]], [W(2150, 230), [10300, 700]], [[10300, 700], [14300, -4300]], [[12000, 6900], [22400, 7000]], [W(700, 700), [12000, 6900]], [[-1300, 3700], [-9200, 2500]], [[-9200, 2500], [-16500, 100]], [[-9200, 2500], [-7000, -2700]], [[-8300, 10600], [-15000, 11800]], [[-1300, 3700], [-1600, 11800]], [[-1600, 11800], [-8300, 10600]]];
function astar(a, b, hAt, wet) {
  const C = 80, pad = 2600, x0 = Math.min(a[0], b[0]) - pad, z0 = Math.min(a[1], b[1]) - pad, w = Math.ceil((Math.abs(a[0] - b[0]) + 2 * pad) / C), h = Math.ceil((Math.abs(a[1] - b[1]) + 2 * pad) / C), n = w * h;
  const H = new Float32Array(n).fill(1e9), G = new Float32Array(n).fill(1e9), P = new Int32Array(n).fill(-1), done = new Uint8Array(n), hp = [], hk = [];
  const hgt = i => H[i] < 1e8 ? H[i] : (H[i] = hAt(x0 + (i % w) * C, z0 + ((i / w) | 0) * C));
  const id = p => Math.round((p[0] - x0) / C) + Math.round((p[1] - z0) / C) * w, s = id(a), e = id(b), ex = e % w, ey = (e / w) | 0;
  const push = (k, v) => { let i = hp.length; hp.push(v); hk.push(k); while (i) { const p = (i - 1) >> 1; if (hk[p] <= k) break; hp[i] = hp[p]; hk[i] = hk[p]; i = p; } hp[i] = v; hk[i] = k; };
  const pop = () => { const r = hp[0], v = hp.pop(), k = hk.pop(), m = hp.length; if (m) { let i = 0; for (;;) { let c = 2 * i + 1; if (c >= m) break; if (c + 1 < m && hk[c + 1] < hk[c]) c++; if (hk[c] >= k) break; hp[i] = hp[c]; hk[i] = hk[c]; i = c; } hp[i] = v; hk[i] = k; } return r; };
  G[s] = 0; push(0, s);
  while (hp.length) { const c = pop(); if (done[c]) continue; done[c] = 1; if (c === e) break; const cx = c % w, cy = (c / w) | 0, hc = hgt(c);
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { if (!dx && !dy || (Math.abs(dx) === 2 && !(dy & 1)) || (Math.abs(dy) === 2 && !(dx & 1))) continue; const nx = cx + dx, ny = cy + dy; if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue; const q = ny * w + nx; if (done[q]) continue;
      const hq = hgt(q), l = Math.hypot(dx, dy) * C, sl = Math.abs(hq - hc) / l; let k = l * (1 + 60 * sl * sl + Math.max(0, sl - .12) * 90); if (hq < 2.5) k += l * 40; else if (wet(x0 + nx * C, z0 + ny * C)) k += l * 14;
      const g = G[c] + k; if (g < G[q]) { G[q] = g; P[q] = c; push(g + Math.hypot(nx - ex, ny - ey) * C, q); } } }
  let path = []; for (let c = e; c >= 0; c = P[c]) path.push([x0 + (c % w) * C, z0 + ((c / w) | 0) * C]); path.reverse(); if (path.length < 2) return null; path[0] = a; path[path.length - 1] = b;
  for (let k = 0; k < 3; k++) { const o = [path[0]]; for (let i = 0; i < path.length - 1; i++) { const p = path[i], q = path[i + 1]; o.push([p[0] * .75 + q[0] * .25, p[1] * .75 + q[1] * .25], [p[0] * .25 + q[0] * .75, p[1] * .25 + q[1] * .75]); } o.push(path[path.length - 1]); path = o; }
  return path;
}

// ---- building geometry: y 0..1 = wall (x h), 1..2 = roof part (x rh). part: 0 windowed wall, 1 roof, 2 dark metal, 3 plain paint, 4 concrete, 5 white superstructure
class G {
  constructor() { this.p = []; this.k = []; }
  tri(a, b, c, k) { this.p.push(...a, ...b, ...c); this.k.push(k, k, k); }
  quad(a, b, c, d, k) { this.tri(a, b, c, k); this.tri(a, c, d, k); }
  box(x0, y0, z0, x1, y1, z1, k, kt = k) { const q = (a, b, c, d, kk) => this.quad(a, b, c, d, kk); q([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], k); q([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], k); q([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], k); q([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], k); q([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], kt); return this; }
  gable(x0, x1, z0, z1, ox = .05, oz = .04, y0 = 0) { const m = (x0 + x1) / 2; this.quad([x0, y0, z0], [x0, y0, z1], [x0, 1, z1], [x0, 1, z0], 0); this.quad([x1, y0, z1], [x1, y0, z0], [x1, 1, z0], [x1, 1, z1], 0);
    for (const [z, f] of [[z1, 1], [z0, -1]]) { const a = [x0, y0, z], b = [x1, y0, z], c = [x1, 1, z], d = [x0, 1, z], e = [m, 2, z]; if (f > 0) { this.quad(a, b, c, d, 0); this.tri(d, c, e, 0); } else { this.quad(b, a, d, c, 0); this.tri(c, d, e, 0); } }
    const s = 1 / (x1 - x0) * 2, dx = ox; const yl = 1 - dx * s, za = z0 - oz, zb = z1 + oz, t = .055; this.quad([x0 - dx, yl + t, zb], [m, 2 + t, zb], [m, 2 + t, za], [x0 - dx, yl + t, za], 1); this.quad([m, 2 + t, zb], [x1 + dx, yl + t, zb], [x1 + dx, yl + t, za], [m, 2 + t, za], 1);
    for (const z of [za, zb]) { this.quad([x0 - dx, yl - t, z], [m, 2 - t, z], [m, 2 + t, z], [x0 - dx, yl + t, z], 3); this.quad([m, 2 - t, z], [x1 + dx, yl - t, z], [x1 + dx, yl + t, z], [m, 2 + t, z], 3); } return this; }
  cyl(r, y0, y1, n, k, r2 = r, cx = 0, cz = 0) { for (let i = 0; i < n; i++) { const a = i / n * 6.283185, b = (i + 1) / n * 6.283185, p = (q, R, y) => [cx + Math.cos(q) * R, y, cz + Math.sin(q) * R]; this.quad(p(b, r, y0), p(a, r, y0), p(a, r2, y1), p(b, r2, y1), k); if (r2 > .001) this.tri(p(b, r2, y1), p(a, r2, y1), [cx, y1, cz], k); } return this; }
  hull(k, kd) { const S = [[-.5, .32], [-.42, .44], [-.1, .5], [.2, .46], [.38, .27], [.5, .02]], y = [-.15, .55]; const sh = i => .92 + .22 * Math.max(0, i - 2) / 3; for (let i = 0; i < S.length - 1; i++) { const [za, wa] = S[i], [zb, wb] = S[i + 1], ha = sh(i), hb = sh(i + 1); for (const s of [1, -1]) { const a = [s * wa * .8, y[0], za], b = [s * wb * .7, y[0], zb], c = [s * wb, hb, zb], d = [s * wa, ha, za]; s > 0 ? this.quad(a, d, c, b, k) : this.quad(b, c, d, a, k); } this.quad([-wa, ha - .08, za], [-wb, hb - .08, zb], [wb, hb - .08, zb], [wa, ha - .08, za], kd); } const w = S[0][1]; this.quad([-w * .8, y[0], -.5], [-w, .92, -.5], [w, .92, -.5], [w * .8, y[0], -.5], k); return this; }
  geo() { const g = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('aK', new THREE.Float32BufferAttribute(this.k, 1)); return g; }
}
function shapes() {
  const S = {};
  S.house = new G().gable(-.5, .5, -.5, .5).box(.08, 1.5, -.2, .17, 2.35, -.1, 4).geo();
  S.ell = new G().gable(-.5, .1, -.5, .5).box(-.1, 1.6, .1, -.02, 2.3, .2, 4).geo(); { const g = new G(); g.gable(-.5, .1, -.5, .5); const h = new G().gable(-.21, .21, -.5, .5, .03, .03); for (let i = 0; i < h.p.length; i += 3) { const x = h.p[i], z = h.p[i + 2]; g.p.push(z * .62 + .19, h.p[i + 1] > 1 ? 1 + (h.p[i + 1] - 1) * .78 : h.p[i + 1], -x + .12); } g.k.push(...h.k); g.box(-.24, 1.6, -.3, -.16, 2.3, -.2, 4); S.ell = g.geo(); }
  S.flat = new G().box(-.5, 0, -.5, .5, 1, .5, 0, 1).box(-.3, 1, -.32, -.1, 1.75, -.12, 2).box(.1, 1, .1, .32, 1.55, .3, 3, 2).box(.12, 1, -.35, .2, 1.9, -.28, 2).geo();
  S.shed = new G().gable(-.5, 0, -.5, .5, .01, .01).geo(); { const g = new G(); g.gable(-.5, 0, -.5, .5, .01, .01).gable(0, .5, -.5, .5, .01, .01); for (let i = 0; i < 5; i++) g.box(-.3, 1.75, -.4 + i * .19, -.2, 2.25, -.36 + i * .19, 2); S.shed = g.geo(); g.k.forEach((k, i) => { if (k === 0) g.k[i] = 3; }); S.shed = g.geo(); }
  S.tank = new G().cyl(.5, 0, 1, 28, 5).cyl(.5, 1, 1.35, 28, 5, .02).cyl(.03, 0, 1.5, 6, 2, .03, .53).geo();
  S.church = new G().gable(-.32, .32, -.5, .28).box(-.2, 0, .28, .2, 1.9, .5, 3).cyl(.26, 1.9, 4.6, 4, 1, .001, 0, .39).geo();
  S.boat = new G().hull(3, 4).box(-.28, .8, -.3, .28, 1.75, -.02, 5, 2).box(-.2, 1.75, -.26, .2, 2.3, -.08, 5, 5).cyl(.03, 1.7, 4., 5, 2, .02, 0, -.15).cyl(.03, .8, 2.8, 5, 2, .02, 0, .25).geo();
  S.ferry = new G().hull(3, 4).box(-.42, .85, -.42, .42, 1.5, .28, 5, 4).box(-.38, 1.5, -.36, .38, 2.1, .2, 5, 4).box(-.34, 2.1, -.28, .34, 2.65, .14, 5, 4).box(-.4, 2.65, .02, .4, 3.05, .12, 5, 5).box(-.14, 2.65, -.24, .14, 3.8, -.12, 3, 2).cyl(.02, 2.65, 4.8, 5, 2, .02, 0, .04).geo();
  S.crane = new G().box(-.5, 0, -.5, -.4, 1, -.4, 3).box(.4, 0, -.5, .5, 1, -.4, 3).box(-.5, 0, .4, -.4, 1, .5, 3).box(.4, 0, .4, .5, 1, .5, 3).box(-.5, 1, -.5, .5, 1.12, .5, 2).box(-.22, 1.12, -.3, .22, 1.5, .3, 3, 2).box(-.08, 1.3, .2, .08, 1.4, 2.6, 3).box(-.05, 1.4, -.1, .05, 2.1, 0, 3).box(-.02, .3, 2.45, .02, 1.35, 2.5, 2).geo();
  S.box = new G().box(-.5, 0, -.5, .5, 1, .5, 3, 3).geo();
  S.slab = new G().box(-.5, 0, -.5, .5, 1, .5, 4, 4).geo();
  S.car = new G().box(-.5, .22, -.5, .5, .62, .5, 3, 3).box(-.42, .62, -.32, .42, 1, .22, 2, 3).geo();
  return S;
}

const VS = `in float aK;in vec4 iP;in vec4 iD;in vec4 iC;in vec4 iR;uniform vec3 uCamPos;out vec3 vR;out vec3 vL;out vec4 vC;out vec3 vRf;out float vK;flat out vec4 vD;` + CURVE + `
void main(){vec3 q=position;float y=q.y<=1.?q.y*iD.y:iD.y+(q.y-1.)*iD.w;vec3 l=vec3(q.x*iD.x,y,q.z*iD.z);float c=cos(iP.w),s=sin(iP.w);vec3 w=vec3(l.x*c+l.z*s,l.y,-l.x*s+l.z*c);
  if(q.y<=0.&&aK!=2.&&aK!=5.)w.y-=2.5;vL=l;vK=aK;vC=iC;vRf=iR.rgb;vD=iD;vR=iP.xyz-uCamPos+w;vec3 r=vR;r.y-=curveDrop(r.xz);gl_Position=projectionMatrix*mat4(mat3(viewMatrix))*vec4(r,1.);}`;
const FS = PRECISION + `precision highp sampler2DArray;in vec3 vR;in vec3 vL;in vec4 vC;in vec3 vRf;in float vK;flat in vec4 vD;uniform vec3 uCamPos;uniform float uTDbg;uniform sampler2D uTL;uniform sampler2DArray uTD;` + OUT + COMMON + ATMO_GLSL + LIT_GLSL + `
void main(){vec3 wp=vR+uCamPos;float dist=length(vR);vec3 V=-vR/dist,n=normalize(cross(dFdx(vR),dFdy(vR)));if(dot(n,V)<0.)n=-n;float k=floor(vK+.5),seed=vC.a;vec2 lt=texture(uTL,wp.xz/${SIZE}.+.5).rg;
  float px=dist*.0009;vec4 nz=texture(uTD,vec3(vec2(vL.x+vL.z,vL.y)*.03+seed,2.));vec3 a=vC.rgb;float rough=1.,glow=0.;vec3 em=vec3(0);float hs=h11(seed*313.),on=smoothstep(.15,.6,uNight);
  float heat=.5+(1.-uNight)*(.13*lt.r*max(dot(n,uKeyDir),0.)+.02*lt.g)-uNight*.035;vec3 spec=vec3(0);
  if(k==0.||k==5.){ // facades: plank/plaster tone, window grid
    bool xs=abs(vL.x)*vD.z>abs(vL.z)*vD.x;float uu=xs?vL.z:vL.x,L=xs?vD.z:vD.x,fh=k==5.?2.6:2.9,nw=max(1.,floor(L/(k==5.?2.2:3.1)));vec2 c=vec2((uu/L+.5)*nw,(vL.y-.35)/fh),f=fract(c),id=floor(c);
    vec2 hw=vec2(k==5.?.36:.22+.08*h11(seed*91.),k==5.?.2:.25);vec2 e=abs(f-vec2(.5,.52))-hw,w=vec2(px*nw/L,px/fh)+.01;float win=(1.-smoothstep(-w.x,w.x,e.x))*(1.-smoothstep(-w.y,w.y,e.y));vec2 e2=abs(f-vec2(.5,.52))-hw-vec2(.05,.045);float frm=(1.-smoothstep(-w.x,w.x,e2.x))*(1.-smoothstep(-w.y,w.y,e2.y))-win;
    float top=k==5.?1e3:vD.y+vD.w*.55;win*=step(0.,c.y)*step(vL.y,top);frm*=step(0.,c.y)*step(vL.y,top);float far=smoothstep(.25,.9,px/1.4);win=mix(win,.17,far);frm*=1.-far;
    a*=.86+.28*nz.a;a*=mix(1.,.86+.14*smoothstep(.0,.25,fract((k==5.?vL.y:uu)*4.)),1.-smoothstep(.05,.14,px));a=mix(a,vec3(.72),max(frm,0.)*.85);
    float r=h12(id+floor(seed*971.)),lit_=step(.52,r)*smoothstep(0.,1.,on);a=mix(a,vec3(.02,.025,.03),win);vec3 R=reflect(-V,n);R.y=abs(R.y);spec=atmoSky(R)*win*(.05+.9*pow(1.-max(dot(n,V),0.),4.));
    vec3 wc=mix(vec3(1.,.62,.28),vec3(1.,.82,.58),h11(r*57.));wc=mix(wc,vec3(.55,.75,1.),step(.965,r));float r2=h12(floor(id/vec2(3.,2.))+floor(seed*613.)+(xs?17.:0.));float il=mix(lit_*(.35+1.1*h11(r*31.)),.36*on*mix(mix(.12,2.1+1.6*fract(r2*37.),step(.80,r2)),.3+1.4*hs*hs,smoothstep(4.,8.,px/.55)),far);em=wc*win*il*.10*(.7+.6*f.y);
    heat+=win*(uNight*.055-.02*(1.-uNight))+.018*uNight;a*=mix(.55,1.,smoothstep(0.,2.2,vL.y));
  }else if(k==1.){a=vRf*(.75+.5*nz.a);float row=abs(vL.x)*1.2+vL.y;a*=mix(1.,.82+.3*smoothstep(.1,.5,fract(row*2.6)),1.-smoothstep(.06,.18,px));heat+=(1.-uNight)*.06*lt.r*max(dot(n,uKeyDir),0.)-uNight*.03;vec3 H=normalize(V+uKeyDir);spec=atmoKeyLight(wp)/PI*lt.r*pow(max(dot(n,H),0.),30.)*.25;}
  else if(k==2.){a=vec3(.045,.05,.055)*(.8+.5*nz.a);heat+=.06;}
  else if(k==3.){a=vC.rgb*(.8+.45*nz.a);a*=mix(.7,1.,smoothstep(0.,1.5,vL.y));}
  else{a=vec3(.27,.265,.25)*(.65+.7*nz.a);if(vL.y>vD.y*1.4)heat+=.09;}
  vec3 key=atmoKeyLight(wp)/PI*cloudShadow(wp)*lt.r;vec3 c=lit(a,n,1.,mix(.6,1.,clamp(vL.y*.12+.3,0.,1.)),key)+a*key*max(uKeyDir.y,0.)*.10*(1.-n.y)+spec+em;c+=a*vec3(1.,.72,.42)*on*.013*(.12+1.05*hs*hs)*exp(-vL.y*.3)*(k==2.?0.:1.);
  if(uTDbg>.5){oColor=vec4(uTDbg<1.5?irView(heatApply(heat,vR)):c,1.);}else oColor=vec4(atmoApply(c,wp),1.);oData=vec4(heatApply(heat,vR),dist*.001,0.,1.);}`;

export function createTown(ctx, u, hAt, wet) {
  const R = rng(4711), inst = {}, lamps = [], yaw0 = Math.atan2(NX, NZ), S = shapes(); // yaw0: local +z points inland
  const add = (t, x, y, z, yaw, w, h, l, rh, col, seed, roof) => { (inst[t] ||= []).push([x, y, z, yaw, w, h, l, rh, col[0], col[1], col[2], seed, roof[0], roof[1], roof[2], 0]); };
  const pick = a => a[(R() * a.length) | 0];
  const WALL = [[.22, .05, .038], [.25, .065, .045], [.62, .60, .55], [.66, .65, .62], [.45, .33, .15], [.42, .33, .19], [.12, .17, .13], [.10, .15, .21], [.30, .30, .29], [.56, .50, .38], [.23, .08, .05], [.65, .64, .6]], ROOF = [[.05, .052, .056], [.045, .045, .048], [.125, .06, .044], [.15, .075, .055], [.10, .10, .105], [.07, .06, .055]], GREY = [[.36, .37, .38], [.28, .31, .34], [.5, .5, .49], [.2, .27, .31], [.42, .36, .28]];
  // --- canvas: r = asphalt, b = yards/quay
  const CN = 2048, [rx, rz, rs] = TOWN_RECT, K = CN / rs, cv = document.createElement('canvas'); cv.width = cv.height = CN; const g = cv.getContext('2d', { willReadFrequently: false }); g.fillStyle = '#000'; g.fillRect(0, 0, CN, CN); g.globalCompositeOperation = 'lighter'; g.lineCap = g.lineJoin = 'round';
  const px = p => [(p[0] - rx) * K, (p[1] - rz) * K];
  const occ = new Uint8Array(640 * 640), oc = 4, om = (x, z) => { const i = ((x - rx) / oc) | 0, j = ((z - rz) / oc) | 0; return i < 0 || j < 0 || i >= 640 || j >= 640 ? -1 : j * 640 + i; };
  const line = (pts, w, col) => { g.strokeStyle = col; g.lineWidth = w * K; g.beginPath(); pts.forEach((p, i) => { const q = px(p); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.stroke(); };
  const mark = (pts, w) => { for (let i = 0; i < pts.length - 1; i++) { const [a, b] = [pts[i], pts[i + 1]], L = Math.hypot(b[0] - a[0], b[1] - a[1]); for (let d = 0; d <= L; d += 3) for (let o = -w; o <= w; o += 3) { const x = a[0] + (b[0] - a[0]) * d / L - (b[1] - a[1]) / L * o, z = a[1] + (b[1] - a[1]) * d / L + (b[0] - a[0]) / L * o, k = om(x, z); if (k >= 0) occ[k] = 1; } } };
  const free = (x, z, yaw, w, l, m) => { const c = Math.cos(yaw), s = Math.sin(yaw), a = []; for (let i = -w / 2 - m; i <= w / 2 + m + .1; i += 3.5) for (let j = -l / 2 - m; j <= l / 2 + m + .1; j += 3.5) { const k = om(x + i * c + j * s, z - i * s + j * c); if (k < 0) continue; if (occ[k]) return false; a.push(k); } return a; };
  const base = (x, z, yaw, w, l) => { const c = Math.cos(yaw), s = Math.sin(yaw); let lo = 1e9; for (const i of [-.5, .5]) for (const j of [-.5, .5]) lo = Math.min(lo, hAt(x + i * w * c + j * l * s, z - i * w * s + j * l * c)); return lo; };
  const put = (t, x, z, yaw, w, h, l, rh, col, roof, m = 1.5) => { const f = free(x, z, yaw, w, l, m); if (!f) return false; const y = base(x, z, yaw, w, l); if (y < 2.2 || wet(x, z)) return false; for (const k of f) occ[k] = 1; { const c = Math.cos(yaw), s = Math.sin(yaw), q = (i, j) => [x + i * w * c + j * l * s, z - i * w * s + j * l * c]; g.globalCompositeOperation = 'lighten'; g.fillStyle = '#000058'; g.beginPath(); [[-.62, -.6], [.62, -.6], [.62, .6], [-.62, .6]].forEach((e, i) => { const o = px(q(e[0], e[1])); i ? g.lineTo(o[0], o[1]) : g.moveTo(o[0], o[1]); }); g.fill(); g.globalCompositeOperation = 'lighter'; } add(t, x, y, z, yaw, w, h, l, rh, col, R(), roof); return true; };
  const lamp = (x, z, h, I, c, pool = 1) => { const y = Math.max(0, hAt(x, z)); lamps.push([x, y + h, z, I, c[0], c[1], c[2], pool]); };
  const SOD = [1, .62, .27], LED = [1, .86, .66];
  // --- streets
  const along = (s, a0, a1, wob = 9, ph = 0) => { const o = []; for (let a = a0; a <= a1; a += 20) o.push(W(a, s + wob * Math.sin(a * .0063 + ph) + wob * .5 * Math.sin(a * .017 + ph * 2))); return o; };
  const cross = (a, s0, s1, sk = 0) => { const o = []; for (let s = s0; s <= s1; s += 20) o.push(W(a + sk * (s - s0) + 7 * Math.sin(s * .011 + a), s)); return o; };
  const streets = [[along(46, 20, 2170, 3), 8.5], [along(128, 330, 1980, 9, 1), 7], [along(212, 120, 2080, 12, 2), 7], [along(300, 420, 1900, 14, 3), 6], [along(392, 240, 2000, 18, 4), 6.5], [along(486, 560, 1780, 20, 5), 5.5], [along(590, 640, 1650, 24, 6), 5.5], [along(700, 760, 1500, 24, 7), 5.5]];
  for (const [a, e, sk] of [[60, 230, 0], [260, 400, .04], [440, 500, -.05], [620, 610, .03], [790, 720, -.04], [940, 600, .02], [1090, 860, .05], [1240, 610, -.03], [1390, 720, .03], [1550, 610, -.05], [1720, 500, .04], [1890, 400, -.03], [2050, 230, .02]]) streets.push([cross(a, 46, e, sk), 6]);
  for (const [p, w] of streets) { line(p, w + 4.5, '#000030'); line(p, w, '#ff0000'); mark(p, w / 2 + 3); }
  // quay apron, fish harbour, container yard, squares
  const poly = (pts, col) => { g.fillStyle = col; g.beginPath(); pts.forEach((p, i) => { const q = px(p); i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]); }); g.fill(); };
  poly([W(-30, -14), W(2190, -14), W(2190, 40), W(-30, 40)], '#0000d0'); poly([W(-20, 40), W(420, 40), W(400, 200), W(-20, 180)], '#0000a8'); poly([W(890, 60), W(985, 60), W(985, 118), W(890, 118)], '#0000ff'); poly([W(1100, 402), W(1190, 402), W(1190, 470), W(1100, 470)], '#000090');
  // --- quay structures
  const rot = yaw0; for (let a = 0; a < 2180; a += 40) { const p = W(a + 20, -4); add('slab', p[0], -7, p[1], rot, 40.2, 10.5, 24, 0, [.3, .3, .29], R(), [0, 0, 0]); }
  const pier = (a, len, w) => { const p = W(a, -14 - len / 2); add('slab', p[0], -6, p[1], rot, w, 9.1, len, 0, [.3, .3, .3], R(), [0, 0, 0]); for (let s = 20; s < len; s += 38) { const q = W(a + w * .4, -14 - s); lamps.push([q[0], 10, q[1], .8, ...LED, 0]); } };
  pier(520, 130, 15); pier(840, 90, 12); pier(1180, 150, 18); pier(1500, 70, 8); pier(1590, 70, 8); pier(1680, 70, 8);
  { let prev = null; for (let i = 0; i <= 26; i++) { const p = W(2140 - i * 17, -20 - 260 * Math.sin(Math.min(1, i / 15) * 1.5708)); if (prev) { const dx = p[0] - prev[0], dz = p[1] - prev[1], L = Math.hypot(dx, dz); add('slab', (p[0] + prev[0]) / 2, -6, (p[1] + prev[1]) / 2, Math.atan2(dx, dz), 9 + R() * 2, 8.6 + R() * .7, L + 3, 0, [.2, .2, .2], R(), [0, 0, 0]); } prev = p; } add('tank', prev[0], 2.5, prev[1], 0, 3.4, 9, 3.4, 2, [.7, .7, .68], .3, [.3, .04, .03]); lamps.push([prev[0], 13.5, prev[1], 7, .3, 1, .45, 0]); }
  // wharf houses along the quay with gables to the water
  for (let a = 700; a < 1480;) { const w = 7.5 + R() * 3.5; if (R() < .93 && !(a > 880 && a < 990)) { const p = W(a + w / 2, 25 + R() * 1.5); put('house', p[0], p[1], yaw0, w, 7.5 + R() * 3.5, 19 + R() * 5, w * .55, pick(WALL.slice(0, 6)), pick(ROOF), .1); } a += w + (R() < .15 ? 7 : .8); }
  // industry at the south end
  for (const [a, s, w, l, h, t] of [[40, 95, 52, 34, 9, 'shed'], [120, 98, 64, 40, 11, 'shed'], [215, 92, 46, 30, 8, 'flat'], [300, 100, 70, 38, 10, 'shed'], [385, 95, 40, 34, 13, 'flat'], [70, 155, 48, 28, 8, 'flat'], [170, 160, 60, 30, 9, 'shed'], [2030, 100, 44, 30, 8, 'shed'], [2100, 96, 40, 28, 7, 'flat']]) { const p = W(a, s); put(t, p[0], p[1], yaw0 + Math.PI / 2 * (R() < .5 ? 0 : 2), w * .8, h, l, t === 'shed' ? 3 : 2.2, pick(GREY), pick(ROOF.slice(4)), 0); }
  for (let i = 0; i < 7; i++) { const p = W(-60 - (i % 4) * 26, 70 + ((i / 4) | 0) * 30); add('tank', p[0], base(p[0], p[1], 0, 20, 20), p[1], 0, 18 + (i % 3) * 3, 11 + (i % 2) * 3, 18 + (i % 3) * 3, 2.4, [.66, .66, .63], R(), [.6, .6, .58]); }
  for (const a of [180, 330]) { const p = W(a, -2); add('crane', p[0], 3.4, p[1], yaw0 + Math.PI + (a - 250) * .003, 11, 17, 11, 13, a > 200 ? [.6, .34, .03] : [.1, .2, .42], R(), [.2, .2, .2]); lamp(p[0], p[1], 34, 2.5, [1, .1, .05], 0); }
  for (let i = 0; i < 150; i++) { const st = i % 3, a = 100 + ((i / 3) | 0) % 25 * 6.8, s = 8 + (((i / 75) | 0) * 9.5), p = W(a + 90, s + 4), y = 3.45 + st * 2.6; if (R() < .72 || st === 0) add('box', p[0], y, p[1], yaw0 + Math.PI / 2, 2.44, 2.55, 6.1, 0, pick([[.3, .06, .04], [.05, .14, .28], [.35, .2, .05], [.12, .22, .14], [.4, .4, .4], [.36, .1, .03]]), R(), [0, 0, 0]); }
  { const p = W(1145, 436); put('church', p[0], p[1], yaw0 + Math.PI, 26, 9, 34, 8, [.7, .69, .66], [.055, .06, .062], 4); lamp(p[0] + 14, p[1] + 10, 6, 1.6, LED); }
  // --- town blocks: buildings line both sides of every street; denser and taller near the centre
  for (const [p, sw] of streets) { let d = 14; for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L;
    for (; d < L; d += 13 + R() * 7) for (const s of [-1, 1]) { const x0 = a[0] + dx * d, z0 = a[1] + dz * d, al = (x0 - Q0[0]) * TX + (z0 - Q0[1]) * TZ, si = (x0 - Q0[0]) * NX + (z0 - Q0[1]) * NZ, cen = Math.exp(-(((al - 1000) / 520) ** 2) - ((si - 130) / 190) ** 2), yaw = Math.atan2(dx, dz) + (s > 0 ? 0 : Math.PI); if (R() > .86 + .14 * cen) continue;
      const big = R() < cen * .75; let w, l, h, rh, t; if (big) { w = 11 + R() * 4; l = 15 + R() * 14; h = 6.4 + (R() * 3 | 0) * 2.9; t = R() < .28 ? 'flat' : 'house'; rh = t === 'flat' ? 2.4 : w * .32; } else { w = 7.6 + R() * 2.6; l = 9 + R() * 5; h = 3.4 + (R() < .55 ? 2.4 : 0); t = R() < .25 ? 'ell' : 'house'; if (t === 'ell') { w *= 1.35; } rh = w * (.3 + R() * .16); }
      const off = sw / 2 + (big ? 4 : 6.5) + w / 2 + R() * (big ? 1 : 5), x = x0 - dz * s * off, z = z0 + dx * s * off; put(t, x, z, yaw + (R() - .5) * (big ? .02 : .12) + (!big && R() < .3 ? Math.PI / 2 : 0), w, h, l, rh, pick(big ? WALL.concat(GREY) : WALL), pick(ROOF), big ? 1 : 2.4); }
    d -= L; } }
  // street lamps and parked cars
  for (const [p, sw] of streets) { let d = 8, side = 1; for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L; for (; d < L; d += 32, side = -side) lamp(a[0] + dx * d - dz * side * (sw / 2 + .8), a[1] + dz * d + dx * side * (sw / 2 + .8), 7.5, 1, R() < .55 ? SOD : LED); d -= L;
    if (R() < .5) for (let k = 0; k < 2; k++) { const e = R() * L, o = (sw / 2 - .3) * (R() < .5 ? 1 : -1), x = a[0] + dx * e - dz * o, z = a[1] + dz * e + dx * o; add('car', x, hAt(x, z), z, Math.atan2(dx, dz), 1.85, 1.5, 4.5, 0, pick([[.5, .5, .5], [.03, .03, .035], [.3, .02, .02], [.05, .1, .2], [.65, .65, .63], [.2, .21, .22]]), R(), [0, 0, 0]); } } }
  for (let i = 0; i < 70; i++) { const p = W(895 + (i % 10) * 9, 68 + ((i / 10) | 0) * 7.2); if (R() < .6) add('car', p[0], hAt(p[0], p[1]), p[1], yaw0, 1.85, 1.5, 4.5, 0, pick([[.5, .5, .5], [.03, .03, .035], [.3, .02, .02], [.05, .1, .2], [.65, .65, .63]]), R(), [0, 0, 0]); }
  for (let a = 10; a < 2180; a += 46) { const p = W(a, 4); lamp(p[0], p[1], 11, 1.7, a < 480 ? LED : SOD); }
  // --- boats
  const boat = (a, s, yaw, l, col) => { const p = W(a, s); add(l > 40 ? 'ferry' : 'boat', p[0], -.4, p[1], yaw0 + yaw, l * (l > 40 ? .17 : .29), l > 40 ? 6.5 : l * .13, l, l > 40 ? 3.1 : l * .13, col, R(), [.1, .1, .1]); if (l > 40) for (let k = -3; k < 4; k++) { const q = W(a + k * l * .1, s); lamps.push([q[0], 16, q[1], .9, ...LED, 0]); } };
  boat(620, -31, Math.PI / 2, 92, [.6, .6, .6]); boat(330, -27, -Math.PI / 2, 66, [.03, .06, .13]); boat(1204, -90, 0, 48, [.35, .04, .03]);
  for (const a of [490, 548, 862, 818, 1152, 1210]) for (let s = 0; s < 3; s++) if (R() < .75) boat(a, -34 - s * 27, R() < .5 ? 0 : Math.PI, 17 + R() * 9, pick([[.5, .5, .5], [.05, .12, .3], [.3, .04, .03], [.05, .2, .12]]));
  for (const a of [1500, 1590, 1680]) for (let k = 0; k < 22; k++) if (R() < .85) boat(a + (k & 1 ? 9 : -9), -20 - (k >> 1) * 5.6, (k & 1 ? -1 : 1) * Math.PI / 2, 7 + R() * 5, pick([[.7, .7, .7], [.66, .66, .64], [.06, .1, .25]]));
  const ships = [[1700, 14600, .4, 105, [.04, .05, .1]], [3300, 9900, 2.9, 24, [.4, .05, .04]], [9800, 18900, 1.2, 140, [.25, .05, .03]], [-13500, 15200, -1.9, 84, [.05, .1, .2]], [800, 3400, 3.3, 19, [.5, .5, .5]]]; for (const [x, z, y, l, c] of ships) { add(l > 40 ? 'ferry' : 'boat', x, -.4, z, y, l * (l > 40 ? .16 : .29), l > 40 ? 8 : l * .13, l, l > 40 ? 3.1 : l * .13, c, R(), [.1, .1, .1]); lamps.push([x, 22, z, 3, 1, .9, .75, 0]); }
  // --- rural roads
  const roads = []; for (const [a, b] of ROADS) { const p = astar(a, b, hAt, wet); if (p) roads.push(p); }
  let cabins = 0; for (const p of roads) { let d = 0; for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), dx = (b[0] - a[0]) / L, dz = (b[1] - a[1]) / L; const nr = Math.hypot(a[0] - TOWN.x, a[1] - TOWN.z);
    for (; d < L; d += 45 + R() * 30) { const x = a[0] + dx * d, z = a[1] + dz * d; if (nr < 5200 && !wet(x, z) && Math.max(Math.abs(x - rx - rs / 2), Math.abs(z - rz - rs / 2)) > rs * .36) lamp(x - dz * 5, z + dx * 5, 7.5, .9, SOD, 0);
      const s = R() < .5 ? 1 : -1, o = 16 + R() * R() * 170, hx = x - dz * s * o, hz = z + dx * s * o, h = hAt(hx, hz), sl = Math.hypot(hAt(hx + 12, hz) - h, hAt(hx, hz + 12) - h) / 12; if (h < 4 || h > 330 || sl > .2 || wet(hx, hz) || (hx > rx && hx < rx + rs && hz > rz && hz < rz + rs) || R() > (nr < 6500 ? .75 : .42) * (sl < .09 ? 1 : .5)) continue;
      const y = Math.atan2(dx, dz) + (R() - .5) * .8, bs = (ax, az, w, l) => base(ax, az, y, w, l), w = 7.5 + R() * 2, l = 10 + R() * 4; add('house', hx, bs(hx, hz, w, l), hz, y, w, 3.6 + (R() < .5 ? 2.2 : 0), l, w * .42, pick(WALL), R(), pick(ROOF)); cabins++; if (R() < .6) lamp(hx + 7, hz + 5, 4, .35, LED, 0);
      if (R() < .4) { const bx = hx + Math.cos(y) * 24 * s, bz = hz - Math.sin(y) * 24 * s, bw = 11 + R() * 4, bl = 20 + R() * 16; if (!wet(bx, bz) && hAt(bx, bz) > 3) add('house', bx, bs(bx, bz, bw, bl), bz, y + 1.57, bw, 5, bl, bw * .45, WALL[(R() * 2) | 0], R(), pick(ROOF)); } }
    d -= L; } }
  { const p = [16150, 21400]; add('tank', p[0], Math.max(2, hAt(p[0], p[1])), p[1], 0, 6, 16, 6, 3, [.7, .7, .68], .5, [.3, .03, .02]); lamps.push([p[0], Math.max(2, hAt(p[0], p[1])) + 17, p[1], 9, 1, .95, .8, 0]); }
  // light pools into the canvas
  g.globalCompositeOperation = 'lighter'; for (const l of lamps) { if (!l[7]) continue; const q = px([l[0], l[2]]), r = 19 * K; if (q[0] < -r || q[1] < -r || q[0] > CN + r || q[1] > CN + r) continue; const gr = g.createRadialGradient(q[0], q[1], 0, q[0], q[1], r); gr.addColorStop(0, 'rgb(0,190,0)'); gr.addColorStop(.25, 'rgb(0,105,0)'); gr.addColorStop(.55, 'rgb(0,30,0)'); gr.addColorStop(1, 'rgb(0,0,0)'); g.fillStyle = gr; g.fillRect(q[0] - r, q[1] - r, 2 * r, 2 * r); }

  // --- GPU objects
  const group = new THREE.Group(), mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: u, vertexShader: VS, fragmentShader: FS, side: THREE.DoubleSide }); group.matrixAutoUpdate = false; ctx.worldScene.add(group);
  const shadowScene = new THREE.Scene(), sm = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: { ...u, uRect: { value: new THREE.Vector3(rx, rz, rs) } }, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    vertexShader: `in vec4 iP;in vec4 iD;uniform vec3 uRect,uKeyDir;void main(){vec3 q=position;float y=q.y<=1.?max(q.y,0.)*iD.y:iD.y+(q.y-1.)*iD.w;vec3 l=vec3(q.x*iD.x,y,q.z*iD.z);float c=cos(iP.w),s=sin(iP.w);vec2 w=vec2(l.x*c+l.z*s,-l.x*s+l.z*c)+iP.xz;y+=iP.y>0.?0.:iP.y-3.4;w-=uKeyDir.xz/max(uKeyDir.y,.09)*max(y,0.);gl_Position=vec4((w-uRect.xy)/uRect.z*2.-1.,0.,1.);}`, fragmentShader: PRECISION + 'layout(location=0) out vec4 o;void main(){o=vec4(0.,0.,0.,1.);}' });
  let tris = 0; for (const k in inst) { const a = inst[k], n = a.length, geo = S[k], b = new Float32Array(n * 16); a.forEach((v, i) => b.set(v, i * 16)); const ib = new THREE.InstancedInterleavedBuffer(b, 16); geo.setAttribute('iP', new THREE.InterleavedBufferAttribute(ib, 4, 0)); geo.setAttribute('iD', new THREE.InterleavedBufferAttribute(ib, 4, 4)); geo.setAttribute('iC', new THREE.InterleavedBufferAttribute(ib, 4, 8)); geo.setAttribute('iR', new THREE.InterleavedBufferAttribute(ib, 4, 12)); geo.instanceCount = n; tris += n * geo.attributes.position.count / 3;
    const m = new THREE.Mesh(geo, mat); m.frustumCulled = false; m.matrixAutoUpdate = false; m.renderOrder = 1; group.add(m); if (k !== 'slab') { const s = new THREE.Mesh(geo, sm); s.frustumCulled = false; shadowScene.add(s); } }
  // town map = canvas rgb + projected building shadows in a
  const tex = new THREE.CanvasTexture(cv); tex.flipY = false; tex.colorSpace = THREE.NoColorSpace; tex.generateMipmaps = false; tex.minFilter = THREE.LinearFilter;
  const map = makeRT(CN, CN, { type: THREE.UnsignedByteType, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: 8 }), blit = fsMaterial('uniform sampler2D t;layout(location=0) out vec4 o;void main(){o=vec4(texture(t,vUv).rgb,0.);}', { t: { value: tex } }), oc_ = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  u.uTTown.value = map.texture; u.uTTownR.value.set(rx, rz, rs, 0);
  function shadows() { const r = ctx.renderer, ac = r.autoClear, p = r.getRenderTarget(); map.texture.generateMipmaps = false; runPass(r, blit, map); map.texture.generateMipmaps = true; r.autoClear = false; r.setRenderTarget(map); r.render(shadowScene, oc_); r.setRenderTarget(p); r.autoClear = ac; }
  // --- lamp sprites: energy-conserving points, additive, no heat
  const lg = new THREE.InstancedBufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); lg.setIndex([0, 1, 2, 0, 2, 3]); { const b = new Float32Array(lamps.length * 8); lamps.forEach((l, i) => b.set(l, i * 8)); const ib = new THREE.InstancedInterleavedBuffer(b, 8); lg.setAttribute('iL', new THREE.InterleavedBufferAttribute(ib, 4, 0)); lg.setAttribute('iC', new THREE.InterleavedBufferAttribute(ib, 4, 4)); lg.instanceCount = lamps.length; }
  const lm = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, uniforms: u, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    vertexShader: `in vec4 iL;in vec4 iC;uniform vec3 uCamPos;uniform vec2 uRes;uniform float uNight,uTime;out vec2 vP;out vec3 vC;out vec3 vW;` + CURVE + `void main(){vec3 r=iL.xyz-uCamPos;float d=length(r);r.y-=curveDrop(r.xz);vec4 c=projectionMatrix*mat4(mat3(viewMatrix))*vec4(r,1.);float f=projectionMatrix[1][1]*uRes.y*.5,rp=max(1.25,.55*f/d),on=smoothstep(.25,.6,uNight);
      float I=iL.w*.55,sc=.8+.2*sin(uTime*(5.+fract(iL.x)*7.)+iL.z);sc=mix(1.,sc,smoothstep(3000.,15000.,d));float L=I*f*f/(d*d*3.*rp*rp);L=min(L,1.6*iL.w);vC=iC.rgb*L*on*sc;vP=position.xy;vW=iL.xyz;c.z-=.0004*c.w*step(d,20000.);gl_Position=on<=0.?vec4(2.,2.,2.,1.):c+vec4(position.xy*rp/uRes*2.*c.w*1.6,0.,0.);}`,
    fragmentShader: PRECISION + 'in vec2 vP;in vec3 vC;in vec3 vW;uniform float uTDbg;' + OUT + COMMON + ATMO_GLSL + `void main(){float r=dot(vP,vP);if(r>1.)discard;float k=exp(-r*4.)*(1.-r);vec3 c=max(vec3(0),atmoApply(vC*k,vW)-atmoApply(vec3(0),vW));oColor=vec4(uTDbg>.5&&uTDbg<1.5?vec3(0):c,0.);oData=vec4(0);}` });
  const lamps_ = new THREE.Mesh(lg, lm); lamps_.frustumCulled = false; lamps_.matrixAutoUpdate = false; lamps_.renderOrder = 1100; ctx.worldScene.add(lamps_);
  // --- road distance field for the land-use mask: r = 1 - d/64 m
  const road = makeRT(2048, 2048, { type: THREE.UnsignedByteType }), rp = [], ra = []; for (const p of roads) for (let i = 0; i < p.length - 1; i++) { const a = p[i], b = p[i + 1], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ux = (b[0] - a[0]) / L * 70, uz = (b[1] - a[1]) / L * 70, q = [[a[0] - ux + uz, a[1] - uz - ux], [a[0] - ux - uz, a[1] - uz + ux], [b[0] + ux - uz, b[1] + uz + ux], [b[0] + ux + uz, b[1] + uz - ux]]; for (const k of [0, 1, 2, 0, 2, 3]) { rp.push(q[k][0], q[k][1], 0); ra.push(a[0], a[1], b[0], b[1]); } }
  { const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rp, 3)); rg.setAttribute('aS', new THREE.Float32BufferAttribute(ra, 4)); const rm = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, side: THREE.DoubleSide, depthTest: false, depthWrite: false, transparent: true, blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, vertexShader: `in vec4 aS;out vec2 p;flat out vec4 s;void main(){p=position.xy;s=aS;gl_Position=vec4(p/${SIZE / 2}.,0.,1.);}`, fragmentShader: PRECISION + 'in vec2 p;flat in vec4 s;layout(location=0) out vec4 o;void main(){vec2 b=s.zw-s.xy,a=p-s.xy;float d=length(a-b*clamp(dot(a,b)/dot(b,b),0.,1.));o=vec4(max(0.,1.-d/64.));}' });
    const sc = new THREE.Scene(), ms = new THREE.Mesh(rg, rm); ms.frustumCulled = false; sc.add(ms); const r = ctx.renderer, pr = r.getRenderTarget(); r.setRenderTarget(road); r.clear(); r.render(sc, oc_); r.setRenderTarget(pr); rg.dispose(); rm.dispose(); }
  return { road, shadows, roads, lamps: lamps_, stats: { buildings: Object.values(inst).reduce((a, b) => a + b.length, 0), lamps: lamps.length, tris, cabins }, update(cx, cy, cz) { group.visible = Math.hypot(cx - 6000, cz - 6000) < 60000; lamps_.visible = ctx.U.uNight.value > .25; } };
}
