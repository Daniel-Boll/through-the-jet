// owner: ui. About on the cockpit display. Facts: docs/symbology.md sections 1, 8, 9, 13 and docs/cockpit-airframe.md B2-B8.
import { frame } from './page_frame.js';
const TABS = [['aboutHelmet', 'The helmet'], ['aboutCameras', 'The cameras']];
const CAMERAS = [['Top, ahead', 'Looks up and forward.'], ['Top, back', 'Looks up and back.'], ['Belly, ahead', 'Looks down and forward.'], ['Belly, back', 'Looks down and back.'], ['Left side', 'On the left of the nose, looks out to the left.'], ['Right side', 'On the right of the nose, hidden in this drawing.']];
const TEXT = [
  ['What the helmet shows', 'The F-35 has no head-up display. Speed, height, targets and the outside picture are on the visor, so they follow the pilot’s head.'],
  ['The real picture is smaller', 'The helmet’s display covers 40 by 30 degrees, in green only. Here it fills the whole visor. You can choose the true size in Settings.'],
  ['What is simplified', 'The infrared picture is computed for an invented coastline. Flight, missiles and flares are tuned for play.'],
];
const MAKERS = 'This is an independent simulation made from public sources. It is not connected to the aircraft’s or the helmet’s makers.';

export function create(ctx) {
  let tab = 'aboutHelmet', camera = 0;
  return {
    name: 'about',
    draw(t) {
      const f = frame(t, ctx, 'About', TABS, tab), body = f.p ? 25 : 30;
      if (tab === 'aboutHelmet') {
        let y = f.y + 28; const w = f.p ? f.w : 1500;
        for (const [head, text] of TEXT) { t.rich(head, f.x, y, f.p ? 30 : 36, t.colors.active, 700); y = t.sentence(text, f.x, y + (f.p ? 38 : 46), w, body, t.colors.text, 1.28) + (f.p ? 18 : 34); }
        t.sentence(MAKERS, f.x, y - (f.p ? 6 : 0), w, f.p ? 24 : body, t.colors.text, 1.28); return;
      }
      const all = 'Six infrared cameras look out through the skin. Each covers 95 by 95 degrees; together they cover every direction.';
      const pick = (i, x, y, w, h) => t.choice(`camera${i}`, CAMERAS[i][0], x, y, w, camera === i, h, f.p ? 25 : 28);
      if (f.p) {
        t.airframe(f.x, f.y - 6, f.w, 176, camera);
        t.cameraPicture(f.x, f.y + 180, 270, 270, '', camera); CAMERAS.forEach((c, i) => pick(i, f.x + 290, f.y + 180 + i * 68, 270, 62));
        t.sentence(CAMERAS[camera][1], f.x, f.y + 484, 270, 24, t.colors.active, 1.25); return;
      }
      t.sentence(all, f.x, f.y + 26, 1130, body, t.colors.text, 1.28);
      t.airframe(f.x, f.y + 84, 1130, 316, camera);
      CAMERAS.forEach((c, i) => pick(i, f.x + (i >> 1) * 383, f.y + 416 + (i & 1) * 84, 364, 72));
      t.cameraPicture(f.x + 1216, f.y, 560, 560, '', camera); t.rich(CAMERAS[camera][1], f.x, 962, body, t.colors.active, 400);
    },
    targets: () => [...TABS.map(q => q[0]), ...(tab === 'aboutCameras' ? CAMERAS.map((_, i) => `camera${i}`) : []), 'back'],
    action(id) {
      if (id === 'aboutHelmet' || id === 'aboutCameras') { tab = id; return true; }
      if (/^camera[0-5]$/.test(id)) { camera = +id.slice(6); return true; }
      return false;
    },
  };
}
