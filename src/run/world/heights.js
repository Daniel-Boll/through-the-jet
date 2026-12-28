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
const GULLY_TILE = new Float32Array(256 * 256);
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

      // Strongly warped, asymmetric branching couloir tile (sparse broad unbroken faces + varied diagonal couloirs!)
      const u0 = i / 256, v0 = j / 256;
      const wA = pn(u0 * 3.0 + 1.3, v0 * 3.0 - 0.8, 3);
      const wB = pn(u0 * 3.0 - 2.1, v0 * 3.0 + 3.4, 3);
      const wx = u0 * 6.0 + wA * 1.85 + pn(u0 * 5.0 + 0.5, v0 * 5.0 + 1.7, 5) * 0.65;
      const wz = v0 * 6.0 + wB * 1.85 + pn(u0 * 5.0 - 1.9, v0 * 5.0 - 0.6, 5) * 0.65;
      const r1 = 1.0 - Math.abs(pn(wx, wz, 6));
      const r2 = 1.0 - Math.abs(pn(wx * 1.45 + wz * 0.72 + 3.7, wz * 1.45 - wx * 0.72 - 2.1, 11));
      const breakRaw = pn(u0 * 3.0 + 4.2, v0 * 3.0 - 2.9, 3) * 0.65 + pn(u0 * 5.0 - 1.4, v0 * 5.0 + 2.3, 5) * 0.35;
      const breakMask = Math.max(0, Math.min(1, (breakRaw + 0.18) * 1.25));
      GULLY_TILE[(j << 8) | i] = (r1 * r1 * r1 * 0.64 + r2 * r2 * 0.36) * breakMask;
    }
  }
})();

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

  // 1. Course-framing serrated sawtooth spire rows (respects high ridge overlooks vs valley walls!)
  for (let s = 140; s < course.length - 140; s += 290) {
    course.at(s, f);
    const isForest = f.kind === 1, isLake = f.kind === 2, isCanyon = f.kind === 3, isTunnel = f.kind === 4;
    const relAlt = elevSpan > 90 ? (f.floor - cf.minFloor) / elevSpan : 0; // 0 = valley/lake, 1 = high summit crest
    const sideWave = Math.sin(s * 0.00145 + 0.6);

    for (const side of [-1, 1]) {
      // On high climbing ridges/summits (relAlt > 0.55, e.g. Gate 4 climb!), keep the right flank as a dramatic
      // stratified cliff wall (+1) and open the left flank (-1) into a sweeping glacial valley overlook (map.md Sec 1.4)!
      const isHighRidge = relAlt > 0.52 && f.kind === 0;
      const dominant = isHighRidge ? (side > 0) : (side * sideWave > -0.15);
      const keepProb = isCanyon ? 0.90 : isTunnel ? 0.72 : isHighRidge ? (dominant ? 0.88 : 0.14) : (dominant ? 0.78 : 0.44);
      if (rnd() > keepProb) continue;

      let baseOff;
      if (isCanyon) baseOff = 200 + rnd() * 230;
      else if (isTunnel) baseOff = 250 + rnd() * 320;
      else if (isLake) baseOff = dominant ? (360 + rnd() * 320) : (520 + rnd() * 420);
      else if (isForest) baseOff = dominant ? (370 + rnd() * 290) : (560 + rnd() * 420);
      else if (isHighRidge && dominant) baseOff = 185 + rnd() * 190; // towering summit rock cliff right beside climb!
      else baseOff = dominant ? (220 + rnd() * 280) : (480 + rnd() * 400);

      const lat = side * (f.halfW + baseOff);
      const cx = f.pos.x + f.right.x * lat;
      const cz = f.pos.z + f.right.z * lat;
      const cl = minClearance(cx, cz);
      const radius = 310 + rnd() * 210;
      const lakePad = isLake ? 190 : isForest ? 155 : 65;
      if (cl < radius * 0.62 + lakePad) continue;

      const mainH = (230 + rnd() * 260 + (dominant ? 105 : 35)) * (isCanyon ? 1.12 : isHighRidge ? 0.88 : 1.0);
      const ridgeAng = Math.atan2(f.tan.z, f.tan.x) + (rnd() - 0.5) * 0.80;
      const rx = Math.cos(ridgeAng), rz = Math.sin(ridgeAng);
      const teeth = 3 + ((rnd() * 3) | 0);
      for (let t = 0; t < teeth; t++) {
        const u = (t - (teeth - 1) * 0.5);
        const step = (0.34 + rnd() * 0.22) * radius;
        const tx = cx + rx * u * step + (rnd() - 0.5) * 75;
        const tz = cz + rz * u * step + (rnd() - 0.5) * 75;
        const tr = radius * (0.64 + (1 - Math.abs(u) * 0.22) * 0.36) * (0.85 + rnd() * 0.30);
        const tcl = minClearance(tx, tz);
        if (tcl < tr * 0.54 + lakePad) continue;
        const th = Math.min(tr * (0.88 + rnd() * 0.34), mainH * (t === (teeth >> 1) ? 1.0 : 0.62 + rnd() * 0.38));
        nearRidges.push({
          x: tx, z: tz, h: th, r: tr,
          phase: rnd() * 6.283,
          ax: rx, az: rz,
          stretch: 1.45 + rnd() * 0.85,
          tilt: (rnd() - 0.5) * 0.55,
        });
      }
    }
  }

  // 2. Massive majestic outer & interior alpine massifs (stamped fast on 512x512!)
  for (let i = 0; i < 190; i++) {
    const x = (rnd() - 0.5) * (SIZE - 800);
    const z = (rnd() - 0.5) * (SIZE - 800);
    const r = 420 + rnd() * 580;
    const cl = minClearance(x, z);
    if (cl < r * 0.68 + 280) continue;
    const h = Math.min(r * 1.12, 380 + rnd() * 560 * Math.min(1.25, cl / 1100));
    const ang = rnd() * Math.PI;
    farMassifs.push({
      x, z, h, r,
      phase: rnd() * 6.283,
      ax: Math.cos(ang), az: Math.sin(ang),
      stretch: 1.35 + rnd() * 0.90,
      tilt: (rnd() - 0.5) * 0.60,
    });
  }

  // 3. Dramatic punctuated near-line rock outcrops / monolith spires (like f0284, f0296, one.png!)
  for (let s = 120; s < course.length - 120; s += 200) {
    course.at(s, f);
    if (f.kind > 1) continue;
    if (rnd() > 0.72) continue;
    const side = rnd() < 0.5 ? -1 : 1;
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

// Fast algebraic jagged cathedral-ridge peak stamp (serrated multi-prong crests, ZERO smooth bullet tips!)
function stampPeaks(grid, GN, gCell, peaks, cf, minCl, fadeCl, smoothK) {
  const cfClear = cf.clear, cfFloor = cf.refFloor, shift = GN === CN ? 0 : 1;
  for (let s = 0; s < peaks.length; s++) {
    const sp = peaks[s];
    const rMax = sp.r * sp.stretch * 1.05;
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
        const v = v0 * (v0 * tilt > 0 ? 1.38 : 0.84);

        const n1 = vnoiseFast(wx * 0.0052 + ph, wz * 0.0052 - ph);
        const n2 = vnoiseFast(wx * 0.0135 - ph, wz * 0.0135 + ph);
        const au = u < 0 ? -u : u, av = v < 0 ? -v : v;
        const eu = Math.sqrt(u * u + v * v);
        const diam = (au * 0.72 + av * 0.92);
        const d = (eu * 0.58 + diam * 0.42 + n1 * sp.r * 0.22) * invR;
        if (d >= 1.0) continue;

        const ck = cRow + Math.min(CN - 1, i >> shift);
        const cl = cfClear[ck];
        if (cl < minCl) continue;

        const t = 1.0 - d;
        const tooth = 0.72 + 0.28 * (1.0 - Math.abs(vnoiseFast(u * 0.012 + ph, v * 0.0055 - ph)));
        const crag2 = 0.84 + 0.26 * (1.0 - Math.abs(n2));
        const env = t * Math.sqrt(t);
        const crestCut = t > 0.65 ? (1.0 - (t - 0.65) * 0.35 * (0.5 + 0.5 * vnoiseFast(wx * 0.018 + ph, wz * 0.018))) : 1.0;
        const spireH = sp.h * env * tooth * crag2 * crestCut * sm(minCl, fadeCl, cl);
        const target = cfFloor[ck] + spireH;
        grid[row + i] = smax(grid[row + i], target, smoothK);
      }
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
  // Course-driven valley wall tightness (0 = open alpine valley, 1 = steep mountain walls close to halfW):
  // automatically tightens approaching tunnels (f0020), approaching canyons (f0172/f0182), and beside cliff landmarks (f0106 right)!
  const tightL = new Float32Array(course.n);
  const tightR = new Float32Array(course.n);
  for (let i = 0; i < course.n; i++) {
    const s = i * course.DS;
    let tl = 0, tr = 0;
    for (let si = 0; si < course.segments.length; si++) {
      const seg = course.segments[si];
      if (seg.kind === 4) {
        // Funnel into tunnel portal mountain wall (tight right through f0020 & f0036!)
        const dAhead = course.delta(s, seg.s0);
        if (dAhead > -80 && dAhead < 2200) {
          const w = sm(2200, 620, dAhead) * sm(-80, 20, dAhead);
          tl = Math.max(tl, w * 0.95);
          tr = Math.max(tr, w * 0.95);
        }
      } else if (seg.kind === 3) {
        // Funnel both sides tightly into canyon entrance massif (f0172, f0182!)
        const dAhead = course.delta(s, seg.s0);
        if (dAhead > -120 && dAhead < 2350) {
          const w = sm(2350, 720, dAhead) * sm(-120, 40, dAhead);
          tl = Math.max(tl, w);
          tr = Math.max(tr, w);
        }
        // Also gentle canyon exit walls
        const dExit = course.delta(seg.s1, s);
        if (dExit > -60 && dExit < 650) {
          const w = sm(650, 80, dExit) * 0.65;
          tl = Math.max(tl, w);
          tr = Math.max(tr, w);
        }
      }
    }
    tightL[i] = tl;
    tightR[i] = tr;
  }
  const landmarks0 = course.landmarks || [];
  for (let li = 0; li < landmarks0.length; li++) {
    const lm = landmarks0[li];
    if (lm.type === 'cliff' && lm.s0 !== undefined && lm.s1 !== undefined) {
      const len = course.delta(lm.s0, lm.s1);
      if (len <= 0) continue;
      const arr = (lm.side || 1) > 0 ? tightR : tightL;
      const i0 = Math.floor((lm.s0 - 320) / course.DS), i1 = Math.ceil((lm.s1 + 280) / course.DS);
      for (let k = i0; k <= i1; k++) {
        const idx = ((k % course.n) + course.n) % course.n;
        const s = idx * course.DS;
        const d0 = course.delta(lm.s0, s), d1 = course.delta(s, lm.s1);
        const w = sm(-320, 120, d0) * sm(-280, 120, d1);
        if (w > arr[idx]) arr[idx] = w;
      }
    }
  }

  const macro = new Float32Array(CN * CN);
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
      const sideBias = cf.signedSide[ck] * Math.sin(sAlong * 0.00145 + 0.6);
      const openPad = sideBias < 0 ? 185 * (1 - tight) : 0;

      // On high climbing ridges/summits (relAlt > 0.52), open a dramatic downward glacial-valley overlook
      // on the left flank (cf.signedSide < 0) while raising a towering rock wall on the right!
      let valleyDrop = 0;
      if (elevSpan > 90 && nearKind === 0 && relAlt > 0.45 && cf.signedSide[ck] < 0 && cl > 30 && tight < 0.5) {
        valleyDrop = sm(30, 560, cl) * sm(0.45, 0.92, relAlt) * Math.min(260, elevSpan * 0.45) * (1 - tight * 2);
      }

      let env = 0;
      if (nearKind === 2) {
        env = sm(105, 290, cl) * 0.05 + sm(245, 920, cl) * 0.95;
      } else if (nearKind === 1) {
        const looseEnv = sm(12, 340, cl) * 0.055 + sm(315 + openPad, 990 + openPad, cl) * 0.945;
        const tightEnv = sm(8, 125, cl) * 0.28 + sm(68, 390, cl) * 0.72;
        env = looseEnv * (1 - tight) + tightEnv * tight;
      } else if (nearKind === 3) {
        env = 0.24 * sm(8, 115, cl) + 0.76 * sm(95, 580, cl);
      } else {
        const dropDamp = valleyDrop > 5 ? 0.35 : 1.0;
        const looseEnv = (sm(14, 260 + openPad * 0.5, cl) * 0.095 + sm(225 + openPad, 880 + openPad, cl) * 0.905) * dropDamp;
        const tightEnv = sm(8, 120, cl) * 0.32 + sm(65, 380, cl) * 0.68;
        env = looseEnv * (1 - tight) + tightEnv * tight;
      }

      let h = -valleyDrop;
      if (env > 0.001) {
        const wx = x * 0.00044 + fbm3(x * 0.00028 + 4.1, z * 0.00028 - 2.3) * 0.68;
        const wz = z * 0.00044 + fbm3(x * 0.00028 - 5.7, z * 0.00028 + 6.4) * 0.68;
        const r1 = ridged4(wx, wz);
        const r2 = ridged4(wx * 2.1 + 9.3, wz * 2.1 - 4.8);
        const saddle = 0.42 + 0.58 * (vnoiseFast(x * 0.00034 + 11.2, z * 0.00034 + 3.8) * 0.5 + 0.5);
        h += (r1 * 430 + r2 * 145) * Math.max(0.28, saddle) * env;
        // Close sculpted valley wall buttresses right outside halfW where tight > 0 (never inside halfW!)
        if (tight > 0.05 && cl > 10 && nearKind <= 1) {
          const wallRise = sm(10, 195, cl) * tight;
          const buttress = 0.55 + 0.45 * ridged4(x * 0.0019 + 2.3, z * 0.0019 - 3.7);
          h += (150 + 180 * buttress) * wallRise;
        }
      }
      if (cl > 8 && nearKind !== 2 && nearKind !== 3 && valleyDrop < 15) {
        const und = (fbm3(x * 0.0018 + 1.5, z * 0.0018 - 3.2) + 0.42) * 30;
        if (und > 0) h += und * sm(8, 175, cl) * (1 - 0.55 * env);
      }

      macro[ck] = base + h;
    }
    if ((j & 63) === 63) await maybeYield(0.11 + 0.12 * (j / CN));
  }

  stampPeaks(macro, CN, cf.cell, farMassifs, cf, 140, 320, 62);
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

  stampPeaks(meso, MN, mCell, nearRidges, cf, 50, 210, 48);
  await maybeYield(0.36);

  // 3c. Tunnel massif: sculpted mountain massif sitting cleanly ABOVE every tunnel segment,
  // ramping back gradually from each portal so the portal cuts into a natural sloped alpine hillside (f0036!)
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
      const ridgeH = (f.ceil - f.floor) * (0.42 + 0.65 * browRamp) + 12 + (155 + 195 * Math.pow(arch, 0.75)) * portalRamp;
      const rad = 165 + 290 * Math.max(0.28, portalRamp * arch);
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
          const crag = 0.84 + 0.28 * (1 - Math.abs(vnoiseFast(wx * 0.0068, wz * 0.0068)));
          const mh = f.floor + ridgeH * Math.pow(1 - d * d, 1.32) * crag;
          meso[row + i] = smax(meso[row + i], mh, 38);
        }
      }
    }
  }

  // 3d. Canyon Mountain Massif: the canyon cuts deep into a real alpine mountain along its ENTIRE length
  // (reaches >= ceil(s) within ~40 m outside halfW and rises into broad natural mountain ridges behind it!)
  for (const seg of course.segments) {
    if (seg.kind !== 3) continue;
    const len = seg.s1 - seg.s0;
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
        const sRidge = 1.0 - Math.abs(vnoiseFast(s * 0.0055 - side * 4.2, s * 0.0019));
        // Primary mountain massif rising organically behind the canyon rim (jagged alpine ridges, not rounded domes!)
        const coreOff = f.halfW + mouthFlare + 225 + sNoise * 65;
        const cx = f.pos.x + f.right.x * side * coreOff;
        const cz = f.pos.z + f.right.z * side * coreOff;
        const rad = 430 + sRidge * 140;
        const mouthScale = 0.62 + 0.38 * sm(0, 320, dIn);
        const peakLift = (canyonH * (1.02 + 0.38 * sRidge) + 55 + 115 * sRidge) * endFade * mouthScale;

        const i0 = Math.max(0, Math.floor((cx - rad + HALF) / mCell));
        const i1 = Math.min(MN - 1, Math.ceil((cx + rad + HALF) / mCell));
        const j0 = Math.max(0, Math.floor((cz - rad + HALF) / mCell));
        const j1 = Math.min(MN - 1, Math.ceil((cz + rad + HALF) / mCell));
        for (let j = j0; j <= j1; j++) {
          const wz = -HALF + (j + 0.5) * mCell, row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
          for (let i = i0; i <= i1; i++) {
            const wx = -HALF + (i + 0.5) * mCell;
            const cl = cf.clear[cRow + Math.min(CN - 1, i >> 1)];
            if (cl < 22) continue;
            const d = Math.hypot(wx - cx, wz - cz) / rad;
            if (d >= 1) continue;
            // Jagged ridged alpine silhouette instead of round dome
            const arete = 0.66 + 0.48 * ridged4(wx * 0.0024 + side * 1.9, wz * 0.0024 - 1.3);
            const prof = Math.pow(1 - d * d, 1.48);
            const rimReach = sm(22, 66, cl);
            const mh = f.floor + peakLift * prof * arete * rimReach;
            meso[row + i] = smax(meso[row + i], mh, 42);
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
        const shH = (canyonH * 1.06 + 18 + 26 * sRidge) * endFade;
        for (let j = sj0; j <= sj1; j++) {
          const wz = -HALF + (j + 0.5) * mCell, row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
          for (let i = si0; i <= si1; i++) {
            const wx = -HALF + (i + 0.5) * mCell;
            const cl = cf.clear[cRow + Math.min(CN - 1, i >> 1)];
            if (cl < 20) continue;
            const d = Math.hypot(wx - sx, wz - sz) / sRad;
            if (d >= 1) continue;
            const crag = 0.88 + 0.22 * (1 - Math.abs(vnoiseFast(wx * 0.007, wz * 0.007)));
            const mh = f.floor + shH * Math.pow(1 - d * d, 1.15) * crag * sm(20, 58, cl);
            meso[row + i] = smax(meso[row + i], mh, 28);
          }
        }
      }
    }
  }
  // 3d-b. Course landmarks: sculpt dedicated cliff walls (e.g. Station Climb right cliff) & grade village/road terraces
  const landmarks = course.landmarks || [];
  for (let li = 0; li < landmarks.length; li++) {
    const lm = landmarks[li];
    if (lm.type === 'cliff' && lm.s0 !== undefined && lm.s1 !== undefined) {
      const len = course.delta(lm.s0, lm.s1);
      if (len <= 0) continue;
      const steps = Math.max(8, Math.ceil(len / 45));
      const side = lm.side || 1, off = lm.offset ?? 15, cH = lm.size?.[1] || 280, cW = lm.size?.[0] || 110;
      for (let k = 0; k <= steps; k++) {
        const frac = k / steps;
        course.at(lm.s0 + frac * len, f);
        const endT = sm(0.0, 0.14, frac) * sm(0.0, 0.14, 1 - frac);
        // Broad asymmetric geological headlands & deep irregular snow recesses (zero periodic comb bumps!)
        const massVar = 0.62 + 0.50 * (vnoiseFast(frac * 2.1 + 1.4, li * 2.7) * 0.5 + 0.5)
          + 0.22 * vnoiseFast(frac * 4.3 - 3.1, li * 4.3 + 0.9);
        const setVar = vnoiseFast(frac * 2.9 - 2.2, li * 1.9 + 5.1) * 58.0;
        const cx = f.pos.x + f.right.x * side * (f.halfW + off + cW * 1.02 + setVar);
        const cz = f.pos.z + f.right.z * side * (f.halfW + off + cW * 1.02 + setVar);
        const rad = cW * (1.55 + 0.45 * (vnoiseFast(frac * 2.6 + 6.2, 1.3) * 0.5 + 0.5));
        const i0 = Math.max(0, Math.floor((cx - rad + HALF) / mCell));
        const i1 = Math.min(MN - 1, Math.ceil((cx + rad + HALF) / mCell));
        const j0 = Math.max(0, Math.floor((cz - rad + HALF) / mCell));
        const j1 = Math.min(MN - 1, Math.ceil((cz + rad + HALF) / mCell));
        for (let j = j0; j <= j1; j++) {
          const wz = -HALF + (j + 0.5) * mCell, row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN;
          for (let i = i0; i <= i1; i++) {
            const wx = -HALF + (i + 0.5) * mCell;
            const cl = cf.clear[cRow + Math.min(CN - 1, i >> 1)];
            if (cl < off) continue;
            const d = Math.hypot(wx - cx, wz - cz) / rad;
            if (d >= 1) continue;
            const crag = 0.82 + 0.30 * (1 - Math.abs(vnoiseFast(wx * 0.0075 + wz * 0.0025, wz * 0.0075 - wx * 0.0025)));
            const mh = f.floor + cH * massVar * endT * Math.pow(1 - d * d, 0.95) * crag * sm(off, off + 65, cl);
            meso[row + i] = smax(meso[row + i], mh, 32);
          }
        }
      }
    }
  }
  // 3d-c. Sun-corridor saddle relief (az = 80 deg, el = 18.6 deg):
  // Lower distant sunward ridges that blanket open/forest/lake stretches in blue shade (e.g. lake, climbs, plateau),
  // while keeping close canyon/tunnel walls, landmarks, and the forward/opposite mountain skylines towering & crisp!
  {
    const sunAz = 80 * Math.PI / 180;
    const sunX = Math.sin(sunAz), sunZ = -Math.cos(sunAz);
    const clearTan = Math.tan(16.2 * Math.PI / 180);
    for (let s = 20; s < course.length; s += 45) {
      course.at(s, f);
      if (f.kind > 2) continue;
      const gi = Math.round(course.wrap(s) / course.DS) % course.n;
      const sunSide = f.right.x * sunX + f.right.z * sunZ;
      const tightSun = sunSide >= 0 ? tightR[gi] : tightL[gi];
      if (tightSun > 0.55) continue;
      const wSun = 1.0 - sm(0.20, 0.55, tightSun);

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

  // 3e. Fast table-driven dendritic erosion couloirs + strata ledges + high crag breakup + 2 talus passes
  const meso2 = new Float32Array(meso);
  for (let j = 1; j < MN - 1; j++) {
    const row = j * MN, cRow = Math.min(CN - 1, j >> 1) * CN, gRow = (j & 255) << 8;
    for (let i = 1; i < MN - 1; i++) {
      const k = row + i, h = meso[k];
      const gx = (meso[k + 1] - meso[k - 1]) * (0.5 / mCell);
      const gz = (meso[k + MN] - meso[k - MN]) * (0.5 / mCell);
      const slope2 = gx * gx + gz * gz;
      if (slope2 < 0.08) continue;

      const ck = cRow + Math.min(CN - 1, i >> 1);
      const cl = cf.clear[ck];
      if (cl < 45) continue;
      const slope = Math.sqrt(slope2);
      const wx = -HALF + (i + 0.5) * mCell;
      const wz = -HALF + (j + 0.5) * mCell;
      // Patchy aperiodic couloirs with strong varied lean: broad unbroken rock faces alternate with deep branching chutes!
      const leanShift = Math.round((h - cf.refFloor[ck]) * 0.14 * vnoiseFast(wx * 0.0009 + 3.1, wz * 0.0009 - 1.7));
      const gi = (i + leanShift) & 255;
      const gj = (j - (leanShift >> 1)) & 255;
      const gully = GULLY_TILE[(gj << 8) | gi];
      const gullyPatch = sm(-0.12, 0.52, vnoiseFast(wx * 0.00105 - 2.3, wz * 0.00105 + 4.7));
      const gullyVar = gullyPatch * (0.65 + 0.85 * (vnoiseFast(wx * 0.0022 + 5.1, wz * 0.0022 - 1.4) * 0.5 + 0.5));
      const strata = Math.sin(h * 0.072 + FINE_TILE[gRow | (i & 255)] * 2.9 + wx * 0.0025 - wz * 0.0018) * 1.8;
      const steepMask = sm(0.28, 0.95, slope) * sm(45, 140, cl);
      const elev = h - cf.refFloor[ck];
      const highCrag = elev > 180 ? (1.0 - Math.abs(FINE_TILE[gRow | (i & 255)])) * 14.0 * sm(180, 420, elev) : 0;
      meso2[k] = h - gully * gullyVar * 21.0 * steepMask + strata * sm(0.58, 1.35, slope) * sm(50, 140, cl) + highCrag;
    }
  }

  for (let p = 0; p < 2; p++) {
    const src = p === 0 ? meso2 : meso, dst = p === 0 ? meso : meso2;
    dst.set(src);
    for (let j = 1; j < MN - 1; j++) {
      const row = j * MN;
      for (let i = 1; i < MN - 1; i++) {
        const k = row + i, h = src[k];
        const avg = (src[k - 1] + src[k + 1] + src[k - MN] + src[k + MN]) * 0.25;
        dst[k] = h + (avg - h) * (avg > h ? 0.44 : 0.07);
      }
    }
  }
  const mesoFinal = meso2;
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
  let cachedMy = -999;

  const hx0 = new Int32Array(N), hx1 = new Int32Array(N), hx2 = new Int32Array(N), hx3 = new Int32Array(N);
  for (let i = 0; i < N; i++) {
    const mx = Math.floor(i * 0.25 - 0.375);
    hx0[i] = mx - 1 < 0 ? 0 : mx - 1;
    hx1[i] = mx < 0 ? 0 : mx >= MN ? MN - 1 : mx;
    hx2[i] = mx + 1 >= MN ? MN - 1 : mx + 1 < 0 ? 0 : mx + 1;
    hx3[i] = mx + 2 >= MN ? MN - 1 : mx + 2;
  }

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

  const cfClear = cf.clear, cfRefFloor = cf.refFloor, cfIdx = cf.idx, cfKind = cf.kind;
  const cFloor = course.samples.floor;
  const hasSlope = elevSpan > 25; // when the course climbs/descends, ALWAYS refine floor linearly along spline!

  for (let j = 0; j < N; j++) {
    const my = Math.floor(j * 0.25 - 0.375);
    if (my !== cachedMy) {
      if (my === cachedMy + 1) {
        const rec = tmpRows[0];
        tmpRows[0] = tmpRows[1]; tmpRows[1] = tmpRows[2]; tmpRows[2] = tmpRows[3]; tmpRows[3] = rec;
        fillHRow(my + 2, tmpRows[3]);
      } else {
        fillHRow(my - 1, tmpRows[0]);
        fillHRow(my, tmpRows[1]);
        fillHRow(my + 1, tmpRows[2]);
        fillHRow(my + 2, tmpRows[3]);
      }
      cachedMy = my;
    }
    const sz4 = (j & 3) << 2;
    const wz0 = rowW[sz4], wz1 = rowW[sz4 + 1], wz2 = rowW[sz4 + 2], wz3 = rowW[sz4 + 3];
    const r0 = tmpRows[0], r1 = tmpRows[1], r2 = tmpRows[2], r3 = tmpRows[3];

    const z = -HALF + (j + 0.5) * CELL;
    const outRow = j * N;
    const cRow = Math.min(CN - 1, j >> 3) * CN;
    const fRow = (j & 255) << 8;
    const sRow = ((j >> 2) & 255) << 8;

    for (let i = 0; i < N; i++) {
      let h = r0[i] * wz0 + r1[i] * wz1 + r2[i] * wz2 + r3[i] * wz3;
      const ck = cRow + Math.min(CN - 1, i >> 3);
      const cClear = cfClear[ck];

      if (cClear > 110) {
        const elev = h - cfRefFloor[ck];
        h += FINE_TILE[fRow | (i & 255)] * (elev > 55 ? 3.8 : 1.4);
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
          if (cClear > 20) {
            const elev = h - cfRefFloor[ck];
            const amp = cClear > 88 ? 1.0 : (cClear - 20) * (1 / 68);
            h += FINE_TILE[fRow | (i & 255)] * (elev > 55 ? 3.4 : 1.2) * amp;
          }
          const x = -HALF + (i + 0.5) * CELL;
          refineCourse(course, nearIdx, x, z, ref);
          const lat = ref.absLat, hw = ref.halfW, fl = ref.floor, clH = ref.ceil, knd = ref.kind;

          // Signed distance into nearest tunnel segment (> 0 inside tunnel, <= 0 outside portal mouth)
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

          // Signed distance into nearest canyon segment (> 0 inside canyon, <= 0 outside canyon mouth/exit)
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
            // Smooth heightfield ramp strictly tucked under the dedicated 3D tunnel mountain portal mesh (terrain.js):
            // ZERO heightfield triangles inside the flared concrete mouth, ZERO stretched dark tongues on the snow!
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
            // Discard heightfield strictly inside the tunnel bore & flared collar where the ramp rises through the arch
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
            // Precision join with WP4 canyon.js:
            // At dCanyon=0 (mouth), mountain shoulder starts smoothly at hw+6..hw+42 so canyon.js's front cut edge
            // embeds cleanly inside the mountain flanks (zero floating ice rectangle, zero exposed grey cheek!),
            // then recedes smoothly to hw+14..hw+52 inside the gorge (zero dark rock slivers poking through ice!).
            const innerFoot = hw + 6.0 + 8.0 * sm(0.0, 55.0, dCanyon);
            const outerRim = innerFoot + 36.0 + 4.0 * sm(0.0, 80.0, dCanyon);
            // Smooth bicubic height without FINE_TILE spikes inside the shoulder join so terrain never pokes jagged slivers!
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
            // Open (0) & Forest (1): natural rolling alpine corridor floor + seamless transition into canyon mouth shoulders!
            const pin = flatPin[ref.i];
            const damp = 1.0 - pin * 0.86;
            const sw220 = vnoiseFast(x * 0.0046 + 1.3, z * 0.0046 - 2.7);
            const dr105 = vnoiseFast(x * 0.0102 - 4.1, z * 0.0102 + 3.2);
            const lip48 = (1.0 - Math.abs(vnoiseFast(x * 0.021 + 2.4, z * 0.021 - 5.1))) * 2.0 - 1.0;
            let relief = (sw220 * 3.4 + dr105 * 2.8 + lip48 * 1.7) * damp;
            const maxUp = 4.6 + 2.2 * sm(24, 65, lat);
            if (relief > maxUp) relief = maxUp + (relief - maxUp) * 0.25;
            const tightEdge = ref.lat > 0 ? tightR[ref.i] : tightL[ref.i];
            // Approaching/leaving a canyon mouth (dCanyon in [-220, 0]): smoothly meet innerFoot (hw+6) & rampW (36 m)
            // with smooth mountain flanks (zero FINE_TILE jagged slivers, zero abrupt discontinuity at can.s0!)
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

    if ((j & 127) === 127) await maybeYield(0.49 + 0.41 * (j / N));
  }

  // ---- Stage 5: Stamp sharp near-line rocky outcrops at full 3 m resolution ----
  for (let o = 0; o < outcrops.length; o++) {
    const oc = outcrops[o], r = oc.r;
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
        if (cfClear[cRow + Math.min(CN - 1, i >> 3)] < 26) continue;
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

  // Stage 5c: Low rocky ribs poking through the snow inside open/forest corridors (<= 3.8 m tall, never near gates/roads!)
  let ribSeed = 44129;
  const rbrnd = () => (ribSeed = (ribSeed * 16807) % 2147483647) / 2147483647;
  for (let s = 45; s < course.length - 45; s += 55) {
    course.at(s, f);
    if (f.kind > 1) continue;
    const gi = Math.round(course.wrap(s) / course.DS) % course.n;
    if (flatPin[gi] > 0.35) continue;
    if (rbrnd() > 0.62) continue;
    const side = rbrnd() < 0.5 ? -1 : 1;
    const lat = side * (22 + rbrnd() * Math.max(20, f.halfW - 30));
    const rx = f.pos.x + f.right.x * lat;
    const rz = f.pos.z + f.right.z * lat;
    if (Math.abs(rx) > HALF - 60 || Math.abs(rz) > HALF - 60) continue;
    if (nearLandmark(rx, rz, 28)) continue;
    const ribH = 2.0 + rbrnd() * 1.8; // strictly <= 3.8 m
    const ribR = 9 + rbrnd() * 11;
    const ang = rbrnd() * 3.14159;
    const ax = Math.cos(ang), az = Math.sin(ang);
    const i0 = Math.max(0, Math.floor((rx - ribR + HALF) / CELL));
    const i1 = Math.min(N - 1, Math.ceil((rx + ribR + HALF) / CELL));
    const j0 = Math.max(0, Math.floor((rz - ribR + HALF) / CELL));
    const j1 = Math.min(N - 1, Math.ceil((rz + ribR + HALF) / CELL));
    for (let j = j0; j <= j1; j++) {
      const wz = -HALF + (j + 0.5) * CELL, row = j * N;
      for (let i = i0; i <= i1; i++) {
        const wx = -HALF + (i + 0.5) * CELL;
        const dx = wx - rx, dz = wz - rz;
        const u = (dx * ax + dz * az) * 0.52, v = (-dx * az + dz * ax) * 1.45;
        const d = Math.hypot(u, v) / ribR;
        if (d >= 1) continue;
        const sharp = Math.pow(1 - d * d, 1.45) * (0.85 + 0.25 * (1 - Math.abs(vnoiseFast(wx * 0.08, wz * 0.08))));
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
  // Stage 6b: Sparse snow-embedded angular rock outcrops in open/forest corridors (<= 3.8 m tall, natural alpine scatter)
  for (let s = 35; s < course.length - 35; s += 44) {
    course.at(s, f);
    if (f.kind > 1) continue;
    const gi = Math.round(course.wrap(s) / course.DS) % course.n;
    if (flatPin[gi] > 0.40) continue;
    if (brnd() > 0.62) continue;
    const side = brnd() < 0.5 ? -1 : 1;
    const cLat = side * (34 + brnd() * Math.max(18, f.halfW - 46));
    const cx0 = f.pos.x + f.right.x * cLat;
    const cz0 = f.pos.z + f.right.z * cLat;
    if (nearLandmark(cx0, cz0, 18)) continue;
    const nRocks = 1 + Math.floor(brnd() * 2);
    for (let k = 0; k < nRocks; k++) {
      const bx = cx0 + (brnd() - 0.5) * 20;
      const bz = cz0 + (brnd() - 0.5) * 20;
      if (Math.abs(bx) > HALF - 60 || Math.abs(bz) > HALF - 60) continue;
      if (nearLandmark(bx, bz, 10)) continue;
      const hc = heightAt(bx, bz);
      const r = 2.8 + brnd() * 4.2;
      const bh = Math.min(3.6, r * (0.42 + brnd() * 0.28)); // strictly <= 3.6 m tall!
      boulders.push({ x: bx, y: hc - bh * 0.20, z: bz, r, h: bh, rot: brnd() * 6.283, big: 0 });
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
