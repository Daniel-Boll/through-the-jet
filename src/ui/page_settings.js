// owner: ui. Settings on the cockpit display: four tabs. Meaning, steps and saved keys are those of the first settings list.
import { frame } from './page_frame.js';
const num = (v, d) => Number.isFinite(v) ? v : d, clamp = (v, a, b) => Math.max(a, Math.min(b, v)), pct = v => `${Math.round(v * 100)}%`;
const clock = h => { const m = Math.round(Math.min(h, 23.99) * 60); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
const TABS = [['tabHelmet', 'Helmet'], ['tabHandling', 'Handling'], ['tabPicture', 'Picture'], ['tabSound', 'Sound']];
const QUALITY = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']];

export function create(ctx) {
  const S = ctx.settings, H = ctx.hmd, inRun = () => ctx.game.mode === 'run'; // Run has its own light and no helmet camera: those settings are left out while it is on
  let tab = 'tabHelmet';
  const ranges = { // [min, max, step, read, write, text]
    strength: [0, 1, .05, () => num(H.strength, 1), v => { H.strength = v; }, pct],
    sensitivity: [.2, 3, .05, () => num(S.sensitivity, 1), v => { S.sensitivity = v; }, v => v.toFixed(2)],
    motion: [0, 1, .05, () => num(S.motion, 1), v => { S.motion = v; }, pct],
    volume: [0, 1, .02, () => num(S.volume, .7), v => { S.volume = v; }, pct],
    tod: [0, 24, .1, () => num(ctx.env.tod, 17.4), v => { if (ctx.uiSaved) ctx.uiSaved.tod = v; ctx.actions.setTod?.(v); }, clock],
  };
  const ids = {
    tabHelmet: ['strength', 'polarityWhite', 'polarityBlack', 'fieldVisor', 'fieldReal', 'nightCam'],
    tabHandling: ['sensitivity', 'mouseLook', 'mouseFly', 'invertY', 'autoGcas'],
    tabPicture: ['qualitylow', 'qualitymedium', 'qualityhigh', 'qualityultra', 'tod', 'motion'],
    tabSound: ['volume', 'muted', 'voice'],
  };
  const tabs = () => { if (!inRun()) return TABS; if (tab === 'tabHelmet') tab = 'tabHandling'; return TABS.slice(1); };
  const slider = (t, f, id, label, y, w) => { const r = ranges[id], v = r[3](); t.slider(id, label, f.x, y, w, (v - r[0]) / (r[1] - r[0]), r[5](v), f.p ? 28 : 32); };
  // A name with its choices on one line; on a phone held upright the choices go below when they need the width.
  const choices = (t, f, label, list, y, w) => {
    const size = f.p ? 28 : 32, gap = 12, nameW = f.p ? 0 : 250, cw = (w - nameW - gap * (list.length - 1)) / list.length, cy = f.p ? y + 40 : y;
    t.rich(label, f.x, f.p ? y + 24 : y + 46, size, t.colors.text, 400);
    list.forEach(([id, text, on], i) => t.choice(id, text, f.x + nameW + i * (cw + gap), cy, cw, on, f.p ? 66 : 70, f.p ? 26 : 28));
  };
  const note = (t, f, text, y, w) => t.sentence(text, f.x, y, w, f.p ? 24 : 26, t.colors.muted, 1.25);
  const draw = {
    tabHelmet(t, f) {
      const w = f.p ? f.w : 780, y = f.y;
      slider(t, f, 'strength', 'See-through strength', y, w);
      choices(t, f, 'Infrared', [['polarityWhite', 'White hot', H.polarity !== 'black'], ['polarityBlack', 'Black hot', H.polarity === 'black']], y + (f.p ? 96 : 122), w);
      choices(t, f, 'Display field', [['fieldVisor', 'Whole visor', H.field !== 'real'], ['fieldReal', 'True 40 x 30', H.field === 'real']], y + (f.p ? 208 : 222), w);
      if (!f.p) note(t, f, 'The real display is 40 by 30 degrees.', y + 330, w);
      t.switch('nightCam', 'Night camera', f.x, y + (f.p ? 320 : 366), w, !!H.nightCam, f.p ? 28 : 32);
      if (!f.p) note(t, f, 'Brightens the view outside in the dark.', y + 462, w);
      if (f.p) t.cameraPicture(f.x, y + 396, w, 184, '', 'helmet'); else t.cameraPicture(f.x + 860, y, 916, 560, '', 'helmet');
    },
    tabHandling(t, f) {
      const w = f.p ? f.w : 1100, y = f.y;
      slider(t, f, 'sensitivity', 'Look sensitivity', y, w);
      if (inRun()) { t.switch('invertY', 'Invert pitch', f.x, y + 116, w, !!S.invertY, f.p ? 28 : 32); return; }
      choices(t, f, 'Mouse', [['mouseLook', 'Looks around', S.mouseMode !== 'fly'], ['mouseFly', 'Steers the jet', S.mouseMode === 'fly']], y + 122, w);
      note(t, f, 'The keyboard flies in both.', y + (f.p ? 262 : 230), w);
      t.switch('invertY', 'Invert pitch', f.x, y + (f.p ? 300 : 272), w, !!S.invertY, f.p ? 28 : 32);
      t.switch('autoGcas', 'Ground avoidance', f.x, y + (f.p ? 392 : 372), w, S.autoGcas !== false, f.p ? 28 : 32);
      note(t, f, 'Pulls up for you before a crash.', y + (f.p ? 488 : 468), w);
    },
    tabPicture(t, f) {
      const w = f.p ? f.w : 1100, y = f.y;
      choices(t, f, 'Quality', QUALITY.map(([q, text]) => [`quality${q}`, text, (ctx.quality || 'high') === q]), y, w);
      if (!inRun()) slider(t, f, 'tod', 'Time of day', y + (f.p ? 146 : 122), w);
      const my = y + (f.p ? 268 : 244) - (inRun() ? 122 : 0); slider(t, f, 'motion', 'Motion and shake', my, w);
      note(t, f, 'Set to 0% if movement bothers you.', my + (f.p ? 116 : 120), w);
    },
    tabSound(t, f) {
      const w = f.p ? f.w : 1100, y = f.y;
      slider(t, f, 'volume', 'Volume', y, w);
      t.switch('muted', 'Mute', f.x, y + 116, w, !!S.muted, f.p ? 28 : 32);
      t.switch('voice', 'Spoken warnings', f.x, y + 216, w, !!S.voice, f.p ? 28 : 32);
      note(t, f, "Uses your browser's voice.", y + 312, w);
    },
  };
  const setRange = (id, detail) => {
    const [min, max, step, read, write] = ranges[id], raw = detail.delta ? read() + detail.delta * step : min + clamp(num(detail.value, 0), 0, 1) * (max - min);
    const v = clamp(Math.round(raw / step) * step, min, max); if (Math.abs(v - read()) < step * .01) return;
    write(+v.toFixed(4)); if (id === 'volume') ctx.sys.audio?.play?.('tick');
  };
  return {
    name: 'settings',
    draw(t) { const list = tabs(); draw[tab](t, frame(t, ctx, 'Settings', list, tab)); },
    targets: () => [...tabs().map(q => q[0]), ...ids[tab].filter(id => !inRun() || !['tod', 'autoGcas', 'mouseLook', 'mouseFly'].includes(id)), 'back'],
    opened() { tabs(); },
    sliderIds: Object.keys(ranges),
    action(id, detail = {}) {
      if (draw[id]) tab = id;
      else if (ranges[id]) setRange(id, detail);
      else if (id === 'nightCam') ctx.actions.toggleNightCam?.();
      else if (id === 'invertY' || id === 'autoGcas' || id === 'muted' || id === 'voice') S[id] = !S[id];
      else if (id === 'polarityWhite' || id === 'polarityBlack') { if ((id === 'polarityBlack') !== (H.polarity === 'black')) ctx.actions.togglePolarity?.(); }
      else if (id === 'fieldVisor' || id === 'fieldReal') { if ((id === 'fieldReal') !== (H.field === 'real')) ctx.actions.toggleField?.(); }
      else if (id === 'mouseLook' || id === 'mouseFly') S.mouseMode = id === 'mouseFly' ? 'fly' : 'look';
      else if (id.startsWith('quality')) ctx.setQuality?.(id.slice(7));
      else return false;
      ctx.uiSave?.(); return true;
    },
  };
}
