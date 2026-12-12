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
    assert not {"key", "update_url"} & manifest.keys()
    assert manifest["host_permissions"] == ["https://sports.sjtu.edu.cn/*"]
    out = ROOT / "dist" / f"sjtu-sports-{manifest['version']}.zip"
    out.parent.mkdir(exist_ok=True)
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name in FILES:
            file = EXT / name
            if not file.resolve().is_relative_to(EXT.resolve()):
                raise ValueError(name)
            archive.write(file, name)
    with zipfile.ZipFile(out) as archive:
        assert archive.testzip() is None and archive.namelist() == list(FILES)
        assert "tennis.html" not in archive.read("sidepanel.html").decode()
    return out

if __name__ == "__main__":
    print(build())
