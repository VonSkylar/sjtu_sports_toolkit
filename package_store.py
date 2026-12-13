"""Build a Chrome Web Store ZIP with only runtime files, no test fixtures or user data."""
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
EXT = ROOT / "extension"
FILES = (
    "manifest.json", "api.js", "background.js", "booking-rules.js", "catalog.json",
    "content.js", "controller.js", "offscreen.html", "offscreen.js", "probes.js",
    "route.js", "rules.js", "sidepanel.css", "sidepanel.html", "sidepanel.js",
    "sports.js", "icons/icon16.png", "icons/icon48.png", "icons/icon128.png",
    "sounds/alert.wav",
)

def build():
    manifest = json.loads((EXT / "manifest.json").read_text(encoding="utf-8"))
    if {"key", "update_url"} & manifest.keys() or manifest.get("host_permissions") != ["https://sports.sjtu.edu.cn/*"]:
        raise ValueError("Unexpected extension update configuration or host permissions")
    out = ROOT / "dist" / f"sjtu-sports-{manifest['version']}.zip"
    out.parent.mkdir(exist_ok=True)
    # Normalize text and ZIP metadata so Windows and Actions produce the same archive.
    with zipfile.ZipFile(out, "w") as archive:
        for name in FILES:
            file = EXT / name
            if not file.resolve().is_relative_to(EXT.resolve()):
                raise ValueError(name)
            data = file.read_bytes()
            if file.suffix in {".js", ".css", ".html", ".json"}:
                data = data.replace(b"\r\n", b"\n")
            entry = zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data)
    with zipfile.ZipFile(out) as archive:
        if archive.testzip() or archive.namelist() != list(FILES):
            raise ValueError("Invalid Chrome Web Store ZIP")
    return out

if __name__ == "__main__":
    print(build())
