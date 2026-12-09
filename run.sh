#!/usr/bin/env bash
# One command to run FitBro locally on macOS: Postgres, API, admin web app, Android emulator, Metro, mobile app.
#   ./run.sh          start everything (safe to re-run; already-running parts are skipped)
#   ./run.sh stop     stop everything this script started, plus Postgres
#   ./run.sh status   show what is running
# Logs: /tmp/fitbro-logs/*.log
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOGS=/tmp/fitbro-logs
PGBIN=/opt/homebrew/opt/postgresql@16/bin
PGDATA="$HOME/.fitbro-pgdata"
PGPORT=55432
AVD="${FITBRO_AVD:-Pixel_10}"
APP_ID=app.fitbro.mobile
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export PATH="$PGBIN:$ANDROID_HOME/platform-tools:$ANDROID_HOME/emulator:$PATH"

mkdir -p "$LOGS"

say() { printf '\n== %s\n' "$*"; }
listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }
wait_for() { # wait_for <seconds> <command...>
  local n=$1; shift
  for _ in $(seq 1 "$n"); do "$@" >/dev/null 2>&1 && return 0; sleep 1; done
  return 1
}
kill_port() { local p; p=$(lsof -nP -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null); [ -n "$p" ] && kill $p 2>/dev/null; }

stop_all() {
  say "Stopping"
  kill_port 8081; kill_port 5173; kill_port 3000
  adb emu kill >/dev/null 2>&1
  pg_ctl -D "$PGDATA" stop >/dev/null 2>&1
  echo "Stopped."
}

status() {
  pg_isready -h localhost -p $PGPORT >/dev/null 2>&1 && echo "postgres  UP   :$PGPORT" || echo "postgres  DOWN"
  listening 3000 && echo "api       UP   http://localhost:3000" || echo "api       DOWN"
  listening 5173 && echo "admin     UP   http://localhost:5173" || echo "admin     DOWN"
  listening 8081 && echo "metro     UP   :8081" || echo "metro     DOWN"
  adb devices 2>/dev/null | grep -q 'emulator.*device$' && echo "emulator  UP" || echo "emulator  DOWN"
}

case "${1:-start}" in
  stop) stop_all; exit 0 ;;
  status) status; exit 0 ;;
  start) ;;
  *) echo "usage: $0 [start|stop|status]"; exit 1 ;;
esac

[ -f "$ROOT/.env" ] || { echo "Missing $ROOT/.env. See RUN.md, section 0."; exit 1; }
[ -d "$ROOT/node_modules" ] || { say "Installing dependencies"; (cd "$ROOT" && npm install) || exit 1; }

# 1. Postgres
say "Postgres"
if pg_isready -h localhost -p $PGPORT >/dev/null 2>&1; then
  echo "already running"
else
  [ -d "$PGDATA" ] || { echo "No database at $PGDATA. Do the one-time setup in RUN.md first."; exit 1; }
  pg_ctl -D "$PGDATA" -o "-p $PGPORT" -l "$LOGS/postgres.log" start >/dev/null
  wait_for 20 pg_isready -h localhost -p $PGPORT || { echo "Postgres failed to start, see $LOGS/postgres.log"; exit 1; }
  echo "started"
fi

# 2. API
say "API (http://localhost:3000)"
if listening 3000; then
  echo "already running"
else
  (cd "$ROOT/apps/api" && nohup node --env-file=../../.env ../../node_modules/tsx/dist/cli.mjs watch src/index.ts \
    >"$LOGS/api.log" 2>&1 &)
  wait_for 30 curl -sf -m 2 localhost:3000/health && echo "started" || echo "not healthy yet, see $LOGS/api.log"
fi

# 3. Admin web app
say "Admin web app (http://localhost:5173)"
if listening 5173; then
  echo "already running"
else
  (cd "$ROOT/apps/admin" && nohup npm run dev >"$LOGS/admin.log" 2>&1 &)
  wait_for 30 curl -sf -m 2 -o /dev/null localhost:5173 && echo "started" || echo "not up yet, see $LOGS/admin.log"
fi

# 4. Android emulator
say "Android emulator ($AVD)"
if adb devices 2>/dev/null | grep -q 'emulator.*device$'; then
  echo "already running"
elif ! command -v emulator >/dev/null 2>&1; then
  echo "emulator not found under $ANDROID_HOME. Skipping mobile."; SKIP_MOBILE=1
else
  nohup emulator -avd "$AVD" -no-snapshot-save >"$LOGS/emulator.log" 2>&1 &
  adb wait-for-device
  wait_for 180 sh -c '[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d "\r")" = 1 ]' \
    && echo "booted" || { echo "emulator did not finish booting, see $LOGS/emulator.log"; SKIP_MOBILE=1; }
fi

if [ "${SKIP_MOBILE:-0}" != 1 ]; then
  # 5. Install the app if missing
  say "Mobile app install"
  if adb shell pm list packages 2>/dev/null | grep -q "package:$APP_ID"; then
    echo "already installed"
  else
    if [ -z "${JAVA_HOME:-}" ]; then
      JAVA_HOME=$(/usr/libexec/java_home -v 17 2>/dev/null || true)
      [ -n "$JAVA_HOME" ] || JAVA_HOME=$(ls -d /opt/homebrew/Cellar/openjdk@17/*/libexec/openjdk.jdk/Contents/Home 2>/dev/null | head -1)
      export JAVA_HOME
    fi
    echo "building and installing (first time takes a few minutes)"
    (cd "$ROOT/apps/mobile/android" && ./gradlew app:installDebug >"$LOGS/gradle.log" 2>&1) \
      && echo "installed" || { echo "build failed, see $LOGS/gradle.log"; SKIP_MOBILE=1; }
  fi
fi

if [ "${SKIP_MOBILE:-0}" != 1 ]; then
  # 6. Metro
  say "Metro (:8081)"
  if listening 8081; then
    echo "already running"
  else
    (cd "$ROOT/apps/mobile" && NODE_PATH="$PWD/node_modules" CI=1 nohup npx expo start --dev-client --port 8081 --clear \
      </dev/null >"$LOGS/metro.log" 2>&1 &)
    wait_for 60 listening 8081 && echo "started" || echo "not up yet, see $LOGS/metro.log"
  fi

  # 7. Launch app
  say "Launching mobile app"
  adb reverse tcp:8081 tcp:8081 >/dev/null
  adb reverse tcp:3000 tcp:3000 >/dev/null
  adb shell am start -a android.intent.action.VIEW \
    -d "exp+fitbro://expo-development-client/?url=http%3A%2F%2Flocalhost%3A8081" "$APP_ID" >/dev/null
  echo "launched"
fi

say "Status"
status
echo
echo "Admin login: see the Creds file. Logs: $LOGS. Stop with: ./run.sh stop"
