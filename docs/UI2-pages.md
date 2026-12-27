# UI 2: the four page jobs

Home is finished and accepted. It sets the look: open work/rv/m7/home2.png (golden hour and night) and work/rv/m7/small2.png (390x844, 844x390) first, and make your pages look like the same designer made them. Read docs/UI2.md (idea, quality bar, input, technical ground) and UI-API.md in your folder. Where docs/UI2.md conflicts with this file, this file wins. Home's own code is src/ui/page_home.js.

Each job works only in its own folder, a copy of the accepted base: A = work/u_a, B = work/u_b, C = work/u_c, D = work/u_d. No other folder, no root src/, docs/, tools/, no git commands that change anything, no packages, no subagents.

## For everyone
- The user has rejected web-style panels twice. Pages are drawn on the cockpit display (or the helmet), never as boxes over the picture. No cards, pills, gradients, shadows, decoration.
- Sizes as on Home: title 96 bold, names 48 bold, sentences 28 to 34, never under 28 display units in landscape. Portrait (width < 600 CSS px): portal 1 only, x 40 to 600, y 128 to 1024, text at least 24 units, targets at least 80 units high. On 844x390 one unit is 0.26 px: a 40 px target needs about 154 units, so make target areas larger than their drawing where there is room; targets may not overlap.
- Exactly one thing looks chosen or focused at a time per group. Focus must be visible on the glass for every control. Portal 4 stays live flight pages.
- Plain sentence-case words. No invented facts, numbers or controls: read them from ctx.
- Run is a third mode built elsewhere and merged later: `ctx.modes?.list()` contains 'run', `ctx.game.mode === 'run'`, `ctx.actions.start('run')`. Texts must not assume the mission. Test with stubbed values.
- `ui.js`, `ui.css`, `displays.js`, `main.js`, `director.js`, `input.js`, `symbology.js` are shared. Edit them only where your job says so, or by a few lines where nothing else works, and list each such edit exactly (file, old, new, why). The lead merges by hand. Never change how the world, jet, light or infrared view look.
- The layout checker is in `ctx.sys.displays.checkMenuLayout()`. Your page must give zero errors in every state, in landscape and portrait. Extend tests in a new file tests/ui-<job>.js; do not weaken existing tests. A green test is not proof of looks: the last job passed its tests with names lying on discs. OPEN every picture at full size and look for overlaps, cut text, faint text, empty areas, uneven spacing. If you can see a fault, it is not done.
- Before you report: tests/ui-input.js and tests/ui-layout.js (both run through `tools/shot.mjs --eval "$(cat ...)"`) and `node tests/ui-framing.js` still pass. Checks take about a minute each; run independent ones at the same time, at most two on the GPU.
- Deliver live pictures at 1440x900 (golden hour and night), 844x390 and 390x844 of every page and state, at most 12 in all, in your shots/ folder. Report item by item: done or not done, with path or output, then your list of shared-file edits, then plainly what still looks weak.

## A. Loading (src/ui/boot.js, src/ui/shell.html)
1. The page opens on the jet waking up: dark cockpit display and helmet lines drawing themselves on in the avionics language, with real progress. No spinner, no web progress bar, no fake percentages: tie each step to a real loading step already reported by main.js.
2. It hands over to the live Home picture with no visible page change: display outline in the loader sits where the real display then appears (use framing.js for the numbers), at all five sizes (1440x900, 2560x1080, 1024x768, 844x390, 390x844). Prove with a 10-frame sequence at 1440x900 and at 390x844.
3. Loading Run later in the same visit: while `ctx.game.loading = { p, label }` exists (p 0 to 1), show it on the cockpit display in the same language, and clear it when it becomes null.
4. No WebGL2 or a failed start: a plain, readable message in the same style, saying what happened and what to do, with a "Try again" button that works by keyboard.
5. Reduced motion: no drawing-on, only a short fade. No network requests. The tab icon works (no 404 for favicon).

## B. Settings, Controls, About (src/ui/page_settings.js, page_controls.js, page_about.js; you also own the toolkit's button, choice, slider, switch, listRow and paging in displays.js)
1. The toolkit's slider, switch and listRow still draw small stroke-font words. Bring them to Home's look: B612, readable sizes, clear on/off and value.
2. Settings: every setting in ctx.settings that can be changed today (see git show HEAD:src/ui/ui.js and ui-about.js in the root for the old list), same meaning, same saved format. Few groups, no scrolling; pages if needed. Dragging a slider with mouse and finger works along its whole length; arrow keys and pad change it in sensible steps. See-through strength, polarity and display field show their effect live in a real picture portal while they change. Volume ticks.
3. Controls: all of ctx.controls, for the device in use first, grouped by its group field. Aligned columns, action left, key right, readable at arm's length; groups as pages. Key names in small key frames.
4. About: what the see-through helmet is, short, true, taken from ui-about.js; with the jet drawing the display already uses and the six cameras marked on it in the right places, and the chosen camera's picture live. Choosing a camera with mouse, keys, pad or touch.
5. Back returns to where the player came from (Home, Pause or Debrief), with focus on the button they came through.

## C. Pause, debrief, crash (src/ui/page_pause.js, page_debrief.js, track.js, new crash code; you may add functions to the toolkit in displays.js, for example drawing a flown path over mapPicture)
1. Pause: Resume (first focus), Restart, Settings, Controls, About, Main menu. Heading and one line from `ctx.game.objective.title` or what the mode gives; a real map with the route, rings passed and left, and the jet's place; time and score.
2. track.js records the flown path cheaply (no allocation per frame, fixed size, thinned evenly on long flights) and clears on restart.
3. Debrief for complete and failed: the map with the path really flown over the route, rings hit and missed told apart by shape as well as colour, drones downed, the missile. Grade, score with how it adds up, time. Fly again, Free flight, Main menu. If `ctx.game.result` is `{ title, rows: [[label, value, mark?]] }` (Run), show that title and those rows with its own map and "Race again".
4. Aircraft lost: no cockpit. The outside camera stays on the wreck; two short lines in helmet strokes and "Fly again" that works at once by key, click, touch and pad. Readable over bright sea, dark land and snow.
5. Pausing from the outside view returns there on resume.
6. Prove with a really flown mission by the built-in test pilot (ctx.input.bot, see tests/ in the root) to complete, one failed and one crashed.

## D. Helmet words and touch (src/hmd/hud_text.js, src/ui/touch.js)
1. The helmet HUD itself is loved by the user and must stay exactly as it is: same symbols, places, sizes, colours. You only replace the web text boxes in flight (objective, progress, hints, messages, "Esc Pause, F1 Help") with words in the helmet's own glow and stroke language, both in the cockpit and outside.
2. Words never cover the flight path marker, targets, heading tape, speed or altitude, and never each other. At most 42 characters a line, 3 lines, at least 14 CSS px at 1440x900 and 13 on phones. If the stroke letters read badly in sentences, draw B612 in the same colour and glow.
3. With the helmet display off (H) and after a crash, important messages still appear.
4. "Esc Pause, F1 Help" shows quietly in the first seconds and after some idle seconds, only for mouse and pad players, and with the right names for the pad.
5. Touch controls appear only after a real touch, only in flight, redrawn in helmet strokes, same places, sizes and behaviour as today, safe areas respected.
6. Run: when `ctx.game.mode === 'run'` hide Fire, Flare, Lock, see-through, View and the throttle, and show one large hold button "Brake" for the right thumb that sets `ctx.input.touch.brake = true` while held. Test with a stubbed mode.
7. Prove at noon over sea, at night, and in chase view; before and after pictures of the same moment, showing the HUD symbols unchanged. No measurable frame cost (state ms before and after) and no allocation per frame.
