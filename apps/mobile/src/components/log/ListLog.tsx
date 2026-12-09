import { HONEST_MARGIN, HONEST_RPE, isCloseMiss, MAX_WEIGHT } from '@sandbag/shared';
import { useQuery } from '@tanstack/react-query';
import { Stack } from 'expo-router';
import { useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '@/api/client';
import { useSession } from '@/auth/session';
import { confirm } from '@/components/confirm';
import { Icon } from '@/components/icons';
import { LiftPicker } from '@/components/LiftPicker';
import { SupersetList } from '@/components/Superset';
import { feel } from '@/components/motion';
import { Stepper } from '@/components/Stepper';
import { toast } from '@/components/Toast';
import { Button, Card, Chip, Field, Label, MoveButtons, Muted, NumberField, Row, Screen, Segments } from '@/components/ui';
import { reactionTo } from '@/data/actions';
import { jumpFor, usePrefs } from '@/data/prefs';
import { useData } from '@/data/store';
import { callForLift, callTargetLabel, evaluateEntryCall, liveCallsOnMe, setCallHint, type EntryCallState } from '@/domain/calls';
import { agoText, backfillDates, dayLabel, daysLeft, earnsPoints, HISTORY_ONLY, isolate, num, PICK_DAY, summary } from '@/domain/format';
import { activeLogged, buildHistory, lastLogged, recentWeights, type Draft, type DraftEntry } from '@/domain/history';
import { canMarkDrops, canVary, hasDrops, perSetLists, varies, withDone, withLastDrop, withSetCount, withSetValue, withVarying } from '@/domain/sets';
import { colors, fonts, radius, space } from '@/theme';
import { useWorkout } from './workout';

const NOTE_MAX = 200;

const finishTitle = (draft: Draft, done: number) => (draft.editing ? 'Save changes' : `Finish · ${done} of ${draft.entries.length}`);

/** "Last time" for a lift, so the numbers to beat are in view. */
function LastTime({ name, date }: { name: string; date: string }) {
  const logged = useData((state) => state.logged);
  const last = useMemo(() => lastLogged(buildHistory(activeLogged(logged)), name, date), [logged, name, date]);
  return last ? <Muted>Last time, {agoText(last.date)}: {summary(last)}</Muted> : <Muted>First time logging this one.</Muted>;
}

/** The name, progress, the day it counts for, and the switch between layouts. `chips` adds a layout's own. */
function WorkoutHeader({ draft, done, chips, onRename, onRedate }: {
  draft: Draft;
  done: number;
  chips?: ReactNode;
  onRename: (title: string) => void;
  onRedate: (date: string) => void;
}) {
  const logging = usePrefs((state) => state.logging);
  const setLogging = usePrefs((state) => state.setLogging);
  const [pickingDate, setPickingDate] = useState(false);
  return (
    <>
      <TextInput
        accessibilityLabel="Workout name"
        maxLength={100}
        value={draft.title}
        onChangeText={onRename}
        style={styles.title}
      />
      {draft.entries.length ? <Segments total={draft.entries.length} done={done} /> : null}
      <Row style={styles.wrap}>
        {draft.editing ? null : <Chip title={dayLabel(draft.date)} active={pickingDate} onPress={() => setPickingDate(!pickingDate)} />}
        {chips}
        <Chip title={logging === 'steps' ? 'List view' : 'Step by step'} onPress={() => setLogging(logging === 'steps' ? 'list' : 'steps')} />
      </Row>
      {pickingDate ? (
        <>
          <Muted>{PICK_DAY}</Muted>
          <Row style={styles.wrap}>
            {backfillDates().map((date) => (
              <Chip key={date} title={dayLabel(date)} active={date === draft.date} onPress={() => {
                onRedate(date);
                setPickingDate(false);
              }} />
            ))}
          </Row>
        </>
      ) : null}
      {!draft.editing && !earnsPoints(draft.date) ? <Muted>{HISTORY_ONLY}</Muted> : null}
    </>
  );
}

function Editor({ entry, date, callState, onChange, onSwap, onRemove }: {
  entry: DraftEntry;
  date: string;
  callState?: EntryCallState;
  onChange: (changes: Partial<DraftEntry>) => void;
  onSwap: () => void;
  onRemove: () => void;
}) {
  const logged = useData((state) => state.logged);
  const jump = usePrefs((state) => jumpFor(state.jumps, entry.name));
  const weights = useMemo(() => recentWeights(buildHistory(activeLogged(logged)), entry.name), [logged, entry.name]);
  const varying = varies(entry);
  const lists = perSetLists(entry);
  const dropped = hasDrops(entry);
  const best = callState?.bestEntered;
  const enteredBeats = Boolean(callState && callState.call.status === 'open' && best && best.max > callState.targetMax);
  const enteredCloseMiss = Boolean(callState && callState.call.status === 'open' && !enteredBeats && best && isCloseMiss(callState.targetMax, best.max));
  const hint = callState && callState.call.status === 'open' && !enteredBeats
    ? setCallHint(callState.call, entry, best?.weight ?? entry.weight, best?.reps ?? entry.reps, jump)
    : null;

  return (
    <View style={styles.editor}>
      {callState ? (
        <View style={[styles.callBox, enteredBeats ? styles.callBoxWon : styles.callBoxWarn]}>
          <Text style={[styles.callTitle, enteredBeats ? styles.callTitleWon : styles.callTitleWarn]}>
            {enteredBeats
              ? `${callState.call.caller.displayName.toUpperCase()}’S CALL BEATEN ✓ (+5 PTS)`
              : callState.call.status === 'watching'
                ? `WATCHED MISS · ${daysLeft(callState.call.deadlineAt!)}`
                : `${callState.call.caller.displayName.toUpperCase()} CALLED SANDBAG · BEAT ${callTargetLabel(callState.call)?.toUpperCase()}`}
          </Text>
          <Muted>“{isolate(callState.call.line)}”</Muted>
          {hint ? <Text style={styles.callHint}>{hint.hint}</Text> : null}
          {enteredCloseMiss ? (
            <Muted>
              {entry.rpe !== null && entry.rpe >= HONEST_RPE
                ? `Within ${HONEST_MARGIN * 100}% at RPE ${entry.rpe} — counts as an honest miss (watching 14d).`
                : `Within ${HONEST_MARGIN * 100}% of target. Log RPE ${HONEST_RPE}+ if that was your limit for an honest miss.`}
            </Muted>
          ) : null}
          {hint && !varying ? (
            <Chip
              title={`Load ${num(hint.suggestedWeight)} kg${hint.suggestedReps ? ` × ${hint.suggestedReps}` : ''}`}
              onPress={() => {
                feel.tap();
                onChange({ weight: hint.suggestedWeight, ...(hint.suggestedReps !== null ? { reps: hint.suggestedReps } : {}) });
              }}
            />
          ) : null}
        </View>
      ) : null}
      <LastTime name={entry.name} date={date} />
      <Row style={styles.wrap}>
        <Chip title="Weight" active={entry.kind === 'strength'} onPress={() => onChange({ kind: 'strength' })} />
        <Chip title="Time" active={entry.kind === 'time'} onPress={() => onChange({ kind: 'time' })} />
        {entry.kind === 'strength' ? <Chip title="Each side" active={entry.perSide} onPress={() => onChange({ perSide: !entry.perSide })} /> : null}
        {entry.kind === 'strength' && canVary(entry.sets ?? 0) ? <Chip title="Vary sets" active={varying} onPress={() => onChange(withVarying(entry, !varying))} /> : null}
        {entry.kind === 'strength' && canMarkDrops(entry.sets ?? 1) ? <Chip title="Drop set" active={dropped} onPress={() => onChange(withLastDrop(entry, !dropped))} /> : null}
      </Row>
      {entry.kind === 'time' ? (
        <NumberField label="Minutes" unit="min" value={entry.minutes} max={1440} onChange={(minutes) => onChange({ minutes })} />
      ) : (
        <>
          {varying ? null : <Stepper label="Weight, kg" unit="kg" value={entry.weight} step={jump} max={MAX_WEIGHT} onChange={(weight) => onChange({ weight })} />}
          {!varying && weights.length > 1 ? (
            <Row style={styles.wrap}>
              {weights.map((weight) => <Chip key={weight} title={num(weight)} active={entry.weight === weight} onPress={() => onChange({ weight })} />)}
            </Row>
          ) : null}
          <Label>Bar or machine weight</Label>
          <Row style={styles.wrap}>
            <Chip title="Included" active={entry.includesEquipment === true} onPress={() => onChange({ includesEquipment: entry.includesEquipment === true ? undefined : true })} />
            <Chip title="Not included" active={entry.includesEquipment === false} onPress={() => onChange({ includesEquipment: entry.includesEquipment === false ? undefined : false })} />
          </Row>
          <Row>
            <NumberField label="Sets" decimals={false} value={entry.sets} max={1000} onChange={(sets) => onChange(withSetCount(entry, sets))} />
            {varying ? null : <NumberField label="Reps" decimals={false} value={entry.reps} max={1000} onChange={(reps) => onChange({ reps })} />}
            <NumberField label="RPE" value={entry.rpe} max={10} onChange={(rpe) => onChange({ rpe })} />
          </Row>
          {varying ? lists.setReps.map((reps, set) => (
            <Row key={set} style={styles.bottom}>
              <Text style={styles.setName}>Set {set + 1}</Text>
              <NumberField label="kg" unit="kg" value={lists.setWeights[set] ?? null} max={MAX_WEIGHT} onChange={(value) => onChange(withSetValue(entry, set, 'weight', value))} />
              <NumberField label="Reps" decimals={false} value={reps} max={1000} onChange={(value) => onChange(withSetValue(entry, set, 'reps', value))} />
            </Row>
          )) : null}
        </>
      )}
      <Field label="Note" placeholder="last set 13.6" maxLength={NOTE_MAX} value={entry.note} onChangeText={(note) => onChange({ note })} />
      <Row>
        <View style={styles.flex}><Button title="Swap lift" variant="ghost" onPress={onSwap} /></View>
        <View style={styles.flex}><Button title="Remove" variant="danger" onPress={onRemove} /></View>
      </Row>
    </View>
  );
}

/** Every lift on one list: open one to change its numbers, tick it when it's done. */
export function ListLog({ draft }: { draft: Draft }) {
  const workout = useWorkout(draft);
  const me = useSession((state) => state.me);
  const calls = useQuery({ queryKey: ['calls'], queryFn: api.calls });
  const [openId, setOpenId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);
  const [linking, setLinking] = useState(false);
  const [picking, setPicking] = useState(false);
  const [swapEntry, setSwapEntry] = useState<DraftEntry | null>(null);

  const requestSwap = async (entry: DraftEntry) => {
    feel.tap();
    if (entry.done) {
      const ok = await confirm('Swap this lift?', 'You already marked it done. Swapping starts the new lift fresh.', 'Swap');
      if (!ok) return;
    }
    setSwapEntry(entry);
  };

  const callStates = useMemo(() => {
    const map = new Map<string, EntryCallState>();
    for (const entry of draft.entries) {
      const found = callForLift(calls.data, me?.id, entry.name);
      if (found) map.set(entry.id, evaluateEntryCall(found, entry));
    }
    return map;
  }, [draft.entries, calls.data, me?.id]);

  const missingOpenCalls = useMemo(() => {
    const inWorkout = new Set([...callStates.values()].map((state) => state.call.id));
    return liveCallsOnMe(calls.data, me?.id).filter((call) => call.status === 'open' && !inWorkout.has(call.id));
  }, [calls.data, me?.id, callStates]);

  const toggle = (entry: DraftEntry) => {
    const next = !entry.done;
    workout.update(entry.id, withDone(next));
    if (!next) return;
    if (openId === entry.id) setOpenId(null);
    const callState = callStates.get(entry.id);
    if (callState && callState.call.status === 'open') {
      const evaluated = evaluateEntryCall(callState.call, { ...entry, done: true, ticks: undefined });
      if (evaluated.beaten) {
        feel.win();
        toast(`You beat ${callState.call.caller.displayName}’s call on ${entry.name}!`, null, '🔥');
        return;
      }
      feel.warn();
      toast(`Heads up: ${summary(entry)} doesn’t beat ${callState.call.caller.displayName}’s call (${callTargetLabel(callState.call)}).`, null, '⚠️');
      return;
    }
    feel.tick();
    const reaction = reactionTo(entry, draft.date);
    if (reaction) toast(reaction.line, null, reaction.emoji);
  };

  return (
    <Screen padTop={false} footer={<Button title={finishTitle(draft, workout.done)} onPress={workout.finish} />}>
      {/* The step-by-step layout puts its own title and menu up there. */}
      <Stack.Screen options={{ headerTitle: undefined, headerRight: undefined }} />
      <WorkoutHeader
        draft={draft}
        done={workout.done}
        onRename={workout.rename}
        onRedate={workout.redate}
        chips={draft.entries.length > 1 ? (
          <>
            <Chip title={reordering ? 'Done reordering' : 'Reorder'} active={reordering} onPress={() => {
              setOpenId(null);
              setReordering(!reordering);
              setLinking(false);
            }} />
            <Chip title={linking ? 'Done with supersets' : 'Supersets'} active={linking} onPress={() => {
              setOpenId(null);
              setLinking(!linking);
              setReordering(false);
            }} />
          </>
        ) : null}
      />
      {missingOpenCalls.map((call) => (
        <Pressable
          key={call.id}
          accessibilityRole="button"
          accessibilityLabel={`Add ${call.exercise} to answer ${call.caller.displayName}’s call`}
          onPress={() => { feel.tap(); setOpenId(workout.add(call.exercise)); }}
          style={styles.missingCallPill}
        >
          <Icon name="bag" size={14} color={colors.ink3} />
          <Text numberOfLines={1} style={styles.missingCallText}>
            Open call not in this workout: {call.caller.displayName} called {call.exercise} ({callTargetLabel(call)}) · + Add
          </Text>
        </Pressable>
      ))}
      <SupersetList items={draft.entries} keyOf={(entry) => entry.id} onLink={linking ? workout.link : undefined}>{(entry) => {
        const position = draft.entries.indexOf(entry);
        const open = openId === entry.id;
        const callState = callStates.get(entry.id);
        const enteredBeats = Boolean(callState && callState.call.status === 'open' && callState.bestEntered && callState.bestEntered.max > callState.targetMax);
        const cardStyle = entry.done
          ? (callState && callState.call.status === 'open' && !callState.beaten ? styles.calledCard : styles.done)
          : (callState ? (enteredBeats ? styles.done : styles.calledCard) : undefined);
        if (reordering) {
          return (
            <Card key={entry.id} style={entry.done ? styles.done : undefined}>
              <Row>
                <Text style={[styles.name, styles.flex]}>{entry.name}</Text>
                <MoveButtons name={entry.name} index={position} total={draft.entries.length} onMove={(delta) => workout.move(position, position + delta)} />
              </Row>
            </Card>
          );
        }
        return (
          <Card key={entry.id} style={cardStyle}>
            <Row>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${entry.name}, ${open ? 'close' : 'edit'}`}
                accessibilityState={{ expanded: open }}
                onPress={() => setOpenId(open ? null : entry.id)}
                style={styles.flex}
              >
                <Text style={styles.name}>{entry.name}</Text>
                <Muted>{summary(entry)}</Muted>
                {callState ? (
                  <Row style={styles.callInline}>
                    <Icon name="bag" size={13} color={enteredBeats ? colors.volt : colors.warn} />
                    <Text style={[styles.callInlineText, enteredBeats && styles.callTitleWon]}>
                      {enteredBeats
                        ? `${callState.call.caller.displayName}’s call beaten ✓`
                        : callState.call.status === 'watching'
                          ? `Watched miss (${callTargetLabel(callState.call)})`
                          : `${callState.call.caller.displayName} called: beat ${callTargetLabel(callState.call)}`}
                    </Text>
                  </Row>
                ) : null}
                {entry.note ? <Muted numberOfLines={1}>{entry.note}</Muted> : null}
              </Pressable>
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel={`${entry.name} done`}
                accessibilityState={{ checked: entry.done }}
                hitSlop={6}
                onPress={() => toggle(entry)}
                style={[styles.tick, entry.done && styles.tickOn]}
              >
                <Text style={[styles.tickText, entry.done && styles.tickTextOn]}>✓</Text>
              </Pressable>
            </Row>
            {open ? (
              <Editor
                entry={entry}
                date={draft.date}
                callState={callState}
                onChange={(changes) => workout.update(entry.id, changes)}
                onSwap={() => void requestSwap(entry)}
                onRemove={() => workout.remove(entry.id)}
              />
            ) : null}
          </Card>
        );
      }}</SupersetList>
      <Button title="Add exercise" variant="ghost" onPress={() => setPicking(true)} />
      <LiftPicker
        visible={picking || Boolean(swapEntry)}
        replacing={swapEntry?.name}
        onClose={() => { setPicking(false); setSwapEntry(null); }}
        exclude={draft.entries.map((entry) => entry.name)}
        onPick={(name) => {
          if (swapEntry) {
            workout.swap(swapEntry.id, name);
            setSwapEntry(null);
            toast(`Swapped to ${name}.`);
          } else {
            setPicking(false);
            setOpenId(workout.add(name));
          }
        }}
      />
      <Button title="Discard" variant="danger" onPress={() => void workout.discard()} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  title: { fontFamily: fonts.display, fontSize: 36, lineHeight: 42, color: colors.ink, textTransform: 'uppercase', padding: 0 },
  done: { backgroundColor: colors.doneBg, borderColor: colors.doneLine },
  calledCard: { backgroundColor: colors.warnBg, borderColor: colors.warnLine },
  callInline: { gap: space.xs, marginTop: 2 },
  callInlineText: { flex: 1, fontFamily: fonts.bodyStrong, fontSize: 13, color: colors.warn },
  callBox: { gap: space.xs, padding: space.md, borderRadius: radius.md, borderWidth: 1 },
  callBoxWarn: { borderColor: colors.warnLine, backgroundColor: colors.warnBg },
  callBoxWon: { borderColor: colors.doneLine, backgroundColor: colors.doneBg },
  callTitle: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1 },
  callTitleWarn: { color: colors.warn },
  callTitleWon: { color: colors.volt },
  callHint: { fontFamily: fonts.bodyStrong, fontSize: 14, color: colors.ink },
  missingCallPill: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line, backgroundColor: colors.surface },
  missingCallText: { flex: 1, fontFamily: fonts.body, fontSize: 12, color: colors.ink2 },
  name: { fontFamily: fonts.bodyStrong, fontSize: 17, color: colors.ink },
  tick: { width: 48, height: 48, borderRadius: radius.md, borderWidth: 2, borderColor: colors.line, alignItems: 'center', justifyContent: 'center' },
  tickOn: { backgroundColor: colors.volt, borderColor: colors.volt },
  tickText: { fontSize: 22, color: colors.ink3 },
  tickTextOn: { color: colors.voltInk },
  editor: { gap: space.md, marginTop: space.sm },
  bottom: { alignItems: 'flex-end' },
  wrap: { flexWrap: 'wrap' },
  setName: { width: 56, paddingBottom: space.md, fontFamily: fonts.bodyStrong, fontSize: 15, color: colors.ink2 },
});
