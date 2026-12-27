// Flight words in the upper left corner: objective, detail, progress, message, quiet help line.
// One transparent canvas in B612, redrawn only when its words, the window or day/night change. The HUD's own symbols are not involved.
// Crash words belong to the crash screen, so nothing is drawn here after a crash.
export function create(ctx) {
  const canvas = document.createElement('canvas'), paint = canvas.getContext('2d'), rows = [];
  canvas.className = 'flight-words'; canvas.setAttribute('aria-hidden', 'true'); canvas.style.cssText = 'position:fixed;pointer-events:none;z-index:4;display:none';
  document.getElementById('ui')?.append(canvas);
  let activity = 0, start = 0, playing = false, title, detail, progress, total, message, help, w, h, night, fontReady = false;
  document.fonts?.load('700 18px B612Embedded').then(() => document.fonts.load('400 18px B612Embedded')).finally(() => { fontReady = true; title = NaN; });
  const active = () => { activity = ctx.time; };
  for (const t of ['keydown', 'pointerdown', 'pointermove', 'wheel']) addEventListener(t, active, { passive: true });

  function wrap(text, width, kind, max) {
    let line = '', n = 0;
    for (const word of String(text).trim().split(/\s+/)) {
      const next = line ? line + ' ' + word : word;
      if (!line || paint.measureText(next).width <= width) line = next; else { rows.push([line, kind]); line = word; if (++n >= max) return; }
    }
    if (line) rows.push([line, kind]);
  }
  function draw() {
    const phone = Math.min(w, h) < 600, size = phone ? 14 : 18, lead = Math.round(size * 1.4), left = Math.max(16, Math.round(w * .04)), top = Math.max(phone ? 12 : 16, Math.round(h * .04));
    const width = Math.min(w - left - (phone ? 92 : 16), phone ? 250 : 380), dpr = Math.min(devicePixelRatio || 1, 2), font = k => `${k === 0 ? 700 : 400} ${size}px B612Embedded, sans-serif`;
    rows.length = 0; paint.font = font(0);
    if (title) wrap(title, width, 0, 2);
    paint.font = font(1); if (detail) wrap(detail, width, 1, 2); if (total > 0) rows.push([`${progress || 0} of ${total}`, 1]); if (message) wrap(message, width, 0, 3); if (help) rows.push([help, 2]);
    if (!rows.length) { canvas.style.display = 'none'; return; }
    const pad = 8, H = rows.length * lead + pad * 2, W = width + pad * 2;
    canvas.width = Math.ceil(W * dpr); canvas.height = Math.ceil(H * dpr);
    canvas.style.cssText = `position:fixed;pointer-events:none;z-index:4;display:block;left:calc(${left - pad}px + env(safe-area-inset-left));top:calc(${top - pad}px + env(safe-area-inset-top));width:${W}px;height:${H}px;opacity:${night ? .62 : 1}`;
    paint.scale(dpr, dpr); paint.textBaseline = 'top'; paint.lineJoin = 'round';
    rows.forEach(([text, kind], i) => {
      const y = pad + i * lead; paint.font = font(kind); paint.globalAlpha = kind === 2 ? .72 : 1;
      paint.shadowBlur = 0; paint.lineWidth = 3; paint.strokeStyle = 'rgba(0,22,8,.5)'; paint.strokeText(text, pad, y);
      paint.shadowColor = 'rgba(60,255,120,.55)'; paint.shadowBlur = 5 * dpr; paint.fillStyle = '#a6ffba'; paint.fillText(text, pad, y);
    });
  }
  function update() {
    const g = ctx.game, o = g.objective, m = g.message, on = g.state === 'playing' && !g.attract && !ctx.ac.crashed;
    if (on && !playing) { start = activity = ctx.time; title = NaN; } playing = on;
    const full = on && (ctx.hmd.on || ctx.view === 'chase'), dev = ctx.input.device;
    const t = full && o?.title || '', d = full && o?.detail || '', p = full && o ? o.progress : 0, n = full && o ? o.total : 0;
    const msg = on && m ? m.text ?? m : '', live = msg && ctx.time - (m.t ?? ctx.time) < 6 ? msg : '';
    const hint = full && g.mode !== 'run' && (dev === 'mouse' || dev === 'pad') && (ctx.time - start < 7 || ctx.time - activity > 8) ? dev === 'pad' ? 'Start: pause   Y: view' : 'Esc: pause   F1: help' : '';
    const dark = ctx.U.uNight.value > .5;
    if (t === title && d === detail && p === progress && n === total && live === message && hint === help && w === ctx.cssSize.x && h === ctx.cssSize.y && dark === night) return;
    title = t; detail = d; progress = p; total = n; message = live; help = hint; w = ctx.cssSize.x; h = ctx.cssSize.y; night = dark; draw();
  }
  return { update, canvas, rows };
}
