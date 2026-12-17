import "server-only";
import type { PrismaClient } from "@prisma/client";
import { getDbClient } from "@/server/db/client";
import { withDbTransaction } from "@/server/db/transactions";
import { NotFoundError } from "@/server/http/errors";
import { assertProjectStorageSlotInTx } from "@/server/quotas/quota-service";
import type { AssemblyStepDraft } from "@/server/engine3d/papercraft/assembly-guide";

/**
 * Phase 5 artifact persistence (Master Plan §5–§8, §10.3):
 * Writes the full generated artifact tree (Project, GeneratedModel3D,
 * ModelParts, PartConnections, PapercraftDocument + Sheets, AssemblyGuide +
 * Steps) for registered users in a single transaction guarded by the §10.3
 * project storage slot advisory lock. Guest demo jobs produce storage
 * artifacts + checkpoint data only — the Master Plan reserves saved projects
 * for registered accounts.
 */

export interface PersistArtifactsPartInput {
  partCode: string;
  name: string;
  colorHex: string;
  description: string;
  functionText: string;
  materialText: string;
  connectionsSummary: string;
  educationalFacts: string;
  polygonCount: number;
  glueTabsCount: number;
  sheetNumber: number;
  stepOrder: number;
  assembledTransform: { position: { x: number; y: number; z: number }; rotationEuler: [number, number, number] };
  explodeVector: { x: number; y: number; z: number };
}

export interface PersistArtifactsConnectionInput {
  fromPartCode: string;
  toPartCode: string;
  connectionLabel: string;
  anchorFrom: { x: number; y: number; z: number };
  anchorTo: { x: number; y: number; z: number };
}

export interface PersistArtifactsInput {
  jobId: string;
  title: string;
  subjectCategory: string;
  qualityLevel: "SIMPLE" | "STANDARD" | "DETAILED";
  subjectSummary: string;
  educationalOverview: string;
  model3d: {
    glbStorageKey: string;
    glbSizeBytes: number;
    objStorageKey: string;
    objSizeBytes: number;
    stlStorageKey: string;
    stlSizeBytes: number;
    polygonCount: number;
    partsCount: number;
    isManifoldValidated: boolean;
  };
  parts: PersistArtifactsPartInput[];
  connections: PersistArtifactsConnectionInput[];
  papercraft: {
    pdfStorageKey: string;
    pdfSizeBytes: number;
    uniformScaleFactor: number;
    sheets: Array<{
      sheetNumber: number;
      orientation: "PORTRAIT" | "LANDSCAPE";
      previewSvgStorageKey: string;
      packedPartCodes: string[];
    }>;
  };
  assemblyGuide: {
    pdfStorageKey: string;
    pdfSizeBytes: number;
    totalPages: number;
    difficulty: string;
    estimatedBuildMinutes: number;
    steps: AssemblyStepDraft[];
  };
  totalStorageBytes: number;
}

export interface PersistArtifactsResult {
  projectId: string;
  createdNow: boolean;
}

const SUBJECT_CATEGORY_VALUES = [
  "ANIMAL",
  "HUMAN_FIGURE",
  "PLANT",
  "VEHICLE",
  "BUILDING",
  "FURNITURE",
  "MACHINE",
  "ELECTRONICS",
  "MONUMENT",
  "OTHER",
] as const;

export async function persistGenerationArtifacts(
  input: PersistArtifactsInput,
  db: PrismaClient = getDbClient()
): Promise<PersistArtifactsResult> {
  const job = await db.generationJob.findUnique({
    where: { id: input.jobId },
    select: { id: true, userId: true, guestSessionId: true, uploadedImageId: true, project: { select: { id: true } } },
  });
  if (!job) throw new NotFoundError("Generation job not found.");
  if (job.project) {
    return { projectId: job.project.id, createdNow: false };
  }
  if (!job.userId) {
    // Guest demo: no saved project rows (§9.2). Artifacts live in storage + checkpoint.
    throw new NotFoundError("Guest generation jobs are not persisted as projects.");
  }

  const userId = job.userId;
  const subjectCategory = (SUBJECT_CATEGORY_VALUES as readonly string[]).includes(
    input.subjectCategory
  )
    ? (input.subjectCategory as (typeof SUBJECT_CATEGORY_VALUES)[number])
    : "OTHER";

  const projectId = await withDbTransaction(
    async (tx) => {
      await assertProjectStorageSlotInTx(tx, userId);

      const project = await tx.project.create({
        data: {
          userId,
          generationJobId: input.jobId,
          uploadedImageId: job.uploadedImageId,
          title: input.title,
          subjectCategory,
          qualityLevel: input.qualityLevel,
          subjectSummary: input.subjectSummary,
          educationalOverview: input.educationalOverview,
          isPrivate: true,
          totalStorageBytes: input.totalStorageBytes,
        },
        select: { id: true },
      });

      await tx.generatedModel3D.create({
        data: {
          projectId: project.id,
          glbStorageKey: input.model3d.glbStorageKey,
          glbSizeBytes: input.model3d.glbSizeBytes,
          objStorageKey: input.model3d.objStorageKey,
          objSizeBytes: input.model3d.objSizeBytes,
          stlStorageKey: input.model3d.stlStorageKey,
          stlSizeBytes: input.model3d.stlSizeBytes,
          polygonCount: input.model3d.polygonCount,
          partsCount: input.model3d.partsCount,
          isManifoldValidated: input.model3d.isManifoldValidated,
        },
      });

      const partIdByCode = new Map<string, string>();
      for (const [index, part] of input.parts.entries()) {
        const row = await tx.modelPart.create({
          data: {
            projectId: project.id,
            partCode: part.partCode,
            meshNodeName: `part_${part.partCode}`,
            colorHex: part.colorHex,
            name: part.name,
            description: part.description,
            functionText: part.functionText,
            materialText: part.materialText,
            connectionsSummary: part.connectionsSummary,
            educationalFacts: part.educationalFacts,
            assembledTransform: part.assembledTransform,
            explodeVector: part.explodeVector,
            sheetNumber: part.sheetNumber,
            stepOrder: part.stepOrder,
            polygonCount: part.polygonCount,
            glueTabsCount: part.glueTabsCount,
          },
          select: { id: true },
        });
        partIdByCode.set(part.partCode, row.id);
        void index;
      }

      for (const connection of input.connections) {
        const fromId = partIdByCode.get(connection.fromPartCode);
        const toId = partIdByCode.get(connection.toPartCode);
        if (!fromId || !toId) continue;
        await tx.partConnection.create({
          data: {
            projectId: project.id,
            fromPartId: fromId,
            toPartId: toId,
            connectionLabel: connection.connectionLabel,
            anchorFromJson: connection.anchorFrom,
            anchorToJson: connection.anchorTo,
          },
        });
      }

      const document = await tx.papercraftDocument.create({
        data: {
          projectId: project.id,
          pdfStorageKey: input.papercraft.pdfStorageKey,
          pdfSizeBytes: input.papercraft.pdfSizeBytes,
          paperSize: "A4",
          uniformScaleFactor: input.papercraft.uniformScaleFactor,
          totalSheets: input.papercraft.sheets.length,
        },
        select: { id: true },
      });

      for (const sheet of input.papercraft.sheets) {
        await tx.papercraftSheet.create({
          data: {
            documentId: document.id,
            sheetNumber: sheet.sheetNumber,
            orientation: sheet.orientation,
            previewSvgStorageKey: sheet.previewSvgStorageKey,
            packedPartCodesJson: sheet.packedPartCodes,
          },
        });
      }

      const guide = await tx.assemblyGuide.create({
        data: {
          projectId: project.id,
          pdfStorageKey: input.assemblyGuide.pdfStorageKey,
          pdfSizeBytes: input.assemblyGuide.pdfSizeBytes,
          totalPages: input.assemblyGuide.totalPages,
          difficulty: input.assemblyGuide.difficulty,
          estimatedBuildMinutes: input.assemblyGuide.estimatedBuildMinutes,
        },
        select: { id: true },
      });

      for (const step of input.assemblyGuide.steps) {
        await tx.assemblyStep.create({
          data: {
            guideId: guide.id,
            stepNumber: step.stepNumber,
            targetPartId: step.targetPartCode
              ? (partIdByCode.get(step.targetPartCode) ?? null)
              : null,
            title: step.title,
            instructionText: step.instructionText,
            assemblyDirectionJson: step.assemblyDirection ?? undefined,
            referencePartCodes: step.referencePartCodes,
          },
        });
      }

      return project.id;
    },
    { timeoutMs: 30_000 },
    db
  );

  return { projectId, createdNow: true };
}

/**
 * Builds the downloadable artifact descriptor for a job: resolves artifact
 * storage keys from the persisted project (users) or job checkpoint (guests)
 * and returns short-lived signed download URLs (§13.3: 60..300 s TTL).
 */
export interface JobArtifactDescriptor {
  model3d: { glb: { key: string; sizeBytes: number }; obj?: { key: string; sizeBytes: number }; stl?: { key: string; sizeBytes: number } };
  papercraft: { pdfKey: string; totalSheets: number; sheetPreviews: Array<{ sheetNumber: number; svgKey: string }> };
  assemblyGuide: { pdfKey: string; totalPages: number } | null;
}

export async function listJobArtifactKeys(
  jobId: string,
  db: PrismaClient = getDbClient()
): Promise<JobArtifactDescriptor> {
  const job = await db.generationJob.findUnique({
    where: { id: jobId },
    select: {
      userId: true,
      checkpointJson: true,
      project: {
        select: {
          model3D: true,
          papercraftDocument: { select: { pdfStorageKey: true, totalSheets: true, sheets: { select: { sheetNumber: true, previewSvgStorageKey: true } } } },
          assemblyGuide: { select: { pdfStorageKey: true, totalPages: true } },
        },
      },
    },
  });
  if (!job) throw new NotFoundError("Generation job not found.");

  if (job.project?.model3D) {
    const model = job.project.model3D;
    return {
      model3d: {
        glb: { key: model.glbStorageKey, sizeBytes: model.glbSizeBytes },
        ...(model.objStorageKey
          ? { obj: { key: model.objStorageKey, sizeBytes: model.objSizeBytes ?? 0 } }
          : {}),
        ...(model.stlStorageKey
          ? { stl: { key: model.stlStorageKey, sizeBytes: model.stlSizeBytes ?? 0 } }
          : {}),
      },
      papercraft: job.project.papercraftDocument
        ? {
            pdfKey: job.project.papercraftDocument.pdfStorageKey,
            totalSheets: job.project.papercraftDocument.totalSheets,
            sheetPreviews: job.project.papercraftDocument.sheets
              .filter((s) => s.previewSvgStorageKey)
              .map((s) => ({
                sheetNumber: s.sheetNumber,
                svgKey: s.previewSvgStorageKey!,
              })),
          }
        : { pdfKey: "", totalSheets: 0, sheetPreviews: [] },
      assemblyGuide: job.project.assemblyGuide
        ? {
            pdfKey: job.project.assemblyGuide.pdfStorageKey,
            totalPages: job.project.assemblyGuide.totalPages,
          }
        : null,
    };
  }

  // Guest fallback: read artifact keys from the job checkpoint.
  const checkpoint = (job.checkpointJson ?? {}) as {
    stages?: Record<
      string,
      {
        glbKey?: string;
        glbSizeBytes?: number;
        objKey?: string;
        objSizeBytes?: number;
        stlKey?: string;
        stlSizeBytes?: number;
        papercraftPdfKey?: string;
        sheetKeys?: Array<{ sheetNumber: number; svgKey: string }>;
        totalSheets?: number;
        guidePdfKey?: string;
        guideTotalPages?: number;
      }
    >;
  };
  const s4 = checkpoint.stages?.MODEL_3D_GENERATING ?? {};
  const s5 = checkpoint.stages?.GEOMETRY_PROCESSING ?? {};
  const s6 = checkpoint.stages?.PAPERCRAFT_SHEETS_GENERATING ?? {};
  const s7 = checkpoint.stages?.ASSEMBLY_GUIDE_GENERATING ?? {};
  if (!s4.glbKey) {
    throw new NotFoundError("No 3D model artifacts are available for this job yet.");
  }
  return {
    model3d: {
      glb: { key: s4.glbKey, sizeBytes: s4.glbSizeBytes ?? 0 },
      // OBJ/STL are produced by geometry processing (stage 5), not stage 4.
      ...(s5.objKey ? { obj: { key: s5.objKey, sizeBytes: s5.objSizeBytes ?? 0 } } : {}),
      ...(s5.stlKey ? { stl: { key: s5.stlKey, sizeBytes: s5.stlSizeBytes ?? 0 } } : {}),
    },
    papercraft: {
      pdfKey: s6.papercraftPdfKey ?? "",
      totalSheets: s6.totalSheets ?? 0,
      sheetPreviews: s6.sheetKeys ?? [],
    },
    assemblyGuide: s7.guidePdfKey
      ? { pdfKey: s7.guidePdfKey, totalPages: s7.guideTotalPages ?? 0 }
      : null,
  };
}
