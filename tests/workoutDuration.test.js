import test from 'node:test';
import assert from 'node:assert/strict';
import { formatWorkoutDuration, getWorkoutDuration } from '../src/utils/workoutDuration.js';

const set = (dateTime) => ({ savedAt: dateTime });
const workout = (...exercises) => ({ exercises: exercises.map((times) => ({ sets: times.map(set) })) });

test('elapsed workout time uses the earliest and latest set across reordered exercises', () => {
  const entry = workout(
    ['2026-11-22T12:07:00+01:00', '2026-11-22'],
    ['2026-11-22T11:12:00+01:00', '2026-11-22T11:18:00+01:00', '2026-11-22T11:38:00+01:00'],
  );
  assert.equal(getWorkoutDuration(entry), 60 * 60_000);
  assert.equal(formatWorkoutDuration(entry), '1 h 0 min');
});

test('isolated timestamps at either end do not inflate the duration of the recorded block', () => {
  const entry = workout(
    ['2026-11-22T06:00:00Z', '2026-11-22T09:00:00Z', '2026-11-22T09:24:00Z'],
    ['2026-11-22T09:53:00Z', '2026-11-22T14:00:00Z', '2026-11-22T19:00:00Z'],
  );
  assert.equal(formatWorkoutDuration(entry), '58 min');
});

test('long rests between two documented blocks still count', () => {
  const entry = workout(
    ['2026-11-22T09:00:00Z', '2026-11-22T09:07:00Z'],
    ['2026-11-22T10:20:00Z', '2026-11-22T10:30:00Z'],
  );
  assert.equal(formatWorkoutDuration(entry), '1 h 35 min');
});

test('duration needs two timed sets and keeps the measured gap when no block is identifiable', () => {
  assert.equal(formatWorkoutDuration(workout(['invalid', '2026-11-22', '2026-11-22T09:00:00Z'])), '–');
  assert.equal(formatWorkoutDuration(workout(['2026-11-22T09:00:00Z', '2026-11-22T10:00:00Z'])), '1 h 5 min');
  assert.equal(formatWorkoutDuration(workout(['2026-11-22T09:00:00Z', '2026-11-22T09:00:49Z'])), '5 min');
});

test('legacy corrections recorded together the next day leave the original workout time intact', () => {
  const entry = workout(['2026-03-03T20:02:00Z', '2026-03-03T20:27:00Z'],
    ['2026-03-04T12:00:00Z', '2026-03-04T12:01:00Z', '2026-03-04T12:02:00Z']);
  entry.draftStartedAt = '2026-03-03T20:02:00Z';
  entry.completedAt = '2026-03-04T12:05:00Z'; // The old correction flow overwrote the finish time.
  assert.equal(formatWorkoutDuration(entry), '30 min');
  assert.equal(entry.exercises[1].sets.length, 3);
  entry.exercises[0].sets.pop();
  assert.equal(formatWorkoutDuration(entry), '–');
});

test('short workouts across midnight count in full and a retained completion cuts off later legacy edits', () => {
  const entry = workout(['2026-03-03T23:42:00Z', '2026-03-04T00:02:00Z',
    '2026-03-04T00:40:00Z', '2026-03-04T00:41:00Z']);
  entry.completedAt = '2026-03-04T00:04:00Z';
  assert.equal(formatWorkoutDuration(entry), '25 min');
});

test('explicitly recorded training can span multiple blocks without triggering the legacy correction heuristic', () => {
  const entry = workout(['2026-03-03T08:00:00Z', '2026-03-03T08:05:00Z',
    '2026-03-03T16:00:00Z', '2026-03-03T16:15:00Z']);
  entry.exercises[0].sets.forEach(item => { item.timeSource = 'workout'; });
  assert.equal(formatWorkoutDuration(entry), '8 h 20 min');
});
