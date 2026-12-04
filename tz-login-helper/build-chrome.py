"""Build the unpackable Chrome test helper without including tests or secrets."""
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent
FILES = (
    "README.md", "background.js", "config.js", "manifest.json", "monitor.html",
    "monitor.js", "observer.js", "popup.html", "popup.js", "style.css", "submit.js",
)
TARGET = ROOT.parent / "public" / "tz-login-helper.zip"
TARGET.parent.mkdir(parents=True, exist_ok=True)
with ZipFile(TARGET, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
    for name in FILES:
        entry = ZipInfo("tz-login-helper/" + name, date_time=(2026, 1, 1, 0, 0, 0))
        entry.compress_type = ZIP_DEFLATED
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry, (ROOT / name).read_bytes(), compresslevel=9)
print("Built public/tz-login-helper.zip")
