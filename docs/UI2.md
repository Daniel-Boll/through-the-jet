# UI 2: the interface is the jet

User's words: "do a pass on the menu and UI, it needs to be WAYYYYYYY more integrated and in place with the project that's already pretty amazing".

What is wrong today (open shots/ui/ui.png, shots/ui/failed.png, shots/live/play.png): flat web boxes, side sheets and dark gradients laid OVER a AAA cockpit. The game has a 2560x1024 touch display, a kneeboard and a helmet visor, and the menus use none of them.

## The idea (decided, do not redesign it)
Nothing floats over the picture. Every piece of interface is on something that exists:
1. **The panoramic cockpit display (PCD) is the menu.** Main menu, settings, controls, about, pause and debrief are real pages on the real glass, in the 3D scene: lit, reflected, bloomed, exposed and seen in perspective like everything else, drawn in the same visual language as the avionics pages around them. You tap the glass.
2. **The helmet is the in-flight interface.** Objective, hints, messages, view/see-through state are drawn in helmet symbology (same strokes, glow and colour as symbology.js), not in DOM boxes.
3. **The kneeboard is the paper.** The mission card on the pilot's thigh is a real briefing of the real mission.
4. **Loading is the jet and helmet waking up**, and it hands over to the live picture without a visible page change.
5. **One continuous shot.** Menu to flight, flight to pause and back are camera moves of the pilot's head, not screen changes. "Fly the mission": the display goes back to its flight pages, the head comes up from the glass to the horizon, the helmet symbology draws itself on, control is handed over. Under 2 s, skippable by any input, and it must never delay or swallow the player's first control input.

## The menu scene
- The pilot sits in the cockpit on autopilot over the coast (the attract flight, now seen from the seat). The world moves outside the canopy, the time of day is live, sunlight and shadows sweep over the panel.
- Head pose is COMPUTED, not hard-coded: a framing function takes a rectangle on the PCD (whole panel, or one portal) and the viewport, and returns head position/angles/fov so the rectangle is fully visible with margins and safe areas, as large as useful, with world and glareshield still visible above it on landscape screens. Wide screens: whole panel. Phone portrait (390x844): lean in so ONE portal (about 640x880) fills the width and page through; world still visible at the top. Phone landscape: whole panel height or two portals. Small idle head sway, zero with reduced motion/settings.motion 0. The pointer gives a slight parallax, never enough to make a target run away.
- Title "Through the jet": helmet symbology projected on the sky above the glareshield, or on the glass. Choose what reads best at every time of day; it must be big and beautiful, it is the first thing anyone sees.
- The rest of the display keeps living: moving map, camera picture and jet status around the menu stay real. The menu takes portals over; it does not blank the jet.
- Do not have pilot hands, stick or knees cover a target. Displays other pages use must come back exactly as they were.

## Pages
- **Home**: Fly the mission (primary), Free flight, time of day (the five sun positions; the real sun moves as you choose), start in Cockpit / Outside the jet, Settings, Controls, About this view.
- **Settings**: all current ones, same meaning and same persistence key. Settings that change the picture are previewed live: see-through strength, polarity and display field show their effect on the real helmet picture while you change them (for example the head dips to look through the floor beside or above the page, or a portal shows it). Volume ticks.
- **Controls**: all of ctx.controls, for the current device first, grouped by its group field, readable without an endless scroll (pages or portals). A drawing of the stick and throttle with callouts is welcome if it is correct for the gamepad/keys we really have.
- **About this view**: the content of ui-about.js, shown with the real thing: the six cameras marked on the jet drawing used on the display pages.
- **Pause**: from the cockpit, the head lowers to the glass. From outside, a quick clean move or dissolve into the cockpit and back out on resume. Resume, Restart, Settings, Controls, About, Main menu, and the state of the mission (route, objective, time, score) on the map portal.
- **Debrief** (mission complete / failed): on the glass, with the moving map showing the path really flown, rings hit and missed, drones downed, the missile. Grade, score with how it is made up, time. Fly it again, Free flight, Main menu. If the jet is gone, it is the replacement jet's cockpit.
- **Aircraft lost**: no cockpit exists. The outside camera stays on the wreck; text in helmet strokes, "video link" style if tasteful, short. Fly again is instant.

## In flight
- Objective, progress, hints and messages in helmet symbology, placed where they do not cover the flight path, targets, or existing symbols, in both views. Sentences must be comfortably readable: the symbology font may get lower case or a second, properly drawn face in the same stroke language. Long hints wrap at 2 to 3 lines, max about 42 characters per line.
- When the helmet display is off (H) or crashed, important text must still reach the player.
- Help and Pause as buttons do not float on screen for mouse and pad players: show "Esc Pause, F1 Help" quietly in the symbology for the first seconds and after a few idle seconds. Touch players keep on-screen controls (they need them), redrawn in the helmet stroke language, with unchanged positions, sizes and behaviour.

## Quality bar
- Text on the glass is crisp and comfortable: at 1440x900 body text at least as large as 14 CSS px, labels at least 12, on phones at least 13; targets at least 40 px (44 on touch) AFTER projection. Check at q=low too: the menu must stay readable. If post effects (motion blur, grain, bloom, depth of field, exposure) hurt it, exempt the glass. At night the glass must not glare; at noon it must not wash out.
- The stroke font reads as engineering, which is right for labels. If sentences look poor in it, add a real text face to the display renderer (canvas/SDF atlas from B612, SIL Open Font License 1.1, subset and embedded; keep the licence note) so nothing is loaded from the network. Then remove the Google Fonts request.
- Hover, press, focus, selected and disabled states all exist, and look like an avionics touch display (its selected box, its reverse video), not like a website. Touching the glass gives a tiny press response and the existing 'tick'/'click'/'back' sounds.
- No generic UI: no rounded cards, no drop shadows, no pills, no gradients, no glassmorphism, no emoji, no all-caps eyebrow labels as decoration. Avionics caps for real avionics labels only; sentences are in sentence case, plain words, same copy as today unless it no longer fits what is on screen.
- 60 fps in the menu. No allocation per frame. The menu redraws the display only when something changed or a live portal is due.

## Accessibility and input: must not get worse
- Real DOM controls stay in the page as an invisible, correctly labelled layer placed over the projected targets (buttons, radios, sliders, switches), so mouse, touch, Tab, arrows, Enter, Esc and screen readers work and focus is drawn on the glass. The layer follows the projection while the head moves. Pointer hits go through this layer or a ray against the glass, but never both.
- Everything works by keyboard only, gamepad only (d-pad/stick, A, B) and touch only. Today a gamepad cannot operate the menu: add it.
- prefers-reduced-motion: no camera moves, cut or short fade. forced-colors and "WebGL picture failed" show a plain readable DOM version of the same layer.
- Keep all of ctx.actions, ctx.settings, localStorage format, F1/?/Esc/P behaviour and pointer-lock behaviour.
- `ctx.view` the player chose must survive menus and pausing.

## Technical ground
- Root src/ is the starting point. Read docs/CONTRACT.md working rules, src/cockpit/displays.js, src/hmd/vector.js, src/hmd/symbology.js, src/ui/*, src/sim/{director,camera,input}.js, src/main.js, src/post/post.js.
- FIVE OTHER AGENTS are changing these right now in their own copies: main.js and core/*, world/terrain*, clouds* (performance); post/* (light, air, final image); cockpit/* EXCEPT displays.js, world/f35_*, world/aircraft.js (surfaces). Our edits in those files must be as few and as small as possible and listed exactly (file, old, new, why) so they can be merged by hand. Put new code in new files under src/ui/. displays.js, symbology.js, vector.js, sim/* and ui/* are ours.
- Never edit root src/, docs/, tools/, tests/ or another agent's folder. No git commands that change anything. No packages.
- Capture: `node tools/shot.mjs --root work/<you> --out work/<you>/shots/x.png --live --wait 2500 --w 1440 --h 900 [--eval js] [--after js]` for the real page with the interface; see its header. It queues for the GPU with other agents, so use few, well chosen captures, and OPEN every PNG with Read and judge it hard, next to a photograph of a real F-35 display. For interaction tests with synthetic keys, mouse, pad and touch copy the pattern of tests/live.js. A test script finishes in about a minute; split independent ones and run them side by side (never more than two at once on the GPU).
- `ctx.input.touch` exists only after the first touch; `ctx.sys.audio` sounds go through the existing helper in ui.js.
- The page is one self-contained file; it is public at a domain, so no external requests, and add a tab icon as a data URI (today /favicon.ico is a 404).
