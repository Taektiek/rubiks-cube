import { PuzzleMode, PuzzleMove } from './types';
import { formatNxNNotation } from './nxnEngine';
import { formatMixupShortNotation } from './mixupEngine';
import { formatBaguaNotation } from './baguaEngine';

/**
 * Safely simplify a sequence of moves by merging consecutive runs along the same axis.
 * Because disjoint layers on the same rotation axis always commute on NxN, Mixup, and Bagua
 * without altering any cut-plane coordinates along that axis, this simplification is 100%
 * guaranteed to preserve exact geometric legality even through heavy Mixup/Bagua bandaging.
 */
export function simplifyMoves(
  moves: PuzzleMove[],
  mode: PuzzleMode,
  size: number,
): PuzzleMove[] {
  const mod = mode === 'nxn' ? 4 : 8;
  const halfMod = mod / 2;

  const formatNote = (axis: PuzzleMove['axis'], layer: number, steps: number): string => {
    if (mode === 'nxn') return formatNxNNotation(size, axis, layer, steps);
    if (mode === 'mixup') return formatMixupShortNotation(axis, layer, steps);
    return formatBaguaNotation(axis, layer, steps);
  };

  let current = [...moves];
  let changed = true;

  while (changed) {
    changed = false;
    const next: PuzzleMove[] = [];
    let i = 0;

    while (i < current.length) {
      const axis = current[i].axis;
      const layerSums = new Map<number, number>();
      let runLen = 0;

      while (i < current.length && current[i].axis === axis) {
        const m = current[i];
        layerSums.set(m.layer, (layerSums.get(m.layer) ?? 0) + m.steps);
        i++;
        runLen++;
      }

      const mergedForAxis: PuzzleMove[] = [];
      const sortedLayers = Array.from(layerSums.keys()).sort((a, b) => a - b);
      for (const layer of sortedLayers) {
        const raw = layerSums.get(layer) ?? 0;
        const norm = ((raw % mod) + mod) % mod;
        if (norm === 0) continue;
        const signed = norm > halfMod ? norm - mod : norm;
        mergedForAxis.push({
          axis,
          layer,
          steps: signed,
          notation: formatNote(axis, layer, signed),
        });
      }

      if (mergedForAxis.length !== runLen) {
        changed = true;
      }
      next.push(...mergedForAxis);
    }

    current = next;
  }

  return current;
}

/**
 * Compute an exact, guaranteed-legal solve sequence from the full move history stack
 * (scramble moves + user moves) by inverting and safely simplifying redundant/commuting turns.
 */
export function computeSolveSequence(
  appliedMovesSinceSolved: PuzzleMove[],
  mode: PuzzleMode,
  size: number,
): PuzzleMove[] {
  if (appliedMovesSinceSolved.length === 0) return [];
  const mod = mode === 'nxn' ? 4 : 8;
  const halfMod = mod / 2;

  const inverted: PuzzleMove[] = [];
  for (let i = appliedMovesSinceSolved.length - 1; i >= 0; i--) {
    const m = appliedMovesSinceSolved[i];
    const norm = (((-m.steps) % mod) + mod) % mod;
    if (norm === 0) continue;
    const signed = norm > halfMod ? norm - mod : norm;
    inverted.push({
      axis: m.axis,
      layer: m.layer,
      steps: signed,
      notation: m.notation,
    });
  }

  return simplifyMoves(inverted, mode, size);
}
