//! Platform detection probes.

use std::path::{Path, PathBuf};

use crate::dbus::{self, DbusProbe, StaticDbus};
use crate::info::{
    BinaryStatus, BoardInfo, BoardProfile, DbusService, DbusStatus, InitSystem, InterfaceKind,
    KernelInfo, KernelModule, Libc, ModuleState, NetInterface, PlatformInfo,
};
use crate::os_release;
use crate::sysroot::SysRoot;

/// Binaries whose presence drives backend selection.
pub const BINARIES: &[&str] = &[
    "nft",
    "iptables",
    "iptables-legacy",
    "dnsmasq",
    "hostapd",
    "wg",
    "tailscale",
    "cloudflared",
    "docker",
    "podman",
    "apt",
    "dnf",
    "pacman",
    "apk",
    "netplan",
    "ifup",
];

/// Well-known system bus names; "active" beats "installed" when choosing a backend.
pub const DBUS_SERVICES: &[&str] = &[
    "org.freedesktop.NetworkManager",
    "org.freedesktop.network1",
    "org.freedesktop.resolve1",
];

pub const KERNEL_MODULES: &[&str] = &["wireguard", "sch_cake", "nf_tables"];

/// Searched in addition to `$PATH`: a non-root user's `$PATH` often lacks the sbin dirs.
const STANDARD_BIN_DIRS: &[&str] = &[
    "/usr/local/sbin",
    "/usr/local/bin",
    "/usr/sbin",
    "/usr/bin",
    "/sbin",
    "/bin",
];

const LIB_DIRS: &[&str] = &["/lib", "/lib64", "/usr/lib", "/usr/lib64"];

/// A directory to search for executables: its real location on this host and
/// how to name it in the report.
#[derive(Debug, Clone)]
struct BinDir {
    real: PathBuf,
    shown: String,
}

/// Runs all probes against one system: the live machine or a fixture.
#[derive(Debug)]
pub struct Detector {
    root: SysRoot,
    arch: Option<String>,
    bin_dirs: Vec<BinDir>,
    dbus: Box<dyn DbusProbe>,
}

impl Detector {
    /// Probes the machine this process runs on.
    pub fn live() -> Self {
        let root = SysRoot::new("/");
        let mut bin_dirs: Vec<BinDir> = std::env::var_os("PATH")
            .map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
            .unwrap_or_default()
            .into_iter()
            .filter(|p| p.is_absolute())
            .map(|real| BinDir {
                shown: real.display().to_string(),
                real,
            })
            .collect();
        for d in STANDARD_BIN_DIRS {
            let real = root.path(d);
            if !bin_dirs.iter().any(|b| b.real == real) {
                bin_dirs.push(BinDir {
                    real,
                    shown: (*d).to_owned(),
                });
            }
        }
        Self {
            root,
            arch: None,
            bin_dirs,
            dbus: dbus::system_probe(),
        }
    }

    /// Probes a filesystem tree laid out like a Linux root (fake mode, tests).
    /// `dbus_names` of `None` simulates a machine without a system bus.
    pub fn with_root(
        root: impl Into<PathBuf>,
        arch: String,
        dbus_names: Option<Vec<String>>,
    ) -> Self {
        let root = SysRoot::new(root);
        let bin_dirs = STANDARD_BIN_DIRS
            .iter()
            .map(|d| BinDir {
                real: root.path(d),
                shown: (*d).to_owned(),
            })
            .collect();
        Self {
            root,
            arch: Some(arch),
            bin_dirs,
            dbus: Box::new(StaticDbus(dbus_names)),
        }
    }

    pub fn detect(&self) -> PlatformInfo {
        let os = self
            .root
            .read("/etc/os-release")
            .or_else(|| self.root.read("/usr/lib/os-release"))
            .map(|c| os_release::parse(&c))
            .unwrap_or_default();
        let arch = self.arch();
        let board = self.board(&arch);
        PlatformInfo {
            os,
            libc: self.libc(),
            init: self.init(),
            kernel: self.kernel(),
            dbus: self.dbus(),
            binaries: self.binaries(),
            interfaces: self.interfaces(),
            board,
            arch,
        }
    }

    fn arch(&self) -> String {
        self.arch
            .clone()
            .or_else(|| self.root.read_trimmed("/proc/sys/kernel/arch"))
            .unwrap_or_else(|| std::env::consts::ARCH.to_owned())
    }

    fn libc(&self) -> Libc {
        let mut dirs: Vec<String> = Vec::new();
        for d in LIB_DIRS {
            dirs.push((*d).to_owned());
            // Debian/Ubuntu multiarch: /lib/x86_64-linux-gnu, ...
            for sub in self.root.dir_names(d) {
                if sub.contains("-linux-gnu") {
                    dirs.push(format!("{d}/{sub}"));
                }
            }
        }
        let names: Vec<String> = dirs.iter().flat_map(|d| self.root.dir_names(d)).collect();
        // glibc wins: Debian's `musl` package also installs an ld-musl loader.
        if names.iter().any(|n| n == "libc.so.6") {
            Libc::Glibc
        } else if names.iter().any(|n| n.starts_with("ld-musl-")) {
            Libc::Musl
        } else {
            Libc::Unknown
        }
    }

    fn init(&self) -> InitSystem {
        // sd_booted(3): systemd is the running init iff this directory exists.
        if self.root.is_dir("/run/systemd/system") {
            return InitSystem::Systemd;
        }
        let comm = self.root.read_trimmed("/proc/1/comm");
        match comm {
            Some(c) if c == "systemd" => InitSystem::Systemd,
            Some(c) if c.contains("openrc") => InitSystem::Openrc,
            _ if self.root.is_dir("/run/openrc") => InitSystem::Openrc,
            Some(c) => InitSystem::Other(c),
            None => InitSystem::Unknown,
        }
    }

    fn kernel(&self) -> KernelInfo {
        let release = self.root.read_trimmed("/proc/sys/kernel/osrelease");
        let loaded: Vec<String> = self
            .root
            .read("/proc/modules")
            .unwrap_or_default()
            .lines()
            .filter_map(|l| l.split_whitespace().next())
            .map(normalize_module)
            .collect();
        let (builtin, available) = release
            .as_deref()
            .map(|r| self.module_files(r))
            .unwrap_or_default();

        let modules = KERNEL_MODULES
            .iter()
            .map(|&name| {
                let n = normalize_module(name);
                let state = if loaded.contains(&n) {
                    ModuleState::Loaded
                } else if builtin.contains(&n) || self.root.is_dir(&format!("/sys/module/{n}")) {
                    ModuleState::Builtin
                } else if available.contains(&n) {
                    ModuleState::Available
                } else {
                    ModuleState::Missing
                };
                KernelModule {
                    name: name.to_owned(),
                    state,
                }
            })
            .collect();
        KernelInfo { release, modules }
    }

    /// Module names from `modules.builtin` and `modules.dep` of the running kernel.
    fn module_files(&self, release: &str) -> (Vec<String>, Vec<String>) {
        let mut builtin = Vec::new();
        let mut available = Vec::new();
        for base in ["/lib/modules", "/usr/lib/modules"] {
            let dir = format!("{base}/{release}");
            if let Some(c) = self.root.read(&format!("{dir}/modules.builtin")) {
                builtin.extend(c.lines().filter_map(module_name_from_path));
            }
            if let Some(c) = self.root.read(&format!("{dir}/modules.dep")) {
                available.extend(
                    c.lines()
                        .filter_map(|l| l.split(':').next())
                        .filter_map(module_name_from_path),
                );
            }
        }
        (builtin, available)
    }

    fn dbus(&self) -> DbusStatus {
        match self.dbus.list_names() {
            Ok(names) => DbusStatus::Available {
                services: DBUS_SERVICES
                    .iter()
                    .map(|&s| DbusService {
                        name: s.to_owned(),
                        active: names.iter().any(|n| n == s),
                    })
                    .collect(),
            },
            Err(reason) => DbusStatus::Unavailable { reason },
        }
    }

    fn binaries(&self) -> Vec<BinaryStatus> {
        BINARIES
            .iter()
            .map(|&name| BinaryStatus {
                name: name.to_owned(),
                path: self.bin_dirs.iter().find_map(|d| {
                    let candidate = d.real.join(name);
                    is_executable(&candidate)
                        .then(|| format!("{}/{name}", d.shown.trim_end_matches('/')))
                }),
            })
            .collect()
    }

    fn interfaces(&self) -> Vec<NetInterface> {
        self.root
            .dir_names("/sys/class/net")
            .into_iter()
            // Interfaces are directories (symlinks to them); skip plain files
            // such as `bonding_masters`.
            .filter(|n| !n.starts_with('.') && self.root.is_dir(&format!("/sys/class/net/{n}")))
            .map(|name| {
                let base = format!("/sys/class/net/{name}");
                let if_type: Option<u32> = self
                    .root
                    .read_trimmed(&format!("{base}/type"))
                    .and_then(|t| t.parse().ok());
                let devtype = self
                    .root
                    .read(&format!("{base}/uevent"))
                    .and_then(|u| uevent_value(&u, "DEVTYPE"));
                let wireless = self.root.is_dir(&format!("{base}/wireless"))
                    || self.root.exists(&format!("{base}/phy80211"))
                    || devtype.as_deref() == Some("wlan");
                let has_device = self.root.exists(&format!("{base}/device"));
                let driver = self
                    .root
                    .read(&format!("{base}/device/uevent"))
                    .and_then(|u| uevent_value(&u, "DRIVER"));
                NetInterface {
                    kind: classify_interface(if_type, devtype.as_deref(), wireless, has_device),
                    operstate: self.root.read_trimmed(&format!("{base}/operstate")),
                    name,
                    driver,
                    wireless,
                }
            })
            .collect()
    }

    fn board(&self, arch: &str) -> BoardInfo {
        let dt_model = self.root.read_trimmed("/proc/device-tree/model");
        let vendor = self.root.read_trimmed("/sys/class/dmi/id/sys_vendor");
        let product = self.root.read_trimmed("/sys/class/dmi/id/product_name");
        let profile = classify_board(
            dt_model.as_deref(),
            vendor.as_deref(),
            product.as_deref(),
            arch,
        );
        BoardInfo {
            profile,
            model: dt_model.or(product),
            vendor,
        }
    }
}

fn is_executable(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// Kernel treats `-` and `_` in module names as the same character.
fn normalize_module(name: &str) -> String {
    name.replace('-', "_")
}

/// `kernel/net/sched/sch_cake.ko.zst` -> `sch_cake`
fn module_name_from_path(path: &str) -> Option<String> {
    let file = path.trim().rsplit('/').next()?;
    let (stem, _) = file.split_once(".ko")?;
    (!stem.is_empty()).then(|| normalize_module(stem))
}

fn uevent_value(uevent: &str, key: &str) -> Option<String> {
    uevent.lines().find_map(|l| {
        let (k, v) = l.split_once('=')?;
        (k == key && !v.is_empty()).then(|| v.to_owned())
    })
}

/// `if_type` is the ARPHRD_* value from `/sys/class/net/<if>/type`.
fn classify_interface(
    if_type: Option<u32>,
    devtype: Option<&str>,
    wireless: bool,
    has_device: bool,
) -> InterfaceKind {
    if wireless {
        return InterfaceKind::Wireless;
    }
    match devtype {
        Some("bridge") => return InterfaceKind::Bridge,
        Some("vlan") => return InterfaceKind::Vlan,
        Some("bond") => return InterfaceKind::Bond,
        Some("wireguard") => return InterfaceKind::Wireguard,
        _ => {}
    }
    match if_type {
        Some(772) => InterfaceKind::Loopback,
        // ETHER: hardware NIC if it has a backing device, else veth/dummy/...
        Some(1) if has_device => InterfaceKind::Ethernet,
        Some(1) => InterfaceKind::Virtual,
        // NONE (tun, wireguard without DEVTYPE), TUNNEL, TUNNEL6, SIT, IPGRE
        Some(65534 | 768 | 769 | 776 | 778) => InterfaceKind::Tunnel,
        _ => InterfaceKind::Other,
    }
}

fn classify_board(
    dt_model: Option<&str>,
    vendor: Option<&str>,
    product: Option<&str>,
    arch: &str,
) -> BoardProfile {
    if let Some(m) = dt_model {
        return if m.starts_with("Raspberry Pi 5") || m.starts_with("Raspberry Pi Compute Module 5")
        {
            BoardProfile::Rpi5
        } else if m.starts_with("Raspberry Pi 4")
            || m.starts_with("Raspberry Pi Compute Module 4")
            || m.starts_with("Raspberry Pi 400")
        {
            BoardProfile::Rpi4
        } else if m.starts_with("Raspberry Pi 3") || m.starts_with("Raspberry Pi Compute Module 3")
        {
            BoardProfile::Rpi3
        } else if m.starts_with("Raspberry Pi") {
            BoardProfile::RpiOther
        } else {
            BoardProfile::GenericDeviceTree
        };
    }
    if is_virtual_machine(vendor.unwrap_or_default(), product.unwrap_or_default()) {
        return BoardProfile::VirtualMachine;
    }
    match arch {
        "x86_64" | "x86" | "i686" | "i386" => BoardProfile::GenericX86,
        _ => BoardProfile::Unknown,
    }
}

fn is_virtual_machine(vendor: &str, product: &str) -> bool {
    const VENDORS: &[&str] = &[
        "QEMU",
        "innotek GmbH",
        "VMware, Inc.",
        "Xen",
        "Parallels",
        "Red Hat",
    ];
    const PRODUCTS: &[&str] = &[
        "Virtual Machine",
        "VirtualBox",
        "KVM",
        "Standard PC",
        "HVM domU",
    ];
    VENDORS.iter().any(|v| vendor.starts_with(v)) || PRODUCTS.iter().any(|p| product.contains(p))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn module_paths() {
        assert_eq!(
            module_name_from_path("kernel/net/sched/sch_cake.ko.zst").as_deref(),
            Some("sch_cake")
        );
        assert_eq!(
            module_name_from_path("kernel/drivers/net/wireguard/wireguard.ko").as_deref(),
            Some("wireguard")
        );
        assert_eq!(
            module_name_from_path("kernel/fs/nls-foo.ko").as_deref(),
            Some("nls_foo")
        );
        assert_eq!(module_name_from_path("modules.order"), None);
    }

    #[test]
    fn boards() {
        assert_eq!(
            classify_board(
                Some("Raspberry Pi 4 Model B Rev 1.4"),
                None,
                None,
                "aarch64"
            ),
            BoardProfile::Rpi4
        );
        assert_eq!(
            classify_board(
                Some("Raspberry Pi 5 Model B Rev 1.0"),
                None,
                None,
                "aarch64"
            ),
            BoardProfile::Rpi5
        );
        assert_eq!(
            classify_board(Some("Radxa ROCK 5B"), None, None, "aarch64"),
            BoardProfile::GenericDeviceTree
        );
        assert_eq!(
            classify_board(
                None,
                Some("QEMU"),
                Some("Standard PC (Q35 + ICH9, 2009)"),
                "x86_64"
            ),
            BoardProfile::VirtualMachine
        );
        assert_eq!(
            classify_board(
                None,
                Some("Intel(R) Client Systems"),
                Some("NUC11TNHi5"),
                "x86_64"
            ),
            BoardProfile::GenericX86
        );
        assert_eq!(
            classify_board(None, None, None, "riscv64"),
            BoardProfile::Unknown
        );
    }

    #[test]
    fn interfaces() {
        assert_eq!(
            classify_interface(Some(772), None, false, false),
            InterfaceKind::Loopback
        );
        assert_eq!(
            classify_interface(Some(1), None, false, true),
            InterfaceKind::Ethernet
        );
        assert_eq!(
            classify_interface(Some(1), None, false, false),
            InterfaceKind::Virtual
        );
        assert_eq!(
            classify_interface(Some(1), Some("bridge"), false, false),
            InterfaceKind::Bridge
        );
        assert_eq!(
            classify_interface(Some(1), None, true, true),
            InterfaceKind::Wireless
        );
        assert_eq!(
            classify_interface(Some(65534), None, false, false),
            InterfaceKind::Tunnel
        );
    }
}
