//! Multi-WAN. Lanfold owns the IPv4 default routes tagged `proto 99` and nothing else:
//! routes from DHCP, NetworkManager or the user are never touched. Which WANs carry
//! traffic is decided by [`routes::plan`] from the configuration and from which WANs
//! the health [`Monitor`] sees as up.

mod applier;
mod monitor;
pub mod routes;

pub use applier::WanApplier;
pub use lanfold_core::cmd::{CmdOutput, Runner, SystemRunner};
pub use monitor::{Monitor, Shared};
