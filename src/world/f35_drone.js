// Jet target drone, 6.5 m long, 3.7 m span, orange/white high-visibility scheme. Owner: aircraft.
// buildDrone(ctx) -> Group in BODY frame: nose -Z, +Y up, origin at the centre of gravity. userData.set({throttle,roll,pitch}) optional.
import * as THREE from 'three';
import { foil, linspace, steps, endCap } from './f35_mesh.js';
import { Parts, lin } from './f35_parts.js';
import { partMat } from './f35_skin.js';
import { buildPlume, buildHalos } from './f35_fx.js';
import { loft, curve, lerp, clamp, sstep, EYE_Y, EYE_ST } from './f35_shape.js';
const CG = 3.55, LEN = 6.5, naca = q => 5 * (.2969 * Math.sqrt(q) - .126 * q - .3516 * q * q + .2843 * q ** 3 - .1015 * q ** 4);
// Geo stores FS -> F-35 body; shift so that the same builder yields drone coordinates
class DG extends Parts { v(st, x, y, ...r) { return super.v(st - CG + EYE_ST, x, y + EYE_Y, ...r); } }
const PAINT = [1, 1, 1], C = (x, y) => ({ x, y }), k = v => () => v;
const w = curve(0, 0, .3, .085, .8, .165, 1.6, .245, 2.6, .285, 4.2, .285, 5.4, .235, 6.2, .175), yt = curve(0, 0, .3, .075, .8, .15, 1.6, .225, 2.6, .27, 4.2, .27, 5.4, .22, 6.2, .165), yb = curve(0, 0, .3, -.07, .8, -.13, 1.6, -.20, 2.6, -.235, 4.2, -.235, 5.4, -.19, 6.2, -.155);
const BODY = q => ({ p: [C(k(0), yt), C(st => w(st) * .80, yt), C(st => w(st) * 1.05, st => -.02), C(st => w(st) * .72, yb), C(k(0), yb)], sa: 99, se: 6.2, c: [[k(.5), k(.5)], [k(.30), k(.30)], [k(.5), k(.5)]], na: q > .5 ? [6, 5, 6] : [2, 2, 2], nf: [2, 1, 1, 2] });
const cache = new WeakMap();
function geometry(q) {
  const G = new DG(), n = (a, m = 1) => Math.max(m, Math.round(a * q)), H = st => .57 + .30 * sstep(4.6, 6.2, st) + .06 * Math.exp(-st * 2), put = (p, m, a = 1) => G.v(p[0], p[1], p[2], m[0], m[1], m[2], 0, 0, H(p[0]), a, PAINT, .34, .02);
  let b = G.count; const rows = steps(.004, [.3, .05 / q], [1.6, .10 / q], [6.2, .16 / q]), nc = loft(BODY(q), rows, false, (i, j, p, m) => put(p, m)); G.quads(b, rows.length, nc);
  // wing: swept, thin, slight anhedral
  const surf = (le, te, y, t, dih) => (x, st, up) => { const l = le(x), c = te(x) - l, h = naca(clamp((st - l) / c, 0, 1)) * t * c; return [st, x, y + dih * x + (up ? h : -h)]; };
  const wing = (le, te, x0, x1, y, t, dih, rows, cols) => { const f = surf(le, te, y, t, dih), us = linspace(x0, x1, cols), i0 = G.count; for (const up of [true, false]) foil(G, us, le, te, le, te, f, up, rows, () => [0, 0], [0, 0, up ? 1 : -1], { le: true }); endCap(G, f, le, te, le(x1), te(x1), x1, rows, [0, 1, 0], () => [0, 0]); for (let i = i0; i < G.count; i++) G.c.push(...PAINT, .34, .02); };
  wing(x => 2.75 + (x - .25) * .86, x => 4.25 + (x - .25) * .22, .10, 1.85, -.06, .055, -.035, n(14, 4), n(8, 2));
  wing(x => 5.12 + (x - .2) * .80, x => 5.98 + (x - .2) * .28, .08, .92, .02, .055, 0, n(10, 3), n(5, 2));
  // canted fins
  { const kf = .42, f = (s, st, o) => { const l = lerp(4.95, 5.72, s), c = lerp(6.02, 6.28, s) - l, h = naca(clamp((st - l) / c, 0, 1)) * .055 * c * (o ? 1 : -1), y = lerp(.10, .92, s), kk = Math.hypot(1, kf); return [st, .12 + (y - .10) * kf + h / kk, y - h * kf / kk]; }, le = s => lerp(4.95, 5.72, s), te = s => lerp(6.02, 6.28, s), i0 = G.count; for (const o of [true, false]) foil(G, linspace(0, 1, n(6, 2)), le, te, le, te, f, o, n(10, 3), () => [0, 0], [0, o ? 1 : -1, 0], { le: true }); endCap(G, f, le, te, le(1), te(1), 1, n(10, 3), [0, .4, 1], () => [0, 0]); for (let i = i0; i < G.count; i++) G.c.push(...PAINT, .34, .02); }
  // dorsal intake scoop with a real opening
  { const D = [.02, .02, .022], st = steps(2.35, [2.6, .06 / q], [5.2, .2 / q]), m = n(12, 5), hgt = s => .20 * sstep(5.3, 3.2, s) + .0, wid = s => .175 * sstep(5.4, 3.6, s) + .02; b = G.count;
    for (const s of st) for (let j = 0; j <= m; j++) { const a = Math.PI * .5 * j / m, x = Math.sin(a) * wid(s), y = yt(s) - .03 + Math.pow(Math.max(0, Math.cos(a)), .8) * hgt(s), lead = -(1 - Math.cos(a) * .9) * .22 * sstep(2.6, 2.35, s) * 0 + Math.cos(a) * -.10 * sstep(2.7, 2.35, s); put([s + lead, x, y], [-.05, Math.sin(a), Math.cos(a) + .15]); } G.quads(b, st.length, m + 1);
    b = G.count; for (let i = 0; i <= 5; i++) { const s = 2.35 + i * .16; for (let j = 0; j <= m; j++) { const a = Math.PI * .5 * j / m; G.v(s - (i ? 0 : Math.cos(a) * .10), Math.sin(a) * (wid(2.35) - (i ? .012 : 0)), yt(s) - .03 + Math.pow(Math.max(0, Math.cos(a)), .8) * (hgt(2.35) - (i ? .012 : 0)) * (1 - i * .12), -.05, -Math.sin(a), -Math.cos(a), 0, 0, .6, .5 * Math.pow(1 - i / 5, 2) + .02, i ? D : PAINT, .6, 0); } } G.quads(b, 6, m + 1);
    // back plate closes the duct, matching its last ring
    b = G.count; { const s5 = 3.15, y0 = yt(s5) - .03; G.v(s5, 0, y0 - .03, -1, 0, 0, 0, 0, .6, .01, D, .9, 0); for (let j = 0; j <= m; j++) { const a = Math.PI * .5 * j / m; G.v(s5, Math.sin(a) * (wid(2.35) - .012), y0 + Math.pow(Math.max(0, Math.cos(a)), .8) * (hgt(2.35) - .012) * .4, -1, 0, 0, 0, 0, .6, .01, D, .9, 0); } for (let j = 0; j < m; j++) G.tri(b, b + 1 + j, b + 2 + j); } }
  G.mirror();
  // jet pipe
  { const pr = [[6.18, .155], [6.42, .125], [6.50, .115], [6.49, .105], [6.2, .10], [5.6, .11]], cols = n(28, 10); b = G.count; pr.forEach(([s, r], i) => { for (let j = 0; j <= cols; j++) { const a = j / cols * 2 * Math.PI, o = i < 3 ? 1 : -1; G.v(s, Math.cos(a) * r, .005 + Math.sin(a) * r, i === 2 ? .8 : .1, o * Math.cos(a), o * Math.sin(a), 0, i > 3 ? 1 : 0, i < 3 ? 1.1 : 1.8, i > 3 ? .4 : 1, i < 3 ? lin('#4a4540') : lin('#2b2420'), .4, .8); } }); G.quads(b, pr.length, cols + 1); b = G.count; G.v(5.62, 0, .005, 1, 0, 0, 0, 1.3, 1.9, .4, [.05, .04, .035], .6, .5); for (let j = 0; j <= 16; j++) G.v(5.62, Math.cos(j / 8 * Math.PI) * .11, .005 + Math.sin(j / 8 * Math.PI) * .11, 1, 0, 0, 0, j % 2 ? 1.2 : .5, 1.9, .4, [.05, .04, .035], .6, .5); for (let j = 0; j < 16; j++) G.tri(b, b + 1 + j, b + 2 + j); }
  // nose sensor, data-link blade
  G.v(0, 0, 0, -1, 0, 0, 0, 0, .6, 1, [.02, .02, .02], .3, 0);
  return G.build();
}
const PATTERN = /*glsl*/`{vec3 b=vBody;float s=b.z+3.55,ax=abs(b.x);bool pt=vColor.r>.9;
  if(pt){float wing=smoothstep(.31,.33,ax);
    float body=step(.55,s)*step(s,1.45)+step(4.15,s);
    float wOr=step(.95,ax)*step(ax,1.62);
    float o=clamp(mix(body,step(4.9,s)>.5?1.:wOr,wing),0.,1.);if(b.y>.62)o=0.;
    vec3 wh=vec3(.72,.71,.68),og=vec3(.86,.135,.014);vec3 c=mix(wh,og,o);
    float bl=step(1.45,s)*step(s,1.52)*(1.-wing);bl=max(bl,step(s,.10));c=mix(c,vec3(.02),bl);
    vec2 fw=fwidth(b.xz)+1e-5;float L=0.;
    #define LN(v,p,w) L=max(L,(1.-smoothstep(w,w+1.5*fwidth(v),abs(v-p)))*min(1.,w*2.5/fwidth(v)));
    if(wing<.5){LN(s,2.2,.003) LN(s,3.0,.003) LN(s,3.8,.003) LN(s,5.35,.003)}else if(s<4.9){float q=(s-(2.75+(ax-.25)*.86))/((4.25+(ax-.25)*.22)-(2.75+(ax-.25)*.86));LN(q,.18,.003) LN(q,.76,.004) LN(ax,.94,.003) LN(ax,1.63,.003)}
    float n1=fract(sin(dot(floor(b.xz*vec2(9.,3.)),vec2(12.9898,78.233)))*43758.5453);
    c*=1.-.45*L;c*=mix(vec3(1.),vec3(.80,.74,.66),smoothstep(5.2,6.3,s)*.8);c*=.97+.03*n1;diffuseColor.rgb=c;}}`;
export function buildDrone(ctx) {
  const sh = cache.get(ctx) || (() => { const s = { hi: geometry(1), lo: geometry(.35) }; cache.set(ctx, s); return s; })(), root = new THREE.Group(), u = { uGlow: { value: new THREE.Color(.25, .07, .015) } }; root.name = 'Drone';
  const m = sh.mat ||= partMat(ctx, 'world', { key: 'drone', u, v: 'varying vec3 vBody;varying float vGl;', vb: 'vBody=position;vGl=uv.y;', f: 'varying vec3 vBody;varying float vGl;uniform vec3 uGlow;', edit: [['#include <color_fragment>', '#include <color_fragment>\n' + PATTERN], ['#include <emissivemap_fragment>', 'totalEmissiveRadiance+=uGlow*vGl;']] });
  const lod = new THREE.LOD(); for (const [g, d] of [[sh.hi, 0], [sh.lo, 160]]) { const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = false; lod.addLevel(o, d, .05); } root.add(lod);
  const p = buildPlume(ctx, 'world', { r: .115, len: 3.2, y: .005, z: LEN - CG - .02 }); p.u.uThr.value = 1.3; root.add(p.mesh);
  const uI = { value: new THREE.Vector4(0, 1, 0, 0) }; root.add(buildHalos(ctx, 'world', [{ p: new THREE.Vector3(1.86, -.13, .75), c: [.05, 1, .22], k: 1 }, { p: new THREE.Vector3(-1.86, -.13, .75), c: [1, .04, .02], k: 1 }, { p: new THREE.Vector3(0, .28, .4), c: [1, .55, .12], k: 2 }], uI));
  const ph = Math.random() * 1.2; root.userData.set = o => { p.u.uThr.value = .7 + .8 * (o?.throttle ?? .8); const n = ctx.U.uNight.value, t = (ctx.time + ph) % 1.2; uI.value.set(0, lerp(.8, .9, n), t < .1 ? lerp(4, 2, n) : 0, 0); };
  root.userData.set({}); lod.children.forEach(c => { c.onBeforeRender = () => root.userData.set(root.userData.state); }); return root;
}
