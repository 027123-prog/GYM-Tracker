import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateMuscleLoad, muscleLoadColor, MUSCLE_LOAD_DEFAULTS } from '../src/utils/muscleLoad.js';
import { muscleColorStrength } from '../src/utils/muscleLoadColor.js';
import { createAppMuscleMapping } from '../src/utils/muscleAssignments.js';

const NOW = '2026-11-15T12:00:00Z';
const assignment = { exerciseId: 'press', status: 'draft_assigned', primary: ['chest'], secondary: ['triceps'], stabilizers: [] };
const mapping = { groups: { chest: 'Chest', triceps: 'Triceps', calves: 'Calves' }, entries: [assignment] };
const set = (weight = 40, reps = 8, extra = {}) => ({ weight, reps, weightMode: 'normal', ...extra });
const workout = (id, date, sets = [set()], entry = {}) => ({
  id, date, completedAt: date, exercises: [{ exerciseId: 'press', sets, ...entry }],
});
const run = (workouts, extra = {}) => calculateMuscleLoad({ workouts, mapping, now: NOW, ...extra });
const targetScore = (result, id = 'target') => result.sessions.find(item => item.workoutId === id).sets[0];
const ref = (weight) => [workout('ref1', '2026-11-01', [set(weight), set(weight)]), workout('ref2', '2026-11-08', [set(weight), set(weight)])];

test('40 kg at the same reps contributes less against higher prior personal capacity', () => {
  const target = workout('target', '2026-11-14');
  const earlierCapacity = targetScore(run([...ref(42.5), target]));
  const strongerCapacity = targetScore(run([...ref(55), target]));
  assert.ok(earlierCapacity.contribution > strongerCapacity.contribution);
  assert.ok(earlierCapacity.relativeLoad > strongerCapacity.relativeLoad);
  assert.deepEqual(strongerCapacity.reference.workoutIds, ['ref1', 'ref2']);
});

test('same reference gives monotone reps and sets with diminishing color gain', () => {
  const evaluate = (sets) => run([...ref(50), workout('target', '2026-11-15', sets)]);
  assert.ok(targetScore(evaluate([set(40, 12)])).contribution > targetScore(evaluate([set(40, 8)])).contribution);
  const one = evaluate([set()]).muscles.chest.intensity;
  const two = evaluate([set(), set()]).muscles.chest.intensity;
  const three = evaluate([set(), set(), set()]).muscles.chest.intensity;
  assert.ok(one < two && two < three && three < 1);
  assert.ok(three - two < two - one);
});

test('future PRs and reversed input ordering never change the historical score', () => {
  const previous = [...ref(42.5), workout('target', '2026-11-10')];
  const before = targetScore(run(previous));
  const after = targetScore(run([...previous, workout('new-record', '2026-11-14', [set(80)])].reverse()));
  assert.deepEqual(after, before);
});

test('references exclude the current workout and all same-day sessions', () => {
  const result = run([workout('b', '2026-11-14T15:00:00Z'), workout('a', '2026-11-14T10:00:00Z', [set(90)])]);
  for (const session of result.sessions) assert.equal(session.sets[0].reference, null);
});

test('references expire after long pauses and use at most the last five prior workouts', () => {
  const workouts = Array.from({ length: 7 }, (_, i) => workout(`r${i}`, `2026-11-0${i + 1}`, [set(50), set(50)]));
  const result = run([...workouts, workout('target', '2026-11-14')]);
  assert.deepEqual(targetScore(result).reference.workoutIds, ['r2', 'r3', 'r4', 'r5', 'r6']);
  assert.equal(targetScore(run([workout('old', '2026-06-01'), workout('target', '2026-11-14')])).reference, null);
});

test('a lone extreme high value cannot set the reference of a multi-set session', () => {
  const result = run([workout('r', '2026-11-01', [set(50), set(50), set(1000)]), workout('target', '2026-11-14')]);
  const reference = targetScore(result).reference;
  assert.ok(reference.value < 100);
});

test('different exercise IDs, variants, modes and bodyweight factors stay separate', () => {
  const additional = { ...assignment, exerciseId: 'another-machine' };
  const variations = [
    workout('a', '2026-11-01', [set(90)], { exerciseId: 'another-machine' }),
    workout('b', '2026-11-02', [set(90)], { variantKey: 'different-grip' }),
    workout('c', '2026-11-03', [set(90, 8, { weightMode: 'paired' })]),
  ];
  const result = run([...variations, workout('target', '2026-11-14')], { mapping: { ...mapping, entries: [assignment, additional] } });
  assert.equal(targetScore(result).reference, null);
  const body = (factor) => set(40, 8, { weightMode: 'bodyweight', bodyWeight: 80, bodyweightFactor: factor, addedWeight: 0 });
  const changed = run([workout('r', '2026-11-01', [body(0.5)]), workout('target', '2026-11-14', [body(1)])]);
  assert.equal(targetScore(changed).reference, null);
});

test('paired loads remain stored total loads and explicit bodyweight assistance uses effective load', () => {
  const paired = targetScore(run([workout('target', '2026-11-14', [set(40, 8, { weightMode: 'paired', weightInput: '2x20' })])]));
  assert.equal(paired.weight, 40);
  const assisted = targetScore(run([workout('target', '2026-11-14', [set(60, 8, { weightMode: 'bodyweight', bodyWeight: 80, bodyweightFactor: 1, addedWeight: -20 })])]));
  assert.equal(assisted.weight, 60);
});

test('legacy loads with a changed current mode retain baseline but cannot establish a reference', () => {
  const legacy = set(40, 8, { weightMode: undefined });
  const result = run([workout('r', '2026-11-01', [legacy]), workout('target', '2026-11-14', [legacy])], {
    exercises: [{ id: 'press', settings: { loadType: 'paired' } }],
  });
  const score = targetScore(result);
  assert.equal(score.reference, null);
  assert.ok(score.warnings.includes('current_and_historical_load_modes_differ'));
  assert.ok(score.contribution > 0 && score.confidence <= 0.15);
});

test('seconds and weightless repetitions contribute without invented weights or repetitions', () => {
  const seconds = (durationSeconds) => set(0, 0, { weightMode: 'none', measurementType: 'duration', durationSeconds });
  const result = run([workout('r', '2026-11-01', [seconds(30), seconds(30)]), workout('target', '2026-11-14', [seconds(45)])]);
  const score = targetScore(result);
  assert.equal(score.measurement, 'duration');
  assert.equal(score.relativeQuantity, 1.5);
  assert.ok(score.contribution > 0);
  const reps = targetScore(run([workout('target', '2026-11-14', [set(0, 8, { weightMode: 'none' })])]));
  assert.equal(reps.weight, 0);
  assert.ok(reps.contribution > 0);
});

test('weighted duration handles more time and more load as distinct factors', () => {
  const seconds = (weight, durationSeconds) => set(weight, 0, { measurementType: 'duration', durationSeconds });
  const prior = workout('r', '2026-11-01', [seconds(20, 30), seconds(20, 30)]);
  const evaluate = (weight, duration) => targetScore(run([prior, workout('target', '2026-11-14', [seconds(weight, duration)])])).contribution;
  assert.ok(evaluate(20, 45) > evaluate(20, 30));
  assert.ok(evaluate(25, 30) > evaluate(20, 30));
});

test('an unknown machine base load receives a cautious nonzero baseline', () => {
  const zero = targetScore(run([workout('target', '2026-11-14', [set(0)])]));
  const loaded = targetScore(run([workout('target', '2026-11-14', [set(20)])]));
  assert.ok(zero.contribution > 0 && zero.contribution < loaded.contribution);
  assert.ok(zero.warnings.includes('zero_external_load'));
});

test('unclear assistance conventions are excluded and uncertain variants establish no reference', () => {
  const custom = { ...mapping, entries: [{ ...assignment, analysis: { unclearLegacyLoad: true } }] };
  const excluded = run([workout('w', '2026-11-14', [set(40, 8, { weightMode: undefined })])], { mapping: custom });
  assert.equal(excluded.diagnostics[0].reason, 'unclear_legacy_load');
  const uncertain = { ...mapping, entries: [{ ...assignment, analysis: { comparisonUncertain: true } }] };
  const result = run([...ref(50), workout('target', '2026-11-14')], { mapping: uncertain });
  assert.equal(targetScore(result).reference, null);
  assert.ok(targetScore(result).warnings.includes('comparison_uncertain'));
});

test('known timer exercises never interpret legacy kg x 1 as seconds', () => {
  const result = run([workout('target', '2026-11-14', [set(93, 1)])], { exercises: [{ id: 'press', settings: { measurementType: 'duration' } }] });
  assert.equal(result.sessions[0].sets.length, 0);
  assert.equal(result.diagnostics[0].reason, 'missing_duration');
});

test('high repetitions and one-rep sets never use the 3–12 repetition index', () => {
  for (const reps of [1, 20]) {
    const result = run([workout('r', '2026-11-01', [set(40, reps), set(40, reps)]), workout('target', '2026-11-14', [set(35, reps)])]);
    assert.equal(targetScore(result).reference.method, 'same_repetitions');
  }
});

test('training age only decreases color and old history remains distinct from no history', () => {
  const workouts = [workout('w', '2026-11-01T12:00:00Z')];
  const colors = [1, 2, 5, 10, 15].map(day => run(workouts, { now: `2026-11-${String(day + 1).padStart(2, '0')}T12:00:00Z` }).muscles.chest.intensity);
  for (let i = 1; i < colors.length; i++) assert.ok(colors[i] <= colors[i - 1]);
  assert.ok(colors[1] < colors[0] && colors[2] < colors[1]);
  const old = run(workouts, { now: '2026-11-20T12:00:00Z' });
  assert.equal(old.muscles.chest.status, 'older_history');
  assert.equal(old.muscles.chest.intensity, 0);
  assert.equal(old.muscles.calves.status, 'no_history');
});

test('yesterday heavy can contribute more than today light', () => {
  const prior = ref(50);
  const heavy = run([...prior, workout('target', '2026-11-14', [set(50), set(50)])]).muscles.chest.rawLoad;
  const light = run([...prior, workout('target', '2026-11-15', [set(10), set(10)])]).muscles.chest.rawLoad;
  assert.ok(heavy > light);
});

test('actual training date survives late completion and edit timestamps', () => {
  const w = workout('w', '2026-10-01');
  w.completedAt = NOW;
  w.updatedAt = NOW;
  const result = run([w]);
  assert.equal(result.muscles.chest.intensity, 0);
  assert.equal(result.muscles.chest.lastTrainedDate, '2026-10-01');
  const invalid = { ...w, date: '2026-02-30' };
  assert.equal(run([invalid]).sessions.length, 0);
  assert.equal(run([{ ...invalid, date: '' }]).sessions[0].dateSource, 'completion_fallback');
});

test('date-only ages use local calendar days across DST and future dates stay excluded', () => {
  const result = run([workout('dst', '2026-10-25')], { now: '2026-10-26T00:30:00+01:00' });
  assert.equal(result.sessions[0].ageDays, 1);
  assert.equal(run([workout('future', '2026-11-16')]).sessions.length, 0);
  assert.equal(run([workout('future-completion', '2026-11-01'), { ...workout('x', '2026-11-01'), completedAt: '2026-11-16' }]).sessions.length, 1);
});

test('empty drafts, skipped, invalid and explicitly warmup sets do not contribute', () => {
  const result = run([
    { ...workout('draft', '2026-11-14', []), completedAt: null },
    workout('skip', '2026-11-14', [set()], { skipped: true }),
    workout('invalid', '2026-11-14', [set(40, 0), set(40, 8, { invalid: true }), set(40, 8, { setType: 'warmup' })]),
  ]);
  assert.equal(result.muscles.chest.intensity, 0);
  assert.equal(result.sessions.flatMap(item => item.sets).length, 0);
});

test('saved running sets update muscle colors after saving, editing and deleting; completion does not double count', () => {
  const running = { ...workout('running', '2026-11-15', []), completedAt: null };
  const calculate = () => run([...ref(50), running]);
  const empty = calculate().muscles.chest.rawLoad;
  running.exercises[0].sets.push(set(40, 8, { id: 'saved' }));
  const first = calculate();
  assert.ok(first.muscles.chest.rawLoad > empty);
  assert.equal(first.sessions.at(-1).isInProgress, true);
  assert.deepEqual(first.sessions.at(-1).sets[0].reference.workoutIds, ['ref1', 'ref2']);
  running.exercises[0].sets[0].reps = 12;
  const edited = calculate().muscles.chest.rawLoad;
  assert.ok(edited > first.muscles.chest.rawLoad);
  running.completedAt = NOW;
  assert.equal(calculate().muscles.chest.rawLoad, edited);
  running.exercises[0].sets = [];
  assert.equal(calculate().muscles.chest.rawLoad, empty);
});

test('unfinished sessions contribute exposure but never establish a later reference', () => {
  const unfinished = { ...workout('unfinished', '2026-11-13', [set(90)]), completedAt: null };
  const result = run([unfinished, workout('target', '2026-11-14')]);
  assert.ok(result.sessions[0].sets[0].contribution > 0);
  assert.equal(targetScore(result).reference, null);
  const invalid = { ...unfinished, date: 'invalid' };
  assert.equal(run([invalid]).muscles.chest.rawLoad, 0);
  assert.equal(run([{ ...unfinished, date: '2026-11-16' }]).muscles.chest.rawLoad, 0);
});

test('duplicate muscle roles, set IDs and workout IDs never inflate the result', () => {
  const w = workout('w', '2026-11-14', [set(40, 8, { id: 's' })]);
  const clean = run([w]);
  const duplicated = structuredClone(w);
  duplicated.exercises.push(structuredClone(duplicated.exercises[0]));
  const result = run([duplicated, duplicated], { mapping: { ...mapping, entries: [{ ...assignment, secondary: ['chest', 'triceps'] }] } });
  assert.equal(result.muscles.chest.rawLoad, clean.muscles.chest.rawLoad);
  assert.equal(clean.muscles.triceps.rawLoad, clean.muscles.chest.rawLoad * MUSCLE_LOAD_DEFAULTS.roleWeights.secondary);
  assert.equal(result.sessions.length, 1);
});

test('tentative mappings and future-only variants are not applied to unverified history', () => {
  const tentative = { ...mapping, entries: [{ ...assignment, status: 'tentative_variant' }] };
  assert.equal(run([workout('w', '2026-11-14')], { mapping: tentative }).diagnostics[0].reason, 'unresolved_mapping');
  const scoped = { ...mapping, entries: [{ ...assignment, variantDetails: { applyToPriorWorkouts: false, variantKey: 'from_floor' } }] };
  const result = run([workout('old', '2026-11-10'), workout('new', '2026-11-14', [set()], { variantKey: 'from_floor' })], { mapping: scoped });
  assert.equal(result.sessions[0].sets.length, 0);
  assert.equal(result.sessions[1].sets.length, 1);
  assert.equal(result.sessions[1].sets[0].reference, null);
});

test('structured effort affects the estimate; comments do not fabricate effort', () => {
  const evaluate = (extra) => targetScore(run([...ref(50), workout('target', '2026-11-14', [set(40, 8, extra)])]));
  assert.ok(evaluate({ rir: 0 }).contribution > evaluate({ rir: 5 }).contribution);
  assert.equal(evaluate({ comment: 'very hard, zero reserve' }).effortFactor, 1);
  assert.equal(evaluate({ rir: '0' }).effortFactor, 1);
});

test('calculation leaves source data untouched and validates configuration', () => {
  const input = { workouts: ref(50), mapping, now: NOW };
  const before = structuredClone(input);
  const a = calculateMuscleLoad(input);
  assert.deepEqual(input, before);
  assert.deepEqual(calculateMuscleLoad(input), a);
  assert.throws(() => run([], { options: { halfLifeHours: 0 } }));
  assert.throws(() => run([], { now: 'invalid' }));
  assert.equal(muscleLoadColor(0), '#d4dadd');
  assert.equal(muscleLoadColor(1), '#b50b12');
});

test('two rest days substantially fade a substantial session without claiming everyone is recovered', () => {
  const start = Date.parse('2026-11-15T12:00:00Z');
  const workouts = [workout('w', new Date(start).toISOString(), Array.from({length:6}, () => set(50)))];
  const timeline = [0,12,24,48,72,120].map(hours => calculateMuscleLoad({workouts,mapping,now:new Date(start+hours*3600000)}).muscles.chest);
  assert(timeline[0].displayIntensity > 0.5, 'fresh substantial direct training is visible');
  assert(timeline[3].displayIntensity < timeline[0].displayIntensity * 0.4, '48 h does not still look fresh');
  assert(timeline[3].displayIntensity > 0, 'rest is not forced to an identical neutral result for every dose');
  for(let i=1;i<timeline.length;i++) assert(timeline[i].displayIntensity <= timeline[i-1].displayIntensity);
  assert.equal(timeline.at(-1).displayIntensity,0);
});

test('light assistance and bracing do not paint the whole body like direct work', () => {
  const custom={groups:{chest:'Chest',triceps:'Triceps',calves:'Calves'},entries:[{...assignment,stabilizers:['calves']}]};
  const muscles=run([workout('w',NOW,[set(50),set(50),set(50),set(50)])],{mapping:custom}).muscles;
  assert(muscles.chest.displayIntensity > muscles.triceps.displayIntensity);
  assert(muscles.triceps.displayIntensity > muscles.calves.displayIntensity);
  assert(muscles.calves.displayIntensity < 0.05);
});

test('explicit warm-up notes are excluded, while vague effort and symptom comments remain unclassified', () => {
  const comments=['WU','WU 20 kg','Warm-up','Warmup: 5 Wdh.','Aufwärmen','Aufwärmsatz'];
  const warmups=comments.map((comment,i)=>set(30,8,{id:`warm${i}`,comment}));
  const result=run([workout('w',NOW,[...warmups,set(40,8,{comment:'Leichtes Ziehen im Rücken'}),set(40,8,{comment:'leicht'})])]);
  assert.equal(result.sessions[0].sets.length,2);
  assert.equal(result.diagnostics.filter(item=>item.reason==='explicit_warmup_note').length,comments.length);
  assert(result.sessions[0].sets.every(item=>item.effortFactor===1));
});

test('the quiet color zone suppresses tiny stale signals and palette strength is monotone', () => {
  assert.equal(muscleLoadColor(0.04),muscleLoadColor(0));
  assert.equal(muscleColorStrength(Number.NaN),0);
  assert.equal(muscleColorStrength(-1),0);
  assert.equal(muscleColorStrength(2),1);
  let previous=0;
  for(let i=0;i<=100;i++) {
    const current=muscleColorStrength(i/100);
    assert(current>=previous);
    previous=current;
  }
  assert(muscleColorStrength(0.2)<0.15, 'small residuals are not gamma-amplified');
});

test('a recorded floor deadlift contributes upper trapezius load with weaker color than the primary muscles', () => {
  const exercises = [{ id: 'deadlift', name: 'Kreuzheben', settings: { loadType: 'normal' } }];
  const recorded = { id: 'today', date: NOW, completedAt: NOW, exercises: [{ exerciseId: 'deadlift', variantKey: 'floor_reset',
    sets: [set(60, 8, { id: 's1' }), set(60, 8, { id: 's2' })] }] };
  const original = structuredClone(recorded);
  const result = calculateMuscleLoad({ exercises, workouts: [recorded], mapping: createAppMuscleMapping(exercises), now: NOW });
  assert.ok(result.muscles.upper_traps.rawLoad > 0);
  assert.notEqual(result.muscles.upper_traps.color, muscleLoadColor(0));
  assert.ok(result.muscles.upper_traps.displayIntensity < result.muscles.glutes.displayIntensity);
  assert.deepEqual(recorded, original);
  const unresolved = structuredClone(recorded);
  delete unresolved.exercises[0].variantKey;
  assert.equal(calculateMuscleLoad({ exercises, workouts: [unresolved], mapping: createAppMuscleMapping(exercises), now: NOW }).muscles.upper_traps.rawLoad, 0);
});

test('floor pulls keep both thighs visible the next morning, below direct work and above light assistance', () => {
  const exercises = [{ id: 'press', name: 'Kreuzheben' }];
  const mapping = createAppMuscleMapping(exercises);
  const entry = { variantKey: 'floor_reset' };
  const prior = workout('prior', '2026-11-02T18:00:00Z', [set(80, 6), set(80, 6)], entry);
  const today = workout('today', '2026-11-14T18:00:00Z', [
    set(40, 8, { setType: 'warmup' }), set(80, 7), set(80, 6),
  ], entry);
  const { muscles, sessions } = run([prior, today], { exercises, mapping });
  assert.equal(sessions.at(-1).sets.length, 2);
  for (const id of ['hamstrings', 'quads']) {
    assert.ok(muscles[id].displayIntensity > 0.12, id);
    assert.ok(muscles[id].displayIntensity < muscles.glutes.displayIntensity);
    assert.ok(muscles[id].displayIntensity > muscles.adductors.displayIntensity);
  }
  assert.equal(muscles.calves.color, muscleLoadColor(0));
  const old = run([prior, today], { exercises, mapping, now: '2026-11-19T20:00:00Z' });
  assert.equal(old.muscles.hamstrings.color, muscleLoadColor(0));
});

test('the symmetric map averages separately timed sides without altering the logged durations or repetition sets', () => {
  const seconds = (durationSeconds, side) => set(0, 0, { weightMode: 'none', measurementType: 'duration', durationSeconds, side });
  const holds = [seconds(35, 'left'), seconds(35, 'right'), seconds(30), seconds(30)];
  const exercises = [{ id: 'press', name: 'Side Plank' }];
  const calculate = (sets, goal) => run([workout('today', NOW, sets, { goal })],
    { exercises, mapping: createAppMuscleMapping(exercises) });
  const together = calculate([seconds(35), seconds(30)], { duration: true, perSide: false });
  for (const goal of [{ duration: true, perSide: true }, undefined]) {
    const separate = calculate(holds, goal);
    assert.deepEqual(separate.sessions[0].sets.map(s => s.quantity), [35, 35, 30, 30]);
    assert.equal(separate.muscles.obliques.rawLoad, together.muscles.obliques.rawLoad);
    assert.equal(separate.muscles.hip_abductors.rawLoad, together.muscles.hip_abductors.rawLoad);
    assert.equal(calculate([seconds(35)], goal).muscles.obliques.rawLoad, together.sessions[0].sets[0].contribution / 2);
  }
  for (const perSide of [true, false]) {
    const result = run([workout('today', NOW, [set()], { goal: { duration: false, perSide } })]);
    assert.equal(result.muscles.chest.rawLoad, run([workout('today', NOW)]).muscles.chest.rawLoad);
  }
});

test('the final steps into full red are softer on the shared dashboard palette while neutral residuals stay quiet', () => {
  const old = value => Math.max(0, (value - 0.08) / 0.92) ** 1.25;
  const newGap = muscleColorStrength(1) - muscleColorStrength(0.9);
  const oldGap = old(1) - old(0.9);
  assert.ok(newGap < oldGap * 0.6);
  assert.equal(muscleColorStrength(0.08), 0);
  assert.equal(muscleColorStrength(1), 1);
  assert.ok(muscleColorStrength(0.2) < 0.15);
});
