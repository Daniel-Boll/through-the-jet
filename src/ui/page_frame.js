// The frame shared by Settings, Controls and About: title, a row of tabs, the content area and Back, at the same places on every page.
export function frame(t, ctx, title, tabs, chosen) {
  const p = ctx.cssSize.x < 600, x = p ? 40 : 72, w = p ? 560 : 1776;
  t.rich(title, x, p ? 200 : 238, p ? 48 : 72, t.colors.text, 700);
  const gap = p ? 8 : 16, tw = p ? (w - gap * (tabs.length - 1)) / tabs.length : 260, tx = p ? x : x + w - tabs.length * tw - (tabs.length - 1) * gap;
  tabs.forEach(([id, label], i) => t.choice(id, label, tx + i * (tw + gap), p ? 222 : 184, tw, id === chosen, 72, p ? 24 : 28));
  t.button('back', 'Back', p ? 420 : 1648, p ? 916 : 912, p ? 180 : 200, 76, '', 28, true);
  return { p, x, w, y: p ? 322 : 306, bottom: p ? 900 : 890 };
}
