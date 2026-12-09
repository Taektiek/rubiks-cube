/**
 * Constant-time scramble pacing helper shared across all 3D, 4D, and Non-Euclidean viewports.
 *
 * Ensures that short scrambles (e.g. 22 moves on a 2x2) stay snappy and long scrambles
 * (e.g. 350 moves on a 32x32x32 or 160 moves on a 120-Cell) accelerate automatically
 * so EVERY scramble finishes in roughly the same ~4.6 second wall-clock window at 1x speed.
 */

export const TARGET_SCRAMBLE_TOTAL_MS = 4600;

export function computeScrambleMoveDurationMs(
  totalMoves: number,
  robotSpeed: number,
  options?: {
    hasHands?: boolean;
    isDoubleTurn?: boolean;
  },
): number {
  const safeMoves = Math.max(1, totalMoves);
  const safeSpeed = Math.max(0.25, robotSpeed);
  const hasHands = options?.hasHands ?? true;

  // Target total wall-clock time scales inversely with user speed multiplier
  const targetTotalMs = TARGET_SCRAMBLE_TOTAL_MS / safeSpeed;
  const rawPerMove = targetTotalMs / safeMoves;

  // Cap upper bound so short scrambles still feel brisk and kinetic
  const maxPerMove = (hasHands ? 205 : 135) / safeSpeed;
  // Allow ultra-fast kinetic stepping down to 10ms/move for 150-350+ move giant scrambles
  const minPerMove = 10;

  let ms = Math.max(minPerMove, Math.min(maxPerMove, rawPerMove));
  // Slight organic weight for 180° turns only when moves aren't already ultra-compressed
  if (options?.isDoubleTurn && ms > 65) {
    ms *= 1.12;
  }
  return ms;
}

/**
 * Minimum spacing (in ms) between scramble sound clicks so rapid 10-30ms/move scrambles
 * sound like a crisp tactile speedcuber rattle rather than clipped audio bursts.
 */
export const SCRAMBLE_SOUND_MIN_INTERVAL_MS = 62;
