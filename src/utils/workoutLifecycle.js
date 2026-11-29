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
  const { correctingCompletedAt, ...record } = workout;
  return { ...record, completedAt: correctingCompletedAt || record.completedAt || timestamp, updatedAt: timestamp };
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
