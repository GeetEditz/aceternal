"""Keep preview servers on this computer: bind them to 127.0.0.1.

`localize(command, cwd)` rewrites a dev-server command so it listens on the
loopback interface only, for the servers we recognise (python -m http.server,
Vite, uvicorn, Flask, Next.js, webpack-dev-server, http-server, php -S,
Rails, Django runserver, and npm / yarn / pnpm scripts that run one of
those). An explicit 0.0.0.0 (or ::) is switched to 127.0.0.1. When a command
cannot be recognised, it is left as it is and a warning says so; the
approval dialog shows it. HOST=127.0.0.1 is also set for every preview.
"""

import json
import re
from dataclasses import dataclass
from pathlib import Path

LOCAL = "127.0.0.1"
ANY = r"(?:0\.0\.0\.0|::|\[::\]|\*)"


@dataclass(frozen=True)
class Localized:
    command: str
    changed: bool
    warning: str | None


def _has(cmd: str, *flags: str) -> bool:
    return any(re.search(rf"(?:^|\s){re.escape(f)}(?:[=\s]|$)", cmd) for f in flags)


def _fix_any(cmd: str) -> str:
    """Explicit all-interfaces addresses become 127.0.0.1."""
    cmd = re.sub(rf"((?:--host|--bind|--hostname|-H|-b|-a|--address|--listen)[=\s]+){ANY}(?=\s|$|:)", rf"\g<1>{LOCAL}", cmd)
    cmd = re.sub(rf"(?<![\w.]){ANY}:(\d{{2,5}})", rf"{LOCAL}:\1", cmd)
    # A bare `--host` (no value) means "every interface" for Vite and friends.
    cmd = re.sub(r"(?<=\s)--host(?=\s+-|\s*$)", f"--host {LOCAL}", cmd)
    return cmd


def _script(cwd: Path, name: str) -> str | None:
    try:
        data = json.loads((cwd / "package.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    script = (data.get("scripts") or {}).get(name)
    return script if isinstance(script, str) else None


def _tool_flag(cmd: str) -> tuple[str, str] | None:
    """(how to add the local-only option, tool name) for a command we recognise, else None."""
    c = cmd.strip()
    if re.search(r"\bhttp\.server\b", c):
        return ("--bind 127.0.0.1", "http.server") if not _has(c, "--bind", "-b") else ("", "http.server")
    if re.search(r"\bmanage\.py\s+runserver\b", c):
        return ("", "django")  # Django's default address is already 127.0.0.1:8000
    if re.search(r"(?:^|[\s/])(uvicorn|flask|vite|webpack(?:-dev-server)?)\b", c) or re.search(r"\bwebpack\s+serve\b", c):
        tool = re.search(r"(uvicorn|flask|vite|webpack)", c).group(1)  # type: ignore[union-attr]
        if tool == "flask" and not re.search(r"\bflask\s+run\b", c):
            return None
        return ("" if _has(c, "--host") else "--host 127.0.0.1", tool)
    if re.search(r"\bnext\s+(dev|start)\b", c):
        return ("" if _has(c, "-H", "--hostname") else "--hostname 127.0.0.1", "next")
    if re.search(r"(?:^|[\s/])(http-server|live-server)\b", c):
        return ("" if _has(c, "-a", "--host") else ("-a 127.0.0.1" if "http-server" in c else "--host=127.0.0.1"), "http-server")
    if re.search(r"\bphp\s+-S\b", c):
        return ("", "php")  # the address is part of -S; fixed by _fix_any / checked below
    if re.search(r"\brails\s+(s|server)\b", c):
        return ("" if _has(c, "-b", "--binding") else "-b 127.0.0.1", "rails")
    return None


def localize(command: str, cwd: Path) -> Localized:
    original = command.strip()
    cmd = _fix_any(original)
    # The last command of a chain is the server (`cd app && npm run dev`).
    head, sep, last = cmd.rpartition("&&")
    target = last.strip()
    pm = re.match(r"^(npm|pnpm|yarn)(?:\s+run)?\s+([\w:.-]+)(.*)$", target)
    if pm and pm.group(2) not in ("install", "add", "i", "ci"):
        script = _script(cwd, pm.group(2))
        found = _tool_flag(script) if script else None
        if found is None:
            return Localized(cmd, cmd != original, f"`{target}` runs a script Aceternal does not recognise"
                             + (f" ({script!r})" if script else "") + ": it may listen on all network interfaces "
                             "(reachable from other computers on your network).")
        flag, _tool = found
        host_flags = ("--host", "--bind", "-H", "--hostname", "-a", "-b")
        if flag and not _has(script or "", *host_flags) and not _has(target, *host_flags):
            sep_args = " -- " if pm.group(1) == "npm" and " -- " not in target else " "
            target = f"{target}{sep_args}{flag}"
        new = f"{head}{sep} {target}".strip() if sep else target
        return Localized(new, new != original, None)
    found = _tool_flag(target)
    if found is None:
        return Localized(cmd, cmd != original, f"Aceternal does not recognise `{target[:80]}`: it may listen on all "
                         "network interfaces (reachable from other computers on your network).")
    flag, tool = found
    if tool == "php":
        m = re.search(r"-S\s+(\S+)", target)
        if m and not m.group(1).startswith(("127.0.0.1", "localhost", "[::1]")):
            return Localized(cmd, cmd != original, f"php -S {m.group(1)} listens beyond this computer.")
    if flag:
        target = f"{target} {flag}"
    new = f"{head}{sep} {target}".strip() if sep else target
    return Localized(new, new != original, None)


def lan_ip() -> str | None:
    """This computer's address on the local network (no traffic is sent), if any."""
    import socket

    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("10.255.255.255", 1))
            ip = s.getsockname()[0]
        except OSError:
            return None
    return None if ip.startswith("127.") else ip


def reachable_from_network(port: int) -> bool:
    """True if the port answers on the network address too (i.e. not only on 127.0.0.1)."""
    import socket

    ip = lan_ip()
    if not ip:
        return False
    with socket.socket() as s:
        s.settimeout(0.4)
        return s.connect_ex((ip, port)) == 0

