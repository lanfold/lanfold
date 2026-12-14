# Lanfold

**A LuCI-style web control panel for Linux machines that act as a router, gateway or container host, on the distro you already run.**

> **Status: early development (M2).** Nothing here configures your system yet.
> Lanfold can *detect* what a machine runs (`lanfold detect`) and show it in a read-only web panel
> (overview, graphs, logs, processes, interfaces, backends; see [docs/running.md](docs/running.md)).
> APIs, file formats and the CLI will change without notice.

## What it is

OpenWrt's LuCI gives you a dense, complete web UI where every setting is one page away. Lanfold aims for the same experience on a **general-purpose Linux distro** (Debian, Ubuntu, Fedora, Rocky/Alma, Arch, Alpine, Raspberry Pi OS) on any hardware: a mini PC, a Raspberry Pi or other SBC, a VM or a VPS.

Lanfold does not ship its own network stack, DHCP server or firewall. It **controls the ones your system already has**: NetworkManager, systemd-networkd, netplan or ifupdown; nftables or iptables; dnsmasq; hostapd; systemd or OpenRC; Docker or Podman; apt, dnf, pacman or apk.

Design principles:

- **Detect, don't assume.** Backends are chosen at run time from what is installed and *active*, never from a hard-coded distro.
- **Capability-driven UI.** Anything the machine cannot do is hidden or disabled with the reason and how to fix it.
- **Safe apply.** Every network change goes through apply-with-rollback: if you do not confirm within 90 seconds, or the box loses its gateway, DNS or panel, it reverts on its own.
- **Least privilege.** The web server runs unprivileged; privileged work happens in a separate agent with a narrow, typed API.
- **Offline first.** No cloud account or internet connection required.
- **Single static binary** per component, plus native packages.

## Try it

```sh
cargo install lanfold        # once published; or build from source below
lanfold detect               # table
lanfold detect --json        # machine-readable
```

From source:

```sh
git clone https://github.com/lanfold/lanfold
cd lanfold
cargo run -- detect
cargo run -- detect --fixture fixtures/debian-13-nm-rpi4   # fake mode: a recorded Raspberry Pi
```

Example (Raspberry Pi 4, Debian 13):

```
OS         Debian GNU/Linux 13 (trixie)  [id=debian version=13]
Arch       aarch64 (glibc)
Init       systemd
Kernel     6.12.47+rpt-rpi-v8
Board      rpi4 (Raspberry Pi 4 Model B Rev 1.5)

D-Bus services
  org.freedesktop.NetworkManager     active
  org.freedesktop.network1           inactive
  org.freedesktop.resolve1           inactive
...
```

## Architecture

```
 browser --HTTPS/WS--> lanfold-web (unprivileged)
                           |  JSON-RPC over a unix socket
                           v
                     lanfold-agent (root) --> backends --> NetworkManager / nft / systemd / docker / ...
```

| Crate | Purpose |
|---|---|
| `lanfold` | Main binary (`lanfold`) |
| `lanfold-cli` | CLI commands |
| `lanfold-platform` | Platform detection, backend traits, capabilities |
| `lanfold-core` | Desired state, diff/plan, validation, apply/rollback engine |
| `lanfold-proto` | Types shared by agent, web and CLI |
| `lanfold-agent` | Privileged agent (Linux only) |
| `lanfold-web` | Web server and embedded frontend |
| `lanfold-backend-*` | One crate per backend family |
| `lanfold-plugin-host`, `lanfold-plugin-sdk` | Out-of-process plugin system |
| `xtask` | Developer tasks (`cargo xtask ...`) |

## Roadmap

- **M0, scaffold** (done): workspace, CI on Linux, fake mode, `lanfold detect`
- **M1, platform detection** (done): full read-only detection, tested across a distro matrix
- **M2, agent and web skeleton** (done): login, overview, backends, interfaces, logs, processes, realtime graphs (read-only)
- **M3, network write path**: NetworkManager and systemd-networkd, apply/rollback engine, DHCP/DNS, nftables
- **M4, breadth**: netplan, ifupdown, iptables, hostapd, Multi-WAN, VLANs, IPv6, SQM, containers, backups
- **M5, plugins and fleet**: signed `.lfp` plugins, catalog, users and roles, multi-machine fleet
- **M6, packaging**: deb, rpm, apk, AUR, `install.sh`, setup wizard

## Development

Lanfold builds and runs in fake mode on Linux, macOS and Windows. See [docs/dev-setup.md](docs/dev-setup.md), then:

```sh
cargo xtask doctor   # check your toolchain
cargo build          # default members: everything that builds on every OS
cargo test
```

## License

Licensed under either of

- Apache License, Version 2.0 ([LICENSE-APACHE](LICENSE-APACHE))
- MIT license ([LICENSE-MIT](LICENSE-MIT))

at your option.

Unless you explicitly state otherwise, any contribution intentionally submitted for inclusion in the work by you, as defined in the Apache-2.0 license, shall be dual licensed as above, without any additional terms or conditions.
