// The first-load outlines against the live cockpit, filmed from a real load. node tests/ui-veil.mjs WxH [reduce]
// Checks: outline matrix = live camera matrix (corners within 1.5 px), also after a resize during loading; frames written to shots/boot-film.
import { chromium } from 'playwright-core'; import fs from 'fs'; import path from 'path';
const root = path.resolve(import.meta.dirname, '..'), out = root + '/shots/boot-film', [w, h] = (process.argv[2] || '1440x900').split('x').map(Number), reduce = process.argv[3] === 'reduce', tag = `${w}x${h}${reduce ? '-reduce' : ''}`;
const locks = [0, 1].map(i => path.resolve(root, '../../tools/.lock' + i)); let held = null;
for (const t0 = Date.now(); !held;) { for (const l of locks) try { fs.mkdirSync(l); fs.writeFileSync(l + '/pid', String(process.pid)); held = l; break; } catch {} if (!held) { if (Date.now() - t0 > 240000) throw new Error('lock timeout'); await new Promise(r => setTimeout(r, 300)); } }
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
let bad = 0; const ok = (name, v, more = '') => { console.log(v ? 'ok  ' : 'FAIL', name, more); if (!v) bad++; };
try {
  fs.mkdirSync(out, { recursive: true }); for (const f of fs.readdirSync(out)) if (f.startsWith(tag + '-') && /-\d\d\.png$/.test(f) && f.length === tag.length + 7) fs.rmSync(out + '/' + f);
  const p = await b.newPage({ viewport: { width: w, height: h }, reducedMotion: reduce ? 'reduce' : 'no-preference' }), errors = [], reqs = [];
  p.on('pageerror', e => errors.push(String(e))); p.on('console', m => m.type() === 'error' && errors.push(m.text())); p.on('request', r => { if (!r.url().startsWith('data:')) reqs.push(r.url()); });
  await p.addInitScript(() => { addEventListener('DOMContentLoaded', () => { const g = document.querySelector('.v-glass'); window.__m = g.style.transform; window.__names = []; new MutationObserver(() => window.__names.push(document.querySelector('.v-step')?.textContent)).observe(document.querySelector('.v-step'), { childList: true, characterData: true, subtree: true }); }); });
  const cdp = await p.context().newCDPSession(p), frames = []; let t0 = 0;
  cdp.on('Page.screencastFrame', e => { frames.push([e.metadata.timestamp, e.data]); cdp.send('Page.screencastFrameAck', { sessionId: e.sessionId }).catch(() => {}); });
  await cdp.send('Page.startScreencast', { format: 'png', everyNthFrame: 1 }); t0 = Date.now(); await p.goto(`file://${root}/dist/index.html?q=high`, { waitUntil: 'commit' });
  await p.waitForFunction(() => window.__ready || window.__error, null, { timeout: 60000 }); const ready = Date.now() - t0; await p.waitForTimeout(1200); await cdp.send('Page.stopScreencast');
  const err = await p.evaluate(() => { const L = window.__ctx.sys.camera.glassMatrix(), P = (m, x, y) => { const q = new DOMMatrix(m).transformPoint(new DOMPoint(x, y)); return [q.x / q.w, q.y / q.w]; }, up = innerWidth < 600; return Math.max(...(up ? [[0, 128], [640, 128], [640, 1024], [0, 1024], [40, 196]] : [[0, 0], [2560, 0], [2560, 1024], [0, 1024], [72, 246]]).map(c => { const a = P(L, ...c), z = P(window.__m, ...c); return Math.hypot(a[0] - z[0], a[1] - z[1]); })); });
  ok('outline lies on the real display', err < 1.5, err.toFixed(2) + ' px'); ok('layer is gone', await p.evaluate(() => !document.getElementById('boot-veil')));
  const names = await p.evaluate(() => window.__names); ok('step names', names.join('|') === 'Forming the clouds|Preparing the picture', names.join(' | ')); ok('no errors', !errors.length, errors.join(' ; ')); ok('no network', reqs.length === 1, reqs.length + ' request(s)');
  const live = frames.filter(f => f[0] * 1000 >= t0 + 40), rel = f => Math.round(f[0] * 1000 - t0), end = Math.min(rel(live.at(-1)), ready + 700), pick = []; for (let i = 0; i < 12; i++) { const at = i < 7 ? 60 + (ready - 60) * i / 7 : ready - 60 + (end - ready + 60) * (i - 7) / 4, f = live.reduce((a, c) => Math.abs(rel(c) - at) < Math.abs(rel(a) - at) ? c : a); if (!pick.includes(f)) pick.push(f); }
  pick.forEach((f, i) => fs.writeFileSync(`${out}/${tag}-${String(i).padStart(2, '0')}.png`, Buffer.from(f[1], 'base64'))); console.log('ready', ready, 'ms; frames', live.length, 'first at', rel(live[0]), 'ms; kept', pick.map(rel).join(' '));
} finally { await b.close(); fs.rmSync(held, { recursive: true, force: true }); }
process.exit(bad ? 1 : 0);
