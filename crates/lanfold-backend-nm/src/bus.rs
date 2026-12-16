//! What the applier needs from NetworkManager, as a trait: the real one talks D-Bus
//! (`crate::dbus`, Linux only), tests script the answers.

use std::collections::BTreeMap;

use lanfold_core::apply::BoxFuture;

use crate::settings::Settings;

/// `NM_DEVICE_TYPE_ETHERNET`
pub const DEVICE_ETHERNET: u32 = 1;
/// `NM_DEVICE_TYPE_VETH`: takes the same `802-3-ethernet` profiles.
pub const DEVICE_VETH: u32 = 20;

/// `NM_DEVICE_STATE_ACTIVATED`
pub const STATE_ACTIVATED: u32 = 100;
/// `NM_DEVICE_STATE_FAILED`
pub const STATE_FAILED: u32 = 120;

/// A stored connection profile, reduced to what decides whether it is Lanfold's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Profile {
    /// D-Bus object path of the `Settings.Connection`.
    pub path: String,
    pub uuid: String,
    pub interface: Option<String>,
    /// The marker and configuration Lanfold stored (see `settings::data_of`).
    pub data: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Device {
    pub path: String,
    /// `NM_DEVICE_TYPE_*`
    pub kind: u32,
}

pub trait NmBus: Send + Sync {
    /// Every stored profile. One that vanishes while being read is left out.
    fn profiles(&self) -> BoxFuture<'_, Result<Vec<Profile>, String>>;
    /// `Settings.AddConnection`: stored on disk; returns the new profile's path.
    fn add<'a>(&'a self, settings: &'a Settings) -> BoxFuture<'a, Result<String, String>>;
    /// `Settings.Connection.Update`: replaces the profile, on disk too.
    fn update<'a>(
        &'a self,
        path: &'a str,
        settings: &'a Settings,
    ) -> BoxFuture<'a, Result<(), String>>;
    fn delete<'a>(&'a self, path: &'a str) -> BoxFuture<'a, Result<(), String>>;
    /// The device with that kernel name; `None` if NetworkManager has none.
    fn device<'a>(&'a self, interface: &'a str) -> BoxFuture<'a, Result<Option<Device>, String>>;
    fn activate<'a>(
        &'a self,
        profile: &'a str,
        device: &'a str,
    ) -> BoxFuture<'a, Result<(), String>>;
    /// `NM_DEVICE_STATE_*`
    fn device_state<'a>(&'a self, device: &'a str) -> BoxFuture<'a, Result<u32, String>>;
}
