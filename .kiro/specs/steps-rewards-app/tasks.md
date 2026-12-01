# Implementation Plan: Steps Rewards App

## Overview

Implementation is in TypeScript (as used in the design) in an npm-workspaces monorepo. Order: scaffolding and shared schemas, database, API foundation and auth, then the core earning pipeline (validator, ledger, Coin_Engine, step submission), marketplace, profile and stats, Admin_API, and finally the mobile app and admin dashboard. Each step builds on the previous ones and ends with wiring. Property tests use fast-check with at least 100 runs and a tag comment `// Feature: steps-rewards-app, Property N: ...`.

## Tasks

- [x] 1. Scaffold the monorepo
  - Create root `package.json` with npm workspaces for `apps/mobile`, `apps/api`, `apps/admin`, `packages/shared`
  - Add `tsconfig.base.json` with `strict: true` and per-workspace tsconfigs
  - Add root scripts: build, lint, type-check, test (all workspaces including `apps/admin`), and dev scripts for api, mobile, admin
  - Add `docker-compose.yml` for local PostgreSQL and a documented `.env.example` (including Dashboard_Origin and Admin_API base URL, no secrets)
  - Set up Vitest and fast-check in the test-bearing workspaces
  - _Requirements: 10.1, 10.2, 10.4, 10.5, 10.6, 10.8, 10.9, 10.13_

- [x] 2. Build the shared package
  - [x] 2.1 Define shared Zod schemas and inferred types
    - Step submission, auth, profile, wallet, transactions, rewards, redemptions, admin request and response schemas, error body schema, Role and User_Status enums
    - Shared display-name validator (1 to 50 characters) used by user and admin paths
    - Timestamps as ISO 8601 UTC strings
    - _Requirements: 10.3, 10.12, 13.1, 13.3, 8.2, 8.3, 17.1_

  - [x] 2.2 Write property test for step submission round trip
    - **Property 15: Step submission JSON round-trips through the shared schema**
    - **Validates: Requirements 13.3, 13.4**

  - [x] 2.3 Write property test for malformed step submissions
    - **Property 16: Malformed step submissions are always rejected with a descriptive error**
    - **Validates: Requirements 13.2, 10.11**

- [x] 3. Create the database schema
  - [x] 3.1 Write versioned migrations for all tables and constraints
    - Tables: users, wallets, transactions, step_records, rewards, redemptions, device_tokens, audit_entries, system_config (defaults 1000 and 10), suspensions, refresh_tokens, coin_award join, per-user daily remainder counters
    - Case-insensitive unique email, `wallets.balance >= 0`, `rewards.stock >= 0`, `rewards.coin_price > 0`
    - Unique `(user_id, device_id, start_time, end_time)`, unique `(user_id, idempotency_key)` on redemptions and transactions, unique step record per coin award
    - Append-only protection for transactions and audit_entries (revoke UPDATE/DELETE or trigger)
    - All timestamps `timestamptz` in UTC
    - _Requirements: 6.1, 7.6, 10.7, 11.1, 11.2, 11.3, 11.4, 11.5, 11.7, 5.2, 5.3, 24.2_

  - [x] 3.2 Write integration tests for database constraints
    - Verify each unique and check constraint rejects bad data against Docker PostgreSQL
    - _Requirements: 11.2, 11.3, 11.4, 11.5_

- [x] 4. Build the API foundation
  - [x] 4.1 Implement server skeleton and cross-cutting middleware
    - Express/Fastify app, DB access layer with transaction helper that rolls back on failure
    - Shared-schema validation middleware returning 400 with per-field errors
    - Consistent JSON error format, global 500 handler with generic message
    - Request logging (request id, route, status, duration; no secrets or health values)
    - `/health` endpoint (200 or 503), OpenAPI generation, HTTPS enforcement in production, swappable rate-limiter interface
    - _Requirements: 10.10, 10.11, 11.6, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6_

  - [x] 4.2 Write unit tests for foundation
    - Validation 400 body, 500 generic body, health 200 and 503, log redaction
    - _Requirements: 10.11, 12.4, 12.5, 12.3_

- [x] 5. Implement authentication
  - [x] 5.1 Implement user Auth_Service endpoints
    - Register (wallet created with 0 balance, 409 on duplicate), login, refresh with rotation, logout, social sign-in
    - Password hashing with argon2 or bcrypt, access token 15 minutes, refresh token 30 days stored hashed
    - Identical error for invalid credentials, login rate limit 10 per minute per IP, banned users rejected on login and refresh
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.9, 1.10, 17.9_

  - [x] 5.2 Implement role middleware and admin authentication
    - `requireAuth` (401), `requireRole` with Role read from the database per request (403 plus Audit_Entry)
    - Admin login (10 minute access, 8 hour refresh, identical error for non-admins, 5 per minute per IP limit), admin logout
    - Refresh-token reuse detection that revokes all tokens and writes an Audit_Entry, TOTP MFA, Super_Admin MFA requirement
    - Revoke all refresh tokens on ban or Role removal
    - _Requirements: 1.8, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.9, 14.10, 14.11, 7.12, 27.7, 27.8, 27.9_

  - [x] 5.3 Write property test for role-based access
    - **Property 17: Role-based access is enforced per endpoint**
    - **Validates: Requirements 7.12, 14.5, 22.5**

  - [x] 5.4 Write unit tests for auth
    - Rate-limit boundaries (10 vs 11, 5 vs 6), error parity, rotation and reuse revocation, MFA gating
    - _Requirements: 1.5, 1.9, 14.3, 14.9, 27.7, 27.8_

- [x] 6. Implement step validation
  - [x] 6.1 Implement Step_Validator
    - Ordered rules: end <= start, future end (> now + 5 min), manual entry, cadence > 4 steps/s (rejected), tamper (flagged), cross-device overlap (flagged), > 50,000 daily steps (flagged), else accepted
    - Store status and reason code
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.9, 4.11_

  - [x] 6.2 Write property test for validator
    - **Property 1: Step interval validation is deterministic and total**
    - **Validates: Requirements 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.9, 4.11**

  - [x] 6.3 Implement SuspensionWatcher
    - After each flagged record, count flagged records in trailing 7 days; at 5 suspend Coin earning and add a Review_Queue entry
    - _Requirements: 4.12_

  - [x] 6.4 Write unit tests for validator boundaries and SuspensionWatcher
    - Boundary cases at +5 minutes, 4 steps/s, 50,000 steps, and 4 vs 5 flagged records
    - _Requirements: 4.3, 4.4, 4.5, 4.12_

- [x] 7. Implement ledger and Coin_Engine
  - [x] 7.1 Implement Wallet and Ledger service
    - Append-only Transaction insert with row-locked wallet update (`SELECT ... FOR UPDATE`), rejection below 0, no update or delete paths
    - Wallet and transaction history endpoints (page size up to 50, descending)
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7_

  - [x] 7.2 Write property test for balance equals transaction sum
    - **Property 7: Wallet balance equals the sum of Transactions**
    - **Validates: Requirements 6.2**

  - [x] 7.3 Write property test for non-negative balance
    - **Property 8: A Wallet balance never goes negative**
    - **Validates: Requirements 6.3, 7.4, 19.3**

  - [x] 7.4 Write property test for concurrent transactions
    - **Property 9: Concurrent Transactions on one Wallet serialize correctly**
    - **Validates: Requirements 6.6**

  - [x] 7.5 Implement Coin_Engine
    - `processStepRecord`: remainder carry-forward, floor division by Earning_Rate, Daily_Cap clamp per UTC day, zero award when earning is suspended or user suspended/banned, config read per award
    - One earn Transaction and wallet update in one DB transaction, idempotent via coin_award unique constraint
    - Support processing a historical Step_Record under its own UTC day
    - Call the Notification_Service interface for coins earned and cap reached
    - _Requirements: 4.10, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 17.8, 18.4, 22.4_

  - [x] 7.6 Write property test for accepted-only awards
    - **Property 2: Coins are awarded only for accepted steps**
    - **Validates: Requirements 4.10**

  - [x] 7.7 Write property test for earning rate and remainder
    - **Property 3: Coin award respects the earning rate and carries remainder forward**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.8**

  - [x] 7.8 Write property test for daily cap
    - **Property 4: Daily cap is never exceeded**
    - **Validates: Requirements 5.4**

  - [x] 7.9 Write property test for award idempotency
    - **Property 5: Coin award is idempotent per Step_Record**
    - **Validates: Requirements 5.7**

  - [x] 7.10 Write property test for suspended users
    - **Property 6: Suspended or restricted users earn zero Coins**
    - **Validates: Requirements 5.9, 17.8**

- [x] 8. Implement step submission endpoint
  - [x] 8.1 Implement `POST /steps`
    - Parse with shared schema, return existing record for duplicate (user, device, start, end), run Step_Validator, persist, call Coin_Engine for accepted records, run SuspensionWatcher for flagged ones
    - _Requirements: 3.8, 4.1, 4.10, 4.11, 13.1, 13.2_

  - [x] 8.2 Write integration tests for step submission flow
    - Duplicate handling, accepted, rejected, flagged paths and resulting ledger state
    - _Requirements: 3.8, 4.1, 5.5, 13.2_

- [x] 9. Implement Notification_Service
  - [x] 9.1 Implement push notification service and wire triggers
    - Device_Token registration endpoint, Expo push wrapper, per-category settings, 3 retries without blocking, delete invalid tokens
    - Wire coins earned and cap reached (Coin_Engine), redemption status change, user status change, and a scheduled daily reminder job
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 17.10_

  - [x] 9.2 Write unit tests for Notification_Service
    - Payloads per trigger, category gating, retry limit, invalid-token deletion
    - _Requirements: 9.2, 9.3, 9.4, 9.6, 9.7, 9.8_

- [x] 10. Implement marketplace
  - [x] 10.1 Implement reward listing and redemption
    - `GET /rewards` (active, page size up to 50), `POST /redemptions` with idempotency key
    - In one locked DB transaction verify active, stock > 0, balance >= price, then insert redeem Transaction, decrement stock, create pending Redemption
    - Redemption history endpoint, fulfillment details visible once fulfilled
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.8, 7.9, 7.10_

  - [x] 10.2 Write property test for redemption preconditions
    - **Property 10: Redemption succeeds only when Reward is active, in stock, and affordable**
    - **Validates: Requirements 7.2, 7.3, 7.4, 7.5**

  - [x] 10.3 Write property test for last-unit concurrency
    - **Property 11: Concurrent redemption of the last unit resolves to exactly one winner**
    - **Validates: Requirements 7.6**

  - [x] 10.4 Write property test for redemption idempotency
    - **Property 12: Redemption idempotency key prevents duplicate effects**
    - **Validates: Requirements 7.8**

  - [x] 10.5 Implement redemption failure and refund logic
    - Shared service: refund Transaction for full price, stock + 1, status refunded, guarded by `WHERE status = 'pending'`
    - _Requirements: 7.7, 21.3, 21.5_

  - [x] 10.6 Write property test for refund
    - **Property 13: Failing a Redemption fully refunds it**
    - **Validates: Requirements 7.7, 21.3**

- [x] 11. Implement profile, statistics, and account deletion
  - [x] 11.1 Implement profile, stats, and self-deletion endpoints
    - Get and update Profile with shared display-name validator, daily stats (up to 90 days), summary stats with streak, account deletion that removes personal data and anonymizes Ledger entries
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.7_

  - [x] 11.2 Write property test for display name validation
    - **Property 14: Display name validation is enforced consistently**
    - **Validates: Requirements 8.2, 8.3, 17.1, 17.2**

  - [x] 11.3 Write unit tests for stats and deletion
    - Streak calculation, 90-day limit, anonymization
    - _Requirements: 8.4, 8.5, 8.7_

- [x] 12. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 13. Implement Admin_API
  - [x] 13.1 Implement Audit service and read-only user endpoints
    - Audit_Entry writer that runs inside the action's transaction (rollback and 500 on failure, secrets excluded)
    - Admin router mounting per-feature modules
    - User list with search, filters, sort (page size up to 100), user detail and sub-resources (transactions, step records, redemptions, devices), 404 for unknown user, no hashes or tokens in responses
    - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.6, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 24.1, 24.4, 24.5_

  - [x] 13.2 Implement user edit, status, and role management
    - Profile edit (validation and email conflict), suspend, unsuspend, ban (revoke tokens), unban (Super_Admin), Role assignment, last Super_Admin protection, self-change forbidden, Adjustment_Reason required, push notification on status change
    - _Requirements: 14.7, 14.8, 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.10, 17.11_

  - [x] 13.3 Implement Review_Queue endpoints
    - Pending flagged records and automatic Suspensions (oldest first), approve (triggers Coin_Engine for the record's day), reject, lift or confirm Suspension, conflict for non-flagged, idempotent repeat decisions
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8_

  - [x] 13.4 Write property test for idempotent review decisions
    - **Property 21: Review decisions on a Step_Record are idempotent**
    - **Validates: Requirements 18.8**

  - [x] 13.5 Write property test for non-flagged review rejection
    - **Property 22: Non-flagged Step_Records cannot be reviewed**
    - **Validates: Requirements 18.7**

  - [x] 13.6 Implement manual Coin adjustments
    - Non-zero integer amount with reason, Super_Admin above 10,000, idempotency key, wallet, Transaction and Audit_Entry in one transaction, no update or delete route for Transactions
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6_

  - [x] 13.7 Write property test for adjustment magnitude gating
    - **Property 18: Coin adjustments requiring Super_Admin are gated by magnitude**
    - **Validates: Requirements 19.4**

  - [x] 13.8 Write property test for adjustment idempotency
    - **Property 19: Adjustment idempotency key prevents duplicate Transactions**
    - **Validates: Requirements 19.6**

  - [x] 13.9 Implement Reward management
    - List (active and inactive, redemption counts), create, update, deactivate, stock set with reason, validation, image upload (PNG/JPEG/WebP, max 2 MB, MIME and size check), Audit_Entries
    - _Requirements: 7.11, 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7_

  - [x] 13.10 Implement Redemption management
    - List with status, reward, and date filters, fulfill (details, push, Audit_Entry, idempotent for identical details), fail (reuse refund service), 409 for non-pending
    - _Requirements: 21.1, 21.2, 21.3, 21.4, 21.5, 21.6_

  - [x] 13.11 Implement system configuration endpoints
    - Super_Admin get and set Earning_Rate (1 to 100,000) and Daily_Cap (0 to 10,000) with reason and before/after Audit_Entry, 403 for others
    - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5_

  - [x] 13.12 Implement overview metrics and Audit_Log queries
    - Overview metrics and 90-day trends, Audit_Log list with filters (Super_Admin sees all, Admin sees own)
    - _Requirements: 23.1, 23.2, 23.3, 24.3, 24.6_

  - [x] 13.13 Implement CSV export
    - Super_Admin export honoring user-list filters, formula-injection prefix, RFC 4180 escaping, UTF-8, Audit_Entry with filters and row count
    - _Requirements: 25.1, 25.2, 25.3, 25.4, 25.5_

  - [x] 13.14 Write property test for CSV round trip
    - **Property 20: CSV export round-trips user rows**
    - **Validates: Requirements 25.2, 25.3, 25.6**

  - [x] 13.15 Implement Super_Admin user deletion
    - Reason required, blocked for Administrator accounts, anonymous identifier for Ledger, revoke refresh tokens, delete Device_Tokens, Audit_Entry without email or display name
    - _Requirements: 26.1, 26.2, 26.3, 26.4, 26.6_

  - [x] 13.16 Implement admin network and session security
    - CORS limited to Dashboard_Origin (no CORS headers otherwise), 120 requests per minute per Administrator limit, CSP, X-Content-Type-Options, HSTS headers, refresh token in HttpOnly Secure SameSite=Strict cookie
    - _Requirements: 27.1, 27.2, 27.3, 27.4, 27.5_

  - [x] 13.17 Write unit tests for Admin_API
    - Status transitions, last Super_Admin, self-change, concurrent redemption status change, audit rollback, CORS and rate limit boundaries
    - _Requirements: 14.8, 17.11, 21.5, 24.4, 27.2, 27.3_

- [x] 14. Checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 15. Build the mobile app
  - [x] 15.1 Set up Expo dev client, navigation, and auth
    - Expo app with HealthKit, Health Connect, and notification config plugins
    - Typed API client using shared schemas, login and register screens, tokens in Keychain or Keystore with refresh handling
    - _Requirements: 1.4, 1.6, 1.7, 12.7, 10.1_

  - [x] 15.2 Implement onboarding and permissions
    - Onboarding flow, step-data and notification permission requests, denial explanation with open-settings control, persisted completion per account
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5_

  - [x] 15.3 Implement Step_Tracker health adapters
    - `HealthSourceAdapter` with HealthKit, Health Connect, and pedometer implementations, platform selection, 10 second foreground refresh, tamper indicator detection
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 4.8_

  - [x] 15.4 Implement step sync queue
    - Local queue, serialize with shared schema (ISO 8601 UTC), submit on foreground and background sync, clear only on 2xx, retry on failure
    - _Requirements: 3.5, 3.6, 3.7, 13.3_

  - [x] 15.5 Implement home, marketplace, wallet, profile, and stats screens
    - Home (steps, coins, remaining cap), reward list and redemption with idempotency key, redemption history with voucher details, transactions, profile edit, 7-day stats chart, notification settings
    - _Requirements: 3.9, 6.4, 6.5, 7.1, 7.9, 7.10, 8.1, 8.2, 8.5, 8.6, 9.6_

  - [x] 15.6 Implement push token registration and notification handling
    - Register Device_Token on obtaining a token, handle incoming notifications
    - _Requirements: 9.1, 9.2, 9.4_

  - [x] 15.7 Write unit tests for mobile logic
    - Adapter selection per platform, queue retry behavior, onboarding persistence
    - _Requirements: 3.1, 3.2, 3.3, 3.7, 2.5_

- [x] 16. Build the Admin_Dashboard
  - [x] 16.1 Set up React app, auth, and session handling
    - Vite React app in `apps/admin` using shared schemas, login with MFA, in-memory access token, cookie refresh with transparent renewal, 15 minute idle logout, role-based navigation and action visibility
    - _Requirements: 10.12, 14.12, 14.13, 27.4, 27.6, 27.8_

  - [x] 16.2 Implement overview and user management screens
    - Overview cards and trend charts refreshed every 60 seconds, user list (search, filters, sort, empty state), user detail sections, profile edit, status actions with reason, Coin adjustment with confirmation dialog
    - _Requirements: 15.5, 16.7, 19.7, 23.4, 23.5_

  - [x] 16.3 Implement review, rewards, and redemptions screens
    - Review_Queue actions, reward CRUD with image upload and stock, redemption list with fulfill and fail actions
    - _Requirements: 18.1, 20.1, 21.1_

  - [x] 16.4 Implement config, audit log, export, and deletion screens
    - Config editor (Super_Admin), Audit_Log viewer with filters, CSV export, user deletion requiring typed email confirmation, role assignment
    - _Requirements: 22.1, 24.3, 25.1, 26.5, 14.7_

  - [x] 16.5 Write component tests for Admin_Dashboard
    - Idle timeout, role-based navigation, adjustment and deletion confirmations
    - _Requirements: 14.12, 14.13, 19.7, 26.5_

- [x] 17. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Property tests validate the 22 correctness properties; unit and integration tests cover examples and edge cases
- Admin route modules are separate files mounted by the router created in task 13.1, so tasks in the same wave do not edit the same file

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1"] },
    { "id": 2, "tasks": ["2.2", "2.3", "3.1"] },
    { "id": 3, "tasks": ["3.2", "4.1"] },
    { "id": 4, "tasks": ["4.2", "5.1"] },
    { "id": 5, "tasks": ["5.2"] },
    { "id": 6, "tasks": ["5.3", "5.4", "6.1", "7.1"] },
    { "id": 7, "tasks": ["6.2", "6.3", "7.2", "7.3", "7.4"] },
    { "id": 8, "tasks": ["6.4", "7.5", "9.1"] },
    { "id": 9, "tasks": ["7.6", "7.7", "7.8", "7.9", "7.10", "8.1", "9.2"] },
    { "id": 10, "tasks": ["8.2", "10.1"] },
    { "id": 11, "tasks": ["10.2", "10.3", "10.4", "10.5"] },
    { "id": 12, "tasks": ["10.6", "11.1"] },
    { "id": 13, "tasks": ["11.2", "11.3"] },
    { "id": 14, "tasks": ["12"] },
    { "id": 15, "tasks": ["13.1"] },
    { "id": 16, "tasks": ["13.2"] },
    { "id": 17, "tasks": ["13.3", "13.6", "13.9", "13.10"] },
    { "id": 18, "tasks": ["13.4", "13.5", "13.7", "13.8", "13.11"] },
    { "id": 19, "tasks": ["13.12", "13.13", "13.15"] },
    { "id": 20, "tasks": ["13.14", "13.16"] },
    { "id": 21, "tasks": ["13.17"] },
    { "id": 22, "tasks": ["14"] },
    { "id": 23, "tasks": ["15.1", "16.1"] },
    { "id": 24, "tasks": ["15.2", "15.3", "16.2"] },
    { "id": 25, "tasks": ["15.4", "16.3"] },
    { "id": 26, "tasks": ["15.5", "16.4"] },
    { "id": 27, "tasks": ["15.6"] },
    { "id": 28, "tasks": ["15.7", "16.5"] },
    { "id": 29, "tasks": ["17"] }
  ]
}
```
