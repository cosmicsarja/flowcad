import { useEffect, useRef, useState, useCallback } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import {
  RotateCcw,
  ZoomIn,
  ZoomOut,
  Box,
  AlertTriangle,
  Loader2,
  Move3d,
  Play,
  Pause,
  Layers,
  Sparkles,
  ArrowUp,
  ArrowDown,
  Compass,
  Cpu,
} from "lucide-react";
import { CanvasBtn } from "./CadCanvas";
import { useDesign } from "@/lib/design-store";
import { type LayoutData } from "@/lib/layout-types";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/* Solder-mask Color Palettes                                         */
/* ------------------------------------------------------------------ */

export type SolderMaskColor = "green" | "black" | "blue" | "red" | "purple";

interface MaskPalette {
  name: string;
  hex: string;
  threeColor: number;
  roughness: number;
  metalness: number;
}

const SOLDER_MASK_PALETTES: Record<SolderMaskColor, MaskPalette> = {
  green: {
    name: "Classic Green",
    hex: "#1A5336",
    threeColor: 0x1a5336,
    roughness: 0.35,
    metalness: 0.05,
  },
  black: {
    name: "Matte Black",
    hex: "#18181b",
    threeColor: 0x18181b,
    roughness: 0.55,
    metalness: 0.02,
  },
  blue: {
    name: "Royal Blue",
    hex: "#0F3D78",
    threeColor: 0x0f3d78,
    roughness: 0.35,
    metalness: 0.05,
  },
  red: {
    name: "Crimson Red",
    hex: "#8B1E1E",
    threeColor: 0x8b1e1e,
    roughness: 0.35,
    metalness: 0.05,
  },
  purple: {
    name: "Signature Purple",
    hex: "#4A154B",
    threeColor: 0x4a154b,
    roughness: 0.35,
    metalness: 0.05,
  },
};

/* ------------------------------------------------------------------ */
/* Three.js Studio Scene Helpers                                      */
/* ------------------------------------------------------------------ */

function buildScene(): {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  ambientLight: THREE.AmbientLight;
  hemisphereLight: THREE.HemisphereLight;
  keyLight: THREE.DirectionalLight;
  fillLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  bottomLight: THREE.DirectionalLight;
} {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xf4f6f9);

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 5000);
  camera.position.set(60, 70, 80);

  // Soft ambient & studio hemisphere lighting
  const ambientLight = new THREE.AmbientLight(0xffffff, 0.65);
  scene.add(ambientLight);

  const hemisphereLight = new THREE.HemisphereLight(0xffffff, 0xdce3ec, 0.85);
  scene.add(hemisphereLight);

  // Primary directional key light with soft shadows
  const keyLight = new THREE.DirectionalLight(0xffffff, 1.6);
  keyLight.position.set(80, 130, 90);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.width = 2048;
  keyLight.shadow.mapSize.height = 2048;
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 800;
  keyLight.shadow.bias = -0.0001;
  scene.add(keyLight);

  // Secondary fill light
  const fillLight = new THREE.DirectionalLight(0xdce7f5, 0.9);
  fillLight.position.set(-80, 70, -70);
  scene.add(fillLight);

  // Rim light for component silhouette highlights
  const rimLight = new THREE.DirectionalLight(0x4adfe3, 0.35);
  rimLight.position.set(0, 90, -100);
  scene.add(rimLight);

  // Dedicated bottom fill light — ensures bottom copper (B.Cu) and pads are clearly visible
  const bottomLight = new THREE.DirectionalLight(0xffffff, 0.7);
  bottomLight.position.set(0, -90, 0);
  scene.add(bottomLight);

  return {
    scene,
    camera,
    ambientLight,
    hemisphereLight,
    keyLight,
    fillLight,
    rimLight,
    bottomLight,
  };
}

/* ------------------------------------------------------------------ */
/* Realistic Dimensioned Fallback Component Factory (Req 9)            */
/* ------------------------------------------------------------------ */

function createFallbackComponent(comp: {
  ref: string;
  name: string;
  footprint: string;
  w_mm: number;
  h_mm: number;
}): THREE.Group {
  const group = new THREE.Group();
  group.name = comp.ref;

  const ref = comp.ref.toUpperCase();
  const name = (comp.name || "").toUpperCase();
  const fp = (comp.footprint || "").toUpperCase();

  // Dimensions in meters (since KiCad GLB scene uses 1 unit = 1m)
  const wm = Math.max(0.0012, (comp.w_mm || 2.0) / 1000);
  const hm = Math.max(0.0008, (comp.h_mm || 1.6) / 1000);

  if (ref.startsWith("R") || name.includes("RESISTOR")) {
    // ── Surface Mount Resistor ────────────────────────────
    const bodyHeight = 0.0006;
    const bodyGeo = new THREE.BoxGeometry(wm * 0.65, bodyHeight, hm * 0.9);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x1f1f23,
      roughness: 0.8,
      metalness: 0.1,
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = bodyHeight / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    // Silver tinned end-caps
    const capGeo = new THREE.BoxGeometry(wm * 0.18, bodyHeight * 1.05, hm * 0.95);
    const capMat = new THREE.MeshStandardMaterial({
      color: 0xd8dde4,
      metalness: 0.95,
      roughness: 0.2,
    });
    const cap1 = new THREE.Mesh(capGeo, capMat);
    cap1.position.set(-wm * 0.41, bodyHeight / 2, 0);
    cap1.castShadow = true;
    group.add(cap1);

    const cap2 = new THREE.Mesh(capGeo, capMat);
    cap2.position.set(wm * 0.41, bodyHeight / 2, 0);
    cap2.castShadow = true;
    group.add(cap2);
  } else if (ref.startsWith("C") || name.includes("CAP")) {
    // ── Capacitor ─────────────────────────────────────────
    const isTht = fp.includes("THT") || fp.includes("RADIAL") || wm > 0.006;
    if (isTht) {
      // Cylindrical aluminum can
      const radius = Math.min(wm, hm) * 0.45;
      const height = 0.008; // 8mm
      const canGeo = new THREE.CylinderGeometry(radius, radius, height, 24);
      const canMat = new THREE.MeshStandardMaterial({
        color: 0x1a2e3b,
        metalness: 0.8,
        roughness: 0.3,
      });
      const can = new THREE.Mesh(canGeo, canMat);
      can.position.y = height / 2;
      can.castShadow = true;
      group.add(can);

      // Silver top vent
      const topGeo = new THREE.CylinderGeometry(radius * 0.95, radius * 0.95, height * 0.05, 24);
      const topMat = new THREE.MeshStandardMaterial({
        color: 0xd0d5dc,
        metalness: 0.95,
        roughness: 0.15,
      });
      const top = new THREE.Mesh(topGeo, topMat);
      top.position.y = height + (height * 0.05) / 2;
      group.add(top);
    } else {
      // SMD Ceramic Cap (tan ceramic body)
      const bodyHeight = 0.0008;
      const bodyGeo = new THREE.BoxGeometry(wm * 0.65, bodyHeight, hm * 0.9);
      const bodyMat = new THREE.MeshStandardMaterial({
        color: 0x9b7a54,
        roughness: 0.5,
        metalness: 0.1,
      });
      const body = new THREE.Mesh(bodyGeo, bodyMat);
      body.position.y = bodyHeight / 2;
      body.castShadow = true;
      group.add(body);

      const capGeo = new THREE.BoxGeometry(wm * 0.18, bodyHeight * 1.05, hm * 0.95);
      const capMat = new THREE.MeshStandardMaterial({
        color: 0xd8dde4,
        metalness: 0.95,
        roughness: 0.2,
      });
      const cap1 = new THREE.Mesh(capGeo, capMat);
      cap1.position.set(-wm * 0.41, bodyHeight / 2, 0);
      group.add(cap1);

      const cap2 = new THREE.Mesh(capGeo, capMat);
      cap2.position.set(wm * 0.41, bodyHeight / 2, 0);
      group.add(cap2);
    }
  } else if (ref.startsWith("D") || ref.startsWith("LED") || name.includes("LED")) {
    // ── LED / Diode ───────────────────────────────────────
    const bodyHeight = 0.0009;
    const isLed = ref.startsWith("LED") || name.includes("LED");
    const lensGeo = new THREE.BoxGeometry(wm * 0.7, bodyHeight, hm * 0.85);
    const lensMat = new THREE.MeshPhysicalMaterial({
      color: isLed ? 0x22c55e : 0x1f1f23,
      roughness: 0.25,
      metalness: 0.1,
      clearcoat: 0.8,
      clearcoatRoughness: 0.1,
      emissive: isLed ? 0x054015 : 0x000000,
    });
    const lens = new THREE.Mesh(lensGeo, lensMat);
    lens.position.y = bodyHeight / 2;
    lens.castShadow = true;
    group.add(lens);

    // Cathode marker
    const markGeo = new THREE.BoxGeometry(wm * 0.15, bodyHeight * 1.05, hm * 0.85);
    const markMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      roughness: 0.4,
    });
    const mark = new THREE.Mesh(markGeo, markMat);
    mark.position.set(-wm * 0.38, bodyHeight / 2, 0);
    group.add(mark);
  } else if (
    ref.startsWith("J") ||
    ref.startsWith("P") ||
    name.includes("CONN") ||
    name.includes("TERMINAL")
  ) {
    // ── Connector / Terminal Block ────────────────────────
    const height = 0.0065;
    const housingGeo = new THREE.BoxGeometry(wm, height, hm);
    const housingMat = new THREE.MeshStandardMaterial({
      color: name.includes("TERMINAL") ? 0x1e7e34 : 0x20242a,
      roughness: 0.4,
      metalness: 0.1,
    });
    const housing = new THREE.Mesh(housingGeo, housingMat);
    housing.position.y = height / 2;
    housing.castShadow = true;
    housing.receiveShadow = true;
    group.add(housing);

    // Terminal pins
    const pinGeo = new THREE.CylinderGeometry(
      Math.min(wm, hm) * 0.15,
      Math.min(wm, hm) * 0.15,
      height * 0.15,
      12,
    );
    const pinMat = new THREE.MeshStandardMaterial({
      color: 0xcca030,
      metalness: 0.9,
      roughness: 0.25,
    });
    const p1 = new THREE.Mesh(pinGeo, pinMat);
    p1.position.set(-wm * 0.25, height + (height * 0.15) / 2, 0);
    group.add(p1);
    const p2 = new THREE.Mesh(pinGeo, pinMat);
    p2.position.set(wm * 0.25, height + (height * 0.15) / 2, 0);
    group.add(p2);
  } else if (ref.startsWith("U") || name.includes("IC")) {
    // ── IC / Microcontroller / Regulator ──────────────────
    const isDip = fp.includes("DIP") || wm > 0.015;
    const bodyHeight = isDip ? 0.0035 : 0.0016;
    const bodyGeo = new THREE.BoxGeometry(wm * 0.85, bodyHeight, hm * 0.85);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x18181b,
      roughness: 0.65,
      metalness: 0.15,
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = bodyHeight / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);

    // Pin 1 dot
    const dotGeo = new THREE.CylinderGeometry(wm * 0.04, wm * 0.04, bodyHeight * 0.05, 12);
    const dotMat = new THREE.MeshStandardMaterial({
      color: 0xe4e4e7,
      roughness: 0.5,
    });
    const dot = new THREE.Mesh(dotGeo, dotMat);
    dot.position.set(-wm * 0.35, bodyHeight + (bodyHeight * 0.05) / 2, -hm * 0.35);
    group.add(dot);

    // Lead pins
    const pinMat = new THREE.MeshStandardMaterial({
      color: 0xd8dde4,
      metalness: 0.95,
      roughness: 0.18,
    });
    const pinCount = Math.max(4, Math.min(16, Math.round(wm * 1000)));
    const step = (wm * 0.8) / (pinCount / 2);
    for (let i = 0; i < pinCount / 2; i++) {
      const px = -wm * 0.35 + i * step;
      const pinL = new THREE.Mesh(
        new THREE.BoxGeometry(step * 0.5, bodyHeight * 0.3, hm * 0.15),
        pinMat,
      );
      pinL.position.set(px, bodyHeight * 0.2, -hm * 0.48);
      group.add(pinL);

      const pinR = new THREE.Mesh(
        new THREE.BoxGeometry(step * 0.5, bodyHeight * 0.3, hm * 0.15),
        pinMat,
      );
      pinR.position.set(px, bodyHeight * 0.2, hm * 0.48);
      group.add(pinR);
    }
  } else {
    // ── Generic SMD / THT Component ───────────────────────
    const bodyHeight = 0.0014;
    const bodyGeo = new THREE.BoxGeometry(wm * 0.85, bodyHeight, hm * 0.85);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x27272a,
      roughness: 0.5,
      metalness: 0.3,
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = bodyHeight / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    group.add(body);
  }

  return group;
}

/**
 * Build a complete procedural 3D PCB substrate (FR4 + solder mask, copper traces,
 * HASL pads, vias, and corner mounting holes) in meters (1 unit = 1m) so it
 * matches KiCad GLB scale(1000, 1000, 1000).
 */
function buildProceduralPcbSubstrate(
  layout: LayoutData | null,
  board: { w: number; h: number },
): THREE.Group {
  const boardGroup = new THREE.Group();
  boardGroup.name = "procedural_pcb_board";

  const bwMm = layout?.board_w_mm || board.w || 60;
  const bhMm = layout?.board_h_mm || board.h || 45;
  const bw = bwMm / 1000;
  const bh = bhMm / 1000;
  const thickness = 0.0016; // 1.6 mm FR4

  // 1. Main PCB substrate + solder mask
  const subGeo = new THREE.BoxGeometry(bw, thickness, bh);
  const subMat = new THREE.MeshStandardMaterial({
    color: 0x1a5336,
    roughness: 0.42,
    metalness: 0.05,
  });
  const subMesh = new THREE.Mesh(subGeo, subMat);
  subMesh.name = "pcb_soldermask";
  subMesh.position.set(bw / 2, thickness / 2, bh / 2);
  subMesh.castShadow = true;
  subMesh.receiveShadow = true;
  boardGroup.add(subMesh);

  // 2. Copper edge bevel / FR4 core visual rim
  const rimGeo = new THREE.BoxGeometry(bw * 1.001, thickness * 0.65, bh * 1.001);
  const rimMat = new THREE.MeshStandardMaterial({
    color: 0x8b7d5b, // FR4 fiberglass core edge
    roughness: 0.7,
    metalness: 0.0,
  });
  const rimMesh = new THREE.Mesh(rimGeo, rimMat);
  rimMesh.name = "fr4_core";
  rimMesh.position.set(bw / 2, thickness / 2, bh / 2);
  boardGroup.add(rimMesh);

  // 3. Copper traces from layout.routing
  if (layout?.routing && layout.routing.length > 0) {
    const copperMat = new THREE.MeshStandardMaterial({
      color: 0xb87333,
      metalness: 0.95,
      roughness: 0.22,
    });
    for (const seg of layout.routing) {
      const dx = (seg.x2_mm - seg.x1_mm) / 1000;
      const dz = (seg.y2_mm - seg.y1_mm) / 1000;
      const len = Math.hypot(dx, dz);
      if (len < 1e-6) continue;
      const w = Math.max(0.00018, (seg.width_mm || 0.25) / 1000);
      const trackGeo = new THREE.BoxGeometry(len + w * 0.5, 0.000035, w);
      const track = new THREE.Mesh(trackGeo, copperMat);
      track.name = "copper_track";
      const isBottom = seg.layer === "B.Cu";
      track.position.set(
        ((seg.x1_mm + seg.x2_mm) / 2) / 1000,
        isBottom ? -0.00002 : thickness + 0.00002,
        ((seg.y1_mm + seg.y2_mm) / 2) / 1000,
      );
      track.rotation.y = -Math.atan2(dz, dx);
      boardGroup.add(track);
    }
  }

  // 4. SMD / THT Pads
  if (layout?.pads && layout.pads.length > 0) {
    const padMat = new THREE.MeshStandardMaterial({
      color: 0xd4d8df,
      metalness: 0.95,
      roughness: 0.18,
    });
    for (const pad of layout.pads) {
      const pw = Math.max(0.0003, (pad.w_mm || 0.6) / 1000);
      const ph = Math.max(0.0003, (pad.h_mm || 0.6) / 1000);
      const padGeo = new THREE.BoxGeometry(pw, 0.00004, ph);
      const padMesh = new THREE.Mesh(padGeo, padMat);
      padMesh.name = "pcb_pad";
      const isBottom = pad.layer === "B.Cu";
      padMesh.position.set(
        pad.x_mm / 1000,
        isBottom ? -0.000025 : thickness + 0.000025,
        pad.y_mm / 1000,
      );
      boardGroup.add(padMesh);
    }
  }

  // 5. Vias
  if (layout?.vias && layout.vias.length > 0) {
    const viaMat = new THREE.MeshStandardMaterial({
      color: 0xd4d8df,
      metalness: 0.95,
      roughness: 0.2,
    });
    for (const via of layout.vias) {
      const r = Math.max(0.00025, (via.outer_mm || 0.6) / 2000);
      const viaGeo = new THREE.CylinderGeometry(r, r, thickness + 0.00006, 12);
      const viaMesh = new THREE.Mesh(viaGeo, viaMat);
      viaMesh.name = "pcb_via";
      viaMesh.position.set(via.x_mm / 1000, thickness / 2, via.y_mm / 1000);
      boardGroup.add(viaMesh);
    }
  }

  // 6. Corner Mounting Holes
  const holes =
    layout?.mounting_holes && layout.mounting_holes.length > 0
      ? layout.mounting_holes
      : [
          { x_mm: 3.5, y_mm: 3.5, drill_mm: 3.2 },
          { x_mm: bwMm - 3.5, y_mm: 3.5, drill_mm: 3.2 },
          { x_mm: 3.5, y_mm: bhMm - 3.5, drill_mm: 3.2 },
          { x_mm: bwMm - 3.5, y_mm: bhMm - 3.5, drill_mm: 3.2 },
        ];
  const ringMat = new THREE.MeshStandardMaterial({
    color: 0xd4af37,
    metalness: 0.95,
    roughness: 0.2,
  });
  const boreMat = new THREE.MeshStandardMaterial({
    color: 0xe2e8f0,
    roughness: 0.9,
    metalness: 0.0,
  });
  for (const mh of holes) {
    const rDrill = Math.max(0.001, (mh.drill_mm || 3.2) / 2000);
    const rRing = rDrill * 1.45;
    const ringGeo = new THREE.CylinderGeometry(rRing, rRing, thickness + 0.00004, 20);
    const ringMesh = new THREE.Mesh(ringGeo, ringMat);
    ringMesh.name = "pcb_pad";
    ringMesh.position.set(mh.x_mm / 1000, thickness / 2, mh.y_mm / 1000);
    boardGroup.add(ringMesh);

    const boreGeo = new THREE.CylinderGeometry(rDrill, rDrill, thickness + 0.00008, 20);
    const boreMesh = new THREE.Mesh(boreGeo, boreMat);
    boreMesh.position.set(mh.x_mm / 1000, thickness / 2, mh.y_mm / 1000);
    boardGroup.add(boreMesh);
  }

  return boardGroup;
}

/* ------------------------------------------------------------------ */
/* Status Overlays                                                    */
/* ------------------------------------------------------------------ */

function LoadingOverlay({ message }: { message: string }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-background/85 backdrop-blur-sm">
      <div className="relative">
        <Loader2 className="size-9 animate-spin text-teal" />
        <div className="absolute inset-0 rounded-full bg-teal/20 blur-xl animate-pulse" />
      </div>
      <div className="flex flex-col items-center gap-1.5 text-center px-4">
        <span className="font-mono text-[12px] font-semibold text-teal tracking-wider uppercase">
          {message}
        </span>
        <span className="font-mono text-[11px] text-muted-foreground max-w-sm">
          Rendering authentic KiCad 3D STEP components, solder mask, and physical copper traces…
        </span>
      </div>
    </div>
  );
}

function UnavailableOverlay({ message }: { message: string }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-background p-4">
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-border/60 bg-panel/50 p-8 text-center backdrop-blur-sm max-w-md shadow-2xl">
        <div className="flex size-12 items-center justify-center rounded-full border border-border bg-panel">
          <AlertTriangle className="size-6 text-warn" />
        </div>
        <div className="flex flex-col gap-1.5">
          <span className="font-mono text-[13px] font-semibold text-foreground">
            3D PCB Model Not Yet Generated
          </span>
          <span className="font-mono text-[11px] text-muted-foreground leading-relaxed">
            {message}
          </span>
        </div>
        <div className="rounded-lg border border-border/50 bg-background/50 px-4 py-2 mt-2">
          <span className="font-mono text-[10px] text-muted-foreground">
            Complete the routing & export stage to render the physical KiCad 3D board.
          </span>
        </div>
      </div>
    </div>
  );
}

function ErrorOverlay({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-4 bg-background p-4">
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-destructive/40 bg-destructive/5 p-8 text-center max-w-md shadow-2xl">
        <AlertTriangle className="size-8 text-destructive" />
        <span className="font-mono text-[13px] font-semibold text-destructive">
          3D Model Render Error
        </span>
        <span className="font-mono text-[11px] text-destructive/80 leading-relaxed">{message}</span>
        <button
          onClick={onRetry}
          className="mt-3 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-1.5 font-mono text-[11px] text-destructive hover:bg-destructive/20 transition-colors"
        >
          Retry 3D Load
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Main 3D PCB View Component                                          */
/* ------------------------------------------------------------------ */

type LoadState = "idle" | "loading" | "ready" | "error";

export function ThreeDView() {
  const d = useDesign();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Three.js instances
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const modelRef = useRef<THREE.Group | null>(null);
  const animFrameRef = useRef<number>(0);

  // State
  const [loadState, setLoadState] = useState<LoadState>("idle");
  const [loadMessage, setLoadMessage] = useState<string>("Loading 3D PCB Model");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [solderMaskColor, setSolderMaskColor] = useState<SolderMaskColor>("green");
  const [autoRotate, setAutoRotate] = useState<boolean>(false);
  const [wireframe, setWireframe] = useState<boolean>(false);
  const [componentCount, setComponentCount] = useState<number>(0);
  const [boardDimensions, setBoardDimensions] = useState<{
    w: number;
    h: number;
    thickness: number;
    maxDim: number;
  } | null>(null);

  // ── Apply solder-mask color & PBR tuning to meshes ────────────────
  const applyMaterialTuning = useCallback(
    (colorKey: SolderMaskColor, rootGroup?: THREE.Group) => {
      const target = rootGroup ?? modelRef.current;
      if (!target) return;
      const palette = SOLDER_MASK_PALETTES[colorKey];

      target.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          const name = (child.name || "").toLowerCase();
          const parentName = (child.parent?.name || "").toLowerCase();
          const mat = child.material as THREE.MeshStandardMaterial;
          if (!mat) return;

          // Double-sided rendering so thin copper and mask layers don't vanish
          mat.side = THREE.DoubleSide;

          // 1. Solder Mask or FR4 Substrate
          const isPcbMask =
            name.includes("soldermask") ||
            name.includes("pcb") ||
            name.includes("substrate") ||
            parentName.includes("soldermask") ||
            parentName.includes("pcb") ||
            (mat.color && !mat.metalness && mat.color.g > mat.color.r * 1.3 && mat.color.g > 0.1);

          if (isPcbMask) {
            if (!child.userData["_clonedMat"]) {
              child.material = mat.clone();
              child.userData["_clonedMat"] = true;
            }
            const maskMat = child.material as THREE.MeshStandardMaterial;
            maskMat.color.set(palette.threeColor);
            maskMat.roughness = palette.roughness;
            maskMat.metalness = palette.metalness;
            maskMat.needsUpdate = true;
            return;
          }

          // 2. Realistic Copper Traces (F.Cu & B.Cu)
          if (name.includes("copper") || name.includes("track")) {
            mat.metalness = 0.95;
            mat.roughness = 0.22;
            mat.color.setHex(0xb87333); // Real copper gleam
            mat.needsUpdate = true;
            return;
          }

          // 3. Realistic Metal Pins, Pads, and Vias
          if (
            name.includes("pad") ||
            name.includes("pin") ||
            name.includes("lead") ||
            name.includes("via")
          ) {
            mat.metalness = 0.95;
            mat.roughness = 0.18;
            mat.color.setHex(0xd4d8df); // Bright tinned solder / HASL
            mat.needsUpdate = true;
            return;
          }

          // 4. Silkscreen text and component outlines
          if (name.includes("silkscreen") || name.includes("silk")) {
            mat.color.setHex(0xfafafa);
            mat.roughness = 0.9;
            mat.metalness = 0.0;
            mat.needsUpdate = true;
          }
        }
      });
    },
    [],
  );

  // ── Initialise Three.js Renderer & Scene Once ─────────────────────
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
    renderer.toneMappingExposure = 1.15;
    rendererRef.current = renderer;

    const { scene, camera } = buildScene();
    sceneRef.current = scene;
    cameraRef.current = camera;

    // Smooth OrbitControls (Req 9)
    const controls = new OrbitControls(camera, canvas);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.minDistance = 5;
    controls.maxDistance = 1000;
    controls.target.set(0, 0, 0);
    controlsRef.current = controls;

    // ResizeObserver
    const ro = new ResizeObserver(() => {
      const { clientWidth: w, clientHeight: h } = wrap;
      if (w === 0 || h === 0) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });
    ro.observe(wrap);

    const { clientWidth: w, clientHeight: h } = wrap;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();

    // Render loop
    let running = true;
    const loop = () => {
      if (!running) return;
      animFrameRef.current = requestAnimationFrame(loop);
      controls.update();
      renderer.render(scene, camera);
    };
    loop();

    return () => {
      running = false;
      cancelAnimationFrame(animFrameRef.current);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      rendererRef.current = null;
    };
  }, []);

  // ── Load Real KiCad GLB via GLTFLoader with Fallback Models ────────
  const loadGlbModel = useCallback(
    (url: string) => {
      if (!sceneRef.current) return;

      setLoadState("loading");
      setLoadMessage("Loading KiCad 3D Geometry");
      setLoadError(null);

      // Remove existing model
      if (modelRef.current) {
        sceneRef.current.remove(modelRef.current);
        modelRef.current = null;
      }

      const loader = new GLTFLoader();
      loader.load(
        url,
        (gltf) => {
          if (!sceneRef.current) return;

          // Clean up any stale model
          if (modelRef.current) {
            sceneRef.current.remove(modelRef.current);
          }

          const model = gltf.scene;

          // KiCad exports in meters (1 unit = 1m). Scale by 1000 to convert to millimeters.
          model.scale.set(1000, 1000, 1000);
          model.updateMatrixWorld(true);

          // Collect component references already present in the GLB scene (only if they have real mesh geometry)
          const glbComponents = new Set<string>();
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
                glbComponents.add(clean);
              }
            }
          });

          // If the GLB came from the synthetic fallback (no board substrate mesh),
          // build a complete procedural 3D PCB board (FR4, solder mask, copper traces, pads, vias, holes).
          if (!hasGlbBoard) {
            const procBoard = buildProceduralPcbSubstrate(d.layout, d.board);
            model.add(procBoard);
          }

          // Check against 2D layout placements to add dimensionally accurate fallback 3D models (Req 9)
          const placements =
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
                  rotation: 0,
                }));

          // Add dimensionally accurate 3D fallback for any missing component
          for (const comp of placements) {
            const refUpper = comp.ref.toUpperCase();
            if (!glbComponents.has(refUpper)) {
              const fallback = createFallbackComponent(comp);
              // In KiCad GLB: coordinates are in meters before scale(1000)
              const cx = hasGlbBoard ? comp.x_mm : comp.x_mm + (comp.w_mm || 0) / 2;
              const cy = hasGlbBoard ? comp.y_mm : comp.y_mm + (comp.h_mm || 0) / 2;
              fallback.position.set(cx / 1000, 0.00161, cy / 1000);
              fallback.rotation.y = (-comp.rotation * Math.PI) / 180;
              model.add(fallback);
              glbComponents.add(refUpper);
            }
          }

          model.updateMatrixWorld(true);

          // Find board substrate bounds to accurately center and size the PCB
          const boardBox = new THREE.Box3();
          let foundBoard = false;

          model.traverse((child) => {
            if (child instanceof THREE.Mesh) {
              child.castShadow = true;
              child.receiveShadow = true;
              const name = (child.name || "").toLowerCase();
              if (
                name.includes("pcb") ||
                name.includes("board") ||
                name.includes("substrate") ||
                name.includes("soldermask")
              ) {
                boardBox.expandByObject(child);
                foundBoard = true;
              }
            }
          });

          if (!foundBoard || boardBox.isEmpty()) {
            boardBox.setFromObject(model);
          }

          const boardCenter = new THREE.Vector3();
          boardBox.getCenter(boardCenter);
          const boardSize = new THREE.Vector3();
          boardBox.getSize(boardSize);

          // Center the physical board at (0, 0, 0)
          model.position.set(-boardCenter.x, -boardCenter.y, -boardCenter.z);

          const maxDim = Math.max(boardSize.x, boardSize.z, 20);
          setBoardDimensions({
            w: boardSize.x,
            h: boardSize.z,
            thickness: boardSize.y > 0.1 ? boardSize.y : 1.6,
            maxDim,
          });
          setComponentCount(glbComponents.size);

          // Apply initial solder mask color & metallic finish
          applyMaterialTuning(solderMaskColor, model);

          sceneRef.current.add(model);
          modelRef.current = model;

          // Automatically fit camera to board using trigonometry (Req 7)
          const cam = cameraRef.current;
          const ctrl = controlsRef.current;
          if (cam && ctrl) {
            const fovRad = (cam.fov * Math.PI) / 180;
            const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.35;

            cam.up.set(0, 1, 0);
            cam.position.set(dist * 0.72, dist * 0.82, dist * 0.72);
            cam.lookAt(0, 0, 0);

            ctrl.target.set(0, 0, 0);
            ctrl.minDistance = maxDim * 0.15;
            ctrl.maxDistance = maxDim * 8.0;
            ctrl.update();
          }

          setLoadState("ready");
        },
        (progress) => {
          if (progress.total > 0) {
            const pct = Math.round((progress.loaded / progress.total) * 100);
            setLoadMessage(`Loading 3D PCB · ${pct}%`);
          }
        },
        (err) => {
          console.error("[ThreeDView] Failed to load authentic KiCad GLB:", err);
          setLoadState("error");
          setLoadError(
            "Could not load 3D PCB model. The GLB file may still be generating or unreachable.",
          );
        },
      );
    },
    [applyMaterialTuning, d.board, d.layout, d.parts, solderMaskColor],
  );

  // ── Watch glbUrl in design store ──────────────────────────────────
  useEffect(() => {
    if (d.glbUrl) {
      loadGlbModel(d.glbUrl);
    } else if (d.gen.active) {
      if (modelRef.current && sceneRef.current) {
        sceneRef.current.remove(modelRef.current);
        modelRef.current = null;
      }
      setLoadState("loading");
      setLoadMessage("Generating KiCad 3D PCB");
    } else {
      if (modelRef.current && sceneRef.current) {
        sceneRef.current.remove(modelRef.current);
        modelRef.current = null;
      }
      setLoadState("idle");
    }
  }, [d.glbUrl, d.gen.active, loadGlbModel]);

  // ── Handle Solder-mask Color Changes (Req 8) ──────────────────────
  const handleColorChange = (colorKey: SolderMaskColor) => {
    setSolderMaskColor(colorKey);
    applyMaterialTuning(colorKey);
  };

  // ── Camera Preset Controls (Req 8, 9) ─────────────────────────────
  const setCameraPreset = (preset: "iso" | "top" | "bottom" | "side") => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    const maxDim = boardDimensions?.maxDim || 60;
    const fovRad = (cam.fov * Math.PI) / 180;
    const dist = (maxDim / (2 * Math.tan(fovRad / 2))) * 1.35;

    ctrl.target.set(0, 0, 0);

    if (preset === "iso") {
      cam.up.set(0, 1, 0);
      cam.position.set(dist * 0.72, dist * 0.82, dist * 0.72);
    } else if (preset === "top") {
      // Top view: looking directly down at F.Cu (up set to -Z prevents gimbal lock)
      cam.up.set(0, 0, -1);
      cam.position.set(0, dist * 1.35, 0.001);
    } else if (preset === "bottom") {
      // Bottom view: looking directly up at B.Cu
      cam.up.set(0, 0, 1);
      cam.position.set(0, -dist * 1.35, 0.001);
    } else if (preset === "side") {
      // Edge profile view to inspect component heights and board thickness
      cam.up.set(0, 1, 0);
      cam.position.set(dist * 1.35, 0, 0);
    }

    cam.lookAt(0, 0, 0);
    ctrl.update();
  };

  const resetCamera = () => setCameraPreset("iso");

  const zoomBy = (factor: number) => {
    const cam = cameraRef.current;
    const ctrl = controlsRef.current;
    if (!cam || !ctrl) return;
    cam.position.multiplyScalar(factor);
    ctrl.update();
  };

  const toggleAutoRotate = () => {
    const next = !autoRotate;
    setAutoRotate(next);
    if (controlsRef.current) {
      controlsRef.current.autoRotate = next;
      controlsRef.current.autoRotateSpeed = 2.5;
    }
  };

  const toggleWireframe = () => {
    const next = !wireframe;
    setWireframe(next);
    if (modelRef.current) {
      modelRef.current.traverse((child) => {
        if (child instanceof THREE.Mesh && child.material) {
          (child.material as THREE.MeshStandardMaterial).wireframe = next;
        }
      });
    }
  };

  return (
    <div ref={wrapRef} className="relative h-full w-full overflow-hidden bg-background">
      {/* ── Three.js Canvas ────────────────────────────────────────── */}
      <canvas
        ref={canvasRef}
        className={cn(
          "absolute inset-0 h-full w-full",
          loadState !== "ready" && "opacity-0 pointer-events-none",
        )}
        style={{ touchAction: "none" }}
      />

      {/* Subtle vignette backdrop */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-slate-200/30 via-transparent to-transparent" />

      {/* ── Status Overlays ────────────────────────────────────────── */}
      {loadState === "loading" && <LoadingOverlay message={loadMessage} />}
      {loadState === "idle" && (
        <UnavailableOverlay message="Generate or open a project to export the authentic KiCad 3D PCB layout." />
      )}
      {loadState === "error" && (
        <ErrorOverlay
          message={loadError ?? "An error occurred while loading the 3D model."}
          onRetry={() => {
            if (d.glbUrl) loadGlbModel(d.glbUrl);
          }}
        />
      )}

      {/* ── Top-Left HUD: Physical PCB Dimensions & Verification ───── */}
      {loadState === "ready" && (
        <div className="pointer-events-none absolute top-3 left-3 flex flex-col gap-1.5 z-20">
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1.5 rounded-lg border border-teal/30 bg-panel/85 px-2.5 py-1 font-mono text-[11px] font-semibold text-teal backdrop-blur-md shadow-lg">
              <Sparkles className="size-3 text-teal" />
              KiCad 3D Physical Board
            </span>
            {boardDimensions && (
              <span className="rounded-lg border border-border bg-panel/80 px-2.5 py-1 font-mono text-[11px] text-foreground/80 backdrop-blur-md shadow-lg">
                {boardDimensions.w.toFixed(1)} × {boardDimensions.h.toFixed(1)} mm · FR4 {boardDimensions.thickness.toFixed(1)}mm
              </span>
            )}
            {componentCount > 0 && (
              <span className="flex items-center gap-1 rounded-lg border border-border/80 bg-panel/80 px-2.5 py-1 font-mono text-[11px] text-muted-foreground backdrop-blur-md shadow-lg">
                <Cpu className="size-3 text-muted-foreground" />
                {componentCount} parts
              </span>
            )}
          </div>
        </div>
      )}

      {/* ── Top-Right HUD: Solder-Mask Color Selector (Req 8) ──────── */}
      {loadState === "ready" && (
        <div className="absolute top-3 right-3 flex items-center gap-1.5 rounded-xl border border-border bg-panel/90 p-1.5 backdrop-blur-md shadow-md z-20">
          <span className="hidden sm:inline font-mono text-[10px] uppercase tracking-wider text-muted-foreground px-1.5">
            Mask
          </span>
          {(Object.keys(SOLDER_MASK_PALETTES) as SolderMaskColor[]).map((key) => {
            const pal = SOLDER_MASK_PALETTES[key];
            const isSelected = solderMaskColor === key;
            return (
              <button
                key={key}
                title={pal.name}
                onClick={() => handleColorChange(key)}
                className={cn(
                  "size-5 rounded-full border transition-all duration-150 relative",
                  isSelected
                    ? "border-teal scale-110 shadow-[0_0_8px_rgba(13,148,136,0.45)]"
                    : "border-border hover:scale-105 hover:border-foreground/40 opacity-85 hover:opacity-100",
                )}
                style={{ backgroundColor: pal.hex }}
              />
            );
          })}
        </div>
      )}

      {/* ── Bottom-Left Navigation Tip ─────────────────────────────── */}
      {loadState === "ready" && (
        <div className="pointer-events-none absolute bottom-3 left-3 hidden sm:flex items-center gap-2 rounded-lg border border-border bg-panel/90 px-2.5 py-1 font-mono text-[10px] text-muted-foreground backdrop-blur-md shadow-sm z-20">
          <Move3d className="size-3 text-teal" />
          <span>Left-drag to 360° orbit · Right-drag to pan · Scroll to zoom</span>
        </div>
      )}

      {/* ── Bottom-Right Camera Presets & Controls Toolbar (Req 8, 9) ─── */}
      {loadState === "ready" && (
        <div className="absolute right-3 bottom-3 flex flex-col gap-1 rounded-xl border border-border bg-panel/90 p-2 backdrop-blur-md shadow-md z-20">
          <CanvasBtn label="Top View (F.Cu)" onClick={() => setCameraPreset("top")}>
            <ArrowUp className="size-3.5" />
          </CanvasBtn>
          <CanvasBtn label="Bottom View (B.Cu)" onClick={() => setCameraPreset("bottom")}>
            <ArrowDown className="size-3.5" />
          </CanvasBtn>
          <CanvasBtn label="Side Profile View" onClick={() => setCameraPreset("side")}>
            <Layers className="size-3.5" />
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
          <CanvasBtn label="Toggle wireframe" onClick={toggleWireframe}>
            <Box className={cn("size-3.5", wireframe && "text-teal")} />
          </CanvasBtn>
          <CanvasBtn label="Reset camera" onClick={resetCamera}>
            <RotateCcw className="size-3.5" />
          </CanvasBtn>
        </div>
      )}
    </div>
  );
}
