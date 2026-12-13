"""Shared simulator report identity checks. Only simctl supplies the launch ID."""
import json
from pathlib import Path
import plistlib


def launch_identity(parser):
    parser.add_argument('--launch-id', help='SIMCTL_CHILD_CIALLO_LAUNCH_ID used to start the app')
    parser.add_argument('--pid', type=int, help='process ID reported by simctl launch')
    parser.add_argument('--app-info', type=Path, help='Info.plist of the app built for this run')
    options = parser.parse_args()
    if options.launch_id is None and options.pid is None:
        return options, {}
    if not options.launch_id or not options.pid or options.pid < 1:
        parser.error('--launch-id and a positive --pid must be supplied together')
    bundle_id = 'com.aistudio.ciallo.reader'
    if options.app_info is not None:
        try:
            with options.app_info.open('rb') as file:
                built = plistlib.load(file)
        except (OSError, ValueError, plistlib.InvalidFileException) as error:
            parser.error(f'cannot read built app Info.plist: {error}')
        if not isinstance(built, dict) or built.get('CFBundleIdentifier') != bundle_id:
            parser.error('built app Info.plist has the wrong bundle identifier')
        version = built.get('CFBundleShortVersionString')
        build = built.get('CFBundleVersion')
        if not all(isinstance(v, str) and v.strip() for v in (version, build)):
            parser.error('built app Info.plist lacks the version or build')
    else:
        # Keep the standalone fixture CLI usable; CI always passes the built plist.
        pin = Path(__file__).resolve().parents[1] / 'tests/reference/android/manifest.json'
        manifest = json.loads(pin.read_text(encoding='utf-8'))
        version, build = manifest['androidVersion'], str(manifest['androidVersionCode'])
    return options, {
        'launchID': options.launch_id,
        'pid': options.pid,
        'bundleID': bundle_id,
        'version': version,
        'build': build,
    }


def mismatch(state, expected):
    for key, value in expected.items():
        actual = state.get(key)
        if type(actual) is not type(value) or actual != value:
            return f'wrong {key}: expected {value!r}, observed {actual!r}'
    return ''
