import { z } from 'zod';
import type { PublicUser, ReactionGroup } from './schemas';

/** Quick-pick reactions shown first in the picker. Respect is the salute, the one the app started with. */
export const REACTIONS = ['🫡', '💪', '🔥', '👏', '😂', '😢', '💀', '🍑', '🥒', '🐐', '🤡', '🏆', '🥵', '🥶', '🤤', '💦'] as const;
export type Reaction = string;

const MAX_EMOJI_LENGTH = 32;
const EMOJI_PATTERN = '(?:(?:\\p{Regional_Indicator}{2})|(?:[#*0-9]\\uFE0F?\\u20E3)|(?:\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?(?:[\\u{E0020}-\\u{E007E}]+\\u{E007F})?(?:\\u200D(?:\\p{Extended_Pictographic}|[\\u2640\\u2642\\u2695\\u2696\\u2708\\u2764])(?:\\uFE0F|\\p{Emoji_Modifier})?)*))';
const SINGLE_EMOJI_RE = new RegExp(`^${EMOJI_PATTERN}$`, 'u');
const FIRST_EMOJI_RE = new RegExp(EMOJI_PATTERN, 'u');

/** True if `value` is a single Unicode emoji (including skin tones, flags, keycaps, and ZWJ sequences). */
export function isReactionEmoji(value: string): boolean {
  return value.length > 0 && value.length <= MAX_EMOJI_LENGTH && SINGLE_EMOJI_RE.test(value);
}

/** Pulls the first valid emoji out of a text input, or null if none is present. */
export function extractReactionEmoji(value: string): Reaction | null {
  const match = value.match(FIRST_EMOJI_RE)?.[0];
  return match && match.length <= MAX_EMOJI_LENGTH ? match : null;
}

export const reactSchema = z.object({
  emoji: z.string().refine(isReactionEmoji, 'Must be a single emoji'),
});

/**
 * The groups as they'd stand if you reacted with this, or took your reaction back with null. One reaction each,
 * so it moves from whatever you had before. For showing the tap at once, before the server has answered.
 */
export function withMyReaction(groups: readonly ReactionGroup[], me: PublicUser, emoji: Reaction | null): ReactionGroup[] {
  return sortReactions(replaced(groups, me, emoji));
}

function replaced(groups: readonly ReactionGroup[], me: PublicUser, emoji: Reaction | null): ReactionGroup[] {
  const without = groups.map((group) => (
    group.byMe ? { ...group, byMe: false, users: group.users.filter((user) => user.id !== me.id) } : group
  )).filter((group) => group.users.length > 0);
  if (!emoji) return without;
  const existing = without.find((group) => group.emoji === emoji);
  if (existing) return without.map((group) => (group === existing ? { ...group, byMe: true, users: [...group.users, me] } : group));
  return [...without, { emoji, byMe: true, users: [me] }];
}

const reactionRank = (emoji: Reaction): number => {
  const index = (REACTIONS as readonly string[]).indexOf(emoji);
  return index === -1 ? REACTIONS.length : index;
};

/** Quick-pick groups stay in picker order; custom emojis follow in their existing order so rows don't reshuffle. */
export const sortReactions = (groups: readonly ReactionGroup[]): ReactionGroup[] =>
  [...groups].sort((a, b) => reactionRank(a.emoji) - reactionRank(b.emoji));
