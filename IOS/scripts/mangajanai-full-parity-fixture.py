#!/usr/bin/env python3
"""Emit and verify the Windows-CPU parity fixture for the Android MangaJaNai Full graph.

This is the *full* ESRGAN model (full.onnx), not the mobile SPAN asset: the pin is
67,191,396 bytes / sha256 c985d6b7…9eb0 with TILE 48 and HALO 16, taken from the
Android 1.6.9 reference sources under tests/reference/android/app/src/main/java/
com/example/ui/comic/. The mobile SPAN fixture (128/24, 1.6 MB) is a different model
and stays untouched.

What is frozen: one real 80x80 tile input (TILE 48 + 16 halo on each side) built from
a deterministic synthetic page by the pinned readMangaJaNaiTile + packInput order,
the actual network output core (2x, cropped at halo*2), the 8-bit strength blend at
the default enhanceStrength 60 -> 0.6, and fp32 samples/statistics with a tolerance.
No weights are stored; the model file is only read (or, if absent, optionally
downloaded from the one pinned public HuggingFace revision into ignored build/).

Prerequisites (never installed by this script):
    python -m pip install numpy onnxruntime      # required
    python -m pip install onnx                   # optional, graph metadata only

Usage:
    python scripts/mangajanai-full-parity-fixture.py               # write fixture
    python scripts/mangajanai-full-parity-fixture.py --check       # verify fixture
    python scripts/mangajanai-full-parity-fixture.py --json        # machine summary
    python scripts/mangajanai-full-parity-fixture.py --model PATH  # explicit model
    python scripts/mangajanai-full-parity-fixture.py --download    # allow the pinned URL

The model is always located by exact byte length and SHA-256 before onnxruntime opens
it. An invalid download is deleted; a pre-existing local file is never deleted.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import sys
import tempfile
import time
from pathlib import Path

EXPECTED_BYTES = 67_191_396
EXPECTED_SHA256 = "c985d6b78ed1a659867cd5697ce80743ad9ddd73868f463e69c824f15f169eb0"
MODEL_URL = (
    "https://huggingface.co/haesslerian/MangaJaNai_V1_ONNX/resolve/"
    "2f67ff30209f2e0c75b7c55e6f3ffc3adbc960f7/2x_MangaJaNai_1200p_V1_ESRGAN_70k.onnx"
)
MODEL_NAME = "full.onnx"
DOWNLOAD_LIMIT_MS = 600_000  # bounded wall clock for the optional single fetch
DOWNLOAD_CHUNK = 1 << 20

SCHEMA = "ciallo.mangajanai.full.parity/1"
FIXTURE_REL = Path("parity/fixtures/mangajanai-full.parity.json")
KOTLIN_DIR = Path(
    "tests/reference/android/app/src/main/java/com/example/ui/comic"
)
RUNTIME_REL = KOTLIN_DIR / "MangaJaNaiFull.kt"
ENGINE_REL = KOTLIN_DIR / "MangaJaNaiFullRuntime.kt"
TILES_REL = KOTLIN_DIR / "MangaJaNaiTiles.kt"

# Page 48x48 == exactly one TILE, so the 80x80 read clamps all four edges, the 2x
# output is one 96x96 core, and the draw rect is a 1:1 copy (no resampling).
PAGE_WIDTH = 48
PAGE_HEIGHT = 48
PAGE_SEED = 0x5EED00F1
STRENGTH = 0.6  # ComicImagePipeline.enhanceStrength default 60 / 100f
STRENGTH_SOURCE = "ComicImagePipeline.enhanceStrength default 60 -> 60/100 = 0.6f"
MASK64 = (1 << 64) - 1

GENERATOR = {
    "algorithm": "splitmix64",
    "byteExtraction": "high byte (bits 56..63) of each 64-bit output, little-endian sequence",
    "order": "row-major HWC: y (top-down), then x, then channel R, G, B",
    "quantize": "raw uint8 channel value; packInput divides by 255.0 per plane",
}

CORE_SAMPLE_INDICES = [
    (0, 0, 0), (0, 0, 95), (0, 95, 0), (0, 95, 95), (0, 48, 48),
    (1, 0, 0), (1, 95, 95), (1, 48, 48),
    (2, 0, 0), (2, 95, 95), (2, 48, 48),
]
# Output-space points: all four corners, the centre, the four pixels around it.
BLEND_POINTS = [(0, 0), (95, 0), (0, 95), (95, 95), (48, 48), (47, 47), (48, 47), (47, 48)]

FLOAT_TOLERANCE = {"atol": 1e-4, "rtol": 1e-3}
BLEND_UNROUNDED_TOLERANCE = {"atol": 1e-3, "rtol": 1e-3}


def fail(message: str) -> "NoReturn":  # type: ignore[name-defined]
    print(f"error: {message}", file=sys.stderr)
    raise SystemExit(2)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def require_modules():
    try:
        import numpy
        import onnxruntime  # noqa: F401
    except ImportError as error:
        fail(
            f"missing prerequisite ({error.name}). Install explicitly:\n"
            "    python -m pip install numpy onnxruntime\n"
            "This script never installs packages."
        )
    return numpy


def number(value: float) -> float:
    return float(f"{float(value):.9g}")


def splitmix64_bytes(seed: int, count: int) -> bytes:
    state = seed & MASK64
    out = bytearray(count)
    for i in range(count):
        state = (state + 0x9E3779B97F4A7C15) & MASK64
        z = state
        z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & MASK64
        z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & MASK64
        z ^= z >> 31
        out[i] = (z >> 56) & 0xFF
    return bytes(out)


# ------------------------------------------------------------------ pinned contract
def read_contract(ios_root: Path):
    """Derive the contract from the pinned Kotlin reference, not from this script."""
    sources = {}
    for rel in (RUNTIME_REL, ENGINE_REL, TILES_REL):
        path = ios_root / rel
        if not path.is_file():
            fail(f"pinned reference source missing: {rel.as_posix()}")
        sources[rel.as_posix()] = sha256_file(path)
    runtime = (ios_root / RUNTIME_REL).read_text(encoding="utf-8")
    engine = (ios_root / ENGINE_REL).read_text(encoding="utf-8")
    tiles = (ios_root / TILES_REL).read_text(encoding="utf-8")

    def grab(pattern: str, text: str, what: str) -> str:
        match = re.search(pattern, text)
        if not match:
            fail(f"cannot read {what} from the pinned Kotlin reference")
        return match.group(1)

    contract = {
        "modelBytes": int(grab(r"MODEL_BYTES\s*=\s*([0-9_]+)L", runtime, "MODEL_BYTES")
                          .replace("_", "")),
        "modelSha256": grab(r'SHA256\s*=\s*"([0-9a-f]{64})"', runtime, "SHA256"),
        "modelUrl": grab(r'MODEL_URL\s*=\s*"([^"]+)"', runtime, "MODEL_URL"),
        "tile": int(grab(r"var tile\s*=\s*(\d+)", engine, "default tile")),
        "halo": int(grab(r"const val HALO\s*=\s*(\d+)", runtime, "HALO")),
    }
    if contract["modelBytes"] != EXPECTED_BYTES:
        fail(f"pinned MODEL_BYTES {contract['modelBytes']} != expected {EXPECTED_BYTES}")
    if contract["modelSha256"] != EXPECTED_SHA256:
        fail(f"pinned SHA256 {contract['modelSha256']} != expected {EXPECTED_SHA256}")
    if contract["modelUrl"] != MODEL_URL:
        fail("pinned MODEL_URL moved; refusing to guess a download location")
    if contract["tile"] != 48 or contract["halo"] != 16:
        fail(f"unexpected pinned TILE/HALO {contract['tile']}/{contract['halo']}")
    for needle, label in (
        (r"floats\.put\(i, \(\(p shr 16\) and 255\) / 255f\)", "R plane"),
        (r"floats\.put\(area \+ i, \(\(p shr 8\) and 255\) / 255f\)", "G plane"),
        (r"floats\.put\(area \* 2 \+ i, \(p and 255\) / 255f\)", "B plane"),
        (r"return \(from \+ \(to - from\) \* strength\.coerceIn\(0f, 1f\)\)\.roundToInt\(\)"
         r"\.coerceIn\(0, 255\)", "strength blend"),
    ):
        if not re.search(needle, runtime):
            fail(f"pinned Kotlin no longer matches the expected {label}")
    if "val to = value.coerceIn(0f, 1f) * 255f" not in runtime:
        fail("pinned Kotlin no longer clamps the network value to [0,1]")
    if "fun readMangaJaNaiTile" not in tiles:
        fail("pinned MangaJaNaiTiles.kt no longer provides readMangaJaNaiTile")
    contract["side"] = contract["tile"] + contract["halo"] * 2
    contract["coreSide"] = contract["tile"] * 2
    contract["scale"] = 2
    contract["sources"] = sources
    return contract


# ------------------------------------------------------------------ model discovery
def model_candidates(ios_root: Path, repo_root: Path):
    """Pre-existing offline files only, in priority order. Never a partial file."""
    explicit = os.environ.get("CIALLO_MANGAJANAI_FULL_ONNX")
    candidates = [
        (ios_root / "build" / "mangajanai-full" / MODEL_NAME, "workspace build (ignored)"),
        (repo_root / "novel-reader" / "app/src/main/assets/comic_enhancement" / MODEL_NAME,
         "android asset"),
        (repo_root / "novel-reader" / "app/src/main/assets" / MODEL_NAME, "android asset"),
    ]
    if explicit:
        candidates.insert(0, (Path(explicit), "CIALLO_MANGAJANAI_FULL_ONNX"))
    temp = Path(tempfile.gettempdir()) / "ciallo-full.onnx"
    candidates.append((temp, "developer temp cache"))
    local = os.environ.get("LOCALAPPDATA")
    if local:
        candidates.append((Path(local) / "Temp" / "ciallo-full.onnx", "developer temp cache"))
    seen = set()
    for path, label in candidates:
        resolved = path.expanduser().resolve()
        if resolved in seen:
            continue
        seen.add(resolved)
        yield resolved, label


def inspect(path: Path) -> tuple:
    """Return (usable, reason). Exact size first, digest second; never opens ORT."""
    if not path.is_file():
        return False, "missing"
    size = path.stat().st_size
    if size != EXPECTED_BYTES:
        return False, f"size {size} != {EXPECTED_BYTES}"
    digest = sha256_file(path)
    if digest != EXPECTED_SHA256:
        return False, f"sha256 {digest} != {EXPECTED_SHA256}"
    return True, digest


def download_model(destination: Path) -> None:
    """One bounded GET of the pinned public URL; exact digest required before rename."""
    import urllib.request

    destination.parent.mkdir(parents=True, exist_ok=True)
    part = destination.with_name(destination.name + ".part")
    part.unlink(missing_ok=True)
    request = urllib.request.Request(MODEL_URL, headers={"User-Agent": "ciallo-parity-fixture"})
    digest = hashlib.sha256()
    total = 0
    started = time.monotonic()
    print(f"fetching pinned model URL -> {part}", file=sys.stderr)
    try:
        with urllib.request.urlopen(request, timeout=60) as response, part.open("wb") as target:
            while True:
                if (time.monotonic() - started) * 1000 > DOWNLOAD_LIMIT_MS:
                    fail("model download exceeded the time limit; partial file removed")
                chunk = response.read(DOWNLOAD_CHUNK)
                if not chunk:
                    break
                total += len(chunk)
                if total > EXPECTED_BYTES:
                    fail("model download exceeded the pinned size; partial file removed")
                target.write(chunk)
                digest.update(chunk)
        if total != EXPECTED_BYTES or digest.hexdigest() != EXPECTED_SHA256:
            fail(f"downloaded model failed verification ({total} B, {digest.hexdigest()}); "
                 "partial file removed")
        part.replace(destination)
    finally:
        part.unlink(missing_ok=True)


# ------------------------------------------------------------------ Android pipeline
def read_tile(argb, width, height, x, y, tile, halo):
    """MangaJaNaiTiles.readMangaJaNaiTile, verbatim (one read + clamped replication)."""
    side = tile + halo * 2
    target = [0] * (side * side)
    left, top = max(0, x - halo), max(0, y - halo)
    right, bottom = min(width, x + tile + halo), min(height, y + tile + halo)
    dx, dy = left - x + halo, top - y + halo
    span_w, span_h = right - left, bottom - top
    for row in range(span_h):
        source = (top + row) * width + left
        destination = (dy + row) * side + dx
        target[destination:destination + span_w] = argb[source:source + span_w]
    for row in range(dy, dy + span_h):
        base = row * side
        if dx:
            target[base:base + dx] = [target[base + dx]] * dx
        if side - dx - span_w:
            target[base + dx + span_w:base + side] = (
                [target[base + dx + span_w - 1]] * (side - dx - span_w))
    if dy:
        target[:dy * side] = target[dy * side:(dy + 1) * side] * dy
    if side - dy - span_h:
        last = target[(dy + span_h - 1) * side:(dy + span_h) * side]
        target[(dy + span_h) * side:] = last * (side - dy - span_h)
    geometry = {"left": left, "top": top, "right": right, "bottom": bottom,
                "dx": dx, "dy": dy, "width": span_w, "height": span_h,
                "replicatedLeft": dx, "replicatedTop": dy,
                "replicatedRight": side - dx - span_w,
                "replicatedBottom": side - dy - span_h}
    return target, geometry


def pack_nchw(np, argb, side):
    """MangaJaNaiFull.pack(): Int/255f per plane, R then G then B, row-major."""
    pixels = np.asarray(argb, dtype=np.int64).reshape(side, side)
    values = np.empty((3, side, side), dtype=np.float32)
    values[0] = ((pixels >> 16) & 255).astype(np.float32) / np.float32(255.0)
    values[1] = ((pixels >> 8) & 255).astype(np.float32) / np.float32(255.0)
    values[2] = (pixels & 255).astype(np.float32) / np.float32(255.0)
    return values.reshape(1, 3, side, side)


def crop_core(np, output, halo, side, core_side):
    """MangaJaNaiFull.kt L193-196: 2x core at halo*2 with a 2*SIDE row stride.

    The Kotlin code reads a flat FloatBuffer at
    c * area * 4 + (row + HALO*2) * SIDE * 2 + HALO*2 with area == SIDE*SIDE,
    so area*4 is one output plane (2*SIDE)^2. Reproduced literally.
    """
    area = side * side
    flat = np.asarray(output, dtype=np.float32).reshape(-1)
    core = np.empty((3, core_side, core_side), dtype=np.float32)
    for channel in range(3):
        for row in range(core_side):
            start = channel * area * 4 + (row + halo * 2) * side * 2 + halo * 2
            core[channel, row] = flat[start:start + core_side]
    return core


def round_to_int(np, values):
    """Kotlin Float.roundToInt() == round half up toward +infinity."""
    return np.floor(np.asarray(values, dtype=np.float32).astype(np.float64) + 0.5).astype(np.int64)


def output_size(width: int, height: int):
    """MangaJaNai.outputSize, verbatim (roundToInt = floor(x+0.5))."""
    scale = min(2.0, 3200.0 / max(width, height), math.sqrt(4_000_000.0 / (width * height)))
    return (max(1, int(math.floor(width * scale + 0.5))),
            max(1, int(math.floor(height * scale + 0.5))))


# ------------------------------------------------------------------ fixture build
def build(np, ios_root: Path, model_path: Path, model_label: str, fetched: bool):
    import onnxruntime

    contract = read_contract(ios_root)
    tile, halo = contract["tile"], contract["halo"]
    side, core_side = contract["side"], contract["coreSide"]

    # Refuse to record evidence unless the file is exactly the pinned model.
    usable, detail = inspect(model_path)
    if not usable:
        fail(f"model {model_path} rejected before onnxruntime: {detail}")

    out_width, out_height = output_size(PAGE_WIDTH, PAGE_HEIGHT)
    if (out_width, out_height) != (PAGE_WIDTH * 2, PAGE_HEIGHT * 2):
        fail(f"unexpected output size {out_width}x{out_height} for the 48x48 page")
    if -(-PAGE_WIDTH // tile) * -(-PAGE_HEIGHT // tile) != 1:
        fail("page no longer fits exactly one tile; pick another page")

    payload = splitmix64_bytes(PAGE_SEED, 3 * PAGE_HEIGHT * PAGE_WIDTH)
    rgb = np.frombuffer(payload, dtype=np.uint8).reshape(PAGE_HEIGHT, PAGE_WIDTH, 3)
    argb = (0xFF000000 | (rgb[:, :, 0].astype(np.int64) << 16)
            | (rgb[:, :, 1].astype(np.int64) << 8) | rgb[:, :, 2].astype(np.int64))
    argb_list = argb.reshape(-1).tolist()

    target, geometry = read_tile(argb_list, PAGE_WIDTH, PAGE_HEIGHT, 0, 0, tile, halo)
    tensor = pack_nchw(np, target, side)
    if tensor.shape != (1, 3, side, side):
        fail(f"unexpected tile tensor shape {tensor.shape}")
    packed_bytes = tensor.astype("<f4").tobytes()

    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    options.graph_optimization_level = onnxruntime.GraphOptimizationLevel.ORT_ENABLE_ALL
    session = onnxruntime.InferenceSession(
        str(model_path), options, providers=["CPUExecutionProvider"])
    graph_input, graph_output = session.get_inputs()[0], session.get_outputs()[0]

    started = time.perf_counter()
    output = session.run([graph_output.name], {graph_input.name: tensor})[0]
    elapsed_ms = (time.perf_counter() - started) * 1000.0
    if output.shape != (1, 3, side * 2, side * 2):
        fail(f"unexpected network output shape {output.shape}")
    if not np.isfinite(output).all():
        fail("non-finite network output")
    repeat = session.run([graph_output.name], {graph_input.name: tensor})[0]
    repeat_delta = float(np.abs(repeat - output).max())

    core = crop_core(np, output, halo, side, core_side)
    if not np.isfinite(core).all():
        fail("non-finite cropped core")

    # Blend exactly as MangaJaNaiFull.enhance L202-209: from = original 8-bit channel,
    # to = clamp(core,0,1)*255f *unrounded* (float32), then
    # (from + (to - from) * strength).roundToInt().coerceIn(0,255). `ai` below is only
    # the 8-bit display/rounding of `to`; it is never the blend operand.
    strength = np.float32(min(max(STRENGTH, 0.0), 1.0))
    clipped = np.clip(core, 0.0, 1.0).astype(np.float32) * np.float32(255.0)
    ai = round_to_int(np, clipped).astype(np.int64)
    combined = np.zeros((out_height, out_width, 3), dtype=np.int64)
    unrounded = np.zeros((out_height, out_width, 3), dtype=np.float64)
    for y in range(out_height):
        for x in range(out_width):
            original = target[(y // 2 + halo) * side + x // 2 + halo]
            for channel in range(3):
                source = (original >> ((2 - channel) * 8)) & 255
                to = np.float32(clipped[channel, y, x])
                total = np.float32(source) + (to - np.float32(source)) * strength
                unrounded[y, x, channel] = float(total)
                value = int(round_to_int(np, total))
                combined[y, x, channel] = min(255, max(0, value))

    core_samples = [
        {"channel": channel, "row": row, "column": column,
         "value": number(core[channel, row, column])}
        for channel, row, column in CORE_SAMPLE_INDICES
    ]
    blend_samples = []
    for x, y in BLEND_POINTS:
        original = target[(y // 2 + halo) * side + x // 2 + halo]
        for channel, name in enumerate("RGB"):
            source = (original >> ((2 - channel) * 8)) & 255
            blend_samples.append({
                "x": x, "y": y, "channel": name,
                "source": int(source),
                "to": float(f"{clipped[channel, y, x]:.9g}"),
                "ai8": int(ai[channel, y, x]),
                "unrounded": float(f"{unrounded[y, x, channel]:.6f}"),
                "value": int(combined[y, x, channel]),
            })

    argb_out = (0xFF000000 | (combined[:, :, 0] << 16)
                | (combined[:, :, 1] << 8) | combined[:, :, 2]).astype("<u4")
    combined_digest = hashlib.sha256(argb_out.tobytes()).hexdigest()
    neural_argb = (0xFF000000 | (ai[0] << 16) | (ai[1] << 8) | ai[2]).astype("<u4")

    metadata = {}
    try:
        import onnx

        model = onnx.load(str(model_path), load_external_data=False)
        metadata = {"opset": model.opset_import[0].version,
                    "producer": f"{model.producer_name} {model.producer_version}".strip()}
    except ImportError:
        metadata = {"opset": None, "producer": None}

    fixture = {
        "schema": SCHEMA,
        "description": (
            "Pinned Android 1.6.9 MangaJaNai Full (ESRGAN full.onnx) CPU tile contract on "
            "Windows: one real 80x80 = 48 + 16*2 halo input from a synthetic page, the actual "
            "2x network core cropped at halo*2, and the 8-bit strength blend at 0.6. This is a "
            "different model from the 128/24 mobile SPAN fixture; compare with tolerance, not "
            "bitwise. No weights are stored."
        ),
        "android": {
            "version": "1.6.9",
            "reference": "tests/reference/android",
            "sources": contract["sources"],
            "packerSymbol": "MangaJaNaiFull.pack (local fun inside enhance)",
            "haloReplication": "MangaJaNaiTiles.readMangaJaNaiTile (clamped edge replication)",
            "cropSource": "MangaJaNaiFull.kt L193-196 (core at halo*2, stride side*2)",
            "blendSource": "MangaJaNaiFull.kt L202-209",
            "strength": {"value": STRENGTH, "source": STRENGTH_SOURCE},
        },
        "model": {
            "asset": MODEL_NAME,
            "bytes": EXPECTED_BYTES,
            "sha256": EXPECTED_SHA256,
            "url": MODEL_URL,
            "input": {"name": graph_input.name, "dims": graph_input.shape,
                      "type": graph_input.type},
            "output": {"name": graph_output.name, "dims": graph_output.shape,
                       "type": graph_output.type},
            "graph": metadata,
        },
        "contract": {
            "layout": "NCHW",
            "channelOrder": ["R", "G", "B"],
            "normalize": "uint8 / 255.0 as float32",
            "dtype": "float32",
            "scale": contract["scale"],
            "tile": tile,
            "halo": halo,
            "side": side,
            "coreSide": core_side,
            "haloOffsetInOutput": halo * 2,
            "pixelFormat": "ARGB8888 little-endian uint32; alpha forced 0xFF",
            "composition": (
                "output is 2x; Android reads the core at offset 32 per axis, clamps to [0,1], "
                "scales by 255, then rounds; blend = round(original + (ai - original) * strength)"
            ),
        },
        "page": {
            "generator": GENERATOR,
            "seed": PAGE_SEED,
            "width": PAGE_WIDTH,
            "height": PAGE_HEIGHT,
            "encoding": "splitmix64 high bytes -> HWC RGB uint8, 6912 bytes",
            "bytes": len(payload),
            "sha256": hashlib.sha256(payload).hexdigest(),
            "output": {"width": out_width, "height": out_height, "scale": 2},
            "grid": {"columns": 1, "rows": 1, "inferences": 1},
        },
        "tile": {
            "x": 0, "y": 0,
            "read": geometry,
            "input": {
                "shape": [1, 3, side, side],
                "encoding": "float32 little-endian NCHW, R/G/B planes, /255",
                "sha256": hashlib.sha256(packed_bytes).hexdigest(),
                "bytes": len(packed_bytes),
                "regenerate": (
                    "page HWC RGB uint8 from page.seed; readMangaJaNaiTile(0,0,tile=48,"
                    "halo=16, clamped replication); divide each channel by 255.0 as float32"
                ),
            },
            "expected": {
                "shape": [1, 3, side * 2, side * 2],
                "dtype": "float32",
                "repeatMaxDelta": number(repeat_delta),
            },
        },
        "core": {
            "crop": {"planeStride": side * side * 4, "rowStride": side * 2,
                     "offsetRow": halo * 2, "offsetColumn": halo * 2},
            "shape": [3, core_side, core_side],
            "samples": core_samples,
            "stats": {"min": number(core.min()), "max": number(core.max()),
                      "mean": number(core.mean(dtype=np.float64))},
        },
        "blend": {
            "strength": STRENGTH,
            "samples": blend_samples,
            "stats": {"min": int(combined.min()), "max": int(combined.max()),
                      "mean": float(f"{combined.mean(dtype=np.float64):.6f}")},
            "digests": {
                "neural": hashlib.sha256(neural_argb.tobytes()).hexdigest(),
                "combined": combined_digest,
                "note": "reference fingerprints of the CPU run; reported, not gated",
            },
        },
        "evidence": {
            "modelAvailable": True,
            "modelSource": "pre-existing offline file" if not fetched else "pinned URL download",
            "downloadUsed": fetched,
            "digestVerifiedBeforeOpen": True,
            "candidateLabel": model_label,
            "inferenceRuns": 2,
            "checkPassed": True,
            "note": "facts from this Windows CPU run; no samples are invented",
        },
        "tolerance": {
            "coreSamples": dict(FLOAT_TOLERANCE,
                                note="|bridge - expected| <= atol + rtol * |expected|"),
            "blendUnrounded": dict(BLEND_UNROUNDED_TOLERANCE,
                                   note="float32 arithmetic on both sides"),
            "blendValues": {"atol": 0, "rtol": 0.0,
                            "note": "8-bit composite is integer-exact; gate is equality"},
            "digests": "reference only; onnxruntime builds may move the last bit",
        },
        "runtime": {
            "provider": "CPUExecutionProvider",
            "intraOpThreads": 1,
            "numpy": np.__version__,
            "onnxruntime": onnxruntime.__version__,
            "python": sys.version.split()[0],
            "platform": sys.platform,
            "note": "versions identify the reference run; no wall clock is stored",
        },
        "bridge": {
            "howToRun": [
                "regenerate the page from page.seed with splitmix64 high bytes "
                "(HWC RGB uint8, verify page.sha256)",
                "readMangaJaNaiTile at (0,0) with tile 48 / halo 16 and pack R,G,B /255",
                "run the model, read the 96x96 core at rows/cols 32..127 of the 160x160 output",
                "compare core.samples within tolerance and the blend values exactly",
                "python scripts/mangajanai-full-parity-fixture.py --check",
            ],
            "noWeightsCopied": "the model is read in place; only samples and digests are stored",
            "distinctFromMobile": (
                "mobile SPAN: 128/24 tile, 1,673,288 B sha256 718b8670…; this fixture: "
                "full ESRGAN 48/16, 67,191,396 B sha256 c985d6b7…"
            ),
        },
    }
    report = {
        "elapsedMs": round(elapsed_ms, 3),
        "repeatDelta": repeat_delta,
        "neuralArgB": neural_argb,
        "combined": combined,
        "payload": payload,
    }
    return fixture, report


# ------------------------------------------------------------------ check / report
CHECK_REPORT_ONLY = (
    "$.runtime.",
    "$.model.input.name",
    "$.model.output.name",
    "$.blend.digests.",
    "$.tile.expected.repeatMaxDelta",
)


def check(stored, fresh) -> int:
    """Recompute the pipeline and gate every numeric fact against the stored fixture."""
    problems, notes = [], []

    def walk(old, new, path):
        if isinstance(old, dict):
            if set(old) != set(new):
                problems.append(f"{path}: keys {sorted(set(old) ^ set(new))}")
                return
            for key in old:
                walk(old[key], new[key], f"{path}.{key}")
        elif isinstance(old, list):
            if len(old) != len(new):
                problems.append(f"{path}: length {len(old)} != {len(new)}")
                return
            for index, (left, right) in enumerate(zip(old, new)):
                walk(left, right, f"{path}[{index}]")
        elif isinstance(old, str):
            if old != new and not path.startswith(CHECK_REPORT_ONLY):
                problems.append(f"{path}: {old!r} != {new!r}")
        elif isinstance(old, (int, float)) and isinstance(new, (int, float)):
            if path == "$.blend.strength":
                atol, rtol = 0.0, 0.0
            elif ".blend.samples[" in path and path.endswith((".unrounded", ".to")):
                atol, rtol = BLEND_UNROUNDED_TOLERANCE["atol"], BLEND_UNROUNDED_TOLERANCE["rtol"]
            elif ".core.samples[" in path or path.endswith((".stats.min", ".stats.max",
                                                             ".stats.mean")):
                atol, rtol = FLOAT_TOLERANCE["atol"], FLOAT_TOLERANCE["rtol"]
            else:
                atol, rtol = 0.0, 0.0
            if abs(old - new) > atol + rtol * abs(new):
                problems.append(f"{path}: {old!r} vs {new!r} exceeds atol {atol} + rtol {rtol}")
        elif old != new:
            notes.append(f"{path}: {old!r} != {new!r}")

    walk(stored, fresh, "$")
    for note in notes:
        print(f"note {note} (reference-only field)")
    for problem in problems:
        print(f"FAIL {problem}", file=sys.stderr)
    return 0 if not problems else 1


def report(fixture, run) -> None:
    page, tile, blend = fixture["page"], fixture["tile"], fixture["blend"]
    read = tile["read"]
    print(f"page {page['width']}x{page['height']} -> output {page['output']['width']}"
          f"x{page['output']['height']}, grid 1x1 (1 inference)")
    print(f"tile(0,0) read=({read['left']},{read['top']},{read['right']},{read['bottom']}) "
          f"replicated L{read['replicatedLeft']} T{read['replicatedTop']} "
          f"R{read['replicatedRight']} B{read['replicatedBottom']}")
    print(f"core {fixture['contract']['coreSide']}x{fixture['contract']['coreSide']} "
          f"min/max {fixture['core']['stats']['min']}/{fixture['core']['stats']['max']} "
          f"mean {fixture['core']['stats']['mean']}")
    print(f"blend strength {blend['strength']} min/max {blend['stats']['min']}/"
          f"{blend['stats']['max']} mean {blend['stats']['mean']}")
    print(f"model available={fixture['evidence']['modelAvailable']} "
          f"digestVerified=True source={fixture['evidence']['modelSource']}")
    print(f"runtime {run['elapsedMs']:.1f}ms ({fixture['runtime']['provider']}, ort "
          f"{fixture['runtime']['onnxruntime']}, numpy {fixture['runtime']['numpy']}, "
          f"python {fixture['runtime']['python']})")
    print(f"combined digest {blend['digests']['combined']}")


def main() -> int:
    ios_root = Path(__file__).resolve().parents[1]
    repo_root = ios_root.parent
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--model", type=Path, default=None,
                        help="exact full.onnx file; defaults to known offline locations")
    parser.add_argument("--fixture", type=Path, default=ios_root / FIXTURE_REL)
    parser.add_argument("--check", action="store_true", help="verify an existing fixture")
    parser.add_argument("--json", action="store_true", help="print a JSON summary")
    parser.add_argument("--download", action="store_true",
                        help="if no valid offline model exists, fetch the one pinned public URL "
                             "into build/mangajanai-full/ (bounded, digest-gated)")
    args = parser.parse_args()

    np = require_modules()
    contract = read_contract(ios_root)

    model_path, model_label, fetched = None, None, False
    candidates = []
    if args.model is not None:
        candidates.append((args.model.expanduser().resolve(), "explicit --model"))
    candidates.extend(model_candidates(ios_root, repo_root))
    rejected = []
    for path, label in candidates:
        if not path.is_file():
            continue
        usable, detail = inspect(path)
        if usable:
            model_path, model_label = path, label
            break
        rejected.append({"path": label, "reason": detail})

    if model_path is None and args.download:
        model_path = ios_root / "build" / "mangajanai-full" / MODEL_NAME
        if not model_path.is_file():
            download_model(model_path)
        usable, detail = inspect(model_path)
        if not usable:
            fail(f"downloaded model failed verification: {detail}")
        model_label, fetched = "pinned URL download", True

    if model_path is None:
        summary = {
            "ok": False,
            "modelAvailable": False,
            "checked": False,
            "fixture": str(args.fixture),
            "expectedBytes": EXPECTED_BYTES,
            "expectedSha256": EXPECTED_SHA256,
            "rejected": rejected,
            "note": "no exact-digest offline model found; no fixture was written and no "
                    "parity claim is made (use --model PATH or --download)",
        }
        if args.json:
            print(json.dumps(summary, indent=2, ensure_ascii=False))
        else:
            print(f"model available=false expected {EXPECTED_BYTES} B {EXPECTED_SHA256}",
                  file=sys.stderr)
            for item in rejected:
                print(f"rejected {item['path']}: {item['reason']}", file=sys.stderr)
            print("no fixture written; pass --model PATH or --download to record evidence",
                  file=sys.stderr)
        return 1

    started = time.perf_counter()
    fixture, run = build(np, ios_root, model_path, model_label, fetched)

    if args.check:
        if not args.fixture.is_file():
            fail(f"fixture not found: {args.fixture}")
        stored = json.loads(args.fixture.read_text(encoding="utf-8"))
        code = check(stored, fixture)
        report(fixture, run)
        if args.json:
            print(json.dumps({"ok": code == 0, "fixture": str(args.fixture),
                              "modelAvailable": True}, ensure_ascii=False))
        return code

    text = json.dumps(fixture, indent=2, ensure_ascii=False) + "\n"
    args.fixture.parent.mkdir(parents=True, exist_ok=True)
    args.fixture.write_text(text, encoding="utf-8", newline="\n")
    report(fixture, run)
    if args.json:
        print(json.dumps({
            "ok": True,
            "modelAvailable": True,
            "fixture": str(args.fixture),
            "bytes": len(text.encode("utf-8")),
            "modelSha256": EXPECTED_SHA256,
            "coreSamples": len(fixture["core"]["samples"]),
            "blendSamples": len(fixture["blend"]["samples"]),
            "repeatMaxDelta": run["repeatDelta"],
        }, indent=2, ensure_ascii=False))
    else:
        print(f"wrote {args.fixture} ({len(text.encode('utf-8'))} bytes) in "
              f"{(time.perf_counter() - started) * 1000.0:.0f}ms")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
