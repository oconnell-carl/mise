import { BellRing, Pause, Play, RotateCcw, Volume2, VolumeX, X } from 'lucide-react';
import { formatCountdown, type KitchenTimerState } from '../../shared/kitchenTimers.js';

interface Props {
  activeTimers: KitchenTimerState[];
  soundEnabled: boolean;
  onToggleSound: () => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
  onRestart: (id: string) => void;
  onDismiss: (id: string) => void;
}

export function KitchenTimerDock({
  activeTimers,
  soundEnabled,
  onToggleSound,
  onPause,
  onResume,
  onRestart,
  onDismiss,
}: Props) {
  if (activeTimers.length === 0) {
    return null;
  }

  const completedTimers = activeTimers.filter((t) => t.status === 'done');
  const completedCount = completedTimers.length;

  return (
    <aside
      aria-label="Active kitchen timers"
      className="fixed inset-x-4 bottom-[calc(max(0.75rem,env(safe-area-inset-bottom))+4.75rem)] z-30 mx-auto max-w-md rounded-2xl border border-ivory/15 bg-ink/96 px-3.5 py-2.5 text-ivory shadow-[var(--shadow-floating)] backdrop-blur-sm sm:inset-x-3 sm:bottom-5 sm:max-w-2xl"
    >
      <div role="status" aria-live="polite" className="sr-only">
        {completedCount > 0
          ? `${completedTimers.map((t) => t.label).join(', ')} timer complete`
          : ''}
      </div>

      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.06em] text-copper-light">
          <BellRing className="h-3.5 w-3.5 stroke-[2]" />
          <span>
            {activeTimers.length} active {activeTimers.length === 1 ? 'timer' : 'timers'}
            {completedCount > 0 ? ` · ${completedCount} done` : ''}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleSound}
          aria-pressed={soundEnabled}
          aria-label="Timer completion chime"
          className="inline-flex items-center gap-1 rounded-lg bg-ivory/10 px-2 py-1 text-[11px] font-medium text-ivory/85 transition-colors hover:bg-ivory/18 hover:text-ivory"
        >
          {soundEnabled ? (
            <>
              <Volume2 className="h-3 w-3 stroke-[2]" />
              <span>Chime on</span>
            </>
          ) : (
            <>
              <VolumeX className="h-3 w-3 stroke-[2]" />
              <span>Muted</span>
            </>
          )}
        </button>
      </div>

      <div className="flex flex-col gap-1.5">
        {activeTimers.map((timer) => {
          const isDone = timer.status === 'done';
          const isRunning = timer.status === 'running';
          return (
            <div
              key={timer.id}
              data-dock-timer-id={timer.id}
              data-dock-timer-status={timer.status}
              className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 ${
                isDone ? 'bg-herb text-ivory' : 'bg-ivory/8 text-ivory'
              }`}
            >
              <div className="flex min-w-0 items-baseline gap-2.5">
                <span className="font-mono text-sm font-bold tabular-nums">
                  {isDone ? '00:00' : formatCountdown(timer.remainingSeconds)}
                </span>
                <span className="truncate text-xs font-medium text-ivory/90">
                  {timer.label}
                  {isDone ? ' — Ready' : isRunning ? '' : ' (Paused)'}
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {isRunning ? (
                  <button
                    type="button"
                    onClick={() => onPause(timer.id)}
                    aria-label={`Pause ${timer.label} timer`}
                    className="inline-flex items-center gap-1 rounded-lg bg-ivory/14 px-2 py-1 text-[11px] font-semibold text-ivory transition-colors hover:bg-ivory/24"
                  >
                    <Pause className="h-3 w-3 stroke-[2]" />
                    <span>Pause</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onResume(timer.id)}
                    aria-label={isDone ? `Restart ${timer.label} timer` : `Resume ${timer.label} timer`}
                    className="inline-flex items-center gap-1 rounded-lg bg-copper px-2 py-1 text-[11px] font-semibold text-ivory transition-colors hover:bg-copper-hover"
                  >
                    <Play className="h-3 w-3 stroke-[2]" />
                    <span>{isDone ? 'Restart' : 'Resume'}</span>
                  </button>
                )}

                {!isDone && (
                  <button
                    type="button"
                    onClick={() => onRestart(timer.id)}
                    aria-label={`Restart ${timer.label} timer`}
                    title="Restart from full duration"
                    className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-ivory/12 text-ivory/85 transition-colors hover:bg-ivory/22 hover:text-ivory"
                  >
                    <RotateCcw className="h-3 w-3 stroke-[2]" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onDismiss(timer.id)}
                  aria-label={`Dismiss ${timer.label} timer`}
                  title="Dismiss timer"
                  className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-ivory/12 text-ivory/85 transition-colors hover:bg-ivory/22 hover:text-ivory"
                >
                  <X className="h-3 w-3 stroke-[2]" />
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </aside>
  );
}
