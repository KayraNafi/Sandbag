import { weekRunning, type ScoringRun } from './running';
import type { Entry, Period } from './schemas';
import { entryMax, entrySetup, hasWork } from './strength';
import { addDays, daysBetween, dayOfWeek, mondayOf, onTime } from './time';

export const PERIOD_DAYS: Record<Period, number> = { week: 7, month: 30 };

const MAX_POINTS = 100;
/** How far one lift can move the average either way, so one bad number can't decide a score. */
const MAX_LIFT_CHANGE = 25;
/** What a lift can gain with this few sessions behind it, so a low first log isn't an easy +25%. */
const NEW_LIFT_CHANGE = [5, 5, 10];
/**
 * The number to beat is your typical week of these days before the period: the median of each week's best.
 * Not the single best, which a steady lifter who trains a lift once a week rarely beats, and not the average,
 * which one tanked or mistyped week drags down into an easy gain.
 */
const BASELINE_DAYS = 28;

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** Consistency is measured against at least this many days a week, so a goal of 1 can't be full marks. */
const MIN_GOAL = 3;

/** A goal someone set, from the Monday it took effect. */
export interface GoalChange {
  from: string;
  goal: number;
}

/** One goal for all time, or the goals someone has had, oldest first. */
export type Goals = number | readonly GoalChange[];

/** The goal for the week holding a date, so changing it can't rewrite the weeks behind you. */
export function goalIn(goals: Goals, iso: string): number {
  if (typeof goals === 'number') return goals;
  let goal = goals[0]?.goal ?? MIN_GOAL;
  for (const change of goals) if (change.from <= iso) goal = change.goal;
  return goal;
}

/** Active goal entry for `iso`, along with the goal it replaced (if any). */
function goalState(goals: Goals, iso: string): { stated: number; since: string; prev: number | undefined } {
  if (typeof goals === 'number') return { stated: goals, since: SINCE_THE_START, prev: undefined };
  let active = -1;
  for (let i = 0; i < goals.length; i++) {
    if (goals[i]!.from <= iso) active = i;
  }
  if (active < 0) return { stated: goals[0]?.goal ?? MIN_GOAL, since: goals[0]?.from ?? SINCE_THE_START, prev: undefined };
  return {
    stated: goals[active]!.goal,
    since: goals[active]!.from,
    prev: active > 0 ? goals[active - 1]!.goal : undefined,
  };
}

/** Recent completed weeks under the current goal used to spot a lowballed target. */
const PACE_WEEKS = 4;
const PACE_MIN_WEEKS = 2;
const PACE_MARGIN = 2;

/**
 * The target a week is actually scored against: your stated goal, unless:
 * 1. You lowered your goal (`prev > stated`) and still trained `stated + 2` or more days
 *    in this week or the previous completed week under it — in which case that week stays
 *    scored against `prev` until you actually train at the lower split.
 * 2. You've consistently trained at least 2 days more than your stated goal across recent
 *    completed weeks since it started — in which case your target moves up to that pace.
 * Looking only after the goal took effect lets someone genuinely switch from a 6-day split
 * to a 3-day split without being penalised for their old routine.
 */
export function effectiveGoal(goals: Goals, dates: readonly string[], iso: string): number {
  const { stated, since, prev } = goalState(goals, iso);
  const thisWeek = mondayOf(iso);
  const days = new Map<string, number>();
  let firstCompletedWeek: string | undefined;
  for (const date of new Set(dates)) {
    const monday = mondayOf(date);
    if (monday > thisWeek) continue;
    days.set(monday, (days.get(monday) ?? 0) + 1);
    if (monday < thisWeek && (firstCompletedWeek === undefined || monday < firstCompletedWeek)) {
      firstCompletedWeek = monday;
    }
  }

  let effective = stated;

  if (prev !== undefined && prev > stated) {
    const lastWeek = addDays(thisWeek, -7);
    const thisWeekDays = days.get(thisWeek) ?? 0;
    const lastWeekDays = lastWeek >= since ? (days.get(lastWeek) ?? 0) : 0;
    if (thisWeekDays >= stated + PACE_MARGIN || lastWeekDays >= stated + PACE_MARGIN) {
      effective = Math.max(effective, prev);
    }
  }

  if (firstCompletedWeek !== undefined) {
    const start = since > firstCompletedWeek ? since : firstCompletedWeek;
    const counts: number[] = [];
    for (let i = 1; i <= PACE_WEEKS; i++) {
      const week = addDays(thisWeek, -7 * i);
      if (week < start) break;
      counts.push(days.get(week) ?? 0);
    }
    if (counts.length >= PACE_MIN_WEEKS) {
      const pace = Math.floor(median(counts));
      if (pace >= stated + PACE_MARGIN) effective = Math.max(effective, pace);
    }
  }

  return effective;
}

/** Before anyone changed a goal: a Monday from before the app existed. */
const SINCE_THE_START = '2000-01-03';

/**
 * A new goal starts next Monday: the week under way keeps the goal it began with, so it can't be
 * lowered on a Sunday to save a streak, and the weeks behind you stay as they were. With nothing
 * logged yet there's nothing to protect, so it applies straight away.
 */
export function changeGoal(user: { weeklyTarget: number; goalHistory: readonly GoalChange[] }, goal: number, today: string, trainedYet: boolean): GoalChange[] {
  if (!trainedYet) return [];
  if (goal === user.weeklyTarget) return [...user.goalHistory];
  const from = addDays(mondayOf(today), 7);
  const history = user.goalHistory.length ? user.goalHistory : [{ from: SINCE_THE_START, goal: user.weeklyTarget }];
  return [...history.filter((change) => change.from < from), { from, goal }];
}

/** A profile cached by an older app has no history, which means the one goal all along. */
export const goalsOf = (user: { weeklyTarget: number; goalHistory?: readonly GoalChange[] }): Goals => (user.goalHistory?.length ? user.goalHistory : user.weeklyTarget);

/** Days a period has run so far, today included: this week since Monday, or the last 30 days. */
export const periodDays = (period: Period, today: string) => (period === 'week' ? dayOfWeek(today) : PERIOD_DAYS[period]);

export interface ScoringWorkout {
  date: string;
  /** The owner's date when the server first saw this session. Phones can't set it. */
  loggedOn?: string | null;
  /** The owner's date when the server last saw these numbers change. */
  recordedOn?: string | null;
  entries: Entry[];
}

/** Everything a week's score reads: sessions in the gym, and runs and walks. */
export interface Training {
  workouts: ScoringWorkout[];
  runs: ScoringRun[];
}

export interface PeriodStats {
  progress: number;
  workouts: number;
  consistency: number;
  score: number;
}

export function exerciseKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

const roundOne = (value: number) => Math.round(value * 10) / 10;

/** The days someone really trained, once each however many sessions a day held. A session logged late is history, not a day that scores. */
export function trainedDates(workouts: Pick<ScoringWorkout, 'date' | 'entries' | 'loggedOn'>[]): string[] {
  return [...new Set(workouts.filter((workout) => workout.entries.some(hasWork) && onTime(workout.date, workout.loggedOn)).map((workout) => workout.date))];
}

/** Numbers written down late, by a late log or a late edit, can't set a best, a baseline or a gain. */
const numbersOnTime = (workout: ScoringWorkout) => onTime(workout.date, workout.recordedOn);

/**
 * Raw weight is unfair across gyms and machines, so progress is the average change in
 * estimated strength per lift, against that person's own typical week of the weeks before.
 * Each lift counts its best session of the period, so a light day costs nothing, and
 * only lifts done in the period count. The week is Monday to Sunday.
 */
export function periodStats(workouts: ScoringWorkout[], period: Period, goals: Goals, today: string): PeriodStats {
  const days = periodDays(period, today);
  const ordered = [...workouts].sort((a, b) => a.date.localeCompare(b.date));
  // Dates are the phone's local date, which can be a day ahead of the server's.
  const inPeriod = (date: string) => daysBetween(date, today) < days && daysBetween(date, today) >= -1;
  const inBaseline = (date: string) => daysBetween(date, today) >= days && daysBetween(date, today) < days + BASELINE_DAYS;

  const logs = new Map<string, { date: string; max: number; setup: string }[]>();
  for (const workout of ordered) {
    if (!numbersOnTime(workout)) continue;
    for (const entry of workout.entries) {
      const max = entryMax(entry);
      if (max === null) continue;
      const key = exerciseKey(entry.name);
      logs.set(key, [...(logs.get(key) ?? []), { date: workout.date, max, setup: entrySetup(entry) }]);
    }
  }

  const changes: number[] = [];
  for (const log of logs.values()) {
    const latest = log.filter((item) => inPeriod(item.date)).at(-1);
    if (!latest) continue;
    // Only weights weighed the same way compare.
    const alike = log.filter((item) => item.setup === latest.setup);
    const before = alike.filter((item) => daysBetween(item.date, today) >= days);
    const recent = before.filter((item) => inBaseline(item.date));
    const during = alike.filter((item) => inPeriod(item.date));
    if (!during.length) continue;
    // With no history, the period's first session is the baseline and its best the result.
    // Weeks counted back from the period's start, so a rolling month splits its baseline the same way.
    const weekBests = new Map<number, number>();
    for (const item of recent) {
      const week = Math.floor((daysBetween(item.date, today) - days) / 7);
      weekBests.set(week, Math.max(weekBests.get(week) ?? 0, item.max));
    }
    const base = recent.length ? median([...weekBests.values()]) : before.at(-1)?.max ?? during[0]!.max;
    const best = Math.max(...during.map((item) => item.max));
    const change = ((best - base) / base) * 100;
    changes.push(Math.max(-MAX_LIFT_CHANGE, Math.min(NEW_LIFT_CHANGE[before.length] ?? MAX_LIFT_CHANGE, change)));
  }

  const progress = changes.length ? changes.reduce((sum, value) => sum + value, 0) / changes.length : 0;
  const allDates = trainedDates(ordered);
  const count = allDates.filter((date) => inPeriod(date)).length;
  const consistency = Math.min(MAX_POINTS, Math.round((count / ((Math.max(effectiveGoal(goals, allDates, today), MIN_GOAL) * PERIOD_DAYS[period]) / 7)) * 100));
  // A square root, so a real +2.5 kg counts for plenty and only a big jump reaches the top.
  const progressPoints = Math.min(MAX_POINTS, Math.sqrt(Math.max(0, progress) / MAX_LIFT_CHANGE) * MAX_POINTS);
  return { progress: roundOne(progress), workouts: count, consistency, score: Math.round((progressPoints + consistency) / 2) };
}

/** A week's points as the This week ranking shows them: the gym score, its bonuses, running and call points, never below nothing. */
export function weekScore({ workouts, runs }: Training, goals: Goals, today: string, callPoints: number): number {
  const gym = periodStats(workouts, 'week', goals, today).score + weekBonuses(workouts, goals, today).total;
  return Math.max(0, gym + weekRunning(runs, today).points + callPoints);
}

/**
 * Every week since the first workout or run, each scored as it stood on its Sunday, added up.
 * Call points come capped, by Monday. The week still running counts what it has so far.
 */
export function allTimeScore({ workouts, runs }: Training, goals: Goals, today: string, callsByWeek: ReadonlyMap<string, number>): number {
  // A call can count before someone's first workout: callers don't have to lift, and runners don't either.
  const first = [...workouts.map((workout) => workout.date), ...runs.map((run) => run.date), ...callsByWeek.keys()].sort()[0];
  if (!first) return 0;
  let total = 0;
  for (let monday = mondayOf(first); monday <= today; monday = addDays(monday, 7)) {
    const sunday = addDays(monday, 6);
    const end = sunday < today ? sunday : today;
    const sofar = { workouts: workouts.filter((workout) => workout.date <= end), runs: runs.filter((run) => run.date <= end) };
    total += weekScore(sofar, goals, end, callsByWeek.get(monday) ?? 0);
  }
  return total;
}

export const INVITE_GOALS = [
  { count: 3, name: 'Recruiter' },
  { count: 10, name: 'Crew boss' },
  { count: 25, name: 'Cult leader' },
] as const;

export function nextInviteGoal(joined: number): { count: number; name: string } | null {
  return INVITE_GOALS.find((goal) => goal.count > joined) ?? null;
}

export interface Streak {
  current: number;
  best: number;
  /** Missed weeks the streak can survive. */
  shields: number;
}

/** Every fourth week on target earns a shield, and a few can be held. */
export const WEEKS_PER_SHIELD = 4;
export const MAX_SHIELDS = 2;

/**
 * Weeks in a row, Monday to Sunday, that hit the goal of their time. The week in progress
 * adds to a streak once it's met, and can't break one until it's over. A missed week
 * spends a shield if there is one, and otherwise ends the streak.
 */
export function weekStreak(dates: string[], goals: Goals, today: string): Streak {
  const days = new Map<string, number>();
  for (const date of new Set(dates)) days.set(mondayOf(date), (days.get(mondayOf(date)) ?? 0) + 1);
  const thisWeek = mondayOf(today);
  const first = [...days.keys()].sort()[0];

  let current = 0;
  let best = 0;
  let shields = 0;
  let earning = 0;
  for (let week = first; week !== undefined && week <= thisWeek; week = addDays(week, 7)) {
    if ((days.get(week) ?? 0) >= effectiveGoal(goals, dates, week)) {
      current += 1;
      best = Math.max(best, current);
      earning += 1;
      if (earning === WEEKS_PER_SHIELD) {
        earning = 0;
        shields = Math.min(MAX_SHIELDS, shields + 1);
      }
    } else if (week < thisWeek) {
      if (shields) {
        shields -= 1;
      } else {
        current = 0;
        earning = 0;
      }
    }
  }
  return { current, best, shields };
}

/** All of a week's bonuses together can't add more than this, so habits never outweigh training. */
export const MAX_WEEK_BONUS = 15;
/** Streak lengths that pay, longest first, and what each pays. */
const STREAK_WEEKS = [12, 8, 4, 2];
/**
 * The same from a goal of 3 up: three full-body days are as much training as a six-day split,
 * so more days a week earn no more. A goal under 3 really is less training, and earns less.
 */
const STREAK_PAY = [6, 4, 3, 1];
const SMALL_GOAL_STREAK_PAY = [4, 3, 2, 1];
const COMEBACK_BONUS = 3;
const NEW_BEST_BONUS = 2;
const MAX_NEW_BESTS = 3;
/** One earlier session is a coincidence. Two make a number worth beating. */
const NEW_BEST_HISTORY = 2;

export function streakBonus(weeks: number, goal: number): number {
  const tier = STREAK_WEEKS.findIndex((length) => weeks >= length);
  return tier < 0 ? 0 : (goal < MIN_GOAL ? SMALL_GOAL_STREAK_PAY : STREAK_PAY)[tier]!;
}

export interface WeekBonuses {
  streak: number;
  comeback: number;
  newBests: number;
  total: number;
}

/** Extra points this week for showing up: a streak, a comeback, and new bests. */
export function weekBonuses(workouts: ScoringWorkout[], goals: Goals, today: string): WeekBonuses {
  const dates = trainedDates(workouts).filter((date) => date <= today);
  const thisWeek = mondayOf(today);
  const lastWeek = addDays(thisWeek, -7);
  const daysIn = (monday: string) => dates.filter((date) => mondayOf(date) === monday).length;
  const goal = effectiveGoal(goals, dates, thisWeek);
  const days = daysIn(thisWeek);

  const streak = streakBonus(weekStreak(dates, goals, today).current, goal);
  // Only after a week really missed, by someone who trained before it.
  const comeback = days >= goal && daysIn(lastWeek) < effectiveGoal(goals, dates, lastWeek) && dates.some((date) => date < lastWeek) ? COMEBACK_BONUS : 0;

  // Lifts that beat everything before them this week, weighed the same way.
  const bests = new Map<string, { max: number; sessions: number }>();
  const beaten = new Set<string>();
  for (const workout of [...workouts].sort((a, b) => a.date.localeCompare(b.date))) {
    if (workout.date > today || !numbersOnTime(workout)) continue;
    // A lift logged twice in one session is still one session of history.
    const session = new Map<string, { lift: string; max: number }>();
    for (const entry of workout.entries) {
      const max = entryMax(entry);
      if (max === null) continue;
      const lift = exerciseKey(entry.name);
      const key = `${lift}|${entrySetup(entry)}`;
      session.set(key, { lift, max: Math.max(session.get(key)?.max ?? 0, max) });
    }
    for (const [key, { lift, max }] of session) {
      const best = bests.get(key) ?? { max: 0, sessions: 0 };
      if (workout.date >= thisWeek && best.sessions >= NEW_BEST_HISTORY && max > best.max) beaten.add(lift);
      bests.set(key, { max: Math.max(best.max, max), sessions: best.sessions + 1 });
    }
  }
  const newBests = Math.min(MAX_NEW_BESTS, beaten.size) * NEW_BEST_BONUS;
  return { streak, comeback, newBests, total: Math.min(MAX_WEEK_BONUS, streak + comeback + newBests) };
}

export interface TrophyFacts {
  workouts: number;
  beatABest: boolean;
  callsBeaten: number;
  callsAgainst: number;
  callsFailed: number;
  callsWon: number;
  joined: number;
  bestStreak: number;
  ledTheMonth: boolean;
}

/** Once earned they stay earned, so a bad month can't take one away. */
export const TROPHIES: { id: string; name: string; detail: string; goal: number; value: (facts: TrophyFacts) => number }[] = [
  { id: 'showed_up', name: 'Showed up', detail: 'Log 3 workouts', goal: 3, value: (facts) => facts.workouts },
  { id: 'actually_tried', name: 'Actually tried', detail: 'Set a new best', goal: 1, value: (facts) => Number(facts.beatABest) },
  { id: 'not_guilty', name: 'Not guilty', detail: 'Beat a sandbag call', goal: 1, value: (facts) => facts.callsBeaten },
  { id: 'caught', name: 'Caught', detail: 'Fail a sandbag call', goal: 1, value: (facts) => facts.callsFailed },
  { id: 'good_eye', name: 'Good eye', detail: 'Call someone who then fails it', goal: 1, value: (facts) => facts.callsWon },
  { id: 'repeat_offender', name: 'Repeat offender', detail: 'Get called out 5 times', goal: 5, value: (facts) => facts.callsAgainst },
  { id: 'four_weeks', name: 'Four weeks clean', detail: 'Hit your target 4 weeks running', goal: 4, value: (facts) => facts.bestStreak },
  { id: 'crew_leader', name: 'Crew leader', detail: 'Top your crew over 30 days', goal: 1, value: (facts) => Number(facts.ledTheMonth) },
  ...INVITE_GOALS.map((goal) => ({
    id: `invites_${goal.count}`, name: goal.name, detail: `${goal.count} friends join through you`, goal: goal.count, value: (facts: TrophyFacts) => facts.joined,
  })),
];

/** True when a later session of any lift beat everything before it. */
export function beatABest(workouts: ScoringWorkout[]): boolean {
  const best = new Map<string, number>();
  for (const workout of [...workouts].sort((a, b) => a.date.localeCompare(b.date))) {
    for (const entry of workout.entries) {
      const max = entryMax(entry);
      if (max === null) continue;
      const key = exerciseKey(entry.name);
      const previous = best.get(key);
      if (previous !== undefined && max > previous) return true;
      best.set(key, Math.max(previous ?? 0, max));
    }
  }
  return false;
}
