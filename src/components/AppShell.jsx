import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import BackupControls from './BackupControls';
import { useAppData } from './AppProvider';
import SyncIndicator from './SyncIndicator';
import AppUpdateNotice from './AppUpdateNotice';
import AppSettings from './AppSettings';
import InterfaceIcon from './InterfaceIcon';
import { calculateWorkoutStats } from '../utils/workout';
import { getGuidedWorkoutPercent } from '../utils/workoutPresentation';

const displayVersion = `v${__APP_RELEASE__.version}`;

const navItems = [
  { to: '/', label: 'Übersicht', shortLabel: 'Übersicht', marker: '01', icon: 'calendar' },
  { to: '/workouts/start', label: 'Training', shortLabel: 'Training', marker: '+', icon: 'dumbbell' },
  { to: '/exercises', label: 'Übungen', shortLabel: 'Übungen', marker: '02', icon: 'list' },
  { to: '/max-strength', label: 'Fortschritt', shortLabel: 'Fortschritt', marker: '03', icon: 'chart' },
];

function isNavActive(pathname, to) {
  if (to === '/') {
    return pathname === '/';
  }

  if (to === '/workouts/start') {
    return pathname.startsWith('/workouts') || pathname.startsWith('/templates');
  }

  return pathname === to || pathname.startsWith(`${to}/`);
}

function AppNavigation({ mobile = false, trainingTarget, hasActiveWorkout = false }) {
  const location = useLocation();

  return (
    <nav
      aria-label="Hauptnavigation"
      className={
        mobile
          ? 'grid h-full grid-cols-4 border-t border-line bg-surface px-1 pb-[env(safe-area-inset-bottom)] pt-1'
          : 'flex items-center gap-1'
      }
    >
      {navItems.map((item) => {
        const active = isNavActive(location.pathname, item.to);
        const isTraining = item.to === '/workouts/start';
        const target = isTraining ? trainingTarget : item.to;
        const workoutRunning = isTraining && hasActiveWorkout;

        return (
          <NavLink
            key={item.to}
            to={target}
            className={
              mobile
                ? `flex min-h-0 flex-col items-center justify-center gap-0.5 rounded-sm px-1 text-[10px] font-semibold transition ${
                    active
                      ? 'nav-current bg-amber text-on-accent'
                      : workoutRunning
                        ? 'bg-amber-soft text-amber-deep ring-1 ring-inset ring-amber/55'
                        : 'text-muted hover:text-ink'
                  }`
                : `flex min-h-10 items-center gap-2 rounded-sm border px-3 text-sm font-semibold transition ${
                    active || workoutRunning
                      ? `${active ? 'nav-current' : ''} border-amber/60 bg-amber-soft text-amber-deep`
                      : 'border-transparent text-muted hover:border-line hover:bg-surface-raised hover:text-ink'
                  }`
            }
          >
            {mobile ? (
              <span className="inline-flex" aria-hidden="true"><InterfaceIcon name={item.icon} /></span>
            ) : (
              <span aria-hidden="true" className={`font-display text-xs font-bold ${active || workoutRunning ? 'text-amber' : 'text-muted'}`}>
                {item.marker}
              </span>
            )}
            <span>{mobile ? item.shortLabel : item.label}</span>
          </NavLink>
        );
      })}
    </nav>
  );
}

function NewWorkoutControl() {
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const controlRef = useRef(null);
  const buttonRef = useRef(null);
  const firstOptionRef = useRef(null);
  const menuId = 'new-workout-options';

  useEffect(() => {
    setMenuOpen(false);
  }, [location.key]);

  useEffect(() => {
    if (!menuOpen) {
      return undefined;
    }

    firstOptionRef.current?.focus();

    function closeOutside(event) {
      if (!controlRef.current?.contains(event.target)) {
        setMenuOpen(false);
      }
    }

    function closeOnEscape(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
        buttonRef.current?.focus();
      }
    }

    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);

    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menuOpen]);

  return (
    <div
      ref={controlRef}
      className="relative shrink-0"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setMenuOpen(false);
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setMenuOpen((open) => !open)}
        className="flex h-10 w-10 items-center justify-center rounded-sm bg-amber text-3xl leading-none text-on-accent transition hover:bg-amber-deep focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
        aria-label="Workout starten"
        title="Workout starten"
        aria-expanded={menuOpen}
        aria-controls={menuId}
      >
        <span aria-hidden="true">+</span>
      </button>

      {menuOpen ? (
        <nav
          id={menuId}
          aria-label="Workout starten"
          className="panel absolute right-0 top-full z-[70] mt-2 w-48 p-1 shadow-panel"
        >
          <Link
            ref={firstOptionRef}
            to="/workouts/new"
            onClick={() => setMenuOpen(false)}
            className="flex min-h-11 items-center rounded-sm px-3 text-sm font-semibold text-ink transition hover:bg-surface-raised focus-visible:bg-amber-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber"
          >
            Neues Workout
          </Link>
          <Link
            to="/workouts/template"
            onClick={() => setMenuOpen(false)}
            className="flex min-h-11 items-center rounded-sm px-3 text-sm font-semibold text-ink transition hover:bg-surface-raised focus-visible:bg-amber-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber"
          >
            Aus Vorlage
          </Link>
        </nav>
      ) : null}
    </div>
  );
}

function ActiveWorkoutControl({ workout, trainingTarget }) {
  const navigate = useNavigate();
  const { state, updateWorkoutName, saveWorkoutAsTemplate, completeWorkout, deleteWorkout } = useAppData();
  const [menuOpen, setMenuOpen] = useState(false);
  const [templateSaved, setTemplateSaved] = useState(false);
  const [menuMaxHeight, setMenuMaxHeight] = useState(null);
  const controlRef = useRef(null);
  const menuRef = useRef(null);
  const stats = calculateWorkoutStats(workout);
  const progress = getGuidedWorkoutPercent(workout, state.templates.find(template => template.id === workout.templateId));
  const canComplete = stats.setCount > 0;
  const usesDefaultName = workout.mode === 'free' && workout.name.trim() === 'Freies Workout';
  const menuId = `active-workout-menu-${workout.id}`;

  useEffect(() => {
    if (!menuOpen) {
      return undefined;
    }

    function fitMenuToViewport() {
      const menu = menuRef.current;
      if (!menu) return;
      const viewport = window.visualViewport;
      const visibleBottom = viewport ? viewport.offsetTop + viewport.height : window.innerHeight;
      const navigation = document.querySelector('[data-mobile-navigation]')?.getBoundingClientRect();
      const menuTop = menu.getBoundingClientRect().top;
      // The keyboard can shrink only the visual viewport. Keep the menu above
      // either that edge or the mobile navigation, whichever is actually visible.
      const bottom = navigation?.width && navigation.top > menuTop && navigation.top < visibleBottom
        ? navigation.top
        : visibleBottom;
      setMenuMaxHeight(Math.max(0, Math.floor(bottom - menuTop - 12)));
    }

    function closeOutside(event) {
      if (!controlRef.current?.contains(event.target)) {
        setMenuOpen(false);
      }
    }

    function closeOnEscape(event) {
      if (event.key === 'Escape') {
        setMenuOpen(false);
      }
    }

    fitMenuToViewport();
    window.addEventListener('resize', fitMenuToViewport);
    window.visualViewport?.addEventListener('resize', fitMenuToViewport);
    window.visualViewport?.addEventListener('scroll', fitMenuToViewport);
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);

    return () => {
      window.removeEventListener('resize', fitMenuToViewport);
      window.visualViewport?.removeEventListener('resize', fitMenuToViewport);
      window.visualViewport?.removeEventListener('scroll', fitMenuToViewport);
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!templateSaved) {
      return undefined;
    }

    const timer = window.setTimeout(() => setTemplateSaved(false), 1400);
    return () => window.clearTimeout(timer);
  }, [templateSaved]);

  return (
    <div ref={controlRef} className="min-w-0 flex-1 md:relative md:max-w-[280px] md:flex-none">
      <div className="active-workout-shortcut relative isolate flex min-w-0 items-stretch rounded-sm border border-amber/55 bg-amber-soft">
        {progress !== null && (
          <span role="progressbar" aria-label={`Trainingsfortschritt ${workout.name}`}
            aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}
            className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit]">
            <span className="block h-full bg-emerald-500/25 transition-[width] motion-reduce:transition-none"
              style={{ width: `${progress}%` }} />
          </span>
        )}
        <Link
          to={trainingTarget}
          className="min-w-0 flex-1 px-2.5 py-1.5 transition hover:bg-amber/10"
          aria-label={`Aktives Workout öffnen: ${workout.name}`}
        >
          <span className="block text-[9px] font-bold uppercase tracking-[0.14em] text-amber-deep">
            Läuft{progress !== null && ` · ${progress} %`}
          </span>
          <span className="block truncate text-xs font-bold text-ink sm:text-sm">{workout.name}</span>
        </Link>
        <button
          type="button"
          onClick={() => setMenuOpen((open) => !open)}
          className={`flex w-11 shrink-0 items-center justify-center border-l border-amber/40 text-lg text-amber-deep transition hover:bg-amber/15 ${
            menuOpen ? 'bg-amber/15' : ''
          }`}
          aria-label="Aktives Workout verwalten"
          title="Aktives Workout verwalten"
          aria-expanded={menuOpen}
          aria-controls={menuId}
        >
          <span aria-hidden="true">⚙</span>
        </button>
      </div>

      {menuOpen ? (
        <section
          ref={menuRef}
          id={menuId}
          className="panel absolute inset-x-3 top-full z-[70] mt-2 max-h-[calc(100dvh-9rem)] overflow-y-auto overscroll-contain p-3 shadow-panel sm:inset-x-5 sm:p-4 md:left-auto md:right-0 md:w-[22rem] md:max-h-[calc(100dvh-6rem)]"
          style={menuMaxHeight === null ? undefined : { maxHeight: menuMaxHeight }}
        >
          <label htmlFor="active-workout-name" className="eyebrow mb-2 block">
            Name
          </label>
          <input
            id="active-workout-name"
            className="field font-display text-base font-bold"
            value={usesDefaultName ? '' : workout.name}
            onChange={(event) => updateWorkoutName(workout.id, event.target.value)}
            onBlur={() => {
              if (!workout.name.trim()) {
                updateWorkoutName(workout.id, 'Freies Workout');
              }
            }}
            placeholder="Freies Workout"
            autoComplete="off"
          />
          <div className="mt-3 grid gap-2">
            <button
              type="button"
              disabled={!canComplete}
              title={canComplete ? '' : 'Speichere mindestens einen Satz, bevor du das Workout abschließt.'}
              onClick={() => {
                completeWorkout(workout.id);
                navigate(`/workouts/${workout.id}`);
              }}
              className="action-button w-full"
            >
              Abschließen
            </button>
            <button
              type="button"
              onClick={() => {
                saveWorkoutAsTemplate(workout.id);
                setTemplateSaved(true);
              }}
              className={`secondary-button w-full ${templateSaved ? 'border-amber/60 bg-amber-soft' : ''}`}
            >
              {templateSaved ? 'Gespeichert' : 'Als Vorlage speichern'}
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm(`Workout "${workout.name}" wirklich löschen?`)) {
                  deleteWorkout(workout.id);
                  navigate('/');
                }
              }}
              className="danger-button w-full"
            >
              Workout löschen
            </button>
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default function AppShell() {
  const location = useLocation();
  const { state, activeWorkoutId } = useAppData();
  const mainRef = useRef(null);
  const activeWorkout = state.workouts.find(
    (workout) => workout.id === activeWorkoutId && !workout.completedAt,
  );
  const trainingTarget = activeWorkout
    ? `/workouts/${encodeURIComponent(activeWorkout.id)}/edit`
    : '/workouts/start';

  useEffect(() => {
    mainRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [location.pathname]);

  return (
    <div
      data-app-shell
      className="flex h-[100dvh] min-h-0 flex-col overflow-hidden md:h-auto md:min-h-[100dvh] md:overflow-visible"
    >
      <AppUpdateNotice />
      <header
        className={`relative z-40 shrink-0 border-b backdrop-blur-xl md:sticky md:top-0 ${
          activeWorkout
            ? 'app-header-active border-amber/55'
            : 'border-line bg-paper/90'
        }`}
      >
        <div className="mx-auto flex max-w-7xl items-center gap-2 px-3 py-2.5 sm:gap-4 sm:px-5">
          <Link to="/" className="flex shrink-0 items-center" aria-label="Zur Übersicht">
            <span className="relative flex h-10 w-10 items-center justify-center" aria-hidden="true">
              <span className="absolute inset-[2px] rounded-full border-2 border-amber" />
              <span className="-skew-x-12 font-display text-base font-black tracking-[-0.12em] text-amber">
                HG
              </span>
              <span className="absolute -bottom-1 -right-1 px-0.5 font-display text-[7px] font-bold leading-3 tracking-tight text-muted">
                {displayVersion}
              </span>
            </span>
          </Link>

          <div className="hidden flex-1 md:block">
            <AppNavigation trainingTarget={trainingTarget} hasActiveWorkout={Boolean(activeWorkout)} />
          </div>

          {activeWorkout ? (
            <ActiveWorkoutControl workout={activeWorkout} trainingTarget={trainingTarget} />
          ) : null}

          <div className="ml-auto flex items-center gap-2">
            {!activeWorkout ? <NewWorkoutControl /> : null}
            <SyncIndicator compact />
            <div className="hidden lg:block">
              <BackupControls compact />
            </div>
            <AppSettings />
          </div>
        </div>
      </header>

      <main
        ref={mainRef}
        data-app-scroll-container
        className="mx-auto min-h-0 w-full max-w-7xl flex-1 overflow-y-auto overscroll-contain px-3 pb-4 pt-4 [-webkit-overflow-scrolling:touch] sm:px-5 sm:pt-6 md:overflow-visible md:overscroll-auto md:pb-8"
      >
        <Outlet />
      </main>

      <div
        data-mobile-navigation
        className="relative z-50 h-[calc(4rem+env(safe-area-inset-bottom))] shrink-0 bg-surface md:hidden"
      >
        <AppNavigation mobile trainingTarget={trainingTarget} hasActiveWorkout={Boolean(activeWorkout)} />
      </div>
    </div>
  );
}
