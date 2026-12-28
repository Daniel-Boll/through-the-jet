# Run: second review of the whole lap against the video

## Verdict

The flying now matches the video in speed, bank, turn rate and camera, and in open air nothing steers for the player. The canyon breaks that rule: its walls turn a hands-off jet round every bend, and 21 of 21 hands-off runs came out the far end. The other play faults are the tunnel mouth, which crashed most of my less skilled scripted players, rock that can be flown through, and a course reset that comes with little or no warning. The scenery is much closer than last time, but it is not yet "the same look and feel". What still gives it away is the straight edge where the canyon ice starts, the snow sheet hanging on the lake shore, repeated white dashes on smooth beige rock, and the patch over the tunnel mouth.

How to read this:
- `s` is the course position in metres, `f` the video frame number.
- Images are relative to `work/rv/m24/img/`, code to `work/combo/src/run/`.
- **Measured** means a number from the build. **Seen** means visible in the images. **Suspected** means not proven.
- In `cmp_a`–`cmp_d.jpg`, the left three columns are ours and the right three are the video at the same moment.
- The scripted players are programs with a reaction delay and aiming noise, not people. Use them to compare places on the lap, not to predict how often a person will crash.
- None of the changes asked for below has been tried.

## Findings, most important to a player first

### 1. The canyon walls fly the jet through the canyon
- **Where:** s 16300–19250.
- **Evidence (measured):** `node walls.mjs`, `node trace.mjs`.
  - 21 of 21 starts with no input at all reached s 19250 without a crash.
  - They touched a wall 1–6 times and scraped for 0.2–1.25 s in total.
  - Heading changes by 0.000° per frame between touches, so only the walls turn the jet. One touch of about 0.2 s turned it 18.9° (118.6° to 99.7°).
- **Video:** no comparison. This breaks the user's rule that no input means flying straight.
- **Cause:** `flight.js`, scrape block (about 494–519). Each touch turns the flight direction fully along the wall, plus 0.08 away from it. The jet then leaves the wall, so the 0.6 s sliding limit (`GRIND`, `:41`, applied `:473–476`) almost never builds up: the longest single contact in these runs was about 0.2 s.
- **Change:**
  - Keep pushing the jet out of the wall, but limit how far a touch may turn its heading, to about 6° per contact, and drop the 0.08 rebound.
  - A jet that is not steered then stays against the wall, and the 0.6 s limit ends it. Steering away must still free it at once.
- **Done when:** `walls.mjs` shows no hands-off run getting from s 16300 to 19250, the sharp scripted players still finish without a crash in the canyon, and a brush followed by steering away within 0.25 s is survived.

### 2. The tunnel mouth is the hardest point on the lap
- **Where:** s 6953–6964.
- **Evidence (measured):** `node drive2.mjs <keys|stick> <sharp|mid|slow>`, 3 laps each. The mid and slow players crashed here on 10 of 12 laps, the sharp ones on 1 of 6.
- **Video:** the jet enters with clear room on all sides (`cmp_a.jpg`).
- **Cause:** `collide.js:20` and `:162–170`. Any point more than 3 m outside the hole is stopped by a surface facing straight back, so it always counts as head-on and always crashes.
- **Change:**
  - Within about 8 m outside the hole, treat the collar as a glancing scrape that costs speed. Beyond that, keep the crash.
  - Start the funnel narrower earlier, so the approach shows where the hole is. No pull towards the middle.
- **Done when:** the mid players crash here on at most 1 lap in 6, and a jet aimed 15 m outside the hole still crashes.

### 3. Rock that can be flown through
- **Where and evidence (measured, `ghost.mjs`, `wall.mjs`; seen in `b07.jpg`):**
  - **Climb cliff, right, s 10950–12430.** The drawn face is a median 7 m from the solid one, and more than 6 m away in 80 of 156 samples. At 90–200 m up, the jet goes 10–33 m into the rock, for example at s 11310, 11470 and 11990–12070. From s 12310 nothing is solid at that height. In `b07.jpg` the camera is inside the rock, among black polygons.
  - **Needles** at s 1904 right, 3206 left and 3246 right, 30–45 m past the edge.
  - **Also not solid:** pinnacle and station s 12382, village houses s 22089–22093, radome s 13478, boulders at s 13025, 14324, 14645, 15298 and 21839.
- **Video:** no jet passes through rock.
- **Cause:** `collide.js:36–37` takes only landmarks marked `solid:true`. The marks at `course.js:532–533`, `:540–544` and `:558` do not have it. The cliff is stopped only by the height field, which cannot hold an overhang; the drawn face is built in `world/terrain.js:1819–2030`.
- **Change:** make the needles, pinnacle, houses and radome solid. For the cliff, test against the same face profile that is drawn. If that is too much, pull the upper bands back behind the solid face.
- **Done when:** `wall.mjs` shows no sample more than 3 m into the drawn face at 20–200 m up, and flying at each listed object ends in a hit.

### 4. Off course is reset too early, with little warning
- **Where:** all open sections; worst on the sweeper, s 14400.
- **Evidence (measured, `rules.mjs`):** after one 0.25 s turn and then hands off, the reset came after 1.17 s at s 14400, 1.78 s at s 20700 and 2.35 s at s 4700, counted from the start of the turn.
- **Video:** no comparison.
- **Cause:** at racing speed the 150 m limit is often reached before the 1.5 s one (`flight.js:40`, `:259–260`). The OFF COURSE message waits until the jet has been 15 m past the edge for 0.5 s (`race.js:194`). From the code, the reset can therefore come before the message or just after it. I did not time the message itself.
- **Change:** show the message as soon as the edge is crossed. Raise the 150 m limit to about 250 m and keep the 1.5 s. Check the ground out to 250 m first, because more of it will be seen.
- **Done when:** in `rules.mjs`, the message is on screen for at least 0.8 s before every reset.

### 5. The canyon ice starts at a straight upright edge
- **Where:** s 16050–16200, both sides, not only the right.
- **Evidence (seen):** `a08.jpg`, `a09.jpg`, `a10.jpg`; `cmp_c.jpg` row 3, tile 3.
- **Video:** dark rock and snow run into the ice at a slant, with ice low down first (f197, `cmp_d.jpg` row 1).
- **Cause:** the ice wall comes out from behind the terrain cliff (`pieces/canyon.js:603`), and that cliff ends in a vertical line in front of it. The blend at `:519–523` and `:559–560` happens mostly behind the cliff, where it cannot be seen.
- **Change:** move the blend to where the ice becomes visible. Start the ice low and let its top climb over about 150 m, with a broken, slanting line between rock and ice.
- **Done when:** in stills every 25 m from s 16000 to 16250, no upright straight rock-to-ice line is longer than about 10 m.

### 6. A snow sheet hangs on the lake shore
- **Where:** left s 8460–10056, right s 8484–9984, 26–146 m past the edge.
- **Evidence:** seen in `a07.jpg` and `b05.jpg` as large saw teeth and a pale curtain against the rock. Measured up to 107 m above the solid ground.
- **Video:** the ice meets a dark, irregular shore at lake level (f69–f85, `cmp_b.jpg` row 1).
- **Cause:** `pieces/lake.js:239–275`. The lake mesh reaches 175 m past the course with only 9 columns and is lifted to the ground height at its outer columns, so it cuts straight through the slopes between them.
- **Change:** keep the lake flat and let the terrain cut it off at the shore. Do not lift its edge.
- **Done when:** no lake vertex is more than 1 m above lake level, and `ghost.mjs` finds nothing from the lake more than 4 m above ground.

### 7. Rock walls are smooth beige with repeated white dashes
- **Where:** s 700, 2600, 13800–15900 and 20000; also the walls above the canyon.
- **Evidence (seen):** `a04.jpg`, `a05.jpg`, `a06.jpg`; `cmp_c.jpg`.
- **Video:** darker grey rock with sharp upright ribs, and snow lying in the gullies between them (f133–f187).
- **Cause (suspected):** `ledgeSnow`, `world/terrain.js:454`. It is driven mostly by one rock texture that repeats every 185 × 128 m, so the same patches come back in rows. The motion blur then stretches them into dashes.
- **Change:** place snow by the shape of the ground, in gullies and on real ledges, and use the texture only to roughen its edge. Darken the rock and make upright ribs stronger than sideways bands.
- **Done when:** at s 700, 2600, 14600 and 15400 no patch shape is seen twice in a row, and the snow follows gullies.

### 8. The tunnel hood looks pasted on
- **Where:** s 6500–6960.
- **Evidence (seen):** `a00.jpg`–`a03.jpg`, `b04.jpg`; `cmp_a.jpg` row 2, tile 3. It is a bright, scalloped white collar with a sharp outline, and a snow lip crosses the road.
- **Video:** the mouth sits in a mountainside of the same rock and snow.
- **Cause:** the hood is a separate mesh (`world/terrain.js:2085–2200`) with its own snow rule (`:785–797`), so its snow and shade do not match the hill it touches.
- **Change:** use the terrain's snow and rock rule on the hood, blend its outer 30–40 m into the hill, and lower the lip below the road.
- **Done when:** no hood outline can be traced at s 6500, 6750 and 6880, and no snow crosses the road.

### 9. Long snow ridges with bare brown sides near the finish
- **Where:** s 21950–22400.
- **Evidence (seen):** `a12.jpg`, `a13.jpg`, `a14.jpg`.
- **Video:** low, soft drifts among trees (f285–f299, `cmp_d.jpg` row 3).
- **Cause:** `world/heights.js:1800–1845`. Large solid boulders get a stretched drift up to 13.5 m high, steep enough at its sides for the terrain shader to draw rock.
- **Change:** cap these drifts at about 4 m, widen the sides so they stay below the slope where rock appears, and shorten them.
- **Done when:** no brown side is visible from s 21900 to 22450, in chase or cockpit view.

### 10. The sky is now too dark on the lake and climb, with an upright band after the ramp
- **Where:** s 8650–12220; band at s 20236–20490.
- **Evidence:** measured in small patches of the matching frames; the band is seen in `a11.jpg`.

| Patch (RGB) | Ours | Video |
|---|---|---|
| Lake, f69 | 69, 112, 166 | 115, 140, 170 |
| Climb, f93 | 63, 94, 135 | 111, 142, 184 |
| Climb, f100 | 60, 84, 117 | 95, 130, 181 |
| Climb, f107 | 60, 88, 123 | 74, 116, 174 |

- **Cause:** the last change went too far in `deepSky`, `world/sky.js`. The band comes from the blend between the two skies in the same file, which also changes close to the sun (about `:118–140`).
- **Change:** lighten `deepSky`, most of all near the horizon. Widen the change near the sun, or drop it. Leave the snow shade alone: on the climb it is close (59, 81, 114 against 64, 80, 102).
- **Done when:** these patches are within 20 per channel of the video, and no upright band shows from s 20200 to 20500.

### 11. The finish has too few trees and houses
- **Where:** s 21500–22700.
- **Evidence (seen):** `cmp_d.jpg` row 3; `b15.jpg`.
- **Video:** trees and houses fill both sides right up to the gate (f285–f299).
- **Cause:** suspected, too low a tree density on the plateau. I did not trace the line.
- **Change:** bring tree density near the course up to that of the climb, and add houses on the right as well as the left.
- **Done when:** a still at the f299 position shows trees across both sides, with no large empty white area next to the course.

### 12. Single rocks still look like built shapes
- **Where:** needles s 1904, 3206 and 3246; Tooth s 720; Monolith s 21680; Rock Pair.
- **Evidence (seen):** `b00.jpg`, `b01.jpg` (box shapes on a six-sided snow plate).
- **Video:** the Monolith is a leaning, broken block with uneven sides (f285).
- **Cause (suspected):** regular facets around one upright axis, and a separate base drift for each rock.
- **Change:** lean them, vary the width with height, break the crown, and shape the base drift to the ground.
- **Done when:** no rock is symmetrical about its axis in stills from two sides, and no six-sided base is visible.

## The 12 points of the first review

| # | Point | Now | Evidence |
|---|---|---|---|
| 1 | Mountains and walls | Partly. Skylines are jagged and the mud cells are gone; the surface is not right. | Finding 7 |
| 2 | White sun, grey sky | Partly. Shade is right; the sky is now too dark on the lake and climb. | Finding 10 |
| 3 | Motion blur | Fixed | `U9500.jpg`, `U14400.jpg`, `cmp_a`–`cmp_d.jpg` |
| 4 | Bank angle | Fixed, 78° in a full turn (measured) | `drive2.mjs` runs, `cmp_d.jpg` |
| 5 | Forest | Fixed, except at the finish | Finding 11 |
| 6 | Rocks | Partly | Finding 12 |
| 7 | Canyon mouth | Not fixed. The spikes are gone; the hard edge remains. | Finding 5 |
| 8 | Tunnel | Partly. Inside is fixed; the hood is not. | Finding 8 |
| 9 | Canyon walls | Partly. Blocks and ledges are good; the video's ice is brighter under darker rock. | `cmp_d.jpg` rows 1–2 |
| 10 | Lake ice | Mostly fixed. Cracks are still too wide and even. | `cmp_b.jpg` row 1 |
| 11 | Lake frame time | Not checked | |
| 12 | Far range at the finish | Mostly fixed, peaks are distinct | `cmp_d.jpg` row 3 |

## The four things you asked about

- **Tunnel hood patch:** a real fault, finding 8.
- **White dashes on the rock:** a real fault, finding 7.
- **Ice starting at a straight edge:** a real fault, and on both sides, finding 5.
- **Snow ridges near the finish:** a real fault, finding 9.

## How it plays

- **Hands off:** heading drift before first contact was 0.00° at all 10 places tested. Outside the canyon, each of these ended in a crash or reset within 1.45–5.9 s.
- **Control:** a 0.1 s tap turns the jet 0.6°, a 0.25 s tap 6.1°, and a full turn reaches about 49° per second. Leave these alone.
- **Small imbalance:** after a 1 s pull-up to 37.7°, 22.9° of climb is left 0.6 s after release. A quicker return to level would make height easier to hold. Low priority.
- **Lap results:**

| Player | Lap time incl. penalties | Missed gates per lap | Crashes per lap |
|---|---|---|---|
| Keys, sharp | 46.9 s | 0 | 0 |
| Keys, mid | 55.3–55.9 s | 0–1 | 1–3 |
| Keys, slow | 71.0–82.8 s | 3–6 | 3–5 |
| Stick, sharp | 47.0–49.0 s | 0 | 0–1 |
| Stick, mid | 50.9–54.4 s | 0 | 0–2 |
| Stick, slow | 70.4–73.3 s | 3–4 | 3–4 |

- **Fair for good players, hard on slow ones.** Fix the tunnel mouth first and run these again. If slow players still lose over 20 s, lower the missed-gate penalty from 3 s to 2 s (`race.js:18`).
- **Canyon crashes** gather at s 16064–16270 and 16649–16975. Finding 1 will make the canyon stricter, so repeat these runs after it.

## Good, do not touch

- Speed, lap time, turn rate, banking and barrel roll.
- Straight flight without input in open air.
- Chase camera and cockpit view.
- Inside of the tunnel.
- Gates, and the green helmet HUD.
- Forest in the valley, on the climb and on the sweeper.
- Snow shade on the climb.
- Skyline of the climb cliff.
- Canyon bends, ice blocks and bridges.
- Motion blur strength.

## Not checked

- Frame time, on the lake or anywhere else, and the existing test scripts (`scr.mjs`, `tests/run_*.mjs`).
- Popping: only two short bursts (six frames, 1/30 s apart) were looked at, near s 9500 and 14400. Nothing popped there.
- Above the canyon rim: six stills from s 16500 to 19100 (`S_r.jpg`). No holes, but the rim is smooth, with large round white patches.
- Realistic mission and free flight were not opened.
- No person flew the game for this review.
