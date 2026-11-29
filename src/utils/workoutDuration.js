import { getSetTimestamp } from './date';

const MINUTE_MS = 60_000;
const MAX_ADJACENT_GAP = 45 * MINUTE_MS;
const WARMUP_MS = 5 * MINUTE_MS;
const LEGACY_SESSION_GAP = 6 * 60 * MINUTE_MS;

// Older versions timestamped training and corrections alike. Preserve long rests
// within a session, but don't join an evening workout to next morning's edits.
function originalLegacySession(times, startedAt) {
  times.sort((a, b) => a - b);
  const blocks = [];
  for (const time of times) {
    const previous = blocks.at(-1);
    if (!previous || time - previous.at(-1) >= LEGACY_SESSION_GAP) blocks.push([time]);
    else previous.push(time);
  }
  if (blocks.length <= 1) return times;
  const atStart = startedAt !== null && blocks.find(block =>
    startedAt >= block[0] - MAX_ADJACENT_GAP && startedAt <= block.at(-1) + MAX_ADJACENT_GAP);
  return atStart || blocks.find(block => block.length >= 2) || [];
}

export function getWorkoutDuration(workout) {
  const live = [];
  const legacy = [];
  const completedAt = getSetTimestamp(workout.correctingCompletedAt ?? workout.completedAt);
  for (const exercise of workout.exercises ?? []) {
    for (const set of exercise.sets ?? []) {
      const time = getSetTimestamp(set.savedAt);
      if (time === null || set.timeSource === 'correction') continue;
      if (set.timeSource === 'workout') live.push(time);
      else if (completedAt === null || time <= completedAt) legacy.push(time);
    }
  }
  const startedAt = getSetTimestamp(workout.draftStartedAt) ?? getSetTimestamp(workout.date);
  const times = live.concat(originalLegacySession(legacy, startedAt)).sort((a, b) => a - b);

  if (times.length < 2) return null;

  // Use the outermost sets with a nearby neighbor. An isolated entry before
  // or after the workout drops out, while pauses between blocks still count.
  const first = times.findIndex((time, index) => times[index + 1] - time <= MAX_ADJACENT_GAP);
  const last = times.findLastIndex((time, index) => time - times[index - 1] <= MAX_ADJACENT_GAP);
  const recorded = first === -1 ? times.at(-1) - times[0] : times[last] - times[first];
  return WARMUP_MS + recorded;
}

export function formatWorkoutDuration(workout) {
  const elapsed = getWorkoutDuration(workout);
  if (elapsed === null) return '–';
  const totalMinutes = Math.floor(elapsed / MINUTE_MS);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours} h ${minutes} min` : `${minutes} min`;
}
