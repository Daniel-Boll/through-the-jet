// node tests/ui-framing.js  - the real page in real time, nothing posed by hand: framing at five sizes, a true mouse click on the glass, hand-over, pause, resume.
import path from 'path'; import fs from 'fs'; import { chromium } from 'playwright-core';
const root = path.resolve(import.meta.dirname, '..'), shots = root + '/shots'; fs.mkdirSync(shots, { recursive: true });
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
let bad = 0; const check = (n, ok, v) => { if (!ok) bad++; console.log(ok ? 'pass' : 'FAIL', n, JSON.stringify(v)); };
const probe = p => p.evaluate(() => { const c = window.__sim.ctx, d = 180 / Math.PI, m = new DOMMatrix(c.sys.camera.glassMatrix()), P = innerWidth < 600;
  const xy = [[0, P ? 128 : 0], [P ? 640 : 2560, P ? 128 : 0], [P ? 640 : 2560, 1024], [0, 1024]].map(([x, y]) => { const q = m.transformPoint(new DOMPoint(x, y)); return [q.x / q.w / innerWidth, q.y / q.w / innerHeight]; });
  const X = xy.map(q => q[0]), Y = xy.map(q => q[1]); return { state: c.game.state, yaw: c.head.yaw * d, pitch: c.head.pitch * d, fov: c.head.fov, das: c.hmd.das, reveal: c.hmd.reveal, l: Math.min(...X), r: Math.max(...X), t: Math.min(...Y), b: Math.max(...Y) }; });
async function size([w, h]) {
  const n = `${w}x${h}`, p = await b.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 }); p.on('pageerror', e => check(n + ' page error', false, e.message));
  await p.goto(`file://${root}/dist/index.html?q=low`); await p.waitForFunction(() => window.__ready || window.__error, null, { timeout: 60000 }); await p.waitForTimeout(2500);
  const m = await probe(p), W = m.r - m.l, H = m.b - m.t; await p.screenshot({ path: `${shots}/framing-${n}.png` });
  check(n + ' framing', m.l >= 0 && m.r <= 1 && m.b >= .90 && m.b <= .97 && m.t >= .22 && (w < 600 ? W >= .92 && W <= .97 : W >= .72 || H >= .58), { width: +W.toFixed(3), height: +H.toFixed(3), top: +m.t.toFixed(3), bottom: +m.b.toFixed(3) });
  if (w === 1440) {
    const r = await p.locator('[data-id=mission]').boundingBox(); await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await p.waitForTimeout(120);
    const s = []; for (let i = 0; i < 10; i++) { s.push(await probe(p)); await p.waitForTimeout(190); }
    check('click on the glass starts', s[0].state === 'playing', s[0].state); check('head only rises', s.every((v, i) => !i || v.pitch >= s[i - 1].pitch - .05), s.map(v => +v.pitch.toFixed(1))); check('no infrared on the way up', s.every(v => v.reveal < .02), Math.max(...s.map(v => v.reveal)));
    await p.waitForTimeout(400); const f = await probe(p); check('ends at the horizon', Math.abs(f.pitch) < .1 && Math.abs(f.yaw) < .1 && f.das === 'auto', { pitch: f.pitch, fov: f.fov });
    await p.evaluate(() => window.__sim.ctx.sys.input.look(.6, -.1, 9)); await p.waitForTimeout(1000); const a = await probe(p); await p.keyboard.press('Escape'); await p.waitForTimeout(1500); const q = await probe(p);
    check('pause looks at the glass', q.state === 'paused' && Math.abs(q.pitch - m.pitch) < .5 && q.r - q.l > .8, { pitch: q.pitch }); await p.keyboard.press('Escape'); await p.waitForTimeout(1300); const z = await probe(p);
    check('resume looks where it did', z.state === 'playing' && Math.abs(z.yaw - a.yaw) < .5 && Math.abs(z.pitch - a.pitch) < .5, { before: [a.yaw, a.pitch], after: [z.yaw, z.pitch] });
  }
  await p.close();
}
await Promise.all([size([1440, 900]), (async () => { for (const s of [[2560, 1080], [1024, 768], [844, 390], [390, 844]]) await size(s); })()]);
await b.close(); process.exitCode = bad ? 1 : 0;
