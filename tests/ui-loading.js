// Run with tools/shot.mjs --root work/u_a --live --eval "$(cat work/u_a/tests/ui-loading.js)".
// The loader is a display page, so this checks the live target list while a
// later sortie reports progress and after that report is cleared.
const wait = ms => new Promise(r => setTimeout(r, ms));
const result = {};
ctx.game.loading = null;
await wait(220);
const px = new Uint8Array(2560 * 1024 * 4);
ctx.renderer.readRenderTargetPixels(ctx.sys.displays.pcdTarget, 0, 0, 2560, 1024, px);
let land = 0;
for (let y = 344; y < 570; y += 4) for (let x = 72; x < 948; x += 4) {
  const i = ((1023 - y) * 2560 + x) * 4, r = px[i], g = px[i + 1], b = px[i + 2];
  if (g > b * 1.12 && g > r * .82 && r > b * 1.08) land++;
}
result.missionLandPixels = land;
if (land < 3000) throw new Error('mission picture has no land colours: ' + land);
ctx.game.loading = { p: 0.42, label: 'Forming clouds' };
await wait(180);
result.loadingTarget = ctx.sys.displays.menuTargets().some(t => t.id === 'loading-status');
result.loadingPage = ctx.sys.displays.checkMenuLayout().length === 0;
ctx.game.loading = { p: 0.87, label: 'Compiling shaders' };
await wait(180);
result.progressLabel = ctx.game.loading.label === 'Compiling shaders';
ctx.game.loading = null;
await wait(220);
result.cleared = !ctx.sys.displays.menuTargets().some(t => t.id === 'loading-status');
if (!result.loadingTarget || !result.loadingPage || !result.progressLabel || !result.cleared) throw new Error('loading page state failed: ' + JSON.stringify(result));
return result;
