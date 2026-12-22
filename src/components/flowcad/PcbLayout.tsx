import { useEffect, useMemo, useState } from "react";
import { CadCanvas, useDragItem } from "./CadCanvas";
import {
  EDGE_MARGIN,
  boardPx,
  movePcb,
  selectPart,
  triggerReroute,
  useDesign,
} from "@/lib/design-store";
import { cn } from "@/lib/utils";
import { Layers, Cpu, RefreshCw, SlidersHorizontal, X } from "lucide-react";
import { Button } from "@/components/ui/button";

const BX = 44; // board left offset in SVG units
const BY = 44; // board top offset in SVG units
const PX = 9; // PX_PER_MM

// Theme-aware KiCad 8 PCB editor layer palettes
type PcbPalette = {
  bg: string;
  boardFill: string;
  toolbarBg: string;
  edgeCuts: string;
  fCu: string;
  fCuPad: string;
  bCu: string;
  viaRing: string;
  viaHole: string;
  silk: string;
  courtyard: string;
  holeRing: string;
  gndViaCopper: string;
  gndViaHole: string;
  keepoutFill: string;
  bodyFillCopper: string;
  bodyFillObjects: string;
  isDark: boolean;
};

const PALETTE_DARK: PcbPalette = {
  bg: "#090c10",
  boardFill: "#0d131a",
  toolbarBg: "#141a22",
  edgeCuts: "#e2e8f0",
  fCu: "#e13b3b",
  fCuPad: "#c83232",
  bCu: "#3584e4",
  viaRing: "#c8d0dc",
  viaHole: "#090c10",
  silk: "#f6d32d",
  courtyard: "#c061cb",
  holeRing: "#22d3ee",
  gndViaCopper: "#b84539",
  gndViaHole: "#090c10",
  keepoutFill: "rgba(246, 211, 45, 0.06)",
  bodyFillCopper: "rgba(9,12,16,0.35)",
  bodyFillObjects: "rgba(255,255,255,0.08)",
  isDark: true,
};

const PALETTE_LIGHT: PcbPalette = {
  bg: "#c7d4e2", // crisp drafting slate table (zero blinding white)
  boardFill: "#cde5d7", // authentic subtle PCB emerald-tinted substrate
  toolbarBg: "var(--color-panel)",
  edgeCuts: "#0f172a",
  fCu: "#c81e1e", // rich crimson top copper
  fCuPad: "#a31818",
  bCu: "#1d4ed8", // deep royal cobalt bottom copper
  viaRing: "#334155",
  viaHole: "#cde5d7",
  silk: "#9a3412", // deep amber-copper silkscreen legible on daylight board
  courtyard: "#86198f", // vivid magenta courtyard
  holeRing: "#0e7490", // crisp dark cyan mounting rings
  gndViaCopper: "#b45309",
  gndViaHole: "#cde5d7",
  keepoutFill: "rgba(180, 83, 9, 0.12)",
  bodyFillCopper: "rgba(255,255,255,0.48)",
  bodyFillObjects: "rgba(15,23,42,0.12)",
  isDark: false,
};

function useIsDarkMode(): boolean {
  const [dark, setDark] = useState(() =>
    typeof document !== "undefined" ? document.documentElement.classList.contains("dark") : false,
  );
  useEffect(() => {
    const sync = () => setDark(document.documentElement.classList.contains("dark"));
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => obs.disconnect();
  }, []);
  return dark;
}

function traceWidthPx(widthMm: number): number {
  return Math.max(1.4, widthMm * PX * 0.72);
}

// ── Skeleton row ──────────────────────────────────────────────────────────────
function SkeletonRect({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  return (
    <rect
      x={x}
      y={y}
      width={w}
      height={h}
      rx={2}
      className="animate-pulse fill-white/10 stroke-white/25"
      strokeWidth="1"
    />
  );
}

// ── Corner Mounting Hole (H1–H4, cyan ring + silk label) ────────────────────
function MountingHoleSvg({
  cx,
  cy,
  r,
  label,
  showSilk,
  pal,
}: {
  cx: number;
  cy: number;
  r: number;
  label: string;
  showSilk: boolean;
  pal: PcbPalette;
}) {
  const outer = r * 1.48;
  return (
    <g>
      {showSilk && (
        <circle
          cx={cx}
          cy={cy}
          r={outer * 1.25}
          fill="none"
          stroke={pal.edgeCuts}
          strokeWidth="0.9"
          opacity={0.7}
        />
      )}
      <circle cx={cx} cy={cy} r={outer} fill="none" stroke={pal.holeRing} strokeWidth="2.2" />
      <circle cx={cx} cy={cy} r={r} fill={pal.bg} stroke={pal.holeRing} strokeWidth="1" />
      {showSilk && (
        <text
          x={cx}
          y={cy + outer * 1.25 + 9}
          textAnchor="middle"
          fill={pal.silk}
          className="font-mono text-[8px] font-semibold pointer-events-none"
        >
          {label}
        </text>
      )}
    </g>
  );
}

// ── Keepout hatch ─────────────────────────────────────────────────────────────
function KeepoutSvg({ points, label, pal }: { points: string; label: string; pal: PcbPalette }) {
  const first = points.split(" ")[0]?.split(",") ?? ["0", "0"];
  return (
    <g>
      <polygon
        points={points}
        fill={pal.keepoutFill}
        stroke={pal.silk}
        strokeWidth="1"
        strokeDasharray="4 3"
      />
      <text
        x={parseFloat(first[0] ?? "0") + 4}
        y={parseFloat(first[1] ?? "0") + 10}
        fill={pal.silk}
        className="font-mono text-[7px] opacity-80 pointer-events-none"
      >
        {label}
      </text>
    </g>
  );
}

// ── Nets sidebar (theme-aware) ────────────────────────────────────────────────
function NetsSidebar({
  netIndex,
  hiddenNets,
  onToggle,
  pal,
}: {
  netIndex: Record<string, string[]>;
  hiddenNets: Set<string>;
  onToggle: (net: string) => void;
  pal: PcbPalette;
}) {
  const nets = Object.entries(netIndex).sort(([a], [b]) => a.localeCompare(b));
  return (
    <div
      className={cn(
        "flex h-full flex-col overflow-hidden border-r border-border text-[10px]",
        pal.isDark ? "text-slate-200" : "bg-panel text-foreground",
      )}
      style={pal.isDark ? { backgroundColor: "#11161d" } : undefined}
    >
      <div
        className={cn(
          "flex h-8 items-center border-b px-2",
          pal.isDark ? "border-white/10" : "border-border",
        )}
      >
        <span
          className={cn(
            "font-mono text-[10px] font-semibold tracking-wider uppercase",
            pal.isDark ? "text-slate-400" : "text-muted-foreground",
          )}
        >
          Nets ({nets.length})
        </span>
      </div>
      <div className="flex-1 overflow-y-auto">
        {nets.map(([netName, refs]) => {
          const hidden = hiddenNets.has(netName);
          const up = netName.toUpperCase();
          const dotColor = up.includes("GND")
            ? pal.bCu
            : up.includes("VCC") || up.includes("3V3") || up.includes("5V")
              ? pal.fCu
              : up.includes("RF")
                ? pal.holeRing
                : pal.silk;
          return (
            <button
              key={netName}
              type="button"
              aria-pressed={!hidden}
              onClick={() => onToggle(netName)}
              className={cn(
                "flex w-full items-center gap-1.5 px-2 py-1 text-left transition-colors",
                pal.isDark ? "hover:bg-white/10" : "hover:bg-muted/60",
                hidden && "opacity-35",
              )}
            >
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ backgroundColor: dotColor }}
              />
              <span className="min-w-0 flex-1 truncate font-mono text-[10px]">{netName}</span>
              <span
                className={cn(
                  "shrink-0 font-mono text-[9px]",
                  pal.isDark ? "text-slate-400" : "text-muted-foreground",
                )}
              >
                {refs.length}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Compact Layer chip toggle ─────────────────────────────────────────────────
function LayerChip({
  label,
  color,
  active,
  onClick,
  isDark,
}: {
  label: string;
  color: string;
  active: boolean;
  onClick: () => void;
  isDark: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium transition-opacity",
        isDark
          ? active
            ? "border-white/25 bg-white/10 text-slate-100"
            : "border-white/10 bg-transparent text-slate-500 opacity-50"
          : active
            ? "border-border bg-background/85 text-foreground"
            : "border-border/50 bg-transparent text-muted-foreground opacity-50",
      )}
    >
      <span className="size-1.5 rounded-full" style={{ backgroundColor: color }} />
      {label}
    </button>
  );
}

// ── Main component ────────────────────────────────────────────────────────────
export function PcbLayout({ projectId }: { projectId?: string }) {
  const d = useDesign();
  const drag = useDragItem();
  const b = boardPx(d);
  const isDark = useIsDarkMode();
  const KICAD = isDark ? PALETTE_DARK : PALETTE_LIGHT;

  const [viewMode, setViewMode] = useState<"copper" | "objects">("copper");
  const [showLayersDrawer, setShowLayersDrawer] = useState(false);
  const [hiddenNets, setHiddenNets] = useState<Set<string>>(new Set());
  const [showFCu, setShowFCu] = useState(true);
  const [showBCu, setShowBCu] = useState(true);
  const [showSilk, setShowSilk] = useState(true);
  const [showCrtYd, setShowCrtYd] = useState(true);
  const [showGndVias, setShowGndVias] = useState(true);

  const outOfSpec = (px: number, py: number, pw: number, ph: number) =>
    px < EDGE_MARGIN ||
    py < EDGE_MARGIN ||
    px + pw > b.w - EDGE_MARGIN ||
    py + ph > b.h - EDGE_MARGIN;

  const toggleNet = (net: string) => {
    setHiddenNets((prev) => {
      const next = new Set(prev);
      if (next.has(net)) next.delete(net);
      else next.add(net);
      return next;
    });
  };

  const netIndex = d.layout?.net_index ?? {};
  const keepouts = d.layout?.keepouts ?? [];
  const traceWidths = d.layout?.trace_widths ?? {};
  const cornerR = Math.min(18, Math.min(b.w, b.h) * 0.08);

  const mountingHoleSvg = useMemo(() => {
    const rawHoles = d.layout?.mounting_holes ?? [];
    if (rawHoles.length > 0) {
      return rawHoles.map((mh, i) => ({
        cx: BX + mh.x_mm * PX,
        cy: BY + mh.y_mm * PX,
        r: Math.max(4.5, (mh.drill_mm / 2) * PX),
        label: `H${i + 1}`,
      }));
    }
    const inset = Math.min(26, Math.min(b.w, b.h) * 0.12);
    return [
      { cx: BX + inset, cy: BY + inset, r: 7, label: "H1" },
      { cx: BX + b.w - inset, cy: BY + inset, r: 7, label: "H2" },
      { cx: BX + inset, cy: BY + b.h - inset, r: 7, label: "H3" },
      { cx: BX + b.w - inset, cy: BY + b.h - inset, r: 7, label: "H4" },
    ];
  }, [d.layout?.mounting_holes, b.w, b.h]);

  // Subtle KiCad-style GND stitching via field inside open board regions
  const gndVias = useMemo(() => {
    if (d.pcbLayoutStatus !== "ready") return [];
    const pts: Array<{ x: number; y: number }> = [];
    const step = 36; // ~4 mm pitch
    for (let y = 26; y < b.h - 20; y += step) {
      for (let x = 26; x < b.w - 20; x += step) {
        const hitsPart = d.parts.some(
          (p) => x > p.px - 10 && x < p.px + p.pw + 10 && y > p.py - 10 && y < p.py + p.ph + 10,
        );
        const hitsHole = mountingHoleSvg.some(
          (h) => Math.hypot(BX + x - h.cx, BY + y - h.cy) < h.r * 2.8,
        );
        if (!hitsPart && !hitsHole) pts.push({ x: BX + x, y: BY + y });
      }
    }
    return pts;
  }, [d.pcbLayoutStatus, d.parts, b.w, b.h, mountingHoleSvg]);

  const keepoutSvgs = keepouts.map((kz) => ({
    points: kz.polygon.map(([x, y]) => `${BX + x * PX},${BY + y * PX}`).join(" "),
    label: kz.label,
  }));

  const netCount = Object.keys(netIndex).length;
  const activeLayerCount = [showFCu, showBCu, showSilk, showCrtYd, showGndVias].filter(Boolean).length;

  return (
    <div className="relative h-full w-full overflow-hidden" style={{ backgroundColor: KICAD.bg }}>
      {/* Full-bleed PCB Canvas (centered tightly around board + drafting dimension lines!) */}
      <CadCanvas
        viewBox={`0 0 ${b.w + BX + 64} ${b.h + BY + 56}`}
        gridClass=""
        defaultGridDots={false}
        onBackgroundClick={() => selectPart(null)}
      >
            {({ toLocal, snap }) => (
              <>
                <defs>
                  <filter id="pcb-board-shadow" x="-10%" y="-10%" width="120%" height="126%">
                    <feDropShadow
                      dx="0"
                      dy={isDark ? 6 : 5}
                      stdDeviation={isDark ? 10 : 7}
                      floodColor="#020617"
                      floodOpacity={isDark ? 0.65 : 0.22}
                    />
                  </filter>
                </defs>

                {/* ── Theme-aware board background + studio drop shadow + Edge.Cuts ── */}
                <g filter="url(#pcb-board-shadow)">
                  <rect
                    x={BX}
                    y={BY}
                    width={b.w}
                    height={b.h}
                    rx={cornerR}
                    fill={KICAD.boardFill}
                    stroke={KICAD.edgeCuts}
                    strokeWidth="2.4"
                  />
                </g>

                {/* ── Inner FR-4 hairline perimeter bevel ── */}
                <rect
                  x={BX + 3.5}
                  y={BY + 3.5}
                  width={Math.max(4, b.w - 7)}
                  height={Math.max(4, b.h - 7)}
                  rx={Math.max(2, cornerR - 3)}
                  fill="none"
                  stroke={isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.12)"}
                  strokeWidth="0.9"
                  pointerEvents="none"
                />

                {/* ── Engineering Drafting Dimension Callouts (Width & Height) ── */}
                {d.pcbLayoutStatus === "ready" && (
                  <g pointerEvents="none" opacity={0.82}>
                    {/* Bottom width dimension */}
                    <line x1={BX} y1={BY + b.h + 6} x2={BX} y2={BY + b.h + 24} stroke={KICAD.edgeCuts} strokeWidth="0.8" />
                    <line x1={BX + b.w} y1={BY + b.h + 6} x2={BX + b.w} y2={BY + b.h + 24} stroke={KICAD.edgeCuts} strokeWidth="0.8" />
                    <line x1={BX} y1={BY + b.h + 18} x2={BX + b.w} y2={BY + b.h + 18} stroke={KICAD.edgeCuts} strokeWidth="0.9" />
                    <line x1={BX - 3} y1={BY + b.h + 21} x2={BX + 3} y2={BY + b.h + 15} stroke={KICAD.edgeCuts} strokeWidth="1.1" />
                    <line x1={BX + b.w - 3} y1={BY + b.h + 21} x2={BX + b.w + 3} y2={BY + b.h + 15} stroke={KICAD.edgeCuts} strokeWidth="1.1" />
                    <rect
                      x={BX + b.w / 2 - 28}
                      y={BY + b.h + 11}
                      width={56}
                      height={13}
                      rx={3}
                      fill={KICAD.bg}
                    />
                    <text
                      x={BX + b.w / 2}
                      y={BY + b.h + 20.5}
                      textAnchor="middle"
                      fill={KICAD.edgeCuts}
                      className="font-mono text-[8.5px] font-semibold"
                    >
                      {`${d.board.w.toFixed(1)} mm`}
                    </text>

                    {/* Right height dimension */}
                    <line x1={BX + b.w + 6} y1={BY} x2={BX + b.w + 26} y2={BY} stroke={KICAD.edgeCuts} strokeWidth="0.8" />
                    <line x1={BX + b.w + 6} y1={BY + b.h} x2={BX + b.w + 26} y2={BY + b.h} stroke={KICAD.edgeCuts} strokeWidth="0.8" />
                    <line x1={BX + b.w + 20} y1={BY} x2={BX + b.w + 20} y2={BY + b.h} stroke={KICAD.edgeCuts} strokeWidth="0.9" />
                    <line x1={BX + b.w + 17} y1={BY + 3} x2={BX + b.w + 23} y2={BY - 3} stroke={KICAD.edgeCuts} strokeWidth="1.1" />
                    <line x1={BX + b.w + 17} y1={BY + b.h + 3} x2={BX + b.w + 23} y2={BY + b.h - 3} stroke={KICAD.edgeCuts} strokeWidth="1.1" />
                    <g transform={`translate(${BX + b.w + 30}, ${BY + b.h / 2}) rotate(90)`}>
                      <rect x={-26} y={-7} width={52} height={13} rx={3} fill={KICAD.bg} />
                      <text
                        x={0}
                        y={2.5}
                        textAnchor="middle"
                        fill={KICAD.edgeCuts}
                        className="font-mono text-[8.5px] font-semibold"
                      >
                        {`${d.board.h.toFixed(1)} mm`}
                      </text>
                    </g>
                  </g>
                )}

                {/* ── Subtle functional zone dividers on F.SilkS (yellow dashed) ── */}
                {showSilk && d.pcbLayoutStatus === "ready" && (
                  <g opacity={0.55} pointerEvents="none">
                    <line
                      x1={BX + b.w * 0.52}
                      y1={BY + 18}
                      x2={BX + b.w * 0.52}
                      y2={BY + b.h * 0.42}
                      stroke={KICAD.edgeCuts}
                      strokeWidth="0.9"
                      strokeDasharray="6 4"
                    />
                    <line
                      x1={BX + 18}
                      y1={BY + b.h * 0.55}
                      x2={BX + b.w * 0.46}
                      y2={BY + b.h * 0.55}
                      stroke={KICAD.edgeCuts}
                      strokeWidth="0.9"
                      strokeDasharray="6 4"
                    />
                    <text
                      x={BX + 20}
                      y={BY + 20}
                      fill={KICAD.silk}
                      className="font-mono text-[7px] tracking-widest uppercase"
                    >
                      POWER / CTRL
                    </text>
                    <text
                      x={BX + b.w - 20}
                      y={BY + 20}
                      textAnchor="end"
                      fill={KICAD.silk}
                      className="font-mono text-[7px] tracking-widest uppercase"
                    >
                      IO / RF
                    </text>
                  </g>
                )}

                {/* ── GND stitching via grid ─────────────────────────── */}
                {showGndVias &&
                  gndVias.map((pt, i) => (
                    <g key={`gv-${i}`} pointerEvents="none" opacity={0.85}>
                      <circle cx={pt.x} cy={pt.y} r="2.2" fill={KICAD.gndViaCopper} />
                      <circle cx={pt.x} cy={pt.y} r="0.9" fill={KICAD.gndViaHole} />
                    </g>
                  ))}

                {/* ── Keepout zones ──────────────────────────────────── */}
                {keepoutSvgs.map((kz, i) => (
                  <KeepoutSvg key={i} points={kz.points} label={kz.label} pal={KICAD} />
                ))}

                {/* ── Bottom copper traces (B.Cu — KiCad Blue) ───────── */}
                {d.pcbLayoutStatus === "ready" &&
                  viewMode === "copper" &&
                  showBCu &&
                  d.layout?.routing
                    .filter((seg) => seg.layer === "B.Cu")
                    .map((seg, i) => {
                      if (hiddenNets.has(seg.net)) return null;
                      const tw = traceWidthPx(
                        traceWidths[seg.net] ?? seg.width_mm ?? 0.25,
                      );
                      return (
                        <line
                          key={`bcu-${i}`}
                          x1={BX + seg.x1_mm * PX}
                          y1={BY + seg.y1_mm * PX}
                          x2={BX + seg.x2_mm * PX}
                          y2={BY + seg.y2_mm * PX}
                          stroke={KICAD.bCu}
                          strokeWidth={tw}
                          strokeLinecap="round"
                          opacity={0.92}
                        />
                      );
                    })}

                {/* ── Top copper traces (F.Cu — KiCad Red) ───────────── */}
                {d.pcbLayoutStatus === "ready" &&
                  viewMode === "copper" &&
                  showFCu &&
                  d.layout?.routing
                    .filter((seg) => seg.layer !== "B.Cu")
                    .map((seg, i) => {
                      if (hiddenNets.has(seg.net)) return null;
                      const tw = traceWidthPx(
                        traceWidths[seg.net] ?? seg.width_mm ?? 0.25,
                      );
                      return (
                        <line
                          key={`fcu-${i}`}
                          x1={BX + seg.x1_mm * PX}
                          y1={BY + seg.y1_mm * PX}
                          x2={BX + seg.x2_mm * PX}
                          y2={BY + seg.y2_mm * PX}
                          stroke={KICAD.fCu}
                          strokeWidth={tw}
                          strokeLinecap="round"
                          opacity={0.95}
                        />
                      );
                    })}

                {/* ── Real KiCad SMD / THT Pads (Red F.Cu pads) ──────── */}
                {d.pcbLayoutStatus === "ready" &&
                  showFCu &&
                  d.layout?.pads.map((pad, i) => {
                    if (hiddenNets.has(pad.net)) return null;
                    const pw = Math.max(3.5, pad.w_mm * PX);
                    const ph = Math.max(3.5, pad.h_mm * PX);
                    return (
                      <rect
                        key={`pad-${pad.ref}-${pad.pad_num}-${i}`}
                        x={BX + pad.x_mm * PX - pw / 2}
                        y={BY + pad.y_mm * PX - ph / 2}
                        width={pw}
                        height={ph}
                        rx={0.8}
                        fill={pad.layer === "B.Cu" ? KICAD.bCu : KICAD.fCuPad}
                        stroke="rgba(255,255,255,0.22)"
                        strokeWidth="0.4"
                        className="cursor-pointer hover:brightness-125"
                      >
                        <title>{`${pad.ref} pin ${pad.pad_num} (${pad.net || "NC"})`}</title>
                      </rect>
                    );
                  })}

                {/* ── Signal Vias (silver ring + dark drill) ─────────── */}
                {d.pcbLayoutStatus === "ready" &&
                  d.layout?.vias.map((via, i) => {
                    if (hiddenNets.has(via.net)) return null;
                    const rOuter = Math.max(2.6, (via.outer_mm / 2) * PX);
                    const rDrill = Math.max(1.2, (via.drill_mm / 2) * PX);
                    return (
                      <g key={`via-${i}`}>
                        <circle
                          cx={BX + via.x_mm * PX}
                          cy={BY + via.y_mm * PX}
                          r={rOuter}
                          fill={KICAD.viaRing}
                        />
                        <circle
                          cx={BX + via.x_mm * PX}
                          cy={BY + via.y_mm * PX}
                          r={rDrill}
                          fill={KICAD.viaHole}
                        />
                      </g>
                    );
                  })}

                {/* ── Corner Mounting Holes (H1–H4, cyan ring + silk label) ── */}
                {mountingHoleSvg.map((mh) => (
                  <MountingHoleSvg
                    key={mh.label}
                    cx={mh.cx}
                    cy={mh.cy}
                    r={mh.r}
                    label={mh.label}
                    showSilk={showSilk}
                    pal={KICAD}
                  />
                ))}

                {/* ── Loading skeleton ───────────────────────────────── */}
                {d.pcbLayoutStatus === "loading" && (
                  <>
                    <SkeletonRect x={BX + 20} y={BY + 20} w={80} h={50} />
                    <SkeletonRect x={BX + 120} y={BY + 30} w={60} h={40} />
                    <SkeletonRect x={BX + 200} y={BY + 20} w={90} h={60} />
                    <SkeletonRect x={BX + 20} y={BY + 100} w={40} h={25} />
                    <SkeletonRect x={BX + 80} y={BY + 110} w={40} h={25} />
                  </>
                )}

                {/* ── Error state ────────────────────────────────────── */}
                {d.pcbLayoutStatus === "error" && (
                  <foreignObject x={BX + 20} y={BY + 30} width={Math.max(280, b.w - 40)} height={100}>
                    <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-center">
                      <span className="font-mono text-[10px] font-semibold text-red-400">
                        ⚠ PCB LAYOUT ERROR
                      </span>
                      <span className="font-mono text-[9px] text-red-300/80">
                        {d.pcbLayoutError}
                      </span>
                    </div>
                  </foreignObject>
                )}

                {/* ── Component Footprints (Magenta Courtyard + Yellow Silkscreen) ── */}
                {d.pcbLayoutStatus === "ready" &&
                  d.parts.map((p) => {
                    const active = d.selected === p.ref;
                    const bad = outOfSpec(p.px, p.py, p.pw, p.ph);
                    const cx = BX + p.px + p.pw / 2;
                    const cy = BY + p.py + p.ph / 2;
                    const rot = p.rotation || 0;
                    return (
                      <g
                        key={p.ref}
                        className="cursor-move"
                        transform={rot ? `rotate(${rot}, ${cx}, ${cy})` : undefined}
                        onPointerDown={(e) =>
                          drag(e, {
                            toLocal,
                            snap,
                            start: { x: p.px, y: p.py },
                            onMove: (x, y) => movePcb(p.ref, x, y),
                            onSelect: () => selectPart(p.ref),
                          })
                        }
                      >
                        {/* Courtyard outline (Magenta F.CrtYd) */}
                        {showCrtYd && (
                          <rect
                            x={BX + p.px - 2.5}
                            y={BY + p.py - 2.5}
                            width={p.pw + 5}
                            height={p.ph + 5}
                            rx={1}
                            fill={active ? "rgba(34,211,238,0.14)" : "transparent"}
                            stroke={
                              active
                                ? KICAD.holeRing
                                : bad
                                  ? KICAD.silk
                                  : KICAD.courtyard
                            }
                            strokeWidth={active ? 1.8 : 0.9}
                          />
                        )}
                        {/* Silkscreen body outline + footprint-aware inner graphic */}
                        {showSilk && (
                          <>
                            <rect
                              x={BX + p.px}
                              y={BY + p.py}
                              width={p.pw}
                              height={p.ph}
                              rx={1.5}
                              fill={viewMode === "objects" ? KICAD.bodyFillObjects : KICAD.bodyFillCopper}
                              stroke={active ? KICAD.holeRing : KICAD.silk}
                              strokeWidth={active ? 1.8 : 1.05}
                            />
                            {/* Footprint-specific center detail (resistor/cap caps, IC notch, LED dot) */}
                            {(p.ref.toUpperCase().startsWith("R") || p.ref.toUpperCase().startsWith("C")) && (
                              <>
                                <rect
                                  x={BX + p.px}
                                  y={BY + p.py + 0.5}
                                  width={Math.max(2, p.pw * 0.22)}
                                  height={Math.max(2, p.ph - 1)}
                                  fill={isDark ? "rgba(226,232,240,0.28)" : "rgba(100,116,139,0.28)"}
                                />
                                <rect
                                  x={BX + p.px + p.pw - Math.max(2, p.pw * 0.22)}
                                  y={BY + p.py + 0.5}
                                  width={Math.max(2, p.pw * 0.22)}
                                  height={Math.max(2, p.ph - 1)}
                                  fill={isDark ? "rgba(226,232,240,0.28)" : "rgba(100,116,139,0.28)"}
                                />
                              </>
                            )}
                            {p.ref.toUpperCase().startsWith("LED") && (
                              <circle
                                cx={cx}
                                cy={cy}
                                r={Math.max(2, Math.min(p.pw, p.ph) * 0.28)}
                                fill="#16a34a"
                                opacity={0.75}
                              />
                            )}
                            {(p.ref.toUpperCase().startsWith("U") || p.ref.toUpperCase().startsWith("Q")) && (
                              <rect
                                x={BX + p.px + p.pw * 0.14}
                                y={BY + p.py + p.ph * 0.16}
                                width={p.pw * 0.72}
                                height={p.ph * 0.68}
                                rx={1.2}
                                fill={isDark ? "rgba(15,23,42,0.72)" : "rgba(30,41,59,0.16)"}
                                stroke={isDark ? "rgba(248,250,252,0.2)" : "rgba(15,23,42,0.28)"}
                                strokeWidth="0.6"
                              />
                            )}
                            {/* Pin-1 dot */}
                            <circle
                              cx={BX + p.px + Math.min(5, p.pw * 0.22)}
                              cy={BY + p.py + Math.min(5, p.ph * 0.22)}
                              r="1.5"
                              fill={KICAD.silk}
                            />
                            {/* Reference designator */}
                            <text
                              x={cx}
                              y={BY + p.py - 5}
                              textAnchor="middle"
                              fill={active ? KICAD.holeRing : KICAD.silk}
                              className="font-mono text-[10px] font-bold pointer-events-none"
                            >
                              {p.ref}
                            </text>
                          </>
                        )}
                      </g>
                    );
                  })}

                {/* ── Bottom Silkscreen Board Stamp (like reference image) ── */}
                {showSilk && d.pcbLayoutStatus === "ready" && (
                  <g pointerEvents="none">
                    <text
                      x={BX + 14}
                      y={BY + b.h - 22}
                      fill={KICAD.edgeCuts}
                      className="font-mono text-[9px] font-medium"
                      opacity={0.85}
                    >
                      {d.meta.title || "FlowCAD PCB"}
                    </text>
                    <text
                      x={BX + 14}
                      y={BY + b.h - 11}
                      fill={KICAD.edgeCuts}
                      className="font-mono text-[7px]"
                      opacity={0.65}
                    >
                      {`${d.board.w.toFixed(1)} × ${d.board.h.toFixed(1)} mm · ${d.layout?.layers ?? 2}L FR-4 · ${d.parts.length} parts`}
                    </text>
                  </g>
                )}

                {/* ── Footer summary / DRC warning ───────────────────── */}
                {d.drcNote && (
                  <text
                    x={BX}
                    y={BY - 10}
                    fill={KICAD.silk}
                    className="font-mono text-[9px]"
                  >
                    ⚠ DRC: {d.drcNote}
                  </text>
                )}
              </>
            )}
          </CadCanvas>

      {/* Compact top-left board status pill */}
      <div className="glass-panel pointer-events-none absolute top-3 left-3 z-20 rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium text-foreground">
        {d.pcbLayoutStatus === "ready"
          ? `${d.board.w.toFixed(1)} × ${d.board.h.toFixed(1)} mm · ${d.layout?.layers ?? 2}L · ${d.parts.length} parts`
          : d.pcbLayoutStatus === "loading"
            ? "PCB Layout · Routing…"
            : d.pcbLayoutStatus === "error"
              ? `PCB Error · ${d.pcbLayoutError ?? "unknown"}`
              : "PCB Layout · Awaiting generation"}
      </div>

      {/* Floating top-right Layers trigger button */}
      <button
        type="button"
        aria-expanded={showLayersDrawer}
        onClick={() => setShowLayersDrawer((v) => !v)}
        className={cn(
          "glass-panel absolute top-3 right-3 z-30 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 font-mono text-[11.5px] font-semibold transition-all duration-200 hover:border-primary/60 hover:text-primary",
          showLayersDrawer ? "border-primary/60 text-primary shadow-md" : "text-foreground",
        )}
      >
        <SlidersHorizontal className="size-3.5" />
        Layers
        <span className="rounded bg-primary/14 px-1.5 py-0.5 text-[9.5px] font-bold text-primary">
          {activeLayerCount}/5
        </span>
      </button>

      {/* Animated floating Layers, Mode, Nets & Auto-Layout drawer */}
      <div
        aria-hidden={!showLayersDrawer}
        className={cn(
          "glass-panel absolute top-14 right-3 z-30 flex max-h-[calc(100%-5.5rem)] w-[min(16rem,calc(100%-1.5rem))] origin-top-right flex-col overflow-hidden rounded-2xl shadow-xl transition-all duration-250 ease-out",
          showLayersDrawer
            ? "pointer-events-auto translate-y-0 scale-100 opacity-100"
            : "pointer-events-none -translate-y-2 scale-95 opacity-0",
        )}
      >
        <div className="flex items-center justify-between border-b border-border/70 px-3.5 py-2.5">
          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold tracking-wider text-foreground uppercase">
            <Layers className="size-3.5 text-teal" />
            Layers & Nets
          </span>
          <button
            type="button"
            onClick={() => setShowLayersDrawer(false)}
            aria-label="Close layers panel"
            className="rounded-md p-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
          {/* View mode toggle */}
          <div className="grid grid-cols-2 gap-1 rounded-lg border border-border/70 bg-background/60 p-1">
            <button
              type="button"
              onClick={() => setViewMode("copper")}
              className={cn(
                "inline-flex items-center justify-center gap-1 rounded-md py-1 font-mono text-[10.5px] font-medium transition-all",
                viewMode === "copper"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Layers className="size-3" />
              Copper
            </button>
            <button
              type="button"
              onClick={() => setViewMode("objects")}
              className={cn(
                "inline-flex items-center justify-center gap-1 rounded-md py-1 font-mono text-[10.5px] font-medium transition-all",
                viewMode === "objects"
                  ? "bg-primary text-primary-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <Cpu className="size-3" />
              Objects
            </button>
          </div>

          {/* All toggleable PCB layers */}
          <div>
            <p className="mb-1.5 font-mono text-[9.5px] font-semibold tracking-wider text-muted-foreground uppercase">
              PCB Layers
            </p>
            <div className="flex flex-wrap gap-1.5">
              <LayerChip
                label="F.Cu"
                color={KICAD.fCu}
                active={showFCu}
                onClick={() => setShowFCu((v) => !v)}
                isDark={isDark}
              />
              <LayerChip
                label="B.Cu"
                color={KICAD.bCu}
                active={showBCu}
                onClick={() => setShowBCu((v) => !v)}
                isDark={isDark}
              />
              <LayerChip
                label="Silk"
                color={KICAD.silk}
                active={showSilk}
                onClick={() => setShowSilk((v) => !v)}
                isDark={isDark}
              />
              <LayerChip
                label="CrtYd"
                color={KICAD.courtyard}
                active={showCrtYd}
                onClick={() => setShowCrtYd((v) => !v)}
                isDark={isDark}
              />
              <LayerChip
                label="GND Vias"
                color={KICAD.gndViaCopper}
                active={showGndVias}
                onClick={() => setShowGndVias((v) => !v)}
                isDark={isDark}
              />
            </div>
          </div>

          {/* Nets list */}
          {netCount > 0 && (
            <div className="overflow-hidden rounded-xl border border-border/70">
              <NetsSidebar
                netIndex={netIndex}
                hiddenNets={hiddenNets}
                onToggle={toggleNet}
                pal={KICAD}
              />
            </div>
          )}

          {/* Auto-Layout action */}
          <Button
            size="sm"
            variant="secondary"
            disabled={d.rerouteInProgress || !projectId}
            onClick={() => projectId && triggerReroute(projectId)}
            className="w-full gap-1.5 font-mono text-[11px]"
          >
            <RefreshCw className={cn("size-3.5", d.rerouteInProgress && "animate-spin")} />
            {d.rerouteInProgress ? "Routing…" : "Auto-Layout"}
          </Button>
        </div>
      </div>
    </div>
  );
}
