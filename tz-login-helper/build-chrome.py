"""Build a fixed-origin Chrome helper; --test targets only the isolated test site."""
import argparse
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent
PRODUCTION_ORIGIN = "https://arena-sports-board.onrender.com"
TEST_ORIGIN = "https://xingzhun-tz-handoff-test.onrender.com"
OFFICIAL_ORIGIN = "https://www.tz6868.com"
FILES = (
    "README.md", "background.js", "config.js", "manifest.json", "monitor.html",
    "monitor.js", "observer.js", "popup.html", "popup.js", "style.css", "submit.js",
)


def replace_once(source, before, after, name):
    if source.count(before) != 1:
        raise ValueError(f"Unexpected {name} source; refusing to change target")
    return source.replace(before, after, 1)


def package_files(test_mode=False):
    files = {name: (ROOT / name).read_bytes() for name in FILES}
    if not test_mode:
        return files

    replacements = {
        "config.js": (f"Object.freeze(['{PRODUCTION_ORIGIN}'])", f"Object.freeze(['{TEST_ORIGIN}'])"),
        "submit.js": (f"const allowedOrigin = '{PRODUCTION_ORIGIN}';", f"const allowedOrigin = '{TEST_ORIGIN}';"),
        "monitor.html": (f'href="{PRODUCTION_ORIGIN}/login"', f'href="{TEST_ORIGIN}/login"'),
        "popup.html": ('<p class="note">電腦測試版，完整登入尚未驗收。</p>', '<p class="note">獨立測試站專用，完整登入尚未驗收。</p>'),
    }
    for name, (before, after) in replacements.items():
        files[name] = replace_once(files[name].decode(), before, after, name).encode()

    manifest = json.loads(files["manifest.json"])
    if manifest.get("host_permissions") != [OFFICIAL_ORIGIN + "/*", PRODUCTION_ORIGIN + "/*"]:
        raise ValueError("Unexpected manifest hosts; refusing to broaden permissions")
    manifest["host_permissions"] = [OFFICIAL_ORIGIN + "/*", TEST_ORIGIN + "/*"]
    manifest["name"] = "星準 TZ 登入助手（獨立測試站）"
    manifest["description"] = "僅連接星準獨立測試站；由本人完成 TZ 正常登入後交接。尚未完成真實登入驗收。"
    manifest["action"]["default_title"] = "星準 TZ 登入助手（獨立測試站）"
    files["manifest.json"] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
    files["README.md"] = f"""# 星準 TZ 登入助手（獨立測試站專用）

這是 Chrome 電腦試用包，只接受 `{TEST_ORIGIN}` 核發的短效配對。不能接收正式站配對，也不會把登入結果送往正式站。仍須真實瀏覽器驗收，不能將安裝完成視為登入成功。

1. 解壓縮本 ZIP，在 Chrome 開啟 `chrome://extensions`。
2. 開啟「開發人員模式」，按「載入未封裝項目」，選 `tz-login-helper-test` 資料夾。
3. 在測試站 `{TEST_ORIGIN}/login` 建立配對，保留原分頁。
4. 開啟 TZ 官方 `{OFFICIAL_ORIGIN}`，按本助手並貼上配對 JSON；不要貼密碼、登入 token 或 HAR。
5. 按「在 TZ 登入後接回星準」，等交接分頁就緒，再回 TZ 親自完成人機驗證與登入。
6. 看到「已送回星準」後，回原測試站登入頁完成交接。該提示本身不代表完整登入已完成。

本助手只觀察啟用後固定官方登入請求的成功回應，最多 3 分鐘。不讀請求中的密碼、Cookie、Cloudflare token 或既有本機儲存。只向上述測試站傳送一次性配對與本次正常登入結果，並由後端官方會員接口核實。

等待中可取消；送出後網路請求無法撤回，離開頁面也不保證撤回。提交最多等 25 秒；要取消配對請回原測試站頁操作。測完可從 Chrome 擴充功能頁移除此助手。

手機 Safari 不適用此 ZIP。正式站助手與手機腳本均不在這份測試包的權限範圍。
""".encode()
    if any(PRODUCTION_ORIGIN.encode() in value for value in files.values()):
        raise ValueError("Production origin remains in test package")
    return files


def archive_bytes(test_mode=False):
    stream = BytesIO()
    directory = "tz-login-helper-test" if test_mode else "tz-login-helper"
    with ZipFile(stream, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
        for name, contents in package_files(test_mode).items():
            entry = ZipInfo(directory + "/" + name, date_time=(2026, 1, 1, 0, 0, 0))
            entry.compress_type = ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, contents, compresslevel=9)
    return stream.getvalue()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--test", action="store_true", help="Build only for the fixed isolated test origin")
    args = parser.parse_args()
    filename = "tz-login-helper-test.zip" if args.test else "tz-login-helper.zip"
    target = ROOT.parent / "public" / filename
    data = archive_bytes(args.test)
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)
    print("Built public/" + filename)


if __name__ == "__main__":
    main()
