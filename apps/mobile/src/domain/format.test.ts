import { describe, expect, it } from 'vitest';
import type { Entry } from '@sandbag/shared';
import { agoLong, agoShort, agoText, backfillDates, clock, daysLeft, nudge, dayLabel, isOverMax, parseNumber, setsReps, summary } from './format';

describe('typed numbers', () => {
  it('reads decimals with either separator, and nothing from blanks', () => {
    expect(parseNumber('12,5', 2000)).toBe(12.5);
    expect(parseNumber('12.5', 2000)).toBe(12.5);
    expect(parseNumber('  ', 2000)).toBeNull();
    expect(parseNumber('abc', 2000)).toBeNull();
  });

  it('notices anything over the limit, however long, but not the limit itself', () => {
    expect(isOverMax('2000', 2000)).toBe(false);
    expect(isOverMax('2000,5', 2000)).toBe(true);
    expect(isOverMax('9999999', 2000)).toBe(true);
    expect(isOverMax('9'.repeat(400), 2000)).toBe(true);
    expect(isOverMax('', 2000)).toBe(false);
    expect(isOverMax('abc', 2000)).toBe(false);
  });
});

describe('setsReps', () => {
  it('lists each set when they differ', () => {
    expect(setsReps({ sets: 3, reps: 8, setReps: [8, 8, 6] })).toBe('8, 8, 6');
    expect(setsReps({ sets: 3, reps: 8, setReps: [8, null, 6] })).toBe('8, –, 6');
  });

  it('falls back to sets × reps without a list, or when the list no longer fits', () => {
    expect(setsReps({ sets: 3, reps: 8 })).toBe('3 × 8');
    expect(setsReps({ sets: 4, reps: 8, setReps: [8, 8, 6] })).toBe('4 × 8');
  });
});

describe('nudge', () => {
  it('steps onto the grid of the jump', () => {
    expect(nudge(60, 2.5)).toBe(62.5);
    expect(nudge(61, 2.5)).toBe(62.5);
    expect(nudge(61, -2.5)).toBe(60);
    expect(nudge(1, -2.5)).toBe(0);
  });
});

describe('clock', () => {
  it('shows minutes and seconds, rounding up so it never shows 0:00 early', () => {
    expect(clock(65)).toBe('1:05');
    expect(clock(0.2)).toBe('0:01');
    expect(clock(-3)).toBe('0:00');
  });
});

describe('summary', () => {
  const bench: Entry = { id: 'b', name: 'Bench', kind: 'strength', sets: 3, reps: 8, weight: 70, perSide: false, rpe: null, minutes: null, note: '' };

  it('pairs each weight with its reps when the weights differ', () => {
    expect(summary({ ...bench, setWeights: [60, 65, 70], setReps: [10, 8, 5] })).toBe('60×10, 65×8, 70×5 kg');
    expect(summary({ ...bench, setWeights: [60, 65, 70], perSide: true })).toBe('60×8, 65×8, 70×8 kg each side');
  });

  it('says which sets were drop sets', () => {
    expect(summary({ ...bench, rpe: 10, setDrops: [false, false, true] })).toBe('70 kg · 3 × 8 · drop set · RPE 10');
    expect(summary({ ...bench, setDrops: [false, true, true] })).toBe('70 kg · 3 × 8 · 2 drop sets');
  });

  it('keeps one weight and sets × reps otherwise', () => {
    expect(summary(bench)).toBe('70 kg · 3 × 8');
  });
});

describe('backfillDates', () => {
  it('offers today and the seven days before it, newest first', () => {
    expect(backfillDates('2026-11-02')).toEqual([
      '2026-11-02', '2026-11-01', '2026-10-31', '2026-10-30', '2026-10-29', '2026-10-28', '2026-10-27', '2026-10-26',
    ]);
  });

  it('crosses a year boundary', () => {
    expect(backfillDates('2026-01-03').at(-1)).toBe('2025-12-27');
  });
});

describe('dayLabel', () => {
  it('names the recent days and dates the rest', () => {
    expect(dayLabel('2026-11-02', '2026-11-02')).toBe('Today');
    expect(dayLabel('2026-11-01', '2026-11-02')).toBe('Yesterday');
    expect(dayLabel('2026-10-26', '2026-11-02')).toContain('26 Oct');
  });
});

describe('relative times', () => {
  it('formats elapsed times against the provided wall clock', () => {
    const start = '2026-12-08T00:00:00.000Z';
    const base = Date.parse(start);
    expect(agoShort(start, base + 10_000)).toBe('now');
    expect(agoLong(start, base + 10_000)).toBe('just now');
    expect(agoShort(start, base + 5 * 60_000)).toBe('5m');
    expect(agoShort(start, base + 10 * 3_600_000)).toBe('10h');
    expect(agoLong(start, base + 10 * 3_600_000)).toBe('10h ago');
    expect(agoShort(start, base + 3 * 86_400_000)).toBe('3d');
  });

  it('formats calendar days relative to the given day', () => {
    expect(agoText('2026-12-08', '2026-12-08')).toBe('today');
    expect(agoText('2026-12-07', '2026-12-08')).toBe('yesterday');
    expect(agoText('2026-12-05', '2026-12-08')).toBe('3 days ago');
  });

  it('formats days left relative to the given clock', () => {
    const base = Date.parse('2026-12-08T00:00:00.000Z');
    expect(daysLeft('2026-12-11T00:00:00.000Z', base)).toBe('3 days left');
    expect(daysLeft('2026-12-08T12:00:00.000Z', base)).toBe('last day');
  });
});
