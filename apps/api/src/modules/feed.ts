import {
  CALL_DAYS, CALL_POINTS, CALLABLE_DAYS, bestSet, createCallSchema, createPostSchema, createReplySchema, DAY_MS, exerciseKey, LIVE_CALLS, MAX_OPEN_CALLS, newPbOf, reactSchema, sortReactions,
  runHeadline, savedExercisesOf, voice, type CallView, type CreatePost, type Entry, type PostRef, type PostView, type Reaction, type ReactionGroup, type ReplyView, type SavedWorkout,
} from '@sandbag/shared';
import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, lt, or, sql, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import type { FastifyInstance } from 'fastify';
import type { Db, DbOrTx } from '../db/client';
import { loggedWorkouts, postReactions, postReplies, posts, postSaves, replyReactions, runs, sandbagCalls, savedWorkouts, syncSeq, users } from '../db/schema';
import { badRequest, conflict, forbidden, notFound } from '../errors';
import { requireUser, toPublic } from './auth';
import { expireCalls } from './calls';
import { friendIds } from './friends';
import { notify, notifyReaction } from './notifications';

const FEED_PAGE = 30;
// Each of these notifies someone, so a friend can't turn them into a flood.
const WRITE_LIMIT = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };
const UUID = /^[0-9a-f-]{36}$/i;

type Post = typeof posts.$inferSelect;
type PostContent = Pick<typeof posts.$inferInsert, 'kind' | 'title' | 'showWeights' | 'entries' | 'run' | 'cardLook' | 'loggedWorkoutId' | 'runId'>;

/**
 * What a post holds. A run is copied from what was synced, never taken from the request, so what the crew
 * sees is what was logged, and the PB mark is worked out here against every other run of yours.
 */
async function contentOf(db: DbOrTx, userId: string, input: CreatePost): Promise<PostContent> {
  if (input.kind === 'share') return { kind: 'share', title: input.title, showWeights: input.showWeights, entries: input.entries, run: null, cardLook: null };
  if (input.kind === 'workout') {
    const loggedWorkoutId = input.loggedWorkoutId ?? null;
    if (loggedWorkoutId) {
      const [session] = await db.select({ id: loggedWorkouts.id }).from(loggedWorkouts)
        .where(and(eq(loggedWorkouts.ownerId, userId), eq(loggedWorkouts.id, loggedWorkoutId), eq(loggedWorkouts.deleted, false)));
      if (!session) throw badRequest('That session isn’t synced yet, or it’s been deleted');
    }
    return { kind: 'workout', title: input.title, showWeights: input.showWeights, entries: input.entries, run: null, cardLook: input.cardLook ?? null, loggedWorkoutId };
  }
  const own = await db.select().from(runs).where(and(eq(runs.ownerId, userId), eq(runs.deleted, false)));
  const run = own.find((item) => item.id === input.runId);
  if (!run) throw badRequest('That run isn’t synced yet, or it’s been deleted');
  const pb = newPbOf(run, own.filter((item) => item.id !== run.id));
  return {
    kind: 'run',
    title: runHeadline(run),
    // Nothing on a run is hidden.
    showWeights: true,
    entries: [],
    run: { date: run.date, activity: run.activity, distanceKm: run.distanceKm, seconds: run.seconds, newPb: pb?.name ?? null },
    cardLook: input.cardLook ?? null,
    runId: run.id,
  };
}

/** Weights are removed here, on the server, so "hide my weights" can't leak. */
function visibleEntries(post: Post, viewerId: string): Entry[] {
  if (post.showWeights || post.authorId === viewerId) return post.entries;
  return post.entries.map(({ includesEquipment: _hidden, ...entry }) => ({ ...entry, weight: null, note: '' }));
}

function canSee(post: Post, viewerId: string, friends: string[]): boolean {
  if (post.authorId === viewerId) return true;
  if (!friends.includes(post.authorId)) return false;
  return !post.recipientIds?.length || post.recipientIds.includes(viewerId);
}

async function loadVisiblePost(db: DbOrTx, postId: string, viewerId: string): Promise<Post> {
  if (!UUID.test(postId)) throw notFound();
  const [post] = await db.select().from(posts).where(eq(posts.id, postId));
  // Same answer as a missing post, so ids can't be probed.
  if (!post || !canSee(post, viewerId, await friendIds(db, viewerId))) throw notFound();
  return post;
}

/** Calls as the viewer may see them: the number stays hidden if the post hid it, except from the one called. */
async function callViews(db: DbOrTx, where: SQL | undefined, viewerId: string, limit: number): Promise<CallView[]> {
  const caller = alias(users, 'caller');
  const target = alias(users, 'target');
  const rows = await db.select({ call: sandbagCalls, caller, target }).from(sandbagCalls)
    .innerJoin(caller, eq(caller.id, sandbagCalls.callerId))
    .innerJoin(target, eq(target.id, sandbagCalls.targetId))
    .where(where)
    .orderBy(desc(sandbagCalls.createdAt))
    .limit(limit);
  return rows.map((row) => {
    const side = row.call.callerId === viewerId ? 'caller' : row.call.targetId === viewerId ? 'target' : null;
    return {
      id: row.call.id,
      caller: toPublic(row.caller),
      target: toPublic(row.target),
      exercise: row.call.exercise,
      targetWeight: row.call.weightsHidden && row.call.targetId !== viewerId ? null : row.call.targetWeight,
      targetReps: row.call.targetReps,
      line: row.call.line,
      status: row.call.status,
      deadlineAt: LIVE_CALLS.includes(row.call.status) ? row.call.deadlineAt.toISOString() : null,
      resolvedAt: row.call.resolvedAt ? row.call.resolvedAt.toISOString() : null,
      settledBy: row.call.targetId === viewerId ? row.call.settledBy : null,
      points: side ? CALL_POINTS[row.call.status][side] : 0,
      createdAt: row.call.createdAt.toISOString(),
    };
  });
}

/** Who reacted with what, grouped per post or reply and in the order of the picker. */
function groupReactions(rows: { key: string; emoji: Reaction; user: typeof users.$inferSelect }[], viewerId: string): Map<string, ReactionGroup[]> {
  const byKey = new Map<string, ReactionGroup[]>();
  for (const { key, emoji, user } of rows) {
    const groups = byKey.get(key) ?? [];
    const group = groups.find((item) => item.emoji === emoji) ?? (groups[groups.push({ emoji, byMe: false, users: [] }) - 1])!;
    group.users.push(toPublic(user));
    if (user.id === viewerId) group.byMe = true;
    byKey.set(key, groups);
  }
  return new Map([...byKey].map(([key, groups]) => [key, sortReactions(groups)]));
}

async function toViews(db: DbOrTx, rows: Post[], viewerId: string): Promise<PostView[]> {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const saveCounts = await db.select({ postId: postSaves.postId, total: sql<number>`count(*)::int` }).from(postSaves).where(inArray(postSaves.postId, ids)).groupBy(postSaves.postId);
  const saves = new Map(saveCounts.map((row) => [row.postId, row.total]));
  const reacted = await db.select({ postId: postReactions.postId, emoji: postReactions.emoji, user: users }).from(postReactions)
    .innerJoin(users, eq(users.id, postReactions.userId))
    .where(inArray(postReactions.postId, ids))
    .orderBy(postReactions.createdAt);
  const reactions = groupReactions(reacted.map((row) => ({ key: row.postId, emoji: row.emoji, user: row.user })), viewerId);
  const replyCounts = await db.select({ postId: postReplies.postId, total: sql<number>`count(*)::int` }).from(postReplies).where(inArray(postReplies.postId, ids)).groupBy(postReplies.postId);
  const callCounts = await db.select({
    postId: sandbagCalls.postId,
    total: sql<number>`count(*)::int`,
    live: sql<number>`(count(*) filter (where ${inArray(sandbagCalls.status, LIVE_CALLS)}))::int`,
  }).from(sandbagCalls).where(inArray(sandbagCalls.postId, ids)).groupBy(sandbagCalls.postId);
  const mySaves = await db.select({ postId: postSaves.postId }).from(postSaves).where(and(inArray(postSaves.postId, ids), eq(postSaves.userId, viewerId)));
  const authors = await db.select().from(users).where(inArray(users.id, rows.map((row) => row.authorId)));
  const authorById = new Map(authors.map((author) => [author.id, author]));
  const replyMap = new Map(replyCounts.map((row) => [row.postId, row.total]));
  const callMap = new Map(callCounts.map((row) => [row.postId, row]));
  const mySaveSet = new Set(mySaves.map((row) => row.postId));
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    author: toPublic(authorById.get(row.authorId)!),
    title: row.title,
    caption: row.caption,
    showWeights: row.showWeights,
    entries: visibleEntries(row, viewerId),
    run: row.run,
    cardLook: row.cardLook ?? null,
    createdAt: row.createdAt.toISOString(),
    reactions: reactions.get(row.id) ?? [],
    replyCount: replyMap.get(row.id) ?? 0,
    callCount: callMap.get(row.id)?.total ?? 0,
    liveCalls: callMap.get(row.id)?.live ?? 0,
    saveCount: saves.get(row.id) ?? 0,
    savedByMe: mySaveSet.has(row.id),
  }));
}

export function feedRoutes(app: FastifyInstance, db: Db): void {
  app.get<{ Querystring: { before?: string } }>('/feed', async (request): Promise<PostView[]> => {
    const user = await requireUser(db, request);
    // So a call that ran out doesn't keep its post marked.
    await expireCalls(db);
    const friends = await friendIds(db, user.id);
    const before = request.query.before ? new Date(request.query.before) : null;
    if (before && Number.isNaN(before.getTime())) throw badRequest('Bad date');
    const rows = await db.select().from(posts)
      .where(and(
        inArray(posts.authorId, [user.id, ...friends]),
        or(
          eq(posts.authorId, user.id),
          sql`${posts.recipientIds} is null`,
          sql`${user.id}::uuid = any(${posts.recipientIds})`,
        ),
        before ? lt(posts.createdAt, before) : undefined,
      ))
      .orderBy(desc(posts.createdAt))
      .limit(FEED_PAGE);
    return toViews(db, rows, user.id);
  });

  app.post('/posts', WRITE_LIMIT, async (request, reply): Promise<PostView> => {
    const user = await requireUser(db, request);
    const input = createPostSchema.parse(request.body);
    const friends = await friendIds(db, user.id);
    if (input.recipientIds.some((id) => !friends.includes(id))) throw badRequest('You can only share with your crew');
    const [post] = await db.insert(posts).values({
      id: input.id,
      authorId: user.id,
      ...(await contentOf(db, user.id, input)),
      caption: input.caption,
      recipientIds: input.recipientIds.length ? input.recipientIds : null,
    }).onConflictDoNothing({ target: posts.id }).returning();
    if (post) reply.code(201);
    const [existing] = post ? [post] : await db.select().from(posts).where(and(eq(posts.id, input.id), eq(posts.authorId, user.id)));
    if (!existing) throw conflict('That post id is taken');
    const [view] = await toViews(db, [existing], user.id);
    return view!;
  });

  // Your own posts about one session or run, newest first, so the app can say you've already shown it.
  app.get<{ Querystring: { loggedWorkoutId?: string; runId?: string } }>('/posts', async (request): Promise<PostRef[]> => {
    const user = await requireUser(db, request);
    const { loggedWorkoutId, runId } = request.query;
    if (!loggedWorkoutId === !runId) throw badRequest('Ask about one session or one run');
    const about = loggedWorkoutId ? eq(posts.loggedWorkoutId, loggedWorkoutId) : eq(posts.runId, runId!);
    const rows = await db.select({ id: posts.id, createdAt: posts.createdAt }).from(posts)
      .where(and(eq(posts.authorId, user.id), about))
      .orderBy(desc(posts.createdAt));
    return rows.map((row) => ({ id: row.id, createdAt: row.createdAt.toISOString() }));
  });

  app.get<{ Params: { id: string } }>('/posts/:id', async (request): Promise<PostView & { replies: ReplyView[]; calls: CallView[] }> => {
    const user = await requireUser(db, request);
    const post = await loadVisiblePost(db, request.params.id, user.id);
    await expireCalls(db);
    const [view] = await toViews(db, [post], user.id);
    // Anyone who can see the post sees its calls, the same as its replies.
    const calls = await callViews(db, eq(sandbagCalls.postId, post.id), user.id, 50);
    const rows = await db.select({ reply: postReplies, author: users }).from(postReplies)
      .innerJoin(users, eq(users.id, postReplies.authorId))
      .where(eq(postReplies.postId, post.id))
      .orderBy(postReplies.createdAt);
    const reacted = rows.length ? await db.select({ replyId: replyReactions.replyId, emoji: replyReactions.emoji, user: users }).from(replyReactions)
      .innerJoin(users, eq(users.id, replyReactions.userId))
      .where(inArray(replyReactions.replyId, rows.map(({ reply }) => reply.id)))
      .orderBy(replyReactions.createdAt) : [];
    const reactions = groupReactions(reacted.map((row) => ({ key: row.replyId, emoji: row.emoji, user: row.user })), user.id);
    return {
      ...view!,
      calls,
      replies: rows.map(({ reply, author }) => ({
        id: reply.id, author: toPublic(author), text: reply.text, createdAt: reply.createdAt.toISOString(), reactions: reactions.get(reply.id) ?? [],
      })),
    };
  });

  app.delete<{ Params: { id: string } }>('/posts/:id', async (request, reply) => {
    const user = await requireUser(db, request);
    const post = await loadVisiblePost(db, request.params.id, user.id);
    if (post.authorId !== user.id) throw forbidden();
    await db.delete(posts).where(eq(posts.id, post.id));
    reply.code(204);
  });

  // One reaction each: reacting again with another emoji changes yours.
  app.put<{ Params: { id: string } }>('/posts/:id/reaction', WRITE_LIMIT, async (request, reply) => {
    const user = await requireUser(db, request);
    const post = await loadVisiblePost(db, request.params.id, user.id);
    const { emoji } = reactSchema.parse(request.body);
    await db.transaction(async (tx) => {
      await tx.insert(postReactions).values({ postId: post.id, userId: user.id, emoji })
        .onConflictDoUpdate({ target: [postReactions.postId, postReactions.userId], set: { emoji } });
      await notifyReaction(tx, { id: post.authorId }, user, emoji, { body: `to your post “${post.title}”`, route: `post/${post.id}` });
    });
    reply.code(204);
  });

  app.delete<{ Params: { id: string } }>('/posts/:id/reaction', async (request, reply) => {
    const user = await requireUser(db, request);
    if (!UUID.test(request.params.id)) throw notFound();
    await db.delete(postReactions).where(and(eq(postReactions.postId, request.params.id), eq(postReactions.userId, user.id)));
    reply.code(204);
  });

  // A reply is only as visible as its post.
  const loadVisibleReply = async (postId: string, replyId: string, userId: string) => {
    const post = await loadVisiblePost(db, postId, userId);
    if (!UUID.test(replyId)) throw notFound();
    const [found] = await db.select({ id: postReplies.id, postId: postReplies.postId, authorId: postReplies.authorId, text: postReplies.text }).from(postReplies).where(and(eq(postReplies.id, replyId), eq(postReplies.postId, post.id)));
    if (!found) throw notFound();
    return found;
  };

  app.put<{ Params: { id: string; replyId: string } }>('/posts/:id/replies/:replyId/reaction', WRITE_LIMIT, async (request, reply) => {
    const user = await requireUser(db, request);
    const found = await loadVisibleReply(request.params.id, request.params.replyId, user.id);
    const { emoji } = reactSchema.parse(request.body);
    await db.transaction(async (tx) => {
      await tx.insert(replyReactions).values({ replyId: found.id, userId: user.id, emoji })
        .onConflictDoUpdate({ target: [replyReactions.replyId, replyReactions.userId], set: { emoji } });
      await notifyReaction(tx, { id: found.authorId }, user, emoji, { body: `to your reply “${found.text}”`, route: `post/${found.postId}` });
    });
    reply.code(204);
  });

  app.delete<{ Params: { id: string; replyId: string } }>('/posts/:id/replies/:replyId/reaction', async (request, reply) => {
    const user = await requireUser(db, request);
    const found = await loadVisibleReply(request.params.id, request.params.replyId, user.id);
    await db.delete(replyReactions).where(and(eq(replyReactions.replyId, found.id), eq(replyReactions.userId, user.id)));
    reply.code(204);
  });

  app.post<{ Params: { id: string } }>('/posts/:id/replies', WRITE_LIMIT, async (request, reply) => {
    const user = await requireUser(db, request);
    const post = await loadVisiblePost(db, request.params.id, user.id);
    const { text } = createReplySchema.parse(request.body);
    await db.transaction(async (tx) => {
      await tx.insert(postReplies).values({ postId: post.id, authorId: user.id, text });
      if (post.authorId !== user.id) {
        await notify(tx, post.authorId, { kind: 'reply', title: `${user.displayName} replied`, body: text, route: `post/${post.id}` });
      }
    });
    reply.code(201);
    return {};
  });

  // Saves a friend's shared workout into your own, with no weights: their numbers
  // came from their machines, so yours load from your own history.
  app.post<{ Params: { id: string } }>('/posts/:id/save', WRITE_LIMIT, async (request): Promise<SavedWorkout> => {
    const user = await requireUser(db, request);
    const post = await loadVisiblePost(db, request.params.id, user.id);
    if (post.kind !== 'share') throw badRequest('Only shared workouts can be saved');
    if (post.authorId === user.id) throw badRequest('That’s already yours');
    return db.transaction(async (tx) => {
      const [fresh] = await tx.insert(postSaves).values({ postId: post.id, userId: user.id }).onConflictDoNothing().returning();
      if (!fresh) throw conflict('You’ve already saved this one');
      const [author] = await tx.select().from(users).where(eq(users.id, post.authorId));
      const [{ position } = { position: 0 }] = await tx
        .select({ position: sql<number>`coalesce(max(${savedWorkouts.position}) + 1, 0)::int` })
        .from(savedWorkouts)
        .where(eq(savedWorkouts.ownerId, user.id));
      const doc: SavedWorkout = {
        id: randomUUID(),
        name: post.title.slice(0, 40),
        position,
        exercises: savedExercisesOf(post.entries),
        savedFrom: author?.displayName ?? null,
        updatedAt: Date.now(),
        deleted: false,
      };
      await tx.insert(savedWorkouts).values({ ...doc, ownerId: user.id, seq: sql<number>`nextval(${syncSeq.seqName})` });
      await notify(tx, post.authorId, { kind: 'saved', title: 'Workout saved', body: voice.workoutSaved(user.displayName, post.title), route: `post/${post.id}` });
      return doc;
    });
  });

  app.post<{ Params: { id: string } }>('/posts/:id/calls', WRITE_LIMIT, async (request, reply) => {
    const user = await requireUser(db, request);
    const post = await loadVisiblePost(db, request.params.id, user.id);
    if (post.authorId === user.id) throw badRequest('Calling yourself out is just therapy');
    if (Date.now() - post.createdAt.getTime() > CALLABLE_DAYS * DAY_MS) throw badRequest('That workout’s too old to call. Catch them on a fresh one.');
    const input = createCallSchema.parse(request.body);
    const key = exerciseKey(input.exercise);
    // The best of that lift in the post, so a lighter warm-up entry can't be the one to beat.
    const [{ entry, best } = {}] = post.entries
      .flatMap((item) => {
        const set = exerciseKey(item.name) === key ? bestSet(item) : null;
        return set ? [{ entry: item, best: set }] : [];
      })
      .sort((a, b) => b.best.max - a.best.max);
    if (!entry || !best) throw badRequest('That lift isn’t in this workout');

    await expireCalls(db);
    const [{ out } = { out: 0 }] = await db.select({ out: sql<number>`count(*)::int` }).from(sandbagCalls)
      .where(and(eq(sandbagCalls.callerId, user.id), eq(sandbagCalls.status, 'open')));
    if (out >= MAX_OPEN_CALLS) throw conflict(`You’ve got ${MAX_OPEN_CALLS} calls out already. Let one land first.`);
    const [taken] = await db.select({ id: sandbagCalls.id }).from(sandbagCalls).where(and(
      eq(sandbagCalls.exerciseKey, key),
      // One live call per lift, so nobody gets piled on, and one call per lift per post, ever.
      or(and(eq(sandbagCalls.targetId, post.authorId), inArray(sandbagCalls.status, LIVE_CALLS)), eq(sandbagCalls.postId, post.id)),
    )).limit(1);
    if (taken) throw conflict('Someone already called this lift. Wait for the verdict.');

    const now = Date.now();
    const [call] = await db.insert(sandbagCalls).values({
      callerId: user.id,
      targetId: post.authorId,
      postId: post.id,
      exercise: entry.name,
      exerciseKey: key,
      // The weight and reps of one real set, so the target is a set they actually did.
      targetWeight: best.weight,
      targetReps: best.reps,
      targetMax: best.max,
      weightsHidden: !post.showWeights,
      line: input.line,
      createdAt: new Date(now),
      deadlineAt: new Date(now + CALL_DAYS * DAY_MS),
    }).returning({ id: sandbagCalls.id });
    await notify(db, post.authorId, { kind: 'call', title: `${user.displayName} called sandbag`, body: `On your ${entry.name}. “${input.line}”`, route: 'train' });
    reply.code(201);
    // An insert without a conflict clause always returns its row.
    return { id: call!.id };
  });

  app.get('/calls', async (request): Promise<CallView[]> => {
    const user = await requireUser(db, request);
    await expireCalls(db);
    return callViews(db, or(eq(sandbagCalls.targetId, user.id), eq(sandbagCalls.callerId, user.id)), user.id, 50);
  });
}
