// Two loaders. The first load is the outline layer in shell.html, on screen before this script runs. Later loading
// (Run) is a page on the real cockpit display.
const clamp = (n, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, Number(n) || 0));
const JET = [0, 0, .5, 1.1, .92, 2.7, 1.5, 4.2, 1.7, 6.2, 5.35, 10.2, 5.35, 11.25, 1.95, 12.05, 1.85, 12.6, 3.45, 14.1, 3.45, 14.95, 1.5, 15.6, 1.12, 14.7, .72, 15.7, 0, 15.7];

export function create(ctx) {
  const status = { p: 0, label: 'Shaping the terrain' }, veil = window.__veil;
  const page = {
    name: 'loading',
    draw(t) { // the jet in outline, nose up; light runs down it with the progress
      const portrait = ctx.cssSize.x < 600, x = portrait ? 40 : 72, w = portrait ? 560 : 1776;
      const cx = x + w / 2, top = portrait ? 232 : 224, scale = portrait ? 36 : 38, end = clamp(status.p) * 15.7;
      t.clear(t.colors.back);
      for (const m of [-1, 1]) for (let i = 0; i + 3 < JET.length; i += 2) {
        let [ax, ay, bx, by] = JET.slice(i, i + 4); const at = (px, py) => [cx + m * px * scale, top + py * scale];
        t.polyline([at(ax, ay), at(bx, by)], t.colors.rule, 2);
        if (ay > by) [ax, ay, bx, by] = [bx, by, ax, ay]; if (ay >= end) continue;
        const k = by > end ? (end - ay) / (by - ay) : 1; t.polyline([at(ax, ay), at(ax + (bx - ax) * k, ay + (by - ay) * k)], t.colors.active, portrait ? 4 : 5);
      }
      t.rich(status.label, cx, top + 15.7 * scale + (portrait ? 70 : 66), portrait ? 30 : 34, t.colors.text, 400, 'center');
      t.target('loading-status', x, portrait ? 160 : 176, w, portrait ? 840 : 776, 'Loading', true);
    },
  };
  return {
    page,
    start(mode = 'mission') { return ctx.actions.start?.(mode); },
    menu() { return ctx.actions.menu?.(); },
    /** First load: the outlines in shell.html. */
    progress(p, label) { status.p = clamp(p); if (label) status.label = label; veil?.set(status.p, label); },
    /** Later loading, on the cockpit display. True when the page has to be drawn again. */
    setLoading(value) { const p = clamp(value.p), label = value.label || status.label, changed = p !== status.p || label !== status.label; status.p = p; status.label = label; return changed; },
    finish() { veil?.finish(); },
  };
}
