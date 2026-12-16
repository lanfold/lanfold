//! The NetworkManager backend of the apply engine, over D-Bus.
//!
//! Lanfold owns only the connection profiles it creates: one per interface, named
//! `Lanfold <interface>`, carrying a marker and the configuration it was made from
//! in NetworkManager's `user` setting. A profile without the marker (the distro's,
//! the user's, cloud-init's) is never edited or deleted. Lanfold's profile has a
//! higher autoconnect priority, so it wins at boot; removing it from Lanfold
//! deletes the profile and NetworkManager goes back to the user's own.

mod applier;
mod bus;
#[cfg(target_os = "linux")]
mod dbus;
mod settings;
mod wifi;

pub use applier::NmApplier;
pub use bus::{
    DEVICE_ETHERNET, DEVICE_VETH, Device, NmBus, Profile, STATE_ACTIVATED, STATE_FAILED,
};
#[cfg(target_os = "linux")]
pub use dbus::SystemNm;
pub use settings::{CONFIG_KEY, MARKER_KEY, NmValue, Settings, data_of, render, uuid_for};
pub use wifi::{Ap, NmWifi, WifiBus, WifiProfile};
