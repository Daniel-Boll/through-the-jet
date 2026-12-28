// Collision in course coordinates (owner: WP2).
// createCollider(course, ground /* {heightAt(x,z), normalAt?(x,z,out)} */, extra = []) -> { track(), result(), query(state, point, out, dt?), addObstacles(list) }
//   state: one per moving point (probe, camera); it keeps the nearest sample and the previous position. Set state.i = -1; state.moved = false after a teleport.
//     state.open = true: the course edges and the open sky above it do not stop this point (rock, ice, ground and tunnels still do).
//   query: tests the point AND the path to it from the last queried point. -> out = {
//     s, lat, up (above the ground), kind,
//     hit, depth, normal (unit, into the allowed side: move the point by normal*depth), side (-1 left, 1 right of the line, 0),
//     what: '' | 'ground' | 'wall' | 'edge' | 'ceil' | 'tunnel' | 'portal' | 'arch' | 'post' | 'spire' | 'rock' | 'obstacle',
//     into (0 grazing .. 1 head-on), vn (closing speed m/s), vt (sliding speed m/s)   [vn, vt only when dt is given]
//     off (m beyond the edge or the ceiling, 0 on the course),
//     soft (0..1: inside the soft band before a hard edge or the ceiling), push (unit, back towards the course; 0 when soft = 0) }
//   addObstacles([{ s, pos: Vector3, radius, top?: Vector3 }]): spheres, or capsules from pos to top. Solid, swept.
// Allowed region: above the ground, below ceil; |lat| <= halfW; tunnel: within halfW of the axis (height ceil - halfW) and above the deck.
// Soft band (flight should steer back, nothing is blocked): the outer min(60 m, 0.3 halfW) in open/forest/lake, the top 70 m under the
// ceiling (30 m in the canyon). Solid course things: ice bridges (course.arches), spires, boulders, guide posts (course.landmarks, solid).
// No allocation in query.
import * as THREE from 'three';
import { KIND } from './course.js';

const BUCKET = 64, GRACE = 3, COLLAR = 10; // m around the hole of a tunnel mouth that only scrape (the lining then takes the jet in), against head-on

export function createCollider(course, ground, extra = []) {
  const { pos, tan, right, halfW, floor, ceil, kind } = course.samples, n = course.n, DS = course.DS, length = course.length;
  const tunnels = course.segments.filter(g => g.kind === KIND.tunnel);
  const nb = Math.ceil(length / BUCKET), W = length / nb, buckets = Array.from({ length: nb }, () => []); // W: bucket length, whole lap = nb buckets

  // ---- solids: capsule (0), cone (1), taper (2: leaning tapered capsule), block (3: flat-faced convex polyhedron)
  function insert(o, s, reach) {
    const i0 = Math.floor((s - reach) / W), i1 = Math.floor((s + reach) / W);
    for (let i = i0; i <= i1; i++) buckets[((i % nb) + nb) % nb].push(o);
  }
  function capsule(s, a, b, r, what) {
    insert({ kind: 0, ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, r, rb: r, h: 0, planes: null, what }, s, r + Math.hypot(b.x - a.x, b.z - a.z) / 2 + 24);
  }
  const addObstacles = list => { for (const o of list) capsule(o.s, o.pos, o.top || o.pos, o.radius, o.what || 'obstacle'); };
  for (const m of course.landmarks || []) {
    if (!m.solid) continue;
    const [w, h, d] = m.size, p = m.pos;
    if (m.solids && m.solids.length > 0) {
      const what = m.type === 'spire' ? 'spire' : 'rock';
      const reach = w / 2 + 44;
      for (let si = 0; si < m.solids.length; si++) {
        const sl = m.solids[si];
        if (sl.kind === 'capsule') {
          insert({ kind: 0, ax: sl.ax, ay: sl.ay, az: sl.az, bx: sl.bx, by: sl.by, bz: sl.bz, r: sl.r, rb: sl.r, h: 0, planes: null, what }, m.s, reach);
        } else if (sl.kind === 'taper') {
          const ex = sl.bx - sl.ax, ey = sl.by - sl.ay, ez = sl.bz - sl.az;
          const l2 = ex * ex + ey * ey + ez * ez, rr = sl.ra - sl.rb;
          insert({ kind: 2, ax: sl.ax, ay: sl.ay, az: sl.az, bx: sl.bx, by: sl.by, bz: sl.bz, r: sl.ra, rb: sl.rb, h: l2, a2: Math.max(1e-6, l2 - rr * rr), planes: null, what }, m.s, reach);
        } else if (sl.kind === 'block') {
          insert({ kind: 3, ax: sl.cx, ay: sl.cy, az: sl.cz, bx: 0, by: 0, bz: 0, r: sl.boundR, rb: 0, h: 0, planes: sl.planes, what }, m.s, reach);
        }
      }
    } else if (m.type === 'spire') insert({ kind: 1, ax: p.x, ay: p.y, az: p.z, bx: 0, by: 0, bz: 0, r: w / 2, rb: 0, h, planes: null, what: 'spire' }, m.s, w / 2 + 40);
    else if (m.type === 'boulder') { const c = { x: p.x, y: p.y + h - w / 2, z: p.z }; capsule(m.s, c, c, w / 2, 'rock'); }
    else if (m.type === 'tpost') {
      const top = { x: p.x, y: p.y + h, z: p.z }, rx = Math.cos(m.heading), rz = Math.sin(m.heading), y = p.y + h - 1.6;
      capsule(m.s, p, top, d / 2, 'post');
      capsule(m.s, { x: p.x - rx * w / 2, y, z: p.z - rz * w / 2 }, { x: p.x + rx * w / 2, y, z: p.z + rz * w / 2 }, 1.6, 'post');
    }
  }
  addObstacles(extra);

  // signed distance to a solid at (x, y, z); leaves the outward direction in nx, ny, nz. Convex & 1-Lipschitz along any straight path.
  let nx = 0, ny = 0, nz = 0;
  function sdf(o, x, y, z) {
    const k = o.kind;
    if (k === 3) {
      // Flat-faced convex block: exact convex 1-Lipschitz half-space distance max_i(n_i · p - d_i)
      const pl = o.planes, len = pl.length;
      let maxD = -1e9, bnx = 0, bny = 1, bnz = 0;
      for (let i = 0; i < len; i += 4) {
        const px = pl[i], py = pl[i + 1], pz = pl[i + 2];
        const d = px * x + py * y + pz * z - pl[i + 3];
        if (d > maxD) { maxD = d; bnx = px; bny = py; bnz = pz; }
      }
      nx = bnx; ny = bny; nz = bnz;
      return maxD;
    }
    if (k === 2) {
      // Leaning tapered capsule (round cone from a with radius r to b with radius rb): exact convex Euclidean SDF
      const bax = o.bx - o.ax, bay = o.by - o.ay, baz = o.bz - o.az;
      const pax = x - o.ax, pay = y - o.ay, paz = z - o.az;
      const l2 = o.h, il2 = 1 / l2, rr = o.r - o.rb, a2 = o.a2;
      const py = pax * bax + pay * bay + paz * baz, pz = py - l2;
      const qx = pax * l2 - bax * py, qy = pay * l2 - bay * py, qz = paz * l2 - baz * py;
      const x2 = qx * qx + qy * qy + qz * qz;
      const y2 = py * py * l2, z2 = pz * pz * l2;
      const kk = (rr < 0 ? -1 : 1) * rr * rr * x2;
      if ((pz < 0 ? -1 : 1) * a2 * z2 > kk) {
        const dx = x - o.bx, dy = y - o.by, dz = z - o.bz, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (d > 1e-6) { nx = dx / d; ny = dy / d; nz = dz / d; } else { nx = 0; ny = 1; nz = 0; }
        return d - o.rb;
      }
      if ((py < 0 ? -1 : 1) * a2 * y2 < kk) {
        const d = Math.sqrt(pax * pax + pay * pay + paz * paz);
        if (d > 1e-6) { nx = pax / d; ny = pay / d; nz = paz / d; } else { nx = 0; ny = -1; nz = 0; }
        return d - o.r;
      }
      const l = Math.sqrt(l2), ca = Math.sqrt(a2 * il2), sa = rr / l;
      const xl = Math.sqrt(x2);
      if (xl > 1e-6) {
        nx = (qx / xl) * ca + (bax / l) * sa;
        ny = (qy / xl) * ca + (bay / l) * sa;
        nz = (qz / xl) * ca + (baz / l) * sa;
      } else {
        nx = bax / l; ny = bay / l; nz = baz / l;
      }
      return (Math.sqrt(x2 * a2 * il2) + py * rr) * il2 - o.r;
    }
    if (k === 1) {
      const dx = x - o.ax, dz = z - o.az, q = Math.sqrt(dx * dx + dz * dz), v = y - o.ay, L = Math.sqrt(o.r * o.r + o.h * o.h);
      const ux = q > 1e-6 ? dx / q : 1, uz = q > 1e-6 ? dz / q : 0, up = ((q - o.r) * -o.r + v * o.h) / (L * L);
      if (up >= 1) { const e = v - o.h, d = Math.sqrt(q * q + e * e) || 1e-6; nx = dx / d; ny = e / d; nz = dz / d; return d - 1.5; }
      nx = ux * o.h / L; ny = o.r / L; nz = uz * o.h / L; return (q * o.h + v * o.r - o.r * o.h) / L - 1.5;
    }
    const ex = o.bx - o.ax, ey = o.by - o.ay, ez = o.bz - o.az, l2 = ex * ex + ey * ey + ez * ez;
    let t = l2 > 0 ? ((x - o.ax) * ex + (y - o.ay) * ey + (z - o.az) * ez) / l2 : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = x - o.ax - ex * t, cy = y - o.ay - ey * t, cz = z - o.az - ez * t, d = Math.sqrt(cx * cx + cy * cy + cz * cz);
    if (d > 1e-6) { nx = cx / d; ny = cy / d; nz = cz / d; } else { nx = 0; ny = 1; nz = 0; }
    return d - o.r;
  }

  function take(out, depth, x, y, z, what, side) {
    if (depth > out.depth) { out.depth = depth; out.hit = true; out.normal.set(x, y, z); out.what = what; out.side = side; }
  }

  // the path (x0,y0,z0) -> p against one solid
  function sweep(o, x0, y0, z0, p, lat, out) {
    const ex = p.x - x0, ey = p.y - y0, ez = p.z - z0, len = Math.sqrt(ex * ex + ey * ey + ez * ez);
    const d1 = sdf(o, p.x, p.y, p.z);
    if (d1 - len > 0) return; // too far for the whole path (distance changes by at most its length)
    const d0 = len > 1e-6 ? sdf(o, x0, y0, z0) : d1, side = lat < 0 ? -1 : 1;
    if (d0 <= 0 || len <= 1e-6) { if (d1 < 0) { sdf(o, p.x, p.y, p.z); take(out, -d1, nx, ny, nz, o.what, side); } return; }
    let lo = 0, hi = 1; // lowest point of the convex distance along the path
    for (let k = 0; k < 32; k++) {
      const a = lo + (hi - lo) / 3, b = hi - (hi - lo) / 3;
      if (sdf(o, x0 + ex * a, y0 + ey * a, z0 + ez * a) < sdf(o, x0 + ex * b, y0 + ey * b, z0 + ez * b)) hi = b; else lo = a;
    }
    const tm = (lo + hi) / 2; if (sdf(o, x0 + ex * tm, y0 + ey * tm, z0 + ez * tm) >= 0) return;
    lo = 0; hi = tm; // first contact
    for (let k = 0; k < 24; k++) { const t = (lo + hi) / 2; if (sdf(o, x0 + ex * t, y0 + ey * t, z0 + ez * t) > 0) lo = t; else hi = t; }
    sdf(o, x0 + ex * hi, y0 + ey * hi, z0 + ez * hi);
    const depth = (x0 + ex * hi - p.x) * nx + (y0 + ey * hi - p.y) * ny + (z0 + ez * hi - p.z) * nz; // back out to the face it came through
    take(out, Math.max(depth, 0.05), nx, ny, nz, o.what, side);
  }

  const d2 = (i, p) => { const a = i * 3, x = p.x - pos[a], z = p.z - pos[a + 2]; return x * x + z * z; };
  function nearest(state, p) {
    let i = state.i;
    if (i < 0 || d2(i, p) > 250000) { // lost: coarse search, then refine
      let best = Infinity; for (let j = 0; j < n; j += 16) { const d = d2(j, p); if (d < best) { best = d; i = j; } }
      state.moved = false;
    }
    let d = d2(i, p);
    for (;;) { const j = (i + 1) % n, e = d2(j, p); if (e >= d) break; i = j; d = e; }
    for (;;) { const j = (i + n - 1) % n, e = d2(j, p); if (e >= d) break; i = j; d = e; }
    return state.i = i;
  }

  // a tunnel mouth is a wall with a round hole in it: crossing its plane outside the hole stops the point there
  function portal(state, p, s, sEnd, dir, out) {
    const d0 = course.delta(sEnd, state.s) * dir, d1 = course.delta(sEnd, s) * dir;
    if (!(d0 < 0 && d1 >= 0 && d1 - d0 < 200)) return;
    const i = Math.round(sEnd / DS) % n, a = i * 3, t = -d0 / (d1 - d0), k = dir > 0 ? i : (i + n - 1) % n, R = halfW[k];
    const x = state.x + (p.x - state.x) * t - pos[a], y = state.y + (p.y - state.y) * t, z = state.z + (p.z - state.z) * t - pos[a + 2];
    const lat = x * right[a] + z * right[a + 2], v = y - (ceil[k] - R);
    if (lat * lat + v * v <= (R + COLLAR) * (R + COLLAR) && y > floor[i] - GRACE) return;
    out.hit = true; out.depth = d1 + .25; out.normal.set(-dir * tan[a], -dir * tan[a + 1], -dir * tan[a + 2]); out.what = 'portal'; out.side = lat < 0 ? -1 : 1;
  }

  // ice bridge: a box in (along, height above the floor, lateral), tested against the straight path in the same coordinates
  function bridge(arch, state, p, s, lat, out) {
    const h = (arch.depth || arch.thickness) / 2, b1 = course.delta(arch.s, s), b0 = state.moved ? course.delta(arch.s, state.s) : b1;
    if ((b0 < -h && b1 < -h) || (b0 > h && b1 > h) || Math.abs(b1 - b0) > 200) return;
    const i = Math.round(arch.s / DS) % n, a = i * 3, base = floor[i];
    const u1 = p.y - base, u0 = state.moved ? state.y - base : u1, l0 = state.moved ? state.lat : lat, top = arch.bottom + arch.thickness;
    let tIn = -Infinity, tOut = Infinity, axis = -1, face = 0;
    for (let k = 0; k < 3; k++) {
      const q0 = k === 0 ? b0 : k === 1 ? u0 : l0, q1 = k === 0 ? b1 : k === 1 ? u1 : lat;
      const min = k === 0 ? -h : k === 1 ? arch.bottom : -arch.half, max = k === 0 ? h : k === 1 ? top : arch.half, d = q1 - q0;
      if (Math.abs(d) < 1e-9) { if (q0 < min || q0 > max) return; continue; }
      let t0 = (min - q0) / d, t1 = (max - q0) / d, f = -1; if (t0 > t1) { const w = t0; t0 = t1; t1 = w; f = 1; }
      if (t0 > tIn) { tIn = t0; axis = k; face = f; }
      if (t1 < tOut) tOut = t1;
    }
    if (tIn > tOut || tIn > 1 || tOut < 0) return;
    if (tIn <= 0) { // started inside: leave by the nearest face above or below, front or back
      if (b1 < -h || b1 > h || u1 < arch.bottom || u1 > top || Math.abs(lat) > arch.half) return;
      const under = u1 - arch.bottom, over = top - u1, front = b1 + h, back = h - b1, m = Math.min(under, over, front, back);
      axis = m === under || m === over ? 1 : 0; face = m === under || m === front ? -1 : 1;
    }
    const q = axis === 0 ? b1 : axis === 1 ? u1 : lat, min = axis === 0 ? -h : axis === 1 ? arch.bottom : -arch.half, max = axis === 0 ? h : axis === 1 ? top : arch.half;
    const depth = Math.max(.05, face < 0 ? q - min : max - q), side = lat < 0 ? -1 : 1;
    if (axis === 0) take(out, depth, face * tan[a], face * tan[a + 1], face * tan[a + 2], 'arch', side);
    else if (axis === 1) take(out, depth, 0, face, 0, 'arch', side);
    else take(out, depth, face * right[a], 0, face * right[a + 2], 'arch', side);
  }

  const normal = new THREE.Vector3();
  function query(state, p, out, dt) {
    if (state.moved) { const x = p.x - state.x, y = p.y - state.y, z = p.z - state.z; if (x * x + y * y + z * z > 22500) state.moved = false; } // a jump, not flight
    const i = nearest(state, p), a = i * 3, dx = p.x - pos[a], dz = p.z - pos[a + 2], tx = tan[a], tz = tan[a + 2];
    const along = (dx * tx + dz * tz) / (tx * tx + tz * tz), lat = dx * right[a] + dz * right[a + 2], s = course.wrap(i * DS + along);
    const u = s / DS, j = Math.floor(u) % n, k = (j + 1) % n, f = u - Math.floor(u), K = kind[j], tun = K === KIND.tunnel;
    const same = kind[k] === K, fk = same ? f : 0; // widths and ceilings do not blend across a change of kind
    const base = floor[j] + (floor[k] - floor[j]) * f, hw = halfW[j] + (halfW[k] - halfW[j]) * fk, top = base + (ceil[j] - floor[j]) + ((ceil[k] - floor[k]) - (ceil[j] - floor[j])) * fk;
    const side = lat < 0 ? -1 : 1, rx = right[a], rz = right[a + 2];
    let g = base;
    if (!tun) {
      g = ground.heightAt(p.x, p.z);
      if (K === KIND.canyon && lat <= hw && lat >= -hw) g = Math.min(g, base + 4); // the wall's foot in the height field is not a floor
      for (let t = 0; t < tunnels.length; t++) if (Math.abs(course.delta(tunnels[t].s0, s)) < 24 || Math.abs(course.delta(tunnels[t].s1, s)) < 24) g = Math.min(g, base);
    }
    out.s = s; out.lat = lat; out.up = p.y - g; out.off = tun ? 0 : Math.max(0, Math.abs(lat) - hw, p.y - top); out.kind = K; out.hit = false; out.depth = 0; out.side = 0; out.what = ''; out.into = 0; out.vn = 0; out.vt = 0; out.soft = 0; out.push.set(0, 0, 0); out.normal.set(0, 1, 0);

    if (g > p.y) {
      if (!tun && ground.normalAt) ground.normalAt(p.x, p.z, normal); else normal.set(0, 1, 0);
      take(out, (g - p.y) * Math.max(.35, normal.y), normal.x, normal.y, normal.z, 'ground', 0);
    }
    if (tun) {
      const v = p.y - (top - hw), r = Math.sqrt(lat * lat + v * v);
      if (r > hw) take(out, r - hw, -lat * rx / r, -v / r, -lat * rz / r, 'tunnel', side);
    } else {
      const over = Math.abs(lat) - hw;
      if (over > 0 && (!state.open || (K === KIND.canyon && p.y <= top))) take(out, over, -side * rx, 0, -side * rz, K === KIND.canyon ? 'wall' : 'edge', side);
      if (p.y > top && !state.open) take(out, p.y - top, 0, -1, 0, 'ceil', 0);
      // soft band
      const bw = K === KIND.canyon ? 0 : Math.min(60, hw * .3), bc = K === KIND.canyon ? 30 : 70;
      const ws = bw > 0 ? Math.max(0, Math.min(1, (Math.abs(lat) - hw + bw) / bw)) : 0, wc = Math.max(0, Math.min(1, (p.y - top + bc) / bc));
      if (ws > 0 || wc > 0) { out.soft = Math.max(ws, wc); out.push.set(-side * rx * ws, -wc, -side * rz * ws).normalize(); }
    }

    if (state.moved) for (let t = 0; t < tunnels.length; t++) { portal(state, p, s, tunnels[t].s0, 1, out); portal(state, p, s, tunnels[t].s1, -1, out); }
    const arches = course.arches;
    for (let t = 0; t < arches.length; t++) bridge(arches[t], state, p, s, lat, out);

    const x0 = state.moved ? state.x : p.x, y0 = state.moved ? state.y : p.y, z0 = state.moved ? state.z : p.z;
    let b0 = Math.floor(s / W), span = 0;
    if (state.moved) { // every bucket the path runs through (the shorter way round)
      const fwd = course.delta(state.s, s) > 0, from = Math.floor((fwd ? state.s : s) / W), to = Math.floor((fwd ? s : state.s) / W);
      b0 = from; span = (to - from + nb) % nb; if (span > 4) { b0 = Math.floor(s / W); span = 0; }
    }
    for (let t = 0; t <= span; t++) { const list = buckets[(b0 + t) % nb]; for (let m = 0; m < list.length; m++) sweep(list[m], x0, y0, z0, p, lat, out); }

    if (state.moved) {
      const mx = p.x - state.x, my = p.y - state.y, mz = p.z - state.z, ml = Math.sqrt(mx * mx + my * my + mz * mz);
      if (out.hit && ml > 1e-6) {
        const c = -(mx * out.normal.x + my * out.normal.y + mz * out.normal.z); out.into = Math.max(0, Math.min(1, c / ml));
        if (dt > 0) { out.vn = Math.max(0, c) / dt; out.vt = Math.sqrt(Math.max(0, ml * ml - c * c)) / dt; }
      }
    }
    state.s = s; state.x = p.x; state.y = p.y; state.z = p.z; state.lat = lat; state.moved = true;
    return out;
  }

  return {
    query, addObstacles,
    track: () => ({ open: false, i: -1, s: 0, lat: 0, x: 0, y: 0, z: 0, moved: false }),
    result: () => ({ s: 0, lat: 0, up: 0, kind: 0, hit: false, depth: 0, normal: new THREE.Vector3(), side: 0, what: '', into: 0, vn: 0, vt: 0, soft: 0, off: 0, push: new THREE.Vector3() }),
  };
}
