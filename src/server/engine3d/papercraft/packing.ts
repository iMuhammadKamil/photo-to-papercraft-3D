import "server-only";
import { A4_DIMENSIONS_MM } from "@/server/config/constants";
import type { UnfoldedIsland, UnfoldPartResult } from "@/server/engine3d/papercraft/unfolder";
import type { Point2 } from "@/server/engine3d/papercraft/unfolder";

/**
 * Phase 5 sheet packing (Master Plan §7.2):
 * Shelf-packs unfolded part islands into A4 papercraft sheets with a uniform
 * mm scale (uniformScaleFactor is global so every part assembles correctly).
 */

export const SHEET_LAYOUT_CONSTANTS = {
  MARGIN_MM: 10,
  HEADER_MM: 14,
  FOOTER_MM: 8,
  ISLAND_GAP_MM: 6,
  MIN_GLUE_TAB_DEPTH_MM: 6,
  MIN_EDGE_LENGTH_MM: 8,
  /** Scales for quality levels: real assembled height of the model in mm. */
  TARGET_MODEL_HEIGHT_MM: { SIMPLE: 120, STANDARD: 160, DETAILED: 200 } as const,
} as const;

export interface PackedIsland {
  partCode: string;
  islandId: string;
  /** Island geometry already scaled to sheet millimetres. */
  island: UnfoldedIsland;
  /** Translation applied to island coordinates on the sheet (mm). */
  offset: Point2;
}

export interface PackedSheet {
  sheetNumber: number;
  orientation: "PORTRAIT" | "LANDSCAPE";
  islands: PackedIsland[];
}

export interface PackingResult {
  sheets: PackedSheet[];
  uniformScaleFactor: number;
  sheetWidthMm: number;
  sheetHeightMm: number;
}

export function computeUniformScaleFactor(
  modelMaxDimension: number,
  qualityLevel: "SIMPLE" | "STANDARD" | "DETAILED",
  targetHeightMmOverride?: number
): number {
  const target =
    targetHeightMmOverride && targetHeightMmOverride >= 60 && targetHeightMmOverride <= 450
      ? targetHeightMmOverride
      : (SHEET_LAYOUT_CONSTANTS.TARGET_MODEL_HEIGHT_MM[qualityLevel] ??
        SHEET_LAYOUT_CONSTANTS.TARGET_MODEL_HEIGHT_MM.STANDARD);
  if (modelMaxDimension <= 1e-6) return 1;
  return target / modelMaxDimension;
}

/**
 * Shelf packing: islands are scaled, sorted by height (tallest first) and laid
 * left-to-right in rows. Never drops any island silently — if any island exceeds
 * A4 printable bounds, the global uniform scale is lowered so every piece fits
 * on A4 at one consistent scale.
 */
export function packIslandsIntoSheets(
  unfoldedParts: UnfoldPartResult[],
  uniformScaleFactor: number
): PackingResult {
  const sheetWidth = A4_DIMENSIONS_MM.PORTRAIT.widthMm; // 210
  const sheetHeight = A4_DIMENSIONS_MM.PORTRAIT.heightMm; // 297
  const printableWidth = sheetWidth - SHEET_LAYOUT_CONSTANTS.MARGIN_MM * 2;
  const printableHeight =
    sheetHeight - SHEET_LAYOUT_CONSTANTS.HEADER_MM - SHEET_LAYOUT_CONSTANTS.FOOTER_MM;

  // Never drop a part silently: compute a safe uniform scale that fits the largest island.
  let effectiveScale = uniformScaleFactor;
  for (const part of unfoldedParts) {
    for (const island of part.islands) {
      const rawW = island.bounds.max.x - island.bounds.min.x;
      const rawH = island.bounds.max.y - island.bounds.min.y;
      if (rawW * effectiveScale > printableWidth && rawW > 1e-6) {
        effectiveScale = Math.min(effectiveScale, (printableWidth * 0.96) / rawW);
      }
      if (rawH * effectiveScale > printableHeight && rawH > 1e-6) {
        effectiveScale = Math.min(effectiveScale, (printableHeight * 0.96) / rawH);
      }
    }
  }

  interface Candidate {
    partCode: string;
    islandId: string;
    island: UnfoldedIsland;
    width: number;
    height: number;
  }

  const candidates: Candidate[] = [];
  for (const part of unfoldedParts) {
    for (const island of part.islands) {
      const scaled = scaleIsland(island, effectiveScale);
      const width = scaled.bounds.max.x - scaled.bounds.min.x;
      const height = scaled.bounds.max.y - scaled.bounds.min.y;
      candidates.push({
        partCode: part.partCode,
        islandId: island.islandId,
        island: scaled,
        width,
        height,
      });
    }
  }

  // Tallest-first shelf packing, tie-break by part code for determinism.
  candidates.sort(
    (a, b) =>
      b.height - a.height ||
      a.partCode.localeCompare(b.partCode) ||
      a.islandId.localeCompare(b.islandId)
  );

  const sheets: PackedSheet[] = [];
  let cursorX = SHEET_LAYOUT_CONSTANTS.MARGIN_MM;
  let cursorY = SHEET_LAYOUT_CONSTANTS.MARGIN_MM + SHEET_LAYOUT_CONSTANTS.HEADER_MM;
  let rowHeight = 0;
  let sheetIndex = 0;
  let currentSheet: PackedSheet | null = null;

  const newSheet = (): PackedSheet => {
    sheetIndex += 1;
    cursorX = SHEET_LAYOUT_CONSTANTS.MARGIN_MM;
    cursorY = SHEET_LAYOUT_CONSTANTS.MARGIN_MM + SHEET_LAYOUT_CONSTANTS.HEADER_MM;
    rowHeight = 0;
    const sheet: PackedSheet = { sheetNumber: sheetIndex, orientation: "PORTRAIT", islands: [] };
    sheets.push(sheet);
    return sheet;
  };

  currentSheet = newSheet();

  for (const candidate of candidates) {
    const gap = SHEET_LAYOUT_CONSTANTS.ISLAND_GAP_MM;
    if (cursorX + candidate.width > SHEET_LAYOUT_CONSTANTS.MARGIN_MM + printableWidth) {
      // Wrap to the next row.
      cursorX = SHEET_LAYOUT_CONSTANTS.MARGIN_MM;
      cursorY += rowHeight + gap;
      rowHeight = 0;
    }
    if (cursorY + candidate.height > SHEET_LAYOUT_CONSTANTS.MARGIN_MM + printableHeight) {
      // Start a new sheet.
      currentSheet = newSheet();
    }

    // Island coordinates are already scaled; translate bounds.min to the cursor.
    currentSheet.islands.push({
      partCode: candidate.partCode,
      islandId: candidate.islandId,
      island: candidate.island,
      offset: {
        x: cursorX - candidate.island.bounds.min.x,
        y: cursorY - candidate.island.bounds.min.y,
      },
    });
    cursorX += candidate.width + gap;
    rowHeight = Math.max(rowHeight, candidate.height);
  }

  return {
    sheets,
    uniformScaleFactor: effectiveScale,
    sheetWidthMm: sheetWidth,
    sheetHeightMm: sheetHeight,
  };
}

/** Deep-clones an island with every coordinate multiplied by `factor`, enforcing minimum printable glue-tab depth. */
function scaleIsland(
  island: UnfoldedIsland,
  factor: number
): UnfoldedIsland {
  const s = (p: Point2): Point2 => ({ x: p.x * factor, y: p.y * factor });
  const scaledTabs = island.glueTabs
    .map((t) => {
      const e0 = s(t.edge[0]);
      const e1 = s(t.edge[1]);
      const edgeLen = Math.hypot(e1.x - e0.x, e1.y - e0.y);
      const pts = t.points.map(s) as [Point2, Point2, Point2, Point2];
      // Enforce minimum printable glue-tab depth (>= 6mm) when edge is wide enough
      if (edgeLen >= SHEET_LAYOUT_CONSTANTS.MIN_EDGE_LENGTH_MM) {
        const curDepth = Math.hypot(pts[2].x - pts[1].x, pts[2].y - pts[1].y);
        if (curDepth > 1e-4 && curDepth < SHEET_LAYOUT_CONSTANTS.MIN_GLUE_TAB_DEPTH_MM) {
          const boost = SHEET_LAYOUT_CONSTANTS.MIN_GLUE_TAB_DEPTH_MM / curDepth;
          const dx2 = pts[2].x - pts[1].x;
          const dy2 = pts[2].y - pts[1].y;
          const dx3 = pts[3].x - pts[0].x;
          const dy3 = pts[3].y - pts[0].y;
          pts[2] = { x: pts[1].x + dx2 * boost, y: pts[1].y + dy2 * boost };
          pts[3] = { x: pts[0].x + dx3 * boost, y: pts[0].y + dy3 * boost };
        }
      }
      return {
        points: pts,
        edge: [e0, e1] as [Point2, Point2],
        glueTarget: t.glueTarget,
        ...(t.seamNumber !== undefined ? { seamNumber: t.seamNumber } : {}),
      };
    });

  return {
    islandId: island.islandId,
    outline: island.outline.map(s),
    foldLines: island.foldLines.map((f) => ({
      from: s(f.from),
      to: s(f.to),
      type: f.type,
      dihedralDeg: f.dihedralDeg,
    })),
    glueTabs: scaledTabs,
    triangleCount: island.triangleCount,
    bounds: {
      min: s(island.bounds.min),
      max: s(island.bounds.max),
    },
    ...(island.fillColorHex ? { fillColorHex: island.fillColorHex } : {}),
  };
}
