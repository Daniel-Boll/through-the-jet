// Page-side probes for shot.mjs --eval. Usage: --eval "$(cat tests/run_probe.js) <code>"
// patch(x, y, w, h): mean / min / max luma 0..1 of a screen rectangle (fractions, origin top left); expo(): [E, adapted luminance] of post.js
const R = ctx.renderer, G = ctx.gl;
const patch = (x, y, w, h) => {
  const W = G.drawingBufferWidth, H = G.drawingBufferHeight, pw = Math.max(1, W * w | 0), ph = Math.max(1, H * h | 0), px = new Uint8Array(pw * ph * 4);
  G.bindFramebuffer(G.FRAMEBUFFER, null); G.readPixels(W * x | 0, H - (H * y | 0) - ph, pw, ph, G.RGBA, G.UNSIGNED_BYTE, px); R.resetState();
  let sum = 0, lo = 1, hi = 0; for (let i = 0; i < px.length; i += 4) { const l = (.2126 * px[i] + .7152 * px[i + 1] + .0722 * px[i + 2]) / 255; sum += l; lo = Math.min(lo, l); hi = Math.max(hi, l); }
  return [+(sum / (pw * ph)).toFixed(3), +lo.toFixed(3), +hi.toFixed(3)];
};
const expo = () => { const t = ctx.sys.post.stat, b = new Uint16Array(4); R.readRenderTargetPixels(t, 0, 0, 1, 1, b); return [0, 1].map(i => +sim.THREE.DataUtils.fromHalfFloat(b[i]).toFixed(3)); };
// sheet(n): a 2x2 contact sheet over the page (capture with --dom); call add(label) right after a step
const sheet = () => { const c = document.createElement('canvas'); c.width = innerWidth; c.height = innerHeight; c.style.cssText = 'position:fixed;left:0;top:0;width:100%;height:100%;z-index:99999'; document.body.appendChild(c); const g = c.getContext('2d'); let i = 0;
  return label => { const w = c.width / 2, h = c.height / 2, x = i % 2 * w, y = (i >> 1) * h; g.drawImage(ctx.renderer.domElement, x, y, w, h); g.fillStyle = '#000'; g.fillRect(x, y + h / 2 - 2, 260, 26); g.fillStyle = '#fff'; g.font = '18px monospace'; g.fillText(label, x + 8, y + h / 2 + 17); i++; }; };
