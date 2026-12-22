import { useCallback, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Box,
  Compass,
  Cpu,
  Eye,
  Layers,
  Loader2,
  Move3d,
  Pause,
  Play,
  RotateCcw,
  Ruler,
  SlidersHorizontal,
  Sparkles,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { CanvasBtn } from "./CadCanvas";
import { selectPart, useDesign, type Part } from "@/lib/design-store";
import { API_BASE } from "@/lib/api";
import { supabase } from "@/integrations/supabase/client";
import { loadStepFile, loadStepModel } from "@/lib/step-loader";
import type { LayoutData, PlacedComponent } from "@/lib/layout-types";
import {
  createPcbMaterialLibrary,
  SOLDER_MASK_PALETTES,
  type PcbMaterialLibrary,
  type SolderMaskColor,
} from "@/lib/pcb-materials";
import { resolveComponentSpec, type ComponentModelSpec } from "@/lib/pcb-model-registry";
import { buildRealisticComponent } from "@/lib/pcb-component-builder";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* Layer Visibility State                                              */
/* ------------------------------------------------------------------ */

type LayerVisibility = {
  topComponents: boolean;
  bottomComponents: boolean;
  soldermask: boolean;
  copper: boolean;
  padsVias: boolean;
  silkscreen: boolean;
  fr4Core: boolean;
  labShadow: boolean;
};

const DEFAULT_LAYERS: LayerVisibility = {
  topComponents: true,
  bottomComponents: true,
  soldermask: true,
  copper: true,
  padsVias: true,
  silkscreen: true,
  fr4Core: true,
  labShadow: true,
};

const LAYER_LABELS: Array<{ key: keyof LayerVisibility; label: string }> = [
  { key: "topComponents", label: "Top Components (F.Cu)" },
  { key: "bottomComponents", label: "Bottom Components (B.Cu)" },
  { key: "soldermask", label: "Solder Mask" },
  { key: "copper", label: "Copper Traces" },
  { key: "padsVias", label: "Pads & Vias" },
  { key: "silkscreen", label: "Silkscreen" },
  { key: "fr4Core", label: "FR-4 Core" },
  { key: "labShadow", label: "Lab Contact Shadow" },
];

type CameraPreset = "iso" | "top" | "bottom" | "front" | "side";
type LoadState = "idle" | "loading" | "ready" | "error";

/* ------------------------------------------------------------------ */
/* Board Geometry Helpers                                              */
/* ------------------------------------------------------------------ */

function createBoardShape(
  bw: number,
  bh: number,
  radius: number,
  holes: Array<{ x_mm: number; y_mm: number; drill_mm: number }>,
): THREE.Shape {
  const r = Math.min(radius, bw * 0.14, bh * 0.14);
  const s = new THREE.Shape();
  s.moveTo(r, 0);
  s.lineTo(bw - r, 0);
  s.quadraticCurveTo(bw, 0, bw, r);
  s.lineTo(bw, bh - r);
  s.quadraticCurveTo(bw, bh, bw - r, bh);
  s.lineTo(r, bh);
  s.quadraticCurveTo(0, bh, 0, bh - r);
  s.lineTo(0, r);
  s.quadraticCurveTo(0, 0, r, 0);

  for (const mh of holes) {
    const cx = mh.x_mm / 1000;
    const cy = mh.y_mm / 1000;
    const hr = Math.max(0.00045, (mh.drill_mm || 2.0) / 2000);
    if (cx - hr > 0.0003 && cx + hr < bw - 0.0003 && cy - hr > 0.0003 && cy + hr < bh - 0.0003) {
      const hole = new THREE.Path();
      hole.absarc(cx, cy, hr, 0, Math.PI * 2, true);
      s.holes.push(hole);
    }
  }
  return s;
}

interface SilkscreenBoardMeta {
  projectTitle: string;
  netCount: number;
  confidence: number;
  status: string;
  keepouts?: LayoutData["keepouts"];
}

function shortSilkName(p: Part): string {
  const n = (p.name || p.value || "").trim();
  const r = p.ref.toUpperCase();
  if (/USB[-_ ]?C|USB41\d\d/i.test(n)) return "USB-C 5V";
  if (/BARREL|DC[-_ ]?JACK/i.test(n)) return "DC 12V IN";
  if (/ESP32.*WROOM/i.test(n)) return "ESP32-WROOM";
  if (/ATMEGA328/i.test(n)) return "ATmega328P";
  if (/AMS1117/i.test(n)) return n.match(/AMS1117[-0-9.]*/i)?.[0] ?? "AMS1117";
  if (/LM7805/i.test(n)) return "LM7805 5V";
  if (/CH340/i.test(n)) return "CH340G";
  if (/ULN2003/i.test(n)) return "ULN2003A";
  if (/SRD-05|RELAY/i.test(n)) return "RELAY 5V";
  if (/DHT22/i.test(n)) return "DHT22";
  if (/BME280/i.test(n)) return "BME280";
  if (/TERMINAL/i.test(n)) return "TERMINAL";
  if (/HEADER|PINHEADER/i.test(n)) return n.replace(/Pin Header\s*/i, "HDR ").slice(0, 12);
  if (/SOIL/i.test(n)) return "SOIL PROBE";
  if (/TACT|SWITCH|RESET|BUTTON/i.test(n)) return /BOOT/i.test(n) ? "BOOT" : "RESET";
  if (/CRYSTAL|XTAL|MHZ/i.test(n)) return n.match(/\d+\s*MHz/i)?.[0] ?? "XTAL";
  if (/LED/i.test(n) || r.startsWith("LED")) {
    const col = n.match(/RED|GREEN|BLUE|YELLOW|AMBER|WHITE/i)?.[0];
    return col ? `LED ${col.toUpperCase()}` : "LED";
  }
  if (/CAP/i.test(n) || r.startsWith("C")) {
    const val = n.match(/\d+(?:\.\d+)?\s*[µuUnNpP]F/)?.[0];
    return val ? val.replace(/u/i, "µ") : (p.value || "CAP").slice(0, 8);
  }
  if (/RES|Ω|OHM|\d+R\b/i.test(n) || r.startsWith("R")) {
    const val = n.match(/\d+(?:\.\d+)?\s*[kKM]?(?:Ω|ohm|R)\b/i)?.[0];
    return val ? val.replace(/ohm/i, "Ω") : (p.value || "RES").slice(0, 8);
  }
  return n.slice(0, 14);
}

function drawFlowCadMark(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  color: string,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.5, size * 0.11);
  ctx.beginPath();
  ctx.roundRect(0, 0, size, size, size * 0.22);
  ctx.stroke();
  // Mini chip pins
  const pinLen = size * 0.22;
  ctx.beginPath();
  ctx.moveTo(size * 0.28, -pinLen * 0.6);
  ctx.lineTo(size * 0.28, 0);
  ctx.moveTo(size * 0.72, -pinLen * 0.6);
  ctx.lineTo(size * 0.72, 0);
  ctx.moveTo(size * 0.28, size);
  ctx.lineTo(size * 0.28, size + pinLen * 0.6);
  ctx.moveTo(size * 0.72, size);
  ctx.lineTo(size * 0.72, size + pinLen * 0.6);
  ctx.stroke();
  // Trace diagonal inside emblem
  ctx.beginPath();
  ctx.moveTo(size * 0.22, size * 0.72);
  ctx.lineTo(size * 0.48, size * 0.48);
  ctx.lineTo(size * 0.76, size * 0.48);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(size * 0.76, size * 0.48, size * 0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function buildSilkscreenTexture(
  bwMm: number,
  bhMm: number,
  cornerRadiusMm: number,
  parts: Part[],
  layers: number,
  silkColor: string,
  thicknessMm: number,
  meta: SilkscreenBoardMeta,
): THREE.CanvasTexture {
  const pxPerMm = Math.min(28, Math.max(18, 2200 / Math.max(bwMm, bhMm, 20)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(512, Math.round(bwMm * pxPerMm));
  canvas.height = Math.max(512, Math.round(bhMm * pxPerMm));
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Outer perimeter silkscreen border
  const inset = 0.7 * pxPerMm;
  const r = Math.max(0.5, cornerRadiusMm - 0.55) * pxPerMm;
  ctx.strokeStyle = silkColor;
  ctx.globalAlpha = 0.72;
  ctx.lineWidth = Math.max(2, 0.14 * pxPerMm);
  ctx.beginPath();
  ctx.roundRect(inset, inset, canvas.width - inset * 2, canvas.height - inset * 2, r);
  ctx.stroke();

  // Subtle inner corner tick marks (professional fab frame)
  const tickLen = 2.6 * pxPerMm;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = Math.max(1.4, 0.09 * pxPerMm);
  for (const [cx, cy, sx, sy] of [
    [inset * 1.9, inset * 1.9, 1, 1],
    [canvas.width - inset * 1.9, inset * 1.9, -1, 1],
    [inset * 1.9, canvas.height - inset * 1.9, 1, -1],
    [canvas.width - inset * 1.9, canvas.height - inset * 1.9, -1, -1],
  ] as const) {
    ctx.beginPath();
    ctx.moveTo(cx, cy + sy * tickLen * 0.6);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + sx * tickLen * 0.6, cy);
    ctx.stroke();
  }

  // RF Antenna Keepout hatched zone (if present)
  if (meta.keepouts && meta.keepouts.length > 0) {
    for (const ko of meta.keepouts) {
      if (ko.polygon.length < 3) continue;
      ctx.save();
      ctx.beginPath();
      ko.polygon.forEach(([x, y], i) => {
        if (i === 0) ctx.moveTo(x * pxPerMm, y * pxPerMm);
        else ctx.lineTo(x * pxPerMm, y * pxPerMm);
      });
      ctx.closePath();
      ctx.strokeStyle = silkColor;
      ctx.globalAlpha = 0.5;
      ctx.setLineDash([0.7 * pxPerMm, 0.5 * pxPerMm]);
      ctx.lineWidth = Math.max(1.5, 0.1 * pxPerMm);
      ctx.stroke();
      ctx.setLineDash([]);
      const xs = ko.polygon.map((pt) => pt[0]);
      const ys = ko.polygon.map((pt) => pt[1]);
      const kx = ((Math.min(...xs) + Math.max(...xs)) / 2) * pxPerMm;
      const ky = (Math.min(...ys) + 1.0) * pxPerMm;
      ctx.globalAlpha = 0.68;
      ctx.fillStyle = silkColor;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.font = `600 ${Math.round(0.68 * pxPerMm)}px 'JetBrains Mono', ui-monospace, monospace`;
      ctx.fillText("RF ANTENNA KEEPOUT", kx, ky);
      ctx.restore();
    }
  }

  // Subtle top-right FlowCAD watermark emblem inside the board
  const wmSize = Math.max(16, Math.min(28, 1.85 * pxPerMm));
  ctx.globalAlpha = 0.72;
  const wmText = "FlowCAD";
  ctx.font = `700 ${Math.round(0.95 * pxPerMm)}px 'JetBrains Mono', ui-monospace, monospace`;
  const wmTextW = ctx.measureText(wmText).width;
  const wmX = canvas.width - 2.4 * pxPerMm - wmTextW;
  const wmY = 2.0 * pxPerMm;
  drawFlowCadMark(ctx, wmX - wmSize - 0.55 * pxPerMm, wmY - wmSize * 0.48, wmSize, silkColor);
  ctx.fillStyle = silkColor;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(wmText, wmX, wmY);
  ctx.globalAlpha = 0.52;
  ctx.font = `500 ${Math.round(0.54 * pxPerMm)}px 'JetBrains Mono', ui-monospace, monospace`;
  ctx.fillText("REV 1.0", wmX, wmY + 0.92 * pxPerMm);

  // Draw EVERY component's courtyard outline, pin-1 dot, designator AND readable name/value
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (const p of parts) {
    if (p.side === "bottom") continue;
    const xMm = p.px / 9;
    const yMm = p.py / 9;
    const wMm = Math.max(1.2, p.pw / 9);
    const hMm = Math.max(0.85, p.ph / 9);
    const cx = (xMm + wMm / 2) * pxPerMm;
    const cy = (yMm + hMm / 2) * pxPerMm;
    const rw = wMm * pxPerMm;
    const rh = hMm * pxPerMm;
    const isTiny = Math.max(wMm, hMm) <= 3.6;

    // 1. Rotated footprint outline + Pin-1 indicator
    ctx.save();
    ctx.translate(cx, cy);
    const rot90 = Math.abs(Math.round((p.rotation || 0) / 90)) % 2 === 1;
    const localW = rot90 ? rh : rw;
    const localH = rot90 ? rw : rh;
    if (p.rotation) ctx.rotate((p.rotation * Math.PI) / 180);
    ctx.strokeStyle = silkColor;
    ctx.globalAlpha = 0.52;
    ctx.lineWidth = Math.max(1.2, 0.09 * pxPerMm);
    ctx.strokeRect(-localW / 2, -localH / 2, localW, localH);
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = silkColor;
    ctx.beginPath();
    ctx.arc(
      -localW / 2 - 0.3 * pxPerMm,
      -localH / 2 + 0.1 * pxPerMm,
      Math.max(1.8, 0.22 * pxPerMm),
      0,
      Math.PI * 2,
    );
    ctx.fill();
    ctx.restore();

    // 2. Upright readable Reference Designator + Short Component Name
    const shortName = shortSilkName(p);
    const refPx = Math.round((isTiny ? 0.72 : 1.02) * pxPerMm);
    const namePx = Math.round((isTiny ? 0.54 : 0.68) * pxPerMm);

    // Place label just above footprint (or below if too close to top edge!)
    const roomAbove = yMm > 3.0;
    const refY = roomAbove
      ? cy - rh / 2 - (isTiny ? 0.85 : 1.15) * pxPerMm
      : cy + rh / 2 + (isTiny ? 0.85 : 1.1) * pxPerMm;
    const nameY = roomAbove
      ? refY - (isTiny ? 0.72 : 0.92) * pxPerMm
      : refY + (isTiny ? 0.72 : 0.92) * pxPerMm;

    // Edge-connector clamp so text never clips outside board perimeter
    const clampedX = Math.max(4.5 * pxPerMm, Math.min(canvas.width - 4.5 * pxPerMm, cx));
    const clampedRefY = Math.max(1.5 * pxPerMm, Math.min(canvas.height - 2.9 * pxPerMm, refY));
    const clampedNameY = Math.max(1.1 * pxPerMm, Math.min(canvas.height - 2.3 * pxPerMm, nameY));

    ctx.fillStyle = silkColor;
    ctx.globalAlpha = 0.96;
    ctx.font = `700 ${refPx}px 'JetBrains Mono', ui-monospace, monospace`;
    ctx.fillText(p.ref, clampedX, clampedRefY);

    if (shortName && shortName.toUpperCase() !== p.ref.toUpperCase()) {
      ctx.globalAlpha = 0.78;
      ctx.font = `500 ${namePx}px 'JetBrains Mono', ui-monospace, monospace`;
      ctx.fillText(shortName, clampedX, clampedNameY);
    }

    // Extra edge-port callout arrow for left-edge USB-C / DC Barrel Jack
    const tagUp = `${p.ref} ${p.name}`.toUpperCase();
    if (
      xMm < 1.5 &&
      (tagUp.includes("USB") || tagUp.includes("BARREL") || tagUp.includes("JACK"))
    ) {
      ctx.save();
      ctx.globalAlpha = 0.88;
      ctx.font = `700 ${Math.round(0.65 * pxPerMm)}px 'JetBrains Mono', ui-monospace, monospace`;
      ctx.textAlign = "left";
      ctx.fillText(
        tagUp.includes("USB") ? "◄ USB-C IN" : "◄ DC IN",
        (xMm + wMm + 0.5) * pxPerMm,
        cy,
      );
      ctx.restore();
    }
  }

  // Bottom manufacturing legend bar (project name + dimensions + stackup + verification)
  const cleanTitle = (meta.projectTitle || "FLOWCAD PCB").toUpperCase().slice(0, 26);
  const footY = canvas.height - 1.55 * pxPerMm;
  const barH = 0.08 * pxPerMm;
  ctx.globalAlpha = 0.4;
  ctx.fillStyle = silkColor;
  ctx.fillRect(
    1.8 * pxPerMm,
    footY - 1.15 * pxPerMm,
    canvas.width - 3.6 * pxPerMm,
    Math.max(1, barH),
  );

  ctx.globalAlpha = 0.9;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(0.76 * pxPerMm)}px 'JetBrains Mono', ui-monospace, monospace`;
  ctx.fillText(cleanTitle, 1.9 * pxPerMm, footY);

  ctx.textAlign = "right";
  ctx.globalAlpha = 0.78;
  ctx.font = `500 ${Math.round(0.62 * pxPerMm)}px 'JetBrains Mono', ui-monospace, monospace`;
  const specLine = `${bwMm.toFixed(1)}×${bhMm.toFixed(1)}MM · ${layers}L FR-4 · ${thicknessMm.toFixed(1)}MM · ${parts.length}P · ${meta.netCount}N${meta.confidence > 0 ? ` · ${meta.status} ${meta.confidence}%` : ""}`;
  ctx.fillText(specLine, canvas.width - 1.9 * pxPerMm, footY);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

/**
 * Factory-grade Bottom Silkscreen (`B.SilkS`): FlowCAD watermark emblem,
 * project nameplate, complete PCB specification table, verification badge,
 * and manufacturing barcode (reads upright when orbiting under the board!).
 */
function buildBottomSilkscreenTexture(
  bwMm: number,
  bhMm: number,
  cornerRadiusMm: number,
  parts: Part[],
  layers: number,
  silkColor: string,
  thicknessMm: number,
  meta: SilkscreenBoardMeta,
): THREE.CanvasTexture {
  const pxPerMm = Math.min(24, Math.max(16, 1800 / Math.max(bwMm, bhMm, 20)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(512, Math.round(bwMm * pxPerMm));
  canvas.height = Math.max(512, Math.round(bhMm * pxPerMm));
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  // Double engineering perimeter frame
  const inset = 0.9 * pxPerMm;
  const r = Math.max(0.5, cornerRadiusMm - 0.6) * pxPerMm;
  ctx.strokeStyle = silkColor;
  ctx.globalAlpha = 0.65;
  ctx.lineWidth = Math.max(2, 0.14 * pxPerMm);
  ctx.beginPath();
  ctx.roundRect(inset, inset, canvas.width - inset * 2, canvas.height - inset * 2, r);
  ctx.stroke();

  // Giant subtle diagonal FlowCAD watermark across the back surface
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(-0.24);
  ctx.globalAlpha = 0.11;
  ctx.fillStyle = silkColor;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `800 ${Math.round(Math.min(bwMm, bhMm) * 0.24 * pxPerMm)}px 'Inter', ui-sans-serif, sans-serif`;
  ctx.fillText("FlowCAD", 0, 0);
  ctx.restore();

  // Centered brand header & nameplate
  const cx = canvas.width / 2;
  const topY = canvas.height * 0.22;
  const logoSz = Math.round(Math.min(bwMm, bhMm) * 0.095 * pxPerMm);
  ctx.globalAlpha = 0.92;
  drawFlowCadMark(ctx, cx - logoSz * 3.1, topY - logoSz * 0.5, logoSz, silkColor);
  ctx.fillStyle = silkColor;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.font = `700 ${Math.round(logoSz * 0.95)}px 'JetBrains Mono', ui-monospace, monospace`;
  ctx.fillText("FlowCAD", cx - logoSz * 1.75, topY);

  ctx.textAlign = "center";
  ctx.globalAlpha = 0.62;
  ctx.font = `500 ${Math.round(0.62 * pxPerMm)}px 'JetBrains Mono', ui-monospace, monospace`;
  ctx.fillText("AI-GENERATED PRODUCTION PCB · IPC-2221 CLASS 2", cx, topY + logoSz * 0.92);

  // Project Title
  const cleanTitle = (meta.projectTitle || "FLOWCAD PCB DESIGN").toUpperCase().slice(0, 30);
  ctx.globalAlpha = 0.96;
  ctx.font = `700 ${Math.round(Math.min(1.55, bwMm * 0.032) * pxPerMm)}px 'Inter', ui-sans-serif, sans-serif`;
  ctx.fillText(cleanTitle, cx, canvas.height * 0.42);

  // Manufacturing specification grid box
  const boxW = canvas.width * 0.72;
  const boxH = canvas.height * 0.27;
  const bx = cx - boxW / 2;
  const by = canvas.height * 0.51;
  ctx.globalAlpha = 0.62;
  ctx.lineWidth = Math.max(1.5, 0.1 * pxPerMm);
  ctx.strokeRect(bx, by, boxW, boxH);
  // 2×2 dividers
  ctx.beginPath();
  ctx.moveTo(bx, by + boxH / 2);
  ctx.lineTo(bx + boxW, by + boxH / 2);
  ctx.moveTo(cx, by);
  ctx.lineTo(cx, by + boxH);
  ctx.stroke();

  const today = new Date().toISOString().slice(0, 10);
  const cells = [
    {
      x: bx + boxW * 0.25,
      y: by + boxH * 0.25,
      k: "DIMENSIONS · LAYERS",
      v: `${bwMm.toFixed(1)}×${bhMm.toFixed(1)}mm · ${layers}L`,
    },
    {
      x: bx + boxW * 0.75,
      y: by + boxH * 0.25,
      k: "SUBSTRATE · FINISH",
      v: `FR-4 ${thicknessMm.toFixed(1)}mm · ENIG`,
    },
    {
      x: bx + boxW * 0.25,
      y: by + boxH * 0.75,
      k: "BOM · CONNECTIVITY",
      v: `${parts.length} PARTS · ${meta.netCount} NETS`,
    },
    {
      x: bx + boxW * 0.75,
      y: by + boxH * 0.75,
      k: "VERIFICATION · REV",
      v: `${meta.status} ${meta.confidence > 0 ? `${meta.confidence}%` : ""} · R1.0`,
    },
  ];
  for (const cell of cells) {
    ctx.globalAlpha = 0.56;
    ctx.font = `600 ${Math.round(0.48 * pxPerMm)}px 'JetBrains Mono', ui-monospace, monospace`;
    ctx.fillText(cell.k, cell.x, cell.y - boxH * 0.11);
    ctx.globalAlpha = 0.94;
    ctx.font = `700 ${Math.round(0.66 * pxPerMm)}px 'JetBrains Mono', ui-monospace, monospace`;
    ctx.fillText(cell.v, cell.x, cell.y + boxH * 0.1);
  }

  // Mini PCB trace barcode & date stamp at bottom
  const barW = boxW * 0.42;
  const barX = cx - barW / 2;
  const barY = canvas.height * 0.84;
  ctx.globalAlpha = 0.72;
  const bars = 28;
  for (let i = 0; i < bars; i++) {
    const w = ((i * 7 + cleanTitle.length * 3) % 3 === 0 ? 2.1 : 1.0) * (barW / (bars * 1.9));
    ctx.fillRect(barX + (i / bars) * barW, barY, w, 1.3 * pxPerMm);
  }
  ctx.globalAlpha = 0.7;
  ctx.font = `600 ${Math.round(0.55 * pxPerMm)}px 'JetBrains Mono', ui-monospace, monospace`;
  ctx.fillText(`FLOWCAD.AI · 1 OZ CU · ${today}`, cx, canvas.height * 0.915);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeDimensionLabel(text: string, isDark: boolean, scaleHint = 2.8): THREE.Sprite {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = isDark ? "rgba(15, 22, 35, 0.9)" : "rgba(202, 213, 226, 0.94)";
  ctx.fillRect(14, 10, 228, 44);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = isDark ? "#e2e8f0" : "#1e293b";
  ctx.font = "600 28px 'Inter', ui-sans-serif, system-ui, sans-serif";
  ctx.fillText(text, 128, 32);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true });
  const sprite = new THREE.Sprite(mat);
  sprite.name = "pcb_dimension_label";
  sprite.renderOrder = 999;
  sprite.scale.set(scaleHint * 4, scaleHint, 1);
  return sprite;
}

function buildDimensionOverlay(
  bwMm: number,
  bhMm: number,
  thicknessMm: number,
  isDark: boolean,
): THREE.Group {
  const g = new THREE.Group();
  g.name = "pcb_dimensions_overlay";
  const halfW = bwMm / 2;
  const halfH = bhMm / 2;
  const yBase = thicknessMm / 2;
  const maxSide = Math.max(bwMm, bhMm);
  const offset = Math.max(4.2, Math.min(7.5, maxSide * 0.1));
  const labelH = Math.max(2.1, Math.min(3.0, maxSide * 0.052));
  const tick = 0.85;

  const lineMat = new THREE.LineBasicMaterial({
    color: isDark ? 0x94a3b8 : 0x334155,
    depthTest: false,
    transparent: true,
    opacity: 0.78,
  });

  const addLine = (pts: THREE.Vector3[]) => {
    const ln = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), lineMat);
    ln.renderOrder = 998;
    g.add(ln);
  };

  // Width
  const zDim = halfH + offset;
  addLine([
    new THREE.Vector3(-halfW, yBase, halfH + 0.5),
    new THREE.Vector3(-halfW, yBase, zDim + tick),
  ]);
  addLine([
    new THREE.Vector3(halfW, yBase, halfH + 0.5),
    new THREE.Vector3(halfW, yBase, zDim + tick),
  ]);
  addLine([new THREE.Vector3(-halfW, yBase, zDim), new THREE.Vector3(halfW, yBase, zDim)]);
  addLine([
    new THREE.Vector3(-halfW - tick * 0.5, yBase, zDim + tick * 0.5),
    new THREE.Vector3(-halfW + tick * 0.5, yBase, zDim - tick * 0.5),
  ]);
  addLine([
    new THREE.Vector3(halfW - tick * 0.5, yBase, zDim + tick * 0.5),
    new THREE.Vector3(halfW + tick * 0.5, yBase, zDim - tick * 0.5),
  ]);
  const wLabel = makeDimensionLabel(`${bwMm.toFixed(1)}mm`, isDark, labelH);
  wLabel.position.set(0, yBase + 0.3, zDim);
  g.add(wLabel);

  // Length
  const xDim = halfW + offset;
  addLine([
    new THREE.Vector3(halfW + 0.5, yBase, -halfH),
    new THREE.Vector3(xDim + tick, yBase, -halfH),
  ]);
  addLine([
    new THREE.Vector3(halfW + 0.5, yBase, halfH),
    new THREE.Vector3(xDim + tick, yBase, halfH),
  ]);
  addLine([new THREE.Vector3(xDim, yBase, -halfH), new THREE.Vector3(xDim, yBase, halfH)]);
  addLine([
    new THREE.Vector3(xDim - tick * 0.5, yBase, -halfH + tick * 0.5),
    new THREE.Vector3(xDim + tick * 0.5, yBase, -halfH - tick * 0.5),
  ]);
  addLine([
    new THREE.Vector3(xDim - tick * 0.5, yBase, halfH + tick * 0.5),
    new THREE.Vector3(xDim + tick * 0.5, yBase, halfH - tick * 0.5),
  ]);
  const hLabel = makeDimensionLabel(`${bhMm.toFixed(1)}mm`, isDark, labelH);
  hLabel.position.set(xDim, yBase + 0.3, 0);
  g.add(hLabel);

  // Thickness
  const tX = -halfW - 2.4;
  const tZ = halfH;
  addLine([
    new THREE.Vector3(-halfW - 0.4, -thicknessMm / 2, tZ),
    new THREE.Vector3(tX - 0.5, -thicknessMm / 2, tZ),
  ]);
  addLine([
    new THREE.Vector3(-halfW - 0.4, thicknessMm / 2, tZ),
    new THREE.Vector3(tX - 0.5, thicknessMm / 2, tZ),
  ]);
  addLine([
    new THREE.Vector3(tX, -thicknessMm / 2 - 1.0, tZ),
    new THREE.Vector3(tX, thicknessMm / 2 + 1.0, tZ),
  ]);
  const tLabel = makeDimensionLabel(`${thicknessMm.toFixed(1)}mm`, isDark, labelH * 0.85);
  tLabel.position.set(tX - 3.6, thicknessMm / 2 + 1.0, tZ);
  g.add(tLabel);

  return g;
}

/* ------------------------------------------------------------------ */
/* Procedural Manufacturing-Grade PCB Substrate                        */
/* ------------------------------------------------------------------ */

interface SubstrateResult {
  group: THREE.Group;
  cornerRadiusMm: number;
  holes: Array<{ x_mm: number; y_mm: number; drill_mm: number }>;
  thicknessMm: number;
  layerGroups: {
    fr4Core: THREE.Object3D[];
    soldermaskTop: THREE.Object3D[];
    soldermaskBot: THREE.Object3D[];
    copperTop: THREE.Object3D[];
    copperBot: THREE.Object3D[];
    padsTop: THREE.Object3D[];
    padsBot: THREE.Object3D[];
    vias: THREE.Object3D[];
    silkscreen: THREE.Object3D[];
  };
  silkPlane: THREE.Mesh;
  bottomSilkPlane: THREE.Mesh;
}

function buildProceduralPcbSubstrate(
  layout: LayoutData | null,
  board: { w: number; h: number },
  parts: Part[],
  mats: PcbMaterialLibrary,
  maskKey: SolderMaskColor,
  silkMeta: SilkscreenBoardMeta,
): SubstrateResult {
  const boardGroup = new THREE.Group();
  boardGroup.name = "procedural_pcb_board";

  const bwMm = layout?.board_w_mm || board.w || 60;
  const bhMm = layout?.board_h_mm || board.h || 45;
  const bw = bwMm / 1000;
  const bh = bhMm / 1000;
  const thicknessMm = 1.0;
  const coreThk = 0.00092;
  const maskThk = 0.00004;
  const totalThk = coreThk + maskThk * 2;
  const cornerRadiusMm = Math.min(2.0, Math.min(bwMm, bhMm) * 0.1);
  const cornerRadius = cornerRadiusMm / 1000;

  const minSide = Math.min(bwMm, bhMm);
  const targetDrill = minSide < 42 ? 1.6 : minSide < 68 ? 2.0 : 2.8;
  const edgeSetback = minSide < 42 ? 2.8 : minSide < 68 ? 3.4 : 4.0;
  const rawHoles =
    layout?.mounting_holes && layout.mounting_holes.length > 0
      ? layout.mounting_holes
      : [
          { x_mm: edgeSetback, y_mm: edgeSetback, drill_mm: targetDrill },
          { x_mm: bwMm - edgeSetback, y_mm: edgeSetback, drill_mm: targetDrill },
          { x_mm: edgeSetback, y_mm: bhMm - edgeSetback, drill_mm: targetDrill },
          { x_mm: bwMm - edgeSetback, y_mm: bhMm - edgeSetback, drill_mm: targetDrill },
        ];
  const holes = rawHoles.map((mh) => ({
    x_mm: Math.min(Math.max(mh.x_mm, edgeSetback), bwMm - edgeSetback),
    y_mm: Math.min(Math.max(mh.y_mm, edgeSetback), bhMm - edgeSetback),
    drill_mm: Math.min(mh.drill_mm || targetDrill, targetDrill),
  }));

  const boardShape = createBoardShape(bw, bh, cornerRadius, holes);
  const palette = SOLDER_MASK_PALETTES[maskKey];

  const layerGroups: SubstrateResult["layerGroups"] = {
    fr4Core: [],
    soldermaskTop: [],
    soldermaskBot: [],
    copperTop: [],
    copperBot: [],
    padsTop: [],
    padsBot: [],
    vias: [],
    silkscreen: [],
  };

  const extrudeIntoXZ = (depth: number, yBottom: number, mat: THREE.Material, name: string) => {
    const geo = new THREE.ExtrudeGeometry(boardShape, {
      depth,
      bevelEnabled: false,
      curveSegments: 20,
    });
    // Normalize UVs into meters-scaled space for realistic woven FR-4 texture tiling
    const uv = geo.attributes["uv"];
    if (uv) {
      for (let i = 0; i < uv.count; i++) {
        uv.setXY(i, uv.getX(i) * 40, uv.getY(i) * 40);
      }
      uv.needsUpdate = true;
    }
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    mesh.rotation.x = Math.PI / 2;
    mesh.position.y = yBottom + depth;
    mesh.userData["baseY"] = mesh.position.y;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  };

  // 1. Woven FR-4 fiberglass core
  const fr4Mesh = extrudeIntoXZ(coreThk, maskThk, mats.fr4Mat, "fr4_fiberglass_core");
  boardGroup.add(fr4Mesh);
  layerGroups.fr4Core.push(fr4Mesh);

  // 2. Top & bottom satin/matte soldermask layers with clearcoat
  const maskMatTop = new THREE.MeshPhysicalMaterial({
    color: palette.threeColor,
    roughness: palette.roughness,
    metalness: palette.metalness,
    clearcoat: palette.clearcoat,
    clearcoatRoughness: palette.clearcoatRoughness,
  });
  const maskMatBot = maskMatTop.clone();
  const topMask = extrudeIntoXZ(maskThk, maskThk + coreThk, maskMatTop, "pcb_soldermask_top");
  const botMask = extrudeIntoXZ(maskThk, 0, maskMatBot, "pcb_soldermask_bot");
  boardGroup.add(topMask, botMask);
  layerGroups.soldermaskTop.push(topMask);
  layerGroups.soldermaskBot.push(botMask);

  // 3. Under-mask copper traces (1 oz = 35 µm)
  if (layout?.routing && layout.routing.length > 0) {
    const traceMat = new THREE.MeshPhysicalMaterial({
      color: palette.traceColor,
      metalness: 0.2,
      roughness: 0.28,
      clearcoat: palette.clearcoat,
      clearcoatRoughness: palette.clearcoatRoughness,
    });
    for (const seg of layout.routing) {
      const dx = (seg.x2_mm - seg.x1_mm) / 1000;
      const dz = (seg.y2_mm - seg.y1_mm) / 1000;
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const w = Math.max(0.00038, (seg.width_mm || 0.35) / 1000);
      const track = new THREE.Mesh(new THREE.BoxGeometry(len + w * 0.65, 0.00005, w), traceMat);
      track.name = "copper_track";
      const isBottom = seg.layer === "B.Cu";
      const py = isBottom ? -0.000035 : totalThk + 0.000035;
      track.position.set((seg.x1_mm + seg.x2_mm) / 2000, py, (seg.y1_mm + seg.y2_mm) / 2000);
      track.userData["baseY"] = py;
      track.rotation.y = -Math.atan2(dz, dx);
      boardGroup.add(track);
      (isBottom ? layerGroups.copperBot : layerGroups.copperTop).push(track);
    }
  }

  // 4. Reflective HASL solder pads
  if (layout?.pads && layout.pads.length > 0) {
    for (const pad of layout.pads) {
      const pw = Math.max(0.00035, (pad.w_mm || 0.6) / 1000);
      const ph = Math.max(0.00035, (pad.h_mm || 0.6) / 1000);
      const padMesh = new THREE.Mesh(new THREE.BoxGeometry(pw, 0.000042, ph), mats.haslSolderMat);
      padMesh.name = "pcb_pad";
      const isBottom = pad.layer === "B.Cu";
      const py = isBottom ? -0.00006 : totalThk + 0.00006;
      padMesh.position.set(pad.x_mm / 1000, py, pad.y_mm / 1000);
      padMesh.userData["baseY"] = py;
      boardGroup.add(padMesh);
      (isBottom ? layerGroups.padsBot : layerGroups.padsTop).push(padMesh);
    }
  }

  // 5. Plated vias (ENIG gold annular ring + dark drilled bore)
  if (layout?.vias && layout.vias.length > 0) {
    for (const via of layout.vias) {
      const rOuter = Math.max(0.0003, (via.outer_mm || 0.6) / 2000);
      const rDrill = Math.max(0.00015, (via.drill_mm || 0.3) / 2000);
      const viaMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(rOuter, rOuter, totalThk + 0.00005, 16),
        mats.enigGoldMat,
      );
      viaMesh.name = "pcb_via";
      viaMesh.position.set(via.x_mm / 1000, totalThk / 2, via.y_mm / 1000);
      viaMesh.userData["baseY"] = totalThk / 2;
      boardGroup.add(viaMesh);
      layerGroups.vias.push(viaMesh);

      const boreMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(rDrill, rDrill, totalThk + 0.00007, 14),
        mats.darkBoreMat,
      );
      boreMesh.name = "via_drill_bore";
      boreMesh.position.set(via.x_mm / 1000, totalThk / 2, via.y_mm / 1000);
      boreMesh.userData["baseY"] = totalThk / 2;
      boardGroup.add(boreMesh);
      layerGroups.vias.push(boreMesh);
    }
  }

  // 6. Hollow ENIG gold plated mounting holes
  for (const mh of holes) {
    const rDrill = Math.max(0.00045, (mh.drill_mm || targetDrill) / 2000);
    const rRing = rDrill * 1.28;
    const ringGeo = new THREE.RingGeometry(rDrill, rRing, 32);

    const topRing = new THREE.Mesh(ringGeo, mats.enigGoldMat);
    topRing.name = "mounting_ring_gold";
    topRing.rotation.x = -Math.PI / 2;
    topRing.position.set(mh.x_mm / 1000, totalThk + 0.000025, mh.y_mm / 1000);
    topRing.userData["baseY"] = topRing.position.y;
    boardGroup.add(topRing);
    layerGroups.soldermaskTop.push(topRing);

    const botRing = new THREE.Mesh(ringGeo, mats.enigGoldMat);
    botRing.name = "mounting_ring_gold";
    botRing.rotation.x = Math.PI / 2;
    botRing.position.set(mh.x_mm / 1000, -0.000025, mh.y_mm / 1000);
    botRing.userData["baseY"] = botRing.position.y;
    boardGroup.add(botRing);
    layerGroups.soldermaskBot.push(botRing);

    const wall = new THREE.Mesh(
      new THREE.CylinderGeometry(rDrill, rDrill, totalThk, 32, 1, true),
      mats.enigGoldMat,
    );
    wall.name = "mounting_hole_barrel";
    wall.position.set(mh.x_mm / 1000, totalThk / 2, mh.y_mm / 1000);
    wall.userData["baseY"] = totalThk / 2;
    boardGroup.add(wall);
    layerGroups.fr4Core.push(wall);
  }

  // 7. High-DPI Top Silkscreen overlay (all names, pin-1, keepouts, FlowCAD mark, legend)
  const silkTex = buildSilkscreenTexture(
    bwMm,
    bhMm,
    cornerRadiusMm,
    parts,
    layout?.layers ?? 2,
    palette.silkColor,
    thicknessMm,
    silkMeta,
  );
  const silkMat = new THREE.MeshBasicMaterial({
    map: silkTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const silkPlane = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), silkMat);
  silkPlane.name = "pcb_silkscreen_overlay";
  silkPlane.rotation.x = -Math.PI / 2;
  silkPlane.position.set(bw / 2, totalThk + 0.00009, bh / 2);
  silkPlane.userData["baseY"] = silkPlane.position.y;
  boardGroup.add(silkPlane);
  layerGroups.silkscreen.push(silkPlane);

  // 8. Factory Bottom Silkscreen overlay (FlowCAD watermark + PCB specs nameplate)
  const botSilkTex = buildBottomSilkscreenTexture(
    bwMm,
    bhMm,
    cornerRadiusMm,
    parts,
    layout?.layers ?? 2,
    palette.silkColor,
    thicknessMm,
    silkMeta,
  );
  const botSilkMat = new THREE.MeshBasicMaterial({
    map: botSilkTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const bottomSilkPlane = new THREE.Mesh(new THREE.PlaneGeometry(bw, bh), botSilkMat);
  bottomSilkPlane.name = "pcb_bottom_silkscreen_overlay";
  bottomSilkPlane.rotation.x = Math.PI / 2;
  bottomSilkPlane.position.set(bw / 2, -0.00009, bh / 2);
  bottomSilkPlane.userData["baseY"] = bottomSilkPlane.position.y;
  bottomSilkPlane.userData["isBottom"] = true;
  boardGroup.add(bottomSilkPlane);
  layerGroups.silkscreen.push(bottomSilkPlane);

  return {
    group: boardGroup,
    cornerRadiusMm,
    holes,
    thicknessMm,
    layerGroups,
    silkPlane,
    bottomSilkPlane,
  };
}

/* ------------------------------------------------------------------ */
/* Status Overlays                                                     */
/* ------------------------------------------------------------------ */

function LoadingOverlay({ message }: { message: string }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background/85 backdrop-blur-sm">
      <div className="relative">
        <Loader2 className="size-9 animate-spin text-teal" />
        <div className="absolute inset-0 animate-pulse rounded-full bg-teal/20 blur-xl" />
      </div>
      <div className="flex flex-col items-center gap-1.5 px-4 text-center">
        <span className="font-mono text-[12px] font-semibold tracking-wider text-teal uppercase">
          {message}
        </span>
        <span className="max-w-sm font-mono text-[11px] text-muted-foreground">
          Building studio PBR environment, woven FR-4 stackup, copper traces, and footprint-aware 3D
          models…
        </span>
      </div>
    </div>
  );
}

function UnavailableOverlay({ message }: { message: string }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-background p-4">
      <div className="glass-panel flex max-w-md flex-col items-center gap-3 rounded-2xl p-8 text-center">
        <div className="flex size-12 items-center justify-center rounded-full border border-border bg-panel">
          <AlertTriangle className="size-6 text-warn" />
        </div>
        <span className="font-mono text-[13px] font-semibold text-foreground">
          3D PCB Model Not Yet Generated
        </span>
        <span className="font-mono text-[11px] leading-relaxed text-muted-foreground">
          {message}
        </span>
      </div>
    </div>
  );
}

function ErrorOverlay({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-background p-4">
      <div className="flex max-w-md flex-col items-center gap-3 rounded-2xl border border-destructive/40 bg-destructive/5 p-8 text-center shadow-sm">
        <AlertTriangle className="size-8 text-destructive" />
        <span className="font-mono text-[13px] font-semibold text-destructive">
          3D Model Render Error
        </span>
        <span className="font-mono text-[11px] leading-relaxed text-destructive/80">{message}</span>
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-1.5 font-mono text-[11px] text-destructive transition-colors hover:bg-destructive/20"
        >
          Retry 3D Load
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main Photorealistic 3D PCB Viewer                                   */
/* ------------------------------------------------------------------ */

export function ThreeDView() {
  const d = useDesign();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Three.js core refs
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const matsRef = useRef<PcbMaterialLibrary | null>(null);
  const modelRef = useRef<THREE.Group | null>(null);
  const dimOverlayRef = useRef<THREE.Group | null>(null);
  const benchShadowRef = useRef<THREE.Mesh | null>(null);
  const layerGroupsRef = useRef<SubstrateResult["layerGroups"] | null>(null);
  const silkPlaneRef = useRef<THREE.Mesh | null>(null);
  const bottomSilkPlaneRef = useRef<THREE.Mesh | null>(null);
  const silkMetaRef = useRef<SilkscreenBoardMeta>({
    projectTitle: "FlowCAD PCB",
    netCount: 0,
    confidence: 0,
    status: "PASS",
  });
  silkMetaRef.current = {
    projectTitle: d.meta.title || "FlowCAD PCB",
    netCount: Object.keys(d.layout?.net_index ?? {}).length || d.nets.length,
    confidence: d.confidence || 0,
    status: d.checks.some((c) => c.status === "FAIL")
      ? "FAIL"
      : d.checks.some((c) => c.status === "WARNING")
        ? "WARN"
        : "PASS",
    keepouts: d.layout?.keepouts ?? [],
  };
  const componentMapRef = useRef<Map<string, THREE.Group>>(new Map());
  const specsMapRef = useRef<Map<string, ComponentModelSpec>>(new Map());
  const selectHaloRef = useRef<THREE.BoxHelper | null>(null);
  const hoverHaloRef = useRef<THREE.BoxHelper | null>(null);
  const boardDimsRef = useRef<{
    w: number;
    h: number;
    thickness: number;
    cornerRadius: number;
    layers: number;
    maxDim: number;
  } | null>(null);
  const hoveredRefLatest = useRef<string | null>(null);
  const isOrbitingRef = useRef<boolean>(false);
  const animFrameRef = useRef<number>(0);

  // Smooth camera transition ref
  const camAnimRef = useRef<{
    active: boolean;
    targetPos: THREE.Vector3;
    targetUp: THREE.Vector3;
    targetLook: THREE.Vector3;
  }>({
    active: false,
    targetPos: new THREE.Vector3(),
    targetUp: new THREE.Vector3(0, 1, 0),
    targetLook: new THREE.Vector3(),
  });

  // UI state
  const [loadState, setLoadState] = useState<LoadState>("idle");
  const [loadMessage, setLoadMessage] = useState("Loading 3D PCB Model");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [solderMaskColor, setSolderMaskColor] = useState<SolderMaskColor>("green");
  const solderMaskRef = useRef<SolderMaskColor>("green");
  solderMaskRef.current = solderMaskColor;

  const [showDimensions, setShowDimensions] = useState(true);
  const showDimensionsRef = useRef(true);
  showDimensionsRef.current = showDimensions;

  const [autoRotate, setAutoRotate] = useState(false);
  const [wireframe, setWireframe] = useState(false);
  const [explode, setExplode] = useState(0); // 0..100
  const [showLayersPanel, setShowLayersPanel] = useState(false);
  const [layers, setLayers] = useState<LayerVisibility>(DEFAULT_LAYERS);
  const [componentCount, setComponentCount] = useState(0);
  const [approxCount, setApproxCount] = useState(0);
  const [stepLoadedCount, setStepLoadedCount] = useState(0);
  const stepTokenRef = useRef(0);
  const glbTokenRef = useRef(0);
  const [hoveredRef, setHoveredRef] = useState<string | null>(null);
  const [selectedSpec, setSelectedSpec] = useState<ComponentModelSpec | null>(null);
  const [customModelNotice, setCustomModelNotice] = useState<string | null>(null);

  const [boardDimensions, setBoardDimensions] = useState<{
    w: number;
    h: number;
    thickness: number;
    cornerRadius: number;
    layers: number;
    maxDim: number;
  } | null>(null);

  // ── Apply solder mask color & silkscreen polarity live (stable ref, zero GLB reload!) ──
  const applyMaterialTuning = useCallback(
    (colorKey: SolderMaskColor, rootGroup?: THREE.Group) => {
      const target = rootGroup ?? modelRef.current;
      if (!target) return;
      const palette = SOLDER_MASK_PALETTES[colorKey];

      target.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        const name = (child.name || "").toLowerCase();
        const mat = child.material as THREE.MeshStandardMaterial;
        if (!mat) return;

        if (
          name.includes("silkscreen") ||
          name.includes("fr4") ||
          name.includes("mounting_ring") ||
          name.includes("mounting_hole") ||
          name.includes("dimension") ||
          name.includes("via_drill") ||
          name.includes("contact_shadow") ||
          name.includes("laser_marking")
        ) {
          return;
        }

        const isPcbMask = name.includes("soldermask") || name.includes("substrate");
        if (isPcbMask) {
          if (!child.userData["_clonedMat"]) {
            child.material = mat.clone();
            child.userData["_clonedMat"] = true;
          }
          const maskMat = child.material as THREE.MeshPhysicalMaterial;
          maskMat.color.setHex(palette.threeColor);
          maskMat.roughness = palette.roughness;
          maskMat.metalness = palette.metalness;
          if ("clearcoat" in maskMat) {
            maskMat.clearcoat = palette.clearcoat;
            maskMat.clearcoatRoughness = palette.clearcoatRoughness;
          }
          maskMat.needsUpdate = true;
          return;
        }

        if (name.includes("copper") || name.includes("track")) {
          if (!child.userData["_clonedMat"]) {
            child.material = mat.clone();
            child.userData["_clonedMat"] = true;
          }
          const traceMat = child.material as THREE.MeshPhysicalMaterial;
          traceMat.color.setHex(palette.traceColor);
          traceMat.metalness = 0.2;
          traceMat.roughness = 0.28;
          if ("clearcoat" in traceMat) {
            traceMat.clearcoat = palette.clearcoat;
            traceMat.clearcoatRoughness = palette.clearcoatRoughness;
          }
          traceMat.needsUpdate = true;
        }
      });

      // Regenerate top + bottom silkscreen textures when switching to/from white mask so ink stays crisp
      const dims = boardDimsRef.current;
      if (silkPlaneRef.current && dims) {
        const oldMat = silkPlaneRef.current.material as THREE.MeshBasicMaterial;
        const oldMap = oldMat.map;
        oldMat.map = buildSilkscreenTexture(
          dims.w,
          dims.h,
          dims.cornerRadius,
          d.parts,
          dims.layers,
          palette.silkColor,
          dims.thickness,
          silkMetaRef.current,
        );
        oldMat.needsUpdate = true;
        oldMap?.dispose();
      }
      if (bottomSilkPlaneRef.current && dims) {
        const oldBotMat = bottomSilkPlaneRef.current.material as THREE.MeshBasicMaterial;
        const oldBotMap = oldBotMat.map;
        oldBotMat.map = buildBottomSilkscreenTexture(
          dims.w,
          dims.h,
          dims.cornerRadius,
          d.parts,
          dims.layers,
          palette.silkColor,
          dims.thickness,
          silkMetaRef.current,
        );
        oldBotMat.needsUpdate = true;
        oldBotMap?.dispose();
      }
    },
    [d.parts],
  );

  // ── Apply exploded view offsets smoothly ───────────────────────────
  const applyExplode = useCallback((pct: number) => {
    const f = pct / 100;
    const lg = layerGroupsRef.current;
    if (lg) {
      const shift = (objs: THREE.Object3D[], dy: number) => {
        for (const o of objs) {
          const base = (o.userData["baseY"] as number | undefined) ?? o.position.y;
          o.position.y = base + dy;
        }
      };
      shift(lg.soldermaskTop, f * 0.0045);
      shift(lg.copperTop, f * 0.0075);
      shift(lg.padsTop, f * 0.0095);
      shift(
        lg.silkscreen.filter((o) => !o.userData["isBottom"]),
        f * 0.0115,
      );
      shift(
        lg.silkscreen.filter((o) => Boolean(o.userData["isBottom"])),
        -f * 0.0115,
      );
      shift(lg.soldermaskBot, -f * 0.0045);
      shift(lg.copperBot, -f * 0.0075);
      shift(lg.padsBot, -f * 0.0095);
    }

    componentMapRef.current.forEach((grp) => {
      const base = (grp.userData["baseY"] as number | undefined) ?? grp.position.y;
      const isBot = grp.userData["layer"] === "B.Cu";
      grp.position.y = base + (isBot ? -f * 0.0165 : f * 0.0165);
    });
  }, []);

  // ── Apply layer visibility toggles ─────────────────────────────────
  const applyLayerVisibility = useCallback((vis: LayerVisibility) => {
    const lg = layerGroupsRef.current;
    if (lg) {
      for (const o of lg.fr4Core) o.visible = vis.fr4Core;
      for (const o of lg.soldermaskTop) o.visible = vis.soldermask;
      for (const o of lg.soldermaskBot) o.visible = vis.soldermask;
      for (const o of lg.copperTop) o.visible = vis.copper;
      for (const o of lg.copperBot) o.visible = vis.copper;
      for (const o of lg.padsTop) o.visible = vis.padsVias;
      for (const o of lg.padsBot) o.visible = vis.padsVias;
      for (const o of lg.vias) o.visible = vis.padsVias;
      for (const o of lg.silkscreen) o.visible = vis.silkscreen;
    }
    componentMapRef.current.forEach((grp) => {
      grp.visible = grp.userData["layer"] === "B.Cu" ? vis.bottomComponents : vis.topComponents;
    });
    if (benchShadowRef.current) {
      benchShadowRef.current.visible = vis.labShadow;
    }
  }, []);

  // ── Zero-lag component highlight halo (no per-hover material cloning!) ──
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (selectHaloRef.current) {
      scene.remove(selectHaloRef.current);
      selectHaloRef.current.dispose();
      selectHaloRef.current = null;
    }
    if (hoverHaloRef.current) {
      scene.remove(hoverHaloRef.current);
      hoverHaloRef.current.dispose();
      hoverHaloRef.current = null;
    }

    const selGrp = d.selected ? componentMapRef.current.get(d.selected) : undefined;
    if (selGrp) {
      const halo = new THREE.BoxHelper(selGrp, 0x14b8a6);
      halo.renderOrder = 990;
      scene.add(halo);
      selectHaloRef.current = halo;
    }

    const hovGrp =
      hoveredRef && hoveredRef !== d.selected ? componentMapRef.current.get(hoveredRef) : undefined;
    if (hovGrp) {
      const halo = new THREE.BoxHelper(hovGrp, 0x38bdf8);
      halo.renderOrder = 989;
      scene.add(halo);
      hoverHaloRef.current = halo;
    }

    if (d.selected) {
      setSelectedSpec(specsMapRef.current.get(d.selected) ?? null);
    } else {
      setSelectedSpec(null);
    }
  }, [d.selected, hoveredRef, explode]);

  useEffect(() => {
    applyExplode(explode);
  }, [explode, applyExplode]);

  useEffect(() => {
    applyLayerVisibility(layers);
  }, [layers, applyLayerVisibility]);

  // ── Initialise Three.js Studio Scene + HDRI RoomEnvironment ────────
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: false,
      powerPreference: "high-performance",
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    rendererRef.current = renderer;

    const mats = createPcbMaterialLibrary();
    matsRef.current = mats;

    const scene = new THREE.Scene();

    // Procedural Studio HDRI Environment (true reflections on gold, copper, solder, shield cans)
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.72;
    roomEnv.dispose();
    pmrem.dispose();

    const syncSceneBg = () => {
      const isDark = document.documentElement.classList.contains("dark");
      scene.background = new THREE.Color(isDark ? 0x0d131f : 0xcad5e2);
    };
    syncSceneBg();
    const themeObserver = new MutationObserver(syncSceneBg);
    themeObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["class"],
    });

    const camera = new THREE.PerspectiveCamera(38, 1, 0.5, 3000);
    camera.position.set(60, 70, 80);

    // Three-point + bottom lab lighting rig
    scene.add(new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 0.72));

    const keyLight = new THREE.DirectionalLight(0xfffaf0, 1.85);
    keyLight.position.set(70, 130, 85);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.near = 5;
    keyLight.shadow.camera.far = 600;
    const sc = 85;
    keyLight.shadow.camera.left = -sc;
    keyLight.shadow.camera.right = sc;
    keyLight.shadow.camera.top = sc;
    keyLight.shadow.camera.bottom = -sc;
    keyLight.shadow.bias = -0.0003;
    keyLight.shadow.radius = 2.5;
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.85);
    fillLight.position.set(-85, 65, -70);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x5eead4, 0.35);
    rimLight.position.set(0, 85, -110);
    scene.add(rimLight);

    const bottomLight = new THREE.DirectionalLight(0xffffff, 0.78);
    bottomLight.position.set(0, -90, 20);
    scene.add(bottomLight);

    // Soft studio bench contact shadow plane beneath the PCB
    const benchGeo = new THREE.PlaneGeometry(160, 160);
    const benchMat = new THREE.MeshBasicMaterial({
      map: mats.contactShadowTex,
      transparent: true,
      opacity: 0.38,
      depthWrite: false,
    });
    const benchShadow = new THREE.Mesh(benchGeo, benchMat);
    benchShadow.name = "lab_bench_contact_shadow";
    benchShadow.rotation.x = -Math.PI / 2;
    benchShadow.position.y = -4.2;
    scene.add(benchShadow);
    benchShadowRef.current = benchShadow;

    sceneRef.current = scene;
    cameraRef.current = camera;

    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 5;
    controls.maxDistance = 1000;
    controls.addEventListener("start", () => {
      camAnimRef.current.active = false;
      isOrbitingRef.current = true;
    });
    controls.addEventListener("end", () => {
      isOrbitingRef.current = false;
    });
    controlsRef.current = controls;

    // Raycasting pointer interactions (throttled & paused during orbit for silky 60fps!)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downPos = { x: 0, y: 0 };
    let hoverQueued = false;
    let lastMoveEvt: PointerEvent | null = null;

    const pickComponentRef = (e: PointerEvent): string | null => {
      const rect = canvas.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const groups = Array.from(componentMapRef.current.values()).filter((g) => g.visible);
      if (groups.length === 0) return null;
      const hits = raycaster.intersectObjects(groups, true);
      for (const h of hits) {
        let cur: THREE.Object3D | null = h.object;
        while (cur) {
          if (typeof cur.userData["pcbRef"] === "string") {
            return cur.userData["pcbRef"];
          }
          cur = cur.parent;
        }
      }
      return null;
    };

    const onPointerMove = (e: PointerEvent) => {
      if (isOrbitingRef.current) return;
      lastMoveEvt = e;
      if (hoverQueued) return;
      hoverQueued = true;
      window.requestAnimationFrame(() => {
        hoverQueued = false;
        if (!lastMoveEvt || isOrbitingRef.current) return;
        const ref = pickComponentRef(lastMoveEvt);
        if (ref !== hoveredRefLatest.current) {
          hoveredRefLatest.current = ref;
          setHoveredRef(ref);
          canvas.style.cursor = ref ? "pointer" : "grab";
        }
      });
    };

    const onPointerDown = (e: PointerEvent) => {
      downPos = { x: e.clientX, y: e.clientY };
    };

    const onPointerUp = (e: PointerEvent) => {
      if (Math.hypot(e.clientX - downPos.x, e.clientY - downPos.y) > 5) return;
      const ref = pickComponentRef(e);
      selectPart(ref);
    };

    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerup", onPointerUp);

    const ro = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = wrap;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    ro.observe(wrap);

    renderer.setSize(wrap.clientWidth, wrap.clientHeight, false);
    camera.aspect = Math.max(1, wrap.clientWidth) / Math.max(1, wrap.clientHeight);
    camera.updateProjectionMatrix();

    let running = true;
    const loop = () => {
      if (!running) return;
      animFrameRef.current = requestAnimationFrame(loop);
      if (camAnimRef.current.active) {
        camera.position.lerp(camAnimRef.current.targetPos, 0.14);
        camera.up.lerp(camAnimRef.current.targetUp, 0.14).normalize();
        controls.target.lerp(camAnimRef.current.targetLook, 0.14);
        if (camera.position.distanceTo(camAnimRef.current.targetPos) < 0.08) {
          camAnimRef.current.active = false;
        }
      }
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      running = false;
      cancelAnimationFrame(animFrameRef.current);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerup", onPointerUp);
      themeObserver.disconnect();
      ro.disconnect();
      controls.dispose();
      envTarget.dispose();
      mats.dispose();
      renderer.dispose();
      rendererRef.current = null;
      matsRef.current = null;
    };
  }, []);

  // ── Load KiCad GLB + Assemble Accurate Component Mapping ───────────
  const loadGlbModel = useCallback(
    (url: string) => {
      if (!sceneRef.current || !matsRef.current) return;
      const mats = matsRef.current;

      setLoadState("loading");
      setLoadMessage("Loading 3D PCB Assembly");
      setLoadError(null);
      setCustomModelNotice(null);

      if (modelRef.current) {
        sceneRef.current.remove(modelRef.current);
        modelRef.current = null;
      }
      if (dimOverlayRef.current) {
        sceneRef.current.remove(dimOverlayRef.current);
        dimOverlayRef.current = null;
      }
      componentMapRef.current.clear();
      specsMapRef.current.clear();
      layerGroupsRef.current = null;
      silkPlaneRef.current = null;

      const myGlbToken = ++glbTokenRef.current;
      stepTokenRef.current++; // cancel any in-flight STEP swaps from the previous board

      const loader = new GLTFLoader();
      void supabase.auth
        .getSession()
        .then(({ data }) => data.session?.access_token ?? null)
        .catch(() => null)
        .then((token) => {
          if (glbTokenRef.current !== myGlbToken) return;
          if (token) {
            loader.setRequestHeader({ Authorization: `Bearer ${token}` });
          }
          loader.load(
            url,
            (gltf) => {
              // Discard stale async load callbacks (prevents TWO overlapping PCBs/components in the scene!)
              if (glbTokenRef.current !== myGlbToken || !sceneRef.current || !matsRef.current)
                return;
              if (modelRef.current) {
                sceneRef.current.remove(modelRef.current);
                modelRef.current = null;
              }
              if (dimOverlayRef.current) {
                sceneRef.current.remove(dimOverlayRef.current);
                dimOverlayRef.current = null;
              }
              componentMapRef.current.clear();
              specsMapRef.current.clear();
              const model = gltf.scene;
              model.scale.set(1000, 1000, 1000);
              model.updateMatrixWorld(true);

              const glbRefs = new Set<string>();
              let hasGlbBoard = false;
              model.traverse((child) => {
                if (child instanceof THREE.Mesh) {
                  const nm = (child.name || "").toLowerCase();
                  if (
                    nm.includes("pcb") ||
                    nm.includes("board") ||
                    nm.includes("substrate") ||
                    nm.includes("soldermask")
                  ) {
                    hasGlbBoard = true;
                  }
                }
                const hasMesh =
                  child instanceof THREE.Mesh ||
                  child.children.some((c) => c instanceof THREE.Mesh);
                if (child.name && hasMesh) {
                  const clean = child.name.trim().toUpperCase();
                  if (
                    !clean.startsWith("=>") &&
                    !clean.includes("BOARD_") &&
                    !clean.includes("SCENE") &&
                    !clean.includes("ROOT")
                  ) {
                    glbRefs.add(clean);
                  }
                }
              });

              let procMeta: { cornerRadiusMm: number; thicknessMm: number } | null = null;
              if (!hasGlbBoard) {
                const built = buildProceduralPcbSubstrate(
                  d.layout,
                  d.board,
                  d.parts,
                  mats,
                  solderMaskRef.current,
                  silkMetaRef.current,
                );
                model.add(built.group);
                layerGroupsRef.current = built.layerGroups;
                silkPlaneRef.current = built.silkPlane;
                bottomSilkPlaneRef.current = built.bottomSilkPlane;
                procMeta = {
                  cornerRadiusMm: built.cornerRadiusMm,
                  thicknessMm: built.thicknessMm,
                };
              }

              const partsByRef = new Map<string, Part>();
              for (const p of d.parts) partsByRef.set(p.ref.toUpperCase(), p);

              const placements: PlacedComponent[] =
                d.layout?.placement && d.layout.placement.length > 0
                  ? d.layout.placement
                  : d.parts.map((p) => ({
                      ref: p.ref,
                      name: p.name,
                      footprint: p.pkg,
                      x_mm: p.px / 9,
                      y_mm: p.py / 9,
                      w_mm: p.pw / 9,
                      h_mm: p.ph / 9,
                      layer: p.side === "bottom" ? "B.Cu" : "F.Cu",
                      rotation: p.rotation ?? 0,
                    }));

              let approx = 0;
              const boardThkM = hasGlbBoard ? 0.0016 : 0.001;

              for (const comp of placements) {
                const refUp = comp.ref.toUpperCase();
                const part = partsByRef.get(refUp);
                const fromGlb = glbRefs.has(refUp);
                const isRot90Comp = Math.abs(Math.round((comp.rotation || 0) / 90)) % 2 === 1;
                const unrotComp: PlacedComponent = isRot90Comp
                  ? { ...comp, w_mm: comp.h_mm, h_mm: comp.w_mm }
                  : comp;
                const spec = resolveComponentSpec(
                  unrotComp,
                  part,
                  fromGlb ? "glb_scene" : "parametric_ipc",
                );
                specsMapRef.current.set(comp.ref, spec);

                if (!fromGlb) {
                  approx++;
                  const built = buildRealisticComponent(spec, mats);
                  const cx = hasGlbBoard ? comp.x_mm : comp.x_mm + (comp.w_mm || 0) / 2;
                  const cy = hasGlbBoard ? comp.y_mm : comp.y_mm + (comp.h_mm || 0) / 2;
                  const isBottom = comp.layer === "B.Cu";
                  const seatY = isBottom ? -0.00008 : boardThkM + 0.00008;

                  built.position.set(cx / 1000, seatY, cy / 1000);
                  built.rotation.y = (-comp.rotation * Math.PI) / 180;
                  if (isBottom) {
                    built.rotation.z = Math.PI;
                  }
                  built.userData["baseY"] = seatY;
                  built.userData["layer"] = comp.layer;
                  built.userData["pcbRef"] = comp.ref;
                  model.add(built);
                  componentMapRef.current.set(comp.ref, built);
                  glbRefs.add(refUp);
                }
              }

              model.updateMatrixWorld(true);

              const boardBox = new THREE.Box3();
              let foundBoard = false;
              model.traverse((child) => {
                if (child instanceof THREE.Mesh) {
                  child.castShadow = true;
                  child.receiveShadow = true;
                  const nm = (child.name || "").toLowerCase();
                  if (
                    nm.includes("pcb") ||
                    nm.includes("board") ||
                    nm.includes("substrate") ||
                    nm.includes("soldermask")
                  ) {
                    boardBox.expandByObject(child);
                    foundBoard = true;
                  }
                }
              });
              if (!foundBoard || boardBox.isEmpty()) boardBox.setFromObject(model);

              const boardCenter = new THREE.Vector3();
              boardBox.getCenter(boardCenter);
              const boardSize = new THREE.Vector3();
              boardBox.getSize(boardSize);
              model.position.set(-boardCenter.x, -boardCenter.y, -boardCenter.z);

              const trueW = d.layout?.board_w_mm || boardSize.x || d.board.w || 60;
              const trueH = d.layout?.board_h_mm || boardSize.z || d.board.h || 45;
              const trueThk =
                procMeta?.thicknessMm ??
                (boardSize.y > 0.4 && boardSize.y < 3.5 ? boardSize.y : 1.0);
              const maxDim = Math.max(trueW, trueH, 20);

              if (benchShadowRef.current) {
                benchShadowRef.current.scale.set(trueW / 90, trueH / 90, 1);
                benchShadowRef.current.position.y = -Math.max(4.5, maxDim * 0.12);
              }

              const nextDims = {
                w: trueW,
                h: trueH,
                thickness: trueThk,
                cornerRadius: procMeta?.cornerRadiusMm ?? 2.0,
                layers: d.layout?.layers ?? d.meta.layers ?? 2,
                maxDim,
              };
              boardDimsRef.current = nextDims;
              setBoardDimensions(nextDims);
              setComponentCount(placements.length);
              setApproxCount(approx);
              setStepLoadedCount(0);

              applyMaterialTuning(solderMaskRef.current, model);
              sceneRef.current.add(model);
              modelRef.current = model;

              // Progressive background swap: load official KiCad .step CAD models from backend!
              const myStepToken = ++stepTokenRef.current;
              if (API_BASE) {
                let loadedSteps = 0;
                const pendingSwaps = placements.filter((c) => componentMapRef.current.has(c.ref));
                void (async () => {
                  for (const comp of pendingSwaps) {
                    if (stepTokenRef.current !== myStepToken || modelRef.current !== model) break;
                    try {
                      const q = new URLSearchParams({
                        footprint: comp.footprint || "",
                        ref: comp.ref || "",
                        name: comp.name || "",
                      });
                      const r = await fetch(`${API_BASE}/models3d/resolve?${q.toString()}`);
                      if (!r.ok) continue;
                      const meta = (await r.json()) as {
                        found: boolean;
                        url?: string;
                        library?: string;
                        model?: string;
                        is_exact?: boolean;
                      };
                      if (!meta.found || !meta.url) continue;
                      const stepGroup = await loadStepModel(`${API_BASE}${meta.url}`, comp.ref);
                      if (
                        !stepGroup ||
                        stepTokenRef.current !== myStepToken ||
                        modelRef.current !== model
                      ) {
                        continue;
                      }
                      const oldGrp = componentMapRef.current.get(comp.ref);
                      if (!oldGrp) continue;

                      // Un-swap courtyard bounds when component is rotated 90°/270° so the
                      // unrotated STEP model fits its true local footprint axes (never squashed!).
                      const isRot90 = Math.abs(Math.round((comp.rotation || 0) / 90)) % 2 === 1;
                      const bboxWM = Math.max(0.0014, (comp.w_mm || 2.2) / 1000);
                      const bboxLM = Math.max(0.0012, (comp.h_mm || 1.6) / 1000);
                      const localTargetWM = isRot90 ? bboxLM : bboxWM;
                      const localTargetLM = isRot90 ? bboxWM : bboxLM;

                      const sBox = new THREE.Box3().setFromObject(stepGroup);
                      if (!sBox.isEmpty()) {
                        const sSize = new THREE.Vector3();
                        sBox.getSize(sSize);
                        const isExact = Boolean(meta.is_exact);
                        // Exact official KiCad models render at authentic 1:1 mm scale!
                        // Only gently clamp substitute models or runaway vertical heights.
                        const footprintAllowance = isExact ? 1.18 : 0.96;
                        const maxFootprintScale = Math.min(
                          1.0,
                          (localTargetWM * footprintAllowance) / Math.max(sSize.x, 1e-6),
                          (localTargetLM * footprintAllowance) / Math.max(sSize.z, 1e-6),
                        );
                        const maxAboveBoardM = (maxDim < 40 ? 4.2 : maxDim < 65 ? 6.5 : 8.5) / 1000;
                        const aboveBoardM = Math.max(0.0002, sBox.max.y);
                        const maxHeightScale = Math.min(1.0, maxAboveBoardM / aboveBoardM);
                        const fitScale = isExact
                          ? Math.min(1.0, maxHeightScale)
                          : Math.min(maxFootprintScale, maxHeightScale);

                        if (fitScale < 0.999) {
                          stepGroup.scale.setScalar(fitScale);
                          stepGroup.updateMatrixWorld(true);
                        }
                        // For SMD parts (non-THT datum), guarantee exact flush Y=0 pad contact
                        if (!stepGroup.userData["isThtDatum"]) {
                          const reBox = new THREE.Box3().setFromObject(stepGroup);
                          if (!reBox.isEmpty() && Math.abs(reBox.min.y) > 1e-6) {
                            const invScale = 1 / Math.max(fitScale, 1e-6);
                            stepGroup.children.forEach((ch) => {
                              ch.position.y -= reBox.min.y * invScale;
                            });
                          }
                        }
                      }

                      stepGroup.name = comp.ref;
                      stepGroup.userData["pcbRef"] = comp.ref;
                      stepGroup.userData["layer"] = oldGrp.userData["layer"];
                      stepGroup.userData["baseY"] = oldGrp.userData["baseY"];
                      stepGroup.position.copy(oldGrp.position);
                      stepGroup.rotation.copy(oldGrp.rotation);
                      stepGroup.visible = oldGrp.visible;

                      model.remove(oldGrp);
                      model.add(stepGroup);
                      componentMapRef.current.set(comp.ref, stepGroup);

                      const prevSpec = specsMapRef.current.get(comp.ref);
                      if (prevSpec) {
                        const updatedSpec: ComponentModelSpec = {
                          ...prevSpec,
                          modelSource: "kicad_step",
                          isApproximation: false,
                          sourceNote: `Official KiCad STEP: ${meta.library}/${meta.model}.step`,
                        };
                        specsMapRef.current.set(comp.ref, updatedSpec);
                        setSelectedSpec((curr) => (curr?.ref === comp.ref ? updatedSpec : curr));
                      }
                      loadedSteps++;
                      setStepLoadedCount(loadedSteps);
                      setApproxCount((prev) => Math.max(0, prev - 1));
                    } catch {
                      // Keep crisp parametric fallback for this component if STEP fails
                    }
                  }
                })();
              }

              const isDark = document.documentElement.classList.contains("dark");
              const dimOverlay = buildDimensionOverlay(trueW, trueH, trueThk, isDark);
              dimOverlay.visible = showDimensionsRef.current;
              sceneRef.current.add(dimOverlay);
              dimOverlayRef.current = dimOverlay;

              const cam = cameraRef.current;
              const ctrl = controlsRef.current;
              if (cam && ctrl) {
                const fovRad = (cam.fov * Math.PI) / 180;
                const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.56;
                cam.up.set(0, 1, 0);
                cam.position.set(dist * 0.7, dist * 0.9, dist * 0.72);
                cam.lookAt(0, 0, 0);
                ctrl.target.set(0, 0, 0);
                ctrl.minDistance = maxDim * 0.15;
                ctrl.maxDistance = maxDim * 8.0;
                ctrl.update();
              }

              setExplode(0);
              setLoadState("ready");
            },
            (progress) => {
              if (glbTokenRef.current !== myGlbToken) return;
              if (progress.total > 0) {
                setLoadMessage(
                  `Loading 3D PCB · ${Math.round((progress.loaded / progress.total) * 100)}%`,
                );
              }
            },
            () => {
              if (glbTokenRef.current !== myGlbToken) return;
              setLoadState("error");
              setLoadError(
                "Could not load 3D PCB model. The GLB file may still be generating or unreachable.",
              );
            },
          );
        });
    },
    [applyMaterialTuning, d.board, d.layout, d.meta.layers, d.parts],
  );

  useEffect(() => {
    if (d.glbUrl) {
      loadGlbModel(d.glbUrl);
    } else if (d.gen.active) {
      glbTokenRef.current++;
      stepTokenRef.current++;
      if (modelRef.current && sceneRef.current) {
        sceneRef.current.remove(modelRef.current);
        modelRef.current = null;
      }
      setLoadState("loading");
      setLoadMessage("Generating 3D PCB Assembly");
    } else {
      glbTokenRef.current++;
      stepTokenRef.current++;
      if (modelRef.current && sceneRef.current) {
        sceneRef.current.remove(modelRef.current);
        modelRef.current = null;
      }
      setLoadState("idle");
    }
  }, [d.glbUrl, d.gen.active, loadGlbModel]);

  // ── Import custom local GLB/GLTF/STEP model for the selected component ─
  const handleCustomModelFile = (file: File) => {
    if (!selectedSpec) return;
    const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
    const oldGroup = componentMapRef.current.get(selectedSpec.ref);
    if (!oldGroup || !modelRef.current) return;

    if (ext === "step" || ext === "stp") {
      setCustomModelNotice(`Parsing ${file.name} via OpenCASCADE WASM…`);
      void loadStepFile(file).then((stepGroup) => {
        if (!stepGroup || !modelRef.current) {
          setCustomModelNotice("Failed to parse STEP/STP file.");
          return;
        }
        stepGroup.name = selectedSpec.ref;
        stepGroup.userData["pcbRef"] = selectedSpec.ref;
        stepGroup.userData["layer"] = oldGroup.userData["layer"];
        stepGroup.userData["baseY"] = oldGroup.userData["baseY"];
        stepGroup.position.copy(oldGroup.position);
        stepGroup.rotation.copy(oldGroup.rotation);
        modelRef.current.remove(oldGroup);
        modelRef.current.add(stepGroup);
        componentMapRef.current.set(selectedSpec.ref, stepGroup);

        const updated: ComponentModelSpec = {
          ...selectedSpec,
          modelSource: "kicad_step",
          isApproximation: false,
          sourceNote: `Custom STEP model loaded (${file.name}).`,
        };
        specsMapRef.current.set(selectedSpec.ref, updated);
        setSelectedSpec(updated);
        setCustomModelNotice(`Loaded real STEP ${file.name} onto ${selectedSpec.ref}.`);
      });
      return;
    }
    if (ext !== "glb" && ext !== "gltf") {
      setCustomModelNotice("Please choose a .glb, .gltf, or .step/.stp file.");
      return;
    }

    const blobUrl = URL.createObjectURL(file);
    new GLTFLoader().load(
      blobUrl,
      (gltf) => {
        URL.revokeObjectURL(blobUrl);
        const imported = gltf.scene;
        const box = new THREE.Box3().setFromObject(imported);
        const size = new THREE.Vector3();
        box.getSize(size);
        const maxAxis = Math.max(size.x, size.z, 1e-6);
        const targetSpan =
          Math.max(selectedSpec.dimensionsMm.w, selectedSpec.dimensionsMm.l) / 1000;
        const scale = targetSpan / maxAxis;
        imported.scale.setScalar(scale);
        imported.updateMatrixWorld(true);
        const fittedBox = new THREE.Box3().setFromObject(imported);
        const center = new THREE.Vector3();
        fittedBox.getCenter(center);
        imported.position.set(-center.x, -fittedBox.min.y, -center.z);

        const wrapGroup = new THREE.Group();
        wrapGroup.name = selectedSpec.ref;
        wrapGroup.userData["pcbRef"] = selectedSpec.ref;
        wrapGroup.userData["layer"] = selectedSpec.layer;
        wrapGroup.userData["baseY"] = oldGroup.userData["baseY"];
        wrapGroup.position.copy(oldGroup.position);
        wrapGroup.rotation.copy(oldGroup.rotation);
        wrapGroup.add(imported);

        modelRef.current?.remove(oldGroup);
        modelRef.current?.add(wrapGroup);
        componentMapRef.current.set(selectedSpec.ref, wrapGroup);

        const updated: ComponentModelSpec = {
          ...selectedSpec,
          modelSource: "custom_glb",
          isApproximation: false,
          sourceNote: `Custom 3D model loaded (${file.name}), scaled to footprint envelope.`,
        };
        specsMapRef.current.set(selectedSpec.ref, updated);
        setSelectedSpec(updated);
        setCustomModelNotice(`Loaded ${file.name} onto ${selectedSpec.ref}.`);
      },
      undefined,
      () => {
        URL.revokeObjectURL(blobUrl);
        setCustomModelNotice("Failed to parse GLB/GLTF file.");
      },
    );
  };

  // ── Controls Handlers ──────────────────────────────────────────────
  const handleColorChange = (colorKey: SolderMaskColor) => {
    setSolderMaskColor(colorKey);
    applyMaterialTuning(colorKey);
  };

  const setCameraPreset = (preset: CameraPreset) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const maxDim = boardDimensions?.maxDim || 60;
    const fovRad = (cam.fov * Math.PI) / 180;
    const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.18;

    camAnimRef.current.targetLook.set(0, 0, 0);
    if (preset === "iso") {
      camAnimRef.current.targetUp.set(0, 1, 0);
      camAnimRef.current.targetPos.set(dist * 0.72, dist * 0.82, dist * 0.72);
    } else if (preset === "top") {
      camAnimRef.current.targetUp.set(0, 0, -1);
      camAnimRef.current.targetPos.set(0, dist * 1.35, 0.001);
    } else if (preset === "bottom") {
      camAnimRef.current.targetUp.set(0, 0, 1);
      camAnimRef.current.targetPos.set(0, -dist * 1.35, 0.001);
    } else if (preset === "front") {
      camAnimRef.current.targetUp.set(0, 1, 0);
      camAnimRef.current.targetPos.set(0, dist * 0.14, dist * 1.35);
    } else if (preset === "side") {
      camAnimRef.current.targetUp.set(0, 1, 0);
      camAnimRef.current.targetPos.set(dist * 1.35, dist * 0.14, 0);
    }
    camAnimRef.current.active = true;
  };

  const toggleAutoRotate = () => {
    const next = !autoRotate;
    setAutoRotate(next);
    if (controlsRef.current) {
      controlsRef.current.autoRotate = next;
      controlsRef.current.autoRotateSpeed = 2.2;
    }
  };

  const toggleDimensions = () => {
    const next = !showDimensions;
    setShowDimensions(next);
    if (dimOverlayRef.current) dimOverlayRef.current.visible = next;
  };

  const toggleWireframe = () => {
    const next = !wireframe;
    setWireframe(next);
    modelRef.current?.traverse((child) => {
      if (child instanceof THREE.Mesh && child.material) {
        (child.material as THREE.MeshStandardMaterial).wireframe = next;
      }
    });
  };

  const zoomBy = (factor: number) => {
    if (!cameraRef.current || !controlsRef.current) return;
    cameraRef.current.position.multiplyScalar(factor);
    controlsRef.current.update();
  };

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden bg-background">
      {/* ── Three.js Canvas ────────────────────────────────────────── */}
      <canvas
        ref={canvasRef}
        className={cn(
          "absolute inset-0 h-full w-full",
          loadState !== "ready" && "pointer-events-none opacity-0",
        )}
        style={{ touchAction: "none" }}
      />

      {/* Hidden custom 3D model picker */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".glb,.gltf,.step,.stp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleCustomModelFile(f);
          e.target.value = "";
        }}
      />

      {/* ── Status Overlays ────────────────────────────────────────── */}
      {loadState === "loading" && <LoadingOverlay message={loadMessage} />}
      {loadState === "idle" && (
        <UnavailableOverlay message="Generate or open a project to visualize the full 3D PCB assembly." />
      )}
      {loadState === "error" && (
        <ErrorOverlay
          message={loadError ?? "An error occurred while loading the 3D model."}
          onRetry={() => {
            if (d.glbUrl) loadGlbModel(d.glbUrl);
          }}
        />
      )}

      {/* ── Top HUD: Compact Single-Row Info Pills + Solder-Mask Picker ── */}
      {loadState === "ready" && (
        <div className="pointer-events-none absolute inset-x-3 top-2.5 z-20 flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="glass-panel flex items-center gap-1 rounded-lg px-2.5 py-1 font-mono text-[11px] font-semibold text-teal">
              <Sparkles className="size-3 text-teal" />
              3D PCB
            </span>
            {boardDimensions && (
              <span className="glass-panel rounded-lg px-2.5 py-1 font-mono text-[11px] font-medium text-foreground">
                {boardDimensions.w.toFixed(1)}×{boardDimensions.h.toFixed(1)}×
                {boardDimensions.thickness.toFixed(1)}mm · {boardDimensions.layers}L
              </span>
            )}
            {componentCount > 0 && (
              <span className="glass-panel flex items-center gap-1 rounded-lg px-2.5 py-1 font-mono text-[10.5px] text-foreground/85">
                <Cpu className="size-3 text-muted-foreground" />
                {componentCount}p
                {stepLoadedCount > 0 && (
                  <span className="rounded bg-emerald-500/18 px-1.5 py-0.5 text-[9.5px] font-semibold text-emerald-700 dark:text-emerald-400">
                    {stepLoadedCount} STEP
                  </span>
                )}
                {approxCount > 0 && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-700 dark:text-amber-400">
                    {approxCount} approx
                  </span>
                )}
              </span>
            )}
          </div>

          <div className="glass-panel pointer-events-auto flex items-center gap-1 rounded-xl px-1.5 py-1">
            {(Object.keys(SOLDER_MASK_PALETTES) as SolderMaskColor[]).map((key) => {
              const pal = SOLDER_MASK_PALETTES[key];
              const isSelected = solderMaskColor === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-label={`Set solder mask to ${pal.name}`}
                  aria-pressed={isSelected}
                  title={pal.name}
                  onClick={() => handleColorChange(key)}
                  className={cn(
                    "size-4.5 rounded-full border transition-all duration-150",
                    isSelected
                      ? "scale-110 border-teal ring-2 ring-teal/40"
                      : "border-border opacity-85 hover:scale-105 hover:opacity-100",
                  )}
                  style={{ backgroundColor: pal.hex }}
                />
              );
            })}
            <span className="mx-0.5 h-3.5 w-px bg-border" />
            <button
              type="button"
              onClick={() => setShowLayersPanel((s) => !s)}
              className={cn(
                "inline-flex items-center gap-1 rounded-lg px-1.5 py-0.5 font-mono text-[10.5px] font-medium transition-colors",
                showLayersPanel
                  ? "bg-teal/15 text-teal"
                  : "text-muted-foreground hover:text-foreground",
              )}
              title="Layer visibility & exploded stackup"
            >
              <SlidersHorizontal className="size-3.5" />
              <span className="hidden sm:inline">Layers</span>
            </button>
          </div>
        </div>
      )}

      {/* ── Collapsible Layers & Exploded View Drawer ──────────────── */}
      {loadState === "ready" && showLayersPanel && (
        <div className="glass-panel absolute top-16 right-3 z-20 max-h-[calc(100%-5rem)] w-[min(16rem,calc(100%-1.5rem))] overflow-y-auto rounded-2xl p-3.5 shadow-lg">
          <div className="flex items-center justify-between pb-2">
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-foreground">
              <Eye className="size-3.5 text-teal" />
              Layers & Stackup
            </span>
            <button
              type="button"
              onClick={() => setShowLayersPanel(false)}
              className="rounded p-0.5 text-muted-foreground hover:text-foreground"
              aria-label="Close layers panel"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="mb-3 border-y border-border/70 py-2.5">
            <div className="mb-1 flex items-center justify-between font-mono text-[10.5px]">
              <span className="text-muted-foreground">Exploded View</span>
              <span className="font-semibold text-teal">{explode}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={1}
              value={explode}
              onChange={(e) => setExplode(Number(e.target.value))}
              className="h-1.5 w-full cursor-pointer accent-teal-600"
              aria-label="Exploded view separation"
            />
          </div>

          <div className="space-y-1.5">
            {LAYER_LABELS.map(({ key, label }) => (
              <label
                key={key}
                className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1 font-mono text-[10.5px] text-foreground/90 transition-colors hover:bg-muted/40"
              >
                <span>{label}</span>
                <input
                  type="checkbox"
                  checked={layers[key]}
                  onChange={(e) => setLayers((prev) => ({ ...prev, [key]: e.target.checked }))}
                  className="size-3.5 accent-teal-600"
                />
              </label>
            ))}
          </div>
        </div>
      )}

      {/* ── Selected Component Inspector HUD (bottom-left) ─────────── */}
      {loadState === "ready" && selectedSpec && (
        <div className="glass-panel absolute bottom-12 left-3 z-20 max-h-[calc(100%-6rem)] w-[min(18rem,calc(100%-1.5rem))] overflow-y-auto rounded-2xl p-3.5 shadow-lg">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="flex items-center gap-1.5">
                <span className="rounded bg-teal/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-teal">
                  {selectedSpec.ref}
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {selectedSpec.layer} · {selectedSpec.rotation}°
                </span>
              </div>
              <p className="mt-1 font-sans text-[13px] font-semibold text-foreground">
                {selectedSpec.name}
              </p>
            </div>
            <button
              type="button"
              onClick={() => selectPart(null)}
              className="rounded p-0.5 text-muted-foreground hover:text-foreground"
              aria-label="Deselect component"
            >
              <X className="size-3.5" />
            </button>
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-x-2 gap-y-1.5 border-t border-border/70 pt-2.5 font-mono text-[10.5px]">
            <span className="text-muted-foreground">Manufacturer</span>
            <span className="truncate text-right text-foreground">
              {selectedSpec.manufacturer ?? "Not specified"}
            </span>
            <span className="text-muted-foreground">Part / MPN</span>
            <span className="truncate text-right text-foreground">
              {selectedSpec.mpn ?? (selectedSpec.value || "Not specified")}
            </span>
            <span className="text-muted-foreground">Package</span>
            <span className="truncate text-right text-foreground">{selectedSpec.packageCode}</span>
            <span className="text-muted-foreground">Dimensions</span>
            <span className="text-right text-foreground">
              {selectedSpec.dimensionsMm.w.toFixed(1)}×{selectedSpec.dimensionsMm.l.toFixed(1)}×
              {selectedSpec.dimensionsMm.h.toFixed(1)} mm
            </span>
            <span className="text-muted-foreground">Position</span>
            <span className="text-right text-foreground">
              {selectedSpec.x_mm.toFixed(1)}, {selectedSpec.y_mm.toFixed(1)} mm
            </span>
          </div>

          <div className="mt-2.5 rounded-lg border border-border/60 bg-background/50 px-2.5 py-1.5">
            <span
              className={cn(
                "font-mono text-[9.5px] font-semibold uppercase tracking-wider",
                selectedSpec.isApproximation
                  ? "text-amber-600 dark:text-amber-400"
                  : "text-emerald-600 dark:text-emerald-400",
              )}
            >
              {selectedSpec.modelSource === "kicad_step"
                ? "Official KiCad STEP"
                : selectedSpec.isApproximation
                  ? "Parametric Approximation"
                  : "Exact 3D Model"}
            </span>
            <p className="mt-0.5 font-mono text-[9.5px] leading-snug text-muted-foreground">
              {selectedSpec.sourceNote}
            </p>
          </div>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-2.5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-border bg-panel px-2.5 py-1.5 font-mono text-[10.5px] font-medium text-foreground transition-colors hover:border-teal/50 hover:text-teal"
          >
            <Upload className="size-3.5" />
            Attach Custom STEP / GLB Model
          </button>
          {customModelNotice && (
            <p className="mt-1.5 font-mono text-[9.5px] text-muted-foreground">
              {customModelNotice}
            </p>
          )}
        </div>
      )}

      {/* ── Bottom-Left Navigation Hint ────────────────────────────── */}
      {loadState === "ready" && (
        <div className="glass-panel pointer-events-none absolute bottom-3 left-3 z-20 hidden items-center gap-2 rounded-lg px-2.5 py-1 font-mono text-[10px] text-muted-foreground sm:flex">
          <Move3d className="size-3 text-teal" />
          <span>
            {hoveredRef
              ? `Click to inspect ${hoveredRef}`
              : "Drag: 360° orbit · Right-drag: pan · Scroll: zoom · Click part: inspect"}
          </span>
        </div>
      )}

      {/* ── Bottom-Right Camera Presets & Tools Toolbar (compact, no scrollbar!) ── */}
      {loadState === "ready" && (
        <div className="glass-panel no-scrollbar absolute right-2.5 bottom-2.5 z-20 flex max-h-[calc(100%-3.5rem)] flex-col gap-0.5 overflow-y-auto rounded-xl p-1">
          <CanvasBtn label="Top View (F.Cu)" onClick={() => setCameraPreset("top")}>
            <ArrowUp className="size-3.5" />
          </CanvasBtn>
          <CanvasBtn label="Bottom View (B.Cu)" onClick={() => setCameraPreset("bottom")}>
            <ArrowDown className="size-3.5" />
          </CanvasBtn>
          <CanvasBtn label="Front View" onClick={() => setCameraPreset("front")}>
            <ArrowRight className="size-3.5" />
          </CanvasBtn>
          <CanvasBtn label="Side Profile View" onClick={() => setCameraPreset("side")}>
            <ArrowLeft className="size-3.5" />
          </CanvasBtn>
          <CanvasBtn label="Isometric 3D View" onClick={() => setCameraPreset("iso")}>
            <Compass className="size-3.5" />
          </CanvasBtn>
          <div className="my-0.5 h-px bg-border" />
          <CanvasBtn
            label={autoRotate ? "Stop 360° rotation" : "Auto-rotate 360° turntable"}
            onClick={toggleAutoRotate}
          >
            {autoRotate ? <Pause className="size-3.5 text-teal" /> : <Play className="size-3.5" />}
          </CanvasBtn>
          <CanvasBtn label="Zoom in" onClick={() => zoomBy(0.82)}>
            <ZoomIn className="size-3.5" />
          </CanvasBtn>
          <CanvasBtn label="Zoom out" onClick={() => zoomBy(1.22)}>
            <ZoomOut className="size-3.5" />
          </CanvasBtn>
          <CanvasBtn
            label="Toggle Layers & Exploded View"
            active={showLayersPanel}
            onClick={() => setShowLayersPanel((s) => !s)}
          >
            <Layers className={cn("size-3.5", showLayersPanel && "text-teal")} />
          </CanvasBtn>
          <CanvasBtn
            label={showDimensions ? "Hide CAD dimensions" : "Show CAD dimensions"}
            active={showDimensions}
            onClick={toggleDimensions}
          >
            <Ruler className={cn("size-3.5", showDimensions && "text-teal")} />
          </CanvasBtn>
          <CanvasBtn label="Toggle wireframe" active={wireframe} onClick={toggleWireframe}>
            <Box className={cn("size-3.5", wireframe && "text-teal")} />
          </CanvasBtn>
          <CanvasBtn label="Reset camera" onClick={() => setCameraPreset("iso")}>
            <RotateCcw className="size-3.5" />
          </CanvasBtn>
        </div>
      )}
    </div>
  );
}
