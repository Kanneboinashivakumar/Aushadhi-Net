"""ORM models. Mirrors database/schema.sql with the extra columns the workflow needs
(idempotency keys, auth fields, quotes, invitations, settings)."""

import uuid
from datetime import UTC, date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.config import get_settings
from app.db import Base, JSONType


def utcnow() -> datetime:
    return datetime.now(UTC)


def local_today() -> date:
    """Today's date in the network's business timezone (a batch expires at local midnight, not UTC)."""
    return datetime.now(ZoneInfo(get_settings().timezone)).date()


def as_utc(dt: datetime | None) -> datetime | None:
    """SQLite drops tzinfo; Postgres keeps it. Normalise to aware UTC."""
    if dt is None:
        return None
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def _id() -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, primary_key=True, default=uuid.uuid4)


TS = DateTime(timezone=True)


class Facility(Base):
    __tablename__ = "facilities"
    id: Mapped[uuid.UUID] = _id()
    code: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    facility_type: Mapped[str] = mapped_column(String(32))
    district: Mapped[str] = mapped_column(String(100), index=True)
    state: Mapped[str] = mapped_column(String(100), default="Telangana")
    latitude: Mapped[float] = mapped_column(Float)
    longitude: Mapped[float] = mapped_column(Float)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    bed_capacity: Mapped[int | None] = mapped_column(Integer)
    has_cold_chain: Mapped[bool] = mapped_column(Boolean, default=True)
    data_source: Mapped[str] = mapped_column(String(40), default="synthetic_demo")
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(TS, default=utcnow, onupdate=utcnow)
    __table_args__ = (
        CheckConstraint("facility_type IN ('district_hospital','chc','phc','warehouse')"),
        CheckConstraint("latitude BETWEEN -90 AND 90"),
        CheckConstraint("longitude BETWEEN -180 AND 180"),
    )


class Medicine(Base):
    __tablename__ = "medicines"
    id: Mapped[uuid.UUID] = _id()
    code: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    strength: Mapped[str | None] = mapped_column(String(60))
    dosage_form: Mapped[str | None] = mapped_column(String(60))
    category: Mapped[str | None] = mapped_column(String(60))
    ven_class: Mapped[str] = mapped_column(String(20))
    storage_requirement: Mapped[str] = mapped_column(String(30), default="room_temperature")
    unit_cost: Mapped[float] = mapped_column(Numeric(12, 2), default=1)
    min_order_qty: Mapped[int] = mapped_column(Integer, default=100)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    __table_args__ = (CheckConstraint("ven_class IN ('vital','essential','non_essential')"),)

    @property
    def label(self) -> str:
        return f"{self.name} {self.strength or ''}".strip()


class Supplier(Base):
    __tablename__ = "suppliers"
    id: Mapped[uuid.UUID] = _id()
    code: Mapped[str] = mapped_column(String(32), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    contact_email: Mapped[str | None] = mapped_column(String(200))
    average_lead_time_days: Mapped[float] = mapped_column(Numeric(8, 2))
    on_time_delivery_rate: Mapped[float] = mapped_column(Numeric(5, 2))  # 0..1
    quality_score: Mapped[float] = mapped_column(Numeric(5, 2))  # 0..1
    data_source: Mapped[str] = mapped_column(String(40), default="synthetic_demo")
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)


class SupplierQuote(Base):
    __tablename__ = "supplier_quotes"
    id: Mapped[uuid.UUID] = _id()
    supplier_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("suppliers.id"))
    medicine_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("medicines.id"))
    unit_price: Mapped[float] = mapped_column(Numeric(12, 2))
    lead_time_days: Mapped[int] = mapped_column(Integer)
    min_order_qty: Mapped[int] = mapped_column(Integer, default=100)
    valid_until: Mapped[date] = mapped_column(Date)
    __table_args__ = (UniqueConstraint("supplier_id", "medicine_id"),)


class MedicineBatch(Base):
    __tablename__ = "medicine_batches"
    id: Mapped[uuid.UUID] = _id()
    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id"))
    medicine_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("medicines.id"))
    supplier_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("suppliers.id"))
    batch_number: Mapped[str] = mapped_column(String(60))
    received_quantity: Mapped[int] = mapped_column(Integer)
    available_quantity: Mapped[int] = mapped_column(Integer)
    manufactured_on: Mapped[date | None] = mapped_column(Date)
    expires_on: Mapped[date] = mapped_column(Date)
    quarantine_status: Mapped[str] = mapped_column(String(20), default="clear")
    storage_status: Mapped[str] = mapped_column(String(20), default="valid")
    received_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    __table_args__ = (
        UniqueConstraint("facility_id", "medicine_id", "batch_number"),
        CheckConstraint("received_quantity >= 0"),
        CheckConstraint("available_quantity >= 0"),
        CheckConstraint("quarantine_status IN ('clear','quarantined','recalled')"),
        CheckConstraint("storage_status IN ('valid','excursion','unknown')"),
        Index("idx_batches_facility_medicine_expiry", "facility_id", "medicine_id", "expires_on"),
    )


class StockTransaction(Base):
    """Signed ledger. Convention: positive = units into the facility, negative = out."""

    __tablename__ = "stock_transactions"
    id: Mapped[uuid.UUID] = _id()
    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id"))
    medicine_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("medicines.id"))
    batch_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("medicine_batches.id"))
    transaction_type: Mapped[str] = mapped_column(String(20))
    quantity_delta: Mapped[int] = mapped_column(Integer)
    reference_type: Mapped[str | None] = mapped_column(String(40))
    reference_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    idempotency_key: Mapped[str | None] = mapped_column(String(100), unique=True)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    reason: Mapped[str | None] = mapped_column(Text)
    occurred_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    __table_args__ = (
        CheckConstraint(
            "transaction_type IN ('receipt','issue','transfer_out','transfer_in','adjustment',"
            "'quarantine','release','recall')"
        ),
        Index("idx_transactions_facility_medicine_time", "facility_id", "medicine_id", "occurred_at"),
    )


class ConsumptionDaily(Base):
    __tablename__ = "consumption_daily"
    id: Mapped[uuid.UUID] = _id()
    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id"))
    medicine_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("medicines.id"))
    consumption_date: Mapped[date] = mapped_column(Date)
    quantity: Mapped[int] = mapped_column(Integer)
    data_source: Mapped[str] = mapped_column(String(40), default="synthetic_demo")
    __table_args__ = (
        UniqueConstraint("facility_id", "medicine_id", "consumption_date"),
        CheckConstraint("quantity >= 0"),
        Index("idx_consumption_facility_medicine_date", "facility_id", "medicine_id", "consumption_date"),
    )


class InventorySnapshot(Base):
    __tablename__ = "inventory_snapshots"
    id: Mapped[uuid.UUID] = _id()
    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id"))
    medicine_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("medicines.id"))
    snapshot_quantity: Mapped[int] = mapped_column(Integer)
    recorded_at: Mapped[datetime] = mapped_column(TS)
    source: Mapped[str] = mapped_column(String(40))
    verified_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    __table_args__ = (
        UniqueConstraint("facility_id", "medicine_id", "recorded_at"),
        CheckConstraint("snapshot_quantity >= 0"),
    )


class Forecast(Base):
    __tablename__ = "forecasts"
    id: Mapped[uuid.UUID] = _id()
    facility_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("facilities.id"))  # None = network
    medicine_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("medicines.id"))
    horizon_days: Mapped[int] = mapped_column(Integer)
    model_name: Mapped[str] = mapped_column(String(60))
    model_version: Mapped[str] = mapped_column(String(20))
    generated_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    input_freshness_at: Mapped[datetime | None] = mapped_column(TS)
    mae: Mapped[float | None] = mapped_column(Numeric(12, 4))
    wape: Mapped[float | None] = mapped_column(Numeric(8, 4))
    bias: Mapped[float | None] = mapped_column(Numeric(8, 4))
    prediction_json: Mapped[dict] = mapped_column(JSONType)
    assumptions: Mapped[dict] = mapped_column(JSONType, default=dict)
    data_source: Mapped[str] = mapped_column(String(40), default="synthetic_demo")


class Alert(Base):
    __tablename__ = "alerts"
    id: Mapped[uuid.UUID] = _id()
    facility_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("facilities.id"))
    medicine_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("medicines.id"))
    alert_type: Mapped[str] = mapped_column(String(40))
    severity: Mapped[str] = mapped_column(String(10))
    status: Mapped[str] = mapped_column(String(15), default="open")
    title: Mapped[str] = mapped_column(String(300))
    explanation: Mapped[dict] = mapped_column(JSONType, default=dict)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    resolved_at: Mapped[datetime | None] = mapped_column(TS)
    __table_args__ = (
        CheckConstraint("severity IN ('low','medium','high','critical')"),
        CheckConstraint("status IN ('open','acknowledged','resolved')"),
        Index("idx_alerts_status_severity", "status", "severity", "created_at"),
    )


class TransferProposal(Base):
    __tablename__ = "transfer_proposals"
    id: Mapped[uuid.UUID] = _id()
    medicine_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("medicines.id"))
    source_facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id"))
    destination_facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id"))
    proposed_quantity: Mapped[int] = mapped_column(Integer)
    approved_quantity: Mapped[int | None] = mapped_column(Integer)
    received_quantity: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(15), default="proposed", index=True)
    priority: Mapped[str] = mapped_column(String(10), default="medium")
    requires_verification: Mapped[bool] = mapped_column(Boolean, default=False)
    constraints_json: Mapped[dict] = mapped_column(JSONType, default=dict)
    rationale: Mapped[dict] = mapped_column(JSONType, default=dict)
    idempotency_key: Mapped[str | None] = mapped_column(String(100), unique=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    approved_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    approved_at: Mapped[datetime | None] = mapped_column(TS)
    dispatched_at: Mapped[datetime | None] = mapped_column(TS)
    received_at: Mapped[datetime | None] = mapped_column(TS)
    medicine: Mapped[Medicine] = relationship(lazy="joined")
    source: Mapped[Facility] = relationship(foreign_keys=[source_facility_id], lazy="joined")
    destination: Mapped[Facility] = relationship(foreign_keys=[destination_facility_id], lazy="joined")
    __table_args__ = (
        CheckConstraint("proposed_quantity > 0"),
        CheckConstraint("source_facility_id <> destination_facility_id"),
        CheckConstraint(
            "status IN ('proposed','approved','rejected','dispatched','in_transit','received','cancelled')"
        ),
    )


class TransferBatch(Base):
    __tablename__ = "transfer_batches"
    id: Mapped[uuid.UUID] = _id()
    transfer_proposal_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("transfer_proposals.id"))
    batch_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("medicine_batches.id"))
    quantity: Mapped[int] = mapped_column(Integer)
    __table_args__ = (CheckConstraint("quantity > 0"),)


class PurchaseOrder(Base):
    __tablename__ = "purchase_orders"
    id: Mapped[uuid.UUID] = _id()
    po_number: Mapped[str] = mapped_column(String(40), unique=True)
    supplier_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("suppliers.id"))
    facility_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("facilities.id"))
    status: Mapped[str] = mapped_column(String(20), default="draft", index=True)
    total_amount: Mapped[float | None] = mapped_column(Numeric(14, 2))
    expected_delivery_date: Mapped[date | None] = mapped_column(Date)
    idempotency_key: Mapped[str | None] = mapped_column(String(100), unique=True)
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    approved_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    supplier: Mapped[Supplier] = relationship(lazy="joined")
    facility: Mapped[Facility] = relationship(lazy="joined")
    items: Mapped[list["PurchaseOrderItem"]] = relationship(lazy="selectin", cascade="all, delete-orphan")
    __table_args__ = (
        CheckConstraint(
            "status IN ('draft','pending_approval','approved','ordered','partially_received','received','cancelled')"
        ),
    )


class PurchaseOrderItem(Base):
    __tablename__ = "purchase_order_items"
    id: Mapped[uuid.UUID] = _id()
    purchase_order_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("purchase_orders.id", ondelete="CASCADE"))
    medicine_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("medicines.id"))
    quantity: Mapped[int] = mapped_column(Integer)
    unit_price: Mapped[float] = mapped_column(Numeric(12, 2))
    medicine: Mapped[Medicine] = relationship(lazy="joined")
    __table_args__ = (CheckConstraint("quantity > 0"), CheckConstraint("unit_price >= 0"))


class CrisisSimulation(Base):
    __tablename__ = "crisis_simulations"
    id: Mapped[uuid.UUID] = _id()
    name: Mapped[str] = mapped_column(String(200))
    scenario_type: Mapped[str] = mapped_column(String(40))
    parameters: Mapped[dict] = mapped_column(JSONType)
    random_seed: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(12), default="queued")
    results: Mapped[dict | None] = mapped_column(JSONType)
    assumptions: Mapped[dict] = mapped_column(JSONType, default=dict)
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    completed_at: Mapped[datetime | None] = mapped_column(TS)


ROLES = ("network_admin", "district_admin", "facility_manager", "inventory_officer", "procurement_officer", "viewer")


class AppUser(Base):
    __tablename__ = "app_users"
    id: Mapped[uuid.UUID] = _id()
    email: Mapped[str] = mapped_column(String(200), unique=True)
    display_name: Mapped[str] = mapped_column(String(200))
    password_hash: Mapped[str] = mapped_column(String(300))
    role: Mapped[str] = mapped_column(String(30))
    facility_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("facilities.id"))
    district_scope: Mapped[list] = mapped_column(JSONType, default=list)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    last_login_at: Mapped[datetime | None] = mapped_column(TS)
    facility: Mapped[Facility | None] = relationship(lazy="joined")
    __table_args__ = (CheckConstraint(f"role IN {ROLES}"),)


class Invitation(Base):
    __tablename__ = "invitations"
    id: Mapped[uuid.UUID] = _id()
    code: Mapped[str] = mapped_column(String(64), unique=True)
    email: Mapped[str] = mapped_column(String(200))
    role: Mapped[str] = mapped_column(String(30))
    facility_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("facilities.id"))
    district_scope: Mapped[list] = mapped_column(JSONType, default=list)
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    created_at: Mapped[datetime] = mapped_column(TS, default=utcnow)
    used_at: Mapped[datetime | None] = mapped_column(TS)


class AuditEvent(Base):
    __tablename__ = "audit_events"
    id: Mapped[uuid.UUID] = _id()
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, index=True)
    action: Mapped[str] = mapped_column(String(60))
    entity_type: Mapped[str] = mapped_column(String(40))
    entity_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    facility_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    before_state: Mapped[dict | None] = mapped_column(JSONType)
    after_state: Mapped[dict | None] = mapped_column(JSONType)
    reason: Mapped[str | None] = mapped_column(Text)
    request_id: Mapped[str | None] = mapped_column(String(64))
    occurred_at: Mapped[datetime] = mapped_column(TS, default=utcnow, index=True)


class NetworkEvent(Base):
    __tablename__ = "network_events"
    id: Mapped[uuid.UUID] = _id()
    event_type: Mapped[str] = mapped_column(String(40))
    entity_type: Mapped[str] = mapped_column(String(40))
    entity_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    facility_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("facilities.id"))
    version: Mapped[int] = mapped_column(Integer, default=1)
    payload: Mapped[dict] = mapped_column(JSONType)
    source: Mapped[str] = mapped_column(String(30))
    occurred_at: Mapped[datetime] = mapped_column(TS, default=utcnow, index=True)


class AppSetting(Base):
    __tablename__ = "app_settings"
    key: Mapped[str] = mapped_column(String(60), primary_key=True)
    value: Mapped[dict] = mapped_column(JSONType)
    updated_at: Mapped[datetime] = mapped_column(TS, default=utcnow, onupdate=utcnow)
