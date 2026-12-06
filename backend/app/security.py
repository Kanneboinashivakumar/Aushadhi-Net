"""Auth (scrypt + JWT in httpOnly cookie), RBAC permissions and facility scope."""

import base64
import hashlib
import hmac
import os
import time
import uuid
from collections import defaultdict, deque
from datetime import timedelta

import jwt
from fastapi import Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.models import AppUser, Facility, utcnow

COOKIE_NAME = "aushadhi_session"

# Permission matrix. Server-side source of truth; the UI only mirrors it for display.
PERMISSIONS: dict[str, set[str]] = {
    "network_admin": {
        "view",
        "inventory:write",
        "inventory:reconcile",
        "transfer:propose",
        "transfer:approve",
        "transfer:execute",
        "procurement:write",
        "procurement:approve",
        "simulation:run",
        "reports:export",
        "users:manage",
        "settings:manage",
        "facilities:manage",
    },
    "district_admin": {
        "view",
        "inventory:write",
        "inventory:reconcile",
        "transfer:propose",
        "transfer:approve",
        "transfer:execute",
        "procurement:write",
        "procurement:approve",
        "simulation:run",
        "reports:export",
    },
    "facility_manager": {
        "view",
        "inventory:write",
        "inventory:reconcile",
        "transfer:propose",
        "transfer:approve",
        "transfer:execute",
        "procurement:approve",
        "reports:export",
    },
    "inventory_officer": {"view", "inventory:write", "inventory:reconcile", "transfer:propose", "transfer:execute"},
    "procurement_officer": {"view", "procurement:write", "reports:export", "simulation:run"},
    "viewer": {"view", "reports:export"},
}
# Roles anyone may request at public signup (activated by an admin). Privileged roles are invite-only.
SELF_SERVICE_ROLES = {"inventory_officer", "procurement_officer", "viewer"}


def hash_password(password: str) -> str:
    salt = os.urandom(16)
    dk = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1)
    return "scrypt$" + base64.b64encode(salt).decode() + "$" + base64.b64encode(dk).decode()


def verify_password(password: str, stored: str) -> bool:
    try:
        _, salt_b64, dk_b64 = stored.split("$")
        dk = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt_b64), n=2**14, r=8, p=1)
        return hmac.compare_digest(dk, base64.b64decode(dk_b64))
    except ValueError:
        return False


def create_token(user: AppUser, minutes: int | None = None, scope: str = "session") -> str:
    s = get_settings()
    now = utcnow()
    exp = now + timedelta(minutes=minutes or s.jwt_ttl_minutes)
    payload = {"sub": str(user.id), "role": user.role, "scope": scope, "iat": now, "exp": exp}
    return jwt.encode(payload, s.jwt_secret, algorithm="HS256")


def user_from_token(db: Session, token: str | None, scope: str = "session") -> AppUser | None:
    """Short-lived `ws` tokens only open the live stream; they are never accepted as a session."""
    if not token:
        return None
    try:
        data = jwt.decode(token, get_settings().jwt_secret, algorithms=["HS256"])
        uid = uuid.UUID(data["sub"])
    except (jwt.PyJWTError, KeyError, ValueError):
        return None
    if data.get("scope", "session") != scope:
        return None
    user = db.get(AppUser, uid)
    return user if user and user.is_active else None


def current_user(request: Request, db: Session = Depends(get_db)) -> AppUser:
    token = request.cookies.get(COOKIE_NAME)
    auth = request.headers.get("authorization", "")
    if not token and auth.lower().startswith("bearer "):
        token = auth[7:]
    user = user_from_token(db, token)
    if not user:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not authenticated")
    return user


def require(permission: str):
    def dep(user: AppUser = Depends(current_user)) -> AppUser:
        if permission not in PERMISSIONS.get(user.role, set()):
            raise HTTPException(status.HTTP_403_FORBIDDEN, f"Role '{user.role}' lacks permission '{permission}'")
        return user

    return dep


def scoped_facility_ids(db: Session, user: AppUser) -> set[uuid.UUID] | None:
    """Facilities whose inventory detail the user may read/write. None = all facilities."""
    if user.role in ("network_admin", "viewer", "procurement_officer"):
        return None
    if user.role == "district_admin":
        rows = db.scalars(select(Facility.id).where(Facility.district.in_(user.district_scope or []))).all()
        return set(rows)
    return {user.facility_id} if user.facility_id else set()


def assert_facility_access(db: Session, user: AppUser, *facility_ids: uuid.UUID) -> None:
    scope = scoped_facility_ids(db, user)
    if scope is None:
        return
    if any(fid not in scope for fid in facility_ids):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Facility is outside your access scope")


# ponytail: in-process sliding-window limiter; move to Redis if running multiple API workers.
_hits: dict[str, deque] = defaultdict(deque)


def rate_limit(key: str, limit: int, window_s: int = 60) -> None:
    now = time.monotonic()
    q = _hits[key]
    while q and now - q[0] > window_s:
        q.popleft()
    if len(q) >= limit:
        raise HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, "Too many attempts, try again shortly")
    q.append(now)
