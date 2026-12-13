"""Wait for this app launch to hydrate persistent data and register services."""
import argparse
import json
import math
from pathlib import Path
import time

from ios_launch import launch_identity, mismatch


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('target', type=Path)
    parser.add_argument('--timeout', type=float, default=240)
    parser.add_argument('--poll', type=float, default=2)
    parser.add_argument('--not-before', type=float)
    options, expected = launch_identity(parser)
    if not all(math.isfinite(v) and v > 0 for v in (options.timeout, options.poll)):
        parser.error('timeout and poll must be positive and finite')
    if options.not_before is not None and not math.isfinite(options.not_before):
        parser.error('not-before must be finite')
    deadline = time.monotonic() + options.timeout
    pending = 'no report yet'
    while time.monotonic() < deadline:
        try:
            snapshot = options.source.read_bytes()
        except FileNotFoundError:
            pending = 'no report yet'
        else:
            options.target.write_bytes(snapshot)
            try:
                state = json.loads(snapshot)
                if not isinstance(state, dict):
                    raise ValueError('expected a JSON object')
                pending = mismatch(state, expected)
                timestamp = state.get('timestamp')
                if options.not_before is not None and (
                    type(timestamp) not in (int, float) or not math.isfinite(timestamp)
                    or timestamp < options.not_before
                ):
                    pending = 'stale or missing timestamp'
                if not pending:
                    if state.get('phase') == 'ready':
                        if expected and state.get('screen') not in ('onboarding', 'bookshelf'):
                            raise SystemExit('native startup lacks a visible entry screen')
                        if expected.get('launchID', '').endswith('-smoke'):
                            reason = mismatch(state, dict(localWebView=True, nativeTestsEnabled=False,
                                                          modelsAbsentAtLaunch=True, modelsAbsentAtReady=True))
                            if reason:
                                raise SystemExit(f'ordinary no-model startup not verified: {reason}')
                        print(f'native startup ready: {options.target}')
                        return
                    if state.get('phase') == 'error':
                        raise SystemExit(f'native startup failed: {state.get("detail", "")}')
                    pending = f'{state.get("phase")}: {state.get("detail", "")}'
            except (ValueError, OverflowError) as error:
                pending = f'malformed report: {error}'
        time.sleep(min(options.poll, max(0, deadline - time.monotonic())))
    raise SystemExit(f'native startup timed out after {options.timeout:g} seconds: {pending}')


if __name__ == '__main__':
    main()
