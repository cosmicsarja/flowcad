"""
routers/models3d.py
───────────────────
Serves & resolves official KiCad `.step` 3D component models from
`backend/kicad_packages3d/` (cloned from gitlab.com/kicad/libraries/kicad-packages3D).

Endpoints:
  GET /models3d/index
      Returns count, library names, and availability status.
  GET /models3d/resolve?footprint=...&ref=...&name=...
      Smart resolver: exact `Lib:Footprint` -> normalized stem -> package token match.
  GET /models3d/file/{rel_path}
      Safely streams the `.step` CAD file (path-traversal protected).
"""
from __future__ import annotations

import logging
import os
import re
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/models3d", tags=["3d-models"])

_BACKEND_DIR = Path(__file__).resolve().parent.parent


def _pick_existing_dir(env_key: str, candidates: list[Path]) -> Path:
    override = os.environ.get(env_key, "").strip()
    if override:
        return Path(override).resolve()
    for c in candidates:
        if c.exists():
            return c.resolve()
    return candidates[0].resolve()


_REPO_ROOT = _pick_existing_dir(
    "KICAD_3D_DIR",
    [
        _BACKEND_DIR / "kicad_packages3d",
        Path("/usr/share/kicad/3dmodels"),
        Path("/Applications/KiCad/KiCad.app/Contents/SharedSupport/3dmodels"),
    ],
)
_FP_ROOT = _pick_existing_dir(
    "KICAD_FOOTPRINTS_DIR",
    [
        _BACKEND_DIR / "kicad_footprints",
        Path("/usr/share/kicad/footprints"),
        Path("/Applications/KiCad/KiCad.app/Contents/SharedSupport/footprints"),
    ],
)

# Cached lookup maps — 3D STEP models
_INDEX_LOADED = False
_BY_KEY: dict[str, str] = {}       # "lib_lower:stem_lower" -> rel posix path
_BY_STEM: dict[str, list[str]] = {}  # "stem_lower" -> [rel posix paths]
_ALL_ENTRIES: list[tuple[str, str, str]] = []  # (lib_lower, stem_lower, rel_path)
_LIB_COUNTS: dict[str, int] = {}

# Cached lookup maps — official .kicad_mod footprints
_FP_INDEX_LOADED = False
_FP_BY_KEY: dict[str, Path] = {}
_FP_LIB_COUNTS: dict[str, int] = {}


def _ensure_index() -> None:
    global _INDEX_LOADED
    if _INDEX_LOADED:
        return
    _INDEX_LOADED = True
    if not _REPO_ROOT.exists():
        logger.warning("KiCad 3D library directory not found: %s", _REPO_ROOT)
        return

    count = 0
    for lib_dir in sorted(_REPO_ROOT.iterdir()):
        if not lib_dir.is_dir() or not lib_dir.name.endswith(".3dshapes"):
            continue
        lib_name = lib_dir.name[:-len(".3dshapes")]
        lib_low = lib_name.lower()
        lib_count = 0
        for fp in lib_dir.iterdir():
            if not fp.is_file() or fp.suffix.lower() not in {".step", ".stp"}:
                continue
            rel = f"{lib_dir.name}/{fp.name}"
            stem_low = fp.stem.lower()
            _BY_KEY[f"{lib_low}:{stem_low}"] = rel
            _BY_STEM.setdefault(stem_low, []).append(rel)
            _ALL_ENTRIES.append((lib_low, stem_low, rel))
            lib_count += 1
            count += 1
        if lib_count:
            _LIB_COUNTS[lib_name] = lib_count

    logger.info("Indexed %d official KiCad STEP models across %d libraries", count, len(_LIB_COUNTS))


def _ensure_fp_index() -> None:
    global _FP_INDEX_LOADED
    if _FP_INDEX_LOADED:
        return
    _FP_INDEX_LOADED = True
    if not _FP_ROOT.exists():
        logger.warning("KiCad footprints directory not found: %s", _FP_ROOT)
        return

    total = 0
    for lib_dir in sorted(_FP_ROOT.iterdir()):
        if not lib_dir.is_dir() or not lib_dir.name.endswith(".pretty"):
            continue
        lib_name = lib_dir.name[:-len(".pretty")]
        lib_low = lib_name.lower()
        c = 0
        for fp in lib_dir.iterdir():
            if fp.is_file() and fp.suffix == ".kicad_mod":
                _FP_BY_KEY[f"{lib_low}:{fp.stem.lower()}"] = fp
                c += 1
                total += 1
        if c:
            _FP_LIB_COUNTS[lib_name] = c
    logger.info("Indexed %d official KiCad footprints across %d .pretty libraries", total, len(_FP_LIB_COUNTS))


def _parse_kicad_mod_summary(path: Path) -> dict:
    """Extract real 3D model ref, pads, and courtyard bounds from a .kicad_mod file."""
    text = path.read_text(encoding="utf-8", errors="ignore")
    model_match = re.search(r'\(model\s+"([^"]+)"', text)
    model_ref = model_match.group(1) if model_match else None

    # Parse (pad "1" smd roundrect (at x y [rot]) (size w h) ...)
    pads = []
    min_x = min_y = float("inf")
    max_x = max_y = float("-inf")
    for pm in re.finditer(
        r'\(pad\s+"?([^"\s)]+)"?\s+(smd|thru_hole|np_thru_hole)\s+\w+\s+\(at\s+([-\d.]+)\s+([-\d.]+)(?:\s+[-\d.]+)?\)\s+\(size\s+([-\d.]+)\s+([-\d.]+)\)',
        text,
    ):
        num, ptype, ax, ay, sw, sh = pm.group(1), pm.group(2), float(pm.group(3)), float(pm.group(4)), float(pm.group(5)), float(pm.group(6))
        pads.append({"num": num, "type": ptype, "x_mm": ax, "y_mm": ay, "w_mm": sw, "h_mm": sh})
        min_x = min(min_x, ax - sw / 2)
        max_x = max(max_x, ax + sw / 2)
        min_y = min(min_y, ay - sh / 2)
        max_y = max(max_y, ay + sh / 2)

    # Also expand with F.CrtYd rect/lines when present for true courtyard bbox
    for cm in re.finditer(r'\(fp_(?:line|rect)\s+\(start\s+([-\d.]+)\s+([-\d.]+)\)\s+\(end\s+([-\d.]+)\s+([-\d.]+)\)[^)]*F\.CrtYd', text):
        x1, y1, x2, y2 = float(cm.group(1)), float(cm.group(2)), float(cm.group(3)), float(cm.group(4))
        min_x = min(min_x, x1, x2)
        max_x = max(max_x, x1, x2)
        min_y = min(min_y, y1, y2)
        max_y = max(max_y, y1, y2)

    w_mm = round(max_x - min_x, 3) if max_x > min_x else 0.0
    h_mm = round(max_y - min_y, 3) if max_y > min_y else 0.0
    return {"model_ref": model_ref, "w_mm": w_mm, "h_mm": h_mm, "pad_count": len(pads), "pads": pads[:128]}


def _step_from_kicad_mod_ref(model_ref: str | None) -> str | None:
    """Map `${KICAD8_3DMODEL_DIR}/Lib.3dshapes/Part.wrl` -> indexed `.step` rel path."""
    if not model_ref:
        return None
    m = re.search(r"([A-Za-z0-9_.-]+)\.3dshapes/([A-Za-z0-9_.,+-]+?)(?:\.(?:wrl|step|stp))?$", model_ref, re.I)
    if not m:
        return None
    lib_low = m.group(1).lower()
    stem_low = m.group(2).lower()
    return _BY_KEY.get(f"{lib_low}:{stem_low}")


# Smart category fallbacks when an exact footprint name isn't in kicad-packages3D
_FALLBACK_PATTERNS: list[tuple[str, list[str]]] = [
    (r"ESP32[-_ ]?WROOM", ["rf_module:esp32-wroom-32", "rf_module:esp32-wroom-32e", "rf_module:esp32-wroom-32u"]),
    (r"ESP[-_ ]?12", ["rf_module:esp-12e", "rf_module:esp-12f"]),
    # Always prefer symmetric standard top-mount horizontal USB-C (NOT asymmetric mid-mount USB4085!)
    (r"USB[-_ ]?C|TYPE[-_ ]?C|USB41\d\d", ["connector_usb:usb_c_receptacle_gct_usb4105-xx-a_16p_topmnt_horizontal", "connector_usb:usb_c_receptacle_gct_usb4125-xx-x_6p_topmnt_horizontal", "connector_usb:usb_c_receptacle_amphenol_12401610e4-2a"]),
    (r"BARREL", ["connector_barreljack:barreljack_horizontal", "connector_barreljack:barreljack_hor", "connector_barreljack:barreljack_wuerth"]),
    (r"TERMINALBLOCK.*2\.54|MPT.*2", ["terminalblock_phoenix:terminalblock_phoenix_mpt-0,5-2-2.54_1x02_p2.54mm_horizontal"]),
    (r"TERMINALBLOCK.*5\.0", ["terminalblock_phoenix:terminalblock_phoenix_mkds-1,5-2-5.08_1x02_p5.08mm_horizontal"]),
    (r"SOT[-_ ]?223", ["package_to_sot_smd:sot-223", "package_to_sot_smd:sot-223-3_tabpin2"]),
    (r"SOT[-_ ]?23[-_ ]?5", ["package_to_sot_smd:sot-23-5"]),
    (r"SOT[-_ ]?23", ["package_to_sot_smd:sot-23"]),
    (r"TO[-_ ]?252|DPAK", ["package_to_sot_smd:to-252-2", "package_to_sot_smd:to-252-3_tabpin2"]),
    (r"SOIC[-_ ]?8", ["package_so:soic-8_3.9x4.9mm_p1.27mm"]),
    (r"SOIC[-_ ]?16", ["package_so:soic-16_3.9x9.9mm_p1.27mm"]),
    (r"TQFP[-_ ]?32", ["package_qfp:tqfp-32_7x7mm_p0.8mm"]),
    (r"TQFP[-_ ]?44", ["package_qfp:tqfp-44_10x10mm_p0.8mm"]),
    (r"TQFP[-_ ]?48", ["package_qfp:tqfp-48_7x7mm_p0.5mm"]),
    (r"DIP[-_ ]?8", ["package_dip:dip-8_w7.62mm"]),
    (r"DIP[-_ ]?16", ["package_dip:dip-16_w7.62mm"]),
    (r"R_0402|0402.*RES", ["resistor_smd:r_0402_1005metric"]),
    (r"R_0603|0603.*RES", ["resistor_smd:r_0603_1608metric"]),
    (r"R_0805|0805.*RES", ["resistor_smd:r_0805_2012metric"]),
    (r"R_1206|1206.*RES", ["resistor_smd:r_1206_3216metric"]),
    (r"C_0402|0402.*CAP", ["capacitor_smd:c_0402_1005metric"]),
    (r"C_0603|0603.*CAP", ["capacitor_smd:c_0603_1608metric"]),
    (r"C_0805|0805.*CAP", ["capacitor_smd:c_0805_2012metric"]),
    (r"C_1206|1206.*CAP", ["capacitor_smd:c_1206_3216metric"]),
    (r"LED.*0603", ["led_smd:led_0603_1608metric"]),
    (r"LED.*0805", ["led_smd:led_0805_2012metric"]),
    (r"LED.*1206", ["led_smd:led_1206_3216metric"]),
    (r"SMA|DO-214AC", ["diode_smd:d_sma"]),
    (r"SMB|DO-214AA", ["diode_smd:d_smb"]),
    (r"HC-?49", ["crystal:crystal_smd_3225-4pin_3.2x2.5mm", "crystal:crystal_hc49-u_vertical"]),
    (r"SW_PUSH|TACT", ["button_switch_smd:sw_spst_b3u-1000p", "button_switch_tht:sw_push_6mm"]),
    (r"BME280|BMP280", ["package_lga:bosch_lga-8_2.5x2.5mm_p0.65mm_clockwisepinnumbering"]),
    (r"JST_PH.*2", ["connector_jst:jst_ph_b2b-ph-k_1x02_p2.00mm_vertical"]),
    (r"JST_PH.*4", ["connector_jst:jst_ph_b4b-ph-k_1x04_p2.00mm_vertical"]),
    (r"JST_XH.*3", ["connector_jst:jst_xh_b3b-xh-a_1x03_p2.50mm_vertical"]),
    (r"PINHEADER.*1X02", ["connector_pinheader_2.54mm:pinheader_1x02_p2.54mm_vertical"]),
    (r"PINHEADER.*1X04", ["connector_pinheader_2.54mm:pinheader_1x04_p2.54mm_vertical"]),
]


# Compact low-profile SMD overrides for towering vertical THT packages & asymmetric substitutes
_LOW_PROFILE_OVERRIDES: list[tuple[str, str]] = [
    (r"TO-220.*VERTICAL|TO-220-\d", "package_to_sot_smd:sot-223"),
    (r"TO-263|D2PAK", "package_to_sot_smd:to-252-2"),
    (r"TO-92", "package_to_sot_smd:sot-23"),
    (r"RELAY_THT|SONGLE-SRD|SRD-05VDC", "relay_smd:relay_dpdt_omron_g6k-2f-y"),
    (r"HC-?49.*VERTICAL", "crystal:crystal_smd_3225-4pin_3.2x2.5mm"),
    (r"USB_C_RECEPTACLE_GCT_USB4110|USB_C_RECEPTACLE_HRO_TYPE-C|USB4110|TYPE-C-31-M-12", "connector_usb:usb_c_receptacle_gct_usb4105-xx-a_16p_topmnt_horizontal"),
]


def _resolve_best(footprint: str, ref: str, name: str) -> tuple[str, str] | None:
    _ensure_index()
    if not _ALL_ENTRIES:
        return None

    fp_raw = (footprint or "").strip()
    hay_override = f"{fp_raw} {name}".upper()
    # Don't substitute DHT22/DHT11 with a voltage regulator SOT-223 — let parametric sensor render accurately!
    if re.search(r"AOSONG_DHT|DHT11|DHT22", hay_override):
        return None
    for pat, target_key in _LOW_PROFILE_OVERRIDES:
        if re.search(pat, hay_override):
            hit = _BY_KEY.get(target_key)
            if hit:
                return hit, "smd_low_profile"

    if ":" in fp_raw:
        lib, stem = fp_raw.split(":", 1)
        lib_low = lib.strip().lower()
        stem_low = stem.strip().lower()
        # 0. Exact author-specified 3D model from official kicad-footprints (.kicad_mod)
        _ensure_fp_index()
        mod_path = _FP_BY_KEY.get(f"{lib_low}:{stem_low}")
        if mod_path:
            try:
                m_match = re.search(r'\(model\s+"([^"]+)"', mod_path.read_text(encoding="utf-8", errors="ignore"))
                mapped = _step_from_kicad_mod_ref(m_match.group(1) if m_match else None)
                if mapped:
                    return mapped, "kicad_mod_exact"
            except Exception:
                pass
        # 1. Exact library:stem match
        hit = _BY_KEY.get(f"{lib_low}:{stem_low}")
        if hit:
            return hit, "exact"
        # 2. Stem-only exact match
        stem_hits = _BY_STEM.get(stem_low)
        if stem_hits:
            return stem_hits[0], "exact_stem"
        # 3. Prefix / normalized match inside same library
        norm_stem = re.sub(r"[-_.,]+", "", stem_low)
        for elib, estem, rel in _ALL_ENTRIES:
            if elib == lib_low and (estem.startswith(stem_low[:10]) or stem_low.startswith(estem)):
                return rel, "library_prefix"
            if elib == lib_low and norm_stem and norm_stem[:10] in re.sub(r"[-_.,]+", "", estem):
                return rel, "library_fuzzy"
    elif fp_raw:
        stem_low = fp_raw.lower()
        stem_hits = _BY_STEM.get(stem_low)
        if stem_hits:
            return stem_hits[0], "exact_stem"

    # 4. Curated category token fallbacks (match against footprint + name + ref)
    haystack = f"{fp_raw} {name} {ref}".upper()
    for pat, candidates in _FALLBACK_PATTERNS:
        if re.search(pat, haystack):
            for cand in candidates:
                hit = _BY_KEY.get(cand)
                if hit:
                    return hit, "pattern"
            # Partial search on candidate stem
            prefix = candidates[0].split(":")[1][:12]
            lib_c = candidates[0].split(":")[0]
            for elib, estem, rel in _ALL_ENTRIES:
                if elib == lib_c and prefix in estem:
                    return rel, "pattern_fuzzy"

    # 5. Reference prefix last-resort authentic KiCad standard part
    r_up = (ref or "").upper()
    # Don't assign a generic resistor/IC to sensors or connectors with missing STEP
    if re.search(r"SENSOR|DHT|BME|BMP|PIR|SONAR|HC-SR", f"{fp_raw} {name}".upper()):
        return None
    ref_defaults: list[tuple[str, str]] = [
        ("LED", "led_smd:led_0603_1608metric"),
        ("R", "resistor_smd:r_0603_1608metric"),
        ("C", "capacitor_smd:c_0603_1608metric"),
        ("D", "diode_smd:d_sod-123"),
        ("L", "inductor_smd:l_0805_2012metric"),
        ("Q", "package_to_sot_smd:sot-23"),
        ("Y", "crystal:crystal_smd_3225-4pin_3.2x2.5mm"),
        ("SW", "button_switch_smd:sw_spst_b3u-1000p"),
    ]
    for pfx, key in ref_defaults:
        if r_up.startswith(pfx):
            hit = _BY_KEY.get(key)
            if hit:
                return hit, "ref_default"

    return None


@router.get("/index")
def get_models3d_index():
    """Return status and summary of indexed KiCad STEP 3D models and footprints."""
    _ensure_index()
    _ensure_fp_index()
    return {
        "available": len(_ALL_ENTRIES) > 0,
        "total_models": len(_ALL_ENTRIES),
        "model_libraries": len(_LIB_COUNTS),
        "libraries": _LIB_COUNTS,
        "footprints_available": len(_FP_BY_KEY) > 0,
        "total_footprints": len(_FP_BY_KEY),
        "footprint_libraries": len(_FP_LIB_COUNTS),
    }


@router.get("/footprint")
def get_footprint_details(footprint: str = Query(...)):
    """Read an official `.kicad_mod` footprint and return real pads, size & 3D model ref."""
    _ensure_fp_index()
    _ensure_index()
    fp_raw = footprint.strip()
    if ":" not in fp_raw:
        return {"found": False}
    lib, stem = fp_raw.split(":", 1)
    path = _FP_BY_KEY.get(f"{lib.strip().lower()}:{stem.strip().lower()}")
    if not path:
        return {"found": False}
    parsed = _parse_kicad_mod_summary(path)
    step_rel = _step_from_kicad_mod_ref(parsed["model_ref"])
    return {
        "found": True,
        "library": lib.strip(),
        "name": path.stem,
        "w_mm": parsed["w_mm"],
        "h_mm": parsed["h_mm"],
        "pad_count": parsed["pad_count"],
        "pads": parsed["pads"],
        "model_ref": parsed["model_ref"],
        "step_url": f"/models3d/file/{step_rel}" if step_rel else None,
    }


@router.get("/resolve")
def resolve_model3d(
    footprint: str = Query(""),
    ref: str = Query(""),
    name: str = Query(""),
):
    """Resolve a component footprint/name/ref to a real KiCad `.step` URL."""
    res = _resolve_best(footprint, ref, name)
    if not res:
        return {"found": False, "url": None}
    rel_path, match_type = res
    lib_dir, filename = rel_path.split("/", 1)
    model_stem = Path(filename).stem
    # Report whether this is a true 1:1 KiCad footprint match or a substitute model
    is_exact = match_type in ("kicad_mod_exact", "exact", "exact_stem")
    return {
        "found": True,
        "url": f"/models3d/file/{rel_path}",
        "library": lib_dir[:-len(".3dshapes")] if lib_dir.endswith(".3dshapes") else lib_dir,
        "model": model_stem,
        "path": rel_path,
        "match_type": match_type,
        "is_exact": is_exact,
    }


@router.get("/file/{rel_path:path}")
def serve_model3d_file(rel_path: str):
    """Securely stream a `.step` / `.stp` model file from `kicad_packages3d/`."""
    if not _REPO_ROOT.exists():
        raise HTTPException(status_code=404, detail="KiCad 3D library not installed")
    target = (_REPO_ROOT / rel_path).resolve()
    try:
        target.relative_to(_REPO_ROOT)
    except ValueError:
        raise HTTPException(status_code=403, detail="Invalid model path")
    if not target.is_file() or target.suffix.lower() not in {".step", ".stp"}:
        raise HTTPException(status_code=404, detail="3D STEP model not found")
    return FileResponse(
        path=target,
        media_type="application/step",
        headers={"Cache-Control": "public, max-age=86400"},
    )
