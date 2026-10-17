"""Is Spotify playing music on this PC? (ambient office detail: speakers dance)

Only a yes/no ever leaves this module: never the track, artist or any other
window text. Detection per OS:

- Windows: Spotify's main window is titled "Artist - Song" while playing and
  "Spotify" / "Spotify Premium" / "Spotify Free" when paused. Read through the
  Win32 API with ctypes (no subprocess, no extra packages).
- macOS: `osascript` asks Spotify for its player state.
- Linux: `playerctl -p spotify status` (MPRIS), if installed.
"""

import platform
import shutil
import subprocess
import sys
import time
from dataclasses import dataclass

PAUSED_TITLES = {"", "spotify", "spotify premium", "spotify free"}
CACHE_S = 3.0


@dataclass
class NowPlaying:
    running: bool
    playing: bool
    source: str = "spotify"


def title_means_playing(title: str) -> bool:
    """A window title says "playing" when it is a track, not Spotify's own name."""
    t = title.strip()
    return t.lower() not in PAUSED_TITLES and " - " in t


def _spotify_titles_windows() -> list[str] | None:
    """Titles of visible top-level windows owned by Spotify.exe; None if not running."""
    import ctypes
    from ctypes import wintypes

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)
    PROCESS_QUERY_LIMITED_INFORMATION = 0x1000
    titles: list[str] = []
    found = False

    def exe_name(pid: int) -> str:
        handle = kernel32.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, False, pid)
        if not handle:
            return ""
        try:
            buf = ctypes.create_unicode_buffer(1024)
            size = wintypes.DWORD(len(buf))
            ok = kernel32.QueryFullProcessImageNameW(handle, 0, buf, ctypes.byref(size))
            return buf.value.rsplit("\\", 1)[-1].lower() if ok else ""
        finally:
            kernel32.CloseHandle(handle)

    names: dict[int, str] = {}

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def on_window(hwnd: int, _: int) -> bool:
        nonlocal found
        pid = wintypes.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
        if pid.value not in names:
            names[pid.value] = exe_name(pid.value)
        if names[pid.value] != "spotify.exe":
            return True
        found = True
        if not user32.IsWindowVisible(hwnd):
            return True
        length = user32.GetWindowTextLengthW(hwnd)
        if length:
            buf = ctypes.create_unicode_buffer(length + 1)
            user32.GetWindowTextW(hwnd, buf, length + 1)
            titles.append(buf.value)
        return True

    user32.EnumWindows(on_window, 0)
    return titles if found else None


def _detect() -> NowPlaying:
    system = platform.system()
    try:
        if sys.platform == "win32":
            titles = _spotify_titles_windows()
            if titles is None:
                return NowPlaying(running=False, playing=False)
            return NowPlaying(running=True, playing=any(title_means_playing(t) for t in titles))
        if system == "Darwin":
            script = 'if application "Spotify" is running then tell application "Spotify" to player state as string'
            out = subprocess.run(["osascript", "-e", script], capture_output=True, text=True, timeout=3).stdout.strip()
            return NowPlaying(running=bool(out), playing=out == "playing")
        if shutil.which("playerctl"):
            res = subprocess.run(["playerctl", "-p", "spotify", "status"], capture_output=True, text=True, timeout=3)
            status = res.stdout.strip().lower()
            return NowPlaying(running=res.returncode == 0, playing=status == "playing")
    except (OSError, subprocess.TimeoutExpired, AttributeError):
        pass
    return NowPlaying(running=False, playing=False)


_cache: tuple[float, NowPlaying] | None = None


def now_playing() -> NowPlaying:
    """Cached for a few seconds: the office polls this."""
    global _cache
    if _cache and time.monotonic() - _cache[0] < CACHE_S:
        return _cache[1]
    result = _detect()
    _cache = (time.monotonic(), result)
    return result
