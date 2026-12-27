# Cockpit UI API

This contract is for the four parallel UI builders. The display is a 2560 by 1024 PCD texture. Menu pages are drawn into that texture and are viewed through the jet cockpit. `src/ui/ui.js` is the conductor. It owns page routing, focus, accessibility, hit testing, and the forced-colors fallback.

## Display takeover

`ctx.sys.displays.registerMenuPage(name, draw)` adds a page renderer. `name` is a stable route string and `draw` receives `(toolkit, state)`.

`ctx.sys.displays.setMenuPage(name)` selects a registered page and takes over the first three 640-pixel portals in landscape. The fourth portal remains the native flight renderer, with TSD as its main page and EFI/NAV below it while Home is open. In portrait, the page is restricted to portal one and the other three portals remain native flight renderers. `ctx.sys.displays.releaseMenu()` returns all six flight portals with their existing renderers and portal names.

`ctx.sys.displays.menuTargets()` returns the current input targets as objects with `id`, `x`, `y`, `w`, `h`, `label`, and `disabled`. Coordinates are PCD pixels with an origin at the upper-left corner. `ctx.sys.displays.setMenuFocus(id)` and `setMenuHover(id)` update the glass state. A redraw is scheduled only after a page, target, focus, hover, state, time-of-day, or live value changes.

`ctx.sys.displays.pcdTarget` is the live `WebGLRenderTarget` for readback tests. Its texture remains available as `ctx.sys.displays.pcd` for the cockpit material.

The menu canvas uses B612. Text is rendered from the embedded B612 regular and bold faces in `src/ui/fonts`. The license is in `src/ui/fonts/B612-OFL.txt`.

## Toolkit units and colors

All toolkit coordinates, widths, heights, and font sizes are PCD pixels. `y` increases downward. Toolkit colors are linear RGB arrays exposed as `toolkit.colors.active`, `text`, `muted`, `rule`, `selected`, and `warning`, `back`.

The toolkit object also exposes `W` as 2560 and `H` as 1024.

`clear(color)` fills the complete PCD.

`line(x, y, width, color, lineWidth)` draws a horizontal rule from `(x,y)` to `(x + width,y)`.

`circle(x, y, radius, color, lineWidth)` draws an outlined circle.

`label(text, x, baselineY, size, color, align)` draws one line with B612 regular. `align` is `0` for left alignment and any truthy value for right alignment. It returns the measured width in pixels.

`sentence(text, x, baselineY, maxWidth, size, color, leading)` wraps at word boundaries using the width of the B612 face that is really drawn (`textWidth(text, size, weight)`). It returns the baseline of the next line. `leading` is a multiplier of `size` and defaults to 1.35.

`rich(text, x, baselineY, size, color, weight, align)` queues one B612 canvas text run. `weight` is normally 400 or 700. `align` is `left`, `right`, or `center`.

`button(id, text, x, y, width, height, state)` draws and registers an interactive button. State can be empty, `hover`, `focus`, `selected`, or `disabled`. The target rectangle is exactly the supplied rectangle.

`choice(id, text, x, y, width, selected, state, height)` is a button with selected styling. Height defaults to 62 pixels.

`slider(id, text, x, y, width, value)` draws a labelled track and registers a 50-pixel target. `value` is clamped to 0 through 1. The conductor reports the normalized value to the page action as `detail.value`.

`switch(id, text, x, y, on)` draws a labelled two-state switch and registers a 310 by 48 target. The conductor reports the boolean state as `detail.on`.

`listRow(id, text, x, y, width, state)` draws a 48-pixel row. `state` can be empty or `selected`.

`picture(id, x, y, width, height, caption)` reserves a picture or map slot. It is drawn as a glass frame with a caption and is disabled by default until the page supplies its own action.

`paging(id, text, x, y, width, page, pages)` draws the page count and registers a 42-pixel target above the supplied baseline.

`target(id, x, y, width, height, label, disabled)` registers a custom target without drawing it. Use this for a custom map or dial hit area.

`fill(x, y, width, height, color, alpha)` and `frame(x, y, width, height, color, lineWidth)` register the shape as well as drawing it. `box(id, x, y, width, height, kind, background)` registers a named layout box for test mode.

`mapPicture(x, y, width, height, caption)` and `cameraPicture(x, y, width, height, caption)` draw the live flight rasters with their route, contacts, range ring, or camera symbology. `pictureButton(id, title, description, x, y, width, height, kind, state)` draws a complete picture-led target. `checkMenuLayout(extraBoxes)` returns registered bounds and target/text intersections. Tests can pass a planted box in `extraBoxes` and must see an error.

Home mission pictures use the generated director course and fit its route and rings over the real map raster. Free flight uses the live EOTS raster and refreshes with the menu live values at 10 Hz. Picture rasters are drawn in their own scissor regions so a menu raster cannot enter portal four.

`disc(x, y, radius, color)` draws a filled disc. The Home time rail computes each disc position from its arc function, including the crescent night marker. `rich` registers measured text bounds for layout diagnostics. It registers a `mark`; pictures register `picture`. Text on a disc or on a picture is an error, also inside a button. Layout checks report text-to-text intersections, text crossing a picture or shape edge, and measured text that exceeds its registered box.

Every registered target is checked in test mode for panel bounds and pairwise overlap. Keep target rectangles at least 8 pixels apart unless one target intentionally contains another.

## Complete page example

```js
export function create(ctx) {
  return {
    name: 'example',
    draw(t, state) {
      t.clear();
      t.rich('Through the jet', 72, 236, 96, t.colors.text, 700);
      t.sentence('Fly an F-35 and see what its pilot sees.', 72, 296, 1200, 34, t.colors.muted);
      t.pictureButton('mission', 'Mission', 'Fly the route, down the drones, dodge the missile', 72, 344, 684, 340, 'map', state.focus === 'mission' ? 'focus' : 'selected');
      t.pictureButton('free', 'Free flight', 'Go anywhere, no goals', 780, 344, 684, 340, 'camera', state.focus === 'free' ? 'focus' : '');
      t.line(72, 744, 1392, t.colors.rule, 2);
      for (const [i, label] of ['Morning', 'Noon', 'Golden hour', 'Dusk', 'Night'].entries()) {
        const x = 72 + i * 278; t.circle(x + 139, 710, 24, i === 2 ? t.colors.active : t.colors.muted, i === 2 ? 0 : 3); t.label(label, x + 139, 798, 24, i === 2 ? t.colors.text : t.colors.muted, 1); t.target(`tod${i}`, x, 690, 240, 130, label);
      }
      t.rich('Start in', 72, 936, 30, t.colors.muted); t.choice('viewCockpit', 'Cockpit', 222, 908, 190, true, state.focus === 'viewCockpit' ? 'focus' : '', 70); t.choice('viewChase', 'Outside', 422, 908, 190, false, state.focus === 'viewChase' ? 'focus' : '', 70);
      t.target('settings', 1000, 890, 150, 100, 'Settings'); t.target('controls', 1164, 890, 150, 100, 'Controls'); t.target('about', 1328, 890, 150, 100, 'About');
    },
    targets() { return ['accept', 'mode', 'brightness', 'hmd', 'advanced', 'next']; },
  };
}
```

Pages should use stable ids and call conductor actions through `ctx.actions`. They should not add DOM panels or call `renderer.render`.

## Page registration and state flow

The supported game states are `menu`, `playing`, `paused`, `crashed`, and `complete`. The conductor maps them to Home, Pause, Crash, and Debrief routes. `mission`, `free`, and the optional `run` action start a sortie. Settings, Controls, and About are menu routes. Flight portals resume unchanged after `releaseMenu()`.

The menu background runs the pilot seat on autopilot. Starting a mission sets the hand-over timer to two seconds and raises the head from the menu framing to the player view over ten or more frames. Pausing from chase first enters the cockpit and stores the outside view. Resuming restores that stored view.

## DOM input and accessibility

The DOM layer creates one labelled, transparent control per display target. It projects the PCD rectangle through the current display corners every animation frame. Pointer, touch, keyboard, and gamepad all activate these same controls. Glass focus and pressed states are drawn by the page toolkit. There is no second hit-test implementation.

When forced colors or `prefers-reduced-motion` is active, the same controls become visible and remain keyboard labelled. The DOM label comes from the target `label`. Disabled targets use `aria-disabled` and do not dispatch actions.

Slider input dispatches `{ id, value }` with a normalized number. Switch input dispatches `{ id, on }` with a boolean. Buttons and rows dispatch `{ id }`. Pages may subscribe through the conductor route action and should keep state in `ctx.settings` or the game model so a redraw reflects the new value.

## Seat camera

`ctx.sys.camera.frameRect(rect, viewport, safe)` accepts a display rectangle and viewport in CSS pixels. `rect` and `viewport` may use either `{x,y,w,h}` or `{w,h}` forms. `safe` may contain `left`, `right`, `top`, and `bottom` in CSS pixels. It returns `yaw`, `pitch`, `fov`, `eye`, `displayCorners`, and `projectedCorners`.

The returned pose is smoothed by the cockpit head spring. Reduced motion applies the pose immediately. The camera keeps the helmet inside the cockpit, includes idle sway and pointer parallax, and clamps the head to safe yaw and pitch ranges. Call `frame(yaw)` for the legacy attract-mode yaw API. Calling `frame({ ... })` forwards to `frameRect`.

## Ownership rules

Builder A owns `src/ui/page_home.js`, `boot.js`, and `shell.html`. Builder B owns settings, controls, and about pages. Builder C owns pause, debrief, crash, and `track.js`. Builder D owns `src/hmd/hud_text.js` and `src/ui/touch.js`. `src/ui/ui.js` remains the conductor. Shared display primitives belong in `src/cockpit/displays.js` and should be extended through the toolkit instead of duplicating hit tests.

## Framing and click areas (merged from u_cam)
- `src/sim/camera.js` frames the display by itself whenever the state is menu, paused or complete, and moves the head back on start and resume. Pages never move the head. Page area: whole display 2560x1024; below 600 px width portal 1 only (x 0-640, y 128-1024).
- `.glass-controls` is a 2560x1024 element laid over the glass in perspective (`ctx.sys.camera.glassMatrix()`), so a target at display pixels x, y, w, h is clicked exactly where it is drawn. On 844x390 one display unit is about 0.26 px: a 40 px touch target needs about 154 units.
- `ctx.sys.camera.atGlass` is true while looking at the display and on the way up; the infrared skin stays closed then.
- Escape: `src/sim/input.js` pauses and resumes; `ui.js` only handles going back from Settings, Controls and About.
- Check: `node tests/ui-framing.js` (32 s, live page).
