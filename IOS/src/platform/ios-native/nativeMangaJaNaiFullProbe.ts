/**
 * nativeMangaJaNaiFullProbe.ts — one optional, truthful golden check for the native
 * MangaJaNai *Full* bridge (48×48 page → 96×96 ARGB).
 *
 * ── Why this file exists ──────────────────────────────────────────────────────────
 *
 * `mangaJaNaiFullModel.ts` owns *installing* `Documents/mangajanai/full/full.onnx`
 * (67,191,396 B, SHA-256 c985d6b7…). Nothing here downloads, copies, stages or
 * discovers weights: the only thing this file does is use the model **if it is
 * already provisioned** through the two production native methods —
 *
 *   ReaderMangaModels.mangaJaNaiFullStatus():            { available: boolean }
 *   ReaderMangaModels.enhanceMangaJaNaiFull({ jobId, width, height, strength }):
 *                                                        { width: number; height: number }
 *
 * `mangaJaNaiFullStatus()` is a full size + SHA-256 check on the installed file (see
 * `ReaderMangaModelsPlugin.swift:784-789`), so `available === true` is evidence that
 * the exact pinned weights are in place — not merely that a file exists.
 *
 * ── What is frozen, and where it comes from ───────────────────────────────────────
 *
 * Everything numeric is read from `parity/fixtures/mangajanai-full.parity.json`
 * (schema `ciallo.mangajanai.full.parity/1`), which was recorded by
 * `scripts/mangajanai-full-parity-fixture.py` from the pinned Android 1.6.9 reference:
 *
 *   • page:    48×48, splitmix64 seed 1592590577, high-byte extraction, HWC RGB uint8
 *   • contract: NCHW, R/G/B, /255, float32, tile 48, halo 16, side 80, core 96, scale 2
 *   • blend:   strength 0.6, 8 points × 3 channels with `source`, `unrounded`, `value`
 *
 * The page is regenerated in-process from the seed and its SHA-256 is compared with
 * `page.sha256`, so a drifted generator fails before the bridge is called. Each blend
 * sample's `source` byte is also compared with the regenerated page, so the expected
 * samples cannot be re-pointed at a different pixel.
 *
 * ── The gate ──────────────────────────────────────────────────────────────────────
 *
 * The native result must be exactly 96×96 ARGB with `alpha === 0xFF` everywhere. At
 * each fixture point the 8-bit channel is compared with the fixture's **unrounded**
 * blend value within the fixture's own declared tolerance plus one rounding step (±1).
 * The gate is not a literal in this file: `tolerance.blendValues.atol` is read from the
 * fixture (and must still be 0 — the recorded 8-bit composite is integer-exact), and the
 * extra step is the cost of comparing against `unrounded` instead of the recorded
 * `value`. Both sides compute float32 `source + (to - source) * 0.6`, but different
 * onnxruntime builds may move the last bit of `to`, so an exact 8-bit equality would be
 * a flaky gate on a truthful run. The detail reports the observed maximum deviation as
 * evidence. The fixture's `digests` are reference fingerprints and are deliberately
 * *not* gated.
 *
 * ── Failure and cleanup ───────────────────────────────────────────────────────────
 *
 * This function never returns a "pass" for a partial run: missing weights, a status
 * error, a wrong geometry, a short/oversized `output.argb`, a non-opaque pixel or a
 * deviation above the threshold all throw with the concrete fact. The job directory is
 * a fresh UUID (`mangajanai/jobs/<uuid>`) holding only this probe's
 * `input.argb` / `output.argb`, and both files are deleted in `finally` whether the run
 * succeeded or not. No production job name, model file or other directory is touched.
 */

import { registerPlugin } from '@capacitor/core';
import {
  MANGA_JANAI_FULL_MODEL_BYTES,
  MANGA_JANAI_FULL_SHA256,
} from '@core/comic/mangaJaNaiFull';
import type { FileSystemApi } from '@platform/interfaces';
import parityFixture from '../../../parity/fixtures/mangajanai-full.parity.json';
import { MANGA_JANAI_FULL_MODEL_PATH } from './mangaJaNaiFullModel';
import {
  MANGA_JANAI_INPUT_FILE,
  MANGA_JANAI_JOB_ROOT,
  MANGA_JANAI_OUTPUT_FILE,
} from './mangaJaNaiNative';
import { nonThenablePlugin } from './pluginProxy';

/* ── Contract constants (from the fixture, asserted at run time) ─────────────────── */

const SCHEMA = 'ciallo.mangajanai.full.parity/1';
/**
 * Extra slack, in 8-bit units, on top of the fixture's own declared `blendValues.atol`.
 *
 * The fixture gates the **rounded** 8-bit composite by equality (`blendValues.atol = 0`)
 * and separately records the float blend (`unrounded`) with `blendUnrounded.atol = 1e-3`.
 * This probe only sees the bridge's 8-bit output, so it compares against `unrounded` and
 * therefore has to absorb one rounding step (±0.5) on top of the fixture's own atol; the
 * fixture's note ("onnxruntime builds may move the last bit") is what the remaining half
 * step covers. The effective gate is still ±1 — the number was not relaxed, it is now
 * derived from the fixture instead of being a second, independently drifting literal.
 */
const ROUNDING_STEP = 1;
const MASK64 = (1n << 64n) - 1n;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
/** The fixture's `channel` field: `R`, `G`, `B` (contract `channelOrder`). */
type Channel = 'R' | 'G' | 'B';

/* ── Native bridge (only the two production methods used here) ───────────────────── */

export interface ReaderMangaJaNaiFullProbeBridge {
  /** Read-only pin check on `Documents/mangajanai/full/full.onnx`. */
  mangaJaNaiFullStatus(): Promise<{ available: boolean }>;
  /** Full engine over `mangajanai/jobs/<jobId>/{input,output}.argb`. */
  enhanceMangaJaNaiFull(options: {
    jobId: string;
    width: number;
    height: number;
    strength: number;
  }): Promise<{ width: number; height: number }>;
}

/** `ReaderMangaModels` resolved lazily; `nonThenablePlugin` matches the other bridges. */
export function nativeMangaJaNaiFullProbeBridge(): ReaderMangaJaNaiFullProbeBridge {
  return nonThenablePlugin(
    registerPlugin<ReaderMangaJaNaiFullProbeBridge>('ReaderMangaModels'),
  );
}

/**
 * `true` only when the native status reports the pinned Full weights as available.
 *
 * A throw (plugin missing, simulator hook not compiled, transport error) is reported
 * as `false`, so the caller plans zero Full records instead of inventing a pass.
 */
export async function mangaJaNaiFullProvisioned(
  bridge: ReaderMangaJaNaiFullProbeBridge = nativeMangaJaNaiFullProbeBridge(),
): Promise<boolean> {
  try {
    const status = await bridge.mangaJaNaiFullStatus();
    return status?.available === true;
  } catch {
    return false;
  }
}

/* ── Fixture facts ──────────────────────────────────────────────────────────────── */

interface BlendSample {
  readonly x: number;
  readonly y: number;
  readonly channel: Channel;
  readonly source: number;
  readonly unrounded: number;
}

interface FixtureFacts {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly pageBytes: number;
  readonly pageSha256: string;
  readonly strength: number;
  readonly outputWidth: number;
  readonly outputHeight: number;
  readonly samples: readonly BlendSample[];
  /** Effective gate in 8-bit units, derived from the fixture's declared tolerance. */
  readonly tolerance: number;
}

/**
 * Reads the fixture's declared 8-bit blend tolerance (`tolerance.blendValues.atol`).
 *
 * Kept as a function so the probe never carries its own copy of the number: the fixture
 * is the record of what was measured, and a gate that drifts away from it silently stops
 * meaning "parity with the recorded run".
 */
function declaredBlendAtol(): number {
  const declared = parityFixture.tolerance?.blendValues?.atol;
  if (typeof declared !== 'number' || !Number.isFinite(declared) || declared < 0) {
    throw new Error('Full parity fixture has no numeric tolerance.blendValues.atol');
  }
  return declared;
}

/**
 * Reads the fixture defensively: every field this probe gates on is validated here, so
 * a malformed or drifted fixture fails with a named fact instead of `undefined`
 * arithmetic. All expectations remain the fixture's; nothing is recomputed as truth.
 */
function fixtureFacts(): FixtureFacts {
  if (parityFixture.schema !== SCHEMA) {
    throw new Error(`Unexpected Full parity schema: ${String(parityFixture.schema)}`);
  }
  const { page, contract, blend, model } = parityFixture;

  // The fixture must describe the same model the native bridge installs and enhances.
  if (model.bytes !== MANGA_JANAI_FULL_MODEL_BYTES ||
      model.sha256 !== MANGA_JANAI_FULL_SHA256) {
    throw new Error('Full parity fixture model pin disagrees with the core pin');
  }
  // Geometry: one 48 px tile with a 16 px halo on a 48×48 page → one 96×96 core.
  if (page.width !== 48 || page.height !== 48 ||
      page.bytes !== page.width * page.height * 3 ||
      page.output.width !== 96 || page.output.height !== 96 ||
      contract.tile !== 48 || contract.halo !== 16 || contract.side !== 80 ||
      contract.coreSide !== 96 || contract.scale !== 2 ||
      page.grid.columns !== 1 || page.grid.rows !== 1) {
    throw new Error('Full parity fixture geometry no longer matches 48×48 → 96×96');
  }
  if (blend.strength !== 0.6 || !Number.isFinite(page.seed)) {
    throw new Error('Full parity fixture blend strength or seed is invalid');
  }
  // The gate is the fixture's, not a second literal: `blendValues` is the declared
  // 8-bit tolerance and must still be integer-exact (atol 0); comparing against
  // `unrounded` adds exactly one rounding step.
  const tolerance = declaredBlendAtol();
  if (tolerance !== 0) {
    throw new Error(`Full parity fixture blendValues.atol must stay 0, got ${tolerance}`);
  }

  const samples = blend.samples.map((sample, index): BlendSample => {
    const channel = sample.channel;
    if (channel !== 'R' && channel !== 'G' && channel !== 'B') {
      throw new Error(`Full parity sample ${index} has an unknown channel`);
    }
    if (!Number.isSafeInteger(sample.x) || !Number.isSafeInteger(sample.y) ||
        sample.x < 0 || sample.x >= page.output.width ||
        sample.y < 0 || sample.y >= page.output.height ||
        !Number.isInteger(sample.source) || !Number.isFinite(sample.unrounded)) {
      throw new Error(`Full parity sample ${index} is malformed`);
    }
    return {
      x: sample.x, y: sample.y, channel,
      source: sample.source, unrounded: sample.unrounded,
    };
  });
  if (samples.length === 0) throw new Error('Full parity fixture has no blend samples');

  return {
    seed: page.seed,
    width: page.width,
    height: page.height,
    pageBytes: page.bytes,
    pageSha256: page.sha256,
    strength: blend.strength,
    outputWidth: page.output.width,
    outputHeight: page.output.height,
    samples,
    // Effective gate: the fixture's declared 8-bit atol plus the one rounding step that
    // comparing against `unrounded` costs.
    tolerance: declaredBlendAtol() + ROUNDING_STEP,
  };
}

/* ── Deterministic page (fixture `page.generator`) ──────────────────────────────── */

/** splitmix64 high bytes, row-major HWC RGB — the fixture's recorded generator. */
function splitmix64Bytes(seed: number, count: number): Uint8Array {
  let state = BigInt(seed) & MASK64;
  const bytes = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) {
    state = (state + 0x9E3779B97F4A7C15n) & MASK64;
    let z = state;
    z = ((z ^ (z >> 30n)) * 0xBF58476D1CE4E5B9n) & MASK64;
    z = ((z ^ (z >> 27n)) * 0x94D049BB133111EBn) & MASK64;
    z ^= z >> 31n;
    bytes[index] = Number((z >> 56n) & 0xffn);
  }
  return bytes;
}

/** HWC RGB uint8 → `0xAARRGGBB` words with alpha forced opaque (fixture contract). */
function pageArgb(facts: FixtureFacts): { rgb: Uint8Array; argb: Uint32Array } {
  const rgb = splitmix64Bytes(facts.seed, facts.pageBytes);
  const argb = new Uint32Array(facts.width * facts.height);
  for (let index = 0; index < argb.length; index += 1) {
    const at = index * 3;
    argb[index] = (0xff000000 |
      (rgb[at]! << 16) | (rgb[at + 1]! << 8) | rgb[at + 2]!) >>> 0;
  }
  return { rgb, argb };
}

/** Little-endian ARGB bytes; the bridge's byte order is part of the contract. */
function encodePixels(pixels: Uint32Array): Uint8Array {
  const bytes = new Uint8Array(pixels.length * 4);
  for (let index = 0; index < pixels.length; index += 1) {
    const value = pixels[index]! >>> 0;
    const at = index * 4;
    bytes[at] = value & 0xff;
    bytes[at + 1] = (value >>> 8) & 0xff;
    bytes[at + 2] = (value >>> 16) & 0xff;
    bytes[at + 3] = (value >>> 24) & 0xff;
  }
  return bytes;
}

function decodePixels(bytes: Uint8Array): Uint32Array {
  if (bytes.length % 4 !== 0) throw new Error('Full output ARGB byte length is not pixel-aligned');
  const pixels = new Uint32Array(bytes.length / 4);
  for (let index = 0; index < pixels.length; index += 1) {
    const at = index * 4;
    pixels[index] = ((bytes[at]! | (bytes[at + 1]! << 8) |
      (bytes[at + 2]! << 16) | (bytes[at + 3]! << 24)) >>> 0);
  }
  return pixels;
}

function channelByte(pixel: number, channel: Channel): number {
  const shift = channel === 'R' ? 16 : channel === 'G' ? 8 : 0;
  return (pixel >>> shift) & 0xff;
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function fail(detail: string): never {
  throw new Error(detail);
}

/* ── Probe ─────────────────────────────────────────────────────────────────────── */

export interface MangaJaNaiFullProbeOptions {
  /** The resolved bridge; defaults to the real `ReaderMangaModels` plugin. */
  readonly bridge?: ReaderMangaJaNaiFullProbeBridge;
  /**
   * UUID-shaped job directory name. The self-test derives it from its per-run nonce so
   * a leaked directory is traceable; omitted, a fresh v4 UUID is generated.
   */
  readonly jobId?: string;
}

/** Fresh v4 shape when no id was supplied (Capacitor is a secure context). */
function randomUuid(): string {
  const source = globalThis.crypto;
  if (typeof source?.randomUUID === 'function') return source.randomUUID();
  if (typeof source?.getRandomValues !== 'function') {
    throw new Error('Full MangaJaNai probe has no random source for its job id');
  }
  const bytes = new Uint8Array(16);
  source.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

type RemovableDirectoryFs = FileSystemApi & {
  removeDirectory?(path: string): Promise<void>;
};

/**
 * Runs the Full golden check and returns a one-line evidence summary.
 *
 * Throws on every failure (absent/mismatched weights, wrong geometry, malformed
 * fixture, out-of-tolerance samples). Only this probe's two files are written, and
 * they are removed in `finally`.
 */
export async function probeNativeMangaJaNaiFull(
  fs: FileSystemApi,
  options: MangaJaNaiFullProbeOptions = {},
): Promise<string> {
  const facts = fixtureFacts();
  const bridge = options.bridge ?? nativeMangaJaNaiFullProbeBridge();
  const jobId = options.jobId ?? randomUuid();
  if (!UUID_PATTERN.test(jobId)) fail(`Full probe job id is not UUID-shaped: ${jobId}`);
  const directory = `${MANGA_JANAI_JOB_ROOT}/${jobId.toLowerCase()}`;
  const inputPath = `${directory}/${MANGA_JANAI_INPUT_FILE}`;
  const outputPath = `${directory}/${MANGA_JANAI_OUTPUT_FILE}`;

  // Regenerate the page and prove it is the fixture page before touching the disk.
  const { rgb, argb } = pageArgb(facts);
  const pageSha256 = await sha256Hex(rgb);
  if (pageSha256 !== facts.pageSha256) {
    fail(`Regenerated Full fixture page hash ${pageSha256} != ${facts.pageSha256}`);
  }
  // Each expected source byte must belong to the regenerated page at that exact pixel.
  // Blend samples are in *output* (2x) coordinates, so the source pixel is `x >> 1`,
  // `y >> 1` — the same `original` the pinned Kotlin blend reads.
  for (const sample of facts.samples) {
    const pixel = argb[(sample.y >> 1) * facts.width + (sample.x >> 1)]!;
    const source = channelByte(pixel, sample.channel);
    if (source !== sample.source) {
      fail(`Full fixture sample (${sample.x},${sample.y}) ${sample.channel} ` +
        `has source ${sample.source}, regenerated page has ${source}`);
    }
  }
  // Duplicate coordinates would let one pixel satisfy several "samples".
  const keys = new Set(facts.samples.map((sample) =>
    `${sample.x},${sample.y},${sample.channel}`));
  if (keys.size !== facts.samples.length) {
    fail('Full fixture blend samples repeat a coordinate/channel');
  }

  // Status is the native truth about the installed weights; never assume presence.
  let available = false;
  try {
    available = (await bridge.mangaJaNaiFullStatus())?.available === true;
  } catch (error) {
    fail(`Full MangaJaNai status failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!available) {
    fail(`Full MangaJaNai model is not provisioned at ${MANGA_JANAI_FULL_MODEL_PATH}`);
  }

  const started = Date.now();
  try {
    await fs.writeFile(inputPath, encodePixels(argb));
    if (fs.size !== undefined) {
      const written = await fs.size(inputPath);
      if (written !== facts.width * facts.height * 4) {
        fail(`Full probe wrote ${written} input bytes, expected ${facts.width * facts.height * 4}`);
      }
    }
    // Production bridge call: Full tiles 48/16 at the original resolution, 2x core.
    const result = await bridge.enhanceMangaJaNaiFull({
      jobId,
      width: facts.width,
      height: facts.height,
      strength: facts.strength,
    });
    if (result?.width !== facts.outputWidth || result?.height !== facts.outputHeight) {
      fail(`Full bridge returned ${String(result?.width)}×${String(result?.height)}, ` +
        `expected ${facts.outputWidth}×${facts.outputHeight}`);
    }
    const bytes = await fs.readFile(outputPath);
    const expectedBytes = facts.outputWidth * facts.outputHeight * 4;
    if (bytes.length !== expectedBytes) {
      fail(`Full output.argb is ${bytes.length} bytes, expected ${expectedBytes}`);
    }
    const output = decodePixels(bytes);
    // The bridge's ARGB contract forces opaque alpha; a transparent pixel is drift.
    const transparent = output.findIndex((pixel) => (pixel >>> 24) !== 0xff);
    if (transparent >= 0) {
      fail(`Full output pixel ${transparent} is not opaque: 0x${output[transparent]!.toString(16)}`);
    }

    const deviations: string[] = [];
    let worst = 0;
    for (const sample of facts.samples) {
      const actual = channelByte(output[sample.y * facts.outputWidth + sample.x]!, sample.channel);
      const delta = Math.abs(actual - sample.unrounded);
      worst = Math.max(worst, delta);
      if (delta > facts.tolerance) {
        deviations.push(`(${sample.x},${sample.y}) ${sample.channel}: ${actual} vs ` +
          `${sample.unrounded} (Δ${delta.toFixed(3)})`);
      }
    }
    if (deviations.length > 0) {
      fail(`Full blend samples outside ±${facts.tolerance}: ${deviations.join('; ')}`);
    }

    const elapsed = Date.now() - started;
    return `${MANGA_JANAI_FULL_MODEL_PATH} ${MANGA_JANAI_FULL_MODEL_BYTES}B ` +
      `${MANGA_JANAI_FULL_SHA256.slice(0, 12)}… 48×48→${facts.outputWidth}×${facts.outputHeight}, ` +
      `strength ${facts.strength}, ${facts.samples.length} unrounded blend samples ` +
      `within ±${facts.tolerance} (max Δ${worst.toFixed(3)}), ` +
      `job ${jobId.toLowerCase()}, ${elapsed} ms`;
  } finally {
    // Only this job's two files; failure to remove one cannot mask the real error.
    for (const path of [inputPath, outputPath]) {
      try {
        await fs.delete(path);
      } catch {
        /* already gone / read-only: cleanup is best-effort */
      }
    }
    const removeDirectory = (fs as RemovableDirectoryFs).removeDirectory;
    if (typeof removeDirectory === 'function') {
      try {
        await removeDirectory.call(fs, directory);
      } catch {
        /* non-empty (something else wrote there) or unsupported: leave it */
      }
    }
  }
}
