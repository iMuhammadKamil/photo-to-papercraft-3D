import "server-only";
import { NotFoundError } from "@/server/http/errors";

/**
 * Composes the interactive-workbench payload for guest demo jobs from the
 * job checkpoint: geometry part summaries (stage 5) merged with the vision
 * analysis parts (stage 2), plus derived part connections. Guests have no
 * persisted project rows, so the checkpoint is their artifact record.
 */

export interface WorkbenchVec3 {
  x: number;
  y: number;
  z: number;
}

export interface WorkbenchPart {
  partCode: string;
  name: string;
  colorHex: string;
  accentColorHex?: string;
  description: string;
  functionText: string;
  materialText: string;
  connectionsSummary: string;
  educationalFacts: string;
  polygonCount: number;
  glueTabsCount: number;
  sheetNumber: number;
  stepOrder: number;
  explodeVector: WorkbenchVec3;
  assembledPosition: WorkbenchVec3;
}

export interface WorkbenchConnection {
  fromPartCode: string;
  toPartCode: string;
  label: string;
  anchorFrom: WorkbenchVec3;
  anchorTo: WorkbenchVec3;
}

export interface WorkbenchPayload {
  jobId: string;
  projectId: string | null;
  title: string;
  subjectSummary: string;
  educationalOverview: string;
  difficulty: string;
  qualityLevel: string;
  totalPolygons: number;
  partsCount: number;
  parts: WorkbenchPart[];
  connections: WorkbenchConnection[];
}

export function asWorkbenchVec3(value: unknown, fallback: WorkbenchVec3): WorkbenchVec3 {
  if (
    value &&
    typeof value === "object" &&
    typeof (value as WorkbenchVec3).x === "number" &&
    typeof (value as WorkbenchVec3).y === "number" &&
    typeof (value as WorkbenchVec3).z === "number"
  ) {
    return value as WorkbenchVec3;
  }
  return fallback;
}

export function str(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim().length > 0 ? value : fallback;
}

export function composeGuestWorkbench(
  jobId: string,
  checkpoint: Record<string, unknown>
): WorkbenchPayload {
  const stages = (checkpoint.stages ?? {}) as Record<string, Record<string, unknown>>;
  const vision = stages.IMAGE_ANALYZING ?? {};
  const geometry = stages.GEOMETRY_PROCESSING ?? {};

  const visionParts = Array.isArray(vision.parts) ? vision.parts : [];
  const summaries = Array.isArray(geometry.partSummaries) ? geometry.partSummaries : [];
  if (summaries.length === 0) {
    throw new NotFoundError("Workbench data is not available for this job yet.");
  }

  const visionByCode = new Map<string, Record<string, unknown>>();
  for (const raw of visionParts) {
    if (raw && typeof raw === "object") {
      const part = raw as Record<string, unknown>;
      if (typeof part.partCode === "string") visionByCode.set(part.partCode, part);
    }
  }

  const parts: WorkbenchPart[] = summaries.map((raw, index) => {
    const summary = (raw ?? {}) as Record<string, unknown>;
    const visionPart = visionByCode.get(str(summary.partCode, "")) ?? {};
    return {
      partCode: str(summary.partCode, `P${index + 1}`),
      name: str(summary.name, str(visionPart.name, `Part ${index + 1}`)),
      colorHex: str(summary.colorHex, str(visionPart.colorHex, "#E07A38")),
      accentColorHex:
        typeof visionPart.accentColorHex === "string" ? visionPart.accentColorHex : undefined,
      description: str(
        visionPart.description,
        "Low-poly papercraft component generated from your photo."
      ),
      functionText: str(visionPart.functionText, "Contributes to the overall sculpted silhouette."),
      materialText: str(visionPart.materialText, "200–250 gsm cardstock"),
      connectionsSummary: str(
        visionPart.connectionsSummary,
        "Glued to adjacent structural parts via tabs."
      ),
      educationalFacts: str(visionPart.educationalFacts, ""),
      polygonCount: typeof summary.polygonCount === "number" ? summary.polygonCount : 0,
      glueTabsCount: 0,
      sheetNumber: 1,
      stepOrder: index + 1,
      explodeVector: asWorkbenchVec3(summary.explodeVector, { x: 0, y: 0, z: 0 }),
      assembledPosition: asWorkbenchVec3(visionPart.approximatePosition, { x: 0, y: 0, z: 0 }),
    };
  });

  const connections: WorkbenchConnection[] = (
    Array.isArray(geometry.connections) ? geometry.connections : []
  )
    .map((raw) => {
      const connection = (raw ?? {}) as Record<string, unknown>;
      return {
        fromPartCode: str(connection.fromPartCode, ""),
        toPartCode: str(connection.toPartCode, ""),
        label: str(connection.connectionLabel ?? connection.label, "glued joint"),
        anchorFrom: asWorkbenchVec3(connection.anchorFrom, { x: 0, y: 0, z: 0 }),
        anchorTo: asWorkbenchVec3(connection.anchorTo, { x: 0, y: 0, z: 0 }),
      };
    })
    .filter((connection) => connection.fromPartCode && connection.toPartCode);

  return {
    jobId,
    projectId: null,
    title: str(vision.subjectName, "Generated Model"),
    subjectSummary: str(vision.summary, ""),
    educationalOverview: str(vision.summary, ""),
    difficulty: str(vision.difficulty, "Intermediate"),
    qualityLevel: "STANDARD",
    totalPolygons: typeof geometry.polygonCount === "number" ? geometry.polygonCount : 0,
    partsCount: parts.length,
    parts,
    connections,
  };
}
