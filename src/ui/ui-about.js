// owner: ui. Static content of the "About this view" sheet. Facts: docs/symbology.md sections 1, 8, 9, 13 and docs/cockpit-airframe.md B2-B8.
// Side profile is drawn from the measured fuselage stations (metres), y up.
const TOP = [[0, 0], [.25, .12], [.5, .23], [1, .4], [1.3, .48], [1.75, .62], [2.2, .98], [2.7, 1.34], [3.3, 1.55], [3.9, 1.52], [4.5, 1.36], [5.1, 1.24], [6.25, 1.18], [7.5, 1.12], [9, 1.07], [11, 1.01], [12.5, .95], [13.34, .9], [14.02, .62]];
const BOT = [[14.02, -.12], [13.34, -.48], [12.5, -.7], [11.75, -.9], [11, -1.07], [10, -.86], [8.25, -.83], [6.25, -.81], [5.5, -.7], [4, -.64], [2.6, -.56], [2, -.58], [1.7, -.61], [1.13, -.44], [.5, -.23], [.25, -.13]];
const K = 15.5, OX = 110, OY = 158, X = s => +(OX + s * K).toFixed(1), Y = y => +(OY - y * K).toFixed(1), P = a => a.map(p => X(p[0]) + ' ' + Y(p[1])).join('L');
const arc = (cx, cy, r, a0, a1) => { const p = a => (cx + r * Math.cos(a * Math.PI / 180)).toFixed(1) + ' ' + (cy - r * Math.sin(a * Math.PI / 180)).toFixed(1); return `M${p(a0)}A${r} ${r} 0 0 0 ${p(a1)}`; };
function cameras() {
  const cams = [[1.58, .62, 135], [6.36, 1.17, 45], [6, -.8, 225], [6.7, -.82, 315]], cx = 232, cy = 155, r = 148; let s = '';
  for (const [st, y, a] of cams) {
    s += `<path d="${arc(cx, cy, r, a - 44, a + 44)}" fill="none" stroke="#f5f4ee" stroke-width="2"/>`;
    const e = (cx + (r - 6) * Math.cos(a * Math.PI / 180)).toFixed(1), f = (cy - (r - 6) * Math.sin(a * Math.PI / 180)).toFixed(1);
    s += `<path d="M${X(st)} ${Y(y)}L${e} ${f}" stroke="#f5f4ee" stroke-opacity=".4" stroke-dasharray="2 4"/><circle cx="${X(st)}" cy="${Y(y)}" r="4.5" fill="#f5f4ee" stroke="#151716" stroke-width="2"/>`;
  }
  return `<svg viewBox="0 0 464 310" role="img" aria-label="Side view of the F-35 with its six infrared cameras: two on top, two on the belly, one on each side of the nose. Together they cover every direction.">
  <path d="M${P([[11.75, .9], [13.53, 2.4], [14.82, 2.4], [13.9, .5]])}Z" fill="#4c4f4a"/><path d="M${P(TOP)}L${P(BOT)}Z" fill="#62625d"/>
  <path d="M${P([[2.25, .6], [2.7, 1.34], [3.3, 1.55], [3.9, 1.52], [4.5, 1.36], [4.9, 1.24], [4.2, .86], [3, .6]])}Z" fill="#26211a"/>
  <path d="M${P([[7.1, .3], [12.4, .3], [11.4, .2], [8.2, .2]])}Z" fill="#454742"/><path d="M${P([[12.7, .34], [15.7, .3], [14.4, .22], [12.9, .24]])}Z" fill="#3c3e3a"/>
  <path d="M${P([[4.22, .4], [4.74, .42], [4.8, -.5], [4.5, -.5]])}Z" fill="#1c1d1b"/>${s}
  <circle cx="${X(1.94)}" cy="${Y(-.13)}" r="7.5" fill="#151716" stroke="#f5f4ee" stroke-width="1.5"/><circle cx="${X(1.94)}" cy="${Y(-.13)}" r="3" fill="#f5f4ee"/>
  <text x="348" y="26">Top, looking back</text><text x="116" y="26" text-anchor="end">Top, ahead</text><text x="348" y="294">Belly, looking back</text><text x="116" y="294" text-anchor="end">Belly, ahead</text></svg>`;
}
// The real display field drawn to scale inside the angle this screen currently shows (vertical fov in degrees, aspect).
export function fieldSvg(fov, asp) {
  const t = d => Math.tan(d * Math.PI / 360), H = Math.min(190, 440 / asp), W = H * asp, w = W * t(40) / (t(fov) * asp), h = H * t(30) / t(fov), cx = 1 + Math.max(W, w) / 2, hf = Math.round(Math.atan(t(fov) * asp) * 360 / Math.PI);
  const box = (a, b, s) => `<rect x="${(cx - a / 2).toFixed(1)}" y="${(1 + (H - b) / 2).toFixed(1)}" width="${a.toFixed(1)}" height="${b.toFixed(1)}" ${s}/>`, beside = W < 240, tx = beside ? cx * 2 + 14 : cx - W / 2 + 10;
  return `<svg viewBox="0 0 464 ${(H + 2).toFixed(0)}" style="max-width:464px" role="img" aria-label="The helmet's real 40 by 30 degree field, drawn to scale against the ${hf} by ${Math.round(fov)} degrees your screen is showing.">${box(W, H, 'fill="#212422" stroke="#8f928b"')}${box(w, h, 'fill="#f5f4ee" fill-opacity=".14" stroke="#f5f4ee" stroke-width="1.5"')}
  <text x="${beside ? tx : cx}" y="${(H / 2 + 5).toFixed(1)}" ${beside ? '' : 'text-anchor="middle"'} style="fill:#f5f4ee">${beside ? 'Real display: ' : ''}40 x 30</text><text x="${tx}" y="${(H - 9).toFixed(1)}">Your screen: ${hf} x ${Math.round(fov)}</text></svg>`;
}
export const aboutHtml = `<div class="ab"><p>The F-35 has no head-up display. Speed, height, targets and the outside picture are projected onto the pilot's visor instead, so they follow wherever the pilot turns their head.</p>
<h3>Six cameras in the skin</h3><p>Six identical infrared cameras look out through small windows in the airframe. Each one covers 95 by 95 degrees, and together they cover every direction. Because they sit on the outside looking out, the floor, seat and wings are not in their picture. That is why the jet seems to vanish when the pilot looks down.</p>
<figure>${cameras()}<figcaption>Dots mark the cameras. The ringed one is on the side of the nose, with a twin on the far side.</figcaption></figure>
<h3>The real picture is smaller</h3><p>The helmet's display spans 40 by 30 degrees, at 1280 by 1024 pixels, in green only. The full visor setting here fills your whole screen instead. You can switch to the true size in Settings.</p>
<figure class="fld"></figure>
<h3>What it costs, and what pilots say</h3><p>Press reports since 2015 have commonly put the helmet at about $400,000. One F-35 pilot has described seeing through the jet as useful for general awareness, and said his squadron used it mainly at night.</p>
<h3>What is simplified here</h3><ul><li>The real display adds light on top of a dark cockpit. Here the cockpit also fades, so the effect is easier to read.</li><li>The infrared picture is computed from temperatures we assigned to an invented coastline.</li><li>The layout of the flight data follows released helmet footage. No public source shows the target, seeker and missile symbols, so those are our own design.</li><li>The delay in the camera picture is shorter than the figure published in 2013.</li><li>Flight handling, missiles and flares are tuned for play.</li></ul>
<p>This is an independent simulation made from public sources. It is not connected to the aircraft's or the helmet's makers.</p></div>`;
