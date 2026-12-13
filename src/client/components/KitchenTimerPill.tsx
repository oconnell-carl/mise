import { BellRing, Clock, Pause, Play, RotateCcw, X } from 'lucide-react';
import {
  formatCountdown,
  type KitchenTimerDescriptor,
  type KitchenTimerState,
} from '../../shared/kitchenTimers.js';

interface Props {
  descriptor: KitchenTimerDescriptor;
  timer?: KitchenTimerState;
  compact?: boolean;
  subtleTone?: boolean;
  onToggleStartPause: (descriptor: KitchenTimerDescriptor) => void;
  onRestart: (id: string) => void;
  onDismiss: (id: string) => void;
}

export function KitchenTimerPill({
  descriptor,
  timer,
  compact = false,
  subtleTone = false,
  onToggleStartPause,
  onRestart,
  onDismiss,
}: Props) {
  const status = timer?.status ?? 'idle';
  const idleLabel = compact ? `${descriptor.durationMin}m` : `${descriptor.durationMin} min`;
  const countdownText = timer ? formatCountdown(timer.remainingSeconds) : idleLabel;

  const mainButtonClass =
    status === 'running'
      ? 'border-copper bg-copper text-ivory hover:bg-copper-hover'
      : status === 'done'
        ? 'border-herb bg-herb-soft text-herb hover:brightness-95'
        : status === 'paused'
          ? 'border-saffron/60 bg-saffron-soft text-ink hover:brightness-95'
          : subtleTone
            ? 'border-herb/30 bg-ivory text-herb hover:border-copper/50 hover:text-copper'
            : 'border-rule bg-linen text-umber hover:border-copper/50 hover:bg-copper-soft/50 hover:text-copper';

  const mainAriaLabel =
    status === 'running'
      ? `Pause ${descriptor.label} timer (${countdownText} remaining)`
      : status === 'paused'
        ? `Resume ${descriptor.label} timer (${countdownText} remaining)`
        : status === 'done'
          ? `Restart ${descriptor.label} timer (${descriptor.durationMin} min)`
          : `Start ${descriptor.durationMin} minute timer for ${descriptor.label}`;

  return (
    <span
      className="inline-flex flex-wrap items-center justify-center gap-1"
      data-timer-id={descriptor.id}
      data-timer-status={status}
    >
      <button
        type="button"
        onClick={() => onToggleStartPause(descriptor)}
        aria-label={mainAriaLabel}
        className={`inline-flex items-center gap-1 rounded-full border font-mono font-semibold tabular-nums transition-colors duration-150 ${
          compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'
        } ${mainButtonClass}`}
      >
        {status === 'running' ? (
          <>
            <Clock className="h-2.5 w-2.5 stroke-[2]" />
            <span>{countdownText}</span>
            <Pause className="h-2.5 w-2.5 stroke-[2.25]" />
          </>
        ) : status === 'paused' ? (
          <>
            <Play className="h-2.5 w-2.5 stroke-[2.25]" />
            <span>{countdownText}</span>
          </>
        ) : status === 'done' ? (
          <>
            <BellRing className="h-2.5 w-2.5 stroke-[2]" />
            <span>00:00 Done</span>
          </>
        ) : (
          <>
            <Clock className="h-2.5 w-2.5 stroke-[1.75]" />
            <span>{idleLabel}</span>
          </>
        )}
      </button>

      {status !== 'idle' && (
        <>
          <button
            type="button"
            onClick={() => onRestart(descriptor.id)}
            aria-label={`Restart ${descriptor.label} timer`}
            title="Restart timer"
            className={`inline-flex items-center justify-center rounded-full border border-rule bg-ivory text-umber transition-colors duration-150 hover:border-ink/40 hover:bg-stone hover:text-ink ${
              compact ? 'h-5 w-5' : 'h-6 w-6'
            }`}
          >
            <RotateCcw className="h-2.5 w-2.5 stroke-[2]" />
          </button>

          <button
            type="button"
            onClick={() => onDismiss(descriptor.id)}
            aria-label={`Clear ${descriptor.label} timer`}
            title="Clear timer"
            className={`inline-flex items-center justify-center rounded-full border border-rule bg-ivory text-umber transition-colors duration-150 hover:border-ink/40 hover:bg-stone hover:text-ink ${
              compact ? 'h-5 w-5' : 'h-6 w-6'
            }`}
          >
            <X className="h-2.5 w-2.5 stroke-[2]" />
          </button>
        </>
      )}
    </span>
  );
}
