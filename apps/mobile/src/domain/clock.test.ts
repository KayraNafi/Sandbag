import { afterEach, describe, expect, it, vi } from 'vitest';
import { createClock } from './clock';
import { agoShort } from './format';

afterEach(() => {
  vi.useRealTimers();
});

describe('createClock', () => {
  it('ticks on an interval while subscribed and stops once everyone unsubscribes', () => {
    vi.useFakeTimers();
    let time = Date.parse('2026-12-08T00:00:00.000Z');
    const clock = createClock(() => time, 30_000);
    const seen: number[] = [];

    const stop = clock.subscribe(() => seen.push(clock.now()));
    time += 30_000;
    vi.advanceTimersByTime(30_000);
    expect(seen).toEqual([time]);

    stop();
    time += 60_000;
    vi.advanceTimersByTime(60_000);
    expect(seen).toHaveLength(1);
  });

  it('updates relative times immediately on refresh after the app wakes hours later', () => {
    vi.useFakeTimers();
    const postedAt = '2026-12-08T00:00:00.000Z';
    let time = Date.parse(postedAt) + 5_000;
    const clock = createClock(() => time, 30_000);
    const labels: string[] = [];

    const stop = clock.subscribe(() => labels.push(agoShort(postedAt, clock.now())));
    expect(agoShort(postedAt, clock.now())).toBe('now');

    // Timers pause while backgrounded for 10 hours; returning to the app refreshes the clock.
    time = Date.parse(postedAt) + 10 * 3_600_000;
    clock.refresh();
    expect(labels).toEqual(['10h']);
    stop();
  });

  it('catches up immediately when a new subscriber joins after the clock was idle', () => {
    vi.useFakeTimers();
    let time = Date.parse('2026-12-08T00:00:00.000Z');
    const clock = createClock(() => time, 30_000);

    const stopFirst = clock.subscribe(() => {});
    stopFirst();

    time += 4 * 3_600_000;
    const stopSecond = clock.subscribe(() => {});
    expect(clock.now()).toBe(time);
    stopSecond();
  });

  it('does not notify listeners when refresh sees the same timestamp', () => {
    vi.useFakeTimers();
    const time = Date.parse('2026-12-08T00:00:00.000Z');
    const clock = createClock(() => time, 30_000);
    const onTick = vi.fn();

    const stop = clock.subscribe(onTick);
    clock.refresh();
    expect(onTick).not.toHaveBeenCalled();
    stop();
  });
});
