// node tests/run_forest.mjs   Where trees may stand, over EVERY tree planted:
//   inside the flight corridor of open and forest sections only trees up to 12 m; none in the corridor of the lake, the canyon
//   or the tunnel, on the lake ice, at the tunnel mouths, on the road or its shoulders, or in a gate frame 40 m before to
//   40 m after it. The trees this file plants on purpose (closed stands, floor forest) also have to sit on the ground.
// Distances are worked out here from the course samples alone, against the WHOLE lap, so a tree beside one stretch cannot
// reach into another. Runs on the designed course and on a varied second one.
import { createCourse, KIND } from '../src/run/course.js';
import { bakeHeights } from '../src/run/world/heights.js';
import { plantForest, STANDS, FLOOR } from '../src/run/world/forest.js';

let failed = 0;
const check = (name, ok, got) => {
  if (!ok) failed++;
  console.log((ok ? 'ok    ' : 'FAIL  ') + name + (got === undefined ? '' : '  ' + got));
};

function run(label, course) {
  return bakeHeights(course).then(heights => {
    const { tiles, total, stands, floor: low } = plantForest(course, heights);
    const { pos, halfW, kind } = course.samples, n = course.n, CELL = 64;
    // segments of the line, bucketed by position
    const grid = new Map();
    for (let i = 0; i < n; i++) {
      const key = Math.floor(pos[i * 3] / CELL) * 4096 + Math.floor(pos[i * 3 + 2] / CELL);
      (grid.get(key) || grid.set(key, []).get(key)).push(i);
    }
    // smallest gap between a crown of radius R and the corridor edge (negative = inside), per kind of section, over all
    // stretches within 400 m
    const gaps = [0, 0, 0, 0, 0];
    const gap = (x, z, R) => {
      gaps.fill(1e9);
      const ci = Math.floor(x / CELL), cj = Math.floor(z / CELL);
      for (let a = -7; a <= 7; a++) for (let b = -7; b <= 7; b++) {
        for (const i of grid.get((ci + a) * 4096 + cj + b) || []) {
          const j = (i + 1) % n, ax = pos[i * 3], az = pos[i * 3 + 2], ex = pos[j * 3] - ax, ez = pos[j * 3 + 2] - az;
          const t = Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez)));
          const g = Math.hypot(x - ax - ex * t, z - az - ez * t) - (halfW[i] + (halfW[j] - halfW[i]) * t) - R;
          if (g < gaps[kind[i]]) gaps[kind[i]] = g;
        }
      }
      return gaps;
    };
    const f = course.frame();
    const gates = course.gates.map(g => { course.at(g.s, f); return { x: f.pos.x + f.right.x * (g.lat || 0), z: f.pos.z + f.right.z * (g.lat || 0), rx: f.right.x, rz: f.right.z, halfW: g.halfW }; });
    const roads = [], mouths = [];
    for (const m of course.landmarks) {
      if (m.type === 'portal') mouths.push(m.pos);
      if (m.type !== 'road' || !(m.path?.length >= 2)) continue;
      for (let p = 0; p < m.path.length - 1; p++) {
        const [s0, l0] = m.path[p], [s1, l1] = m.path[p + 1], steps = Math.ceil(Math.abs(course.delta(s0, s1)) / 3);
        for (let k = 0; k <= steps; k++) {
          const u = k / steps, l = l0 + (l1 - l0) * u;
          course.at(course.wrap(s0 + course.delta(s0, s1) * u), f);
          roads.push([f.pos.x + f.right.x * l, f.pos.z + f.right.z * l, m.size[0] * 0.5 + 4]);
        }
      }
    }
    const ref = {};
    let tall = 0, lower = 0, shut = 0, onLake = 0, atMouth = 0, onRoad = 0, inGate = 0, total2 = 0;
    for (const tl of tiles) for (let i = 0; i < tl.count; i++) {
      const o = i * 6, x = tl.arr[o], z = tl.arr[o + 2], H = tl.arr[o + 3], R = tl.arr[o + 4];
      total2++;
      const g = gap(x, z, R);
      if (Math.min(g[KIND.lake], g[KIND.canyon], g[KIND.tunnel]) < 0) shut++;
      else if (Math.min(g[KIND.open], g[KIND.forest]) < 0) { if (H > 12) tall++; else lower++; }
      heights.refineCourse(nearest(x, z), x, z, ref);
      if (ref.kind === KIND.lake && ref.absLat < ref.halfW + 175 && heights.heightAt(x, z) < ref.floor + 1) onLake++;
      if (mouths.some(m => Math.hypot(x - m.x, z - m.z) < 60 + R)) atMouth++;
      if (roads.some(r => Math.abs(x - r[0]) < 20 && Math.abs(z - r[1]) < 20 && Math.hypot(x - r[0], z - r[1]) < r[2] + R)) onRoad++;
      for (const gt of gates) {
        const dx = x - gt.x, dz = z - gt.z, across = dx * gt.rx + dz * gt.rz, along = dz * gt.rx - dx * gt.rz;
        if (Math.abs(along) < 40 + R && Math.abs(across) < gt.halfW + R) inGate++;
      }
    }
    function nearest(x, z) {
      const cf = heights.courseField, HALF = heights.SIZE / 2;
      const ci = Math.max(0, Math.min(cf.N - 1, Math.floor((x + HALF) / cf.cell))), cj = Math.max(0, Math.min(cf.N - 1, Math.floor((z + HALF) / cf.cell)));
      return cf.idx[cj * cf.N + ci];
    }
    let floating = 0, buried = 0, steep = 0;
    for (const [x, y, z, H] of [...stands, ...low]) {
      const h = heights.heightAt(x, z), slope = Math.atan(Math.hypot(heights.heightAt(x + 4, z) - heights.heightAt(x - 4, z), heights.heightAt(x, z + 4) - heights.heightAt(x, z - 4)) / 8) * 180 / Math.PI;
      if (y > h - 0.4) floating++;
      if (y < h - 3.2 || H < 4) buried++;
      if (slope > 50) steep++;
    }
    console.log(`-- ${label}: ${total} trees: ${stands.length} in ${STANDS.length} closed stands, ${low.length} in ${FLOOR.length} floor zones; ${lower} low ones inside the corridor`);
    check(label + ': stands and floor forest were planted', stands.length > 2000 && low.length > 3000 && total2 === total, `${stands.length} + ${low.length}`);
    check(label + ': nothing over 12 m inside the corridor', tall === 0, tall);
    check(label + ': none in the corridor of the lake, canyon or tunnel', shut === 0, shut);
    check(label + ': none on the lake', onLake === 0, onLake);
    check(label + ': none at a tunnel mouth', atMouth === 0, atMouth);
    check(label + ': none on the road or its shoulders', onRoad === 0, onRoad);
    check(label + ': none in a gate frame within 40 m of it', inGate === 0, inGate);
    check(label + ': trunks reach the ground', floating === 0 && buried === 0, `floating ${floating}, sunk ${buried}`);
    check(label + ': none on rock steeper than 50 degrees', steep === 0, steep);
    return heights;
  });
}

await run('designed course', createCourse());

// a second course: the same line, wider, and the floor swelling up and down by 120 m
const c = createCourse(), { pos, floor, ceil, halfW } = c.samples;
for (let i = 0; i < c.n; i++) {
  const d = 120 * Math.sin((i / c.n) * Math.PI * 6);
  floor[i] += d; ceil[i] += d; pos[i * 3 + 1] += d; halfW[i] *= 1.2;
}
await run('varied course', c);

console.log(failed ? `${failed} check(s) FAILED` : 'all forest checks passed');
process.exit(failed ? 1 : 0);
