#!/usr/bin/env bash
set -eu
cd "$(dirname "$0")"

command -v python3 >/dev/null 2>&1 || { echo "Python 3 is required." >&2; exit 1; }
command -v cloudflared >/dev/null 2>&1 || { echo "cloudflared is required for the anywhere link." >&2; exit 1; }

GCM_PORT="${GCM_PORT:-8080}"
APP_HOME_DIR="${HOME}/.local/share/guled_credit_management"
SERVER_LOG="${APP_HOME_DIR}/anywhere-server.log"
mkdir -p "$APP_HOME_DIR"
umask 077

export GCM_HOST=127.0.0.1 GCM_PORT GCM_COOKIE_SECURE=1
python3 -u server.py >>"$SERVER_LOG" 2>&1 &
APP_PID=$!
cleanup() {
  kill "$APP_PID" 2>/dev/null || true
  wait "$APP_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

sleep 1
if ! kill -0 "$APP_PID" 2>/dev/null; then
  cat "$SERVER_LOG" >&2
  exit 1
fi

echo "Guled Credit Management is serving privately on localhost:${GCM_PORT}."
echo "Keep this terminal session running to keep the anywhere link active."
echo "Stop with Ctrl+C. The quick link changes when you restart this command."
cloudflared tunnel --no-autoupdate --url "http://127.0.0.1:${GCM_PORT}"
