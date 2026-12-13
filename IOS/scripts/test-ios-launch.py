"""Exercise the actual simulator selection and waiter CLIs without Xcode."""
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parent
PIN = json.loads((SCRIPTS.parent / 'tests/reference/android/manifest.json').read_text(encoding='utf-8'))
IDENTITY = dict(launchID='run-2', pid=1042, bundleID='com.aistudio.ciallo.reader',
                timestamp=100, version=PIN['androidVersion'], build=str(PIN['androidVersionCode']))
# Generate the fixture from the producer, independently of the waiter's allowlist.
PRODUCER = (SCRIPTS.parent / 'src/platform/ios-native/nativeSelfTest.ts').read_text(encoding='utf-8')
LITERAL_NAMES = re.findall(r"await check\('([^']+)'", PRODUCER)
WORKERS = re.search(r"const keys = \[([^\]]+)\];", PRODUCER)
BASE_NAMES = [name for name in LITERAL_NAMES if not name.startswith('MangaJaNai ')]
BASE_NAMES += ['Native Worker original source: ' + key for key in re.findall("'([^']+)'", WORKERS[1])]


class LaunchTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.source = Path(folder.name) / 'report.json'
        self.target = Path(folder.name) / 'copy.json'

    def check_report(self, kind, state, failure=None, launch_id='run-2'):
        self.source.write_text(json.dumps(state), encoding='utf-8')
        result = subprocess.run(
            [sys.executable, str(SCRIPTS / f'wait-ios-{kind}.py'), self.source, self.target,
             '--timeout', '0.05', '--poll', '0.005', '--launch-id', launch_id, '--pid', '1042',
             '--not-before', '99'], capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 1 if failure else 0, result.stderr)
        if failure:
            self.assertIn(failure, result.stderr)
        self.assertEqual(self.source.read_bytes(), self.target.read_bytes())

    def test_both_reports_must_match_real_launch(self):
        checks = [dict(name=name, passed=True) for name in BASE_NAMES]
        for kind, state in [('startup', dict(IDENTITY, phase='ready', screen='onboarding')),
                            ('capabilities', dict(IDENTITY, checks=checks, expected=26, complete=True))]:
            self.check_report(kind, state)
            for key, value in dict(launchID='run-1', pid=1041, bundleID='wrong',
                                   version='0.0.0', build='0').items():
                with self.subTest(kind=kind, key=key):
                    self.check_report(kind, {**state, key: value}, f'wrong {key}')
            for timestamp in [98, None, float('nan')]:
                with self.subTest(kind=kind, timestamp=timestamp):
                    self.check_report(kind, dict(state, timestamp=timestamp), 'timed out')

    def test_smoke_requires_local_webview_and_no_models_before_or_after(self):
        launch_id = 'run-2-smoke'
        observations = dict(localWebView=True, nativeTestsEnabled=False,
                            modelsAbsentAtLaunch=True, modelsAbsentAtReady=True)
        ready = dict(IDENTITY, phase='ready', screen='onboarding', **observations)
        ready['launchID'] = launch_id
        self.check_report('startup', ready, launch_id=launch_id)
        for key, value in observations.items():
            for replacement in (not value, int(value), None):
                with self.subTest(field=key, replacement=replacement):
                    invalid = ready.copy()
                    if replacement is None:
                        del invalid[key]
                    else:
                        invalid[key] = replacement
                    self.check_report('startup', invalid, f'wrong {key}', launch_id=launch_id)

    def test_startup_error_and_nonterminal_states(self):
        self.check_report('startup', dict(IDENTITY, phase='ready'), 'lacks a visible entry screen')
        self.check_report('startup', dict(IDENTITY, phase='ready', screen='bookshelf'))
        self.check_report('startup', dict(IDENTITY, phase='rendering'), 'timed out')
        self.check_report('startup', dict(IDENTITY, phase='error', detail='sqlite'), 'failed: sqlite')
        self.check_report('startup', dict(IDENTITY, phase='starting'), 'timed out')
        self.check_report('startup', [], 'malformed report')

    def test_short_or_failed_capability_report(self):
        checks = [dict(name=name, passed=True) for name in BASE_NAMES[:4]]
        report = dict(IDENTITY, checks=checks, complete=True, expected=4)
        self.check_report('capabilities', report, 'missing essential checks')
        self.check_report('capabilities', dict(report, complete=False), 'incomplete report')
        checks[-1]['passed'] = False
        self.check_report('capabilities', report, 'failed checks')

    def test_baseline_cannot_be_replaced_by_placeholders_or_optional_probes(self):
        self.assertEqual(len(BASE_NAMES), 26)
        checks = [dict(name=name, passed=True) for name in BASE_NAMES]
        replacement = next(name for name in LITERAL_NAMES if name.startswith('MangaJaNai '))
        report = dict(IDENTITY, checks=checks, complete=True, expected=26)
        for index, name in [(0, 'placeholder'), (-1, replacement)]:
            original = checks[index]['name']
            checks[index]['name'] = name
            self.check_report('capabilities', report, 'missing essential checks: ' + original)
            checks[index]['name'] = original
        checks.append(dict(name=replacement, passed=True))
        self.check_report('capabilities', dict(report, expected=27))

    def test_latest_supported_available_iphone(self):
        devices = {'com.apple.CoreSimulator.SimRuntime.iOS-15-5': [dict(name='iPhone 16e', udid='old')]}
        args = [sys.executable, str(SCRIPTS / 'select-ios-simulator.py'), '--metadata', self.target]
        def select():
            return subprocess.run(args, input=json.dumps(dict(devices=devices)),
                                  capture_output=True, text=True, timeout=10)
        self.assertNotEqual(select().returncode, 0)
        devices['com.apple.CoreSimulator.SimRuntime.iOS-18-3'] = [dict(name='iPhone 16e', udid='older')]
        runtime = 'com.apple.CoreSimulator.SimRuntime.iOS-26-1'
        devices[runtime] = [dict(name='iPhone 16e', udid='broken', isAvailable=False),
                            dict(name='iPhone 17', udid='selected'), dict(name='iPad', udid='skip')]
        self.assertEqual(select().stdout.strip(), 'selected')
        self.assertEqual(json.loads(self.target.read_text()),
                         dict(name='iPhone 17', udid='selected', runtime=runtime))


if __name__ == '__main__':
    unittest.main()
