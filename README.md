<div align="center">

# 💊 AUSHADHI NET

### Medicine Supply Intelligence for Healthcare Networks

**Predict shortages before they happen. Move surplus before it expires. Keep every decision human-approved and auditable.**

<br/>

![Next.js](https://img.shields.io/badge/Next.js_15-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)
![React](https://img.shields.io/badge/React_19-20232A?style=for-the-badge&logo=react&logoColor=61DAFB)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
<br/>
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![Python](https://img.shields.io/badge/Python_3.11+-3776AB?style=for-the-badge&logo=python&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)
![SciPy](https://img.shields.io/badge/SciPy_HiGHS-8CAAE6?style=for-the-badge&logo=scipy&logoColor=white)
![Gemini](https://img.shields.io/badge/Gemini_AI-8E75B2?style=for-the-badge&logo=googlegemini&logoColor=white)
<br/>
[![CI](https://github.com/Kanneboinashivakumar/Aushadhi-Net/actions/workflows/ci.yml/badge.svg)](https://github.com/Kanneboinashivakumar/Aushadhi-Net/actions/workflows/ci.yml)
![Coverage](https://img.shields.io/badge/backend_coverage-87%25-success)
![Tests](https://img.shields.io/badge/tests-74_passing-success)

</div>

---

## Why AUSHADHI NET

> A patient needs an essential medicine. The pharmacy is out of stock. Twenty kilometres away the same medicine sits on a shelf, unused and close to expiry.

Healthcare supply chains rarely fail because medicines don't exist. They fail because **available stock is invisible, demand goes unpredicted and resources are poorly allocated**. Facilities face unexpected stockouts, avoidable expiry, late procurement and no coordination with their neighbours.

**AUSHADHI NET connects facility inventories into one intelligent network.** It verifies the data, predicts shortages before they happen and recommends safe redistribution and procurement actions. Authorised staff approve each action, and every step is tracked and audited.

<table>
<tr>
<td align="center" width="25%"><h3>🔍</h3><b>Verify</b><br/><sub>Scores whether stock data can be trusted before anyone acts on it</sub></td>
<td align="center" width="25%"><h3>📈</h3><b>Predict</b><br/><sub>Forecasts demand and how many days each medicine will last at every facility</sub></td>
<td align="center" width="25%"><h3>🔄</h3><b>Optimise</b><br/><sub>Matches surplus to shortage under hard safety constraints</sub></td>
<td align="center" width="25%"><h3>✅</h3><b>Approve & Track</b><br/><sub>Human approval, live tracking, full audit trail</sub></td>
</tr>
</table>

---

## Key capabilities

### 📊 Predictive Stockout Intelligence
Analyses consumption history and current stock to predict **which medicines will run out, where and when**.
- Four forecasting models compete on a chronological hold-out, and the best one is selected per item.
- Accuracy is reported transparently as MAE, WAPE and bias, with an 80% prediction band.
- Each position gets a risk level (critical, high, medium or low) from days of stock against lead time plus safety stock.

### ⏳ Medicine Expiry Intelligence
Tracks every batch with its expiry date to minimise avoidable wastage.
- **Projected waste:** simulates first-expiry-first-out consumption at each facility's demand rate and counts the exact units that will still be on the shelf when their batch expires, with a rupee value.
- **Expiry rescue transfers:** finds facilities that will consume those units *before* they expire, then proposes a transfer. The usual safety rules apply: donor floor, shelf life on arrival, distance, cold chain and human approval.
- FEFO (first-expiry-first-out) issuing and transfer allocation.
- Automatically blocks expired, recalled, quarantined and temperature-breached batches.
- Business dates follow the facilities' local timezone, so a batch expires at local midnight rather than UTC midnight.

### 🔄 Smart Resource Redistribution
A **mixed-integer optimiser** matches facilities with surplus to facilities facing predicted shortages. Every move must satisfy:

| Constraint | Guarantee |
|---|---|
| 🛡️ Donor protection | The donor never drops below its own lead-time demand plus safety stock |
| 🎯 Recipient need | Never sends more than the recipient actually needs |
| 📅 Shelf life | Batches must keep a minimum shelf life on arrival |
| 🚚 Transport | Distance limit; cold-chain medicines move only between cold-chain facilities |
| 🔬 Data trust | Low-confidence stock data must be physically verified first |

Each proposal lists the constraints it hit and is **re-validated at approval and again at dispatch**.

### 🛒 Intelligent Procurement Planning
Purchase recommendations based on consumption trends, available stock, expected demand and replenishment lead times.
- Reorder-point policy that accounts for stock already on order and inbound transfers.
- Rounds up to each supplier's minimum order quantity.
- Supplier ranking by on-time delivery, quality and lead time.
- Purchase-order lifecycle with **two-person approval**.

### 🤖 AI Decision Intelligence
Explains, in plain language, **why** a shortage may occur, **which facilities** are affected and **which action** would reduce the risk.
- Powered by Google Gemini, with a deterministic fallback so explanations always work.
- Cites the actual numbers behind every recommendation.
- **The AI explains. Humans decide.** It can never approve a transfer or order.

### 🧪 Crisis Digital Twin
Stress-tests the network before a crisis hits. The scenarios are demand surge, supplier delay, route disruption, cold-chain failure and recall.
- A Monte Carlo simulation compares **no action** with an **optimised response**, with P10–P90 ranges.
- Common random numbers ensure differences come from the policy, not from noise.

### 🌐 Live Network Command Centre
- An interactive map of every facility, coloured by stock health, with transfer routes.
- A real-time event stream over WebSockets with automatic reconnect and replay of missed events.
- A command dashboard, alert queue, reports with exact KPI formulas, and CSV exports.

---

## How it works

```mermaid
flowchart LR
    A[("📦 Inventory<br/>batches & ledger")] --> B{"🔍 Data<br/>confidence"}
    C[("📉 Consumption<br/>history")] --> D["📈 Forecast &<br/>risk engine"]
    B -->|trusted| D
    B -->|low confidence| V["🧾 Physical<br/>verification"]
    V --> B
    D --> E["🔄 Redistribution<br/>optimiser"]
    D --> F["🛒 Procurement<br/>planner"]
    E --> G["🤖 AI explanation"]
    F --> G
    G --> H{"👤 Human<br/>approval"}
    H -->|approved| I["🚚 Dispatch &<br/>receive"]
    H -->|rejected| J["📝 Reason logged"]
    I --> K["🌐 Live network<br/>update"]
    K --> L[("📜 Audit trail")]
    J --> L
```

### Example scenario

| Medicine X | Stock | Daily use | Outlook |
|---|---|---|---|
| Facility A | 5 units | ~1.3 | 🔴 **Runs out in ~4 days** |
| Facility B | 100 units | ~2.0 | 🟢 Surplus. Some batches **expire before use** |
| Facility C | 20 units | ~1.5 | 🟡 Adequate |

**AUSHADHI NET's response:**
1. Flags Facility A as **critical** and Facility B as a safe donor.
2. Calculates B's true surplus above its own safety stock.
3. Proposes moving B's **earliest-expiring** batches to A, fixing the shortage and preventing waste together.
4. Checks distance, shelf life on arrival and cold-chain requirements.
5. Sends the proposal, with an AI explanation, to an authorised pharmacist for approval.
6. Tracks the transfer through dispatch and receipt, updates the live map and records everything in the audit trail.

---

## System architecture

```mermaid
flowchart TB
    subgraph CLIENT["🖥️ Client: Next.js 15"]
        direction LR
        UI["App Router pages<br/>React 19 · Tailwind v4"]
        RQ["TanStack Query<br/>server-state cache"]
        LIVE["Live provider<br/>WebSocket client"]
        VIS["Leaflet maps<br/>Recharts analytics"]
    end

    subgraph SERVER["⚙️ API: FastAPI"]
        direction TB
        GW["REST /api/v1<br/>auth · RBAC · rate limit · idempotency"]
        subgraph ENGINES["Intelligence engines"]
            direction LR
            E1["Inventory truth<br/>FEFO · confidence"]
            E2["Forecasting<br/>model selection"]
            E3["Optimiser<br/>MILP · HiGHS"]
            E4["Procurement<br/>(s,S) policy"]
            E5["Crisis twin<br/>SimPy · Monte Carlo"]
            E6["AI assistant<br/>explain-only"]
        end
        BUS["Event bus<br/>persist → broadcast after commit"]
        HUB["WebSocket hub<br/>heartbeat · replay"]
    end

    DB[("🗄️ PostgreSQL<br/>SQLAlchemy 2 · Alembic")]
    LLM["✨ Google Gemini"]

    UI --> RQ --> GW
    LIVE <-->|wss| HUB
    GW --> ENGINES
    ENGINES <--> DB
    ENGINES --> BUS --> HUB
    E6 -.->|optional| LLM
```

### Engineering principles

| Principle | Implementation |
|---|---|
| **Computed, not generated** | Optimisation, statistics and simulation produce every number. AI only explains them |
| **Trust before action** | A data-confidence score gates every redistribution decision |
| **Human in the loop** | Role-based approvals, a two-person rule and constraint re-validation at every step |
| **Event-driven consistency** | Events are broadcast only after a successful database commit, and missed events replay on reconnect |
| **Safe retries** | An idempotency key on every write means a retried request never duplicates a transfer or order |
| **Performance first** | Code-split maps and charts, pre-optimised WebP images, a cache keyed by data version, GZip, Server-Timing |
| **Accessible** | Semantic tables, ARIA labelling, keyboard navigation, a reduced-motion mode |

---

## Transfer lifecycle

```mermaid
stateDiagram-v2
    direction LR
    [*] --> Proposed: optimiser / manual
    Proposed --> Approved: authorised approval
    Proposed --> Rejected: reason recorded
    Approved --> InTransit: dispatch (re-validated)
    InTransit --> Received: receipt confirmed
    Received --> [*]
    Rejected --> [*]
```

---

## Tech stack

### Frontend
| Technology | Purpose |
|---|---|
| **Next.js 15** (App Router) | Routing, static pre-rendering, middleware-based route protection |
| **React 19** + **TypeScript 5** | Type-safe component architecture |
| **Tailwind CSS v4** | Design tokens, responsive layout, motion system |
| **TanStack Query v5** | Server-state caching, background refetch, optimistic invalidation |
| **Leaflet** + **React-Leaflet** + **OpenStreetMap** | Interactive geospatial network map |
| **Recharts** | Forecast bands, trends and simulation analytics |
| **Lucide** | Icon system |
| **Native WebSocket** | Real-time event stream with backoff, deduplication and replay |
| **Vitest** · **ESLint** | Unit testing and static analysis |

### Backend
| Technology | Purpose |
|---|---|
| **FastAPI** + **Uvicorn** | Async REST API and WebSocket server |
| **Pydantic v2** | Request validation and typed settings |
| **SQLAlchemy 2** + **Alembic** | ORM and versioned schema migrations |
| **PostgreSQL** (psycopg 3) | Production database (SQLite for local development and tests) |
| **PyJWT** + **scrypt** | Stateless sessions in httpOnly cookies; memory-hard password hashing |
| **httpx** | Async Gemini integration with timeouts and fallback |
| **pytest** · **Ruff** | Testing, linting and formatting |

### Intelligence & analytics
| Technology | Purpose |
|---|---|
| **NumPy** | Forecasting models (moving average, seasonal naive, damped Holt, Holt with a weekday pattern) and error metrics |
| **SciPy MILP (HiGHS)** | Mixed-integer redistribution optimisation |
| **SimPy** | Discrete-event crisis simulation |
| **Monte Carlo** | Uncertainty quantification (P10 / P50 / P90) |
| **Google Gemini** | Natural-language decision explanations |

---

## Security & governance

- 🔐 **Authentication:** scrypt password hashing, JWT sessions in `httpOnly` `SameSite` cookies.
- 👥 **Role-based access control:** six roles (system admin, district admin, facility manager, inventory officer, procurement officer, auditor). Each role is limited to its facility or district, and the server enforces this on every request.
- ✋ **Two-person rule:** manual transfers and purchase orders cannot be approved by their creator.
- 📜 **Immutable audit trail:** every decision is recorded with actor, timestamp, before and after state, and reason.
- 🛡️ **Hardening:** rate limiting, security headers, strict input validation, invitation-only privileged roles, and secrets only in environment variables.

---

## Quality

| Check | Coverage |
|---|---|
| **Backend: 63 pytest tests, 87% coverage (85% gate)** | FEFO allocation (with property-based checks), projected-waste maths, expiry-rescue limits, risk classification, confidence scoring, forecast metrics on a chronological split, procurement maths, simulation reproducibility, RBAC and scope denials, donor-floor enforcement, two-person approval, idempotency, receipts, recalls, adjustments, rule changes, user administration, WebSocket auth and replay, Gemini success and fallback, and the full **predict → propose → approve → dispatch → receive → audit** workflow |
| **Frontend: 11 Vitest tests** | Automated **axe-core** accessibility audits of the UI kit, the WAI-ARIA keyboard pattern for tabs, dialog labelling, API-client error handling and formatting helpers |
| **Static analysis** | Strict TypeScript, ESLint with `jsx-a11y` recommended rules, Prettier; Ruff (pyflakes, bugbear, simplify, comprehensions, return and performance rules) |
| **Continuous integration** | GitHub Actions on every push: lint, format, typecheck, migrations, seed, tests with coverage gate, production build |

```bash
cd backend  && pytest -q && ruff check . && ruff format --check .
cd frontend && npm run format:check && npm run lint && npm run typecheck && npm test && npm run build
```

---

## Getting started

**Prerequisites:** Python 3.11+ and Node.js 20+

```bash
# 1. Backend
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cp .env.example .env                                 # set JWT_SECRET (GEMINI_API_KEY optional)
alembic upgrade head
python -m app.seed --reset                           # load the synthetic demo network
uvicorn app.main:app --port 8000

# 2. Frontend (new terminal)
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Open **http://localhost:3000** and use **Explore live demo**. The API reference is at **http://localhost:8000/docs**.

<details>
<summary><b>Environment variables</b></summary>

| Variable | Scope | Description |
|---|---|---|
| `DATABASE_URL` | backend | `postgresql+psycopg://user:pass@host:5432/db` or `sqlite:///./aushadhi_dev.db` |
| `JWT_SECRET` | backend | Random secret, at least 32 characters |
| `CORS_ORIGINS` | backend | Allowed frontend origin(s), comma-separated |
| `COOKIE_SECURE` | backend | `true` in production (HTTPS) |
| `DEMO_MODE` | backend | Enables the live demo event simulator |
| `GEMINI_API_KEY` | backend | Optional. Enables AI-generated explanations |
| `BACKEND_URL` | frontend (server) | Where Next.js proxies `/api/v1/*`, keeping session cookies first-party |
| `NEXT_PUBLIC_WS_URL` | frontend | Backend WebSocket URL (authenticated with a short-lived stream token) |

</details>

> **Data notice:** the bundled demo network is **synthetic**: 10 facilities, 30 essential medicines and 90 days of consumption, with realistic data-quality faults planted deliberately. Simulation outputs are labelled as simulated.

---

## Deployment

```mermaid
flowchart LR
    U["👤 Users"] -->|HTTPS| V["▲ Vercel<br/>Next.js + /api proxy"]
    V -->|"/api/v1/*"| R["⚙️ Render<br/>FastAPI + WebSockets"]
    U -.->|"WSS + stream token"| R
    R --> S[("🗄️ Supabase<br/>PostgreSQL")]
```

| Component | Platform | Settings |
|---|---|---|
| Database | Supabase / Neon | Session-pooler URI as `postgresql+psycopg://…` |
| Backend | Render / Railway | Root `backend` · Build `pip install -r requirements.txt` · Start `alembic upgrade head && python -m app.seed && uvicorn app.main:app --host 0.0.0.0 --port $PORT` |
| Frontend | Vercel | Root `frontend` · `BACKEND_URL=https://<api-host>` · `NEXT_PUBLIC_WS_URL=wss://<api-host>/api/v1/network/stream` |

The browser calls the API through the frontend's own origin, so authentication works on any pair of domains with no third-party cookies.

---

## Roadmap

- [ ] HMIS / eLMIS ingestion adapters for live facility data
- [ ] Road-network routing for transit-time estimates
- [ ] Redis pub/sub for horizontally scaled real-time delivery
- [ ] SMS and email alerting for critical stockouts
- [ ] Offline-first mobile app for stock counts at remote facilities

---

<div align="center">

**AUSHADHI NET**: *the right medicine, at the right facility, at the right time.*

</div>
