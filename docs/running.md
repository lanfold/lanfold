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
# 1. the agent (as root in production; any user works for trying it out, with less to read)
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

## What it does today

Read-only pages: Login, Overview, Realtime graphs, System log, Processes, Interfaces, Backends. Everything else in
the sidebar answers 404 until its milestone. Process signals are refused (`403 read_only`).

Security properties that are in place and tested (`crates/lanfold-web/tests/http.rs`):

- passwords are argon2id; unknown users cost the same time as wrong passwords;
- 5 failed logins lock that name for 60 s;
- the session cookie is `HttpOnly; SameSite=Strict`, and every non-GET request needs the CSRF token;
- every API path except login needs a session (unknown paths answer 401, not 404, when signed out);
- the agent socket is `0660`, the agent only answers a fixed list of typed methods, and parameters that end up on a
  command line (unit names) are validated first.

## Known limits

- **No HTTPS yet.** Do not expose the port beyond a network you trust; use `--secure-cookie` only behind a TLS proxy.
- The default bind is loopback. The brief's "LAN + Tailscale only" default needs interface awareness and comes later.
- Sessions, the login limiter and the last hour of metrics are in memory: a restart signs everyone out and empties the
  graphs. The 24 h / 7 d graph ranges show whatever the agent still holds. SQLite arrives with the audit log.
- The socket is mode `0660` but the agent does not `chown` it to a `lanfold` group yet: run both processes as the same
  user until the packaging sets that up.
- Roles are stored and shown, but nothing is restricted by role yet (there is nothing to write).
- Logs, storage and service status come from `journalctl`, `df` and `systemctl`; on a machine without them those
  parts of the pages are empty.
