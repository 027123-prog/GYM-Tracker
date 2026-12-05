import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { formatSetWeight, isWeightlessSet } from '../utils/setMeasurements';
import { createStopwatchSetPayload, formatStopwatchTime, getStopwatchCountdown, getStopwatchElapsedSeconds } from '../utils/stopwatch';

function controlPressHandlers(action) {
  return {
    onPointerDown(event) {
      event.stopPropagation();
    },
    onTouchEnd(event) {
      // Avoid a synthetic click hitting the app after this control closes the view.
      event.preventDefault();
      event.stopPropagation();
      if (event.touches.length === 0) action();
    },
    onClick(event) {
      event.stopPropagation();
      action();
    },
  };
}

export default function StopwatchModal({ isOpen, exerciseName, loadValues, targetSeconds, onClose, onSave, onEditLoad }) {
  const [phase, setPhase] = useState('ready');
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [tapFeedback, setTapFeedback] = useState(false);
  const dialogRef = useRef(null);
  const timerButtonRef = useRef(null);
  const startedAtRef = useRef(null);
  const phaseRef = useRef('ready');
  const stoppedSecondsRef = useRef(0);
  const runLoadRef = useRef(null);
  const runTargetRef = useRef(null);
  const saveInProgressRef = useRef(false);
  const sessionRef = useRef(0);
  const feedbackTimeoutRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const onSaveRef = useRef(onSave);

  useLayoutEffect(() => {
    onCloseRef.current = onClose;
    onSaveRef.current = onSave;
    // Wait for the saved render (and the parent's fresh callback) before the
    // next tap can reset for another run. Each run then appends to current state.
    if (phase === 'saved') saveInProgressRef.current = false;
  }, [onClose, onSave, phase]);

  useLayoutEffect(() => {
    if (!isOpen) return undefined;
    sessionRef.current += 1;
    phaseRef.current = 'ready';
    startedAtRef.current = null;
    stoppedSecondsRef.current = 0;
    runLoadRef.current = null;
    saveInProgressRef.current = false;
    setPhase('ready');
    setElapsedSeconds(0);
    setError('');
    setSaving(false);
    setTapFeedback(false);
    return () => {
      sessionRef.current += 1;
      window.clearTimeout(feedbackTimeoutRef.current);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || phase !== 'running') return undefined;
    const updateTime = () => {
      if (phaseRef.current === 'running') setElapsedSeconds(getStopwatchElapsedSeconds(startedAtRef.current));
    };
    const intervalId = window.setInterval(updateTime, 100);
    document.addEventListener('visibilitychange', updateTime);
    window.addEventListener('focus', updateTime);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', updateTime);
      window.removeEventListener('focus', updateTime);
    };
  }, [isOpen, phase]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const previousFocus = document.activeElement;
    const dialog = dialogRef.current;
    const appScroller = document.querySelector('[data-app-scroll-container]');
    const previousBodyOverflow = document.body.style.overflow;
    const previousAppOverflow = appScroller?.style.overflow ?? '';
    const previousAppTouchAction = appScroller?.style.touchAction ?? '';
    document.body.style.overflow = 'hidden';
    if (appScroller) {
      appScroller.style.overflow = 'hidden';
      appScroller.style.touchAction = 'none';
    }
    const frameId = window.requestAnimationFrame(() => timerButtonRef.current?.focus({ preventScroll: true }));

    function handleKeyDown(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !dialog) return;
      const focusable = [...dialog.querySelectorAll('button:not([disabled]), [tabindex="0"]')];
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first) {
        event.preventDefault();
      } else if (!dialog.contains(document.activeElement)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    function containFocus(event) {
      if (dialog && !dialog.contains(event.target)) timerButtonRef.current?.focus({ preventScroll: true });
    }

    document.addEventListener('keydown', handleKeyDown, true);
    document.addEventListener('focusin', containFocus);
    return () => {
      window.cancelAnimationFrame(frameId);
      document.removeEventListener('keydown', handleKeyDown, true);
      document.removeEventListener('focusin', containFocus);
      document.body.style.overflow = previousBodyOverflow;
      if (appScroller) {
        appScroller.style.overflow = previousAppOverflow;
        appScroller.style.touchAction = previousAppTouchAction;
      }
      if (previousFocus?.isConnected) previousFocus.focus?.({ preventScroll: true });
    };
  }, [isOpen]);

  async function handleTap() {
    if (saveInProgressRef.current) return;
    window.clearTimeout(feedbackTimeoutRef.current);
    setTapFeedback(true);
    feedbackTimeoutRef.current = window.setTimeout(() => setTapFeedback(false), 220);

    if (phaseRef.current === 'saved') {
      startedAtRef.current = null;
      stoppedSecondsRef.current = 0;
      runLoadRef.current = null;
      phaseRef.current = 'ready';
      setElapsedSeconds(0);
      setError('');
      setPhase('ready');
      timerButtonRef.current?.focus({ preventScroll: true });
      return;
    }

    if (phaseRef.current === 'ready') {
      runLoadRef.current = { ...loadValues };
      runTargetRef.current = targetSeconds;
      startedAtRef.current = Date.now();
      stoppedSecondsRef.current = 0;
      phaseRef.current = 'running';
      setElapsedSeconds(0);
      setError('');
      setPhase('running');
      timerButtonRef.current?.focus({ preventScroll: true });
      return;
    }

    if (phaseRef.current === 'running') {
      stoppedSecondsRef.current = getStopwatchElapsedSeconds(startedAtRef.current);
      phaseRef.current = 'stopped';
      setPhase('stopped');
      setElapsedSeconds(stoppedSecondsRef.current);
    }

    const step = Number.isInteger(runTargetRef.current) || runTargetRef.current == null ? 1 : 0.5;
    const payload = createStopwatchSetPayload(runLoadRef.current, stoppedSecondsRef.current, step);
    if (!payload) {
      setError('Gewicht prüfen und Stoppuhr erneut öffnen.');
      return;
    }

    saveInProgressRef.current = true;
    setSaving(true);
    setError('');
    const session = sessionRef.current;
    try {
      const savedId = await onSaveRef.current(payload);
      if (session !== sessionRef.current) return;
      if (savedId) {
        phaseRef.current = 'saved';
        setPhase('saved');
        setSaving(false);
        return;
      }
    } catch {
      // Keep the measured duration available for another save attempt.
    }
    if (session !== sessionRef.current) return;
    saveInProgressRef.current = false;
    setSaving(false);
    setError('Nicht gespeichert. Zum Wiederholen tippen.');
  }

  if (!isOpen) return null;
  const target = phase === 'ready' ? targetSeconds : runTargetRef.current;
  const countdown = phase === 'ready' || phase === 'running' ? getStopwatchCountdown(target, elapsedSeconds) : null;
  const time = formatStopwatchTime(countdown?.seconds ?? elapsedSeconds);
  const [wholeTime, tenths] = time.split(',');
  const instruction = saving ? 'Speichert …'
    : phase === 'saved' ? 'Gespeichert · Tippen zum Zurücksetzen'
    : phase === 'ready' ? 'Tippen zum Starten'
    : countdown?.seconds === 0 ? 'Zielzeit erreicht · Tippen zum Speichern' : 'Tippen zum Speichern';
  const hasLoad = loadValues && !isWeightlessSet(loadValues);

  return createPortal(
    <section
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="stopwatch-title"
      onPointerDown={(event) => {
        // Measure on contact: a slightly moving finger can cancel the later click.
        if (event.isPrimary && event.button === 0) handleTap();
      }}
      onClick={(event) => {
        // Pointer input was handled above. Keep keyboard/assistive clicks working.
        if (event.detail === 0) handleTap();
      }}
      className={`fixed inset-0 isolate z-[80] flex h-[100dvh] flex-col overflow-hidden transition-colors duration-150 motion-reduce:transition-none ${countdown
        ? 'bg-[#211915] text-white'
        : `border-t-4 border-amber text-ink ${tapFeedback ? 'bg-amber-soft' : 'bg-paper'}`}`}
      style={{ touchAction: 'none' }}
    >
      {countdown && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 origin-bottom bg-[#a94a16] transition-transform duration-100 ease-linear motion-reduce:transition-none"
          style={{ transform: `scaleY(${countdown.fraction})` }} />
      )}
      <div className="flex shrink-0 items-start justify-between gap-3 px-5 pb-2 pt-[max(1rem,env(safe-area-inset-top))] sm:px-8">
        <h2 id="stopwatch-title" className={`pt-2 text-sm font-bold ${countdown ? 'text-white' : 'text-muted'}`}>{exerciseName || 'Stoppuhr'}{target ? ` · Ziel ${target.toLocaleString('de-DE')} s` : ''}</h2>
        <button type="button" {...controlPressHandlers(onClose)} className="icon-button" aria-label={phase === 'saved' ? 'Stoppuhr schließen' : 'Stoppuhr abbrechen'}>×</button>
      </div>

      {(phase === 'ready' || phase === 'saved') && hasLoad ? (
        <div className={`flex shrink-0 items-center justify-center gap-2 px-5 text-sm ${countdown ? 'text-white' : 'text-muted'}`}>
          <span>{formatSetWeight(loadValues)}</span>
          {onEditLoad ? <button type="button" {...controlPressHandlers(onEditLoad)} className={`min-h-11 px-3 font-semibold ${countdown ? 'underline' : 'text-amber'}`}>Ändern</button> : null}
        </div>
      ) : null}

      <button
        ref={timerButtonRef}
        type="button"
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            if (!event.repeat) handleTap();
          }
        }}
        onKeyUp={(event) => {
          if (event.key === 'Enter' || event.key === ' ') event.preventDefault();
        }}
        aria-label={phase === 'saved' ? 'Stoppuhr zurücksetzen' : phase === 'ready' ? 'Stoppuhr starten' : 'Stoppuhr stoppen und Satz speichern'}
        aria-busy={saving}
        className="flex min-h-0 w-full flex-1 select-none flex-col items-center justify-center gap-5 px-3 py-5 outline-none focus-visible:outline-offset-[-4px]"
      >
        <span
          role="timer"
          aria-live="off"
          aria-label={time}
          className="inline-flex items-baseline font-display font-bold leading-none tabular-nums tracking-tight"
          style={{ fontSize: wholeTime.length > 5 ? 'min(17vw, 35dvh, 12rem)' : 'min(26vw, 35dvh, 18rem)' }}
        >
          <span>{wholeTime}</span><span className={countdown ? 'text-white' : 'text-amber'} style={{ fontSize: '0.48em' }}>,{tenths}</span>
        </span>
        <span role="status" className={`text-sm ${phase === 'saved' ? 'font-semibold text-amber' : countdown ? 'text-white' : 'text-muted'}`}>{instruction}</span>
        {error ? <span role="alert" className="max-w-sm text-center text-sm font-semibold text-ember">{error}</span> : null}
      </button>

      {phase === 'saved' ? (
        <div className="flex shrink-0 justify-center gap-3 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          <button type="button" {...controlPressHandlers(handleTap)} className="action-button min-h-12 flex-1 max-w-60">Zurücksetzen</button>
          <button type="button" {...controlPressHandlers(onClose)} className="secondary-button min-h-12 flex-1 max-w-60">Fertig</button>
        </div>
      ) : <div className="h-[max(1.25rem,env(safe-area-inset-bottom))] shrink-0" />}
    </section>,
    document.body,
  );
}
