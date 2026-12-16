#!/usr/bin/env bash
# Installs Lanfold on THIS machine as two systemd services (agent as root, web as the
# unprivileged user `lanfold`), from binaries you built as yourself:
#   (cd web && pnpm build) && cargo build --release -p lanfold-agent -p lanfold-web
#   sudo bash packaging/install-local.sh
# Safe to run again (it updates the binaries and units and keeps your config and users).
# It turns every backend OFF, so installing changes nothing about the machine's network;
# enable them later in /etc/lanfold/agent.env. Environment:
#   LISTEN=127.0.0.1:8080   where the panel listens (use the LAN address to reach it from other machines)
#   ADMIN=<name>            the first administrator (default: the user who ran sudo)
set -euo pipefail
cd "$(dirname "$0")/.."

[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
for f in target/release/lanfold-agent target/release/lanfold-web packaging/systemd/lanfold-agent.service packaging/systemd/lanfold-web.service packaging/systemd/lanfold-plugin@.service; do
  [ -e "$f" ] || { echo "missing $f (build first, see the top of this file)" >&2; exit 1; }
done
command -v systemctl >/dev/null || { echo "systemd is required" >&2; exit 1; }
LISTEN=${LISTEN:-127.0.0.1:8080}
ADMIN=${ADMIN:-${SUDO_USER:-}}
[ -n "$ADMIN" ] && [ "$ADMIN" != root ] || { echo "set ADMIN=<name> for the first administrator" >&2; exit 1; }

getent group lanfold >/dev/null || groupadd --system lanfold
id lanfold >/dev/null 2>&1 || useradd --system --gid lanfold --no-create-home --shell /usr/sbin/nologin lanfold

# Stop first so the binaries can be replaced while running.
systemctl stop lanfold-web lanfold-agent 2>/dev/null || true
install -m 0755 target/release/lanfold-agent target/release/lanfold-web /usr/local/bin/
install -m 0644 packaging/systemd/lanfold-agent.service packaging/systemd/lanfold-web.service packaging/systemd/lanfold-plugin@.service /etc/systemd/system/
# Plugins go here, one directory each; it must be readable by the sandboxed plugin users.
install -d -m 0755 /usr/lib/lanfold/plugins

mkdir -p /etc/lanfold
if [ ! -e /etc/lanfold/lanfold.toml ]; then
  printf '[web]\nlisten = "%s"\n' "$LISTEN" > /etc/lanfold/lanfold.toml
  echo "wrote /etc/lanfold/lanfold.toml (listen $LISTEN)"
fi
if [ ! -e /etc/lanfold/agent.env ]; then
  cat > /etc/lanfold/agent.env <<'ENV'
# Flags for lanfold-agent. Everything is off until you turn it on, for example:
#   LANFOLD_AGENT_ARGS="--network-backend networkmanager --dhcp-backend dnsmasq --wan-backend routes"
# Scan for and join Wi-Fi networks from the Wireless page (add to the flags above):
#   --wifi-client networkmanager
# Plugins, each as a sandboxed systemd unit:
#   LANFOLD_AGENT_ARGS="--plugins-dir /usr/lib/lanfold/plugins --plugins-sandbox systemd"
LANFOLD_AGENT_ARGS=""
ENV
fi

systemd-analyze verify /etc/systemd/system/lanfold-agent.service /etc/systemd/system/lanfold-web.service
systemctl daemon-reload
systemctl enable --now lanfold-agent
for _ in $(seq 50); do [ -S /run/lanfold/agent.sock ] && break; sleep 0.1; done
[ -S /run/lanfold/agent.sock ] || { journalctl -u lanfold-agent -n 20 --no-pager; echo "the agent did not start" >&2; exit 1; }
systemctl enable --now lanfold-web

users=/var/lib/lanfold-web/users.toml
if ! sudo -u lanfold lanfold-web user list --users-file "$users" 2>/dev/null | grep -qw "$ADMIN"; then
  echo "Choose the panel password for administrator '$ADMIN' (you type it; it is not shown or stored in plain text):"
  read -r -s -p "password: " pw; echo
  read -r -s -p "again:    " pw2; echo
  [ "$pw" = "$pw2" ] && [ -n "$pw" ] || { echo "passwords differ or are empty" >&2; exit 1; }
  printf '%s\n' "$pw" | sudo -u lanfold lanfold-web user add "$ADMIN" --role admin --users-file "$users"
  unset pw pw2
fi

systemctl --no-pager --lines=0 status lanfold-agent lanfold-web | grep -E 'Active|●' || true
echo "installed. Open http://$LISTEN/ and sign in as $ADMIN."
