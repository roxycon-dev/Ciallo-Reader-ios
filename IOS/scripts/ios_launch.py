"""Shared simulator report identity checks. Only simctl supplies the launch ID."""
import json
from pathlib import Path


def launch_identity(parser):
    parser.add_argument('--launch-id', help='SIMCTL_CHILD_CIALLO_LAUNCH_ID used to start the app')
    parser.add_argument('--pid', type=int, help='process ID reported by simctl launch')
    options = parser.parse_args()
    if options.launch_id is None and options.pid is None:
        return options, {}
    if not options.launch_id or not options.pid or options.pid < 1:
        parser.error('--launch-id and a positive --pid must be supplied together')
    pin = Path(__file__).resolve().parents[1] / 'tests/reference/android/manifest.json'
    manifest = json.loads(pin.read_text(encoding='utf-8'))
    return options, {
        'launchID': options.launch_id,
        'pid': options.pid,
        'bundleID': 'com.aistudio.ciallo.reader',
        'version': manifest['androidVersion'],
        'build': str(manifest['androidVersionCode']),
    }


def mismatch(state, expected):
    for key, value in expected.items():
        actual = state.get(key)
        if type(actual) is not type(value) or actual != value:
            return f'wrong {key}: expected {value!r}, observed {actual!r}'
    return ''
