import { goalsOf, POST_CARD_LOOKS, savedExercisesOf, voice, type PostCardLook } from '@sandbag/shared';
import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api } from '@/api/client';
import { useSession } from '@/auth/session';
import { Icon } from '@/components/icons';
import { FeedCardVisual } from '@/components/PostCard';
import { NoPhotoAccess, shareImage } from '@/components/saveImage';
import { CARD_LOOK_LABELS } from '@/components/ShareCard';
import { feel } from '@/components/motion';
import { toast } from '@/components/Toast';
import { Button, Card, Chip, Heading, Label, Muted, Row, Screen, Title } from '@/components/ui';
import { createSaved, newId, startEdit, updateSaved } from '@/data/actions';
import { useLastShown } from '@/data/shown';
import { useData } from '@/data/store';
import { syncNow } from '@/data/sync';
import { workoutCallVerdicts } from '@/domain/calls';
import { newBests, streakOn, workoutCard } from '@/domain/card';
import { signedPoints, toIsoDate } from '@/domain/format';
import { activeLogged, buildHistory, sameExercises } from '@/domain/history';
import { begin } from '@/nav';
import { colors, fonts, radius, space } from '@/theme';

const CAPTION_MAX = 140;

export default function Finished() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const logged = useData((state) => state.logged);
  const saved = useData((state) => state.saved);
  const workout = id ? logged[id] : undefined;
  const [handled, setHandled] = useState(false);
  const [look, setLook] = useState<PostCardLook>('receipt');
  const [caption, setCaption] = useState('');
  const [showWeights, setShowWeights] = useState(true);
  const [recipients, setRecipients] = useState<string[]>([]);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const cardRef = useRef<ComponentRef<typeof View>>(null);
  const me = useSession((state) => state.me);
  const calls = useQuery({ queryKey: ['calls'], queryFn: api.calls });
  const friends = useQuery({ queryKey: ['friends'], queryFn: api.friends });
  const all = useMemo(() => activeLogged(logged), [logged]);
  const index = useMemo(() => buildHistory(all), [all]);
  const streak = useMemo(() => streakOn(all, me ? goalsOf(me) : 3, toIsoDate(new Date())), [all, me]);
  const bests = useMemo(() => (workout ? newBests(workout, index) : []), [workout, index]);
  const callOutcomes = useMemo(
    () => (workout ? workoutCallVerdicts(workout, calls.data, me?.id) : []),
    [workout, calls.data, me?.id],
  );
  const card = useMemo(() => {
    if (!workout) return null;
    const base = workoutCard(workout, {
      index,
      streak,
      author: me ? { displayName: me.displayName, avatar: me.avatar } : null,
      callOutcomes,
    });
    if (showWeights) return base;
    return {
      ...base,
      headline: { value: String(workout.entries.length), label: workout.entries.length === 1 ? 'LIFT' : 'LIFTS' },
      quip: 'Weights hidden. Draw your own conclusions.',
      lines: workout.entries.map((entry) => ({ name: entry.name, value: `${entry.sets ?? 1} × ${entry.reps ?? '–'}` })),
      receiptExtras: [{ label: 'WEIGHTS', value: 'CLASSIFIED' }],
    };
  }, [workout, index, streak, me, callOutcomes, showWeights]);

  const lastShown = useLastShown(id ? { loggedWorkoutId: id } : null);
  if (!workout || !card) return null;
  const source = workout.savedWorkoutId ? saved[workout.savedWorkoutId] : undefined;
  const changed = source && !source.deleted && !sameExercises(source.exercises, workout.entries);
  const unsaved = !source || source.deleted;
  const availableLooks = POST_CARD_LOOKS.filter((item) => item !== 'pace' && item !== 'bib' && (item !== 'body' || (card.load && Object.keys(card.load).length > 0)));
  const activeLook = availableLooks.includes(look) ? look : availableLooks[0]!;
  const toggleRecipient = (friendId: string) =>
    setRecipients((current) => (current.includes(friendId) ? current.filter((item) => item !== friendId) : [...current, friendId]));

  const done = () => {
    if (router.canDismiss()) router.dismissAll();
    else router.replace('/');
  };

  const postToCrew = () => {
    useData.getState().enqueuePost({
      id: newId(),
      kind: 'workout',
      title: workout.title,
      caption: caption.trim(),
      showWeights,
      entries: workout.entries,
      loggedWorkoutId: workout.id,
      cardLook: activeLook,
      recipientIds: recipients,
    });
    void syncNow();
    feel.win();
    toast('Posted. Now it’s on the record.');
    done();
  };

  const quickShare = async () => {
    if (!cardRef.current || sharing) return;
    setSharing(true);
    try {
      const outcome = await shareImage(cardRef.current, `sandbag-${workout.date}-${activeLook}`, 'auto');
      if (outcome === 'saved' && Platform.OS !== 'web') toast('Saved to your photos.');
      feel.win();
    } catch (error) {
      console.warn('Sharing the card failed', error);
      toast(error instanceof NoPhotoAccess
        ? 'Sandbag can’t add to your photos. Allow it in Settings.'
        : 'Couldn’t make the picture. A screenshot works just as well.');
    }
    setSharing(false);
  };

  const postTitle = lastShown
    ? 'Post to Crew again'
    : recipients.length
      ? `Post to ${recipients.length}`
      : 'Post to Crew';

  return (
    <Screen padTop={false} footer={(
      <>
        <Button title={postTitle} variant={lastShown ? 'ghost' : undefined} onPress={postToCrew} />
        <Row>
          <View style={styles.flex}>
            <Button title="Add photo" variant="ghost" onPress={() => router.push(`/card?loggedId=${workout.id}&look=photo`)} />
          </View>
          <View style={styles.flex}>
            <Button title="Done" variant={lastShown ? undefined : 'ghost'} onPress={done} />
          </View>
        </Row>
      </>
    )}>
      <Title>{workout.title}</Title>
      <Text style={styles.line}>{bests.length ? voice.finished() : voice.noBest()}</Text>
      {streak > 1 ? <Muted>{voice.streak(streak)}</Muted> : null}

      {callOutcomes.map((outcome) => {
        const won = outcome.status === 'cleared' || outcome.status === 'honest';
        const lost = outcome.status === 'failed' || outcome.status === 'caught';
        return (
          <Card key={outcome.call.id} style={won ? styles.callWon : styles.callWarn}>
            <Label style={won ? styles.callLabelWon : lost ? styles.callLabelDanger : styles.callLabelWarn}>
              {outcome.status === 'cleared'
                ? `Call cleared · ${signedPoints(outcome.points)}`
                : outcome.status === 'watching'
                  ? 'Honest miss · watching 14 days'
                  : outcome.status === 'caught'
                    ? `Caught sandbagging · ${signedPoints(outcome.points)}`
                    : outcome.status === 'honest'
                      ? 'Honest miss stood up'
                      : `Sandbag confirmed · ${signedPoints(outcome.points)}`}
            </Label>
            <Text style={styles.callTitle}>
              {outcome.status === 'cleared'
                ? `YOU BEAT ${outcome.call.caller.displayName.toUpperCase()}’S CALL ON ${outcome.call.exercise.toUpperCase()}`
                : outcome.status === 'watching'
                  ? `JUST SHORT ON ${outcome.call.exercise.toUpperCase()}`
                  : `DIDN’T BEAT ${outcome.call.caller.displayName.toUpperCase()} ON ${outcome.call.exercise.toUpperCase()}`}
            </Text>
            <Muted>
              Target: {outcome.targetText ?? '—'}{outcome.bestText ? ` · Your best: ${outcome.bestText}` : ''}.
              {outcome.canCorrect ? ' Made a typo? You can edit this session once within 24 hours.' : ''}
            </Muted>
            {outcome.canCorrect ? (
              <Button title="Fix a typo" variant="ghost" onPress={() => void begin(() => startEdit(workout))} />
            ) : null}
          </Card>
        );
      })}

      <View style={styles.cardSection}>
        <Row style={styles.cardHeader}>
          <Heading>Your card</Heading>
          <Row style={styles.headerActions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Share card image"
              disabled={sharing}
              hitSlop={6}
              onPress={() => void quickShare()}
              style={({ pressed }) => [styles.sharePill, pressed && styles.pressed]}
            >
              {sharing ? <ActivityIndicator size="small" color={colors.volt} /> : <Icon name="share" size={15} color={colors.volt} />}
              <Text style={styles.sharePillText}>Share</Text>
            </Pressable>
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => router.push(`/card?loggedId=${workout.id}&look=${activeLook}`)}>
              <Text style={styles.link}>Customize</Text>
            </Pressable>
          </Row>
        </Row>
        <Row style={styles.chips}>
          {availableLooks.map((item) => (
            <Chip
              key={item}
              title={CARD_LOOK_LABELS[item]}
              active={item === activeLook}
              onPress={() => { feel.tap(); setLook(item); }}
            />
          ))}
        </Row>
        <View ref={cardRef} collapsable={false}>
          <FeedCardVisual data={card} look={activeLook} seed={workout.id} />
        </View>
        <Row style={styles.captionRow}>
          <TextInput
            accessibilityLabel="Caption for Crew"
            placeholder="Add a caption (optional)"
            placeholderTextColor={colors.ink3}
            maxLength={CAPTION_MAX}
            value={caption}
            onChangeText={setCaption}
            style={styles.captionInput}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: optionsOpen }}
            onPress={() => { feel.tap(); setOptionsOpen((v) => !v); }}
            style={[styles.optionsBtn, (optionsOpen || !showWeights || recipients.length > 0) && styles.optionsBtnOn]}
          >
            <Text style={[styles.optionsText, (optionsOpen || !showWeights || recipients.length > 0) && styles.optionsTextOn]}>
              Options{!showWeights || recipients.length ? ' •' : ''}
            </Text>
          </Pressable>
        </Row>
        {optionsOpen ? (
          <Card style={styles.optionsCard}>
            <Label>Weights</Label>
            <Row>
              <Chip title="Show" active={showWeights} onPress={() => setShowWeights(true)} />
              <Chip title="Hide" active={!showWeights} onPress={() => setShowWeights(false)} />
            </Row>
            {friends.data?.length ? (
              <>
                <Label>Who sees it</Label>
                <Muted>Pick nobody to send to your whole crew.</Muted>
                <Row style={styles.chips}>
                  {friends.data.map((friend) => (
                    <Chip key={friend.id} title={friend.displayName} active={recipients.includes(friend.id)} onPress={() => toggleRecipient(friend.id)} />
                  ))}
                </Row>
              </>
            ) : null}
          </Card>
        ) : null}
      </View>

      {bests.length ? (
        <Card>
          <Heading>New bests</Heading>
          {bests.map((best) => (
            <View key={best.name} style={styles.best}>
              <Text style={styles.bestName}>{best.name}</Text>
              <Muted>{best.text}</Muted>
            </View>
          ))}
        </Card>
      ) : null}
      {!handled && unsaved ? (
        <Card>
          <Heading>Save this workout?</Heading>
          <Muted>Next time it starts with one tap, loaded with your numbers.</Muted>
          <Button title="Save" variant="ghost" onPress={() => {
            createSaved(workout.title, savedExercisesOf(workout.entries));
            setHandled(true);
            toast('Saved. One less excuse.');
          }} />
        </Card>
      ) : null}
      {!handled && changed && source ? (
        <Card>
          <Heading>Update {source.name}?</Heading>
          <Muted>Today’s exercises, their order or supersets were different from the saved ones.</Muted>
          <Button title="Update saved workout" variant="ghost" onPress={() => {
            updateSaved(source, { exercises: savedExercisesOf(workout.entries) });
            setHandled(true);
            toast('Updated.');
          }} />
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  line: { fontFamily: fonts.bodyStrong, fontSize: 18, lineHeight: 24, color: colors.volt },
  callWon: { backgroundColor: colors.doneBg, borderColor: colors.doneLine },
  callWarn: { backgroundColor: colors.warnBg, borderColor: colors.warnLine },
  callLabelWon: { color: colors.volt },
  callLabelWarn: { color: colors.warn },
  callLabelDanger: { color: colors.danger },
  callTitle: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26, color: colors.ink },
  cardSection: { gap: space.sm },
  cardHeader: { justifyContent: 'space-between' },
  headerActions: { gap: space.sm },
  sharePill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: space.md, paddingVertical: 6, borderRadius: 999, borderWidth: 1, borderColor: colors.volt, backgroundColor: colors.surface },
  sharePillText: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 0.5, color: colors.volt },
  pressed: { opacity: 0.75 },
  chips: { flexWrap: 'wrap' },
  link: { fontFamily: fonts.bodyStrong, fontSize: 14, color: colors.ink2 },
  captionRow: { gap: space.xs },
  captionInput: { flex: 1, minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, fontFamily: fonts.body, fontSize: 15, color: colors.ink },
  optionsBtn: { minHeight: 44, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, justifyContent: 'center' },
  optionsBtnOn: { borderColor: colors.volt },
  optionsText: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 0.5, color: colors.ink2 },
  optionsTextOn: { color: colors.volt },
  optionsCard: { gap: space.sm },
  best: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  bestName: { flex: 1, fontFamily: fonts.bodyStrong, fontSize: 15, color: colors.ink },
});
