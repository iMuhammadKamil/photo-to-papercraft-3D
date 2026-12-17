import "server-only";
import { triangleNormal, type TriangleMesh } from "@/server/engine3d/mesh/mesh";

/**
 * ASCII STL export (Master Plan §6.2). Normals are recomputed from winding so
 * slicing tools receive consistent orientation regardless of source normals.
 */
export function exportStl(mesh: TriangleMesh, name: string): string {
  const lines: string[] = [`solid ${sanitizeStlName(name)}`];
  for (let t = 0; t < mesh.indices.length / 3; t++) {
    const n = triangleNormal(mesh, t);
    lines.push(
      `  facet normal ${fmt(n.x)} ${fmt(n.y)} ${fmt(n.z)}`
    );
    lines.push("    outer loop");
    for (let k = 0; k < 3; k++) {
      const vi = mesh.indices[t * 3 + k] * 3;
      lines.push(
        `      vertex ${fmt(mesh.positions[vi])} ${fmt(mesh.positions[vi + 1])} ${fmt(mesh.positions[vi + 2])}`
      );
    }
    lines.push("    endloop");
    lines.push("  endfacet");
  }
  lines.push(`endsolid ${sanitizeStlName(name)}`);
  return `${lines.join("\n")}\n`;
}

function fmt(v: number): string {
  const fixed = Number(v.toExponential(6));
  return String(fixed === 0 ? "0.000000e+0" : fixed);
}

function sanitizeStlName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 64) || "model";
}
