# Design Document

## Overview

The Steps Rewards App is a monorepo containing a React Native mobile app, a Node.js backend API, a PostgreSQL database, and a React admin dashboard. Users earn Coins by walking; the Backend_API validates step data, converts accepted steps to Coins under configurable rules, and records every balance change as an immutable Ledger entry. Administrators use a separate web dashboard (Admin_Dashboard) against the same Backend_API (via `/admin`-prefixed Admin_API routes) to manage users, review suspected cheating, adjust balances, manage the Rewards marketplace, and view an audit trail.

### Key Assumptions (open questions resolved with defaults)

Two decisions were left open in requirements and are resolved here as explicit assumptions. They should be revisited with the user if circumstances change:

1. **Mobile toolchain: Expo (with a custom development client), not Expo Go, not bare React Native CLI.**
   Rationale: Expo's managed workflow with `expo prebuild` and a custom dev client supports the native modules required for HealthKit and Health Connect through config plugins, while retaining Expo's build tooling (EAS Build), OTA updates for JS-only changes, and faster iteration than bare RN CLI. Expo Go is ruled out because it cannot load the custom native HealthKit/Health Connect modules. Supporting libraries: `@kingstinct/react-native-healthkit` (iOS, ships a config plugin) and `react-native-health-connect` with the `expo-health-connect` config plugin (Android). Both require native rebuilds (`expo prebuild` + EAS/dev-client build) whenever permissions or native config change. Source: [react-native-healthkit](https://github.com/kingstinct/react-native-healthkit), [expo-health-connect](https://www.npmjs.com/package/expo-health-connect).

2. **Reward fulfillment / voucher source: admin-managed manual vouchers, not a third-party gift-card API integration.**
   Rationale: Requirements only specify that fulfillment details (e.g., a voucher code) are stored and shown to the user (Requirement 7.9, 21.2); no requirement calls for a specific gift-card provider integration. Treating vouchers as free-text fulfillment details that an Admin or Super_Admin enters manually when fulfilling a Redemption satisfies every acceptance criterion without introducing an undocumented third-party dependency. A provider integration (e.g., Tango Card, Tremendous) can be added later behind the same `fulfillmentDetails` field without a schema change.

Both assumptions are called out again in Architecture and Components where they affect design.

## Architecture

### Monorepo Layout

```
/
├── apps/
│   ├── mobile/      # Expo React Native app (Requirement 10.1)
│   ├── api/          # Node.js backend (Express/Fastify) (Requirement 10.1)
│   └── admin/         # React (Vite) admin dashboard (Requirement 10.1, 10.12)
├── packages/
│   └── shared/        # TypeScript types + Zod schemas (Requirement 10.1, 10.3)
├── docker-compose.yml  # local Postgres (Requirement 10.8)
├── .env.example         # documented env vars (Requirement 10.9)
├── package.json          # npm/pnpm workspaces root scripts (Requirement 10.2, 10.5, 10.6)
└── tsconfig.base.json      # strict TypeScript config (Requirement 10.4)
```

- Package manager: npm workspaces (or pnpm workspaces) at the root, one lockfile, one install command (Requirement 10.2).
- All workspaces use TypeScript with `strict: true` (Requirement 10.4).
- `packages/shared` exports Zod schemas; both runtime validation (backend) and compile-time types (`z.infer`) are derived from the same schema definitions, satisfying the single-source-of-truth requirement (10.3, 10.10) and enabling the round-trip property for step payload parsing (Requirement 13).

### High-Level System Diagram

```mermaid
graph TB
    subgraph Mobile["apps/mobile (Expo + dev client)"]
        HK[HealthKit / Health Connect / Pedometer]
        ST[Step_Tracker]
        UI[User UI: Home, Marketplace, Profile, Stats]
    end

    subgraph Admin["apps/admin (React)"]
        AUI[Admin UI: Users, Review Queue, Rewards, Config, Audit Log]
    end

    subgraph API["apps/api (Node.js)"]
        AuthSvc[Auth_Service]
        Validator[Step_Validator]
        CoinEngine[Coin_Engine]
        Marketplace[Marketplace Service]
        AdminAPI[Admin_API routes]
        NotifSvc[Notification_Service]
        AuditSvc[Audit Service]
    end

    DB[(PostgreSQL)]
    Push[APNs / FCM]

    HK --> ST --> API
    UI --> API
    AUI -->|Dashboard_Origin only, CORS-restricted| AdminAPI
    AuthSvc --> DB
    Validator --> DB
    CoinEngine --> DB
    Marketplace --> DB
    AdminAPI --> DB
    AuditSvc --> DB
    NotifSvc --> Push
    API --> NotifSvc
```

### Backend Request Flow: Step Submission → Coin Award

```mermaid
sequenceDiagram
    participant M as Mobile_App
    participant A as Backend_API
    participant V as Step_Validator
    participant C as Coin_Engine
    participant D as Database
    participant N as Notification_Service

    M->>A: POST /steps (interval batch)
    A->>D: check duplicate (user, device, start, end)
    alt duplicate
        D-->>A: existing Step_Record
        A-->>M: 200 existing record
    else new
        A->>V: validate interval
        V->>V: time bounds, cadence, overlap, tamper, manual-entry checks
        V->>D: store Step_Record (accepted/rejected/flagged) + reason code
        alt accepted
            A->>C: process accepted Step_Record
            C->>D: compute coins (steps / earningRate, respect dailyCap)
            C->>D: insert earn Transaction + update Wallet (single DB transaction)
            C->>N: notify coins earned (and cap-reached if applicable)
        else rejected or flagged
            A->>D: no coin award
        end
        A-->>M: 201 Step_Record (status)
    end
```

### Technology Choices

| Concern | Choice | Rationale |
|---|---|---|
| Mobile framework | Expo + custom dev client | Native HealthKit/Health Connect modules with managed build tooling (see Assumption 1) |
| Backend framework | Node.js + Express (or Fastify) + TypeScript | Mature ecosystem, easy OpenAPI generation, matches Requirement 10.4 strict TS |
| ORM / query layer | Prisma (or Knex + migration files) | Versioned migrations (Requirement 10.7), transaction support for atomic multi-step writes (5.6, 7.3, 19.1) |
| Validation | Zod, defined once in `packages/shared` | Single schema reused client/server (10.3, 10.10, 13.1-13.4) |
| Auth tokens | JWT access tokens + opaque refresh tokens (hashed at rest, rotated) | Short-lived access tokens, revocable refresh tokens (1.4, 1.6, 1.7, 14.2, 27.7) |
| Admin web framework | React + Vite + TypeScript | Matches 10.12, fast dev server for a separate workspace |
| Push notifications | Expo Notifications (wrapping APNs/FCM) | Matches Expo toolchain choice, used by Notification_Service |
| Background sync (mobile) | Expo BackgroundTask / TaskManager with a foreground sync-on-resume fallback | Satisfies 3.4/3.5 refresh and submission cadence |

## Components and Interfaces

### Auth_Service

Responsibilities: registration, login, token issuance/rotation/revocation, admin login, MFA for Super_Admins, rate limiting of login attempts.

- `POST /auth/register` — Requirement 1.1, 1.2, 1.3
- `POST /auth/login` — 1.4, 1.5, 1.9
- `POST /auth/refresh` — 1.6, 27.7 (rotation-reuse detection)
- `POST /auth/logout` — 1.7
- `POST /auth/social/apple`, `POST /auth/social/google` — 1.10
- `POST /admin/auth/login` — 14.2, 14.3, 14.9, 27.8 (MFA), 27.9
- `POST /admin/auth/logout` — 14.10
- Middleware: `requireAuth` (401 on missing/invalid token, 1.8/14.4), `requireRole(minRole)` (403 + Audit_Entry on insufficient role, 14.5)
- Refresh tokens are stored hashed with a `rotatedFrom` pointer so reuse of an already-rotated token is detectable (27.7). Revocation on ban/role removal clears all tokens for the account (14.11, 17.5, 17.9, 26.3).

### Step_Tracker (Mobile_App)

Responsibilities: read from Health_Source, detect tamper indicators, serialize and submit intervals, retry on failure, display current-day stats.

- `HealthSourceAdapter` interface with three implementations: `HealthKitAdapter` (iOS), `HealthConnectAdapter` (Android, Health Connect available), `PedometerAdapter` (Android fallback) — selected per Requirement 3.1-3.3.
- `submitIntervals()` reads unsynced intervals from local storage (SQLite/AsyncStorage queue), serializes via the shared `StepSubmissionSchema`, POSTs to `/steps`, and only clears the local queue entry on a 2xx response — satisfying the retain-and-retry behavior (3.7).
- Tamper detection uses `expo-device` / root-detection libraries to populate a `tamperIndicator` boolean on each submission (4.8).

### Step_Validator (Backend_API)

Responsibilities: apply the ordered validation rules from Requirement 4 to each incoming interval before coin award, store the resulting status and reason code.

Validation order (first match wins, each producing a status + reason code):
1. Reject: `endTime <= startTime` (4.2)
2. Reject: `endTime > serverTime + 5min` (4.3)
3. Reject: manual-entry data-source flag (4.7)
4. Reject: cadence > 4 steps/sec implied by steps/duration (4.4) — labeled "rejected" per 4.4, not "flagged"
5. Flag: tamper indicator present (4.9)
6. Flag: overlapping interval from a different device, later-received (4.6)
7. Flag: cumulative accepted steps for the user's UTC day already > 50,000 (4.5)
8. Otherwise: accepted

A separate `SuspensionWatcher` runs after each flagged Step_Record is stored and counts flagged records in the trailing 7 days; at 5 it suspends Coin earning and enqueues a Review_Queue entry (4.12).

### Coin_Engine

Responsibilities: convert accepted Step_Records into Coins honoring Earning_Rate, Daily_Cap, remainder carry-forward, and idempotent processing.

- `processStepRecord(stepRecordId)`:
  1. Load user's running remainder-steps counter for the record's UTC day.
  2. `totalSteps = remainder + stepRecord.steps`; `coinsEarned = floor(totalSteps / earningRate)`; `newRemainder = totalSteps % earningRate`.
  3. Clamp `coinsEarned` to the Coins still available under the Daily_Cap for that day (5.4).
  4. If the user's earning is suspended (4.12) or `User_Status` is suspended/banned, award 0 and skip steps 2-3 for ledger purposes (5.9, 17.8).
  5. In one DB transaction: insert one `earn` Transaction referencing the Step_Record(s), update Wallet balance, update remainder/day counters, mark the Step_Record as processed (5.5, 5.6).
  6. A unique constraint on `(stepRecordId)` in a `coin_award` join table makes step 5 idempotent under at-least-once processing (5.7).
- Configuration (`earningRate`, `dailyCap`) is read from a single-row `system_config` table, defaulting to 1000 and 10 (5.2, 5.3) and is re-read per award so Super_Admin changes apply prospectively only (22.4).

### Wallet / Ledger Service

- `getBalance(userId)` returns `SUM(transactions.amount)`; the Wallet's cached `balance` column is kept in sync inside the same transaction as every insert and is treated as a derived/denormalized value, never written independently (6.2).
- All balance-changing operations acquire a row lock on the Wallet (`SELECT ... FOR UPDATE`) before computing the new balance, so concurrent Transactions serialize correctly (6.6) and a Transaction that would take the balance below 0 is rejected inside that locked section (6.3, 7.4, 19.3).
- No update/delete endpoints exist for Transactions (6.1); corrections are always new `adjustment`/`refund` Transactions (6.7).

### Marketplace Service

- `GET /rewards` — paginated active Rewards (7.1).
- `POST /redemptions` (idempotency key required) — Requirement 7.2-7.6, 7.8: within one row-locked transaction on the Reward and Wallet, verify active + stock > 0 + balance ≥ price, then insert `redeem` Transaction, decrement stock, insert Redemption(pending). Stock decrement under row lock plus a check constraint (`stock >= 0`) resolves the concurrent-last-unit race (7.6).
- `POST /admin/redemptions/:id/fulfill` and `.../fail` — see Redemption Management below.
- Fulfillment details (voucher code, free text, entered by an Admin) are stored as JSON on the Redemption and surfaced to the Mobile_App once status is `fulfilled` (7.9) — see Assumption 2.

### Notification_Service

- Thin wrapper over Expo push notifications; `send(userId, category, payload)` checks the user's per-category settings before sending (9.6), retries transient provider failures up to 3 times without blocking the caller (9.8, implemented via a fire-and-forget queue/outbox), and deletes a Device_Token when the provider reports it invalid (9.7).
- Triggered from: Coin_Engine (coins earned, cap reached), Marketplace/Admin (redemption status change), Admin_API (user status change), a scheduled job (daily reminder for opted-in users with 0 Coins that day).

### Admin_API

All routes are mounted under `/admin`, protected by `requireAuth` + `requireRole`, subject to the Dashboard_Origin-only CORS policy and the 120 req/min per-Administrator rate limit (27.1-27.3). Grouped by requirement:

- **Users** (15, 16, 17): list/search/filter/sort, detail + sub-resources (transactions, step records, redemptions, devices), profile edit, status transitions (suspend/unsuspend/ban/unban) each requiring an Adjustment_Reason and writing an Audit_Entry; self-status/self-role changes forbidden (17.11).
- **Review_Queue** (18): list pending flagged Step_Records and auto-Suspensions; approve/reject a Step_Record (approval re-invokes Coin_Engine honoring the historical day's config, 18.4); confirm/lift a Suspension. Decisions are idempotent per Step_Record (18.8) via a unique `reviewed_by`/`decision` guard.
- **Coin adjustments** (19): manual credit/debit, Super_Admin required above 10,000 Coins absolute, idempotency-key de-duplication, no update/delete route exists.
- **Rewards** (20): CRUD + stock + image upload (PNG/JPEG/WebP ≤ 2MB via signed upload or multipart, validated by MIME + size).
- **Redemptions** (21): list/filter, fulfill (sets fulfilled + stores voucher text + notifies), fail (invokes the Requirement 7.7 refund path), optimistic-locking (`WHERE status = 'pending'`) resolves concurrent status-change races (21.5).
- **System configuration** (22): get/set Earning_Rate and Daily_Cap, Super_Admin only, range-validated, Audit_Entry with before/after.
- **Overview** (23): aggregate counts/metrics and 90-day trend series, computed via scheduled materialized rollups or on-demand aggregate queries depending on load.
- **Audit log** (24): list with filters; Admin role sees only its own entries, Super_Admin sees all.
- **CSV export** (25): streams a CSV of users matching Requirement 15 filters, Super_Admin only, formula-injection-safe, RFC 4180-escaped, logged to Audit_Entry with row count.
- **User deletion** (26): Super_Admin only, blocked while the target holds an Administrator Role, anonymizes Ledger references, requires email-confirmation text match on the client.
- **Role assignment** (14.7, 14.8): Super_Admin only, blocks removing the last Super_Admin.

### Admin_Dashboard (React)

- Route-level guards hide navigation/actions not permitted by the signed-in Role (14.13).
- Access token held in memory (React context/state), refresh token delivered as an HttpOnly/Secure/SameSite=Strict cookie set by the backend on login (27.4); an Axios/fetch interceptor transparently refreshes on 401 (27.6).
- 15-minute inactivity auto-logout via an idle timer that clears in-memory state and redirects to login (14.12).
- Reward/Coin-adjustment forms show a confirmation dialog summarizing the action before submit (19.7).

## Data Models

Representative PostgreSQL schema (columns abbreviated to those relevant to behavior; all tables include standard `id` (UUID), `created_at`, `updated_at` unless noted).

```mermaid
erDiagram
    USERS ||--o{ STEP_RECORDS : submits
    USERS ||--|| WALLETS : owns
    USERS ||--o{ TRANSACTIONS : has
    USERS ||--o{ REDEMPTIONS : makes
    USERS ||--o{ DEVICE_TOKENS : registers
    USERS ||--o{ AUDIT_ENTRIES : "performs (as admin)"
    REWARDS ||--o{ REDEMPTIONS : fulfills
    STEP_RECORDS ||--o| TRANSACTIONS : "coin_award (join)"

    USERS {
        uuid id PK
        text email
        text password_hash
        text display_name
        text avatar_url
        text role
        text user_status
        boolean mfa_enabled
        timestamptz created_at
    }
    WALLETS {
        uuid id PK
        uuid user_id FK
        integer balance
    }
    TRANSACTIONS {
        uuid id PK
        uuid user_id FK
        integer amount
        text type
        text reference
        text idempotency_key
        timestamptz created_at
    }
    STEP_RECORDS {
        uuid id PK
        uuid user_id FK
        text device_id
        timestamptz start_time
        timestamptz end_time
        integer steps
        text data_source
        boolean tamper_indicator
        text status
        text reason_code
        boolean reviewed
        timestamptz created_at
    }
    REWARDS {
        uuid id PK
        text title
        text description
        text image_url
        integer coin_price
        integer stock
        boolean active
    }
    REDEMPTIONS {
        uuid id PK
        uuid user_id FK
        uuid reward_id FK
        text status
        text idempotency_key
        jsonb fulfillment_details
        timestamptz created_at
    }
    DEVICE_TOKENS {
        uuid id PK
        uuid user_id FK
        text token
        text platform
    }
    AUDIT_ENTRIES {
        uuid id PK
        uuid admin_id FK
        text action_type
        text target_type
        uuid target_id
        text reason
        jsonb before_value
        jsonb after_value
        text request_id
        timestamptz created_at
    }
    SYSTEM_CONFIG {
        uuid id PK
        integer earning_rate
        integer daily_cap
    }
    SUSPENSIONS {
        uuid id PK
        uuid user_id FK
        text status
        text source
    }
```

Key constraints (Requirement 11):
- `users.email` unique, case-insensitive (`CITEXT` or a lowercase functional unique index) — 11.2
- `wallets.balance >= 0` check constraint — 11.3
- Unique `(user_id, device_id, start_time, end_time)` on `step_records` — 11.4
- Unique `(user_id, idempotency_key)` on `redemptions` (and similarly on `transactions` for adjustment idempotency) — 11.5
- `rewards.stock >= 0`, `rewards.coin_price > 0` check constraints
- All timestamp columns are `timestamptz` stored/compared in UTC — 11.7

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system-essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Step interval validation is deterministic and total

For all step intervals (valid or malformed combinations of start time, end time, steps, data source, tamper indicator, and server receipt time), the Step_Validator SHALL assign exactly one of accepted, rejected, or flagged, consistent with the ordered rule set (end-before-start, future end time, manual-entry flag, cadence, tamper, overlap, daily-steps threshold).

**Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.9, 4.11**

### Property 2: Coins are awarded only for accepted steps

For all Step_Records with any status, the Coin_Engine SHALL award a non-zero Coin amount only when the status is accepted.

**Validates: Requirements 4.10**

### Property 3: Coin award respects the earning rate and carries remainder forward

For all sequences of accepted step counts processed for one user within a UTC day, under an unbounded Daily_Cap, the cumulative Coins awarded SHALL equal floor(cumulative accepted steps / Earning_Rate), with the within-day remainder never discarded between awards.

**Validates: Requirements 5.1, 5.2, 5.3, 5.8**

### Property 4: Daily cap is never exceeded

For all sequences of accepted step counts processed for one user within a single UTC day, the sum of Coins awarded to that user for that day SHALL never exceed the configured Daily_Cap.

**Validates: Requirements 5.4**

### Property 5: Coin award is idempotent per Step_Record

For all Step_Records, processing the same Step_Record through the Coin_Engine multiple times SHALL result in the same total Coins awarded for it as processing it exactly once.

**Validates: Requirements 5.7**

### Property 6: Suspended or restricted users earn zero Coins

For all users whose Coin earning is suspended (automatically or by an Administrator) or whose User_Status is suspended or banned, the Coin_Engine SHALL award 0 Coins for any accepted Step_Record belonging to that user.

**Validates: Requirements 5.9, 17.8**

### Property 7: Wallet balance equals the sum of Transactions

For all sequences of Transactions applied to one Wallet, the Wallet's balance SHALL equal the sum of the amounts of all Transactions recorded for that user.

**Validates: Requirements 6.2**

### Property 8: A Wallet balance never goes negative

For all Wallets and all proposed Transactions, if applying a Transaction would reduce the Wallet balance below 0, the system SHALL reject that Transaction and leave the Wallet balance unchanged; otherwise the Transaction SHALL be applied.

**Validates: Requirements 6.3, 7.4, 19.3**

### Property 9: Concurrent Transactions on one Wallet serialize correctly

For all pairs of concurrent Transactions submitted against the same Wallet whose individual application would each be valid in isolation, the resulting balance after both complete SHALL equal the prior balance plus the sum of both amounts, with no lost update.

**Validates: Requirements 6.6**

### Property 10: Redemption succeeds only when Reward is active, in stock, and affordable

For all combinations of Reward state (active/inactive, stock level) and Wallet balance, a redemption request SHALL succeed if and only if the Reward is active, stock is greater than 0, and the balance is at least the Reward's Coin price; on success stock decreases by exactly 1 and the balance decreases by exactly the Coin price.

**Validates: Requirements 7.2, 7.3, 7.4, 7.5**

### Property 11: Concurrent redemption of the last unit resolves to exactly one winner

For all pairs of concurrent redemption requests against a Reward with stock equal to 1, exactly one request SHALL succeed and the other SHALL be rejected with an out-of-stock error, and the final stock SHALL be 0.

**Validates: Requirements 7.6**

### Property 12: Redemption idempotency key prevents duplicate effects

For all redemption requests reusing an idempotency key already used by the same user, the system SHALL return the original Redemption without creating any additional Transaction or stock change.

**Validates: Requirements 7.8**

### Property 13: Failing a Redemption fully refunds it

For all pending or fulfilled Redemptions marked failed, the system SHALL create a refund Transaction equal to the full original Coin price, restore Reward stock by exactly 1, and set the Redemption status to refunded.

**Validates: Requirements 7.7, 21.3**

### Property 14: Display name validation is enforced consistently

For all candidate display name strings, a Profile update SHALL be accepted if and only if the string length is between 1 and 50 characters inclusive, by both the user-facing and Admin_API edit paths.

**Validates: Requirements 8.2, 8.3, 17.1, 17.2**

### Property 15: Step submission JSON round-trips through the shared schema

For all valid step submission objects, serializing to JSON and then parsing the JSON SHALL produce an object equivalent to the original, and this SHALL remain true after a second serialize/parse cycle.

**Validates: Requirements 13.3, 13.4**

### Property 16: Malformed step submissions are always rejected with a descriptive error

For all JSON payloads that do not conform to the shared step submission schema (missing fields, wrong types, out-of-range values), the Backend_API SHALL reject the payload with a validation error identifying the invalid field(s) and SHALL NOT create a Step_Record.

**Validates: Requirements 13.2, 10.11**

### Property 17: Role-based access is enforced per endpoint

For all (Role, Admin_API endpoint) pairs, a request SHALL succeed only if the caller's Role meets or exceeds the endpoint's minimum required Role, and SHALL otherwise be rejected with HTTP 403.

**Validates: Requirements 7.12, 14.5, 22.5**

### Property 18: Coin adjustments requiring Super_Admin are gated by magnitude

For all coin adjustment requests, a request with an absolute amount greater than 10,000 SHALL be accepted only when the caller holds the Super_Admin Role; all other valid adjustment requests SHALL be accepted regardless of Role (subject to Property 8).

**Validates: Requirements 19.4**

### Property 19: Adjustment idempotency key prevents duplicate Transactions

For all coin adjustment requests reusing an idempotency key already used by the same Administrator, the system SHALL return the original adjustment Transaction without creating a new Transaction or changing the Wallet balance further.

**Validates: Requirements 19.6**

### Property 20: CSV export round-trips user rows

For all finite sets of user rows (including values starting with `=`, `+`, `-`, `@`, and values containing commas, quotes, or line breaks), generating a CSV with formula-injection prefixing and RFC 4180 escaping, then parsing that CSV and reversing the formula-injection prefix, SHALL yield rows equivalent to the original rows.

**Validates: Requirements 25.2, 25.3, 25.6**

### Property 21: Review decisions on a Step_Record are idempotent

For all flagged Step_Records, submitting the same review decision (approve or reject, with any valid Adjustment_Reason) more than once SHALL leave the Step_Record's final status and Coin effects identical to submitting it once, and SHALL NOT create a second Audit_Entry.

**Validates: Requirements 18.8**

### Property 22: Non-flagged Step_Records cannot be reviewed

For all Step_Records whose status is not flagged, submitting a review decision SHALL be rejected with a conflict error and SHALL NOT change the Step_Record or create an Audit_Entry.

**Validates: Requirements 18.7**

## Error Handling

- **Validation errors (400)**: every request body/query/path is validated against the shared Zod schema before handler logic runs; failures return `{ error: { code: "VALIDATION_ERROR", message, fields: [...] } }` (10.11, 12.1).
- **Authentication errors (401)**: missing/expired/invalid access token on any protected or Admin_API route (1.8, 14.4). Login failures return a generic `{ code: "INVALID_CREDENTIALS" }` regardless of whether the email exists or the account lacks Administrator rights, to avoid information leakage (1.5, 14.3).
- **Authorization errors (403)**: insufficient Role on an Admin_API route, self-status/self-role changes, Admin/Support attempting Super_Admin-only config changes, below-Super_Admin export attempts. Admin_API 403s due to role are also written to the Audit_Log (14.5).
- **Conflict errors (409)**: duplicate email on register, duplicate email on admin profile edit, out-of-stock redemption, non-pending redemption status change, reviewing a non-flagged Step_Record, removing the last Super_Admin, deleting a user holding an Administrator Role, refresh-token reuse after rotation (which also triggers full token revocation, 27.7).
- **Rate limiting (429)**: >10 login attempts/min/IP (1.9), >5 admin login attempts/min/IP (14.9), >120 Admin_API requests/min/Administrator (27.3). Implemented via a sliding-window counter (e.g., Redis or an in-memory store behind a shared interface so it works in a single-instance deployment and can be swapped for a distributed store later).
- **Not found (404)**: unknown user identifier on Admin_API detail routes (16.6).
- **Unhandled errors (500)**: caught by a global error-handling middleware, logged with request id/stack internally, and returned to the client as `{ code: "INTERNAL_ERROR", message: "An unexpected error occurred." }` with no internal detail leaked (12.4). If writing an Audit_Entry itself fails inside an admin action, the entire action is rolled back and a 500 is returned (24.4).
- **Database/transaction failures**: any multi-step write (coin award, redemption, adjustment, status change) runs inside a single DB transaction; on any failure the transaction rolls back entirely, leaving no partial state (11.6).
- **Push delivery failures**: Notification_Service retries up to 3 times with backoff; after final failure it logs the failure and does not propagate an error to the triggering operation (9.8). An invalid-token response from the provider deletes the Device_Token (9.7).
- **Network failures on the Mobile_App**: failed step submissions are kept in the local retry queue and resent on the next sync trigger rather than discarded (3.7).

## Testing Strategy

### Unit and Integration Tests

- **Auth_Service**: registration validation, password hashing, login success/failure messaging parity, token issuance/rotation, rate-limit boundary (exactly 10 vs 11 attempts), admin login role gating, MFA requirement for Super_Admins.
- **Health_Source adapters**: platform-selection logic (HealthKit vs Health Connect vs pedometer) tested with mocked native modules; one example per platform branch (Requirement 3.1-3.3 are platform-selection facts, not universal properties, so example-based tests are appropriate here).
- **Notification_Service**: mock-based tests verifying the correct push payload and category gating per trigger (coins earned, cap reached, redemption status change, user status change, daily reminder), and the retry/delete-on-invalid-token behavior. These are side-effect operations and are not property-tested (per PBT guidance).
- **Admin_Dashboard**: component/interaction tests (session idle timeout, role-based nav visibility, confirmation dialog contents) and snapshot tests for layout; UI rendering is excluded from PBT per the design guidance.
- **Database migrations and constraints**: integration tests against a real Postgres instance (via Docker Compose) verifying unique/check constraints reject the intended bad data (11.2-11.5).
- **OpenAPI contract**: a generated/served OpenAPI document is validated against the actual routes in CI (12.6).
- **Health check endpoint**: integration test for 200 (DB up) and 503 (DB down, simulated) (12.5).

### Property-Based Tests

PBT applies to the backend's pure/business logic: step validation, Coin_Engine arithmetic, Ledger/Wallet invariants, Marketplace redemption logic, CSV encode/decode, and JSON schema round-trips. These are deterministic functions or transactional operations over generated inputs with clear pre/postconditions, matching the "pure function / clear invariant" profile where PBT adds the most value. IaC, UI rendering, and side-effect-only notification sends are excluded per the design guidance above.

- Library: **fast-check** (TypeScript/JavaScript property-based testing library), run under the existing test runner (e.g., Jest/Vitest).
- Each property test runs a minimum of 100 iterations (`fc.assert(fc.property(...), { numRuns: 100 })` or higher).
- Each test is tagged with a comment referencing its design property, in the format:
  `// Feature: steps-rewards-app, Property {number}: {property_text}`
- Each Correctness Property above is implemented as a single property-based test using generators for step intervals, Transactions, Rewards/stock levels, Role/endpoint pairs, user row sets (for CSV), and submission payloads (valid and deliberately malformed).
- Concurrency properties (Property 9, 11) are tested by driving two logically concurrent operations against a shared in-memory or test-database Wallet/Reward row within one test (e.g., issuing both operations inside overlapping transactions and asserting on the serialized/locked outcome), rather than relying on real network-level race timing.
- Properties that span both user- and admin-facing code paths (Property 14) use a single shared validation function under the hood so the same property test exercises both call sites.
