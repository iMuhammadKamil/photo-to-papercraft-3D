import { describe, expect, it } from "vitest";
import {
  computeGlueTabState,
  computePanelFoldAngle,
  computePartFoldState,
} from "@/lib/fold-math";

describe("3D Studio fold animation math", () => {
  it("guarantees exact 0% flat and 100% sealed/docked endpoints across all parts and orders", () => {
    for (const totalParts of [1, 4, 7, 10]) {
      for (let step = 1; step <= totalParts; step++) {
        const at0 = computePartFoldState(0, step, totalParts, false);
        expect(at0.partFold).toBe(0);
        expect(at0.dockT).toBe(0);

        const at1 = computePartFoldState(1, step, totalParts, false);
        expect(at1.partFold).toBe(1);
        expect(at1.dockT).toBe(1);
      }
    }
  });

  it("folds panels monotonically and closes every foldOrder cleanly to target angle", () => {
    const target = Math.PI / 2;
    for (const order of [0, 0.08, 0.14, 0.22, 0.35, 1, 2]) {
      expect(computePanelFoldAngle(target, 0, order)).toBe(0);
      expect(computePanelFoldAngle(target, 1, order)).toBeCloseTo(target, 6);

      let prev = 0;
      for (let pct = 0; pct <= 100; pct += 5) {
        const angle = computePanelFoldAngle(target, pct / 100, order);
        expect(angle).toBeGreaterThanOrEqual(prev - 1e-9);
        expect(angle).toBeLessThanOrEqual(target + 1e-9);
        prev = angle;
      }
    }
  });

  it("completes box folding before heavy docking to prevent mid-air clipping", () => {
    const at50 = computePartFoldState(0.5, 1, 7, false);
    expect(at50.partFold).toBeGreaterThan(0.8);
    expect(at50.dockT).toBeLessThan(0.1);
  });

  it("tucks glue tabs smoothly and hides them once sealed", () => {
    expect(computeGlueTabState(0).visible).toBe(true);
    expect(computeGlueTabState(0).tuckAngle).toBeCloseTo(0, 6);
    expect(computeGlueTabState(0.5).tuckAngle).toBeLessThan(0);
    expect(computeGlueTabState(1).visible).toBe(false);
  });
});
