export type DetailLevel = "simple" | "standard" | "detailed";

export type FoldLineType = "mountain" | "valley";

export type PartShapeType =
  | "box"
  | "tapered-box"
  | "prism"
  | "ear-pair"
  | "legs";

export type PartRole =
  | "body"
  | "chest"
  | "head"
  | "snout"
  | "cheek-left"
  | "cheek-right"
  | "ears"
  | "ear-left"
  | "ear-right"
  | "legs"
  | "leg-fl"
  | "leg-fr"
  | "leg-bl"
  | "leg-br"
  | "tail"
  | "tail-tip"
  | "accent";

export interface PaperApplique3D {
  id: string;
  /** 2D polygon points [x, z] in the parent panel's local XZ plane */
  points: [number, number][];
  color: string;
  /** Stacking layer index (0 = base patch, 1 = eye/marking, 2 = pupil/highlight) */
  layer?: number;
}

export interface AnalyzedPartSpec {
  letter: string;
  name: string;
  color: string;
  accentColor?: string;
  /** Optional custom per-face colors for sculptural two-tone parts (e.g. tuxedo legs, fox muzzle) */
  faceColors?: {
    top?: string;
    bottom?: string;
    front?: string;
    back?: string;
    left?: string;
    right?: string;
  };
  shapeType: PartShapeType;
  role?: PartRole;
  dimensions: {
    width: number;
    height: number;
    depth: number;
  };
  /** Optional custom [taperX, taperZ] frustum ratios for sculptural proportions */
  taper?: [number, number];
  /** Optional custom assembled 3D position [x, y, z] for distinct animal postures */
  position?: [number, number, number];
  /** Optional custom assembled 3D rotation [rx, ry, rz] in radians */
  rotation?: [number, number, number];
  /** Optional layered paper-cut facial/coat appliques on specific walls */
  wallAppliques?: {
    front?: PaperApplique3D[];
    top?: PaperApplique3D[];
    left?: PaperApplique3D[];
    right?: PaperApplique3D[];
    back?: PaperApplique3D[];
  };
  foldSteps: string[];
}

export interface AnalysisResult {
  subjectName: string;
  summary?: string;
  difficulty: "Beginner" | "Intermediate" | "Master";
  estimatedBuildTime: string;
  partsList: AnalyzedPartSpec[];
  source: "gemini" | "preset";
  presetKey?: "corgi" | "fox" | "cat";
}

export interface NetPanel2D {
  id: string;
  /** SVG polygon points in local sheet coordinates (mm-scaled, e.g., 0..200) */
  points: [number, number][];
  fill: string;
  label?: string;
}

export interface NetFoldLine2D {
  from: [number, number];
  to: [number, number];
  type: FoldLineType;
}

export interface NetGlueTab2D {
  /** 4-point trapezoid in sheet coordinates */
  points: [number, number][];
  keyLabel: string;
}

export interface PartNet2D {
  sheetNumber: number;
  width: number;
  height: number;
  panels: NetPanel2D[];
  foldLines: NetFoldLine2D[];
  glueTabs: NetGlueTab2D[];
}

export interface FoldPanel3D {
  id: string;
  /** Local size [width, depth] on the flat XZ plane before folding */
  size: [number, number];
  /** Shape type for low-poly variety */
  shape?: "rect" | "tri" | "trapezoid" | "poly";
  /** Optional 2D polygon vertices [x, z] on the flat XZ plane */
  polyPoints?: [number, number][];
  /** Top width ratio for trapezoid (0..1) */
  taper?: number;
  /** Color of this panel */
  color: string;
  /** Layered paper-cut appliques (eyes, nose, markings, mittens) riding on this panel */
  appliques?: PaperApplique3D[];
  /** Whether this node renders a paper face (false for pure assembly anchors) */
  hasMesh?: boolean;
  /** Optional modular glue tab edges to render along this panel */
  glueTabEdges?: ("front" | "back" | "left" | "right")[];
  /** Crease polarity along this panel's hinge */
  creaseType?: FoldLineType;
  /** Offset from parent hinge to this panel's center when flat (XZ plane) */
  offset: [number, number, number];
  /** Hinge position relative to parent center */
  hingePos: [number, number, number];
  /** Hinge rotation axis */
  hingeAxis: "x" | "y" | "z";
  /** Target fold angle in radians at 100% folded */
  foldAngle: number;
  /** Fold direction/order weight (0..1) so inner flaps fold slightly before outer */
  foldOrder?: number;
  /** Child panels attached to this panel */
  children?: FoldPanel3D[];
}

export interface PapercraftPart {
  id: string;
  letterLabel: string;
  code: string;
  name: string;
  role: PartRole;
  stepOrder: number;
  shapeType: PartShapeType;
  dimensions: {
    width: number;
    height: number;
    depth: number;
  };
  taper: [number, number];
  foldSteps: string[];
  description: string;
  foldTip: string;
  color: string;
  accentColor: string;
  polygonCount: number;
  glueTabsCount: number;
  sheetNumber: number;
  /** Position on the cutting mat when fold = 0% */
  flatPosition: [number, number, number];
  /** Rotation on the cutting mat when fold = 0% */
  flatRotation: [number, number, number];
  /** Assembled 3D position when fold = 100% */
  assembledPosition: [number, number, number];
  /** Assembled 3D rotation when fold = 100% */
  assembledRotation: [number, number, number];
  /** Root hinged panel tree for 0% -> 100% folding animation */
  rootPanel: FoldPanel3D;
  /** 2D printable net definition */
  net2D: PartNet2D;
}

export interface PapercraftModel {
  id: string;
  name: string;
  subtitle: string;
  summary: string;
  difficulty: "Beginner" | "Intermediate" | "Master";
  detailLevel: DetailLevel;
  source: "gemini" | "preset";
  totalPolygons: number;
  totalSheets: number;
  estimatedTime: string;
  paperWeight: string;
  parts: PapercraftPart[];
}
