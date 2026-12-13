import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getActiveTimers,
  pauseTimer,
  resetTimer,
  restartTimer,
  startOrResumeTimer,
  tickTimers,
  type KitchenTimerDescriptor,
  type KitchenTimerState,
} from '../../shared/kitchenTimers.js';

interface AudioContextLike {
  currentTime: number;
  destination: AudioDestinationNode;
  createOscillator: () => OscillatorNode;
  createGain: () => GainNode;
  close?: () => Promise<void>;
}

function playSubtleChime(): void {
  if (typeof window === 'undefined') return;
  const win = window as Window & {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  const ctor = win.AudioContext ?? win.webkitAudioContext;
  if (!ctor) return;
  try {
    const ctx = new ctor();
    const notes = [659.25, 880];
    const start = ctx.currentTime;
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const noteStart = start + idx * 0.16;
      const noteEnd = noteStart + 0.24;
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, noteStart);
      gain.gain.setValueAtTime(0.0001, noteStart);
      gain.gain.exponentialRampToValueAtTime(0.08, noteStart + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, noteEnd);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(noteStart);
      osc.stop(noteEnd + 0.02);
    });
    window.setTimeout(() => {
      void ctx.close?.().catch(() => undefined);
    }, 650);
  } catch {
    return;
  }
}

export interface KitchenTimersController {
  timers: Record<string, KitchenTimerState>;
  activeTimers: KitchenTimerState[];
  soundEnabled: boolean;
  toggleSound: () => void;
  toggleStartPause: (descriptor: KitchenTimerDescriptor) => void;
  pauseById: (id: string) => void;
  resumeById: (id: string) => void;
  restartById: (id: string) => void;
  resetById: (id: string) => void;
  dismissById: (id: string) => void;
}

export function useKitchenTimers(recipeId: string): KitchenTimersController {
  const [prevRecipeId, setPrevRecipeId] = useState(recipeId);
  const [timers, setTimers] = useState<Record<string, KitchenTimerState>>({});
  const [soundEnabled, setSoundEnabled] = useState(true);
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const prevDoneIdsRef = useRef<Set<string>>(new Set());

  if (prevRecipeId !== recipeId) {
    setPrevRecipeId(recipeId);
    setTimers({});
  }

  const hasRunningTimer = useMemo(
    () => Object.values(timers).some((timer) => timer.status === 'running'),
    [timers]
  );

  const doneIdsKey = useMemo(
    () =>
      Object.values(timers)
        .filter((timer) => timer.status === 'done')
        .map((timer) => timer.id)
        .sort()
        .join('\0'),
    [timers]
  );

  useEffect(() => {
    const nextDoneIds = new Set(doneIdsKey ? doneIdsKey.split('\0') : []);
    let hasNewlyCompleted = false;
    for (const id of nextDoneIds) {
      if (!prevDoneIdsRef.current.has(id)) {
        hasNewlyCompleted = true;
        break;
      }
    }
    prevDoneIdsRef.current = nextDoneIds;
    if (hasNewlyCompleted && soundEnabledRef.current) {
      playSubtleChime();
    }
  }, [doneIdsKey]);

  useEffect(() => {
    if (!hasRunningTimer) return;
    const intervalId = window.setInterval(() => {
      setTimers((prev) => tickTimers(prev, Date.now()).timers);
    }, 250);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [hasRunningTimer]);

  const toggleStartPause = useCallback((descriptor: KitchenTimerDescriptor) => {
    const now = Date.now();
    setTimers((prev) => {
      const existing = prev[descriptor.id];
      if (existing && existing.status === 'running') {
        return { ...prev, [descriptor.id]: pauseTimer(existing, now) };
      }
      const started = startOrResumeTimer(existing, descriptor, now);
      if (!started) return prev;
      return { ...prev, [descriptor.id]: started };
    });
  }, []);

  const pauseById = useCallback((id: string) => {
    const now = Date.now();
    setTimers((prev) => {
      const existing = prev[id];
      if (!existing || existing.status !== 'running') return prev;
      return { ...prev, [id]: pauseTimer(existing, now) };
    });
  }, []);

  const resumeById = useCallback((id: string) => {
    const now = Date.now();
    setTimers((prev) => {
      const existing = prev[id];
      if (!existing) return prev;
      const started = startOrResumeTimer(
        existing,
        { id: existing.id, label: existing.label, durationMin: existing.totalSeconds / 60 },
        now
      );
      if (!started) return prev;
      return { ...prev, [id]: started };
    });
  }, []);

  const restartById = useCallback((id: string) => {
    const now = Date.now();
    setTimers((prev) => {
      const existing = prev[id];
      if (!existing) return prev;
      return { ...prev, [id]: restartTimer(existing, now) };
    });
  }, []);

  const resetById = useCallback((id: string) => {
    setTimers((prev) => {
      const existing = prev[id];
      if (!existing) return prev;
      return { ...prev, [id]: resetTimer(existing) };
    });
  }, []);

  const dismissById = useCallback((id: string) => {
    setTimers((prev) => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
  }, []);

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => !prev);
  }, []);

  const activeTimers = useMemo(() => getActiveTimers(timers), [timers]);

  return {
    timers,
    activeTimers,
    soundEnabled,
    toggleSound,
    toggleStartPause,
    pauseById,
    resumeById,
    restartById,
    resetById,
    dismissById,
  };
}
