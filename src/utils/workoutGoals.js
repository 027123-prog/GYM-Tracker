import { isDurationSet, parseWeightInput, validDurationSeconds } from './setMeasurements.js';

const DAY = 86400000;
const warmupNote = /^\s*(?:wu\b|warm[\s-]?up\b|aufw(?:ä|ae)rm(?:en|satz|sätze)?\b)/iu;
const failureNote = /^(?:muskelversagen|keine mehr im tank|0 rir)\b/i;
const kg = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 3 });

function validRepRange(min, max) {
  return Number.isInteger(min) && Number.isInteger(max) && min >= 1 && max >= min && max <= 1000;
}

export function validGuidedProgression(plan) {
  return plan && typeof plan === 'object' && !Array.isArray(plan)
    && ((plan.minReps === undefined && plan.maxReps === undefined) || validRepRange(plan.minReps, plan.maxReps))
    && (plan.weightStep === undefined || (Number.isFinite(plan.weightStep) && plan.weightStep > 0 && plan.weightStep <= 100))
    && (plan.timeStep === undefined || validDurationSeconds(plan.timeStep))
    && (plan.confirmations === undefined || [1, 2, 3].includes(plan.confirmations))
    && (plan.progressAllSets === undefined || typeof plan.progressAllSets === 'boolean')
    && (plan.start === undefined || validGuidedStart(plan.start));
}

function exerciseRange(exercise) {
  const plan = exercise.guidedProgression;
  if (validRepRange(plan?.minReps, plan?.maxReps)) return [plan.minReps, plan.maxReps];
  const name = exercise.name || '';
  if (['exercise-squat', 'exercise-deadlift', 'exercise-zercher-squat', 'exercise-rdl'].includes(exercise.id)
    || /kreuzheben|deadlift|\brdl\b|zercher|barbell squat|langhantel.*kniebeuge|kniebeuge.*langhantel|^kniebeugen?$/i.test(name)) return [5, 7];
  if (/face[ -]?pull|curl|bizeps|trizeps|triceps|biceps|beinbeug|beinstreck|leg extension|seitheb|lateral raise|waden|calf raise|tibial|fly|flies|butterfly|ad[bd]u[ck]t|abdu[ck]t|crunch|crunsh|isolation/i.test(name)) return [8, 11];
  return [7, 9];
}

function isSidePlank(exercise) {
  return exercise?.settings?.measurementType === 'duration'
    && ['none', 'bodyweight'].includes(exercise.settings.loadType)
    && /^(?:side[ -]?planks?|seitst(?:ü|ue)tz)$/i.test(exercise.name?.trim());
}

// Derive a guided prescription without editing the source template.
export function guidedRepScheme(exercise, scheme) {
  if (isSidePlank(exercise)) return ['2 Haltesätze je Seite', ...(scheme || '').split('·').slice(1).map(part => part.trim())].join(' · ');
  if (!exercise || exercise.settings?.measurementType === 'duration' || !scheme) return scheme;
  const [head, ...notes] = scheme.split('·');
  if (/\b(?:sek|s|min|meter)\b/i.test(head)) return scheme;
  const [min, max] = exerciseRange(exercise);
  const range = /(\d+)\s*[x×]\s*\d+(?:\s*[-–—]\s*\d+)?/gi;
  let main = head.replace(range, (match, count) => `${count} × ${min}–${max}`);
  if (/^\s*zunächst/i.test(head) && range.test(head)) {
    const count = head.match(/(\d+)\s*[x×]/i)[1];
    main = `Zunächst ${count} × ${min}, später ${count} × ${min}–${max} `;
  }
  return [main, ...notes].join('·').trim();
}

export function guidedTemplates(templates, exercises) {
  const library = new Map(exercises.map(exercise => [exercise.id, exercise]));
  return templates.map(template => ({
    ...template,
    exerciseTemplates: template.exerciseTemplates.map(slot => ({
      ...slot, repScheme: guidedRepScheme(library.get(slot.exerciseId), slot.repScheme),
    })),
  }));
}

function prescription(scheme, duration, exercise) {
  // Read the exercise prescription before rest times and RIR.
  const main = scheme.split('·')[0];
  const ranges = [...main.matchAll(/(\d+)\s*[x×]\s*(\d+)(?:\s*[-–—]\s*(\d+))?/gi)];
  const first = ranges[0];
  const limit = duration ? 86400 : 1000;
  const [baseMin, baseMax] = duration ? [20, 60] : exerciseRange(exercise);
  const min = Math.min(limit, Number(first?.[2]) || baseMin);
  const max = Number(ranges.at(-1)?.[3] || ranges.at(-1)?.[2]) || baseMax;
  const count = Number(first?.[1] || main.match(/(\d+)\s+(?:saubere\s+)?Haltesätze/i)?.[1]) || 2;
  return {
    count: Math.min(20, count),
    min,
    max: Math.min(Math.max(min, max), limit),
    perSide: /je Seite|pro Seite/i.test(main),
    initialPhase: /zunächst/i.test(main),
  };
}

export function isWarmup(set) {
  return set.setType === 'warmup' || (set.setType !== 'work' && warmupNote.test(set.comment || ''));
}

function matchesMeasurement(set, goal) {
  if (set.invalid) return false;
  if (goal.duration !== isDurationSet(set) || set.comparisonUncertain) return false;
  if (set.variantKey && set.variantKey !== goal.variant) return false;
  const quantity = goal.duration ? set.durationSeconds : set.reps;
  if (goal.duration ? !validDurationSeconds(quantity) : !Number.isInteger(quantity) || quantity < 1) return false;
  let mode = set.weightMode || 'normal';
  // Unambiguous legacy paired expressions store total kg just like paired mode.
  if (mode === 'normal' && goal.mode === 'paired' && /^2x/i.test(set.weightInput || '')
    && parseWeightInput(set.weightInput)?.weight === set.weight) mode = 'paired';
  return goal.mode === mode && (mode !== 'bodyweight' || Math.abs(set.bodyweightFactor - goal.factor) < 0.00001);
}

function comparableSet(set, goal) {
  return matchesMeasurement(set, goal) && !isWarmup(set);
}

function loadOf(set, mode) {
  if (mode === 'none') return 0;
  return mode === 'bodyweight' ? set.addedWeight : set.weight;
}

function validWarmupSteps(steps) {
  return Array.isArray(steps) && steps.length <= 20
    && steps.every(step => Number.isFinite(step?.load) && step.load >= 0 && step.load <= 2000
      && Number.isInteger(step.reps) && step.reps >= 1 && step.reps <= 1000);
}

export function validWarmupPlan(plan) {
  return typeof plan?.variantKey === 'string' && ['normal', 'paired'].includes(plan.mode)
    && validWarmupSteps(plan.sets) && plan.sets.length > 0;
}

function withWarmups(goal, history, exercise) {
  const plan = exercise.warmupPlan;
  if (goal.duration || !['normal', 'paired'].includes(goal.mode)) return goal;
  if (validWarmupPlan(plan) && plan.variantKey === goal.variant && plan.mode === goal.mode) {
    const warmups = plan.sets.filter(step => goal.load === null || step.load <= goal.load)
      .map(({ load, reps }) => ({ load, reps }));
    return warmups.length ? { ...goal, warmups } : goal;
  }
  const session = history.find(({ entry }) => !entry.skipped && entry.sets.some(set => comparableSet(set, goal)));
  if (!session) return goal;
  const sets = session.entry.sets.filter(set => matchesMeasurement(set, goal) && Number.isFinite(set.weight));
  const counts = new Map();
  for (const set of sets) {
    if (!isWarmup(set)) counts.set(set.weight, (counts.get(set.weight) || 0) + 1);
  }
  const repeatedLoads = [...counts.keys()].filter(load => counts.get(load) >= 2);
  const workingLoad = Math.max(...repeatedLoads);
  const warmups = [];
  for (const set of sets) {
    const explicit = isWarmup(set);
    if (!explicit && (set.setType === 'work' || set.weight >= workingLoad || set.weight > workingLoad * 0.8)) break;
    if (set.weight < 0 || set.weight > 2000 || set.reps > 1000 || warmups.length >= 20) break;
    if (goal.load !== null && (set.weight > goal.load || (!explicit && set.weight === goal.load))) break;
    warmups.push({ load: set.weight, reps: set.reps });
    // Keep only the first light step when learning Face Pull warmups from history.
    // An explicitly configured plan above always takes precedence.
    if (/^face[ -]?pulls?\b/i.test(exercise.name?.trim())) break;
  }
  return warmups.length ? { ...goal, warmups } : goal;
}

function availableWarmups(goal) {
  return (goal.warmups ?? []).filter(step => goal.load === null || step.load <= goal.load);
}

export function nextWarmup(entry) {
  const { goal, sets } = entry;
  if (!goal?.warmups?.length || entry.skipped) return null;
  const logged = sets.filter(set => matchesMeasurement(set, goal));
  if (logged.some(set => !isWarmup(set))) return null;
  return availableWarmups(goal)[logged.length] ?? null;
}

export function goalAfterSetSave(goal, set) {
  if (goal.load === null && comparableSet(set, goal)) {
    return { ...goal, load: loadOf(set, goal.mode), confirmed: false };
  }
  return goal.confirmed ? { ...goal, confirmed: false } : goal;
}

function sortedQuantities(sets, goal) {
  return sets.map(set => goal.duration ? set.durationSeconds : set.reps).sort((a, b) => b - a);
}

function seedGoal(goal, history, initialPhase) {
  // A load must occur in a full series. A lone heavy set cannot set the target.
  const count = goal.amounts.length * (goal.duration && goal.perSide ? 2 : 1);
  const sessions = history.map(({ entry }) => entry.sets.filter(set => comparableSet(set, goal))).filter(sets => sets.length);
  const failedLoads = sessions[0]?.filter(set => set.rir === 0 || failureNote.test((set.comment || '').trim()))
    .map(set => loadOf(set, goal.mode)) || [];
  const candidates = [];
  for (const sets of sessions) {
    const byLoad = new Map();
    for (const set of sets) {
      const load = loadOf(set, goal.mode);
      if (!Number.isFinite(load) || failedLoads.some(failed => load >= failed && goal.mode !== 'none')) continue;
      if (!byLoad.has(load)) byLoad.set(load, []);
      byLoad.get(load).push(set);
    }
    const working = [...byLoad.entries()].filter(([, items]) => items.length >= count)
      .sort(([a], [b]) => b - a)[0];
    if (working) candidates.push({ load: working[0], quantity: sortedQuantities(working[1], goal)[count - 1] });
    if (candidates.length === 2) break;
  }
  if (!candidates.length) {
    if (goal.duration || !['normal', 'paired'].includes(goal.mode)) return goal;
    const [opening, ...rest] = sessions[0] || [];
    if (!opening || opening.reps < goal.min + 2 || opening.rir === 0 || failureNote.test((opening.comment || '').trim())) return goal;
    if (!rest.some(set => set.weight > opening.weight && set.reps >= goal.min)) return goal;
    return { ...goal, load: opening.weight, step: 'intro' };
  }
  let load = Math.min(...candidates.map(item => item.load));
  const observed = Math.min(...candidates.map(item => item.quantity));
  const quantity = goal.duration ? Math.max(1, Math.floor(observed / 5) * 5) : observed;
  if (!goal.duration && quantity < goal.min && ['paired', 'normal'].includes(goal.mode)) {
    const easier = sessions.flat().filter(set => set.reps >= goal.min && set.weight < load
      && !failureNote.test((set.comment || '').trim()) && set.rir !== 0).map(set => set.weight);
    load = easier.length ? Math.max(...easier) : null;
  }
  const start = Math.max(goal.min, Math.min(initialPhase ? goal.min : goal.max, quantity));
  return { ...goal, load, amounts: goal.amounts.map(() => start) };
}

export function recordedSide(set) {
  if (set?.side === 'left' || set?.side === 'right') return set.side;
  const note = (set?.comment || '').trim();
  if (/^(?:l|links)\b/i.test(note)) return 'left';
  if (/^(?:r|rechts)\b/i.test(note)) return 'right';
  return undefined;
}

function goalSetGroups(entry, atTargetLoad = true) {
  const goal = entry.goal;
  const bilateralTime = goal.duration && goal.perSide;
  const sets = entry.skipped ? [] : entry.sets.filter(set =>
    comparableSet(set, goal) && (!atTargetLoad || (goal.load !== null && loadOf(set, goal.mode) === goal.load)));
  const groups = bilateralTime ? [[], []] : [sets];
  let nextSide = 0;
  if (bilateralTime) {
    for (const set of sets) {
      const label = recordedSide(set);
      const side = label === 'left' ? 0 : label === 'right' ? 1 : nextSide;
      groups[side].push(set);
      nextSide = 1 - side;
    }
  }
  if (bilateralTime && groups[0].length !== groups[1].length) {
    nextSide = groups[0].length < groups[1].length ? 0 : 1;
  }
  return { groups, nextSide };
}

// Each side has its own sequence. A short hold still consumes that attempt.
export function timedSidePlan(entry) {
  if (!entry.goal?.duration || !entry.goal.perSide) return null;
  const { groups, nextSide } = goalSetGroups(entry);
  const targets = entry.goal.amounts;
  const sides = ['left', 'right'].map((side, index) => {
    const count = groups[index].length;
    return {
      side, label: index === 0 ? 'Links' : 'Rechts', round: count + 1,
      seconds: targets[count] ?? nextGoalQuantity(entry, index),
      finished: count >= targets.length,
    };
  });
  return { sides, next: sides[nextSide], total: targets.length };
}

export function getGoalProgress(entry) {
  const goal = entry.goal;
  const { groups } = goalSetGroups(entry);
  const required = [...goal.amounts].sort((a, b) => b - a);
  let achieved = 0;
  let credited = 0;
  for (const group of groups) {
    const quantities = sortedQuantities(group, goal);
    // Match the strongest sets first so surplus reps never replace a missing set.
    required.forEach((target, index) => {
      const actual = quantities[index] || 0;
      credited += Math.min(target, actual);
    });
    let targetIndex = required.length - 1;
    for (const quantity of quantities.slice().reverse()) {
      if (targetIndex >= 0 && quantity >= required[targetIndex]) {
        achieved++;
        targetIndex--;
      }
    }
  }
  const total = required.length * groups.length;
  const complete = achieved === total;
  const fraction = credited / (required.reduce((sum, value) => sum + value, 0) * groups.length);
  return { achieved, total, complete, percent: complete ? 100 : Math.min(99, Math.round(fraction * 100)) };
}

export function getExerciseTabPercent(entry) {
  const work = getGoalProgress(entry);
  if (entry.skipped || work.complete) return work.percent;
  const logged = entry.sets.filter(set => matchesMeasurement(set, entry.goal));
  const warmupCount = logged.filter(isWarmup).length;
  const planned = availableWarmups(entry.goal).length;
  const usualCount = exerciseRange({ id: entry.exerciseId, name: entry.name })[0] === 5 ? 2 : 1;
  const credited = Math.min(warmupCount, planned || usualCount);
  // Starting work skips any remaining warm-up slots in this exercise.
  const slots = logged.length > warmupCount ? credited : planned || (credited ? usualCount : 0);
  return Math.min(99, Math.round((credited * 100 + work.percent * work.total) / (slots + work.total)));
}

export function nextGoalQuantity(entry, side) {
  if (!entry.goal) return null;
  const { groups, nextSide } = goalSetGroups(entry);
  const targets = [...entry.goal.amounts].sort((a, b) => b - a);
  const nextTargets = groups.map(group => {
    const quantities = sortedQuantities(group, entry.goal);
    return targets.find((target, index) => (quantities[index] || 0) < target);
  });
  return nextTargets[side ?? nextSide] ?? nextTargets.find(value => value !== undefined) ?? targets.at(-1);
}

function sameRepRange(previous, current, customRange) {
  if (previous.min === current.min && previous.max === current.max) return true;
  if (current.duration) return false;
  return customRange || (previous.min === 5 && previous.max === 8 && current.min === 5 && current.max === 7)
    || (previous.min === 6 && previous.max === 9 && current.min === 7 && current.max === 9);
}

function carryGoalAmounts(previous, current) {
  // Only raise the floor for a changed range. Personal targets below an unchanged range still count.
  return previous.amounts.map(amount => Math.min(current.max, previous.min < current.min ? Math.max(amount, current.min) : amount));
}

function samePlan(a, b, customRange) {
  return a && a.mode === b.mode && a.factor === b.factor && a.duration === b.duration && a.perSide === b.perSide
    && a.amounts.length === b.amounts.length && sameRepRange(a, b, customRange);
}

export function validGuidedStart(start) {
  const timed = start?.duration === true;
  return typeof start?.templateId === 'string' && start.templateId.length > 0
    && typeof start.variantKey === 'string' && (start.duration === undefined || typeof start.duration === 'boolean')
    && (start.from === undefined || (typeof start.from === 'string'
      && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?(?:Z|[+-]\d\d:\d\d)$/.test(start.from) && Number.isFinite(Date.parse(start.from))))
    && (timed ? start.mode === 'none' && start.load === 0 : ['normal', 'paired'].includes(start.mode))
    && Number.isFinite(start.load) && start.load >= 0 && start.load <= 2000
    && Number.isInteger(start.min) && start.min >= 1 && Number.isInteger(start.max) && start.max >= start.min
    && start.max <= (timed ? 86400 : 1000)
    && Array.isArray(start.amounts) && start.amounts.length > 0 && start.amounts.length <= 20
    && start.amounts.every(n => (timed ? validDurationSeconds(n) : Number.isInteger(n)) && n >= start.min && n <= start.max);
}

function matchesGuidedStart(start, goal, templateId, now, customRange) {
  return validGuidedStart(start) && (start.duration === true) === goal.duration
    && start.templateId === templateId && start.variantKey === goal.variant && start.mode === goal.mode
    && sameRepRange(start, goal, customRange) && start.amounts.length === goal.amounts.length
    && (!start.from || Date.parse(start.from) <= now);
}

function hasGuidedWork(workouts, exerciseId, goal, templateId, id, from, now) {
  // An earlier guided work set consumes the start even when it has aged out of the progression window.
  return workouts.some(workout => workout.id !== id && workout.templateId === templateId
    && Date.parse(workout.date) >= from && Date.parse(workout.date) <= now && Date.parse(workout.completedAt) <= now
    && workout.exercises.some(entry => entry.exerciseId === exerciseId && !entry.skipped && !entry.comparisonUncertain
      && (entry.variantKey || '') === goal.variant && entry.goal?.mode === goal.mode && entry.goal.duration === goal.duration
      && entry.sets.some(set => comparableSet(set, entry.goal))));
}

function advanceGoal(goal, exercise) {
  const low = Math.min(...goal.amounts);
  if (low < goal.max) {
    if (goal.progressAllSets) goal.amounts = goal.amounts.map(amount => Math.min(goal.max, amount + 1));
    else {
      const index = goal.amounts.indexOf(low);
      goal.amounts[index] = Math.min(goal.max, low + (goal.duration ? goal.timeStep ?? 2 : 1));
    }
    return;
  }
  if (goal.duration || goal.load === null || goal.mode === 'none') return;
  const name = exercise.name || '';
  let increase;
  const prescribedStep = exercise.guidedProgression?.weightStep;
  if (prescribedStep && ['normal', 'paired'].includes(goal.mode)) {
    increase = prescribedStep;
  } else if (goal.mode === 'bodyweight') {
    if (exercise.settings?.loadType !== 'bodyweight-added') return;
    increase = 1;
  } else {
    const deadlift = goal.mode === 'normal' && (exercise.id === 'exercise-deadlift' || /^(?:kreuzheben|deadlift)(?:$|[ -](?:vom boden|langhantel|stange|konventionell))/i.test(name));
    const squat = goal.mode === 'normal' && (exercise.id === 'exercise-squat'
      || /langhantel.*kniebeuge|kniebeuge.*langhantel|barbell squat|^kniebeugen?$/i.test(name));
    const barbell = goal.mode === 'normal' && /langhantel|\bstange\b|barbell/i.test(name);
    if (deadlift || squat || barbell) {
      increase = (deadlift || squat) && goal.load >= 50 ? 5 : goal.load >= 25 ? 2.5 : 1;
    } else {
      const isolation = exerciseRange(exercise)[0] === 8;
      const cap = goal.mode === 'paired' ? 2 : isolation ? 1.25 : 5;
      const limit = Math.min(cap, goal.load * 0.1);
      const options = (exercise.weightOptions || []).filter(value =>
        Number.isFinite(value) && value > goal.load && value <= goal.load + limit);
      if (options.length) increase = Math.min(...options) - goal.load;
      else if (goal.mode === 'paired') increase = limit >= 2 ? 2 : limit >= 1 ? 1 : undefined;
    }
  }
  if (!increase || goal.load + increase > 2000) {
    goal.step = 'hold';
    return;
  }
  goal.load += increase;
  goal.amounts.fill(goal.min);
  goal.step = 'weight';
}

export function createWorkoutGoal(exercise, entry, workouts, { date, id, templateId } = {}) {
  const now = Date.parse(date ?? new Date().toISOString());
  const history = workouts.filter(w => w.id !== id && w.completedAt && Date.parse(w.completedAt) <= now
    && Date.parse(w.date) <= now && Date.parse(w.date) >= now - 42 * DAY)
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .flatMap(w => {
      const match = w.exercises.find(e => e.exerciseId === exercise.id && !e.comparisonUncertain
        && (e.variantKey || '') === (entry.variantKey || ''));
      return match ? [{ entry: match, date: w.date, day: new Date(w.date).toLocaleDateString('sv-SE'), templateId: w.templateId }] : [];
    });
  const duration = exercise.settings?.measurementType === 'duration';
  const progression = validGuidedProgression(exercise.guidedProgression) ? exercise.guidedProgression : {};
  const customRange = progression.minReps !== undefined;
  const pastScheme = history.find(h => h.entry.targetRepScheme)?.entry.targetRepScheme || '';
  const scheme = guidedRepScheme(exercise, entry.targetRepScheme || pastScheme);
  const plan = prescription(scheme, duration, exercise);
  const type = exercise.settings?.loadType || 'normal';
  const mode = type.startsWith('bodyweight') ? 'bodyweight' : type;
  const progressByTime = isSidePlank(exercise);
  const goal = {
    mode, duration, scheme, variant: entry.variantKey || '', perSide: plan.perSide,
    factor: mode === 'bodyweight' ? (exercise.settings?.bodyweightPercent || 100) / 100 : null,
    load: mode === 'none' || type === 'bodyweight' ? 0 : null,
    min: plan.min, max: plan.max, amounts: Array(plan.count).fill(plan.min),
    ...(progressByTime ? {
      progressByTime: true, perSide: true, min: 1, max: 86400, amounts: [40, 40],
    } : {}),
    ...(duration && progression.timeStep ? { timeStep: progression.timeStep } : {}),
    ...(!duration && progression.progressAllSets ? { progressAllSets: true } : {}),
    confirmations: progression.confirmations ?? (duration ? 2 : 1), weightConfirmations: 1, confirmed: false,
  };
  const scoped = history.filter(h => (h.templateId || '') === (templateId || ''));
  const start = progression.start ?? exercise.guidedStart;
  const useStart = matchesGuidedStart(start, goal, templateId, now, customRange);
  const from = useStart && start.from ? Date.parse(start.from) : -Infinity;
  const guided = scoped.filter(h => h.entry.goal && !h.entry.skipped
    && Date.parse(h.date) >= from
    && h.entry.sets.some(set => comparableSet(set, h.entry.goal)));
  const previous = guided[0];
  if (!samePlan(previous?.entry.goal, goal, customRange)) {
    if (useStart && !hasGuidedWork(workouts, exercise.id, goal, templateId, id, from, now)) {
      return withWarmups({ ...goal, load: start.load, amounts: carryGoalAmounts(start, goal) }, history, exercise);
    }
    if (progressByTime) return goal;
    const seedHistory = /vorermüdung/i.test(scheme) ? scoped : history;
    return withWarmups(seedGoal(goal, seedHistory.filter(h => !h.entry.skipped), plan.initialPhase), history, exercise);
  }
  const last = previous.entry.goal;
  const next = { ...goal, load: last.load, amounts: carryGoalAmounts(last, goal) };
  const days = new Set();
  for (const h of guided) {
    const prior = h.entry.goal;
    if (!samePlan(prior, next, customRange) || !prior.confirmed || prior.load !== next.load ||
      !prior.amounts.every((value, i) => Math.min(value, next.max) === next.amounts[i]) || !getGoalProgress(h.entry).complete) break;
    days.add(h.day);
    if (days.size >= next.confirmations) {
      // Credit the best matching work sets once, then take the normal progression
      // step. Keep timed holds and repeated-confirmation plans on their own rules.
      if (usesAchievedReps(next)) {
        const [work] = goalSetGroups(h.entry).groups;
        const achieved = sortedQuantities(work, prior).slice(0, next.amounts.length);
        next.amounts = achieved.map(value => Math.min(value, next.max));
      }
      advanceGoal(next, exercise);
      break;
    }
  }
  return withWarmups(next, history, exercise);
}

export function usesAchievedReps(goal) {
  return !goal.duration && !goal.progressAllSets && goal.confirmations === 1
    && ['normal', 'paired'].includes(goal.mode);
}

export function formatWorkoutGoal(goal) {
  const equal = goal.amounts.every(value => value === goal.amounts[0]);
  const amounts = goal.amounts.map(amount => kg.format(amount));
  const sets = equal ? `${amounts.length} × ${amounts[0]}` : amounts.join(' / ');
  const quantity = `${sets} ${goal.duration ? 's' : 'Wdh.'}${goal.perSide ? ' je Seite' : ''}`;
  if (goal.load === null) return `${quantity} · Gewicht wählen`;
  if (goal.mode === 'none' || (goal.mode === 'bodyweight' && !goal.load)) return quantity;
  const weight = goal.mode === 'paired' ? `2 × ${kg.format(goal.load / 2)} kg` : `${kg.format(goal.load)} kg`;
  return `${weight}${goal.mode === 'bodyweight' ? ' Zusatzlast' : ''} · ${quantity}`;
}

export function formatNextGoalSet(entry) {
  const { goal } = entry;
  const warmup = nextWarmup(entry);
  const { groups } = goalSetGroups(entry, false);
  const openSides = groups.map(group => group.length < goal.amounts.length);
  if (!openSides.includes(true)) {
    return getGoalProgress(entry).complete ? 'Ziel erreicht ✓' : 'Arbeitssätze erledigt · Ziel verfehlt';
  }
  const plan = timedSidePlan(entry);
  const sideLabel = plan ? ` · ${plan.next.label} · Satz ${plan.next.round}/${plan.total}` : goal.perSide ? ' je Seite' : '';
  const load = warmup?.load ?? goal.load;
  const quantity = warmup?.reps ?? plan?.next.seconds ?? nextGoalQuantity(entry);
  let weight = '';
  if (goal.mode === 'paired' && load !== null) weight = `2 × ${kg.format(load / 2)} kg × `;
  if (goal.mode === 'normal' && load !== null) weight = `${kg.format(load)} kg × `;
  if (goal.mode === 'bodyweight' && load) weight = `${kg.format(load)} kg Zusatzlast × `;
  return `${weight}${kg.format(quantity)} ${goal.duration ? 's' : 'Wdh.'}${sideLabel}${warmup ? ' (Warm-up)' : ''}${load === null ? ' · Gewicht wählen' : ''}`;
}

export function validWorkoutGoal(goal) {
  const limit = goal?.duration ? 86400 : 1000;
  return goal && ['normal', 'paired', 'none', 'bodyweight'].includes(goal.mode)
    && typeof goal.duration === 'boolean' && typeof goal.perSide === 'boolean'
    && (goal.scheme === undefined || typeof goal.scheme === 'string')
    && (goal.mode !== 'bodyweight' || (Number.isFinite(goal.factor) && goal.factor > 0))
    && (goal.load === null || (Number.isFinite(goal.load) && Math.abs(goal.load) <= 2000
      && (goal.mode === 'bodyweight' || goal.load >= 0)))
    && Number.isInteger(goal.min) && goal.min >= 1 && Number.isInteger(goal.max) && goal.max >= goal.min && goal.max <= limit
    && (goal.warmups === undefined || (!goal.duration && ['normal', 'paired'].includes(goal.mode)
      && validWarmupSteps(goal.warmups)))
    && Array.isArray(goal.amounts) && goal.amounts.length > 0 && goal.amounts.length <= 20
    && goal.amounts.every(n => (goal.duration ? validDurationSeconds(n) : Number.isInteger(n)) && n > 0 && n <= goal.max)
    && (goal.timeStep === undefined || (goal.duration && validDurationSeconds(goal.timeStep)))
    && (goal.progressAllSets === undefined || (!goal.duration && typeof goal.progressAllSets === 'boolean'))
    && [1, 2, 3].includes(goal.confirmations) && (goal.weightConfirmations === undefined || [1, 2, 3].includes(goal.weightConfirmations))
    && typeof goal.confirmed === 'boolean';
}
