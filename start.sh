#!/usr/bin/env bash
# Prelaunch check + launcher for MQTTPingTrackerAPI (macOS/Linux).
# Verifies the machine can run the app, auto-fixes what it safely can, runs
# the unit tests as a fast correctness gate, warns if the MQTT broker looks
# unreachable, then starts the server and waits for it to report healthy.
set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")"

MIN_NODE_MAJOR=22

fail() {
  echo "ERROR: $1" >&2
  exit 1
}

echo "== MQTTPingTrackerAPI prelaunch check =="

if ! command -v node >/dev/null 2>&1; then
  fail "Node.js is not installed or not on PATH. Install Node.js ${MIN_NODE_MAJOR}+ from https://nodejs.org/ and re-run this script."
fi

NODE_MAJOR=$(node -p "process.versions.node.split('.')[0]")
if [ "$NODE_MAJOR" -lt "$MIN_NODE_MAJOR" ]; then
  fail "Node.js ${MIN_NODE_MAJOR}+ is required, found $(node -v). Install a newer Node.js from https://nodejs.org/ and re-run this script."
fi
echo "Node $(node -v) OK"

if ! command -v npm >/dev/null 2>&1; then
  fail "npm was not found even though Node.js is installed. Reinstall Node.js from https://nodejs.org/."
fi

if [ ! -f .env ]; then
  if [ -f .env.example ]; then
    echo "No .env found - creating one from .env.example"
    cp .env.example .env
  else
    echo "WARNING: no .env or .env.example found; the app will use its built-in defaults."
  fi
fi

NEED_INSTALL=0
if [ ! -d node_modules ]; then
  NEED_INSTALL=1
elif [ ! -f node_modules/.package-lock.json ]; then
  NEED_INSTALL=1
elif [ -f package-lock.json ] && [ package-lock.json -nt node_modules/.package-lock.json ]; then
  NEED_INSTALL=1
fi

if [ "$NEED_INSTALL" -eq 1 ]; then
  echo "Installing dependencies (npm install)..."
  npm install || fail "npm install failed. See the output above for details."
else
  echo "Dependencies already installed"
fi

echo "Running tests..."
npm test || fail "Tests failed. See the output above for details."

# Read the same vars config.js falls back to, so the checks below match what
# the app will actually use.
MQTT_HOST_VALUE=localhost
MQTT_PORT_VALUE=1883
PORT_VALUE=3003
WEB_ROOT_VALUE=
if [ -f .env ]; then
  ENV_MQTT_HOST=$(grep -E '^MQTT_HOST=' .env | tail -1 | cut -d= -f2- | tr -d '[:space:]')
  ENV_MQTT_PORT=$(grep -E '^MQTT_PORT=' .env | tail -1 | cut -d= -f2- | tr -d '[:space:]')
  ENV_PORT=$(grep -E '^APIPORT=' .env | tail -1 | cut -d= -f2- | tr -d '[:space:]')
  WEB_ROOT_VALUE=$(grep -E '^WEB_ROOT=' .env | tail -1 | cut -d= -f2- | tr -d '[:space:]')
  [ -n "$ENV_MQTT_HOST" ] && MQTT_HOST_VALUE="$ENV_MQTT_HOST"
  [ -n "$ENV_MQTT_PORT" ] && MQTT_PORT_VALUE="$ENV_MQTT_PORT"
  [ -n "$ENV_PORT" ] && PORT_VALUE="$ENV_PORT"
fi

echo "Checking MQTT broker at $MQTT_HOST_VALUE:$MQTT_PORT_VALUE..."
if command -v timeout >/dev/null 2>&1; then
  if timeout 3 bash -c "exec 3<>/dev/tcp/$MQTT_HOST_VALUE/$MQTT_PORT_VALUE" 2>/dev/null; then
    echo "MQTT broker reachable"
  else
    echo "WARNING: can't reach MQTT broker at $MQTT_HOST_VALUE:$MQTT_PORT_VALUE. src/index.js awaits mqttApi.ready() before it starts listening on HTTP, so the health check below may hang until the broker is reachable (it keeps retrying in the background)."
  fi
fi

# Rebuild the PWA when the server is set to serve web/dist, so the page
# always matches the code (and the version in package.json). Any other
# WEB_ROOT is served as-is.
case "${WEB_ROOT_VALUE%/}" in
  web/dist|./web/dist)
    if [ ! -d web/node_modules ] || [ web/package-lock.json -nt web/node_modules/.package-lock.json ]; then
      echo "Installing web dependencies (npm install in web/)..."
      (cd web && npm install) || fail "npm install in web/ failed. See the output above for details."
    fi
    echo "Building the PWA (web/dist)..."
    (cd web && npm run build) || fail "PWA build failed. See the output above for details."
    ;;
  "")
    echo "WEB_ROOT is empty: serving the API only (set WEB_ROOT=web/dist in .env to serve the PWA)"
    ;;
esac

# ss sees every listener, including Docker's root-owned docker-proxy (e.g. the
# dev compose stack), which lsof run as a normal user does not.
PORT_IN_USE=0
if command -v ss >/dev/null 2>&1; then
  ss -Hltn "sport = :$PORT_VALUE" 2>/dev/null | grep -q . && PORT_IN_USE=1
elif command -v lsof >/dev/null 2>&1; then
  lsof -ti:"$PORT_VALUE" -sTCP:LISTEN >/dev/null 2>&1 && PORT_IN_USE=1
fi
if [ "$PORT_IN_USE" -eq 1 ]; then
  HINT=""
  if command -v docker >/dev/null 2>&1; then
    CONTAINER=$(docker ps --filter "publish=$PORT_VALUE" --format '{{.Names}}' 2>/dev/null | head -1)
    [ -n "$CONTAINER" ] && HINT=" Docker container '$CONTAINER' holds it; for the dev stack run: docker compose -f compose.yaml -f compose.dev.yaml down"
  fi
  fail "port $PORT_VALUE is already in use, so the server can't start.$HINT"
fi

echo "== Starting MQTTPingTrackerAPI on port $PORT_VALUE =="

npm start &
SERVER_PID=$!

cleanup() {
  # npm doesn't forward signals to the process it spawns, so killing
  # $SERVER_PID alone leaves the real "node src/index.js" orphaned and still
  # bound to the port - kill whatever's actually listening instead.
  if command -v lsof >/dev/null 2>&1; then
    lsof -ti:"$PORT_VALUE" -sTCP:LISTEN 2>/dev/null | xargs -r kill 2>/dev/null || true
  elif command -v fuser >/dev/null 2>&1; then
    fuser -k "${PORT_VALUE}/tcp" >/dev/null 2>&1 || true
  fi
  kill "$SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

URL="http://localhost:$PORT_VALUE"
if command -v curl >/dev/null 2>&1; then
  HEALTHY=0
  for _ in $(seq 1 60); do
    if curl -sf "$URL/health" >/dev/null 2>&1; then
      HEALTHY=1
      echo "Server is up at $URL"
      echo "Docs at $URL/api/docs"
      break
    fi
    sleep 1
  done
  if [ "$HEALTHY" -eq 0 ]; then
    echo "WARNING: server did not report healthy within 60s. It may still be waiting on the MQTT broker to connect - check above for errors."
  fi
fi

wait "$SERVER_PID"
