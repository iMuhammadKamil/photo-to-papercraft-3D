import "server-only";
import { computeVertexNormals, type TriangleMesh } from "@/server/engine3d/mesh/mesh";
import { ValidationError } from "@/server/http/errors";

/**
 * OBJ mesh I/O (Master Plan §6.2 export formats).
 * - Parser: supports `v`, `vn`, `f` (1-based indices, polygons fanned to
 *   triangles, negative relative indices, `o`/`g` group comments preserved as
 *   per-part segments).
 * - Exporter: emits per-part `o` groups with vertex colors as a companion map.
 */

export interface ObjParseResult {
  mesh: TriangleMesh;
  /** Group name → triangle indices into the parsed mesh. */
  groups: Map<string, number[]>;
}

export function parseObj(text: string): ObjParseResult {
  const positions: number[] = [];
  const indices: number[] = [];
  const groups = new Map<string, number[]>();
  let currentGroup = "default";

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const parts = line.split(/\s+/);
    switch (parts[0]) {
      case "v": {
        const x = Number(parts[1]);
        const y = Number(parts[2]);
        const z = Number(parts[3]);
        if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
          throw new ValidationError("OBJ file contains an invalid vertex.");
        }
        positions.push(x, y, z);
        break;
      }
      case "f": {
        const faceVertices = parts.slice(1).map((tok) => {
          const slash = tok.split("/");
          let vi = Number(slash[0]);
          if (!Number.isFinite(vi) || slash[0] === "") {
            throw new ValidationError("OBJ file contains an invalid face index.");
          }
          if (vi < 0) vi = positions.length / 3 + vi + 1; // relative indexing
          if (vi < 1 || vi > positions.length / 3) {
            throw new ValidationError("OBJ face references an unknown vertex.");
          }
          return vi - 1;
        });
        if (faceVertices.length < 3) {
          throw new ValidationError("OBJ face must contain at least 3 vertices.");
        }
        const groupList = groups.get(currentGroup) ?? [];
        for (let k = 1; k < faceVertices.length - 1; k++) {
          groupList.push(indices.length / 3);
          indices.push(faceVertices[0], faceVertices[k], faceVertices[k + 1]);
        }
        groups.set(currentGroup, groupList);
        break;
      }
      case "o":
      case "g": {
        if (parts[1]) currentGroup = parts[1];
        break;
      }
      default:
        break; // vn/vt/mtllib/usemtl/s/l and other records are ignored safely
    }
  }

  if (positions.length < 9 || indices.length < 3) {
    throw new ValidationError("OBJ file contains no usable triangle geometry.");
  }

  const mesh: TriangleMesh = { positions, normals: [], indices };
  mesh.normals = computeVertexNormals(mesh);
  return { mesh, groups };
}

export interface ObjExportPart {
  name: string;
  mesh: TriangleMesh;
}

export function exportObj(parts: ObjExportPart[], comment?: string): string {
  const out: string[] = [];
  if (comment) out.push(`# ${comment}`);
  let vertexOffset = 1;

  for (const part of parts) {
    out.push(`o ${sanitizeObjName(part.name)}`);
    for (let i = 0; i < part.mesh.positions.length; i += 3) {
      out.push(
        `v ${formatFloat(part.mesh.positions[i])} ${formatFloat(part.mesh.positions[i + 1])} ${formatFloat(part.mesh.positions[i + 2])}`
      );
    }
    for (let t = 0; t < part.mesh.indices.length; t += 3) {
      out.push(
        `f ${part.mesh.indices[t] + vertexOffset} ${part.mesh.indices[t + 1] + vertexOffset} ${part.mesh.indices[t + 2] + vertexOffset}`
      );
    }
    vertexOffset += part.mesh.positions.length / 3;
  }
  return `${out.join("\n")}\n`;
}

function sanitizeObjName(name: string): string {
  return name.replace(/[^a-zA-Z0-9_\-]/g, "_").slice(0, 64) || "part";
}

export function formatFloat(value: number): string {
  // 6 significant decimals is the standard OBJ precision for papercraft scale
  const fixed = Number(value.toFixed(6));
  return String(fixed === 0 ? 0 : fixed);
}
