/**
 * pcb-component-builder.ts
 * ────────────────────────
 * Builds manufacturing-grade, beveled, laser-marked, multi-part 3D electronic
 * component models sized from real placement bounds + JEDEC/IPC-7351B heights.
 *
 * Uses `RoundedBoxGeometry` (no harsh razor cubes), curved gull-wing IC leads,
 * metallic solder fillets, per-component soft contact shadows, and dynamic
 * laser-etched top package markings.
 */

import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { createLaserLabelTexture, type PcbMaterialLibrary } from "./pcb-materials";
import type { ComponentModelSpec } from "./pcb-model-registry";

function addShadow(mesh: THREE.Mesh): THREE.Mesh {
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** Add a soft gaussian AO contact shadow plane right beneath the component footprint */
function addContactShadow(group: THREE.Group, wm: number, lm: number, mats: PcbMaterialLibrary) {
  const geo = new THREE.PlaneGeometry(wm * 1.18, lm * 1.18);
  const mat = new THREE.MeshBasicMaterial({
    map: mats.contactShadowTex,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const shadow = new THREE.Mesh(geo, mat);
  shadow.name = "component_contact_shadow";
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.00001;
  shadow.renderOrder = 2;
  group.add(shadow);
}

/** Place a crisp laser-etched label decal plane slightly above a component top surface */
function addLaserMarking(
  group: THREE.Group,
  primary: string,
  secondary: string | undefined,
  w: number,
  l: number,
  topY: number,
  fg = "rgba(226, 232, 240, 0.86)",
) {
  const tex = createLaserLabelTexture(primary, secondary, { fg });
  const mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
  });
  const plane = new THREE.Mesh(new THREE.PlaneGeometry(w, l), mat);
  plane.name = "component_laser_marking";
  plane.rotation.x = -Math.PI / 2;
  plane.position.y = topY + 0.00002;
  group.add(plane);
}

/** Build a small reflective metallic solder fillet meniscus at pad junctions (low-poly fast) */
function addSolderFillet(
  group: THREE.Group,
  x: number,
  z: number,
  w: number,
  h: number,
  l: number,
  mats: PcbMaterialLibrary,
) {
  const fillet = new THREE.Mesh(
    new THREE.BoxGeometry(w, h, l),
    mats.haslSolderMat,
  );
  fillet.position.set(x, h / 2, z);
  fillet.name = "solder_fillet";
  group.add(fillet);
}

/** Build one curved gull-wing IC lead extending along ±Z or ±X */
function buildGullWingLead(
  lenOut: number,
  width: number,
  bodyExitY: number,
  mats: PcbMaterialLibrary,
): THREE.Group {
  const lead = new THREE.Group();
  const thick = Math.max(0.00012, Math.min(0.00022, bodyExitY * 0.34));
  // Shoulder
  const shoulder = new THREE.Mesh(new THREE.BoxGeometry(width, thick, lenOut * 0.32), mats.haslSolderMat);
  shoulder.position.set(0, bodyExitY, lenOut * 0.16);
  lead.add(shoulder);
  // Slanted knee
  const dropLen = Math.hypot(bodyExitY - thick * 0.5, lenOut * 0.34);
  const leg = new THREE.Mesh(new THREE.BoxGeometry(width, dropLen, thick), mats.haslSolderMat);
  leg.position.set(0, (bodyExitY + thick * 0.5) / 2, lenOut * 0.44);
  leg.rotation.x = -Math.atan2(lenOut * 0.34, bodyExitY - thick * 0.5);
  lead.add(leg);
  // Foot resting cleanly on solder pad
  const foot = new THREE.Mesh(new THREE.BoxGeometry(width, thick, lenOut * 0.48), mats.haslSolderMat);
  foot.position.set(0, thick * 0.5, lenOut * 0.76);
  lead.add(foot);
  return lead;
}

/** Compact SMD resistor code (e.g. 10k -> 103, 4.7k -> 472, 220R -> 221) */
function smdResistanceCode(value: string): string {
  const v = value.replace(/\s+/g, "").toUpperCase();
  const m = v.match(/^(\d+(?:\.\d+)?)(K|M|R|Ω)?/);
  if (!m) return value.slice(0, 4).toUpperCase() || "RES";
  let ohms = parseFloat(m[1]!);
  if (m[2] === "K") ohms *= 1000;
  if (m[2] === "M") ohms *= 1_000_000;
  if (ohms < 10) return `${ohms.toFixed(1).replace(".", "R")}`;
  const exp = Math.floor(Math.log10(ohms));
  const sig = Math.round(ohms / Math.pow(10, exp - 1));
  return `${sig}${Math.max(0, exp - 1)}`;
}

/**
 * Main factory: creates a complete, photorealistic, beveled 3D component group
 * in meter units (matching KiCad GLB scale before ×1000).
 */
export function buildRealisticComponent(
  spec: ComponentModelSpec,
  mats: PcbMaterialLibrary,
): THREE.Group {
  const group = new THREE.Group();
  group.name = spec.ref;
  group.userData["pcbRef"] = spec.ref;
  group.userData["spec"] = spec;

  const wm = Math.max(0.0009, spec.dimensionsMm.w / 1000);
  const lm = Math.max(0.0006, spec.dimensionsMm.l / 1000);
  const hm = Math.max(0.00038, spec.dimensionsMm.h / 1000);

  // Per-component soft contact AO shadow grounded on PCB surface
  addContactShadow(group, wm, lm, mats);

  switch (spec.category) {
    case "resistor_smd": {
      const rEdge = Math.min(wm, lm, hm) * 0.14;
      const body = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm * 0.62, hm, lm * 0.9, 2, rEdge), mats.icEpoxyMat),
      );
      body.position.y = hm / 2;
      group.add(body);
      for (const sx of [-wm * 0.4, wm * 0.4]) {
        const cap = addShadow(
          new THREE.Mesh(
            new RoundedBoxGeometry(wm * 0.21, hm * 1.04, lm * 0.96, 2, rEdge),
            mats.haslSolderMat,
          ),
        );
        cap.position.set(sx, hm / 2, 0);
        group.add(cap);
        addSolderFillet(group, sx * 1.08, 0, wm * 0.14, hm * 0.42, lm * 0.98, mats);
      }
      if (wm >= 0.0018) {
        addLaserMarking(group, smdResistanceCode(spec.value), undefined, wm * 0.56, lm * 0.72, hm);
      }
      break;
    }

    case "resistor_tht": {
      const bodyR = Math.min(lm, hm) * 0.38;
      const bodyLen = wm * 0.58;
      const bodyY = bodyR + 0.0004;
      const body = addShadow(
        new THREE.Mesh(new THREE.CylinderGeometry(bodyR, bodyR, bodyLen, 20), mats.thtResistorBeigeMat),
      );
      body.rotation.z = Math.PI / 2;
      body.position.y = bodyY;
      group.add(body);
      // Color bands (realistic precision resistor look) — reuse cached materials
      const bandColors = [
        { x: -bodyLen * 0.3, mat: mats.ferriteMat },
        { x: -bodyLen * 0.12, mat: mats.blackPlasticMat },
        { x: bodyLen * 0.06, mat: mats.copperMat },
        { x: bodyLen * 0.3, mat: mats.enigGoldMat },
      ];
      for (const b of bandColors) {
        const band = new THREE.Mesh(
          new THREE.CylinderGeometry(bodyR * 1.02, bodyR * 1.02, bodyLen * 0.09, 14),
          b.mat,
        );
        band.rotation.z = Math.PI / 2;
        band.position.set(b.x, bodyY, 0);
        group.add(band);
      }
      // Bent axial tin leads
      for (const dir of [-1, 1]) {
        const leadH = new THREE.Mesh(
          new THREE.CylinderGeometry(bodyR * 0.16, bodyR * 0.16, wm * 0.18, 10),
          mats.haslSolderMat,
        );
        leadH.rotation.z = Math.PI / 2;
        leadH.position.set(dir * (bodyLen / 2 + wm * 0.08), bodyY, 0);
        group.add(leadH);

        const leadV = new THREE.Mesh(
          new THREE.CylinderGeometry(bodyR * 0.16, bodyR * 0.16, bodyY + 0.0002, 10),
          mats.haslSolderMat,
        );
        leadV.position.set(dir * wm * 0.44, bodyY / 2, 0);
        group.add(leadV);
        addSolderFillet(group, dir * wm * 0.44, 0, bodyR * 0.62, 0.0005, bodyR * 0.62, mats);
      }
      break;
    }

    case "cap_mlcc": {
      const rEdge = Math.min(wm, lm, hm) * 0.16;
      const body = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm * 0.64, hm, lm * 0.9, 2, rEdge), mats.mlccCeramicMat),
      );
      body.position.y = hm / 2;
      group.add(body);
      for (const sx of [-wm * 0.41, wm * 0.41]) {
        const cap = addShadow(
          new THREE.Mesh(
            new RoundedBoxGeometry(wm * 0.2, hm * 1.04, lm * 0.95, 2, rEdge),
            mats.haslSolderMat,
          ),
        );
        cap.position.set(sx, hm / 2, 0);
        group.add(cap);
        addSolderFillet(group, sx * 1.08, 0, wm * 0.14, hm * 0.42, lm * 0.96, mats);
      }
      break;
    }

    case "cap_electrolytic": {
      const radius = Math.min(wm, lm) * 0.44;
      const baseH = Math.min(0.0012, hm * 0.16);
      const canH = Math.max(0.003, hm - baseH);
      // Black chamfered plastic base
      const base = addShadow(
        new THREE.Mesh(
          new RoundedBoxGeometry(wm * 0.94, baseH, lm * 0.94, 2, baseH * 0.18),
          mats.blackPlasticMat,
        ),
      );
      base.position.y = baseH / 2;
      group.add(base);
      // Brushed silver aluminum can
      const can = addShadow(
        new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, canH, 32), mats.brushedAluMat),
      );
      can.position.y = baseH + canH / 2;
      group.add(can);
      // Rolled top rim bevel
      const rim = new THREE.Mesh(
        new THREE.TorusGeometry(radius * 0.94, radius * 0.06, 10, 32),
        mats.brushedSteelMat,
      );
      rim.rotation.x = Math.PI / 2;
      rim.position.y = baseH + canH;
      group.add(rim);
      // Cathode polarity half-moon stripe
      const stripe = new THREE.Mesh(
        new THREE.CylinderGeometry(radius * 0.95, radius * 0.95, 0.00012, 20, 1, false, 0, Math.PI * 0.72),
        mats.ferriteMat,
      );
      stripe.position.y = baseH + canH + 0.00004;
      group.add(stripe);
      // Pressure vent score-cross lines
      for (const ang of [0, Math.PI / 2]) {
        const score = new THREE.Mesh(
          new THREE.BoxGeometry(radius * 1.1, 0.00006, 0.0001),
          mats.darkBoreMat,
        );
        score.rotation.y = ang;
        score.position.y = baseH + canH + 0.00008;
        group.add(score);
      }
      addLaserMarking(group, spec.value || "ECAP", spec.ref, radius * 1.3, radius * 0.8, baseH + canH + 0.00008, "rgba(30, 41, 59, 0.88)");
      // Solder tabs
      for (const sx of [-wm * 0.48, wm * 0.48]) {
        addSolderFillet(group, sx, 0, wm * 0.14, baseH * 0.55, lm * 0.28, mats);
      }
      break;
    }

    case "led": {
      const ledColor = spec.ledColorHex ?? 0x22c55e;
      const baseH = hm * 0.42;
      const base = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm * 0.88, baseH, lm * 0.88, 2, baseH * 0.18), mats.whiteCeramicMat),
      );
      base.position.y = baseH / 2;
      group.add(base);
      const lensMat = new THREE.MeshPhysicalMaterial({
        color: ledColor,
        emissive: ledColor,
        emissiveIntensity: 0.45,
        roughness: 0.14,
        metalness: 0.0,
        transparent: true,
        opacity: 0.88,
        clearcoat: 1.0,
        clearcoatRoughness: 0.08,
      });
      const lens = new THREE.Mesh(
        new RoundedBoxGeometry(wm * 0.58, hm * 0.65, lm * 0.78, 1, hm * 0.16),
        lensMat,
      );
      lens.position.y = baseH + hm * 0.3;
      group.add(lens);
      // Side wrap solder pads + cathode dot
      for (const sx of [-wm * 0.44, wm * 0.44]) {
        addSolderFillet(group, sx, 0, wm * 0.16, baseH * 0.9, lm * 0.86, mats);
      }
      const kMark = new THREE.Mesh(
        new THREE.BoxGeometry(wm * 0.1, 0.00008, lm * 0.56),
        mats.enigGoldMat,
      );
      kMark.position.set(-wm * 0.32, baseH + 0.00004, 0);
      group.add(kMark);
      break;
    }

    case "diode": {
      const rEdge = Math.min(wm, lm, hm) * 0.15;
      const body = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm * 0.76, hm, lm * 0.84, 2, rEdge), mats.icEpoxyMat),
      );
      body.position.y = hm / 2;
      group.add(body);
      // Crisp silver cathode band
      const band = new THREE.Mesh(
        new RoundedBoxGeometry(wm * 0.13, hm * 1.02, lm * 0.86, 2, rEdge * 0.5),
        mats.brushedAluMat,
      );
      band.position.set(-wm * 0.22, hm / 2, 0);
      group.add(band);
      for (const sx of [-wm * 0.43, wm * 0.43]) {
        addSolderFillet(group, sx, 0, wm * 0.2, hm * 0.42, lm * 0.48, mats);
      }
      addLaserMarking(group, spec.mpn || spec.ref, undefined, wm * 0.42, lm * 0.58, hm);
      break;
    }

    case "inductor_molded": {
      const body = addShadow(
        new THREE.Mesh(
          new RoundedBoxGeometry(wm * 0.92, hm, lm * 0.92, 3, Math.min(wm, lm, hm) * 0.14),
          mats.moldedInductorMat,
        ),
      );
      body.position.y = hm / 2;
      group.add(body);
      for (const sx of [-wm * 0.46, wm * 0.46]) {
        const term = new THREE.Mesh(
          new RoundedBoxGeometry(wm * 0.14, hm * 0.74, lm * 0.96, 2, 0.00018),
          mats.haslSolderMat,
        );
        term.position.set(sx, hm * 0.37, 0);
        group.add(term);
        addSolderFillet(group, sx * 1.06, 0, wm * 0.12, hm * 0.28, lm * 0.96, mats);
      }
      addLaserMarking(group, spec.value || "IND", spec.ref, wm * 0.65, lm * 0.55, hm, "rgba(30, 41, 59, 0.82)");
      break;
    }

    case "inductor_drum": {
      const r = Math.min(wm, lm) * 0.46;
      const core = addShadow(
        new THREE.Mesh(new THREE.CylinderGeometry(r, r, hm, 8), mats.ferriteMat),
      );
      core.position.y = hm / 2;
      group.add(core);
      // Visible copper coil winding ring inside drum groove
      const coil = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.86, r * 0.86, hm * 0.58, 24),
        mats.copperMat,
      );
      coil.position.y = hm * 0.5;
      group.add(coil);
      const cap = new THREE.Mesh(
        new THREE.CylinderGeometry(r * 0.82, r * 0.82, hm * 0.16, 24),
        mats.ferriteMat,
      );
      cap.position.y = hm * 0.92;
      group.add(cap);
      addLaserMarking(group, spec.value || "100uH", undefined, r * 1.2, r * 0.7, hm);
      break;
    }

    case "crystal": {
      const body = addShadow(
        new THREE.Mesh(
          new RoundedBoxGeometry(wm * 0.92, hm, lm * 0.88, 3, Math.min(wm, lm, hm) * 0.2),
          mats.brushedSteelMat,
        ),
      );
      body.position.y = hm / 2;
      group.add(body);
      const gasket = new THREE.Mesh(
        new RoundedBoxGeometry(wm * 0.96, hm * 0.22, lm * 0.92, 2, 0.00015),
        mats.blackPlasticMat,
      );
      gasket.position.y = hm * 0.11;
      group.add(gasket);
      addLaserMarking(group, spec.value || "XTAL", "MHz", wm * 0.7, lm * 0.6, hm, "rgba(30, 41, 59, 0.82)");
      break;
    }

    case "usb_c": {
      const shellShape = new THREE.Shape();
      const hw = lm * 0.45;
      const hh = hm * 0.48;
      const rr = Math.min(hw * 0.4, hh * 0.65);
      shellShape.moveTo(-hw + rr, -hh);
      shellShape.lineTo(hw - rr, -hh);
      shellShape.quadraticCurveTo(hw, -hh, hw, -hh + rr);
      shellShape.lineTo(hw, hh - rr);
      shellShape.quadraticCurveTo(hw, hh, hw - rr, hh);
      shellShape.lineTo(-hw + rr, hh);
      shellShape.quadraticCurveTo(-hw, hh, -hw, hh - rr);
      shellShape.lineTo(-hw, -hh + rr);
      shellShape.quadraticCurveTo(-hw, -hh, -hw + rr, -hh);
      const shellGeo = new THREE.ExtrudeGeometry(shellShape, {
        depth: wm,
        bevelEnabled: true,
        bevelSize: 0.00012,
        bevelThickness: 0.00012,
        bevelSegments: 2,
      });
      const shell = addShadow(new THREE.Mesh(shellGeo, mats.brushedSteelMat));
      shell.rotation.y = Math.PI / 2;
      shell.position.set(-wm / 2, hm * 0.48, 0);
      group.add(shell);

      // Front dark cavity + gold contact tongue
      const cavity = new THREE.Mesh(new THREE.BoxGeometry(wm * 0.18, hm * 0.56, lm * 0.74), mats.darkBoreMat);
      cavity.position.set(wm * 0.42, hm * 0.48, 0);
      group.add(cavity);
      const tongue = new THREE.Mesh(new THREE.BoxGeometry(wm * 0.14, hm * 0.1, lm * 0.54), mats.enigGoldMat);
      tongue.position.set(wm * 0.43, hm * 0.48, 0);
      group.add(tongue);
      // 4 side shield mounting solder fillets
      for (const sx of [-wm * 0.34, wm * 0.24]) {
        for (const sz of [-lm * 0.5, lm * 0.5]) {
          addSolderFillet(group, sx, sz, wm * 0.18, 0.0007, 0.0009, mats);
        }
      }
      break;
    }

    case "barrel_jack": {
      const body = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm * 0.84, hm, lm, 2, 0.0004), mats.blackPlasticMat),
      );
      body.position.set(-wm * 0.06, hm / 2, 0);
      group.add(body);
      const shroud = addShadow(
        new THREE.Mesh(new THREE.CylinderGeometry(lm * 0.43, lm * 0.43, wm * 0.32, 28), mats.blackPlasticMat),
      );
      shroud.rotation.z = Math.PI / 2;
      shroud.position.set(wm * 0.38, hm * 0.52, 0);
      group.add(shroud);
      const bore = new THREE.Mesh(
        new THREE.CylinderGeometry(lm * 0.28, lm * 0.28, 0.0009, 24),
        mats.darkBoreMat,
      );
      bore.rotation.z = Math.PI / 2;
      bore.position.set(wm * 0.53, hm * 0.52, 0);
      group.add(bore);
      const centerPin = new THREE.Mesh(
        new THREE.CylinderGeometry(lm * 0.09, lm * 0.09, wm * 0.28, 16),
        mats.brushedSteelMat,
      );
      centerPin.rotation.z = Math.PI / 2;
      centerPin.position.set(wm * 0.4, hm * 0.52, 0);
      group.add(centerPin);
      break;
    }

    case "module_rf": {
      const carrierH = 0.00085;
      const carrier = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm, carrierH, lm, 2, 0.00018), mats.carrierDarkMat),
      );
      carrier.position.y = carrierH / 2;
      group.add(carrier);

      // Brushed aluminum RF shield can with subtle embossed rim
      const canH = Math.max(0.002, hm - carrierH);
      const can = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm * 0.68, canH, lm * 0.88, 2, 0.00025), mats.brushedAluMat),
      );
      can.position.set(-wm * 0.14, carrierH + canH / 2, 0);
      group.add(can);

      // Laser text on RF shield can
      const labelPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(wm * 0.54, lm * 0.58),
        new THREE.MeshBasicMaterial({
          map: createLaserLabelTexture(spec.mpn || "RF MODULE", "2.4GHz WiFi/BLE", {
            fg: "rgba(51, 65, 85, 0.88)",
            w: 320,
            h: 180,
          }),
          transparent: true,
          depthWrite: false,
          polygonOffset: true,
          polygonOffsetFactor: -2,
        }),
      );
      labelPlane.rotation.x = -Math.PI / 2;
      labelPlane.position.set(-wm * 0.14, carrierH + canH + 0.00003, 0);
      group.add(labelPlane);

      // Gold meander PCB antenna on exposed keepout end
      for (let i = 0; i < 4; i++) {
        const seg = new THREE.Mesh(new THREE.BoxGeometry(wm * 0.04, 0.00008, lm * 0.56), mats.enigGoldMat);
        seg.position.set(wm * 0.27 + i * wm * 0.06, carrierH + 0.00005, i % 2 === 0 ? lm * 0.06 : -lm * 0.06);
        group.add(seg);
      }

      // Castellated gold edge pads + solder fillets
      const padCount = 10;
      for (let i = 0; i < padCount; i++) {
        const px = -wm * 0.44 + (i / (padCount - 1)) * (wm * 0.62);
        for (const sz of [-lm * 0.5, lm * 0.5]) {
          const pad = new THREE.Mesh(new THREE.BoxGeometry(wm * 0.036, carrierH * 1.15, lm * 0.07), mats.enigGoldMat);
          pad.position.set(px, carrierH * 0.55, sz);
          group.add(pad);
        }
      }
      break;
    }

    case "terminal_block": {
      const body = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm, hm, lm, 2, 0.00035), mats.mintTerminalMat),
      );
      body.position.y = hm / 2;
      group.add(body);
      const slots = Math.max(2, Math.min(6, Math.round(wm / 0.005)));
      for (let i = 0; i < slots; i++) {
        const sx = -wm * 0.5 + ((i + 0.5) / slots) * wm;
        const hole = new THREE.Mesh(
          new THREE.BoxGeometry((wm / slots) * 0.54, hm * 0.4, lm * 0.22),
          mats.darkBoreMat,
        );
        hole.position.set(sx, hm * 0.4, lm * 0.42);
        group.add(hole);
        const screw = new THREE.Mesh(
          new THREE.CylinderGeometry((wm / slots) * 0.28, (wm / slots) * 0.28, 0.0008, 18),
          mats.brushedSteelMat,
        );
        screw.position.set(sx, hm + 0.00025, 0);
        group.add(screw);
        const slot = new THREE.Mesh(
          new THREE.BoxGeometry((wm / slots) * 0.36, 0.00025, 0.00045),
          mats.darkBoreMat,
        );
        slot.position.set(sx, hm + 0.00062, 0);
        group.add(slot);
      }
      break;
    }

    case "pin_header": {
      const block = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm, hm, lm, 2, 0.0002), mats.blackPlasticMat),
      );
      block.position.y = hm / 2;
      group.add(block);
      const cols = Math.max(2, Math.min(16, Math.round(wm / 0.00254)));
      const isDual = lm >= 0.004;
      const rows = isDual ? [-lm * 0.24, lm * 0.24] : [0];
      for (let i = 0; i < cols; i++) {
        const px = -wm * 0.5 + ((i + 0.5) / cols) * wm;
        for (const rz of rows) {
          const sock = new THREE.Mesh(new THREE.BoxGeometry(0.001, 0.0004, 0.001), mats.darkBoreMat);
          sock.position.set(px, hm + 0.0001, rz);
          group.add(sock);
          const tip = new THREE.Mesh(new THREE.BoxGeometry(0.0005, 0.0012, 0.0005), mats.enigGoldMat);
          tip.position.set(px, hm * 0.96, rz);
          group.add(tip);
        }
      }
      break;
    }

    case "jst_conn": {
      const housing = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm, hm, lm, 2, 0.00025), mats.ivoryJstMat),
      );
      housing.position.y = hm / 2;
      group.add(housing);
      const pocket = new THREE.Mesh(
        new THREE.BoxGeometry(wm * 0.8, hm * 0.62, lm * 0.36),
        mats.darkBoreMat,
      );
      pocket.position.set(0, hm * 0.56, lm * 0.34);
      group.add(pocket);
      const pinCount = Math.max(2, Math.min(8, Math.round(wm / 0.0022)));
      for (let i = 0; i < pinCount; i++) {
        const px = -wm * 0.38 + (i / Math.max(1, pinCount - 1)) * (wm * 0.76);
        const pin = new THREE.Mesh(new THREE.BoxGeometry(0.0005, 0.00045, lm * 0.3), mats.haslSolderMat);
        pin.position.set(px, 0.00022, -lm * 0.54);
        group.add(pin);
        addSolderFillet(group, px, -lm * 0.56, 0.0009, 0.00038, 0.0009, mats);
      }
      break;
    }

    case "switch_tact": {
      const baseH = hm * 0.48;
      const base = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm, baseH, lm, 2, 0.0002), mats.brushedSteelMat),
      );
      base.position.y = baseH / 2;
      group.add(base);
      const capH = hm * 0.55;
      const cap = addShadow(
        new THREE.Mesh(
          new THREE.CylinderGeometry(Math.min(wm, lm) * 0.28, Math.min(wm, lm) * 0.3, capH, 24),
          mats.whiteCeramicMat,
        ),
      );
      cap.position.y = baseH + capH / 2;
      group.add(cap);
      for (const sx of [-wm * 0.46, wm * 0.46]) {
        for (const sz of [-lm * 0.36, lm * 0.36]) {
          addSolderFillet(group, sx, sz, 0.0009, 0.00045, 0.0009, mats);
        }
      }
      break;
    }

    case "potentiometer": {
      const body = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm, hm * 0.85, lm, 2, 0.0003), mats.potBlueMat),
      );
      body.position.y = hm * 0.425;
      group.add(body);
      const dial = new THREE.Mesh(
        new THREE.CylinderGeometry(Math.min(wm, lm) * 0.3, Math.min(wm, lm) * 0.3, hm * 0.22, 24),
        mats.brushedSteelMat,
      );
      dial.position.y = hm * 0.9;
      group.add(dial);
      break;
    }

    case "regulator_sot223":
    case "mosfet_dpak": {
      const body = addShadow(
        new THREE.Mesh(
          new RoundedBoxGeometry(wm * 0.68, hm, lm * 0.78, 2, Math.min(wm, lm, hm) * 0.12),
          mats.icEpoxyMat,
        ),
      );
      body.position.set(-wm * 0.06, hm / 2, 0);
      group.add(body);
      // Exposed heatsink metal tab
      const tab = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm * 0.3, hm * 0.28, lm * 0.68, 2, 0.00015), mats.brushedSteelMat),
      );
      tab.position.set(wm * 0.38, hm * 0.14, 0);
      group.add(tab);
      addSolderFillet(group, wm * 0.42, 0, wm * 0.18, hm * 0.22, lm * 0.72, mats);
      // 3 curved gull-wing legs
      for (const lz of [-lm * 0.26, 0, lm * 0.26]) {
        const leg = buildGullWingLead(wm * 0.26, lm * 0.12, hm * 0.35, mats);
        leg.rotation.y = -Math.PI / 2;
        leg.position.set(-wm * 0.36, 0, lz);
        group.add(leg);
      }
      addLaserMarking(group, spec.mpn || spec.ref, spec.value || undefined, wm * 0.56, lm * 0.58, hm);
      break;
    }

    case "relay": {
      const body = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm, hm, lm, 3, 0.0006), mats.relayBlueMat),
      );
      body.position.y = hm / 2;
      group.add(body);
      addLaserMarking(group, spec.mpn || "RELAY", spec.value || "5V COIL", wm * 0.74, lm * 0.54, hm, "rgba(255,255,255,0.92)");
      break;
    }

    case "display": {
      const bezel = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm, hm * 0.75, lm, 2, 0.0004), mats.blackPlasticMat),
      );
      bezel.position.y = hm * 0.375;
      group.add(bezel);
      const glass = new THREE.Mesh(
        new THREE.BoxGeometry(wm * 0.88, hm * 0.14, lm * 0.78),
        new THREE.MeshPhysicalMaterial({
          color: 0x0b1220,
          roughness: 0.08,
          metalness: 0.1,
          clearcoat: 1.0,
          clearcoatRoughness: 0.06,
        }),
      );
      glass.position.y = hm * 0.82;
      group.add(glass);
      addLaserMarking(group, "OLED / LCD", spec.value || undefined, wm * 0.72, lm * 0.5, hm * 0.9, "rgba(56, 189, 248, 0.85)");
      break;
    }

    case "sensor": {
      const body = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm, hm, lm, 3, 0.0005), mats.whiteCeramicMat),
      );
      body.position.y = hm / 2;
      group.add(body);
      // Dark sensing aperture slots
      for (let i = -2; i <= 2; i++) {
        const vent = new THREE.Mesh(
          new THREE.BoxGeometry(wm * 0.65, 0.0002, lm * 0.07),
          mats.darkBoreMat,
        );
        vent.position.set(0, hm + 0.00002, i * lm * 0.14);
        group.add(vent);
      }
      addLaserMarking(group, spec.mpn || spec.ref, undefined, wm * 0.62, lm * 0.25, hm + 0.00006, "rgba(30, 41, 59, 0.7)");
      break;
    }

    case "battery": {
      const holder = addShadow(
        new THREE.Mesh(new RoundedBoxGeometry(wm, hm * 0.3, lm, 2, 0.0004), mats.blackPlasticMat),
      );
      holder.position.y = hm * 0.15;
      group.add(holder);
      const cellR = Math.min(lm * 0.42, hm * 0.44);
      const cell = addShadow(
        new THREE.Mesh(new THREE.CylinderGeometry(cellR, cellR, wm * 0.86, 28), mats.brushedSteelMat),
      );
      cell.rotation.z = Math.PI / 2;
      cell.position.y = hm * 0.22 + cellR;
      group.add(cell);
      break;
    }

    case "ic_qfp":
    case "ic_soic":
    case "ic_dip":
    default: {
      const isQuad = spec.category === "ic_qfp";
      const isDip = spec.category === "ic_dip";
      const bodyW = wm * 0.78;
      const bodyL = lm * 0.78;
      const body = addShadow(
        new THREE.Mesh(
          new RoundedBoxGeometry(bodyW, hm, bodyL, 1, Math.min(bodyW, bodyL, hm) * 0.1),
          mats.icEpoxyMat,
        ),
      );
      body.position.y = isDip ? hm * 0.62 : hm / 2 + 0.0001;
      group.add(body);

      const topY = isDip ? hm * 1.12 : hm + 0.0001;
      // Pin-1 white chamfer dimple
      const dot = new THREE.Mesh(
        new THREE.CylinderGeometry(Math.min(bodyW, bodyL) * 0.055, Math.min(bodyW, bodyL) * 0.055, 0.00008, 16),
        mats.whiteCeramicMat,
      );
      dot.position.set(-bodyW * 0.36, topY + 0.00002, -bodyL * 0.36);
      group.add(dot);

      // Laser-etched IC part number & ref
      addLaserMarking(group, spec.mpn || spec.ref, spec.value || spec.packageCode, bodyW * 0.76, bodyL * 0.56, topY);

      // Curved gull-wing leads (SOIC / QFP) or straight DIP legs
      const perSideX = Math.max(4, Math.min(16, Math.round((wm * 1000) / (isDip ? 2.54 : 0.9))));
      const spanX = bodyW * 0.86;
      const stepX = spanX / Math.max(1, perSideX - 1);
      for (let i = 0; i < perSideX; i++) {
        const px = -spanX / 2 + i * stepX;
        for (const side of [-1, 1]) {
          if (isDip) {
            const leg = new THREE.Mesh(
              new THREE.BoxGeometry(0.00048, hm * 0.62, 0.00028),
              mats.haslSolderMat,
            );
            leg.position.set(px, hm * 0.31, side * bodyL * 0.52);
            group.add(leg);
            addSolderFillet(group, px, side * bodyL * 0.52, 0.00085, 0.00038, 0.00085, mats);
          } else {
            const lead = buildGullWingLead(lm * 0.16, stepX * 0.44, hm * 0.42, mats);
            if (side < 0) lead.rotation.y = Math.PI;
            lead.position.set(px, 0, side * bodyL * 0.48);
            group.add(lead);
          }
        }
      }

      if (isQuad) {
        const perSideZ = Math.max(4, Math.min(16, Math.round((lm * 1000) / 0.9)));
        const spanZ = bodyL * 0.86;
        const stepZ = spanZ / Math.max(1, perSideZ - 1);
        for (let i = 0; i < perSideZ; i++) {
          const pz = -spanZ / 2 + i * stepZ;
          for (const side of [-1, 1]) {
            const lead = buildGullWingLead(wm * 0.16, stepZ * 0.44, hm * 0.42, mats);
            lead.rotation.y = side > 0 ? Math.PI / 2 : -Math.PI / 2;
            lead.position.set(side * bodyW * 0.48, 0, pz);
            group.add(lead);
          }
        }
      }
      break;
    }
  }

  return group;
}
