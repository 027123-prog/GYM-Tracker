import assert from 'node:assert/strict';
import test from 'node:test';
import { prepareSetValues } from '../src/utils/setMeasurements.js';
import { createStopwatchSetPayload, formatStopwatchTime, getStopwatchCountdown, getStopwatchElapsedSeconds, getStopwatchRunSeconds, MAX_STOPWATCH_SECONDS } from '../src/utils/stopwatch.js';

test('elapsed time keeps tenths from timestamps even after a background pause', () => {
  const startedAt = 100000;
  assert.equal(getStopwatchElapsedSeconds(startedAt, startedAt), 0);
  assert.equal(getStopwatchElapsedSeconds(startedAt, startedAt + 99), 0);
  assert.equal(getStopwatchElapsedSeconds(startedAt, startedAt + 100), 0.1);
  assert.equal(getStopwatchElapsedSeconds(startedAt, startedAt + 999), 0.9);
  assert.equal(getStopwatchElapsedSeconds(startedAt, startedAt + 1500), 1.5);
  assert.equal(getStopwatchElapsedSeconds(startedAt, startedAt + 185987), 185.9);
  assert.equal(getStopwatchElapsedSeconds(startedAt, startedAt - 10000), 0);
  assert.equal(getStopwatchElapsedSeconds(startedAt, startedAt + 90000000), MAX_STOPWATCH_SECONDS);
  assert.equal(getStopwatchElapsedSeconds(null, startedAt), 0);
  assert.equal(getStopwatchElapsedSeconds(startedAt, Number.NaN), 0);
});

test('stopwatch display uses German tenths and carries cleanly across minute and hour boundaries', () => {
  for (const [seconds, expected] of [[0, '00:00,0'], [9, '00:09,0'], [59.9, '00:59,9'], [59.999, '00:59,9'], [60, '01:00,0'], [60.1, '01:00,1'], [3599.9, '59:59,9'], [3600, '01:00:00,0'], [3661.2, '01:01:01,2'], [86399.9, '23:59:59,9'], [86400, '24:00:00,0'], [90000, '24:00:00,0'], [-1, '00:00,0'], [1.9, '00:01,9'], [Number.NaN, '00:00,0']]) {
    assert.equal(formatStopwatchTime(seconds), expected);
  }
});

test('precise stopped display remains independent of canonical whole-second storage and subsequent runs', () => {
  const load = { weightMode: 'none' };
  const firstStop = getStopwatchElapsedSeconds(10000, 12789);
  const firstPayload = createStopwatchSetPayload(load, firstStop);
  assert.equal(formatStopwatchTime(firstStop), '00:02,7');
  assert.equal(firstPayload.durationSeconds, 2);
  assert.equal(formatStopwatchTime(firstStop), '00:02,7', 'Creating a payload must not round the display');
  const secondStop = getStopwatchElapsedSeconds(20000, 20450);
  assert.equal(formatStopwatchTime(secondStop), '00:00,4');
  assert.equal(createStopwatchSetPayload(load, secondStop).durationSeconds, 1);
  assert.notStrictEqual(createStopwatchSetPayload(load, secondStop), firstPayload);
  assert.equal(firstPayload.durationSeconds, 2);
});

test('guided runs stop at the exact deadline even if the next tick arrives late', () => {
  const load = { weightMode: 'none' };
  for (const [seconds, elapsed, expected] of [[45, 60000, 45], [42.5, 42500, 42.5], [42.5, 69300, 42.5],
    [42.5, 42100, 42], [40, 39000, 39], [null, 69300, 69]]) {
    const stopped = getStopwatchRunSeconds(1000, seconds, 1000 + elapsed);
    const step = seconds === 42.5 ? 0.5 : 1;
    assert.equal(createStopwatchSetPayload(load, stopped, step).durationSeconds, expected);
  }
});

test('countdown reduces the fill to zero and the raw payload formatter keeps its input precision', () => {
  assert.equal(getStopwatchCountdown(undefined, 2), null);
  assert.deepEqual(getStopwatchCountdown(40, 0), { seconds: 40, fraction: 1 });
  assert.deepEqual(getStopwatchCountdown(40, 10), { seconds: 30, fraction: 0.75 });
  assert.equal(formatStopwatchTime(getStopwatchCountdown(40, 39.9).seconds), '00:00,1');
  assert.deepEqual(getStopwatchCountdown(40, 43), { seconds: 0, fraction: 0 });
  assert.equal(createStopwatchSetPayload({ weightMode: 'none' }, 39.9).durationSeconds, 39);
  assert.equal(createStopwatchSetPayload({ weightMode: 'none' }, 43).durationSeconds, 43);
  assert.deepEqual(getStopwatchCountdown(42.5, 42), { seconds: 0.5, fraction: 5 / 425 });
  assert.equal(createStopwatchSetPayload({ weightMode: 'none' }, 42.4, 0.5).durationSeconds, 42);
  assert.equal(createStopwatchSetPayload({ weightMode: 'none' }, 42.7, 0.5).durationSeconds, 42.5);
});

test('a plank stopwatch creates a new duration set and strips stale identity, repetitions and comments', () => {
  const payload = createStopwatchSetPayload({ id: 'previous', weightMode: 'none', weight: 80, reps: 12, comment: 'old', measurementType: 'duration', durationSeconds: 1 }, 45.9);
  assert.deepEqual(payload, { weight: 0, weightMode: 'none', reps: 0, measurementType: 'duration', durationSeconds: 45, comment: '' });
  assert.equal(prepareSetValues(payload).error, null);
});

test('stopwatch saves at least one second, caps at 24 hours and rejects unknown elapsed times', () => {
  const load = { weightMode: 'none' };
  assert.equal(createStopwatchSetPayload(load, 0).durationSeconds, 1);
  assert.equal(createStopwatchSetPayload(load, 0.9).durationSeconds, 1);
  assert.equal(createStopwatchSetPayload(load, 86410).durationSeconds, 86400);
  assert.equal(createStopwatchSetPayload(load, Number.NaN), null);
  assert.equal(createStopwatchSetPayload(load, Infinity), null);
  assert.equal(createStopwatchSetPayload(null, 10), null);
});

test('stopwatch preserves canonical paired, normal and bodyweight loads without multiplying twice', () => {
  const loads = [
    prepareSetValues({ weightMode: 'paired', individualWeight: '12,5', reps: 10 }).values,
    prepareSetValues({ weight: '2x20', reps: 10 }).values,
    prepareSetValues({ weightMode: 'bodyweight', bodyWeight: 80, bodyweightFactor: 0.5, addedWeight: 5, reps: 10 }).values,
  ];
  for (const load of loads) {
    const snapshot = structuredClone(load);
    const payload = createStopwatchSetPayload(load, 42);
    assert.equal(payload.weight, load.weight);
    assert.equal(payload.weightMode, load.weightMode);
    assert.equal(payload.weightInput, load.weightInput);
    assert.equal(payload.durationSeconds, 42);
    assert.equal(payload.reps, 0);
    assert.equal(payload.bodyweightFactor, load.bodyweightFactor);
    assert.equal(payload.addedWeight, load.addedWeight);
    const { comment, ...canonicalValues } = payload;
    assert.deepEqual(prepareSetValues(payload).values, canonicalValues);
    assert.deepEqual(load, snapshot);
  }
  assert.equal(createStopwatchSetPayload({ weight: 'invalid' }, 42), null);
});
