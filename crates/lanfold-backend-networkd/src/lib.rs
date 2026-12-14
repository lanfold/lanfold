//! The systemd-networkd backend of the apply engine.
//!
//! Lanfold owns only the files it writes: `05-lanfold-<interface>.network` in
//! networkd's configuration directory, each starting with a marker line. It
//! never edits or deletes a file without that marker, and it refuses to
//! overwrite a file of that name that it did not write. The `05-` prefix sorts
//! before the usual `10-`/`20-`/`99-` files (netplan, cloud-init, distro
//! defaults), so for the interfaces Lanfold manages, it wins.

mod applier;
mod render;

pub use applier::{CmdOutput, NetworkdApplier, Runner, SystemRunner};
pub use render::{MARKER, file_name, render};
