import { createRequire } from 'module'; const { chromium } = createRequire('ROOT/tools/shot.mjs')('playwright-core');
export const GAME = 'ROOT/work/combo/dist/index.html';
export async function open(w = 960, h = 540, q = '') {
  const b = await chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const p = await b.newPage({ viewport: { width: w, height: h } }), err = []; p.on('console', m => m.type() === 'error' && err.push(m.text().slice(0, 300))); p.on('pageerror', e => err.push(String(e)));
  await p.goto('file://' + GAME + '?mode=run&test=1' + q); await p.waitForFunction(() => window.__ready && window.__ctx.game.mode === 'run', null, { timeout: 60000 });
  return { b, p, err };
}
