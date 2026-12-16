//! Lanfold DHCP/DNS backend for dnsmasq.
//!
//! Lanfold runs its own dnsmasq, apart from any `dnsmasq.service` the distro ships:
//! one unit (`lanfold-dnsmasq.service`, in `packaging/systemd/`) that starts only if
//! Lanfold's config file exists. The applier writes that file, checks it with
//! `dnsmasq --test`, and restarts the unit; with nothing to serve it removes the file
//! and stops the unit. dnsmasq binds the LAN interfaces it is given and never the
//! loopback, so it coexists with systemd-resolved's stub listener.

mod applier;
mod render;

pub use applier::{Dns, DnsmasqApplier, Paths, SystemDns, UNIT, is_ours};
pub use lanfold_core::cmd::{CmdOutput, Runner, SystemRunner};
pub use render::render;
