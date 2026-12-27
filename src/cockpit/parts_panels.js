// Engraved, backlit control panels. Each panel is a bevelled plate (static builder) with a face quad in a shared atlas (colour+legend mask, normal/roughness/metal), and real 3D knobs, switches and guards.
// Panel-local units are millimetres: origin at the plate centre, +x right, +y up, +z out of the face.
import * as THREE from 'three';
import { fsMaterial, runPass } from '../core/fsq.js';
import { COMMON } from '../core/glsl.js';
import { Builder, M, LAYER, rrect, clamp } from './parts_geo.js';

export const MAT = {
  face: M(0x2d3133, .66), struct: M(0x34383a, .62), tub: M(0x222526, .72), black: M(0x121415, .6), blackSoft: M(0x17191a, .74, 0, LAYER.grip), bow: M(0x161819, .58), hood: M(0x1a1c1d, .93, 0, LAYER.hood),
  steel: M(0x8a8d8e, .36, .9, LAYER.metal), darkSteel: M(0x4b4e50, .42, .85, LAYER.metal), alu: M(0xa3a6a6, .42, .85, LAYER.metal), knob: M(0x1c1e1f, .5, 0, LAYER.grip), lever: M(0x9a9d9c, .3, .9, LAYER.metal), white: M(0xd9ddd8, .5), red: M(0xb8231a, .42), yellow: M(0xe3b71c, .5), rubber: M(0x141516, .8, 0, LAYER.grip), thread: M(0x4a4d46, .9, 0, LAYER.web), seal: M(0x8b8474, .75, 0, LAYER.grip), cable: M(0x1a1b1c, .55, 0, LAYER.grip), orange: M(0xc2571c, .6), zinc: M(0x9a9070, .45, .7, LAYER.metal), placard: M(0xb8bab4, .45),
};
const FONT = '"Arial Narrow","Helvetica Neue",Arial,sans-serif', mm = .001;

export class Panels {
  constructor(S, rand) { this.S = S; this.B = new Builder(); this.aP = []; this.items = []; this.rand = rand; }
  // plate of w x h mm at pos (m) with rotation; fn(P) decorates it
  add(w, h, pos, rot, fn, o = {}) {
    const t = o.t ?? 4, r = o.r ?? 2.5, S = this.S; S.at(pos, rot, () => { S.use(o.mat || MAT.face).extrude(rrect(w * mm, h * mm, r * mm), t * mm, .8 * mm, { cap: false, ao0: .35 }); });
    let P; this.B.at(pos, rot, () => S.at(pos, rot, () => { P = this.region(w, h, t, Math.max(.4, r - .8), .8); P.base = o.base || '#2d3133'; if (o.screws !== false) { const e = o.inset ?? 5.2; for (const [a, b] of o.screws || [[-1, -1], [1, -1], [1, 1], [-1, 1]]) P.dzus(a * (w / 2 - e), b * (h / 2 - e)); } fn(P); })); return P;
  }
  region(w, h, z, r, ins = 0) {
    const it = { w, h, cmds: [], v: [] }, out = rrect((w - 2 * ins) * mm, (h - 2 * ins) * mm, Math.max(.3, r) * mm), B = this.B; B.use(MAT.face); const c = B.vert(0, 0, z * mm, 0, 0, 1, 0, 0); it.v.push([c, 0, 0]);
    const k = out.map(p => { const i = B.vert(p[0], p[1], z * mm, 0, 0, 1, p[0], p[1]); it.v.push([i, p[0] / mm, p[1] / mm]); return i; }); for (let i = 0; i < k.length; i++) B.tri(c, k[i], k[(i + 1) % k.length]);
    this.items.push(it); return new Face(this, it, z);
  }
  bake(ctx, W = 4096, H = 2048) {
    const it = this.items.slice().sort((a, b) => b.h - a.h); let S = 4.6; for (; ; S *= .985) { let x = 2, y = 2, row = 0, ok = true; for (const p of it) { const w = Math.ceil(p.w * S) + 6, h = Math.ceil(p.h * S) + 6; if (x + w > W) { x = 2; y += row; row = 0; } if (y + h > H) { ok = false; break; } p.x = x + 3; p.y = y + 3; x += w; row = Math.max(row, h); } if (ok) break; }
    this.scale = S; const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; return c.getContext('2d'); }, C = mk(), G = mk(), L = mk(); C.fillStyle = '#2d3133'; C.fillRect(0, 0, W, H); G.fillStyle = '#808080'; G.fillRect(0, 0, W, H); L.fillStyle = '#000'; L.fillRect(0, 0, W, H);
    for (const p of it) { for (const x of [C, G, L]) { x.save(); x.beginPath(); x.rect(p.x - 3, p.y - 3, p.w * S + 6, p.h * S + 6); x.clip(); x.translate(p.x + p.w * S / 2, p.y + p.h * S / 2); x.scale(S, S); x.lineCap = x.lineJoin = 'round'; } for (const f of p.cmds) f(C, G, L); for (const x of [C, G, L]) x.restore(); }
    const n = this.B.p.length / 3, aP = new Float32Array(n * 2); for (const p of it) for (const [i, x, y] of p.v) { aP[i * 2] = (p.x + (x + p.w / 2) * S) / W; aP[i * 2 + 1] = 1 - (p.y + (p.h / 2 - y) * S) / H; }
    const tx = x => { const t = new THREE.CanvasTexture(x.canvas); t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; return t; }, tC = tx(C), tG = tx(G), tL = tx(L);
    const rt = () => new THREE.WebGLRenderTarget(W, H, { type: THREE.UnsignedByteType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 8 }), A = rt(), N = rt(), u = { tC: { value: tC }, tG: { value: tG }, tL: { value: tL } }, px = `vec2(1./${W}.,1./${H}.)`;
    const head = `layout(location=0) out vec4 o;uniform sampler2D tC,tG,tL;` + COMMON + `float hh(vec2 u){return texture(tG,u).r;}`;
    // colour is stored as sqrt(linear); worn high edges (height above local mean) lose paint
    const mA = fsMaterial(head + `void main(){vec3 c=texture(tC,vUv).rgb;vec3 l=mix(c/12.92,pow((c+.055)/1.055,vec3(2.4)),step(.04045,c));vec4 g=texture(tL,vUv);vec2 p=vUv*vec2(${W}.,${H}.),e=${px}*2.;float h=hh(vUv),m=(hh(vUv+e*vec2(1,0))+hh(vUv-e*vec2(1,0))+hh(vUv+e*vec2(0,1))+hh(vUv-e*vec2(0,1)))*.25;float ed=max(0.,h-m)*9.*smoothstep(.42,.7,fbm(p*.03,4));float cav=clamp((m-h)*5.,0.,.7);l=mix(l,vec3(.22),clamp(ed,0.,.55)*(1.-g.r));l*=1.-cav*(1.-g.r);l*=.9+.2*fbm(p*.011,4);l*=mix(1.,.8+.2*vnoise(p*.35),g.r);o=vec4(sqrt(max(l,0.)),g.r*(1.-g.b));}`, u);
    const mB = fsMaterial(head + `void main(){vec2 e=${px};float dx=hh(vUv+e*vec2(1,0))-hh(vUv-e*vec2(1,0)),dy=hh(vUv+e*vec2(0,1))-hh(vUv-e*vec2(0,1));vec3 n=normalize(vec3(-vec2(dx,dy)*2.6,1.));vec4 g=texture(tL,vUv);o=vec4(n.xy*.5+.5,mix(.66,.3,g.g)-.0*g.r,g.b);}`, u);
    runPass(ctx.renderer, mA, A); runPass(ctx.renderer, mB, N); for (const t of [tC, tG, tL, mA, mB]) t.dispose(); for (const x of [C, G, L]) x.canvas.width = 1;
    const g = this.B.build(); g.setAttribute('aP', new THREE.BufferAttribute(aP, 2)); return { geo: g, A: A.texture, N: N.texture };
  }
}

// Drawing + hardware for one face. Canvas y is down, so all helpers flip.
class Face {
  constructor(owner, it, z) { this.o = owner; this.it = it; this.z = z; this.S = owner.S; this.w = it.w; this.h = it.h; it.cmds.push((C) => { C.fillStyle = this.base || '#2d3133'; C.fillRect(-this.w / 2 - 1, -this.h / 2 - 1, this.w + 2, this.h + 2); }); }
  d(f) { this.it.cmds.push(f); return this; }
  text(s, x, y, size = 3.4, o = {}) { return this.d((C, G, L) => { for (const [c, col] of [[C, o.color || '#d9ddd8'], [G, o.raise ? '#a8a8a8' : '#747474'], [L, o.unlit ? 'rgba(0,0,0,0)' : '#f00']]) { c.save(); c.translate(x, -y); if (o.rot) c.rotate(-o.rot); c.font = `${o.weight || 700} ${size}px ${FONT}`; c.textAlign = o.align || 'center'; c.textBaseline = 'middle'; if ('letterSpacing' in c) c.letterSpacing = (size * .06).toFixed(2) + 'px'; c.fillStyle = col; String(s).split('\n').forEach((l, i, a) => c.fillText(l, 0, (i - (a.length - 1) / 2) * size * 1.12)); c.restore(); } }); }
  line(pts, w = .45, o = {}) { return this.d((C, G, L) => { for (const [c, col] of [[C, o.color || '#c9cdc8'], [G, '#787878'], [L, o.unlit ? 'rgba(0,0,0,0)' : '#f00']]) { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(p[0], -p[1]) : c.moveTo(p[0], -p[1])); if (o.close) c.closePath(); c.stroke(); } }); }
  arc(x, y, r, a0, a1, w = .45) { const P = []; for (let i = 0; i <= 20; i++) { const a = a0 + (a1 - a0) * i / 20; P.push([x + Math.cos(a) * r, y + Math.sin(a) * r]); } return this.line(P, w); }
  frame(x, y, w, h, o = {}) { return this.line([[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]], o.lw || .45, { ...o, close: true }); }
  // recessed or raised field
  field(x, y, w, h, r, depth, color, gloss = 0) { return this.d((C, G, L) => { for (const c of [C, G, L]) { c.beginPath(); c.roundRect(x - w / 2, -y - h / 2, w, h, r); } if (color) { C.fillStyle = color; C.fill(); } const v = clamp(128 + depth * 60, 0, 255) | 0; G.fillStyle = `rgb(${v},${v},${v})`; G.fill(); if (gloss) { L.fillStyle = `rgb(0,${gloss * 255 | 0},0)`; L.fill(); } if (depth < 0) { C.save(); C.clip(); C.strokeStyle = 'rgba(0,0,0,.55)'; C.lineWidth = 1.6; C.strokeRect(x - w / 2, -y - h / 2, w, h); C.restore(); } }); }
  groove(pts, w = .7) { return this.d((C, G) => { for (const [c, col] of [[C, '#0b0c0c'], [G, '#303030']]) { c.strokeStyle = col; c.lineWidth = w; c.beginPath(); pts.forEach((p, i) => i ? c.lineTo(p[0], -p[1]) : c.moveTo(p[0], -p[1])); c.stroke(); } }); }
  hatch(x, y, w, h, r = 1.5, pitch = 6) { return this.d((C, G, L) => { C.save(); C.beginPath(); C.roundRect(x - w / 2, -y - h / 2, w, h, r); C.fillStyle = '#e0b21a'; C.fill(); C.clip(); C.strokeStyle = '#121212'; C.lineWidth = pitch * .72; for (let i = -40; i < 40; i++) { C.beginPath(); C.moveTo(x + i * pitch * 1.42 - h, -y + h); C.lineTo(x + i * pitch * 1.42 + h, -y - h); C.stroke(); } C.restore(); }); }
  shade(x, y, r, a = .75) { return this.d(C => { const g = C.createRadialGradient(x, -y, r * .72, x, -y, r * 1.75); g.addColorStop(0, `rgba(0,0,0,${a})`); g.addColorStop(.35, `rgba(0,0,0,${a * .55})`); g.addColorStop(1, 'rgba(0,0,0,0)'); C.fillStyle = g; C.beginPath(); C.arc(x, -y, r * 1.8, 0, 7); C.fill(); }); }
  dzus(x, y, r = 3.1) { const a = this.o.rand() * 3; this.d((C, G, L) => { C.fillStyle = '#090a0a'; C.beginPath(); C.arc(x, -y, r + .55, 0, 7); C.fill(); C.fillStyle = '#6f7271'; C.beginPath(); C.arc(x, -y, r, 0, 7); C.fill(); L.fillStyle = 'rgb(0,150,215)'; L.beginPath(); L.arc(x, -y, r, 0, 7); L.fill(); G.fillStyle = '#5c5c5c'; G.beginPath(); G.arc(x, -y, r + .5, 0, 7); G.fill(); const g = G.createRadialGradient(x, -y, 0, x, -y, r); g.addColorStop(0, '#a4a4a4'); g.addColorStop(.7, '#989898'); g.addColorStop(1, '#747474'); G.fillStyle = g; G.beginPath(); G.arc(x, -y, r, 0, 7); G.fill(); for (const [c, col] of [[C, '#0c0c0c'], [G, '#404040'], [L, '#000']]) { c.strokeStyle = col; c.lineWidth = r * .32; c.lineCap = 'butt'; c.beginPath(); c.moveTo(x - Math.cos(a) * r * .8, -y - Math.sin(a) * r * .8); c.lineTo(x + Math.cos(a) * r * .8, -y + Math.sin(a) * r * .8); c.stroke(); } }); return this; }
  in3(x, y, fn, rz = 0, dz = 0) { this.S.at([x * mm, y * mm, (this.z + dz) * mm], [0, 0, rz], fn, mm); return this; }
  // rotary knob with skirt, flutes, pointer. a: pointer angle (rad, 0 = up, + = ccw). ticks: labels around
  knob(x, y, o = {}) {
    const r = o.r || 7, h = o.h || 13, a = o.a ?? .5; this.shade(x, y, r * 1.12);
    this.in3(x, y, S => { S.use(MAT.black).lathe([[r * 1.12, 0], [r * 1.12, 2.4], [r * .9, 3.6], [r * .5, 3.6]], 20, .5, { ao0: .3, aoH: 3 }); S.use(MAT.knob).lathe([[r * .92, 3], [r * .86, h - 1.6], [r * .72, h], [0, h]], 32, .9, { flute: (t, z) => z > 3.2 && z < h - 1.4 ? 1 - .07 * Math.pow(Math.abs(Math.sin(t * (o.fl || 8))), 6) : 1, ao0: .5, aoH: 5, rad: r }); S.use(MAT.white).at([-Math.sin(a) * r * .46, Math.cos(a) * r * .46, h + .02], [0, 0, a], () => S.rbox(r * .13, r * .72, .5, .1, { skip: '-z', seg: 1 })); });
    if (o.bar) this.in3(x, y, S => S.use(MAT.knob).at([0, 0, h - 1], [0, 0, a], () => S.rbox(r * .5, r * 1.9, 6, 1.4, { skip: '-z' })));
    if (o.ticks) { const n = o.ticks.length, a0 = o.a0 ?? 2.1, a1 = o.a1 ?? -2.1; o.ticks.forEach((t, i) => { const b = n > 1 ? a0 + (a1 - a0) * i / (n - 1) : 0, c = -Math.sin(b), s = Math.cos(b); this.line([[x + c * r * 1.3, y + s * r * 1.3], [x + c * r * 1.55, y + s * r * 1.55]], .5); if (t) this.text(t, x + c * (r * 1.55 + (o.tg || 4.2)), y + s * (r * 1.55 + 2.9), o.ts || 2.7); }); }
    if (o.label) this.text(o.label, x, y + (o.ly ?? r * 1.12 + 5), o.ls || 3.2); return this;
  }
  // bat-handle toggle. t: -1..1 throw (y), locking adds collar
  toggle(x, y, o = {}) {
    const t = (o.t ?? 1) * .3, k = o.k || 1; this.shade(x, y, 5.2 * k); this.in3(x, y, S => { S.use(MAT.steel).lathe([[5.4, 0], [5.4, 2.1], [4.2, 2.1]], 6, .35, { ao0: .4, aoH: 2 }); S.lathe([[3.7, 2], [3.7, 4.6], [2.5, 5.6], [0, 5.6]], 20, .4); S.at([0, 0, 4], [o.side ? 0 : -t, o.side ? t : 0, 0], () => S.use(o.mat || MAT.lever).lathe([[1.5, 0], [1.8, 6], [2.7, 13.5], [2.5, 16], [1.4, 17.2], [0, 17.4]], 18, .9)); }, 0, 0);
    if (k !== 1) void 0; if (o.up) this.text(o.up, x, y + 10.4, o.ls || 3); if (o.dn) this.text(o.dn, x, y - 10.4, o.ls || 3); if (o.label) this.text(o.label, x, y + (o.ly ?? 15), o.ls2 || 3.3); return this;
  }
  // hinged switch guard, closed. w x h mm
  guard(x, y, w = 15, h = 32, mat = MAT.red, o = {}) {
    this.d(C => { C.fillStyle = 'rgba(0,0,0,.6)'; C.filter = 'none'; C.beginPath(); C.roundRect(x - w / 2 - 1.6, -y - h / 2 - 1.6, w + 3.2, h + 3.2, 2); C.fill(); });
    this.in3(x, y, S => { S.use(MAT.darkSteel).rbox(w + 1, h * .9, 2, .5, { skip: '-z' }); S.use(mat); const T = 1.5, d = 15;
      S.at([0, h * .06, 2], [.05, 0, 0], () => { for (const s of [-1, 1]) S.at([s * (w / 2 - T / 2), 0, d / 2 - 1], null, () => S.extrudeSide(T, h * .86, d)); S.at([0, 0, d - 1.4], null, () => S.rbox(w, h * .86, T * 1.3, .55)); S.at([0, -h * .43 + 1, d * .66], [.42, 0, 0], () => S.rbox(w, 1.6, d * .62, .5)); });
      S.use(MAT.steel).at([0, h * .44, 3.4], [0, Math.PI / 2, 0], () => { S.at([0, 0, -w / 2 - 1], null, () => S.lathe([[0, 0], [2, 0], [2, w + 2], [0, w + 2]], 14, .3)); }); }, o.rz || 0);
    if (o.label) this.text(o.label, x, y - h / 2 - 5, o.ls || 3); return this;
  }
  // square legend push button (its cap has its own atlas region so the text is engraved and lit)
  push(x, y, w, h, label, o = {}) {
    this.field(x, y, w + 2.4, h + 2.4, 1.4, -1.4, '#070808'); const z = o.z || 4.2; this.in3(x, y, S => S.use(MAT.black).extrude(rrect(w, h, 1.2), z, .6, { cap: false, ao0: .25 }));
    const B = this.o.B; let f; B.at([x * mm, y * mm, this.z * mm], null, () => { f = this.o.region(w, h, z, .9, .6); }); f.base = o.base || '#1b1d1e'; f.S = this.S; if (o.gloss !== 0) f.d((C, G, L) => { L.fillStyle = 'rgb(0,120,0)'; L.fillRect(-w, -h, 2 * w, 2 * h); }); if (label) f.text(label, 0, 0, o.size || 3, { color: o.color, unlit: o.unlit }); return this;
  }
  rocker(x, y, label, up = '+', dn = '-') { this.field(x, y, 13, 26, 2, -1.2, '#070808'); const S0 = this; this.in3(x, y, S => { for (const s of [-1, 1]) S.at([0, s * 5.6, 1.4], [-s * .16, 0, 0], () => S.use(MAT.knob).rbox(10.6, 11.4, 6, 1.1, { skip: '-z' })); }); const B = this.o.B; for (const [s, t] of [[1, up], [-1, dn]]) { let f; B.at([x * mm, (y + s * 5.6) * mm, (this.z + 1.4) * mm], [-s * .16, 0, 0], () => { f = this.o.region(8.2, 9, 3.03, .8, 0); }); f.base = '#1c1e1f'; f.text(t, 0, 0, 5); } if (label) S0.text(label, x, y + 17.4, 3); return this; }
  placard(x, y, w, h, lines, o = {}) { this.field(x, y, w, h, .8, .35, o.bg || '#b4b6b0', .4); lines.forEach((l, i) => this.text(l, x, y + h / 2 - (i + .75) * (h / (lines.length + .4)), o.size || 1.9, { color: o.fg || '#191a1a', unlit: true })); return this; }
}
Builder.prototype.extrudeSide = function (t, h, d) { return this.rbox(t, h, d, Math.min(t * .45, .6), { skip: '-z' }); };
