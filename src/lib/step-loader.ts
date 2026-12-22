/**
 * step-loader.ts
 * ──────────────
 * Real-time browser STEP (.step / .stp) loader powered by OpenCASCADE WASM
 * (`occt-import-js`), built specifically for official KiCad 3D component models.
 *
 * Features:
 *   • Loads WASM once from `/occt/occt-import-js.wasm` (100% offline local).
 *   • Parses real CAD B-Rep geometry + preserves authentic KiCad face colors.
 *   • Caches parsed THREE.Group templates by URL so duplicate components clone instantly.
 *   • Converts KiCad Z-up millimeter coordinates -> Three.js Y-up meter coordinates
 *     (matching ThreeDView's `model.scale.set(1000, 1000, 1000)` convention).
 *   • Grounds every model cleanly with `min.y = 0` flush on the PCB pad surface.
 */

import * as THREE from "three";

interface OcctMesh {
  name?: string;
  color?: [number, number, number];
  attributes: {
    position: { array: ArrayLike<number> };
    normal?: { array: ArrayLike<number> };
  };
  index?: { array: ArrayLike<number> };
  brep_faces?: Array<{
    first: number;
    last: number;
    color?: [number, number, number] | null;
  }>;
}

interface OcctResult {
  success: boolean;
  meshes: OcctMesh[];
}

interface OcctInstance {
  ReadStepFile: (
    buffer: Uint8Array,
    params?: {
      linearUnit?: "millimeter" | "meter";
      linearDeflectionType?: "bounding_box_ratio" | "absolute_value";
      linearDeflection?: number;
      angularDeflection?: number;
    },
  ) => OcctResult;
}

let occtPromise: Promise<OcctInstance> | null = null;
const templateCache = new Map<string, Promise<THREE.Group | null>>();

function initOcct(): Promise<OcctInstance> {
  if (occtPromise) return occtPromise;
  occtPromise = (async () => {
    const mod = await import("occt-import-js");
    const factory = (mod.default ?? mod) as unknown as (opts: {
      locateFile: (name: string) => string;
    }) => Promise<OcctInstance>;
    return factory({
      locateFile: () => "/occt/occt-import-js.wasm",
    });
  })();
  return occtPromise;
}

function materialForColor(rgb: [number, number, number] | undefined): THREE.MeshStandardMaterial {
  const r = rgb ? rgb[0] : 0.2;
  const g = rgb ? rgb[1] : 0.2;
  const b = rgb ? rgb[2] : 0.22;
  const maxC = Math.max(r, g, b);
  const minC = Math.min(r, g, b);
  const sat = maxC - minC;
  const lum = (r + g + b) / 3;

  // Heuristic PBR tuning from KiCad STEP face colors (silver leads, gold pins, black epoxy, tan ceramic)
  const isGold = r > 0.65 && g > 0.5 && b < 0.35;
  const isCopper = r > 0.6 && g > 0.3 && g < 0.6 && b < 0.28;
  const isSilverMetal = sat < 0.14 && lum > 0.58;
  const isDarkEpoxy = lum < 0.24;

  const color = new THREE.Color(r, g, b);
  if (isGold || isCopper || isSilverMetal) {
    return new THREE.MeshStandardMaterial({
      color,
      metalness: isGold ? 0.94 : isCopper ? 0.9 : 0.86,
      roughness: isGold ? 0.2 : 0.26,
    });
  }
  if (isDarkEpoxy) {
    return new THREE.MeshStandardMaterial({
      color: color.multiplyScalar(0.9),
      metalness: 0.06,
      roughness: 0.52,
    });
  }
  return new THREE.MeshStandardMaterial({
    color,
    metalness: 0.08,
    roughness: 0.42,
  });
}

function buildGroupFromOcct(result: OcctResult, label: string): THREE.Group | null {
  if (!result.success || !result.meshes || result.meshes.length === 0) return null;

  const raw = new THREE.Group();
  raw.name = label;

  for (const m of result.meshes) {
    const pos = m.attributes.position.array;
    if (!pos || pos.length < 9) continue;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    if (m.attributes.normal?.array) {
      geo.setAttribute("normal", new THREE.Float32BufferAttribute(m.attributes.normal.array, 3));
    }
    if (m.index?.array) {
      geo.setIndex(Array.from(m.index.array));
    }
    if (!m.attributes.normal?.array) {
      geo.computeVertexNormals();
    }

    // Use per-face colors if KiCad exported multi-material faces (pins + epoxy + shield!)
    const faces = m.brep_faces;
    if (faces && faces.length > 0 && m.index?.array) {
      const matList: THREE.Material[] = [];
      const matMap = new Map<string, number>();

      const getMatIdx = (rgb: [number, number, number] | undefined) => {
        const key = rgb ? `${rgb[0].toFixed(2)}_${rgb[1].toFixed(2)}_${rgb[2].toFixed(2)}` : "def";
        const found = matMap.get(key);
        if (found !== undefined) return found;
        const idx = matList.length;
        matList.push(materialForColor(rgb));
        matMap.set(key, idx);
        return idx;
      };

      geo.clearGroups();
      for (const f of faces) {
        const start = f.first * 3;
        const count = (f.last - f.first + 1) * 3;
        if (count <= 0) continue;
        const rgb = f.color ?? m.color;
        geo.addGroup(start, count, getMatIdx(rgb));
      }
      const mesh = new THREE.Mesh(geo, matList);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      raw.add(mesh);
    } else {
      const mesh = new THREE.Mesh(geo, materialForColor(m.color));
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      raw.add(mesh);
    }
  }

  // Convert KiCad STEP coordinate convention (Z-up, mm) -> Three.js (Y-up, meters)
  raw.rotation.x = -Math.PI / 2;
  raw.scale.setScalar(0.001);
  raw.updateMatrixWorld(true);

  const wrapper = new THREE.Group();
  wrapper.name = label;
  const box = new THREE.Box3().setFromObject(raw);
  if (!box.isEmpty()) {
    const center = new THREE.Vector3();
    box.getCenter(center);
    // Preserve KiCad's authentic Z=0 PCB mounting plane!
    // • For THT models (pins protrude below board: box.min.y < -0.00015), keep Y = 0
    //   so the plastic body sits FLUSH on the PCB surface (never floating on its pin tips!).
    // • For SMD models (leads start at or above 0), seat min.y flush onto pad surface.
    const seatOffsetY = box.min.y < -0.00015 ? 0 : -box.min.y;
    raw.position.set(-center.x, seatOffsetY, -center.z);
    wrapper.userData["isThtDatum"] = box.min.y < -0.00015;
    wrapper.userData["belowBoardM"] = Math.max(0, -box.min.y - seatOffsetY);
  }
  wrapper.add(raw);
  return wrapper;
}

/**
 * Fetch, parse (once per URL), cache, and clone a real STEP CAD model from a URL.
 */
export async function loadStepModel(
  url: string,
  label = "kicad_step",
): Promise<THREE.Group | null> {
  let promise = templateCache.get(url);
  if (!promise) {
    promise = (async () => {
      try {
        const [occt, resp] = await Promise.all([initOcct(), fetch(url)]);
        if (!resp.ok) return null;
        const buf = new Uint8Array(await resp.arrayBuffer());
        const res = occt.ReadStepFile(buf, {
          linearUnit: "millimeter",
          linearDeflectionType: "bounding_box_ratio",
          linearDeflection: 0.004,
          angularDeflection: 0.45,
        });
        return buildGroupFromOcct(res, label);
      } catch (err) {
        console.warn("[step-loader] Failed to parse STEP:", url, err);
        return null;
      }
    })();
    templateCache.set(url, promise);
  }

  const template = await promise;
  if (!template) return null;
  const clone = template.clone(true);
  clone.name = label;
  return clone;
}

/**
 * Parse a user-uploaded local `.step` / `.stp` File directly in WebGL.
 */
export async function loadStepFile(file: File): Promise<THREE.Group | null> {
  try {
    const [occt, ab] = await Promise.all([initOcct(), file.arrayBuffer()]);
    const res = occt.ReadStepFile(new Uint8Array(ab), {
      linearUnit: "millimeter",
      linearDeflectionType: "bounding_box_ratio",
      linearDeflection: 0.004,
      angularDeflection: 0.45,
    });
    return buildGroupFromOcct(res, file.name);
  } catch (err) {
    console.warn("[step-loader] Failed to parse local STEP file:", err);
    return null;
  }
}
