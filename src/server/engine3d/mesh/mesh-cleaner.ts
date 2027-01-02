import "server-only";
import { MeshoptSimplifier } from "meshoptimizer";
import type { TriangleMesh } from "@/server/engine3d/mesh/mesh";

/**
 * Phase 4 Mesh Cleaner & Reducer:
 * 1. Merge duplicate vertices (spatial welding)
 * 2. Delete floating disconnected pieces (keep largest connected component)
 * 3. Fill open boundary holes (loop fan triangulation)
 * 4. Reduce face count with `meshoptimizer` (Easy 200, Medium 400, Hard 800)
 * 5. Verify closed manifold edges (every edge joins exactly two faces)
 */

export const TARGET_FACES_BY_QUALITY = {
  SIMPLE: 200,
  STANDARD: 400,
  DETAILED: 800,
} as const;

export interface ManifoldCheckResult {
  isClosedManifold: boolean;
  boundaryEdges: number;
  nonManifoldEdges: number;
  totalEdges: number;
}

export interface CleanReduceResult {
  mesh: TriangleMesh;
  mergedVerticesRemoved: number;
  floatingFacesRemoved: number;
  holesFilledFaces: number;
  manifold: ManifoldCheckResult;
}

function edgeKey(a: number, b: number): string {
  return a < b ? `${a}_${b}` : `${b}_${a}`;
}

export function mergeDuplicateVertices(
  mesh: TriangleMesh,
  epsilon = 1e-5
): { mesh: TriangleMesh; removed: number } {
  const inv = 1 / epsilon;
  const map = new Map<string, number>();
  const newPositions: number[] = [];
  const remap = new Uint32Array(mesh.positions.length / 3);
  let nextIdx = 0;

  for (let i = 0; i < mesh.positions.length / 3; i++) {
    const x = mesh.positions[i * 3];
    const y = mesh.positions[i * 3 + 1];
    const z = mesh.positions[i * 3 + 2];
    const key = `${Math.round(x * inv)}_${Math.round(y * inv)}_${Math.round(z * inv)}`;
    const existing = map.get(key);
    if (existing !== undefined) {
      remap[i] = existing;
    } else {
      map.set(key, nextIdx);
      remap[i] = nextIdx++;
      newPositions.push(x, y, z);
    }
  }

  const cleanIndices: number[] = [];
  for (let t = 0; t < mesh.indices.length; t += 3) {
    const a = remap[mesh.indices[t]];
    const b = remap[mesh.indices[t + 1]];
    const c = remap[mesh.indices[t + 2]];
    if (a !== b && b !== c && a !== c) {
      cleanIndices.push(a, b, c);
    }
  }

  const removed = mesh.positions.length / 3 - nextIdx;
  return {
    mesh: {
      positions: newPositions,
      normals: [],
      indices: cleanIndices,
    },
    removed,
  };
}

export function removeFloatingComponents(
  mesh: TriangleMesh
): { mesh: TriangleMesh; removedFaces: number } {
  const triCount = mesh.indices.length / 3;
  if (triCount <= 1) return { mesh, removedFaces: 0 };

  // Build triangle adjacency via shared vertices
  const vertToTris = new Map<number, number[]>();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const v = mesh.indices[t * 3 + k];
      const list = vertToTris.get(v);
      if (list) list.push(t);
      else vertToTris.set(v, [t]);
    }
  }

  const visited = new Uint8Array(triCount);
  let largest: number[] = [];

  for (let t = 0; t < triCount; t++) {
    if (visited[t]) continue;
    const comp: number[] = [];
    const stack = [t];
    visited[t] = 1;
    while (stack.length > 0) {
      const cur = stack.pop()!;
      comp.push(cur);
      for (let k = 0; k < 3; k++) {
        const neighbors = vertToTris.get(mesh.indices[cur * 3 + k]) ?? [];
        for (const n of neighbors) {
          if (!visited[n]) {
            visited[n] = 1;
            stack.push(n);
          }
        }
      }
    }
    if (comp.length > largest.length) {
      largest = comp;
    }
  }

  if (largest.length === triCount) {
    return { mesh, removedFaces: 0 };
  }

  // Compact positions and indices for the largest component
  const remap = new Map<number, number>();
  const newPositions: number[] = [];
  const newIndices: number[] = [];
  for (const t of largest) {
    for (let k = 0; k < 3; k++) {
      const oldV = mesh.indices[t * 3 + k];
      let newV = remap.get(oldV);
      if (newV === undefined) {
        newV = newPositions.length / 3;
        remap.set(oldV, newV);
        newPositions.push(
          mesh.positions[oldV * 3],
          mesh.positions[oldV * 3 + 1],
          mesh.positions[oldV * 3 + 2]
        );
      }
      newIndices.push(newV);
    }
  }

  return {
    mesh: {
      positions: newPositions,
      normals: [],
      indices: newIndices,
    },
    removedFaces: triCount - largest.length,
  };
}

export function fillBoundaryHoles(
  mesh: TriangleMesh
): { mesh: TriangleMesh; addedFaces: number } {
  const directed = new Map<string, number>();
  const triCount = mesh.indices.length / 3;
  for (let t = 0; t < triCount; t++) {
    const a = mesh.indices[t * 3];
    const b = mesh.indices[t * 3 + 1];
    const c = mesh.indices[t * 3 + 2];
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const k = `${u}_${v}`;
      directed.set(k, (directed.get(k) ?? 0) + 1);
    }
  }

  // Boundary directed edges have no opposite half-edge
  const nextOf = new Map<number, number>();
  for (const key of directed.keys()) {
    const [u, v] = key.split("_").map(Number);
    if (!directed.has(`${v}_${u}`)) {
      // Opposite direction closes the hole with matching winding
      nextOf.set(v, u);
    }
  }

  if (nextOf.size === 0) return { mesh, addedFaces: 0 };

  const newIndices = Array.from(mesh.indices);
  const visited = new Set<number>();
  let addedFaces = 0;

  for (const start of nextOf.keys()) {
    if (visited.has(start)) continue;
    const loop: number[] = [];
    let cur: number | undefined = start;
    while (cur !== undefined && !visited.has(cur) && loop.length < 256) {
      visited.add(cur);
      loop.push(cur);
      cur = nextOf.get(cur);
    }
    if (cur === start && loop.length >= 3) {
      const anchor = loop[0];
      for (let i = 1; i + 1 < loop.length; i++) {
        newIndices.push(anchor, loop[i], loop[i + 1]);
        addedFaces++;
      }
    }
  }

  return {
    mesh: {
      positions: mesh.positions,
      normals: [],
      indices: newIndices,
    },
    addedFaces,
  };
}

export function checkClosedManifold(mesh: TriangleMesh): ManifoldCheckResult {
  const edgeCounts = new Map<string, number>();
  const triCount = mesh.indices.length / 3;
  for (let t = 0; t < triCount; t++) {
    const a = mesh.indices[t * 3];
    const b = mesh.indices[t * 3 + 1];
    const c = mesh.indices[t * 3 + 2];
    for (const [u, v] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      const k = edgeKey(u, v);
      edgeCounts.set(k, (edgeCounts.get(k) ?? 0) + 1);
    }
  }

  let boundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const count of edgeCounts.values()) {
    if (count === 1) boundaryEdges++;
    else if (count > 2) nonManifoldEdges++;
  }

  return {
    isClosedManifold:
      edgeCounts.size > 0 && boundaryEdges === 0 && nonManifoldEdges === 0,
    boundaryEdges,
    nonManifoldEdges,
    totalEdges: edgeCounts.size,
  };
}

export async function reduceMeshWithMeshoptimizer(
  mesh: TriangleMesh,
  targetFaces: number
): Promise<TriangleMesh> {
  const currentFaces = mesh.indices.length / 3;
  if (currentFaces <= targetFaces || targetFaces < 4) {
    return mesh;
  }

  await MeshoptSimplifier.ready;
  const targetIndexCount = Math.max(12, Math.floor(targetFaces) * 3);
  const [simplifiedIndices] = MeshoptSimplifier.simplify(
    new Uint32Array(mesh.indices),
    new Float32Array(mesh.positions),
    3,
    targetIndexCount,
    0.05
  );

  if (simplifiedIndices.length < 12) {
    return mesh;
  }

  // Compact unused vertices
  const remap = new Map<number, number>();
  const positions: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < simplifiedIndices.length; i++) {
    const oldV = simplifiedIndices[i];
    let newV = remap.get(oldV);
    if (newV === undefined) {
      newV = positions.length / 3;
      remap.set(oldV, newV);
      positions.push(
        mesh.positions[oldV * 3],
        mesh.positions[oldV * 3 + 1],
        mesh.positions[oldV * 3 + 2]
      );
    }
    indices.push(newV);
  }

  return {
    positions,
    normals: [],
    indices,
  };
}

export async function cleanAndReduceMesh(
  mesh: TriangleMesh,
  qualityLevel: "SIMPLE" | "STANDARD" | "DETAILED"
): Promise<CleanReduceResult> {
  const merged = mergeDuplicateVertices(mesh);
  const connected = removeFloatingComponents(merged.mesh);
  const filled = fillBoundaryHoles(connected.mesh);
  const targetFaces = TARGET_FACES_BY_QUALITY[qualityLevel];
  const reduced = await reduceMeshWithMeshoptimizer(filled.mesh, targetFaces);
  const manifold = checkClosedManifold(reduced);

  return {
    mesh: reduced,
    mergedVerticesRemoved: merged.removed,
    floatingFacesRemoved: connected.removedFaces,
    holesFilledFaces: filled.addedFaces,
    manifold,
  };
}
