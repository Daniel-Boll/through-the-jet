# UI 2 foundation, round 2: work order

This is a list of work to do in work/u_base, not a set of questions. Do every item, then report item by item.
The concept is accepted: menu on the glass, seat view, world outside. The execution is rejected. docs/UI2.md still applies in full.

Evidence: work/rv/m/a.png (1440x900), work/rv/m/b.png (390x844), work/rv/m/sheet.png (noon, night, 844x390, 2560x1080), all captured from your build.

## A. Faults to fix

1. **Choices show one letter.** "Cockpit / Outside the jet" shows "C" and "O"; the five times of day show "M N G D N". Labels must be shown in full. A label that does not fit is an error the toolkit must catch: measure every string, and make the toolkit log an error in test mode when text leaves its box.
2. **Text overlaps.** The paragraph runs through the rule line and onto SORTIE and START IN. Line spacing is under one line height. Lay out by measured heights, top to bottom, never by fixed y values that ignore the text above. A test must check that no two text boxes on a page intersect and that nothing leaves the panel.
3. **The page is too small.** At 1440x900 the display fills 40 % of the width, and small labels are about 6 px high. Required: on landscape screens the display fills at least 72 % of the viewport width or 62 % of its height, whichever comes first, with sky still visible above the glareshield.
4. **frameRect() is not a framing function.** It never projects the display: it uses constants (22, 52, .24). Replace it:
   - take the four corners of the requested rectangle on the real display mesh, in body coordinates;
   - choose the seat pose: eye position (lean forward up to the limit where nothing clips and the head stays inside the canopy), look direction at the rectangle's centre, roll 0 relative to the panel;
   - solve the field of view, then the lean, so that the projected rectangle fits the safe area with a 4 % margin (a few iterations of project, measure, correct);
   - place it so that the display sits in the lower part and the horizon stays visible above on landscape screens.
   Test: at the five sizes, print the projected corner positions in CSS px and prove all lie inside the viewport and meet the size rule.
5. **390x844:** the right side is cut off ("SETTINGS", "ABOUT" are off screen) and the panel is tilted. Portrait needs its own layout of the Home page: one 640-wide portal, one column, body text at least 14 CSS px, targets at least 44 px, the world above it.
6. **844x390:** the see-through infrared covers the display, so the menu cannot be read at all. The infrared see-through must be off in every menu state and return when flight starts. You delivered this capture as a success. It is unusable.
7. **"Pause View DAS Flare Fire" floats over the scene** at the bottom right on desktop, in the system font. Touch controls appear only after a real touch, only in flight.
8. **No real text face.** All-caps stroke letters for sentences are hard to read. docs/UI2.md asks for B612. Embed it: B612 Regular and Bold (and B612 Mono for figures if useful) from the public polarsys/b612 repository, subset to the characters used, as an SDF or high-resolution atlas for the glass and a data URI for the DOM fallback. Sentences in sentence case. The stroke font stays for avionics labels.
9. **Mirrored menu text in the canopy** at the top left and right. While a menu page is up, fade the display's reflection in the canopy to a soft unreadable glow, or off.
10. **The live column is fake.** A cross in an empty box is not a tactical map. Use the real moving map, camera and jet-status drawings that the flight pages already have, as live portals next to the menu.
11. **The bright grey header bar** and the web-card frames look generic. Use the panel's own structure: status strip, portal borders and spacing as on the flight pages (open shots of them and match line weights, sizes and colours).
12. **Horizon.** The jet is banked about 25 degrees in the menu. Autopilot cruises level or in a gentle turn under 8 degrees, along the coast, sun side visible.
13. **Selected time of day** is not shown, and choosing one must move the real sun.
14. **The hand-over** was shown as two frames. Deliver a sequence of 10 frames over the 2 seconds: display returns to flight pages, head rises from glass to horizon in one smooth move, symbology draws itself on, controls respond from the first input.

## B. Home page composition (landscape, 2560x1024 panel)

- Left portals, about 1500 px wide, are the menu; the right portals stay live flight pages (moving map, camera).
- Title "Through the jet" in B612 Bold, cap height about 90 px, alone, with room around it.
- One sentence below, at most two lines: "Fly an F-35 and see what its pilot sees."
- Then two large touch buttons side by side, each about 340 px high, with a real picture or line drawing inside: "Mission" (route line with its rings, one line of text) and "Free flight". The first has initial focus. Leave the layout able to take a THIRD button of the same size: a race mode called "Run" is being built and will be added here. Add it now, hidden unless ctx.modes?.list() contains 'run'; it calls ctx.actions.start('run').
- Time of day: the sun's path as a curve over a horizon line with five labelled positions, the chosen one lit, across the full menu width.
- Start in: two-part selector, "Cockpit" and "Outside".
- Bottom row: Settings, Controls, About, as the touch labels at the edge of the panel.
- Few boxes. Use space, size and alignment. One accent colour for what is selected.

## C. How to work

- Compare every capture with docs/UI2.md "Quality bar" and with this list before you go on. If a fault is visible in your own picture, it is not done.
- Capture at 1440x900, 2560x1080, 1024x768, 844x390, 390x844, each at golden hour; 1440x900 also at noon, at night and at q=low. Look at each at full size.
- Copies are made with cp -R, never hard links. Edit only inside work/u_base.
- Update UI-API.md: at 19 lines it is far too thin for four builders. It needs every toolkit call with parameters and units, layout rules, state names, how a page registers its DOM controls, how sliders and switches report values, how framing is requested, and one complete example page.
- Report: items A1 to A14 and B one by one, done or not done, with the capture or test output that proves it. Say plainly what still looks weak.
