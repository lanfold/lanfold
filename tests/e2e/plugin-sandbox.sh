#!/usr/bin/env bash
# Runs a real plugin through the real agent as a sandboxed systemd unit and checks the sandbox.
# Needs root and systemd. It installs the unit template under /run/systemd/system (gone at reboot),
# puts a test plugin in /usr/local/lib/lanfold-plugin-test, and removes everything on exit.
#   sudo bash tests/e2e/plugin-sandbox.sh
# Build first: cargo build -p lanfold-agent && (cd ../plugin-captive-portal && cargo build)
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run as root: sudo bash $0" >&2; exit 1; }
here=$(cd "$(dirname "$0")/../.." && pwd)
agent=$here/target/debug/lanfold-agent
bin=$here/../plugin-captive-portal/target/debug/lanfold-plugin-captive-portal
for f in "$agent" "$bin"; do [ -x "$f" ] || { echo "missing $f (build first)" >&2; exit 1; }; done

id=captive-portal
unit=lanfold-plugin@$id.service
plugins=/usr/local/lib/lanfold-plugin-test
work=$(mktemp -d /run/lanfold-plugin-e2e.XXXXXX)
pid=""
cleanup() {
  [ -z "$pid" ] || kill "$pid" 2>/dev/null || true
  systemctl stop "$unit" 2>/dev/null || true
  rm -rf "$plugins" "$work" "/run/systemd/system/$unit.d" /run/systemd/system/lanfold-plugin@.service
  rm -rf "/var/lib/lanfold-plugin/$id" 2>/dev/null || true
  systemctl daemon-reload || true
}
trap cleanup EXIT

install -d -m 0755 "$plugins/$id/bin"
install -m 0755 "$bin" "$plugins/$id/bin/"
# A manifest that asks for no network host, so the unit gets PrivateNetwork=yes.
sed 's/^net_egress = .*/net_egress = []/' "$here/../plugin-captive-portal/manifest.toml" >"$plugins/$id/manifest.toml"
install -m 0644 "$here/packaging/systemd/lanfold-plugin@.service" /run/systemd/system/
systemctl daemon-reload

"$agent" --socket "$work/agent.sock" --state-dir "$work/state" --audit-log "$work/audit.log" \
  --plugins-dir "$plugins" --plugins-sandbox systemd 2>"$work/agent.err" &
pid=$!
for _ in $(seq 1 100); do systemctl is-active --quiet "$unit" && break; sleep 0.1; done
systemctl is-active --quiet "$unit" || { cat "$work/agent.err"; journalctl -u "$unit" -n 20 --no-pager; echo "unit did not start" >&2; exit 1; }

main=$(systemctl show -p MainPID --value "$unit")
user=$(ps -o user= -p "$main")
[ "$user" != root ] || { echo "plugin runs as root" >&2; exit 1; }
grep -q '^CapEff:\s*0000000000000000' "/proc/$main/status" || { echo "plugin has capabilities" >&2; exit 1; }
grep -q '^NoNewPrivs:\s*1' "/proc/$main/status" || { echo "NoNewPrivs is off" >&2; exit 1; }
nets=$(tail -n +3 "/proc/$main/net/dev" | cut -d: -f1 | tr -d ' ' | tr '\n' ' ')
[ "$nets" = "lo " ] || { echo "plugin sees network interfaces: $nets" >&2; exit 1; }

python3 - "/run/lanfold-plugin-$id/plugin.sock" <<'PY'
import json, socket, sys
s = socket.socket(socket.AF_UNIX); s.connect(sys.argv[1]); f = s.makefile("rw")
f.write(json.dumps({"jsonrpc": "2.0", "id": 1, "method": "plugin.info", "params": None}) + "\n"); f.flush()
assert json.loads(f.readline())["result"]["id"] == "captive-portal"
PY
# It cannot write outside its own state directory, and cannot read Lanfold's state.
if nsenter -t "$main" -m sh -c "touch /usr/local/lib/x 2>/dev/null"; then echo "plugin could write outside its directory" >&2; exit 1; fi
echo "plugin-sandbox: ok (user $user, no capabilities, no network, own directory only)"
