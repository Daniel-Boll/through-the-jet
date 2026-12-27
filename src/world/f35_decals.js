// Low-visibility markings and stencils (fictional unit), conformed to the skin. Owner: aircraft.
import * as THREE from 'three';
import { worldMat, cockpitMat } from '../core/materials.js';
import { Geo } from './f35_mesh.js';
import * as S from './f35_shape.js';
const W = 2048, HH = 1024;
// sheet regions [x, y, w, h] px
const R = { code: [0, 0, 720, 400], serial: [0, 420, 720, 130], star: [740, 0, 900, 400], badge: [1660, 0, 380, 380], rescue: [0, 580, 700, 150], nostep: [0, 750, 700, 80], intake: [740, 420, 420, 260], name: [740, 700, 700, 110], bolt: [1660, 400, 380, 240], data: [1460, 660, 560, 160], arrow: [0, 850, 500, 160], hot: [540, 850, 700, 100] };
function sheet() {
  const c = document.createElement('canvas'); c.width = W; c.height = HH; const g = c.getContext('2d'), L = 'rgba(172,175,174,', col = (a = .92) => L + a + ')';
  const text = (t, [x, y, w, h], font, a) => { g.save(); g.fillStyle = col(a); g.textBaseline = 'middle'; g.textAlign = 'center'; g.font = font; const m = g.measureText(t).width, k = Math.min(1.3, (w - 16) / m); g.translate(x + w / 2, y + h / 2); g.scale(k, 1); g.fillText(t, 0, h * .03); g.restore(); };
  text('QX', R.code, '900 380px "Arial Narrow", Arial, sans-serif', .95); text('AF 26 0701', R.serial, '700 116px "Arial Narrow", Arial, sans-serif', .92);
  { const [x, y, w, h] = R.star, cx = x + w / 2, cy = y + h / 2, r = h * .46, st = q => { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, k = i % 2 ? q * .382 : q; g.lineTo(cx + Math.cos(a) * k, cy + Math.sin(a) * k); } g.closePath(); };
    g.fillStyle = g.strokeStyle = col(); g.lineWidth = 15; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.fill(); g.globalCompositeOperation = 'destination-out'; g.fillStyle = 'rgba(0,0,0,.80)'; g.beginPath(); g.arc(cx, cy, r - 15, 0, 7); g.fill(); g.globalCompositeOperation = 'source-over'; g.fillStyle = col(); st(r - 17); g.fill();
    for (const s of [-1, 1]) { const x0 = cx + s * (r + 3), bw = s * r * .98, bh = r * .5; g.strokeRect(x0, cy - bh * .72, bw, bh); g.fillRect(x0, cy - bh * .72 + bh * .34, bw, bh * .32); } }
  { const [x, y, w] = R.badge, cx = x + w / 2, cy = y + w / 2; g.strokeStyle = g.fillStyle = col(.8); g.lineWidth = 9; g.beginPath(); g.arc(cx, cy, w * .46, 0, 7); g.stroke(); g.beginPath(); g.arc(cx, cy, w * .34, 0, 7); g.stroke(); // horned owl over chevrons
    g.beginPath(); g.moveTo(cx - 74, cy - 70); g.lineTo(cx - 40, cy - 46); g.lineTo(cx + 40, cy - 46); g.lineTo(cx + 74, cy - 70); g.lineTo(cx + 66, cy + 20); g.lineTo(cx, cy + 96); g.lineTo(cx - 66, cy + 20); g.closePath(); g.fill(); g.globalCompositeOperation = 'destination-out'; for (const s of [-1, 1]) { g.beginPath(); g.arc(cx + s * 27, cy - 16, 17, 0, 7); g.fill(); } g.beginPath(); g.moveTo(cx - 9, cy + 6); g.lineTo(cx + 9, cy + 6); g.lineTo(cx, cy + 28); g.fill(); g.globalCompositeOperation = 'source-over';
    g.font = '700 38px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; const arc = (t, r, a0, d) => { for (let i = 0; i < t.length; i++) { const a = a0 + d * (i - (t.length - 1) / 2); g.save(); g.translate(cx + Math.sin(a) * r, cy - Math.cos(a) * r); g.rotate(a); g.fillText(t[i], 0, 0); g.restore(); } }; arc('NIGHT OWLS', w * .40, 0, .175); }
  { const [x, y, , h] = R.rescue; g.fillStyle = col(); g.beginPath(); g.moveTo(x + 10, y + h / 2); g.lineTo(x + 130, y + 12); g.lineTo(x + 130, y + h - 12); g.fill(); text('RESCUE', [x + 150, y, 540, h], '900 120px Arial, sans-serif', .9); }
  text('NO STEP', R.nostep, '700 66px Arial, sans-serif', .8); text('CAPT  A. LINDQVIST', R.name, '700 78px Arial, sans-serif', .85); text('HOT EXHAUST', R.hot, '700 80px Arial, sans-serif', .8);
  { const [x, y, w, h] = R.intake; g.strokeStyle = g.fillStyle = col(.9); g.lineWidth = 12; g.beginPath(); g.moveTo(x + w / 2, y + 12); g.lineTo(x + w * .82, y + h - 14); g.lineTo(x + w * .18, y + h - 14); g.closePath(); g.stroke(); g.font = '800 40px Arial, sans-serif'; g.textAlign = 'center'; g.fillText('JET', x + w / 2, y + h * .60); g.fillText('INTAKE', x + w / 2, y + h * .80); }
  { const [x, y, w, h] = R.bolt; g.fillStyle = col(.85); g.beginPath(); [[.05, .75], [.42, .12], [.40, .42], [.95, .22], [.52, .88], [.56, .58]].forEach(p => g.lineTo(x + p[0] * w, y + p[1] * h)); g.closePath(); g.fill(); }
  { const [x, y] = R.data; g.fillStyle = col(.75); g.font = '600 26px Arial, sans-serif'; g.textAlign = 'left'; ['US AIR FORCE   F-35A', 'SERVICE THIS AIRCRAFT WITH', 'GRADE JP-8 FUEL ONLY', 'GROUND BEFORE REFUELING'].forEach((t, i) => g.fillText(t, x + 8, y + 26 + i * 36)); }
  { const [x, y, w, h] = R.arrow; g.fillStyle = col(.8); g.fillRect(x + 90, y + h * .42, w - 100, h * .16); g.beginPath(); g.moveTo(x + 8, y + h / 2); g.lineTo(x + 100, y + 20); g.lineTo(x + 100, y + h - 20); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
export function buildDecals(ctx, own = false) { // own: leave out the forward-hull markings, which the pilot cannot see
  const G = new Geo(), O = .0035;
  // f(a, b): a 0..1 along the text direction, b 0..1 downwards -> {p:[st,x,y], n:[ns,nx,ny]}
  const put = (r, f, nu, nv) => { const [x, y, w, h] = R[r], b = G.count; for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) { const a = i / nu, c = j / nv, q = f(a, c), l = Math.hypot(...q.n); G.v(q.p[0] + q.n[0] / l * O, q.p[1] + q.n[1] / l * O, q.p[2] + q.n[2] / l * O, ...q.n, (x + a * w) / W, (y + c * h) / HH, .575, 1); } G.quads(b, nv + 1, nu + 1); };
  const kf = Math.hypot(1, S.FIN.slope), fin = (m, st, s) => { const y = S.lerp(S.FIN.y0, S.FIN.y1, s), h = S.finT(s, st); return { p: [st, m * (S.finX(s) + h / kf), y - S.FIN.slope / kf * h], n: [0, m / kf, -S.FIN.slope / kf] }; };
  const onFin = (r, m, st, s, w, h) => { const sk = 2.11 / 1; put(r, (a, b) => { const sp = s + (.5 - b) * h / S.finLen, d = (a - .5) * w * (m > 0 ? -1 : 1); return fin(m, st + d + (sp - s) * sk * .42, sp); }, 6, 6); };
  const side = (r, m, st, y, w, h, nu = 8, nv = 6) => put(r, (a, b) => { const s = st + (a - .5) * w * (m > 0 ? -1 : 1), yy = y + (.5 - b) * h, e = .02, q = S.flank(s, yy), q1 = S.flank(s, yy + e), q2 = S.flank(s, yy - e), q3 = S.flank(s + e, yy), q4 = S.flank(s - e, yy); return { p: [s, m * q.x, yy], n: [-(q3.x - q4.x) / (2 * e), m, -(q1.x - q2.x) / (2 * e)] }; }, nu, nv);
  const wing = (r, m, up, st, x, w, h, rot = 0) => put(r, (a, b) => { const u = (a - .5) * w, v = (b - .5) * h, k = (up ? 1 : -1), dx = Math.cos(rot) * u - Math.sin(rot) * v * k, ds = Math.sin(rot) * u * k + Math.cos(rot) * v, X = x + dx, s = st + ds; return { p: [s, X, S.wingY(Math.abs(X), s, up)], n: [0, 0, up ? 1 : -1] }; }, 8, 6);
  const top = (r, m, st, x, w, h, along = false) => put(r, (a, b) => { const X = along ? x + (b - .5) * h * -m : x + (a - .5) * w, s = along ? st + (a - .5) * w * -m : st + (b - .5) * h, e = .02, y = S.hullY(true, s, Math.abs(X)); const dy = (S.hullY(true, s, Math.abs(X) + e) - S.hullY(true, s, Math.abs(X) - e)) / (2 * e) * Math.sign(X || 1), dz = (S.hullY(true, s + e, Math.abs(X)) - S.hullY(true, s - e, Math.abs(X))) / (2 * e); return { p: [s, X, y], n: [-dz, -dy, 1] }; }, 6, 4);
  for (const m of [1, -1]) {
    onFin('code', m, 13.08, .47, .98, .56); onFin('serial', m, 12.86, .25, .92, .17); onFin('badge', m, 13.66, .80, .34, .34); side('badge', m, 5.05, -.16, .40, .40);
    if (!own) side('star', m, 2.62, -.03, .56, .25);
    if (!own) side('intake', m, 4.02, .06, .22, .14); if (!own) side('data', m, 3.72, .10, .30, .09, 4, 3); wing('nostep', m, true, S.wTE(3.4) - .33, m * 3.4, .34, .042, m * -.245); wing('nostep', m, true, S.wLE(3.6) + .55, m * 3.6, .34, .042, m * .594);
  }
  wing('star', -1, true, 10.42, -4.05, 1.02, .45); wing('star', 1, false, 10.42, 4.05, 1.02, .45); top('arrow', -1, 6.3, -1.2, .4, .10, true);
  const map = own ? null : sheet();
  return { map, geo: G.build(), material(c, scene, scene_map = map) {
    const m = new THREE.MeshStandardMaterial({ map: scene_map, color: 0xffffff, roughness: .55, metalness: .1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    m.blending = THREE.CustomBlending; m.blendSrc = m.blendSrcAlpha = THREE.OneFactor; m.blendDst = m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
    return scene === 'world' ? worldMat(c, m, { heat: '.58', key: 'dec' }) : cockpitMat(c, m, { key: 'dec' }); } };
}
