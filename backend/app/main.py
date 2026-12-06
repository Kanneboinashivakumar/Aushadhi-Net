import asyncio
import logging
import random
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import select, text

from app.config import get_settings
from app.db import SessionLocal, engine
from app.events import hub
from app.models import Facility, Medicine
from app.routers import admin, auth, intelligence, inventory, network, procurement, redistribution
from app.services.alerts import commit_and_sync
from app.services.inventory import compute_positions, issue_stock

log = logging.getLogger("aushadhi")
settings = get_settings()


def demo_tick() -> str | None:
    """One synthetic dispensing event through the real FEFO issue path (labelled source=demo_simulator)."""
    with SessionLocal() as db:
        candidates = [p for p in compute_positions(db).values() if p.avg_daily and p.usable > 5]
        if not candidates:
            return None
        p = random.choice(candidates)
        qty = max(1, min(p.usable // 4, round(p.avg_daily * random.uniform(0.1, 0.4))))
        f, m = db.get(Facility, p.facility_id), db.get(Medicine, p.medicine_id)
        issue_stock(db, f, m, qty, None, "Synthetic dispensing (demo event simulator)", source="demo_simulator")
        commit_and_sync(db)
        return f"{f.code}/{m.code} -{qty}"


async def demo_simulator(interval: int) -> None:
    while True:
        await asyncio.sleep(interval)
        try:
            await asyncio.to_thread(demo_tick)
        except Exception:  # keep the simulator alive; failures are logged, never silent
            log.exception("demo simulator tick failed")


@asynccontextmanager
async def lifespan(_: FastAPI):
    hub.loop = asyncio.get_running_loop()
    task = None
    if settings.demo_mode and settings.demo_simulator_interval > 0:
        task = asyncio.create_task(demo_simulator(settings.demo_simulator_interval))
    yield
    if task:
        task.cancel()


app = FastAPI(
    title="AUSHADHI NET API", version="1.0.0", lifespan=lifespan, docs_url="/docs", openapi_url="/openapi.json"
)
app.add_middleware(GZipMiddleware, minimum_size=1000)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_list,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "Idempotency-Key", "Authorization", "X-Request-ID"],
)


@app.middleware("http")
async def headers_and_timing(request: Request, call_next):
    rid = request.headers.get("x-request-id") or uuid.uuid4().hex
    start = time.perf_counter()
    resp = await call_next(request)
    resp.headers["X-Request-ID"] = rid
    resp.headers["Server-Timing"] = f"app;dur={(time.perf_counter() - start) * 1000:.1f}"
    resp.headers["X-Content-Type-Options"] = "nosniff"
    resp.headers["X-Frame-Options"] = "DENY"
    resp.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    resp.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    resp.headers["Cross-Origin-Opener-Policy"] = "same-origin"
    if not request.url.path.startswith(("/docs", "/redoc")):  # Swagger UI needs its own scripts
        resp.headers["Content-Security-Policy"] = "default-src 'none'; frame-ancestors 'none'"
    if settings.cookie_secure:
        resp.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return resp


@app.exception_handler(Exception)
async def unhandled(request: Request, _exc: Exception):
    log.exception("Unhandled error on %s", request.url.path)
    return JSONResponse({"detail": "Internal server error"}, status_code=500)


for r in (auth, network, inventory, intelligence, redistribution, procurement, admin):
    app.include_router(r.router, prefix="/api/v1")


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
def ready():
    try:
        with engine.connect() as c:
            c.execute(text("SELECT 1"))
            c.execute(select(Facility.id).limit(1))
        return {"status": "ready", "database": engine.dialect.name}
    except Exception as e:
        return JSONResponse({"status": "not_ready", "error": type(e).__name__}, status_code=503)


@app.get("/api/v1/meta")
def meta():
    return {
        "name": "AUSHADHI NET",
        "version": app.version,
        "demo_mode": settings.demo_mode,
        "data_source": "synthetic_demo" if settings.demo_mode else "configured",
        "gemini": "configured" if settings.gemini_api_key else "not_configured",
    }
