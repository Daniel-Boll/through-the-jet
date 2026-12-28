// Touch flight controls. All controls are created once after the touch layer is
// mounted. Pointer capture keeps two fingers independent and pointer-down is
// the only action dispatch, so a synthetic click cannot fire a second shot.
export function create(ctx) {
  const touch = { stickX: 0, stickY: 0, throttle: ctx.ac.throttleCmd, lookX: 0, lookY: 0, brake: false, floor: false };
  let seen = false, root = null, action = null, built = false, lastRun = null;
  let stick = null, knob = null, throttle = null, look = null, lookRing = null, brake = null;
  let stickId = null, throttleId = null, lookId = null, lastTap = -Infinity;
  let stickRect = null, lookX0 = 0, lookY0 = 0;
  let lastAim = -1, lastFlares = -1, lastLock = '';
  const buttons = Object.create(null);
  const coarse = matchMedia?.('(hover: none) and (pointer: coarse)')?.matches;
  if (coarse) seen = true;

  const setXY = (el, x, y) => { el.style.setProperty('--x', `${x.toFixed(1)}px`); el.style.setProperty('--y', `${y.toFixed(1)}px`); };
  const curve = v => Math.sign(v) * Math.pow(Math.max(0, Math.abs(v) - .06) / .94, 1.35);
  const act = name => { if (name === 'pause') action?.('pause'); else action?.(name); };
  const releaseStick = () => { stickId = null; stickRect = null; touch.stickX = touch.stickY = 0; if (knob) setXY(knob, 0, 0); };
  const releaseThrottle = () => { throttleId = null; throttle?.classList.remove('dn'); };
  const releaseLook = () => { lookId = null; touch.lookX = touch.lookY = 0; look?.classList.remove('on'); if (lookRing) setXY(lookRing, 0, 0); };
  const releaseBrake = () => { touch.brake = false; brake?.classList.remove('dn'); };

  function makeButton(name, label) {
    const b = document.createElement('button'); b.type = 'button'; b.dataset.a = name; b.className = `touch-button ${name}`; b.textContent = label; root.append(b); buttons[name] = b;
    b.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); seen = true; b.classList.add('dn'); if (name === 'brake') touch.brake = true; else if (name === 'roll') { touch.roll = touch.stickX < -.05 ? -1 : 1; touch.rollT = 0; } else act(name); });
    const up = e => { e.preventDefault(); if (name === 'brake') releaseBrake(); else b.classList.remove('dn'); };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('pointerleave', up);
    return b;
  }

  function build() {
    if (built || !root) return; built = true; root.textContent = '';
    look = document.createElement('div'); look.className = 'touch-look'; look.setAttribute('aria-label', 'Look around'); lookRing = document.createElement('i'); look.append(lookRing); root.append(look);
    throttle = document.createElement('div'); throttle.className = 'touch-throttle'; throttle.tabIndex = 0; throttle.setAttribute('role', 'slider'); throttle.setAttribute('aria-label', 'Throttle'); const thTrack = document.createElement('i'); const thLabel = document.createElement('span'); thLabel.textContent = 'Throttle'; throttle.append(thTrack, thLabel); root.append(throttle);
    stick = document.createElement('div'); stick.className = 'touch-stick'; stick.setAttribute('role', 'application'); stick.setAttribute('aria-label', 'Flight stick'); knob = document.createElement('i'); stick.append(knob); root.append(stick);
    makeButton('pause', 'Pause'); makeButton('view', 'View'); makeButton('das', 'DAS'); makeButton('flare', 'Flares'); makeButton('fire', 'Fire'); brake = makeButton('brake', 'Brake'); makeButton('roll', 'Roll');
    const pointerStart = e => { seen = true; ctx.input.device = 'touch'; if (ctx.input.touch !== touch) ctx.input.touch = touch; };
    stick.addEventListener('pointerdown', e => { pointerStart(e); if (stickId !== null) return; stickId = e.pointerId; stickRect = stick.getBoundingClientRect(); try { stick.setPointerCapture(e.pointerId); } catch {} e.preventDefault(); });
    stick.addEventListener('pointermove', e => { if (e.pointerId !== stickId) return; const R = stickRect.width / 2 - 14; let x = (e.clientX - stickRect.left - stickRect.width / 2) / R, y = (e.clientY - stickRect.top - stickRect.height / 2) / R, l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; } setXY(knob, x * R, y * R); touch.stickX = curve(x); touch.stickY = curve(y); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) stick.addEventListener(type, e => { if (e.pointerId === stickId) releaseStick(); });
    throttle.addEventListener('pointerdown', e => { pointerStart(e); if (throttleId !== null) return; throttleId = e.pointerId; try { throttle.setPointerCapture(e.pointerId); } catch {} e.preventDefault(); setThrottle(e.clientY); });
    throttle.addEventListener('pointermove', e => { if (e.pointerId === throttleId) setThrottle(e.clientY); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) throttle.addEventListener(type, e => { if (e.pointerId === throttleId) releaseThrottle(); });
    throttle.addEventListener('keydown', e => { const d = { ArrowUp: .05, ArrowRight: .05, ArrowDown: -.05, ArrowLeft: -.05 }[e.code]; if (d) { e.preventDefault(); setThrottleValue(touch.throttle + d); } });
    look.addEventListener('pointerdown', e => { pointerStart(e); if (lookId !== null) return; const now = performance.now(); if (now - lastTap < 300) action?.('recenter'); lastTap = now; lookId = e.pointerId; { const r = look.getBoundingClientRect(); lookX0 = e.clientX; lookY0 = e.clientY; lookRing.style.left = `${lookX0 - r.left}px`; lookRing.style.top = `${lookY0 - r.top}px`; setXY(lookRing, 0, 0); } look.classList.add('on'); try { look.setPointerCapture(e.pointerId); } catch {} e.preventDefault(); });
    look.addEventListener('pointermove', e => { if (e.pointerId !== lookId) return; const x = (e.clientX - lookX0) / 60, y = (e.clientY - lookY0) / 60, l = Math.hypot(x, y), xx = l > 1 ? x / l : x, yy = l > 1 ? y / l : y; setXY(lookRing, xx * 32, yy * 32); touch.lookX = curve(xx); touch.lookY = -curve(yy); });
    for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) look.addEventListener(type, e => { if (e.pointerId === lookId) releaseLook(); });
  }
  function setThrottleValue(v) { touch.throttle = Math.max(0, Math.min(1, v)); if (throttle) { throttle.style.setProperty('--t', `${Math.round(touch.throttle * 100)}%`); throttle.setAttribute('aria-valuenow', `${Math.round(touch.throttle * 100)}`); } }
  function setThrottle(y) { if (!throttle) return; const r = throttle.getBoundingClientRect(); setThrottleValue(1 - (y - r.top) / r.height); }

  function sync(el) {
    if (el) root = el; if (!root) return; build();
    const playing = ctx.game.state === 'playing', run = ctx.game.mode === 'run';
    root.hidden = !((seen || ctx.input.device === 'touch') && playing); root.style.pointerEvents = root.hidden ? 'none' : 'auto';
    if (!root.dataset.clickBound) { root.dataset.clickBound = '1'; root.addEventListener('click', e => { if (e.detail !== 0) return; const b = e.target.closest('button'); if (!b || b.dataset.a === 'brake' || b.dataset.a === 'roll') return; act(b.dataset.a); }); }
    if (!playing) { releaseStick(); releaseThrottle(); releaseLook(); releaseBrake(); touch.roll = 0; }
    if (run !== lastRun) { lastRun = run; throttle.hidden = run; for (const n of ['das', 'flare', 'fire']) buttons[n].hidden = run; brake.hidden = buttons.roll.hidden = !run; }
    if (playing) {
      if (ctx.weapons.flares !== lastFlares) { lastFlares = ctx.weapons.flares; buttons.flare.innerHTML = `Flares<br>${lastFlares}`; }
      if (ctx.weapons.aim9 !== lastAim) { lastAim = ctx.weapons.aim9; buttons.fire.innerHTML = `Fire<br>${lastAim} left`; }
      const lock = ctx.weapons.lock.state; if (lock !== lastLock) { lastLock = lock; buttons.fire.classList.toggle('seek', lock === 'seek'); buttons.fire.classList.toggle('lock', lock === 'lock'); }
    }
    if (ctx.ac.throttleCmd !== touch.throttle && throttleId === null) setThrottleValue(ctx.ac.throttleCmd);
  }
  // A captured mouse freezes touch positions (touch-screen laptops): let it go, without pausing.
  const beginTouch = e => { if (e.pointerType && e.pointerType !== 'touch') return; seen = true; if (document.pointerLockElement) ctx.sys.input?.release?.(); ctx.input.device = 'touch'; ctx.input.touch = touch; };
  addEventListener('pointerdown', beginTouch, { passive: true, capture: true });
  const canvas = ctx.renderer?.domElement;
  canvas?.addEventListener('touchstart', beginTouch, { passive: true });
  return { touch, setAction(fn) { action = fn; }, sync, enable() { seen = true; ctx.input.touch = touch; ctx.input.device = 'touch'; }, disable() { releaseBrake(); if (ctx.input.touch === touch) ctx.input.touch = null; } };
}
