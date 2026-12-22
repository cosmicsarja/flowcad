/**
 * pcb-materials.ts
 * ────────────────
 * Offline procedural PBR textures & physically accurate materials for FlowCAD's
 * manufacturing-grade 3D PCB viewer.
 *
 * Includes:
 *   • Woven FR-4 fiberglass albedo & roughness maps
 *   • Configurable solder mask palettes (Industrial Green default)
 *   • Brushed aluminum / stainless steel grain texture
 *   • Soft contact-shadow decal texture for grounding components on the PCB
 *   • Laser-marked top text helper texture for ICs, resistors, caps & RF shields
 */

import * as THREE from "three";

export type SolderMaskColor = "green" | "blue" | "black" | "red" | "white" | "purple";

export interface MaskPalette {
  name: string;
  hex: string;
  threeColor: number;
  traceColor: number;
  silkColor: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
}

export const SOLDER_MASK_PALETTES: Record<SolderMaskColor, MaskPalette> = {
  green: {
    name: "Industrial Green",
    hex: "#1b6e37",
    threeColor: 0x1b6e37,
    traceColor: 0x42c46d,
    silkColor: "rgba(255, 255, 255, 0.94)",
    roughness: 0.32,
    metalness: 0.04,
    clearcoat: 0.48,
    clearcoatRoughness: 0.24,
  },
  blue: {
    name: "Royal Blue",
    hex: "#0b5fc7",
    threeColor: 0x0b5fc7,
    traceColor: 0x4ca3ff,
    silkColor: "rgba(255, 255, 255, 0.94)",
    roughness: 0.3,
    metalness: 0.04,
    clearcoat: 0.5,
    clearcoatRoughness: 0.22,
  },
  black: {
    name: "Matte Black",
    hex: "#1e2228",
    threeColor: 0x1e2228,
    traceColor: 0x30363f,
    silkColor: "rgba(248, 250, 252, 0.9)",
    roughness: 0.62,
    metalness: 0.05,
    clearcoat: 0.14,
    clearcoatRoughness: 0.55,
  },
  red: {
    name: "Crimson Red",
    hex: "#9b1c1c",
    threeColor: 0x9b1c1c,
    traceColor: 0xc22b2b,
    silkColor: "rgba(255, 255, 255, 0.92)",
    roughness: 0.36,
    metalness: 0.04,
    clearcoat: 0.42,
    clearcoatRoughness: 0.3,
  },
  white: {
    name: "Ceramic White",
    hex: "#e5e7eb",
    threeColor: 0xe5e7eb,
    traceColor: 0xcbd5e1,
    silkColor: "rgba(15, 23, 42, 0.88)",
    roughness: 0.4,
    metalness: 0.02,
    clearcoat: 0.38,
    clearcoatRoughness: 0.28,
  },
  purple: {
    name: "OSHPark Purple",
    hex: "#4c1d95",
    threeColor: 0x4c1d95,
    traceColor: 0x6d28d9,
    silkColor: "rgba(255, 255, 255, 0.92)",
    roughness: 0.32,
    metalness: 0.04,
    clearcoat: 0.5,
    clearcoatRoughness: 0.24,
  },
};

export interface PcbMaterialLibrary {
  fr4Mat: THREE.MeshStandardMaterial;
  copperMat: THREE.MeshStandardMaterial;
  enigGoldMat: THREE.MeshStandardMaterial;
  haslSolderMat: THREE.MeshStandardMaterial;
  brushedSteelMat: THREE.MeshStandardMaterial;
  brushedAluMat: THREE.MeshStandardMaterial;
  icEpoxyMat: THREE.MeshStandardMaterial;
  blackPlasticMat: THREE.MeshStandardMaterial;
  ivoryJstMat: THREE.MeshStandardMaterial;
  mintTerminalMat: THREE.MeshStandardMaterial;
  mlccCeramicMat: THREE.MeshStandardMaterial;
  ferriteMat: THREE.MeshStandardMaterial;
  moldedInductorMat: THREE.MeshStandardMaterial;
  darkBoreMat: THREE.MeshStandardMaterial;
  whiteCeramicMat: THREE.MeshStandardMaterial;
  thtResistorBeigeMat: THREE.MeshStandardMaterial;
  potBlueMat: THREE.MeshStandardMaterial;
  relayBlueMat: THREE.MeshStandardMaterial;
  carrierDarkMat: THREE.MeshStandardMaterial;
  contactShadowTex: THREE.CanvasTexture;
  fr4WeaveTex: THREE.CanvasTexture;
  fr4BumpTex: THREE.CanvasTexture;
  brushedTex: THREE.CanvasTexture;
  dispose: () => void;
}

/** Generate a seamless tileable woven FR-4 fiberglass texture */
function createFr4WeaveTextures(): { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const size = 256;
  const cAlbedo = document.createElement("canvas");
  cAlbedo.width = size;
  cAlbedo.height = size;
  const ctx = cAlbedo.getContext("2d")!;

  const cBump = document.createElement("canvas");
  cBump.width = size;
  cBump.height = size;
  const btx = cBump.getContext("2d")!;

  ctx.fillStyle = "#b7923c";
  ctx.fillRect(0, 0, size, size);
  btx.fillStyle = "#808080";
  btx.fillRect(0, 0, size, size);

  const pitch = 16;
  for (let y = 0; y < size; y += pitch) {
    for (let x = 0; x < size; x += pitch) {
      const over = ((x / pitch + y / pitch) & 1) === 0;
      // Horizontal glass bundle
      const gH = ctx.createLinearGradient(x, y, x, y + pitch);
      gH.addColorStop(0, "rgba(130, 98, 30, 0.35)");
      gH.addColorStop(0.5, over ? "rgba(218, 186, 98, 0.42)" : "rgba(176, 142, 54, 0.25)");
      gH.addColorStop(1, "rgba(130, 98, 30, 0.35)");
      ctx.fillStyle = gH;
      ctx.fillRect(x, y + 2, pitch, pitch - 4);

      // Vertical glass bundle
      const gV = ctx.createLinearGradient(x, y, x + pitch, y);
      gV.addColorStop(0, "rgba(120, 92, 28, 0.3)");
      gV.addColorStop(0.5, over ? "rgba(170, 136, 52, 0.22)" : "rgba(222, 192, 106, 0.42)");
      gV.addColorStop(1, "rgba(120, 92, 28, 0.3)");
      ctx.fillStyle = gV;
      ctx.fillRect(x + 2, y, pitch - 4, pitch);

      // Subtle weave bump map
      btx.fillStyle = over ? "#b0b0b0" : "#666666";
      btx.fillRect(x + 1, y + 1, pitch - 2, pitch - 2);
    }
  }

  const albedo = new THREE.CanvasTexture(cAlbedo);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(6, 6);
  albedo.anisotropy = 4;

  const bump = new THREE.CanvasTexture(cBump);
  bump.wrapS = THREE.RepeatWrapping;
  bump.wrapT = THREE.RepeatWrapping;
  bump.repeat.set(10, 10);

  return { albedo, bump };
}

/** Generate directional brushed-metal texture for RF shields, USB shells & electrolytic cans */
function createBrushedMetalTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#d4dae2";
  ctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y++) {
    const shade = 200 + Math.round(Math.sin(y * 1.37) * 14 + ((y * 37) % 19) - 9);
    ctx.fillStyle = `rgb(${shade}, ${shade + 2}, ${shade + 6})`;
    ctx.fillRect(0, y, size, 1);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/** Soft radial AO contact shadow decal placed underneath components and the full PCB */
function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, size * 0.08, size / 2, size / 2, size * 0.5);
  grad.addColorStop(0, "rgba(0, 0, 0, 0.52)");
  grad.addColorStop(0.55, "rgba(0, 0, 0, 0.24)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0.0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Generate a crisp laser-etched top label texture for IC packages, resistors, RF cans */
export function createLaserLabelTexture(
  primary: string,
  secondary?: string,
  opts?: { bg?: string; fg?: string; w?: number; h?: number; fontPx?: number },
): THREE.CanvasTexture {
  const w = opts?.w ?? 256;
  const h = opts?.h ?? 128;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.clearRect(0, 0, w, h);
  if (opts?.bg) {
    ctx.fillStyle = opts.bg;
    ctx.fillRect(0, 0, w, h);
  }
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = opts?.fg ?? "rgba(226, 232, 240, 0.85)";
  const mainPx = opts?.fontPx ?? Math.round(h * 0.34);
  ctx.font = `700 ${mainPx}px 'JetBrains Mono', ui-monospace, monospace`;
  ctx.fillText(primary.slice(0, 12), w / 2, secondary ? h * 0.39 : h * 0.52);

  if (secondary) {
    ctx.fillStyle = opts?.fg ? opts.fg : "rgba(203, 213, 225, 0.68)";
    ctx.font = `500 ${Math.round(mainPx * 0.62)}px 'JetBrains Mono', ui-monospace, monospace`;
    ctx.fillText(secondary.slice(0, 16), w / 2, h * 0.72);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

/** Create a complete shared PBR material library for the PCB viewer */
export function createPcbMaterialLibrary(): PcbMaterialLibrary {
  const fr4 = createFr4WeaveTextures();
  const brushedTex = createBrushedMetalTexture();
  const contactShadowTex = createContactShadowTexture();

  const fr4Mat = new THREE.MeshStandardMaterial({
    map: fr4.albedo,
    bumpMap: fr4.bump,
    bumpScale: 0.000018,
    roughness: 0.78,
    metalness: 0.03,
  });

  const copperMat = new THREE.MeshStandardMaterial({
    color: 0xc87545,
    metalness: 0.96,
    roughness: 0.24,
  });

  const enigGoldMat = new THREE.MeshStandardMaterial({
    color: 0xd9b343,
    metalness: 0.96,
    roughness: 0.16,
    side: THREE.DoubleSide,
  });

  const haslSolderMat = new THREE.MeshStandardMaterial({
    color: 0xe1e6ec,
    metalness: 0.95,
    roughness: 0.16,
  });

  const brushedSteelMat = new THREE.MeshStandardMaterial({
    map: brushedTex,
    color: 0xe2e7ee,
    metalness: 0.92,
    roughness: 0.24,
  });

  const brushedAluMat = new THREE.MeshStandardMaterial({
    map: brushedTex,
    color: 0xd6dce4,
    metalness: 0.89,
    roughness: 0.28,
  });

  const icEpoxyMat = new THREE.MeshStandardMaterial({
    color: 0x1a1d21,
    roughness: 0.56,
    metalness: 0.06,
  });

  const blackPlasticMat = new THREE.MeshStandardMaterial({
    color: 0x17191d,
    roughness: 0.46,
    metalness: 0.04,
  });

  const ivoryJstMat = new THREE.MeshStandardMaterial({
    color: 0xece5d3,
    roughness: 0.44,
    metalness: 0.02,
  });

  const mintTerminalMat = new THREE.MeshStandardMaterial({
    color: 0x5cc49b,
    roughness: 0.42,
    metalness: 0.02,
  });

  const mlccCeramicMat = new THREE.MeshStandardMaterial({
    color: 0xb1895f,
    roughness: 0.34,
    metalness: 0.06,
  });

  const ferriteMat = new THREE.MeshStandardMaterial({
    color: 0x3a3e46,
    roughness: 0.64,
    metalness: 0.12,
  });

  const moldedInductorMat = new THREE.MeshStandardMaterial({
    color: 0x9aa2ac,
    roughness: 0.48,
    metalness: 0.26,
  });

  const darkBoreMat = new THREE.MeshStandardMaterial({
    color: 0x090a0d,
    roughness: 0.92,
    metalness: 0.02,
  });

  const whiteCeramicMat = new THREE.MeshStandardMaterial({
    color: 0xf4f6f9,
    roughness: 0.34,
    metalness: 0.02,
  });

  const thtResistorBeigeMat = new THREE.MeshStandardMaterial({
    color: 0xd6b98c,
    roughness: 0.48,
    metalness: 0.03,
  });

  const potBlueMat = new THREE.MeshStandardMaterial({
    color: 0x1d4ed8,
    roughness: 0.42,
    metalness: 0.03,
  });

  const relayBlueMat = new THREE.MeshStandardMaterial({
    color: 0x1e6091,
    roughness: 0.38,
    metalness: 0.03,
  });

  const carrierDarkMat = new THREE.MeshStandardMaterial({
    color: 0x1f2730,
    roughness: 0.68,
    metalness: 0.04,
  });

  const allMaterials = [
    fr4Mat,
    copperMat,
    enigGoldMat,
    haslSolderMat,
    brushedSteelMat,
    brushedAluMat,
    icEpoxyMat,
    blackPlasticMat,
    ivoryJstMat,
    mintTerminalMat,
    mlccCeramicMat,
    ferriteMat,
    moldedInductorMat,
    darkBoreMat,
    whiteCeramicMat,
    thtResistorBeigeMat,
    potBlueMat,
    relayBlueMat,
    carrierDarkMat,
  ];

  const allTextures = [fr4.albedo, fr4.bump, brushedTex, contactShadowTex];

  return {
    fr4Mat,
    copperMat,
    enigGoldMat,
    haslSolderMat,
    brushedSteelMat,
    brushedAluMat,
    icEpoxyMat,
    blackPlasticMat,
    ivoryJstMat,
    mintTerminalMat,
    mlccCeramicMat,
    ferriteMat,
    moldedInductorMat,
    darkBoreMat,
    whiteCeramicMat,
    thtResistorBeigeMat,
    potBlueMat,
    relayBlueMat,
    carrierDarkMat,
    contactShadowTex,
    fr4WeaveTex: fr4.albedo,
    fr4BumpTex: fr4.bump,
    brushedTex,
    dispose: () => {
      for (const m of allMaterials) m.dispose();
      for (const t of allTextures) t.dispose();
    },
  };
}
