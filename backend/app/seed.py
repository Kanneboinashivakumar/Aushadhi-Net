"""Deterministic synthetic demo data. Every record is provenance-tagged `synthetic_demo`.

Usage: python -m app.seed --reset [--anchor-date YYYY-MM-DD]
Same anchor date + same code => identical quantities (RNG seeded with 42).
"""

import argparse
import random
from datetime import UTC, date, datetime, time, timedelta

import numpy as np
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db import Base, SessionLocal, engine
from app.models import (
    AppUser,
    ConsumptionDaily,
    Facility,
    InventorySnapshot,
    Medicine,
    MedicineBatch,
    PurchaseOrder,
    PurchaseOrderItem,
    StockTransaction,
    Supplier,
    SupplierQuote,
)
from app.security import hash_password
from app.services.alerts import sync_alerts

DEMO_PASSWORD = "AushadhiDemo#2026"

# Synthetic demo coordinates near Telangana district towns (not verified facility locations).
FACILITIES = [
    ("HYD-DH", "Hyderabad District Hospital", "district_hospital", "Hyderabad", 17.3850, 78.4867, 400, True),
    ("MDC-CHC", "Medchal CHC", "chc", "Medchal-Malkajgiri", 17.6297, 78.4814, 60, True),
    ("SMS-CHC", "Shamshabad CHC", "chc", "Rangareddy", 17.2603, 78.3969, 50, True),
    ("SGR-DH", "Sangareddy District Hospital", "district_hospital", "Sangareddy", 17.6140, 78.0816, 250, True),
    ("VKB-CHC", "Vikarabad CHC", "chc", "Vikarabad", 17.3381, 77.9044, 50, True),
    ("SDP-DH", "Siddipet District Hospital", "district_hospital", "Siddipet", 18.1018, 78.8520, 300, True),
    ("BNG-CHC", "Bhongir CHC", "chc", "Yadadri Bhuvanagiri", 17.5106, 78.8889, 50, True),
    ("MDK-PHC", "Medak PHC", "phc", "Medak", 18.0453, 78.2608, 10, False),
    ("NLG-DH", "Nalgonda District Hospital", "district_hospital", "Nalgonda", 17.0575, 79.2671, 300, True),
    ("HNK-CHC", "Hanamkonda CHC", "chc", "Hanamkonda", 18.0072, 79.5584, 60, True),
]
SCALE = {"district_hospital": 1.0, "chc": 0.5, "phc": 0.25}

# code, name, strength, form, category, VEN, storage, unit cost (INR), MOQ, base daily demand at a district hospital
MEDICINES = [
    ("PCM500", "Paracetamol", "500 mg", "Tablet", "Analgesic", "essential", "room_temperature", 0.5, 1000, 120),
    ("AMX500", "Amoxicillin", "500 mg", "Capsule", "Antibiotic", "vital", "room_temperature", 2.0, 500, 60),
    ("MET500", "Metformin", "500 mg", "Tablet", "Antidiabetic", "essential", "room_temperature", 0.8, 1000, 80),
    ("AML5", "Amlodipine", "5 mg", "Tablet", "Antihypertensive", "essential", "room_temperature", 0.6, 1000, 50),
    ("OMZ20", "Omeprazole", "20 mg", "Capsule", "Gastrointestinal", "essential", "room_temperature", 0.9, 500, 45),
    ("CTX1G", "Ceftriaxone", "1 g", "Injection", "Antibiotic", "vital", "room_temperature", 28, 100, 12),
    ("SAL100", "Salbutamol Inhaler", "100 mcg", "Inhaler", "Respiratory", "vital", "room_temperature", 120, 50, 4),
    ("INS40", "Insulin (Human)", "40 IU/ml", "Injection", "Antidiabetic", "vital", "cold_chain", 160, 50, 5),
    ("ORS", "Oral Rehydration Salts", "20.5 g", "Sachet", "Rehydration", "vital", "room_temperature", 6, 500, 40),
    ("ZNC20", "Zinc", "20 mg", "Tablet", "Rehydration", "essential", "room_temperature", 1.0, 500, 30),
    (
        "IFA",
        "Iron + Folic Acid",
        "100 mg + 0.5 mg",
        "Tablet",
        "Nutrition",
        "essential",
        "room_temperature",
        0.4,
        1000,
        90,
    ),
    ("OXY10", "Oxytocin", "10 IU", "Injection", "Obstetric", "vital", "cold_chain", 18, 100, 3),
    ("MGS50", "Magnesium Sulphate", "50%", "Injection", "Obstetric", "vital", "room_temperature", 25, 100, 2),
    ("ATV10", "Atorvastatin", "10 mg", "Tablet", "Cardiovascular", "essential", "room_temperature", 1.5, 500, 30),
    ("ASP75", "Aspirin", "75 mg", "Tablet", "Cardiovascular", "essential", "room_temperature", 0.3, 1000, 35),
    ("CPM4", "Chlorpheniramine", "4 mg", "Tablet", "Antihistamine", "non_essential", "room_temperature", 0.2, 1000, 20),
    ("DIC50", "Diclofenac", "50 mg", "Tablet", "Analgesic", "non_essential", "room_temperature", 0.4, 1000, 40),
    ("AZI500", "Azithromycin", "500 mg", "Tablet", "Antibiotic", "essential", "room_temperature", 6, 200, 20),
    ("CIP500", "Ciprofloxacin", "500 mg", "Tablet", "Antibiotic", "essential", "room_temperature", 2.5, 500, 25),
    ("MTZ400", "Metronidazole", "400 mg", "Tablet", "Antibiotic", "essential", "room_temperature", 0.8, 500, 30),
    ("ENA5", "Enalapril", "5 mg", "Tablet", "Antihypertensive", "essential", "room_temperature", 0.7, 1000, 25),
    ("GLB5", "Glibenclamide", "5 mg", "Tablet", "Antidiabetic", "essential", "room_temperature", 0.3, 1000, 20),
    ("RL500", "Ringer Lactate", "500 ml", "IV Fluid", "IV Fluids", "vital", "room_temperature", 35, 100, 15),
    ("NS500", "Normal Saline 0.9%", "500 ml", "IV Fluid", "IV Fluids", "vital", "room_temperature", 30, 100, 18),
    ("ADR1", "Adrenaline", "1 mg/ml", "Injection", "Emergency", "vital", "room_temperature", 15, 50, 1),
    ("HEPB", "Hepatitis B Vaccine", "10 mcg", "Vial", "Vaccine", "vital", "cold_chain", 60, 50, 3),
    ("TT05", "Tetanus Toxoid", "0.5 ml", "Vial", "Vaccine", "vital", "cold_chain", 12, 100, 4),
    ("ALB400", "Albendazole", "400 mg", "Tablet", "Anthelmintic", "essential", "room_temperature", 1.2, 500, 15),
    ("CTZ10", "Cetirizine", "10 mg", "Tablet", "Antihistamine", "non_essential", "room_temperature", 0.3, 1000, 25),
    ("PRD10", "Prednisolone", "10 mg", "Tablet", "Corticosteroid", "essential", "room_temperature", 0.6, 500, 15),
]

SUPPLIERS = [
    ("SUP-TSMSIDC", "TS Medical Services Depot (demo)", 6, 0.93, 0.95),
    ("SUP-DECCAN", "Deccan Pharma Distributors (demo)", 4, 0.84, 0.90),
    ("SUP-GODAVARI", "Godavari Healthcare Supply (demo)", 9, 0.96, 0.97),
    ("SUP-KRISHNA", "Krishna Generics (demo)", 5, 0.78, 0.86),
    ("SUP-CHARMINAR", "Charminar Medical Agencies (demo)", 7, 0.88, 0.92),
]

# Deliberate demo situations: (facility, medicine) -> days of stock to seed.
SHORT = {
    ("HYD-DH", "PCM500"): 4,
    ("MDC-CHC", "AMX500"): 3,
    ("VKB-CHC", "INS40"): 2,
    ("BNG-CHC", "ORS"): 5,
    ("SGR-DH", "CTX1G"): 3,
    ("NLG-DH", "OMZ20"): 6,
    ("HNK-CHC", "RL500"): 4,
    ("SMS-CHC", "OXY10"): 3,
}
SURPLUS = {
    ("SDP-DH", "PCM500"): 95,
    ("SGR-DH", "AMX500"): 100,
    ("HYD-DH", "INS40"): 80,
    ("MDC-CHC", "ORS"): 90,
    ("HYD-DH", "CTX1G"): 90,
    ("SDP-DH", "OMZ20"): 100,
    ("NLG-DH", "RL500"): 85,
    ("HYD-DH", "OXY10"): 90,
    ("BNG-CHC", "AMX500"): 70,
}
SURGE = {("HYD-DH", "PCM500"), ("MDC-CHC", "AMX500"), ("BNG-CHC", "ORS"), ("HNK-CHC", "RL500")}


def reset(db: Session) -> None:
    for t in reversed(Base.metadata.sorted_tables):
        db.execute(t.delete())
    db.commit()


def seed(db: Session, anchor: date) -> None:
    rnd = random.Random(42)
    rng = np.random.default_rng(42)
    now = datetime.combine(anchor, time(9, 0), tzinfo=UTC)

    facs = {
        c: Facility(
            code=c, name=n, facility_type=t, district=d, latitude=la, longitude=lo, bed_capacity=b, has_cold_chain=cc
        )
        for c, n, t, d, la, lo, b, cc in FACILITIES
    }
    meds = {
        m[0]: Medicine(
            code=m[0],
            name=m[1],
            strength=m[2],
            dosage_form=m[3],
            category=m[4],
            ven_class=m[5],
            storage_requirement=m[6],
            unit_cost=m[7],
            min_order_qty=m[8],
        )
        for m in MEDICINES
    }
    base = {m[0]: m[9] for m in MEDICINES}
    sups = [
        Supplier(
            code=c,
            name=n,
            average_lead_time_days=lt,
            on_time_delivery_rate=ot,
            quality_score=q,
            contact_email=f"orders@{c.lower()}.example",
        )
        for c, n, lt, ot, q in SUPPLIERS
    ]
    db.add_all([*facs.values(), *meds.values(), *sups])
    db.flush()

    for m in meds.values():
        quoted = rnd.sample(sups, 3)
        for s in quoted:
            db.add(
                SupplierQuote(
                    supplier_id=s.id,
                    medicine_id=m.id,
                    unit_price=round(float(m.unit_cost) * rnd.uniform(0.9, 1.25), 2),
                    lead_time_days=max(2, int(float(s.average_lead_time_days) + rnd.randint(-1, 2))),
                    min_order_qty=m.min_order_qty,
                    valid_until=anchor + timedelta(days=90),
                )
            )

    days = [anchor - timedelta(days=89 - i) for i in range(90)]
    for fc, f in facs.items():
        for mc, m in meds.items():
            rate = base[mc] * SCALE[f.facility_type] * rnd.uniform(0.75, 1.25)
            series = []
            for i, d in enumerate(days):
                mult = 0.65 if d.weekday() == 6 else 1.0
                if (fc, mc) in SURGE and i >= 69:  # last 3 weeks: synthetic seasonal surge
                    mult *= 1.45
                q = int(rng.poisson(rate * mult))
                series.append(q)
                db.add(ConsumptionDaily(facility_id=f.id, medicine_id=m.id, consumption_date=d, quantity=q))
            recent = sum(series[-28:]) / 28 or 1
            dos = SHORT.get((fc, mc)) or SURPLUS.get((fc, mc)) or rnd.choice([18, 22, 26, 30, 35, 40, 48, 60, 12])
            target = max(int(recent * dos), 0)
            n_batches = 1 if target < 50 else rnd.choice([2, 2, 3])
            parts = [target // n_batches] * n_batches
            parts[0] += target - sum(parts)
            for bi, avail in enumerate(parts):
                exp = anchor + timedelta(days=rnd.randint(70, 540))
                received = avail + int(avail * rnd.uniform(0.2, 1.0)) + 10
                rec_at = now - timedelta(days=rnd.randint(30, 120))
                b = MedicineBatch(
                    facility_id=f.id,
                    medicine_id=m.id,
                    supplier_id=rnd.choice(sups).id,
                    batch_number=f"{mc}-{fc[:3]}-{24 + bi:02d}{rnd.randint(100, 999)}",
                    received_quantity=received,
                    available_quantity=avail,
                    manufactured_on=exp - timedelta(days=720),
                    expires_on=exp,
                    received_at=rec_at,
                )
                db.add(b)
                db.flush()
                db.add(
                    StockTransaction(
                        facility_id=f.id,
                        medicine_id=m.id,
                        batch_id=b.id,
                        transaction_type="receipt",
                        quantity_delta=received,
                        reference_type="seed_receipt",
                        reason="Opening receipt (synthetic demo)",
                        occurred_at=rec_at,
                    )
                )
                db.add(
                    StockTransaction(
                        facility_id=f.id,
                        medicine_id=m.id,
                        batch_id=b.id,
                        transaction_type="issue",
                        quantity_delta=-(received - avail),
                        reason="Aggregated historical issues (synthetic demo)",
                        occurred_at=now - timedelta(days=7),
                    )
                )
            snap_at = now - (timedelta(days=6) if fc == "MDK-PHC" else timedelta(hours=20))
            db.add(
                InventorySnapshot(
                    facility_id=f.id,
                    medicine_id=m.id,
                    snapshot_quantity=target,
                    recorded_at=snap_at,
                    source="synthetic_physical_count",
                )
            )
    db.flush()

    def batch_of(fc, mc) -> MedicineBatch:
        return db.scalars(
            select(MedicineBatch)
            .where(MedicineBatch.facility_id == facs[fc].id, MedicineBatch.medicine_id == meds[mc].id)
            .order_by(MedicineBatch.batch_number)
        ).first()

    # --- Deliberate defects / states for the demo -------------------------------------------------
    def extra_batch(fc, mc, qty, expires_on, **kw):
        b = MedicineBatch(
            facility_id=facs[fc].id,
            medicine_id=meds[mc].id,
            batch_number=f"{mc}-{fc[:3]}-X{qty}",
            received_quantity=qty,
            available_quantity=qty,
            expires_on=expires_on,
            received_at=now - timedelta(days=200),
            supplier_id=sups[1].id,
            **kw,
        )
        db.add(b)
        db.flush()
        db.add(
            StockTransaction(
                facility_id=facs[fc].id,
                medicine_id=meds[mc].id,
                batch_id=b.id,
                transaction_type="receipt",
                quantity_delta=qty,
                reference_type="seed_receipt",
                reason="Opening receipt (synthetic demo)",
                occurred_at=now - timedelta(days=200),
            )
        )
        snap = db.scalar(
            select(InventorySnapshot).where(
                InventorySnapshot.facility_id == facs[fc].id, InventorySnapshot.medicine_id == meds[mc].id
            )
        )
        snap.snapshot_quantity += qty

    extra_batch("SGR-DH", "AMX500", 240, anchor - timedelta(days=5))  # expired
    extra_batch("HYD-DH", "CTX1G", 60, anchor + timedelta(days=200), quarantine_status="quarantined")
    extra_batch("NLG-DH", "AZI500", 150, anchor + timedelta(days=300), quarantine_status="recalled")
    extra_batch("HYD-DH", "INS40", 30, anchor + timedelta(days=150), storage_status="excursion")
    extra_batch("SDP-DH", "PCM500", 900, anchor + timedelta(days=24))  # near expiry, but consumed in time (FEFO)
    extra_batch("MDC-CHC", "ORS", 300, anchor + timedelta(days=20))  # near expiry
    # Slow-moving overstock: ~440 units will expire unused at ~21/day -> expiry-rescue candidate.
    extra_batch("BNG-CHC", "AMX500", 1400, anchor + timedelta(days=45))

    # Physical count 40% above ledger at Vikarabad insulin -> reconciliation variance.
    snap = db.scalar(
        select(InventorySnapshot).where(
            InventorySnapshot.facility_id == facs["VKB-CHC"].id, InventorySnapshot.medicine_id == meds["INS40"].id
        )
    )
    snap.snapshot_quantity = int(snap.snapshot_quantity * 1.4) + 5
    # Duplicate receipt row at Nalgonda omeprazole (ledger no longer matches batches).
    b = batch_of("NLG-DH", "OMZ20")
    dup = db.scalar(
        select(StockTransaction).where(
            StockTransaction.batch_id == b.id, StockTransaction.transaction_type == "receipt"
        )
    )
    db.add(
        StockTransaction(
            facility_id=dup.facility_id,
            medicine_id=dup.medicine_id,
            batch_id=dup.batch_id,
            transaction_type="receipt",
            quantity_delta=dup.quantity_delta,
            reference_type="seed_receipt",
            reason=dup.reason,
            occurred_at=dup.occurred_at,
        )
    )
    # Unexplained adjustment at Bhongir ORS.
    b = batch_of("BNG-CHC", "ORS")
    take = min(20, b.available_quantity)
    b.available_quantity -= take
    db.add(
        StockTransaction(
            facility_id=b.facility_id,
            medicine_id=b.medicine_id,
            batch_id=b.id,
            transaction_type="adjustment",
            quantity_delta=-take,
            reason=None,
            occurred_at=now - timedelta(hours=30),
        )
    )

    # Existing purchase orders (pipeline + history).
    po = PurchaseOrder(
        po_number="PO-DEMO-0001",
        supplier_id=sups[0].id,
        facility_id=facs["NLG-DH"].id,
        status="ordered",
        expected_delivery_date=anchor + timedelta(days=4),
        total_amount=800.0,
    )
    po.items = [PurchaseOrderItem(medicine_id=meds["MET500"].id, quantity=1000, unit_price=0.8)]
    db.add(po)

    users = [
        ("admin@demo.aushadhi.net", "Asha Rao", "network_admin", None, []),
        (
            "district@demo.aushadhi.net",
            "Ravi Teja",
            "district_admin",
            None,
            ["Hyderabad", "Rangareddy", "Medchal-Malkajgiri", "Sangareddy", "Vikarabad"],
        ),
        ("manager.sangareddy@demo.aushadhi.net", "Lakshmi Devi", "facility_manager", "SGR-DH", []),
        ("pharmacist.hyderabad@demo.aushadhi.net", "Imran Khan", "inventory_officer", "HYD-DH", []),
        ("procurement@demo.aushadhi.net", "Priya Nair", "procurement_officer", None, []),
        ("auditor@demo.aushadhi.net", "Suresh Babu", "viewer", None, []),
    ]
    pw = hash_password(DEMO_PASSWORD)
    for email, name, role, fc, scope in users:
        db.add(
            AppUser(
                email=email,
                display_name=name,
                password_hash=pw,
                role=role,
                facility_id=facs[fc].id if fc else None,
                district_scope=scope,
                is_demo=True,
            )
        )
    db.commit()
    sync_alerts(db)
    db.commit()


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--reset", action="store_true", help="delete all rows first")
    ap.add_argument("--anchor-date", type=date.fromisoformat, default=datetime.now(UTC).date())
    ap.add_argument("--create-tables", action="store_true", help="create tables without Alembic (SQLite dev)")
    a = ap.parse_args()
    if a.create_tables:
        Base.metadata.create_all(engine)
    with SessionLocal() as db:
        if a.reset:
            reset(db)
        elif db.scalar(select(Facility.id).limit(1)):
            print("Database already seeded; use --reset to reseed.")
            return
        seed(db, a.anchor_date)
    print(f"Seeded synthetic demo data (anchor {a.anchor_date}). Demo password: {DEMO_PASSWORD}")


if __name__ == "__main__":
    main()
