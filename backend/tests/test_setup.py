"""First-run setup checks with fakes: CLI missing, logged out, Ollama down/old/no models, all OK."""

import json
import sys
from collections.abc import Callable, Iterator
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.setup import checks
from app.setup.api import get_setup_env

FAKE_CLI = [sys.executable, str(Path(__file__).with_name("fake_cli.py"))]


def fake_ollama(version: str | None = "0.15.2", models: list[str] | None = None, broken: bool = False) -> httpx.MockTransport:
    """version=None simulates Ollama not running."""

    def handler(request: httpx.Request) -> httpx.Response:
        if version is None:
            raise httpx.ConnectError("connection refused", request=request)
        if request.url.path == "/api/version":
            return httpx.Response(200, json={"version": version})
        if request.url.path == "/api/tags":
            return httpx.Response(200, json={"models": [{"name": m, "model": m, "size": 4_700_000_000} for m in models or []]})
        if request.url.path == "/api/generate":
            if broken:
                return httpx.Response(500, json={"error": "error starting llama-server: llama-server binary not found (checked: C:/x)"})
            return httpx.Response(200, json={"response": "OK", "done": True})
        if request.url.path == "/api/pull":
            body = json.loads(request.content)
            lines = [{"status": "pulling manifest"},
                     {"status": "pulling abc", "digest": "abc", "total": 100, "completed": 40},
                     {"status": "pulling abc", "digest": "abc", "total": 100, "completed": 100},
                     {"status": "success", "model": body["model"]}]
            return httpx.Response(200, content="\n".join(json.dumps(x) for x in lines).encode())
        return httpx.Response(404)

    return httpx.MockTransport(handler)


@pytest.fixture
def setup_env(client: TestClient, tmp_path: Path) -> Iterator[Callable[..., None]]:
    def use(cli: list[str] | None = FAKE_CLI, ollama: httpx.MockTransport | None = None) -> None:
        env = checks.SetupEnv(claude_cmd=cli, ollama_url="http://ollama.test", ollama_min_version="0.14.0",
                              claude_model="sonnet", work_dir=tmp_path, transport=ollama or fake_ollama(),
                              test_timeout_s=20)
        app.dependency_overrides[get_setup_env] = lambda: env

    use()
    yield use
    app.dependency_overrides.pop(get_setup_env, None)


# --- Claude Code ---------------------------------------------------------------


def test_cli_missing(client: TestClient, setup_env: Callable[..., None]) -> None:
    setup_env(cli=None)
    assert client.get("/api/setup/cli").json()["status"] == "missing"
    assert client.get("/api/setup/auth").json()["status"] == "missing"
    assert client.post("/api/setup/test", json={"engine": "claude"}).json()["status"] == "missing"


def test_cli_found_and_logged_in(client: TestClient, setup_env: Callable[..., None]) -> None:
    cli = client.get("/api/setup/cli").json()
    assert cli == {"status": "ok", "version": "2.1.302", "detail": "2.1.302 (Claude Code)"}
    auth = client.get("/api/setup/auth").json()
    assert auth["status"] == "ok"
    assert "secret@example.com" not in json.dumps(auth)  # account details never leave the backend


def test_logged_out(client: TestClient, setup_env: Callable[..., None], monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("FAKE_LOGGED_IN", "0")
    assert client.get("/api/setup/auth").json() == {"status": "missing", "detail": "Not logged in"}


def test_claude_test_turn_uses_no_tools(client: TestClient, setup_env: Callable[..., None]) -> None:
    res = client.post("/api/setup/test", json={"engine": "claude"}).json()
    assert res["status"] == "ok"
    assert "OK via anthropic" in res["reply"] and "tools=''" in res["reply"]
    assert "Reply with only: OK" in res["reply"]


# --- Ollama ----------------------------------------------------------------------


def test_ollama_down(client: TestClient, setup_env: Callable[..., None]) -> None:
    setup_env(ollama=fake_ollama(version=None))
    assert client.get("/api/setup/ollama").json()["status"] == "missing"
    assert client.get("/api/setup/ollama/models").json()["status"] == "error"


def test_ollama_too_old(client: TestClient, setup_env: Callable[..., None]) -> None:
    setup_env(ollama=fake_ollama(version="0.12.6"))
    res = client.get("/api/setup/ollama").json()
    assert res["status"] == "outdated" and res["version"] == "0.12.6"


def test_ollama_ok_but_no_models(client: TestClient, setup_env: Callable[..., None]) -> None:
    setup_env(ollama=fake_ollama(models=[]))
    assert client.get("/api/setup/ollama").json()["status"] == "ok"
    assert client.get("/api/setup/ollama/models").json() == {"status": "missing", "models": [],
                                                              "detail": "No models downloaded yet"}


def test_pull_streams_progress(client: TestClient, setup_env: Callable[..., None]) -> None:
    with client.stream("POST", "/api/setup/ollama/pull", json={"model": "qwen2.5-coder:7b"}) as res:
        lines = [json.loads(line) for line in res.iter_lines() if line]
    assert lines[1]["completed"] == 40 and lines[-1]["status"] == "success"
    assert client.post("/api/setup/ollama/pull", json={"model": "bad model; rm -rf"}).status_code == 422


def test_ollama_test_turn_env_only_on_subprocess(client: TestClient, setup_env: Callable[..., None]) -> None:
    import os

    setup_env(ollama=fake_ollama(models=["qwen2.5-coder:7b"]))
    assert client.post("/api/setup/test", json={"engine": "ollama"}).json()["status"] == "missing"  # no model
    res = client.post("/api/setup/test", json={"engine": "ollama", "model": "qwen2.5-coder:7b"}).json()
    assert res["status"] == "ok"
    assert "OK via http://ollama.test token=ollama" in res["reply"]
    assert os.environ.get("ANTHROPIC_BASE_URL") != "http://ollama.test"


def test_everything_ok(client: TestClient, setup_env: Callable[..., None]) -> None:
    setup_env(ollama=fake_ollama(models=["qwen2.5-coder:7b", "gpt-oss:20b"]))
    assert client.get("/api/setup/cli").json()["status"] == "ok"
    assert client.get("/api/setup/auth").json()["status"] == "ok"
    assert client.get("/api/setup/ollama").json()["status"] == "ok"
    models = client.get("/api/setup/ollama/models").json()
    assert models["status"] == "ok" and [m["name"] for m in models["models"]] == ["qwen2.5-coder:7b", "gpt-oss:20b"]


def test_setup_info_has_install_steps(client: TestClient) -> None:
    info = client.get("/api/setup/info").json()
    assert info["os"] in ("windows", "macos", "linux")
    assert all("claude.ai/install" in s.get("command", "") or "winget" in s.get("command", "")
               or "brew" in s.get("command", "") for s in info["claude_install"])
    assert {m["name"] for m in info["recommended_models"]} >= {"qwen2.5-coder:7b"}


# --- settings ----------------------------------------------------------------------


def test_engine_setting_persists_and_drives_hiring(client: TestClient, tmp_path: Path,
                                                   monkeypatch: pytest.MonkeyPatch) -> None:
    from app import config

    monkeypatch.setattr(config.get_settings(), "projects_dir", tmp_path / "p")
    assert client.get("/api/settings").json()["configured"] is False
    saved = client.put("/api/settings/engine", json={"engine": "ollama", "ollama_model": "qwen2.5-coder:7b"}).json()
    assert saved["configured"] is True and saved["engine"] == "ollama"
    assert client.get("/api/settings").json()["ollama_model"] == "qwen2.5-coder:7b"

    project = client.post("/api/projects", json={"name": "eng"}).json()
    agent = client.post(f"/api/projects/{project['id']}/agents", json={"name": "Ace", "role": "ace"}).json()
    assert (agent["engine"], agent["model"]) == ("ollama", "qwen2.5-coder:7b")

    assert client.put("/api/settings/engine", json={"engine": "demo"}).status_code == 422  # demo mode is gone
    assert client.put("/api/settings/engine", json={"engine": "gemini"}).status_code == 422


def test_old_demo_choice_means_not_configured(client: TestClient) -> None:
    from app.setup.store import ENGINE_KEY, set_setting

    set_setting(ENGINE_KEY, {"engine": "demo", "ollama_model": None})
    assert client.get("/api/settings").json()["configured"] is False


# --- SPA fallback ----------------------------------------------------------------


def test_spa_fallback_serves_index_for_deep_links(client: TestClient, tmp_path: Path,
                                                  monkeypatch: pytest.MonkeyPatch) -> None:
    from app import config

    dist = tmp_path / "dist"
    (dist / "assets").mkdir(parents=True)
    (dist / "index.html").write_text("<!doctype html><title>app</title>")
    (dist / "assets" / "app.js").write_text("console.log(1)")
    monkeypatch.setattr(config.get_settings(), "frontend_dist", dist)
    assert "<title>app</title>" in client.get("/projects/abc/agents/xyz").text
    assert client.get("/assets/app.js").text == "console.log(1)"
    assert client.get("/api/nope").status_code == 404
    assert client.get("/api/health").json()["status"] == "ok"
    assert "<title>app</title>" in client.get("/../../etc/passwd").text  # no path escape, just the app


def test_muse_glimmer_is_recommended_with_per_os_tag(monkeypatch: pytest.MonkeyPatch) -> None:
    win = {m["name"]: m for m in checks.recommended_models("windows")}
    mac = {m["name"]: m for m in checks.recommended_models("macos")}
    assert "muse-glimmer" in win and "tools" in win["muse-glimmer"]["badges"]
    assert win["muse-glimmer"]["min_ollama"] == "0.32.7"
    assert "muse-glimmer:30b-mlx" in mac and "muse-glimmer" not in mac
    assert "mac_name" not in win["muse-glimmer"]
    # Sorted by how well each model fits the PC: a big workstation gets the big models first.
    from app import hardware

    big = hardware.Memory(ram_total_gb=64, ram_free_gb=50, vram_total_gb=24, vram_free_gb=23, unified=False)
    order = [m["fit"] for m in checks.recommended_models("windows", big)]
    rank = {"fast": 0, "ok": 1, "tight": 2, "too_large": 3}
    assert [rank[f] for f in order] == sorted(rank[f] for f in order)
    assert {m["name"]: m["fit"] for m in checks.recommended_models("windows", big)}["muse-glimmer"] == "fast"


def test_broken_ollama_install_fails_fast_with_its_error(client: TestClient, setup_env: Callable[..., None]) -> None:
    setup_env(ollama=fake_ollama(models=["qwen2.5-coder:7b"], broken=True))
    res = client.post("/api/setup/test", json={"engine": "ollama", "model": "qwen2.5-coder:7b"}).json()
    assert res["status"] == "error"
    assert "llama-server binary not found" in res["detail"] and "reinstall Ollama" in res["detail"]
    assert "checked:" not in res["detail"]  # long path list trimmed
