//! Lanfold developer tasks. Run with `cargo xtask <task>`.
//!
//! Written in Rust (not shell) so every task runs the same on Linux, macOS and Windows.

use std::process::{Command, ExitCode};

const USAGE: &str = "\
usage: cargo xtask <task>

tasks:
  doctor    check that this machine has the tools needed to develop Lanfold
";

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("doctor") => doctor(),
        Some("-h" | "--help" | "help") => {
            print!("{USAGE}");
            ExitCode::SUCCESS
        }
        Some(other) => {
            eprintln!("unknown task: {other}\n\n{USAGE}");
            ExitCode::from(2)
        }
        None => {
            eprint!("{USAGE}");
            ExitCode::from(2)
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Need {
    /// Nothing builds without it.
    Required,
    /// Needed for part of the workflow (frontend, cross-compile, VM tests).
    Recommended,
}

#[derive(Debug)]
struct Check {
    name: &'static str,
    need: Need,
    /// Program and arguments; never passed through a shell.
    cmd: &'static [&'static str],
    what: &'static str,
    /// Install hint for (macOS, Windows, Linux).
    hint: [&'static str; 3],
}

fn checks() -> Vec<Check> {
    let mut v = vec![
        Check {
            name: "rustup",
            need: Need::Required,
            cmd: &["rustup", "--version"],
            what: "installs the pinned toolchain from rust-toolchain.toml",
            hint: [
                "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh",
                "winget install Rustlang.Rustup",
                "curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh",
            ],
        },
        Check {
            name: "cargo",
            need: Need::Required,
            cmd: &["cargo", "--version"],
            what: "Rust build tool",
            hint: ["install rustup", "install rustup", "install rustup"],
        },
        Check {
            name: "node",
            need: Need::Recommended,
            cmd: &["node", "--version"],
            what: "frontend (web/) build, Node LTS",
            hint: [
                "brew install node",
                "winget install OpenJS.NodeJS.LTS",
                "use your distro's nodejs or nvm",
            ],
        },
        Check {
            name: "pnpm",
            need: Need::Recommended,
            cmd: &["pnpm", "--version"],
            what: "frontend package manager",
            hint: [
                "corepack enable pnpm",
                "corepack enable pnpm",
                "corepack enable pnpm",
            ],
        },
        Check {
            name: "zig",
            need: Need::Recommended,
            cmd: &["zig", "version"],
            what: "linker for cross-compiling to Linux (cargo zigbuild)",
            hint: [
                "brew install zig",
                "use WSL2 (recommended) or `cross` with Docker Desktop",
                "https://ziglang.org/download/ or your distro's zig",
            ],
        },
        Check {
            name: "cargo-zigbuild",
            need: Need::Recommended,
            cmd: &["cargo", "zigbuild", "--version"],
            what: "cross-compile to x86_64/aarch64/armv7 Linux (gnu + musl)",
            hint: [
                "cargo install --locked cargo-zigbuild",
                "cargo install --locked cargo-zigbuild (inside WSL2)",
                "cargo install --locked cargo-zigbuild",
            ],
        },
    ];
    if cfg!(target_os = "macos") {
        v.push(Check {
            name: "xcode-clt",
            need: Need::Required,
            cmd: &["xcode-select", "-p"],
            what: "Xcode Command Line Tools (system linker)",
            hint: ["xcode-select --install", "", ""],
        });
        v.push(Check {
            name: "orbstack",
            need: Need::Recommended,
            cmd: &["orb", "version"],
            what: "Linux VMs/containers for backend and integration tests",
            hint: ["brew install orbstack (or Lima: brew install lima)", "", ""],
        });
    } else if cfg!(windows) {
        v.push(Check {
            name: "wsl",
            need: Need::Recommended,
            cmd: &["wsl.exe", "--status"],
            what: "WSL2 for Linux builds, backends and integration tests",
            hint: [
                "",
                "wsl --install -d Ubuntu, then enable systemd=true in /etc/wsl.conf",
                "",
            ],
        });
    } else if cfg!(target_os = "linux") {
        v.push(Check {
            name: "ip",
            need: Need::Recommended,
            cmd: &["ip", "-V"],
            what: "iproute2, network namespaces for integration tests",
            hint: ["", "", "install iproute2 (apt/dnf/pacman/apk)"],
        });
    }
    v
}

fn os_index() -> usize {
    if cfg!(target_os = "macos") {
        0
    } else if cfg!(windows) {
        1
    } else {
        2
    }
}

/// Runs the probe command and returns the first line of its output.
fn probe(cmd: &[&str]) -> Option<String> {
    let (prog, args) = cmd.split_first()?;
    let out = Command::new(prog).args(args).output().ok()?;
    if !out.status.success() {
        return None;
    }
    let text = if out.stdout.is_empty() {
        out.stderr
    } else {
        out.stdout
    };
    let text = String::from_utf8_lossy(&text);
    Some(text.lines().next().unwrap_or_default().trim().to_owned())
}

fn doctor() -> ExitCode {
    println!(
        "Lanfold dev environment ({} {})\n",
        std::env::consts::OS,
        std::env::consts::ARCH
    );
    let mut missing_required = 0;
    let mut missing_recommended = 0;
    for c in checks() {
        match probe(c.cmd) {
            Some(version) => println!("  ok    {:<15} {version}", c.name),
            None => {
                let tag = match c.need {
                    Need::Required => {
                        missing_required += 1;
                        "MISS "
                    }
                    Need::Recommended => {
                        missing_recommended += 1;
                        "warn "
                    }
                };
                println!("  {tag} {:<15} not found: {}", c.name, c.what);
                let hint = c.hint[os_index()];
                if !hint.is_empty() {
                    println!("        {:<15} fix: {hint}", "");
                }
            }
        }
    }

    // The toolchain file pins targets; rustup installs them on first use.
    if let Some(installed) = probe_all(&["rustup", "target", "list", "--installed"]) {
        let wanted = [
            "x86_64-unknown-linux-gnu",
            "x86_64-unknown-linux-musl",
            "aarch64-unknown-linux-gnu",
            "aarch64-unknown-linux-musl",
            "armv7-unknown-linux-gnueabihf",
            "armv7-unknown-linux-musleabihf",
        ];
        let absent: Vec<&str> = wanted
            .iter()
            .copied()
            .filter(|t| !installed.iter().any(|i| i == t))
            .collect();
        if absent.is_empty() {
            println!(
                "  ok    {:<15} all Linux cross targets installed",
                "rust targets"
            );
        } else {
            missing_recommended += 1;
            println!(
                "  warn  {:<15} missing: {}",
                "rust targets",
                absent.join(", ")
            );
            println!(
                "        {:<15} fix: rustup target add {}",
                "",
                absent.join(" ")
            );
        }
    }

    println!();
    if missing_required > 0 {
        println!("{missing_required} required tool(s) missing; see docs/dev-setup.md");
        ExitCode::FAILURE
    } else if missing_recommended > 0 {
        println!(
            "ready for fake-mode development; {missing_recommended} optional item(s) missing (see docs/dev-setup.md)"
        );
        ExitCode::SUCCESS
    } else {
        println!("all set");
        ExitCode::SUCCESS
    }
}

fn probe_all(cmd: &[&str]) -> Option<Vec<String>> {
    let (prog, args) = cmd.split_first()?;
    let out = Command::new(prog).args(args).output().ok()?;
    out.status.success().then(|| {
        String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(|l| l.trim().to_owned())
            .collect()
    })
}
