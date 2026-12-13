"""Choose an available iPhone, preferring a modest display for cold CI hosts."""
import argparse
import json
from pathlib import Path
import re
import sys

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--metadata', type=Path, help='save the actual runtime, model and device ID')
options = parser.parse_args()
devices = json.load(sys.stdin)["devices"]
preferred = ["iPhone 16e", "iPhone SE (3rd generation)", "iPhone 17", "iPhone 16"]
candidates = []
for runtime, group in devices.items():
    match = re.search(r'(?:^|\.)iOS-(\d+(?:-\d+)*)$', runtime)
    if not match:
        continue
    version = tuple(int(number) for number in match[1].split('-'))
    if version[0] < 16:
        continue
    for device in group:
        name = device['name']
        if 'iPhone' not in name or not device.get('isAvailable', True):
            continue
        rank = preferred.index(name) if name in preferred else len(preferred)
        candidates.append((version, -rank, name, device['udid'], runtime))
if not candidates:
    raise SystemExit("No available iPhone simulator with iOS 16+")
_, _, name, udid, runtime = max(candidates)
if options.metadata:
    options.metadata.write_text(json.dumps({'name': name, 'udid': udid, 'runtime': runtime}) + '\n')
print(udid)
