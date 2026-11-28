#!/usr/bin/env python3
"""Emit and verify the parity fixture for the pinned Android MangaJaNai mobile model.

The fixture freezes the *input contract* of the Android engine, not a backend
fingerprint: a deterministic synthetic RGB tile, the exact NCHW packing order
used by MangaJaNai.kt packInput(), the expected output dimensions, a small set
of output samples and aggregate statistics, plus a float tolerance. A future iOS
native probe feeds the same bytes through its own runtime and compares against
the same samples with that tolerance. Nothing here is bitwise-stable across
backends, and no claim of bitwise equality is made.

Prerequisites (optional, never installed by this script):
    python -m pip install numpy onnxruntime        # required
    python -m pip install onnx                     # optional, graph metadata only

Usage:
    python scripts/mangajanai-parity-fixture.py                  # write tile fixture
    python scripts/mangajanai-parity-fixture.py --check          # verify tile fixture
    python scripts/mangajanai-parity-fixture.py --check --json   # machine-readable
    python scripts/mangajanai-parity-fixture.py --image          # write image fixture
    python scripts/mangajanai-parity-fixture.py --image --check  # verify image fixture
    python scripts/mangajanai-parity-fixture.py --emit-tiles DIR # dump 176x176 NCHW tiles

The tile fixture (default) freezes the model's input contract. The `--image` fixture
freezes one *whole* Android enhance() pass over a single non-square synthetic page:
it exercises the full 176x176 (TILE 128 + HALO 24 x2) tile read with clamped edge
replication, four 128-aligned cores (2x2 tiles), the 2x output crop at halo*2, and
the strength blend of MangaJaNaiMobile.combineMangaJaNaiDetail. Its samples are the
numeric facts an iOS runtime bridge must reproduce at those seams.

Only reads the Android checkout (git rev-parse / cat-file via git, file digests)
and writes the fixture file. It never touches production sources or Swift, never
installs packages, and never copies or downloads model weights.
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import math
import re
import subprocess
import sys
from pathlib import Path

EXPECTED_COMMIT = "a9c3baa4540457888824d46a67454c90a9be9e59"
ASSET_REL = Path("app/src/main/assets/comic_enhancement/janai-span-mobile.onnx")
# MangaJaNai.kt holds the pin constants and packInput(); Tiles.kt holds the halo
# replication; Runtime.kt holds the ORT session options. All three are recorded.
RUNTIME_REL = Path("app/src/main/java/com/example/ui/comic/MangaJaNai.kt")
TILES_REL = Path("app/src/main/java/com/example/ui/comic/MangaJaNaiTiles.kt")
ORT_REL = Path("app/src/main/java/com/example/ui/comic/MangaJaNaiRuntime.kt")
DEFAULT_FIXTURE = Path("parity/fixtures/mangajanai-span-mobile.parity.json")

SCHEMA = "ciallo.mangajanai.span-mobile.parity/1"
GENERATOR = {
    "algorithm": "splitmix64",
    "byteExtraction": "high byte (bits 56..63) of each 64-bit output, little-endian sequence",
    "order": "plane-major NCHW: channel R, then G, then B; each plane row-major (y, then x)",
    "quantize": "uint8 / 255.0 as float32 (Android MangaJaNai.kt packInput)",
}
# The image fixture stores the page as HWC RGB, not NCHW: the tile packing is done
# per tile by the pipeline, so the page itself is just pixels.
PAGE_GENERATOR = dict(
    GENERATOR,
    order="row-major HWC: y (top-down), then x, then channel R, G, B",
    quantize="raw uint8 channel value; the pipeline divides by 255.0 per tile",
)
MASK64 = (1 << 64) - 1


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
            f"missing optional prerequisite ({error.name}). Install explicitly:\n"
            "    python -m pip install numpy onnxruntime\n"
            "This script never installs packages and never fetches the model."
        )
    return numpy


def git(repo: Path, *args: str) -> str:
    try:
        result = subprocess.run(
            ["git", "-C", str(repo), *args],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
    except (OSError, subprocess.TimeoutExpired) as error:
        fail(f"git unavailable for pin validation: {error}")
    if result.returncode:
        fail(f"git {' '.join(args)} failed: {result.stderr.strip()}")
    return result.stdout.strip()


def load_pin(android_repo: Path, expect_commit: str):
    if not android_repo.is_dir():
        fail(f"Android checkout not found: {android_repo} (use --android-repo)")
    commit = git(android_repo, "rev-parse", "HEAD")
    if commit != expect_commit:
        fail(f"Android HEAD is {commit}, expected pinned {expect_commit}")
    tracked = git(android_repo, "ls-tree", "--name-only", commit, "--", ASSET_REL.as_posix())
    if tracked != ASSET_REL.as_posix():
        fail(f"{ASSET_REL.as_posix()} is not tracked at pinned commit {commit}")
    present = android_repo / ASSET_REL
    if not present.is_file():
        fail(f"pinned asset missing on disk: {present}")
    status = git(android_repo, "status", "--porcelain", "--", ASSET_REL.as_posix())
    return {"commit": commit, "assetTracked": True, "assetModified": bool(status)}


def read_runtime_contract(android_repo: Path):
    """Derive the packing contract from the pinned Kotlin, not from this script."""
    runtime_src = (android_repo / RUNTIME_REL).read_text(encoding="utf-8")
    packer_src = runtime_src

    def grab(pattern: str, text: str, what: str) -> str:
        match = re.search(pattern, text)
        if not match:
            fail(f"cannot read {what} from pinned Kotlin; pin is not the expected model")
        return match.group(1)

    contract = {
        "modelBytes": int(grab(r"MODEL_BYTES\s*=\s*([0-9_]+)L", runtime_src, "MODEL_BYTES").replace("_", "")),
        "modelSha256": grab(r'SHA256\s*=\s*"([0-9a-f]{64})"', runtime_src, "SHA256"),
        "tile": int(grab(r"const val TILE\s*=\s*(\d+)", runtime_src, "TILE")),
        "halo": int(grab(r"const val HALO\s*=\s*(\d+)", runtime_src, "HALO")),
    }
    for expression, label in (
        (r"inputValues\[i\]\s*=\s*\(\(p shr 16\) and 255\) / 255f", "R plane"),
        (r"inputValues\[area \+ i\]\s*=\s*\(\(p shr 8\) and 255\) / 255f", "G plane"),
        (r"inputValues\[area \* 2 \+ i\]\s*=\s*\(p and 255\) / 255f", "B plane"),
    ):
        if not re.search(expression, packer_src):
            fail(f"pinned packInput() no longer matches the expected {label} order")
    contract["channelOrder"] = ["R", "G", "B"]
    contract["side"] = contract["tile"] + contract["halo"] * 2
    contract["scale"] = 2
    for rel in (RUNTIME_REL, TILES_REL, ORT_REL):
        path = android_repo / rel
        if not path.is_file():
            fail(f"pinned Kotlin source missing: {rel.as_posix()}")
    contract["sources"] = {
        rel.as_posix(): sha256_file(android_repo / rel)
        for rel in (RUNTIME_REL, TILES_REL, ORT_REL)
    }
    return contract


def splitmix64_bytes(seed: int, count: int) -> bytes:
    """Deterministic bytes; written in the exact NCHW byte order a native probe uses."""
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


CASES = [
    # id, seed, height, width: all non-square, all tiny, one matching the recorded CPU run.
    ("tile-24x32", 0x5EED0001, 24, 32),
    ("tile-40x24", 0x5EED0002, 40, 24),
    ("tile-19x27", 0x5EED0003, 19, 27),
]


def sample_positions(height: int, width: int):
    """Fixed, documented sample indices so a native probe can read them directly."""
    candidates = [
        (0, 0, 0, 0),
        (0, 1, 0, 0),
        (0, 2, 0, 0),
        (0, 0, height - 1, 0),
        (0, 1, 0, width - 1),
        (0, 2, height - 1, width - 1),
        (0, 0, height // 2, width // 2),
        (0, 1, height // 3, width // 4),
        (0, 2, (2 * height) // 3, (3 * width) // 4),
    ]
    seen, unique = set(), []
    for item in candidates:
        if item not in seen:
            seen.add(item)
            unique.append(item)
    return unique


def number(value: float) -> float:
    return float(f"{float(value):.9g}")


def build_fixture(np, android_repo: Path, model_path: Path, pin, contract):
    import onnxruntime

    digest = sha256_file(model_path)
    size = model_path.stat().st_size
    if size != contract["modelBytes"]:
        fail(f"asset size {size} != pinned MODEL_BYTES {contract['modelBytes']}")
    if digest != contract["modelSha256"]:
        fail(f"asset sha256 {digest} != pinned SHA256 {contract['modelSha256']}")

    session = onnxruntime.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
    graph_input, graph_output = session.get_inputs()[0], session.get_outputs()[0]

    cases = []
    for case_id, seed, height, width in CASES:
        payload = splitmix64_bytes(seed, 3 * height * width)
        tensor = (np.frombuffer(payload, dtype=np.uint8).astype(np.float32) / np.float32(255.0))
        tensor = tensor.reshape(1, 3, height, width)
        output = session.run([graph_output.name], {graph_input.name: tensor})[0]
        if output.shape != (1, 3, height * 2, width * 2):
            fail(f"{case_id}: unexpected output shape {output.shape}")
        if not np.isfinite(output).all():
            fail(f"{case_id}: non-finite output values")
        repeat = session.run([graph_output.name], {graph_input.name: tensor})[0]
        samples = [
            {"index": list(index), "value": number(output[index])}
            for index in sample_positions(height * 2, width * 2)
        ]
        cases.append({
            "id": case_id,
            "seed": seed,
            "input": {
                "shape": [1, 3, height, width],
                "encoding": "base64/uint8-nchw-rgb",
                "data": base64.b64encode(payload).decode("ascii"),
            },
            "expected": {
                "shape": [1, 3, height * 2, width * 2],
                "dtype": "float32",
                "samples": samples,
                "stats": {
                    "min": number(output.min()),
                    "max": number(output.max()),
                    "mean": number(output.mean(dtype=np.float64)),
                },
            },
            "_repeatDelta": float(np.abs(repeat - output).max()),
        })

    metadata = {}
    try:
        import onnx

        model = onnx.load(str(model_path), load_external_data=False)
        metadata = {
            "opset": model.opset_import[0].version,
            "producer": f"{model.producer_name} {model.producer_version}".strip(),
        }
    except ImportError:
        metadata = {"opset": None, "producer": None}

    fixture = {
        "schema": SCHEMA,
        "description": "Pinned Android MangaJaNai mobile SPAN FP32 tile contract; compare with tolerance, not bitwise.",
        "android": {
            "pin": pin,
            "sources": contract["sources"],
            "packerSymbol": "MangaJaNai.packInput (local fun inside enhance)",
            "haloReplication": "MangaJaNaiTiles.readMangaJaNaiTile (clamped edge replication)",
        },
        "model": {
            "asset": ASSET_REL.as_posix(),
            "bytes": size,
            "sha256": digest,
            "input": {"name": graph_input.name, "dims": graph_input.shape, "type": graph_input.type},
            "output": {"name": graph_output.name, "dims": graph_output.shape, "type": graph_output.type},
            "graph": metadata,
        },
        "contract": {
            "layout": "NCHW",
            "channelOrder": contract["channelOrder"],
            "normalize": "uint8 / 255.0",
            "dtype": "float32",
            "scale": contract["scale"],
            "tile": contract["tile"],
            "halo": contract["halo"],
            "side": contract["side"],
            "composition": (
                "output is 2x; Android crops the halo ring and reads the core at "
                f"offset ({contract['halo'] * 2}) per axis, then clamps to [0,1] and rounds to 8-bit"
            ),
        },
        "generator": GENERATOR,
        "tolerance": {
            "atol": 1e-4,
            "rtol": 1e-3,
            "note": "absolute/relative per sample: |native - expected| <= atol + rtol * |expected|",
            "androidDriverGate": {"max": 0.03, "mean": 0.003},
        },
        "recordedWith": {
            "numpy": np.__version__,
            "onnxruntime": onnxruntime.__version__,
            "provider": "CPUExecutionProvider",
            "platform": sys.platform,
        },
        "cases": cases,
    }
    return fixture, cases


def dump(fixture) -> str:
    # Strip generation-only bookkeeping without mutating the in-memory fixture.
    clean = dict(fixture)
    clean["cases"] = [
        {key: value for key, value in case.items() if not key.startswith("_")}
        for case in fixture["cases"]
    ]
    return json.dumps(clean, indent=2, ensure_ascii=False, sort_keys=False) + "\n"


def check(np, fixture, android_repo: Path, model_path: Path, pin, contract) -> int:
    import onnxruntime

    problems = []
    if fixture.get("schema") != SCHEMA:
        problems.append(f"schema {fixture.get('schema')!r} != {SCHEMA!r}")
    if fixture.get("android", {}).get("pin", {}).get("commit") != pin["commit"]:
        problems.append("fixture pin does not match the validated Android checkout")
    if fixture.get("model", {}).get("sha256") != contract["modelSha256"]:
        problems.append("fixture model sha256 does not match the pinned Kotlin constant")
    if fixture.get("contract", {}).get("tile") != contract["tile"] or \
            fixture.get("contract", {}).get("halo") != contract["halo"]:
        problems.append("fixture tile/halo does not match the pinned Kotlin constants")
    if fixture.get("contract", {}).get("channelOrder") != contract["channelOrder"]:
        problems.append("fixture channel order does not match the pinned packInput()")

    session = onnxruntime.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
    input_name = fixture["model"]["input"]["name"]
    atol = float(fixture["tolerance"]["atol"])
    rtol = float(fixture["tolerance"]["rtol"])
    rows = []
    for case in fixture["cases"]:
        shape = list(case["input"]["shape"])
        expected_shape = list(case["expected"]["shape"])
        payload = base64.b64decode(case["input"]["data"], validate=True)
        regenerated = splitmix64_bytes(int(case["seed"]), len(payload))
        if regenerated != payload:
            problems.append(f"{case['id']}: input bytes are not reproducible from the recorded seed")
        if len(payload) != shape[0] * shape[1] * shape[2] * shape[3]:
            problems.append(f"{case['id']}: input byte count {len(payload)} != {shape}")
        tensor = (np.frombuffer(payload, dtype=np.uint8).astype(np.float32) / np.float32(255.0)).reshape(*shape)
        output = session.run(None, {input_name: tensor})[0]
        if list(output.shape) != expected_shape:
            problems.append(f"{case['id']}: output shape {list(output.shape)} != {expected_shape}")
            continue
        if not np.isfinite(output).all():
            problems.append(f"{case['id']}: non-finite output values")
        worst = 0.0
        for sample in case["expected"]["samples"]:
            index = tuple(sample["index"])
            got = float(output[index])
            want = float(sample["value"])
            delta = abs(got - want)
            worst = max(worst, delta)
            if delta > atol + rtol * abs(want):
                problems.append(
                    f"{case['id']}: sample {list(index)} {got:.9g} vs {want:.9g} exceeds tolerance"
                )
        stats = case["expected"]["stats"]
        checks = {"min": float(output.min()), "max": float(output.max()),
                  "mean": float(output.mean(dtype=np.float64))}
        for key, got in checks.items():
            want = float(stats[key])
            if abs(got - want) > atol + rtol * abs(want):
                problems.append(f"{case['id']}: {key} {got:.9g} vs {want:.9g} exceeds tolerance")
        rows.append({
            "id": case["id"],
            "input": shape,
            "output": list(output.shape),
            "samples": len(case["expected"]["samples"]),
            "maxSampleDelta": number(worst),
        })
    for problem in problems:
        print(f"FAIL {problem}", file=sys.stderr)
    if problems:
        return 1
    for row in rows:
        print(
            f"ok {row['id']} in={row['input']} out={row['output']} "
            f"samples={row['samples']} maxDelta={row['maxSampleDelta']:.3g}"
        )
    return 0


# --------------------------------------------------------------- image fixture
# One whole Android MangaJaNai.enhance() pass over a single non-square synthetic
# page. 180x140 keeps the pinned android size caps inert (scale = 1, so `reduced`
# is the page itself) while still producing a 2x 360x280 output and a 2x2 tile
# grid: tile 0 covers 0..127, tile 1 covers 128..179 (partial, 104px wide core),
# and rows behave the same way (140 = 128 + 12). Every edge of the clamp logic is
# therefore exercised by readMangaJaNaiTile, and three of the four tiles hit one.
IMAGE_SCHEMA = "ciallo.mangajanai.span-mobile.image-parity/1"
IMAGE_HEIGHT = 140
IMAGE_WIDTH = 180
IMAGE_SEED = 0x5EED00A1
IMAGE_STRENGTH = 0.6  # ComicImagePipeline default enhanceStrength 60 -> 0.6f
IMAGE_FIXTURE = Path("parity/fixtures/mangajanai-span-mobile-image.parity.json")
MOBILE_REL = Path("app/src/main/java/com/example/ui/comic/MangaJaNaiMobile.kt")
IMAGE_BLEND_ATOL = 1.0  # one 8-bit step: absorbs Skia's fixed-point resampling
IMAGE_BLEND_NOTE = (
    "blend samples are 8-bit composite values. `low`/`ai` are exact (ai is a 1:1 copy, "
    "low shares the detail transform), so the only modelled step is Skia's "
    "FILTER_BITMAP resample of the reduced page, reproduced here as pixel-centre "
    "bilinear with clamped edges (the same kernel IOS/src/core/comic/mangaJaNaiMobile.ts "
    "documents). Gate: |bridge - expected| <= 1. This proves the integer blend "
    "arithmetic, banding and 2x geometry, not Skia's internal fixed-point rounding."
)

# Page-space points: both sides of the 127|128 tile seam, all four page edges, the
# short partial-tile rows/columns, and the centre.
PAGE_SEAM_POINTS = [
    (0, 0), (127, 0), (128, 0), (179, 0),
    (0, 127), (127, 127), (128, 128), (0, 139),
    (127, 139), (128, 139), (179, 127), (179, 139),
    (90, 70),
]
CORE_SAMPLE_INDICES = [(0, 0, 0), (1, 0, 255), (2, 255, 0), (0, 255, 255), (1, 128, 128)]
# Neural/output space (2x): the seam lands on 255|256; 359/279 are the last column/row.
BLEND_POINTS = [
    (0, 0), (254, 0), (255, 0), (256, 0), (257, 0), (359, 0),
    (0, 279), (255, 279), (256, 279), (359, 279),
    (255, 255), (256, 255), (255, 256), (256, 256),
    (179, 139), (180, 140),
]


def mobile_size(width: int, height: int, tiles: int, tile: int):
    """MangaJaNaiMobile.mangaMobileInputSize, verbatim (roundToInt = floor(x+0.5))."""
    scale = min(1.0, 1400.0 / max(width, height), math.sqrt(900_000.0 / (width * height)))
    w, h = (max(1, int(math.floor(width * scale + 0.5))),
            max(1, int(math.floor(height * scale + 0.5))))
    budget = max(1, tiles)
    while -(-w // tile) * -(-h // tile) > budget:
        w, h = max(1, int(w * 0.93)), max(1, int(h * 0.93))
    return w, h


def output_size(width: int, height: int):
    """MangaJaNai.outputSize, verbatim."""
    scale = min(2.0, 3200.0 / max(width, height), math.sqrt(4_000_000.0 / (width * height)))
    return (max(1, int(math.floor(width * scale + 0.5))),
            max(1, int(math.floor(height * scale + 0.5))))


def read_mangajanai_tile(argb, source_width, source_height, x, y, tile, halo):
    """MangaJaNaiTiles.readMangaJaNaiTile, verbatim (one read + clamped replication)."""
    side = tile + halo * 2
    target = [0] * (side * side)
    left, top = max(0, x - halo), max(0, y - halo)
    right, bottom = min(source_width, x + tile + halo), min(source_height, y + tile + halo)
    dx, dy = left - x + halo, top - y + halo
    width, height = right - left, bottom - top
    for row in range(height):
        source = (top + row) * source_width + left
        destination = (dy + row) * side + dx
        target[destination:destination + width] = argb[source:source + width]
    for row in range(dy, dy + height):
        base = row * side
        if dx:
            target[base:base + dx] = [target[base + dx]] * dx
        if side - dx - width:
            target[base + dx + width:base + side] = ([target[base + dx + width - 1]]
                                                    * (side - dx - width))
    if dy:
        target[:dy * side] = target[dy * side:(dy + 1) * side] * dy
    if side - dy - height:
        last = target[(dy + height - 1) * side:(dy + height) * side]
        target[(dy + height) * side:] = last * (side - dy - height)
    geometry = {"left": left, "top": top, "right": right, "bottom": bottom,
                "dx": dx, "dy": dy, "width": width, "height": height,
                "replicatedLeft": dx, "replicatedTop": dy,
                "replicatedRight": side - dx - width, "replicatedBottom": side - dy - height}
    return target, geometry


def pack_nchw(np, argb, side):
    """MangaJaNai.kt packInput(): Int / 255f per plane, R then G then B, row-major."""
    pixels = np.asarray(argb, dtype=np.int64).reshape(side, side)
    values = np.empty((3, side, side), dtype=np.float32)
    values[0] = ((pixels >> 16) & 255).astype(np.float32) / np.float32(255.0)
    values[1] = ((pixels >> 8) & 255).astype(np.float32) / np.float32(255.0)
    values[2] = (pixels & 255).astype(np.float32) / np.float32(255.0)
    return values.reshape(1, 3, side, side)


def crop_core(np, output, halo, side, core_side):
    """MangaJaNai.kt L206-209: read the 2x output core at halo*2 with a 2*SIDE row stride.

    The Kotlin code addresses a flat FloatBuffer as
    c * area * 4 + (row + HALO*2) * SIDE * 2 + HALO*2, where area == SIDE*SIDE, so
    `area * 4` is exactly one output plane (2*SIDE)^2. Reproduced literally here.
    """
    area = side * side
    flat = np.asarray(output, dtype=np.float32).reshape(-1)
    core = np.empty((3, core_side, core_side), dtype=np.float32)
    for channel in range(3):
        for row in range(core_side):
            start = (channel * area * 4 + (row + halo * 2) * side * 2 + halo * 2)
            core[channel, row] = flat[start:start + core_side]
    return core


def round_to_int(np, values):
    """Kotlin Float.roundToInt() == round half up toward +infinity."""
    return np.floor(np.asarray(values, dtype=np.float32).astype(np.float64) + 0.5).astype(np.int64)


def resample_rgb(np, rgb, dst_width, dst_height):
    """Pixel-centre bilinear with clamped edges — the documented Canvas FILTER model."""
    source_height, source_width = rgb.shape[:2]
    xs = (np.arange(dst_width) + 0.5) * (source_width / dst_width) - 0.5
    ys = (np.arange(dst_height) + 0.5) * (source_height / dst_height) - 0.5
    x0, y0 = np.floor(xs).astype(np.int64), np.floor(ys).astype(np.int64)
    tx, ty = (xs - x0)[None, :, None], (ys - y0)[:, None, None]
    xa, xb = np.clip(x0, 0, source_width - 1), np.clip(x0 + 1, 0, source_width - 1)
    ya, yb = np.clip(y0, 0, source_height - 1), np.clip(y0 + 1, 0, source_height - 1)
    source = rgb.astype(np.float64)
    top = source[ya][:, xa] * (1 - tx) + source[ya][:, xb] * tx
    bottom = source[yb][:, xa] * (1 - tx) + source[yb][:, xb] * tx
    sampled = top * (1 - ty) + bottom * ty
    return np.clip(round_to_int(np, sampled.astype(np.float32)), 0, 255)


def blend_page(np, original, reduced, neural, width, height, strength):
    """MangaJaNaiMobile.combineMangaJaNaiDetail, band by band."""
    detail = resample_rgb(np, original, width, height)
    low = resample_rgb(np, reduced, width, height)
    ai = resample_rgb(np, neural, width, height)
    combined = detail.copy()
    blend = np.float32(min(max(strength, 0.0), 1.0))
    unrounded = np.zeros_like(detail, dtype=np.float64)
    band_height = min(48, height)
    for y in range(0, height, band_height):
        rows = min(band_height, height - y)
        for channel in range(3):
            base = combined[y:y + rows, :, channel].astype(np.int64)
            delta = (ai[y:y + rows, :, channel].astype(np.int64)
                     - low[y:y + rows, :, channel].astype(np.int64)).astype(np.float32)
            value = delta * blend  # Kotlin: Int * Float -> float32
            # Kotlin: from + delta * blend is Int + Float, i.e. float32 arithmetic.
            total = base.astype(np.float32) + value
            unrounded[y:y + rows, :, channel] = total.astype(np.float64)
            combined[y:y + rows, :, channel] = np.clip(round_to_int(np, total), 0, 255)
    return combined, detail, low, ai, unrounded


def argb_digest(np, image):
    """SHA-256 of the ARGB8888 raster as little-endian uint32 — a reference fingerprint."""
    return hashlib.sha256(np.asarray(image, dtype="<u4").tobytes()).hexdigest()


def build_image(np, android_repo: Path, model_path: Path):
    import time

    import onnxruntime

    mobile_source = (android_repo / MOBILE_REL).read_text(encoding="utf-8")
    runtime_source = (android_repo / RUNTIME_REL).read_text(encoding="utf-8")
    for needle, label in (
        ("val scale = minOf(1.0, 1400.0 / maxOf(width, height), "
         "sqrt(900_000.0 / (width.toDouble() * height)))", "mangaMobileInputSize cap"),
        ("val bandHeight = minOf(48, height)", "combineMangaJaNaiDetail band height"),
        ("val delta = ((ai[i] shr shift) and 255) - ((low[i] shr shift) and 255)", "blend delta"),
        ("pixel = pixel or ((from + delta * blend).roundToInt().coerceIn(0, 255) shl shift)",
         "blend rounding"),
        ("val scale = min(2.0, min(3200.0 / maxOf(width, height), "
         "sqrt(4_000_000.0 / (width.toDouble() * height))))", "outputSize cap"),
    ):
        if needle not in (mobile_source if label != "outputSize cap" else runtime_source):
            fail(f"pinned Kotlin no longer contains the {label}; refusing to model it")
    tile = int(re.search(r"const val TILE\s*=\s*(\d+)", runtime_source).group(1))
    halo = int(re.search(r"const val HALO\s*=\s*(\d+)", runtime_source).group(1))
    side = tile + halo * 2
    core_side = tile * 2
    core_area = core_side * core_side
    area = side * side
    if tile != 128 or halo != 24:
        fail(f"unexpected pinned TILE/HALO {tile}/{halo}")

    # Refuse to record samples unless the asset is exactly the pinned model.
    pinned_bytes = int(re.search(r"MODEL_BYTES\s*=\s*([0-9_]+)L",
                                 runtime_source).group(1).replace("_", ""))
    pinned_sha = re.search(r'SHA256\s*=\s*"([0-9a-f]{64})"', runtime_source).group(1)
    actual_digest = sha256_file(model_path)
    if model_path.stat().st_size != pinned_bytes or actual_digest != pinned_sha:
        fail(f"model {model_path} ({model_path.stat().st_size} B, {actual_digest}) "
             f"is not the pinned {pinned_bytes} B / {pinned_sha}")

    reduced_width, reduced_height = mobile_size(IMAGE_WIDTH, IMAGE_HEIGHT, 4, tile)
    if (reduced_width, reduced_height) != (IMAGE_WIDTH, IMAGE_HEIGHT):
        fail("page size no longer keeps the android downscale inert; pick another page")
    out_width, out_height = output_size(IMAGE_WIDTH, IMAGE_HEIGHT)
    tile_columns = -(-reduced_width // tile)
    tile_rows = -(-reduced_height // tile)

    payload = splitmix64_bytes(IMAGE_SEED, 3 * IMAGE_HEIGHT * IMAGE_WIDTH)
    rgb = np.frombuffer(payload, dtype=np.uint8).reshape(IMAGE_HEIGHT, IMAGE_WIDTH, 3)
    argb = (0xFF000000 | (rgb[:, :, 0].astype(np.int64) << 16)
            | (rgb[:, :, 1].astype(np.int64) << 8) | rgb[:, :, 2].astype(np.int64))
    argb_list = argb.reshape(-1).tolist()

    session = onnxruntime.InferenceSession(str(model_path), providers=["CPUExecutionProvider"])
    input_name = session.get_inputs()[0].name
    neural = np.zeros((reduced_height * 2, reduced_width * 2), dtype=np.int64)
    started = time.perf_counter()
    tiles, tensors, cores = [], [], []
    for y in range(0, reduced_height, tile):
        for x in range(0, reduced_width, tile):
            target, geometry = read_mangajanai_tile(
                argb_list, reduced_width, reduced_height, x, y, tile, halo)
            tensor = pack_nchw(np, target, side)
            output = session.run(None, {input_name: tensor})[0]
            if output.shape != (1, 3, side * 2, side * 2):
                fail(f"tile {x},{y}: unexpected output shape {output.shape}")
            if not np.isfinite(output).all():
                fail(f"tile {x},{y}: non-finite output values")
            core = crop_core(np, output, halo, side, core_side)
            channel_values = np.clip(core, 0.0, 1.0).astype(np.float32) * np.float32(255.0)
            pixels = round_to_int(np, channel_values)
            tw, th = min(tile, reduced_width - x) * 2, min(tile, reduced_height - y) * 2
            for ty in range(th):
                start = (y * 2 + ty) * (reduced_width * 2) + x * 2
                neural[y * 2 + ty, x * 2:x * 2 + tw] = (
                    0xFF000000 | (pixels[0, ty, :tw] << 16) | (pixels[1, ty, :tw] << 8)
                    | pixels[2, ty, :tw])
            tensors.append(tensor)
            cores.append(core)
            tiles.append({
                "x": x, "y": y,
                "read": geometry,
                "core": {"width": core_side, "height": core_side,
                         "outputWidth": tw, "outputHeight": th,
                         "neuralX": x * 2, "neuralY": y * 2},
                "crop": {"planeStride": area * 4, "rowStride": side * 2,
                         "offsetRow": halo * 2, "offsetColumn": halo * 2,
                         "note": "4*SIDE*SIDE == (2*SIDE)^2, so area*4 is also the plane size"},
                "samples": [
                    {"channel": channel, "row": row, "column": column,
                     "value": number(core[channel, row, column])}
                    for channel, row, column in CORE_SAMPLE_INDICES
                ],
                "stats": {"min": number(core.min()), "max": number(core.max()),
                          "mean": number(core.mean(dtype=np.float64))},
            })
    neural_rgb = np.stack([(neural >> 16) & 255, (neural >> 8) & 255, neural & 255], axis=-1)
    combined, detail, low, ai, unrounded = blend_page(
        np, rgb, rgb, neural_rgb, out_width, out_height, IMAGE_STRENGTH)
    elapsed_ms = (time.perf_counter() - started) * 1000.0

    page_samples = []
    for x, y in PAGE_SEAM_POINTS:
        for channel, name in enumerate("RGB"):
            tile_x, tile_y = x // tile, y // tile
            core = cores[tile_y * tile_columns + tile_x]
            page_samples.append({
                "x": x, "y": y, "channel": name,
                "tile": [tile_x * tile, tile_y * tile],
                "coreIndex": [y - tile_y * tile, x - tile_x * tile],
                "value": number(core[channel, y - tile_y * tile, x - tile_x * tile]),
            })

    blend_samples = []
    for x, y in BLEND_POINTS:
        for channel, name in enumerate("RGB"):
            blend_samples.append({
                "x": x, "y": y, "channel": name,
                "low": int(low[y, x, channel]), "ai": int(ai[y, x, channel]),
                "delta": int(ai[y, x, channel] - low[y, x, channel]),
                "unrounded": float(f"{unrounded[y, x, channel]:.6f}"),
                "value": int(combined[y, x, channel]),
            })

    fixture = {
        "schema": IMAGE_SCHEMA,
        "description": (
            "Single synthetic page through the pinned Android MangaJaNai.enhance() tile "
            "pipeline: 176x176 tile read with clamped edge replication, 2x2 grid of 128 "
            "cores, 2x halo*2 crop, and the strength blend. Compare with tolerance, not "
            "bitwise; no model weights are stored here."
        ),
        "android": {
            "commit": EXPECTED_COMMIT,
            "sources": {
                MOBILE_REL.as_posix(): sha256_file(android_repo / MOBILE_REL),
                RUNTIME_REL.as_posix(): sha256_file(android_repo / RUNTIME_REL),
                TILES_REL.as_posix(): sha256_file(android_repo / TILES_REL),
                ORT_REL.as_posix(): sha256_file(android_repo / ORT_REL),
            },
            "tileSource": "MangaJaNaiTiles.readMangaJaNaiTile",
            "packerSource": "MangaJaNai.enhance.packInput (local fun)",
            "cropSource": "MangaJaNai.kt L206-209",
            "blendSource": "MangaJaNaiMobile.combineMangaJaNaiDetail",
        },
        "model": {
            "asset": ASSET_REL.as_posix(),
            "bytes": model_path.stat().st_size,
            "sha256": sha256_file(model_path),
            "input": {"name": input_name, "shape": [1, 3, side, side]},
            "output": {"name": session.get_outputs()[0].name,
                       "shape": [1, 3, side * 2, side * 2]},
        },
        "contract": {
            "layout": "NCHW", "channelOrder": ["R", "G", "B"],
            "normalize": "uint8 / 255.0 as float32", "dtype": "float32",
            "tile": tile, "halo": halo, "side": side, "scale": 2,
            "coreSide": core_side,
            "haloOffsetInOutput": halo * 2,
            "pixelFormat": "ARGB8888 little-endian uint32; alpha forced 0xFF",
        },
        "page": {
            "generator": PAGE_GENERATOR,
            "seed": IMAGE_SEED,
            "height": IMAGE_HEIGHT, "width": IMAGE_WIDTH,
            "encoding": "splitmix64 high bytes -> HWC RGB uint8, 75600 bytes",
            "bytes": len(payload),
            "sha256": hashlib.sha256(payload).hexdigest(),
            "reduced": {"width": reduced_width, "height": reduced_height,
                        "downscaleInert": reduced_width == IMAGE_WIDTH},
            "output": {"width": out_width, "height": out_height, "scale": 2},
            "grid": {"columns": tile_columns, "rows": tile_rows,
                     "inferences": len(tiles)},
            "strength": IMAGE_STRENGTH,
        },
        "tiles": tiles,
        "pageSamples": {
            "note": ("fp32 cropped-core values addressed in page space, so each pair "
                     "[127,0] / [128,0] crosses the tile seam into a different buffer"),
            "samples": page_samples,
        },
        "blend": {
            "bandHeight": min(48, out_height),
            "samples": blend_samples,
            "digests": {
                "detail": argb_digest(np, 0xFF000000 | (detail[:, :, 0] << 16)
                                      | (detail[:, :, 1] << 8) | detail[:, :, 2]),
                "low": argb_digest(np, 0xFF000000 | (low[:, :, 0] << 16)
                                   | (low[:, :, 1] << 8) | low[:, :, 2]),
                "ai": argb_digest(np, 0xFF000000 | (ai[:, :, 0] << 16)
                                  | (ai[:, :, 1] << 8) | ai[:, :, 2]),
                "combined": argb_digest(np, 0xFF000000 | (combined[:, :, 0] << 16)
                                        | (combined[:, :, 1] << 8) | combined[:, :, 2]),
                "neural": argb_digest(np, neural),
                "note": "reference fingerprints of the CPU run; reported, not gated",
            },
            "stats": {"min": int(combined.min()), "max": int(combined.max()),
                      "mean": float(f"{combined.mean(dtype=np.float64):.6f}")},
        },
        "tolerance": {
            "pageSamples": {"atol": 1e-4, "rtol": 1e-3,
                            "note": "fp32 network values; |bridge - expected| <= atol + rtol*|expected|"},
            "blendSamples": {"atol": IMAGE_BLEND_ATOL, "rtol": 0.0, "note": IMAGE_BLEND_NOTE},
            "digests": "reference only; onnxruntime/ep versions may move the last bit",
        },
        "runtime": {
            "provider": "CPUExecutionProvider",
            "numpy": np.__version__,
            "onnxruntime": onnxruntime.__version__,
            "python": sys.version.split()[0],
            "platform": sys.platform,
            "note": ("versions identify the reference run; wall clock is reported on stdout "
                     "and in --emit-tiles/manifest.json so this file stays byte-reproducible"),
        },
        "bridge": {
            "howToRun": [
                "python scripts/mangajanai-parity-fixture.py --emit-tiles build/mangajanai-tiles",
                "feed each tile-*.nchw-f32.bin (1x3x176x176 float32 LE) to the Mac runtime bridge",
                "compare its 1x3x352x352 output core at rows/cols 48..303 and the 8-bit "
                "page raster at the recorded coordinates",
                "python scripts/mangajanai-parity-fixture.py --image --check",
            ],
            "inputBytes": (
                "regenerate the page from `page.seed` with splitmix64 high bytes "
                "(HWC RGB uint8, verify against page.sha256); --emit-tiles also writes "
                "page-hwc-rgb-u8.bin and page-argb-u32le.bin"
            ),
            "tileInput": "page-space read rect + replication counts in tiles[*].read",
            "binaries": (
                "tile-x*/nchw-f32.bin (model input), tile-x*/core-chw-f32.bin (cropped "
                "fp32 core), neural-argb-u32le.bin (pre-blend), blend-argb-u32le.bin "
                "(final); manifest.json records shape/dtype/sha256 and wall clock"
            ),
            "noWeightsCopied": (
                "the model file is read from the Android checkout and never copied into "
                "this repo; only numeric samples and digests are stored"
            ),
        },
    }
    art = {"tensors": tensors, "cores": cores, "payload": payload, "argb": argb,
           "neural": neural, "combined": combined, "detail": detail, "low": low, "ai": ai,
           "reduced": (reduced_width, reduced_height), "output": (out_width, out_height),
           "elapsedMs": round(elapsed_ms, 3),
           "perTileMs": round(elapsed_ms / max(1, len(tiles)), 3)}
    return fixture, art


def emit_tiles(directory: Path, fixture, art) -> list:
    np = __import__("numpy")
    directory.mkdir(parents=True, exist_ok=True)
    written = []

    def put(name: str, data: bytes, shape, dtype: str, note: str):
        path = directory / name
        path.write_bytes(data)
        written.append({"file": name, "shape": list(shape), "dtype": dtype,
                        "bytes": len(data), "sha256": hashlib.sha256(data).hexdigest(),
                        "note": note})

    put("page-hwc-rgb-u8.bin", art["payload"],
        [fixture["page"]["height"], fixture["page"]["width"], 3], "uint8",
        "synthetic page, rows top-down, RGB")
    put("page-argb-u32le.bin", art["argb"].astype("<u4").tobytes(),
        [fixture["page"]["height"], fixture["page"]["width"]], "uint32",
        "same page as Bitmap ARGB8888")
    for tile, tensor, core in zip(fixture["tiles"], art["tensors"], art["cores"]):
        name = f"tile-x{tile['x']}-y{tile['y']}"
        put(f"{name}-nchw-f32.bin", tensor.astype("<f4").tobytes(),
            [1, 3, fixture["contract"]["side"], fixture["contract"]["side"]], "float32",
            "packInput output, R/G/B planes")
        put(f"{name}-core-chw-f32.bin", core.astype("<f4").tobytes(),
            [3, fixture["contract"]["coreSide"], fixture["contract"]["coreSide"]], "float32",
            "cropped 2x core (halo*2 offset)")
    put("neural-argb-u32le.bin", art["neural"].astype("<u4").tobytes(),
        [fixture["page"]["output"]["height"], fixture["page"]["output"]["width"]], "uint32",
        "AI page before blend (8-bit, clamp+round applied)")
    put("blend-argb-u32le.bin",
        (0xFF000000 | (art["combined"][:, :, 0].astype(np.int64) << 16)
         | (art["combined"][:, :, 1] << 8) | art["combined"][:, :, 2]).astype("<u4").tobytes(),
        [fixture["page"]["output"]["height"], fixture["page"]["output"]["width"]], "uint32",
        "final combineMangaJaNaiDetail output at strength 0.6")
    manifest = {"schema": fixture["schema"], "files": written,
                "page": fixture["page"], "contract": fixture["contract"],
                "tolerance": fixture["tolerance"],
                "runtime": dict(fixture["runtime"], milliseconds=art["elapsedMs"],
                                perTileMilliseconds=art["perTileMs"])}
    (directory / "manifest.json").write_text(
        json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    return written


IMAGE_FLOAT_TOLERANCE = {
    "$.pageSamples.samples": (1e-4, 1e-3),
    "$.tiles": (1e-4, 1e-3),
    "$.blend.samples": (IMAGE_BLEND_ATOL, 0.0),
}


IMAGE_CHECKED_DIGESTS = ("$.page.sha256", "$.model.sha256")
# Everything whose value legitimately moves between onnxruntime/binding versions.
IMAGE_REPORT_ONLY = (
    "$.blend.digests.",
    "$.runtime.numpy",
    "$.runtime.onnxruntime",
    "$.runtime.python",
    "$.runtime.platform",
    "$.model.input.name",
    "$.model.output.name",
)


def image_check(stored, fresh) -> int:
    """Compare a stored image fixture against a fresh CPU run of the same pipeline.

    Gated: page/seed digests, tile read geometry, tile core samples (fp32),
    page-space seam samples (fp32), and the 8-bit blend samples. Reported but not
    gated: pipeline rasters and library versions, which are backend fingerprints.
    """
    problems, notes = [], []

    def tolerance(path: str):
        for prefix, value in IMAGE_FLOAT_TOLERANCE.items():
            if path.startswith(prefix):
                return value
        return (0.0, 0.0)

    def walk(old, new, path):  # noqa: C901 - one small recursive comparer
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
        elif isinstance(old, str) and (
                path in IMAGE_CHECKED_DIGESTS or not path.startswith(IMAGE_REPORT_ONLY)):
            if old != new:
                problems.append(f"{path}: {old!r} != {new!r}")
        elif isinstance(old, (int, float)) and isinstance(new, (int, float)):
            atol, rtol = tolerance(path)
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


def image_report(fixture, art, written=None, directory=None) -> None:
    page, blend = fixture["page"], fixture["blend"]
    print(f"page {page['width']}x{page['height']} -> reduced {page['reduced']['width']}"
          f"x{page['reduced']['height']} -> output {page['output']['width']}"
          f"x{page['output']['height']}, grid {page['grid']['columns']}"
          f"x{page['grid']['rows']} ({page['grid']['inferences']} inferences)")
    for tile in fixture["tiles"]:
        read = tile["read"]
        print(f"tile({tile['x']},{tile['y']}) read=({read['left']},{read['top']},"
              f"{read['right']},{read['bottom']}) core={tile['core']['outputWidth']}x"
              f"{tile['core']['outputHeight']} replicated L{read['replicatedLeft']}"
              f" T{read['replicatedTop']} R{read['replicatedRight']}"
              f" B{read['replicatedBottom']}")
    print(f"blend strength {page['strength']} min/max {blend['stats']['min']}/"
          f"{blend['stats']['max']} mean {blend['stats']['mean']}")
    print(f"runtime {art['elapsedMs']:.1f}ms "
          f"({fixture['runtime']['provider']}, ort {fixture['runtime']['onnxruntime']}, "
          f"numpy {fixture['runtime']['numpy']}, python {fixture['runtime']['python']})")
    print(f"combined digest {blend['digests']['combined']}")
    if written:
        print(f"emitted {len(written)} data files + manifest.json to {directory}")


def main() -> int:
    repo_root = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--android-repo", type=Path, default=repo_root / "novel-reader",
                        help="Android checkout pinned at the recorded commit")
    parser.add_argument("--expect-commit", default=EXPECTED_COMMIT)
    parser.add_argument("--model", type=Path, default=None,
                        help="model asset path (defaults to <android-repo>/" + ASSET_REL.as_posix() + ")")
    parser.add_argument("--fixture", type=Path, default=repo_root / "IOS" / DEFAULT_FIXTURE)
    parser.add_argument("--check", action="store_true", help="verify an existing fixture instead of writing it")
    parser.add_argument("--json", action="store_true", help="print a JSON summary on stdout")
    parser.add_argument("--skip-pin", action="store_true",
                        help="skip git pin validation when no Android checkout is available")
    parser.add_argument("--image", action="store_true",
                        help="use the single non-square whole-page fixture instead of the tile fixture")
    parser.add_argument("--image-fixture", type=Path, default=None,
                        help="image fixture path (defaults to " + IMAGE_FIXTURE.as_posix() + ")")
    parser.add_argument("--emit-tiles", type=Path, default=None, metavar="DIR",
                        help="write the image fixture's NCHW tiles/cores as raw float32 files into DIR")
    args = parser.parse_args()

    np = require_modules()
    android_repo = args.android_repo.resolve()
    model_path = (args.model or (android_repo / ASSET_REL)).resolve()
    if args.skip_pin:
        pin = {"commit": EXPECTED_COMMIT, "assetTracked": None, "assetModified": None,
               "validation": "skipped"}
        contract = read_runtime_contract(android_repo)
    else:
        pin = load_pin(android_repo, args.expect_commit)
        pin["validation"] = "git rev-parse + ls-tree"
        contract = read_runtime_contract(android_repo)

    if args.image or args.emit_tiles:
        image_path = args.image_fixture or (repo_root / "IOS" / IMAGE_FIXTURE)
        fixture, art = build_image(np, android_repo, model_path)
        if args.emit_tiles:
            directory = args.emit_tiles.resolve()
            written = emit_tiles(directory, fixture, art)
            image_report(fixture, art, written, directory)
            if args.json:
                print(json.dumps({"ok": True, "tiles": written}, ensure_ascii=False))
            return 0
        if args.check:
            if not image_path.is_file():
                fail(f"image fixture not found: {image_path}")
            code = image_check(json.loads(image_path.read_text(encoding="utf-8")), fixture)
            image_report(fixture, art)
            if args.json:
                print(json.dumps({"ok": code == 0, "fixture": str(image_path)}, ensure_ascii=False))
            return code
        text = json.dumps(fixture, indent=2, ensure_ascii=False) + "\n"
        image_path.parent.mkdir(parents=True, exist_ok=True)
        image_path.write_text(text, encoding="utf-8", newline="\n")
        image_report(fixture, art)
        print(f"wrote {image_path} ({len(text.encode('utf-8'))} bytes)")
        return 0

    if args.check:
        if not args.fixture.is_file():
            fail(f"fixture not found: {args.fixture}")
        fixture = json.loads(args.fixture.read_text(encoding="utf-8"))
        code = check(np, fixture, android_repo, model_path, pin, contract)
        if args.json:
            print(json.dumps({"ok": code == 0, "fixture": str(args.fixture)}, ensure_ascii=False))
        return code

    fixture, cases = build_fixture(np, android_repo, model_path, pin, contract)
    deltas = [case["_repeatDelta"] for case in cases]
    text = dump(fixture)
    args.fixture.parent.mkdir(parents=True, exist_ok=True)
    args.fixture.write_text(text, encoding="utf-8", newline="\n")

    summary = {
        "ok": True,
        "fixture": str(args.fixture),
        "bytes": len(text.encode("utf-8")),
        "pin": pin["commit"],
        "modelSha256": contract["modelSha256"],
        "cases": [
            {"id": case["id"], "input": case["input"]["shape"],
             "output": case["expected"]["shape"], "repeatMaxDelta": case["_repeatDelta"]}
            for case in cases
        ],
        "maxRepeatDelta": max(deltas) if deltas else 0.0,
    }
    if args.json:
        print(json.dumps(summary, indent=2, ensure_ascii=False))
    else:
        print(f"pin {pin['commit']} ({pin['validation']})")
        print(f"model {contract['modelBytes']} bytes sha256 {contract['modelSha256']}")
        for case in summary["cases"]:
            print(f"generated {case['id']} in={case['input']} out={case['output']} "
                  f"repeatMaxDelta={case['repeatMaxDelta']:.3g}")
        print(f"wrote {args.fixture} ({summary['bytes']} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
