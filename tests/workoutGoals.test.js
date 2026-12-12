import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkoutGoal, formatNextGoalSet, formatWorkoutGoal, getExerciseTabPercent, getGoalProgress, guidedRepScheme, guidedTemplates, nextGoalQuantity, nextWarmup, timedSidePlan } from '../src/utils/workoutGoals.js';
import { formatSetSummary } from '../src/utils/setMeasurements.js';
import { createBackupPayload, normalizeAppState, parseBackupPayload } from '../src/utils/storage.js';

const exercise = { id: 'row', name: 'Rudern', settings: { loadType: 'normal' }, weightOptions: [40, 42, 50] };
const entry = { id: 'entry', exerciseId: 'row', name: exercise.name, targetRepScheme: '2 × 6–8 · Pause 2–3 Min.', sets: [] };
const set = (weight, reps, extra) => ({ weight, reps, ...extra });
const workout = (day, item) => ({ id: 'w' + day, date: day, completedAt: day, templateId: 'A', exercises: [item] });
const create = (history, ex = exercise, item = entry) =>
  createWorkoutGoal(ex, item, history, { date: '2026-09-30', templateId: 'A' });
const starting = () => ({ ...create([]), amounts: [6, 6], load: 40 });
const done = (day, overrides = {}) => workout(day, { ...entry, sets: (Array.isArray(overrides.amounts) ? overrides.amounts : [12, 9]).map(reps => set(40, reps)),
  goal: { ...starting(), confirmed: true, ...overrides } });

test('guided bands are derived separately from template prescriptions and workout snapshots', () => {
  const raw = { exercises: [exercise], workouts: [workout('2026-09-19', entry)], templates: [
    { name: 'A', exerciseTemplates: [{ exerciseId: 'row', name: 'Rudern', repScheme: '3 × 8–12 je Seite · ca. 2 RIR' }] },
  ] };
  const state = normalizeAppState(raw);
  assert.equal(guidedRepScheme(exercise, state.templates[0].exerciseTemplates[0].repScheme), '3 × 7–9 je Seite · ca. 2 RIR');
  assert.equal(state.templates[0].exerciseTemplates[0].repScheme, '3 × 8–12 je Seite · ca. 2 RIR');
  assert.equal(state.workouts[0].exercises[0].targetRepScheme, entry.targetRepScheme);
  assert.equal(raw.templates[0].exerciseTemplates[0].repScheme, '3 × 8–12 je Seite · ca. 2 RIR');
  state.templates[0].exerciseTemplates[0].repScheme = '2 × 7–10';
  assert.equal(normalizeAppState(state).templates[0].exerciseTemplates[0].repScheme, '2 × 7–10');
  for (const name of ['Facepull', 'Face Pull', 'Beinbeuger', 'Reverse Flys', 'Seitheben', 'Bizeps am Kabelzug']) {
    assert.equal(guidedRepScheme({ name }, '2 × 12–20 · Pause 60–90 Sek.'), '2 × 8–11 · Pause 60–90 Sek.');
  }
  assert.equal(guidedRepScheme({ id: 'exercise-squat', name: 'Umbenannt' }, '2 × 8–12'), '2 × 5–7');
  const timed = '2 × 20–30 Sek. je Seite';
  assert.equal(guidedRepScheme({ name: 'Side Plank' }, timed), timed);
});

test('exercises inserted into a guided workout receive their own bands and a manageable load', () => {
  const free = { ...entry, targetRepScheme: '' };
  assert.deepEqual([create([], exercise, free).min, create([], exercise, free).max], [7, 9]);
  const history = [workout('2026-09-19', { ...free, sets: [set(30, 9), set(40, 5), set(40, 5)] })];
  const next = create(history, exercise, free);
  assert.deepEqual([next.load, next.amounts], [30, [7, 7]]);
});

test('seed uses repeated loads across recent comparable workout days and ignores drafts, other variants and isolated peaks', () => {
  const training = (day, weight, reps) => workout(day, { ...entry, sets: [set(20, 10), set(weight, reps), set(weight, reps), set(80, 2)] });
  const goal = create([training('2026-09-12', 40, 7), training('2026-09-19', 50, 8),
    { ...training('2026-09-23', 100, 12), completedAt: null },
    workout('2026-09-25', { ...entry, variantKey: 'other', sets: [set(90, 9), set(90, 9)] }),
    training('2026-10-01', 70, 8)]);
  assert.deepEqual([goal.load, goal.amounts], [40, [7, 7]]);
  assert.equal(create([training('2026-07-01', 90, 8)]).load, null);
});

test('each confirmed workout advances one set even when the saved goal required two confirmations', () => {
  const first = done('2026-09-12', { amounts: [7, 7], confirmations: 2 });
  const snapshot = structuredClone(first);
  const next = create([first]);
  assert.deepEqual([next.load, next.amounts, next.confirmations, next.confirmed], [40, [8, 7], 1, false]);
  const second = done('2026-09-19', { ...next, confirmed: true });
  assert.deepEqual(create([first, second]).amounts, [8, 8]);
  assert.deepEqual(first, snapshot);
  for (const stop of [
    done('2026-09-19', { ...next, confirmed: false }),
    workout('2026-09-19', { ...entry, sets: [set(40, 8), set(40, 6)], goal: second.exercises[0].goal }),
  ]) assert.deepEqual(create([first, stop]).amounts, [8, 7]);
  const secondPlan = { ...second, templateId: 'B' };
  assert.deepEqual(create([first, secondPlan]).amounts, [8, 7]);
  const freeDay = workout('2026-09-16', { ...entry, sets: [set(40, 15)] });
  const skipped = workout('2026-09-17', { ...entry, goal: starting(), sets: [] });
  assert.deepEqual(create([first, freeDay, skipped]).amounts, [8, 7]);
});

test('a personal start sets only the first guided target, with no earned progress or reserve', () => {
  const guidedStart = { templateId: 'A', variantKey: '', mode: 'normal', min: 6, max: 9, load: 40, amounts: [9, 9] };
  const ex = { ...exercise, guidedStart };
  const free = workout('2026-09-01', { ...entry, sets: [set(32, 7), set(32, 7)] });
  const first = create([free], ex);
  assert.deepEqual([first.load, first.amounts, first.confirmed], [40, [9, 9], false]);
  assert.equal(getGoalProgress({ goal: first, sets: [] }).achieved, 0);
  const logged = (day, confirmed, amounts = [9, 9]) => workout(day, {
    ...entry, goal: { ...first, confirmed, amounts }, sets: amounts.map(reps => set(40, reps)),
  });
  const once = logged('2026-09-12', true);
  assert.equal(create([once], ex).load, 42);
  assert.equal(create([once, logged('2026-09-19', false)], ex).load, 40);
  const advanced = create([once, logged('2026-09-19', true)], ex);
  assert.deepEqual([advanced.load, advanced.amounts, advanced.confirmed], [42, [7, 7], false]);
  assert.deepEqual(create([logged('2026-09-19', false, [7, 7])], ex).amounts, [7, 7]);
  assert.deepEqual(create([logged('2026-04-01', true), free], ex).amounts, [7, 7]);
  assert.deepEqual(guidedStart.amounts, [9, 9]);
});

test('personal starts survive backup, require the planned scope and reject invalid prescriptions', () => {
  const start = { templateId: 'A', variantKey: '', mode: 'normal', min: 6, max: 9, load: 32.5, amounts: [8, 7] };
  const payload = createBackupPayload({ exercises: [{ ...exercise, guidedStart: start }] });
  const [restored] = parseBackupPayload(JSON.stringify(payload)).exercises;
  assert.deepEqual(restored.guidedStart, start);
  assert.deepEqual(create([], restored).amounts, [8, 7]);
  for (const patch of [{ templateId: 'B' }, { variantKey: 'other' }, { mode: 'paired' }, { min: 5 }, { max: 10 }, { amounts: [8] }]) {
    assert.equal(create([], { ...exercise, guidedStart: { ...start, ...patch } }).load, null);
  }
  for (const patch of [{ load: -1 }, { amounts: [5, 7] }, { amounts: [] }, { from: 'tomorrow' }, { duration: true }]) {
    const invalid = { ...exercise, guidedStart: { ...start, ...patch } };
    assert.equal(normalizeAppState({ exercises: [invalid] }).exercises[0].guidedStart, undefined);
    assert.equal(create([], invalid).load, null);
  }
});

test('a dated start replaces earlier targets, retaining warmups and counting only later confirmations', () => {
  const paired = { ...exercise, settings: { loadType: 'paired' }, guidedStart: {
    templateId: 'A', variantKey: '', mode: 'paired', min: 6, max: 9, load: 32, amounts: [6, 6],
    from: '2026-09-15T00:00:00.000Z',
  } };
  const goalOn = (date, history) => createWorkoutGoal(paired, entry, history, { date, templateId: 'A' });
  const previous = { ...goalOn('2026-09-01', []), load: 28, amounts: [8, 8], confirmed: true };
  const logged = (date, goal) => workout(date, { ...entry, goal: { ...goal, confirmed: true }, sets: [
    set(16, 7, { weightMode: 'paired', setType: 'warmup' }),
    ...goal.amounts.map(reps => set(goal.load, reps, { weightMode: 'paired' })),
  ] });
  const history = [logged('2026-09-05', previous)];
  assert.deepEqual(goalOn('2026-09-12', history).amounts, [9, 8]);
  const first = goalOn('2026-09-15', history);
  assert.deepEqual([first.load, first.amounts, first.confirmed, first.warmups],
    [32, [7, 7], false, [{ load: 16, reps: 7 }]]);
  // Even an identical target completed before the start date earns no confirmation towards it.
  history.push(logged('2026-09-14', first));
  assert.deepEqual(goalOn('2026-09-15', history).amounts, [7, 7]);
  history.push(logged('2026-09-16', first));
  assert.deepEqual(goalOn('2026-09-18', history).amounts, [8, 7]);
  assert.deepEqual(history[0].exercises[0].goal, previous);
});

test('a timed personal start uses seconds and preserves the unilateral side-plank progression', () => {
  const timed = { id: 'timed', name: 'Halteübung', settings: { measurementType: 'duration', loadType: 'none' },
    guidedStart: { templateId: 'A', variantKey: '', mode: 'none', duration: true, min: 20, max: 60,
      load: 0, amounts: [42, 42], from: '2026-09-01T00:00:00Z' } };
  const timedEntry = { ...entry, exerciseId: timed.id, targetRepScheme: '2 × 20–60 Sek.' };
  const first = create([], timed, timedEntry);
  assert.deepEqual([first.duration, first.perSide, first.amounts, first.confirmed], [true, false, [42, 42], false]);
  const logged = day => workout(day, { ...timedEntry, goal: { ...first, confirmed: true }, sets: Array.from({ length: 2 },
    () => ({ measurementType: 'duration', weightMode: 'none', durationSeconds: 42 })) });
  assert.deepEqual(create([logged('2026-09-11')], timed, timedEntry).amounts, [42, 42]);
  assert.deepEqual(create([logged('2026-09-11'), logged('2026-09-21')], timed, timedEntry).amounts, [44, 42]);
  const side = create([], { ...timed, name: 'Side Plank' }, timedEntry);
  assert.deepEqual([side.perSide, side.amounts], [true, [40, 40]]);
  const restored = parseBackupPayload(JSON.stringify(createBackupPayload({ exercises: [timed] })));
  assert.deepEqual(restored.exercises[0].guidedStart, timed.guidedStart);
});

test('one reached ceiling at a matching load advances weight and restarts the range', () => {
  const history = [done('2026-09-12', { amounts: [9, 9], weightConfirmations: 2 })];
  const unconfirmed = done('2026-09-15', { amounts: [9, 9], confirmed: false });
  assert.equal(create([...history, unconfirmed]).load, 40);
  const incomplete = workout('2026-09-15', { ...history[0].exercises[0], sets: [set(40, 9), set(40, 8)] });
  assert.equal(create([incomplete]).load, 40);
  const next = create(history);
  assert.deepEqual([next.load, next.amounts, next.step], [42, [7, 7], 'weight']);
  const held = create(history, { ...exercise, weightOptions: [45] });
  assert.deepEqual([held.load, held.amounts, held.step], [40, [9, 9], 'hold']);
});

test('floor deadlift adds 5 kg after one completed 7/7 at the upper end', () => {
  const ex = { ...exercise, id: 'exercise-deadlift', name: 'Kreuzheben', weightOptions: [60, 70] };
  const lift = { ...entry, exerciseId: ex.id, variantKey: 'floor_reset', targetRepScheme: 'Zunächst 2 × 5, später 2 × 5–8' };
  const seed = create([workout('2026-09-01', { ...lift, sets: [set(60, 8), set(60, 8)] })], ex, lift);
  assert.deepEqual([seed.load, seed.amounts, seed.max, seed.confirmations, seed.weightConfirmations], [60, [5, 5], 7, 1, 1]);
  const history = [workout('2026-09-19',
    { ...lift, goal: { ...seed, amounts: [7, 7], confirmed: true }, sets: [set(60, 7), set(60, 7)] })];
  assert.deepEqual(create([workout('2026-09-19', { ...lift, goal: { ...seed, confirmed: true }, sets: [set(60, 5), set(60, 5)] })], ex, lift).amounts, [6, 5]);
  const next = create(history, ex, lift);
  assert.deepEqual([next.load, next.amounts], [65, [5, 5]]);
});

test('the 5–7 range carries earned targets forward from saved 5–8 goals', () => {
  for (const [id, name, weight, newWeight] of [
    ['exercise-deadlift', 'Kreuzheben', 60, 65],
    ['exercise-squat', 'Kniebeuge - Langhantel', 70, 75],
  ]) {
    const ex = { ...exercise, id, name };
    const lift = { ...entry, name, exerciseId: id, targetRepScheme: '2 × 5–8' };
    const previous = { ...create([], ex, lift), load: weight, max: 8, weightConfirmations: 2 };
    const logged = (amounts, reps, confirmed) => workout('2026-09-19', {
      ...lift, goal: { ...previous, amounts, confirmed }, sets: reps.map(count => set(weight, count)),
    });
    const next = (history, exercise = ex) => create(history, exercise, lift);
    assert.deepEqual(next([logged([6, 5], [6, 6], true)]).amounts, [7, 6]);
    assert.deepEqual(next([logged([7, 6], [7, 6], true)]).amounts, [7, 7]);
    assert.deepEqual(next([logged([8, 8], [8, 8], false)]).amounts, [7, 7]);
    const heavier = next([logged([8, 8], [8, 8], true)]);
    assert.deepEqual([heavier.load, heavier.amounts], [newWeight, [5, 5]]);
    const savedStart = { ...ex, guidedStart: {
      templateId: 'A', variantKey: '', mode: 'normal', min: 5, max: 8, load: weight, amounts: [8, 7],
    } };
    assert.deepEqual(next([], savedStart).amounts, [7, 7]);
  }
});

test('raising the floor of a saved 6–9 plan preserves the load and already reached targets', () => {
  const previous = { ...starting(), min: 6 };
  const logged = (amounts, reps) => workout('2026-09-19', {
    ...entry, goal: { ...previous, amounts, confirmed: true }, sets: reps.map(count => set(40, count)),
  });
  const low = create([logged([7, 6], [7, 6])]);
  assert.deepEqual([low.load, low.amounts, low.min], [40, [7, 7], 7]);
  assert.deepEqual(create([logged([8, 8], [8, 8])]).amounts, [9, 8]);
  const heavier = create([logged([9, 9], [9, 9])]);
  assert.deepEqual([heavier.load, heavier.amounts], [42, [7, 7]]);
});

test('heavy barbell squats use a five-kilo step while lighter and other barbell lifts keep smaller steps', () => {
  for (const [name, load, nextLoad] of [
    ['Kniebeuge - Langhantel', 70, 75],
    ['Kniebeuge - Langhantel', 40, 42.5],
    ['Bankdrücken - Langhantel', 70, 72.5],
  ]) {
    const ex = { ...exercise, name };
    const lift = { ...entry, name, targetRepScheme: '2 × 6–9' };
    const goal = create([], ex, lift);
    const atCeiling = workout('2026-09-19', {
      ...lift, goal: { ...goal, load, amounts: [goal.max, goal.max], confirmed: true },
      sets: [set(load, goal.max), set(load, goal.max)],
    });
    const next = create([atCeiling], ex, lift);
    assert.deepEqual([next.load, next.amounts], [nextLoad, [goal.min, goal.min]]);
  }
});

test('prescribed increments still require both work sets at the ceiling', () => {
  const facePull = { ...exercise, name: 'Face Pull', weightOptions: [12.5, 15],
    guidedProgression: { minReps: 8, maxReps: 12, weightStep: 2.5 } };
  const target = { ...create([], facePull), load: 12.5, amounts: [12, 12], confirmed: true };
  const session = second => workout('2026-09-19', {
    ...entry, goal: target, sets: [set(12.5, 12), set(12.5, second)],
  });
  const held = create([session(11)], facePull);
  assert.deepEqual([held.load, held.amounts], [12.5, [12, 12]]);
  const raised = create([session(12)], facePull);
  assert.deepEqual([raised.load, raised.amounts], [15, [8, 8]]);
});

test('custom progression supports a half-second increment and round-trips the timed goal', () => {
  const side = { id: 'side', name: 'Side Plank', settings: { loadType: 'none', measurementType: 'duration' },
    guidedProgression: { timeStep: 2.5 } };
  const sideEntry = { ...entry, exerciseId: side.id, name: side.name, targetRepScheme: '2 Haltesätze je Seite' };
  const start = create([], side, sideEntry);
  const sets = Array.from({ length: 4 }, () => ({ measurementType: 'duration', weightMode: 'none', durationSeconds: 40 }));
  const history = ['2026-09-12', '2026-09-19'].map(day => workout(day, {
    ...sideEntry, goal: { ...start, confirmed: true }, sets,
  }));
  const progressed = create(history, side, sideEntry);
  assert.deepEqual(progressed.amounts, [42.5, 40]);
  assert.equal(formatNextGoalSet({ ...sideEntry, goal: progressed }), '42,5 s · Links · Satz 1/2');
  const saved = parseBackupPayload(JSON.stringify(createBackupPayload({
    exercises: [side], workouts: [workout('2026-09-22', { ...sideEntry, goal: progressed,
      sets: [{ ...sets[0], durationSeconds: 42.5 }] })],
  })));
  assert.deepEqual(saved.exercises[0].guidedProgression, side.guidedProgression);
  assert.deepEqual(saved.workouts[0].exercises[0].goal.amounts, [42.5, 40]);
  assert.equal(saved.workouts[0].exercises[0].sets[0].durationSeconds, 42.5);
});

test('repeat recent ascending warmups, excluding a drop set, and switch to work on save or skip', () => {
  const day = workout('2026-09-20', { ...entry, sets: [set(0, 10), set(20, 6), set(40, 7), set(40, 7), set(15, 12)] });
  const goal = create([day]);
  assert.deepEqual(goal.warmups, [{ load: 0, reps: 10 }, { load: 20, reps: 6 }]);
  const current = { ...entry, goal, sets: [] };
  assert.equal(formatNextGoalSet(current), '0 kg × 10 Wdh. (Warm-up)');
  current.sets.push(set(0, 10, { setType: 'warmup' }));
  assert.equal(formatNextGoalSet(current), '20 kg × 6 Wdh. (Warm-up)');
  assert.equal(getGoalProgress(current).percent, 0);
  current.sets.push(set(40, 7, { setType: 'work' }));
  assert.equal(nextWarmup(current), null);
  assert.equal(formatNextGoalSet(current), '40 kg × 7 Wdh.');
  assert.equal(getGoalProgress(current).percent, 50);
  const restored = parseBackupPayload(JSON.stringify(createBackupPayload({ exercises: [exercise], workouts: [workout('2026-09-21', current)] })));
  assert.deepEqual(restored.workouts[0].exercises[0].goal.warmups, goal.warmups);
});

test('explicit paired warmup survives an equal working weight and other variations never supply it', () => {
  const pair = { ...exercise, settings: { loadType: 'paired' } };
  const paired = (w, n, extra) => set(w, n, { weightMode: 'paired', ...extra });
  const sets = [paired(20, 8, { comment: 'WU' }), paired(20, 8), paired(20, 8)];
  const history = [workout('2026-09-22', { ...entry, sets }), workout('2026-09-24', { ...entry, variantKey:'other', sets: [paired(4, 10), ...sets] })];
  const goal = create(history, pair);
  assert.equal(formatNextGoalSet({ goal, sets: [] }), '2 × 10 kg × 8 Wdh. (Warm-up)');
  assert.equal(create([workout('2026-09-20', { ...entry, sets: [set(20, 6, { setType: 'work' }), set(40, 7), set(40, 7)] })]).warmups, undefined);
});

test('personal warmups override history on template start and when adding the same exercise', () => {
  const warmupPlan = { variantKey: 'floor_reset', mode: 'normal', sets: [{ load: 25, reps: 8 }, { load: 45, reps: 4 }] };
  const ex = { ...exercise, id: 'exercise-deadlift', name: 'Kreuzheben', warmupPlan };
  const lift = { ...entry, exerciseId: ex.id, name: ex.name, variantKey: 'floor_reset', targetRepScheme: 'Zunächst 2 × 5, später 2 × 5–8' };
  const history = [workout('2026-09-20', { ...lift, sets: [set(25, 10), set(45, 8), set(75, 5), set(75, 5)] })];
  const original = structuredClone(history);
  for (const start of [lift, { ...lift, targetRepScheme: '' }]) {
    const goal = create(history, ex, start);
    const historical = create(history, { ...ex, warmupPlan: undefined }, start);
    assert.deepEqual(goal, { ...historical, warmups: warmupPlan.sets });
    assert.equal(formatNextGoalSet({ goal, sets: [] }), '25 kg × 8 Wdh. (Warm-up)');
    const sets = [set(25, 8, { setType: 'warmup' })];
    assert.equal(formatNextGoalSet({ goal, sets }), '45 kg × 4 Wdh. (Warm-up)');
    sets.push(set(45, 4, { setType: 'warmup' }));
    assert.equal(formatNextGoalSet({ goal, sets }), '75 kg × 5 Wdh.');
    assert.notEqual(goal.warmups[0], warmupPlan.sets[0]);
  }
  const guidedHistory = [workout('2026-09-27', { ...lift, goal: { ...create(history, ex, lift), confirmed: true },
    sets: [set(15, 9, { setType: 'warmup' }), set(75, 5), set(75, 5)] })];
  const next = create(guidedHistory, ex, lift);
  assert.deepEqual([next.warmups, next.load, next.amounts], [warmupPlan.sets, 75, [6, 5]]);
  assert.deepEqual(history, original);
  assert.equal(create([], ex, { ...lift, variantKey: 'other' }).warmups, undefined);
  assert.equal(create([], { ...ex, settings: { loadType: 'paired' } }, lift).warmups, undefined);
  assert.equal(create([], exercise, entry).warmups, undefined);
});

test('plans for the unnamed variant stay on the exercise and respect a lighter work target', () => {
  const warmupPlan = { variantKey: '', mode: 'normal', sets: [{ load: 22.5, reps: 7 }, { load: 35, reps: 4 }] };
  const ex = { ...exercise, id: 'exercise-squat', name: 'Kniebeugen', warmupPlan };
  const item = { ...entry, exerciseId: ex.id, name: ex.name };
  const history = load => [workout('2026-09-23', { ...item, sets: [set(5, 12), set(load, 7), set(load, 7)] })];
  assert.deepEqual(create(history(55), ex, item).warmups, warmupPlan.sets);
  assert.deepEqual(create(history(30), ex, item).warmups, [warmupPlan.sets[0]]);
  assert.equal(create(history(15), ex, item).warmups, undefined);
  const edited = { ...create(history(55), ex, item), load: 30 };
  assert.equal(nextWarmup({ goal: edited, sets: [set(22.5, 7, { setType: 'warmup' })] }), null);
  assert.equal(create([], ex, { ...item, variantKey: 'other' }).warmups, undefined);
});

test('workout backup round-trip preserves personal warmup preferences and discards malformed plans', () => {
  const warmupPlan = { variantKey: '', mode: 'normal', sets: [{ load: 5, reps: 8 }] };
  const exercises = [
    { ...exercise, warmupPlan }, { ...exercise, id: 'no-plan' },
    ...[{ sets: [] }, { sets: [{ load: -5, reps: 6 }] }, { sets: [{ load: 5, reps: 2.5 }] },
      { variantKey: null }, { mode: 'none' }].map((override, i) => ({
        ...exercise, id: 'bad-' + i, warmupPlan: { ...warmupPlan, ...override },
      })),
  ];
  const saved = parseBackupPayload(JSON.stringify(createBackupPayload({ exercises })));
  assert.deepEqual(saved.exercises[0].warmupPlan, warmupPlan);
  assert.ok(saved.exercises.slice(1).every(ex => !Object.hasOwn(ex, 'warmupPlan')));
});

test('a machine uses its next known size, dumbbells use small per-hand steps and a lone heavy attempt does not set a bench target', () => {
  const machine = { ...exercise, weightOptions: [60, 65, 70] };
  const ceiling = { ...starting(), load: 60, amounts: [9, 9], confirmed: true };
  const cycle = (goal, sets) => ['2026-09-12', '2026-09-19'].map(day => workout(day, { ...entry, goal, sets }));
  const next = create(cycle(ceiling, [set(60, 9), set(60, 9)]), machine);
  assert.deepEqual([next.load, next.amounts], [65, [7, 7]]);
  const pair = { ...exercise, settings: { loadType: 'paired' }, weightOptions: [24, 28, 32] };
  const dbSet = set(32, 9, { weightMode: 'paired' });
  const dumbbell = create(cycle({ ...ceiling, mode: 'paired', load: 32 }, [dbSet, dbSet]), pair);
  assert.deepEqual([dumbbell.load, dumbbell.amounts], [34, [7, 7]]);
  const intro = create([workout('2026-09-20', { ...entry, sets: [set(30, 10), set(50, 7)] })]);
  assert.deepEqual([intro.load, intro.amounts, intro.step], [30, [7, 7], 'intro']);
});

test('the whole tab credits warmups while reserve remains tied to work, including skips and edits', () => {
  const goal = { ...starting(), warmups: [{load: 10, reps: 8}, {load: 20, reps: 6}] };
  const current = { ...entry, goal, sets: [] };
  const warm = (w) => set(w, 8, { setType: 'warmup' });
  const work = set(40, 6);
  for (const [record, percent] of [[warm(10), 25], [warm(20), 50], [work, 75], [work, 100]]) {
    current.sets.push(record);
    assert.equal(getExerciseTabPercent(current), percent);
    assert.equal(getGoalProgress(current).complete, percent === 100);
  }
  assert.equal(getExerciseTabPercent({ ...current, sets: [warm(10), work] }), 67);
  assert.equal(getExerciseTabPercent({ ...current, sets: [work] }), 50);
  assert.equal(getExerciseTabPercent({ ...current, sets: [warm(10), warm(20), warm(30)] }), 50);
  assert.equal(getExerciseTabPercent({ ...current, skipped: true }), 0);
  assert.equal(getExerciseTabPercent({ ...current, sets: [{...warm(20), invalid: true}] }), 0);
  assert.equal(getExerciseTabPercent({ ...current, goal: starting(), sets: [warm(10)] }), 33);
});

test('side plank progresses beyond the old guided range, checking both sides in seconds', () => {
  const ex = { id: 'side', name: 'Side Plank', settings: { measurementType: 'duration', loadType: 'none' } };
  const en = { ...entry, exerciseId: ex.id, name: ex.name, targetRepScheme: '2 × 20–30 Sek. je Seite · mit Reserve' };
  const timed = (s, comment) => ({ weight: 0, weightMode: 'none', measurementType: 'duration', durationSeconds: s, comment });
  const full = [timed(40,'L'), timed(40,'R'), timed(40,'L'), timed(40,'R')];
  const old = { ...create([], ex, en), max: 30, amounts: [30, 30], confirmed: true };
  const first = create([workout('2026-09-01', { ...en, goal: old, sets: full })], ex, en);
  assert.deepEqual(first.amounts, [40, 40]);
  assert.ok(!first.scheme.includes('20–30'));
  const days = ['2026-09-12', '2026-09-19'].map(day => workout(day,{ ...en, goal:{ ...first, confirmed:true }, sets:full }));
  assert.deepEqual(create(days.slice(0,1), ex, en).amounts, [40,40]);
  const next = create(days, ex, en);
  assert.deepEqual(next.amounts, [42,40]);
  assert.equal(nextGoalQuantity({ ...en, goal:next, sets: [timed(40,'L'),timed(40,'R')] }), 42);
  assert.equal(nextGoalQuantity({ ...en, goal:next, sets: [timed(42,'L'),timed(40,'R')] }), 40);
  assert.equal(formatNextGoalSet({ ...en, goal: next, sets: [timed(42,'L'),timed(40,'L'),timed(42,'R')] }), '40 s · Rechts · Satz 2/2');
  assert.equal(getGoalProgress({ ...en, goal:first, sets:full.map(s => ({...s, comment:'L'})) }).complete, false);
  assert.deepEqual(old.amounts,[30,30]);
});

test('warmup-only sessions do not break reserve confirmations', () => {
  const warm = workout('2026-09-15', { ...entry, goal: starting(), sets: [set(20, 8, { setType: 'warmup' })] });
  const atCeiling = day => done(day, { amounts: [9, 9] });
  assert.equal(create([atCeiling('2026-09-12'), warm]).load, 42);
});

test('two recorded work sets below the goal finish the prescription without granting reserve', () => {
  const goal = { ...starting(), amounts: [8, 7] };
  const warm = set(20, 8, { setType: 'warmup' });
  const partial = { goal, sets: [warm, set(40, 7)] };
  assert.equal(formatNextGoalSet(partial), '40 kg × 8 Wdh.');
  const miss = { goal, sets: [...partial.sets, set(40, 7)] };
  assert.equal(formatNextGoalSet(miss), 'Arbeitssätze erledigt · Ziel verfehlt');
  assert.equal(getGoalProgress(miss).complete, false);
  assert.equal(formatNextGoalSet({ goal, sets: [set(40, 7), set(30, 8)] }), 'Arbeitssätze erledigt · Ziel verfehlt');
  assert.equal(formatNextGoalSet({ goal, sets: [warm, set(40, 7), set(40, 8)] }), 'Ziel erreicht ✓');
});

test('warmups, invalid or wrong loads, and repetitions above one target cannot fill two targets', () => {
  const goal = { ...starting(), amounts: [7, 6] };
  const sets = [set(40, 6), set(40, 12, { setType: 'warmup' }), set(40, 10, { comment: 'WU' }),
    set(40, 11, { invalid: true }), set(20, 20), set(60, 12)];
  assert.deepEqual(getGoalProgress({ goal, sets }), { achieved: 1, total: 2, percent: 46, complete: false });
  assert.equal(nextGoalQuantity({ goal, sets }), 7);
  assert.equal(nextGoalQuantity({ goal, sets: [set(40, 7)] }), 6);
  assert.equal(getGoalProgress({ goal, sets: [...sets, set(40, 30)] }).complete, true);
});

test('paired total load, bodyweight assistance, and bilateral timed goals use their own units', () => {
  const paired = { ...starting(), mode: 'paired' };
  assert.match(formatWorkoutGoal(paired), /2 × 20 kg/);
  assert.equal(getGoalProgress({ goal: paired, sets: [set(40, 6), set(40, 6, { weightMode: 'paired' })] }).achieved, 1);
  const bw = { ...starting(), mode: 'bodyweight', factor: 0.4, load: 0 };
  assert.equal(getGoalProgress({ goal: bw, sets: [37, 39].map(weight => set(weight, 6,
    { weightMode: 'bodyweight', addedWeight: 0, bodyweightFactor: 0.4 })) }).complete, true);
  const hold = { ...starting(), duration: true, mode: 'none', load: 0, amounts: [20, 20], perSide: true };
  const timed = (comment) => set(0, 0, { weightMode: 'none', measurementType: 'duration', durationSeconds: 20, comment });
  assert.equal(getGoalProgress({ goal: hold, sets: Array(4).fill(timed('R')) }).percent, 50);
  assert.equal(getGoalProgress({ goal: hold, sets: Array(4).fill(timed('')) }).complete, true);
});

test('export roundtrip retains frozen goals and discards a malformed goal independently of recorded sets', () => {
  const frozen = done('2026-09-19');
  const broken = done('2026-09-12', { amounts: 'invalid' });
  const backup = createBackupPayload({ exercises: [exercise], workouts: [frozen, broken] });
  const loaded = parseBackupPayload(JSON.stringify(backup));
  assert.deepEqual(loaded.workouts[0].exercises[0].goal, frozen.exercises[0].goal);
  assert.equal(loaded.workouts[1].exercises[0].goal, undefined);
  assert.equal(loaded.workouts[1].exercises[0].sets.length, 2);
});

test('earned reps advance from actual comparable sets, including reversed order and capped excess', () => {
  const next = (reps, amounts, ex = exercise, extra = [], confirmed = true) => {
    const goal = { ...create([], ex), load: 40, amounts, confirmed };
    const sets = [...extra, ...reps.map(r => set(40, r, goal.mode === 'paired' ? { weightMode: 'paired' } : {}))];
    const w = workout('2026-09-10', { ...entry, sets, goal });
    const original = structuredClone(w);
    const result = create([w], ex);
    assert.deepEqual(w, original);
    return [result.load, result.amounts];
  };
  assert.deepEqual(next([8, 7], [7, 7]), [40, [8, 8]]);
  assert.deepEqual(next([7, 8], [7, 7]), [40, [8, 8]]);
  assert.deepEqual(next([12, 7], [7, 7]), [40, [9, 8]]);
  assert.deepEqual(next([9, 9], [9, 8]), [42, [7, 7]]);
  assert.deepEqual(next([9, 10], [9, 8], { ...exercise, settings: { loadType: 'paired' },
    guidedProgression: { weightStep: 4 } }), [44, [7, 7]]);
  assert.deepEqual(next([9, 10], [9, 8], exercise, [], false), [40, [9, 8]]);
  assert.deepEqual(next([9, 6], [8, 7]), [40, [8, 7]]);
  assert.deepEqual(next([7, 7], [7, 7], exercise, [
    set(40, 10, { setType: 'warmup' }), set(42, 12), set(40, 15, { invalid: true }),
    set(40, 9, { comparisonUncertain: true }), set(40, 9, { variantKey: 'other' }),
  ]), [40, [8, 7]]);
  assert.deepEqual(next([9, 9], [7, 7], { ...exercise, guidedProgression: { confirmations: 2 } }), [40, [7, 7]]);
  assert.deepEqual(next([9, 9], [7, 7], { ...exercise, guidedProgression: { progressAllSets: true } }), [40, [8, 8]]);
});

test('only the first Face Pull warmup is inferred, preserving explicit plans and unrelated exercises', () => {
  const face = { ...exercise, name: 'Face Pull - Außenrotation' };
  const warmup = (w) => set(w, 6, { setType: 'warmup' });
  const history = [workout('2026-09-12', { ...entry, sets: [warmup(10), warmup(15), set(20, 10), set(20, 9)] })];
  const inferred = create(history, face);
  assert.deepEqual(inferred.warmups, [{ load: 10, reps: 6 }]);
  assert.equal(nextWarmup({ goal: inferred, sets: [warmup(10)] }), null);
  assert.equal(create(history).warmups.length, 2);
  const warmupPlan = { mode: 'normal', variantKey: '', sets: [{ load: 5, reps: 8 }, { load: 12, reps: 4 }] };
  assert.deepEqual(create(history, { ...face, warmupPlan }).warmups, warmupPlan.sets);
});

test('guided previews use the same schemes as newly created goals without overwriting free templates', () => {
  const side = { id: 'side', name: 'Side Plank', settings: { loadType: 'none', measurementType: 'duration' } };
  const list = [exercise, side];
  const templates = [{ exerciseTemplates: [
    { exerciseId: 'row', repScheme: '2 × 8–12 · Pause 2 Min.' },
    { exerciseId: 'side', repScheme: '2 × 20–30 Sek. je Seite · mit Reserve' },
  ] }];
  const before = structuredClone(templates);
  const preview = guidedTemplates(templates, list)[0].exerciseTemplates;
  assert.equal(preview[0].repScheme, '2 × 7–9 · Pause 2 Min.');
  assert.equal(preview[1].repScheme, '2 Haltesätze je Seite · mit Reserve');
  for (const [i, slot] of templates[0].exerciseTemplates.entries()) {
    assert.equal(preview[i].repScheme, create([], list[i], { ...slot, targetRepScheme: slot.repScheme }).scheme);
  }
  assert.deepEqual(templates, before);
});

test('each timed side has a stable label and its own round after restart, deletion or a short hold', () => {
  const goal = { ...starting(), duration: true, mode: 'none', load: 0, perSide: true, min: 1, max: 60, amounts: [32.5, 30] };
  const current = { ...entry, goal, sets: [] };
  const hold = (side, durationSeconds, comment = '') => ({ measurementType: 'duration', weightMode: 'none', weight: 0,
    reps: 0, side, durationSeconds, comment });
  for (const [side, round, seconds] of [['right', 1, 32.5], ['left', 1, 32.5], ['right', 2, 30], ['left', 2, 30]]) {
    const plan = timedSidePlan(current);
    const choice = !current.sets.length ? plan.sides[1] : plan.next;
    assert.deepEqual([choice.side, choice.round, choice.seconds], [side, round, seconds]);
    current.sets.push(hold(side, seconds));
  }
  const result = parseBackupPayload(JSON.stringify(createBackupPayload({ exercises: [exercise], workouts: [workout('2026-09-20', current)] })));
  const restored = result.workouts[0].exercises[0];
  assert.deepEqual(restored.sets.map(s => s.side), ['right', 'left', 'right', 'left']);
  assert.equal(formatSetSummary(restored.sets[0]), '32,5 s · Rechts');
  assert.equal(getGoalProgress(restored).complete, true);
  assert.equal(timedSidePlan(restored).next.finished, true);
  restored.sets.pop();
  assert.equal(timedSidePlan(restored).next.side, 'left');
  const short = { ...current, sets: [hold('left', 10, 'Rechts war leichter'), hold('right', 32.5)] };
  assert.equal(timedSidePlan(short).next.seconds, 30);
  assert.equal(getGoalProgress({ ...short, sets: [...short.sets, hold('left', 30), hold('right', 30)] }).complete, false);
  assert.equal(timedSidePlan({ ...current, sets: [hold(undefined, 32.5, 'R')] }).next.side, 'left');
});
