import test from 'node:test';
import assert from 'node:assert/strict';
import { createBackupPayload, parseBackupPayload } from '../src/utils/storage.js';
import { buildExerciseChartData, calculateWorkoutStats, getExerciseWorkoutCount } from '../src/utils/workout.js';
import { formatWorkoutDuration } from '../src/utils/workoutDuration.js';
import { getExerciseVolumeProgress, getGuidedProgressEntries, getGuidedWorkoutPercent, getReplacementEntryId, getWorkoutAlternatives, snapshotGuidedPlan } from '../src/utils/workoutPresentation.js';

test('notes survive a backup and do not count as sets, exercises, chart sessions or elapsed time', () => {
  const notes = [{ id: 'note-1', comment: 'Ausgelassen', savedAt: '2026-11-22T15:30:00Z' }];
  const date = '2026-11-22T09:00:00Z';
  const completedAt = '2026-11-22T09:30:00Z';
  const sets = [
    { id: 'set-1', weight: 25, reps: 8, savedAt: '2026-11-22T09:10:00Z' },
    { id: 'set-2', weight: 25, reps: 8, savedAt: '2026-11-22T09:21:00Z' },
  ];
  const entry = {
    id: 'workout', name: 'Test', date, completedAt,
    exercises: [
      { id: 'a', exerciseId: 'row', name: 'Rudern', sets, notes },
      { id: 'b', exerciseId: 'curl', name: 'Curls', sets: [], notes },
    ],
  };
  const backup = createBackupPayload({ exercises: [], templates: [], maxStrengthRecords: [], workouts: [entry] });
  const state = parseBackupPayload(JSON.stringify(backup));
  assert.deepEqual(state.workouts[0].exercises[1].notes, notes);
  assert.deepEqual(calculateWorkoutStats(state.workouts[0]), { exerciseCount: 1, setCount: 2, totalVolume: 400 });
  assert.equal(formatWorkoutDuration(state.workouts[0]), '16 min');
  assert.equal(getExerciseWorkoutCount(state.workouts, 'curl'), 0);
  assert.deepEqual(buildExerciseChartData(state.workouts, 'curl'), []);
});

test('existing plus suggests trained bench variations and previous extras from the selected plan', () => {
  const names = ['Bankdrücken Hantel', 'Schrägbankdrücken Stange', 'Bankdrücken Stange', 'Multipresse', 'Nie trainiert', 'Archiviert'];
  const library = names.map((name, i) => ({id: String(i), name, archivedAt: i === 5 ? 'yesterday' : null}));
  const item = index => ({exerciseId: String(index), name: names[index], sets: [{weight: 30, reps: 8}]});
  const current = {guided: true, templateId: 'A', name: 'A', exercises: [item(0)]};
  const history = [{completedAt: 'today', templateId: 'B', exercises: [item(1),item(2)]},
    {completedAt: 'yesterday', templateId: 'A', exercises: [item(0),item(3),item(5)]}];
  assert.deepEqual(getWorkoutAlternatives(library, current, item(0), history).map(ex => ex.id), ['1','2','3']);
  assert.deepEqual(getWorkoutAlternatives(library, {...current, guided: false}, item(0), history), []);
});

test('exercise volume progress uses the last comparable non-outlier session', () => {
  const exercise = { sets: [{ weight: 50, reps: 5 }] };
  const history = (...volumes) => volumes.map((weight) => ({ sets: [{ weight, reps: 1 }] }));
  assert.equal(getExerciseVolumeProgress(exercise, history(500, 550, 450, 520)), 50);
  assert.equal(getExerciseVolumeProgress(exercise, history(2000, 500, 550, 450)), 50);
  assert.equal(getExerciseVolumeProgress(exercise, history(20, 500, 550, 450)), 50);
  assert.equal(getExerciseVolumeProgress(exercise, history(500)), 50);
  assert.equal(getExerciseVolumeProgress({ sets: [] }, history(500)), 0);
  assert.equal(getExerciseVolumeProgress({ ...exercise, skipped: true }, history(500)), null);
  assert.equal(getExerciseVolumeProgress(exercise, history(0)), null);
});

test('a logged reverse fly counts for the open trapezius row in a legacy guided workout', () => {
  const row = { id: 'row', exerciseId: 'low-row', name: 'Low Row Plate – trapezbetont', targetRepScheme: '2 × 6–9', sets: [] };
  const lat = { id: 'lat', exerciseId: 'lat-row', name: 'Row Plate – latbetont', targetRepScheme: '2 × 6–9', sets: [] };
  const fly = { id: 'fly', exerciseId: 'fly-machine', name: 'Reverse fly - machine', sets: [{ reps: 8 }] };
  const curls = { id: 'curl', exerciseId: 'curl', name: 'Bizepscurl', sets: [{ reps: 8 }] };
  const select = (original, substitute) => getGuidedProgressEntries({ guided: true, exercises: [lat, curls, substitute, original] });
  assert.deepEqual(select(row, fly), [lat, fly]);
  assert.deepEqual(select({ ...row, skipped: true }, fly), [lat, fly]);
  const started = { ...row, sets: [{ reps: 6, setType: 'work' }] };
  assert.deepEqual(select(started, fly), [lat, started]);
  assert.deepEqual(select(row, { ...fly, skipped: true }), [lat, row]);
  assert.deepEqual(select(row, { ...fly, sets: [{ invalid: true }] }), [lat, row]);
  assert.deepEqual(getGuidedProgressEntries({ guided: false, exercises: [row, fly] }), []);
});

test('switching after warming up credits the better result once and preserves original work sets', () => {
  const goal = { mode: 'normal', perSide: false, duration: false, load: 40, amounts: [8, 8], warmups: [{ load: 20, reps: 6 }] };
  const original = { id: 'row', exerciseId: 'low-row', name: 'Low Row Plate – trapezbetont', goal,
    targetRepScheme: '2 × 8', sets: [{ weight: 20, reps: 6, comment: 'Wu' }] };
  const addition = { id: 'fly', exerciseId: 'fly-machine', name: 'Reverse fly - machine', goal,
    sets: [{ weight: 40, reps: 2, setType: 'work' }] };
  const workout = { guided: true, exercises: [original, addition] };
  addition.replacesEntryId = getReplacementEntryId(workout, null, 'row', addition);
  assert.equal(addition.replacesEntryId, 'row');
  assert.equal(getGuidedWorkoutPercent(workout), 33);
  addition.sets[0].reps = 8;
  assert.equal(getGuidedWorkoutPercent(workout), 50);
  addition.sets.push({ weight: 40, reps: 8, setType: 'work' });
  assert.equal(getGuidedWorkoutPercent(workout), 100);
  original.sets.push({ weight: 40, reps: 8, setType: 'work' });
  assert.equal(getGuidedProgressEntries(workout)[0], original);
  assert.equal(getGuidedWorkoutPercent(workout), 67);
});

test('a guided snapshot survives template changes, missing originals and reordered additions', () => {
  const flat = { id: 'flat', exerciseId: 'flat', name: 'Bankdrücken Kurzhantel', sets: [] };
  const incline = { id: 'incline', exerciseId: 'incline', name: 'Schrägbankdrücken Kurzhantel', sets: [] };
  const bar = { id: 'bar', exerciseId: 'bar', name: 'Bankdrücken Stange', sets: [{ reps: 8 }] };
  const workout = { guided: true, guidedPlan: snapshotGuidedPlan([flat, incline]), exercises: [incline, bar, flat] };
  const edited = { exerciseTemplates: [{ exerciseId: 'leg', name: 'Beinpresse' }] };
  assert.deepEqual(getGuidedProgressEntries(workout, edited), [flat, incline]);
  const replacesEntryId = getReplacementEntryId(workout, edited, 'flat', bar);
  assert.equal(replacesEntryId, 'flat');
  const linked = { ...bar, replacesEntryId };
  const second = { ...bar, id: 'second', replacesEntryId, sets: [{ reps: 7 }] };
  assert.deepEqual(getGuidedProgressEntries({ ...workout, exercises: [incline, linked, second] }, edited), [linked, incline]);
  const started = { ...flat, sets: [{ reps: 6 }] };
  assert.equal(getReplacementEntryId({ ...workout, exercises: [started, incline] }, edited, 'flat', bar), undefined);
  assert.deepEqual(getGuidedProgressEntries({ ...workout, exercises: [incline, linked, started] }, edited), [started, incline]);
  assert.equal(getReplacementEntryId(workout, edited, 'incline', { name: 'Latzug' }), undefined);
});

test('old templates without rep schemes use each planned slot once and count a change of plank surface', () => {
  const wet = { id: 'slip', exerciseId: 'slip', name: 'Plank weit - glatt', sets: [{ durationSeconds: 30 }] };
  const lat = { id: 'lat', exerciseId: 'row', name: 'Latzug', sets: [] };
  const side = { id: 'side', exerciseId: 'side', name: 'Side Plank', sets: [{ durationSeconds: 40 }] };
  const template = { exerciseTemplates: [{ exerciseId: 'solid', name: 'Plank weit - rutschfest' }, lat] };
  const workout = { guided: true, exercises: [lat, side, wet] };
  assert.deepEqual(getGuidedProgressEntries(workout, template), [wet, lat]);
  assert.deepEqual(getGuidedProgressEntries({ ...workout, exercises: [lat, side] }, template), [null, lat]);
});

test('guided header measures every planned exercise, with partial work and warm-up credit', () => {
  const goal = { mode: 'normal', duration: false, perSide: false, load: 40, amounts: [8, 7], warmups: [{ load: 20, reps: 8 }] };
  const exercises = ['Latzug', 'Schulterdrücken'].map(name => ({
    id: name, exerciseId: name, name, targetRepScheme: '2 × 6–9', goal, sets: [],
  }));
  const workout = { guided: true, templateId: 'plan', exercises };
  const template = { id: 'plan', exerciseTemplates: exercises };
  const percent = () => getGuidedWorkoutPercent(workout, template);
  assert.equal(percent(), 0);
  exercises[0].sets.push({ weight: 20, reps: 8, setType: 'warmup' });
  assert.equal(percent(), 17);
  exercises[0].sets.push({ weight: 40, reps: 8 }, { weight: 40, reps: 7 });
  assert.equal(percent(), 50);
  exercises[1].sets = [{ weight: 40, reps: 8 }, { weight: 40, reps: 7 }];
  assert.equal(percent(), 100);
  exercises[1].skipped = true;
  assert.equal(percent(), 50);
  assert.equal(getGuidedWorkoutPercent({ ...workout, guided: false }, template), null);
});
