// Round-two cockpit UI contract check. Run with tools/shot.mjs --live --eval "$(cat work/u_base/tests/round2-ui.js)".
const wait = ms => new Promise(r => setTimeout(r, ms));
const R = {};
ctx.actions.menu();
await wait(180);
const targets = ctx.sys.displays.menuTargets?.() || [];
R.fullLabels = ['mission', 'free', 'settings', 'controls', 'about'].every(id => targets.find(t => t.id === id)?.label?.length > 1);
R.noOverlap = targets.every((a, i) => targets.slice(i + 1).every(b => a.id === b.id || a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y));
const frame = ctx.sys.camera.frameRect({ x: 0, y: 680, w: 1440, h: 180 }, { w: 1440, h: 900 }, { top: 24, bottom: 12 });
R.frame = { finite: [frame.yaw, frame.pitch, frame.fov].every(Number.isFinite), corners: frame.projectedCorners?.length === 4, fov: +frame.fov.toFixed(1) };
R.menuDasOff = ctx.hmd.das === 'off';
const before = ctx.env.tod; ctx.actions.setTod(12); await wait(80); R.todChanged = before !== ctx.env.tod;
ctx.actions.start('mission');
const pitch = [];
for (let i = 0; i < 12; i++) { await wait(35); pitch.push(+((ctx.head.pitch * 180) / Math.PI).toFixed(1)); }
R.handoffFrames = pitch.length; R.handoffMoves = Math.max(...pitch) - Math.min(...pitch) > 1;
R.statePlaying = ctx.game.state === 'playing';
ctx.actions.pause(true); await wait(100); R.paused = ctx.game.state === 'paused'; ctx.actions.pause(false); await wait(100); R.resumed = ctx.game.state === 'playing';
return R;
