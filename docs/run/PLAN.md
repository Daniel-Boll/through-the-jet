# Run: where it stands and what comes next

Paused on 2026-12-28 at the owner's request. Nothing is half finished: the third round of scenery work was stopped before any code had changed.

## Where it is
- This branch (`preview`) is the present version, the same file as https://jet.daniel-boll.me/preview
- `main` and https://jet.daniel-boll.me are the game without Run and have not been changed.

## Decisions that stand
- Run should have the look and feel of the reference video. Its helmet display stays the game's own green one, not the video's.
- Nothing steers for the player. With no input the jet flies straight and level; no help through bends, over the ground, from walls or with the throttle.
- Barrel rolls, sharp corners and a cockpit view in Run. No boost. Own jets, names and gates.
- The realistic mission and free flight stay as they are.

## Done
- Flying, cameras and speed blur; the second review found speed, bank, turn rate and camera match the video.
- Mountains, forest, sky, tunnel, lake and ice canyon, each reworked at least once.
- After the second review: the canyon walls no longer carry a hands-off jet round the bends (21 of 21 test runs now crash, before 21 of 21 got through); letting go against rock wrecks the jet after 0.6 s, steering players get about 1.7 s; near misses of the tunnel and canyon mouth scrape; the off-course warning comes at once and the limit is 250 m or 1.5 s.

## Still to do, in this order
Details, causes and a check for each are in `review-2.md`; the split between three builders is in `next-round.md`.
1. Rock that can be flown through: climb cliff, needles, pinnacle, houses, some boulders.
2. Wider, funnel-shaped tunnel entrance: the course is 42 m to each side there, the hole 28 m. Still the most common crash of average players.
3. The canyon ice starts at a straight upright edge.
4. A sheet of snow hangs over the lake shore.
5. Rock walls show the same white marks in rows.
6. The rock over the tunnel looks pasted on.
7. Long snow ridges with brown sides near the finish.
8. Sky too dark over the lake and climb, and an upright band after the ramp.
9. More trees and houses at the finish.
10. Single rocks that still look like built shapes.

Then: merge, run all checks, publish the preview, a third review of the whole lap. Not checked so far: frame time after the last change, and nobody but the owner has played it; the "players" in the tests are scripts.
Putting Run on the main site is the owner's decision.

## Open questions for the owner
- Is Run too hard without the help? Simulated sharp players finish clean in about 47 s, average ones crash 1 to 3 times a lap, slow ones 1 to 4. An easy step: missed-gate penalty 2 s instead of 3 s (`src/run/race.js`).
- A licence for the repository (MIT was suggested).

## Checks
- Build: `node tools/build.mjs`. Tests: every `tests/run_*.mjs`. Known differences: two fjord cockpit pictures in `run_modes` (they compare with an older build), the mission text in `run_fjord`.
- `scripts/` holds the measuring scripts of the last round: `lap` (test lap, about 46.93 s, no events, no scraping), `walls` (hands off in the canyon), `rules` (crash and off-course rules), `drive` (simulated players), `ghost` and `wall` (drawn rock against solid rock), `look` (stills). Replace `ROOT` in them with the folder they run in.
