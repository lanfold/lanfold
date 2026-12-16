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

## Changing interface addressing

Off by default: changing a machine's addressing has to be asked for. Pick the backend with
`--network-backend`:

| Value | Backend |
|---|---|
| `off` (default) | none; the Interfaces page is read-only |
| `networkd` | systemd-networkd, files in `--network-dir` (default `/etc/systemd/network`) |
| `networkmanager` | NetworkManager over D-Bus |
| `auto` | the one that is running: NetworkManager if it owns its bus name, else networkd, else off |

`--network-dir DIR` on its own still means networkd. The agent prints the backend it picked, and
`GET /api/v1/network/config` names it (`backend`) with the optional settings it supports
(`features`): the dialog offers a DHCP server only when `dhcp_server` is listed.

### systemd-networkd

Start the agent with `--network-backend networkd` (or `--network-dir /etc/systemd/network`) and the Interfaces page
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
- Health check (shared by both network backends and the firewall): what the machine had before the apply it must
  have after, given up to 15 s for DHCP to settle: an IPv4 default route, a default gateway that
  answers `ping`, a resolver from `/etc/resolv.conf` that answers a DNS query (the first three are
  tried). Anything that did not work before is not required, so a LAN-only or offline box is never
  failed for lacking it. A machine without `ping` skips the gateway check. Whether the panel is
  reachable is not checked: if it is not, nobody can confirm, and the window rolls the change back.
  The check runs after the apply and every second of the confirmation window. The firewall adds it to
  its own check (the `inet lanfold` table is loaded): a ruleset that cuts the machine off from its gateway
  or its resolver is rolled back (2 s to answer again), measured against what worked just before that apply.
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

### Joining a Wi-Fi network (client)

Off by default. `--wifi-client networkmanager` lets the Wireless page scan for networks and join one with an interface
NetworkManager manages (`GET /api/v1/wifi/networks?interface=IF`, `POST /api/v1/wifi/join`). Scanning needs only a
signed-in user; joining needs `network_write` and is recorded in the audit log (interface and network name, never the
passphrase). The passphrase goes to NetworkManager over D-Bus and is stored in the profile `lanfold-wifi:<ssid>`; the API
never returns it. A network you saved yourself (desktop, `nmcli`) is used as it is when no passphrase is given and is never
edited or deleted. Joining is not an apply-with-rollback change: if the new network does not come up within 30 seconds,
Lanfold removes the profile it just made and re-activates the previous one. WEP and enterprise (802.1X) networks are
listed but cannot be joined yet, and there is no disconnect button. Not tested against a real join yet: the scan was.

## Plugins

Off by default. `--plugins-dir DIR` (each plugin in `DIR/<id>/` with `manifest.toml` and `bin/lanfold-plugin-<id>`)
makes the agent start every valid plugin as its own process (sockets in `<socket dir>/plugins/`, data in
`--plugins-data`, default `/var/lib/lanfold/plugins/<id>`). A plugin that fails to start is reported in the agent log
and in `GET /api/v1/plugins`; the others still run. A plugin exits by itself when the agent dies. Calls:
`POST /api/v1/plugins/<id>/call` with `{"method": ..., "params": ...}`; `status` and `*.get` need only a signed-in
user, every other method needs `network_write`. Not there yet: the `.lfp` installer and signatures,
restarting a crashed plugin and enforcing `net_egress` beyond "none".

### Sandbox

With `--plugins-sandbox systemd` the agent starts each plugin as `lanfold-plugin@<id>.service` instead of as its own child.
`packaging/install-local.sh` installs `packaging/systemd/lanfold-plugin@.service` and creates `/usr/lib/lanfold/plugins`; turn it on with the `LANFOLD_AGENT_ARGS` line in `/etc/lanfold/agent.env`. The unit gives the plugin a throwaway user
(`DynamicUser`), a read-only system, no home, no capabilities, no new privileges, a syscall filter, a memory cap, and only
two writable places: `/run/lanfold-plugin-<id>` and `/var/lib/lanfold-plugin/<id>`. A manifest with an empty `net_egress`
also gets `PrivateNetwork=yes` (no network at all); any other value gets the host's network, because per-host filtering
is not enforced yet. The plugins directory must be readable by other users. A sandboxed plugin keeps running if the agent
stops; the next agent start restarts it. Check it on a real systemd with `sudo bash tests/e2e/plugin-sandbox.sh`
(installs the unit under `/run`, removes everything on exit).

A plugin's page (`/system/plugins/<id>`, linked from the list) is drawn from the schema the plugin returns for `plugin.ui`
(`lanfold_plugin_sdk::ui`: status, form and action sections; fields switch, text with write-only secrets, number, select and
nested lists) and its texts from `plugin.i18n`. Everything on it is read through the same call API, so it needs no new rights.
First plugin: `plugin-captive-portal` (sibling repository).

### Multi-WAN (routes)

Off by default. Start the agent (as root) with `--wan-backend routes`. Each WAN is an interface plus a **fixed IPv4
gateway**; Lanfold writes the IPv4 default routes itself, tagged `proto 99`, and removes only those (routes from DHCP,
NetworkManager or you are never touched). Failover: one route per working WAN, metric `10 + priority`, so the kernel
takes the best live one (a DHCP default route at metric 100 loses to it, so give a WAN to Lanfold only on purpose).
Load balance: one multipath route with each working WAN's weight. A monitor pings the health targets through each
enabled WAN (`ping -I`) every `interval_s`; a verdict flips after `fail_count` bad or `recover_count` good rounds in
a row, and only then are the routes rewritten. A new configuration starts with every enabled WAN counted as up.
`GET /api/v1/wan/status` lists the WANs the monitor sees as up.

Real test, no root needed (private namespaces, two veth uplinks): `bash tests/e2e/wan.sh`.

### Wi-Fi access points (hostapd)

Off by default. Start the agent (as root) with `--wifi-backend hostapd` (and `--wifi-dir DIR`, default
`/etc/lanfold/hostapd`). Install `hostapd` and the template unit `packaging/systemd/lanfold-hostapd@.service`
once. Each access point is one instance, `lanfold-hostapd@<interface>`, with its config in `<dir>/<interface>.conf`
(mode 0600, it holds the passphrase). The unit starts only while that file exists. The passphrase is write-only:
the API returns `passphrase_set` and a save that leaves it out keeps the stored one. Health is "unit active and
the interface is in AP mode". `GET /api/v1/wifi/radios` lists the Wi-Fi interfaces from `iw`.

Limit: tell NetworkManager to leave the interface alone (`nmcli device set <if> managed no`), Lanfold does not.
Real test: `sudo apt install hostapd`, build with `cargo test -p lanfold-backend-hostapd --test real_hostapd --no-run`,
then `sudo bash tests/e2e/hostapd.sh` (virtual radios from `mac80211_hwsim`). Not run in CI.

### DHCP and DNS (dnsmasq)

Off by default. Start the agent with `--dhcp-backend dnsmasq` (and, only if you must, `--dhcp-config FILE`,
default `/etc/lanfold/dnsmasq/lanfold.conf`, and `--dhcp-leases FILE`, default `/var/lib/lanfold/dnsmasq.leases`).
The agent has to run as root: it manages a systemd unit.

Lanfold runs **its own dnsmasq**, apart from any `dnsmasq.service` the distro ships. Install the unit once
(`packaging/systemd/lanfold-dnsmasq.service` into `/etc/systemd/system/`, then `systemctl daemon-reload`). It starts
only while Lanfold's config file exists: an apply writes the file, has dnsmasq check it (`dnsmasq --test`, a
rejected config never replaces the running one), enables and restarts the unit; with nothing to serve it removes
the file and stops the unit. Without the unit an apply fails and says so.

What the desired state holds (`/api/v1/dhcp/config`, same save, plan, apply, confirm and rollback as the network,
permission `network_write`; `/api/v1/dhcp/leases` lists the active leases):

- **Scopes**, one per LAN interface: the pool, the lease time, the router and the DNS servers announced. The pool
  must lie in the interface's own subnet; dnsmasq ignores a range that does not.
- **Static leases**: a MAC to an IPv4 address, optionally with a hostname and a lease time (none: never expires).
- **DNS records** only this LAN's resolver knows (`0.0.0.0` blocks a name), upstream **forwarders** (none: the
  system's `resolv.conf`), the LAN's **domain**, and two protections that are on by default (no forwarding of names
  without a dot, DNS-rebinding protection).

- **Resolver sources and extras**: a resolv file for the upstream servers (used when no forwarders are set), more
  hosts files, query logging, sequential address allocation, a lease limit and the DNS cache size.

Before it touches the unit an apply checks that each scope's interface exists, has an IPv4 address, and that the
whole pool lies in one of its subnets; otherwise it fails and rolls back. (The network category applies first, so an
address set in the same change counts.)

dnsmasq binds only the interfaces of its scopes and never the loopback, so it does not clash with systemd-resolved's
stub listener on `127.0.0.53`. Health after an apply: the unit must still be running a moment after it started (a dnsmasq that cannot bind exits
at once), and dnsmasq must answer a DNS query (`version.bind`, which it answers itself, so a dead upstream does not
count against it) on the address of every interface it serves.

Tested against a real dnsmasq, a real DHCP client and real DNS queries in private namespaces:
`bash tests/e2e/dnsmasq.sh` (CI job `dnsmasq`). Not covered: the systemd unit itself (the test plays `systemctl`).

### NetworkManager

Start the agent with `--network-backend networkmanager` (or `auto` on a machine where NetworkManager
runs). The same dialog and apply flow; underneath:

- Lanfold owns only the connection profiles it creates: one per interface, named
  `Lanfold <interface>`, with a UUID derived from the interface name. Each carries a marker
  (a `lanfold:` prefix on `connection.stable-id`) and the configuration it was made from
  (the rest of that string). A profile without the marker (the distro's, yours, cloud-init's) is never
  edited or deleted; it stays where it is.
- Lanfold's profile has `autoconnect-priority` 100, above NetworkManager's default 0, so it wins at
  boot. Removing an interface from Lanfold deletes its profile, and NetworkManager goes back to your
  own profile for that device.
- Applying adds or updates the profile (stored on disk by NetworkManager) and activates it on the
  device, then waits up to 15 s for the device to be activated. A failed activation, or an interface
  NetworkManager does not know, makes the apply fail and roll back. A profile whose configuration
  did not change is not re-activated.
- Wired interfaces only for now (NetworkManager device types ethernet and veth); Wi-Fi, bridges,
  bonds and VLANs are refused with a message.
- No DHCP server on an interface: NetworkManager's `shared` mode also adds its own NAT rules, which
  would fight the firewall. The dialog shows the switch disabled with the reason; the API refuses it.
- The health check is the same as networkd's.
- Profiles changed by hand with `nmcli` keep Lanfold's marker, so Lanfold still treats them as its
  own, and overwrites them on the next apply that touches that interface.
- Tested: the profile renderer and the apply/restore logic against an in-memory NetworkManager, and
  the D-Bus types against the wire format. A read-only test against a live NetworkManager
  (`cargo test -p lanfold-backend-nm -- --ignored live_`) lists profiles and devices. Adding,
  updating, activating and deleting against a real NetworkManager is not covered by CI yet.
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

On a machine you mean to keep, `sudo bash packaging/install-local.sh` does the steps above from binaries built with
`cargo build --release` (it creates the `lanfold` user, installs the binaries and units, keeps every backend off, asks
you for the first administrator's password, and can be run again to update). Backends are turned on in
`/etc/lanfold/agent.env` (`LANFOLD_AGENT_ARGS="--network-backend networkmanager ..."`), then `systemctl restart lanfold-agent`.
Remove it with `sudo systemctl disable --now lanfold-web lanfold-agent` and by deleting the units, `/usr/local/bin/lanfold-*`,
`/etc/lanfold` and `/var/lib/lanfold*`.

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
