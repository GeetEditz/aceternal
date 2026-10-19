"""Image attachments: upload validation, storage inside the project, prompts, forwarding, vision."""

import json
import struct
import time
import zlib
from pathlib import Path
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app.build import attachments as atts
from app.build import vision
from app.claude_runner import TurnSpec, build_command, stdin_payload
from tests.test_build_mode import FAKE_CLAUDE, build_client, hire, wait_for  # noqa: F401  (fixture)
from tests.test_missions import Scripted, Turn, events, setup_team, start, team_client, use, wait_until  # noqa: F401


def png(w: int = 4, h: int = 3) -> bytes:
    """A real (tiny) PNG, made without any image library."""
    def chunk(kind: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + kind + data + struct.pack(">I", zlib.crc32(kind + data) & 0xFFFFFFFF)
    raw = b"".join(b"\x00" + b"\x80\x20\x20" * w for _ in range(h))
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


JPEG = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00" \
       b"\xff\xc0\x00\x11\x08\x00\x20\x00\x30\x03\x01\x22\x00\x02\x11\x01\x03\x11\x01\xff\xd9"
GIF = b"GIF89a" + struct.pack("<HH", 7, 5) + b"\x00\x00\x00;"
WEBP = b"RIFF\x00\x00\x00\x00WEBPVP8X" + b"\x0a\x00\x00\x00" + b"\x00\x00\x00\x00" + (99).to_bytes(3, "little") + (49).to_bytes(3, "little")


def upload(client: TestClient, project_id: str, data: bytes, name: str = "shot.png") -> Any:
    return client.post(f"/api/projects/{project_id}/attachments", content=data, headers={"X-Filename": name})


# --- validation ------------------------------------------------------------------------


def test_upload_checks_the_real_type_and_reads_the_size(build_client: TestClient) -> None:
    project = build_client.post("/api/projects", json={"name": "imgs"}).json()
    ok = upload(build_client, project["id"], png(40, 30)).json()
    assert (ok["media_type"], ok["width"], ok["height"]) == ("image/png", 40, 30)
    stored = Path(project["path"]) / ".aceternal" / "attachments" / f"{ok['id']}.png"
    assert stored.read_bytes() == png(40, 30)
    assert build_client.get(ok["url"]).content == png(40, 30)

    for data, kind, size in ((JPEG, "image/jpeg", (48, 32)), (GIF, "image/gif", (7, 5)), (WEBP, "image/webp", (100, 50))):
        r = upload(build_client, project["id"], data, "x").json()
        assert (r["media_type"], (r["width"], r["height"])) == (kind, size)

    # A text file called .png, an SVG, an empty body, an 11 MB image: all refused.
    assert upload(build_client, project["id"], b"hello, not an image", "fake.png").status_code == 400
    assert upload(build_client, project["id"], b"<svg xmlns='http://www.w3.org/2000/svg'/>", "a.svg").status_code == 400
    assert upload(build_client, project["id"], b"", "empty.png").status_code == 400
    big = png() + b"\x00" * (10 * 1024 * 1024 + 1)
    assert upload(build_client, project["id"], big).status_code == 413
    assert build_client.get("/api/attachments/nope").status_code == 404


def test_at_most_five_per_message_and_only_from_this_project(build_client: TestClient) -> None:
    project = build_client.post("/api/projects", json={"name": "five"}).json()
    other = build_client.post("/api/projects", json={"name": "other"}).json()
    agent = hire(build_client, project)
    ids = [upload(build_client, project["id"], png(i + 1, 1)).json()["id"] for i in range(6)]
    url = f"/api/agents/{agent['id']}/messages"
    assert build_client.post(url, json={"text": "look", "attachments": ids}).status_code == 422
    foreign = upload(build_client, other["id"], png()).json()["id"]
    assert build_client.post(url, json={"text": "look", "attachments": [foreign]}).status_code == 400
    assert build_client.post(url, json={"text": "", "attachments": []}).status_code == 422
    assert build_client.post(url, json={"text": "", "attachments": ids[:1]}).status_code == 202  # image only is fine


def test_paths_stay_inside_the_project(build_client: TestClient, tmp_path: Path) -> None:
    from sqlmodel import Session

    from app.db import get_engine
    from app.models import Attachment, Project

    project = build_client.post("/api/projects", json={"name": "paths"}).json()
    (tmp_path / "secret.png").write_bytes(png())
    with Session(get_engine()) as session:
        p = session.get(Project, project["id"])
        assert p is not None
        evil = Attachment(id="../../../x", project_id=p.id, name="x", media_type="image/png", ext="png", size=1, width=1, height=1)
        with pytest.raises(atts.AttachmentError):
            atts.file_of(p, evil)
        for rel in ("../secret.png", str(tmp_path / "secret.png"), "../../etc/passwd"):
            with pytest.raises(atts.AttachmentError):
                atts.from_project_file(session, p, rel, created_by="x")
        (Path(p.path) / "mock.png").write_bytes(png(9, 9))
        assert atts.from_project_file(session, p, "mock.png", created_by="x").width == 9


# --- prompts --------------------------------------------------------------------------------


def test_images_go_in_as_content_blocks_and_by_path(build_client: TestClient) -> None:
    project = build_client.post("/api/projects", json={"name": "turn"}).json()
    agent = hire(build_client, project)
    att = upload(build_client, project["id"], png(20, 10), "mockup.png").json()
    assert build_client.post(f"/api/agents/{agent['id']}/messages",
                             json={"text": "Build this screen", "attachments": [att["id"]]}).status_code == 202
    found = wait_for(build_client, project, "turn_completed")
    assert found[-1]["text"].endswith("images=1")  # the fake CLI got one image block on stdin
    user = next(e for e in found if e["kind"] == "user")
    assert user["data"]["attachments"][0]["id"] == att["id"]  # the Live Feed card can show it
    # The fake CLI saves the prompt text it received.
    prompt = (Path(project["path"]) / "last_prompt.txt").read_text(encoding="utf-8")
    assert "Build this screen" in prompt and f".aceternal/attachments/{att['id']}.png" in prompt
    assert "view it with your Read tool" in prompt and '"mockup.png", 20x10' in prompt


def test_stdin_payload_and_size_budget(tmp_path: Path) -> None:
    small, huge = tmp_path / "a.png", tmp_path / "b.png"
    small.write_bytes(png())
    huge.write_bytes(b"\x00" * (7 * 1024 * 1024))
    spec = TurnSpec(prompt="hi", cwd=tmp_path, session_id="s", resume=False, model="m",
                    images=[("image/png", small), ("image/png", huge), ("image/png", tmp_path / "gone.png")])
    assert build_command(spec, ["claude"])[2:4] == ["--input-format", "stream-json"]
    msg = json.loads(stdin_payload(spec))
    kinds = [b["type"] for b in msg["message"]["content"]]
    assert msg["type"] == "user" and kinds == ["text", "image"]  # over budget / missing: path only
    plain = TurnSpec(prompt="hi", cwd=tmp_path, session_id="s", resume=False, model="m")
    assert stdin_payload(plain) == b"hi" and "--input-format" not in build_command(plain, ["claude"])


# --- forwarding between agents -----------------------------------------------------------------


def test_agents_can_forward_images(team_client: TestClient) -> None:
    seen: dict[str, Any] = {}

    async def ace(turn: Turn) -> str:
        path = next(line.split(" ")[1] for line in turn.prompt.splitlines() if line.startswith("- .aceternal/"))
        seen["ace_result"] = await turn.call("send_message", to="Dev", text="Build this mockup", attachments=[path])
        return "forwarded"

    async def dev(turn: Turn) -> str:
        seen["dev_prompt"] = turn.prompt
        return "got it"

    runner = Scripted({"Ace": ace, "Dev": dev})
    orig = runner.__call__

    async def recording(spec: TurnSpec, on_entry: Any, **kw: Any) -> Any:
        seen.setdefault("images", {})[spec.prompt[:20]] = list(spec.images)
        return await orig(spec, on_entry, **kw)

    use(team_client, recording)  # type: ignore[arg-type]
    runner.sup = team_client.app.state.supervisor  # type: ignore[attr-defined]
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    att = upload(team_client, project["id"], png(5, 5), "design.png").json()
    team_client.post(f"/api/agents/{agents['Ace']['id']}/messages", json={"text": "Pass this on", "attachments": [att["id"]]})
    wait_until(lambda: "dev_prompt" in seen)
    assert seen["ace_result"].startswith("Delivered to Dev with 1 image(s)")
    # Dev works in its own worktree, so it gets the image's absolute path.
    assert f"{att['id']}.png" in seen["dev_prompt"] and "from Ace" in seen["dev_prompt"]
    assert all(len(v) == 1 for v in seen["images"].values())  # both turns showed the image itself
    msg = next(e["payload"] for e in events(team_client, project, "agent_message"))
    assert msg["attachments"][0]["id"] == att["id"]


def test_forwarding_rejects_files_outside_the_project(team_client: TestClient) -> None:
    from app.build.team import ToolError

    errors: list[str] = []

    async def ace(turn: Turn) -> str:
        for bad in ("../../outside.png", "C:/Windows/win.ini", "a.png", "b.png", "c.png", "d.png"):
            try:
                await turn.call("send_message", to="Dev", text="x", attachments=[bad])
            except ToolError as exc:
                errors.append(str(exc))
        try:
            await turn.call("send_message", to="Dev", text="x", attachments=["1", "2", "3", "4", "5", "6"])
        except ToolError as exc:
            errors.append(str(exc))
        return "ok"

    use(team_client, Scripted({"Ace": ace}))
    project, agents = setup_team(team_client, ("Ace", "ace"), ("Dev", "developer"))
    team_client.post(f"/api/agents/{agents['Ace']['id']}/messages", json={"text": "go"})
    wait_until(lambda: len(errors) == 7)
    assert "outside the project" in errors[0] and "outside the project" in errors[1]
    assert errors[2].startswith("no file") and errors[-1].startswith("at most 5")


# --- Ollama vision ---------------------------------------------------------------------------------


def test_ollama_vision_comes_from_api_show(monkeypatch: pytest.MonkeyPatch) -> None:
    import asyncio

    caps = {"llava": ["completion", "vision"], "qwen2.5-coder:7b": ["completion", "tools"]}

    def handler(request: httpx.Request) -> httpx.Response:
        model = json.loads(request.content)["model"]
        assert request.url.path == "/api/show"
        return httpx.Response(200, json={"capabilities": caps[model]}) if model in caps else httpx.Response(404)

    real = httpx.AsyncClient
    monkeypatch.setattr(vision.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handler), **kw))
    vision._cache.clear()
    assert asyncio.run(vision.ollama_has_vision("llava")) is True
    assert asyncio.run(vision.ollama_has_vision("qwen2.5-coder:7b")) is False
    assert asyncio.run(vision.ollama_has_vision("missing")) is False
    vision._cache.clear()

    def down(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("refused")

    monkeypatch.setattr(vision.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(down), **kw))
    assert asyncio.run(vision.ollama_has_vision("llava")) is None  # unknown, not a guess
    vision._cache.clear()


def test_blind_ollama_agent_gets_a_warning_never_a_silent_drop(build_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    async def blind(model: str) -> bool:
        return False

    monkeypatch.setattr(vision, "ollama_has_vision", blind)
    project = build_client.post("/api/projects", json={"name": "blind"}).json()
    res = build_client.post(f"/api/projects/{project['id']}/agents",
                            json={"name": "Olly", "role": "ace", "engine": "ollama", "model": "qwen2.5-coder:7b"})
    olly = res.json()
    assert olly["vision"] is False
    att = upload(build_client, project["id"], png()).json()
    refused = build_client.post(f"/api/agents/{olly['id']}/messages", json={"text": "see", "attachments": [att["id"]]})
    assert refused.status_code == 409
    assert refused.json()["detail"]["message"] == ("Olly's model can't see images. Send text only, or switch this agent "
                                                   "to Claude / a vision model.")
    # Missions too: refused until the manager says text only is OK, then the agent is told plainly.
    body = {"goal": "Build the screen", "attachments": [att["id"]]}
    assert build_client.post(f"/api/projects/{project['id']}/missions", json=body).status_code == 409
    # Switching the agent to Claude fixes it.
    switched = build_client.patch(f"/api/agents/{olly['id']}", json={"engine": "claude"}).json()
    assert (switched["engine"], switched["model"], switched["vision"]) == ("claude", "sonnet", True)
    assert build_client.post(f"/api/agents/{olly['id']}/messages", json={"text": "see", "attachments": [att["id"]]}).status_code == 202


def test_text_only_mission_tells_the_blind_agent_plainly(team_client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    prompts: dict[str, Any] = {}

    async def blind(model: str) -> bool:
        return False

    monkeypatch.setattr(vision, "ollama_has_vision", blind)

    async def record(turn: Turn) -> str:
        prompts.setdefault(turn.agent.name, turn.prompt)
        return "ok"

    runner = Scripted({"ace": record})
    use(team_client, runner)
    project, agents = setup_team(team_client, ("Ace", "ace"))
    team_client.patch(f"/api/agents/{agents['Ace']['id']}", json={"engine": "ollama", "model": "qwen2.5-coder:7b"})
    att = upload(team_client, project["id"], png()).json()
    start(team_client, project, attachments=[att["id"]], text_only_ok=True)
    wait_until(lambda: "Ace" in prompts)
    assert "your model cannot view images" in prompts["Ace"] and f"{att['id']}.png" in prompts["Ace"]
    mission = team_client.get(f"/api/projects/{project['id']}/missions").json()[0]
    assert mission["attachments"][0]["id"] == att["id"]  # shown in the mission's history
    time.sleep(0.1)
