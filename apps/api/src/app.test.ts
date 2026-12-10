import { PGlite } from '@electric-sql/pglite';
import { addDays, mondayOf, type ApiKeyView, type AuthResponse, type CallView, type NotificationView, type TrophyView, type Entry, type InviteSummary, type DataExport, type LoggedWorkout, type Me, type PostRef, type PostView, type RankingRow, type Run, type SyncResponse } from '@sandbag/shared';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { announceWrapped, wrappedMonthFor } from './modules/wrapped';
import { deliverPending, type PushMessage, type WebPushTarget } from './modules/push';
import type { Db } from './db/client';
import * as schema from './db/schema';

const BOOTSTRAP = 'founder-invite-code-long-enough';
const WEB_KEY = 'web-push-public-key';
let app: FastifyInstance;
let db: ReturnType<typeof drizzle<typeof schema>>;

beforeEach(async () => {
  db = drizzle(new PGlite(), { schema });
  await migrate(db, { migrationsFolder: fileURLToPath(new URL('../migrations', import.meta.url)) });
  app = await buildApp(db as unknown as Db, { bootstrapInviteCode: BOOTSTRAP, webPushPublicKey: WEB_KEY });
});

async function call<T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, token?: string, body?: unknown): Promise<{ status: number; body: T }> {
  const response = await app.inject({
    method, url,
    ...(body === undefined ? {} : { payload: body as object }),
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
  return { status: response.statusCode, body: (response.body ? JSON.parse(response.body) : undefined) as T };
}

async function register(username: string, inviteCode: string): Promise<AuthResponse> {
  const result = await call<AuthResponse>('POST', '/auth/register', undefined, { username, displayName: username, password: 'correct horse battery', inviteCode });
  expect(result.status).toBe(201);
  return result.body;
}

/** Joined through the crew, then left it: everyone who joins starts inside. */
async function outsider(inviteCode: string): Promise<AuthResponse> {
  const user = await register('outsider', inviteCode);
  for (const friend of (await call<{ id: string }[]>('GET', '/friends', user.token)).body) await call('DELETE', `/friends/${friend.id}`, user.token);
  return user;
}

async function crew(): Promise<{ founder: AuthResponse; friend: AuthResponse }> {
  const founder = await register('founder', BOOTSTRAP);
  const friend = await register('friend', founder.user.inviteCode);
  return { founder, friend };
}

const entry = (name: string, weight: number | null, extra: Partial<Entry> = {}): Entry => ({
  id: `${name.replace(/\W/g, '')}-1`, name, kind: 'strength', sets: 3, reps: 8, weight, perSide: false, rpe: 8, minutes: null, note: '', ...extra,
});

const todayIso = () => new Date().toISOString().slice(0, 10);

const logged = (id: string, entries: Entry[], extra: Partial<LoggedWorkout> = {}): LoggedWorkout => ({
  id, date: new Date().toISOString().slice(0, 10), title: 'Upper', savedWorkoutId: null, entries, updatedAt: Date.now(), deleted: false, ...extra,
});

const sync = (token: string, cursor: number, loggedWorkouts: LoggedWorkout[] = [], runs: Run[] = []) =>
  call<SyncResponse>('POST', '/sync', token, { cursor, loggedWorkouts, savedWorkouts: [], runs });

const ran = (id: string, distanceKm: number, minutes: number, extra: Partial<Run> = {}): Run => ({
  id, date: todayIso(), activity: 'run', distanceKm, seconds: minutes * 60, note: '', updatedAt: Date.now(), deleted: false, ...extra,
});

const post = (token: string, overrides: Record<string, unknown> = {}) =>
  call<PostView>('POST', '/posts', token, { id: randomUUID(), kind: 'workout', title: 'Upper', caption: '', showWeights: true, entries: [entry('Lat pulldown', 86)], recipientIds: [], ...overrides });

describe('registration is invite-only', () => {
  it('rejects a missing or wrong code', async () => {
    const result = await call('POST', '/auth/register', undefined, { username: 'stranger', displayName: 'S', password: 'correct horse battery', inviteCode: 'nope' });
    expect(result.status).toBe(400);
  });

  it('only lets the bootstrap code work once', async () => {
    await register('founder', BOOTSTRAP);
    const second = await call('POST', '/auth/register', undefined, { username: 'second', displayName: 'S', password: 'correct horse battery', inviteCode: BOOTSTRAP });
    expect(second.status).toBe(400);
  });

  it('never returns the password hash', async () => {
    const founder = await register('founder', BOOTSTRAP);
    expect(JSON.stringify(founder)).not.toContain('argon2');
    const me = await call('GET', '/me', founder.token);
    expect(JSON.stringify(me.body)).not.toContain('argon2');
  });
});

describe('auth', () => {
  it('requires a valid token and ends it on logout', async () => {
    const founder = await register('founder', BOOTSTRAP);
    expect((await call('GET', '/me')).status).toBe(401);
    expect((await call('GET', '/me', 'wrong')).status).toBe(401);
    expect((await call('GET', '/me', founder.token)).status).toBe(200);
    await call('POST', '/auth/logout', founder.token);
    expect((await call('GET', '/me', founder.token)).status).toBe(401);
  });

  it('gives the same error for a wrong password and an unknown user', async () => {
    await register('founder', BOOTSTRAP);
    const wrong = await call<{ error: string }>('POST', '/auth/login', undefined, { username: 'founder', password: 'wrong password here' });
    const unknown = await call<{ error: string }>('POST', '/auth/login', undefined, { username: 'nobody', password: 'wrong password here' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error).toBe(unknown.body.error);
  });
});

describe('invites', () => {
  it('counts real joins, befriends both sides, and ignores adding existing users', async () => {
    const { founder, friend } = await crew();
    await register('third', founder.user.inviteCode);
    const outsider = await register('outsider', friend.user.inviteCode);
    await call('POST', '/friends', outsider.token, { inviteCode: founder.user.inviteCode });

    const summary = await call<InviteSummary>('GET', '/invites', founder.token);
    expect(summary.body.joined).toBe(2);
    expect(summary.body.nextGoal).toEqual({ count: 3, name: 'Recruiter' });
    const friends = await call<unknown[]>('GET', '/friends', founder.token);
    expect(friends.body).toHaveLength(3);
  });

  it('puts someone who joins with a code in the whole crew of whoever invited them', async () => {
    const { founder, friend } = await crew();
    const third = await register('third', founder.user.inviteCode);
    const fourth = await register('fourth', third.user.inviteCode);

    const names = async (token: string) => (await call<{ username: string }[]>('GET', '/friends', token)).body.map((user) => user.username).sort();
    expect(await names(third.token)).toEqual(['founder', 'fourth', 'friend']);
    expect(await names(fourth.token)).toEqual(['founder', 'friend', 'third']);
    expect(await names(friend.token)).toEqual(['founder', 'fourth', 'third']);
  });
});

describe('nudges', () => {
  it('reaches a friend once a day, and nobody else', async () => {
    const { founder, friend } = await crew();
    const stranger = await register('stranger', founder.user.inviteCode);
    await call('DELETE', `/friends/${stranger.user.id}`, founder.token);

    expect((await call('POST', `/friends/${friend.user.id}/nudge`, founder.token)).status).toBe(204);
    expect((await call('POST', `/friends/${friend.user.id}/nudge`, founder.token)).status).toBe(409);
    // Each direction has its own day.
    expect((await call('POST', `/friends/${founder.user.id}/nudge`, friend.token)).status).toBe(204);
    expect((await call('POST', `/friends/${stranger.user.id}/nudge`, founder.token)).status).toBe(404);

    const news = await call<NotificationView[]>('GET', '/notifications', friend.token);
    expect(news.body.filter((item) => item.kind === 'nudge')).toHaveLength(1);
  });
});

describe('sync', () => {
  it('round-trips and only returns what is new', async () => {
    const { founder } = await crew();
    const first = await sync(founder.token, 0, [logged('w1', [entry('Row', 90)])]);
    expect(first.body.loggedWorkouts.map((doc) => doc.id)).toEqual(['w1']);
    const second = await sync(founder.token, first.body.cursor);
    expect(second.body.loggedWorkouts).toEqual([]);
  });

  it('keeps the newest write and sends a stale writer the winner', async () => {
    const { founder } = await crew();
    const { body } = await sync(founder.token, 0, [logged('w1', [entry('Row', 90)], { updatedAt: 2000, title: 'New' })]);
    const stale = await sync(founder.token, body.cursor, [logged('w1', [entry('Row', 50)], { updatedAt: 1000, title: 'Old' })]);
    expect(stale.body.loggedWorkouts[0]?.title).toBe('New');
  });

  it('keeps each person’s documents separate, even with the same id', async () => {
    const { founder, friend } = await crew();
    await sync(founder.token, 0, [logged('same', [entry('Row', 90)], { title: 'Mine' })]);
    const theirs = await sync(friend.token, 0, [logged('same', [entry('Row', 40)], { title: 'Theirs' })]);
    expect(theirs.body.loggedWorkouts.map((doc) => doc.title)).toEqual(['Theirs']);
  });

  it('rejects timestamps from far in the future', async () => {
    const { founder } = await crew();
    const result = await sync(founder.token, 0, [logged('w1', [], { updatedAt: Date.now() + 3 * 86_400_000 })]);
    expect(result.status).toBe(400);
  });
});

describe('runs', () => {
  it('sync on their own, newest write winning, and only what is new comes back', async () => {
    const { founder } = await crew();
    const first = await sync(founder.token, 0, [], [ran('r1', 5, 25, { updatedAt: 2000 })]);
    expect(first.body.runs.map((run) => run.id)).toEqual(['r1']);
    expect(first.body.loggedWorkouts).toEqual([]);
    const stale = await sync(founder.token, first.body.cursor, [], [ran('r1', 3, 25, { updatedAt: 1000 })]);
    expect(stale.body.runs[0]?.distanceKm).toBe(5);
    expect((await sync(founder.token, stale.body.cursor)).body.runs).toEqual([]);
  });

  it('still syncs an app from before runs', async () => {
    const { founder } = await crew();
    const result = await call<SyncResponse>('POST', '/sync', founder.token, { cursor: 0, loggedWorkouts: [logged('w1', [entry('Row', 90)])], savedWorkouts: [] });
    expect(result.status).toBe(200);
  });

  it('refuses a run with no distance', async () => {
    const { founder } = await crew();
    expect((await sync(founder.token, 0, [], [ran('r1', 0, 25)])).status).toBe(400);
  });

  it('add distance and pace to the score, in every period, without counting as days trained', async () => {
    const { founder } = await crew();
    // A 10k in 50:00 is a 24:00 5k: 10 for the distance and 6 for the pace. A 4 km walk is 2.
    await sync(founder.token, 0, [], [ran('r1', 10, 50), ran('r2', 4, 50, { activity: 'walk' })]);
    for (const period of ['week', 'month', 'all']) {
      const [row] = (await call<RankingRow[]>('GET', `/rankings?period=${period}`, founder.token)).body;
      expect(row).toMatchObject({ workouts: 0, streak: 0, running: { km: 14, distance: 12, pace: 6, points: 18 }, score: 18 });
    }
  });

  it('leave the rankings when deleted', async () => {
    const { founder } = await crew();
    const { body } = await sync(founder.token, 0, [], [ran('r1', 10, 50, { updatedAt: 1000 })]);
    await sync(founder.token, body.cursor, [], [ran('r1', 10, 50, { updatedAt: 2000, deleted: true })]);
    const [week] = (await call<RankingRow[]>('GET', '/rankings?period=week', founder.token)).body;
    expect(week).toMatchObject({ running: { km: 0, points: 0 }, score: 0 });
  });

  it('post to the crew as they were synced, with a new PB marked by the server', async () => {
    const { founder, friend } = await crew();
    await sync(founder.token, 0, [], [ran('old', 10, 50, { date: addDays(todayIso(), -7) }), ran('r1', 10, 48)]);
    const posted = await call<PostView>('POST', '/posts', founder.token, { id: randomUUID(), kind: 'run', runId: 'r1', caption: 'Windy', recipientIds: [] });
    expect(posted.status).toBe(201);
    expect(posted.body).toMatchObject({ kind: 'run', title: 'Ran 10 km in 48:00', entries: [], run: { distanceKm: 10, seconds: 2880, newPb: '10k' } });
    const [seen] = (await call<PostView[]>('GET', '/feed', friend.token)).body;
    expect(seen?.run).toEqual(posted.body.run);
    const slower = await call<PostView>('POST', '/posts', founder.token, { id: randomUUID(), kind: 'run', runId: 'old', caption: '', recipientIds: [] });
    expect(slower.body.run?.newPb).toBeNull();
  });

  it('can only be posted once synced, and only your own', async () => {
    const { founder, friend } = await crew();
    await sync(founder.token, 0, [], [ran('r1', 10, 50)]);
    const theirs = await call('POST', '/posts', friend.token, { id: randomUUID(), kind: 'run', runId: 'r1', caption: '', recipientIds: [] });
    expect(theirs.status).toBe(400);
  });

  it('can be reacted and replied to, but not called or saved', async () => {
    const { founder, friend } = await crew();
    await sync(founder.token, 0, [], [ran('r1', 10, 50)]);
    const { body: post } = await call<PostView>('POST', '/posts', founder.token, { id: randomUUID(), kind: 'run', runId: 'r1', caption: '', recipientIds: [] });
    expect((await call('PUT', `/posts/${post.id}/reaction`, friend.token, { emoji: '🍑' })).status).toBe(204);
    expect((await call('PUT', `/posts/${post.id}/reaction`, friend.token, { emoji: '🍕' })).status).toBe(204);
    expect((await call('PUT', `/posts/${post.id}/reaction`, friend.token, { emoji: 'not-emoji' })).status).toBe(400);
    expect((await call('POST', `/posts/${post.id}/replies`, friend.token, { text: 'Fast' })).status).toBe(201);
    expect((await call('POST', `/posts/${post.id}/calls`, friend.token, { exercise: 'Run', line: 'Downhill' })).status).toBe(400);
    expect((await call('POST', `/posts/${post.id}/save`, friend.token)).status).toBe(400);
  });

  it('are in the export', async () => {
    const founder = await register('founder', BOOTSTRAP);
    await sync(founder.token, 0, [], [ran('r1', 5, 25), ran('gone', 5, 25, { deleted: true })]);
    const exported = await call<DataExport>('GET', '/me/export', founder.token);
    expect(exported.body.runs.map((run) => run.id)).toEqual(['r1']);
  });
});

describe('reactions', () => {
  it('say who reacted, keep one each, and work on replies too', async () => {
    const { founder, friend } = await crew();
    const created = await post(founder.token);
    const id = created.body.id;
    await call('PUT', `/posts/${id}/reaction`, founder.token, { emoji: '🔥' });
    await call('PUT', `/posts/${id}/reaction`, friend.token, { emoji: '🔥' });
    await call('PUT', `/posts/${id}/reaction`, friend.token, { emoji: '🥒' });
    const seen = (await call<PostView>('GET', `/posts/${id}`, friend.token)).body;
    expect(seen.reactions.map((group) => [group.emoji, group.byMe, group.users.map((user) => user.id)])).toEqual([
      ['🔥', false, [founder.user.id]],
      ['🥒', true, [friend.user.id]],
    ]);
    await call('DELETE', `/posts/${id}/reaction`, friend.token);
    expect((await call<PostView>('GET', `/posts/${id}`, friend.token)).body.reactions.map((group) => group.emoji)).toEqual(['🔥']);

    await call('POST', `/posts/${id}/replies`, friend.token, { text: 'Easy' });
    const [reply] = (await call<{ replies: { id: string; reactions: unknown[] }[] }>('GET', `/posts/${id}`, founder.token)).body.replies;
    expect((await call('PUT', `/posts/${id}/replies/${reply!.id}/reaction`, founder.token, { emoji: '😂' })).status).toBe(204);
    const after = (await call<{ replies: { reactions: { emoji: string; byMe: boolean }[] }[] }>('GET', `/posts/${id}`, founder.token)).body.replies[0]!;
    expect(after.reactions).toMatchObject([{ emoji: '😂', byMe: true }]);
    expect((await call('PUT', `/posts/${id}/replies/${randomUUID()}/reaction`, founder.token, { emoji: '😂' })).status).toBe(404);
  });
});

describe('reaction notifications', () => {
  it('tell the author once, and never tell you about yourself', async () => {
    const { founder, friend } = await crew();
    const id = (await post(founder.token)).body.id;
    const news = async () => (await call<{ kind: string; title: string; body: string; route: string }[]>('GET', '/notifications', founder.token)).body.filter((item) => item.kind === 'reaction');
    await call('PUT', `/posts/${id}/reaction`, founder.token, { emoji: '🔥' });
    expect(await news()).toEqual([]);
    await call('PUT', `/posts/${id}/reaction`, friend.token, { emoji: '🍑' });
    // Taking it back and giving it again is the same news.
    await call('DELETE', `/posts/${id}/reaction`, friend.token);
    await call('PUT', `/posts/${id}/reaction`, friend.token, { emoji: '🍑' });
    const [item, ...rest] = await news();
    expect(rest).toEqual([]);
    expect(item).toMatchObject({ title: `${friend.user.displayName} reacted 🍑`, route: `post/${id}` });
    // A different emoji is new news.
    await call('PUT', `/posts/${id}/reaction`, friend.token, { emoji: '🥒' });
    expect(await news()).toHaveLength(2);
  });

  it('go to whoever wrote the reply', async () => {
    const { founder, friend } = await crew();
    const id = (await post(founder.token)).body.id;
    await call('POST', `/posts/${id}/replies`, friend.token, { text: 'Easy' });
    const [reply] = (await call<{ replies: { id: string }[] }>('GET', `/posts/${id}`, founder.token)).body.replies;
    await call('PUT', `/posts/${id}/replies/${reply!.id}/reaction`, founder.token, { emoji: '😂' });
    const mine = (await call<{ kind: string; body: string }[]>('GET', '/notifications', friend.token)).body.filter((item) => item.kind === 'reaction');
    expect(mine).toMatchObject([{ body: 'to your reply “Easy”' }]);
  });
});

describe('wrapped', () => {
  it('is announced in the morning of the next month, once, to whoever trained in it', async () => {
    const { founder, friend } = await crew();
    await sync(founder.token, 0, [logged('w1', [entry('Bench press', 80)], { date: '2026-11-12' })]);
    await sync(friend.token, 0, [], [ran('r1', 5, 25, { date: '2026-10-30' })]);
    const wrapped = async (token: string) => (await call<NotificationView[]>('GET', '/notifications', token)).body.filter((item) => item.kind === 'wrapped');

    expect(await announceWrapped(db as unknown as Db, new Date('2026-12-01T07:00:00Z'))).toBe(0);
    expect(await announceWrapped(db as unknown as Db, new Date('2026-12-01T09:30:00Z'))).toBe(1);
    expect(await announceWrapped(db as unknown as Db, new Date('2026-12-02T12:00:00Z'))).toBe(0);
    expect(await wrapped(founder.token)).toMatchObject([{ title: 'Your November Wrapped is ready', route: 'wrapped/2026-11' }]);
    expect(await wrapped(friend.token)).toEqual([]);
  });

  it('leaves out a month that was only deleted, and waits for the middle of the month to pass', async () => {
    const { founder } = await crew();
    await sync(founder.token, 0, [logged('w1', [entry('Bench press', 80)], { date: '2026-11-12', deleted: true })]);
    expect(await announceWrapped(db as unknown as Db, new Date('2026-12-03T10:00:00Z'))).toBe(0);
    await sync(founder.token, 0, [logged('w2', [entry('Bench press', 80)], { date: '2026-11-13' })]);
    expect(await announceWrapped(db as unknown as Db, new Date('2026-12-20T10:00:00Z'))).toBe(0);
  });

  it('goes by the month and morning where each person is', () => {
    expect(wrappedMonthFor(null, new Date('2027-01-02T10:00:00Z'))).toBe('2026-12');
    // Still 8 am on the 1st in Los Angeles, already 4 pm in Tokyo.
    expect(wrappedMonthFor('America/Los_Angeles', new Date('2026-12-01T16:00:00Z'))).toBeNull();
    expect(wrappedMonthFor('Asia/Tokyo', new Date('2026-12-01T07:00:00Z'))).toBe('2026-11');
    expect(wrappedMonthFor(null, new Date('2026-12-08T10:00:00Z'))).toBeNull();
  });
});

describe('feed privacy', () => {
  it('hides posts from people outside the crew', async () => {
    const { founder } = await crew();
    const created = await post(founder.token);
    const stranger = await outsider(founder.user.inviteCode);
    expect((await call<PostView[]>('GET', '/feed', stranger.token)).body).toEqual([]);
    expect((await call('GET', `/posts/${created.body.id}`, stranger.token)).status).toBe(404);
    expect((await call('PUT', `/posts/${created.body.id}/reaction`, stranger.token, { emoji: '🔥' })).status).toBe(404);
  });

  it('strips hidden weights and notes on the server', async () => {
    const { founder, friend } = await crew();
    await post(founder.token, { showWeights: false, entries: [entry('Lat pulldown', 86, { note: 'secret', includesEquipment: true })] });
    const [seen] = (await call<PostView[]>('GET', '/feed', friend.token)).body;
    expect(seen?.entries[0]?.weight).toBeNull();
    expect(seen?.entries[0]?.note).toBe('');
    expect(seen?.entries[0]?.includesEquipment).toBeUndefined();
    const [own] = (await call<PostView[]>('GET', '/feed', founder.token)).body;
    expect(own?.entries[0]?.weight).toBe(86);
    expect(own?.entries[0]?.includesEquipment).toBe(true);
  });

  it('respects a specific recipient list', async () => {
    const { founder, friend } = await crew();
    const third = await register('third', founder.user.inviteCode);
    await post(founder.token, { recipientIds: [friend.user.id] });
    expect((await call<PostView[]>('GET', '/feed', friend.token)).body).toHaveLength(1);
    expect((await call<PostView[]>('GET', '/feed', third.token)).body).toHaveLength(0);
  });

  it('refuses sharing with non-friends', async () => {
    const { founder } = await crew();
    const result = await post(founder.token, { recipientIds: ['00000000-0000-4000-8000-000000000000'] });
    expect(result.status).toBe(400);
  });

  it('only lets the author delete a post', async () => {
    const { founder, friend } = await crew();
    const created = await post(founder.token);
    expect((await call('DELETE', `/posts/${created.body.id}`, friend.token)).status).toBe(403);
    expect((await call('DELETE', `/posts/${created.body.id}`, founder.token)).status).toBe(204);
  });
});

describe('posting the same thing twice', () => {
  it('remembers which session or run each of your posts shows, and only tells you', async () => {
    const { founder, friend } = await crew();
    await sync(founder.token, 0, [logged('w1', [entry('Bench press', 80)])], [ran('r1', 5, 25)]);
    const first = await post(founder.token, { loggedWorkoutId: 'w1' });
    const again = await post(founder.token, { loggedWorkoutId: 'w1' });
    await post(founder.token);
    await call('POST', '/posts', founder.token, { id: randomUUID(), kind: 'run', runId: 'r1', caption: '', recipientIds: [] });
    const shown = await call<PostRef[]>('GET', '/posts?loggedWorkoutId=w1', founder.token);
    expect(shown.body.map((ref) => ref.id)).toEqual([again.body.id, first.body.id]);
    expect((await call<PostRef[]>('GET', '/posts?runId=r1', founder.token)).body).toHaveLength(1);
    expect((await call<PostRef[]>('GET', '/posts?loggedWorkoutId=w1', friend.token)).body).toEqual([]);
    expect((await call('GET', '/posts', founder.token)).status).toBe(400);
  });

  it('only points a post at your own synced, undeleted session', async () => {
    const { founder, friend } = await crew();
    await sync(founder.token, 0, [logged('w1', [entry('Bench press', 80)]), logged('gone', [entry('Bench press', 80)], { deleted: true })]);
    expect((await post(friend.token, { loggedWorkoutId: 'w1' })).status).toBe(400);
    expect((await post(founder.token, { loggedWorkoutId: 'gone' })).status).toBe(400);
    expect((await post(founder.token, { loggedWorkoutId: 'not-synced' })).status).toBe(400);
  });
});

describe('saving a shared workout', () => {
  it('copies exercises without weights, syncs, counts and notifies', async () => {
    const { founder, friend } = await crew();
    const shared = await post(founder.token, { kind: 'share', title: 'Upper A' });
    const saved = await call<{ exercises: unknown[]; savedFrom: string }>('POST', `/posts/${shared.body.id}/save`, friend.token);
    expect(saved.status).toBe(200);
    expect(saved.body.savedFrom).toBe('founder');
    expect(JSON.stringify(saved.body.exercises)).not.toContain('weight');
    expect((await sync(friend.token, 0)).body.savedWorkouts).toHaveLength(1);
    expect((await call('POST', `/posts/${shared.body.id}/save`, friend.token)).status).toBe(409);
    const [seen] = (await call<PostView[]>('GET', '/feed', founder.token)).body;
    expect(seen?.saveCount).toBe(1);
    const notes = await call<{ title: string }[]>('GET', '/notifications', founder.token);
    expect(notes.body.map((note) => note.title)).toContain('Workout saved');
  });
});

describe('sandbag calls', () => {
  async function called() {
    const { founder, friend } = await crew();
    const created = await post(friend.token);
    const result = await call('POST', `/posts/${created.body.id}/calls`, founder.token, { exercise: 'lat PULLDOWN', line: 'That looked easy.' });
    expect(result.status).toBe(201);
    return { founder, friend, postId: created.body.id };
  }
  const later = () => ({ updatedAt: Date.now() + 1000 });

  it('clears the call when the next session beats it', async () => {
    const { founder, friend } = await called();
    await sync(friend.token, 0, [logged('w2', [entry('Lat Pulldown', 88.5)], later())]);
    const [theCall] = (await call<CallView[]>('GET', '/calls', friend.token)).body;
    expect(theCall?.status).toBe('cleared');
    expect(theCall?.settledBy).toBe('w2');
    const targetNotes = (await call<NotificationView[]>('GET', '/notifications', friend.token)).body;
    expect(targetNotes.map((note) => note.title)).toContain('Call cleared');
    const rows = (await call<RankingRow[]>('GET', '/rankings', founder.token)).body;
    expect(rows.find((row) => row.user.id === friend.user.id)?.wearingSandbag).toBe(false);
  });

  it('puts the sandbag on when the next session does not beat it', async () => {
    const { founder, friend } = await called();
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 86)], later())]);
    const targetNotes = (await call<NotificationView[]>('GET', '/notifications', friend.token)).body;
    expect(targetNotes.map((note) => note.title)).toContain('Sandbag confirmed');
    const rows = (await call<RankingRow[]>('GET', '/rankings', founder.token)).body;
    expect(rows.find((row) => row.user.id === friend.user.id)?.wearingSandbag).toBe(true);
  });

  it('shows the calls on the post to anyone who can see it, and marks the post while one is live', async () => {
    const { friend, postId } = await called();
    const third = await register('third', friend.user.inviteCode);
    const seen = await call<PostView & { calls: CallView[] }>('GET', `/posts/${postId}`, third.token);
    expect(seen.body.calls).toHaveLength(1);
    expect(seen.body.calls[0]).toMatchObject({ exercise: 'Lat pulldown', status: 'open', points: 0, line: 'That looked easy.' });
    expect((await call<PostView[]>('GET', '/feed', third.token)).body[0]?.liveCalls).toBe(1);

    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 88.5)], later())]);
    expect((await call<PostView[]>('GET', '/feed', third.token)).body[0]).toMatchObject({ callCount: 1, liveCalls: 0 });
  });

  it('ignores workouts that do not include the lift, and older ones', async () => {
    const { friend } = await called();
    await sync(friend.token, 0, [logged('w2', [entry('Row', 200)], later()), logged('w3', [entry('Lat pulldown', 200)], { updatedAt: 1000 })]);
    const [theCall] = (await call<CallView[]>('GET', '/calls', friend.token)).body;
    expect(theCall?.status).toBe('open');
  });

  it('allows one open call per lift and no self-calls', async () => {
    const { founder, friend, postId } = await called();
    const third = await register('third', friend.user.inviteCode);
    expect((await call('POST', `/posts/${postId}/calls`, third.token, { exercise: 'Lat pulldown', line: 'Me too.' })).status).toBe(409);
    expect((await call('POST', `/posts/${postId}/calls`, friend.token, { exercise: 'Lat pulldown', line: 'Me.' })).status).toBe(400);
    expect(founder).toBeDefined();
  });

  it('does not reveal a hidden weight to the caller', async () => {
    const { founder, friend } = await crew();
    const created = await post(friend.token, { showWeights: false });
    await call('POST', `/posts/${created.body.id}/calls`, founder.token, { exercise: 'Lat pulldown', line: 'Hm.' });
    const [asCaller] = (await call<CallView[]>('GET', '/calls', founder.token)).body;
    const [asTarget] = (await call<CallView[]>('GET', '/calls', friend.token)).body;
    expect(asCaller?.targetWeight).toBeNull();
    expect(asTarget?.targetWeight).toBe(86);
  });

  const statusOf = async (token: string) => (await call<CallView[]>('GET', '/calls', token)).body[0]?.status;
  const rowOf = async (token: string, userId: string) => (await call<RankingRow[]>('GET', '/rankings', token)).body.find((row) => row.user.id === userId);
  const at = (offset: number) => ({ updatedAt: Date.now() + offset });

  it('targets one real set when each set has its own weight', async () => {
    const { founder, friend } = await crew();
    const ramp = entry('Lat pulldown', 90, { setWeights: [70, 80, 90], setReps: [12, 10, 3] });
    const created = await post(friend.token, { entries: [ramp] });
    expect((await call('POST', `/posts/${created.body.id}/calls`, founder.token, { exercise: 'Lat pulldown', line: 'Ramped it.' })).status).toBe(201);
    const [theCall] = (await call<CallView[]>('GET', '/calls', friend.token)).body;
    expect(theCall).toMatchObject({ targetWeight: 80, targetReps: 10 });
  });

  it('clears a call with more reps at the same weight', async () => {
    const { friend } = await called();
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 86, { reps: 10 })], later())]);
    expect(await statusOf(friend.token)).toBe('cleared');
  });

  it('fails a call nobody answers in time, and puts the sandbag on', async () => {
    const { founder, friend } = await called();
    await db.update(schema.sandbagCalls).set({ deadlineAt: new Date(Date.now() - 1000) });
    expect(await statusOf(founder.token)).toBe('failed');
    expect((await rowOf(founder.token, friend.user.id))?.wearingSandbag).toBe(true);
    const notes = (await call<NotificationView[]>('GET', '/notifications', friend.token)).body;
    expect(notes.map((note) => note.title)).toContain('Call ran out');
  });

  it('allows three open calls per caller', async () => {
    const { founder, friend } = await crew();
    const lifts = ['Squat', 'Bench', 'Row', 'Curl'];
    const created = await post(friend.token, { entries: lifts.map((name) => entry(name, 50)) });
    const results = [];
    for (const name of lifts) results.push((await call('POST', `/posts/${created.body.id}/calls`, founder.token, { exercise: name, line: 'Hm.' })).status);
    expect(results).toEqual([201, 201, 201, 409]);
  });

  it('only calls posts from the last two weeks', async () => {
    const { founder, friend } = await crew();
    const created = await post(friend.token);
    await db.update(schema.posts).set({ createdAt: new Date(Date.now() - 15 * 86_400_000) });
    expect((await call('POST', `/posts/${created.body.id}/calls`, founder.token, { exercise: 'Lat pulldown', line: 'Hm.' })).status).toBe(400);
  });

  it('calls each lift of a post once, even after the verdict', async () => {
    const { friend, postId } = await called();
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 90)], later())]);
    const third = await register('third', friend.user.inviteCode);
    expect((await call('POST', `/posts/${postId}/calls`, third.token, { exercise: 'Lat pulldown', line: 'Again.' })).status).toBe(409);
  });

  it('watches a close miss at full effort, then catches a big jump', async () => {
    const { founder, friend } = await called();
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 84, { rpe: 9.5 })], at(1000))]);
    expect(await statusOf(friend.token)).toBe('watching');
    expect((await rowOf(founder.token, friend.user.id))?.wearingSandbag).toBe(false);
    await sync(friend.token, 0, [logged('w3', [entry('Lat pulldown', 95)], at(2000))]);
    const [caught] = (await call<CallView[]>('GET', '/calls', founder.token)).body;
    expect(caught?.status).toBe('caught');
    expect(caught?.points).toBe(10);
    expect((await rowOf(founder.token, friend.user.id))?.wearingSandbag).toBe(true);
  });

  it('believes a watched miss once the watch runs out', async () => {
    const { founder, friend } = await called();
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 84, { rpe: 10 })], later())]);
    await db.update(schema.sandbagCalls).set({ deadlineAt: new Date(Date.now() - 1000) });
    expect(await statusOf(founder.token)).toBe('honest');
    expect((await rowOf(founder.token, friend.user.id))?.wearingSandbag).toBe(false);
  });

  it('lets a failed verdict be corrected once, by editing the session', async () => {
    const { founder, friend } = await called();
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 80)], at(1000))]);
    expect(await statusOf(friend.token)).toBe('failed');
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 90)], at(2000))]);
    expect(await statusOf(friend.token)).toBe('cleared');
    expect((await rowOf(founder.token, friend.user.id))?.wearingSandbag).toBe(false);
    // Numbers that go down again fail it again, and there's no second correction.
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 80)], at(3000))]);
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 90)], at(4000))]);
    expect(await statusOf(friend.token)).toBe('failed');
  });

  it('doesn’t correct a failed verdict after a day', async () => {
    const { friend } = await called();
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 80)], at(1000))]);
    await db.update(schema.sandbagCalls).set({ resolvedAt: new Date(Date.now() - 25 * 3_600_000) });
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 90)], at(2000))]);
    expect(await statusOf(friend.token)).toBe('failed');
  });

  it('reopens a call when its answer is deleted, and undoing the delete answers it again', async () => {
    const { friend } = await called();
    const answer = logged('w2', [entry('Lat pulldown', 90)], at(1000));
    await sync(friend.token, 0, [answer]);
    await sync(friend.token, 0, [{ ...answer, deleted: true, ...at(2000) }]);
    expect(await statusOf(friend.token)).toBe('open');
    await sync(friend.token, 0, [{ ...answer, ...at(3000) }]);
    expect(await statusOf(friend.token)).toBe('cleared');
  });

  it('keeps a failed verdict when its session is deleted', async () => {
    const { friend } = await called();
    const answer = logged('w2', [entry('Lat pulldown', 80)], at(1000));
    await sync(friend.token, 0, [answer]);
    await sync(friend.token, 0, [{ ...answer, deleted: true, ...at(2000) }]);
    expect(await statusOf(friend.token)).toBe('failed');
  });

  it('keeps the chosen card look on workout posts and exposes it in the feed', async () => {
    const { founder, friend } = await crew();
    const created = await post(friend.token, { cardLook: 'receipt' });
    expect(created.status).toBe(201);
    expect(created.body.cardLook).toBe('receipt');
    const feed = (await call<PostView[]>('GET', '/feed', founder.token)).body;
    expect(feed[0]?.cardLook).toBe('receipt');
  });

  it('caps call points at 10 a week, either way', async () => {
    const { founder, friend } = await crew();
    const lifts = ['Squat', 'Bench', 'Row'];
    const created = await post(friend.token, { entries: lifts.map((name) => entry(name, 50)) });
    for (const name of lifts) await call('POST', `/posts/${created.body.id}/calls`, founder.token, { exercise: name, line: 'Hm.' });
    await sync(friend.token, 0, [logged('w2', lifts.map((name) => entry(name, 40)), later())]);
    expect((await rowOf(founder.token, founder.user.id))?.calls).toBe(10);
    expect((await rowOf(founder.token, friend.user.id))?.calls).toBe(-10);
  });

  it('puts call points on the ranking score', async () => {
    const { founder, friend } = await called();
    await sync(friend.token, 0, [logged('w2', [entry('Lat pulldown', 80)], later())]);
    const caller = await rowOf(founder.token, founder.user.id);
    const target = await rowOf(founder.token, friend.user.id);
    expect(caller?.calls).toBe(5);
    expect(caller?.score).toBeGreaterThanOrEqual(5);
    expect(target?.calls).toBe(-5);
  });
});

describe('rankings', () => {
  it('ranks the crew only, by score', async () => {
    const { founder, friend } = await crew();
    await outsider(friend.user.inviteCode);
    await sync(founder.token, 0, [logged('w1', [entry('Row', 90)])]);
    const rows = (await call<RankingRow[]>('GET', '/rankings?period=week', founder.token)).body;
    expect(rows.map((row) => row.user.username)).toEqual(['founder', 'friend']);
    expect(rows[0]?.rank).toBe(1);
    expect(JSON.stringify(rows)).not.toContain('"weight"');
  });

  it('rejects an unknown period', async () => {
    const { founder } = await crew();
    expect((await call('GET', '/rankings?period=year', founder.token)).status).toBe(400);
  });
});

describe('account deletion', () => {
  it('removes the account and everything it posted', async () => {
    const { founder, friend } = await crew();
    await post(friend.token);
    expect((await call('DELETE', '/me', friend.token, { password: 'correct horse battery' })).status).toBe(204);
    expect((await call('GET', '/me', friend.token)).status).toBe(401);
    expect((await call<PostView[]>('GET', '/feed', founder.token)).body).toEqual([]);
  });
});

describe('rankings', () => {
  it('gives equal scores the same rank and skips the next', async () => {
    const { founder, friend } = await crew();
    const third = await register('third', founder.user.inviteCode);
    await call('POST', '/friends', third.token, { inviteCode: friend.user.inviteCode });
    await sync(founder.token, 0, [logged('a', [entry('Curl', 10)])]);
    await sync(friend.token, 0, [logged('b', [entry('Curl', 10)])]);
    const rows = await call<RankingRow[]>('GET', '/rankings?period=week', founder.token);
    expect(rows.body.map((row) => row.rank)).toEqual([1, 1, 3]);
  });

  it('puts whoever reached a shared score first ahead, on the same rank', async () => {
    const { founder, friend } = await crew();
    await sync(friend.token, 0, [logged('b', [entry('Curl', 10)])]);
    await new Promise((resolve) => setTimeout(resolve, 5));
    await sync(founder.token, 0, [logged('a', [entry('Curl', 10)])]);
    const rows = (await call<RankingRow[]>('GET', '/rankings?period=week', founder.token)).body;
    expect(rows.map((row) => [row.user.id, row.rank])).toEqual([[friend.user.id, 1], [founder.user.id, 1]]);
  });
});

describe('hardening', () => {
  it('accepts invite codes in any case', async () => {
    const founder = await register('founder', BOOTSTRAP.toUpperCase());
    await register('friend', founder.user.inviteCode.toLowerCase());
  });

  it('treats a resent post as the same post', async () => {
    const { founder, friend } = await crew();
    const id = randomUUID();
    expect((await post(founder.token, { id })).status).toBe(201);
    expect((await post(founder.token, { id })).status).toBe(200);
    const feed = await call<PostView[]>('GET', '/feed', friend.token);
    expect(feed.body).toHaveLength(1);
    expect((await post(friend.token, { id })).status).toBe(409);
  });

  it('changes a password, keeps this device and signs out the others', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const other = await call<AuthResponse>('POST', '/auth/login', undefined, { username: 'founder', password: 'correct horse battery' });
    const wrong = await call('POST', '/me/password', founder.token, { currentPassword: 'nope', newPassword: 'a new long password' });
    expect(wrong.status).toBe(400);
    const changed = await call('POST', '/me/password', founder.token, { currentPassword: 'correct horse battery', newPassword: 'a new long password' });
    expect(changed.status).toBe(204);
    expect((await call('GET', '/me', founder.token)).status).toBe(200);
    expect((await call('GET', '/me', other.body.token)).status).toBe(401);
    expect((await call('POST', '/auth/login', undefined, { username: 'founder', password: 'a new long password' })).status).toBe(200);
  });

  it('exports only your own data, without the password hash', async () => {
    const { founder, friend } = await crew();
    await sync(founder.token, 0, [logged('mine', [entry('Curl', 10)])]);
    await sync(friend.token, 0, [logged('theirs', [entry('Curl', 99)])]);
    const result = await call<{ loggedWorkouts: { id: string }[] }>('GET', '/me/export', founder.token);
    expect(result.body.loggedWorkouts.map((row) => row.id)).toEqual(['mine']);
    expect(JSON.stringify(result.body)).not.toContain('argon2');
  });
});

describe('overtaking', () => {
  it('tells a friend you passed them, once a day', async () => {
    const { founder, friend } = await crew();
    await sync(friend.token, 0, [logged('f1', [entry('Curl', 10)])]);
    // Two days to the friend's one. Tomorrow counts, as someone in a later time zone.
    await sync(founder.token, 0, [logged('m1', [entry('Curl', 10)]), logged('m2', [entry('Row', 10)], { date: addDays(todayIso(), 1) })]);
    await sync(founder.token, 0, [logged('m3', [entry('Press', 10)])]);
    const notes = await call<NotificationView[]>('GET', '/notifications', friend.token);
    expect(notes.body.filter((note) => note.title === 'Overtaken')).toHaveLength(1);
  });

  it('doesn’t count passing someone on zero', async () => {
    const { founder, friend } = await crew();
    await sync(founder.token, 0, [logged('m1', [entry('Curl', 10)])]);
    const notes = await call<NotificationView[]>('GET', '/notifications', friend.token);
    expect(notes.body.filter((note) => note.title === 'Overtaken')).toHaveLength(0);
  });
});

describe('goals and time zones', () => {
  it('starts a new goal next Monday once you’ve trained, and straight away before', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const fresh = await call<Me>('PATCH', '/me', founder.token, { weeklyTarget: 4 });
    expect(fresh.body.goalHistory).toEqual([]);
    await sync(founder.token, 0, [logged('w1', [entry('Row', 50)])]);
    const changed = (await call<Me>('PATCH', '/me', founder.token, { weeklyTarget: 2 })).body;
    expect(changed.weeklyTarget).toBe(2);
    expect(changed.goalHistory).toEqual([{ from: '2000-01-03', goal: 4 }, { from: addDays(mondayOf(todayIso()), 7), goal: 2 }]);
    const [row] = (await call<RankingRow[]>('GET', '/rankings', founder.token)).body;
    expect(row?.target).toBe(4);
  });

  it('announces goal changes to the crew once you’ve trained, not before', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const friend = await register('friend', founder.user.inviteCode);
    await call<Me>('PATCH', '/me', friend.token, { weeklyTarget: 6 });
    expect((await call<NotificationView[]>('GET', '/notifications', founder.token)).body.filter((note) => note.kind === 'goal')).toHaveLength(0);
    await sync(friend.token, 0, [logged('w1', [entry('Row', 50)])]);
    await call<Me>('PATCH', '/me', friend.token, { weeklyTarget: 3 });
    const goalNotes = (await call<NotificationView[]>('GET', '/notifications', founder.token)).body.filter((note) => note.kind === 'goal');
    expect(goalNotes).toHaveLength(1);
    expect(goalNotes[0]?.title).toBe('Goal lowered');
    expect(goalNotes[0]?.body).toContain('from 6 to 3');
  });

  it('stores a real time zone, and refuses a made-up one', async () => {
    const founder = await register('founder', BOOTSTRAP);
    expect((await call<Me>('PATCH', '/me', founder.token, { timeZone: 'Asia/Dubai' })).body.timeZone).toBe('Asia/Dubai');
    expect((await call('PATCH', '/me', founder.token, { timeZone: 'Mars/Olympus_Mons' })).status).toBe(400);
  });

  it('adds this week’s bonuses to the week, not the month', async () => {
    const founder = await register('founder', BOOTSTRAP);
    await sync(founder.token, 0, [logged('w1', [entry('Row', 50)])]);
    const [week] = (await call<RankingRow[]>('GET', '/rankings?period=week', founder.token)).body;
    const [month] = (await call<RankingRow[]>('GET', '/rankings?period=month', founder.token)).body;
    expect(week?.bonuses).toMatchObject({ total: expect.any(Number) });
    expect(month?.bonuses).toBeNull();
  });

  it('adds up every week for all time', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const weeksAgo = addDays(todayIso(), -21);
    await sync(founder.token, 0, [logged('old', [entry('Row', 50)], { date: weeksAgo }), logged('new', [entry('Row', 50)])]);
    await loggedOnTheDay();
    const [week] = (await call<RankingRow[]>('GET', '/rankings?period=week', founder.token)).body;
    const [all] = (await call<RankingRow[]>('GET', '/rankings?period=all', founder.token)).body;
    expect(all?.workouts).toBe(2);
    expect(all?.bonuses).toBeNull();
    expect(all?.score).toBeGreaterThan(week?.score ?? 0);
  });
});

/** History that arrived just now through sync but, in the story, was logged on the day it claims. */
const loggedOnTheDay = () => db.update(schema.loggedWorkouts)
  .set({ loggedAt: sql`${schema.loggedWorkouts.date}::timestamptz`, recordedAt: sql`${schema.loggedWorkouts.date}::timestamptz` });

describe('logged late', () => {
  it('scores a session only when it arrived within 2 days of its date, and an edit can’t change that', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const days = async () => (await call<RankingRow[]>('GET', '/rankings?period=month', founder.token)).body[0]?.workouts;
    const caughtUp = logged('w3', [entry('Row', 50)], { date: addDays(todayIso(), -3), updatedAt: 1000 });
    await sync(founder.token, 0, [logged('w2', [entry('Row', 50)], { date: addDays(todayIso(), -2) }), caughtUp]);
    expect(await days()).toBe(1);
    await db.update(schema.loggedWorkouts).set({ loggedAt: sql`${schema.loggedWorkouts.date}::timestamptz` }).where(eq(schema.loggedWorkouts.id, 'w3'));
    await sync(founder.token, 0, [{ ...caughtUp, entries: [entry('Row', 55)], updatedAt: 2000 }]);
    expect(await days()).toBe(2);
  });
});

describe('recorded time', () => {
  it('moves when a session’s numbers change, not its note', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const first = logged('w1', [entry('Row', 50)], { updatedAt: 1000 });
    await sync(founder.token, 0, [first]);
    const long = new Date('2026-01-01T00:00:00Z');
    await db.update(schema.loggedWorkouts).set({ recordedAt: long });
    const recorded = async () => (await db.select().from(schema.loggedWorkouts))[0]?.recordedAt;
    await sync(founder.token, 0, [{ ...first, entries: [entry('Row', 50, { note: 'felt good' })], updatedAt: 2000 }]);
    expect(await recorded()).toEqual(long);
    await sync(founder.token, 0, [{ ...first, entries: [entry('Row', 55)], updatedAt: 3000 }]);
    expect((await recorded())!.getTime()).toBeGreaterThan(Date.now() - 60_000);
  });
});

describe('streaks and trophies', () => {
  it('awards once, keeps it, and bundles the notification', async () => {
    const founder = await register('founder', BOOTSTRAP);
    await sync(founder.token, 0, [logged('a', [entry('Curl', 10)]), logged('b', [entry('Curl', 10)]), logged('c', [entry('Curl', 10)])]);
    const trophies = await call<TrophyView[]>('GET', '/trophies', founder.token);
    expect(trophies.body.find((trophy) => trophy.id === 'showed_up')?.earnedAt).not.toBeNull();
    expect(trophies.body.find((trophy) => trophy.id === 'crew_leader')?.earnedAt).toBeNull();
    await sync(founder.token, 0, [logged('a', [entry('Curl', 10)], { deleted: true, updatedAt: Date.now() + 5000 })]);
    const again = await call<TrophyView[]>('GET', '/trophies', founder.token);
    expect(again.body.find((trophy) => trophy.id === 'showed_up')?.earnedAt).not.toBeNull();
    const notes = await call<NotificationView[]>('GET', '/notifications', founder.token);
    expect(notes.body.filter((note) => note.title === 'Trophy unlocked')).toHaveLength(1);
  });

  it('puts the streak in the rankings', async () => {
    const founder = await register('founder', BOOTSTRAP);
    // Three days last week. Three sessions in one day would be one day trained.
    const lastMonday = addDays(mondayOf(todayIso()), -7);
    await sync(founder.token, 0, ['a', 'b', 'c'].map((id, day) => logged(id, [entry('Curl', 10)], { date: addDays(lastMonday, day) })));
    await loggedOnTheDay();
    const rows = await call<RankingRow[]>('GET', '/rankings?period=week', founder.token);
    expect(rows.body[0]?.streak).toBe(1);
  });
});

describe('public API', () => {
  const PASSWORD = 'correct horse battery';
  const makeKey = async (token: string) =>
    (await call<ApiKeyView & { key: string }>('POST', '/me/api-keys', token, { name: 'Import', password: PASSWORD })).body;

  it('needs your password to make a key, and shows it only once', async () => {
    const founder = await register('founder', BOOTSTRAP);
    expect((await call('POST', '/me/api-keys', founder.token, { name: 'x', password: 'wrong' })).status).toBe(400);
    const key = await makeKey(founder.token);
    expect(key.key).toMatch(/^sbk_/);
    const list = await call<ApiKeyView[]>('GET', '/me/api-keys', founder.token);
    expect(JSON.stringify(list.body)).not.toContain(key.key);
  });

  it('imports workouts that reach the app on its next sync, and rerunning replaces them', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const { key } = await makeKey(founder.token);
    const body = { workouts: [{ id: 'import-1', date: '2026-01-15', title: 'Old session', entries: [{ name: 'Cable curls', sets: 3, reps: 8, weight: 11.3, rpe: 8, note: 'last set 13.6' }, { name: 'Rope', kind: 'time', minutes: 5 }, { name: 'Name only' }] }] };
    const first = await call<{ created: number; updated: number }>('POST', '/v1/workouts', key, body);
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ created: 1, updated: 0 });
    expect((await call<{ created: number; updated: number }>('POST', '/v1/workouts', key, body)).body).toMatchObject({ created: 0, updated: 1 });
    const pulled = await sync(founder.token, 0);
    expect(pulled.body.loggedWorkouts).toHaveLength(1);
    expect(pulled.body.loggedWorkouts[0]?.entries[2]).toMatchObject({ name: 'Name only', kind: 'strength', weight: null, note: '' });
    const listed = await call<{ workouts: { id: string }[]; nextCursor: number | null }>('GET', '/v1/workouts', key);
    expect(listed.body.workouts.map((workout) => workout.id)).toEqual(['import-1']);
    expect((await call('DELETE', '/v1/workouts/import-1', key)).status).toBe(204);
    expect((await call<{ workouts: unknown[] }>('GET', '/v1/workouts', key)).body.workouts).toHaveLength(0);
    expect((await call('DELETE', '/v1/workouts/import-1', key)).status).toBe(404);
  });

  it('names the bad field and refuses future dates', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const { key } = await makeKey(founder.token);
    const bad = await call<{ error: string }>('POST', '/v1/workouts', key, { workouts: [{ date: '2026-01-15', entries: [{ name: 'Curl', rpe: 50 }] }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('workouts.0.entries.0.rpe');
    const future = await call('POST', '/v1/workouts', key, { workouts: [{ date: '2099-01-01', entries: [{ name: 'Curl' }] }] });
    expect(future.status).toBe(400);
  });

  it('keeps keys to /v1 and to their owner, and sessions out of /v1', async () => {
    const { founder, friend } = await crew();
    const { key } = await makeKey(founder.token);
    expect((await call('GET', '/me', key)).status).toBe(401);
    expect((await call('DELETE', '/me', key, { password: 'correct horse battery' })).status).toBe(401);
    expect((await call('GET', '/v1/me', founder.token)).status).toBe(401);
    await call('POST', '/v1/workouts', key, { workouts: [{ id: 'mine', date: '2026-01-15', entries: [{ name: 'Curl' }] }] });
    const other = await makeKey(friend.token);
    expect((await call('DELETE', '/v1/workouts/mine', other.key)).status).toBe(404);
    expect((await call<{ workouts: unknown[] }>('GET', '/v1/workouts', other.key)).body.workouts).toHaveLength(0);
  });

  it('stops working once deleted, or after a password change', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const one = await makeKey(founder.token);
    const two = await makeKey(founder.token);
    expect((await call('DELETE', `/me/api-keys/${one.id}`, founder.token)).status).toBe(204);
    expect((await call('GET', '/v1/me', one.key)).status).toBe(401);
    await call('POST', '/me/password', founder.token, { currentPassword: PASSWORD, newPassword: 'a new long password' });
    expect((await call('GET', '/v1/me', two.key)).status).toBe(401);
  });

  it('doesn’t let a backdated import answer a sandbag call', async () => {
    const { founder, friend } = await crew();
    const created = await post(founder.token);
    await call('POST', `/posts/${created.body.id}/calls`, friend.token, { exercise: 'Lat pulldown', line: 'Hm.' });
    const { key } = await makeKey(founder.token);
    await call('POST', '/v1/workouts', key, { workouts: [{ date: '2026-01-15', entries: [{ name: 'Lat pulldown', weight: 500 }] }] });
    const calls = await call<CallView[]>('GET', '/calls', founder.token);
    expect(calls.body[0]?.status).toBe('open');
  });

  it('leaves a sandbag call open for a backfilled session, then settles it on the next real one', async () => {
    const { founder, friend } = await crew();
    const created = await post(founder.token);
    await call('POST', `/posts/${created.body.id}/calls`, friend.token, { exercise: 'Lat pulldown', line: 'Hm.' });
    const threeDaysAgo = new Date(Date.now() - 3 * 86_400_000).toISOString().slice(0, 10);
    await sync(founder.token, 0, [logged('forgotten', [entry('Lat pulldown', 500)], { date: threeDaysAgo })]);
    expect((await call<CallView[]>('GET', '/calls', founder.token)).body[0]?.status).toBe('open');
    await sync(founder.token, 0, [logged('today', [entry('Lat pulldown', 500)])]);
    expect((await call<CallView[]>('GET', '/calls', founder.token)).body[0]?.status).toBe('cleared');
  });

  it('saves workouts through the API', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const { key } = await makeKey(founder.token);
    const saved = await call<{ id: string; position: number }>('POST', '/v1/saved-workouts', key, { name: 'Upper', exercises: [{ name: 'Curl', sets: 3, reps: 8 }] });
    expect(saved.body.position).toBe(0);
    expect((await sync(founder.token, 0)).body.savedWorkouts).toHaveLength(1);
    expect((await call('DELETE', `/v1/saved-workouts/${saved.body.id}`, key)).status).toBe(204);
  });
});

describe('web sessions', () => {
  const PASSWORD = 'correct horse battery';
  const WEB = { 'x-sandbag-web': '1' };
  const signUpOnWeb = async () => {
    const response = await app.inject({
      method: 'POST', url: '/auth/register', headers: WEB,
      payload: { username: 'founder', displayName: 'Founder', password: PASSWORD, inviteCode: BOOTSTRAP },
    });
    const header = String(response.headers['set-cookie']);
    return { response, header, cookie: header.split(';')[0]! };
  };

  it('keeps the session out of reach of page scripts', async () => {
    const { response, header } = await signUpOnWeb();
    expect(response.statusCode).toBe(201);
    expect(header).toMatch(/HttpOnly/);
    expect(header).toMatch(/Secure/);
    expect(header).toMatch(/SameSite=Strict/);
    expect((JSON.parse(response.body) as AuthResponse).token).toBe('');
  });

  it('gives phones a token and no cookie', async () => {
    const response = await app.inject({ method: 'POST', url: '/auth/register', payload: { username: 'founder', displayName: 'Founder', password: PASSWORD, inviteCode: BOOTSTRAP } });
    expect(response.headers['set-cookie']).toBeUndefined();
    expect((JSON.parse(response.body) as AuthResponse).token).not.toBe('');
  });

  it('reads with the cookie alone, but changes need the header other sites can’t send', async () => {
    const { cookie } = await signUpOnWeb();
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie } })).statusCode).toBe(200);
    const change = { method: 'PATCH', url: '/me', payload: { displayName: 'Changed' } } as const;
    expect((await app.inject({ ...change, headers: { cookie } })).statusCode).toBe(401);
    expect((await app.inject({ ...change, headers: { cookie, ...WEB } })).statusCode).toBe(200);
  });

  it('can’t reach the public API, keeps itself on password change, and ends on sign out', async () => {
    const { cookie } = await signUpOnWeb();
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: { cookie } })).statusCode).toBe(401);
    const changed = await app.inject({ method: 'POST', url: '/me/password', headers: { cookie, ...WEB }, payload: { currentPassword: PASSWORD, newPassword: 'a new long password' } });
    expect(changed.statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie } })).statusCode).toBe(200);
    const out = await app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie, ...WEB } });
    expect(String(out.headers['set-cookie'])).toContain('Max-Age=0');
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie } })).statusCode).toBe(401);
  });
});

describe('staying signed in', () => {
  const { authSessions } = schema;
  const expiry = async (userId: string) => (await db.select().from(authSessions).where(eq(authSessions.userId, userId)))[0]!.expiresAt.getTime();

  it('renews the 90 days whenever the app is used', async () => {
    const founder = await register('founder', BOOTSTRAP);
    await db.update(authSessions).set({ expiresAt: new Date(Date.now() + 10 * 86_400_000) }).where(eq(authSessions.userId, founder.user.id));
    expect((await call('GET', '/me', founder.token)).status).toBe(200);
    expect(await expiry(founder.user.id)).toBeGreaterThan(Date.now() + 89 * 86_400_000);
  });

  it('doesn’t bring back a session that already ran out', async () => {
    const founder = await register('founder', BOOTSTRAP);
    await db.update(authSessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(authSessions.userId, founder.user.id));
    expect((await call('GET', '/me', founder.token)).status).toBe(401);
    expect(await expiry(founder.user.id)).toBeLessThan(Date.now());
  });
});

describe('push', () => {
  const TOKEN = 'fcm-token-long-enough-for-the-schema';
  const fake = <Target = string>(result: { dead?: Target[]; retry?: boolean } = {}) => {
    const sent: { tokens: Target[]; message: PushMessage }[] = [];
    return { sent, sender: { send: async (tokens: Target[], message: PushMessage) => { sent.push({ tokens, message }); return { dead: result.dead ?? [], retry: result.retry ?? false }; } } };
  };
  const pending = () => deliverPending(db as unknown as Db, { fcm: sender.sender });
  let sender = fake();
  beforeEach(() => { sender = fake(); });

  // Joining sends the inviter a notification, which is the simplest real one to push.
  const inviterWithToken = async () => {
    const founder = await register('founder', BOOTSTRAP);
    expect((await call('PUT', '/me/push-token', founder.token, { token: TOKEN })).status).toBe(204);
    return founder;
  };

  it('sends a notification once, to the right phone', async () => {
    const founder = await inviterWithToken();
    await register('friend', founder.user.inviteCode);
    expect(await pending()).toBe(1);
    expect(sender.sent[0]?.tokens).toEqual([TOKEN]);
    expect(sender.sent[0]?.message).toMatchObject({ title: 'New recruit', route: 'invites' });
    expect(await pending()).toBe(0);
    expect(sender.sent).toHaveLength(1);
  });

  it('stops when you sign out, or change your password elsewhere', async () => {
    const founder = await inviterWithToken();
    await call('POST', '/auth/logout', founder.token);
    await register('friend', founder.user.inviteCode);
    await pending();
    expect(sender.sent).toHaveLength(0);
    expect(await db.select().from(schema.pushTokens)).toHaveLength(0);
  });

  it('forgets a phone Firebase says is gone', async () => {
    const founder = await inviterWithToken();
    await register('friend', founder.user.inviteCode);
    await deliverPending(db as unknown as Db, { fcm: fake({ dead: [TOKEN] }).sender });
    expect(await db.select().from(schema.pushTokens)).toHaveLength(0);
  });

  it('tries again after a failure, but not with old news', async () => {
    const founder = await inviterWithToken();
    await register('friend', founder.user.inviteCode);
    expect(await deliverPending(db as unknown as Db, { fcm: fake({ retry: true }).sender })).toBe(0);
    await db.update(schema.notifications).set({ createdAt: new Date(Date.now() - 2 * 3_600_000) });
    expect(await pending()).toBe(0);
    expect(sender.sent).toHaveLength(0);
    expect((await db.select().from(schema.notifications))[0]?.pushedAt).not.toBeNull();
  });

  it('moves a shared phone’s token to whoever signed in last', async () => {
    const founder = await inviterWithToken();
    const friend = await register('friend', founder.user.inviteCode);
    await call('PUT', '/me/push-token', friend.token, { token: TOKEN });
    const [row] = await db.select().from(schema.pushTokens);
    expect(row?.userId).toBe(friend.user.id);
  });

  it('can’t be reached with an API key', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const key = await call<{ key: string }>('POST', '/me/api-keys', founder.token, { name: 'x', password: 'correct horse battery' });
    expect((await call('PUT', '/me/push-token', key.body.key, { token: TOKEN })).status).toBe(401);
  });
});

describe('web push', () => {
  const SUBSCRIPTION = { endpoint: 'https://web.push.apple.com/QGx1', keys: { p256dh: 'BPk3', auth: 'c2Vj' }, expirationTime: null };
  const TARGET: WebPushTarget = { endpoint: SUBSCRIPTION.endpoint, p256dh: 'BPk3', auth: 'c2Vj' };
  const fake = (result: { dead?: WebPushTarget[]; retry?: boolean } = {}) => {
    const sent: WebPushTarget[][] = [];
    return { sent, sender: { send: async (targets: WebPushTarget[]) => { sent.push(targets); return { dead: result.dead ?? [], retry: result.retry ?? false }; } } };
  };
  const subscribed = async () => {
    const founder = await register('founder', BOOTSTRAP);
    expect((await call('PUT', '/me/web-push', founder.token, SUBSCRIPTION)).status).toBe(204);
    return founder;
  };

  it('hands out the key browsers need, only to the signed in', async () => {
    const founder = await register('founder', BOOTSTRAP);
    expect((await call('GET', '/push/web-key')).status).toBe(401);
    expect((await call<{ key: string }>('GET', '/push/web-key', founder.token)).body.key).toBe(WEB_KEY);
  });

  it('says so when the server has no key', async () => {
    app = await buildApp(db as unknown as Db, { bootstrapInviteCode: BOOTSTRAP });
    const founder = await register('founder', BOOTSTRAP);
    expect((await call('GET', '/push/web-key', founder.token)).status).toBe(404);
  });

  it('sends to the browser, and forgets one the push service says is gone', async () => {
    const founder = await subscribed();
    await register('friend', founder.user.inviteCode);
    const web = fake({ dead: [TARGET] });
    expect(await deliverPending(db as unknown as Db, { web: web.sender })).toBe(1);
    expect(web.sent).toEqual([[TARGET]]);
    expect(await db.select().from(schema.webPushSubscriptions)).toHaveLength(0);
  });

  it('only accepts the browsers’ own push services', async () => {
    const founder = await register('founder', BOOTSTRAP);
    for (const endpoint of ['https://db:5432/x', 'http://fcm.googleapis.com/x', 'https://push.apple.com.evil.example/x']) {
      expect((await call('PUT', '/me/web-push', founder.token, { ...SUBSCRIPTION, endpoint })).status).toBe(400);
    }
    expect(await db.select().from(schema.webPushSubscriptions)).toHaveLength(0);
  });

  it('stops when you sign out', async () => {
    const founder = await subscribed();
    await call('POST', '/auth/logout', founder.token);
    expect(await db.select().from(schema.webPushSubscriptions)).toHaveLength(0);
  });

  it('doesn’t retry, and so repeat, what reached one of your devices', async () => {
    const founder = await subscribed();
    await call('PUT', '/me/push-token', founder.token, { token: 'fcm-token-long-enough-for-the-schema' });
    await register('friend', founder.user.inviteCode);
    const web = fake();
    const firebaseDown = { send: async () => ({ dead: [], retry: true }) };
    expect(await deliverPending(db as unknown as Db, { fcm: firebaseDown, web: web.sender })).toBe(1);
    expect(await deliverPending(db as unknown as Db, { web: web.sender })).toBe(0);
    expect(web.sent).toHaveLength(1);
  });

  it('can’t be reached with an API key', async () => {
    const founder = await register('founder', BOOTSTRAP);
    const key = await call<{ key: string }>('POST', '/me/api-keys', founder.token, { name: 'x', password: 'correct horse battery' });
    expect((await call('PUT', '/me/web-push', key.body.key, SUBSCRIPTION)).status).toBe(401);
  });
});

