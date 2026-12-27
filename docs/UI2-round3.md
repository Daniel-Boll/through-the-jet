# UI 2, round 3: two parallel work orders

State: work/u_base has menu pages on the cockpit display, an input layer (mouse, keys, touch, pad) and B612 on the glass. Those work, keep them. Two things were claimed and are not true; the pictures show it: work/rv/m2/a.png (1440x900), work/rv/m2/sheet.png (390x844 left, 844x390 top right, 2560x1080 bottom right), work/rv/m2/seq.png (menu to flight, 10 frames).
docs/UI2.md is the design and quality bar. Round 2's list (docs/UI2-round2.md) still applies where not met.
Rules for both: edit only your own folder and files. cp -R, never hard links. No git changes, no deploys, no new packages, no subagents. /bin/ls instead of ls; no timeout command on macOS. Tests about a minute, independent ones side by side, one GPU capture at a time. Open every capture at full size and judge it hard. A test that returns constants, or checks only that a value exists, counts as a false report: every number must come from the running picture.

## Order CAM (folder work/u_cam; files src/sim/camera.js, src/sim/director.js, the framing part of src/ui/ui.js, new src/ui/framing.js, new tests/ui-framing.js)

Faults
- frameRect() still guesses yaw, pitch and fov with constants, leaves the eye at 0,0,0, and returns made-up "projectedCorners" (the safe area itself). That is why no sky shows at 1440x900, the display touches the top edge at 844x390 and 2560x1080, and 390x844 shows the pilot's lap with unreadable text.
- The hand-over ends with the head looking down through the floor in infrared, at a brown empty sky, instead of at the horizon.

Build
1. framing.js, pure functions: input = the real display quad in cockpit coordinates (read from the mesh in the scene, checked against its matrix), a rectangle on it in display pixels, viewport, safe areas. Output = eye offset, yaw, pitch, fov. Method: aim, project the four corners with the same matrices the renderer uses, measure the box in CSS px, correct fov, lean and pitch, repeat until the box is right (converges in under 20 steps; compute only on change).
2. Targets. Landscape: whole display at least 72 % of viewport width or 58 % of height, its lower edge 4 to 8 % above the bottom of the viewport, and at least 22 % of the viewport height above the glareshield showing the outside, with the horizon in it. Portrait (width < 600): the page asks for one 640-unit-wide portal; it fills 92 to 96 % of the viewport width, in the lower two thirds, world above. The eye may lean forward and move sideways within the canopy; find the limits by looking, nothing may clip. If a target cannot be met by the geometry, get as near as possible and state the numbers.
3. Hand-over, 1.6 to 2.0 s, one ease: from the framing to eye 0,0,0, yaw 0, pitch 0, flight fov. The infrared see-through fades in only after the head is up. The jet is on course over the fjord in clear view. The player's first input takes control at once. The same path backwards for pause, from wherever the player was looking; resume returns to exactly that. Outside view: as docs/UI2.md. Reduced motion: short fade, no move.
4. Idle sway and pointer parallax at most 0.6 degrees, never while a target is pressed.
5. tests/ui-framing.js, for 1440x900, 2560x1080, 1024x768, 844x390, 390x844: project the mesh corners with the live camera, print the box in px, the percentage of width and height, the outside share, pass or fail against 2. Prove the numbers with pictures: draw the projected box over the capture and look at it. For the hand-over: yaw, pitch, fov at 10 times, monotonic, ending at the horizon, plus the 10 frames as one sheet.

## Order HOME (folder work/u_home; files src/cockpit/displays.js, src/ui/page_home.js, new src/ui/glass.js for the toolkit if you want to move it out of displays.js, tests/ui-layout.js)

Faults
- Text sits on top of lines and drawings ("Mission", "Free flight"). "About" runs through the frame of the right side. The rule line runs into it as well. The map frame hangs out of its panel. noOverlap only compared buttons with each other.
- The right side is a tiny circle and scattered letters in a big empty frame. The jet's real pages (big moving map, camera, jet status: see frame 5 of work/rv/m2/seq.png) are far better than the menu beside them. Use exactly those, at their real size.
- Buttons are small outline boxes in a large empty area. There is no focal point and no beauty. Selected choices are green text on grey-green: unreadable.
- Labels such as "MISSION COMPUTER / SORTIE 01 / FJORD NORTH", "LIVE FLIGHT PORTALS" are decoration. Remove them.

Build, display 2560 x 1024 units, status strip (y 0 to 128) unchanged
1. Right 40 % (x 1536 to 2560): two real flight portals exactly as in flight: moving map with the route and jet status or camera, running.
2. Left 60 % (x 0 to 1536) is the menu, margin 72, no outer frame, one thin vertical line at 1536 as between flight portals.
   - Title "Through the jet", B612 Bold, 96 units, baseline 236. Under it at 296, 34 units, light grey: "Fly an F-35 and see what its pilot sees."
   - Two buttons, y 344 to 684, equal widths, gap 24 (three when Run exists). Each is a picture filling the button: Mission = the real map of the fjord with the route and rings drawn on it; Free flight = the outside world as the jet's camera sees it now, or a relief drawing of the terrain; Run = a drawn snowy mountain course line. At the bottom a solid dark band, 96 high, with the name in Bold 44 and one line in Regular 26 ("Fly the route, down the drones, dodge the missile" / "Go anywhere, no goals"), never crossing the picture. Focus: a 5-unit white frame plus a filled band in the accent colour with dark text.
   - Time of day, y 716 to 880: a horizon line and the sun's arc over it across the whole width, five positions as sun or moon discs on the arc, names under the line at 28 units, the chosen one filled bright with a white name, others dim. Hit areas at least 180 wide and 130 high.
   - Bottom row, y 908 to 988: at the left "Start in" with a two-part switch Cockpit | Outside; at the right Settings, Controls, About as plain touch labels, 30 units, all inside x 72 to 1464.
   - Selected = bright fill with dark text. Contrast of every text at least 7:1, measured in the capture.
3. Portrait page: drawn into one portal of 640 x 896 units: title 60, sentence 28 on two lines, Mission and Free flight as wide picture buttons 150 high with a name band, time of day as five discs with the chosen name, start in, then the three labels. Smallest text 24. No live portals beside it.
4. Toolkit: every text is measured; text boxes, lines, frames and pictures are all registered as boxes with a layer; in test mode an intersection of a text with anything not its own background, or anything outside its region, logs an error. tests/ui-layout.js runs that for landscape and portrait, in every focus and selection state, with and without Run, and also FAILS on purpose with a planted overlap to prove that it works.
5. Do not tune the camera: the CAM order does that at the same time. For judging, use --eval to set the eye straight in front of the display, and also dump the display texture itself at 1:1 to a PNG and look at it: it must be a page one would be proud of as a flat picture.
6. Bring UI-API.md up to date with a complete example.

## Report
Each numbered item: done or not, with the capture path or real test output. What still looks weak.
