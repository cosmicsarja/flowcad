import { useMemo } from "react";
import { selectPart, useDesign, type ArchNode, type Part } from "@/lib/design-store";
import { CadCanvas } from "./CadCanvas";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* Signal & Category Palettes (works cleanly in Day + Dark glass)      */
/* ------------------------------------------------------------------ */

type CategoryMeta = {
  label: string;
  accent: string;
  tint: string;
  border: string;
};

const CATEGORY_META: Record<string, CategoryMeta> = {
  power: {
    label: "POWER",
    accent: "#d97706",
    tint: "rgba(217,119,6,0.12)",
    border: "rgba(217,119,6,0.65)",
  },
  mcu: {
    label: "MCU / CORE",
    accent: "#0d9488",
    tint: "rgba(13,148,136,0.12)",
    border: "rgba(13,148,136,0.7)",
  },
  sensor: {
    label: "SENSOR",
    accent: "#2563eb",
    tint: "rgba(37,99,235,0.12)",
    border: "rgba(37,99,235,0.65)",
  },
  actuator: {
    label: "ACTUATOR",
    accent: "#16a34a",
    tint: "rgba(22,163,74,0.12)",
    border: "rgba(22,163,74,0.65)",
  },
  io: {
    label: "I/O & CONN",
    accent: "#7c3aed",
    tint: "rgba(124,58,237,0.11)",
    border: "rgba(124,58,237,0.6)",
  },
  passive: {
    label: "PASSIVE",
    accent: "#64748b",
    tint: "rgba(100,116,139,0.1)",
    border: "rgba(100,116,139,0.55)",
  },
};

function busStyle(netName: string): { color: string; width: number; kind: string } {
  const n = netName.toUpperCase();
  if (/(VCC|VDD|VBUS|GND|PWR|POWER|\+5V|\+3V3|3V3|5V|12V|VBAT)/.test(n)) {
    return { color: "#d97706", width: 2.6, kind: "power" };
  }
  if (/(RF|ANT|WIFI|BLE|BT|LORA)/.test(n)) {
    return { color: "#0d9488", width: 2.2, kind: "rf" };
  }
  if (/(I2C|SDA|SCL|SPI|MOSI|MISO|SCK|UART|TX|RX|USB|CAN|DATA)/.test(n)) {
    return { color: "#2563eb", width: 2.2, kind: "data" };
  }
  return { color: "#16a34a", width: 2.0, kind: "ctrl" };
}

/* ------------------------------------------------------------------ */
/* Real-time Illustrated Hardware Component Thumbnails (48 × 40)       */
/* Crisp offline SVG renders matching real PCB parts                   */
/* ------------------------------------------------------------------ */

function ComponentThumb({
  label,
  sub,
  kind,
  x,
  y,
}: {
  label: string;
  sub: string;
  kind: string;
  x: number;
  y: number;
}) {
  const tag = `${label} ${sub} ${kind}`.toUpperCase();

  // 1. USB-C Receptacle
  if (tag.includes("USB")) {
    return (
      <g transform={`translate(${x}, ${y})`}>
        <rect x="4" y="8" width="40" height="24" rx="10" fill="#cbd5e1" stroke="#475569" strokeWidth="1.2" />
        <rect x="9" y="13" width="30" height="14" rx="6" fill="#0f172a" />
        <rect x="13" y="18.5" width="22" height="3" rx="1" fill="#eab308" />
        <rect x="8" y="31" width="6" height="4" rx="1" fill="#94a3b8" />
        <rect x="34" y="31" width="6" height="4" rx="1" fill="#94a3b8" />
      </g>
    );
  }

  // 2. ESP32 / Wireless RF Module
  if (tag.includes("ESP") || tag.includes("WROOM") || tag.includes("WIFI") || tag.includes("BLE") || tag.includes("NRF")) {
    return (
      <g transform={`translate(${x}, ${y})`}>
        <rect x="4" y="4" width="40" height="32" rx="2.5" fill="#1e293b" stroke="#475569" strokeWidth="1" />
        {/* Brushed aluminum RF shield can */}
        <rect x="7" y="13" width="34" height="20" rx="1.5" fill="#d4dae2" stroke="#64748b" strokeWidth="0.9" />
        <text x="24" y="25.5" textAnchor="middle" fill="#334155" fontSize="5.5" fontFamily="monospace" fontWeight="700">
          RF
        </text>
        {/* Meander PCB antenna */}
        <path d="M10 10 V6 H15 V10 H20 V6 H25 V10 H30 V6 H35 V10" fill="none" stroke="#eab308" strokeWidth="1.3" />
        {/* Gold castellations */}
        {[15, 20, 25, 30].map((cy) => (
          <g key={cy}>
            <rect x="2.5" y={cy} width="2.5" height="2.2" fill="#eab308" />
            <rect x="43" y={cy} width="2.5" height="2.2" fill="#eab308" />
          </g>
        ))}
      </g>
    );
  }

  // 3. Voltage Regulator / LDO / Buck / MOSFET (SOT-223 / DPAK)
  if (tag.includes("LDO") || tag.includes("1117") || tag.includes("REG") || tag.includes("BUCK") || tag.includes("TPS") || tag.includes("MOSFET") || tag.includes("DRIVER")) {
    return (
      <g transform={`translate(${x}, ${y})`}>
        {/* Big silver heatsink tab */}
        <rect x="13" y="4" width="22" height="9" rx="1" fill="#d4dae2" stroke="#64748b" strokeWidth="0.9" />
        {/* Black epoxy body */}
        <rect x="9" y="12" width="30" height="17" rx="1.5" fill="#1e293b" stroke="#475569" strokeWidth="0.9" />
        <circle cx="13.5" cy="16.5" r="1.2" fill="#e2e8f0" />
        {/* 3 gull-wing leads */}
        {[14, 22.5, 31].map((lx) => (
          <rect key={lx} x={lx} y="29" width="3" height="7" rx="0.6" fill="#cbd5e1" stroke="#64748b" strokeWidth="0.6" />
        ))}
      </g>
    );
  }

  // 4. OLED / Display
  if (tag.includes("OLED") || tag.includes("LCD") || tag.includes("DISP")) {
    return (
      <g transform={`translate(${x}, ${y})`}>
        <rect x="3" y="6" width="42" height="28" rx="3" fill="#0f172a" stroke="#475569" strokeWidth="1" />
        <rect x="6" y="10" width="36" height="18" rx="1" fill="#0b2538" stroke="#0ea5e9" strokeWidth="0.8" />
        <rect x="9" y="13" width="20" height="2.4" rx="1" fill="#38bdf8" />
        <rect x="9" y="18" width="28" height="2" rx="1" fill="#2dd4bf" opacity="0.8" />
        <rect x="9" y="22.5" width="14" height="2" rx="1" fill="#38bdf8" opacity="0.65" />
      </g>
    );
  }

  // 5. Relay / Actuator / Screw Terminal
  if (tag.includes("RELAY") || tag.includes("PUMP") || tag.includes("TERMINAL") || tag.includes("SCREW") || kind === "actuator") {
    return (
      <g transform={`translate(${x}, ${y})`}>
        <rect x="5" y="7" width="38" height="26" rx="2.5" fill="#16a34a" stroke="#166534" strokeWidth="1" />
        {[14, 24, 34].map((cx) => (
          <g key={cx}>
            <circle cx={cx} cy="16" r="3.6" fill="#e2e8f0" stroke="#475569" strokeWidth="0.7" />
            <line x1={cx - 2.3} y1="16" x2={cx + 2.3} y2="16" stroke="#475569" strokeWidth="1" />
            <rect x={cx - 2.4} y="24" width="4.8" height="6" rx="0.8" fill="#14532d" />
          </g>
        ))}
      </g>
    );
  }

  // 6. Sensor (BME280, DHT22, Soil Moisture)
  if (tag.includes("BME") || tag.includes("DHT") || tag.includes("SOIL") || tag.includes("TEMP") || tag.includes("SENSOR") || kind === "sensor") {
    return (
      <g transform={`translate(${x}, ${y})`}>
        <rect x="8" y="4" width="32" height="32" rx="3" fill="#1d4ed8" stroke="#1e3a8a" strokeWidth="1" />
        {/* Sensor grille */}
        <rect x="13" y="9" width="22" height="15" rx="2" fill="#e2e8f0" stroke="#64748b" strokeWidth="0.7" />
        {[16, 20, 24, 28].map((gx) => (
          <rect key={gx} x={gx} y="12" width="2" height="9" rx="0.5" fill="#475569" />
        ))}
        {/* Gold pin pads */}
        {[15, 21, 27, 33].map((px) => (
          <circle key={px} cx={px} cy="30" r="2" fill="#eab308" />
        ))}
      </g>
    );
  }

  // 7. LED / Indicator
  if (tag.includes("LED") || tag.includes("BLINK") || tag.includes("LIGHT")) {
    return (
      <g transform={`translate(${x}, ${y})`}>
        <rect x="8" y="12" width="32" height="16" rx="3" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1" />
        <rect x="14" y="14" width="20" height="12" rx="4" fill="#22c55e" stroke="#15803d" strokeWidth="0.9" />
        <rect x="6" y="15" width="5" height="10" rx="1" fill="#cbd5e1" />
        <rect x="37" y="15" width="5" height="10" rx="1" fill="#cbd5e1" />
        {/* Glow rays */}
        <path d="M18 9 L15 5 M24 8 V3 M30 9 L33 5" stroke="#22c55e" strokeWidth="1.4" strokeLinecap="round" />
      </g>
    );
  }

  // 8. Capacitor / Power storage
  if (tag.includes("CAP") || tag.includes("ECAP") || tag.includes("BAT") || tag.includes("PWR") || kind === "power") {
    return (
      <g transform={`translate(${x}, ${y})`}>
        <rect x="9" y="14" width="30" height="20" rx="2" fill="#1e293b" />
        <circle cx="24" cy="18" r="12" fill="#d4dae2" stroke="#64748b" strokeWidth="1" />
        <path d="M24 6 A12 12 0 0 1 36 18 L24 18 Z" fill="#334155" opacity="0.82" />
        <line x1="16" y1="18" x2="22" y2="18" stroke="#475569" strokeWidth="1.2" />
        <line x1="19" y1="15" x2="19" y2="21" stroke="#475569" strokeWidth="1.2" />
      </g>
    );
  }

  // 9. Potentiometer / Button
  if (tag.includes("POT") || tag.includes("RV") || tag.includes("BTN") || tag.includes("SW") || tag.includes("BUTTON")) {
    return (
      <g transform={`translate(${x}, ${y})`}>
        <rect x="9" y="6" width="30" height="28" rx="3" fill="#2563eb" stroke="#1e40af" strokeWidth="1" />
        <circle cx="24" cy="20" r="8.5" fill="#e2e8f0" stroke="#64748b" strokeWidth="0.9" />
        <path d="M24 14 V26 M18 20 H30" stroke="#475569" strokeWidth="1.8" strokeLinecap="round" />
      </g>
    );
  }

  // 10. Default MCU / IC package (TQFP / SOIC with silver gull-wing pins)
  return (
    <g transform={`translate(${x}, ${y})`}>
      {/* Pins top/bottom */}
      {[14, 19, 24, 29, 34].map((px) => (
        <g key={px}>
          <rect x={px - 1} y="3" width="2" height="5" fill="#cbd5e1" />
          <rect x={px - 1} y="32" width="2" height="5" fill="#cbd5e1" />
        </g>
      ))}
      {/* Pins left/right */}
      {[12, 17, 22, 27].map((py) => (
        <g key={py}>
          <rect x="5" y={py - 1} width="5" height="2" fill="#cbd5e1" />
          <rect x="38" y={py - 1} width="5" height="2" fill="#cbd5e1" />
        </g>
      ))}
      {/* Matte IC body */}
      <rect x="10" y="8" width="28" height="24" rx="2.5" fill="#1e293b" stroke="#475569" strokeWidth="1.1" />
      <circle cx="14.5" cy="12.5" r="1.4" fill="#f1f5f9" />
      <rect x="16" y="18" width="16" height="4" rx="1" fill="#334155" />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Rounded orthogonal edge routing with directional port dots          */
/* ------------------------------------------------------------------ */

type BoxGeom = { id: string; x: number; y: number; w: number; h: number };

function routeEdge(fromId: string, toId: string, nodes: BoxGeom[], idx: number) {
  const a = nodes.find((b) => b.id === fromId);
  const b = nodes.find((b) => b.id === toId);
  if (!a || !b) return null;

  const sameCol = Math.abs(a.x - b.x) < 40;
  const goingRight = b.x + b.w / 2 >= a.x + a.w / 2;

  let x1: number, y1: number, x2: number, y2: number, d: string, lx: number, ly: number;

  if (sameCol) {
    // Vertical connection
    const goingDown = b.y >= a.y;
    x1 = a.x + a.w / 2;
    y1 = goingDown ? a.y + a.h : a.y;
    x2 = b.x + b.w / 2;
    y2 = goingDown ? b.y : b.y + b.h;
    const my = (y1 + y2) / 2;
    d = `M${x1} ${y1} L${x1} ${my} L${x2} ${my} L${x2} ${y2}`;
    lx = (x1 + x2) / 2;
    ly = my;
  } else {
    x1 = goingRight ? a.x + a.w : a.x;
    y1 = a.y + a.h / 2 + ((idx % 3) - 1) * 7;
    x2 = goingRight ? b.x : b.x + b.w;
    y2 = b.y + b.h / 2 - ((idx % 3) - 1) * 7;
    const mx = (x1 + x2) / 2 + ((idx % 5) - 2) * 4;
    const r = Math.min(8, Math.abs(y2 - y1) / 2, Math.abs(mx - x1) / 2);
    const dy = y2 > y1 ? 1 : -1;
    const dx = goingRight ? 1 : -1;
    if (r > 1.5) {
      d = `M${x1} ${y1} H${mx - dx * r} Q${mx} ${y1} ${mx} ${y1 + dy * r} V${y2 - dy * r} Q${mx} ${y2} ${mx + dx * r} ${y2} H${x2}`;
    } else {
      d = `M${x1} ${y1} H${mx} V${y2} H${x2}`;
    }
    lx = mx;
    ly = (y1 + y2) / 2;
  }

  return { x1, y1, x2, y2, d, lx, ly };
}

/* ------------------------------------------------------------------ */
/* Main Component                                                      */
/* ------------------------------------------------------------------ */

export function BlockDiagram() {
  const d = useDesign();

  const rawNodes = d.architecture?.nodes;
  const rawEdges = d.architecture?.edges;

  // Enrich architecture nodes with generous uniform card sizes & matched BOM parts
  const { nodes, edges, viewBox, minX, maxX, colBounds } = useMemo(() => {
    const srcNodes: ArchNode[] = rawNodes ?? [];
    const srcEdges = rawEdges ?? [];
    const cardW = 228;
    const cardH = 92;

    // Group nodes into left-to-right tiers (Power → Core → IO/Sensors/Actuators)
    const power = srcNodes.filter((n) => n.kind === "power");
    const core = srcNodes.filter((n) => n.kind === "mcu" || n.kind === "memory");
    const periph = srcNodes.filter(
      (n) => n.kind !== "power" && n.kind !== "mcu" && n.kind !== "memory",
    );

    // Dynamically pack only populated tiers side-by-side (zero empty center hole!)
    const activeTiers = [
      { key: "power", title: "POWER STAGE", accent: "#d97706", items: power },
      { key: "core", title: "PROCESSING / CORE", accent: "#0d9488", items: core },
      { key: "periph", title: "SENSORS · I/O · ACTUATORS", accent: "#2563eb", items: periph },
    ].filter((t) => t.items.length > 0);

    const colGap = 112;
    const gapY = 30;
    const topPad = 68;
    const botPad = 48;

    const maxCount = Math.max(1, ...activeTiers.map((t) => t.items.length));
    const innerContentH = maxCount * cardH + Math.max(0, maxCount - 1) * gapY;
    const totalH = topPad + innerContentH + botPad;

    const placed: Array<ArchNode & { part?: Part | undefined }> = [];
    const bounds: Array<{ x: number; w: number; title: string; accent: string }> = [];

    let cursorX = 56;
    for (const tier of activeTiers) {
      const colH = tier.items.length * cardH + Math.max(0, tier.items.length - 1) * gapY;
      let y = topPad + (innerContentH - colH) / 2;
      for (const n of tier.items) {
        const refCandidate = n.sub ? n.sub.split(/[\s·]/)[0] : null;
        const part = d.parts.find(
          (p) =>
            p.ref === refCandidate ||
            p.name.toLowerCase().includes(n.label.toLowerCase().slice(0, 5)),
        );
        placed.push({ ...n, x: cursorX, y, w: cardW, h: cardH, part });
        y += cardH + gapY;
      }
      bounds.push({ x: cursorX, w: cardW, title: tier.title, accent: tier.accent });
      cursorX += cardW + colGap;
    }

    const vxMin = 0;
    const vxMax = Math.max(460, cursorX - (activeTiers.length > 0 ? colGap : 0) + 56);
    const vyMax = Math.max(300, totalH);

    return {
      nodes: placed,
      edges: srcEdges,
      viewBox: `${vxMin} 0 ${vxMax - vxMin} ${vyMax}`,
      minX: vxMin,
      maxX: vxMax,
      colBounds: bounds,
    };
  }, [rawNodes, rawEdges, d.parts]);

  const statusLeft = (
    <span className="glass-panel rounded-lg px-3 py-1.5 font-mono text-[11px] font-semibold tracking-wide text-foreground">
      {d.blockDiagramStatus === "ready"
        ? `ARCHITECTURE · ${d.meta.title || "PCB System"} · ${nodes.length} blocks · ${edges.length} buses`
        : d.blockDiagramStatus === "loading"
          ? "ARCHITECTURE · generating blocks…"
          : d.blockDiagramStatus === "error"
            ? "ARCHITECTURE · error"
            : "ARCHITECTURE · awaiting generation"}
    </span>
  );

  return (
    <div className="relative h-full w-full">
      <CadCanvas
        viewBox={viewBox}
        gridClass="bg-[var(--canvas-bg)]"
        defaultGridDots={false}
        onBackgroundClick={() => selectPart(null)}
        statusLeft={statusLeft}
      >
        {() => (
          <>
            <defs>
              {["power", "data", "rf", "ctrl"].map((k) => {
                const col =
                  k === "power"
                    ? "#d97706"
                    : k === "data"
                      ? "#2563eb"
                      : k === "rf"
                        ? "#0d9488"
                        : "#16a34a";
                return (
                  <marker
                    key={k}
                    id={`arrow-${k}`}
                    viewBox="0 0 10 10"
                    refX="8.5"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M0 1.2 L8.8 5 L0 8.8 Z" fill={col} />
                  </marker>
                );
              })}
              <filter id="blk-shadow" x="-8%" y="-8%" width="116%" height="122%">
                <feDropShadow dx="0" dy="3" stdDeviation="4" floodColor="#0f172a" floodOpacity="0.1" />
              </filter>
            </defs>

            {/* ── Clean floating tier labels (no dashed background boxes!) ── */}
            {d.blockDiagramStatus === "ready" &&
              colBounds.map((lane) => (
                <g key={lane.title} pointerEvents="none">
                  <circle cx={lane.x + lane.w / 2 - lane.title.length * 3.1 - 10} cy={38} r="3" fill={lane.accent} />
                  <text
                    x={lane.x + lane.w / 2}
                    y={41.5}
                    textAnchor="middle"
                    fill={lane.accent}
                    className="font-mono text-[10.5px] font-bold tracking-widest uppercase"
                  >
                    {lane.title}
                  </text>
                </g>
              ))}

            {/* ── Skeleton loading ───────────────────────────────── */}
            {d.blockDiagramStatus === "loading" && (
              <>
                {[80, 200].map((y) => (
                  <rect
                    key={`p-${y}`}
                    x={44}
                    y={y}
                    width={216}
                    height={88}
                    rx={12}
                    className="animate-pulse fill-muted/40 stroke-border"
                    strokeWidth="1.5"
                  />
                ))}
                <rect
                  x={344}
                  y={140}
                  width={216}
                  height={88}
                  rx={12}
                  className="animate-pulse fill-muted/40 stroke-border"
                  strokeWidth="1.5"
                />
                {[80, 200, 320].map((y) => (
                  <rect
                    key={`o-${y}`}
                    x={644}
                    y={y}
                    width={216}
                    height={88}
                    rx={12}
                    className="animate-pulse fill-muted/40 stroke-border"
                    strokeWidth="1.5"
                  />
                ))}
              </>
            )}

            {/* ── Signal bus connections (color-coded + arrowheads) ─ */}
            {d.blockDiagramStatus === "ready" &&
              edges.map((c, idx) => {
                const e = routeEdge(c.from, c.to, nodes as BoxGeom[], idx);
                if (!e) return null;
                const st = busStyle(c.net);
                const pillW = Math.max(40, c.net.length * 7.2 + 16);
                return (
                  <g key={`${c.from}-${c.to}-${idx}`}>
                    <path
                      d={e.d}
                      fill="none"
                      stroke={st.color}
                      strokeWidth={st.width}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      markerEnd={`url(#arrow-${st.kind})`}
                      className="trace-flow"
                      opacity={0.92}
                    />
                    <circle cx={e.x1} cy={e.y1} r="3.6" fill={st.color} stroke="white" strokeWidth="1" />
                    <rect
                      x={e.lx - pillW / 2}
                      y={e.ly - 10}
                      width={pillW}
                      height={20}
                      rx={10}
                      className="fill-panel stroke-border"
                      strokeWidth="1.2"
                    />
                    <text
                      x={e.lx}
                      y={e.ly + 3.5}
                      textAnchor="middle"
                      fill={st.color}
                      className="font-mono text-[10px] font-semibold"
                    >
                      {c.net}
                    </text>
                  </g>
                );
              })}

            {/* ── Illustrated Hardware Block Cards ────────────────── */}
            {d.blockDiagramStatus === "ready" &&
              nodes.map((b) => {
                const ref = b.part?.ref ?? (b.sub ? b.sub.split(/[\s·]/)[0] : null);
                const active = Boolean(ref && d.selected === ref);
                const cat = CATEGORY_META[b.kind] ?? CATEGORY_META["io"]!;
                const subText = b.part ? `${b.part.ref} · ${b.part.pkg}` : b.sub || cat.label;

                return (
                  <g
                    key={b.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`${b.label} (${subText})`}
                    filter="url(#blk-shadow)"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      selectPart(ref ?? null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        selectPart(ref ?? null);
                      }
                    }}
                    className="cursor-pointer focus-visible:outline-none"
                  >
                    {/* Main card body */}
                    <rect
                      x={b.x}
                      y={b.y}
                      width={b.w}
                      height={b.h}
                      rx={12}
                      className="fill-panel"
                      stroke={active ? "#0d9488" : cat.border}
                      strokeWidth={active ? 2.6 : 1.6}
                    />
                    {/* Top accent bar */}
                    <rect
                      x={b.x + 1}
                      y={b.y + 1}
                      width={b.w - 2}
                      height={6}
                      rx={3}
                      fill={active ? "#0d9488" : cat.accent}
                    />
                    {/* Illustrated hardware component thumbnail frame */}
                    <rect
                      x={b.x + 10}
                      y={b.y + 18}
                      width={56}
                      height={56}
                      rx={9}
                      fill={cat.tint}
                      stroke={cat.border}
                      strokeWidth="1"
                    />
                    <ComponentThumb
                      label={b.label}
                      sub={subText}
                      kind={b.kind}
                      x={b.x + 14}
                      y={b.y + 26}
                    />
                    {/* Category micro-badge */}
                    <text
                      x={b.x + 76}
                      y={b.y + 28}
                      fill={cat.accent}
                      className="font-mono text-[9.5px] font-semibold tracking-wider uppercase"
                    >
                      {cat.label}
                    </text>
                    {/* Component / Block Name */}
                    <text
                      x={b.x + 76}
                      y={b.y + 46}
                      className="fill-foreground font-sans text-[13px] font-semibold"
                    >
                      {b.label.length > 17 ? `${b.label.slice(0, 16)}…` : b.label}
                    </text>
                    {/* Part Ref / Package */}
                    <text
                      x={b.x + 76}
                      y={b.y + 62}
                      className="fill-muted-foreground font-mono text-[10.5px]"
                    >
                      {subText.length > 18 ? `${subText.slice(0, 17)}…` : subText}
                    </text>
                    {/* Extra specs hint if matched */}
                    {b.part && b.part.value && (
                      <text
                        x={b.x + 76}
                        y={b.y + 76}
                        className="fill-teal font-mono text-[9.5px] font-medium"
                      >
                        {b.part.value.slice(0, 18)}
                      </text>
                    )}
                  </g>
                );
              })}

            {/* Keep empty SVG padding clean */}
            <rect x={minX} y={0} width={Math.max(1, maxX - minX)} height={1} fill="transparent" />
          </>
        )}
      </CadCanvas>

      {/* Clean HTML status overlays (no foreignObject Safari bugs) */}
      {d.blockDiagramStatus === "error" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="glass-panel max-w-md rounded-2xl border-destructive/50 p-6 text-center">
            <p className="font-mono text-[12px] font-semibold text-destructive">
              ⚠ ARCHITECTURE ERROR
            </p>
            <p className="mt-1.5 font-mono text-[11.5px] text-muted-foreground">
              {d.blockDiagramError ?? "Unknown error"}
            </p>
          </div>
        </div>
      )}

      {d.blockDiagramStatus === "idle" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="glass-panel max-w-sm rounded-2xl p-6 text-center">
            <p className="font-mono text-[12px] font-semibold text-foreground">
              Waiting for Architecture
            </p>
            <p className="mt-1 font-mono text-[11.5px] text-muted-foreground">
              Enter a prompt below to generate an illustrated PCB block diagram.
            </p>
          </div>
        </div>
      )}

      {/* Compact color-coded bus legend (bottom-left, above zoom hint) */}
      {d.blockDiagramStatus === "ready" && (
        <div className="glass-panel pointer-events-none absolute bottom-12 left-3 hidden items-center gap-3 rounded-xl px-3 py-1.5 font-mono text-[10.5px] text-foreground/85 sm:flex">
          {[
            { label: "Power Rail", color: "#d97706" },
            { label: "Data / I²C / SPI", color: "#2563eb" },
            { label: "Control / GPIO", color: "#16a34a" },
            { label: "RF / Wireless", color: "#0d9488" },
          ].map((item) => (
            <span key={item.label} className={cn("inline-flex items-center gap-1.5")}>
              <span
                className="h-1 w-4 rounded-full"
                style={{ backgroundColor: item.color }}
              />
              {item.label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
