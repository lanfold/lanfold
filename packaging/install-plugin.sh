#!/usr/bin/env bash
# Installs one plugin for the Lanfold agent installed by install-local.sh, and turns plugins
# (sandboxed, as systemd units) on in /etc/lanfold/agent.env if they are not on yet.
#   sudo bash packaging/install-plugin.sh <manifest.toml> <plugin binary>
# For the captive-portal plugin, from its repository:
#   cargo build --release && sudo bash ../lanfold/packaging/install-plugin.sh manifest.toml target/release/lanfold-plugin-captive-portal
# Safe to run again: it replaces the plugin's files and restarts the agent (the apply timer and
# network are not touched; a pending change waiting for confirmation is rolled back by the restart).
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
[ $# = 2 ] && [ -f "$1" ] && [ -x "$2" ] || { echo "usage: sudo bash $0 <manifest.toml> <plugin binary>" >&2; exit 1; }
manifest=$1 bin=$2
id=$(sed -n 's/^id *= *"\([^"]*\)".*/\1/p' "$manifest" | head -n1)
[[ "$id" =~ ^[a-z0-9][a-z0-9-]*$ ]] || { echo "manifest id is missing or has odd characters: '$id'" >&2; exit 1; }
[ "$(basename "$bin")" = "lanfold-plugin-$id" ] || { echo "the binary must be named lanfold-plugin-$id" >&2; exit 1; }
[ -f /etc/lanfold/agent.env ] && [ -f /etc/systemd/system/lanfold-plugin@.service ] \
  || { echo "run packaging/install-local.sh first (it installs the agent and the plugin unit)" >&2; exit 1; }

dir=/usr/lib/lanfold/plugins/$id
systemctl stop "lanfold-plugin@$id.service" 2>/dev/null || true
install -d -m 0755 "$dir/bin"
install -m 0644 "$manifest" "$dir/manifest.toml"
install -m 0755 "$bin" "$dir/bin/lanfold-plugin-$id"

args='--plugins-dir /usr/lib/lanfold/plugins --plugins-sandbox systemd'
if ! grep -q -- '--plugins-dir' /etc/lanfold/agent.env; then
  if grep -q '^LANFOLD_AGENT_ARGS="' /etc/lanfold/agent.env; then
    sed -i "s|^LANFOLD_AGENT_ARGS=\"\(.*\)\"|LANFOLD_AGENT_ARGS=\"\1 $args\"|" /etc/lanfold/agent.env
  else
    printf 'LANFOLD_AGENT_ARGS="%s"\n' "$args" >> /etc/lanfold/agent.env
  fi
  echo "turned plugins on in /etc/lanfold/agent.env"
fi

systemctl restart lanfold-agent
for _ in $(seq 50); do systemctl is-active --quiet "lanfold-plugin@$id.service" && break; sleep 0.2; done
if systemctl is-active --quiet "lanfold-plugin@$id.service"; then
  echo "installed plugin '$id' (running as $(ps -o user= -p "$(systemctl show -p MainPID --value "lanfold-plugin@$id.service")"))"
else
  journalctl -u lanfold-agent -n 15 --no-pager; journalctl -u "lanfold-plugin@$id.service" -n 15 --no-pager
  echo "the plugin did not start; see the log above" >&2; exit 1
fi
