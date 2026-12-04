#!/usr/bin/env python3
"""Verify Mach-O binaries inside an IPA using only the standard library."""

import argparse
import plistlib
import struct
import sys
import zipfile

ARM64, SEG, DYLIB, SIG, BUILD, IOS = 0x0100000C, 0x19, 0x0D, 0x1D, 0x32, 2
THIN = {b"\xcf\xfa\xed\xfe": "<", b"\xfe\xed\xfa\xcf": ">"}
FAT = {b"\xca\xfe\xba\xbe": (">", 20), b"\xbe\xba\xfe\xca": ("<", 20),
       b"\xca\xfe\xba\xbf": (">", 32), b"\xbf\xba\xfe\xca": ("<", 32)}
def check_thin(data, path):
    if len(data) < 32:
        raise ValueError(f"{path}: truncated mach_header_64")
    endian = THIN.get(data[:4])
    if endian is None:
        raise ValueError(f"{path}: missing mach_header_64 magic")
    cpu, _, _, ncmds, sizeofcmds = struct.unpack_from(endian + "IiiII", data, 4)
    if cpu != ARM64:
        raise ValueError(f"{path}: cputype 0x{cpu & 0xffffffff:08x} is not arm64")
    end = 32 + sizeofcmds
    if end > len(data):
        raise ValueError(f"{path}: sizeofcmds={sizeofcmds} exceeds file size")
    pos = 32
    for i in range(ncmds):
        if pos + 8 > end:
            raise ValueError(f"{path}: command {i} header exceeds sizeofcmds")
        cmd, size = struct.unpack_from(endian + "II", data, pos)
        if size < 8 or size % 8:
            raise ValueError(f"{path}: command {i} cmdsize={size} is not 8-aligned")
        if pos + size > end:
            raise ValueError(f"{path}: command {i} cmdsize={size} exceeds sizeofcmds")
        if cmd == SEG:
            if size < 72:
                raise ValueError(f"{path}: command {i} LC_SEGMENT_64 is truncated")
            off, length = struct.unpack_from(endian + "QQ", data, pos + 40)
            if off > len(data) or length > len(data) - off:
                raise ValueError(f"{path}: command {i} segment range is out of bounds")
        elif cmd == DYLIB:
            if size < 24:
                raise ValueError(f"{path}: command {i} LC_ID_DYLIB is truncated")
            nameoff = struct.unpack_from(endian + "I", data, pos + 8)[0]
            if not 24 <= nameoff < size:
                raise ValueError(f"{path}: command {i} install name offset is out of bounds")
            name = data[pos + nameoff:pos + size].split(b"\0", 1)[0].decode("utf-8", "replace")
            if not name or name.startswith(("/private/var/", "/var/folders/")) or "swbuild.tmp" in name:
                raise ValueError(f"{path}: command {i} bad install name: {name!r}")
        elif cmd == SIG:
            if size < 16:
                raise ValueError(f"{path}: command {i} LC_CODE_SIGNATURE is truncated")
            off, length = struct.unpack_from(endian + "II", data, pos + 8)
            if off > len(data) or length > len(data) - off:
                raise ValueError(f"{path}: command {i} signature range is out of bounds")
        elif cmd == BUILD:
            if size < 24:
                raise ValueError(f"{path}: command {i} LC_BUILD_VERSION is truncated")
            if struct.unpack_from(endian + "I", data, pos + 8)[0] != IOS:
                raise ValueError(f"{path}: command {i} platform is not iPhoneOS")
        pos += size
    if pos != end:
        raise ValueError(f"{path}: load commands end at {pos}, expected {end}")
def check_fat(data, path, endian, width):
    if len(data) < 8:
        raise ValueError(f"{path}: truncated fat header")
    count = struct.unpack_from(endian + "I", data, 4)[0]
    if count == 0:
        raise ValueError(f"{path}: fat header has no architectures")
    table = 8 + count * width
    if table > len(data):
        raise ValueError(f"{path}: truncated fat arch table")
    spans = []
    for i in range(count):
        pos = 8 + i * width
        if width == 32:
            cpu, _, off, size, _, _ = struct.unpack_from(endian + "IIQQII", data, pos)
        else:
            cpu, _, off, size, _ = struct.unpack_from(endian + "IIIII", data, pos)
        if cpu != ARM64 or size == 0 or off < table or off > len(data) or size > len(data) - off:
            raise ValueError(f"{path}: fat slice {i} has wrong cputype, is empty, or is out of bounds")
        spans.append((off, off + size, i))
    spans.sort()
    for previous, current in zip(spans, spans[1:]):
        if current[0] < previous[1]:
            raise ValueError(f"{path}: fat slices {previous[2]} and {current[2]} overlap")
    for off, limit, i in spans:
        check_thin(data[off:limit], f"{path} [fat slice {i}]")
def check_macho(data, path):
    if data[:4] in THIN:
        check_thin(data, path)
    elif data[:4] in FAT:
        check_fat(data, path, *FAT[data[:4]])
    else:
        raise ValueError(f"{path}: unrecognized Mach-O magic")
def verify(ipa):
    try:
        archive = zipfile.ZipFile(ipa)
    except (OSError, zipfile.BadZipFile) as exc:
        raise ValueError(f"{ipa}: cannot open IPA zip: {exc}") from exc
    with archive:
        files = {}
        for info in archive.infolist():
            if info.filename.endswith("/"):
                continue
            try:
                files[info.filename] = archive.read(info)
            except Exception as exc:
                raise ValueError(f"{info.filename}: cannot read zip entry: {exc}") from exc
    apps = [name[:-11] for name in files if name.startswith("Payload/")
            and name.count("/") == 2 and name.endswith(".app/Info.plist")]
    if len(apps) != 1:
        raise ValueError(f"{ipa}: expected one Payload/*.app/Info.plist, found {len(apps)}")
    root = apps[0]
    bundles = [name for name in files if name.startswith(root + "/")
               and name.endswith("/Info.plist")
               and name[:-11].endswith((".framework", ".appex", ".app", ".xpc"))]
    checked = set()
    for plist_name in bundles:
        try:
            plist = plistlib.loads(files[plist_name])
        except Exception as exc:
            raise ValueError(f"{plist_name}: invalid Info.plist: {exc}") from exc
        if not isinstance(plist, dict):
            raise ValueError(f"{plist_name}: Info.plist is not a dictionary")
        executable = plist.get("CFBundleExecutable")
        if (not isinstance(executable, str) or not executable.strip()
                or "/" in executable or "\\" in executable or executable in (".", "..")):
            raise ValueError(f"{plist_name}: missing or invalid CFBundleExecutable")
        path = plist_name[:-11] + "/" + executable
        if path not in files:
            raise ValueError(f"{plist_name}: declared executable is missing: {path}")
        check_macho(files[path], path)
        checked.add(path)
    for name, data in files.items():
        if not name.startswith(root + "/") or name in checked:
            continue
        if data[:4] in THIN or data[:4] in FAT:
            check_macho(data, name)
            checked.add(name)
        elif name.lower().endswith(".dylib"):
            raise ValueError(f"{name}: .dylib has no Mach-O magic")
def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ipa", help="path to the .ipa to verify")
    args = parser.parse_args(argv)
    try:
        verify(args.ipa)
    except ValueError as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        return 1
    print(f"OK: {args.ipa}")
    return 0
if __name__ == "__main__":
    sys.exit(main())
