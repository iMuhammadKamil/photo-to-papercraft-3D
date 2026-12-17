import "server-only";
import type { DerivedConnection } from "@/server/engine3d/geometry/connections";

/**
 * Phase 5 assembly guide builder (Master Plan §8):
 * Derives a build sequence from the part connection graph — structural parts
 * (most connections) come first, leaf attachments last, mirroring how real
 * papercraft models are assembled. Instructions are concrete and reference
 * actual part codes, tabs and connection anchors.
 */

export interface AssemblyStepDraft {
  stepNumber: number;
  targetPartCode: string | null;
  title: string;
  instructionText: string;
  /** Part codes referenced by the step (for the parts legend). */
  referencePartCodes: string[];
  /** Direction hint for the frontend exploded-view animation. */
  assemblyDirection: { from: [number, number, number]; to: [number, number, number] } | null;
}

export interface BuildAssemblyGuideParams {
  partCodes: string[];
  partNames: Map<string, string>;
  connections: DerivedConnection[];
  educationalOverview: string;
  difficulty: string;
  estimatedBuildMinutes: number;
}

export function buildAssemblySteps(
  params: BuildAssemblyGuideParams
): AssemblyStepDraft[] {
  const { partCodes, partNames, connections } = params;

  // Count connections per part; order: most-connected first, then by code.
  const connectionCount = new Map<string, number>();
  for (const code of partCodes) connectionCount.set(code, 0);
  for (const connection of connections) {
    connectionCount.set(
      connection.fromPartCode,
      (connectionCount.get(connection.fromPartCode) ?? 0) + 1
    );
    connectionCount.set(
      connection.toPartCode,
      (connectionCount.get(connection.toPartCode) ?? 0) + 1
    );
  }

  const ordered = [...partCodes].sort(
    (a, b) =>
      (connectionCount.get(b) ?? 0) - (connectionCount.get(a) ?? 0) ||
      a.localeCompare(b)
  );

  const steps: AssemblyStepDraft[] = [];
  let stepNumber = 1;
  const joined = new Set<string>();

  const nameOf = (code: string) => partNames.get(code) ?? `part ${code}`;

  // Step 0: prepare the body part.
  const root = ordered[0];
  steps.push({
    stepNumber: stepNumber++,
    targetPartCode: root,
    title: `Build the ${nameOf(root)} (${root})`,
    instructionText: `Cut out all pieces of part ${root} (${nameOf(root)}), score every dashed fold line, and fold on the mountain/valley markers before gluing any tabs. This part is the structural core that other parts attach to.`,
    referencePartCodes: [root],
    assemblyDirection: null,
  });
  joined.add(root);

  // Attach remaining parts, preferring parts that connect to already-joined ones.
  const pending = ordered.slice(1);
  let guard = pending.length + 2;
  while (pending.length > 0 && guard-- > 0) {
    let bestIndex = -1;
    let bestConnection: DerivedConnection | null = null;
    for (let i = 0; i < pending.length; i++) {
      const code = pending[i];
      const link = connections.find(
        (c) =>
          (c.fromPartCode === code && joined.has(c.toPartCode)) ||
          (c.toPartCode === code && joined.has(c.fromPartCode))
      );
      if (link) {
        bestIndex = i;
        bestConnection = link;
        break;
      }
    }
    const attachIndex = bestIndex >= 0 ? bestIndex : 0;
    const code = pending[attachIndex];
    pending.splice(attachIndex, 1);

    const link = bestConnection;
    const hostCode = link
      ? link.fromPartCode === code
        ? link.toPartCode
        : link.fromPartCode
      : root;
    const hostName = nameOf(hostCode);
    const anchorPercent = link
      ? `${Math.round(link.anchorTo.x * 100)}%, ${Math.round(link.anchorTo.y * 100)}%`
      : "marked contact edge";

    steps.push({
      stepNumber: stepNumber++,
      targetPartCode: code,
      title: `Attach the ${nameOf(code)} (${code})`,
      instructionText: link
        ? `Fold and glue part ${code} (${nameOf(code)}), then seat it onto the ${hostName} (${hostCode}) at the contact surface near the ${anchorPercent} anchor of ${hostCode}. Match the glue tabs of ${code} with the matching cut edges of ${hostCode} and hold until set.`
        : `Fold and glue part ${code} (${nameOf(code)}), then align and glue it to the ${hostName} (${hostCode}) along their shared cut edges.`,
      referencePartCodes: [code, hostCode],
      assemblyDirection: link
        ? {
            from: [link.anchorFrom.x, link.anchorFrom.y, link.anchorFrom.z],
            to: [link.anchorTo.x, link.anchorTo.y, link.anchorTo.z],
          }
        : null,
    });
    joined.add(code);
  }

  // Finishing step.
  steps.push({
    stepNumber: stepNumber++,
    targetPartCode: null,
    title: "Final check and display",
    instructionText: `Review every glue seam once more, press all tabs flat, and stand the finished ${params.difficulty.toLowerCase()}-level model upright. Estimated total build time is about ${params.estimatedBuildMinutes} minutes.`,
    referencePartCodes: [],
    assemblyDirection: null,
  });

  return steps;
}

export function estimateBuildMinutes(
  partCount: number,
  triangleCount: number,
  difficulty: "Beginner" | "Intermediate" | "Master"
): number {
  const base = { Beginner: 8, Intermediate: 12, Master: 18 }[difficulty];
  return Math.max(
    10,
    Math.round(partCount * base + (triangleCount / 500) * 6)
  );
}
