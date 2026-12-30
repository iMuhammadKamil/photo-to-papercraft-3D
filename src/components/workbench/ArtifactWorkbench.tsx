"use client";

import React, { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { Canvas, useLoader } from "@react-three/fiber";
import { Html, Line, OrbitControls } from "@react-three/drei";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as THREE from "three";
import {
  Eye,
  EyeOff,
  Layers,
  Move3d,
  Printer,
  RotateCcw,
  Tags,
  FileDown,
} from "lucide-react";
import { api, ApiError } from "@/lib/api-client";
import { useSession } from "@/components/session/SessionProvider";
import { Alert, Badge, Button, Card, ErrorState, Modal, PageLoader } from "@/components/ui";

/* ── API payload types ─────────────────────────────────────────────────── */

interface WorkbenchVec3 {
  x: number;
  y: number;
  z: number;
}

interface WorkbenchPart {
  partCode: string;
  name: string;
  colorHex: string;
  accentColorHex?: string;
  description: string;
  functionText: string;
  materialText: string;
  connectionsSummary: string;
  educationalFacts: string;
  polygonCount: number;
  glueTabsCount: number;
  sheetNumber: number;
  stepOrder: number;
  explodeVector: WorkbenchVec3;
  assembledPosition: WorkbenchVec3;
}

interface WorkbenchConnection {
  fromPartCode: string;
  toPartCode: string;
  label: string;
  anchorFrom: WorkbenchVec3;
  anchorTo: WorkbenchVec3;
}

interface WorkbenchPayload {
  jobId: string;
  projectId: string | null;
  title: string;
  subjectSummary: string;
  educationalOverview: string;
  difficulty: string;
  qualityLevel: string;
  totalPolygons: number;
  partsCount: number;
  parts: WorkbenchPart[];
  connections: WorkbenchConnection[];
}

interface ArtifactsPayload {
  model3d: {
    glb: { url: string; expiresAt: string } | null;
    obj: { url: string; expiresAt: string } | null;
    stl: { url: string; expiresAt: string } | null;
  };
  papercraft: {
    pdf: { url: string; expiresAt: string } | null;
    totalSheets: number;
    sheetPreviews: Array<{ sheetNumber: number; url?: string }>;
  };
  assemblyGuide: { url: string; expiresAt: string } | null;
}

/* ── 3D scene ──────────────────────────────────────────────────────────── */

function ModelScene({
  glbUrl,
  parts,
  connections,
  explodeFactor,
  selectedPart,
  onSelectPart,
  hiddenParts,
  showLabels,
  showConnections,
  moveOffsets,
}: {
  glbUrl: string;
  parts: WorkbenchPart[];
  connections: WorkbenchConnection[];
  explodeFactor: number;
  selectedPart: string | null;
  onSelectPart: (code: string | null) => void;
  hiddenParts: Set<string>;
  showLabels: boolean;
  showConnections: boolean;
  moveOffsets: Record<string, [number, number, number]>;
}) {
  const gltf = useLoader(GLTFLoader, glbUrl) as unknown as { scene: THREE.Group };

  const partByCode = useMemo(() => {
    const map = new Map<string, WorkbenchPart>();
    for (const part of parts) map.set(part.partCode, part);
    return map;
  }, [parts]);

  // Detach each part node from the loaded scene root so it can carry its own
  // event handlers and explode transform. GLB nodes are named by part code.
  const partNodes = useMemo(() => {
    gltf.scene.updateMatrixWorld(true);
    const found = new Map<string, THREE.Object3D>();
    const leftovers: THREE.Object3D[] = [];
    for (const child of [...gltf.scene.children]) {
      const name = child.name ?? "";
      const code = name.startsWith("part_") ? name.slice(5) : name;
      if (partByCode.has(code)) {
        gltf.scene.remove(child);
        found.set(code, child);
      } else {
        leftovers.push(child);
      }
    }
    void leftovers;
    return found;
  }, [gltf, partByCode]);

  const connectedCodes = useMemo(() => {
    if (!selectedPart) return new Set<string>();
    const set = new Set<string>();
    for (const connection of connections) {
      if (connection.fromPartCode === selectedPart) set.add(connection.toPartCode);
      if (connection.toPartCode === selectedPart) set.add(connection.fromPartCode);
    }
    return set;
  }, [connections, selectedPart]);

  // Material sync: distinct colors, double-sided paper shading, selection +
  // connected-part highlight.
  useEffect(() => {
    for (const [code, node] of partNodes.entries()) {
      const part = partByCode.get(code);
      if (!part) continue;
      node.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (!mesh.material) return;
        const material = (Array.isArray(mesh.material) ? mesh.material[0] : mesh.material) as
          | THREE.MeshStandardMaterial
          | undefined;
        if (!material) return;
        if ("color" in material && part.colorHex) {
          material.color = new THREE.Color(part.colorHex);
        }
        material.side = THREE.DoubleSide;
        material.roughness = 0.78;
        material.metalness = 0.04;
        material.flatShading = true;
        if ("emissive" in material) {
          if (code === selectedPart) {
            material.emissive = new THREE.Color("#d0f701");
            material.emissiveIntensity = 0.22;
          } else if (connectedCodes.has(code)) {
            material.emissive = new THREE.Color("#929292");
            material.emissiveIntensity = 0.16;
          } else {
            material.emissiveIntensity = 0;
          }
        }
        material.needsUpdate = true;
      });
    }
  }, [partNodes, partByCode, selectedPart, connectedCodes]);

  const modelCenter = useMemo(() => {
    const box = new THREE.Box3();
    for (const node of partNodes.values()) box.expandByObject(node);
    if (box.isEmpty()) return new THREE.Vector3(0, 0.8, 0);
    return box.getCenter(new THREE.Vector3());
  }, [partNodes]);

  return (
    <>
      <color attach="background" args={["#f5f5f5"]} />
      <hemisphereLight args={["#ffffff", "#dcdcdc", 1.15]} />
      <ambientLight intensity={0.45} />
      <directionalLight position={[5, 8, 6]} intensity={1.35} />
      <directionalLight position={[-6, 5, -5]} intensity={0.65} />
      <gridHelper args={[6, 12, "#929292", "#dedede"]} position={[0, -0.005, 0]} />

      {/* Remaining non-part scene content (materials, group wrappers) */}
      {gltf.scene.children.length > 0 && (
        <primitive object={gltf.scene} />
      )}

      {/* One interactive group per part */}
      {parts.map((part) => {
        const node = partNodes.get(part.partCode);
        if (!node) return null;
        const hidden = hiddenParts.has(part.partCode);
        const offset = moveOffsets[part.partCode] ?? [0, 0, 0];
        return (
          <group
            key={part.partCode}
            position={[
              node.position.x + part.explodeVector.x * explodeFactor + offset[0],
              node.position.y + part.explodeVector.y * explodeFactor + offset[1],
              node.position.z + part.explodeVector.z * explodeFactor + offset[2],
            ]}
            visible={!hidden}
            onPointerDown={(event) => {
              event.stopPropagation();
              onSelectPart(part.partCode);
            }}
          >
            <primitive object={node} />
          </group>
        );
      })}

      {/* Connection anchor lines */}
      {showConnections &&
        connections.map((connection, index) => {
          const isSelectedLine =
            selectedPart !== null &&
            (connection.fromPartCode === selectedPart ||
              connection.toPartCode === selectedPart);
          const from = connection.anchorFrom;
          const to = connection.anchorTo;
          const scale = 1 + explodeFactor;
          return (
            <Line
              key={`conn-${connection.fromPartCode}-${connection.toPartCode}-${index}`}
              points={[
                [from.x * scale, from.y * scale, from.z * scale],
                [to.x * scale, to.y * scale, to.z * scale],
              ]}
              color={isSelectedLine ? "#d0f701" : "#929292"}
              lineWidth={isSelectedLine ? 2.5 : 1.1}
              transparent
              opacity={0.75}
            />
          );
        })}

      {/* Part labels */}
      {showLabels &&
        parts.map((part) => {
          const node = partNodes.get(part.partCode);
          if (!node || hiddenParts.has(part.partCode)) return null;
          const offset = moveOffsets[part.partCode] ?? [0, 0, 0];
          return (
            <Html
              key={`label-${part.partCode}`}
              position={[
                node.position.x + part.explodeVector.x * explodeFactor + offset[0],
                node.position.y + part.explodeVector.y * explodeFactor + offset[1] + 0.5,
                node.position.z + part.explodeVector.z * explodeFactor + offset[2],
              ]}
              center
              zIndexRange={[20, 0]}
            >
              <button
                onClick={() => onSelectPart(part.partCode)}
                aria-label={`Select part ${part.partCode}: ${part.name}`}
                className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold shadow-sm ${
                  selectedPart === part.partCode
                    ? "border-[#252525] bg-[#252525] text-[#d0f701] dark:border-[#d0f701] dark:bg-[#d0f701] dark:text-[#252525]"
                    : connectedCodes.has(part.partCode)
                      ? "border-[var(--kami-indigo)] bg-white text-[var(--kami-indigo-text)]"
                      : "border-neutral-300 bg-white/90 text-neutral-700"
                }`}
              >
                {part.partCode}
              </button>
            </Html>
          );
        })}

      <OrbitControls
        makeDefault
        enableDamping
        minDistance={1.5}
        maxDistance={18}
        target={[modelCenter.x, modelCenter.y, modelCenter.z]}
      />
    </>
  );
}

/* ── Workbench shell ───────────────────────────────────────────────────── */

export function ArtifactWorkbench({ jobId }: { jobId: string }) {
  const { status, guestRemaining } = useSession();
  const [workbench, setWorkbench] = useState<WorkbenchPayload | null>(null);
  const [artifacts, setArtifacts] = useState<ArtifactsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [explodePercent, setExplodePercent] = useState(0);
  const [selectedPart, setSelectedPart] = useState<string | null>(null);
  const [hiddenParts, setHiddenParts] = useState<Set<string>>(new Set());
  const [showLabels, setShowLabels] = useState(true);
  const [showConnections, setShowConnections] = useState(true);
  const [moveOffsets, setMoveOffsets] = useState<Record<string, [number, number, number]>>({});
  const [sheetsOpen, setSheetsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // Yield before writing state so the mount effect never sets state synchronously.
    const start = async () => {
      await Promise.resolve();
      if (cancelled) return;
      setLoading(true);
      setError(null);
      Promise.all([
        api.get<WorkbenchPayload>(`/api/generations/${jobId}/workbench`),
        api.get<ArtifactsPayload>(`/api/generations/${jobId}/artifacts`),
      ])
        .then(([wb, arts]) => {
          if (cancelled) return;
          setWorkbench(wb);
          setArtifacts(arts);
        })
        .catch((err) => {
          if (cancelled) return;
          setError(
            err instanceof ApiError ? err.message : "Could not load the generated model."
          );
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };
    void start();
    return () => {
      cancelled = true;
    };
  }, [jobId]);

  const selected = selectedPart
    ? workbench?.parts.find((part) => part.partCode === selectedPart)
    : null;

  const connectedCodes = useMemo(() => {
    if (!selectedPart || !workbench) return new Set<string>();
    const set = new Set<string>();
    for (const connection of workbench.connections) {
      if (connection.fromPartCode === selectedPart) set.add(connection.toPartCode);
      if (connection.toPartCode === selectedPart) set.add(connection.fromPartCode);
    }
    return set;
  }, [selectedPart, workbench]);

  const moveSelected = (axis: 0 | 1 | 2, delta: number) => {
    if (!selectedPart) return;
    setMoveOffsets((current) => {
      const offset = current[selectedPart] ?? [0, 0, 0];
      const next = [...offset] as [number, number, number];
      next[axis] += delta;
      return { ...current, [selectedPart]: next };
    });
  };

  const restoreSelected = () => {
    if (!selectedPart) return;
    setMoveOffsets((current) => ({ ...current, [selectedPart]: [0, 0, 0] }));
  };

  const resetAllParts = () => {
    setMoveOffsets({});
    setExplodePercent(0);
    setHiddenParts(new Set());
    setSelectedPart(null);
  };

  const toggleHidden = (code: string) => {
    setHiddenParts((current) => {
      const next = new Set(current);
      if (next.has(code)) next.delete(code);
      else next.add(code);
      return next;
    });
  };

  const printPdf = (url: string | null | undefined) => {
    if (!url) return;
    const iframe = document.createElement("iframe");
    iframe.style.position = "fixed";
    iframe.style.right = "0";
    iframe.style.bottom = "0";
    iframe.style.width = "0";
    iframe.style.height = "0";
    iframe.style.border = "0";
    iframe.src = url;
    iframe.onload = () => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
    };
    document.body.appendChild(iframe);
    window.setTimeout(() => iframe.remove(), 60_000);
  };

  if (loading) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-16 sm:px-6">
        <PageLoader label="Loading your generated model…" />
      </div>
    );
  }

  if (error || !workbench || !artifacts) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
        <ErrorState
          message={error ?? "The generated model is not available."}
          retry={() => window.location.reload()}
        />
        <p className="mt-4 text-center">
          <Link
            href="/dashboard/history"
            className="text-sm font-semibold text-[var(--kami-accent-text)] hover:underline kami-focus"
          >
            Back to history
          </Link>
        </p>
      </div>
    );
  }

  const glbUrl = artifacts.model3d.glb?.url;
  const explodeFactor = (explodePercent / 100) * 1.6;

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold tracking-tight">{workbench.title}</h1>
          <p className="mt-1 max-w-2xl text-sm text-[var(--kami-muted)]">{workbench.subjectSummary}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone="info">{workbench.difficulty}</Badge>
            <Badge tone="neutral">{workbench.qualityLevel.toLowerCase()}</Badge>
            <Badge tone="neutral">{workbench.partsCount} parts</Badge>
            <Badge tone="neutral">{workbench.totalPolygons.toLocaleString()} polygons</Badge>
          </div>
        </div>
        {status === "guest" && (
          <div className="max-w-sm">
            <Alert tone="info">
              Guest demo — {guestRemaining ?? 0} generation(s) left.{" "}
              <Link href="/register" className="font-bold underline">
                Create an account
              </Link>{" "}
              to keep this project with all artifacts.
            </Alert>
          </div>
        )}
      </div>

      {/* Toolbar */}
      <Card className="mt-5 no-print">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
          <div className="flex min-w-[220px] flex-1 items-center gap-3">
            <Layers size={16} aria-hidden="true" className="shrink-0 text-[var(--kami-muted)]" />
            <input
              type="range"
              className="kami-slider w-full"
              min={0}
              max={100}
              value={explodePercent}
              onChange={(event) => setExplodePercent(Number(event.target.value))}
              aria-label="Assembled to exploded view"
              aria-valuetext={`${explodePercent}% exploded`}
            />
            <span className="w-24 shrink-0 text-xs font-bold text-[var(--kami-muted)]">
              {explodePercent}% exploded
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={showLabels ? "primary" : "secondary"}
              onClick={() => setShowLabels((value) => !value)}
              aria-pressed={showLabels}
            >
              <Tags size={14} aria-hidden="true" />
              Labels
            </Button>
            <Button
              size="sm"
              variant={showConnections ? "primary" : "secondary"}
              onClick={() => setShowConnections((value) => !value)}
              aria-pressed={showConnections}
            >
              <Move3d size={14} aria-hidden="true" />
              Connections
            </Button>
            <Button size="sm" variant="secondary" onClick={resetAllParts}>
              <RotateCcw size={14} aria-hidden="true" />
              Reset all parts
            </Button>
          </div>
        </div>
      </Card>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[1fr_340px]">
        {/* 3D viewport */}
        <div className="kami-card relative h-[55dvh] overflow-hidden lg:h-[62dvh]">
          {glbUrl ? (
            <Canvas
              camera={{ position: [2.6, 2.0, 3.2], fov: 40 }}
              dpr={[1, 2]}
              onPointerMissed={() => setSelectedPart(null)}
            >
              <ModelScene
                glbUrl={glbUrl}
                parts={workbench.parts}
                connections={workbench.connections}
                explodeFactor={explodeFactor}
                selectedPart={selectedPart}
                onSelectPart={setSelectedPart}
                hiddenParts={hiddenParts}
                showLabels={showLabels}
                showConnections={showConnections}
                moveOffsets={moveOffsets}
              />
            </Canvas>
          ) : (
            <div className="flex h-full items-center justify-center text-sm text-[var(--kami-muted)]">
              3D artifact URL unavailable.
            </div>
          )}
          {selected && (
            <div className="pointer-events-none absolute bottom-3 left-3 rounded-lg bg-[var(--kami-surface)]/95 px-3 py-2 text-xs font-bold shadow">
              Selected: {selected.partCode} — {selected.name}
            </div>
          )}
        </div>

        {/* Info panel */}
        <div className="space-y-4">
          {selected ? (
            <Card className="no-print">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-extrabold">
                  Part {selected.partCode} — {selected.name}
                </h2>
                <span
                  aria-hidden="true"
                  className="h-5 w-5 shrink-0 rounded-full border border-[var(--kami-border)]"
                  style={{ background: selected.colorHex }}
                />
              </div>

              <dl className="mt-3 space-y-2.5 text-sm">
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--kami-muted)]">
                    Description
                  </dt>
                  <dd>{selected.description}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--kami-muted)]">
                    Function
                  </dt>
                  <dd>{selected.functionText}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--kami-muted)]">
                    Material
                  </dt>
                  <dd>{selected.materialText}</dd>
                </div>
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--kami-muted)]">
                    Connections
                  </dt>
                  <dd>{selected.connectionsSummary}</dd>
                </div>
                {selected.educationalFacts && (
                  <div>
                    <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--kami-muted)]">
                      Educational information
                    </dt>
                    <dd>{selected.educationalFacts}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-[11px] font-bold uppercase tracking-wide text-[var(--kami-muted)]">
                    Build data
                  </dt>
                  <dd className="text-xs text-[var(--kami-muted)]">
                    {selected.polygonCount.toLocaleString()} polygons · sheet {selected.sheetNumber} ·
                    step {selected.stepOrder}
                  </dd>
                </div>
              </dl>

              <div className="mt-4 space-y-2 border-t border-[var(--kami-border)] pt-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-[var(--kami-muted)]">
                  Move selected part
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ["X −", 0, -0.25],
                      ["X +", 0, 0.25],
                      ["Y −", 1, -0.25],
                      ["Y +", 1, 0.25],
                      ["Z −", 2, -0.25],
                      ["Z +", 2, 0.25],
                    ] as Array<[string, 0 | 1 | 2, number]>
                  ).map(([label, axis, delta]) => (
                    <Button
                      key={label}
                      size="sm"
                      variant="secondary"
                      onClick={() => moveSelected(axis, delta)}
                    >
                      {label}
                    </Button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button size="sm" variant="secondary" onClick={restoreSelected} disabled={!selectedPart}>
                    Restore part
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => toggleHidden(selected.partCode)}>
                    {hiddenParts.has(selected.partCode) ? (
                      <>
                        <Eye size={14} aria-hidden="true" /> Show part
                      </>
                    ) : (
                      <>
                        <EyeOff size={14} aria-hidden="true" /> Hide part
                      </>
                    )}
                  </Button>
                </div>
              </div>
            </Card>
          ) : (
            <Card className="no-print">
              <h2 className="text-sm font-extrabold">About this model</h2>
              <p className="mt-2 text-sm leading-relaxed text-[var(--kami-muted)]">
                {workbench.educationalOverview || workbench.subjectSummary}
              </p>
              <p className="mt-3 text-xs text-[var(--kami-muted)]">
                Click a part in the viewport to see its name, description, function, material,
                connections and educational information. Slide the view between assembled and
                exploded states, then drag individual parts or move them with the panel buttons.
              </p>
            </Card>
          )}

          {/* Parts list */}
          <Card className="no-print">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-extrabold">Parts ({workbench.parts.length})</h2>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setHiddenParts(new Set())}
                disabled={hiddenParts.size === 0}
              >
                Show all parts
              </Button>
            </div>
            <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto pr-1">
              {workbench.parts.map((part) => (
                <li key={part.partCode}>
                  <button
                    onClick={() => setSelectedPart(part.partCode)}
                    aria-pressed={selectedPart === part.partCode}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-semibold transition-colors kami-focus ${
                      selectedPart === part.partCode
                        ? "bg-[color-mix(in_srgb,var(--kami-vermilion)_12%,transparent)] text-[var(--kami-accent-text)]"
                        : "text-[var(--kami-ink)] hover:bg-[var(--kami-surface-2)]"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="h-3.5 w-3.5 shrink-0 rounded-full border border-[var(--kami-border)]"
                      style={{ background: part.colorHex }}
                    />
                    <span className="font-bold">{part.partCode}</span>
                    <span className="truncate">{part.name}</span>
                    {hiddenParts.has(part.partCode) && (
                      <EyeOff size={12} aria-hidden="true" className="ml-auto shrink-0 text-[var(--kami-muted)]" />
                    )}
                    {connectedCodes.has(part.partCode) && (
                      <span className="ml-auto shrink-0 rounded-full bg-[color-mix(in_srgb,var(--kami-indigo)_16%,transparent)] px-1.5 text-[10px] font-bold text-[var(--kami-indigo-text)]">
                        linked
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>

      {/* Exports */}
      <section className="mt-8 no-print" aria-labelledby="exports-heading">
        <h2 id="exports-heading" className="text-lg font-extrabold">
          Exports &amp; documents
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Card>
            <h3 className="text-sm font-bold">3D model</h3>
            <p className="mt-1 text-xs text-[var(--kami-muted)]">
              Download the generated artifact for web, CAD or 3D printing.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {(
                [
                  ["GLB", artifacts.model3d.glb?.url],
                  ["OBJ", artifacts.model3d.obj?.url],
                  ["STL", artifacts.model3d.stl?.url],
                ] as Array<[string, string | undefined]>
              ).map(([label, url]) => (
                <a
                  key={label}
                  href={url ?? "#"}
                  download
                  aria-disabled={!url}
                  onClick={(event) => {
                    if (!url) event.preventDefault();
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition-colors kami-focus ${
                    url
                      ? "bg-[var(--kami-surface-2)] text-[var(--kami-ink)] hover:bg-[var(--kami-surface-3)]"
                      : "cursor-not-allowed bg-[var(--kami-surface-2)] text-[var(--kami-muted)] opacity-50"
                  }`}
                >
                  <FileDown size={13} aria-hidden="true" />
                  {label}
                </a>
              ))}
            </div>
          </Card>

          <Card>
            <h3 className="text-sm font-bold">A4 papercraft sheets</h3>
            <p className="mt-1 text-xs text-[var(--kami-muted)]">
              {artifacts.papercraft.totalSheets} sheet
              {artifacts.papercraft.totalSheets === 1 ? "" : "s"} — solid cutting lines, dashed fold
              lines, dotted glue tabs and part labels.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {artifacts.papercraft.pdf && (
                <a
                  href={artifacts.papercraft.pdf.url}
                  download="kami-papercraft.pdf"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--kami-surface-2)] px-3 py-2 text-xs font-bold hover:bg-[var(--kami-surface-3)] kami-focus"
                >
                  <FileDown size={13} aria-hidden="true" />
                  Download PDF
                </a>
              )}
              <Button size="sm" variant="secondary" onClick={() => setSheetsOpen(true)}>
                Preview sheets
              </Button>
              {artifacts.papercraft.pdf && (
                <Button size="sm" variant="secondary" onClick={() => printPdf(artifacts.papercraft.pdf?.url)}>
                  <Printer size={13} aria-hidden="true" />
                  Print
                </Button>
              )}
            </div>
          </Card>

          <Card>
            <h3 className="text-sm font-bold">Assembly guide</h3>
            <p className="mt-1 text-xs text-[var(--kami-muted)]">
              Step-by-step instructions referencing the printed part codes.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {artifacts.assemblyGuide ? (
                <>
                  <a
                    href={artifacts.assemblyGuide.url}
                    download="kami-assembly-guide.pdf"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--kami-surface-2)] px-3 py-2 text-xs font-bold hover:bg-[var(--kami-surface-3)] kami-focus"
                  >
                    <FileDown size={13} aria-hidden="true" />
                    Download guide
                  </a>
                  <Button size="sm" variant="secondary" onClick={() => setGuideOpen(true)}>
                    Read online
                  </Button>
                </>
              ) : (
                <p className="text-xs text-[var(--kami-muted)]">Guide not available for this job.</p>
              )}
            </div>
          </Card>

          <Card>
            <h3 className="text-sm font-bold">Storage</h3>
            <p className="mt-1 text-xs text-[var(--kami-muted)]">
              Artifact links are private and short-lived. Reopen the project any time for fresh
              signed links.
            </p>
            {workbench.projectId && (
              <p className="mt-3 text-xs font-semibold text-[var(--kami-success)]">
                Saved to your projects ✓
              </p>
            )}
          </Card>
        </div>
      </section>

      {/* Sheet previews modal */}
      <Modal
        open={sheetsOpen}
        onClose={() => setSheetsOpen(false)}
        title={`Papercraft sheets (${artifacts.papercraft.totalSheets})`}
        wide
      >
        {artifacts.papercraft.sheetPreviews.length === 0 ? (
          <p className="text-sm text-[var(--kami-muted)]">
            No sheet previews available. Download the PDF for the full print-ready sheets.
          </p>
        ) : (
          <div className="space-y-4">
            {artifacts.papercraft.sheetPreviews.map((sheet) => (
              <figure key={sheet.sheetNumber}>
                <figcaption className="mb-1 text-xs font-bold text-[var(--kami-muted)]">
                  Sheet {sheet.sheetNumber}
                </figcaption>
                {sheet.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={sheet.url}
                    alt={`Papercraft sheet ${sheet.sheetNumber} preview`}
                    className="w-full rounded-lg border border-[var(--kami-border)] bg-white"
                    loading="lazy"
                  />
                ) : (
                  <div className="rounded-lg border border-dashed border-[var(--kami-border)] p-6 text-center text-xs text-[var(--kami-muted)]">
                    Preview unavailable
                  </div>
                )}
              </figure>
            ))}
          </div>
        )}
      </Modal>

      {/* Guide modal */}
      <Modal open={guideOpen} onClose={() => setGuideOpen(false)} title="Assembly guide" wide>
        <p className="text-sm text-[var(--kami-muted)]">
          The full step-by-step guide ships as a printable PDF — download it above. Quick reference:
        </p>
        <ol className="mt-3 space-y-2 text-sm">
          <li>
            <strong>1.</strong> Print all {artifacts.papercraft.totalSheets} A4 sheet
            {artifacts.papercraft.totalSheets === 1 ? "" : "s"} at 100% scale (no “fit to page”).
          </li>
          <li>
            <strong>2.</strong> Cut along solid lines, score and fold dashed lines, glue dotted tabs.
          </li>
          <li>
            <strong>3.</strong> Assemble parts in step order — the guide references part codes (
            {workbench.parts.map((part) => part.partCode).join(", ")}).
          </li>
          <li>
            <strong>4.</strong> Glue each module&apos;s tabs before joining it to its connected parts.
          </li>
        </ol>
      </Modal>
    </div>
  );
}
