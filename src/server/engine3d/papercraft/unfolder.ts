import "server-only";
import {
  triangleNormal,
  vertexAt,
  type TriangleMesh,
} from "@/server/engine3d/mesh/mesh";

/**
 * Phase 5 papercraft unfolder (Master Plan §7):
 * Converts a part's triangle surface into 2D cut-and-fold nets.
 *
 * Algorithm (surface unfolding):
 * 1. Build shared-edge adjacency over the part's triangles.
 * 2. BFS a spanning tree of the dual graph; each step reflects the child
 *    triangle across the shared edge into the root plane. Steps whose 2D
 *    placement intersects an already-placed triangle are CUT (stay 3D joints).
 * 3. Coplanar neighbors (dihedral < foldThreshold) merge into polygon islands;
 *    shared edges inside an island become MOUNTAIN/VALLEY fold lines
 *    (sign from the outward-normal triple product).
 * 4. Glue tabs are built along island boundary edges, labeled with the cut
 *    neighbor island or "adjacent part" for open model boundaries.
 */

export interface Point2 {
  x: number;
  y: number;
}

export type FoldLineType = "mountain" | "valley";

export interface UnfoldedFoldLine {
  from: Point2;
  to: Point2;
  type: FoldLineType;
  dihedralDeg: number;
}

export interface UnfoldedGlueTab {
  /** 4-point trapezoid extending outward from the boundary edge. */
  points: [Point2, Point2, Point2, Point2];
  /** Boundary edge the tab is attached to (on the island outline). */
  edge: [Point2, Point2];
  /** Human-readable ASCII glue target (e.g. "#1 -> I2" or "#3 -> adj"). */
  glueTarget: string;
  /** Deterministic matching seam number shared by both cut edges. */
  seamNumber?: number;
}

export interface UnfoldedIsland {
  islandId: string;
  /** Outer outline, CCW (interior on the left of edge direction). */
  outline: Point2[];
  foldLines: UnfoldedFoldLine[];
  glueTabs: UnfoldedGlueTab[];
  triangleCount: number;
  bounds: { min: Point2; max: Point2 };
  /** Optional part/face color hex from the 3D model. */
  fillColorHex?: string;
}

export interface UnfoldPartResult {
  partCode: string;
  islands: UnfoldedIsland[];
}

const FOLD_ANGLE_THRESHOLD_DEG = 8;
const TAB_DEPTH_MM = 10;
const TAB_INSET_RATIO = 0.25;
const EPSILON = 1e-7;

interface SharedEdgeInfo {
  triangleA: number;
  triangleB: number;
  vertexA: number; // smaller index
  vertexB: number; // larger index
  dihedralDeg: number;
}

interface Placed {
  triangle: number;
  points: [Point2, Point2, Point2];
  boundsMin: Point2;
  boundsMax: Point2;
}

export function unfoldPartMesh(
  partCode: string,
  mesh: TriangleMesh,
  options: {
    foldAngleThresholdDeg?: number;
    sharpCreaseSplitDeg?: number;
    tabDepthMm?: number;
    fillColorHex?: string;
  } = {}
): UnfoldPartResult {
  const foldThreshold = options.foldAngleThresholdDeg ?? FOLD_ANGLE_THRESHOLD_DEG;
  const sharpCreaseSplitDeg = options.sharpCreaseSplitDeg ?? 180;
  const tabDepth = options.tabDepthMm ?? TAB_DEPTH_MM;
  const triCount = mesh.indices.length / 3;
  if (triCount === 0) return { partCode, islands: [] };

  // 1. Shared-edge adjacency -------------------------------------------------
  const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
  const edgeMap = new Map<string, number[]>();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const a = mesh.indices[t * 3 + k];
      const b = mesh.indices[t * 3 + ((k + 1) % 3)];
      const key = edgeKey(a, b);
      const slot = edgeMap.get(key);
      if (slot) slot.push(t);
      else edgeMap.set(key, [t]);
    }
  }

  const sharedEdges = new Map<string, SharedEdgeInfo>();
  const adjacency = new Map<number, number[]>();
  for (const [key, pair] of edgeMap) {
    if (pair.length !== 2) continue;
    const [a, b] = pair;
    const [va, vb] = key.split("_").map(Number);
    const na = triangleNormal(mesh, a);
    const nb = triangleNormal(mesh, b);
    const dot = Math.max(-1, Math.min(1, na.x * nb.x + na.y * nb.y + na.z * nb.z));
    sharedEdges.set(key, {
      triangleA: a,
      triangleB: b,
      vertexA: va,
      vertexB: vb,
      dihedralDeg: (Math.acos(dot) * 180) / Math.PI,
    });
    (adjacency.get(a) ?? adjacency.set(a, []).get(a)!).push(b);
    (adjacency.get(b) ?? adjacency.set(b, []).get(b)!).push(a);
  }

  // 2. BFS unfolding ----------------------------------------------------------
  const placedByTriangle = new Map<number, Placed>();
  const placedList: Placed[] = [];
  const islandOf = new Map<number, number>();
  let islandCounter = 0;

  const placeRoot = (triangle: number): Placed => {
    const a = vertexAt(mesh, mesh.indices[triangle * 3]);
    const b = vertexAt(mesh, mesh.indices[triangle * 3 + 1]);
    const c = vertexAt(mesh, mesh.indices[triangle * 3 + 2]);
    const ab = dist3(a, b);
    const ac = dist3(a, c);
    const bc = dist3(b, c);
    const footX = (ac * ac + ab * ab - bc * bc) / (2 * ab || 1);
    const footY = Math.sqrt(Math.max(0, ac * ac - footX * footX));
    const placed: Placed = {
      triangle,
      points: [
        { x: 0, y: 0 },
        { x: ab, y: 0 },
        { x: footX, y: footY },
      ],
      boundsMin: { x: 0, y: 0 },
      boundsMax: { x: 0, y: 0 },
    };
    finalizeBounds(placed);
    placedByTriangle.set(triangle, placed);
    placedList.push(placed);
    islandOf.set(triangle, islandCounter++);
    return placed;
  };

  const reflectChild = (
    parent: Placed,
    parentIsland: number,
    childTriangle: number,
    sharedVertexA: number,
    sharedVertexB: number
  ): Placed | null => {
    const parentIndices = triVertices(mesh, parent.triangle);
    const idxA = parentIndices.indexOf(sharedVertexA);
    const idxB = parentIndices.indexOf(sharedVertexB);
    if (idxA < 0 || idxB < 0) return null;
    const pA = parent.points[idxA];
    const pB = parent.points[idxB];
    const len = Math.hypot(pB.x - pA.x, pB.y - pA.y);
    if (len < EPSILON) return null;

    const childIndices = triVertices(mesh, childTriangle);
    const thirdVertex = childIndices.find(
      (vi) => vi !== sharedVertexA && vi !== sharedVertexB
    );
    if (thirdVertex == null) return null;
    const vThird = vertexAt(mesh, thirdVertex);
    const dA = dist3(vThird, vertexAt(mesh, sharedVertexA));
    const dB = dist3(vThird, vertexAt(mesh, sharedVertexB));

    // Foot of the perpendicular from the third vertex onto the shared edge.
    const dx = (pB.x - pA.x) / len;
    const dy = (pB.y - pA.y) / len;
    const x = (dA * dA - dB * dB + len * len) / (2 * len);
    const h2 = dA * dA - x * x;
    if (h2 < 0) return null;
    const h = Math.sqrt(h2);
    // Unfold to the opposite side of the hinge from the parent's third vertex.
    const parentThird = parent.points.find(
      (p) => !samePoint(p, pA) && !samePoint(p, pB)
    );
    if (!parentThird) return null;
    const sideParent = cross2(pA, pB, parentThird);
    const sideCandidate = cross2(pA, pB, {
      x: pA.x + dx * x - dy * h,
      y: pA.y + dy * x + dx * h,
    });
    const flip = sideParent * sideCandidate > 0 ? -1 : 1;
    const third2d = {
      x: pA.x + dx * x - dy * h * flip,
      y: pA.y + dy * x + dx * h * flip,
    };

    // Child points ordered to match the child's index winding.
    const idxAChild = childIndices.indexOf(sharedVertexA);
    const idxBChild = childIndices.indexOf(sharedVertexB);
    if (idxAChild < 0 || idxBChild < 0) return null;
    const points: [Point2, Point2, Point2] = [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }];
    points[idxAChild] = pA;
    points[idxBChild] = pB;
    const remaining = [0, 1, 2].find((i) => i !== idxAChild && i !== idxBChild);
    if (remaining == null) return null;
    points[remaining] = third2d;

    const placed: Placed = {
      triangle: childTriangle,
      points,
      boundsMin: { x: 0, y: 0 },
      boundsMax: { x: 0, y: 0 },
    };
    finalizeBounds(placed);
    // Intersection check against non-adjacent placed triangles.
    for (const existing of placedList) {
      if (sharesAnyVertex(mesh, existing.triangle, childTriangle)) continue;
      if (trianglesIntersect2D(points, existing.points)) return null;
    }
    placedByTriangle.set(childTriangle, placed);
    placedList.push(placed);
    islandOf.set(childTriangle, parentIsland);
    return placed;
  };

  for (let seed = 0; seed < triCount; seed++) {
    if (placedByTriangle.has(seed)) continue;
    placeRoot(seed);
    const queue = [seed];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const currentPlaced = placedByTriangle.get(current)!;
      const currentIsland = islandOf.get(current)!;
      for (const neighbor of adjacency.get(current) ?? []) {
        if (placedByTriangle.has(neighbor)) continue;
        const shared = sharedEdges.get(edgeKey(
          ...sharedVerticesBetween(mesh, current, neighbor)
        ));
        if (!shared) continue;
        // Split at sharp creases when sharpCreaseSplitDeg is configured
        if (shared.dihedralDeg >= sharpCreaseSplitDeg) continue;
        const reflected = reflectChild(
          currentPlaced,
          currentIsland,
          neighbor,
          shared.vertexA,
          shared.vertexB
        );
        if (!reflected) continue; // cut edge
        queue.push(neighbor);
      }
    }
  }

  // 3. Merge coplanar neighbors into islands ---------------------------------
  const parent = new Map<number, number>();
  const find = (x: number): number => {
    let root = x;
    while (parent.get(root) !== root) root = parent.get(root)!;
    return root;
  };
  for (const t of placedByTriangle.keys()) parent.set(t, t);
  for (const [, shared] of sharedEdges) {
    if (!placedByTriangle.has(shared.triangleA) || !placedByTriangle.has(shared.triangleB)) {
      continue;
    }
    if (islandOf.get(shared.triangleA) !== islandOf.get(shared.triangleB)) continue;
    if (shared.dihedralDeg < foldThreshold) {
      parent.set(find(shared.triangleA), find(shared.triangleB));
    }
  }

  const islandRoots = new Map<number, number[]>();
  for (const t of placedByTriangle.keys()) {
    const root = find(t);
    const list = islandRoots.get(root) ?? [];
    list.push(t);
    islandRoots.set(root, list);
  }

  const sortedRoots = [...islandRoots.keys()].sort(
    (a, b) => islandRoots.get(a)![0] - islandRoots.get(b)![0]
  );
  const islandIdOfRoot = new Map<number, string>();
  sortedRoots.forEach((root, i) => islandIdOfRoot.set(root, `I${i + 1}`));

  // Deterministic seam numbering across all cut edges in this part
  const seamNumbers = new Map<string, number>();
  let nextSeamNumber = 1;
  const getSeamNumber = (key: string): number => {
    const existing = seamNumbers.get(key);
    if (existing !== undefined) return existing;
    const assigned = nextSeamNumber++;
    seamNumbers.set(key, assigned);
    return assigned;
  };

  // 4. Island outlines, fold lines, glue tabs --------------------------------
  const islands: UnfoldedIsland[] = [];

  for (const root of sortedRoots) {
    const triangles = islandRoots.get(root)!;
    const islandId = islandIdOfRoot.get(root)!;

    const edgeUses = new Map<
      string,
      { count: number; a: number; b: number; from: Point2; to: Point2; t: number }
    >();
    const foldLines: UnfoldedFoldLine[] = [];

    for (const t of triangles) {
      const placed = placedByTriangle.get(t)!;
      const triIndices = triVertices(mesh, t);
      for (let k = 0; k < 3; k++) {
        const va = triIndices[k];
        const vb = triIndices[(k + 1) % 3];
        const key = edgeKey(va, vb);
        const existing = edgeUses.get(key);
        if (existing) {
          existing.count += 1;
        } else {
          edgeUses.set(key, {
            count: 1,
            a: va,
            b: vb,
            from: placed.points[k],
            to: placed.points[(k + 1) % 3],
            t,
          });
        }
        // Fold lines: shared edges within the same flat island.
        const shared = sharedEdges.get(key);
        if (shared && shared.dihedralDeg >= foldThreshold) {
          const other =
            shared.triangleA === t ? shared.triangleB : shared.triangleA;
          if (
            islandRoots.get(find(other)) === islandRoots.get(root) &&
            !foldLines.some(
              (f) =>
                samePoint(f.from, placed.points[k]) &&
                samePoint(f.to, placed.points[(k + 1) % 3])
            )
          ) {
            const nA = triangleNormal(mesh, t);
            const nB = triangleNormal(mesh, other);
            const eA = vertexAt(mesh, va);
            const eB = vertexAt(mesh, vb);
            const edgeDir = { x: eB.x - eA.x, y: eB.y - eA.y, z: eB.z - eA.z };
            const crossN = {
              x: nA.y * nB.z - nA.z * nB.y,
              y: nA.z * nB.x - nA.x * nB.z,
              z: nA.x * nB.y - nA.y * nB.x,
            };
            const triple =
              crossN.x * edgeDir.x + crossN.y * edgeDir.y + crossN.z * edgeDir.z;
            foldLines.push({
              from: placed.points[k],
              to: placed.points[(k + 1) % 3],
              type: triple > 0 ? "mountain" : "valley",
              dihedralDeg: shared.dihedralDeg,
            });
          }
        }
      }
    }

    const boundaryEdges: Array<[Point2, Point2]> = [];
    const glueTabs: UnfoldedGlueTab[] = [];
    for (const [, usage] of edgeUses) {
      if (usage.count !== 1) continue;
      const edge2d: [Point2, Point2] = [usage.from, usage.to];
      boundaryEdges.push(edge2d);

      const eKey = edgeKey(usage.a, usage.b);
      const shared = sharedEdges.get(eKey);
      const seamNumber = getSeamNumber(eKey);
      let glueTarget: string;
      if (shared) {
        const other =
          shared.triangleA === usage.t ? shared.triangleB : shared.triangleA;
        const otherRoot = find(other);
        glueTarget = `#${seamNumber} -> ${islandIdOfRoot.get(otherRoot) ?? "self"}`;
      } else {
        glueTarget = `#${seamNumber} -> adj`;
      }
      const tab = buildTab(edge2d[0], edge2d[1], tabDepth);
      if (tab) {
        glueTabs.push({ points: tab, edge: edge2d, glueTarget, seamNumber });
      }
    }

    const outline = stitchLoops(boundaryEdges);
    if (outline.length < 3) continue;

    islands.push({
      islandId,
      outline,
      foldLines,
      glueTabs,
      triangleCount: triangles.length,
      bounds: outlineBounds(outline),
      ...(options.fillColorHex ? { fillColorHex: options.fillColorHex } : {}),
    });
  }

  return { partCode, islands };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function triVertices(mesh: TriangleMesh, triangle: number): [number, number, number] {
  return [
    mesh.indices[triangle * 3],
    mesh.indices[triangle * 3 + 1],
    mesh.indices[triangle * 3 + 2],
  ];
}

function sharedVerticesBetween(
  mesh: TriangleMesh,
  triA: number,
  triB: number
): [number, number] {
  const setA = new Set(triVertices(mesh, triA));
  const shared: number[] = [];
  for (const vi of triVertices(mesh, triB)) {
    if (setA.has(vi)) shared.push(vi);
  }
  return [shared[0], shared[1] ?? shared[0]];
}

function sharesAnyVertex(mesh: TriangleMesh, a: number, b: number): boolean {
  const setA = new Set(triVertices(mesh, a));
  return triVertices(mesh, b).some((vi) => setA.has(vi));
}

function dist3(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }): number {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function cross2(o: Point2, a: Point2, b: Point2): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

function samePoint(a: Point2, b: Point2): boolean {
  return Math.abs(a.x - b.x) < 1e-4 && Math.abs(a.y - b.y) < 1e-4;
}

function finalizeBounds(placed: Placed): void {
  const xs = placed.points.map((p) => p.x);
  const ys = placed.points.map((p) => p.y);
  placed.boundsMin = { x: Math.min(...xs), y: Math.min(...ys) };
  placed.boundsMax = { x: Math.max(...xs), y: Math.max(...ys) };
}

function segmentsIntersect(p1: Point2, p2: Point2, p3: Point2, p4: Point2): boolean {
  const d1 = cross2(p3, p4, p1);
  const d2 = cross2(p3, p4, p2);
  const d3 = cross2(p1, p2, p3);
  const d4 = cross2(p1, p2, p4);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  // Collinear-touching counts as contact, not intersection overlap.
  return false;
}

function pointInTriangle(p: Point2, tri: [Point2, Point2, Point2]): boolean {
  const d1 = cross2(tri[0], tri[1], p);
  const d2 = cross2(tri[1], tri[2], p);
  const d3 = cross2(tri[2], tri[0], p);
  const hasNeg = d1 < -1e-9 || d2 < -1e-9 || d3 < -1e-9;
  const hasPos = d1 > 1e-9 || d2 > 1e-9 || d3 > 1e-9;
  return !(hasNeg && hasPos);
}

function trianglesIntersect2D(a: [Point2, Point2, Point2], b: [Point2, Point2, Point2]): boolean {
  for (let i = 0; i < 3; i++) {
    const a1 = a[i];
    const a2 = a[(i + 1) % 3];
    for (let j = 0; j < 3; j++) {
      if (segmentsIntersect(a1, a2, b[j], b[(j + 1) % 3])) return true;
    }
  }
  return (
    pointInTriangle(a[0], b) ||
    pointInTriangle(b[0], a)
  );
}

function buildTab(
  from: Point2,
  to: Point2,
  depthMm: number
): [Point2, Point2, Point2, Point2] | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) return null;
  const depth = Math.min(depthMm, len * 0.35);
  const inset = Math.min(len * TAB_INSET_RATIO, depth * 2);
  const ux = dx / len;
  const uy = dy / len;
  // Interior is on the LEFT of from→to, so the tab extends to the RIGHT.
  const nx = uy;
  const ny = -ux;
  return [
    { x: from.x + ux * inset, y: from.y + uy * inset },
    { x: from.x + ux * inset + nx * depth, y: from.y + uy * inset + ny * depth },
    { x: to.x - ux * inset + nx * depth, y: to.y - uy * inset + ny * depth },
    { x: to.x - ux * inset, y: to.y - uy * inset },
  ];
}

function stitchLoops(edges: Array<[Point2, Point2]>): Point2[] {
  if (edges.length === 0) return [];
  const remaining = [...edges];
  const start = remaining[0][0];
  const loop: Point2[] = [start];
  let current = remaining[0][1];
  remaining.splice(0, 1);
  let guard = edges.length + 2;
  while (guard-- > 0) {
    if (samePoint(current, start)) break;
    loop.push(current);
    const idx = remaining.findIndex(
      ([a, b]) => samePoint(a, current) || samePoint(b, current)
    );
    if (idx < 0) break;
    const [a, b] = remaining[idx];
    remaining.splice(idx, 1);
    current = samePoint(a, current) ? b : a;
  }
  return loop;
}

function outlineBounds(outline: Point2[]): { min: Point2; max: Point2 } {
  const min = { x: Infinity, y: Infinity };
  const max = { x: -Infinity, y: -Infinity };
  for (const p of outline) {
    min.x = Math.min(min.x, p.x);
    min.y = Math.min(min.y, p.y);
    max.x = Math.max(max.x, p.x);
    max.y = Math.max(max.y, p.y);
  }
  return { min, max };
}
