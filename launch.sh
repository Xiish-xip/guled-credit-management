#!/data/data/com.termux/files/usr/bin/bash
set -eu
cd "$(dirname "$0")"
WIFI_ADDRESS="$(ip -o -4 addr show wlan0 2>/dev/null | awk '{split($4, parts, "/"); print parts[1]; exit}')"
if [ -n "$WIFI_ADDRESS" ]; then
  APP_HOME_DIR="${HOME}/.local/share/guled_credit_management"
  TLS_CERT="${APP_HOME_DIR}/wifi-test-${WIFI_ADDRESS}.crt"
  TLS_KEY="${APP_HOME_DIR}/wifi-test-${WIFI_ADDRESS}.key"
  mkdir -p "$APP_HOME_DIR"
  if [ ! -s "$TLS_CERT" ] || [ ! -s "$TLS_KEY" ] || ! openssl x509 -in "$TLS_CERT" -checkend 86400 -noout >/dev/null 2>&1; then
    command -v openssl >/dev/null 2>&1 || { echo "OpenSSL is required for secure Wi-Fi access."; exit 1; }
    umask 077
    openssl req -x509 -newkey rsa:2048 -nodes -keyout "$TLS_KEY" -out "$TLS_CERT" -days 30 \
      -subj "/CN=${WIFI_ADDRESS}" -addext "subjectAltName=IP:${WIFI_ADDRESS}"
    chmod 600 "$TLS_KEY" "$TLS_CERT"
  fi
  echo "Starting Guled Credit Management over HTTPS on Wi-Fi."
  echo "On this Wi-Fi, open https://${WIFI_ADDRESS}:8443"
  echo "The browser may show a warning for the self-signed test certificate."
  echo "For a quick HTTP test on trusted Wi-Fi, open http://${WIFI_ADDRESS}:8080"
  export GCM_HOST="$WIFI_ADDRESS" GCM_PORT=8443 GCM_HTTP_PORT=8080 GCM_TLS_CERT="$TLS_CERT" GCM_TLS_KEY="$TLS_KEY"
else
  echo "Wi-Fi was not detected. Starting Guled Credit Management on this device only."
  echo "Open http://localhost:8080 in this device's browser."
  export GCM_HOST=127.0.0.1 GCM_PORT=8080
fi
echo "For first-time setup, run: python3 server.py create-super-admin"
exec python3 server.py
