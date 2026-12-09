import { believable, runHeadline, voice, type PostCardLook } from '@sandbag/shared';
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
import { newId } from '@/data/actions';
import { useLastShown } from '@/data/shown';
import { useData } from '@/data/store';
import { syncNow } from '@/data/sync';
import { runCard } from '@/domain/card';
import { activeRuns, pace, pbLine, pointsLine, runTitle } from '@/domain/runs';
import { colors, fonts, radius, space } from '@/theme';

const RUN_LOOKS: PostCardLook[] = ['pace', 'bib', 'receipt', 'volt'];
const CAPTION_MAX = 140;

/** Where a new run lands: what it was worth, then 1-tap share or post to Crew. */
export default function RunFinished() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const allRuns = useData((state) => state.runs);
  const run = id ? allRuns[id] : undefined;
  const me = useSession((state) => state.me);
  const friends = useQuery({ queryKey: ['friends'], queryFn: api.friends });
  const [look, setLook] = useState<PostCardLook>('pace');
  const [caption, setCaption] = useState('');
  const [recipients, setRecipients] = useState<string[]>([]);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [sharing, setSharing] = useState(false);
  const cardRef = useRef<ComponentRef<typeof View>>(null);
  const others = useMemo(() => activeRuns(allRuns).filter((other) => other.id !== id && other.date <= (run?.date ?? '')), [allRuns, id, run?.date]);
  const card = useMemo(
    () => (run ? runCard(run, others, me ? { displayName: me.displayName, avatar: me.avatar } : null) : null),
    [run, others, me],
  );
  const lastShown = useLastShown(id ? { runId: id } : null);
  if (!run || run.deleted || !card) return null;
  const pb = pbLine(run, others);
  const toggleRecipient = (friendId: string) =>
    setRecipients((current) => (current.includes(friendId) ? current.filter((item) => item !== friendId) : [...current, friendId]));

  const done = () => {
    if (router.canDismiss()) router.dismissAll();
    else router.replace('/');
  };

  const postToCrew = () => {
    useData.getState().enqueuePost({
      id: newId(),
      kind: 'run',
      runId: run.id,
      caption: caption.trim(),
      recipientIds: recipients,
      cardLook: look,
    });
    void syncNow();
    feel.win();
    toast('Posted. Now everyone knows you run.');
    done();
  };

  const quickShare = async () => {
    if (!cardRef.current || sharing) return;
    setSharing(true);
    try {
      const outcome = await shareImage(cardRef.current, `sandbag-${run.date}-${look}`, 'auto');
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
            <Button title="Add photo" variant="ghost" onPress={() => router.push(`/card?runId=${run.id}&look=photo`)} />
          </View>
          <View style={styles.flex}>
            <Button title="Done" variant={lastShown ? undefined : 'ghost'} onPress={done} />
          </View>
        </Row>
      </>
    )}>
      <Title>{runTitle(run)}</Title>
      <Text style={styles.line}>{voice.runLogged(run.updatedAt)}</Text>
      <Muted>{runHeadline(run)}.</Muted>
      <Text style={styles.pace}>{pace(run)}</Text>
      {believable(run) ? <Muted>{pointsLine(run)}</Muted> : <Muted style={styles.warn}>{voice.tooFast()}</Muted>}
      {pb ? <Muted>{pb}</Muted> : null}
      <View style={styles.cardWrap}>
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
            <Pressable accessibilityRole="button" hitSlop={8} onPress={() => router.push(`/card?runId=${run.id}&look=${look}`)}>
              <Text style={styles.link}>Customize</Text>
            </Pressable>
          </Row>
        </Row>
        <Row style={styles.chips}>
          {RUN_LOOKS.map((item) => (
            <Chip key={item} title={item === 'pace' && run.activity === 'walk' ? 'Trail' : CARD_LOOK_LABELS[item]} active={item === look} onPress={() => { feel.tap(); setLook(item); }} />
          ))}
        </Row>
        <View ref={cardRef} collapsable={false}>
          <FeedCardVisual data={card} look={look} seed={run.id} />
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
          {friends.data?.length ? (
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: optionsOpen }}
              onPress={() => { feel.tap(); setOptionsOpen((v) => !v); }}
              style={[styles.optionsBtn, (optionsOpen || recipients.length > 0) && styles.optionsBtnOn]}
            >
              <Text style={[styles.optionsText, (optionsOpen || recipients.length > 0) && styles.optionsTextOn]}>
                Crew{recipients.length ? ` (${recipients.length})` : ''}
              </Text>
            </Pressable>
          ) : null}
        </Row>
        {optionsOpen && friends.data?.length ? (
          <Card style={styles.optionsCard}>
            <Label>Who sees it</Label>
            <Muted>Pick nobody to send to your whole crew.</Muted>
            <Row style={styles.chips}>
              {friends.data.map((friend) => (
                <Chip key={friend.id} title={friend.displayName} active={recipients.includes(friend.id)} onPress={() => toggleRecipient(friend.id)} />
              ))}
            </Row>
          </Card>
        ) : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  line: { fontFamily: fonts.bodyStrong, fontSize: 18, lineHeight: 24, color: colors.volt },
  pace: { fontFamily: fonts.display, fontSize: 32, color: colors.volt },
  warn: { color: colors.warn },
  cardWrap: { gap: space.sm },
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
});
