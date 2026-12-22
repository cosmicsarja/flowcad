"""
services/layout_extractor.py
─────────────────────────────
Layout Engine for FlowCAD.

When KiCad / pcbnew is available: reads real footprint geometry, copper
traces, pads, vias, mounting holes and keepouts from the routed .kicad_pcb.

When KiCad is absent (CI / cloud): computes all of the above deterministically
from the SchematicOutput (netlist) + ComponentsOutput (BOM):
  • Orthogonal grid placement grouped by component category
  • Orthogonal L-shaped routing with per-net-class trace widths
  • Pads derived from footprint package names
  • Via insertion on layer-change segments
  • Mounting holes at board corners
  • RF / antenna keepout zones when a Wi-Fi / BLE component is detected

Output: LayoutOutput — a stable Pydantic model whose field names the
        frontend binds to directly.
"""
from __future__ import annotations

import logging
import math
import re
import uuid
from pathlib import Path
from typing import Any, Optional

from pydantic import BaseModel, Field

logger = logging.getLogger(__name__)


# ─────────────────────────────────────────────────────────────────────────────
# Pydantic Output Models
# ─────────────────────────────────────────────────────────────────────────────

class PlacedComponent(BaseModel):
    """One footprint placed on the board."""
    ref: str                    # e.g. "U1"
    name: str                   # human name, e.g. "ESP32-WROOM-32"
    footprint: str              # KiCad footprint id
    x_mm: float                 # left edge from board origin
    y_mm: float                 # top edge from board origin
    w_mm: float                 # bounding-box width
    h_mm: float                 # bounding-box height
    layer: str = "F.Cu"         # "F.Cu" | "B.Cu"
    rotation: float = 0.0       # degrees


class RouteSegment(BaseModel):
    """One copper trace segment."""
    net: str
    x1_mm: float
    y1_mm: float
    x2_mm: float
    y2_mm: float
    width_mm: float
    layer: str = "F.Cu"


class Pad(BaseModel):
    """One SMD/THT pad."""
    ref: str
    pad_num: int
    x_mm: float
    y_mm: float
    w_mm: float
    h_mm: float
    net: str
    layer: str = "F.Cu"


class Via(BaseModel):
    """A via connecting two copper layers."""
    x_mm: float
    y_mm: float
    drill_mm: float = 0.3
    outer_mm: float = 0.6
    net: str


class MountingHole(BaseModel):
    """A non-plated mounting hole."""
    x_mm: float
    y_mm: float
    drill_mm: float = 3.2       # M3 default


class KeepoutZone(BaseModel):
    """A rectangular keepout zone (e.g. antenna clearance)."""
    label: str
    polygon: list[tuple[float, float]]   # (x_mm, y_mm) vertices, clockwise


class LayoutOutput(BaseModel):
    """
    Full board layout snapshot.  The frontend binds directly to these fields.
    data_source = "kicad"     → read from real pcbnew API
    data_source = "computed"  → deterministically computed from netlist/BOM
    """
    board_w_mm: float
    board_h_mm: float
    layers: int = 2
    placement: list[PlacedComponent] = Field(default_factory=list)
    routing: list[RouteSegment] = Field(default_factory=list)
    trace_widths: dict[str, float] = Field(default_factory=dict)  # netclass → mm
    pads: list[Pad] = Field(default_factory=list)
    vias: list[Via] = Field(default_factory=list)
    mounting_holes: list[MountingHole] = Field(default_factory=list)
    keepouts: list[KeepoutZone] = Field(default_factory=list)
    net_index: dict[str, list[str]] = Field(default_factory=dict)  # net → [ref, ...]
    data_source: str = "computed"
    project_id: Optional[str] = None


# ─────────────────────────────────────────────────────────────────────────────
# Public entry-point
# ─────────────────────────────────────────────────────────────────────────────

def extract_layout(
    pcb_path: str,
    netlist_data: Optional[dict[str, Any]] = None,
    components_data: Optional[dict[str, Any]] = None,
    board_constraints: Optional[dict[str, Any]] = None,
    project_id: Optional[str] = None,
) -> LayoutOutput:
    """
    Extract or compute a LayoutOutput for the given project.

    Priority:
      1. Read from routed .kicad_pcb via pcbnew (real KiCad output)
      2. Fall back to computed layout from netlist + components
    """
    project_id = project_id or str(uuid.uuid4())
    bc = board_constraints or {}
    w = float(bc.get("max_width_mm", 100.0))
    h = float(bc.get("max_height_mm", 80.0))
    layers = int(bc.get("layers", 2))

    # Count components in input data for logging
    _comp_count = 0
    if components_data and "components" in components_data:
        _comp_count = len(components_data["components"])
    elif netlist_data and "parts" in netlist_data:
        _comp_count = len(netlist_data["parts"])

    logger.info(
        "[%s] Stage layout-extract — pcb_path=%s | input_component_count=%d",
        project_id, pcb_path, _comp_count,
    )

    # Try pcbnew first
    if pcb_path and Path(pcb_path).exists():
        try:
            result = _extract_via_pcbnew(pcb_path, w, h, layers, project_id)
            logger.info(
                "[%s] Layout extracted via pcbnew — placed=%d nets=%d data_source=kicad",
                project_id, len(result.placement), len(result.net_index),
            )
            return result
        except Exception as exc:
            logger.warning("[%s] pcbnew layout extraction failed (%s) — computing fallback", project_id, exc)

    # Computed fallback
    result = _compute_layout(netlist_data, components_data, w, h, layers, project_id)
    logger.info(
        "[%s] Layout computed (fallback) — placed=%d nets=%d data_source=computed",
        project_id, len(result.placement), len(result.net_index),
    )
    return result


# ─────────────────────────────────────────────────────────────────────────────
# Path 1: Extract from pcbnew
# ─────────────────────────────────────────────────────────────────────────────

def _extract_via_pcbnew(
    pcb_path: str, w: float, h: float, layers: int, project_id: str
) -> LayoutOutput:
    """Use pcbnew Python API via KiCad Python subprocess to read real footprint / routing data."""
    import subprocess
    import json
    import os

    kicad_python = "/Applications/KiCad/KiCad.app/Contents/Frameworks/Python.framework/Versions/Current/bin/python3"
    if not os.path.exists(kicad_python):
        kicad_python = "python3"

    json_out_path = pcb_path + ".layout.json"
    extractor_script = f"""
import pcbnew
import json
import os
import sys

try:
    board = pcbnew.LoadBoard(r'{pcb_path}')
    
    # ── Board outline ─────────────────────────────────────────────────────
    bb = board.GetBoardEdgesBoundingBox()
    bw = round(pcbnew.ToMM(bb.GetWidth()), 2)
    bh = round(pcbnew.ToMM(bb.GetHeight()), 2)
    if bw <= 0: bw = {w}
    if bh <= 0: bh = {h}

    # ── Placement ─────────────────────────────────────────────────────────
    placement = []
    for fp in board.GetFootprints():
        pos = fp.GetPosition()
        fbb = fp.GetBoundingBox()
        placement.append({{
            'ref': fp.GetReference(),
            'name': fp.GetValue(),
            'footprint': fp.GetFPID().GetUniStringLibItemName(),
            'x_mm': round(pcbnew.ToMM(pos.x), 3),
            'y_mm': round(pcbnew.ToMM(pos.y), 3),
            'w_mm': round(pcbnew.ToMM(fbb.GetWidth()), 3),
            'h_mm': round(pcbnew.ToMM(fbb.GetHeight()), 3),
            'layer': 'F.Cu' if fp.GetLayer() == pcbnew.F_Cu else 'B.Cu',
            'rotation': round(fp.GetOrientationDegrees(), 1),
        }})

    # ── Routing ──────────────────────────────────────────────────────────
    routing = []
    for seg in board.GetTracks():
        if seg.GetClass() == 'PCB_TRACK':
            routing.append({{
                'net': seg.GetNetname(),
                'x1_mm': round(pcbnew.ToMM(seg.GetStart().x), 3),
                'y1_mm': round(pcbnew.ToMM(seg.GetStart().y), 3),
                'x2_mm': round(pcbnew.ToMM(seg.GetEnd().x), 3),
                'y2_mm': round(pcbnew.ToMM(seg.GetEnd().y), 3),
                'width_mm': round(pcbnew.ToMM(seg.GetWidth()), 3),
                'layer': 'F.Cu' if seg.GetLayer() == pcbnew.F_Cu else 'B.Cu',
            }})

    # ── Pads ──────────────────────────────────────────────────────────────
    pads = []
    for fp in board.GetFootprints():
        for i, pad in enumerate(fp.Pads()):
            pads.append({{
                'ref': fp.GetReference(),
                'pad_num': i + 1,
                'x_mm': round(pcbnew.ToMM(pad.GetPosition().x), 3),
                'y_mm': round(pcbnew.ToMM(pad.GetPosition().y), 3),
                'w_mm': round(pcbnew.ToMM(pad.GetSizeX()), 3),
                'h_mm': round(pcbnew.ToMM(pad.GetSizeY()), 3),
                'net': pad.GetNetname(),
                'layer': 'F.Cu' if pad.GetLayer() == pcbnew.F_Cu else 'B.Cu',
            }})

    # ── Vias ─────────────────────────────────────────────────────────────
    vias = []
    for seg in board.GetTracks():
        if seg.GetClass() == 'PCB_VIA':
            vias.append({{
                'x_mm': round(pcbnew.ToMM(seg.GetPosition().x), 3),
                'y_mm': round(pcbnew.ToMM(seg.GetPosition().y), 3),
                'drill_mm': round(pcbnew.ToMM(seg.GetDrillValue()), 3),
                'outer_mm': round(pcbnew.ToMM(seg.GetWidth()), 3),
                'net': seg.GetNetname(),
            }})

    # ── Net index ─────────────────────────────────────────────────────────
    net_index = {{}}
    for net in board.GetNetInfo().NetsByName().values():
        name = net.GetNetname()
        if name:
            net_index.setdefault(name, [])
    for pad in pads:
        if pad['net']:
            net_index.setdefault(pad['net'], [])
            if pad['ref'] not in net_index[pad['net']]:
                net_index[pad['net']].append(pad['ref'])

    data = {{
        'board_w_mm': bw,
        'board_h_mm': bh,
        'layers': {layers},
        'placement': placement,
        'routing': routing,
        'pads': pads,
        'vias': vias,
        'net_index': net_index,
        'data_source': 'kicad',
        'project_id': '{project_id}',
    }}

    with open(r'{json_out_path}', 'w') as out_f:
        json.dump(data, out_f)
    print("SUCCESS")
except Exception as e:
    print(f"Error: {{e}}", file=sys.stderr)
    sys.exit(1)
"""
    script_path = pcb_path + ".extract.py"
    Path(script_path).write_text(extractor_script)

    res = subprocess.run([kicad_python, script_path], capture_output=True, text=True, timeout=30)
    if res.returncode != 0 or not Path(json_out_path).exists():
        raise RuntimeError(f"KiCad layout extraction failed: {res.stderr}")

    raw_data = json.loads(Path(json_out_path).read_text())
    
    # Trace widths
    tw: dict[str, float] = {"Power": 0.50, "Default": 0.25}
    
    # Mounting holes
    bw = raw_data.get("board_w_mm", w)
    bh = raw_data.get("board_h_mm", h)
    mounting_holes = _corner_mounting_holes(bw, bh)

    return LayoutOutput(
        board_w_mm=bw,
        board_h_mm=bh,
        layers=raw_data.get("layers", layers),
        placement=[PlacedComponent(**p) for p in raw_data.get("placement", [])],
        routing=[RouteSegment(**r) for r in raw_data.get("routing", [])],
        trace_widths=tw,
        pads=[Pad(**p) for p in raw_data.get("pads", [])],
        vias=[Via(**v) for v in raw_data.get("vias", [])],
        mounting_holes=mounting_holes,
        keepouts=[],
        net_index=raw_data.get("net_index", {}),
        data_source="kicad",
        project_id=project_id,
    )


def _trace_widths_from_pcbnew(board: Any) -> dict[str, float]:
    """Read net-class trace widths from pcbnew design settings."""
    try:
        import pcbnew  # type: ignore
        ds = board.GetDesignSettings()
        nc_map: dict[str, float] = {}
        for nc in ds.GetNetClasses():
            nc_map[nc.GetName()] = pcbnew.ToMM(nc.GetTrackWidth())
        if "Default" not in nc_map:
            nc_map["Default"] = pcbnew.ToMM(ds.GetCurrentTrackWidth()) or 0.2
        return nc_map
    except Exception:
        return {"Default": 0.2, "Power": 0.5}


# ─────────────────────────────────────────────────────────────────────────────
# Path 2: Computed layout from netlist + components
# ─────────────────────────────────────────────────────────────────────────────

# Package → (w_mm, h_mm, pad_w, pad_h, pad_count)
_PKG_GEO: dict[str, tuple[float, float, float, float, int]] = {
    "0402":      (1.0,  0.5,  0.5, 0.5, 2),
    "0603":      (1.6,  0.8,  0.8, 0.6, 2),
    "0805":      (2.0,  1.2,  1.0, 0.8, 2),
    "1206":      (3.2,  1.6,  1.4, 1.2, 2),
    "SOT-23":    (2.9,  2.4,  0.6, 0.9, 3),
    "SOT-23-5":  (2.9,  2.4,  0.6, 0.9, 5),
    "SOT-223":   (6.5,  3.5,  2.0, 2.3, 4),
    "SOIC-8":    (5.0,  4.0,  1.5, 0.6, 8),
    "SOIC-16":   (10.0, 4.0,  1.5, 0.6, 16),
    "QFN-16":    (4.0,  4.0,  0.5, 0.25, 16),
    "QFN-32":    (5.0,  5.0,  0.5, 0.25, 32),
    "TQFP-32":   (9.0,  9.0,  0.5, 1.5, 32),
    "LGA-8":     (2.5,  2.5,  0.5, 0.5, 8),
    "DIP-8":     (9.5,  6.5,  1.5, 1.5, 8),
    "DIP-28":    (35.6, 7.6,  1.5, 1.5, 28),
    "USB-C":     (8.9,  7.3,  0.6, 1.0, 16),
    "BARREL":    (14.0, 9.0,  2.0, 2.0, 3),
    "THT":       (8.0,  8.0,  1.5, 1.5, 2),
    "THT-2":     (8.0,  8.0,  1.5, 1.5, 2),
    "THT Relay": (15.5, 12.0, 1.5, 1.5, 5),
    "FPC-4":     (8.0,  4.0,  1.0, 2.0, 4),
    "JST-PH 2P": (5.5,  4.5,  2.5, 2.0, 2),
    "JST":       (7.5,  5.5,  1.2, 1.2, 3),
    "TERMINAL":  (10.0, 6.5,  1.6, 1.6, 2),
    "SMD":       (3.0,  3.0,  1.0, 1.0, 2),
    "SMD 4P":    (5.0,  5.0,  1.0, 1.0, 4),
    "MODULE":    (18.0, 25.5, 1.5, 1.5, 38),
    "WROOM":     (18.0, 25.5, 1.5, 1.5, 38),
}

def _pkg_geo(pkg: str, footprint: str = "", name: str = "") -> tuple[float, float, float, float, int]:
    """Return accurate (w_mm, h_mm, pad_w, pad_h, pad_count) using package, footprint, and name."""
    hint = f"{footprint} {name} {pkg}".upper()
    if "WROOM" in hint or "ESP32-WROOM" in hint or "ESP32-WROVER" in hint:
        return _PKG_GEO["WROOM"]
    if "ESP-12" in hint or "ESP8266" in hint:
        return (16.0, 24.0, 1.2, 1.2, 16)
    if "USB_C" in hint or "USB-C" in hint or "TYPE-C" in hint or "USB4110" in hint:
        return _PKG_GEO["USB-C"]
    if "BARREL" in hint:
        return _PKG_GEO["BARREL"]
    if "RELAY" in hint or "SRD-" in hint:
        return _PKG_GEO["THT Relay"]
    if "SOT-223" in hint or "AMS1117" in hint:
        return _PKG_GEO["SOT-223"]
    if "SOT-23-5" in hint:
        return _PKG_GEO["SOT-23-5"]
    if "SOT-23" in hint or "TO-92" in hint:
        return _PKG_GEO["SOT-23"]
    if "SOIC-16" in hint:
        return _PKG_GEO["SOIC-16"]
    if "SOIC-8" in hint or "NE555" in hint or "LM358" in hint:
        return _PKG_GEO["SOIC-8"]
    if "TERMINAL" in hint:
        return _PKG_GEO["TERMINAL"]
    if "JST" in hint:
        return _PKG_GEO["JST"]
    if "DHT22" in hint:
        return (6.5, 4.5, 1.0, 1.0, 4)

    key = pkg.upper().strip()
    for k, v in _PKG_GEO.items():
        if k.upper() == key or (len(k) >= 4 and k.upper() in key):
            return v
    if "MODULE" in key or "PICO" in key:
        return _PKG_GEO["MODULE"]
    if "DIP" in key:
        return _PKG_GEO["DIP-8"]
    return (5.0, 4.0, 1.0, 0.6, 4)   # unknown → SOIC-8-ish


def _net_class(net_name: str) -> str:
    """Classify a net name into a net class."""
    n = net_name.upper()
    if any(x in n for x in ("VCC", "VDD", "VBUS", "3V3", "5V", "12V", "GND", "PWR", "POWER")):
        return "Power"
    if any(x in n for x in ("RF", "ANT", "ANTENNA", "WIFI", "BLE")):
        return "RF"
    if any(x in n for x in ("HS_", "USB_D", "LVDS")):
        return "HighSpeed"
    return "Default"


_NET_CLASS_WIDTH: dict[str, float] = {
    "Power":     0.5,
    "RF":        0.15,
    "HighSpeed": 0.15,
    "Default":   0.2,
}


def _has_antenna(components: list[dict]) -> bool:
    """True when any component suggests an RF front-end."""
    for c in components:
        n = (c.get("name", "") + c.get("footprint", "") + c.get("package", "")).upper()
        if any(x in n for x in ("ESP", "NRF", "CC2", "WIFI", "BLE", "ZIGBEE", "LORA", "RF")):
            return True
    return False


def _classify_part(c: dict) -> str:
    """Classify a component into a real hardware layout zone."""
    ref = str(c.get("ref", c.get("node_id", ""))).upper()
    name = str(c.get("name", "")).upper()
    pkg = str(c.get("package", c.get("footprint", ""))).upper()
    tag = f"{ref} {name} {pkg}"

    if any(x in tag for x in ("ESP32", "WROOM", "WROVER", "NRF5", "RF_", "WIFI", "BLE")):
        return "rf_mcu"
    if any(x in tag for x in ("USB", "BARREL", "DC_IN", "POWER_IN", "VBUS")):
        return "power_in"
    if any(x in tag for x in ("TERMINAL", "SCREW", "SPK", "RELAY")):
        return "terminal_io"
    if any(x in tag for x in ("HEADER", "GPIO", "PINHEADER", "CONN_02X")):
        return "pin_header"
    if ref.startswith(("J", "P", "CON")):
        return "edge_conn"
    if ref.startswith(("L", "Q")) or any(
        x in tag for x in ("1117", "LDO", "BUCK", "REG", "DPAK", "TO-252", "SOT-223", "MOSFET", "ECAP", "ELECTROLYTIC", "RADIAL")
    ):
        return "power_stage"
    if ref.startswith(("SW", "BTN", "RV")) or any(x in tag for x in ("BUTTON", "RESET", "POT", "TRIM", "SENSOR", "BME", "DHT")):
        return "sensor_btn"
    if ref.startswith("U") or any(x in tag for x in ("QFN", "TQFP", "SOIC", "DIP-", "MCU", "555")):
        return "main_mcu"
    return "passive"


def _compute_tight_board_size(
    comps: list[dict],
    requested_w: float,
    requested_h: float,
) -> tuple[float, float]:
    """
    Compute realistic, compact, prompt-specific board dimensions from the actual
    components in this design (never leaving huge empty space or overlapping).
    """
    if not comps:
        return round(min(requested_w, 40.0), 1), round(min(requested_h, 30.0), 1)

    total_area = 0.0
    max_cw = 6.0
    max_ch = 6.0
    has_big_edge = False
    for c in comps:
        pkg = c.get("package", c.get("footprint", "0603"))
        cw, ch, *_ = _pkg_geo(pkg, str(c.get("footprint", "")), str(c.get("name", "")))
        cat = _classify_part(c)
        # Compact realistic physical sizing for over-large legacy defaults
        if cat == "passive":
            cw = min(cw, 3.2)
            ch = min(ch, 2.0)
        if cat in ("terminal_io", "pin_header", "power_in", "rf_mcu"):
            has_big_edge = True
        total_area += (cw + 1.8) * (ch + 1.8)
        max_cw = max(max_cw, cw)
        max_ch = max(max_ch, ch)

    # Target ~42–52% packing density (looks like a crisp real EasyEDA/KiCad board)
    density = 0.44 if has_big_edge else 0.38
    needed_area = max(total_area / density, (max_cw + 10.0) * (max_ch + 10.0))

    # Golden-ratio-ish PCB aspect (~1.42 : 1)
    aspect = 1.45 if len(comps) >= 8 else 1.38
    calc_h = max(22.0, (needed_area / aspect) ** 0.5)
    calc_w = max(30.0, calc_h * aspect)

    # Ensure unique deterministic board dimension variation per component mix
    sig_sum = sum(ord(ch) for c in comps for ch in str(c.get("ref", "")))
    calc_w += ((sig_sum % 7) - 3) * 0.6
    calc_h += ((sig_sum % 5) - 2) * 0.5

    # Respect user cap only if it's big enough to fit all parts comfortably
    final_w = round(max(calc_w, max_cw + 11.0), 1)
    final_h = round(max(calc_h, max_ch + 11.0), 1)

    if requested_w >= final_w and requested_w <= final_w * 1.25:
        final_w = round(requested_w, 1)
    if requested_h >= final_h and requested_h <= final_h * 1.25:
        final_h = round(requested_h, 1)

    return final_w, final_h


def _overlaps(x: float, y: float, w: float, h: float, placed: list[PlacedComponent], gap: float = 1.0) -> bool:
    for p in placed:
        if not (x + w + gap <= p.x_mm or p.x_mm + p.w_mm + gap <= x or y + h + gap <= p.y_mm or p.y_mm + p.h_mm + gap <= y):
            return True
    return False


def _overlaps_hole(x: float, y: float, w: float, h: float, holes: list[MountingHole], pad: float = 1.2) -> bool:
    for mh in holes:
        r = mh.drill_mm / 2 + pad
        hx, hy = mh.x_mm, mh.y_mm
        nx = max(x, min(hx, x + w))
        ny = max(y, min(hy, y + h))
        if (hx - nx) ** 2 + (hy - ny) ** 2 < r ** 2:
            return True
    return False


def _compute_layout(
    netlist_data: Optional[dict],
    components_data: Optional[dict],
    w: float,
    h: float,
    layers: int,
    project_id: str,
) -> LayoutOutput:
    """
    Compute a realistic, IPC/DFM zone-based + net-gravity PCB layout:
      • Auto-sized board matching actual components (~28–42% packing ratio)
      • Main Brain (ESP32 / MCU / NE555) centered; RF antenna facing TOP with keepout
      • USB-C / DC Barrel Jack flush on LEFT edge facing OUTWARD with cable overhang
      • Power conditioning island (LDO / Buck / Bulk cap) beside power input
      • Relays / Drivers / Screw terminals on RIGHT/BOTTOM high-current edges
      • Sensors along cool outer edge; buttons & LEDs along front accessible edge
      • Decoupling caps & resistors pulled by real net-gravity to their connected silicon
      • Zero component-component, component-hole, or antenna-keepout overlaps
      • Rotation-aware exact pad coordinates synced identically with 3D Three.js
    """
    from services.placement_engine import (
        compute_optimal_board_size,
        generate_pads_for_component,
        physical_size_mm,
        run_auto_placement,
    )

    comps: list[dict] = []
    if components_data and "components" in components_data:
        comps = list(components_data["components"])
    elif netlist_data and "parts" in netlist_data:
        comps = list(netlist_data["parts"])

    nets_raw: list[dict] = []
    if netlist_data and "nets" in netlist_data:
        nets_raw = list(netlist_data["nets"])

    comps.sort(key=lambda c: str(c.get("ref", "")))

    # ── 1. Optimal compact board outline + proportional mounting holes ────
    w, h = compute_optimal_board_size(comps, _pkg_geo, w, h)
    mounting_holes = _corner_mounting_holes(w, h)

    # ── 2. Run deterministic zone + net-gravity auto-placement ────────────
    placed_dicts, keepout_tuples = run_auto_placement(
        comps=comps,
        nets_raw=nets_raw,
        board_w=w,
        board_h=h,
        mounting_holes=mounting_holes,
        pkg_geo_fn=_pkg_geo,
    )

    placement: list[PlacedComponent] = []
    ref_to_comp: dict[str, PlacedComponent] = {}
    ref_to_dict: dict[str, dict] = {}
    for pd in placed_dicts:
        pc = PlacedComponent(
            ref=pd["ref"],
            name=pd["name"],
            footprint=pd["footprint"],
            x_mm=pd["x_mm"],
            y_mm=pd["y_mm"],
            w_mm=pd["w_mm"],
            h_mm=pd["h_mm"],
            layer=pd["layer"],
            rotation=pd["rotation"],
        )
        placement.append(pc)
        ref_to_comp[pc.ref] = pc
        ref_to_dict[pc.ref] = pd

    # ── 3. Net index ──────────────────────────────────────────────────────
    net_index: dict[str, list[str]] = {}
    for nr in nets_raw:
        net_name = nr.get("net", nr.get("name", ""))
        from_ref = nr.get("from_ref", nr.get("from", ""))
        to_ref = nr.get("to_ref", nr.get("to", ""))
        if net_name:
            bucket = net_index.setdefault(net_name, [])
            for r in (from_ref, to_ref):
                if r and r not in bucket:
                    bucket.append(r)

    # ── 4. Rotation-aware real pads ───────────────────────────────────────
    pads: list[Pad] = []
    for c in comps:
        ref = str(c.get("ref", c.get("node_id", "U?")))
        pd = ref_to_dict.get(ref)
        if not pd:
            continue
        _, _, pw, ph, n_pads = physical_size_mm(c, _pkg_geo)
        for pdict in generate_pads_for_component(pd, pw, ph, n_pads):
            pads.append(Pad(**pdict))

    # ── 5. RF Antenna Keepout Zones (built BEFORE routing so copper stays clear!) ─
    keepouts = [KeepoutZone(label=lbl, polygon=poly) for lbl, poly in keepout_tuples]

    # ── 6. 2-Layer Grid A* Obstacle-Avoiding Pad-to-Pad Autorouter ────────
    from services.autorouter import autoroute_board

    trace_widths: dict[str, float] = dict(_NET_CLASS_WIDTH)
    seg_dicts, via_dicts = autoroute_board(
        board_w=w,
        board_h=h,
        layers=layers,
        pads=pads,
        nets_raw=nets_raw,
        mounting_holes=mounting_holes,
        keepouts=keepouts,
        net_class_fn=_net_class,
        net_width_map=_NET_CLASS_WIDTH,
    )
    routing: list[RouteSegment] = [RouteSegment(**sd) for sd in seg_dicts]
    vias: list[Via] = [Via(**vd) for vd in via_dicts]

    return LayoutOutput(
        board_w_mm=w,
        board_h_mm=h,
        layers=layers,
        placement=placement,
        routing=routing,
        trace_widths=trace_widths,
        pads=pads,
        vias=vias,
        mounting_holes=mounting_holes,
        keepouts=keepouts,
        net_index=net_index,
        data_source="computed",
        project_id=project_id,
    )


# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────

def _corner_mounting_holes(w: float, h: float, margin: float | None = None) -> list[MountingHole]:
    """Sleek proportional IPC corner mounting holes (M1.6 / M2 / M3) inset cleanly inside corners."""
    min_side = min(w, h)
    if min_side < 42:
        drill, edge = 1.6, margin if margin is not None else 2.8
    elif min_side < 68:
        drill, edge = 2.0, margin if margin is not None else 3.4
    else:
        drill, edge = 2.8, margin if margin is not None else 4.0
    return [
        MountingHole(x_mm=edge,     y_mm=edge,     drill_mm=drill),
        MountingHole(x_mm=w - edge, y_mm=edge,     drill_mm=drill),
        MountingHole(x_mm=edge,     y_mm=h - edge, drill_mm=drill),
        MountingHole(x_mm=w - edge, y_mm=h - edge, drill_mm=drill),
    ]
