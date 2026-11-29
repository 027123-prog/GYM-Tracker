import { getSetRepVolume } from './setMeasurements';
import { getExerciseTabPercent, isWarmup } from './workoutGoals';

const numberFormatter = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

function sumSetVolume(sets) {
  return sets.reduce((total, set) => total + getSetRepVolume(set), 0);
}

export function getGuidedWorkoutPercent(workout, template) {
  if (!workout.guided) return null;
  const entries = getGuidedProgressEntries(workout, template);
  if (!entries.length) return null;
  const total = entries.reduce((sum, entry) => sum + (entry?.goal ? getExerciseTabPercent(entry) : 0), 0);
  return total === entries.length * 100 ? 100 : Math.min(99, Math.round(total / entries.length));
}

export function getExerciseVolumeProgress(exercise, history) {
  if (exercise.skipped) return null;

  const volumes = history.map((session) => sumSetVolume(session.sets))
    .filter((volume) => Number.isFinite(volume) && volume > 0)
    .slice(0, 6);
  if (!volumes.length) return null;

  let target = volumes[0];
  if (volumes.length >= 4) {
    const earlier = volumes.slice(1).sort((left, right) => left - right);
    const center = Math.floor(earlier.length / 2);
    const typical = earlier.length % 2 ? earlier[center] : (earlier[center - 1] + earlier[center]) / 2;
    target = volumes.find((volume) => volume >= typical * 0.6 && volume <= typical * 1.4);
    if (!target) return null;
  }

  return Math.round(sumSetVolume(exercise.sets) / target * 100);
}

const alternativeFamilies = [
  /bankdrück|bankdrueck|bench press|brustpresse|chest press/i,
  /hip[ -]?thrust/i,
  /face[ -]?pull/i,
  /rudern|\brow\b/i,
  /^(?!.*unterarm).*cru(?:nch|nsh)/i,
  /latzug|latziehen|lat[ -]?pull[ -]?down/i,
  /plank weit|wide plank/i,
  /wadenheb|calf raise/i,
  /\bdips?\b/i,
];

const reverseFly = /reverse[ -]?fl(?:y|ies)|butterfly[ -]?reverse/i;
const trapeziusRow = /(?=.*trapez)(?=.*(?:rudern|\brow\b))/i;

function areAlternatives(a, b) {
  if (a.exerciseId && a.exerciseId === b.exerciseId) return true;
  if (reverseFly.test(a.name) || reverseFly.test(b.name)) {
    return (reverseFly.test(a.name) || trapeziusRow.test(a.name))
      && (reverseFly.test(b.name) || trapeziusRow.test(b.name));
  }
  return alternativeFamilies.some(family => family.test(a.name) && family.test(b.name));
}

function hasLoggedSets(entry) {
  return entry && !entry.skipped && entry.sets?.some(set => !set.invalid);
}

function hasWorkSets(entry) {
  return entry && !entry.skipped && entry.sets?.some(set => !set.invalid && !isWarmup(set));
}

// Keep the original slots even if the library template is edited during training.
export function snapshotGuidedPlan(entries) {
  return entries.map(({ id, exerciseId, name }) => ({ entryId: id, exerciseId, name }));
}

function getGuidedPlan(workout, template) {
  if (Array.isArray(workout.guidedPlan) && workout.guidedPlan.every(slot =>
    typeof slot?.entryId === 'string' && typeof slot.name === 'string')) return workout.guidedPlan;
  const entries = workout.exercises;
  const templateEntries = template?.exerciseTemplates ?? [];
  // In older workouts only entries created from a template received its rep scheme.
  const recorded = entries.filter(entry => entry.targetRepScheme);
  if (recorded.length) {
    const blank = templateEntries.filter(item => !item.repScheme);
    return snapshotGuidedPlan(entries.filter(entry => entry.targetRepScheme
      || blank.some(item => item.exerciseId === entry.exerciseId)));
  }
  if (!templateEntries.length) return snapshotGuidedPlan(entries);
  const remaining = [...entries];
  return templateEntries.map(item => {
    const index = remaining.findIndex(entry => entry.exerciseId === item.exerciseId);
    const entry = index < 0 ? undefined : remaining.splice(index, 1)[0];
    return { entryId: entry?.id, exerciseId: item.exerciseId, name: item.name };
  });
}

export function getGuidedProgressEntries(workout, template) {
  if (!workout?.guided) return [];
  const plan = getGuidedPlan(workout, template);
  const entriesById = new Map(workout.exercises.map(entry => [entry.id, entry]));
  const slots = plan.map(slot => entriesById.get(slot.entryId) ?? null);
  const originals = new Set(slots);
  const additions = workout.exercises.filter(entry => !originals.has(entry) && hasLoggedSets(entry));
  const open = index => originals.has(slots[index]) && !hasWorkSets(slots[index]);
  // Resolve explicit choices before inferring a substitute for legacy or appended entries.
  for (const entry of additions.filter(item => item.replacesEntryId)) {
    const index = plan.findIndex(slot => slot.entryId === entry.replacesEntryId);
    if (index !== -1 && open(index)) slots[index] = entry;
  }
  for (const entry of additions.filter(item => !item.replacesEntryId)) {
    const matches = plan.filter((slot, index) => open(index) && areAlternatives(slot, entry));
    if (matches.length === 1) slots[plan.indexOf(matches[0])] = entry;
  }
  // A switch after warming up must neither erase that progress nor count the same slot twice.
  return slots.map((entry, index) => {
    const original = entriesById.get(plan[index].entryId);
    if (original === entry || !original?.goal || !hasLoggedSets(original)) return entry;
    const substitutePercent = entry?.goal ? getExerciseTabPercent(entry) : 0;
    return getExerciseTabPercent(original) > substitutePercent ? original : entry;
  });
}

export function getReplacementEntryId(workout, template, referenceEntryId, addition) {
  if (!workout.guided || !referenceEntryId) return undefined;
  const reference = workout.exercises.find(entry => entry.id === referenceEntryId);
  if (!reference || hasWorkSets(reference) || !areAlternatives(reference, addition)) return undefined;
  return getGuidedPlan(workout, template).find(slot => slot.entryId === referenceEntryId)?.entryId;
}

export function getWorkoutAlternatives(library, workout, active, history) {
  if (!workout?.guided) return [];
  const present = new Set(workout.exercises.map(entry => entry.exerciseId));
  const planExtras = new Set();
  const trained = new Set();
  for (const session of history) {
    if (!session.completedAt) continue;
    const samePlan = (workout.templateId && session.templateId === workout.templateId) || session.name === workout.name;
    for (const entry of session.exercises) {
      if (entry.skipped || !entry.sets.length) continue;
      trained.add(entry.exerciseId);
      if (samePlan) planExtras.add(entry.exerciseId);
    }
  }
  const available = library.filter(item => !item.archivedAt && !present.has(item.id));
  const similar = available.filter(item => active && trained.has(item.id) && areAlternatives(active, item));
  return [...similar, ...available.filter(item => planExtras.has(item.id) && !similar.includes(item))];
}

export function splitExerciseName(name) {
  const parts = name.match(/^(.+?)(?:\s+-\s+|\s*[–—]\s*)(.+)$/);
  return parts
    ? { mainName: parts[1].trim(), nameDetail: parts[2].trim() }
    : { mainName: name, nameDetail: '' };
}

export function getWorkoutLoadMetrics(stats, { showAdditionalDuration = true } = {}) {
  const metrics = [
    { label: 'Volumen', value: stats.totalVolume || 0, unit: 'kg' },
    { label: 'Wiederholungen', value: stats.totalReps || 0, unit: 'Wdh.' },
    { label: 'Haltezeit', value: stats.totalDurationSeconds || 0, unit: 's' },
  ].filter((metric) => metric.value > 0);
  const [primary = { label: 'Leistung', value: null, unit: '' }, ...additional] = metrics;

  return {
    primary: { ...primary, display: primary.value === null ? '–' : numberFormatter.format(primary.value) },
    additional: additional
      .filter((metric) => showAdditionalDuration || metric.unit !== 's')
      .map((metric) => `${numberFormatter.format(metric.value)} ${metric.unit}`)
      .join(' · '),
  };
}
