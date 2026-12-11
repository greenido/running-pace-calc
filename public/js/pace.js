//
// Pure pace math — no DOM in here, so it can be unit tested directly.
//
// @Author: Ido
// @date: April 2019
//

//
// Seconds are the single internal currency. Everything is rounded to whole
// seconds *before* being split into minutes/seconds, which is what keeps a
// 7.999 min/mi pace rendering as "8:00" instead of "7:60".
//

//
// "3:30:00" -> 12600, "4:59" -> 299, "45" -> 45. Returns null on junk.
//
export function parseClock(text) {
  if (typeof text !== 'string') return null;
  const parts = text.trim().split(':');
  if (parts.length === 0 || parts.length > 3) return null;

  let total = 0;
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    total = total * 60 + Number(part);
  }
  return total;
}

//
// 12600 -> "03:30:00"
//
export function formatClock(totalSeconds) {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '--:--:--';
  const total = Math.round(totalSeconds);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)}`;
}

//
// 481 -> "8:01". Minutes are not padded — runners write "8:01", not "08:01".
//
export function formatPace(secondsPerUnit) {
  if (!Number.isFinite(secondsPerUnit) || secondsPerUnit < 0) return '--:--';
  const total = Math.round(secondsPerUnit);
  return `${Math.floor(total / 60)}:${pad(total % 60)}`;
}

export function paceFromTime(totalSeconds, distance) {
  if (!isUsable(totalSeconds) || !isUsable(distance) || distance <= 0) return null;
  return totalSeconds / distance;
}

export function timeFromPace(secondsPerUnit, distance) {
  if (!isUsable(secondsPerUnit) || !isUsable(distance) || distance <= 0) return null;
  return secondsPerUnit * distance;
}

//
// Cumulative split times at each whole mile/km, plus the final partial leg
// (a marathon ends on 42.2, so the last row is the 0.2).
//
// `negativeSplit` is the fraction faster the second half is run — 0.02 means
// the back half is 2% quicker than the front. A negative value is a fade: -0.05
// means the back half is 5% slower. The finish time is held fixed either way,
// and zero gives even pace.
//
// The pace changes a little every mile rather than jumping at halfway, which
// is how a well-run negative split (or an honest fade) actually looks.
//
export function splits(secondsPerUnit, distance, { negativeSplit = 0 } = {}) {
  if (!isUsable(secondsPerUnit) || !isUsable(distance) || distance <= 0) return [];
  if (!Number.isFinite(negativeSplit) || Math.abs(negativeSplit) > MAX_SPLIT_BIAS) return [];

  const elapsedAt = splitSchedule(secondsPerUnit, distance, negativeSplit);

  // Each row's pace is the time since the previous mark over the distance
  // covered, so the short final row is not reported as a full unit's pace.
  const rows = [];
  let prevMark = 0;
  let prevElapsed = 0;
  const push = (mark, at, partial) => {
    const cumulative = elapsedAt(at);
    rows.push({ mark, cumulative, pace: (cumulative - prevElapsed) / (at - prevMark), partial });
    prevMark = at;
    prevElapsed = cumulative;
  };

  const whole = Math.floor(distance);
  for (let mark = 1; mark <= whole; mark++) push(mark, mark, false);

  // Guard against float noise: 42.2 - 42 is 0.19999999999999574.
  if (distance - whole > 0.001) push(round1(distance), distance, true);
  return rows;
}

// Past this the linear model would need a negative pace at one end.
const MAX_SPLIT_BIAS = 0.5;

//
// Pace runs in a straight line, p(x) = P + k(x - D/2), so it averages P and the
// finish time is unchanged. Requiring the back half's average to be
// (1 - negativeSplit) times the front half's gives
//   k = -4·P·negativeSplit / ((2 - negativeSplit)·D)
// and integrating p gives the elapsed time at any distance.
//
function splitSchedule(secondsPerUnit, distance, negativeSplit) {
  const slope = (-4 * secondsPerUnit * negativeSplit) / ((2 - negativeSplit) * distance);
  return (covered) => secondsPerUnit * covered + (slope / 2) * (covered * covered - distance * covered);
}

export const KM_PER_MILE = 1.609344;

//
// The preset whose distance is nearest, within `tolerance`. Links shared
// before the presets used exact distances carry d=26.2, and should still land
// on the marathon (now 26.2188) rather than a custom 26.2.
//
export function matchPreset(distance, presets, tolerance = 0.1) {
  if (!isUsable(distance)) return null;
  let best = null;
  for (const preset of presets) {
    const gap = Math.abs(preset - distance);
    if (gap <= tolerance && (best === null || gap < Math.abs(best - distance))) best = preset;
  }
  return best;
}

//
// Same speed, other unit: 8:00/mi -> 4:58/km. A pace is time per unit, so a
// longer unit means a bigger number.
//
export function convertPace(secondsPerUnit, from, to) {
  if (!isUsable(secondsPerUnit)) return null;
  if (from === to) return secondsPerUnit;
  if (from === 'mi' && to === 'km') return secondsPerUnit / KM_PER_MILE;
  if (from === 'km' && to === 'mi') return secondsPerUnit * KM_PER_MILE;
  return null;
}

//
// Splits a duration into the hour/minute/second sliders. Rounds to the whole
// second first, so 59.6s becomes 1:00 rather than 0:60. Anything past
// maxHours is pinned to the top of the range and flagged, so the page can say
// so instead of showing a number that is quietly wrong.
//
export function toSliderParts(totalSeconds, maxHours) {
  if (!isUsable(totalSeconds)) return null;
  const total = Math.round(totalSeconds);
  if (total > maxHours * 3600 + 59 * 60 + 59) {
    return { hours: maxHours, minutes: 59, seconds: 59, clamped: true };
  }
  return {
    hours: Math.floor(total / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
    clamped: false,
  };
}

function isUsable(n) {
  return typeof n === 'number' && Number.isFinite(n) && n >= 0;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function round1(n) {
  return Math.round(n * 10) / 10;
}
