// Procedural skin atlas (RAM tape, panel seams, weathering, normals) and materials for the F-35A. Owner: aircraft.
import * as THREE from 'three';
import { fsMaterial, runPass } from '../core/fsq.js';
import { COMMON } from '../core/glsl.js';
import { worldMat, cockpitMat } from '../core/materials.js';
import * as S from './f35_shape.js';
import { ATLAS } from './f35_mesh.js';

// ---- vector layer: R = light RAM tape, G = open seam, B = tone/dark coating (0.5 neutral is encoded as absence; B only darkens)
function drawMask() {
  const c = document.createElement('canvas'); c.width = c.height = ATLAS.size; const g = c.getContext('2d', { willReadFrequently: false }), M = ATLAS.s;
  g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height); g.globalCompositeOperation = 'lighten'; g.lineJoin = 'miter'; g.lineCap = 'butt';
  const R = a => `rgb(${Math.round(a * 255)},0,0)`, Gc = a => `rgb(0,${Math.round(a * 255)},0)`, B = a => `rgb(0,0,${Math.round(a * 255)})`;
  const band = o => g.setTransform(M, 0, 0, M, 0, o);
  const path = (P, close) => { g.beginPath(); P.forEach((p, i) => i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1])); if (close) g.closePath(); };
  const line = (P, col, w, close) => { path(P, close); g.strokeStyle = col; g.lineWidth = w; g.stroke(); };
  const seam = (P, close, w = .0065) => line(P, Gc(1), w, close), tape = (P, w = .05, close = false, a = .9) => line(P, R(a), w, close);
  const joint = (P, close, w = .05, a = .85) => { tape(P, w, close, a); seam(P, close); };
  // zig-zag between two points
  const saw = (a, b, n, amp) => { const P = [], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy), nx = -dy / l, ny = dx / l; for (let i = 0; i < n; i++) for (const [q, o] of [[0, 0], [.10, 0], [.55, amp], [.65, amp]]) { const t = (i + q) / n; P.push([a[0] + dx * t + nx * o, a[1] + dy * t + ny * o]); } P.push(b.slice()); return P; };
  const poly = (...parts) => parts.flat();
  const panel = (s0, s1, v0, v1, o = {}) => { const { nf = 2, na = 2, amp = .07, tone = .5, w = .05, a = .8 } = o; const P = poly(saw([s0, v0], [s0, v1], nf, amp), saw([s1, v1], [s1, v0], na, -amp)); if (tone) { path(P, true); g.fillStyle = B(tone); g.fill(); } joint(P, true, w, a); if (o.dots) dots(P, true); return P; };
  const dots = (P, close, d = .045, r = .0045) => { g.fillStyle = Gc(.45); const Q = close ? [...P, P[0]] : P; for (let i = 1; i < Q.length; i++) { const a = Q[i - 1], b = Q[i], l = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.floor(l / d); for (let k = 0; k < n; k++) { const t = (k + .5) / n; g.beginPath(); g.arc(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, r, 0, 7); g.fill(); } } };
  const louvre = (s0, s1, v0, v1, n) => { path([[s0, v0], [s1, v0], [s1, v1], [s0, v1]], true); g.fillStyle = B(.9); g.fill(); for (let i = 0; i < n; i++) { const s = s0 + (s1 - s0) * (i + .5) / n; seam([[s, v0 + .01], [s + .02, v1 - .01]], false, .022); } joint([[s0, v0], [s1, v0], [s1, v1], [s0, v1]], true, .04, .7); };
  const xs = (a, b, n) => Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n);

  const wingLines = top => {
    const W = S.WING, LE = S.wLE, TE = S.wTE, HL = S.wHL, HT = S.wHT, L = (f, a, b, d = 0) => xs(a, b, 6).map(x => [f(x) + d, x]);
    // leading edge treatment: bright strip, darker flap, tape on both sides of the hinge
    tape([...xs(5.0, 7.88, 14).map(s => [s, S.edgeV(top, s)]), ...L(LE, 2.25, 5.33)], .15, false, .7);
    tape(L(HL, W.hx0, W.hx1, -.035), .055, false, .8); tape(L(HL, W.hx0 - .02, W.xt, .045), .06, false, .6); seam(L(HL, W.hx0, W.hx1), false, .009);
    seam([[LE(W.hx0), W.hx0], [HL(W.hx0), W.hx0]], false, .010); seam([[LE(W.hx1), W.hx1], [HL(W.hx1), W.hx1]], false, .010); tape([[LE(W.hx0) + .02, W.hx0 - .03], [HL(W.hx0) + .03, W.hx0 - .03]], .05);
    // trailing edge and flaperon
    tape(L(TE, 1.80, 5.33), .13, false, .75); tape(L(HT, W.fx0, W.fx1, -.04), .06, false, .6); tape(L(HT, W.fx0, W.fx1, .035), .045, false, .8); seam(L(HT, W.fx0, W.fx1), false, .010);
    seam([[HT(W.fx1), W.fx1], [TE(W.fx1), W.fx1]], false, .010); tape([[HT(W.fx1) - .04, W.fx1 + .03], [TE(W.fx1), W.fx1 + .03]], .05); seam([[HT(W.fx0), W.fx0], [TE(W.fx0), W.fx0]], false, .012);
    // tip
    tape([[LE(5.33), 5.30], [TE(5.33), 5.30]], .12, false, .75); { const P = [[LE(5.02) + .44, 5.02], [LE(5.02) + .62, 4.98], [TE(5.05) - .22, 5.05]]; tape(P, .05, false, .7); }
    // structural seams, faint
    const f = [[.30, 2.5, 5.25], [.47, 2.35, 5.0], [.64, 2.35, 4.85]]; for (const [q, a, b] of f) seam(xs(a, b, 5).map(x => [LE(x) + (TE(x) - LE(x)) * q, x]), false, .0035);
    for (const x of [3.05, 3.85, 4.45]) seam([[HL(x) + .06, x], [HT(x) - .06, x]], false, .0035);
    if (top) joint([[LE(2.32) + .43, 2.32], [HT(2.32) - .1, 2.32]], false, .05, .35);
    // tone: main box slightly darker than the taped edges
    path([[LE(2.35) + .47, 2.35], [LE(5.0) + .47, 5.0], [TE(5.0) - .2, 5.0], [HT(4.8) - .08, 4.8], [HT(2.35) - .08, 2.35]], true); g.fillStyle = B(.30); g.fill();
    path([[LE(2.35) + .10, 2.35], [LE(5.26) + .10, 5.26], [HL(5.26) - .07, 5.26], [HL(2.35) - .07, 2.35]], true); g.fillStyle = B(.38); g.fill();
    path([[HT(1.86) + .06, 1.86], [HT(4.79) + .06, 4.79], [TE(4.79) - .08, 4.79], [TE(1.86) - .08, 1.86]], true); g.fillStyle = B(.22); g.fill();
    // stabilator
    const P = [[12.70, 1.90], [13.73, 3.42], [15.09, 3.42], [15.70, 1.01], [S.boomEnd(.86) + .035, .86], [S.boomEnd(1.67) + .035, 1.67], [13.02, 1.67]]; tape(P, .17, true, .75); seam([[14.05, 1.7], [14.42, 3.35]], false, .0035); seam([[14.45, .92], [15.0, 3.35]], false, .0035);
    g.beginPath(); g.arc(14.02, 1.86, .10, 0, 7); g.strokeStyle = Gc(.8); g.lineWidth = .008; g.stroke(); g.strokeStyle = R(.7); g.lineWidth = .035; g.beginPath(); g.arc(14.02, 1.86, .125, 0, 7); g.stroke();
    path([[12.95, 1.95], [13.75, 3.30], [15.0, 3.30], [15.52, 1.12], [14.4, 1.0], [14.2, 1.8], [13.2, 1.8]], true); g.fillStyle = B(.28); g.fill();
  };

  // ================= TOP
  band(ATLAS.top); wingLines(true);
  // radome joint and nose
  joint([[1.30, 0], [1.30, .9]], false, .045, .6); tape([[1.72, 0], [2.0, .33], [2.5, .56], [2.95, .66]], .05, false, 0);
  { const P = saw([1.38, 0], [1.62, .30], 3, .03); joint(P, false, .035, .7); }
  seam([[1.62, .30], [2.4, .60], [3.2, .72]], false, .004); joint(saw([3.35, .70], [3.35, 1.1], 3, .06), false, .04, .6); joint(saw([4.05, .72], [4.05, 1.25], 3, .07), false, .04, .6);
  // flat colour field for canopy frame (v 2.9..3.05, any st)
  g.fillStyle = R(.95); g.fillRect(1.5, 2.88, 3.6, .24); g.fillStyle = Gc(.5); g.fillRect(1.5, 3.02, 3.6, .008);
  // behind the canopy
  joint([[4.95, 0], [4.70, .42], [4.62, .56]], false, .05, .9); joint(saw([5.35, 0], [5.15, .55], 3, .07), false, .05, .8);
  // centreline
  seam([[4.95, 0], [13.3, 0]], false, .006);
  panel(5.42, 6.15, .10, .52, { nf: 3, na: 3, tone: .55 });
  // refuelling slipway and door
  { const D = [[6.42, .30], [6.42, .17], [7.42, .11], [7.42, .20]]; path(D, true); g.fillStyle = R(1); g.fill(); g.fillStyle = B(.75); path([[6.50, 0], [6.50, .15], [7.42, .09], [7.42, 0]], true); g.fill(); g.fillStyle = R(1); g.fillRect(6.62, 0, .045, .15); g.fillRect(7.05, 0, .045, .12); joint([[7.46, 0], [7.40, .12], [7.47, .20], [8.18, .20], [8.34, 0]], true, .05, .9); g.fillStyle = B(.6); path([[7.5, .01], [7.46, .12], [7.5, .18], [8.16, .18], [8.30, .01]], true); g.fill(); }
  // sensor window behind the fairing
  { const H = [[6.30, 0], [6.30, .05], [6.22, .09], [6.14, .05], [6.14, 0]]; path(H, true); g.fillStyle = B(1); g.fill(); joint(H, false, .04, 1); }
  // serrated spine and shoulder access panels
  panel(6.45, 7.35, .40, .78, { nf: 3, na: 3, tone: .6 }); panel(7.45, 8.45, .30, .62, { nf: 2, na: 2, tone: .6 }); panel(6.10, 6.92, .92, 1.30, { nf: 3, na: 3, tone: .6 }); panel(7.02, 7.95, .92, 1.22, { nf: 2, na: 2, tone: .55 });
  for (let i = 0; i < 6; i++) { const s = 8.62 + i * .62; const arc = (d, k = 1) => xs(.36, 1.42, 8).map(v => [s + d + .20 * k * Math.pow((v - .36) / 1.06, 2), v]); const P = [...arc(0), ...arc(.52).reverse()]; path(P, true); g.fillStyle = B(.55); g.fill(); joint(P, true, .042, .75); }
  { const P = saw([8.5, .29], [12.4, .29], 13, -.05); joint(P, false, .045, .75); const Q = saw([8.55, 1.56], [12.35, 1.56], 13, .06); joint(Q, false, .045, .7); }
  panel(8.6, 10.2, .05, .22, { nf: 1, na: 1, amp: .05, tone: .4 }); panel(10.35, 12.2, .05, .22, { nf: 1, na: 1, amp: .05, tone: .4 });
  joint(saw([12.55, 0], [12.55, 1.6], 7, .10), false, .055, .8); joint(saw([13.08, 0], [13.08, 1.05], 6, .10), false, .055, .9); path([[13.1, 0], [13.4, 0], [13.4, 1.0], [13.1, 1.0]], true); g.fillStyle = B(.5); g.fill();
  // exhaust/heat-exchanger grilles and nacelle panels
  louvre(5.95, 6.62, 1.50, 1.74, 15); louvre(5.05, 5.36, 1.62, 1.82, 5); joint([[4.74, 1.12], [5.05, 1.32], [5.05, 2.4]], false, .05, .7); panel(5.42, 5.86, 1.02, 1.52, { nf: 3, na: 3, tone: .5 });
  tape([[4.22, 2.10], [4.45, 1.8], [4.76, 1.12]], .13, false, .8); joint(saw([7.02, 1.36], [7.02, 2.2], 5, .07), false, .05, .7); joint([[5.1, 1.98], [7.0, 1.98]], false, .04, .6);
  // gun fairing strip (left only, own texels at v 2.29..2.61)
  { g.fillStyle = R(.55); g.fillRect(4.9, 2.27, .55, .36); joint([[5.45, 2.27], [5.45, 2.63]], false, .04, .9); seam([[5.45, 2.36], [7.9, 2.36]], false); seam([[5.45, 2.54], [7.9, 2.54]], false); g.fillStyle = B(1); g.fillRect(6.55, 2.38, .30, .14); joint([[6.55, 2.38], [6.85, 2.38], [6.85, 2.52], [6.55, 2.52]], true, .04, .9); g.fillStyle = B(.9); path([[5.02, 2.41], [5.30, 2.38], [5.30, 2.52], [5.02, 2.49]], true); g.fill(); }
  // deck and fin root
  joint([[11.35, 1.36], [12.3, 1.27], [13.6, 1.27], [14.1, 1.36]], false, .05, .8); joint([[11.4, 1.50], [12.3, 1.60], [13.3, 1.58]], false, .05, .6); { const c = [12.15, 1.02]; path(xs(0, 5, 5).map(k => [c[0] + .13 * Math.cos(k * Math.PI / 3), c[1] + .13 * Math.sin(k * Math.PI / 3)]), true); g.fillStyle = B(1); g.fill(); g.strokeStyle = R(.9); g.lineWidth = .04; g.stroke(); for (let k = -4; k < 5; k++) seam([[c[0] - .1, c[1] + k * .026], [c[0] + .1, c[1] + k * .026]], false, .010); }
  dots([[8.7, 2.05], [11.2, 2.05]], false, .07);

  // ================= BOTTOM (v is the unrolled distance from the centreline)
  band(ATLAS.bot); wingLines(false);
  const F = (st, y) => S.flank(st, y).v, FP = (...q) => q.map(([s, y]) => [s, F(s, y)]);
  const Y = S.FWD_V; joint([[1.30, Y], [1.30, Y + 1.2]], false, .045, .6);
  // chine tape of forward fuselage and intake lips
  tape(xs(1.35, 4.7, 12).map(s => [s, F(s, S.chine.y(s) - .015)]), .035, false, .5);
  0 && tape(xs(4.24, 4.8, 6).map(s => [s, F(5.6, .16) - (s - 4.22) * 1.55]), .15, false, 0);
  // nose side DAS window in its serrated surround
  { const c = FP([1.72, -.13], [1.86, .02], [2.04, .02], [2.20, -.13], [2.04, -.28], [1.86, -.28]); path(c, true); g.fillStyle = B(.7); g.fill(); joint(c, true, .05, .9); }
  // bay behind it, boarding ladder door, avionics hexagon
  { const P = FP([2.98, .08], [3.16, .20], [3.36, .20], [3.52, .02], [3.42, -.12], [3.56, -.28], [3.36, -.44], [3.16, -.44], [2.98, -.28], [3.08, -.12]); path(P, true); g.fillStyle = B(.6); g.fill(); joint(P, true, .055, .9); }
  joint(saw([2.28, Y], [2.28, Y + .32], 2, -.07), false, .045, .9); joint([[2.28, Y + .32], [3.72, Y + .36]], false, .045, .9); joint(saw([3.72, Y + .36], [3.72, Y], 2, -.07), false, .045, .9); seam([[2.28, Y], [3.72, Y]], false, .008);
  joint(saw([3.95, Y], [3.95, Y + 1.05], 6, .06), false, .045, .7); joint(saw([5.22, 0], [5.22, 1.5], 7, .08), false, .05, .8);
  // belly sensors
  for (const s of [5.95, 6.65]) { const P = [[s - .14, 0], [s - .06, .10], [s + .06, .10], [s + .14, 0]]; path(P, true); g.fillStyle = B(1); g.fill(); joint(P, false, .045, 1); }
  // weapon bay doors: inner and outer, serrated ends
  for (const [v0, v1, t] of [[.17, .60, .35], [.60, 1.16, .45]]) { const P = poly(saw([6.05, v0], [6.05, v1], 2, .11), saw([10.05, v1], [10.05, v0], 2, -.11)); path(P, true); g.fillStyle = B(t); g.fill(); joint(P, true, .06, .85); for (const s of [6.9, 7.8, 8.7, 9.5]) { g.fillStyle = Gc(.7); g.fillRect(s, v0 + .012, .10, .018); g.fillRect(s, v1 - .03, .10, .018); } }
  // nacelle flank panels (shapes follow the published side view)
  { const hex = (s0, s1, y0, y1, k = .1, tone = .5) => { const P = FP([s0, (y0 + y1) / 2], [s0 + k, y1], [s1 - k, y1], [s1, (y0 + y1) / 2], [s1 - k, y0], [s0 + k, y0]); path(P, true); g.fillStyle = B(tone); g.fill(); joint(P, true, .05, .9); }; hex(5.42, 5.90, -.38, -.06); hex(6.02, 7.7, -.44, .02, .12, .45); hex(6.75, 8.0, -.72, -.52, .1, .5); }
  // main gear doors
  { const P = poly(saw([8.62, 1.42], [8.62, 2.10], 2, .10), saw([10.55, 2.10], [10.55, 1.42], 2, -.10)); path(P, true); g.fillStyle = B(.35); g.fill(); joint(P, true, .055, .9); seam([[8.72, 1.78], [10.45, 1.78]], false, .008); }
  // engine access
  panel(10.35, 11.35, .02, .52, { nf: 2, na: 2, tone: .4 }); panel(11.45, 12.35, .02, .62, { nf: 3, na: 3, tone: .45 }); panel(10.75, 11.9, .62, 1.12, { nf: 2, na: 2, tone: .4 }); joint(saw([12.60, 0], [12.60, 1.3], 9, .08), false, .055, .85); joint(saw([13.05, 0], [13.05, 1.3], 9, .10), false, .05, .85);
  louvre(12.0, 12.4, .78, 1.0, 9);

  // ================= FIN (st - finSt, distance along span)
  g.setTransform(M, 0, 0, M, -ATLAS.finSt * M, ATLAS.fin);
  { const l = S.finLen, Q = (s, f, d = 0) => [f(s) + d, s * l], E = [Q(.02, S.fLE), Q(1, S.fLE), Q(1, S.fTE), Q(.05, S.fTE)]; tape(E, .15, true, .85); path([Q(.08, S.fLE, .16), Q(.95, S.fLE, .10), Q(.95, S.fH, -.06), Q(.08, S.fH, -.06)], true); g.fillStyle = B(.30); g.fill();
    seam([Q(.04, S.fH), Q(1, S.fH)], false, .010); tape([Q(.04, S.fH, -.035), Q(1, S.fH, -.035)], .05, false, .7); tape([Q(.04, S.fH, .035), Q(1, S.fH, .035)], .04, false, .8); seam([Q(.045, S.fH), Q(.045, S.fTE)], false, .010);
    joint(saw([S.fLE(.10) + .1, .10 * l], [S.fH(.10), .10 * l], 6, .07), false, .045, .8); joint([Q(.88, S.fLE, .05), Q(.88, S.fTE, -.05)], false, .04, .7); for (const s of [.32, .55]) seam([Q(s, S.fLE, .08), Q(s, S.fH, -.05)], false, .0035); }
  g.setTransform(1, 0, 0, 1, 0, 0); return c;
}

const BAKE = /*glsl*/`layout(location=0) out vec4 oA;layout(location=1) out vec4 oB;uniform sampler2D tM;uniform float uDrone;` + COMMON + /*glsl*/`
float strk(vec2 p){float s=0.,a=.5;for(int i=0;i<4;i++){s+=a*vnoise(p);p=p*vec2(1.7,2.1)+vec2(13.7,5.3);a*=.5;}return s;}
float ht(vec2 p){vec3 m=textureLod(tM,p,0.).rgb;return m.r*.35-m.g*1.0+(vnoise(p*vec2(2100.,2100.))-.5)*.05;}
void main(){
  vec2 uv=vUv,q=uv*15.75; // metres
  vec3 m=textureLod(tM,uv,0.).rgb,b3=textureLod(tM,uv,3.).rgb,b5=textureLod(tM,uv,5.).rgb;
  float e=1./4096.;vec2 n=vec2(ht(uv+vec2(e,0.))-ht(uv-vec2(e,0.)),ht(uv+vec2(0.,e))-ht(uv-vec2(0.,e)));
  // broad oil-canning so long reflections wander like sheet over ribs
  float w0=fbm(q*vec2(1.6,2.6),3),wx=fbm((q+vec2(.05,0.))*vec2(1.6,2.6),3),wy=fbm((q+vec2(0.,.05))*vec2(1.6,2.6),3);
  n=n*.38+vec2(wx-w0,wy-w0)*.20;
  float cloud=fbm(q*.9+3.,4),fine=fbm(q*vec2(9.,14.),4),streak=strk(q*vec2(.55,17.)),grain=vnoise(q*160.),patchy=smoothstep(.45,.62,fbm(q*vec2(2.2,3.1)+17.,4));
  float dirt=sat(b3.g*1.6+b5.g*2.2)*.8;
  vec3 skin=vec3(.150,.148,.139),tape=vec3(.232,.226,.208);
  vec3 c=skin*(1.-.42*m.b);
  c*=1.+(cloud-.47)*.26+(streak-.47)*.26+(fine-.47)*.12+(grain-.5)*.10;
  vec3 t=tape*(1.+(cloud-.47)*.25+(fine-.47)*.35+(streak-.47)*.2+(grain-.5)*.12);
  c=mix(c,t,m.r*.92);
  c*=1.-.32*dirt*(.5+streak);
  c=mix(c,c*vec3(1.06,1.,.90),patchy*.5);
  c=mix(c,vec3(.018),sat(m.g));
  float rough=mix(.47,.43,m.b)+(fine-.47)*.07+(streak-.47)*.13+(cloud-.47)*.05+patchy*.025+dirt*.12;
  rough=mix(rough,.56+(fine-.47)*.2,m.r);rough=mix(rough,.9,sat(m.g));
  float metal=mix(mix(.56,.50,m.b),.28,m.r)*(1.-sat(m.g));
  oA=vec4(sqrt(sat3(c)),metal);oB=vec4(n*.5+.5,clamp(rough,.2,1.),1.);
}`;

export function bakeSkin(ctx) {
  const r = ctx.renderer, mask = new THREE.CanvasTexture(drawMask()); mask.flipY = false; mask.colorSpace = THREE.NoColorSpace; mask.generateMipmaps = true; mask.minFilter = THREE.LinearMipmapLinearFilter; mask.wrapS = mask.wrapT = THREE.ClampToEdgeWrapping;
  const rt = new THREE.WebGLRenderTarget(ATLAS.size, ATLAS.size, { count: 2, type: THREE.UnsignedByteType, format: THREE.RGBAFormat, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: Math.min(8, r.capabilities.getMaxAnisotropy()) });
  rt.textures.forEach(t => { t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = Math.min(8, r.capabilities.getMaxAnisotropy()); });
  const m = fsMaterial(BAKE, { tM: { value: mask }, uDrone: { value: 0 } }); runPass(r, m, rt); m.dispose(); mask.dispose(); mask.image.width = mask.image.height = 1;
  return { a: rt.textures[0], b: rt.textures[1], rt };
}

// ---------------------------------------------------------------- materials
const wrapHA = (mat, key, head, edit) => {
  mat.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 aHA;varying vec2 vHA;' + (head.v || '')).replace('#include <begin_vertex>', '#include <begin_vertex>\nvHA=aHA;' + (head.vb || ''));
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vHA;' + (head.f || '')); Object.assign(s.uniforms, head.u || {}); for (const [a, b] of edit) s.fragmentShader = s.fragmentShader.replace(a, b); };
  mat.customProgramCacheKey = () => key; return mat;
};
const AO = ['#include <aomap_fragment>', `{float ao=vHA.y*skAO;reflectedLight.indirectDiffuse*=ao;reflectedLight.indirectSpecular*=min(1.,ao*1.05);reflectedLight.directDiffuse*=mix(1.,smoothstep(0.,.35,vHA.y),.9);reflectedLight.directSpecular*=smoothstep(0.,.35,vHA.y);}`];
export const HEAT = 'vHA.x+.05*max(dot(inverseTransformDirection(normal,viewMatrix),uKeyDir),0.)*(1.-uNight)';
export function finish(ctx, scene, m, key, heat = HEAT, extra = {}) { return scene === 'world' ? worldMat(ctx, m, { heat, key, ...extra }) : cockpitMat(ctx, m, { key, ...extra }); }

// Skin. open: discards the gear bay openings so the bays are real holes when the gear is out.
export function skinMat(ctx, tex, scene, open = false) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1, envMapIntensity: 1 });
  wrapHA(m, 'f35skin' + open, { v: 'varying vec2 vSk;varying vec3 vBody;', vb: 'vSk=uv;vBody=position;', f: 'varying vec2 vSk;varying vec3 vBody;uniform sampler2D tSA,tSB,tAO;float skAO=1.;vec4 skA,skB;', u: { tSA: { value: tex.a }, tSB: { value: tex.b }, tAO: tex.ao } }, [
    ['#include <map_fragment>', (open ? 'if(vBody.y<-.9){float ax=abs(vBody.x),st=vBody.z+3.35;if((ax<.33&&st>2.28&&st<3.72)||(ax>1.24&&ax<1.98&&st>8.66&&st<10.5&&vBody.y>-1.8))discard;}' : '') + 'skA=texture2D(tSA,vSk);skB=texture2D(tSB,vSk);skAO=texture2D(tAO,vSk).r;diffuseColor.rgb=skA.rgb*skA.rgb;'],
    ['#include <roughnessmap_fragment>', 'float roughnessFactor=skB.z;'], ['#include <metalnessmap_fragment>', 'float metalnessFactor=skA.a;'],
    ['#include <normal_fragment_maps>', `{vec3 e0=dFdx(-vViewPosition),e1=dFdy(-vViewPosition);vec2 t0=dFdx(vSk),t1=dFdy(vSk);vec3 q1=cross(e1,normal),q0=cross(normal,e0),T=q1*t0.x+q0*t1.x,B=q1*t0.y+q0*t1.y;float d=max(dot(T,T),dot(B,B)),sc=d==0.?0.:inversesqrt(d);vec2 nn=(skB.xy-.50196)*2.;normal=normalize(normal-(T*nn.x+B*nn.y)*sc);}`],
    AO]);
  return finish(ctx, scene, m, 'sk' + open);
}
// Everything that is not skin: vertex colour + per-vertex roughness/metalness.
export function partMat(ctx, scene, o = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, side: o.side ?? THREE.FrontSide });
  wrapHA(m, 'f35part' + (o.key || ''), { v: 'attribute vec2 aRM;varying vec2 vRM;' + (o.v || ''), vb: 'vRM=aRM;' + (o.vb || ''), f: 'varying vec2 vRM;float skAO=1.;' + (o.f || ''), u: o.u }, [['#include <roughnessmap_fragment>', 'float roughnessFactor=vRM.x;'], ['#include <metalnessmap_fragment>', 'float metalnessFactor=vRM.y;'], AO, ...(o.edit || [])]);
  return finish(ctx, scene, m, 'pt' + (o.key || ''), o.heat || HEAT, { uniforms: o.u });
}
// Gold-tinted transparency: thin absorbing film, reflections stay at full strength (premultiplied output).
export function glassMat(ctx, scene, o = {}) {
  const m = new THREE.MeshStandardMaterial({ color: o.color ?? 0x3a2a14, roughness: .045, metalness: 0, transparent: true, depthWrite: false });
  m.blending = THREE.CustomBlending; m.blendSrc = m.blendSrcAlpha = THREE.OneFactor; m.blendDst = m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  wrapHA(m, 'f35glass' + (o.key || ''), { f: 'float skAO=1.;' }, [AO, ['#include <opaque_fragment>', `{float nv=abs(dot(normal,normalize(vViewPosition)));float fr=.05+.95*pow(1.-nv,5.);vec3 spec=(reflectedLight.directSpecular+reflectedLight.indirectSpecular*1.5)*mix(vec3(1.25,.98,.62),vec3(.95,.86,.98),pow(1.-nv,2.));
    float a=mix(${(o.a ?? .34).toFixed(3)},.80,pow(1.-nv,2.2))*(1.-fr)+fr;vec3 body=(reflectedLight.directDiffuse+reflectedLight.indirectDiffuse);gl_FragColor=vec4((body*a+spec)/max(a,.02),a);}`]]);
  return finish(ctx, scene, m, 'gl' + (o.key || ''), '.50');
}

// ---------------------------------------------------------------- racing livery (Run mode)
// The same skin atlas (seams, tape, weathering, normals, AO) under gloss paint. The paint is laid out in BODY coordinates (aBody: rest position of
// every vertex, also on the moving surfaces), so the left and right side are painted independently and numbers never mirror.
// u = { uBase, uAcc, uTrim, uInk: {value: Color}, uPat: {value: int}, uSdf: {value: Texture} (R = race number, G = emblem, signed distance) }
const PAINT = /*glsl*/`
uniform vec3 uBase,uAcc,uTrim,uInk;uniform int uPat;uniform sampler2D uSdf;
float lvA(float d){float w=max(fwidth(d),1e-4);return clamp(d/(w*1.3)+.5,0.,1.);}
float lvB(float v,float a,float b){return lvA(v-a)*lvA(b-v);}
float lvH(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec3 livery(vec3 bp,vec3 n){
  float s=bp.z+3.35,x=bp.x,ax=abs(x),y=bp.y+1.02;
  float fin=step(1.15,ax)*step(.62,y)*step(11.2,s),h=clamp((y-.34)/2.06,0.,1.),fl=mix(11.42,13.53,h),c=(s-fl)/(mix(13.86,14.82,h)-fl);
  float under=smoothstep(-.35,-.75,n.y);
  vec3 col=uBase;
  if(uPat==0){ // comet: red to amber sweep, dark spine arrow, three swept blades on the wings
    col=mix(uBase,uAcc,smoothstep(1.3,4.6,ax+max(s-10.,0.)*.45));
    float t=s-.68*ax,w=step(1.75,ax);
    col=mix(col,uTrim,w*lvB(t,6.98,7.16));col=mix(col,uInk,w*lvB(t,7.40,8.42));col=mix(col,uTrim,w*lvB(t,8.62,8.74));
    float sw=mix(.16,1.08,smoothstep(3.8,10.4,s))*(1.-.45*smoothstep(12.0,13.4,s));
    col=mix(col,uTrim,lvA(sw+.12-ax));col=mix(col,uInk,lvA(sw-ax));
    float nz=1.45+ax*1.9;col=mix(col,uTrim,lvA(nz+.16-s));col=mix(col,uInk,lvA(nz-s));
    col=mix(col,uTrim,lvB(ax,4.52,4.68));col=mix(col,uInk,lvA(ax-4.68));
    if(s>12.6&&y<.55){col=mix(uAcc,uInk,lvA(ax-2.75));col=mix(col,uTrim,lvB(ax,2.62,2.75));col=mix(col,uInk,lvA(1.55-ax));}
    if(fin>.5){float d=h+c*.42;col=mix(uInk,uTrim,lvA(d-.90));col=mix(col,uAcc,lvA(d-1.0));}
  }else if(uPat==1){ // chevrons
    float t=s-.82*ax;
    col=mix(col,uAcc,max(max(lvB(t,3.25,3.85),lvB(t,4.2,4.45)),max(lvB(t,6.85,8.05),lvB(t,8.4,8.65))));
    col=mix(col,uAcc,lvA(1.0-s));col=mix(col,uAcc,lvA(ax-4.85));
    if(fin>.5){col=mix(uBase,uAcc,lvA(h+c*.25-.83));col=mix(col,uTrim,lvB(h+c*.25,.74,.80));}
  }else if(uPat==2){ // bolt
    float zg=abs(fract(ax*.56+.1)-.5)*2.,d=s-(9.0+.28*ax+(zg-.5)*1.5);
    float w=step(.9,ax);col=mix(col,uAcc,w*lvB(d,-.48,.48));col=mix(col,uAcc,w*lvB(d,.72,.90));
    col=mix(col,uAcc,lvA(ax-4.72));col=mix(col,uAcc,lvA(1.35-s));col=mix(col,uAcc,lvB(ax,0.,.07)*step(4.6,s));
    if(fin>.5){float d2=h+c*.5;col=mix(uBase,uAcc,lvA(d2-.98));col=mix(col,uAcc,lvB(d2,.80,.86));}
    if(s>12.6&&y<.55)col=mix(uBase,uAcc,lvA(ax-2.6));
  }else if(uPat==3){ // harlequin halves
    float r=lvA(x),sw=lvA(ax-3.5),v=abs(r-sw);if(fin>.5)v=1.-r;else if(s<2.1)v=1.-r;
    col=mix(uBase,uAcc,v);col=mix(col,uTrim,max(lvB(ax,3.43,3.57)*step(2.1,s),lvB(ax,-.07,.07)*(1.-fin)));
    col=mix(col,uTrim,lvB(s,2.04,2.18));
    if(fin>.5)col=mix(col,uTrim,lvB(h,.76,.84));
  }else if(uPat==4){ // tips
    float d=ax-(3.15+(s-10.)*.30);
    col=mix(col,uTrim,lvB(d,-.22,0.));col=mix(col,uAcc,lvA(d));
    float nz=2.0-ax*.6;col=mix(col,uTrim,lvA(nz+.18-s));col=mix(col,uAcc,lvA(nz-s));
    col=mix(col,uTrim,lvB(s-ax*.5,11.35,11.52));
    if(fin>.5){col=mix(uAcc,uBase,lvA(h-.70));col=mix(col,uTrim,lvB(h,.66,.72));}
  }else if(uPat==5){ // twin stripes
    col=mix(col,uAcc,lvB(ax,.22,.80)*(1.-fin));col=mix(col,uTrim,lvB(ax,.92,1.02)*(1.-fin));
    col=mix(col,uAcc,lvB(ax,3.45,4.25));col=mix(col,uTrim,lvB(ax,4.42,4.56));col=mix(col,uAcc,lvA(ax-5.0));
    col=mix(col,uAcc,lvB(s-ax*.5,1.7,2.15));
    if(fin>.5){col=mix(uBase,uAcc,lvB(h,.66,.86));col=mix(col,uTrim,lvB(h,.90,.95));}
    if(s>12.6&&y<.55)col=mix(uBase,uAcc,lvB(ax,2.1,2.7));
  }else if(uPat==6){ // dazzle: large flat wedges
    vec2 p=vec2(x*.52+s*.20+(x>0.?3.1:0.),s*.40-ax*.34);p.x+=p.y*.5;vec2 i=floor(p),f=fract(p);
    float dg=f.x-f.y,side=lvA(dg),r0=lvH(i+vec2(.3,.7)),r1=lvH(i+vec2(5.2,1.3));
    vec3 a0=r0<.34?uAcc:r0>.80?uTrim:uBase,a1=r1<.34?uAcc:r1>.80?uTrim:uBase;col=mix(a0,a1,side);
    if(fin>.5){col=mix(uAcc,uBase,lvA(c+h*.6-.95));col=mix(col,uTrim,lvB(c+h*.6,.86,.95));}
  }else{ // checker
    float k=3.14159265/.58;float q=sin(x*k)*sin(s*k);float chk=lvA(q);
    col=mix(col,mix(uInk,uAcc,chk),lvA(ax-3.3)*step(s,13.));col=mix(col,uAcc,lvB(ax,3.08,3.22));
    col=mix(col,mix(uBase,uAcc,chk),lvA(1.75-s));col=mix(col,uTrim,lvB(s,1.75,1.98));
    col=mix(col,uAcc,lvB(ax,.0,.10)*step(4.8,s));
    if(fin>.5){float qf=sin((s+.1)*k)*sin(y*k);col=mix(uBase,mix(uInk,uAcc,lvA(qf)),lvA(h-.68));col=mix(col,uAcc,lvB(h,.62,.68));}
    if(s>12.6&&y<.55)col=mix(uInk,uAcc,lvA(sin(x*k)*sin((s+.2)*k)));
  }
  col=mix(col,mix(col,uInk,.65),under*(1.-fin));
  // ---- race number on both fins (reads correctly from either side) and on the left wing, team mark on the right wing
  float side=n.x<0.?1.:-1.;
  vec2 uf=vec2(.5+side*(s-13.18-(y-1.24)*.55)/1.32,.5-(y-1.24)/.82);
  vec2 uw=vec2(.5+(x+(x<0.?3.05:-3.05))/2.3,.5+(s-10.55)/1.44);
  float df=texture2D(uSdf,uf).r;vec2 dw=texture2D(uSdf,uw).rg;
  float mf=fin*step(.45,abs(n.x))*step(abs(uf.x-.5),.5)*step(abs(uf.y-.5),.5);
  float mw=step(.45,n.y)*step(2.1,ax)*step(abs(uw.x-.5),.5)*step(abs(uw.y-.5),.5)*(1.-fin);
  float dn=mix(dw.r,dw.g,step(0.,x));
  float af=max(fwidth(df),.004),aw=max(fwidth(dn),.004);
  col=mix(col,uInk,mf*smoothstep(.13-af,.13+af,df));col=mix(col,uTrim,mf*smoothstep(.5-af,.5+af,df));
  col=mix(col,uInk,mw*smoothstep(.13-aw,.13+aw,dn));col=mix(col,uTrim,mw*smoothstep(.5-aw,.5+aw,dn));
  return col;
}`;
export function liveryMat(ctx, tex, scene, u, open = false) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, metalness: 1, envMapIntensity: .8 });
  wrapHA(m, 'f35livery' + open, { v: 'attribute vec3 aBody;varying vec2 vSk;varying vec3 vBody,vBodyN;', vb: 'vSk=uv;vBody=aBody;vBodyN=normal;', f: 'varying vec2 vSk;varying vec3 vBody,vBodyN;uniform sampler2D tSA,tSB,tAO;float skAO=1.;vec4 skA,skB;' + PAINT, u: { tSA: { value: tex.a }, tSB: { value: tex.b }, tAO: tex.ao, ...u } }, [
    ['#include <map_fragment>', (open ? 'if(vBody.y<-.9){float ax=abs(vBody.x),st=vBody.z+3.35;if((ax<.33&&st>2.28&&st<3.72)||(ax>1.24&&ax<1.98&&st>8.66&&st<10.5&&vBody.y>-1.8))discard;}' : '') +
      // detail of the atlas relative to the bare skin: seams and grime darken the paint fully, the pale edge tape only hints through it
      'skA=texture2D(tSA,vSk);skB=texture2D(tSB,vSk);skAO=texture2D(tAO,vSk).r;float lvD=dot(skA.rgb*skA.rgb,vec3(.2126,.7152,.0722))/.146;lvD=lvD<1.?mix(1.,lvD,.85):1.+(lvD-1.)*.20;diffuseColor.rgb=livery(vBody,normalize(vBodyN))*lvD*.58;'],
    ['#include <roughnessmap_fragment>', 'float roughnessFactor=clamp(skB.z*.78,.05,1.);'], ['#include <metalnessmap_fragment>', 'float metalnessFactor=skA.a*.18;'],
      ['#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularF90=.3;'],
    ['#include <normal_fragment_maps>', `{vec3 e0=dFdx(-vViewPosition),e1=dFdy(-vViewPosition);vec2 t0=dFdx(vSk),t1=dFdy(vSk);vec3 q1=cross(e1,normal),q0=cross(normal,e0),T=q1*t0.x+q0*t1.x,B=q1*t0.y+q0*t1.y;float d=max(dot(T,T),dot(B,B)),sc=d==0.?0.:inversesqrt(d);vec2 nn=(skB.xy-.50196)*2.;normal=normalize(normal-(T*nn.x+B*nn.y)*sc);}`],
    AO]);
  return finish(ctx, scene, m, 'liv' + open);
}
