// node tests/run_landmarks.mjs   Verifies every solid and rock landmark has drawn geometry covering the solid shape within <= 2 m.
import { createCourse } from '../src/run/course.js';
import { bakeHeights } from '../src/run/world/heights.js';
import { buildLandmarkRocks } from '../src/run/world/terrain.js';

let failed = 0;
const check = (name, ok, got) => {
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (got === undefined ? '' : '  ' + got));
};

function coneSdf(p, r, h, x, y, z) {
  const dx = x - p.x, dz = z - p.z, q = Math.hypot(dx, dz), v = y - p.y, L = Math.hypot(r, h);
  const up = ((q - r) * -r + v * h) / (L * L);
  if (up >= 1) return Math.hypot(q, v - h) - 1.5;
  return (q * h + v * r - r * h) / L - 1.5;
}

function sphereSdf(cx, cy, cz, r, x, y, z) {
  return Math.hypot(x - cx, y - cy, z - cz) - r;
}

// Moller-Trumbore ray-triangle intersection
function rayTri(ox, oy, oz, dx, dy, dz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
  const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
  const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-8) return -1;
  const inv = 1 / det;
  const tx = ox - ax, ty = oy - ay, tz = oz - az;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < -1e-5 || u > 1 + 1e-5) return -1;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (dx * qx + dy * qy + dz * qz) * inv;
  if (v < -1e-5 || u + v > 1 + 1e-5) return -1;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t > 0 ? t : -1;
}

const course = createCourse(1);
const heights = await bakeHeights(course);
const { geo, records } = buildLandmarkRocks(course, heights);
const pos = geo.attributes.position.array;

const rockTypes = new Set(['spire', 'boulder', 'needle', 'pinnacle', 'cliff']);
const expectedRock = course.landmarks.filter(l => rockTypes.has(l.type));
const expectedSolid = expectedRock.filter(l => l.solid);

check('all rock landmarks have records', records.length === expectedRock.length, `${records.length}/${expectedRock.length}`);
check('solid rock landmarks present', expectedSolid.length === 18, `count=${expectedSolid.length}`);

const recMap = new Map(records.map(r => [r.landmark, r]));
let worstOverhang = -Infinity;
let minMargin = Infinity;
let uncoveredRays = 0;
let totalRays = 0;

for (const lm of expectedRock) {
  const rec = recMap.get(lm);
  if (!rec || rec.triCount === 0) {
    check(`drawn geometry for ${lm.type} ${lm.name || lm.s.toFixed(0)}`, false, 'missing');
    continue;
  }

  if (!lm.solid) continue;

  const [w, h] = lm.size;
  const r = w * 0.5;
  const p = lm.pos;
  const vStart = rec.triStart * 9;
  const vEnd = (rec.triStart + rec.triCount) * 9;

  // 1. Check every above-ground vertex against exact solid SDF (must cover solid & stick out <= 2 m)
  let lmMax = -Infinity, lmMin = Infinity;
  for (let o = vStart; o < vEnd; o += 3) {
    const vx = pos[o], vy = pos[o + 1], vz = pos[o + 2];
    if (vy < p.y - 0.5) continue;
    const d = lm.type === 'spire'
      ? coneSdf(p, r, h, vx, vy, vz)
      : sphereSdf(p.x, p.y + h - r, p.z, r, vx, vy, vz);
    if (d > lmMax) lmMax = d;
    if (d < lmMin) lmMin = d;
  }
  if (lmMax > worstOverhang) worstOverhang = lmMax;
  if (lmMin < minMargin) minMargin = lmMin;

  // 2. Ray-cast outward from interior across all directions above ground to prove full solid coverage
  const L = Math.hypot(r, h);
  const rays = [];
  if (lm.type === 'spire') {
    for (let vj = 1; vj <= 8; vj++) {
      const y = p.y + (vj / 9) * h;
      const rSolid = r * (1 - (y - p.y) / h) + 1.5 * L / h;
      for (let ai = 0; ai < 16; ai++) {
        const th = (ai / 16) * Math.PI * 2 + vj * 0.19;
        rays.push([p.x, y, p.z, Math.cos(th), 0, Math.sin(th), rSolid]);
      }
    }
    // Also upward ray through tip
    rays.push([p.x, p.y + h * 0.5, p.z, 0, 1, 0, h * 0.5 + 1.5]);
  } else {
    const cy = p.y + h - r;
    for (let el = 0; el < 6; el++) {
      const phi = -0.15 + (el / 5) * (Math.PI * 0.5 + 0.15);
      const yDir = Math.sin(phi), rDir = Math.cos(phi);
      const nAz = el === 5 ? 1 : 16;
      for (let ai = 0; ai < nAz; ai++) {
        const th = (ai / nAz) * Math.PI * 2 + el * 0.23;
        const dx = Math.cos(th) * rDir, dy = yDir, dz = Math.sin(th) * rDir;
        if (cy + dy * r < p.y + 0.2) continue;
        rays.push([p.x, cy, p.z, dx, dy, dz, r]);
      }
    }
  }

  let lmUncovered = 0;
  for (const [ox, oy, oz, dx, dy, dz, tSolid] of rays) {
    totalRays++;
    let bestT = -1;
    for (let o = vStart; o < vEnd; o += 9) {
      const t = rayTri(ox, oy, oz, dx, dy, dz,
        pos[o], pos[o + 1], pos[o + 2],
        pos[o + 3], pos[o + 4], pos[o + 5],
        pos[o + 6], pos[o + 7], pos[o + 8]);
      if (t > bestT) bestT = t;
    }
    if (bestT < tSolid - 0.01) {
      lmUncovered++;
      uncoveredRays++;
    }
  }

  const ok = lmMin >= 0.05 && lmMax <= 2.0 && lmUncovered === 0;
  check(
    `solid ${lm.type} ${lm.name || 's=' + Math.round(lm.s)}`,
    ok,
    `tris=${rec.triCount} sdf=[${lmMin.toFixed(2)}, ${lmMax.toFixed(2)}]m uncovered=${lmUncovered}/${rays.length}`
  );
}

check('all solid landmarks stay within <= 2.0 m overhang', worstOverhang <= 2.0, `max=${worstOverhang.toFixed(2)}m`);
check('all solid landmarks strictly cover solid shape', minMargin >= 0.05 && uncoveredRays === 0, `minVert=${minMargin.toFixed(2)}m uncovered=${uncoveredRays}/${totalRays}`);

process.exit(failed ? 1 : 0);
