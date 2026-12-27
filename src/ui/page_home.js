const TODS = [['tod0', 'Morning', 8], ['tod1', 'Noon', 12], ['tod2', 'Golden hour', 17.4], ['tod3', 'Dusk', 18.6], ['tod4', 'Night', 23]];

export function create(ctx) {
  const selected = h => Math.abs((ctx.env.tod ?? 17.4) - h) < .45;
  const active = (state, id) => state.focus === id || state.hover === id ? 'focus' : '';
  const pictureState = (state, id) => active(state, id) || (!(state.focus || state.hover) && id === 'mission' ? 'selected' : '');
  const choice = (t, id, text, x, y, w, h, on, state) => {
    const focus = state.focus === id, bright = on || focus;
    t.fill(x, y, w, h, bright ? t.colors.active : [0.025, .04, .05]);
    t.frame(x, y, w, h, focus ? t.colors.text : bright ? t.colors.active : t.colors.rule, focus ? 5 : 2);
    t.rich(text, x + w / 2, y + h * .62, 28, bright ? [0.01, .025, .03] : t.colors.text, 700, 'center');
    t.target(id, x, y - 8, w, h + 10, text);
  };
  const timeRail = (t, state, x, y, w, portrait = false) => {
    // Discs lie on the arc; the names share one line that is clear of the lowest disc.
    const horizon = y + (portrait ? 70 : 92), amp = portrait ? 50 : 68, big = portrait ? 20 : 24, small = portrait ? 14 : 16, names = horizon + (portrait ? 68 : 78), size = portrait ? 24 : 30;
    const positions = [.08, .32, .56, .78, .92];
    const arcRise = q => q <= .56 ? amp * Math.sin(Math.PI * Math.max(0, Math.min(1, (q - .08) / .48))) : q <= .78 ? 0 : -24 * (q - .78) / .14;
    t.line(x, horizon, w, t.colors.rule, 2);
    const arc = []; for (let i = 0; i <= 48; i++) { const q = i / 48; arc.push([x + q * w, horizon - arcRise(q)]); }
    t.polyline(arc, t.colors.rule, 3);
    for (let i = 0; i < 5; i++) {
      const [id, label, hour] = TODS[i], cx = x + positions[i] * w, cy = horizon - arcRise(positions[i]);
      const on = selected(hour), lit = active(state, id), r = on ? big : small, weight = on ? 700 : 400;
      t.disc(cx, cy, r, on ? t.colors.active : t.colors.muted);
      if (i === 4) t.disc(cx + r * .42, cy - r * .26, r * .82, t.colors.back);
      if (lit) { t.circle(cx, cy, r + 7, t.colors.text, 4); const lw = t.textWidth(label, size, weight); t.line(cx - lw / 2, names + 9, lw, t.colors.text, 3); }
      t.rich(label, cx, names, size, t.colors.text, weight, 'center');
      const l = i ? (positions[i - 1] + positions[i]) / 2 : 0, e = i < 4 ? (positions[i] + positions[i + 1]) / 2 : 1;
      const x0 = Math.round(x + l * w), x1 = Math.round(x + e * w);
      t.target(id, x0, y - 6, x1 - x0, names + 14 - (y - 6), label);
    }
  };
  const bottom = (t, state, x, y, w) => {
    t.rich('Start in', x, y + 28, 30, t.colors.muted, 400);
    choice(t, 'viewCockpit', 'Cockpit', x + 150, y, 190, 70, ctx.view !== 'chase', state);
    choice(t, 'viewChase', 'Outside', x + 350, y, 190, 70, ctx.view === 'chase', state);
    const links = [['settings', 'Settings'], ['controls', 'Controls'], ['about', 'About']];
    links.forEach(([id, label], i) => {
      const portrait = w < 700, xx = portrait ? x + i * 184 : x + w - 492 + i * 164, by = portrait ? y + 86 : y, focus = state.focus === id;
      t.rich(label, xx, by + 43, 30, focus ? t.colors.text : t.colors.active, focus ? 700 : 400);
      if (focus) t.line(xx, by + 54, 120, t.colors.text, 3);
      t.target(id, xx - 18, by - (portrait ? 14 : 6), 150, portrait ? 80 : 88, label);
    });
  };
  return {
    name: 'home',
    draw(t, state) {
      const portrait = ctx.cssSize.x < 600;
      if (portrait) {
        const x = 40, w = 560, top = 128;
        t.rich('Through the jet', x, top + 68, 60, t.colors.text, 700);
        t.sentence('Fly an F-35 and see what its pilot sees.', x, top + 110, w, 27, t.colors.text, 1.28);
        t.pictureButton('mission', 'Mission', 'Fly the route, down drones', x, top + 140, w, 202, 'map', pictureState(state, 'mission'));
        const run = ctx.modes?.get?.('run'), half = run ? 274 : w;
        t.pictureButton('free', 'Free flight', 'Go anywhere', x, top + 354, half, 202, 'camera', pictureState(state, 'free'));
        if (run) t.pictureButton('run', 'Run', 'Race in the snow', x + 286, top + 354, half, 202, 'course', pictureState(state, 'run'));
        timeRail(t, state, x, top + 568, w, true);
        bottom(t, state, x, top + 730, w);
        return;
      }
      const x = 72, left = 1776, modes = ctx.modes?.list?.() || [], hasRun = modes.some(m => m.id === 'run');
      t.rich('Through the jet', x, 246, 96, t.colors.text, 700);
      t.rich('Fly an F-35 and see what its pilot sees.', x, 306, 34, t.colors.muted, 400);
      const gap = 24, count = hasRun ? 3 : 2, bw = (left - gap * (count - 1)) / count;
      t.pictureButton('mission', 'Mission', hasRun ? 'Fly the route, down the drones' : 'Fly the route, down the drones, dodge the missile', x, 344, bw, 330, 'map', pictureState(state, 'mission'));
      t.pictureButton('free', 'Free flight', 'Go anywhere, no goals', x + bw + gap, 344, bw, 330, 'camera', pictureState(state, 'free'));
      if (hasRun) t.pictureButton('run', 'Run', modes.find(m => m.id === 'run').blurb, x + (bw + gap) * 2, 344, bw, 330, 'course', pictureState(state, 'run'));
      timeRail(t, state, x, 690, left, false);
      bottom(t, state, x, 908, left);
    },
    targets() { return ['mission', 'free', 'run', 'settings', 'controls', 'about', 'viewCockpit', 'viewChase', 'tod0', 'tod1', 'tod2', 'tod3', 'tod4']; },
  };
}
