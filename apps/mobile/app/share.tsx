import { goalsOf, POST_CARD_LOOKS, runHeadline, type NewPost, type PostCardLook } from '@sandbag/shared';
import { useQuery } from '@tanstack/react-query';
import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { api } from '@/api/client';
import { useSession } from '@/auth/session';
import { FeedCardVisual } from '@/components/PostCard';
import { CARD_LOOK_LABELS } from '@/components/ShareCard';
import { leave } from '@/nav';
import { toast } from '@/components/Toast';
import { Button, Card, Chip, Field, Heading, Label, Muted, Row, Screen } from '@/components/ui';
import { newId } from '@/data/actions';
import { useData } from '@/data/store';
import { useLastShown, type ShownThing } from '@/data/shown';
import { syncNow } from '@/data/sync';
import { workoutCallVerdicts } from '@/domain/calls';
import { runCard, streakOn, workoutCard, type CardData } from '@/domain/card';
import { agoText } from '@/domain/format';
import { activeLogged, buildHistory } from '@/domain/history';
import { activeRuns, runSummary } from '@/domain/runs';
import { colors } from '@/theme';

const CAPTION_MAX = 140;

type PostBase = Pick<NewPost, 'id' | 'caption' | 'recipientIds'>;

/** What's being shared: a session as it went, a saved workout without its numbers, or a run. Only a session can hide its weights. */
interface Shared {
  kind: NewPost['kind'];
  title: string;
  about: string;
  seed: string;
  /** The session or run it shows, which may have been shown before. A saved workout is a plan, shared as often as you like. */
  thing: ShownThing | null;
  preview: (showWeights: boolean) => CardData | null;
  post: (base: PostBase, showWeights: boolean, cardLook: PostCardLook | null) => NewPost;
}

const isPostLook = (value: string | undefined): value is PostCardLook =>
  Boolean(value && (POST_CARD_LOOKS as readonly string[]).includes(value));

function useShared(): Shared | null {
  const { loggedId, savedId, runId } = useLocalSearchParams<{ loggedId?: string; savedId?: string; runId?: string }>();
  const allLogged = useData((state) => state.logged);
  const allRuns = useData((state) => state.runs);
  const logged = loggedId ? allLogged[loggedId] : undefined;
  const saved = useData((state) => (savedId ? state.saved[savedId] : undefined));
  const run = runId ? allRuns[runId] : undefined;
  const me = useSession((state) => state.me);
  const calls = useQuery({ queryKey: ['calls'], queryFn: api.calls });

  return useMemo(() => {
    const author = me ? { displayName: me.displayName, avatar: me.avatar } : null;
    if (run && !run.deleted) {
      const others = activeRuns(allRuns);
      return {
        kind: 'run',
        title: runHeadline(run),
        about: `${runSummary(run)}. Friends can react to it and reply to it.`,
        seed: run.id,
        thing: { runId: run.id },
        preview: () => runCard(run, others, author),
        post: (base, _showWeights, cardLook) => ({ ...base, kind: 'run', runId: run.id, cardLook }),
      };
    }
    if (logged?.entries.length) {
      const all = activeLogged(allLogged);
      const index = buildHistory(all);
      const streak = streakOn(all, me ? goalsOf(me) : 3, logged.date);
      const callOutcomes = workoutCallVerdicts(logged, calls.data, me?.id);
      return {
        kind: 'workout',
        title: logged.title,
        about: 'Friends can react to it, reply to it, or call sandbag on it.',
        seed: logged.id,
        thing: { loggedWorkoutId: logged.id },
        preview: (showWeights) => {
          const base = workoutCard(logged, { index, streak, author, callOutcomes });
          if (showWeights) return base;
          return {
            ...base,
            headline: { value: String(logged.entries.length), label: logged.entries.length === 1 ? 'LIFT' : 'LIFTS' },
            quip: 'Weights hidden. Draw your own conclusions.',
            lines: logged.entries.map((entry) => ({ name: entry.name, value: `${entry.sets ?? 1} × ${entry.reps ?? '–'}` })),
            receiptExtras: [{ label: 'WEIGHTS', value: 'CLASSIFIED' }],
          };
        },
        post: (base, showWeights, cardLook) => ({ ...base, kind: 'workout', title: logged.title, showWeights, entries: logged.entries, loggedWorkoutId: logged.id, cardLook }),
      };
    }
    if (saved?.exercises.length) {
      const entries = saved.exercises.map((exercise) => ({ ...exercise, id: newId(), weight: null, perSide: false, rpe: null, minutes: null, note: '' }));
      return {
        kind: 'share',
        title: saved.name,
        about: 'They get the exercises and none of your weights. Theirs load from their own history.',
        seed: saved.id,
        thing: null,
        preview: () => null,
        post: (base) => ({ ...base, kind: 'share', title: saved.name, showWeights: false, entries }),
      };
    }
    return null;
  }, [run, logged, saved, allLogged, allRuns, me, calls.data]);
}

const SENT: Record<Shared['kind'], string> = {
  workout: 'Posted. Now it’s on the record.',
  share: 'Shared. Your numbers stay with you.',
  run: 'Posted. Now everyone knows you run.',
};

export default function Share() {
  const { look: initialLook } = useLocalSearchParams<{ look?: string }>();
  const shared = useShared();
  const friends = useQuery({ queryKey: ['friends'], queryFn: api.friends });
  const [caption, setCaption] = useState('');
  const [showWeights, setShowWeights] = useState(true);
  const [cardLook, setCardLook] = useState<PostCardLook | null>(() => (isPostLook(initialLook) ? initialLook : shared?.kind === 'run' ? 'pace' : 'receipt'));
  const [recipients, setRecipients] = useState<string[]>([]);
  const toggle = (id: string) => setRecipients((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  const lastShown = useLastShown(shared?.thing ?? null);
  if (!shared) return null;
  const preview = shared.preview(showWeights);
  const availableLooks = POST_CARD_LOOKS.filter((item) => {
    if (item === 'pace' || item === 'bib') return shared.kind === 'run';
    if (item === 'body') return shared.kind === 'workout' && Boolean(preview?.load && Object.keys(preview.load).length > 0);
    return true;
  });
  const effectiveLook = shared.kind === 'share' ? null : (cardLook && availableLooks.includes(cardLook) ? cardLook : cardLook ? availableLooks[0]! : null);
  const sendTitle = lastShown ? 'Post it again' : recipients.length ? `Send to ${recipients.length}` : 'Send to the crew';

  const send = () => {
    const base = { id: newId(), caption: caption.trim(), recipientIds: recipients };
    // Queued, so sharing from a basement gym still goes out later. It goes after the sync, so a new run is there first.
    useData.getState().enqueuePost(shared.post(base, showWeights, effectiveLook));
    void syncNow();
    toast(SENT[shared.kind]);
    leave();
  };

  return (
    <Screen padTop={false} footer={<Button title={sendTitle} onPress={send} />}>
      <Heading>{shared.title}</Heading>
      {lastShown ? (
        <Card style={styles.again}>
          <Heading>Already on the record</Heading>
          <Muted>You showed this to the crew {agoText(lastShown)}. Sending it puts a second post in the feed.</Muted>
        </Card>
      ) : null}
      <Muted>{shared.about}</Muted>

      {shared.kind !== 'share' && preview ? (
        <>
          <Label>Card in Crew</Label>
          <Row style={{ flexWrap: 'wrap' }}>
            {availableLooks.map((item) => (
              <Chip key={item} title={item === 'pace' && preview.activity === 'walk' ? 'Trail' : CARD_LOOK_LABELS[item]} active={effectiveLook === item} onPress={() => setCardLook(item)} />
            ))}
            <Chip title="Plain" active={effectiveLook === null} onPress={() => setCardLook(null)} />
          </Row>
          {effectiveLook ? <FeedCardVisual data={preview} look={effectiveLook} seed={shared.seed} /> : null}
        </>
      ) : null}

      <Field label="Caption" placeholder="Say something you’ll regret" maxLength={CAPTION_MAX} value={caption} onChangeText={setCaption} />
      {shared.kind === 'workout' ? (
        <>
          <Label>Weights</Label>
          <Row>
            <Chip title="Show" active={showWeights} onPress={() => setShowWeights(true)} />
            <Chip title="Hide" active={!showWeights} onPress={() => setShowWeights(false)} />
          </Row>
        </>
      ) : null}
      <Label>Who sees it</Label>
      <Muted>Pick nobody to send it to your whole crew.</Muted>
      <Row style={{ flexWrap: 'wrap' }}>
        {friends.data?.map((friend) => (
          <Chip key={friend.id} title={friend.displayName} active={recipients.includes(friend.id)} onPress={() => toggle(friend.id)} />
        ))}
      </Row>
      {friends.isError ? <Muted>Can’t load your crew while offline. It’ll go to everyone.</Muted> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  again: { backgroundColor: colors.warnBg, borderColor: colors.warnLine },
});

