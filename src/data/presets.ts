import {
  AnalysisResult,
  AnalyzedPartSpec,
  DetailLevel,
  FoldPanel3D,
  PaperApplique3D,
  PapercraftModel,
  PapercraftPart,
  PartNet2D,
  PartRole,
} from "@/types/papercraft";

export type PresetKey = "corgi" | "fox" | "cat";

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function darkenHex(hex: string, factor = 0.85): string {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return hex;
  const r = Math.max(
    0,
    Math.min(255, Math.round(parseInt(clean.slice(0, 2), 16) * factor))
  );
  const g = Math.max(
    0,
    Math.min(255, Math.round(parseInt(clean.slice(2, 4), 16) * factor))
  );
  const b = Math.max(
    0,
    Math.min(255, Math.round(parseInt(clean.slice(4, 6), 16) * factor))
  );
  return `#${r.toString(16).padStart(2, "0")}${g
    .toString(16)
    .padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

/** Helper to generate a regular N-gon in 2D panel coordinates [x, z]. */
function poly2D(
  cx: number,
  cz: number,
  rx: number,
  rz: number,
  sides = 6,
  rot = 0
): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * Math.PI * 2;
    pts.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]);
  }
  return pts;
}

interface BoxNetColors {
  bottom: string;
  top: string;
  front: string;
  back: string;
  left: string;
  right: string;
}

/**
 * Creates a mathematically exact, gap-free origami frustum net that lies completely
 * flat at 0% and folds edge-to-edge into a tapered 3D low-poly volume at 100%,
 * carrying any layered paper-cut appliques (eyes, blaze, nose, mittens) on its walls.
 */
function createFoldBoxNet(
  id: string,
  [w, h, d]: [number, number, number],
  colors: BoxNetColors,
  taperX = 1,
  taperZ = 1,
  wallAppliques?: AnalyzedPartSpec["wallAppliques"]
): FoldPanel3D {
  const wTop = w * taperX;
  const dTop = d * taperZ;
  const dx = (w - wTop) / 2;
  const dz = (d - dTop) / 2;

  const slantZ = Math.hypot(h, dz);
  const slantX = Math.hypot(h, dx);
  const angleZ = Math.atan2(h, -dz);
  const angleX = Math.atan2(h, -dx);
  const topAngle = Math.PI - angleZ;

  const hw = w / 2;
  const hwTop = wTop / 2;
  const hd = d / 2;
  const hdTop = dTop / 2;
  const hsZ = slantZ / 2;
  const hsX = slantX / 2;

  return {
    id: `${id}-bottom`,
    size: [w, d],
    shape: "rect",
    color: colors.bottom,
    creaseType: "mountain",
    offset: [0, 0, 0],
    hingePos: [0, 0, 0],
    hingeAxis: "x",
    foldAngle: 0,
    children: [
      {
        id: `${id}-back`,
        size: [w, slantZ],
        shape: "poly",
        polyPoints: [
          [-hw, hsZ],
          [hw, hsZ],
          [hwTop, -hsZ],
          [-hwTop, -hsZ],
        ],
        color: colors.back,
        appliques: wallAppliques?.back,
        creaseType: "mountain",
        glueTabEdges: ["left", "right"],
        hingePos: [0, 0, -hd],
        offset: [0, 0, -hsZ],
        hingeAxis: "x",
        foldAngle: angleZ,
        foldOrder: 0.08,
        children: [
          {
            id: `${id}-top`,
            size: [wTop, dTop],
            shape: "rect",
            color: colors.top,
            appliques: wallAppliques?.top,
            creaseType: "valley",
            glueTabEdges: ["back"],
            hingePos: [0, 0, -hsZ],
            offset: [0, 0, -hdTop],
            hingeAxis: "x",
            foldAngle: topAngle,
            foldOrder: 0.35,
          },
        ],
      },
      {
        id: `${id}-front`,
        size: [w, slantZ],
        shape: "poly",
        polyPoints: [
          [-hw, -hsZ],
          [hw, -hsZ],
          [hwTop, hsZ],
          [-hwTop, hsZ],
        ],
        color: colors.front,
        appliques: wallAppliques?.front,
        creaseType: "mountain",
        glueTabEdges: ["front"],
        hingePos: [0, 0, hd],
        offset: [0, 0, hsZ],
        hingeAxis: "x",
        foldAngle: -angleZ,
        foldOrder: 0.14,
      },
      {
        id: `${id}-left`,
        size: [slantX, d],
        shape: "poly",
        polyPoints: [
          [hsX, -hd],
          [hsX, hd],
          [-hsX, hdTop],
          [-hsX, -hdTop],
        ],
        color: colors.left,
        appliques: wallAppliques?.left,
        creaseType: "mountain",
        glueTabEdges: ["left"],
        hingePos: [-hw, 0, 0],
        offset: [-hsX, 0, 0],
        hingeAxis: "z",
        foldAngle: -angleX,
        foldOrder: 0.22,
      },
      {
        id: `${id}-right`,
        size: [slantX, d],
        shape: "poly",
        polyPoints: [
          [-hsX, -hd],
          [-hsX, hd],
          [hsX, hdTop],
          [hsX, -hdTop],
        ],
        color: colors.right,
        appliques: wallAppliques?.right,
        creaseType: "mountain",
        glueTabEdges: ["right"],
        hingePos: [hw, 0, 0],
        offset: [hsX, 0, 0],
        hingeAxis: "z",
        foldAngle: angleX,
        foldOrder: 0.22,
      },
    ],
  };
}

/**
 * Creates a crisp 3D folded origami ear pyramid with an inset inner-ear paper triangle
 * so ears have an authentic ginger/slate border framing the inner pink/buff ear hollow!
 */
function createFoldEarNet(
  id: string,
  width: number,
  height: number,
  depth: number,
  outerColor: string,
  innerColor: string
): FoldPanel3D {
  const slant = Math.hypot(height, depth / 2);
  const foldTheta = Math.atan2(height, -depth / 2);
  const hw = width / 2;
  const hd = depth / 2;
  const hs = slant / 2;

  // Framed inner-ear recess applique on the front ear facet
  const innerEarApplique: PaperApplique3D[] = [
    {
      id: `${id}-ear-hollow`,
      points: [
        [-hw * 0.58, -hs * 0.78],
        [hw * 0.58, -hs * 0.78],
        [0, hs * 0.62],
      ],
      color: innerColor,
      layer: 0,
    },
  ];

  return {
    id: `${id}-base`,
    size: [width, depth],
    shape: "rect",
    color: darkenHex(outerColor, 0.86),
    creaseType: "mountain",
    offset: [0, 0, 0],
    hingePos: [0, 0, 0],
    hingeAxis: "x",
    foldAngle: 0,
    children: [
      {
        id: `${id}-front-ear`,
        size: [width, slant],
        shape: "poly",
        polyPoints: [
          [-hw, -hs],
          [hw, -hs],
          [0, hs],
        ],
        color: outerColor,
        appliques: innerEarApplique,
        creaseType: "valley",
        glueTabEdges: ["front"],
        hingePos: [0, 0, hd],
        offset: [0, 0, hs],
        hingeAxis: "x",
        foldAngle: -foldTheta,
        foldOrder: 0.16,
      },
      {
        id: `${id}-back-ear`,
        size: [width, slant],
        shape: "poly",
        polyPoints: [
          [-hw, hs],
          [hw, hs],
          [0, -hs],
        ],
        color: darkenHex(outerColor, 0.92),
        creaseType: "mountain",
        hingePos: [0, 0, -hd],
        offset: [0, 0, -hs],
        hingeAxis: "x",
        foldAngle: foldTheta,
        foldOrder: 0.16,
      },
    ],
  };
}

function makeBoxNet2D(
  sheetNumber: number,
  w: number,
  h: number,
  d: number,
  fillMain: string,
  fillAccent: string,
  letter: string
): PartNet2D {
  const cx = 100;
  const cy = 110;
  const scale = 36;
  const sw = Math.max(24, Math.min(62, Math.round(w * scale)));
  const sh = Math.max(18, Math.min(44, Math.round(h * scale)));
  const sd = Math.max(22, Math.min(72, Math.round(d * scale)));
  const hw = sw / 2;
  const hd = sd / 2;

  return {
    sheetNumber,
    width: 200,
    height: 220,
    panels: [
      {
        id: "bottom",
        points: [
          [cx - hw, cy - hd],
          [cx + hw, cy - hd],
          [cx + hw, cy + hd],
          [cx - hw, cy + hd],
        ],
        fill: fillAccent,
        label: `${letter}1`,
      },
      {
        id: "back",
        points: [
          [cx - hw, cy - hd - sh],
          [cx + hw, cy - hd - sh],
          [cx + hw, cy - hd],
          [cx - hw, cy - hd],
        ],
        fill: fillMain,
        label: `${letter}2`,
      },
      {
        id: "top",
        points: [
          [cx - hw, cy - hd - sh - sd],
          [cx + hw, cy - hd - sh - sd],
          [cx + hw, cy - hd - sh],
          [cx - hw, cy - hd - sh],
        ],
        fill: fillMain,
        label: `${letter}3`,
      },
      {
        id: "front",
        points: [
          [cx - hw, cy + hd],
          [cx + hw, cy + hd],
          [cx + hw, cy + hd + sh],
          [cx - hw, cy + hd + sh],
        ],
        fill: fillAccent,
        label: `${letter}4`,
      },
      {
        id: "left",
        points: [
          [cx - hw - sh, cy - hd],
          [cx - hw, cy - hd],
          [cx - hw, cy + hd],
          [cx - hw - sh, cy + hd],
        ],
        fill: fillMain,
        label: `${letter}5`,
      },
      {
        id: "right",
        points: [
          [cx + hw, cy - hd],
          [cx + hw + sh, cy - hd],
          [cx + hw + sh, cy + hd],
          [cx + hw, cy + hd],
        ],
        fill: fillMain,
        label: `${letter}6`,
      },
    ],
    foldLines: [
      { from: [cx - hw, cy - hd], to: [cx + hw, cy - hd], type: "mountain" },
      { from: [cx - hw, cy + hd], to: [cx + hw, cy + hd], type: "mountain" },
      { from: [cx - hw, cy - hd], to: [cx - hw, cy + hd], type: "mountain" },
      { from: [cx + hw, cy - hd], to: [cx + hw, cy + hd], type: "mountain" },
      { from: [cx - hw, cy - hd - sh], to: [cx + hw, cy - hd - sh], type: "valley" },
    ],
    glueTabs: [
      {
        points: [
          [cx - hw, cy - hd - sh - sd],
          [cx - hw + 6, cy - hd - sh - sd - 10],
          [cx + hw - 6, cy - hd - sh - sd - 10],
          [cx + hw, cy - hd - sh - sd],
        ],
        keyLabel: `${letter}-T1`,
      },
      {
        points: [
          [cx - hw - sh, cy - hd],
          [cx - hw - sh - 9, cy - hd + 5],
          [cx - hw - sh - 9, cy + hd - 5],
          [cx - hw - sh, cy + hd],
        ],
        keyLabel: `${letter}-T2`,
      },
      {
        points: [
          [cx + hw + sh, cy - hd],
          [cx + hw + sh + 9, cy - hd + 5],
          [cx + hw + sh + 9, cy + hd - 5],
          [cx + hw + sh, cy + hd],
        ],
        keyLabel: `${letter}-T3`,
      },
    ],
  };
}

function makeEarNet2D(
  sheetNumber: number,
  fillOuter: string,
  fillInner: string,
  letter: string
): PartNet2D {
  return {
    sheetNumber,
    width: 200,
    height: 220,
    panels: [
      {
        id: "ear-l-front",
        points: [
          [38, 145],
          [85, 145],
          [61, 62],
        ],
        fill: fillInner,
        label: `${letter}1`,
      },
      {
        id: "ear-l-back",
        points: [
          [38, 145],
          [85, 145],
          [61, 198],
        ],
        fill: fillOuter,
        label: `${letter}2`,
      },
    ],
    foldLines: [{ from: [38, 145], to: [85, 145], type: "mountain" }],
    glueTabs: [
      {
        points: [
          [38, 145],
          [44, 157],
          [79, 157],
          [85, 145],
        ],
        keyLabel: `${letter}-T1`,
      },
    ],
  };
}

/** Layered paper-cut white sock cuff for Corgi paws & Cat mittens. */
function makePawSockAppliques(w: number, h: number, sockColor = "#FAF6EE"): AnalyzedPartSpec["wallAppliques"] {
  const hw = w * 0.48;
  const hh = h / 2;
  const sockBand: PaperApplique3D[] = [
    {
      id: "sock-front",
      points: [
        [-hw, -hh],
        [hw, -hh],
        [hw * 0.94, -hh * 0.05],
        [-hw * 0.94, -hh * 0.05],
      ],
      color: sockColor,
      layer: 0,
    },
  ];
  return { front: sockBand };
}

export const PRESET_ANALYSES: Record<PresetKey, AnalysisResult> = {
  // =========================================================================
  // 1. PEMBROKE WELSH CORGI — Low-slung, smiling, ginger mask + white blaze
  // =========================================================================
  corgi: {
    subjectName: "Pembroke Welsh Corgi",
    summary:
      "A low, smiling Pembroke Welsh Corgi with a white forehead blaze, framed blush ears, a fluffy chest bib and white-socked paws.",
    difficulty: "Intermediate",
    estimatedBuildTime: "60 min",
    source: "preset",
    presetKey: "corgi",
    partsList: [
      {
        letter: "A",
        name: "Saddle Torso",
        color: "#DC7434",
        accentColor: "#FAF4EA",
        faceColors: {
          top: "#D46B2C",
          bottom: "#FAF4EA",
          left: "#DC7434",
          right: "#DC7434",
          front: "#FAF4EA",
          back: "#C86226",
        },
        shapeType: "tapered-box",
        role: "body",
        dimensions: { width: 0.86, height: 0.64, depth: 1.36 },
        taper: [0.84, 0.9],
        position: [0, 0.3, -0.16],
        rotation: [0, 0, 0],
        foldSteps: [
          "Fold into a tapered torso box and glue its grey tabs inside to close. Keep it as your main anchor body.",
        ],
      },
      {
        letter: "B",
        name: "Fluffy Chest Bib",
        color: "#FAF4EA",
        accentColor: "#DC7434",
        faceColors: {
          top: "#FAF4EA",
          bottom: "#F2EAE0",
          front: "#FFFFFF",
          back: "#FAF4EA",
          left: "#FAF4EA",
          right: "#FAF4EA",
        },
        shapeType: "tapered-box",
        role: "chest",
        dimensions: { width: 0.76, height: 0.52, depth: 0.34 },
        taper: [0.76, 0.78],
        position: [0, 0.33, 0.53],
        rotation: [0.14, 0, 0],
        foldSteps: [
          "Fold the white Pembroke chest ruff into a angled shield and glue onto the front breast of Torso (A).",
        ],
      },
      {
        letter: "C",
        name: "Masked Corgi Head",
        color: "#E27C3C",
        accentColor: "#FAF4EA",
        faceColors: {
          top: "#D97232",
          bottom: "#FAF4EA",
          front: "#E27C3C",
          back: "#D46B2C",
          left: "#E07838",
          right: "#E07838",
        },
        shapeType: "tapered-box",
        role: "head",
        dimensions: { width: 0.82, height: 0.68, depth: 0.74 },
        taper: [0.78, 0.82],
        position: [0, 0.8, 0.58],
        rotation: [0.05, 0, 0],
        wallAppliques: {
          front: [
            // Iconic Pembroke white lower cheek mask + forehead blaze stripe
            {
              id: "corgi-lower-mask",
              points: [
                [-0.36, -0.34],
                [0.36, -0.34],
                [0.24, -0.06],
                [0.06, 0.28],
                [-0.06, 0.28],
                [-0.24, -0.06],
              ],
              color: "#FAF5EC",
              layer: 0,
            },
            // Warm cream eyebrow pips
            {
              id: "corgi-brow-l",
              points: poly2D(-0.18, 0.16, 0.048, 0.024, 6, 0.15),
              color: "#FCE8CF",
              layer: 1,
            },
            {
              id: "corgi-brow-r",
              points: poly2D(0.18, 0.16, 0.048, 0.024, 6, -0.15),
              color: "#FCE8CF",
              layer: 1,
            },
            // Glossy dark obsidian paper-cut eyes
            {
              id: "corgi-eye-l",
              points: poly2D(-0.19, 0.06, 0.054, 0.056, 8),
              color: "#1B1918",
              layer: 1,
            },
            {
              id: "corgi-eye-r",
              points: poly2D(0.19, 0.06, 0.054, 0.056, 8),
              color: "#1B1918",
              layer: 1,
            },
            // Crisp white eye catchlights
            {
              id: "corgi-shine-l",
              points: poly2D(-0.172, 0.082, 0.018, 0.018, 6),
              color: "#FFFFFF",
              layer: 2,
            },
            {
              id: "corgi-shine-r",
              points: poly2D(0.208, 0.082, 0.018, 0.018, 6),
              color: "#FFFFFF",
              layer: 2,
            },
          ],
        },
        foldSteps: [
          "Fold cheek panels inward to close the masked head block, then glue onto the upper shoulder ridge of Torso (A).",
        ],
      },
      {
        letter: "D",
        name: "Smiling Snout & Nose",
        color: "#FAF5EC",
        accentColor: "#1E1C1B",
        faceColors: {
          top: "#FFFFFF",
          bottom: "#F2EAE0",
          front: "#FAF5EC",
          back: "#FAF5EC",
          left: "#FAF5EC",
          right: "#FAF5EC",
        },
        shapeType: "tapered-box",
        role: "snout",
        dimensions: { width: 0.36, height: 0.24, depth: 0.36 },
        taper: [0.68, 0.72],
        position: [0, 0.82, 0.96],
        rotation: [0.06, 0, 0],
        wallAppliques: {
          front: [
            // Sculpted charcoal nose triangle
            {
              id: "corgi-nose",
              points: [
                [-0.085, 0.09],
                [0.085, 0.09],
                [0.065, 0.01],
                [0, -0.03],
                [-0.065, 0.01],
              ],
              color: "#1B1918",
              layer: 1,
            },
            // Friendly Corgi smile philtrum
            {
              id: "corgi-smile",
              points: [
                [-0.07, -0.07],
                [0, -0.04],
                [0.07, -0.07],
                [0.055, -0.09],
                [0, -0.062],
                [-0.055, -0.09],
              ],
              color: "#3A332E",
              layer: 1,
            },
          ],
        },
        foldSteps: [
          "Fold into a neat tapered cream muzzle with the dark nose button forward, then glue onto the lower mask of Head (C).",
        ],
      },
      {
        letter: "E",
        name: "Left Pembroke Ear",
        color: "#DC7434",
        accentColor: "#F2B6A6",
        shapeType: "prism",
        role: "ear-left",
        dimensions: { width: 0.28, height: 0.46, depth: 0.19 },
        position: [-0.23, 1.43, 0.52],
        rotation: [0.04, 0.08, 0.16],
        foldSteps: [
          "Fold the framed blush-pink ear hollow against the ginger outer shell and glue upright on the left crown of Head (C).",
        ],
      },
      {
        letter: "F",
        name: "Right Pembroke Ear",
        color: "#DC7434",
        accentColor: "#F2B6A6",
        shapeType: "prism",
        role: "ear-right",
        dimensions: { width: 0.28, height: 0.46, depth: 0.19 },
        position: [0.23, 1.43, 0.52],
        rotation: [0.04, -0.08, -0.16],
        foldSteps: [
          "Fold the matching right ear pyramid and glue upright on the right crown corner of Head (C).",
        ],
      },
      {
        letter: "G",
        name: "Front-Left Sock Paw",
        color: "#DC7434",
        accentColor: "#FAF5EC",
        faceColors: {
          top: "#DC7434",
          bottom: "#FAF5EC",
          front: "#DC7434",
          back: "#FAF5EC",
          left: "#DC7434",
          right: "#FAF5EC",
        },
        shapeType: "tapered-box",
        role: "leg-fl",
        dimensions: { width: 0.22, height: 0.31, depth: 0.24 },
        taper: [0.86, 0.86],
        position: [-0.26, 0.01, 0.34],
        wallAppliques: makePawSockAppliques(0.22, 0.31),
        foldSteps: [
          "Fold into a tapered leg prism with white lower sock cuff and glue beneath the front-left shoulder of Torso (A).",
        ],
      },
      {
        letter: "H",
        name: "Front-Right Sock Paw",
        color: "#DC7434",
        accentColor: "#FAF5EC",
        faceColors: {
          top: "#DC7434",
          bottom: "#FAF5EC",
          front: "#DC7434",
          back: "#FAF5EC",
          left: "#FAF5EC",
          right: "#DC7434",
        },
        shapeType: "tapered-box",
        role: "leg-fr",
        dimensions: { width: 0.22, height: 0.31, depth: 0.24 },
        taper: [0.86, 0.86],
        position: [0.26, 0.01, 0.34],
        wallAppliques: makePawSockAppliques(0.22, 0.31),
        foldSteps: [
          "Fold into a tapered leg prism with white lower sock cuff and glue beneath the front-right shoulder of Torso (A).",
        ],
      },
      {
        letter: "I",
        name: "Rear-Left Sock Paw",
        color: "#DC7434",
        accentColor: "#FAF5EC",
        faceColors: {
          top: "#DC7434",
          bottom: "#FAF5EC",
          front: "#DC7434",
          back: "#C86226",
          left: "#DC7434",
          right: "#FAF5EC",
        },
        shapeType: "tapered-box",
        role: "leg-bl",
        dimensions: { width: 0.23, height: 0.31, depth: 0.25 },
        taper: [0.86, 0.86],
        position: [-0.26, 0.01, -0.6],
        wallAppliques: makePawSockAppliques(0.23, 0.31),
        foldSteps: [
          "Fold into a tapered hind paw prism and glue beneath the rear-left hip of Torso (A).",
        ],
      },
      {
        letter: "J",
        name: "Rear-Right Sock Paw",
        color: "#DC7434",
        accentColor: "#FAF5EC",
        faceColors: {
          top: "#DC7434",
          bottom: "#FAF5EC",
          front: "#DC7434",
          back: "#C86226",
          left: "#FAF5EC",
          right: "#DC7434",
        },
        shapeType: "tapered-box",
        role: "leg-br",
        dimensions: { width: 0.23, height: 0.31, depth: 0.25 },
        taper: [0.86, 0.86],
        position: [0.26, 0.01, -0.6],
        wallAppliques: makePawSockAppliques(0.23, 0.31),
        foldSteps: [
          "Fold into a tapered hind paw prism and glue beneath the rear-right hip of Torso (A).",
        ],
      },
      {
        letter: "K",
        name: "Bobbed Nub Tail",
        color: "#DC7434",
        accentColor: "#FAF4EA",
        shapeType: "tapered-box",
        role: "tail",
        dimensions: { width: 0.24, height: 0.24, depth: 0.3 },
        taper: [0.58, 0.58],
        position: [0, 0.74, -0.82],
        rotation: [-0.58, 0, 0],
        foldSteps: [
          "Fold the upturned bobbed tail nub and glue onto the upper rear croup of Torso (A).",
        ],
      },
    ],
  },

  // =========================================================================
  // 2. RED WOODLAND FOX — Tall slender stockings, wide angular cheeks, two-tone brush tail
  // =========================================================================
  fox: {
    subjectName: "Studio Graphite Fox",
    summary:
      "An agile woodland red fox with flared white cheek ruffs, amber eyes, tall charcoal-backed ears, dark stocking legs and a white-tipped brush tail.",
    difficulty: "Intermediate",
    estimatedBuildTime: "65 min",
    source: "preset",
    presetKey: "fox",
    partsList: [
      {
        letter: "A",
        name: "Lean Russet Torso",
        color: "#929292",
        accentColor: "#F5F5F5",
        faceColors: {
          top: "#7E7E7E",
          bottom: "#F5F5F5",
          left: "#929292",
          right: "#929292",
          front: "#F5F5F5",
          back: "#6E6E6E",
        },
        shapeType: "tapered-box",
        role: "body",
        dimensions: { width: 0.68, height: 0.56, depth: 1.28 },
        taper: [0.78, 0.88],
        position: [0, 0.44, -0.14],
        rotation: [0.04, 0, 0],
        foldSteps: [
          "Score and fold the slender russet ribcage torso, gluing tabs inside as the elevated central body.",
        ],
      },
      {
        letter: "B",
        name: "White Throat Plume",
        color: "#F5F5F5",
        accentColor: "#929292",
        faceColors: {
          top: "#F5F5F5",
          bottom: "#E6E6E6",
          front: "#FFFFFF",
          back: "#F5F5F5",
          left: "#F5F5F5",
          right: "#F5F5F5",
        },
        shapeType: "tapered-box",
        role: "chest",
        dimensions: { width: 0.6, height: 0.5, depth: 0.34 },
        taper: [0.68, 0.74],
        position: [0, 0.48, 0.49],
        rotation: [0.22, 0, 0],
        foldSteps: [
          "Fold the pointed white throat plume diamond and bond onto the front chest of Torso (A).",
        ],
      },
      {
        letter: "C",
        name: "Angular Vulpine Head",
        color: "#DC552C",
        accentColor: "#F5F5F5",
        faceColors: {
          top: "#CF4A22",
          bottom: "#F5F5F5",
          front: "#DC552C",
          back: "#7E7E7E",
          left: "#F5F5F5",
          right: "#F5F5F5",
        },
        shapeType: "tapered-box",
        role: "head",
        dimensions: { width: 0.86, height: 0.58, depth: 0.66 },
        taper: [0.72, 0.78],
        position: [0, 0.94, 0.56],
        rotation: [0.08, 0, 0],
        wallAppliques: {
          front: [
            // Flared white vulpine cheek ruffs sweeping diagonally up both sides
            {
              id: "fox-cheek-l",
              points: [
                [-0.41, -0.28],
                [-0.04, -0.28],
                [-0.16, -0.02],
                [-0.38, 0.08],
              ],
              color: "#FAF6EE",
              layer: 0,
            },
            {
              id: "fox-cheek-r",
              points: [
                [0.41, -0.28],
                [0.04, -0.28],
                [0.16, -0.02],
                [0.38, 0.08],
              ],
              color: "#FAF6EE",
              layer: 0,
            },
            // Slanted golden-amber vulpine eyes
            {
              id: "fox-eye-l",
              points: [
                [-0.26, 0.09],
                [-0.14, 0.04],
                [-0.16, 0.12],
                [-0.24, 0.14],
              ],
              color: "#F0B23A",
              layer: 1,
            },
            {
              id: "fox-eye-r",
              points: [
                [0.26, 0.09],
                [0.14, 0.04],
                [0.16, 0.12],
                [0.24, 0.14],
              ],
              color: "#F0B23A",
              layer: 1,
            },
            // Sharp obsidian fox pupils
            {
              id: "fox-pupil-l",
              points: poly2D(-0.195, 0.09, 0.024, 0.034, 6),
              color: "#161514",
              layer: 2,
            },
            {
              id: "fox-pupil-r",
              points: poly2D(0.195, 0.09, 0.024, 0.034, 6),
              color: "#161514",
              layer: 2,
            },
          ],
        },
        foldSteps: [
          "Fold the wide angular cheekbones and flared white cheek ruffs, then mount onto the neck ridge of Torso (A).",
        ],
      },
      {
        letter: "D",
        name: "Pointed Vulpine Snout",
        color: "#DC552C",
        accentColor: "#F5F5F5",
        faceColors: {
          top: "#929292",
          bottom: "#F5F5F5",
          front: "#F5F5F5",
          back: "#F5F5F5",
          left: "#F5F5F5",
          right: "#F5F5F5",
        },
        shapeType: "tapered-box",
        role: "snout",
        dimensions: { width: 0.3, height: 0.2, depth: 0.5 },
        taper: [0.48, 0.54],
        position: [0, 0.94, 0.96],
        rotation: [0.1, 0, 0],
        wallAppliques: {
          front: [
            {
              id: "fox-nose-cap",
              points: [
                [-0.075, 0.075],
                [0.075, 0.075],
                [0, -0.045],
              ],
              color: "#181615",
              layer: 1,
            },
          ],
        },
        foldSteps: [
          "Crease the elongated russet-and-white muzzle wedge with the jet-black nose triangle forward, then glue onto Head (C).",
        ],
      },
      {
        letter: "E",
        name: "Left Black-Tipped Ear",
        color: "#1F1D1C",
        accentColor: "#F6E7D6",
        shapeType: "prism",
        role: "ear-left",
        dimensions: { width: 0.27, height: 0.54, depth: 0.18 },
        position: [-0.25, 1.48, 0.5],
        rotation: [0.06, 0.1, 0.2],
        foldSteps: [
          "Fold the tall charcoal-backed ear pyramid with warm buff inner hollow and glue onto the left temple of Head (C).",
        ],
      },
      {
        letter: "F",
        name: "Right Black-Tipped Ear",
        color: "#1F1D1C",
        accentColor: "#F6E7D6",
        shapeType: "prism",
        role: "ear-right",
        dimensions: { width: 0.27, height: 0.54, depth: 0.18 },
        position: [0.25, 1.48, 0.5],
        rotation: [0.06, -0.1, -0.2],
        foldSteps: [
          "Fold the matching tall right ear pyramid and glue onto the right temple of Head (C).",
        ],
      },
      {
        letter: "G",
        name: "Front-Left Dark Stocking",
        color: "#23201F",
        accentColor: "#929292",
        shapeType: "tapered-box",
        role: "leg-fl",
        dimensions: { width: 0.17, height: 0.45, depth: 0.19 },
        taper: [0.82, 0.82],
        position: [-0.19, 0.01, 0.36],
        foldSteps: [
          "Fold the slender charcoal stocking prism and glue beneath the front-left shoulder of Torso (A).",
        ],
      },
      {
        letter: "H",
        name: "Front-Right Dark Stocking",
        color: "#23201F",
        accentColor: "#929292",
        shapeType: "tapered-box",
        role: "leg-fr",
        dimensions: { width: 0.17, height: 0.45, depth: 0.19 },
        taper: [0.82, 0.82],
        position: [0.19, 0.01, 0.36],
        foldSteps: [
          "Fold the slender charcoal stocking prism and glue beneath the front-right shoulder of Torso (A).",
        ],
      },
      {
        letter: "I",
        name: "Hind-Left Dark Stocking",
        color: "#23201F",
        accentColor: "#6E6E6E",
        shapeType: "tapered-box",
        role: "leg-bl",
        dimensions: { width: 0.19, height: 0.45, depth: 0.21 },
        taper: [0.82, 0.82],
        position: [-0.2, 0.01, -0.58],
        foldSteps: [
          "Fold the hind charcoal leg prism and bond beneath the rear-left hip of Torso (A).",
        ],
      },
      {
        letter: "J",
        name: "Hind-Right Dark Stocking",
        color: "#23201F",
        accentColor: "#6E6E6E",
        shapeType: "tapered-box",
        role: "leg-br",
        dimensions: { width: 0.19, height: 0.45, depth: 0.21 },
        taper: [0.82, 0.82],
        position: [0.2, 0.01, -0.58],
        foldSteps: [
          "Fold the hind charcoal leg prism and bond beneath the rear-right hip of Torso (A).",
        ],
      },
      {
        letter: "K",
        name: "Sweeping Brush Tail",
        color: "#929292",
        accentColor: "#6E6E6E",
        faceColors: {
          top: "#7E7E7E",
          bottom: "#E05A32",
          left: "#929292",
          right: "#929292",
          front: "#929292",
          back: "#F5F5F5",
        },
        shapeType: "tapered-box",
        role: "tail",
        dimensions: { width: 0.36, height: 0.34, depth: 0.68 },
        taper: [0.82, 0.86],
        position: [0, 0.62, -0.96],
        rotation: [-0.32, 0, 0],
        foldSteps: [
          "Fold the thick russet mid-brush tail prism and attach sweeping backward from the hip of Torso (A).",
        ],
      },
      {
        letter: "L",
        name: "White Brush Tail-Tip",
        color: "#F5F5F5",
        accentColor: "#FFFFFF",
        faceColors: {
          top: "#FFFFFF",
          bottom: "#E6E6E6",
          left: "#F5F5F5",
          right: "#F5F5F5",
          front: "#F5F5F5",
          back: "#FFFFFF",
        },
        shapeType: "tapered-box",
        role: "tail-tip",
        dimensions: { width: 0.28, height: 0.26, depth: 0.42 },
        taper: [0.44, 0.48],
        position: [0, 0.48, -1.36],
        rotation: [-0.2, 0, 0],
        foldSteps: [
          "Fold the tapered white tail-tip cone and glue onto the rear end of Sweeping Brush Tail (K).",
        ],
      },
    ],
  },

  // =========================================================================
  // 3. TUXEDO LOUNGE CAT — Graceful upright SEATED feline posture!
  // =========================================================================
  cat: {
    subjectName: "Studio Obsidian Cat",
    summary:
      "A poised, upright seated tuxedo cat with jade-gold slit eyes, a crisp white chest bib, rose-pink nose, white mittens and a curved tail.",
    difficulty: "Beginner",
    estimatedBuildTime: "50 min",
    source: "preset",
    presetKey: "cat",
    partsList: [
      {
        letter: "A",
        name: "Seated Velvet Torso",
        color: "#252525",
        accentColor: "#F5F5F5",
        faceColors: {
          top: "#323232",
          bottom: "#1E1E1E",
          left: "#252525",
          right: "#252525",
          front: "#2B2B2B",
          back: "#1F1F1F",
        },
        shapeType: "tapered-box",
        role: "body",
        dimensions: { width: 0.7, height: 0.9, depth: 0.72 },
        taper: [0.72, 0.76],
        position: [0, 0.08, -0.06],
        rotation: [-0.14, 0, 0],
        foldSteps: [
          "Fold the tall tapered seated torso frustum and glue tabs inside so it leans gracefully upright on its base.",
        ],
      },
      {
        letter: "B",
        name: "White Tuxedo Bib",
        color: "#F5F5F5",
        accentColor: "#FFFFFF",
        faceColors: {
          top: "#FFFFFF",
          bottom: "#E5E5E5",
          front: "#FFFFFF",
          back: "#F5F5F5",
          left: "#F5F5F5",
          right: "#F5F5F5",
        },
        shapeType: "tapered-box",
        role: "chest",
        dimensions: { width: 0.44, height: 0.52, depth: 0.2 },
        taper: [0.68, 0.75],
        position: [0, 0.44, 0.27],
        rotation: [-0.12, 0, 0],
        foldSteps: [
          "Fold the crisp white tuxedo chest diamond and bond onto the upper breast of Seated Torso (A).",
        ],
      },
      {
        letter: "C",
        name: "Sculpted Feline Head",
        color: "#2B2B2B",
        accentColor: "#F5F5F5",
        faceColors: {
          top: "#2F3542",
          bottom: "#252525",
          front: "#2B2B2B",
          back: "#232730",
          left: "#282D37",
          right: "#282D37",
        },
        shapeType: "tapered-box",
        role: "head",
        dimensions: { width: 0.76, height: 0.6, depth: 0.64 },
        taper: [0.8, 0.82],
        position: [0, 0.96, 0.14],
        rotation: [0.04, 0, 0],
        wallAppliques: {
          front: [
            // Tuxedo inverted-V white muzzle & chin triangle
            {
              id: "cat-tux-chin",
              points: [
                [-0.26, -0.3],
                [0.26, -0.3],
                [0, 0.02],
              ],
              color: "#F5F5F5",
              layer: 0,
            },
            // Luminous jade-amber almond cat eyes
            {
              id: "cat-eye-l",
              points: [
                [-0.25, 0.09],
                [-0.17, 0.14],
                [-0.1, 0.07],
                [-0.18, 0.03],
              ],
              color: "#9CD674",
              layer: 1,
            },
            {
              id: "cat-eye-r",
              points: [
                [0.25, 0.09],
                [0.17, 0.14],
                [0.1, 0.07],
                [0.18, 0.03],
              ],
              color: "#9CD674",
              layer: 1,
            },
            // Vertical obsidian feline slit pupils
            {
              id: "cat-slit-l",
              points: [
                [-0.185, 0.13],
                [-0.165, 0.13],
                [-0.16, 0.04],
                [-0.18, 0.04],
              ],
              color: "#121418",
              layer: 2,
            },
            {
              id: "cat-slit-r",
              points: [
                [0.185, 0.13],
                [0.165, 0.13],
                [0.16, 0.04],
                [0.18, 0.04],
              ],
              color: "#121418",
              layer: 2,
            },
          ],
        },
        foldSteps: [
          "Shape the rounded-cheek feline head block with tuxedo chin blaze and glue high atop Seated Torso (A).",
        ],
      },
      {
        letter: "D",
        name: "Whisker Pads & Pink Nose",
        color: "#F5F5F5",
        accentColor: "#EDA0B0",
        faceColors: {
          top: "#FFFFFF",
          bottom: "#E5E5E5",
          front: "#F5F5F5",
          back: "#F5F5F5",
          left: "#F5F5F5",
          right: "#F5F5F5",
        },
        shapeType: "tapered-box",
        role: "snout",
        dimensions: { width: 0.34, height: 0.2, depth: 0.24 },
        taper: [0.76, 0.78],
        position: [0, 0.99, 0.47],
        rotation: [0.04, 0, 0],
        wallAppliques: {
          front: [
            // Dainty rose-pink inverted cat nose triangle
            {
              id: "cat-pink-nose",
              points: [
                [-0.06, 0.06],
                [0.06, 0.06],
                [0, -0.015],
              ],
              color: "#EB96A8",
              layer: 1,
            },
          ],
        },
        foldSteps: [
          "Fold the plump porcelain-white whisker muzzle with its pink nose triangle and glue onto the lower face of Head (C).",
        ],
      },
      {
        letter: "E",
        name: "Left Temple Kitty Ear",
        color: "#252525",
        accentColor: "#EDA0B0",
        shapeType: "prism",
        role: "ear-left",
        dimensions: { width: 0.25, height: 0.4, depth: 0.17 },
        position: [-0.24, 1.54, 0.12],
        rotation: [0.04, 0.08, 0.2],
        foldSteps: [
          "Fold the framed rose-pink & midnight-slate ear pyramid and glue onto the upper-left temple of Head (C).",
        ],
      },
      {
        letter: "F",
        name: "Right Temple Kitty Ear",
        color: "#252525",
        accentColor: "#EDA0B0",
        shapeType: "prism",
        role: "ear-right",
        dimensions: { width: 0.25, height: 0.4, depth: 0.17 },
        position: [0.24, 1.54, 0.12],
        rotation: [0.04, -0.08, -0.2],
        foldSteps: [
          "Fold the matching right kitty ear pyramid and glue onto the upper-right temple of Head (C).",
        ],
      },
      {
        letter: "G",
        name: "Left Foreleg & Mitten",
        color: "#252525",
        accentColor: "#F5F5F5",
        faceColors: {
          top: "#252525",
          bottom: "#F5F5F5",
          front: "#252525",
          back: "#1F1F1F",
          left: "#252525",
          right: "#252525",
        },
        shapeType: "tapered-box",
        role: "leg-fl",
        dimensions: { width: 0.18, height: 0.52, depth: 0.2 },
        taper: [0.86, 0.86],
        position: [-0.15, 0.01, 0.28],
        wallAppliques: makePawSockAppliques(0.18, 0.52, "#F5F5F5"),
        foldSteps: [
          "Fold the sleek upright foreleg with white mitten cuff and stand flush in front of Seated Torso (A) on the left.",
        ],
      },
      {
        letter: "H",
        name: "Right Foreleg & Mitten",
        color: "#252525",
        accentColor: "#F5F5F5",
        faceColors: {
          top: "#252525",
          bottom: "#F5F5F5",
          front: "#252525",
          back: "#1F1F1F",
          left: "#252525",
          right: "#252525",
        },
        shapeType: "tapered-box",
        role: "leg-fr",
        dimensions: { width: 0.18, height: 0.52, depth: 0.2 },
        taper: [0.86, 0.86],
        position: [0.15, 0.01, 0.28],
        wallAppliques: makePawSockAppliques(0.18, 0.52, "#F5F5F5"),
        foldSteps: [
          "Fold the matching right upright foreleg with white mitten cuff and glue beside Foreleg (G).",
        ],
      },
      {
        letter: "I",
        name: "Left Seated Haunch",
        color: "#22262E",
        accentColor: "#F5F5F5",
        shapeType: "tapered-box",
        role: "leg-bl",
        dimensions: { width: 0.22, height: 0.34, depth: 0.44 },
        taper: [0.74, 0.8],
        position: [-0.34, 0.01, -0.08],
        rotation: [0, 0.08, 0],
        wallAppliques: makePawSockAppliques(0.22, 0.34, "#F5F5F5"),
        foldSteps: [
          "Fold the tucked left hind haunch wedge with white front toes and glue against the lower-left flank of Torso (A).",
        ],
      },
      {
        letter: "J",
        name: "Right Seated Haunch",
        color: "#22262E",
        accentColor: "#F5F5F5",
        shapeType: "tapered-box",
        role: "leg-br",
        dimensions: { width: 0.22, height: 0.34, depth: 0.44 },
        taper: [0.74, 0.8],
        position: [0.34, 0.01, -0.08],
        rotation: [0, -0.08, 0],
        wallAppliques: makePawSockAppliques(0.22, 0.34, "#F5F5F5"),
        foldSteps: [
          "Fold the tucked right hind haunch wedge and glue against the lower-right flank of Torso (A).",
        ],
      },
      {
        letter: "K",
        name: "Upright Curved Tail",
        color: "#252525",
        accentColor: "#F5F5F5",
        faceColors: {
          top: "#F5F5F5",
          bottom: "#1F1F1F",
          front: "#252525",
          back: "#252525",
          left: "#252525",
          right: "#252525",
        },
        shapeType: "tapered-box",
        role: "tail",
        dimensions: { width: 0.19, height: 0.72, depth: 0.2 },
        taper: [0.62, 0.62],
        position: [0.22, 0.12, -0.44],
        rotation: [-0.26, 0, -0.22],
        foldSteps: [
          "Fold the slender white-tipped feline tail prism and glue sweeping gracefully upward behind the right haunch.",
        ],
      },
    ],
  },
};

function inferRole(part: AnalyzedPartSpec, index: number): PartRole {
  if (part.role) return part.role;
  const n = part.name.toLowerCase();
  if (n.includes("chest") || n.includes("bib") || n.includes("plume")) return "chest";
  if (n.includes("body") || n.includes("torso") || n.includes("hull") || n.includes("base")) {
    return "body";
  }
  if (n.includes("head") || n.includes("cranium") || n.includes("cap") || n.includes("top")) {
    return "head";
  }
  if (n.includes("snout") || n.includes("muzzle") || n.includes("beak") || n.includes("nose")) {
    return "snout";
  }
  if (n.includes("left") && n.includes("ear")) return "ear-left";
  if (n.includes("right") && n.includes("ear")) return "ear-right";
  if (n.includes("ear") || n.includes("wing") || n.includes("horn") || part.shapeType === "ear-pair") {
    return "ears";
  }
  if (n.includes("leg") || n.includes("paw") || n.includes("foot") || part.shapeType === "legs") {
    return "legs";
  }
  if (n.includes("tip") && n.includes("tail")) return "tail-tip";
  if (n.includes("tail")) {
    return "tail";
  }
  return index === 0 ? "body" : "accent";
}

function getDefaultPlacement(
  role: PartRole,
  index: number
): { pos: [number, number, number]; rot: [number, number, number] } {
  switch (role) {
    case "legs":
      return { pos: [0, 0.01, -0.15], rot: [0, 0, 0] };
    case "leg-fl":
      return { pos: [-0.26, 0.01, 0.34], rot: [0, 0, 0] };
    case "leg-fr":
      return { pos: [0.26, 0.01, 0.34], rot: [0, 0, 0] };
    case "leg-bl":
      return { pos: [-0.26, 0.01, -0.6], rot: [0, 0, 0] };
    case "leg-br":
      return { pos: [0.26, 0.01, -0.6], rot: [0, 0, 0] };
    case "body":
      return { pos: [0, 0.32, -0.15], rot: [0, 0, 0] };
    case "chest":
      return { pos: [0, 0.36, 0.54], rot: [0.14, 0, 0] };
    case "head":
      return { pos: [0, 0.84, 0.6], rot: [0.05, 0, 0] };
    case "snout":
      return { pos: [0, 0.86, 0.98], rot: [0.06, 0, 0] };
    case "ears":
      return { pos: [0, 1.54, 0.54], rot: [-0.04, 0, 0] };
    case "ear-left":
      return { pos: [-0.24, 1.46, 0.54], rot: [0.04, 0.08, 0.16] };
    case "ear-right":
      return { pos: [0.24, 1.46, 0.54], rot: [0.04, -0.08, -0.16] };
    case "tail":
      return { pos: [0, 0.74, -0.84], rot: [-0.52, 0, 0] };
    case "tail-tip":
      return { pos: [0, 0.5, -1.32], rot: [-0.22, 0, 0] };
    case "cheek-left":
      return { pos: [-0.42, 0.94, 0.56], rot: [0, 0, -0.45] };
    case "cheek-right":
      return { pos: [0.42, 0.94, 0.56], rot: [0, 0, 0.45] };
    case "accent":
    default:
      return {
        pos: [0, 0.74 + (index % 3) * 0.14, 0.48],
        rot: [0.24, 0, 0],
      };
  }
}

const FLAT_SLOTS: [number, number, number][] = [
  [-1.55, 0.02, 0.65],
  [-1.55, 0.02, -0.75],
  [1.45, 0.02, -0.8],
  [1.45, 0.02, 0.55],
  [-0.75, 0.02, -1.6],
  [-0.1, 0.02, -1.6],
  [0.65, 0.02, 1.5],
  [1.35, 0.02, 1.5],
  [-0.75, 0.02, 1.55],
  [-0.1, 0.02, 1.55],
  [1.45, 0.02, -1.68],
  [-1.55, 0.02, 1.62],
];

export function buildModelFromAnalysis(
  analysis: AnalysisResult,
  detailLevel: DetailLevel
): PapercraftModel {
  const totalAvailable = analysis.partsList.length;
  const maxParts =
    detailLevel === "simple"
      ? Math.min(6, totalAvailable)
      : detailLevel === "standard"
      ? Math.min(10, totalAvailable)
      : totalAvailable;

  const slicedSpecs = analysis.partsList.slice(0, maxParts);
  const partsPerSheet = slicedSpecs.length > 6 ? 4 : 3;

  const parts: PapercraftPart[] = slicedSpecs.map((spec, idx) => {
    const letter = spec.letter || LETTERS[idx % LETTERS.length];
    const role = inferRole(spec, idx);
    const w = Math.max(0.16, Math.min(1.8, spec.dimensions?.width || 0.7));
    const h = Math.max(0.16, Math.min(1.5, spec.dimensions?.height || 0.6));
    const d = Math.max(0.16, Math.min(1.8, spec.dimensions?.depth || 0.7));
    const mainColor = spec.color || "#DC7434";
    const accentColor = spec.accentColor || "#FAF4EA";
    const sheetNumber = Math.floor(idx / partsPerSheet) + 1;
    const flatPos = FLAT_SLOTS[idx % FLAT_SLOTS.length];
    const fallbackPlacement = getDefaultPlacement(role, idx);
    const assembledPos = spec.position ?? fallbackPlacement.pos;
    const assembledRot = spec.rotation ?? fallbackPlacement.rot;

    const defaultTaperX =
      role === "snout" || role === "tail-tip"
        ? 0.58
        : role === "tail"
        ? 0.68
        : role === "head"
        ? 0.78
        : role === "body"
        ? 0.82
        : 0.86;
    const defaultTaperZ =
      role === "snout" || role === "tail-tip"
        ? 0.62
        : role === "tail"
        ? 0.68
        : role === "head"
        ? 0.82
        : role === "body"
        ? 0.88
        : 0.86;

    const [taperX, taperZ] = spec.taper ?? [defaultTaperX, defaultTaperZ];

    let rootPanel: FoldPanel3D;
    let net2D: PartNet2D;
    let basePolys = 18;

    if (role === "ear-left" || role === "ear-right") {
      basePolys = 12;
      rootPanel = createFoldEarNet(
        `${letter}-single-ear`,
        w,
        h,
        d,
        mainColor,
        accentColor
      );
      net2D = makeEarNet2D(sheetNumber, mainColor, accentColor, letter);
    } else if (spec.shapeType === "ear-pair" || role === "ears") {
      basePolys = 18;
      const earW = Math.min(0.36, w * 0.38);
      const earH = Math.max(0.35, h);
      const earD = Math.max(0.18, d);
      rootPanel = {
        id: `${letter}-ears-anchor`,
        size: [w, earD],
        hasMesh: false,
        color: darkenHex(mainColor, 0.85),
        offset: [0, 0, 0],
        hingePos: [0, 0, 0],
        hingeAxis: "x",
        foldAngle: 0,
        children: [
          {
            ...createFoldEarNet(
              `${letter}-ear-l`,
              earW,
              earH,
              earD,
              mainColor,
              accentColor
            ),
            hingePos: [-w * 0.34, 0, 0],
            offset: [-0.04, 0, 0],
            hingeAxis: "z",
            foldAngle: -0.18,
          },
          {
            ...createFoldEarNet(
              `${letter}-ear-r`,
              earW,
              earH,
              earD,
              mainColor,
              accentColor
            ),
            hingePos: [w * 0.34, 0, 0],
            offset: [0.04, 0, 0],
            hingeAxis: "z",
            foldAngle: 0.18,
          },
        ],
      };
      net2D = makeEarNet2D(sheetNumber, mainColor, accentColor, letter);
    } else if (spec.shapeType === "legs" || role === "legs") {
      basePolys = 20;
      const legH = Math.max(0.3, h);
      rootPanel = {
        id: `${letter}-legs-anchor`,
        size: [w, d],
        hasMesh: false,
        color: mainColor,
        offset: [0, 0, 0],
        hingePos: [0, 0, 0],
        hingeAxis: "x",
        foldAngle: 0,
        children: (
          [
            [-w * 0.33, d * 0.35, "fl"],
            [w * 0.33, d * 0.35, "fr"],
            [-w * 0.33, -d * 0.35, "bl"],
            [w * 0.33, -d * 0.35, "br"],
          ] as [number, number, string][]
        ).map(([ox, oz, suffix]) => ({
          ...createFoldBoxNet(
            `${letter}-${suffix}`,
            [0.22, legH, 0.24],
            {
              bottom: mainColor,
              top: accentColor,
              front: mainColor,
              back: mainColor,
              left: mainColor,
              right: mainColor,
            },
            0.85,
            0.85
          ),
          hingePos: [ox, 0, oz],
          offset: [0, 0, 0],
          hingeAxis: "x",
          foldAngle: 0,
        })),
      };
      net2D = makeBoxNet2D(sheetNumber, w, h, d, mainColor, accentColor, letter);
    } else {
      basePolys = spec.shapeType === "tapered-box" ? 24 : 20;
      const fc = spec.faceColors;
      rootPanel = createFoldBoxNet(
        `${letter}-part`,
        [w, h, d],
        {
          bottom: fc?.bottom ?? accentColor,
          top: fc?.top ?? mainColor,
          front: fc?.front ?? (role === "body" ? accentColor : mainColor),
          back: fc?.back ?? darkenHex(mainColor, 0.9),
          left: fc?.left ?? mainColor,
          right: fc?.right ?? mainColor,
        },
        taperX,
        taperZ,
        spec.wallAppliques
      );
      net2D = makeBoxNet2D(sheetNumber, w, h, d, mainColor, accentColor, letter);
    }

    const appliqueBonus =
      (spec.wallAppliques?.front?.length ?? 0) * 2 +
      (spec.wallAppliques?.top?.length ?? 0) * 2;
    const polyMultiplier =
      detailLevel === "simple" ? 0.75 : detailLevel === "detailed" ? 1.35 : 1;

    return {
      id: `${role}-${letter.toLowerCase()}-${idx}`,
      letterLabel: letter,
      code: `Part ${letter}`,
      name: spec.name,
      role,
      stepOrder: idx + 1,
      shapeType: spec.shapeType,
      dimensions: { width: w, height: h, depth: d },
      taper: [taperX, taperZ],
      foldSteps: spec.foldSteps?.length
        ? spec.foldSteps
        : [`Fold ${spec.name} along the dashed lines and glue tabs inside.`],
      description: `${spec.shapeType.replace("-", " ")} (${w.toFixed(2)} × ${h.toFixed(
        2
      )} × ${d.toFixed(2)} dm)`,
      foldTip:
        spec.foldSteps?.[0] || "Score mountain folds cleanly before gluing.",
      color: mainColor,
      accentColor,
      polygonCount: Math.max(
        10,
        Math.round((basePolys + appliqueBonus) * polyMultiplier)
      ),
      glueTabsCount: net2D.glueTabs.length + 2,
      sheetNumber,
      flatPosition: flatPos,
      flatRotation: [0, (idx % 2 === 0 ? 1 : -1) * 0.08, 0],
      assembledPosition: assembledPos,
      assembledRotation: assembledRot,
      rootPanel,
      net2D,
    };
  });

  const totalSheets = Math.max(1, ...parts.map((p) => p.sheetNumber));

  return {
    id: `${analysis.subjectName.toLowerCase().replace(/\s+/g, "-")}-${detailLevel}`,
    name: analysis.subjectName,
    subtitle:
      analysis.source === "gemini"
        ? "Made from your photo"
        : "Foldify Studio Edition",
    summary:
      analysis.summary ||
      `A sculpted low-poly papercraft ${analysis.subjectName.toLowerCase()} designed to print, cut, score and fold from ${totalSheets} A4 cardstock sheets.`,
    difficulty: analysis.difficulty,
    detailLevel,
    source: analysis.source,
    totalPolygons: parts.reduce((acc, p) => acc + p.polygonCount, 0),
    totalSheets,
    estimatedTime: analysis.estimatedBuildTime,
    paperWeight:
      detailLevel === "simple"
        ? "160–200 gsm Card"
        : detailLevel === "detailed"
        ? "200–240 gsm Card"
        : "180–220 gsm Card",
    parts,
  };
}
