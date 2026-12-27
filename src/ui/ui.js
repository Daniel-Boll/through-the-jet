// Thin conductor for the display-owned UI. Pixels are drawn by displays.js.
// This layer contains only labelled controls, focus order, fallback text and
// the existing touch values consumed by sim/input.js.
import { create as home } from './page_home.js';
import { create as settings } from './page_settings.js';
import { create as controls } from './page_controls.js';
import { create as about } from './page_about.js';
import { create as pause } from './page_pause.js';
import { create as debrief } from './page_debrief.js';
import { create as touchLayer } from './touch.js';
import { create as flightWords } from '../hmd/hud_text.js';
import { create as track } from './track.js';
import { create as wake } from './boot.js';

const TODS = [8, 12, 17.4, 18.6, 23];

export function create(ctx) {
  const root = document.getElementById('ui'), canvas = document.getElementById('view');
  const reduce = matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  const S = ctx.settings, act = (name, ...args) => ctx.actions[name]?.(...args), snd = n => ctx.sys.audio?.play?.(n);
  const KEY = 'through-the-jet'; let saved = {}; try { saved = JSON.parse(localStorage.getItem(KEY)) || {}; } catch {}
  S.mouseMode = saved.mouseMode === 'fly' ? 'fly' : 'look'; S.muted ??= false; S.voice ??= false; S.autoGcas ??= true;
  for (const k of ['sensitivity', 'motion', 'volume']) if (Number.isFinite(saved[k])) S[k] = saved[k];
  for (const k of ['invertY', 'muted', 'voice', 'autoGcas']) if (typeof saved[k] === 'boolean') S[k] = saved[k];
  if (reduce) S.motion = 0; if (Number.isFinite(saved.strength)) ctx.hmd.strength = saved.strength;
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify({ sensitivity: S.sensitivity, motion: S.motion, volume: S.volume, invertY: S.invertY, autoGcas: S.autoGcas, muted: S.muted, voice: S.voice, mouseMode: S.mouseMode, view: saved.view || 'cockpit', strength: ctx.hmd.strength })); } catch {} };
  ctx.uiSave = save; ctx.uiSaved = saved;
  root.innerHTML = `<div class="glass-fallback" hidden><h1>Through the jet</h1><p>The cockpit display could not start. Check that WebGL2 is available, then try again.</p><button type="button" class="fallback-retry">Try again</button></div>
    <div class="glass-controls" aria-label="Cockpit display controls"></div>
    <div class="crash-controls" hidden><strong>Aircraft lost</strong><div class="crash-reason" aria-live="assertive"></div><button type="button">Fly again</button></div>
    <div class="touch-controls" hidden></div>
    <div class="ui-hint" aria-live="polite"></div>`;
  const controlsRoot = root.querySelector('.glass-controls'), fallback = root.querySelector('.glass-fallback'), hint = root.querySelector('.ui-hint'), touchRoot = root.querySelector('.touch-controls'), crashRoot = root.querySelector('.crash-controls'), crashReason = root.querySelector('.crash-reason'), crashButton = crashRoot.querySelector('button');
  const pages = [home(ctx), settings(ctx), controls(ctx), about(ctx), pause(ctx), debrief(ctx)];
  const pageMap = new Map(pages.map(p => [p.name, p]));
  let ready = false, booting = true, loadingRoute = false, wakeRegistered = false, current = '', returnPage = 'home', returnFocus = '', sliderDrag = null, focus = '', pageTargets = [], gamepadHeld = false, lastState = '', lastLayout = '', glassAt = '';
  const wakePage = wake(ctx), loadingPage = wakePage.page;
  const touch = touchLayer(ctx), path = track(ctx); ctx.sys.track = path; ctx.on?.('restart', () => path.clear()); touch.setAction?.(click); const words = flightWords(ctx);
  const display = () => ctx.sys.displays;
  const isMenuState = s => s === 'menu' || s === 'paused' || s === 'crashed' || s === 'complete';
  const pageForState = s => s === 'paused' ? 'pause' : s === 'crashed' || s === 'complete' ? 'debrief' : 'home';
  function openPage(name, focusId = '') { if (current !== name) pageMap.get(name)?.opened?.(); current = name; display()?.setMenuPage?.(name); pageTargets = pageMap.get(name)?.targets?.() || []; focus = focusId && pageTargets.includes(focusId) ? focusId : pageTargets[0] || ''; display()?.setMenuFocus?.(focus); layout(); }
  function registerWake() { if (wakeRegistered) return; const d = display(); if (!d?.registerMenuPage) return; d.registerMenuPage(loadingPage.name, loadingPage.draw); wakeRegistered = true; }
  function syncLoading() {
    const reported = ctx.game.loading;
    if (reported && typeof reported === 'object') {
      registerWake(); if (wakePage.setLoading(reported) || !loadingRoute) display()?.setMenuPage?.(loadingPage.name); loadingRoute = true; return true;
    }
    if (booting) return true;
    if (loadingRoute) {
      loadingRoute = false;
      if (ctx.game.state === 'playing') display()?.releaseMenu?.();
      else openPage(ctx.game.state === lastState && current ? current : pageForState(ctx.game.state));
    }
    return false;
  }
  function begin(mode) { path.clear(); if (ctx.modes?.has?.(mode)) { act('start', mode); return; } act('start', mode); act('setView', saved.view === 'chase' ? 'chase' : 'cockpit'); if (Number.isFinite(saved.tod)) act('setTod', saved.tod); }
  function changeSetting(id) {
    if (id === 'viewCockpit') { saved.view = 'cockpit'; act('setView', 'cockpit'); }
    else if (id === 'viewChase') { saved.view = 'chase'; act('setView', 'chase'); }
    else if (/^tod\d$/.test(id)) { saved.tod = TODS[+id.slice(3)]; act('setTod', saved.tod); }
    else if (id === 'strength') { ctx.hmd.strength = ctx.hmd.strength > .5 ? .35 : 1; }
    else if (id === 'sensitivity') { S.sensitivity = S.sensitivity > 1.1 ? .8 : 1.3; }
    else if (id === 'motion') { S.motion = S.motion > 0 ? 0 : 1; }
    else if (id === 'quality') { const q = ['low', 'medium', 'high', 'ultra']; act('setQuality', q[(q.indexOf(ctx.quality) + 1) % q.length]); }
    save(); display()?.setMenuFocus?.(id); layout();
  }
  function click(id, detail = {}) {
    if (!id) return;
    const page = pageMap.get(current), handled = page?.action?.(id, detail);
    if (handled) { pageTargets = page.targets?.() || pageTargets; focus = pageTargets.includes(id) ? id : pageTargets[0] || ''; display()?.setMenuPage?.(current); display()?.setMenuFocus?.(focus); return; } // sync() lays out the buttons once the display is drawn again
    if (id === 'mission') return begin('mission'); if (id === 'free') return begin('free'); if (id === 'run') return begin('run');
    if (id === 'resume') return act('pause', false); if (id === 'restart') return act('restart'); if (id === 'pause') return act('pause', true);
    if (id === 'race') return begin('run');
    if (id === 'menu') { act('menu'); openPage('home'); return; }
    if (id === 'back') return openPage(returnPage, returnFocus);
    if (['viewCockpit', 'viewChase', 'tod0', 'tod1', 'tod2', 'tod3', 'tod4', 'strength', 'sensitivity', 'motion', 'quality'].includes(id)) return changeSetting(id);
    if (id === 'settings' || id === 'controls' || id === 'about') { returnPage = ctx.game.state === 'paused' ? 'pause' : current === 'debrief' ? 'debrief' : 'home'; returnFocus = id; return openPage(id); }
    if (id === 'view') return act('toggleView'); if (id === 'das') return act('cycleDas'); if (id === 'flare') return act('flare'); if (id === 'fire') return act('fire'); if (id === 'recenter') return act('recenter');
  }

  function layout() {
    const targets = display()?.menuTargets?.() || []; if (!targets.length || !isMenuState(ctx.game.state)) { controlsRoot.hidden = true; return; }
    controlsRoot.hidden = false; const key = targets.map(t => `${t.id}:${t.x | 0},${t.y | 0},${t.w | 0},${t.h | 0},${t.label}`).join('|'); if (key === lastLayout) return; lastLayout = key; const had = controlsRoot.contains(document.activeElement); controlsRoot.textContent = '';
    for (const t of targets) { const b = document.createElement('button'); b.type = 'button'; b.dataset.id = t.id; b.disabled = !!t.disabled; b.setAttribute('aria-label', t.label || t.id); b.textContent = t.label || t.id; b.style.left = `${(t.x / 2560) * 100}%`; b.style.top = `${(t.y / 1024) * 100}%`; b.style.width = `${Math.max(3, (t.w / 2560) * 100)}%`; b.style.height = `${Math.max(4, (t.h / 1024) * 100)}%`; b.classList.toggle('focused', t.id === focus); controlsRoot.append(b); if (had && t.id === focus) b.focus({ preventScroll: true }); }
  }
  function sync() {
    if (syncLoading()) return;
    const state = ctx.game.state; if (state !== lastState) { const old = lastState; lastState = state; if (state === 'playing' || state === 'crashed') { display()?.releaseMenu?.(); controlsRoot.hidden = true; canvas.tabIndex = 0; } else { openPage(pageForState(state)); canvas.tabIndex = -1; } if (old === 'playing' && state === 'paused') snd('click'); }
    if (isMenuState(state)) { layout(); const m = ctx.sys.camera?.glassMatrix?.() || ''; if (m !== glassAt) controlsRoot.style.transform = glassAt = m; }
    if (fallback.hidden && window.__error) fallback.hidden = false;
    const lost = state === 'crashed', why = lost ? String(ctx.game.message?.text || '') : ''; if (crashRoot.hidden === lost) crashRoot.hidden = !lost; if (crashReason.textContent !== why) { crashReason.textContent = why; crashButton.textContent = ctx.game.jets > 0 ? 'Fly again' : 'Results'; }
  }
  const sliderIds = () => new Set(pageMap.get(current)?.sliderIds || []);
  const sliderDetail = (b, e) => { const r = b.getBoundingClientRect(), q = Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))); return { value: q }; };
  controlsRoot.addEventListener('pointerdown', e => { const b = e.target.closest('button'); if (!b || !sliderIds().has(b.dataset.id)) return; sliderDrag = b; display()?.setMenuDragging?.(true); try { b.setPointerCapture(e.pointerId); } catch {} e.preventDefault(); snd('tick'); click(b.dataset.id, sliderDetail(b, e)); }, true);
  controlsRoot.addEventListener('pointermove', e => { if (!sliderDrag || !sliderIds().has(sliderDrag.dataset.id)) return; e.preventDefault(); click(sliderDrag.dataset.id, sliderDetail(sliderDrag, e)); }, true);
  controlsRoot.addEventListener('pointerup', e => { if (!sliderDrag) return; try { sliderDrag.releasePointerCapture(e.pointerId); } catch {} sliderDrag = null; display()?.setMenuDragging?.(false); }, true);
  controlsRoot.addEventListener('pointercancel', e => { if (!sliderDrag) return; try { sliderDrag.releasePointerCapture(e.pointerId); } catch {} sliderDrag = null; display()?.setMenuDragging?.(false); }, true);
  controlsRoot.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; e.preventDefault(); if (sliderIds().has(b.dataset.id)) return; snd('click'); click(b.dataset.id); });
  controlsRoot.addEventListener('focusin', e => { focus = e.target.dataset.id || ''; display()?.setMenuFocus?.(focus); });
  root.querySelector('.fallback-retry')?.addEventListener('click', () => location.reload());
  crashRoot.addEventListener('click', () => act('restart'));
  addEventListener('keydown', e => {
    if (!ready) return; if (e.code === 'Escape') { if (isMenuState(ctx.game.state) && ['settings', 'controls', 'about'].includes(current)) { e.preventDefault(); e.stopPropagation(); click('back'); } return; } // pause and resume belong to input.js
    if (ctx.game.state === 'crashed' && (e.code === 'Enter' || e.code === 'Space')) { e.preventDefault(); act('restart'); return; }
    if (!isMenuState(ctx.game.state)) return;
    if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      const page = pageMap.get(current), ids = page?.sliderIds || [], b = controlsRoot.querySelector(`[data-id="${CSS.escape(focus)}"]`);
      if (b && ids.includes(focus)) { e.preventDefault(); click(focus, { delta: e.code === 'ArrowRight' ? 1 : -1 }); return; }
    }
    const way = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.code]; if (way) { e.preventDefault(); move(...way); return; }
    if (e.code === 'Enter' || e.code === 'Space') { const b = controlsRoot.querySelector(`[data-id="${CSS.escape(focus)}"]`); if (b) { e.preventDefault(); b.click(); } }
  }, true);
  // Focus goes to the nearest button in that direction, as the page is drawn; at the edge it stays.
  function move(dx, dy) {
    const all = (display()?.menuTargets?.() || []).filter(t => !t.disabled), from = all.find(t => t.id === focus); let best = null, least = Infinity;
    if (!from) best = all[0];
    else for (const t of all) {
      if (t === from) continue;
      const ahead = dx ? (dx > 0 ? t.x - from.x - from.w : from.x - t.x - t.w) : (dy > 0 ? t.y - from.y - from.h : from.y - t.y - t.h); if (ahead < -12) continue;
      const beside = dx ? Math.max(0, t.y - from.y - from.h, from.y - t.y - t.h) : Math.max(0, t.x - from.x - from.w, from.x - t.x - t.w), off = dx ? Math.abs(t.y + t.h / 2 - from.y - from.h / 2) : Math.abs(t.x + t.w / 2 - from.x - from.w / 2);
      const cost = Math.max(0, ahead) + beside * 3 + off * .2; if (cost < least) { least = cost; best = t; }
    }
    if (best) { focus = best.id; display()?.setMenuFocus?.(focus); layout(); mark(); }
  }
  const mark = () => { for (const b of controlsRoot.children) b.classList.toggle('focused', b.dataset.id === focus); };
  controlsRoot.addEventListener('pointerover', e => { if (e.pointerType === 'mouse' && !sliderDrag) display()?.setMenuFocus?.(focus, e.target.dataset?.id || ''); });
  controlsRoot.addEventListener('pointerout', e => { if (e.pointerType === 'mouse' && !sliderDrag) display()?.setMenuFocus?.(focus, ''); });
  function padNav() {
    let g = null; try { for (const p of navigator.getGamepads?.() || []) if (p?.connected) { g = p; break; } } catch {}
    if (!g || !isMenuState(ctx.game.state)) { gamepadHeld = false; return; }
    const up = g.buttons[12]?.pressed || (g.axes[1] || 0) < -.65, down = g.buttons[13]?.pressed || (g.axes[1] || 0) > .65, left = g.buttons[14]?.pressed || (g.axes[0] || 0) < -.65, right = g.buttons[15]?.pressed || (g.axes[0] || 0) > .65, a = g.buttons[0]?.pressed, b = g.buttons[1]?.pressed, any = up || down || left || right || a || b;
    if (!any) { gamepadHeld = false; return; } if (gamepadHeld) return; gamepadHeld = true;
    if (up || down) move(0, down ? 1 : -1);
    else if (left || right) { if (sliderIds().has(focus)) click(focus, { delta: right ? 1 : -1 }); else move(right ? 1 : -1, 0); }
    else if (b) { if (['settings', 'controls', 'about'].includes(current)) click('back'); else if (ctx.game.state === 'paused') act('pause', false); else if (current !== 'home') act('menu'); }
    else if (a) controlsRoot.querySelector(`[data-id="${CSS.escape(focus)}"]`)?.click();
  }
  return {
    update(dt) { if (!ready) { syncLoading(); return; } path.update(dt); sync(); padNav(); touch.sync(touchRoot); words.update(); },
    progress(p, label) { wakePage.progress(p, label); },
    ready() { ready = true; booting = false; wakePage.finish(); for (const p of pages) display()?.registerMenuPage?.(p.name, p.draw); openPage('home'); sync(); },
    open(name) { openPage(name); }, toast(text) { hint.textContent = text || ''; },
  };
}
