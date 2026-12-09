import type { Entry } from './schemas';
import { exerciseKey } from './scoring';
import { entryMax, estimatedMax, MAX_ESTIMATE_REPS } from './strength';
import { DAY_MS } from './time';

/**
 * open: waiting on their next session of the lift.
 * watching: missed by a little at full effort, so it isn't held against them yet.
 * cleared, failed, honest and caught are final, apart from the corrections in the API.
 */
export type CallStatus = 'open' | 'watching' | 'cleared' | 'failed' | 'honest' | 'caught';
/** Still waiting on something: a session, or the watch running out. */
export const LIVE_CALLS: CallStatus[] = ['open', 'watching'];

/** Days to answer a call before it counts as failed. */
export const CALL_DAYS = 14;
/** Days an honest miss is watched before it's believed. */
export const WATCH_DAYS = 14;
/** Only recent posts can be called, so nobody is held to a number from months ago. */
export const CALLABLE_DAYS = 14;
/** Open calls one person can have out at a time. */
export const MAX_OPEN_CALLS = 3;
/** How long after a failed verdict its session can be edited to fix a typo, once. */
export const CORRECTION_MS = DAY_MS;
/** How close a miss has to be, and how hard it has to feel, to be an honest miss. */
export const HONEST_MARGIN = 0.05;
export const HONEST_RPE = 9;
export const SANDBAG_BADGE_DAYS = 7;

/** Calls can move someone's score this far in a week, either way, so two friends can't trade points to win. */
export const MAX_WEEKLY_CALL_POINTS = 10;

/** Points for each side once a call is settled. Calling isn't free: being wrong costs the caller. */
export const CALL_POINTS: Record<CallStatus, { target: number; caller: number }> = {
  open: { target: 0, caller: 0 },
  watching: { target: 0, caller: 0 },
  honest: { target: 0, caller: 0 },
  cleared: { target: 5, caller: -3 },
  failed: { target: -5, caller: 5 },
  caught: { target: -10, caller: 10 },
};

export interface LiftResult {
  max: number;
  rpe: number | null;
}

/** How a session did on one lift, or null when it didn't do that lift with a weight. */
export function liftIn(entries: Entry[], key: string): LiftResult | null {
  let best: LiftResult | null = null;
  for (const entry of entries) {
    if (entry.kind !== 'strength' || exerciseKey(entry.name) !== key) continue;
    const max = entryMax(entry);
    if (max !== null && (!best || max > best.max)) best = { max, rpe: entry.rpe };
  }
  return best;
}

/** Whether a missed max is close enough that full effort (RPE >= 9) counts as an honest miss. */
export function isCloseMiss(targetMax: number, max: number): boolean {
  return max <= targetMax && max >= targetMax * (1 - HONEST_MARGIN);
}

/** Beat it and it's cleared. Just short at your limit, and you get the benefit of the doubt for now. */
export function judgeCall(targetMax: number, lift: LiftResult): 'cleared' | 'failed' | 'watching' {
  if (lift.max > targetMax) return 'cleared';
  return isCloseMiss(targetMax, lift.max) && lift.rpe !== null && lift.rpe >= HONEST_RPE ? 'watching' : 'failed';
}

/** A watched miss followed by this much more was never a limit. */
export function exposesSandbag(targetMax: number, lift: LiftResult): boolean {
  return lift.max >= targetMax * (1 + HONEST_MARGIN);
}

/** The estimated max to beat for a call's target set. */
export function callTargetMax(targetWeight: number, targetReps: number | null): number {
  return estimatedMax(targetWeight, targetReps);
}

/** Smallest integer rep count (up to the estimate cap) at this weight that beats `targetMax`, or null if unreachable. */
export function repsToBeat(weight: number, targetMax: number): number | null {
  if (!(weight > 0)) return null;
  for (let reps = 1; reps <= MAX_ESTIMATE_REPS; reps += 1) {
    if (estimatedMax(weight, reps) > targetMax) return reps;
  }
  return null;
}

/** Smallest plate-step weight at these reps that beats `targetMax`. */
export function weightToBeatCall(reps: number | null, jump: number, targetMax: number): number {
  const step = jump > 0 ? jump : 2.5;
  const counted = Math.min(Math.max(reps ?? 1, 1), MAX_ESTIMATE_REPS);
  const exact = targetMax / (1 + (counted - 1) / 30);
  let candidate = Math.round(Math.floor(exact / step) * step * 100) / 100;
  while (!(candidate > 0) || estimatedMax(candidate, reps) <= targetMax) {
    candidate = Math.round((candidate + step) * 100) / 100;
  }
  return candidate;
}

/** Someone's call points over a period, each Monday-to-Sunday week capped either way. */
export function cappedCallPoints(settled: { monday: string; points: number }[]): number {
  const weeks = new Map<string, number>();
  for (const { monday, points } of settled) weeks.set(monday, (weeks.get(monday) ?? 0) + points);
  let total = 0;
  for (const points of weeks.values()) total += Math.max(-MAX_WEEKLY_CALL_POINTS, Math.min(MAX_WEEKLY_CALL_POINTS, points));
  return total;
}
