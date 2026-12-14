//! Lanfold firewall backend for nftables.
//!
//! Lanfold owns exactly one table, `inet lanfold`. It never reads, changes or
//! deletes any other table, so Docker's, Tailscale's and the user's own rules
//! keep working next to it.

mod applier;
mod render;

pub use applier::{CmdOutput, NftApplier, Runner, SystemRunner};
pub use render::{TABLE, render};
