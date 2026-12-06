"""Audit log + persisted network events, broadcast to WebSocket clients only after commit."""

import asyncio
import json
import uuid
from typing import Any

from fastapi import WebSocket
from sqlalchemy import event as sa_event
from sqlalchemy.orm import Session

from app.models import AuditEvent, NetworkEvent, utcnow


def _jsonable(v: Any) -> Any:
    return json.loads(json.dumps(v, default=str))


def audit(
    db: Session,
    actor,
    action: str,
    entity_type: str,
    entity_id=None,
    facility_id=None,
    before=None,
    after=None,
    reason: str | None = None,
) -> None:
    db.add(
        AuditEvent(
            actor_user_id=getattr(actor, "id", actor),
            action=action,
            entity_type=entity_type,
            entity_id=entity_id,
            facility_id=facility_id,
            before_state=_jsonable(before),
            after_state=_jsonable(after),
            reason=reason,
        )
    )


def emit(
    db: Session,
    event_type: str,
    entity_type: str,
    entity_id: uuid.UUID,
    payload: dict,
    facility_id: uuid.UUID | None = None,
    source: str = "user_action",
) -> NetworkEvent:
    ev = NetworkEvent(
        id=uuid.uuid4(),
        event_type=event_type,
        entity_type=entity_type,
        entity_id=entity_id,
        facility_id=facility_id,
        payload=_jsonable(payload),
        source=source,
        occurred_at=utcnow(),
    )
    db.add(ev)
    db.info.setdefault("pending_events", []).append(ev)
    return ev


def envelope(ev: NetworkEvent) -> dict:
    return {
        "id": str(ev.id),
        "type": ev.event_type,
        "occurred_at": ev.occurred_at.isoformat(),
        "entity_type": ev.entity_type,
        "entity_id": str(ev.entity_id),
        "facility_id": str(ev.facility_id) if ev.facility_id else None,
        "version": ev.version,
        "source": ev.source,
        "payload": ev.payload,
    }


class Hub:
    """In-process fan-out. ponytail: single API process; use Postgres LISTEN/NOTIFY or Redis for >1 worker."""

    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()
        self.loop: asyncio.AbstractEventLoop | None = None
        self.data_version = 0  # bumped on every committed mutation; used for cache invalidation

    async def send_all(self, msg: dict) -> None:
        for ws in list(self.clients):
            try:
                await ws.send_json(msg)
            except Exception:  # client gone; reconnect logic lives in the browser
                self.clients.discard(ws)

    def publish(self, msgs: list[dict]) -> None:
        if not self.loop or not self.clients:
            return
        for m in msgs:
            try:
                running = asyncio.get_running_loop()
            except RuntimeError:
                running = None
            if running is self.loop:
                self.loop.create_task(self.send_all(m))
            else:
                asyncio.run_coroutine_threadsafe(self.send_all(m), self.loop)


hub = Hub()


@sa_event.listens_for(Session, "after_commit")
def _after_commit(session: Session) -> None:
    pending = session.info.pop("pending_events", [])
    if pending:
        hub.data_version += 1
        hub.publish([envelope(e) for e in pending])


@sa_event.listens_for(Session, "after_rollback")
def _after_rollback(session: Session) -> None:
    session.info.pop("pending_events", None)
