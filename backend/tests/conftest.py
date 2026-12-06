import os
import shutil
import tempfile
from pathlib import Path

TMP = Path(tempfile.mkdtemp(prefix="aushadhi_test_"))
os.environ.update(
    DATABASE_URL=f"sqlite:///{(TMP / 'test.db').as_posix()}",
    DEMO_SIMULATOR_INTERVAL="0",
    GEMINI_API_KEY="",
    DEMO_MODE="true",
    JWT_SECRET="test-secret-test-secret-test-secret-123",
)

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.seed import seed  # noqa: E402
from app.services import inventory  # noqa: E402

TEMPLATE = TMP / "template.db"


@pytest.fixture(scope="session", autouse=True)
def _template():
    from datetime import UTC, datetime

    Base.metadata.create_all(engine)
    with SessionLocal() as db:
        seed(db, datetime.now(UTC).date())  # synthetic history is timestamped in UTC
    engine.dispose()
    shutil.copy(TMP / "test.db", TEMPLATE)
    yield
    engine.dispose()
    shutil.rmtree(TMP, ignore_errors=True)


@pytest.fixture
def db_reset():
    """Fresh copy of the seeded database for each API test."""
    engine.dispose()
    shutil.copy(TEMPLATE, TMP / "test.db")
    inventory._cache.clear()
    yield


@pytest.fixture
def client(db_reset):
    from app.main import app

    with TestClient(app) as c:
        yield c


def login(c: TestClient, role: str) -> TestClient:
    r = c.post("/api/v1/auth/demo", json={"role": role})
    assert r.status_code == 200, r.text
    return c
