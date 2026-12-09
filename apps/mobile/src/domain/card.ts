import {
  addDays, bestSet, effectiveGoal, exerciseKey, kmText, voice, muscleLoad, setsOf, newPbOf, runTime, trainedDates, weekStreak,
  type AvatarId, type Entry, type LoggedWorkout, type Muscle, type Goals, type PostView, type RankingPeriod, type RankingRow, type Run,
} from '@sandbag/shared';
import type { WorkoutCallOutcome } from './calls';
import { formatMonth, num, toIsoDate, today } from './format';
import { bestBefore, buildHistory, metricOf, volumeOf, type ExerciseHistory } from './history';
import { pace, speed } from './runs';

/** One number with what it counts. */
export interface CardStat {
  value: string;
  label: string;
}

/** A playful verdict stamped onto the card based on what actually happened in the session. */
export interface CardVerdict {
  stamp: string;
  tone: 'volt' | 'warn' | 'danger';
  note: string;
}

export interface CardAuthor {
  displayName: string;
  avatar: AvatarId;
}

/** What a share card prints, the same for a session and a run, so every look can show either. */
export interface CardData {
  title: string;
  date: string;
  /** The one number the card is about: kilos moved, sets done, or distance. */
  headline: CardStat;
  /** A line about the headline, when there's one to say. */
  quip: string | null;
  /** A few more numbers, smaller. */
  facts: CardStat[];
  /** Each lift with its top set. A run has nothing to itemise, so its facts stand in. */
  lines: { name: string; value: string }[];
  /** Index into `lines` for the most brag-worthy lift (beaten call -> new best -> heaviest). */
  featuredIndex?: number;
  /** What's new on the record: lifts with a new best, or the race a run set a PB at. */
  bests: string[];
  /** How hard each muscle was worked. Absent for a run, which has no honest map. */
  load: Partial<Record<Muscle, number>> | null;
  /** Set on runs and walks so they get their own dedicated card layouts and copy. */
  activity?: 'run' | 'walk';
  /** Distance in km for runs and walks, used to draw the track/trail visual. */
  distanceKm?: number;
  /** Calendar grid data for week / 8-week consistency and monthly wrapped cards. */
  calendar?: { mode: 'weeks' | 'month'; dates: string[]; endDate: string; month?: string; goal?: number; streak?: number };
  /** Crew leaderboard rows for a shareable Podium / Rankings card. */
  rankings?: { period: RankingPeriod; rows: RankingRow[]; myId?: string };
  /** Who lifted it, when available, so their character can sit on the card. */
  author?: CardAuthor | null;
  /** Dynamic Sandbag verdict stamped onto the card. */
  verdict?: CardVerdict | null;
  /** Extra playful lines printed on the receipt look. */
  receiptExtras?: { label: string; value: string }[];
  /** Receipt footer joke tailored to how the session went. */
  receiptFooter?: string;
}

const kilos = (value: number) => value.toLocaleString('en-US');
const setWord = (sets: number) => (sets === 1 ? 'SET' : 'SETS');
const round1 = (value: number) => Math.round(value * 10) / 10;

/** Lifts that beat everything logged before this session's day, with the old and new numbers. */
export function newBests(workout: LoggedWorkout, index: Map<string, ExerciseHistory>): { name: string; text: string }[] {
  return workout.entries.flatMap((entry) => {
    const value = metricOf(entry);
    const previous = bestBefore(index, entry.name, workout.date);
    return value !== null && previous !== null && value > previous
      ? [{ name: entry.name, text: `${num(previous)} → ${num(value)} ${entry.kind === 'time' ? 'min' : 'kg'}` }]
      : [];
  });
}

/** The streak as it stood on a day, so a card for an old session doesn't print today's. */
export function streakOn(workouts: LoggedWorkout[], goals: Goals, date: string): number {
  return weekStreak(trainedDates(workouts.filter((item) => item.date <= date)), goals, date).current;
}

function topSet(entry: Entry, hideWeights = false): string {
  if (entry.kind === 'time') return `${num(entry.minutes ?? 0)} min`;
  if (hideWeights) return `${entry.sets ?? 1} × ${entry.reps ?? '–'}`;
  const best = bestSet(entry);
  if (best) return `${num(best.weight)} ${entry.perSide ? 'kg/side' : 'kg'} × ${best.reps ?? '–'}`;
  return `${entry.sets ?? 1} × ${entry.reps ?? '–'}`;
}

function sessionInsights(entries: Entry[], bests: string[], callOutcomes: WorkoutCallOutcome[] = [], hideWeights = false): {
  verdict: CardVerdict | null;
  receiptExtras: { label: string; value: string }[];
  receiptFooter: string;
} {
  const moved = hideWeights ? 0 : volumeOf({ entries });
  const rpes = entries.map((entry) => entry.rpe).filter((value): value is number => value !== null);
  const avgRpe = rpes.length ? round1(rpes.reduce((sum, value) => sum + value, 0) / rpes.length) : null;
  const maxRpe = rpes.length ? Math.max(...rpes) : null;
  const dropCount = entries.reduce((sum, entry) => sum + (entry.setDrops?.filter(Boolean).length ?? 0), 0);

  const cleared = callOutcomes.find((item) => item.status === 'cleared');
  const caught = callOutcomes.find((item) => item.status === 'caught');
  const failed = callOutcomes.find((item) => item.status === 'failed');
  const watching = callOutcomes.find((item) => item.status === 'watching');

  let verdict: CardVerdict | null = null;
  let receiptFooter = 'THANK YOU FOR NOT SANDBAGGING.';

  if (caught) {
    verdict = { stamp: 'CAUGHT SANDBAGGING', tone: 'danger', note: `${caught.call.caller.displayName} knew it all along.` };
    receiptFooter = 'CAUGHT IN 4K. DOUBLE POINTS.';
  } else if (cleared) {
    verdict = { stamp: 'CALL ANSWERED', tone: 'volt', note: `Proved ${cleared.call.caller.displayName} wrong on ${cleared.call.exercise}.` };
    receiptFooter = 'RECEIPT KEPT AS EVIDENCE.';
  } else if (failed) {
    verdict = { stamp: 'SANDBAG CONFIRMED', tone: 'danger', note: `Didn’t beat ${failed.call.caller.displayName} on ${failed.call.exercise}.` };
    receiptFooter = 'SANDBAG CERTIFIED. WEAR IT WITH PRIDE.';
  } else if (watching) {
    verdict = { stamp: 'ON PROBATION', tone: 'warn', note: `Honest miss on ${watching.call.exercise}. Watching 14 days.` };
    receiptFooter = 'BENEFIT OF THE DOUBT. FOR NOW.';
  } else if (bests.length >= 2) {
    verdict = { stamp: 'SHOWING OFF', tone: 'volt', note: `${bests.length} new bests. Someone check the plates.` };
    receiptFooter = 'SCREENSHOTS OR IT DIDN’T HAPPEN.';
  } else if (bests.length === 1) {
    verdict = { stamp: 'NEW BEST', tone: 'volt', note: `${bests[0]} went up. Alert the press.` };
    receiptFooter = 'THANK YOU FOR NOT SANDBAGGING.';
  } else if (maxRpe === 10) {
    verdict = { stamp: 'RPE 10 (ALLEGED)', tone: 'warn', note: 'Absolute limit, yet here you are typing.' };
    receiptFooter = 'RPE 10 CLAIMED. UNVERIFIED.';
  } else if (avgRpe !== null && avgRpe <= 6.5) {
    verdict = { stamp: 'SANDBAG RISK: HIGH', tone: 'warn', note: `Avg RPE ${num(avgRpe)}. Hoodie stayed on.` };
    receiptFooter = 'NO REFUNDS. ADD SOME WEIGHT NEXT TIME.';
  } else if (dropCount > 0) {
    verdict = { stamp: 'EGO DROPPED', tone: 'volt', note: `${dropCount} drop ${dropCount === 1 ? 'set' : 'sets'}. Gravity won eventually.` };
    receiptFooter = 'THE PIN HIT THE TOP.';
  } else if (hideWeights) {
    verdict = { stamp: 'WEIGHTS CLASSIFIED', tone: 'warn', note: 'Hiding the numbers. Very mysterious.' };
    receiptFooter = 'NOTHING TO SEE HERE. APPARENTLY.';
  } else {
    verdict = { stamp: 'SAFE OFFICE DAY', tone: 'warn', note: 'No new bests. Very sensible. Very suspicious.' };
    receiptFooter = 'A VERY SAFE DAY AT THE OFFICE.';
  }

  const receiptExtras: { label: string; value: string }[] = [];
  if (moved > 0) receiptExtras.push({ label: 'WEIGHT OF', value: voice.liftedThing(moved).toUpperCase() });
  if (hideWeights) receiptExtras.push({ label: 'WEIGHTS', value: 'CLASSIFIED' });
  if (avgRpe !== null) receiptExtras.push({ label: 'AVG EFFORT', value: avgRpe <= 6.5 ? `RPE ${num(avgRpe)} (SUS)` : `RPE ${num(avgRpe)}` });
  if (dropCount > 0) receiptExtras.push({ label: 'DROP SETS', value: String(dropCount) });
  if (cleared) receiptExtras.push({ label: 'CALL VERDICT', value: 'CLEARED (+5)' });
  else if (caught) receiptExtras.push({ label: 'CALL VERDICT', value: 'CAUGHT (-10)' });
  else if (failed) receiptExtras.push({ label: 'CALL VERDICT', value: 'SANDBAGGED (-5)' });
  else if (watching) receiptExtras.push({ label: 'CALL VERDICT', value: 'WATCHING' });

  return { verdict, receiptExtras, receiptFooter };
}

/** Picks the most brag-worthy lift index: cleared call -> new best -> heaviest (by e1RM) -> first. */
function pickFeaturedIndex(entries: Entry[], bests: string[], callOutcomes: WorkoutCallOutcome[] = [], hideWeights = false): number | undefined {
  if (!entries.length) return undefined;
  const cleared = callOutcomes.find((item) => item.status === 'cleared');
  if (cleared) {
    const idx = entries.findIndex((entry) => exerciseKey(entry.name) === exerciseKey(cleared.call.exercise));
    if (idx >= 0) return idx;
  }
  if (bests.length) {
    const idx = entries.findIndex((entry) => exerciseKey(entry.name) === exerciseKey(bests[0]!));
    if (idx >= 0) return idx;
  }
  if (!hideWeights) {
    let bestIdx = -1;
    let bestScore = -1;
    for (let i = 0; i < entries.length; i += 1) {
      const set = bestSet(entries[i]!);
      if (!set) continue;
      // Per-side loads (e.g. 65 kg each side) represent double total load.
      const score = set.max * (entries[i]!.perSide ? 2 : 1);
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) return bestIdx;
  }
  return 0;
}

export function workoutCard(
  workout: LoggedWorkout,
  { index, streak, author, callOutcomes }: { index: Map<string, ExerciseHistory>; streak: number; author?: CardAuthor | null; callOutcomes?: WorkoutCallOutcome[] },
): CardData {
  const moved = volumeOf(workout);
  const sets = workout.entries.reduce((sum, entry) => sum + (entry.kind === 'strength' ? setsOf(entry).length : 0), 0);
  const bests = newBests(workout, index).map((best) => best.name);
  const insights = sessionInsights(workout.entries, bests, callOutcomes);
  const featuredIndex = pickFeaturedIndex(workout.entries, bests, callOutcomes);
  return {
    title: workout.title,
    date: workout.date,
    headline: moved ? { value: kilos(moved), label: 'KG MOVED' } : { value: String(sets), label: `${setWord(sets)} DONE` },
    quip: moved ? voice.lifted(moved) : null,
    facts: [
      ...(moved && sets ? [{ value: String(sets), label: setWord(sets) }] : []),
      ...(streak > 1 ? [{ value: String(streak), label: 'WEEKS' }] : []),
    ],
    lines: workout.entries.map((entry) => ({ name: entry.name, value: topSet(entry) })),
    ...(featuredIndex !== undefined ? { featuredIndex } : {}),
    bests,
    load: muscleLoad(workout.entries),
    ...(author ? { author } : {}),
    ...insights,
  };
}

function footVerdict(activity: 'run' | 'walk', distanceKm: number, pbName: string | null): {
  verdict: CardVerdict;
  receiptExtras: { label: string; value: string }[];
  receiptFooter: string;
} {
  const thing = voice.coveredThing(distanceKm).toUpperCase();
  if (pbName) {
    return {
      verdict: { stamp: `NEW ${pbName.toUpperCase()} PB`, tone: 'volt', note: 'A running club somewhere felt a disturbance.' },
      receiptExtras: [{ label: 'EQUAL TO', value: thing }, { label: 'KNEES', value: 'INFORMED' }],
      receiptFooter: 'FAST ENOUGH TO ESCAPE LEG DAY? NO.',
    };
  }
  if (activity === 'walk') {
    const verdict: CardVerdict = distanceKm >= 8
      ? { stamp: 'COULD HAVE DRIVEN', tone: 'volt', note: `${num(distanceKm)} km on foot. Bold lifestyle choice.` }
      : distanceKm >= 4
        ? { stamp: 'TOUCHED GRASS', tone: 'volt', note: 'Steps logged. Cardio technically counts.' }
        : { stamp: 'STRIDE LOGGED', tone: 'warn', note: 'Short walk. Better than the sofa.' };
    return {
      verdict,
      receiptExtras: [{ label: 'EQUAL TO', value: thing }, { label: 'STEPS', value: `~${Math.round(distanceKm * 1300).toLocaleString('en-US')}` }],
      receiptFooter: 'STILL DOESN’T COUNT AS LEG DAY.',
    };
  }
  const verdict: CardVerdict = distanceKm >= 10
    ? { stamp: 'LONG HAUL', tone: 'volt', note: `${num(distanceKm)} km. Tell everyone at dinner.` }
    : distanceKm >= 5
      ? { stamp: 'OUTRAN YOUR EXCUSES', tone: 'volt', note: voice.covered(distanceKm) }
      : { stamp: 'CARDIO LOGGED', tone: 'volt', note: 'Your knees have been informed.' };
  return {
    verdict,
    receiptExtras: [{ label: 'EQUAL TO', value: thing }, { label: 'KNEES', value: 'INFORMED' }],
    receiptFooter: 'CARDIO DOESN’T EXCUSE LEG DAY.',
  };
}

export function runCard(run: Run, others: Run[], author?: CardAuthor | null): CardData {
  const race = newPbOf(run, others.filter((other) => other.id !== run.id && other.date <= run.date));
  const bests = race ? [`${race.name} PB`] : [];
  const meta = footVerdict(run.activity, run.distanceKm, race?.name ?? null);
  return {
    title: run.activity === 'run' ? 'Run' : 'Walk',
    date: run.date,
    headline: { value: num(run.distanceKm), label: 'KM' },
    quip: voice.covered(run.distanceKm),
    facts: [{ value: runTime(run.seconds), label: 'TIME' }, run.activity === 'run' ? { value: pace(run).replace(' /km', ''), label: 'MIN/KM' } : { value: speed(run), label: 'KM/H' }],
    lines: [],
    bests,
    load: null,
    activity: run.activity,
    distanceKm: run.distanceKm,
    ...(author ? { author } : {}),
    ...meta,
  };
}

/** Turns a Crew post into CardData so posts can render as cards in Crew and in CardMaker. Respects hidden weights. */
export function postCardData(post: PostView, hideWeightsForViewer = false): CardData {
  const date = post.createdAt.slice(0, 10);
  if (post.run) {
    const run = post.run;
    const bests = run.newPb ? [`${run.newPb} PB`] : [];
    const meta = footVerdict(run.activity, run.distanceKm, run.newPb);
    return {
      title: run.activity === 'run' ? 'Run' : 'Walk',
      date: run.date,
      headline: { value: num(run.distanceKm), label: 'KM' },
      quip: voice.covered(run.distanceKm),
      facts: [
        { value: runTime(run.seconds), label: 'TIME' },
        run.activity === 'run' ? { value: pace(run).replace(' /km', ''), label: 'MIN/KM' } : { value: speed(run), label: 'KM/H' },
      ],
      lines: [],
      bests,
      load: null,
      activity: run.activity,
      distanceKm: run.distanceKm,
      author: { displayName: post.author.displayName, avatar: post.author.avatar },
      ...meta,
    };
  }
  const hidden = hideWeightsForViewer && !post.showWeights;
  const moved = hidden ? 0 : volumeOf({ entries: post.entries });
  const sets = post.entries.reduce((sum, entry) => sum + (entry.kind === 'strength' ? setsOf(entry).length : 0), 0);
  const insights = sessionInsights(post.entries, [], [], hidden);
  const featuredIndex = pickFeaturedIndex(post.entries, [], [], hidden);
  return {
    title: post.title,
    date,
    headline: moved ? { value: kilos(moved), label: 'KG MOVED' } : { value: String(sets), label: `${setWord(sets)} DONE` },
    quip: moved ? voice.lifted(moved) : hidden ? 'Weights hidden. Draw your own conclusions.' : null,
    facts: moved && sets ? [{ value: String(sets), label: setWord(sets) }] : [],
    lines: post.entries.map((entry) => ({ name: entry.name, value: topSet(entry, hidden) })),
    ...(featuredIndex !== undefined ? { featuredIndex } : {}),
    bests: [],
    load: muscleLoad(post.entries),
    author: { displayName: post.author.displayName, avatar: post.author.avatar },
    ...insights,
  };
}

/** Heaviest-first score for ranking lifts, doubling per-side weights so unilateral loads rank fairly. */
const liftScore = (entry: Entry) => (metricOf(entry) ?? 0) * (entry.perSide ? 2 : 1);

/**
 * A Monday-to-Sunday week summed up as a card, ready to share from the Profile tab.
 */
export function weekCard(
  monday: string,
  workouts: LoggedWorkout[],
  runs: Run[],
  { goals = 3, author }: { goals?: Goals; author?: CardAuthor | null } = {},
): CardData {
  const sunday = addDays(monday, 6);
  const sessions = workouts.filter((workout) => workout.date >= monday && workout.date <= sunday);
  const foot = runs.filter((run) => run.date >= monday && run.date <= sunday);
  const moved = sessions.reduce((sum, workout) => sum + volumeOf(workout), 0);
  const km = foot.reduce((sum, run) => sum + run.distanceKm, 0);
  const sets = sessions.reduce((sum, workout) => sum + workout.entries.reduce((count, entry) => count + (entry.kind === 'strength' ? setsOf(entry).length : 0), 0), 0);

  const lifts = new Map<string, { name: string; days: Set<string>; best: LoggedWorkout['entries'][number] }>();
  for (const workout of sessions) {
    for (const entry of workout.entries) {
      const key = exerciseKey(entry.name);
      const seen = lifts.get(key) ?? { name: entry.name, days: new Set<string>(), best: entry };
      seen.days.add(workout.date);
      if (liftScore(entry) > liftScore(seen.best)) seen.best = entry;
      lifts.set(key, seen);
    }
  }
  const index = buildHistory(workouts);
  const bestKeys = new Set<string>();
  for (const [key, lift] of lifts) {
    const value = metricOf(lift.best);
    const before = bestBefore(index, lift.name, monday);
    if (value !== null && before !== null && value > before) bestKeys.add(key);
  }
  const ranked = [...lifts.entries()]
    .sort(([keyA, a], [keyB, b]) =>
      Number(bestKeys.has(keyB)) - Number(bestKeys.has(keyA))
      || liftScore(b.best) - liftScore(a.best)
      || b.days.size - a.days.size)
    .map(([, lift]) => lift);
  const bests = ranked.filter((lift) => bestKeys.has(exerciseKey(lift.name))).map((lift) => lift.name);

  const endDate = sunday < today() ? sunday : today();
  const goal = effectiveGoal(goals, trainedDates(workouts), monday);
  const days = new Set(sessions.map((workout) => workout.date)).size;
  const streak = streakOn(workouts, goals, endDate);
  const featuredIndex = pickFeaturedIndex(ranked.map((item) => item.best), bests);

  let verdict: CardVerdict;
  let receiptFooter = 'SEE YOU MONDAY. NO EXCUSES.';
  if (days > goal) {
    verdict = { stamp: 'OVERACHIEVER', tone: 'volt', note: `${days} of ${goal} days trained. Show-off.` };
    receiptFooter = 'SOMEBODY ACTUALLY SHOWED UP.';
  } else if (days >= goal && bests.length) {
    verdict = { stamp: 'WEEK CRUSHED', tone: 'volt', note: `${days}/${goal} days + ${bests.length} new ${bests.length === 1 ? 'best' : 'bests'}.` };
    receiptFooter = 'RECEIPT KEPT AS EVIDENCE.';
  } else if (days >= goal) {
    verdict = { stamp: 'GOAL HIT', tone: 'volt', note: streak > 1 ? `${streak} weeks running. Don’t miss next week.` : `${days} of ${goal} days on the board.` };
  } else if (days === 0 && km > 0) {
    verdict = { stamp: 'CARDIO WEEK', tone: 'volt', note: `${kmText(km)} on foot. Weights missed you.` };
    receiptFooter = 'THE BARBELLS ARE ASKING ABOUT YOU.';
  } else {
    verdict = { stamp: `${days} OF ${goal} DAYS`, tone: 'warn', note: sunday >= today() ? 'Still time left on the clock.' : 'Short of goal. Next week’s problem.' };
    receiptFooter = 'THERE’S ALWAYS MONDAY.';
  }

  const lines = ranked.map((lift) => ({ name: lift.name, value: topSet(lift.best) }));
  const receiptExtras: { label: string; value: string }[] = [
    ...(moved > 0 ? [{ label: 'WEIGHT OF', value: voice.liftedThing(moved).toUpperCase() }] : []),
    { label: 'GOAL', value: `${days} / ${goal} DAYS` },
    ...(km > 0 ? [{ label: 'ON FOOT', value: kmText(km).toUpperCase() }] : []),
  ];

  const isFootOnly = !moved && !sets && km > 0;
  return {
    title: sunday >= today() ? 'This week' : `Week of ${monday.slice(5)}`,
    date: endDate,
    headline: moved
      ? { value: kilos(moved), label: 'KG MOVED' }
      : isFootOnly
        ? { value: num(Math.round(km * 10) / 10), label: 'KM' }
        : { value: String(sessions.length), label: sessions.length === 1 ? 'SESSION' : 'SESSIONS' },
    quip: moved ? voice.lifted(moved) : km > 0 ? voice.covered(km) : null,
    facts: [
      ...(moved ? [{ value: String(sessions.length), label: sessions.length === 1 ? 'SESSION' : 'SESSIONS' }] : []),
      ...(sets ? [{ value: String(sets), label: setWord(sets) }] : []),
      ...(km && !isFootOnly ? [{ value: kmText(km).replace(' km', ''), label: 'KM ON FOOT' }] : []),
      ...(streak > 1 ? [{ value: String(streak), label: 'WK STREAK' }] : []),
    ],
    lines,
    ...(featuredIndex !== undefined ? { featuredIndex } : {}),
    bests,
    load: sessions.length ? muscleLoad(sessions.flatMap((workout) => workout.entries)) : null,
    calendar: { mode: 'weeks', dates: trainedDates(workouts.filter((w) => w.date <= endDate)), endDate, goal, streak },
    ...(isFootOnly ? { activity: 'run' as const, distanceKm: km } : {}),
    ...(author ? { author } : {}),
    verdict,
    receiptExtras,
    receiptFooter,
  };
}

/**
 * A month looked back on, as a card like any other. `workouts` is everything logged, since a new best
 * only means something against what came before the month began.
 */
export function wrappedCard(month: string, workouts: LoggedWorkout[], runs: Run[], author?: CardAuthor | null): CardData {
  const sessions = workouts.filter((workout) => workout.date.startsWith(month));
  const walked = runs.filter((run) => run.date.startsWith(month));
  const moved = sessions.reduce((sum, workout) => sum + volumeOf(workout), 0);
  const km = walked.reduce((sum, run) => sum + run.distanceKm, 0);
  const sets = sessions.reduce((sum, workout) => sum + workout.entries.reduce((count, entry) => count + (entry.kind === 'strength' ? setsOf(entry).length : 0), 0), 0);

  // Each lift's best of the month, ranked with new bests first and then heaviest (doubling per-side loads).
  const lifts = new Map<string, { name: string; days: Set<string>; best: LoggedWorkout['entries'][number] }>();
  for (const workout of sessions) {
    for (const entry of workout.entries) {
      const key = exerciseKey(entry.name);
      const seen = lifts.get(key) ?? { name: entry.name, days: new Set<string>(), best: entry };
      seen.days.add(workout.date);
      if (liftScore(entry) > liftScore(seen.best)) seen.best = entry;
      lifts.set(key, seen);
    }
  }
  const index = buildHistory(workouts);
  const bestKeys = new Set<string>();
  for (const [key, lift] of lifts) {
    const value = metricOf(lift.best);
    const before = bestBefore(index, lift.name, `${month}-01`);
    if (value !== null && before !== null && value > before) bestKeys.add(key);
  }
  const ranked = [...lifts.entries()]
    .sort(([keyA, a], [keyB, b]) =>
      Number(bestKeys.has(keyB)) - Number(bestKeys.has(keyA))
      || liftScore(b.best) - liftScore(a.best)
      || b.days.size - a.days.size)
    .map(([, lift]) => lift);
  const bests = ranked.filter((lift) => bestKeys.has(exerciseKey(lift.name))).map((lift) => lift.name);
  const featuredIndex = pickFeaturedIndex(ranked.map((item) => item.best), bests);

  const [year, monthNumber] = month.split('-').map(Number) as [number, number];
  const lastDay = toIsoDate(new Date(year, monthNumber, 0));
  const endDate = lastDay < today() ? lastDay : today();
  return {
    title: `${formatMonth(`${month}-01`).split(' ')[0]} wrapped`,
    date: endDate,
    headline: moved ? { value: kilos(moved), label: 'KG MOVED' } : { value: String(sessions.length), label: sessions.length === 1 ? 'SESSION' : 'SESSIONS' },
    quip: moved ? voice.lifted(moved) : null,
    facts: [
      ...(moved ? [{ value: String(sessions.length), label: sessions.length === 1 ? 'SESSION' : 'SESSIONS' }] : []),
      ...(sets ? [{ value: String(sets), label: setWord(sets) }] : []),
      ...(km ? [{ value: kmText(km).replace(' km', ''), label: 'KM ON FOOT' }] : []),
    ],
    lines: ranked.map((lift) => ({ name: lift.name, value: topSet(lift.best) })),
    ...(featuredIndex !== undefined ? { featuredIndex } : {}),
    bests,
    load: muscleLoad(sessions.flatMap((workout) => workout.entries)),
    calendar: { mode: 'month', dates: trainedDates(sessions), endDate, month },
    ...(author ? { author } : {}),
    verdict: bests.length
      ? { stamp: `${bests.length} NEW ${bests.length === 1 ? 'BEST' : 'BESTS'}`, tone: 'volt', note: 'What you actually did, not what you told people.' }
      : { stamp: 'MONTH IN THE BOOKS', tone: 'volt', note: 'Still standing. Somehow.' },
    receiptExtras: moved > 0 ? [{ label: 'WEIGHT OF', value: voice.liftedThing(moved).toUpperCase() }] : [],
    receiptFooter: 'SEE YOU NEXT MONTH. NO EXCUSES.',
  };
}

const PERIOD_TITLE: Record<RankingPeriod, string> = {
  week: 'This week’s rankings',
  month: '30-day rankings',
  all: 'All-time rankings',
};

/** The crew leaderboard as a shareable Podium, Receipt, Volt, or Photo card. */
export function rankingsCard(
  period: RankingPeriod,
  rows: RankingRow[],
  me?: { id: string; displayName: string; avatar: AvatarId } | null,
): CardData {
  const at = me ? rows.findIndex((row) => row.user.id === me.id) : -1;
  const mine = at >= 0 ? rows[at] : rows[0];
  const above = at > 0 ? rows[at - 1] : undefined;
  const leader = rows[0];
  const sandbags = rows.filter((row) => row.wearingSandbag).length;

  let verdict: CardVerdict;
  let receiptFooter = 'THE TABLE DOESN’T LIE.';
  if (mine?.wearingSandbag) {
    verdict = { stamp: 'SANDBAG CERTIFIED', tone: 'danger', note: 'Lost a call. Wearing the badge this week.' };
    receiptFooter = 'NEXT TIME BEAT THE NUMBER.';
  } else if (mine && mine.rank === 1) {
    verdict = { stamp: 'TOP OF THE TABLE', tone: 'volt', note: 'Enjoy it, they can see this too.' };
    receiptFooter = 'HEAVY IS THE CROWN.';
  } else if (mine && above) {
    const gap = Math.max(0, above.score - mine.score);
    verdict = mine.rank <= 3
      ? { stamp: 'ON THE PODIUM', tone: 'volt', note: gap ? `${gap} pts to catch ${above.user.displayName}.` : `Level with ${above.user.displayName}. Awkward.` }
      : at === rows.length - 1
        ? { stamp: 'TECHNICALLY HERE', tone: 'warn', note: `${gap} pts behind ${above.user.displayName}.` }
        : { stamp: `RANK #${mine.rank}`, tone: 'warn', note: `${gap} pts to catch ${above.user.displayName}.` };
  } else {
    verdict = { stamp: 'CREW TABLE', tone: 'volt', note: 'Numbers don’t care about excuses.' };
  }

  return {
    title: PERIOD_TITLE[period],
    date: today(),
    headline: mine ? { value: `#${mine.rank}`, label: `${mine.score.toLocaleString('en-US')} PTS` } : { value: String(rows.length), label: 'LIFTERS' },
    quip: verdict.note,
    facts: [
      ...(leader ? [{ value: leader.user.displayName.toUpperCase(), label: 'LEADER' }] : []),
      { value: String(rows.length), label: 'CREW' },
    ],
    lines: rows.slice(0, 8).map((row) => ({
      name: `${row.rank}. ${row.user.displayName}${row.wearingSandbag ? ' 🎒' : ''}`,
      value: `${row.score.toLocaleString('en-US')} pts`,
    })),
    bests: [],
    load: null,
    rankings: { period, rows, myId: me?.id },
    ...(me ? { author: { displayName: me.displayName, avatar: me.avatar } } : {}),
    verdict,
    receiptExtras: [
      ...(leader ? [{ label: 'LEADER', value: `${leader.user.displayName.toUpperCase()} (${leader.score})` }] : []),
      { label: 'SANDBAGGERS', value: String(sandbags) },
    ],
    receiptFooter,
  };
}

