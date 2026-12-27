const modeLine = ctx => {
  const mode = ctx.game.mode;
  return ctx.game.objective?.title || (mode === 'mission' ? 'Fly through the rings' : mode === 'run' ? 'Complete the course' : 'Free flight');
};

const gateLine = ctx => {
  const gates = ctx.game.gates || [], hit = gates.filter(g => g.passed && !g.missed).length, missed = gates.filter(g => g.missed).length;
  return gates.length ? `Rings: ${hit} hit, ${missed} missed, ${Math.max(0, gates.length - hit - missed)} to fly` : '';
};

function actionButton(t, state, id, text, x, y, w = 300, h = 68, selected = false, size = 28) {
  t.button(id, text, x, y, w, h, state.focus === id ? 'focus' : selected ? 'selected' : '', size);
}

export function create(ctx) {
  return {
    name: 'pause',
    draw(t, state) {
      const portrait = ctx.cssSize.x < 600, run = ctx.game.mode === 'run';
      const title = modeLine(ctx), detail = ctx.game.objective?.detail || (ctx.game.mode === 'free' ? 'Let go and the jet flies straight.' : 'Follow the route shown on the map.');
      const gates = gateLine(ctx), s = Math.floor(ctx.game.time || 0), time = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`, score = Math.round(ctx.game.score || 0);
      if (portrait) {
        const x = 40, w = 560;
        t.rich('Paused', x, 188, 48, t.colors.text, 700);
        t.sentence(title, x, 226, w, 28, t.colors.active);
        t.sentence(detail, x, 262, w, 24, t.colors.text);
        if (run) t.coursePicture(ctx.game.course, x, 318, w, 300, true); else t.mapPicture(x, 318, w, 300, '', { route: ctx.game.mode !== 'free', fitOwn: true });
        t.label(gates, x, 656, 24, t.colors.text);
        t.label(`Time  ${time}`, x, 690, 24, t.colors.muted);
        if (ctx.game.mode === 'mission') t.label(`Score  ${score}`, x + 280, 690, 24, t.colors.muted);
        actionButton(t, state, 'resume', 'Resume', x, 728, 180, 76, true, 25);
        actionButton(t, state, 'restart', 'Restart', x + 190, 728, 180, 76, false, 25);
        actionButton(t, state, 'settings', 'Settings', x + 380, 728, 180, 76, false, 25);
        actionButton(t, state, 'controls', 'Controls', x, 824, 180, 76, false, 25);
        actionButton(t, state, 'about', 'About', x + 190, 824, 180, 76, false, 25);
        actionButton(t, state, 'menu', 'Main menu', x + 380, 824, 180, 76, false, 25);
        return;
      }
      const x = 72, mapW = 1180, mapY = 328, mapH = 500, rail = 1300;
      t.rich('Paused', x, 238, 72, t.colors.text, 700);
      t.sentence(title, x, 282, mapW, 32, t.colors.active);
      if (run) t.coursePicture(ctx.game.course, x, mapY, mapW, mapH, true); else t.mapPicture(x, mapY, mapW, mapH, '', { route: ctx.game.mode !== 'free', fitOwn: true });
      t.label(gates, rail, 280, 32, t.colors.text);
      t.label(`Time  ${time}`, rail, 330, 32, t.colors.muted);
      if (ctx.game.mode === 'mission') t.label(`Score  ${score}`, rail + 240, 330, 32, t.colors.muted);
      t.sentence(detail, rail, 396, 560, 32, t.colors.text);
      actionButton(t, state, 'resume', 'Resume', rail, 486, 260, 68, true);
      actionButton(t, state, 'restart', 'Restart', rail + 288, 486, 260, 68);
      actionButton(t, state, 'settings', 'Settings', rail, 590, 260, 68);
      actionButton(t, state, 'controls', 'Controls', rail + 288, 590, 260, 68);
      actionButton(t, state, 'about', 'About', rail, 694, 260, 68);
      actionButton(t, state, 'menu', 'Main menu', rail + 288, 694, 260, 68);
    },
    targets() { return ['resume', 'restart', 'settings', 'controls', 'about', 'menu']; },
  };
}
