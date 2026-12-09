import type { Muscle } from '@sandbag/shared';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/api/client';
import { useSession } from '@/auth/session';
import { AvatarArt } from '@/components/Avatar';
import { BodyMap } from '@/components/BodyMap';
import { GoalBars } from '@/components/GoalBars';
import { Logo } from '@/components/Logo';
import { Burst, FadeIn, feel, Pop, prefersLessMotion, Stamp } from '@/components/motion';
import { Button, Chip } from '@/components/ui';
import { plural } from '@/domain/format';
import { colors, fonts, space } from '@/theme';

/** The same three ticks as a real workout: one per lift. */
const TRY_LIFTS = [{ name: 'Squat', numbers: '60 KG × 8' }, { name: 'Bench', numbers: '50 KG × 8' }, { name: 'Row', numbers: '45 KG × 10' }];

/** Have a go before the real thing. Reading about logging is worse than logging. */
function LogPicture() {
  const [done, setDone] = useState(0);
  const finished = done >= TRY_LIFTS.length;
  const lift = TRY_LIFTS[Math.min(done, TRY_LIFTS.length - 1)]!;
  return (
    <View style={styles.picture}>
      <View style={styles.pips}>
        {TRY_LIFTS.map((_, set) => (
          <Pop key={`${set}-${set < done}`} style={[styles.pip, set < done && styles.pipDone, set === done && styles.pipOn]}>
            <Text style={[styles.pipText, set < done && styles.pipTextDone]}>{set + 1}</Text>
          </Pop>
        ))}
      </View>
      <Text style={styles.tryNumbers}>{lift.numbers}</Text>
      <Button
        title={finished ? 'Logged' : `${lift.name} done`}
        variant="ghost"
        disabled={finished}
        onPress={() => {
          if (done + 1 >= TRY_LIFTS.length) feel.win();
          else feel.tick();
          setDone(done + 1);
        }}
      />
      <Burst fire={done} big={finished} />
      <Text style={styles.tryIt}>{finished ? 'THAT’S IT. THAT’S LOGGING.' : 'GO ON, TRY IT'}</Text>
    </View>
  );
}

function CallPicture() {
  const [called, setCalled] = useState(false);
  return (
    <View style={styles.picture}>
      <View style={styles.faces}>
        <AvatarArt id="bull" size={84} />
        <AvatarArt id="frog" size={84} />
      </View>
      {called
        ? <Stamp style={styles.stamp}><Text style={styles.stampText}>SANDBAG</Text></Stamp>
        : <Button title="Call it" variant="ghost" style={styles.callIt} onPress={() => { feel.warn(); setCalled(true); }} />}
    </View>
  );
}

/** A real split, so the picture looks like the weeks people actually train. */
const SPLIT: { name: string; levels: Partial<Record<Muscle, number>> }[] = [
  { name: 'Upper', levels: { chest: 1, back: 1, shoulders: 0.7, biceps: 0.5, triceps: 0.5 } },
  { name: 'Lower', levels: { quads: 1, glutes: 1, hamstrings: 0.8, calves: 0.5 } },
];
const SPLIT_MS = 2200;

/** Upper, then Lower, then round again, until someone picks one. */
function SplitPicture() {
  const [day, setDay] = useState(0);
  const [picked, setPicked] = useState(false);
  useEffect(() => {
    if (picked || prefersLessMotion()) return undefined;
    const timer = setInterval(() => setDay((current) => (current + 1) % SPLIT.length), SPLIT_MS);
    return () => clearInterval(timer);
  }, [picked]);
  return (
    <View style={styles.picture}>
      <View style={styles.days}>
        {SPLIT.map((item, index) => (
          <Chip key={item.name} title={item.name} active={index === day} onPress={() => {
            feel.tap();
            setPicked(true);
            setDay(index);
          }} />
        ))}
      </View>
      {/* A new key lights the body up again, so each day arrives like a session. */}
      <BodyMap key={day} size={110} levels={SPLIT[day]!.levels} />
    </View>
  );
}

function GoalPicture({ goal, onPick }: { goal: number; onPick: (days: number) => void }) {
  return (
    <View style={styles.picture}>
      <Text style={styles.goalBig}>{plural(goal, 'day').toUpperCase()}</Text>
      <Text style={styles.goalSub}>A WEEK</Text>
      <GoalBars goal={goal} onPick={onPick} />
    </View>
  );
}

/** Four cards straight after sign-up, then lifting. The detail waits until the first time it matters. */
export default function Welcome() {
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null);
  const me = useSession((state) => state.me);
  const [page, setPage] = useState(0);
  const [goal, setGoal] = useState(me?.weeklyTarget ?? 3);
  const [saving, setSaving] = useState(false);
  const pageWidth = Math.min(width, 640);
  const cards = [
    { title: 'Log it', body: 'Pick a workout. Your numbers are already there. Change what you beat and tick each lift off.', picture: <LogPicture /> },
    { title: 'Call it', body: 'See a lift that looks too easy? Call sandbag. If their next session of it doesn’t beat the number, they wear the badge.', picture: <CallPicture /> },
    { title: 'Win it', body: 'Beat your own numbers and show up. Rankings measure you against yourself, so heavier friends get no head start.', picture: <SplitPicture /> },
    { title: 'Your deal', body: 'How many days a week do you train? Pick your real split — your crew sees it in the rankings, and you can change it later.', picture: <GoalPicture goal={goal} onPick={setGoal} /> },
  ];
  const last = page === cards.length - 1;

  const finish = async () => {
    if (saving) return;
    setSaving(true);
    try {
      if (goal !== (me?.weeklyTarget ?? 3)) {
        useSession.getState().setMe(await api.updateMe({ weeklyTarget: goal }));
      }
    } catch {
      // Offline or transient error: don't trap someone on onboarding, they can change it in Settings.
    } finally {
      setSaving(false);
    }
    feel.win();
    useSession.getState().welcomed();
    router.replace('/');
  };

  return (
    <View style={[styles.host, { paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.md }]}>
      <View style={styles.top}>
        <Logo size={48} />
        <Pressable accessibilityRole="button" onPress={() => void finish()} hitSlop={8} style={styles.skip}><Text style={styles.skipText}>Skip</Text></Pressable>
      </View>
      <ScrollView
        ref={scroller}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={(event: NativeSyntheticEvent<NativeScrollEvent>) => setPage(Math.round(event.nativeEvent.contentOffset.x / pageWidth))}
        style={styles.pages}
      >
        {cards.map((card) => (
          <View key={card.title} style={[styles.page, { width: pageWidth }]}>
            <FadeIn style={styles.art}>{card.picture}</FadeIn>
            <Text accessibilityRole="header" style={styles.title}>{card.title.toUpperCase()}</Text>
            <Text style={styles.body}>{card.body}</Text>
          </View>
        ))}
      </ScrollView>
      <View style={styles.bottom}>
        <View style={styles.dots}>
          {cards.map((card, index) => <View key={card.title} style={[styles.dot, index <= page && styles.dotOn]} />)}
        </View>
        <Button title={last ? 'Let’s lift' : 'Next'} busy={saving} onPress={() => {
          if (last) void finish();
          else {
            feel.tap();
            scroller.current?.scrollTo({ x: (page + 1) * pageWidth, animated: true });
            setPage(page + 1);
          }
        }} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1, backgroundColor: colors.bg, alignItems: 'center' },
  top: { width: '100%', maxWidth: 640, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg },
  skip: { minHeight: 44, minWidth: 44, alignItems: 'flex-end', justifyContent: 'center' },
  skipText: { fontFamily: fonts.bodyStrong, fontSize: 17, color: colors.ink2 },
  pages: { flex: 1, width: '100%', maxWidth: 640 },
  page: { flex: 1, paddingHorizontal: space.lg, justifyContent: 'center', gap: space.md },
  art: { minHeight: 260, justifyContent: 'center' },
  title: { fontFamily: fonts.display, fontSize: 56, lineHeight: 68, color: colors.volt },
  body: { fontFamily: fonts.body, fontSize: 17, lineHeight: 26, color: colors.ink },
  bottom: { width: '100%', maxWidth: 640, paddingHorizontal: space.lg, gap: space.md },
  dots: { flexDirection: 'row', gap: 3 },
  dot: { flex: 1, height: 8, backgroundColor: colors.surface2, transform: [{ skewX: '-18deg' }] },
  dotOn: { backgroundColor: colors.volt },
  picture: { gap: space.sm },
  tryIt: { marginTop: space.xs, textAlign: 'center', fontFamily: fonts.label, fontSize: 13, letterSpacing: 1, color: colors.volt },
  callIt: { alignSelf: 'center', marginTop: space.md, minWidth: 180 },
  pips: { flexDirection: 'row', justifyContent: 'center', gap: space.sm },
  pip: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface2, borderWidth: 2, borderColor: colors.surface2 },
  pipDone: { backgroundColor: colors.volt, borderColor: colors.volt },
  pipOn: { borderColor: colors.volt },
  pipText: { fontFamily: fonts.display, fontSize: 17, color: colors.ink2 },
  pipTextDone: { color: colors.voltInk },
  tryNumbers: { fontFamily: fonts.display, fontSize: 56, lineHeight: 62, color: colors.ink, textAlign: 'center' },
  days: { flexDirection: 'row', justifyContent: 'center', gap: space.sm },
  faces: { flexDirection: 'row', justifyContent: 'center', gap: space.xl },
  stamp: { alignSelf: 'center', marginTop: space.md, paddingHorizontal: space.lg, paddingVertical: space.sm, borderWidth: 4, borderColor: colors.warn, borderRadius: 8 },
  stampText: { fontFamily: fonts.display, fontSize: 40, lineHeight: 48, color: colors.warn },
  goalBig: { fontFamily: fonts.display, fontSize: 56, lineHeight: 62, color: colors.volt, textAlign: 'center' },
  goalSub: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1, color: colors.ink2, textAlign: 'center', marginBottom: space.sm },
});
