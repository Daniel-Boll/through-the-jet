// node tests/run_fjord.mjs   The project's own mission and flight checks (CPU only) on this src and on the baseline src, side by side.
// The outputs must match apart from wall-clock timings. Math.random is seeded in both. BASE=<dir holding src/> picks another baseline.
import { execFile } from 'child_process'; import fs from 'fs'; import path from 'path';

const root = path.resolve(import.meta.dirname, '..');
let project = root; while (!fs.existsSync(project + '/tools/shot.mjs')) { const up = path.dirname(project); if (up === project) throw new Error('project root not found above ' + root); project = up; }
const TESTS = ['mission', 'fly', 'gates', 'gcas', 'cam', 'course', 'course2', 'cpu'];
const sides = { base: path.resolve(process.env.BASE || project, 'src'), mine: root + '/src' };
for (const [k, src] of Object.entries(sides)) { const d = root + '/.fjord-' + k; fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d); fs.cpSync(src, d + '/src', { recursive: true }); fs.cpSync(project + '/tests', d + '/tests', { recursive: true }); }
const seed = 'data:text/javascript,let s=1;Math.random=()=>{s=s+0x6D2B79F5|0;let t=Math.imul(s^s>>>15,1|s);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}';
const run = (k, t) => new Promise(done => execFile(process.execPath, ['--import', seed, `tests/${t}.mjs`], { cwd: root + '/.fjord-' + k, maxBuffer: 1 << 26, timeout: 300000 }, (e, out, err) => done({ code: e ? e.code ?? e.signal : 0, text: out + err })));
// timings and heap sizes differ from run to run
const stable = s => s.replaceAll('.fjord-base', '.fjord').replaceAll('.fjord-mine', '.fjord').replace(/(ms|bytes)\/frame -?[\d.]+/g, '$1/frame #').replace(/\bms\b[ =:]*[\d.]+|[\d.]+ ?(ms|KB|MB)\b|\b(ms|perFrame|heap\w*)["']?[ =:]+-?[\d.e+-]+/g, '#');

let failed = 0;
await Promise.all(TESTS.map(async t => {
  const [a, b] = await Promise.all([run('base', t), run('mine', t)]), A = stable(a.text), B = stable(b.text), same = a.code === b.code && A === B;
  if (!same) failed++;
  console.log(`${same ? 'same  ' : 'DIFFER'}  ${t}.mjs  exit ${b.code}  ${b.text.trim().split('\n').length} lines`);
  if (!same) { const x = A.split('\n'), y = B.split('\n'); for (let i = 0, n = 0; i < Math.max(x.length, y.length) && n < 6; i++) if (x[i] !== y[i]) { n++; console.log('   base:', x[i]?.slice(0, 200), '\n   mine:', y[i]?.slice(0, 200)); } }
  if (t === 'cpu') console.log('   base:', a.text.trim().replace(/\n/g, ' | ').slice(0, 300), '\n   mine:', b.text.trim().replace(/\n/g, ' | ').slice(0, 300));
}));
for (const k in sides) fs.rmSync(root + '/.fjord-' + k, { recursive: true, force: true });
console.log(failed ? `${failed} differ` : 'all match the baseline'); process.exit(failed ? 1 : 0);
