//! The detection result: what Lanfold knows about the machine it runs on.

use serde::{Deserialize, Serialize};

/// Everything platform detection found. Detection never fails as a whole:
/// a probe that cannot answer reports `None`, `Unknown` or `Unavailable`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlatformInfo {
    pub os: OsInfo,
    /// Machine architecture as the kernel reports it (`x86_64`, `aarch64`, `armv7l`, ...).
    pub arch: String,
    pub libc: Libc,
    pub init: InitSystem,
    pub kernel: KernelInfo,
    pub dbus: DbusStatus,
    pub binaries: Vec<BinaryStatus>,
    pub interfaces: Vec<NetInterface>,
    pub board: BoardInfo,
}

/// Fields of `/etc/os-release` that backend selection relies on.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct OsInfo {
    pub id: Option<String>,
    pub id_like: Vec<String>,
    pub version_id: Option<String>,
    pub pretty_name: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Libc {
    Glibc,
    Musl,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "name", rename_all = "kebab-case")]
pub enum InitSystem {
    Systemd,
    Openrc,
    /// PID 1 is something else (a container entrypoint, runit, s6, ...).
    Other(String),
    Unknown,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct KernelInfo {
    pub release: Option<String>,
    pub modules: Vec<KernelModule>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct KernelModule {
    pub name: String,
    pub state: ModuleState,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ModuleState {
    /// Listed in `/proc/modules`.
    Loaded,
    /// Compiled into the kernel.
    Builtin,
    /// Not loaded, but a module file exists for the running kernel.
    Available,
    Missing,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "status", rename_all = "kebab-case")]
pub enum DbusStatus {
    Available { services: Vec<DbusService> },
    Unavailable { reason: String },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DbusService {
    pub name: String,
    /// The well-known name currently has an owner on the system bus.
    pub active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BinaryStatus {
    pub name: String,
    /// Where the executable was found, as a path on the probed system.
    pub path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct NetInterface {
    pub name: String,
    pub kind: InterfaceKind,
    pub driver: Option<String>,
    pub wireless: bool,
    pub operstate: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum InterfaceKind {
    Loopback,
    Ethernet,
    Wireless,
    Bridge,
    Vlan,
    Bond,
    Wireguard,
    Tunnel,
    /// Software Ethernet device without hardware (veth, dummy, ...).
    Virtual,
    Other,
}

impl InterfaceKind {
    /// Stable identifier, identical to the serialized form.
    pub fn id(self) -> &'static str {
        match self {
            Self::Loopback => "loopback",
            Self::Ethernet => "ethernet",
            Self::Wireless => "wireless",
            Self::Bridge => "bridge",
            Self::Vlan => "vlan",
            Self::Bond => "bond",
            Self::Wireguard => "wireguard",
            Self::Tunnel => "tunnel",
            Self::Virtual => "virtual",
            Self::Other => "other",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct BoardInfo {
    pub profile: BoardProfile,
    /// Device-tree model, or DMI product name.
    pub model: Option<String>,
    /// DMI system vendor.
    pub vendor: Option<String>,
}

/// Board family; enables board-specific hardware features (LEDs, fan, `config.txt`, ...).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BoardProfile {
    Rpi3,
    Rpi4,
    Rpi5,
    RpiOther,
    GenericDeviceTree,
    GenericX86,
    VirtualMachine,
    Unknown,
}

impl BoardProfile {
    /// Stable identifier, identical to the serialized form.
    pub fn id(self) -> &'static str {
        match self {
            Self::Rpi3 => "rpi3",
            Self::Rpi4 => "rpi4",
            Self::Rpi5 => "rpi5",
            Self::RpiOther => "rpi-other",
            Self::GenericDeviceTree => "generic-device-tree",
            Self::GenericX86 => "generic-x86",
            Self::VirtualMachine => "virtual-machine",
            Self::Unknown => "unknown",
        }
    }
}
