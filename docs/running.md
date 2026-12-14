# Running the panel (M2, read-only)

Two processes, as in the architecture: `lanfold-agent` answers read-only questions about the machine on a unix
socket, and `lanfold-web` (no special privileges) serves the HTTP API and the frontend. Both are Linux-only.

```text
browser ──HTTP──▶ lanfold-web ──unix socket (0660)──▶ lanfold-agent ──▶ /proc, /sys, journalctl, ip, df, systemctl
```

## Build

```sh
cd web && pnpm install --frozen-lockfile && pnpm build   # produces web/dist, embedded into lanfold-web
cd .. && cargo build --release -p lanfold-agent -p lanfold-web
```

Cross-compile for a Raspberry Pi from any machine with the repo's pinned toolchain (no extra linker needed,
the musl targets ship their own libc and Rust ships `rust-lld`):

```sh
CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER=rust-lld \
  cargo build --release -p lanfold-agent -p lanfold-web --target aarch64-unknown-linux-musl
```

`lanfold-web` embeds `web/dist` at compile time; build the frontend first or it serves a "frontend not built"
message. For frontend work, `--web-root web/dist` serves the files from disk instead.

## Start

```sh
# 1. the agent (as root in production; any user works for trying the read-only pages)
lanfold-agent --socket /run/lanfold/agent.sock

# 2. a user (the password is read from the first line of stdin, at least 8 characters)
printf '%s\n' "$PASSWORD" | lanfold-web user add alice --role admin

# 3. the web server (loopback only unless told otherwise)
lanfold-web serve --listen 127.0.0.1:8080
```

Then open `http://127.0.0.1:8080` (or tunnel to it with `ssh -L 8080:127.0.0.1:8080 host`).

Settings can also live in `[web]` of `/etc/lanfold/lanfold.toml` (`listen`, `agent_socket`, `users_file`,
`web_root`, `secure_cookie`); command-line flags win.

| Flag | Default |
|---|---|
| `--listen` | `127.0.0.1:8080` |
| `--agent-socket` | `/run/lanfold/agent.sock` |
| `--users-file` | `/var/lib/lanfold/users.toml` |
| `--web-root` | the embedded frontend |
| `--secure-cookie` | off (turn on when TLS is terminated in front of the panel) |

`lanfold-web user list` shows who exists; `user add` on an existing name changes that user's role and password.

The agent also takes `--state-dir` (default `/etc/lanfold/state`: desired state, `pending/`, `history/` and the
snapshots of an apply that is waiting), `--audit-log` (default `/var/lib/lanfold/audit.log`, mode 0600, one JSON
object per line) and `--confirm-window SECONDS` (default 90, 5 to 3600).

## What it does today

Read-only pages: Login, Overview, Realtime graphs, System log, Processes, Interfaces, Backends. Everything else in
the sidebar answers 404 until its milestone. Process signals are refused (`403 read_only`).

Firewall (administrators change it, everyone signed in can read it): zones, traffic rules, port forwards, NAT and
custom statements. Saving does not apply; "Save & Apply" shows what will change, applies it, and then asks you to
confirm within the window (the countdown is shown at the top of the page). The same flow is available through the API
(below).

On a machine with no firewall configured the page starts from a suggestion built from the machine's interfaces. The
suggestion keeps SSH and this panel's port reachable from the WAN zone, because the machine is often managed over the
interface that is also its uplink. Nothing is changed until you apply it.

## Changing the firewall (M3)

Changes never touch the system until they are applied, and an apply has to be confirmed:

```text
PUT  /api/v1/firewall/config     save a pending configuration (admin)           -> nothing changes yet
GET  /api/v1/firewall/plan       what applying it would change
POST /api/v1/firewall/apply      snapshot, apply, health-check, open the window  -> {id, confirm_within_s}
POST /api/v1/firewall/confirm    {id} keep it
POST /api/v1/firewall/rollback   {id} undo it now
POST /api/v1/firewall/discard    throw the pending configuration away
GET  /api/v1/firewall/config     {current, pending, waiting}
```

If nobody confirms within the window (90 s), or the system fails a health check, the **agent** rolls back, so a browser
that lost its connection because of the change still gets rolled back. The snapshots are on disk while the window is
open: if the agent crashes or the machine reboots, the next start rolls back first. Every step is in the audit log with
the user who did it (`system` for the agent's own rollbacks).

Lanfold owns one nftables table, `inet lanfold`, and replaces it in one atomic transaction after checking the script
with `nft -c`. It never reads, changes or deletes another table, so Docker's, Tailscale's and your own rules keep
working beside it. The structured model (zones, traffic rules, port forwards, NAT, custom statements) is in
`lanfold-proto/src/firewall.rs`; "custom statements" may only `add rule|set|map|element inet lanfold ...`.

Only admins can change the firewall; everyone signed in can read it.

## Changing interface addressing (systemd-networkd)

Off by default. Start the agent with `--network-dir /etc/systemd/network` and the Interfaces page
gets a **Configure** button per interface (administrators only): DHCP or static addresses, gateway,
DNS and MTU. It uses the same save, plan, apply, confirm-or-roll-back flow as the firewall, over the
`network` category (`/api/v1/network/{config,plan,apply,confirm,rollback,discard}`; plan, apply,
confirm and rollback act on every pending category at once, the firewall's included).

- Lanfold writes only `05-lanfold-<interface>.network`, each starting with a marker line. It never
  edits or deletes a file without that marker and refuses to overwrite a same-named file it did not
  write. The `05-` prefix sorts before the usual `10-` (netplan), `20-` and `99-` files, so for an
  interface Lanfold manages, its file wins; interfaces that are not listed are left alone.
- Applying runs `networkctl reload`, then `networkctl reconfigure <interface>` for each changed one.
  A link that does not exist makes the apply fail and roll back.
- Health check: if the machine had an IPv4 default route before the apply, it must have one after
  (given up to 15 s for DHCP). A box that never had one is not failed for lacking one.
- A gateway must be inside one of the interface's own subnets: the usual way to lock yourself out.
- Do not point this at the interface you reach the panel through unless you mean to: the 90 s
  confirmation window is the safety net, and it only helps if the change keeps you connected or you
  can wait for the automatic rollback.
- Tested with real networkd by `tests/e2e/networkd.sh` (CI job `networkd`).
- The dialog warns when the interface carries your connection to the panel (the page was loaded
  through one of its addresses).
- Seen once on a Raspberry Pi 3 (Ubuntu 24.04, systemd 255, netplan-managed `eth0` on a Windows ICS
  network): applying a file for another interface was followed in the same second by networkd
  reconfiguring `eth0`, which lost its DHCP lease and came back with a different address, so the
  panel was unreachable and the change was rolled back at the next boot. The Pi was also logging
  under-voltage, and the same sequence in a container (systemd 255, DHCP on a veth) did not
  reconfigure the unrelated link, so the cause is not established.
- Not yet: IPv6 router advertisements and DHCPv6 settings, bridges/VLANs/bonds, Wi-Fi, NetworkManager
  and netplan backends. Operators cannot change addressing yet (`network_write` is admin-only).

## Starting at boot, and what survives a reboot

The kernel's firewall does not survive a reboot, so the agent puts it back: on every start it first undoes an apply
that was waiting for confirmation when the last run died, then **restores the configuration you confirmed** (never a
pending edit, and with no confirmation window: nobody is there to press the button, and a timer would remove the
firewall a minute and a half after every boot). The same snapshot, apply and health-check sequence as an apply
protects it; if the confirmed configuration cannot be loaded (an interface that is gone, say) it is undone, the agent
says so loudly in its log and in the audit log (`boot restore`), and the machine is left without the Lanfold table
rather than half-loaded. That never locks anybody out, but check the log if the firewall matters to you.

This only works if the agent's state is on a disk that survives the reboot: the default `/etc/lanfold/state` is, `/tmp`
is not.

`packaging/systemd/` has two units for starting both processes at boot (proper packages come with M6; these are what
the Raspberry Pi test uses):

```sh
sudo install -m 0755 lanfold-agent lanfold-web /usr/local/bin/
sudo groupadd --system lanfold
sudo useradd --system --gid lanfold --home-dir /var/lib/lanfold-web --shell /usr/sbin/nologin lanfold
sudo install -m 0644 packaging/systemd/lanfold-agent.service packaging/systemd/lanfold-web.service /etc/systemd/system/
sudo mkdir -p /etc/lanfold && printf '[web]\nlisten = "0.0.0.0:8080"\n' | sudo tee /etc/lanfold/lanfold.toml
sudo systemctl daemon-reload && sudo systemctl enable --now lanfold-agent lanfold-web
printf '%s\n' "$PASSWORD" | sudo -u lanfold lanfold-web user add alice --role admin --users-file /var/lib/lanfold-web/users.toml
```

`--socket-group lanfold` makes the agent give its socket to that group (mode 0660), so the unprivileged web server can
reach it and nobody else can. The units were checked with `systemd-analyze verify`; they have not been run under
systemd by the tests, so look at `systemctl status` and `journalctl -u lanfold-agent` the first time.

## Testing the firewall

These tests change the kernel's ruleset, so they run only in a throwaway network namespace and never on your own
network (CI uses `unshare --net`; locally use a privileged container with `--network none`):

| What | How |
|---|---|
| Rendering and the backend with a scripted `nft` | `cargo test -p lanfold-backend-nft` |
| The apply engine against the real `nft` | `LANFOLD_TEST_NFT=1 real_nft` (`crates/lanfold-backend-nft/tests/real_nft.rs`) |
| Real packets through the generated ruleset | `crates/lanfold-backend-nft/tests/packets.sh` |
| web -> agent -> nft over HTTP, timeout rollback, crash recovery, restore after a reboot | `tests/e2e/firewall.sh` |

Security properties that are in place and tested (`crates/lanfold-web/tests/http.rs`):

- passwords are argon2id; unknown users cost the same time as wrong passwords;
- 5 failed logins lock that name for 60 s;
- the session cookie is `HttpOnly; SameSite=Strict`, and every non-GET request needs the CSRF token;
- every API path except login needs a session (unknown paths answer 401, not 404, when signed out);
- the agent socket is `0660`, the agent only answers a fixed list of typed methods, and parameters that end up on a
  command line (unit names) are validated first.

## Known limits

- **The firewall is the only thing that can be written**; networks, DHCP/DNS and Wi-Fi are still read-only.
- Applying the firewall needs an agent running as root (nftables refuses anything else): as a normal user the page, saving
  and the plan work, and an apply is refused with the system's reason before anything is changed. Start the agent with
  `--socket-group <group>` so the web server's group can reach its socket.
- **No HTTPS yet.** Do not expose the port beyond a network you trust; use `--secure-cookie` only behind a TLS proxy.
- The default bind is loopback. The brief's "LAN and VPN interfaces only" default needs interface awareness and comes later.
- Sessions, the login limiter and the last hour of metrics are in memory: a restart signs everyone out and empties the
  graphs. The 24 h / 7 d graph ranges show whatever the agent still holds. The audit log is a JSON-lines file for now;
  SQLite (users, sessions, audit, metrics) comes later.
- Roles (`Role::permissions()` is the one table used for enforcement and shown on the Users page):
  `admin` may view, change the firewall and manage users; `operator` and `viewer` may only view.
- Users page (admin): add a user, change a role, reset a password, remove a user. Role changes,
  resets and removals sign that user out at once (sessions are checked against the users file on
  every request). The last administrator cannot be demoted or removed, and nobody can remove
  themselves. Everyone can change their own password from the sidebar (other sessions are signed out).
  API: `GET/POST /api/v1/users`, `PUT/DELETE /api/v1/users/{name}`, `PUT /api/v1/session/password`.
  Invites, 2FA and API tokens are not built yet.
- Logs, storage and service status come from `journalctl`, `df` and `systemctl`; on a machine without them those
  parts of the pages are empty.
