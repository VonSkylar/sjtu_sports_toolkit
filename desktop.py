"""Desktop launcher running the shared Chrome extension directly in Playwright Chromium."""

from __future__ import annotations

import ctypes
import os
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent
USER_DATA_DIR = ROOT / "browser_profile"

DESKTOP_WINDOW_WIDTH = 1040
DESKTOP_WINDOW_HEIGHT = 860


def build_chromium_launch_args(extension_dir: Path) -> list[str]:
    """Return Chromium CLI flags that load the shared extension cleanly."""
    ext = str(Path(extension_dir).resolve())
    return [
        f"--disable-extensions-except={ext}",
        f"--load-extension={ext}",
        "--window-size=1180,860",
        "--no-first-run",
        "--no-default-browser-check",
        "--autoplay-policy=no-user-gesture-required",
    ]


def desktop_panel_url(extension_id: str) -> str:
    """Return the desktop-mode extension UI URL."""
    return f"chrome-extension://{extension_id}/sidepanel.html?desktop=1"


def _show_error(message: str) -> None:
    if sys.stderr is not None:
        print(message, file=sys.stderr, flush=True)
        return
    if os.name == "nt":
        try:
            ctypes.windll.user32.MessageBoxW(None, message, "通用抢场器", 0x10)
        except Exception:
            pass


def open_desktop_popup(
    context: Any,
    worker: Any,
    extension_id: str,
    *,
    width: int = DESKTOP_WINDOW_WIDTH,
    height: int = DESKTOP_WINDOW_HEIGHT,
) -> Any:
    """Open the desktop controller UI in a standalone popup window and close initial blank tabs."""
    initial_pages = list(context.pages)
    url = desktop_panel_url(extension_id)
    with context.expect_page(timeout=10000) as popup_info:
        worker.evaluate(
            """async ({ url, width, height }) => {
              await chrome.windows.create({ url, type: "popup", width, height, focused: true });
            }""",
            {"url": url, "width": width, "height": height},
        )
    popup_page = popup_info.value
    for page in initial_pages:
        if page is popup_page:
            continue
        try:
            page.close()
        except Exception:
            pass
    return popup_page


def run_desktop(
    *,
    profile_dir: Path | None = None,
    extension_dir: Path | None = None,
    headless: bool = False,
) -> int:
    """Launch Playwright Chromium with the shared extension and open the standalone controller window."""
    from playwright.sync_api import TimeoutError as PlaywrightTimeoutError
    from playwright.sync_api import sync_playwright

    ext_dir = Path(extension_dir).resolve() if extension_dir is not None else ROOT / "extension"
    if not (ext_dir / "manifest.json").is_file():
        _show_error(f"未找到扩展目录：{ext_dir}")
        return 1

    prof_dir = Path(profile_dir) if profile_dir is not None else Path(USER_DATA_DIR)
    prof_dir.mkdir(parents=True, exist_ok=True)

    with sync_playwright() as playwright:
        try:
            context = playwright.chromium.launch_persistent_context(
                str(prof_dir),
                channel="chromium",
                headless=headless,
                no_viewport=True,
                ignore_default_args=["--enable-automation"],
                args=build_chromium_launch_args(ext_dir),
            )
        except Exception as exc:
            detail = str(exc)
            if "Executable doesn't exist" in detail or "playwright install" in detail:
                _show_error("未找到 Playwright Chromium，请先运行：python -m playwright install chromium")
            else:
                _show_error(
                    f"无法启动桌面版浏览器（请确认没有其他通用抢场器窗口正在占用 {prof_dir}）：\n{detail}"
                )
            return 1

        try:
            worker = (
                context.service_workers[0]
                if context.service_workers
                else context.wait_for_event("serviceworker", timeout=15000)
            )
            extension_id = worker.url.split("/")[2]
            popup_page = open_desktop_popup(context, worker, extension_id)
            popup_page.wait_for_function(
                "() => document.body.dataset.ready === 'true'",
                timeout=10000,
            )

            # Keep the session alive while any browser window (controller or school tab)
            # remains open so closing only the controller window does not kill a running
            # task or an open payment page; exit once all Chromium windows are closed.
            while context.pages:
                try:
                    context.wait_for_event("close", timeout=1000)
                    break
                except PlaywrightTimeoutError:
                    continue
        except KeyboardInterrupt:
            pass
        finally:
            try:
                context.close()
            except Exception:
                pass

    return 0


def main() -> None:
    raise SystemExit(run_desktop())


if __name__ == "__main__":
    main()
