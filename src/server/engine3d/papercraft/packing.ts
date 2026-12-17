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
  qualityLevel: "SIMPLE" | "STANDARD" | "DETAILED"
): number {
  const target =
    SHEET_LAYOUT_CONSTANTS.TARGET_MODEL_HEIGHT_MM[qualityLevel] ??
    SHEET_LAYOUT_CONSTANTS.TARGET_MODEL_HEIGHT_MM.STANDARD;
  if (modelMaxDimension <= 1e-6) return 1;
  return target / modelMaxDimension;
}

/**
 * Shelf packing: islands are scaled, sorted by height (tallest first) and laid
 * left-to-right in rows. Deterministic ordering keeps sheets reproducible.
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
      const scaled = scaleIsland(island, uniformScaleFactor);
      const width = scaled.bounds.max.x - scaled.bounds.min.x;
      const height = scaled.bounds.max.y - scaled.bounds.min.y;
      if (width <= printableWidth && height <= printableHeight) {
        candidates.push({
          partCode: part.partCode,
          islandId: island.islandId,
          island: scaled,
          width,
          height,
        });
      }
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
    uniformScaleFactor,
    sheetWidthMm: sheetWidth,
    sheetHeightMm: sheetHeight,
  };
}

/** Deep-clones an island with every coordinate multiplied by `factor`. */
function scaleIsland(
  island: UnfoldedIsland,
  factor: number
): UnfoldedIsland {
  const s = (p: Point2): Point2 => ({ x: p.x * factor, y: p.y * factor });
  return {
    islandId: island.islandId,
    outline: island.outline.map(s),
    foldLines: island.foldLines.map((f) => ({
      from: s(f.from),
      to: s(f.to),
      type: f.type,
      dihedralDeg: f.dihedralDeg,
    })),
    glueTabs: island.glueTabs.map((t) => ({
      points: t.points.map(s) as [Point2, Point2, Point2, Point2],
      edge: [s(t.edge[0]), s(t.edge[1])] as [Point2, Point2],
      glueTarget: t.glueTarget,
    })),
    triangleCount: island.triangleCount,
    bounds: {
      min: s(island.bounds.min),
      max: s(island.bounds.max),
    },
  };
}
