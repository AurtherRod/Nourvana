# Nourvana

Step-tracking rewards app. Users earn coins for steps, spend them in a rewards marketplace, and join nourvanaclub. Admins manage users, rewards and redemptions from a web dashboard.

## Repository layout

npm workspaces monorepo (Node >= 20, TypeScript).

| Path | What it is |
| --- | --- |
| `apps/api` | Fastify + PostgreSQL backend (`/health`, user routes, `/admin` routes) |
| `apps/admin` | React + Vite admin dashboard |
| `apps/mobile` | Expo / React Native app (Android; HealthKit module for iOS) |
| `packages/shared` | Zod schemas and types shared by all three |
| `apps/api/migrations` | Plain SQL migrations and `migrate.sh` |

## Quick start (local)

```bash
npm install
cp .env.example .env        # fill in the values
npm run db:up               # Postgres via Docker, or use a local Postgres
DATABASE_URL=postgres://... bash apps/api/migrations/migrate.sh
npm run dev:api             # http://localhost:3000
npm run dev:admin           # http://localhost:5173
npm run dev:mobile
```

The full macOS walkthrough (Postgres without Docker, Android emulator, `./run.sh`) is in [RUN.md](RUN.md) and [RUN_LOCAL.md](RUN_LOCAL.md).

## Environment variables

See `.env.example`. The API requires these:

| Variable | Notes |
| --- | --- |
| `DATABASE_URL` | Postgres connection string (Neon in production) |
| `JWT_ACCESS_SECRET` | At least 32 characters |
| `PORT` or `API_PORT` | Listen port, default 3000 |
| `DASHBOARD_ORIGIN` | Exact origin of the admin dashboard, no trailing slash. Only this origin gets CORS access to `/admin` |
| `NODE_ENV` | `production` enforces HTTPS and requires MFA for admin accounts |
| `GOOGLE_CLIENT_IDS`, `APPLE_CLIENT_ID`, `EXPO_ACCESS_TOKEN` | Optional (social sign-in, push) |

Build-time variables for the clients:

- Admin: `VITE_ADMIN_API_BASE_URL`, including the `/admin` suffix.
- Mobile: `EXPO_PUBLIC_API_BASE_URL`, without a suffix.

## Database

Migrations in `apps/api/migrations/*.sql` run in filename order, each in one transaction, and are tracked in `schema_migrations`.

```bash
DATABASE_URL=postgresql://... bash apps/api/migrations/migrate.sh
```

Neon: `neon.ts` and `.neon` link the project. `neon connection-string` prints a URL for `DATABASE_URL`.

### Creating an admin

There is no seed. Insert a user with an argon2id password hash and an admin role (`support`, `admin` or `super_admin`). In production, admin accounts must have MFA enabled. To enable it and get a TOTP secret:

```bash
cd apps/api
DATABASE_URL=... node ../../node_modules/tsx/dist/cli.mjs scripts/enable-admin-mfa.ts admin@example.com
```

## Production build and deploy

### API (Hostinger Node.js, Node 20.x)

Build, then package `dist/`, `migrations/` and the compiled `shared/` package:

```bash
npm run build -w packages/shared -w apps/api
```

Hostinger specifics learned the hard way:

- The entry file is `index.js` at the zip root. It must be CommonJS and call `import('./dist/index.js')`, because Hostinger loads the entry with `require()` and the API uses top-level `await`. The root `package.json` is `"type": "commonjs"` and `dist/package.json` is `{"type":"module"}`.
- `@nourvana/shared` points at TypeScript source in the repo, so the zip ships its compiled `dist/` with `main` set to `dist/index.js`.
- Native addons do not load (the host glibc is older than 2.34), so password hashing uses `hash-wasm` instead of `argon2`.
- Hostinger applies environment variable changes only after a redeploy.

Health check: `GET /health` returns `{"status":"ok"}`.

### Admin dashboard

```bash
VITE_ADMIN_API_BASE_URL=https://<api-host>/admin npm run build -w apps/admin
```

Upload the contents of `apps/admin/dist` to a static host. Set the API's `DASHBOARD_ORIGIN` to that host's origin. The admin refresh cookie is `SameSite=Strict`, so host the dashboard and the API on subdomains of one domain, or sessions end when the 10-minute access token expires.

### Android app

```bash
cd apps/mobile/android
NODE_PATH=../node_modules EXPO_PUBLIC_API_BASE_URL=https://<api-host> ./gradlew assembleRelease
```

Output: `apps/mobile/android/app/build/outputs/apk/release/app-release.apk`. It is signed with the debug key; use a real keystore for the Play Store.

## Scripts

| Command | Does |
| --- | --- |
| `npm run build` | Build every workspace that has a build script |
| `npm run type-check` | Type-check all workspaces |
| `npm test` | Run all tests (Vitest) |
| `npm run lint` | ESLint |

Integration tests in `apps/api` need a reachable Postgres.
