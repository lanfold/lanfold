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

## Testing the firewall

These tests change the kernel's ruleset, so they run only in a throwaway network namespace and never on your own
network (CI uses `unshare --net`; locally use a privileged container with `--network none`):

| What | How |
|---|---|
| Rendering and the backend with a scripted `nft` | `cargo test -p lanfold-backend-nft` |
| The apply engine against the real `nft` | `LANFOLD_TEST_NFT=1 real_nft` (`crates/lanfold-backend-nft/tests/real_nft.rs`) |
| Real packets through the generated ruleset | `crates/lanfold-backend-nft/tests/packets.sh` |
| web -> agent -> nft over HTTP, timeout rollback, crash recovery | `tests/e2e/firewall.sh` |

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
  and the plan work, and an apply is refused with the system's reason before anything is changed. The socket is `0660`
  and owned by whoever started the agent, so when you start the agent with `sudo` for a trial, give the web server's
  user access to it (`sudo chown <web user> /run/lanfold/agent.sock`) until packaging sets up the `lanfold` group.
- **No HTTPS yet.** Do not expose the port beyond a network you trust; use `--secure-cookie` only behind a TLS proxy.
- The default bind is loopback. The brief's "LAN + Tailscale only" default needs interface awareness and comes later.
- Sessions, the login limiter and the last hour of metrics are in memory: a restart signs everyone out and empties the
  graphs. The 24 h / 7 d graph ranges show whatever the agent still holds. The audit log is a JSON-lines file for now;
  SQLite (users, sessions, audit, metrics) comes later.
- The socket is mode `0660` but the agent does not `chown` it to a `lanfold` group yet: run both processes as the same
  user until the packaging sets that up.
- Roles: only `admin` may change the firewall. Reading is open to every signed-in user.
- Logs, storage and service status come from `journalctl`, `df` and `systemctl`; on a machine without them those
  parts of the pages are empty.
