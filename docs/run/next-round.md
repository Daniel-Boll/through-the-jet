# Rework 10: what the second Opus review of the whole lap sent back
Rules, file owners, tools and the form of the report as in REWORK8.md (test lap now: node work/rv/m21/scr.mjs <abs index.html>, about 46.93 s, ev empty, scr 0). Read the review first: work/rv/m24/review.md, pictures in work/rv/m24/img. Finding numbers below are the review's; each has where, evidence, cause and "done when". Your folder holds the present game, start from it. Read "Good, do not touch" in the review.

Already done by the lead (findings 1, 2 in part, 4): the canyon walls no longer turn a hands-off jet; letting go against rock ends in a crash after 0.6 s; near misses of the tunnel or canyon mouth scrape; the off-course limit is 250 m, so ground out to 250 m beyond the edge is seen and flown over: it must be drawn, solid and free of holes there.

## Part A, work/run/w8 (heights.js, terrain.js, collide.js, landmark/solid data in course.js, tests/run_landmarks.mjs), in this order
- Finding 3: rock that can be flown through. The climb cliff first, then needles, pinnacle, station, houses, radome, boulders. Collision must match the drawn face within 3 m. In collide.js touch only the solids (the insert/capsule/landmark part and sdf); leave the edges, portal, tunnel and `open` code alone.
- Finding 7: rock walls, white dashes. This is what the eye meets most.
- Finding 8: hood over the tunnel. Part B makes the entrance a wider funnel at the same time (see there): the hood must fit an opening of 46 m radius at the face, s 6968.
- Finding 9: snow ridges near the finish.
- Finding 12: single rocks.
- Finding 5, your half: the terrain cliff in front of the ice at s 16000 to 16250 ends in a vertical line; let it end in a slanting, broken one.

## Part B, work/run/w9 (canyon.js, tunnel.js, lake.js; this round also the width of the tunnel in course.js)
- Finding 2, the rest: the approach is 42 m to each side at the tunnel face, the hole only 28 m, so jets on the course hit the wall around it. Make the entrance a flared concrete funnel, 46 m radius at s0 narrowing smoothly to the present 28 m over about 100 m, floor and road unchanged, drawn and solid alike (course samples halfW and ceil; axis height ceil - halfW). The collision in collide.js reads those samples, do not edit it. Inside after the funnel the tunnel stays as it is. Check with node work/rv/m25/d3.mjs <keys|stick> <mid|slow> after pointing work/rv/m24/lib.mjs's GAME copy at your build (copy both scripts to your shots/): crashes at s 6950 to 6970 on at most 1 lap in 6 for mid.
- Finding 5: the ice starting at a straight upright edge, both sides. Low first, top climbing over about 150 m, broken slanting line.
- Finding 6: the snow sheet hanging on the lake shore.
- The review's point 9 in the table: ice a little brighter, rock above it darker, as in the video. No bright veins.
- Point 10: lake cracks thinner and less even.

## Part C, work/run/w10 (sky.js, forest.js, tests/run_forest.mjs)
- Finding 10: sky too dark on the lake and climb, upright band at s 20236 to 20490. Keep renderOrder -1.
- Finding 11: trees and, with the chalets of course.js as they are, denser wood on both sides at the finish. Extra houses on the right: write the exact marks for course.js in your report, do not edit it.
