//! Lanfold command-line interface.

use std::fmt::Write as _;
use std::io::Write as _;
use std::path::PathBuf;
use std::process::ExitCode;

use clap::{Args, Parser, Subcommand};
use lanfold_platform::{DbusStatus, Fixture, InitSystem, Libc, ModuleState, PlatformInfo};

#[derive(Debug, Parser)]
#[command(
    name = "lanfold",
    version,
    about = "Lanfold: control panel for Linux routers and gateways"
)]
pub struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Debug, Subcommand)]
enum Command {
    /// Detect the platform: distro, init, network stack, binaries, kernel and board.
    Detect(DetectArgs),
}

#[derive(Debug, Args)]
struct DetectArgs {
    /// Print machine-readable JSON instead of a table.
    #[arg(long)]
    json: bool,
    /// Probe a recorded fixture directory instead of this machine (fake mode).
    #[arg(long, value_name = "DIR")]
    fixture: Option<PathBuf>,
}

/// Parses the process arguments and runs the command.
pub fn main() -> ExitCode {
    run(Cli::parse())
}

pub fn run(cli: Cli) -> ExitCode {
    match cli.command {
        Command::Detect(args) => detect(&args),
    }
}

fn detect(args: &DetectArgs) -> ExitCode {
    let info = match &args.fixture {
        Some(dir) => match Fixture::load(dir) {
            Ok(f) => f.detector().detect(),
            Err(e) => {
                eprintln!("error: {e}");
                return ExitCode::from(2);
            }
        },
        None => {
            if cfg!(not(target_os = "linux")) {
                eprintln!(
                    "note: this host is not Linux, most probes report nothing; \
                     use --fixture <DIR> to inspect a recorded machine"
                );
            }
            lanfold_platform::detect()
        }
    };
    let out = if args.json {
        match serde_json::to_string_pretty(&info) {
            Ok(s) => s + "\n",
            Err(e) => {
                eprintln!("error: cannot serialize the result: {e}");
                return ExitCode::FAILURE;
            }
        }
    } else {
        render_table(&info)
    };
    // A closed pipe (`lanfold detect | head`) is not an error worth a panic.
    let _ = std::io::stdout().lock().write_all(out.as_bytes());
    ExitCode::SUCCESS
}

const DASH: &str = "-";

/// Human-readable report of a detection result.
pub fn render_table(info: &PlatformInfo) -> String {
    let mut s = String::new();
    let os = &info.os;
    let os_name = os
        .pretty_name
        .as_deref()
        .or(os.id.as_deref())
        .unwrap_or("unknown");
    let mut os_ids = format!("id={}", os.id.as_deref().unwrap_or(DASH));
    if let Some(v) = &os.version_id {
        let _ = write!(os_ids, " version={v}");
    }
    if !os.id_like.is_empty() {
        let _ = write!(os_ids, " like={}", os.id_like.join(","));
    }
    let libc = match info.libc {
        Libc::Glibc => "glibc",
        Libc::Musl => "musl",
        Libc::Unknown => "unknown libc",
    };
    let init = match &info.init {
        InitSystem::Systemd => "systemd".to_owned(),
        InitSystem::Openrc => "openrc".to_owned(),
        InitSystem::Other(c) => format!("other ({c})"),
        InitSystem::Unknown => "unknown".to_owned(),
    };
    let board = match &info.board.model {
        Some(m) => format!("{} ({m})", info.board.profile.id()),
        None => info.board.profile.id().to_owned(),
    };

    let _ = writeln!(s, "{:<10} {os_name}  [{os_ids}]", "OS");
    let _ = writeln!(s, "{:<10} {} ({libc})", "Arch", info.arch);
    let _ = writeln!(s, "{:<10} {init}", "Init");
    let _ = writeln!(
        s,
        "{:<10} {}",
        "Kernel",
        info.kernel.release.as_deref().unwrap_or(DASH)
    );
    let _ = writeln!(s, "{:<10} {board}", "Board");

    s.push_str("\nD-Bus services\n");
    match &info.dbus {
        DbusStatus::Available { services } => {
            for svc in services {
                let state = if svc.active { "active" } else { "inactive" };
                let _ = writeln!(s, "  {:<34} {state}", svc.name);
            }
        }
        DbusStatus::Unavailable { reason } => {
            let _ = writeln!(s, "  unavailable: {reason}");
        }
    }

    s.push_str("\nKernel modules\n");
    for m in &info.kernel.modules {
        let state = match m.state {
            ModuleState::Loaded => "loaded",
            ModuleState::Builtin => "built-in",
            ModuleState::Available => "available",
            ModuleState::Missing => "missing",
        };
        let _ = writeln!(s, "  {:<16} {state}", m.name);
    }

    s.push_str("\nBinaries\n");
    for b in &info.binaries {
        let _ = writeln!(s, "  {:<16} {}", b.name, b.path.as_deref().unwrap_or(DASH));
    }

    s.push_str("\nInterfaces\n");
    if info.interfaces.is_empty() {
        s.push_str("  none found\n");
    } else {
        let _ = writeln!(s, "  {:<16} {:<10} {:<14} STATE", "NAME", "KIND", "DRIVER");
        for i in &info.interfaces {
            let _ = writeln!(
                s,
                "  {:<16} {:<10} {:<14} {}",
                i.name,
                i.kind.id(),
                i.driver.as_deref().unwrap_or(DASH),
                i.operstate.as_deref().unwrap_or(DASH)
            );
        }
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;
    use clap::CommandFactory;

    #[test]
    fn cli_definition_is_valid() {
        Cli::command().debug_assert();
    }
}
