# Running FitBro locally (Windows)

Services: Postgres (55432), API (3000), Admin web (5173), Mobile app (Android emulator).

## Prerequisites
- Node >= 20
- PostgreSQL 18 (`C:\Program Files\PostgreSQL\18\bin`)
- For mobile: JDK 17, Android SDK, a running emulator

## 1. Install
```powershell
npm install
cd apps/api; npm rebuild argon2 esbuild; cd ../..
```

## 2. Environment
Create `.env` in the repo root (gitignored):
```
DATABASE_URL=postgres://fitbro:fitbro_local@localhost:55432/fitbro
JWT_ACCESS_SECRET=<at least 32 characters>
EXPO_PUBLIC_API_BASE_URL=http://10.0.2.2:3000
```
The API does not load `.env` by itself, so it is passed with `--env-file` below.

## 3. Database
Local cluster lives in `.pgdata` on port 55432. It does not auto-start.
```powershell
$pg = "C:\Program Files\PostgreSQL\18\bin"
& "$pg\pg_isready.exe" -p 55432
# if not accepting connections:
Start-Process -WindowStyle Hidden "$pg\pg_ctl.exe" -ArgumentList '-D','.pgdata','-o','"-p 55432"','-l','.pgdata\server.log','start'
```
Startup after an unclean stop can take ~30 s. Wait for `pg_isready` to report "accepting connections".

First time only: create the cluster (`initdb`, user `fitbro`, db `fitbro`) and apply `apps/api/migrations/*.sql` in order.

## 4. API (port 3000)
```powershell
cd apps/api
node --env-file=../../.env ../../node_modules/tsx/dist/cli.mjs watch src/index.ts
```
Plain `npm run dev` fails with "DATABASE_URL is required".

## 5. Admin web (port 5173)
```powershell
cd apps/admin
npm run dev
```
Open http://localhost:5173. Login needs an admin user (role support/admin/super_admin) with an argon2id password hash in the `users` table. There is no seed, so create one manually. If Postgres is down, login shows "invalid credentials".

## 6. Mobile (Android emulator)
```powershell
$env:JAVA_HOME = "$HOME\.jdks\temurin17\jdk-17.0.21.1+2"
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
cd apps/mobile
npx expo run:android
```
- JDK 25 fails Gradle with "Unsupported class file major version 69". Use JDK 17.
- First build takes 15+ minutes.
- The emulator reaches the host at `10.0.2.2`.
- adb: `%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe`

## Stopping
Close the API and admin terminals. Stop Postgres with `pg_ctl -D .pgdata stop`.
