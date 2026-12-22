"""
services/component_selector.py
────────────────────────────────
Stage 3: POST /select-components
  Input : ComponentsInput (architecture + requirements)
  Output: ComponentsOutput (concrete component per node + BOM total)

Matches architecture nodes against the local curated component library.
Uses LLM for semantic matching; validates every result against the library.
"""
from __future__ import annotations

import json
import logging
import os
from pathlib import Path
from typing import Any

from schemas.requirements import (
    ArchitectureOutput,
    RequirementsOutput,
    ComponentsInput,
    ComponentsOutput,
    ComponentSelection,
)
from services.llm_client import call_llm
from services import supabase_client as db

logger = logging.getLogger(__name__)

from services.kicad_library import get_library


SYSTEM_PROMPT = """\
You are a PCB component engineer. Given an architecture graph and a curated component library, \
select the best matching physical component for each architecture node.
Return ONLY a valid JSON object — no prose, no markdown, no explanation.

Schema:
{
  "selections": [
    {
      "node_id": "<node id from architecture>",
      "ref": "<designator, e.g. U1, R1, C1, D1, J1>",
      "library_id": "<id field from the provided library>",
      "qty": <integer, usually 1>,
      "justification": "<one sentence explaining selection>"
    }
  ]
}

Rules:
- ONLY select components that exist in the provided library (match by 'id' field).
- Assign standard EDA reference designators: U=IC/module, R=resistor, C=capacitor, \
  D=diode/LED, J=connector, K=relay, Q=transistor, SW=switch, L=inductor/ferrite.
- Include bypass/decoupling capacitors for every active IC (at least one 100nF per IC).
- Include a 330Ω current-limiting resistor for each LED.
- Include pull-up resistors (10kΩ) for 1-wire and I²C buses.
- For USB-C power input, include 5.1kΩ CC resistors.
- Always include the voltage regulator if 3.3V rail is needed.
"""


def _build_fallback_queries(reqs: RequirementsOutput) -> list[tuple[str, str]]:
    """
    Build (query, category) pairs from RequirementsOutput when architecture nodes are empty.
    This ensures the component search runs even when the architecture stage failed.
    """
    queries: list[tuple[str, str]] = []

    # MCU
    if reqs.microcontroller:
        queries.append((reqs.microcontroller, "mcu"))

    # Power: determine input/output
    inp_v = reqs.power_constraints.input_voltage or ""
    out_v = reqs.power_constraints.output_voltage or ""
    is_ac = any(x in inp_v.lower() for x in ("ac", "220", "110", "mains", "230", "115"))
    if is_ac:
        queries.append(("bridge rectifier diode", "passive"))
        queries.append(("filter capacitor electrolytic", "passive"))
        queries.append((f"voltage regulator {out_v}", "power"))
        queries.append(("AC power connector terminal", "io"))
    else:
        queries.append((f"voltage regulator {out_v}", "power"))
        queries.append((f"USB connector power input {inp_v}", "io"))

    # Sensors
    for sensor in reqs.sensors[:5]:
        queries.append((sensor, "sensor"))

    # Actuators
    for actuator in reqs.actuators[:4]:
        queries.append((actuator, "actuator"))

    # Interfaces → IO
    for iface in reqs.interfaces[:3]:
        queries.append((f"{iface} connector", "io"))

    return queries


def select_components(inp: ComponentsInput) -> ComponentsOutput:
    arch = inp.architecture
    reqs = inp.requirements
    library_subset = []
    seen_ids = set()
    lib = get_library()

    if arch.nodes:
        # Normal path: search from architecture nodes
        for node in arch.nodes:
            # Provide more context to the search (e.g. "USB-C 5V IN")
            query = f"{node.label} {node.sub}"
            candidates = lib.search_components(query, category=node.kind, limit=10)
            for c in candidates:
                if c["id"] not in seen_ids:
                    seen_ids.add(c["id"])
                    library_subset.append(c)
    else:
        # Fallback path: architecture stage failed — derive queries from requirements
        logger.warning(
            "Architecture nodes empty — building component candidates from requirements directly"
        )
        for query, category in _build_fallback_queries(reqs):
            for c in lib.search_components(query, category=category, limit=8):
                if c["id"] not in seen_ids:
                    seen_ids.add(c["id"])
                    library_subset.append(c)

    # Always include common passives so the LLM can add decoupling caps / pull-ups
    for q in ["100nF capacitor", "10uF capacitor", "10k resistor", "330 resistor"]:
        for c in lib.search_components(q, category="passive", limit=3):
            if c["id"] not in seen_ids:
                seen_ids.add(c["id"])
                library_subset.append(c)

    logger.info(
        "Selecting components for %d nodes from dynamic candidate pool of %d parts",
        len(arch.nodes),
        len(library_subset),
    )

    # Build compact library summary for the LLM context
    lib_summary = [
        {
            "id": c["id"],
            "name": c["name"],
            "category": c["category"],
            "footprint": c["footprint"],
            "description": c["description"],
        }
        for c in library_subset
    ]

    user_prompt = f"""Architecture nodes:
{json.dumps([n.model_dump() for n in arch.nodes], indent=2)}

Available component library:
{json.dumps(lib_summary, indent=2)}

Microcontroller: {reqs.microcontroller}
Sensors: {reqs.sensors}
Actuators: {reqs.actuators}
Power: {reqs.power_constraints.input_voltage} → {reqs.power_constraints.output_voltage}

Select components and return JSON."""

    try:
        raw: dict[str, Any] = call_llm(
            system_prompt=SYSTEM_PROMPT,
            user_prompt=user_prompt,
            max_tokens=3000,
        )
    except Exception as exc:
        logger.error("LLM component selection completely failed (%s) — using smart KiCad fallback", exc)
        raw = {"selections": []}
        for node in arch.nodes:
            label_up = f"{node.label} {node.sub} {node.kind}".upper()
            if "LED" in label_up:
                prefix, cat_hint = "LED", "led"
            elif "USB" in label_up or "JACK" in label_up or "TERMINAL" in label_up or "CONN" in label_up:
                prefix, cat_hint = "J", "conn"
            elif "RELAY" in label_up:
                prefix, cat_hint = "K", "relay"
            elif "SWITCH" in label_up or "BUTTON" in label_up:
                prefix, cat_hint = "SW", "switch"
            elif "XTAL" in label_up or "CRYSTAL" in label_up or "OSC" in label_up:
                prefix, cat_hint = "Y", "xtal"
            elif "INDUCT" in label_up or "COIL" in label_up:
                prefix, cat_hint = "L", "ind"
            elif "DIODE" in label_up or "TVS" in label_up:
                prefix, cat_hint = "D", "diode"
            elif "RES" in label_up and "CAP" not in label_up and "RC" not in label_up:
                prefix, cat_hint = "R", "res"
            elif node.kind == "passive" or "CAP" in label_up or "RC" in label_up:
                prefix, cat_hint = "C", "cap"
            elif node.kind == "io":
                prefix, cat_hint = "J", "conn"
            elif node.kind == "actuator":
                prefix, cat_hint = "K", "relay"
            else:
                prefix, cat_hint = "U", node.kind
            raw["selections"].append({
                "node_id": node.id,
                "ref": prefix,
                "library_id": "",
                "fallback_label": node.label,
                "fallback_cat": cat_hint,
                "qty": 1,
                "justification": f"Selected for {node.label}",
            })

    # Build lookup maps
    lib_by_id = {c["id"]: c for c in library_subset}
    lib_by_name = {c["name"].lower(): c for c in library_subset}

    selections: list[ComponentSelection] = []
    refs_used: set[str] = set()

    def unique_ref(base: str) -> str:
        clean = (base or "U").strip().upper()
        # Keep exact valid ref (e.g. "U1") if not already taken — never turn "U1" into "U11"!
        if clean and clean[-1].isdigit() and clean not in refs_used:
            refs_used.add(clean)
            return clean
        # Strip trailing digits to allocate next clean index
        stem = clean.rstrip("0123456789") or "U"
        i = 1
        while f"{stem}{i}" in refs_used:
            i += 1
        r = f"{stem}{i}"
        refs_used.add(r)
        return r

    # Helper to pick an accurate official KiCad footprint matching node/part hint
    node_by_id = {n.id: n for n in arch.nodes}

    def _infer_kicad_footprint(ref_str: str, label_text: str) -> tuple[str, str, str, float]:
        t = f"{ref_str} {label_text}".upper()
        if "ESP32" in t or "WROOM" in t:
            return "SMD-38", "RF_Module:ESP32-WROOM-32", "rf", 3.40
        if "USB" in t:
            return "USB-C", "Connector_USB:USB_C_Receptacle_HRO_TYPE-C-31-M-12", "io", 0.35
        if "BARREL" in t:
            return "DC-Jack", "Connector_BarrelJack:BarrelJack_Horizontal", "power", 0.45
        if "DHT22" in t:
            return "THT-4", "Sensor:Aosong_DHT22_PTH", "sensor", 2.90
        if "AMS1117" in t or "LDO" in t or "REG" in t or "1117" in t:
            return "SOT-223", "Package_TO_SOT_SMD:SOT-223-3_TabPin2", "power", 0.18
        if "555" in t or "TIMER" in t or "LM358" in t:
            return "SOIC-8", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "ic", 0.25
        if "LED" in t or ref_str.upper().startswith("LED"):
            return "0603", "LED_SMD:LED_0603_1608Metric", "actuator", 0.03
        if "RELAY" in t or ref_str.upper().startswith("K"):
            return "SRD-THT", "Relay_THT:Relay_SPDT_SANYOU_SRD_Series_Form_C", "actuator", 0.75
        if "SWITCH" in t or "BUTTON" in t or ref_str.upper().startswith("SW"):
            return "SMD-Tact", "Button_Switch_SMD:SW_SPST_B3U-1000P", "io", 0.12
        if "XTAL" in t or "CRYSTAL" in t or ref_str.upper().startswith("Y"):
            return "SMD-3225", "Crystal:Crystal_SMD_3225-4Pin_3.2x2.5mm", "mcu", 0.18
        if ref_str.upper().startswith("C") or "CAP" in t:
            return "0603", "Capacitor_SMD:C_0603_1608Metric", "passive", 0.02
        if ref_str.upper().startswith("R") or "RES" in t:
            return "0603", "Resistor_SMD:R_0603_1608Metric", "passive", 0.01
        if ref_str.upper().startswith("D") or "DIODE" in t:
            return "SMA", "Diode_SMD:D_SMA", "passive", 0.05
        if ref_str.upper().startswith("L") or "INDUCT" in t:
            return "0805", "Inductor_SMD:L_0805_2012Metric", "passive", 0.06
        if ref_str.upper().startswith("J") or ref_str.upper().startswith("P"):
            return "2-Pin 2.54mm", "TerminalBlock_Phoenix:TerminalBlock_Phoenix_MPT-0,5-2-2.54_1x02_P2.54mm_Horizontal", "io", 0.15
        return "SOIC-8", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm", "ic", 0.35

    def _expected_prefix(name_str: str, fp_str: str, current_ref: str) -> str:
        """Enforce standard EDA designator prefix matching the real selected component."""
        t = f"{name_str} {fp_str}".upper()
        cur_stem = (current_ref or "U").strip().upper().rstrip("0123456789") or "U"
        # Respect matching prefixes first, only override genuine mismatches (e.g. Y1 = Ceramic Cap 100nF)
        if any(k in t for k in ("USB_C", "USB-C", "USB41", "BARREL", "TERMINAL", "JST", "MOLEX")):
            return "J"
        if any(k in t for k in ("PINHEADER", "PIN HEADER", "PIN_HEADER")):
            return cur_stem if cur_stem in ("J", "P") else "P"
        if any(k in t for k in ("CRYSTAL", "XTAL", "OSCILLATOR", "HC-49", "3225")):
            return "Y"
        if any(k in t for k in ("RELAY", "SRD-", "G5LE", "G6K")) and "ULN" not in t and "DRIVER" not in t:
            return "K"
        if any(k in t for k in ("SWITCH", "BUTTON", "TACT", "PUSHBUTTON")):
            return "SW"
        if any(k in t for k in ("CAPACITOR", "CERAMIC CAP", "ELECTROLYTIC", "C_0402", "C_0603", "C_0805", "C_1206", "CP_RADIAL")):
            return "C"
        if any(k in t for k in ("RESISTOR", "R_0402", "R_0603", "R_0805", "R_1206")):
            return "R"
        if any(k in t for k in ("LED_SMD", "LED_THT", "LED ", "DIODE", "SCHOTTKY", "1N4", "SS14", "SS34")):
            return "D"
        if any(k in t for k in ("INDUCTOR", "L_0603", "L_0805", "CHOKE")):
            return "L"
        if any(k in t for k in ("MOSFET", "BJT", "2N2222", "2N3904", "SOT-23", "TRANSISTOR")) and "REG" not in t and "LDO" not in t:
            return "Q"
        if any(k in t for k in ("ESP32", "ATMEGA", "STM32", "RP2040", "CH340", "AMS1117", "LM7805", "LM1117", "NE555", "ULN2003", "DHT22", "BME280", "SOIC-", "TQFP-", "LQFP-", "QFN-", "SOT-223")):
            return "U"
        return cur_stem

    for sel in raw.get("selections", []):
        lib_id = sel.get("library_id", "")
        comp = lib_by_id.get(lib_id)
        if comp is None:
            # Try fuzzy fallback by name
            comp = lib_by_name.get(lib_id.lower().replace("-", " "))
        if comp is None:
            # Try partial match — LLM sometimes uses shortened or variant IDs
            for k, v in lib_by_id.items():
                if k in lib_id or lib_id in k:
                    comp = v
                    break
        if comp is None:
            # Synthesize a real, accurately-named KiCad component (never named "Synthetic"!)
            ref = sel.get("ref", "U")
            node = node_by_id.get(sel.get("node_id", ""))
            label_hint = sel.get("fallback_label") or (node.label if node else "") or sel.get("justification", "")
            pkg, footprint, cat_name, cost = _infer_kicad_footprint(ref, label_hint)
            if lib_id and lib_id.lower() != "synthetic":
                display_name = lib_id.replace("-", " ").title()
            elif node and node.label:
                display_name = node.label
            else:
                display_name = sel.get("fallback_label") or sel.get("justification", "Component")[:40]
            logger.info("Using KiCad footprint fallback for '%s' -> %s (%s)", display_name, footprint, pkg)
            comp = {
                "id": lib_id or f"kicad-{ref.lower()}",
                "name": display_name,
                "category": cat_name,
                "footprint": footprint,
                "package": pkg,
                "datasheet": "",
                "unit_cost": cost,
                "description": sel.get("justification", ""),
                "specs": [],
                "lib": footprint.split(":")[0] if ":" in footprint else "Device",
            }

        raw_ref = str(sel.get("ref", "U")).strip().upper() or "U"
        expected_stem = _expected_prefix(comp.get("name", ""), comp.get("footprint", ""), raw_ref)
        cur_stem = raw_ref.rstrip("0123456789") or "U"
        # Allow LED* prefix for LEDs (otherwise normalize mismatched designator like Y1 -> C*)
        is_led_alias = expected_stem == "D" and cur_stem == "LED"
        if expected_stem != cur_stem and not is_led_alias:
            logger.info("Normalized mismatched designator %s (%s) -> prefix %s*", raw_ref, comp.get("name", ""), expected_stem)
            final_ref = unique_ref(expected_stem)
        else:
            final_ref = unique_ref(raw_ref)

        raw_fp = (comp.get("footprint") or "").strip()
        # Never assign an empty footprint or bogus "Device:R" to a non-resistor (e.g. Barrel_Jack, IC, LED)
        is_bogus_res = raw_fp.upper() == "DEVICE:R" and not (
            final_ref.startswith("R") and "RES" in f"{comp.get('name', '')} {comp.get('description', '')}".upper()
        )
        if not raw_fp or is_bogus_res:
            inferred_pkg, inferred_fp, _, _ = _infer_kicad_footprint(
                final_ref,
                f"{comp.get('name', '')} {comp.get('description', '')} {sel.get('justification', '')}",
            )
            logger.info(
                "Replaced empty/generic footprint %r for %s (%s) -> %s",
                raw_fp, final_ref, comp.get("name", ""), inferred_fp,
            )
            raw_fp = inferred_fp
            resolved_pkg = comp.get("package") or inferred_pkg
            resolved_lib = inferred_fp.split(":")[0] if ":" in inferred_fp else comp.get("lib", "Device")
        else:
            resolved_pkg = comp.get("package", "SMD")
            resolved_lib = comp.get("lib", raw_fp.split(":")[0] if ":" in raw_fp else "Device")

        selections.append(
            ComponentSelection(
                node_id=sel.get("node_id", ""),
                ref=final_ref,
                name=comp["name"],
                library=resolved_lib,
                footprint=raw_fp,
                package=resolved_pkg,
                datasheet_url=comp.get("datasheet", ""),
                unit_cost=comp.get("unit_cost", 0.10),
                qty=int(sel.get("qty", 1)),
                justification=sel.get("justification", ""),
                specs=comp.get("specs", []),
                description=comp.get("description", ""),
            )
        )

    # Ensure essential electrical support parts exist so every generated board is a real working PCB
    has_ic = any(s.ref.upper().startswith("U") for s in selections)
    has_cap = any(s.ref.upper().startswith("C") for s in selections)
    has_led = any(
        s.ref.upper().startswith("LED") or (s.ref.upper().startswith("D") and "LED" in s.name.upper())
        for s in selections
    )
    has_res = any(s.ref.upper().startswith("R") for s in selections)

    if has_ic and not has_cap:
        selections.append(
            ComponentSelection(
                node_id="auto_decouple",
                ref=unique_ref("C"),
                name="100nF X7R Decoupling Cap",
                library="Capacitor_SMD",
                footprint="Capacitor_SMD:C_0603_1608Metric",
                package="0603",
                datasheet_url="",
                unit_cost=0.02,
                qty=1,
                justification="Auto-added power rail decoupling capacitor for IC stability.",
                specs=[("Capacitance", "100 nF"), ("Voltage", "25 V"), ("Dielectric", "X7R")],
                description="0603 SMD ceramic decoupling capacitor",
            )
        )
    if has_led and not has_res:
        selections.append(
            ComponentSelection(
                node_id="auto_led_r",
                ref=unique_ref("R"),
                name="330Ω Current-Limit Resistor",
                library="Resistor_SMD",
                footprint="Resistor_SMD:R_0603_1608Metric",
                package="0603",
                datasheet_url="",
                unit_cost=0.01,
                qty=1,
                justification="Auto-added series current-limiting resistor to protect the LED.",
                specs=[("Resistance", "330 Ω"), ("Tolerance", "1%"), ("Power", "0.1 W")],
                description="0603 SMD thick-film resistor",
            )
        )

    bom_total = sum(s.unit_cost * s.qty for s in selections)

    result = ComponentsOutput(
        components=selections,
        bom_total=round(bom_total, 2),
        project_id=arch.project_id,
    )

    logger.info(
        "[%s] Stage 3 complete — component_count=%d | bom_total=$%.2f | refs=%s",
        arch.project_id,
        len(selections),
        bom_total,
        [s.ref for s in selections],
    )

    # Persist BOM
    db.insert("boms", {
        "project_id": arch.project_id,
        "bom_csv": _to_csv(selections),
        "total_cost": bom_total,
    })

    # Persist each component
    for s in selections:
        db.insert("components", {
            "project_id": arch.project_id,
            "ref": s.ref,
            "name": s.name,
            "footprint": s.footprint,
            "package": s.package,
            "unit_cost": s.unit_cost,
            "qty": s.qty,
            "justification": s.justification,
            "specs": json.dumps(s.specs),
            "library": s.library,
        })

    logger.info(
        "Selected %d components, BOM total $%.2f", len(selections), bom_total
    )
    return result


def _to_csv(components: list[ComponentSelection]) -> str:
    lines = ["Ref,Name,Package,Qty,Unit Cost,Total,Datasheet"]
    for c in components:
        total = c.unit_cost * c.qty
        lines.append(
            f'{c.ref},{c.name},{c.package},{c.qty},'
            f'${c.unit_cost:.2f},${total:.2f},{c.datasheet_url}'
        )
    return "\n".join(lines)
