"""
services/placement_engine.py
─────────────────────────────
Deterministic IPC / DFM Zone-Based + Net-Gravity Automatic PCB Floorplanner.

Real-world hardware placement hierarchy:
  1. Main Brain (ESP32 / WROOM / STM32 / RP2040 / ATmega / NE555)
     → Anchored CENTER (RF modules upper-center with antenna facing TOP edge
       and clear antenna keepout corridor).
  2. External Power & Data Ingress (USB-C, Micro-USB, DC Barrel Jack)
     → Anchored flush on the LEFT / CORNER EDGE, rotated so the plug opening
       faces OUTWARD past the board edge (0.6–0.9 mm overhang for cable clearance).
  3. Power Conditioning Stage (LDO AMS1117 / LM7805 / Buck IC / Inductor / Bulk Cap)
     → Grouped directly RIGHT of the power input, shortest path feeding the Main Brain.
  4. High-Current Output & Driver Stage (ULN2003 / MOSFET / Relay / Screw Terminals)
     → Opposite RIGHT / BOTTOM-RIGHT quadrant, driver between MCU and Relay/Terminal,
       kept physically separated from sensitive RF antennas & temperature sensors.
  5. Perimeter I/O & Sensors (Pin Headers, JST sensor connectors, DHT22 / BME280)
     → Outer edges facing outward; sensors kept away from hot power stages.
  6. User Interface (Reset/Boot buttons, Status LEDs)
     → Front/corner edge for easy human access & visibility.
  7. Net-Gravity Passives (Crystals, 100nF decoupling caps, pull-ups, LED resistors)
     → Placed at the weighted centroid of their real netlist neighbors!

Rotation convention (shared across 2D Layout, Pads, Silkscreen, & 3D Three.js):
  • Board coordinates: +X right, +Y down (screen / KiCad 2D PCB).
  • `rotation` in degrees, CLOCKWISE on top-down board view:
      TOP(0) -> RIGHT(1) -> BOTTOM(2) -> LEFT(3)
      Three.js applies `group.rotation.y = (-rotation * PI) / 180`.
  • `w_mm`, `h_mm` stored in `PlacedComponent` are the **axis-aligned occupied bbox**
    (automatically swapped when rotation is 90° or 270°).
"""
from __future__ import annotations

import math
from typing import Any, Optional

# ── Compass rotation helper ──────────────────────────────────────────────────

_DIR_IDX = {"top": 0, "right": 1, "bottom": 2, "left": 3}


def rot_for_facing(natural_facing: str, target_edge: str) -> float:
    """Return clockwise degrees so a footprint's natural face points toward `target_edge`."""
    nat = _DIR_IDX.get(natural_facing, 0)
    tgt = _DIR_IDX.get(target_edge, 0)
    return float(((tgt - nat) % 4) * 90)


def eff_dims(w: float, h: float, rotation_deg: float) -> tuple[float, float]:
    """Axis-aligned width/height on the PCB after applying `rotation_deg`."""
    if int(round(rotation_deg / 90.0)) % 2 == 1:
        return h, w
    return w, h


# ── Natural facing directions verified from official KiCad .kicad_mod/.step ──

_NATURAL_FACING: dict[str, str] = {
    "usb_conn": "bottom",      # USB4105 / USB4125: 'PCB Edge' at +Y (bottom)
    "barrel_jack": "left",     # BarrelJack_Horizontal: opening along -X (left)
    "rf_mcu": "top",           # ESP32-WROOM-32: 'Antenna' at -Y (top)
    "terminal_io": "bottom",   # Phoenix MPT horizontal: wire entry facing outward
    "edge_conn": "bottom",     # JST connectors face outward
    "pin_header": "top",       # Row horizontal along top/bottom edge
}


# ── Semantic component classifier (checks name/footprint BEFORE ref prefix!) ──

def classify_component(c: dict[str, Any]) -> str:
    ref = str(c.get("ref", c.get("node_id", ""))).upper()
    name = str(c.get("name", "")).upper()
    fp = str(c.get("footprint", "")).upper()
    pkg = str(c.get("package", "")).upper()
    meta = f"{name} {fp} {pkg}"
    tag = f"{ref} {meta}"

    # 1. RF SoC / Wireless Main Brain
    if any(k in meta for k in ("ESP32", "ESP8266", "WROOM", "WROVER", "NRF5", "NRF24", "RF_MODULE", "CC26", "LORA")):
        return "rf_mcu"

    # 2. External Power / Data Ingress Connectors
    if any(k in meta for k in ("USB_C", "USB-C", "TYPE-C", "USB41", "MICRO_USB", "MICRO-USB", "USB_RECEPTACLE", "USB RECEPTACLE", "USBC")):
        return "usb_conn"
    if any(k in meta for k in ("BARREL", "DC_JACK", "DC JACK", "DC-JACK", "POWER_JACK")):
        return "barrel_jack"

    # 3. Terminal blocks & Screw connectors (check BEFORE relay so "Relay Output Terminal" stays a terminal!)
    if any(k in meta for k in ("TERMINAL", "SCREW", "MKDS", "MPT-0", "SPEAKER", "SPK")):
        return "terminal_io"

    # 4. Mechanical Relays (explicitly exclude Darlington / IC drivers like ULN2003!)
    if any(k in meta for k in ("RELAY", "SRD-", "G5LE", "G6K", "OMRON")) and "ULN" not in meta and "DRIVER" not in meta:
        return "relay"

    # 5. High-current Driver ICs (placed between MCU and Relay/Terminal)
    if any(k in meta for k in ("ULN2003", "ULN2803", "L298", "L293", "DRV88", "DRIVER", "TB6612", "H-BRIDGE")):
        return "driver_ic"

    # 6. Power Conditioning Stage (checked before generic J*/U* prefix!)
    if any(k in meta for k in ("AMS1117", "LM1117", "LM7805", "LM7812", "LM317", "LM2596", "MP1584", "TPS54", "TPS62", "LDO", "REGULATOR", "BUCK", "BOOST", "TO-220", "SOT-223", "TO-252", "DPAK")):
        return "power_stage"
    if any(k in meta for k in ("ECAP", "ELECTROLYTIC", "RADIAL", "470UF", "470µF", "220UF", "220µF", "100UF", "100µF")) and ref.startswith("C"):
        return "power_stage"
    if ref.startswith("L") or "INDUCT" in meta or "CHOKE" in meta:
        return "power_stage"

    # 7. Sensors (kept away from hot power stage & relays)
    if any(k in meta for k in ("DHT11", "DHT22", "AM2302", "BME280", "BMP280", "BME680", "MPU6050", "DS18B20", "HC-SR", "BH1750", "INA219", "SENSOR")) and not ref.startswith(("J", "P")):
        return "sensor"

    # 8. Pin Headers & Expansion Buses
    if any(k in meta for k in ("PINHEADER", "PIN_HEADER", "HEADER_1X", "HEADER_2X", "GPIO_HDR", "PROG_HDR")):
        return "pin_header"

    # 9. Other Edge Connectors (JST, Probe Headers, Power Headers)
    if any(k in meta for k in ("JST", "MOLEX", "PROBE", "HEADER", "CONNECTOR")) or ref.startswith(("J", "P", "CON")):
        return "edge_conn"

    # 10. Switches, Buttons, Trimpots
    if ref.startswith(("SW", "BTN", "RV")) or any(k in meta for k in ("BUTTON", "TACT", "SWITCH", "RESET", "BOOT", "POTENTIOMETER", "TRIM")):
        return "switch_btn"

    # 11. Crystals / Oscillators
    if ref.startswith(("Y", "X")) or any(k in meta for k in ("CRYSTAL", "XTAL", "OSCILLATOR", "HC-49", "3225")):
        return "crystal"

    # 12. LEDs
    if ref.startswith("LED") or (ref.startswith("D") and "LED" in meta) or "WS2812" in meta or "SK6812" in meta:
        return "led"

    # 13. Transistors / Small MOSFETs
    if ref.startswith("Q") or any(k in meta for k in ("MOSFET", "BJT", "2N2222", "2N3904", "BS170", "BSS138", "SOT-23")):
        return "power_stage"

    # 14. Primary Microcontroller / Timer / Logic IC
    if ref.startswith(("U", "IC")) or any(k in meta for k in ("STM32", "ATMEGA", "RP2040", "NE555", "LM358", "PIC16", "MCU", "TIMER", "TQFP", "QFN", "SOIC", "DIP-")):
        return "main_mcu"

    # 15. Decoupling Capacitors (small ceramic)
    if ref.startswith("C") or "CAP" in meta:
        return "decoupling_cap"

    # 16. Resistors, Diodes, Misc Passives
    return "passive"


# ── Accurate unrotated physical dimensions (mm) ──────────────────────────────

def physical_size_mm(c: dict[str, Any], pkg_geo_fn) -> tuple[float, float, float, float, int]:
    """Return unrotated (w_mm, h_mm, pad_w, pad_h, n_pads) matching real KiCad bodies."""
    pkg = str(c.get("package", c.get("footprint", "0603")))
    fp = str(c.get("footprint", ""))
    name = str(c.get("name", ""))
    cat = classify_component(c)

    if cat == "rf_mcu":
        if "ESP-12" in f"{fp} {name}".upper():
            return (16.0, 24.0, 1.1, 1.1, 16)
        return (18.0, 25.5, 1.2, 0.9, 38)
    if cat == "usb_conn":
        # Standard GCT USB4105 horizontal 16P top-mount receptacle
        return (9.2, 7.6, 0.55, 0.95, 16)
    if cat == "barrel_jack":
        return (14.2, 9.0, 2.0, 2.0, 3)
    if cat == "relay":
        # Compact SMD Omron G6K-2F-Y (low-profile replacement for THT SRD relays)
        return (10.0, 7.8, 1.0, 1.2, 8)
    if cat == "driver_ic":
        if "16" in fp or "ULN2003" in name.upper():
            return (6.0, 9.9, 1.5, 0.6, 16)
        return (5.0, 4.9, 1.5, 0.6, 8)
    if cat == "terminal_io":
        return (6.0, 6.2, 1.5, 1.5, 2)
    if cat == "sensor":
        if "DHT" in f"{fp} {name}".upper():
            return (8.0, 6.0, 1.0, 1.0, 4)
        return (3.0, 3.0, 0.6, 0.6, 8)
    if cat == "switch_btn":
        return (4.0, 2.5, 0.9, 0.9, 2)
    if cat == "crystal":
        return (3.2, 2.5, 0.9, 0.8, 4)
    if cat == "led":
        return (2.0, 1.25, 0.9, 1.1, 2)
    if cat == "decoupling_cap":
        if "0805" in f"{pkg} {fp}":
            return (2.0, 1.25, 0.9, 1.1, 2)
        if "1206" in f"{pkg} {fp}":
            return (3.2, 1.6, 1.1, 1.4, 2)
        return (1.6, 0.85, 0.75, 0.85, 2)

    cw, ch, pw, ph, npads = pkg_geo_fn(pkg, fp, name)
    if cat == "passive":
        cw = min(cw, 3.2)
        ch = min(ch, 1.8)
    return cw, ch, pw, ph, npads


# ── Board size optimizer ─────────────────────────────────────────────────────

def compute_optimal_board_size(
    comps: list[dict[str, Any]],
    pkg_geo_fn,
    requested_w: float,
    requested_h: float,
) -> tuple[float, float]:
    """
    Calculate compact, realistic, collision-free PCB dimensions targeting
    ~28–38% total component footprint area so routing channels stay clean and airy.
    """
    if not comps:
        return round(min(requested_w, 42.0), 1), round(min(requested_h, 30.0), 1)

    has_rf = False
    has_big_edge = False
    total_part_area = 0.0
    max_w = 6.0
    max_h = 6.0

    for c in comps:
        cat = classify_component(c)
        cw, ch, *_ = physical_size_mm(c, pkg_geo_fn)
        if cat == "rf_mcu":
            has_rf = True
            has_big_edge = True
        if cat in ("usb_conn", "barrel_jack", "relay", "terminal_io", "pin_header", "edge_conn"):
            has_big_edge = True
        # Give realistic courtyard padding around each footprint
        pad_gap = 3.2 if cat in ("rf_mcu", "relay", "usb_conn", "barrel_jack", "terminal_io") else 2.2
        total_part_area += (cw + pad_gap) * (ch + pad_gap)
        max_w = max(max_w, cw)
        max_h = max(max_h, ch)

    if has_rf:
        # RF dev-board style: generous perimeter for antenna keepout + USB + power + I/O
        min_w = max(56.0, max_w + 34.0)
        min_h = max(44.0, max_h + 18.0)
        density = 0.42
        aspect = 1.38
    elif has_big_edge:
        min_w = max(42.0, max_w + 22.0)
        min_h = max(32.0, max_h + 16.0)
        density = 0.40
        aspect = 1.40
    else:
        min_w = max(34.0, max_w + 18.0)
        min_h = max(24.0, max_h + 14.0)
        density = 0.36
        aspect = 1.42

    needed_area = max(total_part_area / density, min_w * min_h)
    calc_h = max(min_h, (needed_area / aspect) ** 0.5)
    calc_w = max(min_w, calc_h * aspect)

    # Slight clean rounding to 0.5 mm increments (professional CAD board outline)
    final_w = round(calc_w * 2) / 2.0
    final_h = round(calc_h * 2) / 2.0

    # Keep user request if it is sensibly sized for the component count
    if final_w <= requested_w <= final_w * 1.30:
        final_w = round(requested_w * 2) / 2.0
    if final_h <= requested_h <= final_h * 1.30:
        final_h = round(requested_h * 2) / 2.0

    return final_w, final_h


# ── Collision / keepout predicates ───────────────────────────────────────────

def _rect_overlaps(
    x: float, y: float, w: float, h: float,
    ox: float, oy: float, ow: float, oh: float,
    gap: float,
) -> bool:
    return not (x + w + gap <= ox or ox + ow + gap <= x or y + h + gap <= oy or oy + oh + gap <= y)


def _overlaps_placed(x: float, y: float, w: float, h: float, placed: list[dict], gap: float) -> bool:
    for p in placed:
        if _rect_overlaps(x, y, w, h, p["x_mm"], p["y_mm"], p["w_mm"], p["h_mm"], gap):
            return True
    return False


def _overlaps_holes(x: float, y: float, w: float, h: float, holes: list[Any], clearance: float = 1.3) -> bool:
    for mh in holes:
        r = mh.drill_mm / 2.0 + clearance
        nx = max(x, min(mh.x_mm, x + w))
        ny = max(y, min(mh.y_mm, y + h))
        if (mh.x_mm - nx) ** 2 + (mh.y_mm - ny) ** 2 < r ** 2:
            return True
    return False


def _overlaps_keepout(x: float, y: float, w: float, h: float, keepout_rects: list[tuple[float, float, float, float]], gap: float = 0.8) -> bool:
    for kx, ky, kw, kh in keepout_rects:
        if _rect_overlaps(x, y, w, h, kx, ky, kw, kh, gap):
            return True
    return False


# ── Main floorplanner ────────────────────────────────────────────────────────

def run_auto_placement(
    comps: list[dict[str, Any]],
    nets_raw: list[dict[str, Any]],
    board_w: float,
    board_h: float,
    mounting_holes: list[Any],
    pkg_geo_fn,
) -> tuple[list[dict[str, Any]], list[tuple[str, list[tuple[float, float]]]]]:
    """
    Place every component onto `(board_w × board_h)` with professional zone alignment,
    exact edge-facing rotations, cable overhang allowances, RF keepouts, and
    net-gravity attraction for supporting passives.

    Returns:
      (placement_dicts, keepout_zones)
    """
    # Build net adjacency: ref -> set of connected refs
    adj: dict[str, set[str]] = {}
    for nr in nets_raw:
        a = str(nr.get("from_ref") or nr.get("from") or "").strip()
        b = str(nr.get("to_ref") or nr.get("to") or "").strip()
        if a and b and a != b:
            adj.setdefault(a, set()).add(b)
            adj.setdefault(b, set()).add(a)

    # Bucket components into real hardware zones
    zone_order = [
        "rf_mcu", "main_mcu", "usb_conn", "barrel_jack",
        "power_stage", "relay", "driver_ic", "terminal_io",
        "pin_header", "edge_conn", "sensor", "switch_btn",
        "crystal", "led", "decoupling_cap", "passive",
    ]
    buckets: dict[str, list[dict[str, Any]]] = {k: [] for k in zone_order}
    for c in sorted(comps, key=lambda item: str(item.get("ref", ""))):
        buckets[classify_component(c)].append(c)

    placed: list[dict[str, Any]] = []
    by_ref: dict[str, dict[str, Any]] = {}
    keepout_rects: list[tuple[float, float, float, float]] = []
    keepout_zones: list[tuple[str, list[tuple[float, float]]]] = []

    edge_pad = 2.0  # standard DFM courtyard clearance from PCB edge

    def commit(
        c: dict[str, Any],
        target_cx: float,
        target_cy: float,
        rot_deg: float,
        *,
        gap: float = 1.3,
        allow_left_overhang: float = 0.0,
        allow_bottom_overhang: float = 0.0,
        allow_right_overhang: float = 0.0,
        allow_top_overhang: float = 0.0,
        ignore_keepout: bool = False,
        hole_clear: float = 1.2,
    ) -> dict[str, Any]:
        raw_w, raw_h, *_ = physical_size_mm(c, pkg_geo_fn)
        ew, eh = eff_dims(raw_w, raw_h, rot_deg)
        ref = str(c.get("ref") or c.get("node_id") or "U?")

        min_x = edge_pad - allow_left_overhang if allow_left_overhang > 0 else edge_pad
        max_x = (board_w - edge_pad + allow_right_overhang if allow_right_overhang > 0 else board_w - edge_pad) - ew
        min_y = edge_pad - allow_top_overhang if allow_top_overhang > 0 else edge_pad
        max_y = (board_h - edge_pad + allow_bottom_overhang if allow_bottom_overhang > 0 else board_h - edge_pad) - eh

        max_x = max(min_x, max_x)
        max_y = max(min_y, max_y)

        tx = min(max(target_cx - ew / 2.0, min_x), max_x)
        ty = min(max(target_cy - eh / 2.0, min_y), max_y)

        def is_valid(x: float, y: float, g: float, hc: float, use_ko: bool) -> bool:
            if _overlaps_placed(x, y, ew, eh, placed, g):
                return False
            if _overlaps_holes(x, y, ew, eh, mounting_holes, hc):
                return False
            if use_ko and _overlaps_keepout(x, y, ew, eh, keepout_rects, 0.8):
                return False
            return True

        chosen = (tx, ty)
        if not is_valid(tx, ty, gap, hole_clear, not ignore_keepout):
            # Progressive relaxed spiral/grid search anchored at desired zone center
            found = None
            for g_try, hc_try, ko_try in ((gap, hole_clear, not ignore_keepout), (max(0.75, gap * 0.6), 0.7, not ignore_keepout), (0.5, 0.4, False)):
                best_d = 1e12
                step = 0.8
                y = min_y
                while y <= max_y + 1e-6:
                    x = min_x
                    while x <= max_x + 1e-6:
                        if is_valid(x, y, g_try, hc_try, ko_try):
                            d = (x - tx) ** 2 + (y - ty) ** 2
                            if d < best_d:
                                best_d = d
                                found = (x, y)
                        x += step
                    y += step
                if found is not None:
                    chosen = found
                    break

        entry = {
            "ref": ref,
            "name": str(c.get("name", ref)),
            "footprint": str(c.get("footprint", c.get("package", "0603"))),
            "x_mm": round(chosen[0], 2),
            "y_mm": round(chosen[1], 2),
            "w_mm": round(ew, 2),
            "h_mm": round(eh, 2),
            "layer": "F.Cu",
            "rotation": float(rot_deg % 360.0),
            "_unrot_w": round(raw_w, 2),
            "_unrot_h": round(raw_h, 2),
            "_cat": classify_component(c),
        }
        placed.append(entry)
        by_ref[ref] = entry
        return entry

    def net_centroid(ref: str, fallback_x: float, fallback_y: float) -> tuple[float, float]:
        nbrs = [by_ref[n] for n in adj.get(ref, ()) if n in by_ref]
        if not nbrs:
            return fallback_x, fallback_y
        # Weight Main Brain & Power slightly stronger so passives hug active silicon
        sx = sy = sw = 0.0
        for p in nbrs:
            w = 1.6 if p["_cat"] in ("rf_mcu", "main_mcu") else (1.3 if p["_cat"] in ("power_stage", "led") else 1.0)
            sx += (p["x_mm"] + p["w_mm"] / 2.0) * w
            sy += (p["y_mm"] + p["h_mm"] / 2.0) * w
            sw += w
        return sx / sw, sy / sw

    # ── 1. MAIN BRAIN (Center / Upper-Center RF with antenna facing TOP!) ────
    brain_ref_center = (board_w * 0.50, board_h * 0.46)
    for idx, c in enumerate(buckets["rf_mcu"]):
        rot = rot_for_facing(_NATURAL_FACING["rf_mcu"], "top")
        raw_w, raw_h, *_ = physical_size_mm(c, pkg_geo_fn)
        ew, eh = eff_dims(raw_w, raw_h, rot)
        # Keep RF module horizontally centered, antenna flush near top edge!
        cx = board_w * 0.50 + (idx - (len(buckets["rf_mcu"]) - 1) / 2.0) * (ew + 4.0)
        cy = 1.2 + eh / 2.0  # Antenna side sits cleanly near top edge
        rf = commit(c, cx, cy, rot, gap=2.0, allow_top_overhang=0.8, ignore_keepout=True)
        brain_ref_center = (rf["x_mm"] + rf["w_mm"] / 2.0, rf["y_mm"] + rf["h_mm"] / 2.0)
        # Reserve top antenna keepout zone (top 6.8 mm of ESP32 + 1.8 mm lateral wings)
        kx = max(0.0, rf["x_mm"] - 2.2)
        kw = min(board_w - kx, rf["w_mm"] + 4.4)
        kh = min(7.2, rf["h_mm"] * 0.30)
        keepout_rects.append((kx, 0.0, kw, kh))
        keepout_zones.append((
            "ANTENNA KEEPOUT",
            [(kx, 0.0), (kx + kw, 0.0), (kx + kw, kh), (kx, kh)],
        ))

    for idx, c in enumerate(buckets["main_mcu"]):
        raw_w, raw_h, *_ = physical_size_mm(c, pkg_geo_fn)
        offset = (idx - (len(buckets["main_mcu"]) - 1) / 2.0) * (raw_w + 5.0)
        cy = board_h * (0.64 if buckets["rf_mcu"] else 0.48)
        mc = commit(c, board_w * 0.50 + offset, cy, 0.0, gap=1.8)
        if not buckets["rf_mcu"]:
            brain_ref_center = (mc["x_mm"] + mc["w_mm"] / 2.0, mc["y_mm"] + mc["h_mm"] / 2.0)

    # ── 2. EXTERNAL POWER / DATA INGRESS (LEFT EDGE, facing OUTWARD!) ────────
    # USB-C sits on the lower-left or mid-left edge with 0.65 mm lip overhang
    left_y_slots: list[float] = []
    if buckets["usb_conn"] or buckets["barrel_jack"]:
        n_in = len(buckets["usb_conn"]) + len(buckets["barrel_jack"])
        if n_in == 1:
            left_y_slots = [board_h * 0.50]
        else:
            left_y_slots = [board_h * (0.30 + i * (0.44 / max(1, n_in - 1))) for i in range(n_in)]
    slot_i = 0
    for c in buckets["usb_conn"]:
        rot = rot_for_facing(_NATURAL_FACING["usb_conn"], "left")  # 90° -> opening faces -X LEFT!
        raw_w, raw_h, *_ = physical_size_mm(c, pkg_geo_fn)
        ew, _ = eff_dims(raw_w, raw_h, rot)
        overhang = 0.65
        target_cx = ew / 2.0 - overhang
        commit(c, target_cx, left_y_slots[slot_i], rot, gap=1.6, allow_left_overhang=edge_pad + overhang, hole_clear=0.9)
        slot_i += 1

    for c in buckets["barrel_jack"]:
        rot = rot_for_facing(_NATURAL_FACING["barrel_jack"], "left")  # 0° -> opening faces -X LEFT!
        raw_w, raw_h, *_ = physical_size_mm(c, pkg_geo_fn)
        ew, _ = eff_dims(raw_w, raw_h, rot)
        overhang = 0.85
        target_cx = ew / 2.0 - overhang
        commit(c, target_cx, left_y_slots[slot_i], rot, gap=1.6, allow_left_overhang=edge_pad + overhang, hole_clear=0.9)
        slot_i += 1

    # ── 3. POWER CONDITIONING (Directly right of Power Ingress, feeding MCU) ─
    pwr_anchor_x = board_w * 0.24
    pwr_anchor_y = board_h * 0.44
    for idx, c in enumerate(buckets["power_stage"]):
        # Prefer sitting next to connected power ingress or main brain
        tx, ty = net_centroid(str(c.get("ref", "")), pwr_anchor_x, pwr_anchor_y + idx * 7.0)
        # Keep power stage cleanly in the left-mid quadrant (between USB edge & MCU)
        tx = min(max(tx, board_w * 0.19), board_w * 0.36)
        ty = min(max(ty, board_h * 0.26), board_h * 0.72)
        commit(c, tx, ty + (idx % 3 - 1) * 5.2, 0.0, gap=1.4)

    # ── 4. RELAY & DRIVER IC (Right / Bottom-Right High-Current Quadrant) ────
    for idx, c in enumerate(buckets["relay"]):
        raw_w, raw_h, *_ = physical_size_mm(c, pkg_geo_fn)
        tx = board_w - edge_pad - raw_w / 2.0 - 1.2
        ty = board_h * 0.62 - idx * (raw_h + 3.0)
        commit(c, tx, ty, 0.0, gap=1.8)

    for idx, c in enumerate(buckets["driver_ic"]):
        tx = board_w * 0.74
        ty = board_h * 0.56 + idx * 8.5
        # Place between MCU and Relay if relay exists
        tx, ty = net_centroid(str(c.get("ref", "")), tx, ty)
        tx = min(max(tx, board_w * 0.64), board_w * 0.84)
        commit(c, tx, ty, 0.0, gap=1.5)

    # ── 5. TERMINAL BLOCKS (Right edge outward!) ─────────────────────────────
    for idx, c in enumerate(buckets["terminal_io"]):
        rot = rot_for_facing(_NATURAL_FACING["terminal_io"], "right")
        raw_w, raw_h, *_ = physical_size_mm(c, pkg_geo_fn)
        ew, eh = eff_dims(raw_w, raw_h, rot)
        tx = board_w - ew / 2.0 + 0.3
        ty = board_h * (0.72 - idx * 0.24)
        commit(c, tx, ty, rot, gap=1.6, allow_right_overhang=edge_pad + 0.3)

    # ── 6. EDGE CONNECTORS / JST & PIN HEADERS (Bottom Perimeter, outward!) ──
    bottom_items = list(buckets["edge_conn"]) + list(buckets["pin_header"])
    if bottom_items:
        n_bot = len(bottom_items)
        span_start = max(11.0, board_w * 0.20)
        span_end = min(board_w - 11.0, board_w * 0.82)
        for i, c in enumerate(bottom_items):
            cat = classify_component(c)
            rot = rot_for_facing(_NATURAL_FACING.get(cat, "bottom"), "bottom")
            raw_w, raw_h, *_ = physical_size_mm(c, pkg_geo_fn)
            _, eh = eff_dims(raw_w, raw_h, rot)
            if n_bot == 1:
                cx = board_w * 0.50
            else:
                cx = span_start + (span_end - span_start) * (i / (n_bot - 1))
            commit(c, cx, board_h - edge_pad - eh / 2.0 + 0.2, rot, gap=1.5, allow_bottom_overhang=edge_pad + 0.2)

    # ── 7. SENSORS (Outer Top-Left or Left-Top corner, away from heat!) ──────
    for idx, c in enumerate(buckets["sensor"]):
        raw_w, raw_h, *_ = physical_size_mm(c, pkg_geo_fn)
        tx = edge_pad + raw_w / 2.0 + 4.8 + idx * (raw_w + 3.0)
        ty = edge_pad + raw_h / 2.0 + 2.8
        commit(c, tx, ty, 0.0, gap=1.8)

    # ── 8. USER INTERFACE (Buttons & LEDs along Front/Accessible Edge) ───────
    for idx, c in enumerate(buckets["switch_btn"]):
        raw_w, raw_h, *_ = physical_size_mm(c, pkg_geo_fn)
        tx = edge_pad + raw_w / 2.0 + 6.5 + idx * (raw_w + 4.0)
        ty = board_h - edge_pad - raw_h / 2.0 - 1.4
        commit(c, tx, ty, 0.0, gap=1.4)

    for idx, c in enumerate(buckets["led"]):
        # Place visible near bottom-right / front edge OR near its driver
        tx, ty = net_centroid(str(c.get("ref", "")), board_w * 0.30 + idx * 5.0, board_h - 6.0)
        ty = max(ty, board_h * 0.66)
        commit(c, tx, ty, 0.0, gap=1.2)

    # ── 9. CRYSTALS & DECOUPLING PASSIVES (Tight Net-Gravity Orbit!) ─────────
    for c in buckets["crystal"]:
        cx, cy = net_centroid(str(c.get("ref", "")), brain_ref_center[0] - 11.0, brain_ref_center[1] + 8.0)
        commit(c, cx, cy, 0.0, gap=1.1)

    for idx, c in enumerate(buckets["decoupling_cap"]):
        cx, cy = net_centroid(str(c.get("ref", "")), brain_ref_center[0], brain_ref_center[1] + 10.0)
        # Fan multiple decoupling caps into a neat horizontal row below their silicon
        commit(c, cx + ((idx % 4) - 1.5) * 2.8, cy + (idx // 4) * 2.2, 0.0, gap=0.9)

    for idx, c in enumerate(buckets["passive"]):
        cx, cy = net_centroid(str(c.get("ref", "")), brain_ref_center[0] + 6.0, brain_ref_center[1] + 10.0)
        commit(c, cx + ((idx % 5) - 2) * 3.0, cy + (idx // 5) * 2.3, 0.0, gap=0.9)

    return placed, keepout_zones


# ── Exact Rotation-Aware Pad Generator ───────────────────────────────────────

def generate_pads_for_component(
    comp: dict[str, Any],
    pad_w: float,
    pad_h: float,
    n_pads: int,
) -> list[dict[str, Any]]:
    """
    Generate physically accurate pad coordinates (rotated identically with `comp.rotation`)
    for SMD 2-pin, SOT-223, SOIC-8/16, QFP, ESP32-WROOM-32, USB-C, JST, & Terminal blocks.
    """
    cx = comp["x_mm"] + comp["w_mm"] / 2.0
    cy = comp["y_mm"] + comp["h_mm"] / 2.0
    uw = float(comp.get("_unrot_w") or comp["w_mm"])
    uh = float(comp.get("_unrot_h") or comp["h_mm"])
    cat = str(comp.get("_cat") or "")
    rot_deg = float(comp.get("rotation") or 0.0)
    # Match Three.js `theta = -rot_deg`: clockwise rotation on top-down PCB (+X right, +Y down)
    rad = math.radians(rot_deg)
    cos_r = math.cos(rad)
    sin_r = math.sin(rad)

    def place_local_pad(num: int, lx: float, ly: float, pw: float, ph: float) -> dict[str, Any]:
        # CW rotation in +X right / +Y down screen space:
        # (0, +1) bottom rotated +90° -> (-1, 0) left!
        rx = lx * cos_r - ly * sin_r
        ry = lx * sin_r + ly * cos_r
        rpw, rph = (ph, pw) if int(round(rot_deg / 90.0)) % 2 == 1 else (pw, ph)
        return {
            "ref": comp["ref"],
            "pad_num": num,
            "x_mm": round(cx + rx, 3),
            "y_mm": round(cy + ry, 3),
            "w_mm": round(rpw, 3),
            "h_mm": round(rph, 3),
            "net": "",
            "layer": comp.get("layer", "F.Cu"),
        }

    pads: list[dict[str, Any]] = []

    if cat == "rf_mcu":
        # ESP32-WROOM-32: 3-sided castellated pads (left, bottom, right — ZERO pads near TOP antenna!)
        per_side = 12
        y_start = -uh * 0.14
        y_end = uh * 0.44
        for i in range(per_side):
            ly = y_start + (y_end - y_start) * (i / max(1, per_side - 1))
            pads.append(place_local_pad(i + 1, -uw / 2.0 + 0.35, ly, 1.4, 0.75))
            pads.append(place_local_pad(per_side + i + 1, uw / 2.0 - 0.35, ly, 1.4, 0.75))
        for i in range(10):
            lx = -uw * 0.34 + uw * 0.68 * (i / 9.0)
            pads.append(place_local_pad(per_side * 2 + i + 1, lx, uh / 2.0 - 0.35, 0.75, 1.4))
        return pads

    if cat == "usb_conn":
        # 12 SMD signal pads along rear (-Y) edge + 4 structural shield tabs on sides
        for i in range(12):
            lx = -3.0 + 6.0 * (i / 11.0)
            pads.append(place_local_pad(i + 1, lx, -uh * 0.42, 0.35, 1.0))
        for idx, (lx, ly) in enumerate([(-uw * 0.44, -uh * 0.18), (uw * 0.44, -uh * 0.18), (-uw * 0.44, uh * 0.18), (uw * 0.44, uh * 0.18)]):
            pads.append(place_local_pad(13 + idx, lx, ly, 0.9, 1.6))
        return pads

    if "SOT-223" in str(comp.get("footprint", "")).upper() or "1117" in str(comp.get("name", "")).upper():
        # 3 front leads + large thermal heatsink tab on back
        for i, lx in enumerate((-2.3, 0.0, 2.3)):
            pads.append(place_local_pad(i + 1, lx, uh * 0.44, 0.95, 1.4))
        pads.append(place_local_pad(4, 0.0, -uh * 0.42, 3.2, 1.5))
        return pads

    if cat in ("decoupling_cap", "passive", "led", "switch_btn"):
        # Clean 2-pad SMD opposing left/right end caps
        off_x = max(0.35, uw * 0.36)
        pads.append(place_local_pad(1, -off_x, 0.0, min(pad_w, uw * 0.42), min(pad_h, uh * 0.92)))
        pads.append(place_local_pad(2, off_x, 0.0, min(pad_w, uw * 0.42), min(pad_h, uh * 0.92)))
        return pads

    if cat in ("edge_conn", "pin_header", "terminal_io"):
        cnt = max(2, min(8, n_pads))
        for i in range(cnt):
            lx = -uw * 0.32 + uw * 0.64 * (i / max(1, cnt - 1))
            pads.append(place_local_pad(i + 1, lx, 0.0, min(pad_w, 1.3), min(pad_h, 1.3)))
        return pads

    if cat == "power_stage" and str(comp.get("ref", "")).upper().startswith("U"):
        # Regulators (LM2596, AMS1117, LM7805, LDO, Buck) always have >= 4 pads (VIN, GND, VOUT, TAB)
        n_pads = max(n_pads, 4)

    if cat == "main_mcu" and any(k in str(comp.get("footprint", "")).upper() for k in ("TQFP-32", "LQFP-32")):
        # True 4-sided TQFP-32 pad array (8 pins per side)
        per = 8
        span = min(uw, uh) * 0.68
        for i in range(per):
            off = -span / 2.0 + span * (i / (per - 1))
            pads.append(place_local_pad(i + 1, -uw * 0.46, off, 1.2, 0.45))           # Left
            pads.append(place_local_pad(per + i + 1, off, uh * 0.46, 0.45, 1.2))      # Bottom
            pads.append(place_local_pad(per * 2 + i + 1, uw * 0.46, -off, 1.2, 0.45)) # Right
            pads.append(place_local_pad(per * 3 + i + 1, -off, -uh * 0.46, 0.45, 1.2))# Top
        return pads

    # Default dual-inline (SOIC, SOP, SSOP, TSSOP, DIP, Driver IC, Relay, Regulator, Barrel Jack)
    # ALWAYS space pin rows along the LONG body axis so adjacent IC pins never overlap!
    rows = max(1, (n_pads + 1) // 2)
    long_is_x = uw >= uh and n_pads >= 6
    if long_is_x:
        span = max(0.8, uw - 1.1) if n_pads >= 8 else uw * 0.72
        pitch_mm = span / max(1, rows - 1) if rows > 1 else span
        pw_d = min(max(0.35, min(pad_w, pad_h)), pitch_mm * 0.56)
        ph_d = min(1.45, max(pad_w, pad_h, 0.9), max(0.7, uh * 0.42))
        for i in range(n_pads):
            side = i % 2  # 0 = top edge (-Y), 1 = bottom edge (+Y)
            row = i // 2
            lx = (-span / 2.0 + span * (row / max(1, rows - 1))) if rows > 1 else 0.0
            ly = (-uh / 2.0 + ph_d * 0.25) if side == 0 else (uh / 2.0 - ph_d * 0.25)
            pads.append(place_local_pad(i + 1, lx, ly, pw_d, ph_d))
        return pads

    span = max(0.8, uh - 1.1) if n_pads >= 8 else uh * 0.72
    pitch_mm = span / max(1, rows - 1) if rows > 1 else span
    pw_d = min(1.45, max(pad_w, pad_h, 0.9), max(0.7, uw * 0.42))
    ph_d = min(max(0.35, min(pad_w, pad_h)), pitch_mm * 0.56) if rows > 1 else min(pad_h, uh * 0.6)
    for i in range(n_pads):
        side = i % 2
        row = i // 2
        lx = (-uw / 2.0 + pw_d * 0.25) if side == 0 else (uw / 2.0 - pw_d * 0.25)
        ly = (-span / 2.0 + span * (row / max(1, rows - 1))) if rows > 1 else 0.0
        pads.append(place_local_pad(i + 1, lx, ly, pw_d, ph_d))
    return pads
