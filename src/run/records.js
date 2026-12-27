// Records and medals (owner: WP7). Survives a reload; survives storage that is missing, full, blocked or holding rubbish.
// createRecords(key = 'through-the-jet.run') ->
//   best() -> { time, splits } | null     best lap, splits = seconds into that lap at gates 1..
//   submit(time, splits) -> true if it is a new best lap
//   bestRace(laps) -> seconds | null      submitRace(laps, time) -> true if new
//   medal(event) -> name | null           the best medal earned; event = 'lap' or a lap count        award(event, name)
//   use(courseId)                         records belong to one course: a different course starts clean
//   clear()
// Times are seconds. Stored as { v, course, time, splits, races: { [laps]: s }, medals: { [event]: name } }.

// Medals come from the average speed a lap needs, so they fit whatever course createCourse() returns.
// Best first; average m/s over the lap. The measured reference lap is 47.9 s with speeds of 339 to 634 m/s
// (analysis/feel.md); on the 22.9 km course that is 478 m/s, so Gold asks for about that lap and Ace for better.
export const MEDALS = [['Ace', 500], ['Gold', 475], ['Silver', 445], ['Bronze', 400]];
export const medalTime = (speed, length, laps = 1) => Math.ceil(length * laps / speed * 10) / 10;
export const medalRank = name => { const i = MEDALS.findIndex(m => m[0] === name); return i < 0 ? 0 : MEDALS.length - i; };
/** Medal earned by `time` over `laps` laps of a course `length` metres long: name | null. */
export function medalFor(time, length, laps = 1) { for (const [name, speed] of MEDALS) if (time <= medalTime(speed, length, laps)) return name; return null; }

const good = t => typeof t === 'number' && Number.isFinite(t) && t > 0;
const store = () => { try { return globalThis.localStorage || null; } catch { return null; } }; // blocked storage throws on access

// whatever was stored, what comes out is well formed
function clean(v) {
  const out = { v: 2, course: null, time: null, splits: [], races: {}, medals: {} };
  if (!v || typeof v !== 'object') return out;
  if (typeof v.course === 'string') out.course = v.course;
  if (good(v.time)) { out.time = v.time; if (Array.isArray(v.splits) && v.splits.every(good)) out.splits = v.splits.slice(); }
  if (v.races && typeof v.races === 'object') for (const k in v.races) if (good(v.races[k])) out.races[k] = v.races[k];
  if (v.medals && typeof v.medals === 'object') for (const k in v.medals) if (medalRank(v.medals[k])) out.medals[k] = v.medals[k];
  return out;
}

export function createRecords(key = 'through-the-jet.run') {
  let data = null, lap = null; // lap: the object best() hands out, kept so that reading it every frame costs nothing
  function read() {
    if (data) return data;
    let v = null; try { v = JSON.parse(store()?.getItem(key) ?? 'null'); } catch { /* unreadable: start clean */ }
    data = clean(v); remember(); return data;
  }
  const remember = () => { lap = data.time === null ? null : { time: data.time, splits: data.splits }; };
  const write = () => { try { store()?.setItem(key, JSON.stringify(data)); } catch { /* private window, quota: the session keeps it */ } };
  return {
    use(courseId) {
      const d = read();
      if (d.course !== null && d.course !== courseId) data = clean(null); // written over at the next record
      data.course = courseId; remember();
    },
    best() { read(); return lap; },
    submit(time, splits) {
      const d = read(); if (!good(time) || (d.time !== null && d.time <= time)) return false;
      d.time = time; d.splits = Array.isArray(splits) ? splits.filter(good) : []; remember(); write(); return true;
    },
    bestRace(laps) { return read().races[laps] ?? null; },
    submitRace(laps, time) {
      const d = read(); if (!good(time) || (d.races[laps] !== undefined && d.races[laps] <= time)) return false;
      d.races[laps] = time; write(); return true;
    },
    medal(event) { return read().medals[event] ?? null; },
    award(event, name) { const d = read(); if (medalRank(name) <= medalRank(d.medals[event])) return false; d.medals[event] = name; write(); return true; },
    clear() { data = clean(null); remember(); try { store()?.removeItem(key); } catch { /* private window */ } },
  };
}
