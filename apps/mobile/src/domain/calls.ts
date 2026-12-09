import {
  bestSet, CALL_POINTS, callTargetMax, exerciseKey, exposesSandbag, isCloseMiss, judgeCall, liftIn, LIVE_CALLS, repsToBeat, weightToBeatCall,
  type CallStatus, type CallView, type LoggedWorkout,
} from '@sandbag/shared';
import { num } from './format';
import type { DraftEntry } from './history';
import { setAt, setMax, ticksOf } from './sets';

export interface SetSnapshot {
  set: number;
  weight: number;
  reps: number | null;
  max: number;
}

export interface EntryCallState {
  call: CallView;
  targetMax: number;
  /** True when at least one ticked set strictly beats the call. */
  beaten: boolean;
  /** The strongest ticked set that beat the call, if any. */
  beatenSet: SetSnapshot | null;
  /** The strongest ticked believable set so far, if any. */
  bestTicked: SetSnapshot | null;
  /** The strongest believable set entered in the draft (ticked or not). */
  bestEntered: SetSnapshot | null;
  /** Verdict if the workout finished right now with the ticked sets. */
  verdict: 'cleared' | 'watching' | 'failed' | null;
  /** True when ticked sets missed within 5% — RPE 9+ turns it into an honest miss. */
  closeMiss: boolean;
  /** For a watched call, true when ticked sets jump 5%+ past target (caught sandbagging). */
  wouldExpose: boolean;
}

export interface SetCallHint {
  beats: boolean;
  matches: boolean;
  wouldExpose: boolean;
  hint: string;
  suggestedWeight: number;
  suggestedReps: number | null;
}

export interface WorkoutCallOutcome {
  call: CallView;
  status: Exclude<CallStatus, 'open'>;
  points: number;
  bestText: string | null;
  targetText: string | null;
  canCorrect: boolean;
}

/** Formats a call's target set as "60 kg × 8" (or "60 kg"). */
export function callTargetLabel(call: Pick<CallView, 'targetWeight' | 'targetReps'>): string | null {
  if (call.targetWeight === null) return null;
  return call.targetReps ? `${num(call.targetWeight)} kg × ${call.targetReps}` : `${num(call.targetWeight)} kg`;
}

/** Live calls targeting the signed-in user that have a known weight to beat. */
export function liveCallsOnMe(calls: CallView[] | undefined, myId: string | undefined): CallView[] {
  if (!calls || !myId) return [];
  return calls.filter((call) => call.target.id === myId && LIVE_CALLS.includes(call.status) && call.targetWeight !== null);
}

/** The live call on `me` for a given exercise name, if any. */
export function callForLift(calls: CallView[] | undefined, myId: string | undefined, name: string): CallView | undefined {
  const key = exerciseKey(name);
  return liveCallsOnMe(calls, myId).find((call) => exerciseKey(call.exercise) === key);
}

/** Evaluates a draft entry against a live call on it, using the exact backend rules. */
export function evaluateEntryCall(call: CallView, entry: DraftEntry): EntryCallState {
  const targetMax = callTargetMax(call.targetWeight!, call.targetReps);
  const ticks = ticksOf(entry);
  let bestTicked: SetSnapshot | null = null;
  let bestEntered: SetSnapshot | null = null;
  if (entry.kind === 'strength') {
    for (let set = 0; set < ticks.length; set += 1) {
      const { weight, reps } = setAt(entry, set);
      if (weight === null || reps === 0) continue;
      const max = setMax(entry, weight, reps);
      if (max === null) continue;
      const snap: SetSnapshot = { set, weight, reps, max };
      if (!bestEntered || max > bestEntered.max) bestEntered = snap;
      if (ticks[set] && (!bestTicked || max > bestTicked.max)) bestTicked = snap;
    }
  }
  const beaten = call.status === 'open' && bestTicked !== null && bestTicked.max > targetMax;
  const beatenSet = beaten ? bestTicked : null;
  const verdict = call.status === 'open' && bestTicked
    ? judgeCall(targetMax, { max: bestTicked.max, rpe: entry.rpe })
    : null;
  const closeMiss = call.status === 'open' && !beaten && bestTicked !== null && isCloseMiss(targetMax, bestTicked.max);
  const wouldExpose = call.status === 'watching' && bestTicked !== null && exposesSandbag(targetMax, { max: bestTicked.max, rpe: entry.rpe });
  return { call, targetMax, beaten, beatenSet, bestTicked, bestEntered, verdict, closeMiss, wouldExpose };
}

/** Live feedback for one set's weight and reps against an open or watched call. */
export function setCallHint(
  call: CallView,
  entry: Pick<DraftEntry, 'kind' | 'perSide'>,
  weight: number | null,
  reps: number | null,
  jump: number,
): SetCallHint {
  const targetMax = callTargetMax(call.targetWeight!, call.targetReps);
  const max = weight !== null && reps !== 0 ? setMax(entry, weight, reps) : null;
  const beats = max !== null && max > targetMax;
  const matches = max !== null && Math.abs(max - targetMax) < 1e-9;
  const wouldExpose = call.status === 'watching' && max !== null && exposesSandbag(targetMax, { max, rpe: null });

  const repChoice = reps && reps > 0 ? reps : call.targetReps;
  const suggestedWeight = weightToBeatCall(repChoice, jump, targetMax);
  const suggestedReps = repChoice;

  if (beats) {
    return { beats: true, matches: false, wouldExpose, hint: `Beats ${call.caller.displayName}’s call`, suggestedWeight, suggestedReps };
  }

  if (weight === null || !(weight > 0)) {
    const target = callTargetLabel(call) ?? '';
    return {
      beats: false,
      matches: false,
      wouldExpose: false,
      hint: `Beat ${target} — try ${num(suggestedWeight)} kg${suggestedReps ? ` × ${suggestedReps}` : ''}`,
      suggestedWeight,
      suggestedReps,
    };
  }

  const needReps = repsToBeat(weight, targetMax);
  if (matches) {
    const alt = `${num(suggestedWeight)} kg${repChoice ? ` × ${repChoice}` : ''}`;
    const hint = needReps !== null
      ? `Matches the call (doesn’t beat it) — need ${needReps} reps here, or ${alt}`
      : `Matches the call (doesn’t beat it) — try ${alt}`;
    return { beats: false, matches: true, wouldExpose: false, hint, suggestedWeight, suggestedReps };
  }

  if (needReps !== null && repChoice && repChoice !== needReps) {
    return {
      beats: false,
      matches: false,
      wouldExpose: false,
      hint: `Short — need ${needReps} reps at ${num(weight)} kg, or ${num(suggestedWeight)} kg × ${repChoice}`,
      suggestedWeight,
      suggestedReps,
    };
  }
  if (needReps !== null) {
    return {
      beats: false,
      matches: false,
      wouldExpose: false,
      hint: `Short — need ${num(weight)} kg × ${needReps}`,
      suggestedWeight: weight,
      suggestedReps: needReps,
    };
  }
  return {
    beats: false,
    matches: false,
    wouldExpose: false,
    hint: `Too light at any rep count — try ${num(suggestedWeight)} kg${repChoice ? ` × ${repChoice}` : ''}`,
    suggestedWeight,
    suggestedReps,
  };
}

/** Formats the best set of a lift in a workout as "62.5 kg × 8". */
function bestLiftText(workout: LoggedWorkout, key: string): string | null {
  let best: { weight: number; reps: number | null; max: number } | null = null;
  for (const entry of workout.entries) {
    if (entry.kind !== 'strength' || exerciseKey(entry.name) !== key) continue;
    const set = bestSet(entry);
    if (set && (!best || set.max > best.max)) best = set;
  }
  if (!best) return null;
  return best.reps ? `${num(best.weight)} kg × ${best.reps}` : `${num(best.weight)} kg`;
}

/**
 * Call verdicts produced by a finished workout. Uses the server's settled status when already synced,
 * or computes the exact verdict locally from `judgeCall` so the Finished screen shows it instantly.
 */
export function workoutCallVerdicts(
  workout: LoggedWorkout,
  calls: CallView[] | undefined,
  myId: string | undefined,
): WorkoutCallOutcome[] {
  if (!calls || !myId) return [];
  const outcomes: WorkoutCallOutcome[] = [];
  for (const call of calls) {
    if (call.target.id !== myId) continue;
    const key = exerciseKey(call.exercise);
    const targetText = callTargetLabel(call);
    const bestText = bestLiftText(workout, key);

    if (call.settledBy === workout.id && call.status !== 'open') {
      outcomes.push({
        call,
        status: call.status,
        points: CALL_POINTS[call.status].target,
        bestText,
        targetText,
        canCorrect: call.status === 'failed',
      });
      continue;
    }

    if (!LIVE_CALLS.includes(call.status) || call.targetWeight === null) continue;
    if (workout.updatedAt <= Date.parse(call.createdAt)) continue;
    const lift = liftIn(workout.entries, key);
    if (!lift) continue;
    const targetMax = callTargetMax(call.targetWeight, call.targetReps);

    if (call.status === 'open') {
      const status = judgeCall(targetMax, lift);
      outcomes.push({
        call,
        status,
        points: CALL_POINTS[status].target,
        bestText,
        targetText,
        canCorrect: status === 'failed',
      });
    } else if (call.status === 'watching' && exposesSandbag(targetMax, lift)) {
      outcomes.push({
        call,
        status: 'caught',
        points: CALL_POINTS.caught.target,
        bestText,
        targetText,
        canCorrect: false,
      });
    }
  }
  return outcomes;
}
