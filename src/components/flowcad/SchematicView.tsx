import { useMemo, useState } from "react";
import { Cable, Layers, RotateCcw, Tag } from "lucide-react";
import { CadCanvas, useDragItem } from "./CadCanvas";
import { moveSchematic, selectPart, useDesign, type Net, type Part } from "@/lib/design-store";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* Flux.ai-style Semantic Color System (Day Glass & Dark Glass ready)  */
/* ------------------------------------------------------------------ */

type NetKind = "power" | "gnd" | "data" | "rf" | "ctrl";
type ZoneId = "power" | "core" | "io" | "output";
type RoutingMode = "wires" | "tags";

type CategoryStyle = {
  label: string;
  accent: string;
  tint: string;
  border: string;
  zone: ZoneId;
};

const NET_STYLE: Record<NetKind, { label: string; color: string; tint: string; width: number }> = {
  power: { label: "Power Rail", color: "#d97706", tint: "rgba(217,119,6,0.14)", width: 2.4 },
  gnd: { label: "Ground", color: "#64748b", tint: "rgba(100,116,139,0.16)", width: 2.2 },
  data: { label: "Data / Bus", color: "#2563eb", tint: "rgba(37,99,235,0.14)", width: 2.0 },
  rf: { label: "RF / Wireless", color: "#0d9488", tint: "rgba(13,148,136,0.14)", width: 2.0 },
  ctrl: { label: "Signal / GPIO", color: "#16a34a", tint: "rgba(22,163,74,0.14)", width: 1.9 },
};

const ZONE_META: Record<ZoneId, { index: string; title: string; subtitle: string; accent: string; tint: string; border: string }> = {
  power: {
    index: "01",
    title: "POWER SUPPLY",
    subtitle: "Input, regulation & decoupling",
    accent: "#d97706",
    tint: "rgba(217,119,6,0.05)",
    border: "rgba(217,119,6,0.38)",
  },
  core: {
    index: "02",
    title: "CORE / CONTROLLER",
    subtitle: "MCU, timing & main IC",
    accent: "#0d9488",
    tint: "rgba(13,148,136,0.05)",
    border: "rgba(13,148,136,0.42)",
  },
  io: {
    index: "03",
    title: "SENSORS & I/O",
    subtitle: "Inputs, connectors & display",
    accent: "#2563eb",
    tint: "rgba(37,99,235,0.05)",
    border: "rgba(37,99,235,0.38)",
  },
  output: {
    index: "04",
    title: "OUTPUTS & PASSIVES",
    subtitle: "Indicators, drivers & support",
    accent: "#16a34a",
    tint: "rgba(22,163,74,0.05)",
    border: "rgba(22,163,74,0.38)",
  },
};

function classifyNet(name: string): NetKind {
  const n = name.toUpperCase();
  if (/(^|[^A-Z])(GND|AGND|DGND|PGND|VSS|0V|GROUND)([^A-Z]|$)/.test(n)) return "gnd";
  if (/(VCC|VDD|VBUS|VBAT|PWR|POWER|\+5V|\+3V3|3V3|5V|12V|\+9V|VIN|VOUT)/.test(n)) return "power";
  if (/(RF|ANT|WIFI|BLE|BT|LORA)/.test(n)) return "rf";
  if (/(I2C|SDA|SCL|SPI|MOSI|MISO|SCK|UART|TX|RX|USB|CAN|DATA|D\+|D-)/.test(n)) return "data";
  return "ctrl";
}

function isPowerOrGndName(text: string): boolean {
  const u = text.toUpperCase();
  return /(USB|DC|PWR|POWER|BAT|BATT|CELL|LDO|REG|BUCK|BOOST|AMS1117|LM78|TPS|MT3608|VBUS|5V|3V3|12V|CHARG|TP4056|SUPPLY|JACK|TERMINAL)/.test(u);
}

function categorizePart(p: Part): CategoryStyle {
  const hint = `${p.ref} ${p.name} ${p.value} ${p.block?.label ?? ""} ${p.block?.kind ?? ""}`.toUpperCase();

  if (p.sym === "batt" || p.sym === "reg" || p.block?.kind === "power") {
    return { label: "POWER", accent: "#d97706", tint: "rgba(217,119,6,0.12)", border: "rgba(217,119,6,0.7)", zone: "power" };
  }
  if (p.sym === "conn" && isPowerOrGndName(hint)) {
    return { label: "PWR IN", accent: "#d97706", tint: "rgba(217,119,6,0.12)", border: "rgba(217,119,6,0.7)", zone: "power" };
  }
  if (p.sym === "module" || p.sym === "ic" || p.sym === "xtal" || p.block?.kind === "mcu") {
    return { label: p.sym === "xtal" ? "CLOCK" : "MCU / IC", accent: "#0d9488", tint: "rgba(13,148,136,0.12)", border: "rgba(13,148,136,0.75)", zone: "core" };
  }
  if (p.sym === "sensor" || p.sym === "disp" || p.sym === "sw" || p.sym === "conn" || p.block?.kind === "sensor" || p.block?.kind === "io") {
    return {
      label: p.sym === "sensor" ? "SENSOR" : p.sym === "disp" ? "DISPLAY" : p.sym === "sw" ? "INPUT" : "CONN",
      accent: p.sym === "conn" ? "#7c3aed" : "#2563eb",
      tint: p.sym === "conn" ? "rgba(124,58,237,0.12)" : "rgba(37,99,235,0.12)",
      border: p.sym === "conn" ? "rgba(124,58,237,0.68)" : "rgba(37,99,235,0.68)",
      zone: "io",
    };
  }
  if (p.sym === "led" || p.sym === "relay" || p.sym === "motor" || p.sym === "diode" || p.block?.kind === "actuator") {
    return {
      label: p.sym === "led" ? "LED" : p.sym === "relay" ? "RELAY" : p.sym === "motor" ? "MOTOR" : "DIODE",
      accent: "#16a34a",
      tint: "rgba(22,163,74,0.12)",
      border: "rgba(22,163,74,0.7)",
      zone: "output",
    };
  }
  // Place decoupling caps in power if their name/desc says decoupling/filter/bulk
  if (p.sym === "cap" && /(DECOUP|FILTER|BULK|BYPASS|SMOOTH|PWR|VDD|VCC|3V3|5V)/.test(`${hint} ${p.desc.toUpperCase()}`)) {
    return { label: "FILTER", accent: "#d97706", tint: "rgba(217,119,6,0.10)", border: "rgba(217,119,6,0.58)", zone: "power" };
  }
  return {
    label: p.sym === "res" ? "RES" : p.sym === "cap" ? "CAP" : p.sym === "ind" ? "IND" : "PART",
    accent: "#64748b",
    tint: "rgba(100,116,139,0.12)",
    border: "rgba(100,116,139,0.65)",
    zone: "output",
  };
}

function isBoxSymbol(sym: Part["sym"]): boolean {
  return sym === "module" || sym === "ic" || sym === "reg" || sym === "sensor" || sym === "conn" || sym === "relay" || sym === "disp" || sym === "motor";
}

function isPolarizedCap(p: Part): boolean {
  const s = `${p.value} ${p.pkg} ${p.name} ${p.desc}`.toUpperCase();
  return /(ELECTRO|TANT|POLAR|ALUM|CP_|µF|UF)/.test(s) && !/(0402|0603|0805|CERAMIC|MLCC)/.test(s);
}

/* ------------------------------------------------------------------ */
/* Pin Inference from Connected Nets                                   */
/* ------------------------------------------------------------------ */

type PinSlot = {
  index: number;
  side: "left" | "right";
  pinNum: number;
  label: string;
  net: string;
  kind: NetKind;
  x: number; // outer terminal point (stub tip)
  y: number;
  bodyX: number; // edge of body
};

type PlacedPart = {
  part: Part;
  cat: CategoryStyle;
  x: number;
  y: number;
  w: number;
  h: number;
  pins: PinSlot[];
  uniqueNets: string[];
};

type ZoneBox = {
  id: ZoneId;
  x: number;
  y: number;
  w: number;
  h: number;
  count: number;
};

function shortNet(name: string, max = 10): string {
  const clean = name.trim();
  if (clean.length <= max) return clean;
  return `${clean.slice(0, max - 1)}…`;
}

function computePartDimensions(p: Part, connectedNetNames: string[]): { w: number; h: number; leftNets: string[]; rightNets: string[] } {
  if (!isBoxSymbol(p.sym)) {
    return {
      w: p.sym === "batt" ? 104 : 96,
      h: 46,
      leftNets: connectedNetNames.slice(0, 1),
      rightNets: connectedNetNames.slice(1, 2),
    };
  }

  const dedup = Array.from(new Set(connectedNetNames));
  const pinCount = Math.max(dedup.length, Math.min(p.pins, 8), 2);

  // Split nets smartly: Power/Input on left, GND/Output/Data balanced
  const left: string[] = [];
  const right: string[] = [];
  for (const name of dedup) {
    const k = classifyNet(name);
    if (k === "power") {
      left.unshift(name);
    } else if (k === "gnd") {
      right.push(name);
    } else if (left.length <= right.length) {
      left.push(name);
    } else {
      right.push(name);
    }
  }

  // Fill remaining visual pins only if symbol has fewer named nets than 2
  const rows = Math.max(2, left.length, right.length, Math.min(Math.ceil(pinCount / 2), 5));
  const w = p.sym === "module" ? 176 : p.sym === "disp" ? 168 : p.sym === "reg" ? 148 : 156;
  const h = Math.max(74, 34 + rows * 20);
  return { w, h, leftNets: left, rightNets: right };
}

function buildPinsForPart(
  p: Part,
  x: number,
  y: number,
  w: number,
  h: number,
  leftNets: string[],
  rightNets: string[],
  stub = 22,
): PinSlot[] {
  if (!isBoxSymbol(p.sym)) {
    const cy = y + h / 2;
    const n1 = leftNets[0] ?? "";
    const n2 = rightNets[0] ?? "";
    return [
      {
        index: 0,
        side: "left",
        pinNum: 1,
        label: n1 ? shortNet(n1, 8) : "1",
        net: n1,
        kind: n1 ? classifyNet(n1) : "ctrl",
        x: x - stub,
        y: cy,
        bodyX: x,
      },
      {
        index: 1,
        side: "right",
        pinNum: 2,
        label: n2 ? shortNet(n2, 8) : "2",
        net: n2,
        kind: n2 ? classifyNet(n2) : "ctrl",
        x: x + w + stub,
        y: cy,
        bodyX: x + w,
      },
    ];
  }

  const pins: PinSlot[] = [];
  const headerH = 26;
  const usableH = h - headerH - 8;
  const leftCount = Math.max(1, leftNets.length);
  const rightCount = Math.max(1, rightNets.length);
  const leftStep = usableH / (leftCount + 1);
  const rightStep = usableH / (rightCount + 1);

  leftNets.forEach((net, i) => {
    pins.push({
      index: i,
      side: "left",
      pinNum: i + 1,
      label: shortNet(net, 10),
      net,
      kind: classifyNet(net),
      x: x - stub,
      y: y + headerH + leftStep * (i + 1),
      bodyX: x,
    });
  });

  // If no named nets on left, show clean placeholder pin 1
  if (leftNets.length === 0) {
    pins.push({
      index: 0,
      side: "left",
      pinNum: 1,
      label: "IN",
      net: "",
      kind: "ctrl",
      x: x - stub,
      y: y + headerH + usableH / 2,
      bodyX: x,
    });
  }

  rightNets.forEach((net, i) => {
    pins.push({
      index: i,
      side: "right",
      pinNum: leftNets.length + i + 1,
      label: shortNet(net, 10),
      net,
      kind: classifyNet(net),
      x: x + w + stub,
      y: y + headerH + rightStep * (i + 1),
      bodyX: x + w,
    });
  });

  if (rightNets.length === 0) {
    pins.push({
      index: 0,
      side: "right",
      pinNum: Math.max(2, leftNets.length + 1),
      label: "OUT",
      net: "",
      kind: "ctrl",
      x: x + w + stub,
      y: y + headerH + usableH / 2,
      bodyX: x + w,
    });
  }

  return pins;
}

/* ------------------------------------------------------------------ */
/* Flux.ai Functional Auto-Layout Engine                               */
/* ------------------------------------------------------------------ */

function computeSchematicLayout(
  parts: Part[],
  nets: Net[],
  overrides: Record<string, { dx: number; dy: number }>,
): {
  placed: PlacedPart[];
  zones: ZoneBox[];
  width: number;
  height: number;
} {
  // Map each part ref to its connected net names
  const netsByPart = new Map<string, string[]>();
  for (const p of parts) netsByPart.set(p.ref, []);
  for (const n of nets) {
    if (netsByPart.has(n.from)) netsByPart.get(n.from)!.push(n.net);
    if (netsByPart.has(n.to)) netsByPart.get(n.to)!.push(n.net);
  }

  // Group into functional zones
  const grouped: Record<ZoneId, Part[]> = { power: [], core: [], io: [], output: [] };
  for (const p of parts) {
    const cat = categorizePart(p);
    grouped[cat.zone].push(p);
  }

  // Sort inside each zone: box symbols first, passives below
  const zoneOrder: ZoneId[] = ["power", "core", "io", "output"];
  for (const z of zoneOrder) {
    grouped[z].sort((a, b) => {
      const ba = isBoxSymbol(a.sym) ? 0 : 1;
      const bb = isBoxSymbol(b.sym) ? 0 : 1;
      if (ba !== bb) return ba - bb;
      return a.ref.localeCompare(b.ref);
    });
  }

  // Arrange zones cleanly left → right (IO & Output stacked if all 4 exist)
  const activeColumns: ZoneId[][] = [];
  if (grouped.power.length > 0) activeColumns.push(["power"]);
  if (grouped.core.length > 0) activeColumns.push(["core"]);
  if (grouped.io.length > 0 && grouped.output.length > 0) {
    activeColumns.push(["io", "output"]);
  } else {
    if (grouped.io.length > 0) activeColumns.push(["io"]);
    if (grouped.output.length > 0) activeColumns.push(["output"]);
  }

  const SHEET_PAD_X = 56;
  const SHEET_PAD_Y = 54;
  const COL_GAP = 86;
  const ZONE_GAP_Y = 30;
  const ZONE_PAD_X = 48; // clean breathing room for stubs & net tags
  const ZONE_HEADER_H = 38;
  const ZONE_PAD_BOT = 30;
  const ITEM_GAP_Y = 54;
  const ITEM_GAP_X = 80;

  const placed: PlacedPart[] = [];
  const zones: ZoneBox[] = [];

  // First pass: measure each column height so we can vertically center all columns symmetrically
  const colMeta = activeColumns.map((colZones) => {
    const colZoneLayouts = colZones.map((zid) => {
      const items = grouped[zid];
      const subCols = items.length >= 5 ? 2 : 1;
      const dims = items.map((p) => ({
        part: p,
        cat: categorizePart(p),
        dim: computePartDimensions(p, netsByPart.get(p.ref) ?? []),
      }));

      const colWidths = Array.from({ length: subCols }, () => 0);
      dims.forEach((d, idx) => {
        const sc = idx % subCols;
        colWidths[sc] = Math.max(colWidths[sc] ?? 0, d.dim.w);
      });

      const innerW = colWidths.reduce((s, w) => s + w, 0) + (subCols - 1) * ITEM_GAP_X;
      const rowHeights: number[] = [];
      const rowCount = Math.ceil(dims.length / subCols);
      for (let r = 0; r < rowCount; r++) {
        let mh = 0;
        for (let sc = 0; sc < subCols; sc++) {
          const item = dims[r * subCols + sc];
          if (item) mh = Math.max(mh, item.dim.h);
        }
        rowHeights.push(mh);
      }
      const innerH = rowHeights.reduce((s, h) => s + h, 0) + Math.max(0, rowCount - 1) * ITEM_GAP_Y;
      const zw = Math.max(250, innerW + ZONE_PAD_X * 2);
      const zh = ZONE_HEADER_H + innerH + ZONE_PAD_BOT;

      return { zid, dims, colWidths, rowHeights, subCols, zw, zh };
    });

    const colMaxW = colZoneLayouts.reduce((m, z) => Math.max(m, z.zw), 0);
    const totalH =
      colZoneLayouts.reduce((s, z) => s + z.zh, 0) +
      Math.max(0, colZoneLayouts.length - 1) * ZONE_GAP_Y;
    return { colZoneLayouts, colMaxW, totalH };
  });

  const maxColH = colMeta.reduce((m, c) => Math.max(m, c.totalH), 220);
  let cursorX = SHEET_PAD_X;

  for (const col of colMeta) {
    let cursorY = SHEET_PAD_Y + (maxColH - col.totalH) / 2;

    for (const zl of col.colZoneLayouts) {
      const zw = col.colMaxW;
      const zx = cursorX;
      const zy = cursorY;

      zones.push({
        id: zl.zid,
        x: zx,
        y: zy,
        w: zw,
        h: zl.zh,
        count: zl.dims.length,
      });

      const innerW = zl.colWidths.reduce((s, w) => s + w, 0) + (zl.subCols - 1) * ITEM_GAP_X;
      const startX = zx + (zw - innerW) / 2;

      let ry = zy + ZONE_HEADER_H + 10;
      const rowCount = Math.ceil(zl.dims.length / zl.subCols);
      for (let r = 0; r < rowCount; r++) {
        let rx = startX;
        const rh = zl.rowHeights[r] ?? 60;
        for (let sc = 0; sc < zl.subCols; sc++) {
          const entry = zl.dims[r * zl.subCols + sc];
          const cw = zl.colWidths[sc] ?? 120;
          if (entry) {
            const ov = overrides[entry.part.ref];
            const px = rx + (cw - entry.dim.w) / 2 + (ov?.dx ?? 0);
            const py = ry + (rh - entry.dim.h) / 2 + (ov?.dy ?? 0);
            const uniqueNets = Array.from(new Set(netsByPart.get(entry.part.ref) ?? []));
            placed.push({
              part: entry.part,
              cat: entry.cat,
              x: px,
              y: py,
              w: entry.dim.w,
              h: entry.dim.h,
              pins: buildPinsForPart(entry.part, px, py, entry.dim.w, entry.dim.h, entry.dim.leftNets, entry.dim.rightNets),
              uniqueNets,
            });
          }
          rx += cw + ITEM_GAP_X;
        }
        ry += rh + ITEM_GAP_Y;
      }

      cursorY += zl.zh + ZONE_GAP_Y;
    }

    cursorX += col.colMaxW + COL_GAP;
  }

  // Tight dynamic viewBox so small circuits render LARGE & dead-center in the viewport!
  const width = Math.max(460, cursorX - (activeColumns.length > 0 ? COL_GAP : 0) + SHEET_PAD_X);
  const height = Math.max(300, maxColH + SHEET_PAD_Y * 2 + 24);

  return { placed, zones, width, height };
}

/* ------------------------------------------------------------------ */
/* Rounded Orthogonal Wire Path Helper                                 */
/* ------------------------------------------------------------------ */

function roundedOrthoPath(points: Array<{ x: number; y: number }>, radius = 8): string {
  if (points.length < 2) return "";
  let d = `M ${points[0]!.x} ${points[0]!.y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1]!;
    const curr = points[i]!;
    const next = points[i + 1]!;
    const dx1 = curr.x - prev.x;
    const dy1 = curr.y - prev.y;
    const dx2 = next.x - curr.x;
    const dy2 = next.y - curr.y;
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    if (len1 < 1 || len2 < 1) continue;
    const r = Math.min(radius, len1 / 2, len2 / 2);
    const sx = curr.x - (dx1 / len1) * r;
    const sy = curr.y - (dy1 / len1) * r;
    const ex = curr.x + (dx2 / len2) * r;
    const ey = curr.y + (dy2 / len2) * r;
    d += ` L ${sx} ${sy} Q ${curr.x} ${curr.y} ${ex} ${ey}`;
  }
  const last = points[points.length - 1]!;
  d += ` L ${last.x} ${last.y}`;
  return d;
}

/* ------------------------------------------------------------------ */
/* Power Rail & Ground Flag Glyphs (Flux.ai Style)                     */
/* ------------------------------------------------------------------ */

function PowerFlagGlyph({ x, y, side, label, color, dimmed }: { x: number; y: number; side: "left" | "right"; label: string; color: string; dimmed: boolean }) {
  const dir = side === "left" ? -1 : 1;
  const barX = x + dir * 10;
  const textX = x + dir * 15;
  return (
    <g opacity={dimmed ? 0.2 : 1} style={{ transition: "opacity 160ms ease" }}>
      <line x1={x} y1={y} x2={barX} y2={y} stroke={color} strokeWidth="2" strokeLinecap="round" />
      {/* Upward T / power arrow */}
      <line x1={barX} y1={y - 7} x2={barX} y2={y + 7} stroke={color} strokeWidth="2.4" strokeLinecap="round" />
      <text
        x={textX}
        y={y + 3.5}
        textAnchor={side === "left" ? "end" : "start"}
        fill={color}
        className="font-mono text-[9.5px] font-bold"
      >
        {shortNet(label, 8)}
      </text>
    </g>
  );
}

function GroundFlagGlyph({ x, y, side, dimmed }: { x: number; y: number; side: "left" | "right"; dimmed: boolean }) {
  const dir = side === "left" ? -1 : 1;
  const cx = x + dir * 12;
  const gColor = "#64748b";
  return (
    <g opacity={dimmed ? 0.2 : 1} style={{ transition: "opacity 160ms ease" }}>
      <line x1={x} y1={y} x2={cx} y2={y} stroke={gColor} strokeWidth="1.9" strokeLinecap="round" />
      <line x1={cx} y1={y} x2={cx} y2={y + 7} stroke={gColor} strokeWidth="1.9" strokeLinecap="round" />
      <line x1={cx - 8} y1={y + 7} x2={cx + 8} y2={y + 7} stroke={gColor} strokeWidth="2" strokeLinecap="round" />
      <line x1={cx - 5.2} y1={y + 11} x2={cx + 5.2} y2={y + 11} stroke={gColor} strokeWidth="1.8" strokeLinecap="round" />
      <line x1={cx - 2.4} y1={y + 15} x2={cx + 2.4} y2={y + 15} stroke={gColor} strokeWidth="1.6" strokeLinecap="round" />
    </g>
  );
}

function NetTagFlag({
  x,
  y,
  side,
  label,
  kind,
  highlighted,
  dimmed,
  onEnter,
  onLeave,
  onClick,
}: {
  x: number;
  y: number;
  side: "left" | "right";
  label: string;
  kind: NetKind;
  highlighted: boolean;
  dimmed: boolean;
  onEnter: () => void;
  onLeave: () => void;
  onClick: (e: React.MouseEvent) => void;
}) {
  const st = NET_STYLE[kind];
  if (kind === "gnd") {
    return (
      <g
        className="cursor-pointer"
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
        onClick={onClick}
      >
        <GroundFlagGlyph x={x} y={y} side={side} dimmed={dimmed} />
      </g>
    );
  }
  if (kind === "power") {
    return (
      <g
        className="cursor-pointer"
        onMouseEnter={onEnter}
        onMouseLeave={onLeave}
        onClick={onClick}
      >
        <PowerFlagGlyph x={x} y={y} side={side} label={label} color={st.color} dimmed={dimmed} />
      </g>
    );
  }

  const text = shortNet(label, 9);
  const pw = Math.max(32, text.length * 6.2 + 14);
  const h = 16;
  const dir = side === "left" ? -1 : 1;
  const tipX = x + dir * 6;
  const path =
    side === "right"
      ? `M ${x} ${y} L ${tipX} ${y - h / 2} H ${tipX + pw} V ${y + h / 2} H ${tipX} Z`
      : `M ${x} ${y} L ${tipX} ${y - h / 2} H ${tipX - pw} V ${y + h / 2} H ${tipX} Z`;
  const textX = side === "right" ? tipX + pw / 2 + 1 : tipX - pw / 2 - 1;

  return (
    <g
      className="cursor-pointer"
      opacity={dimmed ? 0.2 : 1}
      style={{ transition: "opacity 160ms ease" }}
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onClick={onClick}
    >
      <path
        d={path}
        fill={highlighted ? st.color : st.tint}
        stroke={st.color}
        strokeWidth={highlighted ? 1.8 : 1.15}
      />
      <text
        x={textX}
        y={y + 3.2}
        textAnchor="middle"
        fill={highlighted ? "#ffffff" : st.color}
        className="font-mono text-[8.8px] font-semibold"
      >
        {text}
      </text>
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Flux.ai Component Symbol Renderer                                   */
/* ------------------------------------------------------------------ */

function FluxBoxSymbol({ item, active, hoveredNet }: { item: PlacedPart; active: boolean; hoveredNet: string | null }) {
  const { part: p, cat, x, y, w, h, pins } = item;
  const headerH = 26;
  const centerLabel =
    p.sym === "module"
      ? p.value.split(/[\s(]/)[0] || p.name
      : p.sym === "reg"
        ? p.value.split(/\s+/)[0] || "REG"
        : p.sym === "disp"
          ? "DISPLAY"
          : p.sym === "relay"
            ? "RELAY"
            : p.sym === "motor"
              ? "MOTOR"
              : p.sym === "conn"
                ? p.name.split(/\s+/).slice(0, 2).join(" ")
                : p.value.split(/[\s/]/)[0] || p.name;

  return (
    <g>
      {/* Card body */}
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={7}
        className="fill-panel"
        stroke={active ? cat.accent : cat.border}
        strokeWidth={active ? 2.4 : 1.5}
      />
      {/* Top category accent header band */}
      <path
        d={`M ${x + 0.75} ${y + headerH} V ${y + 7} Q ${x + 0.75} ${y + 0.75} ${x + 7} ${y + 0.75} H ${x + w - 7} Q ${x + w - 0.75} ${y + 0.75} ${x + w - 0.75} ${y + 7} V ${y + headerH} Z`}
        fill={cat.tint}
      />
      <line x1={x} y1={y + headerH} x2={x + w} y2={y + headerH} stroke={cat.border} strokeWidth="0.9" strokeOpacity="0.6" />

      {/* Pin-1 dot */}
      <circle cx={x + 10} cy={y + 13} r="2.6" fill={cat.accent} />

      {/* Header text: part type / name */}
      <text x={x + 18} y={y + 16.5} fill={cat.accent} className="font-mono text-[9.5px] font-bold tracking-wider uppercase">
        {cat.label}
      </text>
      <text x={x + w - 8} y={y + 16.5} textAnchor="end" className="fill-muted-foreground font-mono text-[8.5px]">
        {p.pkg.split("_")[0]?.slice(0, 10) || `${p.pins}P`}
      </text>

      {/* Center subtle watermark label for clear identification */}
      <text
        x={x + w / 2}
        y={y + headerH + (h - headerH) / 2 + 3}
        textAnchor="middle"
        className="fill-foreground/22 font-sans text-[11px] font-bold tracking-tight"
        pointerEvents="none"
      >
        {centerLabel.length > 12 ? `${centerLabel.slice(0, 11)}…` : centerLabel}
      </text>

      {/* Special visual cue inside specific symbols */}
      {p.sym === "disp" && (
        <rect
          x={x + w / 2 - 24}
          y={y + headerH + 8}
          width={48}
          height={Math.max(18, h - headerH - 18)}
          rx={3}
          fill="rgba(37,99,235,0.08)"
          stroke="rgba(37,99,235,0.35)"
          strokeDasharray="2 2"
        />
      )}

      {/* Pin stubs, terminal dots, pin numbers & real net names */}
      {pins.map((pin, idx) => {
        const isLeft = pin.side === "left";
        const isPinHot = hoveredNet !== null && pin.net === hoveredNet;
        const pinColor = pin.net ? NET_STYLE[pin.kind].color : cat.accent;
        return (
          <g key={`${pin.side}-${idx}`}>
            <line
              x1={pin.bodyX}
              y1={pin.y}
              x2={pin.x}
              y2={pin.y}
              stroke={isPinHot ? pinColor : undefined}
              className={isPinHot ? undefined : "stroke-foreground/65"}
              strokeWidth={isPinHot ? 2.4 : 1.5}
              strokeLinecap="round"
            />
            {/* Terminal connection dot */}
            <circle
              cx={pin.x}
              cy={pin.y}
              r={isPinHot ? 3.5 : 2.6}
              fill={isPinHot ? pinColor : undefined}
              className={isPinHot ? undefined : "fill-panel"}
              stroke={pinColor}
              strokeWidth="1.4"
            />
            {/* Pin number outside body */}
            <text
              x={isLeft ? pin.bodyX - 6 : pin.bodyX + 6}
              y={pin.y - 4}
              textAnchor={isLeft ? "end" : "start"}
              className="fill-muted-foreground font-mono text-[8.5px] font-medium"
            >
              {pin.pinNum}
            </text>
            {/* Pin signal/net label inside body */}
            <text
              x={isLeft ? pin.bodyX + 7 : pin.bodyX - 7}
              y={pin.y + 3.5}
              textAnchor={isLeft ? "start" : "end"}
              fill={pin.net ? pinColor : undefined}
              className={cn("font-mono text-[9.5px] font-semibold", !pin.net && "fill-muted-foreground")}
            >
              {pin.label}
            </text>
          </g>
        );
      })}
    </g>
  );
}

function FluxTwoPinSymbol({ item, active, hoveredNet }: { item: PlacedPart; active: boolean; hoveredNet: string | null }) {
  const { part: p, cat, x, y, w, h, pins } = item;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const strokeColor = active ? cat.accent : cat.border;
  const sw = active ? 2.3 : 1.85;

  const renderBody = () => {
    switch (p.sym) {
      case "res":
        return (
          <>
            <line x1={x} y1={cy} x2={cx - 26} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <line x1={cx + 26} y1={cy} x2={x + w} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            {/* Classic ANSI zigzag — immediately readable in Flux.ai */}
            <path
              d={`M ${cx - 26} ${cy} L ${cx - 21} ${cy - 9} L ${cx - 13} ${cy + 9} L ${cx - 4} ${cy - 9} L ${cx + 4} ${cy + 9} L ${cx + 13} ${cy - 9} L ${cx + 21} ${cy + 9} L ${cx + 26} ${cy}`}
              fill="none"
              stroke={strokeColor}
              strokeWidth={sw}
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </>
        );
      case "cap": {
        const polarized = isPolarizedCap(p);
        return (
          <>
            <line x1={x} y1={cy} x2={cx - 6} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <line x1={cx + 6} y1={cy} x2={x + w} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <line x1={cx - 6} y1={cy - 14} x2={cx - 6} y2={cy + 14} stroke={strokeColor} strokeWidth={sw + 0.5} strokeLinecap="round" />
            {polarized ? (
              <>
                <path
                  d={`M ${cx + 6} ${cy - 14} Q ${cx + 14} ${cy} ${cx + 6} ${cy + 14}`}
                  fill="none"
                  stroke={strokeColor}
                  strokeWidth={sw + 0.5}
                  strokeLinecap="round"
                />
                <text x={cx - 14} y={cy - 9} textAnchor="middle" fill={cat.accent} className="font-mono text-[10px] font-bold">
                  +
                </text>
              </>
            ) : (
              <line x1={cx + 6} y1={cy - 14} x2={cx + 6} y2={cy + 14} stroke={strokeColor} strokeWidth={sw + 0.5} strokeLinecap="round" />
            )}
          </>
        );
      }
      case "led":
      case "diode":
        return (
          <>
            <line x1={x} y1={cy} x2={cx - 11} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <line x1={cx + 11} y1={cy} x2={x + w} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <path
              d={`M ${cx - 11} ${cy - 12} L ${cx + 10} ${cy} L ${cx - 11} ${cy + 12} Z`}
              fill={p.sym === "led" ? cat.tint : "none"}
              stroke={strokeColor}
              strokeWidth={sw}
              strokeLinejoin="round"
            />
            <line x1={cx + 10} y1={cy - 13} x2={cx + 10} y2={cy + 13} stroke={strokeColor} strokeWidth={sw + 0.7} strokeLinecap="round" />
            {p.sym === "led" && (
              <g stroke="#16a34a" strokeWidth="1.5" strokeLinecap="round" fill="none">
                <path d={`M ${cx - 1} ${cy - 15} l 8 -8 m 0 0 l -4.5 0.8 m 4.5 -0.8 l -0.8 4.5`} />
                <path d={`M ${cx + 6} ${cy - 13} l 8 -8 m 0 0 l -4.5 0.8 m 4.5 -0.8 l -0.8 4.5`} />
              </g>
            )}
          </>
        );
      case "ind":
        return (
          <>
            <line x1={x} y1={cy} x2={cx - 28} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <line x1={cx + 28} y1={cy} x2={x + w} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <path
              d={`M ${cx - 28} ${cy} A 7 7 0 0 1 ${cx - 14} ${cy} A 7 7 0 0 1 ${cx} ${cy} A 7 7 0 0 1 ${cx + 14} ${cy} A 7 7 0 0 1 ${cx + 28} ${cy}`}
              fill="none"
              stroke={strokeColor}
              strokeWidth={sw}
              strokeLinecap="round"
            />
          </>
        );
      case "xtal":
        return (
          <>
            <line x1={x} y1={cy} x2={cx - 12} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <line x1={cx + 12} y1={cy} x2={x + w} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <line x1={cx - 12} y1={cy - 12} x2={cx - 12} y2={cy + 12} stroke={strokeColor} strokeWidth={sw + 0.4} strokeLinecap="round" />
            <rect x={cx - 6} y={cy - 10} width={12} height={20} rx={1.5} fill={cat.tint} stroke={strokeColor} strokeWidth={sw} />
            <line x1={cx + 12} y1={cy - 12} x2={cx + 12} y2={cy + 12} stroke={strokeColor} strokeWidth={sw + 0.4} strokeLinecap="round" />
          </>
        );
      case "batt":
        return (
          <>
            <line x1={x} y1={cy} x2={cx - 10} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <line x1={cx + 10} y1={cy} x2={x + w} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <line x1={cx - 10} y1={cy - 15} x2={cx - 10} y2={cy + 15} stroke={strokeColor} strokeWidth={sw + 0.4} strokeLinecap="round" />
            <line x1={cx - 3} y1={cy - 8} x2={cx - 3} y2={cy + 8} stroke={strokeColor} strokeWidth={sw + 1.0} strokeLinecap="round" />
            <line x1={cx + 4} y1={cy - 15} x2={cx + 4} y2={cy + 15} stroke={strokeColor} strokeWidth={sw + 0.4} strokeLinecap="round" />
            <line x1={cx + 10} y1={cy - 8} x2={cx + 10} y2={cy + 8} stroke={strokeColor} strokeWidth={sw + 1.0} strokeLinecap="round" />
            <text x={cx - 16} y={cy - 11} textAnchor="middle" fill={cat.accent} className="font-mono text-[10px] font-bold">
              +
            </text>
            <text x={cx + 17} y={cy - 11} textAnchor="middle" className="fill-muted-foreground font-mono text-[10px] font-bold">
              −
            </text>
          </>
        );
      case "sw":
        return (
          <>
            <line x1={x} y1={cy} x2={cx - 16} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <line x1={cx + 16} y1={cy} x2={x + w} y2={cy} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <circle cx={cx - 14} cy={cy} r="3" className="fill-panel" stroke={strokeColor} strokeWidth="1.6" />
            <circle cx={cx + 14} cy={cy} r="3" className="fill-panel" stroke={strokeColor} strokeWidth="1.6" />
            <line x1={cx - 12} y1={cy - 1.5} x2={cx + 13} y2={cy - 14} stroke={strokeColor} strokeWidth={sw} strokeLinecap="round" />
            <line x1={cx} y1={cy - 18} x2={cx} y2={cy - 9} stroke={strokeColor} strokeWidth="1.3" strokeDasharray="2 2" />
          </>
        );
      default:
        return null;
    }
  };

  return (
    <g>
      {/* Subtle hit target + card frame on hover/active */}
      <rect
        x={x - 2}
        y={y - 2}
        width={w + 4}
        height={h + 4}
        rx={8}
        className={cn("fill-panel/65", active ? "fill-panel" : "")}
        stroke={active ? cat.accent : "transparent"}
        strokeWidth={active ? 1.8 : 1}
      />
      {renderBody()}
      {/* Outer pin stubs & terminal dots */}
      {pins.map((pin, idx) => {
        const isPinHot = hoveredNet !== null && pin.net === hoveredNet;
        const pinColor = pin.net ? NET_STYLE[pin.kind].color : cat.accent;
        return (
          <g key={idx}>
            <line
              x1={pin.bodyX}
              y1={pin.y}
              x2={pin.x}
              y2={pin.y}
              stroke={isPinHot ? pinColor : strokeColor}
              strokeWidth={isPinHot ? 2.2 : 1.5}
              strokeLinecap="round"
            />
            <circle
              cx={pin.x}
              cy={pin.y}
              r={isPinHot ? 3.5 : 2.5}
              fill={isPinHot ? pinColor : undefined}
              className={isPinHot ? undefined : "fill-panel"}
              stroke={pinColor}
              strokeWidth="1.4"
            />
          </g>
        );
      })}
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Loading Skeleton                                                    */
/* ------------------------------------------------------------------ */

function SkeletonZone({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={14} className="fill-panel/50 stroke-border animate-pulse" strokeDasharray="5 4" strokeWidth="1.2" />
      <rect x={x + 18} y={y + 14} width={96} height={14} rx={4} className="fill-muted/45 animate-pulse" />
      <rect x={x + 28} y={y + 52} width={w - 56} height={74} rx={8} className="fill-muted/30 animate-pulse" />
      <rect x={x + 28} y={y + 150} width={w - 56} height={60} rx={8} className="fill-muted/25 animate-pulse" />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Main SchematicView Component                                        */
/* ------------------------------------------------------------------ */

export function SchematicView() {
  const d = useDesign();
  const drag = useDragItem();

  const [routingMode, setRoutingMode] = useState<RoutingMode | "auto">("auto");
  const [showZones, setShowZones] = useState(false);
  const [hoveredPart, setHoveredPart] = useState<string | null>(null);
  const [hoveredNet, setHoveredNet] = useState<string | null>(null);
  const [pinnedNet, setPinnedNet] = useState<string | null>(null);
  const [overrides, setOverrides] = useState<Record<string, { dx: number; dy: number }>>({});
  const [lastSlug, setLastSlug] = useState(d.meta.slug);

  // Reset drag overrides cleanly when a different project loads
  if (lastSlug !== d.meta.slug) {
    setLastSlug(d.meta.slug);
    setOverrides({});
    setHoveredNet(null);
    setPinnedNet(null);
    setHoveredPart(null);
  }

  const activeNet = hoveredNet ?? pinnedNet;

  const effectiveMode: RoutingMode = routingMode === "auto" ? (d.parts.length > 10 ? "tags" : "wires") : routingMode;

  const layout = useMemo(
    () => computeSchematicLayout(d.parts, d.nets, overrides),
    [d.parts, d.nets, overrides],
  );

  const placedByRef = useMemo(() => {
    const m = new Map<string, PlacedPart>();
    for (const item of layout.placed) m.set(item.part.ref, item);
    return m;
  }, [layout.placed]);

  // Determine active highlighting context (hover wins, otherwise pinned net or selected part)
  const focusPart = hoveredPart ?? d.selected;
  const focusNets = useMemo(() => {
    if (activeNet) return new Set([activeNet]);
    if (!focusPart) return null;
    const item = placedByRef.get(focusPart);
    return item ? new Set(item.uniqueNets) : null;
  }, [activeNet, focusPart, placedByRef]);

  const connectedRefs = useMemo(() => {
    if (!focusNets) return null;
    const s = new Set<string>();
    if (focusPart) s.add(focusPart);
    for (const n of d.nets) {
      if (focusNets.has(n.net)) {
        s.add(n.from);
        s.add(n.to);
      }
    }
    return s;
  }, [focusNets, focusPart, d.nets]);

  // Pre-compute wire routes for "wires" mode (staggered lanes so wires stay clean)
  const routedWires = useMemo(() => {
    if (effectiveMode !== "wires") return [];
    const laneCounts = new Map<string, number>();
    return d.nets
      .map((n, idx) => {
        const a = placedByRef.get(n.from);
        const b = placedByRef.get(n.to);
        if (!a || !b) return null;

        // Pick actual matching pin stub on each part
        const pinA =
          a.pins.find((p) => p.net === n.net && p.side === (b.x >= a.x ? "right" : "left")) ??
          a.pins.find((p) => p.net === n.net) ??
          (b.x >= a.x ? a.pins[a.pins.length - 1] : a.pins[0]);
        const pinB =
          b.pins.find((p) => p.net === n.net && p.side === (b.x >= a.x ? "left" : "right")) ??
          b.pins.find((p) => p.net === n.net) ??
          (b.x >= a.x ? b.pins[0] : b.pins[b.pins.length - 1]);
        if (!pinA || !pinB) return null;

        const kind = classifyNet(n.net);
        const bucketKey = `${Math.round((pinA.x + pinB.x) / 140)}`;
        const laneIdx = laneCounts.get(bucketKey) ?? 0;
        laneCounts.set(bucketKey, laneIdx + 1);
        const laneOffset = ((laneIdx % 5) - 2) * 14;

        let pts: Array<{ x: number; y: number }>;
        if (Math.abs(pinA.y - pinB.y) < 4) {
          pts = [
            { x: pinA.x, y: pinA.y },
            { x: pinB.x, y: pinB.y },
          ];
        } else if ((pinA.side === "right" && pinB.side === "left" && pinB.x > pinA.x + 12) || (pinA.side === "left" && pinB.side === "right" && pinA.x > pinB.x + 12)) {
          const midX = (pinA.x + pinB.x) / 2 + laneOffset;
          pts = [
            { x: pinA.x, y: pinA.y },
            { x: midX, y: pinA.y },
            { x: midX, y: pinB.y },
            { x: pinB.x, y: pinB.y },
          ];
        } else {
          // Wrap cleanly through an offset vertical gutter
          const gutterX =
            pinA.side === "right"
              ? Math.max(pinA.x, pinB.x) + 26 + Math.abs(laneOffset)
              : Math.min(pinA.x, pinB.x) - 26 - Math.abs(laneOffset);
          pts = [
            { x: pinA.x, y: pinA.y },
            { x: gutterX, y: pinA.y },
            { x: gutterX, y: pinB.y },
            { x: pinB.x, y: pinB.y },
          ];
        }

        const labelPt =
          pts.length >= 4
            ? { x: (pts[1]!.x + pts[2]!.x) / 2, y: (pts[1]!.y + pts[2]!.y) / 2 }
            : { x: (pts[0]!.x + pts[1]!.x) / 2, y: pts[0]!.y - 10 };

        return {
          key: `${n.from}-${n.to}-${n.net}-${idx}`,
          net: n.net,
          from: n.from,
          to: n.to,
          kind,
          path: roundedOrthoPath(pts, 8),
          start: pts[0]!,
          end: pts[pts.length - 1]!,
          labelPt,
        };
      })
      .filter((w): w is NonNullable<typeof w> => w !== null);
  }, [effectiveMode, d.nets, placedByRef]);

  const viewBox = `0 0 ${layout.width} ${layout.height}`;
  const hasOverrides = Object.keys(overrides).length > 0;

  const statusLeft = (
    <span className="glass-panel inline-flex items-center gap-2 rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium text-foreground">
      <span
        className={cn(
          "size-2 rounded-full",
          d.schematicStatus === "ready"
            ? "bg-emerald-500"
            : d.schematicStatus === "loading"
              ? "bg-amber-500 animate-pulse"
              : d.schematicStatus === "error"
                ? "bg-destructive"
                : "bg-muted-foreground",
        )}
      />
      {d.schematicStatus === "ready"
        ? `SCHEMATIC · ${d.meta.slug.toUpperCase()} · ${d.parts.length} parts · ${d.nets.length} nets`
        : d.schematicStatus === "loading"
          ? "SCHEMATIC · organizing functional sheet…"
          : d.schematicStatus === "error"
            ? "SCHEMATIC · error"
            : "SCHEMATIC · awaiting generation"}
    </span>
  );

  const statusRight =
    d.schematicStatus === "ready" ? (
      <div className="glass-panel flex items-center gap-1 rounded-xl p-1">
        <button
          type="button"
          onClick={() => setRoutingMode("wires")}
          className={cn(
            "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium transition-colors",
            effectiveMode === "wires"
              ? "bg-teal/15 text-teal"
              : "text-muted-foreground hover:text-foreground",
          )}
          title="Draw full color-coded orthogonal wires"
        >
          <Cable className="size-3.5" />
          Wires
        </button>
        <button
          type="button"
          onClick={() => setRoutingMode("tags")}
          className={cn(
            "inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium transition-colors",
            effectiveMode === "tags"
              ? "bg-teal/15 text-teal"
              : "text-muted-foreground hover:text-foreground",
          )}
          title="Flux.ai net-tag mode (power flags, GND symbols & signal labels)"
        >
          <Tag className="size-3.5" />
          Net Tags
        </button>
        <span className="mx-0.5 h-4 w-px bg-border" />
        <button
          type="button"
          onClick={() => setShowZones((s) => !s)}
          className={cn(
            "inline-flex items-center gap-1 rounded-lg px-2 py-1 font-mono text-[11px] font-medium transition-colors",
            showZones ? "text-teal" : "text-muted-foreground hover:text-foreground",
          )}
          title="Toggle functional subsystem frames"
        >
          <Layers className="size-3.5" />
          Zones
        </button>
        {hasOverrides && (
          <button
            type="button"
            onClick={() => setOverrides({})}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
            title="Reset dragged positions back to auto-layout"
          >
            <RotateCcw className="size-3.5" />
          </button>
        )}
      </div>
    ) : null;

  return (
    <div className="relative h-full w-full">
      <CadCanvas
        viewBox={viewBox}
        gridClass="bg-[var(--canvas-bg)]"
        defaultGridDots={false}
        onBackgroundClick={() => {
          selectPart(null);
          setHoveredNet(null);
          setPinnedNet(null);
        }}
        statusLeft={statusLeft}
        statusRight={statusRight}
      >
        {({ toLocal, snap }) => (
          <>
            <defs>
              <filter id="sch-card-shadow" x="-10%" y="-10%" width="120%" height="126%">
                <feDropShadow dx="0" dy="2.5" stdDeviation="3.5" floodColor="#0f172a" floodOpacity="0.12" />
              </filter>
            </defs>

            {/* Loading skeleton zones */}
            {d.schematicStatus === "loading" && (
              <>
                <SkeletonZone x={48} y={58} w={260} h={340} />
                <SkeletonZone x={370} y={58} w={290} h={340} />
                <SkeletonZone x={722} y={58} w={280} h={340} />
              </>
            )}

            {/* Ready Flux.ai-style schematic */}
            {d.schematicStatus === "ready" && (
              <>
                {/* 1. Functional Subsystem Frames */}
                {showZones &&
                  layout.zones.map((z) => {
                    const meta = ZONE_META[z.id];
                    return (
                      <g key={z.id}>
                        <rect
                          x={z.x}
                          y={z.y}
                          width={z.w}
                          height={z.h}
                          rx={14}
                          fill={meta.tint}
                          stroke={meta.border}
                          strokeWidth="1.3"
                          strokeDasharray="6 4"
                        />
                        {/* Clean top-left zone pill label (no crowded subtitle) */}
                        <rect
                          x={z.x + 14}
                          y={z.y - 11}
                          width={meta.title.length * 6.8 + 44}
                          height={22}
                          rx={11}
                          className="fill-panel"
                          stroke={meta.border}
                          strokeWidth="1.2"
                        />
                        <text
                          x={z.x + 25}
                          y={z.y + 3.5}
                          fill={meta.accent}
                          className="font-mono text-[10px] font-bold tracking-wider"
                        >
                          {meta.index} · {meta.title}
                        </text>
                      </g>
                    );
                  })}

                {/* 2. Orthogonal Color-Coded Wires (Wires mode) */}
                {effectiveMode === "wires" &&
                  routedWires.map((w) => {
                    const st = NET_STYLE[w.kind];
                    const isHot = focusNets !== null && focusNets.has(w.net);
                    const isDim = focusNets !== null && !isHot;
                    const pillW = Math.max(34, shortNet(w.net, 12).length * 6.3 + 14);
                    return (
                      <g
                        key={w.key}
                        opacity={isDim ? 0.16 : 1}
                        style={{ transition: "opacity 160ms ease" }}
                        className="cursor-pointer"
                        onMouseEnter={() => setHoveredNet(w.net)}
                        onMouseLeave={() => setHoveredNet(null)}
                        onClick={(e) => {
                          e.stopPropagation();
                          setPinnedNet((prev) => (prev === w.net ? null : w.net));
                        }}
                      >
                        {/* Background knockout casing so crossing wires never look ambiguous */}
                        <path
                          d={w.path}
                          fill="none"
                          stroke="var(--canvas-bg)"
                          strokeWidth={st.width + 4.4}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        {/* Halo glow when highlighted */}
                        {isHot && (
                          <path
                            d={w.path}
                            fill="none"
                            stroke={st.color}
                            strokeWidth={st.width + 6}
                            strokeOpacity="0.25"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        )}
                        <path
                          d={w.path}
                          fill="none"
                          stroke={st.color}
                          strokeWidth={isHot ? st.width + 0.9 : st.width}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                        {/* Junction / connection dots */}
                        <circle cx={w.start.x} cy={w.start.y} r={isHot ? 3.8 : 2.9} fill={st.color} />
                        <circle cx={w.end.x} cy={w.end.y} r={isHot ? 3.8 : 2.9} fill={st.color} />
                        {/* Crisp knockout net pill */}
                        <rect
                          x={w.labelPt.x - pillW / 2}
                          y={w.labelPt.y - 8}
                          width={pillW}
                          height={15}
                          rx={7.5}
                          fill={isHot ? st.color : undefined}
                          className={isHot ? undefined : "fill-panel"}
                          stroke={st.color}
                          strokeWidth={isHot ? 1.4 : 0.95}
                        />
                        <text
                          x={w.labelPt.x}
                          y={w.labelPt.y + 3.2}
                          textAnchor="middle"
                          fill={isHot ? "#ffffff" : st.color}
                          className="font-mono text-[9.5px] font-bold"
                        >
                          {shortNet(w.net, 12)}
                        </text>
                      </g>
                    );
                  })}

                {/* 3. Flux.ai Component Symbols + Net Tag Flags */}
                {layout.placed.map((item) => {
                  const p = item.part;
                  const active = d.selected === p.ref;
                  const isDim = connectedRefs !== null && !connectedRefs.has(p.ref);
                  const baseOv = overrides[p.ref] ?? { dx: 0, dy: 0 };

                  return (
                    <g
                      key={p.ref}
                      role="button"
                      tabIndex={0}
                      aria-label={`${p.ref} ${p.name} ${p.value}`}
                      className="cursor-move focus-visible:outline-none"
                      opacity={isDim ? 0.22 : 1}
                      style={{ transition: "opacity 160ms ease" }}
                      onMouseEnter={() => setHoveredPart(p.ref)}
                      onMouseLeave={() => setHoveredPart(null)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          selectPart(p.ref);
                        }
                      }}
                      onPointerDown={(e) => {
                        const startDx = baseOv.dx;
                        const startDy = baseOv.dy;
                        const startX = item.x;
                        const startY = item.y;
                        drag(e, {
                          toLocal,
                          snap,
                          start: { x: startX, y: startY },
                          onMove: (nx, ny) => {
                            const ndx = startDx + (nx - startX);
                            const ndy = startDy + (ny - startY);
                            setOverrides((prev) => ({ ...prev, [p.ref]: { dx: ndx, dy: ndy } }));
                            moveSchematic(p.ref, nx, ny);
                          },
                          onSelect: () => selectPart(p.ref),
                        });
                      }}
                    >
                      {/* Selection dashed halo */}
                      {active && (
                        <rect
                          x={item.x - 10}
                          y={item.y - 24}
                          width={item.w + 20}
                          height={item.h + 44}
                          rx={11}
                          fill="none"
                          stroke={item.cat.accent}
                          strokeWidth="1.5"
                          strokeDasharray="5 3"
                        />
                      )}

                      {/* Symbol body (crisp studio elevation on box symbols) */}
                      {isBoxSymbol(p.sym) ? (
                        <g filter="url(#sch-card-shadow)">
                          <FluxBoxSymbol item={item} active={active} hoveredNet={activeNet} />
                        </g>
                      ) : (
                        <FluxTwoPinSymbol item={item} active={active} hoveredNet={activeNet} />
                      )}

                      {/* Net Tag Flags mode (clean Flux.ai style!) */}
                      {effectiveMode === "tags" &&
                        item.pins.map((pin, idx) =>
                          pin.net ? (
                            <NetTagFlag
                              key={`${p.ref}-tag-${idx}`}
                              x={pin.x}
                              y={pin.y}
                              side={pin.side}
                              label={pin.net}
                              kind={pin.kind}
                              highlighted={activeNet === pin.net}
                              dimmed={focusNets !== null && !focusNets.has(pin.net)}
                              onEnter={() => setHoveredNet(pin.net)}
                              onLeave={() => setHoveredNet(null)}
                              onClick={(e) => {
                                e.stopPropagation();
                                setPinnedNet((prev) => (prev === pin.net ? null : pin.net));
                              }}
                            />
                          ) : null,
                        )}

                      {/* Reference designator badge (above symbol) */}
                      <text
                        x={item.x + item.w / 2}
                        y={item.y - 9}
                        textAnchor="middle"
                        fill={active ? item.cat.accent : undefined}
                        className={cn("font-mono text-[12px] font-bold", !active && "fill-foreground")}
                      >
                        {p.ref}
                        <tspan className="fill-muted-foreground text-[9.5px] font-medium">
                          {p.sym === "res" || p.sym === "cap" || p.sym === "ind" ? ` · ${p.value}` : ""}
                        </tspan>
                      </text>

                      {/* Subtitle / Value below symbol */}
                      <text
                        x={item.x + item.w / 2}
                        y={item.y + item.h + 15}
                        textAnchor="middle"
                        className="fill-muted-foreground font-mono text-[9.8px]"
                      >
                        {isBoxSymbol(p.sym)
                          ? p.name.length > 22
                            ? `${p.name.slice(0, 21)}…`
                            : p.name
                          : p.pkg
                            ? p.pkg.split("_")[0]?.slice(0, 14)
                            : p.value}
                      </text>
                    </g>
                  );
                })}
              </>
            )}

            {/* Minimal centered sheet spec stamp (keeps the diagram clean & spacious) */}
            {d.schematicStatus === "ready" && (
              <text
                x={layout.width / 2}
                y={layout.height - 14}
                textAnchor="middle"
                className="fill-muted-foreground font-mono text-[10px] tracking-wider uppercase"
                pointerEvents="none"
              >
                {`${(d.meta.title || "FlowCAD").slice(0, 28)} · ${d.meta.layers}L · ${d.board.w.toFixed(0)}×${d.board.h.toFixed(0)}mm · ${d.parts.length} parts · ${d.nets.length} nets`}
              </text>
            )}
          </>
        )}
      </CadCanvas>

      {/* Clean HTML status overlays (no foreignObject clipping) */}
      {d.schematicStatus === "error" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="glass-panel max-w-md rounded-2xl border-destructive/50 p-6 text-center">
            <p className="font-mono text-[12px] font-semibold text-destructive">
              ⚠ SCHEMATIC ERROR
            </p>
            <p className="mt-1.5 font-mono text-[11.5px] text-muted-foreground">
              {d.schematicError ?? "Unknown error"}
            </p>
          </div>
        </div>
      )}

      {d.schematicStatus === "idle" && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="glass-panel max-w-sm rounded-2xl p-6 text-center">
            <p className="font-mono text-[12px] font-semibold text-foreground">
              Waiting for Schematic
            </p>
            <p className="mt-1 font-mono text-[11.5px] text-muted-foreground">
              Enter a prompt below to generate a Flux.ai-style interactive schematic.
            </p>
          </div>
        </div>
      )}

      {/* Bottom-left Net Color Legend */}
      {d.schematicStatus === "ready" && (
        <div className="glass-panel pointer-events-none absolute bottom-12 left-3 hidden items-center gap-3 rounded-xl px-3 py-1.5 font-mono text-[10.5px] text-foreground/85 sm:flex">
          {(["power", "gnd", "data", "ctrl", "rf"] as NetKind[]).map((k) => (
            <span key={k} className="inline-flex items-center gap-1.5">
              <span
                className="h-1.5 w-3.5 rounded-full"
                style={{ backgroundColor: NET_STYLE[k].color }}
              />
              {NET_STYLE[k].label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
