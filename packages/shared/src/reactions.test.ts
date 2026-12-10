import { describe, expect, it } from 'vitest';
import { extractReactionEmoji, isReactionEmoji, withMyReaction } from './reactions';
import type { PublicUser, ReactionGroup } from './schemas';

const user = (id: string): PublicUser => ({ id, username: id, displayName: id, avatar: 'bolt' } as unknown as PublicUser);
const me = user('me');
const group = (emoji: ReactionGroup['emoji'], ...ids: string[]): ReactionGroup => ({ emoji, byMe: ids.includes('me'), users: ids.map(user) });

describe('withMyReaction', () => {
  it('adds yours to a group that exists, or starts one', () => {
    expect(withMyReaction([group('🔥', 'a')], me, '🔥')).toEqual([group('🔥', 'a', 'me')]);
    expect(withMyReaction([group('🔥', 'a')], me, '💪').map((g) => g.emoji)).toEqual(['💪', '🔥']);
  });

  it('moves yours rather than adding a second', () => {
    const next = withMyReaction([group('🔥', 'me'), group('💪', 'b')], me, '💪');
    expect(next).toEqual([group('💪', 'b', 'me')]);
    expect(withMyReaction([group('🔥', 'a', 'me')], me, '💪')).toEqual([group('💪', 'me'), group('🔥', 'a')]);
  });

  it('drops a group once nobody is left in it, and takes yours back with null', () => {
    expect(withMyReaction([group('🔥', 'me')], me, null)).toEqual([]);
    expect(withMyReaction([group('🔥', 'a', 'me')], me, null)).toEqual([group('🔥', 'a')]);
  });

  it('keeps custom emojis after quick-picks in stable order', () => {
    const groups = withMyReaction([group('🍕', 'a'), group('🔥', 'b')], me, '🎉');
    expect(groups.map((g) => g.emoji)).toEqual(['🔥', '🍕', '🎉']);
  });
});

describe('emoji validation', () => {
  it('accepts any single Unicode emoji and rejects text or multiple emojis', () => {
    for (const ok of ['🫡', '🍕', '💪🏽', '🏋️‍♀️', '🇹🇷', '1️⃣', '❤️‍🔥', '🏃🏾‍♂️‍➡️']) {
      expect(isReactionEmoji(ok)).toBe(true);
    }
    for (const bad of ['', ' ', 'hi', '123', '🔥🔥', '🔥a', '🇹']) {
      expect(isReactionEmoji(bad)).toBe(false);
    }
    expect(extractReactionEmoji('hello 🍕!')).toBe('🍕');
    expect(extractReactionEmoji('no emoji here')).toBeNull();
  });
});
