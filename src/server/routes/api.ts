import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import type {
  DecrementResponse,
  IncrementResponse,
  InitResponse,
  SlingshotScoreSubmitResponse,
  SlingshotStatusResponse,
} from '../../shared/api';
import {
  buildLeaderboardKey,
  buildPlayedKey,
  getDailySeed,
  SLINGSHOT_LEADERBOARD_SIZE,
  SLINGSHOT_SCORE_TTL_SECONDS,
} from '../core/slingshot';

type ErrorResponse = {
  status: 'error';
  message: string;
};

export const api = new Hono();

api.get('/init', async (c) => {
  const { postId } = context;

  if (!postId) {
    console.error('API Init Error: postId not found in devvit context');
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'postId is required but missing from context',
      },
      400
    );
  }

  try {
    const [count, username] = await Promise.all([
      redis.get('count'),
      reddit.getCurrentUsername(),
    ]);

    return c.json<InitResponse>({
      type: 'init',
      postId: postId,
      count: count ? parseInt(count) : 0,
      username: username ?? 'anonymous',
    });
  } catch (error) {
    console.error(`API Init Error for post ${postId}:`, error);
    let errorMessage = 'Unknown error during initialization';
    if (error instanceof Error) {
      errorMessage = `Initialization failed: ${error.message}`;
    }
    return c.json<ErrorResponse>(
      { status: 'error', message: errorMessage },
      400
    );
  }
});

api.post('/increment', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'postId is required',
      },
      400
    );
  }

  const count = await redis.incrBy('count', 1);
  return c.json<IncrementResponse>({
    count,
    postId,
    type: 'increment',
  });
});

api.post('/decrement', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'postId is required',
      },
      400
    );
  }

  const count = await redis.incrBy('count', -1);
  return c.json<DecrementResponse>({
    count,
    postId,
    type: 'decrement',
  });
});

api.get('/slingshot/status', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'postId is required' },
      400
    );
  }

  try {
    const username = (await reddit.getCurrentUsername()) ?? 'anonymous';
    const dateSeed = getDailySeed();
    const playedKey = buildPlayedKey(postId, dateSeed, username);
    const leaderboardKey = buildLeaderboardKey(postId, dateSeed);

    const [storedScore, leaderboard] = await Promise.all([
      redis.get(playedKey),
      redis.zRange(leaderboardKey, 0, SLINGSHOT_LEADERBOARD_SIZE - 1, {
        by: 'rank',
        reverse: true,
      }),
    ]);

    return c.json<SlingshotStatusResponse>({
      type: 'slingshot-status',
      dateSeed,
      alreadyPlayed: storedScore !== undefined,
      score: storedScore !== undefined ? Number(storedScore) : null,
      leaderboard,
    });
  } catch (error) {
    console.error(`Slingshot status error for post ${postId}:`, error);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to load status' },
      400
    );
  }
});

api.post('/slingshot/score', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'postId is required' },
      400
    );
  }

  const body = (await c.req.json()) as { score?: unknown };
  if (typeof body.score !== 'number' || !Number.isFinite(body.score)) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'score must be a number' },
      400
    );
  }
  // Clamp defensively. Real anti-cheat (recomputing the shot server-side) is
  // future work -- this just stops obviously-broken values from landing on
  // the leaderboard.
  const submittedScore = Math.max(0, Math.min(1000, Math.round(body.score)));

  try {
    const username = (await reddit.getCurrentUsername()) ?? 'anonymous';
    const dateSeed = getDailySeed();
    const playedKey = buildPlayedKey(postId, dateSeed, username);
    const leaderboardKey = buildLeaderboardKey(postId, dateSeed);

    // First shot of the day wins -- if they've already played, we ignore the
    // new value and just hand back what's on record. This is the actual
    // one-shot-per-day enforcement.
    const existingScore = await redis.get(playedKey);
    const finalScore =
      existingScore !== undefined ? Number(existingScore) : submittedScore;

    if (existingScore === undefined) {
      await Promise.all([
        redis.set(playedKey, String(finalScore)),
        redis.expire(playedKey, SLINGSHOT_SCORE_TTL_SECONDS),
        redis.zAdd(leaderboardKey, { member: username, score: finalScore }),
        redis.expire(leaderboardKey, SLINGSHOT_SCORE_TTL_SECONDS),
      ]);
    }

    const [ascendingRank, totalPlayers, leaderboard] = await Promise.all([
      redis.zRank(leaderboardKey, username),
      redis.zCard(leaderboardKey),
      redis.zRange(leaderboardKey, 0, SLINGSHOT_LEADERBOARD_SIZE - 1, {
        by: 'rank',
        reverse: true,
      }),
    ]);
    const rank =
      ascendingRank !== undefined ? totalPlayers - ascendingRank : null;

    return c.json<SlingshotScoreSubmitResponse>({
      type: 'slingshot-score',
      score: finalScore,
      rank,
      leaderboard,
    });
  } catch (error) {
    console.error(`Slingshot score error for post ${postId}:`, error);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to save score' },
      400
    );
  }
});
