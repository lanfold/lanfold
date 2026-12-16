//! Runs installed plugins. A plugin lives in `<plugins>/<id>/` (`manifest.toml` and
//! `bin/lanfold-plugin-<id>`), runs as its own process and talks JSON-RPC on a unix socket
//! the host names. The host never loads plugin code into itself.
//!
//! Two ways to run a plugin. Plain (`Host::sandbox` is `None`): a child of the agent, with the
//! agent's own rights, for development. Sandboxed: a systemd unit per plugin
//! (`lanfold-plugin@<id>.service`, see `packaging/systemd/`) that gets a throwaway user, a
//! read-only system, no access to Lanfold's own state, no capabilities and a syscall filter;
//! a plugin that asks for no network gets none.
//!
//! Not here yet: signature checks, the `.lfp` installer, and plugin-to-agent calls (the
//! permission broker). `net_egress` is recorded and shown, and only its being empty is enforced.

#[cfg(unix)]
mod host;

#[cfg(unix)]
mod sandbox;

#[cfg(unix)]
pub use host::{Host, Installed, Running};
#[cfg(unix)]
pub use sandbox::Sandbox;
