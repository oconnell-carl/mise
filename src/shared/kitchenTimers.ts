export type KitchenTimerStatus = 'idle' | 'running' | 'paused' | 'done';

export interface KitchenTimerDescriptor {
  id: string;
  label: string;
  durationMin: number;
}

export interface KitchenTimerState {
  id: string;
  label: string;
  totalSeconds: number;
  remainingSeconds: number;
  status: KitchenTimerStatus;
  endsAtMs: number | null;
}

export interface TickTimersResult {
  timers: Record<string, KitchenTimerState>;
  newlyCompletedIds: string[];
  changed: boolean;
}

export function durationMinutesToSeconds(durationMin: number): number {
  if (!Number.isFinite(durationMin) || durationMin <= 0) {
    return 0;
  }
  return Math.max(1, Math.round(durationMin * 60));
}

export function formatCountdown(remainingSeconds: number): string {
  const safeSeconds = Number.isFinite(remainingSeconds)
    ? Math.max(0, Math.floor(remainingSeconds))
    : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const seconds = safeSeconds % 60;
  const pad = (value: number): string => String(value).padStart(2, '0');
  if (hours > 0) {
    return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  }
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function startOrResumeTimer(
  existing: KitchenTimerState | undefined,
  descriptor: KitchenTimerDescriptor,
  nowMs: number
): KitchenTimerState | null {
  const totalSeconds = durationMinutesToSeconds(descriptor.durationMin);
  if (totalSeconds <= 0) {
    return null;
  }

  if (existing && existing.status === 'running') {
    return existing;
  }

  if (existing && existing.status === 'paused' && existing.remainingSeconds > 0) {
    const clampedRemaining = Math.min(existing.remainingSeconds, totalSeconds);
    return {
      ...existing,
      label: descriptor.label,
      totalSeconds,
      remainingSeconds: clampedRemaining,
      status: 'running',
      endsAtMs: nowMs + clampedRemaining * 1000,
    };
  }

  return {
    id: descriptor.id,
    label: descriptor.label,
    totalSeconds,
    remainingSeconds: totalSeconds,
    status: 'running',
    endsAtMs: nowMs + totalSeconds * 1000,
  };
}

export function pauseTimer(timer: KitchenTimerState, nowMs: number): KitchenTimerState {
  if (timer.status !== 'running') {
    return timer;
  }
  const computedRemaining =
    timer.endsAtMs === null
      ? timer.remainingSeconds
      : Math.max(0, Math.ceil((timer.endsAtMs - nowMs) / 1000));
  const boundedRemaining = Math.min(timer.totalSeconds, computedRemaining);
  if (boundedRemaining <= 0) {
    return {
      ...timer,
      remainingSeconds: 0,
      status: 'done',
      endsAtMs: null,
    };
  }
  return {
    ...timer,
    remainingSeconds: boundedRemaining,
    status: 'paused',
    endsAtMs: null,
  };
}

export function restartTimer(timer: KitchenTimerState, nowMs: number): KitchenTimerState {
  return {
    ...timer,
    remainingSeconds: timer.totalSeconds,
    status: 'running',
    endsAtMs: nowMs + timer.totalSeconds * 1000,
  };
}

export function resetTimer(timer: KitchenTimerState): KitchenTimerState {
  return {
    ...timer,
    remainingSeconds: timer.totalSeconds,
    status: 'idle',
    endsAtMs: null,
  };
}

export function tickTimers(
  timers: Record<string, KitchenTimerState>,
  nowMs: number
): TickTimersResult {
  let changed = false;
  const newlyCompletedIds: string[] = [];
  const next: Record<string, KitchenTimerState> = {};

  for (const [id, timer] of Object.entries(timers)) {
    if (timer.status !== 'running' || timer.endsAtMs === null) {
      next[id] = timer;
      continue;
    }
    const rawRemaining = Math.max(0, Math.ceil((timer.endsAtMs - nowMs) / 1000));
    const boundedRemaining = Math.min(timer.totalSeconds, rawRemaining);
    if (boundedRemaining <= 0) {
      changed = true;
      newlyCompletedIds.push(id);
      next[id] = {
        ...timer,
        remainingSeconds: 0,
        status: 'done',
        endsAtMs: null,
      };
    } else if (boundedRemaining !== timer.remainingSeconds) {
      changed = true;
      next[id] = {
        ...timer,
        remainingSeconds: boundedRemaining,
      };
    } else {
      next[id] = timer;
    }
  }

  return {
    timers: changed ? next : timers,
    newlyCompletedIds,
    changed,
  };
}

const STATUS_PRIORITY: Record<KitchenTimerStatus, number> = {
  done: 0,
  running: 1,
  paused: 2,
  idle: 3,
};

export function getActiveTimers(timers: Record<string, KitchenTimerState>): KitchenTimerState[] {
  return Object.values(timers)
    .filter((timer) => timer.status !== 'idle')
    .sort((a, b) => {
      const rankDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status];
      if (rankDiff !== 0) return rankDiff;
      if (a.remainingSeconds !== b.remainingSeconds) {
        return a.remainingSeconds - b.remainingSeconds;
      }
      return a.label.localeCompare(b.label);
    });
}
