import { describe, expect, it } from "vitest";
import { buildCubeMesh } from "../helpers/mesh";
import { exportObj, parseObj } from "@/server/engine3d/mesh/obj-io";
import { exportStl } from "@/server/engine3d/mesh/stl-io";
import { exportGlb, parseGlb } from "@/server/engine3d/mesh/glb-io";
import { ValidationError } from "@/server/http/errors";

describe("OBJ I/O", () => {
  it("round-trips a mesh with per-part groups", () => {
    const cubeA = buildCubeMesh(2, [0, 0, 0]);
    const cubeB = buildCubeMesh(2, [5, 0, 0]);
    const objText = exportObj([
      { name: "part_A", mesh: cubeA },
      { name: "part_B", mesh: cubeB },
    ], "test export");

    const parsed = parseObj(objText);
    expect(parsed.mesh.indices.length / 3).toBe(24);
    expect(parsed.mesh.positions.length / 3).toBe(16);
    expect([...parsed.groups.keys()].sort()).toEqual(["part_A", "part_B"]);
    expect(parsed.groups.get("part_A")).toHaveLength(12);
  });

  it("fans polygons with more than 3 vertices into triangles", () => {
    const quad = `v 0 0 0\nv 1 0 0\nv 1 1 0\nv 0 1 0\nf 1 2 3 4\n`;
    const parsed = parseObj(quad);
    expect(parsed.mesh.indices.length / 3).toBe(2);
  });

  it("supports negative (relative) face indices", () => {
    const text = `v 0 0 0\nv 1 0 0\nv 0 1 0\nf -3 -2 -1\n`;
    const parsed = parseObj(text);
    expect(parsed.mesh.indices).toEqual([0, 1, 2]);
  });

  it("throws a ValidationError for corrupt faces and empty geometry", () => {
    expect(() => parseObj("v 0 0 0\nf 1 2 9\n")).toThrow(ValidationError);
    expect(() => parseObj("# only a comment\n")).toThrow(ValidationError);
    expect(() => parseObj("v 0 0 0\nf x y z\n")).toThrow(ValidationError);
  });
});

describe("STL export", () => {
  it("emits a valid ASCII STL for a cube", () => {
    const stl = exportStl(buildCubeMesh(), "unit_cube");
    expect(stl.startsWith("solid unit_cube")).toBe(true);
    expect(stl.trimEnd().endsWith("endsolid unit_cube")).toBe(true);
    expect(stl.match(/facet normal/g)).toHaveLength(12);
    expect(stl.match(/outer loop/g)).toHaveLength(12);
  });
});

describe("GLB I/O", () => {
  it("round-trips per-part nodes with base colors through export → parse", () => {
    const glbBytes = exportGlb([
      { name: "Body", mesh: buildCubeMesh(2, [0, 0, 0]), colorLinearRgb: [0.8, 0.4, 0.1] },
      { name: "Head", mesh: buildCubeMesh(1, [0, 3, 0]), colorLinearRgb: [0.9, 0.9, 0.9] },
    ]);

    const parsed = parseGlb(glbBytes);
    expect(parsed.mesh.indices.length / 3).toBe(24);
    expect(parsed.mesh.positions.length / 3).toBe(16);
    expect([...parsed.nodes.keys()].sort()).toEqual(["Body", "Head"]);
    // Node grouping: each node owns exactly its 12 triangles.
    expect(parsed.nodes.get("Body")).toHaveLength(12);
    expect(parsed.nodes.get("Head")).toHaveLength(12);

    // Geometry preserved: parse the single-part export and compare bounds.
    const single = parseGlb(exportGlb([{ name: "S", mesh: buildCubeMesh(2), colorLinearRgb: [1, 1, 1] }]));
    const xs: number[] = [];
    for (let i = 0; i < single.mesh.positions.length; i += 3) xs.push(single.mesh.positions[i]);
    expect(Math.max(...xs)).toBeCloseTo(1, 5);
    expect(Math.min(...xs)).toBeCloseTo(-1, 5);
  });

  it("rejects non-GLB payloads with a ValidationError", () => {
    const fake = new Uint8Array(64);
    fake.set([0x4e, 0x45, 0x53, 0x1a], 0); // "NES^Z" magic — clearly not glTF
    expect(() => parseGlb(fake)).toThrow(ValidationError);
  });

  it("rejects a truncated GLB missing its binary chunk", () => {
    const glb = exportGlb([{ name: "S", mesh: buildCubeMesh(), colorLinearRgb: [1, 1, 1] }]);
    const truncated = glb.subarray(0, 20); // JSON header only
    expect(() => parseGlb(truncated)).toThrow(ValidationError);
  });
});
