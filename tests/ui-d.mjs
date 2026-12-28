// Real touches (DevTools input), helmet words, Run's brake. node tests/ui-d.mjs [844x390|390x844|desktop]   needs dist/index.html
import { createRequire } from 'module'; import fs from 'fs'; import path from 'path';
const dir = path.resolve(import.meta.dirname, '..'), tools = path.resolve(dir, '../../tools'); const { chromium } = createRequire(tools + '/shot.mjs')('playwright-core');
const arg = process.argv[2] || '844x390', desk = arg === 'desktop', [w, h] = desk ? [1440, 900] : arg.split('x').map(Number);
let held; const rel = () => held && fs.rmSync(held, { recursive: true, force: true }); process.on('exit', rel);
for (const t0 = Date.now(); !held;) { for (const i of [0, 1]) { const l = tools + '/.lock' + i; try { fs.mkdirSync(l); fs.writeFileSync(l + '/pid', String(process.pid)); held = l; break; } catch {} } if (!held) { if (Date.now() - t0 > 240000) throw new Error('GPU busy'); await new Promise(r => setTimeout(r, 300)); } }
const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const c = await b.newContext({ viewport: { width: w, height: h }, hasTouch: !desk, isMobile: !desk }), p = await c.newPage(), cdp = await c.newCDPSession(p); let bad = 0; const errs = []; p.on('pageerror', e => errs.push(String(e)));
const ok = (n, v, x = '') => { if (!v) bad++; console.log(v ? 'ok  ' : 'FAIL', n, x); }, Z = ms => p.waitForTimeout(ms), shot = n => p.screenshot({ path: `${dir}/shots/d3-${arg}-${n}.png` });
const get = f => p.evaluate(f), box = async s => { const r = await p.locator(s).boundingBox(); return r && [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height]; };
const pts = new Map(), send = (type, id, x, y) => { if (type === 'touchEnd') pts.delete(id); else pts.set(id, { id, x, y }); return cdp.send('Input.dispatchTouchEvent', { type: type === 'touchEnd' && pts.size ? 'touchMove' : type, touchPoints: [...pts.values()] }); /* a point left out is a lifted finger */ };
const down = (id, x, y) => send('touchStart', id, x, y), mv = (id, x, y) => send('touchMove', id, x, y), up = id => send('touchEnd', id);
const T = () => get(() => { const c = window.__ctx, t = c.input.touch || {}; return { x: t.stickX, y: t.stickY, lx: t.lookX, ly: t.lookY, thr: c.ac.throttleCmd, brake: t.brake, fl: c.weapons.flares, das: c.hmd.das, view: c.view, state: c.game.state, roll: c.ac.roll, yaw: c.head.yaw }; });
const words = () => get(() => { const e = document.querySelector('.flight-words'); return e.style.display === 'none' ? '' : 'on'; });
try {
  await p.goto('file://' + dir + '/dist/index.html'); await p.waitForFunction(() => window.__ready, null, { timeout: 90000 }); await Z(500);
  if (desk) {
    await get(() => window.__ctx.actions.start('mission')); await Z(1500); await get(() => { window.__ctx.game.message = { text: 'Missile defeated. Good flying.', t: window.__ctx.time }; }); await Z(400); await shot('cockpit'); ok('words in flight', await words());
    await p.keyboard.press('KeyC'); await Z(900); await shot('chase'); await p.keyboard.press('KeyC'); await Z(500);
    await p.keyboard.press('KeyH'); await Z(7500); await get(() => { window.__ctx.game.message = null; }); await Z(100); ok('H off, no message: nothing', !(await words()) && !(await get(() => window.__ctx.hmd.on)));
    await get(() => { window.__ctx.game.message = { text: 'Missile launch', t: window.__ctx.time }; }); await Z(200); ok('H off, message shows', await words()); await shot('h-off'); await p.keyboard.press('KeyH');
    await get(() => window.__ctx.actions.setTod(23)); await Z(500); await shot('night'); ok('no touch controls with mouse', !(await p.locator('.touch-stick').isVisible()));
    await p.keyboard.press('Escape'); await Z(400); ok('no words on the pause page', !(await words()));
  } else {
    await get(() => window.__ctx.actions.start('mission')); await Z(900); const lk = await get(() => !!document.pointerLockElement); await down(9, w / 2, 60); await up(9); await Z(250); ok('first touch frees a captured mouse, no pause', lk && !(await get(() => !!document.pointerLockElement)) && (await T()).state === 'playing'); ok('controls visible on a touch device', await p.locator('.touch-stick').isVisible()); ok('no Brake in the mission', !(await p.locator('.touch-button.brake').isVisible())); await shot('mission');
    const all = ['stick', 'throttle', 'button.view', 'button.das', 'button.flare', 'button.fire', 'button.pause']; for (const n of all) { const q = await box('.touch-' + n); ok('on screen: ' + n, q[0] - q[2] / 2 >= 0 && q[1] - q[3] / 2 >= 0 && q[0] + q[2] / 2 <= w && q[1] + q[3] / 2 <= h && Math.min(q[2], q[3]) >= 44, q.map(Math.round).join()); }
    const s = await box('.touch-stick'), a = await T(); await down(1, s[0], s[1]); await mv(1, s[0] + 40, s[1]); await Z(500); const m = await T(); ok('stick steers', m.x > .4 && Math.abs(m.roll - a.roll) > .05, `x ${m.x.toFixed(2)} roll ${(m.roll - a.roll).toFixed(2)}`);
    const f = await box('.touch-button.flare'); await down(2, f[0], f[1]); await Z(80); await up(2); await Z(150); const n = await T(); ok('second finger: one flare press, still steering', n.fl < a.fl && n.x > .4, `${a.fl} to ${n.fl}`); await shot('two-fingers');
    const fl1 = n.fl; await Z(700); ok('no second flare from the click', (await T()).fl === fl1, `${fl1}`); await up(1); await Z(80); ok('stick lets go', (await T()).x === 0);
    const t = await box('.touch-throttle'); await down(1, t[0], t[1]); await mv(1, t[0], t[1] + t[3] * .3); await Z(150); const th = (await T()).thr; await up(1); ok('throttle', Math.abs(th - .2) < .06, th.toFixed(2));
    const l = await box('.touch-look'), lx = l[0] - l[2] * .3, ly = l[1] - l[3] * .4; await down(1, lx, ly); await mv(1, lx + 1, ly); await Z(100); const l0 = await T(); await mv(1, lx + 50, ly); await Z(400); const l1 = await T(); await up(1); ok('look pad starts where the finger lands', l0.lx === 0 && l1.lx > .4 && Math.abs(l1.yaw - l0.yaw) > .05, `${l0.lx} ${l1.lx?.toFixed(2)}`);
    await Z(400); for (let i = 0; i < 2; i++) { await down(1, lx, ly); await Z(40); await up(1); await Z(80); } await Z(900); ok('double tap looks ahead', Math.abs((await T()).yaw) < .05, (await T()).yaw.toFixed(2));
    const v = await box('.touch-button.view'), v0 = (await T()).view; await down(1, v[0], v[1]); await up(1); await Z(500); ok('View switches once', (await T()).view !== v0); await shot('chase');
    await get(() => { window.__ctx.game.mode = 'run'; }); await Z(200); const vis = await get(() => [...document.querySelectorAll('.touch-controls>*')].filter(e => e.offsetParent !== null || e.getClientRects().length).map(e => e.className).join(' | ')); ok('Run: stick, look, pause, view, roll, brake only', /brake/.test(vis) && /view/.test(vis) && /roll/.test(vis) && !/fire|flare|das|throttle/.test(vis), vis);
    const k = await box('.touch-button.brake'); await down(1, k[0], k[1]); await Z(80); const k1 = (await T()).brake; await shot('run-brake'); await mv(1, 5, 5); await up(1); await Z(80); ok('Brake holds and lets go outside', k1 === true && (await T()).brake === false); await down(1, k[0], k[1]); await get(() => window.__ctx.actions.pause(true)); await Z(200); ok('pausing lets the brake go', (await T()).brake === false); await up(1);
    await get(() => { window.__ctx.actions.pause(false); window.__ctx.game.mode = 'mission'; }); await Z(300); ok('mission controls return', await p.locator('.touch-button.fire').isVisible() && !(await p.locator('.touch-button.brake').isVisible()));
    const z = await box('.touch-button.pause'); await down(1, z[0], z[1]); await up(1); await Z(300); ok('Pause', (await T()).state === 'paused');
  }
} catch (e) { bad++; console.log('FAIL', e.message.slice(0, 500)); } finally { if (errs.length) { bad++; console.log('errors', errs.slice(0, 3)); } await b.close(); }
console.log(bad ? bad + ' failed' : 'all passed'); process.exit(bad ? 1 : 0);
