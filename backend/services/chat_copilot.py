"""
services/chat_copilot.py
─────────────────────────
Interactive Generative-EDA Copilot for FlowCAD (Flux.ai / Cursor-style).

Takes a user message + current project design_state and uses Gemini to:
  1. ANSWER engineering questions about the live board (ERC/DRC, BOM, nets, parts).
  2. APPLY structured live edits (add/remove/replace/move parts, add/remove nets,
     resize board, change layer count, fix all verification warnings, reroute).
     Keeps Block Diagram → Schematic → PCB Layout → 3D View synchronized,
     re-runs layout_extractor + verifier, and persists updated design_state.
  3. Signal REGENERATE when the user explicitly asks for a brand-new unrelated board.
"""
from __future__ import annotations

import copy
import logging
import re
from pathlib import Path
from typing import Any, Optional

from schemas.requirements import VerifyInput
from services.layout_extractor import extract_layout
from services.llm_client import call_llm
from services.verifier import verify

logger = logging.getLogger(__name__)

_SYSTEM_PROMPT = """\
You are FlowCAD Copilot, an interactive senior PCB design engineer embedded inside a live EDA workspace.
You see the user's current PCB design (components, nets, board dimensions, layers, and live verification checks/warnings).

Return ONLY a valid JSON object — no markdown, no prose outside JSON.

Schema:
{
  "mode": "answer" | "edit" | "regenerate",
  "reply": "<concise, helpful engineering response (1-4 sentences)>",
  "operations": [
    // Only when mode == "edit". Zero or more atomic operations:
    { "op": "fix_warnings" },
    { "op": "reroute" },
    { "op": "resize_board", "width_mm": <number>, "height_mm": <number> },
    { "op": "set_layers", "layers": <2 or 4> },
    { "op": "add_part", "ref": "<optional e.g. C2 or R3>", "name": "<part name>", "package": "<0603|0805|SOT-23|SOT-223|SOIC-8|USB-C|...>", "footprint": "<official KiCad Lib:Name>", "unit_cost": <number usd>, "description": "<short>", "connect_nets": [{ "to_ref": "<existing ref or GND>", "net": "<net name>" }] },
    { "op": "remove_part", "ref": "<existing ref>" },
    { "op": "replace_part", "ref": "<existing ref>", "name": "<new part name>", "package": "<pkg>", "footprint": "<official KiCad Lib:Name>", "unit_cost": <number usd>, "description": "<short>" },
    { "op": "add_net", "from_ref": "<existing ref>", "to_ref": "<existing ref>", "net": "<net name>" },
    { "op": "remove_net", "net": "<net name>" },
    { "op": "move_part", "ref": "<existing ref>", "location": "left" | "right" | "top" | "bottom" | "center" }
  ]
}

Decision rules:
- Use mode "answer" for questions, explanations, reviews, troubleshooting ("why is there a warning?", "what does Q1 do?", "explain my power rail", "is BOM cheap?", "what should I improve?").
- Use mode "edit" for ANY modification to the current board ("fix warnings", "add a 330 ohm resistor", "add GND", "add decoupling cap", "swap D1 for green LED", "add USB-C", "switch to 4 layers", "make board bigger/smaller", "remove R2", "move U1 to center", "add a status LED", "make it a complete working circuit").
- Use mode "regenerate" ONLY if the user explicitly asks to design a completely different/brand-new unrelated board from scratch (e.g., "design a 24V BLDC motor controller instead" or "start over and build an ESP32 weather station").
- Do NOT combine "fix_warnings" with redundant "add_part" ops for the same resistor/capacitor/GND. Use EITHER "fix_warnings" OR explicit "add_part" / "add_net" ops.
- For "add_net" and "connect_nets", ALWAYS use real component refs (e.g. "J1", "Q1", "C1", "U1") — never use "GND" as a ref name (GND is the "net" name!).
- Always use real official KiCad footprints (e.g. Resistor_SMD:R_0603_1608Metric, Capacitor_SMD:C_0603_1608Metric, LED_SMD:LED_0805_2012Metric, Package_SO:SOIC-8_3.9x4.9mm_P1.27mm, Package_TO_SOT_SMD:SOT-223-3_TabPin2, Package_TO_SOT_SMD:SOT-23, Connector_USB:USB_C_Receptacle_GCT_USB4110, RF_Module:ESP32-WROOM-32).
- Never invent fake warnings; refer strictly to the live checks provided.
"""


def _summarize_state(ds: dict[str, Any]) -> str:
    comps = (ds.get("components") or {}).get("components") or []
    layout = ds.get("layout") or {}
    placement = layout.get("placement") or []
    netlist = (ds.get("netlist") or {}).get("nets") or []
    checks = ds.get("checks") or []
    bw = layout.get("board_w_mm") or (ds.get("board") or {}).get("w") or 0
    bh = layout.get("board_h_mm") or (ds.get("board") or {}).get("h") or 0
    layers = layout.get("layers") or 2

    lines = [
        f"Original prompt: {ds.get('prompt', '')}",
        f"Board: {bw} x {bh} mm, {layers} layers, confidence {ds.get('confidence', 0)}%",
        "Components:",
    ]
    if comps:
        for c in comps:
            lines.append(
                f"  - {c.get('ref')}: {c.get('name')} | pkg={c.get('package')} | fp={c.get('footprint')} | ${c.get('unit_cost', 0)}"
            )
    else:
        for p in placement:
            lines.append(
                f"  - {p.get('ref')}: {p.get('name')} | fp={p.get('footprint')} | {p.get('w_mm')}x{p.get('h_mm')}mm"
            )

    lines.append("Nets:")
    if netlist:
        for nr in netlist[:40]:
            lines.append(f"  - {nr.get('net')}: {nr.get('from_ref')} <-> {nr.get('to_ref')}")
    else:
        for net, refs in (layout.get("net_index") or {}).items():
            lines.append(f"  - {net}: {', '.join(refs)}")

    lines.append("Verification checks:")
    for ch in checks:
        lines.append(f"  - [{ch.get('status')}] {ch.get('name')} ({ch.get('score')}): {ch.get('note')}")
    return "\n".join(lines)


def _next_ref(prefix: str, comps: list[dict[str, Any]]) -> str:
    stem = re.sub(r"[^A-Za-z]", "", prefix).upper() or "U"
    used = {str(c.get("ref", "")).upper() for c in comps}
    i = 1
    while f"{stem}{i}" in used:
        i += 1
    return f"{stem}{i}"


def _prefix_for_part(name: str, fp: str) -> str:
    t = f"{name} {fp}".upper()
    if "LED" in t:
        return "D"
    if "CAP" in t or "UF" in t or "NF" in t or "PF" in t:
        return "C"
    if "RES" in t or "OHM" in t or "Ω" in t:
        return "R"
    if "DIODE" in t or "SCHOTTKY" in t or "1N4" in t:
        return "D"
    if "INDUCT" in t:
        return "L"
    if "RELAY" in t:
        return "K"
    if "MOSFET" in t or "BJT" in t or "2N2222" in t or "SOT-23" in t:
        return "Q"
    if "USB" in t or "HEADER" in t or "CONN" in t or "TERMINAL" in t or "JST" in t:
        return "J"
    if "SWITCH" in t or "BUTTON" in t:
        return "SW"
    return "U"


def _apply_operations(ds: dict[str, Any], ops: list[dict[str, Any]]) -> list[str]:
    """Mutate a deep copy of design_state in place across components, netlist, architecture, constraints."""
    actions: list[str] = []

    comps_wrap = ds.setdefault("components", {"components": [], "bom_total": 0.0})
    comps: list[dict[str, Any]] = list(comps_wrap.get("components") or [])

    # Sync from layout.placement if components list is empty
    if not comps and (ds.get("layout") or {}).get("placement"):
        for p in ds["layout"]["placement"]:
            comps.append({
                "node_id": str(p.get("ref", "")).lower(),
                "ref": p.get("ref", "U1"),
                "name": p.get("name", p.get("ref", "Part")),
                "library": str(p.get("footprint", "")).split(":")[0] or "Device",
                "footprint": p.get("footprint", "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm"),
                "package": "0603" if str(p.get("ref", "")).startswith(("R", "C")) else "SMD",
                "datasheet_url": "",
                "unit_cost": 0.15,
                "qty": 1,
                "justification": "Synced from layout.",
                "specs": [],
                "description": p.get("name", ""),
            })

    netlist_wrap = ds.setdefault("netlist", {"nets": [], "parts": [], "net_count": 0, "part_count": 0})
    nets: list[dict[str, Any]] = list(netlist_wrap.get("nets") or [])
    # Fallback net population from layout.net_index if netlist.nets is empty
    if not nets and (ds.get("layout") or {}).get("net_index"):
        for net_name, refs in ds["layout"]["net_index"].items():
            for i in range(len(refs) - 1):
                nets.append({"from_ref": refs[i], "to_ref": refs[i + 1], "net": net_name})

    arch = ds.setdefault("architecture", {"nodes": [], "edges": []})
    arch_nodes: list[dict[str, Any]] = list(arch.get("nodes") or [])
    arch_edges: list[dict[str, Any]] = list(arch.get("edges") or [])

    reqs = ds.setdefault("requirements", {})
    bc = reqs.setdefault("board_constraints", {
        "max_width_mm": float((ds.get("layout") or {}).get("board_w_mm") or 50.0),
        "max_height_mm": float((ds.get("layout") or {}).get("board_h_mm") or 40.0),
        "layers": int((ds.get("layout") or {}).get("layers") or 2),
        "min_trace_mm": 0.2,
        "min_clearance_mm": 0.2,
    })

    def _add_net_entry(a: str, b: str, net_name: str):
        a = a.strip()
        b = b.strip()
        net_name = net_name.strip()
        if not (a and b and net_name) or a == b:
            return
        # Never treat net label "GND" as a physical component reference
        valid_refs = {str(c.get("ref", "")).upper() for c in comps}
        if a.upper() not in valid_refs or b.upper() not in valid_refs:
            return
        if not any(n.get("from_ref") == a and n.get("to_ref") == b and n.get("net") == net_name for n in nets):
            nets.append({"from_ref": a, "to_ref": b, "net": net_name})
        if not any(e.get("from") == a and e.get("to") == b and e.get("net") == net_name for e in arch_edges):
            arch_edges.append({"from": a, "to": b, "net": net_name})

    def _add_comp(
        name: str,
        package: str = "0603",
        footprint: str = "Capacitor_SMD:C_0603_1608Metric",
        unit_cost: float = 0.05,
        description: str = "",
        ref_hint: str = "",
        connect_nets: Optional[list[dict[str, Any]]] = None,
    ) -> str:
        prefix = re.sub(r"[^A-Za-z]", "", ref_hint) or _prefix_for_part(name, footprint)
        hint_clean = ref_hint.strip().upper()
        if hint_clean and any(ch.isdigit() for ch in hint_clean) and not any(str(c.get("ref", "")).upper() == hint_clean for c in comps):
            ref = hint_clean
        else:
            ref = _next_ref(prefix, comps)
        lib = footprint.split(":")[0] if ":" in footprint else "Device"
        comps.append({
            "node_id": ref.lower(),
            "ref": ref,
            "name": name,
            "library": lib,
            "footprint": footprint,
            "package": package,
            "datasheet_url": "",
            "unit_cost": float(unit_cost),
            "qty": 1,
            "justification": f"Added via FlowCAD Copilot: {description or name}",
            "specs": [("Package", package)],
            "description": description or name,
        })
        kind = "power" if "REG" in name.upper() or "LDO" in name.upper() else (
            "sensor" if "SENS" in name.upper() or "DHT" in name.upper() or "BME" in name.upper() else (
                "actuator" if "LED" in name.upper() or "RELAY" in name.upper() else (
                    "io" if ref.startswith(("J", "SW")) else (
                        "passive" if ref.startswith(("R", "C", "L", "D")) else "mcu"
                    )
                )
            )
        )
        arch_nodes.append({
            "id": ref.lower(),
            "label": name[:28],
            "sub": f"{ref} · {package}",
            "kind": kind,
            "x": 420 if kind in ("mcu", "passive") else 660,
            "y": 140 + (len(arch_nodes) % 4) * 85,
            "w": 160,
            "h": 62,
        })
        for cn in (connect_nets or []):
            to_ref = str(cn.get("to_ref", "")).strip()
            net_name = str(cn.get("net", "")).strip()
            if to_ref and net_name:
                target = comps[0]["ref"] if to_ref.upper() == "GND" and comps else to_ref
                _add_net_entry(ref, target, net_name)
        return ref

    explicit_add_prefixes = {
        _prefix_for_part(str(o.get("name", "")), str(o.get("footprint", "")))
        for o in ops if str(o.get("op", "")).lower() == "add_part"
    }

    for op in ops:
        kind = str(op.get("op", "")).lower().strip()

        if kind == "fix_warnings":
            supply_net = next(
                (n.get("net", "+5V") for n in nets if any(t in str(n.get("net", "")).upper() for t in ("+5V", "5V", "+3V3", "3V3", "VCC", "VDD"))),
                "+5V",
            )
            src = next((c["ref"] for c in comps if str(c.get("ref", "")).upper().startswith(("J", "P"))), comps[0]["ref"] if comps else "")
            active = next((c["ref"] for c in comps if str(c.get("ref", "")).upper().startswith(("U", "Q"))), src)

            # 1. Guarantee GND return
            if comps and not any("GND" in str(n.get("net", "")).upper() for n in nets):
                targets = [c["ref"] for c in comps if c["ref"] != src]
                for t in targets[:4]:
                    _add_net_entry(src, t, "GND")
                actions.append("Added explicit GND return net")

            # 2. Guarantee decoupling capacitor (skip if ops already explicitly adds one)
            has_cap = any(str(c.get("ref", "")).upper().startswith("C") for c in comps) or ("C" in explicit_add_prefixes)
            if not has_cap and comps:
                c_ref = _add_comp(
                    "100nF X7R Decoupling Cap", "0603", "Capacitor_SMD:C_0603_1608Metric", 0.02,
                    "Power rail bypass capacitor", "C",
                    [{"to_ref": src, "net": supply_net}, {"to_ref": active, "net": "GND"}],
                )
                actions.append(f"Added {c_ref} (100nF decoupling capacitor)")

            # 3. Guarantee LED series resistor (skip if ops already explicitly adds one)
            led = next((c for c in comps if str(c.get("ref", "")).upper().startswith("LED") or (str(c.get("ref", "")).upper().startswith("D") and "LED" in str(c.get("name", "")).upper())), None)
            has_res = any(str(c.get("ref", "")).upper().startswith("R") for c in comps) or ("R" in explicit_add_prefixes)
            if led and not has_res:
                r_ref = _add_comp(
                    "330Ω Current-Limit Resistor", "0603", "Resistor_SMD:R_0603_1608Metric", 0.01,
                    "Series LED current limiter", "R",
                    [{"to_ref": active, "net": "LED_DRV"}, {"to_ref": led["ref"], "net": "LED_A"}],
                )
                actions.append(f"Added {r_ref} (330Ω LED current-limiting resistor)")

            # 4. Expand slightly if board is too tight
            bw = float(bc.get("max_width_mm") or 40.0)
            bh = float(bc.get("max_height_mm") or 30.0)
            placement = (ds.get("layout") or {}).get("placement") or []
            part_area = sum(float(p.get("w_mm", 0)) * float(p.get("h_mm", 0)) for p in placement)
            if bw * bh > 0 and part_area / (bw * bh) > 0.62:
                bc["max_width_mm"] = round(bw * 1.25, 1)
                bc["max_height_mm"] = round(bh * 1.25, 1)
                actions.append(f"Expanded board to {bc['max_width_mm']}×{bc['max_height_mm']} mm")

            # 5. Wire any single-ended floating nets to GND/src
            ref_counts: dict[str, set[str]] = {}
            for n in nets:
                nn = str(n.get("net", ""))
                if nn:
                    s = ref_counts.setdefault(nn, set())
                    if n.get("from_ref"):
                        s.add(str(n["from_ref"]))
                    if n.get("to_ref"):
                        s.add(str(n["to_ref"]))
            for nn, rset in list(ref_counts.items()):
                if len(rset) == 1 and src:
                    only = next(iter(rset))
                    if only != src:
                        _add_net_entry(only, src, nn)
                        actions.append(f"Closed floating net {nn}")

            if not actions:
                actions.append("Re-routed and re-verified board")

        elif kind == "add_part":
            ref = _add_comp(
                name=str(op.get("name", "Component")),
                package=str(op.get("package", "0603")),
                footprint=str(op.get("footprint", "Capacitor_SMD:C_0603_1608Metric")),
                unit_cost=float(op.get("unit_cost", 0.05) or 0.05),
                description=str(op.get("description", "")),
                ref_hint=str(op.get("ref", "")),
                connect_nets=op.get("connect_nets") or [],
            )
            # If LLM didn't specify a connection, tie it to the primary IC/source on GND + signal
            if not (op.get("connect_nets")) and len(comps) > 1:
                anchor = next((c["ref"] for c in comps if c["ref"] != ref and str(c["ref"]).startswith("U")), comps[0]["ref"])
                _add_net_entry(anchor, ref, "GND" if ref.startswith("C") else f"SIG_{ref}")
            actions.append(f"Added {ref} ({op.get('name')})")

        elif kind == "remove_part":
            target = str(op.get("ref", "")).upper().strip()
            before = len(comps)
            comps = [c for c in comps if str(c.get("ref", "")).upper() != target]
            if len(comps) < before:
                nets = [n for n in nets if str(n.get("from_ref", "")).upper() != target and str(n.get("to_ref", "")).upper() != target]
                arch_nodes = [n for n in arch_nodes if str(n.get("id", "")).upper() != target and not str(n.get("sub", "")).upper().startswith(target + " ")]
                arch_edges = [e for e in arch_edges if str(e.get("from", "")).upper() != target and str(e.get("to", "")).upper() != target]
                actions.append(f"Removed {target}")

        elif kind == "replace_part":
            target = str(op.get("ref", "")).upper().strip()
            for c in comps:
                if str(c.get("ref", "")).upper() == target:
                    if op.get("name"):
                        c["name"] = str(op["name"])
                    if op.get("package"):
                        c["package"] = str(op["package"])
                    if op.get("footprint"):
                        c["footprint"] = str(op["footprint"])
                    if op.get("unit_cost") is not None:
                        c["unit_cost"] = float(op["unit_cost"])
                    if op.get("description"):
                        c["description"] = str(op["description"])
                    c["justification"] = f"Replaced via FlowCAD Copilot → {c['name']}"
                    actions.append(f"Replaced {target} with {c['name']}")
                    break

        elif kind == "add_net":
            a = str(op.get("from_ref", "")).strip()
            b = str(op.get("to_ref", "")).strip()
            nn = str(op.get("net", "")).strip()
            if a and b and nn:
                _add_net_entry(a, b, nn)
                actions.append(f"Connected {a} ↔ {b} on {nn}")

        elif kind == "remove_net":
            nn = str(op.get("net", "")).strip()
            if nn:
                nets = [n for n in nets if n.get("net") != nn]
                arch_edges = [e for e in arch_edges if e.get("net") != nn]
                actions.append(f"Removed net {nn}")

        elif kind == "resize_board":
            nw = round(max(18.0, min(200.0, float(op.get("width_mm", bc.get("max_width_mm", 50))))), 1)
            nh = round(max(14.0, min(160.0, float(op.get("height_mm", bc.get("max_height_mm", 40))))), 1)
            bc["max_width_mm"] = nw
            bc["max_height_mm"] = nh
            actions.append(f"Resized board to {nw}×{nh} mm")

        elif kind == "set_layers":
            lv = 4 if int(op.get("layers", 2)) >= 4 else 2
            bc["layers"] = lv
            actions.append(f"Switched stackup to {lv} layers")

        elif kind == "reroute":
            actions.append("Re-routed PCB layout")

    # Recompute BOM total & sync wrappers back onto design_state
    bom_total = round(sum(float(c.get("unit_cost", 0)) * int(c.get("qty", 1)) for c in comps), 2)
    comps_wrap["components"] = comps
    comps_wrap["bom_total"] = bom_total
    ds["bom_total"] = bom_total
    netlist_wrap["nets"] = nets
    netlist_wrap["net_count"] = len(nets)
    netlist_wrap["part_count"] = len(comps)
    arch["nodes"] = arch_nodes
    arch["edges"] = arch_edges
    ds["board"] = {"w": bc.get("max_width_mm", 50.0), "h": bc.get("max_height_mm", 40.0)}
    return actions


def _fallback_interpret(message: str) -> dict[str, Any]:
    """Deterministic fallback if LLM call fails transiently."""
    t = message.lower().strip()
    if any(k in t for k in ("fix warning", "fix all", "fix erc", "fix drc", "fix power", "fix board", "make it working", "complete")):
        return {
            "mode": "edit",
            "reply": "Applied automatic electrical fixes (GND return, decoupling capacitor, LED series resistor, and board headroom) and re-verified the PCB.",
            "operations": [{"op": "fix_warnings"}],
        }
    if any(k in t for k in ("gnd", "ground")):
        return {
            "mode": "edit",
            "reply": "Added an explicit GND return net across the board and re-routed all connections.",
            "operations": [{"op": "fix_warnings"}],
        }
    if "4 layer" in t or "4-layer" in t or "four layer" in t:
        return {"mode": "edit", "reply": "Switched the PCB stackup to 4 layers and re-verified routing.", "operations": [{"op": "set_layers", "layers": 4}]}
    if "2 layer" in t or "2-layer" in t or "two layer" in t:
        return {"mode": "edit", "reply": "Switched the PCB stackup to 2 layers and re-verified routing.", "operations": [{"op": "set_layers", "layers": 2}]}
    if "reroute" in t or "re-route" in t or "auto-layout" in t:
        return {"mode": "edit", "reply": "Re-ran placement, routing, and verification.", "operations": [{"op": "reroute"}]}
    return {
        "mode": "answer",
        "reply": "I couldn't reach the AI model right now — try again in a moment, or ask me to \"fix warnings\", \"add GND\", or \"switch to 4 layers\".",
        "operations": [],
    }


def chat_with_project(
    project_id: str,
    message: str,
    design_state: dict[str, Any],
) -> dict[str, Any]:
    """Run one interactive Copilot turn against a live FlowCAD design_state."""
    ds = copy.deepcopy(design_state)
    summary = _summarize_state(ds)

    user_prompt = f"""Current PCB project state:
{summary}

User message:
{message}

Respond with JSON matching the schema."""

    try:
        plan = call_llm(system_prompt=_SYSTEM_PROMPT, user_prompt=user_prompt, max_tokens=2048)
        if not isinstance(plan, dict) or "mode" not in plan:
            raise ValueError("Malformed Copilot JSON response")
    except Exception as exc:
        logger.warning("[%s] Copilot LLM failed (%s) — using deterministic fallback", project_id, exc)
        plan = _fallback_interpret(message)

    mode = str(plan.get("mode", "answer")).lower()
    reply = str(plan.get("reply", "")).strip() or "Done."
    ops = plan.get("operations") or []
    actions: list[str] = []
    verification_dump = None

    if mode == "edit" and ops:
        actions = _apply_operations(ds, ops)

        # Re-extract full placement + routing from updated components/nets
        bc = (ds.get("requirements") or {}).get("board_constraints") or {}
        pcb_path = (ds.get("routed_pcb") or {}).get("pcb_path") or ""
        netlist_path = (ds.get("netlist") or {}).get("netlist_path") or ""

        # Force computed layout from our freshly mutated design_state so edits always reflect immediately
        layout_out = extract_layout(
            pcb_path="" if pcb_path and not Path(pcb_path).exists() else "",
            netlist_data=ds.get("netlist"),
            components_data=ds.get("components"),
            board_constraints=bc,
            project_id=project_id,
        )
        ds["layout"] = layout_out.model_dump()
        ds["board"] = {"w": layout_out.board_w_mm, "h": layout_out.board_h_mm}

        # Re-run real verification against mutated state
        verification = verify(VerifyInput(
            pcb_path=pcb_path if pcb_path and Path(pcb_path).exists() else "",
            netlist_path=netlist_path if netlist_path and Path(netlist_path).exists() else None,
            project_id=project_id,
            layout_data=ds["layout"],
            netlist_data=ds.get("netlist"),
            components_data=ds.get("components"),
        ))
        verification_dump = verification.model_dump()
        ds["verification"] = verification_dump
        ds["checks"] = [c.model_dump() for c in verification.checks]
        ds["confidence"] = verification.confidence
        ds["drc_note"] = verification.drc_note

        # Keep reply grounded with live verification outcome
        warns = [c for c in verification.checks if c.status != "PASS"]
        if warns:
            summary_tail = f"\n\nChecks: {verification.confidence}% confidence ({len(warns)} warning{'s' if len(warns) != 1 else ''}: " + ", ".join(c.name for c in warns) + ")."
        else:
            summary_tail = f"\n\nChecks: {verification.confidence}% confidence — all {len(verification.checks)} ERC/DRC/Power/Thermal checks PASS."
        reply = reply + summary_tail

    return {
        "mode": mode,
        "reply": reply,
        "actions": actions,
        "updated_design_state": ds if mode == "edit" else None,
        "verification": verification_dump,
    }
