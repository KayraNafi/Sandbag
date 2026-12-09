import { HONEST_MARGIN, voice, type CallStatus, type CallView } from '@sandbag/shared';
import { useQuery } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { api } from '@/api/client';
import { useSession } from '@/auth/session';
import { DragList } from '@/components/DragList';
import { Icon } from '@/components/icons';
import { feel } from '@/components/motion';
import { Sheet } from '@/components/Sheet';
import { Ago, Button, Card, Chip, Label, ListGroup, ListRow, Muted, Row, Screen, Title } from '@/components/ui';
import { WeekStrip } from '@/components/WeekStrip';
import { reorderSaved, startBlank } from '@/data/actions';
import { useData } from '@/data/store';
import { begin, beginSaved } from '@/nav';
import { syncNow } from '@/data/sync';
import { refreshClock } from '@/domain/clock';
import { agoText, daysLeft, isolate, num, plural, signedPoints } from '@/domain/format';
import { activeLogged, activeSaved, nextWorkout } from '@/domain/history';
import { activeRuns, runTitle, timeline } from '@/domain/runs';
import { useWeek } from '@/domain/week';
import { colors, fonts, space } from '@/theme';

const QUIET_DAYS = 5;
const MY_CALLS_SHOWN = 5;
const RECENT_VERDICT_MS = 7 * 86_400_000;
const VERDICT: Record<CallStatus, string> = {
  open: 'Waiting on their next session of it',
  watching: 'Just missed, at their limit. Watching them.',
  cleared: 'They beat it. Call answered.',
  failed: 'Sandbag confirmed. You were right.',
  honest: 'An honest miss. Nobody scores.',
  caught: 'Caught sandbagging. Double points.',
};
const ON_ME_VERDICT: Record<Exclude<CallStatus, 'open' | 'watching'>, string> = {
  cleared: 'You beat it. Call cleared.',
  failed: 'Didn’t beat it. Sandbag confirmed.',
  honest: 'Honest miss stood up. No sandbag.',
  caught: 'Caught sandbagging. Double penalty.',
};

/** The number to beat, when you're allowed to see it: "60 kg × 8". */
function targetText(call: CallView): string | null {
  if (call.targetWeight === null) return null;
  return call.targetReps ? `${num(call.targetWeight)} kg × ${call.targetReps}` : `${num(call.targetWeight)} kg`;
}

/** Where a call stands, from your side: time left while it's live, points once it's settled. */
function standing(call: CallView): string {
  if (call.deadlineAt) return `${VERDICT[call.status]} · ${daysLeft(call.deadlineAt)}`;
  return call.points ? `${VERDICT[call.status]} · ${signedPoints(call.points)}` : VERDICT[call.status];
}

/** Where this week stands against the goal, in one line. */
function goalLine(days: number, goal: number, streak: number): string {
  const left = goal - days;
  if (left <= 0) return streak > 1 ? `Goal hit. ${streak} weeks running.` : 'Goal hit. That’s a week on the board.';
  return streak ? `${plural(left, 'more day')} keeps your ${streak}-week streak.` : `${plural(left, 'more day')} to hit your goal of ${goal}.`;
}


/** One-line summary for the Calls row: open calls you made, plus recent verdicts on you. */
function callsSummary(byMe: CallView[], settledOnMe: CallView[]): string {
  const open = byMe.filter((call) => call.deadlineAt).length;
  const parts: string[] = [];
  if (open) parts.push(`${open} open`);
  else if (byMe.length) parts.push(plural(byMe.length, 'call'));
  if (settledOnMe.length) parts.push(`${plural(settledOnMe.length, 'verdict')} on you`);
  return parts.join(' · ');
}

export default function Train() {
  useFocusEffect(useCallback(() => {
    refreshClock();
  }, []));
  const logged = useData((state) => state.logged);
  const saved = useData((state) => state.saved);
  const allRuns = useData((state) => state.runs);
  const draft = useData((state) => state.draft);
  const me = useSession((state) => state.me);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const [manageOpen, setManageOpen] = useState(false);
  const [callsOpen, setCallsOpen] = useState(false);
  const workouts = useMemo(() => activeLogged(logged), [logged]);
  const runs = useMemo(() => activeRuns(allRuns), [allRuns]);
  const recent = useMemo(() => timeline(workouts, runs), [workouts, runs]);
  const rotation = useMemo(() => activeSaved(saved), [saved]);
  const upNext = nextWorkout(rotation, workouts);
  const selected = useMemo(
    () => (pickedId ? rotation.find((workout) => workout.id === pickedId) : undefined) ?? upNext,
    [pickedId, rotation, upNext],
  );
  const calls = useQuery({ queryKey: ['calls'], queryFn: api.calls });
  const notifications = useQuery({ queryKey: ['notifications'], queryFn: api.notifications });
  const unread = notifications.data?.filter((item) => !item.read).length ?? 0;
  const onMe = calls.data?.filter((call) => call.deadlineAt && call.target.id === me?.id) ?? [];
  const settledOnMe = calls.data?.filter((call) =>
    !call.deadlineAt
    && call.target.id === me?.id
    && call.resolvedAt
    && Date.now() - Date.parse(call.resolvedAt) <= RECENT_VERDICT_MS,
  ).slice(0, 3) ?? [];
  const byMe = calls.data?.filter((call) => call.caller.id === me?.id).slice(0, MY_CALLS_SHOWN) ?? [];
  const week = useWeek(workouts);
  const last = workouts[0];
  const quietDays = last ? Math.round((Date.parse(week.today) - Date.parse(last.date)) / 86_400_000) : 0;
  const latestItem = recent[0];
  const hasCallsHistory = byMe.length > 0 || settledOnMe.length > 0;
  const hasUtilityRows = Boolean(latestItem || hasCallsHistory || rotation.length);

  return (
    <Screen onRefresh={() => Promise.all([syncNow(), calls.refetch(), notifications.refetch()])}>
      <Row style={styles.top}>
        <Title style={styles.brand}>Sandbag</Title>
        <Pressable accessibilityRole="button" accessibilityLabel={`Notifications, ${unread} unread`} hitSlop={8} onPress={() => router.push('/notifications')} style={styles.bell}>
          <Icon name="bell" size={24} />
          {unread ? <View style={styles.badge}><Text style={styles.badgeText}>{unread > 9 ? '9+' : unread}</Text></View> : null}
        </Pressable>
      </Row>

      {draft ? (
        <Card style={styles.hero}>
          <Label style={styles.heroLabel}>In progress</Label>
          <Text style={styles.heroTitle}>{draft.title.toUpperCase()}</Text>
          <Text style={styles.heroBody}>{draft.entries.filter((entry) => entry.done).length} of {draft.entries.length} done</Text>
          <Button title="Back to it" variant="ghost" style={styles.heroButton} onPress={() => router.push('/workout/active')} />
        </Card>
      ) : selected ? (
        <Card style={styles.hero}>
          <Row style={styles.heroHead}>
            <Label style={styles.heroLabel}>{selected.id === upNext?.id ? 'Up next' : 'Saved workout'}</Label>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Open ${selected.name} details`}
              hitSlop={10}
              onPress={() => {
                feel.tap();
                router.push(`/workout/saved/${selected.id}`);
              }}
              style={({ pressed }) => [styles.heroDetails, pressed && styles.pressed]}
            >
              <Text style={styles.heroDetailsText}>DETAILS</Text>
              <Icon name="chevron" size={14} color={colors.voltInk} />
            </Pressable>
          </Row>
          <Text style={styles.heroTitle}>{selected.name.toUpperCase()}</Text>
          <Text style={styles.heroBody}>
            {plural(selected.exercises.length, 'exercise')}
            {selected.savedFrom ? ` · from ${selected.savedFrom}` : '. Your numbers are loaded.'}
          </Text>
          <Button title="Start" variant="ghost" style={styles.heroButton} onPress={() => void beginSaved(selected)} />
        </Card>
      ) : (
        <Card style={styles.hero}>
          <Label style={styles.heroLabel}>First rep</Label>
          <Text style={styles.heroTitle}>SAVE A WORKOUT</Text>
          <Text style={styles.heroBody}>Put in your Upper and Lower once and never type them again.</Text>
          <Button title="Create workout" variant="ghost" style={styles.heroButton} onPress={() => router.push('/workout/edit/new')} />
        </Card>
      )}

      {rotation.length > 0 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.switcher}>
          {rotation.map((workout) => (
            <Chip
              key={workout.id}
              title={workout.name}
              active={!draft && selected?.id === workout.id}
              onPress={() => {
                feel.tap();
                if (draft) void beginSaved(workout);
                else setPickedId(workout.id);
              }}
            />
          ))}
          <Chip
            title="+ New"
            onPress={() => {
              feel.tap();
              router.push('/workout/edit/new');
            }}
          />
        </ScrollView>
      ) : null}

      <Row>
        <View style={styles.flex}><Button title="Log a run" variant="ghost" onPress={() => router.push('/run/new')} /></View>
        <View style={styles.flex}><Button title="Start empty" variant="ghost" onPress={() => void begin(startBlank)} /></View>
      </Row>

      {onMe.map((call) => (
        <Card key={call.id} style={styles.call}>
          <Label style={styles.callLabel}>{call.status === 'watching' ? 'Honest miss, for now' : `${call.caller.displayName} called sandbag`}</Label>
          <Text style={styles.callTitle}>{`${call.exercise}: ${call.status === 'watching' ? '' : 'beat '}${targetText(call)}`.toUpperCase()}</Text>
          <Muted>
            {call.status === 'watching'
              ? `You were just short, at your limit. Lift ${HONEST_MARGIN * 100}% past it before the watch ends and it was a sandbag. ${daysLeft(call.deadlineAt!)}.`
              : `“${isolate(call.line)}” Your next session of this lift settles it. ${daysLeft(call.deadlineAt!)}.`}
          </Muted>
        </Card>
      ))}

      <View style={styles.week}>
        <WeekStrip dates={week.dates} today={week.today} />
        <Text style={styles.goal}>{goalLine(week.days, week.goal, week.streak.current)}</Text>
        {quietDays >= QUIET_DAYS ? <Muted>{voice.quiet(quietDays)}</Muted> : null}
      </View>

      {hasUtilityRows ? (
        <ListGroup>
          {latestItem ? (
            <ListRow
              icon="clock"
              title="History"
              body={
                latestItem.kind === 'workout'
                  ? `Last: ${latestItem.workout.title} · ${agoText(latestItem.workout.date, week.today)}`
                  : `Last: ${runTitle(latestItem.run)} · ${agoText(latestItem.run.date, week.today)}`
              }
              onPress={() => router.push('/history')}
            />
          ) : null}
          {hasCallsHistory ? (
            <ListRow
              icon="bag"
              title="Calls"
              body={callsSummary(byMe, settledOnMe)}
              onPress={() => {
                feel.tap();
                setCallsOpen(true);
              }}
            />
          ) : null}
          {rotation.length ? (
            <ListRow
              icon="grip"
              title="Your workouts"
              body={`${plural(rotation.length, 'saved workout')} · edit or reorder`}
              onPress={() => {
                feel.tap();
                setManageOpen(true);
              }}
            />
          ) : null}
        </ListGroup>
      ) : null}

      <Sheet
        visible={manageOpen}
        onClose={() => setManageOpen(false)}
        title="Your workouts"
        footer={(
          <Button
            title="New workout"
            onPress={() => {
              setManageOpen(false);
              router.push('/workout/edit/new');
            }}
          />
        )}
      >
        <Muted>They run in this order and loop. Drag the handles to reorder, or tap one to edit.</Muted>
        <DragList
          items={rotation}
          keyOf={(workout) => workout.id}
          label={(workout) => workout.name}
          onMove={(from, to) => reorderSaved(rotation, from, to)}
          renderItem={(workout) => (
            <Card>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Open ${workout.name}`}
                onPress={() => {
                  setManageOpen(false);
                  router.push(`/workout/saved/${workout.id}`);
                }}
                style={({ pressed }) => [pressed && styles.pressed]}
              >
                <Text style={styles.name}>{workout.name}</Text>
                <Muted>{plural(workout.exercises.length, 'exercise')}{workout.savedFrom ? ` · from ${workout.savedFrom}` : ''}</Muted>
              </Pressable>
            </Card>
          )}
        />
      </Sheet>

      <Sheet visible={callsOpen} onClose={() => setCallsOpen(false)} title="Calls">
        {settledOnMe.length ? (
          <Card>
            <Label>Recent verdicts on you</Label>
            {settledOnMe.map((call, index) => (
              <View key={call.id} style={[styles.myCall, index > 0 && styles.myCallDivider]}>
                <Text style={styles.name}>{call.caller.displayName}’s call · {call.exercise}{targetText(call) ? ` (${targetText(call)})` : ''}</Text>
                <Text style={[styles.verdict, call.points > 0 && styles.verdictWon, call.points < 0 && styles.verdictLost]}>
                  {ON_ME_VERDICT[call.status as Exclude<CallStatus, 'open' | 'watching'>]}{call.points ? ` · ${signedPoints(call.points)}` : ''}
                </Text>
                <Muted><Ago iso={call.resolvedAt!} long /></Muted>
              </View>
            ))}
          </Card>
        ) : null}
        {byMe.length ? (
          <Card>
            <Label>Your calls</Label>
            {byMe.map((call, index) => (
              <View key={call.id} style={[styles.myCall, index > 0 && styles.myCallDivider]}>
                <Text style={styles.name}>{call.target.displayName} · {call.exercise}{targetText(call) ? ` ${targetText(call)}` : ''}</Text>
                <Text style={[styles.verdict, call.points > 0 && styles.verdictWon, call.points < 0 && styles.verdictLost]}>{standing(call)}</Text>
                <Muted>“{isolate(call.line)}” · <Ago iso={call.createdAt} long /></Muted>
              </View>
            ))}
          </Card>
        ) : null}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  top: { justifyContent: 'space-between' },
  brand: { color: colors.volt, fontSize: 36, lineHeight: 40 },
  bell: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 4, right: 2, minWidth: 18, height: 18, paddingHorizontal: 4, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.volt },
  badgeText: { fontFamily: fonts.bodyStrong, fontSize: 11, color: colors.voltInk },
  week: { gap: space.sm, marginTop: space.xs },
  goal: { fontFamily: fonts.bodyStrong, fontSize: 15, color: colors.ink },
  hero: { backgroundColor: colors.volt, borderColor: colors.volt },
  heroHead: { justifyContent: 'space-between' },
  heroLabel: { color: colors.voltInk },
  heroDetails: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingVertical: 2 },
  heroDetailsText: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1, color: colors.voltInk },
  heroTitle: { fontFamily: fonts.display, fontSize: 40, lineHeight: 42, color: colors.voltInk },
  heroBody: { fontFamily: fonts.bodyStrong, fontSize: 15, color: colors.voltInk },
  heroButton: { backgroundColor: colors.voltInk, borderColor: colors.voltInk, marginTop: space.xs },
  switcher: { gap: space.sm, paddingVertical: 2 },
  call: { backgroundColor: colors.warnBg, borderColor: colors.warnLine },
  callLabel: { color: colors.warn },
  callTitle: { fontFamily: fonts.display, fontSize: 24, color: colors.ink },
  myCall: { gap: 2, paddingVertical: space.xs },
  myCallDivider: { borderTopWidth: 1, borderTopColor: colors.line, marginTop: space.xs, paddingTop: space.sm },
  verdict: { fontFamily: fonts.bodyStrong, fontSize: 14, color: colors.warn },
  verdictWon: { color: colors.volt },
  verdictLost: { color: colors.ink3 },
  name: { fontFamily: fonts.bodyStrong, fontSize: 17, color: colors.ink },
  pressed: { opacity: 0.75 },
});
