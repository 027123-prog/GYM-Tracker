import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDashboardMetrics } from '../src/utils/dashboardMetrics.js';

const now = new Date(2026, 10, 19, 10);
const exercise = (exerciseId, ...sets) => ({ exerciseId, sets });
const session = (date, ...exercises) => ({ date, exercises, completedAt: date });

test('counts local calendar days and ignores drafts and future workouts', () => {
  const workouts = [
    session('2026-11-16'),
    session('2026-11-20'),
    { date: '2026-11-19', completedAt: null },
    session('invalid'),
  ];
  assert.deepEqual(getDashboardMetrics(workouts, now), { daysSinceLastWorkout: 3, progress: null, comparedExercises: 0 });
  assert.equal(getDashboardMetrics([...workouts, session('2026-11-19')], now).daysSinceLastWorkout, 0);

  const sunday = new Date(2026, 2, 29, 8);
  const saturday = new Date(2026, 2, 28, 22).toISOString();
  assert.equal(getDashboardMetrics([session(saturday)], sunday).daysSinceLastWorkout, 1);
});

test('compares only like-for-like best sets in the two consecutive 28-day windows', () => {
  const workouts = [
    session('2026-10-22', exercise('squat', { weight: 100, reps: 5 }), exercise('plank', { measurementType: 'duration', durationSeconds: 40 }), exercise('chin-up', { weightMode: 'none', reps: 4 })),
    session('2026-10-23', exercise('squat', { weight: 100, reps: 3 })),
    session('2026-11-16', exercise('squat', { weight: 100, reps: 6 }), exercise('plank', { measurementType: 'duration', durationSeconds: 20 }), exercise('chin-up', { weightMode: 'none', reps: 8 }), exercise('new', { weight: 999, reps: 2 })),
    session('2026-09-24', exercise('squat', { weight: 500, reps: 5 })),
  ];
  const result = getDashboardMetrics(workouts, now);
  assert.equal(result.daysSinceLastWorkout, 3);
  assert.ok(Math.abs(result.progress - 0.2) < 1e-9);
});

test('shows no progress without comparable data from completed workouts', () => {
  const workouts = [
    session('2026-10-22', exercise('chin-up', { weight: 20, reps: 5 })),
    session('2026-11-18', exercise('chin-up', { weightMode: 'none', reps: 5 })),
    { ...session('2026-11-19', exercise('chin-up', { weight: 22, reps: 5 })), completedAt: null },
  ];
  assert.equal(getDashboardMetrics(workouts, now).progress, null);
  assert.deepEqual(getDashboardMetrics([], now), { daysSinceLastWorkout: null, progress: null, comparedExercises: 0 });
});

const weighted = (reps, extras = {}) => ({ weight: 65, reps, ...extras });
function progressFor(before, after) {
  return getDashboardMetrics([session('2026-10-20', before), session('2026-11-17', after)], now).progress;
}

test('one additional rep in either work set improves the two-set result', () => {
  const row = (...reps) => exercise('row', ...reps.map(value => weighted(value)));
  assert.equal(progressFor(row(7, 7), row(8, 7)), 15 / 14 - 1);
  assert.equal(progressFor(row(8, 7), row(8, 8)), 16 / 15 - 1);
  assert.equal(progressFor(row(8, 8, 8, 8), row(8, 8)), 0);
  assert.equal(progressFor(row(8, 8), row(8)), 0);
  const separate = [session('2026-10-20', row(12, 1)), session('2026-10-21', row(11)), session('2026-11-17', row(8, 8))];
  assert.equal(getDashboardMetrics(separate, now).progress, 16 / 13 - 1);
});

test('skips warm-ups and unusable records, retaining explicitly designated work', () => {
  const before = exercise('row', weighted(7), weighted(7));
  const after = exercise('row', weighted(8, { setType: 'work', comment: 'Warm-up war leicht' }), weighted(7),
    weighted(100, { setType: 'warmup' }), weighted(99, { comment: 'WU 1' }), weighted(98, { invalid: true }),
    weighted(97, { comparisonUncertain: true }));
  assert.equal(progressFor(before, after), 15 / 14 - 1);
  assert.equal(progressFor(before, { ...after, comparisonUncertain: true }), null);
});

test('compares matching variants, load modes and holding loads, recognizing legacy paired records', () => {
  const paired = exercise('row', weighted(8, { weightMode: 'paired' }));
  assert.equal(progressFor(paired, exercise('row', weighted(8, { weightInput: '2x32,5' }))), 0);
  assert.equal(progressFor(paired, exercise('row', weighted(8))), null);
  assert.equal(progressFor({ ...paired, variantKey: 'a' }, { ...paired, variantKey: 'b' }), null);
  assert.equal(progressFor({ ...paired, variantKey: 'a' },
    exercise('row', weighted(8, { weightMode: 'paired', variantKey: 'a' }))), 0);
  const hold = weight => exercise('hold', { weight, measurementType: 'duration', durationSeconds: 40 });
  assert.equal(progressFor(hold(10), hold(20)), null);
  const bw = bodyweightFactor => exercise('crunch', weighted(8, { weightMode: 'bodyweight', bodyweightFactor }));
  assert.equal(progressFor(bw(0.5), bw(1)), null);
});

test('several comparable variants of one exercise have one vote in the overall median', () => {
  const row = (variantKey, reps) => ({ ...exercise('row', weighted(reps)), variantKey });
  const press = reps => exercise('press', weighted(reps));
  const workouts = [session('2026-10-20', row('a', 5), row('b', 5), press(10)),
    session('2026-11-17', row('a', 10), row('b', 10), press(5))];
  assert.deepEqual(getDashboardMetrics(workouts, now), { daysSinceLastWorkout: 2, progress: 0.25, comparedExercises: 2 });
});
