// node tests/run_landmarks.mjs   Verifies every solid rock landmark against its shared multi-solid list (m.solids):
//   1) Every above-ground mesh vertex lies within <= 2.0 m of the combined solids (exact Euclidean union SDF).
//   2) Solids do not stick out of the mesh by more than <= 1.0 m (dense surface sampling on every exposed solid face).
import { createCourse } from '../src/run/course.js';
import { bakeHeights } from '../src/run/world/heights.js';
import { buildLandmarkRocks } from '../src/run/world/terrain.js';

let failed = 0;
const check = (name, ok, got) => {
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (got === undefined ? '' : '  ' + got));
};

// Exact Euclidean distance from point (px,py,pz) to triangle (a,b,c)
function pointTriDist2(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz) {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const dx = px - (ax + abx * v), dy = py - (ay + aby * v), dz = pz - (az + abz * v);
    return dx * dx + dy * dy + dz * dz;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const dx = px - (ax + acx * w), dy = py - (ay + acy * w), dz = pz - (az + acz * w);
    return dx * dx + dy * dy + dz * dz;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && (d4 - d3) >= 0 && (d5 - d6) >= 0) {
    const w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
    const dx = px - (bx + (cx - bx) * w), dy = py - (by + (cy - by) * w), dz = pz - (bz + (cz - bz) * w);
    return dx * dx + dy * dy + dz * dz;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom, w = vc * denom;
  const dx = px - (ax + abx * v + acx * w);
  const dy = py - (ay + aby * v + acy * w);
  const dz = pz - (az + abz * v + acz * w);
  return dx * dx + dy * dy + dz * dz;
}

// Exact Euclidean signed distance to one convex solid (capsule, taper, block)
function solidExactSdf(sl, x, y, z) {
  if (sl.kind === 'capsule') {
    const ex = sl.bx - sl.ax, ey = sl.by - sl.ay, ez = sl.bz - sl.az, l2 = ex * ex + ey * ey + ez * ez;
    let t = l2 > 0 ? ((x - sl.ax) * ex + (y - sl.ay) * ey + (z - sl.az) * ez) / l2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(x - sl.ax - ex * t, y - sl.ay - ey * t, z - sl.az - ez * t) - sl.r;
  }
  if (sl.kind === 'taper') {
    const bax = sl.bx - sl.ax, bay = sl.by - sl.ay, baz = sl.bz - sl.az;
    const l2 = bax * bax + bay * bay + baz * baz, rr = sl.ra - sl.rb, a2 = Math.max(1e-6, l2 - rr * rr);
    const pax = x - sl.ax, pay = y - sl.ay, paz = z - sl.az;
    const py = pax * bax + pay * bay + paz * baz, pz = py - l2;
    const qx = pax * l2 - bax * py, qy = pay * l2 - bay * py, qz = paz * l2 - baz * py;
    const x2 = qx * qx + qy * qy + qz * qz;
    const kk = (rr < 0 ? -1 : 1) * rr * rr * x2;
    if ((pz < 0 ? -1 : 1) * a2 * pz * pz * l2 > kk) return Math.hypot(x - sl.bx, y - sl.by, z - sl.bz) - sl.rb;
    if ((py < 0 ? -1 : 1) * a2 * py * py * l2 < kk) return Math.hypot(pax, pay, paz) - sl.ra;
    return (Math.sqrt(x2 * a2 / l2) + py * rr) / l2 - sl.ra;
  }
  // Convex block: exact negative distance inside via max_i(n·p - d); exact Euclidean distance outside via all faces!
  const pl = sl.planes;
  let maxH = -1e9;
  for (let i = 0; i < pl.length; i += 4) {
    const d = pl[i] * x + pl[i + 1] * y + pl[i + 2] * z - pl[i + 3];
    if (d > maxH) maxH = d;
  }
  if (maxH <= 0) return maxH;
  let bestD2 = Infinity;
  for (let fi = 0; fi < sl.faces.length; fi++) {
    const pts = sl.faces[fi].pts;
    const p0 = pts[0];
    for (let k = 1; k < pts.length - 1; k++) {
      const p1 = pts[k], p2 = pts[k + 1];
      const d2 = pointTriDist2(x, y, z, p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], p2[0], p2[1], p2[2]);
      if (d2 < bestD2) bestD2 = d2;
    }
  }
  return Math.sqrt(bestD2);
}

function unionSdf(solids, x, y, z) {
  let d = Infinity;
  for (let i = 0; i < solids.length; i++) {
    const s = solidExactSdf(solids[i], x, y, z);
    if (s < d) d = s;
  }
  return d;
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

// Sample outward-facing surface points & outward normals across all solids in a landmark (above minY)
function sampleSolidSurface(solids, minY) {
  const samples = [];
  for (let si = 0; si < solids.length; si++) {
    const sl = solids[si];
    if (sl.kind === 'block') {
      for (const fc of sl.faces) {
        const [nx, ny, nz] = fc.n;
        if (ny < -0.9) continue;
        const pts = fc.pts;
        let cx = 0, cy = 0, cz = 0;
        for (const q of pts) { cx += q[0]; cy += q[1]; cz += q[2]; }
        cx /= pts.length; cy /= pts.length; cz /= pts.length;
        // Center + midpoints toward each vertex & edge
        const cand = [[cx, cy, cz]];
        for (let k = 0; k < pts.length; k++) {
          const a = pts[k], b = pts[(k + 1) % pts.length];
          cand.push([(a[0] + cx) * 0.5, (a[1] + cy) * 0.5, (a[2] + cz) * 0.5]);
          cand.push([(a[0] + b[0]) * 0.5, (a[1] + b[1]) * 0.5, (a[2] + b[2]) * 0.5]);
        }
        for (const q of cand) {
          if (q[1] < minY) continue;
          // Keep only points on the EXPOSED outer boundary of the union (not buried inside another solid)
          let buried = false;
          for (let oj = 0; oj < solids.length; oj++) {
            if (oj !== si && solidExactSdf(solids[oj], q[0], q[1], q[2]) < -0.15) { buried = true; break; }
          }
          if (!buried) samples.push([q[0], q[1], q[2], nx, ny, nz]);
        }
      }
    } else {
      const isTaper = sl.kind === 'taper';
      const ra = isTaper ? sl.ra : sl.r, rb = isTaper ? sl.rb : sl.r;
      const dx = sl.bx - sl.ax, dy = sl.by - sl.ay, dz = sl.bz - sl.az;
      const len = Math.hypot(dx, dy, dz) || 1;
      const ux = dx / len, uy = dy / len, uz = dz / len;
      let vx = Math.abs(uy) < 0.9 ? -uz : 1, vy = 0, vz = Math.abs(uy) < 0.9 ? ux : 0;
      const vl = Math.hypot(vx, vy, vz) || 1; vx /= vl; vy /= vl; vz /= vl;
      const wx = uy * vz - uz * vy, wy = uz * vx - ux * vz, wz = ux * vy - uy * vx;
      const sinA = Math.max(-0.92, Math.min(0.92, (ra - rb) / len));
      const cosA = Math.sqrt(Math.max(0.05, 1 - sinA * sinA));
      for (const t of [0.15, 0.5, 0.85]) {
        const cx = sl.ax + dx * t, cy = sl.ay + dy * t, cz = sl.az + dz * t;
        const r = ra + (rb - ra) * t;
        for (let ai = 0; ai < 12; ai++) {
          const th = (ai / 12) * Math.PI * 2 + t;
          const ca = Math.cos(th), sa = Math.sin(th);
          const rx = vx * ca + wx * sa, ry = vy * ca + wy * sa, rz = vz * ca + wz * sa;
          const nx = rx * cosA + ux * sinA, ny = ry * cosA + uy * sinA, nz = rz * cosA + uz * sinA;
          const qx = cx + nx * r, qy = cy + ny * r, qz = cz + nz * r;
          if (qy < minY) continue;
          let buried = false;
          for (let oj = 0; oj < solids.length; oj++) {
            if (oj !== si && solidExactSdf(solids[oj], qx, qy, qz) < -0.15) { buried = true; break; }
          }
          if (!buried) samples.push([qx, qy, qz, nx, ny, nz]);
        }
      }
      // Top cap pole
      const tx = sl.bx + ux * rb, ty = sl.by + uy * rb, tz = sl.bz + uz * rb;
      if (ty >= minY) {
        let buried = false;
        for (let oj = 0; oj < solids.length; oj++) if (oj !== si && solidExactSdf(solids[oj], tx, ty, tz) < -0.15) buried = true;
        if (!buried) samples.push([tx, ty, tz, ux, uy, uz]);
      }
    }
  }
  return samples;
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
check('all solid rocks use 3-6 shared convex solids', expectedSolid.every(l => l.solids && l.solids.length >= 3 && l.solids.length <= 6),
  `counts=[${expectedSolid.map(l => l.solids?.length ?? 0).join(',')}]`);

const recMap = new Map(records.map(r => [r.landmark, r]));
let worstOverhang = -Infinity;
let worstExposedStickout = 0;
let totalSolidSamples = 0;

for (const lm of expectedRock) {
  const rec = recMap.get(lm);
  if (!rec || rec.triCount === 0) {
    check(`drawn geometry for ${lm.type} ${lm.name || lm.s.toFixed(0)}`, false, 'missing');
    continue;
  }
  if (!lm.solid) continue;

  const p = lm.pos;
  const solids = lm.solids;
  const vStart = rec.triStart * 9;
  const vEnd = (rec.triStart + rec.triCount) * 9;

  // 1. Every above-ground mesh vertex must lie within <= 2.0 m of the combined solids (exact Euclidean union SDF)
  let lmMaxOut = -Infinity, lmMinSdf = Infinity;
  for (let o = vStart; o < vEnd; o += 3) {
    const vx = pos[o], vy = pos[o + 1], vz = pos[o + 2];
    if (vy < p.y - 0.5) continue;
    const d = unionSdf(solids, vx, vy, vz);
    if (d > lmMaxOut) lmMaxOut = d;
    if (d < lmMinSdf) lmMinSdf = d;
  }
  if (lmMaxOut > worstOverhang) worstOverhang = lmMaxOut;

  // 2. Every exposed point on the combined solids' outer surface must NOT stick out of the drawn mesh by > 1.0 m!
  //    Check by ray-casting outward along the solid's surface normal: if a mesh triangle is hit ahead (t >= -0.02),
  //    the solid point is INSIDE the mesh (stickout = 0). Otherwise compute exact nearest Euclidean distance to mesh!
  const surfPts = sampleSolidSurface(solids, p.y + 0.5);
  let lmWorstStick = 0;
  for (const [qx, qy, qz, nx, ny, nz] of surfPts) {
    totalSolidSamples++;
    // Shoot outward ray from slightly inside (q - n*0.25) along +n; if mesh crosses at t >= 0.23, q is covered!
    const ox = qx - nx * 0.25, oy = qy - ny * 0.25, oz = qz - nz * 0.25;
    let covered = false;
    for (let o = vStart; o < vEnd; o += 9) {
      const t = rayTri(ox, oy, oz, nx, ny, nz,
        pos[o], pos[o + 1], pos[o + 2],
        pos[o + 3], pos[o + 4], pos[o + 5],
        pos[o + 6], pos[o + 7], pos[o + 8]);
      if (t >= 0.22) { covered = true; break; }
    }
    if (!covered) {
      // Not strictly inside mesh along outward ray -> measure exact nearest distance to mesh triangles
      let bestD2 = Infinity;
      for (let o = vStart; o < vEnd; o += 9) {
        const d2 = pointTriDist2(qx, qy, qz,
          pos[o], pos[o + 1], pos[o + 2],
          pos[o + 3], pos[o + 4], pos[o + 5],
          pos[o + 6], pos[o + 7], pos[o + 8]);
        if (d2 < bestD2) bestD2 = d2;
      }
      const dist = Math.sqrt(bestD2);
      if (dist > lmWorstStick) lmWorstStick = dist;
    }
  }
  if (lmWorstStick > worstExposedStickout) worstExposedStickout = lmWorstStick;

  const ok = surfPts.length > 0 && lmMaxOut > -10 && lmMaxOut <= 2.0 && lmWorstStick <= 1.0 && solids.every(s => s.kind !== 'block' || s.faces.length >= 4);
  check(
    `solid ${lm.type} ${lm.name || 's=' + Math.round(lm.s)} (${solids.length} solids)`,
    ok,
    `tris=${rec.triCount} meshOut=${lmMaxOut.toFixed(2)}m solidStickOut=${lmWorstStick.toFixed(2)}m (${surfPts.length} pts)`
  );
}

check('all solid landmarks stay within <= 2.0 m of combined solids', worstOverhang <= 2.0, `max=${worstOverhang.toFixed(2)}m`);
check('solids do not stick out of mesh by > 1.0 m', worstExposedStickout <= 1.0, `maxStickOut=${worstExposedStickout.toFixed(2)}m (${totalSolidSamples} pts)`);

process.exit(failed ? 1 : 0);
