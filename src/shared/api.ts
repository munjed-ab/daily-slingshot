export type InitResponse = {
  type: 'init';
  postId: string;
  count: number;
  username: string;
};

export type IncrementResponse = {
  type: 'increment';
  postId: string;
  count: number;
};

export type DecrementResponse = {
  type: 'decrement';
  postId: string;
  count: number;
};

export type LeaderboardEntry = {
  member: string;
  score: number;
};

export type SlingshotStatusResponse = {
  type: 'slingshot-status';
  dateSeed: string;
  alreadyPlayed: boolean;
  score: number | null;
  leaderboard: LeaderboardEntry[];
};

export type SlingshotScoreSubmitResponse = {
  type: 'slingshot-score';
  score: number;
  rank: number | null;
  leaderboard: LeaderboardEntry[];
};
