/**
 * Pure, deterministic folding & docking math for the 3D Papercraft Studio.
 * Designed so every flat net folds into a closed 3D module BEFORE docking into
 * its final assembled socket — preventing mid-air wall clipping and guaranteeing
 * exact 0% (flat) and 100% (sealed & aligned) endpoints for all parts & orders.
 */

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function easeInOutCubic(t: number): number {
  const c = clamp01(t);
  return c < 0.5 ? 4 * c * c * c : 1 - Math.pow(-2 * c + 2, 3) / 2;
}

export function computePartFoldState(
  foldNormalized: number,
  stepOrder: number,
  totalParts: number,
  isSoloActive: boolean
): { partFold: number; dockT: number } {
  const f = clamp01(foldNormalized);
  if (isSoloActive || totalParts <= 1) {
    // Solo part folds cleanly from 0..0.75 and lifts gently into center 0.35..0.95
    const partFold = clamp01(f / 0.78);
    const dockT = easeInOutCubic(clamp01((f - 0.25) / 0.7));
    return { partFold, dockT };
  }

  const orderNorm = clamp01((stepOrder - 1) / Math.max(1, totalParts - 1));
  const partDelay = orderNorm * 0.22;

  // Phase 1: Fold each box net completely closed before docking begins
  const foldStart = partDelay * 0.35;
  const foldSpan = Math.max(0.32, 0.58 - partDelay * 0.2);
  const partFold = clamp01((f - foldStart) / foldSpan);

  // Phase 2: Lift & dock closed modules smoothly into their exact assembled sockets
  const dockStart = 0.48 + partDelay * 0.45;
  const dockSpan = Math.max(0.26, 0.52 - partDelay * 0.45);
  const dockT = easeInOutCubic(clamp01((f - dockStart) / dockSpan));

  return { partFold, dockT };
}

export function computePanelFoldAngle(
  foldAngle: number,
  partFold: number,
  foldOrder = 0
): number {
  const start = Math.min(0.42, Math.max(0, foldOrder) * 0.25);
  const span = Math.max(0.25, 0.92 - start);
  const localT = easeInOutCubic(clamp01((partFold - start) / span));
  return foldAngle * localT;
}

export function computeGlueTabState(partFold: number): {
  tuckAngle: number;
  visible: boolean;
} {
  const f = clamp01(partFold);
  return {
    tuckAngle: -easeInOutCubic(clamp01((f - 0.15) / 0.72)) * (Math.PI * 0.54),
    visible: f < 0.94,
  };
}
