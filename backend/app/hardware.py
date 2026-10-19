"""This PC's memory, and whether a local model fits in it.

RAM comes from the OS (no extra packages); GPU memory from `nvidia-smi` when
an NVIDIA GPU is present (Apple Silicon has unified memory: RAM is the GPU's
memory). A model needs roughly its file size plus room for the context (KV
cache) and the runtime; Windows and the other open programs keep a share of
the RAM for themselves.
"""

import shutil
import subprocess
import sys
import time
from dataclasses import dataclass
from typing import Literal

Fit = Literal["fast", "ok", "tight", "too_large"]

# Model file size x OVERHEAD + CONTEXT_GB ~= what loading it with a 16k context takes.
OVERHEAD = 1.15
CONTEXT_GB = 1.0
# Share of the RAM a model can realistically use next to the OS and other apps.
USABLE_RAM = 0.7


@dataclass(frozen=True)
class Memory:
    ram_total_gb: float
    ram_free_gb: float
    vram_total_gb: float  # 0 = no discrete GPU found
    vram_free_gb: float
    unified: bool  # Apple Silicon: the GPU uses the RAM


def _ram() -> tuple[float, float]:
    if sys.platform == "win32":
        import ctypes

        class MEMORYSTATUSEX(ctypes.Structure):
            _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                        ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                        ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                        ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                        ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]

        stat = MEMORYSTATUSEX()
        stat.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
        ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(stat))
        return stat.ullTotalPhys / 1e9, stat.ullAvailPhys / 1e9
    if sys.platform == "darwin":
        total = int(subprocess.run(["sysctl", "-n", "hw.memsize"], capture_output=True, text=True).stdout or 0) / 1e9
        out = subprocess.run(["vm_stat"], capture_output=True, text=True).stdout
        pages = sum(int(line.split(":")[1].strip().rstrip(".")) for line in out.splitlines()
                    if line.startswith(("Pages free", "Pages inactive", "Pages speculative")))
        return total, pages * 16384 / 1e9
    info = {}
    with open("/proc/meminfo", encoding="utf-8") as f:
        for line in f:
            key, value = line.split(":", 1)
            info[key] = int(value.split()[0]) * 1024
    return info["MemTotal"] / 1e9, info.get("MemAvailable", info.get("MemFree", 0)) / 1e9


def _vram() -> tuple[float, float]:
    if not shutil.which("nvidia-smi"):
        return 0.0, 0.0
    try:
        out = subprocess.run(["nvidia-smi", "--query-gpu=memory.total,memory.free", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=5,
                             creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout
        total, free = (float(x) for x in out.splitlines()[0].split(","))
        return total / 1024, free / 1024
    except (OSError, ValueError, IndexError, subprocess.TimeoutExpired):
        return 0.0, 0.0


_cache: tuple[float, Memory] | None = None


def memory(max_age_s: float = 2.0) -> Memory:
    global _cache
    if _cache and time.monotonic() - _cache[0] < max_age_s:
        return _cache[1]
    try:
        ram_total, ram_free = _ram()
    except (OSError, ValueError, AttributeError):
        ram_total, ram_free = 0.0, 0.0
    vram_total, vram_free = (0.0, 0.0) if sys.platform == "darwin" else _vram()
    m = Memory(ram_total, ram_free, vram_total, vram_free, unified=sys.platform == "darwin")
    _cache = (time.monotonic(), m)
    return m


def need_gb(size_gb: float) -> float:
    """Memory a model takes once loaded with a 16k context."""
    return size_gb * OVERHEAD + CONTEXT_GB


def fit(size_gb: float, mem: Memory | None = None) -> Fit:
    """fast = runs on the GPU; ok = runs, partly on the CPU (slower); too_large = does not fit this PC."""
    m = mem or memory()
    need = need_gb(size_gb)
    if m.unified:
        usable = m.ram_total_gb * 0.75  # macOS lets the GPU use about 3/4 of the RAM
        return "fast" if need <= usable else "too_large"
    if m.vram_total_gb and need <= m.vram_total_gb * 0.95:
        return "fast"
    budget = m.ram_total_gb * USABLE_RAM + m.vram_total_gb
    if need <= budget * 0.8:
        return "ok"
    if need <= budget:
        return "tight"  # e.g. a 20B model on 16 GB RAM + 6 GB GPU: it ran, slowly, and ran the PC out of memory
    return "too_large"


FIT_LABEL: dict[Fit, str] = {
    "fast": "Fits your GPU",
    "ok": "Runs, partly on the CPU (slower)",
    "tight": "Barely fits: very slow, may run this PC out of memory",
    "too_large": "Too large for this PC",
}


def fits_now(size_gb: float, mem: Memory | None = None) -> tuple[bool, float, float]:
    """Is there enough free memory right now? Returns (fits, needed GB, free GB)."""
    m = mem or memory(0)
    need = need_gb(size_gb)
    free = m.ram_free_gb + (0 if m.unified else m.vram_free_gb)
    return need <= free, need, free
