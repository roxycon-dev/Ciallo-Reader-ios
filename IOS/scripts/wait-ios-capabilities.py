"""Wait for the native self-test report to finish, then validate every record.

The app rewrites `reader-capabilities.json` after each probe (atomic native write),
so a reader must never treat the first parseable snapshot as final. The report carries
an explicit boolean `complete` which the native serializer only persists once every
planned probe has produced a record (pass or fail).

Exit codes: 0 = complete, every probe passed and every essential name is present;
1 = failed probe, malformed/absent report, wrong/duplicate/missing records, or timeout.
The latest snapshot is always copied to TARGET, including incomplete and malformed
ones, so CI keeps the intermediate diagnostic artifact.
"""
import argparse
import json
import math
import sys
import time
from pathlib import Path
from typing import NoReturn

from ios_launch import launch_identity, mismatch

# Independent list, not the count self-reported by the app. A duplicate, skipped
# operation replaced by a placeholder, or missing source Worker is a failed gate.
# Optional staged models can extend the suite, never stand in for a baseline check.
ESSENTIAL = (
    'Keychain and persisted PIN verification',
    'Binary filesystem append and cleanup',
    'Original Android ONNX models detect and recognize a comic panel, then render translated text',
    'Background URLSession publishes and releases the original binary download',
    'Native HTTP preserves bytes, bounds chunks and cancels real sockets',
    'PDFKit renders actual PDF bytes to a readable JPEG',
    'Native God Moment keeps an editable cover in Documents and SQLite',
    'Native reading decodes privately synthesized audio clips from app-private bytes',
    'Native speech voices, speak, pause, resume and stop settle',
    'Native storage and screen-awake bridge',
    'Native reader imports TXT and reopens its chapter and reading position',
    'Native 3D shelf cover snapshot survives the private blob being revoked',
    'Native comic source persists, reloads, and runs in the restricted worker',
    'Native mutual TLS device-transfer identities and streamed loopback',
    'Native file-provider archive copy is bounded, cancellable and isolated',
    'Native streamed ZIP imports Android and preserves archive bytes',
    'Native import journal snapshots and isolated SQLite rollback',
    'Native keyword dictionary loads bundled aliases independently of the bookshelf',
    'Native custom poster and wallpaper persist as private files and settings',
    'Native whole archive import remaps ids and rolls back SQLite and reader preferences',
    'Native Worker original source: bilimanga',
    'Native Worker original source: vomic',
    'Native Worker original source: pufei',
    'Native Worker original source: aimanhua',
    'Native Worker original source: nineteen',
    'Native Worker original source: xipi',
)


def error(message: str, code: int = 1) -> NoReturn:
    print(f'native capabilities: {message}', file=sys.stderr)
    raise SystemExit(code)


def snapshot(target: Path, raw: bytes) -> None:
    """Preserve whatever was observed, without failing the wait itself."""
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(raw)
    except OSError as failure:
        print(f'native capabilities: could not preserve {target}: {failure}', file=sys.stderr)


def inspect(state: object) -> tuple[list[dict], list[str], bool]:
    """Structural validation shared by incomplete and complete reports."""
    if not isinstance(state, dict):
        raise ValueError('report is not a JSON object')
    checks = state.get('checks')
    if not isinstance(checks, list):
        raise ValueError('report has no checks array')
    records: list[dict] = []
    for index, check in enumerate(checks):
        if not isinstance(check, dict):
            raise ValueError(f'checks[{index}] is not an object')
        name = check.get('name')
        if not isinstance(name, str) or not name.strip():
            raise ValueError(f'checks[{index}] has no name')
        if not isinstance(check.get('passed'), bool):
            raise ValueError(f'checks[{index}] ({name}) has no boolean passed')
        detail = check.get('detail', '')
        if not isinstance(detail, str):
            raise ValueError(f'checks[{index}] ({name}) has a non-string detail')
        records.append(check)
    failures = [f'{record["name"]}: {record.get("detail", "")}' for record in records if record['passed'] is False]
    complete = state.get('complete')
    if not isinstance(complete, bool):
        # Native writes are atomic, so a parseable report always carries the flag:
        # its absence means the app build and this waiter disagree on the protocol.
        raise ValueError('report has no boolean complete flag')
    return records, failures, complete


def verify_complete(records: list[dict], declared: object) -> None:
    names = [record['name'] for record in records]
    if not isinstance(declared, int) or isinstance(declared, bool) or declared <= 0:
        raise ValueError('complete report has no positive integer expected count')
    if len(names) != declared:
        raise ValueError(f'report declares {declared} checks but contains {len(names)}')
    duplicates = sorted({name for name in names if names.count(name) > 1})
    if duplicates:
        raise ValueError('duplicate check names: ' + ', '.join(duplicates))
    missing = [name for name in ESSENTIAL if name not in names]
    if missing:
        raise ValueError('missing essential checks: ' + '; '.join(missing))


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path, help='native reader-capabilities.json')
    parser.add_argument('target', type=Path, help='diagnostic copy to upload')
    parser.add_argument('--timeout', type=float, default=280.0, help='wall-clock bound in seconds')
    parser.add_argument('--poll', type=float, default=2.0, help='poll interval in seconds')
    parser.add_argument('--not-before', type=float, default=None,
                        help='ignore reports older than this epoch (default: accept the first report)')
    options, expected = launch_identity(parser)
    if not all(math.isfinite(v) and v > 0 for v in (options.timeout, options.poll)):
        error('timeout and poll must be positive and finite')
    if options.not_before is not None and not math.isfinite(options.not_before):
        error('not-before must be finite')

    deadline = time.monotonic() + options.timeout
    malformed = 'report has not appeared yet'
    pending = 'no complete report observed'
    observed: list[str] = []
    while time.monotonic() < deadline:
        try:
            raw = options.source.read_bytes()
        except FileNotFoundError:
            malformed = f'{options.source} does not exist'
            time.sleep(options.poll)
            continue
        try:
            state = json.loads(raw)
            records, failures, complete = inspect(state)
        except (ValueError, UnicodeDecodeError) as failure:
            snapshot(options.target, raw)
            malformed = f'malformed report: {failure}'
            time.sleep(options.poll)
            continue
        malformed = ''
        observed = [record['name'] for record in records]
        snapshot(options.target, raw)
        pending = mismatch(state, expected)
        if pending:
            time.sleep(options.poll)
            continue
        timestamp = state.get('timestamp')
        if options.not_before is not None:
            # Fail closed: a report whose timestamp cannot be read cannot be proven to
            # come from *this* launch, so a leftover `complete: true` from a previous
            # run must never satisfy the wait. Silently accepting it would turn the
            # terminal condition into "some report exists".
            numeric = isinstance(timestamp, (int, float)) and not isinstance(timestamp, bool)
            numeric = numeric and (isinstance(timestamp, int) or math.isfinite(timestamp))
            if not numeric:
                pending = 'ignoring report with no numeric timestamp (cannot prove it is from this launch)'
                time.sleep(options.poll)
                continue
            if timestamp < options.not_before:
                pending = f'ignoring report from before this launch ({timestamp} < {options.not_before})'
                time.sleep(options.poll)
                continue
        if failures:
            error('failed checks: ' + ' / '.join(failures))
        if complete:
            try:
                verify_complete(records, state.get('expected'))
            except ValueError as failure:
                error(f'invalid complete report: {failure}')
            pending = f'complete with {len(records)} checks'
            print(f'native capabilities: complete, {len(records)}/{state["expected"]} checks passed, '
                  f'essential names present')
            return 0
        pending = f'incomplete report with {len(records)} record(s), waiting for the final write'
        time.sleep(options.poll)
    if malformed:
        error(f'{malformed} within {options.timeout:g} seconds')
    error(f'timed out after {options.timeout:g} seconds: {pending}; observed {len(observed)} record(s)'
          + (f': {", ".join(observed)}' if observed else ''))


if __name__ == '__main__':
    sys.exit(main())
