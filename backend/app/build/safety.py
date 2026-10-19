"""What Build Mode agents may do on their own, and what is never allowed (Section 14.5).

- Auto-allow: Claude Code's permission rules let exactly these shell commands
  run without asking (tests, linters, builds, read-only git). Reading and
  editing files inside the project is allowed too (--restricted confines the
  file tools to the project folder; acceptEdits allows the edits).
- Ask the Manager: every other tool use goes to our `approval` team tool
  (--permission-prompt-tool) and waits for the manager (approvals.py).
- Always deny: commands matching DENY_PATTERNS are refused before asking.
"""

import re

SAFE_COMMANDS: tuple[str, ...] = (
    # git: inspect and commit locally (never push)
    "git status", "git status *", "git diff", "git diff *", "git log", "git log *", "git show *",
    "git branch", "git add *", "git commit *",
    # bring main into your own branch (worktrees), or back out of a merge
    "git merge main", "git merge master", "git merge --abort",
    # tests
    "pytest", "pytest *", "python -m pytest", "python -m pytest *", "py -m pytest", "py -m pytest *",
    "npm test", "npm test *", "npm run test", "npm run test *", "npx vitest *", "npx jest *",
    "node --test", "node --test *", "go test *", "cargo test", "cargo test *",
    # linters, type checks, builds
    "npm run lint", "npm run lint *", "npm run build", "npm run build *", "npx tsc", "npx tsc *",
    "npx eslint *", "ruff *", "python -m ruff *", "mypy *", "python -m mypy *", "pylint *",
    "python -m py_compile *", "go build *", "go vet *", "cargo build", "cargo build *",
    # where am I
    "ls", "ls *", "pwd",
)


def allowed_tool_rules() -> list[str]:
    """--allowedTools values: the team MCP server plus the safe shell commands."""
    return ["mcp__team", *(f"Bash({c})" for c in SAFE_COMMANDS)]


DENY_PATTERNS: tuple[tuple[str, str], ...] = (
    (r"\brm\s+-[A-Za-z]*[rR][A-Za-z]*\s+(-[A-Za-z]+\s+)*(/|~|\$HOME|[A-Za-z]:[\\/]|\.\.)",
     "recursive delete outside the project"),
    (r"\b(Remove-Item|rd|rmdir)\b[^|;&]*(-Recurse|/s)[^|;&]*([A-Za-z]:\\|\$env:USERPROFILE|~)",
     "recursive delete outside the project"),
    (r"\b(mkfs(\.\w+)?|diskpart|fdisk|format\s+[A-Za-z]:)", "disk formatting or partitioning"),
    (r"\bdd\s+[^|;&]*\bof=/dev/", "writing to a raw device"),
    (r"(^|[\s\"'=/\\~])\.ssh([\\/]|\b)", "reading or changing SSH keys"),
    (r"\.\.[\\/]\S*\.env\b", "reading another project's .env file"),
    (r"\b(shutdown|reboot|halt|poweroff)\b", "shutting down the computer"),
    (r":\(\)\s*\{\s*:\|:&\s*\};:", "fork bomb"),
    (r"\bgit\s+push\b[^|;&]*(--force|\s-f\b)", "force-pushing"),
)


def always_denied(action: str) -> str | None:
    """Why an action is never allowed, or None."""
    for pattern, reason in DENY_PATTERNS:
        if re.search(pattern, action, flags=re.IGNORECASE):
            return reason
    return None
