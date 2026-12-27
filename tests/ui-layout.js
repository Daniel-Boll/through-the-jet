// Run with tools/shot.mjs --root work/u_home --live --eval "$(cat work/u_home/tests/ui-layout.js)".
// The report is deliberately based on the live target rectangles and on the
// display toolkit's registered boxes. The final planted case must fail.
const wait = ms => new Promise(r => setTimeout(r, ms));
const R = {};
ctx.actions.menu();
await wait(220);
const check = () => {
  const ts = ctx.sys.displays.menuTargets();
  const overlap = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  R.targetCount = ts.length;
  R.labels = ts.every(t => typeof t.label === 'string' && t.label.length > 1);
  R.targetsInside = ts.every(t => t.x >= 0 && t.y >= 0 && t.x + t.w <= 2560 && t.y + t.h <= 1024);
  R.targetsSeparated = ts.every((a, i) => ts.slice(i + 1).every(b => !overlap(a, b)));
  R.errors = [...(R.errors || []), ...ctx.sys.displays.checkMenuLayout()].slice(0, 12);
  R.registeredBoxes = ctx.sys.displays.checkMenuLayout().length === 0;
};
check();
// Read the actual 2560 x 1024 display target. A low-variance picture window
// is the blank-panel regression this test is intended to catch.
const target = ctx.sys.displays.pcdTarget;
const portrait = ctx.cssSize.x < 600;
if (target) {
  const px = new Uint8Array(2560 * 1024 * 4);
  ctx.renderer.readRenderTargetPixels(target, 0, 0, 2560, 1024, px);
  const deviation = (x, y, w, h) => { const a = []; for (let yy = y; yy < y + h; yy += 4) for (let xx = x; xx < x + w; xx += 4) { const i = ((1023 - yy) * 2560 + xx) * 4; a.push(.2126 * px[i] + .7152 * px[i + 1] + .0722 * px[i + 2]); } const m = a.reduce((s, v) => s + v, 0) / Math.max(1, a.length); return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / Math.max(1, a.length)); };
  R.pictureRects = ctx.sys.displays.menuPictures().map(p => [p.x, p.y, p.w, p.h].map(Math.round));
  R.pictureStddev = R.pictureRects.map(r => deviation(...r));
  R.picturePixelsPass = R.pictureStddev.every(v => v > 4);
  R.portal4Readback = deviation(1920, 144, 640, 880) > 4;
  {
    const [rx, ry, rw, rh] = R.pictureRects[0], pts = (ctx.sys.director.course() || []).map(p => p.pos || p), wx = pts.reduce((s, p) => s + p.x, 0) / pts.length, wz = pts.reduce((s, p) => s + p.z, 0) / pts.length, hd = Math.atan2(pts.at(-1).z - pts[0].z, pts.at(-1).x - pts[0].x), ch = Math.cos(hd), sh = Math.sin(hd), xs = pts.map(p => (p.x - wx) * ch + (p.z - wz) * sh), ys = pts.map(p => (p.x - wx) * sh - (p.z - wz) * ch), mpp = (Math.max(...xs) - Math.min(...xs)) / (rw * .8), samples = pts.map((p, i) => [rx + rw * .1 + (xs[i] - Math.min(...xs)) / (Math.max(...xs) - Math.min(...xs)) * rw * .8, ry + rh * .52 - ys[i] / mpp]);
    const magentaAt = (x, y) => { for (let yy = Math.max(0, Math.round(y) - 8); yy <= Math.min(1023, Math.round(y) + 8); yy++) for (let xx = Math.max(0, Math.round(x) - 8); xx <= Math.min(2559, Math.round(x) + 8); xx++) { const i = ((1023 - yy) * 2560 + xx) * 4; if (px[i] > 130 && px[i + 2] > 100 && px[i + 1] < 150) return true; } return false; };
    R.routeGatePixels = samples.filter(p => magentaAt(p[0], p[1])).length; R.routePixelsPass = R.routeGatePixels === samples.length;
  }
}
R.focusStates = [];
for (const id of ['mission', 'free', 'tod0', 'tod2', 'viewCockpit', 'settings', 'about']) {
  ctx.sys.displays.setMenuFocus(id); await wait(20); check(); R.focusStates.push([id, R.registeredBoxes, R.targetsSeparated]);
}
const planted = ctx.sys.displays.checkMenuLayout([{ id: 'planted-overlap', kind: 'target', x: 72, y: 344, w: 90, h: 90 }]);
R.plantedOverlapFails = planted.some(e => e.includes('targets'));
if (!R.plantedOverlapFails) throw new Error('planted overlap was not detected');
const plantedText = ctx.sys.displays.checkMenuLayout([
  { id: 'planted-text-a', kind: 'text', x: 72, y: 344, w: 220, h: 40, textWidth: 220 },
  { id: 'planted-text-b', kind: 'text', x: 120, y: 360, w: 220, h: 40, textWidth: 220 },
  { id: 'planted-text-width', kind: 'text', x: 300, y: 500, w: 20, h: 30, textWidth: 180 },
  { id: 'planted-text-edge', kind: 'text', x: portrait ? 30 : 60, y: portrait ? 282 : 338, w: 80, h: 30, textWidth: 80, background: 'missing-picture' },
]);
R.plantedOnPictureFails = plantedText.some(e => e.startsWith('text-on-picture:'));
const onDisc = ctx.sys.displays.checkMenuLayout([{ id: 'planted-disc', kind: 'mark', x: 300, y: 500, w: 40, h: 40 }, { id: 'planted-name', kind: 'text', x: 290, y: 510, w: 60, h: 24, textWidth: 60 }]);
R.plantedOnDiscFails = onDisc.some(e => e.startsWith('text-on-mark:planted') || e.includes('planted-disc'));
if (!R.plantedOnPictureFails || !R.plantedOnDiscFails) throw new Error('planted text on a picture or disc was not detected');
R.plantedTextFails = plantedText.some(e => e.startsWith('texts:'));
R.plantedTextWidthFails = plantedText.some(e => e.startsWith('text-width:'));
R.plantedTextEdgeFails = plantedText.some(e => e.startsWith('text:'));
if (!R.plantedTextFails || !R.plantedTextWidthFails || !R.plantedTextEdgeFails) throw new Error('planted text cases were not detected');
const undrawn = ctx.sys.displays.checkMenuLayout([{ id: 'planted-undrawn', kind: 'target', x: 2200, y: 200, w: 120, h: 80, label: 'Undrawn' }]);
R.plantedUndrawnFails = undrawn.some(e => e.startsWith('target-undrawn:'));
if (!R.plantedUndrawnFails) throw new Error('undrawn target was not detected');
if (R.errors.length || !R.targetsSeparated) throw new Error('layout: ' + R.errors.join(' | '));
return R;