"""Verify the electron-builder manifest and Windows downloads before signing off a release."""
import argparse
import base64
import hashlib
import pathlib

import yaml


def check_release(directory: pathlib.Path, version: str) -> None:
    installer = directory / f"OpenDeskmate-{version}-win-x64-installer.exe"
    portable = directory / f"OpenDeskmate-{version}-win-x64-portable.exe"
    with (directory / "latest.yml").open(encoding="utf-8") as source:
        manifest = yaml.safe_load(source)
    with (directory / "win-unpacked/resources/app-update.yml").open(encoding="utf-8") as source:
        feed = yaml.safe_load(source)
    if (feed.get("provider"), feed.get("owner"), feed.get("repo")) != ("github", "CarlHakim", "open-deskmate"):
        raise ValueError("The packaged feed must point to the OpenDeskmate GitHub repository")
    if manifest["version"] != version or manifest["path"] != installer.name:
        raise ValueError("The update manifest must point to the installer for the requested version")
    with installer.open("rb") as source:
        digest = base64.b64encode(hashlib.file_digest(source, "sha512").digest()).decode()
    files = manifest["files"]
    if len(files) != 1 or files[0]["url"] != installer.name:
        raise ValueError("Only the NSIS installer belongs in the Windows update feed")
    if manifest["sha512"] != digest or files[0]["sha512"] != digest or files[0]["size"] != installer.stat().st_size:
        raise ValueError("The installer size or SHA-512 does not match the update manifest")
    if (directory / (installer.name + ".blockmap")).stat().st_size == 0:
        raise ValueError("The installer blockmap is empty")
    with portable.open("rb") as source:
        if source.read(2) != b"MZ":
            raise ValueError("The separate portable download is not a Windows executable")
        source.seek(0)
        if base64.b64encode(hashlib.file_digest(source, "sha512").digest()).decode() == digest:
            raise ValueError("The installer and portable download must be separate builds")
    print(f"Verified the GitHub feed, installer manifest and separate portable download for v{version}.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("directory", type=pathlib.Path)
    parser.add_argument("version")
    args = parser.parse_args()
    check_release(args.directory, args.version)
