// Static cockpit structure in body space (eye at origin): glareshield, display housing, pedestal, consoles, walls, bow, sills, seat, floor.
import * as THREE from 'three';
import { V, M, LAYER, lerp, clamp, sstep, curve, rectProf, roundPoly, circle, rrect, noise } from './parts_geo.js';
import { MAT } from './parts_panels.js';

const interp = (T, x, k) => { if (x <= T[0][0]) return T[0][k]; for (let i = 1; i < T.length; i++) if (x <= T[i][0]) { const a = T[i - 1], b = T[i], t = (x - a[0]) / (b[0] - a[0]), p = T[Math.max(0, i - 2)], n = T[Math.min(T.length - 1, i + 1)]; const m0 = (b[k] - p[k]) / (b[0] - p[0]) * (b[0] - a[0]), m1 = (n[k] - a[k]) / (n[0] - a[0]) * (b[0] - a[0]), t2 = t * t, t3 = t2 * t; return (2 * t3 - 3 * t2 + 1) * a[k] + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * b[k] + (t3 - t2) * m1; } return T[T.length - 1][k]; };
// z, inner half width at the glass line, sill height, crown height (docs/cockpit-airframe.md A6)
export const CANOPY = [[-1.62, .02, -.49, -.44], [-1.45, .20, -.495, -.36], [-1.30, .30, -.50, -.24], [-1.1, .385, -.49, -.12], [-.85, .465, -.475, .05], [-.59, .525, -.455, .17], [-.42, .55, -.44, .235], [-.3, .56, -.42, .27], [0, .562, -.355, .318], [.2, .558, -.29, .33], [.55, .535, -.19, .325], [.95, .455, -.08, .285], [1.17, .385, -.02, .26], [1.35, .23, .08, .245], [1.47, .02, .2, .235]];
export const sillW = z => interp(CANOPY, z, 1), sillY = z => interp(CANOPY, z, 2), crownY = z => interp(CANOPY, z, 3);
export const BOW = [[.53, -.44, -.42], [.49, -.30, -.44], [.43, -.15, -.465], [.33, 0, -.49], [.25, .08, -.505], [.14, .14, -.515], [0, .17, -.52]];
export const PCD_POS = [0, -.295, -.54], PCD_TILT = .349;

export function hoodY(x) { x = Math.abs(x); return interp([[0, -.147], [.12, -.1475], [.23, -.153], [.29, -.178], [.34, -.232], [.40, -.312], [.46, -.385], [.53, -.442]], x, 1); }
const hoodZ = x => { x = Math.abs(x); return -.566 + .03 * sstep(.1, .3, x) + .075 * sstep(.28, .53, x); };
export function hoodP(u, d, o) { // u -1..1 lateral, d = metres forward of the lip
  const t = clamp(d / .86), z0 = hoodZ(u * .535), z = z0 - d, W = lerp(.535, Math.max(.05, sillW(z) - .012), sstep(0, .25, t)), x = u * W, y0 = hoodY(u * .535), y1 = lerp(-.475, -.49, t) + .055 * (1 - u * u), s = sstep(.12, 1, t) * .82 + .18 * t;
  o.x = x; o.y = lerp(y0, y1, s) + .0012 * noise(x * 22, d * 16, 3) * (1 - Math.abs(u)); o.z = z; return o;
}

export function buildTub(S, P, rand) {
  const T = PCD_TILT, both = f => { f(1); f(-1); };
  // --- glareshield: one padded, stitched hood
  S.use(MAT.hood).grid(76, 42, (u, v, o) => {
    u = u * 2 - 1; const lip = 8 / 42, R = .0125; if (v >= lip) { hoodP(u, R + Math.pow((v - lip) / (1 - lip), 1.6) * .86, o); return; }
    const a = v / lip; hoodP(u, R, o); o.y -= R; if (v === 0) { o.y -= R * 1.1; o.z -= .06; o.ao = .3; return; } const th = lerp(-1.75, Math.PI / 2, a); o.z += Math.cos(th) * R; o.y += Math.sin(th) * R; o.ao = lerp(.45, 1, clamp(a * 1.5));
  }, { face: [0, 5, 0] });
  S.tick('hood');
  // seams: hem stitching (two rows) and two longitudinal joins
  S.use(MAT.thread); const o = { x: 0, y: 0, z: 0 }, q = {}; const st = (x0, y0, z0, x1, y1, z1) => { const p = [V(x0, y0 + .0001, z0), V(x1, y1 + .0001, z1)]; S.tube(p, .00065, 3, { up: V(0, 1, 0) }); };
  for (const d of [.020, .027]) for (let i = 0; i < 208; i++) { const a = -.97 + 1.94 * i / 208, b = a + 1.94 / 208 * .66; hoodP(a, d, o); hoodP(b, d, q); st(o.x, o.y, o.z, q.x, q.y, q.z); }
  for (const s of [-1, 1]) for (const e of [-.006, .006]) for (let i = 0; i < 74; i++) { const a = .03 + i * .0058; hoodP(s * .455 + e, a, o); hoodP(s * .455 + e, a + .0038, q); st(o.x, o.y, o.z, q.x, q.y, q.z); }
  S.tick('stitch');
  // boresight camera unit
  S.at([0, -.1535, -.655], [0, 0, 0], () => { S.use(MAT.black).rbox(.046, .026, .058, .004, { aoY: .4 }); S.use(MAT.darkSteel).at([0, .002, .029], null, () => S.lathe([[.0085, 0], [.0085, .004], [.0065, .004], [.0055, .001], [0, .001]], 24, .0005)); S.use(MAT.steel); both(s => S.at([s * .018, .013, .02], [-Math.PI / 2, 0, 0], () => S.lathe([[.002, 0], [.002, .0008], [0, .0008]], 10, .0002))); S.use(MAT.blackSoft).at([0, -.0145, 0], null, () => S.rbox(.062, .006, .07, .002)); });

  S.tick('bore');
  // --- panoramic display housing
  S.at(PCD_POS, [-T, 0, 0], () => {
    const W = .286, top = .1265, bot = -.1285, c = .031; const out = [[-W, bot + .012], [-W + .012, bot], [W - .012, bot], [W, bot + .012], [W, top - c], [W - c, top], [-W + c, top], [-W, top - c]], hw = .2565, hh = .104;
    const hole = rrect(hw * 2, hh * 2, .004, 3).reverse(); S.use(M(0x151718, .52)); S.at([0, 0, -.012], null, () => S.extrude(out, .026, .0032, { holes: [hole] }));
    S.use(MAT.black).at([0, 0, .0045], null, () => { for (const [x, y, w, h] of [[0, hh + .0004, hw * 2 + .002, .002], [0, -hh - .0004, hw * 2 + .002, .002], [hw + .0004, 0, .002, hh * 2], [-hw - .0004, 0, .002, hh * 2]]) S.at([x, y, 0], null, () => S.rbox(w, h, .003, .0008, { seg: 1 })); });
    // torx fasteners around the bezel, gasket line, corner light sensors
    const scr = (x, y) => S.at([x, y, .014], [0, 0, rand() * 3], () => { S.use(MAT.black).lathe([[.0046, 0], [.0046, .0004], [0, .0004]], 20, .0002); S.use(MAT.darkSteel).lathe([[.0036, .0002], [.0036, .0012], [.0016, .0014], [.0014, .0004], [0, .0004]], 18, .0003); });
    for (const x of [-.23, -.115, 0, .115, .23]) { scr(x, top - .011); scr(x, bot + .0125); } both(s => { for (const y of [-.075, 0, .065]) scr(s * (W - .0145), y); });
    both(s => S.at([s * .172, top - .011, .014], null, () => { S.use(MAT.darkSteel).lathe([[.0035, 0], [.0035, .0008], [.0024, .001], [0, .0006]], 18, .0003); }));
    // deep shroud behind
    S.use(MAT.tub).at([0, 0, -.045], null, () => S.rbox(.53, .23, .07, .008, { seg: 1 }));
  });
  S.tick('pcd');
  // --- main instrument bulkhead behind everything, and knee-well roofs
  S.use(MAT.tub).grid(56, 12, (u, v, o) => { const x = lerp(-.56, .56, u); o.x = x; const kw = sstep(.095, .125, Math.abs(x)) * (1 - sstep(.235, .265, Math.abs(x))); o.y = lerp(lerp(-.64, -.45, kw), hoodY(x) - .012, v); o.z = -.592 + .11 * sstep(.28, .56, Math.abs(x)) - .02 * v; o.ao = .55; }, { face: [0, 0, 0] });
  S.use(MAT.tub).grid(56, 8, (u, v, o) => { o.x = lerp(-.5, .5, u); const X = Math.abs(o.x), kw = sstep(.095, .125, X) * (1 - sstep(.235, .265, X)); o.y = lerp(-.64, -.45, kw) - .06 * v * kw; o.z = lerp(-.585, -1.25, v); o.ao = .5; }, { face: [0, -5, 0] });
  // auxiliary panel housings either side of the display
  both(s => { S.at([s * .345, -.435, -.5], [-.24, -s * .27, 0], () => { S.use(MAT.struct).at([0, 0, -.032], null, () => S.rbox(.168, .345, .06, .006, { seg: 2 })); S.use(MAT.steel); for (const y of [-.155, .155]) for (const x of [-.074, .074]) S.at([x, y, -.002], [0, 0, rand() * 3], () => { S.lathe([[.0036, 0], [.0036, .0012], [.0012, .0014], [.001, .0004], [0, .0004]], 16, .0003); }); }); });

  S.tick('bulk');
  // --- centre pedestal: lofted box that necks down between the knees
  const ped = (y0, y1, w0, w1, z0, z1, d0, d1) => S.grid(40, 10, (u, v, o) => { const w = lerp(w0, w1, v), d = lerp(d0, d1, v), y = lerp(y0, y1, v), z = lerp(z0, z1, v), a = u * Math.PI * 2 + .785, n = 7, c = Math.cos(a), si = Math.sin(a), r = Math.pow(Math.pow(Math.abs(c), n) + Math.pow(Math.abs(si), n), -1 / n); o.x = c * r * w / 2; o.y = y; o.z = z - d / 2 + si * r * d / 2; o.wear = Math.pow(Math.abs(Math.sin(2 * a)), 14); }, { closeU: true, flip: true });
  S.use(MAT.struct); ped(-.416, -.755, .19, .186, -.497, -.402, .13, .14); ped(-.752, -.84, .182, .118, -.404, -.41, .13, .11); ped(-.838, -1.1, .118, .15, -.41, -.40, .11, .15);
  S.use(MAT.rubber); for (let i = 0; i < 7; i++) S.at([0, -.85 - i * .0085, -.462], [Math.PI / 2, 0, 0], () => S.lathe([[.066, -.003], [.071, 0], [.066, .003]], 32, .001));
  // round data connector + pedal adjust handle
  S.use(MAT.zinc).at([0, -.715, -.4125], [-.27, 0, 0], () => { S.lathe([[.021, 0], [.021, .006], [.0175, .0062], [.0175, .017], [.0155, .017], [.0155, .006], [0, .006]], 36, .0006, { flute: (a, z) => z > .0065 && z < .016 ? 1 - .03 * (Math.sin(a * 24) > 0 ? 1 : 0) : 1 }); }); S.use(MAT.yellow).at([-.1, -.6, -.47], [0, -.3, 0], () => { S.tube(curve([[0, .03, 0], [-.012, .025, .025], [-.012, -.025, .025], [0, -.03, 0]], 16), .004, 10); });

  S.tick('ped');
  // --- side consoles
  both(s => {
    const W0 = s < 0 ? .278 : .270, W1 = s < 0 ? .556 : .556, prof = roundPoly([{ x: -W1, y: -.52 }, { x: -W1 + .018, y: -.595 }, { x: -W0 - .012, y: -.6135 }, { x: -W0, y: -.628 }, { x: -W0 + .006, y: -1.11 }].map(p => ({ x: p.x, y: p.y })), .007, false, 2).map(p => ({ ...p, nx: -p.nx, ny: -p.ny }));
    const path = [-.47, -.2, .1, .4, .72].map(z => V(0, 0, z)); S.use(MAT.struct); if (s > 0) S.at([0, 0, 0], new THREE.Matrix4().makeScale(-1, 1, 1), () => S.sweep(prof.map(p => ({ ...p })), path.map(p => p.clone()), { up: V(0, 1, 0), aoFn: () => 1 })); else S.sweep(prof, path, { up: V(0, 1, 0) });
    // inboard console flank: stiffeners, vent slots, a cable run, kick plate
    for (const z of [-.40, -.24, -.08, .08, .24]) S.at([s * (W0 - .001), -.86, z], null, () => { S.use(MAT.tub).rbox(.008, .44, .022, .003); S.use(MAT.steel); for (const y of [-.19, 0, .19]) S.at([-s * .004, y, 0], [0, -s * Math.PI / 2, 0], () => S.lathe([[.0035, 0], [.0032, .0012], [0, .0014]], 12, .0004)); });
    S.use(MAT.black); for (let i = 0; i < 9; i++) S.at([s * (W0 - .001), -.69 - i * .011, -.32], null, () => S.rbox(.006, .005, .1, .002, { seg: 1 }));
    S.use(MAT.cable).tube(curve([[s * .262, -.665, .5], [s * .262, -.668, .1], [s * .26, -.68, -.1], [s * .262, -.72, -.2], [s * .264, -.9, -.24], [s * .262, -1.08, -.22]], 60), .0055, 8); S.tube(curve([[s * .262, -.68, .5], [s * .261, -.684, .1], [s * .259, -.70, -.12], [s * .262, -.75, -.17], [s * .264, -.95, -.20], [s * .262, -1.08, -.19]], 60), .004, 8);
    // outer edge rail
    S.use(MAT.black).sweep(rectProf(.008, .012, .002), [-.46, 0, .4, .7].map(z => V(s * .545, -.548, z)), { up: V(0, 1, 0) });
    // front face of the console and its bracket
    S.use(MAT.struct).at([s * .415, -.80, -.468], null, () => S.rbox(.28, .40, .012, .004));
  });

  S.tick('consoles');
  // --- side walls up to the sill, with frames, conduits and stowage
  both(s => {
    S.use(MAT.tub).grid(64, 8, (u, v, o) => { const z = lerp(-1.42, 1.2, u), w = sillW(z), y = sillY(z), t = v; o.x = s * lerp(Math.min(.585, w + .036), w + .006, Math.pow(t, 2)); if (t < .3) o.x = s * lerp(Math.min(.57, w + .02), Math.min(.585, w + .036), t / .3); o.y = lerp(Math.min(-.62, y - .12), y - .012, t); o.z = z; o.ao = lerp(.55, .95, v); }, { face: [0, -.3, 0] });
    for (const z of [-.36, -.2, -.04, .12, .28, .44]) { const y1 = sillY(z) - .014, y0 = -.545, w = sillW(z); S.use(MAT.struct).sweep(rectProf(.016, .012, .002), [V(s * (w + .024), y0, z), V(s * (w + .026), lerp(y0, y1, .5), z), V(s * (w + .008), y1, z)], { up: () => V(-s, 0, 0) }); S.use(MAT.steel); for (const t of [.2, .8]) S.at([s * (w + .0165), lerp(y0, y1, t), z], [0, -s * Math.PI / 2, 0], () => S.lathe([[.003, 0], [.0028, .001], [0, .0012]], 10, .0003)); }
    S.use(MAT.cable).tube(curve([[s * .57, -.52, -.45], [s * .575, -.5, -.3], [s * .578, -.47, 0], [s * .572, -.42, .3], [s * .55, -.35, .6]], 48), .0065, 10); S.use(MAT.zinc).tube(curve([[s * .568, -.505, -.45], [s * .572, -.482, -.3], [s * .576, -.447, 0], [s * .568, -.395, .3], [s * .545, -.325, .6]], 48), .0038, 8);
    for (const z of [-.28, .02, .2, .36]) S.use(MAT.black).at([s * .568, -.505 + (z + .3) * .17, z], [0, 0, 0], () => S.rbox(.012, .034, .014, .003));
  });
  // console flood lamps under the sills
  both(s => S.at([s * .535, -.425, -.12], [0, 0, s * .35], () => { S.use(MAT.black).rbox(.02, .014, .11, .004); S.use(M(0xcfd8d0, .3)).at([-s * .003, -.0068, 0], null, () => S.rbox(.011, .002, .098, .0008)); }));
  // canopy severance (TRS) handle, right wall; canopy defog lever, left wall
  S.at([.545, -.47, .16], [0, -Math.PI / 2, .12], () => { S.use(MAT.black).rbox(.105, .055, .012, .003); S.use(MAT.yellow).at([0, 0, .02], null, () => S.tube(curve([[-.036, 0, -.012], [-.036, 0, .004], [-.028, 0, .012], [.028, 0, .012], [.036, 0, .004], [.036, 0, -.012]], 28), .0048, 12, { tintFn: (t, s) => (s / .012 | 0) % 2 ? [.012, .012, .012] : 1 })); });
  S.at([-.548, -.50, -.27], [0, Math.PI / 2, 0], () => { S.use(MAT.black).rbox(.09, .03, .01, .003); S.use(MAT.steel).at([-.015, .004, .008], [0, .5, .3], () => S.tube([V(0, 0, 0), V(.0, 0, .03)], .003, 10)); S.use(MAT.black).at([-.006, .006, .036], [0, .5, .3], () => S.lathe([[0, -.008], [.006, -.006], [.0075, 0], [.006, .007], [0, .009]], 16, .002)); });

  S.tick('walls');
  // --- floor and foot wells
  S.use(MAT.tub).grid(20, 24, (u, v, o) => { o.x = lerp(-.3, .3, u); o.z = lerp(.3, -1.3, v); o.y = -1.1 + .12 * sstep(.68, 1, v); o.ao = .8; }, { face: [0, 5, 0] });
  S.use(MAT.tub).grid(4, 6, (u, v, o) => { o.x = lerp(-.42, .42, u); o.y = lerp(-1.12, -.6, v); o.z = -1.27; o.ao = .5; }, { face: [0, 0, 0] }); both(s => S.grid(10, 6, (u, v, o) => { o.z = lerp(-1.3, -.45, u); o.x = s * lerp(.285, .30, u); o.y = lerp(-1.12, -.62, v); o.ao = .5; }, { face: [0, -.8, -.8] }));
  // heel boards with raised ribs, fasteners; foot-well web
  both(s => { S.at([s * .17, -1.088, -.72], [.02, 0, 0], () => { S.use(MAT.darkSteel).rbox(.17, .012, .42, .003); S.use(MAT.steel); for (let i = 0; i < 13; i++) S.at([0, .0065, -.18 + i * .03], null, () => S.rbox(.145, .004, .007, .0018, { seg: 1, skip: '-y' })); }); });
  S.use(MAT.struct).at([0, -.93, -.86], null, () => S.rbox(.075, .33, .72, .012)); S.use(MAT.steel); for (const z of [-1.1, -.95, -.8, -.65]) both(s => S.at([s * .0378, -.84, z], [0, s * Math.PI / 2, 0], () => S.lathe([[.004, 0], [.0036, .0014], [0, .0016]], 12, .0004)));
  both(s => { S.use(MAT.cable); for (let i = 0; i < 3; i++) S.tube(curve([[s * .046, -.80 - i * .017, -.5], [s * .047, -.82 - i * .017, -.75], [s * .046, -.80 - i * .017, -1.2]], 24), .0045 - i * .0006, 8); });

  // light-tight outer skin: nothing outside the tub can be seen through gaps between boxes
  S.use(MAT.tub); both(s => S.grid(20, 5, (u, v, o) => { o.z = lerp(-1.28, .46, u); o.x = s * (sillW(o.z) + .022); o.y = lerp(-1.17, sillY(o.z) - .025, v); o.ao = .25; }, { face: [0, -.7, -.4] }));
  for (const [z, f] of [[-1.28, 1], [.46, -1]]) S.grid(6, 4, (u, v, o) => { o.x = lerp(-1, 1, u) * (sillW(z) + .022); o.z = z; o.y = lerp(-1.17, sillY(z) - .03, v); o.ao = .25; }, { face: [0, -.7, z + f] });
  S.grid(8, 8, (u, v, o) => { o.x = lerp(-.59, .59, u); o.z = lerp(-1.28, .46, v); o.y = -1.17; o.ao = .25; }, { face: [0, 5, 0] });

  S.tick('floor');
  // --- canopy sill frame, all the way round (glass sits on top)
  const loop = []; for (let i = 0; i <= 54; i++) { const z = lerp(1.44, -1.60, i / 54); loop.push(V(sillW(z) + .006, sillY(z) - .008, z)); } const full = [...loop, ...loop.slice(0, -1).reverse().map(p => V(-p.x, p.y, p.z))];
  S.use(MAT.bow).sweep(roundPoly([{ x: -.042, y: -.034 }, { x: .024, y: -.034 }, { x: .03, y: -.006 }, { x: .018, y: .013 }, { x: -.012, y: .013 }, { x: -.036, y: .004 }], .0045, true, 2), full, { up: V(0, 1, 0) });
  S.use(MAT.seal).tube(full.map(p => { const k = p.clone(); k.y += .0145; k.x -= Math.sign(k.x) * .008; return k; }), .0036, 7, { up: V(0, 1, 0) });
  // sill fasteners, locking hooks
  for (const s of [-1, 1]) { S.use(MAT.darkSteel); for (let z = -1.2; z < 1.15; z += .095) S.at([s * (sillW(z) - .0195), sillY(z) - .0035, z], [-Math.PI / 2, s * .38, 0], () => S.lathe([[.0042, 0], [.0038, .0014], [.0016, .0018], [.0014, .0008], [0, .0008]], 12, .0003)); for (const z of [-.24, .06, .38, .72]) S.at([s * (sillW(z) - .03), sillY(z) - .03, z], [-.18, 0, 0], () => { S.use(MAT.steel).rbox(.022, .024, .05, .004); S.use(MAT.darkSteel).at([-s * .012, 0, 0], [0, -s * Math.PI / 2, 0], () => S.lathe([[.008, 0], [.008, .003], [.004, .0035], [0, .0035]], 18, .0006)); }); }

  S.tick('sill');
  // --- canopy bow
  const arch = curve([...BOW, ...BOW.slice(0, -1).reverse().map(p => [-p[0], p[1], p[2]])], 96); const up = i => V(-arch[i].x, -.12 - arch[i].y * .9, 0).normalize();
  S.use(MAT.bow).sweep(roundPoly([{ x: -.0275, y: -.016 }, { x: .0275, y: -.016 }, { x: .0255, y: .012 }, { x: .017, y: .019 }, { x: -.017, y: .019 }, { x: -.0255, y: .012 }].map(p => ({ x: p.x, y: p.y < 0 ? -.034 : p.y })), .0042, true, 2), arch, { up });
  S.use(MAT.seal).tube(arch.map((p, i) => p.clone().addScaledVector(up(i), -.013).add(V(0, 0, .0285))), .0035, 7, { up }); S.use(MAT.darkSteel); for (let i = 3; i < 95; i += 4) { const p = arch[i], n = up(i); for (const dz of [-.0125, .0125]) S.at(p.clone().addScaledVector(n, .0185).add(V(0, 0, dz)), new THREE.Matrix4().lookAt(n, V(), V(0, 0, 1)), () => S.lathe([[.0034, 0], [.003, .0012], [.0013, .0014], [.0012, .0005], [0, .0005]], 10, .0003)); }
  both(s => { const a = curve([[s * .505, -.335, -.425], [s * .468, -.325, -.418], [s * .450, -.30, -.420], [s * .413, -.205, -.436], [s * .409, -.182, -.441], [s * .428, -.158, -.452], [s * .46, -.155, -.462]], 36); S.use(M(0x3a3d3f, .5, 0, LAYER.grip)).sweep(circle(.0072, 14, 1, 1.25), a, { up: V(0, 0, 1) }); for (const p of [a[1], a[a.length - 2]]) S.use(MAT.black).at(p, [0, -s * .9, 0], () => S.rbox(.02, .024, .026, .004)); });

  S.tick('bow');
  // --- flexible linear shaped charge on the canopy skin: closed loop behind the bow plus crown line
  const skin = (z, a) => { const w = sillW(z), y0 = sillY(z), H = crownY(z) - y0, h = Math.sin(a), k = canopyHalf(h); return V(Math.sign(Math.cos(a)) * k * w, y0 + H * h, z); };
  const cord = pts => S.use(MAT.seal).sweep(rectProf(.0062, .003, .0011), pts, { up: i => { const p = pts[i]; return V(p.x, p.y + .25, 0).normalize(); } });
  const zb = .70, cA = [], n0 = arch.length; for (let i = 3; i < n0 - 3; i += 3) cA.push(arch[i].clone().addScaledVector(up(i), -.031).add(V(0, 0, .044))); // up the aft face of the bow
  const side = s => { const r = []; for (let i = 1; i <= 12; i++) { const p = skin(lerp(-.33, zb - .09, i / 12), .05).multiplyScalar(.99); p.x = Math.abs(p.x) * s; r.push(p); } return r; }, top = []; for (let i = 1; i < 30; i++) { const a = lerp(.12, Math.PI - .12, i / 30), k = Math.sin(clamp(Math.min(i, 30 - i) / 4) * Math.PI / 2); top.push(skin(zb - .08 * (1 - k), a).multiplyScalar(.99)); }
  const sg = Math.sign(cA[cA.length - 1].x) || 1; if (Math.sign(top[0].x) !== sg) top.reverse(); cord(curve([...cA, ...side(sg), ...top, ...side(-sg).reverse(), cA[0]], 260)); cord(Array.from({ length: 30 }, (_, i) => { const z = lerp(-.47, zb, i / 29); return V(0, crownY(z) * .99, z); }));
  S.use(MAT.yellow).at([-.18, skin(zb, 2.0).y * .985, zb - .003], [0, 0, .25], () => S.rbox(.034, .014, .0012, .0005));

  S.tick('cord');
  // --- ejection seat
  const cush = (w, d, h, ribs, along) => (u, v, o) => { const x = u * 2 - 1, y = v * 2 - 1, e = Math.pow(1 - Math.pow(Math.abs(x), 6), .5) * Math.pow(1 - Math.pow(Math.abs(y), 6), .5), rib = Math.abs(Math.sin((along ? u : v) * ribs * Math.PI)); o.x = x * w / 2; o.y = y * d / 2; o.z = h * e * (.72 + .28 * Math.pow(rib, .5)) + .0016 * noise(x * 6, y * 6, 1); o.ao = .55 + .45 * Math.pow(rib, .35) * e; };
  const CU = M(0x1b1d1f, .92, 0, LAYER.cloth);
  S.use(MAT.black).at([0, -.845, -.18], [.09, 0, 0], () => S.rbox(.45, .10, .46, .012)); S.use(CU).at([0, -.80, -.19], [-Math.PI / 2 + .13, 0, 0], () => S.grid(36, 42, cush(.41, .44, .045, 7, false)));
  both(s => { S.use(MAT.struct).at([s * .232, -.79, -.17], [.09, 0, 0], () => S.rbox(.022, .16, .50, .006)); S.use(MAT.darkSteel).at([s * .2445, -.775, -.12], [0, s * Math.PI / 2, 0], () => { S.lathe([[.012, 0], [.012, .002], [.005, .0035], [0, .0035]], 24, .0006); }); });
  S.at([0, -.46, .16], [-.31 * -1, 0, 0], () => { S.use(MAT.black).at([0, 0, .06], null, () => S.rbox(.43, .74, .07, .012)); S.use(CU).at([0, 0, .025], null, () => S.grid(30, 60, (u, v, o) => { cush(.37, .70, .045, 12, false)(u, v, o); }, {})); both(s => { S.use(MAT.struct).at([s * .222, 0, .05], null, () => S.rbox(.018, .76, .10, .006)); }); });
  // seat firing handle lives in the moving mesh; safe/arm lever on the right pan
  S.at([.246, -.735, -.27], [0, Math.PI / 2, 0], () => { S.use(MAT.black).rbox(.09, .045, .012, .003); S.use(MAT.yellow).at([.0, .004, .012], [0, 0, .5], () => S.rbox(.062, .013, .009, .003)); });
  // headbox: wedge with pad, side cheeks, parachute container, rails
  S.at([0, .045, .335], [0, 0, 0], () => {
    S.use(MAT.blackSoft).rbox(.33, .31, .24, .018, { warp: p => { const t = clamp((p.y + .165) / .33); p.z = p.z * lerp(1, .72, t) + .03 * t; p.x *= lerp(1, .84, t * t); } }); S.use(CU).at([0, -.01, -.121], [0, Math.PI, 0], () => S.grid(30, 30, cush(.20, .23, .034, 4, false)));
    both(s => { S.at([s * .134, -.02, -.128], [0, -s * .5, 0], () => { S.use(MAT.blackSoft).rbox(.062, .24, .046, .014); S.use(MAT.black).at([0, .06, -.026], null, () => S.rbox(.05, .07, .006, .002)); }); S.use(MAT.steel).at([s * .168, .02, .02], [0, s * Math.PI / 2, 0], () => { S.lathe([[.017, 0], [.017, .003], [.006, .005], [0, .005]], 24, .0008); }); S.use(MAT.darkSteel).at([s * .118, -.10, .15], [Math.PI / 2 - .1, 0, 0], () => S.lathe([[.026, -.35], [.026, .30], [.02, .315], [0, .315]], 24, .003)); });
    S.use(MAT.red).at([0, .125, -.092], [0, Math.PI, 0], () => S.extrude([[-.014, -.012], [.014, -.012], [0, .012]], .0016, .0004));
  });
  S.tick('seat');
  // --- aft deck and canopy seal land behind the seat
  S.use(MAT.tub).grid(30, 26, (u, v, o) => { const z = lerp(.42, 1.44, v), w = Math.max(.02, sillW(z) - .01), x = u * 2 - 1; o.x = x * w; o.z = z; o.y = sillY(z) - .045 - .05 * (1 - x * x) * (1 - v) + (Math.abs((v * 7) % 1 - .5) < .06 ? .004 : 0); }, { face: [0, 5, .8] });
  both(s => { S.use(MAT.struct).at([s * .27, -.10, .78], [-.27, -s * .1, 0], () => S.rbox(.15, .06, .34, .01)); S.use(MAT.cable).tube(curve([[s * .38, -.21, .46], [s * .37, -.17, .62], [s * .33, -.09, .85], [s * .22, -.03, 1.05]], 30), .008, 10); S.use(MAT.steel); for (const z of [-.13, .13]) S.at([s * .27, -.066 + z * .28, .78 + z], [-Math.PI / 2 - .27, 0, 0], () => S.lathe([[.006, 0], [.0055, .002], [.0022, .003], [0, .001]], 14, .0005)); });
}
// half width (0..1) of the canopy section at normalised height h: near-parabolic arch fitted to the measured table
export const canopyHalf = h => Math.pow(Math.max(0, 1 - Math.pow(clamp(h), 1.7)), .57);
