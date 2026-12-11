"use client";

import React, { useMemo, useState } from "react";
import { Download, Printer, Scissors, X } from "lucide-react";
import { buildIsometricDiagram } from "@/lib/isometricManualRenderer";
import { buildPolyhedralUnfoldedNet } from "@/lib/netGeometry";
import { PapercraftModel, PapercraftPart } from "@/types/papercraft";

interface PrintableSheetsModalProps {
  model: PapercraftModel;
  isOpen: boolean;
  onClose: () => void;
  onDownloadPdf: () => void;
  isExportingPdf: boolean;
}

function isDarkHex(hex: string): boolean {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return false;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return 0.299 * r + 0.587 * g + 0.114 * b < 115;
}

function IsometricSvgDiagram({
  model,
  width,
  height,
  activePartIndex,
}: {
  model: PapercraftModel;
  width: number;
  height: number;
  activePartIndex?: number;
}) {
  const diag = useMemo(
    () => buildIsometricDiagram(model, width, height, activePartIndex),
    [model, width, height, activePartIndex]
  );

  return (
    <svg
      viewBox={`0 0 ${diag.width} ${diag.height}`}
      className="h-full w-full"
      role="img"
      aria-label="3D isometric papercraft diagram"
    >
      {activePartIndex === undefined && (
        <ellipse
          cx={diag.width / 2}
          cy={diag.height * 0.78}
          rx={diag.width * 0.28}
          ry={diag.height * 0.09}
          fill="#EDE9DF"
        />
      )}

      {diag.faces.map((face, idx) => (
        <polygon
          key={idx}
          points={face.points.map((p) => p.join(",")).join(" ")}
          fill={face.fill}
          stroke={face.stroke}
          strokeWidth={face.strokeWidth * 2.5}
          strokeLinejoin="round"
        />
      ))}

      {diag.arrow && (
        <g stroke="#E25D3B" strokeWidth="1.5" fill="#E25D3B">
          <line
            x1={diag.arrow.from[0]}
            y1={diag.arrow.from[1]}
            x2={diag.arrow.to[0]}
            y2={diag.arrow.to[1]}
          />
          <circle cx={diag.arrow.to[0]} cy={diag.arrow.to[1]} r="1.8" />
        </g>
      )}

      {diag.badges.map((b) => (
        <g key={b.letter}>
          <line
            x1={b.target[0]}
            y1={b.target[1]}
            x2={b.badgePos[0]}
            y2={b.badgePos[1]}
            stroke="#3A3835"
            strokeWidth="0.9"
          />
          <circle
            cx={b.badgePos[0]}
            cy={b.badgePos[1]}
            r="6.5"
            fill="#FFFFFF"
            stroke="#222222"
            strokeWidth="1"
          />
          <text
            x={b.badgePos[0]}
            y={b.badgePos[1] + 2.4}
            textAnchor="middle"
            fontSize="7"
            fontWeight="700"
            fill="#171717"
          >
            {b.letter}
          </text>
        </g>
      ))}
    </svg>
  );
}

function CoverOverviewPage({
  model,
  totalPages,
}: {
  model: PapercraftModel;
  totalPages: number;
}) {
  return (
    <div className="print-only-sheet mx-auto w-full max-w-3xl rounded-xl border border-neutral-200/90 bg-[#FDFCF9] p-8 shadow-xl">
      {/* Top Brand Bar */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded bg-[#E25D3B] text-white">
            <Scissors className="h-3 w-3" />
          </span>
          <span className="text-sm font-bold tracking-tight text-neutral-900">
            kami
          </span>
        </div>
        <span className="text-xs text-neutral-500">
          {model.totalSheets}{" "}
          {model.totalSheets === 1 ? "sheet" : "sheets"} to print, cut and fold
        </span>
      </div>

      {/* Editorial Heading & Summary */}
      <div className="mt-6">
        <h3 className="text-2xl font-bold tracking-tight text-neutral-900">
          {model.name}
        </h3>
        <p className="mt-1.5 max-w-xl text-sm leading-relaxed text-neutral-600">
          {model.summary}
        </p>
      </div>

      {/* Center Hero: 3D Isometric Model Preview with Badges */}
      <div className="my-6 h-64 w-full">
        <IsometricSvgDiagram model={model} width={380} height={220} />
      </div>

      {/* Bottom 3-Column Overview */}
      <div className="grid grid-cols-1 gap-6 border-t border-neutral-200/80 pt-6 text-xs sm:grid-cols-3">
        {/* Col 1: You will need */}
        <div>
          <h4 className="font-semibold text-neutral-900">You will need</h4>
          <ul className="mt-2.5 space-y-1.5 text-neutral-600">
            <li>
              • The {model.totalSheets} pattern{" "}
              {model.totalSheets === 1 ? "sheet" : "sheets"} at the end
            </li>
            <li>• {model.paperWeight} works best</li>
            <li>• Scissors or a sharp craft knife</li>
            <li>• A ruler and empty pen to score folds</li>
            <li>• White PVA glue or a glue stick</li>
            <li>
              • About {model.estimatedTime} ({model.difficulty})
            </li>
          </ul>
        </div>

        {/* Col 2: Reading the sheets */}
        <div>
          <h4 className="font-semibold text-neutral-900">Reading the sheets</h4>
          <div className="mt-2.5 space-y-2.5 text-neutral-600">
            <div className="flex items-start gap-2.5">
              <span className="mt-1.5 inline-block h-0.5 w-6 shrink-0 bg-neutral-900" />
              <span>Cut along solid black lines</span>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="mt-1.5 inline-block h-0.5 w-6 shrink-0 border-t-2 border-dashed border-neutral-800" />
              <span>Mountain fold — crease on top, fold away</span>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="mt-1.5 inline-block h-0.5 w-6 shrink-0 border-t-2 border-dotted border-[#2B5B84]" />
              <span>Valley fold — crease inside, fold towards</span>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-block h-3 w-6 shrink-0 rounded-xs border border-neutral-700 bg-[#E6E4DE]" />
              <span>Put glue on grey tabs, tuck inside</span>
            </div>
          </div>
        </div>

        {/* Col 3: Parts */}
        <div>
          <h4 className="font-semibold text-neutral-900">Parts</h4>
          <div className="mt-2.5 space-y-1.5">
            {model.parts.map((part) => (
              <div key={part.id} className="flex items-center gap-2">
                <span
                  className="flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded border border-black/15 font-mono text-[10px] font-bold"
                  style={{
                    backgroundColor: part.color,
                    color: isDarkHex(part.color) ? "#FFFFFF" : "#171717",
                  }}
                >
                  {part.letterLabel}
                </span>
                <span className="truncate text-neutral-700">{part.name}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="mt-6 flex items-center justify-between border-t border-neutral-200/70 pt-3 text-[11px] text-neutral-400">
        <span>Brought to life by Kami 3D Papercraft Studio</span>
        <span>Page 1 of {totalPages}</span>
      </div>
    </div>
  );
}

function HowToBuildSection({
  model,
  totalPages,
}: {
  model: PapercraftModel;
  totalPages: number;
}) {
  const cards = [
    {
      num: "01",
      title: "Print and cut",
      body: "Print the pattern sheets at 100% scale on A4 card. Cut cleanly along the solid outer lines, keeping all grey glue tabs attached.",
      kind: "print-cut" as const,
    },
    {
      num: "02",
      title: "Score and fold",
      body: "Run an empty pen or bone folder along a ruler on every dashed crease line, then pre-fold all creases before adding glue.",
      kind: "score-fold" as const,
    },
    ...model.parts.map((part, idx) => ({
      num: String(idx + 3).padStart(2, "0"),
      title: part.name,
      body: part.foldSteps.join(" "),
      kind: "part" as const,
      part,
      partIndex: idx,
    })),
  ];

  const pages: (typeof cards)[] = [];
  for (let i = 0; i < cards.length; i += 6) {
    pages.push(cards.slice(i, i + 6));
  }

  return (
    <>
      {pages.map((slice, pIdx) => (
        <div
          key={`howto-${pIdx}`}
          className="print-only-sheet mx-auto w-full max-w-3xl rounded-xl border border-neutral-200/90 bg-[#FDFCF9] p-8 shadow-xl"
        >
          <div className="flex items-center justify-between border-b border-neutral-200/80 pb-3">
            <h3 className="text-base font-bold text-neutral-900">
              How to build it
            </h3>
            <span className="text-xs text-neutral-500">{model.name}</span>
          </div>

          <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2">
            {slice.map((card) => (
              <div key={card.num} className="flex flex-col">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-neutral-400">
                    {card.num}
                  </span>
                  {card.kind === "part" && card.part && (
                    <span
                      className="flex h-4.5 w-4.5 items-center justify-center rounded border border-black/15 font-mono text-[10px] font-bold"
                      style={{
                        backgroundColor: card.part.color,
                        color: isDarkHex(card.part.color)
                          ? "#FFFFFF"
                          : "#171717",
                      }}
                    >
                      {card.part.letterLabel}
                    </span>
                  )}
                  <span className="text-xs font-bold text-neutral-900">
                    {card.title}
                  </span>
                </div>

                <p className="mt-1.5 text-[11px] leading-relaxed text-neutral-600 line-clamp-3">
                  {card.body}
                </p>

                <div className="mt-2.5 flex h-36 items-center justify-center rounded-xl border border-neutral-200/70 bg-[#F7F4ED] p-2">
                  {card.kind === "print-cut" ? (
                    <svg viewBox="0 0 120 80" className="h-24 w-32">
                      <rect
                        x="35"
                        y="10"
                        width="50"
                        height="60"
                        fill="#FFFFFF"
                        stroke="#333"
                        strokeWidth="1.2"
                      />
                      <rect
                        x="48"
                        y="28"
                        width="24"
                        height="18"
                        fill="#E8A474"
                        stroke="#222"
                        strokeWidth="1.2"
                      />
                      <rect
                        x="48"
                        y="18"
                        width="24"
                        height="10"
                        fill="#E8A474"
                        stroke="#222"
                        strokeWidth="1.2"
                      />
                      <circle
                        cx="79"
                        cy="26"
                        r="3"
                        fill="none"
                        stroke="#222"
                        strokeWidth="1.2"
                      />
                      <circle
                        cx="79"
                        cy="33"
                        r="3"
                        fill="none"
                        stroke="#222"
                        strokeWidth="1.2"
                      />
                      <line
                        x1="82"
                        y1="28"
                        x2="92"
                        y2="34"
                        stroke="#222"
                        strokeWidth="1.2"
                      />
                      <line
                        x1="82"
                        y1="31"
                        x2="92"
                        y2="25"
                        stroke="#222"
                        strokeWidth="1.2"
                      />
                    </svg>
                  ) : card.kind === "score-fold" ? (
                    <svg viewBox="0 0 120 80" className="h-24 w-32">
                      <polygon
                        points="25,48 62,62 95,48 58,34"
                        fill="#FFFFFF"
                        stroke="#222"
                        strokeWidth="1.2"
                      />
                      <polygon
                        points="58,34 95,48 86,18 49,4"
                        fill="#EFE9DC"
                        stroke="#222"
                        strokeWidth="1.2"
                      />
                      <line
                        x1="58"
                        y1="34"
                        x2="95"
                        y2="48"
                        stroke="#BE3E22"
                        strokeWidth="1.4"
                        strokeDasharray="4 2.5"
                      />
                    </svg>
                  ) : (
                    <IsometricSvgDiagram
                      model={model}
                      width={200}
                      height={120}
                      activePartIndex={card.partIndex}
                    />
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-neutral-200/70 pt-3 text-[11px] text-neutral-400">
            <span>Brought to life by Kami 3D Papercraft Studio</span>
            <span>Page {2 + pIdx} of {totalPages}</span>
          </div>
        </div>
      ))}
    </>
  );
}

function ColouredPartNetSVG({
  part,
  tabOffset,
}: {
  part: PapercraftPart;
  tabOffset: number;
}) {
  const net = buildPolyhedralUnfoldedNet(part);

  return (
    <div className="flex flex-col rounded-xl border border-neutral-200/80 bg-white p-3">
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-black/15 font-mono text-[10px] font-bold"
            style={{
              backgroundColor: part.color,
              color: isDarkHex(part.color) ? "#FFFFFF" : "#171717",
            }}
          >
            {part.letterLabel}
          </span>
          <span className="truncate text-xs font-semibold text-neutral-900">
            {part.name}
          </span>
        </div>
        <span className="shrink-0 font-mono text-[10px] text-neutral-400">
          {net.glueTabs.length} tabs
        </span>
      </div>

      <svg
        viewBox={`0 0 ${net.width} ${net.height}`}
        className="h-52 w-full"
        role="img"
        aria-label={`Coloured cut and fold net for Part ${part.letterLabel}: ${part.name}`}
      >
        {net.glueTabs.map((tab, idx) => {
          const pts = tab.points.map((p) => p.join(",")).join(" ");
          const cx = tab.points.reduce((s, p) => s + p[0], 0) / 4;
          const cy = tab.points.reduce((s, p) => s + p[1], 0) / 4;
          return (
            <g key={tab.id}>
              <polygon points={pts} fill="#E8E6DF" />
              <text
                x={cx}
                y={cy + 2}
                textAnchor="middle"
                fontSize="6"
                fontFamily="monospace"
                fontWeight="700"
                fill="#404040"
              >
                T{tabOffset + idx + 1}
              </text>
            </g>
          );
        })}

        {net.panels.map((panel) => {
          const pts = panel.points.map((p) => p.join(",")).join(" ");
          const cx =
            panel.points.reduce((s, p) => s + p[0], 0) / panel.points.length;
          const cy =
            panel.points.reduce((s, p) => s + p[1], 0) / panel.points.length;
          return (
            <g key={panel.id}>
              <polygon points={pts} fill={panel.fill} />
              {panel.isPrimary && (
                <>
                  <circle
                    cx={cx}
                    cy={cy}
                    r="6.5"
                    fill="#FFFFFF"
                    stroke="#262626"
                    strokeWidth="0.9"
                  />
                  <text
                    x={cx}
                    y={cy + 2.3}
                    textAnchor="middle"
                    fontSize="7"
                    fontWeight="700"
                    fill="#171717"
                  >
                    {part.letterLabel}
                  </text>
                </>
              )}
            </g>
          );
        })}

        {net.mountainFolds.map(([a, b], idx) => (
          <line
            key={`m-${idx}`}
            x1={a[0]}
            y1={a[1]}
            x2={b[0]}
            y2={b[1]}
            stroke="#525252"
            strokeWidth="1.05"
            strokeDasharray="3 2"
          />
        ))}

        {net.valleyFolds.map(([a, b], idx) => (
          <line
            key={`v-${idx}`}
            x1={a[0]}
            y1={a[1]}
            x2={b[0]}
            y2={b[1]}
            stroke="#2B5B84"
            strokeWidth="1.05"
            strokeLinecap="round"
            strokeDasharray="0.8 2"
          />
        ))}

        {net.cutSegments.map(([a, b], idx) => (
          <line
            key={`c-${idx}`}
            x1={a[0]}
            y1={a[1]}
            x2={b[0]}
            y2={b[1]}
            stroke="#141414"
            strokeWidth="1.3"
          />
        ))}
      </svg>
    </div>
  );
}

export function PrintableSheetsModal({
  model,
  isOpen,
  onClose,
  onDownloadPdf,
  isExportingPdf,
}: PrintableSheetsModalProps) {
  const [activeTab, setActiveTab] = useState<
    "all" | "cover" | "steps" | number
  >("all");

  if (!isOpen) return null;

  const howToBuildPageCount = Math.ceil((2 + model.parts.length) / 6);
  const totalPages = 1 + howToBuildPageCount + model.totalSheets;
  const sheetNumbers = Array.from(
    { length: model.totalSheets },
    (_, i) => i + 1
  );

  const partTabOffsets = new Map<string, number>();
  let runningTab = 0;
  model.parts.forEach((p) => {
    partTabOffsets.set(p.id, runningTab);
    runningTab += buildPolyhedralUnfoldedNet(p).glueTabs.length;
  });

  const showCover = activeTab === "all" || activeTab === "cover";
  const showSteps = activeTab === "all" || activeTab === "steps";
  const visibleSheets =
    activeTab === "all"
      ? sheetNumbers
      : typeof activeTab === "number"
      ? [activeTab]
      : [];

  return (
    <div
      className="print-modal-root fixed inset-0 z-50 flex flex-col bg-neutral-900/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Kami Papercraft Manual Preview"
    >
      {/* Top Toolbar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-neutral-200 bg-white px-6 py-3.5">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-neutral-900">
            {model.name}
          </h2>
          <p className="text-xs text-neutral-500">
            {totalPages} pages on A4: a cover, the steps and {model.totalSheets}{" "}
            {model.totalSheets === 1 ? "sheet" : "sheets"} to cut
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-neutral-200/70 bg-neutral-100 p-1">
          {(
            [
              ["all", `All (${totalPages})`],
              ["cover", "Cover"],
              ["steps", "How to build"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`rounded-lg px-3 py-1 text-xs font-medium transition-all duration-150 cursor-pointer ${
                activeTab === key
                  ? "bg-neutral-900 text-white shadow-xs"
                  : "text-neutral-600 hover:text-neutral-900"
              }`}
            >
              {label}
            </button>
          ))}
          {sheetNumbers.map((num) => (
            <button
              key={num}
              type="button"
              onClick={() => setActiveTab(num)}
              className={`rounded-lg px-3 py-1 text-xs font-medium transition-all duration-150 cursor-pointer ${
                activeTab === num
                  ? "bg-neutral-900 text-white shadow-xs"
                  : "text-neutral-600 hover:text-neutral-900"
              }`}
            >
              Sheet {num}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onDownloadPdf}
            disabled={isExportingPdf}
            className="flex items-center gap-2 rounded-xl border border-[#c94b2b] bg-[#E25D3B] px-4 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.2)] transition-all duration-150 ease-out hover:bg-[#d45130] active:scale-[0.98] disabled:opacity-60 focus-visible:ring-2 focus-visible:ring-neutral-400 outline-none cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            {isExportingPdf ? "Exporting PDF..." : "Download Combined PDF"}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            title="Print directly"
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-neutral-200/80 bg-neutral-100 text-neutral-600 transition-all duration-150 hover:bg-neutral-200 hover:text-neutral-900 cursor-pointer"
          >
            <Printer className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 w-8 items-center justify-center rounded-xl border border-neutral-200/80 bg-neutral-100 text-neutral-600 transition-all duration-150 hover:bg-neutral-200 hover:text-neutral-900 cursor-pointer"
            aria-label="Close preview"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Scrollable A4 Pages */}
      <div className="print-scroll-area flex-1 overflow-y-auto p-6 md:p-8 space-y-8">
        {showCover && (
          <CoverOverviewPage model={model} totalPages={totalPages} />
        )}

        {showSteps && (
          <HowToBuildSection model={model} totalPages={totalPages} />
        )}

        {visibleSheets.map((sheetNum) => {
          const sheetParts = model.parts.filter(
            (p) => p.sheetNumber === sheetNum
          );
          const pageNum = 1 + howToBuildPageCount + sheetNum;

          return (
            <div
              key={sheetNum}
              className="print-only-sheet mx-auto w-full max-w-3xl rounded-xl border border-neutral-200/90 bg-white p-8 shadow-xl"
            >
              <div className="mb-4 flex items-center justify-between border-b border-neutral-200 pb-3">
                <h3 className="text-sm font-bold text-neutral-900">
                  {model.name} — Sheet {sheetNum} of {model.totalSheets}
                </h3>
                <span className="text-[11px] text-neutral-500">
                  100% Scale · Cut solid · Fold dashed · Glue grey tabs
                </span>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {sheetParts.map((part) => (
                  <ColouredPartNetSVG
                    key={part.id}
                    part={part}
                    tabOffset={partTabOffsets.get(part.id) ?? 0}
                  />
                ))}
              </div>

              <div className="mt-6 flex items-center justify-between border-t border-neutral-200/70 pt-3 text-[11px] text-neutral-400">
                <span>Brought to life by Kami 3D Papercraft Studio</span>
                <span>Page {pageNum} of {totalPages}</span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
