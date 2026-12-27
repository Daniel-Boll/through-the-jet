// owner: ui. Controls on the cockpit display, one device at a time. Which device is shown is a choice of this page only.
import { frame } from './page_frame.js';
const TABS = { mouse: ['deviceMouse', 'Keyboard'], pad: ['devicePad', 'Gamepad'], touch: ['deviceTouch', 'Touch'] }, ROW = 46;

export function create(ctx) {
  let device = '', page = 0;
  const own = () => TABS[ctx.input.device] ? ctx.input.device : 'mouse', shown = () => device || own();
  const values = c => (shown() === 'pad' ? [c.pad] : shown() === 'touch' ? [c.touch] : c.keys || []).filter(Boolean);
  // Groups stay whole; a column holds twelve lines, a page two columns (one on a phone held upright).
  const pages = () => {
    const groups = []; const run = ctx.modes?.get?.('run')?.controls || []; for (const c of ctx.game.mode === 'run' ? run : [...(ctx.controls || []), ...run]) { const v = values(c); if (!v.length) continue; let g = groups.find(q => q.name === c.group); if (!g) groups.push(g = { name: c.group, rows: [] }); g.rows.push([c.label, v]); }
    const columns = []; let left = 0; for (const g of groups) { const need = g.rows.length + 1; if (need > left) { columns.push([]); left = 12; } columns[columns.length - 1].push(g); left -= need; }
    const per = ctx.cssSize.x < 600 ? 1 : 2, out = []; for (let i = 0; i < columns.length; i += per) out.push(columns.slice(i, i + per)); return out.length ? out : [[]];
  };
  return {
    name: 'controls',
    draw(t) {
      const order = [own(), ...Object.keys(TABS).filter(k => k !== own())], f = frame(t, ctx, 'Controls', order.map(k => TABS[k]), TABS[shown()][0]);
      const all = pages(); page = Math.min(page, all.length - 1); const cw = f.p ? f.w : 850;
      all[page].forEach((column, i) => {
        const x = f.x + i * (f.w - cw); let y = f.y - 6;
        for (const g of column) { t.rich(g.name, x, y + 32, f.p ? 28 : 32, t.colors.active, 700); y += ROW; for (const [label, v] of g.rows) { t.infoRow(label, x, y, cw, v, f.p ? 25 : 28); y += ROW; } }
      });
      if (all.length < 2) return;
      const by = f.p ? 916 : 912; t.button('controlsPrev', f.p ? '<' : 'Previous', f.x, by, f.p ? 90 : 200, 76, '', 28, true);
      t.rich(`${page + 1} / ${all.length}`, f.x + (f.p ? 145 : 270), by + 48, 28, t.colors.text, 700, 'center'); t.button('controlsNext', f.p ? '>' : 'Next', f.x + (f.p ? 200 : 340), by, f.p ? 90 : 200, 76, '', 28, true);
    },
    targets: () => [...Object.values(TABS).map(q => q[0]), ...(pages().length > 1 ? ['controlsPrev', 'controlsNext'] : []), 'back'],
    opened() { device = ''; page = 0; },
    action(id) {
      const k = Object.keys(TABS).find(q => TABS[q][0] === id), n = pages().length;
      if (k) { device = k; page = 0; return true; }
      if (id === 'controlsNext' || id === 'controlsPrev') { page = (page + (id === 'controlsNext' ? 1 : n - 1)) % n; return true; }
      return false;
    },
  };
}
