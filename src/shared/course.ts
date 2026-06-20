/**
 * Deterministic daily course generator for the slingshot game.
 *
 * Every player gets the exact same obstacle layout and target position on a
 * given day, because both are derived purely from `dateSeed` (a "YYYY-MM-DD"
 * string handed down by the server). No randomness leaks in from anywhere
 * else, so two clients given the same dateSeed and the same canvas size will
 * always produce the same course.
 */

const OBSTACLE_COUNT = 3;
const COURSE_START_RATIO = 0.32;
const COURSE_END_RATIO = 0.82;

export type ObstacleSpec = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type TargetSpec = {
  x: number;
  y: number;
  radius: number;
};

export type CourseLayout = {
  obstacles: ObstacleSpec[];
  target: TargetSpec;
};

/**
 * mulberry32: a tiny, fast PRNG. We don't need cryptographic randomness here,
 * just "same seed in, same sequence out" across the client.
 */
function createSeededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Turns the "YYYY-MM-DD" date string into a numeric seed for the PRNG. */
function hashStringToSeed(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash << 5) - hash + input.charCodeAt(i);
    hash |= 0;
  }
  return hash;
}

function buildObstacles(
  random: () => number,
  width: number,
  height: number
): ObstacleSpec[] {
  const startX = width * COURSE_START_RATIO;
  const endX = width * COURSE_END_RATIO;
  const slotWidth = (endX - startX) / OBSTACLE_COUNT;

  const obstacles: ObstacleSpec[] = [];
  for (let i = 0; i < OBSTACLE_COUNT; i += 1) {
    const slotCenter = startX + slotWidth * (i + 0.5);
    const jitterX = (random() - 0.5) * slotWidth * 0.6;
    const isPlatform = random() > 0.5;

    obstacles.push({
      x: slotCenter + jitterX,
      y: height * (0.4 + random() * 0.3),
      width: isPlatform ? 70 : 16,
      height: isPlatform ? 14 : 60,
    });
  }
  return obstacles;
}

function buildTarget(
  random: () => number,
  width: number,
  height: number
): TargetSpec {
  return {
    x: width * COURSE_END_RATIO,
    y: height * (0.42 + random() * 0.24),
    radius: width * 0.025,
  };
}

export function generateCourseLayout(
  dateSeed: string,
  width: number,
  height: number
): CourseLayout {
  const random = createSeededRandom(hashStringToSeed(dateSeed));
  return {
    obstacles: buildObstacles(random, width, height),
    target: buildTarget(random, width, height),
  };
}
