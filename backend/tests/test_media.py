"""Music detection: titles mean playing/paused, and only a yes/no is exposed."""

import pytest
from fastapi.testclient import TestClient

from app import media


@pytest.mark.parametrize("title,playing", [
    ("Daft Punk - Get Lucky", True),
    ("Spotify", False),
    ("Spotify Premium", False),
    ("Spotify Free", False),
    ("", False),
    ("Some podcast", False),
])
def test_title_means_playing(title: str, playing: bool) -> None:
    assert media.title_means_playing(title) is playing


def test_endpoint_exposes_only_yes_no(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(media, "_cache", None)
    monkeypatch.setattr(media, "_detect", lambda: media.NowPlaying(running=True, playing=True))
    body = client.get("/api/media/now-playing").json()
    assert body == {"source": "spotify", "running": True, "playing": True}


def test_real_detection_does_not_crash() -> None:
    np = media._detect()
    assert isinstance(np.playing, bool) and isinstance(np.running, bool)
