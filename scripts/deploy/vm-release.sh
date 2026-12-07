#!/usr/bin/env bash
# Deploy or rollback the standalone Concordium Trusted Agent Gateway on a Linux x86_64 host via systemd.
#
#   scripts/deploy/vm-release.sh <commit>            # build clean archive locally + deploy to host
#   scripts/deploy/vm-release.sh --list              # list rollback timestamps on host
#   scripts/deploy/vm-release.sh --rollback <stamp>  # restore a previous release
#
# Required env:
#   GATEWAY_SSH_TARGET=<user>@<host>
# Optional env:
#   GATEWAY_SSH_KEY=$HOME/.ssh/id_ed25519
#   GATEWAY_SITE_URL=https://concordium.did.is
#   GATEWAY_APP_DIR=/opt/trusted-agent-gateway
#   GATEWAY_ENV_FILE=/etc/trusted-agent-gateway/gateway.env
#   GATEWAY_STATE_DIR=/var/lib/trusted-agent-gateway
#   GATEWAY_SERVICE_NAME=trusted-agent-gateway
#   GATEWAY_SERVICE_USER=gateway-svc
#   GATEWAY_LOCAL_PORT=8788
#   GATEWAY_KEEP_RELEASES=5
#
# Secrets in $GATEWAY_ENV_FILE (mode 0600) never leave the host or appear in stdout.
set -euo pipefail

HOST="${GATEWAY_SSH_TARGET:-}"
[[ -n "$HOST" ]] || { echo "release: set GATEWAY_SSH_TARGET=<user>@<host>" >&2; exit 1; }
KEY="${GATEWAY_SSH_KEY:-}"
SITE="${GATEWAY_SITE_URL:-https://concordium.did.is}"
APP_DIR="${GATEWAY_APP_DIR:-/opt/trusted-agent-gateway}"
ENV_FILE="${GATEWAY_ENV_FILE:-/etc/trusted-agent-gateway/gateway.env}"
STATE_DIR="${GATEWAY_STATE_DIR:-/var/lib/trusted-agent-gateway}"
SERVICE_NAME="${GATEWAY_SERVICE_NAME:-trusted-agent-gateway}"
SERVICE_USER="${GATEWAY_SERVICE_USER:-gateway-svc}"
LOCAL_PORT="${GATEWAY_LOCAL_PORT:-8788}"
KEEP="${GATEWAY_KEEP_RELEASES:-5}"
ROOT="$(git rev-parse --show-toplevel)"

SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=15)
if [[ -n "$KEY" ]]; then
  SSH_OPTS+=(-i "$KEY" -o IdentitiesOnly=yes)
fi
SSH=(ssh "${SSH_OPTS[@]}" "$HOST")
SCP=(scp -q "${SSH_OPTS[@]}")

die() { echo "release: $*" >&2; exit 1; }

if [[ "${1:-}" == "--list" ]]; then
  "${SSH[@]}" APP_DIR="$APP_DIR" bash -s <<'REMOTE'
ls -1d "${APP_DIR}".prev-* 2>/dev/null | sed "s#.*prev-##" | sort
REMOTE
  exit 0
fi

if [[ "${1:-}" == "--rollback" ]]; then
  STAMP="${2:-}"
  [[ "$STAMP" =~ ^[0-9]{8}T[0-9]{6}Z$ ]] || die "rollback needs a UTC stamp from --list"
  "${SSH[@]}" STAMP="$STAMP" APP_DIR="$APP_DIR" SERVICE_NAME="$SERVICE_NAME" SERVICE_USER="$SERVICE_USER" LOCAL_PORT="$LOCAL_PORT" bash -s <<'REMOTE'
set -euo pipefail
test -d "${APP_DIR}.prev-$STAMP" || { echo "no such rollback point: $STAMP"; exit 1; }
NOW=$(date -u +%Y%m%dT%H%M%SZ)
if [ -d "$APP_DIR" ]; then
  sudo cp -a "$APP_DIR" "${APP_DIR}.prev-$NOW"
fi
sudo rm -rf "${APP_DIR}.rollback"
sudo cp -a "${APP_DIR}.prev-$STAMP" "${APP_DIR}.rollback"
sudo chown -R "root:${SERVICE_USER}" "${APP_DIR}.rollback"
sudo rm -rf "$APP_DIR"
sudo mv "${APP_DIR}.rollback" "$APP_DIR"
sudo systemctl restart "${SERVICE_NAME}.service"
ok=0
for _ in $(seq 1 20); do
  if curl -fsS -o /dev/null "http://127.0.0.1:${LOCAL_PORT}/healthz" 2>/dev/null; then
    ok=1
    break
  fi
  sleep 1
done
[ "$ok" = 1 ] || { echo "${SERVICE_NAME} failed /healthz after rollback"; exit 1; }
systemctl is-active "${SERVICE_NAME}.service"
echo "rollback complete (undo point: $NOW)"
REMOTE
  exit 0
fi

COMMIT="${1:-}"
[[ -n "$COMMIT" ]] || die "usage: $0 <commit> | --rollback <stamp> | --list"
SHA=$(git -C "$ROOT" rev-parse --verify "$COMMIT^{commit}") || die "unknown commit $COMMIT"

NODE_BIN="$(command -v node || true)"
[[ -n "$NODE_BIN" && -x "$NODE_BIN" ]] || die "node binary not found on PATH"

WORK="$ROOT/.local/release-${SHA:0:7}"
echo "== build ${SHA:0:7} in $WORK"
rm -rf "$WORK" && mkdir -p "$WORK/src"
git -C "$ROOT" archive "$SHA" | tar -x -C "$WORK/src"

(
  cd "$WORK/src"
  npm ci --no-audit --no-fund >"$WORK/npm-ci.log" 2>&1 || { echo "npm ci failed: $WORK/npm-ci.log"; exit 1; }
  npm run typecheck >"$WORK/typecheck.log" 2>&1 || { echo "typecheck failed: $WORK/typecheck.log"; exit 1; }
  npm test >"$WORK/test.log" 2>&1 || { echo "tests failed: $WORK/test.log"; exit 1; }
  npm prune --omit=dev --no-audit --no-fund >"$WORK/npm-prune.log" 2>&1 || { echo "npm prune failed: $WORK/npm-prune.log"; exit 1; }
  mkdir -p "$WORK/bundle"
  cp -a package.json package-lock.json dist assets node_modules "$WORK/bundle/"
  printf '%s\n' "$SHA" >"$WORK/bundle/RELEASE_SHA"
  tar -C "$WORK/bundle" -czf "$WORK/app.tgz" .
)

APP_SHA256="$(sha256sum "$WORK/app.tgz" | awk '{print $1}')"
NODE_SHA256="$(sha256sum "$NODE_BIN" | awk '{print $1}')"
echo "   app.tgz sha256 ${APP_SHA256:0:16}  node sha256 ${NODE_SHA256:0:16}"

echo "== upload"
"${SCP[@]}" "$WORK/app.tgz" "$HOST:/tmp/gateway-app.tgz"
REMOTE_NODE_SHA="$("${SSH[@]}" 'sha256sum /usr/local/bin/node 2>/dev/null | awk "{print \$1}" || true')"
if [[ "$REMOTE_NODE_SHA" != "$NODE_SHA256" ]]; then
  echo "   uploading matching node runtime ($( "$NODE_BIN" -v ))"
  "${SCP[@]}" "$NODE_BIN" "$HOST:/tmp/gateway-node.bin"
fi

echo "== install & restart on host"
"${SSH[@]}" \
  KEEP="$KEEP" \
  APP_SHA256="$APP_SHA256" \
  NODE_SHA256="$NODE_SHA256" \
  SITE="$SITE" \
  APP_DIR="$APP_DIR" \
  ENV_FILE="$ENV_FILE" \
  STATE_DIR="$STATE_DIR" \
  SERVICE_NAME="$SERVICE_NAME" \
  SERVICE_USER="$SERVICE_USER" \
  LOCAL_PORT="$LOCAL_PORT" \
  bash -s <<'REMOTE'
set -euo pipefail

echo "$APP_SHA256  /tmp/gateway-app.tgz" | sha256sum -c - >/dev/null

ENV_DIR="$(dirname "$ENV_FILE")"
if ! id -u "$SERVICE_USER" >/dev/null 2>&1; then
  sudo useradd --system --home-dir "$STATE_DIR" --shell /usr/sbin/nologin "$SERVICE_USER"
fi
sudo install -d -o "$SERVICE_USER" -g "$SERVICE_USER" -m 0750 "$STATE_DIR"
sudo install -d -o root -g "$SERVICE_USER" -m 0750 "$ENV_DIR"

if [ -f /tmp/gateway-node.bin ]; then
  echo "$NODE_SHA256  /tmp/gateway-node.bin" | sha256sum -c - >/dev/null
  sudo install -o root -g root -m 0755 /tmp/gateway-node.bin /usr/local/bin/node
  rm -f /tmp/gateway-node.bin
fi

NOW=$(date -u +%Y%m%dT%H%M%SZ)
sudo rm -rf "${APP_DIR}.new"
sudo install -d -o root -g "$SERVICE_USER" -m 0755 "${APP_DIR}.new"
sudo tar -xzf /tmp/gateway-app.tgz -C "${APP_DIR}.new"
rm -f /tmp/gateway-app.tgz
sudo chown -R "root:${SERVICE_USER}" "${APP_DIR}.new"

if [ -d "$APP_DIR" ]; then
  sudo cp -a "$APP_DIR" "${APP_DIR}.prev-$NOW"
fi
sudo rm -rf "${APP_DIR}.old"
if [ -d "$APP_DIR" ]; then
  sudo mv "$APP_DIR" "${APP_DIR}.old"
fi
sudo mv "${APP_DIR}.new" "$APP_DIR"
sudo rm -rf "${APP_DIR}.old"

# Prune older rollback directories beyond $KEEP
if compgen -G "${APP_DIR}.prev-*" >/dev/null; then
  ls -1dt "${APP_DIR}".prev-* | tail -n "+$((KEEP + 1))" | xargs -r sudo rm -rf
fi

sudo tee "/etc/systemd/system/${SERVICE_NAME}.service" >/dev/null <<UNIT
[Unit]
Description=Concordium x DID.is Trusted Agent Gateway
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${SERVICE_USER}
Group=${SERVICE_USER}
WorkingDirectory=${APP_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=/usr/local/bin/node ${APP_DIR}/dist/cli.js
Restart=on-failure
RestartSec=3
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=${STATE_DIR}

[Install]
WantedBy=multi-user.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable "${SERVICE_NAME}.service" >/dev/null

if ! sudo test -f "$ENV_FILE"; then
  echo "installed bundle & unit (rollback stamp: $NOW), awaiting $ENV_FILE before start"
  exit 0
fi

sudo systemctl restart "${SERVICE_NAME}.service"
ok=0
for _ in $(seq 1 20); do
  if curl -fsS -o /tmp/gw-health.json "http://127.0.0.1:${LOCAL_PORT}/healthz" 2>/dev/null; then
    ok=1
    break
  fi
  sleep 1
done
[ "$ok" = 1 ] || { sudo journalctl -u "${SERVICE_NAME}.service" -n 40 --no-pager >&2; exit 1; }
rm -f /tmp/gw-health.json

# Verify Workbench & Agent Card on host loopback
curl -fsS -H "Host: ${SITE#https://}" "http://127.0.0.1:${LOCAL_PORT}/.well-known/agent-card.json" >/tmp/gw-card.json
CARD_HASH="$(sha256sum /tmp/gw-card.json | awk '{print $1}')"
rm -f /tmp/gw-card.json
curl -fsS -H "Host: ${SITE#https://}" "http://127.0.0.1:${LOCAL_PORT}/workbench" -o /tmp/gw-wb.html
grep -q "section-killer" /tmp/gw-wb.html || { echo "workbench HTML check failed" >&2; rm -f /tmp/gw-wb.html; exit 1; }
rm -f /tmp/gw-wb.html

echo "released commit $(cat "${APP_DIR}/RELEASE_SHA") (rollback: $NOW, card_sha256: $CARD_HASH)"
REMOTE
