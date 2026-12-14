# Development setup

Lanfold has three development modes:

| Mode | What it is for | Runs on |
|---|---|---|
| **Fake mode** | UI, API and core logic against recorded machines (`fixtures/`) | Linux, macOS, Windows |
| **Linux VM** | Real backends (NetworkManager, networkd, nftables, ...) and integration tests in network namespaces | A Linux VM or WSL2 |
| **Remote agent** | Web UI on your machine, agent on a real Linux box over SSH | Any (planned for M2) |

Run `cargo xtask doctor` at any time: it lists what is missing on this machine and the command to install it.

## Common to every OS

- **Rust**: install [rustup](https://rustup.rs). The toolchain version, components and Linux cross targets are pinned in `rust-toolchain.toml`; rustup installs them on the first `cargo` command in the repo.
- **Node LTS + pnpm**: for the frontend in `web/` (from M2). `corepack enable pnpm`.
- **zig + cargo-zigbuild**: to cross-compile static Linux binaries (`x86_64`, `aarch64`, `armv7` × `gnu`/`musl`).

```sh
cargo install --locked cargo-zigbuild
cargo zigbuild --release -p lanfold --target aarch64-unknown-linux-musl
```

Plain `cargo build` / `cargo test` build only the **default members**, the crates that work on every OS. The agent and backends are Linux-only; build them with `cargo build --workspace` (they compile, but do nothing, off Linux).

## macOS

1. `xcode-select --install` (Command Line Tools: system linker).
2. `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`
3. `brew install node zig` and `corepack enable pnpm`
4. `cargo install --locked cargo-zigbuild`
5. Linux VM for backend work: [OrbStack](https://orbstack.dev) (recommended, `brew install orbstack`), or Lima (`brew install lima`) / UTM.

Cross-compiling for a Raspberry Pi works directly:

```sh
cargo zigbuild --release -p lanfold --target aarch64-unknown-linux-musl
```

## Windows

1. Visual Studio Build Tools with the "Desktop development with C++" workload (MSVC linker).
2. `winget install Rustlang.Rustup`
3. `winget install OpenJS.NodeJS.LTS` and `corepack enable pnpm`
4. WSL2 for Linux builds and tests: `wsl --install -d Ubuntu`, then in WSL add to `/etc/wsl.conf`:

   ```ini
   [boot]
   systemd=true
   ```

   and restart it with `wsl --shutdown`. Use Hyper-V or VirtualBox instead if you need a full NetworkManager setup.
5. Cross-compile from inside WSL2 (recommended), or with `cross` through Docker Desktop.

Keep the repo on the WSL filesystem when working from WSL (much faster than `/mnt/c`). The repo's `.gitattributes` forces LF line endings, which config files rendered onto Linux hosts need.

## Linux

1. rustup as above, plus your distro's C toolchain (`build-essential`, `base-devel`, `gcc`, `build-base`).
2. Node LTS + pnpm, zig + cargo-zigbuild as above.
3. `iproute2` for network-namespace integration tests (from M3).

Never run tests that modify the network of your development machine outside a network namespace.

## Fixtures (fake mode)

`fixtures/<name>/` holds a recorded machine:

- `fixture.toml`: description, architecture and the D-Bus names that are active (omit `dbus_names` for a machine without a system bus).
- `rootfs/`: files laid out like a Linux root: `etc/os-release`, `proc/1/comm`, `proc/modules`, `sys/class/net/*`, `proc/device-tree/model`, `sys/class/dmi/id/*`, and empty executable files in `usr/bin`, `usr/sbin`, ... for detected binaries.

```sh
cargo run -- detect --fixture fixtures/ubuntu-24.04-netplan
```

Fixtures must not contain real MAC addresses, serial numbers, hostnames or IP addresses. Planned fixtures: `fedora-nm`, `arch-networkd`, `minimal-no-wifi`, `broken-dns`.
