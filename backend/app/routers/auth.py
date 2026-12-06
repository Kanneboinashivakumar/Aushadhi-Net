from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.db import get_db
from app.events import audit
from app.models import AppUser, Invitation, utcnow
from app.security import (
    COOKIE_NAME,
    PERMISSIONS,
    SELF_SERVICE_ROLES,
    create_token,
    current_user,
    hash_password,
    rate_limit,
    verify_password,
)

router = APIRouter(prefix="/auth", tags=["auth"])


class LoginIn(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=200)


class SignupIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: EmailStr
    password: str = Field(min_length=10, max_length=200)
    requested_role: str = "viewer"
    invite_code: str | None = Field(default=None, max_length=64)
    accept_terms: bool

    @field_validator("password")
    @classmethod
    def strong(cls, v: str) -> str:
        if not (any(c.isdigit() for c in v) and any(c.isalpha() for c in v)):
            raise ValueError("Password must contain letters and numbers")
        return v


class DemoIn(BaseModel):
    role: str = "network_admin"


def user_out(u: AppUser) -> dict:
    return {
        "id": str(u.id),
        "email": u.email,
        "display_name": u.display_name,
        "role": u.role,
        "facility": {"id": str(u.facility.id), "name": u.facility.name} if u.facility else None,
        "district_scope": u.district_scope or [],
        "is_demo": u.is_demo,
        "permissions": sorted(PERMISSIONS.get(u.role, set())),
    }


def _set_cookie(resp: Response, user: AppUser) -> None:
    s = get_settings()
    resp.set_cookie(
        COOKIE_NAME,
        create_token(user),
        httponly=True,
        samesite="lax",
        secure=s.cookie_secure,
        max_age=s.jwt_ttl_minutes * 60,
        path="/",
    )


@router.post("/login")
def login(body: LoginIn, request: Request, response: Response, db: Session = Depends(get_db)):
    rate_limit(f"login:{request.client.host if request.client else 'x'}", 10)
    user = db.scalar(select(AppUser).where(func.lower(AppUser.email) == body.email.lower()))
    if not user or not verify_password(body.password, user.password_hash):
        raise HTTPException(401, "Invalid email or password")
    if not user.is_active:
        raise HTTPException(403, "Account pending activation by an administrator")
    user.last_login_at = utcnow()
    audit(db, user, "auth.login", "user", user.id)
    db.commit()
    _set_cookie(response, user)
    return user_out(user)


@router.get("/demo-accounts")
def demo_accounts(db: Session = Depends(get_db)):
    if not get_settings().demo_mode:
        return []
    return [
        {
            "role": u.role,
            "display_name": u.display_name,
            "email": u.email,
            "facility": u.facility.name if u.facility else None,
        }
        for u in db.scalars(select(AppUser).where(AppUser.is_demo, AppUser.is_active).order_by(AppUser.email))
    ]


@router.post("/demo")
def demo_login(body: DemoIn, request: Request, response: Response, db: Session = Depends(get_db)):
    if not get_settings().demo_mode:
        raise HTTPException(404, "Demo mode disabled")
    rate_limit(f"demo:{request.client.host if request.client else 'x'}", 30)
    user = db.scalar(select(AppUser).where(AppUser.is_demo, AppUser.role == body.role, AppUser.is_active))
    if not user:
        raise HTTPException(404, "No demo account for that role")
    audit(db, user, "auth.demo_login", "user", user.id)
    db.commit()
    _set_cookie(response, user)
    return user_out(user)


@router.post("/signup", status_code=201)
def signup(body: SignupIn, request: Request, db: Session = Depends(get_db)):
    rate_limit(f"signup:{request.client.host if request.client else 'x'}", 5)
    if not body.accept_terms:
        raise HTTPException(422, "You must accept the terms")
    if db.scalar(select(AppUser.id).where(func.lower(AppUser.email) == body.email.lower())):
        raise HTTPException(409, "An account with this email already exists")
    invite = None
    if body.invite_code:
        invite = db.scalar(select(Invitation).where(Invitation.code == body.invite_code, Invitation.used_at.is_(None)))
        if not invite or invite.email.lower() != body.email.lower():
            raise HTTPException(400, "Invitation code is invalid or does not match this email")
    elif body.requested_role not in SELF_SERVICE_ROLES:
        raise HTTPException(403, "Privileged roles are invitation-only")
    user = AppUser(
        email=body.email.lower(),
        display_name=body.full_name.strip(),
        password_hash=hash_password(body.password),
        role=invite.role if invite else body.requested_role,
        facility_id=invite.facility_id if invite else None,
        district_scope=invite.district_scope if invite else [],
        is_active=bool(invite),
    )  # self-service accounts wait for admin activation
    db.add(user)
    db.flush()
    if invite:
        invite.used_at = utcnow()
    audit(db, user, "user.signup", "user", user.id, after={"role": user.role, "invited": bool(invite)})
    db.commit()
    return {"status": "active" if user.is_active else "pending_approval", "role": user.role}


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: AppUser = Depends(current_user)):
    return user_out(user)


@router.get("/ws-token")
def ws_token(user: AppUser = Depends(current_user)):
    """2-minute token to open the live stream from another domain (WebSockets can't be proxied)."""
    return {"token": create_token(user, minutes=2, scope="ws")}
