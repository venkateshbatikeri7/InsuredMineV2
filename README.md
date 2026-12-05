# InsuredMine V2 — Policy Platform

A Node.js + Express + MongoDB service for ingesting insurance policy spreadsheets, searching policies by customer name, aggregating policies per user, and scheduling messages durably. It runs behind a cluster supervisor that monitors worker CPU usage and performs zero-downtime rolling restarts.

## Table of contents

- [Features](#features)
- [Tech stack](#tech-stack)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [API reference](#api-reference)
- [Data model](#data-model)
- [Spreadsheet ingestion](#spreadsheet-ingestion)
- [Architecture](#architecture)
- [Project structure](#project-structure)
- [Operational notes](#operational-notes)

## Features

- **Spreadsheet ingestion** — Upload `.csv`, `.xlsx`, or `.xls` files; rows are normalized, deduplicated, and upserted into six collections in 1,000-operation batches.
- **Bounded worker pool** — Ingestion runs on `worker_threads`, keeping the HTTP event loop responsive under load with configurable concurrency.
- **Policy search** — Case-insensitive search by customer name with `contains`, `prefix`, and `exact` modes plus pagination.
- **Per-user aggregation** — MongoDB `$facet` + `$lookup` pipeline returns each user with their policies, line of business, carrier, agent, account, total policy count, and total premium.
- **Durable message scheduler** — Messages are persisted as jobs, claimed atomically, recovered after stale locks, and inserted idempotently at the scheduled time.
- **CPU watchdog** — The primary process samples worker CPU; sustained breaches trigger a rolling restart with no dropped traffic.
- **Hardened HTTP layer** — Helmet, CORS, request validation via Zod, upload filtering via multer, and centralized error handling.

## Tech stack

| Layer | Technology |
| --- | --- |
| Runtime | Node.js ≥ 18 |
| HTTP | Express 4, Helmet, CORS |
| Database | MongoDB with Mongoose 8 |
| Validation | Zod |
| Uploads | Multer, `csv-parser`, `xlsx` |
| Concurrency | `cluster`, `worker_threads`, `pidusage` |

## Getting started

### Prerequisites

- Node.js 18 or newer
- A running MongoDB instance (local or Atlas)

### Install and run

```bash
git clone <repository-url>
cd InsuredMineV2
npm install
cp .env.example .env   # on Windows: copy .env.example .env
npm start
```

The service starts a cluster primary and one active worker:

```
[Primary 12345] Starting supervisor (CPU threshold: 70%)
[PID 12346] MongoDB connected
[Worker 12346] Listening on http://localhost:5000
```

Verify it is up:

```bash
curl http://localhost:5000/health
```

```json
{
  "status": "ok",
  "pid": 12346,
  "dbReadyState": 1,
  "uptimeSec": 12
}
```

There is a single npm script: `npm start` (runs `node server.js`).

## Configuration

Configuration is loaded from `.env` and validated with Zod at startup — invalid values abort the boot with a clear error.

| Variable | Default | Description |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `production`, or `test`. |
| `PORT` | `5000` | HTTP port. |
| `MONGO_URI` | `mongodb://127.0.0.1:27017/policy_platform` | MongoDB connection string. |
| `MAX_UPLOAD_WORKERS` | `2` | Concurrent ingestion workers (1–8). |
| `MAX_FILE_SIZE_MB` | `25` | Maximum upload size in MB (1–100). |
| `CPU_THRESHOLD` | `70` | Worker CPU percentage that counts as a breach (10–100). |
| `CPU_CHECK_INTERVAL_MS` | `2000` | Watchdog sampling interval (≥ 500 ms). |
| `CPU_BREACH_STREAK` | `2` | Consecutive breaches required before restarting the worker. |

See [`.env.example`](.env.example) for a ready-to-copy template.

## API reference

Base URL: `http://localhost:5000`

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/health` | Liveness and database connection status. |
| `POST` | `/api/upload` | Ingest a CSV/XLSX policy spreadsheet. |
| `GET` | `/api/policies/search` | Search policies by customer name. |
| `GET` | `/api/policies/aggregated` | List users with aggregated policy data. |
| `POST` | `/api/messages/schedule` | Schedule a message for durable delivery. |

Errors use a consistent shape:

```json
{
  "error": "Validation failed",
  "details": {
    "username": ["Required"]
  }
}
```

### `POST /api/upload`

Accepts a `multipart/form-data` request with the file under the `file` field. Allowed extensions: `.csv`, `.xlsx`, `.xls`. The temp file is staged in `uploads/` and deleted by the worker after processing.

```bash
curl -X POST http://localhost:5000/api/upload \
  -F "file=@policies.xlsx"
```

Response `200`:

```json
{
  "message": "Data ingested successfully across all 6 collections.",
  "summary": {
    "totalRows": 5000,
    "processedRows": 4875,
    "skippedRows": 125,
    "collectionsUpserted": {
      "agents": 12,
      "users": 900,
      "accounts": 450,
      "lobs": 4,
      "carriers": 8,
      "policies": 4875
    },
    "durationMs": 3420
  }
}
```

Rows missing any of `firstName`, `policyNumber`, `categoryName`, or `companyName` are skipped and counted in `skippedRows`.

### `GET /api/policies/search`

Searches the `firstName` field of `users` (which holds full names such as `Lura Lucca`) and returns matching policies sorted by `policyStartDate` descending.

| Query param | Required | Default | Description |
| --- | --- | --- | --- |
| `username` | Yes | — | Name to search for. |
| `mode` | No | `contains` | `contains`, `prefix`, or `exact` (case-insensitive). |
| `page` | No | `1` | Page number (≥ 1). |
| `limit` | No | `20` | Page size (1–100). |

```bash
curl "http://localhost:5000/api/policies/search?username=Lura&mode=contains&page=1&limit=20"
```

Response:

```json
{
  "total": 42,
  "page": 1,
  "limit": 20,
  "totalPages": 3,
  "data": [
    {
      "_id": "...",
      "policyNumber": "P-1001",
      "policyStartDate": "2024-01-15T00:00:00.000Z",
      "policyEndDate": "2025-01-14T00:00:00.000Z",
      "premiumAmount": 1250,
      "userId": { "firstName": "Lura Lucca", "email": "lura@example.com" },
      "policyCategoryId": { "categoryName": "Auto" },
      "companyId": { "companyName": "Acme Insurance" },
      "agentId": { "agentName": "Jane Doe" },
      "accountId": { "accountName": "Lucca Household", "accountType": "Personal" }
    }
  ]
}
```

### `GET /api/policies/aggregated`

Returns users (sorted by `firstName`) with their policies embedded and totals computed in a single aggregation.

| Query param | Required | Default | Description |
| --- | --- | --- | --- |
| `page` | No | `1` | Page number (≥ 1). |
| `limit` | No | `20` | Page size (1–100). |

```bash
curl "http://localhost:5000/api/policies/aggregated?page=1&limit=20"
```

Response:

```json
{
  "totalUsers": 900,
  "page": 1,
  "limit": 20,
  "totalPages": 45,
  "data": [
    {
      "firstName": "Lura Lucca",
      "dob": "1985-04-12T00:00:00.000Z",
      "email": "lura@example.com",
      "phoneNumber": "555-0100",
      "city": "Austin",
      "state": "TX",
      "zipCode": "78701",
      "gender": "Female",
      "userType": "Client",
      "totalPolicies": 3,
      "totalPremium": 4200,
      "policies": [
        {
          "policyNumber": "P-1001",
          "policyStartDate": "2024-01-15T00:00:00.000Z",
          "policyEndDate": "2025-01-14T00:00:00.000Z",
          "policyMode": 12,
          "policyType": "New",
          "premiumAmount": 1250,
          "producer": "Jane Doe",
          "csr": "Mark Smith",
          "categoryName": "Auto",
          "companyName": "Acme Insurance",
          "agentName": "Jane Doe",
          "accountName": "Lucca Household",
          "accountType": "Personal"
        }
      ]
    }
  ]
}
```

### `POST /api/messages/schedule`

Creates a durable job that inserts a message into the `messages` collection at the resolved time.

```bash
curl -X POST http://localhost:5000/api/messages/schedule \
  -H "Content-Type: application/json" \
  -d '{"message":"Renewal reminder","day":"Monday","time":"09:30"}'
```

| Field | Rules |
| --- | --- |
| `message` | Required, 1–2000 characters. |
| `day` | Required. A weekday name (`Monday`) schedules the next occurrence of that day; a date (`2026-12-31`) must be in the future. |
| `time` | Required. 24-hour `HH:mm` or `HH:mm:ss`. |

Response `202`:

```json
{
  "message": "Message scheduled durably for database insertion.",
  "jobId": "6741f0c2a9b34d0012ab34cd",
  "scheduledFor": "2026-12-07T09:30:00.000Z"
}
```

Weekday and time values are interpreted in the server's local time zone. If the requested weekday/time has already passed today, the job is scheduled for the following week.

## Data model

| Collection | Model | Key | Purpose |
| --- | --- | --- | --- |
| `users` | `User` | `(firstName, email)` unique | Customer profiles. |
| `agents` | `Agent` | `agentName` unique | Agents referenced by policies. |
| `accounts` | `Account` | `(accountName, userId)` unique | Customer accounts. |
| `lobs` | `LOB` | `categoryName` unique | Lines of business / policy categories. |
| `carriers` | `Carrier` | `companyName` unique | Insurance carriers. |
| `policies` | `Policy` | `policyNumber` unique | Policies linking user, category, carrier, agent, and account. |
| `scheduled_jobs` | `ScheduledJob` | indexed on `(status, runAt)` | Durable scheduler queue. |
| `messages` | `Message` | `scheduledJobId` unique | Materialized scheduled messages. |

`users.firstName` has a case-insensitive collation index, and `policies` has a `(userId, policyStartDate)` index for search performance.

## Spreadsheet ingestion

The ingestion worker reads the first worksheet of an XLSX file or the full CSV stream, then normalizes headers (case, BOM, spaces, `_`/`-` safe) and maps these columns:

| Group | Columns (accepted aliases) |
| --- | --- |
| Agent | `Agent`, `Agent Name` |
| User | `First Name` / `Name`, `DOB` / `Date of Birth`, `Address`, `City`, `Phone` / `Phone Number`, `State`, `Zip` / `Zip Code`, `Email`, `Gender`, `User Type` |
| Account | `Account Name` / `Account`, `Account Type` |
| Policy category | `Category Name` / `Policy Category` / `LOB` |
| Carrier | `Company Name` / `Policy Carrier` / `Carrier` |
| Policy | `Policy Number`, `Policy Start Date` / `Start Date`, `Policy End Date` / `End Date`, `Policy Mode`, `Policy Type`, `Premium Amount`, `Premium Amount Written`, `Producer`, `CSR`, `Primary`, `Applicant ID`, `Agency ID`, `Has Active Client Policy` |

Processing order:

1. Parse the file and normalize rows; rows without `firstName`, `policyNumber`, `categoryName`, or `companyName` are skipped.
2. Bulk upsert `agents`, `lobs`, `carriers`, and `users` in parallel.
3. Load upserted documents to build ObjectId lookup maps.
4. Bulk upsert `accounts` (keyed by account name + user) and hydrate their IDs.
5. Deduplicate policies by `policyNumber` and bulk upsert them.

Writes are chunked at 1,000 operations per `bulkWrite` with `ordered: false` for throughput. Users are keyed by `(firstName, email)` because the source data contains distinct people sharing an email address.

## Architecture

```
Client ──HTTP──▶ Primary process (cluster supervisor)
                     │  • pidusage CPU sampling
                     │  • respawns dead workers
                     │  • rolling restart on sustained CPU breaches
                     ▼
                Active worker ──▶ Express API
                     │
                     ├─ worker_threads pool ──▶ uploadWorker ──▶ MongoDB
                     └─ scheduler poller ──────▶ scheduled_jobs ──▶ messages
```

### CPU watchdog and rolling restarts

The primary samples the active worker's CPU every `CPU_CHECK_INTERVAL_MS`. After `CPU_BREACH_STREAK` consecutive samples at or above `CPU_THRESHOLD`:

1. A replacement worker is forked.
2. Once the replacement is listening, the old worker receives `GRACEFUL_SHUTDOWN`, is disconnected from the cluster, and drains in-flight requests.
3. If it has not exited after 8 seconds, it is force-killed.

Workers that exit unexpectedly are respawned automatically. `SIGINT`/`SIGTERM` drain every worker before the primary exits.

### Durable scheduler

Each poll cycle:

1. Jobs stuck in `PROCESSING` for more than 60 seconds are reset to `PENDING` (crash recovery).
2. Due jobs are claimed one at a time with an atomic `findOneAndUpdate` to `PROCESSING`.
3. A message is upserted into `messages` keyed by `scheduledJobId`, making delivery idempotent.
4. The job transitions to `COMPLETED`, or `FAILED` with `lastError` recorded.

Because claiming is atomic, multiple processes can poll safely without double-inserting messages.

## Project structure

```
├── server.js                    # Cluster supervisor, CPU watchdog, worker bootstrap
├── src/
│   ├── app.js                   # Express app, middleware, /health
│   ├── config/
│   │   ├── db.js                # Mongoose connect/disconnect helpers
│   │   └── env.js               # Zod-validated environment configuration
│   ├── controllers/             # Upload, policy, and message handlers
│   ├── middleware/              # Multer upload, Zod validation, error handling
│   ├── models/                  # User, Policy, Account, Agent, Carrier, LOB,
│   │                            # ScheduledJob, Message
│   ├── routes/index.js          # Route definitions and request schemas
│   ├── services/
│   │   ├── policyService.js     # Search and aggregation queries
│   │   └── schedulerService.js  # Job resolution, claiming, and execution
│   └── workers/
│       ├── workerPool.js        # Bounded worker_threads pool
│       └── uploadWorker.js      # CSV/XLSX → MongoDB ingestion pipeline
└── uploads/                     # Temp upload staging (gitignored)
```

## Operational notes

- Uploads are limited by `MAX_FILE_SIZE_MB`; staging files are removed after each job, including failures.
- The API has no authentication — put it behind a gateway or add auth middleware before exposing it publicly.
- `dbReadyState` in `/health` follows Mongoose ready states: `0` disconnected, `1` connected, `2` connecting, `3` disconnecting.
- Scheduled `day`/`time` values use the server's local time zone; run all instances in the same time zone.
- The service assumes MongoDB indexes are created by Mongoose on first use (`autoIndex`); disable index building in production if you manage indexes separately.
