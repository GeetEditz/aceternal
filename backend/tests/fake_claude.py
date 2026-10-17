"""A stand-in for `claude -p --output-format stream-json` used by the tests.

It reads the prompt from stdin and prints a realistic stream. Behaviour is
chosen by keywords in the prompt: SLEEP (hang until killed), CRASH (exit
without a result). It reports the flags it received so tests can assert on them.
"""

import json
import sys
import time


def out(obj: dict) -> None:
    print(json.dumps(obj), flush=True)


def main() -> None:
    args = sys.argv[1:]
    prompt = sys.stdin.read()
    resumed = "--resume" in args
    sid = args[args.index("--resume" if resumed else "--session-id") + 1]

    out({"type": "system", "subtype": "init", "session_id": sid, "model": "fake-model",
         "tools": ["Read", "Write"]})
    if "RETRY500" in prompt:
        for attempt in range(1, 11):
            out({"type": "system", "subtype": "api_retry", "attempt": attempt, "max_retries": 10,
                 "retry_delay_ms": 10, "error_status": 500, "error": "server_error"})
            time.sleep(0.05)
        time.sleep(60)
    if "SLEEP" in prompt:
        time.sleep(60)
    if "CRASH" in prompt:
        print("boom: something went wrong", file=sys.stderr, flush=True)
        sys.exit(3)

    out({"type": "assistant", "message": {"content": [
        {"type": "thinking", "thinking": "Let me write the file."},
        {"type": "tool_use", "id": "toolu_1", "name": "Write",
         "input": {"file_path": "notes.txt", "content": prompt}},
    ]}})
    out({"type": "user", "message": {"content": [
        {"type": "tool_result", "tool_use_id": "toolu_1", "content": "File created successfully"},
    ]}})
    reply = f"resumed={resumed} bash={'Bash' in ' '.join(args)} restricted={'--restricted' in args}"
    out({"type": "assistant", "message": {"content": [{"type": "text", "text": reply}]}})
    out({"type": "result", "subtype": "success", "is_error": False, "result": reply, "session_id": sid,
         "total_cost_usd": 0.01, "num_turns": 2, "duration_ms": 42, "usage": {"output_tokens": 7}})


if __name__ == "__main__":
    main()
