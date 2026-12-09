# Running FitBro locally (macOS)

Monorepo: `apps/api` (Fastify API, port 3000), `apps/admin` (web dashboard, port 5173),
`apps/mobile` (Expo / React Native, Android), `packages/shared`.

Run every command from the repo root unless a `cd` is shown.

## Quick start

After the one-time setup in section 0, one command starts everything:

```bash
./run.sh          # Postgres, API, admin web app, Android emulator, Metro, mobile app
./run.sh status   # show what is running
./run.sh stop     # stop everything
```

It skips parts that are already running, so it is safe to re-run. Logs are in `/tmp/fitbro-logs/`.
Set `FITBRO_AVD=<name>` to use a different emulator (default `Pixel_10`).
The sections below describe each step the script performs.

## 0. One-time setup

```bash
brew install postgresql@16          # no Docker needed
npm install                         # Node >= 20
export PATH=/opt/homebrew/opt/postgresql@16/bin:$PATH

# Create the database cluster (kept outside the repo)
initdb -D ~/.fitbro-pgdata -U fitbro -A trust
pg_ctl -D ~/.fitbro-pgdata -o "-p 55432" -l /tmp/pg.log start
createdb -h localhost -p 55432 -U fitbro fitbro

# Apply migrations
DATABASE_URL=postgres://fitbro@localhost:55432/fitbro bash apps/api/migrations/migrate.sh
```

Create a `.env` in the repo root (gitignored). Start from `.env.example`, with these values:

```
DATABASE_URL=postgres://fitbro@localhost:55432/fitbro
JWT_ACCESS_SECRET=<any random string, 32+ characters>
DASHBOARD_ORIGIN=http://localhost:5173
VITE_ADMIN_API_BASE_URL=http://localhost:3000/admin
EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:3000
```

`10.0.2.2` is how the Android emulator reaches the host machine.

### Admin user (no seed exists, create it once)

```bash
export PATH=/opt/homebrew/opt/postgresql@16/bin:$PATH
cd apps/api
HASH=$(node -e "import('argon2').then(a=>a.default.hash('YOUR_PASSWORD',{type:a.default.argon2id})).then(console.log)")
echo "insert into users(email,password_hash,display_name,role) values('admin@fitbro.local',:'h','Admin','admin');" \
  | psql -h localhost -p 55432 -U fitbro fitbro -v h="$HASH"
```

Use role `admin`. A `super_admin` account is rejected unless MFA is enabled.
The current local login is in the `Creds` file (not committed to docs on purpose).

## 1. Start everything (after setup)

Use a separate terminal for each of 1.2, 1.3 and 1.4. Step 1.1 returns immediately.

### 1.1 Database

```bash
export PATH=/opt/homebrew/opt/postgresql@16/bin:$PATH
pg_ctl -D ~/.fitbro-pgdata -o "-p 55432" -l /tmp/pg.log start
pg_isready -h localhost -p 55432      # expect: accepting connections
```

### 1.2 API server (http://localhost:3000)

The API does not read `.env` by itself, so pass it in:

```bash
cd apps/api
node --env-file=../../.env ../../node_modules/tsx/dist/cli.mjs watch src/index.ts
```

Check: `curl localhost:3000/health` returns `{"status":"ok"}`.

### 1.3 Web admin dashboard (http://localhost:5173)

```bash
cd apps/admin
npm run dev
```

Sign in with the admin email and password. No MFA code is needed for the `admin` role.

### 1.4 Mobile app (Android emulator)

Requirements: Android Studio with an AVD (here `Pixel_10`) and JDK 17.

```bash
export ANDROID_HOME=~/Library/Android/sdk
export PATH=$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH
export JAVA_HOME=$(/usr/libexec/java_home -v 17)    # or the Homebrew openjdk@17 path

emulator -avd Pixel_10 &                             # boot the emulator

# First time, or after native changes (about 2.5 min)
cd apps/mobile/android && ./gradlew app:installDebug && cd ../../..

# Start Metro (NODE_PATH is required, otherwise bundling fails on 'expo/config')
cd apps/mobile
NODE_PATH=$PWD/node_modules CI=1 npx expo start --dev-client --port 8081 --clear </dev/null
```

In another terminal:

```bash
adb reverse tcp:8081 tcp:8081
adb reverse tcp:3000 tcp:3000
adb shell am start -a android.intent.action.VIEW \
  -d "exp+fitbro://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081" app.fitbro.mobile
```

Metro runs in CI mode and does not watch files. Restart it after JavaScript edits.

## 2. Stop everything

```bash
export PATH=/opt/homebrew/opt/postgresql@16/bin:$PATH
pg_ctl -D ~/.fitbro-pgdata stop
# Ctrl+C the API, admin and Metro terminals
```

## 3. Troubleshooting

| Symptom | Cause / fix |
| --- | --- |
| Admin login says "Invalid email or password" | Postgres is down, or the admin user was not created (see above). |
| "Multi-factor authentication must be enabled" | The user has role `super_admin` with MFA off. Use role `admin`: `update users set role='admin' where email='...'`. |
| `pg_isready` shows no response | Run the `pg_ctl ... start` command in 1.1. Check `/tmp/pg.log`. |
| API exits with a missing env var | Start it with `--env-file=../../.env` as shown in 1.2. |
| Mobile shows the dev-launcher error screen | Metro was started without `NODE_PATH`, or is not running. |
| Mobile cannot reach the API | Check `adb reverse tcp:3000 tcp:3000` and that `EXPO_PUBLIC_API_BASE_URL` is `http://10.0.2.2:3000`. |
| Port 3000 or 5173 already in use | `lsof -nP -iTCP:3000 -sTCP:LISTEN`, then kill that process. |

## 4. Checks

```bash
npm run type-check
npm test
npm run lint
```
