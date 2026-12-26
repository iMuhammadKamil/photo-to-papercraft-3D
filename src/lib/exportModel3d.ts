import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import type { PapercraftModel, PapercraftPart } from "@/types/papercraft";

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "kami-model";
}

function triggerDownload(blob: Blob, filename: string): string {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return filename;
}

function buildPartMesh(part: PapercraftPart): THREE.Mesh {
  const { width: w, height: h, depth: d } = part.dimensions;
  const geom = new THREE.BoxGeometry(
    Math.max(0.05, w),
    Math.max(0.05, h),
    Math.max(0.05, d)
  );
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(part.color || "#252525"),
    roughness: 0.85,
    metalness: 0.05,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = `Part_${part.letterLabel}_${slugify(part.name)}`;
  mesh.position.set(
    part.assembledPosition[0],
    part.assembledPosition[1] + h / 2,
    part.assembledPosition[2]
  );
  mesh.rotation.set(
    part.assembledRotation[0],
    part.assembledRotation[1],
    part.assembledRotation[2]
  );
  mesh.updateMatrixWorld(true);
  return mesh;
}

function buildModelGroup(model: PapercraftModel, hiddenPartIds: Set<string>): THREE.Group {
  const group = new THREE.Group();
  group.name = slugify(model.name);
  for (const part of model.parts) {
    if (hiddenPartIds.has(part.id)) continue;
    group.add(buildPartMesh(part));
  }
  group.updateMatrixWorld(true);
  return group;
}

export function exportStudioObj(
  model: PapercraftModel,
  hiddenPartIds: Set<string> = new Set()
): string {
  const group = buildModelGroup(model, hiddenPartIds);
  const lines: string[] = [`# Kami 3D Papercraft Studio — ${model.name}`];
  let vertexOffset = 1;
  const v = new THREE.Vector3();

  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    const pos = mesh.geometry.getAttribute("position");
    const idx = mesh.geometry.getIndex();
    lines.push(`o ${mesh.name}`);
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      lines.push(`v ${v.x.toFixed(5)} ${v.y.toFixed(5)} ${v.z.toFixed(5)}`);
    }
    if (idx) {
      for (let i = 0; i < idx.count; i += 3) {
        const a = idx.getX(i) + vertexOffset;
        const b = idx.getX(i + 1) + vertexOffset;
        const c = idx.getX(i + 2) + vertexOffset;
        lines.push(`f ${a} ${b} ${c}`);
      }
    }
    vertexOffset += pos.count;
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }

  return triggerDownload(
    new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" }),
    `${slugify(model.name)}.obj`
  );
}

export function exportStudioStl(
  model: PapercraftModel,
  hiddenPartIds: Set<string> = new Set()
): string {
  const group = buildModelGroup(model, hiddenPartIds);
  const lines: string[] = [`solid ${slugify(model.name)}`];
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  const n = new THREE.Vector3();

  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    const pos = mesh.geometry.getAttribute("position");
    const idx = mesh.geometry.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i += 3) {
        a.fromBufferAttribute(pos, idx.getX(i)).applyMatrix4(mesh.matrixWorld);
        b.fromBufferAttribute(pos, idx.getX(i + 1)).applyMatrix4(mesh.matrixWorld);
        c.fromBufferAttribute(pos, idx.getX(i + 2)).applyMatrix4(mesh.matrixWorld);
        ab.subVectors(b, a);
        ac.subVectors(c, a);
        n.crossVectors(ab, ac).normalize();
        lines.push(`  facet normal ${n.x.toFixed(5)} ${n.y.toFixed(5)} ${n.z.toFixed(5)}`);
        lines.push("    outer loop");
        lines.push(`      vertex ${a.x.toFixed(5)} ${a.y.toFixed(5)} ${a.z.toFixed(5)}`);
        lines.push(`      vertex ${b.x.toFixed(5)} ${b.y.toFixed(5)} ${b.z.toFixed(5)}`);
        lines.push(`      vertex ${c.x.toFixed(5)} ${c.y.toFixed(5)} ${c.z.toFixed(5)}`);
        lines.push("    endloop");
        lines.push("  endfacet");
      }
    }
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }
  lines.push(`endsolid ${slugify(model.name)}`);

  return triggerDownload(
    new Blob([lines.join("\n")], { type: "model/stl" }),
    `${slugify(model.name)}.stl`
  );
}

export async function exportStudioGlb(
  model: PapercraftModel,
  hiddenPartIds: Set<string> = new Set()
): Promise<string> {
  const group = buildModelGroup(model, hiddenPartIds);
  const exporter = new GLTFExporter();
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      group,
      (result) => {
        if (result instanceof ArrayBuffer) resolve(result);
        else reject(new Error("Expected binary GLB output."));
      },
      reject,
      { binary: true }
    );
  });
  for (const child of group.children) {
    const mesh = child as THREE.Mesh;
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }
  return triggerDownload(
    new Blob([buffer], { type: "model/gltf-binary" }),
    `${slugify(model.name)}.glb`
  );
}
