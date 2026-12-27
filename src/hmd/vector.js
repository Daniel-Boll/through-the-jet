// Resolution-independent vector renderer: one instanced draw call of anti-aliased SDF primitives plus an own single-stroke engineering font.
// Used additively (MAX blend, glow + keyline alpha) by symbology.js and as an opaque painter ("over" blend, fills) by cockpit/displays.js.
//
// Coordinates: a similarity frame maps user units to target pixels (origin bottom-left or centre, y up). flip=-1 gives y-down layout units.
// Angles are always degrees, counter-clockwise as seen on screen, 0 = right. Line widths are target pixels, never scaled by the frame.
// Nothing here allocates after construction.
import * as THREE from 'three';
import { PRECISION } from '../core/glsl.js';

const D = Math.PI / 180, STRIDE = 12;
const SEG = 0, ARC = 1, BOX = 2, TRI = 3, ADI = 4;

// ---------------------------------------------------------------- font
// Cap height 1. ['L',x0,y0,x1,y1] line, ['A',cx,cy,r,a0,a1] arc. Digits share one width. Stadium bowls keep it cheap: real arcs, no polylines.
const R = .29, W = .58;
const L = (...p) => { const o = []; for (let i = 0; i + 3 < p.length; i += 2) o.push([SEG, p[i], p[i + 1], p[i + 2], p[i + 3], 0]); return o; };
const A = (cx, cy, r, a0, a1) => [[ARC, cx, cy, r, a0, a1]];
const O = (w = W, r = R) => [...A(w / 2, 1 - r, r, 0, 180), ...A(w / 2, r, r, 180, 360), ...L(0, r, 0, 1 - r), ...L(w, r, w, 1 - r)];
const G = {
  '0': [W, O()], '1': [W, [...L(.12, .8, .36, 1, .36, 0)]],
  '2': [W, [...A(R, 1 - R, R, -44.4, 165), ...L(.497, .507, 0, 0, W, 0)]],
  '3': [W, [...A(.3, .765, .235, -90, 155), ...L(.18, .53, .3, .53), ...A(.29, .265, .265, -155, 88)]],
  '4': [W, L(.43, 0, .43, 1, 0, .28, .58, .28)],
  '5': [W, [...L(.53, 1, .09, 1, .05, .53), ...A(.27, .31, .311, -150, 135)]],
  '6': [W, [...A(R, R, R, 0, 360), ...L(.40, 1, .0457, .4463)]],
  '7': [W, L(0, 1, W, 1, .18, 0)],
  '8': [W, [...A(R, .765, .235, 0, 360), ...A(R, .265, .265, 0, 360)]],
  '9': [W, [...A(R, 1 - R, R, 0, 360), ...L(.18, 0, .5343, .5537)]],
  A: [.62, [...L(0, 0, .31, 1, .62, 0), ...L(.105, .34, .515, .34)]],
  B: [.56, [...L(.3, 1, 0, 1, 0, 0, .295, 0), ...L(0, .53, .3, .53), ...A(.3, .765, .235, -90, 90), ...A(.295, .265, .265, -90, 90)]],
  C: [.57, [...A(R, 1 - R, R, 18, 180), ...L(0, 1 - R, 0, R), ...A(R, R, R, 180, 342)]],
  D: [.58, [...L(.26, 1, 0, 1, 0, 0, .26, 0), ...A(.26, .68, .32, 0, 90), ...A(.26, .32, .32, 270, 360), ...L(.58, .32, .58, .68)]],
  E: [.5, [...L(.5, 1, 0, 1, 0, 0, .5, 0), ...L(0, .52, .42, .52)]], F: [.5, [...L(.5, 1, 0, 1, 0, 0), ...L(0, .52, .42, .52)]],
  G: [.58, [...A(R, 1 - R, R, 18, 180), ...L(0, 1 - R, 0, R), ...A(R, R, R, 180, 360), ...L(.58, R, .58, .47, .33, .47)]],
  H: [.58, [...L(0, 0, 0, 1), ...L(.58, 0, .58, 1), ...L(0, .52, .58, .52)]], I: [.04, L(.02, 0, .02, 1)],
  J: [.46, [...L(.46, 1, .46, .23), ...A(.23, .23, .23, 180, 360)]], K: [.56, [...L(0, 0, 0, 1), ...L(.54, 1, 0, .38), ...L(.19, .6, .56, 0)]],
  L: [.48, L(0, 1, 0, 0, .48, 0)], M: [.7, L(0, 0, 0, 1, .35, .36, .7, 1, .7, 0)], N: [.58, L(0, 0, 0, 1, .58, 0, .58, 1)],
  O: [.62, O(.62, .31)], P: [.55, [...L(0, 0, 0, 1, .28, 1), ...A(.28, .73, .27, -90, 90), ...L(.28, .46, 0, .46)]],
  Q: [.62, [...O(.62, .31), ...L(.36, .24, .62, -.04)]], R: [.57, [...L(0, 0, 0, 1, .28, 1), ...A(.28, .73, .27, -90, 90), ...L(.28, .46, 0, .46), ...L(.28, .46, .57, 0)]],
  S: [.54, [...A(.27, .755, .245, 25, 270), ...A(.27, .255, .255, -155, 90)]],
  T: [.56, [...L(0, 1, .56, 1), ...L(.28, 1, .28, 0)]], U: [.58, [...L(0, 1, 0, R), ...A(R, R, R, 180, 360), ...L(.58, R, .58, 1)]],
  V: [.6, L(0, 1, .3, 0, .6, 1)], W: [.8, L(0, 1, .19, 0, .4, .72, .61, 0, .8, 1)], X: [.56, [...L(0, 0, .56, 1), ...L(0, 1, .56, 0)]],
  Y: [.58, [...L(0, 1, .29, .47, .58, 1), ...L(.29, .47, .29, 0)]], Z: [.54, L(0, 1, .54, 1, 0, 0, .54, 0)],
  '.': [.08, L(.04, 0, .04, .05)], ',': [.1, L(.07, .06, .02, -.12)], ':': [.08, [...L(.04, .2, .04, .25), ...L(.04, .7, .04, .75)]],
  '-': [.4, L(0, .5, .4, .5)], '+': [.46, [...L(0, .5, .46, .5), ...L(.23, .27, .23, .73)]], '/': [.42, L(0, -.04, .42, 1.04)],
  '%': [.7, [...L(.08, 0, .62, 1), ...A(.13, .84, .13, 0, 360), ...A(.57, .16, .13, 0, 360)]], '°': [.26, A(.13, .87, .13, 0, 360)],
  '(': [.2, A(.75, .5, .75, 138, 222)], ')': [.2, A(-.55, .5, .75, -42, 42)], '<': [.4, L(.4, .82, 0, .5, .4, .18)], '>': [.4, L(0, .82, .4, .5, 0, .18)],
  '=': [.46, [...L(0, .36, .46, .36), ...L(0, .64, .46, .64)]], '_': [.5, L(0, 0, .5, 0)], "'": [.05, L(.02, 1, .02, .76)],
  'α': [.62, [...A(.23, .33, .23, 45, 315), ...L(.393, .493, .62, .06), ...L(.393, .167, .62, .62)]],
  '^': [.46, [...L(.23, 0, .23, 1), ...L(.05, .74, .23, 1, .41, .74)]], '~': [.46, [...L(.23, 1, .23, 0), ...L(.05, .26, .23, 0, .41, .26)]], // up / down arrows
};
const N = 1024, gStart = new Uint16Array(N), gCount = new Uint8Array(N), gWidth = new Float32Array(N).fill(.3);
const gData = (() => { const f = []; for (const k in G) { const c = k.charCodeAt(0); gStart[c] = f.length / 6; gCount[c] = G[k][1].length; gWidth[c] = G[k][0]; for (const p of G[k][1]) f.push(...p); } return new Float32Array(f); })();
const GAP = .21, SPACE = .3;
const digits = new Uint8Array(16);

const VERT = `
uniform vec2 uHalf;uniform float uPad;uniform vec2 uShift;uniform vec2 uOrigin;
in vec4 iA;in vec4 iB;in vec4 iC;
out vec2 vP;out vec2 vS;flat out vec4 vA;flat out vec4 vB;flat out vec4 vC;
void main(){
  vec2 q=position.xy,c,x=vec2(1.,0.),lo,hi;float k=mod(iB.w,8.),pad=uPad+iB.x;
  if(k<.5){vec2 d=iA.zw-iA.xy;float l=length(d);x=l>1e-4?d/l:x;c=iA.xy;lo=vec2(-pad);hi=vec2(l+pad,pad);vA=vec4(l,0.,0.,0.);}
  else if(k<1.5){x=vec2(cos(iB.z),sin(iB.z));c=iA.xy;float r=iA.z,a=iA.w;
    if(a<1.5708){hi=vec2(r+pad,r*sin(a)+pad);lo=vec2(r*cos(a)-pad,-hi.y);}else{hi=vec2(r+pad);lo=-hi;}
    vA=vec4(r,a,cos(a)*r,sin(a)*r);}
  else if(k<2.5){x=vec2(cos(iB.z),sin(iB.z));c=iA.xy;hi=iA.zw+uPad;lo=-hi;vA=iA;}
  else if(k<3.5){c=vec2(0.);lo=min(min(iA.xy,iA.zw),iB.xy)-uPad;hi=max(max(iA.xy,iA.zw),iB.xy)+uPad;vA=iA;}
  else{c=iA.xy;hi=iA.zw+uPad;lo=-hi;vA=iA;}
  vP=mix(lo,hi,q);vB=iB;vC=iC;vec2 s=c+vP.x*x+vP.y*vec2(-x.y,x.x);
  vS=s+uShift;gl_Position=vec4((vS-uOrigin)/uHalf,0.,1.);}`;

const SDF = `
in vec2 vP;in vec2 vS;flat in vec4 vA;flat in vec4 vB;flat in vec4 vC;layout(location=0) out vec4 o;
float dash(float s,float p,float len){if(p<=0.)return 0.;return max(abs(fract((s-len*.5)/p)-.5)*p-p*.29,0.);}
float edge(vec2 p,vec2 a,vec2 b){vec2 e=b-a,w=p-a;return length(w-e*clamp(dot(w,e)/max(dot(e,e),1e-6),0.,1.));}
float side(vec2 p,vec2 a,vec2 b){return (b.x-a.x)*(p.y-a.y)-(b.y-a.y)*(p.x-a.x);}
`;

// opts.hmd: additive look (MAX blend, glow, keyline in alpha, field clip, blanking). Otherwise an "over" painter with fills.
export class Vec {
  constructor(capacity, { hmd = false } = {}) {
    this.cap = capacity; this.n = 0; this.data = new Float32Array(capacity * STRIDE); this.hmd = hmd;
    const g = this.geo = new THREE.InstancedBufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3)); g.setIndex([0, 1, 2, 2, 1, 3]);
    const b = this.buf = new THREE.InstancedInterleavedBuffer(this.data, STRIDE); b.setUsage(THREE.DynamicDrawUsage); this.range = { start: 0, count: 0 };
    g.setAttribute('iA', new THREE.InterleavedBufferAttribute(b, 4, 0)); g.setAttribute('iB', new THREE.InterleavedBufferAttribute(b, 4, 4)); g.setAttribute('iC', new THREE.InterleavedBufferAttribute(b, 4, 8)); g.instanceCount = 0;
    this.u = { uHalf: { value: new THREE.Vector2(1, 1) }, uOrigin: { value: new THREE.Vector2() }, uPad: { value: hmd ? 7 : 1.5 }, uShift: { value: new THREE.Vector2() },
      uGlow: { value: new THREE.Vector2(.1, 2.4) }, uKey: { value: 1.6 }, uClip: { value: new THREE.Vector4(1e5, 1e5, 1, 1) }, uBlank: { value: Array.from({ length: 8 }, () => new THREE.Vector4(0, 0, -1e4, -1e4)) }, uBlankRot: { value: new THREE.Vector2(1, 0) } };
    const frag = PRECISION + SDF + (hmd ? `
uniform vec2 uGlow;uniform float uKey;uniform vec4 uClip;uniform vec4 uBlank[8];uniform vec2 uBlankRot;
void main(){
  float d,w=vB.x;
  float md=mod(vB.w,8.);if(md<.5){float l=vA.x;vec2 q=vec2(max(max(-vP.x,vP.x-l),0.),vP.y);q.x=max(q.x,dash(vP.x,vB.y,l));d=length(q);}
  else{float r=vA.x,a=vA.y;vec2 p=vec2(vP.x,abs(vP.y));float th=atan(p.y,p.x);
    d=th<=a?abs(length(p)-r):length(p-vA.zw);if(vB.y>0.)d=length(vec2(dash(atan(vP.y,vP.x)*r,vB.y,0.),d));}
  float core=smoothstep(w+.62,w-.62,d),glow=uGlow.x*exp(-max(d-w,0.)/uGlow.y)*smoothstep(7.,4.,d-w);
  vec2 f=abs(vS)-uClip.xy;float cl=1.-smoothstep(-uClip.w,0.,length(max(f+uClip.z,0.))+min(max(f.x,f.y)+uClip.z,0.)-uClip.z);
  if(vB.w>7.5){float bl=1.;int nb=vB.w>23.5?4:8;for(int i=0;i<nb;i++){vec2 e=vS-uBlank[i].xy;e=abs(vec2(dot(e,uBlankRot),dot(e,vec2(-uBlankRot.y,uBlankRot.x))))-uBlank[i].zw;bl*=smoothstep(-2.,2.,max(e.x,e.y));}cl*=vB.w>15.5?mix(vB.w>23.5?.08:.22,1.,bl):bl;}
  float key=max(core,.55*smoothstep(w+uKey*2.2,w,d));
  o=vec4(vC.rgb*(core+glow),vC.a*key)*cl;}` : `
void main(){
  float k=vB.w,w=vB.x,c;vec3 rgb=vC.rgb;
  if(k<.5){float l=vA.x;vec2 q=vec2(max(max(-vP.x,vP.x-l),0.),vP.y);q.x=max(q.x,dash(vP.x,vB.y,l));c=clamp(w+.5-length(q),0.,1.);}
  else if(k<1.5){float r=vA.x,a=vA.y,d;vec2 p=vec2(vP.x,abs(vP.y));float th=atan(p.y,p.x);d=th<=a?abs(length(p)-r):length(p-vA.zw);if(vB.y>0.)d=length(vec2(dash(atan(vP.y,vP.x)*r,vB.y,0.),d));c=clamp(w+.5-d,0.,1.);}
  else if(k<2.5){vec2 q=abs(vP)-vA.zw+w;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-w;c=clamp(.5-d,0.,1.);
    if(vB.y>0.){float s=abs(fract((vS.x+vS.y)/vB.y)-.5)*vB.y*.7071;rgb*=clamp(s-vB.y*.17677+.5,0.,1.);}}
  else if(k<3.5){vec2 p=vP,a=vA.xy,b=vA.zw,e=vB.xy;float s=sign(side(e,a,b)),m=min(side(p,a,b)*s,min(side(p,b,e)*s,side(p,e,a)*s)),d=min(edge(p,a,b),min(edge(p,b,e),edge(p,e,a)));c=clamp(.5+(m>0.?d:-d)+vB.z,0.,1.);}
  else{vec2 q=abs(vP)-vA.zw+w;float d=length(max(q,0.))+min(max(q.x,q.y),0.)-w;c=clamp(.5-d,0.,1.);
    float s=sin(vB.y),e=cos(vB.y),y=-vP.x*s+vP.y*e-vB.z;vec3 sky=mix(vec3(.050,.215,.62),vec3(.012,.07,.29),clamp(y/(2.*vA.w),0.,1.)),gr=mix(vec3(.18,.078,.028),vec3(.055,.024,.010),clamp(-y/(2.*vA.w),0.,1.));
    rgb=mix(gr,sky,clamp(y+.5,0.,1.))*vC.rgb;}
  c*=vC.a;o=vec4(rgb*c,c);}`);
    this.mat = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: frag, uniforms: this.u, depthTest: false, depthWrite: false, transparent: true, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendEquation: hmd ? THREE.MaxEquation : THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: hmd ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor, premultipliedAlpha: true });
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.matrixAutoUpdate = false; this.mesh.renderOrder = 10;
    this.scene = new THREE.Scene(); this.scene.add(this.mesh); this.scene.matrixAutoUpdate = false; this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.flag = 0; this.lw = 1; this.r = this.g = this.b = this.a = 1; this.frame(0, 0, 1, 1, 0, 1);
  }
  // origin px, scale px/unit, rotation as cos/sin, flip = -1 for y-down user units
  frame(ox, oy, s = 1, c = 1, si = 0, flip = 1) { this.ox = ox; this.oy = oy; this.s = s; this.c = c; this.si = si; this.fy = flip; this.rot = si === 0 && c > 0 ? 0 : Math.atan2(si, c); }
  color(r, g, b, a = 1) { this.r = r; this.g = g; this.b = b; this.a = a; }
  begin() { this.n = 0; this.flag = 0; }
  _put(a, b, c, d, e, f, g, k) { if (this.n >= this.cap) return; const D = this.data; let i = this.n++ * STRIDE; D[i++] = a; D[i++] = b; D[i++] = c; D[i++] = d; D[i++] = e; D[i++] = f; D[i++] = g; D[i++] = k; D[i++] = this.r; D[i++] = this.g; D[i++] = this.b; D[i] = this.a; }
  px(x, y) { return this.ox + this.s * (this.c * x - this.si * y * this.fy); }
  py(x, y) { return this.oy + this.s * (this.si * x + this.c * y * this.fy); }
  line(x0, y0, x1, y1, w = this.lw, dash = 0) { this._put(this.px(x0, y0), this.py(x0, y0), this.px(x1, y1), this.py(x1, y1), w * .5, dash, 0, SEG + this.flag); }
  arc(cx, cy, r, a0, a1, w = this.lw, dash = 0) { const h = (a1 - a0) * .5 * D, m = (a0 + a1) * .5 * D + this.rot; this._put(this.px(cx, cy), this.py(cx, cy), r * this.s, Math.min(h, 3.1416), w * .5, dash, m, ARC + this.flag); }
  circle(cx, cy, r, w = this.lw, dash = 0) { const rp = r * this.s; if (dash > 0) dash = 6.2831853 * rp / Math.max(3, Math.round(6.2831853 * rp / dash)); // big rings are split so the quads hug the line
    if (rp < 60) this.arc(cx, cy, r, 0, 360, w, dash); else if (dash > 0) this.arc(cx, cy, r, 0, 360, w, dash); else for (let i = 0; i < 12; i++) this.arc(cx, cy, r, i * 30, i * 30 + 30, w); }
  // --- fills (painter only)
  box(x, y, w, h, rad = 0, hatch = 0) { const cx = x + w * .5, cy = y + h * .5; this._put(this.px(cx, cy), this.py(cx, cy), w * .5 * this.s, h * .5 * this.s, rad * this.s, hatch, this.rot, BOX); }
  tri(x0, y0, x1, y1, x2, y2, grow = 0) { this._put(this.px(x0, y0), this.py(x0, y0), this.px(x1, y1), this.py(x1, y1), this.px(x2, y2), this.py(x2, y2), grow, TRI); }
  adi(x, y, w, h, rad, rollRad, offset) { const cx = x + w * .5, cy = y + h * .5; this._put(this.px(cx, cy), this.py(cx, cy), w * .5 * this.s, h * .5 * this.s, rad * this.s, rollRad, offset * this.s, ADI); }
  rect(x, y, w, h, lw = this.lw) { this.line(x, y, x + w, y, lw); this.line(x + w, y, x + w, y + h, lw); this.line(x + w, y + h, x, y + h, lw); this.line(x, y + h, x, y, lw); }
  // --- text. (x,y) = baseline position, size = cap height in user units, align 0 left, .5 centre, 1 right. Returns the width in units.
  width(str, size) { let w = 0; for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); w += c === 32 ? SPACE + GAP : gWidth[c] + GAP; } return Math.max(0, w - GAP) * size; }
  _glyph(code, x, y, size) { // x,y in user units, advance handled by callers
    const s = size * this.s, c = this.c, si = this.si, ox = this.px(x, y), oy = this.py(x, y), hw = this.lw * .5, rot = this.rot; let i = gStart[code] * 6;
    for (let k = gCount[code]; k > 0; k--, i += 6) { const a = gData[i + 1] * s, b = gData[i + 2] * s;
      if (gData[i] === SEG) { const e = gData[i + 3] * s, f = gData[i + 4] * s; this._put(ox + c * a - si * b, oy + si * a + c * b, ox + c * e - si * f, oy + si * e + c * f, hw, 0, 0, SEG + this.flag); }
      else { const a0 = gData[i + 4] * D, a1 = gData[i + 5] * D; this._put(ox + c * a - si * b, oy + si * a + c * b, gData[i + 3] * s, (a1 - a0) * .5, hw, 0, (a0 + a1) * .5 + rot, ARC + this.flag); } } }
  text(str, x, y, size, align = 0) { const w = this.width(str, size); x -= w * align; for (let i = 0; i < str.length; i++) { const c = str.charCodeAt(i); if (c === 32) { x += (SPACE + GAP) * size; continue; } this._glyph(c, x, y, size); x += (gWidth[c] + GAP) * size; } return w; }
  // number without string garbage. dec decimals, zero-padded to minInt integer digits, plus: show +
  num(v, x, y, size, align = 0, dec = 0, minInt = 1, plus = false) {
    let m = Math.round(Math.abs(v) * (dec === 0 ? 1 : dec === 1 ? 10 : dec === 2 ? 100 : 1000)), k = 0; if (!(m < 1e12)) m = 0; const m0 = m, neg = v < 0 && m > 0;
    while (m > 0 || k < minInt + dec) { digits[k++] = m % 10; m = Math.floor(m / 10); if (k > 14) break; }
    const adv = (W + GAP) * size, dot = (.08 + GAP) * size, sg = neg || (plus && v > 0 && m0 > 0) ? ((neg ? .4 : .46) + GAP) * size : 0, w = k * adv - GAP * size + (dec ? dot : 0) + sg; x -= w * align;
    if (sg) { this._glyph(neg ? 45 : 43, x, y, size); x += sg; }
    for (let i = k - 1; i >= 0; i--) { this._glyph(48 + digits[i], x, y, size); x += adv; if (dec && i === dec) { this._glyph(46, x, y, size); x += dot; } } return w;
  }
  upload() { this.geo.instanceCount = this.n; if (!this.n) return; this.range.start = 0; this.range.count = this.n * STRIDE; this.buf.updateRanges.length = 0; this.buf.updateRanges.push(this.range); this.buf.needsUpdate = true; }
}
