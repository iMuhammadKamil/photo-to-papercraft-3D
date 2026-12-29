"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { ContactShadows, Edges, Line, OrbitControls } from "@react-three/drei";
import * as THREE from "three";
import {
  Compass,
  Expand,
  Grid3X3,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  ScanLine,
} from "lucide-react";
import {
  FoldPanel3D,
  PaperApplique3D,
  PapercraftModel,
  PapercraftPart,
} from "@/types/papercraft";
import {
  clamp01,
  computeGlueTabState,
  computePanelFoldAngle,
  computePartFoldState,
  easeInOutCubic,
} from "@/lib/fold-math";

type CameraSide =
  | "iso"
  | "front"
  | "right"
  | "back"
  | "left"
  | "top"
  | "bottom";

type PlaybackSpeed = "low" | "medium" | "high";

const PLAYBACK_SPEEDS: Record<
  PlaybackSpeed,
  { label: string; rate: number; title: string }
> = {
  low: { label: "Low", rate: 11, title: "Slow speed for careful seam inspection" },
  medium: { label: "Medium", rate: 26, title: "Standard assembly playback speed" },
  high: { label: "High", rate: 56, title: "Fast playback speed" },
};

const CAMERA_VIEWS: Record<
  CameraSide,
  { label: string; pos: [number, number, number] }
> = {
  iso: { label: "3/4", pos: [4.2, 3.1, 4.5] },
  front: { label: "Front", pos: [0, 1.25, 5.4] },
  right: { label: "Right", pos: [5.4, 1.25, 0] },
  back: { label: "Back", pos: [0, 1.25, -5.4] },
  left: { label: "Left", pos: [-5.4, 1.25, 0] },
  top: { label: "Top", pos: [0, 5.8, 0.04] },
  bottom: { label: "Bottom", pos: [0, -4.6, 0.04] },
};

interface PapercraftViewportProps {
  model: PapercraftModel;
  foldProgress: number; // 0..100
  onFoldProgressChange: (val: number) => void;
  selectedPartId: string | null;
  onSelectPart: (partId: string | null) => void;
  hiddenPartIds?: Set<string>;
  onToggleHidePart?: (partId: string) => void;
  onRestoreParts?: () => void;
}

/**
 * Generates a clean 256x256 tangent-space normal map from fine isotropic cardstock
 * fiber micro-noise (eliminates low-frequency bump contour banding).
 */
function createCardstockNormalMap(): THREE.DataTexture | null {
  if (typeof document === "undefined") return null;
  const size = 256;
  const height = new Float32Array(size * size);

  for (let i = 0; i < size * size; i++) {
    height[i] = (Math.random() - 0.5) * 0.65;
  }

  const data = new Uint8Array(size * size * 4);
  const strength = 0.7;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;

      const dx = (height[y * size + xp] - height[y * size + xm]) * strength;
      const dy = (height[yp * size + x] - height[ym * size + x]) * strength;

      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz);

      const idx = (y * size + x) * 4;
      data[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(4, 4);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function createPanelGeometry(
  size: [number, number],
  shape: "rect" | "tri" | "trapezoid" | "poly" = "rect",
  taper = 1,
  polyPoints?: [number, number][]
): THREE.BufferGeometry {
  if (shape === "poly" && polyPoints && polyPoints.length >= 3) {
    const geom = new THREE.BufferGeometry();
    const positions: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    let minX = Infinity,
      maxX = -Infinity,
      minZ = Infinity,
      maxZ = -Infinity;
    for (const [px, pz] of polyPoints) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
    const spanX = Math.max(0.001, maxX - minX);
    const spanZ = Math.max(0.001, maxZ - minZ);

    for (const [px, pz] of polyPoints) {
      positions.push(px, 0, pz);
      uvs.push((px - minX) / spanX, (pz - minZ) / spanZ);
    }

    for (let i = 1; i < polyPoints.length - 1; i++) {
      indices.push(0, i, i + 1);
    }

    geom.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geom.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  const [w, d] = size;
  const hw = w / 2;
  const hd = d / 2;

  if (shape === "tri") {
    const geom = new THREE.BufferGeometry();
    const vertices = new Float32Array([-hw, 0, -hd, hw, 0, -hd, 0, 0, hd]);
    const uvs = new Float32Array([0, 0, 1, 0, 0.5, 1]);
    geom.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
    geom.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geom.setIndex([0, 1, 2]);
    geom.computeVertexNormals();
    return geom;
  }

  if (shape === "trapezoid") {
    const thw = hw * taper;
    const geom = new THREE.BufferGeometry();
    const vertices = new Float32Array([
      -hw, 0, hd,
      hw, 0, hd,
      thw, 0, -hd,
      -thw, 0, -hd,
    ]);
    const uvs = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]);
    geom.setAttribute("position", new THREE.BufferAttribute(vertices, 3));
    geom.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    geom.setIndex([0, 1, 2, 0, 2, 3]);
    geom.computeVertexNormals();
    return geom;
  }

  const geom = new THREE.PlaneGeometry(w, d);
  geom.rotateX(-Math.PI / 2);
  return geom;
}

/**
 * Modular cardstock glue tab flap with dotted fold-cut line along the seam.
 */
function GlueTabFlap({
  edge,
  panelSize,
  partFoldRef,
  visible,
}: {
  edge: "front" | "back" | "left" | "right";
  panelSize: [number, number];
  partFoldRef: React.MutableRefObject<number>;
  visible: boolean;
}) {
  const outerRef = useRef<THREE.Group>(null);
  const tuckRef = useRef<THREE.Group>(null);
  const [w, d] = panelSize;
  const tabDepth = 0.065;
  const tabLen = Math.min(0.45, (edge === "front" || edge === "back" ? w : d) * 0.58);
  const taper = 0.72;

  const { pos, rotY, pts } = useMemo(() => {
    const hl = tabLen / 2;
    const ht = hl * taper;
    const poly: [number, number][] = [
      [-hl, 0],
      [hl, 0],
      [ht, tabDepth],
      [-ht, tabDepth],
    ];
    if (edge === "front") {
      return { pos: [0, 0.001, d / 2] as [number, number, number], rotY: 0, pts: poly };
    }
    if (edge === "back") {
      return {
        pos: [0, 0.001, -d / 2] as [number, number, number],
        rotY: Math.PI,
        pts: poly,
      };
    }
    if (edge === "left") {
      return {
        pos: [-w / 2, 0.001, 0] as [number, number, number],
        rotY: -Math.PI / 2,
        pts: poly,
      };
    }
    return {
      pos: [w / 2, 0.001, 0] as [number, number, number],
      rotY: Math.PI / 2,
      pts: poly,
    };
  }, [edge, w, d, tabLen]);

  const geom = useMemo(
    () => createPanelGeometry([tabLen, tabDepth], "poly", 1, pts),
    [tabLen, pts]
  );

  useEffect(() => () => geom.dispose(), [geom]);

  useFrame(() => {
    const state = computeGlueTabState(partFoldRef.current);
    if (outerRef.current) outerRef.current.visible = visible && state.visible;
    if (tuckRef.current) tuckRef.current.rotation.x = state.tuckAngle;
  });

  if (!visible) return null;

  return (
    <group ref={outerRef} position={pos} rotation={[0, rotY, 0]}>
      <group ref={tuckRef}>
        <mesh geometry={geom}>
          <meshStandardMaterial
            color="#EFE9DC"
            roughness={0.92}
            side={THREE.DoubleSide}
            transparent
            opacity={0.92}
          />
        </mesh>
        <Line
          points={[
            [pts[0][0], 0.002, pts[0][1]],
            [pts[3][0], 0.002, pts[3][1]],
            [pts[2][0], 0.002, pts[2][1]],
            [pts[1][0], 0.002, pts[1][1]],
          ]}
          color="#65635D"
          lineWidth={1}
          dashed
          dashSize={0.025}
          gapSize={0.02}
        />
      </group>
    </group>
  );
}

/**
 * Layered paper-cut applique (eyes, pupils, catchlights, blaze masks, nose tips,
 * inner-ear hollows, sock/mitten cuffs) bonded directly to its parent cardstock panel.
 */
function PaperAppliqueMesh({
  applique,
  normalMap,
  normalScaleVec,
  wireframe,
  isDimmed,
}: {
  applique: PaperApplique3D;
  normalMap: THREE.DataTexture | null;
  normalScaleVec: THREE.Vector2;
  wireframe: boolean;
  isDimmed: boolean;
}) {
  const geom = useMemo(
    () => createPanelGeometry([0.2, 0.2], "poly", 1, applique.points),
    [applique.points]
  );

  useEffect(() => () => geom.dispose(), [geom]);

  const layer = applique.layer ?? 0;
  const yOffset = 0.0022 + layer * 0.0016;
  const isGlossFeature = layer >= 1 && (applique.id.includes("eye") || applique.id.includes("nose") || applique.id.includes("pupil") || applique.id.includes("slit"));

  return (
    <mesh
      key={`${applique.id}-top`}
      geometry={geom}
      position={[0, yOffset, 0]}
      castShadow={false}
      receiveShadow
    >
      <meshStandardMaterial
        color={applique.color}
        roughness={isGlossFeature ? 0.42 : 0.84}
        metalness={isGlossFeature ? 0.06 : 0.02}
        normalMap={normalMap}
        normalScale={normalScaleVec}
        side={THREE.DoubleSide}
        polygonOffset
        polygonOffsetFactor={-2 - layer}
        polygonOffsetUnits={-2}
        wireframe={wireframe}
        transparent={isDimmed}
        opacity={isDimmed ? 0.25 : 1}
      />
    </mesh>
  );
}

interface FoldablePanelNodeProps {
  panel: FoldPanel3D;
  partFoldRef: React.MutableRefObject<number>;
  normalMap: THREE.DataTexture | null;
  normalScaleVec: THREE.Vector2;
  wireframe: boolean;
  showEdges: boolean;
  isSelected: boolean;
  isDimmed: boolean;
}

function FoldablePanelNode({
  panel,
  partFoldRef,
  normalMap,
  normalScaleVec,
  wireframe,
  showEdges,
  isSelected,
  isDimmed,
}: FoldablePanelNodeProps) {
  const hingeRef = useRef<THREE.Group>(null);
  const hasMesh = panel.hasMesh !== false;

  const geometry = useMemo(
    () =>
      hasMesh
        ? createPanelGeometry(panel.size, panel.shape, panel.taper, panel.polyPoints)
        : null,
    [hasMesh, panel.size, panel.shape, panel.taper, panel.polyPoints]
  );

  useEffect(() => {
    return () => {
      geometry?.dispose();
    };
  }, [geometry]);

  useFrame(() => {
    if (!hingeRef.current) return;
    const angle = computePanelFoldAngle(
      panel.foldAngle,
      partFoldRef.current,
      panel.foldOrder ?? 0
    );
    hingeRef.current.rotation.set(
      panel.hingeAxis === "x" ? angle : 0,
      panel.hingeAxis === "y" ? angle : 0,
      panel.hingeAxis === "z" ? angle : 0
    );
  });

  const creaseWidth =
    panel.hingeAxis === "x" ? panel.size[0] * 0.94 : panel.size[1] * 0.94;
  const creaseColor = panel.creaseType === "valley" ? "#2B5B84" : "#C94A29";

  return (
    <group ref={hingeRef} position={panel.hingePos}>
      {showEdges && hasMesh && Math.abs(panel.foldAngle) > 0.01 && (
        <Line
          points={
            panel.hingeAxis === "x"
              ? [
                  [-creaseWidth / 2, 0.003, 0],
                  [creaseWidth / 2, 0.003, 0],
                ]
              : [
                  [0, 0.003, -creaseWidth / 2],
                  [0, 0.003, creaseWidth / 2],
                ]
          }
          color={creaseColor}
          lineWidth={1.3}
          dashed
          dashSize={panel.creaseType === "valley" ? 0.03 : 0.06}
          gapSize={0.025}
        />
      )}

      <group position={panel.offset}>
        {hasMesh && geometry && (
          <mesh geometry={geometry} castShadow receiveShadow>
            <meshStandardMaterial
              color={panel.color}
              roughness={0.85}
              metalness={0.02}
              normalMap={normalMap}
              normalScale={normalScaleVec}
              side={THREE.DoubleSide}
              wireframe={wireframe}
              transparent={isDimmed}
              opacity={isDimmed ? 0.25 : 1}
              emissive={isSelected ? "#D0F701" : "#1A1A1A"}
              emissiveIntensity={isSelected ? 0.14 : 0.02}
            />
            {showEdges && !wireframe && (
              <Edges
                threshold={1}
                color={isSelected ? "#D0F701" : "#252525"}
                lineWidth={isSelected ? 1.8 : 0.9}
              />
            )}
          </mesh>
        )}

        {/* Layered paper-cut facial & coat appliques riding directly on this panel */}
        {hasMesh &&
          panel.appliques?.map((ap) => (
            <PaperAppliqueMesh
              key={ap.id}
              applique={ap}
              normalMap={normalMap}
              normalScaleVec={normalScaleVec}
              wireframe={wireframe}
              isDimmed={isDimmed}
            />
          ))}

        {hasMesh &&
          !wireframe &&
          panel.glueTabEdges?.map((edge) => (
            <GlueTabFlap
              key={`${panel.id}-tab-${edge}`}
              edge={edge}
              panelSize={panel.size}
              partFoldRef={partFoldRef}
              visible={showEdges}
            />
          ))}

        {panel.children?.map((child) => (
          <FoldablePanelNode
            key={child.id}
            panel={child}
            partFoldRef={partFoldRef}
            normalMap={normalMap}
            normalScaleVec={normalScaleVec}
            wireframe={wireframe}
            showEdges={showEdges}
            isSelected={isSelected}
            isDimmed={isDimmed}
          />
        ))}
      </group>
    </group>
  );
}

interface PartAssemblyProps {
  part: PapercraftPart;
  totalParts: number;
  smoothFoldRef: React.MutableRefObject<number>;
  normalMap: THREE.DataTexture | null;
  normalScaleVec: THREE.Vector2;
  wireframe: boolean;
  showEdges: boolean;
  exploded: boolean;
  isSelected: boolean;
  isDimmed: boolean;
  isHiddenSolo: boolean;
  isSoloActive: boolean;
  onSelect: () => void;
}

function PartAssembly({
  part,
  totalParts,
  smoothFoldRef,
  normalMap,
  normalScaleVec,
  wireframe,
  showEdges,
  exploded,
  isSelected,
  isDimmed,
  isHiddenSolo,
  isSoloActive,
  onSelect,
}: PartAssemblyProps) {
  const groupRef = useRef<THREE.Group>(null);
  const partFoldRef = useRef<number>(1);

  const explodeVec: [number, number, number] = useMemo(() => {
    if (!exploded) return [0, 0, 0];
    const [ax, ay, az] = part.assembledPosition;
    const dx = ax;
    const dy = ay - 0.55;
    const dz = az;
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.08) {
      return [0, (part.stepOrder - 1) * 0.25, 0];
    }
    return [dx * 0.65, dy * 0.65 + (part.stepOrder - 1) * 0.08, dz * 0.65];
  }, [exploded, part.assembledPosition, part.stepOrder]);

  const explodeProgressRef = useRef(exploded ? 1 : 0);

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05);
    const { partFold, dockT } = computePartFoldState(
      smoothFoldRef.current,
      part.stepOrder,
      totalParts,
      isSoloActive
    );
    partFoldRef.current = partFold;

    explodeProgressRef.current = THREE.MathUtils.damp(
      explodeProgressRef.current,
      exploded ? 1 : 0,
      10,
      dt
    );
    const expScale = explodeProgressRef.current * dockT;

    if (!groupRef.current) return;
    const targetPos: [number, number, number] = isSoloActive
      ? [0, 0.55, 0]
      : part.assembledPosition;

    const hoverY = isSelected ? Math.sin(performance.now() * 0.004) * 0.012 : 0;
    groupRef.current.position.set(
      THREE.MathUtils.lerp(part.flatPosition[0], targetPos[0], dockT) +
        explodeVec[0] * expScale,
      THREE.MathUtils.lerp(part.flatPosition[1], targetPos[1], dockT) +
        explodeVec[1] * expScale +
        hoverY,
      THREE.MathUtils.lerp(part.flatPosition[2], targetPos[2], dockT) +
        explodeVec[2] * expScale
    );
    groupRef.current.rotation.set(
      THREE.MathUtils.lerp(part.flatRotation[0], part.assembledRotation[0], dockT),
      THREE.MathUtils.lerp(part.flatRotation[1], part.assembledRotation[1], dockT),
      THREE.MathUtils.lerp(part.flatRotation[2], part.assembledRotation[2], dockT)
    );
  });

  if (isHiddenSolo) return null;

  return (
    <group
      ref={groupRef}
      name={`part-${part.letterLabel}-${part.id}`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
    >
      <FoldablePanelNode
        panel={part.rootPanel}
        partFoldRef={partFoldRef}
        normalMap={normalMap}
        normalScaleVec={normalScaleVec}
        wireframe={wireframe}
        showEdges={showEdges}
        isSelected={isSelected}
        isDimmed={isDimmed}
      />
    </group>
  );
}

function CircularStudioGrid() {
  const rings = useMemo(() => {
    const radii = [1.1, 2.2, 3.3, 4.5, 5.8];
    return radii.map((r) => {
      const pts: [number, number, number][] = [];
      const segments = 96;
      for (let i = 0; i <= segments; i++) {
        const theta = (i / segments) * Math.PI * 2;
        pts.push([Math.cos(theta) * r, -0.004, Math.sin(theta) * r]);
      }
      return { r, pts };
    });
  }, []);

  const spokes = useMemo(() => {
    const angles = [0, 45, 90, 135];
    return angles.map((deg) => {
      const rad = (deg * Math.PI) / 180;
      const r = 5.8;
      return [
        [-Math.cos(rad) * r, -0.004, -Math.sin(rad) * r] as [number, number, number],
        [Math.cos(rad) * r, -0.004, Math.sin(rad) * r] as [number, number, number],
      ];
    });
  }, []);

  return (
    <group>
      {rings.map((ring, idx) => (
        <Line
          key={`ring-${ring.r}`}
          points={ring.pts}
          color="#D8D0C2"
          lineWidth={idx === 1 ? 1.1 : 0.75}
          transparent
          opacity={Math.max(0.18, 0.65 - idx * 0.11)}
        />
      ))}
      {spokes.map((pts, idx) => (
        <Line
          key={`spoke-${idx}`}
          points={pts}
          color="#DED7CA"
          lineWidth={0.65}
          transparent
          opacity={0.35}
        />
      ))}
    </group>
  );
}

function VirtualPaperSheets({
  smoothFoldRef,
}: {
  smoothFoldRef: React.MutableRefObject<number>;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const matRefs = useRef<Array<THREE.MeshStandardMaterial | null>>([]);

  useFrame(() => {
    const opacity = clamp01(1 - (smoothFoldRef.current - 0.35) / 0.45);
    if (groupRef.current) groupRef.current.visible = opacity > 0.01;
    for (const mat of matRefs.current) {
      if (mat) mat.opacity = opacity * 0.9;
    }
  });

  const sheets: { pos: [number, number, number]; size: [number, number] }[] = [
    { pos: [-1.4, 0.005, -0.35], size: [2.1, 2.97] },
    { pos: [1.3, 0.005, 0.15], size: [2.1, 2.97] },
  ];

  return (
    <group ref={groupRef}>
      {sheets.map((sheet, idx) => (
        <mesh
          key={`sheet-${idx}`}
          position={sheet.pos}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
        >
          <planeGeometry args={sheet.size} />
          <meshStandardMaterial
            ref={(el) => {
              matRefs.current[idx] = el;
            }}
            color="#FFFFFF"
            roughness={0.92}
            transparent
            opacity={0.9}
          />
          <Edges threshold={1} color="#CFC7B8" />
        </mesh>
      ))}
    </group>
  );
}

function PapercraftScene({
  model,
  targetFold,
  wireframe,
  showEdges,
  exploded,
  showConnections,
  soloPartMode,
  selectedPartId,
  hiddenPartIds,
  onSelectPart,
  controlsRef,
  cameraGoalRef,
}: {
  model: PapercraftModel;
  targetFold: number; // 0..1
  wireframe: boolean;
  showEdges: boolean;
  exploded: boolean;
  showConnections: boolean;
  soloPartMode: boolean;
  selectedPartId: string | null;
  hiddenPartIds: Set<string>;
  onSelectPart: (partId: string | null) => void;
  controlsRef: React.RefObject<React.ComponentRef<typeof OrbitControls> | null>;
  cameraGoalRef: React.MutableRefObject<THREE.Vector3 | null>;
}) {
  const smoothFoldRef = useRef(targetFold);
  const connGroupRef = useRef<THREE.Group>(null);
  const normalMap = useMemo(() => createCardstockNormalMap(), []);
  const normalScaleVec = useMemo(() => new THREE.Vector2(0.08, 0.08), []);

  useEffect(() => {
    return () => {
      normalMap?.dispose();
    };
  }, [normalMap]);

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05);
    const camera = state.camera;
    const diff = targetFold - smoothFoldRef.current;
    const nextFold =
      Math.abs(diff) < 0.0004
        ? targetFold
        : THREE.MathUtils.damp(smoothFoldRef.current, targetFold, 11, dt);
    smoothFoldRef.current = nextFold;

    if (connGroupRef.current) {
      connGroupRef.current.visible =
        showConnections &&
        !hiddenPartIds.has(model.parts[0]?.id ?? "") &&
        nextFold > 0.55;
    }

    // Smoothly transition camera position when a 4-side preset button was clicked
    if (cameraGoalRef.current) {
      const goal = cameraGoalRef.current;
      camera.position.x = THREE.MathUtils.damp(camera.position.x, goal.x, 7, dt);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, goal.y, 7, dt);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, goal.z, 7, dt);
      if (camera.position.distanceTo(goal) < 0.02) {
        camera.position.copy(goal);
        cameraGoalRef.current = null;
      }
    }

    const controls = controlsRef.current;
    // Only damp orbit target while folding or transitioning to a camera preset so user panning works freely.
    if (controls && (Math.abs(targetFold - nextFold) > 0.002 || cameraGoalRef.current !== null)) {
      const dockT = easeInOutCubic(clamp01((nextFold - 0.3) / 0.7));
      const desiredTargetY = THREE.MathUtils.lerp(0.15, 0.78, dockT);
      const desiredTargetZ = THREE.MathUtils.lerp(-0.15, 0.16, dockT);
      controls.target.x = THREE.MathUtils.damp(controls.target.x, 0, 5, dt);
      controls.target.y = THREE.MathUtils.damp(
        controls.target.y,
        desiredTargetY,
        5,
        dt
      );
      controls.target.z = THREE.MathUtils.damp(
        controls.target.z,
        desiredTargetZ,
        5,
        dt
      );
      controls.update();
    }
  });

  const connectionLines = useMemo(() => {
    if (!showConnections || model.parts.length < 2) return [];
    const root = model.parts[0];
    const rPos: [number, number, number] = [
      root.assembledPosition[0],
      root.assembledPosition[1] + root.dimensions.height * 0.5,
      root.assembledPosition[2],
    ];
    return model.parts.slice(1).filter((p) => !hiddenPartIds.has(p.id)).map((p) => ({
      id: p.id,
      selected: selectedPartId === p.id || selectedPartId === root.id,
      from: rPos,
      to: [
        p.assembledPosition[0],
        p.assembledPosition[1] + p.dimensions.height * 0.5,
        p.assembledPosition[2],
      ] as [number, number, number],
    }));
  }, [showConnections, model.parts, hiddenPartIds, selectedPartId]);

  return (
    <>
      <CircularStudioGrid />
      <VirtualPaperSheets smoothFoldRef={smoothFoldRef} />

      <group ref={connGroupRef} visible={false}>
        {connectionLines.map((line) => (
          <Line
            key={`conn-${line.id}`}
            points={[line.from, line.to]}
            color={line.selected ? "#D0F701" : "#929292"}
            lineWidth={line.selected ? 2 : 1}
            dashed
            dashSize={0.05}
            gapSize={0.03}
          />
        ))}
      </group>

      <group>
        {model.parts.map((part) => {
          const isSelected = selectedPartId === part.id;
          const soloActive = soloPartMode && selectedPartId !== null;
          const isHidden = hiddenPartIds.has(part.id);
          return (
            <PartAssembly
              key={part.id}
              part={part}
              totalParts={model.parts.length}
              smoothFoldRef={smoothFoldRef}
              normalMap={normalMap}
              normalScaleVec={normalScaleVec}
              wireframe={wireframe}
              showEdges={showEdges}
              exploded={exploded}
              isSelected={isSelected}
              isDimmed={!soloActive && selectedPartId !== null && !isSelected}
              isHiddenSolo={isHidden || (soloActive && !isSelected)}
              isSoloActive={soloActive && isSelected}
              onSelect={() =>
                onSelectPart(selectedPartId === part.id ? null : part.id)
              }
            />
          );
        })}
      </group>
    </>
  );
}

export function PapercraftViewport({
  model,
  foldProgress,
  onFoldProgressChange,
  selectedPartId,
  onSelectPart,
  hiddenPartIds = new Set<string>(),
  onToggleHidePart,
  onRestoreParts,
}: PapercraftViewportProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [playDirection, setPlayDirection] = useState<1 | -1>(1);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>("medium");
  const [wireframe, setWireframe] = useState(false);
  const [showEdges, setShowEdges] = useState(true);
  const [exploded, setExploded] = useState(false);
  const [showConnections, setShowConnections] = useState(false);
  // Solo mode is tied to the specific part it was enabled for, so it switches off
  // automatically whenever the selection changes or is cleared.
  const [soloPartId, setSoloPartId] = useState<string | null>(null);
  const soloPartMode = soloPartId !== null && soloPartId === selectedPartId;
  const [autoRotate, setAutoRotate] = useState(false);
  const [activeSide, setActiveSide] = useState<CameraSide>("iso");

  const controlsRef = useRef<React.ComponentRef<typeof OrbitControls>>(null);
  const cameraGoalRef = useRef<THREE.Vector3 | null>(null);

  // Latest fold progress, read when playback starts without restarting the loop every frame
  const foldProgressRef = useRef(foldProgress);
  useEffect(() => {
    foldProgressRef.current = foldProgress;
  }, [foldProgress]);

  useEffect(() => {
    if (!isPlaying) return;
    let frameId: number;
    let lastTime = performance.now();
    let current = foldProgressRef.current;
    let lastReported = Math.round(current);
    const rate = PLAYBACK_SPEEDS[playbackSpeed].rate;

    const tick = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;
      current += dt * rate * playDirection;
      if (playDirection === 1 && current >= 100) {
        onFoldProgressChange(100);
        setIsPlaying(false);
        return;
      }
      if (playDirection === -1 && current <= 0) {
        onFoldProgressChange(0);
        setIsPlaying(false);
        return;
      }
      const rounded = Math.round(current);
      if (rounded !== lastReported) {
        lastReported = rounded;
        onFoldProgressChange(rounded);
      }
      frameId = requestAnimationFrame(tick);
    };

    frameId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frameId);
  }, [isPlaying, playDirection, playbackSpeed, onFoldProgressChange]);

  const foldNormalized = foldProgress / 100;
  const activePart = model.parts.find((p) => p.id === selectedPartId) ?? null;

  const phaseLabel =
    foldProgress < 15
      ? "Flat Cutout Nets"
      : foldProgress < 65
      ? "Crease Folding"
      : foldProgress < 98
      ? "Assembling Parts"
      : "Assembled 3D Model";

  const handleSelectCameraSide = (side: CameraSide) => {
    setActiveSide(side);
    setAutoRotate(false);
    const [x, y, z] = CAMERA_VIEWS[side].pos;
    cameraGoalRef.current = new THREE.Vector3(x, y, z);
  };

  // Pro studio keyboard shortcuts: Space = Play/Pause, 1-5 = Camera sides, R = Reset
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;

      if (e.code === "Space") {
        e.preventDefault();
        if (foldProgress >= 100 && !isPlaying) {
          onFoldProgressChange(0);
        }
        setIsPlaying((p) => !p);
      } else if (e.key === "1") {
        handleSelectCameraSide("iso");
      } else if (e.key === "2") {
        handleSelectCameraSide("front");
      } else if (e.key === "3") {
        handleSelectCameraSide("right");
      } else if (e.key === "4") {
        handleSelectCameraSide("back");
      } else if (e.key === "5") {
        handleSelectCameraSide("left");
      } else if (e.key === "6") {
        handleSelectCameraSide("top");
      } else if (e.key === "7") {
        handleSelectCameraSide("bottom");
      } else if (e.key === "r" || e.key === "R") {
        handleSelectCameraSide("iso");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [foldProgress, isPlaying, onFoldProgressChange]);

  return (
    <main
      className="no-print relative flex-1 h-full overflow-hidden"
      style={{
        background:
          "radial-gradient(circle at 52% 44%, #FFFFFF 0%, #F5F5F5 60%, #E9E9E9 100%)",
      }}
    >
      {/* Three.js Canvas: Crisp Isometric Perspective (fov: 35) */}
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: CAMERA_VIEWS.iso.pos, fov: 35 }}
        onPointerMissed={() => onSelectPart(null)}
        className="h-full w-full"
      >
        <color attach="background" args={["#F5F5F5"]} />

        {/* Warm Ambient + 4-Angle Studio Lighting for Front, Right, Back & Left clarity */}
        <ambientLight intensity={0.55} color="#FFF8EE" />
        <hemisphereLight
          args={["#FFFDF9", "#E6DDD0", 0.5]}
          position={[0, 8, 0]}
        />

        {/* Key Light (Warm directional casting soft shadows) */}
        <directionalLight
          position={[4.5, 7.5, 5.5]}
          intensity={1.3}
          color="#FFF5E6"
          castShadow
          shadow-mapSize-width={2048}
          shadow-mapSize-height={2048}
          shadow-bias={-0.0004}
        />

        {/* Warm Front-Left Fill Light */}
        <directionalLight
          position={[-5, 3.5, 3]}
          intensity={0.45}
          color="#FBEAD6"
        />

        {/* Warm Back-Right Fill Light (illuminates Back & Right faces evenly) */}
        <directionalLight
          position={[4, 3, -5]}
          intensity={0.45}
          color="#F8EEE2"
        />

        {/* Cool Back Rim Light for crisp origami silhouette separation */}
        <directionalLight
          position={[-2.5, 5, -6]}
          intensity={0.55}
          color="#DCE9F7"
        />

        {/* Gentle Under-Bounce Light for clear Bottom Camera inspection */}
        <directionalLight
          position={[0, -5, 2]}
          intensity={0.48}
          color="#FFF8EE"
        />

        {/* Realistic Soft Contact Shadows (hidden when viewing from underneath) */}
        {activeSide !== "bottom" && (
          <ContactShadows
            position={[0, 0.001, 0]}
            opacity={0.5}
            scale={11}
            blur={2.5}
            far={4.5}
            resolution={1024}
            color="#2A241E"
          />
        )}

        <PapercraftScene
          model={model}
          targetFold={foldNormalized}
          wireframe={wireframe}
          showEdges={showEdges}
          exploded={exploded}
          showConnections={showConnections}
          soloPartMode={soloPartMode}
          selectedPartId={selectedPartId}
          hiddenPartIds={hiddenPartIds}
          onSelectPart={onSelectPart}
          controlsRef={controlsRef}
          cameraGoalRef={cameraGoalRef}
        />

        <OrbitControls
          ref={controlsRef}
          enableDamping
          dampingFactor={0.06}
          autoRotate={autoRotate}
          autoRotateSpeed={2.2}
          minDistance={2.2}
          maxDistance={12}
          minPolarAngle={0.02}
          maxPolarAngle={Math.PI - 0.02}
          target={[0, 0.78, 0.16]}
          onStart={() => {
            cameraGoalRef.current = null;
          }}
        />
      </Canvas>

      {/* Top Floating Header Bar: Model Info + 4-Side Camera Presets + Tool Pills */}
      <div className="pointer-events-none absolute top-5 left-5 right-5 flex flex-wrap items-start justify-between gap-3">
        <div className="pointer-events-auto rounded-xl border border-neutral-200/80 bg-white/85 px-3.5 py-2.5 shadow-sm backdrop-blur-md">
          <div className="flex items-center gap-2">
            <span className="h-2 w-2 rounded-full bg-[#D0F701] ring-1 ring-[#252525]/30" />
            <span className="text-sm font-semibold tracking-tight text-neutral-900">
              {model.name}
            </span>
            <span className="rounded-md border border-neutral-200/80 bg-neutral-100 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase text-neutral-600">
              {model.detailLevel}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs text-neutral-500">
            {activePart ? (
              <>
                <span>
                  Part{" "}
                  <strong className="font-mono font-semibold text-[#252525]">
                    {activePart.letterLabel}
                  </strong>{" "}
                  <span className="font-medium text-neutral-800">
                    {activePart.name}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setSoloPartId(soloPartMode ? null : selectedPartId)}
                  className={`rounded-full px-2 py-0.5 font-mono text-[10px] font-medium transition-all duration-150 cursor-pointer ${
                    soloPartMode
                      ? "bg-[#252525] text-[#d0f701]"
                      : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200 hover:text-neutral-900"
                  }`}
                >
                  {soloPartMode ? "Solo On" : "Solo Part"}
                </button>
                {onToggleHidePart && (
                  <button
                    type="button"
                    onClick={() => {
                      onToggleHidePart(activePart.id);
                      onSelectPart(null);
                    }}
                    className="rounded-full bg-neutral-100 px-2 py-0.5 font-mono text-[10px] font-medium text-neutral-600 hover:bg-neutral-200 hover:text-neutral-900 cursor-pointer"
                  >
                    Hide
                  </button>
                )}
              </>
            ) : (
              <span>
                Click any part · Drag to rotate · Right-drag to pan · Scroll to zoom
                {hiddenPartIds.size > 0 && onRestoreParts && (
                  <button
                    type="button"
                    onClick={onRestoreParts}
                    className="ml-2 rounded-full bg-[#252525] px-2 py-0.5 font-mono text-[10px] font-bold text-[#d0f701] cursor-pointer"
                  >
                    Restore {hiddenPartIds.size} hidden
                  </button>
                )}
              </span>
            )}
          </div>
        </div>

        <div className="pointer-events-auto flex flex-wrap items-center gap-2">
          {/* 4-Side Camera Preset Pill Bar */}
          <div className="flex items-center gap-0.5 rounded-full border border-neutral-200/80 bg-white/80 p-1 shadow-sm backdrop-blur-md">
            <span className="hidden lg:flex items-center gap-1 pl-2.5 pr-1 text-neutral-400">
              <Compass className="h-3.5 w-3.5" />
            </span>
            {(Object.keys(CAMERA_VIEWS) as CameraSide[]).map((side) => {
              const isActive = activeSide === side && !autoRotate;
              return (
                <button
                  key={side}
                  type="button"
                  onClick={() => handleSelectCameraSide(side)}
                  title={`View ${CAMERA_VIEWS[side].label}`}
                  className={`rounded-full px-2.5 py-1 text-xs font-medium transition-all duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer ${
                    isActive
                      ? "bg-neutral-900 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]"
                      : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
                  }`}
                >
                  {CAMERA_VIEWS[side].label}
                </button>
              );
            })}
            <div className="mx-1 h-3.5 w-px bg-neutral-200" />
            <button
              type="button"
              onClick={() => setAutoRotate((v) => !v)}
              title="Toggle 4-side turntable auto-rotate"
              className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium transition-all duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer ${
                autoRotate
                  ? "bg-neutral-900 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]"
                  : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
              }`}
            >
              <RotateCw className={`h-3 w-3 ${autoRotate ? "animate-spin text-[#d0f701]" : ""}`} />
              <span className="hidden sm:inline">Rotate</span>
            </button>
          </div>

          {/* Monochrome Viewport Tool Pills */}
          <div className="flex items-center gap-0.5 rounded-full border border-neutral-200/80 bg-white/80 p-1 shadow-sm backdrop-blur-md">
            <button
              type="button"
              onClick={() => setShowEdges((v) => !v)}
              title="Toggle crease edges & glue tabs"
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer ${
                showEdges
                  ? "bg-neutral-900 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]"
                  : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
              }`}
            >
              <ScanLine className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Creases</span>
            </button>

            <button
              type="button"
              onClick={() => setWireframe((v) => !v)}
              title="Toggle wireframe mesh"
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer ${
                wireframe
                  ? "bg-neutral-900 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]"
                  : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
              }`}
            >
              <Grid3X3 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Wire</span>
            </button>

            <button
              type="button"
              onClick={() => setExploded((v) => !v)}
              title="Toggle exploded assembly"
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer ${
                exploded
                  ? "bg-neutral-900 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.15)]"
                  : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
              }`}
            >
              <Expand className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Explode</span>
            </button>

            <button
              type="button"
              onClick={() => setShowConnections((v) => !v)}
              title="Toggle part connection lines"
              className={`flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition-all duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer ${
                showConnections
                  ? "bg-[#252525] text-[#d0f701]"
                  : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"
              }`}
            >
              <span className="hidden sm:inline">Links</span>
            </button>

            <div className="mx-1 h-3.5 w-px bg-neutral-200" />

            <button
              type="button"
              onClick={() => {
                setExploded(false);
                setWireframe(false);
                setShowEdges(true);
                setAutoRotate(false);
                setSoloPartId(null);
                onSelectPart(null);
                onRestoreParts?.();
                handleSelectCameraSide("iso");
              }}
              title="Reset view & restore all parts"
              aria-label="Reset camera and restore all parts"
              className="flex h-7 w-7 items-center justify-center rounded-full text-neutral-500 transition-all duration-150 ease-out hover:bg-neutral-100 hover:text-neutral-900 active:scale-[0.95] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Bottom Floating Fold Animation Dock */}
      <div className="pointer-events-none absolute bottom-5 left-5 right-5 flex justify-center">
        <div className="pointer-events-auto w-full max-w-2xl rounded-2xl border border-neutral-200/80 bg-white/88 px-5 py-3.5 shadow-lg shadow-neutral-900/5 backdrop-blur-md">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={() => {
                  if (!isPlaying) {
                    setPlayDirection(foldProgress >= 100 ? -1 : 1);
                  }
                  setIsPlaying((p) => !p);
                }}
                className="flex h-8 w-8 items-center justify-center rounded-full border border-[#252525] bg-[#252525] text-[#d0f701] shadow-xs transition-all duration-150 ease-out hover:bg-[#333333] active:scale-[0.96] focus-visible:ring-2 focus-visible:ring-[#252525] outline-none cursor-pointer"
                aria-label={
                  isPlaying
                    ? "Pause fold animation"
                    : foldProgress >= 100
                    ? "Unfold model"
                    : "Fold model"
                }
                title={
                  isPlaying
                    ? "Pause"
                    : foldProgress >= 100
                    ? "Smoothly unfold (100% → 0%)"
                    : "Smoothly fold (0% → 100%)"
                }
              >
                {isPlaying ? (
                  <Pause className="h-3.5 w-3.5" />
                ) : (
                  <Play className="h-3.5 w-3.5 ml-0.5" />
                )}
              </button>
              <div>
                <div className="text-xs font-semibold text-neutral-900">
                  Fold Animation
                </div>
                <div className="text-[11px] text-neutral-500">
                  {phaseLabel}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* 3-Level Playback Speed Selector (Low / Medium / High) */}
              <div
                className="flex items-center gap-0.5 rounded-full border border-neutral-200/70 bg-neutral-100 p-0.5"
                role="group"
                aria-label="Animation playback speed"
              >
                <span className="pl-2 pr-1 text-[10px] font-medium text-neutral-400">
                  Speed
                </span>
                {(Object.keys(PLAYBACK_SPEEDS) as PlaybackSpeed[]).map((spd) => {
                  const active = playbackSpeed === spd;
                  return (
                    <button
                      key={spd}
                      type="button"
                      title={PLAYBACK_SPEEDS[spd].title}
                      onClick={() => setPlaybackSpeed(spd)}
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium transition-all duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer ${
                        active
                          ? "bg-neutral-900 text-white shadow-xs"
                          : "text-neutral-600 hover:text-neutral-900"
                      }`}
                    >
                      {PLAYBACK_SPEEDS[spd].label}
                    </button>
                  );
                })}
              </div>

              {/* Quick Fold Stage Presets */}
              <div className="flex items-center gap-0.5 rounded-full border border-neutral-200/70 bg-neutral-100 p-0.5">
                {[0, 50, 100].map((preset) => {
                  const isActive = Math.abs(foldProgress - preset) <= 3;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => {
                        setIsPlaying(false);
                        onFoldProgressChange(preset);
                      }}
                      className={`rounded-full px-2 py-1 font-mono text-[10px] font-medium transition-all duration-150 ease-out active:scale-[0.97] focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer ${
                        isActive
                          ? "bg-white text-neutral-900 shadow-xs border border-neutral-200/80"
                          : "text-neutral-600 hover:text-neutral-900 border border-transparent"
                      }`}
                    >
                      {preset === 0 ? "0% Net" : preset === 50 ? "50%" : "100% 3D"}
                    </button>
                  );
                })}
                <span className="ml-0.5 rounded-full bg-neutral-900 px-2.5 py-1 font-mono text-[11px] font-semibold text-white">
                  {foldProgress}%
                </span>
              </div>
            </div>
          </div>

          <input
            type="range"
            min={0}
            max={100}
            value={foldProgress}
            onChange={(e) => {
              setIsPlaying(false);
              onFoldProgressChange(Number(e.target.value));
            }}
            style={{
              background: `linear-gradient(to right, #252525 0%, #252525 ${foldProgress}%, #DCDCDC ${foldProgress}%, #E5E5E5 100%)`,
            }}
            aria-label="Fold progress percentage"
            className="kami-slider h-1.5 w-full rounded-full focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none"
          />

          <div className="mt-1.5 flex justify-between font-mono text-[10px] text-neutral-400">
            <span>0% Flat Nets</span>
            <span>50% Crease Fold</span>
            <span>100% Assembled</span>
          </div>
        </div>
      </div>

      {/* Subtle Bottom Corner Studio Indicators (Desktop 2XL so it never overlaps Fold Dock) */}
      {showEdges && (
        <div className="pointer-events-none absolute bottom-5 left-5 hidden 2xl:flex items-center gap-3 rounded-full border border-neutral-200/70 bg-white/75 px-3.5 py-1.5 text-[11px] text-neutral-600 shadow-xs backdrop-blur-md">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3.5 border-t-2 border-dashed border-[#C94A29]" />
            Mountain
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-3.5 border-t-2 border-dotted border-[#2B5B84]" />
            Valley
          </span>
        </div>
      )}

      <div className="pointer-events-none absolute bottom-5 right-5 hidden xl:flex items-center gap-2 rounded-full border border-neutral-200/70 bg-white/75 px-3.5 py-1.5 font-mono text-[10px] text-neutral-500 shadow-xs backdrop-blur-md">
        <span>1 unit = 10 cm</span>
        <span className="text-neutral-300">·</span>
        <span>Keys 1–7 · Space</span>
      </div>
    </main>
  );
}
