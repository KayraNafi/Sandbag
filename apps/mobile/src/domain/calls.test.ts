import type { CallView, LoggedWorkout } from '@sandbag/shared';
import { describe, expect, it } from 'vitest';
import type { DraftEntry } from './history';
import { evaluateEntryCall, setCallHint, workoutCallVerdicts } from './calls';

const seif = { id: 'seif', username: 'seif', displayName: 'Seif', avatar: 'shades' as const };
const me = { id: 'me', username: 'me', displayName: 'Me', avatar: 'bull' as const };

const openCall = (extra: Partial<CallView> = {}): CallView => ({
  id: 'call-1',
  caller: seif,
  target: me,
  exercise: 'Bench press',
  targetWeight: 60,
  targetReps: 8,
  line: 'That looked easy.',
  status: 'open',
  deadlineAt: '2026-12-20T00:00:00.000Z',
  resolvedAt: null,
  settledBy: null,
  points: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  ...extra,
});

const draft = (extra: Partial<DraftEntry> = {}): DraftEntry => ({
  id: 'e1',
  name: 'Bench press',
  kind: 'strength',
  sets: 3,
  reps: 8,
  weight: 60,
  perSide: false,
  rpe: null,
  minutes: null,
  note: '',
  done: false,
  ...extra,
});

describe('setCallHint', () => {
  const call = openCall();

  it('explains why heavier weight for fewer reps still falls short', () => {
    // 62.5 x 6 has e1RM 72.92 vs target 60 x 8 = 74
    const res = setCallHint(call, draft(), 62.5, 6, 2.5);
    expect(res.beats).toBe(false);
    expect(res.hint).toContain('7 reps');
    expect(res.hint).toContain('65 kg');
    expect(res.suggestedWeight).toBe(65);
  });

  it('calls out an exact match as not beating the call', () => {
    const res = setCallHint(call, draft(), 60, 8, 2.5);
    expect(res.beats).toBe(false);
    expect(res.matches).toBe(true);
    expect(res.hint).toContain('Matches');
    expect(res.hint).toContain('9 reps');
  });

  it('confirms when a set beats the call', () => {
    expect(setCallHint(call, draft(), 62.5, 7, 2.5).beats).toBe(true);
    expect(setCallHint(call, draft(), 60, 9, 2.5).beats).toBe(true);
  });
});

describe('evaluateEntryCall', () => {
  const call = openCall();

  it('stays beaten across later lighter sets once a ticked set beats it', () => {
    const entry = draft({
      sets: 3,
      setWeights: [62.5, 55, 55],
      setReps: [8, 8, 8],
      ticks: [true, false, false],
      done: true,
    });
    const state = evaluateEntryCall(call, entry);
    expect(state.beaten).toBe(true);
    expect(state.beatenSet?.set).toBe(0);
    expect(state.verdict).toBe('cleared');
  });

  it('flags a close miss so the RPE screen can offer an honest miss', () => {
    const entry = draft({ weight: 62.5, reps: 6, ticks: [true, true, true], done: true, rpe: 8 });
    expect(evaluateEntryCall(call, entry)).toMatchObject({ beaten: false, closeMiss: true, verdict: 'failed' });
    const hard = draft({ weight: 62.5, reps: 6, ticks: [true, true, true], done: true, rpe: 9.5 });
    expect(evaluateEntryCall(call, hard)).toMatchObject({ beaten: false, closeMiss: true, verdict: 'watching' });
  });
});

describe('workoutCallVerdicts', () => {
  it('computes instant verdict for a newly finished workout before sync completes', () => {
    const workout: LoggedWorkout = {
      id: 'w-new',
      date: '2026-12-07',
      title: 'Push',
      savedWorkoutId: null,
      entries: [{ id: 'e1', name: 'Bench press', kind: 'strength', sets: 3, reps: 6, weight: 62.5, perSide: false, rpe: 8, minutes: null, note: '' }],
      updatedAt: Date.parse('2026-12-07T18:00:00.000Z'),
      deleted: false,
    };
    const [outcome] = workoutCallVerdicts(workout, [openCall()], 'me');
    expect(outcome).toMatchObject({ status: 'failed', points: -5, bestText: '62.5 kg × 6', targetText: '60 kg × 8', canCorrect: true });
  });

  it('reads the server settled verdict once synced', () => {
    const workout: LoggedWorkout = {
      id: 'w-synced',
      date: '2026-12-07',
      title: 'Push',
      savedWorkoutId: null,
      entries: [{ id: 'e1', name: 'Bench press', kind: 'strength', sets: 3, reps: 8, weight: 62.5, perSide: false, rpe: 8, minutes: null, note: '' }],
      updatedAt: Date.parse('2026-12-07T18:00:00.000Z'),
      deleted: false,
    };
    const settled = openCall({ status: 'cleared', deadlineAt: null, settledBy: 'w-synced', resolvedAt: '2026-12-07T18:01:00.000Z', points: 5 });
    const [outcome] = workoutCallVerdicts(workout, [settled], 'me');
    expect(outcome).toMatchObject({ status: 'cleared', points: 5, bestText: '62.5 kg × 8', canCorrect: false });
  });
});
