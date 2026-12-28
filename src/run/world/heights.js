// Height field CPU bake (owner: WP3).
// bakeHeights(course, progress(0..1)) -> Promise<{ SIZE: 12288, N: 4096, data: Float32Array(N*N),
//   heightAt(x,z), normalAt(x,z,out), groundAt(x,z), holeTexture, ...internal }>
// Sculpted around ANY course createCourse() returns — including courses with 570+ m elevation swings!
// - Multigrid harmonic base elevation surface smoothly follows huge climbs & drops (e.g. lake -> +570 m summit -> bowl)
// - High ridges/summits open dramatic downward glacial-valley overlooks on one flank & towering stratified cliffs on the other
// - Asymmetric serrated Dolomites/Alps spire ridgelines (tilted faceted crags, stepped buttresses, notched arêtes)
// - Craggy tunnel massif with controlled portal brow + clean circular portal hole mask
// - Canyon rim cliffs with smooth approach/exit mountain funnels
// - Flat frozen lake basin with sweeping snowy foothills
// - Organic dendritic erosion couloirs, concave snow aprons, and slope-verified snow-capped boulders & outcrops
import * as THREE from 'three';

const SIZE = 12288;
const N = 4096;
const CELL = SIZE / N; // 3.0 m
const HALF = SIZE * 0.5; // 6144 m
const CN = 512; // coarse course-distance + macro massif grid (24 m)
const MN = 1024; // meso alpine sculpt grid (12 m)

// ---- Fast deterministic noise tables (precomputed once at module load) ----
const PERM = new Uint8Array(512);
const GX = new Float32Array(256);
const GZ = new Float32Array(256);
const FINE_TILE = new Float32Array(256 * 256);
const RIDGE_TILE = new Float32Array(512 * 512);
const GULLY_TILE2 = new Float32Array(512 * 512);
(() => {
  let s = 133791;
  const p = new Uint8Array(256);
  for (let i = 0; i < 256; i++) p[i] = i;
  for (let i = 255; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0;
    const j = s % (i + 1), t = p[i]; p[i] = p[j]; p[j] = t;
  }
  for (let i = 0; i < 512; i++) PERM[i] = p[i & 255];
  for (let i = 0; i < 256; i++) {
    const a = (i / 256) * Math.PI * 2;
    GX[i] = Math.cos(a); GZ[i] = Math.sin(a);
  }
  const pn = (x, z, per) => {
    const xi = Math.floor(x), zi = Math.floor(z), fx = x - xi, fz = z - zi;
    const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
    const x0 = ((xi % per) + per) % per, x1 = (x0 + 1) % per;
    const z0 = ((zi % per) + per) % per, z1 = (z0 + 1) % per;
    const n00 = PERM[(PERM[x0 & 255] + z0) & 255];
    const n10 = PERM[(PERM[x1 & 255] + z0) & 255];
    const n01 = PERM[(PERM[x0 & 255] + z1) & 255];
    const n11 = PERM[(PERM[x1 & 255] + z1) & 255];
    return ((n00 + (n10 - n00) * u) + ((n01 + (n11 - n01) * u) - (n00 + (n10 - n00) * u)) * v) * (2 / 255) - 1;
  };
  for (let j = 0; j < 256; j++) {
    for (let i = 0; i < 256; i++) {
      const a = pn(i * (16 / 256), j * (16 / 256), 16);
      const b = pn(i * (48 / 256) + 3.1, j * (48 / 256) - 1.7, 48);
      FINE_TILE[(j << 8) | i] = a * 0.72 + b * 0.28;
    }
  }
  // 512x512 seamless sharp ridged-spur & V-gully tiles (~5 cycles per tile: span 1000m->200m, 400m->80m, 150m->30m)
  for (let j = 0; j < 512; j++) {
    const v0 = j / 512;
    const row = j << 9;
    for (let i = 0; i < 512; i++) {
      const u0 = i / 512;
      const wX = pn(u0 * 3.0 + 1.4, v0 * 3.0 - 0.9, 3) * 0.55;
      const wZ = pn(u0 * 3.0 - 2.2, v0 * 3.0 + 3.1, 3) * 0.55;
      const r1 = 1.0 - Math.abs(pn(u0 * 5.0 + wX, v0 * 5.0 + wZ, 5));
      const r2 = 1.0 - Math.abs(pn(u0 * 10.0 + wX * 1.4 + 2.7, v0 * 10.0 + wZ * 1.4 - 1.9, 10));
      // Signed sharp spur (+) / incised gully (-) centered near 0
      RIDGE_TILE[row | i] = (Math.pow(r1, 1.45) * 0.68 + Math.pow(r2, 1.35) * 0.32) - 0.54;

      const g1 = 1.0 - Math.abs(pn(u0 * 5.0 - wZ * 1.1 + 4.1, v0 * 5.0 + wX * 1.1 - 3.3, 5));
      const g2 = 1.0 - Math.abs(pn(u0 * 11.0 + wX * 1.3 - 1.2, v0 * 11.0 - wZ * 1.3 + 5.7, 11));
      GULLY_TILE2[row | i] = Math.pow(g1, 2.6) * 0.65 + Math.pow(g2, 2.3) * 0.35;
    }
  }
})();

function sampleTile512(tile, x, z, invSpan) {
  let u = (x * invSpan) * 512.0;
  let v = (z * invSpan) * 512.0;
  const xi = Math.floor(u), zi = Math.floor(v);
  const fx = u - xi, fz = v - zi;
  const x0 = xi & 511, x1 = (xi + 1) & 511;
  const z0 = (zi & 511) << 9, z1 = ((zi + 1) & 511) << 9;
  const a = tile[z0 | x0] * (1 - fx) + tile[z0 | x1] * fx;
  const b = tile[z1 | x0] * (1 - fx) + tile[z1 | x1] * fx;
  return a + (b - a) * fz;
}

function gnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const X = xi & 255, Z = zi & 255;
  const a = PERM[X] + Z, b = PERM[X + 1] + Z;
  const g00 = PERM[a], g10 = PERM[b], g01 = PERM[a + 1], g11 = PERM[b + 1];
  const n00 = GX[g00] * fx + GZ[g00] * fz;
  const n10 = GX[g10] * (fx - 1) + GZ[g10] * fz;
  const n01 = GX[g01] * fx + GZ[g01] * (fz - 1);
  const n11 = GX[g11] * (fx - 1) + GZ[g11] * (fz - 1);
  return (n00 + (n10 - n00) * u) + ((n01 + (n11 - n01) * u) - (n00 + (n10 - n00) * u)) * v;
}

function vnoiseFast(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const fx = x - xi, fz = z - zi;
  const u = fx * fx * (3 - 2 * fx), v = fz * fz * (3 - 2 * fz);
  const X = xi & 255, Z = zi & 255;
  const a = PERM[X] + Z, b = PERM[X + 1] + Z;
  const n00 = PERM[a], n10 = PERM[b], n01 = PERM[a + 1], n11 = PERM[b + 1];
  return ((n00 + (n10 - n00) * u) + ((n01 + (n11 - n01) * u) - (n00 + (n10 - n00) * u)) * v) * (2 / 255) - 1;
}

function fbm3(x, z) {
  let v = 0, a = 0.55;
  for (let i = 0; i < 3; i++) {
    v += a * gnoise(x, z);
    const nx = x * 1.62 - z * 1.18, nz = x * 1.18 + z * 1.62;
    x = nx + 13.7; z = nz - 9.2; a *= 0.5;
  }
  return v;
}

function ridged4(x, z) {
  let sum = 0, amp = 0.55, w = 1.0;
  for (let i = 0; i < 4; i++) {
    let n = 1.0 - Math.abs(gnoise(x, z)) * 1.38;
    if (n < 0) n = 0;
    n = n * n * w;
    w = n * 1.7; if (w > 1) w = 1; else if (w < 0.15) w = 0.15;
    sum += n * amp;
    const nx = x * 1.72 - z * 1.06, nz = x * 1.06 + z * 1.72;
    x = nx + 31.4; z = nz + 17.8; amp *= 0.48;
  }
  return sum;
}

const sm = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const smax = (a, b, k) => {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.max(a, b) + h * h * k * 0.25;
};

const yieldFrame = () => new Promise(r => setTimeout(r, 0));

// ---- Multigrid Harmonic Relaxation for refFloor (handles ±600 m climbs with ZERO Voronoi seams in ~6 ms!) ----
function relaxHarmonic(refFloor, pinned, N0) {
  // Build pyramid down to 32x32
  const vals = [refFloor];
  const pins = [pinned];
  const sizes = [N0];
  let curN = N0;
  while (curN > 32) {
    const nextN = curN >> 1;
    const pv = vals[vals.length - 1], pp = pins[pins.length - 1];
    const nv = new Float32Array(nextN * nextN), np = new Uint8Array(nextN * nextN);
    for (let j = 0; j < nextN; j++) {
      for (let i = 0; i < nextN; i++) {
        const k0 = (j * 2) * curN + (i * 2);
        const ks = [k0, k0 + 1, k0 + curN, k0 + curN + 1];
        let pSum = 0, pCnt = 0, aSum = 0;
        for (let t = 0; t < 4; t++) {
          const idx = ks[t];
          aSum += pv[idx];
          if (pp[idx]) { pSum += pv[idx]; pCnt++; }
        }
        const nk = j * nextN + i;
        if (pCnt > 0) { nv[nk] = pSum / pCnt; np[nk] = 1; }
        else { nv[nk] = aSum * 0.25; np[nk] = 0; }
      }
    }
    vals.push(nv); pins.push(np); sizes.push(nextN);
    curN = nextN;
  }

  // Solve coarsely at 32x32 (propagates smoothly across the entire 12.288 km world!)
  const solveLevel = (v, p, M, iters) => {
    const tmp = new Float32Array(M * M);
    for (let it = 0; it < iters; it++) {
      for (let j = 0; j < M; j++) {
        const row = j * M;
        for (let i = 0; i < M; i++) {
          const k = row + i;
          if (p[k]) { tmp[k] = v[k]; continue; }
          const l = i > 0 ? k - 1 : k, r = i < M - 1 ? k + 1 : k;
          const u = j > 0 ? k - M : k, d = j < M - 1 ? k + M : k;
          tmp[k] = (v[l] + v[r] + v[u] + v[d]) * 0.25;
        }
      }
      v.set(tmp);
    }
  };

  solveLevel(vals[vals.length - 1], pins[pins.length - 1], sizes[sizes.length - 1], 48);

  // Prolongate back up to 512x512, keeping pinned corridor values exact and smoothing outside!
  for (let lv = vals.length - 2; lv >= 0; lv--) {
    const M = sizes[lv], cM = sizes[lv + 1];
    const fineV = vals[lv], fineP = pins[lv], coarseV = vals[lv + 1];
    for (let j = 0; j < M; j++) {
      const fz = Math.max(0, Math.min(cM - 1.001, (j + 0.5) * 0.5 - 0.5));
      const j0 = fz | 0, gz = fz - j0, r0 = j0 * cM, r1 = r0 + cM, row = j * M;
      for (let i = 0; i < M; i++) {
        const k = row + i;
        if (fineP[k]) continue;
        const fx = Math.max(0, Math.min(cM - 1.001, (i + 0.5) * 0.5 - 0.5));
        const i0 = fx | 0, gx = fx - i0;
        const a = coarseV[r0 + i0] * (1 - gx) + coarseV[r0 + i0 + 1] * gx;
        const b = coarseV[r1 + i0] * (1 - gx) + coarseV[r1 + i0 + 1] * gx;
        fineV[k] = a * (1 - gz) + b * gz;
      }
    }
    solveLevel(fineV, fineP, M, lv === 0 ? 8 : 12);
  }
}

// ---- Exact 512x512 nearest-course-sample distance transform ----
function buildCourseField(course) {
  const { pos, right, halfW, floor, ceil, kind } = course.samples;
  const n = course.n;
  const cCell = SIZE / CN; // 24 m
  const idx = new Int32Array(CN * CN);
  idx.fill(-1);
  const d2 = new Float32Array(CN * CN);
  d2.fill(1e20);

  let minFloor = Infinity, maxFloor = -Infinity;
  for (let s = 0; s < n; s++) {
    const fl = floor[s];
    if (fl < minFloor) minFloor = fl;
    if (fl > maxFloor) maxFloor = fl;
    const sx = pos[s * 3], sz = pos[s * 3 + 2];
    const gx = Math.floor((sx + HALF) / cCell);
    const gz = Math.floor((sz + HALF) / cCell);
    for (let dz = -1; dz <= 1; dz++) {
      const j = gz + dz; if (j < 0 || j >= CN) continue;
      const wz = -HALF + (j + 0.5) * cCell;
      for (let dx = -1; dx <= 1; dx++) {
        const i = gx + dx; if (i < 0 || i >= CN) continue;
        const wx = -HALF + (i + 0.5) * cCell;
        const dist2 = (wx - sx) * (wx - sx) + (wz - sz) * (wz - sz);
        const k = j * CN + i;
        if (dist2 < d2[k]) { d2[k] = dist2; idx[k] = s; }
      }
    }
  }

  const check = (k, wx, wz, ni) => {
    if (ni < 0) return;
    const dx = wx - pos[ni * 3], dz = wz - pos[ni * 3 + 2];
    const nd = dx * dx + dz * dz;
    if (nd < d2[k]) { d2[k] = nd; idx[k] = ni; }
  };
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < CN; j++) {
      const wz = -HALF + (j + 0.5) * cCell, row = j * CN;
      for (let i = 0; i < CN; i++) {
        const k = row + i, wx = -HALF + (i + 0.5) * cCell;
        if (i > 0) check(k, wx, wz, idx[k - 1]);
        if (j > 0) {
          check(k, wx, wz, idx[k - CN]);
          if (i > 0) check(k, wx, wz, idx[k - CN - 1]);
          if (i < CN - 1) check(k, wx, wz, idx[k - CN + 1]);
        }
      }
    }
    for (let j = CN - 1; j >= 0; j--) {
      const wz = -HALF + (j + 0.5) * cCell, row = j * CN;
      for (let i = CN - 1; i >= 0; i--) {
        const k = row + i, wx = -HALF + (i + 0.5) * cCell;
        if (i < CN - 1) check(k, wx, wz, idx[k + 1]);
        if (j < CN - 1) {
          check(k, wx, wz, idx[k + CN]);
          if (i < CN - 1) check(k, wx, wz, idx[k + CN + 1]);
          if (i > 0) check(k, wx, wz, idx[k + CN - 1]);
        }
      }
    }
  }

  const dist = new Float32Array(CN * CN);
  const clear = new Float32Array(CN * CN);
  const signedSide = new Float32Array(CN * CN);
  const refFloor = new Float32Array(CN * CN);
  const pinned = new Uint8Array(CN * CN);
  for (let j = 0; j < CN; j++) {
    const wz = -HALF + (j + 0.5) * cCell, row = j * CN;
    for (let i = 0; i < CN; i++) {
      const k = row + i, wx = -HALF + (i + 0.5) * cCell;
      const s = idx[k];
      const d = Math.sqrt(d2[k]);
      dist[k] = d;
      const hw = halfW[s];
      clear[k] = d - hw;
      const lat = (wx - pos[s * 3]) * right[s * 3] + (wz - pos[s * 3 + 2]) * right[s * 3 + 2];
      signedSide[k] = lat >= 0 ? 1 : -1;
      refFloor[k] = floor[s];
      if (d <= hw + 54) pinned[k] = 1;
    }
  }

  // Multigrid harmonic smooth of refFloor outside the corridor (handles 570+ m climbs cleanly with ZERO Voronoi seams!)
  relaxHarmonic(refFloor, pinned, CN);

  return { N: CN, cell: cCell, idx, dist, clear, signedSide, refFloor, halfW, floor, ceil, kind, minFloor, maxFloor };
}

function sampleCoarse(arr, x, z) {
  let u = (x + HALF) * (CN / SIZE) - 0.5, v = (z + HALF) * (CN / SIZE) - 0.5;
  if (u < 0) u = 0; else if (u > CN - 1.001) u = CN - 1.001;
  if (v < 0) v = 0; else if (v > CN - 1.001) v = CN - 1.001;
  const i = u | 0, j = v | 0, f = u - i, g = v - j, k = j * CN + i;
  return (arr[k] * (1 - f) + arr[k + 1] * f) * (1 - g) + (arr[k + CN] * (1 - f) + arr[k + CN + 1] * f) * g;
}

function refineCourse(course, seedIdx, x, z, out) {
  const { pos, tan, right, halfW, floor, ceil, kind } = course.samples;
  const n = course.n, DS = course.DS;
  let i = seedIdx;
  let a = i * 3, dx = x - pos[a], dz = z - pos[a + 2], bestD2 = dx * dx + dz * dz;
  for (let step = 0; step < 16; step++) {
    const j = i + 1 < n ? i + 1 : 0, b = j * 3;
    const ex = x - pos[b], ez = z - pos[b + 2], d = ex * ex + ez * ez;
    if (d < bestD2) { bestD2 = d; i = j; } else break;
  }
  for (let step = 0; step < 16; step++) {
    const j = i > 0 ? i - 1 : n - 1, b = j * 3;
    const ex = x - pos[b], ez = z - pos[b + 2], d = ex * ex + ez * ez;
    if (d < bestD2) { bestD2 = d; i = j; } else break;
  }
  a = i * 3;
  dx = x - pos[a]; dz = z - pos[a + 2];
  const tx = tan[a], tz = tan[a + 2];
  const th = Math.sqrt(tx * tx + tz * tz) || 1;
  const along = (dx * tx + dz * tz) / th;
  let frac = along / DS;
  if (frac > 0.5) frac = 0.5; else if (frac < -0.5) frac = -0.5;
  const j = frac >= 0 ? (i + 1 < n ? i + 1 : 0) : (i > 0 ? i - 1 : n - 1);
  const t = frac >= 0 ? frac : -frac;
  const b = j * 3;
  const px = pos[a] + (pos[b] - pos[a]) * t;
  const pz = pos[a + 2] + (pos[b + 2] - pos[a + 2]) * t;
  const rx = right[a] + (right[b] - right[a]) * t;
  const rz = right[a + 2] + (right[b + 2] - right[a + 2]) * t;
  const rl = Math.sqrt(rx * rx + rz * rz) || 1;
  const ux = x - px, uz = z - pz;
  const lat = (ux * rx + uz * rz) / rl;
  let s = i * DS + along;
  if (s < 0) s += course.length; else if (s >= course.length) s -= course.length;

  out.s = s;
  out.lat = lat;
  out.absLat = lat < 0 ? -lat : lat;
  out.floor = floor[i] + (floor[j] - floor[i]) * t;
  out.ceil = ceil[i] + (ceil[j] - ceil[i]) * t;
  out.halfW = halfW[i] + (halfW[j] - halfW[i]) * t;
  out.kind = kind[i];
  out.i = i;
  return out;
}

// ---- Plan serrated Dolomites/Alps spire massifs adapted to elevation, turns, and segment kinds ----
function planSpiresAndOutcrops(course, cf) {
  let seed = 42071;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const f = course.frame();
  const nearRidges = [];
  const farMassifs = [];
  const outcrops = [];
  const elevSpan = Math.max(0, cf.maxFloor - cf.minFloor);

  const minClearance = (x, z) => {
    if (Math.abs(x) > HALF - 50 || Math.abs(z) > HALF - 50) return -1e6;
    return sampleCoarse(cf.clear, x, z);
  };

  // 1. Course-framing serrated sawtooth spire rows (respects sunward shade ridges vs open valley overlooks!)
  const sunAz = 80 * Math.PI / 180;
  const sunX = Math.sin(sunAz), sunZ = -Math.cos(sunAz);
  for (let s = 140; s < course.length - 140; s += 290) {
    course.at(s, f);
    const isForest = f.kind === 1, isLake = f.kind === 2, isCanyon = f.kind === 3, isTunnel = f.kind === 4;
    const relAlt = elevSpan > 90 ? (f.floor - cf.minFloor) / elevSpan : 0; // 0 = valley/lake, 1 = high summit crest
    const sideWave = Math.sin(s * 0.00145 + 0.6);
    const sunR = f.right.x * sunX + f.right.z * sunZ; // >0 sun on right, <0 sun on left
    const isClimbing = f.tan.y > 0.025;

    for (const side of [-1, 1]) {
      // Check if we're on the open wooded right plain approaching a tunnel (Valley Road right side -> push ridges way back!)
      let dTunAhead = 1e9, dCanAhead = 1e9;
      for (let si = 0; si < course.segments.length; si++) {
        const seg = course.segments[si];
        if (seg.kind === 4) { const da = course.delta(s, seg.s0); if (da > 0 && da < dTunAhead) dTunAhead = da; }
        else if (seg.kind === 3) { const da = course.delta(s, seg.s0); if (da > 0 && da < dCanAhead) dCanAhead = da; }
      }
      const isValleyRightPlain = side > 0 && dTunAhead > 180 && dTunAhead < 2400 && !(dTunAhead > 1120 && dTunAhead < 1480);
      const isCanyonApproach = dCanAhead > 220 && dCanAhead < 1350;

      // Sunward left mountain wall along West-leg lakes, climbs & forest sweepers casts crisp alpine blue shade!
      const isSunLeftWall = side < 0 && sunR < -0.45 && (isLake || isForest || isClimbing);
      // Only open a high-ridge downward overlook on non-sunward / post-crest flanks (never tear down the climb's sunward wall!)
      const isHighRidge = relAlt > 0.52 && f.kind === 0 && !isSunLeftWall;
      const dominant = isSunLeftWall ? true : isHighRidge ? (side > 0) : (side * sideWave > -0.15);
      const keepProb = isValleyRightPlain ? 0.52 : isCanyon ? 0.90 : isSunLeftWall ? 0.92 : isTunnel ? 0.72 : isHighRidge ? (dominant ? 0.88 : 0.22) : (dominant ? 0.78 : 0.44);
      if (rnd() > keepProb) continue;

      let baseOff;
      if (isValleyRightPlain) baseOff = 620 + rnd() * 340; // far jagged mountains behind the wide wooded valley plain!
      else if (isCanyonApproach) baseOff = 360 + rnd() * 240; // keep 60-150 m wooded bench clear before V-notch peaks!
      else if (isCanyon) baseOff = 200 + rnd() * 230;
      else if (isTunnel) baseOff = 250 + rnd() * 320;
      else if (isLake) baseOff = isSunLeftWall ? (175 + rnd() * 195) : dominant ? (360 + rnd() * 320) : (520 + rnd() * 420);
      else if (isForest) baseOff = isSunLeftWall ? (240 + rnd() * 240) : dominant ? (370 + rnd() * 290) : (560 + rnd() * 420);
      else if (isSunLeftWall) baseOff = 290 + rnd() * 250; // tall alpine ridge flanking the climb's left side!
      else if (isHighRidge && dominant) baseOff = 185 + rnd() * 190;
      else baseOff = dominant ? (220 + rnd() * 280) : (480 + rnd() * 400);

      const lat = side * (f.halfW + baseOff);
      const cx = f.pos.x + f.right.x * lat;
      const cz = f.pos.z + f.right.z * lat;
      const cl = minClearance(cx, cz);
      const radius = 310 + rnd() * 210;
      const lakePad = isValleyRightPlain ? 320 : isCanyonApproach ? 175 : isLake ? (isSunLeftWall ? 42 : 190) : isForest ? (isSunLeftWall ? 75 : 155) : 65;
      if (cl < radius * 0.60 + lakePad) continue;

      const mainH = (240 + rnd() * 255 + (dominant ? 105 : 40)) * (isCanyon ? 1.12 : isSunLeftWall ? 1.15 : isHighRidge ? 0.90 : 1.0);
      const ridgeAng = Math.atan2(f.tan.z, f.tan.x) + (rnd() - 0.5) * 0.85;
      const rx = Math.cos(ridgeAng), rz = Math.sin(ridgeAng);
      const teeth = 3 + ((rnd() * 3) | 0);
      for (let t = 0; t < teeth; t++) {
        const u = (t - (teeth - 1) * 0.5);
        const step = (0.32 + rnd() * 0.22) * radius;
        const tx = cx + rx * u * step + (rnd() - 0.5) * 75;
        const tz = cz + rz * u * step + (rnd() - 0.5) * 75;
        const tr = radius * (0.62 + (1 - Math.abs(u) * 0.18) * 0.36) * (0.85 + rnd() * 0.30);
        const tcl = minClearance(tx, tz);
        if (tcl < tr * 0.52 + lakePad) continue;
        const isMainTooth = t === (teeth >> 1) || (t === 0 && rnd() < 0.35);
        const th = Math.min(tr * (0.94 + rnd() * 0.30), mainH * (isMainTooth ? (0.92 + rnd() * 0.14) : (0.58 + rnd() * 0.38)));
        nearRidges.push({
          x: tx, z: tz, h: th, r: tr,
          phase: rnd() * 6.283,
          ax: rx, az: rz,
          stretch: 1.50 + rnd() * 0.95,
          tilt: (rnd() - 0.5) * 0.65,
        });
      }
    }
  }

  // 2. Massive majestic outer & interior alpine massifs (stamped fast on 512x512!)
  for (let i = 0; i < 220; i++) {
    const x = (rnd() - 0.5) * (SIZE - 700);
    const z = (rnd() - 0.5) * (SIZE - 700);
    const r = 420 + rnd() * 540;
    const cl = minClearance(x, z);
    if (cl < r * 0.64 + 240) continue;
    const h = Math.min(r * 1.08, 390 + rnd() * 540 * Math.min(1.24, cl / 1050));
    const ang = rnd() * Math.PI;
    farMassifs.push({
      x, z, h, r,
      phase: rnd() * 6.283,
      ax: Math.cos(ang), az: Math.sin(ang),
      stretch: 1.45 + rnd() * 0.95,
      tilt: (rnd() - 0.5) * 0.68,
    });
  }

  // 3. Dramatic punctuated near-line rock outcrops / monolith spires (skip Valley Road right wooded plain & Canyon approach wooded benches!)
  for (let s = 120; s < course.length - 120; s += 200) {
    course.at(s, f);
    if (f.kind > 1) continue;
    if (rnd() > 0.72) continue;
    const side = rnd() < 0.5 ? -1 : 1;
    let skipWooded = false;
    for (let si = 0; si < course.segments.length; si++) {
      const seg = course.segments[si];
      if (seg.kind === 4 && side > 0) {
        const da = course.delta(s, seg.s0);
        if (da > 120 && da < 2450 && !(da > 1120 && da < 1480)) skipWooded = true;
      } else if (seg.kind === 3) {
        const da = course.delta(s, seg.s0);
        if (da > 160 && da < 1450) skipWooded = true;
      }
    }
    if (skipWooded) continue;
    const r = 28 + rnd() * 38;
    const off = f.halfW + 28 + r * 0.8 + rnd() * 190;
    const ox = f.pos.x + f.right.x * side * off;
    const oz = f.pos.z + f.right.z * side * off;
    if (minClearance(ox, oz) < r + 26) continue;
    const ci = Math.max(0, Math.min(CN - 1, Math.floor((ox + HALF) / cf.cell)));
    const cj = Math.max(0, Math.min(CN - 1, Math.floor((oz + HALF) / cf.cell)));
    if (cf.kind[cf.idx[cj * CN + ci]] > 1) continue;
    const ang = rnd() * Math.PI;
    outcrops.push({
      x: ox, z: oz,
      h: 22 + rnd() * 44,
      r,
      phase: rnd() * 6.283,
      ax: Math.cos(ang), az: Math.sin(ang),
    });
  }

  return { nearRidges, farMassifs, outcrops };
}

// Fast algebraic jagged cathedral-ridge peak stamp (sharp faceted pyramidal arêtes & serrated horns, ZERO smooth bells!)
function stampPeaks(grid, GN, gCell, peaks, cf, minCl, fadeCl, smoothK) {
  const cfClear = cf.clear, cfFloor = cf.refFloor, shift = GN === CN ? 0 : 1;
  for (let s = 0; s < peaks.length; s++) {
    const sp = peaks[s];
    const rMax = sp.r * sp.stretch * 1.08;
    const i0 = Math.max(0, Math.floor((sp.x - rMax + HALF) / gCell));
    const i1 = Math.min(GN - 1, Math.ceil((sp.x + rMax + HALF) / gCell));
    const j0 = Math.max(0, Math.floor((sp.z - rMax + HALF) / gCell));
    const j1 = Math.min(GN - 1, Math.ceil((sp.z + rMax + HALF) / gCell));
    const invR = 1 / sp.r, invStr = 1 / sp.stretch;
    const ax = sp.ax, az = sp.az, tilt = sp.tilt, ph = sp.phase;

    for (let j = j0; j <= j1; j++) {
      const wz = -HALF + (j + 0.5) * gCell, dz = wz - sp.z;
      const row = j * GN, cRow = Math.min(CN - 1, j >> shift) * CN;
      for (let i = i0; i <= i1; i++) {
        const wx = -HALF + (i + 0.5) * gCell, dx = wx - sp.x;
        const u = (dx * ax + dz * az) * invStr;
        const v0 = -dx * az + dz * ax;
        // Strongly asymmetric Dolomites dip-slope vs sheer scarp face
        const v = v0 * (v0 * tilt > 0 ? 1.54 : 0.76);

        const n1 = vnoiseFast(wx * 0.0056 + ph, wz * 0.0056 - ph);
        const n2 = vnoiseFast(wx * 0.0155 - ph, wz * 0.0155 + ph);
        const au = u < 0 ? -u : u, av = v < 0 ? -v : v;
        const eu = Math.sqrt(u * u + v * v);
        // Faceted angular ridge cross-section (sharp knife-edge roof along u, jagged cross-spurs along v)
        const ridgeD = Math.max(au * 0.78 + av * 0.62, av * 1.06 + au * 0.34);
        const d = (eu * 0.34 + ridgeD * 0.66 + n1 * sp.r * 0.25) * invR;
        if (d >= 1.0) continue;

        const ck = cRow + Math.min(CN - 1, i >> shift);
        const cl = cfClear[ck];
        if (cl < minCl) continue;

        const t = 1.0 - d;
        // Crisp broad-shouldered pyramidal alpine roof (linear V-crest at d=0, NOT skinny icicle horn or flat dome!)
        const env = t * (0.72 + 0.28 * t);
        // Natural multi-peak alpine crest line along the ridge spine (broad triangular shoulders + V-cols)
        const spineTooth = 0.70 + 0.34 * (1.0 - Math.abs(vnoiseFast(u * 0.011 + ph, v * 0.004 - ph)));
        // Secondary cross-spurs running perpendicular down the flanks
        const crossSpur = 0.80 + 0.26 * (1.0 - Math.abs(vnoiseFast(u * 0.005 - ph, v * 0.013 + ph)));
        const crag2 = 0.86 + 0.22 * (1.0 - Math.abs(n2));
        // Subtle knife-edge ridge lift along v ~ 0
        const areteKnife = 1.0 + 0.09 * sm(0.45, 0.0, av * invR) * sm(0.25, 0.80, t);
        const spireH = sp.h * env * spineTooth * crossSpur * crag2 * areteKnife * sm(minCl, fadeCl, cl);
        const target = cfFloor[ck] + spireH;
        grid[row + i] = smax(grid[row + i], target, smoothK);
      }
    }
  }
}

// Top-level sync helper so V8 TurboFan JIT-compiles the 1024^2 fall-line ridge/gully erosion at full native speed
function applyAlpineErosion(meso, cf, mCell) {
  const mesoSmooth = new Float32Array(meso);
  const blurTmp = new Float32Array(MN * MN);
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 0; j < MN; j++) {
      const r = j * MN;
      for (let i = 0; i < MN; i++) {
        const i0 = i > 1 ? i - 2 : 0, i1 = i > 0 ? i - 1 : 0, i3 = i < MN - 1 ? i + 1 : MN - 1, i4 = i < MN - 2 ? i + 2 : MN - 1;
        blurTmp[r + i] = (mesoSmooth[r + i0] + mesoSmooth[r + i1] + mesoSmooth[r + i] + mesoSmooth[r + i3] + mesoSmooth[r + i4]) * 0.2;
      }
    }
    for (let j = 0; j < MN; j++) {
      const r = j * MN;
      const r0 = (j > 1 ? j - 2 : 0) * MN, r1 = (j > 0 ? j - 1 : 0) * MN;
      const r3 = (j < MN - 1 ? j + 1 : MN - 1) * MN, r4 = (j < MN - 2 ? j + 2 : MN - 1) * MN;
      for (let i = 0; i < MN; i++) {
        mesoSmooth[r + i] = (blurTmp[r0 + i] + blurTmp[r1 + i] + blurTmp[r + i] + blurTmp[r3 + i] + blurTmp[r4 + i]) * 0.2;
      }
    }
  }

  const meso2 = new Float32Array(meso);
  const cfClear = cf.clear, cfFloor = cf.refFloor;
  const sc200 = 512.0 / 1000.0, sc80 = 512.0 / 400.0, scCr = 512.0 / 340.0;
  for (let j = 2; j < MN - 2; j++) {
    const row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
    const wz = -HALF + (j + 0.5) * mCell;
    const tz200 = wz * sc200, tz80 = wz * sc80, tzCr = (wz - 220.0) * scCr;
    for (let i = 2; i < MN - 2; i++) {
      const k = row + i, h = meso[k];
      const ck = cRow + Math.min(CN - 1, i >> 1);
      const cl = cfClear[ck];
      if (cl < 24) continue;

      const gxL = (meso[k + 1] - meso[k - 1]) * (0.5 / mCell);
      const gzL = (meso[k + MN] - meso[k - MN]) * (0.5 / mCell);
      const slope2 = gxL * gxL + gzL * gzL;
      const elev = h - cfFloor[ck];
      const crestRaw = h - mesoSmooth[k];
      if (slope2 < 0.025 && (elev < 60 || crestRaw < 1.0)) continue;

      const slope = Math.sqrt(slope2);
      let fx = (mesoSmooth[k + 2] - mesoSmooth[k - 2]) * (0.25 / mCell);
      let fz = (mesoSmooth[k + MN * 2] - mesoSmooth[k - MN * 2]) * (0.25 / mCell);
      let fl = Math.hypot(fx, fz);
      if (fl < 0.06) { fx = gxL; fz = gzL; fl = slope; }
      const ux = fl > 1e-4 ? fx / fl : 1.0;
      const uz = fl > 1e-4 ? fz / fl : 0.0;

      const wx = -HALF + (i + 0.5) * mCell;
      const clW = sm(24, 115, cl);
      const slopeW = sm(0.14, 0.78, slope);
      const elevW = sm(25, 220, elev);
      const crestW = sm(0.0, 18.0, crestRaw) * sm(70, 260, elev);
      const mask = clW * Math.max(slopeW, crestW * 0.85) * (0.35 + 0.65 * elevW);

      // 1. ~200 m fall-line ridges & broad couloirs (5-tap LIC along uphill fall-line, step 44 m)
      const tx200 = wx * sc200, du200x = ux * (44.0 * sc200), du200z = uz * (44.0 * sc200);
      const r200 =
        RIDGE_TILE[(((tz200 - du200z * 2) | 0) & 511) << 9 | (((tx200 - du200x * 2) | 0) & 511)] * 0.15 +
        RIDGE_TILE[(((tz200 - du200z)     | 0) & 511) << 9 | (((tx200 - du200x)     | 0) & 511)] * 0.22 +
        RIDGE_TILE[(((tz200)              | 0) & 511) << 9 | (((tx200)              | 0) & 511)] * 0.26 +
        RIDGE_TILE[(((tz200 + du200z)     | 0) & 511) << 9 | (((tx200 + du200x)     | 0) & 511)] * 0.22 +
        RIDGE_TILE[(((tz200 + du200z * 2) | 0) & 511) << 9 | (((tx200 + du200x * 2) | 0) & 511)] * 0.15;

      // 2. ~80 m fall-line ribs & sharp incised V-couloirs (5-tap LIC along uphill fall-line, step 18 m)
      const tx80 = wx * sc80, du80x = ux * (18.0 * sc80), du80z = uz * (18.0 * sc80);
      const rx80 = tx80 + 217.6, rz80 = tz80 - 115.2;
      const r80 =
        RIDGE_TILE[(((rz80 - du80z * 2) | 0) & 511) << 9 | (((rx80 - du80x * 2) | 0) & 511)] * 0.15 +
        RIDGE_TILE[(((rz80 - du80z)     | 0) & 511) << 9 | (((rx80 - du80x)     | 0) & 511)] * 0.22 +
        RIDGE_TILE[(((rz80)             | 0) & 511) << 9 | (((rx80)             | 0) & 511)] * 0.26 +
        RIDGE_TILE[(((rz80 + du80z)     | 0) & 511) << 9 | (((rx80 + du80x)     | 0) & 511)] * 0.22 +
        RIDGE_TILE[(((rz80 + du80z * 2) | 0) & 511) << 9 | (((rx80 + du80x * 2) | 0) & 511)] * 0.15;
      const g80 =
        GULLY_TILE2[(((tz80 - du80z * 2) | 0) & 511) << 9 | (((tx80 - du80x * 2) | 0) & 511)] * 0.16 +
        GULLY_TILE2[(((tz80 - du80z)     | 0) & 511) << 9 | (((tx80 - du80x)     | 0) & 511)] * 0.22 +
        GULLY_TILE2[(((tz80)             | 0) & 511) << 9 | (((tx80)             | 0) & 511)] * 0.24 +
        GULLY_TILE2[(((tz80 + du80z)     | 0) & 511) << 9 | (((tx80 + du80x)     | 0) & 511)] * 0.22 +
        GULLY_TILE2[(((tz80 + du80z * 2) | 0) & 511) << 9 | (((tx80 + du80x * 2) | 0) & 511)] * 0.16;

      const amp200 = (26.0 + 16.0 * crestW) * mask;
      const amp80  = (13.0 + 8.0 * crestW) * mask;
      const gullyCut = g80 * 24.0 * slopeW * clW * (0.45 + 0.55 * elevW);

      // 3. Stepped rock bands (gently tilted, fault-warped geological terraces that trap crisp snow ledges on steep walls!)
      const warpS = vnoiseFast(wx * 0.00105 + 2.4, wz * 0.00105 - 3.8) * 36.0
                  + vnoiseFast(wx * 0.0027 - 5.1, wz * 0.0027 + 1.9) * 14.0;
      const bCoord = (h + wx * 0.068 - wz * 0.046 + warpS) * (1 / 34.0);
      const bFrac = bCoord - Math.floor(bCoord);
      const terrace = (sm(0.14, 0.54, bFrac) - bFrac) * 13.5;
      const bandMask = sm(0.26, 0.88, slope) * sm(36, 120, cl) * elevW;

      const crestJagged = crestW > 0.02
        ? RIDGE_TILE[((tzCr | 0) & 511) << 9 | ((((wx + 310.0) * scCr) | 0) & 511)] * 10.5 * crestW * clW
        : 0.0;

      meso2[k] = h + r200 * amp200 + r80 * amp80 - gullyCut + terrace * bandMask + crestJagged;
    }
  }

  // Single concave-only pit-relief pass (NEVER rounds off peaks or sharp ridges!)
  meso.set(meso2);
  for (let j = 1; j < MN - 1; j++) {
    const row = j * MN;
    for (let i = 1; i < MN - 1; i++) {
      const k = row + i, h = meso2[k];
      const avg = (meso2[k - 1] + meso2[k + 1] + meso2[k - MN] + meso2[k + MN]) * 0.25;
      if (avg > h) meso[k] = h + (avg - h) * 0.22;
    }
  }

  // Precompute 1024x1024 fall-line step vectors & slope masks ONCE for O(1) lookup in the 4096^2 upsample!
  const mesoUx = new Float32Array(MN * MN);
  const mesoUz = new Float32Array(MN * MN);
  const mesoSlW = new Float32Array(MN * MN);
  const mesoBandW = new Float32Array(MN * MN);
  const texStep = (10.0 * 512.0) / 150.0;
  for (let j = 1; j < MN - 1; j++) {
    const row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
    for (let i = 1; i < MN - 1; i++) {
      const k = row + i;
      const ck = cRow + Math.min(CN - 1, i >> 1);
      if (cfClear[ck] < 18) continue;
      const elev = meso[k] - cfFloor[ck];
      if (elev < 20) continue;
      const gx = (meso[k + 1] - meso[k - 1]) * (0.5 / mCell);
      const gz = (meso[k + MN] - meso[k - MN]) * (0.5 / mCell);
      const sl2 = gx * gx + gz * gz;
      if (sl2 < 0.045) continue;
      const sl = Math.sqrt(sl2);
      mesoUx[k] = (gx / sl) * texStep;
      mesoUz[k] = (gz / sl) * texStep;
      const eW = sm(20, 105, elev);
      mesoSlW[k] = sm(0.22, 0.85, sl) * eW;
      mesoBandW[k] = sm(0.38, 1.02, sl) * eW;
    }
  }
  return { mesoUx, mesoUz, mesoSlW, mesoBandW };
}

// Top-level sync helper for 128-row chunks of the 4096^2 upsample so V8 TurboFan compiles the inner loop to native machine code!
function upsample4096Chunk(
  j0, j1, course, cf, mesoFinal, mesoUx, mesoUz, mesoSlW, mesoBandW,
  hx0, hx1, hx2, hx3, rowW, tmpRows, state,
  tunnels, canyons, flatPin, nearCanyon, tightL, tightR, hasSlope, data, holeData, ref
) {
  const cfClear = cf.clear, cfRefFloor = cf.refFloor, cfIdx = cf.idx, cfKind = cf.kind;
  const cFloor = course.samples.floor;
  const fillHRow = (my, buf) => {
    const cy = my < 0 ? 0 : my >= MN ? MN - 1 : my;
    const r = cy * MN;
    for (let i = 0; i < N; i++) {
      const s4 = (i & 3) << 2;
      buf[i] = mesoFinal[r + hx0[i]] * rowW[s4]
             + mesoFinal[r + hx1[i]] * rowW[s4 + 1]
             + mesoFinal[r + hx2[i]] * rowW[s4 + 2]
             + mesoFinal[r + hx3[i]] * rowW[s4 + 3];
    }
  };
  const sc30 = 512.0 / 150.0;

  for (let j = j0; j < j1; j++) {
    const my = Math.floor(j * 0.25 - 0.375);
    if (my !== state.cachedMy) {
      if (my === state.cachedMy + 1) {
        const rec = tmpRows[0];
        tmpRows[0] = tmpRows[1]; tmpRows[1] = tmpRows[2]; tmpRows[2] = tmpRows[3]; tmpRows[3] = rec;
        fillHRow(my + 2, tmpRows[3]);
      } else {
        fillHRow(my - 1, tmpRows[0]);
        fillHRow(my, tmpRows[1]);
        fillHRow(my + 1, tmpRows[2]);
        fillHRow(my + 2, tmpRows[3]);
      }
      state.cachedMy = my;
    }
    const sz4 = (j & 3) << 2;
    const wz0 = rowW[sz4], wz1 = rowW[sz4 + 1], wz2 = rowW[sz4 + 2], wz3 = rowW[sz4 + 3];
    const r0 = tmpRows[0], r1 = tmpRows[1], r2 = tmpRows[2], r3 = tmpRows[3];

    const z = -HALF + (j + 0.5) * CELL;
    const outRow = j * N;
    const cRow = Math.min(CN - 1, j >> 3) * CN;
    const mRow = Math.min(MN - 2, Math.max(1, j >> 2)) * MN;
    const fRow = (j & 255) << 8;
    const sRow = ((j >> 2) & 255) << 8;
    const tzBase = z * sc30;

    for (let i = 0; i < N; i++) {
      let h = r0[i] * wz0 + r1[i] * wz1 + r2[i] * wz2 + r3[i] * wz3;
      const ck = cRow + Math.min(CN - 1, i >> 3);
      const cClear = cfClear[ck];

      if (cClear > 110) {
        const mk = mRow + (i >> 2);
        const slW = mesoSlW[mk];
        if (slW > 0.005) {
          const x = -HALF + (i + 0.5) * CELL;
          const tx = x * sc30;
          const dux = mesoUx[mk], duz = mesoUz[mk];
          const rx0 = (tx - dux + 249.0) | 0, rz0 = (tzBase - duz - 140.0) | 0;
          const rx1 = (tx       + 249.0) | 0, rz1 = (tzBase       - 140.0) | 0;
          const rx2 = (tx + dux + 249.0) | 0, rz2 = (tzBase + duz - 140.0) | 0;
          const r30 = RIDGE_TILE[((rz0 & 511) << 9) | (rx0 & 511)] * 0.28
                    + RIDGE_TILE[((rz1 & 511) << 9) | (rx1 & 511)] * 0.44
                    + RIDGE_TILE[((rz2 & 511) << 9) | (rx2 & 511)] * 0.28;
          const gx0 = (tx - dux) | 0, gz0 = (tzBase - duz) | 0;
          const gx1 = tx | 0,         gz1 = tzBase | 0;
          const gx2 = (tx + dux) | 0, gz2 = (tzBase + duz) | 0;
          const g30 = GULLY_TILE2[((gz0 & 511) << 9) | (gx0 & 511)] * 0.28
                    + GULLY_TILE2[((gz1 & 511) << 9) | (gx1 & 511)] * 0.44
                    + GULLY_TILE2[((gz2 & 511) << 9) | (gx2 & 511)] * 0.28;
          let delta30 = (r30 * 9.5 - g30 * 8.5) * slW;
          const bw = mesoBandW[mk];
          if (bw > 0.01) {
            // Bold slanted stepped geological rock strata ledges (~18 m period, dipping ~8-12 deg across mountain faces!)
            const b18 = (h + x * 0.135 - z * 0.095 + FINE_TILE[fRow | (i & 255)] * 7.0) * (1 / 18.0);
            const bf = b18 - Math.floor(b18);
            delta30 += (sm(0.14, 0.46, bf) - bf) * 5.2 * bw;
          }
          h += delta30;
        }
        const elev = h - cfRefFloor[ck];
        h += FINE_TILE[fRow | (i & 255)] * (elev > 55 ? 2.4 : 1.0);
      } else {
        const nearIdx = cfIdx[ck];
        const nearKind = cfKind[nearIdx];
        if (!hasSlope && cClear < -32 && nearKind <= 2) {
          if (nearKind === 2) {
            h = cFloor[nearIdx] - 0.08;
          } else {
            const pin = flatPin[nearIdx];
            const swell = FINE_TILE[sRow | ((i >> 2) & 255)] * 0.5 + 0.5;
            h = cFloor[nearIdx] - 0.10 - swell * 1.8 * (1 - pin);
          }
        } else {
          const x = -HALF + (i + 0.5) * CELL;
          if (cClear > 22) {
            const amp = cClear > 88 ? 1.0 : (cClear - 22) * (1 / 66);
            if (nearKind <= 1) {
              const mk = mRow + (i >> 2);
              const slW = mesoSlW[mk] * amp;
              if (slW > 0.005) {
                const tx = x * sc30;
                const dux = mesoUx[mk], duz = mesoUz[mk];
                const rx0 = (tx - dux + 249.0) | 0, rz0 = (tzBase - duz - 140.0) | 0;
                const rx1 = (tx       + 249.0) | 0, rz1 = (tzBase       - 140.0) | 0;
                const rx2 = (tx + dux + 249.0) | 0, rz2 = (tzBase + duz - 140.0) | 0;
                const r30 = RIDGE_TILE[((rz0 & 511) << 9) | (rx0 & 511)] * 0.28
                          + RIDGE_TILE[((rz1 & 511) << 9) | (rx1 & 511)] * 0.44
                          + RIDGE_TILE[((rz2 & 511) << 9) | (rx2 & 511)] * 0.28;
                const gx0 = (tx - dux) | 0, gz0 = (tzBase - duz) | 0;
                const gx1 = tx | 0,         gz1 = tzBase | 0;
                const gx2 = (tx + dux) | 0, gz2 = (tzBase + duz) | 0;
                const g30 = GULLY_TILE2[((gz0 & 511) << 9) | (gx0 & 511)] * 0.28
                          + GULLY_TILE2[((gz1 & 511) << 9) | (gx1 & 511)] * 0.44
                          + GULLY_TILE2[((gz2 & 511) << 9) | (gx2 & 511)] * 0.28;
                let dClose = (r30 * 8.5 - g30 * 7.5) * slW;
                const bw = mesoBandW[mk] * amp;
                if (bw > 0.01) {
                  const b18 = (h + x * 0.135 - z * 0.095 + FINE_TILE[fRow | (i & 255)] * 7.0) * (1 / 18.0);
                  const bf = b18 - Math.floor(b18);
                  dClose += (sm(0.14, 0.46, bf) - bf) * 4.6 * bw;
                }
                h += dClose;
              }
            }
            const elev = h - cfRefFloor[ck];
            h += FINE_TILE[fRow | (i & 255)] * (elev > 55 ? 2.2 : 0.9) * amp;
          }
          refineCourse(course, nearIdx, x, z, ref);
          const lat = ref.absLat, hw = ref.halfW, fl = ref.floor, clH = ref.ceil, knd = ref.kind;

          let dPortal = -999;
          if (knd === 4 || flatPin[ref.i] > 0.85) {
            for (let ti = 0; ti < tunnels.length; ti++) {
              const tg = tunnels[ti];
              const d0 = course.delta(tg.s0, ref.s);
              const d1 = course.delta(ref.s, tg.s1);
              if (d0 >= -18.0 && d1 >= -18.0) {
                dPortal = Math.min(d0, d1);
                break;
              }
            }
          }

          let dCanyon = -999;
          if (knd === 3 || nearCanyon[ref.i]) {
            for (let ci2 = 0; ci2 < canyons.length; ci2++) {
              const cg = canyons[ci2];
              const c0 = course.delta(cg.s0, ref.s);
              const c1 = course.delta(ref.s, cg.s1);
              if (c0 >= -220.0 && c1 >= -220.0) {
                dCanyon = Math.min(c0, c1);
                break;
              }
            }
          }

          if (knd === 4 || dPortal > -18.0) {
            const tunH = clH - fl;
            if (dPortal <= 0.0) {
              if (lat <= hw + 10.0) {
                h = fl;
              } else if (lat < hw + 92.0) {
                const t = sm(hw + 10.0, hw + 92.0, lat);
                const flankCap = fl + tunH * 0.72 * t + 26.0 * t;
                h = fl * (1 - t) + Math.min(Math.max(fl + 3.0, h), flankCap + Math.max(0, h - flankCap) * 0.55) * t;
              }
            } else if (dPortal < 145.0) {
              const rRamp = sm(6.0, 64.0, dPortal);
              const uRamp = sm(50.0, 142.0, dPortal);
              const latT = sm(hw + 16.0, hw + 102.0, lat);
              const baseH = fl + (tunH + 6.0) * Math.max(rRamp, latT * 0.62) + 78.0 * uRamp;
              const flankH = Math.max(baseH, fl + (tunH + 14.0) * latT + 22.0 * latT * sm(0.0, 58.0, dPortal));
              const blend = Math.max(sm(70.0, 136.0, dPortal), sm(hw + 60.0, hw + 124.0, lat));
              const target = baseH * (1 - latT * 0.5) + flankH * (latT * 0.5);
              const mesoSafe = Math.max(clH + 10.0, h);
              h = Math.max(fl, target * (1 - blend) + Math.max(target, mesoSafe) * blend);
            } else {
              h = Math.max(h, clH + 28.0 + 75.0 * sm(95, 220, dPortal));
            }
            if (dPortal >= -12.0 && dPortal <= 64.0) {
              const tHood = Math.max(0, Math.min(1, dPortal / 18.0));
              const rOut = dPortal <= 0.0
                ? hw + 8.5
                : (hw * 1.78 + 4.5) * (1.0 - tHood) + (hw + 4.5) * tHood;
              if (lat < rOut) {
                const yTop = (clH - hw) + Math.sqrt(Math.max(0, rOut * rOut - lat * lat));
                if (h > fl + 0.30 && h < yTop + 6.5) holeData[outRow + i] = 255;
              }
            }
          } else if (knd === 2) {
            const flatW = hw + 88;
            if (lat <= flatW) h = fl - 0.08;
            else if (lat < flatW + 85) {
              const t = sm(flatW, flatW + 85, lat);
              h = (fl - 0.08) * (1 - t) + Math.max(fl + 0.5, h) * t;
            }
          } else if (knd === 3 || dCanyon >= 0.0) {
            const innerFoot = hw + 6.0 + 8.0 * sm(0.0, 55.0, dCanyon);
            const outerRim = innerFoot + 36.0 + 4.0 * sm(0.0, 80.0, dCanyon);
            const hSmooth = r0[i] * wz0 + r1[i] * wz1 + r2[i] * wz2 + r3[i] * wz3;
            const hBase = lat < outerRim + 18.0 ? hSmooth : h;
            if (lat <= innerFoot) {
              h = fl;
            } else if (lat <= outerRim) {
              const rimH = Math.max(clH + 14.0, hBase);
              h = fl + (rimH - fl) * sm(innerFoot, outerRim, lat);
            } else if (lat < outerRim + 45.0) {
              const rimTarget = Math.max(clH + 14.0, hBase);
              const tOut = sm(outerRim, outerRim + 45.0, lat);
              h = rimTarget * (1 - tOut) + Math.max(clH + 10.0, h) * tOut;
            }
          } else {
            const pin = flatPin[ref.i];
            const damp = 1.0 - pin * 0.88;
            // Bold rolling snow drifts, wind-carved ridges & shallow meandering gullies large enough to read through speed blur!
            const sw145 = vnoiseFast(x * 0.0069 + 1.3, z * 0.0069 - 2.7);
            const dr68  = vnoiseFast(x * 0.0148 - 4.1, z * 0.0148 + 3.2);
            const ridge36 = (1.0 - Math.abs(vnoiseFast(x * 0.027 + 2.4, z * 0.027 - 5.1))) * 2.0 - 1.0;
            const gully55 = 1.0 - Math.abs(vnoiseFast(x * 0.017 - 1.9, z * 0.017 + 4.3));
            let relief = (sw145 * 3.8 + dr68 * 3.2 + ridge36 * 2.1 - (gully55 * gully55 - 0.35) * 3.4) * damp;
            // Stay safely below test-pilot flight envelope on centerline while allowing bolder drifts toward corridor flanks!
            const maxUp = 4.2 + 3.4 * sm(22, 68, lat);
            if (relief > maxUp) relief = maxUp + (relief - maxUp) * 0.22;
            if (relief < -6.2) relief = -6.2 + (relief + 6.2) * 0.25;
            const tightEdge = ref.lat > 0 ? tightR[ref.i] : tightL[ref.i];
            const canMouthT = dCanyon > -220.0 ? sm(-220.0, 0.0, dCanyon) : 0.0;
            const footLat = hw + 2.5 + 3.5 * canMouthT;
            const blendSpan = (62.0 - 38.0 * tightEdge) * (1 - canMouthT) + 36.0 * canMouthT;
            const hSmooth = canMouthT > 0.05 ? (r0[i] * wz0 + r1[i] * wz1 + r2[i] * wz2 + r3[i] * wz3) : h;
            const hWall = h * (1 - canMouthT) + Math.max(clH + 14.0, hSmooth) * canMouthT;
            if (lat <= footLat) {
              h = fl + relief * (1 - canMouthT * 0.92);
            } else if (lat < footLat + blendSpan) {
              const t = sm(footLat, footLat + blendSpan, lat);
              const edgeH = fl + relief * (1 - canMouthT * 0.92);
              h = edgeH * (1 - t) + hWall * t;
            }
          }
        }
      }

      data[outRow + i] = h;
    }
  }
}

export async function bakeHeights(course, progress) {
  let tYield = performance.now();
  const maybeYield = async p => {
    progress?.(p);
    if (performance.now() - tYield > 12) {
      await yieldFrame();
      tYield = performance.now();
    }
  };

  // ---- Stage 1: Course proximity field + multigrid harmonic base floor (512x512) ----
  const cf = buildCourseField(course);
  const elevSpan = Math.max(0, cf.maxFloor - cf.minFloor);
  await maybeYield(0.08);

  // ---- Stage 2: Plan jagged alpine ridges, far massifs, and outcrops ----
  const { nearRidges, farMassifs, outcrops } = planSpiresAndOutcrops(course, cf);
  await maybeYield(0.11);

  // ---- Stage 3: Macro Alpine Skeleton + Far Massifs on 512x512 ----
  // Course-driven valley wall tightness + wooded apron widths (0 = standard, >0 = wide gentle <30-deg wooded plain/bench!):
  // - Approaching a tunnel: left side has alpine walls; right side opens into a wide wooded plain (except ONE leaning buttress
  //   at the start of the valley ~f29, and tightening only right at the portal mouth!) matching video f29-f37.
  // - Approaching a canyon: both sides keep a 60-150 m wooded gentle bench (<30 deg) before rising into a jagged V-notch!
  const tightL = new Float32Array(course.n);
  const tightR = new Float32Array(course.n);
  const woodedL = new Float32Array(course.n); // m of gentle (<30 deg) wooded bench outside halfW on left
  const woodedR = new Float32Array(course.n); // m of gentle (<30 deg) wooded plain outside halfW on right
  for (let i = 0; i < course.n; i++) {
    const s = i * course.DS;
    let tl = 0, tr = 0, wl = 0, wr = 0;
    for (let si = 0; si < course.segments.length; si++) {
      const seg = course.segments[si];
      if (seg.kind === 4) {
        const dAhead = course.delta(s, seg.s0);
        if (dAhead > -80 && dAhead < 2500) {
          // Left side rises cleanly along the valley wall, easing smoothly into the tunnel shoulder in the final 160 m (no abrupt cut!)
          const wL = sm(2100, 520, dAhead) * sm(-40, 140, dAhead);
          tl = Math.max(tl, wL * 0.86);
          // Right side: ONE localized leaning rock buttress at valley start (~1150-1500 m ahead, video f29), NO sheer 350 m cliff right beside the tunnel mouth!
          const wButtress = sm(1620, 1380, dAhead) * sm(1020, 1220, dAhead) * 0.82;
          tr = Math.max(tr, wButtress);
          // Wide wooded snow plain on the right side of Valley Road (s 4447..6968): sweeps gently right up to the tunnel mouth (video f0035/f0039)!
          const upperPlain = sm(2520, 2150, dAhead) * sm(1420, 1650, dAhead) * 175;
          const lowerPlain = sm(1180, 960, dAhead) * sm(-35, 110, dAhead) * 300;
          wr = Math.max(wr, upperPlain, lowerPlain);
        }
      } else if (seg.kind === 3) {
        const dAhead = course.delta(s, seg.s0);
        if (dAhead > -120 && dAhead < 1800) {
          // Tighten into the canyon mouth ONLY in the final 220 m; across s 15013..15936 (dAhead 260..1183) keep a full 155 m <35 deg wooded bench on BOTH sides!
          const wMouth = sm(230, 35, dAhead) * sm(-120, 40, dAhead);
          tl = Math.max(tl, wMouth);
          tr = Math.max(tr, wMouth);
          const wBench = sm(1620, 1220, dAhead) * sm(110, 240, dAhead) * 180;
          wl = Math.max(wl, wBench);
          wr = Math.max(wr, wBench);
        }
        // Canyon exit walls (keep right side open on exit ramp so sun stands low on the right!)
        const dExit = course.delta(seg.s1, s);
        if (dExit > -60 && dExit < 550) {
          const w = sm(550, 80, dExit) * 0.62;
          tl = Math.max(tl, w);
          tr = Math.max(tr, w * 0.35);
        }
      }
    }
    tightL[i] = tl;
    tightR[i] = tr;
    woodedL[i] = wl;
    woodedR[i] = wr;
  }
  const landmarks0 = course.landmarks || [];
  for (let li = 0; li < landmarks0.length; li++) {
    const lm = landmarks0[li];
    if (lm.type === 'cliff' && lm.s0 !== undefined && lm.s1 !== undefined) {
      const len = course.delta(lm.s0, lm.s1);
      if (len <= 0) continue;
      const arr = (lm.side || 1) > 0 ? tightR : tightL;
      const i0 = Math.floor((lm.s0 - 90) / course.DS), i1 = Math.ceil((lm.s1 + 120) / course.DS);
      for (let k = i0; k <= i1; k++) {
        const idx = ((k % course.n) + course.n) % course.n;
        const s = idx * course.DS;
        const d0 = course.delta(lm.s0, s), d1 = course.delta(s, lm.s1);
        // Gentle tightness only along the cliff itself (never builds a giant 600 m snow wall before the cliff in f93-f98!)
        const w = sm(-90, 140, d0) * sm(-120, 140, d1) * 0.42;
        if (w > arr[idx]) arr[idx] = w;
      }
    }
  }

  const macro = new Float32Array(CN * CN);
  const sunAzM = 80 * Math.PI / 180;
  const sunXM = Math.sin(sunAzM), sunZM = -Math.cos(sunAzM);
  const cRight = course.samples.right, cTan = course.samples.tan;
  for (let j = 0; j < CN; j++) {
    const z = -HALF + (j + 0.5) * cf.cell, row = j * CN;
    for (let i = 0; i < CN; i++) {
      const x = -HALF + (i + 0.5) * cf.cell, ck = row + i;
      const base = cf.refFloor[ck];
      const cl = cf.clear[ck];
      const nearIdx = cf.idx[ck];
      const nearKind = cf.kind[nearIdx];
      const sAlong = nearIdx * course.DS;
      const relAlt = elevSpan > 90 ? Math.max(0, Math.min(1, (base - cf.minFloor) / elevSpan)) : 0;
      const tight = cf.signedSide[ck] > 0 ? tightR[nearIdx] : tightL[nearIdx];
      const woodW = cf.signedSide[ck] > 0 ? woodedR[nearIdx] : woodedL[nearIdx];
      const sideBias = cf.signedSide[ck] * Math.sin(sAlong * 0.00145 + 0.6);
      const openPad = sideBias < 0 ? 185 * (1 - tight) : 0;
      const sunR = cRight[nearIdx * 3] * sunXM + cRight[nearIdx * 3 + 2] * sunZM;
      const isClimb = cTan[nearIdx * 3 + 1] > 0.025;
      // Close shaded mountain wall on sunward left flank of lake, climb & forest sweeper!
      const sunLeftWall = cf.signedSide[ck] < 0 && sunR < -0.42 && (nearKind === 2 || nearKind === 1 || isClimb);

      // Only open a high-ridge downward valley overlook on non-sunward / post-crest slopes (NEVER tear down the climb's sunward wall!)
      let valleyDrop = 0;
      if (elevSpan > 90 && nearKind === 0 && relAlt > 0.55 && cf.signedSide[ck] < 0 && cl > 40 && tight < 0.5 && !isClimb && sunR > -0.35) {
        valleyDrop = sm(40, 560, cl) * sm(0.55, 0.94, relAlt) * Math.min(220, elevSpan * 0.38) * (1 - tight * 2);
      }

      let env = 0;
      if (nearKind === 2) {
        if (sunLeftWall) env = sm(35, 185, cl) * 0.24 + sm(135, 580, cl) * 0.76;
        else env = sm(105, 290, cl) * 0.05 + sm(245, 920, cl) * 0.95;
      } else if (nearKind === 1) {
        const wPad = Math.max(openPad, woodW);
        const looseEnv = sm(12, 340 + woodW * 0.6, cl) * (woodW > 40 ? 0.045 : 0.055) + sm(315 + wPad, 990 + wPad, cl) * 0.945;
        const tightEnv = sm(8, 125, cl) * 0.28 + sm(68, 390, cl) * 0.72;
        env = looseEnv * (1 - tight) + tightEnv * tight;
      } else if (nearKind === 3) {
        env = 0.24 * sm(8, 115, cl) + 0.76 * sm(95, 580, cl);
      } else {
        const dropDamp = valleyDrop > 5 ? 0.35 : 1.0;
        const padEff = sunLeftWall ? 0 : Math.max(openPad, woodW);
        const looseEnv = (sm(14, 240 + padEff * 0.5, cl) * (woodW > 40 ? 0.05 : 0.11) + sm(200 + padEff, 780 + padEff, cl) * 0.89) * dropDamp;
        const tightEnv = sm(8, 120, cl) * 0.32 + sm(65, 380, cl) * 0.68;
        env = looseEnv * (1 - tight) + tightEnv * tight;
      }

      let h = -valleyDrop;
      if (env > 0.001) {
        const wx = x * 0.00046 + fbm3(x * 0.00030 + 4.1, z * 0.00030 - 2.3) * 0.72;
        const wz = z * 0.00046 + fbm3(x * 0.00030 - 5.7, z * 0.00030 + 6.4) * 0.72;
        const r1 = ridged4(wx, wz);
        const r2 = ridged4(wx * 2.15 + 9.3, wz * 2.15 - 4.8);
        const r3 = ridged4(wx * 4.5 - 3.7, wz * 4.5 + 6.9);
        const saddle = 0.38 + 0.62 * (vnoiseFast(x * 0.00038 + 11.2, z * 0.00038 + 3.8) * 0.5 + 0.5);
        h += (Math.pow(r1, 1.24) * 440 + Math.pow(r2, 1.15) * 180 + r3 * 78) * Math.max(0.24, saddle) * env;
        // Close sculpted alpine V-wall buttresses right outside halfW where tight > 0 (never inside halfW!)
        if (tight > 0.05 && cl > 10 && nearKind <= 1) {
          const wallRise = Math.pow(sm(10, 185, cl), 1.12) * tight;
          const b1 = ridged4(x * 0.0024 + 2.3, z * 0.0024 - 3.7);
          const b2 = 1.0 - Math.abs(vnoiseFast(x * 0.0072 - 1.4, z * 0.0072 + 4.9));
          const buttress = 0.42 + 0.58 * b1 * (0.72 + 0.38 * b2);
          h += (120 + 235 * buttress) * wallRise;
        }
      }
      if (cl > 8 && nearKind !== 2 && nearKind !== 3 && valleyDrop < 15) {
        const und = (fbm3(x * 0.0018 + 1.5, z * 0.0018 - 3.2) + 0.42) * 28;
        if (und > 0) h += und * sm(8, 175, cl) * (1 - 0.55 * env);
      }

      macro[ck] = base + h;
    }
    if ((j & 63) === 63) await maybeYield(0.11 + 0.12 * (j / CN));
  }

  stampPeaks(macro, CN, cf.cell, farMassifs, cf, 140, 320, 15);
  await maybeYield(0.26);

  // Lift 512x512 macro to 1024x1024 meso (~8 ms)
  const meso = new Float32Array(MN * MN);
  const mCell = SIZE / MN; // 12 m
  for (let j = 0; j < MN; j++) {
    const v = Math.max(0, Math.min(CN - 1.001, (j + 0.5) * 0.5 - 0.5));
    const j0 = v | 0, fz = v - j0, r0 = j0 * CN, r1 = r0 + CN, row = j * MN;
    for (let i = 0; i < MN; i++) {
      const u = Math.max(0, Math.min(CN - 1.001, (i + 0.5) * 0.5 - 0.5));
      const i0 = u | 0, fx = u - i0;
      const a = macro[r0 + i0] * (1 - fx) + macro[r0 + i0 + 1] * fx;
      const b = macro[r1 + i0] * (1 - fx) + macro[r1 + i0 + 1] * fx;
      meso[row + i] = a * (1 - fz) + b * fz;
    }
  }

  stampPeaks(meso, MN, mCell, nearRidges, cf, 50, 210, 12);
  await maybeYield(0.36);

  // 3c. Tunnel massif: sharp craggy alpine mountain sitting cleanly ABOVE every tunnel segment (zero smooth domes!)
  const f = course.frame();
  for (const seg of course.segments) {
    if (seg.kind !== 4) continue;
    const len = seg.s1 - seg.s0;
    const steps = Math.max(10, Math.ceil(len / 45));
    for (let k = 0; k <= steps; k++) {
      const frac = k / steps;
      const s = seg.s0 + frac * len;
      const dEnd = Math.min(s - seg.s0, seg.s1 - s);
      course.at(s, f);
      const portalRamp = sm(72, 290, dEnd);
      const browRamp = sm(14, 110, dEnd);
      const arch = Math.sin(Math.min(1, Math.max(0, frac)) * Math.PI);
      const ridgeH = (f.ceil - f.floor) * (0.42 + 0.65 * browRamp) + 12 + (175 + 215 * Math.pow(arch, 0.72)) * portalRamp;
      const rad = 170 + 305 * Math.max(0.28, portalRamp * arch);
      const i0 = Math.max(0, Math.floor((f.pos.x - rad + HALF) / mCell));
      const i1 = Math.min(MN - 1, Math.ceil((f.pos.x + rad + HALF) / mCell));
      const j0 = Math.max(0, Math.floor((f.pos.z - rad + HALF) / mCell));
      const j1 = Math.min(MN - 1, Math.ceil((f.pos.z + rad + HALF) / mCell));
      for (let j = j0; j <= j1; j++) {
        const wz = -HALF + (j + 0.5) * mCell, row = j * MN;
        for (let i = i0; i <= i1; i++) {
          const wx = -HALF + (i + 0.5) * mCell;
          const d = Math.hypot(wx - f.pos.x, wz - f.pos.z) / rad;
          if (d >= 1) continue;
          const crag = 0.70 + 0.44 * ridged4(wx * 0.0028 + 1.1, wz * 0.0028 - 2.4)
            * (0.78 + 0.34 * (1 - Math.abs(vnoiseFast(wx * 0.009, wz * 0.009))));
          const mh = f.floor + ridgeH * Math.pow(1 - d, 1.24) * crag;
          meso[row + i] = smax(meso[row + i], mh, 14);
        }
      }
    }
  }

  // 3d. Canyon Mountain Massif + Jagged V-Shaped Approach Notch:
  // Sharp serrated alpine ridges flanking the canyon approach (linear V-walls + jagged horn skyline, ZERO smooth domes!)
  // and craggy mountain rims along the entire gorge.
  for (const seg of course.segments) {
    if (seg.kind !== 3) continue;
    const len = seg.s1 - seg.s0;
    // 3d-1: Jagged V-shaped alpine approach notch (1200 m before canyon mouth) WITH a 60-150 m gentle (<30 deg) wooded bench on both sides!
    const appSteps = 26;
    for (let k = 0; k <= appSteps; k++) {
      const frac = k / appSteps; // 0 = 1200 m before mouth, 1 = right at mouth
      const s = seg.s0 - 1200 * (1 - frac);
      course.at(course.wrap(s), f);
      const appW = sm(0.0, 0.30, frac);
      const dAhead = 1200 * (1 - frac);
      // Leave a 175 m gentle wooded apron on both sides along s 15013..15936 (dAhead 260..1183), then close in at mouth!
      const benchW = sm(105, 240, dAhead) * 175;
      for (const side of [-1, 1]) {
        // Place soaring jagged alpine spire teeth cleanly OUTSIDE the wooded bench so the notch still frames a dramatic V!
        const crestOff = f.halfW + benchW + 255 + (1 - frac) * 120 + vnoiseFast(s * 0.0038 + side * 5.2, side * 2.1) * 55;
        const cx = f.pos.x + f.right.x * side * crestOff;
        const cz = f.pos.z + f.right.z * side * crestOff;
        const rad = 290 + (1 - frac) * 75;
        const toothMod = 0.72 + 0.52 * (1.0 - Math.abs(vnoiseFast(s * 0.0062 + side * 3.7, side * 7.1)));
        const peakH = (320 + 215 * frac) * toothMod * appW;
        const i0 = Math.max(0, Math.floor((cx - rad + HALF) / mCell));
        const i1 = Math.min(MN - 1, Math.ceil((cx + rad + HALF) / mCell));
        const j0 = Math.max(0, Math.floor((cz - rad + HALF) / mCell));
        const j1 = Math.min(MN - 1, Math.ceil((cz + rad + HALF) / mCell));
        const tx = f.tan.x, tz = f.tan.z, rx = f.right.x, rz = f.right.z;
        const wallStart = 18 + benchW;
        for (let j = j0; j <= j1; j++) {
          const wz = -HALF + (j + 0.5) * mCell, row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
          for (let i = i0; i <= i1; i++) {
            const wx = -HALF + (i + 0.5) * mCell;
            const cl = cf.clear[cRow + Math.min(CN - 1, i >> 1)];
            if (cl < wallStart) continue;
            const dx = wx - cx, dz = wz - cz;
            const u = Math.abs(dx * tx + dz * tz) * 0.85;
            const v = Math.abs(dx * rx + dz * rz) * 1.05;
            // Steep faceted V-wall rising boldly above the wooded bench to a knife-edge jagged skyline!
            const d = (Math.hypot(u, v) * 0.42 + Math.max(u * 0.72 + v * 0.68, v * 1.08 + u * 0.30) * 0.58) / rad;
            if (d >= 1) continue;
            const crag = 0.72 + 0.44 * ridged4(wx * 0.0036 + side * 2.1, wz * 0.0036 - 1.7);
            const prof = Math.pow(1 - d, 1.16);
            const vBlade = sm(wallStart, wallStart + 105, cl);
            const mh = f.floor + peakH * prof * crag * vBlade;
            meso[row + i] = smax(meso[row + i], mh, 12);
          }
        }
      }
    }

    // 3d-2: Canyon rim massifs along the entire gorge (sharp faceted ridges, ZERO round domes!)
    const steps = Math.max(18, Math.ceil((len + 200) / 38));
    for (let k = 0; k <= steps; k++) {
      const s = seg.s0 - 100 + (k / steps) * (len + 200);
      course.at(course.wrap(s), f);
      const dIn = Math.min(s - seg.s0, seg.s1 - s);
      const endFade = sm(-115, 65, dIn);
      if (endFade <= 0.01) continue;
      const mouthFlare = Math.pow(1 - sm(-110, 140, dIn), 1.45) * 52;
      const canyonH = Math.max(60, f.ceil - f.floor);

      for (const side of [-1, 1]) {
        const sNoise = vnoiseFast(s * 0.0028 + side * 7.3, side * 3.1);
        const sRidge = 1.0 - Math.abs(vnoiseFast(s * 0.0068 - side * 4.2, s * 0.0021));
        const coreOff = f.halfW + mouthFlare + 225 + sNoise * 65;
        const cx = f.pos.x + f.right.x * side * coreOff;
        const cz = f.pos.z + f.right.z * side * coreOff;
        const rad = 410 + sRidge * 135;
        const mouthScale = 0.68 + 0.32 * sm(0, 300, dIn);
        const peakLift = (canyonH * (1.06 + 0.44 * sRidge) + 65 + 140 * sRidge) * endFade * mouthScale;

        const i0 = Math.max(0, Math.floor((cx - rad + HALF) / mCell));
        const i1 = Math.min(MN - 1, Math.ceil((cx + rad + HALF) / mCell));
        const j0 = Math.max(0, Math.floor((cz - rad + HALF) / mCell));
        const j1 = Math.min(MN - 1, Math.ceil((cz + rad + HALF) / mCell));
        const tx = f.tan.x, tz = f.tan.z, rx = f.right.x, rz = f.right.z;
        for (let j = j0; j <= j1; j++) {
          const wz = -HALF + (j + 0.5) * mCell, row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
          for (let i = i0; i <= i1; i++) {
            const wx = -HALF + (i + 0.5) * mCell;
            const cl = cf.clear[cRow + Math.min(CN - 1, i >> 1)];
            if (cl < 22) continue;
            const dx = wx - cx, dz = wz - cz;
            const u = Math.abs(dx * tx + dz * tz), v = Math.abs(dx * rx + dz * rz);
            const d = (Math.hypot(u, v) * 0.45 + Math.max(u * 0.72 + v * 0.65, v * 1.05 + u * 0.32) * 0.55) / rad;
            if (d >= 1) continue;
            const arete = 0.64 + 0.54 * ridged4(wx * 0.0030 + side * 1.9, wz * 0.0030 - 1.3);
            const prof = Math.pow(1 - d, 1.32);
            const rimReach = sm(22, 66, cl);
            const mh = f.floor + peakLift * prof * arete * rimReach;
            meso[row + i] = smax(meso[row + i], mh, 14);
          }
        }

        // Rim shoulder sitting cleanly behind canyon.js's rimLat (~halfW + 45..66 m) so terrain NEVER crosses canyon walls!
        const shOff = f.halfW + mouthFlare + 72;
        const sx = f.pos.x + f.right.x * side * shOff;
        const sz = f.pos.z + f.right.z * side * shOff;
        const sRad = 136;
        const si0 = Math.max(0, Math.floor((sx - sRad + HALF) / mCell));
        const si1 = Math.min(MN - 1, Math.ceil((sx + sRad + HALF) / mCell));
        const sj0 = Math.max(0, Math.floor((sz - sRad + HALF) / mCell));
        const sj1 = Math.min(MN - 1, Math.ceil((sz + sRad + HALF) / mCell));
        const shH = (canyonH * 1.06 + 18 + 30 * sRidge) * endFade;
        for (let j = sj0; j <= sj1; j++) {
          const wz = -HALF + (j + 0.5) * mCell, row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
          for (let i = si0; i <= si1; i++) {
            const wx = -HALF + (i + 0.5) * mCell;
            const cl = cf.clear[cRow + Math.min(CN - 1, i >> 1)];
            if (cl < 20) continue;
            const d = Math.hypot(wx - sx, wz - sz) / sRad;
            if (d >= 1) continue;
            const crag = 0.84 + 0.28 * (1 - Math.abs(vnoiseFast(wx * 0.0085, wz * 0.0085)));
            const mh = f.floor + shH * Math.pow(1 - d, 1.12) * crag * sm(20, 58, cl);
            meso[row + i] = smax(meso[row + i], mh, 12);
          }
        }
      }
    }
  }
  // 3d-b. Course landmarks: sculpt solid cliff backing massifs (e.g. Station Climb right cliff) tightly behind the
  // broken layered cliff slabs AND cap giant background domes right behind the cliff so its hard jagged dark rock
  // edge cuts cleanly against the open blue sky (matching video f0095..f0118, zero snow wall poking over the rim!).
  const landmarks = course.landmarks || [];
  for (let li = 0; li < landmarks.length; li++) {
    const lm = landmarks[li];
    if (lm.type === 'cliff' && lm.s0 !== undefined && lm.s1 !== undefined) {
      const len = course.delta(lm.s0, lm.s1);
      if (len <= 0) continue;
      const side = lm.side || 1, off = lm.offset ?? 12, cH = lm.size?.[1] || 300, cW = lm.size?.[0] || 110;
      const rxSign = side;

      // 1) Open up the pre-cliff right flank (s0 - 860 .. s0 + 180) so f0093-f0098 see open sky + forward rocky prow + summit peak!
      for (let sPre = -860; sPre <= 160; sPre += 48) {
        course.at(course.wrap(lm.s0 + sPre), f);
        const preW = sm(-860, -560, sPre) * sm(160, -40, sPre);
        if (preW <= 0.01) continue;
        const cx = f.pos.x + f.right.x * rxSign * (f.halfW + 220);
        const cz = f.pos.z + f.right.z * rxSign * (f.halfW + 220);
        const rad = 310;
        const i0 = Math.max(0, Math.floor((cx - rad + HALF) / mCell));
        const i1 = Math.min(MN - 1, Math.ceil((cx + rad + HALF) / mCell));
        const j0 = Math.max(0, Math.floor((cz - rad + HALF) / mCell));
        const j1 = Math.min(MN - 1, Math.ceil((cz + rad + HALF) / mCell));
        for (let j = j0; j <= j1; j++) {
          const wz = -HALF + (j + 0.5) * mCell, row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
          for (let i = i0; i <= i1; i++) {
            const cl = cf.clear[cRow + Math.min(CN - 1, i >> 1)];
            if (cl < 24) continue;
            const wx = -HALF + (i + 0.5) * mCell;
            const dd = Math.hypot(wx - cx, wz - cz) / rad;
            if (dd >= 1) continue;
            const cap = f.floor + 42 + cl * 0.28;
            const w = sm(1.0, 0.22, dd) * preW;
            const cur = meso[row + i];
            if (cur > cap) meso[row + i] = cur - (cur - cap) * w;
          }
        }
      }

      // 2) Sculpt solid cliff backing massif matching terrain.js's jagged broken layered cliff silhouette & cap snow domes behind it!
      const evalProfile = frac => {
        const rampIn = sm(0.0, 0.14, frac);
        const rampOut = sm(0.0, 0.03, 1.0 - frac);
        // Lower forward rocky prow (u=0.05..0.28, f0095) -> massive towering hero cliff massif (u=0.36..0.97, f0105..f0118)!
        const hero = sm(0.20, 0.44, frac) * 0.46 + 0.34;
        const prow = 0.08 * Math.sin(frac * 15.2 - 0.7) + 0.05 * Math.cos(frac * 27.4 + 1.1);
        const hFrac = Math.max(0.28, Math.min(0.88, (hero + prow) * rampIn * rampOut));
        const faceSet = 46 - 26 * sm(0.18, 0.42, frac) + 8 * Math.sin(frac * 14.0 + 0.8);
        return { h: cH * hFrac, faceSet };
      };

      const steps = Math.max(24, Math.ceil(len / 32));
      for (let k = 0; k <= steps; k++) {
        const frac = k / steps;
        course.at(lm.s0 + frac * len, f);
        const prof = evalProfile(frac);
        const innerLat = f.halfW + off + prof.faceSet;
        const cx = f.pos.x + f.right.x * rxSign * (innerLat + cW * 1.15);
        const cz = f.pos.z + f.right.z * rxSign * (innerLat + cW * 1.15);
        const rad = cW * 2.15;
        const i0 = Math.max(0, Math.floor((cx - rad + HALF) / mCell));
        const i1 = Math.min(MN - 1, Math.ceil((cx + rad + HALF) / mCell));
        const j0 = Math.max(0, Math.floor((cz - rad + HALF) / mCell));
        const j1 = Math.min(MN - 1, Math.ceil((cz + rad + HALF) / mCell));
        const rx = f.right.x * rxSign, rz = f.right.z * rxSign, tx = f.tan.x, tz = f.tan.z;
        for (let j = j0; j <= j1; j++) {
          const wz = -HALF + (j + 0.5) * mCell, row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
          for (let i = i0; i <= i1; i++) {
            const wx = -HALF + (i + 0.5) * mCell;
            const cl = cf.clear[cRow + Math.min(CN - 1, i >> 1)];
            if (cl < off + 10) continue;
            const dx = wx - f.pos.x, dz = wz - f.pos.z;
            const uAlong = Math.abs(dx * tx + dz * tz);
            if (uAlong > 76) continue;
            const lat = dx * rx + dz * rz;
            if (lat < innerLat - 12 || lat > innerLat + cW * 3.1) continue;
            const alongW = 1.0 - sm(24, 76, uAlong);
            // Solid backing wall rising steeply right behind the cliff slabs (4-14 m behind rock skin -> zero hollow gap!)
            const backCap = f.floor + Math.max(12, prof.h - 18) * (1.0 - sm(innerLat + cW * 0.75, innerLat + cW * 2.8, lat) * 0.35);
            if (lat <= innerLat + cW * 1.45) {
              const frontRise = sm(innerLat - 8, innerLat + 18, lat);
              const backFade = 1.0 - sm(innerLat + cW * 0.70, innerLat + cW * 1.45, lat);
              const mh = f.floor + Math.max(10, prof.h - 18) * frontRise * backFade * alongW * sm(off + 4, off + 20, cl);
              meso[row + i] = smax(meso[row + i], mh, 8);
            }
            // Cap tall background snow dome behind cliff so ZERO smooth white mountain rises above the dark jagged rock edge!
            const capFade = (1.0 - sm(innerLat + cW * 1.9, innerLat + cW * 3.1, lat)) * alongW;
            const cur = meso[row + i];
            if (cur > backCap && capFade > 0.01) {
              meso[row + i] = cur - (cur - backCap) * capFade;
            }
          }
        }
      }
    }
  }
  // 3d-c. Course-driven Alpine Sun/Shade Ridge Framing + Selective Sun-Corridor Relief (az = 80 deg, el = 18.6 deg):
  // 1) Cast crisp blue mountain shade over the lake's left side, the climb, the sweeper, and the canyon-exit ramp
  //    via natural jagged alpine ridges sitting on their sunward flank (strictly outside the flight corridor!).
  // 2) Keep the plateau, village finish, opening & saddle reliably sunlit via selective sun-corridor relief.
  {
    const sunAz = 80 * Math.PI / 180;
    const sunX = Math.sin(sunAz), sunZ = -Math.cos(sunAz);
    const sunTan = Math.tan(18.6 * Math.PI / 180);
    const clearTan = Math.tan(16.2 * Math.PI / 180);
    const canyonSegs = course.segments.filter(g => g.kind === 3);

    // Helper: fast natural jagged pyramidal alpine ridge peak stamped into meso strictly outside clear >= minCl
    const stampShadeRidge = (cx, cz, rad, baseFloor, peakH, minCl, fadeCl, ph) => {
      if (Math.abs(cx) > HALF - 120 || Math.abs(cz) > HALF - 120) return;
      const i0 = Math.max(0, Math.floor((cx - rad + HALF) / mCell));
      const i1 = Math.min(MN - 1, Math.ceil((cx + rad + HALF) / mCell));
      const j0 = Math.max(0, Math.floor((cz - rad + HALF) / mCell));
      const j1 = Math.min(MN - 1, Math.ceil((cz + rad + HALF) / mCell));
      const invR = 1 / rad;
      for (let j = j0; j <= j1; j++) {
        const wz = -HALF + (j + 0.5) * mCell, dz = wz - cz;
        const row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
        for (let i = i0; i <= i1; i++) {
          const ck = cRow + Math.min(CN - 1, i >> 1);
          const cl = cf.clear[ck];
          if (cl < minCl) continue;
          const wx = -HALF + (i + 0.5) * mCell, dx = wx - cx;
          const d = Math.hypot(dx, dz) * invR;
          if (d >= 1) continue;
          const t = 1 - d;
          const n1 = 1 - Math.abs(vnoiseFast(wx * 0.0042 + ph, wz * 0.0042 - ph));
          const n2 = 1 - Math.abs(vnoiseFast(wx * 0.0095 - ph, wz * 0.0095 + ph));
          const crag = 0.76 + 0.24 * n1 + 0.14 * n2;
          const mh = baseFloor + peakH * t * (0.74 + 0.26 * t) * crag * sm(minCl, fadeCl, cl);
          meso[row + i] = smax(meso[row + i], mh, 14);
        }
      }
    };

    // Part A: Natural jagged sunward ridges shading Lake left side, Climb, Sweeper & Canyon-Exit Ramp!
    for (let s = 40; s < course.length; s += 165) {
      course.at(s, f);
      const sunSide = f.right.x * sunX + f.right.z * sunZ;

      let dCanExit = 1e9, dCanAhead = 1e9;
      for (let ci2 = 0; ci2 < canyonSegs.length; ci2++) {
        const de = course.delta(canyonSegs[ci2].s1, s);
        if (de >= -40 && de < dCanExit) dCanExit = de;
        const da = course.delta(s, canyonSegs[ci2].s0);
        if (da >= 0 && da < dCanAhead) dCanAhead = da;
      }

      if (f.kind === 2 && sunSide < -0.40) {
        // Lake left side: close rugged mountain wall on the left shore casts crisp blue shade over left ~half of lake
        // while keeping the right shore & far peaks sunlit!
        const dRidge = f.halfW + 225;
        const rx = f.pos.x + sunX * dRidge, rz = f.pos.z + sunZ * dRidge;
        const needH = (dRidge - 40) * sunTan + 48;
        stampShadeRidge(rx, rz, 320, f.floor, needH, 58, 155, s * 0.0017);
      } else if (f.kind === 0 && f.tan.y > 0.015 && sunSide < -0.45) {
        // Climb (Station Climb): broad alpine massif on the sunward left casts blue shade across the climb slope
        const dRidge = f.halfW + 620;
        const rx = f.pos.x + sunX * dRidge, rz = f.pos.z + sunZ * dRidge;
        const needH = (dRidge + f.halfW * 0.45) * sunTan + 125;
        stampShadeRidge(rx, rz, 540, f.floor, needH, 115, 270, s * 0.0013 + 1.4);
      } else if ((f.kind === 1 || dCanAhead < 2400) && f.kind <= 1 && sunSide < -0.35 && dCanAhead < 2800) {
        // Sweeper & forest approach into canyon: tall interior ridge shades the sweeper snow floor (stays well outside the wooded bench!)
        const dRidge = f.halfW + 690;
        const rx = f.pos.x + sunX * dRidge, rz = f.pos.z + sunZ * dRidge;
        const needH = (dRidge + f.halfW * 0.45) * sunTan + 125;
        stampShadeRidge(rx, rz, 560, f.floor, needH, 165, 320, s * 0.0015 + 2.7);
      }
    }

    // Part B: Selective sun-corridor relief ONLY on right-sunlit plateau/village/saddle stretches
    // (NEVER shaves down Lake, Climb, Sweeper, or Ramp!)
    for (let s = 20; s < course.length; s += 45) {
      course.at(s, f);
      if (f.kind > 1) continue; // never shave lake/canyon/tunnel
      const gi = Math.round(course.wrap(s) / course.DS) % course.n;
      const sunSide = f.right.x * sunX + f.right.z * sunZ;
      if (sunSide < 0.52) continue; // keep all left-sunlit stretches (climb, bowl, sweeper) naturally shaded!
      let dCanExit = 1e9;
      for (let ci2 = 0; ci2 < canyonSegs.length; ci2++) {
        const de = course.delta(canyonSegs[ci2].s1, s);
        if (de >= -40 && de < dCanExit) dCanExit = de;
      }
      if (dCanExit < 1080) continue; // keep canyon-exit ramp shaded!
      const tightSun = tightR[gi];
      if (tightSun > 0.55) continue;
      const wSun = (1.0 - sm(0.20, 0.55, tightSun)) * sm(0.52, 0.72, sunSide) * sm(1080, 1380, dCanExit);
      if (wSun <= 0.01) continue;

      for (let d = 240; d <= 2450; d += 38) {
        const px = f.pos.x + sunX * d;
        const pz = f.pos.z + sunZ * d;
        if (Math.abs(px) > HALF - 90 || Math.abs(pz) > HALF - 90) break;
        const rad = 135 + d * 0.065;
        const i0 = Math.max(0, Math.floor((px - rad + HALF) / mCell));
        const i1 = Math.min(MN - 1, Math.ceil((px + rad + HALF) / mCell));
        const j0 = Math.max(0, Math.floor((pz - rad + HALF) / mCell));
        const j1 = Math.min(MN - 1, Math.ceil((pz + rad + HALF) / mCell));
        const baseCap = f.floor + d * clearTan - 4.0;
        for (let j = j0; j <= j1; j++) {
          const wz = -HALF + (j + 0.5) * mCell, row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
          for (let i = i0; i <= i1; i++) {
            const cur = meso[row + i];
            if (cur <= baseCap + 14.0) continue;
            const ck = cRow + Math.min(CN - 1, i >> 1);
            if (cf.clear[ck] < 95) continue;
            const nk = cf.kind[cf.idx[ck]];
            if (nk === 3 || nk === 4) continue;
            const wx = -HALF + (i + 0.5) * mCell;
            const dd = Math.hypot(wx - px, wz - pz) / rad;
            if (dd >= 1) continue;
            const w = sm(1.0, 0.25, dd) * wSun;
            const cap = baseCap + vnoiseFast(wx * 0.0028 + 1.3, wz * 0.0028 - 2.1) * 14.0;
            if (cur > cap) {
              const target = cur - (cur - cap) * w;
              meso[row + i] = Math.min(cur, target);
            }
          }
        }
      }
    }
  }
  await maybeYield(0.42);

  // 3e. Slope-following fall-line ridges & gullies (~200 m & ~80 m, strongest at crest lines) + stepped rock bands!
  const { mesoUx, mesoUz, mesoSlW, mesoBandW } = applyAlpineErosion(meso, cf, mCell);

  // 3e-b. Gentle wooded apron enforcement AFTER erosion on Valley Road right plain & Canyon approach benches (<30 deg for 60-320 m!)
  // Guarantees dense fir forest can stand right beside the corridor before the far jagged mountains / V-notch walls rise!
  for (let j = 0; j < MN; j++) {
    const row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
    const wz = -HALF + (j + 0.5) * mCell;
    for (let i = 0; i < MN; i++) {
      const ck = cRow + Math.min(CN - 1, i >> 1);
      const nearIdx = cf.idx[ck];
      const wW = cf.signedSide[ck] > 0 ? woodedR[nearIdx] : woodedL[nearIdx];
      if (wW < 15) continue;
      const cl = cf.clear[ck];
      if (cl <= 0 || cl > wW + 135) continue;
      const wx = -HALF + (i + 0.5) * mCell;
      // Gentle rolling wooded snow apron (~14-22 deg, strictly <35 deg across [0..wW]) rising smoothly into distant/V-notch walls!
      const roll = vnoiseFast(wx * 0.0055 + 1.2, wz * 0.0055 - 2.3) * 3.8;
      const maxGentle = cf.refFloor[ck] + cl * 0.25 + 4.0 + roll;
      // Full gentle clamp across the entire [0..wW+12] wooded bench/plain, ramping smoothly into the soaring alpine walls beyond!
      const blend = 1.0 - sm(wW + 12, wW + 135, cl);
      const cur = meso[row + i];
      if (cur > maxGentle) {
        meso[row + i] = cur - (cur - maxGentle) * blend;
      }
      // Attenuate 30 m high-freq gullies inside the wooded apron so slopes stay clean & forestable (<30 deg)
      mesoSlW[row + i] *= (1.0 - blend * 0.98);
      mesoBandW[row + i] *= (1.0 - blend);
    }
  }
  // Two light local smoothing passes strictly inside the wooded plain/benches so transition edges stay <32 deg!
  for (let pass = 0; pass < 2; pass++) {
    const mCopy = new Float32Array(meso);
    for (let j = 1; j < MN - 1; j++) {
      const row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
      for (let i = 1; i < MN - 1; i++) {
        const ck = cRow + Math.min(CN - 1, i >> 1);
        const nearIdx = cf.idx[ck];
        const wW = cf.signedSide[ck] > 0 ? woodedR[nearIdx] : woodedL[nearIdx];
        if (wW < 15) continue;
        const cl = cf.clear[ck];
        if (cl <= 6 || cl > wW + 58) continue;
        const k = row + i;
        const avg = (mCopy[k - 1] + mCopy[k + 1] + mCopy[k - MN] + mCopy[k + MN]) * 0.25;
        const smW = (1.0 - sm(wW * 0.85, wW + 58, cl)) * 0.68;
        meso[k] = mCopy[k] + (avg - mCopy[k]) * smW;
      }
    }
  }

  // 3f. Exact Sun-Ray Invariant Ramp Ridge Solver (post-erosion):
  //     Along sun rays (p = -x*sunZ + z*sunX, a = x*sunX + z*sunZ), K = y - a*tan(18.6 deg) is invariant!
  //     Across the Ramp, p decreases monotonically while K_snow(p) decreases gently (~20-24 deg slope), and
  //     K_cam30(p) = K_snow(p) + 30 m everywhere. Setting the eastern ridge along p to K_snow(p) + 15 m
  //     simultaneously guarantees:
  //       1) Foreground snow on the Ramp sits in cool blue mountain shade (snowDh ~ +13..+16 m > 0), AND
  //       2) The low winter sun shines cleanly unobstructed on the right from the camera (cam30Dh ~ -14 m < 0),
  //       3) The Monolith Plateau beyond the Ramp stays 100% bright sunlit!
  const rampSunZones = [];
  {
    const sunAz = 80 * Math.PI / 180;
    const sunX = Math.sin(sunAz), sunZ = -Math.cos(sunAz);
    const sunTan = Math.tan(18.6 * Math.PI / 180);
    const canyonSegs = course.segments.filter(g => g.kind === 3);
    for (const cg of canyonSegs) {
      // Sample Ramp stations along [s1 - 60 .. s1 + 1140] and build monotonic p -> (K_snow, a_course) lookup
      const stP = [], stK = [], stA = [], stD = [];
      let pMin = 1e9, pMax = -1e9, aMinAll = 1e9;
      for (let dEx = -60; dEx <= 1160; dEx += 20) {
        const s = course.wrap(cg.s1 + dEx);
        course.at(s, f);
        if (dEx > 20 && f.kind > 1) continue;
        const pC = -f.pos.x * sunZ + f.pos.z * sunX;
        const aC =  f.pos.x * sunX + f.pos.z * sunZ;
        const kSnow = f.floor - aC * sunTan;
        stP.push(pC); stK.push(kSnow); stA.push(aC); stD.push(dEx);
        if (pC < pMin) pMin = pC;
        if (pC > pMax) pMax = pC;
        if (aC < aMinAll) aMinAll = aC;
      }
      if (stP.length < 4) continue;
      rampSunZones.push({ pMin: pMin - 240, pMax: pMax + 240, aMin: aMinAll + 160, sunX, sunZ });
      // Sort ascending by p for O(log N) / linear bin interpolation
      const order = Array.from({ length: stP.length }, (_, k) => k).sort((a, b) => stP[a] - stP[b]);
      const pArr = order.map(k => stP[k]);
      const kArr = order.map(k => stK[k]);
      const aArr = order.map(k => stA[k]);
      const dArr = order.map(k => stD[k]);
      const nSt = pArr.length;

      const evalRampP = p => {
        if (p <= pArr[0]) return { k: kArr[0], a: aArr[0], dEx: dArr[0] };
        if (p >= pArr[nSt - 1]) return { k: kArr[nSt - 1], a: aArr[nSt - 1], dEx: dArr[nSt - 1] };
        let lo = 0, hi = nSt - 1;
        while (hi - lo > 1) {
          const mid = (lo + hi) >> 1;
          if (pArr[mid] <= p) lo = mid; else hi = mid;
        }
        const t = (p - pArr[lo]) / Math.max(1e-4, pArr[hi] - pArr[lo]);
        return {
          k: kArr[lo] + (kArr[hi] - kArr[lo]) * t,
          a: aArr[lo] + (aArr[hi] - aArr[lo]) * t,
          dEx: dArr[lo] + (dArr[hi] - dArr[lo]) * t,
        };
      };

      const pPadCap = 240;
      for (let j = 0; j < MN; j++) {
        const wz = -HALF + (j + 0.5) * mCell, row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
        for (let i = 0; i < MN; i++) {
          const wx = -HALF + (i + 0.5) * mCell;
          const p = -wx * sunZ + wz * sunX;
          if (p < pMin - pPadCap || p > pMax + pPadCap) continue;
          const rp = evalRampP(p);
          const a = wx * sunX + wz * sunZ;
          const along = a - rp.a;
          if (along < 190 || along > 3800) continue;

          const ck = cRow + Math.min(CN - 1, i >> 1);
          const cl = cf.clear[ck];
          if (cl < 85 || cf.kind[cf.idx[ck]] === 3) continue;

          // Fade cleanly outside Ramp's p span (keeps Monolith Plateau sunlit and neighboring peaks sharp!)
          const pIn = sm(pMin - pPadCap, pMin + 25, p) * sm(pMax + pPadCap, pMax - 25, p);
          if (pIn <= 0.005) continue;

          // 1) Strict sun-corridor cap across the entire Ramp sun view (along = 210..3800 m):
          //    keeps ALL mountains <= a*sunTan + K_snow(p) + 16.5 m -> ALWAYS >= 13.5 m below camera sun ray at up=30 m!
          const ridgeBand = sm(360, 620, along) * sm(1340, 980, along);
          const cragVar = vnoiseFast(wx * 0.0065 + 2.1, wz * 0.0065 - 1.7) * 2.2;
          // Inside the shading ridge band, cap tightly at +16.8 m; beyond/before it, cap well below (-6 m) so distant peaks stay low under the sun!
          const capOffset = ridgeBand > 0.05 ? (16.8 * ridgeBand - 6.0 * (1 - ridgeBand)) : (-6.0 - Math.max(0, along - 1200) * 0.006);
          const capY = a * sunTan + rp.k + capOffset;
          const cur = meso[row + i];
          if (cur > capY) {
            const wCap = pIn * sm(85, 145, cl) * sm(190, 290, along);
            meso[row + i] = cur - (cur - capY) * wCap;
            mesoSlW[row + i] *= (1.0 - wCap * 0.94);
            mesoBandW[row + i] *= (1.0 - wCap);
          }

          // 2) Smooth natural low shading ridge at along ~ 650..1150 m: raises meso to a*sunTan + K_snow(p) + 15.0 m!
          //    Casts crisp cool blue mountain shade across the Ramp snow while leaving the sun disc completely clear!
          const shadeFade = sm(pMin - 15, pMin + 45, p) * sm(pMax + 55, pMax - 10, p) * sm(1110, 960, rp.dEx);
          if (ridgeBand > 0.01 && shadeFade > 0.01 && cl >= 115) {
            const wLift = ridgeBand * shadeFade * sm(115, 195, cl);
            const hGoal = a * sunTan + rp.k + 15.0 + cragVar;
            const hBase = cf.refFloor[ck];
            const hLift = hBase + (hGoal - hBase) * wLift;
            if (hLift > meso[row + i]) meso[row + i] = Math.min(hLift, a * sunTan + rp.k + 16.8);
            mesoSlW[row + i] *= (1.0 - wLift * 0.94);
            mesoBandW[row + i] *= (1.0 - wLift);
          }
        }
      }
    }
  }
  const mesoFinal = meso;
  await maybeYield(0.49);

  // ---- Stage 4: Fast Separable Bicubic Upsample 1024^2 -> 4096^2 (3 m) + Rolling Corridor Snow + Exact Safety ----
  const data = new Float32Array(N * N);
  const holeData = new Uint8Array(N * N);

  const tunnels = course.segments.filter(g => g.kind === 4);
  const canyons = course.segments.filter(g => g.kind === 3);
  const flatPin = new Float32Array(course.n);
  const nearCanyon = new Uint8Array(course.n);
  for (let i = 0; i < course.n; i++) {
    const s = i * course.DS;
    let pin = course.samples.kind[i] >= 2 ? 1 : 0;
    for (let gi = 0; gi < course.gates.length; gi++) {
      const d = Math.abs(course.delta(s, course.gates[gi].s));
      if (d < 85) pin = Math.max(pin, sm(85, 28, d));
    }
    for (let si = 0; si < course.segments.length; si++) {
      const g = course.segments[si];
      if (g.kind >= 2) {
        const d0 = Math.abs(course.delta(s, g.s0)), d1 = Math.abs(course.delta(s, g.s1));
        const d = Math.min(d0, d1);
        if (d < 105) pin = Math.max(pin, sm(105, 28, d));
        if (g.kind === 3 && (course.samples.kind[i] === 3 || d < 245)) nearCanyon[i] = 1;
      }
    }
    flatPin[i] = pin;
  }
  // Pin corridor cleanly to floor near portals & tposts (not entire km-long road/village stretches!)
  for (let li = 0; li < landmarks.length; li++) {
    const lm = landmarks[li];
    if (lm.type === 'tpost' || lm.type === 'portal') {
      const span = (lm.size?.[2] || 30) * 0.5 + 48;
      const i0 = Math.floor((lm.s - span) / course.DS), i1 = Math.ceil((lm.s + span) / course.DS);
      for (let k = i0; k <= i1; k++) {
        const idx = ((k % course.n) + course.n) % course.n;
        flatPin[idx] = Math.max(flatPin[idx], 0.92);
      }
    }
  }

  const ref = { s: 0, lat: 0, absLat: 0, floor: 0, ceil: 0, halfW: 0, kind: 0, i: 0 };

  const rowW = new Float32Array(16);
  for (let s = 0; s < 4; s++) {
    const t = ((s + 0.5) * 0.25 - 0.5 + 1) % 1;
    const t2 = t * t, t3 = t2 * t;
    rowW[s * 4 + 0] = -0.5 * t + t2 - 0.5 * t3;
    rowW[s * 4 + 1] = 1.0 - 2.5 * t2 + 1.5 * t3;
    rowW[s * 4 + 2] = 0.5 * t + 2.0 * t2 - 1.5 * t3;
    rowW[s * 4 + 3] = -0.5 * t2 + 0.5 * t3;
  }

  const tmpRows = [new Float32Array(N), new Float32Array(N), new Float32Array(N), new Float32Array(N)];
  const upState = { cachedMy: -999 };

  const hx0 = new Int32Array(N), hx1 = new Int32Array(N), hx2 = new Int32Array(N), hx3 = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    const mx = Math.floor(i * 0.25 - 0.375);
    hx0[i] = mx - 1 < 0 ? 0 : mx - 1;
    hx1[i] = mx < 0 ? 0 : mx >= MN ? MN - 1 : mx;
    hx2[i] = mx + 1 >= MN ? MN - 1 : mx + 1 < 0 ? 0 : mx + 1;
    hx3[i] = mx + 2 >= MN ? MN - 1 : mx + 2;
  }

  const cfClear = cf.clear, cfRefFloor = cf.refFloor, cfIdx = cf.idx, cfKind = cf.kind;
  const hasSlope = elevSpan > 25;

  for (let j0 = 0; j0 < N; j0 += 128) {
    upsample4096Chunk(
      j0, Math.min(N, j0 + 128), course, cf, mesoFinal, mesoUx, mesoUz, mesoSlW, mesoBandW,
      hx0, hx1, hx2, hx3, rowW, tmpRows, upState,
      tunnels, canyons, flatPin, nearCanyon, tightL, tightR, hasSlope, data, holeData, ref
    );
    await maybeYield(0.49 + 0.41 * ((j0 + 128) / N));
  }

  // ---- Stage 5: Stamp sharp near-line rocky outcrops at full 3 m resolution (skip wooded aprons & Ramp sun lanes!) ----
  for (let o = 0; o < outcrops.length; o++) {
    const oc = outcrops[o], r = oc.r;
    // Never stamp tall crag outcrops inside the Ramp's sun corridor (would poke up into the low winter sun!)
    let inRampSun = false;
    for (let zi = 0; zi < rampSunZones.length; zi++) {
      const rz = rampSunZones[zi];
      const op = -oc.x * rz.sunZ + oc.z * rz.sunX;
      const oa =  oc.x * rz.sunX + oc.z * rz.sunZ;
      if (op >= rz.pMin - r && op <= rz.pMax + r && oa >= rz.aMin - r) { inRampSun = true; break; }
    }
    if (inRampSun) continue;
    const i0 = Math.max(0, Math.floor((oc.x - r + HALF) / CELL));
    const i1 = Math.min(N - 1, Math.ceil((oc.x + r + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((oc.z - r + HALF) / CELL));
    const j1 = Math.min(N - 1, Math.ceil((oc.z + r + HALF) / CELL));
    const ax = oc.ax, az = oc.az;
    for (let j = j0; j <= j1; j++) {
      const wz = -HALF + (j + 0.5) * CELL, row = j * N;
      const cRow = Math.min(CN - 1, j >> 3) * CN;
      for (let i = i0; i <= i1; i++) {
        const wx = -HALF + (i + 0.5) * CELL;
        const dx = wx - oc.x, dz = wz - oc.z;
        const u = (dx * ax + dz * az) * 0.78, v = -dx * az + dz * ax;
        const d = Math.sqrt(u * u + v * v) / r;
        if (d >= 1) continue;
        const ck = cRow + Math.min(CN - 1, i >> 3);
        const cl = cfClear[ck];
        if (cl < 26) continue;
        // Never stamp steep 45-deg rock outcrops inside wooded gentle plains/benches (<35 deg)!
        const wW = cf.signedSide[ck] > 0 ? woodedR[cfIdx[ck]] : woodedL[cfIdx[ck]];
        if (wW > 20 && cl < wW + 30) continue;
        const crag = 0.8 + 0.35 * (1 - Math.abs(vnoiseFast(wx * 0.045 + oc.phase, wz * 0.045)));
        data[row + i] += oc.h * Math.pow(1 - d * d, 1.3) * crag;
      }
    }
  }

  // ---- Stage 5b: Wind-sculpted snow drift aprons & elongated snow-rib tails around spire, boulder & needle bases ----
  for (let li = 0; li < landmarks.length; li++) {
    const lm = landmarks[li];
    if (lm.type !== 'spire' && lm.type !== 'boulder' && lm.type !== 'needle') continue;
    const [w, h] = lm.size || [24, 18];
    const rRock = w * 0.5;
    const isBigRib = lm.type === 'boulder' && lm.solid && rRock >= 20;
    const waistLift = lm.type === 'boulder' && lm.solid && h > rRock ? Math.min(13.5, (h - rRock) * 0.78) : 0;
    const driftW = isBigRib ? Math.min(18, rRock * 0.58) : Math.min(26, Math.max(10, rRock * 0.85));
    const rMax = isBigRib ? rRock * 2.25 : rRock + driftW;
    const driftH = lm.type === 'spire' ? Math.min(9.5, h * 0.11)
      : Math.max(Math.min(4.8, h * 0.18), waistLift);
    const wx0 = lm.pos.x, wz0 = lm.pos.z;
    const hdg = lm.heading ?? 0;
    const fwdX = isBigRib ? Math.sin(hdg) : 0.84;
    const fwdZ = isBigRib ? -Math.cos(hdg) : 0.54;
    const rgtX = isBigRib ? Math.cos(hdg) : -0.54;
    const rgtZ = isBigRib ? Math.sin(hdg) : 0.84;
    const i0 = Math.max(0, Math.floor((wx0 - rMax - 6 + HALF) / CELL));
    const i1 = Math.min(N - 1, Math.ceil((wx0 + rMax + 6 + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((wz0 - rMax - 6 + HALF) / CELL));
    const j1 = Math.min(N - 1, Math.ceil((wz0 + rMax + 6 + HALF) / CELL));
    for (let j = j0; j <= j1; j++) {
      const wz = -HALF + (j + 0.5) * CELL, row = j * N;
      for (let i = i0; i <= i1; i++) {
        const wx = -HALF + (i + 0.5) * CELL;
        const dx = wx - wx0, dz = wz - wz0;
        const alongW = dx * fwdX + dz * fwdZ;
        const crossW = dx * rgtX + dz * rgtZ;
        let effD;
        if (isBigRib) {
          // Elongated snow-draped ridge fore & aft along flight line (breaks round rock-pair silhouettes like f0293!)
          // Stays tight laterally toward the race line (sign(lm.lat)) so centerline |lat| <= 20 stays clear!
          const sideSign = (lm.lat ?? 0) >= 0 ? 1 : -1;
          const crossScale = crossW * sideSign < 0 ? 1.32 : 0.82;
          const alongScale = alongW < 0 ? 0.46 : 0.56;
          effD = Math.hypot(alongW * alongScale, crossW * crossScale);
        } else {
          const leeStretch = alongW > 0 ? 0.72 : 1.05;
          effD = Math.hypot(alongW * leeStretch, crossW);
        }
        const limitR = isBigRib ? rRock + driftW : rMax;
        if (effD >= limitR) continue;
        const t = effD <= rRock * 0.92 ? 1.0 : sm(limitR, rRock * 0.85, effD);
        const ripple = 0.90 + 0.16 * vnoiseFast(wx * 0.06 + li, wz * 0.06);
        data[row + i] += driftH * t * t * ripple;
      }
    }
  }

  // ---- Stage 5b2: Grade road ribbons cleanly by exact global closest polyline point (zero stepping or snow poke-through!) ----
  for (let li = 0; li < landmarks.length; li++) {
    const lm = landmarks[li];
    if (lm.type !== 'road' || !lm.path || lm.path.length < 2) continue;
    const halfRW = (lm.size?.[0] || 14) * 0.55 + 4;
    const padW = halfRW + 14;
    const pts = [];
    for (let pi = 0; pi < lm.path.length - 1; pi++) {
      const [s0, l0] = lm.path[pi], [s1, l1] = lm.path[pi + 1];
      const ds = course.delta(s0, s1);
      const steps = Math.max(2, Math.ceil(Math.abs(ds) / 14));
      for (let k = 0; k < steps; k++) {
        const t = k / steps;
        course.at(course.wrap(s0 + ds * t), f);
        const lat = l0 + (l1 - l0) * t;
        pts.push([f.pos.x + f.right.x * lat, f.floor, f.pos.z + f.right.z * lat]);
      }
    }
    const [sLast, lLast] = lm.path[lm.path.length - 1];
    course.at(course.wrap(sLast), f);
    pts.push([f.pos.x + f.right.x * lLast, f.floor, f.pos.z + f.right.z * lLast]);

    let rMinX = 1e9, rMaxX = -1e9, rMinZ = 1e9, rMaxZ = -1e9;
    for (let pi = 0; pi < pts.length; pi++) {
      if (pts[pi][0] < rMinX) rMinX = pts[pi][0];
      if (pts[pi][0] > rMaxX) rMaxX = pts[pi][0];
      if (pts[pi][2] < rMinZ) rMinZ = pts[pi][2];
      if (pts[pi][2] > rMaxZ) rMaxZ = pts[pi][2];
    }
    const bi0 = Math.max(0, Math.floor((rMinX - padW + HALF) / CELL));
    const bi1 = Math.min(N - 1, Math.ceil((rMaxX + padW + HALF) / CELL));
    const bj0 = Math.max(0, Math.floor((rMinZ - padW + HALF) / CELL));
    const bj1 = Math.min(N - 1, Math.ceil((rMaxZ + padW + HALF) / CELL));
    const bw = bi1 - bi0 + 1, bh = bj1 - bj0 + 1;
    const bestD = new Float32Array(bw * bh);
    const bestY = new Float32Array(bw * bh);
    bestD.fill(1e9);

    for (let pi = 0; pi < pts.length - 1; pi++) {
      const a = pts[pi], b = pts[pi + 1];
      const vx = b[0] - a[0], vz = b[2] - a[2];
      const segLen2 = vx * vx + vz * vz || 1;
      const i0 = Math.max(bi0, Math.floor((Math.min(a[0], b[0]) - padW + HALF) / CELL));
      const i1 = Math.min(bi1, Math.ceil((Math.max(a[0], b[0]) + padW + HALF) / CELL));
      const j0 = Math.max(bj0, Math.floor((Math.min(a[2], b[2]) - padW + HALF) / CELL));
      const j1 = Math.min(bj1, Math.ceil((Math.max(a[2], b[2]) + padW + HALF) / CELL));
      for (let j = j0; j <= j1; j++) {
        const wz = -HALF + (j + 0.5) * CELL, lRow = (j - bj0) * bw;
        for (let i = i0; i <= i1; i++) {
          const wx = -HALF + (i + 0.5) * CELL;
          const u = Math.max(0, Math.min(1, ((wx - a[0]) * vx + (wz - a[2]) * vz) / segLen2));
          const px = a[0] + vx * u, pz = a[2] + vz * u;
          const d = Math.hypot(wx - px, wz - pz);
          const lk = lRow + (i - bi0);
          if (d < padW && d < bestD[lk]) {
            bestD[lk] = d;
            bestY[lk] = a[1] + (b[1] - a[1]) * u;
          }
        }
      }
    }
    // Precompute portal plane data so road grading STOPS cleanly outside every tunnel mouth (never lowers terrain inside!)
    const portalPlanes = [];
    for (let ti = 0; ti < tunnels.length; ti++) {
      const tg = tunnels[ti];
      for (const [sp, dirIn] of [[tg.s0, 1], [tg.s1, -1]]) {
        course.at(sp, f);
        const th = Math.hypot(f.tan.x, f.tan.z) || 1;
        portalPlanes.push({ x: f.pos.x, z: f.pos.z, tx: (f.tan.x / th) * dirIn, tz: (f.tan.z / th) * dirIn, r: f.halfW + 65 });
      }
    }
    for (let j = bj0; j <= bj1; j++) {
      const wz = -HALF + (j + 0.5) * CELL, row = j * N, lRow = (j - bj0) * bw;
      for (let i = bi0; i <= bi1; i++) {
        const lk = lRow + (i - bi0);
        const d = bestD[lk];
        if (d >= padW) continue;
        let wBlend = sm(padW, halfRW, d);
        const wx = -HALF + (i + 0.5) * CELL;
        for (let pi = 0; pi < portalPlanes.length; pi++) {
          const pp = portalPlanes[pi];
          const dx = wx - pp.x, dz = wz - pp.z;
          if (dx * dx + dz * dz < pp.r * pp.r) {
            const dIn = dx * pp.tx + dz * pp.tz;
            if (dIn > -6.0) wBlend *= sm(0.5, -6.0, dIn);
          }
        }
        if (wBlend <= 1e-4) continue;
        data[row + i] = data[row + i] * (1 - wBlend) + bestY[lk] * wBlend;
      }
    }
  }

  // ---- Stage 5b3: Final post-grading tunnel portal holeTexture verification pass ----
  // Guarantees ZERO terrain curtain inside any tunnel mouth even after road grading or landmark drifts!
  for (let ti = 0; ti < tunnels.length; ti++) {
    const tg = tunnels[ti];
    for (const [sp, dirIn] of [[tg.s0, 1], [tg.s1, -1]]) {
      course.at(course.wrap(sp + dirIn * 24), f);
      const cx = f.pos.x, cz = f.pos.z, scanR = f.halfW + 90;
      const i0 = Math.max(0, Math.floor((cx - scanR + HALF) / CELL));
      const i1 = Math.min(N - 1, Math.ceil((cx + scanR + HALF) / CELL));
      const j0 = Math.max(0, Math.floor((cz - scanR + HALF) / CELL));
      const j1 = Math.min(N - 1, Math.ceil((cz + scanR + HALF) / CELL));
      for (let j = j0; j <= j1; j++) {
        const wz = -HALF + (j + 0.5) * CELL, outRow = j * N, cRow = Math.min(CN - 1, j >> 3) * CN;
        for (let i = i0; i <= i1; i++) {
          const wx = -HALF + (i + 0.5) * CELL;
          const nearIdx = cfIdx[cRow + Math.min(CN - 1, i >> 3)];
          refineCourse(course, nearIdx, wx, wz, ref);
          const d0 = course.delta(tg.s0, ref.s), d1 = course.delta(ref.s, tg.s1);
          if (d0 < -12.0 || d1 < -12.0) continue;
          const dPortal = Math.min(d0, d1);
          if (dPortal > 64.0) continue;
          const tHood = Math.max(0, Math.min(1, dPortal / 18.0));
          const rOut = dPortal <= 0.0
            ? ref.halfW + 8.5
            : (ref.halfW * 1.78 + 4.5) * (1.0 - tHood) + (ref.halfW + 4.5) * tHood;
          if (ref.absLat < rOut) {
            const yTop = (ref.ceil - ref.halfW) + Math.sqrt(Math.max(0, rOut * rOut - ref.absLat * ref.absLat));
            const hCur = data[outRow + i];
            if (hCur > ref.floor + 0.30 && hCur < yTop + 6.5) holeData[outRow + i] = 255;
          }
        }
      }
    }
  }

  const S = N / SIZE;
  function heightAt(x, z) {
    let u = (x + HALF) * S - 0.5, v = (z + HALF) * S - 0.5;
    u = u < 0 ? 0 : u > N - 1.001 ? N - 1.001 : u;
    v = v < 0 ? 0 : v > N - 1.001 ? N - 1.001 : v;
    const i = u | 0, j = v | 0, fx = u - i, fz = v - j, k = j * N + i;
    return (data[k] * (1 - fx) + data[k + 1] * fx) * (1 - fz) + (data[k + N] * (1 - fx) + data[k + N + 1] * fx) * fz;
  }
  function normalAt(x, z, out) {
    return out.set(heightAt(x - 3, z) - heightAt(x + 3, z), 6, heightAt(x, z - 3) - heightAt(x, z + 3)).normalize();
  }

  // ---- Stage 6: Slope-verified 3D Snow-Capped Granite Boulders + Corridor Stones & Rock Ribs ----
  const lmKeepOut = [];
  for (let li = 0; li < landmarks.length; li++) {
    const lm = landmarks[li];
    if (lm.type === 'cliff' || lm.type === 'cablecar') continue;
    if (lm.type === 'road' && lm.path?.length >= 2) {
      const rw = (lm.size?.[0] || 14) * 0.5 + 14;
      for (let pi = 0; pi < lm.path.length - 1; pi++) {
        const [s0, l0] = lm.path[pi], [s1, l1] = lm.path[pi + 1];
        const segLen = Math.max(1, Math.abs(course.delta(s0, s1)));
        const steps = Math.max(2, Math.ceil(segLen / 18));
        for (let k = 0; k <= steps; k++) {
          const t = k / steps;
          course.at(s0 + course.delta(s0, s1) * t, f);
          const lat = l0 + (l1 - l0) * t;
          lmKeepOut.push([f.pos.x + f.right.x * lat, f.pos.z + f.right.z * lat, rw * rw]);
        }
      }
      continue;
    }
    const rad = Math.max(lm.size?.[0] || 20, lm.size?.[2] || 20) * 0.55 + 14;
    lmKeepOut.push([lm.pos.x, lm.pos.z, rad * rad]);
  }
  const nearLandmark = (x, z, extraR) => {
    for (let li = 0; li < lmKeepOut.length; li++) {
      const m = lmKeepOut[li], dx = x - m[0], dz = z - m[1];
      const rr = Math.sqrt(m[2]) + extraR;
      if (dx * dx + dz * dz < rr * rr) return true;
    }
    return false;
  };

  // Stage 5c: Sharp wind-scoured dark rocky snow-ribs poking cleanly through the snow on open/forest stretches
  // (steeper narrow crest exposes dark fractured rock seams through speed blur like video f0105; safe outside centerline & roads!)
  let ribSeed = 44129;
  const rbrnd = () => (ribSeed = (ribSeed * 16807) % 2147483647) / 2147483647;
  for (let s = 35; s < course.length - 35; s += 38) {
    course.at(s, f);
    if (f.kind > 1) continue;
    const gi = Math.round(course.wrap(s) / course.DS) % course.n;
    if (flatPin[gi] > 0.35) continue;
    if (rbrnd() > 0.76) continue;
    const side = rbrnd() < 0.5 ? -1 : 1;
    const latAbs = 28 + rbrnd() * Math.max(26, f.halfW - 22);
    const lat = side * latAbs;
    const rx = f.pos.x + f.right.x * lat;
    const rz = f.pos.z + f.right.z * lat;
    if (Math.abs(rx) > HALF - 60 || Math.abs(rz) > HALF - 60) continue;
    if (nearLandmark(rx, rz, 28)) continue;
    // Narrower steeper ridge (flank slope ~33-42 deg -> exposes genuine dark rock band in ALPINE_SHADE_GLSL!)
    const outerBoost = sm(f.halfW * 0.72, f.halfW + 18, latAbs);
    const ribH = 3.2 + rbrnd() * 1.6 + outerBoost * 2.2; // <= 4.8 m inside corridor, up to 7 m along outer flanks
    const ribLen = 18 + rbrnd() * 24; // 18-42 m long rock seam large enough to read cleanly through speed blur!
    const ribW = 6.5 + rbrnd() * 4.5;
    const hdg = Math.atan2(f.tan.x, -f.tan.z) + (rbrnd() - 0.5) * 0.85;
    const ax = Math.sin(hdg), az = -Math.cos(hdg);
    const scanR = ribLen + 6;
    const i0 = Math.max(0, Math.floor((rx - scanR + HALF) / CELL));
    const i1 = Math.min(N - 1, Math.ceil((rx + scanR + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((rz - scanR + HALF) / CELL));
    const j1 = Math.min(N - 1, Math.ceil((rz + scanR + HALF) / CELL));
    for (let j = j0; j <= j1; j++) {
      const wz = -HALF + (j + 0.5) * CELL, row = j * N;
      for (let i = i0; i <= i1; i++) {
        const wx = -HALF + (i + 0.5) * CELL;
        const dx = wx - rx, dz = wz - rz;
        const u = (dx * ax + dz * az) / ribLen;
        const v = (-dx * az + dz * ax) / ribW;
        const d2 = u * u + v * v;
        if (d2 >= 1) continue;
        const sharp = Math.pow(1 - Math.sqrt(d2), 1.15) * (0.86 + 0.26 * (1 - Math.abs(vnoiseFast(wx * 0.08, wz * 0.08))));
        data[row + i] += ribH * sharp;
      }
    }
  }

  const boulders = [];
  let bSeed = 88213;
  const brnd = () => (bSeed = (bSeed * 16807) % 2147483647) / 2147483647;
  const bNorm = new THREE.Vector3();
  for (let s = 25; s < course.length - 25; s += 16) {
    course.at(s, f);
    if (f.kind > 1) continue;
    for (const side of [-1, 1]) {
      if (brnd() > 0.60) continue;
      const big = brnd() < 0.24;
      const r = big ? (14 + brnd() * 20) : (3.4 + brnd() * 6.5);
      const off = f.halfW + (big ? 24 + r : 14 + r) + brnd() * brnd() * (big ? 350 : 260);
      const bx = f.pos.x + f.right.x * side * off + (brnd() - 0.5) * 16;
      const bz = f.pos.z + f.right.z * side * off + (brnd() - 0.5) * 16;
      if (Math.abs(bx) > HALF - 80 || Math.abs(bz) > HALF - 80) continue;
      if (sampleCoarse(cf.clear, bx, bz) < r + 15) continue;
      if (nearLandmark(bx, bz, r)) continue;
      const ci = Math.max(0, Math.min(CN - 1, Math.floor((bx + HALF) / cf.cell)));
      const cj = Math.max(0, Math.min(CN - 1, Math.floor((bz + HALF) / cf.cell)));
      const ck = cj * CN + ci;
      if (cfKind[cfIdx[ck]] > 1) continue;

      const hc = heightAt(bx, bz);
      if (Math.abs(hc - cfRefFloor[ck]) > 65) continue;
      normalAt(bx, bz, bNorm);
      if (bNorm.y < 0.925) continue;
      const minFoot = Math.min(
        hc,
        heightAt(bx + r * 0.75, bz), heightAt(bx - r * 0.75, bz),
        heightAt(bx, bz + r * 0.75), heightAt(bx, bz - r * 0.75)
      );
      if (hc - minFoot > r * 0.34) continue;
      const bh = r * (big ? (0.72 + brnd() * 0.44) : (0.50 + brnd() * 0.38));
      boulders.push({ x: bx, y: minFoot + bh * 0.08, z: bz, r, h: bh, rot: brnd() * 6.283, big: big ? 1 : 0 });
    }
  }
  // Stage 6b: Single dark angular rock outcrops & scatter across open/forest snow floors (large enough to show cleanly
  // through speed blur on Climb, Sweeper & Canyon Approach, while staying low & safe under the flight line!)
  for (let s = 30; s < course.length - 30; s += 26) {
    course.at(s, f);
    if (f.kind > 1) continue;
    const gi = Math.round(course.wrap(s) / course.DS) % course.n;
    if (flatPin[gi] > 0.42) continue;
    if (brnd() > 0.78) continue;
    const side = brnd() < 0.5 ? -1 : 1;
    const latAbs = 20 + brnd() * Math.max(24, f.halfW - 18);
    const cx0 = f.pos.x + f.right.x * side * latAbs;
    const cz0 = f.pos.z + f.right.z * side * latAbs;
    if (nearLandmark(cx0, cz0, 18)) continue;
    const nRocks = 1 + Math.floor(brnd() * 2);
    for (let k = 0; k < nRocks; k++) {
      const bx = cx0 + (brnd() - 0.5) * 24;
      const bz = cz0 + (brnd() - 0.5) * 24;
      if (Math.abs(bx) > HALF - 60 || Math.abs(bz) > HALF - 60) continue;
      if (nearLandmark(bx, bz, 12)) continue;
      const hc = heightAt(bx, bz);
      const isOuter = latAbs > f.halfW * 0.55;
      const r = isOuter ? (4.6 + brnd() * 5.8) : (4.2 + brnd() * 4.4);
      const bh = isOuter ? Math.min(4.8, r * (0.44 + brnd() * 0.26)) : Math.min(3.4, r * (0.36 + brnd() * 0.22));
      boulders.push({ x: bx, y: hc - bh * 0.22, z: bz, r, h: bh, rot: brnd() * 6.283, big: 0 });
    }
  }
  await maybeYield(0.98);

  const holeTexture = new THREE.DataTexture(holeData, N, N, THREE.RedFormat, THREE.UnsignedByteType);
  holeTexture.minFilter = THREE.LinearFilter;
  holeTexture.magFilter = THREE.LinearFilter;
  holeTexture.wrapS = THREE.ClampToEdgeWrapping;
  holeTexture.wrapT = THREE.ClampToEdgeWrapping;
  holeTexture.generateMipmaps = false;
  holeTexture.needsUpdate = true;

  let minH = Infinity, maxH = -Infinity;
  for (let k = 0; k < N * N; k += 17) {
    const v = data[k];
    if (v < minH) minH = v;
    if (v > maxH) maxH = v;
  }

  progress?.(1);
  return {
    SIZE, N, data, heightAt, normalAt, groundAt: heightAt, holeTexture,
    courseField: cf,
    boulders,
    minH,
    maxH,
    refineCourse: (seedIdx, x, z, out) => refineCourse(course, seedIdx, x, z, out),
  };
}
