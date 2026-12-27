// Bounded flight-path recorder for the pause and debrief maps.
// The hot update path writes into one fixed Float32Array. When it fills, the
// old samples are thinned in place and the spacing doubles. This keeps a long
// sortie visible without allocating or shifting an array every frame.
export function create(ctx, capacity = 2048) {
  const points = new Float32Array(Math.max(32, capacity) * 2);
  let count = 0, spacing = 50, lastX = NaN, lastZ = NaN, lastTime = -1, lastState = '';

  const thin = () => {
    let n = 0;
    for (let i = 0; i < count; i += 2) {
      points[n * 2] = points[i * 2];
      points[n * 2 + 1] = points[i * 2 + 1];
      n++;
    }
    count = n;
    spacing *= 2;
  };

  return {
    points,
    get count() { return count; },
    get spacing() { return spacing; },
    clear() { count = 0; spacing = 50; lastX = lastZ = NaN; lastTime = -1; },
    get(index) { const i = index * 2; return i >= 0 && i + 1 < count * 2 ? [points[i], points[i + 1]] : null; },
    forEach(fn) { for (let i = 0; i < count; i++) fn(points[i * 2], points[i * 2 + 1], i, count); },
    update() {
      const state = ctx.game.state, p = ctx.ac.pos;
      if (state !== lastState) {
        if (state === 'playing' && (lastState === 'menu' || lastState === 'complete' || lastState === '')) this.clear();
        lastState = state;
      }
      if (state !== 'playing') return;
      if (ctx.game.time < lastTime) this.clear();
      lastTime = ctx.game.time;
      const d2 = (p.x - lastX) * (p.x - lastX) + (p.z - lastZ) * (p.z - lastZ);
      if (count && d2 < spacing * spacing) return;
      if (count >= points.length / 2) thin();
      const i = count * 2;
      points[i] = p.x; points[i + 1] = p.z; count++;
      lastX = p.x; lastZ = p.z;
    },
  };
}
