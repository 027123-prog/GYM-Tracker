import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExerciseMuscleProfile, chooseExerciseMuscleView, muscleFocusView, normalizeExerciseLibraryLayout } from '../src/utils/exerciseMuscleProfile.js';
import { MUSCLE_VIEW_ASSET_REVISION, MUSCLE_VIEW_VISIBILITY } from '../src/data/muscleViewVisibility.js';
import { DIEGO_ASSET_REVISION } from '../src/data/diegoAnatomy.js';
import { muscleLoadColor } from '../src/utils/muscleLoadColor.js';
import { createAppMuscleMapping } from '../src/utils/muscleAssignments.js';
import { calculateMuscleLoad, MUSCLE_LOAD_DEFAULTS } from '../src/utils/muscleLoad.js';
import { EXERCISE_MUSCLE_RULES } from '../src/data/exerciseMuscles.js';

test('all catalogue aliases use the same muscle weights on the figure and the exercise page', () => {
  const date = '2026-10-10';
  for (const rule of EXERCISE_MUSCLE_RULES) {
    if (rule.status !== 'draft_assigned') continue;
    for (const id of rule.strongSecondary ?? []) assert.ok(rule.secondary.includes(id), rule.names[0]);
    for (const name of rule.names) {
      const exercise = { id: 'e', name };
      const mapping = createAppMuscleMapping([exercise]);
      assert.equal(mapping.entries[0].ruleKey, rule.names[0]);
      const { rows } = buildExerciseMuscleProfile(exercise);
      const entry = { exerciseId: 'e', variantKey: rule.variantDetails?.variantKey,
        sets: [{ weightMode: 'none', weight: 0, measurementType: 'duration', durationSeconds: 30 }] };
      const workouts = [{ id: 'w', date, completedAt: date, exercises: [entry] }];
      const { muscles, sessions } = calculateMuscleLoad({ workouts, mapping, now: date });
      assert.ok(rows.length && sessions[0].sets.length, name);
      const unit = sessions[0].sets[0].contribution;
      const visible = Object.values(muscles).filter(m => m.id !== 'chest' && m.rawLoad > 0);
      assert.equal(visible.length, rows.length, name);
      for (const row of rows) assert.equal(muscles[row.id].rawLoad, unit * row.weight, name);
    }
  }
});

test('strong assistance follows the automatic floor-pull catalogue identity only', () => {
  const prior = { ruleSource: 'catalogue', ruleKey: 'Kreuzheben', ruleRevision: 4, status: 'draft_assigned',
    primary: ['glutes', 'spinal_erectors'], secondary: ['quads', 'hamstrings', 'adductors', 'upper_traps'],
    stabilizers: ['upper_back', 'lats', 'abs', 'obliques', 'forearm_flexors'] };
  const row = (name, muscleAssignment) => buildExerciseMuscleProfile({ name, muscleAssignment }).rows.find(r => r.id === 'hamstrings');
  const hamstrings = row('My renamed lift', prior);
  assert.equal(hamstrings.role, 'secondary');
  assert.equal(hamstrings.strengthLabel, 'Stark');
  assert.equal(hamstrings.weight, MUSCLE_LOAD_DEFAULTS.roleWeights.strongSecondary);
  assert.ok(hamstrings.weight < row('Beinbeuger liegend').weight);
  assert.ok(hamstrings.weight > row('Hip Thrust – Maschine').weight);
  assert.ok(row('Hip Thrust – Maschine').weight > row('Kniebeugen').weight);
  assert.equal(row('Kreuzheben', { ...prior, status: 'confirmed' }).weight, MUSCLE_LOAD_DEFAULTS.roleWeights.secondary);
  assert.equal(row('Kreuzheben', { ...prior, ruleSource: 'custom' }).weight, MUSCLE_LOAD_DEFAULTS.roleWeights.secondary);
});

test('exercise profiles show primary work, assistance and visible light stabilization in descending order', () => {
  const profile = buildExerciseMuscleProfile({ name: 'Kniebeuge - Langhantel' });
  assert.equal(profile.status, 'assigned');
  assert.equal(profile.rows.find(row => row.id === 'quads').weight, 1);
  assert.equal(profile.rows.find(row => row.id === 'adductors').weight, 0.35);
  const stabilizer = profile.rows.find(row => row.id === 'spinal_erectors');
  assert.equal(stabilizer.roleLabel, 'Stabilisierung');
  assert.equal(stabilizer.strengthLabel, 'Leicht');
  assert.notEqual(stabilizer.color, muscleLoadColor(0));
  assert.ok(profile.rows.every((row, index) => !index || profile.rows[index - 1].weight >= row.weight));
  for (const row of profile.rows) assert.equal(profile.muscles[row.id].intensity, row.intensity);
});

test('exercise color steps are softer while actual role weights, ranking and the full primary red remain unchanged', () => {
  const profile = buildExerciseMuscleProfile({ name: 'Bankdrücken - Hantel' });
  const primary = profile.rows.find(row => row.id === 'chest_middle');
  const assistance = profile.rows.find(row => row.id === 'triceps');
  const distance = (a, b) => Math.hypot(...[1, 3, 5].map(start => parseInt(a.slice(start, start + 2), 16) - parseInt(b.slice(start, start + 2), 16)));
  assert.equal(primary.color, muscleLoadColor(1));
  assert.equal(assistance.weight, 0.35);
  const oldColor = muscleLoadColor(0.18 + 0.82 * assistance.weight);
  assert.ok(distance(primary.color, assistance.color) < distance(primary.color, oldColor) * 0.75);
  assert.ok(primary.intensity > assistance.intensity);
});

test('incline and flat presses retain their distinct chest region emphasis without listing the aggregate twice', () => {
  const flat = buildExerciseMuscleProfile({ name: 'Bankdrücken - Hantel' });
  const incline = buildExerciseMuscleProfile({ name: 'schrägbankdrücken hantel' });
  assert.equal(incline.rows[0].id, 'chest_upper');
  assert.equal(flat.rows[0].id, 'chest_middle');
  assert.equal(incline.rows.find(row => row.id === 'chest_lower').weight, 0.5);
  assert.ok(!incline.rows.some(row => row.id === 'chest'));
  assert.ok(incline.rows.some(row => row.id === 'triceps'));
});

test('unresolved variants and unknown exercises remain explicitly unassigned instead of receiving invented colors', () => {
  for (const name of ['Brachio Curls', 'custom unknown movement']) {
    const profile = buildExerciseMuscleProfile({ name });
    assert.notEqual(profile.status, 'assigned');
    assert.deepEqual(profile.rows, []);
    assert.deepEqual(profile.muscles, {});
  }
  assert.equal(buildExerciseMuscleProfile({ name: 'Brachio Curls' }).status, 'tentative');
});

test('exercise profiles respect confirmed custom mappings and never alter exercises or historical values', () => {
  const exercise = { id: 'custom', name: 'Bankdrücken', settings: { loadType: 'paired' },
    weightOptions: [40], muscleAssignment: { status: 'confirmed', primary: ['lats'], secondary: ['elbow_flexors'], stabilizers: [] } };
  const snapshot = structuredClone(exercise);
  const profile = buildExerciseMuscleProfile(exercise);
  assert.deepEqual(profile.rows.map(row => row.id), ['lats', 'elbow_flexors']);
  assert.deepEqual(exercise, snapshot);
  assert.equal(buildExerciseMuscleProfile({ ...exercise, weightOptions: [100] }).rows[0].weight, 1);
});

test('an explicitly excluded mapping is not revived just because its name matches the catalogue', () => {
  const profile = buildExerciseMuscleProfile({ name: 'Kreuzheben', muscleAssignment: { status: 'unassigned', primary: [], secondary: [], stabilizers: [] } });
  assert.equal(profile.status, 'unassigned');
  assert.deepEqual(profile.muscles, {});
});

test('layout parsing preserves old graph/list URLs and supports the new body view', () => {
  assert.equal(normalizeExerciseLibraryLayout('body'), 'body');
  assert.equal(normalizeExerciseLibraryLayout('list'), 'list');
  for (const value of [null, undefined, '', 'graph', 'preview', 'unrecognized']) assert.equal(normalizeExerciseLibraryLayout(value), 'graph');
});

test('the starting side favors the most strongly involved visible muscles', () => {
  for (const name of ['Bankdrücken', 'Kniebeuge - Langhantel', 'Schulterdrücken stehend']) assert.equal(buildExerciseMuscleProfile({ name }).defaultView, 'front', name);
  for (const name of ['Kreuzheben', 'Low Row Plate', 'Latzug - Kabelzug', 'Face Pull']) assert.equal(buildExerciseMuscleProfile({ name }).defaultView, 'back', name);
  assert.equal(chooseExerciseMuscleView([{ id: 'chest_upper', weight: 1 }, { id: 'lats', weight: 0.08 }, { id: 'upper_back', weight: 0.08 }, { id: 'glutes', weight: 0.08 }]), 'front');
  assert.equal(chooseExerciseMuscleView([]), 'front');
});

test('visibility data comes from the current model and covers its surfaced training regions', () => {
  assert.equal(MUSCLE_VIEW_ASSET_REVISION, DIEGO_ASSET_REVISION);
  for (const [id, counts] of Object.entries(MUSCLE_VIEW_VISIBILITY)) {
    assert.ok(Number.isInteger(counts.front) && counts.front >= 0);
    assert.ok(Number.isInteger(counts.back) && counts.back >= 0);
    if (id !== 'chest') assert.ok(counts.front + counts.back > 0, id);
  }
  assert.ok(MUSCLE_VIEW_VISIBILITY.spinal_erectors.back > 0);
});

test('a muscle row can turn to the lumbar back, chest front or a clearer rib-cage angle', () => {
  const focus = id => muscleFocusView({ id, weight: 0.35 });
  assert.equal(focus('spinal_erectors').angle, Math.PI);
  assert.equal(focus('chest_middle').angle, 0);
  assert.equal(focus('serratus').angle, Math.PI / 4);
  assert.ok(MUSCLE_VIEW_VISIBILITY.serratus.frontOblique > MUSCLE_VIEW_VISIBILITY.serratus.front * 1.15);
});
