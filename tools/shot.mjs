// Build + capture on the real GPU. Serialised by a lock so parallel agents don't exhaust the GPU.
// node tools/shot.mjs --root DIR --out DIR/shots/name.png [--pose NAME | --set '{json for __sim.set}'] [--frames 40] [--w 1600 --h 900] [--q high]
//   [--eval 'js run before stepping (async, has sim, ctx)'] [--after 'js after stepping, result printed'] [--perf] [--freeze] [--nobuild] [--live (no ?test, real UI/loop, waits --wait ms)] [--wait 3000]
//   [--seq N --every F]  writes out-0.png.. every F frames.  Multiple poses: --pose a,b,c writes out-a.png ...
import { chromium } from 'playwright-core'; import fs from 'fs'; import path from 'path'; import { execFileSync } from 'child_process';
const A = {}; for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith('--')) { const k = process.argv[i].slice(2), n = process.argv[i + 1]; if (n === undefined || n.startsWith('--')) A[k] = true; else { A[k] = n; i++; } }
const here = import.meta.dirname, root = path.resolve(A.root || path.join(here, '..')), out = path.resolve(A.out || root + '/shots/shot.png');
fs.mkdirSync(path.dirname(out), { recursive: true });
if (!A.nobuild) execFileSync(process.execPath, [here + '/build.mjs', '--root', root], { stdio: ['ignore', 'ignore', 'inherit'] });
const poses = JSON.parse(fs.readFileSync(here + '/poses.json', 'utf8'));
const SLOTS = A.perf ? [0, 1] : [0, 1], held = [], lock = i => here + '/.lock' + i;
const grab = i => { try { fs.mkdirSync(lock(i)); fs.writeFileSync(lock(i) + '/pid', String(process.pid)); held.push(i); return true; } catch { try { const p = +fs.readFileSync(lock(i) + '/pid', 'utf8'); try { process.kill(p, 0); } catch (e) { if (e.code === 'ESRCH') fs.rmSync(lock(i), { recursive: true, force: true }); } } catch {} return false; } };
const rel = () => { for (const i of held.splice(0)) fs.rmSync(lock(i), { recursive: true, force: true }); };
process.on('exit', rel); for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(1));
const t0 = Date.now(); for (;;) { if (A.perf ? (held.includes(0) || grab(0)) && (held.includes(1) || grab(1)) : SLOTS.some(grab)) break; if (Date.now() - t0 > 540000) { console.error('lock timeout'); process.exit(2); } await new Promise(r => setTimeout(r, 250 + Math.random() * 300)); }
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--allow-file-access-from-files', '--autoplay-policy=no-user-gesture-required'] });
let code = 0;
try {
  const p = await b.newPage({ viewport: { width: +(A.w || 1600), height: +(A.h || 900) }, deviceScaleFactor: +(A.dpr || 1) });
  const seen = new Set(); p.on('console', m => { const t = m.text(); if ((m.type() === 'error' || m.type() === 'warning' || A.verbose) && !seen.has(t)) { seen.add(t); console.log('[' + m.type() + ']', t.slice(0, 3000)); } }); p.on('pageerror', e => { console.log('[pageerror]', (e.stack || String(e)).slice(0, 2000)); code = 1; });
  const qs = new URLSearchParams(); if (!A.live) qs.set('test', '1'); if (A.perf) qs.set('perf', '1'); qs.set('q', A.q || 'high');
  const t1 = Date.now(); await p.goto((A.url || 'file://' + root + '/dist/index.html') + '?' + qs);
  await p.waitForFunction(() => window.__ready || window.__error, null, { timeout: 180000 }); const err = await p.evaluate(() => window.__error); if (err) throw new Error(err);
  console.log('boot ms', Date.now() - t1);
  const run = (c) => p.evaluate(`(async()=>{const sim=window.__sim,ctx=sim.ctx;${c}})()`);
  if (A.live) { if (A.eval) console.log('eval:', JSON.stringify(await run(A.eval))); await p.waitForTimeout(+(A.wait || 3000)); if (A.after) console.log('after:', JSON.stringify(await run(A.after))); await p.screenshot({ path: out }); console.log('wrote', out); }
  else {
    const list = A.pose ? String(A.pose).split(',') : [null];
    for (const n of list) {
      const s = { view: 'cockpit', roll: 0, pitch: 0, fov: 70, ...(n ? poses[n] : {}), ...(A.set ? JSON.parse(A.set) : {}) }; s.hmd = { das: 'auto', on: true, field: 'visor', polarity: 'white', nightCam: false, ...(s.hmd || {}) }; if (n && !poses[n]) throw new Error('unknown pose ' + n + '; have ' + Object.keys(poses));
      await p.evaluate(x => window.__sim.set(x), s); if (A.eval) { const r = await run(A.eval); if (r !== undefined) console.log('eval:', JSON.stringify(r)); }
      const file = i => out.replace(/\.png$/, (n && list.length > 1 ? '-' + n : '') + (i === undefined ? '' : '-' + i) + '.png');
      // screenshots read the canvas directly so DOM is excluded; use --live or --dom to include UI
      const snap = async f => { if (A.dom) return p.screenshot({ path: f }); const d = await p.evaluate(() => document.getElementById('view').toDataURL('image/png')); fs.writeFileSync(f, Buffer.from(d.split(',')[1], 'base64')); };
      const step = (c) => p.evaluate(([c, f]) => window.__sim.step(c, 1 / 60, f), [c, !!A.freeze]);
      if (A.seq) { for (let i = 0; i < +A.seq; i++) { await step(+(A.every || 10)); await snap(file(i)); console.log('wrote', file(i)); } }
      else { await step(+(A.frames || 40)); await snap(file()); console.log('wrote', file()); }
      if (A.after) console.log('after:', JSON.stringify(await run(A.after)));
      if (A.perf) console.log('perf', n || '', JSON.stringify(await p.evaluate(() => window.__sim.gpu(60))));
    }
  }
} catch (e) { console.error('FAIL', e.message.slice(0, 4000)); code = 1; } finally { await b.close(); rel(); }
process.exit(code);
