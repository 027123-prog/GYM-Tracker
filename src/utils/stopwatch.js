import { prepareSetValues, validDurationSeconds } from './setMeasurements';

export const MAX_STOPWATCH_SECONDS = 86400;

export function getStopwatchElapsedSeconds(startedAt, now = Date.now()) {
  if (!Number.isFinite(startedAt) || !Number.isFinite(now)) return 0;
  return Math.min(MAX_STOPWATCH_SECONDS, Math.max(0, Math.floor((now - startedAt) / 100) / 10));
}

// A delayed tick after screen lock and a tap at the deadline must agree.
export function getStopwatchRunSeconds(startedAt, targetSeconds, now = Date.now()) {
  const elapsed = getStopwatchElapsedSeconds(startedAt, now);
  return validDurationSeconds(targetSeconds) ? Math.min(elapsed, targetSeconds) : elapsed;
}

export function formatStopwatchTime(seconds) {
  const tenths = Number.isFinite(seconds) ? Math.floor(Math.min(MAX_STOPWATCH_SECONDS, Math.max(0, seconds)) * 10) : 0;
  const whole = Math.floor(tenths / 10);
  const minutes = Math.floor(whole / 60) % 60;
  const remainingSeconds = whole % 60;
  const pad = (value) => String(value).padStart(2, '0');
  const time = whole >= 3600
    ? `${pad(Math.floor(whole / 3600))}:${pad(minutes)}:${pad(remainingSeconds)}`
    : `${pad(minutes)}:${pad(remainingSeconds)}`;
  return `${time},${tenths % 10}`;
}

export function getStopwatchCountdown(targetSeconds, elapsedSeconds) {
  if (!validDurationSeconds(targetSeconds)) return null;
  const remainingTenths = Math.max(0, targetSeconds * 10 - Math.max(0, Math.round(elapsedSeconds * 10)));
  return { seconds: remainingTenths / 10, fraction: remainingTenths / (targetSeconds * 10) };
}

export function createStopwatchSetPayload(loadValues, elapsedSeconds, step = 1) {
  if (!loadValues || !Number.isFinite(elapsedSeconds)) return null;
  const durationSeconds = Math.min(MAX_STOPWATCH_SECONDS, Math.max(1, Math.floor(elapsedSeconds / step) * step));
  const { values, error } = prepareSetValues({
    ...loadValues,
    measurementType: 'duration',
    durationSeconds,
    reps: 0,
  });
  return error ? null : { ...values, comment: '' };
}
