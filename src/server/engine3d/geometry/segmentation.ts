import "server-only";
import {
  computeBoundingBox,
  computeVertexNormals,
  extractSubMesh,
  triangleCount,
  type BoundingBox,
  type TriangleMesh,
  type Vec3,
} from "@/server/engine3d/mesh/mesh";

/**
 * Phase 5 geometry processing (Master Plan §5, §6.1):
 * Splits a generated 3D mesh into papercraft parts via connected-component
 * segmentation over triangle adjacency, assigns palette colors in spatial
 * order, computes per-part assembled transforms and radial explode vectors,
 * and derives the part→part connection graph from bounding-volume proximity.
 */

export interface SegmentPart {
  partCode: string;
  name: string;
  colorHex: string;
  accentColorHex: string;
  mesh: TriangleMesh;
  polygonCount: number;
  boundingBox: BoundingBox;
  /** Assembled transform is identity: part vertices are already in world space. */
  assembledTransform: { position: Vec3; rotationEuler: [number, number, number] };
  /** Radial explode direction from the model centroid (unit length, y-biased). */
  explodeVector: Vec3;
  originalCentroid: Vec3;
}

export interface SegmentationResult {
  parts: SegmentPart[];
  totalTriangles: number;
  modelBoundingBox: BoundingBox;
  /** Number of separate connected components found before part merging. */
  componentCount: number;
}

const PART_LETTERS = "ABCDEFGHIJKL";

function srgbToLinear(channel: number): number {
  return channel <= 0.04045
    ? channel / 12.92
    : Math.pow((channel + 0.055) / 1.055, 2.4);
}

export function hexToLinearRgb(hex: string): [number, number, number] {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
}

/**
 * Groups triangles into connected components (sharing at least one vertex
 * index), merges micro-components below `minTrianglesPerPart` into their
 * nearest surviving component by centroid distance, and returns one SegmentPart
 * per final group, ordered by bounding-box center Y then X (body first, top
 * details later) with palette colors assigned in that order.
 */
export function segmentMeshIntoParts(
  mesh: TriangleMesh,
  options: {
    palette: string[];
    partNames?: Map<string, string>;
    minTrianglesPerPart?: number;
    maxParts?: number;
  }
): SegmentationResult {
  const minTrianglesPerPart = options.minTrianglesPerPart ?? 8;
  const maxParts = options.maxParts ?? 12;

  const components = findConnectedComponents(mesh);
  const groups = components.filter(
    (c) => c.triangles.length >= minTrianglesPerPart
  );
  const absorbed = components.filter(
    (c) => c.triangles.length < minTrianglesPerPart
  );

  // Absorb micro-components into the nearest surviving group (centroid distance).
  for (const small of absorbed) {
    let best: { group: (typeof groups)[number]; distance: number } | null = null;
    for (const group of groups) {
      const distance = centroidDistance(group.centroid, small.centroid);
      if (!best || distance < best.distance) best = { group, distance };
    }
    if (best) {
      best.group.triangles.push(...small.triangles);
      recomputeCentroid(best.group, mesh);
    } else {
      groups.push(small);
    }
  }

  // Too many parts: merge nearest pairs until within budget (body stays).
  groups.sort((a, b) => a.centroid.y - b.centroid.y || a.centroid.x - b.centroid.x);
  while (groups.length > maxParts) {
    let bestPair: { a: number; b: number; distance: number } | null = null;
    for (let i = 1; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        const distance = centroidDistance(groups[i].centroid, groups[j].centroid);
        if (!bestPair || distance < bestPair.distance) {
          bestPair = { a: i, b: j, distance };
        }
      }
    }
    if (!bestPair) break;
    groups[bestPair.a].triangles.push(...groups[bestPair.b].triangles);
    recomputeCentroid(groups[bestPair.a], mesh);
    groups.splice(bestPair.b, 1);
  }

  const modelBoundingBox = computeBoundingBox(mesh);
  const modelCenter = modelBoundingBox.center;

  const parts: SegmentPart[] = groups
    .map((group) => ({ group, extracted: extractSubMesh(mesh, group.triangles) }))
    .sort((a, b) => {
      const ac = a.extracted.mesh.positions;
      const bc = b.extracted.mesh.positions;
      const ay = boundingCenterY(ac);
      const by = boundingCenterY(bc);
      return ay - by || boundingCenterX(ac) - boundingCenterX(bc);
    })
    .map((entry, index) => {
      const partMesh = entry.extracted.mesh;
      const boundingBox = computeBoundingBox(partMesh);
      const paletteColor =
        options.palette[index % Math.max(1, options.palette.length)] ?? "#E07A38";
      const named = options.partNames?.get(PART_LETTERS[index] ?? "?");
      const explode = {
        x: boundingBox.center.x - modelCenter.x,
        y: (boundingBox.center.y - modelCenter.y) * 0.6 + 0.4,
        z: boundingBox.center.z - modelCenter.z,
      };
      const explodeLen = Math.hypot(explode.x, explode.y, explode.z) || 1;
      return {
        partCode: PART_LETTERS[index] ?? `P${index}`,
        name: named ?? `Part ${PART_LETTERS[index] ?? index + 1}`,
        colorHex: paletteColor,
        accentColorHex: lightenHex(paletteColor, 0.25),
        mesh: partMesh,
        polygonCount: triangleCount(partMesh),
        boundingBox,
        assembledTransform: { position: { x: 0, y: 0, z: 0 }, rotationEuler: [0, 0, 0] },
        explodeVector: { x: explode.x / explodeLen, y: explode.y / explodeLen, z: explode.z / explodeLen },
        originalCentroid: { ...entry.group.centroid },
      } satisfies SegmentPart;
    });

  return {
    parts,
    totalTriangles: triangleCount(mesh),
    modelBoundingBox,
    componentCount: components.length,
  };
}

interface ComponentGroup {
  triangles: number[];
  centroid: Vec3;
}

function findConnectedComponents(mesh: TriangleMesh): ComponentGroup[] {
  const vertexToTriangles = new Map<number, number[]>();
  for (let t = 0; t < triangleCount(mesh); t++) {
    for (let k = 0; k < 3; k++) {
      const vi = mesh.indices[t * 3 + k];
      const list = vertexToTriangles.get(vi) ?? [];
      list.push(t);
      vertexToTriangles.set(vi, list);
    }
  }

  const visited = new Uint8Array(triangleCount(mesh));
  const components: ComponentGroup[] = [];

  for (let seed = 0; seed < triangleCount(mesh); seed++) {
    if (visited[seed]) continue;
    const stack = [seed];
    const triangles: number[] = [];
    visited[seed] = 1;
    while (stack.length > 0) {
      const t = stack.pop()!;
      triangles.push(t);
      for (let k = 0; k < 3; k++) {
        const vi = mesh.indices[t * 3 + k];
        for (const neighbor of vertexToTriangles.get(vi) ?? []) {
          if (!visited[neighbor]) {
            visited[neighbor] = 1;
            stack.push(neighbor);
          }
        }
      }
    }
    const group: ComponentGroup = { triangles, centroid: { x: 0, y: 0, z: 0 } };
    recomputeCentroid(group, mesh);
    components.push(group);
  }
  return components;
}

function recomputeCentroid(group: ComponentGroup, mesh: TriangleMesh): void {
  let sx = 0;
  let sy = 0;
  let sz = 0;
  for (const t of group.triangles) {
    for (let k = 0; k < 3; k++) {
      const vi = mesh.indices[t * 3 + k] * 3;
      sx += mesh.positions[vi];
      sy += mesh.positions[vi + 1];
      sz += mesh.positions[vi + 2];
    }
  }
  const n = Math.max(1, group.triangles.length * 3);
  group.centroid = { x: sx / n, y: sy / n, z: sz / n };
}

function centroidDistance(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function boundingCenterY(positions: number[]): number {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 1; i < positions.length; i += 3) {
    min = Math.min(min, positions[i]);
    max = Math.max(max, positions[i]);
  }
  return (min + max) / 2;
}

function boundingCenterX(positions: number[]): number {
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    min = Math.min(min, positions[i]);
    max = Math.max(max, positions[i]);
  }
  return (min + max) / 2;
}

export function lightenHex(hex: string, amount: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const lift = (c: number) =>
    Math.round(c + (255 - c) * Math.min(1, Math.max(0, amount)));
  return `#${hex2(lift(r))}${hex2(lift(g))}${hex2(lift(b))}`;
}

function hex2(n: number): string {
  return n.toString(16).padStart(2, "0").toUpperCase();
}

/** Ensures positions/normals arrays are populated (quality-gate helper). */
export function normalizeMeshNormals(mesh: TriangleMesh): TriangleMesh {
  if (mesh.normals.length !== mesh.positions.length) {
    mesh.normals = computeVertexNormals(mesh);
  }
  return mesh;
}
