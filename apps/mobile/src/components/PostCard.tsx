import type { PostCardLook, PostView } from '@sandbag/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { api, errorText } from '@/api/client';
import { useSession } from '@/auth/session';
import { useData } from '@/data/store';
import { postCardData, type CardData } from '@/domain/card';
import { formatDate, plural, setsReps, summary } from '@/domain/format';
import { pace } from '@/domain/runs';
import { Avatar } from './Avatar';
import { BodyMap, MusclesWorked } from './BodyMap';
import { Icon, type IconName } from './icons';
import { Logo } from './Logo';
import { feel, Stamp } from './motion';
import { colors, fonts, radius, space } from '@/theme';
import { toast } from './Toast';
import { Ago, Card, Muted, Row } from './ui';
import { Reactions, useReacting } from './Reactions';
import { SupersetList } from './Superset';

const PREVIEW = 4;

/** A post's reactions, with who gave them on the post page. */
export function PostActions({ post, who = false, right }: { post: PostView; who?: boolean; right?: ReactNode }) {
  const { groups, react } = useReacting(post.reactions, (emoji) => api.react(post.id, emoji), [['feed'], ['post', post.id]]);
  return <Reactions groups={groups} onReact={react} who={who} right={right} />;
}

export function PostEntries({ post, limit }: { post: PostView; limit?: number }) {
  const shown = limit ? post.entries.slice(0, limit) : post.entries;
  return (
    <View style={styles.entries}>
      <SupersetList items={shown} keyOf={(entry) => entry.id}>{(entry) => (
        <View style={styles.entry}>
          <Text style={styles.entryName}>{entry.name}</Text>
          <Muted style={styles.entryValue}>
            {post.kind === 'share' ? setsReps(entry) : post.showWeights ? summary(entry) : setsReps(entry) || 'Weights hidden'}
          </Muted>
        </View>
      )}</SupersetList>
      {post.entries.length > shown.length ? <Muted>+{post.entries.length - shown.length} more</Muted> : null}
    </View>
  );
}

/** What a run post shows under its title: the pace, and a new PB when it set one. */
export function PostRun({ post }: { post: PostView }) {
  if (!post.run) return null;
  return (
    <Row style={styles.run}>
      <Text style={styles.pace}>{pace(post.run)}</Text>
      {post.run.newPb ? <Stamp delay={300}><Text style={styles.pb}>NEW {post.run.newPb.toUpperCase()} PB</Text></Stamp> : null}
    </Row>
  );
}

/** A post's content: a run, or the exercises of a workout. */
export function PostBody({ post, limit }: { post: PostView; limit?: number }) {
  return post.run ? <PostRun post={post} /> : <PostEntries post={post} {...(limit ? { limit } : {})} />;
}

const headlineLine = (data: CardData) => `${data.headline.value} ${data.headline.label.split(' ')[0]}`;
const verdictTone = (tone: 'volt' | 'warn' | 'danger') => (tone === 'danger' ? colors.danger : tone === 'warn' ? colors.warn : colors.volt);

/** Compact visual card shown right inside the Crew feed and in the Share composer preview. */
export function FeedCardVisual({ data, look, seed, limit = PREVIEW }: { data: CardData; look: PostCardLook; seed: string; limit?: number }) {
  const rows = data.lines.slice(0, limit);
  const more = data.lines.length - rows.length;
  const extras = (data.receiptExtras ?? []).slice(0, 2);

  if (look === 'receipt') {
    const teeth = Array.from({ length: 24 }, (_, at) => `L${(at + 0.5) * 14} 8L${(at + 1) * 14} 0`).join('');
    const bars = Array.from({ length: 28 }, (_, at) => ((seed.charCodeAt(at % seed.length) + at) % 3) + 1);
    return (
      <View>
        <View style={styles.receipt}>
          <View style={styles.receiptHead}>
            <View style={styles.markRow}>
              <Logo size={24} color={colors.paperInk} />
              <Text style={styles.receiptMark}>SANDBAG</Text>
            </View>
            <Text style={styles.receiptDate}>{formatDate(data.date).toUpperCase()}</Text>
          </View>
          <View style={styles.receiptTitleRow}>
            <Text numberOfLines={1} style={styles.receiptTitle}>{data.title.toUpperCase()}</Text>
            {data.verdict ? (
              <View style={styles.receiptStamp}>
                <Text numberOfLines={1} style={styles.receiptStampText}>{data.verdict.stamp}</Text>
              </View>
            ) : null}
          </View>
          <View style={styles.receiptRule} />
          {rows.map((line) => (
            <View key={line.name} style={styles.receiptRow}>
              <Text numberOfLines={1} style={styles.receiptText}>{line.name.toUpperCase()}</Text>
              <Text style={styles.receiptValue}>{line.value}</Text>
            </View>
          ))}
          {more > 0 ? <Text style={styles.receiptMore}>+ {more} MORE</Text> : null}
          {!rows.length ? data.facts.map((fact) => (
            <View key={fact.label} style={styles.receiptRow}>
              <Text style={styles.receiptText}>{fact.label}</Text>
              <Text style={styles.receiptValue}>{fact.value}</Text>
            </View>
          )) : null}
          <View style={styles.receiptRule} />
          {extras.map((extra) => (
            <View key={extra.label} style={styles.receiptRow}>
              <Text style={styles.receiptText}>{extra.label}</Text>
              <Text numberOfLines={1} style={styles.receiptValue}>{extra.value}</Text>
            </View>
          ))}
          <View style={styles.receiptRow}>
            <Text style={styles.receiptText}>EXCUSES</Text>
            <Text style={styles.receiptValue}>0</Text>
          </View>
          <View style={styles.receiptTotal}>
            <Text style={styles.receiptTotalLabel}>TOTAL</Text>
            <Text style={styles.receiptTotalValue}>{headlineLine(data)}</Text>
          </View>
          <View style={styles.receiptFooter}>
            <View style={styles.barcode}>
              {bars.map((width, at) => <View key={at} style={{ width, height: 14, marginRight: 1 + (at % 2), backgroundColor: colors.paperInk }} />)}
            </View>
            <Text numberOfLines={1} style={styles.receiptFootText}>{data.receiptFooter ?? 'THANK YOU FOR NOT SANDBAGGING.'}</Text>
          </View>
        </View>
        <Svg width="100%" height={8} viewBox="0 0 336 8" preserveAspectRatio="none">
          <Path d={`M0 0${teeth}Z`} fill={colors.paper} />
        </Svg>
      </View>
    );
  }

  if (look === 'volt') {
    const isFoot = Boolean(data.activity);
    return (
      <View style={styles.voltCard}>
        <View style={styles.voltHead}>
          <View style={styles.markRow}>
            <Logo size={22} color={colors.voltInk} />
            <Text numberOfLines={1} style={styles.voltTitle}>{data.title.toUpperCase()}</Text>
          </View>
          {data.verdict ? (
            <View style={styles.voltStamp}>
              <Text numberOfLines={1} style={styles.voltStampText}>{data.verdict.stamp}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.voltHero}>
          <Text style={styles.voltBig}>{data.headline.value}</Text>
          <Text style={styles.voltUnit}>{data.headline.label}</Text>
        </View>
        {data.quip || data.verdict?.note ? <Text style={styles.voltQuip}>{data.quip ?? data.verdict?.note}</Text> : null}
        {rows.length && !isFoot ? (
          <View style={styles.voltRows}>
            {rows.map((line) => (
              <View key={line.name} style={styles.receiptRow}>
                <Text numberOfLines={1} style={styles.voltName}>{line.name}</Text>
                <Text style={styles.voltVal}>{line.value}</Text>
              </View>
            ))}
            {more > 0 ? <Text style={styles.voltMore}>+ {more} MORE</Text> : null}
          </View>
        ) : (
          <View style={styles.voltSplitRow}>
            {data.facts.map((fact) => (
              <View key={fact.label} style={styles.flex}>
                <Text style={styles.voltSplitVal}>{fact.value}</Text>
                <Text style={styles.voltMore}>{fact.label}</Text>
              </View>
            ))}
          </View>
        )}
      </View>
    );
  }

  if (look === 'bib') {
    const walk = data.activity === 'walk';
    const pin = <View style={styles.bibPin} />;
    return (
      <View style={styles.bibCard}>
        <View style={styles.bibHead}>
          {pin}
          <View style={styles.markRow}>
            <Logo size={20} color={colors.voltInk} />
            <Text style={styles.bibMark}>SANDBAG · {walk ? 'WALK BIB' : 'RUN BIB'}</Text>
          </View>
          {pin}
        </View>
        <View style={styles.bibBody}>
          <Row style={styles.bibTop}>
            <View style={styles.flex}>
              <View style={styles.voltHero}>
                <Text style={styles.bibBig}>{data.headline.value}</Text>
                <Text style={styles.bibUnit}>{data.headline.label}</Text>
              </View>
              {data.verdict ? <Text numberOfLines={1} style={styles.bibNote}>{data.verdict.note}</Text> : null}
            </View>
            {data.verdict ? (
              <View style={styles.bibStamp}>
                <Text numberOfLines={1} style={styles.bibStampText}>{data.verdict.stamp}</Text>
              </View>
            ) : null}
          </Row>
          <View style={styles.bibSplits}>
            {data.facts.map((fact) => (
              <View key={fact.label} style={styles.bibSplitBox}>
                <Text style={styles.bibSplitVal}>{fact.value}</Text>
                <Text style={styles.bibSplitLbl}>{fact.label}</Text>
              </View>
            ))}
          </View>
        </View>
      </View>
    );
  }

  if (look === 'pace') {
    const walk = data.activity === 'walk';
    const km = data.distanceKm ?? 0;
    const ratio = Math.max(0.18, Math.min(1, km / (walk ? 8 : 10)));
    const laps = Math.max(1, Math.round(km * 2.5));
    return (
      <View style={styles.paceCard}>
        <View style={styles.voltHead}>
          <View style={styles.markRow}>
            <Logo size={20} color={colors.volt} />
            <Text style={styles.paceKind}>{walk ? 'ON FOOT · WALK' : 'TRACK · RUN'}</Text>
          </View>
          {data.verdict ? (
            <View style={[styles.bodyStamp, { borderColor: colors.volt }]}>
              <Text numberOfLines={1} style={[styles.bodyStampText, { color: colors.volt }]}>{data.verdict.stamp}</Text>
            </View>
          ) : null}
        </View>
        <Row style={styles.paceMiddle}>
          <View style={styles.flex}>
            <View style={styles.voltHero}>
              <Text style={styles.paceBig}>{data.headline.value}</Text>
              <Text style={styles.paceUnit}>{data.headline.label}</Text>
            </View>
            {data.verdict ? <Text numberOfLines={2} style={styles.bodyNote}>{data.verdict.note}</Text> : null}
          </View>
          {walk ? (
            <Svg width={96} height={46} viewBox="0 0 96 46">
              <Path d="M6 36 C 24 8, 44 40, 62 16 C 74 4, 84 26, 90 12" stroke={colors.line} strokeWidth={3.5} strokeDasharray="5 4" fill="none" strokeLinecap="round" />
              <Path d="M6 36 C 24 8, 44 40, 62 16 C 74 4, 84 26, 90 12" stroke={colors.volt} strokeWidth={3.5} strokeDasharray={`${Math.round(110 * ratio)} 120`} fill="none" strokeLinecap="round" />
              <Circle cx={6} cy={36} r={3.5} fill={colors.volt} />
            </Svg>
          ) : (
            <View style={styles.trackWrap}>
              <Svg width={104} height={52} viewBox="0 0 104 52">
                <Rect x={4} y={4} width={96} height={44} rx={22} stroke={colors.line} strokeWidth={2.5} fill="none" />
                <Rect x={10} y={10} width={84} height={32} rx={16} stroke={colors.line} strokeWidth={1.5} strokeDasharray="4 4" fill="none" />
                <Rect x={4} y={4} width={96} height={44} rx={22} stroke={colors.volt} strokeWidth={3} strokeDasharray={`${Math.round(234 * ratio)} 260`} fill="none" strokeLinecap="round" />
              </Svg>
              <View style={styles.trackCenter} pointerEvents="none">
                <Text style={styles.trackLaps}>{laps}</Text>
                <Text style={styles.trackUnit}>{laps === 1 ? 'LAP' : 'LAPS'}</Text>
              </View>
            </View>
          )}
        </Row>
        <View style={styles.paceStats}>
          {data.facts.map((fact) => (
            <View key={fact.label} style={styles.flex}>
              <Text style={styles.paceStatVal}>{fact.value}</Text>
              <Text style={styles.paceStatLbl}>{fact.label}</Text>
            </View>
          ))}
        </View>
      </View>
    );
  }

  const accent = data.verdict ? verdictTone(data.verdict.tone) : colors.volt;
  return (
    <View style={styles.bodyCard}>
      <Row style={styles.bodyRow}>
        <View style={styles.bodyLeft}>
          <Text numberOfLines={1} style={styles.bodyTitle}>{data.title.toUpperCase()}</Text>
          {data.verdict ? (
            <View style={[styles.bodyStamp, { borderColor: accent }]}>
              <Text numberOfLines={1} style={[styles.bodyStampText, { color: accent }]}>{data.verdict.stamp}</Text>
            </View>
          ) : null}
          <Text style={styles.bodyBig}>{headlineLine(data)}</Text>
          {data.verdict ? <Text numberOfLines={2} style={styles.bodyNote}>{data.verdict.note}</Text> : null}
        </View>
        {data.load && Object.keys(data.load).length ? <BodyMap size={72} margins={0} levels={data.load} /> : null}
      </Row>
      {rows.length ? (
        <View style={styles.bodyRows}>
          {rows.map((line) => (
            <View key={line.name} style={styles.entry}>
              <Text numberOfLines={1} style={styles.entryName}>{line.name}</Text>
              <Muted style={styles.entryValue}>{line.value}</Muted>
            </View>
          ))}
          {more > 0 ? <Muted>+{more} more</Muted> : null}
        </View>
      ) : null}
    </View>
  );
}

const SUBTITLE: Record<PostView['kind'], string> = { workout: '', share: 'shared a workout · ', run: '' };

function Stat({ icon, count, label, color, onPress }: { icon: IconName; count: number; label: string; color?: string; onPress?: () => void }) {
  const content = (
    <>
      <Icon name={icon} size={18} color={color ?? colors.ink3} />
      <Text style={[styles.statText, color ? { color } : null]}>{count}</Text>
    </>
  );
  if (onPress) {
    return (
      <Pressable accessibilityRole="button" accessibilityLabel={`${count} ${label}`} hitSlop={8} onPress={onPress} style={({ pressed }) => [styles.stat, pressed && styles.pressed]}>
        {content}
      </Pressable>
    );
  }
  return (
    <View accessible accessibilityLabel={`${count} ${label}`} style={styles.stat}>
      {content}
    </View>
  );
}

export function PostCard({ post }: { post: PostView }) {
  const me = useSession((state) => state.me);
  const client = useQueryClient();
  // Only while someone is still waiting on a verdict. The post page has the rest.
  const called = post.kind === 'workout' && post.liveCalls > 0;
  const isPlan = post.kind === 'share';
  const mine = post.author.id === me?.id;
  const look = post.cardLook && (post.kind === 'workout' || post.kind === 'run') ? post.cardLook : null;
  const cardData = look ? postCardData(post, !mine) : null;

  const savePlan = useMutation({
    mutationFn: () => api.saveFromPost(post.id),
    onSuccess: (doc) => {
      useData.getState().mergeSaved(doc);
      feel.win();
      toast('Saved to your workouts. Your numbers load automatically.');
      return Promise.all([
        client.invalidateQueries({ queryKey: ['feed'] }),
        client.invalidateQueries({ queryKey: ['post', post.id] }),
      ]);
    },
    onError: (error) => toast(errorText(error)),
  });

  const planPreview = isPlan ? post.entries.slice(0, PREVIEW) : [];

  return (
    <Card style={called ? styles.called : undefined}>
      {/* Reactions sit below the link, not inside it: a button can't hold other buttons. */}
      <Pressable accessibilityRole="button" accessibilityLabel={`${post.author.displayName}: ${post.title}`} onPress={() => router.push(`/post/${post.id}`)} style={({ pressed }) => [styles.link, pressed && styles.pressed]}>
        <Row>
          <Avatar user={post.author} />
          <View style={styles.flex}>
            <Text style={styles.author}>{post.author.displayName}</Text>
            <Muted>{SUBTITLE[post.kind]}<Ago iso={post.createdAt} /></Muted>
          </View>
          {called ? <Stamp delay={300}><Text style={styles.stamp}>CALLED</Text></Stamp> : null}
          {isPlan ? (
            <View style={styles.planBadge}>
              <Text style={styles.planBadgeText}>WORKOUT PLAN</Text>
            </View>
          ) : null}
        </Row>
        {post.caption ? <Text style={styles.caption}>{post.caption}</Text> : null}
        {isPlan ? (
          <View style={styles.planBox}>
            <Row style={styles.top}>
              <View style={styles.content}>
                <Text style={styles.planTitle}>{post.title.toUpperCase()}</Text>
                <Muted>{plural(post.entries.length, 'exercise')} · template</Muted>
              </View>
              <MusclesWorked entries={post.entries} size={44} />
            </Row>
            <View style={styles.planList}>
              {planPreview.map((entry, idx) => (
                <View key={entry.id} style={styles.planRow}>
                  <Text style={styles.planNum}>{idx + 1}</Text>
                  <Text numberOfLines={1} style={styles.entryName}>{entry.name}</Text>
                  <Muted style={styles.entryValue}>{setsReps(entry) || '—'}</Muted>
                </View>
              ))}
              {post.entries.length > planPreview.length ? <Muted>+{post.entries.length - planPreview.length} more exercises</Muted> : null}
            </View>
          </View>
        ) : look && cardData ? (
          <FeedCardVisual data={cardData} look={look} seed={post.id} />
        ) : (
          <>
            {/* Only the title sits beside the body: the lifts keep the full width, or long numbers squeeze their names away. */}
            <Row style={styles.top}>
              <View style={styles.content}>
                <Text style={styles.title}>{post.title.toUpperCase()}</Text>
              </View>
              <MusclesWorked entries={post.entries} size={44} />
            </Row>
            <PostBody post={post} limit={PREVIEW} />
          </>
        )}
      </Pressable>
      {isPlan && !mine ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={post.savedByMe ? 'Already in your workouts' : `Save ${post.title} to your workouts`}
          disabled={post.savedByMe || savePlan.isPending}
          onPress={() => { feel.tap(); savePlan.mutate(); }}
          style={({ pressed }) => [
            styles.savePlanBtn,
            post.savedByMe && styles.savePlanDone,
            pressed && styles.pressed,
          ]}
        >
          {savePlan.isPending ? (
            <ActivityIndicator size="small" color={colors.voltInk} />
          ) : (
            <>
              <Icon name={post.savedByMe ? 'download' : 'plus'} size={16} color={post.savedByMe ? colors.volt : colors.voltInk} />
              <Text style={[styles.savePlanText, post.savedByMe && styles.savePlanTextDone]}>
                {post.savedByMe ? 'SAVED TO YOUR WORKOUTS' : 'SAVE WORKOUT PLAN'}
              </Text>
            </>
          )}
        </Pressable>
      ) : null}
      <PostActions
        post={post}
        right={(
          <>
            {post.kind === 'workout' || post.kind === 'run' ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Share card"
                hitSlop={8}
                onPress={() => router.push(`/card?postId=${post.id}${look ? `&look=${look}` : ''}`)}
                style={({ pressed }) => [styles.cardLink, pressed && styles.pressed]}
              >
                <Icon name="share" size={16} color={colors.volt} />
                <Text style={styles.cardLinkText}>Share</Text>
              </Pressable>
            ) : null}
            <Stat
              icon="reply"
              count={post.replyCount}
              label={post.replyCount === 1 ? 'reply' : 'replies'}
              onPress={() => router.push(`/post/${post.id}?action=reply`)}
            />
            {isPlan ? <Stat icon="download" count={post.saveCount} label="saved" /> : null}
            {post.kind === 'workout' ? (
              <Stat
                icon="bag"
                count={post.callCount}
                label={!mine ? 'call sandbag' : post.callCount === 1 ? 'call' : 'calls'}
                color={!mine ? colors.warn : undefined}
                onPress={() => router.push(`/post/${post.id}${!mine ? '?action=call' : ''}`)}
              />
            ) : null}
          </>
        )}
      />
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  link: { gap: space.sm },
  top: { alignItems: 'flex-start' },
  content: { flex: 1, gap: space.sm },
  pressed: { opacity: 0.75 },
  author: { fontFamily: fonts.bodyStrong, fontSize: 15, color: colors.ink },
  title: { fontFamily: fonts.display, fontSize: 28, lineHeight: 30, color: colors.ink },
  caption: { fontFamily: fonts.body, fontSize: 15, color: colors.ink },
  entries: { gap: space.xs },
  entry: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  // Grows into what the numbers leave, but never below a third, however long the numbers get.
  entryName: { flex: 1, minWidth: '33%', fontFamily: fonts.bodyStrong, fontSize: 14, color: colors.ink },
  entryValue: { flexShrink: 1, textAlign: 'right' },
  footer: { marginTop: space.xs },
  cardLink: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  cardLinkText: { fontFamily: fonts.label, fontSize: 14, letterSpacing: 0.5, color: colors.volt },
  run: { gap: space.sm },
  pace: { fontFamily: fonts.display, fontSize: 22, color: colors.volt },
  pb: { paddingHorizontal: space.sm, borderWidth: 2, borderColor: colors.volt, borderRadius: 4, fontFamily: fonts.display, fontSize: 15, lineHeight: 20, color: colors.volt },
  called: { borderColor: colors.warnLine, backgroundColor: colors.warnBg },
  stamp: { paddingHorizontal: space.sm, borderWidth: 2, borderColor: colors.warn, borderRadius: 4, fontFamily: fonts.display, fontSize: 17, lineHeight: 22, color: colors.warn },
  planBadge: { paddingHorizontal: space.sm, paddingVertical: 3, borderRadius: 999, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface2 },
  planBadgeText: { fontFamily: fonts.label, fontSize: 11, letterSpacing: 1, color: colors.volt },
  planBox: { padding: space.md, gap: space.sm, borderRadius: radius.md, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.line, backgroundColor: colors.surface2 },
  planTitle: { fontFamily: fonts.display, fontSize: 24, lineHeight: 26, color: colors.ink },
  planList: { gap: 6, paddingTop: space.xs, borderTopWidth: 1, borderColor: colors.line },
  planRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  planNum: { width: 18, fontFamily: fonts.label, fontSize: 12, color: colors.volt, fontVariant: ['tabular-nums'] },
  savePlanBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.xs, minHeight: 42, borderRadius: radius.md, backgroundColor: colors.volt },
  savePlanDone: { backgroundColor: colors.doneBg, borderWidth: 1, borderColor: colors.doneLine },
  savePlanText: { fontFamily: fonts.display, fontSize: 15, letterSpacing: 1, color: colors.voltInk },
  savePlanTextDone: { color: colors.volt },
  stat: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  statText: { fontFamily: fonts.label, fontSize: 15, color: colors.ink2 },

  markRow: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  receipt: { padding: space.md, gap: 4, backgroundColor: colors.paper, borderTopLeftRadius: radius.sm, borderTopRightRadius: radius.sm },
  receiptHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  receiptMark: { fontFamily: fonts.display, fontSize: 18, lineHeight: 20, color: colors.paperInk },
  receiptDate: { fontFamily: fonts.label, fontSize: 11, letterSpacing: 1, color: colors.paperInk },
  receiptTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, marginTop: 2 },
  receiptTitle: { flex: 1, fontFamily: fonts.display, fontSize: 22, lineHeight: 24, color: colors.paperInk },
  receiptStamp: { paddingHorizontal: 6, paddingVertical: 1, borderWidth: 1.5, borderColor: colors.paperInk, borderRadius: 3, transform: [{ rotate: '-2deg' }] },
  receiptStampText: { fontFamily: fonts.display, fontSize: 11, lineHeight: 14, letterSpacing: 0.5, color: colors.paperInk },
  receiptRule: { marginVertical: 4, borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: colors.paperInk },
  receiptRow: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
  receiptText: { flex: 1, fontFamily: fonts.label, fontSize: 13, letterSpacing: 0.4, color: colors.paperInk },
  receiptValue: { flexShrink: 1, fontFamily: fonts.label, fontSize: 13, letterSpacing: 0.4, color: colors.paperInk, fontVariant: ['tabular-nums'] },
  receiptMore: { fontFamily: fonts.label, fontSize: 11, letterSpacing: 0.8, color: colors.paperInk, opacity: 0.7 },
  receiptTotal: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginTop: 4, paddingTop: 6, borderTopWidth: 2.5, borderColor: colors.paperInk },
  receiptTotalLabel: { fontFamily: fonts.display, fontSize: 18, color: colors.paperInk },
  receiptTotalValue: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26, color: colors.paperInk, fontVariant: ['tabular-nums'] },
  receiptFooter: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, marginTop: 4 },
  barcode: { flexDirection: 'row', alignItems: 'flex-end', height: 14 },
  receiptFootText: { flex: 1, fontFamily: fonts.label, fontSize: 10, letterSpacing: 0.6, color: colors.paperInk, textAlign: 'right' },

  voltCard: { padding: space.md, gap: space.xs, borderRadius: radius.md, backgroundColor: colors.volt },
  voltHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  voltTitle: { flex: 1, fontFamily: fonts.display, fontSize: 22, lineHeight: 24, color: colors.voltInk },
  voltStamp: { paddingHorizontal: 6, paddingVertical: 1, borderWidth: 1.5, borderColor: colors.voltInk, borderRadius: 3 },
  voltStampText: { fontFamily: fonts.display, fontSize: 11, lineHeight: 14, letterSpacing: 0.5, color: colors.voltInk },
  voltHero: { flexDirection: 'row', alignItems: 'baseline', gap: space.sm },
  voltBig: { fontFamily: fonts.display, fontSize: 42, lineHeight: 46, color: colors.voltInk, fontVariant: ['tabular-nums'] },
  voltUnit: { fontFamily: fonts.label, fontSize: 13, letterSpacing: 1.5, color: colors.voltInk },
  voltQuip: { fontFamily: fonts.bodyStrong, fontSize: 13, lineHeight: 18, color: colors.voltInk },
  voltRows: { gap: 2, marginTop: space.xs, paddingTop: space.xs, borderTopWidth: 1.5, borderColor: colors.voltInk },
  voltName: { flex: 1, fontFamily: fonts.bodyStrong, fontSize: 13, color: colors.voltInk },
  voltVal: { fontFamily: fonts.bodyStrong, fontSize: 13, color: colors.voltInk, fontVariant: ['tabular-nums'] },
  voltMore: { fontFamily: fonts.label, fontSize: 11, letterSpacing: 0.8, color: colors.voltInk },
  voltSplitRow: { flexDirection: 'row', gap: space.md, marginTop: space.xs, paddingTop: space.xs, borderTopWidth: 1.5, borderColor: colors.voltInk },
  voltSplitVal: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26, color: colors.voltInk, fontVariant: ['tabular-nums'] },

  bibCard: { borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.paper },
  bibHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md, paddingVertical: space.xs, backgroundColor: colors.volt },
  bibPin: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.bg, borderWidth: 1, borderColor: colors.voltInk },
  bibMark: { fontFamily: fonts.display, fontSize: 14, lineHeight: 18, color: colors.voltInk, letterSpacing: 0.5 },
  bibBody: { padding: space.md, gap: space.sm },
  bibTop: { alignItems: 'center', gap: space.sm },
  bibBig: { fontFamily: fonts.display, fontSize: 42, lineHeight: 46, color: colors.paperInk, fontVariant: ['tabular-nums'] },
  bibUnit: { fontFamily: fonts.label, fontSize: 14, letterSpacing: 1.5, color: colors.paperInk },
  bibNote: { fontFamily: fonts.body, fontSize: 12, color: colors.paperInk, opacity: 0.78 },
  bibStamp: { paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1.5, borderColor: colors.paperInk, borderRadius: 3, transform: [{ rotate: '-2deg' }] },
  bibStampText: { fontFamily: fonts.display, fontSize: 11, lineHeight: 14, color: colors.paperInk },
  bibSplits: { flexDirection: 'row', gap: space.sm },
  bibSplitBox: { flex: 1, paddingVertical: 5, paddingHorizontal: space.sm, borderWidth: 1.5, borderColor: colors.paperInk, borderRadius: 6, alignItems: 'center' },
  bibSplitVal: { fontFamily: fonts.display, fontSize: 19, lineHeight: 22, color: colors.paperInk, fontVariant: ['tabular-nums'] },
  bibSplitLbl: { fontFamily: fonts.label, fontSize: 10, letterSpacing: 0.8, color: colors.paperInk },

  bodyCard: { padding: space.md, gap: space.sm, borderRadius: radius.md, backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.line },
  bodyRow: { alignItems: 'center', gap: space.md },
  bodyLeft: { flex: 1, gap: 4 },
  bodyTitle: { fontFamily: fonts.display, fontSize: 24, lineHeight: 26, color: colors.ink },
  bodyStamp: { alignSelf: 'flex-start', paddingHorizontal: 6, paddingVertical: 1, borderWidth: 1.5, borderRadius: 3 },
  bodyStampText: { fontFamily: fonts.display, fontSize: 11, lineHeight: 14, letterSpacing: 0.5 },
  bodyBig: { fontFamily: fonts.display, fontSize: 28, lineHeight: 32, color: colors.volt, fontVariant: ['tabular-nums'] },
  bodyNote: { fontFamily: fonts.body, fontSize: 13, lineHeight: 17, color: colors.ink2 },
  bodyRows: { gap: 3, paddingTop: space.xs, borderTopWidth: 1, borderColor: colors.line },

  paceCard: { padding: space.md, gap: space.sm, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.surface2 },
  paceKind: { fontFamily: fonts.label, fontSize: 11, letterSpacing: 1.5, color: colors.volt },
  paceMiddle: { alignItems: 'center', gap: space.md },
  paceBig: { fontFamily: fonts.display, fontSize: 42, lineHeight: 46, color: colors.ink, fontVariant: ['tabular-nums'] },
  paceUnit: { fontFamily: fonts.display, fontSize: 20, lineHeight: 24, color: colors.volt },
  paceStats: { flexDirection: 'row', gap: space.md, paddingTop: space.xs, borderTopWidth: 1, borderColor: colors.line },
  paceStatVal: { fontFamily: fonts.display, fontSize: 22, lineHeight: 26, color: colors.volt, fontVariant: ['tabular-nums'] },
  paceStatLbl: { fontFamily: fonts.label, fontSize: 10, letterSpacing: 1, color: colors.ink3 },
  trackWrap: { width: 104, height: 52, alignItems: 'center', justifyContent: 'center' },
  trackCenter: { position: 'absolute', flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  trackLaps: { fontFamily: fonts.display, fontSize: 17, lineHeight: 20, color: colors.ink, fontVariant: ['tabular-nums'] },
  trackUnit: { fontFamily: fonts.label, fontSize: 9, letterSpacing: 0.8, color: colors.ink3 },
});

