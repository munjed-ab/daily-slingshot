import { Scene } from 'phaser';
import * as Phaser from 'phaser';
import { generateCourseLayout, type CourseLayout } from '../../shared/course';
import type {
  SlingshotScoreSubmitResponse,
  SlingshotStatusResponse,
} from '../../shared/api';

/**
 * Slingshot game scene.
 *
 * One shot a day: drag the ball back from the anchor, release to launch it
 * along a daily-seeded course of obstacles toward a target. Score is based
 * on how close the ball's closest approach to the target was during flight,
 * not just whether it physically landed inside the target sensor -- near
 * misses still score something, which feels better than an all-or-nothing
 * hit test.
 */

const BALL_RADIUS = 14;
const MAX_PULL_RADIUS_RATIO = 0.12;
const MAX_LAUNCH_VELOCITY = 16; // Matter velocity units, not pixels -- see Phaser's matter physics docs.
const GROUND_HEIGHT_RATIO = 0.85;
const SETTLE_SPEED_THRESHOLD = 0.4;
const SETTLE_FRAME_LIMIT = 30; // ~0.5s at 60fps of near-zero speed before we call the shot done.
const MAX_SCORE = 1000;
const MAX_SCORE_DISTANCE_RATIO = 0.4;

const BAND_COLOR = 0x888780;
const BALL_COLOR = 0x1d9e75;
const OBSTACLE_COLOR = 0x5f5e5a;
const TARGET_COLOR = 0xd85a30;

type ShotState =
  | 'loading'
  | 'already-played'
  | 'aiming'
  | 'dragging'
  | 'flying'
  | 'resolved';

export class Game extends Scene {
  private shotState: ShotState = 'loading';
  private ball!: Phaser.Physics.Matter.Image;
  private aimMarker!: Phaser.GameObjects.Arc;
  private bandGraphics!: Phaser.GameObjects.Graphics;
  private statusText!: Phaser.GameObjects.Text;

  private anchor = { x: 0, y: 0 };
  private target = { x: 0, y: 0, radius: 0 };
  private maxPullRadius = 0;
  private launchPowerScale = 0;
  private maxScoreDistance = 0;

  private closestDistanceToTarget = Number.POSITIVE_INFINITY;
  private settleFrames = 0;

  constructor() {
    super('Game');
  }

  create(): void {
    this.cameras.main.setBackgroundColor(0x1c1c1a);
    this.bandGraphics = this.add.graphics();
    this.statusText = this.createStatusText();
    this.whenScaleIsReady(() => void this.startRound());
  }

  private whenScaleIsReady(onReady: () => void): void {
    const MIN_PLAYABLE_SIZE = 200;
    if (
      this.scale.width >= MIN_PLAYABLE_SIZE &&
      this.scale.height >= MIN_PLAYABLE_SIZE
    ) {
      onReady();
      return;
    }
    this.scale.once('resize', () => this.whenScaleIsReady(onReady));
  }

  override update(): void {
    if (this.shotState !== 'flying') return;

    this.closestDistanceToTarget = Math.min(
      this.closestDistanceToTarget,
      this.distanceToTarget()
    );

    if (this.ball.y > this.scale.height + 200) {
      this.resolveShot();
      return;
    }
    this.trackSettling();
  }

  /* -------------------------------------------------------------------- *
   *  Round setup
   * -------------------------------------------------------------------- */

  private async startRound(): Promise<void> {
    this.shotState = 'loading';
    this.setStatusText("Loading today's course...");

    const status = await this.fetchStatus();
    if (!status) {
      this.setStatusText('Could not reach the server. Try reloading.');
      return;
    }

    const { width, height } = this.scale;
    const layout = generateCourseLayout(status.dateSeed, width, height);
    this.buildWorld(width, height, layout);

    if (status.alreadyPlayed) {
      this.shotState = 'already-played';
      this.setStatusText(
        `You already played today. Your score: ${status.score}`
      );
      return;
    }

    this.shotState = 'aiming';
    this.setStatusText('Drag the ball back and release to launch');
    this.bindPointerEvents();
  }

  private async fetchStatus(): Promise<SlingshotStatusResponse | null> {
    try {
      const response = await fetch('/api/slingshot/status');
      if (!response.ok) throw new Error(`API error: ${response.status}`);
      return (await response.json()) as SlingshotStatusResponse;
    } catch (error) {
      console.error('Failed to fetch slingshot status:', error);
      return null;
    }
  }

  private buildWorld(
    width: number,
    height: number,
    layout: CourseLayout
  ): void {
    this.anchor = { x: width * 0.15, y: height * 0.6 };
    this.maxPullRadius = Math.max(
      40,
      Math.min(width, height) * MAX_PULL_RADIUS_RATIO
    );
    this.launchPowerScale = MAX_LAUNCH_VELOCITY / this.maxPullRadius;
    this.maxScoreDistance = width * MAX_SCORE_DISTANCE_RATIO;
    this.target = layout.target;

    this.createGround(width, height);
    this.createObstacles(layout.obstacles);
    this.createTargetVisual(layout.target);
    this.createSlingFork();
    this.createBallTexture();
    this.createAimMarker();
  }

  private createGround(width: number, height: number): void {
    const groundY = height * GROUND_HEIGHT_RATIO;
    this.add.rectangle(width / 2, groundY, width, 4, 0x444441);
    this.matter.add.rectangle(width / 2, groundY + 20, width * 2, 40, {
      isStatic: true,
      label: 'ground',
    });
  }

  private createObstacles(obstacles: CourseLayout['obstacles']): void {
    for (const obstacle of obstacles) {
      this.add.rectangle(
        obstacle.x,
        obstacle.y,
        obstacle.width,
        obstacle.height,
        OBSTACLE_COLOR
      );
      this.matter.add.rectangle(
        obstacle.x,
        obstacle.y,
        obstacle.width,
        obstacle.height,
        {
          isStatic: true,
          label: 'obstacle',
        }
      );
    }
  }

  private createTargetVisual(target: CourseLayout['target']): void {
    this.add.circle(target.x, target.y, target.radius * 1.8, TARGET_COLOR, 0.2);
    this.add.circle(target.x, target.y, target.radius, TARGET_COLOR);
    this.matter.add.circle(target.x, target.y, target.radius, {
      isStatic: true,
      isSensor: true,
      label: 'target',
    });
  }

  private createSlingFork(): void {
    const { x, y } = this.anchor;
    const graphics = this.add.graphics();
    graphics.lineStyle(3, BAND_COLOR);
    graphics.lineBetween(x, y + 40, x, y);
    graphics.lineBetween(x, y, x - 10, y - 18);
    graphics.lineBetween(x, y, x + 10, y - 18);
  }

  private createBallTexture(): void {
    if (this.textures.exists('slingshot-ball')) return;

    // No art asset yet, so we draw a flat circle once and turn it into a texture.
    const texture = this.add.graphics();
    texture.fillStyle(BALL_COLOR);
    texture.fillCircle(BALL_RADIUS, BALL_RADIUS, BALL_RADIUS);
    texture.generateTexture('slingshot-ball', BALL_RADIUS * 2, BALL_RADIUS * 2);
    texture.destroy();
  }

  /**
   * The thing you actually drag during aiming is just a plain circle, not a
   * physics body. The real Matter body is only born at the moment of
   * launch (see launchBall), already dynamic from frame one. Matter bodies
   * that get created static and then flipped dynamic after being dragged
   * around restore their mass/inertia from a snapshot taken when they were
   * first made static -- a body that's never been dynamic before doing
   * that dance is exactly the edge case that breaks, which is what was
   * producing the NaN position on launch.
   */
  private createAimMarker(): void {
    this.aimMarker = this.add.circle(
      this.anchor.x,
      this.anchor.y,
      BALL_RADIUS,
      BALL_COLOR
    );
  }

  /* -------------------------------------------------------------------- *
   *  Input / aiming
   * -------------------------------------------------------------------- */

  private bindPointerEvents(): void {
    this.input.on('pointerdown', this.onPointerDown, this);
    this.input.on('pointermove', this.onPointerMove, this);
    this.input.on('pointerup', this.onPointerUp, this);
    this.matter.world.on('collisionstart', this.onCollisionStart, this);
  }

  private onPointerDown(pointer: Phaser.Input.Pointer): void {
    if (this.shotState !== 'aiming') return;

    const grabRadius = BALL_RADIUS * 3;
    const distanceToBall = Phaser.Math.Distance.Between(
      pointer.x,
      pointer.y,
      this.aimMarker.x,
      this.aimMarker.y
    );
    if (distanceToBall <= grabRadius) {
      this.shotState = 'dragging';
    }
  }

  private onPointerMove(pointer: Phaser.Input.Pointer): void {
    if (this.shotState !== 'dragging') return;

    const pull = this.clampToPullRadius(
      pointer.x - this.anchor.x,
      pointer.y - this.anchor.y
    );
    this.aimMarker.setPosition(this.anchor.x + pull.x, this.anchor.y + pull.y);
    this.redrawBand();
  }

  private onPointerUp(): void {
    if (this.shotState !== 'dragging') return;
    this.launchBall();
  }

  private clampToPullRadius(dx: number, dy: number): { x: number; y: number } {
    const distance = Math.hypot(dx, dy);
    if (distance <= this.maxPullRadius) return { x: dx, y: dy };

    const scale = this.maxPullRadius / distance;
    return { x: dx * scale, y: dy * scale };
  }

  private redrawBand(): void {
    this.bandGraphics.clear();
    this.bandGraphics.lineStyle(3, BAND_COLOR);
    this.bandGraphics.lineBetween(
      this.anchor.x - 10,
      this.anchor.y - 18,
      this.aimMarker.x,
      this.aimMarker.y
    );
    this.bandGraphics.lineBetween(
      this.anchor.x + 10,
      this.anchor.y - 18,
      this.aimMarker.x,
      this.aimMarker.y
    );
  }

  /* -------------------------------------------------------------------- *
   *  Flight and scoring
   * -------------------------------------------------------------------- */

  private launchBall(): void {
    // Releasing fires the ball back through the anchor -- the further you
    // pulled, the harder it launches. Direction is anchor minus current
    // marker position, scaled into Matter's velocity units.
    const pullX = this.anchor.x - this.aimMarker.x;
    const pullY = this.anchor.y - this.aimMarker.y;

    const MIN_PULL_DISTANCE = 10;
    if (Math.hypot(pullX, pullY) < MIN_PULL_DISTANCE) {
      // Tap without an actual drag -- snap back instead of burning the
      // one shot on a launch with no real direction behind it.
      this.shotState = 'aiming';
      return;
    }

    const launchX = this.aimMarker.x;
    const launchY = this.aimMarker.y;
    this.aimMarker.destroy();
    this.bandGraphics.clear();

    // Born dynamic, never static -- no toggle, no stale state to inherit.
    this.ball = this.matter.add.image(
      launchX,
      launchY,
      'slingshot-ball',
      undefined,
      {
        shape: { type: 'circle', radius: BALL_RADIUS },
        label: 'ball',
      }
    );
    this.ball.setVelocity(
      pullX * this.launchPowerScale,
      pullY * this.launchPowerScale
    );

    this.shotState = 'flying';
    this.settleFrames = 0;
    this.closestDistanceToTarget = this.distanceToTarget();
  }

  private distanceToTarget(): number {
    return Phaser.Math.Distance.Between(
      this.ball.x,
      this.ball.y,
      this.target.x,
      this.target.y
    );
  }

  private onCollisionStart(
    _event: unknown,
    bodyA: MatterJS.BodyType,
    bodyB: MatterJS.BodyType
  ): void {
    if (this.shotState !== 'flying') return;
    if (bodyA.label === 'ground' || bodyB.label === 'ground') {
      this.resolveShot();
    }
  }

  private trackSettling(): void {
    const velocity = this.ball.getVelocity();
    const speed = Math.hypot(velocity.x, velocity.y);

    if (speed >= SETTLE_SPEED_THRESHOLD) {
      this.settleFrames = 0;
      return;
    }

    this.settleFrames += 1;
    if (this.settleFrames > SETTLE_FRAME_LIMIT) {
      this.resolveShot();
    }
  }

  private resolveShot(): void {
    if (this.shotState !== 'flying') return;
    this.shotState = 'resolved';

    const score = this.computeScore(this.closestDistanceToTarget);
    this.setStatusText('Submitting your score...');
    void this.submitScore(score);
  }

  private computeScore(distance: number): number {
    const accuracy = Math.max(0, 1 - distance / this.maxScoreDistance);
    return Math.round(accuracy * MAX_SCORE);
  }

  private async submitScore(score: number): Promise<void> {
    try {
      const response = await fetch('/api/slingshot/score', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ score }),
      });
      if (!response.ok) throw new Error(`API error: ${response.status}`);

      const result = (await response.json()) as SlingshotScoreSubmitResponse;
      this.showResult(result);
    } catch (error) {
      console.error('Failed to submit slingshot score:', error);
      this.setStatusText(`Shot complete. Score: ${score} (could not save)`);
    }
  }

  private showResult(result: SlingshotScoreSubmitResponse): void {
    const rankText = result.rank ? `, rank #${result.rank} today` : '';
    this.setStatusText(`Score: ${result.score}${rankText}`);
  }

  /* -------------------------------------------------------------------- *
   *  UI
   * -------------------------------------------------------------------- */

  private createStatusText(): Phaser.GameObjects.Text {
    return this.add
      .text(this.scale.width / 2, 40, '', {
        fontFamily: 'Arial',
        fontSize: '24px',
        color: '#ffffff',
        align: 'center',
      })
      .setOrigin(0.5, 0);
  }

  private setStatusText(message: string): void {
    this.statusText.setText(message);
  }
}
