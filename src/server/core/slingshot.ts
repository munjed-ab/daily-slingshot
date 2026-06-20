/**
 * Redis keying and date helpers for the daily slingshot challenge.
 *
 * Everything resets per UTC day. We don't create a new Reddit post each day,
 * we just key the redis storage by date so "today" and "yesterday" never
 * collide. Keys expire after a few days so we're not accumulating state for
 * dates nobody will ever query again.
 */

const SCORE_TTL_SECONDS = 60 * 60 * 24 * 3;
const LEADERBOARD_SIZE = 10;

/** UTC date as "YYYY-MM-DD". Using UTC (not local time) keeps every player
 * on the same daily course regardless of timezone. */
export function getDailySeed(): string {
  return new Date().toISOString().slice(0, 10);
}

export function buildPlayedKey(
  postId: string,
  dateSeed: string,
  username: string
): string {
  return `slingshot:played:${postId}:${dateSeed}:${username}`;
}

export function buildLeaderboardKey(postId: string, dateSeed: string): string {
  return `slingshot:leaderboard:${postId}:${dateSeed}`;
}

export const SLINGSHOT_SCORE_TTL_SECONDS = SCORE_TTL_SECONDS;
export const SLINGSHOT_LEADERBOARD_SIZE = LEADERBOARD_SIZE;
