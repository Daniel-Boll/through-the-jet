// Owner: ui. Contract: create(ctx)->{update(dt), progress(0..1,label), ready()}. DOM overlay inside #ui.
// Reads ctx.game/hmd/view/weapons/controls; acts only through ctx.actions (every call optional) plus plain values in ctx.settings, ctx.hmd.strength and ctx.setQuality().
// Extra ctx.settings written here: mouseMode 'look' (mouse turns the head) | 'fly' (mouse steers the jet), muted, voice (spoken warnings, off by default).
// ctx.input.touch (created on the first touch): stickX right +, stickY pull/down +, throttle 0..1 (follows ac.throttleCmd until dragged),
//   lookX right +, lookY up +. All four axes are -1..1 deflections like a gamepad stick (a rate, not a delta) and return to 0 on release.
import { aboutHtml, fieldSvg } from './ui-about.js';
const TODS = [[8, 'Morning'], [12, 'Noon'], [17.4, 'Golden hour'], [18.6, 'Dusk'], [23, 'Night']];
const KEYN = { Space: 'Space', Escape: 'Esc', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', ControlRight: 'Ctrl', AltLeft: 'Alt', BracketLeft: '[', BracketRight: ']', Comma: ',', Period: '.', Slash: '/', Backquote: '`', Minus: '-', Equal: '=' };
const key = k => KEYN[k] || String(k).replace(/^(Key|Digit)(?=.$)/, '');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const mmss = t => { t = Math.max(0, Math.round(t || 0)); return (t / 60 | 0) + ':' + String(t % 60).padStart(2, '0'); };
const seg = (name, opts, legend) => `<div class="seg" role="radiogroup" aria-label="${legend}">${opts.map(([v, l]) => `<label><input type="radio" name="${name}" value="${v}"><span>${l}</span></label>`).join('')}</div>`;

export function create(ctx) {
  const root = document.getElementById('ui'), canvas = document.getElementById('view'), S = ctx.settings, reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const act = (n, ...a) => { const f = ctx.actions[n]; if (f) return f(...a); };
  const snd = n => ctx.sys.audio?.play?.(n);
  // --- saved preferences
  const KEY = 'through-the-jet', prefs = { view: 'cockpit', tod: null };
  let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
  S.mouseMode = 'look'; S.muted = false; S.voice = false; if (reduce.matches) S.motion = 0;
  for (const k of ['sensitivity', 'motion', 'volume']) if (Number.isFinite(saved[k])) S[k] = saved[k];
  S.autoGcas ??= true; for (const k of ['invertY', 'muted', 'voice', 'autoGcas']) if (typeof saved[k] === 'boolean') S[k] = saved[k];
  if (saved.mouseMode === 'fly') S.mouseMode = 'fly'; if (saved.view === 'chase') prefs.view = 'chase';
  if (Number.isFinite(saved.strength)) ctx.hmd.strength = saved.strength;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ sensitivity: S.sensitivity, motion: S.motion, volume: S.volume, invertY: S.invertY, autoGcas: S.autoGcas, muted: S.muted, voice: S.voice, mouseMode: S.mouseMode, view: prefs.view, strength: ctx.hmd.strength })); } catch {} };
  // --- typeface: B612, drawn for cockpit displays. Optional: skipped offline, never blocks, falls back to system fonts.
  if (navigator.onLine) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'https://fonts.googleapis.com/css2?family=B612:wght@400;700&family=B612+Mono&display=swap'; document.head.append(l); }

  const sunY = h => 36 - 27 * Math.sin((h - 6) / 12 * Math.PI);
  const pts = TODS.map(([h], i) => [50 + i * 100, sunY(h)]);
  const path = 'M0 36' + [[0, 36], ...pts, [500, 66]].map((p, i, a) => { if (!i) return ''; const q = a[i - 1], m = (q[0] + p[0]) / 2; return `C${m} ${q[1]} ${m} ${p[1]} ${p[0]} ${p[1]}`; }).join('');
  root.innerHTML = `
  <div class="scr load on" role="status"><div><h1>Through the jet</h1><p>The helmet's picture comes from six infrared cameras in the aircraft's skin.</p><div class="bar" role="progressbar" aria-label="Loading" aria-valuemin="0" aria-valuemax="100"><i></i></div><div><span class="ll">Starting</span><span class="lp">0%</span></div></div></div>
  <div class="scr fly" data-s="fly">
    <div class="flight-frame" aria-hidden="true"><span class="frame-kicker">HMDS / FLIGHT CONTROL</span><span class="frame-right">F-35A <i></i></span><b class="frame-corner tl"></b><b class="frame-corner tr"></b><b class="frame-corner bl"></b><b class="frame-corner br"></b></div>
    <div class="flight-readout" aria-hidden="true"><span>LINK 16</span><b>01</b><span>SYS</span><b>ONLINE</b></div>
    <div class="obj sh" hidden><strong></strong><span class="d"></span><span class="n"><span class="pr"></span><span class="tm"></span></span></div>
    <div class="tools"><button class="chip" data-a="help" aria-label="Help and controls">Help <kbd>F1</kbd></button><button class="chip" data-a="pause" aria-label="Pause">Pause <kbd>Esc</kbd></button></div>
    <div class="chips"><button class="chip" data-a="view"><span>View</span><b class="vv"></b><kbd></kbd></button><button class="chip" data-a="das"><i></i><span>See-through</span><b class="dv"></b><kbd></kbd></button></div>
    <div class="touch" hidden><div class="pad" aria-hidden="true"><i></i></div>
      <div class="thr" role="slider" tabindex="0" aria-label="Throttle" aria-orientation="vertical" aria-valuemin="0" aria-valuemax="100"><span class="sh">Throttle</span><i></i></div><div class="stick" role="application" aria-label="Flight stick"><i></i></div>
      <button class="tb view" data-a="view">View</button><button class="tb das" data-a="das">DAS<b class="dv"></b></button><button class="tb flare" data-a="flare">Flares<b class="fl"></b></button><button class="tb fire" data-a="fire">Fire<b class="am"></b></button></div></div>
  <div class="toasts" role="status" aria-live="polite"></div>
  <main class="scr title" data-s="menu"><div class="col"><div class="menu-status" aria-hidden="true"><span class="status-mark"></span><span>F-35A</span><span class="status-rule"></span><span>MISSION COMPUTER</span><span class="status-live">LIVE</span></div><div><h1>Through the jet</h1><p class="say">Fly an F-35 and see what its pilot sees: look down, and the aircraft gives way to live infrared of the ground below.</p><div class="mission-spec" aria-hidden="true"><span><b>SORTIE</b>01</span><span><b>AREA</b>FJORD / NORTH</span><span><b>LINK</b>READY</span></div></div>
    <div class="set"><fieldset><legend>Time of day</legend><div class="sun"><svg viewBox="0 0 500 72" preserveAspectRatio="none" aria-hidden="true"><path d="M0 36H500" stroke="#c3c4bd" stroke-opacity=".5" stroke-dasharray="2 5" vector-effect="non-scaling-stroke"/><path d="${path}" fill="none" stroke="#c3c4bd" stroke-opacity=".75" vector-effect="non-scaling-stroke"/></svg>
      ${TODS.map(([h, l], i) => `<label style="left:${i * 20}%"><input type="radio" name="tod" value="${h}"><span><b style="top:${sunY(h).toFixed(1)}px"></b><em>${l}</em></span></label>`).join('')}</div></fieldset>
      <fieldset><legend>Start in</legend>${seg('sv', [['cockpit', 'Cockpit'], ['chase', 'Outside the jet']], 'Start in')}</fieldset></div>
    <div><div class="go"><button class="b p" data-a="mission">Fly the mission</button><button class="b" data-a="free">Free flight</button></div></div>
    <div class="links"><button data-a="settings">Settings</button><button data-a="controls">Controls</button><button data-a="about">About this view</button></div><div class="menu-footer" aria-hidden="true"><span>DAS / HMDS</span><span>INS 01</span><span class="footer-right">READY <i></i></span></div></div></main>
  <div class="scr mid" data-s="paused" role="dialog" aria-modal="true" aria-label="Paused"><div><span class="mid-kicker">FLIGHT CONTROL / HOLD</span><h2>Paused</h2><p class="pw"></p><div class="mid-meta" aria-hidden="true"><span>DATA LINK <b>STANDBY</b></span><span>JET STATUS <b>NOMINAL</b></span></div><div class="menu"><button data-a="resume">Resume</button><button data-a="restart">Restart</button><button data-a="settings">Settings</button><button data-a="controls">Controls</button><button data-a="about">About this view</button><button data-a="menu">Main menu</button></div></div></div>
  <div class="scr mid" data-s="crashed" role="dialog" aria-modal="true" aria-label="Aircraft lost"><div><span class="mid-kicker danger">AIRCRAFT STATUS / LOST</span><h2>Aircraft lost</h2><p class="cw"></p><div class="mid-meta" aria-hidden="true"><span>RECOVERY <b>AVAILABLE</b></span><span>LINK <b>REJOIN</b></span></div><div class="menu"><button data-a="restart">Fly again</button><button data-a="settings">Settings</button><button data-a="menu">Main menu</button></div></div></div>
  <div class="scr mid" data-s="complete" role="dialog" aria-modal="true" aria-label="Mission complete"><div><span class="mid-kicker">MISSION COMPUTER / DEBRIEF</span><h2>Mission complete</h2><p class="why" hidden></p><div class="res"><div class="gr"></div><dl></dl></div><div class="menu"><button data-a="restart">Fly it again</button><button data-a="free">Free flight</button><button data-a="menu">Main menu</button></div></div></div>
  <aside class="scr sheet" role="dialog" aria-modal="true" aria-labelledby="sht"><header><h2 id="sht"></h2><button class="x" data-a="close">Close</button></header><div class="body" tabindex="-1"></div></aside>`;
  const $ = s => root.querySelector(s), $$ = s => [...root.querySelectorAll(s)];
  const el = { load: $('.load'), bar: $('.bar'), bari: $('.bar i'), ll: $('.ll'), lp: $('.lp'), fly: $('.fly'), obj: $('.obj'), ot: $('.obj strong'), od: $('.obj .d'), op: $('.obj .pr'), om: $('.obj .tm'), toasts: $('.toasts'), sheet: $('.sheet'), body: $('.body'), touch: $('.touch'), vv: $('.vv'), dvs: $$('.dv'), dchip: $('.chips [data-a=das]'), vchip: $('.chips [data-a=view]'), dtb: $('.tb.das'), rev: $('.chip i'), fire: $('.tb.fire'), am: $('.am'), fl: $('.fl'), thr: $('.thr'), stick: $('.stick'), pad: $('.touch .pad') };

  const scr = { menu: $('.title'), paused: $('[data-s=paused]'), crashed: $('[data-s=crashed]'), complete: $('[data-s=complete]'), playing: el.fly };
  let ready = false, greeted = false, state = '', sheet = '', fromFlight = false, back = null, shown = null, delay = 0, idle = 0, unlocking = false;

  // --- screens
  const open = () => sheet || state !== 'playing';
  function show() {
    const want = !ready ? null : delay > 0 ? el.fly : scr[state];
    for (const k in scr) { const e = scr[k], on = e === want; e.classList.toggle('on', on && !(sheet && innerWidth < 900 && e !== el.fly)); e.inert = !on || !!sheet; }
    el.sheet.classList.toggle('on', !!sheet); el.sheet.inert = !sheet; canvas.tabIndex = open() ? -1 : 0;
    if (want === shown) return; shown = want;
    if (want && want !== el.fly) { unlock(); if (!sheet && greeted) (want.querySelector('.p') || want.querySelector('.menu button'))?.focus({ preventScroll: true }); }
    else if (want) { canvas.focus({ preventScroll: true }); poke(); }
  }
  function unlock() { if (document.pointerLockElement) { unlocking = true; document.exitPointerLock(); } }
  function openSheet(name) {
    fromFlight = state === 'playing' && !sheet; if (fromFlight) { act('pause', true); unlock(); } if (!sheet) back = document.activeElement;
    sheet = name; el.sheet.classList.toggle('wide', name === 'controls'); $('#sht').textContent = { settings: 'Settings', controls: 'Controls', about: 'About this view' }[name];
    if (name === 'controls') el.body.innerHTML = controlsHtml(); else if (name === 'about') { el.body.innerHTML = aboutHtml; $('.fld').innerHTML = fieldSvg(ctx.view === 'chase' ? ctx.chaseFov || ctx.head.fov : ctx.head.fov, innerWidth / innerHeight); } else settings();
    el.body.scrollTop = 0; show(); $('.x').focus({ preventScroll: true });
  }
  function closeSheet() { sheet = ''; save(); if (fromFlight) act('pause', false); fromFlight = false; sync(); show(); if (open() && back?.isConnected) back.focus({ preventScroll: true }); else if (!open()) canvas.focus({ preventScroll: true }); }
  function sync() {
    const s = ctx.game.state; if (s === state) return; const was = state; state = s; delay = 0;
    if (s === 'menu' || s === 'crashed' || s === 'complete') el.toasts.textContent = '';
    if (s === 'crashed') { delay = 1.1; $('.cw').textContent = ctx.game.message?.text || 'Fly again puts you straight back in the air.'; }
    if (s === 'complete') { delay = .7; result(); }
    if (s === 'paused') $('.pw').textContent = ctx.game.mode === 'mission' ? ctx.game.objective?.title || 'Mission' : 'Free flight';
    if (s === 'playing' && was !== 'paused') { el.toasts.textContent = ''; lastMsg = ctx.game.message; }
    show();
  }
  function result() {
    const r = ctx.game.result || {}, ok = r.success !== false, h = ok ? 'Mission complete' : 'Mission failed'; $('[data-s=complete] h2').textContent = h; $('[data-s=complete]').setAttribute('aria-label', h);
    $('.why').textContent = ok ? '' : r.reason || ''; $('.why').hidden = ok || !r.reason; $('.gr').textContent = r.grade ?? ''; $('.gr').hidden = r.grade == null;
    $('.res dl').innerHTML = [['Score', r.score ?? ctx.game.score], ['Time', mmss(r.time ?? ctx.game.time)], ['Targets down', r.kills ?? 0]].map(([a, b]) => `<dt>${a}</dt><dd>${esc(b)}</dd>`).join('');
  }
  // --- controls panel
  const find = (n, re) => ctx.controls.find(c => c.action === n) || ctx.controls.find(c => re.test(c.label || ''));
  function controlsHtml() {
    const c = ctx.controls; if (!c.length) return '<p style="padding:20px 0">The control list is not available yet.</p>';
    const dev = ctx.input.device, cols = [['Keyboard and mouse', a => (a.keys || []).map(k => `<kbd>${esc(key(k))}</kbd>`).join('')], ['Gamepad', a => esc(a.pad)], ['Touch', a => esc(a.touch)]];
    if (dev === 'pad') cols.unshift(cols.splice(1, 1)[0]); if (dev === 'touch') cols.unshift(cols.pop());
    return `<table><thead><tr><th scope="col">Action</th>${cols.map((x, i) => `<th scope="col"${i ? ' class="t2"' : ''}>${x[0]}</th>`).join('')}<th scope="col">Works in</th></tr></thead><tbody>${c.map(a => `<tr><td>${esc(a.label || a.action)}</td>${cols.map((x, i) => `<td${i ? ' class="t2"' : ''}>${x[1](a) || '<span aria-label="none">-</span>'}</td>`).join('')}<td>${{ cockpit: 'Cockpit', chase: 'Outside' }[a.views] || 'Both'}</td></tr>`).join('')}</tbody></table>`;
  }
  // --- settings panel
  const pct = v => Math.round(v * 100) + '%', hm = h => mmss(Math.min(h, 23.99) * 60).padStart(5, '0');
  const ranges = { sens: [.2, 3, .05, () => S.sensitivity, v => S.sensitivity = v, v => v.toFixed(2)], motion: [0, 1, .05, () => S.motion, v => S.motion = v, pct], vol: [0, 1, .02, () => S.volume, v => S.volume = v, pct], str: [0, 1, .05, () => ctx.hmd.strength, v => ctx.hmd.strength = v, pct], tod: [0, 24, .1, () => ctx.env.tod, v => { prefs.tod = v; act('setTod', v); }, hm] };
  const segs = { q: [() => ctx.quality, v => ctx.setQuality?.(v)], field: [() => ctx.hmd.field, v => v !== ctx.hmd.field && act('toggleField')], pol: [() => ctx.hmd.polarity, v => v !== ctx.hmd.polarity && act('togglePolarity')], mouse: [() => S.mouseMode, v => S.mouseMode = v] };
  const sws = { gcas: 'autoGcas', inv: 'invertY', mute: 'muted', voice: 'voice' };
  function settings() {
    const rng = (id, l, n) => { const r = ranges[id], v = r[3](); return `<div class="row"><div><label for="s-${id}">${l}</label>${n ? `<small>${n}</small>` : ''}</div><div class="rng"><input type="range" id="s-${id}" data-r="${id}" min="${r[0]}" max="${r[1]}" step="${r[2]}" value="${v}" style="--v:${(v - r[0]) / (r[1] - r[0]) * 100}%" aria-valuetext="${r[5](v)}"><output for="s-${id}">${r[5](v)}</output></div></div>`; };
    const sg = (id, l, o, n) => `<div class="row"><div><span>${l}</span>${n ? `<small>${n}</small>` : ''}</div>${seg('s-' + id, o, l)}</div>`;
    const sw = (id, l, n) => `<div class="row sr"><div><span id="l-${id}">${l}</span>${n ? `<small>${n}</small>` : ''}</div><button class="sw" role="switch" data-w="${id}" aria-checked="${S[sws[id]]}" aria-labelledby="l-${id}"><span aria-hidden="true">${S[sws[id]] ? 'On' : 'Off'}</span><i></i></button></div>`;
    el.body.innerHTML = '<h3>Helmet</h3>' + sg('field', 'Display field', [['visor', 'Full visor'], ['real', 'True 40 x 30']], 'The real display is 40 by 30 degrees.') + rng('str', 'See-through strength', 'Brightness of the camera picture.') + sg('pol', 'Infrared', [['white', 'White hot'], ['black', 'Black hot']]) +
      '<h3>Handling</h3>' + sg('mouse', 'Mouse', [['look', 'Looks around'], ['fly', 'Steers']], 'In either mode the keyboard also flies.') + rng('sens', 'Look sensitivity') + sw('inv', 'Invert pitch') + sw('gcas', 'Ground avoidance', 'Pulls up for you before a crash.') +
      '<h3>Picture</h3>' + `<div class="row full"><span>Quality</span>${seg('s-q', [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']], 'Quality')}</div>` + rng('tod', 'Time of day') + rng('motion', 'Motion and shake', 'Set to 0% if movement bothers you.') +
      '<h3>Sound</h3>' + rng('vol', 'Volume') + sw('mute', 'Mute') + sw('voice', 'Spoken warnings', "Uses your browser's voice.");
    for (const id in segs) { const i = el.body.querySelector(`[name=s-${id}][value="${segs[id][0]()}"]`); if (i) i.checked = true; }
  }
  root.addEventListener('input', e => { const t = e.target, id = t.dataset.r; if (!id) return; const r = ranges[id], v = +t.value; r[4](v); t.style.setProperty('--v', (v - r[0]) / (r[1] - r[0]) * 100 + '%'); t.setAttribute('aria-valuetext', r[5](v)); t.nextElementSibling.textContent = r[5](v); if (id === 'vol') snd('tick'); });
  root.addEventListener('change', e => { const t = e.target; if (t.type !== 'radio') return; snd('tick'); if (t.name === 'tod') { prefs.tod = +t.value; act('setTod', prefs.tod); } else if (t.name === 'sv') { prefs.view = t.value; save(); } else { segs[t.name.slice(2)]?.[1](t.value); save(); } });
  // --- buttons
  function begin(mode) { act('start', mode); act('setView', prefs.view); if (prefs.tod != null) act('setTod', prefs.tod); }
  const A = {
    mission: () => begin('mission'), free: () => begin('free'), resume: () => act('pause', false), restart: () => act('restart'), pause: () => act('pause', true),
    menu: () => { if (ctx.actions.menu) act('menu'); else { ctx.paused = false; ctx.game.state = 'menu'; ctx.sys.director?.attract?.(); } },
    help: () => openSheet('controls'), settings: () => openSheet('settings'), controls: () => openSheet('controls'), about: () => openSheet('about'), close: closeSheet,
    view: () => act('toggleView'), das: () => act('cycleDas'), fire: () => act('fire'), flare: () => act('flare'),
  };
  root.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return; const w = b.dataset.w;
    if (w) { const k = sws[w]; S[k] = !S[k]; b.setAttribute('aria-checked', S[k]); b.firstChild.textContent = S[k] ? 'On' : 'Off'; save(); snd('tick'); return; }
    if (b.classList.contains('tb') && e.detail) return; // touch buttons already fired on pointerdown
    const a = b.dataset.a; if (!A[a]) return; if (a !== 'fire' && a !== 'flare') snd(a === 'close' || a === 'resume' ? 'back' : 'click'); A[a](); sync(); if (el.fly.contains(b) && !open()) canvas.focus({ preventScroll: true });
  });
  // --- keyboard. Capture phase: Esc and menu keys belong to the UI and never reach the flight controls.
  const focusables = () => [...((sheet ? el.sheet : shown)?.querySelectorAll('button,input,[tabindex="0"]') || [])].filter(e => e.offsetParent && (e.type !== 'radio' || e.checked || !e.closest('[role=radiogroup],fieldset').querySelector(':checked')));
  function move(d) { const f = focusables(); if (!f.length) return; const i = f.indexOf(document.activeElement); f[i < 0 ? Math.max(0, f.findIndex(x => x.classList.contains('p'))) : (i + d + f.length) % f.length].focus(); }
  addEventListener('keydown', e => {
    if (!ready) return; ctx.sys.audio?.start?.(); const k = e.code, t = document.activeElement;
    if (k === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); if (e.repeat) return; if (sheet) { snd('back'); closeSheet(); } else if (state === 'playing') { act('pause', true); snd('click'); } else if (state === 'paused') { act('pause', false); snd('back'); } sync(); return; }
    if (!open() || delay > 0) { if ((k === 'F1' || e.key === '?') && !e.repeat) { e.preventDefault(); e.stopImmediatePropagation(); openSheet('controls'); } else if ((k === 'Space' || k === 'Enter') && el.fly.contains(t)) e.stopImmediatePropagation(); else if (k === 'Tab') poke(); return; }
    e.stopImmediatePropagation(); if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (k === 'Tab') { e.preventDefault(); move(e.shiftKey ? -1 : 1); } else if (k === 'KeyP' && state === 'paused' && !sheet && !e.repeat) { act('pause', false); sync(); }
    else if ((k === 'ArrowDown' || k === 'ArrowUp') && t?.tagName !== 'INPUT') { if (sheet) { el.body.scrollBy({ top: k === 'ArrowDown' ? 70 : -70 }); } else move(k === 'ArrowDown' ? 1 : -1); e.preventDefault(); }
  }, true);
  for (const t of ['pointerdown', 'mousedown', 'touchstart', 'wheel']) root.addEventListener(t, e => e.stopPropagation(), { passive: true });
  addEventListener('pointerdown', e => { ctx.sys.audio?.start?.(); if (e.pointerType === 'touch' && !ctx.input.touch) enableTouch(); }, true);
  addEventListener('pointerup', () => ctx.sys.audio?.start?.(), true); // iOS counts the release as the gesture
  document.addEventListener('pointerlockchange', () => { if (document.pointerLockElement) return; if (!unlocking && state === 'playing' && !document.hidden) { act('pause', true); sync(); } unlocking = false; });
  document.addEventListener('visibilitychange', () => { if (document.hidden && state === 'playing') act('pause', true); });
  // --- chrome fades out in flight; moving the pointer to an edge brings it back
  function poke() { idle = 4.5; el.fly.classList.remove('idle'); }
  addEventListener('pointermove', e => { if (state === 'playing' && !document.pointerLockElement && (e.clientY < 90 || e.clientY > innerHeight - 90)) poke(); }, { passive: true });
  // --- toasts
  function toast(text, ms) { if (!text || !ready) return; for (const c of el.toasts.children) if (c.textContent === text) return; if (el.toasts.children.length > 1) el.toasts.firstChild.remove(); const d = document.createElement('div'); d.className = 'toast'; d.textContent = text; el.toasts.append(d); setTimeout(() => { d.classList.add('out'); setTimeout(() => d.remove(), 450); }, ms || 3200 + text.length * 45); }
  ctx.on('hint', h => toast(h?.text ?? h));
  // --- touch
  const T = { stickX: 0, stickY: 0, throttle: .6, lookX: 0, lookY: 0 }; let thrDrag = false, thrShown = -1;
  function enableTouch() { T.throttle = ctx.ac.throttleCmd; ctx.input.touch = T; ctx.input.device = 'touch'; el.touch.hidden = false; el.fly.classList.add('istouch'); }
  if (matchMedia('(hover: none) and (pointer: coarse)').matches) enableTouch();
  const xy = (n, x, y) => { n.style.setProperty('--x', x.toFixed(1) + 'px'); n.style.setProperty('--y', y.toFixed(1) + 'px'); };
  const curve = v => Math.sign(v) * Math.pow(Math.max(0, Math.abs(v) - .06) / .94, 1.35);
  function drag(node, start, moveFn, end) {
    let id = null; const done = e => { if (e.pointerId !== id) return; id = null; end?.(e); };
    node.addEventListener('pointerdown', e => { if (id !== null) return; id = e.pointerId; try { node.setPointerCapture(id); } catch {} start?.(e); moveFn(e); e.preventDefault(); });
    node.addEventListener('pointermove', e => { if (e.pointerId === id) moveFn(e); }); node.addEventListener('pointerup', done); node.addEventListener('pointercancel', done); node.addEventListener('lostpointercapture', done);
  }
  const knob = $('.stick i'); let sr = null, px = 0, py = 0, tap = 0; const ring = $('.touch .pad i');
  drag(el.stick, () => { sr = el.stick.getBoundingClientRect(); }, e => { const R = sr.width / 2 - 12; let x = (e.clientX - sr.left - sr.width / 2) / R, y = (e.clientY - sr.top - sr.height / 2) / R; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } xy(knob, x * R, y * R); T.stickX = curve(x); T.stickY = curve(y); }, () => { xy(knob, 0, 0); T.stickX = T.stickY = 0; });
  drag(el.thr, () => { sr = null; thrDrag = true; }, e => { const r = el.thr.getBoundingClientRect(); setThr(1 - (e.clientY - r.top) / r.height); }, () => { thrDrag = false; });
  drag(el.pad, e => { const r = el.pad.getBoundingClientRect(); px = e.clientX; py = e.clientY; ring.style.left = px - r.left + 'px'; ring.style.top = py - r.top + 'px'; el.pad.classList.add('on'); if (e.timeStamp - tap < 300) act('recenter'); tap = e.timeStamp; }, e => { let x = (e.clientX - px) / 60, y = (e.clientY - py) / 60; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } xy(ring, x * 32, y * 32); T.lookX = curve(x); T.lookY = -curve(y); }, () => { el.pad.classList.remove('on'); xy(ring, 0, 0); T.lookX = T.lookY = 0; });
  function setThr(v) { T.throttle = Math.min(1, Math.max(0, v)); drawThr(); }
  function drawThr() { const p = Math.round(T.throttle * 100); if (p === thrShown) return; thrShown = p; el.thr.style.setProperty('--t', p + '%'); el.thr.setAttribute('aria-valuenow', p); }
  el.thr.addEventListener('keydown', e => { const d = { ArrowUp: .05, ArrowRight: .05, ArrowDown: -.05, ArrowLeft: -.05 }[e.code]; if (d) { setThr(T.throttle + d); e.stopPropagation(); e.preventDefault(); } });
  for (const b of $$('.tb')) { b.addEventListener('pointerdown', e => { b.classList.add('dn'); const a = b.dataset.a; if (a === 'view' || a === 'das') snd('click'); A[a](); e.preventDefault(); }); for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, () => b.classList.remove('dn')); }
  // --- gamepad in menus: d-pad or stick moves, A selects, B goes back
  let padHeld = true; const down = (g, i) => g.buttons[i]?.pressed;
  function padNav() {
    let g = null; for (const p of navigator.getGamepads?.() || []) if (p?.connected && p.mapping === 'standard') { g = p; break; } if (!g) { padHeld = false; return; }
    const y = g.axes[1] || 0, x = g.axes[0] || 0, u = down(g, 12) || y < -.6, d = down(g, 13) || y > .6, l = down(g, 14) || x < -.6, r = down(g, 15) || x > .6, a = down(g, 0), b = down(g, 1), any = u || d || l || r || a || b;
    if (!any) { padHeld = false; return; } if (padHeld) return; padHeld = true; const t = document.activeElement;
    if (u || d) move(u ? -1 : 1);
    else if ((l || r) && t?.type === 'radio') { const o = [...root.querySelectorAll(`[name="${t.name}"]`)], n = o[(o.indexOf(t) + (r ? 1 : -1) + o.length) % o.length]; n.focus(); n.click(); }
    else if ((l || r) && t?.type === 'range') { t.value = +t.value + (r ? 1 : -1) * +t.step * 2; t.dispatchEvent(new Event('input', { bubbles: true })); }
    else if (a) t?.click?.(); else if (b) { if (sheet) closeSheet(); else if (state === 'paused') A.resume(); sync(); }
  }

  // --- per frame: compare, touch the DOM only on change
  let lv = '', ld = '', lr = -1, lot = null, lod = null, lop = null, lsec = -1, lastMsg = null, laim = -1, lfl = -1, ll = '', nc = -1, lout = false;
  const DN = { auto: 'Auto', full: 'Full', off: 'Off' };
  function chips() {
    const v = ctx.view, d = ctx.hmd.on ? ctx.hmd.das : 'off'; el.vv.textContent = v === 'chase' ? 'Outside' : 'Cockpit'; for (const n of el.dvs) n.textContent = DN[d] || d; el.dchip.hidden = el.dtb.hidden = v === 'chase';
    const pad = ctx.input.device === 'pad'; for (const [c, n, re, fb] of [[el.vchip, 'toggleView', /view/i, 'C'], [el.dchip, 'cycleDas', /das|see-through/i, '']]) { const a = find(n, re), k = c.lastElementChild; k.textContent = pad && a?.pad ? a.pad : a?.keys?.length ? key(a.keys[0]) : fb; k.hidden = !k.textContent; }
    el.vchip.setAttribute('aria-label', 'View: ' + el.vv.textContent + '. Switch view'); el.dchip.setAttribute('aria-label', 'See-through: ' + (DN[d] || d) + '. Change mode');
  }
  function update(dt) {
    if (!ready) return; sync();
    if (delay > 0 && (delay -= dt) <= 0) show();
    if (open()) { padNav(); if (sheet || delay <= 0) return; }
    padHeld = true;
    const h = ctx.hmd, g = ctx.game, d = h.on ? h.das : 'off';
    if (ctx.view !== lv || d !== ld || ctx.controls.length !== nc) { lv = ctx.view; ld = d; nc = ctx.controls.length; chips(); poke(); }
    if (Math.abs(h.reveal - lr) > .02) { lr = h.reveal; el.rev.style.setProperty('--r', lr.toFixed(2)); }
    if (idle > 0 && (idle -= dt) <= 0) el.fly.classList.add('idle');
    const o = g.objective, t = o?.title || '', de = o?.detail || '', pr = o && o.total > 0 ? o.progress : null;
    if (t !== lot || de !== lod) { lot = t; lod = de; el.obj.hidden = !t; el.ot.textContent = t; el.od.textContent = de; poke(); }
    if (pr !== lop) { lop = pr; el.op.textContent = pr == null ? '' : `${pr} of ${o.total}`; poke(); }
    const sec = g.mode === 'mission' ? g.time | 0 : -1; if (sec !== lsec) { lsec = sec; el.om.textContent = sec < 0 ? '' : mmss(sec); }
    if (g.message !== lastMsg) { lastMsg = g.message; if (lastMsg) toast(lastMsg.text ?? lastMsg); }
    if (ctx.input.touch) {
      if (!thrDrag && Math.abs(ctx.ac.throttleCmd - T.throttle) > .005) T.throttle = ctx.ac.throttleCmd; drawThr();
      const w = ctx.weapons, s = w.lock.state; if (w.aim9 !== laim) { laim = w.aim9; el.am.textContent = laim + ' left'; } if (w.flares !== lfl) { lfl = w.flares; el.fl.textContent = lfl; }
      if (s !== ll) { ll = s; el.fire.classList.toggle('seek', s === 'seek'); el.fire.classList.toggle('lock', s === 'lock'); }
    }
  }
  return {
    update,
    progress(p, label) { p = Math.min(1, Math.max(0, p)); const n = Math.round(p * 100); el.bari.style.transform = `scaleX(${p})`; el.bar.setAttribute('aria-valuenow', n); el.lp.textContent = n + '%'; if (label) el.ll.textContent = label; },
    ready() {
      ready = true; el.load.classList.remove('on'); el.load.inert = true; const h = ctx.env.tod; let b = 0; TODS.forEach((t, i) => { if (Math.abs(t[0] - h) < Math.abs(TODS[b][0] - h)) b = i; });
      root.querySelectorAll('[name=tod]')[b].checked = true; root.querySelector(`[name=sv][value=${prefs.view}]`).checked = true; sync(); show(); greeted = true;
    },
    toast, open: openSheet,
  };
}
