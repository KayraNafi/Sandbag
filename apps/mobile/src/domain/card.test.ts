import type { Entry, LoggedWorkout, PostView, Run } from '@sandbag/shared';
import { describe, expect, it } from 'vitest';
import { postCardData, runCard, streakOn, weekCard, workoutCard, wrappedCard } from './card';
import { buildHistory } from './history';

const entry = (name: string, weight: number | null, extra: Partial<Entry> = {}): Entry => ({
  id: `${name}-${weight}`, name, kind: 'strength', sets: 3, reps: 8, weight, perSide: false, rpe: 8, minutes: null, note: '', ...extra,
});
const logged = (id: string, date: string, entries: Entry[]): LoggedWorkout => ({
  id, date, title: id, savedWorkoutId: null, entries, updatedAt: 1, deleted: false,
});
const run = (id: string, date: string, extra: Partial<Run> = {}): Run => ({
  id, date, activity: 'run', distanceKm: 5, seconds: 1500, note: '', updatedAt: 1, deleted: false, ...extra,
});

describe('a session’s card', () => {
  const before = logged('Push', '2026-11-02', [entry('Bench press', 80)]);
  const today = logged('Push', '2026-11-09', [entry('Bench press', 85), entry('Triceps pushdown', 30)]);
  const card = workoutCard(today, { index: buildHistory([today, before]), streak: 3 });

  it('leads with kilos moved, then sets and the streak', () => {
    expect(card.headline).toEqual({ value: '2,760', label: 'KG MOVED' });
    expect(card.facts).toEqual([{ value: '6', label: 'SETS' }, { value: '3', label: 'WEEKS' }]);
  });

  it('lists each lift by its top set, and the ones that beat their best', () => {
    expect(card.lines).toEqual([{ name: 'Bench press', value: '85 kg × 8' }, { name: 'Triceps pushdown', value: '30 kg × 8' }]);
    expect(card.bests).toEqual(['Bench press']);
  });

  it('lights the muscles worked, triceps hardest with bench helping the pushdowns', () => {
    expect(card.load).toEqual({ triceps: 1, chest: 3 / 4.5, shoulders: 1.5 / 4.5 });
  });

  it('counts sets when there’s nothing to weigh, and leaves joke weights out', () => {
    const bodyweight = workoutCard(logged('Abs', '2026-11-09', [entry('Plank', null, { kind: 'time', sets: null, minutes: 3 }), entry('Crunch', null)]), { index: new Map(), streak: 1 });
    expect(bodyweight.headline).toEqual({ value: '3', label: 'SETS DONE' });
    expect(bodyweight.facts).toEqual([]);
    // A lift with no count is one set, as everywhere else.
    expect(workoutCard(logged('Quick', '2026-11-09', [entry('Dumbbell bench press', null, { sets: null, reps: null })]), { index: new Map(), streak: 1 }).headline).toEqual({ value: '1', label: 'SET DONE' });
    expect(workoutCard(logged('Lies', '2026-11-09', [entry('Bench press', 1900)]), { index: new Map(), streak: 1 }).headline.label).toBe('SETS DONE');
  });
});

describe('a run’s card', () => {
  it('leads with the distance, and names a new PB', () => {
    const card = runCard(run('b', '2026-11-09', { seconds: 1450 }), [run('a', '2026-11-02')]);
    expect(card.headline).toEqual({ value: '5', label: 'KM' });
    expect(card.facts).toEqual([{ value: '24:10', label: 'TIME' }, { value: '4:50', label: 'MIN/KM' }]);
    expect(card.bests).toEqual(['5k PB']);
    expect(card.load).toBeNull();
  });

  it('only counts earlier runs against it', () => {
    expect(runCard(run('a', '2026-11-02'), [run('a', '2026-11-02'), run('b', '2026-11-09', { seconds: 1450 })]).bests).toEqual([]);
  });
});

describe('the streak on a card', () => {
  it('is the one it was that day', () => {
    const weeks = ['2026-10-20', '2026-10-21', '2026-10-27', '2026-10-28', '2026-11-03', '2026-11-04'].map((date) => logged(date, date, [entry('Squat', 100)]));
    expect(streakOn(weeks, 2, '2026-10-28')).toBe(2);
    expect(streakOn(weeks, 2, '2026-11-04')).toBe(3);
  });
});

describe('a month’s wrapped', () => {
  const all = [
    logged('Old', '2026-10-20', [entry('Bench press', 80)]),
    logged('A', '2026-11-02', [entry('Bench press', 85), entry('Squat', 100)]),
    logged('B', '2026-11-09', [entry('Bench press', 82.5)]),
  ];
  const card = wrappedCard('2026-11', all, [run('r1', '2026-11-05', { distanceKm: 5 }), run('r0', '2026-10-05')]);

  it('adds up only that month, with the sessions and the distance on foot', () => {
    expect(card.title).toBe('November wrapped');
    expect(card.headline).toEqual({ value: '6,420', label: 'KG MOVED' });
    expect(card.facts).toEqual([{ value: '2', label: 'SESSIONS' }, { value: '9', label: 'SETS' }, { value: '5', label: 'KM ON FOOT' }]);
  });

  it('ranks new bests first, then heaviest (doubling per-side weights)', () => {
    expect(card.lines).toEqual([{ name: 'Bench press', value: '85 kg × 8' }, { name: 'Squat', value: '100 kg × 8' }]);
    expect(card.bests).toEqual(['Bench press']);
    const perSideCard = wrappedCard('2026-11', [
      logged('A', '2026-11-02', [entry('Crunch', 54), entry('Pec deck', 72), entry('Plate-loaded chest press', 65, { perSide: true })]),
      logged('B', '2026-11-09', [entry('Crunch', 54)]),
    ], []);
    expect(perSideCard.lines.map((line) => line.name)).toEqual(['Plate-loaded chest press', 'Pec deck', 'Crunch']);
    expect(perSideCard.lines[0]?.value).toBe('65 kg/side × 8');
  });
});

describe('session verdicts and Crew post cards', () => {
  it('flags suspiciously low RPE as high sandbag risk and hides weights when requested', () => {
    const post: PostView = {
      id: 'p1',
      kind: 'workout',
      author: { id: 'u1', username: 'seif', displayName: 'Seif', avatar: 'shades' },
      title: 'Push',
      caption: 'Too easy.',
      showWeights: false,
      entries: [entry('Bench press', 80, { rpe: 5.5 })],
      run: null,
      cardLook: 'receipt',
      createdAt: '2026-12-07T10:00:00.000Z',
      reactions: [],
      replyCount: 0,
      callCount: 0,
      liveCalls: 0,
      saveCount: 0,
      savedByMe: false,
    };
    const hidden = postCardData(post, true);
    expect(hidden.headline).toEqual({ value: '3', label: 'SETS DONE' });
    expect(hidden.lines).toEqual([{ name: 'Bench press', value: '3 × 8' }]);
    expect(hidden.verdict?.stamp).toBe('SANDBAG RISK: HIGH');
    expect(hidden.receiptExtras).toContainEqual({ label: 'WEIGHTS', value: 'CLASSIFIED' });
  });

  it('picks the heaviest lift by default when there is no new best or cleared call', () => {
    const w = logged('Upper', '2026-12-07', [
      entry('Lateral raise', 15, { reps: 15 }),
      entry('Lat pulldown', 100, { reps: 6 }),
      entry('Hammer curl', 22.5, { reps: 10 }),
    ]);
    const card = workoutCard(w, { index: new Map(), streak: 1 });
    expect(card.featuredIndex).toBe(1);
  });

  it('builds a weekly summary card with goal progress and new bests', () => {
    const all = [
      logged('Old', '2026-11-25', [entry('Bench press', 80)]),
      logged('Mon', '2026-11-30', [entry('Bench press', 85)]),
      logged('Wed', '2026-12-02', [entry('Squat', 100)]),
      logged('Fri', '2026-12-04', [entry('Bench press', 82.5)]),
    ];
    const card = weekCard('2026-11-30', all, [run('r1', '2026-12-01', { distanceKm: 5 })], { goals: 3 });
    expect(card.bests).toEqual(['Bench press']);
    expect(card.verdict?.stamp).toBe('WEEK CRUSHED');
    expect(card.facts).toContainEqual({ value: '3', label: 'SESSIONS' });
  });
});
