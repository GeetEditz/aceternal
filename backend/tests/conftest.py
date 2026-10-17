from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import db
from app.events import broadcaster


@pytest.fixture
def client(tmp_path: Path) -> Iterator[TestClient]:
    """A test client backed by a fresh temporary SQLite database."""
    db.set_engine(db.make_engine(f"sqlite:///{(tmp_path / 'test.db').as_posix()}"))
    broadcaster._next_seq.clear()
    from app.main import app

    with TestClient(app) as c:
        yield c
