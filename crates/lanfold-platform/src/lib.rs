//! Lanfold platform layer: detects what the host runs (distro, init, network
//! stack, binaries, kernel features, board) so the rest of Lanfold can pick
//! backends at run time instead of assuming a distro.
//!
//! Every probe reads through a filesystem root, so the same code runs against
//! the live machine (`/`) or a recorded fixture on any OS.

mod dbus;
mod detect;
mod fixture;
mod info;
mod os_release;
mod sysroot;

pub use dbus::{DbusProbe, StaticDbus, system_probe};
pub use detect::{BINARIES, DBUS_SERVICES, Detector, KERNEL_MODULES};
pub use fixture::{Fixture, FixtureError, FixtureManifest};
pub use info::*;

/// Detects the machine this process runs on.
pub fn detect() -> PlatformInfo {
    Detector::live().detect()
}
