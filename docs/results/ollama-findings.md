# Local models (Ollama) as Aceternal agents: findings

Measured on 19 October 2026 on the team's development laptop, with real Claude Code turns
(Claude Code 2.1.302 talking to Ollama's Anthropic-compatible API). Every number below comes
from a real run; nothing is estimated unless it says so.

## The test machine

| | |
|---|---|
| CPU / OS | Windows 11 laptop |
| RAM | 16.4 GB |
| GPU | NVIDIA GeForce RTX 4050 Laptop, **6 GB** VRAM |
| Ollama | 0.40.5 |
| Ollama settings | default context 4096 at first, then `OLLAMA_CONTEXT_LENGTH=16384` |

## The models

| Model | Params / quant | File size | Ollama capabilities (`/api/show`) | Real tool call through Claude Code? | One simple turn ("create hello.py") | Memory when loaded |
|---|---|---|---|---|---|---|
| qwen2.5-coder:7b | 7.6B Q4_K_M | 4.7 GB | completion, tools, insert | **No**: writes the call as JSON text, no file is created (at 4096 *and* at 16384 context, also in a fresh session) | 14-19 s (but no work done) | 5.8 GB at 16k ctx (3.9 GB on the GPU) |
| qwen3:8b | 8.2B Q4_K_M | 5.2 GB | completion, tools, thinking | **Yes**: proper `Write` call, file created | 147 s | 7.8 GB at 16k ctx (4.2 GB on the GPU); 2.8 GB RAM left free |
| gpt-oss-safeguard | 20.9B MXFP4 | 13.8 GB | completion, tools, thinking | **Yes**: proper `Write` call, file created | 148 s | 14.1 GB (3.7 GB on the GPU) |
| muse-glimmer | 27.9B Q4_K_M | 18.2 GB | completion, **vision**, tools, thinking | not reached | **no token in 10 minutes** | 17.4 GB (2.9 GB on the GPU); the PC was left with **0.5 GB free RAM** |

Only muse-glimmer can see images (vision); Aceternal's vision check reads this from `/api/show`
and warns before an image is sent to a model that can't see it.

## What went wrong, and what we changed

1. **The default context window silently breaks agents.** At Ollama's default 4096 tokens, the
   Claude Code prompt (5,176 tokens with Aceternal's team tools) was cut to 2,050 tokens
   (Ollama's log: `truncating input prompt limit=2050 prompt=5176`). The tool definitions are
   lost, so the model cannot call tools; a plain "say OK" test still passes. Fix: Aceternal's
   setup checklist now reads the real context from `/api/ps` and warns below 16k, with the fix
   (`OLLAMA_CONTEXT_LENGTH=16384`, restart Ollama). Agents get the same warning in their session.
2. **"Has the `tools` capability" is not the same as "can do tool calls for Claude Code".**
   qwen2.5-coder:7b lists `tools` but never produced a structured call. Only a real turn shows it;
   the checklist now marks it as not recommended.
3. **Big models run a laptop out of memory.** With gpt-oss-safeguard (14 GB) running a mission
   next to the backend, the browser and Claude Code, Windows ran critically low on memory and
   Claude Code stopped the backend, the dev server and the logger. Fixes:
   - only **one Ollama agent at a time** (others queue);
   - before each Ollama turn, other models are unloaded and the model's size (+ context) is
     checked against the RAM and GPU memory free *right now*; if it does not fit, the turn does
     not start and the agent is paused with the numbers;
   - after each turn a short keep-alive (2 min) so idle models leave memory;
     `OLLAMA_MAX_LOADED_MODELS=1` and `OLLAMA_KEEP_ALIVE=2m` set for the Ollama server;
   - the setup checklist rates every model against this PC: *Fits your GPU*, *Runs, partly on the
     CPU*, *Barely fits*, *Too large for this PC* (not offered for download).
4. **Local turns are slow.** One qwen3:8b turn took 147 s for one file; in a mission its first
   turn used up the 600 s turn limit in 6 steps. Ollama agents now get their own turn limit
   (30 min).
5. **A misleading error.** A model that never answered was reported as "update or reinstall
   Ollama"; it is now reported as probably too big for the PC's memory, with its size and the RAM.

## Two-agent missions (Dev on a local model, Reviewer on Claude)

The goal each time: *write calc.py with add/subtract (type hints, docstrings) and test_calc.py
with pytest tests, run the tests*. Missions need a lead, so Ace (Claude Haiku) planned the tasks;
Rhea (Claude Sonnet) reviewed.

| Run | Dev model | Result |
|---|---|---|
| 1 | gpt-oss-safeguard | Ace planned 3 tasks in 12 s. Dev's first turn never finished: the PC ran out of memory. |
| 2 | qwen3:8b | Dev wrote both files with real tool calls, used `ask_manager` correctly after an install was denied, ran `python -m pytest` (2 passed), and moved its tasks with `update_task`. It skipped the board at first (straight from To do to Done) and its first turn hit the 600 s limit. The run exposed an Aceternal bug (the Reviewer could not see work that was not merged yet); stopped, fixed, rerun as run 3. |
| 3 | qwen3:8b | *(see below)* |
