import { getSetRepVolume, isDurationSet, parseWeightInput } from './setMeasurements';
import { getWorkoutDateTimestamp } from './workout';
import { isWarmup } from './workoutGoals';

const DAY_MS = 86_400_000;
export const PROGRESS_WINDOW_DAYS = 28;

function localDay(timestamp) {
  const date = new Date(timestamp);
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / DAY_MS;
}

function workoutDay(workout) {
  const timestamp = getWorkoutDateTimestamp(workout);
  if (timestamp === null) return null;
  // A date-only record already represents a calendar day regardless of the device time zone.
  return /^\d{4}-\d{2}-\d{2}$/.test(workout.date?.trim?.()) ? timestamp / DAY_MS : localDay(timestamp);
}

function comparisonMode(set) {
  if (set.weightMode && set.weightMode !== 'normal') return set.weightMode;
  // Older paired sets stored the total kg and a "2x…" expression without a mode.
  const expression = parseWeightInput(set.weightInput);
  if (expression?.weightInput?.startsWith('2x') && expression.weight === set.weight) return 'paired';
  return set.weight ? 'normal' : 'none';
}

function collectBestSessions(best, exercises) {
  for (const exercise of exercises) {
    if (exercise.skipped || exercise.comparisonUncertain || !exercise.sets?.length) continue;
    const session = new Map();
    for (const set of exercise.sets) {
      if (set.invalid || set.comparisonUncertain || isWarmup(set)) continue;
      const duration = isDurationSet(set);
      const mode = comparisonMode(set);
      const metric = duration ? 'duration' : mode === 'none' ? 'reps' : 'volume';
      const value = duration ? set.durationSeconds : metric === 'reps' ? set.reps : getSetRepVolume(set);
      if (!Number.isFinite(value) || value <= 0) continue;
      const key = JSON.stringify([exercise.exerciseId, set.variantKey || exercise.variantKey || '',
        metric, mode, set.bodyweightFactor ?? null, duration ? (set.addedWeight ?? set.weight ?? 0) : null]);
      if (!session.has(key)) session.set(key, []);
      session.get(key).push(value);
    }
    for (const [key, values] of session) {
      values.sort((a, b) => b - a);
      const record = best.get(key) ?? { exerciseId: exercise.exerciseId, single: 0, pair: 0 };
      record.single = Math.max(record.single, values[0]);
      if (values.length >= 2) record.pair = Math.max(record.pair, values[0] + values[1]);
      best.set(key, record);
    }
  }
}

function median(values) {
  if (!values.length) return null;
  values.sort((a, b) => a - b);
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

export function getDashboardMetrics(workouts, now = new Date()) {
  const today = localDay(now);
  const recent = new Map();
  const previous = new Map();
  let daysSinceLastWorkout = null;

  for (const workout of workouts) {
    if (!workout.completedAt) continue;
    const day = workoutDay(workout);
    if (day === null || day > today) continue;
    const age = today - day;
    daysSinceLastWorkout = Math.min(daysSinceLastWorkout ?? age, age);
    if (age < PROGRESS_WINDOW_DAYS * 2) {
      collectBestSessions(age < PROGRESS_WINDOW_DAYS ? recent : previous, workout.exercises);
    }
  }

  const changesByExercise = new Map();
  for (const [key, current] of recent) {
    const baseline = previous.get(key);
    if (!baseline) continue;
    // Compare the same number of sets. A pair always comes from one workout.
    const size = current.pair && baseline.pair ? 'pair' : 'single';
    if (!changesByExercise.has(current.exerciseId)) changesByExercise.set(current.exerciseId, []);
    changesByExercise.get(current.exerciseId).push(current[size] / baseline[size] - 1);
  }

  const progress = median([...changesByExercise.values()].map(median));
  return { daysSinceLastWorkout, progress, comparedExercises: changesByExercise.size };
}
