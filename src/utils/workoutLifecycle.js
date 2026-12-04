import { getGoalProgress, validWorkoutGoal } from './workoutGoals';

export function resumeWorkoutRecord(workout, timestamp = new Date().toISOString(), { correction = false } = {}) {
  if (!workout?.completedAt) {
    return workout;
  }

  return {
    ...workout,
    ...(correction ? { correctingCompletedAt: workout.completedAt } : {}),
    completedAt: null,
    updatedAt: timestamp,
    draftStartedAt: workout.draftStartedAt || workout.date || timestamp,
  };
}

export function finishWorkoutRecord(workout, timestamp) {
  const { correctingCompletedAt, ...record } = confirmReachedWorkoutGoals(workout);
  return { ...record, completedAt: correctingCompletedAt || record.completedAt || timestamp, updatedAt: timestamp };
}

export function confirmReachedWorkoutGoals(workout) {
  if (!workout.guided) return workout;
  const exercises = workout.exercises.map(entry => {
    if (!validWorkoutGoal(entry.goal)) return entry;
    const confirmed = getGoalProgress(entry).complete;
    return confirmed === entry.goal.confirmed ? entry : { ...entry, goal: { ...entry.goal, confirmed } };
  });
  return exercises.some((entry, index) => entry !== workout.exercises[index]) ? { ...workout, exercises } : workout;
}

export function setRecordingTime(workout, existingSet, timestamp) {
  if (existingSet) return {
    savedAt: existingSet.savedAt ?? '',
    ...(existingSet.timeSource ? { timeSource: existingSet.timeSource } : {}),
  };
  return {
    savedAt: timestamp,
    timeSource: workout.correctingCompletedAt || workout.completedAt ? 'correction' : 'workout',
  };
}
