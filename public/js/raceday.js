//
// Race-day estimates: fuelling, heat and hills. Pure functions, no DOM.
//
// All three are rules of thumb, not physiology. They are here to turn a vague
// worry ("it'll be hot") into a number worth planning around.
//

//
// Fuelling
//
// Gels are spaced so the runner takes in `carbsPerHour`, starting one interval
// in. Nothing is scheduled in the last 15 minutes — it would not be absorbed
// before the finish — and a race under an hour needs no fuel at all.
//
const NO_FUEL_UNDER = 60 * 60;
const LAST_GEL_BEFORE_FINISH = 15 * 60;

export function gelTimes(totalSeconds, { carbsPerHour = 60, gramsPerGel = 25 } = {}) {
  if (!positive(totalSeconds) || !positive(carbsPerHour) || !positive(gramsPerGel)) return [];
  if (totalSeconds < NO_FUEL_UNDER) return [];

  const interval = (gramsPerGel / carbsPerHour) * 3600;
  const times = [];
  for (let at = interval; at <= totalSeconds - LAST_GEL_BEFORE_FINISH; at += interval) {
    times.push(at);
  }
  return times;
}

//
// How many gels fall inside each split row, so the table can say "gel at
// mile 7". Each row covers (previous row's elapsed, this row's elapsed].
//
export function gelsPerSplit(rows, times) {
  let previous = 0;
  return rows.map((row) => {
    const count = times.filter((at) => at > previous && at <= row.cumulative).length;
    previous = row.cumulative;
    return count;
  });
}

//
// Heat
//
// About 2% slower for every 5°C above 15°C. Below that, no adjustment: cold
// costs something too, but far less and far less predictably.
//
const HEAT_THRESHOLD_C = 15;
const HEAT_COST_PER_C = 0.004;

export function heatFactor(tempC) {
  if (typeof tempC !== 'number' || !Number.isFinite(tempC)) return 1;
  return 1 + Math.max(0, tempC - HEAT_THRESHOLD_C) * HEAT_COST_PER_C;
}

export function fahrenheitToCelsius(f) {
  return ((f - 32) * 5) / 9;
}

//
// Hills
//
// On the gentle grades of a road course, each metre climbed costs about as
// much as 3.3 m of flat running, and each metre descended gives back about
// 1.8 m. Descents never give back all that the climbs took.
//
const CLIMB_COST = 3.3;
const DESCENT_REFUND = 1.8;

export const METERS_PER_FOOT = 0.3048;

export function hillSeconds(totalSeconds, distanceMeters, { gainMeters = 0, lossMeters = 0 } = {}) {
  if (!positive(totalSeconds) || !positive(distanceMeters)) return 0;
  const gain = nonNegative(gainMeters);
  const loss = nonNegative(lossMeters);
  const secondsPerMeter = totalSeconds / distanceMeters;
  return (gain * CLIMB_COST - loss * DESCENT_REFUND) * secondsPerMeter;
}

//
// The flat, cool time adjusted for the day. Hills first, then heat, because
// heat slows every second of the race, the climbing ones included.
//
// A steep net-downhill course could otherwise produce an absurd time, so the
// result never drops below 90% of the flat time.
//
export function adjustedTime(totalSeconds, distanceMeters, { tempC, gainMeters, lossMeters } = {}) {
  if (!positive(totalSeconds) || !positive(distanceMeters)) return null;
  const hilly = totalSeconds + hillSeconds(totalSeconds, distanceMeters, { gainMeters, lossMeters });
  return Math.max(hilly * heatFactor(tempC), totalSeconds * 0.9);
}

function positive(n) {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

function nonNegative(n) {
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : 0;
}
