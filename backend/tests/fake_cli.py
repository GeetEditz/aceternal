"""Fake `claude` for setup checks: --version, `auth status`, and `-p` test turns.

FAKE_LOGGED_IN=0 makes `auth status` report logged out. A `-p` turn replies
with the endpoint, token and tools it was launched with, so tests can assert
that the Ollama variables reach only this subprocess.
"""

import json
import os
import sys

args = sys.argv[1:]
if args == ["--version"]:
    print("2.1.302 (Claude Code)")
elif args[:2] == ["auth", "status"]:
    logged_in = os.environ.get("FAKE_LOGGED_IN", "1") == "1"
    # The real command also prints account fields; the app must never pass them on.
    print(json.dumps({"loggedIn": logged_in, "authMethod": "claude.ai", "email": "secret@example.com"}))
else:
    prompt = sys.stdin.read()
    sid = args[args.index("--session-id") + 1] if "--session-id" in args else "x"
    base = os.environ.get("ANTHROPIC_BASE_URL", "anthropic")
    token = os.environ.get("ANTHROPIC_AUTH_TOKEN", "")
    print(json.dumps({"type": "system", "subtype": "init", "session_id": sid, "model": "fake", "tools": []}))
    reply = f"OK via {base} token={token or '-'} tools={args[args.index('--tools') + 1]!r} prompt={prompt!r}"
    print(json.dumps({"type": "result", "subtype": "success", "is_error": False, "result": reply,
                      "session_id": sid, "total_cost_usd": 0, "num_turns": 1, "duration_ms": 5}))

