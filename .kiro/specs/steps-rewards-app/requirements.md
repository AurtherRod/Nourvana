# Requirements Document

## Introduction

The Steps Rewards App is a Sweatcoin-style system in which users earn virtual coins for walking and moving, then redeem those coins for rewards. The system consists of a React Native mobile app, a Node.js backend API, and a PostgreSQL database, all organized in a single monorepo. Step data is read from device health APIs (Apple HealthKit on iOS, Google Health Connect on Android, with a pedometer fallback), validated by the backend for plausibility, converted to coins under daily caps, and recorded in an append-only wallet ledger. Users spend coins in a rewards marketplace. A React web Admin Dashboard, built as a separate monorepo workspace, lets Administrators manage all user data, review suspected cheating, adjust balances, manage rewards and redemptions, edit system configuration, and view an audit trail. The Admin Dashboard calls the Admin_API, which is the set of admin endpoints of the Backend_API.

## Glossary

- **Mobile_App**: The React Native application running on iOS and Android devices.
- **Backend_API**: The Node.js HTTP service that exposes the system's REST endpoints.
- **Database**: The PostgreSQL database that stores all persistent system data.
- **Auth_Service**: The Backend_API component that registers users, authenticates them, and issues and revokes tokens.
- **Step_Tracker**: The Mobile_App component that reads step data from the Health_Source and submits it to the Backend_API.
- **Health_Source**: The device data provider for steps: Apple HealthKit on iOS, Google Health Connect on Android, or the device pedometer sensor when neither is available.
- **Step_Validator**: The Backend_API component that checks submitted step data for plausibility and flags suspected cheating.
- **Step_Record**: A stored entry holding a user, a time interval, a step count, a data source, and a validation status (accepted, rejected, or flagged).
- **Coin_Engine**: The Backend_API component that converts accepted steps into coins using the earning rules.
- **Coin**: The virtual currency earned by users, stored as a whole number.
- **Earning_Rate**: The configured number of steps required to earn one Coin.
- **Daily_Cap**: The configured maximum number of Coins a user can earn in one UTC calendar day.
- **Wallet**: A per-user account holding the user's current Coin balance.
- **Ledger**: The append-only table of Transactions from which the Wallet balance is derived.
- **Transaction**: A Ledger entry with a user, a signed Coin amount, a type (earn, redeem, refund, adjustment), a reference, and a creation timestamp.
- **Reward**: A marketplace item with a title, description, Coin price, stock quantity, and active status.
- **Redemption**: A record of a user exchanging Coins for a Reward, with a status (pending, fulfilled, failed, refunded).
- **Marketplace**: The Backend_API and Mobile_App feature that lists Rewards and processes Redemptions.
- **Notification_Service**: The Backend_API component that sends push notifications to user devices.
- **Device_Token**: A push notification token registered by the Mobile_App for a user's device.
- **Profile**: A user's display name, avatar, and account settings.
- **Monorepo**: The single repository at the workspace root containing the Mobile_App, Backend_API, and shared packages.
- **Shared_Package**: A workspace package imported by the Mobile_App, the Backend_API, and the Admin_Dashboard, containing shared types and validation schemas.
- **Admin_Dashboard**: The React web application in the `apps/admin` workspace used by Administrators to manage the system.
- **Admin_API**: The set of Backend_API endpoints under the `/admin` path prefix that serve the Admin_Dashboard and require an Administrator role.
- **Administrator**: A user account holding at least one of the roles Support, Admin, or Super_Admin.
- **Role**: A permission level assigned to an account. The roles are User (default), Support, Admin, and Super_Admin.
- **Support**: A Role that grants read-only access to user data and the ability to review flagged Step_Records.
- **Admin**: A Role that grants all Support permissions plus user editing, user status changes, Coin adjustments, Reward management, and Redemption management.
- **Super_Admin**: A Role that grants all Admin permissions plus system configuration editing, Role assignment, user deletion, and CSV export.
- **User_Status**: The state of a user account: active, suspended, or banned.
- **Suspension**: A restriction on a user that prevents Coin earning, either applied automatically under Requirement 4 or applied by an Administrator.
- **Ban**: A restriction on a user that prevents login and Coin earning.
- **Review_Queue**: The list of flagged Step_Records and automatic Suspensions awaiting an Administrator decision.
- **Audit_Log**: The append-only table of Audit_Entries recording every state-changing Administrator action.
- **Audit_Entry**: An Audit_Log record with the Administrator identifier, action type, target type, target identifier, reason, before and after values, request identifier, and UTC timestamp.
- **Adjustment_Reason**: A mandatory free-text string of 5 to 500 characters that explains an administrative change.
- **Dashboard_Origin**: The configured web origin from which the Admin_Dashboard is served.

## Requirements

### Requirement 1: User Registration and Authentication

**User Story:** As a new user, I want to sign up and log in securely, so that my steps and coins are tied to my account.

#### Acceptance Criteria

1. WHEN a user submits a valid email address and a password of at least 8 characters, THE Auth_Service SHALL create a user account and a Wallet with a balance of 0 Coins.
2. IF a registration request contains an email address that already exists, THEN THE Auth_Service SHALL reject the request with a conflict error.
3. THE Auth_Service SHALL store passwords only as salted hashes produced by a password hashing algorithm designed for credential storage.
4. WHEN a user submits valid credentials, THE Auth_Service SHALL return an access token valid for 15 minutes and a refresh token valid for 30 days.
5. IF a login request contains invalid credentials, THEN THE Auth_Service SHALL return an authentication error that does not reveal whether the email address exists.
6. WHEN a valid refresh token is submitted, THE Auth_Service SHALL issue a new access token and rotate the refresh token.
7. WHEN a user logs out, THE Auth_Service SHALL revoke the submitted refresh token.
8. IF a request to a protected endpoint lacks a valid access token, THEN THE Backend_API SHALL respond with HTTP status 401.
9. IF a client sends more than 10 login attempts within 1 minute from one IP address, THEN THE Backend_API SHALL respond with HTTP status 429 for further login attempts until the minute elapses.
10. WHERE social sign-in is enabled, THE Auth_Service SHALL authenticate users through Apple Sign-In on iOS and Google Sign-In on Android.

### Requirement 2: Onboarding and Permissions

**User Story:** As a new user, I want a guided onboarding that explains the app and requests the required permissions, so that I can start earning right away.

#### Acceptance Criteria

1. WHEN a user opens the Mobile_App for the first time after registration, THE Mobile_App SHALL display an onboarding flow that explains step tracking, coin earning, and rewards.
2. WHEN the onboarding flow reaches the permissions step, THE Mobile_App SHALL request read access to step data from the Health_Source.
3. WHEN the onboarding flow reaches the permissions step, THE Mobile_App SHALL request permission to send push notifications.
4. IF the user denies step data permission, THEN THE Mobile_App SHALL display an explanation of why the permission is needed and a control that opens the device settings.
5. WHEN a user completes onboarding, THE Mobile_App SHALL store the completion state so that onboarding is not shown again for that account.

### Requirement 3: Step Tracking from Device Health APIs

**User Story:** As a user, I want the app to read my steps from my phone's health data, so that I earn coins without manual entry.

#### Acceptance Criteria

1. WHERE the device runs iOS, THE Step_Tracker SHALL read step counts from Apple HealthKit.
2. WHERE the device runs Android and Health Connect is available, THE Step_Tracker SHALL read step counts from Google Health Connect.
3. WHERE the device runs Android and Health Connect is unavailable, THE Step_Tracker SHALL read step counts from the device pedometer sensor.
4. WHILE the Mobile_App is in the foreground, THE Step_Tracker SHALL refresh the displayed step count for the current day at intervals of 10 seconds or less.
5. WHEN the Mobile_App enters the foreground or a background sync event fires, THE Step_Tracker SHALL submit step intervals recorded since the last successful submission to the Backend_API.
6. THE Step_Tracker SHALL include in each submitted interval the start time, end time, step count, data source, and a device identifier.
7. IF a submission to the Backend_API fails due to a network error, THEN THE Step_Tracker SHALL retain the interval locally and retry the submission on the next sync.
8. WHEN the Backend_API receives a step interval that matches an already stored interval for the same user and device, THE Backend_API SHALL ignore the duplicate and return the existing Step_Record.
9. WHEN the Mobile_App displays the home screen, THE Mobile_App SHALL show today's step count, today's earned Coins, and the remaining Daily_Cap.

### Requirement 4: Step Validation and Anti-Cheat

**User Story:** As the operator, I want implausible or manipulated step data rejected, so that coins are earned only for real movement.

#### Acceptance Criteria

1. WHEN the Backend_API receives a step interval, THE Step_Validator SHALL validate the interval before any Coins are awarded for it.
2. IF a step interval has an end time earlier than or equal to its start time, THEN THE Step_Validator SHALL reject the interval.
3. IF a step interval has an end time later than the server time at receipt plus 5 minutes, THEN THE Step_Validator SHALL reject the interval.
4. IF a step interval implies a cadence above 4 steps per second, THEN THE Step_Validator SHALL mark the Step_Record as rejected.
5. IF a user's accepted steps exceed 50,000 within one UTC calendar day, THEN THE Step_Validator SHALL mark further Step_Records for that day as flagged.
6. IF two intervals from the same user on different devices overlap in time, THEN THE Step_Validator SHALL mark the later-received Step_Record as flagged.
7. IF a step interval is reported with a data source flag indicating manual entry in the Health_Source, THEN THE Step_Validator SHALL mark the Step_Record as rejected.
8. WHERE the device is rooted, jailbroken, or reports a mock location or emulator environment, THE Step_Tracker SHALL include a tamper indicator in each submission.
9. IF a submission carries a tamper indicator, THEN THE Step_Validator SHALL mark the Step_Record as flagged.
10. THE Coin_Engine SHALL award Coins only for Step_Records with an accepted status.
11. WHEN the Step_Validator rejects or flags a Step_Record, THE Backend_API SHALL store the reason code with the Step_Record.
12. IF a user accumulates 5 flagged Step_Records within 7 days, THEN THE Backend_API SHALL suspend Coin earning for that user and record the suspension for administrative review.

### Requirement 5: Coin Earning Rules and Daily Caps

**User Story:** As a user, I want to earn coins for my accepted steps within clear daily limits, so that I understand how much I can earn.

#### Acceptance Criteria

1. WHEN a Step_Record is accepted, THE Coin_Engine SHALL award floor(accepted steps divided by Earning_Rate) Coins, carrying the remainder steps forward to the next award calculation for that user.
2. THE Coin_Engine SHALL read the Earning_Rate and the Daily_Cap from configuration stored in the Database.
3. THE Coin_Engine SHALL apply the default Earning_Rate of 1,000 steps per Coin and the default Daily_Cap of 10 Coins.
4. IF an award would raise a user's Coins earned in the current UTC calendar day above the Daily_Cap, THEN THE Coin_Engine SHALL award only the Coins remaining under the Daily_Cap.
5. WHEN the Coin_Engine awards Coins, THE Coin_Engine SHALL create one earn Transaction that references the originating Step_Records.
6. WHEN the Coin_Engine awards Coins, THE Coin_Engine SHALL update the Wallet balance and create the Transaction in a single database transaction.
7. WHEN the same Step_Record is processed more than once, THE Coin_Engine SHALL award Coins for it exactly once.
8. WHEN a new UTC calendar day begins, THE Coin_Engine SHALL count Coins earned for the new day from zero.
9. WHILE Coin earning is suspended for a user, THE Coin_Engine SHALL award 0 Coins to that user.

### Requirement 6: Wallet and Transaction Ledger

**User Story:** As a user, I want to see my coin balance and every transaction, so that I can trust how my balance was calculated.

#### Acceptance Criteria

1. THE Ledger SHALL be append-only, with no updates or deletions of Transactions permitted through the Backend_API.
2. THE Backend_API SHALL maintain each Wallet balance equal to the sum of the Coin amounts of that user's Transactions.
3. IF a Transaction would reduce a Wallet balance below 0, THEN THE Backend_API SHALL reject the Transaction and leave the Wallet unchanged.
4. WHEN an authenticated user requests the wallet endpoint, THE Backend_API SHALL return the user's current balance and lifetime Coins earned.
5. WHEN an authenticated user requests transaction history, THE Backend_API SHALL return that user's Transactions in descending creation order, paginated with a page size of up to 50.
6. WHEN two concurrent Transactions affect the same Wallet, THE Backend_API SHALL serialize them so that the resulting balance equals the sum of both amounts applied to the prior balance.
7. WHEN a correction is needed, THE Backend_API SHALL record a new adjustment Transaction in place of modifying an existing Transaction.

### Requirement 7: Rewards Marketplace

**User Story:** As a user, I want to browse rewards and redeem my coins for them, so that my walking earns me something real.

#### Acceptance Criteria

1. WHEN an authenticated user requests the Marketplace, THE Backend_API SHALL return all active Rewards with title, description, image, Coin price, and availability, paginated with a page size of up to 50.
2. WHEN a user submits a redemption for a Reward, THE Backend_API SHALL verify that the Reward is active, that stock is greater than 0, and that the Wallet balance is at least the Reward's Coin price.
3. WHEN a redemption passes verification, THE Backend_API SHALL, in a single database transaction, create a redeem Transaction, reduce the Reward stock by 1, and create a Redemption with status pending.
4. IF the Wallet balance is lower than the Reward's Coin price, THEN THE Backend_API SHALL reject the redemption with an insufficient-balance error.
5. IF the Reward stock is 0, THEN THE Backend_API SHALL reject the redemption with an out-of-stock error.
6. WHEN two users redeem the last unit of a Reward concurrently, THE Backend_API SHALL complete exactly one of the redemptions and reject the other with an out-of-stock error.
7. WHEN a Redemption is marked failed, THE Backend_API SHALL create a refund Transaction for the full Coin price, restore the Reward stock by 1, and set the Redemption status to refunded.
8. WHEN a redemption request includes an idempotency key that was already used by the same user, THE Backend_API SHALL return the original Redemption without creating a new Transaction.
9. WHEN a Redemption is fulfilled, THE Backend_API SHALL store the fulfillment details, such as a voucher code, and make them visible to the user in the Mobile_App.
10. WHEN an authenticated user requests redemption history, THE Backend_API SHALL return that user's Redemptions with their statuses in descending creation order.
11. WHEN an Administrator with the Admin Role or higher creates, updates, or deactivates a Reward through the Admin_API, THE Backend_API SHALL persist the change. (The Admin_Dashboard reuses these endpoints; see Requirement 19.)
12. IF a caller without the Role required by an Admin_API endpoint calls that endpoint, THEN THE Backend_API SHALL respond with HTTP status 403.

### Requirement 8: Profile, History, and Statistics

**User Story:** As a user, I want to see my profile, activity history, and stats, so that I can track my progress and stay motivated.

#### Acceptance Criteria

1. WHEN an authenticated user requests the Profile, THE Backend_API SHALL return the display name, avatar URL, email address, and account creation date.
2. WHEN a user updates the display name to a string of 1 to 50 characters, THE Backend_API SHALL persist the new display name.
3. IF a Profile update contains a display name outside 1 to 50 characters, THEN THE Backend_API SHALL reject the update with a validation error.
4. WHEN an authenticated user requests daily statistics for a date range of up to 90 days, THE Backend_API SHALL return for each day the accepted steps and the Coins earned.
5. WHEN an authenticated user requests summary statistics, THE Backend_API SHALL return total lifetime steps, total lifetime Coins earned, total Coins redeemed, and the current consecutive-day streak of days with at least 1 earned Coin.
6. WHEN the Mobile_App displays the statistics screen, THE Mobile_App SHALL present the daily statistics for the last 7 days as a chart.
7. WHEN an authenticated user requests account deletion, THE Backend_API SHALL delete the user's personal data and anonymize that user's Ledger entries.

### Requirement 9: Notifications

**User Story:** As a user, I want timely notifications, so that I know when I earn coins and when my redemptions change.

#### Acceptance Criteria

1. WHEN the Mobile_App obtains a push token, THE Mobile_App SHALL register the Device_Token with the Backend_API.
2. WHEN the Coin_Engine awards Coins, THE Notification_Service SHALL send a push notification stating the number of Coins earned.
3. WHEN a user reaches the Daily_Cap, THE Notification_Service SHALL send a push notification stating that the cap is reached.
4. WHEN a Redemption changes status, THE Notification_Service SHALL send a push notification stating the new status.
5. WHERE a user has enabled daily reminders, THE Notification_Service SHALL send a reminder at the user's chosen local time on days when the user has earned 0 Coins.
6. WHEN a user disables a notification category in settings, THE Notification_Service SHALL stop sending notifications of that category to that user.
7. IF the push provider reports a Device_Token as invalid, THEN THE Notification_Service SHALL delete that Device_Token.
8. IF a push delivery fails, THEN THE Notification_Service SHALL retry up to 3 times and record the final failure without blocking the originating operation.

### Requirement 10: Monorepo Structure and Shared Packages

**User Story:** As a developer, I want a well-organized monorepo with shared code, so that the mobile app and backend stay consistent and are easy to build and test.

#### Acceptance Criteria

1. THE Monorepo SHALL contain an `apps/mobile` workspace for the Mobile_App, an `apps/api` workspace for the Backend_API, an `apps/admin` workspace for the Admin_Dashboard, and a `packages/shared` workspace for the Shared_Package.
2. THE Monorepo SHALL use a single package manager workspace configuration at the repository root that installs all workspace dependencies with one command.
3. THE Shared_Package SHALL define the TypeScript types and request and response validation schemas used by both the Mobile_App and the Backend_API.
4. THE Monorepo SHALL write all workspace source code in TypeScript with strict type checking enabled.
5. THE Monorepo SHALL provide root-level scripts to build, lint, type-check, and test all workspaces.
6. THE Monorepo SHALL provide root-level scripts to start the Backend_API, the Mobile_App, and the Admin_Dashboard in development mode.
7. THE Backend_API SHALL manage Database schema changes through versioned migration files stored in the Monorepo.
8. THE Monorepo SHALL provide a Docker Compose configuration that starts a local PostgreSQL instance for development.
9. THE Monorepo SHALL provide a documented example environment file that lists every environment variable required by the Backend_API, Mobile_App, and Admin_Dashboard, including the Dashboard_Origin and the Admin_API base URL, excluding secret values.
10. THE Backend_API SHALL validate every incoming request body, query, and path parameter against a schema from the Shared_Package before processing.
11. IF a request fails schema validation, THEN THE Backend_API SHALL respond with HTTP status 400 and a body that identifies each invalid field.
12. THE Admin_Dashboard SHALL be a React application written in TypeScript with strict type checking enabled that imports its types and request and response schemas from the Shared_Package.
13. THE Monorepo SHALL include the `apps/admin` workspace in the root-level build, lint, type-check, and test scripts.

### Requirement 11: Data Persistence and Integrity

**User Story:** As the operator, I want reliable, consistent data storage, so that balances and records are never lost or corrupted.

#### Acceptance Criteria

1. THE Database SHALL store users, Step_Records, Transactions, Wallets, Rewards, Redemptions, Device_Tokens, and configuration values in PostgreSQL tables with primary keys and foreign key constraints.
2. THE Database SHALL enforce a unique constraint on user email addresses, case-insensitively.
3. THE Database SHALL enforce a check constraint that Wallet balances are greater than or equal to 0.
4. THE Database SHALL enforce a unique constraint on the combination of user, device identifier, start time, and end time of Step_Records.
5. THE Database SHALL enforce a unique constraint on the combination of user and idempotency key for Redemptions.
6. IF a database operation fails within a multi-step operation, THEN THE Backend_API SHALL roll back all changes made by that operation.
7. THE Backend_API SHALL store all timestamps in UTC.

### Requirement 12: API Quality and Observability

**User Story:** As a developer and operator, I want consistent error handling and logging, so that the system is secure and diagnosable.

#### Acceptance Criteria

1. THE Backend_API SHALL return errors in a consistent JSON structure containing an error code and a message.
2. THE Backend_API SHALL serve all endpoints over HTTPS in production.
3. WHEN the Backend_API handles a request, THE Backend_API SHALL log the request identifier, route, status code, and duration, excluding passwords, tokens, and personal health data values.
4. IF an unhandled error occurs while processing a request, THEN THE Backend_API SHALL respond with HTTP status 500 and a generic message that omits internal details.
5. WHEN a client calls the health check endpoint, THE Backend_API SHALL respond with HTTP status 200 if the Database connection is available and HTTP status 503 otherwise.
6. THE Backend_API SHALL provide an OpenAPI description of all endpoints.
7. THE Mobile_App SHALL store access and refresh tokens in the platform secure storage (iOS Keychain or Android Keystore).

### Requirement 13: Step Data Parsing and Serialization

**User Story:** As a developer, I want the step submission payload to be parsed and printed consistently, so that data exchanged between the Mobile_App and Backend_API is never corrupted.

#### Acceptance Criteria

1. WHEN a step submission payload in JSON is received, THE Backend_API SHALL parse it into a typed step submission object using the Shared_Package schema.
2. IF a step submission payload does not conform to the Shared_Package schema, THEN THE Backend_API SHALL return a descriptive validation error.
3. THE Step_Tracker SHALL serialize step submission objects into JSON that conforms to the Shared_Package schema, with timestamps in ISO 8601 UTC format.
4. FOR ALL valid step submission objects, serializing, then parsing, then serializing SHALL produce an equivalent object (round-trip property).

### Requirement 14: Administrator Authentication and Role-Based Access

**User Story:** As an operator, I want only authorized staff to sign in to the Admin_Dashboard with permissions matching their Role, so that user data is protected.

#### Acceptance Criteria

1. THE Backend_API SHALL store a Role for every user account, with User as the default Role.
2. WHEN an Administrator submits valid credentials to the admin login endpoint, THE Auth_Service SHALL return an access token valid for 10 minutes and a refresh token valid for 8 hours.
3. IF an account with the User Role submits credentials to the admin login endpoint, THEN THE Auth_Service SHALL return an authentication error that is identical to the error for invalid credentials.
4. IF a request to an Admin_API endpoint lacks a valid access token, THEN THE Backend_API SHALL respond with HTTP status 401.
5. IF an authenticated caller lacks the Role required by an Admin_API endpoint, THEN THE Backend_API SHALL respond with HTTP status 403 and record the denied attempt in the Audit_Log.
6. THE Backend_API SHALL evaluate the Role of the caller from the Database on every Admin_API request.
7. WHEN a Super_Admin assigns or removes a Role for an account, THE Backend_API SHALL persist the change and create an Audit_Entry.
8. IF a Super_Admin attempts to remove the Super_Admin Role from the last remaining Super_Admin, THEN THE Backend_API SHALL reject the change with a conflict error.
9. IF a client sends more than 5 admin login attempts within 1 minute from one IP address, THEN THE Backend_API SHALL respond with HTTP status 429 for further admin login attempts until the minute elapses.
10. WHEN an Administrator logs out of the Admin_Dashboard, THE Auth_Service SHALL revoke the submitted refresh token.
11. WHEN an Administrator account is changed to the banned User_Status or has its Administrator Role removed, THE Auth_Service SHALL revoke all refresh tokens of that account.
12. WHILE an Administrator has had no Admin_Dashboard activity for 15 minutes, THE Admin_Dashboard SHALL end the session and display the login screen.
13. THE Admin_Dashboard SHALL display only the navigation entries and action controls permitted by the Role of the signed-in Administrator.

### Requirement 15: User List, Search, and Filtering

**User Story:** As an Administrator, I want to find users quickly, so that I can manage specific accounts.

#### Acceptance Criteria

1. WHEN a Support Administrator or higher requests the user list, THE Admin_API SHALL return users paginated with a page size of up to 100.
2. WHEN a search term is supplied, THE Admin_API SHALL return users whose email address or display name contains the term, case-insensitively.
3. WHEN a User_Status filter, Role filter, or registration date range filter is supplied, THE Admin_API SHALL return only users matching all supplied filters.
4. WHEN a sort field of registration date, lifetime Coins earned, or balance and a sort direction are supplied, THE Admin_API SHALL return users in that order.
5. WHEN the user list returns no matching users, THE Admin_Dashboard SHALL display an empty-state message.
6. THE Admin_API SHALL exclude password hashes and tokens from every user response.

### Requirement 16: User Detail View

**User Story:** As an Administrator, I want a complete view of one user's data, so that I can investigate issues and support requests.

#### Acceptance Criteria

1. WHEN a Support Administrator or higher requests a user by identifier, THE Admin_API SHALL return the user's Profile, Role, User_Status, Wallet balance, and lifetime Coins earned.
2. WHEN a Support Administrator or higher requests the Transactions of a user, THE Admin_API SHALL return them in descending creation order, paginated with a page size of up to 100.
3. WHEN a Support Administrator or higher requests the Step_Records of a user, THE Admin_API SHALL return them with validation status and reason code, in descending start time order, paginated with a page size of up to 100, optionally filtered by validation status and date range.
4. WHEN a Support Administrator or higher requests the Redemptions of a user, THE Admin_API SHALL return them with status in descending creation order, paginated with a page size of up to 100.
5. WHEN a Support Administrator or higher requests the devices of a user, THE Admin_API SHALL return each device identifier, platform, last sync time, and whether the device has a registered Device_Token.
6. IF a requested user identifier does not exist, THEN THE Admin_API SHALL respond with HTTP status 404.
7. THE Admin_Dashboard SHALL present the user detail data in separate sections for Profile, Wallet, Ledger, Step_Records, Redemptions, and devices.

### Requirement 17: User Profile Editing and Account Status Management

**User Story:** As an Administrator, I want to edit user profiles and restrict abusive accounts, so that I can resolve support cases and protect the system.

#### Acceptance Criteria

1. WHEN an Admin Administrator or higher submits a Profile change with a display name of 1 to 50 characters, THE Admin_API SHALL persist the change and create an Audit_Entry containing the before and after values.
2. IF an Admin Profile edit contains a display name outside 1 to 50 characters or an email address that already exists, THEN THE Admin_API SHALL reject the edit with a validation error or conflict error respectively.
3. WHEN an Admin Administrator or higher suspends a user with an Adjustment_Reason, THE Admin_API SHALL set the User_Status to suspended and create an Audit_Entry.
4. WHEN an Admin Administrator or higher unsuspends a user with an Adjustment_Reason, THE Admin_API SHALL set the User_Status to active and create an Audit_Entry.
5. WHEN an Admin Administrator or higher bans a user with an Adjustment_Reason, THE Admin_API SHALL set the User_Status to banned, revoke all refresh tokens of that user, and create an Audit_Entry.
6. WHEN a Super_Admin lifts a Ban with an Adjustment_Reason, THE Admin_API SHALL set the User_Status to active and create an Audit_Entry.
7. IF a status change request lacks an Adjustment_Reason, THEN THE Admin_API SHALL reject the request with a validation error.
8. WHILE a user has the suspended or banned User_Status, THE Coin_Engine SHALL award 0 Coins to that user.
9. WHILE a user has the banned User_Status, THE Auth_Service SHALL reject login attempts and refresh attempts for that user with an authentication error.
10. WHEN a user's User_Status changes, THE Notification_Service SHALL send a push notification to that user stating the new status.
11. IF an Administrator attempts to change the User_Status or Role of the Administrator's own account, THEN THE Admin_API SHALL reject the request with a forbidden error.

### Requirement 18: Review of Flagged Step Records and Suspensions

**User Story:** As an Administrator, I want to review flagged step data and automatic suspensions, so that legitimate users are paid and cheaters are stopped.

#### Acceptance Criteria

1. WHEN a Support Administrator or higher requests the Review_Queue, THE Admin_API SHALL return pending flagged Step_Records and automatic Suspensions, paginated with a page size of up to 100, oldest first.
2. WHEN a Support Administrator or higher approves a flagged Step_Record with an Adjustment_Reason, THE Admin_API SHALL set the Step_Record status to accepted, trigger Coin_Engine processing for that Step_Record, and create an Audit_Entry.
3. WHEN a Support Administrator or higher rejects a flagged Step_Record with an Adjustment_Reason, THE Admin_API SHALL set the Step_Record status to rejected and create an Audit_Entry.
4. WHEN an Administrator approves a Step_Record, THE Coin_Engine SHALL apply the Earning_Rate and the Daily_Cap of the UTC calendar day of that Step_Record.
5. WHEN an Admin Administrator or higher lifts an automatic Suspension with an Adjustment_Reason, THE Admin_API SHALL restore Coin earning for that user and create an Audit_Entry.
6. WHEN an Admin Administrator or higher confirms an automatic Suspension with an Adjustment_Reason, THE Admin_API SHALL set the User_Status to suspended and create an Audit_Entry.
7. IF a Step_Record that is not flagged is submitted for review, THEN THE Admin_API SHALL reject the request with a conflict error.
8. WHEN a review decision is submitted for a Step_Record that already has a decision, THE Admin_API SHALL return the existing decision without creating a new Audit_Entry.

### Requirement 19: Manual Coin Adjustments

**User Story:** As an Administrator, I want to credit or debit a user's coins with a recorded reason, so that I can correct errors without altering history.

#### Acceptance Criteria

1. WHEN an Admin Administrator or higher submits a Coin adjustment with a non-zero integer amount and an Adjustment_Reason, THE Admin_API SHALL create an adjustment Transaction for the signed amount, update the Wallet balance, and create an Audit_Entry in a single database transaction.
2. IF an adjustment request lacks an Adjustment_Reason or has an amount of 0, THEN THE Admin_API SHALL reject the request with a validation error.
3. IF a negative adjustment would reduce the Wallet balance below 0, THEN THE Admin_API SHALL reject the request and leave the Wallet unchanged.
4. IF the absolute amount of an adjustment exceeds 10,000 Coins, THEN THE Admin_API SHALL require the caller to hold the Super_Admin Role.
5. THE Admin_API SHALL provide no endpoint that updates or deletes an existing Transaction.
6. WHEN an adjustment request includes an idempotency key that was already used by the same Administrator, THE Admin_API SHALL return the original adjustment Transaction without creating a new one.
7. THE Admin_Dashboard SHALL display a confirmation dialog stating the user, the signed amount, and the resulting balance before submitting a Coin adjustment.

### Requirement 20: Reward and Stock Management

**User Story:** As an Administrator, I want to manage the rewards catalog and stock, so that the Marketplace stays accurate.

#### Acceptance Criteria

1. WHEN an Admin Administrator or higher requests the Reward list, THE Admin_API SHALL return active and inactive Rewards with stock, Coin price, and Redemption counts, paginated with a page size of up to 100.
2. WHEN an Admin Administrator or higher creates a Reward with a title of 1 to 100 characters, a Coin price that is a positive integer, and a stock quantity that is an integer of at least 0, THE Admin_API SHALL persist the Reward and create an Audit_Entry.
3. WHEN an Admin Administrator or higher updates a Reward, THE Admin_API SHALL persist the change and create an Audit_Entry containing the before and after values.
4. WHEN an Admin Administrator or higher deactivates a Reward, THE Admin_API SHALL set the Reward to inactive, retain existing Redemptions of that Reward, and create an Audit_Entry.
5. WHEN an Admin Administrator or higher sets the stock of a Reward to an integer of at least 0 with an Adjustment_Reason, THE Admin_API SHALL persist the stock quantity and create an Audit_Entry.
6. IF a Reward request contains a negative stock quantity or a Coin price that is not a positive integer, THEN THE Admin_API SHALL reject the request with a validation error.
7. WHEN an Admin Administrator or higher uploads a Reward image, THE Admin_API SHALL accept only PNG, JPEG, or WebP files of up to 2 MB.

### Requirement 21: Redemption Management

**User Story:** As an Administrator, I want to fulfill or fail redemptions, so that users receive their rewards or get their coins back.

#### Acceptance Criteria

1. WHEN an Admin Administrator or higher requests the Redemption list, THE Admin_API SHALL return Redemptions filtered by status, Reward, and date range, paginated with a page size of up to 100.
2. WHEN an Admin Administrator or higher fulfills a pending Redemption with fulfillment details such as a voucher code, THE Admin_API SHALL set the status to fulfilled, store the fulfillment details, send a push notification to the user, and create an Audit_Entry.
3. WHEN an Admin Administrator or higher marks a pending Redemption as failed with an Adjustment_Reason, THE Admin_API SHALL apply the refund behavior defined in Requirement 7 criterion 7 and create an Audit_Entry.
4. IF a status change is requested for a Redemption that is not pending, THEN THE Admin_API SHALL reject the request with a conflict error.
5. WHEN two Administrators change the status of the same Redemption concurrently, THE Admin_API SHALL complete exactly one change and reject the other with a conflict error.
6. WHEN a fulfillment request is submitted for an already fulfilled Redemption with identical fulfillment details, THE Admin_API SHALL return the existing Redemption without creating a new Audit_Entry.

### Requirement 22: System Configuration Management

**User Story:** As a Super_Admin, I want to change earning parameters, so that I can tune the economy without a deployment.

#### Acceptance Criteria

1. WHEN a Super_Admin requests the system configuration, THE Admin_API SHALL return the current Earning_Rate and Daily_Cap.
2. WHEN a Super_Admin submits an Earning_Rate that is an integer from 1 to 100,000 and a Daily_Cap that is an integer from 0 to 10,000 with an Adjustment_Reason, THE Admin_API SHALL persist the values and create an Audit_Entry containing the before and after values.
3. IF a configuration request contains a value outside the allowed range, THEN THE Admin_API SHALL reject the request with a validation error.
4. WHEN the Earning_Rate or Daily_Cap changes, THE Coin_Engine SHALL apply the new values to Step_Records processed after the change and leave existing Transactions unchanged.
5. IF an Admin or Support Administrator requests a configuration change, THEN THE Admin_API SHALL respond with HTTP status 403.

### Requirement 23: Dashboard Overview Metrics

**User Story:** As an Administrator, I want an overview of system health and activity, so that I can spot problems and trends.

#### Acceptance Criteria

1. WHEN a Support Administrator or higher requests the overview, THE Admin_API SHALL return the total number of users, daily active users for the current UTC calendar day, total accepted steps for the current UTC calendar day, total Coins issued, total Coins redeemed, the number of pending Redemptions, and the number of Step_Records in the Review_Queue.
2. THE Admin_API SHALL count a user as a daily active user when that user has at least one Step_Record received on the current UTC calendar day.
3. WHEN a Support Administrator or higher requests metric trends for a date range of up to 90 days, THE Admin_API SHALL return for each UTC calendar day the new users, daily active users, accepted steps, Coins issued, and Coins redeemed.
4. WHEN the Admin_Dashboard displays the overview screen, THE Admin_Dashboard SHALL present the metrics as summary cards and the trends as charts.
5. WHILE the overview screen is displayed, THE Admin_Dashboard SHALL refresh the metrics at intervals of 60 seconds.

### Requirement 24: Audit Log

**User Story:** As an operator, I want a tamper-resistant record of every administrative action, so that I can review who changed what and when.

#### Acceptance Criteria

1. WHEN an Administrator performs a state-changing Admin_API action, THE Backend_API SHALL create an Audit_Entry in the same database transaction as the action.
2. THE Audit_Log SHALL be append-only, with no updates or deletions of Audit_Entries permitted through the Backend_API.
3. WHEN a Super_Admin requests the Audit_Log, THE Admin_API SHALL return Audit_Entries in descending timestamp order, paginated with a page size of up to 100, filtered by Administrator, action type, target, and date range.
4. IF an Audit_Entry cannot be written, THEN THE Backend_API SHALL roll back the action and respond with HTTP status 500.
5. THE Backend_API SHALL exclude passwords, tokens, and password hashes from Audit_Entry values.
6. WHEN an Admin Administrator requests the Audit_Log, THE Admin_API SHALL return only the Audit_Entries created by that Administrator.

### Requirement 25: CSV Export of User Data

**User Story:** As a Super_Admin, I want to export user data, so that I can perform offline analysis and reporting.

#### Acceptance Criteria

1. WHEN a Super_Admin requests a user export with optional filters from Requirement 15, THE Admin_API SHALL return a CSV file with one row per matching user containing user identifier, email address, display name, Role, User_Status, registration date, Wallet balance, lifetime steps, and lifetime Coins earned.
2. THE Admin_API SHALL prefix any CSV cell that starts with =, +, -, or @ with a single quote character to prevent formula injection.
3. THE Admin_API SHALL encode CSV files as UTF-8 and escape fields containing commas, quotes, or line breaks according to RFC 4180.
4. WHEN a user export completes, THE Backend_API SHALL create an Audit_Entry containing the filters and the row count.
5. IF an Administrator below the Super_Admin Role requests an export, THEN THE Admin_API SHALL respond with HTTP status 403.
6. FOR ALL sets of user rows, generating a CSV and then parsing the CSV SHALL produce rows equivalent to the original rows after formula-injection prefixing is reversed (round-trip property).

### Requirement 26: User Deletion and Anonymization

**User Story:** As a Super_Admin, I want to delete or anonymize a user's data on request, so that the system meets privacy obligations.

#### Acceptance Criteria

1. WHEN a Super_Admin submits a deletion request for a user with an Adjustment_Reason, THE Admin_API SHALL apply the deletion behavior defined in Requirement 8 criterion 7 and create an Audit_Entry.
2. THE Admin_API SHALL retain Ledger entries of a deleted user with the user reference replaced by an anonymous identifier.
3. WHEN a user is deleted, THE Backend_API SHALL revoke all refresh tokens and delete all Device_Tokens of that user.
4. IF a deletion is requested for an account holding an Administrator Role, THEN THE Admin_API SHALL reject the request with a conflict error until the Role is removed.
5. THE Admin_Dashboard SHALL require the Super_Admin to type the user's email address into a confirmation field before submitting a deletion request.
6. THE Audit_Entry for a deletion SHALL reference the anonymous identifier of the deleted user and exclude the user's email address and display name.

### Requirement 27: Admin Session Security and Network Controls

**User Story:** As an operator, I want the admin surface hardened, so that a compromise of one session or origin does not expose all user data.

#### Acceptance Criteria

1. THE Backend_API SHALL accept cross-origin requests to Admin_API endpoints only from the Dashboard_Origin.
2. IF a cross-origin request to an Admin_API endpoint comes from an origin other than the Dashboard_Origin, THEN THE Backend_API SHALL omit CORS permission headers from the response.
3. IF an Administrator sends more than 120 Admin_API requests within 1 minute, THEN THE Backend_API SHALL respond with HTTP status 429 for further requests from that Administrator until the minute elapses.
4. THE Admin_Dashboard SHALL keep the access token in memory only and hold the refresh token in an HttpOnly, Secure, SameSite=Strict cookie.
5. THE Backend_API SHALL send Content-Security-Policy, X-Content-Type-Options, and Strict-Transport-Security headers on responses to the Admin_Dashboard.
6. WHEN the access token expires during an active Admin_Dashboard session, THE Admin_Dashboard SHALL obtain a new access token with the refresh token without requiring the Administrator to log in again.
7. IF a refresh token is reused after rotation, THEN THE Auth_Service SHALL revoke all refresh tokens of that Administrator and create an Audit_Entry.
8. WHERE multi-factor authentication is enabled, THE Auth_Service SHALL require a valid time-based one-time password for admin login.
9. WHEN a Super_Admin account performs an Admin_API request, THE Admin_API SHALL require that the account has multi-factor authentication enabled.
