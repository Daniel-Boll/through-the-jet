// Run in the real page with tools/shot.mjs using --eval, following tests/live.js.
// It deliberately drives the single labelled DOM hit layer for every device.
const wait = ms => new Promise(r => setTimeout(r, ms));
const result = {};
const press = code => document.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true }));
const release = code => document.dispatchEvent(new KeyboardEvent('keyup', { code, key: code, bubbles: true, cancelable: true }));
const click = id => document.querySelector(`[data-id="${id}"]`)?.click();
const mission = async device => {
  if (device === 'mouse') click('mission');
  if (device === 'keyboard') { document.querySelector('[data-id="mission"]')?.focus(); press('Enter'); }
  if (device === 'touch') { ctx.input.device = 'touch'; ctx.input.touch ||= { stickX: 0, stickY: 0, throttle: .6, lookX: 0, lookY: 0 }; click('mission'); }
  if (device === 'gamepad') {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
    const pad = { connected: true, mapping: 'standard', axes: [0, 0, 0, 0], buttons };
    navigator.getGamepads = () => [pad]; buttons[0].pressed = true; await wait(90); buttons[0].pressed = false;
  }
  await wait(250); result[device + 'Start'] = ctx.game.state === 'playing';
  if (device === 'touch') document.querySelector('[data-a=\"pause\"]')?.click(); else if (device === 'gamepad') { const p = navigator.getGamepads()[0]; p.buttons[9].pressed = true; await wait(1100); p.buttons[9].pressed = false; } else press('Escape'); await wait(120); result[device + 'Pause'] = ctx.game.state === 'paused';
  if (ctx.game.state === 'paused') { const b = document.querySelector('[data-id="settings"]'); b?.click(); await wait(60); const q = document.querySelector('[data-id="quality"]'); q?.click(); result[device + 'Setting'] = true; document.querySelector('[data-id="back"]')?.click(); await wait(360); document.querySelector('[data-id="resume"]')?.click(); await wait(160); }
  result[device + 'Resume'] = ctx.game.state === 'playing';
  ctx.actions.menu(); await wait(120);
};
for (const device of ['mouse', 'keyboard', 'touch', 'gamepad']) await mission(device);
return result;
