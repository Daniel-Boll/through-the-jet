// Course (owner: WP2). The closed lap, fitted to the video analysis (analysis/course.json, map.md). Exports and fields are the contract;
// the extra fields (sections, landmarks, grid, posts, marks, samples.speed) are described in shared/COURSE.md.
// Units m, world axes (+X east, +Y up, -Z north). s = distance along the line from the start line (3D), direction of travel = tan.
// right = horizontal unit vector to the right of travel; lat is positive that way. Sample i sits at s = i*DS.
// pos.y = floor[i]. floor, ceil are world heights. halfW = half width of the flyable corridor (hard limit). Tunnel: a circle of radius
// halfW whose axis is at height ceil - halfW, cut off below by the floor (the road deck).
import * as THREE from 'three';

export const KIND = { open: 0, forest: 1, lake: 2, canyon: 3, tunnel: 4 };
const DS = 4, KT = .514444, BASE = 500, LAKE = 132; // LAKE: height of the ice. BASE: added to the video heights, so the whole course lies above y = 100

// Where the video frames disagree with the estimates, the frames win: the valley road is straight from 31.4 s to gate 6, and the first
// 400 m are a flat-topped saddle that hides the valley until the jet rolls over it.
// The observed lap: [video s (m), x, y, z, width (m), speed (kt), race clock (s)], s = 0 at video frame 1. From course.json.
const VIDEO = [
  [0, 0, 0, 0, 320, 758, 10.031], [395.3, -322.5, -32, -220.5, 300, 830, 11], [859.1, -666.3, -108, -522.5, 260, 920, 12.031], [1337.8, -1065.2, -208, -773.4, 220, 998, 13],
  [1759.8, -1441.7, -261.8, -957.1, 190, 1051, 13.8], [2190.3, -1827.5, -294.2, -1145.2, 170, 1093, 14.58], [2521, -2124.5, -305.8, -1290.1, 55, 1037, 15.18],
  [2892.5, -2483.3, -314.3, -1372, 55, 990, 15.9], [3301.2, -2872.9, -328.5, -1265.1, 55, 974, 16.7], [3666.5, -3133, -345.5, -1014.3, 55, 943, 17.45],
  [4130.9, -3399.2, -361.6, -634.4, 380, 1000, 18.38], [4727.6, -3685.7, -369.6, -114, 480, 1072, 19.5], [5354.5, -3803.3, -373, 499.2, 450, 1141, 20.6],
  [5885.5, -3796.9, -337.3, 1027.9, 320, 1143, 21.5], [6484.6, -3730.9, -217.5, 1610.8, 260, 1115, 22.531], [7085.2, -3609.4, -65.4, 2178.8, 210, 1061, 23.6],
  [7638.7, -3454.9, 94, 2685.6, 180, 882, 24.7], [8023, -3339.1, 196.5, 3036.7, 170, 725, 25.631], [8329, -3360.6, 186.9, 3333.9, 260, 668, 26.5],
  [8689, -3503.5, 121.2, 3656.9, 380, 745, 27.5], [9139.6, -3579.6, 46.8, 4093.8, 340, 844, 28.6], [9581.6, -3572.7, -18.5, 4530.3, 280, 842, 29.623],
  [9992.8, -3406.1, -70.3, 4894.5, 220, 811, 30.6], [10529.2, -2925.4, -121.4, 5088.1, 190, 865, 31.85], [11114.5, -2385, -165.3, 5280, 170, 956, 33.1],
  [11700.6, -1870, -200.4, 5495, 130, 884, 34.306], [11921.9, -1685, -211.7, 5585, 95, 861, 34.8], [12484, -1164, -236.8, 5815, 85, 852, 36.05],
  [12968, -687.2, -254.7, 5825, 80, 877, 37.15], [13447.5, -223.5, -268.9, 5931.8, 80, 929, 38.181], [14073.7, 401.1, -281.1, 5953.2, 85, 987, 39.45],
  [14614.5, 939, -285.2, 5898.5, 95, 1009, 40.5], [14976.8, 1296.6, -273, 5843.2, 120, 997, 41.2], [15458, 1732.2, -197.2, 5662.7, 240, 905, 42.2],
  [15901.5, 2083.8, -143.4, 5398.3, 220, 925, 43.148], [16422.5, 2295.4, -156.5, 4941.5, 360, 997, 44.2], [16956.2, 2295.4, -231.7, 4413.2, 400, 1081, 45.2],
  [17554, 2295.4, -295.1, 3818.8, 320, 1171, 46.231], [18152.1, 2295.4, -337, 3222.2, 340, 1222, 47.2],
];
const FINISH = [18568.4, 2295.4, -353.2, 2806.3, 300, 1215, 47.862];
// The unseen opening, our design, from the line to video frame 1: [x, y, z, width, kt]. Village straight, round the Tooth,
// a climbing left up the flank, a notch in the ridge at Gate 1, then the ridge top to the white saddle.
const OPENING = [
  [2295.4, -349, 2250, 300, 1150], [2330, -320, 1760, 320, 1070], [2300, -225, 1270, 280, 1011], [2120, -95, 820, 230, 969],
  [1780, 25, 480, 200, 937], [1420, 100, 310, 170, 890], [1000, 118, 200, 200, 845], [520, 60, 190, 260, 815], [250, 22, 135, 290, 790],
];
const GATE1 = 6; // OPENING row of Gate 1

// ---- smoothing fit: periodic quintic B-spline (C4: slope and curvature have no kinks), least squares on the points,
// with a penalty on the third difference and, where the video speed would need too high a turn rate, on the second difference.
const M = 250, TURN = 36 * Math.PI / 180, TUNNEL_TURN = 40 * Math.PI / 180, PITCH = 19 * Math.PI / 180;
const basis = (t, b) => {
  const t2 = t * t, t3 = t2 * t, t4 = t3 * t, t5 = t4 * t, u = 1 - t;
  b[0] = u * u * u * u * u / 120; b[1] = (5 * t5 - 20 * t4 + 20 * t3 + 20 * t2 - 50 * t + 26) / 120; b[2] = (-10 * t5 + 30 * t4 - 60 * t2 + 66) / 120;
  b[3] = (10 * t5 - 20 * t4 - 20 * t3 + 20 * t2 + 50 * t + 26) / 120; b[4] = (-5 * t5 + 5 * t4 + 10 * t3 + 10 * t2 + 5 * t + 1) / 120; b[5] = t5 / 120;
  return b;
};
const evalS = (c, u, b) => { const j = Math.floor(u); basis(u - j, b); let v = 0; for (let k = 0; k < 6; k++) v += b[k] * c[(j + k - 2 + M) % M]; return v; };
function cholesky(A, rhs) { // A symmetric positive definite (M*M, row major), solved in place for every right side
  for (let j = 0; j < M; j++) {
    let d = A[j * M + j]; for (let k = 0; k < j; k++) d -= A[j * M + k] ** 2; d = Math.sqrt(d); A[j * M + j] = d;
    for (let i = j + 1; i < M; i++) {
      if (A[i * M + j] === 0 && i - j > 8 && i < M - 8) continue; // the band (and the wrap-around corner) only
      let v = A[i * M + j]; for (let k = 0; k < j; k++) v -= A[i * M + k] * A[j * M + k]; A[i * M + j] = v / d;
    }
  }
  for (const x of rhs) {
    for (let i = 0; i < M; i++) { let v = x[i]; for (let k = 0; k < i; k++) v -= A[i * M + k] * x[k]; x[i] = v / A[i * M + i]; }
    for (let i = M - 1; i >= 0; i--) { let v = x[i]; for (let k = i + 1; k < M; k++) v -= A[k * M + i] * x[k]; x[i] = v / A[i * M + i]; }
  }
  return rhs;
}
function solve(data, P, keys, lambda, mu) {
  const A = new Float64Array(M * M), rhs = keys.map(() => new Float64Array(M)), b = [0, 0, 0, 0, 0, 0];
  const add = (idx, val, w) => { for (let p = 0; p < idx.length; p++) for (let q = 0; q < idx.length; q++) A[idx[p] * M + idx[q]] += w * val[p] * val[q]; };
  for (const pt of data) {
    const u = pt.d / P * M, j = Math.floor(u); basis(u - j, b);
    const idx = [0, 1, 2, 3, 4, 5].map(k => (j + k - 2 + M) % M); add(idx, b, pt.weight);
    keys.forEach((key, r) => { for (let k = 0; k < 6; k++) rhs[r][idx[k]] += pt.weight * b[k] * pt[key]; });
  }
  for (let j = 0; j < M; j++) {
    add([j, (j + 1) % M, (j + 2) % M, (j + 3) % M], [-1, 3, -3, 1], lambda);
    add([(j + M - 1) % M, j, (j + 1) % M], [1, -2, 1], mu[j] + 1e-4);
  }
  return cholesky(A, rhs);
}

function fit(data, dataY, P, speedAt, turnLimit) {
  const h = P / M, b = [0, 0, 0, 0, 0, 0];
  // plan view
  const mu = new Float64Array(M); let X, Z;
  for (let it = 0; it < 40; it++) {
    [X, Z] = solve(data, P, ['x', 'z'], 6, mu);
    let over = 0;
    for (let k = 0; k < M * 4; k++) {
      const u = k / 4, e = .25, at = c => [evalS(c, (u - e + M) % M, b), evalS(c, u, b), evalS(c, (u + e) % M, b)];
      const x = at(X), z = at(Z), x1 = (x[2] - x[0]) / (2 * e), z1 = (z[2] - z[0]) / (2 * e), x2 = (x[2] - 2 * x[1] + x[0]) / (e * e), z2 = (z[2] - 2 * z[1] + z[0]) / (e * e);
      const curv = Math.abs(x1 * z2 - z1 * x2) / Math.pow(x1 * x1 + z1 * z1, 1.5), rate = curv * speedAt(u * h);
      const lim = turnLimit(u * h);
      if (rate > lim) { over++; const j = Math.round(u); for (let q = -2; q <= 2; q++) { const i = (j + q + M) % M; mu[i] = Math.min(400, mu[i] + .12 * (rate / lim - 1) * 20 + .02); } }
    }
    if (!over) break;
  }
  // height
  const muY = new Float64Array(M); let Y;
  for (let it = 0; it < 30; it++) {
    [Y] = solve(dataY, P, ['y'], 4, muY);
    let over = 0;
    for (let j = 0; j < M; j++) {
      const a = evalS(Y, (j - .5 + M) % M, b), c = evalS(Y, j, b), d = evalS(Y, (j + .5) % M, b), k = h / 2;
      const rate = Math.abs(Math.atan((d - c) / k) - Math.atan((c - a) / k)) / k * speedAt(j * h);
      if (rate > PITCH) { over++; for (let q = -1; q <= 1; q++) muY[(j + q + M) % M] += .3; }
    }
    if (!over) break;
  }
  return { X, Y, Z };
}

const smooth = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
// keys [[s, value]] sorted by s, joined by smoothsteps, on the closed loop
function curve(keys, length) {
  const k = [...keys].sort((a, b) => a[0] - b[0]), n = k.length;
  return s => {
    let i = n - 1; for (let j = 0; j < n; j++) if (k[j][0] <= s) i = j; else break;
    const a = k[i], b = k[(i + 1) % n], span = ((b[0] - a[0]) % length + length) % length || length, t = (((s - a[0]) % length + length) % length) / span;
    return a[1] + (b[1] - a[1]) * smooth(t);
  };
}

export function createCourse(seed = 1) {
  void seed; // one designed course
  // ---- the data points along one parameter d, d = 0 at the start/finish line
  const data = [], add = (d, x, y, z, width, kt, weight = 1) => data.push({ d, x, y, z, width, kt, weight });
  add(0, FINISH[1], FINISH[2], FINISH[3], FINISH[4], FINISH[5], 3);
  let C = 0, prev = [FINISH[1], FINISH[2], FINISH[3]];
  const opening = OPENING.map(o => { C += Math.hypot(o[0] - prev[0], o[1] - prev[1], o[2] - prev[2]); prev = o; add(C, ...o); return C; });
  C += Math.hypot(prev[0], prev[1], prev[2]);
  const P = C + FINISH[0];
  for (const [d, x, y, z, width, kt] of VIDEO) add(C + d, x, y, z, width, kt, d >= 16422 ? 2 : d === 2521 || d === 3666.5 ? 4 : 1);
  add(C + 2380, -1998.9, -301.7, -1228.8, 100, 1062, 4); // still straight before the tunnel mouth: the turn belongs inside
  const video = d => (((C + d) % P) + P) % P; // video metres -> d
  const speedAt = curve(data.map(p => [p.d, p.kt * KT]), P);
  // heights get their own points over the lake, which is level
  const level = LAKE - BASE, dataY = data.map(p => ({ ...p }));
  for (const d of [4250, 4500, 4750, 5000, 5250]) { const p = { d: video(d), y: level, weight: 4 }; dataY.push(p); }
  for (const p of dataY) if (p.d >= video(4130) && p.d <= video(5355)) { p.y = level; p.weight = 4; }
    // the video turns hardest in the tunnel (84 degrees between the mouths), so it may be a little tighter there
  const t0 = video(2521), t1 = video(3666.5);
  const { X, Y, Z } = fit(data, dataY, P, speedAt, d => d > t0 && d < t1 ? TUNNEL_TURN : TURN);

  // ---- resample every DS metres of arc length
  const F = M * 48, b = [0, 0, 0, 0, 0, 0], fx = new Float64Array(F + 1), fy = new Float64Array(F + 1), fz = new Float64Array(F + 1), S = new Float64Array(F + 1);
  for (let i = 0; i <= F; i++) {
    const u = (i % F) / 48; fx[i] = evalS(X, u, b); fy[i] = evalS(Y, u, b); fz[i] = evalS(Z, u, b);
    if (i) S[i] = S[i - 1] + Math.hypot(fx[i] - fx[i - 1], fy[i] - fy[i - 1], fz[i] - fz[i - 1]);
  }
  const n = Math.round(S[F] / DS), length = n * DS, scale = length / S[F];
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (let i = 0; i < F; i++) { x0 = Math.min(x0, fx[i]); x1 = Math.max(x1, fx[i]); z0 = Math.min(z0, fz[i]); z1 = Math.max(z1, fz[i]); }
  const ox = -(x0 + x1) / 2, oz = -(z0 + z1) / 2; // centre in the square
  const sOf = d => { const u = (((d % P) + P) % P) / P * F, i = Math.floor(u); return (S[i] + (S[i + 1] - S[i]) * (u - i)) * scale; };
  const V = d => sOf(video(d));

  const samples = { pos: new Float32Array(n * 3), tan: new Float32Array(n * 3), right: new Float32Array(n * 3), halfW: new Float32Array(n), floor: new Float32Array(n), ceil: new Float32Array(n), kind: new Uint8Array(n), speed: new Float32Array(n) };
  const { pos, tan, right, halfW, floor, ceil, kind, speed } = samples;
  for (let i = 0, j = 0; i < n; i++) {
    const s = i * DS / scale; while (S[j + 1] < s) j++; const f = (s - S[j]) / (S[j + 1] - S[j]);
    pos[i * 3] = (fx[j] + (fx[j + 1] - fx[j]) * f + ox) * scale; pos[i * 3 + 1] = (fy[j] + (fy[j + 1] - fy[j]) * f) * scale + BASE; pos[i * 3 + 2] = (fz[j] + (fz[j + 1] - fz[j]) * f + oz) * scale;
    speed[i] = speedAt((j + f) / F * P);
  }
  for (let i = 0; i < n; i++) floor[i] = pos[i * 3 + 1];
  for (let i = 0; i < n; i++) {
    const a = ((i + n - 1) % n) * 3, c = ((i + 1) % n) * 3, tx = pos[c] - pos[a], ty = pos[c + 1] - pos[a + 1], tz = pos[c + 2] - pos[a + 2], l = Math.hypot(tx, ty, tz), hz = Math.hypot(tx, tz);
    tan[i * 3] = tx / l; tan[i * 3 + 1] = ty / l; tan[i * 3 + 2] = tz / l; right[i * 3] = -tz / hz; right[i * 3 + 1] = 0; right[i * 3 + 2] = tx / hz;
  }

  // ---- kinds. Bounds in video metres (map.md), or metres of the opening ('o')
  const o = d => sOf(d), tunnel0 = V(2521), tunnel1 = V(3666.5);
  const lake0 = V(4080), lake1 = V(5550);
  const kinds = [
    [KIND.forest, 0, o(1150)], [KIND.open, o(1150), V(900)], [KIND.forest, V(900), tunnel0], [KIND.tunnel, tunnel0, tunnel1],
    [KIND.forest, tunnel1, lake0], [KIND.lake, lake0, lake1], [KIND.open, lake1, V(9300)], [KIND.forest, V(9300), V(11840)],
    [KIND.canyon, V(11840), V(14980)], [KIND.open, V(14980), V(17300)], [KIND.forest, V(17300), length],
  ];
  const segments = kinds.map(([k, s0, s1]) => ({ kind: k, s0: Math.round(s0 / DS) * DS, s1: Math.round(s1 / DS) * DS }));
  segments[segments.length - 1].s1 = length;
  for (const g of segments) kind.fill(g.kind, g.s0 / DS, g.s1 / DS);
  const tun = segments.find(g => g.kind === KIND.tunnel), can = segments.find(g => g.kind === KIND.canyon);

  // ---- half widths: from the points, with funnels into the tunnel and the canyon
  const wKeys = [];
  for (const p of data) { const s = sOf(p.d); if (p.width > 60 && !(s > tun.s0 - 250 && s < tun.s1 + 420) && !(s > can.s0 - 60 && s < can.s1 + 120)) wKeys.push([s, p.width / 2]); }
  wKeys.push([tun.s0 - DS, 42], [tun.s0, 27.5], [tun.s1 - DS, 27.5], [tun.s1, 42], [tun.s1 + 140, 90], [tun.s1 + 420, 180],
    [can.s0 - DS, 49], [can.s0, 47.5], [V(12484), 43], [V(12968), 40], [V(13447.5), 40], [V(14073.7), 42.5], [V(14614.5), 47.5], [can.s1, 47.5], [can.s1 + 140, 70]);
  const width = curve(wKeys, length);
  const cKeys = [
    [0, 230], [o(1300), 260], [V(1700), 220], [tun.s0 - 420, 160], [tun.s0 - 40, 62], [tun.s0 - DS, 56], [tun.s0, 52], [tun.s1, 52], [tun.s1 + 60, 62], [tun.s1 + 500, 230],
    [V(5800), 260], [V(9300), 260], [V(9900), 220], [can.s0 - 350, 220], [can.s0, 160], [can.s1, 160], [can.s1 + 450, 260], [V(17300), 260], [V(17900), 230],
  ];
  const height = curve(cKeys, length);
  for (let i = 0; i < n; i++) { const s = i * DS; halfW[i] = width(s); ceil[i] = floor[i] + height(s); }

  const wrap = s => ((s % length) + length) % length;
  const delta = (a, c) => { let d = wrap(c - a); return d > length / 2 ? d - length : d; };
  const frame = () => ({ s: 0, pos: new THREE.Vector3(), tan: new THREE.Vector3(), right: new THREE.Vector3(), halfW: 0, floor: 0, ceil: 0, kind: 0 });
  function at(s, out) {
    s = wrap(s); const u = s / DS, i = Math.floor(u) % n, j = (i + 1) % n, f = u - Math.floor(u), a = i * 3, c = j * 3;
    out.s = s; out.pos.set(pos[a] + (pos[c] - pos[a]) * f, pos[a + 1] + (pos[c + 1] - pos[a + 1]) * f, pos[a + 2] + (pos[c + 2] - pos[a + 2]) * f);
    out.tan.set(tan[a] + (tan[c] - tan[a]) * f, tan[a + 1] + (tan[c + 1] - tan[a + 1]) * f, tan[a + 2] + (tan[c + 2] - tan[a + 2]) * f).normalize();
    out.right.set(right[a] + (right[c] - right[a]) * f, 0, right[a + 2] + (right[c + 2] - right[a + 2]) * f).normalize();
    out.halfW = halfW[i] + (halfW[j] - halfW[i]) * f; out.floor = floor[i] + (floor[j] - floor[i]) * f; out.ceil = ceil[i] + (ceil[j] - ceil[i]) * f; out.kind = kind[i];
    return out;
  }

  // ---- gates: gates[0] is the start/finish line, then 1..8 as numbered in the video
  const gate = (s, hw, hh, up, posts, i = Math.round(wrap(s) / DS) % n) => ({ s: Math.round(wrap(s) / DS) * DS, lat: 0, y: floor[i] + up, halfW: hw, halfH: hh, posts });
  const gates = [
    gate(0, 56, 33, 35, true), gate(sOf(opening[GATE1]), 56, 33, 36, true), gate(V(2190.3), 56, 32, 45, false), gate(V(4130.9), 56, 32, 37, false), gate(V(8023), 52, 33, 36, true),
    gate(V(9581.6), 56, 33, 35, true), gate(V(11700.6), 54, 32, 35, true), gate(V(13447.5), 38.5, 29, 33, false), gate(V(15901.5), 56, 33, 36, true),
  ];

  // ---- ice bridges (collide: |ds| <= depth/2, bottom..bottom+thickness above the floor, |lat| <= half)
  const arches = [V(12640), V(14230)].map(s => { const i = Math.round(s / DS); return { s: i * DS, bottom: 112, thickness: 22, depth: 22, half: halfW[i] + 8 }; });

  // ---- landmarks and solid things
  const f = frame(), landmarks = [], posts = [];
  // pos: base centre at the course floor height of that s; heading clockwise from north (course direction + turn); size [across, up, along]
  const mark = (type, s, lat, size, more = {}) => {
    at(s, f); const { turn = 0, y = 0, ...rest } = more, p = f.pos.clone().addScaledVector(f.right, lat); p.y += y;
    const m = { type, s: f.s, lat, pos: p, heading: Math.atan2(f.tan.x, -f.tan.z) + turn, size, ...rest }; landmarks.push(m); return m;
  };
  const hw = s => halfW[Math.round(wrap(s) / DS) % n];
  mark('portal', tun.s0, 0, [63, 63, 10], { name: 'Tunnel entry' });
  mark('portal', tun.s1, 0, [63, 63, 10], { name: 'Tunnel exit' });
  mark('spire', V(17340), 47, [62, 92, 62], { name: 'The Monolith', solid: true });
  mark('spire', o(720), -68, [76, 78, 76], { name: 'The Tooth', solid: true });
  // the notch at Gate 1: two rock needles just outside the corridor
  mark('needle', o(opening[GATE1] - 190), -(hw(o(opening[GATE1] - 190)) + 34), [56, 150, 56]);
  mark('needle', o(opening[GATE1] - 150), hw(o(opening[GATE1] - 150)) + 30, [46, 120, 46]);
  // boulders: [video s, side -1|1, fraction of the half width, size across, height]
  for (const [d, side, frac, w, h] of [[9800, 1, .78, 26, 17], [9990, -1, .82, 20, 13], [10330, 1, .72, 30, 22], [10800, 1, .8, 22, 15], [11150, -1, .85, 18, 12],
    [9150, 1, .8, 24, 14], [8800, -1, .86, 32, 18], [15150, 1, .82, 22, 13], [16650, -1, .8, 26, 16], [17150, 1, .84, 20, 14],
    [17850, -1, .3, 56, 44], [17975, 1, .34, 50, 40], [18000, -1, .36, 60, 48]]) mark('boulder', V(d), side * hw(V(d)) * frac, [w, h, w], { solid: true });
  // the climb of the opening: rocks to thread and a tall needle outside the long left, to aim the turn at
  for (const [c, side, frac, w, h] of [[1150, 1, .78, 26, 18], [1500, -1, .8, 22, 15], [2250, 1, .8, 30, 22]]) mark('boulder', o(c), side * hw(o(c)) * frac, [w, h, w], { solid: true });
  mark('needle', o(1900), hw(o(1900)) + 45, [70, 190, 70]);
  for (const [d, lat, w, h] of [[9900, 240, 36, 26], [10250, -230, 30, 20], [10900, 190, 40, 30], [8600, 300, 34, 22], [17500, 270, 28, 18]]) mark('boulder', V(d), lat, [w, h, w]);
  // summit climb: rock wall on the right, the pinnacle with the station, the cable car to it
  mark('cliff', V(6500), hw(V(6500)) + 12, [110, 300, V(7900) - V(6500)], { s0: V(6500), s1: V(7900), side: 1, offset: 12 }); // inner face at halfW(s) + offset
  const pin = mark('pinnacle', V(7940), hw(V(7940)) + 85, [90, 130, 90]);
  const station = mark('station', V(7940), pin.lat, [56, 34, 56], { y: 130, name: 'Summit station' });
  mark('cablecar', V(6000), hw(V(6000)) + 110, [8, 8, 0], { y: 45, to: station.pos.clone().setY(station.pos.y + 14), towers: 3, name: 'Cable car' });
  mark('radome', V(9050), -(hw(V(9050)) + 150), [34, 80, 34]);
  // canyon mouth and ice bridges
  mark('canyonmouth', can.s0, 0, [95, 220, 40]);
  for (const a of arches) mark('icebridge', a.s, 0, [a.half * 2, a.thickness, a.depth], { y: a.bottom });
  // plateau and village
  mark('viaduct', V(16900), 620, [420, 62, 14], { turn: .35, arches: 9 });
  mark('railportal', V(16550), 430, [24, 16, 12], { turn: -.2 });
  mark('snowfence', V(16500), hw(V(16500)) + 45, [2, 5, 620], { s0: V(16500), s1: V(17150) });
  mark('village', V(18150), -(hw(V(18150)) + 110), [180, 30, 560], { name: 'Village' });
  for (let k = 0; k < 18; k++) { // chalets on the left of the finish straight
    const s = V(17750) + k * 52 + (k % 3) * 14, row = k % 3;
    mark('chalet', s, -(hw(s) + 34 + row * 46 + (k * 7) % 19), k % 7 === 3 ? [18, 15, 46] : [13, 10, 19], { turn: ((k * 5) % 7 - 3) * .11 });
  }
  mark('road', tun.s0 - 40, 0, [14, 0, tun.s0 - V(1100)], { name: 'Valley road', path: [[V(1100), -85], [V(1500), -40], [V(1900), 0], [tun.s0, 0]] });
  mark('road', V(18200), hw(V(18200)) + 40, [10, 0, 900], { path: [[V(17500), 230], [V(17900), 195], [V(18300), 210], [length - 4, 190]] });
  // standalone red T-posts (no gate): two on the left snowbank before Gate 5, a pair in the canyon mouth
  for (const [s, lat] of [[V(9200), -hw(V(9200)) * .55], [V(9390), -hw(V(9390)) * .45], [can.s0 + 70, -(hw(can.s0 + 70) - 6)], [can.s0 + 70, hw(can.s0 + 70) - 6]]) {
    const m = mark('tpost', s, lat, [12, 34, 4], { solid: true }); posts.push(m);
  }

  // ---- names of the stretches
  const names = [
    ['Village Start', 0], ['Tooth Climb', o(650)], ['Needle Ridge', o(opening[GATE1] - 450)], ['White Saddle', o(opening[GATE1] + 250)], ['Valley Road', V(900)], ['Road Tunnel', tun.s0],
    ['Blue Lake', tun.s1], ['Station Climb', lake1], ['Summit Crest', V(7800)], ['Snow Bowl', V(8500)], ['Pine Sweeper', V(9581.6)], ['Ice Canyon', can.s0],
    ['Sun Ramp', can.s1], ['Monolith Plateau', V(16150)], ['Village Run', V(17750)],
  ];
  const sections = names.map(([name, s0], i) => ({ name, s0: Math.round(s0 / DS) * DS, s1: i + 1 < names.length ? Math.round(names[i + 1][1] / DS) * DS : length }));

  for (const q of sections) { // tightest plan radius of each stretch, m
    let k = 0;
    for (let i = q.s0 / DS; i < q.s1 / DS; i++) {
      const a = ((i + n - 10) % n) * 3, m = i * 3, d = ((i + 10) % n) * 3, h1 = Math.atan2(pos[m] - pos[a], pos[a + 2] - pos[m + 2]), h2 = Math.atan2(pos[d] - pos[m], pos[m + 2] - pos[d + 2]);
      k = Math.max(k, Math.abs(Math.atan2(Math.sin(h2 - h1), Math.cos(h2 - h1))) / 40);
    }
    q.minR = Math.round(1 / Math.max(k, 1e-5));
  }

  // ---- grid for 8 jets before the line, two staggered columns, nearest slot first
  const grid = Array.from({ length: 8 }, (_, k) => { const s = length - 48 - k * 30, lat = (k % 2 ? 1 : -1) * 17; at(s, f); return { s, lat, up: 24, pos: f.pos.clone().addScaledVector(f.right, lat).setY(f.floor + 24), heading: Math.atan2(f.tan.x, -f.tan.z) }; });
  // where the video's race clock sits on this course: [{ t, s }] (the opening part is designed, so it starts at 10.031 s)
  const marks = [...VIDEO.map(v => ({ t: v[6], s: V(v[0]) })), { t: FINISH[6], s: length }];

  return { length, DS, n, samples, segments, gates, arches, sections, landmarks, posts, grid, marks, at, frame, wrap, delta };
}
