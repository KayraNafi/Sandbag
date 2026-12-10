import { addDays, goalsOf, mondayOf, POST_CARD_LOOKS, type RankingPeriod } from '@sandbag/shared';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '@/api/client';
import { useSession } from '@/auth/session';
import { CardMaker } from '@/components/CardMaker';
import { CARD_LOOKS, type CardLook } from '@/components/ShareCard';
import { Chip, Loading, Row, useKeyboardHeight } from '@/components/ui';
import { useData } from '@/data/store';
import { workoutCallVerdicts } from '@/domain/calls';
import { postCardData, rankingsCard, runCard, streakOn, weekCard, workoutCard, wrappedCard, type CardData } from '@/domain/card';
import { today } from '@/domain/format';
import { activeLogged, buildHistory } from '@/domain/history';
import { activeRuns } from '@/domain/runs';
import { colors, space } from '@/theme';

const isCardLook = (value: string | undefined): value is CardLook =>
  Boolean(value && (CARD_LOOKS as readonly string[]).includes(value));

function previousMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number) as [number, number];
  const d = new Date(y, m - 2, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

const isRankPeriod = (value: string | undefined): value is RankingPeriod => value === 'week' || value === 'month' || value === 'all';

/** What a card is made of: the session, run, week, month, rankings, or crew post asked for. */
function useCard(): { data: CardData; seed: string; shareRoute?: (look: CardLook) => string; loading?: boolean } | null {
  const { loggedId, runId, week, month, rankings, postId } = useLocalSearchParams<{ loggedId?: string; runId?: string; week?: string; month?: string; rankings?: string; postId?: string }>();
  const logged = useData((state) => state.logged);
  const runs = useData((state) => state.runs);
  const me = useSession((state) => state.me);
  const calls = useQuery({ queryKey: ['calls'], queryFn: api.calls });
  const post = useQuery({ queryKey: ['post', postId], queryFn: () => api.post(postId!), enabled: Boolean(postId) });
  const rankPeriod = isRankPeriod(rankings) ? rankings : undefined;
  const board = useQuery({ queryKey: ['rankings', rankPeriod], queryFn: () => api.rankings(rankPeriod!), enabled: Boolean(rankPeriod) });

  return useMemo(() => {
    const author = me ? { displayName: me.displayName, avatar: me.avatar } : null;
    if (rankPeriod) {
      if (board.isPending) return { data: null as unknown as CardData, seed: `rank-${rankPeriod}`, loading: true };
      if (!board.data?.length) return null;
      return { data: rankingsCard(rankPeriod, board.data, me), seed: `rank-${rankPeriod}` };
    }
    if (postId) {
      if (post.isPending) return { data: null as unknown as CardData, seed: postId, loading: true };
      if (!post.data) return null;
      return { data: postCardData(post.data, post.data.author.id !== me?.id), seed: post.data.id };
    }
    if (week && /^\d{4}-\d{2}-\d{2}$/.test(week)) {
      return {
        data: weekCard(mondayOf(week), activeLogged(logged), activeRuns(runs), { goals: me ? goalsOf(me) : 3, author }),
        seed: week,
      };
    }
    if (month && /^\d{4}-\d{2}$/.test(month)) return { data: wrappedCard(month, activeLogged(logged), activeRuns(runs), author), seed: month };
    const workout = loggedId ? logged[loggedId] : undefined;
    if (workout && !workout.deleted) {
      const all = activeLogged(logged);
      const callOutcomes = workoutCallVerdicts(workout, calls.data, me?.id);
      return {
        data: workoutCard(workout, { index: buildHistory(all), streak: streakOn(all, me ? goalsOf(me) : 3, workout.date), author, callOutcomes }),
        seed: workout.id,
        shareRoute: (chosen) => {
          const postLook = (POST_CARD_LOOKS as readonly string[]).includes(chosen) ? `&look=${chosen}` : '';
          return `/share?loggedId=${workout.id}${postLook}`;
        },
      };
    }
    const run = runId ? runs[runId] : undefined;
    if (run && !run.deleted) {
      return {
        data: runCard(run, activeRuns(runs), author),
        seed: run.id,
        shareRoute: (chosen) => {
          const postLook = (POST_CARD_LOOKS as readonly string[]).includes(chosen) ? `&look=${chosen}` : '';
          return `/share?runId=${run.id}${postLook}`;
        },
      };
    }
    return null;
  }, [loggedId, runId, week, month, rankPeriod, postId, logged, runs, me, calls.data, post.data, post.isPending, board.data, board.isPending]);
}

/** The cards for a session, a run, a week, a month, rankings, or a crew post. */
export default function CardScreen() {
  const { look, week, month, rankings, only } = useLocalSearchParams<{ look?: string; week?: string; month?: string; rankings?: string; only?: string }>();
  const card = useCard();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight(insets.bottom);
  if (!card) return null;
  if (card.loading) {
    return (
      <View style={[styles.host, { paddingBottom: insets.bottom + space.md }]}>
        <Loading />
      </View>
    );
  }
  const thisMonday = mondayOf(today());
  const lastMonday = addDays(thisMonday, -7);
  const thisMonth = today().slice(0, 7);
  const lastMonth = previousMonth(thisMonth);
  const calendarOnly = only === 'calendar';

  return (
    <View style={[styles.host, { paddingBottom: keyboard ? keyboard + space.sm : insets.bottom + space.md }]}>
      {week && !calendarOnly ? (
        <Row style={styles.periodRow}>
          <Chip title="This week" active={mondayOf(week) === thisMonday} onPress={() => router.setParams({ week: thisMonday })} />
          <Chip title="Last week" active={mondayOf(week) === lastMonday} onPress={() => router.setParams({ week: lastMonday })} />
        </Row>
      ) : month ? (
        <Row style={styles.periodRow}>
          <Chip title="This month" active={month === thisMonth} onPress={() => router.setParams({ month: thisMonth })} />
          <Chip title="Last month" active={month === lastMonth} onPress={() => router.setParams({ month: lastMonth })} />
        </Row>
      ) : null}
      <CardMaker
        key={`${card.seed}-${only ?? ''}`}
        data={card.data}
        seed={card.seed}
        initialLook={isCardLook(look) ? look : undefined}
        allowedLooks={calendarOnly ? ['calendar', 'photo'] : undefined}
        calendarOnly={calendarOnly}
        keyboardOpen={keyboard > 0}
        onPost={card.shareRoute ? (chosen) => router.push(card.shareRoute!(chosen)) : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  host: { flex: 1, width: '100%', maxWidth: 640, alignSelf: 'center', paddingHorizontal: space.lg, backgroundColor: colors.bg },
  periodRow: { justifyContent: 'center', marginTop: space.xs },
});


