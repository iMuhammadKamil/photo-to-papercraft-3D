import { describe, expect, it } from "vitest";
import { composeGuestWorkbench } from "@/server/engine3d/workbench-composer";
import { NotFoundError } from "@/server/http/errors";

const checkpoint = {
  stages: {
    IMAGE_ANALYZING: {
      subjectName: "Pembroke Welsh Corgi",
      summary: "A friendly herding dog sculpted in low-poly paper.",
      difficulty: "Intermediate",
      parts: [
        {
          partCode: "A",
          name: "Body",
          colorHex: "#E07A38",
          accentColorHex: "#F5EFE6",
          description: "Main torso module.",
          functionText: "Core structural volume.",
          materialText: "250 gsm cardstock",
          connectionsSummary: "Connects head and legs.",
          educationalFacts: "Corgis are herding dogs from Wales.",
          approximatePosition: { x: 0.1, y: 0.2, z: 0.3 },
        },
        {
          partCode: "B",
          name: "Head",
          colorHex: "#2B5B84",
          description: "Head module with snout.",
          approximatePosition: { x: 0.5, y: 0.8, z: 0.2 },
        },
      ],
    },
    GEOMETRY_PROCESSING: {
      polygonCount: 4210,
      partSummaries: [
        { partCode: "A", name: "Body", colorHex: "#E07A38", polygonCount: 2600, explodeVector: { x: 0, y: 1.2, z: 0 } },
        { partCode: "B", name: "Head", colorHex: "#2B5B84", polygonCount: 1610, explodeVector: { x: 0, y: 2.0, z: 0 } },
      ],
      connections: [
        {
          fromPartCode: "A",
          toPartCode: "B",
          connectionLabel: "head-to-body tab joint",
          anchorFrom: { x: 0, y: 1, z: 0 },
          anchorTo: { x: 0, y: 2, z: 0 },
        },
        { fromPartCode: "A", toPartCode: "", connectionLabel: "dangling" },
      ],
    },
  },
};

describe("Guest workbench composer (checkpoint → workbench payload)", () => {
  it("merges geometry summaries with vision analysis parts", () => {
    const payload = composeGuestWorkbench("job-1", checkpoint);

    expect(payload.title).toBe("Pembroke Welsh Corgi");
    expect(payload.difficulty).toBe("Intermediate");
    expect(payload.totalPolygons).toBe(4210);
    expect(payload.partsCount).toBe(2);
    expect(payload.parts).toHaveLength(2);

    const body = payload.parts[0];
    expect(body.partCode).toBe("A");
    expect(body.educationalFacts).toContain("Wales");
    expect(body.materialText).toBe("250 gsm cardstock");
    expect(body.explodeVector).toEqual({ x: 0, y: 1.2, z: 0 });
    expect(body.assembledPosition).toEqual({ x: 0.1, y: 0.2, z: 0.3 });
    expect(body.stepOrder).toBe(1);

    // Missing vision fields fall back to sensible defaults.
    const head = payload.parts[1];
    expect(head.materialText).toBe("200–250 gsm cardstock");
    expect(head.functionText).toBe("Contributes to the overall sculpted silhouette.");
    expect(head.stepOrder).toBe(2);
  });

  it("filters malformed connections without dropping valid ones", () => {
    const payload = composeGuestWorkbench("job-1", checkpoint);
    expect(payload.connections).toHaveLength(1);
    expect(payload.connections[0]).toMatchObject({
      fromPartCode: "A",
      toPartCode: "B",
      label: "head-to-body tab joint",
    });
  });

  it("throws NotFoundError when the job has no geometry summaries yet", () => {
    expect(() =>
      composeGuestWorkbench("job-2", { stages: { IMAGE_ANALYZING: { parts: [] } } })
    ).toThrow(NotFoundError);
  });

  it("never crashes on an empty checkpoint", () => {
    expect(() => composeGuestWorkbench("job-3", {})).toThrow(NotFoundError);
  });
});
