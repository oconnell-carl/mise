import { describe, expect, it } from 'vitest';
import {
  durationMinutesToSeconds,
  formatCountdown,
  getActiveTimers,
  pauseTimer,
  resetTimer,
  restartTimer,
  startOrResumeTimer,
  tickTimers,
  type KitchenTimerState,
} from '../src/shared/kitchenTimers.js';

describe('kitchenTimers', () => {
  it('converts positive durations and rejects invalid values', () => {
    expect(durationMinutesToSeconds(12)).toBe(720);
    expect(durationMinutesToSeconds(0.5)).toBe(30);
    expect(durationMinutesToSeconds(0)).toBe(0);
    expect(durationMinutesToSeconds(-5)).toBe(0);
    expect(durationMinutesToSeconds(Number.NaN)).toBe(0);
    expect(durationMinutesToSeconds(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('formats MM:SS and H:MM:SS cleanly', () => {
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(5)).toBe('00:05');
    expect(formatCountdown(702)).toBe('11:42');
    expect(formatCountdown(3661)).toBe('1:01:01');
    expect(formatCountdown(-10)).toBe('00:00');
    expect(formatCountdown(Number.NaN)).toBe('00:00');
  });

  it('handles start, pause, resume, tick to completion, and reset lifecycle', () => {
    const descriptor = { id: 'step-simmer', label: 'Simmer', durationMin: 2 };
    const started = startOrResumeTimer(undefined, descriptor, 10_000);
    expect(started).toEqual({
      id: 'step-simmer',
      label: 'Simmer',
      totalSeconds: 120,
      remainingSeconds: 120,
      status: 'running',
      endsAtMs: 130_000,
    });

    const afterHalf = tickTimers({ 'step-simmer': started! }, 70_000);
    expect(afterHalf.changed).toBe(true);
    expect(afterHalf.newlyCompletedIds).toEqual([]);
    expect(afterHalf.timers['step-simmer']?.remainingSeconds).toBe(60);

    const paused = pauseTimer(afterHalf.timers['step-simmer']!, 75_000);
    expect(paused.status).toBe('paused');
    expect(paused.remainingSeconds).toBe(55);
    expect(paused.endsAtMs).toBeNull();

    const restartedFromPaused = restartTimer(paused, 90_000);
    expect(restartedFromPaused.status).toBe('running');
    expect(restartedFromPaused.remainingSeconds).toBe(120);
    expect(restartedFromPaused.endsAtMs).toBe(210_000);

    const resumed = startOrResumeTimer(paused, descriptor, 100_000);
    expect(resumed?.status).toBe('running');
    expect(resumed?.remainingSeconds).toBe(55);
    expect(resumed?.endsAtMs).toBe(155_000);

    const done = tickTimers({ 'step-simmer': resumed! }, 155_000);
    expect(done.changed).toBe(true);
    expect(done.newlyCompletedIds).toEqual(['step-simmer']);
    expect(done.timers['step-simmer']?.status).toBe('done');
    expect(done.timers['step-simmer']?.remainingSeconds).toBe(0);

    const tickedAgain = tickTimers(done.timers, 160_000);
    expect(tickedAgain.changed).toBe(false);
    expect(tickedAgain.newlyCompletedIds).toEqual([]);

    const restarted = startOrResumeTimer(done.timers['step-simmer'], descriptor, 200_000);
    expect(restarted?.status).toBe('running');
    expect(restarted?.remainingSeconds).toBe(120);

    const reset = resetTimer(restarted!);
    expect(reset.status).toBe('idle');
    expect(reset.remainingSeconds).toBe(120);
    expect(reset.endsAtMs).toBeNull();
  });

  it('runs multiple concurrent timers and orders active timers with done first then shortest remaining', () => {
    const t1 = startOrResumeTimer(undefined, { id: 'a', label: 'Boil', durationMin: 10 }, 0)!;
    const t2 = startOrResumeTimer(undefined, { id: 'b', label: 'Toast', durationMin: 1 }, 0)!;
    const t3 = pauseTimer(
      startOrResumeTimer(undefined, { id: 'c', label: 'Rest', durationMin: 5 }, 0)!,
      10_000
    );
    const t4 = resetTimer(
      startOrResumeTimer(undefined, { id: 'd', label: 'Idle step', durationMin: 3 }, 0)!
    );

    const ticked = tickTimers({ a: t1, b: t2, c: t3, d: t4 }, 61_000);
    expect(ticked.newlyCompletedIds).toEqual(['b']);

    const ordered = getActiveTimers(ticked.timers);
    expect(ordered.map((t: KitchenTimerState) => t.id)).toEqual(['b', 'a', 'c']);
  });
});
