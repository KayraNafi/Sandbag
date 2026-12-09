import { CALL_DAYS, CALLABLE_DAYS, DAY_MS, type CallStatus, type CallView, type ReplyView } from '@sandbag/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { api, ApiError, errorText } from '@/api/client';
import { leave } from '@/nav';
import { useSession } from '@/auth/session';
import { MusclesWorked } from '@/components/BodyMap';
import { confirm } from '@/components/confirm';
import { feel } from '@/components/motion';
import { FeedCardVisual, PostActions, PostBody } from '@/components/PostCard';
import { Reactions, useReacting } from '@/components/Reactions';
import { NoPhotoAccess, shareImage } from '@/components/saveImage';
import { toast } from '@/components/Toast';
import { Ago, Button, Card, Chip, Field, Heading, Loading, Muted, Row, Screen } from '@/components/ui';
import { useData } from '@/data/store';
import { postCardData } from '@/domain/card';
import { refreshClock, useClockValue } from '@/domain/clock';
import { daysLeft, isolate } from '@/domain/format';
import { Avatar } from '@/components/Avatar';
import { colors, fonts, radius, space } from '@/theme';

const LINE_MAX = 140;

/** Where a call on this post stands, told to anyone reading it. */
const VERDICT: Record<CallStatus, (target: string) => string> = {
  open: (target) => `Waiting on ${target}’s next session of it`,
  watching: (target) => `${target} just missed, at their limit. Watching.`,
  cleared: (target) => `${target} beat it`,
  failed: () => 'Sandbag confirmed',
  honest: () => 'An honest miss',
  caught: () => 'Caught sandbagging',
};

function CallRow({ call }: { call: CallView }) {
  const verdict = VERDICT[call.status](call.target.displayName);
  const left = useClockValue((now) => (call.deadlineAt ? daysLeft(call.deadlineAt, now) : null));
  return (
    <Row style={styles.reply}>
      <Avatar user={call.caller} size={30} />
      <View style={styles.flex}>
        <Text style={styles.author}>{call.caller.displayName} called {call.exercise} <Text style={styles.time}><Ago iso={call.createdAt} /></Text></Text>
        <Text style={styles.caption}>“{isolate(call.line)}”</Text>
        <Muted style={left ? styles.live : undefined}>{left ? `${verdict} · ${left}` : verdict}</Muted>
      </View>
    </Row>
  );
}

function ReplyRow({ postId, reply }: { postId: string; reply: ReplyView }) {
  const { groups, react } = useReacting(reply.reactions, (emoji) => api.reactToReply(postId, reply.id, emoji), [['post', postId]]);
  return (
    <Row style={styles.reply}>
      <Avatar user={reply.author} size={30} />
      <View style={[styles.flex, styles.heading]}>
        <Text style={styles.author}>{reply.author.displayName} <Text style={styles.time}><Ago iso={reply.createdAt} /></Text></Text>
        <Text style={styles.caption}>{reply.text}</Text>
        <Reactions groups={groups} onReact={react} who />
      </View>
    </Row>
  );
}

export default function PostScreen() {
  useFocusEffect(useCallback(() => {
    refreshClock();
  }, []));
  const { id = '', action } = useLocalSearchParams<{ id: string; action?: string }>();
  const me = useSession((state) => state.me);
  const client = useQueryClient();
  const post = useQuery({ queryKey: ['post', id], queryFn: () => api.post(id) });
  const [reply, setReply] = useState('');
  const [calling, setCalling] = useState(action === 'call');
  const [lift, setLift] = useState<string>();
  const [line, setLine] = useState('That looked easy.');
  const [sharing, setSharing] = useState(false);
  const cardRef = useRef<ComponentRef<typeof View>>(null);
  const replyRef = useRef<ComponentRef<typeof TextInput>>(null);

  useEffect(() => {
    if (action === 'reply' && post.data) {
      const timer = setTimeout(() => replyRef.current?.focus(), 150);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [action, post.data]);
  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: ['post', id] }),
    client.invalidateQueries({ queryKey: ['feed'] }),
  ]);

  const sendReply = useMutation({
    mutationFn: () => api.reply(id, reply),
    onSuccess: () => {
      setReply('');
      return refresh();
    },
    onError: (error) => toast(errorText(error)),
  });
  const save = useMutation({
    mutationFn: () => api.saveFromPost(id),
    onSuccess: (doc) => {
      useData.getState().mergeSaved(doc);
      toast('Added to your workouts. Your numbers, not theirs.');
      return refresh();
    },
    onError: (error) => toast(errorText(error)),
  });
  const call = useMutation({
    mutationFn: () => api.callSandbag(id, lift ?? '', line),
    onSuccess: () => {
      setCalling(false);
      toast(`Called. They have ${CALL_DAYS} days to answer it.`);
      return Promise.all([refresh(), client.invalidateQueries({ queryKey: ['calls'] })]);
    },
    onError: (error) => toast(errorText(error)),
  });
  const remove = useMutation({
    mutationFn: () => api.deletePost(id),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['feed'] });
      leave();
    },
    onError: (error) => toast(errorText(error)),
  });

  if (post.isPending) return <Screen padTop={false}><Loading /></Screen>;
  if (!post.data) {
    // Only the server saying so means the post is gone. Anything else is a bad connection, worth another try.
    const gone = post.error instanceof ApiError && post.error.status === 404;
    return (
      <Screen padTop={false}>
        <Muted>{gone ? 'This post is gone, or isn’t for you.' : errorText(post.error)}</Muted>
        {gone ? null : <Button title="Try again" variant="ghost" busy={post.isFetching} onPress={() => post.refetch()} />}
      </Screen>
    );
  }
  const data = post.data;
  const mine = data.author.id === me?.id;
  // Only recent posts can be called, so nobody is held to a number from months ago.
  const recent = Date.now() - Date.parse(data.createdAt) <= CALLABLE_DAYS * DAY_MS;
  const callable = recent ? data.entries.filter((entry) => entry.kind === 'strength' && (entry.weight !== null || !data.showWeights)) : [];

  const quickShare = async () => {
    if (!cardRef.current || sharing) return;
    setSharing(true);
    try {
      const outcome = await shareImage(cardRef.current, `sandbag-${data.id}`, 'auto');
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

  return (
    <Screen
      padTop={false}
      onRefresh={() => post.refetch()}
      footer={(
        <Row style={styles.replyBar}>
          <TextInput
            ref={replyRef}
            accessibilityLabel="Reply"
            placeholder="Write a reply…"
            placeholderTextColor={colors.ink3}
            maxLength={LINE_MAX}
            value={reply}
            onChangeText={setReply}
            returnKeyType="send"
            onSubmitEditing={() => { if (reply.trim() && !sendReply.isPending) sendReply.mutate(); }}
            style={styles.replyInput}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send reply"
            disabled={!reply.trim() || sendReply.isPending}
            onPress={() => sendReply.mutate()}
            style={({ pressed }) => [styles.sendBtn, (!reply.trim() || sendReply.isPending) && styles.sendOff, pressed && styles.pressed]}
          >
            {sendReply.isPending
              ? <ActivityIndicator size="small" color={colors.voltInk} />
              : <Text style={styles.sendText}>SEND</Text>}
          </Pressable>
        </Row>
      )}
    >
      <Row>
        <Avatar user={data.author} />
        <View style={styles.flex}>
          <Text style={styles.author}>{data.author.displayName}</Text>
          <Muted><Ago iso={data.createdAt} long /></Muted>
        </View>
      </Row>
      <Row style={styles.hero}>
        <View style={[styles.flex, styles.heading]}>
          <Heading>{data.title}</Heading>
          {data.caption ? <Text style={styles.caption}>{data.caption}</Text> : null}
        </View>
        {data.cardLook ? null : <MusclesWorked entries={data.entries} size={72} />}
      </Row>
      {data.cardLook && (data.kind === 'workout' || data.kind === 'run') ? (
        <View ref={cardRef} collapsable={false}>
          <FeedCardVisual data={postCardData(data, !mine)} look={data.cardLook} seed={data.id} limit={8} />
        </View>
      ) : (
        <Card><PostBody post={data} /></Card>
      )}
      {data.kind === 'workout' || data.kind === 'run' ? (
        data.cardLook ? (
          <Row>
            <View style={styles.flex}><Button title="Share" busy={sharing} onPress={() => void quickShare()} /></View>
            <View style={styles.flex}><Button title="Customize" variant="ghost" onPress={() => router.push(`/card?postId=${data.id}&look=${data.cardLook}`)} /></View>
          </Row>
        ) : (
          <Button title="Share card" variant="ghost" onPress={() => router.push(`/card?postId=${data.id}`)} />
        )
      ) : null}
      <PostActions post={data} who />
      {data.kind === 'share' ? <Muted>{data.saveCount} saved</Muted> : null}

      {data.kind === 'share' && !mine ? (
        <Button title={data.savedByMe ? 'Already in your workouts' : 'Save to my workouts'} disabled={data.savedByMe} busy={save.isPending} onPress={() => save.mutate()} />
      ) : null}

      {data.kind === 'workout' && !mine && callable.length ? (
        calling ? (
          <Card style={styles.call}>
            <Heading>Which lift looks too easy?</Heading>
            <Row style={styles.wrap}>
              {callable.map((entry) => <Chip key={entry.id} title={entry.name} active={lift === entry.name} onPress={() => setLift(entry.name)} />)}
            </Row>
            <Field label="Your accusation" maxLength={LINE_MAX} value={line} onChangeText={setLine} />
            <Button title="Call sandbag" disabled={!lift || !line.trim()} busy={call.isPending} onPress={() => call.mutate()} />
            <Button title="Let it slide" variant="ghost" onPress={() => setCalling(false)} />
          </Card>
        ) : (
          <Button title="Call sandbag" variant="ghost" onPress={() => setCalling(true)} />
        )
      ) : null}

      {data.calls.length ? <Heading>Calls</Heading> : null}
      {data.calls.map((item) => <CallRow key={item.id} call={item} />)}

      <Heading>Replies</Heading>
      {data.replies.length ? null : <Muted>Nobody’s said anything yet. Be the problem.</Muted>}
      {data.replies.map((item) => <ReplyRow key={item.id} postId={data.id} reply={item} />)}
      {mine ? (
        <Button title="Delete post" variant="danger" busy={remove.isPending} onPress={async () => {
          if (await confirm('Delete this post?', 'Replies and reactions go with it. Your logged session stays.', 'Delete')) remove.mutate();
        }} />
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hero: { alignItems: 'flex-start' },
  heading: { gap: space.sm },
  wrap: { flexWrap: 'wrap' },
  author: { fontFamily: fonts.bodyStrong, fontSize: 15, color: colors.ink },
  live: { color: colors.warn },
  time: { fontFamily: fonts.body, fontSize: 13, color: colors.ink3 },
  caption: { fontFamily: fonts.body, fontSize: 15, lineHeight: 21, color: colors.ink },
  call: { backgroundColor: colors.warnBg, borderColor: colors.warnLine },
  reply: { alignItems: 'flex-start', marginBottom: space.xs },
  replyBar: { gap: space.xs, alignItems: 'center' },
  replyInput: { flex: 1, minHeight: 46, paddingHorizontal: space.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface, fontFamily: fonts.body, fontSize: 15, color: colors.ink },
  sendBtn: { minHeight: 46, paddingHorizontal: space.lg, borderRadius: radius.md, backgroundColor: colors.volt, alignItems: 'center', justifyContent: 'center' },
  sendOff: { opacity: 0.45 },
  sendText: { fontFamily: fonts.display, fontSize: 18, letterSpacing: 1, color: colors.voltInk },
  pressed: { opacity: 0.75 },
});
