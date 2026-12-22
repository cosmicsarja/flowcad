import { useId, useMemo } from "react";
import type { ProjectPreviewLayout, ProjectSummary } from "@/lib/design-store";
import { cn } from "@/lib/utils";

type IsoPart = ProjectPreviewLayout["placement"][number];

const COS30 = Math.cos(Math.PI / 6);
const SIN30 = Math.sin(Math.PI / 6);

/** Project 3D board coords (mm: x across, y depth, z height up) to 2D isometric SVG space */
function iso(x: number, y: number, z: number): [number, number] {
  return [(x - y) * COS30, (x + y) * SIN30 - z];
}

function pts(coords: Array<[number, number]>): string {
  return coords.map(([x, y]) => `${x.toFixed(2)},${y.toFixed(2)}`).join(" ");
}

type PartPalette = {
  top: string;
  left: string;
  right: string;
  h: number;
  kind: "ic" | "rf" | "ecap" | "mlcc" | "res" | "led" | "usb" | "conn" | "ind" | "diode" | "generic";
};

function styleForPart(p: IsoPart): PartPalette {
  const tag = `${p.ref} ${p.name} ${p.footprint}`.toUpperCase();
  const r = p.ref.toUpperCase();

  if (tag.includes("ESP") || tag.includes("WROOM") || tag.includes("RF_MODULE")) {
    return { top: "#dce2e8", left: "#9aa5b1", right: "#bcc6d0", h: 2.3, kind: "rf" };
  }
  if (tag.includes("USB")) {
    return { top: "#e2e7ee", left: "#8e99a6", right: "#b8c1cc", h: 2.6, kind: "usb" };
  }
  if (tag.includes("TERMINAL") || tag.includes("SCREW")) {
    return { top: "#5cc49b", left: "#2f8f69", right: "#44aa82", h: 4.0, kind: "conn" };
  }
  if (r.startsWith("LED") || tag.includes("LED")) {
    return { top: "#4ade80", left: "#15803d", right: "#22c55e", h: 0.75, kind: "led" };
  }
  if (r.startsWith("C") || tag.includes("CAP")) {
    const big = Math.min(p.w_mm, p.h_mm) >= 4.2 || /ECAP|ELECTRO|RADIAL/.test(tag);
    if (big) {
      return { top: "#d8dee6", left: "#1f242b", right: "#8e98a4", h: 3.4, kind: "ecap" };
    }
    return { top: "#c49c70", left: "#876542", right: "#a67e55", h: 0.7, kind: "mlcc" };
  }
  if (r.startsWith("R") || tag.includes("RES")) {
    return { top: "#272b33", left: "#14171c", right: "#1e2228", h: 0.6, kind: "res" };
  }
  if (r.startsWith("L") || tag.includes("IND")) {
    return { top: "#9aa2ac", left: "#606872", right: "#7d8691", h: 2.0, kind: "ind" };
  }
  if (r.startsWith("D") || tag.includes("DIODE")) {
    return { top: "#252930", left: "#111317", right: "#1a1d22", h: 0.85, kind: "diode" };
  }
  if (r.startsWith("J") || r.startsWith("P") || tag.includes("CONN") || tag.includes("JST")) {
    return { top: "#ece5d3", left: "#b6ab92", right: "#d3c9b2", h: 3.0, kind: "conn" };
  }
  if (r.startsWith("U") || r.startsWith("Q") || tag.includes("IC") || tag.includes("MOSFET") || tag.includes("1117")) {
    return { top: "#262a31", left: "#111418", right: "#1a1d23", h: 1.25, kind: "ic" };
  }
  return { top: "#303640", left: "#171a20", right: "#22262e", h: 1.1, kind: "generic" };
}

/** Deterministic fallback parts if an older draft project hasn't stored layout.placement yet */
function fallbackPreview(project: ProjectSummary): ProjectPreviewLayout {
  const bw = Math.max(24, project.board_width_mm || 60);
  const bh = Math.max(18, project.board_height_mm || 45);
  const edge = Math.min(3.5, Math.min(bw, bh) * 0.12);
  const count = Math.max(0, Math.min(10, project.part_count || 0));
  const placement: IsoPart[] = [];

  if (count > 0) {
    // Center MCU
    placement.push({
      ref: "U1",
      name: "MCU",
      footprint: "QFP",
      x_mm: bw * 0.42 - 4,
      y_mm: bh * 0.42 - 4,
      w_mm: Math.min(10, bw * 0.22),
      h_mm: Math.min(10, bh * 0.24),
      layer: "F.Cu",
    });
    // Neat surrounding passives & connectors
    const spots = [
      { ref: "J1", x: 0.08, y: 0.36, w: 6, h: 7, name: "USB" },
      { ref: "C1", x: 0.78, y: 0.14, w: 5, h: 5, name: "ECAP" },
      { ref: "R1", x: 0.24, y: 0.2, w: 3, h: 1.6, name: "RES" },
      { ref: "R2", x: 0.24, y: 0.68, w: 3, h: 1.6, name: "RES" },
      { ref: "C2", x: 0.66, y: 0.7, w: 3, h: 1.6, name: "CAP" },
      { ref: "LED1", x: 0.8, y: 0.56, w: 2.6, h: 1.6, name: "LED" },
      { ref: "L1", x: 0.6, y: 0.2, w: 4.5, h: 4.5, name: "IND" },
      { ref: "D1", x: 0.18, y: 0.78, w: 3.6, h: 1.8, name: "DIODE" },
      { ref: "R3", x: 0.78, y: 0.76, w: 3, h: 1.6, name: "RES" },
    ];
    for (let i = 0; i < Math.min(count - 1, spots.length); i++) {
      const s = spots[i]!;
      placement.push({
        ref: s.ref,
        name: s.name,
        footprint: s.name,
        x_mm: Math.max(edge + 1, Math.min(bw - s.w - edge - 1, bw * s.x)),
        y_mm: Math.max(edge + 1, Math.min(bh - s.h - edge - 1, bh * s.y)),
        w_mm: s.w,
        h_mm: s.h,
        layer: "F.Cu",
      });
    }
  }

  return {
    board_w_mm: bw,
    board_h_mm: bh,
    layers: project.layers || 2,
    placement,
    routing: [],
    mounting_holes: [
      { x_mm: edge, y_mm: edge, drill_mm: 2.0 },
      { x_mm: bw - edge, y_mm: edge, drill_mm: 2.0 },
      { x_mm: edge, y_mm: bh - edge, drill_mm: 2.0 },
      { x_mm: bw - edge, y_mm: bh - edge, drill_mm: 2.0 },
    ],
  };
}

function IsoBox({
  x,
  y,
  w,
  h,
  zBase,
  zH,
  top,
  left,
  right,
  stroke = "rgba(0,0,0,0.22)",
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  zBase: number;
  zH: number;
  top: string;
  left: string;
  right: string;
  stroke?: string;
}) {
  const zT = zBase + zH;
  const p000 = iso(x, y, zBase);
  const p100 = iso(x + w, y, zBase);
  const p110 = iso(x + w, y + h, zBase);
  const p010 = iso(x, y + h, zBase);
  const p001 = iso(x, y, zT);
  const p101 = iso(x + w, y, zT);
  const p111 = iso(x + w, y + h, zT);
  const p011 = iso(x, y + h, zT);
  void p000;

  return (
    <g stroke={stroke} strokeWidth="0.18" strokeLinejoin="round">
      {/* Left face (along Y edge at x) */}
      <polygon points={pts([p010, p110, p111, p011])} fill={left} />
      {/* Right face (along X edge at y+h -> x+w) */}
      <polygon points={pts([p100, p110, p111, p101])} fill={right} />
      {/* Top face */}
      <polygon points={pts([p001, p101, p111, p011])} fill={top} />
    </g>
  );
}

const SHORT_STOP_WORDS = new Set([
  "a", "an", "the", "build", "design", "create", "make", "generate", "me",
  "simple", "basic", "complete", "full", "custom", "pcb", "board", "circuit",
  "module", "using", "based", "with", "for", "and", "that", "to", "of", "on",
  "in", "my", "new", "small", "compact", "professional", "project", "please",
]);

const SHORT_UPPER = new Set([
  "LED", "PCB", "USB", "DC", "AC", "RF", "BLE", "GPS", "PWM", "I2C", "SPI",
  "OLED", "LCD", "MCU", "IOT", "PSU", "BMS", "PID", "ESC", "DAC", "ADC", "PD",
]);

/** Clean, compact 2–3 word display name for Recent Project cards & 3D ISO badges */
export function shortProjectName(project: Pick<ProjectSummary, "name" | "title" | "prompt">): string {
  const rawName = (project.name || project.title || "").trim();
  if (rawName && !/^(design|untitled pcb|new project|pcb)$/i.test(rawName)) {
    return rawName.length > 26 ? `${rawName.slice(0, 25)}…` : rawName;
  }
  const prompt = (project.prompt || "").trim();
  if (prompt) {
    const primary = prompt.split(/\b(?:with|using|including|featuring|that)\b|[,.;:]/i)[0] ?? prompt;
    const words = (primary.match(/[A-Za-z0-9.+-]+/g) ?? []).filter(
      (w) => !SHORT_STOP_WORDS.has(w.toLowerCase()),
    );
    const chosen = (words.length > 0 ? words : (prompt.match(/[A-Za-z0-9.+-]+/g) ?? [])).slice(0, 3);
    if (chosen.length > 0) {
      return chosen
        .map((w) =>
          /\d/.test(w) || SHORT_UPPER.has(w.toUpperCase())
            ? w.toUpperCase()
            : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(),
        )
        .join(" ")
        .slice(0, 26);
    }
  }
  return "PCB Project";
}

export function PcbIsometricPreview({
  project,
  className,
}: {
  project: ProjectSummary;
  className?: string;
}) {
  const gradId = useId();
  const maskId = `${gradId}-mask`;
  const shadowId = `${gradId}-shadow`;
  const shortName = shortProjectName(project);

  const scene = useMemo(() => {
    const pv =
      project.preview && project.preview.board_w_mm > 0 ? project.preview : fallbackPreview(project);
    const bw = Math.max(18, pv.board_w_mm);
    const bh = Math.max(14, pv.board_h_mm);
    const boardThk = Math.max(1.1, Math.min(2.0, Math.max(bw, bh) * 0.028));

    // Compute exact bounding box of the isometric slab so it centers cleanly in any card ratio
    const corners = [
      iso(0, 0, 0),
      iso(bw, 0, 0),
      iso(bw, bh, 0),
      iso(0, bh, 0),
      iso(0, 0, boardThk + 4.2),
      iso(bw, 0, boardThk + 4.2),
      iso(bw, bh, boardThk + 4.2),
      iso(0, bh, boardThk + 4.2),
    ];
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [cx, cy] of corners) {
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
    }
    const pad = Math.max(bw, bh) * 0.14;
    const vb = `${(minX - pad).toFixed(1)} ${(minY - pad * 0.6).toFixed(1)} ${(maxX - minX + pad * 2).toFixed(1)} ${(maxY - minY + pad * 1.4).toFixed(1)}`;

    // Painter's algorithm: sort components back-to-front by (x + y)
    const parts = pv.placement
      .filter((p) => p.layer !== "B.Cu")
      .slice()
      .sort((a, b) => a.x_mm + a.y_mm - (b.x_mm + b.y_mm));

    return { pv, bw, bh, boardThk, vb, parts };
  }, [project]);

  const { pv, bw, bh, boardThk, vb, parts } = scene;
  const shadowOffset = boardThk * 2.2;

  return (
    <div
      className={cn(
        "relative flex h-40 w-full items-center justify-center overflow-hidden rounded-xl border border-border/70 bg-gradient-to-br from-muted/50 via-background/80 to-teal/6 p-2 transition-colors group-hover:border-primary/50",
        className,
      )}
    >
      {/* Subtle CAD dot grid behind the floating PCB */}
      <div className="cad-grid-fine pointer-events-none absolute inset-0 opacity-45" />

      {/* Isometric 3D PCB SVG with smooth float/lift on card hover */}
      <svg
        viewBox={vb}
        className="relative z-10 h-full w-full drop-shadow-sm transition-transform duration-500 ease-out group-hover:-translate-y-1.5 group-hover:scale-[1.04]"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`3D isometric preview of ${project.name || project.title}`}
      >
        <defs>
          {/* Glossy emerald green solder mask gradient matching 3D viewer */}
          <linearGradient id={maskId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#288d4b" />
            <stop offset="50%" stopColor="#1b6e37" />
            <stop offset="100%" stopColor="#125128" />
          </linearGradient>
          <radialGradient id={shadowId} cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="rgba(0,0,0,0.34)" />
            <stop offset="70%" stopColor="rgba(0,0,0,0.12)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0)" />
          </radialGradient>
        </defs>

        {/* Soft ambient ground shadow beneath the floating board */}
        <polygon
          points={pts([
            iso(-1, -1, -shadowOffset),
            iso(bw + 1, -1, -shadowOffset),
            iso(bw + 1, bh + 1, -shadowOffset),
            iso(-1, bh + 1, -shadowOffset),
          ])}
          fill={`url(#${shadowId})`}
        />

        {/* FR-4 fiberglass core slab + glossy green top solder mask */}
        <IsoBox
          x={0}
          y={0}
          w={bw}
          h={bh}
          zBase={0}
          zH={boardThk}
          top={`url(#${maskId})`}
          left="#9e7b2b"
          right="#c49b3d"
          stroke="rgba(16, 48, 26, 0.55)"
        />

        {/* Top silkscreen inset border */}
        <polygon
          points={pts([
            iso(0.8, 0.8, boardThk + 0.04),
            iso(bw - 0.8, 0.8, boardThk + 0.04),
            iso(bw - 0.8, bh - 0.8, boardThk + 0.04),
            iso(0.8, bh - 0.8, boardThk + 0.04),
          ])}
          fill="none"
          stroke="rgba(255,255,255,0.48)"
          strokeWidth="0.22"
        />

        {/* Real routed copper traces (lighter emerald relief under glossy mask) */}
        {pv.routing.map((seg, i) => {
          if (seg.layer === "B.Cu") return null;
          const [x1, y1] = iso(seg.x1_mm, seg.y1_mm, boardThk + 0.05);
          const [x2, y2] = iso(seg.x2_mm, seg.y2_mm, boardThk + 0.05);
          return (
            <line
              key={i}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke="#39b866"
              strokeWidth="0.42"
              strokeLinecap="round"
              opacity="0.82"
            />
          );
        })}

        {/* Subtle decorative corner mounting holes (ENIG gold rings) */}
        {pv.mounting_holes.map((mh, i) => {
          const [cx, cy] = iso(mh.x_mm, mh.y_mm, boardThk + 0.06);
          const rOuter = Math.max(0.9, Math.min(1.6, (mh.drill_mm || 2.0) * 0.65));
          const rInner = rOuter * 0.68;
          return (
            <g key={i}>
              <ellipse cx={cx} cy={cy} rx={rOuter} ry={rOuter * 0.58} fill="#d9b343" />
              <ellipse cx={cx} cy={cy} rx={rInner} ry={rInner * 0.58} fill="#141820" />
            </g>
          );
        })}

        {/* Extruded 3D electronic components (sorted back-to-front) */}
        {parts.map((p, idx) => {
          const st = styleForPart(p);
          const w = Math.max(1.2, Math.min(p.w_mm * 0.86, 14));
          const h = Math.max(1.0, Math.min(p.h_mm * 0.86, 14));
          const x = p.x_mm + (p.w_mm - w) / 2;
          const y = p.y_mm + (p.h_mm - h) / 2;
          const zTop = boardThk + st.h;

          if (st.kind === "ecap") {
            const [cx, cy] = iso(x + w / 2, y + h / 2, boardThk + st.h);
            const r = Math.min(w, h) * 0.42;
            return (
              <g key={`${p.ref}-${idx}`}>
                <IsoBox
                  x={x}
                  y={y}
                  w={w}
                  h={h}
                  zBase={boardThk}
                  zH={0.55}
                  top="#1a1d22"
                  left="#0f1115"
                  right="#14171c"
                />
                {/* Cylindrical brushed silver body */}
                <ellipse
                  cx={cx}
                  cy={cy + st.h * 0.42}
                  rx={r}
                  ry={r * 0.58}
                  fill="#9ca5b0"
                  stroke="rgba(0,0,0,0.2)"
                  strokeWidth="0.16"
                />
                <rect
                  x={cx - r}
                  y={cy}
                  width={r * 2}
                  height={st.h * 0.42}
                  fill="#bcc5d0"
                />
                <ellipse
                  cx={cx}
                  cy={cy}
                  rx={r}
                  ry={r * 0.58}
                  fill="#e4e8ee"
                  stroke="rgba(0,0,0,0.24)"
                  strokeWidth="0.18"
                />
                {/* Polarity half-moon */}
                <path
                  d={`M ${cx - r * 0.85} ${cy} A ${r * 0.85} ${r * 0.48} 0 0 1 ${cx + r * 0.25} ${cy - r * 0.44}`}
                  fill="none"
                  stroke="#334155"
                  strokeWidth="0.45"
                />
              </g>
            );
          }

          return (
            <g key={`${p.ref}-${idx}`}>
              <IsoBox
                x={x}
                y={y}
                w={w}
                h={h}
                zBase={boardThk}
                zH={st.h}
                top={st.top}
                left={st.left}
                right={st.right}
              />
              {/* Silver end-cap highlights for SMD passives */}
              {(st.kind === "res" || st.kind === "mlcc" || st.kind === "diode") && (
                <>
                  <polygon
                    points={pts([
                      iso(x, y, zTop + 0.02),
                      iso(x + w * 0.2, y, zTop + 0.02),
                      iso(x + w * 0.2, y + h, zTop + 0.02),
                      iso(x, y + h, zTop + 0.02),
                    ])}
                    fill="#dfe4ea"
                  />
                  <polygon
                    points={pts([
                      iso(x + w * 0.8, y, zTop + 0.02),
                      iso(x + w, y, zTop + 0.02),
                      iso(x + w, y + h, zTop + 0.02),
                      iso(x + w * 0.8, y + h, zTop + 0.02),
                    ])}
                    fill="#dfe4ea"
                  />
                </>
              )}
              {/* Pin-1 dot on ICs */}
              {st.kind === "ic" && (() => {
                const [dx, dy] = iso(x + w * 0.22, y + h * 0.24, zTop + 0.04);
                return <circle cx={dx} cy={dy} r={Math.max(0.32, Math.min(w, h) * 0.07)} fill="#e2e8f0" />;
              })()}
              {/* Gold PCB antenna hint on RF modules */}
              {st.kind === "rf" && (
                <polygon
                  points={pts([
                    iso(x + w * 0.72, y + h * 0.14, zTop + 0.04),
                    iso(x + w * 0.94, y + h * 0.14, zTop + 0.04),
                    iso(x + w * 0.94, y + h * 0.86, zTop + 0.04),
                    iso(x + w * 0.72, y + h * 0.86, zTop + 0.04),
                  ])}
                  fill="#1f2937"
                  stroke="#d9b343"
                  strokeWidth="0.3"
                />
              )}
            </g>
          );
        })}
      </svg>

      {/* Corner 3D Isometric Badge + Short Project Name */}
      <span className="glass-panel pointer-events-none absolute top-2 left-2 z-20 rounded-md px-1.5 py-0.5 font-mono text-[9.5px] font-semibold tracking-wider text-teal uppercase">
        3D ISO
      </span>
      <span className="glass-panel pointer-events-none absolute bottom-2 left-2 z-20 max-w-[62%] truncate rounded-md px-2 py-0.5 font-sans text-[10.5px] font-semibold text-foreground">
        {shortName}
      </span>
      <span className="glass-panel pointer-events-none absolute right-2 bottom-2 z-20 rounded-md px-1.5 py-0.5 font-mono text-[9.5px] text-muted-foreground">
        {bw.toFixed(0)}×{bh.toFixed(0)} mm
      </span>
    </div>
  );
}
