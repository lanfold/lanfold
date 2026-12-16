//! Lanfold Wi-Fi access point backend for hostapd.
//!
//! One hostapd per Wi-Fi interface, as instances of one template unit
//! (`lanfold-hostapd@.service`, in `packaging/systemd/`) that starts only if Lanfold's
//! config for that interface exists. The applier writes `<dir>/<interface>.conf`
//! (mode 0600: it holds the passphrase), enables and restarts the instance, and stops
//! and removes the ones that are no longer wanted. Passphrases never leave the agent:
//! they are redacted from every view and kept across saves that leave them out.
//!
//! hostapd owns the interface while it runs, so NetworkManager (or anything else that
//! manages Wi-Fi) must be told to leave it alone; Lanfold does not do that yet.

mod applier;
mod render;

pub use applier::{HostapdApplier, Paths, unit_of};
pub use lanfold_core::cmd::{CmdOutput, Runner, SystemRunner};
pub use render::{MARKER, render};
