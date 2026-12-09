import { useSyncExternalStore } from 'react';
import { agoLong, agoShort, daysLeft, today } from './format';

/** Half a minute: short enough that "now" flips to "1m" on time without waking the UI every second. */
export const CLOCK_TICK_MS = 30_000;

export type Clock = {
  now: () => number;
  refresh: () => void;
  subscribe: (listener: () => void) => () => void;
};

/**
 * Shared wall clock for relative times ("now", "10h", "today"). Starts ticking only while something is
 * subscribed and stops when the last listener leaves, so screens stay live without per-card timers.
 */
export function createClock(
  getNow: () => number = Date.now,
  tickMs: number = CLOCK_TICK_MS,
): Clock {
  let current = getNow();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | null = null;

  const refresh = () => {
    const next = getNow();
    if (next === current) return;
    current = next;
    for (const listener of listeners) listener();
  };

  const subscribe = (listener: () => void) => {
    if (!listeners.size) {
      // Catch up immediately in case the clock was idle while no screen was listening.
      current = getNow();
      timer = setInterval(refresh, tickMs);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size && timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    };
  };

  return { now: () => current, refresh, subscribe };
}

export const clock = createClock();

export const refreshClock = () => clock.refresh();

/** Subscribes to a primitive derived from the shared clock; only re-renders when the output changes. */
export function useClockValue<T>(select: (now: number) => T): T {
  const snapshot = () => select(clock.now());
  return useSyncExternalStore(clock.subscribe, snapshot, snapshot);
}

export const useToday = () => useClockValue((now) => today(now));
export const useAgoShort = (isoTime: string) => useClockValue((now) => agoShort(isoTime, now));
export const useAgoLong = (isoTime: string) => useClockValue((now) => agoLong(isoTime, now));
export const useDaysLeft = (isoTime: string) => useClockValue((now) => daysLeft(isoTime, now));
