// The three ways on, in one row.
const actions = (t, state, list, x, y, w, gap, size) => list.forEach(([id, text], i) => t.button(id, text, x + i * (w + gap), y, w, 72, state.focus === id ? 'focus' : i ? '' : 'selected', size));
// What was done and what it brought: name, detail, points.
const scoreTable = (t, rows, total, x, y, w, size, step) => {
  for (const [name, detail, points] of rows) { t.label(name, x, y, size, t.colors.muted); t.label(detail, x + w * .42, y, size, t.colors.text); t.label(String(points), x + w, y, size, points < 0 ? t.colors.warning : t.colors.text, 1); y += step; }
  t.line(x, y - step * .62, w, t.colors.rule, 2); t.rich('Score', x, y + step * .2, size * 1.15, t.colors.text, 700); t.rich(String(total), x + w, y + step * .2, size * 1.15, t.colors.text, 700, 'right');
};
const timeText = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

const missionScoreRows = ctx => ctx.game.result?.scoreRows || [];

function legend(t, x, y, size, kinds) {
  const k = size / 22, step = { hit: 92, missed: 130, fly: 116, path: 0 }, name = { hit: 'Hit', missed: 'Missed', fly: 'To fly', path: 'Your path' };
  for (const kind of ['hit', 'missed', 'fly', 'path']) {
    if (!kinds[kind]) continue; const cx = x + 8 * k, cy = y - 7 * k;
    if (kind === 'hit') { t.circle(cx, cy, 8 * k, t.colors.selected, 2); t.disc(cx, cy, 3 * k, t.colors.selected); } else if (kind === 'missed') t.cross(cx, cy, 7 * k); else if (kind === 'fly') t.circle(cx, cy, 8 * k, t.colors.text, 2); else t.pathSample(x, cy, t.colors.selected);
    t.label(name[kind], x + (kind === 'path' ? 16 + 22 * k : 24 * k), y, size, t.colors.text); x += step[kind] * k;
  }
}

function missionPage(t, state, ctx, portrait) {
  const r = ctx.game.result || {}, success = r.success !== false, heading = success ? 'Mission complete' : 'Mission failed', score = r.score ?? ctx.game.score ?? 0, time = timeText(r.time ?? ctx.game.time ?? 0), rows = missionScoreRows(ctx), gates = ctx.game.gates || [];
  const hit = gates.some(g => g.passed && !g.missed), missed = gates.some(g => g.missed), toFly = gates.some(g => !g.passed), kinds = { hit, missed, fly: toFly, path: (ctx.sys.track?.count || 0) > 1 }, again = [['mission', 'Fly it again'], ['free', 'Free flight'], ['menu', 'Main menu']];
  if (portrait) {
    const x = 40, w = 560;
    t.rich(heading, x, 188, 46, success ? t.colors.text : t.colors.warning, 700);
    if (!success && r.reason) t.sentence(r.reason, x, 222, w, 24, t.colors.text);
    t.mapPicture(x, 256, w, 244, '', { fitOwn: true });
    legend(t, x, 534, 24, kinds);
    t.rich(`Grade  ${r.grade}`, x, 592, 36, success ? t.colors.selected : t.colors.warning, 700); t.rich(`Time  ${time}`, x + w, 592, 28, t.colors.text, 400, 'right');
    scoreTable(t, rows, score, x, 634, w, 24, 29);
    actions(t, state, again, x, 884, 180, 10, 25);
    return;
  }
  const x = 72, mapW = 1130, mapY = 284, mapH = 580, rail = 1248, w = 634;
  t.rich(heading, x, 226, 66, success ? t.colors.text : t.colors.warning, 700);
  if (!success && r.reason) t.sentence(r.reason, x, 266, mapW, 32, t.colors.text);
  t.mapPicture(x, mapY, mapW, mapH, '', { fitOwn: true });
  legend(t, x, 910, 28, kinds);
  t.rich(`Grade  ${r.grade}`, rail, 330, 60, success ? t.colors.selected : t.colors.warning, 700); t.rich(`Time  ${time}`, rail + w, 330, 38, t.colors.text, 400, 'right');
  scoreTable(t, rows, score, rail, 414, w, 32, 54);
  actions(t, state, again, rail, 874, 202, 14, 28);
}

function runPage(t, state, ctx, portrait) {
  const r = ctx.game.result || {}, rows = Array.isArray(r.rows) ? r.rows.slice(0, 16) : [], course = Array.isArray(r.course) ? r.course : [];
  const important = /^(time|place|medal|best lap)$/i, main = rows.filter(q => important.test(String(q[0]))).slice(0, 4), compact = rows.filter(q => !important.test(String(q[0])));
  const again = [['race', 'Race again'], ['free', 'Free flight'], ['menu', 'Main menu']];
  const valueColor = row => row[2] === 'good' ? t.colors.selected : row[2] === 'bad' ? t.colors.warning : t.colors.text;
  if (portrait) {
    const x = 40, w = 560; t.rich(r.title || 'Run', x, 188, 46, t.colors.text, 700); t.coursePicture(course, x, 220, w, 220);
    let y = 480; for (const row of main) { t.label(row[0], x, y, 24, t.colors.muted); t.label(row[1], x + 300, y, 26, valueColor(row), 1); y += 34; }
    const cols = [x, x + 300]; for (let i = 0; i < compact.length; i++) { const col = i % 2, yy = 636 + Math.floor(i / 2) * 36; t.label(compact[i][0], cols[col], yy, 22, t.colors.muted); t.label(compact[i][1], cols[col] + 260, yy, 22, valueColor(compact[i]), 1); }
actions(t, state, again, x, 884, 180, 10, 25); return;
  }
  const x = 72, mapW = 1130, rail = 1248, w = 634; t.rich(r.title || 'Run', x, 226, 66, t.colors.text, 700); t.coursePicture(course, x, 284, mapW, 580);
  let y = 330; for (const row of main) { t.label(row[0], rail, y, 36, t.colors.muted); t.rich(String(row[1]), rail + w, y, 42, valueColor(row), 700, 'right'); y += 60; }
  y += 10; for (let i = 0; i < compact.length; i++) { const cx = rail + (i % 2) * 330, yy = y + Math.floor(i / 2) * 46; t.label(compact[i][0], cx, yy, 27, t.colors.muted); t.label(compact[i][1], cx + 304, yy, 27, valueColor(compact[i]), 1); }
  actions(t, state, again, rail, 874, 202, 14, 28);
}

export function create(ctx) {
  return { name: 'debrief', draw(t, state) {
    const portrait = ctx.cssSize.x < 600, run = typeof ctx.game.result?.title === 'string' && Array.isArray(ctx.game.result?.rows);
    if (run) runPage(t, state, ctx, portrait); else missionPage(t, state, ctx, portrait);
  }, targets() { return [Array.isArray(ctx.game.result?.rows) ? 'race' : 'mission', 'free', 'menu']; } };
}
