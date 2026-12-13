"""Stage pinned Microsoft iOS XCFrameworks for SwiftPM on CI.

Both exact-version NuGet packages were verified with dotnet nuget verify --all
(Microsoft author and NuGet.org repository signatures). Pin both the signed
package and the nested archive; the distribution ZIP is not the CocoaPods ZIP.
"""
import argparse
import hashlib
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
from zipfile import ZipFile

FEED = "https://api.nuget.org/v3-flatcontainer"
PACKAGES = (
    ("microsoft.ml.onnxruntime", "1.24.2", "onnxruntime",
     "782564d3d68e87269ea1812cc94710ad06fe014faf093f01a6f89d0bd58719d3",
     "a161fe8628ed3bf8d97915bd34063fe115f58a1b9b0f4f0baec78c62487ac3ee"),
    ("microsoft.ml.onnxruntime.extensions", "0.13.0", "onnxruntime_extensions",
     "6ea4dfbd079aeb00e36f9628a1cb6cf51302d94253330320a07aff63b34c3c1f",
     "aaeac57ee5df8a945fdb2522640acc9e1e7fd89907d45094e9371a0e70c5ea42"),
)


def require_hash(path, expected):
    with path.open("rb") as file:
        digest = hashlib.file_digest(file, "sha256").hexdigest()
    if digest != expected:
        raise SystemExit(f"SHA-256 mismatch for {path.name}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_dir", type=Path)
    parser.add_argument("--package-dir", type=Path, help="use the same pinned packages from a local cache")
    options = parser.parse_args()
    package_swift = Path(__file__).resolve().parent.parent / "ios/App/onnxruntime-swift-package-manager/Package.swift"
    manifest = package_swift.read_text(encoding="utf-8")
    options.output_dir.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as temp:
        staging = Path(temp)
        for package, version, target, package_hash, inner_hash in PACKAGES:
            pod_target = target.replace("_", "-")
            if f"/pod-archive-{pod_target}-c-{version}.zip" not in manifest:
                raise SystemExit(f"{target} version differs from the vendored Swift package")
            package_name = f"{package}.{version}.nupkg"
            if options.package_dir:
                archive = options.package_dir / package_name
            else:
                archive = staging / package_name
                url = f"{FEED}/{package}/{version}/{package_name}"
                subprocess.run(
                    ["curl", "--fail", "--silent", "--show-error", "--location",
                     "--proto", "=https", "--proto-redir", "=https",
                     "--connect-timeout", "15", "--max-time", "180", "--retry", "2",
                     "--retry-max-time", "240", "--output", str(archive), url],
                    check=True, timeout=260,
                )
            require_hash(archive, package_hash)
            filename = f"{target}.xcframework.zip"
            binary = staging / filename
            with ZipFile(archive) as z, z.open(f"runtimes/ios/native/{filename}") as packed:
                with binary.open("wb") as out:
                    shutil.copyfileobj(packed, out)
            require_hash(binary, inner_hash)
            shutil.copyfile(binary, options.output_dir / filename)
            print(f"Verified {target} {version} iOS XCFramework")


if __name__ == "__main__":
    main()
