import { findLift, HONEST_MARGIN, HONEST_RPE, MAX_WEIGHT, supersetGroups, voice } from '@sandbag/shared';
import { useQuery } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/api/client';
import { useSession } from '@/auth/session';
import { confirm } from '@/components/confirm';
import { EffortSlider } from '@/components/EffortSlider';
import { HoldButton } from '@/components/HoldButton';
import { Icon } from '@/components/icons';
import { LoadView } from '@/components/LoadView';
import { Burst, FadeIn, feel, GrowBar, Stamp } from '@/components/motion';
import { LiftPicker } from '@/components/LiftPicker';
import { Stepper } from '@/components/Stepper';
import { toast } from '@/components/Toast';
import { Button, Muted, Row, useKeyboardHeight } from '@/components/ui';
import { reactionTo } from '@/data/actions';
import { jumpFor, usePrefs } from '@/data/prefs';
import { useData } from '@/data/store';
import { callForLift, callTargetLabel, evaluateEntryCall, liveCallsOnMe, setCallHint, type EntryCallState } from '@/domain/calls';
import { agoText, daysLeft, isolate, num, plural, round2, summary } from '@/domain/format';
import { activeLogged, bestSetBefore, buildHistory, lastLogged, lastSessionOf, volumeOf, weightToBeat, type Draft, type DraftEntry } from '@/domain/history';
import { afterSet, canMarkDrops, dropsOf, dropWeight, isFinished, setAt, setMax, tickedCount, ticksOf, toEntry, withDone, withDrop, withSetCount, withSetValue, withTick } from '@/domain/sets';
import { colors, fonts, radius, space } from '@/theme';
import { askForRestAlert, watchRest } from './restAlert';
import { LiftTrack, RestRing, SessionClock, SetPips, useSecondsTo, type LiftCallBadge } from './StepParts';
import { JumpSheet, LiftSheet, WarmupSheet, WorkoutSheet } from './StepSheets';
import { useWorkout } from './workout';

const REST_SECONDS = 90;
const REST_STEP = 30;
/** Skipping this much of the rest gets a comment. */
const SHORT_REST_SECONDS = 15;
const LONG_REST_SECONDS = 5 * 60;
/** Past this it isn't rest. */
const MAX_REST_SECONDS = 30 * 60;
const TINY_WEIGHT = 1;
const LOW_EFFORT = 2;
const MANY_REPS = 50;
/** Below this a warm-up is just the work. */
const WARMUP_FROM = 40;
/** Room the header keeps for the back arrow, the clock and the menu. */
const HEADER_RESERVED = 180;

/** Sets ticked across the workout, and how many there are. Timed work counts as one. */
function setTotals(entries: DraftEntry[]): { done: number; all: number } {
  return entries.reduce((sum, entry) => (entry.kind === 'time'
    ? { done: sum.done + Number(entry.done), all: sum.all + 1 }
    : { done: sum.done + tickedCount(entry), all: sum.all + ticksOf(entry).length }), { done: 0, all: 0 });
}

/** One lift at a time, one set at a time, with a rest between sets. */
export function StepLog({ draft }: { draft: Draft }) {
  const workout = useWorkout(draft);
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight(insets.bottom);
  const { width: screenWidth } = useWindowDimensions();
  const logged = useData((state) => state.logged);
  const jumps = usePrefs((state) => state.jumps);
  const setLogging = usePrefs((state) => state.setLogging);
  const me = useSession((state) => state.me);
  const calls = useQuery({ queryKey: ['calls'], queryFn: api.calls });
  const all = useMemo(() => activeLogged(logged), [logged]);
  const index = useMemo(() => buildHistory(all), [all]);

  const [openId, setOpenId] = useState<string | null>(null);
  const [viewSet, setViewSet] = useState<number | null>(null);
  const [setupId, setSetupId] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [swapEntry, setSwapEntry] = useState<DraftEntry | null>(null);
  const [jumpName, setJumpName] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [warmup, setWarmup] = useState<{ weight: number; jump: number } | null>(null);
  const [restEnd, setRestEnd] = useState<number | null>(null);
  const [restTotal, setRestTotal] = useState(REST_SECONDS);
  const [beatBest, setBeatBest] = useState(false);
  const [beatCall, setBeatCall] = useState<string | null>(null);
  const [fire, setFire] = useState(0);
  /** A set being taken to failure and dropped, and how many drops so far. */
  const [dropping, setDropping] = useState<{ id: string; set: number; drops: number } | null>(null);
  const rest = useSecondsTo(restEnd);

  // Evaluate every live call on the user that matches a lift in today's workout.
  const callStates = useMemo(() => {
    const map = new Map<string, EntryCallState>();
    for (const entry of draft.entries) {
      const found = callForLift(calls.data, me?.id, entry.name);
      if (found) map.set(entry.id, evaluateEntryCall(found, entry));
    }
    return map;
  }, [draft.entries, calls.data, me?.id]);

  const callBadges = useMemo(() => {
    const out: Record<string, LiftCallBadge> = {};
    for (const [id, state] of callStates) {
      out[id] = state.call.status === 'watching' ? 'watching' : state.beaten ? 'beaten' : 'open';
    }
    return out;
  }, [callStates]);

  useEffect(() => {
    if (restEnd !== null && rest <= 0) {
      feel.win();
      setRestEnd(null);
      setBeatBest(false);
      setBeatCall(null);
    }
  }, [rest, restEnd]);

  const totals = setTotals(draft.entries);
  // One lift at a time: the one asked for, or else the first with something left.
  const focus = draft.entries.find((entry) => entry.id === openId) ?? (openId ? undefined : draft.entries.find((entry) => !isFinished(entry)));
  const focusFinished = focus ? isFinished(focus) : false;
  const resting = restEnd !== null && rest > 0 && !draft.editing && !focusFinished;
  // Follows the end time, so adding 30 seconds moves the alert too.
  const alertAt = resting ? restEnd : null;
  useEffect(() => {
    if (alertAt === null) return undefined;
    askForRestAlert();
    return watchRest(alertAt);
  }, [alertAt]);

  const stopResting = () => {
    setRestEnd(null);
    setBeatBest(false);
    setBeatCall(null);
  };
  const goTo = (id: string | null) => {
    setOpenId(id);
    setViewSet(null);
    setDropping(null);
  };
  /** A new number carries to the sets not done yet, since that's nearly always what's meant. */
  const editValue = (entry: DraftEntry, set: number, field: 'weight' | 'reps', value: number | null) =>
    workout.update(entry.id, withSetValue(entry, set, field, value, { onward: true, fold: true }));

  const tick = (entry: DraftEntry, set: number, drop = false) => {
    const { weight, reps } = setAt(entry, set);
    // Nothing in at all is someone who forgot the number, not a set worth logging.
    if (weight === null && reps === null) {
      feel.warn();
      toast(voice.needWeight(Date.now()));
      return;
    }
    if (reps === 0) {
      feel.warn();
      toast(voice.zeroReps(Date.now()));
      return;
    }
    const first = tickedCount(entry) === 0;
    const changes = { ...withTick(entry, set, true), ...(drop ? withDrop(entry, set, true) : {}) };
    const ticked = { ...entry, ...changes };
    workout.update(entry.id, changes);
    feel.tick();
    setViewSet(null);
    setDropping(null);

    // Same measure as the rankings, so a stamp here is a new best there too.
    const best = bestSetBefore(index, entry, draft.date);
    const value = weight ? setMax(entry, weight, reps) : null;
    const joke = Boolean(weight) && value === null;
    const today = ticksOf(entry).flatMap((done, position) => {
      const other = setAt(entry, position);
      const max = done && other.weight ? setMax(entry, other.weight, other.reps) : null;
      return max === null ? [] : [max];
    });
    const isBest = best !== null && value !== null && value > best && value > Math.max(0, ...today);
    const prevCall = callStates.get(entry.id);
    const nextCall = prevCall ? evaluateEntryCall(prevCall.call, ticked) : null;
    const justBeatCall = Boolean(prevCall && !prevCall.beaten && nextCall?.beaten);
    if (isBest || justBeatCall) feel.win();
    setBeatBest(isBest);
    setBeatCall(justBeatCall ? prevCall!.call.caller.displayName : null);
    // A joke gets no confetti.
    if (joke) {
      feel.warn();
      toast(voice.noWay(num(weight!), Date.now()));
    } else {
      setFire((shot) => shot + 1);
      if (justBeatCall) {
        toast(`You just beat ${prevCall!.call.caller.displayName}’s call on ${entry.name}!`, null, '🔥');
      } else if (first) {
        // Only the first set of a lift, or it stops being funny by the third.
        if (weight && weight <= TINY_WEIGHT) toast(voice.tinyWeight(num(weight), Date.now()));
        else if (weight && reps && reps >= MANY_REPS) toast(voice.manyReps(reps, Date.now()));
      }
    }

    // A superset goes on to the partner without a rest. Once the whole thing is done it stays here
    // to ask how hard it was, since the honest-miss rule depends on that answer.
    const { next: after, rest } = afterSet(draft.entries.map((other) => (other.id === entry.id ? ticked : other)), entry.id);
    setOpenId(after ?? entry.id);
    if (rest && !draft.editing) {
      setRestTotal(REST_SECONDS);
      setRestEnd(Date.now() + REST_SECONDS * 1000);
    }
    if (isFinished(ticked)) {
      const reaction = reactionTo(ticked, draft.date);
      if (reaction) toast(reaction.line, null, reaction.emoji);
    }
  };

  const undo = (entry: DraftEntry, set: number) => {
    feel.tap();
    toast(voice.undoSet(Date.now()));
    workout.update(entry.id, { ...withTick(entry, set, false), ...withDrop(entry, set, false) });
    setViewSet(null);
  };

  const add = (name: string) => {
    const id = workout.add(name);
    setPicking(false);
    goTo(id);
    stopResting();
  };

  const requestSwap = async (entry: DraftEntry) => {
    feel.tap();
    if (tickedCount(entry) > 0 || entry.done) {
      const ok = await confirm('Swap this lift?', 'You already ticked sets on it. Swapping starts the new lift fresh.', 'Swap');
      if (!ok) return;
    }
    setSetupId(null);
    setSwapEntry(entry);
  };

  const applySwap = (name: string) => {
    if (!swapEntry) return;
    workout.swap(swapEntry.id, name);
    setSwapEntry(null);
    setViewSet(null);
    setDropping(null);
    stopResting();
    toast(`Swapped to ${name}.`);
  };

  // What's moved so far against last time, for something to look at while resting.
  const movedSoFar = volumeOf({ entries: draft.entries.filter((entry) => entry.done).map(toEntry) });
  const lastSession = lastSessionOf(all, draft);
  const movedLastTime = lastSession ? volumeOf(lastSession) : 0;
  const setupEntry = setupId ? draft.entries.find((entry) => entry.id === setupId) : undefined;
  const nextSet = focus && focus.kind !== 'time' ? ticksOf(focus).findIndex((done) => !done) : -1;
  const next = focus && nextSet >= 0 ? setAt(focus, nextSet) : null;

  /** What's on screen now, and the one thing to press. The button always sits under the thumb. */
  const stage = (): { body: ReactNode; action: ReactNode } => {
    if (!draft.entries.length) {
      return {
        body: (
          <FadeIn key="empty" style={styles.center}>
            <Text style={styles.allDone}>WHAT ARE YOU LIFTING?</Text>
            <Muted style={styles.middle}>Pick your first lift. Nothing’s logged until you finish a set.</Muted>
          </FadeIn>
        ),
        action: <Button title="Add a lift" onPress={() => setPicking(true)} style={styles.done} />,
      };
    }

    if (!focus) {
      const summaries = [...callStates.entries()];
      return {
        body: (
          <FadeIn key="all-done" style={styles.center}>
            <Stamp delay={120} style={styles.stamp}><Text style={styles.stampText}>THAT'S ALL</Text></Stamp>
            <Text style={styles.allDone}>{plural(totals.done, 'set')} done.</Text>
            <Muted style={styles.middle}>{voice.allDone(totals.done)}</Muted>
            {summaries.map(([entryId, state]) => {
              const target = callTargetLabel(state.call);
              const good = state.beaten || state.verdict === 'watching';
              return (
                <Pressable
                  key={state.call.id}
                  accessibilityRole="button"
                  onPress={() => { feel.tap(); goTo(entryId); }}
                  style={[styles.callCard, styles.callCardFull, state.beaten ? styles.callCardWon : styles.callCardWarn]}
                >
                  <Text style={[styles.callCardTag, state.beaten ? styles.callCardTagWon : styles.callCardTagWarn]}>
                    {state.beaten
                      ? `${state.call.caller.displayName.toUpperCase()}’S CALL BEATEN · +5 PTS`
                      : state.verdict === 'watching'
                        ? `HONEST MISS · WATCHING 14D`
                        : state.call.status === 'watching'
                          ? state.wouldExpose ? 'CAUGHT SANDBAGGING (-10 PTS)' : 'WATCHED CALL · HOLDING STEADY'
                          : `SHORT OF ${state.call.caller.displayName.toUpperCase()}’S CALL (-5 PTS)`}
                  </Text>
                  <Muted>
                    {state.call.exercise} (beat {target})
                    {state.bestTicked ? ` · Your best: ${num(state.bestTicked.weight)} kg × ${state.bestTicked.reps ?? 1}` : ' · Not logged yet'}
                    {!good && state.call.status === 'open' ? ' · Tap to add a set' : ''}
                  </Muted>
                </Pressable>
              );
            })}
          </FadeIn>
        ),
        action: draft.editing
          ? <Button title="Save changes" onPress={workout.finish} style={styles.done} />
          : <HoldButton title="Hold to finish" onDone={workout.finish} />,
      };
    }

    if (resting) {
      return {
        body: (
          <FadeIn key="rest" style={styles.center}>
            {beatCall ? <Stamp delay={90} style={styles.stamp}><Text style={styles.stampText}>CALL BEATEN</Text></Stamp> : null}
            {beatBest ? <Stamp delay={120} style={styles.stamp}><Text style={styles.stampText}>NEW BEST</Text></Stamp> : null}
            <RestRing seconds={rest} total={restTotal} />
            <Muted style={styles.middle}>{restTotal >= LONG_REST_SECONDS ? voice.longRest(totals.done) : voice.rest(totals.done)}</Muted>
            <Text style={styles.upNext}>Up next: {focus.name}{next?.weight ? `, ${num(next.weight)} kg × ${next.reps ?? '–'}` : ''}</Text>
            {movedLastTime ? (
              <View style={styles.race}>
                <GrowBar ratio={movedSoFar / movedLastTime} color={movedSoFar >= movedLastTime ? colors.volt : colors.chart} height={8} />
                <Text style={styles.raceText}>{movedSoFar.toLocaleString('en-US')} KG SO FAR · {movedSoFar >= movedLastTime ? 'PAST LAST TIME' : `${movedLastTime.toLocaleString('en-US')} LAST TIME`}</Text>
              </View>
            ) : null}
          </FadeIn>
        ),
        action: (
          <>
            <Button title="I’m ready" onPress={() => {
              feel.tap();
              if (restTotal - rest < SHORT_REST_SECONDS) toast(voice.shortRest(Date.now()));
              stopResting();
            }} style={styles.done} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Add ${REST_STEP} seconds`}
              hitSlop={8}
              onPress={() => {
                if (rest + REST_STEP > MAX_REST_SECONDS) {
                  toast(voice.noNap(Date.now()));
                  return;
                }
                feel.tap();
                setRestTotal((total) => total + REST_STEP);
                setRestEnd((end) => (end ?? Date.now()) + REST_STEP * 1000);
              }}
              style={styles.link}
            >
              <Text style={styles.linkText}>+{REST_STEP} seconds</Text>
            </Pressable>
          </>
        ),
      };
    }

    const last = lastLogged(index, focus.name, draft.date);
    const ago = last ? agoText(last.date) : '';
    const head = (
      <View style={styles.head}>
        <Row style={styles.nameBar}>
          <Pressable accessibilityRole="button" accessibilityLabel={`${focus.name} setup`} onPress={() => { feel.tap(); setSetupId(focus.id); }} style={styles.nameRow}>
            <Text style={styles.liftName}>{focus.name}</Text>
            <Icon name="chevron" size={18} color={colors.ink3} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Swap ${focus.name}`}
            hitSlop={8}
            onPress={() => void requestSwap(focus)}
            style={({ pressed }) => [styles.swapPill, pressed && styles.pressed]}
          >
            <Icon name="swap" size={14} color={colors.volt} />
            <Text style={styles.swapPillText}>Swap</Text>
          </Pressable>
        </Row>
        <Muted numberOfLines={2}>{last ? `${ago[0]?.toUpperCase()}${ago.slice(1)}: ${summary({ ...last, rpe: null })}` : 'First time. Start light.'}</Muted>
        {focus.note ? <Muted numberOfLines={1}>{focus.note}</Muted> : null}
      </View>
    );

    if (focus.kind === 'time') {
      return {
        body: (
          <FadeIn key={focus.id} style={styles.stage}>
            {head}
            <Stepper variant="large" label="Minutes" unit="min" value={focus.minutes} step={5} max={1440} onChange={(minutes) => workout.update(focus.id, { minutes })} />
          </FadeIn>
        ),
        action: <Button title={focus.done ? 'Not done' : 'Done'} variant={focus.done ? 'ghost' : 'primary'} style={styles.done} onPress={() => {
          if (!focus.done) feel.tick();
          workout.update(focus.id, withDone(!focus.done));
          if (!focus.done) goTo(null);
        }} />,
      };
    }

    const ticks = ticksOf(focus);
    const set = viewSet ?? ticks.findIndex((done) => !done);
    const pips = (
      <SetPips
        ticks={ticks}
        at={set}
        onPick={(picked) => { feel.tap(); setViewSet(picked); }}
        onAdd={() => { feel.tap(); workout.update(focus.id, withSetCount(focus, ticks.length + 1)); setViewSet(null); }}
      />
    );

    if (focusFinished && viewSet === null) {
      // A finished superset asks about all of its lifts here, since it went straight from one to the next.
      const group = supersetGroups(draft.entries).find((members) => members.includes(focus)) ?? [focus];
      const asked = group.every(isFinished) ? group : [focus];
      const moreLeft = draft.entries.some((other) => !asked.includes(other) && !isFinished(other));
      const effort = (entry: DraftEntry) => (
        <EffortSlider key={entry.id} value={entry.rpe} onChange={(rpe) => {
          if (rpe === 10 && entry.rpe !== 10) toast(voice.rpeTen(Date.now()));
          else if (rpe <= LOW_EFFORT && (entry.rpe === null || entry.rpe > LOW_EFFORT)) toast(voice.rpeLow(Date.now()));
          workout.update(entry.id, { rpe });
        }} />
      );
      const callReview = (entry: DraftEntry) => {
        const state = callStates.get(entry.id);
        if (!state) return null;
        const target = callTargetLabel(state.call);
        const bestText = state.bestTicked ? `${num(state.bestTicked.weight)} kg × ${state.bestTicked.reps ?? 1}` : null;
        if (state.call.status === 'watching') {
          return (
            <View style={[styles.callCard, state.wouldExpose ? styles.callCardDanger : styles.callCardWarn]}>
              <Text style={[styles.callCardTag, state.wouldExpose ? styles.callCardTagDanger : styles.callCardTagWarn]}>
                {state.wouldExpose ? 'WARNING: +5% PAST WATCHED MISS (-10 PTS)' : `UNDER WATCH · ${daysLeft(state.call.deadlineAt!)}`}
              </Text>
              <Muted>
                {state.wouldExpose
                  ? `Your ${bestText} jumps ${HONEST_MARGIN * 100}% past ${target} and will count as caught sandbagging.`
                  : `Your ${bestText ?? 'session'} stays under the +${HONEST_MARGIN * 100}% threshold.`}
              </Muted>
            </View>
          );
        }
        if (state.beaten) {
          return (
            <View style={[styles.callCard, styles.callCardWon]}>
              <Text style={[styles.callCardTag, styles.callCardTagWon]}>
                {state.call.caller.displayName.toUpperCase()}’S CALL BEATEN · +5 PTS
              </Text>
              <Muted>Your best set ({bestText}) beat {target}.</Muted>
            </View>
          );
        }
        if (state.closeMiss) {
          const honest = entry.rpe !== null && entry.rpe >= HONEST_RPE;
          return (
            <View style={[styles.callCard, honest ? styles.callCardWon : styles.callCardWarn]}>
              <Text style={[styles.callCardTag, honest ? styles.callCardTagWon : styles.callCardTagWarn]}>
                {honest ? 'HONEST MISS · WATCHING 14D (0 PTS)' : `JUST SHORT OF ${state.call.caller.displayName.toUpperCase()}’S CALL`}
              </Text>
              <Muted>
                {honest
                  ? `Your ${bestText} was within ${HONEST_MARGIN * 100}% of ${target} at RPE ${entry.rpe}. Hold steady for 14 days to clear it.`
                  : `Your ${bestText} was within ${HONEST_MARGIN * 100}% of ${target}. Log RPE ${HONEST_RPE}+ below if that was your limit, or tap + to add a heavier set.`}
              </Muted>
            </View>
          );
        }
        return (
          <View style={[styles.callCard, styles.callCardWarn]}>
            <Text style={[styles.callCardTag, styles.callCardTagWarn]}>
              SHORT OF {state.call.caller.displayName.toUpperCase()}’S CALL (-5 PTS IF FINISHED)
            </Text>
            <Muted>Your best ({bestText ?? 'none'}) didn’t beat {target}. Tap + above to add a heavier set if you’ve got more left.</Muted>
          </View>
        );
      };
      return {
        body: (
          <FadeIn key={`${focus.id}-effort`} style={styles.stage}>
            {asked.length > 1 ? null : head}
            {asked.length > 1 && !beatBest && !beatCall ? null : (
              <View style={styles.picture}>
                {beatCall ? <Stamp delay={90} style={styles.stamp}><Text style={styles.stampText}>CALL BEATEN</Text></Stamp> : null}
                {beatBest ? <Stamp delay={120} style={styles.stamp}><Text style={styles.stampText}>NEW BEST</Text></Stamp> : null}
              </View>
            )}
            {asked.length > 1 ? asked.map((entry) => (
              <View key={entry.id} style={styles.head}>
                <Text style={styles.liftName}>{entry.name}</Text>
                {callReview(entry)}
                {effort(entry)}
              </View>
            )) : (
              <>
                {callReview(focus)}
                {pips}
                {effort(focus)}
              </>
            )}
          </FadeIn>
        ),
        action: <Button title={moreLeft ? 'Next lift' : 'That’s everything'} onPress={() => { feel.tap(); goTo(null); }} style={styles.done} />,
      };
    }

    if (set < 0) return { body: null, action: null };
    const done = ticks[set] ?? false;
    const { weight, reps } = setAt(focus, set);
    const best = bestSetBefore(index, focus, draft.date);
    const jump = jumpFor(jumps, focus.name);
    const max = weight ? setMax(focus, weight, reps) : null;
    // More than anyone's lifted. Most likely a slipped zero, so that's offered as the way out.
    const joke = !done && reps !== 0 && Boolean(weight) && max === null;
    const beating = !done && reps !== 0 && best !== null && max !== null && max > best;
    const toBeat = !done && !beating && !joke && best !== null && weight ? weightToBeat(weight, reps, jump, best) : null;
    // Someone called this lift: keep the call visible across every set, and show exact math to beat it.
    const focusCallState = callStates.get(focus.id);
    const called = focusCallState?.call;
    const callHint = called && !joke ? setCallHint(called, focus, weight, reps, jump) : null;
    const activeOpenCall = called && called.status === 'open' && !focusCallState?.beaten;
    const kit = findLift(focus.name)?.kit;
    const drop = dropping && dropping.id === focus.id && dropping.set === set && !done ? dropping : null;
    // Past the smallest jump there's nothing lighter to suggest, only an opinion.
    const dropTo = drop && weight ? dropWeight(weight, jump, drop.drops) : null;
    const bottomedOut = dropTo !== null && dropTo <= jump;
    const wasDrop = done && (dropsOf(focus)[set] ?? false);
    const canWarmUp = !drop && !joke && !draft.editing && set === 0 && tickedCount(focus) === 0 && (weight ?? 0) >= WARMUP_FROM;
    return {
      body: (
        <FadeIn key={`${focus.id}-${set}`} style={styles.stage}>
          {head}
          {focusCallState ? (
            <View style={[styles.callCard, focusCallState.beaten ? styles.callCardWon : focusCallState.wouldExpose || callHint?.wouldExpose ? styles.callCardDanger : styles.callCardWarn]}>
              <Row style={styles.callCardTop}>
                <Icon name="bag" size={16} color={focusCallState.beaten ? colors.volt : focusCallState.wouldExpose || callHint?.wouldExpose ? colors.danger : colors.warn} />
                <Text style={[styles.callCardTag, focusCallState.beaten ? styles.callCardTagWon : focusCallState.wouldExpose || callHint?.wouldExpose ? styles.callCardTagDanger : styles.callCardTagWarn]}>
                  {focusCallState.beaten
                    ? `${focusCallState.call.caller.displayName.toUpperCase()}’S CALL BEATEN ✓`
                    : focusCallState.call.status === 'watching'
                      ? `WATCHED MISS · ${daysLeft(focusCallState.call.deadlineAt!)}`
                      : `${focusCallState.call.caller.displayName.toUpperCase()} CALLED SANDBAG · BEAT ${callTargetLabel(focusCallState.call)?.toUpperCase()}`}
                </Text>
              </Row>
              {focusCallState.beaten && focusCallState.beatenSet ? (
                <Muted>
                  Cleared on Set {focusCallState.beatenSet.set + 1} ({num(focusCallState.beatenSet.weight)} kg × {focusCallState.beatenSet.reps ?? 1} vs {callTargetLabel(focusCallState.call)}).
                </Muted>
              ) : focusCallState.call.status === 'watching' ? (
                <Muted>
                  {callHint?.wouldExpose
                    ? `This set jumps ${HONEST_MARGIN * 100}%+ past ${callTargetLabel(focusCallState.call)} and will count as caught sandbagging.`
                    : `“${isolate(focusCallState.call.line)}” Target was ${callTargetLabel(focusCallState.call)}.`}
                </Muted>
              ) : (
                <Muted>“{isolate(focusCallState.call.line)}”</Muted>
              )}
            </View>
          ) : null}
          {canWarmUp ? (
            <Pressable accessibilityRole="button" accessibilityLabel="See warm-up sets" onPress={() => { feel.tap(); setWarmup({ weight: weight!, jump }); }} style={styles.warmLink}>
              <Text style={styles.linkText}>Warm up first</Text>
              <Icon name="chevron" size={14} color={colors.volt} />
            </Pressable>
          ) : null}
          <View style={styles.picture}>
            {kit ? <LoadView weight={weight} kit={kit} perSide={focus.perSide} includesEquipment={focus.includesEquipment} /> : null}
          </View>
          <View style={styles.target}>
            {drop ? (
              <Stamp key={`drop-${drop.drops}`}>
                <Text style={styles.targetStamp}>{bottomedOut ? 'NOTHING LEFT TO DROP' : dropTo !== null ? `DROP TO ABOUT ${num(dropTo)} KG` : 'DROP THE WEIGHT'}</Text>
              </Stamp>
            ) : null}
            {bottomedOut ? <Muted style={styles.middle}>{voice.dropFloor(drop!.drops)}</Muted> : null}
            {wasDrop ? <Text style={styles.targetText}>DROP SET</Text> : null}
            {!drop && joke ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${num(weight!)} kilos is more than anyone has lifted. Fix it.`}
                onPress={() => {
                  feel.tap();
                  const smaller = round2(weight! / 10);
                  editValue(focus, set, 'weight', setMax(focus, smaller, reps) === null ? null : smaller);
                }}
                style={styles.targetTry}
              >
                <Icon name="target" size={16} color={colors.danger} />
                <Text style={[styles.targetText, styles.targetJoke]}>THAT’S A WORLD RECORD. TYPO?</Text>
              </Pressable>
            ) : null}
            {!drop && !done && activeOpenCall && callHint ? (
              callHint.beats ? <Stamp key="cleared"><Text style={styles.targetStamp}>THIS SET BEATS {called.caller.displayName.toUpperCase()}’S CALL</Text></Stamp> : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Called by ${called.caller.displayName}. Load ${num(callHint.suggestedWeight)} kilos${callHint.suggestedReps ? ` for ${callHint.suggestedReps} reps` : ''}.`}
                  onPress={() => {
                    feel.warn();
                    const loaded = { ...focus, ...withSetValue(focus, set, 'weight', callHint.suggestedWeight, { onward: true }) };
                    workout.update(focus.id, callHint.suggestedReps === null ? loaded : { ...loaded, ...withSetValue(loaded, set, 'reps', callHint.suggestedReps, { onward: true, fold: true }) });
                  }}
                  style={styles.targetTry}
                >
                  <Icon name="target" size={16} color={colors.warn} />
                  <Text style={[styles.targetText, styles.targetCall]}>{callHint.hint.toUpperCase()}</Text>
                </Pressable>
              )
            ) : null}
            {!drop && !activeOpenCall && beating ? <Stamp key="best"><Text style={styles.targetStamp}>THAT'S A NEW BEST</Text></Stamp> : null}
            {!drop && !activeOpenCall && toBeat !== null ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Try ${num(toBeat)} kilos for a new best`}
                onPress={() => { feel.tap(); editValue(focus, set, 'weight', toBeat); }}
                style={styles.targetTry}
              >
                <Icon name="target" size={16} color={colors.volt} />
                <Text style={styles.targetText}>TRY {num(toBeat)} KG FOR A NEW BEST</Text>
              </Pressable>
            ) : null}
          </View>
          {pips}
          <View style={styles.dials}>
            <View style={styles.flex}>
              <Stepper variant="compact" label="Weight" unit="kg" value={weight} step={jump} max={MAX_WEIGHT} onStepPress={() => { feel.tap(); setJumpName(focus.name); }} onChange={(value) => editValue(focus, set, 'weight', value)} />
            </View>
            <View style={styles.flex}>
              <Stepper variant="compact" label="Reps" value={reps} step={1} max={1000} decimals={false} onChange={(value) => editValue(focus, set, 'reps', value)} />
            </View>
          </View>
        </FadeIn>
      ),
      action: done ? (
        <>
          <Button title="Keep it" onPress={() => { feel.tap(); setViewSet(null); }} />
          <Button title="Undo this set" variant="ghost" onPress={() => undo(focus, set)} />
        </>
      ) : drop ? (
        <>
          <Button title={`Drop set ${set + 1} of ${ticks.length} done`} onPress={() => tick(focus, set, true)} style={styles.done} />
          <Row>
            <Button title="Drop again" variant="ghost" onPress={() => {
              if (bottomedOut) {
                feel.warn();
                toast(voice.dropFloor(Date.now()));
                return;
              }
              feel.tap();
              setDropping({ ...drop, drops: drop.drops + 1 });
            }} style={styles.flex} />
            <Button title="Not a drop set" variant="ghost" onPress={() => { feel.tap(); setDropping(null); }} style={styles.flex} />
          </Row>
        </>
      ) : (
        <>
          <Button title={`Set ${set + 1} of ${ticks.length} done`} onPress={() => tick(focus, set)} style={styles.done} />
          {canMarkDrops(ticks.length) && !joke ? (
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => { feel.tap(); setDropping({ id: focus.id, set, drops: 1 }); }} style={styles.link}>
              <Text style={styles.linkText}>Make it a drop set</Text>
            </Pressable>
          ) : null}
        </>
      ),
    };
  };

  const { body, action } = stage();
  const otherOpenCalls = [...callStates.entries()].filter(([id, state]) => id !== focus?.id && !state.beaten);
  const missingOpenCalls = useMemo(() => {
    const inWorkout = new Set([...callStates.values()].map((state) => state.call.id));
    return liveCallsOnMe(calls.data, me?.id).filter((call) => call.status === 'open' && !inWorkout.has(call.id));
  }, [calls.data, me?.id, callStates]);

  return (
    <View style={[styles.host, { paddingBottom: keyboard }]}>
      <Stack.Screen
        options={{
          headerTitle: () => <Text numberOfLines={1} style={[styles.headerTitle, { maxWidth: screenWidth - HEADER_RESERVED }]}>{draft.title}</Text>,
          headerRight: () => (
            <View style={styles.headerRight}>
              {draft.startedAt && !draft.editing ? <SessionClock startedAt={draft.startedAt} /> : null}
              <Pressable accessibilityRole="button" accessibilityLabel="More options" hitSlop={6} onPress={() => setMore(true)} style={styles.iconButton}>
                <Icon name="more" size={26} color={colors.ink} />
              </Pressable>
            </View>
          ),
        }}
      />
      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>
        {draft.entries.length ? (
          <LiftTrack
            entries={draft.entries}
            focusId={focus?.id ?? null}
            callBadges={callBadges}
            onPick={(id) => { feel.tap(); stopResting(); goTo(id); }}
            onAdd={() => setPicking(true)}
          />
        ) : null}
        {focus && !resting && (otherOpenCalls.length || missingOpenCalls.length) ? (
          <View style={styles.otherCalls}>
            {otherOpenCalls.map(([entryId, state]) => (
              <Pressable
                key={state.call.id}
                accessibilityRole="button"
                onPress={() => { feel.tap(); stopResting(); goTo(entryId); }}
                style={styles.otherCallPill}
              >
                <Icon name="bag" size={14} color={colors.warn} />
                <Text numberOfLines={1} style={styles.otherCallText}>
                  {state.call.caller.displayName} called {state.call.exercise}: beat {callTargetLabel(state.call)}
                </Text>
                <Icon name="chevron" size={14} color={colors.warn} />
              </Pressable>
            ))}
            {missingOpenCalls.map((call) => (
              <Pressable
                key={call.id}
                accessibilityRole="button"
                accessibilityLabel={`Add ${call.exercise} to answer ${call.caller.displayName}’s call`}
                onPress={() => { feel.tap(); add(call.exercise); }}
                style={styles.missingCallPill}
              >
                <Icon name="bag" size={14} color={colors.ink3} />
                <Text numberOfLines={1} style={styles.missingCallText}>
                  Open call: {call.caller.displayName} called {call.exercise} ({callTargetLabel(call)}) · + Add
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {body}
      </ScrollView>
      {action ? <View style={[styles.action, { paddingBottom: keyboard ? space.md : insets.bottom + space.md }]}>{action}</View> : null}

      <LiftPicker
        visible={picking || Boolean(swapEntry)}
        replacing={swapEntry?.name}
        onClose={() => { setPicking(false); setSwapEntry(null); }}
        exclude={draft.entries.map((entry) => entry.name)}
        onPick={(name) => (swapEntry ? applySwap(name) : add(name))}
      />
      <LiftSheet
        entry={setupEntry}
        onChange={(changes) => setupEntry && workout.update(setupEntry.id, changes)}
        onSwap={() => { if (setupEntry) void requestSwap(setupEntry); }}
        onRemove={() => {
          if (setupEntry) workout.remove(setupEntry.id);
          setSetupId(null);
          goTo(null);
        }}
        onClose={() => setSetupId(null)}
      />
      <WarmupSheet warmup={warmup} onClose={() => setWarmup(null)} />
      <JumpSheet name={jumpName} onClose={() => setJumpName(null)} />
      <WorkoutSheet
        visible={more}
        draft={draft}
        finishLabel={totals.done && focus ? (draft.editing ? 'Save changes' : `Finish now, ${totals.done} of ${totals.all} sets`) : null}
        onFinish={() => { setMore(false); workout.finish(); }}
        onRename={workout.rename}
        onRedate={workout.redate}
        onMove={workout.move}
        onLink={workout.link}
        onListView={() => { setMore(false); setLogging('list'); }}
        onDiscard={() => { setMore(false); void workout.discard(); }}
        onClose={() => setMore(false)}
      />
      <Burst fire={fire} big={beatBest || Boolean(beatCall)} />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  host: { flex: 1, backgroundColor: colors.bg },
  scroll: { flexGrow: 1, width: '100%', maxWidth: 640, alignSelf: 'center', gap: space.lg, paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: space.md },
  action: { width: '100%', maxWidth: 640, alignSelf: 'center', gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.sm },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  headerTitle: { fontFamily: fonts.label, fontSize: 18, color: colors.ink },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  warmLink: { flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'flex-start', minHeight: 44 },
  stage: { flex: 1, gap: space.md },
  head: { gap: 2 },
  nameBar: { alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  nameRow: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.xs },
  swapPill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: space.md, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface },
  swapPillText: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 0.5, color: colors.volt },
  pressed: { opacity: 0.75 },
  liftName: { flexShrink: 1, fontFamily: fonts.display, fontSize: 40, lineHeight: 44, color: colors.ink },
  otherCalls: { gap: space.xs },
  otherCallPill: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.warnLine, backgroundColor: colors.warnBg },
  otherCallText: { flex: 1, fontFamily: fonts.bodyStrong, fontSize: 13, color: colors.warn },
  missingCallPill: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line, backgroundColor: colors.surface },
  missingCallText: { flex: 1, fontFamily: fonts.body, fontSize: 12, color: colors.ink2 },
  callCard: { gap: space.xs, padding: space.md, borderRadius: radius.md, borderWidth: 1 },
  callCardFull: { alignSelf: 'stretch' },
  callCardTop: { gap: space.xs },
  callCardWarn: { borderColor: colors.warnLine, backgroundColor: colors.warnBg },
  callCardWon: { borderColor: colors.doneLine, backgroundColor: colors.doneBg },
  callCardDanger: { borderColor: colors.danger, backgroundColor: colors.warnBg },
  callCardTag: { flex: 1, fontFamily: fonts.label, fontSize: 13, letterSpacing: 1 },
  callCardTagWarn: { color: colors.warn },
  callCardTagWon: { color: colors.volt },
  callCardTagDanger: { color: colors.danger },
  picture: { flex: 1, minHeight: 88, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center' },
  dials: { flexDirection: 'row', gap: space.md },
  target: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  targetStamp: { paddingHorizontal: space.sm, fontFamily: fonts.display, fontSize: 24, lineHeight: 30, color: colors.volt, textAlign: 'center' },
  targetTry: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 44, paddingHorizontal: space.md },
  targetText: { flexShrink: 1, fontFamily: fonts.label, fontSize: 15, letterSpacing: 1, color: colors.volt, textAlign: 'center' },
  targetCall: { color: colors.warn },
  targetJoke: { color: colors.danger },
  race: { alignSelf: 'stretch', gap: space.xs, marginTop: space.sm },
  raceText: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1, color: colors.ink3, textAlign: 'center' },
  done: { minHeight: 72 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.md },
  middle: { textAlign: 'center' },
  allDone: { fontFamily: fonts.display, fontSize: 40, lineHeight: 48, color: colors.ink, textAlign: 'center' },
  upNext: { fontFamily: fonts.bodyStrong, fontSize: 17, color: colors.ink, textAlign: 'center' },
  stamp: { alignSelf: 'center', paddingHorizontal: space.md, paddingVertical: space.xs, borderWidth: 3, borderColor: colors.volt, borderRadius: 6 },
  stampText: { fontFamily: fonts.display, fontSize: 34, lineHeight: 36, color: colors.volt },
  link: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  linkText: { fontFamily: fonts.bodyStrong, fontSize: 15, color: colors.volt },
});
