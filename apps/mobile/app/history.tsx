import { kmText, voice, type Run } from '@sandbag/shared';
import { router } from 'expo-router';
import { Fragment, useMemo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { MusclesWorked } from '@/components/BodyMap';
import { Icon } from '@/components/icons';
import { CountUp, FadeIn, feel } from '@/components/motion';
import { Button, Empty, Label, Muted, Screen, ShowMore, Title, useShowMore } from '@/components/ui';
import { useData } from '@/data/store';
import { formatDate, formatMonth, num, plural } from '@/domain/format';
import { activeLogged, volumeOf } from '@/domain/history';
import { activeRuns, runSummary, runTitle, timeline } from '@/domain/runs';
import { colors, fonts, radius, space } from '@/theme';

const BIG = 72;
/** How wide a display-font digit is, against its size. */
const DIGIT_WIDTH = 0.56;
const SIDES = 32;

/** One session: the date big enough to find, then what it was and what it moved. */
function SessionRow({ date, title, detail, delay, onPress, right }: { date: string; title: string; detail: string; delay: number; onPress: () => void; right?: ReactNode }) {
  const [day, month] = formatDate(date).split(' ');
  return (
    <FadeIn delay={delay}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${formatDate(date)}, ${detail}`}
        onPress={() => {
          feel.tap();
          onPress();
        }}
        style={({ pressed }) => [styles.session, pressed && styles.pressed]}
      >
        <View style={styles.date}>
          <Text style={styles.day}>{day}</Text>
          <Text style={styles.monthShort}>{month?.toUpperCase()}</Text>
        </View>
        <View style={styles.flex}>
          <Text numberOfLines={1} style={styles.title}>{title.toUpperCase()}</Text>
          <Text numberOfLines={1} style={styles.detail}>{detail}</Text>
        </View>
        {right}
      </Pressable>
    </FadeIn>
  );
}

/** Distance thresholds (km) for the 5 ascending stride bars, paired with BodyMap's volt heat ramp. */
const RUN_STEPS = [0.5, 2, 3.5, 5, 8] as const;
const RUN_BAR_HEIGHTS = [8, 11, 14, 17, 20] as const;
const RUN_SHADES = ['#7d9232', '#98b636', '#b9e628', '#c8f232', '#d4ff3a'] as const;

/** Right-side mark for runs and walks: distance readout + ascending skewed stride bars that heat up with distance. */
function RunMark({ run }: { run: Pick<Run, 'activity' | 'distanceKm'> }) {
  const lit = Math.max(1, RUN_STEPS.filter((km) => run.distanceKm >= km).length);
  const tint = RUN_SHADES[lit - 1]!;
  return (
    <View style={[styles.runMark, lit === RUN_STEPS.length && styles.runMarkMax]}>
      <View style={styles.runTop}>
        <Icon name={run.activity === 'run' ? 'run' : 'walk'} size={18} color={tint} />
        <Text style={[styles.runNum, { color: tint }]}>{num(run.distanceKm)}</Text>
        <Text style={styles.runUnit}>KM</Text>
      </View>
      <View style={styles.runBars}>
        {RUN_BAR_HEIGHTS.map((height, index) => (
          <View
            key={index}
            style={[
              styles.runBar,
              { height },
              index < lit ? { backgroundColor: RUN_SHADES[index] } : styles.runBarOff,
            ]}
          />
        ))}
      </View>
    </View>
  );
}

/** A month's name, with the way into looking back on it. */
function MonthHeading({ month, iso }: { month: string; iso: string }) {
  return (
    <View style={styles.monthRow}>
      <Label>{month}</Label>
      <Pressable accessibilityRole="button" accessibilityLabel={`${month} wrapped`} hitSlop={8} onPress={() => { feel.tap(); router.push(`/card?month=${iso}`); }}>
        <Text style={styles.wrapped}>WRAPPED ›</Text>
      </Pressable>
    </View>
  );
}

export default function History() {
  const logged = useData((state) => state.logged);
  const allRuns = useData((state) => state.runs);
  const workouts = useMemo(() => activeLogged(logged), [logged]);
  const runs = useMemo(() => activeRuns(allRuns), [allRuns]);
  const items = useMemo(() => timeline(workouts, runs), [workouts, runs]);
  const total = useMemo(() => workouts.reduce((sum, workout) => sum + volumeOf(workout), 0), [workouts]);
  const distance = useMemo(() => runs.reduce((sum, run) => sum + run.distanceKm, 0), [runs]);
  const { shown, left, more, page } = useShowMore(items.length);
  const { width } = useWindowDimensions();
  // The total shrinks to fit the screen, however many digits it grows to.
  const size = Math.min(BIG, Math.floor((width - SIDES) / (total.toLocaleString('en-US').length * DIGIT_WIDTH)));

  return (
    <Screen padTop={false}>
      <Title>History</Title>
      {items.length ? (
        <View style={styles.hero}>
          {total > 0 ? (
            <>
              <CountUp value={total} style={[styles.total, { fontSize: size, lineHeight: Math.round(size * 1.08) }]} />
              <Text style={styles.unit}>KG MOVED, ALL OF IT</Text>
              <Text style={styles.line}>{voice.lifted(total)}</Text>
            </>
          ) : null}
          <Muted>{plural(workouts.length, 'session')}{runs.length ? ` and ${kmText(distance)} on foot` : ''} on the record.</Muted>
        </View>
      ) : (
        <>
          <Empty title="Nothing yet" body="An empty history. Very mysterious. Very convenient." />
          <Button title="Go lift something" onPress={() => router.navigate('/')} />
        </>
      )}
      {items.slice(0, shown).map((item, index, list) => {
        const { date } = item;
        const previous = list[index - 1];
        // Newest first, so a heading goes wherever the month changes.
        const month = formatMonth(date);
        const newMonth = !previous || formatMonth(previous.date) !== month;
        const delay = Math.min(index, 8) * 40;
        if (item.kind === 'run') {
          return (
            <Fragment key={`run-${item.run.id}`}>
              {newMonth ? <MonthHeading month={month} iso={date.slice(0, 7)} /> : null}
              <SessionRow
                date={date}
                title={runTitle(item.run)}
                detail={runSummary(item.run)}
                delay={delay}
                onPress={() => router.push(`/run/${item.run.id}`)}
                right={<RunMark run={item.run} />}
              />
            </Fragment>
          );
        }
        const { workout } = item;
        const moved = volumeOf(workout);
        return (
          <Fragment key={workout.id}>
            {newMonth ? <MonthHeading month={month} iso={date.slice(0, 7)} /> : null}
            <SessionRow
              date={date}
              title={workout.title}
              detail={`${plural(workout.entries.length, 'lift')}${moved ? ` · ${moved.toLocaleString('en-US')} kg` : ''}`}
              delay={delay}
              onPress={() => router.push(`/workout/logged/${workout.id}`)}
              right={<MusclesWorked entries={workout.entries} size={44} />}
            />
          </Fragment>
        );
      })}
      <ShowMore left={left} page={page} onPress={more} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, gap: 2 },
  hero: { gap: 2, marginBottom: space.sm },
  total: { fontFamily: fonts.display, color: colors.volt },
  unit: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 2, color: colors.ink3 },
  line: { fontFamily: fonts.bodyStrong, fontSize: 17, lineHeight: 23, color: colors.ink, marginTop: space.sm },
  monthRow: { marginTop: space.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  wrapped: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1, color: colors.volt },
  session: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 72, padding: space.sm, borderRadius: radius.lg, backgroundColor: colors.surface },
  pressed: { opacity: 0.75 },
  date: { width: 52, height: 56, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md, backgroundColor: colors.surface2 },
  day: { fontFamily: fonts.display, fontSize: 28, lineHeight: 28, color: colors.volt },
  monthShort: { fontFamily: fonts.label, fontSize: 11, letterSpacing: 1, color: colors.ink3 },
  title: { fontFamily: fonts.display, fontSize: 20, lineHeight: 26, color: colors.ink },
  detail: { fontFamily: fonts.body, fontSize: 15, lineHeight: 19, color: colors.ink3 },
  runMark: { width: 100, height: 64, paddingHorizontal: space.sm, paddingVertical: 6, borderRadius: radius.md, backgroundColor: colors.surface2, justifyContent: 'space-between', borderWidth: 1, borderColor: 'transparent' },
  runMarkMax: { borderColor: colors.doneLine, backgroundColor: colors.doneBg },
  runTop: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center', gap: 4 },
  runNum: { fontFamily: fonts.display, fontSize: 22, lineHeight: 24 },
  runUnit: { fontFamily: fonts.label, fontSize: 10, letterSpacing: 1, color: colors.ink3 },
  runBars: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', gap: 4, height: 22 },
  runBar: { width: 12, borderRadius: 2, transform: [{ skewX: '-18deg' }] },
  runBarOff: { backgroundColor: colors.line, opacity: 0.55 },
});
